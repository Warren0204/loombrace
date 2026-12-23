import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postDecideDigest } from "@/app/api/workspace/ai/digests/[aidId]/decision/route";
import { POST as postGenerateDigest } from "@/app/api/workspace/ai/digests/generate/route";
import { GET as getDigests } from "@/app/api/workspace/ai/digests/route";
import { GET as getAiGovernance } from "@/app/api/workspace/ai/governance/route";
import { POST as postAiPiaRevoke } from "@/app/api/workspace/ai/pia/revoke/route";
import { POST as postAiPia } from "@/app/api/workspace/ai/pia/route";
import { db } from "@/db";
import {
  organizationEntitlements,
  organizations,
} from "@/db/schema/02-tenant-billing";
import { employees } from "@/db/schema/03-identity-org";
import { attendanceLogs, breakLogs } from "@/db/schema/05-attendance";
import {
  auditLogs,
  employeeEvaluations,
  outboxJobs,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import {
  aiAnomalyDigests,
  aiPiaAttestations,
} from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import { ANOMALY_DIGEST_ADVISORY_DISCLAIMER } from "@/lib/workspace/ai-anomaly-digest";
import { runExpiredTrialArchivePurge } from "@/modules/billing/entitlements";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeReq(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-d3-ai-digest-security-test",
    "x-vercel-forwarded-for": "198.51.100.133",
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

function isoDaysAgo(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}

describe("Phase D Slice D3 — Governed Probation & Attendance Anomaly Digests (ANOMALY_DIGEST)", () => {
  let fixture: SecurityTestFixture;
  let nonDigestPiaId = "";
  let allScopePiaId = "";
  let companyDigestId = "";
  let opsDigestId = "";
  let dismissedDigestId = "";
  let terminatedEmpId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      // Seed an active probationary anomaly (unsigned Day-1 + overdue milestone + Day 185+)
      const pplId = randomUUID();
      await tx.insert(probationPlans).values({
        pplId,
        pplOrgId: fixture.tenantA.orgId,
        pplEmpId: fixture.tenantA.directReportEmp.empId!,
        pplOuId: fixture.tenantA.opsOuId,
        pplActualStartDate: isoDaysAgo(185),
        pplCeilingDays: 180,
        pplCeilingEndDate: isoDaysAgo(5),
        pplLockedCriteriaJson: { rubric: [] },
        pplLockedCriteriaSha256: "d".repeat(64),
        pplSignedEsgId: null,
        pplFinalOutcome: null,
      });

      await tx.insert(employeeEvaluations).values({
        evlId: randomUUID(),
        evlOrgId: fixture.tenantA.orgId,
        evlPplId: pplId,
        evlEmpId: fixture.tenantA.directReportEmp.empId!,
        evlDayOffset: 150,
        evlDueDate: isoDaysAgo(35),
        evlMilestoneType: "FORMAL_EVALUATION",
        evlTitle: "Day 150 Formal Evaluation",
      });

      // Seed active tracked Ops employee overbreak cluster (3 events >= 30m) + unclosed shift > 14h
      for (let i = 1; i <= 3; i += 1) {
        const attId = randomUUID();
        const shiftDate = isoDaysAgo(i + 1);
        const startAt = new Date(Date.now() - (i + 1) * 86_400_000);
        const endAt = new Date(startAt.getTime() + 9 * 3_600_000);
        await tx.insert(attendanceLogs).values({
          attId,
          attOrgId: fixture.tenantA.orgId,
          attEmpId: fixture.tenantA.sameOuPeerEmp.empId!,
          attOuId: fixture.tenantA.opsOuId,
          attShiftDate: shiftDate,
          attPresenceStatus: "OFF_SHIFT",
          attClockInAt: startAt,
          attClockOutAt: endAt,
          attNsdPayableMins: 0,
          attOverbreakMins: 12,
          attIdempotencyKey: `d3-ob-${i}-${randomUUID()}`,
        });
        await tx.insert(breakLogs).values({
          brkId: randomUUID(),
          brkOrgId: fixture.tenantA.orgId,
          brkAttId: attId,
          brkEmpId: fixture.tenantA.sameOuPeerEmp.empId!,
          brkType: "SHORT_BREAK_PAID",
          brkIsPaid: true,
          brkPlannedDurationMins: 15,
          brkStartedAt: new Date(startAt.getTime() + 2 * 3_600_000),
          brkEndedAt: new Date(startAt.getTime() + 2 * 3_600_000 + 27 * 60_000),
          brkOverbreakMins: 12,
        });
      }

      // Unclosed shift > 14h on active tracked Ops employee
      await tx.insert(attendanceLogs).values({
        attId: randomUUID(),
        attOrgId: fixture.tenantA.orgId,
        attEmpId: fixture.tenantA.directReportEmp.empId!,
        attOuId: fixture.tenantA.opsOuId,
        attShiftDate: isoDaysAgo(1),
        attPresenceStatus: "WORKING",
        attClockInAt: new Date(Date.now() - 20 * 3_600_000),
        attClockOutAt: null,
        attIdempotencyKey: `d3-open-${randomUUID()}`,
      });

      // Refinement #2: Attendance log on Finance ORG_OWNER (empIsAttendanceTracked = false) — MUST be excluded
      await tx.insert(attendanceLogs).values({
        attId: randomUUID(),
        attOrgId: fixture.tenantA.orgId,
        attEmpId: fixture.tenantA.orgOwner.empId!,
        attOuId: fixture.tenantA.finOuId,
        attShiftDate: isoDaysAgo(1),
        attPresenceStatus: "WORKING",
        attClockInAt: new Date(Date.now() - 22 * 3_600_000),
        attClockOutAt: null,
        attOverbreakMins: 45,
        attIdempotencyKey: `d3-exempt-${randomUUID()}`,
      });

      // Refinement #2: Terminated employee in Ops with overdue probation & unclosed shift — MUST be excluded
      terminatedEmpId = randomUUID();
      await tx.insert(employees).values({
        empId: terminatedEmpId,
        empOrgId: fixture.tenantA.orgId,
        empOuId: fixture.tenantA.opsOuId,
        empCode: "SECA-TERM-99",
        empLegalFullName: "Terminated Test Subject",
        empJobTitle: "Former Associate",
        empEmploymentType: "PROBATIONARY",
        empLifecycleStatus: "TERMINATED",
        empIsAttendanceTracked: true,
        empSeparatedAt: new Date(Date.now() - 5 * 86_400_000),
      });
      await tx.insert(probationPlans).values({
        pplId: randomUUID(),
        pplOrgId: fixture.tenantA.orgId,
        pplEmpId: terminatedEmpId,
        pplOuId: fixture.tenantA.opsOuId,
        pplActualStartDate: isoDaysAgo(200),
        pplCeilingDays: 180,
        pplCeilingEndDate: isoDaysAgo(20),
        pplLockedCriteriaJson: { rubric: [] },
        pplLockedCriteriaSha256: "e".repeat(64),
        pplSignedEsgId: null,
      });
      await tx.insert(attendanceLogs).values({
        attId: randomUUID(),
        attOrgId: fixture.tenantA.orgId,
        attEmpId: terminatedEmpId,
        attOuId: fixture.tenantA.opsOuId,
        attShiftDate: isoDaysAgo(2),
        attPresenceStatus: "WORKING",
        attClockInAt: new Date(Date.now() - 30 * 3_600_000),
        attClockOutAt: null,
        attIdempotencyKey: `d3-term-${randomUUID()}`,
      });
    });
  });

  afterAll(async () => {
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  });

  describe("D3-01: Default-Off Guards, DB Trigger Enforcement & Cross-Scope Bypass Blocks", () => {
    it("blocks default-off API and raw SQL INSERT with 403_AI_FEATURES_DISABLED", async () => {
      const offRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "ALL", windowDays: 14 },
        })
      );
      expect(offRes.status).toBe(403);
      expect(((await offRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      let triggerErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiAnomalyDigests).values({
            aidOrgId: fixture.tenantA.orgId,
            aidPiaId: randomUUID(),
            aidOuId: null,
            aidScope: "ALL",
            aidWindowStartDate: isoDaysAgo(13),
            aidWindowEndDate: isoDaysAgo(0),
            aidProviderMode: "deterministic",
            aidModelIdentifier: "test-model",
            aidInputFingerprint: "a".repeat(64),
            aidTotalAnomalies: 0,
            aidHighSeverityCount: 0,
            aidDigestJson: {
              scope: "ALL",
              ouScopeLabel: "Test",
              windowStartDate: isoDaysAgo(13),
              windowEndDate: isoDaysAgo(0),
              referenceDateIso: isoDaysAgo(0),
              executiveSummary: "Test",
              counts: {
                total: 0,
                high: 0,
                medium: 0,
                low: 0,
                probationCount: 0,
                attendanceCount: 0,
              },
              items: [],
              advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
              zeroSpiGuarantee: true,
              zeroPiiGuarantee: true,
            },
            aidRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(triggerErr).not.toBeNull();
      const pg = extractPgError(triggerErr);
      expect(pg.code).toBe("42501");
      expect(pg.message).toContain("403_AI_FEATURES_DISABLED");
    });

    it("blocks ANOMALY_DIGEST when active PIA covers only DOC_OCR_BLUR + COMPLIANCE_EXPLAINER, then atomically supersedes", async () => {
      const piaRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D3-NO-DIGEST",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR", "COMPLIANCE_EXPLAINER"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(piaRes.status).toBe(201);
      nonDigestPiaId = ((await piaRes.json()) as { pia: { piaId: string } }).pia
        .piaId;

      // API generate blocked 403_AI_PIA_SCOPE_REQUIRED
      const wrongScopeRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "ALL", windowDays: 14 },
        })
      );
      expect(wrongScopeRes.status).toBe(403);
      expect(((await wrongScopeRes.json()) as { code: string }).code).toBe(
        "403_AI_PIA_SCOPE_REQUIRED"
      );

      // Direct SQL INSERT with non-digest PIA blocked by trg_ai_anomaly_digests_guard
      let scopeErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiAnomalyDigests).values({
            aidOrgId: fixture.tenantA.orgId,
            aidPiaId: nonDigestPiaId,
            aidOuId: null,
            aidScope: "ALL",
            aidWindowStartDate: isoDaysAgo(13),
            aidWindowEndDate: isoDaysAgo(0),
            aidProviderMode: "deterministic",
            aidModelIdentifier: "test-model",
            aidInputFingerprint: "b".repeat(64),
            aidTotalAnomalies: 0,
            aidHighSeverityCount: 0,
            aidDigestJson: {
              scope: "ALL",
              ouScopeLabel: "Test",
              windowStartDate: isoDaysAgo(13),
              windowEndDate: isoDaysAgo(0),
              referenceDateIso: isoDaysAgo(0),
              executiveSummary: "Test",
              counts: {
                total: 0,
                high: 0,
                medium: 0,
                low: 0,
                probationCount: 0,
                attendanceCount: 0,
              },
              items: [],
              advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
              zeroSpiGuarantee: true,
              zeroPiiGuarantee: true,
            },
            aidRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        scopeErr = err;
      }
      expect(scopeErr).not.toBeNull();
      expect(extractPgError(scopeErr).code).toBe("42501");
      expect(extractPgError(scopeErr).message).toContain(
        "403_AI_PIA_SCOPE_REQUIRED"
      );

      // Atomically supersede to include ANOMALY_DIGEST
      const allRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D3-ALL-SCOPES",
            piaDpoName: "Test Global Admin A",
            enabledScopes: [
              "DOC_OCR_BLUR",
              "COMPLIANCE_EXPLAINER",
              "ANOMALY_DIGEST",
            ],
            supersedeActivePia: true,
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(allRes.status).toBe(201);
      allScopePiaId = ((await allRes.json()) as { pia: { piaId: string } }).pia
        .piaId;

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [prior] = await tx
          .select()
          .from(aiPiaAttestations)
          .where(eq(aiPiaAttestations.piaId, nonDigestPiaId))
          .limit(1);
        expect(prior?.piaStatus).toBe("REVOKED");
      });

      // Refinement #1: Direct SQL INSERT with cross-tenant aid_ou_id -> 403_OUT_OF_OU_SCOPE
      let crossOuErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiAnomalyDigests).values({
            aidOrgId: fixture.tenantA.orgId,
            aidPiaId: allScopePiaId,
            aidOuId: fixture.tenantB.hqOuId,
            aidScope: "ALL",
            aidWindowStartDate: isoDaysAgo(13),
            aidWindowEndDate: isoDaysAgo(0),
            aidProviderMode: "deterministic",
            aidModelIdentifier: "test-model",
            aidInputFingerprint: "c".repeat(64),
            aidTotalAnomalies: 0,
            aidHighSeverityCount: 0,
            aidDigestJson: {
              scope: "ALL",
              ouScopeLabel: "Cross-Tenant",
              windowStartDate: isoDaysAgo(13),
              windowEndDate: isoDaysAgo(0),
              referenceDateIso: isoDaysAgo(0),
              executiveSummary: "Cross-tenant test",
              counts: {
                total: 0,
                high: 0,
                medium: 0,
                low: 0,
                probationCount: 0,
                attendanceCount: 0,
              },
              items: [],
              advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
              zeroSpiGuarantee: true,
              zeroPiiGuarantee: true,
            },
            aidRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        crossOuErr = err;
      }
      expect(crossOuErr).not.toBeNull();
      expect(extractPgError(crossOuErr).code).toBe("42501");
      expect(extractPgError(crossOuErr).message).toContain("403_OUT_OF_OU_SCOPE");

      // Refinement #1: Direct SQL INSERT bypassing DRAFT status -> 405_AI_DIGEST_IMMUTABLE
      let bypassDraftErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiAnomalyDigests).values({
            aidOrgId: fixture.tenantA.orgId,
            aidPiaId: allScopePiaId,
            aidOuId: null,
            aidScope: "ALL",
            aidWindowStartDate: isoDaysAgo(13),
            aidWindowEndDate: isoDaysAgo(0),
            aidProviderMode: "deterministic",
            aidModelIdentifier: "test-model",
            aidInputFingerprint: "d".repeat(64),
            aidTotalAnomalies: 0,
            aidHighSeverityCount: 0,
            aidStatus: "APPROVED_DISPATCHED",
            aidReviewedByUsrId: fixture.tenantA.orgOwner.userId,
            aidReviewedAt: new Date(),
            aidDigestJson: {
              scope: "ALL",
              ouScopeLabel: "Company-Wide",
              windowStartDate: isoDaysAgo(13),
              windowEndDate: isoDaysAgo(0),
              referenceDateIso: isoDaysAgo(0),
              executiveSummary: "Bypass draft test",
              counts: {
                total: 0,
                high: 0,
                medium: 0,
                low: 0,
                probationCount: 0,
                attendanceCount: 0,
              },
              items: [],
              advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
              zeroSpiGuarantee: true,
              zeroPiiGuarantee: true,
            },
            aidRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        bypassDraftErr = err;
      }
      expect(bypassDraftErr).not.toBeNull();
      expect(extractPgError(bypassDraftErr).code).toBe("42501");
      expect(extractPgError(bypassDraftErr).message).toContain(
        "405_AI_DIGEST_IMMUTABLE"
      );
    });
  });

  describe("D3-02: Full AuthZ Matrix, Zero-PII/Zero-SPI Digest Generation, Human Gate & Immutability", () => {
    it("generates draft digest with zero outbox jobs, enforces OU scoping, executes human gate, and enforces trigger immutability", async () => {
      // 1. Blocked roles receive 403 on generate & list
      for (const blocked of [
        { label: "PEOPLE_MANAGER", cookie: fixture.tenantA.peopleManager.cookieHeader },
        { label: "EMPLOYEE", cookie: fixture.tenantA.directReportEmp.cookieHeader },
        { label: "PRE_BOARDING", cookie: fixture.tenantA.preBoardingUser.cookieHeader },
        { label: "PLATFORM_SUPERADMIN", cookie: fixture.platformSuperadmin.cookieHeader },
      ]) {
        const genRes = await postGenerateDigest(
          makeReq("/api/workspace/ai/digests/generate", {
            method: "POST",
            cookie: blocked.cookie,
            body: { scope: "ALL", windowDays: 14 },
          })
        );
        expect(genRes.status, `${blocked.label} generate`).toBe(403);

        const listRes = await getDigests(
          makeReq("/api/workspace/ai/digests", { cookie: blocked.cookie })
        );
        expect(listRes.status, `${blocked.label} list`).toBe(403);
      }

      // 2. ORG_OWNER generates company-wide DRAFT digest -> 201, detects seeded anomalies, excludes exempt/terminated staff
      const outboxBefore = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) => tx.select().from(outboxJobs)
      );
      expect(outboxBefore).toHaveLength(0);

      const genRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "ALL", ouId: null, windowDays: 14 },
        })
      );
      expect(genRes.status).toBe(201);
      expect(genRes.headers.get("cache-control")).toBe("no-store, private");
      const genPayload = (await genRes.json()) as {
        digest: {
          aidId: string;
          status: string;
          totalAnomalies: number;
          highSeverityCount: number;
          dispatchedOutboxJobId: string | null;
          digest: {
            advisoryDisclaimer: string;
            items: Array<{ empCode: string; signalCode: string }>;
          };
        };
      };
      companyDigestId = genPayload.digest.aidId;
      expect(genPayload.digest.status).toBe("DRAFT");
      expect(genPayload.digest.dispatchedOutboxJobId).toBeNull();
      expect(genPayload.digest.digest.advisoryDisclaimer).toBe(
        ANOMALY_DIGEST_ADVISORY_DISCLAIMER
      );

      const codes = genPayload.digest.digest.items.map(
        (i) => `${i.empCode}:${i.signalCode}`
      );
      expect(codes).toContain("SECA-006:PROBATION_AUTO_REGULARIZED_RISK");
      expect(codes).toContain("SECA-006:PROBATION_DAY1_CRITERIA_UNSIGNED");
      expect(codes).toContain("SECA-006:PROBATION_MILESTONE_DUE_OR_OVERDUE");
      expect(codes).toContain("SECA-006:ATTENDANCE_UNCLOSED_SHIFT");
      expect(codes).toContain("SECA-007:ATTENDANCE_OVERBREAK_CLUSTER");
      // Exempt owner (SECA-001) & terminated employee (SECA-TERM-99) MUST be excluded
      expect(codes.some((c) => c.startsWith("SECA-001:"))).toBe(false);
      expect(codes.some((c) => c.startsWith("SECA-TERM-99:"))).toBe(false);

      // Zero legal names / emails / medical SPI in serialized digest
      const serialized = JSON.stringify(genPayload);
      expect(serialized).not.toContain("Test Direct Report A");
      expect(serialized).not.toContain("Test Same-OU Peer A");
      expect(serialized).not.toContain("Terminated Test Subject");
      expect(serialized).not.toContain("HEALTH_PEME");

      // Zero outbox jobs enqueued on generation + AI_ASSISTED audit entry
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const jobsAfterGen = await tx.select().from(outboxJobs);
        expect(jobsAfterGen).toHaveLength(0);

        const [auditRow] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audEntityTable, "ai_anomaly_digests"),
              eq(auditLogs.audEntityId, companyDigestId)
            )
          )
          .orderBy(desc(auditLogs.audCreatedAt))
          .limit(1);
        expect(auditRow?.audActorType).toBe("AI_ASSISTED");
        expect(JSON.stringify(auditRow?.audAfterJson)).not.toContain(
          "Test Direct Report A"
        );
      });

      // 3. Cross-tenant RLS zero-row isolation (Tenant B sees 0 rows of Tenant A)
      const tenantBVisible = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => tx.select().from(aiAnomalyDigests)
      );
      expect(tenantBVisible).toHaveLength(0);

      // 4. Scoped HRBP OU boundary enforcement
      const hrbpCompanyRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { scope: "ALL", ouId: null, windowDays: 14 },
        })
      );
      expect(hrbpCompanyRes.status).toBe(403);
      expect(((await hrbpCompanyRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      const hrbpFinanceRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            scope: "ALL",
            ouId: fixture.tenantA.finOuId,
            windowDays: 14,
          },
        })
      );
      expect(hrbpFinanceRes.status).toBe(403);
      expect(((await hrbpFinanceRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // Scoped HRBP CAN generate digest for delegated Ops OU
      const hrbpOpsRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            scope: "ATTENDANCE",
            ouId: fixture.tenantA.opsOuId,
            windowDays: 14,
          },
        })
      );
      expect(hrbpOpsRes.status).toBe(201);
      opsDigestId = ((await hrbpOpsRes.json()) as { digest: { aidId: string } })
        .digest.aidId;

      // Scoped HRBP list excludes company-wide digest
      const hrbpListRes = await getDigests(
        makeReq("/api/workspace/ai/digests", {
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        })
      );
      expect(hrbpListRes.status).toBe(200);
      const hrbpList = (await hrbpListRes.json()) as {
        digests: Array<{ aidId: string }>;
      };
      expect(hrbpList.digests.map((d) => d.aidId)).toEqual([opsDigestId]);

      // Scoped HRBP cannot decide company-wide digest
      const hrbpDecideCompanyRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${companyDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { decision: "APPROVED_DISPATCHED" },
        }),
        { params: Promise.resolve({ aidId: companyDigestId }) }
      );
      expect(hrbpDecideCompanyRes.status).toBe(403);
      expect(
        ((await hrbpDecideCompanyRes.json()) as { code: string }).code
      ).toBe("403_OUT_OF_OU_SCOPE");

      // 5. Human gate: APPROVED_DISPATCHED with dispatchOutboxNotice=true enqueues deterministic non-PII outbox job
      const approveRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${companyDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            decision: "APPROVED_DISPATCHED",
            dispatchOutboxNotice: true,
            reviewNote: "Reviewed for HR triage.",
          },
        }),
        { params: Promise.resolve({ aidId: companyDigestId }) }
      );
      expect(approveRes.status).toBe(200);
      const approvedBody = (await approveRes.json()) as {
        outboxJobId: string | null;
        digest: { status: string; dispatchedOutboxJobId: string | null };
      };
      expect(approvedBody.digest.status).toBe("APPROVED_DISPATCHED");
      expect(approvedBody.outboxJobId).toBeTruthy();
      expect(approvedBody.digest.dispatchedOutboxJobId).toBe(
        approvedBody.outboxJobId
      );

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [job] = await tx
          .select()
          .from(outboxJobs)
          .where(eq(outboxJobs.obxId, approvedBody.outboxJobId!))
          .limit(1);
        expect(job?.obxJobType).toBe("AI_ANOMALY_DIGEST_APPROVED_NOTICE");
        expect(job?.obxIdempotencyKey).toBe(
          `ai-digest-approved:${companyDigestId}`
        );
        const jobJson = JSON.stringify(job?.obxPayloadJson);
        expect(jobJson).not.toContain("Test Direct Report A");
        expect(jobJson).not.toContain("HEALTH_PEME");
      });

      // Duplicate decision -> 409_AI_DIGEST_ALREADY_DECIDED
      const dupRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${companyDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { decision: "DISMISSED", reviewNote: "Attempt duplicate" },
        }),
        { params: Promise.resolve({ aidId: companyDigestId }) }
      );
      expect(dupRes.status).toBe(409);
      expect(((await dupRes.json()) as { code: string }).code).toBe(
        "409_AI_DIGEST_ALREADY_DECIDED"
      );

      // 6. Dismissal validation: cannot dispatch notice or omit note >= 8 chars
      const dispatchOnDismissRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${opsDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            decision: "DISMISSED",
            dispatchOutboxNotice: true,
            reviewNote: "Valid note here",
          },
        }),
        { params: Promise.resolve({ aidId: opsDigestId }) }
      );
      expect(dispatchOnDismissRes.status).toBe(422);
      expect(
        ((await dispatchOnDismissRes.json()) as { code: string }).code
      ).toBe("422_DISMISS_CANNOT_DISPATCH");

      const shortDismissRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${opsDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { decision: "DISMISSED", reviewNote: "short" },
        }),
        { params: Promise.resolve({ aidId: opsDigestId }) }
      );
      expect(shortDismissRes.status).toBe(422);
      expect(((await shortDismissRes.json()) as { code: string }).code).toBe(
        "422_DISMISS_NOTE_REQUIRED"
      );

      const dismissRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${opsDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            decision: "DISMISSED",
            reviewNote: "False positive resolved with SSS 34-1234567-8 offline.",
          },
        }),
        { params: Promise.resolve({ aidId: opsDigestId }) }
      );
      expect(dismissRes.status).toBe(200);
      const dismissedBody = (await dismissRes.json()) as {
        digest: { aidId: string; status: string; reviewNote: string };
      };
      dismissedDigestId = dismissedBody.digest.aidId;
      expect(dismissedBody.digest.status).toBe("DISMISSED");
      expect(dismissedBody.digest.reviewNote).not.toContain("34-1234567-8");

      // 7. Create one more DRAFT digest for trigger tamper & archive purge proofs
      const draftRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "PROBATION", windowDays: 14 },
        })
      );
      expect(draftRes.status).toBe(201);
      const draftDigestId = (
        (await draftRes.json()) as { digest: { aidId: string } }
      ).digest.aidId;

      // Direct DB immutability trigger proofs: DELETE, payload tamper, rollback to DRAFT, post-decision edit
      for (const op of ["DELETE", "PAYLOAD", "ROLLBACK", "POST_DECISION"] as const) {
        let err: unknown = null;
        try {
          await withTenantContext(fixture.tenantA.orgId, async (tx) => {
            if (op === "DELETE") {
              await tx
                .delete(aiAnomalyDigests)
                .where(eq(aiAnomalyDigests.aidId, companyDigestId));
            } else if (op === "PAYLOAD") {
              await tx
                .update(aiAnomalyDigests)
                .set({ aidTotalAnomalies: 999 })
                .where(eq(aiAnomalyDigests.aidId, draftDigestId));
            } else if (op === "ROLLBACK") {
              await tx
                .update(aiAnomalyDigests)
                .set({ aidStatus: "DRAFT" })
                .where(eq(aiAnomalyDigests.aidId, companyDigestId));
            } else {
              await tx
                .update(aiAnomalyDigests)
                .set({ aidReviewNote: "Mutated after dismissal" })
                .where(eq(aiAnomalyDigests.aidId, dismissedDigestId));
            }
          });
        } catch (caught) {
          err = caught;
        }
        expect(err, `Expected DB block for ${op}`).not.toBeNull();
        expect(extractPgError(err).code).toBe("42501");
        if (op !== "DELETE") {
          expect(extractPgError(err).message).toContain(
            "405_AI_DIGEST_IMMUTABLE"
          );
        }
      }

      // 8. Governance endpoint reports accurate zero-PII digestStats
      const govRes = await getAiGovernance(
        makeReq("/api/workspace/ai/governance", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(govRes.status).toBe(200);
      const gov = (await govRes.json()) as {
        digestStats: {
          total: number;
          draft: number;
          approvedDispatched: number;
          dismissed: number;
        };
      };
      expect(gov.digestStats.total).toBe(3);
      expect(gov.digestStats.draft).toBe(1);
      expect(gov.digestStats.approvedDispatched).toBe(1);
      expect(gov.digestStats.dismissed).toBe(1);

      // 9. READ_ONLY_ARCHIVE blocks generate & decision with 402_READ_ONLY_ARCHIVE
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "READ_ONLY_ARCHIVE",
            entArchivePurgeAt: new Date(Date.now() + 86_400_000),
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const archiveGenRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "ALL", windowDays: 14 },
        })
      );
      expect(archiveGenRes.status).toBe(402);

      const archiveDecideRes = await postDecideDigest(
        makeReq(`/api/workspace/ai/digests/${draftDigestId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { decision: "APPROVED_DISPATCHED" },
        }),
        { params: Promise.resolve({ aidId: draftDigestId }) }
      );
      expect(archiveDecideRes.status).toBe(402);

      // Restore SUBSCRIBED_ACTIVE -> test PIA revoke immediately blocks generation
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "SUBSCRIBED_ACTIVE",
            entArchivePurgeAt: null,
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const revokeRes = await postAiPiaRevoke(
        makeReq("/api/workspace/ai/pia/revoke", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { revokeReason: "Completed verification; pausing digest scope." },
        })
      );
      expect(revokeRes.status).toBe(200);

      const postRevokeRes = await postGenerateDigest(
        makeReq("/api/workspace/ai/digests/generate", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { scope: "ALL", windowDays: 14 },
        })
      );
      expect(postRevokeRes.status).toBe(403);
      expect(((await postRevokeRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // 10. Verify runExpiredTrialArchivePurge() transitions DRAFT -> SUPERSEDED cleanly (zero DELETE)
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "READ_ONLY_ARCHIVE",
            entArchivePurgeAt: new Date(Date.now() - 86_400_000),
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const purgeRes = await runExpiredTrialArchivePurge(
        fixture.platformSuperadmin.userId,
        undefined,
        { onlyOrgId: fixture.tenantA.orgId }
      );
      expect(purgeRes.ok).toBe(true);
      expect(purgeRes.purgedTenantIds).toContain(fixture.tenantA.orgId);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [supersededRow] = await tx
          .select({ aidStatus: aiAnomalyDigests.aidStatus })
          .from(aiAnomalyDigests)
          .where(eq(aiAnomalyDigests.aidId, draftDigestId))
          .limit(1);
        expect(supersededRow?.aidStatus).toBe("SUPERSEDED");

        const [orgRow] = await tx
          .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
          .from(organizations)
          .where(eq(organizations.orgId, fixture.tenantA.orgId))
          .limit(1);
        expect(orgRow?.orgAiFeaturesEnabled).toBe(false);
      });

      expect(typeof db).toBe("object");
    });
  });
});
