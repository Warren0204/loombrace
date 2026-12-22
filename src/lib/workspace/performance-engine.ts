/**
 * Pure deterministic Annual Performance & OKR Cycle Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Zero React, DOM, DB, Node I/O, or network dependencies so server handlers,
 *   UI previews, and Vitest unit tests share identical exact integer math.
 * - Exact integer scaled scores (x100, e.g. 425 = 4.25) using BigInt-backed
 *   `mulDivHalfUp()` from `payroll-engine.ts` — zero IEEE-754 float drift.
 * - Reuses `sanitizeCsvCell()` from `operations-engine.ts` for formula-safe
 *   RFC 4180 Calibration Summary CSV export (zero PEME/health SPI).
 */

import { sanitizeCsvCell } from "@/lib/workspace/operations-engine";
import { mulDivHalfUp } from "@/lib/workspace/payroll-engine";

export type PerfCycleKind = "ANNUAL" | "SEMI_ANNUAL" | "QUARTERLY" | "CUSTOM";

export type PerfCycleStatus =
  | "DRAFT"
  | "GOAL_SETTING"
  | "SELF_REVIEW"
  | "MANAGER_REVIEW"
  | "CALIBRATION"
  | "CLOSED";

export type PerfGoalKind = "OKR" | "KPI" | "COMPETENCY";

export type PerfGoalStatus =
  | "DRAFT"
  | "ACTIVE"
  | "LOCKED"
  | "COMPLETED"
  | "CANCELLED";

export type PerfReviewStatus =
  | "NOT_STARTED"
  | "SELF_SUBMITTED"
  | "MANAGER_SUBMITTED"
  | "CALIBRATED"
  | "ACKNOWLEDGED";

export type PerfRatingBand =
  | "EXCEEDS_EXPECTATIONS"
  | "MEETS_EXPECTATIONS"
  | "PARTIALLY_MEETS"
  | "NEEDS_IMPROVEMENT";

export interface PerformanceKeyResultDto {
  readonly id: string;
  readonly metric: string;
  readonly target: string;
  readonly progressPct: number;
}

export const PERF_CYCLE_STAGE_ORDER: readonly PerfCycleStatus[] = [
  "DRAFT",
  "GOAL_SETTING",
  "SELF_REVIEW",
  "MANAGER_REVIEW",
  "CALIBRATION",
  "CLOSED",
] as const;

export const PERF_RATING_BAND_ORDER: readonly PerfRatingBand[] = [
  "EXCEEDS_EXPECTATIONS",
  "MEETS_EXPECTATIONS",
  "PARTIALLY_MEETS",
  "NEEDS_IMPROVEMENT",
] as const;

export const PERF_RATING_BAND_LABELS: Record<PerfRatingBand, string> = {
  EXCEEDS_EXPECTATIONS: "Exceeds Expectations",
  MEETS_EXPECTATIONS: "Meets Expectations",
  PARTIALLY_MEETS: "Partially Meets",
  NEEDS_IMPROVEMENT: "Needs Improvement",
};

export const PERF_CYCLE_STATUS_LABELS: Record<PerfCycleStatus, string> = {
  DRAFT: "Draft",
  GOAL_SETTING: "Goal Setting",
  SELF_REVIEW: "Self-Review",
  MANAGER_REVIEW: "Manager Review",
  CALIBRATION: "Calibration",
  CLOSED: "Closed",
};

export const PERF_REVIEW_STATUS_LABELS: Record<PerfReviewStatus, string> = {
  NOT_STARTED: "Not Started",
  SELF_SUBMITTED: "Self-Submitted",
  MANAGER_SUBMITTED: "Manager-Submitted",
  CALIBRATED: "Calibrated (Locked)",
  ACKNOWLEDGED: "Acknowledged",
};

/**
 * Formats an exact integer x100 score (e.g., `425` -> `"4.25"`).
 * Returns `""` for null/undefined values.
 */
