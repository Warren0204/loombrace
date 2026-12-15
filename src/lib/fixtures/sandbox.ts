/**
 * Typed static workspace fixtures for the Loombrace /sandbox interactive shell.
 *
 * Schema-aligned domain prefixes (org_, ou_, grp_, mgs_, emp_, tpl_, doc_,
 * esg_, pol_, shf_, att_, brk_, ppl_, evl_) with synthetic Metro Cebu SME/BPO
 * records only (zero real PII, zero hardcoded production domains or plan names).
 */

export type PermissionGroupCode =
  | "ORG_OWNER"
  | "PEOPLE_ADMIN"
  | "PEOPLE_MANAGER"
  | "EMPLOYEE"
  | "PRE_BOARDING";

export type WorkspaceViewId =
  | "executive_overview"
  | "org_governance"
  | "ops_hr_desk"
  | "team_overview"
  | "onboarding_readiness"
  | "vault"
  | "presence"
  | "probation"
  | "preboarding_checklist";

export type DocumentStatus =
  | "PENDING"
  | "SUBMITTED"
  | "NEEDS_RESUBMISSION"
  | "WAIVED"
  | "VERIFIED"
  | "DISPOSED";

export type RetentionClass =
  | "LABOR_DOLE_3Y"
  | "CIVIL_CONTRACT_4Y"
  | "TAX_BIR_5Y"
  | "SSS_CONTRIBUTION_20Y";

export type PresenceStatus =
  | "OFF_SHIFT"
  | "WORKING"
  | "ON_SHORT_BREAK"
  | "ON_MEAL_BREAK"
  | "OVERBREAK";

export type BreakType =
  | "MEAL_REGULAR_UNPAID"
  | "MEAL_SHORTENED_PAID"
  | "SHORT_BREAK_PAID";

export type ProbationEvaluationKind = "CHECK_IN" | "FORMAL_EVALUATION";

export type ProbationTrackCode = "PH_1_5_6" | "PH_3_5" | "GLOBAL_30_60_90";

export type WorkspaceEntitlementKey =
  | "vault_201_verification"
  | "peme_health_spi_isolation"
  | "retention_4tier_legal_hold"
  | "esign_ra8792_tier1"
  | "enf_notarization_handoff"
  | "live_presence_board"
  | "labor_code_break_guardrails"
  | "unified_probation_tracker"
  | "dole_do238_packet_export";

export type CapabilityKey =
  | "governance.org_units.manage"
  | "governance.owners.manage"
  | "governance.domain_lock.view"
  | "onboarding.handoff.manage_ou"
  | "onboarding.readiness.view_reports"
  | "preboarding.checklist.self"
  | "workforce.reports.view"
  | "vault.documents.view_tenant"
  | "vault.documents.view_ou"
  | "vault.documents.view_reports"
  | "vault.documents.view_self"
  | "vault.documents.verify"
  | "vault.health_peme.read"
  | "vault.legal_hold.manage"
  | "vault.dole_packet.export"
  | "vault.enf_handoff.manage"
  | "presence.board.view_tenant"
  | "presence.board.view_ou"
  | "presence.controls.manage_team"
  | "presence.controls.manage_self"
  | "attendance.policy_tester.view"
  | "attendance.shortened_meal.authorize"
  | "probation.view_tenant"
  | "probation.view_ou"
  | "probation.view_reports"
  | "probation.view_self"
  | "probation.recommendation.submit"
  | "probation.outcome.finalize"
  | "probation.evaluation.acknowledge_self"
  | "probation.extension.manage";

export type OutboundLogChannel = "AUDIT" | "WEBHOOK" | "EMAIL" | "EXPORT";

export interface SandboxOrganization {
  readonly org_id: string;
  readonly org_slug: string;
  readonly org_name: string;
  readonly org_city_label: string;
  readonly org_primary_region: "PH" | "GLOBAL";
  readonly org_default_timezone: "Asia/Manila" | "America/New_York";
  readonly org_entitlements: readonly WorkspaceEntitlementKey[];
  readonly org_limits: {
    readonly maxActiveSeats: number;
    readonly maxOrgUnits: number;
    readonly waiverWindowDays: number;
    readonly statutoryProbationCeilingDays: number;
  };
}

export interface SandboxOrgUnit {
  readonly ou_id: string;
  readonly ou_org_id: string;
  readonly ou_name: string;
  readonly ou_materialized_path: string;
  readonly ou_cost_center: string;
  readonly ou_default_timezone: "Asia/Manila" | "America/New_York";
}

export interface SandboxPermissionGroup {
  readonly grp_id: string;
  readonly grp_code: PermissionGroupCode;
  readonly grp_name: string;
  readonly grp_summary: string;
  readonly grp_capabilities: readonly CapabilityKey[];
}

export interface SandboxMemberGroupScope {
  readonly mgs_id: string;
  readonly mgs_emp_id: string;
  readonly mgs_grp_code: PermissionGroupCode;
  readonly mgs_ou_id: string;
  readonly mgs_ou_materialized_path: string;
  readonly mgs_aal2_mfa_verified: boolean;
  readonly mgs_switcher_label: string;
  readonly mgs_scope_badge: string;
  readonly mgs_scope_description: string;
}

export interface SandboxEmployee {
  readonly emp_id: string;
  readonly emp_org_id: string;
  readonly emp_ou_id: string;
  readonly emp_ou_materialized_path: string;
  readonly emp_code: string;
  readonly emp_full_name: string;
  readonly emp_work_email: string;
  /** Display-only title. Never referenced in authorization or visibility checks. */
  readonly emp_job_title: string;
  readonly emp_reports_to_emp_id: string | null;
  readonly emp_jurisdiction: "PH" | "GLOBAL";
  readonly emp_work_timezone: "Asia/Manila" | "America/New_York";
  readonly emp_actual_start_date: string;
  readonly emp_employment_status: "PRE_BOARDING" | "PROBATIONARY" | "REGULAR";
  readonly emp_site_label: string;
}

export type ManagerRecommendationCode =
  | "PASS"
  | "COACHING_NEEDED"
  | "RECOMMEND_REGULARIZATION";

export interface ProbationRecommendationRecord {
  readonly ppl_id: string;
  readonly recommendation: ManagerRecommendationCode;
  readonly supervisorNote: string;
  readonly submittedByName: string;
  readonly submittedAt: string;
}

export type FinalStatutoryOutcomeCode =
  | "REGULARIZED"
  | "EXTENDED"
  | "NON_REGULARIZATION";

export interface ProbationFinalOutcomeRecord {
  readonly ppl_id: string;
  readonly outcome: FinalStatutoryOutcomeCode;
  readonly finalizedByName: string;
  readonly finalizedAt: string;
}

export interface SandboxOrgOwnerMember {
  readonly owner_id: string;
  readonly emp_id: string;
  readonly full_name: string;
  readonly work_email: string;
  readonly job_title: string;
  readonly aal2_mfa_verified: boolean;
  readonly added_at: string;
}

export interface SandboxDomainLock {
  readonly domain: string;
  readonly txtHost: string;
  readonly txtValue: string;
  readonly status: "VERIFIED";
  readonly lockedAt: string;
}

export type PreboardingStage =
  | "PRE_BOARDING"
  | "IT_PROVISIONING_REQUESTED"
  | "PROMOTED_ACTIVE";

export interface SandboxPreboardingCandidate {
  readonly cand_id: string;
  readonly cand_emp_id: string;
  readonly cand_ou_id: string;
  readonly cand_ou_materialized_path: string;
  readonly cand_legal_name: string;
  /** Display-only title. Never referenced in authorization logic. */
  readonly cand_job_title: string;
  readonly cand_manager_emp_id: string;
  readonly cand_start_date: string;
  readonly cand_suggested_email: string;
  readonly cand_checklist_completed: number;
  readonly cand_checklist_total: number;
  readonly cand_gov_id_ready: boolean;
  readonly cand_peme_ready: boolean;
  readonly cand_packet_signed: boolean;
  readonly cand_stage: PreboardingStage;
  readonly cand_it_ticket_ref: string | null;
  readonly cand_sessions_revoked: boolean;
}

export type PreboardingItemKind =
  | "PROFILE"
  | "DOC_UPLOAD"
  | "PEME_UPLOAD"
  | "DAY1_ESIGN";

export interface PreboardingChecklistItem {
  readonly item_id: string;
  readonly title: string;
  readonly description: string;
  readonly kind: PreboardingItemKind;
  readonly completed: boolean;
  readonly completedAt: string | null;
  readonly metadataRef: string | null;
  readonly statutoryNote: string;
}

export interface PreboardingProfileDraft {
  readonly legalName: string;
  readonly preferredName: string;
  readonly mobileNumber: string;
  readonly cityAddress: string;
  readonly emergencyContactName: string;
  readonly emergencyContactPhone: string;
}

export interface SandboxDocumentTemplate {
  readonly tpl_id: string;
  readonly tpl_code: string;
  readonly tpl_title: string;
  readonly tpl_jurisdiction: "PH" | "GLOBAL";
  readonly tpl_retention_class: RetentionClass;
  readonly tpl_is_health_spi: boolean;
  readonly tpl_requires_notarization: boolean;
  readonly tpl_requires_esign: boolean;
  readonly tpl_statutory_citation: string;
}

