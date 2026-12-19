/**
 * Pure deterministic Philippine Statutory Payroll Calculation Engine (2025–2026).
 *
 * Statutory & Engineering Guarantees:
 * - Zero React, DOM, DB, storage, Node, or network dependencies so server route
 *   handlers, UI previews, and Vitest unit tests share identical integer math.
 * - Exact integer centavo arithmetic with BigInt-backed `mulDivHalfUp()` — zero
 *   IEEE-754 floating-point drift and zero 53-bit multiplication overflow.
 * - Current 2025–2026 Philippine statutory schedules:
 *   - SSS (RA 11199 Circular 2024-006): 15% total (10% ER / 5% EE), Regular MSC
 *     PHP 5,000–20,000, WISP/MPF PHP 20,500–35,000, EC ER PHP 10 / PHP 30.
 *   - PhilHealth (RA 11223): 5.0% total (2.5% EE / 2.5% ER), floor PHP 10,000,
 *     ceiling PHP 100,000.
 *   - Pag-IBIG / HDMF (Circular 460): MFS cap PHP 10,000, 1% EE if <= PHP 1,500
 *     else 2% EE / 2% ER capped at PHP 200.00 each.
 *   - BIR TRAIN (RA 10963 revised 2023–2026): semi-monthly & monthly tables,
 *     MWE tax exemption, and PHP 90,000/yr 13th-month/other-benefits ceiling.
 *   - PH Labor Code Art. 86: minimum 10% Night Shift Differential (NSD).
 *   - PD 851: 13th-month pay accrual (earned basic / 12).
 * - Non-deductible paid breaks: paid short breaks and overbreaks never reduce
 *   basic salary; only verified tardiness (`lateMins` on tracked staff) and
 *   approved `UNPAID_LWOP` reduce earned basic pay.
 */

import { sanitizeCsvCell } from "@/lib/workspace/operations-engine";

export type PayrollJurisdiction = "PH" | "GLOBAL";
export type PayrollPayFrequency = "SEMI_MONTHLY" | "MONTHLY";
export type PayrollStatutoryHalf = "FIRST_HALF" | "SECOND_HALF" | "FULL_MONTH";
export type PayrollPeriodStatus =
  | "DRAFT"
  | "COMPUTED"
  | "APPROVED"
  | "FINALIZED";

export type PayrollAdjustmentKind =
  | "TAXABLE_EARNING"
  | "NON_TAXABLE_ALLOWANCE"
  | "SIL_CASH_CONVERSION"
  | "THIRTEENTH_MONTH_PAYOUT"
  | "LOAN_DEDUCTION"
  | "OTHER_DEDUCTION";

export type PayrollExportType =
  | "register"
  | "bank"
  | "sss"
  | "philhealth"
  | "pagibig"
  | "bir";

export const SSS_MIN_MSC_CENTAVOS = 500_000; // PHP 5,000.00
export const SSS_FIRST_STEP_THRESHOLD_CENTAVOS = 525_000; // PHP 5,250.00
export const SSS_MAX_MSC_THRESHOLD_CENTAVOS = 3_475_000; // PHP 34,750.00
export const SSS_MSC_STEP_CENTAVOS = 50_000; // PHP 500.00
export const SSS_REGULAR_MSC_CAP_CENTAVOS = 2_000_000; // PHP 20,000.00
export const SSS_TOTAL_MSC_CAP_CENTAVOS = 3_500_000; // PHP 35,000.00
export const SSS_EC_HIGH_THRESHOLD_CENTAVOS = 1_500_000; // PHP 15,000.00
export const SSS_EC_LOW_CENTAVOS = 1_000; // PHP 10.00
export const SSS_EC_HIGH_CENTAVOS = 3_000; // PHP 30.00

export const PHILHEALTH_FLOOR_CENTAVOS = 1_000_000; // PHP 10,000.00
export const PHILHEALTH_CEILING_CENTAVOS = 10_000_000; // PHP 100,000.00

export const PAGIBIG_LOW_THRESHOLD_CENTAVOS = 150_000; // PHP 1,500.00
export const PAGIBIG_MFS_CAP_CENTAVOS = 1_000_000; // PHP 10,000.00
export const PAGIBIG_SHARE_CAP_CENTAVOS = 20_000; // PHP 200.00

export const ANNUAL_THIRTEENTH_EXEMPT_CAP_CENTAVOS = 9_000_000; // PHP 90,000.00

/**
 * Exact BigInt-backed integer `round((value * numerator) / denominator)` using
 * round-half-away-from-zero semantics. Eliminates IEEE-754 float drift and
 * 53-bit intermediate overflow.
 */
export function mulDivHalfUp(
  value: number,
  numerator: number,
  denominator: number
): number {
  if (denominator === 0) {
    throw new RangeError("Division by zero in mulDivHalfUp.");
  }
  const v = BigInt(Math.trunc(value));
  const n = BigInt(Math.trunc(numerator));
  const d = BigInt(Math.trunc(denominator));
  const neg = (v < BigInt(0)) !== (n < BigInt(0)) !== (d < BigInt(0));
  const absProd = (v < BigInt(0) ? -v : v) * (n < BigInt(0) ? -n : n);
  const absDen = d < BigInt(0) ? -d : d;
  const rounded = (absProd + absDen / BigInt(2)) / absDen;
  return Number(neg ? -rounded : rounded);
}

