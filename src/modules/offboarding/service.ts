import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { LoombraceTx } from "@/db";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  employeeCompensation,
  payrollAdjustments,
  payrollPeriods,
} from "@/db/schema/08-payroll";
import {
  itAssets,
  offboardingCases,
  offboardingClearances,
} from "@/db/schema/10-offboarding-assets";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  assertReportingTreeScope,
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
import { computeStatutoryRetentionUntil } from "@/lib/workspace/hr-ops";
import {
  buildAssetRegisterCsv,
  buildOffboardingClearanceCsv,
  computeCoeSlaDeadline,
  computeDoleFinalPayDeadline,
  evaluateClearanceGate,
  REQUIRED_CLEARANCE_DEPARTMENTS,
  validateOffboardingTransition,
  type AssetCategory,
  type AssetStatus,
  type ClearanceDepartment,
  type ClearanceGateEvaluation,
  type ClearanceItemStatus,
  type OffboardingCaseStatus,
  type OffboardingReason,
} from "@/lib/workspace/offboarding-engine";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import { executeAtomicOffboardingKillSwitchInTx } from "@/modules/identity/service";
import { buildCoePdf } from "@/modules/offboarding/coe-pdf";
import type {
  clearFinalPaySchema,
  createAssetSchema,
  createOffboardingCaseSchema,
  executeKillSwitchSchema,
  issueCoeSchema,
  updateAssetSchema,
  updateClearanceSchema,
} from "@/modules/offboarding/schemas";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export type OffboardingWorkspaceView = "hr" | "team" | "me";

export interface ItAssetDto {
  readonly astId: string;
  readonly astAssetTag: string;
  readonly astCategory: AssetCategory;
  readonly astModelName: string;
  readonly astSerialNumber: string | null;
  readonly astStatus: AssetStatus;
  readonly astAssignedEmpId: string | null;
  readonly assignedEmpCode: string | null;
  readonly assignedEmpName: string | null;
  readonly astAssignedOuId: string | null;
  readonly assignedOuName: string;
  readonly astAssignedAt: string | null;
  readonly astReturnedAt: string | null;
  readonly astReturnCondition: string | null;
  readonly astReplacementValueCentavos: number;
  readonly astNotes: string;
  readonly astUpdatedAt: string;
}

export interface OffboardingClearanceDto {
  readonly clrId: string;
  readonly clrOfbId: string;
  readonly clrDepartment: ClearanceDepartment;
  readonly clrStatus: ClearanceItemStatus;
  readonly clrSignoffNotes: string;
  readonly clrSignedOffByUsrId: string | null;
  readonly clrSignedOffAt: string | null;
  readonly clrUpdatedAt: string;
}

export interface OffboardingCaseDto {
  readonly ofbId: string;
  readonly ofbEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empLifecycleStatus: string;
  readonly empActualStartDate: string | null;
  readonly ofbOuId: string;
  readonly empOuName: string;
  readonly ofbManagerEmpId: string | null;
  readonly managerName: string | null;
  readonly ofbSuccessorEmpId: string | null;
  readonly successorName: string | null;
  readonly ofbReason: OffboardingReason;
  readonly ofbNoticeDate: string;
  readonly ofbLastWorkingDate: string;
  readonly ofbFinalPayDueDate: string;
  readonly coeSlaDeadline: string;
  readonly ofbStatus: OffboardingCaseStatus;
  readonly ofbKillSwitchExecutedAt: string | null;
  readonly ofbFinalPayClearedAt: string | null;
  readonly ofbFinalPayPrpId: string | null;
  readonly finalPayPayrollPeriodCode: string | null;
  readonly finalPayPayrollPeriodLabel: string | null;
  readonly ofbUnreturnedAssetDeductionCentavos: number;
  readonly ofbCoeDocId: string | null;
  readonly ofbCoePdfSha256: string | null;
  readonly ofbCoeIssuedAt: string | null;
  readonly ofbExitNotes: string | null;
  readonly ofbCompletedAt: string | null;
  readonly ofbUpdatedAt: string;
  readonly clearances: readonly OffboardingClearanceDto[];
  readonly assets: readonly ItAssetDto[];
  readonly gate: ClearanceGateEvaluation;
  readonly directReportCount: number;
  readonly isSelf: boolean;
}

export interface OffboardingEmployeeOptionDto {
  readonly empId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly empLifecycleStatus: string;
  readonly directReportCount: number;
  readonly hasActiveOffboarding: boolean;
  readonly isSelf: boolean;
}

export interface OffboardingOrgUnitOptionDto {
  readonly ouId: string;
  readonly ouName: string;
  readonly ouMaterializedPath: string;
}

export interface OpenPayrollPeriodOptionDto {
  readonly prpId: string;
  readonly prpCode: string;
  readonly prpLabel: string;
  readonly prpPayDate: string;
  readonly prpStatus: "DRAFT" | "COMPUTED";
}

export interface OffboardingWorkspaceStateDto {
  readonly view: OffboardingWorkspaceView;
  readonly actor: {
    readonly empId: string | null;
    readonly memId: string;
    readonly roleCode: string;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
    readonly canManageOffboarding: boolean;
    readonly canExecuteKillSwitch: boolean;
    readonly primaryOuId: string;
    readonly primaryOuPath: string;
    readonly primaryOuName: string;
  };
  readonly kpis: {
    readonly activeCases: number;
    readonly pendingClearances: number;
    readonly clearedForFinalPay: number;
    readonly completedCases: number;
    readonly openAssets: number;
    readonly lostAssets: number;
  };
  readonly cases: readonly OffboardingCaseDto[];
  readonly assets: readonly ItAssetDto[];
  readonly openPayrollPeriods: readonly OpenPayrollPeriodOptionDto[];
  readonly employees: readonly OffboardingEmployeeOptionDto[];
  readonly orgUnits: readonly OffboardingOrgUnitOptionDto[];
}

function assertOffboardingTenantContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant offboarding or IT asset records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts have zero access to offboarding or IT asset records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for offboarding operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function isHrOffboardingRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "ORG_OWNER" ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
    ctx.capabilities.has("offboarding.revoke.execute")
  );
}

function isManagerOffboardingRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "PEOPLE_MANAGER" ||
    ctx.capabilities.has("team.floor.view")
  );
}

