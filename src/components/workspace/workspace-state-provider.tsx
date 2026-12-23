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
  createInitialWorkspaceHrOpsState,
  WORKSPACE_REFERENCE_DATE_ISO,
  type AuditActorType,
  type WorkspaceChecklistTemplate,
  type WorkspaceDisposalCertificate,
  type WorkspaceDolePacketSummary,
  type WorkspaceHrAuditEvent,
  type WorkspaceHrOpsState,
  type WorkspaceItProvisioningTicket,
  type WorkspaceOnboardingOutboxJob,
  type WorkspacePreBoardingHire,
  type VaultPresignGetEvent,
} from "@/lib/fixtures/workspace-hr-ops";
import {
  createInitialWorkspaceProbationComplianceState,
  type SecurityIncidentStatus,
  type WorkspaceComplianceOutboxAlert,
  type WorkspaceDbnmsAsirPacket,
  type WorkspaceProbationComplianceState,
  type WorkspaceProbationTemplate,
  type WorkspaceSecurityIncident,
} from "@/lib/fixtures/workspace-probation-compliance";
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
  createInitialWorkspacePreBoardingPortalState,
  createPreBoardingCandidateFromHire,
  type PreBoardingCandidateProfile,
  type PreBoardingCandidateRecord,
  type WorkspacePreBoardingPortalState,
} from "@/lib/fixtures/workspace-preboarding";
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
  evaluateProbationRecommendationAuth,
  evaluateTeamDtrResolution,
  evaluateTeamShiftSchedule,
  getSwitchableWorkspaceMembers,
  isEmployeeInActorTeamScope,
  isOuWithinActorScope,
  resolveActiveMemberContext,
  resolveBreakValidatorActorGroup,
  type ActiveMemberContext,
  type SwitchableWorkspaceMember,
} from "@/lib/workspace/team-access";
import {
  attemptAuditLogTamper,
  attemptMutateLockedDay1Criteria,
  buildDbnmsAsirPacket,
  evaluatePresignGetAnomaly,
  validateAiGovernanceToggle,
  validateFinalProbationOutcome,
  validateProbationTemplate,
  validateSecurityIncidentMutation,
  type AuditLogTamperGuardResult,
  type ProbationTemplateDraftInput,
  type SecurityIncidentMutationInput,
} from "@/lib/workspace/probation-compliance";
import {
  buildDisposalCertificate,
  buildDoleInspectionPacket,
  computeStatutoryRetentionUntil,
  evaluatePresignAnomalyCounter,
  evaluatePresignedGetAccess,
  evaluateRosterTargetAuthority,
  evaluateVaultVerificationAction,
  previewChecklistTemplateSwap,
  validateDocumentDisposal,
  validateEnfReturnArchive,
  validateIdentityPromotion,
  validateItProvisioningDispatch,
  validateLegalHoldMutation,
  validatePreBoardingInvite,
  type PreBoardingInviteInput,
  type PresignAnomalySummary,
  type PresignedGetDescriptor,
  type VaultVerificationDecisionKind,
} from "@/lib/workspace/hr-ops";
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
  computeCandidateReadinessSummary,
  interpolateDay1Template,
  isCandidateProfileComplete,
  validateCandidateProfileUpdate,
  validatePreBoardingEsign,
  validatePreBoardingUpload,
  type CandidateProfileFieldKey,
} from "@/lib/workspace/preboarding";
import type { SessionContextDto } from "@/lib/authz";
import {
  buildSampleBinaryForMime,
  callWorkspaceApi,
  fetchOperationalPresence,
  fetchPreBoardingState,
  fetchWorkspaceBootstrap,
  requestRealtimeToken,
  uploadBytesToPresignedUrl,
} from "@/lib/workspace/live-api-client";
import type { PreBoardingPortalLiveStateDto } from "@/modules/vault-201/preboarding-service";
import type { WorkspaceBootstrapDto } from "@/modules/workspace/bootstrap";
import {
  canArchiveOrgUnit,
  canRemoveOrDemoteOwner,
  detectReportingCycle,
  validateBulkCsvRows,
  validateScopeAssignment,
  type BulkCsvValidationResult,
} from "@/lib/workspace/org-governance";

export type WorkspaceAuthStatus =
  | "loading"
  | "authenticated"
  | "onboarding_owner"
  | "unauthenticated"
  | "mfa_required"
  | "superadmin"
  | "preboarding";

export interface VerifyDomainTxtResult extends WorkspaceActionResult {
  readonly verified?: boolean;
  readonly hostname?: string;
  readonly dnsTxtHost?: string;
  readonly verificationToken?: string;
  readonly isExampleFallback?: boolean;
}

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
  readonly extendedEndDate?: string | null;
  readonly extensionDocId?: string | null;
  readonly outcomeNotes?: string;
  readonly confirmationChecked?: boolean;
}

export interface CommitProbationOutcomeResult extends WorkspaceActionResult {
  readonly icmcPostCeilingWarning?: string | null;
}

export interface SaveProbationTemplateInput extends ProbationTemplateDraftInput {
  readonly editingPrbId?: string | null;
}

export interface CreateSecurityIncidentResult extends WorkspaceActionResult {
  readonly incident?: WorkspaceSecurityIncident;
}

export interface UpdateSecurityIncidentInput {
  readonly incId: string;
  readonly inc_status: SecurityIncidentStatus;
  readonly inc_dbnms_ticket_ref?: string | null;
  readonly inc_remediation_summary: string;
}

export interface GenerateAsirPacketResult extends WorkspaceActionResult {
  readonly packet?: WorkspaceDbnmsAsirPacket;
}

export interface ToggleAiGovernanceInput {
  readonly nextEnabled: boolean;
  readonly piaAttested: boolean;
}

export interface SimulatePresignBurstResult extends WorkspaceActionResult {
  readonly rolling10MinCount: number;
  readonly incident?: WorkspaceSecurityIncident | null;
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
  readonly file?: File | null;
}

export interface VerifyDocumentIntegrityResult extends WorkspaceActionResult {
  readonly verified?: boolean;
  readonly expectedSha256?: string;
  readonly computedSha256?: string | null;
  readonly tamperDetected?: boolean;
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

export interface RecordPresignedGetInput {
  readonly docId: string;
  readonly overrideAal2Verified?: boolean;
  readonly simulateBurstCount?: number;
}

export interface RecordPresignedGetResult extends WorkspaceActionResult {
  readonly descriptor?: PresignedGetDescriptor;
  readonly anomaly?: PresignAnomalySummary;
}

export interface VerifyVaultDocumentInput {
  readonly docId: string;
  readonly decision: VaultVerificationDecisionKind;
  readonly rejectionReason?: string;
}

export interface ApplyChecklistSwapInput {
  readonly empId: string;
  readonly targetTemplateId: string;
}

export interface ToggleLegalHoldInput {
  readonly docId: string;
  readonly enableHold: boolean;
  readonly reason: string;
}

export interface DisposeDocumentInput {
  readonly docId: string;
  readonly confirmationChecked: boolean;
}

export interface DisposeDocumentResult extends WorkspaceActionResult {
  readonly certificate?: WorkspaceDisposalCertificate;
}

export interface ArchiveEnfDocumentInput {
  readonly docId: string;
  readonly provider: string;
  readonly notaryCommissionNo: string;
  readonly edstStampRef: string;
  readonly renVideoRef?: string;
  readonly fileName: string;
}

export interface GenerateDolePacketResult extends WorkspaceActionResult {
  readonly packet?: WorkspaceDolePacketSummary;
}

export interface RequestItProvisioningInput {
  readonly preEmpId: string;
  readonly proposedEmail: string;
  readonly optionalWebhookUrl: string;
}

export interface RequestItProvisioningResult extends WorkspaceActionResult {
  readonly ticket?: WorkspaceItProvisioningTicket;
}

export interface PromotePreBoardingHireInput {
  readonly preEmpId: string;
  readonly corporateEmail: string;
}

export interface PromotePreBoardingHireResult extends WorkspaceActionResult {
  readonly promotedEmpId?: string;
  readonly sessionsRevokedCount?: number;
  readonly requiresAal2MfaEnrollmentNotice?: boolean;
}

export interface AuthorizeOuShortenedMealInput {
  readonly empId: string;
  readonly mealDurationMins: number;
  readonly mealStartOffsetMins: number;
  readonly sec7ExceptionReason: Sec7ExceptionCode;
}

export interface PreBoardingProfileUpdateResult extends WorkspaceActionResult {
  readonly fieldErrors?: Partial<Record<CandidateProfileFieldKey, string>>;
}

export interface SubmitPreBoardingDocumentInput {
  readonly fileName: string;
  readonly mimeType: string;
  readonly magicHeaderSignature: string;
  readonly sizeBytes: number;
  readonly file?: File | null;
}

export interface SignPreBoardingEnvelopeInput {
  readonly consentChecked: boolean;
  readonly typedSignature: string;
}

export interface SignPreBoardingEnvelopeResult extends WorkspaceActionResult {
  readonly esgPdfSha256Hash?: string;
}

export interface WorkspaceStateContextValue {
  readonly authStatus: WorkspaceAuthStatus;
  readonly isLiveMode: boolean;
  readonly isPreBoardingLive: boolean;
  readonly preBoardingAssignedUnitName: string | null;
  readonly preBoardingAssignedManagerName: string | null;
  readonly storageMode: "s3" | "memory";
  readonly realtimeChannels: readonly string[];
  readonly aiEnabledScopes: readonly string[];
  readonly liveSession: SessionContextDto | null;
  readonly refreshWorkspaceState: () => Promise<void>;
  readonly verifyDomainTxt: (hostname: string) => Promise<VerifyDomainTxtResult>;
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
  readonly checklistTemplates: readonly WorkspaceChecklistTemplate[];
  readonly preBoardingHires: readonly WorkspacePreBoardingHire[];
  readonly itProvisioningTickets: readonly WorkspaceItProvisioningTicket[];
  readonly onboardingOutboxJobs: readonly WorkspaceOnboardingOutboxJob[];
  readonly presignGetEvents: readonly VaultPresignGetEvent[];
  readonly disposalCertificates: readonly WorkspaceDisposalCertificate[];
  readonly dolePackets: readonly WorkspaceDolePacketSummary[];
  readonly hrAuditEvents: readonly WorkspaceHrAuditEvent[];
  readonly auditLogs: readonly WorkspaceHrAuditEvent[];
  readonly probationTemplates: readonly WorkspaceProbationTemplate[];
  readonly securityIncidents: readonly WorkspaceSecurityIncident[];
  readonly complianceOutboxAlerts: readonly WorkspaceComplianceOutboxAlert[];
  readonly asirPackets: readonly WorkspaceDbnmsAsirPacket[];
  readonly preBoardingCandidates: readonly PreBoardingCandidateRecord[];
  readonly selectedPreBoardingHireId: string;
  readonly selectPreBoardingCandidate: (hireId: string) => void;
  readonly updatePreBoardingProfile: (
    hireId: string,
    profileInput: PreBoardingCandidateProfile
  ) => Promise<PreBoardingProfileUpdateResult>;
  readonly submitPreBoardingDocument: (
    hireId: string,
    slotId: string,
    uploadMeta: SubmitPreBoardingDocumentInput
  ) => Promise<WorkspaceActionResult>;
  readonly signPreBoardingEnvelope: (
    hireId: string,
    envelopeId: string,
    payload: SignPreBoardingEnvelopeInput
  ) => Promise<SignPreBoardingEnvelopeResult>;
  readonly switchActiveMember: (memId: string) => WorkspaceActionResult;
  readonly applySetupConfiguration: (
    payload: SetupConfigurationPayload
  ) => Promise<WorkspaceActionResult>;
  readonly addOrgUnit: (
    parentOuId: string,
    rawName: string
  ) => Promise<WorkspaceActionResult>;
  readonly renameOrgUnitById: (
    ouId: string,
    rawName: string
  ) => Promise<WorkspaceActionResult>;
  readonly archiveOrgUnit: (ouId: string) => Promise<WorkspaceActionResult>;
  readonly createCustomGroup: (
    input: CreateCustomGroupInput
  ) => Promise<WorkspaceActionResult>;
  readonly assignDelegatedScope: (
    input: AssignDelegatedScopeInput
  ) => Promise<WorkspaceActionResult>;
  readonly revokeDelegatedScope: (mgsId: string) => Promise<WorkspaceActionResult>;
  readonly promoteToCoOwner: (targetMemId: string) => Promise<WorkspaceActionResult>;
  readonly demoteOrRemoveOwner: (
    targetMemId: string,
    fallbackGrpCode?: string
  ) => Promise<WorkspaceActionResult>;
  readonly updateEmailPolicyAndDomain: (
    input: UpdateEmailPolicyInput
  ) => Promise<WorkspaceActionResult>;
  readonly addEmployee: (input: AddEmployeeInput) => Promise<WorkspaceActionResult>;
  readonly commitBulkCsvEmployees: (csvText: string) => Promise<BulkCsvCommitResult>;
  readonly reassignEmployeeManager: (
    empId: string,
    proposedManagerEmpId: string | null
  ) => Promise<WorkspaceActionResult>;
  readonly toggleEmployeeAttendanceTracked: (
    empId: string
  ) => Promise<WorkspaceActionResult>;
  readonly offboardEmployee: (
    empId: string,
    replacementManagerEmpId: string | null
  ) => Promise<WorkspaceActionResult>;
  readonly updateShiftPolicy: (
    input: UpdateShiftPolicyInput
  ) => Promise<WorkspaceActionResult>;
  readonly simulatePresenceTransition: (
    empId: string,
    action: PresenceTransitionAction
  ) => Promise<WorkspaceActionResult>;
  readonly toggleRealtimeMode: () => WorkspaceActionResult;
  readonly updateWebhookConfig: (
    input: UpdateWebhookConfigInput
  ) => Promise<WorkspaceActionResult>;
  readonly dispatchTestWebhook: (override?: {
    readonly pol_webhook_url?: string;
    readonly pol_webhook_provider?: WebhookProvider;
  }) => Promise<WorkspaceActionResult>;
  readonly resolveDtrException: (
    input: ResolveDtrExceptionInput
  ) => Promise<WorkspaceActionResult>;
  readonly saveTeamShiftSchedule: (
    input: SaveTeamShiftScheduleInput
  ) => Promise<WorkspaceActionResult>;
  readonly submitProbationRecommendation: (
    input: SubmitProbationRecommendationInput
  ) => Promise<WorkspaceActionResult>;
  readonly finalizeProbationOutcome: (
    input: FinalizeProbationOutcomeInput
  ) => Promise<CommitProbationOutcomeResult>;
  readonly commitProbationOutcome: (
    input: FinalizeProbationOutcomeInput
  ) => Promise<CommitProbationOutcomeResult>;
  readonly saveProbationTemplate: (
    input: SaveProbationTemplateInput
  ) => Promise<WorkspaceActionResult>;
  readonly attemptLockedCriteriaMutation: (
    pplId: string
  ) => Promise<WorkspaceActionResult>;
  readonly attemptAuditLogTamperAction: (
    operation: "UPDATE" | "DELETE",
    audId: string
  ) => Promise<AuditLogTamperGuardResult>;
  readonly simulatePresignGetBurst: () => Promise<SimulatePresignBurstResult>;
  readonly createSecurityIncident: (
    input: SecurityIncidentMutationInput
  ) => Promise<CreateSecurityIncidentResult>;
  readonly updateSecurityIncident: (
    input: UpdateSecurityIncidentInput
  ) => Promise<CreateSecurityIncidentResult>;
  readonly generateDbnmsAsirPacket: (
    year: number
  ) => Promise<GenerateAsirPacketResult>;
  readonly toggleAiGovernanceFeature: (
    input: ToggleAiGovernanceInput
  ) => Promise<WorkspaceActionResult>;
  readonly submitSelfPresencePunch: (
    action: SelfPresencePunchAction,
    options?: { readonly brkIsDutyFree?: boolean; readonly idempotencyKey?: string }
  ) => Promise<WorkspaceActionResult>;
  readonly submitSelfDtrException: (
    input: SubmitSelfDtrExceptionInput
  ) => Promise<WorkspaceActionResult>;
  readonly uploadSelfDocumentMetadata: (
    input: UploadSelfDocumentInput
  ) => Promise<WorkspaceActionResult>;
  readonly executeSelfTier1Esign: (
    input: ExecuteSelfTier1EsignInput
  ) => Promise<WorkspaceActionResult>;
  readonly acknowledgeOwnProbationEvaluation: (
    input: AcknowledgeOwnProbationInput
  ) => Promise<WorkspaceActionResult>;
  readonly recordPresignedGetAccess: (
    input: RecordPresignedGetInput
  ) => Promise<RecordPresignedGetResult>;
  readonly verifyVaultDocument: (
    input: VerifyVaultDocumentInput
  ) => Promise<WorkspaceActionResult>;
  readonly verifyDocumentIntegrity: (
    docId: string
  ) => Promise<VerifyDocumentIntegrityResult>;
  readonly applyEmployeeChecklistSwap: (
    input: ApplyChecklistSwapInput
  ) => Promise<WorkspaceActionResult>;
  readonly toggleDocumentLegalHold: (
    input: ToggleLegalHoldInput
  ) => Promise<WorkspaceActionResult>;
  readonly disposeExpiredDocument: (
    input: DisposeDocumentInput
  ) => Promise<DisposeDocumentResult>;
  readonly archiveEnfNotarizedDocument: (
    input: ArchiveEnfDocumentInput
  ) => Promise<WorkspaceActionResult>;
  readonly generateDoleInspectionPacket: () => Promise<GenerateDolePacketResult>;
  readonly invitePreBoardingHire: (
    input: PreBoardingInviteInput
  ) => Promise<WorkspaceActionResult>;
  readonly requestItProvisioningForHire: (
    input: RequestItProvisioningInput
  ) => Promise<RequestItProvisioningResult>;
  readonly promotePreBoardingHireToActive: (
    input: PromotePreBoardingHireInput
  ) => Promise<PromotePreBoardingHireResult>;
  readonly authorizeOuShortenedMeal: (
    input: AuthorizeOuShortenedMealInput
  ) => Promise<WorkspaceActionResult>;
  readonly attemptOwnerOnlyOrganizationDeletion: () => WorkspaceActionResult;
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
  const [hrOps, setHrOps] = React.useState<WorkspaceHrOpsState>(() =>
    createInitialWorkspaceHrOpsState()
  );
  const [probationCompliance, setProbationCompliance] =
    React.useState<WorkspaceProbationComplianceState>(() =>
      createInitialWorkspaceProbationComplianceState()
    );
  const [preBoardingPortal, setPreBoardingPortal] =
    React.useState<WorkspacePreBoardingPortalState>(() =>
      createInitialWorkspacePreBoardingPortalState()
    );
  const [authStatus, setAuthStatus] =
    React.useState<WorkspaceAuthStatus>("loading");
  const [isLiveMode, setIsLiveMode] = React.useState(false);
  const [isPreBoardingLive, setIsPreBoardingLive] = React.useState(false);
  const [preBoardingAssignedUnitName, setPreBoardingAssignedUnitName] =
    React.useState<string | null>(null);
  const [preBoardingAssignedManagerName, setPreBoardingAssignedManagerName] =
    React.useState<string | null>(null);
  const [storageMode, setStorageMode] = React.useState<"s3" | "memory">("memory");
  const [realtimeChannels, setRealtimeChannels] = React.useState<readonly string[]>([]);
  const [aiEnabledScopes, setAiEnabledScopes] = React.useState<readonly string[]>([]);
  const [liveSession, setLiveSession] =
    React.useState<SessionContextDto | null>(null);