/**
 * Deterministically splits a monthly centavo figure across cutoffs:
 * - `FULL_MONTH` -> full amount
 * - `FIRST_HALF` -> floor(n / 2)
 * - `SECOND_HALF` -> n - floor(n / 2) (1-centavo remainder conserved)
 */
export function allocateStatutoryForHalf(
  monthlyCentavos: number,
  half: PayrollStatutoryHalf
): number {
  const safe = Math.max(0, Math.trunc(monthlyCentavos));
  if (half === "FULL_MONTH") return safe;
  const firstHalf = Math.floor(safe / 2);
  return half === "FIRST_HALF" ? firstHalf : safe - firstHalf;
}

/**
 * Formats exact integer centavos as a human-readable currency string.
 * Pass `asciiPrefix: true` for PDF/CSV outputs (`PHP 26,000.00`).
 */
export function formatCentavos(
  centavos: number,
  currency: string = "PHP",
  options?: { readonly asciiPrefix?: boolean }
): string {
  const safe = Number.isFinite(centavos) ? Math.trunc(centavos) : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const upper = currency.trim().toUpperCase() || "PHP";
  const prefix = options?.asciiPrefix
    ? `${upper} `
    : upper === "PHP"
      ? "₱"
      : upper === "USD"
        ? "$"
        : `${upper} `;
  return `${neg ? "-" : ""}${prefix}${wholeFormatted}.${frac}`;
}

export function formatCentavosDecimal(centavos: number): string {
  const safe = Number.isFinite(centavos) ? Math.trunc(centavos) : 0;
  const neg = safe < 0;
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/**
 * Masks raw bank account numbers strictly to the trailing 4 characters
 * (`****4821`) for safe UI and audit display.
 */
export function maskBankAccountNumber(
  raw: string | null | undefined
): string | null {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, "");
  if (!cleaned) return null;
  if (cleaned.length <= 4) {
    return `****${cleaned}`;
  }
  return `****${cleaned.slice(-4)}`;
}

export interface SssContributionBreakdown {
  readonly totalMscCentavos: number;
  readonly regularMscCentavos: number;
  readonly wispMscCentavos: number;
  readonly sssEeCentavos: number;
  readonly sssErCentavos: number;
  readonly wispEeCentavos: number;
  readonly wispErCentavos: number;
  readonly ecErCentavos: number;
}

/**
 * SSS RA 11199 2025–2026 Final Schedule (15% total: 10% ER / 5% EE).
 * Returns all zeros when `monthlyBasicCentavos <= 0`.
 */
export function computeSssContribution(
  monthlyBasicCentavos: number
): SssContributionBreakdown {
  const base = Math.trunc(monthlyBasicCentavos);
  if (!Number.isFinite(base) || base <= 0) {
    return {
      totalMscCentavos: 0,
      regularMscCentavos: 0,
      wispMscCentavos: 0,
      sssEeCentavos: 0,
      sssErCentavos: 0,
      wispEeCentavos: 0,
      wispErCentavos: 0,
      ecErCentavos: 0,
    };
  }

  let totalMscCentavos: number;
  if (base < SSS_FIRST_STEP_THRESHOLD_CENTAVOS) {
    totalMscCentavos = SSS_MIN_MSC_CENTAVOS;
  } else if (base >= SSS_MAX_MSC_THRESHOLD_CENTAVOS) {
    totalMscCentavos = SSS_TOTAL_MSC_CAP_CENTAVOS;
  } else {
    const stepIndex =
      Math.floor((base - SSS_FIRST_STEP_THRESHOLD_CENTAVOS) / SSS_MSC_STEP_CENTAVOS) +
      1;
    totalMscCentavos = Math.min(
      SSS_TOTAL_MSC_CAP_CENTAVOS,
      SSS_MIN_MSC_CENTAVOS + stepIndex * SSS_MSC_STEP_CENTAVOS
    );
  }

  const regularMscCentavos = Math.min(
    totalMscCentavos,
    SSS_REGULAR_MSC_CAP_CENTAVOS
  );
  const wispMscCentavos = Math.max(
    0,
    totalMscCentavos - SSS_REGULAR_MSC_CAP_CENTAVOS
  );

  return {
    totalMscCentavos,
    regularMscCentavos,
    wispMscCentavos,
    sssEeCentavos: mulDivHalfUp(regularMscCentavos, 5, 100),
    sssErCentavos: mulDivHalfUp(regularMscCentavos, 10, 100),
    wispEeCentavos: mulDivHalfUp(wispMscCentavos, 5, 100),
    wispErCentavos: mulDivHalfUp(wispMscCentavos, 10, 100),
    ecErCentavos:
      totalMscCentavos >= SSS_EC_HIGH_THRESHOLD_CENTAVOS
        ? SSS_EC_HIGH_CENTAVOS
        : SSS_EC_LOW_CENTAVOS,
  };
}

