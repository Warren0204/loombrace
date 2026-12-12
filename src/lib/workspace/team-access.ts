/**
 * Pure deterministic Decoupled Authorization & Team Floor Policy Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Strictly separates identity from authorization: derives navigation,
 *   reporting-tree membership (recursive `emp_reports_to_emp_id`), and `403`
 *   guards strictly from `permission_groups` (`grp_code`, `grp_rank`),
 *   `membership_group_scopes` (`ou_materialized_path`), and
 *   `emp_reports_to_emp_id`.
 * - NEVER inspects `emp_job_title` (excluded from all policy input interfaces)
 *   and NEVER branches on hardcoded plan names.
 * - `PEOPLE_MANAGER` OU scope metadata (`mgs-004` on `/hq/operations/`) NEVER
 *   expands operational access to same-OU non-subordinates (such as `emp-003`);
 *   manager operational authority stays strictly recursive `emp_reports_to_emp_id`.
 * - Reuses `validateShiftBreakPolicy()` & `computeNsdOverlap()` from
 *   `src/lib/attendance/break-validator.ts` and `canResolveDtrException()` from
 *   `src/lib/workspace/operations-engine.ts` without duplicating math or guards.
 * - Zero DOM, React, storage, or network dependencies so Phase B+ server
 *   handlers can reuse every function verbatim.
 */

import {
  computeNsdOverlap,
  formatMinutesToLocalTime,
  validateShiftBreakPolicy,
  type NsdOverlapSummary,
  type Sec7ExceptionCode,
  type ShiftBreakPolicyResult,
} from "@/lib/attendance/break-validator";
import { computeShiftDurationMins } from "@/lib/fixtures/org-setup";
import type { PermissionGroupCode } from "@/lib/fixtures/sandbox";
import type {
  WorkspaceCapabilityKey,
  WorkspaceMemberGroupScope,
  WorkspaceMembership,
  WorkspacePermissionGroup,
} from "@/lib/fixtures/workspace-org";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import {
  canResolveDtrException,
  type OperationalPresenceStatus,
} from "@/lib/workspace/operations-engine";

export type WorkspaceShellRoute =
  | "/dashboard"
  | "/governance"
  | "/roster"
  | "/operations"
  | "/team"
  | "/me"
  | "/setup";

export type WorkspaceNavIconKey =
  | "dashboard"
  | "governance"
  | "roster"
  | "operations"
  | "team"
  | "me"
  | "setup";

export interface AuthorizedNavItem {
  readonly href: WorkspaceShellRoute;
  readonly label: string;
  readonly description: string;
  readonly iconKey: WorkspaceNavIconKey;
  readonly badgeText?: string;
}

/**
 * AuthZ-safe employee projection intentionally omitting `emp_job_title` and
 * non-operational personal contact fields.
 */
export interface AuthzEmployeeNode {
  readonly emp_id: string;
  readonly emp_code: string;
  readonly emp_legal_full_name: string;
  readonly emp_ou_id: string;
  readonly emp_reports_to_emp_id: string | null;
  readonly emp_lifecycle_status: "ACTIVE" | "SEPARATED";
  readonly is_attendance_tracked: boolean;
}

export type ReportingRelationship = "SELF" | "DIRECT" | "INDIRECT" | "NONE";

export interface ActiveMemberContext {
  readonly mem_id: string;
  readonly emp_id: string;
  readonly emp_code: string;
  readonly emp_legal_full_name: string;
  readonly grp_code: string;
  readonly grp_name: string;
  /** Privilege rank derived directly from `permission_groups.grp_rank`. */
  readonly grp_privilege_rank: number;
  readonly mem_aal2_verified: boolean;
  readonly capabilities: ReadonlySet<WorkspaceCapabilityKey>;
  readonly scopedOuPaths: readonly string[];
  readonly primaryOuId: string;
  readonly primaryOuPath: string;
  readonly primaryOuName: string;
  readonly reportsToEmpId: string | null;
  readonly isAttendanceTracked: boolean;
  /** True for tenant-wide governance/roster owners previewing `/team` globally. */
  readonly isGlobalPreview: boolean;
  readonly homeRoute: "/dashboard" | "/team" | "/me";
  readonly directReportEmpIds: readonly string[];
  readonly indirectReportEmpIds: readonly string[];
  readonly reportingTreeEmpIds: readonly string[];
}

export interface SwitchableWorkspaceMember {
  readonly mem_id: string;
  readonly emp_id: string;
  readonly displayName: string;
  readonly grp_code: string;
  readonly grp_name: string;
  readonly grp_privilege_rank: number;
  readonly homeRoute: "/dashboard" | "/team" | "/me";
  readonly switcherLabel: string;
}

export type WorkspaceRouteGuardDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly route: WorkspaceShellRoute;
      readonly mode: "STANDARD" | "GLOBAL_PREVIEW" | "SELF_SERVICE";
      readonly reason: string;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403;
      readonly code: "403_ROUTE_FORBIDDEN";
      readonly route: WorkspaceShellRoute;
      readonly actorGroupCode: string;
      readonly actorGroupName: string;
      readonly actorPrivilegeRank: number;
      readonly scopeSummary: string;
      readonly fallbackRoute: "/dashboard" | "/team" | "/me";
      readonly fallbackLabel: string;
      readonly message: string;
    };

