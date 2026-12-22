import { describe, expect, it } from "vitest";
import { computeSha256Hex } from "@/lib/providers/storage";
import {
  buildAssetRegisterCsv,
  buildOffboardingClearanceCsv,
  computeCoeSlaDeadline,
  computeDoleFinalPayDeadline,
  evaluateClearanceGate,
  formatPhpCentavos,
  validateOffboardingTransition,
} from "@/lib/workspace/offboarding-engine";
import { buildCoePdf } from "@/modules/offboarding/coe-pdf";

describe("Offboarding Engine — DOLE LA 06-20, Clearance Gate, Transitions, CSV & COE PDF", () => {
  it("computes DOLE 30-day final-pay deadline across month and year boundaries", () => {
    expect(computeDoleFinalPayDeadline("2026-12-01")).toBe("2026-12-31");
    expect(computeDoleFinalPayDeadline("2026-12-15")).toBe("2027-01-14");
    expect(computeDoleFinalPayDeadline("2028-02-01")).toBe("2028-03-02");
  });

  it("computes DOLE 3-working-day COE SLA skipping weekends", () => {
    // 2026-12-21 is Monday -> Thursday 2026-12-24
    expect(computeCoeSlaDeadline("2026-12-21")).toBe("2026-12-24");
    // 2026-12-25 is Friday -> skips Sat 26, Sun 27 -> Wednesday 2026-12-30
    expect(computeCoeSlaDeadline("2026-12-25")).toBe("2026-12-30");
    // 2026-12-26 is Saturday -> Mon 28, Tue 29, Wed 30
    expect(computeCoeSlaDeadline("2026-12-26")).toBe("2026-12-30");
  });

  it("enforces 4-department clearance gate, open asset blocking, and exact integer centavo deductions", () => {
    const allCleared = [
      { clrDepartment: "IT_ASSETS" as const, clrStatus: "CLEARED" as const },
      { clrDepartment: "FINANCE" as const, clrStatus: "WAIVED" as const },
      {
        clrDepartment: "MANAGER_HANDOVER" as const,
        clrStatus: "CLEARED" as const,
      },
      { clrDepartment: "HR_DOCUMENTS" as const, clrStatus: "CLEARED" as const },
    ];

    // Blocked by unreturned asset even if all departments cleared
    const openAssetGate = evaluateClearanceGate(allCleared, [
      { astStatus: "RETURN_PENDING", astReplacementValueCentavos: 6_200_000 },
      { astStatus: "LOST_OR_DAMAGED", astReplacementValueCentavos: 450_000 },
    ]);
    expect(openAssetGate.readyForFinalPay).toBe(false);
    expect(openAssetGate.blockingCode).toBe(
      "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE"
    );
    expect(openAssetGate.openAssetCount).toBe(1);
    expect(openAssetGate.lostAssetCount).toBe(1);
    expect(openAssetGate.unreturnedAssetDeductionCentavos).toBe(450_000);

    // Blocked by incomplete department when zero open assets remain
    const missingDeptGate = evaluateClearanceGate(
      [
        { clrDepartment: "IT_ASSETS", clrStatus: "CLEARED" },
        { clrDepartment: "FINANCE", clrStatus: "PENDING" },
        { clrDepartment: "MANAGER_HANDOVER", clrStatus: "CLEARED" },
        { clrDepartment: "HR_DOCUMENTS", clrStatus: "BLOCKED" },
      ],
      [{ astStatus: "RETURNED", astReplacementValueCentavos: 1_000_000 }]
    );
    expect(missingDeptGate.readyForFinalPay).toBe(false);
    expect(missingDeptGate.blockingCode).toBe("409_CLEARANCE_INCOMPLETE");
    expect(missingDeptGate.blockingDepartments).toEqual([
      "FINANCE",
      "HR_DOCUMENTS",
    ]);

    // Ready for final pay with exact integer sum across multiple lost/damaged items
    const readyGate = evaluateClearanceGate(allCleared, [
      { astStatus: "LOST_OR_DAMAGED", astReplacementValueCentavos: 1_234_567 },
      { astStatus: "LOST_OR_DAMAGED", astReplacementValueCentavos: 765_433 },
      { astStatus: "RETURNED", astReplacementValueCentavos: 5_000_000 },
    ]);
    expect(readyGate.readyForFinalPay).toBe(true);
    expect(readyGate.blockingCode).toBeNull();
    expect(readyGate.blockingDepartments).toEqual([]);
    expect(readyGate.unreturnedAssetDeductionCentavos).toBe(2_000_000);
    expect(formatPhpCentavos(readyGate.unreturnedAssetDeductionCentavos)).toBe(
      "PHP 20,000.00"
    );
  });

  it("enforces state-machine transitions and kill-switch locks", () => {
    expect(validateOffboardingTransition("INITIATED", "IN_CLEARANCE", false).ok).toBe(true);
    expect(validateOffboardingTransition("IN_CLEARANCE", "CANCELLED", false).ok).toBe(true);

    const cancelAfterKs = validateOffboardingTransition(
      "IN_CLEARANCE",
      "CANCELLED",
      true
    );
    expect(cancelAfterKs.ok).toBe(false);
    if (!cancelAfterKs.ok) {
      expect(cancelAfterKs.code).toBe("409_CANNOT_CANCEL_AFTER_KILL_SWITCH");
    }

    const completeWithoutKs = validateOffboardingTransition(
      "CLEARED_FOR_FINAL_PAY",
      "COMPLETED",
      false
    );
    expect(completeWithoutKs.ok).toBe(false);
    if (!completeWithoutKs.ok) {
      expect(completeWithoutKs.code).toBe(
        "409_KILL_SWITCH_REQUIRED_BEFORE_COMPLETE"
      );
    }

    expect(
      validateOffboardingTransition("CLEARED_FOR_FINAL_PAY", "COMPLETED", true).ok
    ).toBe(true);

    const afterCompleted = validateOffboardingTransition(
      "COMPLETED",
      "IN_CLEARANCE",
      true
    );
    expect(afterCompleted.ok).toBe(false);
  });

  it("sanitizes spreadsheet formulas in clearance and asset register CSV exports", () => {
    const clearanceCsv = buildOffboardingClearanceCsv([
      {
        caseId: "case-1",
        empCode: "CW-006",
        empLegalFullName: '=CMD|" /C calc"!A0',
        orgUnitName: "+Operations",
        reason: "VOLUNTARY_RESIGNATION",
        noticeDate: "2026-12-01",
        lastWorkingDate: "2026-12-31",
        finalPayDueDate: "2027-01-30",
        status: "IN_CLEARANCE",
        killSwitchExecuted: false,
        itAssetsStatus: "PENDING",
        financeStatus: "PENDING",
        managerHandoverStatus: "PENDING",
        hrDocumentsStatus: "CLEARED",
        openAssetCount: 1,
        unreturnedAssetDeductionCentavos: 125_050,
        finalPayPayrollPeriodCode: "@2027-01-A",
        coeIssued: false,
      },
    ]);
    expect(clearanceCsv).toContain("'=CMD|");
    expect(clearanceCsv).toContain("'+Operations");
    expect(clearanceCsv).toContain("'@2027-01-A");
    expect(clearanceCsv).toContain("1250.50");

    const assetCsv = buildAssetRegisterCsv([
      {
        assetTag: "AST-1",
        category: "LAPTOP",
        modelName: "-ThinkPad",
        serialNumber: "=1234",
        status: "ASSIGNED",
        orgUnitName: "Operations",
        assignedEmpCode: "CW-007",
        assignedEmpName: "Bea Navarro",
        assignedAtUtc: "2026-07-10T01:00:00.000Z",
        returnedAtUtc: null,
        returnCondition: null,
        replacementValueCentavos: 6_800_000,
      },
    ]);
    expect(assetCsv).toContain("'-ThinkPad");
    expect(assetCsv).toContain("'=1234");
    expect(assetCsv).toContain("68000.00");
  });

  it("generates neutral DOLE COE %PDF-1.4 with optional compensation and verified SHA-256", () => {
    const baseInput = {
      orgName: "CebuWave Operations Inc.",
      coeReferenceNo: "COE-2026-CW-099-ABCDEF",
      docId: "doc-coe-1",
      caseId: "case-coe-1",
      employeeCode: "CW-099",
      employeeName: "Sample Employee",
      jobTitle: "Operations Associate",
      orgUnitName: "Operations Division",
      startDate: "2024-01-15",
      lastWorkingDate: "2026-12-31",
      signatoryName: "Elena Reyes",
      signatoryRole: "Organization Owner",
      issuedAtUtc: "2026-12-31T08:00:00.000Z",
      verificationDigestHint: "COE-2026-CW-099-ABCDEF:CIVIL_CONTRACT_4Y",
    };

    const withoutComp = buildCoePdf({
      ...baseInput,
      includeCompensation: false,
      monthlyBasicCentavos: 4_500_000,
    });
    const textWithoutComp = withoutComp.buffer.toString("latin1");
    expect(textWithoutComp.startsWith("%PDF-1.4\n")).toBe(true);
    expect(textWithoutComp.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(textWithoutComp).not.toContain("PHP 45,000.00");
    expect(textWithoutComp).not.toContain("INVOLUNTARY_TERMINATION");
    expect(computeSha256Hex(withoutComp.buffer)).toBe(withoutComp.sha256Hex);

    const withComp = buildCoePdf({
      ...baseInput,
      includeCompensation: true,
      monthlyBasicCentavos: 4_500_000,
      currency: "PHP",
    });
    const textWithComp = withComp.buffer.toString("latin1");
    expect(textWithComp).toContain("PHP 45,000.00");
    expect(withComp.sha256Hex).not.toBe(withoutComp.sha256Hex);
    expect(computeSha256Hex(withComp.buffer)).toBe(withComp.sha256Hex);
  });
});