export interface StatutorySharePair {
  readonly eeCentavos: number;
  readonly erCentavos: number;
}

/**
 * PhilHealth RA 11223 2025–2026 Schedule (5.0% total: 2.5% EE / 2.5% ER).
 * Floor PHP 10,000.00 (PHP 250 EE / PHP 250 ER); Ceiling PHP 100,000.00 (PHP 2,500 / PHP 2,500).
 * Returns zeros when `monthlyBasicCentavos <= 0`.
 */
export function computePhilHealthContribution(
  monthlyBasicCentavos: number
): StatutorySharePair {
  const base = Math.trunc(monthlyBasicCentavos);
  if (!Number.isFinite(base) || base <= 0) {
    return { eeCentavos: 0, erCentavos: 0 };
  }
  const clamped = Math.min(
    PHILHEALTH_CEILING_CENTAVOS,
    Math.max(PHILHEALTH_FLOOR_CENTAVOS, base)
  );
  const totalPremium = mulDivHalfUp(clamped, 5, 100);
  const eeCentavos = Math.floor(totalPremium / 2);
  return {
    eeCentavos,
    erCentavos: totalPremium - eeCentavos,
  };
}

/**
 * Pag-IBIG / HDMF Circular 460 (PHP 10,000 MFS cap; PHP 200 max EE/ER share).
 * Returns zeros when `monthlyBasicCentavos <= 0`.
 */
export function computePagIbigContribution(
  monthlyBasicCentavos: number
): StatutorySharePair {
  const base = Math.trunc(monthlyBasicCentavos);
  if (!Number.isFinite(base) || base <= 0) {
    return { eeCentavos: 0, erCentavos: 0 };
  }
  const mfs = Math.min(PAGIBIG_MFS_CAP_CENTAVOS, base);
  const eeRate = base <= PAGIBIG_LOW_THRESHOLD_CENTAVOS ? 1 : 2;
  return {
    eeCentavos: Math.min(PAGIBIG_SHARE_CAP_CENTAVOS, mulDivHalfUp(mfs, eeRate, 100)),
    erCentavos: Math.min(PAGIBIG_SHARE_CAP_CENTAVOS, mulDivHalfUp(mfs, 2, 100)),
  };
}

/**
 * BIR TRAIN Revised Withholding Tax Table (RA 10963, effective 2023–2026).
 * Exact centavo brackets for SEMI_MONTHLY and MONTHLY payroll frequencies.
 */
export function computeBirTrainWithholdingTax(
  taxableIncomeCentavos: number,
  payFrequency: PayrollPayFrequency
): number {
  const taxable = Math.max(0, Math.trunc(taxableIncomeCentavos));

  if (payFrequency === "SEMI_MONTHLY") {
    if (taxable <= 1_041_700) return 0;
    if (taxable < 1_666_700) {
      return mulDivHalfUp(taxable - 1_041_700, 15, 100);
    }
    if (taxable < 3_333_300) {
      return 93_750 + mulDivHalfUp(taxable - 1_666_700, 20, 100);
    }
    if (taxable < 8_333_300) {
      return 427_070 + mulDivHalfUp(taxable - 3_333_300, 25, 100);
    }
    if (taxable < 33_333_300) {
      return 1_677_070 + mulDivHalfUp(taxable - 8_333_300, 30, 100);
    }
    return 9_177_070 + mulDivHalfUp(taxable - 33_333_300, 35, 100);
  }

  // MONTHLY
  if (taxable <= 2_083_300) return 0;
  if (taxable < 3_333_300) {
    return mulDivHalfUp(taxable - 2_083_300, 15, 100);
  }
  if (taxable < 6_666_700) {
    return 187_500 + mulDivHalfUp(taxable - 3_333_300, 20, 100);
  }
  if (taxable < 16_666_700) {
    return 854_180 + mulDivHalfUp(taxable - 6_666_700, 25, 100);
  }
  if (taxable < 66_666_700) {
    return 3_354_180 + mulDivHalfUp(taxable - 16_666_700, 30, 100);
  }
  return 18_354_180 + mulDivHalfUp(taxable - 66_666_700, 35, 100);
}

export interface PayrollAdjustmentEntry {
  readonly kind: PayrollAdjustmentKind;
  readonly amountCentavos: number;
}

export interface ComputePayrollItemInput {
  readonly jurisdiction: PayrollJurisdiction;
  readonly payFrequency: PayrollPayFrequency;
  readonly statutoryHalf: PayrollStatutoryHalf;
  readonly monthlyBasicCentavos: number;
  readonly deMinimisMonthlyCentavos: number;
  readonly taxableAllowanceMonthlyCentavos: number;
  readonly workDaysPerYear: 261 | 313;
  readonly isMwe: boolean;
  readonly sssExempt: boolean;
  readonly philhealthExempt: boolean;
  readonly pagibigExempt: boolean;
  readonly isAttendanceTracked: boolean;
  readonly paidLeaveDaysX100: number;
  readonly unpaidLwopDaysX100: number;
  readonly lateMins: number;
  readonly nsdMins: number;
  readonly adjustments?: readonly PayrollAdjustmentEntry[];
  readonly priorYtdExemptBenefitsCentavos?: number;
}

