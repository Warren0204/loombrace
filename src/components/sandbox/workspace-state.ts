/**
 * Strictly isolated in-memory state store per persona for /sandbox.
 *
 * Zero localStorage/sessionStorage writes; switching roles never syncs or
 * bleeds active navigation, filters, open sheets, selections, or simulated
 * mutations across personas.
 */

import {
  getDefaultViewForScope,
  type RouteGuardProbeResult,
} from "@/lib/authz/sandbox-policy";
import {
  getInitialOutboundLogForGroup,
  INITIAL_ATTENDANCE_RECORDS,
  INITIAL_ESIGN_ENVELOPES,
  INITIAL_ORG_OWNERS,
  INITIAL_PREBOARDING_CANDIDATES,
  INITIAL_PREBOARDING_CHECKLIST,
  INITIAL_PREBOARDING_PROFILE,
  INITIAL_PROBATION_PLANS,
  INITIAL_SANDBOX_DOCUMENTS,
  SANDBOX_DOMAIN_LOCK,
  SANDBOX_MEMBER_GROUP_SCOPES,
  SANDBOX_ORG_UNITS,
  type DocumentStatus,
  type PermissionGroupCode,
  type PreboardingChecklistItem,
  type PreboardingProfileDraft,
  type ProbationFinalOutcomeRecord,
  type ProbationRecommendationRecord,
  type ProbationTrackCode,
  type SandboxAttendanceRecord,
  type SandboxEmployeeDocument,
  type SandboxEsignEnvelope,
  type SandboxOrgOwnerMember,
  type SandboxOrgUnit,
  type SandboxPreboardingCandidate,
  type SandboxProbationPlan,
  type SimulatedOutboundLogEntry,
  type WorkspaceViewId,
} from "@/lib/fixtures/sandbox";

export type VaultStatusFilter = "ALL" | DocumentStatus;
export type ProbationTrackFilter = "ALL" | ProbationTrackCode;
export type PresenceSubView = "floor" | "guardrail";

export interface RoleWorkspaceState {
  readonly activeView: WorkspaceViewId;
  readonly connectionMode: "wss" | "polling";
  readonly documents: SandboxEmployeeDocument[];
  readonly envelopes: SandboxEsignEnvelope[];
  readonly attendance: SandboxAttendanceRecord[];
  readonly probationPlans: SandboxProbationPlan[];
  readonly probationRecommendations: Record<
    string,
    ProbationRecommendationRecord
  >;
  readonly probationOutcomes: Record<string, ProbationFinalOutcomeRecord>;
  readonly acknowledgedMilestoneIds: string[];
  readonly outboundLog: SimulatedOutboundLogEntry[];
  readonly eventSeq: number;
  // Governance simulation (ORG_OWNER)
  readonly orgUnits: SandboxOrgUnit[];
  readonly orgOwners: SandboxOrgOwnerMember[];
  readonly domainLockVerifiedAt: string;
  // Pre-boarding handoff queue (ORG_OWNER / PEOPLE_ADMIN / PEOPLE_MANAGER)
  readonly preboardingCandidates: SandboxPreboardingCandidate[];
  // Pre-boarding self checklist (PRE_BOARDING)
  readonly preboardingChecklist: PreboardingChecklistItem[];
  readonly preboardingProfile: PreboardingProfileDraft;
  readonly preboardingPacketConsentChecked: boolean;
  readonly preboardingPacketSignedAt: string | null;
  readonly preboardingRouteGuardResult: RouteGuardProbeResult | null;
  // Per-role transient UI state (isolated across role switches)
  readonly vaultStatusFilter: VaultStatusFilter;
  readonly vaultInspectedDocId: string | null;
  readonly presenceSubView: PresenceSubView;
  readonly presenceSelectedEmpId: string;
  readonly probationTrackFilter: ProbationTrackFilter;
  readonly probationSelectedPlanId: string;
  readonly outboundDrawerOpen: boolean;
}

export type RoleStateMap = Record<PermissionGroupCode, RoleWorkspaceState>;

export const ORDERED_PERSONA_GROUPS: readonly PermissionGroupCode[] = [
  "ORG_OWNER",
  "PEOPLE_ADMIN",
  "PEOPLE_MANAGER",
  "EMPLOYEE",
  "PRE_BOARDING",
];

export function createInitialRoleState(
  group: PermissionGroupCode
): RoleWorkspaceState {
  const scope = SANDBOX_MEMBER_GROUP_SCOPES[group];
  return {
    activeView: getDefaultViewForScope(scope),
    connectionMode: "wss",
    documents: INITIAL_SANDBOX_DOCUMENTS.map((d) => ({ ...d })),
    envelopes: INITIAL_ESIGN_ENVELOPES.map((e) => ({ ...e })),
    attendance: INITIAL_ATTENDANCE_RECORDS.map((a) => ({ ...a })),
    probationPlans: INITIAL_PROBATION_PLANS.map((p) => ({ ...p })),
    probationRecommendations: {},
    probationOutcomes: {},
    acknowledgedMilestoneIds: [],
    outboundLog: getInitialOutboundLogForGroup(group),
    eventSeq: 3,
    orgUnits: SANDBOX_ORG_UNITS.map((ou) => ({ ...ou })),
    orgOwners: INITIAL_ORG_OWNERS.map((o) => ({ ...o })),
    domainLockVerifiedAt: SANDBOX_DOMAIN_LOCK.lockedAt,
    preboardingCandidates: INITIAL_PREBOARDING_CANDIDATES.map((c) => ({
      ...c,
    })),
    preboardingChecklist: INITIAL_PREBOARDING_CHECKLIST.map((item) => ({
      ...item,
    })),
    preboardingProfile: { ...INITIAL_PREBOARDING_PROFILE },
    preboardingPacketConsentChecked: false,
    preboardingPacketSignedAt: null,
    preboardingRouteGuardResult: null,
    vaultStatusFilter: "ALL",
    vaultInspectedDocId: null,
    presenceSubView: "floor",
    presenceSelectedEmpId: scope.mgs_emp_id,
    probationTrackFilter: "ALL",
    probationSelectedPlanId: "",
    outboundDrawerOpen: false,
  };
}

export function createInitialRoleStateMap(): RoleStateMap {
  return {
    ORG_OWNER: createInitialRoleState("ORG_OWNER"),
    PEOPLE_ADMIN: createInitialRoleState("PEOPLE_ADMIN"),
    PEOPLE_MANAGER: createInitialRoleState("PEOPLE_MANAGER"),
    EMPLOYEE: createInitialRoleState("EMPLOYEE"),
    PRE_BOARDING: createInitialRoleState("PRE_BOARDING"),
  };
}
