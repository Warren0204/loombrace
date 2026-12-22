import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { LoombraceTx } from "@/db";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  performanceCycles,
  performanceGoals,
  performanceReviews,
  type PerformanceKeyResult,
} from "@/db/schema/09-performance";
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
  buildCalibrationSummaryCsv,
  computeWeightedScoreX100,
  resolveRatingBand,
  summarizeCalibrationDistribution,
  validateCycleTransition,
  validateGoalWeights,
  type CalibrationCsvRow,
  type CalibrationDistributionSummary,
  type PerfCycleKind,
  type PerfCycleStatus,
  type PerfGoalKind,
  type PerfGoalStatus,
  type PerfRatingBand,
  type PerfReviewStatus,
} from "@/lib/workspace/performance-engine";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import { buildPerformanceReviewPdf } from "@/modules/performance/review-pdf";
import type {
  acknowledgeReviewSchema,
  calibrateReviewSchema,
  createPerformanceCycleSchema,
  createPerformanceGoalSchema,
  submitManagerReviewSchema,
  submitSelfReviewSchema,
  updateCycleStatusSchema,
  updatePerformanceGoalSchema,
} from "@/modules/performance/schemas";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export type PerformanceWorkspaceView = "hr" | "team" | "me";

export interface PerformanceEmployeeSummaryDto {
  readonly empId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly empOuPath: string;
  readonly empReportsToEmpId: string | null;
  readonly isSelf: boolean;
}

export interface PerformanceCycleDto {
  readonly pcyId: string;
  readonly pcyCode: string;
  readonly pcyTitle: string;
  readonly pcyKind: PerfCycleKind;
  readonly pcyPeriodStartDate: string;
  readonly pcyPeriodEndDate: string;
  readonly pcySelfReviewDueDate: string;
  readonly pcyManagerReviewDueDate: string;
  readonly pcyCalibrationDueDate: string;
  readonly pcyStatus: PerfCycleStatus;
  readonly pcyRatingScaleMax: number;
  readonly pcyRequireWeightSum100: boolean;
  readonly pcyClosedAt: string | null;
  readonly pcyCreatedAt: string;
}

export interface PerformanceGoalDto {
  readonly pglId: string;
  readonly pglPcyId: string;
  readonly pglEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly pglOuId: string;
  readonly empOuName: string;
  readonly pglKind: PerfGoalKind;
  readonly pglTitle: string;
  readonly pglDescription: string;
  readonly pglKeyResults: readonly PerformanceKeyResult[];
  readonly pglWeightPct: number;
  readonly pglProgressPct: number;
  readonly pglSelfScoreX100: number | null;
  readonly pglManagerScoreX100: number | null;
  readonly pglStatus: PerfGoalStatus;
  readonly pglUpdatedAt: string;
  readonly isSelf: boolean;
}

export interface PerformanceReviewDto {
  readonly prvId: string;
  readonly prvPcyId: string;
  readonly cycleCode: string;
  readonly cycleTitle: string;
  readonly cycleStatus: PerfCycleStatus;
  readonly cycleRatingScaleMax: number;
  readonly cycleRequireWeightSum100: boolean;
  readonly prvEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly prvOuId: string;
  readonly empOuName: string;
  readonly prvManagerEmpId: string | null;
  readonly managerName: string;
  readonly prvStatus: PerfReviewStatus;
  readonly prvSelfSummary: string | null;
  readonly prvSelfWeightedScoreX100: number | null;
  readonly prvSelfSubmittedAt: string | null;
  readonly prvManagerSummary: string | null;
  readonly prvManagerStrengths: string | null;
  readonly prvManagerGrowthAreas: string | null;
  readonly prvManagerWeightedScoreX100: number | null;
  readonly prvManagerRatingBand: PerfRatingBand | null;
  readonly prvManagerSubmittedAt: string | null;
  readonly prvCalibratedScoreX100: number | null;
  readonly prvCalibratedRatingBand: PerfRatingBand | null;
  readonly prvCalibrationNotes: string | null;
  readonly prvCalibratedAt: string | null;
  readonly prvIsCalibrationLocked: boolean;
  readonly prvAckConsentChecked: boolean;
  readonly prvAckTypedName: string | null;
  readonly prvAckEmployeeComment: string | null;
  readonly prvAcknowledgedAt: string | null;
  readonly prvArchivedDocId: string | null;
  readonly prvArchivedPdfSha256: string | null;
  readonly hasArchivedPdf: boolean;
  readonly activeGoalWeightPct: number;
  readonly isSelf: boolean;
}

export interface PerformanceWorkspaceStateDto {
  readonly view: PerformanceWorkspaceView;
  readonly actor: {
    readonly empId: string | null;
    readonly memId: string;
    readonly roleCode: string;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
    readonly isManager: boolean;
    readonly canManageCycles: boolean;
    readonly canCalibrate: boolean;
    readonly canExportCsv: boolean;
    readonly primaryOuPath: string;
    readonly primaryOuName: string;
  };
  readonly cycles: readonly PerformanceCycleDto[];
  readonly selectedCycleId: string | null;
  readonly goals: readonly PerformanceGoalDto[];
  readonly reviews: readonly PerformanceReviewDto[];
  readonly employees: readonly PerformanceEmployeeSummaryDto[];
  readonly distribution: CalibrationDistributionSummary;
}

function assertPerformanceTenantContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant performance records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts have zero access to performance cycles or OKRs."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for performance operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function isHrPerformanceRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "ORG_OWNER" ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
    ctx.capabilities.has("performance.calibrate.manage")
  );
}

function isManagerPerformanceRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "PEOPLE_MANAGER" ||
    ctx.capabilities.has("performance.reviews.manage_reports") ||
    ctx.capabilities.has("team.floor.view")
  );
}

