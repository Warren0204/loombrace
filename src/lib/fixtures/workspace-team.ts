/**
 * Typed synthetic Team Floor fixtures for `/team` (Reporting-Tree Presence,
 * Guardrailed Shift & Break Scheduler, Non-SPI Onboarding Readiness, and
 * Probation Recommendations).
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `sch_`, `shf_`, `brk_`, `onb_`, `ppl_`, `evl_`.
 * - Aligned directly with seeded employees (`emp-001`..`emp-009`) and
 *   `org_units` (`ou-hq`, `ou-ops`, `ou-northstar`, `ou-finance`, `ou-people`)
 *   in `src/lib/fixtures/workspace-org.ts`.
 * - Zero government IDs, zero PEME/clinical data, and low-entropy Gitleaks-safe
 *   identifiers and hash previews.
 */

import type { Sec7ExceptionCode } from "@/lib/attendance/break-validator";
import type { SetupTimezoneId } from "@/lib/fixtures/org-setup";
import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";

export type ItSeatReadinessStatus =
  | "READY"
  | "PROVISIONING_REQUESTED"
  | "PENDING_HR_HANDOFF";

export type OnboardingCohortKind =
  | "INCOMING_PREBOARDING"
  | "PROBATIONARY_ACTIVE";

export type ProbationTrackCode =
  | "PH_1_5_6"
  | "PH_3_5"
  | "GLOBAL_30_60_90"
  | "CUSTOM";

export type ProbationMilestoneKind = "CHECK_IN" | "FORMAL_EVALUATION";

export type ProbationMilestoneStatus =
  | "COMPLETED"
  | "DUE_SOON"
  | "ACTION_REQUIRED"
  | "UPCOMING";

export type ProbationManagerRecommendation =
  | "PASS"
  | "COACHING_NEEDED"
  | "RECOMMEND_REGULARIZATION"
  | "RECOMMEND_NON_REGULARIZATION";

export type ProbationOutcomeEnum =
  | "REGULARIZE"
  | "CONTINUE_PROBATION"
  | "EXTEND_PROBATION"
  | "NON_REGULARIZE";

export type ProbationFinalOutcome = ProbationOutcomeEnum;

export interface WorkspaceTeamShiftSchedule {
  readonly sch_id: string;
  readonly sch_org_id: string;
  readonly sch_emp_id: string;
  readonly sch_shift_date: string;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_iana_timezone: SetupTimezoneId;
  readonly brk1_start_offset_mins: number;
  readonly brk1_duration_mins: number;
  /** Unconditionally true for 5–20m short breaks (Labor Code IRR Book III Rule I Sec. 7). */
  readonly brk1_is_paid: true;
  readonly meal_start_offset_mins: number;
  readonly meal_duration_mins: number;
  readonly meal_is_paid: boolean;
  readonly sec7_exception_reason: Sec7ExceptionCode;
  readonly brk2_start_offset_mins: number;
  readonly brk2_duration_mins: number;
  /** Unconditionally true for 5–20m short breaks (Labor Code IRR Book III Rule I Sec. 7). */
  readonly brk2_is_paid: true;
  readonly sch_updated_by_mem_id: string;
  readonly sch_updated_at_utc: string;
}

/**
 * Strictly non-SPI Day-1 readiness record safe for People Managers.
 * Excludes government ID numbers, tax identifiers, and medical/PEME metadata.
 */
export interface WorkspaceOnboardingReadiness {
  readonly onb_id: string;
  readonly onb_org_id: string;
  readonly onb_emp_id: string;
  readonly onb_legal_full_name: string;
  /** Display-only label — never referenced in authorization checks. */
  readonly onb_role_label: string;
  readonly onb_ou_id: string;
  readonly onb_reports_to_emp_id: string;
  readonly onb_cohort_kind: OnboardingCohortKind;
  readonly onb_target_start_date: string;
  readonly onb_readiness_percent: number;
  readonly onb_completed_non_medical_items: number;
  readonly onb_total_non_medical_items: number;
  readonly onb_pending_non_medical_count: number;
  readonly onb_it_seat_readiness: ItSeatReadinessStatus;
  readonly onb_it_ticket_ref: string | null;
  readonly onb_non_medical_summary: string;
}

export interface ProbationCriteriaItem {
  readonly criterionCode: string;
  readonly domain: string;
  readonly targetMetric: string;
  readonly weightPercent: number;
}

