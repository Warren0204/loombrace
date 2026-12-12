"use client";

import * as React from "react";
import {
  formatMinutesToLocalTime,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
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
  createInitialWorkspaceOperationsState,
  type DtrExceptionType,
  type PayrollPayPeriod,
  type RealtimeConnectionMode,
  type WebhookProvider,
  type WebhookSubscribedEvent,
  type WorkspaceAttendancePresence,
  type WorkspaceDtrException,
  type WorkspaceDtrSummaryRow,
  type WorkspaceOperationsState,
  type WorkspaceOutboxJob,
  type WorkspaceWebhookConfig,
} from "@/lib/fixtures/workspace-operations";
import {
  createInitialWorkspaceSelfServiceState,
  type WorkspaceSelfDocument,
  type WorkspaceSelfServiceState,
} from "@/lib/fixtures/workspace-self-service";
import {
  createInitialWorkspaceOrgSnapshot,
  type EmploymentType,
  type ShiftPromptMode,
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
  buildSpiStrippedPresenceDto,
  evaluateWorkspaceShiftGuardrails,
  validateWebhookEndpoint,
  type OperationalPresenceStatus,
  type WebhookPresenceEventType,
} from "@/lib/workspace/operations-engine";
import {
  createInitialWorkspaceTeamFloorState,
  type ProbationFinalOutcome,
  type ProbationManagerRecommendation,
  type WorkspaceOnboardingReadiness,
  type WorkspaceProbationMilestone,
  type WorkspaceProbationPlan,
  type WorkspaceTeamFloorState,
  type WorkspaceTeamShiftSchedule,
} from "@/lib/fixtures/workspace-team";
import {
  evaluateProbationFinalOutcomeAuth,
  evaluateProbationRecommendationAuth,
  evaluateTeamDtrResolution,
  evaluateTeamShiftSchedule,
  getSwitchableWorkspaceMembers,
  isEmployeeInReportingTree,
  resolveActiveMemberContext,
  type ActiveMemberContext,
  type SwitchableWorkspaceMember,
} from "@/lib/workspace/team-access";
import {
  buildTier1CertificateOfCompletion,
  evaluateSelfPresencePunch,
  validateProbationAcknowledgment,
  validateSelfDocumentUpload,
  validateSelfDtrCorrectionSubmission,
  validateTier1EsignSubmission,
  type SelfPresencePunchAction,
} from "@/lib/workspace/self-service";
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

export type PresenceTransitionAction =
  | "START_SHORT_BREAK"
  | "START_MEAL_BREAK"
  | "BACK_TO_WORK"
  | "FLAG_OVERBREAK";

export interface UpdateShiftPolicyInput {
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly pol_prompt_mode: ShiftPromptMode;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
  readonly sec7Authorized: boolean;
  readonly shf_sec7_exception_reason: Sec7ExceptionCode;
}

export interface UpdateWebhookConfigInput {
  readonly pol_webhook_provider: WebhookProvider;
  readonly pol_webhook_url: string;
  readonly pol_webhook_enabled: boolean;
  readonly pol_webhook_events: Readonly<Record<WebhookSubscribedEvent, boolean>>;
}

export interface ResolveDtrExceptionInput {
  readonly excId: string;
  readonly decision: "APPROVED" | "REJECTED";
  readonly resolutionNote: string;
  readonly actingMemId?: string;
}

export interface SaveTeamShiftScheduleInput {
  readonly empId: string;
  readonly shiftDate: string;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly brk1_start_offset_mins: number;
  readonly brk1_duration_mins: number;
  readonly brk1_requested_is_paid?: boolean;
  readonly meal_start_offset_mins: number;
  readonly meal_duration_mins: number;
  readonly meal_requested_is_paid?: boolean;
  readonly sec7_exception_reason: Sec7ExceptionCode;
  readonly brk2_start_offset_mins: number;
  readonly brk2_duration_mins: number;
  readonly brk2_requested_is_paid?: boolean;
}

export interface SubmitProbationRecommendationInput {
  readonly pplId: string;
  readonly recommendation: ProbationManagerRecommendation;
  readonly supervisorNotes: string;
}

export interface FinalizeProbationOutcomeInput {
  readonly pplId: string;
  readonly finalOutcome: ProbationFinalOutcome;
}

export interface SubmitSelfDtrExceptionInput {
  readonly shiftDate: string;
  readonly excType: DtrExceptionType;
  readonly requestedAdjustment: string;
}

export interface UploadSelfDocumentInput {
  readonly docId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fileBytes: number;
}

export interface ExecuteSelfTier1EsignInput {
  readonly docId: string;
  readonly consentChecked: boolean;
  readonly typedSignature: string;
}