function assertHrPerformanceAdmin(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const tenant = assertPerformanceTenantContext(ctx);
  if (!isHrPerformanceRole(ctx)) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} lacks HR performance administration authority.`
    );
  }
  requireAal2(ctx, { forceForAll: true });
  return tenant;
}

function assertGlobalPerformanceAdmin(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const tenant = assertHrPerformanceAdmin(ctx);
  if (!ctx.isGlobalScope) {
    throw new ModuleError(
      403,
      "403_GLOBAL_PERFORMANCE_ADMIN_REQUIRED",
      "403 Forbidden (403_GLOBAL_PERFORMANCE_ADMIN_REQUIRED): Only Global People Admins or Organization Owners can create, advance, or close org-wide performance cycles."
    );
  }
  return tenant;
}

function assertPerformanceSelfApprovalGuard(
  ctx: VerifiedSessionContext,
  targetEmp: { readonly empId: string; readonly empMemId: string | null },
  actionLabel: string
): void {
  if (ctx.employee?.empId && ctx.employee.empId === targetEmp.empId) {
    throw new AuthzError(
      403,
      "403_SELF_APPROVAL_BLOCKED",
      `403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks ${actionLabel} on your own performance review.`
    );
  }
  if (targetEmp.empMemId) {
    assertNotSelfApproval(ctx, targetEmp.empMemId);
  }
}

async function assertPerformanceEntitlementAccess(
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
  if (overrides.performance_enabled === false) {
    throw new ModuleError(
      403,
      "403_FEATURE_DISABLED_BY_ENTITLEMENT",
      "Performance module is disabled by this organization's active entitlement overrides."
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
  return (
    raw
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .slice(0, 48) || "item"
  );
}

function mapCycleToDto(
  row: typeof performanceCycles.$inferSelect
): PerformanceCycleDto {
  return {
    pcyId: row.pcyId,
    pcyCode: row.pcyCode,
    pcyTitle: row.pcyTitle,
    pcyKind: row.pcyKind,
    pcyPeriodStartDate: row.pcyPeriodStartDate,
    pcyPeriodEndDate: row.pcyPeriodEndDate,
    pcySelfReviewDueDate: row.pcySelfReviewDueDate,
    pcyManagerReviewDueDate: row.pcyManagerReviewDueDate,
    pcyCalibrationDueDate: row.pcyCalibrationDueDate,
    pcyStatus: row.pcyStatus,
    pcyRatingScaleMax: row.pcyRatingScaleMax,
    pcyRequireWeightSum100: row.pcyRequireWeightSum100,
    pcyClosedAt: row.pcyClosedAt ? row.pcyClosedAt.toISOString() : null,
    pcyCreatedAt: row.pcyCreatedAt.toISOString(),
  };
}

/**
 * `GET /api/workspace/performance/state?view=hr|team|me&cycleId=<uuid>`
 * Enforces strict view/role authorization, OU boundaries for Scoped HRBP,
 * recursive reporting-tree boundaries for `PEOPLE_MANAGER`, and self-only
 * scoping for `view=me`.
 */
export async function getPerformanceWorkspaceState(
  ctx: VerifiedSessionContext,
  params: {
    readonly view?: PerformanceWorkspaceView;
    readonly cycleId?: string | null;
  }
): Promise<PerformanceWorkspaceStateDto> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);
  const hrRole = isHrPerformanceRole(ctx);
  const managerRole = isManagerPerformanceRole(ctx);

  const requestedView: PerformanceWorkspaceView =
    params.view ?? (hrRole ? "hr" : managerRole ? "team" : "me");

  if (requestedView === "hr") {
    if (!hrRole) {
      throw new AuthzError(
        403,
        "403_ROUTE_FORBIDDEN",
        `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} cannot access HR Performance & Calibration administration.`
      );
    }
    requireAal2(ctx, { forceForAll: true });
  } else if (requestedView === "team") {
    if (!hrRole && !managerRole) {
      throw new AuthzError(
        403,
        "403_ROUTE_FORBIDDEN",
        `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} cannot access Team Performance supervision.`
      );
    }
    if (hrRole) {
      requireAal2(ctx, { forceForAll: true });
    }
  }

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "READ");

    const [cycleRows, unitRows, empRows] = await Promise.all([
      tx
        .select()
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyOrgId, orgId))
        .orderBy(desc(performanceCycles.pcyPeriodStartDate)),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empOuId: employees.empOuId,
          empReportsToEmpId: employees.empReportsToEmpId,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(eq(employees.empOrgId, orgId))
        .orderBy(asc(employees.empCode)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const cycleById = new Map(cycleRows.map((c) => [c.pcyId, c]));

    const selectedCycle =
      (params.cycleId ? cycleById.get(params.cycleId) : undefined) ??
      cycleRows.find((c) => c.pcyStatus !== "CLOSED") ??
      cycleRows[0] ??
      null;

    const reportingTreeSet = new Set(
      ctx.memberContext?.reportingTreeEmpIds ?? []
    );

    const canSeeEmployeeInView = (empId: string, ouId: string): boolean => {
      if (requestedView === "me") {
        return Boolean(ctx.employee?.empId && empId === ctx.employee.empId);
      }
      if (requestedView === "hr") {
        if (ctx.isGlobalScope) return true;
        const unit = unitById.get(ouId);
        return Boolean(unit && isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath));
      }
      // requestedView === "team"
      if (ctx.isGlobalScope) {
        return empId !== ctx.employee?.empId;
      }
      if (ctx.isOuScopedHr) {
        const unit = unitById.get(ouId);
        return Boolean(
          empId !== ctx.employee?.empId &&
            unit &&
            isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)
        );
      }
      // PEOPLE_MANAGER: strictly recursive emp_reports_to_emp_id tree (never self, never same-OU peers)
      return reportingTreeSet.has(empId);
    };

    const scopedEmployees: PerformanceEmployeeSummaryDto[] = empRows
      .filter(
        (e) =>
          e.empLifecycleStatus === "ACTIVE" &&
          canSeeEmployeeInView(e.empId, e.empOuId)
      )
      .map((e) => {
        const unit = unitById.get(e.empOuId);
        return {
          empId: e.empId,
          empCode: e.empCode,
          empLegalFullName: e.empLegalFullName,
          empOuId: e.empOuId,
          empOuName: unit?.ouName ?? "Headquarters",
          empOuPath: unit?.ouMaterializedPath ?? "/hq/",
          empReportsToEmpId: e.empReportsToEmpId,
          isSelf: e.empId === ctx.employee?.empId,
        };
      });

    // For `me`, load reviews across ALL cycles so archived 2025-ANNUAL PDF preview
    // and active 2026-H1 acknowledgment are both accessible immediately.
    const rawReviews =
      requestedView === "me"
        ? ctx.employee?.empId
          ? await tx
              .select({
                review: performanceReviews,
                docStorageKey: employeeDocuments.docStorageObjectKey,
                docStatus: employeeDocuments.docStatus,
              })
              .from(performanceReviews)
              .leftJoin(
                employeeDocuments,
                eq(performanceReviews.prvArchivedDocId, employeeDocuments.docId)
              )
              .where(
                and(
                  eq(performanceReviews.prvOrgId, orgId),
                  eq(performanceReviews.prvEmpId, ctx.employee.empId)
                )
              )
          : []
        : selectedCycle
          ? await tx
              .select({
                review: performanceReviews,
                docStorageKey: employeeDocuments.docStorageObjectKey,
                docStatus: employeeDocuments.docStatus,
              })
              .from(performanceReviews)
              .leftJoin(
                employeeDocuments,
                eq(performanceReviews.prvArchivedDocId, employeeDocuments.docId)
              )
              .where(
                and(
                  eq(performanceReviews.prvOrgId, orgId),
                  eq(performanceReviews.prvPcyId, selectedCycle.pcyId)
                )
              )
          : [];

    const goalConditions = [eq(performanceGoals.pglOrgId, orgId)];
    if (requestedView === "me") {
      if (ctx.employee?.empId) {
        goalConditions.push(eq(performanceGoals.pglEmpId, ctx.employee.empId));
      } else {
        goalConditions.push(sql`false`);
      }
    } else if (selectedCycle) {
      goalConditions.push(eq(performanceGoals.pglPcyId, selectedCycle.pcyId));
    } else {
      goalConditions.push(sql`false`);
    }

    const rawGoals = await tx
      .select()
      .from(performanceGoals)
      .where(and(...goalConditions))
      .orderBy(asc(performanceGoals.pglCreatedAt));

    const visibleGoals: PerformanceGoalDto[] = rawGoals
      .filter((g) => canSeeEmployeeInView(g.pglEmpId, g.pglOuId))
      .map((g) => {
        const emp = empById.get(g.pglEmpId);
        const unit = unitById.get(g.pglOuId);
        return {
          pglId: g.pglId,
          pglPcyId: g.pglPcyId,
          pglEmpId: g.pglEmpId,
          empCode: emp?.empCode ?? "",
          empLegalFullName: emp?.empLegalFullName ?? "",
          pglOuId: g.pglOuId,
          empOuName: unit?.ouName ?? "Headquarters",
          pglKind: g.pglKind,
          pglTitle: g.pglTitle,
          pglDescription: g.pglDescription,
          pglKeyResults: Array.isArray(g.pglKeyResultsJson)
            ? g.pglKeyResultsJson
            : [],
          pglWeightPct: g.pglWeightPct,
          pglProgressPct: g.pglProgressPct,
          pglSelfScoreX100: g.pglSelfScoreX100,
          pglManagerScoreX100: g.pglManagerScoreX100,
          pglStatus: g.pglStatus,
          pglUpdatedAt: g.pglUpdatedAt.toISOString(),
          isSelf: g.pglEmpId === ctx.employee?.empId,
        };
      });

    const activeWeightByCycleEmp = new Map<string, number>();
    for (const g of visibleGoals) {
      if (g.pglStatus !== "CANCELLED") {
        const key = `${g.pglPcyId}:${g.pglEmpId}`;
        activeWeightByCycleEmp.set(
          key,
          (activeWeightByCycleEmp.get(key) ?? 0) + g.pglWeightPct
        );
      }
    }

    const visibleReviews: PerformanceReviewDto[] = rawReviews
      .filter((item) =>
        canSeeEmployeeInView(item.review.prvEmpId, item.review.prvOuId)
      )
      .map((item) => {
        const r = item.review;
        const emp = empById.get(r.prvEmpId);
        const mgr = r.prvManagerEmpId
          ? empById.get(r.prvManagerEmpId)
          : undefined;
        const unit = unitById.get(r.prvOuId);
        const cyc = cycleById.get(r.prvPcyId);
        const weightKey = `${r.prvPcyId}:${r.prvEmpId}`;
        return {
          prvId: r.prvId,
          prvPcyId: r.prvPcyId,
          cycleCode: cyc?.pcyCode ?? "",
          cycleTitle: cyc?.pcyTitle ?? "",
          cycleStatus: cyc?.pcyStatus ?? "CLOSED",
          cycleRatingScaleMax: cyc?.pcyRatingScaleMax ?? 5,
          cycleRequireWeightSum100: cyc?.pcyRequireWeightSum100 ?? true,
          prvEmpId: r.prvEmpId,
          empCode: emp?.empCode ?? "",
          empLegalFullName: emp?.empLegalFullName ?? "",
          prvOuId: r.prvOuId,
          empOuName: unit?.ouName ?? "Headquarters",
          prvManagerEmpId: r.prvManagerEmpId,
          managerName: mgr?.empLegalFullName ?? "Unassigned",
          prvStatus: r.prvStatus,
          prvSelfSummary: r.prvSelfSummary,
          prvSelfWeightedScoreX100: r.prvSelfWeightedScoreX100,
          prvSelfSubmittedAt: r.prvSelfSubmittedAt
            ? r.prvSelfSubmittedAt.toISOString()
            : null,
          prvManagerSummary: r.prvManagerSummary,
          prvManagerStrengths: r.prvManagerStrengths,
          prvManagerGrowthAreas: r.prvManagerGrowthAreas,
          prvManagerWeightedScoreX100: r.prvManagerWeightedScoreX100,
          prvManagerRatingBand: r.prvManagerRatingBand,
          prvManagerSubmittedAt: r.prvManagerSubmittedAt
            ? r.prvManagerSubmittedAt.toISOString()
            : null,
          prvCalibratedScoreX100: r.prvCalibratedScoreX100,
          prvCalibratedRatingBand: r.prvCalibratedRatingBand,
          prvCalibrationNotes: r.prvCalibrationNotes,
          prvCalibratedAt: r.prvCalibratedAt
            ? r.prvCalibratedAt.toISOString()
            : null,
          prvIsCalibrationLocked: r.prvIsCalibrationLocked,
          prvAckConsentChecked: r.prvAckConsentChecked,
          prvAckTypedName: r.prvAckTypedName,
          prvAckEmployeeComment: r.prvAckEmployeeComment,
          prvAcknowledgedAt: r.prvAcknowledgedAt
            ? r.prvAcknowledgedAt.toISOString()
            : null,
          prvArchivedDocId: r.prvArchivedDocId,
          prvArchivedPdfSha256: r.prvArchivedPdfSha256,
          hasArchivedPdf: Boolean(
            r.prvStatus === "ACKNOWLEDGED" &&
              r.prvArchivedDocId &&
              item.docStorageKey &&
              item.docStatus !== "DISPOSED"
          ),
          activeGoalWeightPct: activeWeightByCycleEmp.get(weightKey) ?? 0,
          isSelf: r.prvEmpId === ctx.employee?.empId,
        };
      })
      .sort((a, b) => {
        if (requestedView === "me") {
          const cycleA = cycleById.get(a.prvPcyId)?.pcyPeriodStartDate ?? "";
          const cycleB = cycleById.get(b.prvPcyId)?.pcyPeriodStartDate ?? "";
          return cycleB.localeCompare(cycleA);
        }
        return a.empCode.localeCompare(b.empCode);
      });

    const distributionReviews =
      requestedView === "me" && selectedCycle
        ? visibleReviews.filter((r) => r.prvPcyId === selectedCycle.pcyId)
        : visibleReviews;

    const distribution = summarizeCalibrationDistribution(
      distributionReviews.map((r) => ({
        status: r.prvStatus,
        calibratedScoreX100: r.prvCalibratedScoreX100,
        calibratedRatingBand: r.prvCalibratedRatingBand,
      }))
    );

    return {
      view: requestedView,
      actor: {
        empId: ctx.employee?.empId ?? null,
        memId,
        roleCode: ctx.roleCode,
        isGlobalScope: ctx.isGlobalScope,
        isOuScopedHr: ctx.isOuScopedHr,
        isManager: managerRole && !hrRole,
        canManageCycles: hrRole && ctx.isGlobalScope,
        canCalibrate: hrRole,
        canExportCsv: hrRole,
        primaryOuPath: ctx.memberContext?.primaryOuPath ?? "/",
        primaryOuName: ctx.memberContext?.primaryOuName ?? "Headquarters",
      },
      cycles: cycleRows.map(mapCycleToDto),
      selectedCycleId: selectedCycle?.pcyId ?? null,
      goals: visibleGoals,
      reviews: visibleReviews,
      employees: scopedEmployees,
      distribution,
    };
  });
}

/**
 * `POST /api/workspace/performance/cycles`
 * Global HR/Owner + AAL2 only. Creates cycle and auto-enrolls all active
 * non-preboarding employees with `prv_manager_emp_id = emp_reports_to_emp_id`.
 */
export async function createPerformanceCycle(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createPerformanceCycleSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly cycle: PerformanceCycleDto;
  readonly enrolledCount: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertGlobalPerformanceAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const normalizedCode = input.code.trim().toUpperCase();
    const [existing] = await tx
      .select({ pcyId: performanceCycles.pcyId })
      .from(performanceCycles)
      .where(
        and(
          eq(performanceCycles.pcyOrgId, orgId),
          eq(performanceCycles.pcyCode, normalizedCode)
        )
      )
      .limit(1);

    if (existing) {
      throw new ModuleError(
        409,
        "409_CYCLE_CODE_EXISTS",
        `Performance cycle code "${normalizedCode}" already exists in this organization.`
      );
    }

    const [created] = await tx
      .insert(performanceCycles)
      .values({
        pcyOrgId: orgId,
        pcyCode: normalizedCode,
        pcyTitle: input.title,
        pcyKind: input.kind,
        pcyPeriodStartDate: input.periodStartDate,
        pcyPeriodEndDate: input.periodEndDate,
        pcySelfReviewDueDate: input.selfReviewDueDate,
        pcyManagerReviewDueDate: input.managerReviewDueDate,
        pcyCalibrationDueDate: input.calibrationDueDate,
        pcyStatus: input.initialStatus,
        pcyRatingScaleMax: input.ratingScaleMax,
        pcyRequireWeightSum100: input.requireWeightSum100,
        pcyCreatedByUsrId: ctx.user.id,
      })
      .returning();

    const activeEmps = await tx
      .select({
        empId: employees.empId,
        empOuId: employees.empOuId,
        empReportsToEmpId: employees.empReportsToEmpId,
      })
      .from(employees)
      .where(
        and(
          eq(employees.empOrgId, orgId),
          eq(employees.empLifecycleStatus, "ACTIVE")
        )
      );

    if (activeEmps.length > 0) {
      await tx.insert(performanceReviews).values(
        activeEmps.map((emp) => ({
          prvOrgId: orgId,
          prvPcyId: created.pcyId,
          prvEmpId: emp.empId,
          prvOuId: emp.empOuId,
          prvManagerEmpId: emp.empReportsToEmpId,
          prvStatus: "NOT_STARTED" as const,
        }))
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_CYCLE_CREATED",
      entityTable: "performance_cycles",
      entityId: created.pcyId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        pcy_code: created.pcyCode,
        pcy_kind: created.pcyKind,
        pcy_status: created.pcyStatus,
        pcy_rating_scale_max: created.pcyRatingScaleMax,
        enrolled_count: activeEmps.length,
        summary: `Created performance cycle ${created.pcyCode} (${created.pcyStatus}) and enrolled ${activeEmps.length} active employee(s).`,
      },
    });

    return {
      ok: true as const,
      cycle: mapCycleToDto(created),
      enrolledCount: activeEmps.length,
      message: `Created cycle ${created.pcyCode} and enrolled ${activeEmps.length} active employee(s).`,
    };
  });
}

/**
 * `PATCH /api/workspace/performance/cycles/[pcyId]/status`
 * Global HR/Owner + AAL2 only. Advances strictly linearly via `validateCycleTransition`.
 */
export async function updatePerformanceCycleStatus(
  ctx: VerifiedSessionContext,
  pcyId: string,
  input: z.infer<typeof updateCycleStatusSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly cycle: PerformanceCycleDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertGlobalPerformanceAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [cycle] = await tx
      .select()
      .from(performanceCycles)
      .where(
        and(
          eq(performanceCycles.pcyOrgId, orgId),
          eq(performanceCycles.pcyId, pcyId)
        )
      )
      .limit(1);

    if (!cycle) {
      throw new ModuleError(
        404,
        "404_CYCLE_NOT_FOUND",
        "Performance cycle not found."
      );
    }

    const check = validateCycleTransition(cycle.pcyStatus, input.status);
    if (!check.ok) {
      throw new ModuleError(409, check.code, check.message);
    }

    const isClosing = input.status === "CLOSED";
    const [updated] = await tx
      .update(performanceCycles)
      .set({
        pcyStatus: input.status,
        ...(isClosing
          ? { pcyClosedByUsrId: ctx.user.id, pcyClosedAt: sql`now()` }
          : {}),
        pcyUpdatedAt: sql`now()`,
      })
      .where(eq(performanceCycles.pcyId, pcyId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: isClosing
        ? "PERFORMANCE_CYCLE_CLOSED"
        : "PERFORMANCE_CYCLE_ADVANCED",
      entityTable: "performance_cycles",
      entityId: pcyId,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { pcy_status: cycle.pcyStatus },
      afterJson: {
        pcy_code: updated.pcyCode,
        pcy_status: updated.pcyStatus,
        summary: `Transitioned performance cycle ${updated.pcyCode} from ${cycle.pcyStatus} to ${updated.pcyStatus}.`,
      },
    });

    return {
      ok: true as const,
      cycle: mapCycleToDto(updated),
      message: `Advanced cycle ${updated.pcyCode} to ${updated.pcyStatus}.`,
    };
  });
}

async function authorizeGoalMutationScope(
  tx: LoombraceTx,
  ctx: VerifiedSessionContext,
  targetEmp: {
    readonly empId: string;
    readonly empOuId: string;
    readonly empMemId: string | null;
  },
  ouPath: string
): Promise<"SELF" | "MANAGER" | "HR"> {
  const isSelf = Boolean(ctx.employee?.empId && ctx.employee.empId === targetEmp.empId);
  if (isSelf) {
    return "SELF";
  }

  if (isHrPerformanceRole(ctx)) {
    requireAal2(ctx, { forceForAll: true });
    assertOuScope(ctx, ouPath);
    return "HR";
  }

  if (ctx.baseAccessLevel === "PEOPLE_MANAGER" || ctx.capabilities.has("team.floor.view")) {
    await assertReportingTreeScope(ctx, targetEmp.empId, {
      includeSelf: false,
      tx,
    });
    return "MANAGER";
  }

  throw new ModuleError(
    403,
    "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN",
    "403 Forbidden (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN): You can only manage goals for your own performance review."
  );
}

function assertGoalEditableForActor(
  actorKind: "SELF" | "MANAGER" | "HR",
  cycleStatus: PerfCycleStatus,
  reviewStatus: PerfReviewStatus | null,
  isCalibrationLocked: boolean
): void {
  if (
    cycleStatus === "CLOSED" ||
    isCalibrationLocked ||
    reviewStatus === "CALIBRATED" ||
    reviewStatus === "ACKNOWLEDGED"
  ) {
    throw new ModuleError(
      409,
      "409_PERFORMANCE_REVIEW_LOCKED",
      "Goals cannot be modified after calibration lock, acknowledgment, or cycle close."
    );
  }

  if (actorKind === "SELF") {
    if (cycleStatus !== "GOAL_SETTING" && cycleStatus !== "SELF_REVIEW") {
      throw new ModuleError(
        409,
        "409_PERFORMANCE_REVIEW_LOCKED",
        "Self-service goal edits are allowed only during GOAL_SETTING or SELF_REVIEW stages."
      );
    }
    if (reviewStatus === "MANAGER_SUBMITTED") {
      throw new ModuleError(
        409,
        "409_PERFORMANCE_REVIEW_LOCKED",
        "Goals cannot be edited after a manager review has been submitted."
      );
    }
  }
}

/**
 * `POST /api/workspace/performance/goals`
 */
export async function createPerformanceGoal(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createPerformanceGoalSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly goal: PerformanceGoalDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);
  const targetEmpId = input.empId ?? ctx.employee?.empId;
  if (!targetEmpId) {
    throw new ModuleError(
      422,
      "422_EMPLOYEE_ID_REQUIRED",
      "Target employee ID is required to create a goal."
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [cycle] = await tx
      .select()
      .from(performanceCycles)
      .where(
        and(
          eq(performanceCycles.pcyOrgId, orgId),
          eq(performanceCycles.pcyId, input.pcyId)
        )
      )
      .limit(1);

    if (!cycle) {
      throw new ModuleError(
        404,
        "404_CYCLE_NOT_FOUND",
        "Performance cycle not found."
      );
    }

    const [targetEmp] = await tx
      .select({
        empId: employees.empId,
        empCode: employees.empCode,
        empLegalFullName: employees.empLegalFullName,
        empOuId: employees.empOuId,
        empMemId: employees.empMemId,
        empReportsToEmpId: employees.empReportsToEmpId,
        empLifecycleStatus: employees.empLifecycleStatus,
      })
      .from(employees)
      .where(and(eq(employees.empOrgId, orgId), eq(employees.empId, targetEmpId)))
      .limit(1);

    if (!targetEmp || targetEmp.empLifecycleStatus !== "ACTIVE") {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Active target employee not found."
      );
    }

    const [unit] = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetEmp.empOuId))
      .limit(1);

    const actorKind = await authorizeGoalMutationScope(
      tx,
      ctx,
      targetEmp,
      unit?.ouMaterializedPath ?? "/hq/"
    );

    const [review] = await tx
      .select({
        prvId: performanceReviews.prvId,
        prvStatus: performanceReviews.prvStatus,
        prvIsCalibrationLocked: performanceReviews.prvIsCalibrationLocked,
      })
      .from(performanceReviews)
      .where(
        and(
          eq(performanceReviews.prvOrgId, orgId),
          eq(performanceReviews.prvPcyId, input.pcyId),
          eq(performanceReviews.prvEmpId, targetEmpId)
        )
      )
      .limit(1);

    assertGoalEditableForActor(
      actorKind,
      cycle.pcyStatus,
      review?.prvStatus ?? null,
      review?.prvIsCalibrationLocked ?? false
    );

    if (!review) {
      await tx.insert(performanceReviews).values({
        prvOrgId: orgId,
        prvPcyId: cycle.pcyId,
        prvEmpId: targetEmp.empId,
        prvOuId: targetEmp.empOuId,
        prvManagerEmpId: targetEmp.empReportsToEmpId,
        prvStatus: "NOT_STARTED",
      });
    }

    const [created] = await tx
      .insert(performanceGoals)
      .values({
        pglOrgId: orgId,
        pglPcyId: input.pcyId,
        pglEmpId: targetEmp.empId,
        pglOuId: targetEmp.empOuId,
        pglKind: input.kind,
        pglTitle: input.title,
        pglDescription: input.description,
        pglKeyResultsJson: input.keyResults,
        pglWeightPct: input.weightPct,
        pglProgressPct: input.progressPct,
        pglStatus: input.status,
        pglCreatedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_GOAL_CREATED",
      entityTable: "performance_goals",
      entityId: created.pglId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        pcy_code: cycle.pcyCode,
        pgl_kind: created.pglKind,
        pgl_weight_pct: created.pglWeightPct,
        emp_code: targetEmp.empCode,
        summary: `Added ${created.pglKind} goal (${created.pglWeightPct}%) for ${targetEmp.empCode} in ${cycle.pcyCode}.`,
      },
    });

    return {
      ok: true as const,
      goal: {
        pglId: created.pglId,
        pglPcyId: created.pglPcyId,
        pglEmpId: created.pglEmpId,
        empCode: targetEmp.empCode,
        empLegalFullName: targetEmp.empLegalFullName,
        pglOuId: created.pglOuId,
        empOuName: unit?.ouName ?? "Headquarters",
        pglKind: created.pglKind,
        pglTitle: created.pglTitle,
        pglDescription: created.pglDescription,
        pglKeyResults: Array.isArray(created.pglKeyResultsJson)
          ? created.pglKeyResultsJson
          : [],
        pglWeightPct: created.pglWeightPct,
        pglProgressPct: created.pglProgressPct,
        pglSelfScoreX100: created.pglSelfScoreX100,
        pglManagerScoreX100: created.pglManagerScoreX100,
        pglStatus: created.pglStatus,
        pglUpdatedAt: created.pglUpdatedAt.toISOString(),
        isSelf: created.pglEmpId === ctx.employee?.empId,
      },
      message: `Added ${created.pglKind} goal (${created.pglWeightPct}%) for ${targetEmp.empLegalFullName}.`,
    };
  });
}

/**
 * `PATCH /api/workspace/performance/goals/[pglId]`
 */
export async function updatePerformanceGoal(
  ctx: VerifiedSessionContext,
  pglId: string,
  input: z.infer<typeof updatePerformanceGoalSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly goal: PerformanceGoalDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [goal] = await tx
      .select()
      .from(performanceGoals)
      .where(
        and(eq(performanceGoals.pglOrgId, orgId), eq(performanceGoals.pglId, pglId))
      )
      .limit(1);

    if (!goal) {
      throw new ModuleError(404, "404_GOAL_NOT_FOUND", "Performance goal not found.");
    }

    const [[cycle], [targetEmp], [unit], [review]] = await Promise.all([
      tx
        .select()
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyId, goal.pglPcyId))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empOuId: employees.empOuId,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(eq(employees.empId, goal.pglEmpId))
        .limit(1),
      tx
        .select({
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, goal.pglOuId))
        .limit(1),
      tx
        .select({
          prvStatus: performanceReviews.prvStatus,
          prvIsCalibrationLocked: performanceReviews.prvIsCalibrationLocked,
        })
        .from(performanceReviews)
        .where(
          and(
            eq(performanceReviews.prvOrgId, orgId),
            eq(performanceReviews.prvPcyId, goal.pglPcyId),
            eq(performanceReviews.prvEmpId, goal.pglEmpId)
          )
        )
        .limit(1),
    ]);

    if (!cycle || !targetEmp) {
      throw new ModuleError(404, "404_GOAL_NOT_FOUND", "Goal parent record missing.");
    }

    const actorKind = await authorizeGoalMutationScope(
      tx,
      ctx,
      targetEmp,
      unit?.ouMaterializedPath ?? "/hq/"
    );

    assertGoalEditableForActor(
      actorKind,
      cycle.pcyStatus,
      review?.prvStatus ?? null,
      review?.prvIsCalibrationLocked ?? false
    );

    const [updated] = await tx
      .update(performanceGoals)
      .set({
        ...(input.kind !== undefined ? { pglKind: input.kind } : {}),
        ...(input.title !== undefined ? { pglTitle: input.title } : {}),
        ...(input.description !== undefined
          ? { pglDescription: input.description }
          : {}),
        ...(input.keyResults !== undefined
          ? { pglKeyResultsJson: input.keyResults }
          : {}),
        ...(input.weightPct !== undefined ? { pglWeightPct: input.weightPct } : {}),
        ...(input.progressPct !== undefined
          ? { pglProgressPct: input.progressPct }
          : {}),
        ...(input.status !== undefined ? { pglStatus: input.status } : {}),
        pglUpdatedAt: sql`now()`,
      })
      .where(eq(performanceGoals.pglId, pglId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_GOAL_UPDATED",
      entityTable: "performance_goals",
      entityId: pglId,
      ouId: goal.pglOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        pgl_weight_pct: goal.pglWeightPct,
        pgl_progress_pct: goal.pglProgressPct,
        pgl_status: goal.pglStatus,
      },
      afterJson: {
        pgl_weight_pct: updated.pglWeightPct,
        pgl_progress_pct: updated.pglProgressPct,
        pgl_status: updated.pglStatus,
        summary: `Updated ${updated.pglKind} goal (${updated.pglWeightPct}%) for ${targetEmp.empCode}.`,
      },
    });

    return {
      ok: true as const,
      goal: {
        pglId: updated.pglId,
        pglPcyId: updated.pglPcyId,
        pglEmpId: updated.pglEmpId,
        empCode: targetEmp.empCode,
        empLegalFullName: targetEmp.empLegalFullName,
        pglOuId: updated.pglOuId,
        empOuName: unit?.ouName ?? "Headquarters",
        pglKind: updated.pglKind,
        pglTitle: updated.pglTitle,
        pglDescription: updated.pglDescription,
        pglKeyResults: Array.isArray(updated.pglKeyResultsJson)
          ? updated.pglKeyResultsJson
          : [],
        pglWeightPct: updated.pglWeightPct,
        pglProgressPct: updated.pglProgressPct,
        pglSelfScoreX100: updated.pglSelfScoreX100,
        pglManagerScoreX100: updated.pglManagerScoreX100,
        pglStatus: updated.pglStatus,
        pglUpdatedAt: updated.pglUpdatedAt.toISOString(),
        isSelf: updated.pglEmpId === ctx.employee?.empId,
      },
      message: `Updated goal "${updated.pglTitle}".`,
    };
  });
}

/**
 * `DELETE /api/workspace/performance/goals/[pglId]`
 */
export async function deletePerformanceGoal(
  ctx: VerifiedSessionContext,
  pglId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly pglId: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [goal] = await tx
      .select()
      .from(performanceGoals)
      .where(
        and(eq(performanceGoals.pglOrgId, orgId), eq(performanceGoals.pglId, pglId))
      )
      .limit(1);

    if (!goal) {
      throw new ModuleError(404, "404_GOAL_NOT_FOUND", "Performance goal not found.");
    }

    const [[cycle], [targetEmp], [unit], [review]] = await Promise.all([
      tx
        .select({ pcyStatus: performanceCycles.pcyStatus })
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyId, goal.pglPcyId))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empOuId: employees.empOuId,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(eq(employees.empId, goal.pglEmpId))
        .limit(1),
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, goal.pglOuId))
        .limit(1),
      tx
        .select({
          prvStatus: performanceReviews.prvStatus,
          prvIsCalibrationLocked: performanceReviews.prvIsCalibrationLocked,
        })
        .from(performanceReviews)
        .where(
          and(
            eq(performanceReviews.prvOrgId, orgId),
            eq(performanceReviews.prvPcyId, goal.pglPcyId),
            eq(performanceReviews.prvEmpId, goal.pglEmpId)
          )
        )
        .limit(1),
    ]);

    if (!cycle || !targetEmp) {
      throw new ModuleError(404, "404_GOAL_NOT_FOUND", "Goal parent record missing.");
    }

    const actorKind = await authorizeGoalMutationScope(
      tx,
      ctx,
      targetEmp,
      unit?.ouMaterializedPath ?? "/hq/"
    );

    assertGoalEditableForActor(
      actorKind,
      cycle.pcyStatus,
      review?.prvStatus ?? null,
      review?.prvIsCalibrationLocked ?? false
    );

    await tx.delete(performanceGoals).where(eq(performanceGoals.pglId, pglId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_GOAL_DELETED",
      entityTable: "performance_goals",
      entityId: pglId,
      ouId: goal.pglOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        pgl_title: goal.pglTitle,
        pgl_weight_pct: goal.pglWeightPct,
        emp_code: targetEmp.empCode,
      },
      afterJson: {
        summary: `Deleted ${goal.pglKind} goal for ${targetEmp.empCode}.`,
      },
    });

    return {
      ok: true as const,
      pglId,
      message: "Removed performance goal.",
    };
  });
}

function validateSubmittedGoalScores(params: {
  readonly allReviewGoals: readonly (typeof performanceGoals.$inferSelect)[];
  readonly submittedScores: readonly { readonly pglId: string; readonly scoreX100: number }[];
  readonly ratingScaleMax: number;
  readonly requireWeightSum100: boolean;
}): {
  readonly activeGoalsById: Map<string, typeof performanceGoals.$inferSelect>;
  readonly weightedScoreX100: number;
} {
  const {
    allReviewGoals,
    submittedScores,
    ratingScaleMax,
    requireWeightSum100,
  } = params;

  const activeGoals = allReviewGoals.filter((g) => g.pglStatus !== "CANCELLED");
  const cancelledIds = new Set(
    allReviewGoals.filter((g) => g.pglStatus === "CANCELLED").map((g) => g.pglId)
  );
  const activeGoalsById = new Map(activeGoals.map((g) => [g.pglId, g]));

  const weightCheck = validateGoalWeights(
    activeGoals.map((g) => ({ weightPct: g.pglWeightPct, status: g.pglStatus })),
    requireWeightSum100
  );
  if (!weightCheck.ok) {
    throw new ModuleError(422, weightCheck.code, weightCheck.message);
  }

  const seenIds = new Set<string>();
  const scoredInputs: Array<{ weightPct: number; scoreX100: number; status: PerfGoalStatus }> = [];

  for (const entry of submittedScores) {
    if (seenIds.has(entry.pglId)) {
      throw new ModuleError(
        422,
        "422_DUPLICATE_GOAL_SCORE",
        "Duplicate goal score submitted for the same goal identifier."
      );
    }
    seenIds.add(entry.pglId);

    if (cancelledIds.has(entry.pglId)) {
      throw new ModuleError(
        422,
        "422_INVALID_GOAL_SCORES",
        "Cancelled goals cannot be scored."
      );
    }

    const ownedGoal = activeGoalsById.get(entry.pglId);
    if (!ownedGoal) {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN",
        "403 Forbidden (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN): Submitted goal ID does not belong to this employee review."
      );
    }

    const maxScoreX100 = ratingScaleMax * 100;
    if (
      !Number.isInteger(entry.scoreX100) ||
      entry.scoreX100 < 100 ||
      entry.scoreX100 > maxScoreX100
    ) {
      throw new ModuleError(
        422,
        "422_SCORE_OUT_OF_SCALE_BOUNDS",
        `Score must be between 1.00 and ${ratingScaleMax}.00 on this cycle's ${ratingScaleMax}-point rating scale.`
      );
    }

    scoredInputs.push({
      weightPct: ownedGoal.pglWeightPct,
      scoreX100: entry.scoreX100,
      status: ownedGoal.pglStatus,
    });
  }

  // Every active non-CANCELLED goal for the review must be scored
  const missingCount = activeGoals.filter((g) => !seenIds.has(g.pglId)).length;
  if (missingCount > 0) {
    throw new ModuleError(
      422,
      "422_INCOMPLETE_GOAL_SCORES",
      `All active goals must be scored before submitting (${missingCount} goal(s) missing).`
    );
  }

  const computed = computeWeightedScoreX100(scoredInputs, ratingScaleMax);
  if (!computed.ok) {
    throw new ModuleError(422, computed.code, computed.message);
  }

  return {
    activeGoalsById,
    weightedScoreX100: computed.weightedScoreX100,
  };
}

