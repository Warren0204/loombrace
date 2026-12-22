import { sql } from "drizzle-orm";
import {
  bigint,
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
  assetCategoryEnum,
  assetStatusEnum,
  clearanceDepartmentEnum,
  clearanceItemStatusEnum,
  offboardingCaseStatusEnum,
  offboardingReasonEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import { employees, orgUnits } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";
import { payrollPeriods } from "./08-payroll";

// =============================================================================
// 3 Tenant-Scoped Offboarding, IT Asset Custody & Exit Clearance Tables
// Prefixes: `ast_`, `ofb_`, `clr_` (Native FORCE ROW LEVEL SECURITY)
// Exact integer centavos via `bigint("...", { mode: "number" })`.
// =============================================================================

export const itAssets = pgTable(
  "it_assets",
  {
    astId: uuid("ast_id").defaultRandom().primaryKey(),
    astOrgId: uuid("ast_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    astAssetTag: varchar("ast_asset_tag", { length: 64 }).notNull(),
    astCategory: assetCategoryEnum("ast_category").notNull(),
    astModelName: varchar("ast_model_name", { length: 160 }).notNull(),
    astSerialNumber: varchar("ast_serial_number", { length: 120 }),
    astStatus: assetStatusEnum("ast_status").notNull().default("AVAILABLE"),
    astAssignedEmpId: uuid("ast_assigned_emp_id").references(
      () => employees.empId,
      { onDelete: "restrict" }
    ),
    astAssignedOuId: uuid("ast_assigned_ou_id").references(
      () => orgUnits.ouId,
      { onDelete: "restrict" }
    ),
    astAssignedAt: utcTimestamp("ast_assigned_at"),
    astReturnedAt: utcTimestamp("ast_returned_at"),
    astReturnCondition: varchar("ast_return_condition", { length: 256 }),
    astReplacementValueCentavos: bigint("ast_replacement_value_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    astNotes: text("ast_notes").notNull().default(""),
    astCreatedByUsrId: uuid("ast_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    astCreatedAt: utcTimestamp("ast_created_at").notNull().defaultNow(),
    astUpdatedAt: utcTimestamp("ast_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ast_org_tag").on(t.astOrgId, t.astAssetTag),
    index("idx_ast_org_emp").on(t.astOrgId, t.astAssignedEmpId),
    index("idx_ast_org_status").on(t.astOrgId, t.astStatus),
    check(
      "chk_ast_value_non_negative",
      sql`${t.astReplacementValueCentavos} >= 0`
    ),
    check(
      "chk_ast_assigned_consistency",
      sql`(${t.astStatus} IN ('ASSIGNED', 'RETURN_PENDING') AND ${t.astAssignedEmpId} IS NOT NULL) OR (${t.astStatus} IN ('AVAILABLE', 'RETURNED', 'RETIRED') AND ${t.astAssignedEmpId} IS NULL) OR ${t.astStatus} = 'LOST_OR_DAMAGED'`
    ),
    tenantIsolationPolicy("it_assets", t.astOrgId),
  ]
).enableRLS();

export const offboardingCases = pgTable(
  "offboarding_cases",
  {
    ofbId: uuid("ofb_id").defaultRandom().primaryKey(),
    ofbOrgId: uuid("ofb_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    ofbEmpId: uuid("ofb_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "restrict" }),
    ofbOuId: uuid("ofb_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    ofbManagerEmpId: uuid("ofb_manager_emp_id").references(
      () => employees.empId,
      { onDelete: "set null" }
    ),
    ofbSuccessorEmpId: uuid("ofb_successor_emp_id").references(
      () => employees.empId,
      { onDelete: "set null" }
    ),
    ofbReason: offboardingReasonEnum("ofb_reason").notNull(),
    ofbNoticeDate: date("ofb_notice_date").notNull(),
    ofbLastWorkingDate: date("ofb_last_working_date").notNull(),
    ofbFinalPayDueDate: date("ofb_final_pay_due_date").notNull(),
    ofbStatus: offboardingCaseStatusEnum("ofb_status")
      .notNull()
      .default("INITIATED"),
    ofbKillSwitchExecutedAt: utcTimestamp("ofb_kill_switch_executed_at"),
    ofbKillSwitchByUsrId: uuid("ofb_kill_switch_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ofbFinalPayClearedAt: utcTimestamp("ofb_final_pay_cleared_at"),
    ofbFinalPayClearedByUsrId: uuid("ofb_final_pay_cleared_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ofbFinalPayPrpId: uuid("ofb_final_pay_prp_id").references(
      () => payrollPeriods.prpId,
      { onDelete: "set null" }
    ),
    ofbUnreturnedAssetDeductionCentavos: bigint(
      "ofb_unreturned_asset_deduction_centavos",
      { mode: "number" }
    )
      .notNull()
      .default(0),
    /** ON DELETE RESTRICT protects archived DOLE COE PDFs against completed case immutability. */
    ofbCoeDocId: uuid("ofb_coe_doc_id").references(
      () => employeeDocuments.docId,
      { onDelete: "restrict" }
    ),
    ofbCoePdfSha256: varchar("ofb_coe_pdf_sha256", { length: 64 }),
    ofbCoeIssuedAt: utcTimestamp("ofb_coe_issued_at"),
    ofbExitNotes: text("ofb_exit_notes"),
    ofbCreatedByUsrId: uuid("ofb_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    ofbCompletedAt: utcTimestamp("ofb_completed_at"),
    ofbCreatedAt: utcTimestamp("ofb_created_at").notNull().defaultNow(),
    ofbUpdatedAt: utcTimestamp("ofb_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_ofb_org_emp_active")
      .on(t.ofbOrgId, t.ofbEmpId)
      .where(sql`${t.ofbStatus} <> 'CANCELLED'`),
    index("idx_ofb_org_status").on(t.ofbOrgId, t.ofbStatus),
    check(
      "chk_ofb_dates",
      sql`${t.ofbLastWorkingDate} >= ${t.ofbNoticeDate} AND ${t.ofbFinalPayDueDate} >= ${t.ofbLastWorkingDate}`
    ),
    check(
      "chk_ofb_deduction_non_negative",
      sql`${t.ofbUnreturnedAssetDeductionCentavos} >= 0`
    ),
    check(
      "chk_ofb_coe_consistency",
      sql`${t.ofbCoeDocId} IS NULL OR (${t.ofbCoePdfSha256} IS NOT NULL AND ${t.ofbCoeIssuedAt} IS NOT NULL)`
    ),
    check(
      "chk_ofb_completed_requires_kill_switch_and_clearance",
      sql`${t.ofbStatus} <> 'COMPLETED' OR (${t.ofbKillSwitchExecutedAt} IS NOT NULL AND ${t.ofbFinalPayClearedAt} IS NOT NULL AND ${t.ofbCompletedAt} IS NOT NULL)`
    ),
    tenantIsolationPolicy("offboarding_cases", t.ofbOrgId),
  ]
).enableRLS();

export const offboardingClearances = pgTable(
  "offboarding_clearances",
  {
    clrId: uuid("clr_id").defaultRandom().primaryKey(),
    clrOrgId: uuid("clr_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    clrOfbId: uuid("clr_ofb_id")
      .notNull()
      .references(() => offboardingCases.ofbId, { onDelete: "restrict" }),
    clrEmpId: uuid("clr_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "restrict" }),
    clrOuId: uuid("clr_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    clrDepartment: clearanceDepartmentEnum("clr_department").notNull(),
    clrStatus: clearanceItemStatusEnum("clr_status")
      .notNull()
      .default("PENDING"),
    clrSignoffNotes: text("clr_signoff_notes").notNull().default(""),
    clrSignedOffByUsrId: uuid("clr_signed_off_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    clrSignedOffAt: utcTimestamp("clr_signed_off_at"),
    clrCreatedAt: utcTimestamp("clr_created_at").notNull().defaultNow(),
    clrUpdatedAt: utcTimestamp("clr_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_clr_org_ofb_dept").on(
      t.clrOrgId,
      t.clrOfbId,
      t.clrDepartment
    ),
    index("idx_clr_org_ofb").on(t.clrOrgId, t.clrOfbId),
    tenantIsolationPolicy("offboarding_clearances", t.clrOrgId),
  ]
).enableRLS();
