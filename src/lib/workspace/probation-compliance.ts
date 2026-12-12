/**
 * Pure deterministic HR Probation Oversight & Compliance, Audit & Security
 * Incident Register Domain Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Zero React, DOM, storage, or network dependencies so Phase B+ server
 *   handlers and route guards can reuse every validator verbatim.
 * - Strictly separates identity from authorization: inspects only
 *   `permission_groups` capabilities, `membership_group_scopes` OU paths,
 *   `mem_is_dpo`, and `emp_id` — NEVER `emp_job_title` or plan names.
 * - Reuses `isOuWithinActorScope`, `addCalendarDaysIso`,
 *   `PRESIGN_ANOMALY_WINDOW_MS`, `PRESIGN_ANOMALY_THRESHOLD`, and
 *   `computeDeterministicSha256Preview` without duplicating helpers.
 */

import {
  WORKSPACE_REFERENCE_DATE_ISO,
  type VaultPresignGetEvent,
} from "@/lib/fixtures/workspace-hr-ops";
import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";
import {
  SYNTHETIC_DPO_ALERT_HOST,
  WORKSPACE_REFERENCE_NOW_ISO_UTC,
  type ProbationTemplateJurisdiction,
  type ProbationTemplateMilestone,
  type SecurityIncidentStatus,
  type WorkspaceComplianceOutboxAlert,
  type WorkspaceDbnmsAsirPacket,
  type WorkspaceProbationTemplate,
  type WorkspaceSecurityIncident,
} from "@/lib/fixtures/workspace-probation-compliance";
import type { WorkspaceSelfDocument } from "@/lib/fixtures/workspace-self-service";
import type {
  ProbationCriteriaItem,
  ProbationOutcomeEnum,
  WorkspaceProbationMilestone,
  WorkspaceProbationPlan,
} from "@/lib/fixtures/workspace-team";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import {
  addCalendarDaysIso,
  PRESIGN_ANOMALY_THRESHOLD,
  PRESIGN_ANOMALY_WINDOW_MS,
} from "@/lib/workspace/hr-ops";
import { computeDeterministicSha256Preview } from "@/lib/workspace/self-service";
import {
  isOuWithinActorScope,
  type ActiveMemberContext,
  type AuthzEmployeeNode,
} from "@/lib/workspace/team-access";

export const PH_STATUTORY_PROBATION_CAP_DAYS = 180;
export const NPC_INITIAL_BREACH_HOURS = 72;
export const NPC_FULL_REPORT_DAYS = 5;
export const DPO_ANOMALY_ALERT_SLA_MINS = 15 as const;

const HOURS_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOURS_MS;

export interface ProbationTemplateDraftInput {
  readonly prb_code: string;
  readonly prb_name: string;
  readonly prb_jurisdiction: ProbationTemplateJurisdiction;
  readonly prb_max_duration_days: number;
  readonly prb_description: string;
  readonly prb_milestones: readonly ProbationTemplateMilestone[];
  readonly prb_rubric_criteria: readonly ProbationCriteriaItem[];
}

export type ProbationTemplateValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedCode: string;
      readonly cleanedName: string;
      readonly cleanedDescription: string;
      readonly sortedMilestones: readonly ProbationTemplateMilestone[];
      readonly normalizedCriteria: readonly ProbationCriteriaItem[];
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_GLOBAL_TEMPLATE_READ_ONLY"
        | "409_DUPLICATE_TEMPLATE_CODE"
        | "422_INVALID_TEMPLATE_METADATA"
        | "422_PH_180_DAY_CAP_EXCEEDED"
        | "422_INVALID_DURATION_DAYS"
        | "422_INVALID_MILESTONES"
        | "422_RUBRIC_WEIGHT_SUM_INVALID";
      readonly message: string;
    };

export type LockedDay1CriteriaMutationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 409;
      readonly code: "409_DAY1_STANDARDS_IMMUTABLE";
      readonly triggerRef: "trg_probation_criteria_lock";
      readonly jurisprudenceRef: string;
      readonly lockedCriteriaSha256: string;
      readonly signedEsgId: string;
      readonly message: string;
    };

export type ProbationTriageSeverity =
  | "AUTO_REGULARIZED_RISK"
  | "DAY_150_ESCALATION"
  | "T14_REMINDER"
  | "ON_TRACK"
  | "DECIDED";

export interface ProbationTriageState {
  readonly elapsedDays: number;
  readonly daysRemaining: number;
  readonly daysPastCeiling: number;
  readonly effectiveEndDate: string;
  readonly isUndecided: boolean;
  readonly isT14MilestoneReminder: boolean;
  readonly isDay150RedEscalation: boolean;
  readonly isAutoRegularizedRisk: boolean;
  readonly triageSeverity: ProbationTriageSeverity;
  readonly nextMilestone: WorkspaceProbationMilestone | null;
  readonly daysUntilNextMilestone: number | null;
}

export type FinalProbationOutcomeValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly outcome: ProbationOutcomeEnum;
      readonly extendedEndDate: string | null;
      readonly extensionDocId: string | null;
      readonly icmcPostCeilingWarning: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_SELF_APPROVAL_BLOCKED"
        | "403_FINAL_OUTCOME_HR_ONLY"
        | "403_OUT_OF_OU_SCOPE"
        | "422_STATUTORY_CONFIRMATION_REQUIRED"
        | "422_EXTENSION_REQUIRES_PRE_EXPIRY"
        | "422_EXTENSION_REQUIRES_BILATERAL_DOC";
      readonly message: string;
    };

export type ProbationEscalationJobKind =
  | "T14_MANAGER_REMINDER"
  | "DAY_150_RED_HR_ESCALATION"
  | "DAY_181_AUTO_REGULARIZED_RISK";

export interface ProbationEscalationOutboxItem {
  readonly obx_preview_id: string;
  readonly kind: ProbationEscalationJobKind;
  readonly ppl_id: string;
  readonly emp_code: string;
  readonly ou_name: string;
  readonly ou_path: string;
  readonly due_date_iso: string;
  readonly elapsed_days: number;
  readonly ceiling_days: number;
  readonly recipient_role: "PEOPLE_MANAGER" | "HR_ADMIN_AND_OWNER";
  readonly priority: "STANDARD" | "HIGH" | "CRITICAL";
  readonly payload_json: string;
  readonly summary: string;
}

export interface AuditLogTamperGuardResult {
  readonly ok: false;
  readonly httpStatus: 405;
  readonly code: "405_AUDIT_LOG_IMMUTABLE";
  readonly operation: "UPDATE" | "DELETE";
  readonly audId: string;
  readonly triggerRef: "trg_audit_logs_immutable";
  readonly grantRef: "REVOKE UPDATE, DELETE ON aud_audit_logs FROM loombrace_app";
  readonly retentionPolicy: "24 months active (>= 12m NPC Circular 2023-06)";
  readonly message: string;
}