/**
 * `POST /api/workspace/performance/reviews/[prvId]/self-review`
 */
export async function submitSelfReview(
  ctx: VerifiedSessionContext,
  prvId: string,
  input: z.infer<typeof submitSelfReviewSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly prvId: string;
  readonly selfWeightedScoreX100: number;
  readonly status: PerfReviewStatus;
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [review] = await tx
      .select()
      .from(performanceReviews)
      .where(
        and(
          eq(performanceReviews.prvOrgId, orgId),
          eq(performanceReviews.prvId, prvId)
        )
      )
      .limit(1);

    if (!review) {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Performance review not found."
      );
    }

    if (!ctx.employee?.empId || review.prvEmpId !== ctx.employee.empId) {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN",
        "403 Forbidden (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN): You can only submit your own self-review."
      );
    }

    const [cycle] = await tx
      .select()
      .from(performanceCycles)
      .where(eq(performanceCycles.pcyId, review.prvPcyId))
      .limit(1);

    if (!cycle) {
      throw new ModuleError(404, "404_CYCLE_NOT_FOUND", "Performance cycle not found.");
    }

    if (
      cycle.pcyStatus === "CLOSED" ||
      review.prvIsCalibrationLocked ||
      review.prvStatus === "CALIBRATED" ||
      review.prvStatus === "ACKNOWLEDGED"
    ) {
      throw new ModuleError(
        409,
        "409_PERFORMANCE_REVIEW_LOCKED",
        "Self-review cannot be submitted on a locked or closed review."
      );
    }

    if (cycle.pcyStatus !== "SELF_REVIEW") {
      throw new ModuleError(
        409,
        "409_INVALID_CYCLE_STAGE",
        `Self-reviews are accepted only during the SELF_REVIEW stage (currently ${cycle.pcyStatus}).`
      );
    }

    if (review.prvStatus !== "NOT_STARTED" && review.prvStatus !== "SELF_SUBMITTED") {
      throw new ModuleError(
        409,
        "409_INVALID_CYCLE_STAGE",
        `Self-review cannot be edited once review status is ${review.prvStatus}.`
      );
    }

    const allReviewGoals = await tx
      .select()
      .from(performanceGoals)
      .where(
        and(
          eq(performanceGoals.pglOrgId, orgId),
          eq(performanceGoals.pglPcyId, review.prvPcyId),
          eq(performanceGoals.pglEmpId, review.prvEmpId)
        )
      );

    const { weightedScoreX100 } = validateSubmittedGoalScores({
      allReviewGoals,
      submittedScores: input.scores,
      ratingScaleMax: cycle.pcyRatingScaleMax,
      requireWeightSum100: cycle.pcyRequireWeightSum100,
    });

    for (const entry of input.scores) {
      await tx
        .update(performanceGoals)
        .set({
          pglSelfScoreX100: entry.scoreX100,
          ...(entry.progressPct !== undefined
            ? { pglProgressPct: entry.progressPct }
            : {}),
          pglUpdatedAt: sql`now()`,
        })
        .where(
          and(
            eq(performanceGoals.pglOrgId, orgId),
            eq(performanceGoals.pglPcyId, review.prvPcyId),
            eq(performanceGoals.pglEmpId, review.prvEmpId),
            eq(performanceGoals.pglId, entry.pglId)
          )
        );
    }

    const [updated] = await tx
      .update(performanceReviews)
      .set({
        prvSelfSummary: input.selfSummary,
        prvSelfWeightedScoreX100: weightedScoreX100,
        prvSelfSubmittedAt: sql`now()`,
        prvStatus: "SELF_SUBMITTED",
        prvUpdatedAt: sql`now()`,
      })
      .where(eq(performanceReviews.prvId, prvId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_SELF_REVIEW_SUBMITTED",
      entityTable: "performance_reviews",
      entityId: prvId,
      ouId: review.prvOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { prv_status: review.prvStatus },
      afterJson: {
        pcy_code: cycle.pcyCode,
        prv_status: updated.prvStatus,
        goal_count: input.scores.length,
        summary: `Submitted self-review for cycle ${cycle.pcyCode}.`,
      },
    });

    return {
      ok: true as const,
      prvId,
      selfWeightedScoreX100: weightedScoreX100,
      status: updated.prvStatus,
      message: `Self-review submitted for ${cycle.pcyCode}.`,
    };
  });
}