export interface SandboxEmployeeDocument {
  readonly doc_id: string;
  readonly doc_org_id: string;
  readonly doc_emp_id: string;
  readonly doc_ou_id: string;
  readonly doc_ou_materialized_path: string;
  readonly doc_tpl_id: string;
  readonly doc_tpl_code: string;
  readonly doc_title: string;
  readonly doc_jurisdiction: "PH" | "GLOBAL";
  readonly doc_status: DocumentStatus;
  readonly doc_retention_class: RetentionClass;
  readonly doc_retention_until: string;
  readonly doc_is_health_spi: boolean;
  readonly doc_legal_hold_active: boolean;
  readonly doc_legal_hold_reason: string | null;
  readonly doc_requires_notarization: boolean;
  readonly doc_rejection_reason: string | null;
  readonly doc_waiver_days_remaining: number | null;
  readonly doc_submitted_at: string | null;
  readonly doc_verified_by_emp_id: string | null;
  readonly doc_verified_by_name: string | null;
  readonly doc_verified_at: string | null;
  readonly doc_disposed_at: string | null;
  readonly doc_sha256_preview: string;
  readonly doc_masked_ref: string;
  readonly doc_enf_qr_archived: boolean;
}

export interface SandboxEsignEnvelope {
  readonly esg_id: string;
  readonly esg_doc_id: string;
  readonly esg_emp_id: string;
  readonly esg_title: string;
  readonly esg_tier: "TIER_1_RA8792" | "TIER_2_SC_ENF";
  readonly esg_sha256_hash: string;
  readonly esg_statutory_basis: string;
  readonly esg_consent_checked_initial: false;
  readonly esg_signed: boolean;
  readonly esg_signed_at: string | null;
  readonly esg_enf_accredited_providers: readonly string[];
  readonly esg_qr_sealed_pdfa_ref: string | null;
}

export interface SandboxBreakPolicy {
  readonly pol_id: string;
  readonly pol_org_id: string;
  readonly pol_name: string;
  readonly pol_short_break_mins: number;
  readonly pol_short_break_count: number;
  readonly pol_meal_regular_mins: number;
  readonly pol_meal_min_legal_mins: number;
  readonly pol_meal_max_offset_mins: number;
  readonly pol_nsd_start_hour: number;
  readonly pol_nsd_end_hour: number;
  readonly pol_statutory_basis: string;
}

export interface SandboxShiftAssignment {
  readonly shf_id: string;
  readonly shf_emp_id: string;
  readonly shf_label: string;
  readonly shf_iana_timezone: "Asia/Manila" | "America/New_York";
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_duration_mins: number;
  readonly shf_is_overnight: boolean;
  readonly shf_pol_id: string;
}

export interface SandboxAttendanceRecord {
  readonly att_id: string;
  readonly att_emp_id: string;
  readonly att_ou_id: string;
  readonly att_ou_materialized_path: string;
  readonly att_shf_id: string;
  readonly att_presence_status: PresenceStatus;
  readonly att_clock_in_local: string | null;
  readonly att_expected_return_local: string | null;
  readonly att_active_brk_type: BreakType | null;
  readonly att_break_elapsed_mins: number;
  readonly att_break_limit_mins: number;
  readonly att_overbreak_mins: number;
  readonly att_operational_note: string;
}

export interface SandboxBreakEvent {
  readonly brk_id: string;
  readonly brk_att_id: string;
  readonly brk_emp_id: string;
  readonly brk_type: BreakType;
  readonly brk_is_paid: boolean;
  readonly brk_started_local: string;
  readonly brk_expected_end_local: string;
  readonly brk_duration_mins: number;
  readonly brk_overbreak_alert: boolean;
  readonly brk_sec7_exception_reason: string | null;
}

export interface ProbationCriteriaItem {
  readonly criterionCode: string;
  readonly domain: string;
  readonly targetMetric: string;
  readonly weightPercent: number;
}

export interface SandboxProbationPlan {
  readonly ppl_id: string;
  readonly ppl_emp_id: string;
  readonly ppl_ou_id: string;
  readonly ppl_ou_materialized_path: string;
  readonly ppl_track_code: ProbationTrackCode;
  readonly ppl_track_label: string;
  readonly ppl_start_date: string;
  readonly ppl_statutory_ceiling_days: number;
  readonly ppl_statutory_ceiling_date: string;
  readonly ppl_current_day: number;
  readonly ppl_locked_at: string;
  readonly ppl_locked_sha256: string;
  readonly ppl_locked_criteria_json: {
    readonly rubricVersion: string;
    readonly passingScorePercent: number;
    readonly statutoryBasis: string;
    readonly standardsCommunicatedOnDay1: true;
    readonly items: readonly ProbationCriteriaItem[];
  };
  readonly ppl_extension_requested: boolean;
  readonly ppl_bilateral_consent_signed: boolean;
}

export interface SandboxProbationMilestone {
  readonly evl_id: string;
  readonly evl_ppl_id: string;
  readonly evl_day_offset: number;
  readonly evl_due_date: string;
  readonly evl_kind: ProbationEvaluationKind;
  readonly evl_title: string;
  readonly evl_status: "COMPLETED" | "DUE_SOON" | "UPCOMING" | "ACTION_REQUIRED";
  readonly evl_reviewer_label: string;
  readonly evl_summary: string;
}

export interface SimulatedOutboundLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly channel: OutboundLogChannel;
  readonly eventKey: string;
  readonly actorGroup: PermissionGroupCode;
  readonly actorName: string;
  readonly summary: string;
  readonly detail: string;
}

/* ============================================================================
 * Deterministic Synthetic Reference Clock (Metro Cebu SME/BPO Snapshot)
 * ========================================================================== */

export const SANDBOX_SIMULATED_DATE = "2026-12-07";
export const SANDBOX_SIMULATED_LOCAL_TIME = "01:15";

/* ============================================================================
 * Tenant & Org Units (org_, ou_)
 * ========================================================================== */

export const SANDBOX_ORG: SandboxOrganization = {
  org_id: "org_mactan_coral_01",
  org_slug: "mactan-coral-ops",
  org_name: "Mactan Coral Operations Inc.",
  org_city_label: "Cebu IT Park & Mactan Business Park, Metro Cebu",
  org_primary_region: "PH",
  org_default_timezone: "Asia/Manila",
  org_entitlements: [
    "vault_201_verification",
    "peme_health_spi_isolation",
    "retention_4tier_legal_hold",
    "esign_ra8792_tier1",
    "enf_notarization_handoff",
    "live_presence_board",
    "labor_code_break_guardrails",
    "unified_probation_tracker",
    "dole_do238_packet_export",
  ],
  org_limits: {
    maxActiveSeats: 250,
    maxOrgUnits: 12,
    waiverWindowDays: 15,
    statutoryProbationCeilingDays: 180,
  },
};

export const SANDBOX_ORG_UNITS: readonly SandboxOrgUnit[] = [
  {
    ou_id: "ou_root_mactan",
    ou_org_id: "org_mactan_coral_01",
    ou_name: "Mactan Coral Enterprise (All OUs)",
    ou_materialized_path: "/mactan",
    ou_cost_center: "CC-CEB-CORP-00",
    ou_default_timezone: "Asia/Manila",
  },
  {
    ou_id: "ou_ops_w14",
    ou_org_id: "org_mactan_coral_01",
    ou_name: "Operations / Cohort 14 Delivery",
    ou_materialized_path: "/mactan/operations/cohort-14",
    ou_cost_center: "CC-CEB-OPS-14",
    ou_default_timezone: "Asia/Manila",
  },
  {
    ou_id: "ou_fin_exec",
    ou_org_id: "org_mactan_coral_01",
    ou_name: "Finance & Executive",
    ou_materialized_path: "/mactan/finance-exec",
    ou_cost_center: "CC-CEB-FIN-01",
    ou_default_timezone: "Asia/Manila",
  },
];

/* ============================================================================
 * Permission Groups & Scoped Actor Bindings (grp_, mgs_)
 * ========================================================================== */

export const SANDBOX_PERMISSION_GROUPS: Record<
  PermissionGroupCode,
  SandboxPermissionGroup
