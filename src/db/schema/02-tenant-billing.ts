import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  billingProviderEnum,
  emailPolicyEnum,
  entitlementStatusEnum,
  jurisdictionEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";

// =============================================================================
// 4 Tenant-Scoped Billing & Workspace Root Tables (RLS Enabled & Forced)
// Prefixes: `org_`, `dmn_`, `ent_`, `sub_`
// =============================================================================

export const organizations = pgTable(
  "organizations",
  {
    orgId: uuid("org_id").defaultRandom().primaryKey(),
    orgSlug: varchar("org_slug", { length: 64 }).notNull(),
    orgName: text("org_name").notNull(),
    orgJurisdiction: jurisdictionEnum("org_jurisdiction")
      .notNull()
      .default("PH"),
    orgDefaultTimezone: varchar("org_default_timezone", { length: 64 })
      .notNull()
      .default("Asia/Manila"),
    orgEmailPolicy: emailPolicyEnum("org_email_policy")
      .notNull()
      .default("PERSONAL_EMAIL_MFA_REQUIRED"),
    orgIsSandbox: boolean("org_is_sandbox").notNull().default(false),
    orgAiFeaturesEnabled: boolean("org_ai_features_enabled")
      .notNull()
      .default(false),
    orgSetupCompletedAt: utcTimestamp("org_setup_completed_at"),
    orgDpoContactEmail: text("org_dpo_contact_email"),
    orgSuspendedReason: text("org_suspended_reason"),
    orgCreatedAt: utcTimestamp("org_created_at").notNull().defaultNow(),
    orgUpdatedAt: utcTimestamp("org_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_organizations_slug").on(t.orgSlug),
    tenantIsolationPolicy("organizations", t.orgId),
  ]
).enableRLS();

export const organizationDomains = pgTable(
  "organization_domains",
  {
    dmnId: uuid("dmn_id").defaultRandom().primaryKey(),
    dmnOrgId: uuid("dmn_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    dmnHostname: varchar("dmn_hostname", { length: 253 }).notNull(),
    dmnIsVerified: boolean("dmn_is_verified").notNull().default(false),
    dmnVerificationToken: text("dmn_verification_token").notNull(),
    dmnVerificationExpiresAt: utcTimestamp(
      "dmn_verification_expires_at"
    ).notNull(),
    dmnVerifiedAt: utcTimestamp("dmn_verified_at"),
    dmnRecoveryToken: text("dmn_recovery_token"),
    dmnRecoveryExpiresAt: utcTimestamp("dmn_recovery_expires_at"),
    dmnRecoveryVerifiedAt: utcTimestamp("dmn_recovery_verified_at"),
    dmnCreatedAt: utcTimestamp("dmn_created_at").notNull().defaultNow(),
    dmnUpdatedAt: utcTimestamp("dmn_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_organization_domains_hostname").on(t.dmnHostname),
    index("ix_organization_domains_org_id").on(t.dmnOrgId),
    tenantIsolationPolicy("organization_domains", t.dmnOrgId),
  ]
).enableRLS();

export const organizationEntitlements = pgTable(
  "organization_entitlements",
  {
    entId: uuid("ent_id").defaultRandom().primaryKey(),
    entOrgId: uuid("ent_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    entStatus: entitlementStatusEnum("ent_status")
      .notNull()
      .default("TRIAL_ACTIVE"),
    entPreviousStatus: entitlementStatusEnum("ent_previous_status"),
    entMaxActiveEmployees: integer("ent_max_active_employees")
      .notNull()
      .default(15),
    entMaxOrgUnits: integer("ent_max_org_units").notNull().default(10),
    entMaxStorageBytes: bigint("ent_max_storage_bytes", { mode: "number" })
      .notNull()
      .default(5_368_709_120),
    entMaxFileBytes: bigint("ent_max_file_bytes", { mode: "number" })
      .notNull()
      .default(5_242_880),
    entMaxOutboundEmails: integer("ent_max_outbound_emails")
      .notNull()
      .default(500),
    entCanUseWebhooks: boolean("ent_can_use_webhooks").notNull().default(false),
    entCanUseCustomGroups: boolean("ent_can_use_custom_groups")
      .notNull()
      .default(false),
    entCanUseCorporateDomainLock: boolean("ent_can_use_corporate_domain_lock")
      .notNull()
      .default(false),
    entCanUseBulkCsv: boolean("ent_can_use_bulk_csv").notNull().default(true),
    entTrialExtended: boolean("ent_trial_extended").notNull().default(false),
    entExpiresAt: utcTimestamp("ent_expires_at"),
    entArchivePurgeAt: utcTimestamp("ent_archive_purge_at"),
    entOverridesJson: jsonb("ent_overrides_json").$type<
      Record<string, unknown>
    >(),
    entCreatedAt: utcTimestamp("ent_created_at").notNull().defaultNow(),
    entUpdatedAt: utcTimestamp("ent_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_organization_entitlements_org_id").on(t.entOrgId),
    check(
      "chk_ent_positive_caps",
      sql`${t.entMaxActiveEmployees} > 0 AND ${t.entMaxOrgUnits} > 0 AND ${t.entMaxStorageBytes} > 0 AND ${t.entMaxFileBytes} > 0 AND ${t.entMaxOutboundEmails} >= 0`
    ),
    tenantIsolationPolicy("organization_entitlements", t.entOrgId),
  ]
).enableRLS();

export const subscriptions = pgTable(
  "subscriptions",
  {
    subId: uuid("sub_id").defaultRandom().primaryKey(),
    subOrgId: uuid("sub_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    subProvider: billingProviderEnum("sub_provider").notNull(),
    subStatus: varchar("sub_status", { length: 32 })
      .notNull()
      .default("TRIAL"),
    subBillingInterval: varchar("sub_billing_interval", { length: 16 })
      .notNull()
      .default("MONTHLY"),
    subCurrency: varchar("sub_currency", { length: 8 })
      .notNull()
      .default("PHP"),
    subSeatQuantity: integer("sub_seat_quantity").notNull().default(15),
    subProviderCustomerId: text("sub_provider_customer_id"),
    subProviderSubscriptionId: text("sub_provider_subscription_id"),
    subLastProviderEventId: varchar("sub_last_provider_event_id", {
      length: 160,
    }),
    subInvoiceRef: text("sub_invoice_ref"),
    subCurrentPeriodStart: utcTimestamp("sub_current_period_start"),
    subCurrentPeriodEnd: utcTimestamp("sub_current_period_end"),
    subCreatedAt: utcTimestamp("sub_created_at").notNull().defaultNow(),
    subUpdatedAt: utcTimestamp("sub_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_sub_provider_event")
      .on(t.subProvider, t.subLastProviderEventId)
      .where(sql`${t.subLastProviderEventId} IS NOT NULL`),
    index("ix_subscriptions_org_id").on(t.subOrgId),
    check("chk_sub_positive_seats", sql`${t.subSeatQuantity} > 0`),
    check(
      "chk_sub_billing_interval",
      sql`${t.subBillingInterval} IN ('MONTHLY', 'ANNUAL')`
    ),
    tenantIsolationPolicy("subscriptions", t.subOrgId),
  ]
).enableRLS();