export interface LockedDay1CriteriaSnapshot {
  readonly rubricVersion: string;
  readonly passingScorePercent: number;
  readonly statutoryBasis: string;
  readonly standardsCommunicatedOnDay1: true;
  readonly items: readonly ProbationCriteriaItem[];
}

export interface WorkspaceProbationPlan {
  readonly ppl_id: string;
  readonly ppl_org_id: string;
  readonly ppl_emp_id: string;
  readonly ppl_ou_id: string;
  readonly ppl_track_code: ProbationTrackCode;
  readonly ppl_track_label: string;
  readonly ppl_start_date: string;
  readonly ppl_actual_start_date: string;
  readonly ppl_ceiling_days: number;
  readonly ppl_ceiling_end_date: string;
  readonly ppl_extended_end_date?: string | null;
  readonly ppl_extension_doc_id?: string | null;
  readonly ppl_current_day: number;
  readonly ppl_signed_esg_id: string | null;
  readonly ppl_locked_at: string;
  readonly ppl_locked_criteria_sha256: string;
  readonly ppl_locked_criteria_json: LockedDay1CriteriaSnapshot;
  readonly evl_manager_recommendation: ProbationManagerRecommendation | null;
  readonly evl_supervisor_notes: string | null;
  readonly evl_recommendation_by_mem_id: string | null;
  readonly evl_recommendation_at_utc: string | null;
  readonly evl_final_outcome: ProbationFinalOutcome | null;
  readonly evl_outcome_notes?: string | null;
  readonly evl_finalized_by_mem_id: string | null;
  readonly evl_finalized_at_utc: string | null;
  readonly evl_acknowledged_at: string | null;
  readonly evl_acknowledged_by_mem_id: string | null;
  readonly evl_acknowledgment_signature: string | null;
  readonly evl_acknowledgment_sha256: string | null;
  readonly evl_acknowledgment_receipt_doc_id: string | null;
}

export interface WorkspaceProbationMilestone {
  readonly evl_id: string;
  readonly evl_ppl_id: string;
  readonly evl_day_offset: number;
  readonly evl_due_date: string;
  readonly evl_kind: ProbationMilestoneKind;
  readonly evl_title: string;
  readonly evl_status: ProbationMilestoneStatus;
  readonly evl_reviewer_label: string;
  readonly evl_summary: string;
}

export interface WorkspaceTeamFloorState {
  readonly teamShiftSchedules: readonly WorkspaceTeamShiftSchedule[];
  readonly onboardingReadiness: readonly WorkspaceOnboardingReadiness[];
  readonly probationPlans: readonly WorkspaceProbationPlan[];
  readonly probationMilestones: readonly WorkspaceProbationMilestone[];
}

export function createInitialTeamShiftSchedules(): WorkspaceTeamShiftSchedule[] {
  return [
    {
      sch_id: "sch-001",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-002",
      sch_shift_date: "2026-12-12",
      shf_name: "Day Operations Shift",
      shf_start_local: "09:00",
      shf_end_local: "18:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-001",
      sch_updated_at_utc: "2026-12-11T09:00:00Z",
    },
    {
      sch_id: "sch-002",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-003",
      sch_shift_date: "2026-12-12",
      shf_name: "Day Operations Shift",
      shf_start_local: "09:00",
      shf_end_local: "18:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 105,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 405,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-002",
      sch_updated_at_utc: "2026-12-11T09:10:00Z",
    },
    {
      sch_id: "sch-003",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-004",
      sch_shift_date: "2026-12-12",
      shf_name: "Midday Overlap Shift",
      shf_start_local: "14:00",
      shf_end_local: "23:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-001",
      sch_updated_at_utc: "2026-12-11T09:15:00Z",
    },
    {
      sch_id: "sch-004",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-005",
      sch_shift_date: "2026-12-12",
      shf_name: "Night Support Shift",
      shf_start_local: "21:00",
      shf_end_local: "06:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-004",
      sch_updated_at_utc: "2026-12-11T10:00:00Z",
    },
    {
      sch_id: "sch-005",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-006",
      sch_shift_date: "2026-12-12",
      shf_name: "Night Support Shift",
      shf_start_local: "21:00",
      shf_end_local: "06:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 135,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 255,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 405,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-004",
      sch_updated_at_utc: "2026-12-11T10:05:00Z",
    },
    {
      sch_id: "sch-006",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-007",
      sch_shift_date: "2026-12-12",
      shf_name: "Midday Overlap Shift",
      shf_start_local: "14:00",
      shf_end_local: "23:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-004",
      sch_updated_at_utc: "2026-12-11T10:10:00Z",
    },
    {
      sch_id: "sch-007",
      sch_org_id: WORKSPACE_ORG_ID,
      sch_emp_id: "emp-008",
      sch_shift_date: "2026-12-12",
      shf_name: "Day Operations Shift",
      shf_start_local: "09:00",
      shf_end_local: "18:00",
      shf_iana_timezone: "Asia/Manila",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      brk1_is_paid: true,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      meal_is_paid: false,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
      brk2_is_paid: true,
      sch_updated_by_mem_id: "mem-004",
      sch_updated_at_utc: "2026-12-11T10:15:00Z",
    },
  ];
}