> = {
  ORG_OWNER: {
    grp_id: "grp_org_owner",
    grp_code: "ORG_OWNER",
    grp_name: "Organization Owner",
    grp_summary:
      "Tenant-wide governance across all Org Units with AAL2 MFA-verified PEME vault access, Legal Hold authority, and DOLE inspection exports.",
    grp_capabilities: [
      "governance.org_units.manage",
      "governance.owners.manage",
      "governance.domain_lock.view",
      "onboarding.handoff.manage_ou",
      "workforce.reports.view",
      "vault.documents.view_tenant",
      "vault.documents.view_ou",
      "vault.documents.view_reports",
      "vault.documents.view_self",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.legal_hold.manage",
      "vault.dole_packet.export",
      "vault.enf_handoff.manage",
      "presence.board.view_tenant",
      "presence.board.view_ou",
      "presence.controls.manage_team",
      "presence.controls.manage_self",
      "attendance.policy_tester.view",
      "attendance.shortened_meal.authorize",
      "probation.view_tenant",
      "probation.view_ou",
      "probation.view_reports",
      "probation.view_self",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.extension.manage",
    ],
  },
  PEOPLE_ADMIN: {
    grp_id: "grp_people_admin",
    grp_code: "PEOPLE_ADMIN",
    grp_name: "People Admin (Scoped HRBP)",
    grp_summary:
      "HRBP authority strictly scoped to assigned ou_materialized_path (/mactan/operations/cohort-14) with pre-boarding handoff, AAL2 MFA-verified PEME access, and shortened meal authorization.",
    grp_capabilities: [
      "onboarding.handoff.manage_ou",
      "workforce.reports.view",
      "vault.documents.view_ou",
      "vault.documents.view_reports",
      "vault.documents.view_self",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.legal_hold.manage",
      "vault.dole_packet.export",
      "vault.enf_handoff.manage",
      "presence.board.view_ou",
      "presence.controls.manage_team",
      "presence.controls.manage_self",
      "attendance.policy_tester.view",
      "attendance.shortened_meal.authorize",
      "probation.view_ou",
      "probation.view_reports",
      "probation.view_self",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.extension.manage",
    ],
  },
  PEOPLE_MANAGER: {
    grp_id: "grp_people_manager",
    grp_code: "PEOPLE_MANAGER",
    grp_name: "People Manager (Pod Lead)",
    grp_summary:
      "Direct and indirect report operational authority via emp_reports_to_emp_id. No HR 201 Vault tab; HEALTH_PEME records return 403 Forbidden and shortened meal exceptions return 403 Forbidden.",
    grp_capabilities: [
      "workforce.reports.view",
      "onboarding.readiness.view_reports",
      "presence.board.view_ou",
      "presence.controls.manage_team",
      "presence.controls.manage_self",
      "attendance.policy_tester.view",
      "probation.view_reports",
      "probation.view_self",
      "probation.recommendation.submit",
    ],
  },
  EMPLOYEE: {
    grp_id: "grp_employee",
    grp_code: "EMPLOYEE",
    grp_name: "Employee (Self-Service)",
    grp_summary:
      "Self-service shift and break controls, department non-PII presence board, personal 201 copy access (RA 10173 Sec. 16(c)), and personal probation rubric acknowledgment.",
    grp_capabilities: [
      "vault.documents.view_self",
      "presence.board.view_ou",
      "presence.controls.manage_self",
      "probation.view_self",
      "probation.evaluation.acknowledge_self",
    ],
  },
  PRE_BOARDING: {
    grp_id: "grp_pre_boarding",
    grp_code: "PRE_BOARDING",
    grp_name: "Pre-Boarding New Hire",
    grp_summary:
      "Sandboxed pre-Day 1 onboarding workspace restricted exclusively to personal onboarding checklist, document uploads, and Day-1 packet e-sign. Internal directory, presence, and probation routes return 403 Forbidden.",
    grp_capabilities: ["preboarding.checklist.self"],
  },
};

export const SANDBOX_MEMBER_GROUP_SCOPES: Record<
  PermissionGroupCode,
  SandboxMemberGroupScope
> = {
  ORG_OWNER: {
    mgs_id: "mgs_owner_001",
    mgs_emp_id: "emp_001",
    mgs_grp_code: "ORG_OWNER",
    mgs_ou_id: "ou_root_mactan",
    mgs_ou_materialized_path: "/mactan",
    mgs_aal2_mfa_verified: true,
    mgs_switcher_label: "ORG_OWNER — Elena Soriano (All OUs)",
    mgs_scope_badge: "All OUs · /mactan",
    mgs_scope_description:
      "Tenant-wide scope covering Operations / Cohort 14 Delivery and Finance & Executive.",
  },
  PEOPLE_ADMIN: {
    mgs_id: "mgs_admin_002",
    mgs_emp_id: "emp_002",
    mgs_grp_code: "PEOPLE_ADMIN",
    mgs_ou_id: "ou_ops_w14",
    mgs_ou_materialized_path: "/mactan/operations/cohort-14",
    mgs_aal2_mfa_verified: true,
    mgs_switcher_label:
      "PEOPLE_ADMIN [Scoped HRBP — Operations OU] — Clarissa Bautista",
    mgs_scope_badge: "Operations OU · /mactan/operations/cohort-14",
    mgs_scope_description:
      "Scoped strictly to Operations / Cohort 14 Delivery OU. Finance & Executive records are excluded.",
  },
  PEOPLE_MANAGER: {
    mgs_id: "mgs_manager_003",
    mgs_emp_id: "emp_003",
    mgs_grp_code: "PEOPLE_MANAGER",
    mgs_ou_id: "ou_ops_w14",
    mgs_ou_materialized_path: "/mactan/operations/cohort-14",
    mgs_aal2_mfa_verified: false,
    mgs_switcher_label: "PEOPLE_MANAGER [Pod Lead] — Marco Alcantara",
    mgs_scope_badge: "Direct & Indirect Reports · Operations OU",
    mgs_scope_description:
      "Scoped to direct and indirect reports via emp_reports_to_emp_id. No HR 201 Vault tab; HEALTH_PEME records return 403 Forbidden.",
  },
  EMPLOYEE: {
    mgs_id: "mgs_employee_004",
    mgs_emp_id: "emp_004",
    mgs_grp_code: "EMPLOYEE",
    mgs_ou_id: "ou_ops_w14",
    mgs_ou_materialized_path: "/mactan/operations/cohort-14",
    mgs_aal2_mfa_verified: false,
    mgs_switcher_label: "EMPLOYEE — Katrina Navarro (Self + Dept Presence)",
    mgs_scope_badge: "Self + Dept Presence · Operations OU",
    mgs_scope_description:
      "Personal shift & break controls, department non-PII presence grid, own 201 copy access (RA 10173 Sec. 16(c)), and own probation rubric.",
  },
  PRE_BOARDING: {
    mgs_id: "mgs_preboarding_008",
    mgs_emp_id: "emp_008",
    mgs_grp_code: "PRE_BOARDING",
    mgs_ou_id: "ou_ops_w14",
    mgs_ou_materialized_path: "/mactan/operations/cohort-14",
    mgs_aal2_mfa_verified: false,
    mgs_switcher_label: "PRE_BOARDING — Rafael Mendoza (Pre-Day 1)",
    mgs_scope_badge: "Sandboxed Pre-Day 1 · Checklist Only",
    mgs_scope_description:
      "Pre-Day 1 sandbox isolated to personal onboarding checklist, document uploads, and RA 10173/RA 8792 packet signing. Internal routes return 403 Forbidden.",
  },
};

/* ============================================================================
 * Synthetic Metro Cebu SME/BPO Employees (emp_) — Zero Real PII
 * ========================================================================== */

export const SANDBOX_EMPLOYEES: readonly SandboxEmployee[] = [
  {
    emp_id: "emp_001",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_fin_exec",
    emp_ou_materialized_path: "/mactan/finance-exec",
    emp_code: "CEB-2024-001",
    emp_full_name: "Elena Soriano",
    emp_work_email: "e.soriano@mactan-coral.example",
    emp_job_title: "Managing Director",
    emp_reports_to_emp_id: null,
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2024-02-01",
    emp_employment_status: "REGULAR",
    emp_site_label: "Cebu IT Park · Executive Floor",
  },
  {
    emp_id: "emp_002",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "CEB-2025-014",
    emp_full_name: "Clarissa Bautista",
    emp_work_email: "c.bautista@mactan-coral.example",
    emp_job_title: "HR Business Partner",
    emp_reports_to_emp_id: "emp_001",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2025-01-15",
    emp_employment_status: "REGULAR",
    emp_site_label: "Cebu IT Park · Tower 3",
  },
  {
    emp_id: "emp_003",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "CEB-2025-032",
    emp_full_name: "Marco Alcantara",
    emp_work_email: "m.alcantara@mactan-coral.example",
    emp_job_title: "Cohort 14 Pod Lead",
    emp_reports_to_emp_id: "emp_001",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2025-05-05",
    emp_employment_status: "REGULAR",
    emp_site_label: "Cebu IT Park · Delivery Floor B",
  },
  {
    emp_id: "emp_004",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "CEB-2026-108",
    emp_full_name: "Katrina Navarro",
    emp_work_email: "k.navarro@mactan-coral.example",
    emp_job_title: "Customer Operations Specialist",
    emp_reports_to_emp_id: "emp_003",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-07-06",
    emp_employment_status: "PROBATIONARY",
    emp_site_label: "Cebu IT Park · Cohort 14 Pod A",
  },
  {
    emp_id: "emp_005",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "CEB-2026-119",
    emp_full_name: "Miguel Ocampo",
    emp_work_email: "m.ocampo@mactan-coral.example",
    emp_job_title: "Technical Support Associate",
    emp_reports_to_emp_id: "emp_003",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-09-14",
    emp_employment_status: "PROBATIONARY",
    emp_site_label: "Mactan Business Park · Pod B",
  },
  {
    emp_id: "emp_006",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "GLB-2026-127",
    emp_full_name: "Hannah Velasquez",
    emp_work_email: "h.velasquez@mactan-coral.example",
    emp_job_title: "US Client Escalations Analyst",
    emp_reports_to_emp_id: "emp_003",
    emp_jurisdiction: "GLOBAL",
    emp_work_timezone: "America/New_York",
    emp_actual_start_date: "2026-10-12",
    emp_employment_status: "PROBATIONARY",
    emp_site_label: "Remote US-East · Cohort 14 Desk",
  },
  {
    emp_id: "emp_007",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_fin_exec",
    emp_ou_materialized_path: "/mactan/finance-exec",
    emp_code: "CEB-2026-112",
    emp_full_name: "David Tanlimco",
    emp_work_email: "d.tanlimco@mactan-coral.example",
    emp_job_title: "Senior Payroll & Tax Accountant",
    emp_reports_to_emp_id: "emp_001",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-07-10",
    emp_employment_status: "PROBATIONARY",
    emp_site_label: "Cebu IT Park · Finance Suite",
  },
  {
    emp_id: "emp_008",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "PRE-2026-201",
    emp_full_name: "Rafael Mendoza",
    emp_work_email: "r.mendoza@mactan-coral.example",
    emp_job_title: "Junior Support Specialist",
    emp_reports_to_emp_id: "emp_003",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-12-14",
    emp_employment_status: "PRE_BOARDING",
    emp_site_label: "Cebu IT Park · Cohort 14 Pod A (Pre-Day 1)",
  },
  {
    emp_id: "emp_009",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_ops_w14",
    emp_ou_materialized_path: "/mactan/operations/cohort-14",
    emp_code: "PRE-2026-204",
    emp_full_name: "Bianca Villanueva",
    emp_work_email: "b.villanueva@mactan-coral.example",
    emp_job_title: "Quality Assurance Associate",
    emp_reports_to_emp_id: "emp_005",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-12-21",
    emp_employment_status: "PRE_BOARDING",
    emp_site_label: "Mactan Business Park · Pod B (Pre-Day 1)",
  },
  {
    emp_id: "emp_010",
    emp_org_id: "org_mactan_coral_01",
    emp_ou_id: "ou_fin_exec",
    emp_ou_materialized_path: "/mactan/finance-exec",
    emp_code: "PRE-2026-209",
    emp_full_name: "Gabriel Lim",
    emp_work_email: "g.lim@mactan-coral.example",
    emp_job_title: "Junior Treasury Analyst",
    emp_reports_to_emp_id: "emp_001",
    emp_jurisdiction: "PH",
    emp_work_timezone: "Asia/Manila",
    emp_actual_start_date: "2026-12-18",
    emp_employment_status: "PRE_BOARDING",
    emp_site_label: "Cebu IT Park · Finance Suite (Pre-Day 1)",
  },
];

