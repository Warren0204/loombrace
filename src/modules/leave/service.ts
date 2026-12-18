import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { LoombraceTx } from "@/db";
import { users } from "@/db/schema/01-auth";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  leaveBalances,
  leaveLedgerEntries,
  leavePolicies,
  leaveRequests,
} from "@/db/schema/07-leave";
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
  computeAvailableLeaveDays,
  computeMonthlyAccrualDelta,
  computeTenureMonths,
  computeYearEndCarryOverAndSilMonetization,
  formatLeaveDays,
  fromDayCents,
  LEAVE_STATUTORY_CITATIONS,
  toDayCents,
  usesCalendarDayCounting,
  validateLeavePolicyRule,
  validateLeaveRequestSubmission,
  type LeaveAccrualMethod,
  type LeaveCategory,
  type LeaveHalfDaySlot,
  type LeaveJurisdiction,
  type LeaveLedgerEntryType,
  type LeaveRequestStatus,
} from "@/lib/workspace/leave-engine";
import { formatUtcDateToLocalDateIso } from "@/modules/attendance/service";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import type {
  adjustLeaveBalanceSchema,
  cancelLeaveRequestSchema,
  createLeavePolicySchema,
  decideLeaveRequestSchema,
  submitLeaveRequestSchema,
  updateLeavePolicySchema,
} from "@/modules/leave/schemas";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export interface LeavePolicyDto {
  readonly lvpId: string;
  readonly lvpOrgId: string;
  readonly lvpCode: string;
  readonly lvpName: string;
  readonly lvpCategory: LeaveCategory;
  readonly lvpJurisdiction: LeaveJurisdiction;
  readonly lvpIsPaid: boolean;
  readonly lvpIsStatutory: boolean;
  readonly lvpAnnualEntitlementDays: number;
  readonly lvpAccrualMethod: LeaveAccrualMethod;
  readonly lvpMaxCarryOverDays: number;
  readonly lvpIsConvertibleToCash: boolean;
  readonly lvpMinTenureMonths: number;
  readonly lvpRequiresAttachment: boolean;
  readonly lvpAttachmentIsMedicalSpi: boolean;
  readonly lvpAllowHalfDay: boolean;
  readonly lvpIsActive: boolean;
  readonly statutoryCitation: string;
  readonly lvpUpdatedAt: string;
}

export interface LeaveBalanceDto {
  readonly lvbId: string;
  readonly lvbOrgId: string;
  readonly lvbEmpId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly empActualStartDate: string | null;
  readonly lvbLvpId: string;
  readonly lvpCode: string;
  readonly lvpName: string;
  readonly lvpCategory: LeaveCategory;
  readonly lvpIsPaid: boolean;
  readonly lvpIsConvertibleToCash: boolean;
  readonly lvpMaxCarryOverDays: number;
  readonly lvbCycleYear: number;
  readonly lvbEntitledDays: number;
  readonly lvbAccruedDays: number;
  readonly lvbCarriedOverDays: number;
  readonly lvbUsedDays: number;
  readonly lvbPendingDays: number;
  readonly lvbMonetizedDays: number;
  readonly availableDays: number;
  readonly lvbUpdatedAt: string;
}

export interface LeaveRequestDto {
  readonly lvrId: string;
  readonly lvrOrgId: string;
  readonly lvrEmpId: string;
  readonly lvrEmpMemId: string | null;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly empOuName: string;
  readonly lvrLvpId: string;
  readonly lvpCode: string;
  readonly lvpName: string;
  readonly lvpCategory: LeaveCategory;
  readonly lvpAttachmentIsMedicalSpi: boolean;
  readonly lvrCycleYear: number;
  readonly lvrStartDate: string;
  readonly lvrEndDate: string;
  readonly lvrIsHalfDay: boolean;
  readonly lvrHalfDaySlot: LeaveHalfDaySlot | null;
  readonly lvrRequestedDays: number;
  readonly lvrIsPaidSnapshot: boolean;
  readonly lvrReason: string;
  readonly lvrAttachmentDocId: string | null;
  readonly attachmentFileName: string | null;
  readonly hasAttachment: boolean;
  readonly attachmentRedactedByMedicalSpi: boolean;
  readonly lvrStatus: LeaveRequestStatus;
  readonly lvrReviewedByName: string | null;
  readonly lvrReviewedAt: string | null;
  readonly lvrDecisionNotes: string | null;
  readonly lvrCancelledAt: string | null;
  readonly lvrCreatedAt: string;
  readonly lvrUpdatedAt: string;
  readonly isSelfRequest: boolean;
}

export interface LeaveLedgerEntryDto {
  readonly lvlId: string;
  readonly lvlLvbId: string;
  readonly lvlLvrId: string | null;
  readonly lvbEmpId: string;
  readonly empCode: string;
  readonly lvpCode: string;
  readonly lvlEntryType: LeaveLedgerEntryType;
  readonly lvlDeltaDays: number;
  readonly lvlNotes: string;
  readonly lvlCreatedAt: string;
}

export interface LeaveWorkspaceStateDto {
  readonly cycleYear: number;
  readonly serverTodayIso: string;
  readonly actor: {
    readonly empId: string | null;
    readonly memId: string;
    readonly baseAccessLevel: VerifiedSessionContext["baseAccessLevel"];
    readonly roleCode: string;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
    readonly isManager: boolean;
    readonly canManagePolicies: boolean;
    readonly canAdjustBalances: boolean;
    readonly canApproveRequests: boolean;
    readonly canReadMedicalSpi: boolean;
    readonly primaryOuPath: string;
    readonly primaryOuName: string;
    readonly actualStartDate: string | null;
    readonly tenureMonths: number;
  };
  readonly policies: readonly LeavePolicyDto[];
  readonly balances: readonly LeaveBalanceDto[];
  readonly requests: readonly LeaveRequestDto[];
  readonly ledgerEntries: readonly LeaveLedgerEntryDto[];
  readonly employees: readonly {
    readonly empId: string;
    readonly empCode: string;
    readonly empLegalFullName: string;
    readonly empOuId: string;
    readonly empOuName: string;
    readonly empActualStartDate: string | null;
  }[];
}

function assertLeaveTenantContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant leave records."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts have zero access to leave and time-off records."
    );
  }

  if (!ctx.activeOrg || !ctx.membership || !ctx.memberContext || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for leave operations."
    );
  }

  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function isHrLeaveAdministrator(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "ORG_OWNER" ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
    ctx.capabilities.has("leave.balances.adjust")
  );
}

function isGlobalPolicyAdmin(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.isGlobalScope &&
    (ctx.baseAccessLevel === "ORG_OWNER" ||
      ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
      ctx.capabilities.has("leave.policies.manage"))
  );
}

function canApproveLeaveRequests(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "ORG_OWNER" ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN" ||
    ctx.baseAccessLevel === "PEOPLE_MANAGER" ||
    ctx.capabilities.has("leave.requests.approve")
  );
}

