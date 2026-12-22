/**
 * Pure deterministic Decoupled Authorization, OU Scope & Team Floor Policy Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Strictly separates identity from authorization: derives navigation,
 *   OU materialized-path scoping, reporting-tree membership (recursive
 *   `emp_reports_to_emp_id`), and `403` guards strictly from `permission_groups`
 *   (`grp_code`, `grp_rank`), `membership_group_scopes` (`mgs_scope_type`,
 *   `ou_materialized_path`, `mgs_include_children`), AAL2 MFA status, and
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
  MemberGroupScopeType,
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
  | "/vault"
  | "/onboarding"
  | "/probation"
  | "/compliance"
  | "/governance"
  | "/roster"
  | "/operations"
  | "/leave"
  | "/payroll"
  | "/performance"
  | "/offboarding"
  | "/team"
  | "/me"
  | "/setup";

export type WorkspaceHomeRoute =
  | "/dashboard"
  | "/vault"
  | "/team"
  | "/me"
  | "/preboarding";

export type WorkspaceNavIconKey =
  | "dashboard"
  | "vault"
  | "onboarding"
  | "probation"
  | "compliance"
  | "governance"
  | "roster"
  | "operations"
  | "leave"
  | "payroll"
  | "performance"
  | "offboarding"
  | "team"
  | "me"
  | "setup";

export type TeamScopeMode =
  | "GLOBAL_PREVIEW"
  | "ASSIGNED_OU_PREVIEW"
  | "REPORTING_TREE"
  | "NONE";

export interface AuthorizedNavItem {
  readonly href: WorkspaceShellRoute;
  readonly label: string;
  readonly description: string;
  readonly iconKey: WorkspaceNavIconKey;
  readonly badgeText?: string;
}

export interface AuthorizedOuScope {
  readonly mgs_id: string;
  readonly mgs_scope_type: MemberGroupScopeType;
  readonly ou_id: string;
  readonly ou_name: string;
  readonly ou_materialized_path: string;
  readonly mgs_include_children: boolean;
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
  readonly mem_is_dpo: boolean;
  readonly mgs_scope_type: "ALL" | "ASSIGNED" | "SELF";
  readonly authorizedScopes: readonly AuthorizedOuScope[];
  readonly capabilities: ReadonlySet<WorkspaceCapabilityKey>;
  readonly scopedOuPaths: readonly string[];
  readonly primaryOuId: string;
  readonly primaryOuPath: string;
  readonly primaryOuName: string;
  readonly reportsToEmpId: string | null;
  readonly isAttendanceTracked: boolean;
  /** True only for `ORG_OWNER` holding `governance.owners.manage`. */
  readonly isOwner: boolean;
  /** True when the actor holds tenant-wide (`ALL`) OU visibility (`ORG_OWNER` or Global `PEOPLE_ADMIN`). */
  readonly isGlobalScope: boolean;
  /** True for tenant-wide Global Preview on `/team` (`ORG_OWNER` or Global `PEOPLE_ADMIN`). */
  readonly isGlobalPreview: boolean;
  /** True for OU-scoped HRBP (`PEOPLE_ADMIN_SCOPED`) bound to assigned OUs. */
  readonly isOuScopedHr: boolean;
  readonly teamScopeMode: TeamScopeMode;
  readonly homeRoute: WorkspaceHomeRoute;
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
  readonly homeRoute: WorkspaceHomeRoute;
  readonly scopeTag: string;
  readonly switcherLabel: string;
}

export type WorkspaceRouteGuardDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly route: WorkspaceShellRoute | WorkspaceHomeRoute;
      readonly mode:
        | "STANDARD"
        | "GLOBAL_PREVIEW"
        | "ASSIGNED_OU_PREVIEW"
        | "SELF_SERVICE";
      readonly reason: string;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403;
      readonly code:
        | "403_ROUTE_FORBIDDEN"
        | "403_PRE_BOARDING_SANDBOX_ISOLATED"
        | "403_PLATFORM_SUPERADMIN_REQUIRED";
      readonly route: WorkspaceShellRoute | "/superadmin";
      readonly actorGroupCode: string;
      readonly actorGroupName: string;
      readonly actorPrivilegeRank: number;
      readonly scopeSummary: string;
      readonly fallbackRoute: WorkspaceHomeRoute;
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
        | "403_OUT_OF_OU_SCOPE"
        | "403_OUT_OF_REPORTING_TREE"
        | "422_INVALID_MEMBER_ID";
      readonly message: string;
    };

export interface TeamShiftScheduleInput {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly employees: readonly AuthzEmployeeNode[];
  readonly orgUnits?: readonly SetupOrgUnit[];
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
        | "403_OUT_OF_OU_SCOPE"
        | "403_OUT_OF_REPORTING_TREE"
        | "403_SELF_APPROVAL_BLOCKED"
        | "403_FINAL_OUTCOME_HR_ONLY"
        | "409_DAY1_STANDARDS_IMMUTABLE";
      readonly message: string;
    };

/**
 * Ordered 5-persona allowlist for the in-memory Active Member Switcher:
 * 1. `ORG_OWNER` (`mem-001`)
 * 2. Global `PEOPLE_ADMIN` (`mem-002` — All OUs, DPO, AAL2)
 * 3. Scoped `PEOPLE_ADMIN` (`mem-003` — Operations OU, AAL2, Rank 70)
 * 4. `PEOPLE_MANAGER` (`mem-004`)
 * 5. `EMPLOYEE` (`mem-007`)
 */