export interface PresignGetAnomalyEvaluation {
  readonly actorUserId: string;
  readonly rolling10MinCount: number;
  readonly threshold: number;
  readonly windowStartMs: number;
  readonly windowEndMs: number;
  readonly isAnomaly: boolean;
  readonly alertCode: "VAULT_PRESIGN_BURST_ANOMALY" | null;
  readonly deduplicatedIncidentId: string | null;
  readonly proposedIncident: WorkspaceSecurityIncident | null;
  readonly proposedOutboxAlert: WorkspaceComplianceOutboxAlert | null;
  readonly summary: string;
}

export interface NpcEscalationCheckpoint {
  readonly label: "T-24h" | "T-12h" | "T-2h";
  readonly hoursBeforeDeadline: 24 | 12 | 2;
  readonly dueAtUtc: string;
  readonly status: "SATISFIED" | "PASSED" | "ACTIVE_WINDOW" | "UPCOMING";
}

export interface SecurityIncidentTimerEvaluation {
  readonly inc_is_notifiable_breach: boolean;
  readonly inc_discovered_at: string;
  readonly inc_npc_72h_due_at: string;
  readonly inc_npc_5d_full_due_at: string;
  readonly hoursRemaining72h: number;
  readonly minutesRemaining72h: number;
  readonly hoursRemaining5d: number;
  readonly isOverdue72h: boolean;
  readonly isOverdue5d: boolean;
  readonly checkpoints: readonly NpcEscalationCheckpoint[];
}

export interface SecurityIncidentMutationInput {
  readonly inc_title: string;
  readonly inc_description: string;
  readonly inc_status?: SecurityIncidentStatus;
  readonly inc_impact_confidentiality: boolean;
  readonly inc_impact_integrity: boolean;
  readonly inc_impact_availability: boolean;
  readonly inc_involves_spi: boolean;
  readonly inc_affected_subjects_count: number;
  readonly inc_discovered_at: string;
  readonly inc_npc_notified_at?: string | null;
  readonly inc_dbnms_ticket_ref?: string | null;
  readonly inc_remediation_summary?: string;
}

export type SecurityIncidentValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedTitle: string;
      readonly cleanedDescription: string;
      readonly cleanedRemediation: string;
      readonly cleanedDbnmsRef: string | null;
      readonly reportingYear: number;
      readonly timers: SecurityIncidentTimerEvaluation;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_DPO_OR_OWNER_REQUIRED"
        | "422_INVALID_INCIDENT_TITLE"
        | "422_INVALID_INCIDENT_DESCRIPTION"
        | "422_CIA_IMPACT_REQUIRED"
        | "422_INVALID_AFFECTED_COUNT"
        | "422_INVALID_DISCOVERED_AT";
      readonly message: string;
    };

export type AiGovernanceToggleValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly nextEnabled: boolean;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_OWNER_ONLY_CONTROL"
        | "422_PIA_ATTESTATION_REQUIRED";
      readonly message: string;
    };

function parseIsoDateUtcMs(dateIso: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!match) return Number.NaN;
  return Date.UTC(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10) - 1,
    Number.parseInt(match[3], 10)
  );
}

function diffCalendarDaysUtc(startDateIso: string, endDateIso: string): number {
  const startMs = parseIsoDateUtcMs(startDateIso);
  const endMs = parseIsoDateUtcMs(endDateIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 0;
  return Math.round((endMs - startMs) / DAY_MS);
}

function normalizeTemplateCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Validates creating or editing a global `probation_templates` cadence template:
 * - Enforces `probation.templates.manage` (`ORG_OWNER` / Global `PEOPLE_ADMIN`;
 *   Scoped HRBP receives `403_GLOBAL_TEMPLATE_READ_ONLY`).
 * - Enforces unique `prb_code`, Philippine 180-day statutory cap
 *   (`422_PH_180_DAY_CAP_EXCEEDED`), non-empty `CHECK_IN`/`FORMAL_EVALUATION`
 *   milestones, and rubric weights summing strictly to `100%`.
 */
export function validateProbationTemplate(params: {
  readonly actor: ActiveMemberContext;
  readonly input: ProbationTemplateDraftInput;
  readonly existingTemplates: readonly WorkspaceProbationTemplate[];
  readonly editingPrbId?: string | null;
}): ProbationTemplateValidationResult {
  const { actor, input, existingTemplates, editingPrbId = null } = params;

  if (!actor.capabilities.has("probation.templates.manage")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_GLOBAL_TEMPLATE_READ_ONLY",
      message: `403 Forbidden (403_GLOBAL_TEMPLATE_READ_ONLY): Security group ${actor.grp_code} (${actor.mgs_scope_type}) has read-only visibility into global probation cadence templates. Only ORG_OWNER or Global PEOPLE_ADMIN may create or edit templates.`,
    };
  }

  const normalizedCode = normalizeTemplateCode(input.prb_code);
  const cleanedName = input.prb_name.trim();
  const cleanedDescription = input.prb_description.trim();

  if (normalizedCode.length < 3 || cleanedName.length < 3) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_TEMPLATE_METADATA",
      message:
        "Enter a template code and display name (at least 3 characters each).",
    };
  }

  const duplicate = existingTemplates.find(
    (tpl) =>
      tpl.prb_code.toUpperCase() === normalizedCode &&
      tpl.prb_id !== editingPrbId
  );
  if (duplicate) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DUPLICATE_TEMPLATE_CODE",
      message: `409 Conflict: Probation template code "${normalizedCode}" already exists (${duplicate.prb_name}). Choose a unique prb_code.`,
    };
  }

  const duration = Math.round(input.prb_max_duration_days);
  if (!Number.isFinite(duration) || duration <= 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_DURATION_DAYS",
      message: "Probation duration must be a positive whole number of days.",
    };
  }

  if (
    input.prb_jurisdiction === "PH" &&
    duration > PH_STATUTORY_PROBATION_CAP_DAYS
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_PH_180_DAY_CAP_EXCEEDED",
      message: `422 Unprocessable Entity (422_PH_180_DAY_CAP_EXCEEDED): Philippine Labor Code Art. 296 caps probationary duration strictly at ${PH_STATUTORY_PROBATION_CAP_DAYS} calendar days (requested ${duration} days).`,
    };
  }

  if (input.prb_jurisdiction === "GLOBAL" && (duration < 30 || duration > 365)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_DURATION_DAYS",
      message:
        "Global probation template duration must be between 30 and 365 calendar days.",
    };
  }

  if (input.prb_milestones.length === 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_MILESTONES",
      message:
        "Add at least one CHECK_IN or FORMAL_EVALUATION milestone to this probation cadence template.",
    };
  }

  const sortedMilestones: ProbationTemplateMilestone[] = [];
  for (const milestone of input.prb_milestones) {
    const cleanedTitle = milestone.title.trim();
    const dayOffset = Math.round(milestone.dayOffset);
    if (
      cleanedTitle.length < 3 ||
      !Number.isFinite(dayOffset) ||
      dayOffset < 1 ||
      dayOffset > duration ||
      (milestone.kind !== "CHECK_IN" && milestone.kind !== "FORMAL_EVALUATION")
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_INVALID_MILESTONES",
        message: `Every milestone must specify CHECK_IN or FORMAL_EVALUATION, a title (>= 3 chars), and a day offset between 1 and ${duration}.`,
      };
    }
    sortedMilestones.push({
      dayOffset,
      kind: milestone.kind,
      title: cleanedTitle,
    });
  }
  sortedMilestones.sort((a, b) => a.dayOffset - b.dayOffset);

  if (input.prb_rubric_criteria.length === 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_RUBRIC_WEIGHT_SUM_INVALID",
      message:
        "Define at least one Day-1 rubric criterion with weights summing strictly to 100%.",
    };
  }

  const normalizedCriteria: ProbationCriteriaItem[] = [];
  let weightSum = 0;
  for (const item of input.prb_rubric_criteria) {
    const code = item.criterionCode.trim().toUpperCase();
    const domain = item.domain.trim();
    const targetMetric = item.targetMetric.trim();
    const weight = Math.round(item.weightPercent);

    if (
      code.length < 2 ||
      domain.length < 3 ||
      targetMetric.length < 5 ||
      !Number.isFinite(weight) ||
      weight <= 0 ||
      weight > 100
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_RUBRIC_WEIGHT_SUM_INVALID",
        message:
          "Each rubric criterion requires a code, domain, measurable target metric, and weight between 1% and 100%.",
      };
    }

    weightSum += weight;
    normalizedCriteria.push({
      criterionCode: code,
      domain,
      targetMetric,
      weightPercent: weight,
    });
  }

  if (weightSum !== 100) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_RUBRIC_WEIGHT_SUM_INVALID",
      message: `422 Unprocessable Entity (422_RUBRIC_WEIGHT_SUM_INVALID): Day-1 rubric criterion weights must sum strictly to 100% (currently ${weightSum}%).`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    normalizedCode,
    cleanedName,
    cleanedDescription:
      cleanedDescription ||
      `${input.prb_jurisdiction} probation cadence (${duration} days, ${sortedMilestones.length} milestones).`,
    sortedMilestones,
    normalizedCriteria,
    message: `Validated probation cadence template "${cleanedName}" (${normalizedCode}, ${duration}d cap, ${sortedMilestones.length} milestones, 100% rubric weights).`,
  };
}

