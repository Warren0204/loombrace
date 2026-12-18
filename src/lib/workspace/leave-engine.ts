/**
 * Pure deterministic Leave & Time-Off Accruals, Statutory Floors, Tenure,
 * Working-Day, Overlap, Carry-Over, and PH SIL Monetization Engine.
 *
 * Architectural & Statutory Guarantees:
 * - Zero React, DOM, DB, storage, or network dependencies (reused verbatim by
 *   server Route Handlers, client live previews, and Vitest unit suites).
 * - Exact integer hundredths ("day-cents", x100) arithmetic eliminates JS
 *   IEEE-754 floating-point drift across fractional/half-day operations.
 * - Philippine statutory floors:
 *   - Service Incentive Leave (PH_SIL): Labor Code Art. 95 & Omnibus Rules Book
 *     III Rule V Sec. 5 (>= 5.00 paid days/yr, cash-convertible, 12m tenure).
 *   - Expanded Maternity Leave (PH_MATERNITY): RA 11210 (>= 105.00 calendar days).
 *   - Paternity Leave (PH_PATERNITY): RA 8187 (>= 7.00 days).
 *   - Expanded Solo Parents Leave (PH_SOLO_PARENT): RA 11861 (>= 7.00 days).
 *   - Anti-VAWC Leave (PH_VAWC): RA 9262 (>= 10.00 days).
 *   - Magna Carta of Women Special Leave (PH_MAGNA_CARTA): RA 9710 (>= 60.00 calendar days).
 */

export type LeaveJurisdiction = "PH" | "GLOBAL";

export type LeaveCategory =
  | "PH_SIL"
  | "VACATION"
  | "SICK"
  | "PH_MATERNITY"
  | "PH_PATERNITY"
  | "PH_SOLO_PARENT"
  | "PH_VAWC"
  | "PH_MAGNA_CARTA"
  | "UNPAID_LWOP"
  | "GLOBAL_PTO"
  | "OTHER";

export type LeaveAccrualMethod =
  | "ANNUAL_GRANT"
  | "MONTHLY_ACCRUAL"
  | "STATUTORY_EVENT";

export type LeaveRequestStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export type LeaveLedgerEntryType =
  | "ANNUAL_GRANT"
  | "MONTHLY_ACCRUAL"
  | "CARRY_OVER"
  | "REQUEST_HOLD"
  | "REQUEST_RELEASE"
  | "REQUEST_DEDUCT"
  | "SIL_MONETIZATION"
  | "HR_ADJUSTMENT";

export type LeaveHalfDaySlot = "FIRST_HALF" | "SECOND_HALF";

export interface LeavePolicyPreset {
  readonly code: string;
  readonly name: string;
  readonly category: LeaveCategory;
  readonly jurisdiction: LeaveJurisdiction;
  readonly isPaid: boolean;
  readonly isStatutory: boolean;
  readonly annualEntitlementDays: number;
  readonly accrualMethod: LeaveAccrualMethod;
  readonly maxCarryOverDays: number;
  readonly isConvertibleToCash: boolean;
  readonly minTenureMonths: number;
  readonly requiresAttachment: boolean;
  readonly attachmentIsMedicalSpi: boolean;
  readonly allowHalfDay: boolean;
  readonly statutoryCitation: string;
}

export interface LeavePolicyRuleInput {
  readonly category: LeaveCategory;
  readonly jurisdiction: LeaveJurisdiction;
  readonly isPaid: boolean;
  readonly isStatutory: boolean;
  readonly annualEntitlementDays: number;
  readonly maxCarryOverDays: number;
  readonly isConvertibleToCash: boolean;
  readonly minTenureMonths: number;
  readonly isActive: boolean;
}

export type LeavePolicyValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 422;
      readonly code:
        | "422_PH_SIL_STATUTORY_FLOOR"
        | "422_PH_STATUTORY_LEAVE_FLOOR"
        | "422_INVALID_POLICY_BOUNDS";
      readonly message: string;
    };

