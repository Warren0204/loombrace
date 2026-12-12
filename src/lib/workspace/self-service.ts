/**
 * Pure deterministic Daily Self-Service Policy & Validation Engine for `/me`.
 *
 * Architectural & AppSec Guarantees:
 * - Strictly separates identity from authorization: enforces ownership (`emp_id`),
 *   `permission_groups` capabilities, and numeric entitlement caps
 *   (`ent_max_file_bytes`) — NEVER inspects `emp_job_title` and NEVER branches
 *   on hardcoded plan names.
 * - Reuses `OperationalPresenceStatus` from `operations-engine.ts`,
 *   `mapOperationalPresenceCode()` from `team-access.ts`, and
 *   `computeNsdOverlap()` / `validateShiftBreakPolicy()` from
 *   `break-validator.ts` without duplicating statutory math or presence enums.
 * - Enforces RA 10173 Sec. 16(c) self-scoping, Cross-Employee BOLA Wall
 *   (`403_CROSS_EMPLOYEE_VAULT_DENIED`), Anti-Self-Approval
 *   (`403_SELF_VERIFICATION_BLOCKED`), Tier-2 ENF Notarization Lock
 *   (`409_REQUIRES_ENF_NOTARIZATION`), Pan American interrupted-meal
 *   compensable-time reclassification, and upload MIME/byte validation.
 * - Zero DOM, React, storage, or network dependencies so Phase B+ server
 *   handlers can reuse every function verbatim.
 */

import {
  computeNsdOverlap,
  formatMinutesToLocalTime,
  validateShiftBreakPolicy,
  type NsdOverlapSummary,
  type ShiftBreakPolicyResult,
} from "@/lib/attendance/break-validator";
import { computeShiftDurationMins } from "@/lib/fixtures/org-setup";
import type {
  DtrExceptionType,
  WorkspaceAttendancePresence,
} from "@/lib/fixtures/workspace-operations";
import type { WorkspaceShiftPolicy } from "@/lib/fixtures/workspace-org";
import {
  SC_ACCREDITED_ENF_PROVIDERS,
  SYNTHETIC_CLIENT_IP_PLACEHOLDER,
  SYNTHETIC_USER_AGENT_SUMMARY,
  type WorkspaceEsignCertificate,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import type { WorkspaceProbationPlan } from "@/lib/fixtures/workspace-team";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import type { OperationalPresenceStatus } from "@/lib/workspace/operations-engine";
import {
  mapOperationalPresenceCode,
  type ActiveMemberContext,
  type AuthzEmployeeNode,
  type TeamOperationalPresenceCode,
} from "@/lib/workspace/team-access";

export type SelfPresencePunchAction =
  | "CLOCK_IN"
  | "START_SHORT_BREAK"
  | "START_MEAL_BREAK"
  | "BACK_TO_WORK"
  | "CLOCK_OUT";

export type SelfPresencePunchDecision =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly nextStatus: OperationalPresenceStatus;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_SELF_PUNCH_ONLY"
        | "403_CAPABILITY_REQUIRED"
        | "422_EMPLOYEE_ATTENDANCE_EXEMPT"
        | "409_ALREADY_CLOCKED_IN"
        | "409_SHIFT_NOT_STARTED"
        | "409_ALREADY_WORKING";
      readonly message: string;
    };

export interface MealDutyFreeReclassificationInput {
  readonly shiftStartLocal: string;
  readonly shiftEndLocal: string;
  readonly ianaTimezone: string;
  readonly mealStartOffsetMins: number;
  readonly mealDurationMins: number;
  readonly mealIsPaidBySec7: boolean;
  readonly brkIsDutyFree: boolean;
}

export interface MealDutyFreeReclassificationResult {
  readonly brk_is_duty_free: boolean;
  readonly reclassifiedAsCompensable: boolean;
  readonly reclassificationCode:
    | "DUTY_FREE_UNPAID_MEAL"
    | "SEC7_SHORTENED_MEAL_PAID"
    | "PAN_AMERICAN_COMPENSABLE_MEAL";
  readonly shiftDurationMins: number;
  readonly mealDurationMins: number;
  readonly baselineCompensableMins: number;
  readonly effectiveCompensableMins: number;
  readonly compensableDeltaMins: number;
  readonly nsd: NsdOverlapSummary;
  readonly shortBreakGuardrail: ShiftBreakPolicyResult;
  readonly statutoryCitation: string;
  readonly summary: string;
}