function assertHrOffboardingAdmin(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const tenant = assertOffboardingTenantContext(ctx);
  if (!isHrOffboardingRole(ctx)) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} lacks HR offboarding administration authority.`
    );
  }
  requireAal2(ctx, { forceForAll: true });
  return tenant;
}

function assertOffboardingNotSelf(
  ctx: VerifiedSessionContext,
  targetEmp: { readonly empId: string; readonly empMemId: string | null }
): void {
  if (ctx.employee?.empId && ctx.employee.empId === targetEmp.empId) {
    throw new AuthzError(
      403,
      "403_SELF_APPROVAL_BLOCKED",
      "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks acting on your own offboarding case, clearances, or COE."
    );
  }
  if (targetEmp.empMemId) {
    assertNotSelfApproval(ctx, targetEmp.empMemId);
  }
}

async function assertOffboardingEntitlementAccess(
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
  if (overrides.offboarding_enabled === false) {
    throw new ModuleError(
      403,
      "403_FEATURE_DISABLED_BY_ENTITLEMENT",
      "Offboarding & IT asset custody is disabled by this organization's active entitlement overrides."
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

function safeFileSegment(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 48) || "item";
}

function buildAssetDto(
  row: typeof itAssets.$inferSelect,
  empById: Map<string, { empId: string; empCode: string; empLegalFullName: string; empOuId: string }>,
  unitById: Map<string, { ouId: string; ouName: string; ouMaterializedPath: string }>
): ItAssetDto {
  const emp = row.astAssignedEmpId ? empById.get(row.astAssignedEmpId) : undefined;
  const ouId = row.astAssignedOuId ?? emp?.empOuId ?? null;
  const unit = ouId ? unitById.get(ouId) : undefined;
  return {
    astId: row.astId,
    astAssetTag: row.astAssetTag,
    astCategory: row.astCategory,
    astModelName: row.astModelName,
    astSerialNumber: row.astSerialNumber,
    astStatus: row.astStatus,
    astAssignedEmpId: row.astAssignedEmpId,
    assignedEmpCode: emp?.empCode ?? null,
    assignedEmpName: emp?.empLegalFullName ?? null,
    astAssignedOuId: ouId,
    assignedOuName: unit?.ouName ?? "Unassigned",
    astAssignedAt: row.astAssignedAt ? row.astAssignedAt.toISOString() : null,
    astReturnedAt: row.astReturnedAt ? row.astReturnedAt.toISOString() : null,
    astReturnCondition: row.astReturnCondition,
    astReplacementValueCentavos: Number(row.astReplacementValueCentavos),
    astNotes: row.astNotes,
    astUpdatedAt: row.astUpdatedAt.toISOString(),
  };
}

function buildClearanceDto(
  row: typeof offboardingClearances.$inferSelect
): OffboardingClearanceDto {
  return {
    clrId: row.clrId,
    clrOfbId: row.clrOfbId,
    clrDepartment: row.clrDepartment,
    clrStatus: row.clrStatus,
    clrSignoffNotes: row.clrSignoffNotes,
    clrSignedOffByUsrId: row.clrSignedOffByUsrId,
    clrSignedOffAt: row.clrSignedOffAt ? row.clrSignedOffAt.toISOString() : null,
    clrUpdatedAt: row.clrUpdatedAt.toISOString(),
  };
}

/**
 * `GET /api/workspace/offboarding/state?view=hr|team|me`
 */
export async function getOffboardingWorkspaceState(
  ctx: VerifiedSessionContext,
  options?: { readonly view?: OffboardingWorkspaceView }
): Promise<OffboardingWorkspaceStateDto> {
  const tenant = assertOffboardingTenantContext(ctx);
  const { orgId, memId } = tenant;

  const isHr = isHrOffboardingRole(ctx);
  const isMgr = isManagerOffboardingRole(ctx);

  let resolvedView: OffboardingWorkspaceView =
    options?.view ?? (isHr ? "hr" : isMgr ? "team" : "me");

  if (resolvedView === "hr") {
    if (!isHr) {
      throw new AuthzError(
        403,
        "403_ROUTE_FORBIDDEN",
        `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} lacks HR offboarding administration authority.`
      );
    }
    requireAal2(ctx, { forceForAll: true });
  } else if (resolvedView === "team") {
    if (!isHr && !isMgr) {
      throw new AuthzError(
        403,
        "403_ROUTE_FORBIDDEN",
        `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} lacks team supervision authority.`
      );
    }
    if (isHr) {
      requireAal2(ctx, { forceForAll: true });
    }
  } else {
    resolvedView = "me";
  }

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "READ");

    const [unitRows, empRows, assetRows, caseRows, clrRows, periodRows] =
      await Promise.all([
        tx
          .select({
            ouId: orgUnits.ouId,
            ouName: orgUnits.ouName,
            ouMaterializedPath: orgUnits.ouMaterializedPath,
            ouArchivedAt: orgUnits.ouArchivedAt,
          })
          .from(orgUnits)
          .where(eq(orgUnits.ouOrgId, orgId))
          .orderBy(asc(orgUnits.ouMaterializedPath)),
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
            empOuId: employees.empOuId,
            empMemId: employees.empMemId,
            empReportsToEmpId: employees.empReportsToEmpId,
            empLifecycleStatus: employees.empLifecycleStatus,
            empActualStartDate: employees.empActualStartDate,
          })
          .from(employees)
          .where(eq(employees.empOrgId, orgId))
          .orderBy(asc(employees.empCode)),
        tx
          .select()
          .from(itAssets)
          .where(eq(itAssets.astOrgId, orgId))
          .orderBy(asc(itAssets.astAssetTag)),
        tx
          .select()
          .from(offboardingCases)
          .where(eq(offboardingCases.ofbOrgId, orgId))
          .orderBy(desc(offboardingCases.ofbUpdatedAt)),
        tx
          .select()
          .from(offboardingClearances)
          .where(eq(offboardingClearances.clrOrgId, orgId)),
        resolvedView === "hr"
          ? tx
              .select({
                prpId: payrollPeriods.prpId,
                prpCode: payrollPeriods.prpCode,
                prpLabel: payrollPeriods.prpLabel,
                prpPayDate: payrollPeriods.prpPayDate,
                prpStatus: payrollPeriods.prpStatus,
              })
              .from(payrollPeriods)
              .where(eq(payrollPeriods.prpOrgId, orgId))
              .orderBy(desc(payrollPeriods.prpPayDate))
          : Promise.resolve([]),
      ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const periodById = new Map(periodRows.map((p) => [p.prpId, p]));

    const directReportCountByMgr = new Map<string, number>();
    for (const emp of empRows) {
      if (
        emp.empReportsToEmpId &&
        emp.empLifecycleStatus !== "TERMINATED"
      ) {
        directReportCountByMgr.set(
          emp.empReportsToEmpId,
          (directReportCountByMgr.get(emp.empReportsToEmpId) ?? 0) + 1
        );
      }
    }

    const reportingTreeSet = new Set(
      ctx.memberContext?.reportingTreeEmpIds ?? []
    );

    const isCaseInView = (row: typeof offboardingCases.$inferSelect): boolean => {
      if (resolvedView === "me") {
        return Boolean(ctx.employee?.empId && row.ofbEmpId === ctx.employee.empId);
      }
      if (resolvedView === "team") {
        if (ctx.isGlobalScope) return true;
        if (ctx.isOuScopedHr) {
          return isWithinOuScopeBoolean(
            ctx,
            unitById.get(row.ofbOuId)?.ouMaterializedPath
          );
        }
        // Strictly reporting-tree subordinates (or departed direct report whose snapshot manager is caller)
        if (reportingTreeSet.has(row.ofbEmpId)) return true;
        if (ctx.employee?.empId && row.ofbManagerEmpId === ctx.employee.empId) {
          return true;
        }
        return false;
      }
      // HR view: strictly OU-scoped (Global sees all, Scoped HRBP sees assigned OU subtree)
      return isWithinOuScopeBoolean(
        ctx,
        unitById.get(row.ofbOuId)?.ouMaterializedPath
      );
    };

    const isAssetInView = (row: typeof itAssets.$inferSelect): boolean => {
      if (resolvedView === "me") {
        return Boolean(
          ctx.employee?.empId && row.astAssignedEmpId === ctx.employee.empId
        );
      }
      if (resolvedView === "team") {
        if (ctx.isGlobalScope) return true;
        if (ctx.isOuScopedHr) {
          const ouId =
            row.astAssignedOuId ??
            (row.astAssignedEmpId ? empById.get(row.astAssignedEmpId)?.empOuId : null);
          return isWithinOuScopeBoolean(
            ctx,
            ouId ? unitById.get(ouId)?.ouMaterializedPath : null
          );
        }
        if (!row.astAssignedEmpId) return false;
        if (reportingTreeSet.has(row.astAssignedEmpId)) return true;
        return false;
      }
      const ouId =
        row.astAssignedOuId ??
        (row.astAssignedEmpId ? empById.get(row.astAssignedEmpId)?.empOuId : null);
      return isWithinOuScopeBoolean(
        ctx,
        ouId ? unitById.get(ouId)?.ouMaterializedPath : null
      );
    };

    const allAssetDtos = assetRows.map((row) =>
      buildAssetDto(row, empById, unitById)
    );
    const scopedAssets = assetRows
      .filter(isAssetInView)
      .map((row) => buildAssetDto(row, empById, unitById));

    const assetsByEmpId = new Map<string, ItAssetDto[]>();
    for (const asset of allAssetDtos) {
      if (!asset.astAssignedEmpId) continue;
      const list = assetsByEmpId.get(asset.astAssignedEmpId) ?? [];
      list.push(asset);
      assetsByEmpId.set(asset.astAssignedEmpId, list);
    }

    const clearancesByCaseId = new Map<string, OffboardingClearanceDto[]>();
    for (const clr of clrRows) {
      const list = clearancesByCaseId.get(clr.clrOfbId) ?? [];
      list.push(buildClearanceDto(clr));
      clearancesByCaseId.set(clr.clrOfbId, list);
    }

    const activeOffbEmpIds = new Set<string>();
    for (const c of caseRows) {
      if (c.ofbStatus !== "CANCELLED") {
        activeOffbEmpIds.add(c.ofbEmpId);
      }
    }

    const scopedCases: OffboardingCaseDto[] = caseRows
      .filter(isCaseInView)
      .map((row) => {
        const emp = empById.get(row.ofbEmpId);
        const unit = unitById.get(row.ofbOuId);
        const mgr = row.ofbManagerEmpId
          ? empById.get(row.ofbManagerEmpId)
          : undefined;
        const succ = row.ofbSuccessorEmpId
          ? empById.get(row.ofbSuccessorEmpId)
          : undefined;
        const period = row.ofbFinalPayPrpId
          ? periodById.get(row.ofbFinalPayPrpId)
          : undefined;
        const empAssets = assetsByEmpId.get(row.ofbEmpId) ?? [];
        const caseClearances = (clearancesByCaseId.get(row.ofbId) ?? []).sort(
          (a, b) =>
            REQUIRED_CLEARANCE_DEPARTMENTS.indexOf(a.clrDepartment) -
            REQUIRED_CLEARANCE_DEPARTMENTS.indexOf(b.clrDepartment)
        );
        const gate = evaluateClearanceGate(caseClearances, empAssets);

        return {
          ofbId: row.ofbId,
          ofbEmpId: row.ofbEmpId,
          empCode: emp?.empCode ?? "—",
          empLegalFullName: emp?.empLegalFullName ?? "Former Employee",
          empLifecycleStatus: emp?.empLifecycleStatus ?? "TERMINATED",
          empActualStartDate: emp?.empActualStartDate ?? null,
          ofbOuId: row.ofbOuId,
          empOuName: unit?.ouName ?? "Headquarters",
          ofbManagerEmpId: row.ofbManagerEmpId,
          managerName: mgr?.empLegalFullName ?? null,
          ofbSuccessorEmpId: row.ofbSuccessorEmpId,
          successorName: succ?.empLegalFullName ?? null,
          ofbReason: row.ofbReason,
          ofbNoticeDate: row.ofbNoticeDate,
          ofbLastWorkingDate: row.ofbLastWorkingDate,
          ofbFinalPayDueDate: row.ofbFinalPayDueDate,
          coeSlaDeadline: computeCoeSlaDeadline(row.ofbLastWorkingDate),
          ofbStatus: row.ofbStatus,
          ofbKillSwitchExecutedAt: row.ofbKillSwitchExecutedAt
            ? row.ofbKillSwitchExecutedAt.toISOString()
            : null,
          ofbFinalPayClearedAt: row.ofbFinalPayClearedAt
            ? row.ofbFinalPayClearedAt.toISOString()
            : null,
          ofbFinalPayPrpId: row.ofbFinalPayPrpId,
          finalPayPayrollPeriodCode: period?.prpCode ?? null,
          finalPayPayrollPeriodLabel: period?.prpLabel ?? null,
          ofbUnreturnedAssetDeductionCentavos: Number(
            row.ofbUnreturnedAssetDeductionCentavos
          ),
          ofbCoeDocId: row.ofbCoeDocId,
          ofbCoePdfSha256: row.ofbCoePdfSha256,
          ofbCoeIssuedAt: row.ofbCoeIssuedAt
            ? row.ofbCoeIssuedAt.toISOString()
            : null,
          ofbExitNotes: row.ofbExitNotes,
          ofbCompletedAt: row.ofbCompletedAt
            ? row.ofbCompletedAt.toISOString()
            : null,
          ofbUpdatedAt: row.ofbUpdatedAt.toISOString(),
          clearances: caseClearances,
          assets: empAssets,
          gate,
          directReportCount: directReportCountByMgr.get(row.ofbEmpId) ?? 0,
          isSelf: Boolean(
            ctx.employee?.empId && ctx.employee.empId === row.ofbEmpId
          ),
        };
      });

    const openPayrollPeriods: OpenPayrollPeriodOptionDto[] = periodRows
      .filter((p) => p.prpStatus === "DRAFT" || p.prpStatus === "COMPUTED")
      .map((p) => ({
        prpId: p.prpId,
        prpCode: p.prpCode,
        prpLabel: p.prpLabel,
        prpPayDate: p.prpPayDate,
        prpStatus: p.prpStatus as "DRAFT" | "COMPUTED",
      }));

    const scopedEmployeeOptions: OffboardingEmployeeOptionDto[] =
      resolvedView === "hr"
        ? empRows
            .filter((e) => {
              const u = unitById.get(e.empOuId);
              return Boolean(u && isWithinOuScopeBoolean(ctx, u.ouMaterializedPath));
            })
            .map((e) => ({
              empId: e.empId,
              empCode: e.empCode,
              empLegalFullName: e.empLegalFullName,
              empOuId: e.empOuId,
              empOuName: unitById.get(e.empOuId)?.ouName ?? "Headquarters",
              empLifecycleStatus: e.empLifecycleStatus,
              directReportCount: directReportCountByMgr.get(e.empId) ?? 0,
              hasActiveOffboarding: activeOffbEmpIds.has(e.empId),
              isSelf: Boolean(ctx.employee?.empId === e.empId),
            }))
        : [];

    const scopedOrgUnits: OffboardingOrgUnitOptionDto[] =
      resolvedView === "hr"
        ? unitRows
            .filter(
              (u) =>
                u.ouArchivedAt === null &&
                isWithinOuScopeBoolean(ctx, u.ouMaterializedPath)
            )
            .map((u) => ({
              ouId: u.ouId,
              ouName: u.ouName,
              ouMaterializedPath: u.ouMaterializedPath,
            }))
        : [];

    const activeCases = scopedCases.filter(
      (c) => c.ofbStatus === "INITIATED" || c.ofbStatus === "IN_CLEARANCE"
    ).length;
    const pendingClearances = scopedCases.reduce(
      (sum, c) =>
        c.ofbStatus === "CANCELLED" || c.ofbStatus === "COMPLETED"
          ? sum
          : sum +
            c.clearances.filter(
              (item) =>
                item.clrStatus === "PENDING" || item.clrStatus === "BLOCKED"
            ).length,
      0
    );
    const clearedForFinalPay = scopedCases.filter(
      (c) => c.ofbStatus === "CLEARED_FOR_FINAL_PAY"
    ).length;
    const completedCases = scopedCases.filter(
      (c) => c.ofbStatus === "COMPLETED"
    ).length;
    const openAssets = scopedAssets.filter(
      (a) => a.astStatus === "ASSIGNED" || a.astStatus === "RETURN_PENDING"
    ).length;
    const lostAssets = scopedAssets.filter(
      (a) => a.astStatus === "LOST_OR_DAMAGED"
    ).length;

    return {
      view: resolvedView,
      actor: {
        empId: ctx.employee?.empId ?? null,
        memId,
        roleCode: ctx.roleCode,
        isGlobalScope: ctx.isGlobalScope,
        isOuScopedHr: ctx.isOuScopedHr,
        canManageOffboarding: isHr,
        canExecuteKillSwitch:
          isHr && ctx.capabilities.has("offboarding.revoke.execute"),
        primaryOuId: ctx.memberContext?.primaryOuId ?? "",
        primaryOuPath: ctx.memberContext?.primaryOuPath ?? "/",
        primaryOuName: ctx.memberContext?.primaryOuName ?? "Organization",
      },
      kpis: {
        activeCases,
        pendingClearances,
        clearedForFinalPay,
        completedCases,
        openAssets,
        lostAssets,
      },
      cases: scopedCases,
      assets: scopedAssets,
      openPayrollPeriods,
      employees: scopedEmployeeOptions,
      orgUnits: scopedOrgUnits,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/assets`
 */
