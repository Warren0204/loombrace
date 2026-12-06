/**
 * Decoupled Authorization Policy Layer for the Loombrace workspace.
 *
 * Rules:
 * - Strictly separate identity from capability evaluation.
 * - Never inspect display titles for any authorization or visibility decision.
 * - Derive every navigation link, page action, and record query strictly from
 *   `permission_groups` (`mgs_grp_code`), OU `ou_materialized_path` hierarchy,
 *   `emp_reports_to_emp_id` (direct + indirect), and AAL2 MFA status.
 * - UI presentation hints only; future backend boundaries enforce the same policy + RLS.
 */

import {
  SANDBOX_EMPLOYEES,
  SANDBOX_PERMISSION_GROUPS,
  type CapabilityKey,
  type PermissionGroupCode,
  type SandboxEmployee,
  type SandboxEmployeeDocument,
  type SandboxMemberGroupScope,
  type SandboxPreboardingCandidate,
  type SandboxProbationPlan,
  type WorkspaceViewId,
} from "@/lib/fixtures/sandbox";

export type NavIconKey =
  | "overview"
  | "governance"
  | "vault"
  | "presence"
  | "probation"
  | "readiness"
  | "checklist";

export interface RoleNavigationItem {
  readonly id: WorkspaceViewId;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: NavIconKey;
}

export function hasCapability(
  viewerScope: SandboxMemberGroupScope,
  capability: CapabilityKey
): boolean {
  const group = SANDBOX_PERMISSION_GROUPS[viewerScope.mgs_grp_code];
  return group.grp_capabilities.includes(capability);
}

export function isGroupAuthorizedForCapability(
  groupCode: PermissionGroupCode,
  capability: CapabilityKey
): boolean {
  const group = SANDBOX_PERMISSION_GROUPS[groupCode];
  return group.grp_capabilities.includes(capability);
}

/**
 * Checks whether a target OU materialized path sits inside (or equals)
 * the viewer's scoped OU materialized path.
 */
export function isWithinOuScope(
  viewerScope: SandboxMemberGroupScope,
  targetOuPath: string
): boolean {
  const scopePath = viewerScope.mgs_ou_materialized_path;
  return (
    targetOuPath === scopePath || targetOuPath.startsWith(`${scopePath}/`)
  );
}

/**
 * Evaluates direct or indirect reporting relationship via `emp_reports_to_emp_id`
 * with cycle protection.
 */
