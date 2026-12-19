import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, ne, notInArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { LoombraceTx } from "@/db";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { attendanceLogs, shiftSchedules } from "@/db/schema/05-attendance";
import { leavePolicies, leaveRequests } from "@/db/schema/07-leave";
import {
  employeeCompensation,
  payrollAdjustments,
  payrollItems,
  payrollPeriods,
} from "@/db/schema/08-payroll";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  AuthzError,
  requireAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  buildCanonicalVaultObjectKey,
  computeSha256Hex,
  getStorageProvider,
  sanitizeRfc6266Filename,
} from "@/lib/providers/storage";
import {
  enumerateIsoDatesInRange,
  usesCalendarDayCounting,
} from "@/lib/workspace/leave-engine";
import {
  ANNUAL_THIRTEENTH_EXEMPT_CAP_CENTAVOS,
  buildBankAdviceCsv,
  buildBir1601CCsv,
  buildPagIbigMcrfCsv,
  buildPayrollRegisterCsv,
  buildPhilHealthRf1Csv,
  buildSssR3Csv,
  computePayrollItem,
  maskBankAccountNumber,
  type PayrollAdjustmentKind,
  type PayrollExportRow,
  type PayrollExportType,
  type PayrollJurisdiction,
  type PayrollPayFrequency,
  type PayrollPeriodStatus,
  type PayrollStatutoryHalf,
} from "@/lib/workspace/payroll-engine";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import { buildFrozenPayslipPdf } from "@/modules/payroll/payslip-pdf";
import type {
  createPayrollAdjustmentSchema,
  createPayrollPeriodSchema,
  finalizePayrollPeriodSchema,
  upsertCompensationSchema,
} from "@/modules/payroll/schemas";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export interface PayrollEmployeeSummaryDto {
  readonly empId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly empOuPath: string;
  readonly empMemId: string | null;
  readonly empIsAttendanceTracked: boolean;
  readonly isSelf: boolean;
}

export interface EmployeeCompensationDto {
  readonly cmpId: string;
  readonly cmpEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly cmpCurrency: string;
  readonly cmpPayFrequency: PayrollPayFrequency;
  readonly cmpMonthlyBasicCentavos: number;
  readonly cmpDeMinimisMonthlyCentavos: number;
  readonly cmpTaxableAllowanceMonthlyCentavos: number;
  readonly cmpWorkDaysPerYear: 261 | 313;
  readonly cmpIsMwe: boolean;
  readonly cmpSssExempt: boolean;
  readonly cmpPhilhealthExempt: boolean;
  readonly cmpPagibigExempt: boolean;
  readonly cmpBankName: string | null;
  readonly cmpBankAccountMasked: string | null;
  readonly cmpEffectiveFrom: string;
  readonly ytdThirteenthMonthAccrualCentavos: number;
  readonly isSelf: boolean;
}

export interface PayrollPeriodDto {
  readonly prpId: string;
  readonly prpCode: string;
  readonly prpLabel: string;
  readonly prpJurisdiction: PayrollJurisdiction;
  readonly prpPayFrequency: PayrollPayFrequency;
  readonly prpStatutoryHalf: PayrollStatutoryHalf;
  readonly prpCutoffStartDate: string;
  readonly prpCutoffEndDate: string;
  readonly prpPayDate: string;
  readonly prpStatus: PayrollPeriodStatus;
  readonly prpEmployeeCount: number;
  readonly prpTotalGrossCentavos: number;
  readonly prpTotalDeductionsCentavos: number;
  readonly prpTotalNetCentavos: number;
  readonly prpComputedAt: string | null;
  readonly prpApprovedAt: string | null;
  readonly prpFinalizedAt: string | null;
}

export interface PayrollItemDto {
  readonly priId: string;
  readonly priPrpId: string;
  readonly priEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly priOuId: string;
  readonly empOuName: string;
  readonly priCurrency: string;
  readonly priMonthlyBasicSnapshotCentavos: number;
  readonly priPeriodBasicCentavos: number;
  readonly priPaidLeaveDaysX100: number;
  readonly priUnpaidLwopDaysX100: number;
  readonly priLwopDeductionCentavos: number;
  readonly priLateMins: number;
  readonly priLateDeductionCentavos: number;
  readonly priNsdMins: number;
  readonly priNsdPayCentavos: number;
  readonly priDeMinimisCentavos: number;
  readonly priTaxableAllowanceCentavos: number;
  readonly priAdjustmentsTaxableCentavos: number;
  readonly priAdjustmentsNontaxableCentavos: number;
  readonly priAdjustmentsDeductionCentavos: number;
  readonly priGrossPayCentavos: number;
  readonly priSssEeCentavos: number;
  readonly priSssErCentavos: number;
  readonly priSssWispEeCentavos: number;
  readonly priSssWispErCentavos: number;
  readonly priSssEcErCentavos: number;
  readonly priPhilhealthEeCentavos: number;
  readonly priPhilhealthErCentavos: number;
  readonly priPagibigEeCentavos: number;
  readonly priPagibigErCentavos: number;
  readonly priTaxableIncomeCentavos: number;
  readonly priWithholdingTaxCentavos: number;
  readonly priThirteenthMonthAccrualCentavos: number;
  readonly priTotalDeductionsCentavos: number;
  readonly priNetPayCentavos: number;
  readonly priPayslipDocId: string | null;
  readonly priPayslipSha256: string | null;
  readonly priIsFinalized: boolean;
  readonly hasDeductionCapWarning: boolean;
}

export interface PayrollAdjustmentDto {
  readonly praId: string;
  readonly praPrpId: string;
  readonly praEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly praKind: PayrollAdjustmentKind;
  readonly praLabel: string;
  readonly praAmountCentavos: number;
  readonly praSourceRef: string | null;
  readonly praCreatedAt: string;
  readonly isSelf: boolean;
}

export interface PayrollWorkspaceStateDto {
  readonly year: number;
  readonly actor: {
    readonly empId: string | null;
    readonly memId: string;
    readonly roleCode: string;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
    readonly canManagePeriods: boolean;
    readonly canExportRemittances: boolean;
    readonly primaryOuPath: string;
    readonly primaryOuName: string;
  };
  readonly periods: readonly PayrollPeriodDto[];
  readonly selectedPeriodId: string | null;
  readonly items: readonly PayrollItemDto[];
  readonly adjustments: readonly PayrollAdjustmentDto[];
  readonly compensation: readonly EmployeeCompensationDto[];
  readonly employees: readonly PayrollEmployeeSummaryDto[];
  readonly scopedTotals: {
    readonly employeeCount: number;
    readonly totalGrossCentavos: number;
    readonly totalDeductionsCentavos: number;
    readonly totalNetCentavos: number;
  };
}

export interface SelfPayslipDto {
  readonly priId: string;
  readonly prpId: string;
  readonly prpCode: string;
  readonly prpLabel: string;
  readonly prpPayFrequency: PayrollPayFrequency;
  readonly prpStatutoryHalf: PayrollStatutoryHalf;
  readonly prpCutoffStartDate: string;
  readonly prpCutoffEndDate: string;
  readonly prpPayDate: string;
  readonly priCurrency: string;
  readonly priGrossPayCentavos: number;
  readonly priTotalDeductionsCentavos: number;
  readonly priNetPayCentavos: number;
  readonly priSssEeCentavos: number;
  readonly priSssWispEeCentavos: number;
  readonly priPhilhealthEeCentavos: number;
  readonly priPagibigEeCentavos: number;
  readonly priWithholdingTaxCentavos: number;
  readonly priThirteenthMonthAccrualCentavos: number;
  readonly priPayslipDocId: string | null;
  readonly priPayslipSha256: string | null;
  readonly hasPdf: boolean;
}

export interface MyPayslipsResponseDto {
  readonly ok: true;
  readonly year: number;
  readonly ytdThirteenthMonthAccrualCentavos: number;
  readonly payslips: readonly SelfPayslipDto[];
}

function assertPayrollTenantContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant payroll records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts have zero access to payroll and payslip records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for payroll operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function isHrPayrollRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "ORG_OWNER" ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
    ctx.capabilities.has("payroll.compensation.manage")
  );
}

