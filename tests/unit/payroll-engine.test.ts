import { describe, expect, it } from "vitest";
import {
  allocateStatutoryForHalf,
  buildBankAdviceCsv,
  buildBir1601CCsv,
  buildPagIbigMcrfCsv,
  buildPayrollRegisterCsv,
  buildPhilHealthRf1Csv,
  buildSssR3Csv,
  computeBirTrainWithholdingTax,
  computePagIbigContribution,
  computePayrollItem,
  computePhilHealthContribution,
  computeSssContribution,
  maskBankAccountNumber,
  mulDivHalfUp,
  type PayrollExportRow,
} from "@/lib/workspace/payroll-engine";
import { buildFrozenPayslipPdf } from "@/modules/payroll/payslip-pdf";

describe("PH Statutory Payroll Engine (2025–2026 Exact Centavo Math)", () => {
  it("computes BigInt-safe integer mulDivHalfUp without floating-point drift", () => {
    expect(mulDivHalfUp(2_600_000, 12, 261)).toBe(119_540);
    expect(mulDivHalfUp(1, 1, 2)).toBe(1);
    expect(mulDivHalfUp(100_000_000_000, 5, 100)).toBe(5_000_000_000);
  });

  it("conserves 1-centavo remainder across semi-monthly allocation", () => {
    const first = allocateStatutoryForHalf(101, "FIRST_HALF");
    const second = allocateStatutoryForHalf(101, "SECOND_HALF");
    expect(first).toBe(50);
    expect(second).toBe(51);
    expect(first + second).toBe(allocateStatutoryForHalf(101, "FULL_MONTH"));
  });

  it("masks bank account numbers strictly to trailing 4 characters", () => {
    expect(maskBankAccountNumber("1234-5678-4821")).toBe("****4821");
    expect(maskBankAccountNumber("42")).toBe("****42");
    expect(maskBankAccountNumber("   ")).toBeNull();
    expect(maskBankAccountNumber(null)).toBeNull();
  });

  describe("SSS RA 11199 (2025–2026 Final 15% Schedule + WISP/MPF + EC)", () => {
    it("returns zeros when monthly basic is <= 0", () => {
      const zero = computeSssContribution(0);
      expect(zero).toEqual({
        totalMscCentavos: 0,
        regularMscCentavos: 0,
        wispMscCentavos: 0,
        sssEeCentavos: 0,
        sssErCentavos: 0,
        wispEeCentavos: 0,
        wispErCentavos: 0,
        ecErCentavos: 0,
      });
      expect(computeSssContribution(-500_000).sssEeCentavos).toBe(0);
    });

    it("enforces PHP 5,000 floor and EC PHP 10 vs PHP 30 step at PHP 15,000", () => {
      const floor = computeSssContribution(450_000);
      expect(floor.totalMscCentavos).toBe(500_000);
      expect(floor.sssEeCentavos).toBe(25_000);
      expect(floor.sssErCentavos).toBe(50_000);
      expect(floor.wispEeCentavos).toBe(0);
      expect(floor.ecErCentavos).toBe(1_000);

      const belowEc = computeSssContribution(1_450_000);
      expect(belowEc.totalMscCentavos).toBe(1_450_000);
      expect(belowEc.ecErCentavos).toBe(1_000);

      const atEc = computeSssContribution(1_500_000);
      expect(atEc.totalMscCentavos).toBe(1_500_000);
      expect(atEc.ecErCentavos).toBe(3_000);
    });

    it("splits Regular MSC (PHP 20,000 cap) and WISP/MPF (PHP 20,500–35,000)", () => {
      const atRegCap = computeSssContribution(2_000_000);
      expect(atRegCap.regularMscCentavos).toBe(2_000_000);
      expect(atRegCap.wispMscCentavos).toBe(0);
      expect(atRegCap.sssEeCentavos).toBe(100_000);
      expect(atRegCap.sssErCentavos).toBe(200_000);

      const midWisp = computeSssContribution(2_500_000);
      expect(midWisp.regularMscCentavos).toBe(2_000_000);
      expect(midWisp.wispMscCentavos).toBe(500_000);
      expect(midWisp.wispEeCentavos).toBe(25_000);
      expect(midWisp.wispErCentavos).toBe(50_000);
      expect(midWisp.ecErCentavos).toBe(3_000);

      const maxCap = computeSssContribution(12_000_000);
      expect(maxCap.totalMscCentavos).toBe(3_500_000);
      expect(maxCap.regularMscCentavos).toBe(2_000_000);
      expect(maxCap.wispMscCentavos).toBe(1_500_000);
      expect(maxCap.sssEeCentavos + maxCap.wispEeCentavos).toBe(175_000);
      expect(maxCap.sssErCentavos + maxCap.wispErCentavos).toBe(350_000);
    });
  });

  describe("PhilHealth RA 11223 (5.0% Total, PHP 10k Floor / PHP 100k Ceiling)", () => {
    it("returns zeros on <= 0 and clamps floor/ceiling", () => {
      expect(computePhilHealthContribution(0)).toEqual({
        eeCentavos: 0,
        erCentavos: 0,
      });
      expect(computePhilHealthContribution(800_000)).toEqual({
        eeCentavos: 25_000,
        erCentavos: 25_000,
      });
      expect(computePhilHealthContribution(3_000_000)).toEqual({
        eeCentavos: 75_000,
        erCentavos: 75_000,
      });
      expect(computePhilHealthContribution(15_000_000)).toEqual({
        eeCentavos: 250_000,
        erCentavos: 250_000,
      });
    });
  });

  describe("Pag-IBIG / HDMF Circular 460 (PHP 10k MFS Cap, PHP 200 Max)", () => {
    it("handles zero salary, PHP 1,500 rate step, and PHP 200 cap", () => {
      expect(computePagIbigContribution(0)).toEqual({
        eeCentavos: 0,
        erCentavos: 0,
      });
      expect(computePagIbigContribution(150_000)).toEqual({
        eeCentavos: 1_500,
        erCentavos: 3_000,
      });
      expect(computePagIbigContribution(200_000)).toEqual({
        eeCentavos: 4_000,
        erCentavos: 4_000,
      });
      expect(computePagIbigContribution(5_000_000)).toEqual({
        eeCentavos: 20_000,
        erCentavos: 20_000,
      });
    });
  });

  describe("BIR TRAIN Revised Withholding Tax (Semi-Monthly & Monthly)", () => {
    it("covers all 6 semi-monthly brackets accurately", () => {
      expect(computeBirTrainWithholdingTax(1_041_700, "SEMI_MONTHLY")).toBe(0);
      expect(computeBirTrainWithholdingTax(1_241_700, "SEMI_MONTHLY")).toBe(
        30_000
      );
      expect(computeBirTrainWithholdingTax(2_000_000, "SEMI_MONTHLY")).toBe(
        93_750 + mulDivHalfUp(2_000_000 - 1_666_700, 20, 100)
      );
      expect(computeBirTrainWithholdingTax(4_000_000, "SEMI_MONTHLY")).toBe(
        427_070 + mulDivHalfUp(4_000_000 - 3_333_300, 25, 100)
      );
      expect(computeBirTrainWithholdingTax(10_000_000, "SEMI_MONTHLY")).toBe(
        1_677_070 + mulDivHalfUp(10_000_000 - 8_333_300, 30, 100)
      );
      expect(computeBirTrainWithholdingTax(40_000_000, "SEMI_MONTHLY")).toBe(
        9_177_070 + mulDivHalfUp(40_000_000 - 33_333_300, 35, 100)
      );
    });

    it("covers all 6 monthly brackets accurately", () => {
      expect(computeBirTrainWithholdingTax(2_083_300, "MONTHLY")).toBe(0);
      expect(computeBirTrainWithholdingTax(2_583_300, "MONTHLY")).toBe(75_000);
      expect(computeBirTrainWithholdingTax(4_000_000, "MONTHLY")).toBe(
        187_500 + mulDivHalfUp(4_000_000 - 3_333_300, 20, 100)
      );
      expect(computeBirTrainWithholdingTax(8_000_000, "MONTHLY")).toBe(
        854_180 + mulDivHalfUp(8_000_000 - 6_666_700, 25, 100)
      );
      expect(computeBirTrainWithholdingTax(20_000_000, "MONTHLY")).toBe(
        3_354_180 + mulDivHalfUp(20_000_000 - 16_666_700, 30, 100)
      );
      expect(computeBirTrainWithholdingTax(70_000_000, "MONTHLY")).toBe(
        18_354_180 + mulDivHalfUp(70_000_000 - 66_666_700, 35, 100)
      );
    });
  });

  describe("computePayrollItem End-to-End Statutory & Labor Code Rules", () => {
    it("enforces MWE tax exemption, NSD 10%, LWOP, tardiness, and PD 851 13th-month", () => {
      const mwe = computePayrollItem({
        jurisdiction: "PH",
        payFrequency: "SEMI_MONTHLY",
        statutoryHalf: "FIRST_HALF",
        monthlyBasicCentavos: 2_600_000,
        deMinimisMonthlyCentavos: 100_000,
        taxableAllowanceMonthlyCentavos: 200_000,
        workDaysPerYear: 261,
        isMwe: true,
        sssExempt: false,
        philhealthExempt: false,
        pagibigExempt: false,
        isAttendanceTracked: true,
        paidLeaveDaysX100: 100,
        unpaidLwopDaysX100: 100, // 1.00 day LWOP
        lateMins: 30,
        nsdMins: 120,
      });

      expect(mwe.withholdingTaxCentavos).toBe(0);
      expect(mwe.dailyRateCentavos).toBe(119_540);
      expect(mwe.lwopDeductionCentavos).toBe(119_540);
      expect(mwe.lateDeductionCentavos).toBe(mulDivHalfUp(119_540, 30, 480));
      expect(mwe.nsdPayCentavos).toBe(mulDivHalfUp(119_540, 120, 4800));
      expect(mwe.thirteenthMonthAccrualCentavos).toBeGreaterThan(0);
    });

    it("applies zero tardiness deduction for attendance-exempt staff and zeroes PH statutory for GLOBAL", () => {
      const exempt = computePayrollItem({
        jurisdiction: "GLOBAL",
        payFrequency: "MONTHLY",
        statutoryHalf: "FULL_MONTH",
        monthlyBasicCentavos: 5_000_000,
        deMinimisMonthlyCentavos: 0,
        taxableAllowanceMonthlyCentavos: 0,
        workDaysPerYear: 261,
        isMwe: false,
        sssExempt: false,
        philhealthExempt: false,
        pagibigExempt: false,
        isAttendanceTracked: false,
        paidLeaveDaysX100: 0,
        unpaidLwopDaysX100: 0,
        lateMins: 180,
        nsdMins: 0,
      });

      expect(exempt.lateMins).toBe(0);
      expect(exempt.lateDeductionCentavos).toBe(0);
      expect(exempt.sssEeCentavos).toBe(0);
      expect(exempt.philhealthEeCentavos).toBe(0);
      expect(exempt.pagibigEeCentavos).toBe(0);
      expect(exempt.withholdingTaxCentavos).toBe(0);
      expect(exempt.netPayCentavos).toBe(5_000_000);
    });

    it("routes SIL_CASH_CONVERSION to non-taxable and enforces PHP 90k cap overflow on 13th-month payout", () => {
      const result = computePayrollItem({
        jurisdiction: "PH",
        payFrequency: "MONTHLY",
        statutoryHalf: "FULL_MONTH",
        monthlyBasicCentavos: 3_000_000,
        deMinimisMonthlyCentavos: 0,
        taxableAllowanceMonthlyCentavos: 0,
        workDaysPerYear: 261,
        isMwe: false,
        sssExempt: false,
        philhealthExempt: false,
        pagibigExempt: false,
        isAttendanceTracked: true,
        paidLeaveDaysX100: 0,
        unpaidLwopDaysX100: 0,
        lateMins: 0,
        nsdMins: 0,
        priorYtdExemptBenefitsCentavos: 8_000_000, // PHP 80,000 already used
        adjustments: [
          { kind: "SIL_CASH_CONVERSION", amountCentavos: 250_000 }, // PHP 2,500 non-taxable
          { kind: "THIRTEENTH_MONTH_PAYOUT", amountCentavos: 2_500_000 }, // PHP 25,000 -> 10k exempt, 15k taxable
        ],
      });

      expect(result.exemptBenefitsUsedCentavos).toBe(1_000_000);
      expect(result.taxableThirteenthOverflowCentavos).toBe(1_500_000);
      expect(result.adjustmentsNontaxableCentavos).toBe(1_250_000); // 2,500 SIL + 10,000 13th
      expect(result.adjustmentsTaxableCentavos).toBe(1_500_000); // 15,000 overflow
    });

    it("clamps net pay at 0 and flags deduction cap warning when loans exceed gross", () => {
      const res = computePayrollItem({
        jurisdiction: "PH",
        payFrequency: "SEMI_MONTHLY",
        statutoryHalf: "FIRST_HALF",
        monthlyBasicCentavos: 2_000_000,
        deMinimisMonthlyCentavos: 0,
        taxableAllowanceMonthlyCentavos: 0,
        workDaysPerYear: 261,
        isMwe: false,
        sssExempt: false,
        philhealthExempt: false,
        pagibigExempt: false,
        isAttendanceTracked: true,
        paidLeaveDaysX100: 0,
        unpaidLwopDaysX100: 0,
        lateMins: 0,
        nsdMins: 0,
        adjustments: [
          { kind: "LOAN_DEDUCTION", amountCentavos: 2_000_000 },
        ],
      });

      expect(res.hasDeductionCapWarning).toBe(true);
      expect(res.netPayCentavos).toBe(0);
    });
  });

  describe("Formula-Safe CSV Exports & Deterministic %PDF-1.4 Payslip Generator", () => {
    it("neutralizes spreadsheet formula-injection prefixes across all 6 CSV builders", () => {
      const sample: PayrollExportRow = {
        employeeCode: "=EVIL",
        legalFullName: "+SUM(A1:A2)",
        orgUnitName: "@Ops",
        currency: "PHP",
        periodCode: "2026-04-A",
        payDate: "2026-04-20",
        sssNumber: "-SSS-00",
        philHealthNumber: "PHIC-00",
        pagIbigNumber: "HDMF-00",
        tinNumber: "TIN-00",
        bankName: "BDO Demo",
        bankAccountNumber: "0000-4821",
        monthlyBasicCentavos: 2_600_000,
        periodBasicCentavos: 1_300_000,
        lwopDeductionCentavos: 0,
        lateDeductionCentavos: 0,
        nsdPayCentavos: 0,
        deMinimisCentavos: 50_000,
        taxableAllowanceCentavos: 75_000,
        adjustmentsTaxableCentavos: 0,
        adjustmentsNontaxableCentavos: 0,
        adjustmentsDeductionCentavos: 0,
        grossPayCentavos: 1_425_000,
        sssEeCentavos: 50_000,
        sssErCentavos: 100_000,
        sssWispEeCentavos: 15_000,
        sssWispErCentavos: 30_000,
        sssEcErCentavos: 1_500,
        philhealthEeCentavos: 32_500,
        philhealthErCentavos: 32_500,
        pagibigEeCentavos: 10_000,
        pagibigErCentavos: 10_000,
        taxableIncomeCentavos: 1_267_500,
        withholdingTaxCentavos: 33_870,
        thirteenthMonthAccrualCentavos: 108_333,
        totalDeductionsCentavos: 141_370,
        netPayCentavos: 1_283_630,
      };

      const csvs = [
        buildPayrollRegisterCsv([sample]),
        buildBankAdviceCsv([sample]),
        buildSssR3Csv([sample]),
        buildPhilHealthRf1Csv([sample]),
        buildPagIbigMcrfCsv([sample]),
        buildBir1601CCsv([sample]),
      ];

      for (const csv of csvs) {
        expect(csv).toContain("\r\n");
        expect(csv).toContain("'=EVIL");
        expect(csv).toContain("'+SUM(A1:A2)");
      }
      expect(csvs[0]).not.toContain("0000-4821");
      expect(csvs[1]).toContain("0000-4821");
    });

    it("generates a deterministic, valid %PDF-1.4 payslip buffer with SHA-256 hash", () => {
      const input = {
        orgName: "CebuWave Operations Inc.",
        periodCode: "2026-03-B",
        periodLabel: "March 2026 — 2nd Half",
        cutoffStartDate: "2026-03-16",
        cutoffEndDate: "2026-03-31",
        payDate: "2026-04-05",
        payFrequency: "SEMI_MONTHLY" as const,
        statutoryHalf: "SECOND_HALF" as const,
        employeeCode: "CW-007",
        employeeName: "Bea Navarro",
        orgUnitName: "Operations Division",
        currency: "PHP",
        periodBasicCentavos: 1_300_000,
        paidLeaveDaysX100: 0,
        unpaidLwopDaysX100: 0,
        lwopDeductionCentavos: 0,
        lateMins: 0,
        lateDeductionCentavos: 0,
        nsdMins: 0,
        nsdPayCentavos: 0,
        deMinimisCentavos: 50_000,
        taxableAllowanceCentavos: 75_000,
        adjustmentsTaxableCentavos: 0,
        adjustmentsNontaxableCentavos: 0,
        adjustmentsDeductionCentavos: 0,
        grossPayCentavos: 1_425_000,
        sssEeCentavos: 50_000,
        sssWispEeCentavos: 15_000,
        philhealthEeCentavos: 32_500,
        pagibigEeCentavos: 10_000,
        withholdingTaxCentavos: 33_870,
        totalDeductionsCentavos: 141_370,
        netPayCentavos: 1_283_630,
        thirteenthMonthAccrualCentavos: 108_333,
        ytdThirteenthMonthAccrualCentavos: 650_000,
        documentRefId: "doc-test-001",
        verificationDigestHint: "2026-03-B:CW-007:TAX_BIR_5Y",
      };

      const first = buildFrozenPayslipPdf(input);
      const second = buildFrozenPayslipPdf(input);

      expect(first.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(first.buffer.toString("latin1")).toContain("%%EOF");
      expect(first.buffer.toString("latin1")).toContain("Bea Navarro");
      expect(first.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
      expect(first.sha256Hex).toBe(second.sha256Hex);
    });
  });
});