export interface LeaveBalanceAmounts {
  readonly accruedDays: number | string;
  readonly carriedOverDays: number | string;
  readonly usedDays: number | string;
  readonly pendingDays: number | string;
  readonly monetizedDays: number | string;
}

export interface ComputeLeaveRequestDaysInput {
  readonly startDate: string;
  readonly endDate: string;
  readonly isHalfDay: boolean;
  readonly halfDaySlot?: LeaveHalfDaySlot | null;
  /** ISO day-of-week numbers (0 = Sun, 1 = Mon, ..., 6 = Sat). Defaults to Mon–Fri [1,2,3,4,5]. */
  readonly workDaysMask?: readonly number[];
  /** When true (e.g., RA 11210 Maternity or RA 9710 Magna Carta), counts continuous calendar days. */
  readonly countCalendarDays?: boolean;
}

export type ComputeLeaveRequestDaysResult =
  | {
      readonly ok: true;
      readonly requestedDays: number;
      readonly requestedDaysFixed: string;
      readonly requestedDayCents: number;
      readonly calendarDayCount: number;
      readonly cycleYear: number;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 422;
      readonly code:
        | "422_INVALID_LEAVE_DATE_RANGE"
        | "422_HALF_DAY_SINGLE_DATE_REQUIRED"
        | "422_HALF_DAY_SLOT_REQUIRED"
        | "422_NO_WORKDAYS_IN_RANGE";
      readonly message: string;
    };

export interface LeaveRequestOverlapCandidate {
  readonly lvrId?: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly isHalfDay: boolean;
  readonly halfDaySlot?: LeaveHalfDaySlot | null;
  readonly status: LeaveRequestStatus;
}

export interface ValidateLeaveRequestSubmissionInput {
  readonly policy: {
    readonly category: LeaveCategory;
    readonly isActive: boolean;
    readonly allowHalfDay: boolean;
    readonly minTenureMonths: number;
  };
  readonly balance: LeaveBalanceAmounts | null;
  readonly employeeActualStartDate: string | null;
  readonly startDate: string;
  readonly endDate: string;
  readonly isHalfDay: boolean;
  readonly halfDaySlot?: LeaveHalfDaySlot | null;
  readonly existingRequests: readonly LeaveRequestOverlapCandidate[];
  readonly workDaysMask?: readonly number[];
  readonly countCalendarDays?: boolean;
}

export type ValidateLeaveRequestSubmissionResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly requestedDays: number;
      readonly requestedDaysFixed: string;
      readonly requestedDayCents: number;
      readonly cycleYear: number;
      readonly availableDaysBefore: number;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 409 | 422;
      readonly code:
        | "422_POLICY_INACTIVE"
        | "422_HALF_DAY_NOT_ALLOWED"
        | "422_INVALID_LEAVE_DATE_RANGE"
        | "422_HALF_DAY_SINGLE_DATE_REQUIRED"
        | "422_HALF_DAY_SLOT_REQUIRED"
        | "422_NO_WORKDAYS_IN_RANGE"
        | "422_TENURE_REQUIREMENT_NOT_MET"
        | "409_LEAVE_DATE_OVERLAP"
        | "422_INSUFFICIENT_LEAVE_BALANCE";
      readonly message: string;
    };

