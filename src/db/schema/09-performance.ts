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
  perfCycleKindEnum,
  perfCycleStatusEnum,
  perfGoalKindEnum,
  perfGoalStatusEnum,
  perfRatingBandEnum,
  perfReviewStatusEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import { employees, orgUnits } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";

// =============================================================================
// 3 Tenant-Scoped Performance, OKR, Calibration & RA 8792 Acknowledgment Tables
// Prefixes: `pcy_`, `pgl_`, `prv_` (Native FORCE ROW LEVEL SECURITY)
// Exact integer scaled scores (x100, e.g. 425 = 4.25) prevent float drift.
// =============================================================================

export interface PerformanceKeyResult {
  readonly id: string;
  readonly metric: string;
  readonly target: string;
  readonly progressPct: number;
}

export const performanceCycles = pgTable(
  "performance_cycles",
  {
    pcyId: uuid("pcy_id").defaultRandom().primaryKey(),
    pcyOrgId: uuid("pcy_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    pcyCode: varchar("pcy_code", { length: 32 }).notNull(),
    pcyTitle: varchar("pcy_title", { length: 120 }).notNull(),
    pcyKind: perfCycleKindEnum("pcy_kind").notNull().default("ANNUAL"),
    pcyPeriodStartDate: date("pcy_period_start_date").notNull(),
    pcyPeriodEndDate: date("pcy_period_end_date").notNull(),
    pcySelfReviewDueDate: date("pcy_self_review_due_date").notNull(),
    pcyManagerReviewDueDate: date("pcy_manager_review_due_date").notNull(),
    pcyCalibrationDueDate: date("pcy_calibration_due_date").notNull(),
    pcyStatus: perfCycleStatusEnum("pcy_status").notNull().default("DRAFT"),
    pcyRatingScaleMax: integer("pcy_rating_scale_max").notNull().default(5),
    pcyRequireWeightSum100: boolean("pcy_require_weight_sum_100")
      .notNull()
      .default(true),
    pcyCreatedByUsrId: uuid("pcy_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    pcyClosedByUsrId: uuid("pcy_closed_by_usr_id").references(() => users.id, {
      onDelete: "set null",
    }),
    pcyClosedAt: utcTimestamp("pcy_closed_at"),
    pcyCreatedAt: utcTimestamp("pcy_created_at").notNull().defaultNow(),
    pcyUpdatedAt: utcTimestamp("pcy_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_pcy_org_code").on(t.pcyOrgId, t.pcyCode),
    index("idx_pcy_org_status").on(t.pcyOrgId, t.pcyStatus),
    check(
      "chk_pcy_dates",
      sql`${t.pcyPeriodEndDate} >= ${t.pcyPeriodStartDate} AND ${t.pcyManagerReviewDueDate} >= ${t.pcySelfReviewDueDate} AND ${t.pcyCalibrationDueDate} >= ${t.pcyManagerReviewDueDate}`
    ),
    check(
      "chk_pcy_rating_scale",
      sql`${t.pcyRatingScaleMax} BETWEEN 3 AND 5`
    ),
    tenantIsolationPolicy("performance_cycles", t.pcyOrgId),
  ]
).enableRLS();

