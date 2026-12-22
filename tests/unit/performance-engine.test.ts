import { describe, expect, it } from "vitest";
import {
  buildCalibrationSummaryCsv,
  CALIBRATION_CSV_HEADERS,
  computeWeightedScoreX100,
  formatScoreX100,
  resolveRatingBand,
  summarizeCalibrationDistribution,
  validateCycleTransition,
  validateGoalWeights,
} from "@/lib/workspace/performance-engine";
import { buildPerformanceReviewPdf } from "@/modules/performance/review-pdf";

describe("Performance & OKR Deterministic Engine", () => {
  it("formats exact integer x100 scores without float artifacts", () => {
    expect(formatScoreX100(425)).toBe("4.25");
    expect(formatScoreX100(500)).toBe("5.00");
    expect(formatScoreX100(105)).toBe("1.05");
    expect(formatScoreX100(null)).toBe("");
    expect(formatScoreX100(undefined)).toBe("");
  });

  it("validates active goal weights summing strictly to 100% and ignores CANCELLED goals", () => {
    const valid = validateGoalWeights(
      [
        { weightPct: 60, status: "ACTIVE" },
        { weightPct: 40, status: "ACTIVE" },
        { weightPct: 30, status: "CANCELLED" },
      ],
      true
    );
    expect(valid.ok).toBe(true);
    expect(valid.totalWeightPct).toBe(100);
    expect(valid.activeCount).toBe(2);

    const invalidSum = validateGoalWeights(
      [
        { weightPct: 50, status: "ACTIVE" },
        { weightPct: 35, status: "ACTIVE" },
      ],
      true
    );
    expect(invalidSum.ok).toBe(false);
    if (!invalidSum.ok) {
      expect(invalidSum.code).toBe("422_GOAL_WEIGHTS_MUST_EQUAL_100");
      expect(invalidSum.totalWeightPct).toBe(85);
    }

    const empty = validateGoalWeights([{ weightPct: 100, status: "CANCELLED" }], false);
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.code).toBe("422_NO_ACTIVE_GOALS");
    }
  });

  it("computes exact half-up integer x100 weighted score and rejects out-of-scale scores", () => {
    // (433 * 33 + 450 * 33 + 412 * 34) / 100 = (14289 + 14850 + 14008) / 100 = 43147 / 100 -> 431
    const res = computeWeightedScoreX100(
      [
        { weightPct: 33, scoreX100: 433, status: "ACTIVE" },
        { weightPct: 33, scoreX100: 450, status: "ACTIVE" },
        { weightPct: 34, scoreX100: 412, status: "ACTIVE" },
      ],
      5
    );
    expect(res).toEqual({
      ok: true,
      weightedScoreX100: 431,
      totalWeightPct: 100,
    });

    // Exact .5 half-up rounding test: (401 * 50 + 400 * 50) / 100 = 40050 / 100 -> 401
    const halfUp = computeWeightedScoreX100(
      [
        { weightPct: 50, scoreX100: 401, status: "ACTIVE" },
        { weightPct: 50, scoreX100: 400, status: "ACTIVE" },
      ],
      5
    );
    expect(halfUp).toEqual({
      ok: true,
      weightedScoreX100: 401,
      totalWeightPct: 100,
    });

    // Scale 3 ceiling rejects 350
    const overScale3 = computeWeightedScoreX100(
      [{ weightPct: 100, scoreX100: 350, status: "ACTIVE" }],
      3
    );
    expect(overScale3.ok).toBe(false);
    if (!overScale3.ok) {
      expect(overScale3.code).toBe("422_SCORE_OUT_OF_SCALE_BOUNDS");
    }

    // Scale 4 ceiling rejects 425
    const overScale4 = computeWeightedScoreX100(
      [{ weightPct: 100, scoreX100: 425, status: "ACTIVE" }],
      4
    );
    expect(overScale4.ok).toBe(false);
  });

  it("maps rating bands cleanly across 3-, 4-, and 5-point scales", () => {
    expect(resolveRatingBand(450, 5)).toBe("EXCEEDS_EXPECTATIONS");
    expect(resolveRatingBand(449, 5)).toBe("MEETS_EXPECTATIONS");
    expect(resolveRatingBand(350, 5)).toBe("MEETS_EXPECTATIONS");
    expect(resolveRatingBand(349, 5)).toBe("PARTIALLY_MEETS");
    expect(resolveRatingBand(250, 5)).toBe("PARTIALLY_MEETS");
    expect(resolveRatingBand(249, 5)).toBe("NEEDS_IMPROVEMENT");

    expect(resolveRatingBand(360, 4)).toBe("EXCEEDS_EXPECTATIONS");
    expect(resolveRatingBand(280, 4)).toBe("MEETS_EXPECTATIONS");
    expect(resolveRatingBand(200, 4)).toBe("PARTIALLY_MEETS");
    expect(resolveRatingBand(199, 4)).toBe("NEEDS_IMPROVEMENT");

    expect(resolveRatingBand(275, 3)).toBe("EXCEEDS_EXPECTATIONS");
    expect(resolveRatingBand(200, 3)).toBe("MEETS_EXPECTATIONS");
    expect(resolveRatingBand(150, 3)).toBe("PARTIALLY_MEETS");
    expect(resolveRatingBand(149, 3)).toBe("NEEDS_IMPROVEMENT");
  });

  it("enforces strict linear cycle transitions and blocks reopening CLOSED cycles", () => {
    expect(validateCycleTransition("DRAFT", "GOAL_SETTING").ok).toBe(true);
    expect(validateCycleTransition("GOAL_SETTING", "SELF_REVIEW").ok).toBe(true);
    expect(validateCycleTransition("SELF_REVIEW", "MANAGER_REVIEW").ok).toBe(true);
    expect(validateCycleTransition("MANAGER_REVIEW", "CALIBRATION").ok).toBe(true);
    expect(validateCycleTransition("CALIBRATION", "CLOSED").ok).toBe(true);

    expect(validateCycleTransition("DRAFT", "SELF_REVIEW").ok).toBe(false);
    expect(validateCycleTransition("CALIBRATION", "MANAGER_REVIEW").ok).toBe(false);
    expect(validateCycleTransition("CLOSED", "CALIBRATION").ok).toBe(false);
    expect(validateCycleTransition("CLOSED", "DRAFT").ok).toBe(false);
  });

  it("summarizes calibration stage & rating band distribution accurately", () => {
    const summary = summarizeCalibrationDistribution([
      {
        status: "ACKNOWLEDGED",
        calibratedScoreX100: 460,
        calibratedRatingBand: "EXCEEDS_EXPECTATIONS",
      },
      {
        status: "CALIBRATED",
        calibratedScoreX100: 400,
        calibratedRatingBand: "MEETS_EXPECTATIONS",
      },
      {
        status: "MANAGER_SUBMITTED",
        calibratedScoreX100: null,
        calibratedRatingBand: null,
      },
      {
        status: "NOT_STARTED",
        calibratedScoreX100: null,
        calibratedRatingBand: null,
      },
    ]);

    expect(summary.totalEnrolled).toBe(4);
    expect(summary.calibratedCount).toBe(2);
    expect(summary.averageCalibratedScoreX100).toBe(430);
    expect(summary.stages.ACKNOWLEDGED).toEqual({ count: 1, pct: 25 });
    expect(summary.stages.CALIBRATED).toEqual({ count: 1, pct: 25 });
    expect(summary.ratingBands.EXCEEDS_EXPECTATIONS).toEqual({
      count: 1,
      pct: 50,
    });
    expect(summary.ratingBands.MEETS_EXPECTATIONS).toEqual({
      count: 1,
      pct: 50,
    });
  });

  it("neutralizes spreadsheet formula injection in RFC 4180 Calibration Summary CSV", () => {
    const csv = buildCalibrationSummaryCsv([
      {
        employeeCode: "=CMD|' /C calc'!A0",
        legalFullName: "+HYPERLINK(\"https://evil.example\")",
        orgUnitName: "-Ops, North",
        managerName: "@SUM(A1:A5)",
        reviewStatus: "ACKNOWLEDGED",
        selfWeightedScoreX100: 440,
        managerWeightedScoreX100: 450,
        calibratedScoreX100: 455,
        calibratedRatingBand: "EXCEEDS_EXPECTATIONS",
        acknowledgedAtUtc: "2026-06-21T08:00:00.000Z",
        archivedPdfSha256: "abcdef1234567890",
      },
    ]);

    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(CALIBRATION_CSV_HEADERS.join(","));
    expect(lines[1]).toContain("'=CMD|' /C calc'!A0");
    expect(lines[1]).toContain("'+HYPERLINK");
    expect(lines[1]).toContain("\"'-Ops, North\"");
    expect(lines[1]).toContain("'@SUM(A1:A5)");
    expect(lines[1]).toContain("4.55");
    expect(csv.toLowerCase()).not.toContain("peme");
  });

  it("builds a valid %PDF-1.4 archive with RA 8792 certificate and deterministic SHA-256", () => {
    const { buffer, sha256Hex } = buildPerformanceReviewPdf({
      orgName: "CebuWave Operations Inc.",
      cycleCode: "2026-H1",
      cycleTitle: "2026 Mid-Year OKR Review",
      cycleKind: "SEMI_ANNUAL",
      periodStartDate: "2026-01-01",
      periodEndDate: "2026-06-30",
      ratingScaleMax: 5,
      reviewId: "rev-001",
      docId: "doc-001",
      employeeCode: "CW-007",
      employeeName: "Bea Navarro",
      orgUnitName: "Operations Division",
      managerName: "Rafael Mendoza",
      goals: [
        {
          kind: "OKR",
          title: "Reduce Escalation Latency",
          weightPct: 100,
          progressPct: 95,
          selfScoreX100: 450,
          managerScoreX100: 460,
          keyResults: [
            { id: "kr1", metric: "Median latency", target: "< 12 min", progressPct: 95 },
          ],
        },
      ],
      selfSummary: "Reduced queue latency across night shifts.",
      selfWeightedScoreX100: 450,
      managerSummary: "Exceeded latency targets reliably.",
      managerStrengths: "Calm shift handoffs.",
      managerGrowthAreas: "Cross-train junior peers.",
      managerWeightedScoreX100: 460,
      managerRatingBand: "EXCEEDS_EXPECTATIONS",
      calibratedScoreX100: 455,
      calibratedRatingBand: "EXCEEDS_EXPECTATIONS",
      calibrationNotes: "Aligned with cohort benchmark.",
      calibratedAtUtc: "2026-06-20T10:00:00.000Z",
      signerEmail: "bea.navarro@cebuwave.example",
      typedLegalName: "Bea Navarro",
      employeeComment: "Acknowledged.",
      acknowledgedAtUtc: "2026-06-21T08:00:00.000Z",
      ackIpAddress: "198.51.100.40",
      ackUserAgent: "Vitest PDF Harness",
      verificationDigestHint: "2026-H1:CW-007:CIVIL_CONTRACT_4Y",
    });

    const ascii = buffer.toString("latin1");
    expect(ascii.startsWith("%PDF-1.4\n")).toBe(true);
    expect(ascii.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(ascii).toContain("CERTIFICATE OF ELECTRONIC ACKNOWLEDGMENT - REPUBLIC ACT NO. 8792");
    expect(ascii).toContain("CIVIL_CONTRACT_4Y");
    expect(ascii).toContain("4.55 / 5.00");
    expect(sha256Hex).toMatch(/^[0-9a-f]{64}$/);
  });
});
