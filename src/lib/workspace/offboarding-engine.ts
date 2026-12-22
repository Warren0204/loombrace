/**
 * Pure deterministic Structured Offboarding, IT Asset Custody, Exit Clearance
 * Gate, DOLE LA 06-20 Statutory Deadline, RFC 4180 CSV & COE PDF Engine.
 *
 * Zero React, DOM, database, or network dependencies (100% unit-testable).
 * Exact integer centavos throughout to eliminate floating-point drift.
 */

import { sanitizeCsvCell } from "@/lib/workspace/operations-engine";

export type AssetCategory =
  | "LAPTOP"
  | "MONITOR"
  | "ACCESS_BADGE"
  | "HARDWARE_SECURITY_KEY"
  | "MOBILE_DEVICE"
  | "PERIPHERAL"
  | "OTHER";

export type AssetStatus =
  | "AVAILABLE"
  | "ASSIGNED"
  | "RETURN_PENDING"
  | "RETURNED"
  | "LOST_OR_DAMAGED"
  | "RETIRED";

export type OffboardingReason =
  | "VOLUNTARY_RESIGNATION"
  | "INVOLUNTARY_TERMINATION"
  | "END_OF_CONTRACT"
  | "PROBATION_NON_REGULARIZATION"
  | "RETIREMENT"
  | "MUTUAL_SEPARATION";

export type OffboardingCaseStatus =
  | "INITIATED"
  | "IN_CLEARANCE"
  | "CLEARED_FOR_FINAL_PAY"
  | "COMPLETED"
  | "CANCELLED";

export type ClearanceDepartment =
  | "IT_ASSETS"
  | "FINANCE"
  | "MANAGER_HANDOVER"
  | "HR_DOCUMENTS";

export type ClearanceItemStatus = "PENDING" | "CLEARED" | "WAIVED" | "BLOCKED";

export const REQUIRED_CLEARANCE_DEPARTMENTS: readonly ClearanceDepartment[] = [
  "IT_ASSETS",
  "FINANCE",
  "MANAGER_HANDOVER",
  "HR_DOCUMENTS",
] as const;

export const ASSET_CATEGORY_LABELS: Record<AssetCategory, string> = {
  LAPTOP: "Laptop",
  MONITOR: "Monitor",
  ACCESS_BADGE: "Access Badge",
  HARDWARE_SECURITY_KEY: "Hardware Security Key",
  MOBILE_DEVICE: "Mobile Device",
  PERIPHERAL: "Peripheral",
  OTHER: "Other",
};

export const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
  AVAILABLE: "Available",
  ASSIGNED: "Assigned",
  RETURN_PENDING: "Return Pending",
  RETURNED: "Returned",
  LOST_OR_DAMAGED: "Lost / Damaged",
  RETIRED: "Retired",
};

export const OFFBOARDING_REASON_LABELS: Record<OffboardingReason, string> = {
  VOLUNTARY_RESIGNATION: "Voluntary Resignation",
  INVOLUNTARY_TERMINATION: "Involuntary Termination",
  END_OF_CONTRACT: "End of Contract",
  PROBATION_NON_REGULARIZATION: "Probation Non-Regularization",
  RETIREMENT: "Retirement",
  MUTUAL_SEPARATION: "Mutual Separation",
};