  const applyPreBoardingPayload = React.useCallback(
    (dto: PreBoardingPortalLiveStateDto) => {
      setIsPreBoardingLive(true);
      setPreBoardingAssignedUnitName(dto.assignedUnitName ?? null);
      setPreBoardingAssignedManagerName(dto.assignedManagerName ?? null);
      setStorageMode(dto.storageMode);
      setSnapshot((prev) => ({
        ...prev,
        organization: {
          ...prev.organization,
          org_id: dto.orgId,
          org_name: dto.orgName,
          org_ai_features_enabled: dto.orgAiFeaturesEnabled,
        },
        entitlements: {
          ...prev.entitlements,
          ent_max_file_bytes: dto.maxFileBytes,
        },
      }));
      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: [dto.hire],
      }));
      setPreBoardingPortal({
        candidates: [dto.candidate],
        selectedHireId: dto.candidate.pre_emp_id,
      });
    },
    []
  );

  const hydrateLivePreBoardingState = React.useCallback(async () => {
    const res = await fetchPreBoardingState();
    if (res.status === 200 && "data" in res) {
      applyPreBoardingPayload(res.data);
      return { ok: true as const };
    }
    const code = "error" in res ? res.error.code : undefined;
    if (code === "401_PREBOARDING_SESSION_REVOKED") {
      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: prev.candidates.map((c) => ({
          ...c,
          pre_status: "PROMOTED_ACTIVE",
        })),
      }));
      return { ok: false as const, code };
    }
    return { ok: false as const, code };
  }, [applyPreBoardingPayload]);

  const applyBootstrapPayload = React.useCallback(
    (dto: WorkspaceBootstrapDto) => {
      setLiveSession(dto.session);
      setIsLiveMode(true);
      setIsPreBoardingLive(false);
      setPreBoardingAssignedUnitName(null);
      setPreBoardingAssignedManagerName(null);
      setStorageMode(dto.storageMode);
      setAiEnabledScopes(
        Array.isArray(dto.aiEnabledScopes) ? dto.aiEnabledScopes : []
      );

      const needsMfa =
        dto.session.session.requiresAal2 && !dto.session.session.isAal2;

      if (dto.mode === "ONBOARDING_OWNER") {
        setAuthStatus(needsMfa ? "mfa_required" : "onboarding_owner");
        return;
      }

      setAuthStatus(needsMfa ? "mfa_required" : "authenticated");

      if (
        dto.activeOrg &&
        dto.emailPolicy &&
        dto.domainRecord &&
        dto.shiftPolicy &&
        dto.entitlements
      ) {
        const nextOrg = dto.activeOrg;
        const nextEmailPolicy = dto.emailPolicy;
        const nextDomainRecord = dto.domainRecord;
        const nextShiftPolicy = dto.shiftPolicy;
        const nextEntitlements = dto.entitlements;

        setSnapshot((prev) => ({
          ...prev,
          organization: nextOrg,
          emailPolicy: nextEmailPolicy,
          domainRecord: nextDomainRecord,
          shiftPolicy: nextShiftPolicy,
          entitlements: nextEntitlements,
          orgUnits: dto.orgUnits,
          permissionGroups: dto.permissionGroups,
          memberships: dto.memberships,
          memberGroupScopes: dto.memberGroupScopes,
          employees: dto.employees,
          actorMemId: dto.actorMemId,
        }));
      }

      setOperations((prev) => ({
        ...prev,
        presenceRecords: dto.presenceRecords,
        realtimeMode: dto.realtimeMode,
        webhookConfig: dto.webhookConfig ?? prev.webhookConfig,
        outboxJobs: dto.outboxJobs,
        dtrExceptions: dto.dtrExceptions,
        payPeriods: dto.payPeriods.length > 0 ? dto.payPeriods : prev.payPeriods,
        dtrSummaryRows: dto.dtrSummaryRows,
      }));

      setTeamFloor((prev) => ({
        ...prev,
        teamShiftSchedules: dto.teamShiftSchedules,
        probationPlans: dto.probationPlans,
        probationMilestones: dto.probationMilestones,
      }));

      setSelfService((prev) => ({
        ...prev,
        documents: dto.selfServiceDocuments,
      }));

      setProbationCompliance((prev) => ({
        ...prev,
        probationTemplates: dto.probationTemplates,
        securityIncidents: dto.securityIncidents,
        complianceOutboxAlerts: dto.complianceOutboxAlerts,
      }));

      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: dto.preBoardingHires,
        itProvisioningTickets: dto.itProvisioningTickets,
        onboardingOutboxJobs: dto.onboardingOutboxJobs,
        presignGetEvents: dto.presignGetEvents,
        disposalCertificates: dto.disposalCertificates,
        dolePackets: dto.dolePackets,
        auditEvents: dto.auditLogs,
      }));
    },
    []
  );

  const refreshWorkspaceState = React.useCallback(async () => {
    const res = await fetchWorkspaceBootstrap();
    if (res.status === 200 && "data" in res) {
      applyBootstrapPayload(res.data);
      return;
    }

    const code = "error" in res ? res.error.code : undefined;
    if (code === "403_SUPERADMIN_ZERO_PII_SNOOPING") {
      setAuthStatus("superadmin");
      setIsLiveMode(false);
      setIsPreBoardingLive(false);
      return;
    }
    if (code === "403_PRE_BOARDING_SANDBOX_ISOLATED") {
      setAuthStatus("preboarding");
      setIsLiveMode(false);
      await hydrateLivePreBoardingState();
      return;
    }
    if (res.status === 401) {
      setAuthStatus("unauthenticated");
      setIsLiveMode(false);
      setIsPreBoardingLive(false);
      setLiveSession(null);
      return;
    }
    setAuthStatus("unauthenticated");
    setIsLiveMode(false);
    setIsPreBoardingLive(false);
  }, [applyBootstrapPayload, hydrateLivePreBoardingState]);

  // Client-only hydration on mount (zero SSR DB queries, build-time prerender safe)
  React.useEffect(() => {
    let active = true;
    void (async () => {
      const res = await fetchWorkspaceBootstrap();
      if (!active) return;
      if (res.status === 200 && "data" in res) {
        applyBootstrapPayload(res.data);
        return;
      }
      const code = "error" in res ? res.error.code : undefined;
      if (code === "403_SUPERADMIN_ZERO_PII_SNOOPING") {
        setAuthStatus("superadmin");
        setIsLiveMode(false);
        setIsPreBoardingLive(false);
      } else if (code === "403_PRE_BOARDING_SANDBOX_ISOLATED") {
        setAuthStatus("preboarding");
        setIsLiveMode(false);
        await hydrateLivePreBoardingState();
      } else {
        setAuthStatus("unauthenticated");
        setIsLiveMode(false);
        setIsPreBoardingLive(false);
        setLiveSession(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyBootstrapPayload, hydrateLivePreBoardingState]);

  // Negotiate scoped Realtime transport token (`POST /api/workspace/realtime/token`)
  React.useEffect(() => {
    if (!isLiveMode || authStatus !== "authenticated") {
      return;
    }
    let cancelled = false;
    void (async () => {
      const tokenRes = await requestRealtimeToken();
      if (!tokenRes || cancelled) return;
      setRealtimeChannels(tokenRes.channels);
      setOperations((prev) => ({
        ...prev,
        realtimeMode: tokenRes.transportUiMode,
      }));
    })();
    return () => {
      cancelled = true;
    };
  }, [authStatus, isLiveMode]);

  // 30-second DB polling for live operational presence (`REALTIME_PROVIDER="polling"`)
  React.useEffect(() => {
    if (!isLiveMode || authStatus !== "authenticated") {
      return;
    }

    let cancelled = false;
    const poll = async () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      const polled = await fetchOperationalPresence();
      if (!polled || cancelled) return;
      setOperations((prev) => ({
        ...prev,
        realtimeMode: polled.realtimeMode,
        presenceRecords: polled.records.map((rec) => ({
          att_id: rec.att_id,
          att_org_id: rec.att_org_id,
          att_emp_id: rec.att_emp_id,
          shf_id: rec.shf_id,
          shf_label: rec.shf_label,
          att_shift_date: rec.att_shift_date,
          att_iana_timezone: rec.att_iana_timezone,
          att_presence_status: rec.att_presence_status,
          att_expected_return_local: rec.att_expected_return_local,
          att_overbreak_mins: rec.att_overbreak_mins,
          brk_active_id: rec.brk_active_id,
          brk_type: rec.brk_type,
          brk_planned_mins: rec.brk_planned_mins,
          onApprovedLeave: rec.onApprovedLeave,
          att_last_updated_utc: rec.att_last_updated_utc,
        })),
      }));
    };

    const intervalId = window.setInterval(() => {
      void poll();
    }, 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [authStatus, isLiveMode]);

  const actorRank = React.useMemo(
    () =>
      isLiveMode && liveSession
        ? liveSession.role.privilegeRank
        : getMembershipRank(
            snapshot.memberships,
            snapshot.permissionGroups,
            snapshot.actorMemId
          ),
    [
      isLiveMode,
      liveSession,
      snapshot.actorMemId,
      snapshot.memberships,
      snapshot.permissionGroups,
    ]
  );

  const activeMember = React.useMemo(() => {
    const resolved = resolveActiveMemberContext({
      actorMemId: snapshot.actorMemId,
      memberships: snapshot.memberships,
      employees: snapshot.employees,
      permissionGroups: snapshot.permissionGroups,
      memberGroupScopes: snapshot.memberGroupScopes,
      orgUnits: snapshot.orgUnits,
    });

    if (!isLiveMode || !liveSession) {
      return resolved;
    }

    return {
      ...resolved,
      emp_legal_full_name:
        resolved.emp_id ? resolved.emp_legal_full_name : liveSession.user.name,
      grp_code: liveSession.role.groupCode,
      grp_name: liveSession.role.groupName,
      grp_privilege_rank: liveSession.role.privilegeRank,
      mem_aal2_verified: liveSession.session.isAal2,
      mem_is_dpo: liveSession.role.isDpo,
      isOwner: liveSession.role.isOwner,
      isGlobalScope: liveSession.role.isGlobalScope,
      isGlobalPreview: liveSession.role.isGlobalScope,
      isOuScopedHr: liveSession.role.isOuScopedHr,
      homeRoute:
        liveSession.homeRoute === "/superadmin" ||
        liveSession.homeRoute === "/setup"
          ? resolved.homeRoute
          : liveSession.homeRoute,
    };
  }, [
    isLiveMode,
    liveSession,
    snapshot.actorMemId,
    snapshot.employees,
    snapshot.memberGroupScopes,
    snapshot.memberships,
    snapshot.orgUnits,
    snapshot.permissionGroups,
  ]);

  const switchableMembers = React.useMemo(
    () =>
      isLiveMode
        ? []
        : getSwitchableWorkspaceMembers({
            memberships: snapshot.memberships,
            employees: snapshot.employees,
            permissionGroups: snapshot.permissionGroups,
          }),
    [isLiveMode, snapshot.employees, snapshot.memberships, snapshot.permissionGroups]
  );

  const appendHrAuditEvent = React.useCallback(
    (entry: {
      readonly action: string;
      readonly targetId: string;
      readonly ouId: string | null;
      readonly outcome: "ALLOWED" | "BLOCKED" | "ALERT";
      readonly summary: string;
      readonly createdAtUtc?: string;
      readonly entityTable?: string;
      readonly actorType?: AuditActorType;
      readonly actorMemIdOverride?: string;
      readonly actorNameOverride?: string;
    }) => {
      const nowUtc = entry.createdAtUtc ?? new Date().toISOString();
      const inferredTable =
        entry.entityTable ??
        (entry.action.startsWith("VAULT_") || entry.action.startsWith("DOC_")
          ? "employee_documents"
          : entry.action.startsWith("ONBOARDING_") ||
              entry.action.startsWith("PREBOARDING_") ||
              entry.action.startsWith("IT_PROVISIONING_")
            ? "preboarding_hires"
            : entry.action.startsWith("PROBATION_TEMPLATE")
              ? "probation_templates"
              : entry.action.startsWith("PROBATION_")
                ? "probation_plans"
                : entry.action.startsWith("SECURITY_INCIDENT") ||
                    entry.action.startsWith("ASIR_")
                  ? "security_incidents"
                  : entry.action.startsWith("AUDIT_LOG_")
                    ? "audit_logs"
                    : entry.action.startsWith("ORG_") ||
                        entry.action.startsWith("AI_GOVERNANCE")
                      ? "organizations"
                      : entry.action.startsWith("OPS_") ||
                          entry.action.startsWith("DTR_")
                        ? "dtr_exceptions"
                        : "workspace_events");

      setHrOps((prev) => {
        const nextAudId = nextSequentialId(
          "aud-hr",
          prev.auditEvents.map((a) => a.aud_id)
        );
        const created: WorkspaceHrAuditEvent = {
          aud_id: nextAudId,
          aud_org_id: snapshot.organization.org_id,
          aud_actor_mem_id: entry.actorMemIdOverride ?? activeMember.mem_id,
          aud_actor_name:
            entry.actorNameOverride ?? activeMember.emp_legal_full_name,
          aud_actor_type: entry.actorType ?? "HUMAN",
          aud_entity_table: inferredTable,
          aud_action: entry.action,
          aud_target_id: entry.targetId,
          aud_ou_id: entry.ouId,
          aud_outcome: entry.outcome,
          aud_retention_months: 24,
          aud_summary: entry.summary,
          aud_created_at_utc: nowUtc,
        };
        return {
          ...prev,
          auditEvents: [created, ...prev.auditEvents],
        };
      });
    },
    [
      activeMember.emp_legal_full_name,
      activeMember.mem_id,
      snapshot.organization.org_id,
    ]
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
      if (!activeMember.capabilities.has("org.units.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks org.units.manage capability.`,
        };
      }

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

      appendHrAuditEvent({
        action: "ORG_UNIT_CREATED",
        targetId: parentOuId,
        ouId: parentOuId,
        outcome: "ALLOWED",
        entityTable: "org_units",
        summary: result.message,
      });

      return {
        ok: true,
        message: result.message,
      };
    },
    [
      activeMember.capabilities,
      activeMember.grp_code,
      appendHrAuditEvent,
      snapshot.entitlements.ent_max_org_units,
      snapshot.orgUnits,
    ]
  );

  const renameOrgUnitById = React.useCallback(
    (ouId: string, rawName: string): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("org.units.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks org.units.manage capability.`,
        };
      }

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
    [activeMember.capabilities, activeMember.grp_code, snapshot.orgUnits]
  );

  const archiveOrgUnit = React.useCallback(
    (ouId: string): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("org.units.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks org.units.manage capability.`,
        };
      }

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
    [
      activeMember.capabilities,
      activeMember.grp_code,
      snapshot.employees,
      snapshot.orgUnits,
    ]
  );

  const createCustomGroup = React.useCallback(
    (input: CreateCustomGroupInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.groups.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks governance.groups.manage capability.`,
        };
      }

      if (!snapshot.entitlements.ent_capabilities.custom_permission_groups) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          message:
            "Custom security groups are not enabled on your current organization entitlements.",
        };
      }

      if (input.rank > activeMember.grp_privilege_rank) {
        return {
          ok: false,
          code: "403_PRIVILEGE_CEILING",
          message: `403 Forbidden (403_PRIVILEGE_CEILING): Active rank (${activeMember.grp_privilege_rank}) cannot create a security group with higher rank (${input.rank}).`,
        };
      }

      if (
        !activeMember.isOwner &&
        input.capabilities.includes("governance.owners.manage")
      ) {
        return {
          ok: false,
          code: "403_OWNER_ONLY_CONTROL",
          message:
            "403 Forbidden (403_OWNER_ONLY_CONTROL): Only an active ORG_OWNER may grant governance.owners.manage capability.",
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
      activeMember.capabilities,
      activeMember.grp_code,
      activeMember.grp_privilege_rank,
      activeMember.isOwner,
      snapshot.entitlements.ent_capabilities.custom_permission_groups,
      snapshot.organization.org_id,
      snapshot.permissionGroups,
    ]
  );

  const assignDelegatedScope = React.useCallback(
    (input: AssignDelegatedScopeInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.scopes.delegate")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks governance.scopes.delegate capability.`,
        };
      }

      if (!snapshot.entitlements.ent_capabilities.delegated_hrbp_scopes) {
        return {
          ok: false,
          code: "ENTITLEMENT_DISABLED",
          message:
            "Delegated OU scopes are not enabled on your current organization entitlements.",
        };
      }

      const requestedActingMemId = input.actingMemId ?? snapshot.actorMemId;
      const requestedActingRank = getMembershipRank(
        snapshot.memberships,
        snapshot.permissionGroups,
        requestedActingMemId
      );
      if (
        !activeMember.isOwner &&
        requestedActingRank > activeMember.grp_privilege_rank
      ) {
        return {
          ok: false,
          code: "403_PRIVILEGE_CEILING",
          message: `403 Forbidden (403_PRIVILEGE_CEILING): Active rank (${activeMember.grp_privilege_rank}) cannot delegate under a higher-authority identity.`,
        };
      }
      const actingMemId = activeMember.isOwner
        ? requestedActingMemId
        : activeMember.mem_id;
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
        mgs_scope_type:
          targetUnit.ou_is_root && input.includeChildren ? "ALL" : "ASSIGNED",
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
      activeMember.capabilities,
      activeMember.grp_code,
      activeMember.grp_privilege_rank,
      activeMember.isOwner,
      activeMember.mem_id,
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
      if (!activeMember.capabilities.has("governance.scopes.delegate")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks governance.scopes.delegate capability.`,
        };
      }

      const target = snapshot.memberGroupScopes.find((s) => s.mgs_id === mgsId);
      if (!target) {
        return {
          ok: false,
          code: "404_SCOPE_NOT_FOUND",
          message: "Delegated scope entry could not be found.",
        };
      }

      if (target.mgs_mem_id === activeMember.mem_id) {
        return {
          ok: false,
          code: "403_SELF_SCOPE_MUTATION",
          message:
            "403 Forbidden (403_SELF_SCOPE_MUTATION): Anti-Self-Approval blocks revoking your own delegated scope.",
        };
      }

      const targetGroup = snapshot.permissionGroups.find(
        (g) => g.grp_id === target.mgs_grp_id
      );
      if (
        targetGroup &&
        targetGroup.grp_rank > activeMember.grp_privilege_rank
      ) {
        return {
          ok: false,
          code: "403_PRIVILEGE_CEILING",
          message: `403 Forbidden (403_PRIVILEGE_CEILING): Cannot revoke a scope holding higher privilege rank (${targetGroup.grp_rank}) than your own (${activeMember.grp_privilege_rank}).`,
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
    [
      activeMember.capabilities,
      activeMember.grp_code,
      activeMember.grp_privilege_rank,
      activeMember.mem_id,
      snapshot.memberGroupScopes,
      snapshot.permissionGroups,
    ]
  );

  const promoteToCoOwner = React.useCallback(
    (targetMemId: string): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.owners.manage")) {
        return {
          ok: false,
          code: "403_OWNER_ONLY_CONTROL",
          message:
            "403 Forbidden (403_OWNER_ONLY_CONTROL): Promoting backup ORG_OWNER accounts is restricted to an active Organization Owner.",
        };
      }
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
    [activeMember.capabilities, snapshot.employees, snapshot.memberships]
  );

  const demoteOrRemoveOwner = React.useCallback(
    (
      targetMemId: string,
      fallbackGrpCode = "PEOPLE_ADMIN"
    ): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.owners.manage")) {
        return {
          ok: false,
          code: "403_OWNER_ONLY_CONTROL",
          message:
            "403 Forbidden (403_OWNER_ONLY_CONTROL): Demoting or removing ORG_OWNER authority is restricted to an active Organization Owner.",
        };
      }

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
    [activeMember.capabilities, snapshot.employees, snapshot.memberships]
  );

  const updateEmailPolicyAndDomain = React.useCallback(
    (input: UpdateEmailPolicyInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.owners.manage")) {
        return {
          ok: false,
          code: "403_OWNER_ONLY_CONTROL",
          message:
            "403 Forbidden (403_OWNER_ONLY_CONTROL): DNS Domain Lock and organization email security mode require ORG_OWNER authority.",
        };
      }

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
      activeMember.capabilities,
      snapshot.domainRecord.dmn_hostname,
      snapshot.entitlements.ent_capabilities.corporate_domain_lock,
    ]
  );

  const addEmployee = React.useCallback(
    (input: AddEmployeeInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("roster.staff.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks roster.staff.manage capability.`,
        };
      }

      if (!isOuWithinActorScope(activeMember, input.emp_ou_id, snapshot.orgUnits)) {
        return {
          ok: false,
          code: "403_OUT_OF_OU_SCOPE",
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit is outside your assigned OU scope (${activeMember.primaryOuPath}).`,
        };
      }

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
      activeMember,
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

      if (!activeMember.capabilities.has("roster.csv.import")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          committedCount: 0,
          validation,
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks roster.csv.import capability.`,
        };
      }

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

      const outOfScopeRow = validation.validRows.find(
        (row) =>
          !isOuWithinActorScope(
            activeMember,
            row.resolved_ou_id,
            snapshot.orgUnits
          )
      );
      if (outOfScopeRow) {
        return {
          ok: false,
          code: "403_OUT_OF_OU_SCOPE",
          committedCount: 0,
          validation,
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Row ${outOfScopeRow.rowNumber} targets "${outOfScopeRow.resolved_ou_name}" outside your assigned OU scope (${activeMember.primaryOuPath}). Zero rows were committed.`,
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
      activeMember,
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
      if (!activeMember.capabilities.has("roster.staff.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks roster.staff.manage capability.`,
        };
      }

      const target = snapshot.employees.find((e) => e.emp_id === empId);
      if (!target || target.emp_lifecycle_status !== "ACTIVE") {
        return {
          ok: false,
          code: "404_EMPLOYEE_INACTIVE",
          message: "Active employee record could not be found.",
        };
      }

      const targetMembership = snapshot.memberships.find(
        (m) => m.mem_emp_id === empId
      );
      const targetRank = targetMembership
        ? getMembershipRank(
            snapshot.memberships,
            snapshot.permissionGroups,
            targetMembership.mem_id
          )
        : 0;
      const authorityCheck = evaluateRosterTargetAuthority({
        actor: activeMember,
        targetEmpOuId: target.emp_ou_id,
        targetMemId: targetMembership?.mem_id ?? null,
        targetRank,
        orgUnits: snapshot.orgUnits,
      });
      if (!authorityCheck.ok) {
        return {
          ok: false,
          code: authorityCheck.code,
          message: authorityCheck.message,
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
    [
      activeMember,
      snapshot.employees,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.permissionGroups,
    ]
  );

  const toggleEmployeeAttendanceTracked = React.useCallback(
    (empId: string): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("roster.staff.manage")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks roster.staff.manage capability.`,
        };
      }

      const target = snapshot.employees.find((e) => e.emp_id === empId);
      if (!target) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Employee record could not be found.",
        };
      }

      const targetMembership = snapshot.memberships.find(
        (m) => m.mem_emp_id === empId
      );
      const targetRank = targetMembership
        ? getMembershipRank(
            snapshot.memberships,
            snapshot.permissionGroups,
            targetMembership.mem_id
          )
        : 0;
      const authorityCheck = evaluateRosterTargetAuthority({
        actor: activeMember,
        targetEmpOuId: target.emp_ou_id,
        targetMemId: targetMembership?.mem_id ?? null,
        targetRank,
        orgUnits: snapshot.orgUnits,
      });
      if (!authorityCheck.ok) {
        return {
          ok: false,
          code: authorityCheck.code,
          message: authorityCheck.message,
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
    [
      activeMember,
      snapshot.employees,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.permissionGroups,
    ]
  );

  const offboardEmployee = React.useCallback(
    (
      empId: string,
      replacementManagerEmpId: string | null
    ): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("offboarding.revoke.execute")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks offboarding.revoke.execute capability.`,
        };
      }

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

      // Step 0: OU Scope, Anti-Self-Offboard & Privilege Ceiling
      const targetRank = targetMembership
        ? getMembershipRank(
            snapshot.memberships,
            snapshot.permissionGroups,
            targetMembership.mem_id
          )
        : 0;
      const authorityCheck = evaluateRosterTargetAuthority({
        actor: activeMember,
        targetEmpOuId: targetEmp.emp_ou_id,
        targetMemId: targetMembership?.mem_id ?? null,
        targetRank,
        orgUnits: snapshot.orgUnits,
        isOffboarding: true,
      });
      if (!authorityCheck.ok) {
        return {
          ok: false,
          code: authorityCheck.code,
          message: authorityCheck.message,
        };
      }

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
              emp_separated_at: WORKSPACE_REFERENCE_DATE_ISO,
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
    [
      activeMember,
      snapshot.employees,
      snapshot.memberGroupScopes,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.permissionGroups,
    ]
  );

  const updateShiftPolicy = React.useCallback(
    (input: UpdateShiftPolicyInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("operations.policy.manage")) {
        return {
          ok: false,
          code: "403_GLOBAL_POLICY_READ_ONLY",
          message:
            "403 Forbidden (403_GLOBAL_POLICY_READ_ONLY): Global tenant shift policy is read-only for Scoped HRBP accounts. Use Assigned-OU Sec. 7 Shortened Meal Authorization below for unit-scoped adjustments.",
        };
      }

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
        actorGroup: resolveBreakValidatorActorGroup(activeMember),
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
    [activeMember, snapshot.organization.org_default_timezone]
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
        !isEmployeeInActorTeamScope(
          activeMember,
          empId,
          snapshot.employees,
          snapshot.orgUnits,
          { includeSelf: true }
        )
      ) {
        return {
          ok: false,
          code: activeMember.isOuScopedHr
            ? "403_OUT_OF_OU_SCOPE"
            : "403_OUT_OF_REPORTING_TREE",
          message: activeMember.isOuScopedHr
            ? `403 Forbidden (403_OUT_OF_OU_SCOPE): ${targetEmp.emp_legal_full_name} is outside your assigned OU scope (${activeMember.primaryOuPath}).`
            : `403 Forbidden: ${targetEmp.emp_legal_full_name} is outside your recursive reporting tree.`,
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
      if (!activeMember.capabilities.has("operations.policy.manage")) {
        return {
          ok: false,
          code: "403_GLOBAL_POLICY_READ_ONLY",
          message:
            "403 Forbidden (403_GLOBAL_POLICY_READ_ONLY): Outbound chat webhook settings are locked read-only for Scoped HRBP accounts.",
        };
      }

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
    [activeMember.capabilities, snapshot.entitlements.ent_can_use_webhooks]
  );

  const dispatchTestWebhook = React.useCallback(
    (override?: {
      readonly pol_webhook_url?: string;
      readonly pol_webhook_provider?: WebhookProvider;
    }): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("operations.policy.manage")) {
        return {
          ok: false,
          code: "403_GLOBAL_POLICY_READ_ONLY",
          message:
            "403 Forbidden (403_GLOBAL_POLICY_READ_ONLY): Dispatching global tenant test webhooks requires Global PEOPLE_ADMIN or ORG_OWNER authority.",
        };
      }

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
      activeMember.capabilities,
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
        orgUnits: snapshot.orgUnits,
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

      appendHrAuditEvent({
        action: `DTR_EXCEPTION_${input.decision}`,
        targetId: target.exc_id,
        ouId: target.exc_ou_id,
        outcome: "ALLOWED",
        entityTable: "dtr_exceptions",
        summary: `${input.decision === "APPROVED" ? "Approved" : "Rejected"} ${target.exc_type_label} (${target.exc_id}) for ${targetEmp?.emp_legal_full_name ?? target.exc_emp_id}.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: `${input.decision === "APPROVED" ? "Approved" : "Rejected"} ${target.exc_type_label} (${target.exc_id}) for ${targetEmp?.emp_legal_full_name ?? target.exc_emp_id}. Audit note recorded.`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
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
        orgUnits: snapshot.orgUnits,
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
      snapshot.orgUnits,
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
        orgUnits: snapshot.orgUnits,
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

      appendHrAuditEvent({
        action: "PROBATION_RECOMMENDATION_SUBMITTED",
        targetId: targetPlan.ppl_id,
        ouId: targetPlan.ppl_ou_id,
        outcome: "ALLOWED",
        entityTable: "probation_plans",
        summary: `Submitted ${input.recommendation} supervisor recommendation for ${targetEmp?.emp_legal_full_name ?? targetPlan.ppl_emp_id}.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: `Submitted ${input.recommendation} recommendation and supervisor notes for ${targetEmp?.emp_legal_full_name ?? targetPlan.ppl_emp_id}. Queued for HR/Owner final statutory sign-off.`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      snapshot.employees,
      snapshot.orgUnits,
      teamFloor.probationPlans,
    ]
  );

  const finalizeProbationOutcome = React.useCallback(
    (input: FinalizeProbationOutcomeInput): CommitProbationOutcomeResult => {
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

      const targetEmp = snapshot.employees.find(
        (e) => e.emp_id === targetPlan.ppl_emp_id
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Probationary employee record could not be found.",
        };
      }

      const validation = validateFinalProbationOutcome({
        actor: activeMember,
        plan: targetPlan,
        employee: targetEmp,
        outcome: input.finalOutcome,
        extendedEndDate: input.extendedEndDate ?? null,
        extensionDocId: input.extensionDocId ?? null,
        documents: selfService.documents,
        orgUnits: snapshot.orgUnits,
        referenceDateIso: WORKSPACE_REFERENCE_DATE_ISO,
        confirmationChecked: input.confirmationChecked ?? true,
      });

      const nowUtc = new Date().toISOString();
      if (!validation.ok) {
        appendHrAuditEvent({
          action: "PROBATION_OUTCOME_BLOCKED",
          targetId: targetPlan.ppl_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetPlan.ppl_ou_id,
            snapshot.orgUnits
          )
            ? targetPlan.ppl_ou_id
            : null,
          outcome: "BLOCKED",
          entityTable: "probation_plans",
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      const cleanedOutcomeNotes = input.outcomeNotes?.trim() || null;

      setTeamFloor((prev) => ({
        ...prev,
        probationPlans: prev.probationPlans.map((plan) =>
          plan.ppl_id === input.pplId
            ? {
                ...plan,
                evl_final_outcome: validation.outcome,
                evl_outcome_notes: cleanedOutcomeNotes,
                evl_finalized_by_mem_id: activeMember.mem_id,
                evl_finalized_at_utc: nowUtc,
                ppl_extended_end_date:
                  validation.outcome === "EXTEND_PROBATION"
                    ? validation.extendedEndDate
                    : plan.ppl_extended_end_date ?? null,
                ppl_extension_doc_id:
                  validation.outcome === "EXTEND_PROBATION"
                    ? validation.extensionDocId
                    : plan.ppl_extension_doc_id ?? null,
              }
            : plan
        ),
      }));

      if (validation.outcome === "REGULARIZE") {
        setSnapshot((prev) => ({
          ...prev,
          employees: prev.employees.map((emp) =>
            emp.emp_id === targetEmp.emp_id
              ? {
                  ...emp,
                  emp_employment_type: "REGULAR",
                }
              : emp
          ),
        }));
      }

      appendHrAuditEvent({
        action: `PROBATION_OUTCOME_${validation.outcome}`,
        targetId: targetPlan.ppl_id,
        ouId: targetPlan.ppl_ou_id,
        outcome: validation.icmcPostCeilingWarning ? "ALERT" : "ALLOWED",
        entityTable: "probation_plans",
        summary: validation.message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        icmcPostCeilingWarning: validation.icmcPostCeilingWarning,
        message: validation.message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      selfService.documents,
      snapshot.employees,
      snapshot.orgUnits,
      teamFloor.probationPlans,
    ]
  );

  const saveProbationTemplate = React.useCallback(
    (input: SaveProbationTemplateInput): WorkspaceActionResult => {
      const validation = validateProbationTemplate({
        actor: activeMember,
        input,
        existingTemplates: probationCompliance.probationTemplates,
        editingPrbId: input.editingPrbId ?? null,
      });

      const nowUtc = new Date().toISOString();
      if (!validation.ok) {
        appendHrAuditEvent({
          action: "PROBATION_TEMPLATE_BLOCKED",
          targetId: input.editingPrbId ?? (input.prb_code || "template"),
          ouId: null,
          outcome: "BLOCKED",
          entityTable: "probation_templates",
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      const isEditing = Boolean(input.editingPrbId);
      const nextPrbId =
        input.editingPrbId ??
        nextSequentialId(
          "prb-custom",
          probationCompliance.probationTemplates.map((t) => t.prb_id)
        );

      const savedTemplate: WorkspaceProbationTemplate = {
        prb_id: nextPrbId,
        prb_org_id: snapshot.organization.org_id,
        prb_code: validation.normalizedCode,
        prb_name: validation.cleanedName,
        prb_jurisdiction: input.prb_jurisdiction,
        prb_max_duration_days: Math.round(input.prb_max_duration_days),
        prb_is_system: false,
        prb_description: validation.cleanedDescription,
        prb_milestones: validation.sortedMilestones,
        prb_rubric_criteria: validation.normalizedCriteria,
        prb_updated_at_utc: nowUtc,
      };

      setProbationCompliance((prev) => ({
        ...prev,
        probationTemplates: isEditing
          ? prev.probationTemplates.map((tpl) =>
              tpl.prb_id === nextPrbId ? savedTemplate : tpl
            )
          : [...prev.probationTemplates, savedTemplate],
      }));

      appendHrAuditEvent({
        action: isEditing
          ? "PROBATION_TEMPLATE_UPDATED"
          : "PROBATION_TEMPLATE_CREATED",
        targetId: nextPrbId,
        ouId: null,
        outcome: "ALLOWED",
        entityTable: "probation_templates",
        summary: validation.message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: validation.message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      probationCompliance.probationTemplates,
      snapshot.organization.org_id,
    ]
  );

  const attemptLockedCriteriaMutation = React.useCallback(
    (pplId: string): WorkspaceActionResult => {
      const targetPlan = teamFloor.probationPlans.find(
        (plan) => plan.ppl_id === pplId
      );
      if (!targetPlan) {
        return {
          ok: false,
          code: "404_PROBATION_PLAN_NOT_FOUND",
          message: "Probation plan could not be found.",
        };
      }

      const guard = attemptMutateLockedDay1Criteria(targetPlan);
      const nowUtc = new Date().toISOString();

      if (!guard.ok) {
        appendHrAuditEvent({
          action: "PROBATION_DAY1_MUTATION_BLOCKED",
          targetId: targetPlan.ppl_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetPlan.ppl_ou_id,
            snapshot.orgUnits
          )
            ? targetPlan.ppl_ou_id
            : null,
          outcome: "BLOCKED",
          entityTable: "probation_plans",
          summary: guard.message,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: guard.code,
          message: guard.message,
        };
      }

      return {
        ok: true,
        message: guard.message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      snapshot.orgUnits,
      teamFloor.probationPlans,
    ]
  );

  const attemptAuditLogTamperAction = React.useCallback(
    (operation: "UPDATE" | "DELETE", audId: string): AuditLogTamperGuardResult => {
      const guard = attemptAuditLogTamper({ operation, audId });
      appendHrAuditEvent({
        action: `AUDIT_LOG_${operation}_BLOCKED`,
        targetId: audId,
        ouId: null,
        outcome: "BLOCKED",
        entityTable: "audit_logs",
        summary: guard.message,
      });
      return guard;
    },
    [appendHrAuditEvent]
  );

  const simulatePresignGetBurst = React.useCallback((): SimulatePresignBurstResult => {
    const isAuthorized =
      (activeMember.isOwner || activeMember.mem_is_dpo) &&
      activeMember.capabilities.has("compliance.audit.view");
    if (!isAuthorized) {
      return {
        ok: false,
        code: "403_DPO_OR_OWNER_REQUIRED",
        rolling10MinCount: 0,
        message:
          "403 Forbidden (403_DPO_OR_OWNER_REQUIRED): Simulating vault bulk-download anomaly triage requires ORG_OWNER or DPO access.",
      };
    }

    const nowMs = Date.now();
    const nowUtc = new Date(nowMs).toISOString();
    const burstCount = 26;
    const sampleDocId = selfService.documents[0]?.doc_id ?? "doc-me-001";
    const rollingIds = hrOps.presignGetEvents.map((e) => e.evt_id);
    const burstEvents: VaultPresignGetEvent[] = [];

    for (let idx = 0; idx < burstCount; idx += 1) {
      const evtId = nextSequentialId("psg", rollingIds);
      rollingIds.push(evtId);
      burstEvents.push({
        evt_id: evtId,
        actor_mem_id: activeMember.mem_id,
        doc_id: sampleDocId,
        timestamp_ms: nowMs,
        created_at_utc: nowUtc,
      });
    }

    const combinedEvents = [...burstEvents, ...hrOps.presignGetEvents];
    const anomalyEval = evaluatePresignGetAnomaly({
      presignEvents: combinedEvents,
      actorUserId: activeMember.mem_id,
      referenceTimestampMs: nowMs,
      actorDisplayName: activeMember.emp_legal_full_name,
      orgId: snapshot.organization.org_id,
      existingIncidents: probationCompliance.securityIncidents,
    });

    setHrOps((prev) => {
      const nextAudIds = prev.auditEvents.map((a) => a.aud_id);
      const aud1 = nextSequentialId("aud-hr", nextAudIds);
      nextAudIds.push(aud1);
      const aud2 = nextSequentialId("aud-hr", nextAudIds);
      return {
        ...prev,
        presignGetEvents: [...burstEvents, ...prev.presignGetEvents],
        auditEvents: [
          {
            aud_id: aud2,
            aud_org_id: snapshot.organization.org_id,
            aud_actor_mem_id: "system-anomaly-detector",
            aud_actor_name: "Vault Anomaly Monitor",
            aud_actor_type: "SYSTEM",
            aud_entity_table: "security_incidents",
            aud_action: "VAULT_PRESIGN_BURST_ANOMALY",
            aud_target_id: anomalyEval.proposedIncident?.inc_id ?? sampleDocId,
            aud_ou_id: null,
            aud_outcome: "ALERT",
            aud_retention_months: 24,
            aud_summary: anomalyEval.summary,
            aud_created_at_utc: nowUtc,
          },
          {
            aud_id: aud1,
            aud_org_id: snapshot.organization.org_id,
            aud_actor_mem_id: activeMember.mem_id,
            aud_actor_name: activeMember.emp_legal_full_name,
            aud_actor_type: "HUMAN",
            aud_entity_table: "employee_documents",
            aud_action: "DOC_PRESIGN_GET",
            aud_target_id: sampleDocId,
            aud_ou_id: null,
            aud_outcome: "ALLOWED",
            aud_retention_months: 24,
            aud_summary: `Simulated ${burstCount} DOC_PRESIGN_GET vault downloads (${anomalyEval.rolling10MinCount} in rolling 10-minute window).`,
            aud_created_at_utc: nowUtc,
          },
          ...prev.auditEvents,
        ],
      };
    });

    if (anomalyEval.isAnomaly && anomalyEval.proposedIncident) {
      const createdOrUpdatedIncident = anomalyEval.proposedIncident;
      const outboxAlert = anomalyEval.proposedOutboxAlert;

      setProbationCompliance((prev) => {
        const exists = prev.securityIncidents.some(
          (inc) => inc.inc_id === createdOrUpdatedIncident.inc_id
        );
        const nextIncidents = exists
          ? prev.securityIncidents.map((inc) =>
              inc.inc_id === createdOrUpdatedIncident.inc_id
                ? createdOrUpdatedIncident
                : inc
            )
          : [createdOrUpdatedIncident, ...prev.securityIncidents];

        const nextAlertId = nextSequentialId(
          "obx-sec",
          prev.complianceOutboxAlerts.map((a) => a.obx_id)
        );
        const nextAlerts =
          outboxAlert && !exists
            ? [
                { ...outboxAlert, obx_id: nextAlertId },
                ...prev.complianceOutboxAlerts,
              ]
            : prev.complianceOutboxAlerts;

        return {
          ...prev,
          securityIncidents: nextIncidents,
          complianceOutboxAlerts: nextAlerts,
        };
      });
    }

    return {
      ok: true,
      rolling10MinCount: anomalyEval.rolling10MinCount,
      incident: anomalyEval.proposedIncident,
      message: anomalyEval.summary,
    };
  }, [
    activeMember,
    hrOps.presignGetEvents,
    probationCompliance.securityIncidents,
    selfService.documents,
    snapshot.organization.org_id,
  ]);

  const createSecurityIncident = React.useCallback(
    (input: SecurityIncidentMutationInput): CreateSecurityIncidentResult => {
      const nowUtc = new Date().toISOString();
      const validation = validateSecurityIncidentMutation({
        actor: activeMember,
        input,
        referenceNowIsoUtc: nowUtc,
      });

      if (!validation.ok) {
        appendHrAuditEvent({
          action: "SECURITY_INCIDENT_BLOCKED",
          targetId: "incident-draft",
          ouId: null,
          outcome: "BLOCKED",
          entityTable: "security_incidents",
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      const year = validation.reportingYear;
      const existingYearCount = probationCompliance.securityIncidents.filter(
        (inc) => inc.inc_reporting_year === year
      ).length;
      const seq = String(existingYearCount + 1).padStart(3, "0");
      const incId = nextSequentialId(
        `inc-${year}`,
        probationCompliance.securityIncidents.map((i) => i.inc_id)
      );
      const incRefCode = `INC-${year}-${seq}`;

      const created: WorkspaceSecurityIncident = {
        inc_id: incId,
        inc_org_id: snapshot.organization.org_id,
        inc_ref_code: incRefCode,
        inc_title: validation.cleanedTitle,
        inc_description: validation.cleanedDescription,
        inc_status: input.inc_status ?? "TRIAGE",
        inc_impact_confidentiality: input.inc_impact_confidentiality,
        inc_impact_integrity: input.inc_impact_integrity,
        inc_impact_availability: input.inc_impact_availability,
        inc_involves_spi: input.inc_involves_spi,
        inc_affected_subjects_count: input.inc_affected_subjects_count,
        inc_is_notifiable_breach: validation.timers.inc_is_notifiable_breach,
        inc_discovered_at: validation.timers.inc_discovered_at,
        inc_npc_72h_due_at: validation.timers.inc_npc_72h_due_at,
        inc_npc_5d_full_due_at: validation.timers.inc_npc_5d_full_due_at,
        inc_npc_notified_at:
          input.inc_status === "NPC_NOTIFIED" ? nowUtc : null,
        inc_dbnms_ticket_ref: validation.cleanedDbnmsRef,
        inc_remediation_summary: validation.cleanedRemediation,
        inc_reporting_year: year,
        inc_source: "MANUAL_LOG",
        inc_anomaly_actor_mem_id: null,
        inc_anomaly_window_start_ms: null,
        inc_created_by_mem_id: activeMember.mem_id,
        inc_updated_at_utc: nowUtc,
      };

      setProbationCompliance((prev) => ({
        ...prev,
        securityIncidents: [created, ...prev.securityIncidents],
      }));

      appendHrAuditEvent({
        action: "SECURITY_INCIDENT_LOGGED",
        targetId: created.inc_id,
        ouId: null,
        outcome: created.inc_is_notifiable_breach ? "ALERT" : "ALLOWED",
        entityTable: "security_incidents",
        summary: `Logged ${created.inc_ref_code}: ${validation.message}`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        incident: created,
        message: `Logged ${created.inc_ref_code}. ${validation.message}`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      probationCompliance.securityIncidents,
      snapshot.organization.org_id,
    ]
  );

  const updateSecurityIncident = React.useCallback(
    (input: UpdateSecurityIncidentInput): CreateSecurityIncidentResult => {
      const existing = probationCompliance.securityIncidents.find(
        (inc) => inc.inc_id === input.incId
      );
      if (!existing) {
        return {
          ok: false,
          code: "404_INCIDENT_NOT_FOUND",
          message: "Security incident record could not be found.",
        };
      }

      const nowUtc = new Date().toISOString();
      const validation = validateSecurityIncidentMutation({
        actor: activeMember,
        input: {
          inc_title: existing.inc_title,
          inc_description: existing.inc_description,
          inc_status: input.inc_status,
          inc_impact_confidentiality: existing.inc_impact_confidentiality,
          inc_impact_integrity: existing.inc_impact_integrity,
          inc_impact_availability: existing.inc_impact_availability,
          inc_involves_spi: existing.inc_involves_spi,
          inc_affected_subjects_count: existing.inc_affected_subjects_count,
          inc_discovered_at: existing.inc_discovered_at,
          inc_npc_notified_at:
            input.inc_status === "NPC_NOTIFIED"
              ? existing.inc_npc_notified_at ?? nowUtc
              : existing.inc_npc_notified_at,
          inc_dbnms_ticket_ref:
            input.inc_dbnms_ticket_ref ?? existing.inc_dbnms_ticket_ref,
          inc_remediation_summary: input.inc_remediation_summary,
        },
        referenceNowIsoUtc: nowUtc,
      });

      if (!validation.ok) {
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      const nextNotifiedAt =
        input.inc_status === "NPC_NOTIFIED"
          ? existing.inc_npc_notified_at ?? nowUtc
          : existing.inc_npc_notified_at;

      const updated: WorkspaceSecurityIncident = {
        ...existing,
        inc_status: input.inc_status,
        inc_npc_notified_at: nextNotifiedAt,
        inc_dbnms_ticket_ref: validation.cleanedDbnmsRef,
        inc_remediation_summary: validation.cleanedRemediation,
        inc_updated_at_utc: nowUtc,
      };

      setProbationCompliance((prev) => ({
        ...prev,
        securityIncidents: prev.securityIncidents.map((inc) =>
          inc.inc_id === existing.inc_id ? updated : inc
        ),
      }));

      appendHrAuditEvent({
        action: `SECURITY_INCIDENT_${input.inc_status}`,
        targetId: updated.inc_id,
        ouId: null,
        outcome: "ALLOWED",
        entityTable: "security_incidents",
        summary: `Updated ${updated.inc_ref_code} status to ${updated.inc_status}${updated.inc_npc_notified_at && input.inc_status === "NPC_NOTIFIED" ? ` (inc_npc_notified_at: ${updated.inc_npc_notified_at})` : ""}${updated.inc_dbnms_ticket_ref ? ` · DBNMS ${updated.inc_dbnms_ticket_ref}` : ""}.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        incident: updated,
        message: `Updated ${updated.inc_ref_code} to ${updated.inc_status}${input.inc_status === "NPC_NOTIFIED" ? ` and stamped inc_npc_notified_at (${updated.inc_npc_notified_at})` : ""}.`,
      };
    },
    [activeMember, appendHrAuditEvent, probationCompliance.securityIncidents]
  );

  const generateDbnmsAsirPacket = React.useCallback(
    (year: number): GenerateAsirPacketResult => {
      const isAuthorized =
        (activeMember.isOwner || activeMember.mem_is_dpo) &&
        activeMember.capabilities.has("compliance.asir.export");
      if (!isAuthorized) {
        return {
          ok: false,
          code: "403_DPO_OR_OWNER_REQUIRED",
          message:
            "403 Forbidden (403_DPO_OR_OWNER_REQUIRED): Generating DBNMS / ASIR annual security packets requires ORG_OWNER or designated DPO authorization.",
        };
      }

      const dpoMembership = snapshot.memberships.find(
        (m) => m.mem_status === "ACTIVE" && m.mem_is_dpo === true
      );
      const dpoEmployee = dpoMembership
        ? snapshot.employees.find((e) => e.emp_id === dpoMembership.mem_emp_id)
        : null;
      const dpoName =
        dpoEmployee?.emp_legal_full_name ?? activeMember.emp_legal_full_name;

      const nowUtc = new Date().toISOString();
      const packet = buildDbnmsAsirPacket({
        year,
        incidents: probationCompliance.securityIncidents,
        orgName: snapshot.organization.org_name,
        dpoName,
        generatedAtIso: nowUtc,
      });

      const uniquePacket: WorkspaceDbnmsAsirPacket = {
        ...packet,
        asir_id: nextSequentialId(
          `asir-${year}`,
          probationCompliance.asirPackets.map((p) => p.asir_id)
        ),
      };

      setProbationCompliance((prev) => ({
        ...prev,
        asirPackets: [uniquePacket, ...prev.asirPackets],
      }));

      appendHrAuditEvent({
        action: uniquePacket.isZeroIncidentDeclaration
          ? "ASIR_ZERO_INCIDENT_PACKET_GENERATED"
          : "ASIR_PACKET_GENERATED",
        targetId: uniquePacket.asir_id,
        ouId: null,
        outcome: "ALLOWED",
        entityTable: "security_incidents",
        summary: `Generated ${uniquePacket.year} ${uniquePacket.isZeroIncidentDeclaration ? "Zero-Incident ASIR Declaration Packet (NPC Advisory No. 2026-03)" : `DBNMS / ASIR Summary (${uniquePacket.totalIncidents} incidents)`} · ${uniquePacket.manifestSha256}.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        packet: uniquePacket,
        message: uniquePacket.isZeroIncidentDeclaration
          ? `Generated ${year} Zero-Incident ASIR Declaration Packet (${uniquePacket.asir_id} · ${uniquePacket.manifestSha256}) ready for DBNMS filing by ${uniquePacket.filing_deadline_iso}.`
          : `Generated ${year} DBNMS / ASIR Summary Packet (${uniquePacket.asir_id} · ${uniquePacket.totalIncidents} incidents · ${uniquePacket.manifestSha256}).`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      probationCompliance.asirPackets,
      probationCompliance.securityIncidents,
      snapshot.employees,
      snapshot.memberships,
      snapshot.organization.org_name,
    ]
  );

  const toggleAiGovernanceFeature = React.useCallback(
    (input: ToggleAiGovernanceInput): WorkspaceActionResult => {
      const validation = validateAiGovernanceToggle({
        actor: activeMember,
        nextEnabled: input.nextEnabled,
        piaAttested: input.piaAttested,
      });

      const nowUtc = new Date().toISOString();
      if (!validation.ok) {
        appendHrAuditEvent({
          action: "AI_GOVERNANCE_TOGGLE_BLOCKED",
          targetId: snapshot.organization.org_id,
          ouId: null,
          outcome: "BLOCKED",
          entityTable: "organizations",
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      setSnapshot((prev) => ({
        ...prev,
        organization: {
          ...prev.organization,
          org_ai_features_enabled: validation.nextEnabled,
        },
      }));

      appendHrAuditEvent({
        action: validation.nextEnabled
          ? "AI_GOVERNANCE_ENABLED"
          : "AI_GOVERNANCE_DISABLED",
        targetId: snapshot.organization.org_id,
        ouId: null,
        outcome: "ALLOWED",
        entityTable: "organizations",
        summary: validation.message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: validation.message,
      };
    },
    [activeMember, appendHrAuditEvent, snapshot.organization.org_id]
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
                doc_av_scan_status: "CLEAN",
                doc_storage_object_key: `r2://${doc.doc_org_id}/201/${doc.doc_emp_id}/${doc.doc_id}/${check.normalizedFileName}`,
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
                doc_av_scan_status: "CLEAN",
                doc_storage_object_key: `r2://${doc.doc_org_id}/201/${doc.doc_emp_id}/${doc.doc_id}/${signedFilename}`,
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

      appendHrAuditEvent({
        action: "PROBATION_EVALUATION_ACKNOWLEDGED",
        targetId: targetPlan.ppl_id,
        ouId: targetPlan.ppl_ou_id,
        outcome: "ALLOWED",
        entityTable: "probation_plans",
        summary: `Employee ${activeMember.emp_legal_full_name} e-acknowledged probation evaluation (${certificate.esg_pdf_sha256_hash}); receipt ${receiptDocId} archived under CIVIL_CONTRACT_4Y.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: `Recorded probation evaluation e-acknowledgment (${certificate.esg_pdf_sha256_hash}) and appended receipt ${receiptDocId} to your 201 Vault under CIVIL_CONTRACT_4Y.`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      selfService.documents,
      snapshot.employees,
      snapshot.organization.org_id,
      teamFloor.probationPlans,
    ]
  );

  const recordPresignedGetAccess = React.useCallback(
    (input: RecordPresignedGetInput): RecordPresignedGetResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 document could not be found.",
        };
      }

      const nowMs = Date.now();
      const nowUtc = new Date(nowMs).toISOString();
      const decision = evaluatePresignedGetAccess({
        actor: activeMember,
        doc: targetDoc,
        orgUnits: snapshot.orgUnits,
        nowIsoUtc: nowUtc,
        overrideAal2Verified: input.overrideAal2Verified,
      });

      if (!decision.allowed) {
        appendHrAuditEvent({
          action: "DOC_PRESIGN_GET_BLOCKED",
          targetId: targetDoc.doc_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetDoc.doc_ou_id,
            snapshot.orgUnits
          )
            ? targetDoc.doc_ou_id
            : null,
          outcome: "BLOCKED",
          summary: `${decision.code}: ${decision.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: decision.code,
          message: decision.message,
        };
      }

      const incrementCount = Math.max(
        1,
        Math.min(30, input.simulateBurstCount ?? 1)
      );
      const newEvents: VaultPresignGetEvent[] = [];
      const rollingIds = hrOps.presignGetEvents.map((e) => e.evt_id);

      for (let idx = 0; idx < incrementCount; idx += 1) {
        const evtId = nextSequentialId("psg", rollingIds);
        rollingIds.push(evtId);
        newEvents.push({
          evt_id: evtId,
          actor_mem_id: activeMember.mem_id,
          doc_id: targetDoc.doc_id,
          timestamp_ms: nowMs,
          created_at_utc: nowUtc,
        });
      }

      const combinedEvents = [...newEvents, ...hrOps.presignGetEvents];
      const anomaly = evaluatePresignAnomalyCounter({
        events: combinedEvents,
        actorMemId: activeMember.mem_id,
        referenceNowMs: nowMs,
      });

      const complianceAnomaly = anomaly.isAnomaly
        ? evaluatePresignGetAnomaly({
            presignEvents: combinedEvents,
            actorUserId: activeMember.mem_id,
            referenceTimestampMs: nowMs,
            actorDisplayName: activeMember.emp_legal_full_name,
            orgId: snapshot.organization.org_id,
            existingIncidents: probationCompliance.securityIncidents,
          })
        : null;

      setHrOps((prev) => {
        const nextAudIds = prev.auditEvents.map((a) => a.aud_id);
        const addedAudits: WorkspaceHrAuditEvent[] = [];

        const accessAudId = nextSequentialId("aud-hr", nextAudIds);
        nextAudIds.push(accessAudId);
        addedAudits.push({
          aud_id: accessAudId,
          aud_org_id: snapshot.organization.org_id,
          aud_actor_mem_id: activeMember.mem_id,
          aud_actor_name: activeMember.emp_legal_full_name,
          aud_actor_type: "HUMAN",
          aud_entity_table: "employee_documents",
          aud_action: "DOC_PRESIGN_GET",
          aud_target_id: targetDoc.doc_id,
          aud_ou_id: targetDoc.doc_ou_id,
          aud_outcome: "ALLOWED",
          aud_retention_months: 24,
          aud_summary:
            incrementCount > 1
              ? `Simulated ${incrementCount} DOC_PRESIGN_GET requests for ${targetDoc.doc_id} (${anomaly.rolling10MinCount} in 10m window).`
              : `Issued 60s single-object pre-signed GET for ${targetDoc.doc_id} (AAL2 verified, AV CLEAN).`,
          aud_created_at_utc: nowUtc,
        });

        if (anomaly.isAnomaly) {
          const anomalyAudId = nextSequentialId("aud-hr", nextAudIds);
          nextAudIds.push(anomalyAudId);
          addedAudits.push({
            aud_id: anomalyAudId,
            aud_org_id: snapshot.organization.org_id,
            aud_actor_mem_id: "system-anomaly-detector",
            aud_actor_name: "Vault Anomaly Monitor",
            aud_actor_type: "SYSTEM",
            aud_entity_table: "security_incidents",
            aud_action: "VAULT_PRESIGN_BURST_ANOMALY",
            aud_target_id:
              complianceAnomaly?.proposedIncident?.inc_id ?? targetDoc.doc_id,
            aud_ou_id: targetDoc.doc_ou_id,
            aud_outcome: "ALERT",
            aud_retention_months: 24,
            aud_summary: complianceAnomaly?.summary ?? anomaly.summary,
            aud_created_at_utc: nowUtc,
          });
        }

        return {
          ...prev,
          presignGetEvents: [...newEvents, ...prev.presignGetEvents],
          auditEvents: [...addedAudits, ...prev.auditEvents],
        };
      });

      if (complianceAnomaly?.isAnomaly && complianceAnomaly.proposedIncident) {
        const incidentRecord = complianceAnomaly.proposedIncident;
        const alertRecord = complianceAnomaly.proposedOutboxAlert;
        setProbationCompliance((prev) => {
          const exists = prev.securityIncidents.some(
            (inc) => inc.inc_id === incidentRecord.inc_id
          );
          const nextIncidents = exists
            ? prev.securityIncidents.map((inc) =>
                inc.inc_id === incidentRecord.inc_id ? incidentRecord : inc
              )
            : [incidentRecord, ...prev.securityIncidents];
          const nextAlertId = nextSequentialId(
            "obx-sec",
            prev.complianceOutboxAlerts.map((a) => a.obx_id)
          );
          const nextAlerts =
            alertRecord && !exists
              ? [
                  { ...alertRecord, obx_id: nextAlertId },
                  ...prev.complianceOutboxAlerts,
                ]
              : prev.complianceOutboxAlerts;
          return {
            ...prev,
            securityIncidents: nextIncidents,
            complianceOutboxAlerts: nextAlerts,
          };
        });
      }

      return {
        ok: true,
        descriptor: decision.descriptor,
        anomaly,
        message: anomaly.isAnomaly
          ? complianceAnomaly?.summary ?? anomaly.summary
          : decision.message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.presignGetEvents,
      probationCompliance.securityIncidents,
      selfService.documents,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const verifyVaultDocument = React.useCallback(
    (input: VerifyVaultDocumentInput): WorkspaceActionResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 document could not be found.",
        };
      }

      const check = evaluateVaultVerificationAction({
        actor: activeMember,
        doc: targetDoc,
        decision: input.decision,
        rejectionReason: input.rejectionReason,
        orgUnits: snapshot.orgUnits,
        referenceDateIso: WORKSPACE_REFERENCE_DATE_ISO,
      });

      const nowUtc = new Date().toISOString();
      if (!check.ok) {
        appendHrAuditEvent({
          action: "VAULT_VERIFY_BLOCKED",
          targetId: targetDoc.doc_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetDoc.doc_ou_id,
            snapshot.orgUnits
          )
            ? targetDoc.doc_ou_id
            : null,
          outcome: "BLOCKED",
          summary: `${check.code}: ${check.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      setSelfService((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) => {
          if (doc.doc_id !== input.docId) return doc;
          if (check.nextStatus === "VERIFIED") {
            return {
              ...doc,
              doc_status: "VERIFIED",
              doc_rejection_reason: null,
              doc_waiver_days_remaining: null,
              doc_waiver_window_days: null,
              doc_waiver_due_at: null,
              doc_verified_by_name: activeMember.emp_legal_full_name,
              doc_verified_at_utc: nowUtc,
            };
          }
          if (check.nextStatus === "NEEDS_RESUBMISSION") {
            return {
              ...doc,
              doc_status: "NEEDS_RESUBMISSION",
              doc_rejection_reason: check.cleanedReason,
              doc_waiver_days_remaining: null,
              doc_waiver_window_days: null,
              doc_waiver_due_at: null,
              doc_verified_by_name: null,
              doc_verified_at_utc: null,
            };
          }
          return {
            ...doc,
            doc_status: "WAIVED",
            doc_rejection_reason: null,
            doc_waiver_window_days: 15,
            doc_waiver_days_remaining: 15,
            doc_waiver_due_at: check.waiverDueAt,
          };
        }),
      }));

      appendHrAuditEvent({
        action: `VAULT_DOC_${check.nextStatus}`,
        targetId: targetDoc.doc_id,
        ouId: targetDoc.doc_ou_id,
        outcome: "ALLOWED",
        summary: check.message,
        createdAtUtc: nowUtc,
      });

      // Mirror HR Vault verification decisions back onto active pre-boarding checklist slots
      const matchingCandidate = preBoardingPortal.candidates.find(
        (candidate) => candidate.pre_emp_id === targetDoc.doc_emp_id
      );
      if (matchingCandidate) {
        const updatedSlots = matchingCandidate.checklistSlots.map((slot) => {
          if (
            slot.doc_id !== targetDoc.doc_id &&
            slot.tpl_code !== targetDoc.doc_tpl_code
          ) {
            return slot;
          }
          if (check.nextStatus === "VERIFIED") {
            return {
              ...slot,
              status: "VERIFIED" as const,
              rejection_reason: null,
              waiver_days_remaining: null,
              waiver_window_days: null,
              waiver_due_at: null,
            };
          }
          if (check.nextStatus === "NEEDS_RESUBMISSION") {
            return {
              ...slot,
              status: "NEEDS_RESUBMISSION" as const,
              rejection_reason: check.cleanedReason,
              waiver_days_remaining: null,
              waiver_window_days: null,
              waiver_due_at: null,
            };
          }
          return {
            ...slot,
            status: "WAIVED" as const,
            rejection_reason: null,
            waiver_window_days: 15,
            waiver_days_remaining: 15,
            waiver_due_at: check.waiverDueAt,
          };
        });

        const readiness = computeCandidateReadinessSummary({
          checklistSlots: updatedSlots,
          envelopes: matchingCandidate.envelopes,
          profile: matchingCandidate.profile,
        });

        setPreBoardingPortal((prev) => ({
          ...prev,
          candidates: prev.candidates.map((candidate) =>
            candidate.pre_emp_id === matchingCandidate.pre_emp_id
              ? { ...candidate, checklistSlots: updatedSlots }
              : candidate
          ),
        }));

        setHrOps((prev) => ({
          ...prev,
          preBoardingHires: prev.preBoardingHires.map((hire) =>
            hire.pre_emp_id === matchingCandidate.pre_emp_id
              ? {
                  ...hire,
                  pre_checklist_completed: readiness.completedChecklistSlots,
                  pre_checklist_total: readiness.totalChecklistSlots,
                }
              : hire
          ),
        }));

        setTeamFloor((prev) => ({
          ...prev,
          onboardingReadiness: prev.onboardingReadiness.map((row) =>
            row.onb_emp_id === matchingCandidate.pre_emp_id
              ? {
                  ...row,
                  onb_readiness_percent: readiness.nonMedicalReadinessPercent,
                  onb_completed_non_medical_items:
                    readiness.completedNonMedicalSlots,
                  onb_total_non_medical_items: readiness.totalNonMedicalSlots,
                  onb_pending_non_medical_count:
                    readiness.pendingNonMedicalSlots,
                }
              : row
          ),
        }));
      }

      return {
        ok: true,
        message: check.message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      preBoardingPortal.candidates,
      selfService.documents,
      snapshot.orgUnits,
    ]
  );

  const applyEmployeeChecklistSwap = React.useCallback(
    (input: ApplyChecklistSwapInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("vault.documents.verify")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks vault.documents.verify capability.`,
        };
      }

      const targetEmp = snapshot.employees.find(
        (emp) => emp.emp_id === input.empId
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Selected employee record could not be found.",
        };
      }

      if (!isOuWithinActorScope(activeMember, targetEmp.emp_ou_id, snapshot.orgUnits)) {
        return {
          ok: false,
          code: "403_OUT_OF_OU_SCOPE",
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Cannot swap 201 checklist template for ${targetEmp.emp_legal_full_name} outside your assigned OU scope (${activeMember.primaryOuPath}).`,
        };
      }

      const targetTemplate = hrOps.checklistTemplates.find(
        (tpl) => tpl.chk_id === input.targetTemplateId
      );
      if (!targetTemplate) {
        return {
          ok: false,
          code: "404_TEMPLATE_NOT_FOUND",
          message: "Selected checklist template could not be found.",
        };
      }

      const employeeDocs = selfService.documents.filter(
        (doc) => doc.doc_emp_id === targetEmp.emp_id
      );
      const preview = previewChecklistTemplateSwap(employeeDocs, targetTemplate);
      const archiveIds = new Set(
        preview.archivedUnfulfilledDocs.map((doc) => doc.doc_id)
      );

      const rollingDocIds = selfService.documents.map((doc) => doc.doc_id);
      const addedDocuments: WorkspaceSelfDocument[] = preview.addedSlots.map(
        (slot) => {
          const nextDocId = nextSequentialId("doc-swap", rollingDocIds);
          rollingDocIds.push(nextDocId);
          return {
            doc_id: nextDocId,
            doc_org_id: snapshot.organization.org_id,
            doc_emp_id: targetEmp.emp_id,
            doc_ou_id: targetEmp.emp_ou_id,
            doc_tpl_code: slot.tpl_code,
            doc_tpl_version: slot.tpl_version,
            doc_title: slot.title,
            doc_type: slot.doc_type,
            doc_is_health_spi: slot.is_health_spi,
            doc_av_scan_status: "NOT_APPLICABLE",
            doc_storage_object_key: null,
            doc_checklist_tpl_id: targetTemplate.chk_id,
            doc_status: "PENDING",
            doc_retention_class: slot.retention_class,
            doc_retention_until: computeStatutoryRetentionUntil(
              slot.retention_class,
              WORKSPACE_REFERENCE_DATE_ISO
            ),
            doc_waiver_days_remaining: null,
            doc_waiver_window_days: null,
            doc_waiver_due_at: null,
            doc_rejection_reason: null,
            doc_legal_hold: false,
            doc_legal_hold_reason: null,
            doc_legal_hold_set_by_mem_id: null,
            doc_legal_hold_set_at_utc: null,
            doc_disposed_at_utc: null,
            doc_disposal_cert_id: null,
            doc_notary_commission_no: null,
            doc_edst_stamp_ref: null,
            doc_ren_video_ref: null,
            doc_enf_provider: null,
            doc_file_name: null,
            doc_mime_type: null,
            doc_file_bytes: null,
            doc_submitted_at_utc: null,
            doc_verified_by_name: null,
            doc_verified_at_utc: null,
            doc_sha256_preview: slot.requires_esign
              ? "sha256:awaiting-esign"
              : "sha256:pending-upload",
            tpl_requires_esign: slot.requires_esign,
            tpl_requires_notarization: slot.requires_notarization,
            esg_id: slot.requires_esign ? `esg-${nextDocId}` : null,
            esg_tier: slot.esg_tier,
            esg_body_clauses: slot.requires_esign
              ? [
                  `Confirms compliance with ${slot.title} (${slot.tpl_version}) assigned via ${targetTemplate.chk_name}.`,
                ]
              : [],
            esg_certificate: null,
            esg_enf_accredited_providers: [],
          };
        }
      );

      setSelfService((prev) => ({
        ...prev,
        documents: [
          ...prev.documents.map((doc) =>
            archiveIds.has(doc.doc_id)
              ? {
                  ...doc,
                  doc_status: "ARCHIVED_UNFULFILLED" as const,
                }
              : doc
          ),
          ...addedDocuments,
        ],
      }));

      const summary = `Swapped ${targetEmp.emp_legal_full_name} to "${targetTemplate.chk_name}": added ${addedDocuments.length} missing ${addedDocuments.length === 1 ? "slot" : "slots"}, archived ${archiveIds.size} unfulfilled ${archiveIds.size === 1 ? "slot" : "slots"}, and preserved ${preview.preservedUploadedCount} uploaded/signed files (0 files deleted).`;

      appendHrAuditEvent({
        action: "VAULT_CHECKLIST_TEMPLATE_SWAPPED",
        targetId: targetEmp.emp_id,
        ouId: targetEmp.emp_ou_id,
        outcome: "ALLOWED",
        summary,
      });

      return {
        ok: true,
        message: summary,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.checklistTemplates,
      selfService.documents,
      snapshot.employees,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const toggleDocumentLegalHold = React.useCallback(
    (input: ToggleLegalHoldInput): WorkspaceActionResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 document could not be found.",
        };
      }

      const check = validateLegalHoldMutation({
        actor: activeMember,
        doc: targetDoc,
        enableHold: input.enableHold,
        reason: input.reason,
        orgUnits: snapshot.orgUnits,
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
                doc_legal_hold: input.enableHold,
                doc_legal_hold_reason: check.cleanedReason,
                doc_legal_hold_set_by_mem_id: input.enableHold
                  ? activeMember.mem_id
                  : null,
                doc_legal_hold_set_at_utc: input.enableHold ? nowUtc : null,
              }
            : doc
        ),
      }));

      appendHrAuditEvent({
        action: input.enableHold
          ? "VAULT_LEGAL_HOLD_ENABLED"
          : "VAULT_LEGAL_HOLD_RELEASED",
        targetId: targetDoc.doc_id,
        ouId: targetDoc.doc_ou_id,
        outcome: "ALLOWED",
        summary: check.message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: check.message,
      };
    },
    [activeMember, appendHrAuditEvent, selfService.documents, snapshot.orgUnits]
  );

  const disposeExpiredDocument = React.useCallback(
    (input: DisposeDocumentInput): DisposeDocumentResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested 201 document could not be found.",
        };
      }

      const check = validateDocumentDisposal({
        actor: activeMember,
        doc: targetDoc,
        confirmationChecked: input.confirmationChecked,
        orgUnits: snapshot.orgUnits,
        referenceDateIso: WORKSPACE_REFERENCE_DATE_ISO,
      });

      const nowUtc = new Date().toISOString();
      if (!check.ok) {
        appendHrAuditEvent({
          action: "VAULT_DISPOSAL_BLOCKED",
          targetId: targetDoc.doc_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetDoc.doc_ou_id,
            snapshot.orgUnits
          )
            ? targetDoc.doc_ou_id
            : null,
          outcome: "BLOCKED",
          summary: `${check.code}: ${check.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const ownerEmp = snapshot.employees.find(
        (emp) => emp.emp_id === targetDoc.doc_emp_id
      ) ?? {
        emp_code: targetDoc.doc_emp_id,
        emp_legal_full_name: targetDoc.doc_emp_id,
      };

      const certId = nextSequentialId(
        "cert-disp",
        hrOps.disposalCertificates.map((c) => c.cert_id)
      );

      const certificate = buildDisposalCertificate({
        certId,
        doc: targetDoc,
        employee: ownerEmp,
        actor: activeMember,
        disposedAtUtc: nowUtc,
      });

      setSelfService((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) =>
          doc.doc_id === input.docId
            ? {
                ...doc,
                doc_status: "DISPOSED",
                doc_storage_object_key: null,
                doc_file_name: null,
                doc_file_bytes: null,
                doc_disposed_at_utc: nowUtc,
                doc_disposal_cert_id: certId,
              }
            : doc
        ),
      }));

      setHrOps((prev) => ({
        ...prev,
        disposalCertificates: [certificate, ...prev.disposalCertificates],
      }));

      const message = `Certified disposal completed for ${targetDoc.doc_id}: status set to DISPOSED, doc_storage_object_key zeroed, and RA 10173 Sec. 27(b) Certificate ${certId} issued (${certificate.cert_sha256_digest}).`;
      appendHrAuditEvent({
        action: "VAULT_DOCUMENT_DISPOSED",
        targetId: targetDoc.doc_id,
        ouId: targetDoc.doc_ou_id,
        outcome: "ALLOWED",
        summary: message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        certificate,
        message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.disposalCertificates,
      selfService.documents,
      snapshot.employees,
      snapshot.orgUnits,
    ]
  );

  const archiveEnfNotarizedDocument = React.useCallback(
    (input: ArchiveEnfDocumentInput): WorkspaceActionResult => {
      const targetDoc = selfService.documents.find(
        (doc) => doc.doc_id === input.docId
      );
      if (!targetDoc) {
        return {
          ok: false,
          code: "404_DOCUMENT_NOT_FOUND",
          message: "Requested Tier-2 ENF document could not be found.",
        };
      }

      const check = validateEnfReturnArchive({
        actor: activeMember,
        doc: targetDoc,
        provider: input.provider,
        notaryCommissionNo: input.notaryCommissionNo,
        edstStampRef: input.edstStampRef,
        renVideoRef: input.renVideoRef,
        fileName: input.fileName,
        orgUnits: snapshot.orgUnits,
      });

      const nowUtc = new Date().toISOString();
      if (!check.ok) {
        appendHrAuditEvent({
          action: "VAULT_ENF_ARCHIVE_BLOCKED",
          targetId: targetDoc.doc_id,
          ouId: isOuWithinActorScope(
            activeMember,
            targetDoc.doc_ou_id,
            snapshot.orgUnits
          )
            ? targetDoc.doc_ou_id
            : null,
          outcome: "BLOCKED",
          summary: `${check.code}: ${check.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      setSelfService((prev) => ({
        ...prev,
        documents: prev.documents.map((doc) =>
          doc.doc_id === input.docId
            ? {
                ...doc,
                doc_status: "VERIFIED",
                doc_av_scan_status: "CLEAN",
                doc_file_name: check.normalizedFileName,
                doc_mime_type: "application/pdf",
                doc_file_bytes: 1_420_800,
                doc_storage_object_key: check.storageObjectKey,
                doc_sha256_preview: check.sha256Digest,
                doc_notary_commission_no: check.normalizedCommissionNo,
                doc_edst_stamp_ref: check.normalizedEdstRef,
                doc_ren_video_ref: check.normalizedRenVideoRef,
                doc_enf_provider: check.normalizedProvider,
                doc_submitted_at_utc: nowUtc,
                doc_verified_by_name: `${activeMember.emp_legal_full_name} (ENF Archive)`,
                doc_verified_at_utc: nowUtc,
              }
            : doc
        ),
      }));

      appendHrAuditEvent({
        action: "VAULT_ENF_ARCHIVE_RECORDED",
        targetId: targetDoc.doc_id,
        ouId: targetDoc.doc_ou_id,
        outcome: "ALLOWED",
        summary: check.message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: check.message,
      };
    },
    [activeMember, appendHrAuditEvent, selfService.documents, snapshot.orgUnits]
  );

  const generateDoleInspectionPacket =
    React.useCallback((): GenerateDolePacketResult => {
      if (!activeMember.capabilities.has("vault.dole_packet.export")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks vault.dole_packet.export capability.`,
        };
      }

      const nowUtc = new Date().toISOString();
      const pktId = nextSequentialId(
        "pkt-dole",
        hrOps.dolePackets.map((p) => p.pkt_id)
      );

      const packet = buildDoleInspectionPacket({
        pktId,
        actor: activeMember,
        orgName: snapshot.organization.org_name,
        orgUnits: snapshot.orgUnits,
        employees: snapshot.employees,
        documents: selfService.documents,
        dtrSummaryRows: operations.dtrSummaryRows,
        dtrExceptions: operations.dtrExceptions,
        generatedAtUtc: nowUtc,
      });

      setHrOps((prev) => ({
        ...prev,
        dolePackets: [packet, ...prev.dolePackets],
      }));

      const message = `Generated DOLE DO 238-23 Inspection Packet ${pktId} scoped to ${packet.scope_label} (${packet.employee_count} active staff, ${packet.dtr_row_count} DTR rows, manifest ${packet.manifest_sha256_digest}).`;
      appendHrAuditEvent({
        action: "DOLE_DO238_PACKET_GENERATED",
        targetId: pktId,
        ouId: activeMember.isGlobalScope ? null : activeMember.primaryOuId,
        outcome: "ALLOWED",
        summary: message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        packet,
        message,
      };
    }, [
      activeMember,
      appendHrAuditEvent,
      hrOps.dolePackets,
      operations.dtrExceptions,
      operations.dtrSummaryRows,
      selfService.documents,
      snapshot.employees,
      snapshot.orgUnits,
      snapshot.organization.org_name,
    ]);

  const invitePreBoardingHire = React.useCallback(
    (input: PreBoardingInviteInput): WorkspaceActionResult => {
      const check = validatePreBoardingInvite({
        actor: activeMember,
        input,
        orgUnits: snapshot.orgUnits,
        employees: snapshot.employees,
        existingPreBoardingHires: hrOps.preBoardingHires,
      });

      const nowUtc = new Date().toISOString();
      if (!check.ok) {
        appendHrAuditEvent({
          action: "ONBOARDING_INVITE_BLOCKED",
          targetId: input.emp_ou_id || "invite",
          ouId: isOuWithinActorScope(
            activeMember,
            input.emp_ou_id,
            snapshot.orgUnits
          )
            ? input.emp_ou_id
            : null,
          outcome: "BLOCKED",
          summary: `${check.code}: ${check.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nextPreEmpId = nextSequentialId(
        "emp-pre",
        hrOps.preBoardingHires.map((h) => h.pre_emp_id)
      );
      const nextOnbId = nextSequentialId(
        "onb",
        teamFloor.onboardingReadiness.map((r) => r.onb_id)
      );
      const template =
        hrOps.checklistTemplates.find(
          (t) => t.chk_id === input.emp_checklist_tpl_id
        ) ?? hrOps.checklistTemplates[0];
      const checklistTotal = Math.max(4, template?.slots.length ?? 4);

      const createdHire: WorkspacePreBoardingHire = {
        pre_emp_id: nextPreEmpId,
        pre_org_id: snapshot.organization.org_id,
        emp_legal_full_name: check.cleanedName,
        emp_job_title: check.cleanedJobTitle,
        emp_personal_email: check.cleanedPersonalEmail,
        emp_corporate_email: null,
        emp_recovery_exit_email: null,
        emp_ou_id: input.emp_ou_id,
        emp_reports_to_emp_id: input.emp_reports_to_emp_id,
        emp_checklist_tpl_id: template?.chk_id ?? "chk-ph-standard",
        emp_target_start_date: input.emp_target_start_date.trim(),
        emp_lifecycle_status: "PRE_BOARDING",
        pre_day1_packet_status: "PENDING_SIGNATURE",
        pre_checklist_completed: 1,
        pre_checklist_total: checklistTotal,
        pre_it_ticket_id: null,
        pre_promoted_emp_id: null,
        pre_promoted_at_utc: null,
        pre_sessions_revoked_count: 0,
        pre_created_at_utc: nowUtc,
      };

      const createdReadiness: WorkspaceOnboardingReadiness = {
        onb_id: nextOnbId,
        onb_org_id: snapshot.organization.org_id,
        onb_emp_id: nextPreEmpId,
        onb_legal_full_name: check.cleanedName,
        onb_role_label: check.cleanedJobTitle,
        onb_ou_id: input.emp_ou_id,
        onb_reports_to_emp_id: input.emp_reports_to_emp_id,
        onb_cohort_kind: "INCOMING_PREBOARDING",
        onb_target_start_date: input.emp_target_start_date.trim(),
        onb_readiness_percent: Math.round((1 / checklistTotal) * 100),
        onb_completed_non_medical_items: 1,
        onb_total_non_medical_items: checklistTotal,
        onb_pending_non_medical_count: checklistTotal - 1,
        onb_it_seat_readiness: "PENDING_HR_HANDOFF",
        onb_it_ticket_ref: null,
        onb_non_medical_summary: `Pre-boarding invite issued (${template?.chk_code ?? "PH_STANDARD_201"}); awaiting Day-1 RA 8792 packet and HR IT handoff.`,
      };

      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: [createdHire, ...prev.preBoardingHires],
      }));
      setTeamFloor((prev) => ({
        ...prev,
        onboardingReadiness: [createdReadiness, ...prev.onboardingReadiness],
      }));
      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: [
          createPreBoardingCandidateFromHire({ hire: createdHire, template }),
          ...prev.candidates,
        ],
      }));

      appendHrAuditEvent({
        action: "ONBOARDING_PREBOARDING_INVITED",
        targetId: nextPreEmpId,
        ouId: input.emp_ou_id,
        outcome: "ALLOWED",
        summary: `Invited ${check.cleanedName} (${check.cleanedPersonalEmail}) into ${check.targetOuName} as PRE_BOARDING.`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: `Invited ${check.cleanedName} as PRE_BOARDING in ${check.targetOuName}. Synced to Team Floor non-SPI readiness.`,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.checklistTemplates,
      hrOps.preBoardingHires,
      snapshot.employees,
      snapshot.orgUnits,
      snapshot.organization.org_id,
      teamFloor.onboardingReadiness,
    ]
  );

  const requestItProvisioningForHire = React.useCallback(
    (input: RequestItProvisioningInput): RequestItProvisioningResult => {
      const targetHire = hrOps.preBoardingHires.find(
        (h) => h.pre_emp_id === input.preEmpId
      );
      if (!targetHire) {
        return {
          ok: false,
          code: "404_PREBOARDING_HIRE_NOT_FOUND",
          message: "Pre-boarding candidate record could not be found.",
        };
      }

      const check = validateItProvisioningDispatch({
        actor: activeMember,
        hire: targetHire,
        proposedEmail: input.proposedEmail,
        optionalWebhookUrl: input.optionalWebhookUrl,
        orgUnits: snapshot.orgUnits,
        employees: snapshot.employees,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const nextItpId = nextSequentialId(
        "itp",
        hrOps.itProvisioningTickets.map((t) => t.itp_id)
      );
      const nextObxId = nextSequentialId(
        "obx-it",
        hrOps.onboardingOutboxJobs.map((j) => j.obx_id)
      );
      const ticketNumber = 420 + hrOps.itProvisioningTickets.length;
      const ticketRef = `IT-CW-${ticketNumber}`;

      const createdTicket: WorkspaceItProvisioningTicket = {
        itp_id: nextItpId,
        itp_org_id: snapshot.organization.org_id,
        itp_pre_emp_id: targetHire.pre_emp_id,
        itp_ticket_ref: ticketRef,
        itp_status: "REQUESTED",
        itp_proposed_email: check.proposedEmail,
        itp_requested_by_mem_id: activeMember.mem_id,
        itp_requested_at_utc: nowUtc,
        itp_fulfilled_at_utc: null,
        itp_webhook_host: check.webhookHostname,
        itp_payload_dto: check.dto,
      };

      const createdOutbox: WorkspaceOnboardingOutboxJob = {
        obx_id: nextObxId,
        obx_org_id: snapshot.organization.org_id,
        obx_ticket_id: nextItpId,
        obx_channel: check.webhookHostname ? "EMAIL_AND_WEBHOOK" : "EMAIL_ONLY",
        obx_endpoint_host:
          check.webhookHostname ?? `mail-relay.${snapshot.domainRecord.dmn_hostname}`,
        obx_event_type: "IT_PROVISIONING_REQUESTED",
        obx_status: "DELIVERED",
        obx_payload_json: JSON.stringify(check.dto, null, 2),
        obx_created_at: nowUtc,
      };

      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: prev.preBoardingHires.map((h) =>
          h.pre_emp_id === targetHire.pre_emp_id
            ? {
                ...h,
                pre_it_ticket_id: nextItpId,
                pre_day1_packet_status: "SIGNED_RA8792",
              }
            : h
        ),
        itProvisioningTickets: [createdTicket, ...prev.itProvisioningTickets],
        onboardingOutboxJobs: [createdOutbox, ...prev.onboardingOutboxJobs],
      }));

      setTeamFloor((prev) => ({
        ...prev,
        onboardingReadiness: prev.onboardingReadiness.map((row) =>
          row.onb_emp_id === targetHire.pre_emp_id
            ? {
                ...row,
                onb_it_seat_readiness: "PROVISIONING_REQUESTED",
                onb_it_ticket_ref: ticketRef,
              }
            : row
        ),
      }));

      const message = `Approved ${targetHire.emp_legal_full_name} for Day 1 and created IT ticket ${ticketRef} (${nextItpId} / ${nextObxId}). Strictly 6 operational fields dispatched — zero government IDs or PEME SPI exposed.`;
      appendHrAuditEvent({
        action: "IT_PROVISIONING_REQUESTED",
        targetId: targetHire.pre_emp_id,
        ouId: targetHire.emp_ou_id,
        outcome: "ALLOWED",
        summary: message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        ticket: createdTicket,
        message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.itProvisioningTickets,
      hrOps.onboardingOutboxJobs,
      hrOps.preBoardingHires,
      snapshot.domainRecord.dmn_hostname,
      snapshot.employees,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const promotePreBoardingHireToActive = React.useCallback(
    (input: PromotePreBoardingHireInput): PromotePreBoardingHireResult => {
      const targetHire = hrOps.preBoardingHires.find(
        (h) => h.pre_emp_id === input.preEmpId
      );
      if (!targetHire) {
        return {
          ok: false,
          code: "404_PREBOARDING_HIRE_NOT_FOUND",
          message: "Pre-boarding candidate record could not be found.",
        };
      }

      const activeEmployeeCount = snapshot.employees.filter(
        (emp) => emp.emp_lifecycle_status === "ACTIVE"
      ).length;

      const check = validateIdentityPromotion({
        actor: activeMember,
        hire: targetHire,
        corporateEmail: input.corporateEmail,
        emailPolicy: snapshot.emailPolicy,
        domainRecord: snapshot.domainRecord,
        activeEmployeeCount,
        seatCap: snapshot.entitlements.ent_seat_cap,
        existingEmployees: snapshot.employees,
        orgUnits: snapshot.orgUnits,
      });

      if (!check.ok) {
        return {
          ok: false,
          code: check.code,
          message: check.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const newEmpId = nextSequentialId(
        "emp",
        snapshot.employees.map((e) => e.emp_id)
      );
      const newMemId = nextSequentialId(
        "mem",
        snapshot.memberships.map((m) => m.mem_id)
      );
      const existingCodes = new Set(
        snapshot.employees.map((e) => e.emp_code.toLowerCase())
      );
      let codeNum = snapshot.employees.length + 1;
      while (existingCodes.has(`cw-${String(codeNum).padStart(3, "0")}`)) {
        codeNum += 1;
      }
      const newEmpCode = `CW-${String(codeNum).padStart(3, "0")}`;
      const revokedPreBoardingSessions = 2;

      const promotedEmployee: WorkspaceEmployee = {
        emp_id: newEmpId,
        emp_org_id: snapshot.organization.org_id,
        emp_code: newEmpCode,
        emp_legal_full_name: targetHire.emp_legal_full_name,
        emp_job_title: targetHire.emp_job_title,
        emp_email: check.normalizedCorporateEmail,
        emp_recovery_exit_email: targetHire.emp_personal_email,
        emp_ou_id: targetHire.emp_ou_id,
        emp_reports_to_emp_id: targetHire.emp_reports_to_emp_id,
        emp_employment_type: "PROBATIONARY",
        emp_lifecycle_status: "ACTIVE",
        emp_separated_at: null,
        is_attendance_tracked: true,
      };

      const promotedMembership: WorkspaceMembership = {
        mem_id: newMemId,
        mem_org_id: snapshot.organization.org_id,
        mem_emp_id: newEmpId,
        mem_primary_grp_code: "EMPLOYEE",
        mem_status: "ACTIVE",
        mem_aal2_verified: false,
        mem_is_dpo: false,
      };

      const template =
        hrOps.checklistTemplates.find(
          (t) => t.chk_id === targetHire.emp_checklist_tpl_id
        ) ?? hrOps.checklistTemplates[0];
      const existingPreDocs = selfService.documents.filter(
        (d) => d.doc_emp_id === targetHire.pre_emp_id
      );
      const existingPreTplCodes = new Set(
        existingPreDocs.map((d) => d.doc_tpl_code)
      );
      const rollingDocIds = selfService.documents.map((d) => d.doc_id);
      const starterDocs: WorkspaceSelfDocument[] = (template?.slots ?? [])
        .slice(0, 3)
        .filter((slot) => !existingPreTplCodes.has(slot.tpl_code))
        .map((slot, index) => {
          const nextDocId = nextSequentialId("doc-onb", rollingDocIds);
          rollingDocIds.push(nextDocId);
          const isContract = index === 0;
          const fileName = isContract
            ? `${newEmpCode}-day1-agreement-signed.pdf`
            : `${newEmpCode}-${slot.tpl_code.toLowerCase()}.pdf`;
          return {
            doc_id: nextDocId,
            doc_org_id: snapshot.organization.org_id,
            doc_emp_id: newEmpId,
            doc_ou_id: targetHire.emp_ou_id,
            doc_tpl_code: slot.tpl_code,
            doc_tpl_version: slot.tpl_version,
            doc_title: slot.title,
            doc_type: slot.doc_type,
            doc_is_health_spi: slot.is_health_spi,
            doc_av_scan_status: "CLEAN",
            doc_storage_object_key: `r2://${snapshot.organization.org_id}/201/${newEmpId}/${nextDocId}/${fileName}`,
            doc_checklist_tpl_id: template?.chk_id ?? "chk-ph-standard",
            doc_status: isContract ? "VERIFIED" : "SUBMITTED",
            doc_retention_class: slot.retention_class,
            doc_retention_until: computeStatutoryRetentionUntil(
              slot.retention_class,
              WORKSPACE_REFERENCE_DATE_ISO
            ),
            doc_waiver_days_remaining: null,
            doc_waiver_window_days: null,
            doc_waiver_due_at: null,
            doc_rejection_reason: null,
            doc_legal_hold: false,
            doc_legal_hold_reason: null,
            doc_legal_hold_set_by_mem_id: null,
            doc_legal_hold_set_at_utc: null,
            doc_disposed_at_utc: null,
            doc_disposal_cert_id: null,
            doc_notary_commission_no: null,
            doc_edst_stamp_ref: null,
            doc_ren_video_ref: null,
            doc_enf_provider: null,
            doc_file_name: fileName,
            doc_mime_type: "application/pdf",
            doc_file_bytes: isContract ? 920_400 : 615_200,
            doc_submitted_at_utc: nowUtc,
            doc_verified_by_name: isContract
              ? "RA 8792 Pre-Boarding Seal"
              : null,
            doc_verified_at_utc: isContract ? nowUtc : null,
            doc_sha256_preview: "sha256:onb02026…a1f4",
            tpl_requires_esign: slot.requires_esign,
            tpl_requires_notarization: slot.requires_notarization,
            esg_id: null,
            esg_tier: slot.esg_tier,
            esg_body_clauses: [],
            esg_certificate: null,
            esg_enf_accredited_providers: [],
          };
        });

      setSnapshot((prev) => ({
        ...prev,
        employees: [...prev.employees, promotedEmployee],
        memberships: [...prev.memberships, promotedMembership],
        sessionRevocationCount:
          prev.sessionRevocationCount + revokedPreBoardingSessions,
      }));

      setSelfService((prev) => ({
        ...prev,
        documents: [
          ...starterDocs,
          ...prev.documents.map((doc) =>
            doc.doc_emp_id === targetHire.pre_emp_id
              ? { ...doc, doc_emp_id: newEmpId }
              : doc
          ),
        ],
      }));

      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: prev.candidates.map((candidate) =>
          candidate.pre_emp_id === targetHire.pre_emp_id
            ? {
                ...candidate,
                pre_status: "PROMOTED_ACTIVE",
              }
            : candidate
        ),
      }));

      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: prev.preBoardingHires.map((h) =>
          h.pre_emp_id === targetHire.pre_emp_id
            ? {
                ...h,
                emp_corporate_email: check.normalizedCorporateEmail,
                emp_recovery_exit_email: targetHire.emp_personal_email,
                emp_lifecycle_status: "ACTIVE",
                pre_promoted_emp_id: newEmpId,
                pre_promoted_at_utc: nowUtc,
                pre_sessions_revoked_count: revokedPreBoardingSessions,
              }
            : h
        ),
        itProvisioningTickets: prev.itProvisioningTickets.map((ticket) =>
          ticket.itp_pre_emp_id === targetHire.pre_emp_id
            ? {
                ...ticket,
                itp_status: "FULFILLED",
                itp_fulfilled_at_utc: nowUtc,
              }
            : ticket
        ),
      }));

      setTeamFloor((prev) => ({
        ...prev,
        onboardingReadiness: prev.onboardingReadiness.map((row) =>
          row.onb_emp_id === targetHire.pre_emp_id
            ? {
                ...row,
                onb_emp_id: newEmpId,
                onb_cohort_kind: "PROBATIONARY_ACTIVE",
                onb_readiness_percent: 100,
                onb_completed_non_medical_items:
                  row.onb_total_non_medical_items,
                onb_pending_non_medical_count: 0,
                onb_it_seat_readiness: "READY",
                onb_non_medical_summary:
                  "Promoted to ACTIVE probationary staff — corporate identity active and IT seat fulfilled.",
              }
            : row
        ),
      }));

      const mfaSuffix = check.requiresAal2MfaEnrollmentNotice
        ? " Flexible SME Mode: mandatory AAL2 MFA enrollment required on first active sign-in."
        : "";
      const message = `Promoted ${targetHire.emp_legal_full_name} (${newEmpCode}) to ACTIVE: login switched to ${check.normalizedCorporateEmail}, personal email archived to emp_recovery_exit_email (${targetHire.emp_personal_email}), IT ticket marked FULFILLED, and 100% pre-boarding sessions revoked (${revokedPreBoardingSessions} sessions). Synced live to /roster and /vault.${mfaSuffix}`;

      appendHrAuditEvent({
        action: "PREBOARDING_PROMOTED_TO_ACTIVE",
        targetId: newEmpId,
        ouId: targetHire.emp_ou_id,
        outcome: "ALLOWED",
        summary: message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        promotedEmpId: newEmpId,
        sessionsRevokedCount: revokedPreBoardingSessions,
        requiresAal2MfaEnrollmentNotice: check.requiresAal2MfaEnrollmentNotice,
        message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      hrOps.checklistTemplates,
      hrOps.preBoardingHires,
      selfService.documents,
      snapshot.domainRecord,
      snapshot.emailPolicy,
      snapshot.employees,
      snapshot.entitlements.ent_seat_cap,
      snapshot.memberships,
      snapshot.orgUnits,
      snapshot.organization.org_id,
    ]
  );

  const authorizeOuShortenedMeal = React.useCallback(
    (input: AuthorizeOuShortenedMealInput): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("attendance.shortened_meal.authorize")) {
        return {
          ok: false,
          code: "403_CAPABILITY_REQUIRED",
          message: `403 Forbidden: Security group ${activeMember.grp_code} lacks attendance.shortened_meal.authorize capability.`,
        };
      }

      const targetEmp = snapshot.employees.find(
        (emp) =>
          emp.emp_id === input.empId && emp.emp_lifecycle_status === "ACTIVE"
      );
      if (!targetEmp) {
        return {
          ok: false,
          code: "404_EMPLOYEE_NOT_FOUND",
          message: "Active employee record could not be found.",
        };
      }

      if (!isOuWithinActorScope(activeMember, targetEmp.emp_ou_id, snapshot.orgUnits)) {
        return {
          ok: false,
          code: "403_OUT_OF_OU_SCOPE",
          message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Cannot authorize Sec. 7 shortened meal exception for ${targetEmp.emp_legal_full_name} outside your assigned OU scope (${activeMember.primaryOuPath}).`,
        };
      }

      const existing = teamFloor.teamShiftSchedules.find(
        (sch) => sch.sch_emp_id === targetEmp.emp_id
      );
      const shiftStart = existing?.shf_start_local ?? snapshot.shiftPolicy.shf_start_local;
      const shiftEnd = existing?.shf_end_local ?? snapshot.shiftPolicy.shf_end_local;
      const evaluation = evaluateTeamShiftSchedule({
        actor: activeMember,
        targetEmpId: targetEmp.emp_id,
        employees: snapshot.employees,
        orgUnits: snapshot.orgUnits,
        shiftStartLocal: shiftStart,
        shiftEndLocal: shiftEnd,
        ianaTimezone: snapshot.organization.org_default_timezone,
        break1StartOffsetMins: existing?.brk1_start_offset_mins ?? 120,
        break1DurationMins: existing?.brk1_duration_mins ?? 15,
        mealStartOffsetMins: input.mealStartOffsetMins,
        mealDurationMins: input.mealDurationMins,
        mealRequestedIsPaid: false,
        sec7ExceptionReason: input.sec7ExceptionReason,
        break2StartOffsetMins: existing?.brk2_start_offset_mins ?? 390,
        break2DurationMins: existing?.brk2_duration_mins ?? 15,
      });

      if (!evaluation.ok) {
        return {
          ok: false,
          code: evaluation.code,
          message: evaluation.message,
        };
      }

      const nowUtc = new Date().toISOString();
      const nextSchedule: WorkspaceTeamShiftSchedule = {
        sch_id:
          existing?.sch_id ??
          nextSequentialId(
            "sch",
            teamFloor.teamShiftSchedules.map((sch) => sch.sch_id)
          ),
        sch_org_id: snapshot.organization.org_id,
        sch_emp_id: targetEmp.emp_id,
        sch_shift_date: existing?.sch_shift_date ?? WORKSPACE_REFERENCE_DATE_ISO,
        shf_name: existing?.shf_name ?? snapshot.shiftPolicy.shf_name,
        shf_start_local: shiftStart,
        shf_end_local: shiftEnd,
        shf_iana_timezone: snapshot.organization.org_default_timezone,
        brk1_start_offset_mins: existing?.brk1_start_offset_mins ?? 120,
        brk1_duration_mins: existing?.brk1_duration_mins ?? 15,
        brk1_is_paid: true,
        meal_start_offset_mins: input.mealStartOffsetMins,
        meal_duration_mins: input.mealDurationMins,
        meal_is_paid: evaluation.mealValidation.isPaid === true,
        sec7_exception_reason:
          evaluation.mealValidation.resolvedBreakType === "MEAL_SHORTENED_PAID"
            ? input.sec7ExceptionReason
            : "NONE",
        brk2_start_offset_mins: existing?.brk2_start_offset_mins ?? 390,
        brk2_duration_mins: existing?.brk2_duration_mins ?? 15,
        brk2_is_paid: true,
        sch_updated_by_mem_id: activeMember.mem_id,
        sch_updated_at_utc: nowUtc,
      };

      setTeamFloor((prev) => ({
        ...prev,
        teamShiftSchedules: existing
          ? prev.teamShiftSchedules.map((sch) =>
              sch.sch_emp_id === targetEmp.emp_id ? nextSchedule : sch
            )
          : [...prev.teamShiftSchedules, nextSchedule],
      }));

      const message = `Authorized OU-scoped Sec. 7 shortened meal (${input.mealDurationMins}m, paid = true, ${input.sec7ExceptionReason}) for ${targetEmp.emp_legal_full_name}. Synced to Team Floor & My Workspace.`;
      appendHrAuditEvent({
        action: "OPS_OU_SEC7_MEAL_AUTHORIZED",
        targetId: targetEmp.emp_id,
        ouId: targetEmp.emp_ou_id,
        outcome: "ALLOWED",
        summary: message,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message,
      };
    },
    [
      activeMember,
      appendHrAuditEvent,
      snapshot.employees,
      snapshot.orgUnits,
      snapshot.organization.org_default_timezone,
      snapshot.organization.org_id,
      snapshot.shiftPolicy.shf_end_local,
      snapshot.shiftPolicy.shf_name,
      snapshot.shiftPolicy.shf_start_local,
      teamFloor.teamShiftSchedules,
    ]
  );

  const attemptOwnerOnlyOrganizationDeletion =
    React.useCallback((): WorkspaceActionResult => {
      if (!activeMember.capabilities.has("governance.owners.manage")) {
        return {
          ok: false,
          code: "403_OWNER_ONLY_CONTROL",
          message:
            "403 Forbidden (403_OWNER_ONLY_CONTROL): Organization deletion and tenant termination are restricted strictly to an active ORG_OWNER with AAL2 MFA.",
        };
      }

      return {
        ok: false,
        code: "409_TENANT_DELETION_PROTECTED",
        message:
          "409 Protected: Organization deletion requires statutory 201 retention closure and zero active Legal Holds before tenant decommissioning.",
      };
    }, [activeMember.capabilities]);

  const selectPreBoardingCandidate = React.useCallback((hireId: string) => {
    setPreBoardingPortal((prev) => ({
      ...prev,
      selectedHireId: hireId,
    }));
  }, []);

  const updatePreBoardingProfile = React.useCallback(
    (
      hireId: string,
      profileInput: PreBoardingCandidateProfile
    ): PreBoardingProfileUpdateResult => {
      const targetHire = hrOps.preBoardingHires.find(
        (h) => h.pre_emp_id === hireId
      );
      const candidate = preBoardingPortal.candidates.find(
        (c) => c.pre_emp_id === hireId
      );
      if (!targetHire || !candidate) {
        return {
          ok: false,
          code: "404_PREBOARDING_CANDIDATE_NOT_FOUND",
          message: "Pre-boarding candidate session could not be found.",
        };
      }

      const effectiveStatus =
        targetHire.emp_lifecycle_status === "ACTIVE" ||
        candidate.pre_status === "PROMOTED_ACTIVE"
          ? "PROMOTED_ACTIVE"
          : "ACTIVE_PREBOARDING";

      const validation = validateCandidateProfileUpdate(
        profileInput,
        effectiveStatus
      );
      const nowUtc = new Date().toISOString();

      if (!validation.ok) {
        if (validation.code === "401_PREBOARDING_SESSION_REVOKED") {
          appendHrAuditEvent({
            action: "PREBOARDING_SESSION_REVOKED_BLOCK",
            targetId: hireId,
            ouId: targetHire.emp_ou_id,
            outcome: "BLOCKED",
            entityTable: "preboarding_hires",
            actorMemIdOverride: hireId,
            actorNameOverride: targetHire.emp_legal_full_name,
            summary: validation.message,
            createdAtUtc: nowUtc,
          });
        }
        return {
          ok: false,
          code: validation.code,
          fieldErrors: validation.fieldErrors,
          message: validation.message,
        };
      }

      const nextProfile = validation.normalizedProfile;
      const nextHireForInterpolation = {
        ...targetHire,
        emp_legal_full_name: nextProfile.legalFullName,
      };

      // Re-interpolate unsigned Day-1 envelopes live; keep signed envelopes
      // permanently frozen (`esg_pdf_sha256_hash` + frozen rendered snapshot).
      const updatedEnvelopes = candidate.envelopes.map((env) => {
        if (env.esg_certificate !== null) {
          return env;
        }
        return {
          ...env,
          renderedBody: interpolateDay1Template({
            templateBody: env.templateBody,
            profile: nextProfile,
            hire: nextHireForInterpolation,
            orgName: snapshot.organization.org_name,
            lockedCriteria: env.lockedCriteriaSnapshot,
            lockedCriteriaSha256: env.ppl_locked_criteria_sha256,
          }),
        };
      });

      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: prev.candidates.map((item) =>
          item.pre_emp_id === hireId
            ? {
                ...item,
                profile: nextProfile,
                profileUpdatedAtUtc: nowUtc,
                envelopes: updatedEnvelopes,
              }
            : item
        ),
      }));

      if (nextProfile.legalFullName !== targetHire.emp_legal_full_name) {
        setHrOps((prev) => ({
          ...prev,
          preBoardingHires: prev.preBoardingHires.map((h) =>
            h.pre_emp_id === hireId
              ? { ...h, emp_legal_full_name: nextProfile.legalFullName }
              : h
          ),
        }));
        setTeamFloor((prev) => ({
          ...prev,
          onboardingReadiness: prev.onboardingReadiness.map((row) =>
            row.onb_emp_id === hireId
              ? { ...row, onb_legal_full_name: nextProfile.legalFullName }
              : row
          ),
        }));
      }

      appendHrAuditEvent({
        action: "PREBOARDING_PROFILE_UPDATED",
        targetId: hireId,
        ouId: targetHire.emp_ou_id,
        outcome: "ALLOWED",
        entityTable: "preboarding_hires",
        actorMemIdOverride: hireId,
        actorNameOverride: nextProfile.legalFullName,
        summary: `Updated Single-Entry pre-boarding profile for ${nextProfile.legalFullName} and re-interpolated unsigned Day-1 templates (signed envelopes kept frozen).`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: validation.message,
      };
    },
    [
      appendHrAuditEvent,
      hrOps.preBoardingHires,
      preBoardingPortal.candidates,
      snapshot.organization.org_name,
    ]
  );

  const submitPreBoardingDocument = React.useCallback(
    (
      hireId: string,
      slotId: string,
      uploadMeta: SubmitPreBoardingDocumentInput
    ): WorkspaceActionResult => {
      const targetHire = hrOps.preBoardingHires.find(
        (h) => h.pre_emp_id === hireId
      );
      const candidate = preBoardingPortal.candidates.find(
        (c) => c.pre_emp_id === hireId
      );
      if (!targetHire || !candidate) {
        return {
          ok: false,
          code: "404_PREBOARDING_CANDIDATE_NOT_FOUND",
          message: "Pre-boarding candidate session could not be found.",
        };
      }

      const targetSlot = candidate.checklistSlots.find(
        (s) => s.slot_id === slotId
      );
      if (!targetSlot) {
        return {
          ok: false,
          code: "404_CHECKLIST_SLOT_NOT_FOUND",
          message: "Selected 201 checklist slot could not be found.",
        };
      }

      const effectiveStatus =
        targetHire.emp_lifecycle_status === "ACTIVE" ||
        candidate.pre_status === "PROMOTED_ACTIVE"
          ? "PROMOTED_ACTIVE"
          : "ACTIVE_PREBOARDING";

      const validation = validatePreBoardingUpload({
        fileName: uploadMeta.fileName,
        mimeType: uploadMeta.mimeType,
        magicHeaderSignature: uploadMeta.magicHeaderSignature,
        sizeBytes: uploadMeta.sizeBytes,
        maxFileBytes: snapshot.entitlements.ent_max_file_bytes,
        documentSlot: targetSlot,
        preStatus: effectiveStatus,
      });

      const nowUtc = new Date().toISOString();
      if (!validation.ok) {
        appendHrAuditEvent({
          action: "PREBOARDING_UPLOAD_BLOCKED",
          targetId: targetSlot.doc_id,
          ouId: targetHire.emp_ou_id,
          outcome: "BLOCKED",
          entityTable: "employee_documents",
          actorMemIdOverride: hireId,
          actorNameOverride: targetHire.emp_legal_full_name,
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      const updatedSlots = candidate.checklistSlots.map((slot) =>
        slot.slot_id === slotId
          ? {
              ...slot,
              status: "SUBMITTED" as const,
              av_scan_status: "CLEAN" as const,
              file_name: validation.normalizedFileName,
              mime_type: validation.normalizedMimeType,
              file_bytes: validation.sizeBytes,
              sha256_preview: validation.sha256Preview,
              submitted_at_utc: nowUtc,
              rejection_reason: null,
              waiver_days_remaining: null,
              waiver_window_days: null,
              waiver_due_at: null,
            }
          : slot
      );

      const readiness = computeCandidateReadinessSummary({
        checklistSlots: updatedSlots,
        envelopes: candidate.envelopes,
        profile: candidate.profile,
      });

      // Stamp exact candidate `doc_ou_id` (`ou-northstar`, `ou-ops`, `ou-finance`)
      // and preserve `doc_is_health_spi` strictly for `HEALTH_PEME` isolation on `/vault`.
      const upsertedVaultDoc: WorkspaceSelfDocument = {
        doc_id: targetSlot.doc_id,
        doc_org_id: snapshot.organization.org_id,
        doc_emp_id: hireId,
        doc_ou_id: targetHire.emp_ou_id,
        doc_tpl_code: targetSlot.tpl_code,
        doc_tpl_version: targetSlot.tpl_version,
        doc_title: targetSlot.title,
        doc_type: targetSlot.doc_type,
        doc_is_health_spi:
          targetSlot.doc_is_health_spi || targetSlot.doc_type === "HEALTH_PEME",
        doc_av_scan_status: "CLEAN",
        doc_storage_object_key: `r2://${snapshot.organization.org_id}/201/${hireId}/${targetSlot.doc_id}/${validation.normalizedFileName}`,
        doc_checklist_tpl_id: targetHire.emp_checklist_tpl_id,
        doc_status: "SUBMITTED",
        doc_retention_class: targetSlot.doc_retention_class,
        doc_retention_until: computeStatutoryRetentionUntil(
          targetSlot.doc_retention_class,
          WORKSPACE_REFERENCE_DATE_ISO
        ),
        doc_waiver_days_remaining: null,
        doc_waiver_window_days: null,
        doc_waiver_due_at: null,
        doc_rejection_reason: null,
        doc_legal_hold: false,
        doc_legal_hold_reason: null,
        doc_legal_hold_set_by_mem_id: null,
        doc_legal_hold_set_at_utc: null,
        doc_disposed_at_utc: null,
        doc_disposal_cert_id: null,
        doc_notary_commission_no: null,
        doc_edst_stamp_ref: null,
        doc_ren_video_ref: null,
        doc_enf_provider: null,
        doc_file_name: validation.normalizedFileName,
        doc_mime_type: validation.normalizedMimeType,
        doc_file_bytes: validation.sizeBytes,
        doc_submitted_at_utc: nowUtc,
        doc_verified_by_name: null,
        doc_verified_at_utc: null,
        doc_sha256_preview: validation.sha256Preview,
        tpl_requires_esign: false,
        tpl_requires_notarization: false,
        esg_id: null,
        esg_tier: null,
        esg_body_clauses: [],
        esg_certificate: null,
        esg_enf_accredited_providers: [],
      };

      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: prev.candidates.map((item) =>
          item.pre_emp_id === hireId
            ? { ...item, checklistSlots: updatedSlots }
            : item
        ),
      }));

      setSelfService((prev) => {
        const exists = prev.documents.some(
          (doc) => doc.doc_id === upsertedVaultDoc.doc_id
        );
        return {
          ...prev,
          documents: exists
            ? prev.documents.map((doc) =>
                doc.doc_id === upsertedVaultDoc.doc_id ? upsertedVaultDoc : doc
              )
            : [upsertedVaultDoc, ...prev.documents],
        };
      });

      setHrOps((prev) => ({
        ...prev,
        preBoardingHires: prev.preBoardingHires.map((h) =>
          h.pre_emp_id === hireId
            ? {
                ...h,
                pre_checklist_completed: readiness.completedChecklistSlots,
                pre_checklist_total: readiness.totalChecklistSlots,
              }
            : h
        ),
      }));

      // Sync ONLY non-SPI counts to `/team` (never expose HEALTH_PEME to line managers)
      setTeamFloor((prev) => ({
        ...prev,
        onboardingReadiness: prev.onboardingReadiness.map((row) =>
          row.onb_emp_id === hireId
            ? {
                ...row,
                onb_readiness_percent: readiness.nonMedicalReadinessPercent,
                onb_completed_non_medical_items:
                  readiness.completedNonMedicalSlots,
                onb_total_non_medical_items: readiness.totalNonMedicalSlots,
                onb_pending_non_medical_count: readiness.pendingNonMedicalSlots,
                onb_non_medical_summary:
                  readiness.pendingNonMedicalSlots === 0
                    ? "All non-medical onboarding items submitted (PEME isolated strictly to HR AAL2 vault)."
                    : `${readiness.completedNonMedicalSlots} of ${readiness.totalNonMedicalSlots} non-medical items complete (${readiness.pendingNonMedicalSlots} remaining; PEME isolated from managers).`,
              }
            : row
        ),
      }));

      const spiSuffix = upsertedVaultDoc.doc_is_health_spi
        ? " Isolated in HR AAL2 HEALTH_PEME vault (permanently excluded from /team)."
        : " Synced live to HR /vault, /onboarding, and /team non-SPI readiness.";

      appendHrAuditEvent({
        action: "PREBOARDING_DOCUMENT_SUBMITTED",
        targetId: upsertedVaultDoc.doc_id,
        ouId: targetHire.emp_ou_id,
        outcome: "ALLOWED",
        entityTable: "employee_documents",
        actorMemIdOverride: hireId,
        actorNameOverride: targetHire.emp_legal_full_name,
        summary: `${validation.message} (${validation.sha256Preview}).${spiSuffix}`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        message: `${validation.message}${spiSuffix}`,
      };
    },
    [
      appendHrAuditEvent,
      hrOps.preBoardingHires,
      preBoardingPortal.candidates,
      snapshot.entitlements.ent_max_file_bytes,
      snapshot.organization.org_id,
    ]
  );

  const signPreBoardingEnvelope = React.useCallback(
    (
      hireId: string,
      envelopeId: string,
      payload: SignPreBoardingEnvelopeInput
    ): SignPreBoardingEnvelopeResult => {
      const targetHire = hrOps.preBoardingHires.find(
        (h) => h.pre_emp_id === hireId
      );
      const candidate = preBoardingPortal.candidates.find(
        (c) => c.pre_emp_id === hireId
      );
      if (!targetHire || !candidate) {
        return {
          ok: false,
          code: "404_PREBOARDING_CANDIDATE_NOT_FOUND",
          message: "Pre-boarding candidate session could not be found.",
        };
      }

      const targetEnvelope = candidate.envelopes.find(
        (env) => env.env_id === envelopeId
      );
      if (!targetEnvelope) {
        return {
          ok: false,
          code: "404_ENVELOPE_NOT_FOUND",
          message: "Selected Day-1 e-sign envelope could not be found.",
        };
      }

      const effectiveStatus =
        targetHire.emp_lifecycle_status === "ACTIVE" ||
        candidate.pre_status === "PROMOTED_ACTIVE"
          ? "PROMOTED_ACTIVE"
          : "ACTIVE_PREBOARDING";

      const nowUtc = new Date().toISOString();
      const validation = validatePreBoardingEsign({
        envelope: targetEnvelope,
        profileComplete: isCandidateProfileComplete(candidate.profile),
        consentChecked: payload.consentChecked,
        typedSignature: payload.typedSignature,
        signedAtIso: nowUtc,
        signerEmail: targetHire.emp_personal_email,
        hireId,
        preStatus: effectiveStatus,
      });

      if (!validation.ok) {
        appendHrAuditEvent({
          action: "PREBOARDING_ESIGN_BLOCKED",
          targetId: targetEnvelope.doc_id,
          ouId: targetHire.emp_ou_id,
          outcome: "BLOCKED",
          entityTable: "employee_documents",
          actorMemIdOverride: hireId,
          actorNameOverride: targetHire.emp_legal_full_name,
          summary: `${validation.code}: ${validation.message}`,
          createdAtUtc: nowUtc,
        });
        return {
          ok: false,
          code: validation.code,
          message: validation.message,
        };
      }

      // Freeze exact rendered document text permanently alongside SHA-256 certificate
      const frozenRenderedSnapshot =
        targetEnvelope.renderedBody ??
        interpolateDay1Template({
          templateBody: targetEnvelope.templateBody,
          profile: candidate.profile,
          hire: targetHire,
          orgName: snapshot.organization.org_name,
          lockedCriteria: targetEnvelope.lockedCriteriaSnapshot,
          lockedCriteriaSha256: targetEnvelope.ppl_locked_criteria_sha256,
        });

      const updatedEnvelopes = candidate.envelopes.map((env) =>
        env.env_id === envelopeId
          ? {
              ...env,
              renderedBody: frozenRenderedSnapshot,
              esg_certificate: validation.certificate,
            }
          : env
      );

      const readiness = computeCandidateReadinessSummary({
        checklistSlots: candidate.checklistSlots,
        envelopes: updatedEnvelopes,
        profile: candidate.profile,
      });

      const signedFileName = `${hireId}-${targetEnvelope.tpl_code.toLowerCase()}-signed.pdf`;

      // Archive executed contract directly into `selfService.documents` with exact
      // candidate `doc_ou_id` and 4-year Civil Code retention (`CIVIL_CONTRACT_4Y`).
      const archivedSignedDoc: WorkspaceSelfDocument = {
        doc_id: targetEnvelope.doc_id,
        doc_org_id: snapshot.organization.org_id,
        doc_emp_id: hireId,
        doc_ou_id: targetHire.emp_ou_id,
        doc_tpl_code: targetEnvelope.tpl_code,
        doc_tpl_version: targetEnvelope.tpl_version,
        doc_title: targetEnvelope.title,
        doc_type: targetEnvelope.doc_type,
        doc_is_health_spi: false,
        doc_av_scan_status: "CLEAN",
        doc_storage_object_key: `r2://${snapshot.organization.org_id}/201/${hireId}/${targetEnvelope.doc_id}/${signedFileName}`,
        doc_checklist_tpl_id: targetHire.emp_checklist_tpl_id,
        doc_status: "VERIFIED",
        doc_retention_class: "CIVIL_CONTRACT_4Y",
        doc_retention_until: computeStatutoryRetentionUntil(
          "CIVIL_CONTRACT_4Y",
          WORKSPACE_REFERENCE_DATE_ISO
        ),
        doc_waiver_days_remaining: null,
        doc_waiver_window_days: null,
        doc_waiver_due_at: null,
        doc_rejection_reason: null,
        doc_legal_hold: false,
        doc_legal_hold_reason: null,
        doc_legal_hold_set_by_mem_id: null,
        doc_legal_hold_set_at_utc: null,
        doc_disposed_at_utc: null,
        doc_disposal_cert_id: null,
        doc_notary_commission_no: null,
        doc_edst_stamp_ref: null,
        doc_ren_video_ref: null,
        doc_enf_provider: null,
        doc_file_name: signedFileName,
        doc_mime_type: "application/pdf",
        doc_file_bytes: 486_400,
        doc_submitted_at_utc: nowUtc,
        doc_verified_by_name: "RA 8792 Electronic Seal",
        doc_verified_at_utc: nowUtc,
        doc_sha256_preview: validation.esgPdfSha256Hash,
        tpl_requires_esign: true,
        tpl_requires_notarization: false,
        esg_id: targetEnvelope.esg_id,
        esg_tier: "TIER_1_RA8792",
        esg_body_clauses: frozenRenderedSnapshot
          .split("\n\n")
          .map((block) => block.trim())
          .filter(Boolean),
        esg_certificate: validation.certificate,
        esg_enf_accredited_providers: [],
      };

      setPreBoardingPortal((prev) => ({
        ...prev,
        candidates: prev.candidates.map((item) =>
          item.pre_emp_id === hireId
            ? { ...item, envelopes: updatedEnvelopes }
            : item
        ),
      }));

      setSelfService((prev) => {
        const exists = prev.documents.some(
          (doc) => doc.doc_id === archivedSignedDoc.doc_id
        );
        return {
          ...prev,
          documents: exists
            ? prev.documents.map((doc) =>
                doc.doc_id === archivedSignedDoc.doc_id
                  ? archivedSignedDoc
                  : doc
              )
            : [archivedSignedDoc, ...prev.documents],
        };
      });

      if (readiness.day1PacketComplete) {
        setHrOps((prev) => ({
          ...prev,
          preBoardingHires: prev.preBoardingHires.map((h) =>
            h.pre_emp_id === hireId
              ? { ...h, pre_day1_packet_status: "SIGNED_RA8792" }
              : h
          ),
        }));
      }

      const packetSuffix = readiness.day1PacketComplete
        ? " All Tier-1 Day-1 envelopes completed — Day-1 RA 8792 Packet marked Signed on /onboarding."
        : ` (${readiness.tier1SignedCount}/${readiness.tier1TotalCount} Day-1 envelopes signed).`;

      appendHrAuditEvent({
        action: "PREBOARDING_ESIGN_EXECUTED",
        targetId: targetEnvelope.doc_id,
        ouId: targetHire.emp_ou_id,
        outcome: "ALLOWED",
        entityTable: "employee_documents",
        actorMemIdOverride: hireId,
        actorNameOverride: targetHire.emp_legal_full_name,
        summary: `${validation.message}${packetSuffix}`,
        createdAtUtc: nowUtc,
      });

      return {
        ok: true,
        esgPdfSha256Hash: validation.esgPdfSha256Hash,
        message: `${validation.message}${packetSuffix}`,
      };
    },
    [
      appendHrAuditEvent,
      hrOps.preBoardingHires,
      preBoardingPortal.candidates,
      snapshot.organization.org_id,
      snapshot.organization.org_name,
    ]
  );

  const resetWorkspaceState = React.useCallback(() => {
    if (isLiveMode) {
      void refreshWorkspaceState();
      return;
    }
    setSnapshot(createInitialWorkspaceOrgSnapshot());
    setOperations(createInitialWorkspaceOperationsState());
    setTeamFloor(createInitialWorkspaceTeamFloorState());
    setSelfService(createInitialWorkspaceSelfServiceState());
    setHrOps(createInitialWorkspaceHrOpsState());
    setProbationCompliance(createInitialWorkspaceProbationComplianceState());
    setPreBoardingPortal(createInitialWorkspacePreBoardingPortalState());
    setAiEnabledScopes([]);
  }, [isLiveMode, refreshWorkspaceState]);

  // =========================================================================
  // Live PostgreSQL API Dispatchers (Pass 4A: identity, attendance, probation, compliance)
  // =========================================================================

  const liveVerifyDomainTxt = React.useCallback(
    async (hostname: string): Promise<VerifyDomainTxtResult> => {
      if (!isLiveMode) {
        const check = validateCorporateDomain(hostname);
        return {
          ok: check.valid,
          verified: check.valid,
          hostname: check.normalizedHostname,
          dnsTxtHost: check.dnsTxtHost ?? undefined,
          code: check.reasonCode,
          message: check.message,
        };
      }
      const res = await callWorkspaceApi<{
        ok: boolean;
        verified?: boolean;
        hostname?: string;
        dnsTxtHost?: string;
        verificationToken?: string;
        isExampleFallback?: boolean;
        code?: string;
        message: string;
      }>("/api/workspace/identity/domains/verify", "POST", { hostname });
      if (res.ok) {
        await refreshWorkspaceState();
      }
      return {
        ok: res.ok,
        verified: res.data.verified,
        hostname: res.data.hostname,
        dnsTxtHost: res.data.dnsTxtHost,
        verificationToken: res.data.verificationToken,
        isExampleFallback: res.data.isExampleFallback,
        code: res.data.code,
        message: res.data.message ?? "DNS verification check completed.",
      };
    },
    [isLiveMode, refreshWorkspaceState]
  );

  const liveApplySetupConfiguration = React.useCallback(
    async (payload: SetupConfigurationPayload): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return applySetupConfiguration(payload);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/setup",
        "POST",
        payload
      );
      if (res.ok) {
        await refreshWorkspaceState();
      }
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Organization setup updated.",
      };
    },
    [applySetupConfiguration, isLiveMode, refreshWorkspaceState]
  );

  const liveAddOrgUnit = React.useCallback(
    async (parentOuId: string, rawName: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return addOrgUnit(parentOuId, rawName);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/org-units",
        "POST",
        { parentOuId, name: rawName }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Organization unit updated.",
      };
    },
    [addOrgUnit, isLiveMode, refreshWorkspaceState]
  );

  const liveRenameOrgUnitById = React.useCallback(
    async (ouId: string, rawName: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return renameOrgUnitById(ouId, rawName);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/org-units",
        "PATCH",
        { ouId, name: rawName }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Organization unit renamed.",
      };
    },
    [isLiveMode, refreshWorkspaceState, renameOrgUnitById]
  );

  const liveArchiveOrgUnit = React.useCallback(
    async (ouId: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return archiveOrgUnit(ouId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/org-units",
        "DELETE",
        { ouId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Organization unit archived.",
      };
    },
    [archiveOrgUnit, isLiveMode, refreshWorkspaceState]
  );

  const liveCreateCustomGroup = React.useCallback(
    async (input: CreateCustomGroupInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return createCustomGroup(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        { action: "CREATE_GROUP", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Custom security group saved.",
      };
    },
    [createCustomGroup, isLiveMode, refreshWorkspaceState]
  );

  const liveAssignDelegatedScope = React.useCallback(
    async (input: AssignDelegatedScopeInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return assignDelegatedScope(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        {
          action: "ASSIGN_SCOPE",
          targetMemId: input.targetMemId,
          grpId: input.grpId,
          ouId: input.ouId,
          includeChildren: input.includeChildren,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Delegated scope updated.",
      };
    },
    [assignDelegatedScope, isLiveMode, refreshWorkspaceState]
  );

  const liveRevokeDelegatedScope = React.useCallback(
    async (mgsId: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return revokeDelegatedScope(mgsId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        { action: "REVOKE_SCOPE", mgsId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Delegated scope revoked.",
      };
    },
    [isLiveMode, refreshWorkspaceState, revokeDelegatedScope]
  );

  const livePromoteToCoOwner = React.useCallback(
    async (targetMemId: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return promoteToCoOwner(targetMemId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        { action: "PROMOTE_OWNER", targetMemId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Co-owner promoted.",
      };
    },
    [isLiveMode, promoteToCoOwner, refreshWorkspaceState]
  );

  const liveDemoteOrRemoveOwner = React.useCallback(
    async (
      targetMemId: string,
      fallbackGrpCode?: string
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return demoteOrRemoveOwner(targetMemId, fallbackGrpCode);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        {
          action: "DEMOTE_OWNER",
          targetMemId,
          ...(fallbackGrpCode ? { fallbackGrpCode } : {}),
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Owner demoted.",
      };
    },
    [demoteOrRemoveOwner, isLiveMode, refreshWorkspaceState]
  );

  const liveUpdateEmailPolicyAndDomain = React.useCallback(
    async (input: UpdateEmailPolicyInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return updateEmailPolicyAndDomain(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/governance",
        "POST",
        {
          action: "UPDATE_EMAIL_POLICY",
          pol_email_mode: input.pol_email_mode,
          pol_idle_timeout_minutes: input.pol_idle_timeout_minutes,
          dmn_hostname: input.dmn_hostname,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Email security policy updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, updateEmailPolicyAndDomain]
  );

  const liveAddEmployee = React.useCallback(
    async (input: AddEmployeeInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return addEmployee(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/roster",
        "POST",
        { action: "ADD_EMPLOYEE", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Employee added to roster.",
      };
    },
    [addEmployee, isLiveMode, refreshWorkspaceState]
  );

  const liveCommitBulkCsvEmployees = React.useCallback(
    async (csvText: string): Promise<BulkCsvCommitResult> => {
      if (!isLiveMode) return commitBulkCsvEmployees(csvText);
      const res = await callWorkspaceApi<{
        ok: boolean;
        committedCount?: number;
        validation?: BulkCsvValidationResult;
        message: string;
      }>("/api/workspace/identity/roster", "POST", {
        action: "BULK_CSV_IMPORT",
        csvText,
      });
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Bulk CSV import processed.",
        committedCount: res.data.committedCount ?? 0,
        validation:
          res.data.validation ?? {
            ok: res.ok,
            totalRows: 0,
            validRows: [],
            previewRows: [],
            errors: [],
          },
      };
    },
    [commitBulkCsvEmployees, isLiveMode, refreshWorkspaceState]
  );

  const liveReassignEmployeeManager = React.useCallback(
    async (
      empId: string,
      proposedManagerEmpId: string | null
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return reassignEmployeeManager(empId, proposedManagerEmpId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/roster",
        "POST",
        { action: "REASSIGN_MANAGER", empId, proposedManagerEmpId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Manager updated.",
      };
    },
    [isLiveMode, reassignEmployeeManager, refreshWorkspaceState]
  );

  const liveToggleEmployeeAttendanceTracked = React.useCallback(
    async (empId: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return toggleEmployeeAttendanceTracked(empId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/identity/roster",
        "POST",
        { action: "TOGGLE_ATTENDANCE_TRACKED", empId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Attendance tracking updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, toggleEmployeeAttendanceTracked]
  );

  const liveOffboardEmployee = React.useCallback(
    async (
      empId: string,
      replacementManagerEmpId: string | null
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return offboardEmployee(empId, replacementManagerEmpId);
      const res = await callWorkspaceApi<{
        ok: boolean;
        sessionsRevokedCount?: number;
        message: string;
      }>("/api/workspace/identity/roster", "POST", {
        action: "OFFBOARD_EMPLOYEE",
        empId,
        replacementManagerEmpId,
      });
      if (res.ok) {
        if (typeof res.data.sessionsRevokedCount === "number") {
          setSnapshot((prev) => ({
            ...prev,
            sessionRevocationCount:
              prev.sessionRevocationCount + (res.data.sessionsRevokedCount ?? 0),
          }));
        }
        await refreshWorkspaceState();
      }
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Employee offboarded.",
      };
    },
    [isLiveMode, offboardEmployee, refreshWorkspaceState]
  );

  const liveUpdateShiftPolicy = React.useCallback(
    async (input: UpdateShiftPolicyInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return updateShiftPolicy(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/policies",
        "POST",
        { action: "UPDATE_SHIFT_POLICY", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Shift policy updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, updateShiftPolicy]
  );

  const liveSimulatePresenceTransition = React.useCallback(
    async (
      empId: string,
      action: PresenceTransitionAction
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return simulatePresenceTransition(empId, action);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/punches",
        "POST",
        { action, targetEmpId: empId }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Presence transition persisted.",
      };
    },
    [isLiveMode, refreshWorkspaceState, simulatePresenceTransition]
  );

  const liveUpdateWebhookConfig = React.useCallback(
    async (input: UpdateWebhookConfigInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return updateWebhookConfig(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/policies",
        "POST",
        { action: "UPDATE_WEBHOOK_CONFIG", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Webhook configuration updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, updateWebhookConfig]
  );

  const liveDispatchTestWebhook = React.useCallback(
    async (override?: {
      readonly pol_webhook_url?: string;
      readonly pol_webhook_provider?: WebhookProvider;
    }): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return dispatchTestWebhook(override);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/policies",
        "POST",
        {
          action: "DISPATCH_TEST_WEBHOOK",
          ...(override?.pol_webhook_url !== undefined
            ? { pol_webhook_url: override.pol_webhook_url }
            : {}),
          ...(override?.pol_webhook_provider !== undefined
            ? { pol_webhook_provider: override.pol_webhook_provider }
            : {}),
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Test webhook enqueued.",
      };
    },
    [dispatchTestWebhook, isLiveMode, refreshWorkspaceState]
  );

  const liveResolveDtrException = React.useCallback(
    async (input: ResolveDtrExceptionInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return resolveDtrException(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/exceptions",
        "PATCH",
        {
          excId: input.excId,
          decision: input.decision,
          resolutionNote: input.resolutionNote,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "DTR exception updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, resolveDtrException]
  );

  const liveSaveTeamShiftSchedule = React.useCallback(
    async (input: SaveTeamShiftScheduleInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return saveTeamShiftSchedule(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/schedules",
        "POST",
        { action: "SAVE_SHIFT_SCHEDULE", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Shift schedule saved.",
      };
    },
    [isLiveMode, refreshWorkspaceState, saveTeamShiftSchedule]
  );

  const liveAuthorizeOuShortenedMeal = React.useCallback(
    async (
      input: AuthorizeOuShortenedMealInput
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return authorizeOuShortenedMeal(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/schedules",
        "POST",
        { action: "AUTHORIZE_OU_SHORTENED_MEAL", ...input }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Sec. 7 shortened meal authorized.",
      };
    },
    [authorizeOuShortenedMeal, isLiveMode, refreshWorkspaceState]
  );

  const liveSubmitSelfPresencePunch = React.useCallback(
    async (
      action: SelfPresencePunchAction,
      options?: { readonly brkIsDutyFree?: boolean; readonly idempotencyKey?: string }
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return submitSelfPresencePunch(action);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/punches",
        "POST",
        {
          action,
          ...(options?.brkIsDutyFree !== undefined
            ? { brkIsDutyFree: options.brkIsDutyFree }
            : {}),
          ...(options?.idempotencyKey
            ? { idempotencyKey: options.idempotencyKey }
            : {}),
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Punch recorded.",
      };
    },
    [isLiveMode, refreshWorkspaceState, submitSelfPresencePunch]
  );

  const liveSubmitSelfDtrException = React.useCallback(
    async (
      input: SubmitSelfDtrExceptionInput
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return submitSelfDtrException(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/attendance/exceptions",
        "POST",
        input
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "DTR correction submitted.",
      };
    },
    [isLiveMode, refreshWorkspaceState, submitSelfDtrException]
  );

  const liveSubmitProbationRecommendation = React.useCallback(
    async (
      input: SubmitProbationRecommendationInput
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return submitProbationRecommendation(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/probation/recommendations",
        "POST",
        input
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Probation recommendation saved.",
      };
    },
    [isLiveMode, refreshWorkspaceState, submitProbationRecommendation]
  );

  const liveFinalizeProbationOutcome = React.useCallback(
    async (
      input: FinalizeProbationOutcomeInput
    ): Promise<CommitProbationOutcomeResult> => {
      if (!isLiveMode) return finalizeProbationOutcome(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        icmcPostCeilingWarning?: string | null;
        message: string;
      }>("/api/workspace/probation/outcomes", "POST", input);
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        icmcPostCeilingWarning: res.data.icmcPostCeilingWarning ?? null,
        message: res.data.message ?? "Probation outcome processed.",
      };
    },
    [finalizeProbationOutcome, isLiveMode, refreshWorkspaceState]
  );

  const liveSaveProbationTemplate = React.useCallback(
    async (input: SaveProbationTemplateInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return saveProbationTemplate(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/probation/templates",
        "POST",
        input
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Probation template saved.",
      };
    },
    [isLiveMode, refreshWorkspaceState, saveProbationTemplate]
  );

  const liveAttemptLockedCriteriaMutation = React.useCallback(
    async (pplId: string): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return attemptLockedCriteriaMutation(pplId);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/probation/lock-probe",
        "POST",
        { pplId }
      );
      await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code ?? "409_DAY1_STANDARDS_IMMUTABLE",
        message:
          res.data.message ??
          "409 Conflict (409_DAY1_STANDARDS_IMMUTABLE): Day-1 standards are locked.",
      };
    },
    [attemptLockedCriteriaMutation, isLiveMode, refreshWorkspaceState]
  );

  const liveAcknowledgeOwnProbationEvaluation = React.useCallback(
    async (
      input: AcknowledgeOwnProbationInput
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return acknowledgeOwnProbationEvaluation(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/probation/acknowledge",
        "POST",
        input
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Probation evaluation acknowledged.",
      };
    },
    [acknowledgeOwnProbationEvaluation, isLiveMode, refreshWorkspaceState]
  );

  const liveAttemptAuditLogTamperAction = React.useCallback(
    async (
      operation: "UPDATE" | "DELETE",
      audId: string
    ): Promise<AuditLogTamperGuardResult> => {
      if (!isLiveMode) return attemptAuditLogTamperAction(operation, audId);
      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const body = uuidPattern.test(audId)
        ? { operation, audId }
        : { operation };
      const res = await callWorkspaceApi<{
        readonly audId?: string;
        readonly message?: string;
      }>("/api/workspace/compliance/audit-logs", "POST", body);
      await refreshWorkspaceState();
      return {
        ok: false,
        httpStatus: 405,
        code: "405_AUDIT_LOG_IMMUTABLE",
        operation,
        audId: res.data.audId ?? audId,
        triggerRef: "trg_audit_logs_immutable",
        grantRef: "REVOKE UPDATE, DELETE ON aud_audit_logs FROM loombrace_app",
        retentionPolicy: "24 months active (>= 12m NPC Circular 2023-06)",
        message:
          res.data.message ??
          `405 Method Not Allowed (405_AUDIT_LOG_IMMUTABLE): ${operation} blocked by PostgreSQL.`,
      };
    },
    [attemptAuditLogTamperAction, isLiveMode, refreshWorkspaceState]
  );

  const liveCreateSecurityIncident = React.useCallback(
    async (
      input: SecurityIncidentMutationInput
    ): Promise<CreateSecurityIncidentResult> => {
      if (!isLiveMode) return createSecurityIncident(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        incident?: WorkspaceSecurityIncident;
        message: string;
      }>("/api/workspace/compliance/incidents", "POST", input);
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        incident: res.data.incident,
        message: res.data.message ?? "Security incident logged.",
      };
    },
    [createSecurityIncident, isLiveMode, refreshWorkspaceState]
  );

  const liveUpdateSecurityIncident = React.useCallback(
    async (
      input: UpdateSecurityIncidentInput
    ): Promise<CreateSecurityIncidentResult> => {
      if (!isLiveMode) return updateSecurityIncident(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        incident?: WorkspaceSecurityIncident;
        message: string;
      }>("/api/workspace/compliance/incidents", "PATCH", input);
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        incident: res.data.incident,
        message: res.data.message ?? "Security incident updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, updateSecurityIncident]
  );

  const liveGenerateDbnmsAsirPacket = React.useCallback(
    async (year: number): Promise<GenerateAsirPacketResult> => {
      if (!isLiveMode) return generateDbnmsAsirPacket(year);
      const res = await callWorkspaceApi<{
        ok: boolean;
        packet?: WorkspaceDbnmsAsirPacket;
        message: string;
      }>(`/api/workspace/compliance/asir?year=${encodeURIComponent(String(year))}`, "GET");
      if (res.ok && res.data.packet) {
        const createdPacket = res.data.packet;
        setProbationCompliance((prev) => ({
          ...prev,
          asirPackets: [
            createdPacket,
            ...prev.asirPackets.filter((p) => p.asir_id !== createdPacket.asir_id),
          ],
        }));
        await refreshWorkspaceState();
      }
      return {
        ok: res.ok,
        code: res.data.code,
        packet: res.data.packet,
        message: res.data.message ?? "DBNMS / ASIR packet exported.",
      };
    },
    [generateDbnmsAsirPacket, isLiveMode, refreshWorkspaceState]
  );

  const liveToggleAiGovernanceFeature = React.useCallback(
    async (input: ToggleAiGovernanceInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return toggleAiGovernanceFeature(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/compliance/ai-governance",
        "POST",
        input
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "AI governance updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, toggleAiGovernanceFeature]
  );

  // =========================================================================
  // Pass 4B Live Wrappers (201 Vault, Onboarding Desk, Pre-Boarding Portal)
  // =========================================================================
  const liveUploadSelfDocumentMetadata = React.useCallback(
    async (input: UploadSelfDocumentInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return uploadSelfDocumentMetadata(input);

      const bytes = input.file
        ? new Uint8Array(await input.file.arrayBuffer())
        : buildSampleBinaryForMime(input.mimeType);
      const actualSize = input.file
        ? input.file.size
        : input.fileBytes || bytes.byteLength;

      const intentRes = await callWorkspaceApi<{
        ok: boolean;
        docId?: string;
        storageMode?: "s3" | "memory";
        intent?: { uploadUrl: string; mimeType: string };
        message: string;
      }>("/api/workspace/vault/upload-intent", "POST", {
        docId: input.docId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: actualSize,
      });

      if (!intentRes.ok || !intentRes.data.intent) {
        return {
          ok: false,
          code: intentRes.data.code,
          message: intentRes.data.message ?? "Unable to issue upload URL.",
        };
      }

      const activeStorageMode = intentRes.data.storageMode ?? storageMode;
      const putRes = await uploadBytesToPresignedUrl({
        storageMode: activeStorageMode,
        uploadUrl: intentRes.data.intent.uploadUrl,
        mimeType: intentRes.data.intent.mimeType,
        bytes,
      });

      if (!putRes.ok) {
        return {
          ok: false,
          code: putRes.code,
          message: putRes.message,
        };
      }

      const completeBody: Record<string, unknown> = {
        docId: intentRes.data.docId ?? input.docId,
        expectedMimeType: input.mimeType,
      };
      if (activeStorageMode === "memory" && putRes.inlineBase64) {
        completeBody.inlineBase64 = putRes.inlineBase64;
      }

      const completeRes = await callWorkspaceApi<{
        ok: boolean;
        message: string;
      }>("/api/workspace/vault/upload-complete", "POST", completeBody);

      if (completeRes.ok) await refreshWorkspaceState();
      return {
        ok: completeRes.ok,
        code: completeRes.data.code,
        message: completeRes.data.message ?? "Document upload processed.",
      };
    },
    [isLiveMode, refreshWorkspaceState, storageMode, uploadSelfDocumentMetadata]
  );

  const liveExecuteSelfTier1Esign = React.useCallback(
    async (
      input: ExecuteSelfTier1EsignInput
    ): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return executeSelfTier1Esign(input);
      const targetDoc = selfService.documents.find(
        (d) => d.doc_id === input.docId
      );
      const targetEsgId = targetDoc?.esg_id ?? input.docId;

      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        `/api/workspace/vault/esign/${encodeURIComponent(targetEsgId)}/sign`,
        "POST",
        {
          consentChecked: input.consentChecked,
          typedSignature: input.typedSignature,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Electronic signature processed.",
      };
    },
    [
      executeSelfTier1Esign,
      isLiveMode,
      refreshWorkspaceState,
      selfService.documents,
    ]
  );

  const liveRecordPresignedGetAccess = React.useCallback(
    async (
      input: RecordPresignedGetInput
    ): Promise<RecordPresignedGetResult> => {
      if (!isLiveMode) return recordPresignedGetAccess(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        url?: string;
        ttlSeconds?: 60;
        expiresAtUtc?: string;
        mimeType?: string;
        fileName?: string;
        fileBytes?: number | null;
        storageMode?: "s3" | "memory";
        headers?: {
          "Cache-Control": "no-store, private";
          "Content-Disposition": string;
          "Content-Type"?: string;
          "X-Content-Type-Options": "nosniff";
        };
        descriptor?: {
          storageMode?: "s3" | "memory";
          presignedUrl: string;
          ttlSeconds: 60;
          expiresAtUtc: string;
          responseHeaders: {
            "Cache-Control": "no-store, private";
            "Content-Disposition": string;
            "Content-Type"?: string;
            "X-Content-Type-Options": "nosniff";
          };
        };
        rolling10MinCount?: number;
        isAnomaly?: boolean;
        message: string;
      }>(
        `/api/workspace/vault/documents/${encodeURIComponent(input.docId)}/presign-get`,
        "POST",
        input.simulateBurstCount
          ? { simulateBurstCount: input.simulateBurstCount }
          : {}
      );

      // Refresh rolling 10-min DOC_PRESIGN_GET telemetry asynchronously without
      // delaying preview binary load or clearing any open inspector sheet/modal.
      if (res.ok) {
        void refreshWorkspaceState();
      }

      const resolvedUrl = res.data.url ?? res.data.descriptor?.presignedUrl;
      const resolvedHeaders =
        res.data.headers ?? res.data.descriptor?.responseHeaders;
      const resolvedExpiresAtUtc =
        res.data.expiresAtUtc ?? res.data.descriptor?.expiresAtUtc;
      const resolvedStorageMode =
        res.data.storageMode ?? res.data.descriptor?.storageMode ?? storageMode;
      const resolvedMimeType =
        res.data.mimeType ?? resolvedHeaders?.["Content-Type"] ?? null;

      const descriptor: PresignedGetDescriptor | undefined =
        resolvedUrl && resolvedHeaders && resolvedExpiresAtUtc
          ? {
              presignedUrl: resolvedUrl,
              ttlSeconds: 60,
              expiresAtUtc: resolvedExpiresAtUtc,
              mimeType: resolvedMimeType,
              fileName: res.data.fileName ?? null,
              fileBytes: res.data.fileBytes ?? null,
              storageMode: resolvedStorageMode,
              responseHeaders: {
                "Cache-Control": "no-store, private",
                "Content-Disposition": resolvedHeaders["Content-Disposition"],
                ...(resolvedHeaders["Content-Type"]
                  ? { "Content-Type": resolvedHeaders["Content-Type"] }
                  : {}),
                "X-Content-Type-Options": "nosniff",
              },
            }
          : undefined;

      const count = res.data.rolling10MinCount ?? hrOps.presignGetEvents.length;
      const isBurst = Boolean(res.data.isAnomaly) || count > 25;
      const anomaly: PresignAnomalySummary = {
        rolling10MinCount: count,
        threshold: 25,
        isAnomaly: isBurst,
        alertCode: isBurst ? "VAULT_PRESIGN_BURST_ANOMALY" : null,
        summary: isBurst
          ? `Burst anomaly active (${count} > 25 presigned downloads in 10 minutes). Security incident & DPO alert recorded.`
          : `Rolling 10-minute pre-signed downloads: ${count}/25.`,
      };

      return {
        ok: res.ok,
        code: res.data.code,
        descriptor,
        anomaly,
        message: res.data.message ?? "Pre-signed download processed.",
      };
    },
    [
      hrOps.presignGetEvents.length,
      isLiveMode,
      recordPresignedGetAccess,
      refreshWorkspaceState,
      storageMode,
    ]
  );

  const liveSimulatePresignGetBurst = React.useCallback(async (): Promise<SimulatePresignBurstResult> => {
    if (!isLiveMode) return simulatePresignGetBurst();
    const targetDoc = selfService.documents.find(
      (d) =>
        d.doc_av_scan_status === "CLEAN" &&
        d.doc_status !== "DISPOSED" &&
        Boolean(d.doc_file_name)
    );
    if (!targetDoc) {
      return {
        ok: false,
        code: "404_NO_CLEAN_DOCUMENT",
        rolling10MinCount: hrOps.presignGetEvents.length,
        incident: null,
        message:
          "No clean stored 201 document is available in scope to simulate a pre-signed download burst.",
      };
    }

    const res = await callWorkspaceApi<{
      ok: boolean;
      rolling10MinCount?: number;
      incident?: WorkspaceSecurityIncident | null;
      message: string;
    }>(
      `/api/workspace/vault/documents/${encodeURIComponent(targetDoc.doc_id)}/presign-get`,
      "POST",
      { simulateBurstCount: 26 }
    );
    if (res.ok) await refreshWorkspaceState();
    return {
      ok: res.ok,
      code: res.data.code,
      rolling10MinCount: res.data.rolling10MinCount ?? 26,
      incident: res.data.incident ?? null,
      message:
        res.data.message ??
        "Simulated rolling 10-minute DOC_PRESIGN_GET burst anomaly.",
    };
  }, [
    hrOps.presignGetEvents.length,
    isLiveMode,
    refreshWorkspaceState,
    selfService.documents,
    simulatePresignGetBurst,
  ]);

  const liveVerifyVaultDocument = React.useCallback(
    async (input: VerifyVaultDocumentInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return verifyVaultDocument(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        `/api/workspace/vault/documents/${encodeURIComponent(input.docId)}/review`,
        "PATCH",
        {
          decision: input.decision,
          rejectionReason: input.rejectionReason,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Document verification saved.",
      };
    },
    [isLiveMode, refreshWorkspaceState, verifyVaultDocument]
  );

  const liveVerifyDocumentIntegrity = React.useCallback(
    async (docId: string): Promise<VerifyDocumentIntegrityResult> => {
      if (!isLiveMode) {
        const doc = selfService.documents.find((d) => d.doc_id === docId);
        return {
          ok: true,
          verified: true,
          expectedSha256: doc?.doc_sha256_preview ?? "",
          computedSha256: doc?.doc_sha256_preview ?? "",
          tamperDetected: false,
          message:
            "Preview mode SHA-256 check passed. Sign in to run live object-storage stream re-hashing.",
        };
      }
      const res = await callWorkspaceApi<{
        ok: boolean;
        verified?: boolean;
        expectedSha256?: string;
        actualSha256?: string | null;
        tamperDetected?: boolean;
        message: string;
      }>(
        `/api/workspace/vault/documents/${encodeURIComponent(docId)}/verify-integrity`,
        "GET"
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        verified: res.data.verified,
        expectedSha256: res.data.expectedSha256,
        computedSha256: res.data.actualSha256 ?? null,
        tamperDetected: res.data.tamperDetected,
        message: res.data.message ?? "Integrity verification completed.",
      };
    },
    [isLiveMode, refreshWorkspaceState, selfService.documents]
  );

  const liveApplyEmployeeChecklistSwap = React.useCallback(
    async (input: ApplyChecklistSwapInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return applyEmployeeChecklistSwap(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/vault/checklist-swap",
        "POST",
        {
          empId: input.empId,
          targetTemplateCode: input.targetTemplateId,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Checklist template swap applied.",
      };
    },
    [applyEmployeeChecklistSwap, isLiveMode, refreshWorkspaceState]
  );

  const liveToggleDocumentLegalHold = React.useCallback(
    async (input: ToggleLegalHoldInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return toggleDocumentLegalHold(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        `/api/workspace/vault/documents/${encodeURIComponent(input.docId)}/legal-hold`,
        "PATCH",
        {
          enableHold: input.enableHold,
          reason: input.reason,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Legal hold updated.",
      };
    },
    [isLiveMode, refreshWorkspaceState, toggleDocumentLegalHold]
  );

  const liveDisposeExpiredDocument = React.useCallback(
    async (input: DisposeDocumentInput): Promise<DisposeDocumentResult> => {
      if (!isLiveMode) return disposeExpiredDocument(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        certificate?: WorkspaceDisposalCertificate;
        message: string;
      }>(
        `/api/workspace/vault/documents/${encodeURIComponent(input.docId)}/dispose`,
        "POST",
        { confirmed: input.confirmationChecked }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        certificate: res.data.certificate,
        message: res.data.message ?? "Certified disposal processed.",
      };
    },
    [disposeExpiredDocument, isLiveMode, refreshWorkspaceState]
  );

  const liveArchiveEnfNotarizedDocument = React.useCallback(
    async (input: ArchiveEnfDocumentInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return archiveEnfNotarizedDocument(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        `/api/workspace/vault/documents/${encodeURIComponent(input.docId)}/enf-archive`,
        "POST",
        {
          provider: input.provider,
          docNotaryCommissionNo: input.notaryCommissionNo,
          docEdstStampRef: input.edstStampRef,
          docRenVideoRef: input.renVideoRef ?? null,
          fileName: input.fileName,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Tier-2 ENF document archived.",
      };
    },
    [archiveEnfNotarizedDocument, isLiveMode, refreshWorkspaceState]
  );

  const liveGenerateDoleInspectionPacket = React.useCallback(async (): Promise<GenerateDolePacketResult> => {
    if (!isLiveMode) return generateDoleInspectionPacket();
    const res = await callWorkspaceApi<{
      ok: boolean;
      packet?: WorkspaceDolePacketSummary;
      message: string;
    }>("/api/workspace/vault/dole-packet", "POST", {});
    if (res.ok) await refreshWorkspaceState();
    return {
      ok: res.ok,
      code: res.data.code,
      packet: res.data.packet,
      message: res.data.message ?? "DOLE DO 238-23 packet generated.",
    };
  }, [generateDoleInspectionPacket, isLiveMode, refreshWorkspaceState]);

  const liveInvitePreBoardingHire = React.useCallback(
    async (input: PreBoardingInviteInput): Promise<WorkspaceActionResult> => {
      if (!isLiveMode) return invitePreBoardingHire(input);
      const res = await callWorkspaceApi<{ ok: boolean; message: string }>(
        "/api/workspace/onboarding/invite",
        "POST",
        {
          empLegalFullName: input.emp_legal_full_name,
          empJobTitle: input.emp_job_title,
          empPersonalEmail: input.emp_personal_email,
          empOuId: input.emp_ou_id,
          empReportsToEmpId: input.emp_reports_to_emp_id,
          checklistTemplateCode: input.emp_checklist_tpl_id,
          empTargetStartDate: input.emp_target_start_date,
        }
      );
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        message: res.data.message ?? "Pre-boarding hire invited.",
      };
    },
    [invitePreBoardingHire, isLiveMode, refreshWorkspaceState]
  );

  const liveRequestItProvisioningForHire = React.useCallback(
    async (
      input: RequestItProvisioningInput
    ): Promise<RequestItProvisioningResult> => {
      if (!isLiveMode) return requestItProvisioningForHire(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        itpId?: string;
        ticketRef?: string;
        webhookHost?: string | null;
        payloadDto?: WorkspaceItProvisioningTicket["itp_payload_dto"];
        message: string;
      }>("/api/workspace/onboarding/it-ticket", "POST", {
        empId: input.preEmpId,
        proposedEmail: input.proposedEmail,
        optionalWebhookUrl: input.optionalWebhookUrl,
      });
      if (res.ok) await refreshWorkspaceState();

      const ticket: WorkspaceItProvisioningTicket | undefined =
        res.ok && res.data.itpId && res.data.payloadDto
          ? {
              itp_id: res.data.itpId,
              itp_org_id: snapshot.organization.org_id,
              itp_pre_emp_id: input.preEmpId,
              itp_ticket_ref: res.data.ticketRef ?? "ITP",
              itp_status: "REQUESTED",
              itp_proposed_email: res.data.payloadDto.proposedEmail,
              itp_requested_by_mem_id: snapshot.actorMemId,
              itp_requested_at_utc: new Date().toISOString(),
              itp_fulfilled_at_utc: null,
              itp_webhook_host: res.data.webhookHost ?? null,
              itp_payload_dto: res.data.payloadDto,
            }
          : undefined;

      return {
        ok: res.ok,
        code: res.data.code,
        ticket,
        message: res.data.message ?? "IT provisioning ticket processed.",
      };
    },
    [
      isLiveMode,
      refreshWorkspaceState,
      requestItProvisioningForHire,
      snapshot.actorMemId,
      snapshot.organization.org_id,
    ]
  );

  const livePromotePreBoardingHireToActive = React.useCallback(
    async (
      input: PromotePreBoardingHireInput
    ): Promise<PromotePreBoardingHireResult> => {
      if (!isLiveMode) return promotePreBoardingHireToActive(input);
      const res = await callWorkspaceApi<{
        ok: boolean;
        empId?: string;
        sessionsRevokedCount?: number;
        requiresAal2MfaEnrollmentNotice?: boolean;
        message: string;
      }>("/api/workspace/onboarding/promote", "POST", {
        empId: input.preEmpId,
        corporateEmail: input.corporateEmail,
      });
      if (res.ok) await refreshWorkspaceState();
      return {
        ok: res.ok,
        code: res.data.code,
        promotedEmpId: res.data.empId,
        sessionsRevokedCount: res.data.sessionsRevokedCount,
        requiresAal2MfaEnrollmentNotice:
          res.data.requiresAal2MfaEnrollmentNotice,
        message: res.data.message ?? "Identity promotion processed.",
      };
    },
    [isLiveMode, promotePreBoardingHireToActive, refreshWorkspaceState]
  );

  const liveUpdatePreBoardingProfile = React.useCallback(
    async (
      hireId: string,
      profileInput: PreBoardingCandidateProfile
    ): Promise<PreBoardingProfileUpdateResult> => {
      if (!isPreBoardingLive) {
        return updatePreBoardingProfile(hireId, profileInput);
      }
      const res = await callWorkspaceApi<{
        ok: boolean;
        fieldErrors?: Partial<Record<CandidateProfileFieldKey, string>>;
        message: string;
      }>("/api/preboarding/me/profile", "PATCH", profileInput);
      if (res.ok || res.data.code === "401_PREBOARDING_SESSION_REVOKED") {
        await hydrateLivePreBoardingState();
      }
      return {
        ok: res.ok,
        code: res.data.code,
        fieldErrors: res.data.fieldErrors,
        message: res.data.message ?? "Pre-boarding profile saved.",
      };
    },
    [hydrateLivePreBoardingState, isPreBoardingLive, updatePreBoardingProfile]
  );

  const liveSubmitPreBoardingDocument = React.useCallback(
    async (
      hireId: string,
      slotId: string,
      uploadMeta: SubmitPreBoardingDocumentInput
    ): Promise<WorkspaceActionResult> => {
      if (!isPreBoardingLive) {
        return submitPreBoardingDocument(hireId, slotId, uploadMeta);
      }
      const candidate = preBoardingPortal.candidates.find(
        (c) => c.pre_emp_id === hireId
      );
      const slot = candidate?.checklistSlots.find((s) => s.slot_id === slotId);
      const docId = slot?.doc_id ?? slotId;

      const bytes = uploadMeta.file
        ? new Uint8Array(await uploadMeta.file.arrayBuffer())
        : buildSampleBinaryForMime(
            uploadMeta.mimeType,
            uploadMeta.magicHeaderSignature
          );
      const actualSize = uploadMeta.file
        ? uploadMeta.file.size
        : uploadMeta.sizeBytes || bytes.byteLength;

      const intentRes = await callWorkspaceApi<{
        ok: boolean;
        docId?: string;
        storageMode?: "s3" | "memory";
        upload?: { uploadUrl: string; mimeType: string };
        message: string;
      }>("/api/preboarding/me/upload-intent", "POST", {
        docId,
        fileName: uploadMeta.fileName,
        mimeType: uploadMeta.mimeType,
        sizeBytes: actualSize,
      });

      if (!intentRes.ok || !intentRes.data.upload) {
        if (intentRes.data.code === "401_PREBOARDING_SESSION_REVOKED") {
          await hydrateLivePreBoardingState();
        }
        return {
          ok: false,
          code: intentRes.data.code,
          message:
            intentRes.data.message ?? "Pre-boarding upload intent rejected.",
        };
      }

      const activeStorageMode = intentRes.data.storageMode ?? storageMode;
      const putRes = await uploadBytesToPresignedUrl({
        storageMode: activeStorageMode,
        uploadUrl: intentRes.data.upload.uploadUrl,
        mimeType: intentRes.data.upload.mimeType,
        bytes,
      });

      if (!putRes.ok) {
        return {
          ok: false,
          code: putRes.code,
          message: putRes.message,
        };
      }

      const completeBody: Record<string, unknown> = {
        docId: intentRes.data.docId ?? docId,
        expectedMimeType: uploadMeta.mimeType,
      };
      if (activeStorageMode === "memory" && putRes.inlineBase64) {
        completeBody.inlineBase64 = putRes.inlineBase64;
      }

      const completeRes = await callWorkspaceApi<{
        ok: boolean;
        message: string;
      }>("/api/preboarding/me/upload-complete", "POST", completeBody);

      if (completeRes.ok) await hydrateLivePreBoardingState();
      return {
        ok: completeRes.ok,
        code: completeRes.data.code,
        message:
          completeRes.data.message ?? "Pre-boarding document upload processed.",
      };
    },
    [
      hydrateLivePreBoardingState,
      isPreBoardingLive,
      preBoardingPortal.candidates,
      storageMode,
      submitPreBoardingDocument,
    ]
  );

  const liveSignPreBoardingEnvelope = React.useCallback(
    async (
      hireId: string,
      envelopeId: string,
      payload: SignPreBoardingEnvelopeInput
    ): Promise<SignPreBoardingEnvelopeResult> => {
      if (!isPreBoardingLive) {
        return signPreBoardingEnvelope(hireId, envelopeId, payload);
      }
      const candidate = preBoardingPortal.candidates.find(
        (c) => c.pre_emp_id === hireId
      );
      const envelope = candidate?.envelopes.find(
        (e) => e.env_id === envelopeId || e.esg_id === envelopeId
      );
      const targetEsgId = envelope?.esg_id ?? envelopeId;

      const res = await callWorkspaceApi<{
        ok: boolean;
        sha256Hex?: string;
        message: string;
      }>(`/api/esign/me/${encodeURIComponent(targetEsgId)}/sign`, "POST", {
        consentChecked: payload.consentChecked,
        typedSignature: payload.typedSignature,
      });

      if (res.ok || res.data.code === "401_PREBOARDING_SESSION_REVOKED") {
        await hydrateLivePreBoardingState();
      }

      return {
        ok: res.ok,
        code: res.data.code,
        esgPdfSha256Hash: res.data.sha256Hex,
        message: res.data.message ?? "Day-1 document signature processed.",
      };
    },
    [
      hydrateLivePreBoardingState,
      isPreBoardingLive,
      preBoardingPortal.candidates,
      signPreBoardingEnvelope,
    ]
  );

  const value = React.useMemo<WorkspaceStateContextValue>(
    () => ({
      authStatus,
      isLiveMode,
      isPreBoardingLive,
      preBoardingAssignedUnitName,
      preBoardingAssignedManagerName,
      storageMode,
      realtimeChannels,
      aiEnabledScopes,
      liveSession,
      refreshWorkspaceState,
      verifyDomainTxt: liveVerifyDomainTxt,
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
      checklistTemplates: hrOps.checklistTemplates,
      preBoardingHires: hrOps.preBoardingHires,
      itProvisioningTickets: hrOps.itProvisioningTickets,
      onboardingOutboxJobs: hrOps.onboardingOutboxJobs,
      presignGetEvents: hrOps.presignGetEvents,
      disposalCertificates: hrOps.disposalCertificates,
      dolePackets: hrOps.dolePackets,
      hrAuditEvents: hrOps.auditEvents,
      auditLogs: hrOps.auditEvents,
      probationTemplates: probationCompliance.probationTemplates,
      securityIncidents: probationCompliance.securityIncidents,
      complianceOutboxAlerts: probationCompliance.complianceOutboxAlerts,
      asirPackets: probationCompliance.asirPackets,
      preBoardingCandidates: preBoardingPortal.candidates,
      selectedPreBoardingHireId: preBoardingPortal.selectedHireId,
      selectPreBoardingCandidate,
      updatePreBoardingProfile: liveUpdatePreBoardingProfile,
      submitPreBoardingDocument: liveSubmitPreBoardingDocument,
      signPreBoardingEnvelope: liveSignPreBoardingEnvelope,
      switchActiveMember,
      applySetupConfiguration: liveApplySetupConfiguration,
      addOrgUnit: liveAddOrgUnit,
      renameOrgUnitById: liveRenameOrgUnitById,
      archiveOrgUnit: liveArchiveOrgUnit,
      createCustomGroup: liveCreateCustomGroup,
      assignDelegatedScope: liveAssignDelegatedScope,
      revokeDelegatedScope: liveRevokeDelegatedScope,
      promoteToCoOwner: livePromoteToCoOwner,
      demoteOrRemoveOwner: liveDemoteOrRemoveOwner,
      updateEmailPolicyAndDomain: liveUpdateEmailPolicyAndDomain,
      addEmployee: liveAddEmployee,
      commitBulkCsvEmployees: liveCommitBulkCsvEmployees,
      reassignEmployeeManager: liveReassignEmployeeManager,
      toggleEmployeeAttendanceTracked: liveToggleEmployeeAttendanceTracked,
      offboardEmployee: liveOffboardEmployee,
      updateShiftPolicy: liveUpdateShiftPolicy,
      simulatePresenceTransition: liveSimulatePresenceTransition,
      toggleRealtimeMode,
      updateWebhookConfig: liveUpdateWebhookConfig,
      dispatchTestWebhook: liveDispatchTestWebhook,
      resolveDtrException: liveResolveDtrException,
      saveTeamShiftSchedule: liveSaveTeamShiftSchedule,
      submitProbationRecommendation: liveSubmitProbationRecommendation,
      finalizeProbationOutcome: liveFinalizeProbationOutcome,
      commitProbationOutcome: liveFinalizeProbationOutcome,
      saveProbationTemplate: liveSaveProbationTemplate,
      attemptLockedCriteriaMutation: liveAttemptLockedCriteriaMutation,
      attemptAuditLogTamperAction: liveAttemptAuditLogTamperAction,
      simulatePresignGetBurst: liveSimulatePresignGetBurst,
      createSecurityIncident: liveCreateSecurityIncident,
      updateSecurityIncident: liveUpdateSecurityIncident,
      generateDbnmsAsirPacket: liveGenerateDbnmsAsirPacket,
      toggleAiGovernanceFeature: liveToggleAiGovernanceFeature,
      submitSelfPresencePunch: liveSubmitSelfPresencePunch,
      submitSelfDtrException: liveSubmitSelfDtrException,
      uploadSelfDocumentMetadata: liveUploadSelfDocumentMetadata,
      executeSelfTier1Esign: liveExecuteSelfTier1Esign,
      acknowledgeOwnProbationEvaluation: liveAcknowledgeOwnProbationEvaluation,
      recordPresignedGetAccess: liveRecordPresignedGetAccess,
      verifyVaultDocument: liveVerifyVaultDocument,
      verifyDocumentIntegrity: liveVerifyDocumentIntegrity,
      applyEmployeeChecklistSwap: liveApplyEmployeeChecklistSwap,
      toggleDocumentLegalHold: liveToggleDocumentLegalHold,
      disposeExpiredDocument: liveDisposeExpiredDocument,
      archiveEnfNotarizedDocument: liveArchiveEnfNotarizedDocument,
      generateDoleInspectionPacket: liveGenerateDoleInspectionPacket,
      invitePreBoardingHire: liveInvitePreBoardingHire,
      requestItProvisioningForHire: liveRequestItProvisioningForHire,
      promotePreBoardingHireToActive: livePromotePreBoardingHireToActive,
      authorizeOuShortenedMeal: liveAuthorizeOuShortenedMeal,
      attemptOwnerOnlyOrganizationDeletion,
      resetWorkspaceState,
    }),
    [
      authStatus,
      isLiveMode,
      isPreBoardingLive,
      preBoardingAssignedUnitName,
      preBoardingAssignedManagerName,
      storageMode,
      realtimeChannels,
      aiEnabledScopes,
      liveSession,
      refreshWorkspaceState,
      liveVerifyDomainTxt,
      snapshot,
      operations,
      teamFloor,
      selfService,
      hrOps,
      probationCompliance,
      preBoardingPortal,
      actorRank,
      activeMember,
      switchableMembers,
      selectPreBoardingCandidate,
      liveUpdatePreBoardingProfile,
      liveSubmitPreBoardingDocument,
      liveSignPreBoardingEnvelope,
      switchActiveMember,
      liveApplySetupConfiguration,
      liveAddOrgUnit,
      liveRenameOrgUnitById,
      liveArchiveOrgUnit,
      liveCreateCustomGroup,
      liveAssignDelegatedScope,
      liveRevokeDelegatedScope,
      livePromoteToCoOwner,
      liveDemoteOrRemoveOwner,
      liveUpdateEmailPolicyAndDomain,
      liveAddEmployee,
      liveCommitBulkCsvEmployees,
      liveReassignEmployeeManager,
      liveToggleEmployeeAttendanceTracked,
      liveOffboardEmployee,
      liveUpdateShiftPolicy,
      liveSimulatePresenceTransition,
      toggleRealtimeMode,
      liveUpdateWebhookConfig,
      liveDispatchTestWebhook,
      liveResolveDtrException,
      liveSaveTeamShiftSchedule,
      liveSubmitProbationRecommendation,
      liveFinalizeProbationOutcome,
      liveSaveProbationTemplate,
      liveAttemptLockedCriteriaMutation,
      liveAttemptAuditLogTamperAction,
      liveSimulatePresignGetBurst,
      liveCreateSecurityIncident,
      liveUpdateSecurityIncident,
      liveGenerateDbnmsAsirPacket,
      liveToggleAiGovernanceFeature,
      liveSubmitSelfPresencePunch,
      liveSubmitSelfDtrException,
      liveUploadSelfDocumentMetadata,
      liveExecuteSelfTier1Esign,
      liveAcknowledgeOwnProbationEvaluation,
      liveRecordPresignedGetAccess,
      liveVerifyVaultDocument,
      liveVerifyDocumentIntegrity,
      liveApplyEmployeeChecklistSwap,
      liveToggleDocumentLegalHold,
      liveDisposeExpiredDocument,
      liveArchiveEnfNotarizedDocument,
      liveGenerateDoleInspectionPacket,
      liveInvitePreBoardingHire,
      liveRequestItProvisioningForHire,
      livePromotePreBoardingHireToActive,
      liveAuthorizeOuShortenedMeal,
      attemptOwnerOnlyOrganizationDeletion,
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
