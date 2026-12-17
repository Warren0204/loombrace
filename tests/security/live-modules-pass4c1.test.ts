import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postSuperadminArchivePurge } from "@/app/api/superadmin/archive-purge/route";
import { POST as postSuperadminAuditTamperProbe } from "@/app/api/superadmin/audit-tamper-probe/route";
import { POST as postSuperadminGuidedPilots } from "@/app/api/superadmin/guided-pilots/route";
import { POST as postSuperadminOfflineInvoices } from "@/app/api/superadmin/offline-invoices/route";
import { POST as postSuperadminOutboxRetry } from "@/app/api/superadmin/outbox/[obxId]/retry/route";
import { POST as postSuperadminRecoveryIssueToken } from "@/app/api/superadmin/recovery/issue-token/route";
import { POST as postSuperadminRecoveryTransfer } from "@/app/api/superadmin/recovery/transfer/route";
import { POST as postSuperadminRecoveryVerifyDns } from "@/app/api/superadmin/recovery/verify-dns/route";
import { GET as getSuperadminState } from "@/app/api/superadmin/state/route";
import { PATCH as patchSuperadminSuspension } from "@/app/api/superadmin/tenants/[orgId]/suspension/route";
import { POST as postSuperadminZeroPiiProbe } from "@/app/api/superadmin/zero-pii-probe/route";
import { GET as getPayrollCsv } from "@/app/api/workspace/attendance/payroll-csv/route";
import { POST as postAttendancePunch } from "@/app/api/workspace/attendance/punches/route";
import { GET as getComplianceAsir } from "@/app/api/workspace/compliance/asir/route";
import { POST as postOnboardingInvite } from "@/app/api/workspace/onboarding/invite/route";
import { POST as postRosterAction } from "@/app/api/workspace/identity/roster/route";
import { GET as getWorkspaceState } from "@/app/api/workspace/state/route";
import { POST as postVaultPresignGet } from "@/app/api/workspace/vault/documents/[docId]/presign-get/route";
import { POST as postVaultDolePacket } from "@/app/api/workspace/vault/dole-packet/route";
import { db } from "@/db";
import { sessions, users } from "@/db/schema/01-auth";
import {
  organizationDomains,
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
import { shiftPolicies } from "@/db/schema/05-attendance";
import { auditLogs, outboxJobs } from "@/db/schema/06-probation-compliance";
import { withSuperadminContext, withTenantContext } from "@/db/tenant-context";
import {
  EmailDeliveryError,
  getEmailProvider,
} from "@/lib/providers/email";
import {
  buildCanonicalVaultObjectKey,
  getStorageProvider,
} from "@/lib/providers/storage";
import { processOutboxJob } from "@/modules/compliance/audit-outbox";
import { DEFAULT_SYSTEM_GROUPS } from "@/modules/identity/service";
import {
  createExtraTestUserSession,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type ProvisionedUserSession,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-pass4c1-security-test",
    "x-vercel-forwarded-for": "198.51.100.88",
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

function makeMinimalPdfBuffer(tag: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n% ${tag}\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n`,
    "utf8"
  );
}

async function provisionDedicatedTestOrg(
  fixture: SecurityTestFixture,
  params: {
    readonly slugPrefix: string;
    readonly orgName: string;
    readonly isSandbox?: boolean;
    readonly entStatus: "TRIAL_ACTIVE" | "GUIDED_PILOT" | "SUBSCRIBED_ACTIVE" | "SANDBOX";
    readonly trialDaysFromNow?: number | null;
    readonly maxOutboundEmails?: number;
    readonly verifiedHostname?: string | null;
  }
): Promise<{
  readonly orgId: string;
  readonly hqOuId: string;
  readonly ownerGrpId: string;
  readonly ownerSession: ProvisionedUserSession;
  readonly ownerMemId: string;
  readonly ownerEmpId: string;
}> {
  const suffix = randomUUID().slice(0, 8);
  const orgId = randomUUID();
  fixture.createdOrgIds.push(orgId);

  const ownerEmail = `owner.${params.slugPrefix}.${suffix}@${params.verifiedHostname ?? `${params.slugPrefix}.example`}`;
  const ownerSess = await createExtraTestUserSession(fixture, {
    email: ownerEmail,
    name: `Owner ${params.slugPrefix}`,
    enrollTotp: true,
    promoteAal2: true,
  });

  const hqOuId = randomUUID();
  const ownerMemId = randomUUID();
  const ownerEmpId = randomUUID();
  let ownerGrpId = "";

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);

    await tx.insert(organizations).values({
      orgId,
      orgSlug: `${params.slugPrefix}-${suffix}`,
      orgName: params.orgName,
      orgJurisdiction: "PH",
      orgDefaultTimezone: "Asia/Manila",
      orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
      orgIsSandbox: params.isSandbox ?? false,
      orgSetupCompletedAt: new Date(),
      orgDpoContactEmail: ownerEmail,
    });

    const expiresAt =
      params.trialDaysFromNow !== undefined && params.trialDaysFromNow !== null
        ? new Date(Date.now() + params.trialDaysFromNow * 24 * 60 * 60 * 1000)
        : null;

    await tx.insert(organizationEntitlements).values({
      entOrgId: orgId,
      entStatus: params.entStatus,
      entMaxActiveEmployees: 25,
      entMaxOrgUnits: 10,
      entMaxStorageBytes: 5 * 1024 * 1024 * 1024,
      entMaxFileBytes: 5 * 1024 * 1024,
      entMaxOutboundEmails: params.maxOutboundEmails ?? 500,
      entCanUseWebhooks: true,
      entCanUseCustomGroups: true,
      entCanUseCorporateDomainLock: true,
      entCanUseBulkCsv: true,
      entTrialExtended: false,
      entExpiresAt: expiresAt,
    });

    if (params.verifiedHostname) {
      await tx.insert(organizationDomains).values({
        dmnOrgId: orgId,
        dmnHostname: params.verifiedHostname,
        dmnIsVerified: true,
        dmnVerificationToken: `loombrace-sec-verify-${suffix}`,
        dmnVerificationExpiresAt: new Date(Date.now() + 86_400_000),
        dmnVerifiedAt: new Date(),
      });
    }

    await tx.insert(orgUnits).values({
      ouId: hqOuId,
      ouOrgId: orgId,
      ouParentOuId: null,
      ouName: "Headquarters",
      ouSlug: "hq",
      ouMaterializedPath: "/hq/",
      ouDepth: 0,
      ouIsRoot: true,
      ouDefaultTimezone: "Asia/Manila",
    });

    const insertedGroups = await tx
      .insert(permissionGroups)
      .values(
        DEFAULT_SYSTEM_GROUPS.map((g) => ({
          grpOrgId: orgId,
          grpCode: g.code,
          grpName: g.name,
          grpDescription: g.description,
          grpPrivilegeRank: g.rank,
          grpIsSystem: true,
          grpCapabilitiesJson: [...g.capabilities],
        }))
      )
      .returning();

    ownerGrpId = insertedGroups.find((g) => g.grpCode === "ORG_OWNER")!.grpId;

    await tx.insert(shiftPolicies).values({
      polOrgId: orgId,
      polName: "Day Operations Shift (09:00–18:00)",
      polIsDefault: true,
      polIanaTimezone: "Asia/Manila",
      polPromptMode: "GUIDED",
      polMealMinMins: 60,
      polMealMaxOffsetMins: 300,
      polShortBreakMins: 15,
      polShortBreakCount: 2,
    });

    await tx.insert(organizationMemberships).values({
      memId: ownerMemId,
      memOrgId: orgId,
      memUsrId: ownerSess.userId,
      memBaseAccessLevel: "ORG_OWNER",
      memPrimaryGrpId: ownerGrpId,
      memIsDpo: true,
      memStatus: "ACTIVE",
      memIdleTimeoutMins: 30,
    });

    await tx.insert(membershipGroupScopes).values({
      mgsOrgId: orgId,
      mgsMemId: ownerMemId,
      mgsGrpId: ownerGrpId,
      mgsScopeType: "ALL",
      mgsOuId: null,
      mgsIncludeChildren: true,
      mgsGrantedByMemId: ownerMemId,
    });

    await tx.insert(employees).values({
      empId: ownerEmpId,
      empOrgId: orgId,
      empMemId: ownerMemId,
      empOuId: hqOuId,
      empCode: "OWN-001",
      empLegalFullName: `Owner ${params.slugPrefix}`,
      empJobTitle: "Managing Director",
      empWorkEmail: ownerEmail,
      empJurisdiction: "PH",
      empWorkTimezone: "Asia/Manila",
      empEmploymentType: "REGULAR",
      empLifecycleStatus: "ACTIVE",
      empIsAttendanceTracked: true,
      empActualStartDate: new Date().toISOString().slice(0, 10),
    });

    await tx
      .update(sessions)
      .set({ sesActiveOrgId: orgId })
      .where(eq(sessions.id, ownerSess.sessionId));
  });

  return {
    orgId,
    hqOuId,
    ownerGrpId,
    ownerSession: {
      ...ownerSess,
      memId: ownerMemId,
      empId: ownerEmpId,
    },
    ownerMemId,
    ownerEmpId,
  };
}

describe("Phase B Pass 4C-1 — Live /superadmin, 7+7 Trial / READ_ONLY_ARCHIVE & EmailProvider", () => {
  let fixture: SecurityTestFixture;
  let unMfaSuperadmin: ProvisionedUserSession;
  const createdR2Keys: string[] = [];

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
    unMfaSuperadmin = await createExtraTestUserSession(fixture, {
      email: `unmfa.superadmin.${fixture.runTag}@loombrace-sec.example`,
      name: "UnMFA Test Superadmin",
      isSuperadmin: true,
      enrollTotp: true,
      promoteAal2: false,
    });
  }, 60_000);

  afterAll(async () => {
    const storage = getStorageProvider();
    for (const key of createdR2Keys) {
      await storage.deleteStoredObject(key);
      const head = await storage.headStoredObject(key);
      expect(head.exists).toBe(false);
    }
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  }, 60_000);

  // ===========================================================================
  // 1. Superadmin AuthZ Matrix & Zero-PII Control Plane Isolation
  // ===========================================================================
  it("enforces Superadmin AuthZ matrix (401, 403 tenant roles, 403 AAL2) and Zero-PII boundary with immutable audit log", async () => {
    // 1. Unauthenticated -> 401
    const unauthRes = await getSuperadminState(
      makeRequest("/api/superadmin/state")
    );
    expect(unauthRes.status).toBe(401);

    // 2. ORG_OWNER / PEOPLE_ADMIN / PRE_BOARDING -> 403_PLATFORM_SUPERADMIN_REQUIRED
    for (const actor of [
      fixture.tenantA.orgOwner,
      fixture.tenantA.globalAdmin,
      fixture.tenantA.preBoardingUser,
    ]) {
      const res = await getSuperadminState(
        makeRequest("/api/superadmin/state", { cookie: actor.cookieHeader })
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("403_PLATFORM_SUPERADMIN_REQUIRED");
    }

    // 3. Un-MFA Superadmin -> 403_SUPERADMIN_AAL2_REQUIRED
    const unMfaRes = await getSuperadminState(
      makeRequest("/api/superadmin/state", {
        cookie: unMfaSuperadmin.cookieHeader,
      })
    );
    expect(unMfaRes.status).toBe(403);
    const unMfaBody = (await unMfaRes.json()) as { code: string };
    expect(unMfaBody.code).toBe("403_SUPERADMIN_AAL2_REQUIRED");

    // 4. Verified AAL2 Superadmin -> 200 with aggregate metadata and zero employee PII
    const okRes = await getSuperadminState(
      makeRequest("/api/superadmin/state", {
        cookie: fixture.platformSuperadmin.cookieHeader,
      })
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      ok: boolean;
      tenants: Array<{ org_id: string }>;
      telemetry: { totalTenants: number };
    };
    expect(okBody.ok).toBe(true);
    expect(okBody.tenants.some((t) => t.org_id === fixture.tenantA.orgId)).toBe(
      true
    );
    expect(okBody.telemetry.totalTenants).toBeGreaterThanOrEqual(2);

    // 5. Zero-PII probe -> 403_SUPERADMIN_ZERO_PII_SNOOPING + immutable aud_is_superadmin = true row
    const piiRes = await postSuperadminZeroPiiProbe(
      makeRequest("/api/superadmin/zero-pii-probe", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: fixture.tenantA.orgId,
          resourceType: "HEALTH_PEME",
        },
      })
    );
    expect(piiRes.status).toBe(403);
    const piiBody = (await piiRes.json()) as {
      code: string;
      binaryPayload: null;
      clinicalPayload: null;
      r2PresignUrlIssued: boolean;
      auditId: string;
    };
    expect(piiBody.code).toBe("403_SUPERADMIN_ZERO_PII_SNOOPING");
    expect(piiBody.binaryPayload).toBeNull();
    expect(piiBody.clinicalPayload).toBeNull();
    expect(piiBody.r2PresignUrlIssued).toBe(false);
    expect(piiBody.auditId).toBeTruthy();

    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      const [audRow] = await tx
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.audId, piiBody.auditId))
        .limit(1);
      expect(audRow).toBeDefined();
      expect(audRow?.audIsSuperadmin).toBe(true);
      expect(audRow?.audAction).toBe("SUPERADMIN_PII_SNOOPING_BLOCKED");
    });
  }, 30_000);

  // ===========================================================================
  // 2. Guided Pilot, Offline Invoice + Grandfathering & Suspension Kill Switch
  // ===========================================================================
  it("provisions Guided Pilot, applies idempotent Offline Invoice overrides, protects sandbox, and revokes sessions on Suspension", async () => {
    const pilotSlug = `pilot-${fixture.runTag}`;
    const founderEmail = `founder.${fixture.runTag}@pilot-test.example`;

    // Shared mailbox blocked (422_SHARED_MAILBOX_BLOCKED)
    const sharedRes = await postSuperadminGuidedPilots(
      makeRequest("/api/superadmin/guided-pilots", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgName: "Shared Inbox Pilot",
          orgSlug: `${pilotSlug}-bad`,
          jurisdiction: "PH",
          defaultTimezone: "Asia/Manila",
          founderEmail: "hr@pilot-test.example",
          maxActiveEmployees: 30,
          maxStorageBytes: 10 * 1024 * 1024 * 1024,
          maxFileBytes: 10 * 1024 * 1024,
        },
      })
    );
    expect(sharedRes.status).toBe(422);
    expect(((await sharedRes.json()) as { code: string }).code).toBe(
      "422_SHARED_MAILBOX_BLOCKED"
    );

    // Valid 30-day Guided Pilot provisioning -> 200
    const pilotRes = await postSuperadminGuidedPilots(
      makeRequest("/api/superadmin/guided-pilots", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgName: "Visayas BPO Pilot Corp.",
          orgSlug: pilotSlug,
          jurisdiction: "PH",
          defaultTimezone: "Asia/Manila",
          founderEmail,
          maxActiveEmployees: 60,
          maxStorageBytes: 20 * 1024 * 1024 * 1024,
          maxFileBytes: 10 * 1024 * 1024,
          maxOutboundEmails: 2500,
          durationDays: 30,
        },
      })
    );
    expect(pilotRes.status).toBe(200);
    const pilotBody = (await pilotRes.json()) as {
      ok: boolean;
      orgId: string;
      outboxJobId: string | null;
    };
    expect(pilotBody.ok).toBe(true);
    fixture.createdOrgIds.push(pilotBody.orgId);

    // Register auto-created founder user for teardown
    const [founderUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, founderEmail))
      .limit(1);
    if (founderUser) fixture.createdUserIds.push(founderUser.id);

    // Duplicate slug -> 409_DUPLICATE_ORG_SLUG
    const dupSlugRes = await postSuperadminGuidedPilots(
      makeRequest("/api/superadmin/guided-pilots", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgName: "Duplicate Slug Corp.",
          orgSlug: pilotSlug,
          jurisdiction: "PH",
          defaultTimezone: "Asia/Manila",
          founderEmail: `other.${fixture.runTag}@pilot-test.example`,
          maxActiveEmployees: 20,
          maxStorageBytes: 5 * 1024 * 1024 * 1024,
          maxFileBytes: 5 * 1024 * 1024,
        },
      })
    );
    expect(dupSlugRes.status).toBe(409);
    expect(((await dupSlugRes.json()) as { code: string }).code).toBe(
      "409_DUPLICATE_ORG_SLUG"
    );

    // Offline Invoice + Founding Partner ent_overrides_json grandfathering
    const invoicePayload = {
      orgId: pilotBody.orgId,
      invoiceRef: `BANK-PILOT-${fixture.runTag}`,
      currency: "PHP",
      billingInterval: "ANNUAL",
      seatQuantity: 80,
      maxActiveEmployees: 100,
      maxStorageBytes: 50 * 1024 * 1024 * 1024,
      maxFileBytes: 10 * 1024 * 1024,
      maxOutboundEmails: 10_000,
      overrides: {
        grandfathered_unit_rate: 99,
        currency: "PHP",
        locked_months: 24,
        contract_ref: `FP-LOCK-${fixture.runTag}`,
      },
    };

    const invRes1 = await postSuperadminOfflineInvoices(
      makeRequest("/api/superadmin/offline-invoices", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: invoicePayload,
      })
    );
    expect(invRes1.status).toBe(200);
    const invBody1 = (await invRes1.json()) as {
      ok: boolean;
      idempotentReplay: boolean;
    };
    expect(invBody1.ok).toBe(true);
    expect(invBody1.idempotentReplay).toBe(false);

    // Idempotent replay with same invoiceRef -> 200 idempotentReplay = true
    const invRes2 = await postSuperadminOfflineInvoices(
      makeRequest("/api/superadmin/offline-invoices", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: invoicePayload,
      })
    );
    expect(invRes2.status).toBe(200);
    const invBody2 = (await invRes2.json()) as {
      ok: boolean;
      idempotentReplay: boolean;
    };
    expect(invBody2.idempotentReplay).toBe(true);

    // Verify entitlements + overrides persisted in Postgres
    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, pilotBody.orgId))
        .limit(1);
      expect(ent?.entStatus).toBe("SUBSCRIBED_ACTIVE");
      expect(ent?.entMaxActiveEmployees).toBe(100);
      expect(ent?.entOverridesJson?.grandfathered_unit_rate).toBe(99);

      const subs = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.subOrgId, pilotBody.orgId));
      expect(subs.length).toBe(1);
      expect(subs[0]?.subProvider).toBe("OFFLINE_INVOICE");
    });

    // Sandbox tenant protection (409_SANDBOX_PROTECTED) on both invoice & suspension
    const sandboxOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "sbx-guard",
      orgName: "Sandbox Protection Org",
      isSandbox: true,
      entStatus: "SANDBOX",
    });

    const sbxInvRes = await postSuperadminOfflineInvoices(
      makeRequest("/api/superadmin/offline-invoices", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          ...invoicePayload,
          orgId: sandboxOrg.orgId,
          invoiceRef: `BANK-SBX-${fixture.runTag}`,
        },
      })
    );
    expect(sbxInvRes.status).toBe(409);
    expect(((await sbxInvRes.json()) as { code: string }).code).toBe(
      "409_SANDBOX_PROTECTED"
    );

    const sbxSuspRes = await patchSuperadminSuspension(
      makeRequest(`/api/superadmin/tenants/${sandboxOrg.orgId}/suspension`, {
        method: "PATCH",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          action: "SUSPEND",
          reason: "Testing sandbox protection boundary.",
          confirmed: true,
        },
      }),
      { params: Promise.resolve({ orgId: sandboxOrg.orgId }) }
    );
    expect(sbxSuspRes.status).toBe(409);
    expect(((await sbxSuspRes.json()) as { code: string }).code).toBe(
      "409_SANDBOX_PROTECTED"
    );

    // Suspension kill switch on a real tenant revokes 100% of active sessions
    const suspOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "susp-kill",
      orgName: "Suspension Kill Switch Org",
      entStatus: "SUBSCRIBED_ACTIVE",
    });

    // Unchecked confirmation -> 422_CONFIRMATION_REQUIRED
    const noConfirmRes = await patchSuperadminSuspension(
      makeRequest(`/api/superadmin/tenants/${suspOrg.orgId}/suspension`, {
        method: "PATCH",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          action: "SUSPEND",
          reason: "AUP enforcement review hold.",
          confirmed: false,
        },
      }),
      { params: Promise.resolve({ orgId: suspOrg.orgId }) }
    );
    expect(noConfirmRes.status).toBe(422);
    expect(((await noConfirmRes.json()) as { code: string }).code).toBe(
      "422_CONFIRMATION_REQUIRED"
    );

    // Confirmed suspension -> 200 and 0 remaining sessions for tenant owner
    const suspendRes = await patchSuperadminSuspension(
      makeRequest(`/api/superadmin/tenants/${suspOrg.orgId}/suspension`, {
        method: "PATCH",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          action: "SUSPEND",
          reason: "AUP enforcement suspension kill switch verification.",
          confirmed: true,
        },
      }),
      { params: Promise.resolve({ orgId: suspOrg.orgId }) }
    );
    expect(suspendRes.status).toBe(200);
    const suspendBody = (await suspendRes.json()) as {
      ok: boolean;
      revokedSessionsCount: number;
    };
    expect(suspendBody.ok).toBe(true);
    expect(suspendBody.revokedSessionsCount).toBeGreaterThanOrEqual(1);

    const remainingSessions = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, suspOrg.ownerSession.userId));
    expect(remainingSessions.length).toBe(0);

    // Reactivate restores previous status
    const reactRes = await patchSuperadminSuspension(
      makeRequest(`/api/superadmin/tenants/${suspOrg.orgId}/suspension`, {
        method: "PATCH",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          action: "REACTIVATE",
          reason: "AUP hold cleared by legal review.",
          confirmed: true,
        },
      }),
      { params: Promise.resolve({ orgId: suspOrg.orgId }) }
    );
    expect(reactRes.status).toBe(200);
    expect(
      ((await reactRes.json()) as { nextStatus: string }).nextStatus
    ).toBe("SUBSCRIBED_ACTIVE");
  }, 45_000);

  // ===========================================================================
  // 3. Atomic Dual-Proof Hostile Sole-Owner Recovery (`E-03` / `SEC-06`)
  // ===========================================================================
  it("enforces Dual-Proof Hostile Sole-Owner Recovery (412 guards, expiry, atomic swap, session wipe, replay block)", async () => {
    const recoveryDomain = `rec-${fixture.runTag}.example`;
    const recOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "hostile-rec",
      orgName: "Hostile Recovery Test Corp.",
      entStatus: "GUIDED_PILOT",
      trialDaysFromNow: 30,
      verifiedHostname: recoveryDomain,
    });

    // Add 1 direct report under sole owner to verify atomic re-parenting
    const directReportEmpId = randomUUID();
    await withTenantContext(recOrg.orgId, async (tx) => {
      await tx.insert(employees).values({
        empId: directReportEmpId,
        empOrgId: recOrg.orgId,
        empOuId: recOrg.hqOuId,
        empReportsToEmpId: recOrg.ownerEmpId,
        empCode: "REC-002",
        empLegalFullName: "Direct Report Staff",
        empJobTitle: "Operations Analyst",
        empWorkEmail: `analyst@${recoveryDomain}`,
        empJurisdiction: "PH",
        empWorkTimezone: "Asia/Manila",
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: true,
      });
    });

    const successorEmail = `board.chair@${recoveryDomain}`;
    const runtimeLegalSha = createHash("sha256")
      .update(`SEC-CERT-${fixture.runTag}-${recOrg.orgId}`)
      .digest("hex");

    const validLegalProof = {
      boardResolutionRef: `BR-2026-${fixture.runTag}`,
      legalProofSha256: `sha256:${runtimeLegalSha}`,
      notaryCommissionNo: "NC-CEBU-2026-0412",
      edstReference: "EDST-2026-994102",
    };

    // 1. Missing Legal Proof -> 412_DUAL_PROOF_REQUIRED
    const missingLegalRes = await postSuperadminRecoveryTransfer(
      makeRequest("/api/superadmin/recovery/transfer", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          legalProof: {
            boardResolutionRef: "",
            legalProofSha256: "",
            notaryCommissionNo: "",
            edstReference: "",
          },
          successorEmail,
          reason: "Testing missing legal proof rejection.",
          confirmed: true,
        },
      })
    );
    expect(missingLegalRes.status).toBe(412);
    expect(((await missingLegalRes.json()) as { code: string }).code).toBe(
      "412_DUAL_PROOF_REQUIRED"
    );

    // 2. Valid Legal Proof but missing DNS token -> 412_DUAL_PROOF_REQUIRED
    const missingDnsRes = await postSuperadminRecoveryTransfer(
      makeRequest("/api/superadmin/recovery/transfer", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          legalProof: validLegalProof,
          successorEmail,
          reason: "Testing missing DNS proof rejection.",
          confirmed: true,
        },
      })
    );
    expect(missingDnsRes.status).toBe(412);
    expect(((await missingDnsRes.json()) as { code: string }).code).toBe(
      "412_DUAL_PROOF_REQUIRED"
    );

    // 3. Issue 15m token, then expire it -> 412_RECOVERY_TOKEN_EXPIRED
    const issueRes1 = await postSuperadminRecoveryIssueToken(
      makeRequest("/api/superadmin/recovery/issue-token", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: { orgId: recOrg.orgId },
      })
    );
    expect(issueRes1.status).toBe(200);
    const issueBody1 = (await issueRes1.json()) as { token: string };

    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      await tx
        .update(organizationDomains)
        .set({ dmnRecoveryExpiresAt: new Date(Date.now() - 60_000) })
        .where(eq(organizationDomains.dmnOrgId, recOrg.orgId));
    });

    const expiredVerifyRes = await postSuperadminRecoveryVerifyDns(
      makeRequest("/api/superadmin/recovery/verify-dns", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          observedTxtValue: issueBody1.token,
        },
      })
    );
    expect(expiredVerifyRes.status).toBe(412);
    expect(((await expiredVerifyRes.json()) as { code: string }).code).toBe(
      "412_RECOVERY_TOKEN_EXPIRED"
    );

    // 4. Issue fresh token, reject wrong TXT value, then verify matching TXT value
    const issueRes2 = await postSuperadminRecoveryIssueToken(
      makeRequest("/api/superadmin/recovery/issue-token", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: { orgId: recOrg.orgId },
      })
    );
    expect(issueRes2.status).toBe(200);
    const { token: freshToken } = (await issueRes2.json()) as { token: string };

    const wrongTxtRes = await postSuperadminRecoveryVerifyDns(
      makeRequest("/api/superadmin/recovery/verify-dns", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          observedTxtValue: "loombrace-recovery-mismatch",
        },
      })
    );
    expect(wrongTxtRes.status).toBe(412);

    const verifyOkRes = await postSuperadminRecoveryVerifyDns(
      makeRequest("/api/superadmin/recovery/verify-dns", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          observedTxtValue: freshToken,
        },
      })
    );
    expect(verifyOkRes.status).toBe(200);
    expect(((await verifyOkRes.json()) as { code: string }).code).toBe(
      "200_RECOVERY_DNS_VERIFIED"
    );

    // 5. Execute Atomic Dual-Proof Ownership Transfer -> 200
    const transferRes = await postSuperadminRecoveryTransfer(
      makeRequest("/api/superadmin/recovery/transfer", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          legalProof: validLegalProof,
          observedTxtValue: freshToken,
          successorEmail,
          successorFullName: "Board Chair Successor",
          reason: "Hostile sole owner lockout resolved via notarized board resolution and DNS proof.",
          confirmed: true,
        },
      })
    );
    expect(transferRes.status).toBe(200);
    const transferBody = (await transferRes.json()) as {
      ok: boolean;
      auditId: string;
      receipt: {
        step2StripOustedAndReparent: {
          totalRevokedSessions: number;
          reparentedDirectReportsCount: number;
        };
      };
    };
    expect(transferBody.ok).toBe(true);
    expect(
      transferBody.receipt.step2StripOustedAndReparent.totalRevokedSessions
    ).toBeGreaterThanOrEqual(1);
    expect(
      transferBody.receipt.step2StripOustedAndReparent
        .reparentedDirectReportsCount
    ).toBe(1);

    // Register auto-created successor user for teardown
    const [successorUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, successorEmail))
      .limit(1);
    expect(successorUser).toBeDefined();
    if (successorUser) fixture.createdUserIds.push(successorUser.id);

    // Verify atomic database invariants
    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      // Ousted owner terminated, 0 scopes, 0 sessions
      const [oustedMem] = await tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memId, recOrg.ownerMemId))
        .limit(1);
      expect(oustedMem?.memStatus).toBe("TERMINATED");
      expect(oustedMem?.memBaseAccessLevel).not.toBe("ORG_OWNER");

      const oustedScopes = await tx
        .select()
        .from(membershipGroupScopes)
        .where(eq(membershipGroupScopes.mgsMemId, recOrg.ownerMemId));
      expect(oustedScopes.length).toBe(0);

      const oustedSessions = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.userId, recOrg.ownerSession.userId));
      expect(oustedSessions.length).toBe(0);

      // Successor active ORG_OWNER with 0 carried-over sessions (forces fresh AAL2 MFA)
      const [succMem] = await tx
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.memOrgId, recOrg.orgId),
            eq(organizationMemberships.memUsrId, successorUser!.id)
          )
        )
        .limit(1);
      expect(succMem?.memStatus).toBe("ACTIVE");
      expect(succMem?.memBaseAccessLevel).toBe("ORG_OWNER");

      const succSessions = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.userId, successorUser!.id));
      expect(succSessions.length).toBe(0);

      // Direct report re-parented to successor employee
      const [reparentedEmp] = await tx
        .select({ empReportsToEmpId: employees.empReportsToEmpId })
        .from(employees)
        .where(eq(employees.empId, directReportEmpId))
        .limit(1);
      expect(reparentedEmp?.empReportsToEmpId).not.toBe(recOrg.ownerEmpId);
      expect(reparentedEmp?.empReportsToEmpId).toBeTruthy();

      // Single-use recovery token cleared
      const [domainRow] = await tx
        .select()
        .from(organizationDomains)
        .where(eq(organizationDomains.dmnOrgId, recOrg.orgId))
        .limit(1);
      expect(domainRow?.dmnRecoveryToken).toBeNull();
      expect(domainRow?.dmnRecoveryExpiresAt).toBeNull();
      expect(domainRow?.dmnRecoveryVerifiedAt).toBeNull();

      // Superadmin audit log recorded
      const [audRow] = await tx
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.audId, transferBody.auditId))
        .limit(1);
      expect(audRow?.audIsSuperadmin).toBe(true);
      expect(audRow?.audAction).toBe("EMERGENCY_OWNERSHIP_TRANSFER");
    });

    // 6. Replay with previously valid token -> blocked with 412_DUAL_PROOF_REQUIRED
    const replayRes = await postSuperadminRecoveryTransfer(
      makeRequest("/api/superadmin/recovery/transfer", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {
          orgId: recOrg.orgId,
          legalProof: validLegalProof,
          observedTxtValue: freshToken,
          successorEmail: `replay.chair@${recoveryDomain}`,
          reason: "Attempting replay of consumed recovery token.",
          confirmed: true,
        },
      })
    );
    expect(replayRes.status).toBe(412);
    expect(((await replayRes.json()) as { code: string }).code).toBe(
      "412_DUAL_PROOF_REQUIRED"
    );
  }, 45_000);

  // ===========================================================================
  // 4. 7+7 Trial Auto-Extension, READ_ONLY_ARCHIVE & 30-Day Expired Archive Purge
  // ===========================================================================
  it("auto-extends 7+7 trial idempotently, enforces 402 READ_ONLY_ARCHIVE while preserving exports, and purges expired archives + R2 objects", async () => {
    const trialOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "trial-7p7",
      orgName: "Trial Lifecycle SME Corp.",
      entStatus: "TRIAL_ACTIVE",
      trialDaysFromNow: 7,
    });

    // Capture initial expiry
    let initialExpiresMs = 0;
    await withTenantContext(trialOrg.orgId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId))
        .limit(1);
      expect(ent?.entTrialExtended).toBe(false);
      initialExpiresMs = ent!.entExpiresAt!.getTime();
    });

    // Add 1st non-owner staff -> threshold (< 2) not yet reached
    const add1 = await postRosterAction(
      makeRequest("/api/workspace/identity/roster", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: {
          action: "ADD_EMPLOYEE",
          emp_code: "TRL-002",
          emp_legal_full_name: "Staff Member One",
          emp_job_title: "Specialist",
          emp_email: `staff1.${fixture.runTag}@trial-7p7.example`,
          emp_ou_id: trialOrg.hqOuId,
          emp_reports_to_emp_id: trialOrg.ownerEmpId,
          emp_employment_type: "REGULAR",
          is_attendance_tracked: true,
        },
      })
    );
    expect(add1.status).toBe(200);

    await withTenantContext(trialOrg.orgId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId))
        .limit(1);
      expect(ent?.entTrialExtended).toBe(false);
    });

    // Add 2nd non-owner staff -> triggers +7d auto-extension (14d total)
    const add2 = await postRosterAction(
      makeRequest("/api/workspace/identity/roster", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: {
          action: "ADD_EMPLOYEE",
          emp_code: "TRL-003",
          emp_legal_full_name: "Staff Member Two",
          emp_job_title: "Analyst",
          emp_email: `staff2.${fixture.runTag}@trial-7p7.example`,
          emp_ou_id: trialOrg.hqOuId,
          emp_reports_to_emp_id: trialOrg.ownerEmpId,
          emp_employment_type: "REGULAR",
          is_attendance_tracked: true,
        },
      })
    );
    expect(add2.status).toBe(200);

    let extendedExpiresMs = 0;
    await withTenantContext(trialOrg.orgId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId))
        .limit(1);
      expect(ent?.entTrialExtended).toBe(true);
      extendedExpiresMs = ent!.entExpiresAt!.getTime();
      expect(extendedExpiresMs - initialExpiresMs).toBe(7 * 24 * 60 * 60 * 1000);
    });

    // Second milestone (clock-in + clock-out) must be an idempotent no-op
    const clockInRes = await postAttendancePunch(
      makeRequest("/api/workspace/attendance/punches", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: { action: "CLOCK_IN" },
      })
    );
    expect(clockInRes.status).toBe(200);

    const clockOutRes = await postAttendancePunch(
      makeRequest("/api/workspace/attendance/punches", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: { action: "CLOCK_OUT" },
      })
    );
    expect(clockOutRes.status).toBe(200);

    await withTenantContext(trialOrg.orgId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId))
        .limit(1);
      expect(ent!.entExpiresAt!.getTime()).toBe(extendedExpiresMs);

      const extAudits = await tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.audOrgId, trialOrg.orgId),
            eq(auditLogs.audAction, "TRIAL_EXTENDED_7_PLUS_7")
          )
        );
      expect(extAudits.length).toBe(1);
      expect(extAudits[0]?.audActorType).toBe("SYSTEM");
    });

    // Verify shift-completion milestone ALSO triggers +7d on a fresh 1-person trial org
    const shiftTrialOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "trial-shift",
      orgName: "Trial Shift Milestone Corp.",
      entStatus: "TRIAL_ACTIVE",
      trialDaysFromNow: 7,
    });
    expect(
      (
        await postAttendancePunch(
          makeRequest("/api/workspace/attendance/punches", {
            method: "POST",
            cookie: shiftTrialOrg.ownerSession.cookieHeader,
            body: { action: "CLOCK_IN" },
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await postAttendancePunch(
          makeRequest("/api/workspace/attendance/punches", {
            method: "POST",
            cookie: shiftTrialOrg.ownerSession.cookieHeader,
            body: { action: "CLOCK_OUT" },
          })
        )
      ).status
    ).toBe(200);

    await withTenantContext(shiftTrialOrg.orgId, async (tx) => {
      const [ent] = await tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, shiftTrialOrg.orgId))
        .limit(1);
      expect(ent?.entTrialExtended).toBe(true);
    });

    // Store a real 201 PDF binary in StorageProvider on trialOrg BEFORE expiring trial
    const storage = getStorageProvider();
    const docId = randomUUID();
    const pdfKey = buildCanonicalVaultObjectKey({
      orgId: trialOrg.orgId,
      empId: trialOrg.ownerEmpId,
      docId,
      fileName: "trial-archive-contract.pdf",
    });
    createdR2Keys.push(pdfKey);
    const pdfBuf = makeMinimalPdfBuffer(`pass4c1-archive-${fixture.runTag}`);
    const storedPdf = await storage.putFrozenDocumentBuffer({
      objectKey: pdfKey,
      buffer: pdfBuf,
      mimeType: "application/pdf",
    });

    await withTenantContext(trialOrg.orgId, async (tx) => {
      await tx.insert(employeeDocuments).values({
        docId,
        docOrgId: trialOrg.orgId,
        docEmpId: trialOrg.ownerEmpId,
        docOuId: trialOrg.hqOuId,
        docTitle: "Employment Contract",
        docCategory: "CONTRACT_OFFER",
        docIsHealthSpi: false,
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "CIVIL_CONTRACT_4Y",
        docRetentionUntil: "2030-12-31",
        docStorageObjectKey: pdfKey,
        docFileName: "trial-archive-contract.pdf",
        docMimeType: "application/pdf",
        docFileBytes: storedPdf.byteLength,
        docSha256Hash: storedPdf.sha256Hex,
      });
    });

    // Expire trialOrg -> write lazily transitions to READ_ONLY_ARCHIVE and returns 402
    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      await tx
        .update(organizationEntitlements)
        .set({
          entStatus: "TRIAL_ACTIVE",
          entExpiresAt: new Date(Date.now() - 3_600_000),
          entArchivePurgeAt: null,
        })
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId));
    });

    const blockedWriteRes = await postRosterAction(
      makeRequest("/api/workspace/identity/roster", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: {
          action: "ADD_EMPLOYEE",
          emp_code: "TRL-004",
          emp_legal_full_name: "Blocked Write Staff",
          emp_job_title: "Analyst",
          emp_email: `blocked.${fixture.runTag}@trial-7p7.example`,
          emp_ou_id: trialOrg.hqOuId,
          emp_reports_to_emp_id: trialOrg.ownerEmpId,
          emp_employment_type: "REGULAR",
          is_attendance_tracked: true,
        },
      })
    );
    expect(blockedWriteRes.status).toBe(402);
    expect(((await blockedWriteRes.json()) as { code: string }).code).toBe(
      "402_READ_ONLY_ARCHIVE"
    );

    // Verify READ & COMPLIANCE EXPORT endpoints remain 100% accessible (HTTP 200)
    const stateRes = await getWorkspaceState(
      makeRequest("/api/workspace/state", {
        cookie: trialOrg.ownerSession.cookieHeader,
      })
    );
    expect(stateRes.status).toBe(200);
    const stateBody = (await stateRes.json()) as {
      entitlements: { ent_status: string };
    };
    expect(stateBody.entitlements.ent_status).toBe("READ_ONLY_ARCHIVE");

    const csvRes = await getPayrollCsv(
      makeRequest(
        "/api/workspace/attendance/payroll-csv?periodStart=2026-01-01&periodEnd=2026-12-31",
        { cookie: trialOrg.ownerSession.cookieHeader }
      )
    );
    expect(csvRes.status).toBe(200);

    const doleRes = await postVaultDolePacket(
      makeRequest("/api/workspace/vault/dole-packet", {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: {},
      })
    );
    expect(doleRes.status).toBe(200);

    const asirRes = await getComplianceAsir(
      makeRequest("/api/workspace/compliance/asir?year=2026", {
        cookie: trialOrg.ownerSession.cookieHeader,
      })
    );
    expect(asirRes.status).toBe(200);

    const presignGetRes = await postVaultPresignGet(
      makeRequest(`/api/workspace/vault/documents/${docId}/presign-get`, {
        method: "POST",
        cookie: trialOrg.ownerSession.cookieHeader,
        body: {},
      }),
      { params: Promise.resolve({ docId }) }
    );
    expect(presignGetRes.status).toBe(200);

    // Fast-forward 30-day archive purge TTL -> run on-demand purge from /superadmin
    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      await tx
        .update(organizationEntitlements)
        .set({ entArchivePurgeAt: new Date(Date.now() - 3_600_000) })
        .where(eq(organizationEntitlements.entOrgId, trialOrg.orgId));
    });

    const purgeRes = await postSuperadminArchivePurge(
      makeRequest("/api/superadmin/archive-purge", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {},
      })
    );
    expect(purgeRes.status).toBe(200);
    const purgeBody = (await purgeRes.json()) as {
      ok: boolean;
      purgedTenantCount: number;
      purgedTenantIds: string[];
      deletedStorageObjectCount: number;
      revokedSessionsCount: number;
    };
    expect(purgeBody.ok).toBe(true);
    expect(purgeBody.purgedTenantIds).toContain(trialOrg.orgId);
    expect(purgeBody.deletedStorageObjectCount).toBeGreaterThanOrEqual(1);
    expect(purgeBody.revokedSessionsCount).toBeGreaterThanOrEqual(1);

    // Verify stored R2 object is deleted, doc key zeroed, sessions revoked, PII anonymized
    expect((await storage.headStoredObject(pdfKey)).exists).toBe(false);

    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      const [docRow] = await tx
        .select()
        .from(employeeDocuments)
        .where(eq(employeeDocuments.docId, docId))
        .limit(1);
      expect(docRow?.docStorageObjectKey).toBeNull();
      expect(docRow?.docStatus).toBe("DISPOSED");

      const remainingSes = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.userId, trialOrg.ownerSession.userId));
      expect(remainingSes.length).toBe(0);

      const empRows = await tx
        .select()
        .from(employees)
        .where(eq(employees.empOrgId, trialOrg.orgId));
      expect(
        empRows.every((e) => e.empLegalFullName === "PURGED_EXPIRED_TRIAL_SUBJECT")
      ).toBe(true);

      const purgeAudits = await tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.audOrgId, trialOrg.orgId),
            eq(auditLogs.audAction, "EXPIRED_TRIAL_ARCHIVE_PURGED")
          )
        );
      expect(purgeAudits.length).toBe(1);
      expect(purgeAudits[0]?.audIsSuperadmin).toBe(true);
    });

    // Second archive-purge call is cleanly idempotent (0 re-purged)
    const purgeRes2 = await postSuperadminArchivePurge(
      makeRequest("/api/superadmin/archive-purge", {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: {},
      })
    );
    expect(purgeRes2.status).toBe(200);
    expect(
      ((await purgeRes2.json()) as { purgedTenantIds: string[] }).purgedTenantIds
    ).not.toContain(trialOrg.orgId);
  }, 60_000);

  // ===========================================================================
  // 5. Swappable EmailProvider, Quota Enforcement, Outbox Retry & 405 Tamper Probe
  // ===========================================================================
  it("enforces EmailProvider modes, non-blocking QUOTA_EXCEEDED, outbox retry, and live 405_AUDIT_LOG_IMMUTABLE SAVEPOINT probe", async () => {
    // 1. Swappable EmailProvider console + resend missing-key retryable error
    const consoleProvider = getEmailProvider("console");
    const consoleRes = await consoleProvider.sendEmail({
      to: `notify.${fixture.runTag}@loombrace-sec.example`,
      subject: "Console Provider Smoke Test",
      text: "Zero SPI test message.",
      topic: "OUTBOUND_EMAIL_DISPATCH",
      idempotencyKey: `email-smoke-${fixture.runTag}`,
    });
    expect(consoleRes.delivered).toBe(true);
    expect(consoleRes.provider).toBe("console");

    const resendMissingKey = getEmailProvider("resend");
    const prevResendKey = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "";
    try {
      await expect(
        resendMissingKey.sendEmail({
          to: `notify.${fixture.runTag}@loombrace-sec.example`,
          subject: "Missing Key Test",
          text: "Should fail retryably",
          topic: "OUTBOUND_EMAIL_DISPATCH",
          idempotencyKey: `email-resend-missing-${fixture.runTag}`,
        })
      ).rejects.toThrow(EmailDeliveryError);
    } finally {
      if (prevResendKey === undefined) {
        delete process.env.RESEND_API_KEY;
      } else {
        process.env.RESEND_API_KEY = prevResendKey;
      }
    }

    // 2. Outbox QUOTA_EXCEEDED does NOT roll back parent HR onboarding invite
    const quotaOrg = await provisionDedicatedTestOrg(fixture, {
      slugPrefix: "email-quota",
      orgName: "Email Quota Test Corp.",
      entStatus: "SUBSCRIBED_ACTIVE",
      maxOutboundEmails: 0,
    });

    const inviteEmail = `hire.${fixture.runTag}@personal-quota.example`;
    const inviteRes = await postOnboardingInvite(
      makeRequest("/api/workspace/onboarding/invite", {
        method: "POST",
        cookie: quotaOrg.ownerSession.cookieHeader,
        body: {
          empLegalFullName: "Quota Preboarding Hire",
          empPersonalEmail: inviteEmail,
          empJobTitle: "Support Agent",
          empOuId: quotaOrg.hqOuId,
          empReportsToEmpId: quotaOrg.ownerEmpId,
          empTargetStartDate: "2026-12-28",
          checklistTemplateCode: "PH_STANDARD",
        },
      })
    );
    expect(inviteRes.status).toBe(201);
    const inviteBody = (await inviteRes.json()) as {
      ok: boolean;
      usrId: string;
      outboxJobId: string;
    };
    expect(inviteBody.ok).toBe(true);
    fixture.createdUserIds.push(inviteBody.usrId);

    // Verify outbox job was marked QUOTA_EXCEEDED without rolling back invite
    await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
      const [obx] = await tx
        .select()
        .from(outboxJobs)
        .where(eq(outboxJobs.obxId, inviteBody.outboxJobId))
        .limit(1);
      expect(obx?.obxStatus).toBe("QUOTA_EXCEEDED");
      expect(obx?.obxLastErrorCode).toBe("OUTBOUND_EMAIL_QUOTA_EXCEEDED");

      // Raise quota so Superadmin retry dispatches cleanly to COMPLETED
      await tx
        .update(organizationEntitlements)
        .set({ entMaxOutboundEmails: 500 })
        .where(eq(organizationEntitlements.entOrgId, quotaOrg.orgId));
    });

    // 3. Requeue & dispatch via POST /api/superadmin/outbox/[obxId]/retry -> 200 COMPLETED
    const retryRes = await postSuperadminOutboxRetry(
      makeRequest(`/api/superadmin/outbox/${inviteBody.outboxJobId}/retry`, {
        method: "POST",
        cookie: fixture.platformSuperadmin.cookieHeader,
        body: { dispatchNow: true },
      }),
      { params: Promise.resolve({ obxId: inviteBody.outboxJobId }) }
    );
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as {
      ok: boolean;
      finalStatus: string;
    };
    expect(retryBody.ok).toBe(true);
    expect(retryBody.finalStatus).toBe("COMPLETED");

    // 4. Transient delivery error -> FAILED_RETRY backoff -> DEAD_LETTER at maxAttempts
    let failingJobId = "";
    const prevResendKey2 = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "";
    try {
      await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
        const [inserted] = await tx
          .insert(outboxJobs)
          .values({
            obxOrgId: quotaOrg.orgId,
            obxJobType: "OUTBOUND_EMAIL_DISPATCH",
            obxIdempotencyKey: `obx-backoff-${fixture.runTag}`,
            obxStatus: "PENDING",
            obxPayloadJson: {
              to: `backoff.${fixture.runTag}@email-quota.example`,
              subject: "Backoff Test",
              text: "Testing retry backoff and dead-letter transition.",
            },
            obxAttemptCount: 0,
            obxMaxAttempts: 2,
          })
          .returning();
        failingJobId = inserted.obxId;

        const fail1 = await processOutboxJob(tx, inserted, {
          emailProvider: resendMissingKey,
        });
        expect(fail1.status).toBe("FAILED_RETRY");

        const [after1] = await tx
          .select()
          .from(outboxJobs)
          .where(eq(outboxJobs.obxId, failingJobId))
          .limit(1);
        expect(after1?.obxNextRetryAt).not.toBeNull();
        expect(after1?.obxAttemptCount).toBe(1);

        const fail2 = await processOutboxJob(tx, after1!, {
          emailProvider: resendMissingKey,
        });
        expect(fail2.status).toBe("DEAD_LETTER");
      });
    } finally {
      if (prevResendKey2 === undefined) {
        delete process.env.RESEND_API_KEY;
      } else {
        process.env.RESEND_API_KEY = prevResendKey2;
      }
    }

    // 5. Live SAVEPOINT Audit Tamper Probe (UPDATE & DELETE -> 405_AUDIT_LOG_IMMUTABLE)
    for (const operation of ["UPDATE", "DELETE"] as const) {
      const tamperRes = await postSuperadminAuditTamperProbe(
        makeRequest("/api/superadmin/audit-tamper-probe", {
          method: "POST",
          cookie: fixture.platformSuperadmin.cookieHeader,
          body: { operation },
        })
      );
      expect(tamperRes.status).toBe(405);
      const tamperBody = (await tamperRes.json()) as {
        blocked: boolean;
        code: string;
        pgErrorCode: string | null;
        auditId: string;
      };
      expect(tamperBody.blocked).toBe(true);
      expect(tamperBody.code).toBe("405_AUDIT_LOG_IMMUTABLE");
      expect(tamperBody.pgErrorCode).toBe("42501");

      await withSuperadminContext(fixture.platformSuperadmin.userId, async (tx) => {
        const [audRow] = await tx
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.audId, tamperBody.auditId))
          .orderBy(desc(auditLogs.audCreatedAt))
          .limit(1);
        expect(audRow?.audIsSuperadmin).toBe(true);
        expect(audRow?.audAction).toBe("AUDIT_TAMPER_BLOCKED");
      });
    }
  }, 45_000);
});