function canViewerReadMedicalSpi(
  ctx: VerifiedSessionContext,
  targetEmpId: string,
  targetOuPath: string | null
): boolean {
  if (ctx.employee?.empId === targetEmpId) {
    return true;
  }
  if (!ctx.capabilities.has("vault.health_peme.read") || !ctx.session.isAal2) {
    return false;
  }
  if (ctx.isGlobalScope) {
    return true;
  }
  if (ctx.isOuScopedHr && targetOuPath) {
    try {
      assertOuScope(ctx, targetOuPath);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function queryServerNowUtc(tx: LoombraceTx): Promise<Date> {
  const result = await tx.execute(sql`SELECT now() AS server_now`);
  const raw = (result as unknown as Array<{ server_now?: unknown }>)[0]
    ?.server_now;
  if (raw instanceof Date) return raw;
  if (typeof raw === "string") {
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date();
}

/**
 * Checks structured entitlement `ent_overrides_json.leave_enabled !== false`
 * (zero hardcoded plan names) and enforces `READ_ONLY_ARCHIVE` (402) /
 * `SUSPENDED` (403) on write operations while preserving read operations.
 */
async function assertLeaveEntitlementAccess(
  tx: LoombraceTx,
  orgId: string,
  mode: "READ" | "WRITE",
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<void> {
  const [entRow] = await tx
    .select({
      entStatus: organizationEntitlements.entStatus,
      entOverridesJson: organizationEntitlements.entOverridesJson,
    })
    .from(organizationEntitlements)
    .where(eq(organizationEntitlements.entOrgId, orgId))
    .limit(1);

  if (!entRow) {
    throw new ModuleError(
      403,
      "403_TENANT_ENTITLEMENTS_MISSING",
      "Organization entitlements record could not be verified."
    );
  }

  if (entRow.entStatus === "SUSPENDED") {
    throw new ModuleError(
      403,
      "403_TENANT_SUSPENDED",
      "403 Forbidden (403_TENANT_SUSPENDED): This organization is currently suspended."
    );
  }

  const overrides = (entRow.entOverridesJson ?? {}) as Record<string, unknown>;
  if (overrides.leave_enabled === false) {
    throw new ModuleError(
      403,
      "403_LEAVE_MODULE_DISABLED",
      "403 Forbidden (403_LEAVE_MODULE_DISABLED): Leave & Time-Off management is disabled in organization_entitlements."
    );
  }

  if (mode === "WRITE") {
    await assertTenantEntitlementWritable(tx, orgId, options);
  }
}

interface LockedLeaveBalanceRow {
  readonly lvb_id: string;
  readonly lvb_org_id: string;
  readonly lvb_emp_id: string;
  readonly lvb_lvp_id: string;
  readonly lvb_cycle_year: number;
  readonly lvb_entitled_days: string;
  readonly lvb_accrued_days: string;
  readonly lvb_carried_over_days: string;
  readonly lvb_used_days: string;
  readonly lvb_pending_days: string;
  readonly lvb_monetized_days: string;
}

interface LockedLeaveRequestRow {
  readonly lvr_id: string;
  readonly lvr_org_id: string;
  readonly lvr_emp_id: string;
  readonly lvr_lvp_id: string;
  readonly lvr_cycle_year: number;
  readonly lvr_start_date: string;
  readonly lvr_end_date: string;
  readonly lvr_is_half_day: boolean;
  readonly lvr_half_day_slot: string | null;
  readonly lvr_requested_days: string;
  readonly lvr_is_paid_snapshot: boolean;
  readonly lvr_status: LeaveRequestStatus;
  readonly lvr_attachment_doc_id: string | null;
}

async function lockLeaveRequestForUpdate(
  tx: LoombraceTx,
  orgId: string,
  lvrId: string
): Promise<LockedLeaveRequestRow | null> {
  const rows = await tx.execute(sql`
    SELECT
      lvr_id,
      lvr_org_id,
      lvr_emp_id,
      lvr_lvp_id,
      lvr_cycle_year,
      lvr_start_date::text AS lvr_start_date,
      lvr_end_date::text AS lvr_end_date,
      lvr_is_half_day,
      lvr_half_day_slot,
      lvr_requested_days::text AS lvr_requested_days,
      lvr_is_paid_snapshot,
      lvr_status::text AS lvr_status,
      lvr_attachment_doc_id
    FROM public.leave_requests
    WHERE lvr_org_id = ${orgId}::uuid
      AND lvr_id = ${lvrId}::uuid
    FOR UPDATE
  `);
  const row = (rows as unknown as LockedLeaveRequestRow[])[0];
  return row ?? null;
}

async function lockLeaveBalanceForUpdate(
  tx: LoombraceTx,
  params: {
    readonly orgId: string;
    readonly empId: string;
    readonly lvpId: string;
    readonly cycleYear: number;
  }
): Promise<LockedLeaveBalanceRow | null> {
  const rows = await tx.execute(sql`
    SELECT
      lvb_id,
      lvb_org_id,
      lvb_emp_id,
      lvb_lvp_id,
      lvb_cycle_year,
      lvb_entitled_days::text AS lvb_entitled_days,
      lvb_accrued_days::text AS lvb_accrued_days,
      lvb_carried_over_days::text AS lvb_carried_over_days,
      lvb_used_days::text AS lvb_used_days,
      lvb_pending_days::text AS lvb_pending_days,
      lvb_monetized_days::text AS lvb_monetized_days
    FROM public.leave_balances
    WHERE lvb_org_id = ${params.orgId}::uuid
      AND lvb_emp_id = ${params.empId}::uuid
      AND lvb_lvp_id = ${params.lvpId}::uuid
      AND lvb_cycle_year = ${params.cycleYear}
    FOR UPDATE
  `);
  const row = (rows as unknown as LockedLeaveBalanceRow[])[0];
  return row ?? null;
}

/**
 * Ensures a `leave_balances` row exists for the cycle year (auto-initializing
 * `UNPAID_LWOP` and `STATUTORY_EVENT` policies on demand inside the active
 * transaction) and acquires an authoritative `FOR UPDATE` lock on it.
 */
async function ensureAndLockLeaveBalance(
  tx: LoombraceTx,
  params: {
    readonly orgId: string;
    readonly empId: string;
    readonly policy: typeof leavePolicies.$inferSelect;
    readonly cycleYear: number;
    readonly actorUsrId: string | null;
    readonly allowAutoCreateAll?: boolean;
  }
): Promise<LockedLeaveBalanceRow | null> {
  let locked = await lockLeaveBalanceForUpdate(tx, {
    orgId: params.orgId,
    empId: params.empId,
    lvpId: params.policy.lvpId,
    cycleYear: params.cycleYear,
  });

  if (locked) {
    return locked;
  }

  const shouldAutoInit =
    params.allowAutoCreateAll === true ||
    params.policy.lvpCategory === "UNPAID_LWOP" ||
    params.policy.lvpAccrualMethod === "STATUTORY_EVENT";

  if (!shouldAutoInit) {
    return null;
  }

  const isStatutoryEvent =
    params.policy.lvpAccrualMethod === "STATUTORY_EVENT" &&
    params.policy.lvpCategory !== "UNPAID_LWOP";
  const initEntitled = isStatutoryEvent
    ? formatLeaveDays(params.policy.lvpAnnualEntitlementDays)
    : params.allowAutoCreateAll
      ? formatLeaveDays(params.policy.lvpAnnualEntitlementDays)
      : "0.00";
  const initAccrued = isStatutoryEvent
    ? formatLeaveDays(params.policy.lvpAnnualEntitlementDays)
    : "0.00";

  const [inserted] = await tx
    .insert(leaveBalances)
    .values({
      lvbOrgId: params.orgId,
      lvbEmpId: params.empId,
      lvbLvpId: params.policy.lvpId,
      lvbCycleYear: params.cycleYear,
      lvbEntitledDays: initEntitled,
      lvbAccruedDays: initAccrued,
      lvbCarriedOverDays: "0.00",
      lvbUsedDays: "0.00",
      lvbPendingDays: "0.00",
      lvbMonetizedDays: "0.00",
    })
    .onConflictDoNothing({
      target: [
        leaveBalances.lvbOrgId,
        leaveBalances.lvbEmpId,
        leaveBalances.lvbLvpId,
        leaveBalances.lvbCycleYear,
      ],
    })
    .returning({ lvbId: leaveBalances.lvbId });

  if (inserted && isStatutoryEvent && toDayCents(initAccrued) > 0) {
    await tx.insert(leaveLedgerEntries).values({
      lvlOrgId: params.orgId,
      lvlLvbId: inserted.lvbId,
      lvlLvrId: null,
      lvlEntryType: "ANNUAL_GRANT",
      lvlDeltaDays: initAccrued,
      lvlActorUsrId: params.actorUsrId,
      lvlNotes: `STATUTORY_INIT:${params.policy.lvpCode}:${params.cycleYear}`,
    });
  }

  locked = await lockLeaveBalanceForUpdate(tx, {
    orgId: params.orgId,
    empId: params.empId,
    lvpId: params.policy.lvpId,
    cycleYear: params.cycleYear,
  });

  return locked;
}

function mapPolicyToDto(row: typeof leavePolicies.$inferSelect): LeavePolicyDto {
  return {
    lvpId: row.lvpId,
    lvpOrgId: row.lvpOrgId,
    lvpCode: row.lvpCode,
    lvpName: row.lvpName,
    lvpCategory: row.lvpCategory,
    lvpJurisdiction: row.lvpJurisdiction,
    lvpIsPaid: row.lvpIsPaid,
    lvpIsStatutory: row.lvpIsStatutory,
    lvpAnnualEntitlementDays: fromDayCents(
      toDayCents(row.lvpAnnualEntitlementDays)
    ),
    lvpAccrualMethod: row.lvpAccrualMethod,
    lvpMaxCarryOverDays: fromDayCents(toDayCents(row.lvpMaxCarryOverDays)),
    lvpIsConvertibleToCash: row.lvpIsConvertibleToCash,
    lvpMinTenureMonths: row.lvpMinTenureMonths,
    lvpRequiresAttachment: row.lvpRequiresAttachment,
    lvpAttachmentIsMedicalSpi: row.lvpAttachmentIsMedicalSpi,
    lvpAllowHalfDay: row.lvpAllowHalfDay,
    lvpIsActive: row.lvpIsActive,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS[row.lvpCategory],
    lvpUpdatedAt: row.lvpUpdatedAt.toISOString(),
  };
}

/**
 * Loads role-scoped leave policies, balances, requests (with Medical SPI
 * redaction), and append-only ledger history inside `withTenantContext(orgId)`.
 */
export async function getLeaveWorkspaceState(
  ctx: VerifiedSessionContext,
  options?: { readonly cycleYear?: number }
): Promise<LeaveWorkspaceStateDto> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "READ");
    const serverNow = await queryServerNowUtc(tx);
    const serverTodayIso = formatUtcDateToLocalDateIso(
      serverNow,
      ctx.activeOrg!.orgDefaultTimezone
    );
    const cycleYear =
      options?.cycleYear &&
      Number.isInteger(options.cycleYear) &&
      options.cycleYear >= 2020 &&
      options.cycleYear <= 2100
        ? options.cycleYear
        : Number.parseInt(serverTodayIso.slice(0, 4), 10);

    const [
      policyRows,
      balanceRows,
      requestRows,
      ledgerRows,
      empRows,
      unitRows,
    ] = await Promise.all([
      tx
        .select()
        .from(leavePolicies)
        .where(eq(leavePolicies.lvpOrgId, orgId))
        .orderBy(desc(leavePolicies.lvpIsStatutory), asc(leavePolicies.lvpName)),
      tx
        .select()
        .from(leaveBalances)
        .where(
          and(
            eq(leaveBalances.lvbOrgId, orgId),
            eq(leaveBalances.lvbCycleYear, cycleYear)
          )
        ),
      tx
        .select()
        .from(leaveRequests)
        .where(eq(leaveRequests.lvrOrgId, orgId))
        .orderBy(desc(leaveRequests.lvrCreatedAt))
        .limit(300),
      tx
        .select()
        .from(leaveLedgerEntries)
        .where(eq(leaveLedgerEntries.lvlOrgId, orgId))
        .orderBy(desc(leaveLedgerEntries.lvlCreatedAt))
        .limit(400),
      tx
        .select({
          empId: employees.empId,
          empMemId: employees.empMemId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empOuId: employees.empOuId,
          empLifecycleStatus: employees.empLifecycleStatus,
          empActualStartDate: employees.empActualStartDate,
        })
        .from(employees)
        .where(eq(employees.empOrgId, orgId))
        .orderBy(asc(employees.empCode)),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const policyById = new Map(policyRows.map((p) => [p.lvpId, p]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));

    const reportingSet = new Set(ctx.memberContext?.reportingTreeEmpIds ?? []);
    if (ctx.employee?.empId) {
      reportingSet.add(ctx.employee.empId);
    }

    const canSeeEmployeeLeave = (
      emp: (typeof empRows)[number]
    ): boolean => {
      if (
        emp.empLifecycleStatus === "PRE_BOARDING" ||
        emp.empLifecycleStatus === "READY_FOR_DAY1"
      ) {
        return false;
      }
      if (ctx.isGlobalScope) {
        return true;
      }
      if (ctx.isOuScopedHr) {
        if (emp.empId === ctx.employee?.empId) return true;
        const unit = unitById.get(emp.empOuId);
        if (!unit) return false;
        try {
          assertOuScope(ctx, unit.ouMaterializedPath);
          return true;
        } catch {
          return false;
        }
      }
      if (ctx.baseAccessLevel === "PEOPLE_MANAGER") {
        return reportingSet.has(emp.empId);
      }
      return emp.empId === ctx.employee?.empId;
    };

    const visibleEmployees = empRows.filter(
      (e) => e.empLifecycleStatus === "ACTIVE" && canSeeEmployeeLeave(e)
    );
    const visibleEmpIds = new Set(visibleEmployees.map((e) => e.empId));
    if (ctx.employee?.empId) {
      visibleEmpIds.add(ctx.employee.empId);
    }

    // Load minimal reviewer names & attachment filenames strictly for visible rows
    const visibleRequestRows = requestRows.filter((r) =>
      visibleEmpIds.has(r.lvrEmpId)
    );
    const reviewerUsrIds = Array.from(
      new Set(
        visibleRequestRows
          .map((r) => r.lvrReviewedByUsrId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const attachmentDocIds = Array.from(
      new Set(
        visibleRequestRows
          .map((r) => r.lvrAttachmentDocId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const [reviewerRows, docRows] = await Promise.all([
      reviewerUsrIds.length > 0
        ? tx
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, reviewerUsrIds))
        : Promise.resolve([]),
      attachmentDocIds.length > 0
        ? tx
            .select({
              docId: employeeDocuments.docId,
              docFileName: employeeDocuments.docFileName,
              docTitle: employeeDocuments.docTitle,
            })
            .from(employeeDocuments)
            .where(
              and(
                eq(employeeDocuments.docOrgId, orgId),
                inArray(employeeDocuments.docId, attachmentDocIds)
              )
            )
        : Promise.resolve([]),
    ]);

    const reviewerNameById = new Map(reviewerRows.map((u) => [u.id, u.name]));
    const docById = new Map(docRows.map((d) => [d.docId, d]));

    const visibleBalances: LeaveBalanceDto[] = [];
    const visibleBalanceById = new Map<
      string,
      { readonly empId: string; readonly empCode: string; readonly lvpCode: string }
    >();

    for (const bal of balanceRows) {
      if (!visibleEmpIds.has(bal.lvbEmpId)) continue;
      const emp = empById.get(bal.lvbEmpId);
      const pol = policyById.get(bal.lvbLvpId);
      if (!emp || !pol) continue;
      const unit = unitById.get(emp.empOuId);

      visibleBalanceById.set(bal.lvbId, {
        empId: emp.empId,
        empCode: emp.empCode,
        lvpCode: pol.lvpCode,
      });

      const accrued = fromDayCents(toDayCents(bal.lvbAccruedDays));
      const carried = fromDayCents(toDayCents(bal.lvbCarriedOverDays));
      const used = fromDayCents(toDayCents(bal.lvbUsedDays));
      const pending = fromDayCents(toDayCents(bal.lvbPendingDays));
      const monetized = fromDayCents(toDayCents(bal.lvbMonetizedDays));

      visibleBalances.push({
        lvbId: bal.lvbId,
        lvbOrgId: bal.lvbOrgId,
        lvbEmpId: bal.lvbEmpId,
        empCode: emp.empCode,
        empLegalFullName: emp.empLegalFullName,
        empOuId: emp.empOuId,
        empOuName: unit?.ouName ?? "Headquarters",
        empActualStartDate: emp.empActualStartDate,
        lvbLvpId: bal.lvbLvpId,
        lvpCode: pol.lvpCode,
        lvpName: pol.lvpName,
        lvpCategory: pol.lvpCategory,
        lvpIsPaid: pol.lvpIsPaid,
        lvpIsConvertibleToCash: pol.lvpIsConvertibleToCash,
        lvpMaxCarryOverDays: fromDayCents(toDayCents(pol.lvpMaxCarryOverDays)),
        lvbCycleYear: bal.lvbCycleYear,
        lvbEntitledDays: fromDayCents(toDayCents(bal.lvbEntitledDays)),
        lvbAccruedDays: accrued,
        lvbCarriedOverDays: carried,
        lvbUsedDays: used,
        lvbPendingDays: pending,
        lvbMonetizedDays: monetized,
        availableDays: computeAvailableLeaveDays({
          accruedDays: accrued,
          carriedOverDays: carried,
          usedDays: used,
          pendingDays: pending,
          monetizedDays: monetized,
        }),
        lvbUpdatedAt: bal.lvbUpdatedAt.toISOString(),
      });
    }

    const mappedRequests: LeaveRequestDto[] = [];
    for (const req of visibleRequestRows) {
      const emp = empById.get(req.lvrEmpId);
      const pol = policyById.get(req.lvrLvpId);
      if (!emp || !pol) continue;
      const unit = unitById.get(emp.empOuId);

      const hasAttachment = Boolean(req.lvrAttachmentDocId);
      const spiAllowed = !pol.lvpAttachmentIsMedicalSpi
        ? true
        : canViewerReadMedicalSpi(
            ctx,
            emp.empId,
            unit?.ouMaterializedPath ?? null
          );

      const redactedBySpi =
        pol.lvpAttachmentIsMedicalSpi && hasAttachment && !spiAllowed;
      const docMeta =
        req.lvrAttachmentDocId && spiAllowed
          ? docById.get(req.lvrAttachmentDocId)
          : undefined;

      mappedRequests.push({
        lvrId: req.lvrId,
        lvrOrgId: req.lvrOrgId,
        lvrEmpId: req.lvrEmpId,
        lvrEmpMemId: emp.empMemId,
        empCode: emp.empCode,
        empLegalFullName: emp.empLegalFullName,
        empOuId: emp.empOuId,
        empOuName: unit?.ouName ?? "Headquarters",
        lvrLvpId: req.lvrLvpId,
        lvpCode: pol.lvpCode,
        lvpName: pol.lvpName,
        lvpCategory: pol.lvpCategory,
        lvpAttachmentIsMedicalSpi: pol.lvpAttachmentIsMedicalSpi,
        lvrCycleYear: req.lvrCycleYear,
        lvrStartDate: req.lvrStartDate,
        lvrEndDate: req.lvrEndDate,
        lvrIsHalfDay: req.lvrIsHalfDay,
        lvrHalfDaySlot:
          req.lvrHalfDaySlot === "FIRST_HALF" ||
          req.lvrHalfDaySlot === "SECOND_HALF"
            ? req.lvrHalfDaySlot
            : null,
        lvrRequestedDays: fromDayCents(toDayCents(req.lvrRequestedDays)),
        lvrIsPaidSnapshot: req.lvrIsPaidSnapshot,
        lvrReason: req.lvrReason,
        lvrAttachmentDocId: spiAllowed ? req.lvrAttachmentDocId : null,
        attachmentFileName: spiAllowed
          ? (docMeta?.docFileName ?? docMeta?.docTitle ?? null)
          : null,
        hasAttachment,
        attachmentRedactedByMedicalSpi: redactedBySpi,
        lvrStatus: req.lvrStatus,
        lvrReviewedByName: req.lvrReviewedByUsrId
          ? (reviewerNameById.get(req.lvrReviewedByUsrId) ?? null)
          : null,
        lvrReviewedAt: req.lvrReviewedAt
          ? req.lvrReviewedAt.toISOString()
          : null,
        lvrDecisionNotes: req.lvrDecisionNotes,
        lvrCancelledAt: req.lvrCancelledAt
          ? req.lvrCancelledAt.toISOString()
          : null,
        lvrCreatedAt: req.lvrCreatedAt.toISOString(),
        lvrUpdatedAt: req.lvrUpdatedAt.toISOString(),
        isSelfRequest: req.lvrEmpId === ctx.employee?.empId,
      });
    }

    const mappedLedger: LeaveLedgerEntryDto[] = [];
    for (const entry of ledgerRows) {
      const balInfo = visibleBalanceById.get(entry.lvlLvbId);
      if (!balInfo) continue;
      mappedLedger.push({
        lvlId: entry.lvlId,
        lvlLvbId: entry.lvlLvbId,
        lvlLvrId: entry.lvlLvrId,
        lvbEmpId: balInfo.empId,
        empCode: balInfo.empCode,
        lvpCode: balInfo.lvpCode,
        lvlEntryType: entry.lvlEntryType,
        lvlDeltaDays: fromDayCents(toDayCents(entry.lvlDeltaDays)),
        lvlNotes: entry.lvlNotes,
        lvlCreatedAt: entry.lvlCreatedAt.toISOString(),
      });
    }

    const actorEmp = ctx.employee?.empId
      ? empById.get(ctx.employee.empId)
      : undefined;
    const actorStartDate = actorEmp?.empActualStartDate ?? null;

    return {
      cycleYear,
      serverTodayIso,
      actor: {
        empId: ctx.employee?.empId ?? null,
        memId,
        baseAccessLevel: ctx.baseAccessLevel,
        roleCode: ctx.roleCode,
        isGlobalScope: ctx.isGlobalScope,
        isOuScopedHr: ctx.isOuScopedHr,
        isManager: ctx.baseAccessLevel === "PEOPLE_MANAGER",
        canManagePolicies: isGlobalPolicyAdmin(ctx),
        canAdjustBalances: isHrLeaveAdministrator(ctx),
        canApproveRequests: canApproveLeaveRequests(ctx),
        canReadMedicalSpi:
          ctx.capabilities.has("vault.health_peme.read") && ctx.session.isAal2,
        primaryOuPath: ctx.memberContext?.primaryOuPath ?? "/",
        primaryOuName: ctx.memberContext?.primaryOuName ?? "Headquarters",
        actualStartDate: actorStartDate,
        tenureMonths: computeTenureMonths(actorStartDate, serverTodayIso),
      },
      policies: policyRows.map(mapPolicyToDto),
      balances: visibleBalances,
      requests: mappedRequests,
      ledgerEntries: mappedLedger,
      employees: visibleEmployees.map((e) => ({
        empId: e.empId,
        empCode: e.empCode,
        empLegalFullName: e.empLegalFullName,
        empOuId: e.empOuId,
        empOuName: unitById.get(e.empOuId)?.ouName ?? "Headquarters",
        empActualStartDate: e.empActualStartDate,
      })),
    };
  });
}

/**
 * Creates a tenant leave policy (Global `ORG_OWNER` / Global `PEOPLE_ADMIN`
 * with AAL2 MFA). Blocks Scoped HRBP and People Managers with
 * `403_GLOBAL_POLICY_READ_ONLY` and enforces PH statutory floors.
 */
export async function createLeavePolicy(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof createLeavePolicySchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly policy: LeavePolicyDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);

  if (ctx.isOuScopedHr || ctx.baseAccessLevel === "PEOPLE_MANAGER") {
    throw new ModuleError(
      403,
      "403_GLOBAL_POLICY_READ_ONLY",
      `403 Forbidden (403_GLOBAL_POLICY_READ_ONLY): Security group ${ctx.roleCode} has read-only access to global leave policies.`
    );
  }
  if (!isGlobalPolicyAdmin(ctx)) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} cannot create leave policies.`
    );
  }
  requireAal2(ctx);

  const ruleCheck = validateLeavePolicyRule({
    category: input.lvpCategory,
    jurisdiction: input.lvpJurisdiction,
    isPaid: input.lvpIsPaid,
    isStatutory: input.lvpIsStatutory,
    annualEntitlementDays: input.lvpAnnualEntitlementDays,
    maxCarryOverDays: input.lvpMaxCarryOverDays,
    isConvertibleToCash: input.lvpIsConvertibleToCash,
    minTenureMonths: input.lvpMinTenureMonths,
    isActive: input.lvpIsActive,
  });

  if (!ruleCheck.ok) {
    throw new ModuleError(ruleCheck.httpStatus, ruleCheck.code, ruleCheck.message);
  }

  return withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [created] = await tx
      .insert(leavePolicies)
      .values({
        lvpOrgId: orgId,
        lvpCode: input.lvpCode.trim().toUpperCase(),
        lvpName: input.lvpName.trim(),
        lvpCategory: input.lvpCategory,
        lvpJurisdiction: input.lvpJurisdiction,
        lvpIsPaid: input.lvpIsPaid,
        lvpIsStatutory: input.lvpIsStatutory,
        lvpAnnualEntitlementDays: formatLeaveDays(input.lvpAnnualEntitlementDays),
        lvpAccrualMethod: input.lvpAccrualMethod,
        lvpMaxCarryOverDays: formatLeaveDays(input.lvpMaxCarryOverDays),
        lvpIsConvertibleToCash: input.lvpIsConvertibleToCash,
        lvpMinTenureMonths: input.lvpMinTenureMonths,
        lvpRequiresAttachment: input.lvpRequiresAttachment,
        lvpAttachmentIsMedicalSpi: input.lvpAttachmentIsMedicalSpi,
        lvpAllowHalfDay: input.lvpAllowHalfDay,
        lvpIsActive: input.lvpIsActive,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "LEAVE_POLICY_CREATED",
      entityTable: "leave_policies",
      entityId: created.lvpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        lvp_code: created.lvpCode,
        lvp_category: created.lvpCategory,
        lvp_annual_entitlement_days: created.lvpAnnualEntitlementDays,
        lvp_is_convertible_to_cash: created.lvpIsConvertibleToCash,
        summary: `Created leave policy ${created.lvpCode} (${created.lvpName}, ${created.lvpAnnualEntitlementDays}d/yr).`,
      },
    });

    return {
      ok: true as const,
      policy: mapPolicyToDto(created),
      message: `Created leave policy "${created.lvpName}" (${created.lvpCode}).`,
    };
  });
}

/**
 * Updates an existing tenant leave policy (Global `ORG_OWNER` / Global
 * `PEOPLE_ADMIN` + AAL2 MFA) while enforcing Philippine statutory floors.
 */
export async function updateLeavePolicy(
  ctx: VerifiedSessionContext,
  lvpId: string,
  input: z.infer<typeof updateLeavePolicySchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly policy: LeavePolicyDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);

  if (ctx.isOuScopedHr || ctx.baseAccessLevel === "PEOPLE_MANAGER") {
    throw new ModuleError(
      403,
      "403_GLOBAL_POLICY_READ_ONLY",
      `403 Forbidden (403_GLOBAL_POLICY_READ_ONLY): Security group ${ctx.roleCode} has read-only access to global leave policies.`
    );
  }
  if (!isGlobalPolicyAdmin(ctx)) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} cannot modify leave policies.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existing] = await tx
      .select()
      .from(leavePolicies)
      .where(
        and(eq(leavePolicies.lvpOrgId, orgId), eq(leavePolicies.lvpId, lvpId))
      )
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_LEAVE_POLICY_NOT_FOUND",
        "Leave policy could not be found."
      );
    }

    const nextIsPaid = input.lvpIsPaid ?? existing.lvpIsPaid;
    const nextIsStatutory = input.lvpIsStatutory ?? existing.lvpIsStatutory;
    const nextAnnualEntitlement =
      input.lvpAnnualEntitlementDays ??
      fromDayCents(toDayCents(existing.lvpAnnualEntitlementDays));
    const nextMaxCarryOver =
      input.lvpMaxCarryOverDays ??
      fromDayCents(toDayCents(existing.lvpMaxCarryOverDays));
    const nextConvertible =
      input.lvpIsConvertibleToCash ?? existing.lvpIsConvertibleToCash;
    const nextMinTenure = input.lvpMinTenureMonths ?? existing.lvpMinTenureMonths;
    const nextIsActive = input.lvpIsActive ?? existing.lvpIsActive;

    const ruleCheck = validateLeavePolicyRule({
      category: existing.lvpCategory,
      jurisdiction: existing.lvpJurisdiction,
      isPaid: nextIsPaid,
      isStatutory: nextIsStatutory,
      annualEntitlementDays: nextAnnualEntitlement,
      maxCarryOverDays: nextMaxCarryOver,
      isConvertibleToCash: nextConvertible,
      minTenureMonths: nextMinTenure,
      isActive: nextIsActive,
    });

    if (!ruleCheck.ok) {
      throw new ModuleError(
        ruleCheck.httpStatus,
        ruleCheck.code,
        ruleCheck.message
      );
    }

    const [updated] = await tx
      .update(leavePolicies)
      .set({
        lvpName: input.lvpName?.trim() ?? existing.lvpName,
        lvpIsPaid: nextIsPaid,
        lvpIsStatutory: nextIsStatutory,
        lvpAnnualEntitlementDays: formatLeaveDays(nextAnnualEntitlement),
        lvpAccrualMethod: input.lvpAccrualMethod ?? existing.lvpAccrualMethod,
        lvpMaxCarryOverDays: formatLeaveDays(nextMaxCarryOver),
        lvpIsConvertibleToCash: nextConvertible,
        lvpMinTenureMonths: nextMinTenure,
        lvpRequiresAttachment:
          input.lvpRequiresAttachment ?? existing.lvpRequiresAttachment,
        lvpAttachmentIsMedicalSpi:
          input.lvpAttachmentIsMedicalSpi ?? existing.lvpAttachmentIsMedicalSpi,
        lvpAllowHalfDay: input.lvpAllowHalfDay ?? existing.lvpAllowHalfDay,
        lvpIsActive: nextIsActive,
        lvpUpdatedAt: sql`now()`,
      })
      .where(eq(leavePolicies.lvpId, existing.lvpId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "LEAVE_POLICY_UPDATED",
      entityTable: "leave_policies",
      entityId: updated.lvpId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        lvp_annual_entitlement_days: existing.lvpAnnualEntitlementDays,
        lvp_max_carry_over_days: existing.lvpMaxCarryOverDays,
        lvp_is_convertible_to_cash: existing.lvpIsConvertibleToCash,
        lvp_is_active: existing.lvpIsActive,
      },
      afterJson: {
        lvp_annual_entitlement_days: updated.lvpAnnualEntitlementDays,
        lvp_max_carry_over_days: updated.lvpMaxCarryOverDays,
        lvp_is_convertible_to_cash: updated.lvpIsConvertibleToCash,
        lvp_is_active: updated.lvpIsActive,
        summary: `Updated leave policy ${updated.lvpCode} (${updated.lvpAnnualEntitlementDays}d/yr, carry-over ${updated.lvpMaxCarryOverDays}d).`,
      },
    });

    return {
      ok: true as const,
      policy: mapPolicyToDto(updated),
      message: `Updated leave policy "${updated.lvpName}" (${updated.lvpCode}).`,
    };
  });
}

/**
 * Submits a self-service leave request, atomically locking `leave_balances`
 * (`FOR UPDATE`), auto-initializing `UNPAID_LWOP` / `STATUTORY_EVENT` rows,
 * verifying attachment ownership & scan status, placing `lvb_pending_days`
 * hold, appending a non-PII `REQUEST_HOLD` ledger row, recording `audit_logs`,
 * and enqueuing a non-PII `LEAVE_REQUEST_SUBMITTED_NOTICE` outbox job.
 */
export async function submitLeaveRequest(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof submitLeaveRequestSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly lvrId: string;
  readonly requestedDays: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);
  if (!ctx.employee) {
    throw new ModuleError(
      422,
      "422_EMPLOYEE_CONTEXT_REQUIRED",
      "An active employee profile is required to submit a leave request."
    );
  }
  const actorEmpId = ctx.employee.empId;

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[policy], [empRow]] = await Promise.all([
      tx
        .select()
        .from(leavePolicies)
        .where(
          and(
            eq(leavePolicies.lvpOrgId, orgId),
            eq(leavePolicies.lvpId, input.lvpId)
          )
        )
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empOuId: employees.empOuId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empActualStartDate: employees.empActualStartDate,
          empReportsToEmpId: employees.empReportsToEmpId,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(
          and(eq(employees.empOrgId, orgId), eq(employees.empId, actorEmpId))
        )
        .limit(1),
    ]);

    if (!policy) {
      throw new ModuleError(
        404,
        "404_LEAVE_POLICY_NOT_FOUND",
        "Selected leave policy could not be found."
      );
    }

    if (!empRow || empRow.empLifecycleStatus !== "ACTIVE") {
      throw new ModuleError(
        403,
        "403_EMPLOYEE_NOT_ACTIVE",
        "Only active employees may submit leave requests."
      );
    }

    // Refinement #1: Verify attachment doc belongs strictly to submitting employee
    // and is neither DISPOSED nor INFECTED / QUARANTINED.
    let verifiedAttachmentDocId: string | null = null;
    if (input.lvrAttachmentDocId) {
      const [docRow] = await tx
        .select({
          docId: employeeDocuments.docId,
          docEmpId: employeeDocuments.docEmpId,
          docStatus: employeeDocuments.docStatus,
          docAvScanStatus: employeeDocuments.docAvScanStatus,
        })
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docId, input.lvrAttachmentDocId)
          )
        )
        .limit(1);

      if (!docRow) {
        throw new ModuleError(
          404,
          "404_ATTACHMENT_NOT_FOUND",
          "Referenced leave attachment document could not be found."
        );
      }

      if (docRow.docEmpId !== actorEmpId) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_ATTACHMENT_FORBIDDEN",
          "403 Forbidden (403_CROSS_EMPLOYEE_ATTACHMENT_FORBIDDEN): Cannot attach another employee's document to your leave request."
        );
      }

      if (
        docRow.docStatus === "DISPOSED" ||
        docRow.docAvScanStatus === "INFECTED" ||
        docRow.docAvScanStatus === "QUARANTINED"
      ) {
        throw new ModuleError(
          422,
          "422_INVALID_ATTACHMENT_STATE",
          `422 Unprocessable Entity (422_INVALID_ATTACHMENT_STATE): Attachment cannot be linked because its document/scan state is ${docRow.docStatus}/${docRow.docAvScanStatus}.`
        );
      }

      verifiedAttachmentDocId = docRow.docId;
    }

    const cycleYear = Number.parseInt(input.startDate.slice(0, 4), 10);

    // Refinement #2: Auto-initialize missing UNPAID_LWOP / STATUTORY_EVENT balances
    // and lock balance row FOR UPDATE before checking sufficiency.
    const lockedBalance = await ensureAndLockLeaveBalance(tx, {
      orgId,
      empId: actorEmpId,
      policy,
      cycleYear,
      actorUsrId: ctx.user.id,
    });

    const existingReqRows = await tx
      .select({
        lvrId: leaveRequests.lvrId,
        lvrStartDate: leaveRequests.lvrStartDate,
        lvrEndDate: leaveRequests.lvrEndDate,
        lvrIsHalfDay: leaveRequests.lvrIsHalfDay,
        lvrHalfDaySlot: leaveRequests.lvrHalfDaySlot,
        lvrStatus: leaveRequests.lvrStatus,
      })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.lvrOrgId, orgId),
          eq(leaveRequests.lvrEmpId, actorEmpId),
          inArray(leaveRequests.lvrStatus, ["PENDING", "APPROVED"])
        )
      );

    // Refinement #2: Automatically pass countCalendarDays=true for PH_MATERNITY & PH_MAGNA_CARTA
    const validation = validateLeaveRequestSubmission({
      policy: {
        category: policy.lvpCategory,
        isActive: policy.lvpIsActive,
        allowHalfDay: policy.lvpAllowHalfDay,
        minTenureMonths: policy.lvpMinTenureMonths,
      },
      balance: lockedBalance
        ? {
            accruedDays: lockedBalance.lvb_accrued_days,
            carriedOverDays: lockedBalance.lvb_carried_over_days,
            usedDays: lockedBalance.lvb_used_days,
            pendingDays: lockedBalance.lvb_pending_days,
            monetizedDays: lockedBalance.lvb_monetized_days,
          }
        : null,
      employeeActualStartDate: empRow.empActualStartDate,
      startDate: input.startDate,
      endDate: input.endDate,
      isHalfDay: input.isHalfDay,
      halfDaySlot: input.isHalfDay ? (input.halfDaySlot ?? null) : null,
      existingRequests: existingReqRows.map((r) => ({
        lvrId: r.lvrId,
        startDate: r.lvrStartDate,
        endDate: r.lvrEndDate,
        isHalfDay: r.lvrIsHalfDay,
        halfDaySlot:
          r.lvrHalfDaySlot === "FIRST_HALF" || r.lvrHalfDaySlot === "SECOND_HALF"
            ? r.lvrHalfDaySlot
            : null,
        status: r.lvrStatus,
      })),
      countCalendarDays: usesCalendarDayCounting(policy.lvpCategory),
    });

    if (!validation.ok) {
      throw new ModuleError(
        validation.httpStatus,
        validation.code,
        validation.message
      );
    }

    if (!lockedBalance) {
      throw new ModuleError(
        422,
        "422_INSUFFICIENT_LEAVE_BALANCE",
        `422 Unprocessable Entity (422_INSUFFICIENT_LEAVE_BALANCE): No ${cycleYear} leave balance has been initialized for ${policy.lvpName}.`
      );
    }

    const [createdReq] = await tx
      .insert(leaveRequests)
      .values({
        lvrOrgId: orgId,
        lvrEmpId: actorEmpId,
        lvrLvpId: policy.lvpId,
        lvrCycleYear: validation.cycleYear,
        lvrStartDate: input.startDate,
        lvrEndDate: input.endDate,
        lvrIsHalfDay: input.isHalfDay,
        lvrHalfDaySlot: input.isHalfDay ? (input.halfDaySlot ?? null) : null,
        lvrRequestedDays: validation.requestedDaysFixed,
        lvrIsPaidSnapshot: policy.lvpIsPaid,
        lvrReason: input.reason.trim(),
        lvrAttachmentDocId: verifiedAttachmentDocId,
        lvrStatus: "PENDING",
      })
      .returning();

    const nextPendingCents =
      toDayCents(lockedBalance.lvb_pending_days) + validation.requestedDayCents;

    await tx
      .update(leaveBalances)
      .set({
        lvbPendingDays: formatLeaveDays(fromDayCents(nextPendingCents)),
        lvbUpdatedAt: sql`now()`,
      })
      .where(eq(leaveBalances.lvbId, lockedBalance.lvb_id));

    // Refinement #3: Operational code only in append-only leave_ledger_entries.lvl_notes (zero PII/medical text)
    await tx.insert(leaveLedgerEntries).values({
      lvlOrgId: orgId,
      lvlLvbId: lockedBalance.lvb_id,
      lvlLvrId: createdReq.lvrId,
      lvlEntryType: "REQUEST_HOLD",
      lvlDeltaDays: formatLeaveDays(-validation.requestedDays),
      lvlActorUsrId: ctx.user.id,
      lvlNotes: `REQUEST_HOLD:${policy.lvpCode}:${input.startDate}..${input.endDate}`,
    });

    // Resolve manager notification email (non-PII operational notice)
    let managerEmail: string | null = null;
    if (empRow.empReportsToEmpId) {
      const [mgr] = await tx
        .select({ empWorkEmail: employees.empWorkEmail })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empId, empRow.empReportsToEmpId)
          )
        )
        .limit(1);
      managerEmail = mgr?.empWorkEmail ?? null;
    }

    const outbox = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "LEAVE_REQUEST_SUBMITTED_NOTICE",
      idempotencyKey: `lvr-submit:${orgId}:${createdReq.lvrId}`,
      payloadJson: {
        lvr_id: createdReq.lvrId,
        emp_code: empRow.empCode,
        policy_code: policy.lvpCode,
        start_date: input.startDate,
        end_date: input.endDate,
        requested_days: validation.requestedDays,
        ...(managerEmail ? { recipientEmail: managerEmail } : {}),
        summary: `Leave request ${createdReq.lvrId.slice(0, 8)} (${empRow.empCode}, ${validation.requestedDaysFixed}d, ${input.startDate} to ${input.endDate}) is pending review.`,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "LEAVE_REQUEST_SUBMITTED",
      entityTable: "leave_requests",
      entityId: createdReq.lvrId,
      ouId: empRow.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        lvp_code: policy.lvpCode,
        lvr_start_date: input.startDate,
        lvr_end_date: input.endDate,
        lvr_requested_days: validation.requestedDaysFixed,
        lvr_status: "PENDING",
        has_attachment: Boolean(verifiedAttachmentDocId),
        summary: `Submitted ${policy.lvpCode} leave request (${validation.requestedDaysFixed}d, ${input.startDate} to ${input.endDate}).`,
      },
    });

    return {
      lvrId: createdReq.lvrId,
      requestedDays: validation.requestedDays,
      requestedDaysFixed: validation.requestedDaysFixed,
      policyName: policy.lvpName,
      obxId: outbox.obxId,
    };
  });

  if (outcome.obxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [outcome.obxId] });
  }

  return {
    ok: true,
    lvrId: outcome.lvrId,
    requestedDays: outcome.requestedDays,
    message: `Submitted ${outcome.policyName} request for ${outcome.requestedDaysFixed} day(s) (${input.startDate} to ${input.endDate}).`,
  };
}

/**
 * Approves or rejects a `PENDING` leave request with `FOR UPDATE` locking on
 * BOTH `leave_requests` and `leave_balances`, enforcing Anti-Self-Approval
 * (`403_SELF_APPROVAL_BLOCKED`), reporting-tree/OU scope, and concurrent race
 * guard (`409_LEAVE_ALREADY_DECIDED`).
 */
export async function decideLeaveRequest(
  ctx: VerifiedSessionContext,
  lvrId: string,
  input: z.infer<typeof decideLeaveRequestSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly lvrId: string;
  readonly status: "APPROVED" | "REJECTED";
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);
  if (!canApproveLeaveRequests(ctx)) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks authority to approve or reject leave requests.`
    );
  }

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // Refinement #2: Lock leave_requests FOR UPDATE first, then re-verify lvr_status
    const lockedReq = await lockLeaveRequestForUpdate(tx, orgId, lvrId);
    if (!lockedReq) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Leave request could not be found."
      );
    }

    const [[targetEmp], [policy]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empMemId: employees.empMemId,
          empOuId: employees.empOuId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empWorkEmail: employees.empWorkEmail,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empId, lockedReq.lvr_emp_id)
          )
        )
        .limit(1),
      tx
        .select()
        .from(leavePolicies)
        .where(
          and(
            eq(leavePolicies.lvpOrgId, orgId),
            eq(leavePolicies.lvpId, lockedReq.lvr_lvp_id)
          )
        )
        .limit(1),
    ]);

    if (!targetEmp || !policy) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Target employee or leave policy for this request could not be resolved."
      );
    }

    // E-02 / SEC-05 Anti-Self-Approval
    if (targetEmp.empMemId) {
      assertNotSelfApproval(ctx, targetEmp.empMemId);
    } else if (ctx.employee?.empId === targetEmp.empId) {
      throw new AuthzError(
        403,
        "403_SELF_APPROVAL_BLOCKED",
        "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks approving or rejecting your own leave request."
      );
    }

    // Least-privilege scope check (Global vs Scoped HRBP OU vs People Manager reporting tree)
    if (ctx.isGlobalScope) {
      // Global Owner / Global HRBP allowed across all tenant OUs
    } else if (ctx.isOuScopedHr) {
      const [targetUnit] = await tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, targetEmp.empOuId))
        .limit(1);
      if (!targetUnit) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit could not be verified."
        );
      }
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    } else {
      await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
    }

    // Re-check status strictly AFTER acquiring FOR UPDATE lock
    if (lockedReq.lvr_status !== "PENDING") {
      throw new ModuleError(
        409,
        "409_LEAVE_ALREADY_DECIDED",
        `409 Conflict (409_LEAVE_ALREADY_DECIDED): Leave request is already ${lockedReq.lvr_status} and cannot be decided again.`
      );
    }

    // Lock leave_balances FOR UPDATE
    const lockedBalance = await ensureAndLockLeaveBalance(tx, {
      orgId,
      empId: targetEmp.empId,
      policy,
      cycleYear: lockedReq.lvr_cycle_year,
      actorUsrId: ctx.user.id,
      allowAutoCreateAll: true,
    });

    if (!lockedBalance) {
      throw new ModuleError(
        409,
        "409_LEAVE_BALANCE_MISSING",
        "Target employee leave balance row could not be locked."
      );
    }

    const reqCents = toDayCents(lockedReq.lvr_requested_days);
    const prevPendingCents = toDayCents(lockedBalance.lvb_pending_days);
    const prevUsedCents = toDayCents(lockedBalance.lvb_used_days);
    const nextPendingCents = Math.max(0, prevPendingCents - reqCents);
    const nextUsedCents =
      input.decision === "APPROVED" ? prevUsedCents + reqCents : prevUsedCents;

    await tx
      .update(leaveBalances)
      .set({
        lvbPendingDays: formatLeaveDays(fromDayCents(nextPendingCents)),
        lvbUsedDays: formatLeaveDays(fromDayCents(nextUsedCents)),
        lvbUpdatedAt: sql`now()`,
      })
      .where(eq(leaveBalances.lvbId, lockedBalance.lvb_id));

    await tx
      .update(leaveRequests)
      .set({
        lvrStatus: input.decision,
        lvrReviewedByUsrId: ctx.user.id,
        lvrReviewedAt: sql`now()`,
        lvrDecisionNotes: input.decisionNotes.trim() || null,
        lvrUpdatedAt: sql`now()`,
      })
      .where(eq(leaveRequests.lvrId, lockedReq.lvr_id));

    // Refinement #3: Append non-PII ledger entry
    const ledgerEntryType: LeaveLedgerEntryType =
      input.decision === "APPROVED" ? "REQUEST_DEDUCT" : "REQUEST_RELEASE";
    const ledgerDelta =
      input.decision === "APPROVED"
        ? formatLeaveDays(-fromDayCents(reqCents))
        : formatLeaveDays(fromDayCents(reqCents));

    await tx.insert(leaveLedgerEntries).values({
      lvlOrgId: orgId,
      lvlLvbId: lockedBalance.lvb_id,
      lvlLvrId: lockedReq.lvr_id,
      lvlEntryType: ledgerEntryType,
      lvlDeltaDays: ledgerDelta,
      lvlActorUsrId: ctx.user.id,
      lvlNotes: `${ledgerEntryType}:${input.decision}:${policy.lvpCode}`,
    });

    const outbox = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "LEAVE_DECISION_NOTICE",
      idempotencyKey: `lvr-decision:${orgId}:${lockedReq.lvr_id}:${input.decision}`,
      payloadJson: {
        lvr_id: lockedReq.lvr_id,
        emp_code: targetEmp.empCode,
        policy_code: policy.lvpCode,
        decision: input.decision,
        start_date: lockedReq.lvr_start_date,
        end_date: lockedReq.lvr_end_date,
        ...(targetEmp.empWorkEmail
          ? { recipientEmail: targetEmp.empWorkEmail }
          : {}),
        summary: `Leave request ${lockedReq.lvr_id.slice(0, 8)} (${policy.lvpCode}, ${lockedReq.lvr_start_date} to ${lockedReq.lvr_end_date}) was ${input.decision}.`,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: `LEAVE_REQUEST_${input.decision}`,
      entityTable: "leave_requests",
      entityId: lockedReq.lvr_id,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { lvr_status: "PENDING" },
      afterJson: {
        lvr_status: input.decision,
        lvp_code: policy.lvpCode,
        lvr_requested_days: lockedReq.lvr_requested_days,
        summary: `${input.decision} ${policy.lvpCode} leave request (${lockedReq.lvr_requested_days}d) for ${targetEmp.empCode}.`,
      },
    });

    return {
      lvrId: lockedReq.lvr_id,
      empName: targetEmp.empLegalFullName,
      policyName: policy.lvpName,
      requestedDays: lockedReq.lvr_requested_days,
      obxId: outbox.obxId,
    };
  });

  if (outcome.obxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [outcome.obxId] });
  }

  return {
    ok: true,
    lvrId: outcome.lvrId,
    status: input.decision,
    message: `${input.decision} ${outcome.policyName} (${outcome.requestedDays}d) for ${outcome.empName}.`,
  };
}

