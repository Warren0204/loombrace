import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { LoombraceTx } from "@/db";
import { users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizationEntitlements,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import {
  identityProviders,
  scimTokens,
} from "@/db/schema/11-enterprise-sso-scim";
import {
  withPreTenantLookupContext,
  withTenantContext,
} from "@/db/tenant-context";
import { resolveAppBaseUrl } from "@/lib/auth";
import { isSharedMailboxEmail } from "@/lib/auth/password-policy";
import {
  AuthzError,
  requireAal2,
  requireFreshReauth,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  buildOidcAuthorizationUrl,
  buildSamlSpMetadataXml,
  constantTimeStringEqual,
  decryptSecretAtRest,
  encryptSecretAtRest,
  generatePkcePair,
  generateScimBearerToken,
  OIDC_TX_COOKIE_NAME,
  OIDC_TX_MAX_AGE_MS,
  parseAndValidateSamlResponseXml,
  signOidcTxCookiePayload,
  SsoScimEngineError,
  validateIdpEndpointUrl,
  validateSamlCertificatePem,
  verifyOidcIdTokenJwt,
  verifyOidcTxCookiePayload,
  type VerifiedOidcClaims,
} from "@/lib/workspace/sso-scim-engine";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import { writeAuditLog } from "@/modules/compliance/audit-outbox";
import { ModuleError, type TrustedRequestMeta } from "@/modules/shared/http";
import type {
  CreateIdpInput,
  CreateScimTokenInput,
  UpdateIdpInput,
} from "@/modules/sso-scim/schemas";
import {
  buildClearCookieHeader,
  claimSamlAssertionReplayToken,
  isHttpsAppBaseUrl,
  mintBetterAuthSessionForSso,
  resolveSsoEncryptionMasterSecret,
  serializeSetCookieHeader,
  type MintedBetterAuthSession,
} from "@/modules/sso-scim/session-mint";

export interface RedactedIdpDto {
  readonly idpId: string;
  readonly dmnId: string;
  readonly domainHostname: string;
  readonly domainIsVerified: boolean;
  readonly protocol: "OIDC" | "SAML_2_0";
  readonly displayName: string;
  readonly status: "DRAFT" | "ACTIVE" | "DISABLED";
  readonly enforceSsoOnly: boolean;
  readonly jitProvisioningEnabled: boolean;
  readonly oidcIssuerUrl: string | null;
  readonly oidcClientId: string | null;
  readonly hasOidcClientSecret: boolean;
  readonly oidcAuthorizationEndpoint: string | null;
  readonly oidcTokenEndpoint: string | null;
  readonly oidcJwksUri: string | null;
  readonly oidcScopes: string;
  readonly samlEntityId: string | null;
  readonly samlSsoUrl: string | null;
  readonly samlCertSha256: string | null;
  readonly samlNameIdFormat: string;
  readonly samlMetadataPath: string | null;
  readonly samlAcsPath: string | null;
  readonly oidcCallbackPath: string | null;
  readonly lastVerifiedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RedactedScimTokenDto {
  readonly scmId: string;
  readonly name: string;
  readonly tokenPrefix: string;
  readonly status: "ACTIVE" | "REVOKED" | "EXPIRED";
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
  readonly lastUsedIp: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

export interface EnterpriseDomainSummaryDto {
  readonly dmnId: string;
  readonly hostname: string;
  readonly isVerified: boolean;
}

export interface EnterpriseSsoScimStateDto {
  readonly ok: true;
  readonly canManage: boolean;
  readonly sessionIsFresh: boolean;
  readonly enterpriseSsoEnabled: boolean;
  readonly scimEnabled: boolean;
  readonly scimBaseUrl: string;
  readonly spEntityIdBase: string;
  readonly domains: readonly EnterpriseDomainSummaryDto[];
  readonly providers: readonly RedactedIdpDto[];
  readonly scimTokens: readonly RedactedScimTokenDto[];
}

function assertGlobalSsoReadAccess(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant SSO settings."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot access SSO configuration."
    );
  }
  if (!ctx.activeOrg || !ctx.membership) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required."
    );
  }
  if (!ctx.isOwner && !ctx.isGlobalScope) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "403 Forbidden (403_ROUTE_FORBIDDEN): Only ORG_OWNER or Global PEOPLE_ADMIN may inspect Enterprise SSO & SCIM settings."
    );
  }
  requireAal2(ctx, { forceForAll: true });
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function assertOwnerSsoMutationAccess(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot mutate tenant SSO configuration."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot mutate SSO configuration."
    );
  }
  if (!ctx.activeOrg || !ctx.membership) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required."
    );
  }
  if (!ctx.isOwner) {
    if (ctx.isGlobalScope) {
      throw new ModuleError(
        403,
        "403_OWNER_ONLY_CONTROL",
        "403 Forbidden (403_OWNER_ONLY_CONTROL): Enterprise SSO providers and SCIM tokens may only be created, modified, or revoked by an active ORG_OWNER."
      );
    }
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may manage Enterprise SSO & SCIM."
    );
  }
  requireAal2(ctx, { forceForAll: true });
  requireFreshReauth(ctx);
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