export type TeamOperationalPresenceCode =
  | "WORKING"
  | "ON_SHORT_BREAK"
  | "ON_MEAL"
  | "OVERBREAK"
  | "CLOCKED_OUT";

export type TeamDtrResolutionDecision =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_SELF_APPROVAL_BLOCKED"
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_REPORTING_TREE"
        | "422_INVALID_MEMBER_ID";
      readonly message: string;
    };

export interface TeamShiftScheduleInput {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly employees: readonly AuthzEmployeeNode[];
  readonly shiftStartLocal: string;
  readonly shiftEndLocal: string;
  readonly ianaTimezone: string;
  readonly break1StartOffsetMins: number;
  readonly break1DurationMins: number;
  readonly break1RequestedIsPaid?: boolean;
  readonly mealStartOffsetMins: number;
  readonly mealDurationMins: number;
  readonly mealRequestedIsPaid?: boolean;
  readonly sec7ExceptionReason?: Sec7ExceptionCode;
  readonly break2StartOffsetMins: number;
  readonly break2DurationMins: number;
  readonly break2RequestedIsPaid?: boolean;
}

export interface StaggeredBreakBounds {
  readonly break1MinOffset: number;
  readonly break1MaxOffset: number;
  readonly break2MinOffset: number;
  readonly break2MaxOffset: number;
  readonly break1WindowLocal: string;
  readonly mealWindowLocal: string;
  readonly break2WindowLocal: string;
}

export interface TeamShiftScheduleEvaluation {
  readonly ok: boolean;
  readonly httpStatus: 200 | 403 | 422;
  readonly code: string;
  readonly message: string;
  readonly shiftDurationMins: number;
  readonly netCompensableMins: number;
  readonly break1Validation: ShiftBreakPolicyResult;
  readonly mealValidation: ShiftBreakPolicyResult;
  readonly break2Validation: ShiftBreakPolicyResult;
  readonly bounds: StaggeredBreakBounds;
  readonly nsd: NsdOverlapSummary;
}

export interface PemeAccessGuardResult {
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly errorCode: "403_HEALTH_SPI_ISOLATED";
  readonly doc_is_health_spi: true;
  readonly doc_type: "HEALTH_PEME";
  readonly actorGroup: string;
  readonly actorPrivilegeRank: number;
  readonly targetEmpId: string;
  readonly requiredCapability: "vault.health_peme.read + AAL2_MFA";
  readonly statutoryBasis: "RA 10173 Sec. 26(b) / NPC AO 2019-010";
  readonly clinicalPayload: null;
  readonly govIdMetadata: null;
  readonly filenameRedacted: true;
  readonly recordIdRedacted: true;
  readonly message: string;
}

export type ProbationGuardResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_REPORTING_TREE"
        | "403_SELF_APPROVAL_BLOCKED"
        | "403_FINAL_OUTCOME_HR_ONLY"
        | "409_DAY1_STANDARDS_IMMUTABLE";
      readonly message: string;
    };

/**
 * Ordered primary group allowlist for the in-memory Active Member Switcher.
 * Covers `ORG_OWNER`, `PEOPLE_MANAGER`, and `EMPLOYEE` (extensible for
 * `PEOPLE_ADMIN` in future updates).
 */
const SWITCHABLE_GROUP_SEEDS: readonly {
  readonly grpCode: string;
  readonly preferredMemId: string;
}[] = [
  { grpCode: "ORG_OWNER", preferredMemId: "mem-001" },
  { grpCode: "PEOPLE_MANAGER", preferredMemId: "mem-004" },
  { grpCode: "EMPLOYEE", preferredMemId: "mem-007" },
];

function parseStartLocalToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return 0;
  const hours = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const mins = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  return hours * 60 + mins;
}

/**
 * Maps internal operational presence statuses to canonical Team Floor codes.
 */
export function mapOperationalPresenceCode(
  status: OperationalPresenceStatus
): TeamOperationalPresenceCode {
  if (status === "ON_MEAL_BREAK") return "ON_MEAL";
  if (status === "OFF_SHIFT") return "CLOCKED_OUT";
  return status;
}

/**
 * Resolves direct vs. indirect reporting relationship recursively via
 * `emp_reports_to_emp_id` with cycle protection.
 */
export function getReportingRelationship(
  managerEmpId: string,
  targetEmpId: string,
  employees: readonly Pick<
    AuthzEmployeeNode,
    "emp_id" | "emp_reports_to_emp_id"
  >[]
): ReportingRelationship {
  if (targetEmpId === managerEmpId) return "SELF";

  const byId = new Map(employees.map((emp) => [emp.emp_id, emp]));
  let current = byId.get(targetEmpId);
  let depth = 0;
  const visited = new Set<string>();

  while (current && current.emp_reports_to_emp_id) {
    if (visited.has(current.emp_id)) break;
    visited.add(current.emp_id);
    depth += 1;

    if (current.emp_reports_to_emp_id === managerEmpId) {
      return depth === 1 ? "DIRECT" : "INDIRECT";
    }
    current = byId.get(current.emp_reports_to_emp_id);
  }

  return "NONE";
}

/**
 * Checks whether an incoming or active employee whose direct manager is
 * `directManagerEmpId` falls inside `actorEmpId`'s recursive reporting tree.
 */
