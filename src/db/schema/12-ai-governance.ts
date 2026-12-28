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
  aiHandbookAudienceEnum,
  aiHandbookDocStatusEnum,
  aiHandbookFeedbackEnum,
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
// 7 Tenant-Scoped AI Governance, Pre-Check, Explainer, Digest & Handbook RAG Tables (FORCE RLS)
// Prefixes: `pia_`, `aip_`, `aie_`, `aid_`, `ahd_`, `ahc_`, `ahq_`
// =============================================================================

export interface AiHandbookCitation {
  readonly ahdId: string;
  readonly ahdTitle: string;
  readonly ahdVersionLabel: string;
  readonly ahdCategory: string;
  readonly ahcId: string;
  readonly chunkIndex: number;
  readonly sectionHeading: string;
  readonly excerpt: string;
  readonly relevanceScoreBps: number;
}

export interface AiHandbookAnswerJson {
  readonly abstained: boolean;
  readonly abstentionReason: string | null;
  readonly answerSummary: string;
  readonly groundedCitationCount: number;
  readonly citations: readonly AiHandbookCitation[];
  readonly disclaimer: string;
  readonly sanitizedQuestion: string;
  readonly zeroHealthSpiGuarantee: true;
  readonly zeroRawPiiGuarantee: true;
}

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

/**
 * Policy-grounded organization handbooks (strictly isolated from `employee_documents`
 * — zero FK or join — so personal 201 files and `HEALTH_PEME` SPI can never enter
 * the handbook corpus by schema construction).
 */