export const OFFBOARDING_STATUS_LABELS: Record<OffboardingCaseStatus, string> = {
  INITIATED: "Initiated",
  IN_CLEARANCE: "In Clearance",
  CLEARED_FOR_FINAL_PAY: "Cleared for Final Pay",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export const CLEARANCE_DEPARTMENT_LABELS: Record<ClearanceDepartment, string> = {
  IT_ASSETS: "IT Assets",
  FINANCE: "Finance",
  MANAGER_HANDOVER: "Manager Handover",
  HR_DOCUMENTS: "HR Documents",
};

export const CLEARANCE_STATUS_LABELS: Record<ClearanceItemStatus, string> = {
  PENDING: "Pending",
  CLEARED: "Cleared",
  WAIVED: "Waived",
  BLOCKED: "Blocked",
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseUtcIsoDate(isoDate: string): Date {
  if (!ISO_DATE_RE.test(isoDate)) {
    throw new Error(`Invalid ISO date "${isoDate}". Expected YYYY-MM-DD.`);
  }
  const [yStr, mStr, dStr] = isoDate.split("-");
  const y = Number.parseInt(yStr!, 10);
  const m = Number.parseInt(mStr!, 10);
  const d = Number.parseInt(dStr!, 10);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date "${isoDate}".`);
  }
  return parsed;
}

function formatUtcIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * PH DOLE Labor Advisory No. 06-20: final pay must be released within 30
 * calendar days from the date of separation / last working day.
 */
export function computeDoleFinalPayDeadline(lastWorkingDateIso: string): string {
  const d = parseUtcIsoDate(lastWorkingDateIso);
  d.setUTCDate(d.getUTCDate() + 30);
  return formatUtcIsoDate(d);
}

/**
 * PH DOLE Labor Advisory No. 06-20: Certificate of Employment (COE) must be
 * issued within 3 working days (Mon-Fri) from request.
 */
export function computeCoeSlaDeadline(requestDateIso: string): string {
  const d = parseUtcIsoDate(requestDateIso);
  let remaining = 3;
  while (remaining > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return formatUtcIsoDate(d);
}

export interface ClearanceGateItemInput {
  readonly clrDepartment: ClearanceDepartment;
  readonly clrStatus: ClearanceItemStatus;
}

export interface ClearanceGateAssetInput {
  readonly astStatus: AssetStatus;
  readonly astReplacementValueCentavos: number;
}

export interface ClearanceGateEvaluation {
  readonly readyForFinalPay: boolean;
  readonly blockingCode:
    | "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE"
    | "409_CLEARANCE_INCOMPLETE"
    | null;
  readonly blockingDepartments: readonly ClearanceDepartment[];
  readonly openAssetCount: number;
  readonly lostAssetCount: number;
  readonly unreturnedAssetDeductionCentavos: number;
}

/**
 * Evaluates whether all 4 required department clearances are CLEARED or WAIVED
 * and zero IT assets remain in open custody (`ASSIGNED` | `RETURN_PENDING`).
 * Aggregates exact integer centavos for any `LOST_OR_DAMAGED` assets attributed
 * to the employee.
 */
export function evaluateClearanceGate(
  clearances: readonly ClearanceGateItemInput[],
  employeeAssets: readonly ClearanceGateAssetInput[]
): ClearanceGateEvaluation {
  const statusByDept = new Map<ClearanceDepartment, ClearanceItemStatus>();
  for (const item of clearances) {
    statusByDept.set(item.clrDepartment, item.clrStatus);
  }

  const blockingDepartments: ClearanceDepartment[] = [];
  for (const dept of REQUIRED_CLEARANCE_DEPARTMENTS) {
    const status = statusByDept.get(dept);
    if (status !== "CLEARED" && status !== "WAIVED") {
      blockingDepartments.push(dept);
    }
  }

  let openAssetCount = 0;
  let lostAssetCount = 0;
  let unreturnedAssetDeductionCentavos = 0;

  for (const asset of employeeAssets) {
    if (
      asset.astStatus === "ASSIGNED" ||
      asset.astStatus === "RETURN_PENDING"
    ) {
      openAssetCount += 1;
    } else if (asset.astStatus === "LOST_OR_DAMAGED") {
      lostAssetCount += 1;
      const safeVal = Number.isFinite(asset.astReplacementValueCentavos)
        ? Math.max(0, Math.trunc(asset.astReplacementValueCentavos))
        : 0;
      unreturnedAssetDeductionCentavos += safeVal;
    }
  }

  let blockingCode: ClearanceGateEvaluation["blockingCode"] = null;
  if (openAssetCount > 0) {
    blockingCode = "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE";
  } else if (blockingDepartments.length > 0) {
    blockingCode = "409_CLEARANCE_INCOMPLETE";
  }

  return {
    readyForFinalPay: blockingCode === null,
    blockingCode,
    blockingDepartments,
    openAssetCount,
    lostAssetCount,
    unreturnedAssetDeductionCentavos,
  };
}

export type OffboardingTransitionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly httpStatus: 409;
      readonly code:
        | "409_CANNOT_CANCEL_AFTER_KILL_SWITCH"
        | "409_KILL_SWITCH_REQUIRED_BEFORE_COMPLETE"
        | "409_INVALID_OFFBOARDING_TRANSITION";
      readonly message: string;
    };

const ALLOWED_TRANSITIONS: Record<
  OffboardingCaseStatus,
  readonly OffboardingCaseStatus[]
> = {
  INITIATED: ["IN_CLEARANCE", "CLEARED_FOR_FINAL_PAY", "CANCELLED"],
  IN_CLEARANCE: ["CLEARED_FOR_FINAL_PAY", "CANCELLED"],
  CLEARED_FOR_FINAL_PAY: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

/**
 * Validates offboarding state-machine transitions and enforces the kill-switch
 * invariants:
 * - Cancellation is permanently blocked once the atomic 4-step kill switch ran.
 * - Completion is strictly blocked until the kill switch has executed.
 */
export function validateOffboardingTransition(
  currentStatus: OffboardingCaseStatus,
  nextStatus: OffboardingCaseStatus,
  hasKillSwitchExecuted: boolean
): OffboardingTransitionResult {
  if (nextStatus === "CANCELLED" && hasKillSwitchExecuted) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_CANNOT_CANCEL_AFTER_KILL_SWITCH",
      message:
        "Cannot cancel an offboarding case after the atomic access kill switch has executed.",
    };
  }

  if (nextStatus === "COMPLETED" && !hasKillSwitchExecuted) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_KILL_SWITCH_REQUIRED_BEFORE_COMPLETE",
      message:
        "Execute the atomic access kill switch before completing this offboarding case.",
    };
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus];
  if (!allowed.includes(nextStatus)) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_INVALID_OFFBOARDING_TRANSITION",
      message: `Invalid offboarding transition from ${currentStatus} to ${nextStatus}.`,
    };
  }

  return { ok: true };
}

/**
 * Formats exact integer centavos as a deterministic currency string (e.g. `PHP 12,500.00`).
 */
export function formatPhpCentavos(
  centavos: number,
  currency: string = "PHP"
): string {
  const safe = Number.isFinite(centavos) ? Math.trunc(centavos) : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const wholeGrouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency.toUpperCase()} ${sign}${wholeGrouped}.${frac}`;
}

export interface OffboardingClearanceCsvRow {
  readonly caseId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly orgUnitName: string;
  readonly reason: OffboardingReason;
  readonly noticeDate: string;
  readonly lastWorkingDate: string;
  readonly finalPayDueDate: string;
  readonly status: OffboardingCaseStatus;
  readonly killSwitchExecuted: boolean;
  readonly itAssetsStatus: ClearanceItemStatus;
  readonly financeStatus: ClearanceItemStatus;
  readonly managerHandoverStatus: ClearanceItemStatus;
  readonly hrDocumentsStatus: ClearanceItemStatus;
  readonly openAssetCount: number;
  readonly unreturnedAssetDeductionCentavos: number;
  readonly finalPayPayrollPeriodCode: string | null;
  readonly coeIssued: boolean;
}

export const OFFBOARDING_CLEARANCE_CSV_HEADERS = [
  "case_id",
  "employee_code",
  "employee_name",
  "org_unit",
  "separation_reason",
  "notice_date",
  "last_working_date",
  "final_pay_due_date",
  "case_status",
  "kill_switch_executed",
  "it_assets_clearance",
  "finance_clearance",
  "manager_handover_clearance",
  "hr_documents_clearance",
  "open_asset_count",
  "unreturned_asset_deduction_php",
  "final_pay_period_code",
  "coe_issued",
] as const;

export function buildOffboardingClearanceCsv(
  rows: readonly OffboardingClearanceCsvRow[]
): string {
  const headerLine = OFFBOARDING_CLEARANCE_CSV_HEADERS.map((h) =>
    sanitizeCsvCell(h)
  ).join(",");

  const dataLines = rows.map((r) => {
    const deductionDecimal = (
      Math.max(0, Math.trunc(r.unreturnedAssetDeductionCentavos)) / 100
    ).toFixed(2);
    return [
      sanitizeCsvCell(r.caseId),
      sanitizeCsvCell(r.empCode),
      sanitizeCsvCell(r.empLegalFullName),
      sanitizeCsvCell(r.orgUnitName),
      sanitizeCsvCell(r.reason),
      sanitizeCsvCell(r.noticeDate),
      sanitizeCsvCell(r.lastWorkingDate),
      sanitizeCsvCell(r.finalPayDueDate),
      sanitizeCsvCell(r.status),
      sanitizeCsvCell(r.killSwitchExecuted ? "YES" : "NO"),
      sanitizeCsvCell(r.itAssetsStatus),
      sanitizeCsvCell(r.financeStatus),
      sanitizeCsvCell(r.managerHandoverStatus),
      sanitizeCsvCell(r.hrDocumentsStatus),
      sanitizeCsvCell(r.openAssetCount),
      sanitizeCsvCell(deductionDecimal),
      sanitizeCsvCell(r.finalPayPayrollPeriodCode ?? ""),
      sanitizeCsvCell(r.coeIssued ? "YES" : "NO"),
    ].join(",");
  });

  return [headerLine, ...dataLines].join("\r\n");
}

export interface AssetRegisterCsvRow {
  readonly assetTag: string;
  readonly category: AssetCategory;
  readonly modelName: string;
  readonly serialNumber: string | null;
  readonly status: AssetStatus;
  readonly orgUnitName: string;
  readonly assignedEmpCode: string | null;
  readonly assignedEmpName: string | null;
  readonly assignedAtUtc: string | null;
  readonly returnedAtUtc: string | null;
  readonly returnCondition: string | null;
  readonly replacementValueCentavos: number;
}

export const ASSET_REGISTER_CSV_HEADERS = [
  "asset_tag",
  "category",
  "model_name",
  "serial_number",
  "status",
  "org_unit",
  "assigned_employee_code",
  "assigned_employee_name",
  "assigned_at_utc",
  "returned_at_utc",
  "return_condition",
  "replacement_value_php",
] as const;

export function buildAssetRegisterCsv(
  rows: readonly AssetRegisterCsvRow[]
): string {
  const headerLine = ASSET_REGISTER_CSV_HEADERS.map((h) =>
    sanitizeCsvCell(h)
  ).join(",");

  const dataLines = rows.map((r) => {
    const valDecimal = (
      Math.max(0, Math.trunc(r.replacementValueCentavos)) / 100
    ).toFixed(2);
    return [
      sanitizeCsvCell(r.assetTag),
      sanitizeCsvCell(r.category),
      sanitizeCsvCell(r.modelName),
      sanitizeCsvCell(r.serialNumber ?? ""),
      sanitizeCsvCell(r.status),
      sanitizeCsvCell(r.orgUnitName),
      sanitizeCsvCell(r.assignedEmpCode ?? ""),
      sanitizeCsvCell(r.assignedEmpName ?? ""),
      sanitizeCsvCell(r.assignedAtUtc ?? ""),
      sanitizeCsvCell(r.returnedAtUtc ?? ""),
      sanitizeCsvCell(r.returnCondition ?? ""),
      sanitizeCsvCell(valDecimal),
    ].join(",");
  });

  return [headerLine, ...dataLines].join("\r\n");
}

export interface CoePdfInput {
  readonly orgName: string;
  readonly coeReferenceNo: string;
  readonly docId: string;
  readonly caseId: string;
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly jobTitle: string;
  readonly orgUnitName: string;
  readonly startDate: string;
  readonly lastWorkingDate: string;
  readonly includeCompensation: boolean;
  readonly monthlyBasicCentavos?: number | null;
  readonly currency?: string;
  readonly signatoryName: string;
  readonly signatoryRole: string;
  readonly issuedAtUtc: string;
  readonly verificationDigestHint: string;
}

/**
 * Pure ASCII-safe page builder for PH DOLE Labor Advisory No. 06-20
 * Certificate of Employment (COE).
 *
 * Strictly neutral statutory wording: NEVER accepts or renders adverse
 * termination reasons or internal exit notes.
 */
export function buildCoePdfPages(
  input: CoePdfInput
): readonly (readonly string[])[] {
  const compensationLines =
    input.includeCompensation &&
    typeof input.monthlyBasicCentavos === "number" &&
    input.monthlyBasicCentavos >= 0
      ? [
          "",
          `Monthly Basic Compensation : ${formatPhpCentavos(input.monthlyBasicCentavos, input.currency ?? "PHP")}`,
          "Compensation Disclosure    : Included upon authorized request from payroll master.",
        ]
      : [];

  const page1: string[] = [
    "CERTIFICATE OF EMPLOYMENT",
    "Issued pursuant to PH DOLE Labor Advisory No. 06-20",
    "================================================================================",
    "",
    `Employer Legal Name        : ${input.orgName}`,
    `COE Reference Number       : ${input.coeReferenceNo}`,
    `Vault Document ID          : ${input.docId}`,
    `Offboarding Case Ref       : ${input.caseId}`,
    `Issued At (UTC)            : ${input.issuedAtUtc}`,
    "",
    "--------------------------------------------------------------------------------",
    "",
    "TO WHOM IT MAY CONCERN:",
    "",
    "This is to certify that the individual identified below was employed with",
    `${input.orgName} under the following official service record:`,
    "",
    `Employee Full Name         : ${input.employeeName}`,
    `Employee Code              : ${input.employeeCode}`,
    `Position / Job Title       : ${input.jobTitle}`,
    `Organization Unit          : ${input.orgUnitName}`,
    `Employment Start Date      : ${input.startDate}`,
    `Last Working / End Date    : ${input.lastWorkingDate}`,
    ...compensationLines,
    "",
    "This certification is issued solely as an official record of employment",
    "duration and designation in compliance with statutory labor guidance.",
    "It is issued upon request for lawful employment or verification purposes.",
    "",
    "--------------------------------------------------------------------------------",
    "",
    `Authorized Signatory       : ${input.signatoryName}`,
    `Signatory Role             : ${input.signatoryRole}`,
    `Issuing Organization       : ${input.orgName}`,
    "",
    "--------------------------------------------------------------------------------",
    "ARCHIVAL & INTEGRITY METADATA",
    "Retention Class            : CIVIL_CONTRACT_4Y (Civil Code Art. 1146)",
    `Verification Scope         : ${input.verificationDigestHint}`,
    "Integrity Notice           : Verified against SHA-256 digest stored in the",
    "                             organization's tamper-evident 201 Vault.",
  ];

  return [page1];
}