function assertHrPayrollAdmin(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const tenant = assertPayrollTenantContext(ctx);
  if (!isHrPayrollRole(ctx)) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} lacks HR payroll administration authority.`
    );
  }
  requireAal2(ctx, { forceForAll: true });
  return tenant;
}

function assertGlobalPayrollAdmin(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const tenant = assertHrPayrollAdmin(ctx);
  if (!ctx.isGlobalScope) {
    throw new ModuleError(
      403,
      "403_GLOBAL_PAYROLL_ADMIN_REQUIRED",
      "403 Forbidden (403_GLOBAL_PAYROLL_ADMIN_REQUIRED): Only Global People Admins or Organization Owners can execute org-wide payroll period operations and remittance exports."
    );
  }
  return tenant;
}

function assertPayrollSelfApprovalGuard(
  ctx: VerifiedSessionContext,
  targetEmp: { readonly empId: string; readonly empMemId: string | null }
): void {
  if (ctx.employee?.empId && ctx.employee.empId === targetEmp.empId) {
    throw new AuthzError(
      403,
      "403_SELF_APPROVAL_BLOCKED",
      "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks editing your own compensation or adding adjustments for yourself."
    );
  }
  if (targetEmp.empMemId) {
    assertNotSelfApproval(ctx, targetEmp.empMemId);
  }
}

async function assertPayrollEntitlementAccess(
  tx: LoombraceTx,
  orgId: string,
  mode: "READ" | "WRITE",
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<void> {
  const [entRow] = await tx
    .select({ entOverridesJson: organizationEntitlements.entOverridesJson })
    .from(organizationEntitlements)
    .where(eq(organizationEntitlements.entOrgId, orgId))
    .limit(1);

  const overrides = (entRow?.entOverridesJson ?? {}) as Record<string, unknown>;
  if (overrides.payroll_enabled === false) {
    throw new ModuleError(
      403,
      "403_FEATURE_DISABLED_BY_ENTITLEMENT",
      "Payroll module is disabled by this organization's active entitlement overrides."
    );
  }

  if (mode === "WRITE") {
    await assertTenantEntitlementWritable(tx, orgId, options);
  }
}

function isWithinOuScopeBoolean(
  ctx: VerifiedSessionContext,
  ouPath: string | null | undefined
): boolean {
  if (ctx.isGlobalScope) return true;
  if (!ouPath) return false;
  try {
    assertOuScope(ctx, ouPath);
    return true;
  } catch {
    return false;
  }
}

function mapPeriodToDto(row: typeof payrollPeriods.$inferSelect): PayrollPeriodDto {
  return {
    prpId: row.prpId,
    prpCode: row.prpCode,
    prpLabel: row.prpLabel,
    prpJurisdiction: row.prpJurisdiction,
    prpPayFrequency: row.prpPayFrequency,
    prpStatutoryHalf: row.prpStatutoryHalf,
    prpCutoffStartDate: row.prpCutoffStartDate,
    prpCutoffEndDate: row.prpCutoffEndDate,
    prpPayDate: row.prpPayDate,
    prpStatus: row.prpStatus,
    prpEmployeeCount: row.prpEmployeeCount,
    prpTotalGrossCentavos: Number(row.prpTotalGrossCentavos),
    prpTotalDeductionsCentavos: Number(row.prpTotalDeductionsCentavos),
    prpTotalNetCentavos: Number(row.prpTotalNetCentavos),
    prpComputedAt: row.prpComputedAt ? row.prpComputedAt.toISOString() : null,
    prpApprovedAt: row.prpApprovedAt ? row.prpApprovedAt.toISOString() : null,
    prpFinalizedAt: row.prpFinalizedAt ? row.prpFinalizedAt.toISOString() : null,
  };
}

function parseOptionalCleanBankField(
  raw: string | null | undefined
): string | null {
  if (raw === undefined || raw === null) return null;
  const cleaned = raw.trim();
  return cleaned.length > 0 ? cleaned : null;
}

function safeFileSegment(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 48) || "item";
}

function derivePayYear(payDateIso: string): number {
  const parsed = Number.parseInt(payDateIso.slice(0, 4), 10);
  return Number.isFinite(parsed) && parsed >= 2000 ? parsed : new Date().getUTCFullYear();
}

async function loadPriorYtdThirteenthExemptMap(
  tx: LoombraceTx,
  orgId: string,
  payYear: number,
  excludePeriodId?: string
): Promise<Map<string, number>> {
  const yearStart = `${payYear}-01-01`;
  const yearEnd = `${payYear}-12-31`;

  const conditions = [
    eq(payrollPeriods.prpOrgId, orgId),
    eq(payrollPeriods.prpStatus, "FINALIZED"),
    gte(payrollPeriods.prpPayDate, yearStart),
    lte(payrollPeriods.prpPayDate, yearEnd),
  ];
  if (excludePeriodId) {
    conditions.push(ne(payrollPeriods.prpId, excludePeriodId));
  }

  const rows = await tx
    .select({
      empId: payrollAdjustments.praEmpId,
      amount: payrollAdjustments.praAmountCentavos,
    })
    .from(payrollAdjustments)
    .innerJoin(
      payrollPeriods,
      eq(payrollAdjustments.praPrpId, payrollPeriods.prpId)
    )
    .where(
      and(
        ...conditions,
        eq(payrollAdjustments.praKind, "THIRTEENTH_MONTH_PAYOUT")
      )
    );

  const map = new Map<string, number>();
  for (const row of rows) {
    const prev = map.get(row.empId) ?? 0;
    map.set(
      row.empId,
      Math.min(ANNUAL_THIRTEENTH_EXEMPT_CAP_CENTAVOS, prev + Number(row.amount))
    );
  }
  return map;
}

async function loadYtdThirteenthAccrualMap(
  tx: LoombraceTx,
  orgId: string,
  payYear: number,
  empIdFilter?: string
): Promise<Map<string, number>> {
  const yearStart = `${payYear}-01-01`;
  const yearEnd = `${payYear}-12-31`;
  const conditions = [
    eq(payrollItems.priOrgId, orgId),
    eq(payrollItems.priIsFinalized, true),
    gte(payrollPeriods.prpPayDate, yearStart),
    lte(payrollPeriods.prpPayDate, yearEnd),
  ];
  if (empIdFilter) {
    conditions.push(eq(payrollItems.priEmpId, empIdFilter));
  }

  const rows = await tx
    .select({
      empId: payrollItems.priEmpId,
      accrual: payrollItems.priThirteenthMonthAccrualCentavos,
    })
    .from(payrollItems)
    .innerJoin(payrollPeriods, eq(payrollItems.priPrpId, payrollPeriods.prpId))
    .where(and(...conditions));

  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.empId, (map.get(row.empId) ?? 0) + Number(row.accrual));
  }
  return map;
}

function readStatutoryIdField(
  json: Record<string, string> | null | undefined,
  keys: readonly string[]
): string {
  if (!json) return "";
  for (const key of keys) {
    const val = json[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}

/**
 * `GET /api/workspace/payroll/state`: Role/OU-scoped payroll overview.
 * Strictly strips raw `cmp_bank_account_number` (exposes `cmp_bank_account_masked` only).
 */
export async function getPayrollWorkspaceState(
  ctx: VerifiedSessionContext,
  selectedPeriodId?: string
): Promise<PayrollWorkspaceStateDto> {
  const { orgId, memId } = assertHrPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "READ");

    const [periodRows, unitRows, empRows, compRows] = await Promise.all([
      tx
        .select()
        .from(payrollPeriods)
        .where(eq(payrollPeriods.prpOrgId, orgId))
        .orderBy(desc(payrollPeriods.prpPayDate), desc(payrollPeriods.prpCreatedAt)),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empOuId: employees.empOuId,
          empMemId: employees.empMemId,
          empLifecycleStatus: employees.empLifecycleStatus,
          empIsAttendanceTracked: employees.empIsAttendanceTracked,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empLifecycleStatus, "ACTIVE")
          )
        )
        .orderBy(asc(employees.empCode)),
      // Explicitly omit `cmpBankAccountNumber` from projection!
      tx
        .select({
          cmpId: employeeCompensation.cmpId,
          cmpEmpId: employeeCompensation.cmpEmpId,
          cmpCurrency: employeeCompensation.cmpCurrency,
          cmpPayFrequency: employeeCompensation.cmpPayFrequency,
          cmpMonthlyBasicCentavos: employeeCompensation.cmpMonthlyBasicCentavos,
          cmpDeMinimisMonthlyCentavos:
            employeeCompensation.cmpDeMinimisMonthlyCentavos,
          cmpTaxableAllowanceMonthlyCentavos:
            employeeCompensation.cmpTaxableAllowanceMonthlyCentavos,
          cmpWorkDaysPerYear: employeeCompensation.cmpWorkDaysPerYear,
          cmpIsMwe: employeeCompensation.cmpIsMwe,
          cmpSssExempt: employeeCompensation.cmpSssExempt,
          cmpPhilhealthExempt: employeeCompensation.cmpPhilhealthExempt,
          cmpPagibigExempt: employeeCompensation.cmpPagibigExempt,
          cmpBankName: employeeCompensation.cmpBankName,
          cmpBankAccountMasked: employeeCompensation.cmpBankAccountMasked,
          cmpEffectiveFrom: employeeCompensation.cmpEffectiveFrom,
        })
        .from(employeeCompensation)
        .where(
          and(
            eq(employeeCompensation.cmpOrgId, orgId),
            eq(employeeCompensation.cmpIsCurrent, true)
          )
        ),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));

    const activePeriod =
      (selectedPeriodId
        ? periodRows.find((p) => p.prpId === selectedPeriodId)
        : undefined) ??
      periodRows[0] ??
      null;

    const year = activePeriod
      ? derivePayYear(activePeriod.prpPayDate)
      : new Date().getUTCFullYear();

    const ytdAccrualMap = await loadYtdThirteenthAccrualMap(tx, orgId, year);

    const scopedEmployees: PayrollEmployeeSummaryDto[] = [];
    for (const emp of empRows) {
      const unit = unitById.get(emp.empOuId);
      if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
        continue;
      }
      scopedEmployees.push({
        empId: emp.empId,
        empCode: emp.empCode,
        empLegalFullName: emp.empLegalFullName,
        empOuId: emp.empOuId,
        empOuName: unit.ouName,
        empOuPath: unit.ouMaterializedPath,
        empMemId: emp.empMemId,
        empIsAttendanceTracked: emp.empIsAttendanceTracked,
        isSelf: ctx.employee?.empId === emp.empId,
      });
    }

    const compensation: EmployeeCompensationDto[] = [];
    for (const comp of compRows) {
      const emp = empById.get(comp.cmpEmpId);
      if (!emp) continue;
      const unit = unitById.get(emp.empOuId);
      if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
        continue;
      }
      compensation.push({
        cmpId: comp.cmpId,
        cmpEmpId: comp.cmpEmpId,
        empCode: emp.empCode,
        empLegalFullName: emp.empLegalFullName,
        empOuId: emp.empOuId,
        empOuName: unit.ouName,
        cmpCurrency: comp.cmpCurrency,
        cmpPayFrequency: comp.cmpPayFrequency,
        cmpMonthlyBasicCentavos: Number(comp.cmpMonthlyBasicCentavos),
        cmpDeMinimisMonthlyCentavos: Number(comp.cmpDeMinimisMonthlyCentavos),
        cmpTaxableAllowanceMonthlyCentavos: Number(
          comp.cmpTaxableAllowanceMonthlyCentavos
        ),
        cmpWorkDaysPerYear: comp.cmpWorkDaysPerYear === 313 ? 313 : 261,
        cmpIsMwe: comp.cmpIsMwe,
        cmpSssExempt: comp.cmpSssExempt,
        cmpPhilhealthExempt: comp.cmpPhilhealthExempt,
        cmpPagibigExempt: comp.cmpPagibigExempt,
        cmpBankName: comp.cmpBankName,
        cmpBankAccountMasked: comp.cmpBankAccountMasked,
        cmpEffectiveFrom: comp.cmpEffectiveFrom,
        ytdThirteenthMonthAccrualCentavos: ytdAccrualMap.get(comp.cmpEmpId) ?? 0,
        isSelf: ctx.employee?.empId === comp.cmpEmpId,
      });
    }
    compensation.sort((a, b) => a.empCode.localeCompare(b.empCode));

    const items: PayrollItemDto[] = [];
    const adjustments: PayrollAdjustmentDto[] = [];

    if (activePeriod) {
      const [itemRows, adjRows, allEmpForItems] = await Promise.all([
        tx
          .select()
          .from(payrollItems)
          .where(
            and(
              eq(payrollItems.priOrgId, orgId),
              eq(payrollItems.priPrpId, activePeriod.prpId)
            )
          ),
        tx
          .select()
          .from(payrollAdjustments)
          .where(
            and(
              eq(payrollAdjustments.praOrgId, orgId),
              eq(payrollAdjustments.praPrpId, activePeriod.prpId)
            )
          )
          .orderBy(desc(payrollAdjustments.praCreatedAt)),
        // Include separated employees who still appear on historical finalized periods
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
            empOuId: employees.empOuId,
          })
          .from(employees)
          .where(eq(employees.empOrgId, orgId)),
      ]);

      const anyEmpById = new Map(allEmpForItems.map((e) => [e.empId, e]));

      for (const item of itemRows) {
        const unit = unitById.get(item.priOuId);
        if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
          continue;
        }
        const emp = anyEmpById.get(item.priEmpId);
        const gross = Number(item.priGrossPayCentavos);
        const totalDed = Number(item.priTotalDeductionsCentavos);
        items.push({
          priId: item.priId,
          priPrpId: item.priPrpId,
          priEmpId: item.priEmpId,
          empCode: emp?.empCode ?? "—",
          empLegalFullName: emp?.empLegalFullName ?? "Former Employee",
          priOuId: item.priOuId,
          empOuName: unit.ouName,
          priCurrency: item.priCurrency,
          priMonthlyBasicSnapshotCentavos: Number(
            item.priMonthlyBasicSnapshotCentavos
          ),
          priPeriodBasicCentavos: Number(item.priPeriodBasicCentavos),
          priPaidLeaveDaysX100: item.priPaidLeaveDaysX100,
          priUnpaidLwopDaysX100: item.priUnpaidLwopDaysX100,
          priLwopDeductionCentavos: Number(item.priLwopDeductionCentavos),
          priLateMins: item.priLateMins,
          priLateDeductionCentavos: Number(item.priLateDeductionCentavos),
          priNsdMins: item.priNsdMins,
          priNsdPayCentavos: Number(item.priNsdPayCentavos),
          priDeMinimisCentavos: Number(item.priDeMinimisCentavos),
          priTaxableAllowanceCentavos: Number(item.priTaxableAllowanceCentavos),
          priAdjustmentsTaxableCentavos: Number(
            item.priAdjustmentsTaxableCentavos
          ),
          priAdjustmentsNontaxableCentavos: Number(
            item.priAdjustmentsNontaxableCentavos
          ),
          priAdjustmentsDeductionCentavos: Number(
            item.priAdjustmentsDeductionCentavos
          ),
          priGrossPayCentavos: gross,
          priSssEeCentavos: Number(item.priSssEeCentavos),
          priSssErCentavos: Number(item.priSssErCentavos),
          priSssWispEeCentavos: Number(item.priSssWispEeCentavos),
          priSssWispErCentavos: Number(item.priSssWispErCentavos),
          priSssEcErCentavos: Number(item.priSssEcErCentavos),
          priPhilhealthEeCentavos: Number(item.priPhilhealthEeCentavos),
          priPhilhealthErCentavos: Number(item.priPhilhealthErCentavos),
          priPagibigEeCentavos: Number(item.priPagibigEeCentavos),
          priPagibigErCentavos: Number(item.priPagibigErCentavos),
          priTaxableIncomeCentavos: Number(item.priTaxableIncomeCentavos),
          priWithholdingTaxCentavos: Number(item.priWithholdingTaxCentavos),
          priThirteenthMonthAccrualCentavos: Number(
            item.priThirteenthMonthAccrualCentavos
          ),
          priTotalDeductionsCentavos: totalDed,
          priNetPayCentavos: Number(item.priNetPayCentavos),
          priPayslipDocId: item.priPayslipDocId,
          priPayslipSha256: item.priPayslipSha256,
          priIsFinalized: item.priIsFinalized,
          hasDeductionCapWarning: totalDed > gross,
        });
      }
      items.sort((a, b) => a.empCode.localeCompare(b.empCode));

      for (const adj of adjRows) {
        const emp = anyEmpById.get(adj.praEmpId);
        if (!emp) continue;
        const unit = unitById.get(emp.empOuId);
        if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
          continue;
        }
        adjustments.push({
          praId: adj.praId,
          praPrpId: adj.praPrpId,
          praEmpId: adj.praEmpId,
          empCode: emp.empCode,
          empLegalFullName: emp.empLegalFullName,
          praKind: adj.praKind,
          praLabel: adj.praLabel,
          praAmountCentavos: Number(adj.praAmountCentavos),
          praSourceRef: adj.praSourceRef,
          praCreatedAt: adj.praCreatedAt.toISOString(),
          isSelf: ctx.employee?.empId === adj.praEmpId,
        });
      }
    }

    const totalGrossCentavos = items.reduce(
      (sum, row) => sum + row.priGrossPayCentavos,
      0
    );
    const totalDeductionsCentavos = items.reduce(
      (sum, row) => sum + row.priTotalDeductionsCentavos,
      0
    );
    const totalNetCentavos = items.reduce(
      (sum, row) => sum + row.priNetPayCentavos,
      0
    );

    return {
      year,
      actor: {
        empId: ctx.employee?.empId ?? null,
        memId,
        roleCode: ctx.roleCode,
        isGlobalScope: ctx.isGlobalScope,
        isOuScopedHr: ctx.isOuScopedHr,
        canManagePeriods: ctx.isGlobalScope,
        canExportRemittances: ctx.isGlobalScope,
        primaryOuPath: ctx.memberContext?.primaryOuPath ?? "/",
        primaryOuName: ctx.memberContext?.primaryOuName ?? "Organization",
      },
      periods: periodRows.map(mapPeriodToDto),
      selectedPeriodId: activePeriod?.prpId ?? null,
      items,
      adjustments,
      compensation,
      employees: scopedEmployees,
      scopedTotals: {
        employeeCount: items.length,
        totalGrossCentavos,
        totalDeductionsCentavos,
        totalNetCentavos,
      },
    };
  });
}

/**
 * `PUT /api/workspace/payroll/compensation/[empId]`: Versions employee compensation.
 * Enforces AAL2, OU scope, and Anti-Self-Approval (`403_SELF_APPROVAL_BLOCKED`).
 */
export async function upsertEmployeeCompensation(
  ctx: VerifiedSessionContext,
  empId: string,
  input: z.infer<typeof upsertCompensationSchema>,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertHrPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [targetRow] = await tx
      .select({
        empId: employees.empId,
        empCode: employees.empCode,
        empLegalFullName: employees.empLegalFullName,
        empMemId: employees.empMemId,
        empOuId: employees.empOuId,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
        ouName: orgUnits.ouName,
      })
      .from(employees)
      .innerJoin(orgUnits, eq(employees.empOuId, orgUnits.ouId))
      .where(and(eq(employees.empOrgId, orgId), eq(employees.empId, empId)))
      .limit(1);

    if (!targetRow) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Employee record not found in this organization."
      );
    }

    assertOuScope(ctx, targetRow.ouMaterializedPath);
    assertPayrollSelfApprovalGuard(ctx, {
      empId: targetRow.empId,
      empMemId: targetRow.empMemId,
    });

    const [prevComp] = await tx
      .select()
      .from(employeeCompensation)
      .where(
        and(
          eq(employeeCompensation.cmpOrgId, orgId),
          eq(employeeCompensation.cmpEmpId, empId),
          eq(employeeCompensation.cmpIsCurrent, true)
        )
      )
      .limit(1);

    // Preserve previous bank number if the caller omitted `bankAccountNumber` entirely
    const bankAccountNumberProvided = input.bankAccountNumber !== undefined;
    const nextBankAccountNumber = bankAccountNumberProvided
      ? parseOptionalCleanBankField(input.bankAccountNumber)
      : (prevComp?.cmpBankAccountNumber ?? null);
    const nextBankAccountMasked = bankAccountNumberProvided
      ? maskBankAccountNumber(nextBankAccountNumber)
      : (prevComp?.cmpBankAccountMasked ?? null);
    const nextBankName =
      input.bankName !== undefined
        ? parseOptionalCleanBankField(input.bankName)
        : (prevComp?.cmpBankName ?? null);

    if (prevComp) {
      await tx
        .update(employeeCompensation)
        .set({
          cmpIsCurrent: false,
          cmpEffectiveTo: input.effectiveFrom,
          cmpUpdatedAt: sql`now()`,
        })
        .where(eq(employeeCompensation.cmpId, prevComp.cmpId));
    }

    const [inserted] = await tx
      .insert(employeeCompensation)
      .values({
        cmpOrgId: orgId,
        cmpEmpId: empId,
        cmpCurrency: input.currency,
        cmpPayFrequency: input.payFrequency,
        cmpMonthlyBasicCentavos: input.monthlyBasicCentavos,
        cmpDeMinimisMonthlyCentavos: input.deMinimisMonthlyCentavos,
        cmpTaxableAllowanceMonthlyCentavos:
          input.taxableAllowanceMonthlyCentavos,
        cmpWorkDaysPerYear: input.workDaysPerYear,
        cmpIsMwe: input.isMwe,
        cmpSssExempt: input.sssExempt,
        cmpPhilhealthExempt: input.philhealthExempt,
        cmpPagibigExempt: input.pagibigExempt,
        cmpBankName: nextBankName,
        cmpBankAccountMasked: nextBankAccountMasked,
        cmpBankAccountNumber: nextBankAccountNumber,
        cmpEffectiveFrom: input.effectiveFrom,
        cmpEffectiveTo: null,
        cmpIsCurrent: true,
        cmpCreatedByUsrId: ctx.user.id,
      })
      .returning({
        cmpId: employeeCompensation.cmpId,
        cmpEmpId: employeeCompensation.cmpEmpId,
        cmpCurrency: employeeCompensation.cmpCurrency,
        cmpPayFrequency: employeeCompensation.cmpPayFrequency,
        cmpMonthlyBasicCentavos: employeeCompensation.cmpMonthlyBasicCentavos,
        cmpDeMinimisMonthlyCentavos:
          employeeCompensation.cmpDeMinimisMonthlyCentavos,
        cmpTaxableAllowanceMonthlyCentavos:
          employeeCompensation.cmpTaxableAllowanceMonthlyCentavos,
        cmpWorkDaysPerYear: employeeCompensation.cmpWorkDaysPerYear,
        cmpIsMwe: employeeCompensation.cmpIsMwe,
        cmpSssExempt: employeeCompensation.cmpSssExempt,
        cmpPhilhealthExempt: employeeCompensation.cmpPhilhealthExempt,
        cmpPagibigExempt: employeeCompensation.cmpPagibigExempt,
        cmpBankName: employeeCompensation.cmpBankName,
        cmpBankAccountMasked: employeeCompensation.cmpBankAccountMasked,
        cmpEffectiveFrom: employeeCompensation.cmpEffectiveFrom,
      });

    // Strictly omit raw bank account number from audit_logs
    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "COMPENSATION_UPDATED",
      entityTable: "employee_compensation",
      entityId: inserted.cmpId,
      ouId: targetRow.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: prevComp
        ? {
            cmp_id: prevComp.cmpId,
            cmp_monthly_basic_centavos: Number(prevComp.cmpMonthlyBasicCentavos),
            cmp_bank_account_masked: prevComp.cmpBankAccountMasked,
            cmp_is_mwe: prevComp.cmpIsMwe,
          }
        : null,
      afterJson: {
        cmp_id: inserted.cmpId,
        emp_code: targetRow.empCode,
        cmp_currency: inserted.cmpCurrency,
        cmp_pay_frequency: inserted.cmpPayFrequency,
        cmp_monthly_basic_centavos: Number(inserted.cmpMonthlyBasicCentavos),
        cmp_de_minimis_monthly_centavos: Number(
          inserted.cmpDeMinimisMonthlyCentavos
        ),
        cmp_taxable_allowance_monthly_centavos: Number(
          inserted.cmpTaxableAllowanceMonthlyCentavos
        ),
        cmp_work_days_per_year: inserted.cmpWorkDaysPerYear,
        cmp_is_mwe: inserted.cmpIsMwe,
        cmp_bank_account_masked: inserted.cmpBankAccountMasked,
        cmp_effective_from: inserted.cmpEffectiveFrom,
        summary: `Updated compensation record for ${targetRow.empCode} effective ${inserted.cmpEffectiveFrom}.`,
      },
    });

    return {
      ok: true as const,
      compensation: inserted,
      message: `Saved compensation record for ${targetRow.empLegalFullName} (${targetRow.empCode}).`,
    };
  });
}

/**
 * `POST /api/workspace/payroll/periods`: Creates a new DRAFT payroll period.
 * Global HR/Owner + AAL2 only.
 */
export async function createPayrollPeriod(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createPayrollPeriodSchema>,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertGlobalPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [created] = await tx
      .insert(payrollPeriods)
      .values({
        prpOrgId: orgId,
        prpCode: input.prpCode,
        prpLabel: input.prpLabel,
        prpJurisdiction: input.jurisdiction,
        prpPayFrequency: input.payFrequency,
        prpStatutoryHalf: input.statutoryHalf,
        prpCutoffStartDate: input.cutoffStartDate,
        prpCutoffEndDate: input.cutoffEndDate,
        prpPayDate: input.payDate,
        prpStatus: "DRAFT",
        prpCreatedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_PERIOD_CREATED",
      entityTable: "payroll_periods",
      entityId: created.prpId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        prp_code: created.prpCode,
        prp_label: created.prpLabel,
        prp_cutoff_start_date: created.prpCutoffStartDate,
        prp_cutoff_end_date: created.prpCutoffEndDate,
        prp_pay_date: created.prpPayDate,
        prp_statutory_half: created.prpStatutoryHalf,
        summary: `Created draft payroll period ${created.prpCode} (${created.prpCutoffStartDate} to ${created.prpCutoffEndDate}).`,
      },
    });

    return {
      ok: true as const,
      period: mapPeriodToDto(created),
      message: `Created draft payroll period ${created.prpCode}.`,
    };
  });
}

/**
 * `POST /api/workspace/payroll/periods/[prpId]/adjustments`: Adds an adjustment
 * to a non-finalized period (OU-scoped + Anti-Self-Approval + AAL2).
 */
export async function addPayrollAdjustment(
  ctx: VerifiedSessionContext,
  prpId: string,
  input: z.infer<typeof createPayrollAdjustmentSchema>,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertHrPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT prp_id, prp_code, prp_status
      FROM public.payroll_periods
      WHERE prp_org_id = ${orgId}::uuid
        AND prp_id = ${prpId}::uuid
      FOR UPDATE
    `);
    const period = (
      lockedRows as unknown as Array<{
        prp_id?: string;
        prp_code?: string;
        prp_status?: string;
      }>
    )[0];

    if (!period || !period.prp_id) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }

    if (period.prp_status === "FINALIZED") {
      throw new ModuleError(
        409,
        "409_PAYROLL_PERIOD_FINALIZED",
        "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Adjustments cannot be added to a finalized payroll period."
      );
    }

    const [targetEmp] = await tx
      .select({
        empId: employees.empId,
        empCode: employees.empCode,
        empLegalFullName: employees.empLegalFullName,
        empMemId: employees.empMemId,
        empOuId: employees.empOuId,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(employees)
      .innerJoin(orgUnits, eq(employees.empOuId, orgUnits.ouId))
      .where(
        and(eq(employees.empOrgId, orgId), eq(employees.empId, input.empId))
      )
      .limit(1);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Employee not found in this organization."
      );
    }

    assertOuScope(ctx, targetEmp.ouMaterializedPath);
    assertPayrollSelfApprovalGuard(ctx, {
      empId: targetEmp.empId,
      empMemId: targetEmp.empMemId,
    });

    const [created] = await tx
      .insert(payrollAdjustments)
      .values({
        praOrgId: orgId,
        praPrpId: prpId,
        praEmpId: input.empId,
        praKind: input.kind,
        praLabel: input.label,
        praAmountCentavos: input.amountCentavos,
        praSourceRef: input.sourceRef?.trim() || null,
        praCreatedByUsrId: ctx.user.id,
      })
      .returning();

    // Require recompute & re-approval when an adjustment modifies an APPROVED period
    if (period.prp_status === "APPROVED") {
      await tx
        .update(payrollPeriods)
        .set({
          prpStatus: "COMPUTED",
          prpApprovedByUsrId: null,
          prpApprovedAt: null,
          prpUpdatedAt: sql`now()`,
        })
        .where(eq(payrollPeriods.prpId, prpId));
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_ADJUSTMENT_ADDED",
      entityTable: "payroll_adjustments",
      entityId: created.praId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        prp_code: period.prp_code,
        emp_code: targetEmp.empCode,
        pra_kind: created.praKind,
        pra_label: created.praLabel,
        pra_amount_centavos: Number(created.praAmountCentavos),
        summary: `Added ${created.praKind} adjustment (${created.praLabel}) for ${targetEmp.empCode} in ${period.prp_code}.`,
      },
    });

    return {
      ok: true as const,
      adjustment: {
        praId: created.praId,
        praPrpId: created.praPrpId,
        praEmpId: created.praEmpId,
        empCode: targetEmp.empCode,
        empLegalFullName: targetEmp.empLegalFullName,
        praKind: created.praKind,
        praLabel: created.praLabel,
        praAmountCentavos: Number(created.praAmountCentavos),
        praSourceRef: created.praSourceRef,
        praCreatedAt: created.praCreatedAt.toISOString(),
        isSelf: false,
      },
      message: `Added ${created.praLabel} adjustment for ${targetEmp.empLegalFullName}. Recompute payroll to refresh totals.`,
    };
  });
}

