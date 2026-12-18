import { describe, expect, it } from "vitest";
import {
  computeAvailableLeaveDays,
  computeLeaveRequestDays,
  computeMonthlyAccrualDelta,
  computeTenureMonths,
  computeYearEndCarryOverAndSilMonetization,
  enumerateIsoDatesInRange,
  formatLeaveDays,
  fromDayCents,
  getDefaultLeavePoliciesForJurisdiction,
  GLOBAL_DEFAULT_LEAVE_POLICIES,
  isMedicalSpiLeaveCategory,
  PH_DEFAULT_LEAVE_POLICIES,
  toDayCents,
  usesCalendarDayCounting,
  validateLeavePolicyRule,
  validateLeaveRequestSubmission,
} from "@/lib/workspace/leave-engine";
import { PAYROLL_DTR_CSV_HEADERS } from "@/lib/workspace/operations-engine";

describe("Leave & Time-Off Deterministic Engine (PH Statutory Floors, Accruals & Guardrails)", () => {
  it("provides PH statutory and Global default policy presets with accurate compliance flags", () => {
    const phPolicies = getDefaultLeavePoliciesForJurisdiction("PH");
    expect(phPolicies).toBe(PH_DEFAULT_LEAVE_POLICIES);

    const sil = phPolicies.find((p) => p.category === "PH_SIL");
    expect(sil).toBeDefined();
    expect(sil?.annualEntitlementDays).toBe(5);
    expect(sil?.isPaid).toBe(true);
    expect(sil?.isStatutory).toBe(true);
    expect(sil?.isConvertibleToCash).toBe(true);
    expect(sil?.minTenureMonths).toBe(12);

    const maternity = phPolicies.find((p) => p.category === "PH_MATERNITY");
    expect(maternity?.annualEntitlementDays).toBe(105);
    expect(maternity?.attachmentIsMedicalSpi).toBe(true);
    expect(usesCalendarDayCounting("PH_MATERNITY")).toBe(true);
    expect(usesCalendarDayCounting("PH_MAGNA_CARTA")).toBe(true);
    expect(usesCalendarDayCounting("VACATION")).toBe(false);

    expect(isMedicalSpiLeaveCategory("SICK")).toBe(true);
    expect(isMedicalSpiLeaveCategory("PH_MATERNITY")).toBe(true);
    expect(isMedicalSpiLeaveCategory("PH_VAWC")).toBe(true);
    expect(isMedicalSpiLeaveCategory("PH_MAGNA_CARTA")).toBe(true);
    expect(isMedicalSpiLeaveCategory("VACATION")).toBe(false);

    const globalPolicies = getDefaultLeavePoliciesForJurisdiction("GLOBAL");
    expect(globalPolicies).toBe(GLOBAL_DEFAULT_LEAVE_POLICIES);
    expect(globalPolicies.some((p) => p.category === "GLOBAL_PTO")).toBe(true);
  });

  it("uses exact day-cent integer arithmetic without floating-point drift", () => {
    expect(toDayCents(0.5) + toDayCents(0.5)).toBe(100);
    expect(fromDayCents(toDayCents(0.1) + toDayCents(0.2))).toBe(0.3);
    expect(formatLeaveDays(1.5)).toBe("1.50");

    const available = computeAvailableLeaveDays({
      accruedDays: "10.00",
      carriedOverDays: "2.50",
      usedDays: "3.50",
      pendingDays: "1.50",
      monetizedDays: "0.00",
    });
    expect(available).toBe(7.5);

    // Clamps cleanly to 0 when overdrawn
    const clamped = computeAvailableLeaveDays({
      accruedDays: 1,
      carriedOverDays: 0,
      usedDays: 2,
      pendingDays: 0,
      monetizedDays: 0,
    });
    expect(clamped).toBe(0);
  });

  it("enforces Philippine statutory floors for SIL, Maternity, Paternity, Solo Parent, VAWC, and Magna Carta", () => {
    // PH SIL < 5 days -> 422_PH_SIL_STATUTORY_FLOOR
    const lowSil = validateLeavePolicyRule({
      category: "PH_SIL",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 4,
      maxCarryOverDays: 0,
      isConvertibleToCash: true,
      minTenureMonths: 12,
      isActive: true,
    });
    expect(lowSil.ok).toBe(false);
    if (!lowSil.ok) {
      expect(lowSil.code).toBe("422_PH_SIL_STATUTORY_FLOOR");
    }

    // PH SIL non-convertible to cash -> 422_PH_SIL_STATUTORY_FLOOR
    const nonConvertibleSil = validateLeavePolicyRule({
      category: "PH_SIL",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 5,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 12,
      isActive: true,
    });
    expect(nonConvertibleSil.ok).toBe(false);
    if (!nonConvertibleSil.ok) {
      expect(nonConvertibleSil.code).toBe("422_PH_SIL_STATUTORY_FLOOR");
    }

    // Valid PH SIL >= 5 days + paid + convertible -> ok
    const validSil = validateLeavePolicyRule({
      category: "PH_SIL",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 5,
      maxCarryOverDays: 0,
      isConvertibleToCash: true,
      minTenureMonths: 12,
      isActive: true,
    });
    expect(validSil.ok).toBe(true);

    // RA 11210 Maternity < 105 days -> 422_PH_STATUTORY_LEAVE_FLOOR
    const lowMaternity = validateLeavePolicyRule({
      category: "PH_MATERNITY",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 90,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 0,
      isActive: true,
    });
    expect(lowMaternity.ok).toBe(false);
    if (!lowMaternity.ok) {
      expect(lowMaternity.code).toBe("422_PH_STATUTORY_LEAVE_FLOOR");
    }

    // RA 8187 Paternity < 7 days -> 422_PH_STATUTORY_LEAVE_FLOOR
    const lowPaternity = validateLeavePolicyRule({
      category: "PH_PATERNITY",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 5,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 0,
      isActive: true,
    });
    expect(lowPaternity.ok).toBe(false);
    if (!lowPaternity.ok) {
      expect(lowPaternity.code).toBe("422_PH_STATUTORY_LEAVE_FLOOR");
    }

    // RA 11861 Solo Parent < 7 days -> 422_PH_STATUTORY_LEAVE_FLOOR
    const lowSoloParent = validateLeavePolicyRule({
      category: "PH_SOLO_PARENT",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 6,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 6,
      isActive: true,
    });
    expect(lowSoloParent.ok).toBe(false);
    if (!lowSoloParent.ok) {
      expect(lowSoloParent.code).toBe("422_PH_STATUTORY_LEAVE_FLOOR");
    }

    // RA 9262 VAWC < 10 days -> 422_PH_STATUTORY_LEAVE_FLOOR
    const lowVawc = validateLeavePolicyRule({
      category: "PH_VAWC",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 8,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 0,
      isActive: true,
    });
    expect(lowVawc.ok).toBe(false);
    if (!lowVawc.ok) {
      expect(lowVawc.code).toBe("422_PH_STATUTORY_LEAVE_FLOOR");
    }

    // RA 9710 Magna Carta < 60 days -> 422_PH_STATUTORY_LEAVE_FLOOR
    const lowMagnaCarta = validateLeavePolicyRule({
      category: "PH_MAGNA_CARTA",
      jurisdiction: "PH",
      isPaid: true,
      isStatutory: true,
      annualEntitlementDays: 45,
      maxCarryOverDays: 0,
      isConvertibleToCash: false,
      minTenureMonths: 6,
      isActive: true,
    });
    expect(lowMagnaCarta.ok).toBe(false);
    if (!lowMagnaCarta.ok) {
      expect(lowMagnaCarta.code).toBe("422_PH_STATUTORY_LEAVE_FLOOR");
    }
  });

  it("calculates working days, half-days, calendar days for Maternity/Magna Carta, and rejects weekend-only ranges", () => {
    // 2026-08-10 (Mon) to 2026-08-14 (Fri) = 5 working days
    const weekdays = computeLeaveRequestDays({
      startDate: "2026-08-10",
      endDate: "2026-08-14",
      isHalfDay: false,
    });
    expect(weekdays.ok).toBe(true);
    if (weekdays.ok) {
      expect(weekdays.requestedDays).toBe(5);
      expect(weekdays.requestedDaysFixed).toBe("5.00");
    }

    // Spanning weekend: 2026-08-14 (Fri) to 2026-08-17 (Mon) = 2 working days, 4 calendar days
    const spanWorkdays = computeLeaveRequestDays({
      startDate: "2026-08-14",
      endDate: "2026-08-17",
      isHalfDay: false,
    });
    expect(spanWorkdays.ok).toBe(true);
    if (spanWorkdays.ok) {
      expect(spanWorkdays.requestedDays).toBe(2);
    }

    const spanCalendar = computeLeaveRequestDays({
      startDate: "2026-08-14",
      endDate: "2026-08-17",
      isHalfDay: false,
      countCalendarDays: true,
    });
    expect(spanCalendar.ok).toBe(true);
    if (spanCalendar.ok) {
      expect(spanCalendar.requestedDays).toBe(4);
    }

    // Weekend-only range: 2026-08-15 (Sat) to 2026-08-16 (Sun) -> 422_NO_WORKDAYS_IN_RANGE
    const weekendOnly = computeLeaveRequestDays({
      startDate: "2026-08-15",
      endDate: "2026-08-16",
      isHalfDay: false,
    });
    expect(weekendOnly.ok).toBe(false);
    if (!weekendOnly.ok) {
      expect(weekendOnly.code).toBe("422_NO_WORKDAYS_IN_RANGE");
    }

    // Half-day on single weekday -> 0.50
    const halfDay = computeLeaveRequestDays({
      startDate: "2026-08-12",
      endDate: "2026-08-12",
      isHalfDay: true,
      halfDaySlot: "FIRST_HALF",
    });
    expect(halfDay.ok).toBe(true);
    if (halfDay.ok) {
      expect(halfDay.requestedDays).toBe(0.5);
      expect(halfDay.requestedDayCents).toBe(50);
    }

    // Half-day spanning multiple dates -> 422_HALF_DAY_SINGLE_DATE_REQUIRED
    const invalidHalf = computeLeaveRequestDays({
      startDate: "2026-08-12",
      endDate: "2026-08-13",
      isHalfDay: true,
      halfDaySlot: "FIRST_HALF",
    });
    expect(invalidHalf.ok).toBe(false);
    if (!invalidHalf.ok) {
      expect(invalidHalf.code).toBe("422_HALF_DAY_SINGLE_DATE_REQUIRED");
    }

    expect(enumerateIsoDatesInRange("2026-08-10", "2026-08-12")).toEqual([
      "2026-08-10",
      "2026-08-11",
      "2026-08-12",
    ]);
  });

  it("validates 12-month PH SIL tenure gate, date overlaps (allowing opposite half-days), insufficient balance, and LWOP", () => {
    expect(computeTenureMonths("2025-09-01", "2026-08-10")).toBe(11);
    expect(computeTenureMonths("2025-08-10", "2026-08-10")).toBe(12);

    // 11-month employee filing PH SIL -> 422_TENURE_REQUIREMENT_NOT_MET
    const silUnderTenured = validateLeaveRequestSubmission({
      policy: {
        category: "PH_SIL",
        isActive: true,
        allowHalfDay: true,
        minTenureMonths: 12,
      },
      balance: {
        accruedDays: 5,
        carriedOverDays: 0,
        usedDays: 0,
        pendingDays: 0,
        monetizedDays: 0,
      },
      employeeActualStartDate: "2025-09-01",
      startDate: "2026-08-10",
      endDate: "2026-08-10",
      isHalfDay: false,
      existingRequests: [],
    });
    expect(silUnderTenured.ok).toBe(false);
    if (!silUnderTenured.ok) {
      expect(silUnderTenured.code).toBe("422_TENURE_REQUIREMENT_NOT_MET");
    }

    // Overlapping PENDING request -> 409_LEAVE_DATE_OVERLAP
    const overlap = validateLeaveRequestSubmission({
      policy: {
        category: "VACATION",
        isActive: true,
        allowHalfDay: true,
        minTenureMonths: 0,
      },
      balance: {
        accruedDays: 10,
        carriedOverDays: 0,
        usedDays: 0,
        pendingDays: 2,
        monetizedDays: 0,
      },
      employeeActualStartDate: "2024-01-01",
      startDate: "2026-08-11",
      endDate: "2026-08-12",
      isHalfDay: false,
      existingRequests: [
        {
          startDate: "2026-08-10",
          endDate: "2026-08-11",
          isHalfDay: false,
          status: "PENDING",
        },
      ],
    });
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) {
      expect(overlap.code).toBe("409_LEAVE_DATE_OVERLAP");
    }

    // Opposite half-day slot on same single date is allowed
    const oppositeHalfDay = validateLeaveRequestSubmission({
      policy: {
        category: "VACATION",
        isActive: true,
        allowHalfDay: true,
        minTenureMonths: 0,
      },
      balance: {
        accruedDays: 5,
        carriedOverDays: 0,
        usedDays: 0,
        pendingDays: 0.5,
        monetizedDays: 0,
      },
      employeeActualStartDate: "2024-01-01",
      startDate: "2026-08-12",
      endDate: "2026-08-12",
      isHalfDay: true,
      halfDaySlot: "SECOND_HALF",
      existingRequests: [
        {
          startDate: "2026-08-12",
          endDate: "2026-08-12",
          isHalfDay: true,
          halfDaySlot: "FIRST_HALF",
          status: "APPROVED",
        },
      ],
    });
    expect(oppositeHalfDay.ok).toBe(true);

    // Insufficient balance for paid Vacation -> 422_INSUFFICIENT_LEAVE_BALANCE
    const insufficient = validateLeaveRequestSubmission({
      policy: {
        category: "VACATION",
        isActive: true,
        allowHalfDay: true,
        minTenureMonths: 0,
      },
      balance: {
        accruedDays: 2,
        carriedOverDays: 0,
        usedDays: 1,
        pendingDays: 0,
        monetizedDays: 0,
      },
      employeeActualStartDate: "2024-01-01",
      startDate: "2026-08-10",
      endDate: "2026-08-12",
      isHalfDay: false,
      existingRequests: [],
    });
    expect(insufficient.ok).toBe(false);
    if (!insufficient.ok) {
      expect(insufficient.code).toBe("422_INSUFFICIENT_LEAVE_BALANCE");
    }

    // UNPAID_LWOP allowed even with 0 accrued balance
    const lwopOk = validateLeaveRequestSubmission({
      policy: {
        category: "UNPAID_LWOP",
        isActive: true,
        allowHalfDay: true,
        minTenureMonths: 0,
      },
      balance: null,
      employeeActualStartDate: "2026-01-01",
      startDate: "2026-08-10",
      endDate: "2026-08-12",
      isHalfDay: false,
      existingRequests: [],
    });
    expect(lwopOk.ok).toBe(true);
  });

  it("computes capped monthly accruals and exact year-end carry-over + PH SIL cash conversion", () => {
    const step1 = computeMonthlyAccrualDelta({
      annualEntitlementDays: 10,
      currentAccruedDays: 0,
    });
    expect(step1.deltaDays).toBe(0.83);
    expect(step1.nextAccruedDays).toBe(0.83);

    const cappedStep = computeMonthlyAccrualDelta({
      annualEntitlementDays: 10,
      currentAccruedDays: 9.6,
    });
    expect(cappedStep.deltaDays).toBe(0.4);
    expect(cappedStep.nextAccruedDays).toBe(10);

    // PH SIL: 5 accrued, 1.5 used -> 3.5 unused, 0 carry-over, 3.5 cash-convertible, 0 forfeited
    const silYearEnd = computeYearEndCarryOverAndSilMonetization({
      policy: { maxCarryOverDays: 0, isConvertibleToCash: true },
      balance: {
        accruedDays: 5,
        carriedOverDays: 0,
        usedDays: 1.5,
        pendingDays: 0,
        monetizedDays: 0,
      },
    });
    expect(silYearEnd.unusedDays).toBe(3.5);
    expect(silYearEnd.carryOverDays).toBe(0);
    expect(silYearEnd.cashConvertibleDays).toBe(3.5);
    expect(silYearEnd.forfeitedDays).toBe(0);

    // Vacation Leave: 10 accrued, 2 used -> 8 unused, max 5 carry-over, 0 cash, 3 forfeited
    const vlYearEnd = computeYearEndCarryOverAndSilMonetization({
      policy: { maxCarryOverDays: 5, isConvertibleToCash: false },
      balance: {
        accruedDays: 10,
        carriedOverDays: 0,
        usedDays: 2,
        pendingDays: 0,
        monetizedDays: 0,
      },
    });
    expect(vlYearEnd.unusedDays).toBe(8);
    expect(vlYearEnd.carryOverDays).toBe(5);
    expect(vlYearEnd.cashConvertibleDays).toBe(0);
    expect(vlYearEnd.forfeitedDays).toBe(3);
  });

  it("preserves all existing PAYROLL_DTR_CSV_HEADERS in exact order and appends paid_leave_days and unpaid_lwop_days", () => {
    expect(PAYROLL_DTR_CSV_HEADERS).toEqual([
      "employee_code",
      "legal_full_name",
      "org_unit",
      "shift_date",
      "iana_timezone",
      "regular_hours",
      "nsd_minutes_22_06",
      "paid_short_break_mins_non_deductible",
      "unpaid_meal_mins",
      "overbreak_mins",
      "exception_status",
      "paid_leave_days",
      "unpaid_lwop_days",
    ]);
  });
});