/**
 * Cancels a leave request atomically:
 * - Submitting employee may cancel their own `PENDING` request (releases `lvb_pending_days`).
 * - HR (`ORG_OWNER` / `PEOPLE_ADMIN` within OU scope + AAL2 + Anti-Self-Approval)
 *   may cancel an `APPROVED` future leave request (restores `lvb_used_days`).
 */
export async function cancelLeaveRequest(
  ctx: VerifiedSessionContext,
  lvrId: string,
  input: z.infer<typeof cancelLeaveRequestSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly lvrId: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const serverNow = await queryServerNowUtc(tx);
    const todayIso = formatUtcDateToLocalDateIso(
      serverNow,
      ctx.activeOrg!.orgDefaultTimezone
    );

    // Lock leave_requests FOR UPDATE first
    const lockedReq = await lockLeaveRequestForUpdate(tx, orgId, lvrId);
    if (!lockedReq) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Leave request could not be found."
      );
    }

    const [[targetEmp], [policy]] = await Promise.all([
      tx
        .select({
          empId: employees.empId,
          empMemId: employees.empMemId,
          empOuId: employees.empOuId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empWorkEmail: employees.empWorkEmail,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empId, lockedReq.lvr_emp_id)
          )
        )
        .limit(1),
      tx
        .select()
        .from(leavePolicies)
        .where(
          and(
            eq(leavePolicies.lvpOrgId, orgId),
            eq(leavePolicies.lvpId, lockedReq.lvr_lvp_id)
          )
        )
        .limit(1),
    ]);

    if (!targetEmp || !policy) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Target employee or leave policy could not be resolved."
      );
    }

    const isSelf = ctx.employee?.empId === targetEmp.empId;
    const isHrAdmin = isHrLeaveAdministrator(ctx);

    if (lockedReq.lvr_status === "CANCELLED" || lockedReq.lvr_status === "REJECTED") {
      throw new ModuleError(
        409,
        "409_LEAVE_ALREADY_DECIDED",
        `409 Conflict (409_LEAVE_ALREADY_DECIDED): Leave request is already ${lockedReq.lvr_status}.`
      );
    }

    if (lockedReq.lvr_status === "PENDING") {
      if (!isSelf) {
        if (!isHrAdmin) {
          throw new AuthzError(
            403,
            "403_CAPABILITY_REQUIRED",
            "403 Forbidden: Only the submitting employee or an authorized HR administrator can cancel a pending leave request."
          );
        }
        requireAal2(ctx);
        if (!ctx.isGlobalScope) {
          const [unit] = await tx
            .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
            .from(orgUnits)
            .where(eq(orgUnits.ouId, targetEmp.empOuId))
            .limit(1);
          assertOuScope(ctx, unit?.ouMaterializedPath ?? "");
        }
      }
    } else if (lockedReq.lvr_status === "APPROVED") {
      if (!isHrAdmin) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          "403 Forbidden: Only authorized HR administrators (ORG_OWNER / PEOPLE_ADMIN) may cancel an approved future leave request."
        );
      }
      requireAal2(ctx);
      if (targetEmp.empMemId) {
        assertNotSelfApproval(ctx, targetEmp.empMemId);
      } else if (isSelf) {
        throw new AuthzError(
          403,
          "403_SELF_APPROVAL_BLOCKED",
          "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Cannot cancel your own approved leave request."
        );
      }
      if (!ctx.isGlobalScope) {
        const [unit] = await tx
          .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
          .from(orgUnits)
          .where(eq(orgUnits.ouId, targetEmp.empOuId))
          .limit(1);
        assertOuScope(ctx, unit?.ouMaterializedPath ?? "");
      }
      if (lockedReq.lvr_start_date <= todayIso) {
        throw new ModuleError(
          409,
          "409_CANNOT_CANCEL_PAST_LEAVE",
          "409 Conflict (409_CANNOT_CANCEL_PAST_LEAVE): Approved leave that has already started or elapsed cannot be cancelled."
        );
      }
    }

    const lockedBalance = await ensureAndLockLeaveBalance(tx, {
      orgId,
      empId: targetEmp.empId,
      policy,
      cycleYear: lockedReq.lvr_cycle_year,
      actorUsrId: ctx.user.id,
      allowAutoCreateAll: true,
    });

    if (!lockedBalance) {
      throw new ModuleError(
        409,
        "409_LEAVE_BALANCE_MISSING",
        "Leave balance row could not be locked for restoration."
      );
    }

    const reqCents = toDayCents(lockedReq.lvr_requested_days);
    const prevPendingCents = toDayCents(lockedBalance.lvb_pending_days);
    const prevUsedCents = toDayCents(lockedBalance.lvb_used_days);
    const nextPendingCents =
      lockedReq.lvr_status === "PENDING"
        ? Math.max(0, prevPendingCents - reqCents)
        : prevPendingCents;
    const nextUsedCents =
      lockedReq.lvr_status === "APPROVED"
        ? Math.max(0, prevUsedCents - reqCents)
        : prevUsedCents;

    await tx
      .update(leaveBalances)
      .set({
        lvbPendingDays: formatLeaveDays(fromDayCents(nextPendingCents)),
        lvbUsedDays: formatLeaveDays(fromDayCents(nextUsedCents)),
        lvbUpdatedAt: sql`now()`,
      })
      .where(eq(leaveBalances.lvbId, lockedBalance.lvb_id));

    await tx
      .update(leaveRequests)
      .set({
        lvrStatus: "CANCELLED",
        lvrCancelledAt: sql`now()`,
        lvrDecisionNotes: input.reason.trim() || null,
        lvrUpdatedAt: sql`now()`,
      })
      .where(eq(leaveRequests.lvrId, lockedReq.lvr_id));

    // Refinement #3: Non-PII operational ledger note
    await tx.insert(leaveLedgerEntries).values({
      lvlOrgId: orgId,
      lvlLvbId: lockedBalance.lvb_id,
      lvlLvrId: lockedReq.lvr_id,
      lvlEntryType: "REQUEST_RELEASE",
      lvlDeltaDays: formatLeaveDays(fromDayCents(reqCents)),
      lvlActorUsrId: ctx.user.id,
      lvlNotes: `REQUEST_RELEASE:CANCELLED_FROM_${lockedReq.lvr_status}:${policy.lvpCode}`,
    });

    const outbox = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "LEAVE_DECISION_NOTICE",
      idempotencyKey: `lvr-cancel:${orgId}:${lockedReq.lvr_id}`,
      payloadJson: {
        lvr_id: lockedReq.lvr_id,
        emp_code: targetEmp.empCode,
        policy_code: policy.lvpCode,
        decision: "CANCELLED",
        previous_status: lockedReq.lvr_status,
        ...(targetEmp.empWorkEmail
          ? { recipientEmail: targetEmp.empWorkEmail }
          : {}),
        summary: `Leave request ${lockedReq.lvr_id.slice(0, 8)} (${policy.lvpCode}, ${lockedReq.lvr_requested_days}d) was cancelled and balance restored.`,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "LEAVE_REQUEST_CANCELLED",
      entityTable: "leave_requests",
      entityId: lockedReq.lvr_id,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { lvr_status: lockedReq.lvr_status },
      afterJson: {
        lvr_status: "CANCELLED",
        lvp_code: policy.lvpCode,
        restored_days: lockedReq.lvr_requested_days,
        summary: `Cancelled ${lockedReq.lvr_status} ${policy.lvpCode} request (${lockedReq.lvr_requested_days}d) for ${targetEmp.empCode}.`,
      },
    });

    return {
      lvrId: lockedReq.lvr_id,
      policyName: policy.lvpName,
      requestedDays: lockedReq.lvr_requested_days,
      obxId: outbox.obxId,
    };
  });

  if (outcome.obxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [outcome.obxId] });
  }

  return {
    ok: true,
    lvrId: outcome.lvrId,
    message: `Cancelled ${outcome.policyName} request (${outcome.requestedDays}d) and restored leave balance.`,
  };
}