export function getReportingRelationshipByManagerId(
  actorEmpId: string,
  directManagerEmpId: string | null,
  employees: readonly Pick<
    AuthzEmployeeNode,
    "emp_id" | "emp_reports_to_emp_id"
  >[]
): "DIRECT" | "INDIRECT" | "NONE" {
  if (!directManagerEmpId) return "NONE";
  if (directManagerEmpId === actorEmpId) return "DIRECT";

  const managerRel = getReportingRelationship(
    actorEmpId,
    directManagerEmpId,
    employees
  );
  if (managerRel === "DIRECT" || managerRel === "INDIRECT") {
    return "INDIRECT";
  }
  return "NONE";
}

/**
 * Recursively collects all active direct and indirect report employee IDs
 * under `managerEmpId` via `emp_reports_to_emp_id` with cycle protection.
 */
export function resolveReportingTree(
  managerEmpId: string,
  employees: readonly AuthzEmployeeNode[]
): {
  readonly directReportEmpIds: readonly string[];
  readonly indirectReportEmpIds: readonly string[];
  readonly allReportEmpIds: readonly string[];
} {
  const activeEmployees = employees.filter(
    (emp) => emp.emp_lifecycle_status === "ACTIVE"
  );
  const directReportEmpIds: string[] = [];
  const indirectReportEmpIds: string[] = [];

  for (const emp of activeEmployees) {
    const rel = getReportingRelationship(
      managerEmpId,
      emp.emp_id,
      activeEmployees
    );
    if (rel === "DIRECT") {
      directReportEmpIds.push(emp.emp_id);
    } else if (rel === "INDIRECT") {
      indirectReportEmpIds.push(emp.emp_id);
    }
  }

  return {
    directReportEmpIds,
    indirectReportEmpIds,
    allReportEmpIds: [...directReportEmpIds, ...indirectReportEmpIds],
  };
}

/**
 * Checks whether `targetEmpId` is strictly inside `actor`'s recursive
 * reporting tree (never widened by same-OU `membership_group_scopes` for
 * `PEOPLE_MANAGER`).
 */
export function isEmployeeInReportingTree(
  actor: Pick<ActiveMemberContext, "emp_id" | "isGlobalPreview">,
  targetEmpId: string,
  employees: readonly AuthzEmployeeNode[],
  options?: { readonly includeSelf?: boolean; readonly allowGlobalPreview?: boolean }
): boolean {
  const allowGlobal = options?.allowGlobalPreview ?? true;
  if (allowGlobal && actor.isGlobalPreview) {
    return employees.some(
      (emp) =>
        emp.emp_id === targetEmpId && emp.emp_lifecycle_status === "ACTIVE"
    );
  }

  const rel = getReportingRelationship(actor.emp_id, targetEmpId, employees);
  if (rel === "DIRECT" || rel === "INDIRECT") return true;
  if (options?.includeSelf && rel === "SELF") return true;
  return false;
}

/**
 * Resolves the active member's decoupled authorization context strictly from
 * `permission_groups`, `membership_group_scopes`, `org_units`, and recursive
 * `emp_reports_to_emp_id` (zero reliance on `emp_job_title`).
 */
