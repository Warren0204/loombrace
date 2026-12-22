import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getExportCsv } from "@/app/api/workspace/performance/cycles/[pcyId]/export/route";
import { PATCH as patchCycleStatus } from "@/app/api/workspace/performance/cycles/[pcyId]/status/route";
import { POST as postCreateCycle } from "@/app/api/workspace/performance/cycles/route";
import { POST as postCreateGoal } from "@/app/api/workspace/performance/goals/route";
import { POST as postAcknowledge } from "@/app/api/workspace/performance/reviews/[prvId]/acknowledge/route";
import { POST as postCalibrate } from "@/app/api/workspace/performance/reviews/[prvId]/calibrate/route";
import { POST as postManagerReview } from "@/app/api/workspace/performance/reviews/[prvId]/manager-review/route";
import { GET as getReviewPreview } from "@/app/api/workspace/performance/reviews/[prvId]/preview/route";
import { POST as postSelfReview } from "@/app/api/workspace/performance/reviews/[prvId]/self-review/route";
import { GET as getPerfState } from "@/app/api/workspace/performance/state/route";
import { getSqlClient } from "@/db";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { auditLogs, outboxJobs } from "@/db/schema/06-probation-compliance";
import {
  performanceCycles,
  performanceGoals,
  performanceReviews,
} from "@/db/schema/09-performance";
import { withTenantContext } from "@/db/tenant-context";
import { computeSha256Hex, getStorageProvider } from "@/lib/providers/storage";
import type { PerformanceWorkspaceStateDto } from "@/modules/performance/service";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-e3-perf-security-test",
    "x-vercel-forwarded-for": "198.51.100.93",
  });
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Phase E Slice E3 — Live PostgreSQL RLS, Immutability, BOLA, Stage Guards & RA 8792 Review Security", () => {
  let fixture: SecurityTestFixture;
  const createdStorageKeys: string[] = [];

  let tenantBCycleId = "";
  let tenantBGoalId = "";
  let tenantBReviewId = "";

  let cycle5Id = "";
  let cycle3Id = "";
  let drGoal1Id = "";
  let drGoal2Id = "";
  let peerGoalId = "";
  let drReviewId = "";
  let peerReviewId = "";
  let finReviewId = "";
  let hrbpReviewId = "";
  let drScale3ReviewId = "";
  let drScale3GoalId = "";
  let archivedDocId = "";
  let archivedSha256 = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    tenantBCycleId = randomUUID();
    tenantBGoalId = randomUUID();
    tenantBReviewId = randomUUID();

    await withTenantContext(fixture.tenantB.orgId, async (tx) => {
      await tx.insert(performanceCycles).values({
        pcyId: tenantBCycleId,
        pcyOrgId: fixture.tenantB.orgId,
        pcyCode: "TB-2026-ANNUAL",
        pcyTitle: "Tenant B Confidential Performance Cycle",
        pcyKind: "ANNUAL",
        pcyPeriodStartDate: "2026-01-01",
        pcyPeriodEndDate: "2026-12-31",
        pcySelfReviewDueDate: "2026-12-05",
        pcyManagerReviewDueDate: "2026-12-12",
        pcyCalibrationDueDate: "2026-12-20",
        pcyStatus: "CALIBRATION",
      });
      await tx.insert(performanceGoals).values({
        pglId: tenantBGoalId,
        pglOrgId: fixture.tenantB.orgId,
        pglPcyId: tenantBCycleId,
        pglEmpId: fixture.tenantB.targetEmpId,
        pglOuId: fixture.tenantB.hqOuId,
        pglKind: "OKR",
        pglTitle: "Tenant B Secret OKR",
        pglWeightPct: 100,
      });
      await tx.insert(performanceReviews).values({
        prvId: tenantBReviewId,
        prvOrgId: fixture.tenantB.orgId,
        prvPcyId: tenantBCycleId,
        prvEmpId: fixture.tenantB.targetEmpId,
        prvOuId: fixture.tenantB.hqOuId,
        prvStatus: "NOT_STARTED",
      });
    });
  });

  afterAll(async () => {
    const storage = getStorageProvider();
    for (const key of createdStorageKeys) {
      await storage.deleteStoredObject(key).catch(() => {});
    }
    await teardownSecurityTestFixture(fixture);
  });

  it("enforces cross-tenant RLS isolation across all 3 performance tables under loombrace_app", async () => {
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const cycles = await tx
        .select()
        .from(performanceCycles)
        .where(eq(performanceCycles.pcyId, tenantBCycleId));
      const goals = await tx
        .select()
        .from(performanceGoals)
        .where(eq(performanceGoals.pglId, tenantBGoalId));
      const reviews = await tx
        .select()
        .from(performanceReviews)
        .where(eq(performanceReviews.prvId, tenantBReviewId));

      expect(cycles).toHaveLength(0);
      expect(goals).toHaveLength(0);
      expect(reviews).toHaveLength(0);
    });
  });

  it("enforces role boundaries on performance APIs (PRE_BOARDING, EMPLOYEE, PEOPLE_MANAGER, un-MFA admin, Scoped HRBP)", async () => {
    const preRes = await getPerfState(
      makeRequest("/api/workspace/performance/state?view=me", {
        cookie: fixture.tenantA.preBoardingUser.cookieHeader,
      })
    );
    expect(preRes.status).toBe(403);
    expect(((await preRes.json()) as { code?: string }).code).toBe(
      "403_PRE_BOARDING_SANDBOX_ISOLATED"
    );

    const mgrHrRes = await getPerfState(
      makeRequest("/api/workspace/performance/state?view=hr", {
        cookie: fixture.tenantA.peopleManager.cookieHeader,
      })
    );
    expect(mgrHrRes.status).toBe(403);

    const empHrRes = await getPerfState(
      makeRequest("/api/workspace/performance/state?view=hr", {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      })
    );
    expect(empHrRes.status).toBe(403);

    const unMfaRes = await getPerfState(
      makeRequest("/api/workspace/performance/state?view=hr", {
        cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
      })
    );
    expect(unMfaRes.status).toBe(403);
    expect(((await unMfaRes.json()) as { code?: string }).code).toBe(
      "403_AAL2_MFA_REQUIRED"
    );

    // Scoped HRBP blocked from creating org-wide cycle
    const hrbpCreateRes = await postCreateCycle(
      makeRequest("/api/workspace/performance/cycles", {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          code: "HRBP-BLOCKED",
          title: "Unauthorized Scoped Cycle",
          kind: "ANNUAL",
          periodStartDate: "2026-01-01",
          periodEndDate: "2026-12-31",
          selfReviewDueDate: "2026-12-01",
          managerReviewDueDate: "2026-12-10",
          calibrationDueDate: "2026-12-20",
        },
      })
    );
    expect(hrbpCreateRes.status).toBe(403);
    expect(((await hrbpCreateRes.json()) as { code?: string }).code).toBe(
      "403_GLOBAL_PERFORMANCE_ADMIN_REQUIRED"
    );
  });

  it("runs full lifecycle with BOLA defense, dynamic 3-pt ceiling, anti-self-approval, closed-cycle RA 8792 ack & R2 PDF", async () => {
    // 1. Global Owner creates 5-point cycle (enrolls active Tenant A staff)
    const create5Res = await postCreateCycle(
      makeRequest("/api/workspace/performance/cycles", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          code: `E3-5PT-${fixture.runTag}`,
          title: "E3 Live 5-Point Cycle",
          kind: "ANNUAL",
          periodStartDate: "2026-01-01",
          periodEndDate: "2026-12-31",
          selfReviewDueDate: "2026-12-05",
          managerReviewDueDate: "2026-12-12",
          calibrationDueDate: "2026-12-20",
          initialStatus: "GOAL_SETTING",
          ratingScaleMax: 5,
          requireWeightSum100: true,
        },
      })
    );
    expect(create5Res.status).toBe(201);
    const create5Body = (await create5Res.json()) as { cycle: { pcyId: string } };
    cycle5Id = create5Body.cycle.pcyId;

    // Fetch reviews from HR state to locate review IDs
    const hrStateRes = await getPerfState(
      makeRequest(`/api/workspace/performance/state?view=hr&cycleId=${cycle5Id}`, {
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      })
    );
    expect(hrStateRes.status).toBe(200);
    const hrState = (await hrStateRes.json()) as PerformanceWorkspaceStateDto;
    drReviewId = hrState.reviews.find((r) => r.prvEmpId === fixture.tenantA.directReportEmp.empId)!.prvId;
    peerReviewId = hrState.reviews.find((r) => r.prvEmpId === fixture.tenantA.sameOuPeerEmp.empId)!.prvId;
    finReviewId = hrState.reviews.find((r) => r.prvEmpId === fixture.tenantA.financeEmp.empId)!.prvId;
    hrbpReviewId = hrState.reviews.find((r) => r.prvEmpId === fixture.tenantA.scopedHrbp.empId)!.prvId;

    // Scoped HRBP state strictly excludes Finance OU employee review
    const scopedStateRes = await getPerfState(
      makeRequest(`/api/workspace/performance/state?view=hr&cycleId=${cycle5Id}`, {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      })
    );
    expect(scopedStateRes.status).toBe(200);
    const scopedState = (await scopedStateRes.json()) as PerformanceWorkspaceStateDto;
    expect(
      scopedState.reviews.some((r) => r.prvEmpId === fixture.tenantA.financeEmp.empId)
    ).toBe(false);

    // PEOPLE_MANAGER blocked from same-OU non-report goal creation (403_OUT_OF_REPORTING_TREE)
    const nonReportGoalRes = await postCreateGoal(
      makeRequest("/api/workspace/performance/goals", {
        method: "POST",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: {
          pcyId: cycle5Id,
          empId: fixture.tenantA.sameOuPeerEmp.empId,
          kind: "OKR",
          title: "Unauthorized Peer Goal",
          weightPct: 100,
        },
      })
    );
    expect(nonReportGoalRes.status).toBe(403);
    expect(((await nonReportGoalRes.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_REPORTING_TREE"
    );

    // Add 60% + 40% goals for Direct Report and 100% goal for Same-OU Peer
    const g1Res = await postCreateGoal(
      makeRequest("/api/workspace/performance/goals", {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          pcyId: cycle5Id,
          kind: "OKR",
          title: "Maintain SLA >= 97%",
          weightPct: 60,
          progressPct: 90,
        },
      })
    );
    expect(g1Res.status).toBe(201);
    drGoal1Id = ((await g1Res.json()) as { goal: { pglId: string } }).goal.pglId;

    const g2Res = await postCreateGoal(
      makeRequest("/api/workspace/performance/goals", {
        method: "POST",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: {
          pcyId: cycle5Id,
          empId: fixture.tenantA.directReportEmp.empId,
          kind: "KPI",
          title: "Zero Compliance Exceptions",
          weightPct: 40,
          progressPct: 100,
        },
      })
    );
    expect(g2Res.status).toBe(201);
    drGoal2Id = ((await g2Res.json()) as { goal: { pglId: string } }).goal.pglId;

    const peerGoalRes = await postCreateGoal(
      makeRequest("/api/workspace/performance/goals", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          pcyId: cycle5Id,
          empId: fixture.tenantA.sameOuPeerEmp.empId,
          kind: "OKR",
          title: "Peer Only Objective",
          weightPct: 100,
        },
      })
    );
    expect(peerGoalRes.status).toBe(201);
    peerGoalId = ((await peerGoalRes.json()) as { goal: { pglId: string } }).goal.pglId;

    // Advance GOAL_SETTING -> SELF_REVIEW
    const advSelfRes = await patchCycleStatus(
      makeRequest(`/api/workspace/performance/cycles/${cycle5Id}/status`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { status: "SELF_REVIEW" },
      }),
      { params: Promise.resolve({ pcyId: cycle5Id }) }
    );
    expect(advSelfRes.status).toBe(200);

    // Precision Check #2: BOLA probe submitting peer's pglId inside own self-review -> 403
    const bolaRes = await postSelfReview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/self-review`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          selfSummary: "Trying to score another employee goal.",
          scores: [
            { pglId: drGoal1Id, scoreX100: 450 },
            { pglId: peerGoalId, scoreX100: 400 },
          ],
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(bolaRes.status).toBe(403);
    expect(((await bolaRes.json()) as { code?: string }).code).toBe(
      "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN"
    );

    // Precision Check #2: Incomplete active goals rejected -> 422_INCOMPLETE_GOAL_SCORES
    const incompleteRes = await postSelfReview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/self-review`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          selfSummary: "Missing second active goal score.",
          scores: [{ pglId: drGoal1Id, scoreX100: 450 }],
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(incompleteRes.status).toBe(422);
    expect(((await incompleteRes.json()) as { code?: string }).code).toBe(
      "422_INCOMPLETE_GOAL_SCORES"
    );

    // Valid self-review submission -> (450*60 + 400*40)/100 = 430
    const selfOkRes = await postSelfReview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/self-review`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          selfSummary: "Delivered SLA targets and clean compliance logs.",
          scores: [
            { pglId: drGoal1Id, scoreX100: 450, progressPct: 95 },
            { pglId: drGoal2Id, scoreX100: 400, progressPct: 100 },
          ],
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(selfOkRes.status).toBe(200);
    expect(((await selfOkRes.json()) as { selfWeightedScoreX100: number }).selfWeightedScoreX100).toBe(430);

    // Advance SELF_REVIEW -> MANAGER_REVIEW
    const advMgrRes = await patchCycleStatus(
      makeRequest(`/api/workspace/performance/cycles/${cycle5Id}/status`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { status: "MANAGER_REVIEW" },
      }),
      { params: Promise.resolve({ pcyId: cycle5Id }) }
    );
    expect(advMgrRes.status).toBe(200);

    // Anti-Self-Approval on manager review (403_SELF_APPROVAL_BLOCKED)
    const selfMgrRes = await postManagerReview(
      makeRequest(`/api/workspace/performance/reviews/${hrbpReviewId}/manager-review`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          managerSummary: "Trying to review myself.",
          managerStrengths: "Everything.",
          managerGrowthAreas: "None.",
          scores: [{ pglId: drGoal1Id, scoreX100: 500 }],
        },
      }),
      { params: Promise.resolve({ prvId: hrbpReviewId }) }
    );
    expect(selfMgrRes.status).toBe(403);
    expect(((await selfMgrRes.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    // PEOPLE_MANAGER blocked from same-OU non-report manager review (403_OUT_OF_REPORTING_TREE)
    const peerMgrRes = await postManagerReview(
      makeRequest(`/api/workspace/performance/reviews/${peerReviewId}/manager-review`, {
        method: "POST",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: {
          managerSummary: "Cross-tree probe.",
          managerStrengths: "Good.",
          managerGrowthAreas: "Keep growing.",
          scores: [{ pglId: peerGoalId, scoreX100: 400 }],
        },
      }),
      { params: Promise.resolve({ prvId: peerReviewId }) }
    );
    expect(peerMgrRes.status).toBe(403);
    expect(((await peerMgrRes.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_REPORTING_TREE"
    );

    // Advance MANAGER_REVIEW -> CALIBRATION (Precision Check #4: manager-review allowed during CALIBRATION too!)
    const advCalRes = await patchCycleStatus(
      makeRequest(`/api/workspace/performance/cycles/${cycle5Id}/status`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { status: "CALIBRATION" },
      }),
      { params: Promise.resolve({ pcyId: cycle5Id }) }
    );
    expect(advCalRes.status).toBe(200);

    // Manager review during CALIBRATION succeeds -> (460*60 + 440*40)/100 = 452 (EXCEEDS_EXPECTATIONS)
    const mgrOkRes = await postManagerReview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/manager-review`, {
        method: "POST",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: {
          managerSummary: "Exceeded all SLA metrics and kept zero audit findings.",
          managerStrengths: "Reliable escalation triage.",
          managerGrowthAreas: "Mentor peers on shift handoffs.",
          scores: [
            { pglId: drGoal1Id, scoreX100: 460 },
            { pglId: drGoal2Id, scoreX100: 440 },
          ],
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(mgrOkRes.status).toBe(200);
    const mgrBody = (await mgrOkRes.json()) as {
      managerWeightedScoreX100: number;
      managerRatingBand: string;
    };
    expect(mgrBody.managerWeightedScoreX100).toBe(452);
    expect(mgrBody.managerRatingBand).toBe("EXCEEDS_EXPECTATIONS");

    // Scoped HRBP blocked from calibrating Finance OU review (403_OUT_OF_OU_SCOPE)
    const finCalRes = await postCalibrate(
      makeRequest(`/api/workspace/performance/reviews/${finReviewId}/calibrate`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          calibratedScoreX100: 420,
          calibrationNotes: "Out of OU scope probe.",
        },
      }),
      { params: Promise.resolve({ prvId: finReviewId }) }
    );
    expect(finCalRes.status).toBe(403);
    expect(((await finCalRes.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_OU_SCOPE"
    );

    // Anti-Self-Approval on HR calibration (403_SELF_APPROVAL_BLOCKED)
    const selfCalRes = await postCalibrate(
      makeRequest(`/api/workspace/performance/reviews/${hrbpReviewId}/calibrate`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          calibratedScoreX100: 500,
          calibrationNotes: "Self-calibration attempt.",
        },
      }),
      { params: Promise.resolve({ prvId: hrbpReviewId }) }
    );
    expect(selfCalRes.status).toBe(403);
    expect(((await selfCalRes.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    // Preview blocked prior to acknowledgment (403_REVIEW_NOT_ACKNOWLEDGED)
    const preAckPreview = await getReviewPreview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/preview`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(preAckPreview.status).toBe(403);
    expect(((await preAckPreview.json()) as { code?: string }).code).toBe(
      "403_REVIEW_NOT_ACKNOWLEDGED"
    );

    // Scoped HRBP calibrates Operations Direct Report -> LOCKS review + enqueues non-PII outbox
    const calOkRes = await postCalibrate(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/calibrate`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          calibratedScoreX100: 455,
          calibrationNotes: "Cohort calibrated above Ops benchmark.",
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(calOkRes.status).toBe(200);

    // Verify non-PII outbox job (zero scores/ratings/notes leaked in payload!)
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [job] = await tx
        .select()
        .from(outboxJobs)
        .where(
          and(
            eq(outboxJobs.obxOrgId, fixture.tenantA.orgId),
            eq(outboxJobs.obxJobType, "PERFORMANCE_REVIEW_READY_NOTICE")
          )
        )
        .limit(1);
      expect(job).toBeDefined();
      const serialized = JSON.stringify(job!.obxPayloadJson);
      expect(serialized).not.toContain("455");
      expect(serialized).not.toContain("4.55");
      expect(serialized).not.toContain("EXCEEDS_EXPECTATIONS");
      expect(serialized).not.toContain("Cohort calibrated");
    });

    // Precision Check #3: Immutability trigger blocks tampering with locked calibration & prv_created_at
    const rawSql = getSqlClient();
    const SENTINEL = Symbol("rollback");

    let tamperScoreErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`UPDATE public.performance_reviews SET prv_calibrated_score_x100 = 100 WHERE prv_id = ${drReviewId}::uuid`;
        throw SENTINEL;
      });
    } catch (e) {
      tamperScoreErr = e;
    }
    expect(tamperScoreErr).not.toBe(SENTINEL);
    expect(extractPgError(tamperScoreErr).code).toBe("42501");
    expect(extractPgError(tamperScoreErr).message).toContain(
      "405_PERFORMANCE_REVIEW_IMMUTABLE"
    );

    let tamperCreatedErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`
          UPDATE public.performance_reviews
          SET prv_status = 'ACKNOWLEDGED',
              prv_created_at = now() - interval '10 days',
              prv_ack_consent_checked = true,
              prv_ack_typed_name = 'Tamper Test',
              prv_acknowledged_at = now(),
              prv_archived_doc_id = ${fixture.tenantA.opsPemeDocId}::uuid,
              prv_archived_pdf_sha256 = repeat('a', 64)
          WHERE prv_id = ${drReviewId}::uuid
        `;
        throw SENTINEL;
      });
    } catch (e) {
      tamperCreatedErr = e;
    }
    expect(tamperCreatedErr).not.toBe(SENTINEL);
    expect(extractPgError(tamperCreatedErr).code).toBe("42501");
    expect(extractPgError(tamperCreatedErr).message).toContain(
      "405_PERFORMANCE_REVIEW_IMMUTABLE"
    );

    let delLockedErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`DELETE FROM public.performance_reviews WHERE prv_id = ${drReviewId}::uuid`;
        throw SENTINEL;
      });
    } catch (e) {
      delLockedErr = e;
    }
    expect(delLockedErr).not.toBe(SENTINEL);
    expect(extractPgError(delLockedErr).code).toBe("42501");

    // Close cycle BEFORE employee acknowledges (Precision Check #4: ack MUST still succeed!)
    const closeRes = await patchCycleStatus(
      makeRequest(`/api/workspace/performance/cycles/${cycle5Id}/status`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { status: "CLOSED" },
      }),
      { params: Promise.resolve({ pcyId: cycle5Id }) }
    );
    expect(closeRes.status).toBe(200);

    // Unchecked consent blocked (422_CONSENT_REQUIRED)
    const noConsentRes = await postAcknowledge(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/acknowledge`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          consentChecked: false,
          typedLegalName: "Test Direct Report A",
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(noConsentRes.status).toBe(422);
    expect(((await noConsentRes.json()) as { code?: string }).code).toBe(
      "422_CONSENT_REQUIRED"
    );

    // Valid RA 8792 acknowledgment AFTER cycle CLOSED -> archives real R2 %PDF-1.4
    const ackOkRes = await postAcknowledge(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/acknowledge`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          consentChecked: true,
          typedLegalName: "Test Direct Report A",
          employeeComment: "Received and acknowledged.",
        },
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(ackOkRes.status).toBe(200);
    const ackBody = (await ackOkRes.json()) as {
      archivedDocId: string;
      archivedPdfSha256: string;
    };
    archivedDocId = ackBody.archivedDocId;
    archivedSha256 = ackBody.archivedPdfSha256;

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [doc] = await tx
        .select()
        .from(employeeDocuments)
        .where(eq(employeeDocuments.docId, archivedDocId))
        .limit(1);
      expect(doc).toBeDefined();
      expect(doc!.docCategory).toBe("PERFORMANCE_REVIEW");
      expect(doc!.docRetentionClass).toBe("CIVIL_CONTRACT_4Y");
      expect(doc!.docAvScanStatus).toBe("CLEAN");
      expect(doc!.docIsHealthSpi).toBe(false);
      if (doc!.docStorageObjectKey) {
        createdStorageKeys.push(doc!.docStorageObjectKey);
      }
    });

    // RAM-only PDF preview returns valid %PDF-1.4 matching exact SHA-256
    const previewRes = await getReviewPreview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/preview`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("content-type")).toBe("application/pdf");
    expect(previewRes.headers.get("cache-control")).toContain("no-store");
    expect(previewRes.headers.get("x-content-type-options")).toBe("nosniff");
    const pdfBuf = Buffer.from(await previewRes.arrayBuffer());
    expect(pdfBuf.toString("latin1").startsWith("%PDF-1.4\n")).toBe(true);
    expect(computeSha256Hex(pdfBuf)).toBe(archivedSha256);

    // Cross-employee preview blocked (403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN)
    const crossPreview = await getReviewPreview(
      makeRequest(`/api/workspace/performance/reviews/${drReviewId}/preview`, {
        cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
      }),
      { params: Promise.resolve({ prvId: drReviewId }) }
    );
    expect(crossPreview.status).toBe(403);
    expect(((await crossPreview.json()) as { code?: string }).code).toBe(
      "403_CROSS_EMPLOYEE_PERFORMANCE_FORBIDDEN"
    );

    // Precision Check #1: ON DELETE RESTRICT portability (PG 16: 23503, PG 18: 23001)
    // and ACKNOWLEDGED immutability (405_PERFORMANCE_REVIEW_IMMUTABLE)
    let ackUpdateErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`UPDATE public.performance_reviews SET prv_ack_employee_comment = 'tamper' WHERE prv_id = ${drReviewId}::uuid`;
        throw SENTINEL;
      });
    } catch (e) {
      ackUpdateErr = e;
    }
    expect(ackUpdateErr).not.toBe(SENTINEL);
    expect(extractPgError(ackUpdateErr).code).toBe("42501");

    let restrictDocErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`DELETE FROM public.employee_documents WHERE doc_id = ${archivedDocId}::uuid`;
        throw SENTINEL;
      });
    } catch (e) {
      restrictDocErr = e;
    }
    expect(restrictDocErr).not.toBe(SENTINEL);
    expect(["23001", "23503"]).toContain(extractPgError(restrictDocErr).code);

    let restrictCycleErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`DELETE FROM public.performance_cycles WHERE pcy_id = ${cycle5Id}::uuid`;
        throw SENTINEL;
      });
    } catch (e) {
      restrictCycleErr = e;
    }
    expect(restrictCycleErr).not.toBe(SENTINEL);
    expect(["23001", "23503"]).toContain(extractPgError(restrictCycleErr).code);

    // Calibration CSV export scoped to Ops for Scoped HRBP (Finance excluded)
    const csvRes = await getExportCsv(
      makeRequest(`/api/workspace/performance/cycles/${cycle5Id}/export`, {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      }),
      { params: Promise.resolve({ pcyId: cycle5Id }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("SECA-006");
    expect(csvText).not.toContain("SECA-008");
    expect(csvText).toContain(archivedSha256);

    // Dynamic 3-point cycle ceiling check (Precision Check #2: reject 350 on 3-pt cycle!)
    const create3Res = await postCreateCycle(
      makeRequest("/api/workspace/performance/cycles", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          code: `E3-3PT-${fixture.runTag}`,
          title: "E3 Live 3-Point Cycle",
          kind: "QUARTERLY",
          periodStartDate: "2026-07-01",
          periodEndDate: "2026-09-30",
          selfReviewDueDate: "2026-09-15",
          managerReviewDueDate: "2026-09-22",
          calibrationDueDate: "2026-09-28",
          initialStatus: "GOAL_SETTING",
          ratingScaleMax: 3,
          requireWeightSum100: true,
        },
      })
    );
    expect(create3Res.status).toBe(201);
    cycle3Id = ((await create3Res.json()) as { cycle: { pcyId: string } }).cycle.pcyId;

    const g3Res = await postCreateGoal(
      makeRequest("/api/workspace/performance/goals", {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          pcyId: cycle3Id,
          kind: "OKR",
          title: "Quarterly 3-Point OKR",
          weightPct: 100,
        },
      })
    );
    expect(g3Res.status).toBe(201);
    drScale3GoalId = ((await g3Res.json()) as { goal: { pglId: string } }).goal.pglId;

    await patchCycleStatus(
      makeRequest(`/api/workspace/performance/cycles/${cycle3Id}/status`, {
        method: "PATCH",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { status: "SELF_REVIEW" },
      }),
      { params: Promise.resolve({ pcyId: cycle3Id }) }
    );

    const state3Res = await getPerfState(
      makeRequest(`/api/workspace/performance/state?view=me&cycleId=${cycle3Id}`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      })
    );
    const state3 = (await state3Res.json()) as PerformanceWorkspaceStateDto;
    drScale3ReviewId = state3.reviews.find((r) => r.prvPcyId === cycle3Id)!.prvId;

    const overCeilingRes = await postSelfReview(
      makeRequest(`/api/workspace/performance/reviews/${drScale3ReviewId}/self-review`, {
        method: "POST",
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
        body: {
          selfSummary: "Exceeding 3-point scale ceiling.",
          scores: [{ pglId: drScale3GoalId, scoreX100: 350 }],
        },
      }),
      { params: Promise.resolve({ prvId: drScale3ReviewId }) }
    );
    expect(overCeilingRes.status).toBe(422);
    expect(((await overCeilingRes.json()) as { code?: string }).code).toBe(
      "422_SCORE_OUT_OF_SCALE_BOUNDS"
    );

    // Verify audit trail recorded lifecycle events
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const audits = await tx
        .select({ action: auditLogs.audAction })
        .from(auditLogs)
        .where(eq(auditLogs.audOrgId, fixture.tenantA.orgId));
      const actions = new Set(audits.map((a) => a.action));
      expect(actions.has("PERFORMANCE_CYCLE_CREATED")).toBe(true);
      expect(actions.has("PERFORMANCE_REVIEW_CALIBRATED")).toBe(true);
      expect(actions.has("PERFORMANCE_REVIEW_ACKNOWLEDGED")).toBe(true);
      expect(actions.has("PERFORMANCE_REVIEW_PDF_VIEWED")).toBe(true);
      expect(actions.has("PERFORMANCE_CALIBRATION_CSV_EXPORTED")).toBe(true);
    });
  }, 120_000);
});