/**
 * Executes HR balance mutations: manual adjustment, monthly accrual run,
 * annual grant, or year-end carry-over + PH SIL cash-conversion run.
 * Enforces `ORG_OWNER` / `PEOPLE_ADMIN`, AAL2 MFA, OU scoping (`assertOuScope`),
 * Anti-Self-Approval (`403_SELF_APPROVAL_BLOCKED`), `FOR UPDATE` row locking,
 * non-PII append-only ledger rows, and synchronous `audit_logs`.
 */
export async function adjustLeaveBalances(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof adjustLeaveBalanceSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly updatedCount: number;
  readonly carryOverDays?: number;
  readonly cashConvertibleDays?: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);
  if (!isHrLeaveAdministrator(ctx)) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks HR leave balance adjustment authority.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "WRITE", {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const serverNow = await queryServerNowUtc(tx);
    const todayIso = formatUtcDateToLocalDateIso(
      serverNow,
      ctx.activeOrg!.orgDefaultTimezone
    );

    const [unitRows, empRows, policyRows] = await Promise.all([
      tx
        .select({
          ouId: orgUnits.ouId,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx
        .select({
          empId: employees.empId,
          empMemId: employees.empMemId,
          empOuId: employees.empOuId,
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
          empActualStartDate: employees.empActualStartDate,
          empLifecycleStatus: employees.empLifecycleStatus,
        })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empLifecycleStatus, "ACTIVE")
          )
        ),
      tx
        .select()
        .from(leavePolicies)
        .where(eq(leavePolicies.lvpOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const policyById = new Map(policyRows.map((p) => [p.lvpId, p]));

    const assertTargetEmployeeScopeAndNotSelf = (
      targetEmp: (typeof empRows)[number]
    ): void => {
      if (targetEmp.empMemId) {
        assertNotSelfApproval(ctx, targetEmp.empMemId);
      } else if (ctx.employee?.empId === targetEmp.empId) {
        throw new AuthzError(
          403,
          "403_SELF_APPROVAL_BLOCKED",
          "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks adjusting your own leave balance."
        );
      }
      if (!ctx.isGlobalScope) {
        const unit = unitById.get(targetEmp.empOuId);
        assertOuScope(ctx, unit?.ouMaterializedPath ?? "");
      }
    };

    if (input.action === "MANUAL_ADJUSTMENT") {
      const targetEmp = empById.get(input.empId);
      const policy = policyById.get(input.lvpId);
      if (!targetEmp) {
        throw new ModuleError(
          404,
          "404_EMPLOYEE_NOT_FOUND",
          "Target active employee could not be found."
        );
      }
      if (!policy) {
        throw new ModuleError(
          404,
          "404_LEAVE_POLICY_NOT_FOUND",
          "Target leave policy could not be found."
        );
      }

      assertTargetEmployeeScopeAndNotSelf(targetEmp);

      const lockedBal = await ensureAndLockLeaveBalance(tx, {
        orgId,
        empId: targetEmp.empId,
        policy,
        cycleYear: input.cycleYear,
        actorUsrId: ctx.user.id,
        allowAutoCreateAll: true,
      });

      if (!lockedBal) {
        throw new ModuleError(
          409,
          "409_LEAVE_BALANCE_MISSING",
          "Unable to lock leave balance row."
        );
      }

      const deltaCents = toDayCents(input.deltaDays);
      const nextAccruedCents =
        toDayCents(lockedBal.lvb_accrued_days) + deltaCents;
      if (nextAccruedCents < 0) {
        throw new ModuleError(
          422,
          "422_NEGATIVE_ACCRUED_BALANCE",
          "422 Unprocessable Entity: Adjustment would reduce accrued balance below 0.00 days."
        );
      }

      await tx
        .update(leaveBalances)
        .set({
          lvbAccruedDays: formatLeaveDays(fromDayCents(nextAccruedCents)),
          lvbUpdatedAt: sql`now()`,
        })
        .where(eq(leaveBalances.lvbId, lockedBal.lvb_id));

      await tx.insert(leaveLedgerEntries).values({
        lvlOrgId: orgId,
        lvlLvbId: lockedBal.lvb_id,
        lvlLvrId: null,
        lvlEntryType: "HR_ADJUSTMENT",
        lvlDeltaDays: formatLeaveDays(fromDayCents(deltaCents)),
        lvlActorUsrId: ctx.user.id,
        lvlNotes: `HR_ADJUSTMENT:${input.reasonCode}:${policy.lvpCode}:${input.cycleYear}`,
      });

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "LEAVE_BALANCE_ADJUSTED",
        entityTable: "leave_balances",
        entityId: lockedBal.lvb_id,
        ouId: targetEmp.empOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { lvb_accrued_days: lockedBal.lvb_accrued_days },
        afterJson: {
          lvb_accrued_days: formatLeaveDays(fromDayCents(nextAccruedCents)),
          delta_days: formatLeaveDays(fromDayCents(deltaCents)),
          reason_code: input.reasonCode,
          summary: `Adjusted ${policy.lvpCode} (${input.cycleYear}) by ${formatLeaveDays(fromDayCents(deltaCents))}d for ${targetEmp.empCode}.`,
        },
      });

      return {
        ok: true as const,
        updatedCount: 1,
        message: `Adjusted ${policy.lvpName} (${input.cycleYear}) for ${targetEmp.empLegalFullName} by ${formatLeaveDays(fromDayCents(deltaCents))} day(s).`,
      };
    }

    if (input.action === "RUN_YEAR_END_CLOSE") {
      const targetEmp = empById.get(input.empId);
      const policy = policyById.get(input.lvpId);
      if (!targetEmp) {
        throw new ModuleError(
          404,
          "404_EMPLOYEE_NOT_FOUND",
          "Target active employee could not be found."
        );
      }
      if (!policy) {
        throw new ModuleError(
          404,
          "404_LEAVE_POLICY_NOT_FOUND",
          "Target leave policy could not be found."
        );
      }

      assertTargetEmployeeScopeAndNotSelf(targetEmp);

      const currentBal = await lockLeaveBalanceForUpdate(tx, {
        orgId,
        empId: targetEmp.empId,
        lvpId: policy.lvpId,
        cycleYear: input.cycleYear,
      });

      if (!currentBal) {
        throw new ModuleError(
          404,
          "404_LEAVE_BALANCE_NOT_FOUND",
          `No ${input.cycleYear} leave balance exists for ${targetEmp.empLegalFullName} under ${policy.lvpCode}.`
        );
      }

      const yearEnd = computeYearEndCarryOverAndSilMonetization({
        policy: {
          maxCarryOverDays: policy.lvpMaxCarryOverDays,
          isConvertibleToCash: policy.lvpIsConvertibleToCash,
        },
        balance: {
          accruedDays: currentBal.lvb_accrued_days,
          carriedOverDays: currentBal.lvb_carried_over_days,
          usedDays: currentBal.lvb_used_days,
          pendingDays: currentBal.lvb_pending_days,
          monetizedDays: currentBal.lvb_monetized_days,
        },
      });

      const nextYear = input.cycleYear + 1;

      if (toDayCents(yearEnd.cashConvertibleDays) > 0) {
        const nextMonetizedCents =
          toDayCents(currentBal.lvb_monetized_days) +
          toDayCents(yearEnd.cashConvertibleDays);
        await tx
          .update(leaveBalances)
          .set({
            lvbMonetizedDays: formatLeaveDays(fromDayCents(nextMonetizedCents)),
            lvbUpdatedAt: sql`now()`,
          })
          .where(eq(leaveBalances.lvbId, currentBal.lvb_id));

        await tx.insert(leaveLedgerEntries).values({
          lvlOrgId: orgId,
          lvlLvbId: currentBal.lvb_id,
          lvlLvrId: null,
          lvlEntryType: "SIL_MONETIZATION",
          lvlDeltaDays: formatLeaveDays(-yearEnd.cashConvertibleDays),
          lvlActorUsrId: ctx.user.id,
          lvlNotes: `SIL_MONETIZATION:${policy.lvpCode}:${input.cycleYear}`,
        });
      }

      if (toDayCents(yearEnd.carryOverDays) > 0) {
        const nextBal = await ensureAndLockLeaveBalance(tx, {
          orgId,
          empId: targetEmp.empId,
          policy,
          cycleYear: nextYear,
          actorUsrId: ctx.user.id,
          allowAutoCreateAll: true,
        });
        if (nextBal) {
          const nextCarryCents =
            toDayCents(nextBal.lvb_carried_over_days) +
            toDayCents(yearEnd.carryOverDays);
          await tx
            .update(leaveBalances)
            .set({
              lvbCarriedOverDays: formatLeaveDays(fromDayCents(nextCarryCents)),
              lvbUpdatedAt: sql`now()`,
            })
            .where(eq(leaveBalances.lvbId, nextBal.lvb_id));

          await tx.insert(leaveLedgerEntries).values({
            lvlOrgId: orgId,
            lvlLvbId: nextBal.lvb_id,
            lvlLvrId: null,
            lvlEntryType: "CARRY_OVER",
            lvlDeltaDays: yearEnd.carryOverDaysFixed,
            lvlActorUsrId: ctx.user.id,
            lvlNotes: `CARRY_OVER:${policy.lvpCode}:${input.cycleYear}->${nextYear}`,
          });
        }
      }

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "LEAVE_YEAR_END_CLOSE_RUN",
        entityTable: "leave_balances",
        entityId: currentBal.lvb_id,
        ouId: targetEmp.empOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: {
          cycle_year: input.cycleYear,
          lvb_monetized_days: currentBal.lvb_monetized_days,
        },
        afterJson: {
          cycle_year: input.cycleYear,
          next_cycle_year: nextYear,
          carry_over_days: yearEnd.carryOverDaysFixed,
          cash_convertible_days: yearEnd.cashConvertibleDaysFixed,
          forfeited_days: yearEnd.forfeitedDaysFixed,
          summary: `Processed ${input.cycleYear} year-end close for ${targetEmp.empCode} (${policy.lvpCode}): carry-over ${yearEnd.carryOverDaysFixed}d, SIL monetization ${yearEnd.cashConvertibleDaysFixed}d.`,
        },
      });

      return {
        ok: true as const,
        updatedCount: 1,
        carryOverDays: yearEnd.carryOverDays,
        cashConvertibleDays: yearEnd.cashConvertibleDays,
        message: `Completed ${input.cycleYear} year-end close for ${targetEmp.empLegalFullName} (${policy.lvpCode}): ${yearEnd.carryOverDaysFixed}d carried to ${nextYear}, ${yearEnd.cashConvertibleDaysFixed}d cash-convertible.`,
      };
    }

    // RUN_MONTHLY_ACCRUAL or RUN_ANNUAL_GRANT across single employee or OU-scoped roster
    const targetEmployees = input.empId
      ? (() => {
          const single = empById.get(input.empId);
          if (!single) {
            throw new ModuleError(
              404,
              "404_EMPLOYEE_NOT_FOUND",
              "Target active employee could not be found."
            );
          }
          assertTargetEmployeeScopeAndNotSelf(single);
          return [single];
        })()
      : empRows.filter((e) => {
          if (e.empId === ctx.employee?.empId) return false;
          if (ctx.isGlobalScope) return true;
          const unit = unitById.get(e.empOuId);
          if (!unit) return false;
          try {
            assertOuScope(ctx, unit.ouMaterializedPath);
            return true;
          } catch {
            return false;
          }
        });

    const expectedMethod: LeaveAccrualMethod =
      input.action === "RUN_MONTHLY_ACCRUAL" ? "MONTHLY_ACCRUAL" : "ANNUAL_GRANT";

    const targetPolicies = input.lvpId
      ? (() => {
          const single = policyById.get(input.lvpId);
          if (!single || !single.lvpIsActive) {
            throw new ModuleError(
              404,
              "404_LEAVE_POLICY_NOT_FOUND",
              "Target active leave policy could not be found."
            );
          }
          return [single];
        })()
      : policyRows.filter(
          (p) => p.lvpIsActive && p.lvpAccrualMethod === expectedMethod
        );

    let updatedCount = 0;

    for (const emp of targetEmployees) {
      for (const pol of targetPolicies) {
        if (pol.lvpMinTenureMonths > 0) {
          const tenure = computeTenureMonths(emp.empActualStartDate, todayIso);
          if (tenure < pol.lvpMinTenureMonths) {
            continue;
          }
        }

        const lockedBal = await ensureAndLockLeaveBalance(tx, {
          orgId,
          empId: emp.empId,
          policy: pol,
          cycleYear: input.cycleYear,
          actorUsrId: ctx.user.id,
          allowAutoCreateAll: true,
        });
        if (!lockedBal) continue;

        let deltaCents = 0;
        let nextAccruedCents = toDayCents(lockedBal.lvb_accrued_days);
        const entitledCents = toDayCents(pol.lvpAnnualEntitlementDays);

        if (input.action === "RUN_MONTHLY_ACCRUAL") {
          const step = computeMonthlyAccrualDelta({
            annualEntitlementDays: pol.lvpAnnualEntitlementDays,
            currentAccruedDays: lockedBal.lvb_accrued_days,
          });
          deltaCents = toDayCents(step.deltaDays);
          nextAccruedCents = toDayCents(step.nextAccruedDays);
        } else {
          const remainingGrantCents = Math.max(
            0,
            entitledCents - toDayCents(lockedBal.lvb_accrued_days)
          );
          deltaCents = remainingGrantCents;
          nextAccruedCents =
            toDayCents(lockedBal.lvb_accrued_days) + remainingGrantCents;
        }

        if (deltaCents <= 0) {
          continue;
        }

        await tx
          .update(leaveBalances)
          .set({
            lvbEntitledDays: formatLeaveDays(fromDayCents(entitledCents)),
            lvbAccruedDays: formatLeaveDays(fromDayCents(nextAccruedCents)),
            lvbUpdatedAt: sql`now()`,
          })
          .where(eq(leaveBalances.lvbId, lockedBal.lvb_id));

        await tx.insert(leaveLedgerEntries).values({
          lvlOrgId: orgId,
          lvlLvbId: lockedBal.lvb_id,
          lvlLvrId: null,
          lvlEntryType: expectedMethod,
          lvlDeltaDays: formatLeaveDays(fromDayCents(deltaCents)),
          lvlActorUsrId: ctx.user.id,
          lvlNotes: `${expectedMethod}:${pol.lvpCode}:${input.cycleYear}`,
        });

        updatedCount += 1;
      }
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action:
        input.action === "RUN_MONTHLY_ACCRUAL"
          ? "LEAVE_MONTHLY_ACCRUAL_RUN"
          : "LEAVE_ANNUAL_GRANT_RUN",
      entityTable: "leave_balances",
      entityId: `${orgId}:${input.cycleYear}:${randomUUID().slice(0, 8)}`,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        action: input.action,
        cycle_year: input.cycleYear,
        updated_balances_count: updatedCount,
        summary: `Executed ${input.action} for ${input.cycleYear} (${updatedCount} balance record(s) credited).`,
      },
    });

    return {
      ok: true as const,
      updatedCount,
      message: `Executed ${input.action === "RUN_MONTHLY_ACCRUAL" ? "monthly accrual" : "annual grant"} for ${input.cycleYear}: ${updatedCount} balance record(s) updated.`,
    };
  });
}