export function resolveActiveMemberContext(params: {
  readonly actorMemId: string;
  readonly memberships: readonly WorkspaceMembership[];
  readonly employees: readonly AuthzEmployeeNode[];
  readonly permissionGroups: readonly WorkspacePermissionGroup[];
  readonly memberGroupScopes: readonly WorkspaceMemberGroupScope[];
  readonly orgUnits: readonly SetupOrgUnit[];
}): ActiveMemberContext {
  const {
    actorMemId,
    memberships,
    employees,
    permissionGroups,
    memberGroupScopes,
    orgUnits,
  } = params;

  const activeMembership =
    memberships.find(
      (m) => m.mem_id === actorMemId && m.mem_status === "ACTIVE"
    ) ??
    memberships.find(
      (m) => m.mem_status === "ACTIVE" && m.mem_primary_grp_code === "ORG_OWNER"
    ) ??
    memberships[0];

  const employee = employees.find(
    (e) => e.emp_id === activeMembership?.mem_emp_id
  );
  const primaryGroup = permissionGroups.find(
    (g) => g.grp_code === activeMembership?.mem_primary_grp_code
  );
  const groupById = new Map(permissionGroups.map((g) => [g.grp_id, g]));
  const unitById = new Map(orgUnits.map((u) => [u.ou_id, u]));

  const capabilities = new Set<WorkspaceCapabilityKey>(
    primaryGroup?.grp_capabilities ?? []
  );

  const memberScopes = memberGroupScopes.filter(
    (scope) => scope.mgs_mem_id === activeMembership?.mem_id
  );

  const scopedOuPathSet = new Set<string>();
  for (const scope of memberScopes) {
    const scopeGroup = groupById.get(scope.mgs_grp_id);
    if (scopeGroup) {
      for (const cap of scopeGroup.grp_capabilities) {
        capabilities.add(cap);
      }
    }
    const unit = unitById.get(scope.mgs_ou_id);
    if (unit) {
      scopedOuPathSet.add(unit.ou_materialized_path);
    }
  }

  const primaryUnit = employee ? unitById.get(employee.emp_ou_id) : undefined;
  const rootUnit = orgUnits.find((u) => u.ou_is_root) ?? orgUnits[0];

  const isGlobalPreview =
    capabilities.has("org.units.manage") &&
    capabilities.has("governance.owners.manage") &&
    capabilities.has("roster.staff.manage");

  if (isGlobalPreview && rootUnit) {
    scopedOuPathSet.add(rootUnit.ou_materialized_path);
  } else if (scopedOuPathSet.size === 0 && primaryUnit) {
    scopedOuPathSet.add(primaryUnit.ou_materialized_path);
  }

  const scopedOuPaths = Array.from(scopedOuPathSet);
  const primaryOuId = primaryUnit?.ou_id ?? rootUnit?.ou_id ?? "ou-hq";
  const primaryOuPath =
    scopedOuPaths[0] ??
    primaryUnit?.ou_materialized_path ??
    rootUnit?.ou_materialized_path ??
    "/hq/";
  const primaryOuName =
    primaryUnit?.ou_name ?? rootUnit?.ou_name ?? "Headquarters";

  const empId = employee?.emp_id ?? "";
  const tree = empId
    ? resolveReportingTree(empId, employees)
    : {
        directReportEmpIds: [],
        indirectReportEmpIds: [],
        allReportEmpIds: [],
      };

  const homeRoute: "/dashboard" | "/team" | "/me" = isGlobalPreview
    ? "/dashboard"
    : capabilities.has("team.floor.view")
      ? "/team"
      : "/me";

  return {
    mem_id: activeMembership?.mem_id ?? actorMemId,
    emp_id: empId,
    emp_code: employee?.emp_code ?? "",
    emp_legal_full_name: employee?.emp_legal_full_name ?? "Workspace Member",
    grp_code: primaryGroup?.grp_code ?? activeMembership?.mem_primary_grp_code ?? "EMPLOYEE",
    grp_name: primaryGroup?.grp_name ?? "Workspace Member",
    grp_privilege_rank: primaryGroup?.grp_rank ?? 0,
    mem_aal2_verified: activeMembership?.mem_aal2_verified ?? false,
    capabilities,
    scopedOuPaths,
    primaryOuId,
    primaryOuPath,
    primaryOuName,
    reportsToEmpId: employee?.emp_reports_to_emp_id ?? null,
    isAttendanceTracked: employee?.is_attendance_tracked ?? false,
    isGlobalPreview,
    homeRoute,
    directReportEmpIds: tree.directReportEmpIds,
    indirectReportEmpIds: tree.indirectReportEmpIds,
    reportingTreeEmpIds: tree.allReportEmpIds,
  };
}

/**
 * Returns the switchable active members seeded from the live tenant roster
 * (`ORG_OWNER`, `PEOPLE_MANAGER`, and `EMPLOYEE`).
 */
export function getSwitchableWorkspaceMembers(params: {
  readonly memberships: readonly WorkspaceMembership[];
  readonly employees: readonly AuthzEmployeeNode[];
  readonly permissionGroups: readonly WorkspacePermissionGroup[];
}): readonly SwitchableWorkspaceMember[] {
  const { memberships, employees, permissionGroups } = params;
  const employeeById = new Map(employees.map((e) => [e.emp_id, e]));
  const groupByCode = new Map(permissionGroups.map((g) => [g.grp_code, g]));

  const results: SwitchableWorkspaceMember[] = [];

  for (const seed of SWITCHABLE_GROUP_SEEDS) {
    const matchedMembership =
      memberships.find(
        (m) =>
          m.mem_id === seed.preferredMemId &&
          m.mem_status === "ACTIVE" &&
          m.mem_primary_grp_code === seed.grpCode
      ) ??
      memberships.find(
        (m) =>
          m.mem_status === "ACTIVE" && m.mem_primary_grp_code === seed.grpCode
      );

    if (!matchedMembership) continue;
    const emp = employeeById.get(matchedMembership.mem_emp_id);
    const group = groupByCode.get(matchedMembership.mem_primary_grp_code);
    if (!emp || emp.emp_lifecycle_status !== "ACTIVE" || !group) continue;

    const isOwner =
      group.grp_capabilities.includes("org.units.manage") &&
      group.grp_capabilities.includes("governance.owners.manage");
    const hasTeamFloor = group.grp_capabilities.includes("team.floor.view");
    const homeRoute: "/dashboard" | "/team" | "/me" = isOwner
      ? "/dashboard"
      : hasTeamFloor
        ? "/team"
        : "/me";

    results.push({
      mem_id: matchedMembership.mem_id,
      emp_id: emp.emp_id,
      displayName: emp.emp_legal_full_name,
      grp_code: group.grp_code,
      grp_name: group.grp_name,
      grp_privilege_rank: group.grp_rank,
      homeRoute,
      switcherLabel: `${emp.emp_legal_full_name} · ${group.grp_code}`,
    });
  }

  return results;
}

/**
 * Derives authorized sidebar destinations strictly from capabilities:
 * - `ORG_OWNER`: Organization routes + Team Floor Preview + My Workspace (`/me`).
 * - `PEOPLE_MANAGER`: Team Floor (`/team`) + My Workspace (`/me`).
 * - `EMPLOYEE`: ONLY My Workspace (`/me`) — strictly omitting Overview, Org &
 *   Governance, Staff Roster, Operations & Presence, Team Floor, Setup Wizard,
 *   and any company-wide 201 Vault.
 */
