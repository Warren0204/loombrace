"use client";

import * as React from "react";
import type { Sec7ExceptionCode } from "@/lib/attendance/break-validator";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import type {
  ComplianceProfileCode,
  DnsVerificationStatus,
  OrgEmailPolicyMode,
  OrgScalePresetCode,
  SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  createInitialWorkspaceOrgSnapshot,
  type EmploymentType,
  type WorkspaceCapabilityKey,
  type WorkspaceDomainRecord,
  type WorkspaceEmailPolicy,
  type WorkspaceEmployee,
  type WorkspaceEntitlements,
  type WorkspaceMemberGroupScope,
  type WorkspaceMembership,
  type WorkspaceOrganizationProfile,
  type WorkspaceOrgSnapshot,
  type WorkspacePermissionGroup,
  type WorkspaceShiftPolicy,
} from "@/lib/fixtures/workspace-org";
import {
  addChildOrgUnit,
  renameOrgUnit,
  validateCorporateDomain,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import {
  canArchiveOrgUnit,
  canRemoveOrDemoteOwner,
  detectReportingCycle,
  validateBulkCsvRows,
  validateScopeAssignment,
  type BulkCsvValidationResult,
} from "@/lib/workspace/org-governance";

export interface WorkspaceActionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
}

export interface SetupConfigurationPayload {
  readonly org_name: string;
  readonly org_default_timezone: SetupTimezoneId;
  readonly org_compliance_profile: ComplianceProfileCode;
  readonly org_scale_preset: OrgScalePresetCode;
  readonly org_units: readonly SetupOrgUnit[];
  readonly pol_email_mode: OrgEmailPolicyMode;
  readonly pol_idle_timeout_minutes: number;
  readonly dmn_hostname: string;
  readonly dmn_status: DnsVerificationStatus;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
  readonly shf_meal_is_paid: boolean;
  readonly shf_sec7_exception_reason: Sec7ExceptionCode;
}

export interface CreateCustomGroupInput {
  readonly name: string;
  readonly code: string;
  readonly rank: number;
  readonly description: string;
  readonly capabilities: readonly WorkspaceCapabilityKey[];
}

export interface AssignDelegatedScopeInput {
  readonly targetMemId: string;
  readonly grpId: string;
  readonly ouId: string;
  readonly includeChildren: boolean;
  /** Optional acting member override to verify Privilege Ceiling & Anti-Self-Approval live. */
  readonly actingMemId?: string;
}

export interface UpdateEmailPolicyInput {
  readonly pol_email_mode: OrgEmailPolicyMode;
  readonly pol_idle_timeout_minutes: number;
  readonly dmn_hostname: string;
  readonly dmn_status: DnsVerificationStatus;
}

export interface AddEmployeeInput {
  readonly emp_code: string;
  readonly emp_legal_full_name: string;
  readonly emp_job_title: string;
  readonly emp_email: string;
  readonly emp_ou_id: string;
  readonly emp_reports_to_emp_id: string | null;
  readonly emp_employment_type: EmploymentType;
  readonly is_attendance_tracked: boolean;
}

export interface BulkCsvCommitResult extends WorkspaceActionResult {
  readonly committedCount: number;
  readonly validation: BulkCsvValidationResult;
}

export interface WorkspaceStateContextValue {
  readonly organization: WorkspaceOrganizationProfile;
  readonly emailPolicy: WorkspaceEmailPolicy;
  readonly domainRecord: WorkspaceDomainRecord;
  readonly shiftPolicy: WorkspaceShiftPolicy;
  readonly entitlements: WorkspaceEntitlements;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly permissionGroups: readonly WorkspacePermissionGroup[];
  readonly memberships: readonly WorkspaceMembership[];
  readonly memberGroupScopes: readonly WorkspaceMemberGroupScope[];
  readonly employees: readonly WorkspaceEmployee[];
  readonly actorMemId: string;
  readonly actorRank: number;
  readonly sessionRevocationCount: number;
  readonly applySetupConfiguration: (
    payload: SetupConfigurationPayload
  ) => WorkspaceActionResult;
  readonly addOrgUnit: (
    parentOuId: string,
    rawName: string
  ) => WorkspaceActionResult;
  readonly renameOrgUnitById: (
    ouId: string,
    rawName: string
  ) => WorkspaceActionResult;
  readonly archiveOrgUnit: (ouId: string) => WorkspaceActionResult;
  readonly createCustomGroup: (
    input: CreateCustomGroupInput
  ) => WorkspaceActionResult;
  readonly assignDelegatedScope: (
    input: AssignDelegatedScopeInput
  ) => WorkspaceActionResult;
  readonly revokeDelegatedScope: (mgsId: string) => WorkspaceActionResult;
  readonly promoteToCoOwner: (targetMemId: string) => WorkspaceActionResult;
  readonly demoteOrRemoveOwner: (
    targetMemId: string,
    fallbackGrpCode?: string
  ) => WorkspaceActionResult;
  readonly updateEmailPolicyAndDomain: (
    input: UpdateEmailPolicyInput
  ) => WorkspaceActionResult;
  readonly addEmployee: (input: AddEmployeeInput) => WorkspaceActionResult;
  readonly commitBulkCsvEmployees: (csvText: string) => BulkCsvCommitResult;
  readonly reassignEmployeeManager: (
    empId: string,
    proposedManagerEmpId: string | null
  ) => WorkspaceActionResult;
  readonly toggleEmployeeAttendanceTracked: (
    empId: string
  ) => WorkspaceActionResult;
  readonly offboardEmployee: (
    empId: string,
    replacementManagerEmpId: string | null
  ) => WorkspaceActionResult;
  readonly resetWorkspaceState: () => void;
}