export interface ComputedPayrollItemResult {
  readonly monthlyBasicSnapshotCentavos: number;
  readonly dailyRateCentavos: number;
  readonly hourlyRateCentavos: number;
  readonly minuteRateCentavos: number;
  readonly periodBasicCentavos: number;
  readonly paidLeaveDaysX100: number;
  readonly unpaidLwopDaysX100: number;
  readonly lwopDeductionCentavos: number;
  readonly lateMins: number;
  readonly lateDeductionCentavos: number;
  readonly nsdMins: number;
  readonly nsdPayCentavos: number;
  readonly deMinimisCentavos: number;
  readonly taxableAllowanceCentavos: number;
  readonly adjustmentsTaxableCentavos: number;
  readonly adjustmentsNontaxableCentavos: number;
  readonly adjustmentsDeductionCentavos: number;
  readonly exemptBenefitsUsedCentavos: number;
  readonly taxableThirteenthOverflowCentavos: number;
  readonly grossPayCentavos: number;
  readonly sssEeCentavos: number;
  readonly sssErCentavos: number;
  readonly sssWispEeCentavos: number;
  readonly sssWispErCentavos: number;
  readonly sssEcErCentavos: number;
  readonly philhealthEeCentavos: number;
  readonly philhealthErCentavos: number;
  readonly pagibigEeCentavos: number;
  readonly pagibigErCentavos: number;
  readonly taxableIncomeCentavos: number;
  readonly withholdingTaxCentavos: number;
  readonly thirteenthMonthAccrualCentavos: number;
  readonly totalDeductionsCentavos: number;
  readonly netPayCentavos: number;
  readonly hasDeductionCapWarning: boolean;
}

/**
 * Computes one employee's complete statutory payroll breakdown for a cutoff
 * using exact integer centavos. Never deducts paid breaks or overbreaks.
 */
