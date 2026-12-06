/**
 * Decoupled Authorization Policy Layer for the Loombrace workspace.
 *
 * Rules:
 * - Strictly separate identity from capability evaluation.
 * - NEVER inspect `emp_job_title` for any authorization or visibility decision.
 * - Derive every decision strictly from `permission_groups` (`mgs_grp_code`),
 *   OU `ou_materialized_path` hierarchy, `emp_reports_to_emp_id`, and AAL2 MFA status.
 * - UI presentation hints only; future backend boundaries enforce the same policy + RLS.
 */

import {
  SANDBOX_PERMISSION_GROUPS,
  type CapabilityKey,
  type PermissionGroupCode,
  type SandboxEmployee,
  type SandboxEmployeeDocument,
  type SandboxMemberGroupScope,
  type SandboxProbationPlan,
} from "@/lib/fixtures/sandbox";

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
 * Evaluates employee record visibility strictly via permission group capabilities,
 * OU materialized path, and `emp_reports_to_emp_id`. Never inspects `emp_job_title`.
 */
export function canViewEmployeeRecord(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee
): boolean {
  if (hasCapability(viewerScope, "vault.documents.view_tenant")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (hasCapability(viewerScope, "vault.documents.view_ou")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (hasCapability(viewerScope, "vault.documents.view_reports")) {
    return (
      employee.emp_id === viewerScope.mgs_emp_id ||
      employee.emp_reports_to_emp_id === viewerScope.mgs_emp_id
    );
  }

  if (hasCapability(viewerScope, "vault.documents.view_self")) {
    return employee.emp_id === viewerScope.mgs_emp_id;
  }

  return false;
}

/**
 * Evaluates operational Presence Board visibility (zero PII or government IDs).
 * Department/OU-scoped so teammates in the same OU can coordinate breaks without
 * exposing cross-OU executive records.
 */
export function canViewOperationalPresenceRow(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee
): boolean {
  if (hasCapability(viewerScope, "presence.board.view_tenant")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  if (hasCapability(viewerScope, "presence.board.view_ou")) {
    return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
  }

  return employee.emp_id === viewerScope.mgs_emp_id;
}

export function canOperatePresenceForEmployee(
  viewerScope: SandboxMemberGroupScope,
  employee: SandboxEmployee
): boolean {
  if (hasCapability(viewerScope, "presence.controls.manage_team")) {
    if (hasCapability(viewerScope, "presence.board.view_tenant")) {
      return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
    }
    if (hasCapability(viewerScope, "vault.documents.view_ou")) {
      return isWithinOuScope(viewerScope, employee.emp_ou_materialized_path);
    }
    // Direct-report manager scope
    return (
      employee.emp_id === viewerScope.mgs_emp_id ||
      employee.emp_reports_to_emp_id === viewerScope.mgs_emp_id
    );
  }

  if (hasCapability(viewerScope, "presence.controls.manage_self")) {
    return employee.emp_id === viewerScope.mgs_emp_id;
  }

  return false;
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
 * - Enforces OU materialized path and reporting-line boundaries.
 * - Enforces RA 10173 Sec. 26(b) / NPC AO 2019-010 HEALTH_PEME isolation:
 *   managers (lacking `vault.health_peme.read`) receive 403 Forbidden even for
 *   direct reports; HRBP/Owners require AAL2 MFA within their OU scope;
 *   employees retain RA 10173 Sec. 16 data-subject access to their own record.
 */
export function evaluateDocumentVisibility(
  viewerScope: SandboxMemberGroupScope,
  doc: SandboxEmployeeDocument,
  ownerEmployee: SandboxEmployee
): DocumentVisibilityDecision {
  if (!canViewEmployeeRecord(viewerScope, ownerEmployee)) {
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

  // Pure self-service data subject viewing their own PEME status
  if (
    isDataSubject &&
    !hasCapability(viewerScope, "vault.documents.view_reports")
  ) {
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
  ownerEmployee: SandboxEmployee
): boolean {
  if (hasCapability(viewerScope, "probation.view_tenant")) {
    return isWithinOuScope(viewerScope, plan.ppl_ou_materialized_path);
  }
  if (hasCapability(viewerScope, "probation.view_ou")) {
    return isWithinOuScope(viewerScope, plan.ppl_ou_materialized_path);
  }
  if (hasCapability(viewerScope, "probation.view_reports")) {
    return (
      ownerEmployee.emp_id === viewerScope.mgs_emp_id ||
      ownerEmployee.emp_reports_to_emp_id === viewerScope.mgs_emp_id
    );
  }
  if (hasCapability(viewerScope, "probation.view_self")) {
    return ownerEmployee.emp_id === viewerScope.mgs_emp_id;
  }
  return false;
}