export interface AcknowledgeOwnProbationInput {
  readonly pplId: string;
  readonly consentChecked: boolean;
  readonly typedSignature: string;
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
  readonly activeMember: ActiveMemberContext;
  readonly switchableMembers: readonly SwitchableWorkspaceMember[];
  readonly sessionRevocationCount: number;
  readonly presenceRecords: readonly WorkspaceAttendancePresence[];
  readonly realtimeMode: RealtimeConnectionMode;
  readonly webhookConfig: WorkspaceWebhookConfig;
  readonly outboxJobs: readonly WorkspaceOutboxJob[];
  readonly dtrExceptions: readonly WorkspaceDtrException[];
  readonly payPeriods: readonly PayrollPayPeriod[];
  readonly dtrSummaryRows: readonly WorkspaceDtrSummaryRow[];
  readonly teamShiftSchedules: readonly WorkspaceTeamShiftSchedule[];
  readonly onboardingReadiness: readonly WorkspaceOnboardingReadiness[];
  readonly probationPlans: readonly WorkspaceProbationPlan[];
  readonly probationMilestones: readonly WorkspaceProbationMilestone[];
  readonly selfServiceDocuments: readonly WorkspaceSelfDocument[];
  readonly switchActiveMember: (memId: string) => WorkspaceActionResult;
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
  readonly updateShiftPolicy: (
    input: UpdateShiftPolicyInput
  ) => WorkspaceActionResult;
  readonly simulatePresenceTransition: (
    empId: string,
    action: PresenceTransitionAction
  ) => WorkspaceActionResult;
  readonly toggleRealtimeMode: () => WorkspaceActionResult;
  readonly updateWebhookConfig: (
    input: UpdateWebhookConfigInput
  ) => WorkspaceActionResult;
  readonly dispatchTestWebhook: (override?: {
    readonly pol_webhook_url?: string;
    readonly pol_webhook_provider?: WebhookProvider;
  }) => WorkspaceActionResult;
  readonly resolveDtrException: (
    input: ResolveDtrExceptionInput
  ) => WorkspaceActionResult;
  readonly saveTeamShiftSchedule: (
    input: SaveTeamShiftScheduleInput
  ) => WorkspaceActionResult;
  readonly submitProbationRecommendation: (
    input: SubmitProbationRecommendationInput
  ) => WorkspaceActionResult;
  readonly finalizeProbationOutcome: (
    input: FinalizeProbationOutcomeInput
  ) => WorkspaceActionResult;
  readonly submitSelfPresencePunch: (
    action: SelfPresencePunchAction
  ) => WorkspaceActionResult;
  readonly submitSelfDtrException: (
    input: SubmitSelfDtrExceptionInput
  ) => WorkspaceActionResult;
  readonly uploadSelfDocumentMetadata: (
    input: UploadSelfDocumentInput
  ) => WorkspaceActionResult;
  readonly executeSelfTier1Esign: (
    input: ExecuteSelfTier1EsignInput
  ) => WorkspaceActionResult;
  readonly acknowledgeOwnProbationEvaluation: (
    input: AcknowledgeOwnProbationInput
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
  const [operations, setOperations] = React.useState<WorkspaceOperationsState>(
    () => createInitialWorkspaceOperationsState()
  );
  const [teamFloor, setTeamFloor] = React.useState<WorkspaceTeamFloorState>(
    () => createInitialWorkspaceTeamFloorState()
  );
  const [selfService, setSelfService] =
    React.useState<WorkspaceSelfServiceState>(() =>
      createInitialWorkspaceSelfServiceState()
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

  const activeMember = React.useMemo(
    () =>
      resolveActiveMemberContext({
        actorMemId: snapshot.actorMemId,
        memberships: snapshot.memberships,
        employees: snapshot.employees,
        permissionGroups: snapshot.permissionGroups,
        memberGroupScopes: snapshot.memberGroupScopes,
        orgUnits: snapshot.orgUnits,
      }),
    [
      snapshot.actorMemId,
      snapshot.employees,
      snapshot.memberGroupScopes,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.permissionGroups,
    ]
  );

  const switchableMembers = React.useMemo(
    () =>
      getSwitchableWorkspaceMembers({
        memberships: snapshot.memberships,
        employees: snapshot.employees,
        permissionGroups: snapshot.permissionGroups,
      }),
    [snapshot.employees, snapshot.memberships, snapshot.permissionGroups]
  );

  const switchActiveMember = React.useCallback(
    (memId: string): WorkspaceActionResult => {
      const target = snapshot.memberships.find(
        (m) => m.mem_id === memId && m.mem_status === "ACTIVE"
      );
      if (!target) {
        return {
          ok: false,
          code: "404_MEMBER_NOT_FOUND",
          message: "Selected workspace member is inactive or could not be found.",
        };
      }

      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === target.mem_emp_id
      );

      setSnapshot((prev) => ({
        ...prev,
        actorMemId: target.mem_id,
      }));

      return {
        ok: true,
        message: `Switched active workspace member to ${targetEmp?.emp_legal_full_name ?? target.mem_id} (${target.mem_primary_grp_code}).`,
      };
    },
    [snapshot.employees, snapshot.memberships]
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
          pol_prompt_mode: prev.shiftPolicy.pol_prompt_mode,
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

  const updateShiftPolicy = React.useCallback(
    (input: UpdateShiftPolicyInput): WorkspaceActionResult => {
      const cleanedName = input.shf_name.trim();
      if (cleanedName.length < 2) {
        return {
          ok: false,
          code: "INVALID_SHIFT_NAME",
          message: "Enter a shift template name of at least 2 characters.",
        };
      }

      const evaluation = evaluateWorkspaceShiftGuardrails({
        shiftStartLocal: input.shf_start_local,
        shiftEndLocal: input.shf_end_local,
        ianaTimezone: snapshot.organization.org_default_timezone,
        mealDurationMins: input.shf_meal_duration_mins,
        mealStartOffsetMins: input.shf_meal_start_offset_mins,
        shortBreakDurationMins: input.shf_short_break_duration_mins,
        sec7Authorized: input.sec7Authorized,
        sec7ExceptionReason: input.shf_sec7_exception_reason,
        actorGroup: "ORG_OWNER",
      });

      if (!evaluation.mealValidation.allowed) {
        return {
          ok: false,
          code: evaluation.mealValidation.code,
          message: evaluation.mealValidation.summary,
        };
      }

      if (!evaluation.shortBreakValidation.allowed) {
        return {
          ok: false,
          code: evaluation.shortBreakValidation.code,
          message: evaluation.shortBreakValidation.summary,
        };
      }

      const resolvedMealIsPaid = evaluation.mealValidation.isPaid === true;

      setSnapshot((prev) => ({
        ...prev,
        shiftPolicy: {
          shf_name: cleanedName,
          shf_start_local: input.shf_start_local,
          shf_end_local: input.shf_end_local,
          shf_meal_duration_mins: input.shf_meal_duration_mins,
          shf_meal_start_offset_mins: input.shf_meal_start_offset_mins,
          shf_short_break_duration_mins: input.shf_short_break_duration_mins,
          shf_meal_is_paid: resolvedMealIsPaid,
          shf_sec7_exception_reason: input.sec7Authorized
            ? input.shf_sec7_exception_reason
            : "NONE",
          pol_prompt_mode: input.pol_prompt_mode,
        },
      }));

      return {
        ok: true,
        message: `Saved active shift policy "${cleanedName}" (${evaluation.nsd.shiftWindowLocal}, ${input.pol_prompt_mode} mode, ${evaluation.nsd.netPayableNsdMins}m payable NSD). Dashboard shift metrics synced.`,
      };
    },
    [snapshot.organization.org_default_timezone]
  );

  const simulatePresenceTransition = React.useCallback(
    (
      empId: string,
      action: PresenceTransitionAction
    ): WorkspaceActionResult => {
      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === empId && e.emp_lifecycle_status === "ACTIVE"
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Active employee record could not be found.",
        };
      }

      if (!targetEmp.is_attendance_tracked) {
        return {
          ok: false,
          code: "EMPLOYEE_ATTENDANCE_EXEMPT",
          message: `${targetEmp.emp_legal_full_name} is marked exempt from attendance tracking (is_attendance_tracked: false).`,
        };
      }

      if (
        !activeMember.isGlobalPreview &&
        !isEmployeeInReportingTree(activeMember, empId, snapshot.employees, {
          includeSelf: false,
          allowGlobalPreview: false,
        })
      ) {
        return {
          ok: false,
          code: "403_OUT_OF_REPORTING_TREE",
          message: `403 Forbidden: ${targetEmp.emp_legal_full_name} is outside your recursive reporting tree.`,
        };
      }

      const existingRecord = operations.presenceRecords.find(
        (rec) => rec.att_emp_id === empId
      );
      const unitName =
        snapshot.orgUnits.find((u) => u.ou_id === targetEmp.emp_ou_id)
          ?.ou_name ?? "Headquarters";

      const nowUtc = new Date().toISOString();
      const baseMinutes = 570; // Deterministic 09:30 local anchor for return projection
      const shortBreakMins = snapshot.shiftPolicy.shf_short_break_duration_mins;
      const mealMins = snapshot.shiftPolicy.shf_meal_duration_mins;

      let nextStatus: OperationalPresenceStatus = "WORKING";
      let expectedReturnLocal: string | null = null;
      let overbreakMins = 0;
      let nextBreakType: WorkspaceAttendancePresence["brk_type"] = null;
      let nextPlannedMins: number | null = null;
      let nextBreakId: string | null = null;
      let webhookEventType: WebhookSubscribedEvent = "BACK_TO_WORK";
      let transitionLabel = "Back to Work";

      const existingBreakIds = operations.presenceRecords
        .map((r) => r.brk_active_id)
        .filter((id): id is string => id !== null);

      if (action === "START_SHORT_BREAK") {
        nextStatus = "ON_SHORT_BREAK";
        expectedReturnLocal = formatMinutesToLocalTime(
          baseMinutes + shortBreakMins
        );
        nextBreakType = "SHORT_BREAK_PAID";
        nextPlannedMins = shortBreakMins;
        nextBreakId = nextSequentialId("brk", existingBreakIds);
        webhookEventType = "BREAK_STARTED";
        transitionLabel = `Started ${shortBreakMins}m Paid Short Break (Back ${expectedReturnLocal})`;
      } else if (action === "START_MEAL_BREAK") {
        nextStatus = "ON_MEAL_BREAK";
        expectedReturnLocal = formatMinutesToLocalTime(baseMinutes + mealMins);
        nextBreakType = snapshot.shiftPolicy.shf_meal_is_paid
          ? "MEAL_SHORTENED_PAID"
          : "MEAL_REGULAR_UNPAID";
        nextPlannedMins = mealMins;
        nextBreakId = nextSequentialId("brk", existingBreakIds);
        webhookEventType = "BREAK_STARTED";
        transitionLabel = `Started ${mealMins}m Meal Break (Back ${expectedReturnLocal})`;
      } else if (action === "FLAG_OVERBREAK") {
        nextStatus = "OVERBREAK";
        expectedReturnLocal =
          existingRecord?.att_expected_return_local ??
          formatMinutesToLocalTime(baseMinutes + shortBreakMins);
        overbreakMins = (existingRecord?.att_overbreak_mins ?? 0) > 0
          ? (existingRecord?.att_overbreak_mins ?? 0) + 5
          : 6;
        nextBreakType = existingRecord?.brk_type ?? "SHORT_BREAK_PAID";
        nextPlannedMins = existingRecord?.brk_planned_mins ?? shortBreakMins;
        nextBreakId =
          existingRecord?.brk_active_id ??
          nextSequentialId("brk", existingBreakIds);
        webhookEventType = "OVERBREAK_ALERT";
        transitionLabel = `Flagged Overbreak (+${overbreakMins}m, coaching alert only — non-deductible)`;
      } else {
        nextStatus = "WORKING";
        expectedReturnLocal = null;
        overbreakMins = 0;
        nextBreakType = null;
        nextPlannedMins = null;
        nextBreakId = null;
        webhookEventType = "BACK_TO_WORK";
        transitionLabel = "Returned to Working status";
      }

      const nextRecord: WorkspaceAttendancePresence = existingRecord
        ? {
            ...existingRecord,
            att_presence_status: nextStatus,
            att_expected_return_local: expectedReturnLocal,
            att_overbreak_mins: overbreakMins,
            brk_active_id: nextBreakId,
            brk_type: nextBreakType,
            brk_planned_mins: nextPlannedMins,
            att_last_updated_utc: nowUtc,
          }
        : {
            att_id: nextSequentialId(
              "att",
              operations.presenceRecords.map((r) => r.att_id)
            ),
            att_org_id: snapshot.organization.org_id,
            att_emp_id: empId,
            shf_id: "shf-active-001",
            shf_label: `${snapshot.shiftPolicy.shf_name} (${snapshot.shiftPolicy.shf_start_local}–${snapshot.shiftPolicy.shf_end_local})`,
            att_shift_date: "2026-12-12",
            att_iana_timezone: snapshot.organization.org_default_timezone,
            att_presence_status: nextStatus,
            att_expected_return_local: expectedReturnLocal,
            att_overbreak_mins: overbreakMins,
            brk_active_id: nextBreakId,
            brk_type: nextBreakType,
            brk_planned_mins: nextPlannedMins,
            att_last_updated_utc: nowUtc,
          };

      const endpointCheck = validateWebhookEndpoint(
        operations.webhookConfig.pol_webhook_url
      );
      const shouldDispatchWebhook =
        snapshot.entitlements.ent_can_use_webhooks &&
        operations.webhookConfig.pol_webhook_enabled &&
        operations.webhookConfig.pol_webhook_events[webhookEventType] &&
        endpointCheck.ok;

      let createdOutboxJob: WorkspaceOutboxJob | null = null;
      if (shouldDispatchWebhook && endpointCheck.ok) {
        const dto = buildSpiStrippedPresenceDto(
          {
            eventType: webhookEventType,
            displayName: targetEmp.emp_legal_full_name,
            presenceStatus: nextStatus,
            expectedReturnTime: expectedReturnLocal,
            shiftDate: nextRecord.att_shift_date,
            emittedAtUtc: nowUtc,
          },
          unitName
        );

        const nextObxId = nextSequentialId(
          "obx",
          operations.outboxJobs.map((job) => job.obx_id)
        );
        createdOutboxJob = {
          obx_id: nextObxId,
          obx_org_id: snapshot.organization.org_id,
          obx_provider: operations.webhookConfig.pol_webhook_provider,
          obx_endpoint_host: endpointCheck.hostname,
          obx_event_type: webhookEventType,
          obx_status: "DELIVERED",
          obx_payload_json: JSON.stringify(dto, null, 2),
          obx_created_at: nowUtc,
        };
      }

      setOperations((prev) => ({
        ...prev,
        presenceRecords: existingRecord
          ? prev.presenceRecords.map((rec) =>
              rec.att_emp_id === empId ? nextRecord : rec
            )
          : [...prev.presenceRecords, nextRecord],
        outboxJobs: createdOutboxJob
          ? [createdOutboxJob, ...prev.outboxJobs]
          : prev.outboxJobs,
      }));

      const webhookSuffix = createdOutboxJob
        ? ` Dispatched SPI-stripped ${createdOutboxJob.obx_event_type} event (${createdOutboxJob.obx_id}).`
        : "";

      return {
        ok: true,
        message: `${targetEmp.emp_legal_full_name}: ${transitionLabel}.${webhookSuffix}`,
      };
    },
    [
      activeMember,
      operations.outboxJobs,
      operations.presenceRecords,
      operations.webhookConfig,
      snapshot.employees,
      snapshot.entitlements.ent_can_use_webhooks,
      snapshot.orgUnits,
      snapshot.organization.org_default_timezone,
      snapshot.organization.org_id,
      snapshot.shiftPolicy.shf_end_local,
      snapshot.shiftPolicy.shf_meal_duration_mins,
      snapshot.shiftPolicy.shf_meal_is_paid,
      snapshot.shiftPolicy.shf_name,
      snapshot.shiftPolicy.shf_short_break_duration_mins,
      snapshot.shiftPolicy.shf_start_local,
    ]
  );