/**
 * Unconditionally rejects post-signing mutations to Day-1 probation standards
 * whenever `plan.ppl_signed_esg_id !== null` (`409_DAY1_STANDARDS_IMMUTABLE`,
 * Sameer / Abbott Laboratories / Labor Code Art. 296 / `trg_probation_criteria_lock`).
 */
export function attemptMutateLockedDay1Criteria(
  plan: Pick<
    WorkspaceProbationPlan,
    "ppl_id" | "ppl_signed_esg_id" | "ppl_locked_criteria_sha256"
  >
): LockedDay1CriteriaMutationResult {
  if (plan.ppl_signed_esg_id !== null) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DAY1_STANDARDS_IMMUTABLE",
      triggerRef: "trg_probation_criteria_lock",
      jurisprudenceRef:
        "Labor Code Art. 296 · Abbott Laboratories v. Alcaraz (G.R. No. 192571) · Sameer Overseas Placement Agency v. Cabiles (G.R. No. 170139)",
      lockedCriteriaSha256: plan.ppl_locked_criteria_sha256,
      signedEsgId: plan.ppl_signed_esg_id,
      message: `409 Conflict (409_DAY1_STANDARDS_IMMUTABLE): Probation plan ${plan.ppl_id} is sealed by Day-1 RA 8792 envelope ${plan.ppl_signed_esg_id} (${plan.ppl_locked_criteria_sha256}). Database trigger trg_probation_criteria_lock blocks post-signing criteria edits under Labor Code Art. 296 (Abbott Laboratories / Sameer).`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    message: `Draft probation plan ${plan.ppl_id} has not been signed yet; Day-1 criteria may still be edited before engagement.`,
  };
}

/**
 * Computes exact statutory probation triage metrics relative to `referenceDateIso`:
 * - Elapsed days since `ppl_actual_start_date`
 * - Days remaining until `ppl_ceiling_end_date` (or `ppl_extended_end_date`)
 * - T-14 Manager Milestone Reminder flag
 * - Day-150 Red HR Escalation flag (`>= 150` and `<= 180` while undecided)
 * - Day-181+ `AUTO_REGULARIZED_RISK` red alert (ICMC doctrine)
 */
export function computeProbationTriageState(
  plan: WorkspaceProbationPlan,
  referenceDateIso: string = WORKSPACE_REFERENCE_DATE_ISO,
  milestones?: readonly WorkspaceProbationMilestone[]
): ProbationTriageState {
  const startDate = plan.ppl_actual_start_date || plan.ppl_start_date;
  const ceilingEndDate =
    plan.ppl_ceiling_end_date ||
    addCalendarDaysIso(startDate, plan.ppl_ceiling_days);
  const effectiveEndDate = plan.ppl_extended_end_date || ceilingEndDate;

  const elapsedDays = Math.max(
    0,
    diffCalendarDaysUtc(startDate, referenceDateIso)
  );
  const daysRemaining = diffCalendarDaysUtc(referenceDateIso, effectiveEndDate);
  const daysPastCeiling = Math.max(0, -daysRemaining);

  const isUndecided =
    plan.evl_final_outcome === null ||
    plan.evl_final_outcome === "CONTINUE_PROBATION";

  const isAutoRegularizedRisk =
    isUndecided &&
    (referenceDateIso > effectiveEndDate ||
      (!plan.ppl_extended_end_date && elapsedDays > plan.ppl_ceiling_days));

  const isDay150RedEscalation =
    isUndecided &&
    !isAutoRegularizedRisk &&
    elapsedDays >= 150 &&
    elapsedDays <= plan.ppl_ceiling_days;

  const planMilestones = (milestones ?? [])
    .filter(
      (evl) => evl.evl_ppl_id === plan.ppl_id && evl.evl_status !== "COMPLETED"
    )
    .sort((a, b) => a.evl_day_offset - b.evl_day_offset);

  const nextMilestone = planMilestones[0] ?? null;
  const daysUntilNextMilestone = nextMilestone
    ? diffCalendarDaysUtc(referenceDateIso, nextMilestone.evl_due_date)
    : null;

  const milestoneWithinT14 =
    daysUntilNextMilestone !== null &&
    daysUntilNextMilestone >= 0 &&
    daysUntilNextMilestone <= 14;
  const approachingDay150WithinT14 = elapsedDays >= 136 && elapsedDays < 150;

  const isT14MilestoneReminder =
    isUndecided &&
    !isAutoRegularizedRisk &&
    (milestoneWithinT14 || approachingDay150WithinT14);

  const triageSeverity: ProbationTriageSeverity = !isUndecided
    ? "DECIDED"
    : isAutoRegularizedRisk
      ? "AUTO_REGULARIZED_RISK"
      : isDay150RedEscalation
        ? "DAY_150_ESCALATION"
        : isT14MilestoneReminder
          ? "T14_REMINDER"
          : "ON_TRACK";

  return {
    elapsedDays,
    daysRemaining,
    daysPastCeiling,
    effectiveEndDate,
    isUndecided,
    isT14MilestoneReminder,
    isDay150RedEscalation,
    isAutoRegularizedRisk,
    triageSeverity,
    nextMilestone,
    daysUntilNextMilestone,
  };
}