export function formatScoreX100(scoreX100: number | null | undefined): string {
  if (scoreX100 === null || scoreX100 === undefined || !Number.isFinite(scoreX100)) {
    return "";
  }
  const safe = Math.trunc(scoreX100);
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${safe < 0 ? "-" : ""}${whole}.${frac}`;
}

/**
 * Returns the next valid linear stage for a performance cycle, or `null` once `CLOSED`.
 */
export function getNextCycleStatus(
  currentStatus: PerfCycleStatus
): PerfCycleStatus | null {
  const idx = PERF_CYCLE_STAGE_ORDER.indexOf(currentStatus);
  if (idx < 0 || idx >= PERF_CYCLE_STAGE_ORDER.length - 1) {
    return null;
  }
  return PERF_CYCLE_STAGE_ORDER[idx + 1] ?? null;
}

export interface GoalWeightInput {
  readonly weightPct: number;
  readonly status?: PerfGoalStatus;
}

export type GoalWeightValidationResult =
  | {
      readonly ok: true;
      readonly activeCount: number;
      readonly totalWeightPct: number;
    }
  | {
      readonly ok: false;
      readonly code:
        | "422_NO_ACTIVE_GOALS"
        | "422_INVALID_GOAL_WEIGHT"
        | "422_GOAL_WEIGHTS_MUST_EQUAL_100";
      readonly activeCount: number;
      readonly totalWeightPct: number;
      readonly message: string;
    };

/**
 * Validates active (non-`CANCELLED`) goal weights. When `requireSum100` is true,
 * blocks submission unless active goal weights sum strictly to `100`.
 */
export function validateGoalWeights(
  goals: readonly GoalWeightInput[],
  requireSum100: boolean
): GoalWeightValidationResult {
  const activeGoals = goals.filter((goal) => goal.status !== "CANCELLED");
  let totalWeightPct = 0;

  for (const goal of activeGoals) {
    if (
      !Number.isInteger(goal.weightPct) ||
      goal.weightPct < 1 ||
      goal.weightPct > 100
    ) {
      return {
        ok: false,
        code: "422_INVALID_GOAL_WEIGHT",
        activeCount: activeGoals.length,
        totalWeightPct,
        message: "Every active goal weight must be an integer between 1% and 100%.",
      };
    }
    totalWeightPct += goal.weightPct;
  }

  if (activeGoals.length === 0) {
    return {
      ok: false,
      code: requireSum100
        ? "422_GOAL_WEIGHTS_MUST_EQUAL_100"
        : "422_NO_ACTIVE_GOALS",
      activeCount: 0,
      totalWeightPct: 0,
      message: requireSum100
        ? "Active goal weights must sum to 100% before submitting a review (currently 0%)."
        : "Add at least one active OKR, KPI, or competency before submitting a review.",
    };
  }

  if (requireSum100 && totalWeightPct !== 100) {
    return {
      ok: false,
      code: "422_GOAL_WEIGHTS_MUST_EQUAL_100",
      activeCount: activeGoals.length,
      totalWeightPct,
      message: `Active goal weights must sum to exactly 100% before submitting a review (currently ${totalWeightPct}%).`,
    };
  }

  return {
    ok: true,
    activeCount: activeGoals.length,
    totalWeightPct,
  };
}

export interface ScoredGoalInput {
  readonly weightPct: number;
  readonly scoreX100: number;
  readonly status?: PerfGoalStatus;
}

export type WeightedScoreResult =
  | {
      readonly ok: true;
      readonly weightedScoreX100: number;
      readonly totalWeightPct: number;
    }
  | {
      readonly ok: false;
      readonly code:
        | "422_INVALID_RATING_SCALE"
        | "422_NO_ACTIVE_GOALS"
        | "422_INVALID_GOAL_WEIGHT"
        | "422_SCORE_OUT_OF_SCALE_BOUNDS";
      readonly message: string;
    };

/**
 * Computes exact integer x100 weighted average using BigInt `mulDivHalfUp()`
 * after checking every active goal's score is inside `[100, scaleMax * 100]`.
 */
export function computeWeightedScoreX100(
  scoredGoals: readonly ScoredGoalInput[],
  scaleMax: number
): WeightedScoreResult {
  if (!Number.isInteger(scaleMax) || scaleMax < 3 || scaleMax > 5) {
    return {
      ok: false,
      code: "422_INVALID_RATING_SCALE",
      message: "Cycle rating scale maximum must be 3, 4, or 5.",
    };
  }

  const maxScoreX100 = scaleMax * 100;
  const activeGoals = scoredGoals.filter((goal) => goal.status !== "CANCELLED");
  if (activeGoals.length === 0) {
    return {
      ok: false,
      code: "422_NO_ACTIVE_GOALS",
      message: "At least one active scored goal is required to compute a weighted score.",
    };
  }

  let weightedNumerator = 0;
  let totalWeightPct = 0;

  for (const goal of activeGoals) {
    if (
      !Number.isInteger(goal.weightPct) ||
      goal.weightPct < 1 ||
      goal.weightPct > 100
    ) {
      return {
        ok: false,
        code: "422_INVALID_GOAL_WEIGHT",
        message: "Goal weight must be an integer between 1 and 100.",
      };
    }
    if (
      !Number.isInteger(goal.scoreX100) ||
      goal.scoreX100 < 100 ||
      goal.scoreX100 > maxScoreX100
    ) {
      return {
        ok: false,
        code: "422_SCORE_OUT_OF_SCALE_BOUNDS",
        message: `Goal score must be between 1.00 and ${scaleMax}.00 on this cycle's ${scaleMax}-point rating scale.`,
      };
    }
    weightedNumerator += goal.scoreX100 * goal.weightPct;
    totalWeightPct += goal.weightPct;
  }

  return {
    ok: true,
    weightedScoreX100: mulDivHalfUp(weightedNumerator, 1, totalWeightPct),
    totalWeightPct,
  };
}