  const toggleRealtimeMode = React.useCallback((): WorkspaceActionResult => {
    const nextMode: RealtimeConnectionMode =
      operations.realtimeMode === "ABLY_WSS" ? "DB_POLLING_30S" : "ABLY_WSS";

    setOperations((prev) => ({
      ...prev,
      realtimeMode: nextMode,
    }));

    return {
      ok: true,
      message:
        nextMode === "ABLY_WSS"
          ? "Presence transport switched to Realtime: Ably WSS."
          : "Presence transport switched to 30s DB Polling Fallback for resilience.",
    };
  }, [operations.realtimeMode]);

  const updateWebhookConfig = React.useCallback(
    (input: UpdateWebhookConfigInput): WorkspaceActionResult => {
      if (!snapshot.entitlements.ent_can_use_webhooks) {
        return {
          ok: false,
          code: "ENTITLEMENT_WEBHOOKS_DISABLED",
          message:
            "Outbound chat webhooks are not enabled on your current organization entitlements.",
        };
      }

      const check = validateWebhookEndpoint(input.pol_webhook_url);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      setOperations((prev) => ({
        ...prev,
        webhookConfig: {
          ...prev.webhookConfig,
          pol_webhook_provider: input.pol_webhook_provider,
          pol_webhook_url: check.normalizedUrl,
          pol_webhook_enabled: input.pol_webhook_enabled,
          pol_webhook_events: {
            BREAK_STARTED: input.pol_webhook_events.BREAK_STARTED,
            BACK_TO_WORK: input.pol_webhook_events.BACK_TO_WORK,
            OVERBREAK_ALERT: input.pol_webhook_events.OVERBREAK_ALERT,
          },
        },
      }));

      const providerLabel =
        input.pol_webhook_provider === "MS_TEAMS" ? "MS Teams" : "Slack";

      return {
        ok: true,
        message: `Saved ${providerLabel} webhook policy (${check.hostname}, ${input.pol_webhook_enabled ? "enabled" : "paused"}).`,
      };
    },
    [snapshot.entitlements.ent_can_use_webhooks]
  );