/**
 * `POST /api/workspace/performance/reviews/[prvId]/manager-review`
 * Allowed during `MANAGER_REVIEW` and `CALIBRATION` on unlocked reviews.
 */
export async function submitManagerReview(
  ctx: VerifiedSessionContext,
  prvId: string,
  input: z.infer<typeof submitManagerReviewSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly prvId: string;
  readonly managerWeightedScoreX100: number;
  readonly managerRatingBand: PerfRatingBand;
  readonly status: PerfReviewStatus;
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);
  const hrRole = isHrPerformanceRole(ctx);
  const managerRole = isManagerPerformanceRole(ctx);

  if (!hrRole && !managerRole) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      `403 Forbidden (403_ROUTE_FORBIDDEN): Security group ${ctx.roleCode} cannot submit manager performance reviews.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [review] = await tx
      .select()
      .from(performanceReviews)
      .where(
        and(
          eq(performanceReviews.prvOrgId, orgId),
          eq(performanceReviews.prvId, prvId)
        )
      )
      .limit(1);

    if (!review) {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Performance review not found."
      );
    }

    const [[targetEmp], [unit], [cycle]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(eq(employees.empId, review.prvEmpId))
        .limit(1),
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, review.prvOuId))
        .limit(1),
      tx
        .select()
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyId, review.prvPcyId))
        .limit(1),
    ]);

    if (!targetEmp || !cycle) {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Review parent employee or cycle missing."
      );
    }

    // SEC-05 Anti-Self-Approval runs BEFORE reporting-tree / OU scope checks
    assertPerformanceSelfApprovalGuard(ctx, targetEmp, "submitting a manager review");

    if (hrRole) {
      requireAal2(ctx, { forceForAll: true });
      assertOuScope(ctx, unit?.ouMaterializedPath ?? "/hq/");
    } else {
      await assertReportingTreeScope(ctx, targetEmp.empId, {
        includeSelf: false,
        tx,
      });
    }

    if (
      cycle.pcyStatus === "CLOSED" ||
      review.prvIsCalibrationLocked ||
      review.prvStatus === "CALIBRATED" ||
      review.prvStatus === "ACKNOWLEDGED"
    ) {
      throw new ModuleError(
        409,
        "409_PERFORMANCE_REVIEW_LOCKED",
        "Manager review cannot be modified after calibration lock, acknowledgment, or cycle close."
      );
    }

    if (
      cycle.pcyStatus !== "MANAGER_REVIEW" &&
      cycle.pcyStatus !== "CALIBRATION"
    ) {
      throw new ModuleError(
        409,
        "409_INVALID_CYCLE_STAGE",
        `Manager reviews are accepted only during MANAGER_REVIEW or CALIBRATION stages (currently ${cycle.pcyStatus}).`
      );
    }

    const allReviewGoals = await tx
      .select()
      .from(performanceGoals)
      .where(
        and(
          eq(performanceGoals.pglOrgId, orgId),
          eq(performanceGoals.pglPcyId, review.prvPcyId),
          eq(performanceGoals.pglEmpId, review.prvEmpId)
        )
      );

    const { weightedScoreX100 } = validateSubmittedGoalScores({
      allReviewGoals,
      submittedScores: input.scores,
      ratingScaleMax: cycle.pcyRatingScaleMax,
      requireWeightSum100: cycle.pcyRequireWeightSum100,
    });

    const managerRatingBand = resolveRatingBand(
      weightedScoreX100,
      cycle.pcyRatingScaleMax
    );

    for (const entry of input.scores) {
      await tx
        .update(performanceGoals)
        .set({
          pglManagerScoreX100: entry.scoreX100,
          pglUpdatedAt: sql`now()`,
        })
        .where(
          and(
            eq(performanceGoals.pglOrgId, orgId),
            eq(performanceGoals.pglPcyId, review.prvPcyId),
            eq(performanceGoals.pglEmpId, review.prvEmpId),
            eq(performanceGoals.pglId, entry.pglId)
          )
        );
    }

    const [updated] = await tx
      .update(performanceReviews)
      .set({
        prvManagerSummary: input.managerSummary,
        prvManagerStrengths: input.managerStrengths,
        prvManagerGrowthAreas: input.managerGrowthAreas,
        prvManagerWeightedScoreX100: weightedScoreX100,
        prvManagerRatingBand: managerRatingBand,
        prvManagerSubmittedByUsrId: ctx.user.id,
        prvManagerSubmittedAt: sql`now()`,
        prvStatus: "MANAGER_SUBMITTED",
        prvUpdatedAt: sql`now()`,
      })
      .where(eq(performanceReviews.prvId, prvId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_MANAGER_REVIEW_SUBMITTED",
      entityTable: "performance_reviews",
      entityId: prvId,
      ouId: review.prvOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { prv_status: review.prvStatus },
      afterJson: {
        pcy_code: cycle.pcyCode,
        emp_code: targetEmp.empCode,
        prv_status: updated.prvStatus,
        goal_count: input.scores.length,
        summary: `Submitted manager review for ${targetEmp.empCode} (${cycle.pcyCode}).`,
      },
    });

    return {
      ok: true as const,
      prvId,
      managerWeightedScoreX100: weightedScoreX100,
      managerRatingBand,
      status: updated.prvStatus,
      message: `Manager review submitted for ${targetEmp.empCode}.`,
    };
  });
}

/**
 * `POST /api/workspace/performance/reviews/[prvId]/calibrate`
 * HR/Owner + AAL2 + OU scope + Anti-Self-Approval during `CALIBRATION`.
 */
export async function calibratePerformanceReview(
  ctx: VerifiedSessionContext,
  prvId: string,
  input: z.infer<typeof calibrateReviewSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly prvId: string;
  readonly calibratedScoreX100: number;
  readonly calibratedRatingBand: PerfRatingBand;
  readonly status: PerfReviewStatus;
  readonly message: string;
}> {
  const { orgId, memId } = assertHrPerformanceAdmin(ctx);

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT prv_id, prv_pcy_id, prv_emp_id, prv_ou_id, prv_status, prv_is_calibration_locked
      FROM public.performance_reviews
      WHERE prv_org_id = ${orgId}::uuid
        AND prv_id = ${prvId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        prv_id?: unknown;
        prv_pcy_id?: unknown;
        prv_emp_id?: unknown;
        prv_ou_id?: unknown;
        prv_status?: unknown;
        prv_is_calibration_locked?: unknown;
      }>
    )[0];

    if (!locked || typeof locked.prv_id !== "string") {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Performance review not found."
      );
    }

    const [[targetEmp], [unit], [cycle]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empMemId: employees.empMemId,
          empWorkEmail: employees.empWorkEmail,
          empPersonalEmail: employees.empPersonalEmail,
        })
        .from(employees)
        .where(eq(employees.empId, String(locked.prv_emp_id)))
        .limit(1),
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, String(locked.prv_ou_id)))
        .limit(1),
      tx
        .select()
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyId, String(locked.prv_pcy_id)))
        .limit(1),
    ]);

    if (!targetEmp || !cycle) {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Review parent employee or cycle missing."
      );
    }

    assertPerformanceSelfApprovalGuard(ctx, targetEmp, "calibrating");
    assertOuScope(ctx, unit?.ouMaterializedPath ?? "/hq/");

    if (
      cycle.pcyStatus === "CLOSED" ||
      locked.prv_is_calibration_locked === true ||
      locked.prv_status === "CALIBRATED" ||
      locked.prv_status === "ACKNOWLEDGED"
    ) {
      throw new ModuleError(
        409,
        "409_PERFORMANCE_REVIEW_LOCKED",
        "This performance review is already calibrated, acknowledged, or closed."
      );
    }

    if (cycle.pcyStatus !== "CALIBRATION") {
      throw new ModuleError(
        409,
        "409_INVALID_CYCLE_STAGE",
        `Calibration lock is allowed only during the CALIBRATION stage (currently ${cycle.pcyStatus}).`
      );
    }

    const maxScoreX100 = cycle.pcyRatingScaleMax * 100;
    if (
      !Number.isInteger(input.calibratedScoreX100) ||
      input.calibratedScoreX100 < 100 ||
      input.calibratedScoreX100 > maxScoreX100
    ) {
      throw new ModuleError(
        422,
        "422_SCORE_OUT_OF_SCALE_BOUNDS",
        `Calibrated score must be between 1.00 and ${cycle.pcyRatingScaleMax}.00 on this cycle's ${cycle.pcyRatingScaleMax}-point rating scale.`
      );
    }

    const band =
      input.calibratedRatingBand ??
      resolveRatingBand(input.calibratedScoreX100, cycle.pcyRatingScaleMax);

    await tx
      .update(performanceReviews)
      .set({
        prvCalibratedScoreX100: input.calibratedScoreX100,
        prvCalibratedRatingBand: band,
        prvCalibrationNotes: input.calibrationNotes,
        prvCalibratedByUsrId: ctx.user.id,
        prvCalibratedAt: sql`now()`,
        prvIsCalibrationLocked: true,
        prvStatus: "CALIBRATED",
        prvUpdatedAt: sql`now()`,
      })
      .where(eq(performanceReviews.prvId, prvId));

    // Lock active goals upon calibration lock
    await tx
      .update(performanceGoals)
      .set({ pglStatus: "LOCKED", pglUpdatedAt: sql`now()` })
      .where(
        and(
          eq(performanceGoals.pglOrgId, orgId),
          eq(performanceGoals.pglPcyId, cycle.pcyId),
          eq(performanceGoals.pglEmpId, targetEmp.empId),
          ne(performanceGoals.pglStatus, "CANCELLED")
        )
      );

    // Strictly non-PII outbox notification (ZERO scores, ratings, or notes in email!)
    const recipientEmail =
      targetEmp.empWorkEmail ?? targetEmp.empPersonalEmail ?? undefined;
    await enqueueOutboxJob(tx, {
      orgId,
      jobType: "PERFORMANCE_REVIEW_READY_NOTICE",
      idempotencyKey: `perf-ready-${cycle.pcyId}-${prvId}`,
      payloadJson: {
        ...(recipientEmail ? { recipientEmail } : {}),
        cycleCode: cycle.pcyCode,
        summary: `Your performance review for cycle ${cycle.pcyCode} is ready for RA 8792 electronic acknowledgment in My Workspace -> Performance. Sign in to review securely.`,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_REVIEW_CALIBRATED",
      entityTable: "performance_reviews",
      entityId: prvId,
      ouId: String(locked.prv_ou_id),
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { prv_status: String(locked.prv_status) },
      afterJson: {
        pcy_code: cycle.pcyCode,
        emp_code: targetEmp.empCode,
        prv_status: "CALIBRATED",
        prv_is_calibration_locked: true,
        summary: `Locked calibration for ${targetEmp.empCode} (${cycle.pcyCode}) and notified employee via non-PII outbox.`,
      },
    });

    return {
      ok: true as const,
      prvId,
      calibratedScoreX100: input.calibratedScoreX100,
      calibratedRatingBand: band,
      status: "CALIBRATED" as const,
      message: `Locked calibration for ${targetEmp.empLegalFullName} (${cycle.pcyCode}).`,
    };
  });

  await dispatchConsoleOutboxJobs(orgId, { maxBatch: 20 }).catch(() => {});
  return outcome;
}