async function assertEnterpriseSsoEntitled(
  tx: LoombraceTx,
  orgId: string,
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<void> {
  await assertTenantEntitlementWritable(tx, orgId, options);
  const [entRow] = await tx
    .select({ entOverridesJson: organizationEntitlements.entOverridesJson })
    .from(organizationEntitlements)
    .where(eq(organizationEntitlements.entOrgId, orgId))
    .limit(1);
  const overrides = (entRow?.entOverridesJson ?? {}) as Record<string, unknown>;
  if (overrides.enterprise_sso_enabled === false) {
    throw new ModuleError(
      403,
      "403_ENTERPRISE_SSO_DISABLED",
      "403 Forbidden (403_ENTERPRISE_SSO_DISABLED): Enterprise SSO is disabled in organization entitlements."
    );
  }
}

function validateOptionalIdpUrl(raw: string | null | undefined, label: string): string | null {
  if (!raw || !raw.trim()) return null;
  const check = validateIdpEndpointUrl(raw);
  if (!check.ok) {
    throw new ModuleError(422, check.code, `${label}: ${check.message}`);
  }
  return check.normalizedUrl;
}

function validateRequiredIdpUrl(raw: string, label: string): string {
  const check = validateIdpEndpointUrl(raw);
  if (!check.ok) {
    throw new ModuleError(422, check.code, `${label}: ${check.message}`);
  }
  return check.normalizedUrl;
}

function mapRedactedIdp(
  row: typeof identityProviders.$inferSelect,
  domain: typeof organizationDomains.$inferSelect | undefined
): RedactedIdpDto {
  return {
    idpId: row.idpId,
    dmnId: row.idpDmnId,
    domainHostname: domain?.dmnHostname ?? "unknown.example",
    domainIsVerified: Boolean(domain?.dmnIsVerified),
    protocol: row.idpProtocol,
    displayName: row.idpDisplayName,
    status: row.idpStatus,
    enforceSsoOnly: row.idpEnforceSsoOnly,
    jitProvisioningEnabled: row.idpJitProvisioningEnabled,
    oidcIssuerUrl: row.idpOidcIssuerUrl,
    oidcClientId: row.idpOidcClientId,
    hasOidcClientSecret: Boolean(row.idpOidcClientSecretEnc),
    oidcAuthorizationEndpoint: row.idpOidcAuthorizationEndpoint,
    oidcTokenEndpoint: row.idpOidcTokenEndpoint,
    oidcJwksUri: row.idpOidcJwksUri,
    oidcScopes: row.idpOidcScopes,
    samlEntityId: row.idpSamlEntityId,
    samlSsoUrl: row.idpSamlSsoUrl,
    samlCertSha256: row.idpSamlCertSha256,
    samlNameIdFormat: row.idpSamlNameIdFormat,
    samlMetadataPath:
      row.idpProtocol === "SAML_2_0"
        ? `/api/auth/sso/saml/${row.idpId}/metadata`
        : null,
    samlAcsPath:
      row.idpProtocol === "SAML_2_0"
        ? `/api/auth/sso/saml/${row.idpId}/acs`
        : null,
    oidcCallbackPath:
      row.idpProtocol === "OIDC"
        ? `/api/auth/sso/oidc/${row.idpId}/callback`
        : null,
    lastVerifiedAt: row.idpLastVerifiedAt?.toISOString() ?? null,
    createdAt: row.idpCreatedAt.toISOString(),
    updatedAt: row.idpUpdatedAt.toISOString(),
  };
}

function mapRedactedScimToken(
  row: typeof scimTokens.$inferSelect
): RedactedScimTokenDto {
  const isExpired =
    row.scmStatus === "ACTIVE" &&
    row.scmExpiresAt !== null &&
    row.scmExpiresAt.getTime() <= Date.now();
  return {
    scmId: row.scmId,
    name: row.scmName,
    tokenPrefix: row.scmTokenPrefix,
    status: isExpired ? "EXPIRED" : row.scmStatus,
    expiresAt: row.scmExpiresAt?.toISOString() ?? null,
    lastUsedAt: row.scmLastUsedAt?.toISOString() ?? null,
    lastUsedIp: row.scmLastUsedIp,
    revokedAt: row.scmRevokedAt?.toISOString() ?? null,
    createdAt: row.scmCreatedAt.toISOString(),
  };
}

function handleEngineErrorAsModuleError(error: unknown): never {
  if (error instanceof SsoScimEngineError) {
    throw new ModuleError(error.httpStatus, error.code, error.message);
  }
  throw error;
}

// =============================================================================
// Governance Admin Operations
// =============================================================================

export async function getEnterpriseSsoScimState(
  ctx: VerifiedSessionContext
): Promise<EnterpriseSsoScimStateDto> {
  const { orgId } = assertGlobalSsoReadAccess(ctx);
  const appBase = resolveAppBaseUrl();

  return withTenantContext(orgId, async (tx) => {
    const [domainRows, providerRows, tokenRows, [entRow]] = await Promise.all([
      tx
        .select()
        .from(organizationDomains)
        .where(eq(organizationDomains.dmnOrgId, orgId))
        .orderBy(asc(organizationDomains.dmnHostname)),
      tx
        .select()
        .from(identityProviders)
        .where(eq(identityProviders.idpOrgId, orgId))
        .orderBy(desc(identityProviders.idpCreatedAt)),
      tx
        .select()
        .from(scimTokens)
        .where(eq(scimTokens.scmOrgId, orgId))
        .orderBy(desc(scimTokens.scmCreatedAt)),
      tx
        .select({ entOverridesJson: organizationEntitlements.entOverridesJson })
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, orgId))
        .limit(1),
    ]);

    const domainById = new Map(domainRows.map((d) => [d.dmnId, d]));
    const overrides = (entRow?.entOverridesJson ?? {}) as Record<
      string,
      unknown
    >;

    return {
      ok: true as const,
      canManage: ctx.isOwner,
      sessionIsFresh: ctx.session.isFresh,
      enterpriseSsoEnabled: overrides.enterprise_sso_enabled !== false,
      scimEnabled: overrides.scim_enabled !== false,
      scimBaseUrl: `${appBase}/api/scim/v2`,
      spEntityIdBase: `${appBase}/api/auth/sso/saml`,
      domains: domainRows.map((d) => ({
        dmnId: d.dmnId,
        hostname: d.dmnHostname,
        isVerified: d.dmnIsVerified,
      })),
      providers: providerRows.map((row) =>
        mapRedactedIdp(row, domainById.get(row.idpDmnId))
      ),
      scimTokens: tokenRows.map(mapRedactedScimToken),
    };
  });
}