export const aiHandbookDocuments = pgTable(
  "ai_handbook_documents",
  {
    ahdId: uuid("ahd_id").defaultRandom().primaryKey(),
    ahdOrgId: uuid("ahd_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    ahdOuId: uuid("ahd_ou_id").references(() => orgUnits.ouId, {
      onDelete: "restrict",
    }),
    ahdSlug: varchar("ahd_slug", { length: 80 }).notNull(),
    ahdTitle: varchar("ahd_title", { length: 180 }).notNull(),
    ahdCategory: varchar("ahd_category", { length: 64 }).notNull(),
    ahdVersionLabel: varchar("ahd_version_label", { length: 32 }).notNull(),
    ahdAudienceScope: aiHandbookAudienceEnum("ahd_audience_scope")
      .notNull()
      .default("ALL_ACTIVE_STAFF"),
    ahdEffectiveDate: date("ahd_effective_date").notNull(),
    ahdSourceMarkdown: text("ahd_source_markdown").notNull(),
    ahdContentSha256: varchar("ahd_content_sha256", { length: 64 }).notNull(),
    ahdChunkCount: integer("ahd_chunk_count").notNull().default(0),
    ahdStatus: aiHandbookDocStatusEnum("ahd_status").notNull().default("DRAFT"),
    ahdAuthoredByUsrId: uuid("ahd_authored_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    ahdPublishedByUsrId: uuid("ahd_published_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ahdPublishedAt: utcTimestamp("ahd_published_at"),
    ahdArchivedByUsrId: uuid("ahd_archived_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ahdArchivedAt: utcTimestamp("ahd_archived_at"),
    ahdCreatedAt: utcTimestamp("ahd_created_at").notNull().defaultNow(),
    ahdUpdatedAt: utcTimestamp("ahd_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ahd_org_slug_published")
      .on(t.ahdOrgId, t.ahdSlug)
      .where(sql`${t.ahdStatus} = 'PUBLISHED'`),
    index("ix_ahd_org_status_audience").on(
      t.ahdOrgId,
      t.ahdStatus,
      t.ahdAudienceScope
    ),
    check("chk_ahd_sha256_hex", sql`char_length(${t.ahdContentSha256}) = 64`),
    check("chk_ahd_chunk_count_nonneg", sql`${t.ahdChunkCount} >= 0`),
    check(
      "chk_ahd_published_audit",
      sql`${t.ahdStatus} <> 'PUBLISHED' OR (${t.ahdPublishedByUsrId} IS NOT NULL AND ${t.ahdPublishedAt} IS NOT NULL AND ${t.ahdChunkCount} > 0)`
    ),
    check(
      "chk_ahd_archived_audit",
      sql`${t.ahdStatus} <> 'ARCHIVED' OR ${t.ahdArchivedAt} IS NOT NULL`
    ),
    tenantIsolationPolicy("ai_handbook_documents", t.ahdOrgId),
  ]
).enableRLS();

/**
 * Append-only frozen handbook chunks created atomically upon human publication.
 */
export const aiHandbookChunks = pgTable(
  "ai_handbook_chunks",
  {
    ahcId: uuid("ahc_id").defaultRandom().primaryKey(),
    ahcOrgId: uuid("ahc_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    ahcAhdId: uuid("ahc_ahd_id")
      .notNull()
      .references(() => aiHandbookDocuments.ahdId, { onDelete: "restrict" }),
    ahcChunkIndex: integer("ahc_chunk_index").notNull(),
    ahcSectionHeading: varchar("ahc_section_heading", { length: 180 }).notNull(),
    ahcContentText: text("ahc_content_text").notNull(),
    ahcContentSha256: varchar("ahc_content_sha256", { length: 64 }).notNull(),
    ahcTokenCount: integer("ahc_token_count").notNull(),
    ahcKeywordsJson: jsonb("ahc_keywords_json").$type<string[]>().notNull(),
    ahcCreatedAt: utcTimestamp("ahc_created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ahc_doc_chunk_index").on(t.ahcAhdId, t.ahcChunkIndex),
    index("ix_ahc_org_doc").on(t.ahcOrgId, t.ahcAhdId),
    check(
      "chk_ahc_bounds",
      sql`${t.ahcChunkIndex} >= 0 AND ${t.ahcTokenCount} > 0`
    ),
    check("chk_ahc_sha256_hex", sql`char_length(${t.ahcContentSha256}) = 64`),
    tenantIsolationPolicy("ai_handbook_chunks", t.ahcOrgId),
  ]
).enableRLS();

/**
 * Immutable grounded policy Q&A and citation ledger (`ahq_` prefix).
 */
export const aiHandbookQueries = pgTable(
  "ai_handbook_queries",
  {
    ahqId: uuid("ahq_id").defaultRandom().primaryKey(),
    ahqOrgId: uuid("ahq_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    ahqPiaId: uuid("ahq_pia_id")
      .notNull()
      .references(() => aiPiaAttestations.piaId, { onDelete: "restrict" }),
    ahqRequestedByUsrId: uuid("ahq_requested_by_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    ahqRequesterRoleSnapshot: varchar("ahq_requester_role_snapshot", {
      length: 32,
    }).notNull(),
    ahqRequesterOuId: uuid("ahq_requester_ou_id").references(
      () => orgUnits.ouId,
      { onDelete: "restrict" }
    ),
    ahqQuestionText: text("ahq_question_text").notNull(),
    ahqQuestionFingerprint: varchar("ahq_question_fingerprint", {
      length: 64,
    }).notNull(),
    ahqProviderMode: varchar("ahq_provider_mode", { length: 32 }).notNull(),
    ahqModelIdentifier: varchar("ahq_model_identifier", {
      length: 100,
    }).notNull(),
    ahqGroundedCitationCount: integer("ahq_grounded_citation_count").notNull(),
    ahqAbstained: boolean("ahq_abstained").notNull(),
    ahqResponseJson: jsonb("ahq_response_json")
      .$type<AiHandbookAnswerJson>()
      .notNull(),
    ahqFeedbackStatus: aiHandbookFeedbackEnum("ahq_feedback_status")
      .notNull()
      .default("UNREVIEWED"),
    ahqFeedbackByUsrId: uuid("ahq_feedback_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ahqFeedbackAt: utcTimestamp("ahq_feedback_at"),
    ahqFeedbackNote: text("ahq_feedback_note"),
    ahqCreatedAt: utcTimestamp("ahq_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_ahq_org_created").on(t.ahqOrgId, t.ahqCreatedAt),
    index("ix_ahq_org_requester_created").on(
      t.ahqOrgId,
      t.ahqRequestedByUsrId,
      t.ahqCreatedAt
    ),
    check(
      "chk_ahq_fingerprint_hex",
      sql`char_length(${t.ahqQuestionFingerprint}) = 64`
    ),
    check(
      "chk_ahq_citation_count_nonneg",
      sql`${t.ahqGroundedCitationCount} >= 0`
    ),
    check(
      "chk_ahq_abstain_citation_consistency",
      sql`(${t.ahqAbstained} = true AND ${t.ahqGroundedCitationCount} = 0) OR (${t.ahqAbstained} = false AND ${t.ahqGroundedCitationCount} > 0)`
    ),
    check(
      "chk_ahq_feedback_audit",
      sql`${t.ahqFeedbackStatus} = 'UNREVIEWED' OR (${t.ahqFeedbackByUsrId} IS NOT NULL AND ${t.ahqFeedbackAt} IS NOT NULL)`
    ),
    check(
      "chk_ahq_flagged_note_required",
      sql`${t.ahqFeedbackStatus} <> 'FLAGGED_FOR_HR_REVIEW' OR (${t.ahqFeedbackNote} IS NOT NULL AND length(btrim(${t.ahqFeedbackNote})) >= 8)`
    ),
    tenantIsolationPolicy("ai_handbook_queries", t.ahqOrgId),
  ]
).enableRLS();