export function computePayrollItem(
  input: ComputePayrollItemInput
): ComputedPayrollItemResult {
  const monthlyBasic = Math.max(0, Math.trunc(input.monthlyBasicCentavos));
  const deMinimisMonthly = Math.max(
    0,
    Math.trunc(input.deMinimisMonthlyCentavos)
  );
  const taxableAllowanceMonthly = Math.max(
    0,
    Math.trunc(input.taxableAllowanceMonthlyCentavos)
  );
  const workDaysPerYear = input.workDaysPerYear === 313 ? 313 : 261;

  const dailyRateCentavos = mulDivHalfUp(monthlyBasic, 12, workDaysPerYear);
  const hourlyRateCentavos = mulDivHalfUp(dailyRateCentavos, 1, 8);
  const minuteRateCentavos = mulDivHalfUp(hourlyRateCentavos, 1, 60);

  const periodHalf: PayrollStatutoryHalf =
    input.payFrequency === "MONTHLY" ? "FULL_MONTH" : input.statutoryHalf;

  const periodBasicCentavos = allocateStatutoryForHalf(monthlyBasic, periodHalf);
  const deMinimisCentavos = allocateStatutoryForHalf(
    deMinimisMonthly,
    periodHalf
  );
  const taxableAllowanceCentavos = allocateStatutoryForHalf(
    taxableAllowanceMonthly,
    periodHalf
  );

  const paidLeaveDaysX100 = Math.max(0, Math.trunc(input.paidLeaveDaysX100));
  const unpaidLwopDaysX100 = Math.max(0, Math.trunc(input.unpaidLwopDaysX100));
  const lwopDeductionCentavos =
    unpaidLwopDaysX100 > 0
      ? mulDivHalfUp(dailyRateCentavos, unpaidLwopDaysX100, 100)
      : 0;

  const effectiveLateMins = input.isAttendanceTracked
    ? Math.max(0, Math.trunc(input.lateMins))
    : 0;
  const lateDeductionCentavos =
    effectiveLateMins > 0
      ? mulDivHalfUp(dailyRateCentavos, effectiveLateMins, 480)
      : 0;

  const safeNsdMins = Math.max(0, Math.trunc(input.nsdMins));
  // PH Labor Code Art. 86: minimum 10% NSD on hourly rate (daily / 8 / 60 * 0.10 = daily / 4800)
  const nsdPayCentavos =
    safeNsdMins > 0 ? mulDivHalfUp(dailyRateCentavos, safeNsdMins, 4800) : 0;

  const earnedBasicCentavos = Math.max(
    0,
    periodBasicCentavos - lwopDeductionCentavos - lateDeductionCentavos
  );

  let adjustmentsTaxableCentavos = 0;
  let adjustmentsNontaxableCentavos = 0;
  let adjustmentsDeductionCentavos = 0;
  let remainingThirteenthExemptCap = Math.max(
    0,
    ANNUAL_THIRTEENTH_EXEMPT_CAP_CENTAVOS -
      Math.max(0, Math.trunc(input.priorYtdExemptBenefitsCentavos ?? 0))
  );
  let exemptBenefitsUsedCentavos = 0;
  let taxableThirteenthOverflowCentavos = 0;

  for (const adj of input.adjustments ?? []) {
    const amount = Math.max(0, Math.trunc(adj.amountCentavos));
    if (amount === 0) continue;

    if (adj.kind === "TAXABLE_EARNING") {
      adjustmentsTaxableCentavos += amount;
    } else if (
      adj.kind === "NON_TAXABLE_ALLOWANCE" ||
      adj.kind === "SIL_CASH_CONVERSION"
    ) {
      adjustmentsNontaxableCentavos += amount;
    } else if (adj.kind === "THIRTEENTH_MONTH_PAYOUT") {
      const exemptPart = Math.min(amount, remainingThirteenthExemptCap);
      const taxableOverflow = amount - exemptPart;
      remainingThirteenthExemptCap -= exemptPart;
      exemptBenefitsUsedCentavos += exemptPart;
      taxableThirteenthOverflowCentavos += taxableOverflow;
      adjustmentsNontaxableCentavos += exemptPart;
      adjustmentsTaxableCentavos += taxableOverflow;
    } else {
      adjustmentsDeductionCentavos += amount;
    }
  }

  const isGlobal = input.jurisdiction === "GLOBAL";
  const sssMonthly =
    isGlobal || input.sssExempt
      ? computeSssContribution(0)
      : computeSssContribution(monthlyBasic);
  const philHealthMonthly =
    isGlobal || input.philhealthExempt
      ? { eeCentavos: 0, erCentavos: 0 }
      : computePhilHealthContribution(monthlyBasic);
  const pagIbigMonthly =
    isGlobal || input.pagibigExempt
      ? { eeCentavos: 0, erCentavos: 0 }
      : computePagIbigContribution(monthlyBasic);

  const sssEeCentavos = allocateStatutoryForHalf(
    sssMonthly.sssEeCentavos,
    periodHalf
  );
  const sssErCentavos = allocateStatutoryForHalf(
    sssMonthly.sssErCentavos,
    periodHalf
  );
  const sssWispEeCentavos = allocateStatutoryForHalf(
    sssMonthly.wispEeCentavos,
    periodHalf
  );
  const sssWispErCentavos = allocateStatutoryForHalf(
    sssMonthly.wispErCentavos,
    periodHalf
  );
  const sssEcErCentavos = allocateStatutoryForHalf(
    sssMonthly.ecErCentavos,
    periodHalf
  );
  const philhealthEeCentavos = allocateStatutoryForHalf(
    philHealthMonthly.eeCentavos,
    periodHalf
  );
  const philhealthErCentavos = allocateStatutoryForHalf(
    philHealthMonthly.erCentavos,
    periodHalf
  );
  const pagibigEeCentavos = allocateStatutoryForHalf(
    pagIbigMonthly.eeCentavos,
    periodHalf
  );
  const pagibigErCentavos = allocateStatutoryForHalf(
    pagIbigMonthly.erCentavos,
    periodHalf
  );

  const totalStatutoryEeCentavos =
    sssEeCentavos +
    sssWispEeCentavos +
    philhealthEeCentavos +
    pagibigEeCentavos;

  const taxableIncomeCentavos = Math.max(
    0,
    earnedBasicCentavos +
      nsdPayCentavos +
      taxableAllowanceCentavos +
      adjustmentsTaxableCentavos -
      totalStatutoryEeCentavos
  );

  const withholdingTaxCentavos =
    isGlobal || input.isMwe
      ? 0
      : computeBirTrainWithholdingTax(
          taxableIncomeCentavos,
          input.payFrequency
        );

  const thirteenthMonthAccrualCentavos = mulDivHalfUp(
    earnedBasicCentavos,
    1,
    12
  );

  const grossPayCentavos =
    earnedBasicCentavos +
    nsdPayCentavos +
    deMinimisCentavos +
    taxableAllowanceCentavos +
    adjustmentsTaxableCentavos +
    adjustmentsNontaxableCentavos;

  const totalDeductionsCentavos =
    totalStatutoryEeCentavos +
    withholdingTaxCentavos +
    adjustmentsDeductionCentavos;

  const hasDeductionCapWarning = totalDeductionsCentavos > grossPayCentavos;
  const netPayCentavos = Math.max(0, grossPayCentavos - totalDeductionsCentavos);

  return {
    monthlyBasicSnapshotCentavos: monthlyBasic,
    dailyRateCentavos,
    hourlyRateCentavos,
    minuteRateCentavos,
    periodBasicCentavos,
    paidLeaveDaysX100,
    unpaidLwopDaysX100,
    lwopDeductionCentavos,
    lateMins: effectiveLateMins,
    lateDeductionCentavos,
    nsdMins: safeNsdMins,
    nsdPayCentavos,
    deMinimisCentavos,
    taxableAllowanceCentavos,
    adjustmentsTaxableCentavos,
    adjustmentsNontaxableCentavos,
    adjustmentsDeductionCentavos,
    exemptBenefitsUsedCentavos,
    taxableThirteenthOverflowCentavos,
    grossPayCentavos,
    sssEeCentavos,
    sssErCentavos,
    sssWispEeCentavos,
    sssWispErCentavos,
    sssEcErCentavos,
    philhealthEeCentavos,
    philhealthErCentavos,
    pagibigEeCentavos,
    pagibigErCentavos,
    taxableIncomeCentavos,
    withholdingTaxCentavos,
    thirteenthMonthAccrualCentavos,
    totalDeductionsCentavos,
    netPayCentavos,
    hasDeductionCapWarning,
  };
}