/* ============================================================================
 * Document Templates (tpl_) & Employee 201 Documents (doc_)
 * ========================================================================== */

export const SANDBOX_DOCUMENT_TEMPLATES: readonly SandboxDocumentTemplate[] = [
  {
    tpl_id: "tpl_ph_gov_id",
    tpl_code: "PH_GOV_ID",
    tpl_title: "Government ID Verification (PhilSys / UMID)",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "LABOR_DOLE_3Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: false,
    tpl_statutory_citation: "DOLE DO 238-23 · 3-Year Labor Record Baseline",
  },
  {
    tpl_id: "tpl_ph_contract",
    tpl_code: "PH_EMP_CONTRACT",
    tpl_title: "Probationary Employment Agreement & Day-1 Standards",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "CIVIL_CONTRACT_4Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: true,
    tpl_statutory_citation: "RA 8792 Tier-1 E-Sign · Civil Code Art. 1146 (4Y)",
  },
  {
    tpl_id: "tpl_ph_bir_2316",
    tpl_code: "PH_BIR_2316",
    tpl_title: "BIR Form 2316 & Statutory TIN Certificate",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "TAX_BIR_5Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: false,
    tpl_statutory_citation: "BIR RR 5-2014 / NIRC Sec. 235 (5Y Retention)",
  },
  {
    tpl_id: "tpl_ph_sss_ledger",
    tpl_code: "PH_SSS_CONTRIBUTION",
    tpl_title: "SSS / PhilHealth / Pag-IBIG Contribution Ledger",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "SSS_CONTRIBUTION_20Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: false,
    tpl_statutory_citation: "RA 11199 Social Security Act (20Y Contribution Ledger)",
  },
  {
    tpl_id: "tpl_health_peme",
    tpl_code: "HEALTH_PEME",
    tpl_title: "Pre-Employment Medical Exam (PEME) & Fit-to-Work",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "LABOR_DOLE_3Y",
    tpl_is_health_spi: true,
    tpl_requires_notarization: false,
    tpl_requires_esign: false,
    tpl_statutory_citation:
      "RA 10173 Sec. 26(b) Sensitive Personal Information · NPC AO 2019-010",
  },
  {
    tpl_id: "tpl_ph_notarized_bond",
    tpl_code: "PH_NOTARIZED_BOND",
    tpl_title: "Equipment Custody Bond & Special Quitclaim Undertaking",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "CIVIL_CONTRACT_4Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: true,
    tpl_requires_esign: false,
    tpl_statutory_citation:
      "SC A.M. No. 24-10-14-SC Rules on Electronic Notarization (Tier-2 ENF)",
  },
  {
    tpl_id: "tpl_global_tax_ip",
    tpl_code: "GLOBAL_W8_IP_NDA",
    tpl_title: "Global Tax Declaration (W-8BEN / W-9) & IP Assignment",
    tpl_jurisdiction: "GLOBAL",
    tpl_retention_class: "TAX_BIR_5Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: true,
    tpl_statutory_citation: "Cross-Border Tax & RA 8792 Electronic Execution",
  },
  {
    tpl_id: "tpl_ph_nbi",
    tpl_code: "PH_NBI_CLEARANCE",
    tpl_title: "NBI Background Clearance Certificate",
    tpl_jurisdiction: "PH",
    tpl_retention_class: "LABOR_DOLE_3Y",
    tpl_is_health_spi: false,
    tpl_requires_notarization: false,
    tpl_requires_esign: false,
    tpl_statutory_citation: "Pre-Employment Screening · 3Y DOLE Baseline",
  },
];

export const INITIAL_SANDBOX_DOCUMENTS: readonly SandboxEmployeeDocument[] = [
  {
    doc_id: "doc_001",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_004",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_bir_2316",
    doc_tpl_code: "PH_BIR_2316",
    doc_title: "BIR Form 2316 & Statutory TIN Certificate",
    doc_jurisdiction: "PH",
    doc_status: "SUBMITTED",
    doc_retention_class: "TAX_BIR_5Y",
    doc_retention_until: "2031-12-31",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-12-05 14:20 PHT",
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:9c21b4f8…0e4a",
    doc_masked_ref: "BIR-MASK-108",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_002",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_004",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_health_peme",
    doc_tpl_code: "HEALTH_PEME",
    doc_title: "Pre-Employment Medical Exam (PEME) — Fit-to-Work",
    doc_jurisdiction: "PH",
    doc_status: "VERIFIED",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2029-07-06",
    doc_is_health_spi: true,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-07-01 09:10 PHT",
    doc_verified_by_emp_id: "emp_002",
    doc_verified_by_name: "Clarissa Bautista (AAL2)",
    doc_verified_at: "2026-07-02 11:04 PHT",
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:41f0c82e…77ab",
    doc_masked_ref: "PEME-VAULT-108",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_003",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_005",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_nbi",
    doc_tpl_code: "PH_NBI_CLEARANCE",
    doc_title: "NBI Background Clearance Certificate",
    doc_jurisdiction: "PH",
    doc_status: "NEEDS_RESUBMISSION",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2029-09-14",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason:
      "Uploaded scan clipped the NBI dry seal and QR code corner. Re-upload full-page color PDF.",
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-12-02 18:45 PHT",
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:6b82d110…39d2",
    doc_masked_ref: "NBI-MASK-119",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_004",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_005",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_sss_ledger",
    doc_tpl_code: "PH_SSS_CONTRIBUTION",
    doc_title: "SSS / PhilHealth / Pag-IBIG Contribution Ledger",
    doc_jurisdiction: "PH",
    doc_status: "WAIVED",
    doc_retention_class: "SSS_CONTRIBUTION_20Y",
    doc_retention_until: "2046-09-14",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: 11,
    doc_submitted_at: null,
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:pending-upload",
    doc_masked_ref: "SSS-WAIV-119",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_005",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_005",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_health_peme",
    doc_tpl_code: "HEALTH_PEME",
    doc_title: "Pre-Employment Medical Exam (PEME) — Clinic Certificate",
    doc_jurisdiction: "PH",
    doc_status: "SUBMITTED",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2029-09-14",
    doc_is_health_spi: true,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-12-06 10:05 PHT",
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:14e7aa09…8c51",
    doc_masked_ref: "PEME-VAULT-119",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_006",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_006",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_global_tax_ip",
    doc_tpl_code: "GLOBAL_W8_IP_NDA",
    doc_title: "Global Tax Declaration (W-8BEN) & IP Assignment",
    doc_jurisdiction: "GLOBAL",
    doc_status: "VERIFIED",
    doc_retention_class: "TAX_BIR_5Y",
    doc_retention_until: "2031-10-12",
    doc_is_health_spi: false,
    doc_legal_hold_active: true,
    doc_legal_hold_reason:
      "Active client IP audit preservation hold (Ref: AUD-2026-Q4).",
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-10-10 20:15 PHT",
    doc_verified_by_emp_id: "emp_002",
    doc_verified_by_name: "Clarissa Bautista",
    doc_verified_at: "2026-10-11 08:30 PHT",
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:7d90fe31…a10c",
    doc_masked_ref: "GLB-TAX-127",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_007",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_004",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_notarized_bond",
    doc_tpl_code: "PH_NOTARIZED_BOND",
    doc_title: "Equipment Custody Bond & Special Quitclaim Undertaking",
    doc_jurisdiction: "PH",
    doc_status: "PENDING",
    doc_retention_class: "CIVIL_CONTRACT_4Y",
    doc_retention_until: "2030-07-06",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: true,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: null,
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:awaiting-enf-seal",
    doc_masked_ref: "ENF-BOND-108",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_008",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_002",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_gov_id",
    doc_tpl_code: "PH_GOV_ID",
    doc_title: "Government ID Renewal Update (PhilSys / UMID)",
    doc_jurisdiction: "PH",
    doc_status: "SUBMITTED",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2029-12-06",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-12-06 16:40 PHT",
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:e51b208f…66fd",
    doc_masked_ref: "ID-MASK-014",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_009",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_001",
    doc_ou_id: "ou_fin_exec",
    doc_ou_materialized_path: "/mactan/finance-exec",
    doc_tpl_id: "tpl_ph_contract",
    doc_tpl_code: "PH_EMP_CONTRACT",
    doc_title: "Executive Confidentiality Addendum (Annual Renewal)",
    doc_jurisdiction: "PH",
    doc_status: "SUBMITTED",
    doc_retention_class: "CIVIL_CONTRACT_4Y",
    doc_retention_until: "2030-12-01",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-12-04 11:15 PHT",
    doc_verified_by_emp_id: null,
    doc_verified_by_name: null,
    doc_verified_at: null,
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:30ad8c12…f21b",
    doc_masked_ref: "EXEC-NDA-001",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_010",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_007",
    doc_ou_id: "ou_fin_exec",
    doc_ou_materialized_path: "/mactan/finance-exec",
    doc_tpl_id: "tpl_health_peme",
    doc_tpl_code: "HEALTH_PEME",
    doc_title: "Pre-Employment Medical Exam (PEME) — Finance Suite",
    doc_jurisdiction: "PH",
    doc_status: "VERIFIED",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2029-07-10",
    doc_is_health_spi: true,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2026-07-05 15:00 PHT",
    doc_verified_by_emp_id: "emp_001",
    doc_verified_by_name: "Elena Soriano (AAL2)",
    doc_verified_at: "2026-07-06 09:42 PHT",
    doc_disposed_at: null,
    doc_sha256_preview: "sha256:98ce4120…4c70",
    doc_masked_ref: "PEME-VAULT-112",
    doc_enf_qr_archived: false,
  },
  {
    doc_id: "doc_011",
    doc_org_id: "org_mactan_coral_01",
    doc_emp_id: "emp_003",
    doc_ou_id: "ou_ops_w14",
    doc_ou_materialized_path: "/mactan/operations/cohort-14",
    doc_tpl_id: "tpl_ph_nbi",
    doc_tpl_code: "PH_NBI_CLEARANCE",
    doc_title: "Prior-Term Background Clearance (Expired 3Y Schedule)",
    doc_jurisdiction: "PH",
    doc_status: "DISPOSED",
    doc_retention_class: "LABOR_DOLE_3Y",
    doc_retention_until: "2026-11-30",
    doc_is_health_spi: false,
    doc_legal_hold_active: false,
    doc_legal_hold_reason: null,
    doc_requires_notarization: false,
    doc_rejection_reason: null,
    doc_waiver_days_remaining: null,
    doc_submitted_at: "2023-11-28 10:00 PHT",
    doc_verified_by_emp_id: "emp_002",
    doc_verified_by_name: "Clarissa Bautista",
    doc_verified_at: "2023-11-29 14:15 PHT",
    doc_disposed_at: "2026-12-01 00:05 PHT",
    doc_sha256_preview: "sha256:purged-crypto-shred",
    doc_masked_ref: "NBI-DISP-032",
    doc_enf_qr_archived: false,
  },
];

