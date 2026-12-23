import { describe, expect, it } from "vitest";
import { createExternalZdrDigestGeneratorForConfig } from "@/lib/providers/ai";
import {
  ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
  AnomalyDigestError,
  assertAnomalyDigestEligible,
  buildDeterministicAnomalyDigest,
  sanitizeAnomalyDigestPayload,
  type AttendanceLogDigestInput,
  type ProbationPlanDigestInput,
} from "@/lib/workspace/ai-anomaly-digest";
import { ACTIVE_AI_SCOPES } from "@/lib/workspace/ai-ocr-engine";

const REF_DATE = "2026-12-23";
const REF_NOW_UTC = "2026-12-23T12:00:00.000Z";
const WIN_START = "2026-12-10";
const WIN_END = "2026-12-23";

function makeProbationPlan(
  overrides: Partial<ProbationPlanDigestInput> = {}
): ProbationPlanDigestInput {
  return {
    pplId: "ppl-1",
    empCode: "CW-101",
    empLifecycleStatus: "ACTIVE",
    empSeparatedAt: null,
    ouId: "ou-ops",
    ouName: "Operations",
    actualStartDate: "2026-11-01",
    ceilingDays: 180,
    ceilingEndDate: "2027-04-30",
    extendedEndDate: null,
    hasSignedDay1Envelope: true,
    finalOutcome: null,
    milestones: [],
    ...overrides,
  };
}

function makeAttendanceLog(
  overrides: Partial<AttendanceLogDigestInput> = {}
): AttendanceLogDigestInput {
  return {
    attId: "att-1",
    empCode: "CW-201",
    empLifecycleStatus: "ACTIVE",
    empSeparatedAt: null,
    empIsAttendanceTracked: true,
    ouId: "ou-ops",
    ouName: "Operations",
    shiftDate: "2026-12-20",
    presenceStatus: "OFF_SHIFT",
    clockInAtIso: "2026-12-20T01:00:00.000Z",
    clockOutAtIso: "2026-12-20T10:00:00.000Z",
    nsdPayableMins: 0,
    overbreakMins: 0,
    exceptionFlag: false,
    exceptionStatus: null,
    resolvedAtIso: null,
    updatedAtIso: "2026-12-20T10:00:00.000Z",
    paidBreakOverbreakEvents: [],
    ...overrides,
  };
}