/**
 * Maps an exact integer x100 score onto its rating band across 3-, 4-, and
 * 5-point scales with zero floating-point thresholds.
 */
export function resolveRatingBand(
  scoreX100: number,
  scaleMax: number
): PerfRatingBand {
  const safe = Math.trunc(scoreX100);
  if (scaleMax === 3) {
    if (safe >= 275) return "EXCEEDS_EXPECTATIONS";
    if (safe >= 200) return "MEETS_EXPECTATIONS";
    if (safe >= 150) return "PARTIALLY_MEETS";
    return "NEEDS_IMPROVEMENT";
  }
  if (scaleMax === 4) {
    if (safe >= 360) return "EXCEEDS_EXPECTATIONS";
    if (safe >= 280) return "MEETS_EXPECTATIONS";
    if (safe >= 200) return "PARTIALLY_MEETS";
    return "NEEDS_IMPROVEMENT";
  }
  // Default 5-point scale (100..500)
  if (safe >= 450) return "EXCEEDS_EXPECTATIONS";
  if (safe >= 350) return "MEETS_EXPECTATIONS";
  if (safe >= 250) return "PARTIALLY_MEETS";
  return "NEEDS_IMPROVEMENT";
}

export type CycleTransitionResult =
  | {
      readonly ok: true;
      readonly fromStatus: PerfCycleStatus;
      readonly toStatus: PerfCycleStatus;
    }
  | {
      readonly ok: false;
      readonly code: "409_INVALID_CYCLE_TRANSITION";
      readonly message: string;
    };

/**
 * Enforces strict linear progression:
 * `DRAFT -> GOAL_SETTING -> SELF_REVIEW -> MANAGER_REVIEW -> CALIBRATION -> CLOSED`.
 * Rejects skips, rollbacks, no-ops, and reopening a `CLOSED` cycle.
 */