export const performanceGoals = pgTable(
  "performance_goals",
  {
    pglId: uuid("pgl_id").defaultRandom().primaryKey(),
    pglOrgId: uuid("pgl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    pglPcyId: uuid("pgl_pcy_id")
      .notNull()
      .references(() => performanceCycles.pcyId, { onDelete: "restrict" }),
    pglEmpId: uuid("pgl_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    pglOuId: uuid("pgl_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    pglKind: perfGoalKindEnum("pgl_kind").notNull().default("OKR"),
    pglTitle: varchar("pgl_title", { length: 160 }).notNull(),
    pglDescription: text("pgl_description").notNull().default(""),
    pglKeyResultsJson: jsonb("pgl_key_results_json")
      .$type<PerformanceKeyResult[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    pglWeightPct: integer("pgl_weight_pct").notNull(),
    pglProgressPct: integer("pgl_progress_pct").notNull().default(0),
    pglSelfScoreX100: integer("pgl_self_score_x100"),
    pglManagerScoreX100: integer("pgl_manager_score_x100"),
    pglStatus: perfGoalStatusEnum("pgl_status").notNull().default("ACTIVE"),
    pglCreatedByUsrId: uuid("pgl_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    pglCreatedAt: utcTimestamp("pgl_created_at").notNull().defaultNow(),
    pglUpdatedAt: utcTimestamp("pgl_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("idx_pgl_org_pcy_emp").on(t.pglOrgId, t.pglPcyId, t.pglEmpId),
    check("chk_pgl_weight_bounds", sql`${t.pglWeightPct} BETWEEN 1 AND 100`),
    check(
      "chk_pgl_progress_bounds",
      sql`${t.pglProgressPct} BETWEEN 0 AND 100`
    ),
    check(
      "chk_pgl_score_bounds",
      sql`(${t.pglSelfScoreX100} IS NULL OR ${t.pglSelfScoreX100} BETWEEN 100 AND 500) AND (${t.pglManagerScoreX100} IS NULL OR ${t.pglManagerScoreX100} BETWEEN 100 AND 500)`
    ),
    tenantIsolationPolicy("performance_goals", t.pglOrgId),
  ]
).enableRLS();

export const performanceReviews = pgTable(
  "performance_reviews",
  {
    prvId: uuid("prv_id").defaultRandom().primaryKey(),
    prvOrgId: uuid("prv_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    prvPcyId: uuid("prv_pcy_id")
      .notNull()
      .references(() => performanceCycles.pcyId, { onDelete: "restrict" }),
    prvEmpId: uuid("prv_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "restrict" }),
    prvOuId: uuid("prv_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    prvManagerEmpId: uuid("prv_manager_emp_id").references(
      () => employees.empId,
      { onDelete: "set null" }
    ),
    prvStatus: perfReviewStatusEnum("prv_status")
      .notNull()
      .default("NOT_STARTED"),
    prvSelfSummary: text("prv_self_summary"),
    prvSelfWeightedScoreX100: integer("prv_self_weighted_score_x100"),
    prvSelfSubmittedAt: utcTimestamp("prv_self_submitted_at"),
    prvManagerSummary: text("prv_manager_summary"),
    prvManagerStrengths: text("prv_manager_strengths"),
    prvManagerGrowthAreas: text("prv_manager_growth_areas"),
    prvManagerWeightedScoreX100: integer("prv_manager_weighted_score_x100"),
    prvManagerRatingBand: perfRatingBandEnum("prv_manager_rating_band"),
    prvManagerSubmittedByUsrId: uuid(
      "prv_manager_submitted_by_usr_id"
    ).references(() => users.id, { onDelete: "set null" }),
    prvManagerSubmittedAt: utcTimestamp("prv_manager_submitted_at"),
    prvCalibratedScoreX100: integer("prv_calibrated_score_x100"),
    prvCalibratedRatingBand: perfRatingBandEnum("prv_calibrated_rating_band"),
    prvCalibrationNotes: text("prv_calibration_notes"),
    prvCalibratedByUsrId: uuid("prv_calibrated_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    prvCalibratedAt: utcTimestamp("prv_calibrated_at"),
    prvIsCalibrationLocked: boolean("prv_is_calibration_locked")
      .notNull()
      .default(false),
    prvAckConsentChecked: boolean("prv_ack_consent_checked")
      .notNull()
      .default(false),
    prvAckTypedName: varchar("prv_ack_typed_name", { length: 160 }),
    prvAckEmployeeComment: text("prv_ack_employee_comment"),
    prvAckIp: varchar("prv_ack_ip", { length: 64 }),
    prvAckUserAgent: varchar("prv_ack_user_agent", { length: 256 }),
    prvAcknowledgedAt: utcTimestamp("prv_acknowledged_at"),
    /** ON DELETE RESTRICT preserves archived RA 8792 PDFs against locked review immutability. */
    prvArchivedDocId: uuid("prv_archived_doc_id").references(
      () => employeeDocuments.docId,
      { onDelete: "restrict" }
    ),
    prvArchivedPdfSha256: varchar("prv_archived_pdf_sha256", { length: 64 }),
    prvCreatedAt: utcTimestamp("prv_created_at").notNull().defaultNow(),
    prvUpdatedAt: utcTimestamp("prv_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_prv_org_pcy_emp").on(t.prvOrgId, t.prvPcyId, t.prvEmpId),
    index("idx_prv_org_pcy_status").on(t.prvOrgId, t.prvPcyId, t.prvStatus),
    index("idx_prv_org_emp").on(t.prvOrgId, t.prvEmpId),
    check(
      "chk_prv_score_bounds",
      sql`(${t.prvSelfWeightedScoreX100} IS NULL OR ${t.prvSelfWeightedScoreX100} BETWEEN 100 AND 500) AND (${t.prvManagerWeightedScoreX100} IS NULL OR ${t.prvManagerWeightedScoreX100} BETWEEN 100 AND 500) AND (${t.prvCalibratedScoreX100} IS NULL OR ${t.prvCalibratedScoreX100} BETWEEN 100 AND 500)`
    ),
    check(
      "chk_prv_ack_requires_consent_and_hash",
      sql`${t.prvStatus} <> 'ACKNOWLEDGED' OR (${t.prvIsCalibrationLocked} = true AND ${t.prvAckConsentChecked} = true AND ${t.prvAckTypedName} IS NOT NULL AND length(trim(${t.prvAckTypedName})) >= 2 AND ${t.prvAcknowledgedAt} IS NOT NULL AND ${t.prvArchivedDocId} IS NOT NULL AND ${t.prvArchivedPdfSha256} IS NOT NULL)`
    ),
    tenantIsolationPolicy("performance_reviews", t.prvOrgId),
  ]
).enableRLS();