// =============================================================================
// Formula-Safe RFC 4180 CSV Remittance & Register Builders
// =============================================================================

export interface PayrollExportRow {
  readonly employeeCode: string;
  readonly legalFullName: string;
  readonly orgUnitName: string;
  readonly currency: string;
  readonly periodCode: string;
  readonly payDate: string;
  readonly sssNumber: string;
  readonly philHealthNumber: string;
  readonly pagIbigNumber: string;
  readonly tinNumber: string;
  readonly bankName: string;
  readonly bankAccountNumber: string;
  readonly monthlyBasicCentavos: number;
  readonly periodBasicCentavos: number;
  readonly lwopDeductionCentavos: number;
  readonly lateDeductionCentavos: number;
  readonly nsdPayCentavos: number;
  readonly deMinimisCentavos: number;
  readonly taxableAllowanceCentavos: number;
  readonly adjustmentsTaxableCentavos: number;
  readonly adjustmentsNontaxableCentavos: number;
  readonly adjustmentsDeductionCentavos: number;
  readonly grossPayCentavos: number;
  readonly sssEeCentavos: number;
  readonly sssErCentavos: number;
  readonly sssWispEeCentavos: number;
  readonly sssWispErCentavos: number;
  readonly sssEcErCentavos: number;
  readonly philhealthEeCentavos: number;
  readonly philhealthErCentavos: number;
  readonly pagibigEeCentavos: number;
  readonly pagibigErCentavos: number;
  readonly taxableIncomeCentavos: number;
  readonly withholdingTaxCentavos: number;
  readonly thirteenthMonthAccrualCentavos: number;
  readonly totalDeductionsCentavos: number;
  readonly netPayCentavos: number;
}

function buildCsvDocument(
  headers: readonly string[],
  rows: readonly (readonly (string | number)[])[]
): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(",");
  const dataLines = rows.map((row) =>
    row.map((cell) => sanitizeCsvCell(cell)).join(",")
  );
  return [headerLine, ...dataLines].join("\r\n");
}

export function buildPayrollRegisterCsv(
  rows: readonly PayrollExportRow[]
): string {
  return buildCsvDocument(
    [
      "period_code",
      "pay_date",
      "employee_code",
      "legal_full_name",
      "org_unit",
      "currency",
      "period_basic",
      "lwop_deduction",
      "late_deduction",
      "nsd_pay_10pct",
      "de_minimis",
      "taxable_allowance",
      "adj_taxable",
      "adj_nontaxable",
      "gross_pay",
      "sss_ee",
      "sss_wisp_ee",
      "philhealth_ee",
      "pagibig_ee",
      "withholding_tax",
      "adj_deductions",
      "total_deductions",
      "net_pay",
      "thirteenth_month_accrual",
    ],
    rows.map((r) => [
      r.periodCode,
      r.payDate,
      r.employeeCode,
      r.legalFullName,
      r.orgUnitName,
      r.currency,
      formatCentavosDecimal(r.periodBasicCentavos),
      formatCentavosDecimal(r.lwopDeductionCentavos),
      formatCentavosDecimal(r.lateDeductionCentavos),
      formatCentavosDecimal(r.nsdPayCentavos),
      formatCentavosDecimal(r.deMinimisCentavos),
      formatCentavosDecimal(r.taxableAllowanceCentavos),
      formatCentavosDecimal(r.adjustmentsTaxableCentavos),
      formatCentavosDecimal(r.adjustmentsNontaxableCentavos),
      formatCentavosDecimal(r.grossPayCentavos),
      formatCentavosDecimal(r.sssEeCentavos),
      formatCentavosDecimal(r.sssWispEeCentavos),
      formatCentavosDecimal(r.philhealthEeCentavos),
      formatCentavosDecimal(r.pagibigEeCentavos),
      formatCentavosDecimal(r.withholdingTaxCentavos),
      formatCentavosDecimal(r.adjustmentsDeductionCentavos),
      formatCentavosDecimal(r.totalDeductionsCentavos),
      formatCentavosDecimal(r.netPayCentavos),
      formatCentavosDecimal(r.thirteenthMonthAccrualCentavos),
    ])
  );
}

