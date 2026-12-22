import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  scimResourceTypeEnum,
  scimTokenStatusEnum,
  ssoProtocolEnum,
  ssoProviderStatusEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizationDomains, organizations } from "./02-tenant-billing";
import { employees, orgUnits } from "./03-identity-org";

// =============================================================================
// 3 Tenant-Scoped Enterprise SSO & SCIM 2.0 Directory Sync Tables (FORCE RLS)
// Prefixes: `idp_`, `scm_`, `scl_`
// =============================================================================

export const identityProviders = pgTable(
  "identity_providers",
  {
    idpId: uuid("idp_id").defaultRandom().primaryKey(),
    idpOrgId: uuid("idp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    idpDmnId: uuid("idp_dmn_id")
      .notNull()
      .references(() => organizationDomains.dmnId, { onDelete: "restrict" }),
    idpProtocol: ssoProtocolEnum("idp_protocol").notNull(),
    idpDisplayName: varchar("idp_display_name", { length: 120 }).notNull(),
    idpStatus: ssoProviderStatusEnum("idp_status").notNull().default("DRAFT"),
    idpEnforceSsoOnly: boolean("idp_enforce_sso_only").notNull().default(false),
    idpJitProvisioningEnabled: boolean("idp_jit_provisioning_enabled")
      .notNull()
      .default(false),

    // OIDC Configuration (client secret stored strictly as AES-256-GCM envelope)
    idpOidcIssuerUrl: varchar("idp_oidc_issuer_url", { length: 512 }),
    idpOidcClientId: varchar("idp_oidc_client_id", { length: 256 }),
    idpOidcClientSecretEnc: text("idp_oidc_client_secret_enc"),
    idpOidcAuthorizationEndpoint: varchar("idp_oidc_authorization_endpoint", {
      length: 512,
    }),
    idpOidcTokenEndpoint: varchar("idp_oidc_token_endpoint", { length: 512 }),
    idpOidcJwksUri: varchar("idp_oidc_jwks_uri", { length: 512 }),
    idpOidcScopes: varchar("idp_oidc_scopes", { length: 256 })
      .notNull()
      .default("openid email profile"),

    // SAML 2.0 Configuration (public X.509 certificate only — never private keys)
    idpSamlEntityId: varchar("idp_saml_entity_id", { length: 512 }),
    idpSamlSsoUrl: varchar("idp_saml_sso_url", { length: 512 }),
    idpSamlX509CertPem: text("idp_saml_x509_cert_pem"),
    idpSamlCertSha256: varchar("idp_saml_cert_sha256", { length: 64 }),
    idpSamlNameIdFormat: varchar("idp_saml_name_id_format", { length: 256 })
      .notNull()
      .default("urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"),

    idpCreatedByUsrId: uuid("idp_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    idpUpdatedByUsrId: uuid("idp_updated_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    idpLastVerifiedAt: utcTimestamp("idp_last_verified_at"),
    idpCreatedAt: utcTimestamp("idp_created_at").notNull().defaultNow(),
    idpUpdatedAt: utcTimestamp("idp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_idp_org_dmn_protocol").on(
      t.idpOrgId,
      t.idpDmnId,
      t.idpProtocol
    ),
    index("idx_idp_org_status").on(t.idpOrgId, t.idpStatus),
    check(
      "chk_idp_oidc_required",
      sql`${t.idpProtocol} <> 'OIDC' OR (${t.idpOidcIssuerUrl} IS NOT NULL AND ${t.idpOidcClientId} IS NOT NULL)`
    ),
    check(
      "chk_idp_saml_required",
      sql`${t.idpProtocol} <> 'SAML_2_0' OR (${t.idpSamlEntityId} IS NOT NULL AND ${t.idpSamlSsoUrl} IS NOT NULL AND ${t.idpSamlX509CertPem} IS NOT NULL AND ${t.idpSamlCertSha256} IS NOT NULL)`
    ),
    check(
      "chk_idp_enforce_requires_active",
      sql`NOT ${t.idpEnforceSsoOnly} OR ${t.idpStatus} = 'ACTIVE'`
    ),
    tenantIsolationPolicy("identity_providers", t.idpOrgId),
  ]
).enableRLS();

export const scimTokens = pgTable(
  "scim_tokens",
  {
    scmId: uuid("scm_id").defaultRandom().primaryKey(),
    scmOrgId: uuid("scm_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    scmName: varchar("scm_name", { length: 120 }).notNull(),
    scmTokenPrefix: varchar("scm_token_prefix", { length: 24 }).notNull(),
    scmTokenHash: varchar("scm_token_hash", { length: 64 }).notNull(),
    scmStatus: scimTokenStatusEnum("scm_status").notNull().default("ACTIVE"),
    scmExpiresAt: utcTimestamp("scm_expires_at"),
    scmLastUsedAt: utcTimestamp("scm_last_used_at"),
    scmLastUsedIp: varchar("scm_last_used_ip", { length: 64 }),
    scmCreatedByUsrId: uuid("scm_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    scmRevokedByUsrId: uuid("scm_revoked_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    scmRevokedAt: utcTimestamp("scm_revoked_at"),
    scmCreatedAt: utcTimestamp("scm_created_at").notNull().defaultNow(),
    scmUpdatedAt: utcTimestamp("scm_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_scm_token_hash").on(t.scmTokenHash),
    index("idx_scm_org_status").on(t.scmOrgId, t.scmStatus),
    check("chk_scm_hash_hex", sql`char_length(${t.scmTokenHash}) = 64`),
    check(
      "chk_scm_revoked_consistency",
      sql`${t.scmStatus} <> 'REVOKED' OR ${t.scmRevokedAt} IS NOT NULL`
    ),
    tenantIsolationPolicy("scim_tokens", t.scmOrgId),
  ]
).enableRLS();

export const scimDirectoryLinks = pgTable(
  "scim_directory_links",
  {
    sclId: uuid("scl_id").defaultRandom().primaryKey(),
    sclOrgId: uuid("scl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    sclResourceType: scimResourceTypeEnum("scl_resource_type").notNull(),
    sclExternalId: varchar("scl_external_id", { length: 256 }).notNull(),
    sclEmpId: uuid("scl_emp_id").references(() => employees.empId, {
      onDelete: "restrict",
    }),
    sclOuId: uuid("scl_ou_id").references(() => orgUnits.ouId, {
      onDelete: "restrict",
    }),
    sclLastSyncedAt: utcTimestamp("scl_last_synced_at").notNull().defaultNow(),
    sclCreatedAt: utcTimestamp("scl_created_at").notNull().defaultNow(),
    sclUpdatedAt: utcTimestamp("scl_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_scl_org_type_ext").on(
      t.sclOrgId,
      t.sclResourceType,
      t.sclExternalId
    ),
    uniqueIndex("uq_scl_org_emp")
      .on(t.sclOrgId, t.sclEmpId)
      .where(sql`${t.sclEmpId} IS NOT NULL`),
    uniqueIndex("uq_scl_org_ou")
      .on(t.sclOrgId, t.sclOuId)
      .where(sql`${t.sclOuId} IS NOT NULL`),
    check(
      "chk_scl_target_match",
      sql`(${t.sclResourceType} = 'USER' AND ${t.sclEmpId} IS NOT NULL AND ${t.sclOuId} IS NULL) OR (${t.sclResourceType} = 'GROUP' AND ${t.sclOuId} IS NOT NULL AND ${t.sclEmpId} IS NULL)`
    ),
    tenantIsolationPolicy("scim_directory_links", t.sclOrgId),
  ]
).enableRLS();
