/**
 * Pure Philippine Labor Code Art. 85 / Art. 86 & IRR Book III Rule I Sec. 7
 * shift & break policy validator.
 *
 * Zero side effects, zero DOM/storage dependencies, deterministic across timezones.
 */

import { isGroupAuthorizedForCapability } from "@/lib/authz/sandbox-policy";
import type { BreakType, PermissionGroupCode } from "@/lib/fixtures/sandbox";

export type BreakCategory = "MEAL" | "SHORT_BREAK";

export type BreakValidationHttpStatus = 200 | 403 | 422;

export type Sec7ExceptionCode =
  | "NONE"
  | "NON_MANUAL_WORK"
  | "CONTINUOUS_16H_OPS"
  | "URGENT_EMERGENCY_WORK"
  | "PERISHABLE_GOODS";

export const SEC7_EXCEPTION_OPTIONS: Record<
  Sec7ExceptionCode,
  {
    readonly label: string;
    readonly citationDetail: string;
  }
> = {
  NONE: {
    label: "None selected",
    citationDetail: "No statutory Sec. 7 exception reason provided.",
  },
  NON_MANUAL_WORK: {
    label: "Non-manual work (no strenuous physical exertion)",
    citationDetail:
      "IRR Book III Rule I Sec. 7(a): Work is non-manual or does not involve strenuous physical exertion.",
  },
  CONTINUOUS_16H_OPS: {
    label: "Establishment operates >= 16 hours/day",
    citationDetail:
      "IRR Book III Rule I Sec. 7(b): Establishment regularly operates not less than 16 hours a day.",
  },
  URGENT_EMERGENCY_WORK: {
    label: "Actual / impending emergency or urgent machinery work",
    citationDetail:
      "IRR Book III Rule I Sec. 7(c): Urgent work to avoid serious loss or prevent danger.",
  },
  PERISHABLE_GOODS: {
    label: "Prevent serious loss of perishable goods",
    citationDetail:
      "IRR Book III Rule I Sec. 7(d): Necessary to prevent serious loss of perishable goods.",
  },
};

export interface ShiftBreakPolicyInput {
  /** Local shift start in 24h "HH:MM" format (e.g., "22:00", "08:00"). */
  readonly shiftStartLocal: string;
  /** Gross shift duration in minutes (e.g., 540 for a 9-hour window). */
  readonly shiftDurationMins: number;
  /** IANA timezone identifier (e.g., "Asia/Manila", "America/New_York"). */
  readonly ianaTimezone: string;
  readonly breakCategory: BreakCategory;
  /** Meal duration in minutes (required when breakCategory === "MEAL"). */
  readonly mealDurationMins?: number;
  /** Minutes elapsed from shift start before meal begins (required when breakCategory === "MEAL"). */
  readonly mealStartOffsetMins?: number;
  /** Short rest break duration in minutes (5–20m when breakCategory === "SHORT_BREAK"). */
  readonly shortBreakDurationMins?: number;
  /** Caller-requested paid flag to demonstrate statutory lock coercion. */
  readonly requestedIsPaid?: boolean;
  /** Actor permission group attempting to save/authorize the break policy. */
  readonly actorGroup: PermissionGroupCode;
  /** Labor Code IRR Book III Rule I Sec. 7 ground for shortened meals (20–59m). */
  readonly sec7ExceptionReason?: Sec7ExceptionCode | string;
  /** Optional observed actual break duration to evaluate non-deductible overbreak alerts. */
  readonly actualBreakElapsedMins?: number;
}

export interface NsdOverlapSummary {
  readonly ianaTimezone: string;
  readonly shiftWindowLocal: string;
  readonly nsdWindowLocal: "22:00–06:00";
  readonly grossNsdOverlapMins: number;
  readonly grossNsdOverlapHours: number;
  readonly netPayableNsdMins: number;
  readonly qualifiesForNsdPremium: boolean;
}

export interface OverbreakAssessment {
  readonly isOverbreak: boolean;
  readonly overbreakMins: number;
  readonly wageDeductionPermitted: false;
  readonly guidance: string;
}

