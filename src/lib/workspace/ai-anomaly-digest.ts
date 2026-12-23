/**
 * Pure deterministic Governed Probation & Attendance Anomaly Digest Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Pure TypeScript + Node.js 26 built-in `node:crypto` only (zero npm deps,
 *   zero DB, zero network, zero DOM, zero module-top-level env reads).
 * - Strictly excludes `empIsAttendanceTracked === false` staff from all
 *   attendance/break detectors and excludes separated/non-active employees
 *   (`empSeparatedAt !== null` or `empLifecycleStatus !== "ACTIVE"`) from all
 *   probation and attendance anomaly alerts.
 * - Zero-SPI / Zero-PII guarantee: processes opaque `empCode`, OU names, dates,
 *   counts, and minutes only, and recursively scrubs statutory IDs, emails, and
 *   phone numbers from every string field in `AiAnomalyDigestJson`.
 * - Advisory only: never mutates HR records, never recommends illegal pay
 *   deductions for paid short breaks, and locks the verbatim disclaimer.
 */

import { createHash } from "node:crypto";
import type {
  AiAnomalyDigestItem,
  AiAnomalyDigestJson,
} from "@/db/schema/12-ai-governance";
import { scrubPiiAndStatutoryIds } from "@/lib/workspace/ai-compliance-explainer";

export const AI_ANOMALY_DIGEST_SCOPES = [
  "ALL",
  "PROBATION",
  "ATTENDANCE",
] as const;

export type AiAnomalyDigestScope = (typeof AI_ANOMALY_DIGEST_SCOPES)[number];

export const AI_ANOMALY_DIGEST_STATUSES = [
  "DRAFT",
  "APPROVED_DISPATCHED",
  "DISMISSED",
  "SUPERSEDED",
] as const;

export type AiAnomalyDigestStatus = (typeof AI_ANOMALY_DIGEST_STATUSES)[number];

export const AI_ANOMALY_SEVERITIES = ["HIGH", "MEDIUM", "LOW"] as const;

export type AiAnomalySeverity = (typeof AI_ANOMALY_SEVERITIES)[number];

export const AI_ANOMALY_SIGNAL_CODES = [
  "PROBATION_AUTO_REGULARIZED_RISK",
  "PROBATION_DAY150_ESCALATION",
  "PROBATION_DAY1_CRITERIA_UNSIGNED",
  "PROBATION_MILESTONE_DUE_OR_OVERDUE",
  "ATTENDANCE_OVERBREAK_CLUSTER",
  "ATTENDANCE_UNCLOSED_SHIFT",
  "ATTENDANCE_DTR_EXCEPTION_BACKLOG",
  "ATTENDANCE_NSD_FATIGUE_CLUSTER",
] as const;

export type AiAnomalySignalCode = (typeof AI_ANOMALY_SIGNAL_CODES)[number];

export const MIN_DIGEST_WINDOW_DAYS = 1;
export const MAX_DIGEST_WINDOW_DAYS = 90;

export const ANOMALY_DIGEST_ADVISORY_DISCLAIMER =
  "Advisory Anomaly Digest — Requires Human HR or Organization Owner Review Before Any Employee Action or Notice Dispatch. Compliance Enablement Software — Not Legal Advice.";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const STRICT_ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type AnomalyDigestErrorCode =
  | "403_AI_FEATURES_DISABLED"
  | "403_AI_PIA_REQUIRED"
  | "403_AI_PIA_SCOPE_REQUIRED"
  | "422_INVALID_DIGEST_WINDOW";

export class AnomalyDigestError extends Error {
  readonly httpStatus: 403 | 422;
  readonly code: AnomalyDigestErrorCode;

