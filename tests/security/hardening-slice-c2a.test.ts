import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postBetterAuth } from "@/app/api/auth/[...all]/route";
import { POST as postTotpReverify } from "@/app/api/auth/totp-reverify/route";
import { GET as getHealth } from "@/app/api/health/route";
import {
  GET as getCronMaintenance,
  POST as postCronMaintenance,
} from "@/app/api/internal/cron/maintenance/route";
import {
  GET as getCronOutbox,
  POST as postCronOutbox,
} from "@/app/api/internal/cron/outbox/route";
import { db } from "@/db";
import {
  organizationEntitlements,
  organizations,
  subscriptions,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  auditLogs,
  outboxJobs,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import { withSystemCronContext, withTenantContext } from "@/db/tenant-context";
import { getAuthRateLimiter } from "@/lib/security/rate-limit";
import { DEFAULT_SYSTEM_GROUPS } from "@/modules/identity/service";
import {
  createExtraTestUserSession,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";
const ISOLATED_TEST_IP = "198.51.100.77";

function isoDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function isoDaysFromNow(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function assertNoStorePrivate(response: Response): void {
  const cacheControl = response.headers.get("cache-control") ?? "";
  expect(cacheControl).toContain("no-store");
  expect(cacheControl).toContain("private");
}

function makeCronRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly token?: string | null;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-slice-c2a-security-test",
    "x-vercel-forwarded-for": ISOLATED_TEST_IP,
  });
  if (options.token) {
    headers.set("authorization", `Bearer ${options.token}`);
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? "POST",
    headers,
  });
}

async function snapshotSeededOrgs(): Promise<
  Array<{
    readonly slug: string;
    readonly entStatus: string | null;
    readonly outboxCount: number;
    readonly auditCount: number;
  }>
> {
  return withSystemCronContext(async (tx) => {
    const rows = await tx.execute(sql`
      SELECT
        o.org_slug AS slug,
        e.ent_status AS ent_status,
        (SELECT count(*)::int FROM public.outbox_jobs ob WHERE ob.obx_org_id = o.org_id) AS outbox_count,
        (SELECT count(*)::int FROM public.audit_logs a WHERE a.aud_org_id = o.org_id) AS audit_count
      FROM public.organizations o
      LEFT JOIN public.organization_entitlements e ON e.ent_org_id = o.org_id
      WHERE o.org_slug IN ('cebuwave', 'mactanpeak')
      ORDER BY o.org_slug ASC
    `);

    return (
      rows as unknown as Array<{
        slug: string;
        ent_status: string | null;
        outbox_count: number | string;
        audit_count: number | string;
      }>
    ).map((r) => ({
      slug: r.slug,
      entStatus: r.ent_status,
      outboxCount: Number(r.outbox_count),
      auditCount: Number(r.audit_count),
    }));
  });
}

