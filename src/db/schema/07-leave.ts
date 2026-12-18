import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  jurisdictionEnum,
  leaveAccrualMethodEnum,
  leaveCategoryEnum,
  leaveLedgerTypeEnum,
  leaveRequestStatusEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import { employees } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";

// =============================================================================
// 4 Tenant-Scoped Leave Policies, Balances, Requests & Append-Only Ledger Tables
// Prefixes: `lvp_`, `lvb_`, `lvr_`, `lvl_` (Native FORCE ROW LEVEL SECURITY)
// =============================================================================

export const leavePolicies = pgTable(
  "leave_policies",
  {
    lvpId: uuid("lvp_id").defaultRandom().primaryKey(),
    lvpOrgId: uuid("lvp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    lvpCode: varchar("lvp_code", { length: 64 }).notNull(),
    lvpName: text("lvp_name").notNull(),
    lvpCategory: leaveCategoryEnum("lvp_category").notNull(),
    lvpJurisdiction: jurisdictionEnum("lvp_jurisdiction")
      .notNull()
      .default("PH"),
    lvpIsPaid: boolean("lvp_is_paid").notNull().default(true),
    lvpIsStatutory: boolean("lvp_is_statutory").notNull().default(false),
    lvpAnnualEntitlementDays: numeric("lvp_annual_entitlement_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvpAccrualMethod: leaveAccrualMethodEnum("lvp_accrual_method")
      .notNull()
      .default("ANNUAL_GRANT"),
    lvpMaxCarryOverDays: numeric("lvp_max_carry_over_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvpIsConvertibleToCash: boolean("lvp_is_convertible_to_cash")
      .notNull()
      .default(false),
    lvpMinTenureMonths: integer("lvp_min_tenure_months").notNull().default(0),
    lvpRequiresAttachment: boolean("lvp_requires_attachment")
      .notNull()
      .default(false),
    lvpAttachmentIsMedicalSpi: boolean("lvp_attachment_is_medical_spi")
      .notNull()
      .default(false),
    lvpAllowHalfDay: boolean("lvp_allow_half_day").notNull().default(true),
    lvpIsActive: boolean("lvp_is_active").notNull().default(true),
    lvpCreatedAt: utcTimestamp("lvp_created_at").notNull().defaultNow(),
    lvpUpdatedAt: utcTimestamp("lvp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_lvp_org_code").on(t.lvpOrgId, t.lvpCode),
    index("idx_lvp_org_active").on(t.lvpOrgId, t.lvpIsActive),
    check(
      "chk_lvp_non_negative_days",
      sql`${t.lvpAnnualEntitlementDays} >= 0 AND ${t.lvpMaxCarryOverDays} >= 0 AND ${t.lvpMinTenureMonths} >= 0`
    ),
    tenantIsolationPolicy("leave_policies", t.lvpOrgId),
  ]
).enableRLS();

export const leaveBalances = pgTable(
  "leave_balances",
  {
    lvbId: uuid("lvb_id").defaultRandom().primaryKey(),
    lvbOrgId: uuid("lvb_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    lvbEmpId: uuid("lvb_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    lvbLvpId: uuid("lvb_lvp_id")
      .notNull()
      .references(() => leavePolicies.lvpId, { onDelete: "restrict" }),
    lvbCycleYear: integer("lvb_cycle_year").notNull(),
    lvbEntitledDays: numeric("lvb_entitled_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbAccruedDays: numeric("lvb_accrued_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbCarriedOverDays: numeric("lvb_carried_over_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbUsedDays: numeric("lvb_used_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbPendingDays: numeric("lvb_pending_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbMonetizedDays: numeric("lvb_monetized_days", {
      precision: 6,
      scale: 2,
    })
      .notNull()
      .default("0.00"),
    lvbUpdatedAt: utcTimestamp("lvb_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_lvb_org_emp_lvp_year").on(
      t.lvbOrgId,
      t.lvbEmpId,
      t.lvbLvpId,
      t.lvbCycleYear
    ),
    index("idx_lvb_org_emp_year").on(t.lvbOrgId, t.lvbEmpId, t.lvbCycleYear),
    check(
      "chk_lvb_non_negative",
      sql`${t.lvbEntitledDays} >= 0 AND ${t.lvbAccruedDays} >= 0 AND ${t.lvbCarriedOverDays} >= 0 AND ${t.lvbUsedDays} >= 0 AND ${t.lvbPendingDays} >= 0 AND ${t.lvbMonetizedDays} >= 0`
    ),
    tenantIsolationPolicy("leave_balances", t.lvbOrgId),
  ]
).enableRLS();

export const leaveRequests = pgTable(
  "leave_requests",
  {
    lvrId: uuid("lvr_id").defaultRandom().primaryKey(),
    lvrOrgId: uuid("lvr_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    lvrEmpId: uuid("lvr_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    lvrLvpId: uuid("lvr_lvp_id")
      .notNull()
      .references(() => leavePolicies.lvpId, { onDelete: "restrict" }),
    lvrCycleYear: integer("lvr_cycle_year").notNull(),
    lvrStartDate: date("lvr_start_date").notNull(),
    lvrEndDate: date("lvr_end_date").notNull(),
    lvrIsHalfDay: boolean("lvr_is_half_day").notNull().default(false),
    lvrHalfDaySlot: varchar("lvr_half_day_slot", { length: 16 }),
    lvrRequestedDays: numeric("lvr_requested_days", {
      precision: 6,
      scale: 2,
    }).notNull(),
    lvrIsPaidSnapshot: boolean("lvr_is_paid_snapshot").notNull().default(true),
    lvrReason: text("lvr_reason").notNull().default(""),
    lvrAttachmentDocId: uuid("lvr_attachment_doc_id").references(
      () => employeeDocuments.docId,
      { onDelete: "set null" }
    ),
    lvrStatus: leaveRequestStatusEnum("lvr_status")
      .notNull()
      .default("PENDING"),
    lvrReviewedByUsrId: uuid("lvr_reviewed_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    lvrReviewedAt: utcTimestamp("lvr_reviewed_at"),
    lvrDecisionNotes: text("lvr_decision_notes"),
    lvrCancelledAt: utcTimestamp("lvr_cancelled_at"),
    lvrCreatedAt: utcTimestamp("lvr_created_at").notNull().defaultNow(),
    lvrUpdatedAt: utcTimestamp("lvr_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("idx_lvr_org_emp_dates").on(
      t.lvrOrgId,
      t.lvrEmpId,
      t.lvrStartDate,
      t.lvrEndDate
    ),
    index("idx_lvr_org_status").on(t.lvrOrgId, t.lvrStatus),
    check("chk_lvr_date_range", sql`${t.lvrEndDate} >= ${t.lvrStartDate}`),
    check("chk_lvr_positive_days", sql`${t.lvrRequestedDays} > 0`),
    check(
      "chk_lvr_half_day_single_date",
      sql`NOT ${t.lvrIsHalfDay} OR ${t.lvrStartDate} = ${t.lvrEndDate}`
    ),
    check(
      "chk_lvr_half_day_slot",
      sql`(NOT ${t.lvrIsHalfDay} AND ${t.lvrHalfDaySlot} IS NULL) OR (${t.lvrIsHalfDay} AND ${t.lvrHalfDaySlot} IN ('FIRST_HALF', 'SECOND_HALF'))`
    ),
    tenantIsolationPolicy("leave_requests", t.lvrOrgId),
  ]
).enableRLS();

export const leaveLedgerEntries = pgTable(
  "leave_ledger_entries",
  {
    lvlId: uuid("lvl_id").defaultRandom().primaryKey(),
    lvlOrgId: uuid("lvl_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "restrict" }),
    lvlLvbId: uuid("lvl_lvb_id")
      .notNull()
      .references(() => leaveBalances.lvbId, { onDelete: "restrict" }),
    lvlLvrId: uuid("lvl_lvr_id").references(() => leaveRequests.lvrId, {
      onDelete: "restrict",
    }),
    lvlEntryType: leaveLedgerTypeEnum("lvl_entry_type").notNull(),
    lvlDeltaDays: numeric("lvl_delta_days", {
      precision: 6,
      scale: 2,
    }).notNull(),
    lvlActorUsrId: uuid("lvl_actor_usr_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Strictly operational codes/labels only — never store PII or medical text. */
    lvlNotes: text("lvl_notes").notNull().default(""),
    lvlCreatedAt: utcTimestamp("lvl_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("idx_lvl_org_lvb_created").on(
      t.lvlOrgId,
      t.lvlLvbId,
      t.lvlCreatedAt
    ),
    tenantIsolationPolicy("leave_ledger_entries", t.lvlOrgId),
  ]
).enableRLS();
