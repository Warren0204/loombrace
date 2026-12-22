import { sql } from "drizzle-orm";
import {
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
  aiPiaStatusEnum,
  aiPrecheckDecisionEnum,
  aiQualityGradeEnum,
  docCategoryEnum,
  docStatusEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import { employees } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";

// =============================================================================
// 2 Tenant-Scoped AI Governance & 201 Document Pre-Check Tables (FORCE RLS)
// Prefixes: `pia_`, `aip_`
// =============================================================================

export interface AiPrecheckFindingsJson {
  readonly mediaFormat: "PNG" | "JPEG" | "PDF";
  readonly dimensions: { readonly width: number; readonly height: number } | null;
  readonly pageCount: number | null;
  readonly readableTextDetected: boolean;
  readonly extractedTextLength: number;
  readonly categoryMismatch: boolean;
  readonly expectedCategory: string;
  readonly detectedCategory: string | null;
  readonly expiryWarning: string | null;
  readonly maskedIndicators: readonly string[];
  readonly reuploadGuidance: readonly string[];
  readonly advisoryReason: string;
  readonly zeroRawSpiGuarantee: true;
}

export const aiPiaAttestations = pgTable(
  "ai_pia_attestations",
  {
    piaId: uuid("pia_id").defaultRandom().primaryKey(),
    piaOrgId: uuid("pia_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    piaReferenceCode: varchar("pia_reference_code", { length: 64 }).notNull(),
    piaDpoName: varchar("pia_dpo_name", { length: 160 }).notNull(),
    piaApprovedByUsrId: uuid("pia_approved_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    piaApprovedAt: utcTimestamp("pia_approved_at").notNull().defaultNow(),
    piaNextReviewDueAt: utcTimestamp("pia_next_review_due_at").notNull(),
    piaEnabledScopesJson: jsonb("pia_enabled_scopes_json")
      .$type<string[]>()
      .notNull(),
    piaZeroTrainingAttested: boolean("pia_zero_training_attested").notNull(),
    piaHealthSpiExcludedAttested: boolean(
      "pia_health_spi_excluded_attested"
    ).notNull(),
    piaHumanGateAttested: boolean("pia_human_gate_attested").notNull(),
    piaStatus: aiPiaStatusEnum("pia_status").notNull().default("ACTIVE"),
    piaRevokedByUsrId: uuid("pia_revoked_by_usr_id").references(() => users.id, {
      onDelete: "set null",
    }),
    piaRevokedAt: utcTimestamp("pia_revoked_at"),
    piaRevokeReason: text("pia_revoke_reason"),
    piaCreatedAt: utcTimestamp("pia_created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_pia_org_active")
      .on(t.piaOrgId)
      .where(sql`${t.piaStatus} = 'ACTIVE'`),
    index("ix_pia_org_created").on(t.piaOrgId, t.piaCreatedAt),
    check(
      "chk_pia_all_attestations_required",
      sql`${t.piaZeroTrainingAttested} = true AND ${t.piaHealthSpiExcludedAttested} = true AND ${t.piaHumanGateAttested} = true`
    ),
    check(
      "chk_pia_revoked_consistency",
      sql`${t.piaStatus} <> 'REVOKED' OR (${t.piaRevokedAt} IS NOT NULL AND ${t.piaRevokeReason} IS NOT NULL AND length(btrim(${t.piaRevokeReason})) >= 5)`
    ),
    tenantIsolationPolicy("ai_pia_attestations", t.piaOrgId),
  ]
).enableRLS();

export const aiDocumentPrechecks = pgTable(
  "ai_document_prechecks",
  {
    aipId: uuid("aip_id").defaultRandom().primaryKey(),
    aipOrgId: uuid("aip_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    aipDocId: uuid("aip_doc_id")
      .notNull()
      .references(() => employeeDocuments.docId, { onDelete: "restrict" }),
    aipEmpId: uuid("aip_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "restrict" }),
    aipDocSha256Hash: varchar("aip_doc_sha256_hash", { length: 64 }).notNull(),
    aipProviderMode: varchar("aip_provider_mode", { length: 32 }).notNull(),
    aipModelIdentifier: varchar("aip_model_identifier", {
      length: 100,
    }).notNull(),
    aipBlurScoreBps: integer("aip_blur_score_bps").notNull(),
    aipQualityGrade: aiQualityGradeEnum("aip_quality_grade").notNull(),
    aipDetectedCategory: docCategoryEnum("aip_detected_category"),
    aipCategoryMatch: boolean("aip_category_match").notNull(),
    aipConfidenceBps: integer("aip_confidence_bps").notNull(),
    aipFindingsJson: jsonb("aip_findings_json")
      .$type<AiPrecheckFindingsJson>()
      .notNull(),
    aipSuggestedDocStatus: docStatusEnum("aip_suggested_doc_status"),
    aipDecision: aiPrecheckDecisionEnum("aip_decision")
      .notNull()
      .default("PENDING_REVIEW"),
    aipReviewedByUsrId: uuid("aip_reviewed_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    aipReviewedAt: utcTimestamp("aip_reviewed_at"),
    aipReviewNote: text("aip_review_note"),
    aipRequestedByUsrId: uuid("aip_requested_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    aipCreatedAt: utcTimestamp("aip_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_aip_org_doc_created").on(t.aipOrgId, t.aipDocId, t.aipCreatedAt),
    index("ix_aip_org_decision").on(t.aipOrgId, t.aipDecision),
    check(
      "chk_aip_scores_range",
      sql`${t.aipBlurScoreBps} >= 0 AND ${t.aipBlurScoreBps} <= 10000 AND ${t.aipConfidenceBps} >= 0 AND ${t.aipConfidenceBps} <= 10000`
    ),
    check("chk_aip_sha256_hex", sql`char_length(${t.aipDocSha256Hash}) = 64`),
    check(
      "chk_aip_suggested_status",
      sql`${t.aipSuggestedDocStatus} IS NULL OR ${t.aipSuggestedDocStatus} IN ('VERIFIED', 'NEEDS_RESUBMISSION')`
    ),
    check(
      "chk_aip_decision_audit",
      sql`${t.aipDecision} IN ('PENDING_REVIEW', 'SUPERSEDED') OR (${t.aipReviewedByUsrId} IS NOT NULL AND ${t.aipReviewedAt} IS NOT NULL)`
    ),
    tenantIsolationPolicy("ai_document_prechecks", t.aipOrgId),
  ]
).enableRLS();
