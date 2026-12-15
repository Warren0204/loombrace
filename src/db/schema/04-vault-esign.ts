import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  avScanStatusEnum,
  docCategoryEnum,
  docStatusEnum,
  esignStatusEnum,
  jurisdictionEnum,
  retentionClassEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import {
  employees,
  organizationMemberships,
  orgUnits,
} from "./03-identity-org";

// =============================================================================
// 3 Tenant-Scoped 201 Vault, PEME SPI & RA 8792 E-Sign Tables (RLS Enabled)
// Prefixes: `tpl_`, `doc_`, `esg_`
// =============================================================================

export const documentTemplates = pgTable(
  "document_templates",
  {
    tplId: uuid("tpl_id").defaultRandom().primaryKey(),
    tplOrgId: uuid("tpl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    tplCode: varchar("tpl_code", { length: 64 }).notNull(),
    tplVersion: varchar("tpl_version", { length: 32 }).notNull().default("v1"),
    tplTitle: text("tpl_title").notNull(),
    tplJurisdiction: jurisdictionEnum("tpl_jurisdiction")
      .notNull()
      .default("PH"),
    tplDocCategory: docCategoryEnum("tpl_doc_category").notNull(),
    tplRetentionClass: retentionClassEnum("tpl_retention_class").notNull(),
    tplIsHealthSpi: boolean("tpl_is_health_spi").notNull().default(false),
    tplRequiresEsign: boolean("tpl_requires_esign").notNull().default(false),
    tplRequiresNotarization: boolean("tpl_requires_notarization")
      .notNull()
      .default(false),
    tplBodyMarkdown: text("tpl_body_markdown"),
    tplIsSystem: boolean("tpl_is_system").notNull().default(false),
    tplIsActive: boolean("tpl_is_active").notNull().default(true),
    tplCreatedAt: utcTimestamp("tpl_created_at").notNull().defaultNow(),
    tplUpdatedAt: utcTimestamp("tpl_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_document_templates_org_code_ver").on(
      t.tplOrgId,
      t.tplCode,
      t.tplVersion
    ),
    check(
      "chk_tpl_peme_flag_sync",
      sql`(${t.tplDocCategory} = 'HEALTH_PEME') = ${t.tplIsHealthSpi}`
    ),
    check(
      "chk_tpl_notarized_disables_tier1",
      sql`NOT (${t.tplRequiresNotarization} = true AND ${t.tplRequiresEsign} = true)`
    ),
    tenantIsolationPolicy("document_templates", t.tplOrgId),
  ]
).enableRLS();

export const employeeDocuments = pgTable(
  "employee_documents",
  {
    docId: uuid("doc_id").defaultRandom().primaryKey(),
    docOrgId: uuid("doc_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    docEmpId: uuid("doc_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    docOuId: uuid("doc_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    docTplId: uuid("doc_tpl_id").references(() => documentTemplates.tplId, {
      onDelete: "set null",
    }),
    docTitle: text("doc_title").notNull(),
    docCategory: docCategoryEnum("doc_category").notNull(),
    docIsHealthSpi: boolean("doc_is_health_spi").notNull().default(false),
    docStatus: docStatusEnum("doc_status").notNull().default("PENDING"),
    docAvScanStatus: avScanStatusEnum("doc_av_scan_status")
      .notNull()
      .default("PENDING"),
    docRetentionClass: retentionClassEnum("doc_retention_class").notNull(),
    docRetentionUntil: date("doc_retention_until"),
    docStorageObjectKey: text("doc_storage_object_key"),
    docFileName: text("doc_file_name"),
    docMimeType: varchar("doc_mime_type", { length: 128 }),
    docFileBytes: bigint("doc_file_bytes", { mode: "number" }),
    docSha256Hash: varchar("doc_sha256_hash", { length: 128 }),
    docWaiverDueAt: date("doc_waiver_due_at"),
    docRejectionReason: text("doc_rejection_reason"),
    docLegalHold: boolean("doc_legal_hold").notNull().default(false),
    docLegalHoldReason: text("doc_legal_hold_reason"),
    docLegalHoldSetByMemId: uuid("doc_legal_hold_set_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    docLegalHoldSetAt: utcTimestamp("doc_legal_hold_set_at"),
    docVerifiedByMemId: uuid("doc_verified_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    docVerifiedAt: utcTimestamp("doc_verified_at"),
    docDisposedByMemId: uuid("doc_disposed_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    docDisposedAt: utcTimestamp("doc_disposed_at"),
    docDisposalCertSha256: varchar("doc_disposal_cert_sha256", { length: 128 }),
    docNotaryCommissionNo: text("doc_notary_commission_no"),
    docEdstStampRef: text("doc_edst_stamp_ref"),
    docRenVideoRef: text("doc_ren_video_ref"),
    docEnfProvider: text("doc_enf_provider"),
    docSubmittedAt: utcTimestamp("doc_submitted_at"),
    docCreatedAt: utcTimestamp("doc_created_at").notNull().defaultNow(),
    docUpdatedAt: utcTimestamp("doc_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_employee_documents_org_emp").on(t.docOrgId, t.docEmpId),
    index("ix_employee_documents_org_ou_status").on(
      t.docOrgId,
      t.docOuId,
      t.docStatus
    ),
    index("ix_employee_documents_org_retention").on(
      t.docOrgId,
      t.docRetentionUntil
    ),
    check(
      "chk_doc_legal_hold_reason",
      sql`${t.docLegalHold} = false OR (${t.docLegalHoldReason} IS NOT NULL AND length(btrim(${t.docLegalHoldReason})) >= 5)`
    ),
    check(
      "chk_doc_peme_flag_sync",
      sql`(${t.docCategory} = 'HEALTH_PEME') = ${t.docIsHealthSpi}`
    ),
    tenantIsolationPolicy("employee_documents", t.docOrgId),
  ]
).enableRLS();

export const esignEnvelopes = pgTable(
  "esign_envelopes",
  {
    esgId: uuid("esg_id").defaultRandom().primaryKey(),
    esgOrgId: uuid("esg_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    esgDocId: uuid("esg_doc_id")
      .notNull()
      .references(() => employeeDocuments.docId, { onDelete: "cascade" }),
    esgEmpId: uuid("esg_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    esgSignerUsrId: uuid("esg_signer_usr_id").references(() => users.id, {
      onDelete: "set null",
    }),
    esgSignerEmail: text("esg_signer_email").notNull(),
    esgStatus: esignStatusEnum("esg_status").notNull().default("SENT"),
    esgRequiresNotarization: boolean("esg_requires_notarization")
      .notNull()
      .default(false),
    esgConsentChecked: boolean("esg_consent_checked").notNull().default(false),
    esgTypedSignature: text("esg_typed_signature"),
    esgRenderedBodySnapshot: text("esg_rendered_body_snapshot"),
    esgPdfSha256Hash: varchar("esg_pdf_sha256_hash", { length: 128 }),
    esgSignerIpAddress: text("esg_signer_ip_address"),
    esgSignerUserAgent: text("esg_signer_user_agent"),
    esgSignedAt: utcTimestamp("esg_signed_at"),
    esgCreatedAt: utcTimestamp("esg_created_at").notNull().defaultNow(),
    esgUpdatedAt: utcTimestamp("esg_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_esign_envelopes_org_doc").on(t.esgOrgId, t.esgDocId),
    index("ix_esign_envelopes_org_emp").on(t.esgOrgId, t.esgEmpId),
    check(
      "chk_esg_signed_requires_consent_and_hash",
      sql`${t.esgStatus} <> 'SIGNED' OR (${t.esgConsentChecked} = true AND ${t.esgPdfSha256Hash} IS NOT NULL AND ${t.esgSignedAt} IS NOT NULL AND ${t.esgRequiresNotarization} = false)`
    ),
    tenantIsolationPolicy("esign_envelopes", t.esgOrgId),
  ]
).enableRLS();