export async function createIdentityProvider(
  ctx: VerifiedSessionContext,
  input: CreateIdpInput,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly provider: RedactedIdpDto }> {
  const { orgId, memId } = assertOwnerSsoMutationAccess(ctx);

  if (input.enforceSsoOnly && input.status !== "ACTIVE") {
    throw new ModuleError(
      422,
      "422_ENFORCE_REQUIRES_ACTIVE_IDP",
      "Enforce SSO-only mode requires the identity provider status to be ACTIVE."
    );
  }

  let oidcIssuerUrl: string | null = null;
  let oidcAuthorizationEndpoint: string | null = null;
  let oidcTokenEndpoint: string | null = null;
  let oidcJwksUri: string | null = null;
  let oidcClientSecretEnc: string | null = null;
  let samlEntityId: string | null = null;
  let samlSsoUrl: string | null = null;
  let samlX509CertPem: string | null = null;
  let samlCertSha256: string | null = null;

  if (input.protocol === "OIDC") {
    oidcIssuerUrl = validateRequiredIdpUrl(input.oidcIssuerUrl, "OIDC Issuer URL");
    oidcAuthorizationEndpoint = validateOptionalIdpUrl(
      input.oidcAuthorizationEndpoint,
      "OIDC Authorization Endpoint"
    );
    oidcTokenEndpoint = validateOptionalIdpUrl(
      input.oidcTokenEndpoint,
      "OIDC Token Endpoint"
    );
    oidcJwksUri = validateOptionalIdpUrl(input.oidcJwksUri, "OIDC JWKS URI");

    if (input.oidcClientSecret) {
      oidcClientSecretEnc = encryptSecretAtRest(
        input.oidcClientSecret,
        resolveSsoEncryptionMasterSecret()
      );
    }
  } else {
    samlEntityId = input.samlEntityId.trim();
    samlSsoUrl = validateRequiredIdpUrl(input.samlSsoUrl, "SAML SSO URL");
    try {
      const certInfo = validateSamlCertificatePem(input.samlX509CertPem);
      samlX509CertPem = certInfo.normalizedPem;
      samlCertSha256 = certInfo.sha256Fingerprint;
    } catch (err) {
      handleEngineErrorAsModuleError(err);
    }
  }

  return withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [domainRow] = await tx
      .select()
      .from(organizationDomains)
      .where(
        and(
          eq(organizationDomains.dmnId, input.dmnId),
          eq(organizationDomains.dmnOrgId, orgId)
        )
      )
      .limit(1);

    if (!domainRow) {
      throw new ModuleError(
        403,
        "403_CROSS_TENANT_DOMAIN_FORBIDDEN",
        "403 Forbidden (403_CROSS_TENANT_DOMAIN_FORBIDDEN): Selected domain does not belong to this organization."
      );
    }

    if (input.status === "ACTIVE" && !domainRow.dmnIsVerified) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): Verify DNS TXT ownership for ${domainRow.dmnHostname} before activating this identity provider.`
      );
    }

    const [created] = await tx
      .insert(identityProviders)
      .values({
        idpOrgId: orgId,
        idpDmnId: domainRow.dmnId,
        idpProtocol: input.protocol,
        idpDisplayName: input.displayName.trim(),
        idpStatus: input.status,
        idpEnforceSsoOnly: input.enforceSsoOnly,
        idpJitProvisioningEnabled: input.jitProvisioningEnabled,
        idpOidcIssuerUrl: oidcIssuerUrl,
        idpOidcClientId: input.protocol === "OIDC" ? input.oidcClientId.trim() : null,
        idpOidcClientSecretEnc: oidcClientSecretEnc,
        idpOidcAuthorizationEndpoint: oidcAuthorizationEndpoint,
        idpOidcTokenEndpoint: oidcTokenEndpoint,
        idpOidcJwksUri: oidcJwksUri,
        idpOidcScopes:
          input.protocol === "OIDC" ? input.oidcScopes : "openid email profile",
        idpSamlEntityId: samlEntityId,
        idpSamlSsoUrl: samlSsoUrl,
        idpSamlX509CertPem: samlX509CertPem,
        idpSamlCertSha256: samlCertSha256,
        idpSamlNameIdFormat:
          input.protocol === "SAML_2_0"
            ? input.samlNameIdFormat
            : "urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress",
        idpCreatedByUsrId: ctx.user.id,
        idpUpdatedByUsrId: ctx.user.id,
        idpLastVerifiedAt: input.status === "ACTIVE" ? new Date() : null,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SSO_PROVIDER_CREATED",
      entityTable: "identity_providers",
      entityId: created.idpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        idp_protocol: created.idpProtocol,
        idp_display_name: created.idpDisplayName,
        idp_status: created.idpStatus,
        idp_enforce_sso_only: created.idpEnforceSsoOnly,
        dmn_hostname: domainRow.dmnHostname,
        has_oidc_client_secret: Boolean(created.idpOidcClientSecretEnc),
        saml_cert_sha256: created.idpSamlCertSha256,
        summary: `Configured ${created.idpProtocol} identity provider "${created.idpDisplayName}" for ${domainRow.dmnHostname} (${created.idpStatus}).`,
      },
    });

    return {
      ok: true as const,
      provider: mapRedactedIdp(created, domainRow),
    };
  });
}

export async function updateIdentityProvider(
  ctx: VerifiedSessionContext,
  idpId: string,
  input: UpdateIdpInput,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly provider: RedactedIdpDto }> {
  const { orgId, memId } = assertOwnerSsoMutationAccess(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existing] = await tx
      .select()
      .from(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_IDP_NOT_FOUND",
        "Identity provider could not be found in this organization."
      );
    }

    const [domainRow] = await tx
      .select()
      .from(organizationDomains)
      .where(eq(organizationDomains.dmnId, existing.idpDmnId))
      .limit(1);

    const nextStatus = input.status ?? existing.idpStatus;
    if (nextStatus === "ACTIVE" && !domainRow?.dmnIsVerified) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        "412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): Domain must be DNS-verified before activating this identity provider."
      );
    }

    let nextEnforceSsoOnly = input.enforceSsoOnly ?? existing.idpEnforceSsoOnly;
    if (nextStatus !== "ACTIVE") {
      if (input.enforceSsoOnly === true) {
        throw new ModuleError(
          422,
          "422_ENFORCE_REQUIRES_ACTIVE_IDP",
          "Enforce SSO-only mode requires the identity provider status to be ACTIVE."
        );
      }
      nextEnforceSsoOnly = false;
    }

    const patch: Partial<typeof identityProviders.$inferInsert> = {
      idpDisplayName: input.displayName?.trim() ?? existing.idpDisplayName,
      idpStatus: nextStatus,
      idpEnforceSsoOnly: nextEnforceSsoOnly,
      idpJitProvisioningEnabled:
        input.jitProvisioningEnabled ?? existing.idpJitProvisioningEnabled,
      idpUpdatedByUsrId: ctx.user.id,
      idpUpdatedAt: new Date(),
    };

    if (existing.idpProtocol === "OIDC") {
      if (input.oidcIssuerUrl !== undefined) {
        patch.idpOidcIssuerUrl = validateRequiredIdpUrl(
          input.oidcIssuerUrl,
          "OIDC Issuer URL"
        );
      }
      if (input.oidcClientId !== undefined) {
        patch.idpOidcClientId = input.oidcClientId.trim();
      }
      if (input.oidcClientSecret !== undefined) {
        patch.idpOidcClientSecretEnc = encryptSecretAtRest(
          input.oidcClientSecret,
          resolveSsoEncryptionMasterSecret()
        );
      }
      if (input.oidcAuthorizationEndpoint !== undefined) {
        patch.idpOidcAuthorizationEndpoint = validateOptionalIdpUrl(
          input.oidcAuthorizationEndpoint,
          "OIDC Authorization Endpoint"
        );
      }
      if (input.oidcTokenEndpoint !== undefined) {
        patch.idpOidcTokenEndpoint = validateOptionalIdpUrl(
          input.oidcTokenEndpoint,
          "OIDC Token Endpoint"
        );
      }
      if (input.oidcJwksUri !== undefined) {
        patch.idpOidcJwksUri = validateOptionalIdpUrl(
          input.oidcJwksUri,
          "OIDC JWKS URI"
        );
      }
      if (input.oidcScopes !== undefined) {
        patch.idpOidcScopes = input.oidcScopes;
      }
    } else {
      if (input.samlEntityId !== undefined) {
        patch.idpSamlEntityId = input.samlEntityId.trim();
      }
      if (input.samlSsoUrl !== undefined) {
        patch.idpSamlSsoUrl = validateRequiredIdpUrl(
          input.samlSsoUrl,
          "SAML SSO URL"
        );
      }
      if (input.samlX509CertPem !== undefined) {
        try {
          const certInfo = validateSamlCertificatePem(input.samlX509CertPem);
          patch.idpSamlX509CertPem = certInfo.normalizedPem;
          patch.idpSamlCertSha256 = certInfo.sha256Fingerprint;
        } catch (err) {
          handleEngineErrorAsModuleError(err);
        }
      }
      if (input.samlNameIdFormat !== undefined) {
        patch.idpSamlNameIdFormat = input.samlNameIdFormat;
      }
    }

    if (nextStatus === "ACTIVE" && existing.idpStatus !== "ACTIVE") {
      patch.idpLastVerifiedAt = new Date();
    }

    const [updated] = await tx
      .update(identityProviders)
      .set(patch)
      .where(
        and(
          eq(identityProviders.idpId, existing.idpId),
          eq(identityProviders.idpOrgId, orgId)
        )
      )
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SSO_PROVIDER_UPDATED",
      entityTable: "identity_providers",
      entityId: updated.idpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        idp_status: existing.idpStatus,
        idp_enforce_sso_only: existing.idpEnforceSsoOnly,
        idp_jit_provisioning_enabled: existing.idpJitProvisioningEnabled,
      },
      afterJson: {
        idp_status: updated.idpStatus,
        idp_enforce_sso_only: updated.idpEnforceSsoOnly,
        idp_jit_provisioning_enabled: updated.idpJitProvisioningEnabled,
        summary: `Updated ${updated.idpProtocol} identity provider "${updated.idpDisplayName}" (status=${updated.idpStatus}, enforceSsoOnly=${String(updated.idpEnforceSsoOnly)}).`,
      },
    });

    return {
      ok: true as const,
      provider: mapRedactedIdp(updated, domainRow),
    };
  });
}

export async function deleteIdentityProvider(
  ctx: VerifiedSessionContext,
  idpId: string,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly idpId: string }> {
  const { orgId, memId } = assertOwnerSsoMutationAccess(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [deleted] = await tx
      .delete(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId)
        )
      )
      .returning();

    if (!deleted) {
      throw new ModuleError(
        404,
        "404_IDP_NOT_FOUND",
        "Identity provider could not be found in this organization."
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SSO_PROVIDER_DELETED",
      entityTable: "identity_providers",
      entityId: deleted.idpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        idp_protocol: deleted.idpProtocol,
        idp_display_name: deleted.idpDisplayName,
        idp_status: deleted.idpStatus,
      },
      afterJson: {
        deleted: true,
        summary: `Deleted ${deleted.idpProtocol} identity provider "${deleted.idpDisplayName}".`,
      },
    });

    return { ok: true as const, idpId: deleted.idpId };
  });
}

export async function createScimToken(
  ctx: VerifiedSessionContext,
  input: CreateScimTokenInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly rawToken: string;
  readonly token: RedactedScimTokenDto;
}> {
  const { orgId, memId } = assertOwnerSsoMutationAccess(ctx);
  const generated = generateScimBearerToken();
  const expiresAt =
    typeof input.expiresInDays === "number"
      ? new Date(Date.now() + input.expiresInDays * 86_400_000)
      : null;

  return withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [created] = await tx
      .insert(scimTokens)
      .values({
        scmOrgId: orgId,
        scmName: input.name.trim(),
        scmTokenPrefix: generated.tokenPrefix,
        scmTokenHash: generated.tokenHash,
        scmStatus: "ACTIVE",
        scmExpiresAt: expiresAt,
        scmCreatedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SCIM_TOKEN_CREATED",
      entityTable: "scim_tokens",
      entityId: created.scmId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        scm_name: created.scmName,
        scm_token_prefix: created.scmTokenPrefix,
        scm_expires_at: created.scmExpiresAt?.toISOString() ?? null,
        summary: `Generated SCIM 2.0 bearer token "${created.scmName}" (${created.scmTokenPrefix}...).`,
      },
    });

    return {
      ok: true as const,
      rawToken: generated.rawToken,
      token: mapRedactedScimToken(created),
    };
  });
}

export async function revokeScimToken(
  ctx: VerifiedSessionContext,
  scmId: string,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly token: RedactedScimTokenDto }> {
  const { orgId, memId } = assertOwnerSsoMutationAccess(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existing] = await tx
      .select()
      .from(scimTokens)
      .where(
        and(eq(scimTokens.scmId, scmId), eq(scimTokens.scmOrgId, orgId))
      )
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_SCIM_TOKEN_NOT_FOUND",
        "SCIM token could not be found in this organization."
      );
    }

    if (existing.scmStatus === "REVOKED") {
      return {
        ok: true as const,
        token: mapRedactedScimToken(existing),
      };
    }

    const [updated] = await tx
      .update(scimTokens)
      .set({
        scmStatus: "REVOKED",
        scmRevokedByUsrId: ctx.user.id,
        scmRevokedAt: new Date(),
        scmUpdatedAt: new Date(),
      })
      .where(
        and(eq(scimTokens.scmId, scmId), eq(scimTokens.scmOrgId, orgId))
      )
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SCIM_TOKEN_REVOKED",
      entityTable: "scim_tokens",
      entityId: updated.scmId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { scm_status: existing.scmStatus },
      afterJson: {
        scm_status: "REVOKED",
        scm_token_prefix: updated.scmTokenPrefix,
        summary: `Revoked SCIM 2.0 bearer token "${updated.scmName}" (${updated.scmTokenPrefix}...).`,
      },
    });

    return {
      ok: true as const,
      token: mapRedactedScimToken(updated),
    };
  });
}

// =============================================================================
// Public SSO Discovery, OIDC Handshake & SAML 2.0 ACS Runtime
// =============================================================================

export type SsoDiscoverResult =
  | { readonly ssoAvailable: false }
  | {
      readonly ssoAvailable: true;
      readonly idpId: string;
      readonly protocol: "OIDC" | "SAML_2_0";
      readonly displayName: string;
      readonly enforceSsoOnly: boolean;
      readonly authorizePath: string | null;
      readonly metadataPath: string | null;
    };

export async function discoverSsoByEmail(
  rawEmail: string
): Promise<SsoDiscoverResult> {
  const normalized = rawEmail.trim().toLowerCase();
  const atIdx = normalized.lastIndexOf("@");
  if (atIdx <= 0) {
    return { ssoAvailable: false };
  }
  const domain = normalized.slice(atIdx + 1);
  if (!domain || !domain.includes(".")) {
    return { ssoAvailable: false };
  }

  return withPreTenantLookupContext(async (tx) => {
    const rows = await tx
      .select({
        idpId: identityProviders.idpId,
        idpProtocol: identityProviders.idpProtocol,
        idpDisplayName: identityProviders.idpDisplayName,
        idpEnforceSsoOnly: identityProviders.idpEnforceSsoOnly,
      })
      .from(organizationDomains)
      .innerJoin(
        identityProviders,
        eq(identityProviders.idpDmnId, organizationDomains.dmnId)
      )
      .where(
        and(
          eq(organizationDomains.dmnHostname, domain),
          eq(organizationDomains.dmnIsVerified, true),
          eq(identityProviders.idpStatus, "ACTIVE")
        )
      )
      .orderBy(desc(identityProviders.idpEnforceSsoOnly), asc(identityProviders.idpProtocol))
      .limit(1);

    const matched = rows[0];
    if (!matched) {
      return { ssoAvailable: false as const };
    }

    return {
      ssoAvailable: true as const,
      idpId: matched.idpId,
      protocol: matched.idpProtocol,
      displayName: matched.idpDisplayName,
      enforceSsoOnly: matched.idpEnforceSsoOnly,
      authorizePath:
        matched.idpProtocol === "OIDC"
          ? `/api/auth/sso/oidc/${matched.idpId}/authorize`
          : null,
      metadataPath:
        matched.idpProtocol === "SAML_2_0"
          ? `/api/auth/sso/saml/${matched.idpId}/metadata`
          : null,
    };
  });
}

async function resolveActiveIdpOrgId(
  idpId: string,
  expectedProtocol: "OIDC" | "SAML_2_0"
): Promise<{ readonly orgId: string; readonly dmnId: string }> {
  const row = await withPreTenantLookupContext(async (tx) => {
    const [found] = await tx
      .select({
        idpOrgId: identityProviders.idpOrgId,
        idpDmnId: identityProviders.idpDmnId,
        idpStatus: identityProviders.idpStatus,
        idpProtocol: identityProviders.idpProtocol,
      })
      .from(identityProviders)
      .where(eq(identityProviders.idpId, idpId))
      .limit(1);
    return found ?? null;
  });

  if (!row || row.idpStatus !== "ACTIVE" || row.idpProtocol !== expectedProtocol) {
    throw new ModuleError(
      404,
      "404_IDP_NOT_FOUND",
      "Active identity provider could not be found."
    );
  }

  return { orgId: row.idpOrgId, dmnId: row.idpDmnId };
}

async function resolveOrJitProvisionSsoUser(
  tx: LoombraceTx,
  params: {
    readonly orgId: string;
    readonly idpId: string;
    readonly protocol: "OIDC" | "SAML_2_0";
    readonly email: string;
    readonly displayName: string | null;
    readonly jitEnabled: boolean;
    readonly requestMeta: TrustedRequestMeta;
  }
): Promise<{ readonly userId: string; readonly memId: string }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (isSharedMailboxEmail(normalizedEmail)) {
    throw new ModuleError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      "Shared or role-based mailboxes cannot authenticate via SSO."
    );
  }

  const [existingUser] = await tx
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (existingUser) {
    const [membership] = await tx
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.memOrgId, params.orgId),
          eq(organizationMemberships.memUsrId, existingUser.id)
        )
      )
      .limit(1);

    if (membership) {
      if (membership.memStatus !== "ACTIVE") {
        await writeAuditLog(tx, {
          orgId: params.orgId,
          actorUsrId: existingUser.id,
          actorMemId: membership.memId,
          actorType: "SYSTEM",
          action: "SSO_LOGIN_REJECTED",
          entityTable: "identity_providers",
          entityId: params.idpId,
          outcome: "BLOCKED",
          requestMeta: params.requestMeta,
          afterJson: {
            reason: "MEMBERSHIP_INACTIVE",
            protocol: params.protocol,
          },
        });
        throw new ModuleError(
          403,
          "403_MEMBERSHIP_INACTIVE",
          "Your organization membership is not active."
        );
      }
      return { userId: existingUser.id, memId: membership.memId };
    }
  }

  if (!params.jitEnabled) {
    await writeAuditLog(tx, {
      orgId: params.orgId,
      actorUsrId: existingUser?.id ?? null,
      actorMemId: null,
      actorType: "SYSTEM",
      action: "SSO_LOGIN_REJECTED",
      entityTable: "identity_providers",
      entityId: params.idpId,
      outcome: "BLOCKED",
      requestMeta: params.requestMeta,
      afterJson: {
        reason: "JIT_PROVISIONING_DISABLED",
        protocol: params.protocol,
      },
    });
    throw new ModuleError(
      403,
      "403_SSO_ACCOUNT_NOT_PROVISIONED",
      "No active organization membership matches this SSO account and JIT provisioning is disabled."
    );
  }

  // JIT provisioning strictly at EMPLOYEE base access level + seat cap enforcement
  if (existingUser?.usrIsPlatformSuperadmin) {
    throw new ModuleError(
      403,
      "403_SSO_PRIVILEGE_CEILING",
      "Platform Superadmin accounts cannot be JIT-provisioned into tenant SSO."
    );
  }

  const lockRows = await tx.execute(sql`
    SELECT ent_max_active_employees
    FROM public.organization_entitlements
    WHERE ent_org_id = ${params.orgId}::uuid
    FOR UPDATE
  `);
  const maxEmployees = Number(
    (lockRows as unknown as Array<{ ent_max_active_employees?: unknown }>)[0]
      ?.ent_max_active_employees ?? 0
  );
  const activeEmpRows = await tx
    .select({ empId: employees.empId })
    .from(employees)
    .where(
      and(
        eq(employees.empOrgId, params.orgId),
        eq(employees.empLifecycleStatus, "ACTIVE")
      )
    );
  if (activeEmpRows.length >= maxEmployees) {
    throw new ModuleError(
      409,
      "409_SEAT_CAP_EXCEEDED",
      `Active employee seat cap (${maxEmployees}) reached; cannot JIT provision additional SSO user.`
    );
  }

  const [employeeGroup] = await tx
    .select({ grpId: permissionGroups.grpId })
    .from(permissionGroups)
    .where(
      and(
        eq(permissionGroups.grpOrgId, params.orgId),
        eq(permissionGroups.grpCode, "EMPLOYEE")
      )
    )
    .limit(1);
  const [rootOu] = await tx
    .select({ ouId: orgUnits.ouId })
    .from(orgUnits)
    .where(
      and(
        eq(orgUnits.ouOrgId, params.orgId),
        isNull(orgUnits.ouArchivedAt),
        eq(orgUnits.ouDepth, 0)
      )
    )
    .limit(1);

  if (!employeeGroup || !rootOu) {
    throw new ModuleError(
      500,
      "500_TENANT_DEFAULTS_MISSING",
      "Tenant EMPLOYEE permission group or root organization unit is missing."
    );
  }

  const resolvedName =
    params.displayName?.trim() || normalizedEmail.split("@")[0] || "SSO Employee";

  const userId =
    existingUser?.id ??
    (
      await tx
        .insert(users)
        .values({
          email: normalizedEmail,
          emailVerified: true,
          name: resolvedName,
          twoFactorEnabled: false,
          usrIsPlatformSuperadmin: false,
        })
        .returning({ id: users.id })
    )[0]!.id;

  const [mem] = await tx
    .insert(organizationMemberships)
    .values({
      memOrgId: params.orgId,
      memUsrId: userId,
      memBaseAccessLevel: "EMPLOYEE",
      memStatus: "ACTIVE",
      memPrimaryGrpId: employeeGroup.grpId,
      memIsDpo: false,
      memIsBreakGlass: false,
      memIdleTimeoutMins: 60,
    })
    .returning({ memId: organizationMemberships.memId });

  await tx.insert(membershipGroupScopes).values({
    mgsOrgId: params.orgId,
    mgsMemId: mem.memId,
    mgsGrpId: employeeGroup.grpId,
    mgsScopeType: "SELF",
    mgsOuId: rootOu.ouId,
    mgsIncludeChildren: false,
  });

  await tx.insert(employees).values({
    empOrgId: params.orgId,
    empMemId: mem.memId,
    empOuId: rootOu.ouId,
    empCode: `SSO-${randomUUID().slice(0, 8).toUpperCase()}`,
    empLegalFullName: resolvedName,
    empJobTitle: "Team Member",
    empWorkEmail: normalizedEmail,
    empEmploymentType: "REGULAR",
    empLifecycleStatus: "ACTIVE",
    empIsAttendanceTracked: true,
    empActualStartDate: new Date().toISOString().slice(0, 10),
  });

  return { userId, memId: mem.memId };
}

export async function beginOidcAuthorization(idpId: string): Promise<{
  readonly redirectUrl: string;
  readonly txSetCookieHeader: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
}> {
  const { orgId } = await resolveActiveIdpOrgId(idpId, "OIDC");
  const appBase = resolveAppBaseUrl();
  const redirectUri = `${appBase}/api/auth/sso/oidc/${idpId}/callback`;

  const idpRow = await withTenantContext(orgId, async (tx) => {
    const [found] = await tx
      .select()
      .from(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId),
          eq(identityProviders.idpStatus, "ACTIVE")
        )
      )
      .limit(1);
    return found ?? null;
  });

  if (!idpRow || !idpRow.idpOidcClientId || !idpRow.idpOidcIssuerUrl) {
    throw new ModuleError(
      404,
      "404_IDP_NOT_FOUND",
      "Active OIDC identity provider configuration is incomplete."
    );
  }

  const authEndpoint =
    idpRow.idpOidcAuthorizationEndpoint ??
    `${idpRow.idpOidcIssuerUrl.replace(/\/+$/, "")}/authorize`;

  const pkce = generatePkcePair();
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");

  let redirectUrl: string;
  try {
    redirectUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: authEndpoint,
      clientId: idpRow.idpOidcClientId,
      redirectUri,
      scope: idpRow.idpOidcScopes,
      state,
      nonce,
      codeChallenge: pkce.codeChallenge,
    });
  } catch (err) {
    handleEngineErrorAsModuleError(err);
  }

  const signedTx = signOidcTxCookiePayload(
    {
      idpId,
      state,
      nonce,
      codeVerifier: pkce.codeVerifier,
      issuedAtMs: Date.now(),
    },
    resolveSsoEncryptionMasterSecret()
  );

  const txSetCookieHeader = serializeSetCookieHeader(
    OIDC_TX_COOKIE_NAME,
    signedTx,
    {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: isHttpsAppBaseUrl(),
      maxAge: Math.floor(OIDC_TX_MAX_AGE_MS / 1000),
    }
  );

  return {
    redirectUrl,
    txSetCookieHeader,
    state,
    nonce,
    codeVerifier: pkce.codeVerifier,
  };
}

export type OidcExchangeAndVerifyFn = (input: {
  readonly idpId: string;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly expectedIssuer: string;
  readonly expectedClientId: string;
  readonly expectedNonce: string;
  readonly expectedEmailDomain: string;
  readonly tokenEndpoint: string | null;
  readonly jwksUri: string | null;
  readonly clientSecret: string | null;
}) => Promise<VerifiedOidcClaims>;

async function defaultOidcExchangeAndVerify(
  input: Parameters<OidcExchangeAndVerifyFn>[0]
): Promise<VerifiedOidcClaims> {
  const tokenEndpoint =
    input.tokenEndpoint ?? `${input.expectedIssuer.replace(/\/+$/, "")}/token`;
  const jwksUri =
    input.jwksUri ?? `${input.expectedIssuer.replace(/\/+$/, "")}/jwks.json`;

  const tokenCheck = validateIdpEndpointUrl(tokenEndpoint);
  if (!tokenCheck.ok) {
    throw new ModuleError(422, tokenCheck.code, tokenCheck.message);
  }
  const jwksCheck = validateIdpEndpointUrl(jwksUri);
  if (!jwksCheck.ok) {
    throw new ModuleError(422, jwksCheck.code, jwksCheck.message);
  }

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.expectedClientId,
    code_verifier: input.codeVerifier,
  });
  if (input.clientSecret) {
    form.set("client_secret", input.clientSecret);
  }

  const tokenRes = await fetch(tokenCheck.normalizedUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(8_000),
  });
  if (!tokenRes.ok) {
    throw new ModuleError(
      401,
      "401_OIDC_EXCHANGE_FAILED",
      `OIDC token endpoint rejected authorization code (HTTP ${tokenRes.status}).`
    );
  }

  const tokenJson = (await tokenRes.json()) as { id_token?: unknown };
  const idToken =
    typeof tokenJson.id_token === "string" ? tokenJson.id_token : "";
  if (!idToken) {
    throw new ModuleError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC token response did not include an id_token."
    );
  }

  const headerPart = idToken.split(".")[0];
  let kid: string | undefined;
  try {
    const header = JSON.parse(
      Buffer.from(headerPart, "base64url").toString("utf8")
    ) as { kid?: unknown };
    if (typeof header.kid === "string") {
      kid = header.kid;
    }
  } catch {
    throw new ModuleError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "OIDC ID token header is malformed."
    );
  }

  const jwksRes = await fetch(jwksCheck.normalizedUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!jwksRes.ok) {
    throw new ModuleError(
      401,
      "401_OIDC_JWKS_UNAVAILABLE",
      `Unable to retrieve IdP JWKS keys (HTTP ${jwksRes.status}).`
    );
  }
  const jwks = (await jwksRes.json()) as {
    keys?: Array<JsonWebKey & { kid?: string; use?: string }>;
  };
  const candidates = Array.isArray(jwks.keys) ? jwks.keys : [];
  const selectedJwk =
    (kid ? candidates.find((k) => k.kid === kid) : undefined) ??
    candidates.find((k) => !k.use || k.use === "sig");
  if (!selectedJwk) {
    throw new ModuleError(
      401,
      "401_INVALID_OIDC_TOKEN",
      "No matching signing key found in IdP JWKS."
    );
  }

  try {
    return verifyOidcIdTokenJwt({
      idToken,
      expectedIssuer: input.expectedIssuer,
      expectedAudience: input.expectedClientId,
      expectedNonce: input.expectedNonce,
      publicKeyPemOrJwk: selectedJwk,
      expectedEmailDomain: input.expectedEmailDomain,
    });
  } catch (err) {
    handleEngineErrorAsModuleError(err);
  }
}

export async function completeOidcCallback(
  idpId: string,
  params: {
    readonly code: string;
    readonly state: string;
    readonly txCookieValue: string | null;
  },
  requestMeta: TrustedRequestMeta,
  options?: {
    readonly oidcExchangeAndVerify?: OidcExchangeAndVerifyFn;
  }
): Promise<{
  readonly ok: true;
  readonly session: MintedBetterAuthSession;
  readonly clearTxCookieHeader: string;
  readonly email: string;
  readonly orgId: string;
}> {
  const clearTxCookieHeader = buildClearCookieHeader(OIDC_TX_COOKIE_NAME);
  const masterSecret = resolveSsoEncryptionMasterSecret();

  let txPayload;
  try {
    txPayload = verifyOidcTxCookiePayload(params.txCookieValue, masterSecret);
  } catch (err) {
    handleEngineErrorAsModuleError(err);
  }

  if (
    txPayload.idpId !== idpId ||
    !params.state ||
    !constantTimeStringEqual(params.state, txPayload.state)
  ) {
    throw new ModuleError(
      401,
      "401_OIDC_STATE_MISMATCH",
      "OIDC callback state parameter did not match the signed handshake cookie."
    );
  }

  const { orgId } = await resolveActiveIdpOrgId(idpId, "OIDC");
  const appBase = resolveAppBaseUrl();
  const redirectUri = `${appBase}/api/auth/sso/oidc/${idpId}/callback`;

  const config = await withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, { requestMeta });
    const [idpRow] = await tx
      .select()
      .from(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId),
          eq(identityProviders.idpStatus, "ACTIVE")
        )
      )
      .limit(1);
    if (!idpRow) {
      throw new ModuleError(
        404,
        "404_IDP_NOT_FOUND",
        "Active OIDC identity provider could not be found."
      );
    }
    const [domainRow] = await tx
      .select()
      .from(organizationDomains)
      .where(eq(organizationDomains.dmnId, idpRow.idpDmnId))
      .limit(1);
    if (!domainRow || !domainRow.dmnIsVerified) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        "Bound corporate domain is not verified."
      );
    }
    return { idpRow, domainRow };
  });

  const clientSecret = config.idpRow.idpOidcClientSecretEnc
    ? decryptSecretAtRest(config.idpRow.idpOidcClientSecretEnc, masterSecret)
    : null;

  const exchangeFn = options?.oidcExchangeAndVerify ?? defaultOidcExchangeAndVerify;
  let claims: VerifiedOidcClaims;
  try {
    claims = await exchangeFn({
      idpId,
      code: params.code,
      codeVerifier: txPayload.codeVerifier,
      redirectUri,
      expectedIssuer: config.idpRow.idpOidcIssuerUrl!,
      expectedClientId: config.idpRow.idpOidcClientId!,
      expectedNonce: txPayload.nonce,
      expectedEmailDomain: config.domainRow.dmnHostname,
      tokenEndpoint: config.idpRow.idpOidcTokenEndpoint,
      jwksUri: config.idpRow.idpOidcJwksUri,
      clientSecret,
    });
  } catch (err) {
    handleEngineErrorAsModuleError(err);
  }

  const resolvedIdentity = await withTenantContext(orgId, async (tx) => {
    const resolved = await resolveOrJitProvisionSsoUser(tx, {
      orgId,
      idpId,
      protocol: "OIDC",
      email: claims.email,
      displayName: claims.name,
      jitEnabled: config.idpRow.idpJitProvisioningEnabled,
      requestMeta,
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: resolved.userId,
      actorMemId: resolved.memId,
      actorType: "HUMAN",
      action: "SSO_LOGIN_SUCCEEDED",
      entityTable: "identity_providers",
      entityId: idpId,
      outcome: "ALLOWED",
      requestMeta,
      afterJson: {
        protocol: "OIDC",
        email: claims.email,
        asserted_mfa: claims.assertedMfa,
        summary: `Authenticated ${claims.email} via OIDC provider "${config.idpRow.idpDisplayName}".`,
      },
    });

    return resolved;
  });

  const minted = await mintBetterAuthSessionForSso({
    userId: resolvedIdentity.userId,
    orgId,
    assertedMfa: claims.assertedMfa,
    requestMeta,
  });

  return {
    ok: true as const,
    session: minted,
    clearTxCookieHeader,
    email: claims.email,
    orgId,
  };
}

export async function getSamlSpMetadataXml(idpId: string): Promise<string> {
  const { orgId } = await resolveActiveIdpOrgId(idpId, "SAML_2_0");
  const appBase = resolveAppBaseUrl();
  const spEntityId = `${appBase}/api/auth/sso/saml/${idpId}/metadata`;
  const acsUrl = `${appBase}/api/auth/sso/saml/${idpId}/acs`;

  const nameIdFormat = await withTenantContext(orgId, async (tx) => {
    const [found] = await tx
      .select({ idpSamlNameIdFormat: identityProviders.idpSamlNameIdFormat })
      .from(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId)
        )
      )
      .limit(1);
    return found?.idpSamlNameIdFormat;
  });

  return buildSamlSpMetadataXml({ spEntityId, acsUrl, nameIdFormat });
}

export async function completeSamlAcs(
  idpId: string,
  rawSamlResponse: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly session: MintedBetterAuthSession;
  readonly email: string;
  readonly orgId: string;
  readonly assertionId: string;
}> {
  const { orgId } = await resolveActiveIdpOrgId(idpId, "SAML_2_0");
  const appBase = resolveAppBaseUrl();
  const spEntityId = `${appBase}/api/auth/sso/saml/${idpId}/metadata`;
  const acsUrl = `${appBase}/api/auth/sso/saml/${idpId}/acs`;

  const decodedXml = rawSamlResponse.trim().startsWith("<")
    ? rawSamlResponse
    : Buffer.from(rawSamlResponse.trim(), "base64").toString("utf8");

  const config = await withTenantContext(orgId, async (tx) => {
    await assertEnterpriseSsoEntitled(tx, orgId, { requestMeta });
    const [idpRow] = await tx
      .select()
      .from(identityProviders)
      .where(
        and(
          eq(identityProviders.idpId, idpId),
          eq(identityProviders.idpOrgId, orgId),
          eq(identityProviders.idpStatus, "ACTIVE")
        )
      )
      .limit(1);
    if (!idpRow || !idpRow.idpSamlEntityId || !idpRow.idpSamlX509CertPem) {
      throw new ModuleError(
        404,
        "404_IDP_NOT_FOUND",
        "Active SAML 2.0 identity provider configuration is incomplete."
      );
    }
    const [domainRow] = await tx
      .select()
      .from(organizationDomains)
      .where(eq(organizationDomains.dmnId, idpRow.idpDmnId))
      .limit(1);
    if (!domainRow || !domainRow.dmnIsVerified) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        "Bound corporate domain is not verified."
      );
    }
    return { idpRow, domainRow };
  });

  let assertion;
  try {
    assertion = parseAndValidateSamlResponseXml({
      xml: decodedXml,
      expectedAudience: spEntityId,
      expectedRecipient: acsUrl,
      expectedIssuer: config.idpRow.idpSamlEntityId!,
      expectedEmailDomain: config.domainRow.dmnHostname,
      certPem: config.idpRow.idpSamlX509CertPem!,
    });
  } catch (err) {
    handleEngineErrorAsModuleError(err);
  }

  // Reject replayed signed SAML assertions within their validity window
  await claimSamlAssertionReplayToken({
    idpId,
    orgId,
    assertionId: assertion.assertionId,
    notOnOrAfter: new Date(assertion.notOnOrAfterIso),
  });

  const resolvedIdentity = await withTenantContext(orgId, async (tx) => {
    const resolved = await resolveOrJitProvisionSsoUser(tx, {
      orgId,
      idpId,
      protocol: "SAML_2_0",
      email: assertion.email,
      displayName:
        assertion.displayName ??
        ([assertion.givenName, assertion.familyName]
          .filter(Boolean)
          .join(" ")
          .trim() ||
          null),
      jitEnabled: config.idpRow.idpJitProvisioningEnabled,
      requestMeta,
    });

    const assertionHash = createHash("sha256")
      .update(assertion.assertionId, "utf8")
      .digest("hex")
      .slice(0, 16);

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: resolved.userId,
      actorMemId: resolved.memId,
      actorType: "HUMAN",
      action: "SSO_LOGIN_SUCCEEDED",
      entityTable: "identity_providers",
      entityId: idpId,
      outcome: "ALLOWED",
      requestMeta,
      afterJson: {
        protocol: "SAML_2_0",
        email: assertion.email,
        assertion_hash_prefix: assertionHash,
        asserted_mfa: assertion.assertedMfa,
        summary: `Authenticated ${assertion.email} via SAML 2.0 provider "${config.idpRow.idpDisplayName}".`,
      },
    });

    return resolved;
  });

  const minted = await mintBetterAuthSessionForSso({
    userId: resolvedIdentity.userId,
    orgId,
    assertedMfa: assertion.assertedMfa,
    requestMeta,
  });

  return {
    ok: true as const,
    session: minted,
    email: assertion.email,
    orgId,
    assertionId: assertion.assertionId,
  };
}