const WorkspaceStateContext =
  React.createContext<WorkspaceStateContextValue | null>(null);

function normalizeGroupCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function nextSequentialId(prefix: string, existingIds: readonly string[]): string {
  const used = new Set(existingIds);
  let counter = existingIds.length + 1;
  while (used.has(`${prefix}-${String(counter).padStart(3, "0")}`)) {
    counter += 1;
  }
  return `${prefix}-${String(counter).padStart(3, "0")}`;
}

function getMembershipRank(
  memberships: readonly WorkspaceMembership[],
  groups: readonly WorkspacePermissionGroup[],
  memId: string
): number {
  const member = memberships.find((m) => m.mem_id === memId);
  if (!member) return 0;
  const group = groups.find(
    (g) => g.grp_code === member.mem_primary_grp_code
  );
  return group?.grp_rank ?? 0;
}

/**
 * Strictly in-memory React workspace state provider for `/(workspace)` routes.
 * Never reads or writes tenant records, PII, roles, or org structure in
 * localStorage, sessionStorage, cookies, or URL query parameters (ASVS V14.2.1).
 */
export function WorkspaceStateProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [snapshot, setSnapshot] = React.useState<WorkspaceOrgSnapshot>(() =>
    createInitialWorkspaceOrgSnapshot()
  );

  const actorRank = React.useMemo(
    () =>
      getMembershipRank(
        snapshot.memberships,
        snapshot.permissionGroups,
        snapshot.actorMemId
      ),
    [snapshot.actorMemId, snapshot.memberships, snapshot.permissionGroups]
  );

  const applySetupConfiguration = React.useCallback(
    (payload: SetupConfigurationPayload): WorkspaceActionResult => {
      const cleanedName = payload.org_name.trim();
      if (cleanedName.length < 2) {
        return {
          ok: false,
          code: "INVALID_ORG_NAME",
          message: "Organization name must be at least 2 characters.",
        };
      }

      const nextUnits =
        payload.org_units.length > 0 ? payload.org_units : snapshot.orgUnits;
      const validOuIds = new Set(nextUnits.map((unit) => unit.ou_id));
      const rootOu =
        nextUnits.find((unit) => unit.ou_is_root) ?? nextUnits[0];
      const fallbackOuId = rootOu.ou_id;

      // Map existing OU IDs cleanly if preset replaced them
      const slugToNewOuId = new Map(
        nextUnits.map((unit) => [unit.ou_slug.toLowerCase(), unit.ou_id])
      );
      const oldOuIdToSlug = new Map(
        snapshot.orgUnits.map((unit) => [
          unit.ou_id,
          unit.ou_slug.toLowerCase(),
        ])
      );

      const resolveUnitId = (currentOuId: string): string => {
        if (validOuIds.has(currentOuId)) return currentOuId;
        const previousSlug = oldOuIdToSlug.get(currentOuId);
        if (previousSlug && slugToNewOuId.has(previousSlug)) {
          return slugToNewOuId.get(previousSlug) ?? fallbackOuId;
        }
        return fallbackOuId;
      };

      const domainCheck = validateCorporateDomain(payload.dmn_hostname);
      const normalizedHost = domainCheck.valid
        ? domainCheck.normalizedHostname
        : snapshot.domainRecord.dmn_hostname;

      setSnapshot((prev) => ({
        ...prev,
        organization: {
          ...prev.organization,
          org_name: cleanedName,
          org_default_timezone: payload.org_default_timezone,
          org_compliance_profile: payload.org_compliance_profile,
          org_scale_preset: payload.org_scale_preset,
          org_setup_applied: true,
        },
        emailPolicy: {
          ...prev.emailPolicy,
          pol_email_mode: payload.pol_email_mode,
          pol_idle_timeout_minutes: payload.pol_idle_timeout_minutes,
        },
        domainRecord: {
          ...prev.domainRecord,
          dmn_hostname: normalizedHost,
          dmn_txt_host: `_verification.${normalizedHost}`,
          dmn_status: payload.dmn_status,
        },
        shiftPolicy: {
          shf_name: payload.shf_name.trim() || prev.shiftPolicy.shf_name,
          shf_start_local: payload.shf_start_local,
          shf_end_local: payload.shf_end_local,
          shf_meal_duration_mins: payload.shf_meal_duration_mins,
          shf_meal_start_offset_mins: payload.shf_meal_start_offset_mins,
          shf_short_break_duration_mins: payload.shf_short_break_duration_mins,
          shf_meal_is_paid: payload.shf_meal_is_paid,
          shf_sec7_exception_reason: payload.shf_sec7_exception_reason,
        },
        orgUnits: nextUnits.map((unit) => ({
          ...unit,
          ou_org_id: prev.organization.org_id,
        })),
        employees: prev.employees.map((employee) => ({
          ...employee,
          emp_ou_id: resolveUnitId(employee.emp_ou_id),
        })),
        memberGroupScopes: prev.memberGroupScopes.map((scope) => ({
          ...scope,
          mgs_ou_id: resolveUnitId(scope.mgs_ou_id),
        })),
      }));

      return {
        ok: true,
        message: `Workspace configuration applied for ${cleanedName}.`,
      };
    },
    [snapshot.domainRecord.dmn_hostname, snapshot.orgUnits]
  );

  const addOrgUnit = React.useCallback(
    (parentOuId: string, rawName: string): WorkspaceActionResult => {
      if (snapshot.orgUnits.length >= snapshot.entitlements.ent_max_org_units) {
        return {
          ok: false,
          code: "ENTITLEMENT_OU_CAP_REACHED",
          message: `Organization unit limit reached (${snapshot.entitlements.ent_max_org_units} units active under current entitlement cap).`,
        };
      }

      const result = addChildOrgUnit(snapshot.orgUnits, parentOuId, rawName);
      if (!result.ok) {
        return {
          ok: false,
          code: result.code,
          message: result.message,
        };
      }

      setSnapshot((prev) => ({
        ...prev,
        orgUnits: result.units,
      }));

      return {
        ok: true,
        message: result.message,
      };
    },
    [snapshot.entitlements.ent_max_org_units, snapshot.orgUnits]
  );

  const renameOrgUnitById = React.useCallback(
    (ouId: string, rawName: string): WorkspaceActionResult => {
      const result = renameOrgUnit(snapshot.orgUnits, ouId, rawName);
      if (!result.ok) {
        return {
          ok: false,
          code: result.code,
          message: result.message,
        };
      }

      setSnapshot((prev) => ({
        ...prev,
        orgUnits: result.units,
      }));

      return {
        ok: true,
        message: result.message,
      };
    },
    [snapshot.orgUnits]
  );

  const archiveOrgUnit = React.useCallback(
    (ouId: string): WorkspaceActionResult => {
      const check = canArchiveOrgUnit(
        snapshot.orgUnits,
        snapshot.employees,
        ouId
      );

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      setSnapshot((prev) => ({
        ...prev,
        orgUnits: check.remainingUnits,
        memberGroupScopes: prev.memberGroupScopes.filter(
          (scope) => scope.mgs_ou_id !== ouId
        ),
      }));

      return {
        ok: true,
        message: check.message,
      };
    },
    [snapshot.employees, snapshot.orgUnits]
  );

  const createCustomGroup = React.useCallback(
    (input: CreateCustomGroupInput): WorkspaceActionResult => {
      if (!snapshot.entitlements.ent_capabilities.custom_permission_groups) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          message:
            "Custom security groups are not enabled on your current organization entitlements.",
        };
      }

      const trimmedName = input.name.trim();
      const normalizedCode = normalizeGroupCode(input.code || input.name);

      if (trimmedName.length < 2) {
        return {
          ok: false,
          code: "INVALID_GROUP_NAME",
          message: "Enter a security group name of at least 2 characters.",
        };
      }

      if (normalizedCode.length < 2) {
        return {
          ok: false,
          code: "INVALID_GROUP_CODE",
          message: "Enter a valid alphanumeric security group code.",
        };
      }

      if (!Number.isInteger(input.rank) || input.rank < 1 || input.rank > 99) {
        return {
          ok: false,
          code: "422_INVALID_GROUP_RANK",
          message:
            "Custom security group privilege rank must be an integer between 1 and 99 (rank 100 is reserved for system ORG_OWNER).",
        };
      }

      const duplicate = snapshot.permissionGroups.some(
        (group) =>
          group.grp_code.toLowerCase() === normalizedCode.toLowerCase() ||
          group.grp_name.trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (duplicate) {
        return {
          ok: false,
          code: "DUPLICATE_GROUP",
          message: `A security group with code "${normalizedCode}" or name "${trimmedName}" already exists.`,
        };
      }

      const newGroup: WorkspacePermissionGroup = {
        grp_id: `grp-${normalizedCode.toLowerCase().replace(/_/g, "-")}`,
        grp_org_id: snapshot.organization.org_id,
        grp_code: normalizedCode,
        grp_name: trimmedName,
        grp_description:
          input.description.trim() ||
          "Custom delegated security group configured by Organization Owner.",
        grp_rank: input.rank,
        grp_is_system: false,
        grp_capabilities: Array.from(new Set(input.capabilities)),
      };

      setSnapshot((prev) => ({
        ...prev,
        permissionGroups: [...prev.permissionGroups, newGroup],
      }));

      return {
        ok: true,
        message: `Created custom security group "${newGroup.grp_name}" (${newGroup.grp_code}, rank ${newGroup.grp_rank}).`,
      };
    },
    [
      snapshot.entitlements.ent_capabilities.custom_permission_groups,
      snapshot.organization.org_id,
      snapshot.permissionGroups,
    ]
  );

  const assignDelegatedScope = React.useCallback(
    (input: AssignDelegatedScopeInput): WorkspaceActionResult => {
      if (!snapshot.entitlements.ent_capabilities.delegated_hrbp_scopes) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          message:
            "Delegated OU scopes are not enabled on your current organization entitlements.",
        };
      }

      const actingMemId = input.actingMemId ?? snapshot.actorMemId;
      const effectiveActorRank = getMembershipRank(
        snapshot.memberships,
        snapshot.permissionGroups,
        actingMemId
      );

      const targetMember = snapshot.memberships.find(
        (m) => m.mem_id === input.targetMemId
      );
      if (!targetMember || targetMember.mem_status !== "ACTIVE") {
        return {
          ok: false,
          code: "404_MEMBER_INACTIVE",
          message: "Select an active staff member for delegated scope assignment.",
        };
      }

      const targetGroup = snapshot.permissionGroups.find(
        (g) => g.grp_id === input.grpId
      );
      if (!targetGroup) {
        return {
          ok: false,
          code: "404_GROUP_NOT_FOUND",
          message: "Selected security group could not be found.",
        };
      }

      const targetUnit = snapshot.orgUnits.find((u) => u.ou_id === input.ouId);
      if (!targetUnit) {
        return {
          ok: false,
          code: "404_OU_NOT_FOUND",
          message: "Selected organization unit could not be found.",
        };
      }

      const guardResult = validateScopeAssignment({
        actorRank: effectiveActorRank,
        actorMemId: actingMemId,
        targetMemId: input.targetMemId,
        targetGroupRank: targetGroup.grp_rank,
      });

      if (!guardResult.ok) {
        return {
          ok: false,
          code: guardResult.code,
          message: guardResult.message,
        };
      }

      const duplicate = snapshot.memberGroupScopes.some(
        (scope) =>
          scope.mgs_mem_id === input.targetMemId &&
          scope.mgs_grp_id === input.grpId &&
          scope.mgs_ou_id === input.ouId
      );
      if (duplicate) {
        return {
          ok: false,
          code: "DUPLICATE_SCOPE",
          message: `This member already holds "${targetGroup.grp_name}" on "${targetUnit.ou_name}".`,
        };
      }

      const nextScopeId = nextSequentialId(
        "mgs",
        snapshot.memberGroupScopes.map((s) => s.mgs_id)
      );
      const targetEmployee = snapshot.employees.find(
        (e) => e.emp_id === targetMember.mem_emp_id
      );

      const createdScope: WorkspaceMemberGroupScope = {
        mgs_id: nextScopeId,
        mgs_org_id: snapshot.organization.org_id,
        mgs_mem_id: input.targetMemId,
        mgs_grp_id: input.grpId,
        mgs_ou_id: input.ouId,
        mgs_include_children: input.includeChildren,
        mgs_granted_by_mem_id: actingMemId,
      };

      setSnapshot((prev) => ({
        ...prev,
        memberGroupScopes: [...prev.memberGroupScopes, createdScope],
      }));

      return {
        ok: true,
        message: `Assigned "${targetGroup.grp_name}" to ${targetEmployee?.emp_legal_full_name ?? input.targetMemId} on ${targetUnit.ou_name} (${input.includeChildren ? "including child units" : "exact unit only"}).`,
      };
    },
    [
      snapshot.actorMemId,
      snapshot.employees,
      snapshot.entitlements.ent_capabilities.delegated_hrbp_scopes,
      snapshot.memberGroupScopes,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.organization.org_id,
      snapshot.permissionGroups,
    ]
  );

  const revokeDelegatedScope = React.useCallback(
    (mgsId: string): WorkspaceActionResult => {
      const target = snapshot.memberGroupScopes.find((s) => s.mgs_id === mgsId);
      if (!target) {
        return {
          ok: false,
          code: "404_SCOPE_NOT_FOUND",
          message: "Delegated scope entry could not be found.",
        };
      }

      setSnapshot((prev) => ({
        ...prev,
        memberGroupScopes: prev.memberGroupScopes.filter(
          (scope) => scope.mgs_id !== mgsId
        ),
      }));

      return {
        ok: true,
        message: `Revoked delegated scope ${mgsId}. Access boundaries updated immediately.`,
      };
    },
    [snapshot.memberGroupScopes]
  );

  const promoteToCoOwner = React.useCallback(
    (targetMemId: string): WorkspaceActionResult => {
      const targetMember = snapshot.memberships.find(
        (m) => m.mem_id === targetMemId
      );
      if (!targetMember || targetMember.mem_status !== "ACTIVE") {
        return {
          ok: false,
          code: "404_MEMBER_INACTIVE",
          message: "Select an active staff member to promote to Co-Owner.",
        };
      }

      if (targetMember.mem_primary_grp_code === "ORG_OWNER") {
        return {
          ok: false,
          code: "ALREADY_ORG_OWNER",
          message: "Selected staff member is already an active ORG_OWNER.",
        };
      }

      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === targetMember.mem_emp_id
      );

      setSnapshot((prev) => ({
        ...prev,
        memberships: prev.memberships.map((m) =>
          m.mem_id === targetMemId
            ? {
                ...m,
                mem_primary_grp_code: "ORG_OWNER",
                mem_aal2_verified: true,
              }
            : m
        ),
      }));

      return {
        ok: true,
        message: `Promoted ${targetEmp?.emp_legal_full_name ?? targetMemId} to active ORG_OWNER (AAL2 enforced). Organization owner continuity is now protected.`,
      };
    },
    [snapshot.employees, snapshot.memberships]
  );

  const demoteOrRemoveOwner = React.useCallback(
    (
      targetMemId: string,
      fallbackGrpCode = "PEOPLE_ADMIN"
    ): WorkspaceActionResult => {
      const guard = canRemoveOrDemoteOwner(snapshot.memberships, targetMemId);
      if (!guard.ok) {
        return {
          ok: false,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetMember = snapshot.memberships.find(
        (m) => m.mem_id === targetMemId
      );
      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === targetMember?.mem_emp_id
      );

      setSnapshot((prev) => ({
        ...prev,
        memberships: prev.memberships.map((m) =>
          m.mem_id === targetMemId
            ? { ...m, mem_primary_grp_code: fallbackGrpCode }
            : m
        ),
      }));

      return {
        ok: true,
        message: `Demoted ${targetEmp?.emp_legal_full_name ?? targetMemId} from ORG_OWNER to ${fallbackGrpCode}. ${guard.remainingActiveOwners} active ORG_OWNER ${guard.remainingActiveOwners === 1 ? "remains" : "remain"}.`,
      };
    },
    [snapshot.employees, snapshot.memberships]
  );

  const updateEmailPolicyAndDomain = React.useCallback(
    (input: UpdateEmailPolicyInput): WorkspaceActionResult => {
      if (
        input.pol_email_mode === "CORPORATE_DOMAIN_ONLY" &&
        !snapshot.entitlements.ent_capabilities.corporate_domain_lock
      ) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          message:
            "Corporate domain lock is not enabled on your current organization entitlements.",
        };
      }

      const domainCheck = validateCorporateDomain(input.dmn_hostname);
      if (input.pol_email_mode === "CORPORATE_DOMAIN_ONLY" && !domainCheck.valid) {
        return {
          ok: false,
          code: domainCheck.reasonCode,
          message: domainCheck.message,
        };
      }

      const nextHostname = domainCheck.valid
        ? domainCheck.normalizedHostname
        : snapshot.domainRecord.dmn_hostname;

      setSnapshot((prev) => ({
        ...prev,
        emailPolicy: {
          ...prev.emailPolicy,
          pol_email_mode: input.pol_email_mode,
          pol_idle_timeout_minutes: input.pol_idle_timeout_minutes,
        },
        domainRecord: {
          ...prev.domainRecord,
          dmn_hostname: nextHostname,
          dmn_txt_host: `_verification.${nextHostname}`,
          dmn_status: input.dmn_status,
        },
      }));

      return {
        ok: true,
        message:
          input.pol_email_mode === "CORPORATE_DOMAIN_ONLY"
            ? `Email security policy updated to Corporate Domain Only (@${nextHostname}, DNS ${input.dmn_status === "VERIFIED" ? "Verified" : "Pending"}).`
            : `Email security policy updated to Flexible SME Mode (mandatory AAL2 MFA, ${input.pol_idle_timeout_minutes}m idle timeout).`,
      };
    },
    [
      snapshot.domainRecord.dmn_hostname,
      snapshot.entitlements.ent_capabilities.corporate_domain_lock,
    ]
  );

  const addEmployee = React.useCallback(
    (input: AddEmployeeInput): WorkspaceActionResult => {
      const activeCount = snapshot.employees.filter(
        (e) => e.emp_lifecycle_status === "ACTIVE"
      ).length;
      if (activeCount >= snapshot.entitlements.ent_seat_cap) {
        return {
          ok: false,
          code: "ENTITLEMENT_SEAT_CAP_REACHED",
          message: `Active staff seat capacity reached (${activeCount}/${snapshot.entitlements.ent_seat_cap} seats). Expand seat entitlements before adding more staff.`,
        };
      }

      const empCode = input.emp_code.trim();
      const legalName = input.emp_legal_full_name.trim();
      const jobTitle = input.emp_job_title.trim();
      const email = input.emp_email.trim().toLowerCase();

      if (empCode.length < 2) {
        return {
          ok: false,
          code: "INVALID_EMPLOYEE_CODE",
          message: "Enter an employee code (for example, CW-008).",
        };
      }

      if (legalName.length < 2) {
        return {
          ok: false,
          code: "INVALID_FULL_NAME",
          message: "Enter the employee's legal full name (at least 2 characters).",
        };
      }

      if (jobTitle.length < 2) {
        return {
          ok: false,
          code: "INVALID_JOB_TITLE",
          message: "Enter a display job title (at least 2 characters).",
        };
      }

      if (!isValidEmailSyntax(email)) {
        return {
          ok: false,
          code: "INVALID_EMAIL",
          message: "Enter a valid individual email address.",
        };
      }

      if (isSharedMailboxEmail(email)) {
        return {
          ok: false,
          code: "SHARED_MAILBOX_BLOCKED",
          message: `Shared or generic role mailboxes (${email}) are blocked. Assign an individual named email address.`,
        };
      }

      if (snapshot.emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY") {
        const atIndex = email.lastIndexOf("@");
        const emailDomain = atIndex > 0 ? email.slice(atIndex + 1) : "";
        const requiredDomain = snapshot.domainRecord.dmn_hostname.toLowerCase();
        if (emailDomain !== requiredDomain) {
          return {
            ok: false,
            code: "CORPORATE_DOMAIN_REQUIRED",
            message: `Corporate Domain Mode is active: employee email must use @${requiredDomain}.`,
          };
        }
      }

      const duplicateCode = snapshot.employees.some(
        (e) => e.emp_code.toLowerCase() === empCode.toLowerCase()
      );
      if (duplicateCode) {
        return {
          ok: false,
          code: "DUPLICATE_EMPLOYEE_CODE",
          message: `Employee code "${empCode}" already exists in the roster.`,
        };
      }

      const duplicateEmail = snapshot.employees.some(
        (e) => e.emp_email.toLowerCase() === email
      );
      if (duplicateEmail) {
        return {
          ok: false,
          code: "DUPLICATE_EMAIL",
          message: `Email "${email}" is already assigned to another staff record.`,
        };
      }

      const matchedUnit = snapshot.orgUnits.find(
        (u) => u.ou_id === input.emp_ou_id
      );
      if (!matchedUnit) {
        return {
          ok: false,
          code: "404_OU_NOT_FOUND",
          message: "Select an active organization unit.",
        };
      }

      const newEmpId = nextSequentialId(
        "emp",
        snapshot.employees.map((e) => e.emp_id)
      );
      const newMemId = nextSequentialId(
        "mem",
        snapshot.memberships.map((m) => m.mem_id)
      );

      if (input.emp_reports_to_emp_id) {
        const cycleCheck = detectReportingCycle(
          snapshot.employees,
          newEmpId,
          input.emp_reports_to_emp_id
        );
        if (!cycleCheck.ok) {
          return {
            ok: false,
            code: cycleCheck.code,
            message: cycleCheck.message,
          };
        }
      }

      const newEmployee: WorkspaceEmployee = {
        emp_id: newEmpId,
        emp_org_id: snapshot.organization.org_id,
        emp_code: empCode,
        emp_legal_full_name: legalName,
        emp_job_title: jobTitle,
        emp_email: email,
        emp_ou_id: input.emp_ou_id,
        emp_reports_to_emp_id: input.emp_reports_to_emp_id,
        emp_employment_type: input.emp_employment_type,
        emp_lifecycle_status: "ACTIVE",
        is_attendance_tracked: input.is_attendance_tracked,
      };

      const newMembership: WorkspaceMembership = {
        mem_id: newMemId,
        mem_org_id: snapshot.organization.org_id,
        mem_emp_id: newEmpId,
        mem_primary_grp_code: "EMPLOYEE",
        mem_status: "ACTIVE",
        mem_aal2_verified: false,
      };

      setSnapshot((prev) => ({
        ...prev,
        employees: [...prev.employees, newEmployee],
        memberships: [...prev.memberships, newMembership],
      }));

      return {
        ok: true,
        message: `Added ${legalName} (${empCode}) to ${matchedUnit.ou_name}.`,
      };
    },
    [
      snapshot.domainRecord.dmn_hostname,
      snapshot.emailPolicy.pol_email_mode,
      snapshot.employees,
      snapshot.entitlements.ent_seat_cap,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const commitBulkCsvEmployees = React.useCallback(
    (csvText: string): BulkCsvCommitResult => {
      const validation = validateBulkCsvRows(csvText, {
        units: snapshot.orgUnits,
        existingEmployees: snapshot.employees,
        emailPolicy: snapshot.emailPolicy.pol_email_mode,
        verifiedDomain: snapshot.domainRecord.dmn_hostname,
      });

      if (!snapshot.entitlements.ent_capabilities.bulk_csv_import) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          committedCount: 0,
          validation,
          message:
            "Bulk CSV import is not enabled on your current organization entitlements.",
        };
      }

      if (!validation.ok) {
        return {
          ok: false,
          code: "CSV_VALIDATION_FAILED",
          committedCount: 0,
          validation,
          message: `Import blocked: ${validation.errors.length} validation ${validation.errors.length === 1 ? "error" : "errors"} found. Zero rows were committed.`,
        };
      }

      const activeCount = snapshot.employees.filter(
        (e) => e.emp_lifecycle_status === "ACTIVE"
      ).length;
      if (
        activeCount + validation.validRows.length >
        snapshot.entitlements.ent_seat_cap
      ) {
        return {
          ok: false,
          code: "ENTITLEMENT_SEAT_CAP_REACHED",
          committedCount: 0,
          validation,
          message: `Import blocked: adding ${validation.validRows.length} staff exceeds seat capacity (${activeCount}/${snapshot.entitlements.ent_seat_cap}). Zero rows were committed.`,
        };
      }

      const existingEmpIds = snapshot.employees.map((e) => e.emp_id);
      const existingMemIds = snapshot.memberships.map((m) => m.mem_id);
      const codeToEmpId = new Map<string, string>(
        snapshot.employees.map((e) => [e.emp_code.toLowerCase(), e.emp_id])
      );

      // Pre-allocate sequential IDs for all batch rows so intra-batch `reports_to_code` resolves cleanly
      const allocatedIds: {
        readonly empId: string;
        readonly memId: string;
      }[] = [];

      const rollingEmpIds = [...existingEmpIds];
      const rollingMemIds = [...existingMemIds];

      for (const row of validation.validRows) {
        const empId = nextSequentialId("emp", rollingEmpIds);
        const memId = nextSequentialId("mem", rollingMemIds);
        rollingEmpIds.push(empId);
        rollingMemIds.push(memId);
        codeToEmpId.set(row.employee_code.toLowerCase(), empId);
        allocatedIds.push({ empId, memId });
      }

      const createdEmployees: WorkspaceEmployee[] = validation.validRows.map(
        (row, idx) => ({
          emp_id: allocatedIds[idx].empId,
          emp_org_id: snapshot.organization.org_id,
          emp_code: row.employee_code,
          emp_legal_full_name: row.legal_full_name,
          emp_job_title: row.job_title,
          emp_email: row.email,
          emp_ou_id: row.resolved_ou_id,
          emp_reports_to_emp_id: row.reports_to_code
            ? (codeToEmpId.get(row.reports_to_code.toLowerCase()) ?? null)
            : null,
          emp_employment_type: "REGULAR",
          emp_lifecycle_status: "ACTIVE",
          is_attendance_tracked: true,
        })
      );

      const createdMemberships: WorkspaceMembership[] =
        validation.validRows.map((_, idx) => ({
          mem_id: allocatedIds[idx].memId,
          mem_org_id: snapshot.organization.org_id,
          mem_emp_id: allocatedIds[idx].empId,
          mem_primary_grp_code: "EMPLOYEE",
          mem_status: "ACTIVE",
          mem_aal2_verified: false,
        }));

      setSnapshot((prev) => ({
        ...prev,
        employees: [...prev.employees, ...createdEmployees],
        memberships: [...prev.memberships, ...createdMemberships],
      }));

      return {
        ok: true,
        committedCount: createdEmployees.length,
        validation,
        message: `Atomically imported ${createdEmployees.length} active staff ${createdEmployees.length === 1 ? "record" : "records"} into the roster.`,
      };
    },
    [
      snapshot.domainRecord.dmn_hostname,
      snapshot.emailPolicy.pol_email_mode,
      snapshot.employees,
      snapshot.entitlements.ent_capabilities.bulk_csv_import,
      snapshot.entitlements.ent_seat_cap,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const reassignEmployeeManager = React.useCallback(
    (
      empId: string,
      proposedManagerEmpId: string | null
    ): WorkspaceActionResult => {
      const target = snapshot.employees.find((e) => e.emp_id === empId);
      if (!target || target.emp_lifecycle_status !== "ACTIVE") {
        return {
          ok: false,
          code: "404_EMPLOYEE_INACTIVE",
          message: "Active employee record could not be found.",
        };
      }

      const cycleCheck = detectReportingCycle(
        snapshot.employees,
        empId,
        proposedManagerEmpId
      );
      if (!cycleCheck.ok) {
        return {
          ok: false,
          code: cycleCheck.code,
          message: cycleCheck.message,
        };
      }

      const managerName = proposedManagerEmpId
        ? snapshot.employees.find((e) => e.emp_id === proposedManagerEmpId)
            ?.emp_legal_full_name ?? proposedManagerEmpId
        : "Top-level (no manager)";

      setSnapshot((prev) => ({
        ...prev,
        employees: prev.employees.map((emp) =>
          emp.emp_id === empId
            ? { ...emp, emp_reports_to_emp_id: proposedManagerEmpId }
            : emp
        ),
      }));

      return {
        ok: true,
        message: `Updated reporting manager for ${target.emp_legal_full_name} to ${managerName}.`,
      };
    },
    [snapshot.employees]
  );

  const toggleEmployeeAttendanceTracked = React.useCallback(
    (empId: string): WorkspaceActionResult => {
      const target = snapshot.employees.find((e) => e.emp_id === empId);
      if (!target) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Employee record could not be found.",
        };
      }

      const nextTracked = !target.is_attendance_tracked;
      setSnapshot((prev) => ({
        ...prev,
        employees: prev.employees.map((emp) =>
          emp.emp_id === empId
            ? { ...emp, is_attendance_tracked: nextTracked }
            : emp
        ),
      }));

      return {
        ok: true,
        message: nextTracked
          ? `Enabled shift & break attendance tracking for ${target.emp_legal_full_name}.`
          : `Set ${target.emp_legal_full_name} to attendance-exempt (executive / non-tracked).`,
      };
    },
    [snapshot.employees]
  );

  const offboardEmployee = React.useCallback(
    (
      empId: string,
      replacementManagerEmpId: string | null
    ): WorkspaceActionResult => {
      const targetEmp = snapshot.employees.find((e) => e.emp_id === empId);
      if (!targetEmp || targetEmp.emp_lifecycle_status !== "ACTIVE") {
        return {
          ok: false,
          code: "404_EMPLOYEE_INACTIVE",
          message: "Employee is already separated or could not be found.",
        };
      }

      const targetMembership = snapshot.memberships.find(
        (m) => m.mem_emp_id === empId
      );

      // Step 1: Multi-Owner Continuity Guard (409)
      if (targetMembership) {
        const ownerGuard = canRemoveOrDemoteOwner(
          snapshot.memberships,
          targetMembership.mem_id
        );
        if (!ownerGuard.ok) {
          return {
            ok: false,
            code: ownerGuard.code,
            message: ownerGuard.message,
          };
        }
      }

      // Step 2: Check direct active reports & validate replacement manager
      const directReports = snapshot.employees.filter(
        (e) =>
          e.emp_lifecycle_status === "ACTIVE" &&
          e.emp_reports_to_emp_id === empId
      );

      if (directReports.length > 0) {
        if (!replacementManagerEmpId) {
          return {
            ok: false,
            code: "422_REPLACEMENT_MANAGER_REQUIRED",
            message: `Select a replacement manager to re-parent ${directReports.length} direct ${directReports.length === 1 ? "report" : "reports"} before offboarding ${targetEmp.emp_legal_full_name}.`,
          };
        }

        if (replacementManagerEmpId === empId) {
          return {
            ok: false,
            code: "422_REPORTING_CYCLE",
            message:
              "Replacement manager cannot be the employee being offboarded.",
          };
        }

        for (const report of directReports) {
          const cycleCheck = detectReportingCycle(
            snapshot.employees,
            report.emp_id,
            replacementManagerEmpId
          );
          if (!cycleCheck.ok) {
            return {
              ok: false,
              code: cycleCheck.code,
              message: `Re-parenting ${report.emp_legal_full_name} failed: ${cycleCheck.message}`,
            };
          }
        }
      }

      const replacementManagerName = replacementManagerEmpId
        ? snapshot.employees.find((e) => e.emp_id === replacementManagerEmpId)
            ?.emp_legal_full_name ?? replacementManagerEmpId
        : null;

      const strippedScopeCount = targetMembership
        ? snapshot.memberGroupScopes.filter(
            (s) => s.mgs_mem_id === targetMembership.mem_id
          ).length
        : 0;

      // Steps 3 & 4: Atomic soft-deactivation, re-parenting, scope stripping & session revocation
      setSnapshot((prev) => ({
        ...prev,
        employees: prev.employees.map((emp) => {
          if (emp.emp_id === empId) {
            return {
              ...emp,
              emp_lifecycle_status: "SEPARATED",
              emp_reports_to_emp_id: null,
              is_attendance_tracked: false,
            };
          }
          if (
            emp.emp_lifecycle_status === "ACTIVE" &&
            emp.emp_reports_to_emp_id === empId
          ) {
            return {
              ...emp,
              emp_reports_to_emp_id: replacementManagerEmpId,
            };
          }
          return emp;
        }),
        memberships: prev.memberships.map((mem) =>
          mem.mem_emp_id === empId
            ? {
                ...mem,
                mem_status: "TERMINATED",
                mem_aal2_verified: false,
              }
            : mem
        ),
        memberGroupScopes: targetMembership
          ? prev.memberGroupScopes.filter(
              (scope) => scope.mgs_mem_id !== targetMembership.mem_id
            )
          : prev.memberGroupScopes,
        sessionRevocationCount: prev.sessionRevocationCount + 1,
      }));

      const reparentText =
        directReports.length > 0 && replacementManagerName
          ? ` Re-parented ${directReports.length} direct ${directReports.length === 1 ? "report" : "reports"} to ${replacementManagerName}.`
          : "";

      const scopeText =
        strippedScopeCount > 0
          ? ` Stripped ${strippedScopeCount} delegated ${strippedScopeCount === 1 ? "scope" : "scopes"}.`
          : "";

      return {
        ok: true,
        message: `Offboarding complete for ${targetEmp.emp_legal_full_name}: membership set to TERMINATED, lifecycle set to SEPARATED (preserved for compliance), active sessions immediately revoked.${reparentText}${scopeText}`,
      };
    },
    [snapshot.employees, snapshot.memberGroupScopes, snapshot.memberships]
  );

  const resetWorkspaceState = React.useCallback(() => {
    setSnapshot(createInitialWorkspaceOrgSnapshot());
  }, []);

  const value = React.useMemo<WorkspaceStateContextValue>(
    () => ({
      organization: snapshot.organization,
      emailPolicy: snapshot.emailPolicy,
      domainRecord: snapshot.domainRecord,
      shiftPolicy: snapshot.shiftPolicy,
      entitlements: snapshot.entitlements,
      orgUnits: snapshot.orgUnits,
      permissionGroups: snapshot.permissionGroups,
      memberships: snapshot.memberships,
      memberGroupScopes: snapshot.memberGroupScopes,
      employees: snapshot.employees,
      actorMemId: snapshot.actorMemId,
      actorRank,
      sessionRevocationCount: snapshot.sessionRevocationCount,
      applySetupConfiguration,
      addOrgUnit,
      renameOrgUnitById,
      archiveOrgUnit,
      createCustomGroup,
      assignDelegatedScope,
      revokeDelegatedScope,
      promoteToCoOwner,
      demoteOrRemoveOwner,
      updateEmailPolicyAndDomain,
      addEmployee,
      commitBulkCsvEmployees,
      reassignEmployeeManager,
      toggleEmployeeAttendanceTracked,
      offboardEmployee,
      resetWorkspaceState,
    }),
    [
      snapshot,
      actorRank,
      applySetupConfiguration,
      addOrgUnit,
      renameOrgUnitById,
      archiveOrgUnit,
      createCustomGroup,
      assignDelegatedScope,
      revokeDelegatedScope,
      promoteToCoOwner,
      demoteOrRemoveOwner,
      updateEmailPolicyAndDomain,
      addEmployee,
      commitBulkCsvEmployees,
      reassignEmployeeManager,
      toggleEmployeeAttendanceTracked,
      offboardEmployee,
      resetWorkspaceState,
    ]
  );

  return (
    <WorkspaceStateContext.Provider value={value}>
      {children}
    </WorkspaceStateContext.Provider>
  );
}

export function useWorkspaceState(): WorkspaceStateContextValue {
  const ctx = React.useContext(WorkspaceStateContext);
  if (!ctx) {
    throw new Error(
      "useWorkspaceState must be used within a WorkspaceStateProvider."
    );
  }
  return ctx;
}
