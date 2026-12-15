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
  auditActorTypeEnum,
  evalRecommendationEnum,
  incidentStatusEnum,
  jurisdictionEnum,
  milestoneTypeEnum,
  outboxStatusEnum,
  probationOutcomeEnum,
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
import { employeeDocuments, esignEnvelopes } from "./04-vault-esign";

// =============================================================================
// 6 Tenant-Scoped Probation, Compliance, Audit & Outbox Tables (RLS Enabled)
// Prefixes: `prb_`, `ppl_`, `evl_`, `inc_`, `aud_`, `obx_`
// =============================================================================

export const probationTemplates = pgTable(
  "probation_templates",
  {
    prbId: uuid("prb_id").defaultRandom().primaryKey(),
    prbOrgId: uuid("prb_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    prbCode: varchar("prb_code", { length: 64 }).notNull(),
    prbName: text("prb_name").notNull(),
    prbJurisdiction: jurisdictionEnum("prb_jurisdiction")
      .notNull()
      .default("PH"),
    prbMaxDurationDays: integer("prb_max_duration_days").notNull().default(180),
    prbIsSystem: boolean("prb_is_system").notNull().default(false),
    prbDescription: text("prb_description").notNull().default(""),
    prbMilestonesJson: jsonb("prb_milestones_json")
      .$type<Array<{ dayOffset: number; kind: string; title: string }>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    prbRubricCriteriaJson: jsonb("prb_rubric_criteria_json")
      .$type<
        Array<{
          criterionCode: string;
          domain: string;
          targetMetric: string;
          weightPercent: number;
        }>
      >()
      .notNull()
      .default(sql`'[]'::jsonb`),
    prbCreatedAt: utcTimestamp("prb_created_at").notNull().defaultNow(),
    prbUpdatedAt: utcTimestamp("prb_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_probation_templates_org_code").on(t.prbOrgId, t.prbCode),
    check(
      "chk_prb_ph_180_cap",
      sql`${t.prbMaxDurationDays} > 0 AND (${t.prbJurisdiction} <> 'PH' OR ${t.prbMaxDurationDays} <= 180)`
    ),
    tenantIsolationPolicy("probation_templates", t.prbOrgId),
  ]
).enableRLS();

export const probationPlans = pgTable(
  "probation_plans",
  {
    pplId: uuid("ppl_id").defaultRandom().primaryKey(),
    pplOrgId: uuid("ppl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    pplEmpId: uuid("ppl_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    pplOuId: uuid("ppl_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    pplPrbId: uuid("ppl_prb_id").references(() => probationTemplates.prbId, {
      onDelete: "set null",
    }),
    pplActualStartDate: date("ppl_actual_start_date").notNull(),
    pplCeilingDays: integer("ppl_ceiling_days").notNull().default(180),
    pplCeilingEndDate: date("ppl_ceiling_end_date").notNull(),
    pplLockedCriteriaJson: jsonb("ppl_locked_criteria_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    pplLockedCriteriaSha256: varchar("ppl_locked_criteria_sha256", {
      length: 128,
    }).notNull(),
    pplSignedEsgId: uuid("ppl_signed_esg_id").references(
      () => esignEnvelopes.esgId,
      { onDelete: "set null" }
    ),
    pplLockedAt: utcTimestamp("ppl_locked_at"),
    pplExtendedEndDate: date("ppl_extended_end_date"),
    pplExtensionDocId: uuid("ppl_extension_doc_id").references(
      () => employeeDocuments.docId,
      { onDelete: "set null" }
    ),
    pplFinalOutcome: probationOutcomeEnum("ppl_final_outcome"),
    pplOutcomeNotes: text("ppl_outcome_notes"),
    pplFinalizedByMemId: uuid("ppl_finalized_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    pplFinalizedAt: utcTimestamp("ppl_finalized_at"),
    pplCreatedAt: utcTimestamp("ppl_created_at").notNull().defaultNow(),
    pplUpdatedAt: utcTimestamp("ppl_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_probation_plans_org_emp").on(t.pplOrgId, t.pplEmpId),
    index("ix_probation_plans_org_ou_ceiling").on(
      t.pplOrgId,
      t.pplOuId,
      t.pplCeilingEndDate
    ),
    check(
      "chk_ppl_extension_requires_doc",
      sql`(${t.pplExtendedEndDate} IS NULL AND ${t.pplFinalOutcome} IS DISTINCT FROM 'EXTEND_PROBATION') OR (${t.pplExtendedEndDate} IS NOT NULL AND ${t.pplExtendedEndDate} > ${t.pplCeilingEndDate} AND ${t.pplExtensionDocId} IS NOT NULL)`
    ),
    check(
      "chk_ppl_valid_ceiling",
      sql`${t.pplCeilingDays} > 0 AND ${t.pplCeilingEndDate} >= ${t.pplActualStartDate}`
    ),
    tenantIsolationPolicy("probation_plans", t.pplOrgId),
  ]
).enableRLS();

export const employeeEvaluations = pgTable(
  "employee_evaluations",
  {
    evlId: uuid("evl_id").defaultRandom().primaryKey(),
    evlOrgId: uuid("evl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    evlPplId: uuid("evl_ppl_id")
      .notNull()
      .references(() => probationPlans.pplId, { onDelete: "cascade" }),
    evlEmpId: uuid("evl_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    evlDayOffset: integer("evl_day_offset").notNull(),
    evlDueDate: date("evl_due_date").notNull(),
    evlMilestoneType: milestoneTypeEnum("evl_milestone_type").notNull(),
    evlTitle: text("evl_title").notNull(),
    evlReviewerMemId: uuid("evl_reviewer_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    evlManagerRecommendation: evalRecommendationEnum(
      "evl_manager_recommendation"
    ),
    evlFinalOutcome: probationOutcomeEnum("evl_final_outcome"),
    evlScorePercent: integer("evl_score_percent"),
    evlSupervisorNotes: text("evl_supervisor_notes"),
    evlSubmittedAt: utcTimestamp("evl_submitted_at"),
    evlFinalizedByMemId: uuid("evl_finalized_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    evlFinalizedAt: utcTimestamp("evl_finalized_at"),
    evlAcknowledgedAt: utcTimestamp("evl_acknowledged_at"),
    evlAcknowledgmentEsgId: uuid("evl_acknowledgment_esg_id").references(
      () => esignEnvelopes.esgId,
      { onDelete: "set null" }
    ),
    evlCreatedAt: utcTimestamp("evl_created_at").notNull().defaultNow(),
    evlUpdatedAt: utcTimestamp("evl_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_employee_evaluations_org_ppl").on(t.evlOrgId, t.evlPplId),
    index("ix_employee_evaluations_org_emp_due").on(
      t.evlOrgId,
      t.evlEmpId,
      t.evlDueDate
    ),
    check(
      "chk_evl_score_bounds",
      sql`${t.evlScorePercent} IS NULL OR (${t.evlScorePercent} >= 0 AND ${t.evlScorePercent} <= 100)`
    ),
    tenantIsolationPolicy("employee_evaluations", t.evlOrgId),
  ]
).enableRLS();

export const securityIncidents = pgTable(
  "security_incidents",
  {
    incId: uuid("inc_id").defaultRandom().primaryKey(),
    incOrgId: uuid("inc_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    incRefCode: varchar("inc_ref_code", { length: 64 }).notNull(),
    incTitle: text("inc_title").notNull(),
    incDescription: text("inc_description").notNull(),
    incStatus: incidentStatusEnum("inc_status").notNull().default("TRIAGE"),
    incImpactConfidentiality: boolean("inc_impact_confidentiality")
      .notNull()
      .default(false),
    incImpactIntegrity: boolean("inc_impact_integrity")
      .notNull()
      .default(false),
    incImpactAvailability: boolean("inc_impact_availability")
      .notNull()
      .default(false),
    incInvolvesSpi: boolean("inc_involves_spi").notNull().default(false),
    incAffectedSubjectsCount: integer("inc_affected_subjects_count")
      .notNull()
      .default(0),
    incIsNotifiableBreach: boolean("inc_is_notifiable_breach")
      .notNull()
      .default(false),
    incDiscoveredAt: utcTimestamp("inc_discovered_at").notNull(),
    incNpc72hDueAt: utcTimestamp("inc_npc_72h_due_at").notNull(),
    incNpc5dFullDueAt: utcTimestamp("inc_npc_5d_full_due_at").notNull(),
    incNpcNotifiedAt: utcTimestamp("inc_npc_notified_at"),
    incDbnmsTicketRef: text("inc_dbnms_ticket_ref"),
    incRemediationSummary: text("inc_remediation_summary")
      .notNull()
      .default(""),
    incReportingYear: integer("inc_reporting_year").notNull(),
    incCreatedByMemId: uuid("inc_created_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    incCreatedAt: utcTimestamp("inc_created_at").notNull().defaultNow(),
    incUpdatedAt: utcTimestamp("inc_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_security_incidents_org_ref").on(t.incOrgId, t.incRefCode),
    index("ix_security_incidents_org_year").on(t.incOrgId, t.incReportingYear),
    check(
      "chk_inc_non_negative_subjects",
      sql`${t.incAffectedSubjectsCount} >= 0`
    ),
    tenantIsolationPolicy("security_incidents", t.incOrgId),
  ]
).enableRLS();

export const auditLogs = pgTable(
  "audit_logs",
  {
    audId: uuid("aud_id").defaultRandom().primaryKey(),
    audOrgId: uuid("aud_org_id").references(() => organizations.orgId, {
      onDelete: "restrict",
    }),
    audActorUsrId: uuid("aud_actor_usr_id").references(() => users.id, {
      onDelete: "set null",
    }),
    audActorMemId: uuid("aud_actor_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    audActorType: auditActorTypeEnum("aud_actor_type")
      .notNull()
      .default("HUMAN"),
    audIsSuperadmin: boolean("aud_is_superadmin").notNull().default(false),
    audAction: varchar("aud_action", { length: 128 }).notNull(),
    audEntityTable: varchar("aud_entity_table", { length: 64 }).notNull(),
    audEntityId: text("aud_entity_id").notNull(),
    audOuId: uuid("aud_ou_id").references(() => orgUnits.ouId, {
      onDelete: "set null",
    }),
    audOutcome: varchar("aud_outcome", { length: 24 })
      .notNull()
      .default("ALLOWED"),
    audIpAddress: text("aud_ip_address"),
    audUserAgent: text("aud_user_agent"),
    audBeforeJson: jsonb("aud_before_json").$type<Record<string, unknown>>(),
    audAfterJson: jsonb("aud_after_json").$type<Record<string, unknown>>(),
    audPayloadSha256: varchar("aud_payload_sha256", { length: 128 }),
    audCreatedAt: utcTimestamp("aud_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_audit_logs_org_created").on(t.audOrgId, t.audCreatedAt),
    index("ix_audit_logs_org_entity").on(
      t.audOrgId,
      t.audEntityTable,
      t.audEntityId
    ),
    index("ix_audit_logs_org_action").on(t.audOrgId, t.audAction),
    tenantIsolationPolicy("audit_logs", t.audOrgId),
  ]
).enableRLS();

export const outboxJobs = pgTable(
  "outbox_jobs",
  {
    obxId: uuid("obx_id").defaultRandom().primaryKey(),
    obxOrgId: uuid("obx_org_id").references(() => organizations.orgId, {
      onDelete: "cascade",
    }),
    obxJobType: varchar("obx_job_type", { length: 96 }).notNull(),
    obxIdempotencyKey: varchar("obx_idempotency_key", {
      length: 160,
    }).notNull(),
    obxStatus: outboxStatusEnum("obx_status").notNull().default("PENDING"),
    obxPayloadJson: jsonb("obx_payload_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    obxAttemptCount: integer("obx_attempt_count").notNull().default(0),
    obxMaxAttempts: integer("obx_max_attempts").notNull().default(5),
    obxNextRetryAt: utcTimestamp("obx_next_retry_at"),
    obxLockedAt: utcTimestamp("obx_locked_at"),
    obxCompletedAt: utcTimestamp("obx_completed_at"),
    obxLastErrorCode: varchar("obx_last_error_code", { length: 96 }),
    obxLastErrorSummary: text("obx_last_error_summary"),
    obxCreatedAt: utcTimestamp("obx_created_at").notNull().defaultNow(),
    obxUpdatedAt: utcTimestamp("obx_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_outbox_jobs_idempotency_key").on(t.obxIdempotencyKey),
    index("ix_outbox_jobs_status_retry").on(t.obxStatus, t.obxNextRetryAt),
    index("ix_outbox_jobs_org_id").on(t.obxOrgId),
    check(
      "chk_obx_attempt_bounds",
      sql`${t.obxAttemptCount} >= 0 AND ${t.obxMaxAttempts} > 0`
    ),
    tenantIsolationPolicy("outbox_jobs", t.obxOrgId),
  ]
).enableRLS();
