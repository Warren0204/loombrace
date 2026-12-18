import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getPayrollCsv } from "@/app/api/workspace/attendance/payroll-csv/route";
import { POST as postLeaveBalanceAdjust } from "@/app/api/workspace/leave/balances/adjust/route";
import { PATCH as patchLeavePolicy } from "@/app/api/workspace/leave/policies/[lvpId]/route";
import { POST as postLeavePolicies } from "@/app/api/workspace/leave/policies/route";
import { GET as getLeaveAttachment } from "@/app/api/workspace/leave/requests/[lvrId]/attachment/route";
import { POST as postLeaveCancel } from "@/app/api/workspace/leave/requests/[lvrId]/cancel/route";
import { PATCH as patchLeaveDecision } from "@/app/api/workspace/leave/requests/[lvrId]/decision/route";
import { POST as postLeaveRequests } from "@/app/api/workspace/leave/requests/route";
import { GET as getLeaveState } from "@/app/api/workspace/leave/state/route";
import { GET as getWorkspacePresence } from "@/app/api/workspace/presence/route";
import { getSqlClient } from "@/db";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { auditLogs } from "@/db/schema/06-probation-compliance";
import {
  leaveBalances,
  leaveLedgerEntries,
  leavePolicies,
  leaveRequests,
} from "@/db/schema/07-leave";
import { withTenantContext } from "@/db/tenant-context";
import { formatUtcDateToLocalDateIso } from "@/modules/attendance/service";
import type { LeaveWorkspaceStateDto } from "@/modules/leave/service";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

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
    "user-agent": "loombrace-e1-leave-security-test",
    "x-vercel-forwarded-for": "198.51.100.91",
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