export interface OvernightShiftAnchorSummary {
  readonly isOvernight: boolean;
  readonly shiftDurationMins: number;
  readonly shiftWindowLocal: string;
  readonly anchoredShiftDate: string;
  readonly anchorExplanation: string;
}

/**
 * Strictly operational department presence row for `/me`.
 * Excludes emails, display job titles, government IDs, and clinical metadata.
 */
export interface DepartmentPresenceBoardRow {
  readonly emp_id: string;
  readonly emp_code: string;
  readonly displayName: string;
  readonly ou_id: string;
  readonly ouName: string;
  readonly rawStatus: OperationalPresenceStatus;
  readonly statusCode: TeamOperationalPresenceCode;
  readonly expected_return_at: string | null;
  readonly overbreakMins: number;
  readonly shiftLabel: string;
  readonly att_shift_date: string;
  readonly att_iana_timezone: string;
  readonly isSelf: boolean;
}

export interface ResolvedDtrApprover {
  readonly approverEmpId: string | null;
  readonly approverCode: string | null;
  readonly approverName: string;
  readonly routingNote: string;
}

export type SelfDtrSubmissionValidation =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly approver: ResolvedDtrApprover;
      readonly typeLabel: string;
      readonly cleanedAdjustment: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "422_INVALID_SHIFT_DATE"
        | "422_ADJUSTMENT_TOO_SHORT";
      readonly message: string;
    };

export const ALLOWED_SELF_UPLOAD_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

const ALLOWED_UPLOAD_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg"]);
const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  ".svg",
  ".html",
  ".htm",
  ".xhtml",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".ps1",
  ".js",
  ".mjs",
  ".cjs",
  ".php",
  ".py",
]);

export type SelfDocumentUploadValidation =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedFileName: string;
      readonly normalizedMimeType: (typeof ALLOWED_SELF_UPLOAD_MIME_TYPES)[number];
      readonly fileBytes: number;
      readonly sha256Preview: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 413 | 415 | 422;
      readonly code:
        | "403_CROSS_EMPLOYEE_VAULT_DENIED"
        | "409_REQUIRES_ENF_NOTARIZATION"
        | "409_SLOT_NOT_UPLOADABLE"
        | "413_FILE_TOO_LARGE"
        | "415_UNSUPPORTED_MIME_TYPE"
        | "422_EMPTY_FILE"
        | "422_ESIGN_SLOT_NOT_UPLOAD";
      readonly message: string;
    };

export interface SelfVaultVerificationGuardResult {
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly code: "403_SELF_VERIFICATION_BLOCKED";
  readonly actorMemId: string;
  readonly actorGroupCode: string;
  readonly targetDocId: string;
  readonly statutoryBasis: string;
  readonly message: string;
}

export interface CrossEmployeeVaultGuardResult {
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly code: "403_CROSS_EMPLOYEE_VAULT_DENIED";
  readonly actorEmpId: string;
  readonly actorGroupCode: string;
  readonly requestedDocId: string;
  readonly documentPayload: null;
  readonly filenameRedacted: true;
  readonly ownerMetadataRedacted: true;
  readonly statutoryBasis: "RA 10173 Sec. 16(c) & OWASP API1:2023 BOLA Defense";
  readonly message: string;
}

export interface Tier2EnfNotarizationGuardResult {
  readonly allowed: false;
  readonly httpStatus: 409;
  readonly code: "409_REQUIRES_ENF_NOTARIZATION";
  readonly docId: string;
  readonly tplRequiresNotarization: true;
  readonly statutoryBasis: "SC A.M. No. 24-10-14-SC";
  readonly accreditedProviders: readonly string[];
  readonly message: string;
}

export type Tier1EsignValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedSignature: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CROSS_EMPLOYEE_VAULT_DENIED"
        | "409_REQUIRES_ENF_NOTARIZATION"
        | "409_ALREADY_SIGNED"
        | "422_NOT_TIER1_ESIGN_DOCUMENT"
        | "422_CONSENT_REQUIRED"
        | "422_SIGNATURE_REQUIRED";
      readonly message: string;
    };

export type ProbationAcknowledgmentValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedSignature: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_CROSS_EMPLOYEE_PROBATION_DENIED"
        | "409_ALREADY_ACKNOWLEDGED"
        | "422_CONSENT_REQUIRED"
        | "422_SIGNATURE_REQUIRED";
      readonly message: string;
    };