export function createInitialOnboardingReadiness(): WorkspaceOnboardingReadiness[] {
  return [
    {
      onb_id: "onb-001",
      onb_org_id: WORKSPACE_ORG_ID,
      onb_emp_id: "emp-pre-001",
      onb_legal_full_name: "Katrina Morales",
      onb_role_label: "Support Operations Associate",
      onb_ou_id: "ou-northstar",
      onb_reports_to_emp_id: "emp-005",
      onb_cohort_kind: "INCOMING_PREBOARDING",
      onb_target_start_date: "2026-12-21",
      onb_readiness_percent: 82,
      onb_completed_non_medical_items: 9,
      onb_total_non_medical_items: 11,
      onb_pending_non_medical_count: 2,
      onb_it_seat_readiness: "PROVISIONING_REQUESTED",
      onb_it_ticket_ref: "IT-CW-412",
      onb_non_medical_summary:
        "9 of 11 non-medical Day-1 items complete (PEME isolated from managers); awaiting remaining statutory uploads & Day-1 packet.",
    },
    {
      onb_id: "onb-002",
      onb_org_id: WORKSPACE_ORG_ID,
      onb_emp_id: "emp-pre-002",
      onb_legal_full_name: "Derrick Tan",
      onb_role_label: "Shift Coverage Analyst",
      onb_ou_id: "ou-ops",
      onb_reports_to_emp_id: "emp-004",
      onb_cohort_kind: "INCOMING_PREBOARDING",
      onb_target_start_date: "2026-12-16",
      onb_readiness_percent: 100,
      onb_completed_non_medical_items: 4,
      onb_total_non_medical_items: 4,
      onb_pending_non_medical_count: 0,
      onb_it_seat_readiness: "READY",
      onb_it_ticket_ref: "IT-CW-408",
      onb_non_medical_summary:
        "All non-medical onboarding milestones verified and floor workstation provisioned.",
    },
    {
      onb_id: "onb-003",
      onb_org_id: WORKSPACE_ORG_ID,
      onb_emp_id: "emp-007",
      onb_legal_full_name: "Bea Navarro",
      onb_role_label: "Workforce Support Associate",
      onb_ou_id: "ou-northstar",
      onb_reports_to_emp_id: "emp-005",
      onb_cohort_kind: "PROBATIONARY_ACTIVE",
      onb_target_start_date: "2026-07-09",
      onb_readiness_percent: 100,
      onb_completed_non_medical_items: 4,
      onb_total_non_medical_items: 4,
      onb_pending_non_medical_count: 0,
      onb_it_seat_readiness: "READY",
      onb_it_ticket_ref: "IT-CW-295",
      onb_non_medical_summary:
        "Active probationary staff member — Day-1 operational readiness and IT seat active.",
    },
    {
      onb_id: "onb-004",
      onb_org_id: WORKSPACE_ORG_ID,
      onb_emp_id: "emp-pre-003",
      onb_legal_full_name: "Patricia Go",
      onb_role_label: "Treasury & Billing Associate",
      onb_ou_id: "ou-finance",
      onb_reports_to_emp_id: "emp-001",
      onb_cohort_kind: "INCOMING_PREBOARDING",
      onb_target_start_date: "2026-12-22",
      onb_readiness_percent: 50,
      onb_completed_non_medical_items: 2,
      onb_total_non_medical_items: 4,
      onb_pending_non_medical_count: 2,
      onb_it_seat_readiness: "PENDING_HR_HANDOFF",
      onb_it_ticket_ref: null,
      onb_non_medical_summary:
        "Finance & Executive incoming hire — 2 non-medical checklist steps remaining with HR.",
    },
    {
      onb_id: "onb-005",
      onb_org_id: WORKSPACE_ORG_ID,
      onb_emp_id: "emp-pre-004",
      onb_legal_full_name: "Miguel Santos",
      onb_role_label: "Quality Assurance Specialist",
      onb_ou_id: "ou-ops",
      onb_reports_to_emp_id: "emp-004",
      onb_cohort_kind: "INCOMING_PREBOARDING",
      onb_target_start_date: "2026-12-28",
      onb_readiness_percent: 100,
      onb_completed_non_medical_items: 4,
      onb_total_non_medical_items: 4,
      onb_pending_non_medical_count: 0,
      onb_it_seat_readiness: "PENDING_HR_HANDOFF",
      onb_it_ticket_ref: null,
      onb_non_medical_summary:
        "Day-1 RA 8792 packet signed and non-medical checklist verified; ready for HR IT account handoff.",
    },
  ];
}