/**
 * `DELETE /api/workspace/payroll/periods/[prpId]/adjustments/[praId]`
 */
export async function deletePayrollAdjustment(
  ctx: VerifiedSessionContext,
  prpId: string,
  praId: string,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertHrPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT prp_id, prp_code, prp_status
      FROM public.payroll_periods
      WHERE prp_org_id = ${orgId}::uuid
        AND prp_id = ${prpId}::uuid
      FOR UPDATE
    `);
    const period = (
      lockedRows as unknown as Array<{
        prp_id?: string;
        prp_code?: string;
        prp_status?: string;
      }>
    )[0];

    if (!period || !period.prp_id) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }

    if (period.prp_status === "FINALIZED") {
      throw new ModuleError(
        409,
        "409_PAYROLL_PERIOD_FINALIZED",
        "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Adjustments cannot be deleted from a finalized payroll period."
      );
    }

    const [existing] = await tx
      .select({
        praId: payrollAdjustments.praId,
        praEmpId: payrollAdjustments.praEmpId,
        praKind: payrollAdjustments.praKind,
        praLabel: payrollAdjustments.praLabel,
        praAmountCentavos: payrollAdjustments.praAmountCentavos,
        empCode: employees.empCode,
        empMemId: employees.empMemId,
        empOuId: employees.empOuId,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(payrollAdjustments)
      .innerJoin(employees, eq(payrollAdjustments.praEmpId, employees.empId))
      .innerJoin(orgUnits, eq(employees.empOuId, orgUnits.ouId))
      .where(
        and(
          eq(payrollAdjustments.praOrgId, orgId),
          eq(payrollAdjustments.praPrpId, prpId),
          eq(payrollAdjustments.praId, praId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_ADJUSTMENT_NOT_FOUND",
        "Payroll adjustment not found in this period."
      );
    }

    assertOuScope(ctx, existing.ouMaterializedPath);
    assertPayrollSelfApprovalGuard(ctx, {
      empId: existing.praEmpId,
      empMemId: existing.empMemId,
    });

    await tx
      .delete(payrollAdjustments)
      .where(eq(payrollAdjustments.praId, praId));

    if (period.prp_status === "APPROVED") {
      await tx
        .update(payrollPeriods)
        .set({
          prpStatus: "COMPUTED",
          prpApprovedByUsrId: null,
          prpApprovedAt: null,
          prpUpdatedAt: sql`now()`,
        })
        .where(eq(payrollPeriods.prpId, prpId));
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_ADJUSTMENT_DELETED",
      entityTable: "payroll_adjustments",
      entityId: praId,
      ouId: existing.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        prp_code: period.prp_code,
        emp_code: existing.empCode,
        pra_kind: existing.praKind,
        pra_label: existing.praLabel,
        pra_amount_centavos: Number(existing.praAmountCentavos),
      },
      afterJson: {
        summary: `Removed ${existing.praKind} adjustment (${existing.praLabel}) for ${existing.empCode} in ${period.prp_code}.`,
      },
    });

    return {
      ok: true as const,
      message: `Removed adjustment "${existing.praLabel}". Recompute payroll to refresh totals.`,
    };
  });
}

/**
 * `POST /api/workspace/payroll/periods/[prpId]/compute`:
 * Locks `payroll_periods FOR UPDATE`, anchors `attendance_logs` strictly by
 * `att_shift_date BETWEEN prp_cutoff_start_date AND prp_cutoff_end_date`, clips
 * overlapping `APPROVED` `leave_requests` strictly to `[start, end]` so
 * cross-cutoff leaves are never double-deducted, applies adjustments & PH
 * statutory tables, upserts `payroll_items`, and transitions to `COMPUTED`.
 */
export async function computePayrollPeriod(
  ctx: VerifiedSessionContext,
  prpId: string,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertGlobalPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT prp_id
      FROM public.payroll_periods
      WHERE prp_org_id = ${orgId}::uuid
        AND prp_id = ${prpId}::uuid
      FOR UPDATE
    `);

    if ((lockedRows as unknown as Array<{ prp_id?: string }>).length === 0) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }

    const [period] = await tx
      .select()
      .from(payrollPeriods)
      .where(
        and(eq(payrollPeriods.prpOrgId, orgId), eq(payrollPeriods.prpId, prpId))
      )
      .limit(1);

    if (!period) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }

    if (period.prpStatus === "FINALIZED") {
      throw new ModuleError(
        409,
        "409_PAYROLL_PERIOD_FINALIZED",
        "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Finalized payroll periods cannot be recomputed."
      );
    }

    const cutoffStart = period.prpCutoffStartDate;
    const cutoffEnd = period.prpCutoffEndDate;
    const payYear = derivePayYear(period.prpPayDate);

    const [
      activeCompRows,
      attRows,
      approvedLeaveRows,
      adjustmentRows,
      priorYtdThirteenthMap,
    ] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empOuId: employees.empOuId,
          empIsAttendanceTracked: employees.empIsAttendanceTracked,
          cmpId: employeeCompensation.cmpId,
          cmpCurrency: employeeCompensation.cmpCurrency,
          cmpMonthlyBasicCentavos: employeeCompensation.cmpMonthlyBasicCentavos,
          cmpDeMinimisMonthlyCentavos:
            employeeCompensation.cmpDeMinimisMonthlyCentavos,
          cmpTaxableAllowanceMonthlyCentavos:
            employeeCompensation.cmpTaxableAllowanceMonthlyCentavos,
          cmpWorkDaysPerYear: employeeCompensation.cmpWorkDaysPerYear,
          cmpIsMwe: employeeCompensation.cmpIsMwe,
          cmpSssExempt: employeeCompensation.cmpSssExempt,
          cmpPhilhealthExempt: employeeCompensation.cmpPhilhealthExempt,
          cmpPagibigExempt: employeeCompensation.cmpPagibigExempt,
        })
        .from(employeeCompensation)
        .innerJoin(employees, eq(employeeCompensation.cmpEmpId, employees.empId))
        .where(
          and(
            eq(employeeCompensation.cmpOrgId, orgId),
            eq(employeeCompensation.cmpIsCurrent, true),
            eq(employees.empLifecycleStatus, "ACTIVE")
          )
        ),
      // Anchored strictly by att_shift_date BETWEEN prp_cutoff_start_date AND prp_cutoff_end_date
      tx
        .select({
          attEmpId: attendanceLogs.attEmpId,
          attNsdPayableMins: attendanceLogs.attNsdPayableMins,
          attClockInAt: attendanceLogs.attClockInAt,
          attExceptionType: attendanceLogs.attExceptionType,
          attExceptionStatus: attendanceLogs.attExceptionStatus,
          shfStartAtUtc: shiftSchedules.shfStartAtUtc,
        })
        .from(attendanceLogs)
        .leftJoin(
          shiftSchedules,
          eq(attendanceLogs.attShfId, shiftSchedules.shfId)
        )
        .where(
          and(
            eq(attendanceLogs.attOrgId, orgId),
            gte(attendanceLogs.attShiftDate, cutoffStart),
            lte(attendanceLogs.attShiftDate, cutoffEnd)
          )
        ),
      // Overlapping APPROVED leaves; clipped strictly to [cutoffStart, cutoffEnd] below
      tx
        .select({
          lvrEmpId: leaveRequests.lvrEmpId,
          lvrStartDate: leaveRequests.lvrStartDate,
          lvrEndDate: leaveRequests.lvrEndDate,
          lvrIsHalfDay: leaveRequests.lvrIsHalfDay,
          lvrIsPaidSnapshot: leaveRequests.lvrIsPaidSnapshot,
          lvpCategory: leavePolicies.lvpCategory,
        })
        .from(leaveRequests)
        .innerJoin(
          leavePolicies,
          eq(leaveRequests.lvrLvpId, leavePolicies.lvpId)
        )
        .where(
          and(
            eq(leaveRequests.lvrOrgId, orgId),
            eq(leaveRequests.lvrStatus, "APPROVED"),
            lte(leaveRequests.lvrStartDate, cutoffEnd),
            gte(leaveRequests.lvrEndDate, cutoffStart)
          )
        ),
      tx
        .select({
          praEmpId: payrollAdjustments.praEmpId,
          praKind: payrollAdjustments.praKind,
          praAmountCentavos: payrollAdjustments.praAmountCentavos,
        })
        .from(payrollAdjustments)
        .where(
          and(
            eq(payrollAdjustments.praOrgId, orgId),
            eq(payrollAdjustments.praPrpId, prpId)
          )
        ),
      loadPriorYtdThirteenthExemptMap(tx, orgId, payYear, prpId),
    ]);

    // Aggregate NSD & late mins per employee strictly from attendance_logs
    // (never deducts paid short breaks or overbreaks)
    const nsdByEmp = new Map<string, number>();
    const lateByEmp = new Map<string, number>();
    for (const att of attRows) {
      const nsd = Math.max(0, Number(att.attNsdPayableMins ?? 0));
      if (nsd > 0) {
        nsdByEmp.set(att.attEmpId, (nsdByEmp.get(att.attEmpId) ?? 0) + nsd);
      }
      const isLateExcused =
        att.attExceptionType === "LATE_EXCUSED" &&
        att.attExceptionStatus === "APPROVED";
      if (!isLateExcused && att.attClockInAt && att.shfStartAtUtc) {
        const deltaMins = Math.floor(
          (att.attClockInAt.getTime() - att.shfStartAtUtc.getTime()) / 60_000
        );
        if (deltaMins > 0) {
          lateByEmp.set(
            att.attEmpId,
            (lateByEmp.get(att.attEmpId) ?? 0) + deltaMins
          );
        }
      }
    }

    // Clip every approved leave strictly to [cutoffStart, cutoffEnd] (deduplicated per emp-date)
    const paidLeaveByEmpDate = new Map<string, number>();
    const unpaidLwopByEmpDate = new Map<string, number>();

    for (const lv of approvedLeaveRows) {
      const clippedStart =
        lv.lvrStartDate > cutoffStart ? lv.lvrStartDate : cutoffStart;
      const clippedEnd = lv.lvrEndDate < cutoffEnd ? lv.lvrEndDate : cutoffEnd;
      if (clippedEnd < clippedStart) continue;

      const countCalendar = usesCalendarDayCounting(lv.lvpCategory);
      const dates = enumerateIsoDatesInRange(clippedStart, clippedEnd);
      const dayCents = lv.lvrIsHalfDay ? 50 : 100;

      for (const dateIso of dates) {
        if (!countCalendar) {
          const dow = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
          if (dow === 0 || dow === 6) continue;
        }
        const key = `${lv.lvrEmpId}:${dateIso}`;
        if (lv.lvrIsPaidSnapshot) {
          paidLeaveByEmpDate.set(
            key,
            Math.min(100, (paidLeaveByEmpDate.get(key) ?? 0) + dayCents)
          );
        } else {
          unpaidLwopByEmpDate.set(
            key,
            Math.min(100, (unpaidLwopByEmpDate.get(key) ?? 0) + dayCents)
          );
        }
      }
    }

    const paidLeaveDaysX100ByEmp = new Map<string, number>();
    for (const [key, cents] of paidLeaveByEmpDate.entries()) {
      const empId = key.split(":")[0]!;
      paidLeaveDaysX100ByEmp.set(
        empId,
        (paidLeaveDaysX100ByEmp.get(empId) ?? 0) + cents
      );
    }
    const unpaidLwopDaysX100ByEmp = new Map<string, number>();
    for (const [key, cents] of unpaidLwopByEmpDate.entries()) {
      const empId = key.split(":")[0]!;
      unpaidLwopDaysX100ByEmp.set(
        empId,
        (unpaidLwopDaysX100ByEmp.get(empId) ?? 0) + cents
      );
    }

    const adjustmentsByEmp = new Map<
      string,
      Array<{ readonly kind: PayrollAdjustmentKind; readonly amountCentavos: number }>
    >();
    for (const adj of adjustmentRows) {
      const list = adjustmentsByEmp.get(adj.praEmpId) ?? [];
      list.push({
        kind: adj.praKind,
        amountCentavos: Number(adj.praAmountCentavos),
      });
      adjustmentsByEmp.set(adj.praEmpId, list);
    }

    let totalGross = 0;
    let totalDeductions = 0;
    let totalNet = 0;
    const computedEmpIds: string[] = [];

    for (const row of activeCompRows) {
      computedEmpIds.push(row.empId);
      const computed = computePayrollItem({
        jurisdiction: period.prpJurisdiction,
        payFrequency: period.prpPayFrequency,
        statutoryHalf: period.prpStatutoryHalf,
        monthlyBasicCentavos: Number(row.cmpMonthlyBasicCentavos),
        deMinimisMonthlyCentavos: Number(row.cmpDeMinimisMonthlyCentavos),
        taxableAllowanceMonthlyCentavos: Number(
          row.cmpTaxableAllowanceMonthlyCentavos
        ),
        workDaysPerYear: row.cmpWorkDaysPerYear === 313 ? 313 : 261,
        isMwe: row.cmpIsMwe,
        sssExempt: row.cmpSssExempt,
        philhealthExempt: row.cmpPhilhealthExempt,
        pagibigExempt: row.cmpPagibigExempt,
        isAttendanceTracked: row.empIsAttendanceTracked,
        paidLeaveDaysX100: paidLeaveDaysX100ByEmp.get(row.empId) ?? 0,
        unpaidLwopDaysX100: unpaidLwopDaysX100ByEmp.get(row.empId) ?? 0,
        lateMins: lateByEmp.get(row.empId) ?? 0,
        nsdMins: nsdByEmp.get(row.empId) ?? 0,
        adjustments: adjustmentsByEmp.get(row.empId) ?? [],
        priorYtdExemptBenefitsCentavos: priorYtdThirteenthMap.get(row.empId) ?? 0,
      });

      totalGross += computed.grossPayCentavos;
      totalDeductions += computed.totalDeductionsCentavos;
      totalNet += computed.netPayCentavos;

      await tx
        .insert(payrollItems)
        .values({
          priOrgId: orgId,
          priPrpId: prpId,
          priEmpId: row.empId,
          priOuId: row.empOuId,
          priCmpId: row.cmpId,
          priCurrency: row.cmpCurrency,
          priMonthlyBasicSnapshotCentavos:
            computed.monthlyBasicSnapshotCentavos,
          priPeriodBasicCentavos: computed.periodBasicCentavos,
          priPaidLeaveDaysX100: computed.paidLeaveDaysX100,
          priUnpaidLwopDaysX100: computed.unpaidLwopDaysX100,
          priLwopDeductionCentavos: computed.lwopDeductionCentavos,
          priLateMins: computed.lateMins,
          priLateDeductionCentavos: computed.lateDeductionCentavos,
          priNsdMins: computed.nsdMins,
          priNsdPayCentavos: computed.nsdPayCentavos,
          priDeMinimisCentavos: computed.deMinimisCentavos,
          priTaxableAllowanceCentavos: computed.taxableAllowanceCentavos,
          priAdjustmentsTaxableCentavos: computed.adjustmentsTaxableCentavos,
          priAdjustmentsNontaxableCentavos:
            computed.adjustmentsNontaxableCentavos,
          priAdjustmentsDeductionCentavos:
            computed.adjustmentsDeductionCentavos,
          priGrossPayCentavos: computed.grossPayCentavos,
          priSssEeCentavos: computed.sssEeCentavos,
          priSssErCentavos: computed.sssErCentavos,
          priSssWispEeCentavos: computed.sssWispEeCentavos,
          priSssWispErCentavos: computed.sssWispErCentavos,
          priSssEcErCentavos: computed.sssEcErCentavos,
          priPhilhealthEeCentavos: computed.philhealthEeCentavos,
          priPhilhealthErCentavos: computed.philhealthErCentavos,
          priPagibigEeCentavos: computed.pagibigEeCentavos,
          priPagibigErCentavos: computed.pagibigErCentavos,
          priTaxableIncomeCentavos: computed.taxableIncomeCentavos,
          priWithholdingTaxCentavos: computed.withholdingTaxCentavos,
          priThirteenthMonthAccrualCentavos:
            computed.thirteenthMonthAccrualCentavos,
          priTotalDeductionsCentavos: computed.totalDeductionsCentavos,
          priNetPayCentavos: computed.netPayCentavos,
          priIsFinalized: false,
        })
        .onConflictDoUpdate({
          target: [
            payrollItems.priOrgId,
            payrollItems.priPrpId,
            payrollItems.priEmpId,
          ],
          set: {
            priOuId: row.empOuId,
            priCmpId: row.cmpId,
            priCurrency: row.cmpCurrency,
            priMonthlyBasicSnapshotCentavos:
              computed.monthlyBasicSnapshotCentavos,
            priPeriodBasicCentavos: computed.periodBasicCentavos,
            priPaidLeaveDaysX100: computed.paidLeaveDaysX100,
            priUnpaidLwopDaysX100: computed.unpaidLwopDaysX100,
            priLwopDeductionCentavos: computed.lwopDeductionCentavos,
            priLateMins: computed.lateMins,
            priLateDeductionCentavos: computed.lateDeductionCentavos,
            priNsdMins: computed.nsdMins,
            priNsdPayCentavos: computed.nsdPayCentavos,
            priDeMinimisCentavos: computed.deMinimisCentavos,
            priTaxableAllowanceCentavos: computed.taxableAllowanceCentavos,
            priAdjustmentsTaxableCentavos: computed.adjustmentsTaxableCentavos,
            priAdjustmentsNontaxableCentavos:
              computed.adjustmentsNontaxableCentavos,
            priAdjustmentsDeductionCentavos:
              computed.adjustmentsDeductionCentavos,
            priGrossPayCentavos: computed.grossPayCentavos,
            priSssEeCentavos: computed.sssEeCentavos,
            priSssErCentavos: computed.sssErCentavos,
            priSssWispEeCentavos: computed.sssWispEeCentavos,
            priSssWispErCentavos: computed.sssWispErCentavos,
            priSssEcErCentavos: computed.sssEcErCentavos,
            priPhilhealthEeCentavos: computed.philhealthEeCentavos,
            priPhilhealthErCentavos: computed.philhealthErCentavos,
            priPagibigEeCentavos: computed.pagibigEeCentavos,
            priPagibigErCentavos: computed.pagibigErCentavos,
            priTaxableIncomeCentavos: computed.taxableIncomeCentavos,
            priWithholdingTaxCentavos: computed.withholdingTaxCentavos,
            priThirteenthMonthAccrualCentavos:
              computed.thirteenthMonthAccrualCentavos,
            priTotalDeductionsCentavos: computed.totalDeductionsCentavos,
            priNetPayCentavos: computed.netPayCentavos,
            priUpdatedAt: sql`now()`,
          },
        });
    }

    // Remove stale unfinalized items for employees no longer active/compensated
    if (computedEmpIds.length > 0) {
      await tx
        .delete(payrollItems)
        .where(
          and(
            eq(payrollItems.priOrgId, orgId),
            eq(payrollItems.priPrpId, prpId),
            eq(payrollItems.priIsFinalized, false),
            notInArray(payrollItems.priEmpId, computedEmpIds)
          )
        );
    } else {
      await tx
        .delete(payrollItems)
        .where(
          and(
            eq(payrollItems.priOrgId, orgId),
            eq(payrollItems.priPrpId, prpId),
            eq(payrollItems.priIsFinalized, false)
          )
        );
    }

    const [updatedPeriod] = await tx
      .update(payrollPeriods)
      .set({
        prpStatus: "COMPUTED",
        prpEmployeeCount: computedEmpIds.length,
        prpTotalGrossCentavos: totalGross,
        prpTotalDeductionsCentavos: totalDeductions,
        prpTotalNetCentavos: totalNet,
        prpComputedAt: sql`now()`,
        prpApprovedByUsrId: null,
        prpApprovedAt: null,
        prpUpdatedAt: sql`now()`,
      })
      .where(eq(payrollPeriods.prpId, prpId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_PERIOD_COMPUTED",
      entityTable: "payroll_periods",
      entityId: prpId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { prp_status: period.prpStatus },
      afterJson: {
        prp_code: updatedPeriod.prpCode,
        prp_status: updatedPeriod.prpStatus,
        prp_employee_count: computedEmpIds.length,
        prp_total_gross_centavos: totalGross,
        prp_total_deductions_centavos: totalDeductions,
        prp_total_net_centavos: totalNet,
        summary: `Computed payroll run ${updatedPeriod.prpCode} for ${computedEmpIds.length} active compensated employee(s).`,
      },
    });

    return {
      ok: true as const,
      period: mapPeriodToDto(updatedPeriod),
      message: `Computed payroll period ${updatedPeriod.prpCode} across ${computedEmpIds.length} employee(s).`,
    };
  });
}