/**
 * Enforces RA 10173 Sec. 26(b) Medical SPI Isolation on leave request
 * attachments: hard-blocks `PEOPLE_MANAGER`, unauthorized peers, and out-of-OU
 * HRBPs with `403_HEALTH_SPI_ISOLATED` (recording a blocked audit event).
 */
export async function getLeaveRequestAttachmentMetadata(
  ctx: VerifiedSessionContext,
  lvrId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly lvrId: string;
  readonly docId: string;
  readonly fileName: string | null;
  readonly mimeType: string | null;
  readonly isMedicalSpi: boolean;
}> {
  const { orgId, memId } = assertLeaveTenantContext(ctx);

  const result = await withTenantContext(orgId, async (tx) => {
    await assertLeaveEntitlementAccess(tx, orgId, "READ");

    const [reqRow] = await tx
      .select()
      .from(leaveRequests)
      .where(
        and(eq(leaveRequests.lvrOrgId, orgId), eq(leaveRequests.lvrId, lvrId))
      )
      .limit(1);

    if (!reqRow) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Leave request could not be found."
      );
    }

    const [[policy], [targetEmp]] = await Promise.all([
      tx
        .select()
        .from(leavePolicies)
        .where(eq(leavePolicies.lvpId, reqRow.lvrLvpId))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empOuId: employees.empOuId,
        })
        .from(employees)
        .where(eq(employees.empId, reqRow.lvrEmpId))
        .limit(1),
    ]);

    if (!policy || !targetEmp) {
      throw new ModuleError(
        404,
        "404_LEAVE_REQUEST_NOT_FOUND",
        "Leave request policy or subject could not be resolved."
      );
    }

    const [targetUnit] = await tx
      .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetEmp.empOuId))
      .limit(1);

    const isSelf = ctx.employee?.empId === targetEmp.empId;

    if (policy.lvpAttachmentIsMedicalSpi) {
      const allowed = canViewerReadMedicalSpi(
        ctx,
        targetEmp.empId,
        targetUnit?.ouMaterializedPath ?? null
      );
      if (!allowed) {
        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "LEAVE_MEDICAL_SPI_ATTACHMENT_BLOCKED",
          entityTable: "leave_requests",
          entityId: reqRow.lvrId,
          ouId: targetEmp.empOuId,
          outcome: "BLOCKED",
          requestMeta,
          beforeJson: null,
          afterJson: {
            code: "403_HEALTH_SPI_ISOLATED",
            actor_role: ctx.roleCode,
            summary: `Blocked ${ctx.roleCode} from accessing medical-SPI leave attachment on request ${reqRow.lvrId.slice(0, 8)}.`,
          },
        });
        return { blockedByMedicalSpi: true as const };
      }
    } else if (!isSelf && !ctx.isGlobalScope) {
      if (ctx.isOuScopedHr) {
        assertOuScope(ctx, targetUnit?.ouMaterializedPath ?? "");
      } else if (ctx.baseAccessLevel === "PEOPLE_MANAGER") {
        await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
      } else {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          "403 Forbidden: Employees cannot access another employee's leave attachment."
        );
      }
    }

    if (!reqRow.lvrAttachmentDocId) {
      throw new ModuleError(
        404,
        "404_ATTACHMENT_NOT_FOUND",
        "This leave request has no linked attachment."
      );
    }

    const [doc] = await tx
      .select({
        docId: employeeDocuments.docId,
        docFileName: employeeDocuments.docFileName,
        docMimeType: employeeDocuments.docMimeType,
      })
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, reqRow.lvrAttachmentDocId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_ATTACHMENT_NOT_FOUND",
        "Linked attachment document could not be found."
      );
    }

    return {
      blockedByMedicalSpi: false as const,
      payload: {
        ok: true as const,
        lvrId: reqRow.lvrId,
        docId: doc.docId,
        fileName: doc.docFileName,
        mimeType: doc.docMimeType,
        isMedicalSpi: policy.lvpAttachmentIsMedicalSpi,
      },
    };
  });

  if (result.blockedByMedicalSpi) {
    throw new ModuleError(
      403,
      "403_HEALTH_SPI_ISOLATED",
      "403 Forbidden (403_HEALTH_SPI_ISOLATED): Medical leave certificates are isolated health SPI under RA 10173 Sec. 26(b). Only AAL2-verified HR within OU scope or the employee may access this attachment."
    );
  }

  return result.payload;
}