export interface YearEndCarryOverAndSilResult {
  readonly unusedDays: number;
  readonly unusedDaysFixed: string;
  readonly carryOverDays: number;
  readonly carryOverDaysFixed: string;
  readonly cashConvertibleDays: number;
  readonly cashConvertibleDaysFixed: string;
  readonly forfeitedDays: number;
  readonly forfeitedDaysFixed: string;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DEFAULT_WORKDAYS_MASK: readonly number[] = [1, 2, 3, 4, 5];
const MAX_LEAVE_RANGE_CALENDAR_DAYS = 366;

export const LEAVE_CATEGORY_LABELS: Readonly<Record<LeaveCategory, string>> = {
  PH_SIL: "Service Incentive Leave (SIL)",
  VACATION: "Vacation Leave",
  SICK: "Sick Leave",
  PH_MATERNITY: "Expanded Maternity Leave",
  PH_PATERNITY: "Paternity Leave",
  PH_SOLO_PARENT: "Solo Parent Leave",
  PH_VAWC: "Anti-VAWC Leave",
  PH_MAGNA_CARTA: "Magna Carta Special Leave",
  UNPAID_LWOP: "Leave Without Pay (LWOP)",
  GLOBAL_PTO: "Paid Time Off (PTO)",
  OTHER: "Other Leave",
};

export const LEAVE_STATUTORY_CITATIONS: Readonly<Record<LeaveCategory, string>> =
  {
    PH_SIL: "Labor Code Art. 95 · Omnibus Rules Book III Rule V Sec. 5",
    VACATION: "Company Policy (Convertible / Carry-Over Cap)",
    SICK: "Company Policy · RA 10173 Sec. 26(b) Medical SPI",
    PH_MATERNITY: "RA 11210 (Expanded Maternity Leave Law · 105 Calendar Days)",
    PH_PATERNITY: "RA 8187 (Paternity Leave Act · 7 Days)",
    PH_SOLO_PARENT: "RA 11861 (Expanded Solo Parents Welfare Act · 7 Days)",
    PH_VAWC: "RA 9262 (Anti-VAWC Act · 10 Days · Sensitive SPI)",
    PH_MAGNA_CARTA: "RA 9710 (Magna Carta of Women · 60 Calendar Days · Medical SPI)",
    UNPAID_LWOP: "Unpaid Leave Subject to Manager / HR Approval",
    GLOBAL_PTO: "Global Company Paid Time Off Policy",
    OTHER: "Organization Leave Policy",
  };

export const CALENDAR_DAY_STATUTORY_CATEGORIES: ReadonlySet<LeaveCategory> =
  new Set<LeaveCategory>(["PH_MATERNITY", "PH_MAGNA_CARTA"]);

export const MEDICAL_SPI_LEAVE_CATEGORIES: ReadonlySet<LeaveCategory> =
  new Set<LeaveCategory>(["SICK", "PH_MATERNITY", "PH_MAGNA_CARTA", "PH_VAWC"]);

export function usesCalendarDayCounting(category: LeaveCategory): boolean {
  return CALENDAR_DAY_STATUTORY_CATEGORIES.has(category);
}

export function isMedicalSpiLeaveCategory(category: LeaveCategory): boolean {
  return MEDICAL_SPI_LEAVE_CATEGORIES.has(category);
}

export const PH_DEFAULT_LEAVE_POLICIES: readonly LeavePolicyPreset[] = [
  {
    code: "PH_SIL",
    name: "Service Incentive Leave (SIL)",
    category: "PH_SIL",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 5,
    accrualMethod: "ANNUAL_GRANT",
    maxCarryOverDays: 0,
    isConvertibleToCash: true,
    minTenureMonths: 12,
    requiresAttachment: false,
    attachmentIsMedicalSpi: false,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_SIL,
  },
  {
    code: "VACATION",
    name: "Vacation Leave",
    category: "VACATION",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: false,
    annualEntitlementDays: 10,
    accrualMethod: "MONTHLY_ACCRUAL",
    maxCarryOverDays: 5,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: false,
    attachmentIsMedicalSpi: false,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.VACATION,
  },
  {
    code: "SICK",
    name: "Sick Leave",
    category: "SICK",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: false,
    annualEntitlementDays: 10,
    accrualMethod: "ANNUAL_GRANT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: true,
    attachmentIsMedicalSpi: true,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.SICK,
  },
  {
    code: "PH_MATERNITY",
    name: "Expanded Maternity Leave",
    category: "PH_MATERNITY",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 105,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: true,
    attachmentIsMedicalSpi: true,
    allowHalfDay: false,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_MATERNITY,
  },
  {
    code: "PH_PATERNITY",
    name: "Paternity Leave",
    category: "PH_PATERNITY",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 7,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: true,
    attachmentIsMedicalSpi: false,
    allowHalfDay: false,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_PATERNITY,
  },
  {
    code: "PH_SOLO_PARENT",
    name: "Solo Parent Leave",
    category: "PH_SOLO_PARENT",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 7,
    accrualMethod: "ANNUAL_GRANT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 6,
    requiresAttachment: true,
    attachmentIsMedicalSpi: false,
    allowHalfDay: false,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_SOLO_PARENT,
  },
  {
    code: "PH_VAWC",
    name: "Anti-VAWC Leave",
    category: "PH_VAWC",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 10,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: true,
    attachmentIsMedicalSpi: true,
    allowHalfDay: false,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_VAWC,
  },
  {
    code: "PH_MAGNA_CARTA",
    name: "Magna Carta Special Leave for Women",
    category: "PH_MAGNA_CARTA",
    jurisdiction: "PH",
    isPaid: true,
    isStatutory: true,
    annualEntitlementDays: 60,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 6,
    requiresAttachment: true,
    attachmentIsMedicalSpi: true,
    allowHalfDay: false,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.PH_MAGNA_CARTA,
  },
  {
    code: "UNPAID_LWOP",
    name: "Leave Without Pay (LWOP)",
    category: "UNPAID_LWOP",
    jurisdiction: "PH",
    isPaid: false,
    isStatutory: false,
    annualEntitlementDays: 0,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: false,
    attachmentIsMedicalSpi: false,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.UNPAID_LWOP,
  },
] as const;

export const GLOBAL_DEFAULT_LEAVE_POLICIES: readonly LeavePolicyPreset[] = [
  {
    code: "GLOBAL_PTO",
    name: "Paid Time Off (PTO)",
    category: "GLOBAL_PTO",
    jurisdiction: "GLOBAL",
    isPaid: true,
    isStatutory: false,
    annualEntitlementDays: 15,
    accrualMethod: "MONTHLY_ACCRUAL",
    maxCarryOverDays: 5,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: false,
    attachmentIsMedicalSpi: false,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.GLOBAL_PTO,
  },
  {
    code: "SICK",
    name: "Sick Leave",
    category: "SICK",
    jurisdiction: "GLOBAL",
    isPaid: true,
    isStatutory: false,
    annualEntitlementDays: 10,
    accrualMethod: "ANNUAL_GRANT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: true,
    attachmentIsMedicalSpi: true,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.SICK,
  },
  {
    code: "UNPAID_LWOP",
    name: "Leave Without Pay (LWOP)",
    category: "UNPAID_LWOP",
    jurisdiction: "GLOBAL",
    isPaid: false,
    isStatutory: false,
    annualEntitlementDays: 0,
    accrualMethod: "STATUTORY_EVENT",
    maxCarryOverDays: 0,
    isConvertibleToCash: false,
    minTenureMonths: 0,
    requiresAttachment: false,
    attachmentIsMedicalSpi: false,
    allowHalfDay: true,
    statutoryCitation: LEAVE_STATUTORY_CITATIONS.UNPAID_LWOP,
  },
] as const;

export function getDefaultLeavePoliciesForJurisdiction(
  jurisdiction: LeaveJurisdiction
): readonly LeavePolicyPreset[] {
  return jurisdiction === "GLOBAL"
    ? GLOBAL_DEFAULT_LEAVE_POLICIES
    : PH_DEFAULT_LEAVE_POLICIES;
}

/**
 * Converts a numeric or decimal-string leave day value into exact integer
 * hundredths ("day-cents") to prevent IEEE-754 floating-point drift.
 */
export function toDayCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/**
 * Converts integer day-cents back into a clean finite number (max 2 decimals).
 */
export function fromDayCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * Formats integer day-cents or numeric leave days as an exact `0.00` SQL-safe string.
 */
export function formatLeaveDays(value: number | string): string {
  const cents = toDayCents(value);
  return (cents / 100).toFixed(2);
}

function parseStrictIsoDateUtc(raw: string): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly dateUtc: Date;
} | null {
  const match = ISO_DATE_RE.exec(raw.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const dateUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    dateUtc.getUTCFullYear() !== year ||
    dateUtc.getUTCMonth() !== month - 1 ||
    dateUtc.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day, dateUtc };
}