export function getAuthorizedSidebarNav(
  actor: ActiveMemberContext
): readonly AuthorizedNavItem[] {
  if (actor.isGlobalPreview) {
    const items: AuthorizedNavItem[] = [
      {
        href: "/dashboard",
        label: "Overview",
        description: "KPIs & org summary",
        iconKey: "dashboard",
      },
      {
        href: "/governance",
        label: "Org & Governance",
        description: "Units, groups & owners",
        iconKey: "governance",
      },
      {
        href: "/roster",
        label: "Staff Roster",
        description: "Directory & reporting tree",
        iconKey: "roster",
      },
      {
        href: "/operations",
        label: "Operations & Presence",
        description: "Live breaks, shifts & DTR",
        iconKey: "operations",
      },
      {
        href: "/team",
        label: "Team Floor",
        description: "Global manager floor preview",
        iconKey: "team",
        badgeText: "Preview",
      },
    ];

    if (actor.capabilities.has("self.workspace.view")) {
      items.push({
        href: "/me",
        label: "My Workspace",
        description: "Personal shift, 201 & status",
        iconKey: "me",
        badgeText: "Self",
      });
    }

    items.push({
      href: "/setup",
      label: "Setup Wizard",
      description: "Profile & shift defaults",
      iconKey: "setup",
    });

    return items;
  }

  if (actor.capabilities.has("team.floor.view")) {
    const items: AuthorizedNavItem[] = [
      {
        href: "/team",
        label: "Team Floor",
        description: "Presence, shifts & probation",
        iconKey: "team",
      },
    ];

    if (actor.capabilities.has("self.workspace.view")) {
      items.push({
        href: "/me",
        label: "My Workspace",
        description: "Personal shift, 201 & status",
        iconKey: "me",
        badgeText: "Self",
      });
    }

    return items;
  }

  if (actor.capabilities.has("self.workspace.view")) {
    return [
      {
        href: "/me",
        label: "My Workspace",
        description: "My shift, 201 files & probation",
        iconKey: "me",
      },
    ];
  }

  return [];
}

function normalizeShellRoute(pathname: string): WorkspaceShellRoute | null {
  const clean = pathname.split("?")[0]?.replace(/\/+$/, "") || "/";
  if (clean === "/dashboard" || clean.startsWith("/dashboard/")) {
    return "/dashboard";
  }
  if (clean === "/governance" || clean.startsWith("/governance/")) {
    return "/governance";
  }
  if (clean === "/roster" || clean.startsWith("/roster/")) {
    return "/roster";
  }
  if (clean === "/operations" || clean.startsWith("/operations/")) {
    return "/operations";
  }
  if (clean === "/team" || clean.startsWith("/team/")) {
    return "/team";
  }
  if (clean === "/me" || clean.startsWith("/me/")) {
    return "/me";
  }
  if (clean === "/setup" || clean.startsWith("/setup/")) {
    return "/setup";
  }
  return null;
}

function resolveFallbackLabel(homeRoute: "/dashboard" | "/team" | "/me"): string {
  if (homeRoute === "/me") return "Open My Workspace";
  if (homeRoute === "/team") return "Open Team Floor";
  return "Open Overview";
}

/**
 * Evaluates the locked `(shell)` route matrix strictly from capability grants:
 * - `/me`: Allowed (Home) for `EMPLOYEE`; Allowed (Self-Service) for
 *   `ORG_OWNER` and `PEOPLE_MANAGER`.
 * - `/team`: Allowed (Home) for `PEOPLE_MANAGER`; Allowed (Global Preview) for
 *   `ORG_OWNER`; hard `403 Forbidden` for `EMPLOYEE`.
 * - `/dashboard`, `/governance`, `/roster`, `/operations`, `/setup`: Allowed
 *   for `ORG_OWNER`; hard `403 Forbidden` for `PEOPLE_MANAGER` and `EMPLOYEE`.
 */
