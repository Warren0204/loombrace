/**
 * Typed synthetic fixtures and initial state factory for the production
 * `ORG_OWNER` Workspace Shell & Core Org Structure (`/dashboard`, `/governance`, `/roster`).
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `org_`, `ou_`, `grp_`, `mem_`, `mgs_`, `emp_`, `dmn_`, `ent_`, `pol_`, `shf_`.
 * - Zero hardcoded plan-name checks; capabilities and numeric caps live strictly
 *   in `organization_entitlements` (`ent_`).
 * - Clean low-entropy synthetic identifiers (`emp-001`, `ou-hq`, `grp-owner`)
 *   and RFC 2606 `.example` emails (`@cebuwave.example`) safe for Gitleaks CI.
 * - `emp_job_title` is strictly display-only metadata and never grants access.
 */

import type { Sec7ExceptionCode } from "@/lib/attendance/break-validator";
import {
  SYNTHETIC_DNS_VERIFICATION_VALUE,
  type ComplianceProfileCode,
  type DnsVerificationStatus,
  type OrgEmailPolicyMode,
  type OrgScalePresetCode,
  type SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  rebuildMaterializedPaths,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import type {
  EmployeeLifecycleStatus,
  MembershipStatus,
} from "@/lib/workspace/org-governance";

export type EmploymentType = "REGULAR" | "PROBATIONARY";
export type EntitlementStatus = "TRIAL_ACTIVE" | "ACTIVE" | "PAST_DUE";
export type ShiftPromptMode = "GUIDED" | "STRICT";

export type WorkspaceCapabilityKey =
  | "org.units.manage"
  | "governance.groups.manage"
  | "governance.owners.manage"
  | "governance.scopes.delegate"
  | "roster.staff.manage"
  | "roster.csv.import"
  | "team.floor.view"
  | "attendance.shifts.schedule"
  | "attendance.breaks.monitor"
  | "attendance.dtr.resolve_reports"
  | "attendance.shortened_meal.authorize"
  | "onboarding.readiness.view_reports"
  | "probation.recommendation.submit"
  | "probation.outcome.finalize"
  | "vault.documents.verify"
  | "vault.health_peme.read"
  | "offboarding.revoke.execute"
  | "self.workspace.view"
  | "self.attendance.punch"
  | "self.presence.view_ou"
  | "self.dtr.request_correction"
  | "self.vault.view_own"
  | "self.probation.acknowledge";

export interface WorkspaceCapabilityDescriptor {
  readonly key: WorkspaceCapabilityKey;
  readonly label: string;
  readonly category:
    | "Governance"
    | "Roster"
    | "Attendance"
    | "Compliance"
    | "Self-Service";
}

export const SELF_SERVICE_CAPABILITIES: readonly WorkspaceCapabilityKey[] = [
  "self.workspace.view",
  "self.attendance.punch",
  "self.presence.view_ou",
  "self.dtr.request_correction",
  "self.vault.view_own",
  "self.probation.acknowledge",
] as const;

export const TRIAL_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const PAID_MAX_FILE_BYTES = 10 * 1024 * 1024;

export const WORKSPACE_CAPABILITY_CATALOG: readonly WorkspaceCapabilityDescriptor[] =
  [
    {
      key: "org.units.manage",
      label: "Manage Organization Units",
      category: "Governance",
    },
    {
      key: "governance.groups.manage",
      label: "Create & Edit Security Groups",
      category: "Governance",
    },
    {
      key: "governance.owners.manage",
      label: "Manage Owner Continuity",
      category: "Governance",
    },
    {
      key: "governance.scopes.delegate",
      label: "Delegate OU Scopes",
      category: "Governance",
    },
    {
      key: "roster.staff.manage",
      label: "Manage Active Staff Roster",
      category: "Roster",
    },
    {
      key: "roster.csv.import",
      label: "Run Bulk CSV Imports",
      category: "Roster",
    },
    {
      key: "offboarding.revoke.execute",
      label: "Execute 1-Click Offboarding",
      category: "Roster",
    },
    {
      key: "team.floor.view",
      label: "Access Team Floor",
      category: "Attendance",
    },
    {
      key: "attendance.shifts.schedule",
      label: "Schedule Shifts & Templates",
      category: "Attendance",
    },
    {
      key: "attendance.breaks.monitor",
      label: "Monitor Breaks & Presence",
      category: "Attendance",
    },
    {
      key: "attendance.dtr.resolve_reports",
      label: "Resolve Team DTR Exceptions",
      category: "Attendance",
    },
    {
      key: "attendance.shortened_meal.authorize",
      label: "Authorize Sec. 7 Shortened Meals (HR/Owner)",
      category: "Compliance",
    },
    {
      key: "onboarding.readiness.view_reports",
      label: "View Non-SPI Onboarding Readiness",
      category: "Compliance",
    },
    {
      key: "probation.recommendation.submit",
      label: "Submit Probation Recommendations",
      category: "Compliance",
    },
    {
      key: "probation.outcome.finalize",
      label: "Finalize Statutory Probation Outcomes",
      category: "Compliance",
    },
    {
      key: "vault.documents.verify",
      label: "Verify 201 Documents",
      category: "Compliance",
    },
    {
      key: "vault.health_peme.read",
      label: "Read Isolated PEME Records (AAL2)",
      category: "Compliance",
    },
    {
      key: "self.workspace.view",
      label: "Access My Workspace (/me)",
      category: "Self-Service",
    },
    {
      key: "self.attendance.punch",
      label: "Self-Service Shift Punch & Breaks",
      category: "Self-Service",
    },
    {
      key: "self.presence.view_ou",
      label: "View Department Break Presence",
      category: "Self-Service",
    },
    {
      key: "self.dtr.request_correction",
      label: "Submit Own DTR Correction Requests",
      category: "Self-Service",
    },
    {
      key: "self.vault.view_own",
      label: "View Own 201 Files & Tier-1 E-Sign",
      category: "Self-Service",
    },
    {
      key: "self.probation.acknowledge",
      label: "E-Acknowledge Own Probation Standards",
      category: "Self-Service",
    },
  ] as const;

export interface WorkspaceOrganizationProfile {
  readonly org_id: string;
  readonly org_name: string;
  readonly org_default_timezone: SetupTimezoneId;
  readonly org_compliance_profile: ComplianceProfileCode;
  readonly org_scale_preset: OrgScalePresetCode;
  readonly org_setup_applied: boolean;
}

export interface WorkspaceEmailPolicy {
  readonly pol_email_mode: OrgEmailPolicyMode;
  readonly pol_idle_timeout_minutes: number;
  readonly pol_max_session_hours: number;
  readonly pol_offboarding_kill_switch_enabled: boolean;
}

export interface WorkspaceDomainRecord {
  readonly dmn_hostname: string;
  readonly dmn_txt_host: string;
  readonly dmn_verification_record_value: string;
  readonly dmn_status: DnsVerificationStatus;
  readonly dmn_verification_expiry_hours: number;
}

export interface WorkspaceShiftPolicy {
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
  readonly shf_meal_is_paid: boolean;
  readonly shf_sec7_exception_reason: Sec7ExceptionCode;
  readonly pol_prompt_mode: ShiftPromptMode;
}

export interface WorkspaceEntitlementCapabilities {
  readonly custom_permission_groups: boolean;
  readonly delegated_hrbp_scopes: boolean;
  readonly corporate_domain_lock: boolean;
  readonly bulk_csv_import: boolean;
  readonly offboarding_kill_switch: boolean;
}

export interface WorkspaceEntitlements {
  readonly ent_id: string;
  readonly ent_org_id: string;
  readonly ent_status: EntitlementStatus;
  readonly ent_seat_cap: number;
  readonly ent_max_org_units: number;
  readonly ent_max_file_bytes: number;
  readonly ent_can_use_webhooks: boolean;
  readonly ent_capabilities: WorkspaceEntitlementCapabilities;
}

export interface WorkspacePermissionGroup {
  readonly grp_id: string;
  readonly grp_org_id: string;
  readonly grp_code: string;
  readonly grp_name: string;
  readonly grp_description: string;
  readonly grp_rank: number;
  readonly grp_is_system: boolean;
  readonly grp_capabilities: readonly WorkspaceCapabilityKey[];
}

export interface WorkspaceMembership {
  readonly mem_id: string;
  readonly mem_org_id: string;
  readonly mem_emp_id: string;
  readonly mem_primary_grp_code: string;
  readonly mem_status: MembershipStatus;
  readonly mem_aal2_verified: boolean;
}

export interface WorkspaceMemberGroupScope {
  readonly mgs_id: string;
  readonly mgs_org_id: string;
  readonly mgs_mem_id: string;
  readonly mgs_grp_id: string;
  readonly mgs_ou_id: string;
  readonly mgs_include_children: boolean;
  readonly mgs_granted_by_mem_id: string;
}

export interface WorkspaceEmployee {
  readonly emp_id: string;
  readonly emp_org_id: string;
  readonly emp_code: string;
  readonly emp_legal_full_name: string;
  /** Strictly display-only metadata — never referenced in AuthZ checks. */
  readonly emp_job_title: string;
  readonly emp_email: string;
  readonly emp_ou_id: string;
  readonly emp_reports_to_emp_id: string | null;
  readonly emp_employment_type: EmploymentType;
  readonly emp_lifecycle_status: EmployeeLifecycleStatus;
  readonly is_attendance_tracked: boolean;
}

export interface WorkspaceOrgSnapshot {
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
  readonly sessionRevocationCount: number;
}

export const WORKSPACE_ORG_ID = "org-cebuwave";
export const WORKSPACE_SYNTHETIC_DOMAIN = "cebuwave.example";
export const WORKSPACE_ACTOR_MEM_ID = "mem-001";

export function createInitialOrgUnits(): SetupOrgUnit[] {
  return rebuildMaterializedPaths([
    {
      ou_id: "ou-hq",
      ou_org_id: WORKSPACE_ORG_ID,
      ou_parent_id: null,
      ou_name: "Headquarters",
      ou_slug: "hq",
      ou_is_root: true,
    },
    {
      ou_id: "ou-ops",
      ou_org_id: WORKSPACE_ORG_ID,
      ou_parent_id: "ou-hq",
      ou_name: "Operations Division",
      ou_slug: "operations",
    },
    {
      ou_id: "ou-northstar",
      ou_org_id: WORKSPACE_ORG_ID,
      ou_parent_id: "ou-ops",
      ou_name: "Northstar Account",
      ou_slug: "northstar",
    },
    {
      ou_id: "ou-finance",
      ou_org_id: WORKSPACE_ORG_ID,
      ou_parent_id: "ou-hq",
      ou_name: "Finance & Executive",
      ou_slug: "finance",
    },
    {
      ou_id: "ou-people",
      ou_org_id: WORKSPACE_ORG_ID,
      ou_parent_id: "ou-hq",
      ou_name: "People & Culture",
      ou_slug: "people",
    },
  ]);
}

export function createInitialPermissionGroups(): WorkspacePermissionGroup[] {
  return [
    {
      grp_id: "grp-owner",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "ORG_OWNER",
      grp_name: "Organization Owner",
      grp_description:
        "Full organization governance, continuity protection, billing entitlements, and tenant-wide oversight.",
      grp_rank: 100,
      grp_is_system: true,
      grp_capabilities: [
        "org.units.manage",
        "governance.groups.manage",
        "governance.owners.manage",
        "governance.scopes.delegate",
        "roster.staff.manage",
        "roster.csv.import",
        "offboarding.revoke.execute",
        "team.floor.view",
        "attendance.shifts.schedule",
        "attendance.breaks.monitor",
        "attendance.dtr.resolve_reports",
        "attendance.shortened_meal.authorize",
        "onboarding.readiness.view_reports",
        "probation.recommendation.submit",
        "probation.outcome.finalize",
        "vault.documents.verify",
        "vault.health_peme.read",
        ...SELF_SERVICE_CAPABILITIES,
      ],
    },
    {
      grp_id: "grp-people-admin",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "PEOPLE_ADMIN",
      grp_name: "People Admin (HRBP)",
      grp_description:
        "Scoped or global HR administration covering roster operations, 201 verification, PEME isolation, and offboarding.",
      grp_rank: 80,
      grp_is_system: true,
      grp_capabilities: [
        "roster.staff.manage",
        "roster.csv.import",
        "offboarding.revoke.execute",
        "attendance.shifts.schedule",
        "attendance.breaks.monitor",
        "attendance.dtr.resolve_reports",
        "attendance.shortened_meal.authorize",
        "onboarding.readiness.view_reports",
        "probation.recommendation.submit",
        "probation.outcome.finalize",
        "vault.documents.verify",
        "vault.health_peme.read",
        ...SELF_SERVICE_CAPABILITIES,
      ],
    },
    {
      grp_id: "grp-people-manager",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "PEOPLE_MANAGER",
      grp_name: "People Manager",
      grp_description:
        "Direct and indirect reporting-line supervision for shift coverage, live break alerts, non-SPI readiness, and probation recommendations.",
      grp_rank: 50,
      grp_is_system: true,
      grp_capabilities: [
        "team.floor.view",
        "attendance.shifts.schedule",
        "attendance.breaks.monitor",
        "attendance.dtr.resolve_reports",
        "onboarding.readiness.view_reports",
        "probation.recommendation.submit",
        ...SELF_SERVICE_CAPABILITIES,
      ],
    },
    {
      grp_id: "grp-employee",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "EMPLOYEE",
      grp_name: "Active Employee",
      grp_description:
        "Self-service shift punching, break tracking, personal 201 document copy access, and team presence.",
      grp_rank: 20,
      grp_is_system: true,
      grp_capabilities: [...SELF_SERVICE_CAPABILITIES],
    },
    {
      grp_id: "grp-preboarding",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "PRE_BOARDING",
      grp_name: "Pre-Boarding Candidate",
      grp_description:
        "Sandboxed Pre-Day 1 onboarding checklist access isolated from the internal roster and live shift boards.",
      grp_rank: 10,
      grp_is_system: true,
      grp_capabilities: [],
    },
    {
      grp_id: "grp-shift-scheduler",
      grp_org_id: WORKSPACE_ORG_ID,
      grp_code: "SHIFT_SCHEDULER",
      grp_name: "Shift Scheduler Only",
      grp_description:
        "Custom operational role granted shift scheduling and live break monitoring without 201 vault or governance access.",
      grp_rank: 40,
      grp_is_system: false,
      grp_capabilities: [
        "attendance.shifts.schedule",
        "attendance.breaks.monitor",
        ...SELF_SERVICE_CAPABILITIES,
      ],
    },
  ];
}

export function createInitialEmployees(): WorkspaceEmployee[] {
  return [
    {
      emp_id: "emp-001",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-001",
      emp_legal_full_name: "Elena Reyes",
      emp_job_title: "Chief Executive Officer",
      emp_email: `elena.reyes@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-finance",
      emp_reports_to_emp_id: null,
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: false,
    },
    {
      emp_id: "emp-002",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-002",
      emp_legal_full_name: "Camille Soriano",
      emp_job_title: "Head of People & Culture",
      emp_email: `camille.soriano@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-people",
      emp_reports_to_emp_id: "emp-001",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-003",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-003",
      emp_legal_full_name: "Marco Villanueva",
      emp_job_title: "Unit HR Business Partner",
      emp_email: `marco.villanueva@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-002",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-004",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-004",
      emp_legal_full_name: "Rafael Mendoza",
      emp_job_title: "Operations Division Lead",
      emp_email: `rafael.mendoza@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-001",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-005",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-005",
      emp_legal_full_name: "Clarissa Dizon",
      emp_job_title: "Northstar Pod Lead",
      emp_email: `clarissa.dizon@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-northstar",
      emp_reports_to_emp_id: "emp-004",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-006",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-006",
      emp_legal_full_name: "Jeric Bautista",
      emp_job_title: "Senior Support Specialist",
      emp_email: `jeric.bautista@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-northstar",
      emp_reports_to_emp_id: "emp-005",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-007",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-007",
      emp_legal_full_name: "Bea Navarro",
      emp_job_title: "Workforce Support Associate",
      emp_email: `bea.navarro@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-northstar",
      emp_reports_to_emp_id: "emp-005",
      emp_employment_type: "PROBATIONARY",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-008",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-008",
      emp_legal_full_name: "Ramon Alcaraz",
      emp_job_title: "Queue Operations Specialist",
      emp_email: `ramon.alcaraz@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-004",
      emp_employment_type: "PROBATIONARY",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: true,
    },
    {
      emp_id: "emp-009",
      emp_org_id: WORKSPACE_ORG_ID,
      emp_code: "CW-009",
      emp_legal_full_name: "Liza Evangelista",
      emp_job_title: "Operations Quality Advisor",
      emp_email: `liza.evangelista@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-004",
      emp_employment_type: "REGULAR",
      emp_lifecycle_status: "ACTIVE",
      is_attendance_tracked: false,
    },
  ];
}

export function createInitialMemberships(): WorkspaceMembership[] {
  return [
    {
      mem_id: "mem-001",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-001",
      mem_primary_grp_code: "ORG_OWNER",
      mem_status: "ACTIVE",
      mem_aal2_verified: true,
    },
    {
      mem_id: "mem-002",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-002",
      mem_primary_grp_code: "PEOPLE_ADMIN",
      mem_status: "ACTIVE",
      mem_aal2_verified: true,
    },
    {
      mem_id: "mem-003",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-003",
      mem_primary_grp_code: "PEOPLE_ADMIN",
      mem_status: "ACTIVE",
      mem_aal2_verified: true,
    },
    {
      mem_id: "mem-004",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-004",
      mem_primary_grp_code: "PEOPLE_MANAGER",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
    {
      mem_id: "mem-005",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-005",
      mem_primary_grp_code: "PEOPLE_MANAGER",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
    {
      mem_id: "mem-006",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-006",
      mem_primary_grp_code: "EMPLOYEE",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
    {
      mem_id: "mem-007",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-007",
      mem_primary_grp_code: "EMPLOYEE",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
    {
      mem_id: "mem-008",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-008",
      mem_primary_grp_code: "EMPLOYEE",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
    {
      mem_id: "mem-009",
      mem_org_id: WORKSPACE_ORG_ID,
      mem_emp_id: "emp-009",
      mem_primary_grp_code: "EMPLOYEE",
      mem_status: "ACTIVE",
      mem_aal2_verified: false,
    },
  ];
}

export function createInitialMemberGroupScopes(): WorkspaceMemberGroupScope[] {
  return [
    {
      mgs_id: "mgs-001",
      mgs_org_id: WORKSPACE_ORG_ID,
      mgs_mem_id: "mem-002",
      mgs_grp_id: "grp-people-admin",
      mgs_ou_id: "ou-hq",
      mgs_include_children: true,
      mgs_granted_by_mem_id: WORKSPACE_ACTOR_MEM_ID,
    },
    {
      mgs_id: "mgs-002",
      mgs_org_id: WORKSPACE_ORG_ID,
      mgs_mem_id: "mem-003",
      mgs_grp_id: "grp-people-admin",
      mgs_ou_id: "ou-ops",
      mgs_include_children: true,
      mgs_granted_by_mem_id: WORKSPACE_ACTOR_MEM_ID,
    },
    {
      mgs_id: "mgs-003",
      mgs_org_id: WORKSPACE_ORG_ID,
      mgs_mem_id: "mem-005",
      mgs_grp_id: "grp-shift-scheduler",
      mgs_ou_id: "ou-northstar",
      mgs_include_children: false,
      mgs_granted_by_mem_id: WORKSPACE_ACTOR_MEM_ID,
    },
    {
      mgs_id: "mgs-004",
      mgs_org_id: WORKSPACE_ORG_ID,
      mgs_mem_id: "mem-004",
      mgs_grp_id: "grp-people-manager",
      mgs_ou_id: "ou-ops",
      mgs_include_children: true,
      mgs_granted_by_mem_id: WORKSPACE_ACTOR_MEM_ID,
    },
  ];
}

export function createInitialWorkspaceOrgSnapshot(): WorkspaceOrgSnapshot {
  return {
    organization: {
      org_id: WORKSPACE_ORG_ID,
      org_name: "CebuWave Operations Inc.",
      org_default_timezone: "Asia/Manila",
      org_compliance_profile: "PH_DOLE_RA10173",
      org_scale_preset: "DEPARTMENTAL_SME",
      org_setup_applied: false,
    },
    emailPolicy: {
      pol_email_mode: "PERSONAL_EMAIL_MFA_REQUIRED",
      pol_idle_timeout_minutes: 60,
      pol_max_session_hours: 24,
      pol_offboarding_kill_switch_enabled: true,
    },
    domainRecord: {
      dmn_hostname: WORKSPACE_SYNTHETIC_DOMAIN,
      dmn_txt_host: `_verification.${WORKSPACE_SYNTHETIC_DOMAIN}`,
      dmn_verification_record_value: SYNTHETIC_DNS_VERIFICATION_VALUE,
      dmn_status: "VERIFIED",
      dmn_verification_expiry_hours: 72,
    },
    shiftPolicy: {
      shf_name: "Day Operations Shift",
      shf_start_local: "09:00",
      shf_end_local: "18:00",
      shf_meal_duration_mins: 60,
      shf_meal_start_offset_mins: 240,
      shf_short_break_duration_mins: 15,
      shf_meal_is_paid: false,
      shf_sec7_exception_reason: "NONE",
      pol_prompt_mode: "GUIDED",
    },
    entitlements: {
      ent_id: "ent-cebuwave",
      ent_org_id: WORKSPACE_ORG_ID,
      ent_status: "TRIAL_ACTIVE",
      ent_seat_cap: 50,
      ent_max_org_units: 25,
      ent_max_file_bytes: TRIAL_MAX_FILE_BYTES,
      ent_can_use_webhooks: true,
      ent_capabilities: {
        custom_permission_groups: true,
        delegated_hrbp_scopes: true,
        corporate_domain_lock: true,
        bulk_csv_import: true,
        offboarding_kill_switch: true,
      },
    },
    orgUnits: createInitialOrgUnits(),
    permissionGroups: createInitialPermissionGroups(),
    memberships: createInitialMemberships(),
    memberGroupScopes: createInitialMemberGroupScopes(),
    employees: createInitialEmployees(),
    actorMemId: WORKSPACE_ACTOR_MEM_ID,
    sessionRevocationCount: 0,
  };
}

/**
 * Generates a clean 3-row valid CSV snippet aligned to the current active
 * organization units, active roster codes, and verified corporate domain.
 */
export function buildValidSampleCsv(
  units: readonly SetupOrgUnit[],
  employees: readonly WorkspaceEmployee[],
  domainHostname: string
): string {
  const domain = domainHostname.trim().toLowerCase() || WORKSPACE_SYNTHETIC_DOMAIN;
  const fallbackOu = units[units.length - 1]?.ou_slug ?? units[0]?.ou_slug ?? "hq";
  const primaryOu =
    units.find((u) => u.ou_slug === "northstar")?.ou_slug ??
    units.find((u) => !u.ou_is_root)?.ou_slug ??
    fallbackOu;
  const financeOu =
    units.find((u) => u.ou_slug === "finance")?.ou_slug ?? fallbackOu;

  const activeEmployees = employees.filter(
    (e) => e.emp_lifecycle_status === "ACTIVE"
  );
  const managerCode =
    activeEmployees.find((e) => e.emp_code === "CW-005")?.emp_code ??
    activeEmployees[0]?.emp_code ??
    "";
  const financeManagerCode =
    activeEmployees.find((e) => e.emp_code === "CW-001")?.emp_code ??
    activeEmployees[0]?.emp_code ??
    "";

  // Pick unused CW-1xx numbers so sample CSV can be loaded cleanly even after edits
  const existingCodes = new Set(
    employees.map((e) => e.emp_code.trim().toLowerCase())
  );
  let seq = 101;
  const nextCode = () => {
    while (existingCodes.has(`cw-${seq}`)) {
      seq += 1;
    }
    const code = `CW-${seq}`;
    existingCodes.add(code.toLowerCase());
    seq += 1;
    return code;
  };

  const c1 = nextCode();
  const c2 = nextCode();
  const c3 = nextCode();

  return [
    "employee_code,legal_full_name,job_title,email,ou_code,reports_to_code",
    `${c1},Paolo Lim,Queue Quality Analyst,paolo.lim@${domain},${primaryOu},${managerCode}`,
    `${c2},Trisha Velasco,Operations Support Specialist,trisha.velasco@${domain},${primaryOu},${c1}`,
    `${c3},Miguel Abad,Payroll & Treasury Analyst,miguel.abad@${domain},${financeOu},${financeManagerCode}`,
  ].join("\n");
}

/**
 * Generates an intentionally invalid CSV sample demonstrating atomic rejection
 * across shared inbox, duplicate employee code, unknown OU, and reporting cycle.
 */
export function buildErrorSampleCsv(domainHostname: string): string {
  const domain = domainHostname.trim().toLowerCase() || WORKSPACE_SYNTHETIC_DOMAIN;
  return [
    "employee_code,legal_full_name,job_title,email,ou_code,reports_to_code",
    `CW-001,Duplicate Code Staff,Support Specialist,dup.staff@${domain},hq,`,
    `CW-901,Shared Mailbox Staff,HR Coordinator,hr@${domain},unknown-division,CW-902`,
    `CW-902,Cycle Partner Staff,Team Lead,cycle.partner@external.example,hq,CW-901`,
  ].join("\n");
}