/**
 * Computes exact available leave days using integer day-cent arithmetic:
 * `max(0, accrued + carriedOver - used - pending - monetized)`.
 */
export function computeAvailableLeaveDays(balance: LeaveBalanceAmounts): number {
  const availableCents = Math.max(
    0,
    toDayCents(balance.accruedDays) +
      toDayCents(balance.carriedOverDays) -
      toDayCents(balance.usedDays) -
      toDayCents(balance.pendingDays) -
      toDayCents(balance.monetizedDays)
  );
  return fromDayCents(availableCents);
}

/**
 * Computes completed calendar months of tenure between an employee's actual
 * start date and a reference ISO date (e.g., leave start date).
 */
export function computeTenureMonths(
  actualStartDateIso: string | null | undefined,
  referenceDateIso: string
): number {
  if (!actualStartDateIso) return 0;
  const start = parseStrictIsoDateUtc(actualStartDateIso);
  const ref = parseStrictIsoDateUtc(referenceDateIso);
  if (!start || !ref) return 0;
  if (ref.dateUtc.getTime() < start.dateUtc.getTime()) return 0;

  let months = (ref.year - start.year) * 12 + (ref.month - start.month);
  if (ref.day < start.day) {
    // Handle end-of-month clamping (e.g. Jan 31 -> Feb 28/29)
    const lastDayOfRefMonth = new Date(
      Date.UTC(ref.year, ref.month, 0)
    ).getUTCDate();
    if (!(ref.day === lastDayOfRefMonth && start.day > lastDayOfRefMonth)) {
      months -= 1;
    }
  }
  return Math.max(0, months);
}