/* ============================================================================
 * Tier-1 RA 8792 & Tier-2 SC ENF Envelopes (esg_)
 * ========================================================================== */

export const INITIAL_ESIGN_ENVELOPES: readonly SandboxEsignEnvelope[] = [
  {
    esg_id: "esg_tier1_001",
    esg_doc_id: "doc_001",
    esg_emp_id: "emp_004",
    esg_title: "Probationary Standards & Data Privacy Acknowledgment (Cohort 14)",
    esg_tier: "TIER_1_RA8792",
    esg_sha256_hash:
      "8f4e2a91c0d76b3e19a4c57e22f891b0a6e43d18c77f9021b54a8e3d1109cf4a",
    esg_statutory_basis:
      "RA 8792 Electronic Commerce Act + NPC Advisory 2025-02 Affirmative Consent",
    esg_consent_checked_initial: false,
    esg_signed: false,
    esg_signed_at: null,
    esg_enf_accredited_providers: [],
    esg_qr_sealed_pdfa_ref: null,
  },
  {
    esg_id: "esg_tier2_002",
    esg_doc_id: "doc_007",
    esg_emp_id: "emp_004",
    esg_title: "Equipment Custody Bond & Special Quitclaim Undertaking",
    esg_tier: "TIER_2_SC_ENF",
    esg_sha256_hash:
      "3d91f7a44e8c12095b3d4a71c6ef2089d11a6c5e084b293f17d8a4c6e5012b7c",
    esg_statutory_basis:
      "SC A.M. No. 24-10-14-SC (Rules on Electronic Notarization — ENF Handoff Required)",
    esg_consent_checked_initial: false,
    esg_signed: false,
    esg_signed_at: null,
    esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
    esg_qr_sealed_pdfa_ref: null,
  },
];

/* ============================================================================
 * Break Policies, Shifts, Live Presence & Break Events (pol_, shf_, att_, brk_)
 * ========================================================================== */

export const SANDBOX_BREAK_POLICIES: readonly SandboxBreakPolicy[] = [
  {
    pol_id: "pol_ph_bpo_standard",
    pol_org_id: "org_mactan_coral_01",
    pol_name: "PH Labor Code Art. 85/86 Standard Shift Policy",
    pol_short_break_mins: 15,
    pol_short_break_count: 2,
    pol_meal_regular_mins: 60,
    pol_meal_min_legal_mins: 20,
    pol_meal_max_offset_mins: 300,
    pol_nsd_start_hour: 22,
    pol_nsd_end_hour: 6,
    pol_statutory_basis:
      "Labor Code Art. 85, Art. 86 (NSD 22:00–06:00) & IRR Book III Rule I Sec. 7",
  },
];

export const SANDBOX_SHIFTS: readonly SandboxShiftAssignment[] = [
  {
    shf_id: "shf_001",
    shf_emp_id: "emp_001",
    shf_label: "Manila Executive Day",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "09:00",
    shf_end_local: "18:00",
    shf_duration_mins: 540,
    shf_is_overnight: false,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_002",
    shf_emp_id: "emp_002",
    shf_label: "Cebu HRBP Day",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "08:00",
    shf_end_local: "17:00",
    shf_duration_mins: 540,
    shf_is_overnight: false,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_003",
    shf_emp_id: "emp_003",
    shf_label: "Cohort 14 Night Ops",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "22:00",
    shf_end_local: "07:00",
    shf_duration_mins: 540,
    shf_is_overnight: true,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_004",
    shf_emp_id: "emp_004",
    shf_label: "Cohort 14 Night Ops",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "22:00",
    shf_end_local: "07:00",
    shf_duration_mins: 540,
    shf_is_overnight: true,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_005",
    shf_emp_id: "emp_005",
    shf_label: "Cohort 14 Night Ops",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "22:00",
    shf_end_local: "07:00",
    shf_duration_mins: 540,
    shf_is_overnight: true,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_006",
    shf_emp_id: "emp_006",
    shf_label: "US-East Escalations",
    shf_iana_timezone: "America/New_York",
    shf_start_local: "09:00",
    shf_end_local: "18:00",
    shf_duration_mins: 540,
    shf_is_overnight: false,
    shf_pol_id: "pol_ph_bpo_standard",
  },
  {
    shf_id: "shf_007",
    shf_emp_id: "emp_007",
    shf_label: "Cebu Finance Day",
    shf_iana_timezone: "Asia/Manila",
    shf_start_local: "09:00",
    shf_end_local: "18:00",
    shf_duration_mins: 540,
    shf_is_overnight: false,
    shf_pol_id: "pol_ph_bpo_standard",
  },
];