export async function createItAsset(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createAssetSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly asset: ItAssetDto; readonly message: string }> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [unitRows, empRows] = await Promise.all([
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
        })
        .from(employees)
        .where(eq(employees.empOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));

    const status = input.status;
    let assignedEmpId: string | null = input.assignedEmpId ?? null;
    let assignedOuId: string | null =
      input.assignedOuId ?? ctx.memberContext?.primaryOuId ?? null;
    let assignedAt: Date | null = null;

    if (status === "ASSIGNED" || status === "RETURN_PENDING") {
      if (!assignedEmpId) {
        throw new ModuleError(
          422,
          "422_ASSIGNEE_REQUIRED",
          "Select an employee when registering an asset as ASSIGNED or RETURN_PENDING."
        );
      }
      const emp = empById.get(assignedEmpId);
      if (!emp) {
        throw new ModuleError(
          404,
          "404_EMPLOYEE_NOT_FOUND",
          "Assigned employee not found in this organization."
        );
      }
      const empUnit = unitById.get(emp.empOuId);
      if (!empUnit) {
        throw new ModuleError(404, "404_OU_NOT_FOUND", "Employee OU not found.");
      }
      assertOuScope(ctx, empUnit.ouMaterializedPath);
      assignedOuId = emp.empOuId;
      assignedAt = new Date();
    } else if (status === "AVAILABLE" || status === "RETURNED" || status === "RETIRED") {
      assignedEmpId = null;
      if (assignedOuId) {
        const unit = unitById.get(assignedOuId);
        if (!unit) {
          throw new ModuleError(404, "404_OU_NOT_FOUND", "Target OU not found.");
        }
        assertOuScope(ctx, unit.ouMaterializedPath);
      }
    } else if (status === "LOST_OR_DAMAGED" && assignedEmpId) {
      const emp = empById.get(assignedEmpId);
      if (!emp) {
        throw new ModuleError(404, "404_EMPLOYEE_NOT_FOUND", "Employee not found.");
      }
      const empUnit = unitById.get(emp.empOuId);
      if (empUnit) assertOuScope(ctx, empUnit.ouMaterializedPath);
      assignedOuId = emp.empOuId;
    }

    if (assignedOuId) {
      const resolvedUnit = unitById.get(assignedOuId);
      if (resolvedUnit) {
        assertOuScope(ctx, resolvedUnit.ouMaterializedPath);
      }
    }

    const [created] = await tx
      .insert(itAssets)
      .values({
        astOrgId: orgId,
        astAssetTag: input.assetTag.toUpperCase(),
        astCategory: input.category,
        astModelName: input.modelName,
        astSerialNumber: input.serialNumber?.trim() || null,
        astStatus: status,
        astAssignedEmpId: assignedEmpId,
        astAssignedOuId: assignedOuId,
        astAssignedAt: assignedAt,
        astReplacementValueCentavos: input.replacementValueCentavos,
        astNotes: input.notes,
        astCreatedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "IT_ASSET_REGISTERED",
      entityTable: "it_assets",
      entityId: created.astId,
      ouId: assignedOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        ast_asset_tag: created.astAssetTag,
        ast_category: created.astCategory,
        ast_status: created.astStatus,
        ast_assigned_emp_id: created.astAssignedEmpId,
        ast_replacement_value_centavos: Number(
          created.astReplacementValueCentavos
        ),
        summary: `Registered IT asset ${created.astAssetTag} (${created.astModelName}).`,
      },
    });

    return {
      ok: true as const,
      asset: buildAssetDto(created, empById, unitById),
      message: `Registered IT asset ${created.astAssetTag}.`,
    };
  });
}

/**
 * `PATCH /api/workspace/offboarding/assets/[astId]`
 * Precision Check #3: preserves `ast_assigned_emp_id` and `ast_assigned_ou_id`
 * when transitioning an assigned asset to `LOST_OR_DAMAGED` so clearance
 * deduction attribution and Scoped HRBP OU filtering remain intact.
 */