export function getReportingRelationship(
  managerEmpId: string,
  targetEmpId: string,
  employees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): "SELF" | "DIRECT" | "INDIRECT" | "NONE" {
  if (targetEmpId === managerEmpId) return "SELF";

  const byId = new Map(employees.map((e) => [e.emp_id, e]));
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

export function isInReportingTree(
  managerEmpId: string,
  targetEmpId: string,
  employees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  const rel = getReportingRelationship(managerEmpId, targetEmpId, employees);
  return rel === "SELF" || rel === "DIRECT" || rel === "INDIRECT";
}

/**
 * Derives authentic role-adapted sidebar navigation strictly from granted
 * permission group capabilities and OU scope (never from display titles).
 */
export function getNavigationForScope(
  viewerScope: SandboxMemberGroupScope
): readonly RoleNavigationItem[] {
  // Pre-boarding sandboxed single-focus layout
  if (
    hasCapability(viewerScope, "preboarding.checklist.self") &&
    !hasCapability(viewerScope, "presence.controls.manage_self")
  ) {
    return [
      {
        id: "preboarding_checklist",
        label: "My Onboarding Checklist",
        shortLabel: "Checklist",
        icon: "checklist",
      },
    ];
  }

  // Tenant-wide Governance + HR Fallback (ORG_OWNER)
  if (
    hasCapability(viewerScope, "governance.org_units.manage") &&
    hasCapability(viewerScope, "vault.documents.view_tenant")
  ) {
    return [
      {
        id: "executive_overview",
        label: "Executive Overview",
        shortLabel: "Overview",
        icon: "overview",
      },
      {
        id: "org_governance",
        label: "Org Units & Governance",
        shortLabel: "Governance",
        icon: "governance",
      },
      {
        id: "vault",
        label: "201 Vault",
        shortLabel: "201 Vault",
        icon: "vault",
      },
      {
        id: "presence",
        label: "Attendance & Guardrails",
        shortLabel: "Attendance",
        icon: "presence",
      },
      {
        id: "probation",
        label: "Probation",
        shortLabel: "Probation",
        icon: "probation",
      },
    ];
  }

  // Scoped HRBP (PEOPLE_ADMIN — Operations OU; Governance omitted)
  if (
    hasCapability(viewerScope, "vault.documents.view_ou") &&
    hasCapability(viewerScope, "onboarding.handoff.manage_ou")
  ) {
    return [
      {
        id: "ops_hr_desk",
        label: "Operations HR Desk",
        shortLabel: "HR Desk",
        icon: "overview",
      },
      {
        id: "vault",
        label: "201 Vault (Ops OU)",
        shortLabel: "201 Vault",
        icon: "vault",
      },
      {
        id: "presence",
        label: "Attendance & Policy",
        shortLabel: "Attendance",
        icon: "presence",
      },
      {
        id: "probation",
        label: "Probation (Ops OU)",
        shortLabel: "Probation",
        icon: "probation",
      },
    ];
  }

  // People Manager (Pod Lead — Reporting Tree; NO HR 201 Vault tab)
  if (
    hasCapability(viewerScope, "onboarding.readiness.view_reports") &&
    hasCapability(viewerScope, "presence.controls.manage_team")
  ) {
    return [
      {
        id: "team_overview",
        label: "Team Overview",
        shortLabel: "Team",
        icon: "overview",
      },
      {
        id: "presence",
        label: "Shift & Live Break Board",
        shortLabel: "Live Board",
        icon: "presence",
      },
      {
        id: "probation",
        label: "Probation Reviews",
        shortLabel: "Reviews",
        icon: "probation",
      },
      {
        id: "onboarding_readiness",
        label: "Onboarding Readiness",
        shortLabel: "Readiness",
        icon: "readiness",
      },
    ];
  }

  // Active Employee Self-Service (lands directly on My Shift & Team Presence)
  return [
    {
      id: "presence",
      label: "My Shift & Team Presence",
      shortLabel: "My Shift",
      icon: "presence",
    },
    {
      id: "vault",
      label: "My 201 Files & E-Sign",
      shortLabel: "My 201",
      icon: "vault",
    },
    {
      id: "probation",
      label: "My Probation",
      shortLabel: "My Probation",
      icon: "probation",
    },
  ];
}

export function getDefaultViewForScope(
  viewerScope: SandboxMemberGroupScope
): WorkspaceViewId {
  const nav = getNavigationForScope(viewerScope);
  return nav[0]?.id ?? "presence";
}

/**
 * Evaluates employee record visibility strictly via permission group capabilities,
 * OU materialized path, and direct/indirect `emp_reports_to_emp_id`.
 */
export function canViewEmployeeRecord(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee,
  allEmployees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  if (hasCapability(viewerScope, "vault.documents.view_tenant")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (hasCapability(viewerScope, "vault.documents.view_ou")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (hasCapability(viewerScope, "workforce.reports.view")) {
    return isInReportingTree(
      viewerScope.mgs_emp_id,
      employee.emp_id,
      allEmployees
    );
  }

  if (hasCapability(viewerScope, "vault.documents.view_self")) {
    return employee.emp_id === viewerScope.mgs_emp_id;
  }

  return false;
}

/**
 * Evaluates operational Presence Board visibility (zero PII or government IDs).
 * - Tenant scope sees all active OUs
 * - OU scope / Employee sees same OU
 * - Manager sees direct & indirect reporting tree (+ self)
 * - Pre-boarding has zero access
 */
export function canViewOperationalPresenceRow(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee,
  allEmployees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  if (hasCapability(viewerScope, "presence.board.view_tenant")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (
    hasCapability(viewerScope, "onboarding.readiness.view_reports") &&
    !hasCapability(viewerScope, "vault.documents.view_ou")
  ) {
    return isInReportingTree(
      viewerScope.mgs_emp_id,
      employee.emp_id,
      allEmployees
    );
  }

  if (hasCapability(viewerScope, "presence.board.view_ou")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  return false;
}

export function canOperatePresenceForEmployee(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee,
  allEmployees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  if (hasCapability(viewerScope, "presence.controls.manage_team")) {
    if (hasCapability(viewerScope, "presence.board.view_tenant")) {
      return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
    }
    if (hasCapability(viewerScope, "vault.documents.view_ou")) {
      return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
    }
    return isInReportingTree(
      viewerScope.mgs_emp_id,
      employee.emp_id,
      allEmployees
    );
  }

  if (hasCapability(viewerScope, "presence.controls.manage_self")) {
    return employee.emp_id === viewerScope.mgs_emp_id;
  }

  return false;
}

export function canUsePolicyGuardrailTester(
  viewerScope: SandboxMemberGroupScope
): boolean {
  return hasCapability(viewerScope, "attendance.policy_tester.view");
}

export type DocumentVisibilityDecision =
  | { readonly allowed: true; readonly requiresAal2Badge: boolean }
  | {
      readonly allowed: false;
      readonly code:
        | "OUT_OF_SCOPE"
        | "HEALTH_SPI_FORBIDDEN_403"
        | "AAL2_MFA_REQUIRED";
    };

/**
 * Evaluates whether the active viewer may see a 201 document row.
 * - Enforces OU materialized path and self/tenant boundaries.
 * - Enforces RA 10173 Sec. 26(b) / NPC AO 2019-010 HEALTH_PEME isolation:
 *   managers (lacking `vault.health_peme.read`) receive 403 Forbidden even for
 *   direct/indirect reports; HRBP/Owners require AAL2 MFA within their OU scope;
 *   employees retain RA 10173 Sec. 16(c) data-subject copy access to their own record.
 */
export function evaluateDocumentVisibility(
  viewerScope: SandboxMemberGroupScope,
  doc: SandboxEmployeeDocument,
  ownerEmployee: SandboxEmployee
): DocumentVisibilityDecision {
  // Check explicit Health SPI wall first for managers lacking health read capability
  if (
    doc.doc_is_health_spi &&
    hasCapability(viewerScope, "onboarding.readiness.view_reports") &&
    !hasCapability(viewerScope, "vault.health_peme.read")
  ) {
    return { allowed: false, code: "HEALTH_SPI_FORBIDDEN_403" };
  }

  const hasTenantVault = hasCapability(
    viewerScope,
    "vault.documents.view_tenant"
  );
  const hasOuVault = hasCapability(viewerScope, "vault.documents.view_ou");
  const hasSelfVault = hasCapability(viewerScope, "vault.documents.view_self");

  let withinVaultScope = false;
  if (hasTenantVault || hasOuVault) {
    withinVaultScope = isWithinOuScope(
      viewerScope,
      ownerEmployee.emp_ou_materialized_path
    );
  } else if (hasSelfVault) {
    withinVaultScope = ownerEmployee.emp_id === viewerScope.mgs_emp_id;
  }

  if (!withinVaultScope) {
    return { allowed: false, code: "OUT_OF_SCOPE" };
  }

  if (!doc.doc_is_health_spi) {
    return { allowed: true, requiresAal2Badge: false };
  }

  // Sensitive Personal Information (HEALTH_PEME)
  const isDataSubject = doc.doc_emp_id === viewerScope.mgs_emp_id;
  const hasHealthSpiCapability = hasCapability(
    viewerScope,
    "vault.health_peme.read"
  );

  if (hasHealthSpiCapability) {
    if (!viewerScope.mgs_aal2_mfa_verified) {
      return { allowed: false, code: "AAL2_MFA_REQUIRED" };
    }
    return { allowed: true, requiresAal2Badge: true };
  }

  // Data-subject self copy access under RA 10173 Sec. 16(c)
  if (isDataSubject && hasSelfVault) {
    return { allowed: true, requiresAal2Badge: false };
  }

  return { allowed: false, code: "HEALTH_SPI_FORBIDDEN_403" };
}

export type DocumentVerificationDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly code:
        | "ANTI_SELF_APPROVAL"
        | "NO_VERIFY_CAPABILITY"
        | "OUT_OF_OU_SCOPE"
        | "STATUS_NOT_ACTIONABLE";
      readonly reason: string;
    };

/**
 * Evaluates Verify / Approve actions with strict Anti-Self-Approval enforcement.
 */
export function evaluateDocumentVerification(
  viewerScope: SandboxMemberGroupScope,
  doc: SandboxEmployeeDocument
): DocumentVerificationDecision {
  if (doc.doc_emp_id === viewerScope.mgs_emp_id) {
    return {
      allowed: false,
      code: "ANTI_SELF_APPROVAL",
      reason:
        "Anti-Self-Approval: You cannot verify or approve your own 201 document.",
    };
  }

  if (!hasCapability(viewerScope, "vault.documents.verify")) {
    return {
      allowed: false,
      code: "NO_VERIFY_CAPABILITY",
      reason:
        "Requires ORG_OWNER or scoped PEOPLE_ADMIN verification capability.",
    };
  }

  if (!isWithinOuScope(viewerScope, doc.doc_ou_materialized_path)) {
    return {
      allowed: false,
      code: "OUT_OF_OU_SCOPE",
      reason: "Outside assigned ou_materialized_path scope.",
    };
  }

  if (
    doc.doc_status === "VERIFIED" ||
    doc.doc_status === "DISPOSED" ||
    doc.doc_requires_notarization
  ) {
    return {
      allowed: false,
      code: "STATUS_NOT_ACTIONABLE",
      reason: doc.doc_requires_notarization
        ? "Requires SC A.M. No. 24-10-14-SC ENF notarized seal before verification."
        : `Document is already ${doc.doc_status}.`,
    };
  }

  return { allowed: true };
}

export function canToggleLegalHold(
  viewerScope: SandboxMemberGroupScope,
  doc: SandboxEmployeeDocument
): boolean {
  return (
    hasCapability(viewerScope, "vault.legal_hold.manage") &&
    isWithinOuScope(viewerScope, doc.doc_ou_materialized_path) &&
    doc.doc_status !== "DISPOSED"
  );
}

export function canViewProbationPlan(
  viewerScope: SandboxMemberGroupScope,
  plan: SandboxProbationPlan,
  ownerEmployee: SandboxEmployee,
  allEmployees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  if (hasCapability(viewerScope, "probation.view_tenant")) {
    return isWithinOuScope(viewerScope, plan.ppl_ou_materialized_path);
  }
  if (hasCapability(viewerScope, "probation.view_ou")) {
    return isWithinOuScope(viewerScope, plan.ppl_ou_materialized_path);
  }
  if (hasCapability(viewerScope, "probation.view_reports")) {
    return isInReportingTree(
      viewerScope.mgs_emp_id,
      ownerEmployee.emp_id,
      allEmployees
    );
  }
  if (hasCapability(viewerScope, "probation.view_self")) {
    return ownerEmployee.emp_id === viewerScope.mgs_emp_id;
  }
  return false;
}

export function canSubmitProbationRecommendation(
  viewerScope: SandboxMemberGroupScope
): boolean {
  return hasCapability(viewerScope, "probation.recommendation.submit");
}

export function canFinalizeProbationOutcome(
  viewerScope: SandboxMemberGroupScope
): boolean {
  return hasCapability(viewerScope, "probation.outcome.finalize");
}

export function canAcknowledgeSelfProbation(
  viewerScope: SandboxMemberGroupScope,
  plan: SandboxProbationPlan
): boolean {
  return (
    hasCapability(viewerScope, "probation.evaluation.acknowledge_self") &&
    plan.ppl_emp_id === viewerScope.mgs_emp_id
  );
}

export function canViewPreboardingCandidate(
  viewerScope: SandboxMemberGroupScope,
  candidate: SandboxPreboardingCandidate,
  allEmployees: readonly SandboxEmployee[] = SANDBOX_EMPLOYEES
): boolean {
  if (hasCapability(viewerScope, "onboarding.handoff.manage_ou")) {
    return isWithinOuScope(viewerScope, candidate.cand_ou_materialized_path);
  }
  if (hasCapability(viewerScope, "onboarding.readiness.view_reports")) {
    return isInReportingTree(
      viewerScope.mgs_emp_id,
      candidate.cand_emp_id,
      allEmployees
    );
  }
  return false;
}

export function canManagePreboardingHandoff(
  viewerScope: SandboxMemberGroupScope,
  candidate: SandboxPreboardingCandidate
): boolean {
  return (
    hasCapability(viewerScope, "onboarding.handoff.manage_ou") &&
    isWithinOuScope(viewerScope, candidate.cand_ou_materialized_path)
  );
}

export interface LastOwnerGuardDecision {
  readonly allowed: boolean;
  readonly httpStatus: 200 | 409;
  readonly code: "OWNER_REMOVED" | "ERR_LAST_ORG_OWNER_PROTECTED";
  readonly triggerName: "trg_protect_last_org_owner";
  readonly message: string;
}

export function evaluateLastOwnerRemoval(
  activeOwnerCount: number
): LastOwnerGuardDecision {
  if (activeOwnerCount <= 1) {
    return {
      allowed: false,
      httpStatus: 409,
      code: "ERR_LAST_ORG_OWNER_PROTECTED",
      triggerName: "trg_protect_last_org_owner",
      message:
        "409 Conflict: Cannot remove or demote the last active ORG_OWNER. Assign a backup owner first to preserve tenant continuity.",
    };
  }
  return {
    allowed: true,
    httpStatus: 200,
    code: "OWNER_REMOVED",
    triggerName: "trg_protect_last_org_owner",
    message:
      "Backup ORG_OWNER removed. At least one active ORG_OWNER remains on the tenant.",
  };
}

export interface RouteGuardProbeResult {
  readonly route: "/api/attendance" | "/api/directory";
  readonly httpStatus: 403;
  readonly errorCode: "PRE_BOARDING_SANDBOX_ISOLATED";
  readonly actorGroup: PermissionGroupCode;
  readonly reason: string;
  readonly policyCitation: string;
  readonly timestamp: string;
}

export function evaluatePreboardingRouteProbe(
  viewerScope: SandboxMemberGroupScope,
  route: "/api/attendance" | "/api/directory",
  timestamp: string
): RouteGuardProbeResult {
  return {
    route,
    httpStatus: 403,
    errorCode: "PRE_BOARDING_SANDBOX_ISOLATED",
    actorGroup: viewerScope.mgs_grp_code,
    reason:
      route === "/api/attendance"
        ? "Pre-Day 1 sessions cannot read live shift boards or punch attendance until HR promotes the hire to Active."
        : "Pre-Day 1 sessions cannot query the internal employee directory or org unit roster (zero internal PII disclosure).",
    policyCitation:
      "Decoupled AuthZ + Pre-Boarding Route Isolation Policy (fail-closed)",
    timestamp,
  };
}