/**
 * Deterministically enumerates every ISO date (`YYYY-MM-DD`) in `[startDate, endDate]`.
 */
export function enumerateIsoDatesInRange(
  startDateIso: string,
  endDateIso: string
): string[] {
  const start = parseStrictIsoDateUtc(startDateIso);
  const end = parseStrictIsoDateUtc(endDateIso);
  if (!start || !end || end.dateUtc.getTime() < start.dateUtc.getTime()) {
    return [];
  }
  const results: string[] = [];
  const cursor = new Date(start.dateUtc.getTime());
  let guard = 0;
  while (
    cursor.getTime() <= end.dateUtc.getTime() &&
    guard < MAX_LEAVE_RANGE_CALENDAR_DAYS + 5
  ) {
    results.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return results;
}

/**
 * Computes deterministic working days (or continuous calendar days for
 * RA 11210 Maternity / RA 9710 Magna Carta) for a leave request.
 */
export function computeLeaveRequestDays(
  input: ComputeLeaveRequestDaysInput
): ComputeLeaveRequestDaysResult {
  const start = parseStrictIsoDateUtc(input.startDate);
  const end = parseStrictIsoDateUtc(input.endDate);

  if (!start || !end || end.dateUtc.getTime() < start.dateUtc.getTime()) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_LEAVE_DATE_RANGE",
      message:
        "Leave end date must be a valid YYYY-MM-DD date on or after the start date.",
    };
  }

  const diffDays =
    Math.round(
      (end.dateUtc.getTime() - start.dateUtc.getTime()) / (24 * 60 * 60 * 1000)
    ) + 1;

  if (diffDays > MAX_LEAVE_RANGE_CALENDAR_DAYS) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_LEAVE_DATE_RANGE",
      message: `Leave date range cannot exceed ${MAX_LEAVE_RANGE_CALENDAR_DAYS} calendar days in a single request.`,
    };
  }

  if (input.isHalfDay) {
    if (input.startDate.trim() !== input.endDate.trim()) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_HALF_DAY_SINGLE_DATE_REQUIRED",
        message:
          "Half-day leave requests must start and end on the same calendar date.",
      };
    }
    if (
      input.halfDaySlot !== "FIRST_HALF" &&
      input.halfDaySlot !== "SECOND_HALF"
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_HALF_DAY_SLOT_REQUIRED",
        message:
          "Half-day leave requests must specify either FIRST_HALF or SECOND_HALF.",
      };
    }
  }

  const maskSet = new Set<number>(
    input.workDaysMask && input.workDaysMask.length > 0
      ? input.workDaysMask
      : DEFAULT_WORKDAYS_MASK
  );

  let countedDays = 0;
  const cursor = new Date(start.dateUtc.getTime());
  for (let i = 0; i < diffDays; i += 1) {
    if (input.countCalendarDays || maskSet.has(cursor.getUTCDay())) {
      countedDays += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (countedDays === 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_NO_WORKDAYS_IN_RANGE",
      message:
        "422 Unprocessable Entity (422_NO_WORKDAYS_IN_RANGE): Selected date range contains zero scheduled working days.",
    };
  }

  const requestedDayCents = input.isHalfDay ? 50 : countedDays * 100;

  return {
    ok: true,
    requestedDays: fromDayCents(requestedDayCents),
    requestedDaysFixed: formatLeaveDays(fromDayCents(requestedDayCents)),
    requestedDayCents,
    calendarDayCount: diffDays,
    cycleYear: start.year,
  };
}