export const DTR_EXCEPTION_TYPE_LABELS: Record<DtrExceptionType, string> = {
  MISSED_CLOCK_OUT: "Missed Clock-Out",
  OVERBREAK_VARIANCE: "Overbreak Variance",
  LATE_MEAL_START: "Late Meal Start",
  INTERRUPTED_MEAL: "Interrupted Meal (Pan American)",
};

function parseLocalTimeMins(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return 0;
  const hours = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const mins = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  return hours * 60 + mins;
}

/**
 * Pure deterministic low-entropy SHA-256 preview generator (`sha256:xxxxxxxx…xxxx`)
 * aligned with existing fixture previews and safe for Gitleaks CI.
 */
export function computeDeterministicSha256Preview(seedText: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let idx = 0; idx < seedText.length; idx += 1) {
    const code = seedText.charCodeAt(idx);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + idx;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const head = (h1 >>> 0).toString(16).padStart(8, "0");
  const tail = ((h2 >>> 0) & 0xffff).toString(16).padStart(4, "0");
  return `sha256:${head}…${tail}`;
}

export function formatBytesReadable(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

/**
 * Validates self-service shift and break punch transitions strictly for the
 * active employee using canonical `OperationalPresenceStatus` values.
 */
export function evaluateSelfPresencePunch(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpId: string;
  readonly isAttendanceTracked: boolean;
  readonly currentStatus: OperationalPresenceStatus;
  readonly action: SelfPresencePunchAction;
}): SelfPresencePunchDecision {
  const { actor, targetEmpId, isAttendanceTracked, currentStatus, action } =
    params;

  if (!actor.capabilities.has("self.attendance.punch")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks self.attendance.punch capability.`,
    };
  }

  if (actor.emp_id !== targetEmpId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_PUNCH_ONLY",
      message:
        "403 Forbidden: Self-service shift and break punches can only be recorded for your own employee record.",
    };
  }

  if (!isAttendanceTracked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_EMPLOYEE_ATTENDANCE_EXEMPT",
      message:
        "Your profile is marked attendance-exempt (is_attendance_tracked = false). Shift punches and break alerts do not apply.",
    };
  }

  if (action === "CLOCK_IN") {
    if (currentStatus !== "OFF_SHIFT") {
      return {
        ok: false,
        httpStatus: 409,
        code: "409_ALREADY_CLOCKED_IN",
        message:
          "You are already clocked in for this shift. Use Back to Work or Clock Out instead.",
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "WORKING",
      message: "Clocked in — status synced to WORKING.",
    };
  }

  if (currentStatus === "OFF_SHIFT") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SHIFT_NOT_STARTED",
      message:
        "Clock in first before starting a break, meal, or clocking out.",
    };
  }

  if (action === "START_SHORT_BREAK") {
    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "ON_SHORT_BREAK",
      message: "Started paid short rest break (ON_SHORT_BREAK).",
    };
  }

  if (action === "START_MEAL_BREAK") {
    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "ON_MEAL_BREAK",
      message: "Started meal break (ON_MEAL_BREAK).",
    };
  }

  if (action === "BACK_TO_WORK") {
    if (currentStatus === "WORKING") {
      return {
        ok: false,
        httpStatus: 409,
        code: "409_ALREADY_WORKING",
        message: "Your live status is already WORKING.",
      };
    }
    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "WORKING",
      message: "Returned from break — status synced to WORKING.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    nextStatus: "OFF_SHIFT",
    message: "Clocked out — status synced to OFF_SHIFT (CLOCKED_OUT).",
  };
}

/**
 * Evaluates the Pan American interrupted-meal compensable-time reclassification
 * rule (`brk_is_duty_free = false`) by reusing `computeNsdOverlap()` and
 * `validateShiftBreakPolicy()` from `break-validator.ts`.
 */
export function evaluateMealDutyFreeReclassification(
  input: MealDutyFreeReclassificationInput
): MealDutyFreeReclassificationResult {
  const shiftDurationMins = computeShiftDurationMins(
    input.shiftStartLocal,
    input.shiftEndLocal
  );

  const shortBreakGuardrail = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "SHORT_BREAK",
    shortBreakDurationMins: 15,
    requestedIsPaid: true,
    actorGroup: "EMPLOYEE",
    actualBreakElapsedMins: 22,
  });

  const baselineCompensableMins = input.mealIsPaidBySec7
    ? shiftDurationMins
    : Math.max(0, shiftDurationMins - input.mealDurationMins);

  if (input.mealIsPaidBySec7) {
    const nsd = computeNsdOverlap(
      input.shiftStartLocal,
      shiftDurationMins,
      input.ianaTimezone
    );
    return {
      brk_is_duty_free: input.brkIsDutyFree,
      reclassifiedAsCompensable: true,
      reclassificationCode: "SEC7_SHORTENED_MEAL_PAID",
      shiftDurationMins,
      mealDurationMins: input.mealDurationMins,
      baselineCompensableMins,
      effectiveCompensableMins: shiftDurationMins,
      compensableDeltaMins: 0,
      nsd,
      shortBreakGuardrail,
      statutoryCitation:
        "Labor Code Art. 85 & IRR Book III Rule I Sec. 7 (Shortened Meal)",
      summary: `Shortened meal (${input.mealDurationMins}m) is already credited as compensable working time under Sec. 7.`,
    };
  }

  if (!input.brkIsDutyFree) {
    // Pan American rule: interrupted / non-duty-free meal becomes compensable hours worked
    const nsd = computeNsdOverlap(
      input.shiftStartLocal,
      shiftDurationMins,
      input.ianaTimezone
    );
    return {
      brk_is_duty_free: false,
      reclassifiedAsCompensable: true,
      reclassificationCode: "PAN_AMERICAN_COMPENSABLE_MEAL",
      shiftDurationMins,
      mealDurationMins: input.mealDurationMins,
      baselineCompensableMins,
      effectiveCompensableMins: shiftDurationMins,
      compensableDeltaMins: input.mealDurationMins,
      nsd,
      shortBreakGuardrail,
      statutoryCitation:
        "Pan American World Airways System (PH) v. Pan American Employees Association (G.R. No. L-16275) & Labor Code Art. 85",
      summary: `Interrupted Meal active (brk_is_duty_free = false): Employee was not completely relieved from duty, so the ${input.mealDurationMins}m meal is reclassified as compensable working time (+${input.mealDurationMins}m, total ${shiftDurationMins}m compensable; submit a DTR correction for supervisor review).`,
    };
  }

  const nsd = computeNsdOverlap(
    input.shiftStartLocal,
    shiftDurationMins,
    input.ianaTimezone,
    {
      offsetMins: input.mealStartOffsetMins,
      durationMins: input.mealDurationMins,
    }
  );

  return {
    brk_is_duty_free: true,
    reclassifiedAsCompensable: false,
    reclassificationCode: "DUTY_FREE_UNPAID_MEAL",
    shiftDurationMins,
    mealDurationMins: input.mealDurationMins,
    baselineCompensableMins,
    effectiveCompensableMins: baselineCompensableMins,
    compensableDeltaMins: 0,
    nsd,
    shortBreakGuardrail,
    statutoryCitation:
      "Labor Code Art. 85 — Standard duty-free 60-minute meal period (non-compensable)",
    summary: `Duty-free meal active (brk_is_duty_free = true): ${input.mealDurationMins}m uninterrupted meal excluded from compensable working hours (${baselineCompensableMins}m net payable).`,
  };
}

/**
 * Computes overnight shift wrap metadata and `att_shift_date` anchor clarity.
 */
export function resolveOvernightShiftAnchor(params: {
  readonly shiftStartLocal: string;
  readonly shiftEndLocal: string;
  readonly shiftDate: string;
}): OvernightShiftAnchorSummary {
  const startMins = parseLocalTimeMins(params.shiftStartLocal);
  const endMins = parseLocalTimeMins(params.shiftEndLocal);
  const isOvernight = endMins <= startMins;
  const shiftDurationMins = computeShiftDurationMins(
    params.shiftStartLocal,
    params.shiftEndLocal
  );
  const shiftWindowLocal = `${formatMinutesToLocalTime(startMins)}–${formatMinutesToLocalTime(endMins)}`;

  return {
    isOvernight,
    shiftDurationMins,
    shiftWindowLocal,
    anchoredShiftDate: params.shiftDate,
    anchorExplanation: isOvernight
      ? `Overnight shift crosses midnight; all post-midnight punches stay anchored to start date ${params.shiftDate} (att_shift_date) so DTR and NSD never split across calendar days.`
      : `All punches for this shift anchor to ${params.shiftDate} (att_shift_date). Overnight schedules (e.g., 21:00–06:00) similarly remain anchored to their shift-start date.`,
  };
}

/**
 * Filters and projects strictly operational Department Break Presence rows
 * for the active employee's own `ou_id` (zero emails, job titles, government
 * IDs, or cross-OU records).
 */
export function filterDepartmentPresenceBoard(params: {
  readonly actor: ActiveMemberContext;
  readonly employees: readonly AuthzEmployeeNode[];
  readonly presenceRecords: readonly WorkspaceAttendancePresence[];
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly shiftPolicy: WorkspaceShiftPolicy;
  readonly defaultTimezone: string;
}): readonly DepartmentPresenceBoardRow[] {
  const {
    actor,
    employees,
    presenceRecords,
    orgUnits,
    shiftPolicy,
    defaultTimezone,
  } = params;

  if (!actor.capabilities.has("self.presence.view_ou")) {
    return [];
  }

  const unitById = new Map(orgUnits.map((unit) => [unit.ou_id, unit]));
  const presenceByEmpId = new Map(
    presenceRecords.map((rec) => [rec.att_emp_id, rec])
  );
  const ouName =
    unitById.get(actor.primaryOuId)?.ou_name ?? actor.primaryOuName;

  return employees
    .filter(
      (emp) =>
        emp.emp_lifecycle_status === "ACTIVE" &&
        emp.is_attendance_tracked &&
        emp.emp_ou_id === actor.primaryOuId
    )
    .map((emp) => {
      const rec = presenceByEmpId.get(emp.emp_id);
      const rawStatus: OperationalPresenceStatus =
        rec?.att_presence_status ?? "OFF_SHIFT";

      return {
        emp_id: emp.emp_id,
        emp_code: emp.emp_code,
        displayName: emp.emp_legal_full_name,
        ou_id: emp.emp_ou_id,
        ouName,
        rawStatus,
        statusCode: mapOperationalPresenceCode(rawStatus),
        expected_return_at: rec?.att_expected_return_local ?? null,
        overbreakMins: rec?.att_overbreak_mins ?? 0,
        shiftLabel:
          rec?.shf_label ??
          `${shiftPolicy.shf_name} (${shiftPolicy.shf_start_local}–${shiftPolicy.shf_end_local})`,
        att_shift_date: rec?.att_shift_date ?? "2026-12-12",
        att_iana_timezone: rec?.att_iana_timezone ?? defaultTimezone,
        isSelf: emp.emp_id === actor.emp_id,
      };
    })
    .sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });
}

/**
 * Resolves the active employee's strict reporting-line DTR approver from
 * `emp_reports_to_emp_id` (zero self-approval permitted on `/me`).
 */
export function resolveDtrCorrectionApprover(params: {
  readonly actor: ActiveMemberContext;
  readonly employees: readonly AuthzEmployeeNode[];
}): ResolvedDtrApprover {
  const { actor, employees } = params;
  const directManager = actor.reportsToEmpId
    ? employees.find(
        (emp) =>
          emp.emp_id === actor.reportsToEmpId &&
          emp.emp_lifecycle_status === "ACTIVE"
      )
    : undefined;

  if (directManager) {
    return {
      approverEmpId: directManager.emp_id,
      approverCode: directManager.emp_code,
      approverName: directManager.emp_legal_full_name,
      routingNote: `Routed directly to ${directManager.emp_legal_full_name} (${directManager.emp_code}) via emp_reports_to_emp_id and visible up your reporting chain on Team Floor.`,
    };
  }

  return {
    approverEmpId: null,
    approverCode: null,
    approverName: "Co-Owner / People Admin Reviewer",
    routingNote:
      "Top-level account: routed to a separate co-owner or authorized HR reviewer (Anti-Self-Approval enforced).",
  };
}

/**
 * Validates a self-service DTR correction request prior to appending a
 * `PENDING` exception into `WorkspaceStateProvider.dtrExceptions`.
 */
export function validateSelfDtrCorrectionSubmission(params: {
  readonly actor: ActiveMemberContext;
  readonly shiftDate: string;
  readonly excType: DtrExceptionType;
  readonly requestedAdjustment: string;
  readonly employees: readonly AuthzEmployeeNode[];
}): SelfDtrSubmissionValidation {
  const { actor, shiftDate, excType, requestedAdjustment, employees } = params;

  if (!actor.capabilities.has("self.dtr.request_correction")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks self.dtr.request_correction capability.`,
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(shiftDate.trim())) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_SHIFT_DATE",
      message: "Select a valid shift date (YYYY-MM-DD) for the DTR correction.",
    };
  }

  const cleanedAdjustment = requestedAdjustment.trim();
  if (cleanedAdjustment.length < 10) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_ADJUSTMENT_TOO_SHORT",
      message:
        "Provide at least 10 characters explaining the missed punch, break variance, or interrupted meal details.",
    };
  }

  const approver = resolveDtrCorrectionApprover({ actor, employees });

  return {
    ok: true,
    httpStatus: 200,
    approver,
    typeLabel: DTR_EXCEPTION_TYPE_LABELS[excType],
    cleanedAdjustment,
  };
}