export const INITIAL_ATTENDANCE_RECORDS: readonly SandboxAttendanceRecord[] = [
  {
    att_id: "att_001",
    att_emp_id: "emp_001",
    att_ou_id: "ou_fin_exec",
    att_ou_materialized_path: "/mactan/finance-exec",
    att_shf_id: "shf_001",
    att_presence_status: "OFF_SHIFT",
    att_clock_in_local: null,
    att_expected_return_local: null,
    att_active_brk_type: null,
    att_break_elapsed_mins: 0,
    att_break_limit_mins: 0,
    att_overbreak_mins: 0,
    att_operational_note: "Scheduled 09:00 Asia/Manila",
  },
  {
    att_id: "att_002",
    att_emp_id: "emp_002",
    att_ou_id: "ou_ops_w14",
    att_ou_materialized_path: "/mactan/operations/cohort-14",
    att_shf_id: "shf_002",
    att_presence_status: "OFF_SHIFT",
    att_clock_in_local: null,
    att_expected_return_local: null,
    att_active_brk_type: null,
    att_break_elapsed_mins: 0,
    att_break_limit_mins: 0,
    att_overbreak_mins: 0,
    att_operational_note: "Scheduled 08:00 Asia/Manila",
  },
  {
    att_id: "att_003",
    att_emp_id: "emp_003",
    att_ou_id: "ou_ops_w14",
    att_ou_materialized_path: "/mactan/operations/cohort-14",
    att_shf_id: "shf_003",
    att_presence_status: "WORKING",
    att_clock_in_local: "21:58",
    att_expected_return_local: null,
    att_active_brk_type: null,
    att_break_elapsed_mins: 0,
    att_break_limit_mins: 0,
    att_overbreak_mins: 0,
    att_operational_note: "Active on floor · Break 1 completed (14m)",
  },
  {
    att_id: "att_004",
    att_emp_id: "emp_004",
    att_ou_id: "ou_ops_w14",
    att_ou_materialized_path: "/mactan/operations/cohort-14",
    att_shf_id: "shf_004",
    att_presence_status: "WORKING",
    att_clock_in_local: "22:00",
    att_expected_return_local: null,
    att_active_brk_type: null,
    att_break_elapsed_mins: 0,
    att_break_limit_mins: 0,
    att_overbreak_mins: 0,
    att_operational_note: "Active on queue · Next meal before 03:00 PHT (5h cap)",
  },
  {
    att_id: "att_005",
    att_emp_id: "emp_005",
    att_ou_id: "ou_ops_w14",
    att_ou_materialized_path: "/mactan/operations/cohort-14",
    att_shf_id: "shf_005",
    att_presence_status: "ON_SHORT_BREAK",
    att_clock_in_local: "21:59",
    att_expected_return_local: "01:20",
    att_active_brk_type: "SHORT_BREAK_PAID",
    att_break_elapsed_mins: 10,
    att_break_limit_mins: 15,
    att_overbreak_mins: 0,
    att_operational_note: "15m paid rest break (compensable per IRR Sec. 7)",
  },
  {
    att_id: "att_006",
    att_emp_id: "emp_006",
    att_ou_id: "ou_ops_w14",
    att_ou_materialized_path: "/mactan/operations/cohort-14",
    att_shf_id: "shf_006",
    att_presence_status: "OVERBREAK",
    att_clock_in_local: "09:00",
    att_expected_return_local: "12:15",
    att_active_brk_type: "SHORT_BREAK_PAID",
    att_break_elapsed_mins: 19,
    att_break_limit_mins: 15,
    att_overbreak_mins: 4,
    att_operational_note:
      "Paid rest break exceeded by +4m · Alert logged (non-deductible from wages)",
  },
  {
    att_id: "att_007",
    att_emp_id: "emp_007",
    att_ou_id: "ou_fin_exec",
    att_ou_materialized_path: "/mactan/finance-exec",
    att_shf_id: "shf_007",
    att_presence_status: "ON_MEAL_BREAK",
    att_clock_in_local: "09:00",
    att_expected_return_local: "13:00",
    att_active_brk_type: "MEAL_REGULAR_UNPAID",
    att_break_elapsed_mins: 24,
    att_break_limit_mins: 60,
    att_overbreak_mins: 0,
    att_operational_note: "60m duty-free unpaid meal break (Labor Code Art. 85)",
  },
];

export const INITIAL_BREAK_EVENTS: readonly SandboxBreakEvent[] = [
  {
    brk_id: "brk_001",
    brk_att_id: "att_005",
    brk_emp_id: "emp_005",
    brk_type: "SHORT_BREAK_PAID",
    brk_is_paid: true,
    brk_started_local: "01:05",
    brk_expected_end_local: "01:20",
    brk_duration_mins: 15,
    brk_overbreak_alert: false,
    brk_sec7_exception_reason: null,
  },
  {
    brk_id: "brk_002",
    brk_att_id: "att_006",
    brk_emp_id: "emp_006",
    brk_type: "SHORT_BREAK_PAID",
    brk_is_paid: true,
    brk_started_local: "12:00",
    brk_expected_end_local: "12:15",
    brk_duration_mins: 19,
    brk_overbreak_alert: true,
    brk_sec7_exception_reason: null,
  },
  {
    brk_id: "brk_003",
    brk_att_id: "att_007",
    brk_emp_id: "emp_007",
    brk_type: "MEAL_REGULAR_UNPAID",
    brk_is_paid: false,
    brk_started_local: "12:00",
    brk_expected_end_local: "13:00",
    brk_duration_mins: 60,
    brk_overbreak_alert: false,
    brk_sec7_exception_reason: null,
  },
];

/* ============================================================================
 * Unified Probation Plans (ppl_) & Milestones (evl_)
 * ========================================================================== */

export const INITIAL_PROBATION_PLANS: readonly SandboxProbationPlan[] = [
  {
    ppl_id: "ppl_001",
    ppl_emp_id: "emp_004",
    ppl_ou_id: "ou_ops_w14",
    ppl_ou_materialized_path: "/mactan/operations/cohort-14",
    ppl_track_code: "PH_1_5_6",
    ppl_track_label: "PH 1-5-6 Statutory Track (Days 30, 150, 170)",
    ppl_start_date: "2026-07-06",
    ppl_statutory_ceiling_days: 180,
    ppl_statutory_ceiling_date: "2027-01-02",
    ppl_current_day: 154,
    ppl_locked_at: "2026-07-06 08:12 PHT",
    ppl_locked_sha256: "sha256:f29a841e0b6c…d401",
    ppl_locked_criteria_json: {
      rubricVersion: "PH-OPS-2026.2",
      passingScorePercent: 85,
      statutoryBasis:
        "Labor Code Art. 296 — Reasonable standards communicated at time of engagement",
      standardsCommunicatedOnDay1: true,
      items: [
        {
          criterionCode: "CSAT_QUALITY",
          domain: "Quality Assurance & Accuracy",
          targetMetric: ">= 90% QA audit score across trailing 60 days",
          weightPercent: 40,
        },
        {
          criterionCode: "SLA_ADHERENCE",
          domain: "Queue & Schedule Adherence",
          targetMetric: ">= 95% shift & break compliance with zero unexcused NCNS",
          weightPercent: 30,
        },
        {
          criterionCode: "PRIVACY_SEC",
          domain: "Data Privacy & RA 10173 Handling",
          targetMetric: "Zero unauthorized PII disclosures or security infractions",
          weightPercent: 30,
        },
      ],
    },
    ppl_extension_requested: false,
    ppl_bilateral_consent_signed: false,
  },
  {
    ppl_id: "ppl_002",
    ppl_emp_id: "emp_005",
    ppl_ou_id: "ou_ops_w14",
    ppl_ou_materialized_path: "/mactan/operations/cohort-14",
    ppl_track_code: "PH_3_5",
    ppl_track_label: "PH 3-5 Standard Track (Days 90, 150)",
    ppl_start_date: "2026-09-14",
    ppl_statutory_ceiling_days: 180,
    ppl_statutory_ceiling_date: "2027-03-13",
    ppl_current_day: 84,
    ppl_locked_at: "2026-09-14 08:05 PHT",
    ppl_locked_sha256: "sha256:77bc310a5e9d…81c4",
    ppl_locked_criteria_json: {
      rubricVersion: "PH-TECH-2026.1",
      passingScorePercent: 82,
      statutoryBasis:
        "Labor Code Art. 296 — Reasonable standards communicated at time of engagement",
      standardsCommunicatedOnDay1: true,
      items: [
        {
          criterionCode: "FIRST_CONTACT",
          domain: "First-Contact Resolution",
          targetMetric: ">= 82% technical ticket resolution without escalation",
          weightPercent: 45,
        },
        {
          criterionCode: "RUNBOOK_COMP",
          domain: "Runbook & Ticket Documentation",
          targetMetric: "100% structured incident notes logged within SLA",
          weightPercent: 30,
        },
        {
          criterionCode: "TEAM_ATTEND",
          domain: "Shift Reliability & Handoff",
          targetMetric: ">= 95% punctual clock-in and clean shift handoff",
          weightPercent: 25,
        },
      ],
    },
    ppl_extension_requested: false,
    ppl_bilateral_consent_signed: false,
  },
  {
    ppl_id: "ppl_003",
    ppl_emp_id: "emp_006",
    ppl_ou_id: "ou_ops_w14",
    ppl_ou_materialized_path: "/mactan/operations/cohort-14",
    ppl_track_code: "GLOBAL_30_60_90",
    ppl_track_label: "Global 30-60-90 Track (Days 30, 60, 90)",
    ppl_start_date: "2026-10-12",
    ppl_statutory_ceiling_days: 90,
    ppl_statutory_ceiling_date: "2027-01-10",
    ppl_current_day: 56,
    ppl_locked_at: "2026-10-12 09:00 EST",
    ppl_locked_sha256: "sha256:a18e44c90f2b…5e90",
    ppl_locked_criteria_json: {
      rubricVersion: "GLB-ESC-2026.3",
      passingScorePercent: 85,
      statutoryBasis:
        "Signed Day-1 Performance Standards Rubric (Immutable Audit Snapshot)",
      standardsCommunicatedOnDay1: true,
      items: [
        {
          criterionCode: "ESCALATION_SLA",
          domain: "Priority Escalation Turnaround",
          targetMetric: "Median response under 12 minutes for P1 client tickets",
          weightPercent: 50,
        },
        {
          criterionCode: "CLIENT_CSAT",
          domain: "Enterprise Account Satisfaction",
          targetMetric: ">= 4.6 / 5.0 post-resolution rating",
          weightPercent: 30,
        },
        {
          criterionCode: "CROSS_TZ_SYNC",
          domain: "Cross-Timezone Knowledge Transfer",
          targetMetric: "Complete US-East to Cebu handoff briefs daily",
          weightPercent: 20,
        },
      ],
    },
    ppl_extension_requested: false,
    ppl_bilateral_consent_signed: false,
  },
  {
    ppl_id: "ppl_004",
    ppl_emp_id: "emp_007",
    ppl_ou_id: "ou_fin_exec",
    ppl_ou_materialized_path: "/mactan/finance-exec",
    ppl_track_code: "PH_1_5_6",
    ppl_track_label: "PH 1-5-6 Statutory Track (Days 30, 150, 170)",
    ppl_start_date: "2026-07-10",
    ppl_statutory_ceiling_days: 180,
    ppl_statutory_ceiling_date: "2027-01-06",
    ppl_current_day: 150,
    ppl_locked_at: "2026-07-10 08:55 PHT",
    ppl_locked_sha256: "sha256:c40b19e82a7f…11e8",
    ppl_locked_criteria_json: {
      rubricVersion: "PH-FIN-2026.1",
      passingScorePercent: 90,
      statutoryBasis:
        "Labor Code Art. 296 — Reasonable standards communicated at time of engagement",
      standardsCommunicatedOnDay1: true,
      items: [
        {
          criterionCode: "PAYROLL_ZERO_ERR",
          domain: "Payroll & Statutory Remittance Accuracy",
          targetMetric: ">= 99.5% reconciliation accuracy across BIR/SSS/PhilHealth",
          weightPercent: 50,
        },
        {
          criterionCode: "CLOSE_TIMELINESS",
          domain: "Monthly Close Timeliness",
          targetMetric: "Books closed by business day 5 with variance memos",
          weightPercent: 30,
        },
        {
          criterionCode: "CTRL_COMPLIANCE",
          domain: "Dual-Control Approval Compliance",
          targetMetric: "100% adherence to anti-self-approval finance controls",
          weightPercent: 20,
        },
      ],
    },
    ppl_extension_requested: false,
    ppl_bilateral_consent_signed: false,
  },
];