/**
 * Validates leave policy definitions against Philippine statutory floor
 * protections (Labor Code Art. 95, RA 11210, RA 8187, RA 11861, RA 9262, RA 9710).
 */
export function validateLeavePolicyRule(
  input: LeavePolicyRuleInput
): LeavePolicyValidationResult {
  const entCents = toDayCents(input.annualEntitlementDays);
  const carryCents = toDayCents(input.maxCarryOverDays);

  if (
    !Number.isFinite(input.annualEntitlementDays) ||
    !Number.isFinite(input.maxCarryOverDays) ||
    !Number.isInteger(input.minTenureMonths) ||
    entCents < 0 ||
    carryCents < 0 ||
    input.minTenureMonths < 0
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_POLICY_BOUNDS",
      message:
        "Annual entitlement days, max carry-over days, and minimum tenure months must be non-negative.",
    };
  }

  if (input.jurisdiction === "PH" && input.isActive) {
    if (input.category === "PH_SIL") {
      if (
        entCents < 500 ||
        !input.isConvertibleToCash ||
        !input.isPaid
      ) {
        return {
          ok: false,
          httpStatus: 422,
          code: "422_PH_SIL_STATUTORY_FLOOR",
          message:
            "422 Unprocessable Entity (422_PH_SIL_STATUTORY_FLOOR): Philippine Labor Code Art. 95 mandates at least 5.00 paid, cash-convertible Service Incentive Leave days per year.",
        };
      }
    }

    const statutoryFloors: Partial<
      Record<
        LeaveCategory,
        { readonly minCents: number; readonly label: string; readonly law: string }
      >
    > = {
      PH_MATERNITY: {
        minCents: 10_500,
        label: "105.00 days",
        law: "RA 11210 (Expanded Maternity Leave Law)",
      },
      PH_PATERNITY: {
        minCents: 700,
        label: "7.00 days",
        law: "RA 8187 (Paternity Leave Act)",
      },
      PH_SOLO_PARENT: {
        minCents: 700,
        label: "7.00 days",
        law: "RA 11861 (Expanded Solo Parents Welfare Act)",
      },
      PH_VAWC: {
        minCents: 1_000,
        label: "10.00 days",
        law: "RA 9262 (Anti-VAWC Act)",
      },
      PH_MAGNA_CARTA: {
        minCents: 6_000,
        label: "60.00 days",
        law: "RA 9710 (Magna Carta of Women)",
      },
    };

    const floor = statutoryFloors[input.category];
    if (floor && (entCents < floor.minCents || !input.isPaid)) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_PH_STATUTORY_LEAVE_FLOOR",
        message: `422 Unprocessable Entity (422_PH_STATUTORY_LEAVE_FLOOR): ${floor.law} mandates at least ${floor.label} of paid leave for ${input.category}.`,
      };
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    message: "Leave policy satisfies statutory floor and structural bounds.",
  };
}