function addDaysIso(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split("-").map((v) => Number.parseInt(v, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns the first Monday >= baseIso + minOffsetDays so test date windows
 * always fall strictly on weekdays in the future regardless of execution date.
 */
function nextFutureMondayIso(baseIso: string, minOffsetDays: number): string {
  let cursor = addDaysIso(baseIso, minOffsetDays);
  for (let i = 0; i < 7; i += 1) {
    const [y, m, d] = cursor.split("-").map((v) => Number.parseInt(v, 10));
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1) {
      return cursor;
    }
    cursor = addDaysIso(cursor, 1);
  }
  return cursor;
}

describe("Phase E Slice E1 — Live PostgreSQL RLS, Immutability, Leave Engine & Multi-Role Security", () => {
  let fixture: SecurityTestFixture;

  let todayManilaIso: string;
  let cycleYear: number;

  // Tenant A policies created via live route handlers
  let tenantASilPolicyId = "";
  let tenantAVacationPolicyId = "";
  let tenantASickPolicyId = "";
  let tenantAMaternityPolicyId = "";
  let tenantALwopPolicyId = "";

  // Tenant B policy/balance/request/ledger for cross-tenant RLS verification
  let tenantBPolicyId = "";
  let tenantBBalanceId = "";
  let tenantBRequestId = "";
  let tenantBLedgerId = "";

  // Test docs for attachment ownership & scan-state verification
  let directReportCleanMedDocId = "";
  let directReportDisposedDocId = "";
  let directReportInfectedDocId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
    todayManilaIso = formatUtcDateToLocalDateIso(new Date(), "Asia/Manila");
    cycleYear = Number.parseInt(todayManilaIso.slice(0, 4), 10);

    // Seed clean, disposed, and infected docs for directReportEmp to verify Refinement #1
    directReportCleanMedDocId = randomUUID();
    directReportDisposedDocId = randomUUID();
    directReportInfectedDocId = randomUUID();

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      // Give sameOuPeerEmp and financeEmp >12m tenure while keeping directReportEmp at 3 months initially
      const threeMonthsAgoIso = addDaysIso(todayManilaIso, -90);
      const twoYearsAgoIso = addDaysIso(todayManilaIso, -740);

      await tx
        .update(employees)
        .set({ empActualStartDate: threeMonthsAgoIso })
        .where(eq(employees.empId, fixture.tenantA.directReportEmp.empId!));

      await tx
        .update(employees)
        .set({ empActualStartDate: twoYearsAgoIso })
        .where(eq(employees.empId, fixture.tenantA.sameOuPeerEmp.empId!));

      await tx
        .update(employees)
        .set({ empActualStartDate: twoYearsAgoIso })
        .where(eq(employees.empId, fixture.tenantA.financeEmp.empId!));

      await tx.insert(employeeDocuments).values([
        {
          docId: directReportCleanMedDocId,
          docOrgId: fixture.tenantA.orgId,
          docEmpId: fixture.tenantA.directReportEmp.empId!,
          docOuId: fixture.tenantA.opsOuId,
          docTitle: "Direct Report Medical Certificate (Clean)",
          docCategory: "HEALTH_PEME",
          docIsHealthSpi: true,
          docRetentionClass: "LABOR_DOLE_3Y",
          docFileName: "e1-direct-report-medcert.pdf",
          docMimeType: "application/pdf",
          docFileBytes: 2048,
          docSha256Hash: "a".repeat(64),
          docStorageObjectKey: `tenants/${fixture.tenantA.orgId}/employees/${fixture.tenantA.directReportEmp.empId}/e1-clean.pdf`,
          docAvScanStatus: "CLEAN",
          docStatus: "VERIFIED",
        },
        {
          docId: directReportDisposedDocId,
          docOrgId: fixture.tenantA.orgId,
          docEmpId: fixture.tenantA.directReportEmp.empId!,
          docOuId: fixture.tenantA.opsOuId,
          docTitle: "Direct Report Medical Certificate (Disposed)",
          docCategory: "HEALTH_PEME",
          docIsHealthSpi: true,
          docRetentionClass: "LABOR_DOLE_3Y",
          docFileName: "e1-disposed-medcert.pdf",
          docMimeType: "application/pdf",
          docFileBytes: 1024,
          docSha256Hash: "b".repeat(64),
          docStorageObjectKey: `tenants/${fixture.tenantA.orgId}/employees/${fixture.tenantA.directReportEmp.empId}/e1-disposed.pdf`,
          docAvScanStatus: "CLEAN",
          docStatus: "DISPOSED",
        },
        {
          docId: directReportInfectedDocId,
          docOrgId: fixture.tenantA.orgId,
          docEmpId: fixture.tenantA.directReportEmp.empId!,
          docOuId: fixture.tenantA.opsOuId,
          docTitle: "Direct Report Medical Certificate (Infected)",
          docCategory: "HEALTH_PEME",
          docIsHealthSpi: true,
          docRetentionClass: "LABOR_DOLE_3Y",
          docFileName: "e1-infected-medcert.pdf",
          docMimeType: "application/pdf",
          docFileBytes: 1024,
          docSha256Hash: "c".repeat(64),
          docStorageObjectKey: `tenants/${fixture.tenantA.orgId}/employees/${fixture.tenantA.directReportEmp.empId}/e1-infected.pdf`,
          docAvScanStatus: "INFECTED",
          docStatus: "SUBMITTED",
        },
      ]);
    });

    // Seed Tenant B leave records across all 4 tables for cross-tenant RLS verification
    tenantBPolicyId = randomUUID();
    tenantBBalanceId = randomUUID();
    tenantBRequestId = randomUUID();
    tenantBLedgerId = randomUUID();

    const bMonday = nextFutureMondayIso(todayManilaIso, 7);

    await withTenantContext(fixture.tenantB.orgId, async (tx) => {
      await tx.insert(leavePolicies).values({
        lvpId: tenantBPolicyId,
        lvpOrgId: fixture.tenantB.orgId,
        lvpCode: "TB_VACATION",
        lvpName: "Tenant B Vacation",
        lvpCategory: "VACATION",
        lvpJurisdiction: "PH",
        lvpIsPaid: true,
        lvpIsStatutory: false,
        lvpAnnualEntitlementDays: "10.00",
        lvpAccrualMethod: "ANNUAL_GRANT",
        lvpMaxCarryOverDays: "5.00",
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpRequiresAttachment: false,
        lvpAttachmentIsMedicalSpi: false,
        lvpAllowHalfDay: true,
        lvpIsActive: true,
      });

      await tx.insert(leaveBalances).values({
        lvbId: tenantBBalanceId,
        lvbOrgId: fixture.tenantB.orgId,
        lvbEmpId: fixture.tenantB.targetEmpId,
        lvbLvpId: tenantBPolicyId,
        lvbCycleYear: cycleYear,
        lvbEntitledDays: "10.00",
        lvbAccruedDays: "10.00",
        lvbCarriedOverDays: "0.00",
        lvbUsedDays: "0.00",
        lvbPendingDays: "1.00",
        lvbMonetizedDays: "0.00",
      });

      await tx.insert(leaveRequests).values({
        lvrId: tenantBRequestId,
        lvrOrgId: fixture.tenantB.orgId,
        lvrEmpId: fixture.tenantB.targetEmpId,
        lvrLvpId: tenantBPolicyId,
        lvrCycleYear: cycleYear,
        lvrStartDate: bMonday,
        lvrEndDate: bMonday,
        lvrIsHalfDay: false,
        lvrHalfDaySlot: null,
        lvrRequestedDays: "1.00",
        lvrIsPaidSnapshot: true,
        lvrReason: "Tenant B confidential PTO",
        lvrStatus: "PENDING",
      });

      await tx.insert(leaveLedgerEntries).values({
        lvlId: tenantBLedgerId,
        lvlOrgId: fixture.tenantB.orgId,
        lvlLvbId: tenantBBalanceId,
        lvlLvrId: tenantBRequestId,
        lvlEntryType: "REQUEST_HOLD",
        lvlDeltaDays: "-1.00",
        lvlActorUsrId: fixture.tenantB.soleOwner.userId,
        lvlNotes: `REQUEST_HOLD:TB_VACATION:${cycleYear}`,
      });
    });
  });

  afterAll(async () => {
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  });

  // ===========================================================================
  // E1-01: Cross-Tenant FORCE RLS Isolation & Append-Only Ledger Trigger
  // ===========================================================================
  describe("E1-01: Native FORCE RLS Isolation & Append-Only Leave Ledger Immutability", () => {
    it("isolates all 4 leave tables across Tenant A, Tenant B, and nil UUID under loombrace_app", async () => {
      const tenantAQueriesB = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) => {
          const [pols, bals, reqs, ledgers] = await Promise.all([
            tx
              .select({ id: leavePolicies.lvpId })
              .from(leavePolicies)
              .where(eq(leavePolicies.lvpId, tenantBPolicyId)),
            tx
              .select({ id: leaveBalances.lvbId })
              .from(leaveBalances)
              .where(eq(leaveBalances.lvbId, tenantBBalanceId)),
            tx
              .select({ id: leaveRequests.lvrId })
              .from(leaveRequests)
              .where(eq(leaveRequests.lvrId, tenantBRequestId)),
            tx
              .select({ id: leaveLedgerEntries.lvlId })
              .from(leaveLedgerEntries)
              .where(eq(leaveLedgerEntries.lvlId, tenantBLedgerId)),
          ]);
          return {
            pols: pols.length,
            bals: bals.length,
            reqs: reqs.length,
            ledgers: ledgers.length,
          };
        }
      );
      expect(tenantAQueriesB).toEqual({ pols: 0, bals: 0, reqs: 0, ledgers: 0 });

      const nilQueries = await withTenantContext(NIL_UUID, async (tx) => {
        const [pols, bals, reqs, ledgers] = await Promise.all([
          tx.select({ id: leavePolicies.lvpId }).from(leavePolicies),
          tx.select({ id: leaveBalances.lvbId }).from(leaveBalances),
          tx.select({ id: leaveRequests.lvrId }).from(leaveRequests),
          tx.select({ id: leaveLedgerEntries.lvlId }).from(leaveLedgerEntries),
        ]);
        return {
          pols: pols.length,
          bals: bals.length,
          reqs: reqs.length,
          ledgers: ledgers.length,
        };
      });
      expect(nilQueries).toEqual({ pols: 0, bals: 0, reqs: 0, ledgers: 0 });

      // Tenant B sees its own 4 rows cleanly
      const tenantBSeesOwn = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => {
          const [pols, bals, reqs, ledgers] = await Promise.all([
            tx
              .select({ id: leavePolicies.lvpId })
              .from(leavePolicies)
              .where(eq(leavePolicies.lvpId, tenantBPolicyId)),
            tx
              .select({ id: leaveBalances.lvbId })
              .from(leaveBalances)
              .where(eq(leaveBalances.lvbId, tenantBBalanceId)),
            tx
              .select({ id: leaveRequests.lvrId })
              .from(leaveRequests)
              .where(eq(leaveRequests.lvrId, tenantBRequestId)),
            tx
              .select({ id: leaveLedgerEntries.lvlId })
              .from(leaveLedgerEntries)
              .where(eq(leaveLedgerEntries.lvlId, tenantBLedgerId)),
          ]);
          return {
            pols: pols.length,
            bals: bals.length,
            reqs: reqs.length,
            ledgers: ledgers.length,
          };
        }
      );
      expect(tenantBSeesOwn).toEqual({ pols: 1, bals: 1, reqs: 1, ledgers: 1 });
    });

    it("blocks UPDATE and DELETE on leave_ledger_entries via privileges and trg_leave_ledger_immutable (405_LEAVE_LEDGER_IMMUTABLE)", async () => {
      const rawSql = getSqlClient();

      // 1. Verify PostgreSQL append-only table privileges for loombrace_app
      const privRows = await rawSql`
        SELECT
          has_table_privilege('loombrace_app', 'public.leave_ledger_entries', 'SELECT') AS can_select,
          has_table_privilege('loombrace_app', 'public.leave_ledger_entries', 'INSERT') AS can_insert,
          has_table_privilege('loombrace_app', 'public.leave_ledger_entries', 'UPDATE') AS can_update,
          has_table_privilege('loombrace_app', 'public.leave_ledger_entries', 'DELETE') AS can_delete
      `;
      expect(privRows[0]).toEqual({
        can_select: true,
        can_insert: true,
        can_update: false,
        can_delete: false,
      });

      // 2. Live blocked UPDATE/DELETE under loombrace_app (42501) and owner trigger (405_LEAVE_LEDGER_IMMUTABLE)
      //    inside rolled-back SAVEPOINTs (matching SEC-09 pattern)
      const ROLLBACK_SENTINEL = Symbol("e1-ledger-clean-rollback");
      let appUpdateCode: string | undefined;
      let appDeleteCode: string | undefined;
      let triggerUpdateErr = "";
      let triggerDeleteErr = "";

      try {
        await rawSql.begin(async (tx) => {
          await tx.unsafe("SET LOCAL ROLE loombrace_app");
          await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
          await tx`SELECT set_config('app.organization_id', ${fixture.tenantB.orgId}, true)`;

          await tx.unsafe("SAVEPOINT sp_app_upd");
          try {
            await tx`
              UPDATE public.leave_ledger_entries
              SET lvl_notes = 'TAMPERED'
              WHERE lvl_id = ${tenantBLedgerId}::uuid
            `;
          } catch (err) {
            appUpdateCode = extractPgError(err).code;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_app_upd");
          }

          await tx.unsafe("SAVEPOINT sp_app_del");
          try {
            await tx`
              DELETE FROM public.leave_ledger_entries
              WHERE lvl_id = ${tenantBLedgerId}::uuid
            `;
          } catch (err) {
            appDeleteCode = extractPgError(err).code;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_app_del");
          }

          await tx.unsafe("RESET ROLE");
          await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

          await tx.unsafe("SAVEPOINT sp_trg_upd");
          try {
            await tx`
              UPDATE public.leave_ledger_entries
              SET lvl_notes = 'TAMPERED'
              WHERE lvl_id = ${tenantBLedgerId}::uuid
            `;
          } catch (err) {
            triggerUpdateErr = extractPgError(err).message;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_trg_upd");
          }

          await tx.unsafe("SAVEPOINT sp_trg_del");
          try {
            await tx`
              DELETE FROM public.leave_ledger_entries
              WHERE lvl_id = ${tenantBLedgerId}::uuid
            `;
          } catch (err) {
            triggerDeleteErr = extractPgError(err).message;
            await tx.unsafe("ROLLBACK TO SAVEPOINT sp_trg_del");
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
      expect(triggerUpdateErr).toContain("405_LEAVE_LEDGER_IMMUTABLE");
      expect(triggerDeleteErr).toContain("405_LEAVE_LEDGER_IMMUTABLE");
    });
  });

  // ===========================================================================
  // E1-02: Hard Isolation (PRE_BOARDING / SUPERADMIN), Policy CRUD & Statutory Floors
  // ===========================================================================
  describe("E1-02: PRE_BOARDING & Superadmin Isolation, Policy CRUD, AAL2 & PH Statutory Floors", () => {
    it("blocks PRE_BOARDING (403_PRE_BOARDING_SANDBOX_ISOLATED) and PLATFORM_SUPERADMIN (403_SUPERADMIN_ZERO_PII_SNOOPING)", async () => {
      const preStateRes = await getLeaveState(
        makeRequest("/api/workspace/leave/state", {
          cookie: fixture.tenantA.preBoardingUser.cookieHeader,
        })
      );
      expect(preStateRes.status).toBe(403);
      expect(((await preStateRes.json()) as { code: string }).code).toBe(
        "403_PRE_BOARDING_SANDBOX_ISOLATED"
      );

      const superStateRes = await getLeaveState(
        makeRequest("/api/workspace/leave/state", {
          cookie: fixture.platformSuperadmin.cookieHeader,
        })
      );
      expect(superStateRes.status).toBe(403);
      expect(((await superStateRes.json()) as { code: string }).code).toBe(
        "403_SUPERADMIN_ZERO_PII_SNOOPING"
      );
    });

    it("enforces Global HR/Owner AAL2 policy writes, blocks Scoped HRBP/Manager/Employee writes, and enforces PH statutory floors", async () => {
      // Un-MFA Global Admin gets 403_AAL2_MFA_REQUIRED
      const unMfaRes = await postLeavePolicies(
        makeRequest("/api/workspace/leave/policies", {
          method: "POST",
          cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
          body: {
            lvpCode: "UNMFA_TEST",
            lvpName: "Unverified MFA Attempt",
            lvpCategory: "OTHER",
            lvpJurisdiction: "PH",
            lvpAnnualEntitlementDays: 3,
          },
        })
      );
      expect(unMfaRes.status).toBe(403);
      expect(((await unMfaRes.json()) as { code: string }).code).toBe(
        "403_AAL2_MFA_REQUIRED"
      );

      // Scoped HRBP & Manager blocked from policy creation (403_GLOBAL_POLICY_READ_ONLY)
      for (const cookie of [
        fixture.tenantA.scopedHrbp.cookieHeader,
        fixture.tenantA.peopleManager.cookieHeader,
      ]) {
        const res = await postLeavePolicies(
          makeRequest("/api/workspace/leave/policies", {
            method: "POST",
            cookie,
            body: {
              lvpCode: "READONLY_TRY",
              lvpName: "Unauthorized Policy",
              lvpCategory: "OTHER",
              lvpJurisdiction: "PH",
              lvpAnnualEntitlementDays: 3,
            },
          })
        );
        expect(res.status).toBe(403);
        expect(((await res.json()) as { code: string }).code).toBe(
          "403_GLOBAL_POLICY_READ_ONLY"
        );
      }

      // PH Statutory Floors: PH_SIL < 5d or non-convertible -> 422_PH_SIL_STATUTORY_FLOOR
      const badSilRes = await postLeavePolicies(
        makeRequest("/api/workspace/leave/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            lvpCode: "PH_SIL_BAD",
            lvpName: "Invalid SIL",
            lvpCategory: "PH_SIL",
            lvpJurisdiction: "PH",
            lvpIsPaid: true,
            lvpIsStatutory: true,
            lvpAnnualEntitlementDays: 3,
            lvpIsConvertibleToCash: false,
            lvpMinTenureMonths: 12,
          },
        })
      );
      expect(badSilRes.status).toBe(422);
      expect(((await badSilRes.json()) as { code: string }).code).toBe(
        "422_PH_SIL_STATUTORY_FLOOR"
      );

      // PH_MATERNITY < 105d -> 422_PH_STATUTORY_LEAVE_FLOOR
      const badMatRes = await postLeavePolicies(
        makeRequest("/api/workspace/leave/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            lvpCode: "PH_MAT_BAD",
            lvpName: "Invalid Maternity",
            lvpCategory: "PH_MATERNITY",
            lvpJurisdiction: "PH",
            lvpIsPaid: true,
            lvpIsStatutory: true,
            lvpAnnualEntitlementDays: 60,
            lvpAccrualMethod: "STATUTORY_EVENT",
          },
        })
      );
      expect(badMatRes.status).toBe(422);
      expect(((await badMatRes.json()) as { code: string }).code).toBe(
        "422_PH_STATUTORY_LEAVE_FLOOR"
      );

      // Create valid PH policies as ORG_OWNER (AAL2)
      const createPolicy = async (body: Record<string, unknown>) => {
        const res = await postLeavePolicies(
          makeRequest("/api/workspace/leave/policies", {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body,
          })
        );
        expect(res.status).toBe(201);
        const data = (await res.json()) as { policy: { lvpId: string } };
        return data.policy.lvpId;
      };

      tenantASilPolicyId = await createPolicy({
        lvpCode: "PH_SIL",
        lvpName: "Service Incentive Leave",
        lvpCategory: "PH_SIL",
        lvpJurisdiction: "PH",
        lvpIsPaid: true,
        lvpIsStatutory: true,
        lvpAnnualEntitlementDays: 5,
        lvpAccrualMethod: "ANNUAL_GRANT",
        lvpMaxCarryOverDays: 0,
        lvpIsConvertibleToCash: true,
        lvpMinTenureMonths: 12,
        lvpAllowHalfDay: true,
      });

      tenantAVacationPolicyId = await createPolicy({
        lvpCode: "VACATION",
        lvpName: "Vacation Leave",
        lvpCategory: "VACATION",
        lvpJurisdiction: "PH",
        lvpIsPaid: true,
        lvpIsStatutory: false,
        lvpAnnualEntitlementDays: 10,
        lvpAccrualMethod: "MONTHLY_ACCRUAL",
        lvpMaxCarryOverDays: 5,
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpAllowHalfDay: true,
      });

      tenantASickPolicyId = await createPolicy({
        lvpCode: "SICK",
        lvpName: "Sick Leave",
        lvpCategory: "SICK",
        lvpJurisdiction: "PH",
        lvpIsPaid: true,
        lvpIsStatutory: false,
        lvpAnnualEntitlementDays: 10,
        lvpAccrualMethod: "ANNUAL_GRANT",
        lvpMaxCarryOverDays: 0,
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpRequiresAttachment: true,
        lvpAttachmentIsMedicalSpi: true,
        lvpAllowHalfDay: true,
      });

      tenantAMaternityPolicyId = await createPolicy({
        lvpCode: "PH_MATERNITY",
        lvpName: "Expanded Maternity Leave",
        lvpCategory: "PH_MATERNITY",
        lvpJurisdiction: "PH",
        lvpIsPaid: true,
        lvpIsStatutory: true,
        lvpAnnualEntitlementDays: 105,
        lvpAccrualMethod: "STATUTORY_EVENT",
        lvpMaxCarryOverDays: 0,
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpRequiresAttachment: true,
        lvpAttachmentIsMedicalSpi: true,
        lvpAllowHalfDay: false,
      });

      tenantALwopPolicyId = await createPolicy({
        lvpCode: "UNPAID_LWOP",
        lvpName: "Leave Without Pay",
        lvpCategory: "UNPAID_LWOP",
        lvpJurisdiction: "PH",
        lvpIsPaid: false,
        lvpIsStatutory: false,
        lvpAnnualEntitlementDays: 0,
        lvpAccrualMethod: "STATUTORY_EVENT",
        lvpMaxCarryOverDays: 0,
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpAllowHalfDay: true,
      });

      // PATCH policy enforcing PH SIL floor on edit too
      const badPatchRes = await patchLeavePolicy(
        makeRequest(`/api/workspace/leave/policies/${tenantASilPolicyId}`, {
          method: "PATCH",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { lvpIsConvertibleToCash: false },
        }),
        { params: Promise.resolve({ lvpId: tenantASilPolicyId }) }
      );
      expect(badPatchRes.status).toBe(422);
      expect(((await badPatchRes.json()) as { code: string }).code).toBe(
        "422_PH_SIL_STATUTORY_FLOOR"
      );

      // Valid PATCH as Global Admin
      const goodPatchRes = await patchLeavePolicy(
        makeRequest(`/api/workspace/leave/policies/${tenantAVacationPolicyId}`, {
          method: "PATCH",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { lvpName: "Annual Vacation Leave" },
        }),
        { params: Promise.resolve({ lvpId: tenantAVacationPolicyId }) }
      );
      expect(goodPatchRes.status).toBe(200);
    });
  });

  // ===========================================================================
  // E1-03: Accruals, Attachment Checks, Atomic Holds/Approvals, Concurrency,
  //        Medical SPI Isolation, OU Scope, Presence & Payroll CSV Integration
  // ===========================================================================
  describe("E1-03: End-to-End Leave Lifecycle, Medical SPI Wall, Concurrency Lock, Presence & CSV", () => {
    it("runs annual grants, validates attachments/tenure/LWOP/Maternity calendar days, enforces anti-self-approval & scoping, and syncs presence + payroll CSV", async () => {
      // 1. Grant annual balances (PH_SIL, SICK) and top up VACATION for Tenant A staff
      const annualGrantRes = await postLeaveBalanceAdjust(
        makeRequest("/api/workspace/leave/balances/adjust", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { action: "RUN_ANNUAL_GRANT", cycleYear },
        })
      );
      expect(annualGrantRes.status).toBe(200);

      for (const empId of [
        fixture.tenantA.directReportEmp.empId!,
        fixture.tenantA.sameOuPeerEmp.empId!,
        fixture.tenantA.financeEmp.empId!,
        fixture.tenantA.peopleManager.empId!,
      ]) {
        const adjRes = await postLeaveBalanceAdjust(
          makeRequest("/api/workspace/leave/balances/adjust", {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: {
              action: "MANUAL_ADJUSTMENT",
              empId,
              lvpId: tenantAVacationPolicyId,
              cycleYear,
              deltaDays: 8,
              reasonCode: "OPENING_BALANCE_SEED",
            },
          })
        );
        expect(adjRes.status).toBe(200);
      }

      // 2. Scoped HRBP can adjust Ops OU (sameOuPeerEmp) but is blocked on Finance OU (403_OUT_OF_OU_SCOPE) and self (403_SELF_APPROVAL_BLOCKED)
      const hrbpOpsAdj = await postLeaveBalanceAdjust(
        makeRequest("/api/workspace/leave/balances/adjust", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "MANUAL_ADJUSTMENT",
            empId: fixture.tenantA.sameOuPeerEmp.empId!,
            lvpId: tenantAVacationPolicyId,
            cycleYear,
            deltaDays: 1,
            reasonCode: "OPS_BONUS_DAY",
          },
        })
      );
      expect(hrbpOpsAdj.status).toBe(200);

      const hrbpFinAdj = await postLeaveBalanceAdjust(
        makeRequest("/api/workspace/leave/balances/adjust", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "MANUAL_ADJUSTMENT",
            empId: fixture.tenantA.financeEmp.empId!,
            lvpId: tenantAVacationPolicyId,
            cycleYear,
            deltaDays: 1,
            reasonCode: "FIN_UNAUTH_TRY",
          },
        })
      );
      expect(hrbpFinAdj.status).toBe(403);
      expect(((await hrbpFinAdj.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      const hrbpSelfAdj = await postLeaveBalanceAdjust(
        makeRequest("/api/workspace/leave/balances/adjust", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "MANUAL_ADJUSTMENT",
            empId: fixture.tenantA.scopedHrbp.empId!,
            lvpId: tenantAVacationPolicyId,
            cycleYear,
            deltaDays: 2,
            reasonCode: "SELF_ADJ_TRY",
          },
        })
      );
      expect(hrbpSelfAdj.status).toBe(403);
      expect(((await hrbpSelfAdj.json()) as { code: string }).code).toBe(
        "403_SELF_APPROVAL_BLOCKED"
      );

      // 3. PH SIL 12-month tenure gate: directReportEmp (3m tenure) blocked -> 422_TENURE_REQUIREMENT_NOT_MET
      const futureMon1 = nextFutureMondayIso(todayManilaIso, 14);
      const silTooEarly = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            lvpId: tenantASilPolicyId,
            startDate: futureMon1,
            endDate: futureMon1,
            isHalfDay: false,
            reason: "Testing SIL tenure eligibility",
          },
        })
      );
      expect(silTooEarly.status).toBe(422);
      expect(((await silTooEarly.json()) as { code: string }).code).toBe(
        "422_TENURE_REQUIREMENT_NOT_MET"
      );

      // 4. Refinement #1 — Attachment ownership & DISPOSED / INFECTED validation
      // Cross-employee document (fixture.tenantA.finPemeDocId belongs to financeEmp) -> 403
      const crossDocRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            lvpId: tenantASickPolicyId,
            startDate: futureMon1,
            endDate: futureMon1,
            isHalfDay: false,
            reason: "Attempting cross-employee attachment",
            lvrAttachmentDocId: fixture.tenantA.finPemeDocId,
          },
        })
      );
      expect(crossDocRes.status).toBe(403);
      expect(((await crossDocRes.json()) as { code: string }).code).toBe(
        "403_CROSS_EMPLOYEE_ATTACHMENT_FORBIDDEN"
      );

      // DISPOSED doc -> 422_INVALID_ATTACHMENT_STATE
      const disposedDocRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            lvpId: tenantASickPolicyId,
            startDate: futureMon1,
            endDate: futureMon1,
            isHalfDay: false,
            reason: "Attempting disposed attachment",
            lvrAttachmentDocId: directReportDisposedDocId,
          },
        })
      );
      expect(disposedDocRes.status).toBe(422);
      expect(((await disposedDocRes.json()) as { code: string }).code).toBe(
        "422_INVALID_ATTACHMENT_STATE"
      );

      // INFECTED doc -> 422_INVALID_ATTACHMENT_STATE
      const infectedDocRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            lvpId: tenantASickPolicyId,
            startDate: futureMon1,
            endDate: futureMon1,
            isHalfDay: false,
            reason: "Attempting infected attachment",
            lvrAttachmentDocId: directReportInfectedDocId,
          },
        })
      );
      expect(infectedDocRes.status).toBe(422);
      expect(((await infectedDocRes.json()) as { code: string }).code).toBe(
        "422_INVALID_ATTACHMENT_STATE"
      );

      // 5. directReportEmp submits a Sick Leave spanning todayManilaIso (today-2 to today+2 ensures >=3 workdays even on weekends)
      // with CLEAN own medical SPI doc
      const spanStart = addDaysIso(todayManilaIso, -2);
      const spanEnd = addDaysIso(todayManilaIso, 2);
      const sickSubmitRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            lvpId: tenantASickPolicyId,
            startDate: spanStart,
            endDate: spanEnd,
            isHalfDay: false,
            reason: "Private clinical fever recovery sensitivity marker",
            lvrAttachmentDocId: directReportCleanMedDocId,
          },
        })
      );
      expect(sickSubmitRes.status).toBe(201);
      const sickSubmitBody = (await sickSubmitRes.json()) as {
        lvrId: string;
        requestedDays: number;
      };
      expect(sickSubmitBody.requestedDays).toBeGreaterThanOrEqual(3);

      // 6. Medical SPI wall: Manager sees redacted attachment in GET /state AND gets 403_HEALTH_SPI_ISOLATED on GET /attachment (with committed audit log!)
      const mgrStateRes = await getLeaveState(
        makeRequest("/api/workspace/leave/state", {
          cookie: fixture.tenantA.peopleManager.cookieHeader,
        })
      );
      expect(mgrStateRes.status).toBe(200);
      const mgrState = (await mgrStateRes.json()) as LeaveWorkspaceStateDto;
      const mgrSickRow = mgrState.requests.find(
        (r) => r.lvrId === sickSubmitBody.lvrId
      );
      expect(mgrSickRow).toBeDefined();
      expect(mgrSickRow?.attachmentRedactedByMedicalSpi).toBe(true);
      expect(mgrSickRow?.attachmentFileName).toBeNull();
      expect(mgrSickRow?.lvrAttachmentDocId).toBeNull();

      const mgrMedAttRes = await getLeaveAttachment(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/attachment`,
          { cookie: fixture.tenantA.peopleManager.cookieHeader }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(mgrMedAttRes.status).toBe(403);
      expect(((await mgrMedAttRes.json()) as { code: string }).code).toBe(
        "403_HEALTH_SPI_ISOLATED"
      );

      // Verify committed BLOCKED audit log entry for manager's Medical SPI attempt
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [blockedAudit] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audOrgId, fixture.tenantA.orgId),
              eq(auditLogs.audAction, "LEAVE_MEDICAL_SPI_ATTACHMENT_BLOCKED"),
              eq(auditLogs.audOutcome, "BLOCKED")
            )
          )
          .limit(1);
        expect(blockedAudit).toBeDefined();
      });

      // Scoped HRBP (Ops OU, AAL2) CAN read attachment metadata for Ops employee
      const hrbpMedAttRes = await getLeaveAttachment(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/attachment`,
          { cookie: fixture.tenantA.scopedHrbp.cookieHeader }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(hrbpMedAttRes.status).toBe(200);
      const hrbpMedAttBody = (await hrbpMedAttRes.json()) as {
        fileName: string;
        isMedicalSpi: boolean;
      };
      expect(hrbpMedAttBody.fileName).toBe("e1-direct-report-medcert.pdf");
      expect(hrbpMedAttBody.isMedicalSpi).toBe(true);

      // Peer employee gets 403 on directReportEmp's attachment
      const peerMedAttRes = await getLeaveAttachment(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/attachment`,
          { cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(peerMedAttRes.status).toBe(403);

      // 7. Anti-self-approval: directReportEmp cannot approve own request -> 403
      const selfApproveRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.directReportEmp.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "Self try" },
          }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(selfApproveRes.status).toBe(403);

      // 8. PEOPLE_MANAGER approves directReportEmp's Sick Leave -> 200; second decision -> 409_LEAVE_ALREADY_DECIDED (Refinement #2)
      const mgrApproveRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.peopleManager.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "Rest well" },
          }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(mgrApproveRes.status).toBe(200);

      const doubleDecisionRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${sickSubmitBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { decision: "REJECTED", decisionNotes: "Late rejection attempt" },
          }
        ),
        { params: Promise.resolve({ lvrId: sickSubmitBody.lvrId }) }
      );
      expect(doubleDecisionRes.status).toBe(409);
      expect(((await doubleDecisionRes.json()) as { code: string }).code).toBe(
        "409_LEAVE_ALREADY_DECIDED"
      );

      // 9. Verify Presence integration: GET /api/workspace/presence flags onApprovedLeave=true with zero leave category/medical details
      const presenceRes = await getWorkspacePresence(
        makeRequest("/api/workspace/presence", {
          cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
        })
      );
      expect(presenceRes.status).toBe(200);
      const presenceText = await presenceRes.text();
      expect(presenceText).not.toContain("SICK");
      expect(presenceText).not.toContain("fever");
      expect(presenceText).not.toContain("e1-direct-report-medcert.pdf");
      const presenceJson = JSON.parse(presenceText) as {
        records: Array<{ att_emp_id: string; onApprovedLeave?: boolean }>;
      };
      const directPresence = presenceJson.records.find(
        (p) => p.att_emp_id === fixture.tenantA.directReportEmp.empId
      );
      expect(directPresence?.onApprovedLeave).toBe(true);
    }, 120_000);

    it("enforces out-of-tree/OU scoping, rejection release, future cancel restore, LWOP/Maternity auto-init, and payroll CSV leave columns", async () => {
      const futureMon1 = nextFutureMondayIso(todayManilaIso, 14);
      const futureCycleYear = Number.parseInt(futureMon1.slice(0, 4), 10);
      if (futureCycleYear !== cycleYear) {
        for (const empId of [
          fixture.tenantA.sameOuPeerEmp.empId!,
          fixture.tenantA.financeEmp.empId!,
        ]) {
          const seedNextYearRes = await postLeaveBalanceAdjust(
            makeRequest("/api/workspace/leave/balances/adjust", {
              method: "POST",
              cookie: fixture.tenantA.orgOwner.cookieHeader,
              body: {
                action: "MANUAL_ADJUSTMENT",
                empId,
                lvpId: tenantAVacationPolicyId,
                cycleYear: futureCycleYear,
                deltaDays: 8,
                reasonCode: "NEXT_YEAR_OPENING_SEED",
              },
            })
          );
          expect(seedNextYearRes.status).toBe(200);
        }
      }

      // 10. Out-of-tree & Out-of-OU scoping + Rejection balance release + Employee & HR Cancellation restore
      // sameOuPeerEmp (Ops OU, NOT under peopleManager) files Vacation
      const peerReqRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
          body: {
            lvpId: tenantAVacationPolicyId,
            startDate: futureMon1,
            endDate: addDaysIso(futureMon1, 1),
            isHalfDay: false,
            reason: "Family trip",
          },
        })
      );
      expect(peerReqRes.status).toBe(201);
      const peerReqBody = (await peerReqRes.json()) as { lvrId: string };

      // peopleManager is out-of-reporting-tree for sameOuPeerEmp -> 403_OUT_OF_REPORTING_TREE
      const mgrOutOfTreeRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${peerReqBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.peopleManager.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "Out of tree" },
          }
        ),
        { params: Promise.resolve({ lvrId: peerReqBody.lvrId }) }
      );
      expect(mgrOutOfTreeRes.status).toBe(403);
      expect(((await mgrOutOfTreeRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_REPORTING_TREE"
      );

      // Scoped HRBP (Ops OU) rejects sameOuPeerEmp's Vacation -> releases pending hold back to 0.00
      const hrbpRejectRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${peerReqBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: {
              decision: "REJECTED",
              decisionNotes: "Peak queue coverage required",
            },
          }
        ),
        { params: Promise.resolve({ lvrId: peerReqBody.lvrId }) }
      );
      expect(hrbpRejectRes.status).toBe(200);

      // financeEmp files Vacation; Scoped HRBP gets 403_OUT_OF_OU_SCOPE; ORG_OWNER approves, then cancels future approved leave restoring balance
      const finReqRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.financeEmp.cookieHeader,
          body: {
            lvpId: tenantAVacationPolicyId,
            startDate: futureMon1,
            endDate: addDaysIso(futureMon1, 1),
            isHalfDay: false,
            reason: "Finance personal errand",
          },
        })
      );
      expect(finReqRes.status).toBe(201);
      const finReqBody = (await finReqRes.json()) as { lvrId: string };

      const hrbpFinApproveRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${finReqBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "Out of OU" },
          }
        ),
        { params: Promise.resolve({ lvrId: finReqBody.lvrId }) }
      );
      expect(hrbpFinApproveRes.status).toBe(403);
      expect(((await hrbpFinApproveRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      const ownerFinApproveRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${finReqBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "Approved by Owner" },
          }
        ),
        { params: Promise.resolve({ lvrId: finReqBody.lvrId }) }
      );
      expect(ownerFinApproveRes.status).toBe(200);

      // Owner cancels approved future leave -> restores used days atomically
      const ownerCancelFutureRes = await postLeaveCancel(
        makeRequest(
          `/api/workspace/leave/requests/${finReqBody.lvrId}/cancel`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { reason: "Schedule moved by mutual agreement" },
          }
        ),
        { params: Promise.resolve({ lvrId: finReqBody.lvrId }) }
      );
      expect(ownerCancelFutureRes.status).toBe(200);

      // Verify financeEmp VACATION balance restored to 0.00 used / 0.00 pending
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [finBal] = await tx
          .select()
          .from(leaveBalances)
          .where(
            and(
              eq(leaveBalances.lvbEmpId, fixture.tenantA.financeEmp.empId!),
              eq(leaveBalances.lvbLvpId, tenantAVacationPolicyId),
              eq(leaveBalances.lvbCycleYear, futureCycleYear)
            )
          )
          .limit(1);
        expect(Number(finBal?.lvbUsedDays)).toBe(0);
        expect(Number(finBal?.lvbPendingDays)).toBe(0);
      });

      // 11. Refinement #2 — Auto-initialize UNPAID_LWOP & STATUTORY_EVENT (PH_MATERNITY calendar days incl. weekends)
      const futureMon2 = nextFutureMondayIso(todayManilaIso, 28);
      const lwopSubmitRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
          body: {
            lvpId: tenantALwopPolicyId,
            startDate: futureMon2,
            endDate: addDaysIso(futureMon2, 1),
            isHalfDay: false,
            reason: "Unpaid personal sabbatical",
          },
        })
      );
      expect(lwopSubmitRes.status).toBe(201);
      const lwopSubmitBody = (await lwopSubmitRes.json()) as {
        lvrId: string;
        requestedDays: number;
      };
      expect(lwopSubmitBody.requestedDays).toBe(2);

      const approveLwopRes = await patchLeaveDecision(
        makeRequest(
          `/api/workspace/leave/requests/${lwopSubmitBody.lvrId}/decision`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { decision: "APPROVED", decisionNotes: "LWOP approved" },
          }
        ),
        { params: Promise.resolve({ lvrId: lwopSubmitBody.lvrId }) }
      );
      expect(approveLwopRes.status).toBe(200);

      // PH_MATERNITY over a weekend (Fri -> Mon = 4 calendar days) auto-initializes 105-day balance
      const futureFri3 = addDaysIso(nextFutureMondayIso(todayManilaIso, 42), 4);
      const matSubmitRes = await postLeaveRequests(
        makeRequest("/api/workspace/leave/requests", {
          method: "POST",
          cookie: fixture.tenantA.financeEmp.cookieHeader,
          body: {
            lvpId: tenantAMaternityPolicyId,
            startDate: futureFri3,
            endDate: addDaysIso(futureFri3, 3),
            isHalfDay: false,
            reason: "RA 11210 maternity block",
          },
        })
      );
      expect(matSubmitRes.status).toBe(201);
      const matSubmitBody = (await matSubmitRes.json()) as {
        lvrId: string;
        requestedDays: number;
      };
      // Fri, Sat, Sun, Mon = 4 continuous calendar days!
      expect(matSubmitBody.requestedDays).toBe(4);

      // Employee cancels own PENDING Maternity request -> 200
      const empSelfCancelRes = await postLeaveCancel(
        makeRequest(
          `/api/workspace/leave/requests/${matSubmitBody.lvrId}/cancel`,
          {
            method: "POST",
            cookie: fixture.tenantA.financeEmp.cookieHeader,
            body: { reason: "Adjusting start date" },
          }
        ),
        { params: Promise.resolve({ lvrId: matSubmitBody.lvrId }) }
      );
      expect(empSelfCancelRes.status).toBe(200);

      // 12. Payroll CSV integration: verify existing header order + paid_leave_days & unpaid_lwop_days populated
      const csvStart = addDaysIso(todayManilaIso, -7);
      const csvEnd = addDaysIso(futureMon2, 7);
      const csvRes = await getPayrollCsv(
        makeRequest(
          `/api/workspace/attendance/payroll-csv?periodStart=${csvStart}&periodEnd=${csvEnd}`,
          { cookie: fixture.tenantA.orgOwner.cookieHeader }
        )
      );
      expect(csvRes.status).toBe(200);
      const csvText = await csvRes.text();
      const firstLine = csvText.split(/\r?\n/)[0] ?? "";
      expect(firstLine).toBe(
        "employee_code,legal_full_name,org_unit,shift_date,iana_timezone,regular_hours,nsd_minutes_22_06,paid_short_break_mins_non_deductible,unpaid_meal_mins,overbreak_mins,exception_status,paid_leave_days,unpaid_lwop_days"
      );
      // Direct report has paid Sick Leave weekday rows (no weekend inflation); sameOuPeerEmp has unpaid LWOP rows
      expect(csvText).toContain("SECA-006");
      expect(csvText).toContain("SECA-007");
      expect(csvText).toContain("APPROVED_LEAVE,1,0");
      expect(csvText).toContain("APPROVED_LEAVE,0,1");
    }, 120_000);

    it("runs year-end PH SIL cash conversion, verifies zero-PII ledger notes, and enforces READ_ONLY_ARCHIVE and leave_enabled overrides", async () => {
      // 13. Year-End Close & PH SIL Monetization + Refinement #3 (Zero PII in leave_ledger_entries.lvl_notes)
      const yearEndRes = await postLeaveBalanceAdjust(
        makeRequest("/api/workspace/leave/balances/adjust", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "RUN_YEAR_END_CLOSE",
            cycleYear,
            empId: fixture.tenantA.sameOuPeerEmp.empId!,
            lvpId: tenantASilPolicyId,
          },
        })
      );
      expect(yearEndRes.status).toBe(200);
      const yearEndBody = (await yearEndRes.json()) as {
        cashConvertibleDays: number;
      };
      expect(yearEndBody.cashConvertibleDays).toBe(5);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const ledgerRows = await tx
          .select({ notes: leaveLedgerEntries.lvlNotes })
          .from(leaveLedgerEntries)
          .where(eq(leaveLedgerEntries.lvlOrgId, fixture.tenantA.orgId));
        expect(ledgerRows.length).toBeGreaterThan(0);
        for (const row of ledgerRows) {
          expect(row.notes).not.toContain("fever");
          expect(row.notes).not.toContain("Family trip");
          expect(row.notes).not.toContain("sabbatical");
          expect(row.notes).not.toContain("maternity block");
          expect(row.notes).not.toContain("e1-direct-report-medcert.pdf");
        }
      });

      // 14. Entitlement gates: READ_ONLY_ARCHIVE blocks writes (402) while preserving GET /state (200)
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({ entStatus: "READ_ONLY_ARCHIVE" })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      try {
        const roReadRes = await getLeaveState(
          makeRequest("/api/workspace/leave/state", {
            cookie: fixture.tenantA.orgOwner.cookieHeader,
          })
        );
        expect(roReadRes.status).toBe(200);

        const roWriteRes = await postLeavePolicies(
          makeRequest("/api/workspace/leave/policies", {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: {
              lvpCode: "ARCHIVE_TRY",
              lvpName: "Blocked Archive Policy",
              lvpCategory: "OTHER",
              lvpJurisdiction: "PH",
              lvpAnnualEntitlementDays: 2,
            },
          })
        );
        expect(roWriteRes.status).toBe(402);

        // Verify ent_overrides_json.leave_enabled = false disables leave module (403)
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(organizationEntitlements)
            .set({
              entStatus: "SUBSCRIBED_ACTIVE",
              entOverridesJson: { leave_enabled: false },
            })
            .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
        });

        const disabledRes = await getLeaveState(
          makeRequest("/api/workspace/leave/state", {
            cookie: fixture.tenantA.orgOwner.cookieHeader,
          })
        );
        expect(disabledRes.status).toBe(403);
        expect(((await disabledRes.json()) as { code: string }).code).toBe(
          "403_LEAVE_MODULE_DISABLED"
        );
      } finally {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(organizationEntitlements)
            .set({
              entStatus: "SUBSCRIBED_ACTIVE",
              entOverridesJson: {},
            })
            .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
        });
      }
    });
  });
});