const SWITCHABLE_GROUP_SEEDS: readonly {
  readonly grpCode: string;
  readonly preferredMemId: string;
  readonly scopeTag: string;
  readonly displayGroupLabel: string;
}[] = [
  {
    grpCode: "ORG_OWNER",
    preferredMemId: "mem-001",
    scopeTag: "Global",
    displayGroupLabel: "ORG_OWNER",
  },
  {
    grpCode: "PEOPLE_ADMIN",
    preferredMemId: "mem-002",
    scopeTag: "Global · DPO",
    displayGroupLabel: "PEOPLE_ADMIN (Global)",
  },
  {
    grpCode: "PEOPLE_ADMIN_SCOPED",
    preferredMemId: "mem-003",
    scopeTag: "Operations OU",
    displayGroupLabel: "PEOPLE_ADMIN (Scoped · Ops)",
  },
  {
    grpCode: "PEOPLE_MANAGER",
    preferredMemId: "mem-004",
    scopeTag: "Reporting Tree",
    displayGroupLabel: "PEOPLE_MANAGER",
  },
  {
    grpCode: "EMPLOYEE",
    preferredMemId: "mem-007",
    scopeTag: "Self-Service",
    displayGroupLabel: "EMPLOYEE",
  },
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
 * Checks whether `targetOuId` falls inside the actor's authorized OU scope
 * derived strictly from `membership_group_scopes` (`mgs_scope_type`,
 * `ou_materialized_path`, `mgs_include_children`).
 */
export function isOuWithinActorScope(
  actor: Pick<
    ActiveMemberContext,
    "isGlobalScope" | "mgs_scope_type" | "authorizedScopes" | "primaryOuId"
  >,
  targetOuId: string,
  orgUnits: readonly SetupOrgUnit[]
): boolean {
  if (actor.isGlobalScope || actor.mgs_scope_type === "ALL") {
    return true;
  }

  const targetUnit = orgUnits.find((unit) => unit.ou_id === targetOuId);
  if (!targetUnit) {
    return false;
  }

  if (actor.authorizedScopes.length === 0) {
    return actor.primaryOuId === targetOuId;
  }

  return actor.authorizedScopes.some((scope) => {
    if (scope.mgs_scope_type === "ALL" || scope.ou_materialized_path === "/") {
      return true;
    }
    if (scope.ou_id === targetUnit.ou_id) {
      return true;
    }
    if (scope.mgs_include_children) {
      return targetUnit.ou_materialized_path.startsWith(
        scope.ou_materialized_path
      );
    }
    return false;
  });
}

/**
 * Filters `orgUnits` strictly to units covered by the actor's authorized scope.
 */
export function getAuthorizedOrgUnits(
  actor: Pick<
    ActiveMemberContext,
    "isGlobalScope" | "mgs_scope_type" | "authorizedScopes" | "primaryOuId"
  >,
  orgUnits: readonly SetupOrgUnit[]
): readonly SetupOrgUnit[] {
  if (actor.isGlobalScope || actor.mgs_scope_type === "ALL") {
    return orgUnits;
  }
  return orgUnits.filter((unit) =>
    isOuWithinActorScope(actor, unit.ou_id, orgUnits)
  );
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
 * Evaluates Team Floor visibility across all 4 authorized modes:
 * - `ORG_OWNER` & Global `PEOPLE_ADMIN`: Global Preview (all active staff)
 * - Scoped `PEOPLE_ADMIN`: Assigned OU Preview (`isOuWithinActorScope`)
 * - `PEOPLE_MANAGER`: Strictly recursive `emp_reports_to_emp_id` reporting tree
 */
export function isEmployeeInActorTeamScope(
  actor: ActiveMemberContext,
  targetEmpId: string,
  employees: readonly AuthzEmployeeNode[],
  orgUnits: readonly SetupOrgUnit[],
  options?: { readonly includeSelf?: boolean }
): boolean {
  const target = employees.find(
    (emp) => emp.emp_id === targetEmpId && emp.emp_lifecycle_status === "ACTIVE"
  );
  if (!target) return false;

  if (actor.teamScopeMode === "GLOBAL_PREVIEW") {
    return true;
  }

  if (actor.teamScopeMode === "ASSIGNED_OU_PREVIEW") {
    if (!options?.includeSelf && target.emp_id === actor.emp_id) {
      return isOuWithinActorScope(actor, target.emp_ou_id, orgUnits);
    }
    return isOuWithinActorScope(actor, target.emp_ou_id, orgUnits);
  }

  if (actor.teamScopeMode === "REPORTING_TREE") {
    return isEmployeeInReportingTree(actor, targetEmpId, employees, {
      includeSelf: options?.includeSelf ?? false,
      allowGlobalPreview: false,
    });
  }

  return false;
}

/**
 * Resolves the active member's decoupled authorization context strictly from
 * `permission_groups`, `membership_group_scopes`, `org_units`, AAL2 state, and
 * recursive `emp_reports_to_emp_id` (zero reliance on `emp_job_title`).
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

  const authorizedScopes: AuthorizedOuScope[] = [];
  const scopedOuPathSet = new Set<string>();
  let hasAllScopeGrant = false;

  for (const scope of memberScopes) {
    const scopeGroup = groupById.get(scope.mgs_grp_id);
    if (scopeGroup) {
      for (const cap of scopeGroup.grp_capabilities) {
        capabilities.add(cap);
      }
    }
    const unit = unitById.get(scope.mgs_ou_id);
    if (scope.mgs_scope_type === "ALL") {
      hasAllScopeGrant = true;
      scopedOuPathSet.add("/");
      authorizedScopes.push({
        mgs_id: scope.mgs_id,
        mgs_scope_type: "ALL",
        ou_id: unit?.ou_id ?? scope.mgs_ou_id,
        ou_name: unit?.ou_name ?? "All Organization Units",
        ou_materialized_path: "/",
        mgs_include_children: true,
      });
    } else if (unit) {
      scopedOuPathSet.add(unit.ou_materialized_path);
      authorizedScopes.push({
        mgs_id: scope.mgs_id,
        mgs_scope_type: "ASSIGNED",
        ou_id: unit.ou_id,
        ou_name: unit.ou_name,
        ou_materialized_path: unit.ou_materialized_path,
        mgs_include_children: scope.mgs_include_children,
      });
    }
  }

  const primaryUnit = employee ? unitById.get(employee.emp_ou_id) : undefined;
  const rootUnit = orgUnits.find((u) => u.ou_is_root) ?? orgUnits[0];

  const resolvedGrpCode =
    primaryGroup?.grp_code ??
    activeMembership?.mem_primary_grp_code ??
    "EMPLOYEE";
  const isPreBoarding = resolvedGrpCode === "PRE_BOARDING";

  const isOwner = !isPreBoarding && capabilities.has("governance.owners.manage");
  const isVaultAuthorized =
    !isPreBoarding && capabilities.has("vault.documents.verify");
  const isGlobalScope =
    !isPreBoarding &&
    (isOwner ||
      hasAllScopeGrant ||
      (isVaultAuthorized && capabilities.has("dashboard.overview.view")));
  const isOuScopedHr = !isPreBoarding && isVaultAuthorized && !isGlobalScope;
  const isGlobalPreview = isGlobalScope;

  const mgsScopeType: "ALL" | "ASSIGNED" | "SELF" = isPreBoarding
    ? "SELF"
    : isGlobalScope
      ? "ALL"
      : authorizedScopes.length > 0
        ? "ASSIGNED"
        : "SELF";

  if (isGlobalScope) {
    scopedOuPathSet.add("/");
  } else if (scopedOuPathSet.size === 0 && primaryUnit) {
    scopedOuPathSet.add(primaryUnit.ou_materialized_path);
  }

  const scopedOuPaths = Array.from(scopedOuPathSet);
  const primaryAssignedScope = authorizedScopes[0];
  const primaryOuId = isGlobalScope
    ? rootUnit?.ou_id ?? "ou-hq"
    : primaryAssignedScope?.ou_id ??
      primaryUnit?.ou_id ??
      rootUnit?.ou_id ??
      "ou-hq";
  const primaryOuPath = isGlobalScope
    ? "/"
    : primaryAssignedScope?.ou_materialized_path ??
      primaryUnit?.ou_materialized_path ??
      rootUnit?.ou_materialized_path ??
      "/hq/";
  const primaryOuName = isGlobalScope
    ? "All Organization Units"
    : primaryAssignedScope?.ou_name ??
      primaryUnit?.ou_name ??
      rootUnit?.ou_name ??
      "Headquarters";

  const empId = employee?.emp_id ?? "";
  const tree = empId
    ? resolveReportingTree(empId, employees)
    : {
        directReportEmpIds: [],
        indirectReportEmpIds: [],
        allReportEmpIds: [],
      };

  const teamScopeMode: TeamScopeMode = isPreBoarding
    ? "NONE"
    : isGlobalScope
      ? "GLOBAL_PREVIEW"
      : isOuScopedHr
        ? "ASSIGNED_OU_PREVIEW"
        : capabilities.has("team.floor.view")
          ? "REPORTING_TREE"
          : "NONE";

  const homeRoute: WorkspaceHomeRoute = isPreBoarding
    ? "/preboarding"
    : isOwner
      ? "/dashboard"
      : isVaultAuthorized
        ? "/vault"
        : capabilities.has("team.floor.view")
          ? "/team"
          : "/me";

  return {
    mem_id: activeMembership?.mem_id ?? actorMemId,
    emp_id: empId,
    emp_code: employee?.emp_code ?? "",
    emp_legal_full_name: employee?.emp_legal_full_name ?? "Workspace Member",
    grp_code:
      primaryGroup?.grp_code ??
      activeMembership?.mem_primary_grp_code ??
      "EMPLOYEE",
    grp_name: primaryGroup?.grp_name ?? "Workspace Member",
    grp_privilege_rank: primaryGroup?.grp_rank ?? 0,
    mem_aal2_verified: activeMembership?.mem_aal2_verified ?? false,
    mem_is_dpo: activeMembership?.mem_is_dpo === true,
    mgs_scope_type: mgsScopeType,
    authorizedScopes,
    capabilities,
    scopedOuPaths,
    primaryOuId,
    primaryOuPath,
    primaryOuName,
    reportsToEmpId: employee?.emp_reports_to_emp_id ?? null,
    isAttendanceTracked: employee?.is_attendance_tracked ?? false,
    isOwner,
    isGlobalScope,
    isGlobalPreview,
    isOuScopedHr,
    teamScopeMode,
    homeRoute,
    directReportEmpIds: tree.directReportEmpIds,
    indirectReportEmpIds: tree.indirectReportEmpIds,
    reportingTreeEmpIds: tree.allReportEmpIds,
  };
}

/**
 * Returns the 5 switchable active members seeded from the live tenant roster:
 * `ORG_OWNER`, Global `PEOPLE_ADMIN`, Scoped `PEOPLE_ADMIN`, `PEOPLE_MANAGER`,
 * and `EMPLOYEE`.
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

    const isOwner = group.grp_capabilities.includes("governance.owners.manage");
    const isVaultAuthorized = group.grp_capabilities.includes(
      "vault.documents.verify"
    );
    const hasTeamFloor = group.grp_capabilities.includes("team.floor.view");
    const homeRoute: WorkspaceHomeRoute = isOwner
      ? "/dashboard"
      : isVaultAuthorized
        ? "/vault"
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
      scopeTag: seed.scopeTag,
      switcherLabel: `${emp.emp_legal_full_name} · ${seed.displayGroupLabel}`,
    });
  }

  return results;
}

/**
 * Derives authorized sidebar destinations strictly from capabilities and
 * OU scope grants (never `emp_job_title`, never hardcoded plan names):
 * - `ORG_OWNER`: Overview, 201 Vault, Onboarding Desk, Org & Governance, Staff
 *   Roster, Operations & Presence, Team Floor (Preview), My Workspace, Setup Wizard.
 * - Global `PEOPLE_ADMIN`: 201 Vault (Home), Onboarding Desk, Overview, Org &
 *   Governance (HR Scope), Staff Roster, Operations & Presence, Team Floor
 *   (Preview), My Workspace.
 * - Scoped `PEOPLE_ADMIN`: 201 Vault (Home · OU), Onboarding Desk (OU), Staff
 *   Roster (OU), Operations & Presence (OU), Team Floor (OU Preview), My Workspace.
 *   Strictly omits Overview, Org & Governance, and Setup Wizard.
 * - `PEOPLE_MANAGER`: Team Floor (Home), My Workspace.
 * - `EMPLOYEE`: ONLY My Workspace (`/me`).
 */
export function getAuthorizedSidebarNav(
  actor: ActiveMemberContext
): readonly AuthorizedNavItem[] {
  if (actor.grp_code === "PRE_BOARDING") {
    return [];
  }

  const items: AuthorizedNavItem[] = [];

  if (actor.isOwner) {
    items.push({
      href: "/dashboard",
      label: "Overview",
      description: "KPIs & org summary",
      iconKey: "dashboard",
    });
  }

  if (actor.capabilities.has("vault.documents.verify")) {
    items.push({
      href: "/vault",
      label: "HR 201 Vault",
      description: actor.isGlobalScope
        ? "PEME, retention & ENF (All OUs)"
        : "OU-scoped 201, PEME & disposal",
      iconKey: "vault",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (actor.capabilities.has("onboarding.desk.manage")) {
    items.push({
      href: "/onboarding",
      label: "Onboarding Desk",
      description: actor.isGlobalScope
        ? "Pre-boarding, IT & promotion"
        : "OU pre-boarding & promotion",
      iconKey: "onboarding",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (actor.capabilities.has("probation.oversight.view")) {
    items.push({
      href: "/probation",
      label: "Probation Oversight",
      description: actor.isGlobalScope
        ? "180d triage, templates & outcomes"
        : "OU probation triage & outcomes",
      iconKey: "probation",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (
    actor.capabilities.has("compliance.audit.view") &&
    (actor.isOwner || actor.mem_is_dpo)
  ) {
    items.push({
      href: "/compliance",
      label: "Compliance & Audit",
      description: "Audit trail, incidents & ASIR",
      iconKey: "compliance",
      badgeText: !actor.isOwner && actor.mem_is_dpo ? "DPO" : undefined,
    });
  }

  if (!actor.isOwner && actor.capabilities.has("dashboard.overview.view")) {
    items.push({
      href: "/dashboard",
      label: "Overview",
      description: "Tenant KPIs & seat summary",
      iconKey: "dashboard",
    });
  }

  if (
    actor.capabilities.has("org.units.manage") &&
    actor.capabilities.has("governance.groups.manage")
  ) {
    items.push({
      href: "/governance",
      label: "Org & Governance",
      description: actor.isOwner
        ? "Units, groups & owners"
        : "OU CRUD & HRBP delegation",
      iconKey: "governance",
      badgeText: actor.isOwner ? undefined : "HR Scope",
    });
  }

  if (actor.capabilities.has("roster.staff.manage")) {
    items.push({
      href: "/roster",
      label: "Staff Roster",
      description: actor.isGlobalScope
        ? "Directory & reporting tree"
        : "Assigned OU directory",
      iconKey: "roster",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (actor.capabilities.has("operations.floor.view")) {
    items.push({
      href: "/operations",
      label: "Operations & Presence",
      description: actor.isGlobalScope
        ? "Live breaks, shifts & DTR"
        : "OU presence, DTR & Sec. 7",
      iconKey: "operations",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (
    actor.capabilities.has("leave.balances.adjust") ||
    actor.capabilities.has("vault.documents.verify")
  ) {
    items.push({
      href: "/leave",
      label: "Leave & Time Off",
      description: actor.isGlobalScope
        ? "Approvals, accruals & PH SIL"
        : "OU leave approvals & balances",
      iconKey: "leave",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (
    actor.capabilities.has("payroll.compensation.manage") ||
    actor.capabilities.has("vault.documents.verify")
  ) {
    items.push({
      href: "/payroll",
      label: "Payroll",
      description: actor.isGlobalScope
        ? "Runs, statutory tax & R2 payslips"
        : "OU compensation & register",
      iconKey: "payroll",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (
    actor.capabilities.has("performance.calibrate.manage") ||
    actor.capabilities.has("vault.documents.verify")
  ) {
    items.push({
      href: "/performance",
      label: "Performance",
      description: actor.isGlobalScope
        ? "OKR cycles, calibration & exports"
        : "OU OKRs & calibration lock",
      iconKey: "performance",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (
    actor.capabilities.has("offboarding.revoke.execute") ||
    actor.capabilities.has("vault.documents.verify")
  ) {
    items.push({
      href: "/offboarding",
      label: "Offboarding & Assets",
      description: actor.isGlobalScope
        ? "Exit clearance, custody & COE"
        : "OU exit clearance & custody",
      iconKey: "offboarding",
      badgeText: actor.isOuScopedHr ? "OU" : undefined,
    });
  }

  if (actor.capabilities.has("team.floor.view")) {
    items.push({
      href: "/team",
      label: "Team Floor",
      description:
        actor.teamScopeMode === "GLOBAL_PREVIEW"
          ? "Global manager floor preview"
          : actor.teamScopeMode === "ASSIGNED_OU_PREVIEW"
            ? "Assigned OU floor preview"
            : "Presence, shifts & probation",
      iconKey: "team",
      badgeText:
        actor.teamScopeMode === "GLOBAL_PREVIEW"
          ? "Preview"
          : actor.teamScopeMode === "ASSIGNED_OU_PREVIEW"
            ? "OU Preview"
            : undefined,
    });
  }

  if (actor.capabilities.has("self.workspace.view")) {
    items.push({
      href: "/me",
      label: "My Workspace",
      description:
        actor.homeRoute === "/me"
          ? "My shift, 201 files & probation"
          : "Personal shift, 201 & status",
      iconKey: "me",
      badgeText: actor.homeRoute === "/me" ? undefined : "Self",
    });
  }

  if (actor.isOwner) {
    items.push({
      href: "/setup",
      label: "Setup Wizard",
      description: "Profile & shift defaults",
      iconKey: "setup",
    });
  }

  return items;
}

export function isSuperadminRoutePath(pathname: string): boolean {
  const withoutQueryOrHash = (pathname.split(/[?#]/)[0] ?? "")
    .trim()
    .replace(/\\/g, "/")
    .toLowerCase();
  const normalized = withoutQueryOrHash.replace(/\/+$/, "") || "/";
  return (
    normalized === "/superadmin" ||
    normalized.startsWith("/superadmin/") ||
    normalized.startsWith("/superadmin%2f")
  );
}

function normalizeShellRoute(pathname: string): WorkspaceShellRoute | null {
  const clean = pathname.split("?")[0]?.replace(/\/+$/, "") || "/";
  if (clean === "/dashboard" || clean.startsWith("/dashboard/")) {
    return "/dashboard";
  }
  if (clean === "/vault" || clean.startsWith("/vault/")) {
    return "/vault";
  }
  if (clean === "/onboarding" || clean.startsWith("/onboarding/")) {
    return "/onboarding";
  }
  if (clean === "/probation" || clean.startsWith("/probation/")) {
    return "/probation";
  }
  if (clean === "/compliance" || clean.startsWith("/compliance/")) {
    return "/compliance";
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
  if (clean === "/leave" || clean.startsWith("/leave/")) {
    return "/leave";
  }
  if (clean === "/payroll" || clean.startsWith("/payroll/")) {
    return "/payroll";
  }
  if (clean === "/performance" || clean.startsWith("/performance/")) {
    return "/performance";
  }
  if (clean === "/offboarding" || clean.startsWith("/offboarding/")) {
    return "/offboarding";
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

export function resolveFallbackLabel(homeRoute: WorkspaceHomeRoute): string {
  if (homeRoute === "/preboarding") return "Open Pre-Boarding Portal";
  if (homeRoute === "/vault") return "Open 201 Vault";
  if (homeRoute === "/me") return "Open My Workspace";
  if (homeRoute === "/team") return "Open Team Floor";
  return "Open Overview";
}

function buildActorScopeSummary(actor: ActiveMemberContext): string {
  if (actor.grp_code === "PRE_BOARDING") {
    return "PRE_BOARDING Sandbox (/preboarding only · Zero Internal Workspace Access)";
  }
  if (actor.isOwner) {
    return "Tenant Global Owner Scope (/) · Full Continuity & Governance";
  }
  if (actor.isGlobalScope) {
    return `Global HR Scope (mgs_scope_type = ALL · /)${actor.mem_is_dpo ? " · DPO" : ""} · AAL2 Active`;
  }
  if (actor.isOuScopedHr) {
    return `Assigned OU Scope (${actor.primaryOuPath} + child units) · Rank ${actor.grp_privilege_rank}`;
  }
  if (actor.capabilities.has("team.floor.view")) {
    return `Reporting Tree: ${actor.reportingTreeEmpIds.length} reports (${actor.directReportEmpIds.length} direct, ${actor.indirectReportEmpIds.length} indirect) · Unit Path ${actor.primaryOuPath}`;
  }
  return `SELF (+ Dept Presence) · Unit Path ${actor.primaryOuPath} (${actor.primaryOuName})`;
}

/**
 * Evaluates the locked `(shell)` route matrix strictly from capability grants
 * and OU scope types across all 5 personas.
 */
export function evaluateRouteAccess(
  actor: ActiveMemberContext,
  pathname: string
): WorkspaceRouteGuardDecision {
  if (isSuperadminRoutePath(pathname)) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_PLATFORM_SUPERADMIN_REQUIRED",
      route: "/superadmin",
      actorGroupCode: actor.grp_code,
      actorGroupName: actor.grp_name,
      actorPrivilegeRank: actor.grp_privilege_rank,
      scopeSummary: buildActorScopeSummary(actor),
      fallbackRoute: actor.homeRoute,
      fallbackLabel: resolveFallbackLabel(actor.homeRoute),
      message: `403 Forbidden (403_PLATFORM_SUPERADMIN_REQUIRED): Tenant security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) cannot access the isolated Platform Superadmin Control Plane (/superadmin).`,
    };
  }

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

  if (actor.grp_code === "PRE_BOARDING") {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_PRE_BOARDING_SANDBOX_ISOLATED",
      route,
      actorGroupCode: actor.grp_code,
      actorGroupName: actor.grp_name,
      actorPrivilegeRank: actor.grp_privilege_rank,
      scopeSummary:
        "PRE_BOARDING Sandbox (/preboarding only · Zero Internal Workspace Access)",
      fallbackRoute: "/preboarding",
      fallbackLabel: "Open Pre-Boarding Portal",
      message: `403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidate accounts are isolated strictly to /preboarding and cannot access internal workspace route ${route}.`,
    };
  }

  const scopeSummary = buildActorScopeSummary(actor);
  const fallbackLabel = resolveFallbackLabel(actor.homeRoute);

  const deny = (message: string): WorkspaceRouteGuardDecision => ({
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
    message,
  });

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
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} lacks self.workspace.view capability for /me.`
    );
  }

  if (route === "/vault") {
    if (actor.capabilities.has("vault.documents.verify")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/vault",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide HR 201 Vault (/vault).`
          : `${actor.grp_code} authorized for OU-scoped HR 201 Vault (${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks vault.documents.verify capability for /vault.`
    );
  }

  if (route === "/onboarding") {
    if (actor.capabilities.has("onboarding.desk.manage")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/onboarding",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide HR Onboarding Oversight Desk (/onboarding).`
          : `${actor.grp_code} authorized for OU-scoped HR Onboarding Oversight Desk (${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks onboarding.desk.manage capability for /onboarding.`
    );
  }

  if (route === "/probation") {
    if (actor.capabilities.has("probation.oversight.view")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/probation",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide HR Probation Oversight (/probation).`
          : `${actor.grp_code} authorized for OU-scoped HR Probation Oversight (${actor.primaryOuPath}; global cadence templates read-only).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks probation.oversight.view capability for /probation.`
    );
  }

  if (route === "/compliance") {
    if (
      actor.capabilities.has("compliance.audit.view") &&
      (actor.isOwner || actor.mem_is_dpo)
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/compliance",
        mode: "STANDARD",
        reason: actor.isOwner
          ? "ORG_OWNER authorized for Compliance, Audit Trail, Incident Register, ASIR export, and AI governance."
          : "Global PEOPLE_ADMIN (DPO) authorized for Compliance, Audit Trail, Incident Register, and ASIR export (owner-only AI toggle remains guarded 403).",
      };
    }
    return deny(
      actor.isOuScopedHr
        ? `403 Forbidden: Scoped HRBP (${actor.grp_code}, rank ${actor.grp_privilege_rank}, non-DPO) cannot access tenant-wide Compliance & Audit Register (/compliance).`
        : `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks compliance.audit.view / DPO or Owner authorization for /compliance.`
    );
  }

  if (route === "/team") {
    if (actor.capabilities.has("team.floor.view")) {
      const mode =
        actor.teamScopeMode === "GLOBAL_PREVIEW"
          ? "GLOBAL_PREVIEW"
          : actor.teamScopeMode === "ASSIGNED_OU_PREVIEW"
            ? "ASSIGNED_OU_PREVIEW"
            : "STANDARD";
      return {
        allowed: true,
        httpStatus: 200,
        route: "/team",
        mode,
        reason:
          mode === "GLOBAL_PREVIEW"
            ? `${actor.grp_code} authorized for Team Floor global preview.`
            : mode === "ASSIGNED_OU_PREVIEW"
              ? `${actor.grp_code} authorized for Team Floor assigned OU preview (${actor.primaryOuPath}).`
              : "PEOPLE_MANAGER authorized for reporting-tree Team Floor.",
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) is restricted to SELF (+ Dept Presence) on /me and lacks team.floor.view capability for /team.`
    );
  }

  if (route === "/dashboard") {
    if (actor.capabilities.has("dashboard.overview.view")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/dashboard",
        mode: "STANDARD",
        reason: `Security group ${actor.grp_code} authorized for /dashboard.`,
      };
    }
    return deny(
      actor.isOuScopedHr
        ? `403 Forbidden: Scoped HRBP (${actor.grp_code}, rank ${actor.grp_privilege_rank}) is bound to ${actor.primaryOuPath} and cannot access tenant-wide Overview (/dashboard).`
        : `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks dashboard.overview.view capability for /dashboard.`
    );
  }

  if (route === "/governance") {
    if (
      actor.capabilities.has("org.units.manage") &&
      actor.capabilities.has("governance.groups.manage")
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/governance",
        mode: "STANDARD",
        reason: actor.isOwner
          ? "ORG_OWNER authorized for full Organization & Governance."
          : "Global PEOPLE_ADMIN authorized for OU CRUD & Scoped HRBP delegation (owner-only controls remain guarded 403).",
      };
    }
    return deny(
      actor.isOuScopedHr
        ? `403 Forbidden: Scoped HRBP (${actor.grp_code}, rank ${actor.grp_privilege_rank}) is limited to assigned unit operations (${actor.primaryOuPath}) and cannot access Org & Governance (/governance).`
        : `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks governance capabilities for /governance.`
    );
  }

  if (route === "/roster") {
    if (actor.capabilities.has("roster.staff.manage")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/roster",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide Staff Roster (/roster).`
          : `${actor.grp_code} authorized for OU-scoped Staff Roster (${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks roster.staff.manage capability for /roster.`
    );
  }

  if (route === "/operations") {
    if (actor.capabilities.has("operations.floor.view")) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/operations",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for full Operations & Presence (/operations).`
          : `${actor.grp_code} authorized for OU-scoped Operations & Presence (${actor.primaryOuPath}; global shift policy & webhooks read-only).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks operations.floor.view capability for /operations.`
    );
  }

  if (route === "/leave") {
    if (
      actor.capabilities.has("leave.balances.adjust") ||
      actor.capabilities.has("vault.documents.verify")
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/leave",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide Leave & Time-Off Administration (/leave).`
          : `${actor.grp_code} authorized for OU-scoped Leave & Time-Off Administration (${actor.primaryOuPath}; global leave policies read-only).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks HR leave administration authority for /leave.`
    );
  }

  if (route === "/payroll") {
    if (
      actor.capabilities.has("payroll.compensation.manage") ||
      actor.capabilities.has("vault.documents.verify")
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/payroll",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide Payroll Administration (/payroll).`
          : `${actor.grp_code} authorized for OU-scoped Compensation & Payroll Register (/payroll; ${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks HR payroll administration authority for /payroll.`
    );
  }

  if (route === "/performance") {
    if (
      actor.capabilities.has("performance.calibrate.manage") ||
      actor.capabilities.has("vault.documents.verify")
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/performance",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide Performance & Calibration (/performance).`
          : `${actor.grp_code} authorized for OU-scoped Performance & Calibration (/performance; ${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks HR performance administration authority for /performance.`
    );
  }

  if (route === "/offboarding") {
    if (
      actor.capabilities.has("offboarding.revoke.execute") ||
      actor.capabilities.has("vault.documents.verify")
    ) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/offboarding",
        mode: actor.isGlobalScope ? "STANDARD" : "ASSIGNED_OU_PREVIEW",
        reason: actor.isGlobalScope
          ? `${actor.grp_code} authorized for tenant-wide Offboarding & IT Assets (/offboarding).`
          : `${actor.grp_code} authorized for OU-scoped Offboarding & IT Assets (/offboarding; ${actor.primaryOuPath}).`,
      };
    }
    return deny(
      `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) lacks HR offboarding administration authority for /offboarding.`
    );
  }

  if (route === "/setup") {
    if (actor.isOwner) {
      return {
        allowed: true,
        httpStatus: 200,
        route: "/setup",
        mode: "STANDARD",
        reason: "ORG_OWNER authorized for Setup Wizard.",
      };
    }
    return deny(
      `403 Forbidden: Organization Setup Wizard (/setup) requires ORG_OWNER authority.`
    );
  }

  return deny(
    `403 Forbidden: Security group ${actor.grp_code} (rank ${actor.grp_privilege_rank}) is not authorized to access ${route}.`
  );
}

/**
 * Enforces Anti-Self-Approval (reusing `canResolveDtrException()` from
 * `operations-engine.ts`) AND OU scope (for Scoped HRBP) or recursive
 * reporting-tree boundaries (for `PEOPLE_MANAGER`) on DTR exception approvals.
 */
export function evaluateTeamDtrResolution(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly targetMemId: string;
  readonly employees: readonly AuthzEmployeeNode[];
  readonly orgUnits?: readonly SetupOrgUnit[];
}): TeamDtrResolutionDecision {
  const { actor, targetEmpId, targetMemId, employees, orgUnits } = params;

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

  if (actor.isGlobalScope) {
    return {
      ok: true,
      httpStatus: 200,
      message:
        "Authorized global reviewer passed segregation-of-duties verification.",
    };
  }

  if (actor.isOuScopedHr) {
    const targetEmp = employees.find((emp) => emp.emp_id === targetEmpId);
    if (
      !targetEmp ||
      (orgUnits &&
        !isOuWithinActorScope(actor, targetEmp.emp_ou_id, orgUnits))
    ) {
      return {
        ok: false,
        httpStatus: 403,
        code: "403_OUT_OF_OU_SCOPE",
        message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Employee ${targetEmpId} is outside your assigned OU scope (${actor.primaryOuPath}).`,
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      message:
        "Authorized OU-scoped HRBP passed segregation-of-duties and OU boundary verification.",
    };
  }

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

  return {
    ok: true,
    httpStatus: 200,
    message:
      "Authorized reviewer passed segregation-of-duties and reporting-tree scope verification.",
  };
}

/**
 * Maps decoupled capability grants onto `break-validator.ts`'s
 * `PermissionGroupCode` without inspecting display titles. Ensures both
 * Global `PEOPLE_ADMIN` and Scoped `PEOPLE_ADMIN_SCOPED` authorize Sec. 7
 * shortened meal exceptions inside their permitted OU scopes.
 */
export function resolveBreakValidatorActorGroup(
  actor: ActiveMemberContext
): PermissionGroupCode {
  if (actor.capabilities.has("attendance.shortened_meal.authorize")) {
    return actor.isOwner ? "ORG_OWNER" : "PEOPLE_ADMIN";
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
 * 1. OU scope (for Scoped HRBP) or recursive reporting-tree scope (`PEOPLE_MANAGER`).
 * 2. Philippine Labor Code Art. 85 / Art. 86 / IRR Sec. 7 via
 *    `validateShiftBreakPolicy()` and `computeNsdOverlap()` from `break-validator.ts`.
 * 3. US-4.1 staggered short-break bounds.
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

  if (!input.actor.isGlobalScope) {
    if (input.actor.isOuScopedHr) {
      const targetEmp = input.employees.find(
        (emp) => emp.emp_id === input.targetEmpId
      );
      if (
        !targetEmp ||
        (input.orgUnits &&
          !isOuWithinActorScope(input.actor, targetEmp.emp_ou_id, input.orgUnits))
      ) {
        return {
          ok: false,
          httpStatus: 403,
          code: "403_OUT_OF_OU_SCOPE",
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Cannot schedule shifts for ${input.targetEmpId} — employee is outside your assigned OU scope (${input.actor.primaryOuPath}).`,
          shiftDurationMins,
          netCompensableMins,
          break1Validation,
          mealValidation,
          break2Validation,
          bounds,
          nsd,
        };
      }
    } else {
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
  const effectiveGroup =
    actor.teamScopeMode === "GLOBAL_PREVIEW" ||
    actor.teamScopeMode === "ASSIGNED_OU_PREVIEW"
      ? "PEOPLE_MANAGER (Team Floor Boundary)"
      : actor.grp_code;
  const effectiveRank =
    actor.teamScopeMode === "GLOBAL_PREVIEW" ||
    actor.teamScopeMode === "ASSIGNED_OU_PREVIEW"
      ? 50
      : actor.grp_privilege_rank;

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
  readonly orgUnits?: readonly SetupOrgUnit[];
}): ProbationGuardResult {
  const { actor, targetEmpId, employees, orgUnits } = params;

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

  if (!actor.isGlobalScope) {
    if (actor.isOuScopedHr) {
      const targetEmp = employees.find((emp) => emp.emp_id === targetEmpId);
      if (
        !targetEmp ||
        (orgUnits &&
          !isOuWithinActorScope(actor, targetEmp.emp_ou_id, orgUnits))
      ) {
        return {
          ok: false,
          httpStatus: 403,
          code: "403_OUT_OF_OU_SCOPE",
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Probationer ${targetEmpId} is outside your assigned OU scope (${actor.primaryOuPath}).`,
        };
      }
    } else {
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
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "Supervisor recommendation authority verified.",
  };
}

/**
 * Enforces hard `403` split blocking non-HR/Owner roles from setting
 * `evl_final_outcome`, plus OU scoping for Scoped HRBP.
 */
export function evaluateProbationFinalOutcomeAuth(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly employees?: readonly AuthzEmployeeNode[];
  readonly orgUnits?: readonly SetupOrgUnit[];
}): ProbationGuardResult {
  const { actor, targetEmpId, employees, orgUnits } = params;

  if (actor.emp_id === targetEmpId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_APPROVAL_BLOCKED",
      message:
        "403 Forbidden: Anti-Self-Approval blocks finalizing a statutory probation outcome for your own record.",
    };
  }

  if (
    !actor.capabilities.has("probation.outcome.commit") &&
    !actor.capabilities.has("probation.outcome.finalize")
  ) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_FINAL_OUTCOME_HR_ONLY",
      message: `403 Forbidden: Security group ${actor.grp_code} cannot issue final statutory probation outcomes (evl_final_outcome). Only PEOPLE_ADMIN or ORG_OWNER may finalize regularization or non-regularization notices under Labor Code Art. 296.`,
    };
  }

  if (actor.isOuScopedHr && employees && orgUnits) {
    const targetEmp = employees.find((emp) => emp.emp_id === targetEmpId);
    if (
      !targetEmp ||
      !isOuWithinActorScope(actor, targetEmp.emp_ou_id, orgUnits)
    ) {
      return {
        ok: false,
        httpStatus: 403,
        code: "403_OUT_OF_OU_SCOPE",
        message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Cannot finalize probation outcome for ${targetEmpId} outside your assigned OU scope (${actor.primaryOuPath}).`,
      };
    }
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