export interface ShiftBreakPolicyResult {
  readonly allowed: boolean;
  readonly httpStatus: BreakValidationHttpStatus;
  readonly code:
    | "VALID_REGULAR_MEAL"
    | "VALID_SHORTENED_MEAL_PAID"
    | "VALID_SHORT_BREAK_PAID"
    | "ERR_MEAL_BELOW_20M"
    | "ERR_MEAL_OFFSET_OVER_300M"
    | "ERR_SHORTENED_MEAL_FORBIDDEN_ACTOR"
    | "ERR_SHORTENED_MEAL_REASON_REQUIRED"
    | "ERR_SHORT_BREAK_RANGE";
  readonly resolvedBreakType: BreakType | null;
  readonly isPaid: boolean | null;
  readonly paidFlagCoerced: boolean;
  readonly summary: string;
  readonly statutoryCitation: string;
  readonly nsd: NsdOverlapSummary;
  readonly overbreak: OverbreakAssessment;
}

function parseLocalTimeToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) {
    return 0;
  }
  const hours = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)));
  const mins = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)));
  return hours * 60 + mins;
}

export function formatMinutesToLocalTime(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function intervalOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): number {
  const start = Math.max(startA, startB);
  const end = Math.min(endA, endB);
  return Math.max(0, end - start);
}

/**
 * Computes exact overlap between a local shift `[start, start + duration)` and
 * the Labor Code Art. 86 Night Shift Differential window `22:00–06:00` local time.
 */
export function computeNsdOverlap(
  shiftStartLocal: string,
  shiftDurationMins: number,
  ianaTimezone: string,
  unpaidMealWindow?: { readonly offsetMins: number; readonly durationMins: number }
): NsdOverlapSummary {
  const safeDuration = Math.max(0, Math.min(shiftDurationMins, 1440));
  const startMin = parseLocalTimeToMinutes(shiftStartLocal);
  const endMin = startMin + safeDuration;

  // NSD windows across a 48h timeline covering overnight wraps:
  // [00:00–06:00], [22:00–30:00 (06:00 next day)], [46:00–54:00]
  const nsdWindows: readonly [number, number][] = [
    [0, 360],
    [1320, 1800],
    [2760, 3240],
  ];

  let grossNsdOverlapMins = 0;
  let unpaidMealNsdOverlapMins = 0;

  for (const [winStart, winEnd] of nsdWindows) {
    grossNsdOverlapMins += intervalOverlap(startMin, endMin, winStart, winEnd);
    if (unpaidMealWindow && unpaidMealWindow.durationMins > 0) {
      const mealStart = startMin + unpaidMealWindow.offsetMins;
      const mealEnd = mealStart + unpaidMealWindow.durationMins;
      unpaidMealNsdOverlapMins += intervalOverlap(
        mealStart,
        mealEnd,
        winStart,
        winEnd
      );
    }
  }

  const netPayableNsdMins = Math.max(
    0,
    grossNsdOverlapMins - unpaidMealNsdOverlapMins
  );
  const shiftEndLocal = formatMinutesToLocalTime(endMin);

  return {
    ianaTimezone,
    shiftWindowLocal: `${formatMinutesToLocalTime(startMin)}–${shiftEndLocal}`,
    nsdWindowLocal: "22:00–06:00",
    grossNsdOverlapMins,
    grossNsdOverlapHours: Math.round((grossNsdOverlapMins / 60) * 100) / 100,
    netPayableNsdMins,
    qualifiesForNsdPremium: netPayableNsdMins > 0,
  };
}

function evaluateOverbreak(
  plannedDurationMins: number,
  actualElapsedMins: number | undefined,
  breakLabel: string
): OverbreakAssessment {
  if (
    actualElapsedMins === undefined ||
    actualElapsedMins <= plannedDurationMins
  ) {
    return {
      isOverbreak: false,
      overbreakMins: 0,
      wageDeductionPermitted: false,
      guidance:
        "Break completed within policy threshold. No overbreak exception logged.",
    };
  }

  const overbreakMins = actualElapsedMins - plannedDurationMins;
  return {
    isOverbreak: true,
    overbreakMins,
    wageDeductionPermitted: false,
    guidance: `${breakLabel} exceeded by +${overbreakMins}m. Emit supervisor overbreak alert & coaching log — automatic wage deduction is prohibited under Labor Code Art. 113 & IRR Book III Rule I Sec. 7.`,
  };
}