/**
 * `POST /api/workspace/payroll/periods/[prpId]/approve`
 */
export async function approvePayrollPeriod(
  ctx: VerifiedSessionContext,
  prpId: string,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertGlobalPayrollAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT prp_id, prp_code, prp_status, prp_employee_count
      FROM public.payroll_periods
      WHERE prp_org_id = ${orgId}::uuid
        AND prp_id = ${prpId}::uuid
      FOR UPDATE
    `);
    const period = (
      lockedRows as unknown as Array<{
        prp_id?: string;
        prp_code?: string;
        prp_status?: string;
        prp_employee_count?: number;
      }>
    )[0];

    if (!period || !period.prp_id) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }
    if (period.prp_status === "FINALIZED") {
      throw new ModuleError(
        409,
        "409_PAYROLL_PERIOD_FINALIZED",
        "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Payroll period is already finalized."
      );
    }
    if (period.prp_status !== "COMPUTED") {
      throw new ModuleError(
        409,
        "409_PAYROLL_INVALID_TRANSITION",
        `409 Conflict (409_PAYROLL_INVALID_TRANSITION): Period must be COMPUTED before approval (current status: ${period.prp_status}).`
      );
    }
    if (Number(period.prp_employee_count ?? 0) <= 0) {
      throw new ModuleError(
        422,
        "422_EMPTY_PAYROLL_PERIOD",
        "Cannot approve a payroll period with zero computed employees."
      );
    }

    const [updated] = await tx
      .update(payrollPeriods)
      .set({
        prpStatus: "APPROVED",
        prpApprovedByUsrId: ctx.user.id,
        prpApprovedAt: sql`now()`,
        prpUpdatedAt: sql`now()`,
      })
      .where(eq(payrollPeriods.prpId, prpId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_PERIOD_APPROVED",
      entityTable: "payroll_periods",
      entityId: prpId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { prp_status: period.prp_status },
      afterJson: {
        prp_code: updated.prpCode,
        prp_status: "APPROVED",
        summary: `Approved payroll period ${updated.prpCode} for finalization.`,
      },
    });

    return {
      ok: true as const,
      period: mapPeriodToDto(updated),
      message: `Approved payroll period ${updated.prpCode}. Ready to finalize and publish frozen payslips.`,
    };
  });
}

/**
 * `POST /api/workspace/payroll/periods/[prpId]/finalize`:
 * Locks `payroll_periods FOR UPDATE` first, verifies `APPROVED` + explicit
 * confirmation checkbox, generates frozen `%PDF-1.4` payslips uploaded to
 * private Cloudflare R2 (`StorageProvider`), indexes `employee_documents`
 * (`doc_category = 'PAYSLIP'`, `TAX_BIR_5Y`), seals `pri_is_finalized = true`,
 * enqueues non-PII `PAYSLIP_PUBLISHED_NOTICE` outbox jobs (zero salary figures),
 * and cleans up newly uploaded R2 keys on transaction failure (Refinement #3).
 */
export async function finalizePayrollPeriod(
  ctx: VerifiedSessionContext,
  prpId: string,
  input: z.infer<typeof finalizePayrollPeriodSchema>,
  requestMeta: TrustedRequestMeta
) {
  const { orgId, memId } = assertGlobalPayrollAdmin(ctx);

  if (!input.confirmationChecked) {
    throw new ModuleError(
      422,
      "422_CONFIRMATION_REQUIRED",
      "422 Unprocessable Entity (422_CONFIRMATION_REQUIRED): Confirm the statutory immutability attestation checkbox before finalizing this payroll run."
    );
  }

  const storage = getStorageProvider();
  const uploadedObjectKeys: string[] = [];

  let result: {
    readonly period: PayrollPeriodDto;
    readonly payslipCount: number;
  };

  try {
    result = await withTenantContext(orgId, async (tx) => {
      await assertPayrollEntitlementAccess(tx, orgId, "WRITE", {
        actorUsrId: ctx.user.id,
        requestMeta,
      });

      // Lock payroll_periods FOR UPDATE first and re-check status inside transaction
      const lockedRows = await tx.execute(sql`
        SELECT prp_id, prp_status
        FROM public.payroll_periods
        WHERE prp_org_id = ${orgId}::uuid
          AND prp_id = ${prpId}::uuid
        FOR UPDATE
      `);

      const locked = (
        lockedRows as unknown as Array<{ prp_id?: string; prp_status?: string }>
      )[0];

      if (!locked || !locked.prp_id) {
        throw new ModuleError(
          404,
          "404_PAYROLL_PERIOD_NOT_FOUND",
          "Payroll period not found."
        );
      }

      if (locked.prp_status === "FINALIZED") {
        throw new ModuleError(
          409,
          "409_PAYROLL_PERIOD_FINALIZED",
          "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Payroll period is already finalized."
        );
      }

      if (locked.prp_status !== "APPROVED") {
        throw new ModuleError(
          409,
          "409_PAYROLL_APPROVAL_REQUIRED",
          `409 Conflict (409_PAYROLL_APPROVAL_REQUIRED): Payroll period must be APPROVED before finalizing (current status: ${locked.prp_status}).`
        );
      }

      const [period] = await tx
        .select()
        .from(payrollPeriods)
        .where(
          and(
            eq(payrollPeriods.prpOrgId, orgId),
            eq(payrollPeriods.prpId, prpId)
          )
        )
        .limit(1);

      if (!period) {
        throw new ModuleError(
          404,
          "404_PAYROLL_PERIOD_NOT_FOUND",
          "Payroll period not found."
        );
      }

      const itemRows = await tx
        .select()
        .from(payrollItems)
        .where(
          and(
            eq(payrollItems.priOrgId, orgId),
            eq(payrollItems.priPrpId, prpId)
          )
        );

      if (itemRows.length === 0) {
        throw new ModuleError(
          422,
          "422_EMPTY_PAYROLL_PERIOD",
          "Cannot finalize a payroll period with zero payroll items."
        );
      }

      const empIds = Array.from(new Set(itemRows.map((i) => i.priEmpId)));
      const [empRows, unitRows] = await Promise.all([
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
            empWorkEmail: employees.empWorkEmail,
            empPersonalEmail: employees.empPersonalEmail,
          })
          .from(employees)
          .where(
            and(
              eq(employees.empOrgId, orgId),
              inArray(employees.empId, empIds)
            )
          ),
        tx
          .select({ ouId: orgUnits.ouId, ouName: orgUnits.ouName })
          .from(orgUnits)
          .where(eq(orgUnits.ouOrgId, orgId)),
      ]);

      const empById = new Map(empRows.map((e) => [e.empId, e]));
      const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
      const payYear = derivePayYear(period.prpPayDate);
      const retentionUntil = `${payYear + 5}-12-31`;
      const priorYtdAccrualMap = await loadYtdThirteenthAccrualMap(tx, orgId, payYear);

      for (const item of itemRows) {
        const emp = empById.get(item.priEmpId);
        const unit = unitById.get(item.priOuId);
        const empCode = emp?.empCode ?? "EMP";
        const empName = emp?.empLegalFullName ?? "Employee";
        const ouName = unit?.ouName ?? "Organization";
        const docId = randomUUID();
        const fileName = sanitizeRfc6266Filename(
          `payslip-${safeFileSegment(period.prpCode)}-${safeFileSegment(empCode)}.pdf`
        );
        const objectKey = buildCanonicalVaultObjectKey({
          orgId,
          empId: item.priEmpId,
          docId,
          fileName,
        });

        const ytdThirteenth =
          (priorYtdAccrualMap.get(item.priEmpId) ?? 0) +
          Number(item.priThirteenthMonthAccrualCentavos);

        const { buffer, sha256Hex } = buildFrozenPayslipPdf({
          orgName: ctx.activeOrg!.orgName,
          periodCode: period.prpCode,
          periodLabel: period.prpLabel,
          cutoffStartDate: period.prpCutoffStartDate,
          cutoffEndDate: period.prpCutoffEndDate,
          payDate: period.prpPayDate,
          payFrequency: period.prpPayFrequency,
          statutoryHalf: period.prpStatutoryHalf,
          employeeCode: empCode,
          employeeName: empName,
          orgUnitName: ouName,
          currency: item.priCurrency,
          periodBasicCentavos: Number(item.priPeriodBasicCentavos),
          paidLeaveDaysX100: item.priPaidLeaveDaysX100,
          unpaidLwopDaysX100: item.priUnpaidLwopDaysX100,
          lwopDeductionCentavos: Number(item.priLwopDeductionCentavos),
          lateMins: item.priLateMins,
          lateDeductionCentavos: Number(item.priLateDeductionCentavos),
          nsdMins: item.priNsdMins,
          nsdPayCentavos: Number(item.priNsdPayCentavos),
          deMinimisCentavos: Number(item.priDeMinimisCentavos),
          taxableAllowanceCentavos: Number(item.priTaxableAllowanceCentavos),
          adjustmentsTaxableCentavos: Number(
            item.priAdjustmentsTaxableCentavos
          ),
          adjustmentsNontaxableCentavos: Number(
            item.priAdjustmentsNontaxableCentavos
          ),
          adjustmentsDeductionCentavos: Number(
            item.priAdjustmentsDeductionCentavos
          ),
          grossPayCentavos: Number(item.priGrossPayCentavos),
          sssEeCentavos: Number(item.priSssEeCentavos),
          sssWispEeCentavos: Number(item.priSssWispEeCentavos),
          philhealthEeCentavos: Number(item.priPhilhealthEeCentavos),
          pagibigEeCentavos: Number(item.priPagibigEeCentavos),
          withholdingTaxCentavos: Number(item.priWithholdingTaxCentavos),
          totalDeductionsCentavos: Number(item.priTotalDeductionsCentavos),
          netPayCentavos: Number(item.priNetPayCentavos),
          thirteenthMonthAccrualCentavos: Number(
            item.priThirteenthMonthAccrualCentavos
          ),
          ytdThirteenthMonthAccrualCentavos: ytdThirteenth,
          documentRefId: docId,
          verificationDigestHint: `${period.prpCode}:${empCode}:TAX_BIR_5Y`,
        });

        await storage.putFrozenDocumentBuffer({
          objectKey,
          buffer,
          mimeType: "application/pdf",
        });
        uploadedObjectKeys.push(objectKey);

        await tx.insert(employeeDocuments).values({
          docId,
          docOrgId: orgId,
          docEmpId: item.priEmpId,
          docOuId: item.priOuId,
          docTplId: null,
          docTitle: `Payslip — ${period.prpCode} (${empCode})`,
          docCategory: "PAYSLIP",
          docIsHealthSpi: false,
          docStatus: "VERIFIED",
          docAvScanStatus: "CLEAN",
          docRetentionClass: "TAX_BIR_5Y",
          docRetentionUntil: retentionUntil,
          docStorageObjectKey: objectKey,
          docFileName: fileName,
          docMimeType: "application/pdf",
          docFileBytes: buffer.byteLength,
          docSha256Hash: sha256Hex,
          docSubmittedAt: sql`now()`,
          docVerifiedByMemId: memId,
          docVerifiedAt: sql`now()`,
        });

        await tx
          .update(payrollItems)
          .set({
            priPayslipDocId: docId,
            priPayslipSha256: sha256Hex,
            priIsFinalized: true,
            priUpdatedAt: sql`now()`,
          })
          .where(eq(payrollItems.priId, item.priId));

        // Strictly non-PII, zero-salary email notification
        const recipientEmail =
          emp?.empWorkEmail ?? emp?.empPersonalEmail ?? undefined;
        await enqueueOutboxJob(tx, {
          orgId,
          jobType: "PAYSLIP_PUBLISHED_NOTICE",
          idempotencyKey: `payslip-${prpId}-${item.priId}`,
          payloadJson: {
            ...(recipientEmail ? { recipientEmail } : {}),
            periodCode: period.prpCode,
            payDate: period.prpPayDate,
            summary: `Your payslip for payroll period ${period.prpCode} (pay date ${period.prpPayDate}) is ready in My Workspace -> Payslips. Sign in to view securely.`,
          },
        });
      }

      const [finalizedPeriod] = await tx
        .update(payrollPeriods)
        .set({
          prpStatus: "FINALIZED",
          prpFinalizedByUsrId: ctx.user.id,
          prpFinalizedAt: sql`now()`,
          prpUpdatedAt: sql`now()`,
        })
        .where(eq(payrollPeriods.prpId, prpId))
        .returning();

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "PAYROLL_PERIOD_FINALIZED",
        entityTable: "payroll_periods",
        entityId: prpId,
        ouId: null,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { prp_status: "APPROVED" },
        afterJson: {
          prp_code: finalizedPeriod.prpCode,
          prp_status: "FINALIZED",
          payslip_count: itemRows.length,
          retention_class: "TAX_BIR_5Y",
          retention_until: retentionUntil,
          summary: `Finalized payroll period ${finalizedPeriod.prpCode} and sealed ${itemRows.length} immutable R2 payslip(s) under TAX_BIR_5Y.`,
        },
      });

      return {
        period: mapPeriodToDto(finalizedPeriod),
        payslipCount: itemRows.length,
      };
    });
  } catch (err) {
    // Clean up any newly uploaded R2 blobs so failed DB transactions strand zero orphans
    for (const key of uploadedObjectKeys) {
      await storage.deleteStoredObject(key).catch(() => {});
    }
    throw err;
  }

  // Best-effort outbox dispatch after transaction commit
  await dispatchConsoleOutboxJobs(orgId, { maxBatch: 50 }).catch(() => {});

  return {
    ok: true as const,
    period: result.period,
    payslipCount: result.payslipCount,
    message: `Finalized payroll period ${result.period.prpCode} and published ${result.payslipCount} frozen payslip(s).`,
  };
}

/**
 * `GET /api/workspace/payroll/periods/[prpId]/export?type=...`
 * - Scoped HRBP: strictly `?type=register` (OU-scoped, zero bank numbers);
 *   all other types return `403_GLOBAL_PAYROLL_ADMIN_REQUIRED`.
 * - Global HR/Owner: all 6 types with mandatory AAL2.
 * - Writes `PAYROLL_CSV_EXPORTED` audit log on every export.
 */
export async function exportPayrollPeriodCsv(
  ctx: VerifiedSessionContext,
  prpId: string,
  exportType: PayrollExportType,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly csv: string;
  readonly filename: string;
  readonly rowCount: number;
}> {
  const { orgId, memId } = assertHrPayrollAdmin(ctx);

  if (!ctx.isGlobalScope && exportType !== "register") {
    throw new ModuleError(
      403,
      "403_GLOBAL_PAYROLL_ADMIN_REQUIRED",
      `403 Forbidden (403_GLOBAL_PAYROLL_ADMIN_REQUIRED): Scoped HRBP accounts may export only the OU-scoped payroll register. Org-wide "${exportType}" remittance exports require Global HR or Organization Owner access.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertPayrollEntitlementAccess(tx, orgId, "READ");

    const [period] = await tx
      .select()
      .from(payrollPeriods)
      .where(
        and(eq(payrollPeriods.prpOrgId, orgId), eq(payrollPeriods.prpId, prpId))
      )
      .limit(1);

    if (!period) {
      throw new ModuleError(
        404,
        "404_PAYROLL_PERIOD_NOT_FOUND",
        "Payroll period not found."
      );
    }

    const itemRows = await tx
      .select()
      .from(payrollItems)
      .where(
        and(
          eq(payrollItems.priOrgId, orgId),
          eq(payrollItems.priPrpId, prpId)
        )
      );

    const empIds = Array.from(new Set(itemRows.map((i) => i.priEmpId)));
    const cmpIds = Array.from(new Set(itemRows.map((i) => i.priCmpId)));

    const [empRows, unitRows, bankRows] = await Promise.all([
      empIds.length > 0
        ? tx
            .select({
              empId: employees.empId,
              empCode: employees.empCode,
              empLegalFullName: employees.empLegalFullName,
              empStatutoryIdsJson: employees.empStatutoryIdsJson,
            })
            .from(employees)
            .where(
              and(
                eq(employees.empOrgId, orgId),
                inArray(employees.empId, empIds)
              )
            )
        : Promise.resolve([]),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
      // Only fetch raw bank account numbers for Global HR/Owner `bank` advice exports
      exportType === "bank" && ctx.isGlobalScope && cmpIds.length > 0
        ? tx
            .select({
              cmpId: employeeCompensation.cmpId,
              cmpBankName: employeeCompensation.cmpBankName,
              cmpBankAccountNumber: employeeCompensation.cmpBankAccountNumber,
            })
            .from(employeeCompensation)
            .where(
              and(
                eq(employeeCompensation.cmpOrgId, orgId),
                inArray(employeeCompensation.cmpId, cmpIds)
              )
            )
        : Promise.resolve([]),
    ]);

    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const bankByCmpId = new Map(bankRows.map((b) => [b.cmpId, b]));

    const exportRows: PayrollExportRow[] = [];
    for (const item of itemRows) {
      const unit = unitById.get(item.priOuId);
      if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
        continue;
      }
      const emp = empById.get(item.priEmpId);
      const bank = bankByCmpId.get(item.priCmpId);
      const ids = emp?.empStatutoryIdsJson;

      exportRows.push({
        employeeCode: emp?.empCode ?? "",
        legalFullName: emp?.empLegalFullName ?? "",
        orgUnitName: unit.ouName,
        currency: item.priCurrency,
        periodCode: period.prpCode,
        payDate: period.prpPayDate,
        sssNumber: readStatutoryIdField(ids, ["sssNumber", "sss", "SSS"]),
        philHealthNumber: readStatutoryIdField(ids, [
          "philHealthNumber",
          "philhealth",
          "PHILHEALTH",
        ]),
        pagIbigNumber: readStatutoryIdField(ids, [
          "pagIbigNumber",
          "pagibig",
          "hdmf",
          "PAGIBIG",
        ]),
        tinNumber: readStatutoryIdField(ids, ["tinNumber", "tin", "TIN"]),
        bankName:
          exportType === "bank" && ctx.isGlobalScope
            ? (bank?.cmpBankName ?? "")
            : "",
        bankAccountNumber:
          exportType === "bank" && ctx.isGlobalScope
            ? (bank?.cmpBankAccountNumber ?? "")
            : "",
        monthlyBasicCentavos: Number(item.priMonthlyBasicSnapshotCentavos),
        periodBasicCentavos: Number(item.priPeriodBasicCentavos),
        lwopDeductionCentavos: Number(item.priLwopDeductionCentavos),
        lateDeductionCentavos: Number(item.priLateDeductionCentavos),
        nsdPayCentavos: Number(item.priNsdPayCentavos),
        deMinimisCentavos: Number(item.priDeMinimisCentavos),
        taxableAllowanceCentavos: Number(item.priTaxableAllowanceCentavos),
        adjustmentsTaxableCentavos: Number(item.priAdjustmentsTaxableCentavos),
        adjustmentsNontaxableCentavos: Number(
          item.priAdjustmentsNontaxableCentavos
        ),
        adjustmentsDeductionCentavos: Number(
          item.priAdjustmentsDeductionCentavos
        ),
        grossPayCentavos: Number(item.priGrossPayCentavos),
        sssEeCentavos: Number(item.priSssEeCentavos),
        sssErCentavos: Number(item.priSssErCentavos),
        sssWispEeCentavos: Number(item.priSssWispEeCentavos),
        sssWispErCentavos: Number(item.priSssWispErCentavos),
        sssEcErCentavos: Number(item.priSssEcErCentavos),
        philhealthEeCentavos: Number(item.priPhilhealthEeCentavos),
        philhealthErCentavos: Number(item.priPhilhealthErCentavos),
        pagibigEeCentavos: Number(item.priPagibigEeCentavos),
        pagibigErCentavos: Number(item.priPagibigErCentavos),
        taxableIncomeCentavos: Number(item.priTaxableIncomeCentavos),
        withholdingTaxCentavos: Number(item.priWithholdingTaxCentavos),
        thirteenthMonthAccrualCentavos: Number(
          item.priThirteenthMonthAccrualCentavos
        ),
        totalDeductionsCentavos: Number(item.priTotalDeductionsCentavos),
        netPayCentavos: Number(item.priNetPayCentavos),
      });
    }
    exportRows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

    const csv =
      exportType === "register"
        ? buildPayrollRegisterCsv(exportRows)
        : exportType === "bank"
          ? buildBankAdviceCsv(exportRows)
          : exportType === "sss"
            ? buildSssR3Csv(exportRows)
            : exportType === "philhealth"
              ? buildPhilHealthRf1Csv(exportRows)
              : exportType === "pagibig"
                ? buildPagIbigMcrfCsv(exportRows)
                : buildBir1601CCsv(exportRows);

    const filename = `loombrace-payroll-${exportType}-${safeFileSegment(ctx.activeOrg!.orgSlug)}-${safeFileSegment(period.prpCode)}.csv`;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_CSV_EXPORTED",
      entityTable: "payroll_periods",
      entityId: prpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        prp_code: period.prpCode,
        export_type: exportType,
        row_count: exportRows.length,
        filename,
        ou_scoped: !ctx.isGlobalScope,
        summary: `Exported formula-safe payroll ${exportType.toUpperCase()} CSV for ${period.prpCode} (${exportRows.length} rows).`,
      },
    });

    return {
      csv,
      filename,
      rowCount: exportRows.length,
    };
  });
}