describe("Slice C2-A Live Production Hardening Integration (Health, Cron Workers, Auth Rate Limit)", () => {
  let fixture: SecurityTestFixture;
  let testCronSecret: string;
  let previousCronSecret: string | undefined;
  let previousEmailProvider: string | undefined;
  let seededBefore: Awaited<ReturnType<typeof snapshotSeededOrgs>>;

  // Dedicated isolated test orgs created inside `fixture.createdOrgIds` for automatic teardown
  let expiredTrialOrgId: string;
  let paidTrialOrgId: string;
  let activeComplianceOrgId: string;
  let complianceEmpName: string;
  let complianceEmpEmail: string;
  let complianceOrgName: string;
  let complianceOrgSlug: string;

  beforeAll(async () => {
    previousCronSecret = process.env.CRON_SECRET;
    previousEmailProvider = process.env.EMAIL_PROVIDER;

    testCronSecret = randomBytes(32).toString("hex");
    process.env.CRON_SECRET = testCronSecret;
    process.env.EMAIL_PROVIDER = "console";
    getAuthRateLimiter().clear();

    seededBefore = await snapshotSeededOrgs();
    fixture = await setupSecurityTestFixture();

    // Provision 3 isolated test tenants:
    // 1. Expired unpaid trial (should transition to READ_ONLY_ARCHIVE)
    // 2. Expired trial WITH an ACTIVE paid subscription (must NOT archive)
    // 3. Active compliance org with overdue waiver, T-14 & Day-150 probation plans,
    //    retention-expired non-held doc, and retention-expired legal-held doc
    expiredTrialOrgId = randomUUID();
    paidTrialOrgId = randomUUID();
    activeComplianceOrgId = randomUUID();
    fixture.createdOrgIds.push(
      expiredTrialOrgId,
      paidTrialOrgId,
      activeComplianceOrgId
    );

    const tag = fixture.runTag;
    complianceOrgSlug = `c2a-comp-${tag}`;
    complianceOrgName = `Hardening Compliance Tenant ${tag}`;
    complianceEmpName = `Confidential Legal Subject ${tag}`;
    complianceEmpEmail = `subject.${tag}@c2a-comp.example`;

    const compOwnerSess = await createExtraTestUserSession(fixture, {
      email: `owner.${tag}@c2a-comp.example`,
      name: `Owner C2A ${tag}`,
      enrollTotp: true,
      promoteAal2: true,
    });

    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);

      // Org 1: Expired Trial (no paid subscription)
      await tx.insert(organizations).values({
        orgId: expiredTrialOrgId,
        orgSlug: `c2a-exp-trial-${tag}`,
        orgName: `Expired Trial Tenant ${tag}`,
        orgJurisdiction: "PH",
        orgDefaultTimezone: "Asia/Manila",
        orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
        orgIsSandbox: false,
        orgSetupCompletedAt: new Date(),
        orgDpoContactEmail: `dpo.expired.${tag}@c2a-test.example`,
      });
      await tx.insert(organizationEntitlements).values({
        entOrgId: expiredTrialOrgId,
        entStatus: "TRIAL_ACTIVE",
        entMaxActiveEmployees: 15,
        entMaxOrgUnits: 10,
        entMaxStorageBytes: 5_368_709_120,
        entMaxFileBytes: 5_242_880,
        entMaxOutboundEmails: 100,
        entTrialExtended: false,
        entExpiresAt: new Date(Date.now() - 2 * 86_400_000),
      });

      // Org 2: Expired TRIAL_ACTIVE timestamp BUT already has an ACTIVE paid subscription
      await tx.insert(organizations).values({
        orgId: paidTrialOrgId,
        orgSlug: `c2a-paid-sub-${tag}`,
        orgName: `Paid Guard Tenant ${tag}`,
        orgJurisdiction: "PH",
        orgDefaultTimezone: "Asia/Manila",
        orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
        orgIsSandbox: false,
        orgSetupCompletedAt: new Date(),
        orgDpoContactEmail: `dpo.paid.${tag}@c2a-test.example`,
      });
      await tx.insert(organizationEntitlements).values({
        entOrgId: paidTrialOrgId,
        entStatus: "TRIAL_ACTIVE",
        entMaxActiveEmployees: 25,
        entMaxOrgUnits: 10,
        entMaxStorageBytes: 5_368_709_120,
        entMaxFileBytes: 5_242_880,
        entMaxOutboundEmails: 100,
        entTrialExtended: false,
        entExpiresAt: new Date(Date.now() - 2 * 86_400_000),
      });
      await tx.insert(subscriptions).values({
        subOrgId: paidTrialOrgId,
        subProvider: "OFFLINE_INVOICE",
        subStatus: "ACTIVE",
        subBillingInterval: "ANNUAL",
        subCurrency: "PHP",
        subSeatQuantity: 25,
        subInvoiceRef: `INV-C2A-${tag}`,
      });

      // Org 3: Active Compliance & Outbox Org
      const hqOuId = randomUUID();
      const ownerMemId = randomUUID();
      const empId1 = randomUUID();
      const empId2 = randomUUID();

      await tx.insert(organizations).values({
        orgId: activeComplianceOrgId,
        orgSlug: complianceOrgSlug,
        orgName: complianceOrgName,
        orgJurisdiction: "PH",
        orgDefaultTimezone: "Asia/Manila",
        orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
        orgIsSandbox: false,
        orgSetupCompletedAt: new Date(),
        orgDpoContactEmail: `dpo.${tag}@c2a-comp.example`,
      });
      await tx.insert(organizationEntitlements).values({
        entOrgId: activeComplianceOrgId,
        entStatus: "SUBSCRIBED_ACTIVE",
        entMaxActiveEmployees: 50,
        entMaxOrgUnits: 10,
        entMaxStorageBytes: 5_368_709_120,
        entMaxFileBytes: 5_242_880,
        entMaxOutboundEmails: 100,
      });
      await tx.insert(orgUnits).values({
        ouId: hqOuId,
        ouOrgId: activeComplianceOrgId,
        ouParentOuId: null,
        ouName: "Headquarters",
        ouSlug: "hq",
        ouMaterializedPath: "/hq/",
        ouDepth: 0,
        ouIsRoot: true,
      });
      const insertedGroups = await tx
        .insert(permissionGroups)
        .values(
          DEFAULT_SYSTEM_GROUPS.map((g) => ({
            grpOrgId: activeComplianceOrgId,
            grpCode: g.code,
            grpName: g.name,
            grpDescription: g.description,
            grpPrivilegeRank: g.rank,
            grpIsSystem: true,
            grpCapabilitiesJson: [...g.capabilities],
          }))
        )
        .returning();
      const ownerGrpId = insertedGroups.find(
        (g) => g.grpCode === "ORG_OWNER"
      )!.grpId;

      await tx.insert(organizationMemberships).values({
        memId: ownerMemId,
        memOrgId: activeComplianceOrgId,
        memUsrId: compOwnerSess.userId,
        memBaseAccessLevel: "ORG_OWNER",
        memPrimaryGrpId: ownerGrpId,
        memIsDpo: true,
        memStatus: "ACTIVE",
        memIdleTimeoutMins: 30,
      });
      await tx.insert(membershipGroupScopes).values({
        mgsOrgId: activeComplianceOrgId,
        mgsMemId: ownerMemId,
        mgsGrpId: ownerGrpId,
        mgsScopeType: "ALL",
        mgsOuId: null,
        mgsIncludeChildren: true,
        mgsGrantedByMemId: ownerMemId,
      });

      await tx.insert(employees).values([
        {
          empId: empId1,
          empOrgId: activeComplianceOrgId,
          empMemId: ownerMemId,
          empOuId: hqOuId,
          empCode: "C2A-001",
          empLegalFullName: complianceEmpName,
          empJobTitle: "Operations Associate",
          empWorkEmail: complianceEmpEmail,
          empEmploymentType: "PROBATIONARY",
          empLifecycleStatus: "ACTIVE",
          empIsAttendanceTracked: true,
        },
        {
          empId: empId2,
          empOrgId: activeComplianceOrgId,
          empMemId: null,
          empOuId: hqOuId,
          empCode: "C2A-002",
          empLegalFullName: `Second Confidential Staff ${tag}`,
          empJobTitle: "Quality Analyst",
          empWorkEmail: `staff2.${tag}@c2a-comp.example`,
          empEmploymentType: "PROBATIONARY",
          empLifecycleStatus: "ACTIVE",
          empIsAttendanceTracked: true,
        },
      ]);

      // 3 documents:
      // a) Overdue 15-day WAIVED doc -> MUST queue WAIVER_OVERDUE_HR_NOTICE
      // b) Retention-expired, non-held VERIFIED doc -> MUST queue RETENTION_DISPOSAL_REVIEW_NOTICE
      // c) Retention-expired, legal-held VERIFIED doc -> MUST NOT queue
      await tx.insert(employeeDocuments).values([
        {
          docOrgId: activeComplianceOrgId,
          docEmpId: empId1,
          docOuId: hqOuId,
          docTitle: "NBI Clearance",
          docCategory: "GOV_NBI",
          docIsHealthSpi: false,
          docStatus: "WAIVED",
          docAvScanStatus: "PENDING",
          docRetentionClass: "LABOR_DOLE_3Y",
          docRetentionUntil: isoDaysFromNow(900),
          docWaiverDueAt: isoDaysAgo(5),
          docLegalHold: false,
        },
        {
          docOrgId: activeComplianceOrgId,
          docEmpId: empId1,
          docOuId: hqOuId,
          docTitle: "Expired DOLE DTR Contract Copy",
          docCategory: "CONTRACT_OFFER",
          docIsHealthSpi: false,
          docStatus: "VERIFIED",
          docAvScanStatus: "CLEAN",
          docRetentionClass: "LABOR_DOLE_3Y",
          docRetentionUntil: isoDaysAgo(30),
          docLegalHold: false,
        },
        {
          docOrgId: activeComplianceOrgId,
          docEmpId: empId1,
          docOuId: hqOuId,
          docTitle: "Legal-Held Expired BIR 2316",
          docCategory: "GOV_BIR2316",
          docIsHealthSpi: false,
          docStatus: "VERIFIED",
          docAvScanStatus: "CLEAN",
          docRetentionClass: "TAX_BIR_5Y",
          docRetentionUntil: isoDaysAgo(60),
          docLegalHold: true,
          docLegalHoldReason: "Active labor tribunal hold — freeze disposal.",
        },
      ]);

      // 2 active probation plans:
      // a) Day-155 (triggers Day-150 Red HR Escalation)
      // b) Day-140 (triggers T-14 approaching Day-150 reminder)
      await tx.insert(probationPlans).values([
        {
          pplOrgId: activeComplianceOrgId,
          pplEmpId: empId1,
          pplOuId: hqOuId,
          pplActualStartDate: isoDaysAgo(155),
          pplCeilingDays: 180,
          pplCeilingEndDate: isoDaysFromNow(25),
          pplLockedCriteriaJson: { standards: ["Attendance", "Quality"] },
          pplLockedCriteriaSha256: "a".repeat(64),
          pplFinalOutcome: null,
        },
        {
          pplOrgId: activeComplianceOrgId,
          pplEmpId: empId2,
          pplOuId: hqOuId,
          pplActualStartDate: isoDaysAgo(140),
          pplCeilingDays: 180,
          pplCeilingEndDate: isoDaysFromNow(40),
          pplLockedCriteriaJson: { standards: ["Accuracy", "SLA"] },
          pplLockedCriteriaSha256: "b".repeat(64),
          pplFinalOutcome: null,
        },
      ]);
    });
  });

  afterAll(async () => {
    try {
      const seededAfter = await snapshotSeededOrgs();
      expect(seededAfter).toEqual(seededBefore);
    } finally {
      if (previousCronSecret === undefined) {
        delete process.env.CRON_SECRET;
      } else {
        process.env.CRON_SECRET = previousCronSecret;
      }

      if (previousEmailProvider === undefined) {
        delete process.env.EMAIL_PROVIDER;
      } else {
        process.env.EMAIL_PROVIDER = previousEmailProvider;
      }

      getAuthRateLimiter().clear();
      if (fixture) {
        await teardownSecurityTestFixture(fixture);
      }
    }
  });

  it("GET /api/health returns shallow 200 without DB load and enforces CRON_SECRET on ?check=db", async () => {
    const shallowRes = await getHealth(
      new Request(`${ORIGIN}/api/health`, { method: "GET" })
    );
    expect(shallowRes.status).toBe(200);
    assertNoStorePrivate(shallowRes);
    const shallowBody = (await shallowRes.json()) as {
      ok: boolean;
      status: string;
      service: string;
      timestampUtc: string;
    };
    expect(shallowBody.ok).toBe(true);
    expect(shallowBody.status).toBe("ok");
    expect(shallowBody.service).toBe("loombrace");
    expect(Date.parse(shallowBody.timestampUtc)).toBeGreaterThan(0);

    // Deep check without Authorization -> 401
    const unauthDeepRes = await getHealth(
      new Request(`${ORIGIN}/api/health?check=db`, { method: "GET" })
    );
    expect(unauthDeepRes.status).toBe(401);
    assertNoStorePrivate(unauthDeepRes);
    const unauthBody = (await unauthDeepRes.json()) as { code?: string };
    expect(unauthBody.code).toBe("401_INVALID_CRON_SECRET");

    // Deep check with valid CRON_SECRET -> 200 db ready + loombrace_app rolbypassrls=false verified
    const authDeepRes = await getHealth(
      makeCronRequest("/api/health?check=db", {
        method: "GET",
        token: testCronSecret,
      })
    );
    expect(authDeepRes.status).toBe(200);
    assertNoStorePrivate(authDeepRes);
    const deepBody = (await authDeepRes.json()) as {
      ok: boolean;
      status: string;
      db: string;
      rlsRoleHardened: boolean;
    };
    expect(deepBody.ok).toBe(true);
    expect(deepBody.status).toBe("ok");
    expect(deepBody.db).toBe("ready");
    expect(deepBody.rlsRoleHardened).toBe(true);
  });

  it("rejects unauthorized or misconfigured cron invocations with 401 and 503", async () => {
    for (const handler of [
      () => postCronOutbox(makeCronRequest("/api/internal/cron/outbox")),
      () => getCronOutbox(makeCronRequest("/api/internal/cron/outbox", { method: "GET" })),
      () => postCronMaintenance(makeCronRequest("/api/internal/cron/maintenance")),
      () =>
        getCronMaintenance(
          makeCronRequest("/api/internal/cron/maintenance", { method: "GET" })
        ),
      () =>
        postCronMaintenance(
          makeCronRequest("/api/internal/cron/maintenance", {
            token: "wrong-secret-value-that-should-fail-401",
          })
        ),
    ]) {
      const res = await handler();
      expect(res.status).toBe(401);
      assertNoStorePrivate(res);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("401_INVALID_CRON_SECRET");
    }

    // Fail closed with 503 when CRON_SECRET uses placeholder
    const saved = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "change_me_cron_secret_32_bytes_minimum";
    try {
      const res = await postCronOutbox(
        makeCronRequest("/api/internal/cron/outbox", {
          token: "change_me_cron_secret_32_bytes_minimum",
        })
      );
      expect(res.status).toBe(503);
      assertNoStorePrivate(res);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("503_CRON_SECRET_NOT_CONFIGURED");
    } finally {
      process.env.CRON_SECRET = saved;
    }
  });

  it("transitions expired unpaid trials to READ_ONLY_ARCHIVE idempotently while sparing active paid tenants", async () => {
    // Run 1 on expired unpaid trial -> transitions to READ_ONLY_ARCHIVE + SYSTEM audit log
    const run1Res = await postCronMaintenance(
      makeCronRequest(
        `/api/internal/cron/maintenance?orgId=${expiredTrialOrgId}`,
        { token: testCronSecret }
      )
    );
    expect(run1Res.status).toBe(200);
    assertNoStorePrivate(run1Res);
    const run1Body = (await run1Res.json()) as {
      ok: boolean;
      trialsArchived: number;
      archivesPurged: number;
    };
    expect(run1Body.ok).toBe(true);
    expect(run1Body.trialsArchived).toBe(1);
    expect(run1Body.archivesPurged).toBe(0);

    const [entAfter, systemAudits] = await withTenantContext(
      expiredTrialOrgId,
      async (tx) => {
        const [ent] = await tx
          .select({
            entStatus: organizationEntitlements.entStatus,
            entArchivePurgeAt: organizationEntitlements.entArchivePurgeAt,
          })
          .from(organizationEntitlements)
          .where(eq(organizationEntitlements.entOrgId, expiredTrialOrgId))
          .limit(1);

        const audits = await tx
          .select({
            audActorType: auditLogs.audActorType,
            audAction: auditLogs.audAction,
          })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audOrgId, expiredTrialOrgId),
              eq(auditLogs.audAction, "TENANT_ENTERED_READ_ONLY_ARCHIVE")
            )
          );
        return [ent, audits] as const;
      }
    );

    expect(entAfter?.entStatus).toBe("READ_ONLY_ARCHIVE");
    expect(entAfter?.entArchivePurgeAt).not.toBeNull();
    expect(systemAudits).toHaveLength(1);
    expect(systemAudits[0]?.audActorType).toBe("SYSTEM");

    // Run 2 (idempotency): zero additional transitions
    const run2Res = await postCronMaintenance(
      makeCronRequest(
        `/api/internal/cron/maintenance?orgId=${expiredTrialOrgId}`,
        { token: testCronSecret }
      )
    );
    expect(run2Res.status).toBe(200);
    const run2Body = (await run2Res.json()) as { trialsArchived: number };
    expect(run2Body.trialsArchived).toBe(0);

    // Tenant with ACTIVE paid subscription must NOT be archived
    const paidRes = await postCronMaintenance(
      makeCronRequest(`/api/internal/cron/maintenance?orgId=${paidTrialOrgId}`, {
        token: testCronSecret,
      })
    );
    expect(paidRes.status).toBe(200);
    const paidBody = (await paidRes.json()) as { trialsArchived: number };
    expect(paidBody.trialsArchived).toBe(0);

    const [paidEnt] = await withTenantContext(paidTrialOrgId, (tx) =>
      tx
        .select({ entStatus: organizationEntitlements.entStatus })
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, paidTrialOrgId))
        .limit(1)
    );
    expect(paidEnt?.entStatus).toBe("TRIAL_ACTIVE");
  });

  it("enqueues idempotent zero-PII waiver/probation/retention outbox alerts and dispatches them via cron outbox", async () => {
    // Run 1: enqueues exactly 1 waiver, 2 probation (Day-150 + T-14), 1 retention (excludes legal-held doc)
    const maint1Res = await postCronMaintenance(
      makeCronRequest(
        `/api/internal/cron/maintenance?orgId=${activeComplianceOrgId}`,
        { token: testCronSecret }
      )
    );
    expect(maint1Res.status).toBe(200);
    assertNoStorePrivate(maint1Res);

    const maint1Raw = await maint1Res.text();
    // Zero PII leaked in cron JSON response
    expect(maint1Raw).not.toContain(complianceEmpName);
    expect(maint1Raw).not.toContain(complianceEmpEmail);
    expect(maint1Raw).not.toContain(complianceOrgName);
    expect(maint1Raw).not.toContain(complianceOrgSlug);

    const maint1 = JSON.parse(maint1Raw) as {
      ok: boolean;
      trialsArchived: number;
      archivesPurged: number;
      waiverAlertsQueued: number;
      probationAlertsQueued: number;
      retentionAlertsQueued: number;
    };
    expect(maint1.ok).toBe(true);
    expect(maint1.waiverAlertsQueued).toBe(1);
    expect(maint1.probationAlertsQueued).toBe(2);
    expect(maint1.retentionAlertsQueued).toBe(1);

    // Run 2 (same day): ON CONFLICT DO NOTHING RETURNING obx_id guarantees 0 duplicates
    const maint2Res = await postCronMaintenance(
      makeCronRequest(
        `/api/internal/cron/maintenance?orgId=${activeComplianceOrgId}`,
        { token: testCronSecret }
      )
    );
    expect(maint2Res.status).toBe(200);
    const maint2 = (await maint2Res.json()) as {
      waiverAlertsQueued: number;
      probationAlertsQueued: number;
      retentionAlertsQueued: number;
    };
    expect(maint2.waiverAlertsQueued).toBe(0);
    expect(maint2.probationAlertsQueued).toBe(0);
    expect(maint2.retentionAlertsQueued).toBe(0);

    const queuedRows = await withTenantContext(activeComplianceOrgId, (tx) =>
      tx
        .select({
          obxId: outboxJobs.obxId,
          obxJobType: outboxJobs.obxJobType,
          obxStatus: outboxJobs.obxStatus,
          obxPayloadJson: outboxJobs.obxPayloadJson,
        })
        .from(outboxJobs)
        .where(eq(outboxJobs.obxOrgId, activeComplianceOrgId))
    );
    expect(queuedRows).toHaveLength(4);
    expect(JSON.stringify(queuedRows)).not.toContain(complianceEmpName);

    // Dispatch queued jobs via POST /api/internal/cron/outbox
    const outboxRes = await postCronOutbox(
      makeCronRequest(
        `/api/internal/cron/outbox?orgId=${activeComplianceOrgId}`,
        { token: testCronSecret }
      )
    );
    expect(outboxRes.status).toBe(200);
    assertNoStorePrivate(outboxRes);

    const outboxRaw = await outboxRes.text();
    expect(outboxRaw).not.toContain(complianceEmpName);
    expect(outboxRaw).not.toContain(complianceEmpEmail);
    expect(outboxRaw).not.toContain(complianceOrgName);

    const outboxSummary = JSON.parse(outboxRaw) as {
      ok: boolean;
      tenantsProcessed: number;
      completed: number;
      quotaExceeded: number;
      failedRetry: number;
      deadLetter: number;
    };
    expect(outboxSummary.ok).toBe(true);
    expect(outboxSummary.tenantsProcessed).toBe(1);
    expect(outboxSummary.completed).toBe(4);
    expect(outboxSummary.quotaExceeded).toBe(0);
    expect(outboxSummary.failedRetry).toBe(0);
    expect(outboxSummary.deadLetter).toBe(0);

    const remainingPending = await withTenantContext(
      activeComplianceOrgId,
      (tx) =>
        tx
          .select({ obxId: outboxJobs.obxId })
          .from(outboxJobs)
          .where(
            and(
              eq(outboxJobs.obxOrgId, activeComplianceOrgId),
              inArray(outboxJobs.obxStatus, ["PENDING", "FAILED_RETRY"])
            )
          )
    );
    expect(remainingPending).toHaveLength(0);
  });

  it("enforces non-cognitive 429 rate limiting on both /api/auth/totp-reverify and /api/auth/[...all] for isolated RFC 5737 IP", async () => {
    getAuthRateLimiter().clear();

    // 1. Burst /api/auth/totp-reverify (auth:totp bucket = 15 req / 5 min)
    for (let i = 1; i <= 15; i += 1) {
      const res = await postTotpReverify(
        new Request(`${ORIGIN}/api/auth/totp-reverify`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-vercel-forwarded-for": ISOLATED_TEST_IP,
          },
          body: JSON.stringify({ code: "000000" }),
        })
      );
      expect(res.status).toBe(401);
    }

    const blockedTotp = await postTotpReverify(
      new Request(`${ORIGIN}/api/auth/totp-reverify`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-vercel-forwarded-for": ISOLATED_TEST_IP,
        },
        body: JSON.stringify({ code: "000000" }),
      })
    );
    expect(blockedTotp.status).toBe(429);
    assertNoStorePrivate(blockedTotp);
    expect(Number(blockedTotp.headers.get("retry-after"))).toBeGreaterThan(0);
    const blockedTotpBody = (await blockedTotp.json()) as {
      ok: boolean;
      code: string;
    };
    expect(blockedTotpBody.ok).toBe(false);
    expect(blockedTotpBody.code).toBe("429_RATE_LIMIT_EXCEEDED");

    // 2. Burst /api/auth/sign-up/email (auth:sign-up bucket = 10 req / 15 min)
    // Uses a blocked shared role mailbox so zero DB rows are ever created.
    for (let i = 1; i <= 10; i += 1) {
      const res = await postBetterAuth(
        new Request(`${ORIGIN}/api/auth/sign-up/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-vercel-forwarded-for": ISOLATED_TEST_IP,
          },
          body: JSON.stringify({
            name: "Rate Limit Probe",
            email: "admin@rate-limit-probe.example",
            password: "correct horse battery staple",
          }),
        })
      );
      expect(res.status).not.toBe(429);
    }

    const blockedSignUp = await postBetterAuth(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-vercel-forwarded-for": ISOLATED_TEST_IP,
        },
        body: JSON.stringify({
          name: "Rate Limit Probe",
          email: "admin@rate-limit-probe.example",
          password: "correct horse battery staple",
        }),
      })
    );
    expect(blockedSignUp.status).toBe(429);
    assertNoStorePrivate(blockedSignUp);
    expect(Number(blockedSignUp.headers.get("retry-after"))).toBeGreaterThan(0);
    const blockedSignUpBody = (await blockedSignUp.json()) as {
      ok: boolean;
      code: string;
    };
    expect(blockedSignUpBody.ok).toBe(false);
    expect(blockedSignUpBody.code).toBe("429_RATE_LIMIT_EXCEEDED");
  });
});