/**
 * Validates shift and break policy parameters against Philippine Labor Code
 * Art. 85, Art. 86 (NSD), IRR Book III Rule I Sec. 7, and decoupled AuthZ.
 */
export function validateShiftBreakPolicy(
  input: ShiftBreakPolicyInput
): ShiftBreakPolicyResult {
  const {
    shiftStartLocal,
    shiftDurationMins,
    ianaTimezone,
    breakCategory,
    mealDurationMins = 60,
    mealStartOffsetMins = 240,
    shortBreakDurationMins = 15,
    requestedIsPaid,
    actorGroup,
    sec7ExceptionReason,
    actualBreakElapsedMins,
  } = input;

  if (breakCategory === "SHORT_BREAK") {
    const nsd = computeNsdOverlap(
      shiftStartLocal,
      shiftDurationMins,
      ianaTimezone
    );
    const overbreak = evaluateOverbreak(
      shortBreakDurationMins,
      actualBreakElapsedMins,
      "Paid short break"
    );

    if (shortBreakDurationMins < 5 || shortBreakDurationMins > 20) {
      return {
        allowed: false,
        httpStatus: 422,
        code: "ERR_SHORT_BREAK_RANGE",
        resolvedBreakType: null,
        isPaid: null,
        paidFlagCoerced: false,
        summary: `Blocked (422): Short rest breaks must be between 5 and 20 minutes (received ${shortBreakDurationMins}m). Durations above 20 minutes must be configured as a meal period.`,
        statutoryCitation: "Labor Code IRR Book III Rule I Sec. 7",
        nsd,
        overbreak,
      };
    }

    const paidFlagCoerced = requestedIsPaid === false;
    return {
      allowed: true,
      httpStatus: 200,
      code: "VALID_SHORT_BREAK_PAID",
      resolvedBreakType: "SHORT_BREAK_PAID",
      isPaid: true,
      paidFlagCoerced,
      summary: paidFlagCoerced
        ? `Locked to SHORT_BREAK_PAID (isPaid = true): Unpaid request overridden because ${shortBreakDurationMins}-minute rest breaks are compensable working hours unconditionally.`
        : `Approved as SHORT_BREAK_PAID (${shortBreakDurationMins}m, isPaid = true unconditionally).`,
      statutoryCitation:
        "Labor Code IRR Book III Rule I Sec. 7 (5–20m rest periods counted as hours worked)",
      nsd,
      overbreak,
    };
  }

  // breakCategory === "MEAL"
  const nsdWithoutUnpaidMeal = computeNsdOverlap(
    shiftStartLocal,
    shiftDurationMins,
    ianaTimezone
  );
  const overbreak = evaluateOverbreak(
    mealDurationMins,
    actualBreakElapsedMins,
    "Meal break"
  );

  // Rule 1: Hard block (422) when mealStartOffsetMins > 300 (5th-hour ceiling)
  if (mealStartOffsetMins > 300) {
    return {
      allowed: false,
      httpStatus: 422,
      code: "ERR_MEAL_OFFSET_OVER_300M",
      resolvedBreakType: null,
      isPaid: null,
      paidFlagCoerced: false,
      summary: `Blocked (422): Meal start offset (${mealStartOffsetMins}m) exceeds the 300-minute (5th-hour) continuous-work ceiling.`,
      statutoryCitation:
        "Labor Code Art. 85 — Employees must receive a meal period before exceeding 5 continuous work hours",
      nsd: nsdWithoutUnpaidMeal,
      overbreak,
    };
  }

  // Rule 2: Hard block (422) when mealDurationMins < 20
  if (mealDurationMins < 20) {
    return {
      allowed: false,
      httpStatus: 422,
      code: "ERR_MEAL_BELOW_20M",
      resolvedBreakType: null,
      isPaid: null,
      paidFlagCoerced: false,
      summary: `Blocked (422): Meal duration (${mealDurationMins}m) is below the statutory 20-minute absolute floor.`,
      statutoryCitation:
        "Labor Code Art. 85 & IRR Book III Rule I Sec. 7 — Meal period may never be less than 20 minutes",
      nsd: nsdWithoutUnpaidMeal,
      overbreak,
    };
  }

  // Rule 3: Shortened Meal Exception (20–59m)
  if (mealDurationMins >= 20 && mealDurationMins <= 59) {
    const canAuthorizeShortenedMeal = isGroupAuthorizedForCapability(
      actorGroup,
      "attendance.shortened_meal.authorize"
    );

    if (!canAuthorizeShortenedMeal) {
      return {
        allowed: false,
        httpStatus: 403,
        code: "ERR_SHORTENED_MEAL_FORBIDDEN_ACTOR",
        resolvedBreakType: null,
        isPaid: null,
        paidFlagCoerced: false,
        summary: `Forbidden (403): Actor group ${actorGroup} cannot authorize a shortened meal exception (${mealDurationMins}m). Requires ORG_OWNER or PEOPLE_ADMIN with a Sec. 7 exception reason.`,
        statutoryCitation:
          "Decoupled AuthZ + Labor Code IRR Book III Rule I Sec. 7",
        nsd: nsdWithoutUnpaidMeal,
        overbreak,
      };
    }

    const trimmedReason = (sec7ExceptionReason ?? "").trim();
    if (!trimmedReason || trimmedReason === "NONE") {
      return {
        allowed: false,
        httpStatus: 422,
        code: "ERR_SHORTENED_MEAL_REASON_REQUIRED",
        resolvedBreakType: null,
        isPaid: null,
        paidFlagCoerced: false,
        summary: `Blocked (422): Shortened meal (${mealDurationMins}m) requires an explicit Labor Code IRR Book III Rule I Sec. 7 statutory exception reason.`,
        statutoryCitation:
          "Labor Code IRR Book III Rule I Sec. 7 — Mandatory documented exception ground",
        nsd: nsdWithoutUnpaidMeal,
        overbreak,
      };
    }

    const paidFlagCoerced = requestedIsPaid === false;
    return {
      allowed: true,
      httpStatus: 200,
      code: "VALID_SHORTENED_MEAL_PAID",
      resolvedBreakType: "MEAL_SHORTENED_PAID",
      isPaid: true,
      paidFlagCoerced,
      summary: paidFlagCoerced
        ? `Authorized as MEAL_SHORTENED_PAID (${mealDurationMins}m, forced isPaid = true): Unpaid toggle overridden — shortened meals are compensable working time under Sec. 7.`
        : `Authorized as MEAL_SHORTENED_PAID (${mealDurationMins}m, isPaid = true) by ${actorGroup} under Sec. 7 exception.`,
      statutoryCitation:
        "Labor Code IRR Book III Rule I Sec. 7 — Shortened meals (20–59m) must be credited as compensable hours worked",
      nsd: nsdWithoutUnpaidMeal,
      overbreak,
    };
  }

  // Rule 4: Standard Meal (>= 60m) -> MEAL_REGULAR_UNPAID (isPaid = false)
  const nsdWithUnpaidMeal = computeNsdOverlap(
    shiftStartLocal,
    shiftDurationMins,
    ianaTimezone,
    { offsetMins: mealStartOffsetMins, durationMins: mealDurationMins }
  );

  return {
    allowed: true,
    httpStatus: 200,
    code: "VALID_REGULAR_MEAL",
    resolvedBreakType: "MEAL_REGULAR_UNPAID",
    isPaid: false,
    paidFlagCoerced: false,
    summary: `Approved as MEAL_REGULAR_UNPAID (${mealDurationMins}m duty-free meal starting at +${mealStartOffsetMins}m, isPaid = false).`,
    statutoryCitation:
      "Labor Code Art. 85 — Standard 60-minute duty-free non-compensable meal period",
    nsd: nsdWithUnpaidMeal,
    overbreak,
  };
}

