import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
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
  aiAnomalyDigestScopeEnum,
  aiAnomalyDigestStatusEnum,
  aiExplainerFeedbackEnum,
  aiGuardrailDomainEnum,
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
import { employees, orgUnits } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";
import { outboxJobs } from "./06-probation-compliance";

// =============================================================================
// 4 Tenant-Scoped AI Governance, Pre-Check, Explainer & Digest Tables (FORCE RLS)
// Prefixes: `pia_`, `aip_`, `aie_`, `aid_`
// =============================================================================

export interface AiAnomalyDigestItem {
  readonly itemId: string;
  readonly domain: "PROBATION" | "ATTENDANCE";
  readonly signalCode: string;
  readonly severity: "HIGH" | "MEDIUM" | "LOW";
  readonly empCode: string;
  readonly ouName: string;
  readonly title: string;
  readonly summary: string;
  readonly statutoryBasis: string;
  readonly recommendedHumanAction: string;
  readonly metrics: Readonly<Record<string, string | number | boolean>>;
}

export interface AiAnomalyDigestJson {
  readonly scope: "ALL" | "PROBATION" | "ATTENDANCE";
  readonly ouScopeLabel: string;
  readonly windowStartDate: string;
  readonly windowEndDate: string;
  readonly referenceDateIso: string;
  readonly executiveSummary: string;
  readonly counts: {
    readonly total: number;
    readonly high: number;
    readonly medium: number;
    readonly low: number;
    readonly probationCount: number;
    readonly attendanceCount: number;
  };
  readonly items: readonly AiAnomalyDigestItem[];
  readonly advisoryDisclaimer: string;
  readonly zeroSpiGuarantee: true;
  readonly zeroPiiGuarantee: true;
}

export interface AiGuardrailExplanationJson {
  readonly domain: string;
  readonly guardrailCode: string;
  readonly guardrailTitle: string;
  readonly plainLanguageSummary: string;
  readonly whyBlockedOrFlagged: string;
  readonly statutoryCitations: readonly {
    readonly reference: string;
    readonly summary: string;
  }[];
  readonly tenantPolicyGrounding: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly compliantNextSteps: readonly string[];
  readonly sanitizedQuestionNote: string | null;
  readonly legalDisclaimer: string;
  readonly escalationNote: string;
  readonly zeroRawPiiGuarantee: true;
}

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