export function buildBankAdviceCsv(rows: readonly PayrollExportRow[]): string {
  return buildCsvDocument(
    [
      "period_code",
      "pay_date",
      "employee_code",
      "account_name",
      "bank_name",
      "bank_account_number",
      "currency",
      "net_pay_amount",
    ],
    rows.map((r) => [
      r.periodCode,
      r.payDate,
      r.employeeCode,
      r.legalFullName,
      r.bankName,
      r.bankAccountNumber,
      r.currency,
      formatCentavosDecimal(r.netPayCentavos),
    ])
  );
}

export function buildSssR3Csv(rows: readonly PayrollExportRow[]): string {
  return buildCsvDocument(
    [
      "period_code",
      "employee_code",
      "sss_number",
      "legal_full_name",
      "monthly_basic",
      "sss_regular_ee",
      "sss_regular_er",
      "sss_wisp_ee",
      "sss_wisp_er",
      "sss_ec_er",
      "total_sss_remittance",
    ],
    rows.map((r) => [
      r.periodCode,
      r.employeeCode,
      r.sssNumber,
      r.legalFullName,
      formatCentavosDecimal(r.monthlyBasicCentavos),
      formatCentavosDecimal(r.sssEeCentavos),
      formatCentavosDecimal(r.sssErCentavos),
      formatCentavosDecimal(r.sssWispEeCentavos),
      formatCentavosDecimal(r.sssWispErCentavos),
      formatCentavosDecimal(r.sssEcErCentavos),
      formatCentavosDecimal(
        r.sssEeCentavos +
          r.sssErCentavos +
          r.sssWispEeCentavos +
          r.sssWispErCentavos +
          r.sssEcErCentavos
      ),
    ])
  );
}

export function buildPhilHealthRf1Csv(
  rows: readonly PayrollExportRow[]
): string {
  return buildCsvDocument(
    [
      "period_code",
      "employee_code",
      "philhealth_number",
      "legal_full_name",
      "monthly_basic",
      "philhealth_ee",
      "philhealth_er",
      "total_philhealth_premium",
    ],
    rows.map((r) => [
      r.periodCode,
      r.employeeCode,
      r.philHealthNumber,
      r.legalFullName,
      formatCentavosDecimal(r.monthlyBasicCentavos),
      formatCentavosDecimal(r.philhealthEeCentavos),
      formatCentavosDecimal(r.philhealthErCentavos),
      formatCentavosDecimal(r.philhealthEeCentavos + r.philhealthErCentavos),
    ])
  );
}

export function buildPagIbigMcrfCsv(
  rows: readonly PayrollExportRow[]
): string {
  return buildCsvDocument(
    [
      "period_code",
      "employee_code",
      "pagibig_mid_number",
      "legal_full_name",
      "monthly_basic",
      "pagibig_ee",
      "pagibig_er",
      "total_pagibig_contribution",
    ],
    rows.map((r) => [
      r.periodCode,
      r.employeeCode,
      r.pagIbigNumber,
      r.legalFullName,
      formatCentavosDecimal(r.monthlyBasicCentavos),
      formatCentavosDecimal(r.pagibigEeCentavos),
      formatCentavosDecimal(r.pagibigErCentavos),
      formatCentavosDecimal(r.pagibigEeCentavos + r.pagibigErCentavos),
    ])
  );
}

export function buildBir1601CCsv(rows: readonly PayrollExportRow[]): string {
  return buildCsvDocument(
    [
      "period_code",
      "pay_date",
      "employee_code",
      "tin_number",
      "legal_full_name",
      "gross_compensation",
      "non_taxable_benefits",
      "mandatory_ee_contributions",
      "taxable_income",
      "withholding_tax",
    ],
    rows.map((r) => [
      r.periodCode,
      r.payDate,
      r.employeeCode,
      r.tinNumber,
      r.legalFullName,
      formatCentavosDecimal(r.grossPayCentavos),
      formatCentavosDecimal(
        r.deMinimisCentavos + r.adjustmentsNontaxableCentavos
      ),
      formatCentavosDecimal(
        r.sssEeCentavos +
          r.sssWispEeCentavos +
          r.philhealthEeCentavos +
          r.pagibigEeCentavos
      ),
      formatCentavosDecimal(r.taxableIncomeCentavos),
      formatCentavosDecimal(r.withholdingTaxCentavos),
    ])
  );
}

// =============================================================================
// Frozen Payslip Text Layout Builder (pure, zero Node dependencies)
// =============================================================================