export interface UtcInterval {
  readonly startUtcIso: string;
  readonly endUtcIso: string;
}

export interface UtcNsdCalculationInput {
  readonly clockInUtcIso: string;
  readonly clockOutUtcIso: string;
  readonly ianaTimezone: string;
  readonly unpaidMealWindowsUtc?: readonly UtcInterval[];
}

export interface UtcNsdCalculationResult {
  readonly ianaTimezone: string;
  readonly elapsedShiftMins: number;
  readonly grossNsdMins: number;
  readonly unpaidMealNsdOverlapMins: number;
  readonly netPayableNsdMins: number;
  readonly qualifiesForNsdPremium: boolean;
}

export interface AuthoritativePunchTimestampResult {
  readonly authoritativeUtcIso: string;
  readonly authoritativeEpochMs: number;
  readonly ignoredClientClockFields: readonly string[];
}

const CLIENT_SPOOFED_CLOCK_KEYS = new Set<string>([
  "clientTimestamp",
  "client_timestamp",
  "clientTime",
  "client_time",
  "clockInAt",
  "clockOutAt",
  "att_clock_in_at",
  "att_clock_out_at",
  "timestamp",
  "deviceTime",
  "device_time",
  "clientOffsetMins",
  "client_offset_mins",
  "punchedAt",
  "punched_at",
]);