export function createInitialProbationPlans(): WorkspaceProbationPlan[] {
  return [
    {
      ppl_id: "ppl-001",
      ppl_org_id: WORKSPACE_ORG_ID,
      ppl_emp_id: "emp-007",
      ppl_ou_id: "ou-northstar",
      ppl_track_code: "PH_1_5_6",
      ppl_track_label: "Philippines 1-5-6 Statutory Track",
      ppl_start_date: "2026-07-09",
      ppl_actual_start_date: "2026-07-09",
      ppl_ceiling_days: 180,
      ppl_ceiling_end_date: "2027-01-05",
      ppl_extended_end_date: null,
      ppl_extension_doc_id: null,
      ppl_current_day: 156,
      ppl_signed_esg_id: "esg-me-000",
      ppl_locked_at: "2026-07-09 08:15 PHT",
      ppl_locked_criteria_sha256: "sha256:c109a4e2…07b8",
      ppl_locked_criteria_json: {
        rubricVersion: "CW-RUBRIC-2026.1",
        passingScorePercent: 85,
        statutoryBasis:
          "Labor Code Art. 296 — Reasonable regularization standards communicated and signed on Day 1.",
        standardsCommunicatedOnDay1: true,
        items: [
          {
            criterionCode: "QA-ACC",
            domain: "Support Quality & Resolution Accuracy",
            targetMetric: "Maintain >= 90% audited ticket accuracy across rolling 30-day samples.",
            weightPercent: 40,
          },
          {
            criterionCode: "SCH-ADH",
            domain: "Shift Adherence & Break Discipline",
            targetMetric: "Achieve >= 95% schedule adherence with zero unexcused absences.",
            weightPercent: 30,
          },
          {
            criterionCode: "ESC-COM",
            domain: "Escalation Hygiene & Client Privacy",
            targetMetric: "Zero RA 10173 data handling violations and timely handoff notes.",
            weightPercent: 30,
          },
        ],
      },
      evl_manager_recommendation: null,
      evl_supervisor_notes: null,
      evl_recommendation_by_mem_id: null,
      evl_recommendation_at_utc: null,
      evl_final_outcome: null,
      evl_finalized_by_mem_id: null,
      evl_finalized_at_utc: null,
      evl_acknowledged_at: null,
      evl_acknowledged_by_mem_id: null,
      evl_acknowledgment_signature: null,
      evl_acknowledgment_sha256: null,
      evl_acknowledgment_receipt_doc_id: null,
    },
    {
      ppl_id: "ppl-002",
      ppl_org_id: WORKSPACE_ORG_ID,
      ppl_emp_id: "emp-008",
      ppl_ou_id: "ou-ops",
      ppl_track_code: "PH_3_5",
      ppl_track_label: "Philippines 3-5 Statutory Track",
      ppl_start_date: "2026-06-12",
      ppl_actual_start_date: "2026-06-12",
      ppl_ceiling_days: 180,
      ppl_ceiling_end_date: "2026-12-09",
      ppl_extended_end_date: null,
      ppl_extension_doc_id: null,
      ppl_current_day: 183,
      ppl_signed_esg_id: "esg-ppl-002",
      ppl_locked_at: "2026-06-12 08:40 PHT",
      ppl_locked_criteria_sha256: "sha256:4e82b1d0…92f3",
      ppl_locked_criteria_json: {
        rubricVersion: "CW-RUBRIC-2026.1",
        passingScorePercent: 85,
        statutoryBasis:
          "Labor Code Art. 296 — Standards sealed at engagement; allowing work past Day 180 creates statutory auto-regularization exposure.",
        standardsCommunicatedOnDay1: true,
        items: [
          {
            criterionCode: "OPS-SLA",
            domain: "Queue Throughput & SLA Compliance",
            targetMetric: "Close >= 92% of assigned floor tickets within account SLA.",
            weightPercent: 45,
          },
          {
            criterionCode: "ATT-REL",
            domain: "Attendance & Shift Punctuality",
            targetMetric: "Maintain >= 95% on-time clock-ins and complete DTR logs.",
            weightPercent: 30,
          },
          {
            criterionCode: "DOC-AUD",
            domain: "Incident & Handoff Documentation",
            targetMetric: "100% completion of daily floor handoff checklists.",
            weightPercent: 25,
          },
        ],
      },
      evl_manager_recommendation: null,
      evl_supervisor_notes: null,
      evl_recommendation_by_mem_id: null,
      evl_recommendation_at_utc: null,
      evl_final_outcome: null,
      evl_finalized_by_mem_id: null,
      evl_finalized_at_utc: null,
      evl_acknowledged_at: null,
      evl_acknowledged_by_mem_id: null,
      evl_acknowledgment_signature: null,
      evl_acknowledgment_sha256: null,
      evl_acknowledgment_receipt_doc_id: null,
    },
    {
      ppl_id: "ppl-003",
      ppl_org_id: WORKSPACE_ORG_ID,
      ppl_emp_id: "emp-012",
      ppl_ou_id: "ou-finance",
      ppl_track_code: "PH_1_5_6",
      ppl_track_label: "Philippines 1-5-6 Statutory Track",
      ppl_start_date: "2026-07-25",
      ppl_actual_start_date: "2026-07-25",
      ppl_ceiling_days: 180,
      ppl_ceiling_end_date: "2027-01-21",
      ppl_extended_end_date: null,
      ppl_extension_doc_id: null,
      ppl_current_day: 140,
      ppl_signed_esg_id: "esg-ppl-003",
      ppl_locked_at: "2026-07-25 09:00 PHT",
      ppl_locked_criteria_sha256: "sha256:9b34f712…e20c",
      ppl_locked_criteria_json: {
        rubricVersion: "CW-RUBRIC-2026.1",
        passingScorePercent: 85,
        statutoryBasis:
          "Labor Code Art. 296 — Reasonable regularization standards communicated and signed on Day 1.",
        standardsCommunicatedOnDay1: true,
        items: [
          {
            criterionCode: "FIN-REC",
            domain: "Close Accuracy & Reconciliation Integrity",
            targetMetric:
              "Complete monthly GL reconciliations with >= 99% variance accuracy.",
            weightPercent: 45,
          },
          {
            criterionCode: "BIR-TIM",
            domain: "Statutory Tax & Regulatory Timeliness",
            targetMetric:
              "100% on-time preparation of monthly BIR/SSS remittance workpapers.",
            weightPercent: 35,
          },
          {
            criterionCode: "AUD-DOC",
            domain: "Audit Trail & Data Confidentiality",
            targetMetric:
              "Zero RA 10173 data exposure incidents and complete voucher sign-offs.",
            weightPercent: 20,
          },
        ],
      },
      evl_manager_recommendation: null,
      evl_supervisor_notes: null,
      evl_recommendation_by_mem_id: null,
      evl_recommendation_at_utc: null,
      evl_final_outcome: null,
      evl_outcome_notes: null,
      evl_finalized_by_mem_id: null,
      evl_finalized_at_utc: null,
      evl_acknowledged_at: null,
      evl_acknowledged_by_mem_id: null,
      evl_acknowledgment_signature: null,
      evl_acknowledgment_sha256: null,
      evl_acknowledgment_receipt_doc_id: null,
    },
  ];
}

