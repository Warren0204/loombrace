import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getSessionContext } from "@/app/api/auth/session-context/route";
import { POST as postTotpReverify } from "@/app/api/auth/totp-reverify/route";
import { POST as postBetterAuth } from "@/app/api/auth/[...all]/route";
import { db, getSqlClient } from "@/db";
import { accounts, sessions, twoFactors, users } from "@/db/schema/01-auth";
import { subscriptions } from "@/db/schema/02-tenant-billing";
import {
  employees,
  organizationMemberships,
} from "@/db/schema/03-identity-org";
import { employeeDocuments, esignEnvelopes } from "@/db/schema/04-vault-esign";
import { probationPlans } from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  computeTotpCodeForStep,
  TOTP_PERIOD_SECONDS,
  verifyTotpWithReplayGuard,
} from "@/lib/auth";
import { validatePassword } from "@/lib/auth/password-policy";
import {
  assertCanAccessPeme,
  assertNotSelfApproval,
  assertPrivilegeCeiling,
  assertReportingTreeScope,
  assertRouteAccess,
  AuthzError,
  getVerifiedSessionContext,
  requireAal2,
} from "@/lib/authz";
import { createInitialPlatformTenants } from "@/lib/fixtures/superadmin";
import {
  computeCanonicalCriteriaSha256,
  verifyLockedCriteriaIntegrity,
} from "@/lib/probation/criteria-integrity";
import {
  issueRecoveryDnsToken,
  validateDualProofHostileRecovery,
  verifyRecoveryDnsTxt,
} from "@/lib/superadmin/control-plane";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  TEST_PASSPHRASE,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

function cookieHeaders(cookie: string): Headers {
  return new Headers({ cookie });
}

function expectAuthzCode(fn: () => void, expectedCode: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AuthzError);
  expect((caught as AuthzError).code).toBe(expectedCode);
}

async function expectAsyncAuthzCode(
  fn: () => Promise<unknown>,
  expectedCode: string
): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(AuthzError);
  expect((caught as AuthzError).code).toBe(expectedCode);
}

/**
 * Strips JavaScript/TypeScript comments while preserving string literals so
 * static storage-hygiene scans inspect executable code only.
 */