/**
 * Computes exact Labor Code Art. 86 Night Shift Differential (`22:00–06:00`
 * local wall-clock time) over real UTC instants using IANA timezone rules
 * (`Intl.DateTimeFormat`), ensuring exact real-time elapsed minutes across
 * overnight wraps (e.g., `21:00–06:00` PHT) and US DST spring-forward /
 * fall-back crossovers while excluding unpaid duty-free meal intervals.
 */
export function computeUtcNsdMinutes(
  input: UtcNsdCalculationInput
): UtcNsdCalculationResult {
  const startMs = Date.parse(input.clockInUtcIso);
  const endMs = Date.parse(input.clockOutUtcIso);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return {
      ianaTimezone: input.ianaTimezone,
      elapsedShiftMins: 0,
      grossNsdMins: 0,
      unpaidMealNsdOverlapMins: 0,
      netPayableNsdMins: 0,
      qualifiesForNsdPremium: false,
    };
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: input.ianaTimezone,
    hour: "2-digit",
    hourCycle: "h23",
  });

  const parsedMeals: Array<readonly [number, number]> = [];
  for (const window of input.unpaidMealWindowsUtc ?? []) {
    const mStart = Date.parse(window.startUtcIso);
    const mEnd = Date.parse(window.endUtcIso);
    if (Number.isFinite(mStart) && Number.isFinite(mEnd) && mEnd > mStart) {
      parsedMeals.push([mStart, mEnd]);
    }
  }

  const MINUTE_MS = 60_000;
  const totalWholeMins = Math.floor((endMs - startMs) / MINUTE_MS);
  let grossNsdMins = 0;
  let unpaidMealNsdOverlapMins = 0;

  for (let i = 0; i < totalWholeMins; i += 1) {
    const tickMs = startMs + i * MINUTE_MS;
    const hourStr = formatter.format(new Date(tickMs));
    const localHour = Number.parseInt(hourStr, 10);
    const isNsdMinute = localHour >= 22 || localHour < 6;

    if (!isNsdMinute) continue;
    grossNsdMins += 1;

    const insideUnpaidMeal = parsedMeals.some(
      ([mStart, mEnd]) => tickMs >= mStart && tickMs < mEnd
    );
    if (insideUnpaidMeal) {
      unpaidMealNsdOverlapMins += 1;
    }
  }

  const netPayableNsdMins = Math.max(0, grossNsdMins - unpaidMealNsdOverlapMins);

  return {
    ianaTimezone: input.ianaTimezone,
    elapsedShiftMins: totalWholeMins,
    grossNsdMins,
    unpaidMealNsdOverlapMins,
    netPayableNsdMins,
    qualifiesForNsdPremium: netPayableNsdMins > 0,
  };
}

/**
 * Resolves the authoritative server-side UTC timestamp for an attendance punch,
 * unconditionally ignoring any client-supplied or spoofed clock/offset fields.
 */
export function resolveAuthoritativePunchTimestamp(
  clientPayload: Record<string, unknown>,
  serverNow: Date = new Date()
): AuthoritativePunchTimestampResult {
  const ignoredClientClockFields: string[] = [];
  for (const key of Object.keys(clientPayload)) {
    if (CLIENT_SPOOFED_CLOCK_KEYS.has(key)) {
      ignoredClientClockFields.push(key);
    }
  }

  const epochMs = serverNow.getTime();
  return {
    authoritativeUtcIso: new Date(epochMs).toISOString(),
    authoritativeEpochMs: epochMs,
    ignoredClientClockFields,
  };
}