export interface PayslipPdfInput {
  readonly orgName: string;
  readonly periodCode: string;
  readonly periodLabel: string;
  readonly cutoffStartDate: string;
  readonly cutoffEndDate: string;
  readonly payDate: string;
  readonly payFrequency: PayrollPayFrequency;
  readonly statutoryHalf: PayrollStatutoryHalf;
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly orgUnitName: string;
  readonly currency: string;
  readonly periodBasicCentavos: number;
  readonly paidLeaveDaysX100: number;
  readonly unpaidLwopDaysX100: number;
  readonly lwopDeductionCentavos: number;
  readonly lateMins: number;
  readonly lateDeductionCentavos: number;
  readonly nsdMins: number;
  readonly nsdPayCentavos: number;
  readonly deMinimisCentavos: number;
  readonly taxableAllowanceCentavos: number;
  readonly adjustmentsTaxableCentavos: number;
  readonly adjustmentsNontaxableCentavos: number;
  readonly adjustmentsDeductionCentavos: number;
  readonly grossPayCentavos: number;
  readonly sssEeCentavos: number;
  readonly sssWispEeCentavos: number;
  readonly philhealthEeCentavos: number;
  readonly pagibigEeCentavos: number;
  readonly withholdingTaxCentavos: number;
  readonly totalDeductionsCentavos: number;
  readonly netPayCentavos: number;
  readonly thirteenthMonthAccrualCentavos: number;
  readonly ytdThirteenthMonthAccrualCentavos: number;
  readonly documentRefId: string;
  readonly verificationDigestHint: string;
}

export function buildFrozenPayslipLines(input: PayslipPdfInput): string[] {
  const money = (amount: number) =>
    formatCentavos(amount, input.currency, { asciiPrefix: true });
  const padLine = (label: string, value: string) => {
    const cleanLabel = label.slice(0, 44).padEnd(44, " ");
    return `${cleanLabel} ${value.padStart(20, " ")}`;
  };

  return [
    "LOOMBRACE PAYSLIP STATEMENT — IMMUTABLE ARCHIVAL COPY (TAX_BIR_5Y)",
    "======================================================================",
    `Organization      : ${input.orgName}`,
    `Payroll Period    : ${input.periodCode} — ${input.periodLabel}`,
    `Cutoff Window     : ${input.cutoffStartDate} to ${input.cutoffEndDate} (${input.payFrequency} / ${input.statutoryHalf})`,
    `Pay Date          : ${input.payDate}`,
    `Employee          : ${input.employeeName} (${input.employeeCode})`,
    `Organization Unit : ${input.orgUnitName}`,
    `Reference Doc ID  : ${input.documentRefId}`,
    "----------------------------------------------------------------------",
    "EARNINGS & ADDITIONS",
    padLine("Basic Pay (Period)", money(input.periodBasicCentavos)),
    padLine(
      `Less: Unpaid LWOP (${(input.unpaidLwopDaysX100 / 100).toFixed(2)} day)`,
      `-${money(input.lwopDeductionCentavos)}`
    ),
    padLine(
      `Less: Tardiness (${input.lateMins} mins)`,
      `-${money(input.lateDeductionCentavos)}`
    ),
    padLine(
      `Night Shift Differential (${input.nsdMins} mins @ 10%)`,
      money(input.nsdPayCentavos)
    ),
    padLine("De Minimis Benefits (Non-Taxable)", money(input.deMinimisCentavos)),
    padLine("Taxable Allowance", money(input.taxableAllowanceCentavos)),
    padLine("Taxable Adjustments", money(input.adjustmentsTaxableCentavos)),
    padLine(
      "Non-Taxable Adjustments / SIL Conversion",
      money(input.adjustmentsNontaxableCentavos)
    ),
    "----------------------------------------------------------------------",
    padLine("GROSS PAY", money(input.grossPayCentavos)),
    "----------------------------------------------------------------------",
    "STATUTORY CONTRIBUTIONS, TAX & DEDUCTIONS",
    padLine("SSS Regular (EE 5%)", money(input.sssEeCentavos)),
    padLine("SSS WISP / MPF (EE 5%)", money(input.sssWispEeCentavos)),
    padLine("PhilHealth (EE 2.5%)", money(input.philhealthEeCentavos)),
    padLine("Pag-IBIG / HDMF (EE)", money(input.pagibigEeCentavos)),
    padLine("BIR TRAIN Withholding Tax", money(input.withholdingTaxCentavos)),
    padLine(
      "Loan / Other Deductions",
      money(input.adjustmentsDeductionCentavos)
    ),
    "----------------------------------------------------------------------",
    padLine("TOTAL DEDUCTIONS", money(input.totalDeductionsCentavos)),
    "======================================================================",
    padLine("NET PAY", money(input.netPayCentavos)),
    "======================================================================",
    `Paid Leave Used (Cutoff) : ${(input.paidLeaveDaysX100 / 100).toFixed(2)} day(s)`,
    `13th-Month Accrual (PD 851, Period) : ${money(input.thirteenthMonthAccrualCentavos)}`,
    `13th-Month Accrual (YTD Cumulative) : ${money(input.ytdThirteenthMonthAccrualCentavos)}`,
    "",
    "Note: Paid short breaks (brk_is_paid=true) are non-deductible under PH",
    "Labor Code Art. 85. Store this copy for BIR 5-year tax retention.",
    `Integrity Marker  : ${input.verificationDigestHint}`,
  ];
}