export function evaluateRouteAccess(
  actor: ActiveMemberContext,
  pathname: string
): WorkspaceRouteGuardDecision {
  const route = normalizeShellRoute(pathname);
  if (!route) {
    return {
      allowed: true,
      httpStatus: 200,
      route: actor.homeRoute,
      mode: actor.isGlobalPreview ? "GLOBAL_PREVIEW" : "STANDARD",
      reason: "Non-restricted route.",
    };
  }

  const hasTeamFloor = actor.capabilities.has("team.floor.view");
  const scopeSummary = actor.isGlobalPreview
    ? `Tenant Global Scope (${actor.primaryOuPath})`
    : hasTeamFloor
      ? `Reporting Tree: ${actor.reportingTreeEmpIds.length} reports (${actor.directReportEmpIds.length} direct, ${actor.indirectReportEmpIds.length} indirect) · Unit Path ${actor.primaryOuPath}`
      : `SELF (+ Dept Presence) · Unit Path ${actor.primaryOuPath} (${actor.primaryOuName})`;

  const fallbackLabel = resolveFallbackLabel(actor.homeRoute);

  if (route === "/me") {
    if (actor.capabilities.has("self.workspace.view")) {
      const isHome = actor.homeRoute === "/me";
      return {
        allowed: true,
        httpStatus: 200,
        route: "/me",
        mode: isHome ? "STANDARD" : "SELF_SERVICE",
        reason: isHome
          ? `Security group ${actor.grp_code} authorized for Daily Self-Service Workspace (/me).`
          : `Security group ${actor.grp_code} authorized for personal self-service access on /me.`,
      };
    }

    return {
      allowed: false,
      httpStatus: 403,
      code: "403_ROUTE_FORBIDDEN",
      route,
      actorGroupCode: actor.grp_code,
      actorGroupName: actor.grp_name,
      actorPrivilegeRank: actor.grp_privilege_rank,
      scopeSummary,
      fallbackRoute: actor.homeRoute,
      fallbackLabel,
      message: `403 Forbidden: Security group ${actor.grp_code} lacks self.workspace.view capability for /me.`,
    };
  }

  if (route === "/team") {
    if (hasTeamFloor || actor.isGlobalPreview) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/team",
        mode: actor.isGlobalPreview ? "GLOBAL_PREVIEW" : "STANDARD",
        reason: actor.isGlobalPreview
          ? "ORG_OWNER authorized for Team Floor global preview."
          : "PEOPLE_MANAGER authorized for reporting-tree Team Floor.",
      };
    }

    return {
      allowed: false,
      httpStatus: 403,
      code: "403_ROUTE_FORBIDDEN",
      route,
      actorGroupCode: actor.grp_code,
      actorGroupName: actor.grp_name,
      actorPrivilegeRank: actor.grp_privilege_rank,
      scopeSummary,
      fallbackRoute: actor.homeRoute,
      fallbackLabel,
      message: `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) is restricted to SELF (+ Dept Presence) on /me and lacks team.floor.view capability for /team.`,
    };
  }

  // `/dashboard`, `/governance`, `/roster`, `/operations`, `/setup` require tenant governance/operations authority
  const routeAllowed =
    (route === "/dashboard" && actor.isGlobalPreview) ||
    (route === "/governance" &&
      actor.capabilities.has("org.units.manage") &&
      actor.capabilities.has("governance.groups.manage")) ||
    (route === "/roster" && actor.capabilities.has("roster.staff.manage")) ||
    (route === "/operations" && actor.isGlobalPreview) ||
    (route === "/setup" && actor.isGlobalPreview);

  if (routeAllowed) {
    return {
      allowed: true,
      httpStatus: 200,
      route,
      mode: "STANDARD",
      reason: `Security group ${actor.grp_code} authorized for ${route}.`,
    };
  }

  return {
    allowed: false,
    httpStatus: 403,
    code: "403_ROUTE_FORBIDDEN",
    route,
    actorGroupCode: actor.grp_code,
    actorGroupName: actor.grp_name,
    actorPrivilegeRank: actor.grp_privilege_rank,
    scopeSummary,
    fallbackRoute: actor.homeRoute,
    fallbackLabel,
    message:
      actor.homeRoute === "/me"
        ? `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) is restricted to SELF (+ Dept Presence) on /me and cannot access ${route}.`
        : `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) is restricted to reporting-tree operations on /team and cannot access ${route}.`,
  };
}

/**
 * Enforces Anti-Self-Approval (reusing `canResolveDtrException()` from
 * `operations-engine.ts`) AND recursive reporting-tree boundaries on DTR
 * exception approvals/rejections.
 */
export function evaluateTeamDtrResolution(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly targetMemId: string;
  readonly employees: readonly AuthzEmployeeNode[];
}): TeamDtrResolutionDecision {
  const { actor, targetEmpId, targetMemId, employees } = params;

  const selfGuard = canResolveDtrException({
    actorMemId: actor.mem_id,
    targetMemId,
  });
  if (!selfGuard.ok) {
    return {
      ok: false,
      httpStatus: selfGuard.httpStatus,
      code: selfGuard.code,
      message: selfGuard.message,
    };
  }

  if (!actor.capabilities.has("attendance.dtr.resolve_reports")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks attendance.dtr.resolve_reports capability.`,
    };
  }

  if (!actor.isGlobalPreview) {
    const inTree = isEmployeeInReportingTree(actor, targetEmpId, employees, {
      includeSelf: false,
      allowGlobalPreview: false,
    });
    if (!inTree) {
      return {
        ok: false,
        httpStatus: 403,
        code: "403_OUT_OF_REPORTING_TREE",
        message: `403 Forbidden: Employee ${targetEmpId} is outside ${actor.emp_legal_full_name}'s recursive reporting tree (emp_reports_to_emp_id). Same-OU non-subordinates remain isolated.`,
      };
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    message:
      "Authorized reviewer passed segregation-of-duties and reporting-tree scope verification.",
  };
}

function resolveBreakValidatorActorGroup(
  actor: ActiveMemberContext
): PermissionGroupCode {
  if (actor.capabilities.has("attendance.shortened_meal.authorize")) {
    return actor.isGlobalPreview ? "ORG_OWNER" : "PEOPLE_ADMIN";
  }
  if (actor.grp_code === "PEOPLE_MANAGER") {
    return "PEOPLE_MANAGER";
  }
  if (actor.grp_code === "PRE_BOARDING") {
    return "PRE_BOARDING";
  }
  return "EMPLOYEE";
}