/**
 * Strictly self-scopes 201 dossier rows (`doc_emp_id === actor.emp_id`) under
 * RA 10173 Sec. 16(c) right of data-subject access.
 */
export function filterOwnEmployeeDocuments(
  actor: ActiveMemberContext,
  documents: readonly WorkspaceSelfDocument[]
): readonly WorkspaceSelfDocument[] {
  if (!actor.capabilities.has("self.vault.view_own")) {
    return [];
  }
  return documents.filter((doc) => doc.doc_emp_id === actor.emp_id);
}

/**
 * Validates metadata-only 201 file upload / resubmission strictly against
 * ownership, slot eligibility, numeric `ent_max_file_bytes` (never plan names),
 * and the strict MIME/extension allowlist (`application/pdf`, `image/png`,
 * `image/jpeg`). Rejects SVG, HTML, and executable uploads.
 */
export function validateSelfDocumentUpload(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fileBytes: number;
  readonly maxFileBytes: number;
}): SelfDocumentUploadValidation {
  const { actor, doc, fileName, mimeType, fileBytes, maxFileBytes } = params;

  if (doc.doc_emp_id !== actor.emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CROSS_EMPLOYEE_VAULT_DENIED",
      message:
        "403 Forbidden: You may only upload files to your own 201 document slots.",
    };
  }

  if (doc.tpl_requires_notarization) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_REQUIRES_ENF_NOTARIZATION",
      message:
        "409 Conflict (REQUIRES_ENF_NOTARIZATION): Notarization-bound instruments require physical or SC-accredited ENF notarization handoff rather than direct self-upload.",
    };
  }

  if (doc.tpl_requires_esign) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_ESIGN_SLOT_NOT_UPLOAD",
      message:
        "This slot uses Tier-1 RA 8792 electronic signature. Use Open RA 8792 E-Sign to complete it.",
    };
  }

  if (doc.doc_status !== "PENDING" && doc.doc_status !== "NEEDS_RESUBMISSION") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SLOT_NOT_UPLOADABLE",
      message: `Slot ${doc.doc_id} is currently ${doc.doc_status} and does not require a new upload.`,
    };
  }

  const normalizedFileName = fileName.trim();
  const lowerName = normalizedFileName.toLowerCase();
  const dotIdx = lowerName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : "";
  const normalizedMime = mimeType.trim().toLowerCase();

  // Check for blocked extensions anywhere in double extensions (e.g., payload.svg.pdf or run.exe)
  const segments = lowerName.split(".");
  const hasBlockedSegment = segments
    .slice(1)
    .some((segment) => BLOCKED_EXECUTABLE_EXTENSIONS.has(`.${segment}`));

  const isAllowedMime = (
    ALLOWED_SELF_UPLOAD_MIME_TYPES as readonly string[]
  ).includes(normalizedMime);

  if (
    !normalizedFileName ||
    !isAllowedMime ||
    !ALLOWED_UPLOAD_EXTENSIONS.has(ext) ||
    hasBlockedSegment
  ) {
    return {
      ok: false,
      httpStatus: 415,
      code: "415_UNSUPPORTED_MIME_TYPE",
      message: `415 Unsupported Media Type: "${normalizedFileName || "file"}" (${normalizedMime || "unknown MIME"}) rejected. Only PDF (application/pdf), PNG (image/png), and JPEG (image/jpeg) are permitted — SVG, HTML, and executable payloads are blocked.`,
    };
  }

  if (!Number.isFinite(fileBytes) || fileBytes <= 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_EMPTY_FILE",
      message: "File size must be greater than 0 bytes.",
    };
  }

  if (fileBytes > maxFileBytes) {
    return {
      ok: false,
      httpStatus: 413,
      code: "413_FILE_TOO_LARGE",
      message: `413 Payload Too Large: "${normalizedFileName}" (${formatBytesReadable(fileBytes)}) exceeds the active ent_max_file_bytes limit of ${formatBytesReadable(maxFileBytes)}.`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    normalizedFileName,
    normalizedMimeType:
      normalizedMime as (typeof ALLOWED_SELF_UPLOAD_MIME_TYPES)[number],
    fileBytes,
    sha256Preview: computeDeterministicSha256Preview(
      `${doc.doc_id}|${actor.emp_id}|${normalizedFileName}|${fileBytes}`
    ),
    message: `Validated "${normalizedFileName}" (${formatBytesReadable(fileBytes)}, ${normalizedMime}) against ent_max_file_bytes (${formatBytesReadable(maxFileBytes)}). Submitted for HR verification.`,
  };
}