  constructor(
    httpStatus: 403 | 422,
    code: AnomalyDigestErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AnomalyDigestError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export interface AnomalyDigestEligibilityInput {
  readonly orgAiFeaturesEnabled: boolean;
  readonly hasActivePia: boolean;
  readonly piaEnabledScopes: readonly string[];
  readonly windowStartDate: string;
  readonly windowEndDate: string;
}

export interface ProbationMilestoneDigestInput {
  readonly evlId: string;
  readonly evlDayOffset: number;
  readonly evlDueDate: string;
  readonly evlMilestoneType: string;
  readonly evlTitle: string;
  readonly isCompleted: boolean;
}

export interface ProbationPlanDigestInput {
  readonly pplId: string;
  readonly empCode: string;
  readonly empLifecycleStatus: string;
  readonly empSeparatedAt: string | null;
  readonly ouId: string;
  readonly ouName: string;
  readonly actualStartDate: string;
  readonly ceilingDays: number;
  readonly ceilingEndDate: string;
  readonly extendedEndDate: string | null;
  readonly hasSignedDay1Envelope: boolean;
  readonly finalOutcome: string | null;
  readonly milestones: readonly ProbationMilestoneDigestInput[];
}

export interface BreakOverbreakDigestInput {
  readonly brkId: string;
  readonly brkType: string;
  readonly overbreakMins: number;
}

export interface AttendanceLogDigestInput {
  readonly attId: string;
  readonly empCode: string;
  readonly empLifecycleStatus: string;
  readonly empSeparatedAt: string | null;
  readonly empIsAttendanceTracked: boolean;
  readonly ouId: string;
  readonly ouName: string;
  readonly shiftDate: string;
  readonly presenceStatus: string;
  readonly clockInAtIso: string | null;
  readonly clockOutAtIso: string | null;
  readonly nsdPayableMins: number;
  readonly overbreakMins: number;
  readonly exceptionFlag: boolean;
  readonly exceptionStatus: string | null;
  readonly resolvedAtIso: string | null;
  readonly updatedAtIso: string;
  readonly paidBreakOverbreakEvents: readonly BreakOverbreakDigestInput[];
}

export interface BuildAnomalyDigestInput {
  readonly scope: AiAnomalyDigestScope;
  readonly ouId: string | null;
  readonly ouScopeLabel: string;
  readonly windowStartDate: string;
  readonly windowEndDate: string;
  readonly referenceDateIso: string;
  readonly referenceNowIsoUtc: string;
  readonly probationPlans: readonly ProbationPlanDigestInput[];
  readonly attendanceLogs: readonly AttendanceLogDigestInput[];
}

export interface DeterministicAnomalyDigestResult {
  readonly digest: AiAnomalyDigestJson;
  readonly inputFingerprint: string;
  readonly totalAnomalies: number;
  readonly highSeverityCount: number;
}

export function parseStrictIsoDateUtcMs(raw: string): number | null {
  const trimmed = raw.trim();
  const match = STRICT_ISO_DATE_RE.exec(trimmed);
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const ms = Date.UTC(year, month - 1, day);
  const verify = new Date(ms);
  if (
    verify.getUTCFullYear() !== year ||
    verify.getUTCMonth() !== month - 1 ||
    verify.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function addCalendarDaysIso(dateIso: string, deltaDays: number): string {
  const baseMs = parseStrictIsoDateUtcMs(dateIso);
  if (baseMs === null) {
    throw new AnomalyDigestError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      "422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Reference date must be a valid YYYY-MM-DD date."
    );
  }
  return new Date(baseMs + Math.round(deltaDays) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function diffCalendarDaysUtc(startIso: string, endIso: string): number {
  const startMs = parseStrictIsoDateUtcMs(startIso);
  const endMs = parseStrictIsoDateUtcMs(endIso);
  if (startMs === null || endMs === null) return 0;
  return Math.round((endMs - startMs) / DAY_MS);
}

function parseTimestampMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function assertAnomalyDigestEligible(
  input: AnomalyDigestEligibilityInput
): void {
  if (input.orgAiFeaturesEnabled !== true) {
    throw new AnomalyDigestError(
      403,
      "403_AI_FEATURES_DISABLED",
      "403 Forbidden (403_AI_FEATURES_DISABLED): Optional AI features are disabled for this organization. An Organization Owner must record an NPC Circular No. 2026-01 PIA attestation first."
    );
  }

  if (!input.hasActivePia) {
    throw new AnomalyDigestError(
      403,
      "403_AI_PIA_REQUIRED",
      "403 Forbidden (403_AI_PIA_REQUIRED): An active NPC Circular No. 2026-01 PIA attestation is required before generating anomaly digests."
    );
  }

  if (!input.piaEnabledScopes.includes("ANOMALY_DIGEST")) {
    throw new AnomalyDigestError(
      403,
      "403_AI_PIA_SCOPE_REQUIRED",
      "403 Forbidden (403_AI_PIA_SCOPE_REQUIRED): The active NPC Circular No. 2026-01 PIA attestation does not authorize scope ANOMALY_DIGEST. Update active PIA scopes as ORG_OWNER first."
    );
  }

  const startMs = parseStrictIsoDateUtcMs(input.windowStartDate);
  const endMs = parseStrictIsoDateUtcMs(input.windowEndDate);
  if (startMs === null || endMs === null) {
    throw new AnomalyDigestError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      "422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Digest window start and end dates must be valid YYYY-MM-DD calendar dates."
    );
  }

  if (endMs < startMs) {
    throw new AnomalyDigestError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      "422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Digest window end date cannot precede window start date."
    );
  }

  const inclusiveDays = Math.round((endMs - startMs) / DAY_MS) + 1;
  if (
    inclusiveDays < MIN_DIGEST_WINDOW_DAYS ||
    inclusiveDays > MAX_DIGEST_WINDOW_DAYS
  ) {
    throw new AnomalyDigestError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      `422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Digest window must span between ${MIN_DIGEST_WINDOW_DAYS} and ${MAX_DIGEST_WINDOW_DAYS} inclusive calendar days (requested ${inclusiveDays}).`
    );
  }
}

export function sanitizeAnomalyDigestPayload(
  payload: AiAnomalyDigestJson
): AiAnomalyDigestJson {
  const sanitizedItems: AiAnomalyDigestItem[] = payload.items
    .slice(0, 200)
    .map((item) => {
      const sanitizedMetrics: Record<string, string | number | boolean> = {};
      for (const [key, val] of Object.entries(item.metrics ?? {})) {
        const cleanKey = scrubPiiAndStatutoryIds(String(key)).slice(0, 64);
        if (typeof val === "string") {
          sanitizedMetrics[cleanKey] = scrubPiiAndStatutoryIds(val).slice(
            0,
            160
          );
        } else if (typeof val === "number") {
          sanitizedMetrics[cleanKey] = Number.isFinite(val) ? val : 0;
        } else if (typeof val === "boolean") {
          sanitizedMetrics[cleanKey] = val;
        }
      }

      return {
        itemId: scrubPiiAndStatutoryIds(String(item.itemId ?? "")).slice(
          0,
          128
        ),
        domain: item.domain === "PROBATION" ? "PROBATION" : "ATTENDANCE",
        signalCode: scrubPiiAndStatutoryIds(
          String(item.signalCode ?? "")
        ).slice(0, 96),
        severity:
          item.severity === "HIGH" ||
          item.severity === "MEDIUM" ||
          item.severity === "LOW"
            ? item.severity
            : "LOW",
        empCode: scrubPiiAndStatutoryIds(String(item.empCode ?? "")).slice(
          0,
          64
        ),
        ouName: scrubPiiAndStatutoryIds(String(item.ouName ?? "")).slice(
          0,
          120
        ),
        title: scrubPiiAndStatutoryIds(String(item.title ?? "")).slice(0, 180),
        summary: scrubPiiAndStatutoryIds(String(item.summary ?? "")).slice(
          0,
          600
        ),
        statutoryBasis: scrubPiiAndStatutoryIds(
          String(item.statutoryBasis ?? "")
        ).slice(0, 240),
        recommendedHumanAction: scrubPiiAndStatutoryIds(
          String(item.recommendedHumanAction ?? "")
        ).slice(0, 480),
        metrics: sanitizedMetrics,
      };
    });

  let high = 0;
  let medium = 0;
  let low = 0;
  let probationCount = 0;
  let attendanceCount = 0;

  for (const item of sanitizedItems) {
    if (item.severity === "HIGH") high += 1;
    else if (item.severity === "MEDIUM") medium += 1;
    else low += 1;

    if (item.domain === "PROBATION") probationCount += 1;
    else attendanceCount += 1;
  }

  return {
    scope:
      payload.scope === "PROBATION" || payload.scope === "ATTENDANCE"
        ? payload.scope
        : "ALL",
    ouScopeLabel: scrubPiiAndStatutoryIds(
      String(payload.ouScopeLabel ?? "Company-Wide (All Organization Units)")
    ).slice(0, 160),
    windowStartDate: scrubPiiAndStatutoryIds(
      String(payload.windowStartDate ?? "")
    ).slice(0, 16),
    windowEndDate: scrubPiiAndStatutoryIds(
      String(payload.windowEndDate ?? "")
    ).slice(0, 16),
    referenceDateIso: scrubPiiAndStatutoryIds(
      String(payload.referenceDateIso ?? "")
    ).slice(0, 16),
    executiveSummary: scrubPiiAndStatutoryIds(
      String(payload.executiveSummary ?? "")
    ).slice(0, 900),
    counts: {
      total: sanitizedItems.length,
      high,
      medium,
      low,
      probationCount,
      attendanceCount,
    },
    items: sanitizedItems,
    advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
    zeroSpiGuarantee: true,
    zeroPiiGuarantee: true,
  };
}

function severityRank(severity: AiAnomalySeverity): number {
  if (severity === "HIGH") return 0;
  if (severity === "MEDIUM") return 1;
  return 2;
}

function domainRank(domain: "PROBATION" | "ATTENDANCE"): number {
  return domain === "PROBATION" ? 0 : 1;
}

function isEmployeeActive(params: {
  readonly empLifecycleStatus: string;
  readonly empSeparatedAt: string | null;
}): boolean {
  return (
    params.empLifecycleStatus.trim().toUpperCase() === "ACTIVE" &&
    params.empSeparatedAt === null
  );
}

function computeDigestInputFingerprint(params: {
  readonly scope: AiAnomalyDigestScope;
  readonly ouId: string | null;
  readonly windowStartDate: string;
  readonly windowEndDate: string;
  readonly referenceDateIso: string;
  readonly probationPlans: readonly ProbationPlanDigestInput[];
  readonly attendanceLogs: readonly AttendanceLogDigestInput[];
}): string {
  const canonicalProbation = [...params.probationPlans]
    .sort((a, b) => a.pplId.localeCompare(b.pplId))
    .map((p) => ({
      pplId: p.pplId,
      empCode: p.empCode,
      ouId: p.ouId,
      actualStartDate: p.actualStartDate,
      ceilingDays: p.ceilingDays,
      ceilingEndDate: p.ceilingEndDate,
      extendedEndDate: p.extendedEndDate,
      hasSignedDay1Envelope: p.hasSignedDay1Envelope,
      finalOutcome: p.finalOutcome,
      milestones: [...p.milestones]
        .sort((a, b) => a.evlId.localeCompare(b.evlId))
        .map((m) => ({
          evlId: m.evlId,
          evlDueDate: m.evlDueDate,
          evlMilestoneType: m.evlMilestoneType,
          isCompleted: m.isCompleted,
        })),
    }));

  const canonicalAttendance = [...params.attendanceLogs]
    .sort((a, b) => a.attId.localeCompare(b.attId))
    .map((l) => ({
      attId: l.attId,
      empCode: l.empCode,
      ouId: l.ouId,
      shiftDate: l.shiftDate,
      clockInAtIso: l.clockInAtIso,
      clockOutAtIso: l.clockOutAtIso,
      nsdPayableMins: l.nsdPayableMins,
      overbreakMins: l.overbreakMins,
      exceptionFlag: l.exceptionFlag,
      exceptionStatus: l.exceptionStatus,
      resolvedAtIso: l.resolvedAtIso,
      breakOverbreakCount: l.paidBreakOverbreakEvents.length,
      breakOverbreakTotalMins: l.paidBreakOverbreakEvents.reduce(
        (sum, b) => sum + Math.max(0, b.overbreakMins),
        0
      ),
    }));

  const canonical = JSON.stringify({
    scope: params.scope,
    ouId: params.ouId ?? "ALL",
    windowStartDate: params.windowStartDate,
    windowEndDate: params.windowEndDate,
    referenceDateIso: params.referenceDateIso,
    probation: canonicalProbation,
    attendance: canonicalAttendance,
  });

  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Computes deterministic, zero-PII, zero-SPI probation & attendance anomaly
 * digest findings anchored strictly to `referenceDateIso` / `referenceNowIsoUtc`.
 */
export function buildDeterministicAnomalyDigest(
  input: BuildAnomalyDigestInput
): DeterministicAnomalyDigestResult {
  const startMs = parseStrictIsoDateUtcMs(input.windowStartDate);
  const endMs = parseStrictIsoDateUtcMs(input.windowEndDate);
  const refDateMs = parseStrictIsoDateUtcMs(input.referenceDateIso);
  const refNowMs = parseTimestampMs(input.referenceNowIsoUtc);

  if (
    startMs === null ||
    endMs === null ||
    endMs < startMs ||
    Math.round((endMs - startMs) / DAY_MS) + 1 > MAX_DIGEST_WINDOW_DAYS ||
    refDateMs === null ||
    refNowMs === null
  ) {
    throw new AnomalyDigestError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      "422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Digest window or reference timestamps are invalid (maximum 90 inclusive days)."
    );
  }

  // Strictly enforce active, non-separated, and attendance-tracked boundaries (Refinement #2)
  const activeProbationPlans =
    input.scope === "ALL" || input.scope === "PROBATION"
      ? input.probationPlans.filter((p) => isEmployeeActive(p))
      : [];

  const activeTrackedAttendanceLogs =
    input.scope === "ALL" || input.scope === "ATTENDANCE"
      ? input.attendanceLogs.filter(
          (l) => isEmployeeActive(l) && l.empIsAttendanceTracked === true
        )
      : [];

  const items: AiAnomalyDigestItem[] = [];

  // =========================================================================
  // 1. Probation Detectors (Labor Code Art. 296, ICMC, Sameer, Abbott Labs)
  // =========================================================================
  for (const plan of activeProbationPlans) {
    const isUndecided =
      plan.finalOutcome === null ||
      plan.finalOutcome === "CONTINUE_PROBATION";
    if (!isUndecided) continue;

    const effectiveEndDate = plan.extendedEndDate || plan.ceilingEndDate;
    const elapsedDays = Math.max(
      0,
      diffCalendarDaysUtc(plan.actualStartDate, input.referenceDateIso)
    );
    const daysRemaining = diffCalendarDaysUtc(
      input.referenceDateIso,
      effectiveEndDate
    );
    const daysPastCeiling = Math.max(0, -daysRemaining);

    const isAutoRegularizedRisk =
      input.referenceDateIso > effectiveEndDate ||
      (!plan.extendedEndDate && elapsedDays > plan.ceilingDays);

    if (isAutoRegularizedRisk) {
      items.push({
        itemId: `prob-auto-reg-${plan.pplId}`,
        domain: "PROBATION",
        signalCode: "PROBATION_AUTO_REGULARIZED_RISK",
        severity: "HIGH",
        empCode: plan.empCode,
        ouName: plan.ouName,
        title: `Post-Ceiling Auto-Regularization Risk (${plan.empCode})`,
        summary: `Active probationary plan (${plan.ouName}) is at Day ${elapsedDays} (${daysPastCeiling} day(s) past effective ceiling ${effectiveEndDate}) with no final outcome recorded.`,
        statutoryBasis: "Labor Code Art. 296 · ICMC v. NLRC",
        recommendedHumanAction:
          "Escalate immediately to HR leadership and Philippine labor counsel to confirm regular employment status transition. Do not backdate notices.",
        metrics: {
          elapsedDays,
          ceilingDays: plan.ceilingDays,
          daysPastCeiling,
          effectiveEndDate,
        },
      });
    } else if (elapsedDays >= 150) {
      items.push({
        itemId: `prob-day150-${plan.pplId}`,
        domain: "PROBATION",
        signalCode: "PROBATION_DAY150_ESCALATION",
        severity: "HIGH",
        empCode: plan.empCode,
        ouName: plan.ouName,
        title: `Day-150 Probationary Decision Escalation (${plan.empCode})`,
        summary: `Active probationary plan (${plan.ouName}) is inside the Day 150–180 escalation window (Day ${elapsedDays}, ${daysRemaining} day(s) remaining until ${effectiveEndDate}) without a finalized outcome.`,
        statutoryBasis: "Labor Code Art. 296 · ICMC v. NLRC",
        recommendedHumanAction:
          "Complete formal evaluation review and record an authorized written HR outcome (regularize, non-regularize, or pre-expiry bilateral Mariwasa extension) before the ceiling date.",
        metrics: {
          elapsedDays,
          ceilingDays: plan.ceilingDays,
          daysRemaining,
          effectiveEndDate,
        },
      });
    }

    if (!plan.hasSignedDay1Envelope) {
      items.push({
        itemId: `prob-unsigned-d1-${plan.pplId}`,
        domain: "PROBATION",
        signalCode: "PROBATION_DAY1_CRITERIA_UNSIGNED",
        severity: "HIGH",
        empCode: plan.empCode,
        ouName: plan.ouName,
        title: `Unsigned Day-1 Regularization Standards (${plan.empCode})`,
        summary: `Active probationary plan (${plan.ouName}) lacks a signed Day-1 standards envelope (ppl_signed_esg_id is missing), creating evidentiary exposure under Art. 296.`,
        statutoryBasis:
          "Labor Code Art. 296 · Sameer Overseas Placement Agency v. Cabiles",
        recommendedHumanAction:
          "Verify whether reasonable regularization standards were communicated at engagement and obtain signed acknowledgment immediately before conducting adverse evaluations.",
        metrics: {
          elapsedDays,
          hasSignedDay1Envelope: false,
        },
      });
    }

    for (const milestone of plan.milestones) {
      if (milestone.isCompleted) continue;
      const daysUntilDue = diffCalendarDaysUtc(
        input.referenceDateIso,
        milestone.evlDueDate
      );
      if (daysUntilDue <= 14) {
        const isOverdue = daysUntilDue < 0;
        items.push({
          itemId: `prob-ms-${milestone.evlId}`,
          domain: "PROBATION",
          signalCode: "PROBATION_MILESTONE_DUE_OR_OVERDUE",
          severity: "MEDIUM",
          empCode: plan.empCode,
          ouName: plan.ouName,
          title: isOverdue
            ? `Overdue Probation Milestone (${plan.empCode} · Day ${milestone.evlDayOffset})`
            : `Upcoming Probation Milestone Due (${plan.empCode} · Day ${milestone.evlDayOffset})`,
          summary: `${milestone.evlMilestoneType === "FORMAL_EVALUATION" ? "Formal evaluation" : "Check-in"} "${milestone.evlTitle}" is ${
            isOverdue
              ? `${Math.abs(daysUntilDue)} day(s) overdue (due ${milestone.evlDueDate})`
              : `due in ${daysUntilDue} day(s) (${milestone.evlDueDate})`
          }.`,
          statutoryBasis:
            "Labor Code Art. 296 · Abbott Laboratories Philippines v. Alcaraz",
          recommendedHumanAction:
            "Follow up with the assigned manager to document written feedback and milestone scores in line with the sealed Day-1 evaluation cadence.",
          metrics: {
            dayOffset: milestone.evlDayOffset,
            daysUntilDue,
            dueDate: milestone.evlDueDate,
            overdue: isOverdue,
            milestoneType: milestone.evlMilestoneType,
          },
        });
      }
    }
  }

  // =========================================================================
  // 2. Attendance & Break Detectors (Art. 85/86, Sec. 7, DO 238-23, RA 11058)
  // =========================================================================
  const overbreakByEmp = new Map<
    string,
    {
      ouName: string;
      eventCount: number;
      totalOverbreakMins: number;
      shiftsAffected: Set<string>;
    }
  >();

  const nsdByEmp = new Map<
    string,
    {
      ouName: string;
      nsdShiftCount: number;
      totalNsdMins: number;
    }
  >();

  for (const log of activeTrackedAttendanceLogs) {
    const inWindow =
      log.shiftDate >= input.windowStartDate &&
      log.shiftDate <= input.windowEndDate;

    if (inWindow) {
      // Aggregate overbreak events without double counting break_logs vs attendance_logs
      const positiveBreaks = log.paidBreakOverbreakEvents.filter(
        (b) => b.overbreakMins > 0
      );
      const logEvents =
        positiveBreaks.length > 0
          ? positiveBreaks.length
          : log.overbreakMins > 0
            ? 1
            : 0;
      const logMins =
        positiveBreaks.length > 0
          ? Math.max(
              log.overbreakMins,
              positiveBreaks.reduce((s, b) => s + b.overbreakMins, 0)
            )
          : Math.max(0, log.overbreakMins);

      if (logEvents > 0 && logMins > 0) {
        const entry = overbreakByEmp.get(log.empCode) ?? {
          ouName: log.ouName,
          eventCount: 0,
          totalOverbreakMins: 0,
          shiftsAffected: new Set<string>(),
        };
        entry.eventCount += logEvents;
        entry.totalOverbreakMins += logMins;
        entry.shiftsAffected.add(log.shiftDate);
        overbreakByEmp.set(log.empCode, entry);
      }

      // Aggregate NSD shifts & payable minutes
      if (log.nsdPayableMins > 0) {
        const entry = nsdByEmp.get(log.empCode) ?? {
          ouName: log.ouName,
          nsdShiftCount: 0,
          totalNsdMins: 0,
        };
        entry.nsdShiftCount += 1;
        entry.totalNsdMins += log.nsdPayableMins;
        nsdByEmp.set(log.empCode, entry);
      }
    }

    // Unclosed shift (> 14 hours open without clock-out)
    if (log.clockInAtIso !== null && log.clockOutAtIso === null) {
      const clockInMs = parseTimestampMs(log.clockInAtIso);
      if (clockInMs !== null) {
        const openHours = (refNowMs - clockInMs) / HOUR_MS;
        if (openHours > 14) {
          const roundedHours = Math.round(openHours * 10) / 10;
          items.push({
            itemId: `att-unclosed-${log.attId}`,
            domain: "ATTENDANCE",
            signalCode: "ATTENDANCE_UNCLOSED_SHIFT",
            severity: "HIGH",
            empCode: log.empCode,
            ouName: log.ouName,
            title: `Unclosed Shift Older Than 14 Hours (${log.empCode})`,
            summary: `Shift dated ${log.shiftDate} (${log.ouName}) remains open for ${roundedHours} hour(s) with no recorded clock-out timestamp.`,
            statutoryBasis: "Labor Code Art. 85/86 · DOLE DO 238-23",
            recommendedHumanAction:
              "Confirm actual shift end time with the employee and supervisor, then reconcile via audited DTR exception correction prior to payroll cutoff.",
            metrics: {
              shiftDate: log.shiftDate,
              openHours: roundedHours,
            },
          });
        }
      }
    }

    // Unresolved DTR exception backlog (> 48 hours old)
    const statusNorm = (log.exceptionStatus ?? "").trim().toUpperCase();
    const isExceptionUnresolved =
      log.exceptionFlag === true &&
      log.resolvedAtIso === null &&
      (statusNorm === "" || statusNorm === "PENDING");
    if (isExceptionUnresolved) {
      const ageAnchorMs =
        parseTimestampMs(log.updatedAtIso) ??
        parseTimestampMs(log.clockInAtIso);
      if (ageAnchorMs !== null) {
        const ageHours = (refNowMs - ageAnchorMs) / HOUR_MS;
        if (ageHours > 48) {
          const roundedAgeHours = Math.round(ageHours * 10) / 10;
          items.push({
            itemId: `att-dtr-backlog-${log.attId}`,
            domain: "ATTENDANCE",
            signalCode: "ATTENDANCE_DTR_EXCEPTION_BACKLOG",
            severity: "MEDIUM",
            empCode: log.empCode,
            ouName: log.ouName,
            title: `DTR Exception Backlog (${log.empCode} · ${log.shiftDate})`,
            summary: `Pending DTR exception on shift ${log.shiftDate} (${log.ouName}) has remained unresolved for ${roundedAgeHours} hour(s).`,
            statutoryBasis: "DOLE DO 238-23 Sec. 4 · Labor Code Art. 85/86",
            recommendedHumanAction:
              "Route to an independent authorized manager or HR reviewer (anti-self-approval enforced) to resolve before payroll export.",
            metrics: {
              shiftDate: log.shiftDate,
              ageHours: roundedAgeHours,
              exceptionStatus: statusNorm || "PENDING",
            },
          });
        }
      }
    }
  }

  for (const [empCode, stats] of overbreakByEmp.entries()) {
    const isHigh = stats.eventCount >= 3 || stats.totalOverbreakMins >= 30;
    const isMedium = stats.eventCount >= 2 || stats.totalOverbreakMins >= 15;
    if (!isHigh && !isMedium) continue;

    items.push({
      itemId: `att-overbreak-${empCode}`,
      domain: "ATTENDANCE",
      signalCode: "ATTENDANCE_OVERBREAK_CLUSTER",
      severity: isHigh ? "HIGH" : "MEDIUM",
      empCode,
      ouName: stats.ouName,
      title: `Repeated Break Overbreak Cluster (${empCode})`,
      summary: `${stats.eventCount} overbreak event(s) totaling ${stats.totalOverbreakMins} overrun minute(s) across ${stats.shiftsAffected.size} shift(s) within ${input.windowStartDate} to ${input.windowEndDate}.`,
      statutoryBasis:
        "Labor Code Art. 85 · Omnibus Rules Book III, Rule I, Sec. 7",
      recommendedHumanAction:
        "Non-deductible coaching guardrail: Paid short rest breaks (5–20 minutes) are compensable hours worked under Art. 85 / Sec. 7. Hold a documented coaching check-in and review floor break scheduling — never apply automatic illegal pay deductions.",
      metrics: {
        overbreakEvents: stats.eventCount,
        totalOverbreakMins: stats.totalOverbreakMins,
        shiftsAffected: stats.shiftsAffected.size,
        nonDeductiblePaidBreakReminder: true,
      },
    });
  }

  for (const [empCode, stats] of nsdByEmp.entries()) {
    const totalNsdHours = Math.round((stats.totalNsdMins / 60) * 10) / 10;
    if (stats.nsdShiftCount < 4 && stats.totalNsdMins < 1440) continue;
    const isMedium = stats.nsdShiftCount >= 6 || stats.totalNsdMins >= 2160;

    items.push({
      itemId: `att-nsd-${empCode}`,
      domain: "ATTENDANCE",
      signalCode: "ATTENDANCE_NSD_FATIGUE_CLUSTER",
      severity: isMedium ? "MEDIUM" : "LOW",
      empCode,
      ouName: stats.ouName,
      title: `Night Shift Fatigue Review Advisory (${empCode})`,
      summary: `${stats.nsdShiftCount} shift(s) overlapping 22:00–06:00 totaling ${totalNsdHours} NSD hour(s) (${stats.totalNsdMins} min) within ${input.windowStartDate} to ${input.windowEndDate}.`,
      statutoryBasis: "Labor Code Art. 86 · R.A. No. 11058 (OSH Law)",
      recommendedHumanAction:
        "Conduct a preventive OSH fatigue and shift-rotation review with operations leadership, and verify payable NSD differentials prior to payroll finalization.",
      metrics: {
        nsdShiftCount: stats.nsdShiftCount,
        totalNsdMins: stats.totalNsdMins,
        totalNsdHours,
      },
    });
  }

  // Deterministic ordering
  items.sort((a, b) => {
    const sevDiff = severityRank(a.severity) - severityRank(b.severity);
    if (sevDiff !== 0) return sevDiff;
    const domDiff = domainRank(a.domain) - domainRank(b.domain);
    if (domDiff !== 0) return domDiff;
    const sigDiff = a.signalCode.localeCompare(b.signalCode);
    if (sigDiff !== 0) return sigDiff;
    const empDiff = a.empCode.localeCompare(b.empCode);
    if (empDiff !== 0) return empDiff;
    return a.itemId.localeCompare(b.itemId);
  });

  const highCount = items.filter((i) => i.severity === "HIGH").length;
  const mediumCount = items.filter((i) => i.severity === "MEDIUM").length;
  const lowCount = items.filter((i) => i.severity === "LOW").length;

  const executiveSummary =
    items.length === 0
      ? `No active probation or attendance anomalies detected for ${input.ouScopeLabel} between ${input.windowStartDate} and ${input.windowEndDate}. All evaluated records remain clear.`
      : `Detected ${items.length} advisory anomaly finding(s) (${highCount} high, ${mediumCount} medium, ${lowCount} low) for ${input.ouScopeLabel} across ${input.windowStartDate} to ${input.windowEndDate}. Human HR or Organization Owner review is required before taking action.`;

  const sanitizedDigest = sanitizeAnomalyDigestPayload({
    scope: input.scope,
    ouScopeLabel: input.ouScopeLabel,
    windowStartDate: input.windowStartDate,
    windowEndDate: input.windowEndDate,
    referenceDateIso: input.referenceDateIso,
    executiveSummary,
    counts: {
      total: items.length,
      high: highCount,
      medium: mediumCount,
      low: lowCount,
      probationCount: items.filter((i) => i.domain === "PROBATION").length,
      attendanceCount: items.filter((i) => i.domain === "ATTENDANCE").length,
    },
    items,
    advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
    zeroSpiGuarantee: true,
    zeroPiiGuarantee: true,
  });

  const inputFingerprint = computeDigestInputFingerprint({
    scope: input.scope,
    ouId: input.ouId,
    windowStartDate: input.windowStartDate,
    windowEndDate: input.windowEndDate,
    referenceDateIso: input.referenceDateIso,
    probationPlans: activeProbationPlans,
    attendanceLogs: activeTrackedAttendanceLogs,
  });

  return {
    digest: sanitizedDigest,
    inputFingerprint,
    totalAnomalies: sanitizedDigest.counts.total,
    highSeverityCount: sanitizedDigest.counts.high,
  };
}