export const aiGuardrailExplanations = pgTable(
  "ai_guardrail_explanations",
  {
    aieId: uuid("aie_id").defaultRandom().primaryKey(),
    aieOrgId: uuid("aie_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    aiePiaId: uuid("aie_pia_id")
      .notNull()
      .references(() => aiPiaAttestations.piaId, { onDelete: "restrict" }),
    aieRequestedByUsrId: uuid("aie_requested_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    aieRequestedByGrpCode: varchar("aie_requested_by_grp_code", {
      length: 64,
    }).notNull(),
    aieDomain: aiGuardrailDomainEnum("aie_domain").notNull(),
    aieGuardrailCode: varchar("aie_guardrail_code", { length: 96 }).notNull(),
    aieContextFingerprint: varchar("aie_context_fingerprint", {
      length: 64,
    }).notNull(),
    aieProviderMode: varchar("aie_provider_mode", { length: 32 }).notNull(),
    aieModelIdentifier: varchar("aie_model_identifier", {
      length: 100,
    }).notNull(),
    aieExplanationJson: jsonb("aie_explanation_json")
      .$type<AiGuardrailExplanationJson>()
      .notNull(),
    aieFeedbackStatus: aiExplainerFeedbackEnum("aie_feedback_status")
      .notNull()
      .default("UNREVIEWED"),
    aieFeedbackByUsrId: uuid("aie_feedback_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    aieFeedbackAt: utcTimestamp("aie_feedback_at"),
    aieFeedbackNote: text("aie_feedback_note"),
    aieCreatedAt: utcTimestamp("aie_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_aie_org_created").on(t.aieOrgId, t.aieCreatedAt),
    index("ix_aie_org_domain_code").on(
      t.aieOrgId,
      t.aieDomain,
      t.aieGuardrailCode
    ),
    check(
      "chk_aie_fingerprint_hex",
      sql`char_length(${t.aieContextFingerprint}) = 64`
    ),
    check(
      "chk_aie_feedback_audit",
      sql`${t.aieFeedbackStatus} = 'UNREVIEWED' OR (${t.aieFeedbackByUsrId} IS NOT NULL AND ${t.aieFeedbackAt} IS NOT NULL)`
    ),
    check(
      "chk_aie_flagged_note_required",
      sql`${t.aieFeedbackStatus} <> 'FLAGGED_FOR_LEGAL_REVIEW' OR (${t.aieFeedbackNote} IS NOT NULL AND length(btrim(${t.aieFeedbackNote})) >= 8)`
    ),
    tenantIsolationPolicy("ai_guardrail_explanations", t.aieOrgId),
  ]
).enableRLS();

export const aiAnomalyDigests = pgTable(
  "ai_anomaly_digests",
  {
    aidId: uuid("aid_id").defaultRandom().primaryKey(),
    aidOrgId: uuid("aid_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    aidPiaId: uuid("aid_pia_id")
      .notNull()
      .references(() => aiPiaAttestations.piaId, { onDelete: "restrict" }),
    aidOuId: uuid("aid_ou_id").references(() => orgUnits.ouId, {
      onDelete: "restrict",
    }),
    aidScope: aiAnomalyDigestScopeEnum("aid_scope").notNull().default("ALL"),
    aidWindowStartDate: date("aid_window_start_date").notNull(),
    aidWindowEndDate: date("aid_window_end_date").notNull(),
    aidProviderMode: varchar("aid_provider_mode", { length: 32 }).notNull(),
    aidModelIdentifier: varchar("aid_model_identifier", {
      length: 100,
    }).notNull(),
    aidInputFingerprint: varchar("aid_input_fingerprint", {
      length: 64,
    }).notNull(),
    aidTotalAnomalies: integer("aid_total_anomalies").notNull().default(0),
    aidHighSeverityCount: integer("aid_high_severity_count")
      .notNull()
      .default(0),
    aidDigestJson: jsonb("aid_digest_json")
      .$type<AiAnomalyDigestJson>()
      .notNull(),
    aidStatus: aiAnomalyDigestStatusEnum("aid_status")
      .notNull()
      .default("DRAFT"),
    aidRequestedByUsrId: uuid("aid_requested_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    aidReviewedByUsrId: uuid("aid_reviewed_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    aidReviewedAt: utcTimestamp("aid_reviewed_at"),
    aidReviewNote: text("aid_review_note"),
    aidDispatchedOutboxJobId: uuid("aid_dispatched_outbox_job_id").references(
      () => outboxJobs.obxId,
      { onDelete: "set null" }
    ),
    aidCreatedAt: utcTimestamp("aid_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_aid_org_created").on(t.aidOrgId, t.aidCreatedAt),
    index("ix_aid_org_status_ou").on(t.aidOrgId, t.aidStatus, t.aidOuId),
    check(
      "chk_aid_window_valid",
      sql`${t.aidWindowEndDate} >= ${t.aidWindowStartDate}`
    ),
    check(
      "chk_aid_fingerprint_hex",
      sql`char_length(${t.aidInputFingerprint}) = 64`
    ),
    check(
      "chk_aid_counts_nonneg",
      sql`${t.aidTotalAnomalies} >= 0 AND ${t.aidHighSeverityCount} >= 0 AND ${t.aidHighSeverityCount} <= ${t.aidTotalAnomalies}`
    ),
    check(
      "chk_aid_decision_audit",
      sql`${t.aidStatus} IN ('DRAFT', 'SUPERSEDED') OR (${t.aidReviewedByUsrId} IS NOT NULL AND ${t.aidReviewedAt} IS NOT NULL)`
    ),
    check(
      "chk_aid_dismiss_note_required",
      sql`${t.aidStatus} <> 'DISMISSED' OR (${t.aidReviewNote} IS NOT NULL AND length(btrim(${t.aidReviewNote})) >= 8)`
    ),
    check(
      "chk_aid_outbox_requires_approved",
      sql`${t.aidDispatchedOutboxJobId} IS NULL OR ${t.aidStatus} = 'APPROVED_DISPATCHED'`
    ),
    tenantIsolationPolicy("ai_anomaly_digests", t.aidOrgId),
  ]
).enableRLS();