/**
 * Always fails closed with `403_SELF_VERIFICATION_BLOCKED` confirming that
 * employees (and even privileged actors on their own records) cannot verify
 * their own 201 uploads.
 */
export function evaluateSelfVaultVerificationGuard(
  actor: ActiveMemberContext,
  targetDoc: Pick<WorkspaceSelfDocument, "doc_id" | "doc_emp_id">
): SelfVaultVerificationGuardResult {
  return {
    allowed: false,
    httpStatus: 403,
    code: "403_SELF_VERIFICATION_BLOCKED",
    actorMemId: actor.mem_id,
    actorGroupCode: actor.grp_code,
    targetDocId: targetDoc.doc_id,
    statutoryBasis:
      "OWASP ASVS 5.0.0 L2 Segregation of Duties & Anti-Self-Approval Policy",
    message: `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Security group ${actor.grp_code} (${actor.mem_id}) cannot verify their own 201 upload (${targetDoc.doc_id}). Document verification must be completed by an independent authorized HR reviewer.`,
  };
}

/**
 * Enforces the Cross-Employee BOLA Wall (`403_CROSS_EMPLOYEE_VAULT_DENIED`)
 * with zero metadata disclosure when an employee attempts a direct fetch
 * against another employee's `doc_id`.
 */
export function evaluateCrossEmployeeVaultAccess(
  actor: ActiveMemberContext,
  targetDoc: Pick<WorkspaceSelfDocument, "doc_id" | "doc_emp_id">
):
  | { readonly allowed: true; readonly httpStatus: 200 }
  | CrossEmployeeVaultGuardResult {
  if (
    targetDoc.doc_emp_id === actor.emp_id &&
    actor.capabilities.has("self.vault.view_own")
  ) {
    return { allowed: true, httpStatus: 200 };
  }

  return {
    allowed: false,
    httpStatus: 403,
    code: "403_CROSS_EMPLOYEE_VAULT_DENIED",
    actorEmpId: actor.emp_id,
    actorGroupCode: actor.grp_code,
    requestedDocId: targetDoc.doc_id,
    documentPayload: null,
    filenameRedacted: true,
    ownerMetadataRedacted: true,
    statutoryBasis: "RA 10173 Sec. 16(c) & OWASP API1:2023 BOLA Defense",
    message: `403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): Direct fetch against teammate record ${targetDoc.doc_id} blocked. Zero document metadata, filenames, or owner identifiers disclosed.`,
  };
}