  const dispatchTestWebhook = React.useCallback(
    (override?: {
      readonly pol_webhook_url?: string;
      readonly pol_webhook_provider?: WebhookProvider;
    }): WorkspaceActionResult => {
      if (!snapshot.entitlements.ent_can_use_webhooks) {
        return {
          ok: false,
          code: "ENTITLEMENT_WEBHOOKS_DISABLED",
          message:
            "Outbound chat webhooks are not enabled on your current organization entitlements.",
        };
      }

      const targetUrl =
        override?.pol_webhook_url ?? operations.webhookConfig.pol_webhook_url;
      const targetProvider =
        override?.pol_webhook_provider ??
        operations.webhookConfig.pol_webhook_provider;

      const check = validateWebhookEndpoint(targetUrl);
      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const eventType: WebhookPresenceEventType = "WEBHOOK_TEST_PING";
      const dto = buildSpiStrippedPresenceDto(
        {
          eventType,
          displayName: "Operations Floor Test Ping",
          presenceStatus: "WORKING",
          expectedReturnTime: null,
          shiftDate: "2026-12-12",
          emittedAtUtc: nowUtc,
        },
        "Operations Division"
      );

      const nextObxId = nextSequentialId(
        "obx",
        operations.outboxJobs.map((job) => job.obx_id)
      );

      const testJob: WorkspaceOutboxJob = {
        obx_id: nextObxId,
        obx_org_id: snapshot.organization.org_id,
        obx_provider: targetProvider,
        obx_endpoint_host: check.hostname,
        obx_event_type: eventType,
        obx_status: "DELIVERED",
        obx_payload_json: JSON.stringify(dto, null, 2),
        obx_created_at: nowUtc,
      };

      setOperations((prev) => ({
        ...prev,
        outboxJobs: [testJob, ...prev.outboxJobs],
      }));

      return {
        ok: true,
        message: `Dispatched SPI-stripped test webhook (${nextObxId}) to ${check.hostname}. Zero PII included in payload.`,
      };
    },
    [
      operations.outboxJobs,
      operations.webhookConfig.pol_webhook_provider,
      operations.webhookConfig.pol_webhook_url,
      snapshot.entitlements.ent_can_use_webhooks,
      snapshot.organization.org_id,
    ]
  );