export function validateCycleTransition(
  currentStatus: PerfCycleStatus,
  nextStatus: PerfCycleStatus
): CycleTransitionResult {
  if (currentStatus === "CLOSED") {
    return {
      ok: false,
      code: "409_INVALID_CYCLE_TRANSITION",
      message: "Closed performance cycles cannot be reopened or transitioned.",
    };
  }

  const expectedNext = getNextCycleStatus(currentStatus);
  if (!expectedNext || nextStatus !== expectedNext) {
    return {
      ok: false,
      code: "409_INVALID_CYCLE_TRANSITION",
      message: `Invalid cycle stage transition from ${currentStatus} to ${nextStatus}. Expected next stage: ${expectedNext ?? "NONE"}.`,
    };
  }

  return {
    ok: true,
    fromStatus: currentStatus,
    toStatus: nextStatus,
  };
}

export interface CalibrationDistributionReviewInput {
  readonly status: PerfReviewStatus;
  readonly calibratedScoreX100: number | null;
  readonly calibratedRatingBand: PerfRatingBand | null;
}

export interface DistributionBucket {
  readonly count: number;
  readonly pct: number;
}

export interface CalibrationDistributionSummary {
  readonly totalEnrolled: number;
  readonly stages: Record<PerfReviewStatus, DistributionBucket>;
  readonly ratingBands: Record<PerfRatingBand, DistributionBucket>;
  readonly calibratedCount: number;
  readonly averageCalibratedScoreX100: number | null;
}

/**
 * Computes stage completion and rating-band distribution metrics with exact
 * integer percentages (half-up via `mulDivHalfUp`) and exact integer average score x100.
 */
export function summarizeCalibrationDistribution(
  reviews: readonly CalibrationDistributionReviewInput[]
): CalibrationDistributionSummary {
  const totalEnrolled = reviews.length;

  const stageCounts: Record<PerfReviewStatus, number> = {
    NOT_STARTED: 0,
    SELF_SUBMITTED: 0,
    MANAGER_SUBMITTED: 0,
    CALIBRATED: 0,
    ACKNOWLEDGED: 0,
  };

  const bandCounts: Record<PerfRatingBand, number> = {
    EXCEEDS_EXPECTATIONS: 0,
    MEETS_EXPECTATIONS: 0,
    PARTIALLY_MEETS: 0,
    NEEDS_IMPROVEMENT: 0,
  };

  let calibratedCount = 0;
  let calibratedScoreSum = 0;
  let calibratedScoreCount = 0;

  for (const rev of reviews) {
    stageCounts[rev.status] += 1;
    if (rev.calibratedRatingBand) {
      bandCounts[rev.calibratedRatingBand] += 1;
      calibratedCount += 1;
    }
    if (rev.calibratedScoreX100 !== null && Number.isFinite(rev.calibratedScoreX100)) {
      calibratedScoreSum += Math.trunc(rev.calibratedScoreX100);
      calibratedScoreCount += 1;
    }
  }

  const pct = (count: number, denom: number): number =>
    denom > 0 ? mulDivHalfUp(count, 100, denom) : 0;

  return {
    totalEnrolled,
    stages: {
      NOT_STARTED: {
        count: stageCounts.NOT_STARTED,
        pct: pct(stageCounts.NOT_STARTED, totalEnrolled),
      },
      SELF_SUBMITTED: {
        count: stageCounts.SELF_SUBMITTED,
        pct: pct(stageCounts.SELF_SUBMITTED, totalEnrolled),
      },
      MANAGER_SUBMITTED: {
        count: stageCounts.MANAGER_SUBMITTED,
        pct: pct(stageCounts.MANAGER_SUBMITTED, totalEnrolled),
      },
      CALIBRATED: {
        count: stageCounts.CALIBRATED,
        pct: pct(stageCounts.CALIBRATED, totalEnrolled),
      },
      ACKNOWLEDGED: {
        count: stageCounts.ACKNOWLEDGED,
        pct: pct(stageCounts.ACKNOWLEDGED, totalEnrolled),
      },
    },
    ratingBands: {
      EXCEEDS_EXPECTATIONS: {
        count: bandCounts.EXCEEDS_EXPECTATIONS,
        pct: pct(bandCounts.EXCEEDS_EXPECTATIONS, calibratedCount),
      },
      MEETS_EXPECTATIONS: {
        count: bandCounts.MEETS_EXPECTATIONS,
        pct: pct(bandCounts.MEETS_EXPECTATIONS, calibratedCount),
      },
      PARTIALLY_MEETS: {
        count: bandCounts.PARTIALLY_MEETS,
        pct: pct(bandCounts.PARTIALLY_MEETS, calibratedCount),
      },
      NEEDS_IMPROVEMENT: {
        count: bandCounts.NEEDS_IMPROVEMENT,
        pct: pct(bandCounts.NEEDS_IMPROVEMENT, calibratedCount),
      },
    },
    calibratedCount,
    averageCalibratedScoreX100:
      calibratedScoreCount > 0
        ? mulDivHalfUp(calibratedScoreSum, 1, calibratedScoreCount)
        : null,
  };
}