/**
 * Deterministic Tier-2 SC A.M. No. 24-10-14-SC Electronic Notarization
 * guardrail (`409 Conflict: REQUIRES_ENF_NOTARIZATION`).
 */
export function evaluateTier2EnfNotarizationGuard(
  doc: Pick<WorkspaceSelfDocument, "doc_id" | "doc_title">
): Tier2EnfNotarizationGuardResult {
  return {
    allowed: false,
    httpStatus: 409,
    code: "409_REQUIRES_ENF_NOTARIZATION",
    docId: doc.doc_id,
    tplRequiresNotarization: true,
    statutoryBasis: "SC A.M. No. 24-10-14-SC",
    accreditedProviders: [...SC_ACCREDITED_ENF_PROVIDERS],
    message: `409 Conflict (REQUIRES_ENF_NOTARIZATION): "${doc.doc_title}" requires notarization under SC A.M. No. 24-10-14-SC. Native RA 8792 e-sign is permanently disabled — complete notarization physically or via an SC-accredited ENF (${SC_ACCREDITED_ENF_PROVIDERS.join(", ")}).`,
  };
}

/**
 * Validates a Tier-1 RA 8792 electronic signature submission (pre-unchecked
 * NPC Advisory 2025-02 affirmative consent + typed signature + non-notarized
 * document guard).
 */