export const SANDBOX_PROBATION_MILESTONES: readonly SandboxProbationMilestone[] = [
  // emp_004 (PH_1_5_6)
  {
    evl_id: "evl_001",
    evl_ppl_id: "ppl_001",
    evl_day_offset: 30,
    evl_due_date: "2026-08-05",
    evl_kind: "CHECK_IN",
    evl_title: "Day-30 Onboarding & Calibration Check-In",
    evl_status: "COMPLETED",
    evl_reviewer_label: "Pod Lead (Marco Alcantara)",
    evl_summary: "Initial QA calibration 92%; zero attendance issues.",
  },
  {
    evl_id: "evl_002",
    evl_ppl_id: "ppl_001",
    evl_day_offset: 150,
    evl_due_date: "2026-12-03",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-150 Formal Regularization Evaluation",
    evl_status: "ACTION_REQUIRED",
    evl_reviewer_label: "Pod Lead + Scoped HRBP",
    evl_summary:
      "Anti-inaction alert triggered: formal notice required 30 days prior to Day-180 statutory ceiling.",
  },
  {
    evl_id: "evl_003",
    evl_ppl_id: "ppl_001",
    evl_day_offset: 170,
    evl_due_date: "2026-12-23",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-170 Final Regularization / Decision Sign-Off",
    evl_status: "DUE_SOON",
    evl_reviewer_label: "Org Owner / Scoped HRBP",
    evl_summary: "Final written notice window ahead of Jan 2, 2027 Day-180 ceiling.",
  },
  // emp_005 (PH_3_5)
  {
    evl_id: "evl_004",
    evl_ppl_id: "ppl_002",
    evl_day_offset: 90,
    evl_due_date: "2026-12-13",
    evl_kind: "CHECK_IN",
    evl_title: "Day-90 Mid-Probation Coaching Check-In",
    evl_status: "DUE_SOON",
    evl_reviewer_label: "Pod Lead (Marco Alcantara)",
    evl_summary: "Due in 6 days; review FCR metrics and runbook completion.",
  },
  {
    evl_id: "evl_005",
    evl_ppl_id: "ppl_002",
    evl_day_offset: 150,
    evl_due_date: "2027-02-11",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-150 Formal Regularization Evaluation",
    evl_status: "UPCOMING",
    evl_reviewer_label: "Pod Lead + Scoped HRBP",
    evl_summary: "Formal scoring against locked Day-1 rubric.",
  },
  // emp_006 (GLOBAL_30_60_90)
  {
    evl_id: "evl_006",
    evl_ppl_id: "ppl_003",
    evl_day_offset: 30,
    evl_due_date: "2026-11-11",
    evl_kind: "CHECK_IN",
    evl_title: "Day-30 Ramp Check-In",
    evl_status: "COMPLETED",
    evl_reviewer_label: "Pod Lead (Marco Alcantara)",
    evl_summary: "Completed US-East shadowing and runbook certification.",
  },
  {
    evl_id: "evl_007",
    evl_ppl_id: "ppl_003",
    evl_day_offset: 60,
    evl_due_date: "2026-12-11",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-60 Formal Performance Review",
    evl_status: "DUE_SOON",
    evl_reviewer_label: "Pod Lead + Scoped HRBP",
    evl_summary: "Formal scorecard due in 4 days.",
  },
  {
    evl_id: "evl_008",
    evl_ppl_id: "ppl_003",
    evl_day_offset: 90,
    evl_due_date: "2027-01-10",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-90 Final Probation Confirmation",
    evl_status: "UPCOMING",
    evl_reviewer_label: "Scoped HRBP",
    evl_summary: "Final global confirmation milestone.",
  },
  // emp_007 (PH_1_5_6 in Finance & Executive OU)
  {
    evl_id: "evl_009",
    evl_ppl_id: "ppl_004",
    evl_day_offset: 30,
    evl_due_date: "2026-08-09",
    evl_kind: "CHECK_IN",
    evl_title: "Day-30 Statutory Close Check-In",
    evl_status: "COMPLETED",
    evl_reviewer_label: "Org Owner (Elena Soriano)",
    evl_summary: "Reconciled July BIR & SSS schedules with zero variance.",
  },
  {
    evl_id: "evl_010",
    evl_ppl_id: "ppl_004",
    evl_day_offset: 150,
    evl_due_date: "2026-12-07",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-150 Formal Regularization Evaluation",
    evl_status: "ACTION_REQUIRED",
    evl_reviewer_label: "Org Owner (Elena Soriano)",
    evl_summary:
      "Reached Day 150 today — 30 days remaining before Jan 6, 2027 auto-regularization ceiling.",
  },
  {
    evl_id: "evl_011",
    evl_ppl_id: "ppl_004",
    evl_day_offset: 170,
    evl_due_date: "2026-12-27",
    evl_kind: "FORMAL_EVALUATION",
    evl_title: "Day-170 Final Regularization Sign-Off",
    evl_status: "UPCOMING",
    evl_reviewer_label: "Org Owner (Elena Soriano)",
    evl_summary: "Executive sign-off ahead of Day-180 statutory cutoff.",
  },
];

export const INITIAL_OUTBOUND_LOG: readonly SimulatedOutboundLogEntry[] = [
  {
    id: "log_seed_001",
    timestamp: "01:12:04 PHT",
    channel: "AUDIT",
    eventKey: "probation.day150_anti_inaction.alert",
    actorGroup: "ORG_OWNER",
    actorName: "Policy Scheduler",
    summary:
      "Day-150 anti-inaction alert flagged for CEB-2026-108 (Day 154) and CEB-2026-112 (Day 150).",
    detail: "30-day statutory buffer prior to 180-day auto-regularization ceiling.",
  },
  {
    id: "log_seed_002",
    timestamp: "01:14:22 PHT",
    channel: "WEBHOOK",
    eventKey: "attendance.paid_break.overbreak_alert",
    actorGroup: "PEOPLE_MANAGER",
    actorName: "Live Presence Engine",
    summary:
      "GLB-2026-127 exceeded 15m SHORT_BREAK_PAID by +4m (non-deductible alert dispatched).",
    detail:
      "Labor Code IRR Book III Rule I Sec. 7: wage deduction blocked; coaching log created.",
  },
];

export const INITIAL_ORG_OWNERS: readonly SandboxOrgOwnerMember[] = [
  {
    owner_id: "own_001",
    emp_id: "emp_001",
    full_name: "Elena Soriano",
    work_email: "e.soriano@mactan-coral.example",
    job_title: "Managing Director",
    aal2_mfa_verified: true,
    added_at: "2024-02-01 09:00 PHT",
  },
];

export const BACKUP_ORG_OWNER_CANDIDATE: SandboxOrgOwnerMember = {
  owner_id: "own_002",
  emp_id: "emp_002",
  full_name: "Clarissa Bautista",
  work_email: "c.bautista@mactan-coral.example",
  job_title: "HR Business Partner",
  aal2_mfa_verified: true,
  added_at: "2026-12-07 01:15 PHT",
};

export const SANDBOX_DOMAIN_LOCK: SandboxDomainLock = {
  domain: `${SANDBOX_ORG.org_slug}.example`,
  txtHost: `_verification.${SANDBOX_ORG.org_slug}.example`,
  txtValue: "loombrace-domain-verify=mc-9f4e2a8c1b70",
  status: "VERIFIED",
  lockedAt: "2026-11-18 14:22 PHT",
};