export async function updateItAsset(
  ctx: VerifiedSessionContext,
  astId: string,
  input: z.infer<typeof updateAssetSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly asset: ItAssetDto; readonly message: string }> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existing] = await tx
      .select()
      .from(itAssets)
      .where(and(eq(itAssets.astOrgId, orgId), eq(itAssets.astId, astId)))
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_ASSET_NOT_FOUND",
        "IT asset not found in this organization."
      );
    }

    const [unitRows, empRows] = await Promise.all([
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
        })
        .from(employees)
        .where(eq(employees.empOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));

    const existingEmpOuId = existing.astAssignedEmpId
      ? empById.get(existing.astAssignedEmpId)?.empOuId ?? null
      : null;
    const currentOuId = existing.astAssignedOuId ?? existingEmpOuId;
    const currentOu = currentOuId ? unitById.get(currentOuId) : undefined;
    assertOuScope(ctx, currentOu?.ouMaterializedPath ?? "");

    const nextStatus: AssetStatus = input.status ?? existing.astStatus;
    let nextAssignedEmpId: string | null = existing.astAssignedEmpId;
    let nextAssignedOuId: string | null = currentOuId;
    let nextAssignedAt: Date | null = existing.astAssignedAt;
    let nextReturnedAt: Date | null = existing.astReturnedAt;

    if (nextStatus === "ASSIGNED" || nextStatus === "RETURN_PENDING") {
      const targetEmpId =
        input.assignedEmpId !== undefined
          ? input.assignedEmpId
          : existing.astAssignedEmpId;
      if (!targetEmpId) {
        throw new ModuleError(
          422,
          "422_ASSIGNEE_REQUIRED",
          "Assign an employee before marking this asset as ASSIGNED or RETURN_PENDING."
        );
      }
      const targetEmp = empById.get(targetEmpId);
      if (!targetEmp) {
        throw new ModuleError(
          404,
          "404_EMPLOYEE_NOT_FOUND",
          "Assigned employee not found."
        );
      }
      const targetOu = unitById.get(targetEmp.empOuId);
      assertOuScope(ctx, targetOu?.ouMaterializedPath ?? "");
      nextAssignedEmpId = targetEmp.empId;
      nextAssignedOuId = targetEmp.empOuId;
      if (!existing.astAssignedAt || targetEmpId !== existing.astAssignedEmpId) {
        nextAssignedAt = new Date();
      }
    } else if (nextStatus === "LOST_OR_DAMAGED") {
      // Preserve assignee & OU attribution unless caller explicitly changes them
      nextAssignedEmpId =
        input.assignedEmpId !== undefined
          ? input.assignedEmpId
          : existing.astAssignedEmpId;
      if (nextAssignedEmpId) {
        const attributedEmp = empById.get(nextAssignedEmpId);
        if (!attributedEmp) {
          throw new ModuleError(
            404,
            "404_EMPLOYEE_NOT_FOUND",
            "Attributed employee not found."
          );
        }
        const attrOu = unitById.get(attributedEmp.empOuId);
        assertOuScope(ctx, attrOu?.ouMaterializedPath ?? "");
        nextAssignedOuId = attributedEmp.empOuId;
      } else if (input.assignedOuId !== undefined) {
        nextAssignedOuId = input.assignedOuId;
      }
    } else if (nextStatus === "RETURNED") {
      nextAssignedEmpId = null;
      nextReturnedAt = new Date();
      if (input.assignedOuId !== undefined) {
        nextAssignedOuId = input.assignedOuId;
      }
    } else if (nextStatus === "AVAILABLE" || nextStatus === "RETIRED") {
      nextAssignedEmpId = null;
      if (input.assignedOuId !== undefined) {
        nextAssignedOuId = input.assignedOuId;
      }
    }

    if (nextAssignedOuId) {
      const nextOu = unitById.get(nextAssignedOuId);
      if (!nextOu) {
        throw new ModuleError(404, "404_OU_NOT_FOUND", "Target OU not found.");
      }
      assertOuScope(ctx, nextOu.ouMaterializedPath);
    }

    const [updated] = await tx
      .update(itAssets)
      .set({
        astModelName: input.modelName ?? existing.astModelName,
        astSerialNumber:
          input.serialNumber !== undefined
            ? input.serialNumber?.trim() || null
            : existing.astSerialNumber,
        astStatus: nextStatus,
        astAssignedEmpId: nextAssignedEmpId,
        astAssignedOuId: nextAssignedOuId,
        astAssignedAt: nextAssignedAt,
        astReturnedAt: nextReturnedAt,
        astReturnCondition:
          input.returnCondition !== undefined
            ? input.returnCondition?.trim() || null
            : existing.astReturnCondition,
        astReplacementValueCentavos:
          input.replacementValueCentavos ??
          Number(existing.astReplacementValueCentavos),
        astNotes: input.notes ?? existing.astNotes,
        astUpdatedAt: sql`now()`,
      })
      .where(eq(itAssets.astId, existing.astId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "IT_ASSET_UPDATED",
      entityTable: "it_assets",
      entityId: updated.astId,
      ouId: updated.astAssignedOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ast_status: existing.astStatus,
        ast_assigned_emp_id: existing.astAssignedEmpId,
        ast_replacement_value_centavos: Number(
          existing.astReplacementValueCentavos
        ),
      },
      afterJson: {
        ast_status: updated.astStatus,
        ast_assigned_emp_id: updated.astAssignedEmpId,
        ast_replacement_value_centavos: Number(
          updated.astReplacementValueCentavos
        ),
        ast_return_condition: updated.astReturnCondition,
        summary: `Updated IT asset ${updated.astAssetTag} to ${updated.astStatus}.`,
      },
    });

    return {
      ok: true as const,
      asset: buildAssetDto(updated, empById, unitById),
      message: `Updated IT asset ${updated.astAssetTag} (${updated.astStatus}).`,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/cases`
 */
export async function createOffboardingCase(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createOffboardingCaseSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly ofbId: string; readonly message: string }> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  if (input.lastWorkingDate < input.noticeDate) {
    throw new ModuleError(
      422,
      "422_INVALID_OFFBOARDING_DATES",
      "Last working date cannot be earlier than the notice date."
    );
  }

  const finalPayDueDate = computeDoleFinalPayDeadline(input.lastWorkingDate);

  const result = await withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [targetEmp] = await tx
      .select({
        empId: employees.empId,
        empCode: employees.empCode,
        empLegalFullName: employees.empLegalFullName,
        empOuId: employees.empOuId,
        empMemId: employees.empMemId,
        empReportsToEmpId: employees.empReportsToEmpId,
        empWorkEmail: employees.empWorkEmail,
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
        "Employee record not found in this organization."
      );
    }

    assertOuScope(ctx, targetEmp.ouMaterializedPath);
    assertOffboardingNotSelf(ctx, {
      empId: targetEmp.empId,
      empMemId: targetEmp.empMemId,
    });

    const [existingActive] = await tx
      .select({ ofbId: offboardingCases.ofbId })
      .from(offboardingCases)
      .where(
        and(
          eq(offboardingCases.ofbOrgId, orgId),
          eq(offboardingCases.ofbEmpId, targetEmp.empId),
          ne(offboardingCases.ofbStatus, "CANCELLED")
        )
      )
      .limit(1);

    if (existingActive) {
      throw new ModuleError(
        409,
        "409_ACTIVE_OFFBOARDING_EXISTS",
        `An offboarding case already exists for ${targetEmp.empLegalFullName}.`
      );
    }

    let successorEmpId: string | null = input.successorEmpId ?? null;
    if (successorEmpId) {
      if (successorEmpId === targetEmp.empId) {
        throw new ModuleError(
          422,
          "422_INVALID_SUCCESSOR",
          "Successor manager cannot be the departing employee."
        );
      }
      const [succ] = await tx
        .select({
          empId: employees.empId,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empId, successorEmpId)
          )
        )
        .limit(1);
      if (!succ || succ.empLifecycleStatus !== "ACTIVE") {
        throw new ModuleError(
          422,
          "422_INVALID_SUCCESSOR",
          "Successor manager must be an active employee in this organization."
        );
      }
      successorEmpId = succ.empId;
    }

    const [created] = await tx
      .insert(offboardingCases)
      .values({
        ofbOrgId: orgId,
        ofbEmpId: targetEmp.empId,
        ofbOuId: targetEmp.empOuId,
        ofbManagerEmpId: targetEmp.empReportsToEmpId,
        ofbSuccessorEmpId: successorEmpId,
        ofbReason: input.reason,
        ofbNoticeDate: input.noticeDate,
        ofbLastWorkingDate: input.lastWorkingDate,
        ofbFinalPayDueDate: finalPayDueDate,
        ofbStatus: "INITIATED",
        ofbExitNotes: input.exitNotes?.trim() || null,
        ofbCreatedByUsrId: ctx.user.id,
      })
      .returning();

    await tx.insert(offboardingClearances).values(
      REQUIRED_CLEARANCE_DEPARTMENTS.map((dept) => ({
        clrOrgId: orgId,
        clrOfbId: created.ofbId,
        clrEmpId: targetEmp.empId,
        clrOuId: targetEmp.empOuId,
        clrDepartment: dept,
        clrStatus: "PENDING" as const,
        clrSignoffNotes: "",
      }))
    );

    const flippedAssets = await tx
      .update(itAssets)
      .set({ astStatus: "RETURN_PENDING", astUpdatedAt: sql`now()` })
      .where(
        and(
          eq(itAssets.astOrgId, orgId),
          eq(itAssets.astAssignedEmpId, targetEmp.empId),
          eq(itAssets.astStatus, "ASSIGNED")
        )
      )
      .returning({ astId: itAssets.astId });

    // Strictly non-PII / non-adverse outbox notice
    await enqueueOutboxJob(tx, {
      orgId,
      jobType: "OFFBOARDING_CLEARANCE_INITIATED_NOTICE",
      idempotencyKey: `offboarding-initiated:${created.ofbId}`,
      payloadJson: {
        recipientEmail: targetEmp.empWorkEmail ?? undefined,
        caseId: created.ofbId,
        empCode: targetEmp.empCode,
        lastWorkingDate: created.ofbLastWorkingDate,
        finalPayDueDate: created.ofbFinalPayDueDate,
        summary: `Exit clearance checklist initiated for ${targetEmp.empCode}. Statutory final-pay deadline: ${created.ofbFinalPayDueDate}.`,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_CASE_INITIATED",
      entityTable: "offboarding_cases",
      entityId: created.ofbId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        emp_code: targetEmp.empCode,
        ofb_reason: created.ofbReason,
        ofb_notice_date: created.ofbNoticeDate,
        ofb_last_working_date: created.ofbLastWorkingDate,
        ofb_final_pay_due_date: created.ofbFinalPayDueDate,
        assets_flagged_return_pending: flippedAssets.length,
        summary: `Initiated structured offboarding case for ${targetEmp.empCode} (${flippedAssets.length} asset(s) marked RETURN_PENDING).`,
      },
    });

    return {
      ofbId: created.ofbId,
      empLegalFullName: targetEmp.empLegalFullName,
      flippedAssetCount: flippedAssets.length,
    };
  });

  await dispatchConsoleOutboxJobs(orgId, { maxBatch: 5 }).catch(() => {});

  return {
    ok: true,
    ofbId: result.ofbId,
    message: `Initiated exit clearance for ${result.empLegalFullName} (${result.flippedAssetCount} asset(s) marked Return Pending).`,
  };
}

/**
 * `PATCH /api/workspace/offboarding/cases/[ofbId]/clearances/[department]`
 */
export async function updateOffboardingClearance(
  ctx: VerifiedSessionContext,
  ofbId: string,
  department: ClearanceDepartment,
  input: z.infer<typeof updateClearanceSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly clearance: OffboardingClearanceDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertOffboardingTenantContext(ctx);
  const isHr = isHrOffboardingRole(ctx);
  const isMgr = isManagerOffboardingRole(ctx);

  if (!isHr && !isMgr) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} cannot sign off exit clearances.`
    );
  }
  if (isHr) {
    requireAal2(ctx, { forceForAll: true });
  }

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT ofb_id, ofb_emp_id, ofb_ou_id, ofb_manager_emp_id, ofb_status
      FROM public.offboarding_cases
      WHERE ofb_org_id = ${orgId}::uuid
        AND ofb_id = ${ofbId}::uuid
      FOR UPDATE
    `);

    const caseRow = (
      lockedRows as unknown as Array<{
        ofb_id?: string;
        ofb_emp_id?: string;
        ofb_ou_id?: string;
        ofb_manager_emp_id?: string | null;
        ofb_status?: OffboardingCaseStatus;
      }>
    )[0];

    if (!caseRow || !caseRow.ofb_id || !caseRow.ofb_emp_id || !caseRow.ofb_ou_id) {
      throw new ModuleError(
        404,
        "404_OFFBOARDING_CASE_NOT_FOUND",
        "Offboarding case not found."
      );
    }

    if (caseRow.ofb_status === "COMPLETED") {
      throw new ModuleError(
        405,
        "405_OFFBOARDING_COMPLETED_IMMUTABLE",
        "405 Method Not Allowed (405_OFFBOARDING_COMPLETED_IMMUTABLE): Clearances on a completed offboarding case cannot be modified."
      );
    }
    if (caseRow.ofb_status === "CANCELLED") {
      throw new ModuleError(
        409,
        "409_OFFBOARDING_CASE_CLOSED",
        "Clearances cannot be modified on a cancelled offboarding case."
      );
    }

    const [[targetEmp], [caseOu]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empMemId: employees.empMemId,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(eq(employees.empId, caseRow.ofb_emp_id))
        .limit(1),
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, caseRow.ofb_ou_id))
        .limit(1),
    ]);

    if (!targetEmp) {
      throw new ModuleError(404, "404_EMPLOYEE_NOT_FOUND", "Employee not found.");
    }

    assertOffboardingNotSelf(ctx, {
      empId: targetEmp.empId,
      empMemId: targetEmp.empMemId,
    });

    if (isHr) {
      assertOuScope(ctx, caseOu?.ouMaterializedPath ?? "");
    } else {
      // PEOPLE_MANAGER strictly limited to MANAGER_HANDOVER on reporting-tree subordinates
      if (department !== "MANAGER_HANDOVER") {
        throw new ModuleError(
          403,
          "403_CLEARANCE_DEPARTMENT_FORBIDDEN",
          `403 Forbidden (403_CLEARANCE_DEPARTMENT_FORBIDDEN): People Managers may sign off only MANAGER_HANDOVER clearance (not ${department}).`
        );
      }

      if (targetEmp.empLifecycleStatus === "TERMINATED") {
        if (
          !ctx.employee?.empId ||
          caseRow.ofb_manager_emp_id !== ctx.employee.empId
        ) {
          throw new AuthzError(
            403,
            "403_OUT_OF_REPORTING_TREE",
            "403 Forbidden (403_OUT_OF_REPORTING_TREE): Departed employee is outside your reporting tree."
          );
        }
      } else {
        await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
      }
    }

    if (department === "IT_ASSETS" && input.status === "CLEARED") {
      const openAssets = await tx
        .select({ astId: itAssets.astId })
        .from(itAssets)
        .where(
          and(
            eq(itAssets.astOrgId, orgId),
            eq(itAssets.astAssignedEmpId, targetEmp.empId),
            inArray(itAssets.astStatus, ["ASSIGNED", "RETURN_PENDING"])
          )
        );
      if (openAssets.length > 0) {
        throw new ModuleError(
          409,
          "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE",
          `409 Conflict (409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE): ${openAssets.length} IT asset(s) remain ASSIGNED or RETURN_PENDING. Check in or mark lost/damaged before clearing IT_ASSETS.`
        );
      }
    }

    const [existingClr] = await tx
      .select()
      .from(offboardingClearances)
      .where(
        and(
          eq(offboardingClearances.clrOrgId, orgId),
          eq(offboardingClearances.clrOfbId, ofbId),
          eq(offboardingClearances.clrDepartment, department)
        )
      )
      .limit(1);

    if (!existingClr) {
      throw new ModuleError(
        404,
        "404_CLEARANCE_NOT_FOUND",
        `Clearance item for ${department} not found on this offboarding case.`
      );
    }

    const [updatedClr] = await tx
      .update(offboardingClearances)
      .set({
        clrStatus: input.status,
        clrSignoffNotes: input.signoffNotes,
        clrSignedOffByUsrId:
          input.status === "PENDING" ? null : ctx.user.id,
        clrSignedOffAt: input.status === "PENDING" ? null : new Date(),
        clrUpdatedAt: sql`now()`,
      })
      .where(eq(offboardingClearances.clrId, existingClr.clrId))
      .returning();

    if (caseRow.ofb_status === "INITIATED") {
      await tx
        .update(offboardingCases)
        .set({ ofbStatus: "IN_CLEARANCE", ofbUpdatedAt: sql`now()` })
        .where(eq(offboardingCases.ofbId, ofbId));
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_CLEARANCE_UPDATED",
      entityTable: "offboarding_clearances",
      entityId: updatedClr.clrId,
      ouId: caseRow.ofb_ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { clr_status: existingClr.clrStatus },
      afterJson: {
        ofb_id: ofbId,
        emp_code: targetEmp.empCode,
        clr_department: department,
        clr_status: updatedClr.clrStatus,
        summary: `Updated ${department} exit clearance for ${targetEmp.empCode} to ${updatedClr.clrStatus}.`,
      },
    });

    return {
      ok: true as const,
      clearance: buildClearanceDto(updatedClr),
      message: `Updated ${department} clearance to ${updatedClr.clrStatus}.`,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/cases/[ofbId]/execute-kill-switch`
 * Precision Check #4: falls back to `ofb_successor_emp_id` when `successorEmpId`
 * is omitted from the request body and validates successor presence when direct reports exist.
 */