export const CALIBRATION_CSV_HEADERS = [
  "employee_code",
  "legal_full_name",
  "org_unit",
  "manager_name",
  "review_status",
  "self_weighted_score",
  "manager_weighted_score",
  "calibrated_score",
  "calibrated_rating_band",
  "acknowledged_at_utc",
  "archived_pdf_sha256",
] as const;

export interface CalibrationCsvRow {
  readonly employeeCode: string;
  readonly legalFullName: string;
  readonly orgUnitName: string;
  readonly managerName: string;
  readonly reviewStatus: PerfReviewStatus;
  readonly selfWeightedScoreX100: number | null;
  readonly managerWeightedScoreX100: number | null;
  readonly calibratedScoreX100: number | null;
  readonly calibratedRatingBand: PerfRatingBand | null;
  readonly acknowledgedAtUtc: string | null;
  readonly archivedPdfSha256: string | null;
}

/**
 * Generates a formula-safe RFC 4180 Calibration Summary CSV (strictly zero
 * PEME/health SPI fields) reusing `sanitizeCsvCell()` from `operations-engine.ts`.
 */
export function buildCalibrationSummaryCsv(
  rows: readonly CalibrationCsvRow[]
): string {
  const headerLine = CALIBRATION_CSV_HEADERS.join(",");
  const dataLines = rows.map((row) =>
    [
      sanitizeCsvCell(row.employeeCode),
      sanitizeCsvCell(row.legalFullName),
      sanitizeCsvCell(row.orgUnitName),
      sanitizeCsvCell(row.managerName),
      sanitizeCsvCell(row.reviewStatus),
      sanitizeCsvCell(formatScoreX100(row.selfWeightedScoreX100)),
      sanitizeCsvCell(formatScoreX100(row.managerWeightedScoreX100)),
      sanitizeCsvCell(formatScoreX100(row.calibratedScoreX100)),
      sanitizeCsvCell(row.calibratedRatingBand ?? ""),
      sanitizeCsvCell(row.acknowledgedAtUtc ?? ""),
      sanitizeCsvCell(row.archivedPdfSha256 ?? ""),
    ].join(",")
  );
  return [headerLine, ...dataLines].join("\r\n");
}

export interface PerformanceReviewPdfGoalInput {
  readonly kind: PerfGoalKind;
  readonly title: string;
  readonly weightPct: number;
  readonly progressPct: number;
  readonly selfScoreX100: number | null;
  readonly managerScoreX100: number | null;
  readonly keyResults: readonly PerformanceKeyResultDto[];
}

export interface PerformanceReviewPdfInput {
  readonly orgName: string;
  readonly cycleCode: string;
  readonly cycleTitle: string;
  readonly cycleKind: PerfCycleKind;
  readonly periodStartDate: string;
  readonly periodEndDate: string;
  readonly ratingScaleMax: number;
  readonly reviewId: string;
  readonly docId: string;
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly orgUnitName: string;
  readonly managerName: string;
  readonly goals: readonly PerformanceReviewPdfGoalInput[];
  readonly selfSummary: string | null;
  readonly selfWeightedScoreX100: number | null;
  readonly managerSummary: string | null;
  readonly managerStrengths: string | null;
  readonly managerGrowthAreas: string | null;
  readonly managerWeightedScoreX100: number | null;
  readonly managerRatingBand: PerfRatingBand | null;
  readonly calibratedScoreX100: number;
  readonly calibratedRatingBand: PerfRatingBand;
  readonly calibrationNotes: string | null;
  readonly calibratedAtUtc: string;
  readonly signerEmail: string;
  readonly typedLegalName: string;
  readonly employeeComment: string | null;
  readonly acknowledgedAtUtc: string;
  readonly ackIpAddress: string;
  readonly ackUserAgent: string;
  readonly verificationDigestHint: string;
}