/**
 * `GET /api/workspace/payroll/my-payslips`: Strictly returns the signed-in
 * employee's own FINALIZED payslips + YTD 13th-month accrual.
 */
export async function listMyFinalizedPayslips(
  ctx: VerifiedSessionContext
): Promise<MyPayslipsResponseDto> {
  const { orgId } = assertPayrollTenantContext(ctx);
  if (!ctx.employee) {
    return {
      ok: true,
      year: new Date().getUTCFullYear(),
      ytdThirteenthMonthAccrualCentavos: 0,
      payslips: [],
    };
  }

  return withTenantContext(orgId, async (tx) => {
    const rows = await tx
      .select({
        priId: payrollItems.priId,
        prpId: payrollPeriods.prpId,
        prpCode: payrollPeriods.prpCode,
        prpLabel: payrollPeriods.prpLabel,
        prpPayFrequency: payrollPeriods.prpPayFrequency,
        prpStatutoryHalf: payrollPeriods.prpStatutoryHalf,
        prpCutoffStartDate: payrollPeriods.prpCutoffStartDate,
        prpCutoffEndDate: payrollPeriods.prpCutoffEndDate,
        prpPayDate: payrollPeriods.prpPayDate,
        priCurrency: payrollItems.priCurrency,
        priGrossPayCentavos: payrollItems.priGrossPayCentavos,
        priTotalDeductionsCentavos: payrollItems.priTotalDeductionsCentavos,
        priNetPayCentavos: payrollItems.priNetPayCentavos,
        priSssEeCentavos: payrollItems.priSssEeCentavos,
        priSssWispEeCentavos: payrollItems.priSssWispEeCentavos,
        priPhilhealthEeCentavos: payrollItems.priPhilhealthEeCentavos,
        priPagibigEeCentavos: payrollItems.priPagibigEeCentavos,
        priWithholdingTaxCentavos: payrollItems.priWithholdingTaxCentavos,
        priThirteenthMonthAccrualCentavos:
          payrollItems.priThirteenthMonthAccrualCentavos,
        priPayslipDocId: payrollItems.priPayslipDocId,
        priPayslipSha256: payrollItems.priPayslipSha256,
        docStorageObjectKey: employeeDocuments.docStorageObjectKey,
      })
      .from(payrollItems)
      .innerJoin(payrollPeriods, eq(payrollItems.priPrpId, payrollPeriods.prpId))
      .leftJoin(
        employeeDocuments,
        eq(payrollItems.priPayslipDocId, employeeDocuments.docId)
      )
      .where(
        and(
          eq(payrollItems.priOrgId, orgId),
          eq(payrollItems.priEmpId, ctx.employee!.empId),
          eq(payrollItems.priIsFinalized, true)
        )
      )
      .orderBy(desc(payrollPeriods.prpPayDate));

    const year =
      rows.length > 0
        ? derivePayYear(rows[0]!.prpPayDate)
        : new Date().getUTCFullYear();

    const ytdMap = await loadYtdThirteenthAccrualMap(
      tx,
      orgId,
      year,
      ctx.employee!.empId
    );

    return {
      ok: true,
      year,
      ytdThirteenthMonthAccrualCentavos: ytdMap.get(ctx.employee!.empId) ?? 0,
      payslips: rows.map((r) => ({
        priId: r.priId,
        prpId: r.prpId,
        prpCode: r.prpCode,
        prpLabel: r.prpLabel,
        prpPayFrequency: r.prpPayFrequency,
        prpStatutoryHalf: r.prpStatutoryHalf,
        prpCutoffStartDate: r.prpCutoffStartDate,
        prpCutoffEndDate: r.prpCutoffEndDate,
        prpPayDate: r.prpPayDate,
        priCurrency: r.priCurrency,
        priGrossPayCentavos: Number(r.priGrossPayCentavos),
        priTotalDeductionsCentavos: Number(r.priTotalDeductionsCentavos),
        priNetPayCentavos: Number(r.priNetPayCentavos),
        priSssEeCentavos: Number(r.priSssEeCentavos),
        priSssWispEeCentavos: Number(r.priSssWispEeCentavos),
        priPhilhealthEeCentavos: Number(r.priPhilhealthEeCentavos),
        priPagibigEeCentavos: Number(r.priPagibigEeCentavos),
        priWithholdingTaxCentavos: Number(r.priWithholdingTaxCentavos),
        priThirteenthMonthAccrualCentavos: Number(
          r.priThirteenthMonthAccrualCentavos
        ),
        priPayslipDocId: r.priPayslipDocId,
        priPayslipSha256: r.priPayslipSha256,
        hasPdf: Boolean(r.priPayslipDocId && r.docStorageObjectKey),
      })),
    };
  });
}