export async function executeOffboardingKillSwitch(
  ctx: VerifiedSessionContext,
  ofbId: string,
  input: z.infer<typeof executeKillSwitchSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ofbId: string;
  readonly sessionsRevokedCount: number;
  readonly reparentedCount: number;
  readonly retentionRecalculatedCount: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT ofb_id, ofb_emp_id, ofb_ou_id, ofb_successor_emp_id, ofb_status, ofb_kill_switch_executed_at
      FROM public.offboarding_cases
      WHERE ofb_org_id = ${orgId}::uuid
        AND ofb_id = ${ofbId}::uuid
      FOR UPDATE
    `);

    const caseRow = (
      lockedRows as unknown as Array<{
        ofb_id?: string;
        ofb_emp_id?: string;
        ofb_ou_id?: string;
        ofb_successor_emp_id?: string | null;
        ofb_status?: OffboardingCaseStatus;
        ofb_kill_switch_executed_at?: Date | string | null;
      }>
    )[0];

    if (!caseRow || !caseRow.ofb_id || !caseRow.ofb_emp_id || !caseRow.ofb_ou_id) {
      throw new ModuleError(
        404,
        "404_OFFBOARDING_CASE_NOT_FOUND",
        "Offboarding case not found."
      );
    }

    if (caseRow.ofb_status === "COMPLETED") {
      throw new ModuleError(
        405,
        "405_OFFBOARDING_COMPLETED_IMMUTABLE",
        "405 Method Not Allowed (405_OFFBOARDING_COMPLETED_IMMUTABLE): Kill switch cannot be re-executed on a completed case."
      );
    }
    if (caseRow.ofb_status === "CANCELLED") {
      throw new ModuleError(
        409,
        "409_OFFBOARDING_CANCELLED",
        "Kill switch cannot execute on a cancelled offboarding case."
      );
    }
    if (caseRow.ofb_kill_switch_executed_at) {
      throw new ModuleError(
        409,
        "409_KILL_SWITCH_ALREADY_EXECUTED",
        "Atomic 4-step access kill switch has already been executed for this case."
      );
    }

    const [[caseOu], [targetEmp]] = await Promise.all([
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, caseRow.ofb_ou_id))
        .limit(1),
      tx
        .select({ empId: employees.empId, empMemId: employees.empMemId })
        .from(employees)
        .where(eq(employees.empId, caseRow.ofb_emp_id))
        .limit(1),
    ]);

    assertOuScope(ctx, caseOu?.ouMaterializedPath ?? "");
    if (targetEmp) {
      assertOffboardingNotSelf(ctx, targetEmp);
    }

    // Fallback cleanly to stored ofb_successor_emp_id when request omits successorEmpId
    const resolvedSuccessorEmpId =
      input.successorEmpId !== undefined
        ? input.successorEmpId
        : caseRow.ofb_successor_emp_id ?? null;

    const killResult = await executeAtomicOffboardingKillSwitchInTx(tx, {
      ctx,
      orgId,
      memId,
      empId: caseRow.ofb_emp_id,
      replacementManagerEmpId: resolvedSuccessorEmpId,
      requestMeta,
      selfBlockCode: "403_SELF_APPROVAL_BLOCKED",
      skipEntitlementCheck: true,
    });

    const nextStatus: OffboardingCaseStatus =
      caseRow.ofb_status === "INITIATED"
        ? "IN_CLEARANCE"
        : (caseRow.ofb_status ?? "IN_CLEARANCE");

    await tx
      .update(offboardingCases)
      .set({
        ofbKillSwitchExecutedAt: sql`now()`,
        ofbKillSwitchByUsrId: ctx.user.id,
        ofbSuccessorEmpId: resolvedSuccessorEmpId,
        ofbStatus: nextStatus,
        ofbUpdatedAt: sql`now()`,
      })
      .where(eq(offboardingCases.ofbId, ofbId));

    const flippedAssets = await tx
      .update(itAssets)
      .set({ astStatus: "RETURN_PENDING", astUpdatedAt: sql`now()` })
      .where(
        and(
          eq(itAssets.astOrgId, orgId),
          eq(itAssets.astAssignedEmpId, caseRow.ofb_emp_id),
          eq(itAssets.astStatus, "ASSIGNED")
        )
      )
      .returning({ astId: itAssets.astId });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_KILL_SWITCH_EXECUTED",
      entityTable: "offboarding_cases",
      entityId: ofbId,
      ouId: caseRow.ofb_ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { ofb_status: caseRow.ofb_status ?? "INITIATED" },
      afterJson: {
        ofb_status: nextStatus,
        emp_code: killResult.empCode,
        sessions_revoked_count: killResult.sessionsRevokedCount,
        reparented_direct_reports: killResult.reparentedCount,
        retention_clocks_recalculated: killResult.retentionRecalculatedCount,
        assets_flagged_return_pending: flippedAssets.length,
        summary: `Executed atomic 4-step kill switch on offboarding case for ${killResult.empCode}.`,
      },
    });

    return {
      ok: true as const,
      ofbId,
      sessionsRevokedCount: killResult.sessionsRevokedCount,
      reparentedCount: killResult.reparentedCount,
      retentionRecalculatedCount: killResult.retentionRecalculatedCount,
      message: `Executed atomic 4-step kill switch for ${killResult.empLegalFullName}: ${killResult.reparentedCount} report(s) re-parented, ${killResult.sessionsRevokedCount} session(s) revoked, ${killResult.retentionRecalculatedCount} retention clock(s) recalculated.`,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/cases/[ofbId]/clear-final-pay`
 * Precision Check #2: rejects duplicate calls once status is
 * `CLEARED_FOR_FINAL_PAY`, `COMPLETED`, or `CANCELLED` (`409_FINAL_PAY_ALREADY_CLEARED`)
 * and uses exact `payroll_adjustments` columns from `src/db/schema/08-payroll.ts`.
 */
export async function clearOffboardingForFinalPay(
  ctx: VerifiedSessionContext,
  ofbId: string,
  input: z.infer<typeof clearFinalPaySchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ofbId: string;
  readonly unreturnedAssetDeductionCentavos: number;
  readonly linkedPayrollPeriodId: string | null;
  readonly adjustmentCreated: boolean;
  readonly message: string;
}> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT ofb_id, ofb_emp_id, ofb_ou_id, ofb_status
      FROM public.offboarding_cases
      WHERE ofb_org_id = ${orgId}::uuid
        AND ofb_id = ${ofbId}::uuid
      FOR UPDATE
    `);

    const caseRow = (
      lockedRows as unknown as Array<{
        ofb_id?: string;
        ofb_emp_id?: string;
        ofb_ou_id?: string;
        ofb_status?: OffboardingCaseStatus;
      }>
    )[0];

    if (!caseRow || !caseRow.ofb_id || !caseRow.ofb_emp_id || !caseRow.ofb_ou_id) {
      throw new ModuleError(
        404,
        "404_OFFBOARDING_CASE_NOT_FOUND",
        "Offboarding case not found."
      );
    }

    if (
      caseRow.ofb_status === "CLEARED_FOR_FINAL_PAY" ||
      caseRow.ofb_status === "COMPLETED" ||
      caseRow.ofb_status === "CANCELLED"
    ) {
      throw new ModuleError(
        409,
        "409_FINAL_PAY_ALREADY_CLEARED",
        `409 Conflict (409_FINAL_PAY_ALREADY_CLEARED): Final-pay clearance cannot be executed when case status is ${caseRow.ofb_status}.`
      );
    }

    const [[caseOu], [targetEmp], clrRows, empAssetRows] = await Promise.all([
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, caseRow.ofb_ou_id))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(eq(employees.empId, caseRow.ofb_emp_id))
        .limit(1),
      tx
        .select({
          clrDepartment: offboardingClearances.clrDepartment,
          clrStatus: offboardingClearances.clrStatus,
        })
        .from(offboardingClearances)
        .where(
          and(
            eq(offboardingClearances.clrOrgId, orgId),
            eq(offboardingClearances.clrOfbId, ofbId)
          )
        ),
      tx
        .select({
          astStatus: itAssets.astStatus,
          astReplacementValueCentavos: itAssets.astReplacementValueCentavos,
        })
        .from(itAssets)
        .where(
          and(
            eq(itAssets.astOrgId, orgId),
            eq(itAssets.astAssignedEmpId, caseRow.ofb_emp_id)
          )
        ),
    ]);

    assertOuScope(ctx, caseOu?.ouMaterializedPath ?? "");
    if (!targetEmp) {
      throw new ModuleError(404, "404_EMPLOYEE_NOT_FOUND", "Employee not found.");
    }
    assertOffboardingNotSelf(ctx, targetEmp);

    const gate = evaluateClearanceGate(
      clrRows,
      empAssetRows.map((a) => ({
        astStatus: a.astStatus,
        astReplacementValueCentavos: Number(a.astReplacementValueCentavos),
      }))
    );

    if (!gate.readyForFinalPay) {
      const code = gate.blockingCode ?? "409_CLEARANCE_INCOMPLETE";
      const message =
        code === "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE"
          ? `409 Conflict (${code}): ${gate.openAssetCount} IT asset(s) remain ASSIGNED or RETURN_PENDING.`
          : `409 Conflict (${code}): Clear or waive remaining department(s): ${gate.blockingDepartments.join(", ")}.`;
      throw new ModuleError(409, code, message, {
        blockingDepartments: gate.blockingDepartments,
        openAssetCount: gate.openAssetCount,
      });
    }

    let linkedPrpId: string | null = null;
    let linkedPrpCode: string | null = null;
    let adjustmentCreated = false;

    if (input.finalPayPayrollPeriodId) {
      const prpLockRows = await tx.execute(sql`
        SELECT prp_id, prp_code, prp_status
        FROM public.payroll_periods
        WHERE prp_org_id = ${orgId}::uuid
          AND prp_id = ${input.finalPayPayrollPeriodId}::uuid
        FOR UPDATE
      `);

      const prpRow = (
        prpLockRows as unknown as Array<{
          prp_id?: string;
          prp_code?: string;
          prp_status?: string;
        }>
      )[0];

      if (!prpRow || !prpRow.prp_id) {
        throw new ModuleError(
          404,
          "404_PAYROLL_PERIOD_NOT_FOUND",
          "Selected payroll period could not be found."
        );
      }

      if (prpRow.prp_status === "FINALIZED") {
        throw new ModuleError(
          409,
          "409_PAYROLL_PERIOD_FINALIZED",
          "409 Conflict (409_PAYROLL_PERIOD_FINALIZED): Final-pay clearance cannot link to a finalized payroll period."
        );
      }

      if (prpRow.prp_status !== "DRAFT" && prpRow.prp_status !== "COMPUTED") {
        throw new ModuleError(
          409,
          "409_PAYROLL_PERIOD_NOT_OPEN",
          `Final-pay clearance requires an open DRAFT or COMPUTED payroll period (got ${prpRow.prp_status}).`
        );
      }

      linkedPrpId = prpRow.prp_id;
      linkedPrpCode = prpRow.prp_code ?? null;

      if (
        input.postAssetDeductionToPayroll &&
        gate.unreturnedAssetDeductionCentavos > 0
      ) {
        await tx.insert(payrollAdjustments).values({
          praOrgId: orgId,
          praPrpId: linkedPrpId,
          praEmpId: caseRow.ofb_emp_id,
          praKind: "OTHER_DEDUCTION",
          praLabel: "Unreturned IT Asset Deduction",
          praAmountCentavos: gate.unreturnedAssetDeductionCentavos,
          praSourceRef: `OFFBOARDING:${caseRow.ofb_id}`,
          praCreatedByUsrId: ctx.user.id,
        });
        adjustmentCreated = true;
      }
    }

    await tx
      .update(offboardingCases)
      .set({
        ofbStatus: "CLEARED_FOR_FINAL_PAY",
        ofbFinalPayClearedAt: sql`now()`,
        ofbFinalPayClearedByUsrId: ctx.user.id,
        ofbFinalPayPrpId: linkedPrpId,
        ofbUnreturnedAssetDeductionCentavos:
          gate.unreturnedAssetDeductionCentavos,
        ofbUpdatedAt: sql`now()`,
      })
      .where(eq(offboardingCases.ofbId, ofbId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_FINAL_PAY_CLEARED",
      entityTable: "offboarding_cases",
      entityId: ofbId,
      ouId: caseRow.ofb_ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { ofb_status: caseRow.ofb_status ?? "IN_CLEARANCE" },
      afterJson: {
        ofb_status: "CLEARED_FOR_FINAL_PAY",
        emp_code: targetEmp.empCode,
        ofb_final_pay_prp_id: linkedPrpId,
        prp_code: linkedPrpCode,
        unreturned_asset_deduction_centavos:
          gate.unreturnedAssetDeductionCentavos,
        payroll_adjustment_created: adjustmentCreated,
        summary: `Cleared ${targetEmp.empCode} for final pay${linkedPrpCode ? ` (linked to ${linkedPrpCode})` : ""}.`,
      },
    });

    return {
      ok: true as const,
      ofbId,
      unreturnedAssetDeductionCentavos: gate.unreturnedAssetDeductionCentavos,
      linkedPayrollPeriodId: linkedPrpId,
      adjustmentCreated,
      message: `Cleared ${targetEmp.empLegalFullName} for final pay${adjustmentCreated && linkedPrpCode ? ` and posted asset deduction to ${linkedPrpCode}` : ""}.`,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/cases/[ofbId]/complete`
 */
export async function completeOffboardingCase(
  ctx: VerifiedSessionContext,
  ofbId: string,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly ofbId: string; readonly message: string }> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT ofb_id, ofb_emp_id, ofb_ou_id, ofb_status, ofb_kill_switch_executed_at
      FROM public.offboarding_cases
      WHERE ofb_org_id = ${orgId}::uuid
        AND ofb_id = ${ofbId}::uuid
      FOR UPDATE
    `);

    const caseRow = (
      lockedRows as unknown as Array<{
        ofb_id?: string;
        ofb_emp_id?: string;
        ofb_ou_id?: string;
        ofb_status?: OffboardingCaseStatus;
        ofb_kill_switch_executed_at?: Date | string | null;
      }>
    )[0];

    if (!caseRow || !caseRow.ofb_id || !caseRow.ofb_emp_id || !caseRow.ofb_ou_id) {
      throw new ModuleError(
        404,
        "404_OFFBOARDING_CASE_NOT_FOUND",
        "Offboarding case not found."
      );
    }

    const [[caseOu], [targetEmp]] = await Promise.all([
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, caseRow.ofb_ou_id))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(eq(employees.empId, caseRow.ofb_emp_id))
        .limit(1),
    ]);

    assertOuScope(ctx, caseOu?.ouMaterializedPath ?? "");
    if (!targetEmp) {
      throw new ModuleError(404, "404_EMPLOYEE_NOT_FOUND", "Employee not found.");
    }
    assertOffboardingNotSelf(ctx, targetEmp);

    const transition = validateOffboardingTransition(
      caseRow.ofb_status ?? "INITIATED",
      "COMPLETED",
      Boolean(caseRow.ofb_kill_switch_executed_at)
    );
    if (!transition.ok) {
      throw new ModuleError(
        transition.httpStatus,
        transition.code,
        transition.message
      );
    }

    await tx
      .update(offboardingCases)
      .set({
        ofbStatus: "COMPLETED",
        ofbCompletedAt: sql`now()`,
        ofbUpdatedAt: sql`now()`,
      })
      .where(eq(offboardingCases.ofbId, ofbId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_CASE_COMPLETED",
      entityTable: "offboarding_cases",
      entityId: ofbId,
      ouId: caseRow.ofb_ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { ofb_status: caseRow.ofb_status ?? "CLEARED_FOR_FINAL_PAY" },
      afterJson: {
        ofb_status: "COMPLETED",
        emp_code: targetEmp.empCode,
        summary: `Completed and sealed offboarding case for ${targetEmp.empCode}.`,
      },
    });

    return {
      ok: true as const,
      ofbId,
      message: `Completed offboarding case for ${targetEmp.empLegalFullName}. Record is now immutable.`,
    };
  });
}

/**
 * `POST /api/workspace/offboarding/cases/[ofbId]/issue-coe`
 * Precision Check #3: defaults `includeCompensation` to `false`; when `true`,
 * queries server-side `employee_compensation` (`cmp_is_current = true`) inside
 * the tenant transaction (never accepts client compensation values).
 */
export async function issueOffboardingCoe(
  ctx: VerifiedSessionContext,
  ofbId: string,
  input: z.infer<typeof issueCoeSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ofbId: string;
  readonly coeDocId: string;
  readonly coePdfSha256: string;
  readonly includedCompensation: boolean;
  readonly message: string;
}> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);
  const storage = getStorageProvider();
  let uploadedObjectKey: string | null = null;

  try {
    const out = await withTenantContext(orgId, async (tx) => {
      await assertOffboardingEntitlementAccess(tx, orgId, "WRITE", {
        actorUsrId: ctx.user.id,
        requestMeta,
      });

      const lockedRows = await tx.execute(sql`
        SELECT ofb_id, ofb_emp_id, ofb_ou_id, ofb_last_working_date, ofb_status, ofb_coe_doc_id
        FROM public.offboarding_cases
        WHERE ofb_org_id = ${orgId}::uuid
          AND ofb_id = ${ofbId}::uuid
        FOR UPDATE
      `);

      const caseRow = (
        lockedRows as unknown as Array<{
          ofb_id?: string;
          ofb_emp_id?: string;
          ofb_ou_id?: string;
          ofb_last_working_date?: string;
          ofb_status?: OffboardingCaseStatus;
          ofb_coe_doc_id?: string | null;
        }>
      )[0];

      if (
        !caseRow ||
        !caseRow.ofb_id ||
        !caseRow.ofb_emp_id ||
        !caseRow.ofb_ou_id ||
        !caseRow.ofb_last_working_date
      ) {
        throw new ModuleError(
          404,
          "404_OFFBOARDING_CASE_NOT_FOUND",
          "Offboarding case not found."
        );
      }

      if (caseRow.ofb_status === "CANCELLED") {
        throw new ModuleError(
          409,
          "409_OFFBOARDING_CANCELLED",
          "Certificate of Employment cannot be issued for a cancelled offboarding case."
        );
      }
      if (caseRow.ofb_coe_doc_id) {
        throw new ModuleError(
          409,
          "409_COE_ALREADY_ISSUED",
          "Certificate of Employment has already been issued and sealed for this offboarding case."
        );
      }

      const [[caseOu], [targetEmp]] = await Promise.all([
        tx
          .select({
            ouName: orgUnits.ouName,
            ouMaterializedPath: orgUnits.ouMaterializedPath,
          })
          .from(orgUnits)
          .where(eq(orgUnits.ouId, caseRow.ofb_ou_id))
          .limit(1),
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
            empJobTitle: employees.empJobTitle,
            empMemId: employees.empMemId,
            empWorkEmail: employees.empWorkEmail,
            empRecoveryExitEmail: employees.empRecoveryExitEmail,
            empActualStartDate: employees.empActualStartDate,
          })
          .from(employees)
          .where(eq(employees.empId, caseRow.ofb_emp_id))
          .limit(1),
      ]);

      assertOuScope(ctx, caseOu?.ouMaterializedPath ?? "");
      if (!targetEmp) {
        throw new ModuleError(404, "404_EMPLOYEE_NOT_FOUND", "Employee not found.");
      }
      assertOffboardingNotSelf(ctx, targetEmp);

      let serverMonthlyBasicCentavos: number | null = null;
      let serverCurrency = "PHP";
      if (input.includeCompensation === true) {
        const [compRow] = await tx
          .select({
            cmpMonthlyBasicCentavos: employeeCompensation.cmpMonthlyBasicCentavos,
            cmpCurrency: employeeCompensation.cmpCurrency,
          })
          .from(employeeCompensation)
          .where(
            and(
              eq(employeeCompensation.cmpOrgId, orgId),
              eq(employeeCompensation.cmpEmpId, targetEmp.empId),
              eq(employeeCompensation.cmpIsCurrent, true)
            )
          )
          .limit(1);

        if (compRow) {
          serverMonthlyBasicCentavos = Number(compRow.cmpMonthlyBasicCentavos);
          serverCurrency = compRow.cmpCurrency;
        }
      }

      const docId = randomUUID();
      const issuedNow = new Date();
      const issuedIso = issuedNow.toISOString();
      const retentionUntil = computeStatutoryRetentionUntil(
        "CIVIL_CONTRACT_4Y",
        caseRow.ofb_last_working_date
      );
      const coeReferenceNo = `COE-${caseRow.ofb_last_working_date.slice(0, 4)}-${safeFileSegment(targetEmp.empCode)}-${docId.slice(0, 6).toUpperCase()}`;
      const fileName = sanitizeRfc6266Filename(
        `coe-${safeFileSegment(targetEmp.empCode)}-${caseRow.ofb_last_working_date}.pdf`
      );
      const objectKey = buildCanonicalVaultObjectKey({
        orgId,
        empId: targetEmp.empId,
        docId,
        fileName,
      });

      const { buffer, sha256Hex } = buildCoePdf({
        orgName: ctx.activeOrg!.orgName,
        coeReferenceNo,
        docId,
        caseId: ofbId,
        employeeCode: targetEmp.empCode,
        employeeName: targetEmp.empLegalFullName,
        jobTitle: targetEmp.empJobTitle,
        orgUnitName: caseOu?.ouName ?? "Headquarters",
        startDate: targetEmp.empActualStartDate ?? "On File",
        lastWorkingDate: caseRow.ofb_last_working_date,
        includeCompensation:
          input.includeCompensation === true &&
          serverMonthlyBasicCentavos !== null,
        monthlyBasicCentavos: serverMonthlyBasicCentavos,
        currency: serverCurrency,
        signatoryName: ctx.user.name,
        signatoryRole: ctx.roleName,
        issuedAtUtc: issuedIso,
        verificationDigestHint: `${coeReferenceNo}:CIVIL_CONTRACT_4Y`,
      });

      await storage.putFrozenDocumentBuffer({
        objectKey,
        buffer,
        mimeType: "application/pdf",
      });
      uploadedObjectKey = objectKey;

      await tx.insert(employeeDocuments).values({
        docId,
        docOrgId: orgId,
        docEmpId: targetEmp.empId,
        docOuId: caseRow.ofb_ou_id,
        docTplId: null,
        docTitle: `Certificate of Employment — ${targetEmp.empLegalFullName} (${targetEmp.empCode})`,
        docCategory: "CERTIFICATE_OF_EMPLOYMENT",
        docIsHealthSpi: false,
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "CIVIL_CONTRACT_4Y",
        docRetentionUntil: retentionUntil,
        docStorageObjectKey: objectKey,
        docFileName: fileName,
        docMimeType: "application/pdf",
        docFileBytes: buffer.byteLength,
        docSha256Hash: sha256Hex,
        docSubmittedAt: issuedNow,
        docVerifiedByMemId: memId,
        docVerifiedAt: issuedNow,
      });

      await tx
        .update(offboardingCases)
        .set({
          ofbCoeDocId: docId,
          ofbCoePdfSha256: sha256Hex,
          ofbCoeIssuedAt: issuedNow,
          ofbUpdatedAt: issuedNow,
        })
        .where(eq(offboardingCases.ofbId, ofbId));

      await enqueueOutboxJob(tx, {
        orgId,
        jobType: "COE_ISSUED_NOTICE",
        idempotencyKey: `coe-issued:${ofbId}:${docId}`,
        payloadJson: {
          recipientEmail:
            targetEmp.empRecoveryExitEmail ?? targetEmp.empWorkEmail ?? undefined,
          caseId: ofbId,
          coeDocId: docId,
          coeReferenceNo,
          summary: `Certificate of Employment (${coeReferenceNo}) has been issued and archived in the 201 Vault.`,
        },
      });

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "OFFBOARDING_COE_ISSUED",
        entityTable: "offboarding_cases",
        entityId: ofbId,
        ouId: caseRow.ofb_ou_id,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { ofb_coe_doc_id: null },
        afterJson: {
          ofb_coe_doc_id: docId,
          ofb_coe_pdf_sha256: sha256Hex,
          coe_reference_no: coeReferenceNo,
          include_compensation:
            input.includeCompensation === true &&
            serverMonthlyBasicCentavos !== null,
          retention_class: "CIVIL_CONTRACT_4Y",
          retention_until: retentionUntil,
          summary: `Issued neutral DOLE COE (${coeReferenceNo}) for ${targetEmp.empCode}.`,
        },
      });

      return {
        coeDocId: docId,
        coePdfSha256: sha256Hex,
        includedCompensation:
          input.includeCompensation === true &&
          serverMonthlyBasicCentavos !== null,
        empName: targetEmp.empLegalFullName,
      };
    });

    await dispatchConsoleOutboxJobs(orgId, { maxBatch: 5 }).catch(() => {});

    return {
      ok: true as const,
      ofbId,
      coeDocId: out.coeDocId,
      coePdfSha256: out.coePdfSha256,
      includedCompensation: out.includedCompensation,
      message: `Issued DOLE Certificate of Employment for ${out.empName} and archived to the 201 Vault.`,
    };
  } catch (err) {
    if (uploadedObjectKey) {
      await storage.deleteStoredObject(uploadedObjectKey).catch(() => {});
    }
    throw err;
  }
}

/**
 * `GET /api/workspace/offboarding/cases/[ofbId]/coe-preview`
 * RAM-only `%PDF-1.4` stream verifying SHA-256 against `ofb_coe_pdf_sha256`.
 */
export async function streamOffboardingCoePreview(
  ctx: VerifiedSessionContext,
  ofbId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly buffer: Buffer;
  readonly fileName: string;
  readonly sha256Hex: string;
}> {
  const { orgId, memId } = assertOffboardingTenantContext(ctx);
  const storage = getStorageProvider();

  const meta = await withTenantContext(orgId, async (tx) => {
    const [row] = await tx
      .select({
        ofbId: offboardingCases.ofbId,
        ofbEmpId: offboardingCases.ofbEmpId,
        ofbOuId: offboardingCases.ofbOuId,
        ofbCoeDocId: offboardingCases.ofbCoeDocId,
        ofbCoePdfSha256: offboardingCases.ofbCoePdfSha256,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
        docStorageObjectKey: employeeDocuments.docStorageObjectKey,
        docFileName: employeeDocuments.docFileName,
        docStatus: employeeDocuments.docStatus,
      })
      .from(offboardingCases)
      .innerJoin(orgUnits, eq(offboardingCases.ofbOuId, orgUnits.ouId))
      .leftJoin(
        employeeDocuments,
        eq(offboardingCases.ofbCoeDocId, employeeDocuments.docId)
      )
      .where(
        and(
          eq(offboardingCases.ofbOrgId, orgId),
          eq(offboardingCases.ofbId, ofbId)
        )
      )
      .limit(1);

    if (!row) {
      throw new ModuleError(
        404,
        "404_OFFBOARDING_CASE_NOT_FOUND",
        "Offboarding case not found."
      );
    }

    const isOwnCase = Boolean(
      ctx.employee?.empId && ctx.employee.empId === row.ofbEmpId
    );
    if (!isOwnCase) {
      if (!isHrOffboardingRole(ctx)) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_OFFBOARDING_FORBIDDEN",
          "403 Forbidden (403_CROSS_EMPLOYEE_OFFBOARDING_FORBIDDEN): You can only preview your own Certificate of Employment."
        );
      }
      requireAal2(ctx, { forceForAll: true });
      assertOuScope(ctx, row.ouMaterializedPath);
    }

    if (
      !row.ofbCoeDocId ||
      !row.ofbCoePdfSha256 ||
      !row.docStorageObjectKey ||
      row.docStatus === "DISPOSED"
    ) {
      throw new ModuleError(
        404,
        "404_COE_NOT_ISSUED",
        "Certificate of Employment has not been issued or has been disposed."
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "OFFBOARDING_COE_PDF_VIEWED",
      entityTable: "offboarding_cases",
      entityId: row.ofbId,
      ouId: row.ofbOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        ofb_coe_doc_id: row.ofbCoeDocId,
        summary: "Viewed archived DOLE Certificate of Employment PDF (RAM-only stream).",
      },
    });

    return {
      storageKey: row.docStorageObjectKey,
      expectedSha256: row.ofbCoePdfSha256,
      fileName: sanitizeRfc6266Filename(row.docFileName ?? "coe.pdf"),
    };
  });

  const stored = await storage.getStoredObjectBuffer(meta.storageKey);
  const actualSha256 = computeSha256Hex(stored.buffer);
  if (actualSha256 !== meta.expectedSha256) {
    throw new ModuleError(
      409,
      "409_COE_DIGEST_MISMATCH",
      "COE PDF integrity verification failed against stored SHA-256 digest."
    );
  }

  return {
    buffer: stored.buffer,
    fileName: meta.fileName,
    sha256Hex: actualSha256,
  };
}

/**
 * `GET /api/workspace/offboarding/export?type=clearances|assets`
 */
export async function exportOffboardingCsv(
  ctx: VerifiedSessionContext,
  exportType: "clearances" | "assets",
  requestMeta: TrustedRequestMeta
): Promise<{ readonly csv: string; readonly filename: string }> {
  const { orgId, memId } = assertHrOffboardingAdmin(ctx);

  const state = await getOffboardingWorkspaceState(ctx, { view: "hr" });

  let csv: string;
  let filename: string;

  if (exportType === "assets") {
    csv = buildAssetRegisterCsv(
      state.assets.map((a) => ({
        assetTag: a.astAssetTag,
        category: a.astCategory,
        modelName: a.astModelName,
        serialNumber: a.astSerialNumber,
        status: a.astStatus,
        orgUnitName: a.assignedOuName,
        assignedEmpCode: a.assignedEmpCode,
        assignedEmpName: a.assignedEmpName,
        assignedAtUtc: a.astAssignedAt,
        returnedAtUtc: a.astReturnedAt,
        returnCondition: a.astReturnCondition,
        replacementValueCentavos: a.astReplacementValueCentavos,
      }))
    );
    filename = "loombrace-it-asset-register.csv";
  } else {
    csv = buildOffboardingClearanceCsv(
      state.cases.map((c) => {
        const statusByDept = new Map<ClearanceDepartment, ClearanceItemStatus>();
        for (const clr of c.clearances) {
          statusByDept.set(clr.clrDepartment, clr.clrStatus);
        }
        return {
          caseId: c.ofbId,
          empCode: c.empCode,
          empLegalFullName: c.empLegalFullName,
          orgUnitName: c.empOuName,
          reason: c.ofbReason,
          noticeDate: c.ofbNoticeDate,
          lastWorkingDate: c.ofbLastWorkingDate,
          finalPayDueDate: c.ofbFinalPayDueDate,
          status: c.ofbStatus,
          killSwitchExecuted: Boolean(c.ofbKillSwitchExecutedAt),
          itAssetsStatus: statusByDept.get("IT_ASSETS") ?? "PENDING",
          financeStatus: statusByDept.get("FINANCE") ?? "PENDING",
          managerHandoverStatus:
            statusByDept.get("MANAGER_HANDOVER") ?? "PENDING",
          hrDocumentsStatus: statusByDept.get("HR_DOCUMENTS") ?? "PENDING",
          openAssetCount: c.gate.openAssetCount,
          unreturnedAssetDeductionCentavos:
            c.ofbStatus === "CLEARED_FOR_FINAL_PAY" ||
            c.ofbStatus === "COMPLETED"
              ? c.ofbUnreturnedAssetDeductionCentavos
              : c.gate.unreturnedAssetDeductionCentavos,
          finalPayPayrollPeriodCode: c.finalPayPayrollPeriodCode,
          coeIssued: Boolean(c.ofbCoeDocId),
        };
      })
    );
    filename = "loombrace-offboarding-clearances.csv";
  }

  await withTenantContext(orgId, async (tx) => {
    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action:
        exportType === "assets"
          ? "IT_ASSET_REGISTER_CSV_EXPORTED"
          : "OFFBOARDING_CLEARANCES_CSV_EXPORTED",
      entityTable: exportType === "assets" ? "it_assets" : "offboarding_cases",
      entityId: orgId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        export_type: exportType,
        row_count:
          exportType === "assets" ? state.assets.length : state.cases.length,
        summary: `Exported formula-safe ${exportType} CSV (${exportType === "assets" ? state.assets.length : state.cases.length} rows).`,
      },
    });
  });

  return { csv, filename };
}