  const resolveDtrException = React.useCallback(
    (input: ResolveDtrExceptionInput): WorkspaceActionResult => {
      const target = operations.dtrExceptions.find(
        (exc) => exc.exc_id === input.excId
      );
      if (!target) {
        return {
          ok: false,
          code: "404_EXCEPTION_NOT_FOUND",
          message: "DTR exception record could not be found.",
        };
      }

      if (target.exc_status !== "PENDING") {
        return {
          ok: false,
          code: "409_ALREADY_RESOLVED",
          message: `Exception ${target.exc_id} is already marked ${target.exc_status}.`,
        };
      }

      const actingMemId = input.actingMemId ?? snapshot.actorMemId;
      const actingContext =
        actingMemId === activeMember.mem_id
          ? activeMember
          : resolveActiveMemberContext({
              actorMemId: actingMemId,
              memberships: snapshot.memberships,
              employees: snapshot.employees,
              permissionGroups: snapshot.permissionGroups,
              memberGroupScopes: snapshot.memberGroupScopes,
              orgUnits: snapshot.orgUnits,
            });

      const guard = evaluateTeamDtrResolution({
        actor: actingContext,
        targetEmpId: target.exc_emp_id,
        targetMemId: target.exc_mem_id,
        employees: snapshot.employees,
      });

      if (!guard.ok) {
        return {
          ok: false,
          code: guard.code,
          message: guard.message,
        };
      }

      const cleanedNote =
        input.resolutionNote.trim() ||
        (input.decision === "APPROVED"
          ? "Verified against shift handoff log and approved."
          : "Correction rejected pending supporting attendance record.");
      const nowUtc = new Date().toISOString();

      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === target.exc_emp_id
      );

      setOperations((prev) => ({
        ...prev,
        dtrExceptions: prev.dtrExceptions.map((exc) =>
          exc.exc_id === input.excId
            ? {
                ...exc,
                exc_status: input.decision,
                exc_resolution_note: cleanedNote,
                exc_resolved_by_mem_id: actingMemId,
                exc_resolved_at_utc: nowUtc,
              }
            : exc
        ),
        dtrSummaryRows: prev.dtrSummaryRows.map((row) =>
          row.linked_exc_id === input.excId
            ? {
                ...row,
                exception_status:
                  input.decision === "APPROVED"
                    ? "RESOLVED_APPROVED"
                    : "RESOLVED_REJECTED",
              }
            : row
        ),
      }));

      return {
        ok: true,
        message: `${input.decision === "APPROVED" ? "Approved" : "Rejected"} ${target.exc_type_label} (${target.exc_id}) for ${targetEmp?.emp_legal_full_name ?? target.exc_emp_id}. Audit note recorded.`,
      };
    },
    [
      activeMember,
      operations.dtrExceptions,
      snapshot.actorMemId,
      snapshot.employees,
      snapshot.memberGroupScopes,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.permissionGroups,
    ]
  );

  const saveTeamShiftSchedule = React.useCallback(
    (input: SaveTeamShiftScheduleInput): WorkspaceActionResult => {
      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === input.empId && e.emp_lifecycle_status === "ACTIVE"
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Active employee record could not be found.",
        };
      }

      if (!targetEmp.is_attendance_tracked) {
        return {
          ok: false,
          code: "EMPLOYEE_ATTENDANCE_EXEMPT",
          message: `${targetEmp.emp_legal_full_name} is attendance-exempt (is_attendance_tracked: false) and excluded from shift break scheduling.`,
        };
      }

      const evaluation = evaluateTeamShiftSchedule({
        actor: activeMember,
        targetEmpId: input.empId,
        employees: snapshot.employees,
        shiftStartLocal: input.shf_start_local,
        shiftEndLocal: input.shf_end_local,
        ianaTimezone: snapshot.organization.org_default_timezone,
        break1StartOffsetMins: input.brk1_start_offset_mins,
        break1DurationMins: input.brk1_duration_mins,
        break1RequestedIsPaid: input.brk1_requested_is_paid ?? true,
        mealStartOffsetMins: input.meal_start_offset_mins,
        mealDurationMins: input.meal_duration_mins,
        mealRequestedIsPaid: input.meal_requested_is_paid ?? false,
        sec7ExceptionReason: input.sec7_exception_reason,
        break2StartOffsetMins: input.brk2_start_offset_mins,
        break2DurationMins: input.brk2_duration_mins,
        break2RequestedIsPaid: input.brk2_requested_is_paid ?? true,
      });

      if (!evaluation.ok) {
        return {
          ok: false,
          code: evaluation.code,
          message: evaluation.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const cleanedShiftName =
        input.shf_name.trim() || snapshot.shiftPolicy.shf_name;
      const resolvedMealIsPaid = evaluation.mealValidation.isPaid === true;
      const resolvedSec7Reason: Sec7ExceptionCode =
        evaluation.mealValidation.resolvedBreakType === "MEAL_SHORTENED_PAID"
          ? input.sec7_exception_reason
          : "NONE";

      const existing = teamFloor.teamShiftSchedules.find(
        (sch) => sch.sch_emp_id === input.empId
      );

      const nextSchedule: WorkspaceTeamShiftSchedule = {
        sch_id:
          existing?.sch_id ??
          nextSequentialId(
            "sch",
            teamFloor.teamShiftSchedules.map((sch) => sch.sch_id)
          ),
        sch_org_id: snapshot.organization.org_id,
        sch_emp_id: input.empId,
        sch_shift_date: input.shiftDate || "2026-12-12",
        shf_name: cleanedShiftName,
        shf_start_local: input.shf_start_local,
        shf_end_local: input.shf_end_local,
        shf_iana_timezone: snapshot.organization.org_default_timezone,
        brk1_start_offset_mins: input.brk1_start_offset_mins,
        brk1_duration_mins: input.brk1_duration_mins,
        brk1_is_paid: true,
        meal_start_offset_mins: input.meal_start_offset_mins,
        meal_duration_mins: input.meal_duration_mins,
        meal_is_paid: resolvedMealIsPaid,
        sec7_exception_reason: resolvedSec7Reason,
        brk2_start_offset_mins: input.brk2_start_offset_mins,
        brk2_duration_mins: input.brk2_duration_mins,
        brk2_is_paid: true,
        sch_updated_by_mem_id: activeMember.mem_id,
        sch_updated_at_utc: nowUtc,
      };

      setTeamFloor((prev) => ({
        ...prev,
        teamShiftSchedules: existing
          ? prev.teamShiftSchedules.map((sch) =>
              sch.sch_emp_id === input.empId ? nextSchedule : sch
            )
          : [...prev.teamShiftSchedules, nextSchedule],
      }));

      // Sync updated shift window label onto the live presence record if present
      const syncedLabel = `${cleanedShiftName} (${evaluation.nsd.shiftWindowLocal})`;
      setOperations((prev) => ({
        ...prev,
        presenceRecords: prev.presenceRecords.map((rec) =>
          rec.att_emp_id === input.empId
            ? {
                ...rec,
                shf_label: syncedLabel,
                att_shift_date: nextSchedule.sch_shift_date,
                att_last_updated_utc: nowUtc,
              }
            : rec
        ),
      }));

      return {
        ok: true,
        message: `Saved shift schedule for ${targetEmp.emp_legal_full_name}: ${evaluation.nsd.shiftWindowLocal}, Break 1 ${evaluation.bounds.break1WindowLocal} (paid), Meal ${evaluation.bounds.mealWindowLocal}, Break 2 ${evaluation.bounds.break2WindowLocal} (paid), ${evaluation.nsd.netPayableNsdMins}m payable NSD.`,
      };
    },
    [
      activeMember,
      snapshot.employees,
      snapshot.organization.org_default_timezone,
      snapshot.organization.org_id,
      snapshot.shiftPolicy.shf_name,
      teamFloor.teamShiftSchedules,
    ]
  );

  const submitProbationRecommendation = React.useCallback(
    (input: SubmitProbationRecommendationInput): WorkspaceActionResult => {
      const targetPlan = teamFloor.probationPlans.find(
        (plan) => plan.ppl_id === input.pplId
      );
      if (!targetPlan) {
        return {
          ok: false,
          code: "404_PROBATION_PLAN_NOT_FOUND",
          message: "Probation plan could not be found.",
        };
      }

      const auth = evaluateProbationRecommendationAuth({
        actor: activeMember,
        targetEmpId: targetPlan.ppl_emp_id,
        employees: snapshot.employees,
      });
      if (!auth.ok) {
        return {
          ok: false,
          code: auth.code,
          message: auth.message,
        };
      }

      const cleanedNotes = input.supervisorNotes.trim();
      if (cleanedNotes.length < 5) {
        return {
          ok: false,
          code: "422_SUPERVISOR_NOTES_REQUIRED",
          message:
            "Enter at least 5 characters of supervisor evaluation notes grounded in locked Day-1 standards.",
        };
      }

      const nowUtc = new Date().toISOString();
      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === targetPlan.ppl_emp_id
      );

      setTeamFloor((prev) => ({
        ...prev,
        probationPlans: prev.probationPlans.map((plan) =>
          plan.ppl_id === input.pplId
            ? {
                ...plan,
                evl_manager_recommendation: input.recommendation,
                evl_supervisor_notes: cleanedNotes,
                evl_recommendation_by_mem_id: activeMember.mem_id,
                evl_recommendation_at_utc: nowUtc,
              }
            : plan
        ),
      }));

      return {
        ok: true,
        message: `Submitted ${input.recommendation} recommendation and supervisor notes for ${targetEmp?.emp_legal_full_name ?? targetPlan.ppl_emp_id}. Queued for HR/Owner final statutory sign-off.`,
      };
    },
    [activeMember, snapshot.employees, teamFloor.probationPlans]
  );

  const finalizeProbationOutcome = React.useCallback(
    (input: FinalizeProbationOutcomeInput): WorkspaceActionResult => {
      const targetPlan = teamFloor.probationPlans.find(
        (plan) => plan.ppl_id === input.pplId
      );
      if (!targetPlan) {
        return {
          ok: false,
          code: "404_PROBATION_PLAN_NOT_FOUND",
          message: "Probation plan could not be found.",
        };
      }

      const auth = evaluateProbationFinalOutcomeAuth({
        actor: activeMember,
        targetEmpId: targetPlan.ppl_emp_id,
      });
      if (!auth.ok) {
        return {
          ok: false,
          code: auth.code,
          message: auth.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === targetPlan.ppl_emp_id
      );

      setTeamFloor((prev) => ({
        ...prev,
        probationPlans: prev.probationPlans.map((plan) =>
          plan.ppl_id === input.pplId
            ? {
                ...plan,
                evl_final_outcome: input.finalOutcome,
                evl_finalized_by_mem_id: activeMember.mem_id,
                evl_finalized_at_utc: nowUtc,
              }
            : plan
        ),
      }));

      return {
        ok: true,
        message: `Recorded final statutory outcome (${input.finalOutcome}) for ${targetEmp?.emp_legal_full_name ?? targetPlan.ppl_emp_id}.`,
      };
    },
    [activeMember, snapshot.employees, teamFloor.probationPlans]
  );

  const submitSelfPresencePunch = React.useCallback(
    (action: SelfPresencePunchAction): WorkspaceActionResult => {
      const targetEmp = snapshot.employees.find(
        (e) =>
          e.emp_id === activeMember.emp_id &&
          e.emp_lifecycle_status === "ACTIVE"
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Active employee record could not be found.",
        };
      }

      const existingRecord = operations.presenceRecords.find(
        (rec) => rec.att_emp_id === activeMember.emp_id
      );
      const currentStatus: OperationalPresenceStatus =
        existingRecord?.att_presence_status ?? "OFF_SHIFT";

      const decision = evaluateSelfPresencePunch({
        actor: activeMember,
        targetEmpId: targetEmp.emp_id,
        isAttendanceTracked: targetEmp.is_attendance_tracked,
        currentStatus,
        action,
      });

      if (!decision.ok) {
        return {
          ok: false,
          code: decision.code,
          message: decision.message,
        };
      }

      const assignedSchedule = teamFloor.teamShiftSchedules.find(
        (sch) => sch.sch_emp_id === targetEmp.emp_id
      );
      const shortBreakMins =
        assignedSchedule?.brk1_duration_mins ??
        snapshot.shiftPolicy.shf_short_break_duration_mins;
      const mealMins =
        assignedSchedule?.meal_duration_mins ??
        snapshot.shiftPolicy.shf_meal_duration_mins;
      const mealIsPaid =
        assignedSchedule?.meal_is_paid ?? snapshot.shiftPolicy.shf_meal_is_paid;
      const shiftLabel = assignedSchedule
        ? `${assignedSchedule.shf_name} (${assignedSchedule.shf_start_local}–${assignedSchedule.shf_end_local})`
        : existingRecord?.shf_label ??
          `${snapshot.shiftPolicy.shf_name} (${snapshot.shiftPolicy.shf_start_local}–${snapshot.shiftPolicy.shf_end_local})`;
      const shiftDate =
        assignedSchedule?.sch_shift_date ??
        existingRecord?.att_shift_date ??
        "2026-12-12";
      const ianaTimezone =
        assignedSchedule?.shf_iana_timezone ??
        existingRecord?.att_iana_timezone ??
        snapshot.organization.org_default_timezone;

      const unitName =
        snapshot.orgUnits.find((u) => u.ou_id === targetEmp.emp_ou_id)
          ?.ou_name ?? activeMember.primaryOuName;
      const nowUtc = new Date().toISOString();
      const baseMinutes = 900; // Deterministic 15:00 local anchor for return projection
      const existingBreakIds = operations.presenceRecords
        .map((r) => r.brk_active_id)
        .filter((id): id is string => id !== null);

      let expectedReturnLocal: string | null = null;
      let nextBreakType: WorkspaceAttendancePresence["brk_type"] = null;
      let nextPlannedMins: number | null = null;
      let nextBreakId: string | null = null;
      let webhookEventType: WebhookSubscribedEvent | null = null;
      let transitionLabel = decision.message;

      if (action === "START_SHORT_BREAK") {
        expectedReturnLocal = formatMinutesToLocalTime(
          baseMinutes + shortBreakMins
        );
        nextBreakType = "SHORT_BREAK_PAID";
        nextPlannedMins = shortBreakMins;
        nextBreakId = nextSequentialId("brk", existingBreakIds);
        webhookEventType = "BREAK_STARTED";
        transitionLabel = `Started ${shortBreakMins}m Paid Break (expected return ${expectedReturnLocal})`;
      } else if (action === "START_MEAL_BREAK") {
        expectedReturnLocal = formatMinutesToLocalTime(baseMinutes + mealMins);
        nextBreakType = mealIsPaid
          ? "MEAL_SHORTENED_PAID"
          : "MEAL_REGULAR_UNPAID";
        nextPlannedMins = mealMins;
        nextBreakId = nextSequentialId("brk", existingBreakIds);
        webhookEventType = "BREAK_STARTED";
        transitionLabel = `Started ${mealMins}m Meal Break (expected return ${expectedReturnLocal})`;
      } else if (action === "BACK_TO_WORK") {
        webhookEventType = "BACK_TO_WORK";
        transitionLabel = "Back to Work — live presence synced to WORKING";
      } else if (action === "CLOCK_IN") {
        webhookEventType = "BACK_TO_WORK";
        transitionLabel = `Clocked In (${shiftDate}, ${ianaTimezone}) — live presence synced to WORKING`;
      } else {
        transitionLabel = `Clocked Out (${shiftDate}, ${ianaTimezone}) — live presence synced to CLOCKED_OUT`;
      }

      const nextRecord: WorkspaceAttendancePresence = existingRecord
        ? {
            ...existingRecord,
            shf_label: shiftLabel,
            att_shift_date: shiftDate,
            att_iana_timezone: ianaTimezone,
            att_presence_status: decision.nextStatus,
            att_expected_return_local: expectedReturnLocal,
            att_overbreak_mins: 0,
            brk_active_id: nextBreakId,
            brk_type: nextBreakType,
            brk_planned_mins: nextPlannedMins,
            att_last_updated_utc: nowUtc,
          }
        : {
            att_id: nextSequentialId(
              "att",
              operations.presenceRecords.map((r) => r.att_id)
            ),
            att_org_id: snapshot.organization.org_id,
            att_emp_id: targetEmp.emp_id,
            shf_id: assignedSchedule?.sch_id ?? "shf-self-001",
            shf_label: shiftLabel,
            att_shift_date: shiftDate,
            att_iana_timezone: ianaTimezone,
            att_presence_status: decision.nextStatus,
            att_expected_return_local: expectedReturnLocal,
            att_overbreak_mins: 0,
            brk_active_id: nextBreakId,
            brk_type: nextBreakType,
            brk_planned_mins: nextPlannedMins,
            att_last_updated_utc: nowUtc,
          };

      const endpointCheck = validateWebhookEndpoint(
        operations.webhookConfig.pol_webhook_url
      );
      const shouldDispatchWebhook =
        webhookEventType !== null &&
        snapshot.entitlements.ent_can_use_webhooks &&
        operations.webhookConfig.pol_webhook_enabled &&
        operations.webhookConfig.pol_webhook_events[webhookEventType] &&
        endpointCheck.ok;

      let createdOutboxJob: WorkspaceOutboxJob | null = null;
      if (shouldDispatchWebhook && webhookEventType && endpointCheck.ok) {
        const dto = buildSpiStrippedPresenceDto(
          {
            eventType: webhookEventType,
            displayName: targetEmp.emp_legal_full_name,
            presenceStatus: decision.nextStatus,
            expectedReturnTime: expectedReturnLocal,
            shiftDate,
            emittedAtUtc: nowUtc,
          },
          unitName
        );
        createdOutboxJob = {
          obx_id: nextSequentialId(
            "obx",
            operations.outboxJobs.map((job) => job.obx_id)
          ),
          obx_org_id: snapshot.organization.org_id,
          obx_provider: operations.webhookConfig.pol_webhook_provider,
          obx_endpoint_host: endpointCheck.hostname,
          obx_event_type: webhookEventType,
          obx_status: "DELIVERED",
          obx_payload_json: JSON.stringify(dto, null, 2),
          obx_created_at: nowUtc,
        };
      }

      setOperations((prev) => ({
        ...prev,
        presenceRecords: existingRecord
          ? prev.presenceRecords.map((rec) =>
              rec.att_emp_id === targetEmp.emp_id ? nextRecord : rec
            )
          : [...prev.presenceRecords, nextRecord],
        outboxJobs: createdOutboxJob
          ? [createdOutboxJob, ...prev.outboxJobs]
          : prev.outboxJobs,
      }));

      return {
        ok: true,
        message: `${targetEmp.emp_legal_full_name}: ${transitionLabel}.`,
      };
    },
    [
      activeMember,
      operations.outboxJobs,
      operations.presenceRecords,
      operations.webhookConfig,
      snapshot.employees,
      snapshot.entitlements.ent_can_use_webhooks,
      snapshot.orgUnits,
      snapshot.organization.org_default_timezone,
      snapshot.organization.org_id,
      snapshot.shiftPolicy.shf_end_local,
      snapshot.shiftPolicy.shf_meal_duration_mins,
      snapshot.shiftPolicy.shf_meal_is_paid,
      snapshot.shiftPolicy.shf_name,
      snapshot.shiftPolicy.shf_short_break_duration_mins,
      snapshot.shiftPolicy.shf_start_local,
      teamFloor.teamShiftSchedules,
    ]
  );

  const submitSelfDtrException = React.useCallback(
    (input: SubmitSelfDtrExceptionInput): WorkspaceActionResult => {
      const check = validateSelfDtrCorrectionSubmission({
        actor: activeMember,
        shiftDate: input.shiftDate,
        excType: input.excType,
        requestedAdjustment: input.requestedAdjustment,
        employees: snapshot.employees,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nextExcId = nextSequentialId(
        "exc",
        operations.dtrExceptions.map((exc) => exc.exc_id)
      );
      const nowUtc = new Date().toISOString();

      const createdException: WorkspaceDtrException = {
        exc_id: nextExcId,
        exc_org_id: snapshot.organization.org_id,
        exc_emp_id: activeMember.emp_id,
        exc_mem_id: activeMember.mem_id,
        exc_ou_id: activeMember.primaryOuId,
        att_shift_date: input.shiftDate.trim(),
        exc_type: input.excType,
        exc_type_label: check.typeLabel,
        exc_requested_adjustment: check.cleanedAdjustment,
        exc_status: "PENDING",
        exc_submitted_at_utc: nowUtc,
        exc_resolution_note: null,
        exc_resolved_by_mem_id: null,
        exc_resolved_at_utc: null,
      };

      setOperations((prev) => ({
        ...prev,
        dtrExceptions: [createdException, ...prev.dtrExceptions],
      }));

      return {
        ok: true,
        message: `Submitted DTR correction (${nextExcId} · ${check.typeLabel}) as PENDING. Routed strictly to ${check.approver.approverName} for independent review.`,
      };
    },
    [
      activeMember,
      operations.dtrExceptions,
      snapshot.employees,
      snapshot.organization.org_id,
    ]
  );

  const uploadSelfDocumentMetadata = React.useCallback(
    (input: UploadSelfDocumentInput): WorkspaceActionResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 document slot could not be found.",
        };
      }

      const check = validateSelfDocumentUpload({
        actor: activeMember,
        doc: targetDoc,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileBytes: input.fileBytes,
        maxFileBytes: snapshot.entitlements.ent_max_file_bytes,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nowUtc = new Date().toISOString();

      setSelfService((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) =>
          doc.doc_id === input.docId
            ? {
                ...doc,
                doc_status: "SUBMITTED",
                doc_file_name: check.normalizedFileName,
                doc_mime_type: check.normalizedMimeType,
                doc_file_bytes: check.fileBytes,
                doc_submitted_at_utc: nowUtc,
                doc_rejection_reason: null,
                doc_sha256_preview: check.sha256Preview,
              }
            : doc
        ),
      }));

      return {
        ok: true,
        message: check.message,
      };
    },
    [
      activeMember,
      selfService.documents,
      snapshot.entitlements.ent_max_file_bytes,
    ]
  );

  const executeSelfTier1Esign = React.useCallback(
    (input: ExecuteSelfTier1EsignInput): WorkspaceActionResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 e-sign document could not be found.",
        };
      }

      const check = validateTier1EsignSubmission({
        actor: activeMember,
        doc: targetDoc,
        consentChecked: input.consentChecked,
        typedSignature: input.typedSignature,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const signerEmp = snapshot.employees.find(
        (emp) => emp.emp_id === activeMember.emp_id
      );
      const nowUtc = new Date().toISOString();
      const esgId =
        targetDoc.esg_id ??
        nextSequentialId(
          "esg-me",
          selfService.documents
            .map((d) => d.esg_id)
            .filter((id): id is string => id !== null)
        );

      const certificate = buildTier1CertificateOfCompletion({
        actor: activeMember,
        signerEmail:
          signerEmp?.emp_email ??
          `${activeMember.emp_code.toLowerCase()}@cebuwave.example`,
        docId: targetDoc.doc_id,
        esgId,
        tplCode: targetDoc.doc_tpl_code,
        tplVersion: targetDoc.doc_tpl_version,
        typedSignature: check.cleanedSignature,
        signedAtUtc: nowUtc,
      });

      const signedFilename = `${activeMember.emp_code}-${targetDoc.doc_tpl_code.toLowerCase()}-signed.pdf`;

      setSelfService((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) =>
          doc.doc_id === input.docId
            ? {
                ...doc,
                doc_status: "VERIFIED",
                doc_file_name: signedFilename,
                doc_mime_type: "application/pdf",
                doc_file_bytes: 284_160,
                doc_submitted_at_utc: nowUtc,
                doc_verified_by_name: "RA 8792 Electronic Seal",
                doc_verified_at_utc: nowUtc,
                doc_sha256_preview: certificate.esg_pdf_sha256_hash,
                esg_id: esgId,
                esg_certificate: certificate,
              }
            : doc
        ),
      }));

      return {
        ok: true,
        message: `Executed Tier-1 RA 8792 e-signature for "${targetDoc.doc_title}". Frozen digest ${certificate.esg_pdf_sha256_hash} and Certificate of Completion saved to your 201 files.`,
      };
    },
    [activeMember, selfService.documents, snapshot.employees]
  );

  const acknowledgeOwnProbationEvaluation = React.useCallback(
    (input: AcknowledgeOwnProbationInput): WorkspaceActionResult => {
      const targetPlan = teamFloor.probationPlans.find(
        (plan) => plan.ppl_id === input.pplId
      );
      if (!targetPlan) {
        return {
          ok: false,
          code: "404_PROBATION_PLAN_NOT_FOUND",
          message: "Probation plan could not be found.",
        };
      }

      const check = validateProbationAcknowledgment({
        actor: activeMember,
        plan: targetPlan,
        consentChecked: input.consentChecked,
        typedSignature: input.typedSignature,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const signerEmp = snapshot.employees.find(
        (emp) => emp.emp_id === activeMember.emp_id
      );
      const nowUtc = new Date().toISOString();
      const receiptDocId = nextSequentialId(
        "doc-me-evl",
        selfService.documents.map((d) => d.doc_id)
      );
      const receiptEsgId = nextSequentialId(
        "esg-evl",
        selfService.documents
          .map((d) => d.esg_id)
          .filter((id): id is string => id !== null)
      );

      const certificate = buildTier1CertificateOfCompletion({
        actor: activeMember,
        signerEmail:
          signerEmp?.emp_email ??
          `${activeMember.emp_code.toLowerCase()}@cebuwave.example`,
        docId: receiptDocId,
        esgId: receiptEsgId,
        tplCode: "TPL-PROB-EVAL-ACK",
        tplVersion: targetPlan.ppl_locked_criteria_json.rubricVersion,
        typedSignature: check.cleanedSignature,
        signedAtUtc: nowUtc,
      });

      const recommendationSummary = targetPlan.evl_manager_recommendation
        ? `Manager Recommendation: ${targetPlan.evl_manager_recommendation}. Supervisor Notes: "${targetPlan.evl_supervisor_notes ?? "Recorded on Team Floor"}".`
        : "Month-5 Formal Regularization Review acknowledged against locked Day-1 standards (pending manager recommendation entry).";

      const outcomeSummary = targetPlan.evl_final_outcome
        ? `Final Statutory Outcome: ${targetPlan.evl_final_outcome} (finalized by ${targetPlan.evl_finalized_by_mem_id}).`
        : "Final statutory outcome remains subject to HR/Owner written notice prior to the 180-day ceiling.";

      const receiptDocument: WorkspaceSelfDocument = {
        doc_id: receiptDocId,
        doc_org_id: snapshot.organization.org_id,
        doc_emp_id: activeMember.emp_id,
        doc_ou_id: targetPlan.ppl_ou_id,
        doc_tpl_code: "TPL-PROB-EVAL-ACK",
        doc_tpl_version: targetPlan.ppl_locked_criteria_json.rubricVersion,
        doc_title: `Probation Evaluation E-Acknowledgment Receipt (${targetPlan.ppl_track_code})`,
        doc_status: "VERIFIED",
        doc_retention_class: "CIVIL_CONTRACT_4Y",
        doc_retention_until: "2030-12-12",
        doc_waiver_days_remaining: null,
        doc_waiver_window_days: null,
        doc_rejection_reason: null,
        doc_file_name: `${activeMember.emp_code}-probation-ack-${targetPlan.ppl_id}.pdf`,
        doc_mime_type: "application/pdf",
        doc_file_bytes: 214_400,
        doc_submitted_at_utc: nowUtc,
        doc_verified_by_name: "RA 8792 Evaluation Receipt Seal",
        doc_verified_at_utc: nowUtc,
        doc_sha256_preview: certificate.esg_pdf_sha256_hash,
        tpl_requires_esign: true,
        tpl_requires_notarization: false,
        esg_id: receiptEsgId,
        esg_tier: "TIER_1_RA8792",
        esg_body_clauses: [
          `Locked Day-1 Standards Hash: ${targetPlan.ppl_locked_criteria_sha256} (180-day ceiling ${targetPlan.ppl_ceiling_end_date}).`,
          recommendationSummary,
          outcomeSummary,
        ],
        esg_certificate: certificate,
        esg_enf_accredited_providers: [],
      };

      setTeamFloor((prev) => ({
        ...prev,
        probationPlans: prev.probationPlans.map((plan) =>
          plan.ppl_id === input.pplId
            ? {
                ...plan,
                evl_acknowledged_at: nowUtc,
                evl_acknowledged_by_mem_id: activeMember.mem_id,
                evl_acknowledgment_signature: check.cleanedSignature,
                evl_acknowledgment_sha256: certificate.esg_pdf_sha256_hash,
                evl_acknowledgment_receipt_doc_id: receiptDocId,
              }
            : plan
        ),
      }));

      setSelfService((prev) => ({
        ...prev,
        documents: [receiptDocument, ...prev.documents],
      }));

      return {
        ok: true,
        message: `Recorded probation evaluation e-acknowledgment (${certificate.esg_pdf_sha256_hash}) and appended receipt ${receiptDocId} to your 201 Vault under CIVIL_CONTRACT_4Y.`,
      };
    },
    [
      activeMember,
      selfService.documents,
      snapshot.employees,
      snapshot.organization.org_id,
      teamFloor.probationPlans,
    ]
  );

  const resetWorkspaceState = React.useCallback(() => {
    setSnapshot(createInitialWorkspaceOrgSnapshot());
    setOperations(createInitialWorkspaceOperationsState());
    setTeamFloor(createInitialWorkspaceTeamFloorState());
    setSelfService(createInitialWorkspaceSelfServiceState());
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
      activeMember,
      switchableMembers,
      sessionRevocationCount: snapshot.sessionRevocationCount,
      presenceRecords: operations.presenceRecords,
      realtimeMode: operations.realtimeMode,
      webhookConfig: operations.webhookConfig,
      outboxJobs: operations.outboxJobs,
      dtrExceptions: operations.dtrExceptions,
      payPeriods: operations.payPeriods,
      dtrSummaryRows: operations.dtrSummaryRows,
      teamShiftSchedules: teamFloor.teamShiftSchedules,
      onboardingReadiness: teamFloor.onboardingReadiness,
      probationPlans: teamFloor.probationPlans,
      probationMilestones: teamFloor.probationMilestones,
      selfServiceDocuments: selfService.documents,
      switchActiveMember,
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
      updateShiftPolicy,
      simulatePresenceTransition,
      toggleRealtimeMode,
      updateWebhookConfig,
      dispatchTestWebhook,
      resolveDtrException,
      saveTeamShiftSchedule,
      submitProbationRecommendation,
      finalizeProbationOutcome,
      submitSelfPresencePunch,
      submitSelfDtrException,
      uploadSelfDocumentMetadata,
      executeSelfTier1Esign,
      acknowledgeOwnProbationEvaluation,
      resetWorkspaceState,
    }),
    [
      snapshot,
      operations,
      teamFloor,
      selfService,
      actorRank,
      activeMember,
      switchableMembers,
      switchActiveMember,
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
      updateShiftPolicy,
      simulatePresenceTransition,
      toggleRealtimeMode,
      updateWebhookConfig,
      dispatchTestWebhook,
      resolveDtrException,
      saveTeamShiftSchedule,
      submitProbationRecommendation,
      finalizeProbationOutcome,
      submitSelfPresencePunch,
      submitSelfDtrException,
      uploadSelfDocumentMetadata,
      executeSelfTier1Esign,
      acknowledgeOwnProbationEvaluation,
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
