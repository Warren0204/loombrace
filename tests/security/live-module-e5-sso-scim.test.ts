import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getSessionContext } from "@/app/api/auth/session-context/route";
import { POST as postSsoDiscover } from "@/app/api/auth/sso/discover/route";
import { GET as getOidcAuthorize } from "@/app/api/auth/sso/oidc/[idpId]/authorize/route";
import { GET as getOidcCallback } from "@/app/api/auth/sso/oidc/[idpId]/callback/route";
import { POST as postSamlAcs } from "@/app/api/auth/sso/saml/[idpId]/acs/route";
import { GET as getSamlMetadata } from "@/app/api/auth/sso/saml/[idpId]/metadata/route";
import { GET as getScimGroups, POST as postScimGroup } from "@/app/api/scim/v2/Groups/route";
import { PATCH as patchScimGroup } from "@/app/api/scim/v2/Groups/[id]/route";
import { GET as getResourceTypes } from "@/app/api/scim/v2/ResourceTypes/route";
import { GET as getSchemas } from "@/app/api/scim/v2/Schemas/route";
import { GET as getSpConfig } from "@/app/api/scim/v2/ServiceProviderConfig/route";
import { GET as getScimUsers, POST as postScimUser } from "@/app/api/scim/v2/Users/route";
import {
  DELETE as deleteScimUser,
  GET as getScimUser,
  PATCH as patchScimUser,
} from "@/app/api/scim/v2/Users/[id]/route";
import { POST as postCreateIdp } from "@/app/api/workspace/sso/providers/route";
import {
  DELETE as deleteIdp,
  PATCH as patchIdp,
} from "@/app/api/workspace/sso/providers/[idpId]/route";
import { POST as postCreateScimToken } from "@/app/api/workspace/sso/scim-tokens/route";
import { POST as postRevokeScimToken } from "@/app/api/workspace/sso/scim-tokens/[scmId]/revoke/route";
import { GET as getSsoState } from "@/app/api/workspace/sso/state/route";
import { db } from "@/db";
import { sessions, users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizationEntitlements,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
} from "@/db/schema/03-identity-org";
import { auditLogs } from "@/db/schema/06-probation-compliance";
import {
  identityProviders,
  scimDirectoryLinks,
  scimTokens,
} from "@/db/schema/11-enterprise-sso-scim";
import {
  withPreTenantLookupContext,
  withTenantContext,
} from "@/db/tenant-context";
import { auth } from "@/lib/auth";
import {
  buildSignedSamlResponseXml,
  generateRuntimeSelfSignedX509CertPair,
  SCIM_PATCH_SCHEMA_URI,
  verifyOidcIdTokenJwt,
} from "@/lib/workspace/sso-scim-engine";
import {
  beginOidcAuthorization,
  completeOidcCallback,
} from "@/modules/sso-scim/service";
import { extractCookieValueFromHeader } from "@/modules/sso-scim/session-mint";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  TEST_PASSPHRASE,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeReq(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly bearer?: string;
    readonly body?: unknown;
    readonly rawBody?: string;
    readonly contentType?: string;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-e5-sso-scim-security-test",
    "x-vercel-forwarded-for": "198.51.100.95",
  });
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }
  if (options.bearer) {
    headers.set("authorization", `Bearer ${options.bearer}`);
  }
  if (options.contentType) {
    headers.set("content-type", options.contentType);
  } else if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    body:
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
  });
}