function requestsOverlap(
  incoming: {
    readonly startDate: string;
    readonly endDate: string;
    readonly isHalfDay: boolean;
    readonly halfDaySlot?: LeaveHalfDaySlot | null;
  },
  existing: LeaveRequestOverlapCandidate
): boolean {
  if (existing.status !== "PENDING" && existing.status !== "APPROVED") {
    return false;
  }
  // ISO YYYY-MM-DD lexicographical comparison is exact for chronological ordering
  if (incoming.endDate < existing.startDate || incoming.startDate > existing.endDate) {
    return false;
  }
  // Allow non-conflicting opposite half-day slots on the exact same single date
  if (
    incoming.isHalfDay &&
    existing.isHalfDay &&
    incoming.startDate === existing.startDate &&
    incoming.halfDaySlot &&
    existing.halfDaySlot &&
    incoming.halfDaySlot !== existing.halfDaySlot
  ) {
    return false;
  }
  return true;
}

/**
 * Validates a leave request submission end-to-end: policy activation, half-day
 * permission, working/calendar day calculation, tenure eligibility (e.g. 12m
 * for PH SIL), date overlap conflict, and available balance sufficiency.
 */
export function validateLeaveRequestSubmission(
  input: ValidateLeaveRequestSubmissionInput
): ValidateLeaveRequestSubmissionResult {
  if (!input.policy.isActive) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_POLICY_INACTIVE",
      message: "Selected leave policy is currently inactive.",
    };
  }

  if (input.isHalfDay && !input.policy.allowHalfDay) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_HALF_DAY_NOT_ALLOWED",
      message: `Half-day requests are not enabled for ${LEAVE_CATEGORY_LABELS[input.policy.category]}.`,
    };
  }

  const countCalendarDays =
    input.countCalendarDays ?? usesCalendarDayCounting(input.policy.category);

  const dayCalc = computeLeaveRequestDays({
    startDate: input.startDate,
    endDate: input.endDate,
    isHalfDay: input.isHalfDay,
    halfDaySlot: input.halfDaySlot,
    workDaysMask: input.workDaysMask,
    countCalendarDays,
  });

  if (!dayCalc.ok) {
    return dayCalc;
  }

  if (input.policy.minTenureMonths > 0) {
    const completedMonths = computeTenureMonths(
      input.employeeActualStartDate,
      input.startDate
    );
    if (completedMonths < input.policy.minTenureMonths) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_TENURE_REQUIREMENT_NOT_MET",
        message: `422 Unprocessable Entity (422_TENURE_REQUIREMENT_NOT_MET): ${LEAVE_CATEGORY_LABELS[input.policy.category]} requires at least ${input.policy.minTenureMonths} months of completed service (current tenure: ${completedMonths} months).`,
      };
    }
  }

  const conflict = input.existingRequests.find((req) =>
    requestsOverlap(
      {
        startDate: input.startDate,
        endDate: input.endDate,
        isHalfDay: input.isHalfDay,
        halfDaySlot: input.halfDaySlot,
      },
      req
    )
  );
  if (conflict) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_LEAVE_DATE_OVERLAP",
      message: `409 Conflict (409_LEAVE_DATE_OVERLAP): Requested dates (${input.startDate} to ${input.endDate}) overlap an existing ${conflict.status} leave request (${conflict.startDate} to ${conflict.endDate}).`,
    };
  }

  const availableDaysBefore = input.balance
    ? computeAvailableLeaveDays(input.balance)
    : 0;
  const availableCents = toDayCents(availableDaysBefore);

  if (
    input.policy.category !== "UNPAID_LWOP" &&
    dayCalc.requestedDayCents > availableCents
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INSUFFICIENT_LEAVE_BALANCE",
      message: `422 Unprocessable Entity (422_INSUFFICIENT_LEAVE_BALANCE): Requested ${dayCalc.requestedDaysFixed} day(s) exceeds available balance of ${formatLeaveDays(availableDaysBefore)} day(s).`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    requestedDays: dayCalc.requestedDays,
    requestedDaysFixed: dayCalc.requestedDaysFixed,
    requestedDayCents: dayCalc.requestedDayCents,
    cycleYear: dayCalc.cycleYear,
    availableDaysBefore,
  };
}