describe("Phase D Slice D3 — Pure Anomaly Digest Engine", () => {
  it("enables ANOMALY_DIGEST in ACTIVE_AI_SCOPES while keeping HANDBOOK_RAG excluded", () => {
    expect(ACTIVE_AI_SCOPES).toContain("DOC_OCR_BLUR");
    expect(ACTIVE_AI_SCOPES).toContain("COMPLIANCE_EXPLAINER");
    expect(ACTIVE_AI_SCOPES).toContain("ANOMALY_DIGEST");
    expect(ACTIVE_AI_SCOPES).not.toContain("HANDBOOK_RAG");
  });

  it("enforces all eligibility and date-window guards", () => {
    expect(() =>
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: false,
        hasActivePia: true,
        piaEnabledScopes: ["ANOMALY_DIGEST"],
        windowStartDate: WIN_START,
        windowEndDate: WIN_END,
      })
    ).toThrowError(AnomalyDigestError);

    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: false,
        hasActivePia: false,
        piaEnabledScopes: [],
        windowStartDate: WIN_START,
        windowEndDate: WIN_END,
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("403_AI_FEATURES_DISABLED");
      expect((err as AnomalyDigestError).httpStatus).toBe(403);
    }

    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: false,
        piaEnabledScopes: [],
        windowStartDate: WIN_START,
        windowEndDate: WIN_END,
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("403_AI_PIA_REQUIRED");
    }

    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: true,
        piaEnabledScopes: ["DOC_OCR_BLUR", "COMPLIANCE_EXPLAINER"],
        windowStartDate: WIN_START,
        windowEndDate: WIN_END,
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("403_AI_PIA_SCOPE_REQUIRED");
    }

    // Reversed window
    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: true,
        piaEnabledScopes: ["ANOMALY_DIGEST"],
        windowStartDate: "2026-12-23",
        windowEndDate: "2026-12-10",
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("422_INVALID_DIGEST_WINDOW");
      expect((err as AnomalyDigestError).httpStatus).toBe(422);
    }

    // Over 90 inclusive days (91 days)
    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: true,
        piaEnabledScopes: ["ANOMALY_DIGEST"],
        windowStartDate: "2026-09-24",
        windowEndDate: "2026-12-23",
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("422_INVALID_DIGEST_WINDOW");
    }

    // Invalid calendar date (Feb 30)
    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: true,
        piaEnabledScopes: ["ANOMALY_DIGEST"],
        windowStartDate: "2026-02-30",
        windowEndDate: "2026-03-05",
      });
    } catch (err) {
      expect((err as AnomalyDigestError).code).toBe("422_INVALID_DIGEST_WINDOW");
    }

    // Valid 90 inclusive days passes cleanly
    expect(() =>
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: true,
        hasActivePia: true,
        piaEnabledScopes: ["ANOMALY_DIGEST"],
        windowStartDate: "2026-09-25",
        windowEndDate: "2026-12-23",
      })
    ).not.toThrow();
  });

  it("detects all 4 probation anomaly signals accurately with fixed reference date", () => {
    const result = buildDeterministicAnomalyDigest({
      scope: "PROBATION",
      ouId: null,
      ouScopeLabel: "Company-Wide",
      windowStartDate: WIN_START,
      windowEndDate: WIN_END,
      referenceDateIso: REF_DATE,
      referenceNowIsoUtc: REF_NOW_UTC,
      probationPlans: [
        // Day 185+ post-ceiling (AUTO_REGULARIZED_RISK) + unsigned Day-1
        makeProbationPlan({
          pplId: "ppl-auto-reg",
          empCode: "CW-001",
          actualStartDate: "2026-06-15",
          ceilingEndDate: "2026-12-12",
          hasSignedDay1Envelope: false,
        }),
        // Day 160 escalation + upcoming T-10 milestone
        makeProbationPlan({
          pplId: "ppl-day150",
          empCode: "CW-002",
          actualStartDate: "2026-07-16",
          ceilingEndDate: "2027-01-12",
          hasSignedDay1Envelope: true,
          milestones: [
            {
              evlId: "evl-upcoming",
              evlDayOffset: 170,
              evlDueDate: "2027-01-02",
              evlMilestoneType: "FORMAL_EVALUATION",
              evlTitle: "Day 170 Final Evaluation",
              isCompleted: false,
            },
          ],
        }),
        // Overdue milestone on early probationer
        makeProbationPlan({
          pplId: "ppl-overdue",
          empCode: "CW-003",
          actualStartDate: "2026-10-01",
          ceilingEndDate: "2027-03-30",
          milestones: [
            {
              evlId: "evl-overdue",
              evlDayOffset: 60,
              evlDueDate: "2026-11-30",
              evlMilestoneType: "CHECK_IN",
              evlTitle: "Day 60 Check-In",
              isCompleted: false,
            },
          ],
        }),
        // Already finalized REGULARIZE plan — must emit zero findings
        makeProbationPlan({
          pplId: "ppl-decided",
          empCode: "CW-004",
          actualStartDate: "2026-06-01",
          ceilingEndDate: "2026-11-28",
          hasSignedDay1Envelope: false,
          finalOutcome: "REGULARIZE",
        }),
      ],
      attendanceLogs: [],
    });

    const codes = result.digest.items.map((i) => `${i.empCode}:${i.signalCode}`);
    expect(codes).toContain("CW-001:PROBATION_AUTO_REGULARIZED_RISK");
    expect(codes).toContain("CW-001:PROBATION_DAY1_CRITERIA_UNSIGNED");
    expect(codes).toContain("CW-002:PROBATION_DAY150_ESCALATION");
    expect(codes).toContain("CW-002:PROBATION_MILESTONE_DUE_OR_OVERDUE");
    expect(codes).toContain("CW-003:PROBATION_MILESTONE_DUE_OR_OVERDUE");
    expect(codes.some((c) => c.startsWith("CW-004:"))).toBe(false);
    expect(result.highSeverityCount).toBe(3);
    expect(result.totalAnomalies).toBe(5);
    expect(result.digest.advisoryDisclaimer).toBe(
      ANOMALY_DIGEST_ADVISORY_DISCLAIMER
    );
    expect(result.inputFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it("detects all 4 attendance anomaly signals and includes Art. 85 / Sec. 7 non-deductible coaching reminder", () => {
    const logs: AttendanceLogDigestInput[] = [
      // Overbreak HIGH cluster (3 events, 36m total)
      makeAttendanceLog({
        attId: "att-ob-1",
        empCode: "CW-201",
        shiftDate: "2026-12-18",
        overbreakMins: 12,
        paidBreakOverbreakEvents: [
          { brkId: "b1", brkType: "SHORT_BREAK_PAID", overbreakMins: 12 },
        ],
      }),
      makeAttendanceLog({
        attId: "att-ob-2",
        empCode: "CW-201",
        shiftDate: "2026-12-19",
        overbreakMins: 14,
        paidBreakOverbreakEvents: [
          { brkId: "b2", brkType: "SHORT_BREAK_PAID", overbreakMins: 14 },
        ],
      }),
      makeAttendanceLog({
        attId: "att-ob-3",
        empCode: "CW-201",
        shiftDate: "2026-12-20",
        overbreakMins: 10,
        paidBreakOverbreakEvents: [
          { brkId: "b3", brkType: "SHORT_BREAK_PAID", overbreakMins: 10 },
        ],
      }),
      // Overbreak MEDIUM cluster (2 events, 16m total)
      makeAttendanceLog({
        attId: "att-obm-1",
        empCode: "CW-202",
        shiftDate: "2026-12-20",
        overbreakMins: 8,
      }),
      makeAttendanceLog({
        attId: "att-obm-2",
        empCode: "CW-202",
        shiftDate: "2026-12-21",
        overbreakMins: 8,
      }),
      // Unclosed shift > 14h (20h open)
      makeAttendanceLog({
        attId: "att-open",
        empCode: "CW-203",
        shiftDate: "2026-12-22",
        clockInAtIso: "2026-12-22T16:00:00.000Z",
        clockOutAtIso: null,
      }),
      // DTR exception backlog > 48h (72h old)
      makeAttendanceLog({
        attId: "att-dtr",
        empCode: "CW-204",
        shiftDate: "2026-12-19",
        exceptionFlag: true,
        exceptionStatus: "PENDING",
        resolvedAtIso: null,
        updatedAtIso: "2026-12-20T12:00:00.000Z",
      }),
      // NSD fatigue LOW cluster (4 shifts, 20h total)
      ...["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map(
        (d, idx) =>
          makeAttendanceLog({
            attId: `att-nsd-low-${idx}`,
            empCode: "CW-205",
            shiftDate: d,
            nsdPayableMins: 300,
          })
      ),
      // NSD fatigue MEDIUM cluster (6 shifts, 36h total)
      ...[
        "2026-12-14",
        "2026-12-15",
        "2026-12-16",
        "2026-12-17",
        "2026-12-18",
        "2026-12-19",
      ].map((d, idx) =>
        makeAttendanceLog({
          attId: `att-nsd-med-${idx}`,
          empCode: "CW-206",
          shiftDate: d,
          nsdPayableMins: 360,
        })
      ),
    ];

    const result = buildDeterministicAnomalyDigest({
      scope: "ATTENDANCE",
      ouId: null,
      ouScopeLabel: "Company-Wide",
      windowStartDate: WIN_START,
      windowEndDate: WIN_END,
      referenceDateIso: REF_DATE,
      referenceNowIsoUtc: REF_NOW_UTC,
      probationPlans: [],
      attendanceLogs: logs,
    });

    const byKey = new Map(
      result.digest.items.map((i) => [`${i.empCode}:${i.signalCode}`, i])
    );

    expect(byKey.get("CW-201:ATTENDANCE_OVERBREAK_CLUSTER")?.severity).toBe(
      "HIGH"
    );
    expect(
      byKey.get("CW-201:ATTENDANCE_OVERBREAK_CLUSTER")?.recommendedHumanAction
    ).toMatch(/non-deductible/i);
    expect(
      byKey.get("CW-201:ATTENDANCE_OVERBREAK_CLUSTER")?.recommendedHumanAction
    ).toContain("Art. 85");
    expect(byKey.get("CW-202:ATTENDANCE_OVERBREAK_CLUSTER")?.severity).toBe(
      "MEDIUM"
    );
    expect(byKey.get("CW-203:ATTENDANCE_UNCLOSED_SHIFT")?.severity).toBe(
      "HIGH"
    );
    expect(byKey.get("CW-204:ATTENDANCE_DTR_EXCEPTION_BACKLOG")?.severity).toBe(
      "MEDIUM"
    );
    expect(byKey.get("CW-205:ATTENDANCE_NSD_FATIGUE_CLUSTER")?.severity).toBe(
      "LOW"
    );
    expect(byKey.get("CW-206:ATTENDANCE_NSD_FATIGUE_CLUSTER")?.severity).toBe(
      "MEDIUM"
    );
  });

  it("strictly excludes empIsAttendanceTracked=false and separated/non-active employees (Refinement #2)", () => {
    const result = buildDeterministicAnomalyDigest({
      scope: "ALL",
      ouId: null,
      ouScopeLabel: "Company-Wide",
      windowStartDate: WIN_START,
      windowEndDate: WIN_END,
      referenceDateIso: REF_DATE,
      referenceNowIsoUtc: REF_NOW_UTC,
      probationPlans: [
        makeProbationPlan({
          pplId: "ppl-terminated",
          empCode: "CW-TERM",
          empLifecycleStatus: "TERMINATED",
          actualStartDate: "2026-06-01",
          ceilingEndDate: "2026-11-28",
          hasSignedDay1Envelope: false,
        }),
        makeProbationPlan({
          pplId: "ppl-separated",
          empCode: "CW-SEP",
          empLifecycleStatus: "ACTIVE",
          empSeparatedAt: "2026-12-01T00:00:00.000Z",
          actualStartDate: "2026-06-01",
          ceilingEndDate: "2026-11-28",
          hasSignedDay1Envelope: false,
        }),
      ],
      attendanceLogs: [
        makeAttendanceLog({
          attId: "att-exempt",
          empCode: "CW-EXEMPT",
          empIsAttendanceTracked: false,
          clockInAtIso: "2026-12-20T00:00:00.000Z",
          clockOutAtIso: null,
          exceptionFlag: true,
          exceptionStatus: "PENDING",
          overbreakMins: 45,
        }),
        makeAttendanceLog({
          attId: "att-terminated",
          empCode: "CW-TERM",
          empLifecycleStatus: "TERMINATED",
          clockInAtIso: "2026-12-20T00:00:00.000Z",
          clockOutAtIso: null,
        }),
        makeAttendanceLog({
          attId: "att-separated",
          empCode: "CW-SEP",
          empSeparatedAt: "2026-12-10T00:00:00.000Z",
          clockInAtIso: "2026-12-20T00:00:00.000Z",
          clockOutAtIso: null,
        }),
      ],
    });

    expect(result.totalAnomalies).toBe(0);
    expect(result.digest.items).toHaveLength(0);
    expect(result.digest.executiveSummary).toContain("No active probation");
  });

  it("recursively scrubs gov IDs, emails, and phones and locks disclaimer verbatim", () => {
    const dirty = sanitizeAnomalyDigestPayload({
      scope: "ALL",
      ouScopeLabel: "Ops hr@corp.example +63 917 555 0101",
      windowStartDate: WIN_START,
      windowEndDate: WIN_END,
      referenceDateIso: REF_DATE,
      executiveSummary:
        "SSS 34-1234567-8 TIN 123-456-789-000 PHIC 12-123456789-0 HDMF 1234-5678-9012 email test@example.org",
      counts: {
        total: 1,
        high: 1,
        medium: 0,
        low: 0,
        probationCount: 1,
        attendanceCount: 0,
      },
      items: [
        {
          itemId: "item-1",
          domain: "PROBATION",
          signalCode: "PROBATION_DAY150_ESCALATION",
          severity: "HIGH",
          empCode: "CW-999",
          ouName: "Ops 0917-555-0199",
          title: "Flagged 34-1234567-8",
          summary: "Contact worker@corp.example",
          statutoryBasis: "Labor Code Art. 296",
          recommendedHumanAction: "Review TIN 123-456-789-000",
          metrics: { rawRef: "HDMF 1234-5678-9012", days: 155 },
        },
      ],
      advisoryDisclaimer: "Attempted override disclaimer",
      zeroSpiGuarantee: true,
      zeroPiiGuarantee: true,
    });

    const serialized = JSON.stringify(dirty);
    expect(serialized).not.toContain("34-1234567-8");
    expect(serialized).not.toContain("123-456-789-000");
    expect(serialized).not.toContain("12-123456789-0");
    expect(serialized).not.toContain("1234-5678-9012");
    expect(serialized).not.toContain("hr@corp.example");
    expect(serialized).not.toContain("test@example.org");
    expect(serialized).not.toContain("worker@corp.example");
    expect(serialized).not.toContain("917 555 0101");
    expect(serialized).not.toContain("0917-555-0199");
    expect(dirty.advisoryDisclaimer).toBe(ANOMALY_DIGEST_ADVISORY_DISCLAIMER);
  });

  it("produces deterministic SHA-256 fingerprint for identical inputs", () => {
    const input = {
      scope: "ALL" as const,
      ouId: "ou-ops",
      ouScopeLabel: "Operations",
      windowStartDate: WIN_START,
      windowEndDate: WIN_END,
      referenceDateIso: REF_DATE,
      referenceNowIsoUtc: REF_NOW_UTC,
      probationPlans: [makeProbationPlan()],
      attendanceLogs: [makeAttendanceLog()],
    };
    const first = buildDeterministicAnomalyDigest(input);
    const second = buildDeterministicAnomalyDigest(input);
    expect(first.inputFingerprint).toBe(second.inputFingerprint);
  });

  it("rejects SSRF and non-HTTPS endpoints in external_zdr digest adapter", () => {
    for (const badUrl of [
      "http://ai.vendor.example/v1/digest",
      "https://127.0.0.1/v1/digest",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/internal",
    ]) {
      expect(() =>
        createExternalZdrDigestGeneratorForConfig({
          endpoint: badUrl,
          apiKey: "test-zdr-key-placeholder-12345678",
          model: "zdr-digest-v1",
        })
      ).toThrow();
    }
  });
});