/**
 * Evaluates a team member's shift & staggered Break 1 / Meal / Break 2 schedule
 * by enforcing:
 * 1. Recursive reporting-tree scope (`403_OUT_OF_REPORTING_TREE` on out-of-tree staff).
 * 2. Philippine Labor Code Art. 85 / Art. 86 / IRR Sec. 7 via
 *    `validateShiftBreakPolicy()` and `computeNsdOverlap()` from `break-validator.ts`
 *    (zero duplicated statutory math):
 *    - `403` if `PEOPLE_MANAGER` attempts a 20–59m shortened meal.
 *    - `422` if meal `<20m` or meal start offset `>300m`.
 *    - Unconditional `brk_is_paid = true` on 5–20m short breaks.
 * 3. US-4.1 staggered short-break bounds:
 *    - Break 1 inside `[shift_start + 60m, meal_start - break1_mins - 30m]`
 *    - Break 2 inside `[meal_end + 60m, shift_end - break2_mins - 30m]`
 */
export function evaluateTeamShiftSchedule(
  input: TeamShiftScheduleInput
): TeamShiftScheduleEvaluation {
  const shiftDurationMins = computeShiftDurationMins(
    input.shiftStartLocal,
    input.shiftEndLocal
  );
  const startMin = parseStartLocalToMinutes(input.shiftStartLocal);
  const actorGroup = resolveBreakValidatorActorGroup(input.actor);

  const mealValidation = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "MEAL",
    mealDurationMins: input.mealDurationMins,
    mealStartOffsetMins: input.mealStartOffsetMins,
    requestedIsPaid: input.mealRequestedIsPaid ?? false,
    actorGroup,
    sec7ExceptionReason: input.sec7ExceptionReason ?? "NONE",
  });

  const break1Validation = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "SHORT_BREAK",
    shortBreakDurationMins: input.break1DurationMins,
    requestedIsPaid: input.break1RequestedIsPaid ?? true,
    actorGroup,
  });

  const break2Validation = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "SHORT_BREAK",
    shortBreakDurationMins: input.break2DurationMins,
    requestedIsPaid: input.break2RequestedIsPaid ?? true,
    actorGroup,
  });

  const nsd = computeNsdOverlap(
    input.shiftStartLocal,
    shiftDurationMins,
    input.ianaTimezone,
    mealValidation.allowed && mealValidation.isPaid === false
      ? {
          offsetMins: input.mealStartOffsetMins,
          durationMins: input.mealDurationMins,
        }
      : undefined
  );

  const netCompensableMins =
    mealValidation.allowed && mealValidation.isPaid === false
      ? Math.max(0, shiftDurationMins - input.mealDurationMins)
      : shiftDurationMins;

  const mealEndOffsetMins = input.mealStartOffsetMins + input.mealDurationMins;
  const break1MinOffset = 60;
  const break1MaxOffset =
    input.mealStartOffsetMins - input.break1DurationMins - 30;
  const break2MinOffset = mealEndOffsetMins + 60;
  const break2MaxOffset = shiftDurationMins - input.break2DurationMins - 30;

  const formatWindow = (offsetMins: number, durationMins: number) =>
    `${formatMinutesToLocalTime(startMin + offsetMins)}–${formatMinutesToLocalTime(startMin + offsetMins + durationMins)}`;

  const bounds: StaggeredBreakBounds = {
    break1MinOffset,
    break1MaxOffset,
    break2MinOffset,
    break2MaxOffset,
    break1WindowLocal: formatWindow(
      input.break1StartOffsetMins,
      input.break1DurationMins
    ),
    mealWindowLocal: formatWindow(
      input.mealStartOffsetMins,
      input.mealDurationMins
    ),
    break2WindowLocal: formatWindow(
      input.break2StartOffsetMins,
      input.break2DurationMins
    ),
  };

  if (!input.actor.capabilities.has("attendance.shifts.schedule")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${input.actor.grp_code} lacks attendance.shifts.schedule capability.`,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  if (!input.actor.isGlobalPreview) {
    const inTree = isEmployeeInReportingTree(
      input.actor,
      input.targetEmpId,
      input.employees,
      { includeSelf: false, allowGlobalPreview: false }
    );
    if (!inTree) {
      return {
        ok: false,
        httpStatus: 403,
        code: "403_OUT_OF_REPORTING_TREE",
        message: `403 Forbidden: Cannot schedule shifts for ${input.targetEmpId} — employee is outside your recursive reporting tree (emp_reports_to_emp_id).`,
        shiftDurationMins,
        netCompensableMins,
        break1Validation,
        mealValidation,
        break2Validation,
        bounds,
        nsd,
      };
    }
  }

  if (!mealValidation.allowed) {
    return {
      ok: false,
      httpStatus: mealValidation.httpStatus,
      code: mealValidation.code,
      message: mealValidation.summary,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  if (!break1Validation.allowed) {
    return {
      ok: false,
      httpStatus: break1Validation.httpStatus,
      code: break1Validation.code,
      message: `Break 1 — ${break1Validation.summary}`,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  if (!break2Validation.allowed) {
    return {
      ok: false,
      httpStatus: break2Validation.httpStatus,
      code: break2Validation.code,
      message: `Break 2 — ${break2Validation.summary}`,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  if (
    break1MaxOffset < break1MinOffset ||
    input.break1StartOffsetMins < break1MinOffset ||
    input.break1StartOffsetMins > break1MaxOffset
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_BREAK1_WINDOW_OUT_OF_BOUNDS",
      message: `Blocked (422): Break 1 start (+${input.break1StartOffsetMins}m) must stay inside [+${break1MinOffset}m, +${break1MaxOffset}m] (at least 60m after shift start and 30m before meal start).`,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  if (
    break2MaxOffset < break2MinOffset ||
    input.break2StartOffsetMins < break2MinOffset ||
    input.break2StartOffsetMins > break2MaxOffset
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_BREAK2_WINDOW_OUT_OF_BOUNDS",
      message: `Blocked (422): Break 2 start (+${input.break2StartOffsetMins}m) must stay inside [+${break2MinOffset}m, +${break2MaxOffset}m] (at least 60m after meal end and 30m before shift end).`,
      shiftDurationMins,
      netCompensableMins,
      break1Validation,
      mealValidation,
      break2Validation,
      bounds,
      nsd,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    code: "SHIFT_SCHEDULE_VALID",
    message: `Schedule verified (${nsd.shiftWindowLocal}, Break 1 ${bounds.break1WindowLocal} paid, Meal ${bounds.mealWindowLocal}, Break 2 ${bounds.break2WindowLocal} paid, ${nsd.netPayableNsdMins}m payable NSD).`,
    shiftDurationMins,
    netCompensableMins,
    break1Validation,
    mealValidation,
    break2Validation,
    bounds,
    nsd,
  };
}

/**
 * Evaluates a direct fetch probe against `doc_is_health_spi = true`
 * (`HEALTH_PEME`) from the Team Floor operational boundary.
 * Always fails closed with `403 Forbidden` and zero medical metadata leaks
 * under RA 10173 Sec. 26(b) and NPC AO 2019-010.
 */
export function evaluatePemeAccessGuard(
  actor: ActiveMemberContext,
  targetEmpId: string
): PemeAccessGuardResult {
  const effectiveGroup = actor.isGlobalPreview
    ? "PEOPLE_MANAGER (Team Floor Boundary)"
    : actor.grp_code;
  const effectiveRank = actor.isGlobalPreview ? 50 : actor.grp_privilege_rank;

  return {
    allowed: false,
    httpStatus: 403,
    errorCode: "403_HEALTH_SPI_ISOLATED",
    doc_is_health_spi: true,
    doc_type: "HEALTH_PEME",
    actorGroup: effectiveGroup,
    actorPrivilegeRank: effectiveRank,
    targetEmpId,
    requiredCapability: "vault.health_peme.read + AAL2_MFA",
    statutoryBasis: "RA 10173 Sec. 26(b) / NPC AO 2019-010",
    clinicalPayload: null,
    govIdMetadata: null,
    filenameRedacted: true,
    recordIdRedacted: true,
    message:
      "403 Forbidden: Direct HEALTH_PEME (doc_is_health_spi = true) fetch blocked under RA 10173 Sec. 26(b) / NPC AO 2019-010. Zero medical metadata or government IDs disclosed.",
  };
}

/**
 * Enforces Supervisor vs. HR authorization for probation recommendations
 * (`evl_manager_recommendation` + `evl_supervisor_notes`).
 */
export function evaluateProbationRecommendationAuth(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly employees: readonly AuthzEmployeeNode[];
}): ProbationGuardResult {
  const { actor, targetEmpId, employees } = params;

  if (actor.emp_id === targetEmpId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_APPROVAL_BLOCKED",
      message:
        "403 Forbidden: Anti-Self-Approval blocks submitting a probation recommendation for your own record.",
    };
  }

  if (!actor.capabilities.has("probation.recommendation.submit")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks probation.recommendation.submit capability.`,
    };
  }

  if (!actor.isGlobalPreview) {
    const inTree = isEmployeeInReportingTree(actor, targetEmpId, employees, {
      includeSelf: false,
      allowGlobalPreview: false,
    });
    if (!inTree) {
      return {
        ok: false,
        httpStatus: 403,
        code: "403_OUT_OF_REPORTING_TREE",
        message: `403 Forbidden: Probationer ${targetEmpId} is outside your recursive reporting tree (emp_reports_to_emp_id).`,
      };
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "Supervisor recommendation authority verified.",
  };
}