export function validateTier1EsignSubmission(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly consentChecked: boolean;
  readonly typedSignature: string;
}): Tier1EsignValidationResult {
  const { actor, doc, consentChecked, typedSignature } = params;

  if (doc.doc_emp_id !== actor.emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CROSS_EMPLOYEE_VAULT_DENIED",
      message:
        "403 Forbidden: You may only execute electronic signatures assigned to your own employee record.",
    };
  }

  if (doc.tpl_requires_notarization) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_REQUIRES_ENF_NOTARIZATION",
      message: evaluateTier2EnfNotarizationGuard(doc).message,
    };
  }

  if (!doc.tpl_requires_esign || doc.esg_tier !== "TIER_1_RA8792") {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_NOT_TIER1_ESIGN_DOCUMENT",
      message:
        "Selected document is not configured for Tier-1 RA 8792 native electronic signature.",
    };
  }

  if (doc.esg_certificate !== null) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_SIGNED",
      message: `Document ${doc.doc_id} was already executed under RA 8792 (${doc.esg_certificate.esg_pdf_sha256_hash}).`,
    };
  }

  if (!consentChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_CONSENT_REQUIRED",
      message:
        "Explicit RA 10173 / RA 8792 consent checkbox must be checked affirmatively before signing (NPC Advisory 2025-02).",
    };
  }

  const cleanedSignature = typedSignature.trim();
  if (cleanedSignature.length < 3) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SIGNATURE_REQUIRED",
      message:
        "Enter your typed full legal name (at least 3 characters) to execute the Tier-1 RA 8792 signature.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    cleanedSignature,
    message: "Tier-1 RA 8792 signature payload validated.",
  };
}