/**
 * `POST /api/workspace/performance/reviews/[prvId]/acknowledge`
 * Strictly own RA 8792 e-acknowledgment allowed whenever `CALIBRATED` +
 * `prv_is_calibration_locked = true` (even if the cycle is already `CLOSED`).
 */
export async function acknowledgePerformanceReview(
  ctx: VerifiedSessionContext,
  prvId: string,
  input: z.infer<typeof acknowledgeReviewSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly prvId: string;
  readonly archivedDocId: string;
  readonly archivedPdfSha256: string;
  readonly status: "ACKNOWLEDGED";
  readonly message: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);
  if (input.consentChecked !== true) {
    throw new ModuleError(
      422,
      "422_CONSENT_REQUIRED",
      "You must explicitly check the RA 8792 electronic acknowledgment consent checkbox."
    );
  }
  const typedLegalName = input.typedLegalName.trim();
  if (typedLegalName.length < 2) {
    throw new ModuleError(
      422,
      "422_INVALID_TYPED_NAME",
      "Enter your typed legal full name (at least 2 characters) to complete acknowledgment."
    );
  }

  const storage = getStorageProvider();
  let uploadedObjectKey: string | null = null;

  try {
    return await withTenantContext(orgId, async (tx) => {
      await assertPerformanceEntitlementAccess(tx, orgId, "WRITE", {
        actorUsrId: ctx.user.id,
        requestMeta,
      });

      const lockedRows = await tx.execute(sql`
        SELECT prv_id, prv_pcy_id, prv_emp_id, prv_ou_id, prv_manager_emp_id,
               prv_status, prv_is_calibration_locked,
               prv_self_summary, prv_self_weighted_score_x100,
               prv_manager_summary, prv_manager_strengths, prv_manager_growth_areas,
               prv_manager_weighted_score_x100, prv_manager_rating_band,
               prv_calibrated_score_x100, prv_calibrated_rating_band,
               prv_calibration_notes, prv_calibrated_at
        FROM public.performance_reviews
        WHERE prv_org_id = ${orgId}::uuid
          AND prv_id = ${prvId}::uuid
        FOR UPDATE
      `);

      const locked = (
        lockedRows as unknown as Array<{
          prv_id?: unknown;
          prv_pcy_id?: unknown;
          prv_emp_id?: unknown;
          prv_ou_id?: unknown;
          prv_manager_emp_id?: unknown;
          prv_status?: unknown;
          prv_is_calibration_locked?: unknown;
          prv_self_summary?: unknown;
          prv_self_weighted_score_x100?: unknown;
          prv_manager_summary?: unknown;
          prv_manager_strengths?: unknown;
          prv_manager_growth_areas?: unknown;
          prv_manager_weighted_score_x100?: unknown;
          prv_manager_rating_band?: unknown;
          prv_calibrated_score_x100?: unknown;
          prv_calibrated_rating_band?: unknown;
          prv_calibration_notes?: unknown;
          prv_calibrated_at?: unknown;
        }>
      )[0];

      if (!locked || typeof locked.prv_id !== "string") {
        throw new ModuleError(
          404,
          "404_REVIEW_NOT_FOUND",
          "Performance review not found."
        );
      }

      if (!ctx.employee?.empId || String(locked.prv_emp_id) !== ctx.employee.empId) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN",
          "403 Forbidden (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN): You can only acknowledge your own performance review."
        );
      }

      if (locked.prv_status === "ACKNOWLEDGED") {
        throw new ModuleError(
          409,
          "409_ALREADY_ACKNOWLEDGED",
          "This performance review has already been electronically acknowledged."
        );
      }

      // Precision Check #4: Allow acknowledgment whenever CALIBRATED + locked, even if cycle is CLOSED
      if (
        locked.prv_status !== "CALIBRATED" ||
        locked.prv_is_calibration_locked !== true ||
        locked.prv_calibrated_score_x100 === null ||
        locked.prv_calibrated_score_x100 === undefined ||
        !locked.prv_calibrated_rating_band
      ) {
        throw new ModuleError(
          409,
          "409_CALIBRATION_LOCK_REQUIRED",
          "A review must be calibrated and locked by HR before it can be acknowledged."
        );
      }

      const [[cycle], [emp], [unit], goalRows] = await Promise.all([
        tx
          .select()
          .from(performanceCycles)
          .where(eq(performanceCycles.pcyId, String(locked.prv_pcy_id)))
          .limit(1),
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
          })
          .from(employees)
          .where(eq(employees.empId, String(locked.prv_emp_id)))
          .limit(1),
        tx
          .select({ ouName: orgUnits.ouName })
          .from(orgUnits)
          .where(eq(orgUnits.ouId, String(locked.prv_ou_id)))
          .limit(1),
        tx
          .select()
          .from(performanceGoals)
          .where(
            and(
              eq(performanceGoals.pglOrgId, orgId),
              eq(performanceGoals.pglPcyId, String(locked.prv_pcy_id)),
              eq(performanceGoals.pglEmpId, String(locked.prv_emp_id)),
              ne(performanceGoals.pglStatus, "CANCELLED")
            )
          )
          .orderBy(asc(performanceGoals.pglCreatedAt)),
      ]);

      const mgrRow =
        typeof locked.prv_manager_emp_id === "string"
          ? (
              await tx
                .select({ empLegalFullName: employees.empLegalFullName })
                .from(employees)
                .where(eq(employees.empId, locked.prv_manager_emp_id))
                .limit(1)
            )[0]
          : undefined;

      if (!cycle || !emp) {
        throw new ModuleError(
          404,
          "404_REVIEW_NOT_FOUND",
          "Parent cycle or employee record missing."
        );
      }

      const docId = randomUUID();
      const ackNow = new Date();
      const ackIso = ackNow.toISOString();
      const todayIso = ackIso.slice(0, 10);
      const retentionUntil = computeStatutoryRetentionUntil(
        "CIVIL_CONTRACT_4Y",
        todayIso
      );
      const fileName = sanitizeRfc6266Filename(
        `performance-review-${safeFileSegment(cycle.pcyCode)}-${safeFileSegment(emp.empCode)}.pdf`
      );
      const objectKey = buildCanonicalVaultObjectKey({
        orgId,
        empId: emp.empId,
        docId,
        fileName,
      });

      const calibratedAtUtc =
        locked.prv_calibrated_at instanceof Date
          ? locked.prv_calibrated_at.toISOString()
          : typeof locked.prv_calibrated_at === "string"
            ? locked.prv_calibrated_at
            : ackIso;

      const { buffer, sha256Hex } = buildPerformanceReviewPdf({
        orgName: ctx.activeOrg!.orgName,
        cycleCode: cycle.pcyCode,
        cycleTitle: cycle.pcyTitle,
        cycleKind: cycle.pcyKind,
        periodStartDate: cycle.pcyPeriodStartDate,
        periodEndDate: cycle.pcyPeriodEndDate,
        ratingScaleMax: cycle.pcyRatingScaleMax,
        reviewId: prvId,
        docId,
        employeeCode: emp.empCode,
        employeeName: emp.empLegalFullName,
        orgUnitName: unit?.ouName ?? "Headquarters",
        managerName: mgrRow?.empLegalFullName ?? "Unassigned",
        goals: goalRows.map((g) => ({
          kind: g.pglKind,
          title: g.pglTitle,
          weightPct: g.pglWeightPct,
          progressPct: g.pglProgressPct,
          selfScoreX100: g.pglSelfScoreX100,
          managerScoreX100: g.pglManagerScoreX100,
          keyResults: Array.isArray(g.pglKeyResultsJson)
            ? g.pglKeyResultsJson
            : [],
        })),
        selfSummary:
          typeof locked.prv_self_summary === "string"
            ? locked.prv_self_summary
            : null,
        selfWeightedScoreX100:
          typeof locked.prv_self_weighted_score_x100 === "number"
            ? locked.prv_self_weighted_score_x100
            : null,
        managerSummary:
          typeof locked.prv_manager_summary === "string"
            ? locked.prv_manager_summary
            : null,
        managerStrengths:
          typeof locked.prv_manager_strengths === "string"
            ? locked.prv_manager_strengths
            : null,
        managerGrowthAreas:
          typeof locked.prv_manager_growth_areas === "string"
            ? locked.prv_manager_growth_areas
            : null,
        managerWeightedScoreX100:
          typeof locked.prv_manager_weighted_score_x100 === "number"
            ? locked.prv_manager_weighted_score_x100
            : null,
        managerRatingBand:
          typeof locked.prv_manager_rating_band === "string"
            ? (locked.prv_manager_rating_band as PerfRatingBand)
            : null,
        calibratedScoreX100: Number(locked.prv_calibrated_score_x100),
        calibratedRatingBand:
          locked.prv_calibrated_rating_band as PerfRatingBand,
        calibrationNotes:
          typeof locked.prv_calibration_notes === "string"
            ? locked.prv_calibration_notes
            : null,
        calibratedAtUtc,
        signerEmail: ctx.user.email,
        typedLegalName,
        employeeComment: input.employeeComment.trim() || null,
        acknowledgedAtUtc: ackIso,
        ackIpAddress: (requestMeta.ipAddress ?? "unknown").slice(0, 64),
        ackUserAgent: (requestMeta.userAgent ?? "Loombrace Web Client").slice(
          0,
          256
        ),
        verificationDigestHint: `${cycle.pcyCode}:${emp.empCode}:CIVIL_CONTRACT_4Y`,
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
        docEmpId: emp.empId,
        docOuId: String(locked.prv_ou_id),
        docTplId: null,
        docTitle: `Performance Review — ${cycle.pcyCode} (${emp.empCode})`,
        docCategory: "PERFORMANCE_REVIEW",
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
        docSubmittedAt: ackNow,
        docVerifiedByMemId: memId,
        docVerifiedAt: ackNow,
      });

      await tx
        .update(performanceReviews)
        .set({
          prvStatus: "ACKNOWLEDGED",
          prvAckConsentChecked: true,
          prvAckTypedName: typedLegalName,
          prvAckEmployeeComment: input.employeeComment.trim() || null,
          prvAckIp: (requestMeta.ipAddress ?? "unknown").slice(0, 64),
          prvAckUserAgent: (
            requestMeta.userAgent ?? "Loombrace Web Client"
          ).slice(0, 256),
          prvAcknowledgedAt: ackNow,
          prvArchivedDocId: docId,
          prvArchivedPdfSha256: sha256Hex,
          prvUpdatedAt: ackNow,
        })
        .where(eq(performanceReviews.prvId, prvId));

      await tx
        .update(performanceGoals)
        .set({ pglStatus: "COMPLETED", pglUpdatedAt: ackNow })
        .where(
          and(
            eq(performanceGoals.pglOrgId, orgId),
            eq(performanceGoals.pglPcyId, cycle.pcyId),
            eq(performanceGoals.pglEmpId, emp.empId),
            ne(performanceGoals.pglStatus, "CANCELLED")
          )
        );

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "PERFORMANCE_REVIEW_ACKNOWLEDGED",
        entityTable: "performance_reviews",
        entityId: prvId,
        ouId: String(locked.prv_ou_id),
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { prv_status: "CALIBRATED" },
        afterJson: {
          pcy_code: cycle.pcyCode,
          emp_code: emp.empCode,
          prv_status: "ACKNOWLEDGED",
          archived_doc_id: docId,
          archived_pdf_sha256: sha256Hex,
          retention_class: "CIVIL_CONTRACT_4Y",
          retention_until: retentionUntil,
          consent_checked: true,
          summary: `Completed RA 8792 electronic acknowledgment for ${cycle.pcyCode} and archived PDF under CIVIL_CONTRACT_4Y.`,
        },
      });

      return {
        ok: true as const,
        prvId,
        archivedDocId: docId,
        archivedPdfSha256: sha256Hex,
        status: "ACKNOWLEDGED" as const,
        message: `Acknowledged ${cycle.pcyCode} review and archived RA 8792 PDF copy to your 201 Vault.`,
      };
    });
  } catch (err) {
    if (uploadedObjectKey) {
      await storage.deleteStoredObject(uploadedObjectKey).catch(() => {});
    }
    throw err;
  }
}