export function createInitialProbationMilestones(): WorkspaceProbationMilestone[] {
  return [
    {
      evl_id: "evl-001",
      evl_ppl_id: "ppl-001",
      evl_day_offset: 30,
      evl_due_date: "2026-08-08",
      evl_kind: "CHECK_IN",
      evl_title: "Month-1 Onboarding Check-In",
      evl_status: "COMPLETED",
      evl_reviewer_label: "Pod Lead & Operations Manager",
      evl_summary:
        "Initial ramp coaching completed against locked Day-1 standards; QA score 88%.",
    },
    {
      evl_id: "evl-002",
      evl_ppl_id: "ppl-001",
      evl_day_offset: 150,
      evl_due_date: "2026-12-06",
      evl_kind: "FORMAL_EVALUATION",
      evl_title: "Month-5 Formal Regularization Review",
      evl_status: "ACTION_REQUIRED",
      evl_reviewer_label: "People Manager -> HR Final Sign-Off",
      evl_summary:
        "Day-150 formal review window open (24 days remaining before the 180-day ceiling). Submit supervisor recommendation for HR review.",
    },
    {
      evl_id: "evl-003",
      evl_ppl_id: "ppl-001",
      evl_day_offset: 175,
      evl_due_date: "2026-12-31",
      evl_kind: "FORMAL_EVALUATION",
      evl_title: "Pre-Ceiling Written Statutory Notice",
      evl_status: "DUE_SOON",
      evl_reviewer_label: "People Admin (HRBP) / Org Owner",
      evl_summary:
        "Written statutory regularization or non-regularization decision must be served prior to 2027-01-05.",
    },
    {
      evl_id: "evl-004",
      evl_ppl_id: "ppl-002",
      evl_day_offset: 90,
      evl_due_date: "2026-09-10",
      evl_kind: "CHECK_IN",
      evl_title: "Month-3 Mid-Probation Coaching Check-In",
      evl_status: "COMPLETED",
      evl_reviewer_label: "Operations Division Manager",
      evl_summary:
        "Mid-probation coaching completed; queue SLA trending at 91% with minor handoff notes.",
    },
    {
      evl_id: "evl-005",
      evl_ppl_id: "ppl-002",
      evl_day_offset: 150,
      evl_due_date: "2026-11-09",
      evl_kind: "FORMAL_EVALUATION",
      evl_title: "Month-5 Formal Regularization Evaluation",
      evl_status: "ACTION_REQUIRED",
      evl_reviewer_label: "People Manager -> HR Final Sign-Off",
      evl_summary:
        "Overdue formal evaluation past Day-180 ceiling (2026-12-09). Escalate immediately to HR/Owner for statutory status confirmation.",
    },
    {
      evl_id: "evl-006",
      evl_ppl_id: "ppl-003",
      evl_day_offset: 30,
      evl_due_date: "2026-08-24",
      evl_kind: "CHECK_IN",
      evl_title: "Month-1 Finance Onboarding Check-In",
      evl_status: "COMPLETED",
      evl_reviewer_label: "Executive Sponsor (Finance & Executive)",
      evl_summary:
        "Month-1 reconciliation walkthrough completed against locked Day-1 standards.",
    },
    {
      evl_id: "evl-007",
      evl_ppl_id: "ppl-003",
      evl_day_offset: 150,
      evl_due_date: "2026-12-22",
      evl_kind: "FORMAL_EVALUATION",
      evl_title: "Month-5 Formal Regularization Review",
      evl_status: "DUE_SOON",
      evl_reviewer_label: "Executive Sponsor -> HR Final Sign-Off",
      evl_summary:
        "Approaching Day-150 formal review window (T-10 days; 40 days remaining before 2027-01-21 statutory ceiling).",
    },
    {
      evl_id: "evl-008",
      evl_ppl_id: "ppl-003",
      evl_day_offset: 180,
      evl_due_date: "2027-01-21",
      evl_kind: "FORMAL_EVALUATION",
      evl_title: "Statutory 180-Day Regularization Cutoff",
      evl_status: "UPCOMING",
      evl_reviewer_label: "Global People Admin / Org Owner",
      evl_summary:
        "Written statutory decision must be served prior to 2027-01-21 under Labor Code Art. 296.",
    },
  ];
}

export function createInitialWorkspaceTeamFloorState(): WorkspaceTeamFloorState {
  return {
    teamShiftSchedules: createInitialTeamShiftSchedules(),
    onboardingReadiness: createInitialOnboardingReadiness(),
    probationPlans: createInitialProbationPlans(),
    probationMilestones: createInitialProbationMilestones(),
  };
}