export const INITIAL_PREBOARDING_CANDIDATES: readonly SandboxPreboardingCandidate[] =
  [
    {
      cand_id: "cand_001",
      cand_emp_id: "emp_008",
      cand_ou_id: "ou_ops_w14",
      cand_ou_materialized_path: "/mactan/operations/cohort-14",
      cand_legal_name: "Rafael Mendoza",
      cand_job_title: "Junior Support Specialist",
      cand_manager_emp_id: "emp_003",
      cand_start_date: "2026-12-14",
      cand_suggested_email: "r.mendoza@mactan-coral.example",
      cand_checklist_completed: 4,
      cand_checklist_total: 7,
      cand_gov_id_ready: true,
      cand_peme_ready: false,
      cand_packet_signed: false,
      cand_stage: "PRE_BOARDING",
      cand_it_ticket_ref: null,
      cand_sessions_revoked: false,
    },
    {
      cand_id: "cand_002",
      cand_emp_id: "emp_009",
      cand_ou_id: "ou_ops_w14",
      cand_ou_materialized_path: "/mactan/operations/cohort-14",
      cand_legal_name: "Bianca Villanueva",
      cand_job_title: "Quality Assurance Associate",
      cand_manager_emp_id: "emp_005",
      cand_start_date: "2026-12-21",
      cand_suggested_email: "b.villanueva@mactan-coral.example",
      cand_checklist_completed: 7,
      cand_checklist_total: 7,
      cand_gov_id_ready: true,
      cand_peme_ready: true,
      cand_packet_signed: true,
      cand_stage: "PRE_BOARDING",
      cand_it_ticket_ref: null,
      cand_sessions_revoked: false,
    },
    {
      cand_id: "cand_003",
      cand_emp_id: "emp_010",
      cand_ou_id: "ou_fin_exec",
      cand_ou_materialized_path: "/mactan/finance-exec",
      cand_legal_name: "Gabriel Lim",
      cand_job_title: "Junior Treasury Analyst",
      cand_manager_emp_id: "emp_001",
      cand_start_date: "2026-12-18",
      cand_suggested_email: "g.lim@mactan-coral.example",
      cand_checklist_completed: 6,
      cand_checklist_total: 7,
      cand_gov_id_ready: true,
      cand_peme_ready: true,
      cand_packet_signed: false,
      cand_stage: "PRE_BOARDING",
      cand_it_ticket_ref: null,
      cand_sessions_revoked: false,
    },
  ];

export const INITIAL_PREBOARDING_PROFILE: PreboardingProfileDraft = {
  legalName: "Rafael Antonio Mendoza",
  preferredName: "Rafa",
  mobileNumber: "+63 917 555 0148",
  cityAddress: "Lahug, Cebu City, Cebu",
  emergencyContactName: "Marisol Mendoza",
  emergencyContactPhone: "+63 917 555 0192",
};

export const INITIAL_PREBOARDING_CHECKLIST: readonly PreboardingChecklistItem[] =
  [
    {
      item_id: "pb_01",
      title: "Personal Profile & Emergency Contact",
      description:
        "Entered once here and automatically populated into your Day-1 contract and consent forms (zero redundant entry).",
      kind: "PROFILE",
      completed: true,
      completedAt: "2026-12-04 10:15 PHT",
      metadataRef: "PROF-2026-201",
      statutoryNote: "WCAG 3.3.7 Single-Entry Profile",
    },
    {
      item_id: "pb_02",
      title: "Government ID Upload (PhilSys / UMID)",
      description:
        "Masked identity document metadata staged for HRBP verification.",
      kind: "DOC_UPLOAD",
      completed: true,
      completedAt: "2026-12-04 10:22 PHT",
      metadataRef: "ID-STAGE-201 · sha256:88a1c3…4f19",
      statutoryNote: "DOLE DO 238-23 · 3Y Baseline",
    },
    {
      item_id: "pb_03",
      title: "BIR TIN & Statutory Registration Numbers",
      description: "SSS, PhilHealth, Pag-IBIG, and TIN metadata verified.",
      kind: "DOC_UPLOAD",
      completed: true,
      completedAt: "2026-12-05 09:40 PHT",
      metadataRef: "TAX-STAGE-201 · sha256:4d19e0…b72a",
      statutoryNote: "BIR RR 5-2014 · 5Y Tax Retention",
    },
    {
      item_id: "pb_04",
      title: "Payroll Disbursement Account Details",
      description: "Encrypted payroll disbursement metadata recorded.",
      kind: "DOC_UPLOAD",
      completed: true,
      completedAt: "2026-12-05 11:05 PHT",
      metadataRef: "PAY-STAGE-201 · Masked Account",
      statutoryNote: "Payroll Onboarding Prerequisite",
    },
    {
      item_id: "pb_05",
      title: "NBI Background Clearance (Metadata Upload)",
      description:
        "Simulate uploading your NBI clearance metadata. Zero files leave browser memory.",
      kind: "DOC_UPLOAD",
      completed: false,
      completedAt: null,
      metadataRef: null,
      statutoryNote: "Pre-Employment Screening · 3Y DOLE",
    },
    {
      item_id: "pb_06",
      title: "Pre-Employment Medical Exam (PEME) Clinic Slip",
      description:
        "Routes directly into the AAL2 MFA-isolated HR vault. Hidden from your team manager (RA 10173 Sec. 26(b)).",
      kind: "PEME_UPLOAD",
      completed: false,
      completedAt: null,
      metadataRef: null,
      statutoryNote: "RA 10173 Sec. 26(b) Health SPI",
    },
    {
      item_id: "pb_07",
      title: "Day-1 Contract & RA 10173 / RA 8792 Packet E-Sign",
      description:
        "Review your auto-populated contract details and affirmatively opt in to execute electronically.",
      kind: "DAY1_ESIGN",
      completed: false,
      completedAt: null,
      metadataRef: null,
      statutoryNote: "RA 8792 + NPC Advisory 2025-02",
    },
  ];

export function getInitialOutboundLogForGroup(
  group: PermissionGroupCode
): SimulatedOutboundLogEntry[] {
  switch (group) {
    case "ORG_OWNER":
      return [...INITIAL_OUTBOUND_LOG];
    case "PEOPLE_ADMIN":
      return [
        {
          id: "log_seed_hr_001",
          timestamp: "01:12:04 PHT",
          channel: "AUDIT",
          eventKey: "probation.day150_anti_inaction.alert",
          actorGroup: "PEOPLE_ADMIN",
          actorName: "Policy Scheduler",
          summary:
            "Day-150 anti-inaction alert flagged for CEB-2026-108 (Operations OU · Day 154).",
          detail:
            "Scoped strictly to /mactan/operations/cohort-14. Finance & Executive alerts excluded.",
        },
        {
          id: "log_seed_hr_002",
          timestamp: "01:14:10 PHT",
          channel: "AUDIT",
          eventKey: "preboarding.queue.ready_for_review",
          actorGroup: "PEOPLE_ADMIN",
          actorName: "Onboarding Engine",
          summary:
            "Bianca Villanueva (Operations OU) completed 7/7 pre-boarding items and awaits Day-1 IT handoff.",
          detail:
            "Outbound IT ticket will strip government IDs and HEALTH_PEME records automatically.",
        },
      ];
    case "PEOPLE_MANAGER":
      return [
        {
          id: "log_seed_mgr_001",
          timestamp: "01:14:22 PHT",
          channel: "WEBHOOK",
          eventKey: "attendance.paid_break.overbreak_alert",
          actorGroup: "PEOPLE_MANAGER",
          actorName: "Live Presence Engine",
          summary:
            "GLB-2026-127 exceeded 15m SHORT_BREAK_PAID by +4m (non-deductible alert dispatched).",
          detail:
            "Labor Code IRR Book III Rule I Sec. 7: wage deduction blocked; coaching log created.",
        },
      ];
    case "EMPLOYEE":
      return [
        {
          id: "log_seed_emp_001",
          timestamp: "22:00:02 PHT",
          channel: "AUDIT",
          eventKey: "attendance.self.clock_in",
          actorGroup: "EMPLOYEE",
          actorName: "Katrina Navarro",
          summary: "Clocked in for Cohort 14 Night Ops (22:00–07:00 Asia/Manila).",
          detail:
            "Shift meal ceiling enforced at 03:00 PHT (300m continuous work limit per Labor Code Art. 85).",
        },
      ];
    case "PRE_BOARDING":
      return [
        {
          id: "log_seed_pb_001",
          timestamp: "01:05:00 PHT",
          channel: "AUDIT",
          eventKey: "preboarding.session.sandboxed",
          actorGroup: "PRE_BOARDING",
          actorName: "Rafael Mendoza",
          summary:
            "Pre-Day 1 onboarding session initialized (4 of 7 checklist items complete).",
          detail:
            "Internal directory, presence, and probation APIs remain blocked (403 Forbidden) until Day-1 promotion.",
        },
      ];
  }
}

export const RETENTION_BADGE_META: Record<
  RetentionClass,
  {
    readonly shortLabel: string;
    readonly fullLabel: string;
    readonly statutoryNote: string;
  }
> = {
  LABOR_DOLE_3Y: {
    shortLabel: "3Y DOLE",
    fullLabel: "3-Year DOLE Labor Baseline",
    statutoryNote: "Labor Code Art. 306 / DOLE DO 238-23",
  },
  CIVIL_CONTRACT_4Y: {
    shortLabel: "4Y Civil",
    fullLabel: "4-Year Civil / Contract Retention",
    statutoryNote: "Civil Code Art. 1146 Injury / Contract Claims",
  },
  TAX_BIR_5Y: {
    shortLabel: "5Y BIR",
    fullLabel: "5-Year BIR Tax Retention",
    statutoryNote: "BIR RR 5-2014 / NIRC Sec. 235",
  },
  SSS_CONTRIBUTION_20Y: {
    shortLabel: "20Y SSS",
    fullLabel: "20-Year SSS Contribution Ledger",
    statutoryNote: "RA 11199 Social Security Prescription Period",
  },
};