/**
 * `GET /api/workspace/performance/reviews/[prvId]/preview`
 * Self-scoped (or OU-scoped HR/Owner AAL2) RAM-only `%PDF-1.4` stream.
 */
export async function streamPerformanceReviewPdfPreview(
  ctx: VerifiedSessionContext,
  prvId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly buffer: Buffer;
  readonly fileName: string;
  readonly sha256Hex: string;
}> {
  const { orgId, memId } = assertPerformanceTenantContext(ctx);
  const storage = getStorageProvider();

  const meta = await withTenantContext(orgId, async (tx) => {
    const [row] = await tx
      .select({
        prvId: performanceReviews.prvId,
        prvEmpId: performanceReviews.prvEmpId,
        prvOuId: performanceReviews.prvOuId,
        prvStatus: performanceReviews.prvStatus,
        prvArchivedDocId: performanceReviews.prvArchivedDocId,
        prvArchivedPdfSha256: performanceReviews.prvArchivedPdfSha256,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
        docStorageObjectKey: employeeDocuments.docStorageObjectKey,
        docFileName: employeeDocuments.docFileName,
        docStatus: employeeDocuments.docStatus,
        pcyCode: performanceCycles.pcyCode,
      })
      .from(performanceReviews)
      .innerJoin(
        performanceCycles,
        eq(performanceReviews.prvPcyId, performanceCycles.pcyId)
      )
      .innerJoin(orgUnits, eq(performanceReviews.prvOuId, orgUnits.ouId))
      .leftJoin(
        employeeDocuments,
        eq(performanceReviews.prvArchivedDocId, employeeDocuments.docId)
      )
      .where(
        and(
          eq(performanceReviews.prvOrgId, orgId),
          eq(performanceReviews.prvId, prvId)
        )
      )
      .limit(1);

    if (!row) {
      throw new ModuleError(
        404,
        "404_REVIEW_NOT_FOUND",
        "Performance review record not found."
      );
    }

    const isOwnReview = Boolean(
      ctx.employee?.empId && ctx.employee.empId === row.prvEmpId
    );
    if (!isOwnReview) {
      if (!isHrPerformanceRole(ctx)) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN",
          "403 Forbidden (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN): You can only preview your own acknowledged performance reviews."
        );
      }
      requireAal2(ctx, { forceForAll: true });
      assertOuScope(ctx, row.ouMaterializedPath);
    }

    if (
      row.prvStatus !== "ACKNOWLEDGED" ||
      !row.prvArchivedDocId ||
      !row.docStorageObjectKey ||
      row.docStatus === "DISPOSED"
    ) {
      throw new ModuleError(
        403,
        "403_REVIEW_NOT_ACKNOWLEDGED",
        "403 Forbidden (403_REVIEW_NOT_ACKNOWLEDGED): Archived PDF previews are available only after RA 8792 electronic acknowledgment."
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_REVIEW_PDF_VIEWED",
      entityTable: "performance_reviews",
      entityId: row.prvId,
      ouId: row.prvOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        pcy_code: row.pcyCode,
        doc_id: row.prvArchivedDocId,
        is_self: isOwnReview,
        summary: `Streamed archived performance review PDF for ${row.pcyCode}.`,
      },
    });

    return {
      objectKey: row.docStorageObjectKey,
      fileName: sanitizeRfc6266Filename(
        row.docFileName ?? `performance-review-${safeFileSegment(row.pcyCode)}.pdf`
      ),
      expectedSha256: row.prvArchivedPdfSha256,
    };
  });

  const { buffer } = await storage.getStoredObjectBuffer(meta.objectKey);
  const actualSha256 = computeSha256Hex(buffer);

  if (meta.expectedSha256 && actualSha256 !== meta.expectedSha256) {
    throw new ModuleError(
      409,
      "409_REVIEW_INTEGRITY_MISMATCH",
      "Stored performance review PDF SHA-256 digest does not match the immutable seal."
    );
  }

  return {
    buffer,
    fileName: meta.fileName,
    sha256Hex: actualSha256,
  };
}