/**
 * Enforces hard `403` split blocking non-HR/Owner roles from setting
 * `evl_final_outcome`.
 */
export function evaluateProbationFinalOutcomeAuth(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
}): ProbationGuardResult {
  const { actor, targetEmpId } = params;

  if (actor.emp_id === targetEmpId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_APPROVAL_BLOCKED",
      message:
        "403 Forbidden: Anti-Self-Approval blocks finalizing a statutory probation outcome for your own record.",
    };
  }

  if (!actor.capabilities.has("probation.outcome.finalize")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_FINAL_OUTCOME_HR_ONLY",
      message: `403 Forbidden: Security group ${actor.grp_code} cannot issue final statutory probation outcomes (evl_final_outcome). Only PEOPLE_ADMIN or ORG_OWNER may finalize regularization or non-regularization notices under Labor Code Art. 296.`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "HR/Owner final statutory probation outcome authority verified.",
  };
}

/**
 * Deterministic Labor Code Art. 296 Day-1 criteria immutability guard.
 */
export function evaluateProbationDay1MutationGuard(
  pplId: string
): Extract<ProbationGuardResult, { readonly ok: false }> {
  return {
    ok: false,
    httpStatus: 409,
    code: "409_DAY1_STANDARDS_IMMUTABLE",
    message: `409 Conflict (DAY1_STANDARDS_IMMUTABLE): Probation plan ${pplId} has sealed Day-1 regularization criteria (ppl_locked_criteria_json + ppl_locked_criteria_sha256). Post-signing edits are prohibited under Labor Code Art. 296.`,
  };
}