function wrapPdfLines(rawText: string, maxChars: number = 82): string[] {
  const lines: string[] = [];
  for (const paragraph of rawText.split(/\r?\n/)) {
    const trimmed = paragraph.trimEnd();
    if (trimmed.length === 0) {
      lines.push("");
      continue;
    }
    let cursor = trimmed;
    while (cursor.length > maxChars) {
      let splitAt = cursor.lastIndexOf(" ", maxChars);
      if (splitAt <= 0) splitAt = maxChars;
      lines.push(cursor.slice(0, splitAt));
      cursor = cursor.slice(splitAt).trimStart();
    }
    lines.push(cursor);
  }
  return lines;
}

/**
 * Formats deterministic ASCII-safe pages for the frozen `%PDF-1.4` performance
 * review record plus its dedicated final RA 8792 Electronic Acknowledgment
 * Certificate page.
 */
export function buildPerformanceReviewPdfPages(
  input: PerformanceReviewPdfInput
): string[][] {
  const bodyLines: string[] = [
    "LOOMBRACE PERFORMANCE REVIEW RECORD - ARCHIVAL COPY (CIVIL_CONTRACT_4Y)",
    "================================================================================",
    `Organization        : ${input.orgName}`,
    `Cycle               : ${input.cycleCode} - ${input.cycleTitle} (${input.cycleKind})`,
    `Period Window       : ${input.periodStartDate} to ${input.periodEndDate}`,
    `Rating Scale        : 1.00 to ${input.ratingScaleMax}.00`,
    `Employee            : ${input.employeeName} (${input.employeeCode})`,
    `Organization Unit   : ${input.orgUnitName}`,
    `Reviewing Manager   : ${input.managerName}`,
    `Review Record ID    : ${input.reviewId}`,
    `Vault Document ID   : ${input.docId}`,
    "--------------------------------------------------------------------------------",
    "WEIGHTED OKRS, KPIS & COMPETENCIES",
  ];

  if (input.goals.length === 0) {
    bodyLines.push("No active goals recorded for this cycle.");
  } else {
    input.goals.forEach((goal, index) => {
      const selfLabel = formatScoreX100(goal.selfScoreX100) || "N/A";
      const mgrLabel = formatScoreX100(goal.managerScoreX100) || "N/A";
      bodyLines.push("");
      bodyLines.push(
        ...wrapPdfLines(
          `${index + 1}. [${goal.kind}] ${goal.title} (Weight: ${goal.weightPct}%, Progress: ${goal.progressPct}%)`,
          82
        )
      );
      bodyLines.push(
        `   Self Score: ${selfLabel} / ${input.ratingScaleMax}.00 | Manager Score: ${mgrLabel} / ${input.ratingScaleMax}.00`
      );
      for (const kr of goal.keyResults) {
        bodyLines.push(
          ...wrapPdfLines(
            `   - KR: ${kr.metric} | Target: ${kr.target} (${kr.progressPct}%)`,
            80
          )
        );
      }
    });
  }

  bodyLines.push("");
  bodyLines.push(
    "--------------------------------------------------------------------------------"
  );
  bodyLines.push("EVALUATION SUMMARIES & CALIBRATED RATING");
  bodyLines.push(
    `Self Weighted Score       : ${formatScoreX100(input.selfWeightedScoreX100) || "N/A"} / ${input.ratingScaleMax}.00`
  );
  if (input.selfSummary) {
    bodyLines.push("Self Summary:");
    bodyLines.push(...wrapPdfLines(input.selfSummary, 80));
  }
  bodyLines.push("");
  bodyLines.push(
    `Manager Weighted Score    : ${formatScoreX100(input.managerWeightedScoreX100) || "N/A"} / ${input.ratingScaleMax}.00 (${input.managerRatingBand ?? "N/A"})`
  );
  if (input.managerSummary) {
    bodyLines.push("Manager Summary:");
    bodyLines.push(...wrapPdfLines(input.managerSummary, 80));
  }
  if (input.managerStrengths) {
    bodyLines.push("Strengths:");
    bodyLines.push(...wrapPdfLines(input.managerStrengths, 80));
  }
  if (input.managerGrowthAreas) {
    bodyLines.push("Growth Areas:");
    bodyLines.push(...wrapPdfLines(input.managerGrowthAreas, 80));
  }
  bodyLines.push("");
  bodyLines.push(
    "================================================================================"
  );
  bodyLines.push(
    `LOCKED CALIBRATED SCORE   : ${formatScoreX100(input.calibratedScoreX100)} / ${input.ratingScaleMax}.00`
  );
  bodyLines.push(
    `CALIBRATED RATING BAND    : ${PERF_RATING_BAND_LABELS[input.calibratedRatingBand]} (${input.calibratedRatingBand})`
  );
  bodyLines.push(`CALIBRATED AT (UTC)       : ${input.calibratedAtUtc}`);
  if (input.calibrationNotes) {
    bodyLines.push("Calibration Notes:");
    bodyLines.push(...wrapPdfLines(input.calibrationNotes, 80));
  }

  // Paginate body lines cleanly (~48 lines per page)
  const MAX_LINES_PER_PAGE = 48;
  const pages: string[][] = [];
  for (let i = 0; i < bodyLines.length; i += MAX_LINES_PER_PAGE) {
    pages.push(bodyLines.slice(i, i + MAX_LINES_PER_PAGE));
  }

  const certLines: string[] = [
    "CERTIFICATE OF ELECTRONIC ACKNOWLEDGMENT - REPUBLIC ACT NO. 8792",
    "================================================================================",
    "",
    `Organization            : ${input.orgName}`,
    `Performance Cycle       : ${input.cycleCode} - ${input.cycleTitle}`,
    `Review Record ID        : ${input.reviewId}`,
    `Vault Document ID       : ${input.docId}`,
    `Employee Legal Name     : ${input.employeeName} (${input.employeeCode})`,
    `Signer Account Email    : ${input.signerEmail}`,
    `Typed Legal Name        : ${input.typedLegalName}`,
    `Explicit Consent        : AFFIRMATIVELY RECORDED (NPC Advisory 2025-02 / RA 10173)`,
    `Acknowledged At (UTC)   : ${input.acknowledgedAtUtc}`,
    `Trusted Client IP       : ${input.ackIpAddress}`,
    `Signer User-Agent       : ${input.ackUserAgent.slice(0, 82)}`,
    `Calibrated Score Seal   : ${formatScoreX100(input.calibratedScoreX100)} / ${input.ratingScaleMax}.00 (${input.calibratedRatingBand})`,
    "",
    "Employee Comment:",
    ...(input.employeeComment && input.employeeComment.trim().length > 0
      ? wrapPdfLines(input.employeeComment.trim(), 80)
      : ["(No optional comment provided.)"]),
    "",
    "--------------------------------------------------------------------------------",
    `Statutory Retention     : CIVIL_CONTRACT_4Y (Civil Code Art. 1146 / RA 8792)`,
    `Verification Reference  : ${input.verificationDigestHint}`,
    "SHA-256 Tamper Notice   : Exact binary SHA-256 digest is sealed in",
    "                          performance_reviews.prv_archived_pdf_sha256 and",
    "                          employee_documents.doc_sha256_hash. Any 1-byte",
    "                          modification invalidates archival verification.",
  ];

  pages.push(certLines);
  return pages;
}