/**
 * `GET /api/workspace/payroll/payslips/[priId]/preview`:
 * Streams live `%PDF-1.4` bytes directly from R2 (or memory fallback) strictly
 * for the owning employee (`FINALIZED` only) or OU-scoped AAL2 HR/Owner.
 */
export async function streamPayslipPdfPreview(
  ctx: VerifiedSessionContext,
  priId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly buffer: Buffer;
  readonly fileName: string;
  readonly sha256Hex: string;
}> {
  const { orgId, memId } = assertPayrollTenantContext(ctx);
  const storage = getStorageProvider();

  const meta = await withTenantContext(orgId, async (tx) => {
    const [row] = await tx
      .select({
        priId: payrollItems.priId,
        priEmpId: payrollItems.priEmpId,
        priOuId: payrollItems.priOuId,
        priIsFinalized: payrollItems.priIsFinalized,
        priPayslipDocId: payrollItems.priPayslipDocId,
        priPayslipSha256: payrollItems.priPayslipSha256,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
        docStorageObjectKey: employeeDocuments.docStorageObjectKey,
        docFileName: employeeDocuments.docFileName,
        docStatus: employeeDocuments.docStatus,
        prpCode: payrollPeriods.prpCode,
      })
      .from(payrollItems)
      .innerJoin(payrollPeriods, eq(payrollItems.priPrpId, payrollPeriods.prpId))
      .innerJoin(orgUnits, eq(payrollItems.priOuId, orgUnits.ouId))
      .leftJoin(
        employeeDocuments,
        eq(payrollItems.priPayslipDocId, employeeDocuments.docId)
      )
      .where(and(eq(payrollItems.priOrgId, orgId), eq(payrollItems.priId, priId)))
      .limit(1);

    if (!row) {
      throw new ModuleError(
        404,
        "404_PAYSLIP_NOT_FOUND",
        "Payslip record not found."
      );
    }

    const isOwnPayslip = ctx.employee?.empId === row.priEmpId;
    if (!isOwnPayslip) {
      if (!isHrPayrollRole(ctx)) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_PAYSLIP_FORBIDDEN",
          "403 Forbidden (403_CROSS_EMPLOYEE_PAYSLIP_FORBIDDEN): You can only view your own finalized payslips."
        );
      }
      requireAal2(ctx, { forceForAll: true });
      assertOuScope(ctx, row.ouMaterializedPath);
    }

    if (
      !row.priIsFinalized ||
      !row.priPayslipDocId ||
      !row.docStorageObjectKey ||
      row.docStatus === "DISPOSED"
    ) {
      throw new ModuleError(
        403,
        "403_PAYSLIP_NOT_FINALIZED",
        "403 Forbidden (403_PAYSLIP_NOT_FINALIZED): Draft or unfinalized payslips cannot be previewed or downloaded."
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYSLIP_PDF_VIEWED",
      entityTable: "payroll_items",
      entityId: row.priId,
      ouId: row.priOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        prp_code: row.prpCode,
        doc_id: row.priPayslipDocId,
        is_self: isOwnPayslip,
        summary: `Streamed frozen payslip PDF for ${row.prpCode}.`,
      },
    });

    return {
      objectKey: row.docStorageObjectKey,
      fileName: sanitizeRfc6266Filename(
        row.docFileName ?? `payslip-${safeFileSegment(row.prpCode)}.pdf`
      ),
      expectedSha256: row.priPayslipSha256,
    };
  });

  const { buffer } = await storage.getStoredObjectBuffer(meta.objectKey);
  const actualSha256 = computeSha256Hex(buffer);

  if (meta.expectedSha256 && actualSha256 !== meta.expectedSha256) {
    throw new ModuleError(
      409,
      "409_PAYSLIP_INTEGRITY_MISMATCH",
      "Stored payslip PDF SHA-256 digest does not match the immutable payroll seal."
    );
  }

  return {
    buffer,
    fileName: meta.fileName,
    sha256Hex: actualSha256,
  };
}