/**
 * `GET /api/workspace/performance/cycles/[pcyId]/export`
 * AAL2 + HR OU-scoped/Global formula-safe RFC 4180 Calibration Summary CSV.
 */
export async function exportPerformanceCycleCsv(
  ctx: VerifiedSessionContext,
  pcyId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly csv: string;
  readonly filename: string;
  readonly rowCount: number;
}> {
  const { orgId, memId } = assertHrPerformanceAdmin(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertPerformanceEntitlementAccess(tx, orgId, "READ");

    const [cycle] = await tx
      .select()
      .from(performanceCycles)
      .where(
        and(
          eq(performanceCycles.pcyOrgId, orgId),
          eq(performanceCycles.pcyId, pcyId)
        )
      )
      .limit(1);

    if (!cycle) {
      throw new ModuleError(
        404,
        "404_CYCLE_NOT_FOUND",
        "Performance cycle not found."
      );
    }

    const [reviewRows, unitRows] = await Promise.all([
      tx
        .select()
        .from(performanceReviews)
        .where(
          and(
            eq(performanceReviews.prvOrgId, orgId),
            eq(performanceReviews.prvPcyId, pcyId)
          )
        ),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const referencedEmpIds = Array.from(
      new Set(
        reviewRows.flatMap((r) =>
          r.prvManagerEmpId ? [r.prvEmpId, r.prvManagerEmpId] : [r.prvEmpId]
        )
      )
    );

    const empRows =
      referencedEmpIds.length > 0
        ? await tx
            .select({
              empId: employees.empId,
              empCode: employees.empCode,
              empLegalFullName: employees.empLegalFullName,
            })
            .from(employees)
            .where(
              and(
                eq(employees.empOrgId, orgId),
                inArray(employees.empId, referencedEmpIds)
              )
            )
        : [];

    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));

    const csvRows: CalibrationCsvRow[] = [];
    for (const r of reviewRows) {
      const unit = unitById.get(r.prvOuId);
      if (!unit || !isWithinOuScopeBoolean(ctx, unit.ouMaterializedPath)) {
        continue;
      }
      const emp = empById.get(r.prvEmpId);
      const mgr = r.prvManagerEmpId
        ? empById.get(r.prvManagerEmpId)
        : undefined;
      csvRows.push({
        employeeCode: emp?.empCode ?? "",
        legalFullName: emp?.empLegalFullName ?? "",
        orgUnitName: unit.ouName,
        managerName: mgr?.empLegalFullName ?? "Unassigned",
        reviewStatus: r.prvStatus,
        selfWeightedScoreX100: r.prvSelfWeightedScoreX100,
        managerWeightedScoreX100: r.prvManagerWeightedScoreX100,
        calibratedScoreX100: r.prvCalibratedScoreX100,
        calibratedRatingBand: r.prvCalibratedRatingBand,
        acknowledgedAtUtc: r.prvAcknowledgedAt
          ? r.prvAcknowledgedAt.toISOString()
          : null,
        archivedPdfSha256: r.prvArchivedPdfSha256,
      });
    }

    csvRows.sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
    const csv = buildCalibrationSummaryCsv(csvRows);
    const filename = `loombrace-performance-${safeFileSegment(ctx.activeOrg!.orgSlug)}-${safeFileSegment(cycle.pcyCode)}.csv`;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PERFORMANCE_CALIBRATION_CSV_EXPORTED",
      entityTable: "performance_cycles",
      entityId: pcyId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        pcy_code: cycle.pcyCode,
        row_count: csvRows.length,
        ou_scoped: !ctx.isGlobalScope,
        filename,
        summary: `Exported formula-safe calibration summary CSV for ${cycle.pcyCode} (${csvRows.length} rows).`,
      },
    });

    return {
      csv,
      filename,
      rowCount: csvRows.length,
    };
  });
}