function stripCommentsPreservingStrings(source: string): string {
  return source.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (match) => {
      if (match.startsWith("//") || match.startsWith("/*")) {
        return "";
      }
      return match;
    }
  );
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Loombrace Live PostgreSQL RLS, Triggers & AuthZ Security Gates", () => {
  let fixture: SecurityTestFixture;

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
  });

  afterAll(async () => {
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  });

  // ===========================================================================
  // SEC-01: Cross-Tenant RLS Isolation & Pooled Zero-Bleed
  // ===========================================================================
  describe("SEC-01: Cross-Tenant RLS Isolation & Pooled Zero-Bleed", () => {
    it("returns 0 rows when Tenant A queries known Tenant B emp_id and doc_id", async () => {
      const crossEmpRows = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({ empId: employees.empId })
            .from(employees)
            .where(eq(employees.empId, fixture.tenantB.targetEmpId))
      );
      expect(crossEmpRows).toHaveLength(0);

      const crossDocRows = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({ docId: employeeDocuments.docId })
            .from(employeeDocuments)
            .where(eq(employeeDocuments.docId, fixture.tenantB.targetDocId))
      );
      expect(crossDocRows).toHaveLength(0);
    });

    it("prevents pooled GUC bleed across consecutive Tenant A -> Tenant B -> nil UUID queries", async () => {
      const tenantAIds = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({ empOrgId: employees.empOrgId, empId: employees.empId })
            .from(employees)
      );
      expect(tenantAIds.length).toBeGreaterThan(0);
      expect(
        tenantAIds.every((row) => row.empOrgId === fixture.tenantA.orgId)
      ).toBe(true);

      const tenantBIds = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) =>
          tx
            .select({ empOrgId: employees.empOrgId, empId: employees.empId })
            .from(employees)
      );
      expect(tenantBIds.length).toBeGreaterThan(0);
      expect(
        tenantBIds.every((row) => row.empOrgId === fixture.tenantB.orgId)
      ).toBe(true);

      const nilRows = await withTenantContext(NIL_UUID, async (tx) =>
        tx.select({ empId: employees.empId }).from(employees)
      );
      expect(nilRows).toHaveLength(0);
    });

    it("verifies loombrace_app has rolbypassrls = false, rolsuper = false, rolcanlogin = false", async () => {
      const rawSql = getSqlClient();
      const rows = await rawSql`
        SELECT rolname, rolbypassrls, rolsuper, rolcanlogin
        FROM pg_roles
        WHERE rolname = 'loombrace_app'
      `;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.rolbypassrls).toBe(false);
      expect(rows[0]?.rolsuper).toBe(false);
      expect(rows[0]?.rolcanlogin).toBe(false);
    });
  });

  // ===========================================================================
  // SEC-02: PEME Health Wall & Scoped HRBP OU Isolation
  // ===========================================================================
  describe("SEC-02: PEME Health Wall & Scoped HRBP OU Isolation", () => {
    it("blocks PEOPLE_MANAGER, PLATFORM_SUPERADMIN, and out-of-OU HRBP while permitting AAL2 ORG_OWNER and in-scope PEOPLE_ADMIN", async () => {
      const [ownerCtx, globalAdminCtx, hrbpCtx, managerCtx, superadminCtx] =
        await Promise.all([
          getVerifiedSessionContext(
            cookieHeaders(fixture.tenantA.orgOwner.cookieHeader)
          ),
          getVerifiedSessionContext(
            cookieHeaders(fixture.tenantA.globalAdmin.cookieHeader)
          ),
          getVerifiedSessionContext(
            cookieHeaders(fixture.tenantA.scopedHrbp.cookieHeader)
          ),
          getVerifiedSessionContext(
            cookieHeaders(fixture.tenantA.peopleManager.cookieHeader)
          ),
          getVerifiedSessionContext(
            cookieHeaders(fixture.platformSuperadmin.cookieHeader)
          ),
        ]);

      // PEOPLE_MANAGER hard-blocked on PEME
      expectAuthzCode(
        () => assertCanAccessPeme(managerCtx, "/hq/operations/"),
        "403_PEME_MANAGER_BLOCKED"
      );

      // PLATFORM_SUPERADMIN hard-blocked on tenant PEME
      expectAuthzCode(
        () => assertCanAccessPeme(superadminCtx, "/hq/operations/"),
        "403_SUPERADMIN_ZERO_PII_SNOOPING"
      );

      // Scoped HRBP (/hq/operations/) blocked on out-of-OU Finance PEME
      expectAuthzCode(
        () => assertCanAccessPeme(hrbpCtx, "/hq/finance/"),
        "403_OUT_OF_OU_SCOPE"
      );

      // Permitted actors: AAL2 ORG_OWNER, Global PEOPLE_ADMIN, and in-scope HRBP
      expect(() => assertCanAccessPeme(ownerCtx, "/hq/finance/")).not.toThrow();
      expect(() =>
        assertCanAccessPeme(globalAdminCtx, "/hq/finance/")
      ).not.toThrow();
      expect(() =>
        assertCanAccessPeme(hrbpCtx, "/hq/operations/")
      ).not.toThrow();

      // Manager recursive reporting tree never widens to same-OU non-subordinates
      await expect(
        assertReportingTreeScope(
          managerCtx,
          fixture.tenantA.directReportEmp.empId!
        )
      ).resolves.toBeUndefined();

      await expectAsyncAuthzCode(
        () =>
          assertReportingTreeScope(
            managerCtx,
            fixture.tenantA.sameOuPeerEmp.empId!
          ),
        "403_OUT_OF_REPORTING_TREE"
      );
    });
  });

  // ===========================================================================
  // SEC-03: NIST SP 800-63B-4 AAL2 Auth, Replay Guard & Idle Timeout
  // ===========================================================================
  describe("SEC-03: NIST SP 800-63B-4 AAL2 Auth, TOTP Replay Guard & Idle Timeout", () => {
    it("enforces single-factor >=15-char passphrase (spaces/Unicode) vs AAL2 >=8-char policy and blocks shared mailboxes", async () => {
      const shortSingleFactor = validatePassword("14charspass123", {
        requiresMfa: false,
      });
      expect(shortSingleFactor.valid).toBe(false);

      const unicodePassphrase = validatePassword("mabuhay cebu 🇵🇭!", {
        requiresMfa: false,
      });
      expect(unicodePassphrase.valid).toBe(true);

      const aal2EightChar = validatePassword("alllower", {
        requiresMfa: true,
      });
      expect(aal2EightChar.valid).toBe(true);

      // Better Auth signup hook rejects generic role mailboxes with HTTP 422
      const appOrigin = (
        process.env.APP_URL?.trim() || "http://localhost:3000"
      ).replace(/\/+$/, "");
      const sharedRes = await postBetterAuth(
        new Request(`${appOrigin}/api/auth/sign-up/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: appOrigin,
          },
          body: JSON.stringify({
            name: "Shared HR Inbox",
            email: `hr@sec-a-${fixture.runTag}.example`,
            password: "valid aal2 passphrase",
          }),
        })
      );
      expect(sharedRes.status).toBe(422);
      const sharedBody = (await sharedRes.json()) as { code?: string };
      expect(sharedBody.code).toBe("422_SHARED_MAILBOX_BLOCKED");
    });

    it("rejects un-MFA'd PEOPLE_ADMIN via requireAal2(), accepts single-use TOTP once -> promotes AAL2 -> rejects replay, and revokes >60m idle admin session", async () => {
      const admin = fixture.tenantA.unMfaAdmin;

      // 1. Un-MFA'd PEOPLE_ADMIN (AAL1) fails requireAal2()
      const aal1Ctx = await getVerifiedSessionContext(
        cookieHeaders(admin.cookieHeader)
      );
      expect(aal1Ctx.session.aalLevel).toBe("AAL1");
      expect(aal1Ctx.session.requiresAal2).toBe(true);
      expectAuthzCode(() => requireAal2(aal1Ctx), "403_AAL2_MFA_REQUIRED");

      // 2. Fresh 30s TOTP code succeeds once, promotes ses_aal_level = 'AAL2'
      const fixedNowMs = Date.now();
      const step = Math.floor(fixedNowMs / (TOTP_PERIOD_SECONDS * 1000));
      const validCode = computeTotpCodeForStep(
        Buffer.from(admin.totpRawSecret!, "utf8"),
        step
      );

      const firstVerify = await verifyTotpWithReplayGuard(
        admin.userId,
        validCode,
        {
          sessionToken: admin.sessionToken,
          nowMs: fixedNowMs,
        }
      );
      expect(firstVerify.ok).toBe(true);
      if (firstVerify.ok) {
        expect(firstVerify.httpStatus).toBe(200);
        expect(firstVerify.aalLevel).toBe("AAL2");
        expect(firstVerify.step).toBe(step);
      }

      // Verify PostgreSQL session promotion & tfa_last_used_step persistence
      const [promotedSession] = await db
        .select({ sesAalLevel: sessions.sesAalLevel })
        .from(sessions)
        .where(eq(sessions.id, admin.sessionId))
        .limit(1);
      expect(promotedSession?.sesAalLevel).toBe("AAL2");

      const [updatedFactor] = await db
        .select({ tfaLastUsedStep: twoFactors.tfaLastUsedStep })
        .from(twoFactors)
        .where(eq(twoFactors.userId, admin.userId))
        .limit(1);
      expect(updatedFactor?.tfaLastUsedStep).toBe(step);

      // 3. Immediate replay of the exact same 30s TOTP code fails with 409_TOTP_CODE_ALREADY_USED
      const replayVerify = await verifyTotpWithReplayGuard(
        admin.userId,
        validCode,
        {
          sessionToken: admin.sessionToken,
          nowMs: fixedNowMs,
        }
      );
      expect(replayVerify.ok).toBe(false);
      if (!replayVerify.ok) {
        expect(replayVerify.httpStatus).toBe(409);
        expect(replayVerify.code).toBe("409_TOTP_CODE_ALREADY_USED");
      }

      // 4. Promoted session now passes requireAal2()
      const aal2Ctx = await getVerifiedSessionContext(
        cookieHeaders(admin.cookieHeader)
      );
      expect(aal2Ctx.session.aalLevel).toBe("AAL2");
      expect(() => requireAal2(aal2Ctx)).not.toThrow();

      // 5. Idle > 60m revokes admin session with 401_SESSION_IDLE_EXPIRED
      const expiredLastActiveAt = new Date(Date.now() - 61 * 60_000);
      await db
        .update(sessions)
        .set({ sesLastActiveAt: expiredLastActiveAt })
        .where(eq(sessions.id, admin.sessionId));

      await expectAsyncAuthzCode(
        () => getVerifiedSessionContext(cookieHeaders(admin.cookieHeader)),
        "401_SESSION_IDLE_EXPIRED"
      );

      // Confirm session row was deleted in PostgreSQL
      const remaining = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.id, admin.sessionId));
      expect(remaining).toHaveLength(0);
    });
  });

  // ===========================================================================
  // SEC-04: Pre-Boarding Sandbox Isolation
  // ===========================================================================
  describe("SEC-04: Pre-Boarding Sandbox Isolation", () => {
    it("isolates PRE_BOARDING strictly to /preboarding, /api/preboarding/me/*, and /api/esign/me/*", async () => {
      const preCtx = await getVerifiedSessionContext(
        cookieHeaders(fixture.tenantA.preBoardingUser.cookieHeader)
      );
      expect(preCtx.baseAccessLevel).toBe("PRE_BOARDING");

      const blockedPaths = [
        "/dashboard",
        "/roster",
        "/operations",
        "/api/attendance",
        "/api/directory",
        "/api/org-units",
        "/api/preboarding/me/../directory",
        "/preboarding/%2e%2e/dashboard",
      ];
      for (const blockedPath of blockedPaths) {
        expectAuthzCode(
          () => assertRouteAccess(preCtx, blockedPath),
          "403_PRE_BOARDING_SANDBOX_ISOLATED"
        );
      }

      const allowedPaths = [
        "/preboarding",
        "/api/preboarding/me/profile",
        "/api/preboarding/me/checklist",
        "/api/esign/me/envelopes",
      ];
      for (const allowedPath of allowedPaths) {
        expect(() => assertRouteAccess(preCtx, allowedPath)).not.toThrow();
      }
    });
  });

  // ===========================================================================
  // SEC-05: Privilege Ceiling & Anti-Self-Approval
  // ===========================================================================
  describe("SEC-05: Privilege Ceiling & Anti-Self-Approval", () => {
    it("blocks Scoped HRBP (Rank 70) from Rank 80/100 grants, out-of-OU grants, and self-approval", async () => {
      const hrbpCtx = await getVerifiedSessionContext(
        cookieHeaders(fixture.tenantA.scopedHrbp.cookieHeader)
      );
      expect(hrbpCtx.privilegeRank).toBe(70);

      expectAuthzCode(
        () => assertPrivilegeCeiling(hrbpCtx, 80, "/hq/operations/"),
        "403_PRIVILEGE_CEILING"
      );
      expectAuthzCode(
        () => assertPrivilegeCeiling(hrbpCtx, 100, "/hq/operations/"),
        "403_PRIVILEGE_CEILING"
      );
      expectAuthzCode(
        () => assertPrivilegeCeiling(hrbpCtx, 50, "/hq/finance/"),
        "403_OUT_OF_OU_SCOPE"
      );
      expect(() =>
        assertPrivilegeCeiling(hrbpCtx, 50, "/hq/operations/")
      ).not.toThrow();

      // Anti-Self-Approval on own mem_id
      expectAuthzCode(
        () => assertNotSelfApproval(hrbpCtx, hrbpCtx.membership!.memId),
        "403_SELF_APPROVAL_BLOCKED"
      );
      expect(() =>
        assertNotSelfApproval(hrbpCtx, fixture.tenantA.directReportEmp.memId!)
      ).not.toThrow();
    });
  });

  // ===========================================================================
  // SEC-06: Last Owner Guard, Atomic 4-Step Offboarding & Dual-Proof Recovery
  // ===========================================================================
  describe("SEC-06: Last Owner Guard, 4-Step Offboarding & Dual-Proof Recovery", () => {
    it("raises 409_LAST_ORG_OWNER (trg_protect_last_org_owner) when demoting, deactivating, or deleting sole ORG_OWNER", async () => {
      const soleMemId = fixture.tenantB.soleOwner.memId!;

      // Demote sole ORG_OWNER -> blocked by PostgreSQL trigger
      let demoteErr: unknown;
      try {
        await withTenantContext(fixture.tenantB.orgId, async (tx) =>
          tx
            .update(organizationMemberships)
            .set({ memBaseAccessLevel: "PEOPLE_ADMIN" })
            .where(eq(organizationMemberships.memId, soleMemId))
        );
      } catch (err) {
        demoteErr = err;
      }
      const parsedDemote = extractPgError(demoteErr);
      expect(parsedDemote.code).toBe("23514");
      expect(parsedDemote.message).toContain("409_LAST_ORG_OWNER");

      // Deactivate sole ORG_OWNER -> blocked
      let deactivateErr: unknown;
      try {
        await withTenantContext(fixture.tenantB.orgId, async (tx) =>
          tx
            .update(organizationMemberships)
            .set({ memStatus: "TERMINATED" })
            .where(eq(organizationMemberships.memId, soleMemId))
        );
      } catch (err) {
        deactivateErr = err;
      }
      const parsedDeactivate = extractPgError(deactivateErr);
      expect(parsedDeactivate.code).toBe("23514");
      expect(parsedDeactivate.message).toContain("409_LAST_ORG_OWNER");

      // Delete sole ORG_OWNER directly -> blocked
      let deleteErr: unknown;
      try {
        await withTenantContext(fixture.tenantB.orgId, async (tx) =>
          tx
            .delete(organizationMemberships)
            .where(eq(organizationMemberships.memId, soleMemId))
        );
      } catch (err) {
        deleteErr = err;
      }
      const parsedDelete = extractPgError(deleteErr);
      expect(parsedDelete.code).toBe("23514");
      expect(parsedDelete.message).toContain("409_LAST_ORG_OWNER");
    });

    it("executes atomic 4-step executive offboarding (re-parent direct reports, revoke sessions, terminate membership & employee)", async () => {
      const backupUserId = randomUUID();
      const reportUserId = randomUUID();
      fixture.createdUserIds.push(backupUserId, reportUserId);

      const passwordHash = await hashPassword(TEST_PASSPHRASE);
      await db.insert(users).values([
        {
          id: backupUserId,
          email: `coowner.${fixture.runTag}@sec-b.example`,
          emailVerified: true,
          name: "Backup Co-Owner B",
          twoFactorEnabled: true,
        },
        {
          id: reportUserId,
          email: `direct.${fixture.runTag}@sec-b.example`,
          emailVerified: true,
          name: "Direct Report B",
          twoFactorEnabled: false,
        },
      ]);
      await db.insert(accounts).values({
        id: randomUUID(),
        userId: backupUserId,
        accountId: backupUserId,
        providerId: "credential",
        password: passwordHash,
      });

      const backupMemId = randomUUID();
      const backupEmpId = randomUUID();
      const reportMemId = randomUUID();
      const reportEmpId = randomUUID();

      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        await tx.insert(organizationMemberships).values([
          {
            memId: backupMemId,
            memOrgId: fixture.tenantB.orgId,
            memUsrId: backupUserId,
            memBaseAccessLevel: "ORG_OWNER",
            memStatus: "ACTIVE",
            memPrimaryGrpId: fixture.tenantB.ownerGrpId,
          },
          {
            memId: reportMemId,
            memOrgId: fixture.tenantB.orgId,
            memUsrId: reportUserId,
            memBaseAccessLevel: "EMPLOYEE",
            memStatus: "ACTIVE",
            memPrimaryGrpId: fixture.tenantB.employeeGrpId,
          },
        ]);

        await tx.insert(employees).values([
          {
            empId: backupEmpId,
            empOrgId: fixture.tenantB.orgId,
            empMemId: backupMemId,
            empOuId: fixture.tenantB.hqOuId,
            empReportsToEmpId: null,
            empCode: "SECB-002",
            empLegalFullName: "Backup Co-Owner B",
            empJobTitle: "Co-Founder",
            empWorkEmail: `coowner.${fixture.runTag}@sec-b.example`,
            empEmploymentType: "REGULAR",
            empLifecycleStatus: "ACTIVE",
          },
          {
            empId: reportEmpId,
            empOrgId: fixture.tenantB.orgId,
            empMemId: reportMemId,
            empOuId: fixture.tenantB.hqOuId,
            empReportsToEmpId: fixture.tenantB.soleOwner.empId!,
            empCode: "SECB-003",
            empLegalFullName: "Direct Report B",
            empJobTitle: "Operations Analyst",
            empWorkEmail: `direct.${fixture.runTag}@sec-b.example`,
            empEmploymentType: "REGULAR",
            empLifecycleStatus: "ACTIVE",
          },
        ]);
      });

      // Atomic 4-step offboarding of original owner inside single transaction
      const now = new Date();
      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        // Step 1: Re-parent direct reports
        await tx
          .update(employees)
          .set({ empReportsToEmpId: backupEmpId, empUpdatedAt: now })
          .where(
            eq(employees.empReportsToEmpId, fixture.tenantB.soleOwner.empId!)
          );

        // Step 2: Terminate membership (succeeds because backup ORG_OWNER is active)
        await tx
          .update(organizationMemberships)
          .set({
            memStatus: "TERMINATED",
            memTerminatedAt: now,
            memUpdatedAt: now,
          })
          .where(
            eq(organizationMemberships.memId, fixture.tenantB.soleOwner.memId!)
          );

        // Step 3: Revoke 100% active sessions for offboarded executive
        await tx
          .delete(sessions)
          .where(eq(sessions.userId, fixture.tenantB.soleOwner.userId));

        // Step 4: Soft-deactivate employee record
        await tx
          .update(employees)
          .set({
            empLifecycleStatus: "TERMINATED",
            empSeparatedAt: now,
            empUpdatedAt: now,
          })
          .where(eq(employees.empId, fixture.tenantB.soleOwner.empId!));
      });

      // Assert all 4 post-conditions in PostgreSQL
      const verification = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => {
          const [reparented] = await tx
            .select({ empReportsToEmpId: employees.empReportsToEmpId })
            .from(employees)
            .where(eq(employees.empId, reportEmpId))
            .limit(1);

          const [terminatedEmp] = await tx
            .select({ empLifecycleStatus: employees.empLifecycleStatus })
            .from(employees)
            .where(eq(employees.empId, fixture.tenantB.soleOwner.empId!))
            .limit(1);

          const [terminatedMem] = await tx
            .select({ memStatus: organizationMemberships.memStatus })
            .from(organizationMemberships)
            .where(
              eq(organizationMemberships.memId, fixture.tenantB.soleOwner.memId!)
            )
            .limit(1);

          return { reparented, terminatedEmp, terminatedMem };
        }
      );

      expect(verification.reparented?.empReportsToEmpId).toBe(backupEmpId);
      expect(verification.terminatedEmp?.empLifecycleStatus).toBe("TERMINATED");
      expect(verification.terminatedMem?.memStatus).toBe("TERMINATED");

      const remainingSessions = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, fixture.tenantB.soleOwner.userId));
      expect(remainingSessions).toHaveLength(0);
    });

    it("rejects /superadmin Dual-Proof Hostile Recovery with 412 without live _recovery DNS verification", () => {
      const platformTenants = createInitialPlatformTenants();
      const targetTenant = platformTenants.find(
        (t) => !t.org_is_sandbox && t.domain.dmn_status === "VERIFIED"
      )!;
      const actor = {
        actorRole: "PLATFORM_SUPERADMIN" as const,
        aal2Verified: true,
        isSandboxSession: false,
        actorEmail: "ops.superadmin@loombrace.example",
      };
      const legalProof = {
        boardResolutionRef: "BR-2026-0091",
        legalProofSha256: "sha256:abcdef12…90ab",
        notaryCommissionNo: "NC-2026-CEB-0418",
        edstReference: "EDST-2026-091842",
      };

      // Missing DNS token / unverified _recovery TXT fails with 412
      const blocked = validateDualProofHostileRecovery({
        actor,
        tenant: targetTenant,
        legalProof,
        dnsProof: {
          dnsTxtVerified: false,
          observedTxtValue: "",
        },
        successor: {
          email: `board.successor@${targetTenant.domain.dmn_hostname}`,
          fullName: "Board Successor",
        },
        reason: "Hostile sole-owner lockout recovery per notarized board resolution.",
        confirmationChecked: true,
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.httpStatus).toBe(412);
        expect(blocked.code).toBe("412_DNS_RECOVERY_PROOF_REQUIRED");
      }

      // Issue 15m token -> verify _recovery TXT -> succeed -> single-use token cleared -> replay fails 412
      const issued = issueRecoveryDnsToken({ actor, tenant: targetTenant });
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;

      const verified = verifyRecoveryDnsTxt({
        actor,
        tenant: issued.updatedTenant,
        observedTxtValue: issued.token,
      });
      expect(verified.ok).toBe(true);
      if (!verified.ok) return;

      const completed = validateDualProofHostileRecovery({
        actor,
        tenant: verified.updatedTenant,
        legalProof,
        dnsProof: {
          dnsTxtVerified: true,
          observedTxtValue: issued.token,
          dnsVerifiedAtUtc: verified.verifiedAtUtc,
        },
        successor: {
          email: `board.successor@${targetTenant.domain.dmn_hostname}`,
          fullName: "Board Successor",
        },
        reason: "Hostile sole-owner lockout recovery per notarized board resolution.",
        confirmationChecked: true,
      });
      expect(completed.ok).toBe(true);
      if (!completed.ok) return;
      expect(completed.updatedTenant.domain.dmn_recovery_token).toBeNull();

      const replay = validateDualProofHostileRecovery({
        actor,
        tenant: completed.updatedTenant,
        legalProof,
        dnsProof: {
          dnsTxtVerified: true,
          observedTxtValue: issued.token,
        },
        successor: {
          email: `board.successor2@${targetTenant.domain.dmn_hostname}`,
        },
        reason: "Attempted replay of consumed single-use DNS token.",
        confirmationChecked: true,
      });
      expect(replay.ok).toBe(false);
      if (!replay.ok) {
        expect(replay.httpStatus).toBe(412);
        expect(replay.code).toBe("412_DNS_RECOVERY_PROOF_REQUIRED");
      }
    });
  });

  // ===========================================================================
  // SEC-07: Day-1 Criteria Immutability & SHA-256 Tamper Detection
  // ===========================================================================
  describe("SEC-07: Day-1 Probation Criteria Immutability & Tamper Detection", () => {
    it("blocks post-signing mutation of ppl_locked_criteria_json / sha256 via trg_probation_criteria_lock and detects 1-byte tampering", async () => {
      const criteriaDocId = randomUUID();
      const esgId = randomUUID();
      const planId = randomUUID();

      const lockedCriteria = {
        rubricVersion: "CW-RUBRIC-2026.1",
        passingScorePercent: 85,
        items: [
          { code: "QA-ACC", weightPercent: 50, target: ">= 90% accuracy" },
          { code: "SCH-ADH", weightPercent: 50, target: ">= 95% adherence" },
        ],
      };
      const sealedSha256 = computeCanonicalCriteriaSha256(lockedCriteria);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(employeeDocuments).values({
          docId: criteriaDocId,
          docOrgId: fixture.tenantA.orgId,
          docEmpId: fixture.tenantA.directReportEmp.empId!,
          docOuId: fixture.tenantA.opsOuId,
          docTitle: "Day-1 Probationary Regularization Standards",
          docCategory: "DAY1_STANDARDS",
          docIsHealthSpi: false,
          docStatus: "VERIFIED",
          docAvScanStatus: "CLEAN",
          docRetentionClass: "CIVIL_CONTRACT_4Y",
        });

        await tx.insert(esignEnvelopes).values({
          esgId,
          esgOrgId: fixture.tenantA.orgId,
          esgDocId: criteriaDocId,
          esgEmpId: fixture.tenantA.directReportEmp.empId!,
          esgSignerUsrId: fixture.tenantA.directReportEmp.userId,
          esgSignerEmail: fixture.tenantA.directReportEmp.email,
          esgStatus: "SIGNED",
          esgRequiresNotarization: false,
          esgConsentChecked: true,
          esgTypedSignature: "Test Direct Report A",
          esgPdfSha256Hash: sealedSha256,
          esgSignedAt: new Date(),
        });

        await tx.insert(probationPlans).values({
          pplId: planId,
          pplOrgId: fixture.tenantA.orgId,
          pplEmpId: fixture.tenantA.directReportEmp.empId!,
          pplOuId: fixture.tenantA.opsOuId,
          pplActualStartDate: "2026-07-01",
          pplCeilingDays: 180,
          pplCeilingEndDate: "2026-12-28",
          pplLockedCriteriaJson: lockedCriteria,
          pplLockedCriteriaSha256: sealedSha256,
          pplSignedEsgId: esgId,
          pplLockedAt: new Date(),
        });
      });

      // Attempt updating ppl_locked_criteria_json -> blocked by trg_probation_criteria_lock
      let jsonUpdateErr: unknown;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) =>
          tx
            .update(probationPlans)
            .set({
              pplLockedCriteriaJson: {
                ...lockedCriteria,
                passingScorePercent: 95,
              },
            })
            .where(eq(probationPlans.pplId, planId))
        );
      } catch (err) {
        jsonUpdateErr = err;
      }
      const parsedJsonErr = extractPgError(jsonUpdateErr);
      expect(parsedJsonErr.code).toBe("23514");
      expect(parsedJsonErr.message).toContain("409_DAY1_STANDARDS_IMMUTABLE");

      // Attempt updating ppl_locked_criteria_sha256 -> blocked
      let shaUpdateErr: unknown;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) =>
          tx
            .update(probationPlans)
            .set({ pplLockedCriteriaSha256: "0".repeat(64) })
            .where(eq(probationPlans.pplId, planId))
        );
      } catch (err) {
        shaUpdateErr = err;
      }
      const parsedShaErr = extractPgError(shaUpdateErr);
      expect(parsedShaErr.code).toBe("23514");
      expect(parsedShaErr.message).toContain("409_DAY1_STANDARDS_IMMUTABLE");

      // Untouched criteria passes; 1-byte mutation fails with TAMPER_DETECTED
      const validIntegrity = verifyLockedCriteriaIntegrity(
        lockedCriteria,
        sealedSha256
      );
      expect(validIntegrity.valid).toBe(true);

      const tamperedCriteria = {
        ...lockedCriteria,
        passingScorePercent: 86,
      };
      const tamperedIntegrity = verifyLockedCriteriaIntegrity(
        tamperedCriteria,
        sealedSha256
      );
      expect(tamperedIntegrity.valid).toBe(false);
      if (!tamperedIntegrity.valid) {
        expect(tamperedIntegrity.status).toBe("TAMPER_DETECTED");
        expect(tamperedIntegrity.code).toBe("409_TAMPER_DETECTED");
      }
    });
  });

  // ===========================================================================
  // SEC-09: Append-Only audit_logs (Rolled-Back SAVEPOINT Verification)
  // ===========================================================================
  describe("SEC-09: Append-Only audit_logs Enforcement", () => {
    it("allows INSERT under loombrace_app and blocks UPDATE/DELETE via privilege revokes and trg_audit_logs_immutable", async () => {
      const rawSql = getSqlClient();

      // 1. Verify PostgreSQL table privileges for loombrace_app
      const privRows = await rawSql`
        SELECT
          has_table_privilege('loombrace_app', 'public.audit_logs', 'SELECT') AS can_select,
          has_table_privilege('loombrace_app', 'public.audit_logs', 'INSERT') AS can_insert,
          has_table_privilege('loombrace_app', 'public.audit_logs', 'UPDATE') AS can_update,
          has_table_privilege('loombrace_app', 'public.audit_logs', 'DELETE') AS can_delete
      `;
      expect(privRows[0]).toEqual({
        can_select: true,
        can_insert: true,
        can_update: false,
        can_delete: false,
      });

      // 2. Run live INSERT + blocked UPDATE/DELETE inside rolled-back transaction with SAVEPOINTs
      //    so zero audit_logs rows persist and block tenant teardown.
      const ROLLBACK_SENTINEL = Symbol("sec09-clean-rollback");
      const probeAudId = randomUUID();
      let appUpdateCode: string | undefined;
      let appDeleteCode: string | undefined;
      let triggerUpdateErr = "";
      let triggerDeleteErr = "";

      try {
        await rawSql.begin(async (tx) => {
          await tx.unsafe("SET LOCAL ROLE loombrace_app");
          await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
          await tx`SELECT set_config('app.organization_id', ${fixture.tenantA.orgId}, true)`;

          const inserted = await tx`
            INSERT INTO public.audit_logs (
              aud_id,
              aud_org_id,
              aud_actor_usr_id,
              aud_actor_mem_id,
              aud_actor_type,
              aud_action,
              aud_entity_table,
              aud_entity_id,
              aud_outcome
            )
            VALUES (
              ${probeAudId}::uuid,
              ${fixture.tenantA.orgId}::uuid,
              ${fixture.tenantA.orgOwner.userId}::uuid,
              ${fixture.tenantA.orgOwner.memId}::uuid,
              'HUMAN',
              'SEC09_PROBE_INSERT',
              'organizations',
              ${fixture.tenantA.orgId},
              'ALLOWED'
            )
            RETURNING aud_id
          `;
          expect(inserted).toHaveLength(1);

          // UPDATE under loombrace_app -> blocked by REVOKE UPDATE (42501)
          await tx.unsafe("SAVEPOINT sp_app_update");
          try {
            await tx`
              UPDATE public.audit_logs
              SET aud_outcome = 'TAMPERED'
              WHERE aud_id = ${probeAudId}::uuid
            `;
          } catch (err) {
            appUpdateCode = extractPgError(err).code;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_app_update");
          }

          // DELETE under loombrace_app -> blocked by REVOKE DELETE (42501)
          await tx.unsafe("SAVEPOINT sp_app_delete");
          try {
            await tx`
              DELETE FROM public.audit_logs
              WHERE aud_id = ${probeAudId}::uuid
            `;
          } catch (err) {
            appDeleteCode = extractPgError(err).code;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_app_delete");
          }

          // Switch back to table owner to verify trigger trg_audit_logs_immutable directly
          await tx.unsafe("RESET ROLE");
          await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

          await tx.unsafe("SAVEPOINT sp_trg_update");
          try {
            await tx`
              UPDATE public.audit_logs
              SET aud_outcome = 'TAMPERED'
              WHERE aud_id = ${probeAudId}::uuid
            `;
          } catch (err) {
            triggerUpdateErr = extractPgError(err).message;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_trg_update");
          }

          await tx.unsafe("SAVEPOINT sp_trg_delete");
          try {
            await tx`
              DELETE FROM public.audit_logs
              WHERE aud_id = ${probeAudId}::uuid
            `;
          } catch (err) {
            triggerDeleteErr = extractPgError(err).message;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_trg_delete");
          }

          throw ROLLBACK_SENTINEL;
        });
      } catch (err) {
        if (err !== ROLLBACK_SENTINEL) {
          throw err;
        }
      }

      expect(appUpdateCode).toBe("42501");
      expect(appDeleteCode).toBe("42501");
      expect(triggerUpdateErr).toContain("405_AUDIT_LOG_IMMUTABLE");
      expect(triggerDeleteErr).toContain("405_AUDIT_LOG_IMMUTABLE");
    });
  });

  // ===========================================================================
  // SEC-14 (DB Layer): Partial Unique Index Idempotency on subscriptions
  // ===========================================================================
  describe("SEC-14 (PostgreSQL): Billing Event Idempotency Constraint", () => {
    it("rejects duplicate (sub_provider, sub_last_provider_event_id) via uq_sub_provider_event", async () => {
      const eventId = `evt-sec14-${fixture.runTag}`;

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(subscriptions).values({
          subId: randomUUID(),
          subOrgId: fixture.tenantA.orgId,
          subProvider: "HITPAY",
          subStatus: "ACTIVE",
          subBillingInterval: "MONTHLY",
          subCurrency: "PHP",
          subSeatQuantity: 25,
          subLastProviderEventId: eventId,
        });
      });

      let dupErr: unknown;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(subscriptions).values({
            subId: randomUUID(),
            subOrgId: fixture.tenantA.orgId,
            subProvider: "HITPAY",
            subStatus: "ACTIVE",
            subBillingInterval: "MONTHLY",
            subCurrency: "PHP",
            subSeatQuantity: 25,
            subLastProviderEventId: eventId,
          });
        });
      } catch (err) {
        dupErr = err;
      }

      const parsed = extractPgError(dupErr);
      expect(parsed.code).toBe("23505");
    });
  });

  // ===========================================================================
  // SEC-15: Auth Response Headers & Zero Browser Storage Static Hygiene
  // ===========================================================================
  describe("SEC-15: Cache-Control, Clear-Site-Data & Storage Hygiene", () => {
    it("emits Cache-Control: no-store, private on session-context & totp-reverify and Clear-Site-Data on sign-out", async () => {
      const appOrigin = (
        process.env.APP_URL?.trim() || "http://localhost:3000"
      ).replace(/\/+$/, "");

      // 1. GET /api/auth/session-context (signed out -> 401 + no-store, private)
      const unauthSessionRes = await getSessionContext(
        new Request(`${appOrigin}/api/auth/session-context`)
      );
      expect(unauthSessionRes.status).toBe(401);
      expect(unauthSessionRes.headers.get("cache-control")).toBe(
        "no-store, private"
      );

      // 2. GET /api/auth/session-context (authenticated -> 200 + no-store, private)
      const authSessionRes = await getSessionContext(
        new Request(`${appOrigin}/api/auth/session-context`, {
          headers: { cookie: fixture.tenantA.orgOwner.cookieHeader },
        })
      );
      expect(authSessionRes.status).toBe(200);
      expect(authSessionRes.headers.get("cache-control")).toBe(
        "no-store, private"
      );

      // 3. POST /api/auth/totp-reverify -> no-store, private
      const totpRes = await postTotpReverify(
        new Request(`${appOrigin}/api/auth/totp-reverify`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: "000000" }),
        })
      );
      expect(totpRes.status).toBe(401);
      expect(totpRes.headers.get("cache-control")).toBe("no-store, private");

      // 4. POST /api/auth/sign-out with Origin + Cookie -> Clear-Site-Data & no-store, private
      const signOutRes = await postBetterAuth(
        new Request(`${appOrigin}/api/auth/sign-out`, {
          method: "POST",
          headers: {
            cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
            origin: appOrigin,
            "content-type": "application/json",
          },
          body: "{}",
        })
      );
      expect(signOutRes.status).toBe(200);
      expect(signOutRes.headers.get("clear-site-data")).toContain('"cookies"');
      expect(signOutRes.headers.get("cache-control")).toContain("no-store");
      expect(signOutRes.headers.get("cache-control")).toContain("private");
    });

    it("asserts zero executable localStorage or sessionStorage calls across src/", () => {
      const srcDir = path.resolve(process.cwd(), "src");
      const files = collectSourceFiles(srcDir);
      expect(files.length).toBeGreaterThan(20);

      const offendingFiles: string[] = [];
      for (const filePath of files) {
        const raw = readFileSync(filePath, "utf8");
        const executableOnly = stripCommentsPreservingStrings(raw);
        if (/\b(?:localStorage|sessionStorage)\b/.test(executableOnly)) {
          offendingFiles.push(path.relative(process.cwd(), filePath));
        }
      }

      expect(offendingFiles).toEqual([]);
    });
  });
});
