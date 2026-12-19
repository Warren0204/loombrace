import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  jurisdictionEnum,
  payrollAdjustmentKindEnum,
  payrollPayFrequencyEnum,
  payrollPeriodStatusEnum,
  payrollStatutoryHalfEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";
import { employees, orgUnits } from "./03-identity-org";
import { employeeDocuments } from "./04-vault-esign";

// =============================================================================
// 4 Tenant-Scoped PH Statutory Payroll & Frozen Payslip Tables (RLS Enabled)
// Prefixes: `cmp_`, `prp_`, `pri_`, `pra_`
// Exact integer centavos via `bigint("...", { mode: "number" })`.
// =============================================================================

export const employeeCompensation = pgTable(
  "employee_compensation",
  {
    cmpId: uuid("cmp_id").defaultRandom().primaryKey(),
    cmpOrgId: uuid("cmp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    cmpEmpId: uuid("cmp_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    cmpCurrency: varchar("cmp_currency", { length: 8 })
      .notNull()
      .default("PHP"),
    cmpPayFrequency: payrollPayFrequencyEnum("cmp_pay_frequency")
      .notNull()
      .default("SEMI_MONTHLY"),
    cmpMonthlyBasicCentavos: bigint("cmp_monthly_basic_centavos", {
      mode: "number",
    }).notNull(),
    cmpDeMinimisMonthlyCentavos: bigint("cmp_de_minimis_monthly_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    cmpTaxableAllowanceMonthlyCentavos: bigint(
      "cmp_taxable_allowance_monthly_centavos",
      { mode: "number" }
    )
      .notNull()
      .default(0),
    cmpWorkDaysPerYear: integer("cmp_work_days_per_year").notNull().default(261),
    cmpIsMwe: boolean("cmp_is_mwe").notNull().default(false),
    cmpSssExempt: boolean("cmp_sss_exempt").notNull().default(false),
    cmpPhilhealthExempt: boolean("cmp_philhealth_exempt")
      .notNull()
      .default(false),
    cmpPagibigExempt: boolean("cmp_pagibig_exempt").notNull().default(false),
    cmpBankName: varchar("cmp_bank_name", { length: 80 }),
    cmpBankAccountMasked: varchar("cmp_bank_account_masked", { length: 32 }),
    /** Strictly restricted to AAL2 global bank CSV export; omitted from list/state DTOs. */
    cmpBankAccountNumber: varchar("cmp_bank_account_number", { length: 64 }),
    cmpEffectiveFrom: date("cmp_effective_from").notNull(),
    cmpEffectiveTo: date("cmp_effective_to"),
    cmpIsCurrent: boolean("cmp_is_current").notNull().default(true),
    cmpCreatedByUsrId: uuid("cmp_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    cmpCreatedAt: utcTimestamp("cmp_created_at").notNull().defaultNow(),
    cmpUpdatedAt: utcTimestamp("cmp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_cmp_org_emp_current")
      .on(t.cmpOrgId, t.cmpEmpId)
      .where(sql`${t.cmpIsCurrent} = true`),
    index("ix_cmp_org_emp").on(t.cmpOrgId, t.cmpEmpId),
    check(
      "chk_cmp_non_negative_amounts",
      sql`${t.cmpMonthlyBasicCentavos} >= 0 AND ${t.cmpDeMinimisMonthlyCentavos} >= 0 AND ${t.cmpTaxableAllowanceMonthlyCentavos} >= 0 AND ${t.cmpWorkDaysPerYear} IN (261, 313)`
    ),
    tenantIsolationPolicy("employee_compensation", t.cmpOrgId),
  ]
).enableRLS();

export const payrollPeriods = pgTable(
  "payroll_periods",
  {
    prpId: uuid("prp_id").defaultRandom().primaryKey(),
    prpOrgId: uuid("prp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    prpCode: varchar("prp_code", { length: 32 }).notNull(),
    prpLabel: varchar("prp_label", { length: 120 }).notNull(),
    prpJurisdiction: jurisdictionEnum("prp_jurisdiction")
      .notNull()
      .default("PH"),
    prpPayFrequency: payrollPayFrequencyEnum("prp_pay_frequency")
      .notNull()
      .default("SEMI_MONTHLY"),
    prpStatutoryHalf: payrollStatutoryHalfEnum("prp_statutory_half")
      .notNull()
      .default("FIRST_HALF"),
    prpCutoffStartDate: date("prp_cutoff_start_date").notNull(),
    prpCutoffEndDate: date("prp_cutoff_end_date").notNull(),
    prpPayDate: date("prp_pay_date").notNull(),
    prpStatus: payrollPeriodStatusEnum("prp_status")
      .notNull()
      .default("DRAFT"),
    prpEmployeeCount: integer("prp_employee_count").notNull().default(0),
    prpTotalGrossCentavos: bigint("prp_total_gross_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    prpTotalDeductionsCentavos: bigint("prp_total_deductions_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    prpTotalNetCentavos: bigint("prp_total_net_centavos", { mode: "number" })
      .notNull()
      .default(0),
    prpComputedAt: utcTimestamp("prp_computed_at"),
    prpApprovedByUsrId: uuid("prp_approved_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    prpApprovedAt: utcTimestamp("prp_approved_at"),
    prpFinalizedByUsrId: uuid("prp_finalized_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    prpFinalizedAt: utcTimestamp("prp_finalized_at"),
    prpCreatedByUsrId: uuid("prp_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    prpCreatedAt: utcTimestamp("prp_created_at").notNull().defaultNow(),
    prpUpdatedAt: utcTimestamp("prp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_prp_org_code").on(t.prpOrgId, t.prpCode),
    index("ix_prp_org_status_dates").on(
      t.prpOrgId,
      t.prpStatus,
      t.prpCutoffStartDate
    ),
    check(
      "chk_prp_dates",
      sql`${t.prpCutoffEndDate} >= ${t.prpCutoffStartDate} AND ${t.prpPayDate} >= ${t.prpCutoffEndDate}`
    ),
    check(
      "chk_prp_non_negative_totals",
      sql`${t.prpEmployeeCount} >= 0 AND ${t.prpTotalGrossCentavos} >= 0 AND ${t.prpTotalDeductionsCentavos} >= 0 AND ${t.prpTotalNetCentavos} >= 0`
    ),
    tenantIsolationPolicy("payroll_periods", t.prpOrgId),
  ]
).enableRLS();

export const payrollItems = pgTable(
  "payroll_items",
  {
    priId: uuid("pri_id").defaultRandom().primaryKey(),
    priOrgId: uuid("pri_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "restrict" }),
    priPrpId: uuid("pri_prp_id")
      .notNull()
      .references(() => payrollPeriods.prpId, { onDelete: "restrict" }),
    priEmpId: uuid("pri_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "restrict" }),
    priOuId: uuid("pri_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    priCmpId: uuid("pri_cmp_id")
      .notNull()
      .references(() => employeeCompensation.cmpId, { onDelete: "restrict" }),
    priCurrency: varchar("pri_currency", { length: 8 })
      .notNull()
      .default("PHP"),
    priMonthlyBasicSnapshotCentavos: bigint(
      "pri_monthly_basic_snapshot_centavos",
      { mode: "number" }
    ).notNull(),
    priPeriodBasicCentavos: bigint("pri_period_basic_centavos", {
      mode: "number",
    }).notNull(),
    priPaidLeaveDaysX100: integer("pri_paid_leave_days_x100")
      .notNull()
      .default(0),
    priUnpaidLwopDaysX100: integer("pri_unpaid_lwop_days_x100")
      .notNull()
      .default(0),
    priLwopDeductionCentavos: bigint("pri_lwop_deduction_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priLateMins: integer("pri_late_mins").notNull().default(0),
    priLateDeductionCentavos: bigint("pri_late_deduction_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priNsdMins: integer("pri_nsd_mins").notNull().default(0),
    priNsdPayCentavos: bigint("pri_nsd_pay_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priDeMinimisCentavos: bigint("pri_de_minimis_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priTaxableAllowanceCentavos: bigint("pri_taxable_allowance_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priAdjustmentsTaxableCentavos: bigint("pri_adjustments_taxable_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priAdjustmentsNontaxableCentavos: bigint(
      "pri_adjustments_nontaxable_centavos",
      { mode: "number" }
    )
      .notNull()
      .default(0),
    priAdjustmentsDeductionCentavos: bigint(
      "pri_adjustments_deduction_centavos",
      { mode: "number" }
    )
      .notNull()
      .default(0),
    priGrossPayCentavos: bigint("pri_gross_pay_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priSssEeCentavos: bigint("pri_sss_ee_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priSssErCentavos: bigint("pri_sss_er_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priSssWispEeCentavos: bigint("pri_sss_wisp_ee_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priSssWispErCentavos: bigint("pri_sss_wisp_er_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priSssEcErCentavos: bigint("pri_sss_ec_er_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priPhilhealthEeCentavos: bigint("pri_philhealth_ee_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priPhilhealthErCentavos: bigint("pri_philhealth_er_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priPagibigEeCentavos: bigint("pri_pagibig_ee_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priPagibigErCentavos: bigint("pri_pagibig_er_centavos", { mode: "number" })
      .notNull()
      .default(0),
    priTaxableIncomeCentavos: bigint("pri_taxable_income_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priWithholdingTaxCentavos: bigint("pri_withholding_tax_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priThirteenthMonthAccrualCentavos: bigint(
      "pri_thirteenth_month_accrual_centavos",
      { mode: "number" }
    )
      .notNull()
      .default(0),
    priTotalDeductionsCentavos: bigint("pri_total_deductions_centavos", {
      mode: "number",
    })
      .notNull()
      .default(0),
    priNetPayCentavos: bigint("pri_net_pay_centavos", { mode: "number" })
      .notNull()
      .default(0),
    /** ON DELETE RESTRICT prevents implicit UPDATE collision against finalized immutability trigger. */
    priPayslipDocId: uuid("pri_payslip_doc_id").references(
      () => employeeDocuments.docId,
      { onDelete: "restrict" }
    ),
    priPayslipSha256: varchar("pri_payslip_sha256", { length: 64 }),
    priIsFinalized: boolean("pri_is_finalized").notNull().default(false),
    priCreatedAt: utcTimestamp("pri_created_at").notNull().defaultNow(),
    priUpdatedAt: utcTimestamp("pri_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_pri_org_prp_emp").on(t.priOrgId, t.priPrpId, t.priEmpId),
    index("ix_pri_org_emp_finalized").on(
      t.priOrgId,
      t.priEmpId,
      t.priIsFinalized
    ),
    check(
      "chk_pri_non_negative_statutory",
      sql`${t.priMonthlyBasicSnapshotCentavos} >= 0 AND ${t.priPeriodBasicCentavos} >= 0 AND ${t.priPaidLeaveDaysX100} >= 0 AND ${t.priUnpaidLwopDaysX100} >= 0 AND ${t.priLwopDeductionCentavos} >= 0 AND ${t.priLateMins} >= 0 AND ${t.priLateDeductionCentavos} >= 0 AND ${t.priNsdMins} >= 0 AND ${t.priNsdPayCentavos} >= 0 AND ${t.priDeMinimisCentavos} >= 0 AND ${t.priTaxableAllowanceCentavos} >= 0 AND ${t.priAdjustmentsTaxableCentavos} >= 0 AND ${t.priAdjustmentsNontaxableCentavos} >= 0 AND ${t.priAdjustmentsDeductionCentavos} >= 0 AND ${t.priGrossPayCentavos} >= 0 AND ${t.priSssEeCentavos} >= 0 AND ${t.priSssErCentavos} >= 0 AND ${t.priSssWispEeCentavos} >= 0 AND ${t.priSssWispErCentavos} >= 0 AND ${t.priSssEcErCentavos} >= 0 AND ${t.priPhilhealthEeCentavos} >= 0 AND ${t.priPhilhealthErCentavos} >= 0 AND ${t.priPagibigEeCentavos} >= 0 AND ${t.priPagibigErCentavos} >= 0 AND ${t.priTaxableIncomeCentavos} >= 0 AND ${t.priWithholdingTaxCentavos} >= 0 AND ${t.priThirteenthMonthAccrualCentavos} >= 0 AND ${t.priTotalDeductionsCentavos} >= 0 AND ${t.priNetPayCentavos} >= 0`
    ),
    tenantIsolationPolicy("payroll_items", t.priOrgId),
  ]
).enableRLS();

export const payrollAdjustments = pgTable(
  "payroll_adjustments",
  {
    praId: uuid("pra_id").defaultRandom().primaryKey(),
    praOrgId: uuid("pra_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    praPrpId: uuid("pra_prp_id")
      .notNull()
      .references(() => payrollPeriods.prpId, { onDelete: "restrict" }),
    praEmpId: uuid("pra_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    praKind: payrollAdjustmentKindEnum("pra_kind").notNull(),
    praLabel: varchar("pra_label", { length: 120 }).notNull(),
    praAmountCentavos: bigint("pra_amount_centavos", {
      mode: "number",
    }).notNull(),
    praSourceRef: varchar("pra_source_ref", { length: 120 }),
    praCreatedByUsrId: uuid("pra_created_by_usr_id").references(
      () => users.id,
      { onDelete: "set null" }
    ),
    praCreatedAt: utcTimestamp("pra_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_pra_org_prp_emp").on(t.praOrgId, t.praPrpId, t.praEmpId),
    check("chk_pra_positive_amount", sql`${t.praAmountCentavos} > 0`),
    tenantIsolationPolicy("payroll_adjustments", t.praOrgId),
  ]
).enableRLS();