/**
 * Computes one monthly accrual step (`annualEntitlement / 12` rounded in exact
 * day-cents), strictly capped so `currentAccrued + delta <= annualEntitlement`.
 */
export function computeMonthlyAccrualDelta(params: {
  readonly annualEntitlementDays: number | string;
  readonly currentAccruedDays: number | string;
}): {
  readonly deltaDays: number;
  readonly deltaDaysFixed: string;
  readonly nextAccruedDays: number;
  readonly nextAccruedDaysFixed: string;
} {
  const annualCents = Math.max(0, toDayCents(params.annualEntitlementDays));
  const currentCents = Math.max(0, toDayCents(params.currentAccruedDays));
  const monthlyStepCents = Math.round(annualCents / 12);
  const remainingCapCents = Math.max(0, annualCents - currentCents);
  const deltaCents = Math.min(monthlyStepCents, remainingCapCents);
  const nextCents = currentCents + deltaCents;

  return {
    deltaDays: fromDayCents(deltaCents),
    deltaDaysFixed: formatLeaveDays(fromDayCents(deltaCents)),
    nextAccruedDays: fromDayCents(nextCents),
    nextAccruedDaysFixed: formatLeaveDays(fromDayCents(nextCents)),
  };
}

/**
 * Computes exact year-end carry-over days (capped by `maxCarryOverDays`) and
 * cash-convertible unused PH SIL days (Labor Code Art. 95 / Omnibus Rules Book
 * III Rule V Sec. 5) using integer day-cent precision.
 */
export function computeYearEndCarryOverAndSilMonetization(params: {
  readonly policy: {
    readonly maxCarryOverDays: number | string;
    readonly isConvertibleToCash: boolean;
  };
  readonly balance: LeaveBalanceAmounts;
}): YearEndCarryOverAndSilResult {
  const unusedCents = toDayCents(computeAvailableLeaveDays(params.balance));
  const maxCarryCents = Math.max(0, toDayCents(params.policy.maxCarryOverDays));
  const carryOverCents = Math.min(unusedCents, maxCarryCents);
  const remainingCents = Math.max(0, unusedCents - carryOverCents);
  const cashConvertibleCents = params.policy.isConvertibleToCash
    ? remainingCents
    : 0;
  const forfeitedCents = params.policy.isConvertibleToCash ? 0 : remainingCents;

  return {
    unusedDays: fromDayCents(unusedCents),
    unusedDaysFixed: formatLeaveDays(fromDayCents(unusedCents)),
    carryOverDays: fromDayCents(carryOverCents),
    carryOverDaysFixed: formatLeaveDays(fromDayCents(carryOverCents)),
    cashConvertibleDays: fromDayCents(cashConvertibleCents),
    cashConvertibleDaysFixed: formatLeaveDays(fromDayCents(cashConvertibleCents)),
    forfeitedDays: fromDayCents(forfeitedCents),
    forfeitedDaysFixed: formatLeaveDays(fromDayCents(forfeitedCents)),
  };
}