/**
 * Builds the tamper-evident Tier-1 RA 8792 Certificate of Completion metadata
 * with Gitleaks-safe RFC 5737 placeholder IP and low-entropy SHA-256 preview.
 */
export function buildTier1CertificateOfCompletion(params: {
  readonly actor: ActiveMemberContext;
  readonly signerEmail: string;
  readonly docId: string;
  readonly esgId: string;
  readonly tplCode: string;
  readonly tplVersion: string;
  readonly typedSignature: string;
  readonly signedAtUtc: string;
}): WorkspaceEsignCertificate {
  const usrSuffix = params.actor.emp_id.replace(/^emp-/, "") || "001";
  const digest = computeDeterministicSha256Preview(
    `${params.docId}|${params.esgId}|${params.actor.emp_id}|${params.tplCode}|${params.tplVersion}|${params.typedSignature}|${params.signedAtUtc}`
  );

  return {
    esg_id: params.esgId,
    esg_signer_usr_id: `usr-${usrSuffix}`,
    esg_signer_email: params.signerEmail,
    esg_typed_signature: params.typedSignature,
    esg_signed_at: params.signedAtUtc,
    esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
    esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
    esg_tpl_code: params.tplCode,
    esg_tpl_version: params.tplVersion,
    esg_pdf_sha256_hash: digest,
    esg_consent_recorded: true,
    esg_statutory_basis:
      "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
  };
}

/**
 * Validates employee e-acknowledgment of their own probation evaluation
 * (supports immediate testing out of the box and live sync with `/team`
 * supervisor notes, recommendations, and HR final outcomes).
 */
export function validateProbationAcknowledgment(params: {
  readonly actor: ActiveMemberContext;
  readonly plan: WorkspaceProbationPlan;
  readonly consentChecked: boolean;
  readonly typedSignature: string;
}): ProbationAcknowledgmentValidationResult {
  const { actor, plan, consentChecked, typedSignature } = params;

  if (!actor.capabilities.has("self.probation.acknowledge")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks self.probation.acknowledge capability.`,
    };
  }

  if (plan.ppl_emp_id !== actor.emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CROSS_EMPLOYEE_PROBATION_DENIED",
      message:
        "403 Forbidden: You may only e-acknowledge your own probation evaluation record.",
    };
  }

  if (plan.evl_acknowledged_at !== null) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_ACKNOWLEDGED",
      message: `Probation evaluation for ${plan.ppl_id} was already e-acknowledged at ${plan.evl_acknowledged_at}.`,
    };
  }

  if (!consentChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_CONSENT_REQUIRED",
      message:
        "Check the affirmative acknowledgment box before submitting your electronic acknowledgment (NPC Advisory 2025-02).",
    };
  }

  const cleanedSignature = typedSignature.trim();
  if (cleanedSignature.length < 3) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SIGNATURE_REQUIRED",
      message:
        "Enter your typed full legal name (at least 3 characters) to record your evaluation e-acknowledgment.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    cleanedSignature,
    message: "Probation evaluation e-acknowledgment validated.",
  };
}