describe("Phase E Slice E5 — Enterprise SAML/OIDC SSO, SCIM 2.0 Directory Sync, RLS & Trigger Security", () => {
  let fixture: SecurityTestFixture;
  let tenantAVerifiedDmnId = "";
  let tenantAVerifiedHostname = "";
  let tenantAUnverifiedDmnId = "";
  let tenantBVerifiedDmnId = "";
  let tenantBIdpId = "";
  let tenantBTokenId = "";
  let tenantBLinkId = "";

  let activeOidcIdpId = "";
  let activeSamlIdpId = "";
  let samlCertPair: ReturnType<typeof generateRuntimeSelfSignedX509CertPair>;
  let activeScimRawToken = "";
  let activeScimTokenId = "";
  let revokedScimRawToken = "";
  let revokedScimTokenId = "";
  let provisionedScimEmpId = "";
  let provisionedScimUserId = "";
  let provisionedScimGroupId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
    tenantAVerifiedHostname = `sec-a-${fixture.runTag}.example`;
    samlCertPair = generateRuntimeSelfSignedX509CertPair({
      commonName: `saml.${tenantAVerifiedHostname}`,
      validDays: 90,
      keyType: "rsa",
    });

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [verDmn] = await tx
        .select()
        .from(organizationDomains)
        .where(
          and(
            eq(organizationDomains.dmnOrgId, fixture.tenantA.orgId),
            eq(organizationDomains.dmnHostname, tenantAVerifiedHostname)
          )
        )
        .limit(1);
      tenantAVerifiedDmnId = verDmn!.dmnId;

      const [unverDmn] = await tx
        .insert(organizationDomains)
        .values({
          dmnOrgId: fixture.tenantA.orgId,
          dmnHostname: `pending-${fixture.runTag}.example`,
          dmnIsVerified: false,
          dmnVerificationToken: `loombrace-e5-pending-${fixture.runTag}`,
          dmnVerificationExpiresAt: new Date(Date.now() + 86_400_000),
        })
        .returning();
      tenantAUnverifiedDmnId = unverDmn.dmnId;
    });

    await withTenantContext(fixture.tenantB.orgId, async (tx) => {
      const [bDmn] = await tx
        .insert(organizationDomains)
        .values({
          dmnOrgId: fixture.tenantB.orgId,
          dmnHostname: `sec-b-${fixture.runTag}.example`,
          dmnIsVerified: true,
          dmnVerificationToken: `loombrace-e5-b-${fixture.runTag}`,
          dmnVerificationExpiresAt: new Date(Date.now() + 86_400_000),
          dmnVerifiedAt: new Date(),
        })
        .returning();
      tenantBVerifiedDmnId = bDmn.dmnId;

      const [bIdp] = await tx
        .insert(identityProviders)
        .values({
          idpOrgId: fixture.tenantB.orgId,
          idpDmnId: bDmn.dmnId,
          idpProtocol: "OIDC",
          idpDisplayName: "Tenant B Private IdP",
          idpStatus: "ACTIVE",
          idpOidcIssuerUrl: "https://idp.sec-b.example",
          idpOidcClientId: "sec-b-client",
        })
        .returning();
      tenantBIdpId = bIdp.idpId;

      const [bTok] = await tx
        .insert(scimTokens)
        .values({
          scmOrgId: fixture.tenantB.orgId,
          scmName: "Tenant B SCIM",
          scmTokenPrefix: "lb_scim_tb01",
          scmTokenHash: "b".repeat(64),
          scmStatus: "ACTIVE",
        })
        .returning();
      tenantBTokenId = bTok.scmId;

      const [bLink] = await tx
        .insert(scimDirectoryLinks)
        .values({
          sclOrgId: fixture.tenantB.orgId,
          sclResourceType: "USER",
          sclExternalId: `tb-ext-${fixture.runTag}`,
          sclEmpId: fixture.tenantB.targetEmpId,
        })
        .returning();
      tenantBLinkId = bLink.sclId;
    });
  });

  afterAll(async () => {
    await teardownSecurityTestFixture(fixture);
  });

  it("enforces read-only pre-tenant lookup, cross-tenant FORCE RLS, DB triggers, and check constraints", async () => {
    // 1. withPreTenantLookupContext mathematically blocks mutations (25006 read_only_sql_transaction)
    let readOnlyErr: unknown;
    try {
      await withPreTenantLookupContext(async (tx) => {
        await tx.insert(scimTokens).values({
          scmOrgId: fixture.tenantA.orgId,
          scmName: "Should Fail ReadOnly",
          scmTokenPrefix: "lb_scim_fail",
          scmTokenHash: "c".repeat(64),
          scmStatus: "ACTIVE",
        });
      });
    } catch (err) {
      readOnlyErr = err;
    }
    expect(extractPgError(readOnlyErr).code).toBe("25006");

    // 2. Cross-tenant RLS zero-row isolation across all 3 new tables
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      expect(
        await tx
          .select()
          .from(identityProviders)
          .where(eq(identityProviders.idpId, tenantBIdpId))
      ).toHaveLength(0);
      expect(
        await tx
          .select()
          .from(scimTokens)
          .where(eq(scimTokens.scmId, tenantBTokenId))
      ).toHaveLength(0);
      expect(
        await tx
          .select()
          .from(scimDirectoryLinks)
          .where(eq(scimDirectoryLinks.sclId, tenantBLinkId))
      ).toHaveLength(0);
    });

    // 3. trg_idp_verified_domain_guard blocks unverified domain activation (412)
    let unverifiedErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(identityProviders).values({
          idpOrgId: fixture.tenantA.orgId,
          idpDmnId: tenantAUnverifiedDmnId,
          idpProtocol: "OIDC",
          idpDisplayName: "Unverified Active IdP",
          idpStatus: "ACTIVE",
          idpOidcIssuerUrl: "https://idp.pending.example",
          idpOidcClientId: "cid-unver",
        });
      });
    } catch (err) {
      unverifiedErr = err;
    }
    expect(extractPgError(unverifiedErr).code).toBe("42501");
    expect(extractPgError(unverifiedErr).message).toContain(
      "412_VERIFIED_DOMAIN_REQUIRED"
    );

    // 4. trg_idp_verified_domain_guard blocks cross-tenant domain reference (403)
    let crossDomainErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(identityProviders).values({
          idpOrgId: fixture.tenantA.orgId,
          idpDmnId: tenantBVerifiedDmnId,
          idpProtocol: "OIDC",
          idpDisplayName: "Cross Tenant Domain IdP",
          idpStatus: "DRAFT",
          idpOidcIssuerUrl: "https://idp.cross.example",
          idpOidcClientId: "cid-cross",
        });
      });
    } catch (err) {
      crossDomainErr = err;
    }
    expect(extractPgError(crossDomainErr).code).toBe("42501");
    expect(extractPgError(crossDomainErr).message).toContain(
      "403_CROSS_TENANT_DOMAIN_FORBIDDEN"
    );

    // 5. chk_idp_enforce_requires_active blocks DRAFT + idp_enforce_sso_only = true (23514)
    let enforceCheckErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(identityProviders).values({
          idpOrgId: fixture.tenantA.orgId,
          idpDmnId: tenantAVerifiedDmnId,
          idpProtocol: "OIDC",
          idpDisplayName: "Invalid Enforce Draft",
          idpStatus: "DRAFT",
          idpEnforceSsoOnly: true,
          idpOidcIssuerUrl: "https://idp.draft.example",
          idpOidcClientId: "cid-draft",
        });
      });
    } catch (err) {
      enforceCheckErr = err;
    }
    expect(extractPgError(enforceCheckErr).code).toBe("23514");

    // 6. trg_scim_tokens_hash_immutable blocks changing scm_token_hash (405)
    let hashMutErr: unknown;
    try {
      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        await tx
          .update(scimTokens)
          .set({ scmTokenHash: "d".repeat(64) })
          .where(eq(scimTokens.scmId, tenantBTokenId));
      });
    } catch (err) {
      hashMutErr = err;
    }
    expect(extractPgError(hashMutErr).code).toBe("42501");
    expect(extractPgError(hashMutErr).message).toContain(
      "405_SCIM_TOKEN_HASH_IMMUTABLE"
    );
  });

  it("enforces governance AuthZ, AAL2, fresh re-auth, Owner-only lock, and archive read-only guards", async () => {
    // Global PEOPLE_ADMIN can read state (200) but mutations return 403_OWNER_ONLY_CONTROL
    const adminStateRes = await getSsoState(
      makeReq("/api/workspace/sso/state", {
        cookie: fixture.tenantA.globalAdmin.cookieHeader,
      })
    );
    expect(adminStateRes.status).toBe(200);
    expect(((await adminStateRes.json()) as { canManage: boolean }).canManage).toBe(false);

    const adminWriteRes = await postCreateScimToken(
      makeReq("/api/workspace/sso/scim-tokens", {
        method: "POST",
        cookie: fixture.tenantA.globalAdmin.cookieHeader,
        body: { name: "Blocked Admin Token", expiresInDays: 30 },
      })
    );
    expect(adminWriteRes.status).toBe(403);
    expect(((await adminWriteRes.json()) as { code?: string }).code).toBe(
      "403_OWNER_ONLY_CONTROL"
    );

    // Un-MFA admin -> 403_AAL2_MFA_REQUIRED
    const unMfaRes = await getSsoState(
      makeReq("/api/workspace/sso/state", {
        cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
      })
    );
    expect(unMfaRes.status).toBe(403);
    expect(((await unMfaRes.json()) as { code?: string }).code).toBe(
      "403_AAL2_MFA_REQUIRED"
    );

    // Scoped HRBP, Manager, Employee, Pre-Boarding, Superadmin -> 403
    for (const actor of [
      fixture.tenantA.scopedHrbp,
      fixture.tenantA.peopleManager,
      fixture.tenantA.directReportEmp,
      fixture.tenantA.preBoardingUser,
      fixture.platformSuperadmin,
    ]) {
      const res = await getSsoState(
        makeReq("/api/workspace/sso/state", { cookie: actor.cookieHeader })
      );
      expect(res.status, `expected 403 for ${actor.email}`).toBe(403);
    }

    // Stale ORG_OWNER session (> 5m old) -> 403_FRESH_REAUTH_REQUIRED
    await db
      .update(sessions)
      .set({ createdAt: new Date(Date.now() - 10 * 60_000) })
      .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

    const staleRes = await postCreateScimToken(
      makeReq("/api/workspace/sso/scim-tokens", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { name: "Stale Session Token" },
      })
    );
    expect(staleRes.status).toBe(403);
    expect(((await staleRes.json()) as { code?: string }).code).toBe(
      "403_FRESH_REAUTH_REQUIRED"
    );

    // Restore fresh ORG_OWNER session
    await db
      .update(sessions)
      .set({ createdAt: new Date() })
      .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

    // READ_ONLY_ARCHIVE blocks mutations with 402
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx
        .update(organizationEntitlements)
        .set({ entStatus: "READ_ONLY_ARCHIVE" })
        .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
    });

    const archiveRes = await postCreateScimToken(
      makeReq("/api/workspace/sso/scim-tokens", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { name: "Archive Blocked Token" },
      })
    );
    expect(archiveRes.status).toBe(402);

    // Restore SUBSCRIBED_ACTIVE
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx
        .update(organizationEntitlements)
        .set({ entStatus: "SUBSCRIBED_ACTIVE" })
        .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
    });

    // ORG_OWNER creates active OIDC IdP, active SAML IdP, active SCIM token, and revoked SCIM token
    const oidcRes = await postCreateIdp(
      makeReq("/api/workspace/sso/providers", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          protocol: "OIDC",
          dmnId: tenantAVerifiedDmnId,
          displayName: "Tenant A Entra OIDC",
          status: "ACTIVE",
          enforceSsoOnly: false,
          jitProvisioningEnabled: true,
          oidcIssuerUrl: "https://oidc.sec-a.example",
          oidcClientId: "sec-a-oidc-client",
          oidcClientSecret: "synthetic-secret-value-0001",
          oidcAuthorizationEndpoint: "https://oidc.sec-a.example/authorize",
          oidcTokenEndpoint: "https://oidc.sec-a.example/token",
          oidcJwksUri: "https://oidc.sec-a.example/jwks.json",
        },
      })
    );
    expect(oidcRes.status).toBe(201);
    const oidcBody = (await oidcRes.json()) as {
      provider: { idpId: string; hasOidcClientSecret: boolean };
    };
    activeOidcIdpId = oidcBody.provider.idpId;
    expect(oidcBody.provider.hasOidcClientSecret).toBe(true);

    const samlRes = await postCreateIdp(
      makeReq("/api/workspace/sso/providers", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          protocol: "SAML_2_0",
          dmnId: tenantAVerifiedDmnId,
          displayName: "Tenant A Okta SAML",
          status: "ACTIVE",
          enforceSsoOnly: false,
          jitProvisioningEnabled: true,
          samlEntityId: "https://saml.sec-a.example/metadata",
          samlSsoUrl: "https://saml.sec-a.example/sso",
          samlX509CertPem: samlCertPair.certPem,
        },
      })
    );
    expect(samlRes.status).toBe(201);
    activeSamlIdpId = ((await samlRes.json()) as { provider: { idpId: string } }).provider.idpId;

    const tok1Res = await postCreateScimToken(
      makeReq("/api/workspace/sso/scim-tokens", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { name: "Primary Sync Token", expiresInDays: 90 },
      })
    );
    expect(tok1Res.status).toBe(201);
    const tok1Body = (await tok1Res.json()) as {
      rawToken: string;
      token: { scmId: string };
    };
    activeScimRawToken = tok1Body.rawToken;
    activeScimTokenId = tok1Body.token.scmId;

    const tok2Res = await postCreateScimToken(
      makeReq("/api/workspace/sso/scim-tokens", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { name: "Revoked Sync Token", expiresInDays: 90 },
      })
    );
    expect(tok2Res.status).toBe(201);
    const tok2Body = (await tok2Res.json()) as {
      rawToken: string;
      token: { scmId: string };
    };
    revokedScimRawToken = tok2Body.rawToken;
    revokedScimTokenId = tok2Body.token.scmId;

    const revokeRes = await postRevokeScimToken(
      makeReq(`/api/workspace/sso/scim-tokens/${revokedScimTokenId}/revoke`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {},
      }),
      { params: Promise.resolve({ scmId: revokedScimTokenId }) }
    );
    expect(revokeRes.status).toBe(200);

    // State response never leaks raw token or hash
    const stateCheck = await getSsoState(
      makeReq("/api/workspace/sso/state", {
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      })
    );
    const stateText = await stateCheck.text();
    expect(stateText).not.toContain(activeScimRawToken);
    expect(stateText).not.toContain("synthetic-secret-value-0001");
  });

  it("executes full RFC 7644 SCIM 2.0 flow including privilege ceiling, seat cap, groups sync, kill switch, and reactivation block", async () => {
    // 1. Bearer auth rejections (missing, wrong, revoked -> 401)
    expect((await getSpConfig(makeReq("/api/scim/v2/ServiceProviderConfig"))).status).toBe(401);
    expect(
      (await getSpConfig(makeReq("/api/scim/v2/ServiceProviderConfig", { bearer: "lb_scim_wrong" }))).status
    ).toBe(401);
    expect(
      (await getSpConfig(makeReq("/api/scim/v2/ServiceProviderConfig", { bearer: revokedScimRawToken }))).status
    ).toBe(401);

    // 2. Discovery endpoints -> 200 application/scim+json
    for (const [fn, path] of [
      [getSpConfig, "/api/scim/v2/ServiceProviderConfig"],
      [getSchemas, "/api/scim/v2/Schemas"],
      [getResourceTypes, "/api/scim/v2/ResourceTypes"],
    ] as const) {
      const res = await fn(makeReq(path, { bearer: activeScimRawToken }));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/scim+json");
    }

    // 3. Reject elevated roles (403_SCIM_PRIVILEGE_CEILING) & shared mailbox (422) & unverified domain (403)
    const elevatedRes = await postScimUser(
      makeReq("/api/scim/v2/Users", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          userName: `elevated.${fixture.runTag}@${tenantAVerifiedHostname}`,
          displayName: "Blocked Admin",
          roles: [{ value: "ORG_OWNER" }],
        },
      })
    );
    expect(elevatedRes.status).toBe(403);

    const sharedRes = await postScimUser(
      makeReq("/api/scim/v2/Users", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          userName: `hr@${tenantAVerifiedHostname}`,
          displayName: "Shared HR Inbox",
        },
      })
    );
    expect(sharedRes.status).toBe(422);

    const wrongDomainRes = await postScimUser(
      makeReq("/api/scim/v2/Users", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          userName: `outsider.${fixture.runTag}@other.example`,
          displayName: "Wrong Domain",
        },
      })
    );
    expect(wrongDomainRes.status).toBe(403);

    // 4. Provision valid SCIM user strictly at EMPLOYEE + SELF scope
    const scimEmail = `scim.hire.${fixture.runTag}@${tenantAVerifiedHostname}`;
    const createRes = await postScimUser(
      makeReq("/api/scim/v2/Users", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          externalId: `ext-user-${fixture.runTag}`,
          userName: scimEmail,
          displayName: "SCIM Provisioned Hire",
          title: "Support Specialist",
          active: true,
        },
      })
    );
    expect(createRes.status).toBe(201);
    const createdUser = (await createRes.json()) as { id: string; userName: string };
    provisionedScimEmpId = createdUser.id;
    expect(createdUser.userName).toBe(scimEmail);

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [emp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.empId, provisionedScimEmpId));
      const [mem] = await tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memId, emp!.empMemId!));
      const scopes = await tx
        .select()
        .from(membershipGroupScopes)
        .where(eq(membershipGroupScopes.mgsMemId, mem!.memId));
      expect(mem?.memBaseAccessLevel).toBe("EMPLOYEE");
      expect(scopes[0]?.mgsScopeType).toBe("SELF");
      provisionedScimUserId = mem!.memUsrId;
      fixture.createdUserIds.push(provisionedScimUserId);
    });

    // 5. Filter & Get
    const listRes = await getScimUsers(
      makeReq(
        `/api/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${scimEmail}"`)}`,
        { bearer: activeScimRawToken }
      )
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      totalResults: number;
      Resources: Array<{ id: string }>;
    };
    expect(listBody.totalResults).toBe(1);
    expect(listBody.Resources[0]?.id).toBe(provisionedScimEmpId);

    const getRes = await getScimUser(
      makeReq(`/api/scim/v2/Users/${provisionedScimEmpId}`, {
        bearer: activeScimRawToken,
      }),
      { params: Promise.resolve({ id: provisionedScimEmpId }) }
    );
    expect(getRes.status).toBe(200);

    // 6. Groups (org_units sync)
    const grpRes = await postScimGroup(
      makeReq("/api/scim/v2/Groups", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          externalId: `ext-grp-${fixture.runTag}`,
          displayName: "SCIM Sync Pod",
          members: [{ value: provisionedScimEmpId }],
        },
      })
    );
    expect(grpRes.status).toBe(201);
    provisionedScimGroupId = ((await grpRes.json()) as { id: string }).id;

    const grpListRes = await getScimGroups(
      makeReq("/api/scim/v2/Groups", { bearer: activeScimRawToken })
    );
    expect(grpListRes.status).toBe(200);

    const grpPatchRes = await patchScimGroup(
      makeReq(`/api/scim/v2/Groups/${provisionedScimGroupId}`, {
        method: "PATCH",
        bearer: activeScimRawToken,
        body: {
          schemas: [SCIM_PATCH_SCHEMA_URI],
          Operations: [
            { op: "replace", path: "displayName", value: "SCIM Sync Pod B" },
          ],
        },
      }),
      { params: Promise.resolve({ id: provisionedScimGroupId }) }
    );
    expect(grpPatchRes.status).toBe(200);

    // 7. Block deprovisioning ORG_OWNER via SCIM (403)
    const ownerKillRes = await deleteScimUser(
      makeReq(`/api/scim/v2/Users/${fixture.tenantA.orgOwner.empId!}`, {
        method: "DELETE",
        bearer: activeScimRawToken,
      }),
      { params: Promise.resolve({ id: fixture.tenantA.orgOwner.empId! }) }
    );
    expect(ownerKillRes.status).toBe(403);

    // 8. Mint live session for provisioned SCIM user, then PATCH active: false -> kill switch deletes 100% sessions!
    await db.insert(sessions).values({
      userId: provisionedScimUserId,
      token: `scim-live-session-${fixture.runTag}`,
      expiresAt: new Date(Date.now() + 3_600_000),
      sesActiveOrgId: fixture.tenantA.orgId,
      sesLastActiveAt: new Date(),
      sesAalLevel: "AAL1",
    });

    const deprovRes = await patchScimUser(
      makeReq(`/api/scim/v2/Users/${provisionedScimEmpId}`, {
        method: "PATCH",
        bearer: activeScimRawToken,
        body: {
          schemas: [SCIM_PATCH_SCHEMA_URI],
          Operations: [{ op: "replace", path: "active", value: false }],
        },
      }),
      { params: Promise.resolve({ id: provisionedScimEmpId }) }
    );
    expect(deprovRes.status).toBe(200);

    const remainingSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, provisionedScimUserId));
    expect(remainingSessions).toHaveLength(0);

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [emp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.empId, provisionedScimEmpId));
      expect(emp?.empLifecycleStatus).toBe("TERMINATED");

      const audits = await tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.audOrgId, fixture.tenantA.orgId),
            eq(auditLogs.audAction, "SCIM_USER_DEPROVISIONED"),
            eq(auditLogs.audEntityId, provisionedScimEmpId)
          )
        );
      expect(audits).toHaveLength(1);
    });

    // 9. Block reactivating TERMINATED employee via SCIM (409 mutability)
    const reactivateRes = await patchScimUser(
      makeReq(`/api/scim/v2/Users/${provisionedScimEmpId}`, {
        method: "PATCH",
        bearer: activeScimRawToken,
        body: {
          schemas: [SCIM_PATCH_SCHEMA_URI],
          Operations: [{ op: "replace", path: "active", value: true }],
        },
      }),
      { params: Promise.resolve({ id: provisionedScimEmpId }) }
    );
    expect(reactivateRes.status).toBe(409);
    expect(((await reactivateRes.json()) as { scimType?: string }).scimType).toBe(
      "mutability"
    );

    // 10. Clean seat-cap enforcement
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx.execute(sql`
        UPDATE public.organization_entitlements
        SET ent_max_active_employees = (
          SELECT count(*)::int FROM public.employees
          WHERE emp_org_id = ${fixture.tenantA.orgId}::uuid
            AND emp_lifecycle_status = 'ACTIVE'
        )
        WHERE ent_org_id = ${fixture.tenantA.orgId}::uuid
      `);
    });
    const capRes = await postScimUser(
      makeReq("/api/scim/v2/Users", {
        method: "POST",
        bearer: activeScimRawToken,
        body: {
          userName: `cap.blocked.${fixture.runTag}@${tenantAVerifiedHostname}`,
          displayName: "Over Seat Cap",
        },
      })
    );
    expect(capRes.status).toBe(409);

    // Restore seat cap
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx
        .update(organizationEntitlements)
        .set({ entMaxActiveEmployees: 50 })
        .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
    });
  });

  it("executes live SSO discover, OIDC PKCE handshake + session mint, SAML metadata/ACS + replay guard, and enforce_sso_only break-glass", async () => {
    // 1. Discover verified active domain vs unverified non-enumerating
    const foundRes = await postSsoDiscover(
      makeReq("/api/auth/sso/discover", {
        method: "POST",
        body: { email: `alice@${tenantAVerifiedHostname}` },
      })
    );
    expect(foundRes.status).toBe(200);
    expect(((await foundRes.json()) as { ssoAvailable: boolean }).ssoAvailable).toBe(true);

    const hiddenRes = await postSsoDiscover(
      makeReq("/api/auth/sso/discover", {
        method: "POST",
        body: { email: `alice@pending-${fixture.runTag}.example` },
      })
    );
    expect(hiddenRes.status).toBe(200);
    expect(((await hiddenRes.json()) as { ssoAvailable: boolean }).ssoAvailable).toBe(false);

    // 2. OIDC authorize redirects + sets signed lb_oidc_tx cookie; invalid callback clears it
    const authRes = await getOidcAuthorize(
      makeReq(`/api/auth/sso/oidc/${activeOidcIdpId}/authorize`),
      { params: Promise.resolve({ idpId: activeOidcIdpId }) }
    );
    expect(authRes.status).toBe(302);
    expect(authRes.headers.get("location")).toContain("code_challenge_method=S256");

    const badCbRes = await getOidcCallback(
      makeReq(`/api/auth/sso/oidc/${activeOidcIdpId}/callback?code=x&state=bad`),
      { params: Promise.resolve({ idpId: activeOidcIdpId }) }
    );
    expect(badCbRes.status).toBe(401);
    expect(badCbRes.headers.getSetCookie().join("; ")).toContain("Max-Age=0");

    // 3. OIDC full callback with runtime RSA keypair minting real Better Auth session accepted by /api/auth/session-context
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const oidcTx = await beginOidcAuthorization(activeOidcIdpId);
    const txCookieRaw = extractCookieValueFromHeader(
      oidcTx.txSetCookieHeader,
      "lb_oidc_tx"
    );
    const oidcEmail = `oidc.sso.${fixture.runTag}@${tenantAVerifiedHostname}`;

    const oidcResult = await completeOidcCallback(
      activeOidcIdpId,
      {
        code: "synthetic-auth-code",
        state: oidcTx.state,
        txCookieValue: txCookieRaw,
      },
      { ipAddress: "198.51.100.95", userAgent: "loombrace-e5-test" },
      {
        oidcExchangeAndVerify: async (input) => {
          const nowSec = Math.floor(Date.now() / 1000);
          const h = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
          const p = Buffer.from(
            JSON.stringify({
              iss: input.expectedIssuer,
              aud: input.expectedClientId,
              exp: nowSec + 300,
              nonce: input.expectedNonce,
              sub: `oidc-${fixture.runTag}`,
              email: oidcEmail,
              email_verified: true,
              name: "OIDC SSO Member",
              amr: ["mfa"],
            })
          ).toString("base64url");
          const sig = cryptoSign("RSA-SHA256", Buffer.from(`${h}.${p}`, "ascii"), rsa.privateKey).toString("base64url");
          return verifyOidcIdTokenJwt({
            idToken: `${h}.${p}.${sig}`,
            expectedIssuer: input.expectedIssuer,
            expectedAudience: input.expectedClientId,
            expectedNonce: input.expectedNonce,
            expectedEmailDomain: input.expectedEmailDomain,
            publicKeyPemOrJwk: rsa.publicKey,
            nowSeconds: nowSec,
          });
        },
      }
    );
    expect(oidcResult.ok).toBe(true);
    expect(oidcResult.session.aalLevel).toBe("AAL2");
    const [oidcUser] = await db.select().from(users).where(eq(users.email, oidcEmail));
    fixture.createdUserIds.push(oidcUser!.id);

    // Real Better Auth session-context accepts the minted cookie immediately!
    const ctxRes = await getSessionContext(
      makeReq("/api/auth/session-context", {
        cookie: `${oidcResult.session.cookieName}=${encodeURIComponent(oidcResult.session.cookieValue)}`,
      })
    );
    expect(ctxRes.status).toBe(200);
    const ctxJson = (await ctxRes.json()) as { organization?: { id: string } };
    expect(ctxJson.organization?.id).toBe(fixture.tenantA.orgId);

    // 3b. Negative live OIDC callbacks: email_verified=false -> 403_SSO_EMAIL_NOT_VERIFIED,
    //     mismatched domain -> 403_SSO_EMAIL_DOMAIN_MISMATCH
    const unverifiedTx = await beginOidcAuthorization(activeOidcIdpId);
    const unverifiedCookie = extractCookieValueFromHeader(
      unverifiedTx.txSetCookieHeader,
      "lb_oidc_tx"
    );
    await expect(
      completeOidcCallback(
        activeOidcIdpId,
        {
          code: "synthetic-unverified",
          state: unverifiedTx.state,
          txCookieValue: unverifiedCookie,
        },
        { ipAddress: "198.51.100.95", userAgent: "loombrace-e5-test" },
        {
          oidcExchangeAndVerify: async (input) => {
            const nowSec = Math.floor(Date.now() / 1000);
            const h = Buffer.from(
              JSON.stringify({ alg: "RS256", typ: "JWT" })
            ).toString("base64url");
            const p = Buffer.from(
              JSON.stringify({
                iss: input.expectedIssuer,
                aud: input.expectedClientId,
                exp: nowSec + 300,
                nonce: input.expectedNonce,
                sub: `oidc-unver-${fixture.runTag}`,
                email: `unver.${fixture.runTag}@${tenantAVerifiedHostname}`,
                email_verified: false,
                name: "Unverified OIDC User",
              })
            ).toString("base64url");
            const sig = cryptoSign(
              "RSA-SHA256",
              Buffer.from(`${h}.${p}`, "ascii"),
              rsa.privateKey
            ).toString("base64url");
            return verifyOidcIdTokenJwt({
              idToken: `${h}.${p}.${sig}`,
              expectedIssuer: input.expectedIssuer,
              expectedAudience: input.expectedClientId,
              expectedNonce: input.expectedNonce,
              expectedEmailDomain: input.expectedEmailDomain,
              publicKeyPemOrJwk: rsa.publicKey,
              nowSeconds: nowSec,
            });
          },
        }
      )
    ).rejects.toMatchObject({
      httpStatus: 403,
      code: "403_SSO_EMAIL_NOT_VERIFIED",
    });

    const mismatchTx = await beginOidcAuthorization(activeOidcIdpId);
    const mismatchCookie = extractCookieValueFromHeader(
      mismatchTx.txSetCookieHeader,
      "lb_oidc_tx"
    );
    await expect(
      completeOidcCallback(
        activeOidcIdpId,
        {
          code: "synthetic-mismatch",
          state: mismatchTx.state,
          txCookieValue: mismatchCookie,
        },
        { ipAddress: "198.51.100.95", userAgent: "loombrace-e5-test" },
        {
          oidcExchangeAndVerify: async (input) => {
            const nowSec = Math.floor(Date.now() / 1000);
            const h = Buffer.from(
              JSON.stringify({ alg: "RS256", typ: "JWT" })
            ).toString("base64url");
            const p = Buffer.from(
              JSON.stringify({
                iss: input.expectedIssuer,
                aud: input.expectedClientId,
                exp: nowSec + 300,
                nonce: input.expectedNonce,
                sub: `oidc-other-${fixture.runTag}`,
                email: "user@other.example",
                email_verified: true,
                name: "Wrong Domain OIDC User",
              })
            ).toString("base64url");
            const sig = cryptoSign(
              "RSA-SHA256",
              Buffer.from(`${h}.${p}`, "ascii"),
              rsa.privateKey
            ).toString("base64url");
            return verifyOidcIdTokenJwt({
              idToken: `${h}.${p}.${sig}`,
              expectedIssuer: input.expectedIssuer,
              expectedAudience: input.expectedClientId,
              expectedNonce: input.expectedNonce,
              expectedEmailDomain: input.expectedEmailDomain,
              publicKeyPemOrJwk: rsa.publicKey,
              nowSeconds: nowSec,
            });
          },
        }
      )
    ).rejects.toMatchObject({
      httpStatus: 403,
      code: "403_SSO_EMAIL_DOMAIN_MISMATCH",
    });

    // 4. SAML metadata + XXE reject + valid signed assertion + replay guard (409_SAML_ASSERTION_REPLAYED)
    const metaRes = await getSamlMetadata(
      makeReq(`/api/auth/sso/saml/${activeSamlIdpId}/metadata`),
      { params: Promise.resolve({ idpId: activeSamlIdpId }) }
    );
    expect(metaRes.status).toBe(200);
    expect(metaRes.headers.get("content-type")).toContain("application/samlmetadata+xml");

    const xxeRes = await postSamlAcs(
      makeReq(`/api/auth/sso/saml/${activeSamlIdpId}/acs`, {
        method: "POST",
        body: {
          SAMLResponse:
            '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><Response/>',
        },
      }),
      { params: Promise.resolve({ idpId: activeSamlIdpId }) }
    );
    expect(xxeRes.status).toBe(422);
    expect(((await xxeRes.json()) as { code?: string }).code).toBe(
      "422_UNSAFE_SAML_XML"
    );

    const samlEmail = `saml.sso.${fixture.runTag}@${tenantAVerifiedHostname}`;
    const spEntityId = `${ORIGIN}/api/auth/sso/saml/${activeSamlIdpId}/metadata`;
    const acsUrl = `${ORIGIN}/api/auth/sso/saml/${activeSamlIdpId}/acs`;
    const signedSamlXml = buildSignedSamlResponseXml({
      assertionId: `_replay_test_${fixture.runTag}`,
      issuer: "https://saml.sec-a.example/metadata",
      audience: spEntityId,
      recipient: acsUrl,
      email: samlEmail,
      displayName: "SAML SSO Member",
      privateKeyPem: samlCertPair.privateKeyPem,
      keyType: "rsa",
      assertedMfa: true,
    });

    const acsOkRes = await postSamlAcs(
      makeReq(`/api/auth/sso/saml/${activeSamlIdpId}/acs`, {
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        rawBody: new URLSearchParams({
          SAMLResponse: Buffer.from(signedSamlXml, "utf8").toString("base64"),
        }).toString(),
      }),
      { params: Promise.resolve({ idpId: activeSamlIdpId }) }
    );
    expect(acsOkRes.status).toBe(200);
    const [samlUser] = await db.select().from(users).where(eq(users.email, samlEmail));
    fixture.createdUserIds.push(samlUser!.id);

    // Replay of the exact same signed assertion must fail cleanly with 409_SAML_ASSERTION_REPLAYED
    const replayRes = await postSamlAcs(
      makeReq(`/api/auth/sso/saml/${activeSamlIdpId}/acs`, {
        method: "POST",
        body: {
          SAMLResponse: Buffer.from(signedSamlXml, "utf8").toString("base64"),
        },
      }),
      { params: Promise.resolve({ idpId: activeSamlIdpId }) }
    );
    expect(replayRes.status).toBe(409);
    expect(((await replayRes.json()) as { code?: string }).code).toBe(
      "409_SAML_ASSERTION_REPLAYED"
    );

    // 5. Enforce SSO-only blocks standard user password login while exempting ORG_OWNER break-glass
    const enforceRes = await patchIdp(
      makeReq(`/api/workspace/sso/providers/${activeOidcIdpId}`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { enforceSsoOnly: true },
      }),
      { params: Promise.resolve({ idpId: activeOidcIdpId }) }
    );
    expect(enforceRes.status).toBe(200);

    const blockedSignIn = await auth.handler(
      makeReq("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: oidcEmail, password: TEST_PASSPHRASE },
      })
    );
    expect(blockedSignIn.status).toBe(403);
    expect(((await blockedSignIn.json()) as { code?: string }).code).toBe(
      "403_SSO_REQUIRED"
    );

    // Promote oidcUser temporarily to break-glass and confirm /sign-in/email bypasses 403_SSO_REQUIRED
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx
        .update(organizationMemberships)
        .set({ memIsBreakGlass: true })
        .where(
          and(
            eq(organizationMemberships.memOrgId, fixture.tenantA.orgId),
            eq(organizationMemberships.memUsrId, oidcUser!.id)
          )
        );
    });
    const breakGlassRes = await auth.handler(
      makeReq("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: oidcEmail, password: TEST_PASSPHRASE },
      })
    );
    expect(breakGlassRes.status).not.toBe(403);

    // Cleanly relax enforceSsoOnly & delete IdP as owner check
    const relaxRes = await patchIdp(
      makeReq(`/api/workspace/sso/providers/${activeOidcIdpId}`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { enforceSsoOnly: false },
      }),
      { params: Promise.resolve({ idpId: activeOidcIdpId }) }
    );
    expect(relaxRes.status).toBe(200);

    const delRes = await deleteIdp(
      makeReq(`/api/workspace/sso/providers/${activeSamlIdpId}`, {
        method: "DELETE",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      }),
      { params: Promise.resolve({ idpId: activeSamlIdpId }) }
    );
    expect(delRes.status).toBe(200);
    expect(activeScimTokenId.length).toBeGreaterThan(0);
  });
});