/**
 * Validates committing a final statutory probation outcome (`REGULARIZE`,
 * `CONTINUE_PROBATION`, `EXTEND_PROBATION`, `NON_REGULARIZE`):
 * - Enforces Anti-Self-Approval (`403_SELF_APPROVAL_BLOCKED`)
 * - Enforces HR/Owner capability (`403_FINAL_OUTCOME_HR_ONLY`)
 * - Enforces OU scope (`403_OUT_OF_OU_SCOPE` when Scoped HRBP targets Finance OU)
 * - Enforces Mariwasa Bilateral Extension Guard (`422_EXTENSION_REQUIRES_PRE_EXPIRY`
 *   and `422_EXTENSION_REQUIRES_BILATERAL_DOC`)
 */
export function validateFinalProbationOutcome(params: {
  readonly actor: ActiveMemberContext;
  readonly plan: WorkspaceProbationPlan;
  readonly employee: AuthzEmployeeNode;
  readonly outcome: ProbationOutcomeEnum;
  readonly extendedEndDate?: string | null;
  readonly extensionDocId?: string | null;
  readonly documents: readonly WorkspaceSelfDocument[];
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly referenceDateIso?: string;
  readonly confirmationChecked?: boolean;
}): FinalProbationOutcomeValidationResult {
  const {
    actor,
    plan,
    employee,
    outcome,
    extendedEndDate = null,
    extensionDocId = null,
    documents,
    orgUnits,
    referenceDateIso = WORKSPACE_REFERENCE_DATE_ISO,
    confirmationChecked = true,
  } = params;

  if (actor.emp_id === employee.emp_id || actor.emp_id === plan.ppl_emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_APPROVAL_BLOCKED",
      message:
        "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks committing a final statutory probation outcome for your own employment record.",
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
      message: `403 Forbidden (403_FINAL_OUTCOME_HR_ONLY): Security group ${actor.grp_code} cannot commit final statutory probation outcomes. Only PEOPLE_ADMIN or ORG_OWNER may issue statutory outcomes under Labor Code Art. 296.`,
    };
  }

  if (
    !isOuWithinActorScope(actor, employee.emp_ou_id, orgUnits) ||
    !isOuWithinActorScope(actor, plan.ppl_ou_id, orgUnits)
  ) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Probation plan ${plan.ppl_id} (${employee.emp_code}) resides outside your assigned organization unit scope (${actor.primaryOuPath}).`,
    };
  }

  if (confirmationChecked === false) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_STATUTORY_CONFIRMATION_REQUIRED",
      message:
        "Check the affirmative Labor Code Art. 296 statutory confirmation box before committing this probation outcome.",
    };
  }

  if (outcome === "EXTEND_PROBATION") {
    if (referenceDateIso >= plan.ppl_ceiling_end_date) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_EXTENSION_REQUIRES_PRE_EXPIRY",
        message: `422 Unprocessable Entity (422_EXTENSION_REQUIRES_PRE_EXPIRY): Under Mariwasa Manufacturing v. Leogardo and the ICMC doctrine, a bilateral probation extension must be executed strictly BEFORE the 180-day ceiling expires (ceiling ${plan.ppl_ceiling_end_date} <= reference ${referenceDateIso}).`,
      };
    }

    const cleanedDocId = extensionDocId?.trim() ?? "";
    const cleanedEndDate = extendedEndDate?.trim() ?? "";
    const validDateFormat = /^\d{4}-\d{2}-\d{2}$/.test(cleanedEndDate);
    const matchingDoc = documents.find(
      (doc) =>
        doc.doc_id === cleanedDocId &&
        doc.doc_emp_id === employee.emp_id &&
        doc.doc_type === "PROBATION_EXTENSION" &&
        doc.doc_status !== "DISPOSED"
    );

    const isBilaterallySigned = Boolean(
      matchingDoc &&
        (matchingDoc.doc_status === "VERIFIED" ||
          (matchingDoc.esg_certificate !== null && matchingDoc.esg_id !== null))
    );

    if (
      !matchingDoc ||
      !isBilaterallySigned ||
      !validDateFormat ||
      cleanedEndDate <= plan.ppl_ceiling_end_date
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_EXTENSION_REQUIRES_BILATERAL_DOC",
        message: `422 Unprocessable Entity (422_EXTENSION_REQUIRES_BILATERAL_DOC): Mariwasa bilateral extension requires (1) a bilaterally e-signed PROBATION_EXTENSION document belonging to ${employee.emp_legal_full_name} in the 201 Vault AND (2) an extended end date strictly after ${plan.ppl_ceiling_end_date}.`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      outcome,
      extendedEndDate: cleanedEndDate,
      extensionDocId: matchingDoc.doc_id,
      icmcPostCeilingWarning: null,
      message: `Committed bilateral EXTEND_PROBATION for ${employee.emp_legal_full_name} (${employee.emp_code}) through ${cleanedEndDate}, anchored to ${matchingDoc.doc_id} (${matchingDoc.doc_sha256_preview}).`,
    };
  }

  const triage = computeProbationTriageState(plan, referenceDateIso);
  const icmcPostCeilingWarning =
    outcome === "NON_REGULARIZE" && triage.isAutoRegularizedRisk
      ? `ICMC Legal Risk Advisory: ${employee.emp_legal_full_name} is at Day ${triage.elapsedDays} (+${triage.daysPastCeiling}d past the ${plan.ppl_ceiling_end_date} ceiling). Allowing work beyond Day 180 creates statutory regularization exposure under Labor Code Art. 296 (ICMC doctrine); retain counsel review before serving non-regularization notice.`
      : null;

  return {
    ok: true,
    httpStatus: 200,
    outcome,
    extendedEndDate: null,
    extensionDocId: null,
    icmcPostCeilingWarning,
    message:
      outcome === "REGULARIZE"
        ? `Committed REGULARIZE for ${employee.emp_legal_full_name} (${employee.emp_code}). Employment status synced to REGULAR across Roster, Team Floor, and My Workspace.`
        : outcome === "CONTINUE_PROBATION"
          ? `Recorded CONTINUE_PROBATION coaching checkpoint for ${employee.emp_legal_full_name} (${employee.emp_code}). Statutory ceiling ${plan.ppl_ceiling_end_date} remains active.`
          : `Committed NON_REGULARIZE statutory notice for ${employee.emp_legal_full_name} (${employee.emp_code}) grounded in locked Day-1 standards (${plan.ppl_locked_criteria_sha256}).`,
  };
}

/**
 * Builds deterministic, zero-PII `outbox_jobs` previews for T-14 Manager
 * Reminders, Day-150 Red HR Escalations, and Day-181+ `AUTO_REGULARIZED_RISK`
 * queue items strictly scoped to the actor's authorized OUs.
 */
export function buildProbationEscalationQueue(params: {
  readonly plans: readonly WorkspaceProbationPlan[];
  readonly milestones: readonly WorkspaceProbationMilestone[];
  readonly employees: readonly AuthzEmployeeNode[];
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly actor: ActiveMemberContext;
  readonly referenceDateIso?: string;
}): readonly ProbationEscalationOutboxItem[] {
  const {
    plans,
    milestones,
    employees,
    orgUnits,
    actor,
    referenceDateIso = WORKSPACE_REFERENCE_DATE_ISO,
  } = params;

  const employeeById = new Map(employees.map((e) => [e.emp_id, e]));
  const unitById = new Map(orgUnits.map((u) => [u.ou_id, u]));
  const items: ProbationEscalationOutboxItem[] = [];

  for (const plan of plans) {
    if (!isOuWithinActorScope(actor, plan.ppl_ou_id, orgUnits)) continue;
    const emp = employeeById.get(plan.ppl_emp_id);
    if (!emp || emp.emp_lifecycle_status !== "ACTIVE") continue;

    const unit = unitById.get(plan.ppl_ou_id);
    const ouName = unit?.ou_name ?? plan.ppl_ou_id;
    const ouPath = unit?.ou_materialized_path ?? "/";
    const triage = computeProbationTriageState(
      plan,
      referenceDateIso,
      milestones
    );

    if (triage.isAutoRegularizedRisk) {
      const payload = {
        event: "PROBATION_AUTO_REGULARIZED_RISK",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_path: ouPath,
        elapsed_days: triage.elapsedDays,
        ceiling_end_date: triage.effectiveEndDate,
        days_past_ceiling: triage.daysPastCeiling,
      };
      items.push({
        obx_preview_id: `obx-prb-181-${plan.ppl_id}`,
        kind: "DAY_181_AUTO_REGULARIZED_RISK",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_name: ouName,
        ou_path: ouPath,
        due_date_iso: triage.effectiveEndDate,
        elapsed_days: triage.elapsedDays,
        ceiling_days: plan.ppl_ceiling_days,
        recipient_role: "HR_ADMIN_AND_OWNER",
        priority: "CRITICAL",
        payload_json: JSON.stringify(payload, null, 2),
        summary: `${emp.emp_code} (${ouName}) is +${triage.daysPastCeiling}d past Day-${plan.ppl_ceiling_days} ceiling (${triage.effectiveEndDate}) without final outcome.`,
      });
      continue;
    }

    if (triage.isDay150RedEscalation) {
      const payload = {
        event: "PROBATION_DAY_150_HR_ESCALATION",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_path: ouPath,
        elapsed_days: triage.elapsedDays,
        days_remaining: triage.daysRemaining,
        ceiling_end_date: triage.effectiveEndDate,
      };
      items.push({
        obx_preview_id: `obx-prb-150-${plan.ppl_id}`,
        kind: "DAY_150_RED_HR_ESCALATION",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_name: ouName,
        ou_path: ouPath,
        due_date_iso: triage.effectiveEndDate,
        elapsed_days: triage.elapsedDays,
        ceiling_days: plan.ppl_ceiling_days,
        recipient_role: "HR_ADMIN_AND_OWNER",
        priority: "HIGH",
        payload_json: JSON.stringify(payload, null, 2),
        summary: `${emp.emp_code} (${ouName}) is at Day ${triage.elapsedDays} (${triage.daysRemaining}d remaining until ${triage.effectiveEndDate}). Written statutory notice window active.`,
      });
    }

    if (triage.isT14MilestoneReminder) {
      const dueDate =
        triage.nextMilestone?.evl_due_date ??
        addCalendarDaysIso(plan.ppl_actual_start_date, 150);
      const payload = {
        event: "PROBATION_T14_MANAGER_REMINDER",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_path: ouPath,
        milestone_due_date: dueDate,
        days_until_milestone: triage.daysUntilNextMilestone ?? 10,
      };
      items.push({
        obx_preview_id: `obx-prb-t14-${plan.ppl_id}`,
        kind: "T14_MANAGER_REMINDER",
        ppl_id: plan.ppl_id,
        emp_code: emp.emp_code,
        ou_name: ouName,
        ou_path: ouPath,
        due_date_iso: dueDate,
        elapsed_days: triage.elapsedDays,
        ceiling_days: plan.ppl_ceiling_days,
        recipient_role: "PEOPLE_MANAGER",
        priority: "STANDARD",
        payload_json: JSON.stringify(payload, null, 2),
        summary: `${emp.emp_code} (${ouName}) has upcoming ${triage.nextMilestone?.evl_title ?? "Month-5 formal review"} due ${dueDate} (${triage.daysUntilNextMilestone ?? 10}d away).`,
      });
    }
  }

  return items;
}

/**
 * Unconditionally blocks `UPDATE` and `DELETE` tamper probes on `audit_logs`
 * with `405_AUDIT_LOG_IMMUTABLE` (`trg_audit_logs_immutable` & `REVOKE UPDATE, DELETE`).
 */
export function attemptAuditLogTamper(params: {
  readonly operation: "UPDATE" | "DELETE";
  readonly audId: string;
}): AuditLogTamperGuardResult {
  const { operation, audId } = params;
  return {
    ok: false,
    httpStatus: 405,
    code: "405_AUDIT_LOG_IMMUTABLE",
    operation,
    audId,
    triggerRef: "trg_audit_logs_immutable",
    grantRef: "REVOKE UPDATE, DELETE ON aud_audit_logs FROM loombrace_app",
    retentionPolicy: "24 months active (>= 12m NPC Circular 2023-06)",
    message: `405 Method Not Allowed (405_AUDIT_LOG_IMMUTABLE): ${operation} against append-only audit entry ${audId} blocked by trg_audit_logs_immutable and least-privilege grant (REVOKE UPDATE, DELETE). Tamper attempt logged permanently.`,
  };
}

/**
 * Finds an existing active `VAULT_ANOMALY_DETECTOR` `TRIAGE` incident for the
 * same actor within the rolling 10-minute window to guarantee idempotent
 * deduplication across GET #26, #27, #28+.
 */
export function findDeduplicatedBurstIncident(
  incidents: readonly WorkspaceSecurityIncident[],
  actorUserId: string,
  referenceTimestampMs: number
): WorkspaceSecurityIncident | null {
  const cutoffMs = referenceTimestampMs - PRESIGN_ANOMALY_WINDOW_MS;
  return (
    incidents.find(
      (inc) =>
        inc.inc_source === "VAULT_ANOMALY_DETECTOR" &&
        inc.inc_status === "TRIAGE" &&
        inc.inc_anomaly_actor_mem_id === actorUserId &&
        typeof inc.inc_anomaly_window_start_ms === "number" &&
        inc.inc_anomaly_window_start_ms >= cutoffMs
    ) ?? null
  );
}

/**
 * Evaluates rolling 10-minute `DOC_PRESIGN_GET` volume per actor; flags an
 * anomaly when `> 25` and constructs a deduplicated `TRIAGE` `security_incidents`
 * record + `<15m` DPO/Owner `outbox_jobs` alert payload.
 */
export function evaluatePresignGetAnomaly(params: {
  readonly presignEvents: readonly VaultPresignGetEvent[];
  readonly actorUserId: string;
  readonly referenceTimestampMs: number;
  readonly actorDisplayName?: string;
  readonly orgId?: string;
  readonly existingIncidents?: readonly WorkspaceSecurityIncident[];
}): PresignGetAnomalyEvaluation {
  const {
    presignEvents,
    actorUserId,
    referenceTimestampMs,
    actorDisplayName = actorUserId,
    orgId = WORKSPACE_ORG_ID,
    existingIncidents = [],
  } = params;

  const windowStartMs = referenceTimestampMs - PRESIGN_ANOMALY_WINDOW_MS;
  const matchingEvents = presignEvents.filter(
    (evt) =>
      evt.actor_mem_id === actorUserId &&
      evt.timestamp_ms >= windowStartMs &&
      evt.timestamp_ms <= referenceTimestampMs
  );
  const rolling10MinCount = matchingEvents.length;
  const isAnomaly = rolling10MinCount > PRESIGN_ANOMALY_THRESHOLD;

  if (!isAnomaly) {
    return {
      actorUserId,
      rolling10MinCount,
      threshold: PRESIGN_ANOMALY_THRESHOLD,
      windowStartMs,
      windowEndMs: referenceTimestampMs,
      isAnomaly: false,
      alertCode: null,
      deduplicatedIncidentId: null,
      proposedIncident: null,
      proposedOutboxAlert: null,
      summary: `${rolling10MinCount} / ${PRESIGN_ANOMALY_THRESHOLD} DOC_PRESIGN_GET events in rolling 10-minute window (normal velocity).`,
    };
  }

  const discoveredIso = Number.isFinite(referenceTimestampMs) && referenceTimestampMs > 0
    ? new Date(referenceTimestampMs).toISOString()
    : WORKSPACE_REFERENCE_NOW_ISO_UTC;
  const reportingYear = Number.parseInt(discoveredIso.slice(0, 4), 10) || 2026;
  const timers = evaluateSecurityIncidentTimers(
    {
      inc_discovered_at: discoveredIso,
      inc_involves_spi: true,
      inc_affected_subjects_count: rolling10MinCount,
      inc_status: "TRIAGE",
      inc_npc_notified_at: null,
    },
    discoveredIso
  );

  const existingDuplicate = findDeduplicatedBurstIncident(
    existingIncidents,
    actorUserId,
    referenceTimestampMs
  );

  const nextSeq = existingIncidents.length + 1;
  const incId =
    existingDuplicate?.inc_id ??
    `inc-${reportingYear}-${String(nextSeq).padStart(3, "0")}`;
  const incRefCode =
    existingDuplicate?.inc_ref_code ??
    `INC-${reportingYear}-${String(nextSeq).padStart(3, "0")}`;

  const proposedIncident: WorkspaceSecurityIncident = {
    inc_id: incId,
    inc_org_id: orgId,
    inc_ref_code: incRefCode,
    inc_title: `Bulk 201 Vault Download Burst Detected (${rolling10MinCount} GETs / 10m)`,
    inc_description: `Automated anomaly monitor detected ${rolling10MinCount} DOC_PRESIGN_GET requests by ${actorDisplayName} (${actorUserId}) within a rolling 10-minute window (threshold > ${PRESIGN_ANOMALY_THRESHOLD}). Escalated for immediate DPO & Owner triage.`,
    inc_status: "TRIAGE",
    inc_impact_confidentiality: true,
    inc_impact_integrity: false,
    inc_impact_availability: false,
    inc_involves_spi: true,
    inc_affected_subjects_count: rolling10MinCount,
    inc_is_notifiable_breach: timers.inc_is_notifiable_breach,
    inc_discovered_at: existingDuplicate?.inc_discovered_at ?? discoveredIso,
    inc_npc_72h_due_at:
      existingDuplicate?.inc_npc_72h_due_at ?? timers.inc_npc_72h_due_at,
    inc_npc_5d_full_due_at:
      existingDuplicate?.inc_npc_5d_full_due_at ??
      timers.inc_npc_5d_full_due_at,
    inc_npc_notified_at: existingDuplicate?.inc_npc_notified_at ?? null,
    inc_dbnms_ticket_ref: existingDuplicate?.inc_dbnms_ticket_ref ?? null,
    inc_remediation_summary:
      "Awaiting DPO triage: verify actor AAL2 session legitimacy, audit downloaded doc_ids, and evaluate NPC 72-hour notification requirement.",
    inc_reporting_year: reportingYear,
    inc_source: "VAULT_ANOMALY_DETECTOR",
    inc_anomaly_actor_mem_id: actorUserId,
    inc_anomaly_window_start_ms:
      existingDuplicate?.inc_anomaly_window_start_ms ?? referenceTimestampMs,
    inc_created_by_mem_id: "system-anomaly-detector",
    inc_updated_at_utc: discoveredIso,
  };

  const alertPayload = {
    event: "SECURITY_INCIDENT_DPO_ALERT",
    alert_code: "VAULT_PRESIGN_BURST_ANOMALY",
    inc_ref_code: incRefCode,
    actor_id: actorUserId,
    rolling_10m_count: rolling10MinCount,
    threshold: PRESIGN_ANOMALY_THRESHOLD,
    sla_minutes: DPO_ANOMALY_ALERT_SLA_MINS,
    npc_72h_due_at: proposedIncident.inc_npc_72h_due_at,
  };

  const proposedOutboxAlert: WorkspaceComplianceOutboxAlert = {
    obx_id: `obx-sec-burst-${nextSeq}`,
    obx_org_id: orgId,
    obx_inc_id: incId,
    obx_event_type: "SECURITY_INCIDENT_DPO_ALERT",
    obx_recipient_roles: ["ORG_OWNER", "DPO"],
    obx_sla_minutes: DPO_ANOMALY_ALERT_SLA_MINS,
    obx_endpoint_host: SYNTHETIC_DPO_ALERT_HOST,
    obx_status: "QUEUED",
    obx_payload_json: JSON.stringify(alertPayload, null, 2),
    obx_created_at: discoveredIso,
  };

  return {
    actorUserId,
    rolling10MinCount,
    threshold: PRESIGN_ANOMALY_THRESHOLD,
    windowStartMs,
    windowEndMs: referenceTimestampMs,
    isAnomaly: true,
    alertCode: "VAULT_PRESIGN_BURST_ANOMALY",
    deduplicatedIncidentId: existingDuplicate?.inc_id ?? null,
    proposedIncident,
    proposedOutboxAlert,
    summary: `Anomaly Alert (VAULT_PRESIGN_BURST_ANOMALY): ${rolling10MinCount} DOC_PRESIGN_GET downloads in rolling 10-minute window (> ${PRESIGN_ANOMALY_THRESHOLD}). ${existingDuplicate ? `Updated active TRIAGE incident ${incRefCode}` : `Opened TRIAGE incident ${incRefCode}`} and queued <15m DPO/Owner alert.`,
  };
}

/**
 * Computes deterministic NPC Circular 16-03 72-hour initial notification and
 * 5-day full report deadlines plus T-24h / T-12h / T-2h escalation checkpoints.
 */
export function evaluateSecurityIncidentTimers(
  input: {
    readonly inc_discovered_at: string;
    readonly inc_involves_spi: boolean;
    readonly inc_affected_subjects_count: number;
    readonly inc_status?: SecurityIncidentStatus;
    readonly inc_npc_notified_at?: string | null;
  },
  referenceNowIsoUtc: string = WORKSPACE_REFERENCE_NOW_ISO_UTC
): SecurityIncidentTimerEvaluation {
  const discoveredMs = Date.parse(input.inc_discovered_at);
  const safeDiscoveredMs = Number.isFinite(discoveredMs)
    ? discoveredMs
    : Date.parse(WORKSPACE_REFERENCE_NOW_ISO_UTC);
  const refMs = Date.parse(referenceNowIsoUtc);
  const safeRefMs = Number.isFinite(refMs)
    ? refMs
    : Date.parse(WORKSPACE_REFERENCE_NOW_ISO_UTC);

  const due72hMs = safeDiscoveredMs + NPC_INITIAL_BREACH_HOURS * HOURS_MS;
  const due5dMs = safeDiscoveredMs + NPC_FULL_REPORT_DAYS * DAY_MS;

  const diff72hMs = due72hMs - safeRefMs;
  const diff5dMs = due5dMs - safeRefMs;

  const isNotified =
    Boolean(input.inc_npc_notified_at) ||
    input.inc_status === "NPC_NOTIFIED" ||
    input.inc_status === "CLOSED";

  const isOverdue72h = !isNotified && diff72hMs < 0;
  const isOverdue5d = input.inc_status !== "CLOSED" && diff5dMs < 0;

  const clamped72hMs = Math.max(0, diff72hMs);
  const hoursRemaining72h = Math.floor(clamped72hMs / HOURS_MS);
  const minutesRemaining72h = Math.floor(
    (clamped72hMs % HOURS_MS) / (60 * 1000)
  );
  const hoursRemaining5d = Math.max(0, Math.floor(diff5dMs / HOURS_MS));

  const inc_is_notifiable_breach =
    input.inc_involves_spi === true ||
    input.inc_affected_subjects_count >= 100;

  const checkpointSpecs: readonly {
    readonly label: "T-24h" | "T-12h" | "T-2h";
    readonly hoursBeforeDeadline: 24 | 12 | 2;
  }[] = [
    { label: "T-24h", hoursBeforeDeadline: 24 },
    { label: "T-12h", hoursBeforeDeadline: 12 },
    { label: "T-2h", hoursBeforeDeadline: 2 },
  ];

  const checkpoints: NpcEscalationCheckpoint[] = checkpointSpecs.map((spec) => {
    const checkpointMs = due72hMs - spec.hoursBeforeDeadline * HOURS_MS;
    const dueAtUtc = new Date(checkpointMs).toISOString();

    if (isNotified) {
      return {
        label: spec.label,
        hoursBeforeDeadline: spec.hoursBeforeDeadline,
        dueAtUtc,
        status: "SATISFIED",
      };
    }

    if (safeRefMs >= checkpointMs) {
      return {
        label: spec.label,
        hoursBeforeDeadline: spec.hoursBeforeDeadline,
        dueAtUtc,
        status: "PASSED",
      };
    }

    const hoursToCheckpoint = (checkpointMs - safeRefMs) / HOURS_MS;
    return {
      label: spec.label,
      hoursBeforeDeadline: spec.hoursBeforeDeadline,
      dueAtUtc,
      status: hoursToCheckpoint <= 12 ? "ACTIVE_WINDOW" : "UPCOMING",
    };
  });

  return {
    inc_is_notifiable_breach,
    inc_discovered_at: new Date(safeDiscoveredMs).toISOString(),
    inc_npc_72h_due_at: new Date(due72hMs).toISOString(),
    inc_npc_5d_full_due_at: new Date(due5dMs).toISOString(),
    hoursRemaining72h,
    minutesRemaining72h,
    hoursRemaining5d,
    isOverdue72h,
    isOverdue5d,
    checkpoints,
  };
}

/**
 * Validates creating or updating a security incident record:
 * - Enforces `ORG_OWNER` or `mem_is_dpo` (`403_DPO_OR_OWNER_REQUIRED`)
 * - Validates >= 1 CIA triad impact flag (`422_CIA_IMPACT_REQUIRED`)
 * - Auto-derives `inc_is_notifiable_breach` and NPC 72h / 5d timers.
 */
export function validateSecurityIncidentMutation(params: {
  readonly actor: ActiveMemberContext;
  readonly input: SecurityIncidentMutationInput;
  readonly referenceNowIsoUtc?: string;
}): SecurityIncidentValidationResult {
  const {
    actor,
    input,
    referenceNowIsoUtc = WORKSPACE_REFERENCE_NOW_ISO_UTC,
  } = params;

  const isAuthorizedDpoOrOwner =
    (actor.isOwner || actor.mem_is_dpo) &&
    actor.capabilities.has("compliance.incidents.manage");

  if (!isAuthorizedDpoOrOwner) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_DPO_OR_OWNER_REQUIRED",
      message: `403 Forbidden (403_DPO_OR_OWNER_REQUIRED): Logging or modifying security incidents requires an active ORG_OWNER or designated Data Protection Officer (mem_is_dpo = true). Current actor ${actor.grp_code} is not authorized.`,
    };
  }

  const cleanedTitle = input.inc_title.trim();
  if (cleanedTitle.length < 5) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_INCIDENT_TITLE",
      message: "Enter a descriptive incident title (at least 5 characters).",
    };
  }

  const cleanedDescription = input.inc_description.trim();
  if (cleanedDescription.length < 10) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_INCIDENT_DESCRIPTION",
      message:
        "Provide an incident summary (at least 10 characters) detailing observed impact and scope.",
    };
  }

  if (
    !input.inc_impact_confidentiality &&
    !input.inc_impact_integrity &&
    !input.inc_impact_availability
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_CIA_IMPACT_REQUIRED",
      message:
        "422 Unprocessable Entity (422_CIA_IMPACT_REQUIRED): Select at least one CIA triad impact flag (Confidentiality, Integrity, or Availability).",
    };
  }

  if (
    !Number.isFinite(input.inc_affected_subjects_count) ||
    input.inc_affected_subjects_count < 0 ||
    !Number.isInteger(input.inc_affected_subjects_count)
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_AFFECTED_COUNT",
      message:
        "Affected data subjects count must be a whole number greater than or equal to 0.",
    };
  }

  const discoveredMs = Date.parse(input.inc_discovered_at);
  if (!Number.isFinite(discoveredMs)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_DISCOVERED_AT",
      message:
        "Provide a valid ISO UTC discovery timestamp (inc_discovered_at) to calculate NPC 72-hour and 5-day statutory timers.",
    };
  }

  const timers = evaluateSecurityIncidentTimers(
    {
      inc_discovered_at: new Date(discoveredMs).toISOString(),
      inc_involves_spi: input.inc_involves_spi,
      inc_affected_subjects_count: input.inc_affected_subjects_count,
      inc_status: input.inc_status ?? "TRIAGE",
      inc_npc_notified_at: input.inc_npc_notified_at ?? null,
    },
    referenceNowIsoUtc
  );

  const reportingYear =
    Number.parseInt(timers.inc_discovered_at.slice(0, 4), 10) || 2026;
  const cleanedDbnmsRef = input.inc_dbnms_ticket_ref?.trim() || null;
  const cleanedRemediation =
    input.inc_remediation_summary?.trim() ||
    "Initial containment and forensic triage underway.";

  return {
    ok: true,
    httpStatus: 200,
    cleanedTitle,
    cleanedDescription,
    cleanedRemediation,
    cleanedDbnmsRef,
    reportingYear,
    timers,
    message: timers.inc_is_notifiable_breach
      ? `Validated notifiable breach "${cleanedTitle}". Armed 72h NPC initial deadline (${timers.inc_npc_72h_due_at}) and 5-day full report deadline (${timers.inc_npc_5d_full_due_at}).`
      : `Validated non-notifiable security incident "${cleanedTitle}" for Annual Security Incident Report (ASIR) register tracking.`,
  };
}

/**
 * Generates an annual Jan 1–Dec 31 DBNMS / ASIR summary packet with CIA counts,
 * SPI tally, affected subjects, remediation breakdown, and deterministic SHA-256
 * manifest. Emits a valid Zero-Incident ASIR Declaration Packet (NPC Advisory
 * No. 2026-03, March 31 statutory filing deadline) when `incidents.length === 0`.
 */
export function buildDbnmsAsirPacket(params: {
  readonly year: number;
  readonly incidents: readonly WorkspaceSecurityIncident[];
  readonly orgName: string;
  readonly dpoName: string;
  readonly generatedAtIso: string;
}): WorkspaceDbnmsAsirPacket {
  const { year, incidents, orgName, dpoName, generatedAtIso } = params;
  const periodStartIso = `${year}-01-01`;
  const periodEndIso = `${year}-12-31`;
  const filingDeadlineIso = `${year + 1}-03-31`;

  const yearIncidents = incidents.filter(
    (inc) =>
      inc.inc_reporting_year === year ||
      inc.inc_discovered_at.startsWith(`${year}-`)
  );

  let notifiableBreachCount = 0;
  let nonNotifiableCount = 0;
  let confidentiality = 0;
  let integrity = 0;
  let availability = 0;
  let spiInvolvedCount = 0;
  let totalAffectedSubjects = 0;

  let triage = 0;
  let investigating = 0;
  let npcNotified = 0;
  let contained = 0;
  let closed = 0;

  for (const inc of yearIncidents) {
    if (inc.inc_is_notifiable_breach) notifiableBreachCount += 1;
    else nonNotifiableCount += 1;

    if (inc.inc_impact_confidentiality) confidentiality += 1;
    if (inc.inc_impact_integrity) integrity += 1;
    if (inc.inc_impact_availability) availability += 1;
    if (inc.inc_involves_spi) spiInvolvedCount += 1;
    totalAffectedSubjects += inc.inc_affected_subjects_count;

    if (inc.inc_status === "TRIAGE") triage += 1;
    else if (inc.inc_status === "INVESTIGATING") investigating += 1;
    else if (inc.inc_status === "NPC_NOTIFIED") npcNotified += 1;
    else if (inc.inc_status === "CONTAINED") contained += 1;
    else if (inc.inc_status === "CLOSED") closed += 1;
  }

  const isZeroIncidentDeclaration = yearIncidents.length === 0;
  const asirId = `asir-${year}-${isZeroIncidentDeclaration ? "zero" : String(yearIncidents.length).padStart(2, "0")}`;

  const manifestSha256 = computeDeterministicSha256Preview(
    `${asirId}|${orgName}|${dpoName}|${year}|${yearIncidents.length}|${notifiableBreachCount}|${confidentiality}|${integrity}|${availability}|${spiInvolvedCount}|${totalAffectedSubjects}|${generatedAtIso}`
  );

  const declarationStatement = isZeroIncidentDeclaration
    ? `Zero-Incident ASIR Declaration: ${orgName} formally attests that zero (0) personal data breaches or reportable security incidents occurred between ${periodStartIso} and ${periodEndIso}. Prepared for submission via the NPC Data Breach Notification Management System (DBNMS) on or before ${filingDeadlineIso} pursuant to NPC Advisory No. 2026-03.`
    : `Annual Security Incident Report (ASIR): ${orgName} recorded ${yearIncidents.length} security ${yearIncidents.length === 1 ? "incident" : "incidents"} (${notifiableBreachCount} notifiable breach${notifiableBreachCount === 1 ? "" : "es"}, ${nonNotifiableCount} non-notifiable) affecting ${totalAffectedSubjects} data subjects between ${periodStartIso} and ${periodEndIso}. Prepared for NPC DBNMS filing on or before ${filingDeadlineIso}.`;

  return {
    asir_id: asirId,
    year,
    period_start_iso: periodStartIso,
    period_end_iso: periodEndIso,
    filing_deadline_iso: filingDeadlineIso,
    org_name: orgName,
    dpo_name: dpoName,
    generated_at_iso: generatedAtIso,
    isZeroIncidentDeclaration,
    totalIncidents: yearIncidents.length,
    notifiableBreachCount,
    nonNotifiableCount,
    ciaCounts: {
      confidentiality,
      integrity,
      availability,
    },
    spiInvolvedCount,
    totalAffectedSubjects,
    remediationStatus: {
      triage,
      investigating,
      npcNotified,
      contained,
      closed,
    },
    statutoryBasis:
      "RA 10173 · NPC Circular 16-03 & NPC Advisory No. 2026-03 (March 31 DBNMS / ASIR Filing)",
    declarationStatement,
    manifestSha256,
  };
}

/**
 * Validates toggling organization-wide optional AI features
 * (`org_ai_features_enabled`, default `false`):
 * - Enforces `ORG_OWNER` (`403_OWNER_ONLY_CONTROL` for Global `PEOPLE_ADMIN` / others)
 * - Requires explicit unchecked-by-default PIA attestation when enabling
 *   (`422_PIA_ATTESTATION_REQUIRED` under NPC Circular 2026-01).
 */
export function validateAiGovernanceToggle(params: {
  readonly actor: ActiveMemberContext;
  readonly nextEnabled: boolean;
  readonly piaAttested: boolean;
}): AiGovernanceToggleValidationResult {
  const { actor, nextEnabled, piaAttested } = params;

  if (
    !actor.isOwner ||
    !actor.capabilities.has("compliance.ai_governance.manage")
  ) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OWNER_ONLY_CONTROL",
      message: `403 Forbidden (403_OWNER_ONLY_CONTROL): Toggling org_ai_features_enabled is restricted strictly to an active ORG_OWNER. Security group ${actor.grp_code} lacks compliance.ai_governance.manage authority.`,
    };
  }

  if (nextEnabled && !piaAttested) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_PIA_ATTESTATION_REQUIRED",
      message:
        "422 Unprocessable Entity (422_PIA_ATTESTATION_REQUIRED): Check the NPC Circular 2026-01 Privacy Impact Assessment (PIA) & Human-in-the-Loop transparency attestation before enabling optional AI features.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    nextEnabled,
    message: nextEnabled
      ? "Enabled optional AI-assisted features (org_ai_features_enabled = true) with recorded NPC Circular 2026-01 PIA attestation. All automated actions log aud_actor_type = AI_ASSISTED."
      : "Disabled optional AI features (org_ai_features_enabled = false). Deterministic Mode Active — zero automated profiling or algorithmic decision-making.",
  };
}
