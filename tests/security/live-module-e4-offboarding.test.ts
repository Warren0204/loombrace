import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as patchAsset } from "@/app/api/workspace/offboarding/assets/[astId]/route";
import { POST as postCreateAsset } from "@/app/api/workspace/offboarding/assets/route";
import { POST as postClearFinalPay } from "@/app/api/workspace/offboarding/cases/[ofbId]/clear-final-pay/route";
import { PATCH as patchClearance } from "@/app/api/workspace/offboarding/cases/[ofbId]/clearances/[department]/route";
import { GET as getCoePreview } from "@/app/api/workspace/offboarding/cases/[ofbId]/coe-preview/route";
import { POST as postCompleteCase } from "@/app/api/workspace/offboarding/cases/[ofbId]/complete/route";
import { POST as postExecuteKillSwitch } from "@/app/api/workspace/offboarding/cases/[ofbId]/execute-kill-switch/route";
import { POST as postIssueCoe } from "@/app/api/workspace/offboarding/cases/[ofbId]/issue-coe/route";
import { POST as postCreateCase } from "@/app/api/workspace/offboarding/cases/route";
import { GET as getExportCsv } from "@/app/api/workspace/offboarding/export/route";
import { GET as getOffboardingState } from "@/app/api/workspace/offboarding/state/route";
import { getSqlClient } from "@/db";
import { sessions } from "@/db/schema/01-auth";
import { employees, organizationMemberships } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  employeeCompensation,
  payrollAdjustments,
  payrollPeriods,
} from "@/db/schema/08-payroll";
import {
  itAssets,
  offboardingCases,
  offboardingClearances,
} from "@/db/schema/10-offboarding-assets";
import { withTenantContext } from "@/db/tenant-context";
import { computeSha256Hex, getStorageProvider } from "@/lib/providers/storage";
import type { OffboardingWorkspaceStateDto } from "@/modules/offboarding/service";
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
    "user-agent": "loombrace-e4-offboarding-security-test",
    "x-vercel-forwarded-for": "198.51.100.94",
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

describe("Phase E Slice E4 — Live PostgreSQL RLS, Immutability, Kill-Switch Hook, E2 Payroll Bridge & DOLE COE Security", () => {
  let fixture: SecurityTestFixture;
  const createdStorageKeys: string[] = [];

  let tenantBAssetId = "";
  let tenantBCaseId = "";
  let tenantBClearanceId = "";

  let opsAssetId = "";
  let finAssetId = "";
  let draftPeriodId = "";
  let finalizedPeriodId = "";
  let drCaseId = "";
  let peerCaseId = "";
  let scopedCaseId = "";
  let ownerCaseId = "";
  let coeDocId = "";
  let coeSha256 = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    tenantBAssetId = randomUUID();
    tenantBCaseId = randomUUID();
    tenantBClearanceId = randomUUID();
    draftPeriodId = randomUUID();
    finalizedPeriodId = randomUUID();

    await withTenantContext(fixture.tenantB.orgId, async (tx) => {
      await tx.insert(itAssets).values({
        astId: tenantBAssetId,
        astOrgId: fixture.tenantB.orgId,
        astAssetTag: `TB-AST-${fixture.runTag}`,
        astCategory: "LAPTOP",
        astModelName: "Tenant B Confidential Laptop",
        astStatus: "ASSIGNED",
        astAssignedEmpId: fixture.tenantB.targetEmpId,
        astAssignedOuId: fixture.tenantB.hqOuId,
        astReplacementValueCentavos: 5_000_000,
      });
      await tx.insert(offboardingCases).values({
        ofbId: tenantBCaseId,
        ofbOrgId: fixture.tenantB.orgId,
        ofbEmpId: fixture.tenantB.targetEmpId,
        ofbOuId: fixture.tenantB.hqOuId,
        ofbReason: "VOLUNTARY_RESIGNATION",
        ofbNoticeDate: "2026-12-01",
        ofbLastWorkingDate: "2026-12-31",
        ofbFinalPayDueDate: "2027-01-30",
        ofbStatus: "INITIATED",
      });
      await tx.insert(offboardingClearances).values({
        clrId: tenantBClearanceId,
        clrOrgId: fixture.tenantB.orgId,
        clrOfbId: tenantBCaseId,
        clrEmpId: fixture.tenantB.targetEmpId,
        clrOuId: fixture.tenantB.hqOuId,
        clrDepartment: "IT_ASSETS",
        clrStatus: "PENDING",
      });
    });

    // Seed Tenant A compensation for Direct Report (for server-authoritative COE compensation check)
    // and make Same-OU Peer report temporarily to Direct Report to test successor fallback re-parenting!
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx.insert(employeeCompensation).values({
        cmpOrgId: fixture.tenantA.orgId,
        cmpEmpId: fixture.tenantA.directReportEmp.empId!,
        cmpCurrency: "PHP",
        cmpPayFrequency: "SEMI_MONTHLY",
        cmpMonthlyBasicCentavos: 4_500_000,
        cmpEffectiveFrom: "2026-01-01",
        cmpIsCurrent: true,
      });
      await tx
        .update(employees)
        .set({ empReportsToEmpId: fixture.tenantA.directReportEmp.empId })
        .where(eq(employees.empId, fixture.tenantA.sameOuPeerEmp.empId!));

      await tx.insert(payrollPeriods).values([
        {
          prpId: draftPeriodId,
          prpOrgId: fixture.tenantA.orgId,
          prpCode: `E4-DR-${fixture.runTag}`,
          prpLabel: "E4 Open Final-Pay Period",
          prpJurisdiction: "PH",
          prpPayFrequency: "SEMI_MONTHLY",
          prpStatutoryHalf: "SECOND_HALF",
          prpCutoffStartDate: "2026-12-16",
          prpCutoffEndDate: "2026-12-31",
          prpPayDate: "2027-01-05",
          prpStatus: "DRAFT",
        },
        {
          prpId: finalizedPeriodId,
          prpOrgId: fixture.tenantA.orgId,
          prpCode: `E4-FN-${fixture.runTag}`,
          prpLabel: "E4 Finalized Period",
          prpJurisdiction: "PH",
          prpPayFrequency: "SEMI_MONTHLY",
          prpStatutoryHalf: "FIRST_HALF",
          prpCutoffStartDate: "2026-12-01",
          prpCutoffEndDate: "2026-12-15",
          prpPayDate: "2026-12-20",
          prpStatus: "FINALIZED",
          prpFinalizedAt: new Date(),
        },
      ]);
    });
  });

  afterAll(async () => {
    const storage = getStorageProvider();
    for (const key of createdStorageKeys) {
      await storage.deleteStoredObject(key).catch(() => {});
    }
    await teardownSecurityTestFixture(fixture);
  });

  it("enforces cross-tenant RLS zero-row isolation across it_assets, offboarding_cases, and offboarding_clearances", async () => {
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const assets = await tx
        .select()
        .from(itAssets)
        .where(eq(itAssets.astId, tenantBAssetId));
      const cases = await tx
        .select()
        .from(offboardingCases)
        .where(eq(offboardingCases.ofbId, tenantBCaseId));
      const clearances = await tx
        .select()
        .from(offboardingClearances)
        .where(eq(offboardingClearances.clrId, tenantBClearanceId));

      expect(assets).toHaveLength(0);
      expect(cases).toHaveLength(0);
      expect(clearances).toHaveLength(0);
    });
  });

  it("enforces 7-role, AAL2, OU, reporting-tree, department, and anti-self-approval boundaries", async () => {
    const preRes = await getOffboardingState(
      makeRequest("/api/workspace/offboarding/state?view=me", {
        cookie: fixture.tenantA.preBoardingUser.cookieHeader,
      })
    );
    expect(preRes.status).toBe(403);
    expect(((await preRes.json()) as { code?: string }).code).toBe(
      "403_PRE_BOARDING_SANDBOX_ISOLATED"
    );

    const mgrHrRes = await getOffboardingState(
      makeRequest("/api/workspace/offboarding/state?view=hr", {
        cookie: fixture.tenantA.peopleManager.cookieHeader,
      })
    );
    expect(mgrHrRes.status).toBe(403);

    const empHrRes = await getOffboardingState(
      makeRequest("/api/workspace/offboarding/state?view=hr", {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      })
    );
    expect(empHrRes.status).toBe(403);

    const unMfaRes = await getOffboardingState(
      makeRequest("/api/workspace/offboarding/state?view=hr", {
        cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
      })
    );
    expect(unMfaRes.status).toBe(403);
    expect(((await unMfaRes.json()) as { code?: string }).code).toBe(
      "403_AAL2_MFA_REQUIRED"
    );

    // Anti-self-approval: owner cannot initiate offboarding on self
    const selfCaseRes = await postCreateCase(
      makeRequest("/api/workspace/offboarding/cases", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          empId: fixture.tenantA.orgOwner.empId,
          reason: "VOLUNTARY_RESIGNATION",
          noticeDate: "2026-12-01",
          lastWorkingDate: "2026-12-31",
        },
      })
    );
    expect(selfCaseRes.status).toBe(403);
    expect(((await selfCaseRes.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    // Scoped HRBP cannot register asset in Finance OU
    const finAssetBlocked = await postCreateAsset(
      makeRequest("/api/workspace/offboarding/assets", {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          assetTag: `FIN-BLK-${fixture.runTag}`,
          category: "HARDWARE_SECURITY_KEY",
          modelName: "YubiKey Finance Blocked",
          status: "ASSIGNED",
          assignedEmpId: fixture.tenantA.financeEmp.empId,
          replacementValueCentavos: 450_000,
        },
      })
    );
    expect(finAssetBlocked.status).toBe(403);
    expect(((await finAssetBlocked.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_OU_SCOPE"
    );

    // Owner registers Finance asset; Scoped HRBP must NOT see it
    const finAssetRes = await postCreateAsset(
      makeRequest("/api/workspace/offboarding/assets", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          assetTag: `FIN-AST-${fixture.runTag}`,
          category: "HARDWARE_SECURITY_KEY",
          modelName: "YubiKey 5C Finance",
          status: "ASSIGNED",
          assignedEmpId: fixture.tenantA.financeEmp.empId,
          replacementValueCentavos: 450_000,
        },
      })
    );
    expect(finAssetRes.status).toBe(201);
    finAssetId = ((await finAssetRes.json()) as { asset: { astId: string } }).asset.astId;

    const scopedStateRes = await getOffboardingState(
      makeRequest("/api/workspace/offboarding/state?view=hr", {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      })
    );
    expect(scopedStateRes.status).toBe(200);
    const scopedState = (await scopedStateRes.json()) as OffboardingWorkspaceStateDto;
    expect(scopedState.assets.some((a) => a.astId === finAssetId)).toBe(false);

    // Multi-owner continuity: trg_protect_last_org_owner blocks terminating tenantB sole owner
    let ownerGuardErr: unknown;
    try {
      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        await tx
          .update(organizationMemberships)
          .set({ memStatus: "TERMINATED" })
          .where(eq(organizationMemberships.memId, fixture.tenantB.soleOwner.memId!));
      });
    } catch (err) {
      ownerGuardErr = err;
    }
    expect(extractPgError(ownerGuardErr).message).toContain(
      "409_LAST_ORG_OWNER"
    );
  });

  it("runs full E4 lifecycle: custody block, lost-asset attribution, kill-switch successor fallback, idempotent E2 bridge, immutable post-completion COE, and PG 16-18 RESTRICT probes", async () => {
    // 1. Register & assign Ops IT asset to Direct Report
    const assetRes = await postCreateAsset(
      makeRequest("/api/workspace/offboarding/assets", {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          assetTag: `OPS-AST-${fixture.runTag}`,
          category: "LAPTOP",
          modelName: "ThinkPad T14 Gen 5",
          status: "ASSIGNED",
          assignedEmpId: fixture.tenantA.directReportEmp.empId,
          replacementValueCentavos: 6_500_000,
        },
      })
    );
    expect(assetRes.status).toBe(201);
    opsAssetId = ((await assetRes.json()) as { asset: { astId: string } }).asset.astId;

    // 2. Initiate offboarding case with stored successorEmpId (peopleManager)
    const caseRes = await postCreateCase(
      makeRequest("/api/workspace/offboarding/cases", {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          empId: fixture.tenantA.directReportEmp.empId,
          reason: "INVOLUNTARY_TERMINATION",
          noticeDate: "2026-12-01",
          lastWorkingDate: "2026-12-31",
          successorEmpId: fixture.tenantA.peopleManager.empId,
          exitNotes: "Confidential internal reason must never appear on COE.",
        },
      })
    );
    expect(caseRes.status).toBe(201);
    drCaseId = ((await caseRes.json()) as { ofbId: string }).ofbId;

    // Verify asset automatically flipped to RETURN_PENDING
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [assetRow] = await tx
        .select()
        .from(itAssets)
        .where(eq(itAssets.astId, opsAssetId));
      expect(assetRow?.astStatus).toBe("RETURN_PENDING");
    });

    // Precision Check #1 (partial): ast_assigned_emp_id ON DELETE RESTRICT (PG 16-18 portable)
    let astRestrictErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .delete(employees)
          .where(eq(employees.empId, fixture.tenantA.directReportEmp.empId!));
      });
    } catch (err) {
      astRestrictErr = err;
    }
    expect(["23001", "23503"]).toContain(extractPgError(astRestrictErr).code);

    // 3. PEOPLE_MANAGER cannot sign off IT_ASSETS (403_CLEARANCE_DEPARTMENT_FORBIDDEN)
    const mgrWrongDept = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clearances/IT_ASSETS`, {
        method: "PATCH",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Unauthorized dept" },
      }),
      { params: Promise.resolve({ ofbId: drCaseId, department: "IT_ASSETS" }) }
    );
    expect(mgrWrongDept.status).toBe(403);
    expect(((await mgrWrongDept.json()) as { code?: string }).code).toBe(
      "403_CLEARANCE_DEPARTMENT_FORBIDDEN"
    );

    // 4. HR cannot clear IT_ASSETS while asset is RETURN_PENDING
    const blockedItClr = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clearances/IT_ASSETS`, {
        method: "PATCH",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Premature signoff" },
      }),
      { params: Promise.resolve({ ofbId: drCaseId, department: "IT_ASSETS" }) }
    );
    expect(blockedItClr.status).toBe(409);
    expect(((await blockedItClr.json()) as { code?: string }).code).toBe(
      "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE"
    );

    // 5. Precision Check #3: Transition asset to LOST_OR_DAMAGED — preserves assignee & OU!
    const lostRes = await patchAsset(
      makeRequest(`/api/workspace/offboarding/assets/${opsAssetId}`, {
        method: "PATCH",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          status: "LOST_OR_DAMAGED",
          returnCondition: "Lost laptop reported during exit",
        },
      }),
      { params: Promise.resolve({ astId: opsAssetId }) }
    );
    expect(lostRes.status).toBe(200);
    const lostBody = (await lostRes.json()) as {
      asset: { astAssignedEmpId: string | null; astAssignedOuId: string | null };
    };
    expect(lostBody.asset.astAssignedEmpId).toBe(
      fixture.tenantA.directReportEmp.empId
    );
    expect(lostBody.asset.astAssignedOuId).toBe(fixture.tenantA.opsOuId);

    // 6. PEOPLE_MANAGER cannot sign off same-OU non-report case (403_OUT_OF_REPORTING_TREE)
    // Temporarily initiate a case for financeEmp via Owner to confirm manager isolation
    const peerCaseRes = await postCreateCase(
      makeRequest("/api/workspace/offboarding/cases", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          empId: fixture.tenantA.financeEmp.empId,
          reason: "VOLUNTARY_RESIGNATION",
          noticeDate: "2026-12-01",
          lastWorkingDate: "2026-12-31",
        },
      })
    );
    expect(peerCaseRes.status).toBe(201);
    peerCaseId = ((await peerCaseRes.json()) as { ofbId: string }).ofbId;

    const mgrOutOfTree = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${peerCaseId}/clearances/MANAGER_HANDOVER`, {
        method: "PATCH",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Out of tree" },
      }),
      { params: Promise.resolve({ ofbId: peerCaseId, department: "MANAGER_HANDOVER" }) }
    );
    expect(mgrOutOfTree.status).toBe(403);
    expect(((await mgrOutOfTree.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_REPORTING_TREE"
    );

    // 6b. Same-OU non-report isolation (scopedHrbp is in Operations OU, not reporting to peopleManager)
    //     + Anti-self-approval on clearance sign-off (scopedHrbp cannot sign off own HR_DOCUMENTS)
    const scopedCaseRes = await postCreateCase(
      makeRequest("/api/workspace/offboarding/cases", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          empId: fixture.tenantA.scopedHrbp.empId,
          reason: "VOLUNTARY_RESIGNATION",
          noticeDate: "2026-12-01",
          lastWorkingDate: "2026-12-31",
        },
      })
    );
    expect(scopedCaseRes.status).toBe(201);
    scopedCaseId = ((await scopedCaseRes.json()) as { ofbId: string }).ofbId;

    const mgrSameOuNonReport = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${scopedCaseId}/clearances/MANAGER_HANDOVER`, {
        method: "PATCH",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Same-OU non-report" },
      }),
      { params: Promise.resolve({ ofbId: scopedCaseId, department: "MANAGER_HANDOVER" }) }
    );
    expect(mgrSameOuNonReport.status).toBe(403);
    expect(((await mgrSameOuNonReport.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_REPORTING_TREE"
    );

    const selfClearanceBlocked = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${scopedCaseId}/clearances/HR_DOCUMENTS`, {
        method: "PATCH",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Attempt self sign-off" },
      }),
      { params: Promise.resolve({ ofbId: scopedCaseId, department: "HR_DOCUMENTS" }) }
    );
    expect(selfClearanceBlocked.status).toBe(403);
    expect(((await selfClearanceBlocked.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    // 6c. Privilege ceiling: globalAdmin (rank 80) cannot execute kill switch on ORG_OWNER
    const ownerCaseRes = await postCreateCase(
      makeRequest("/api/workspace/offboarding/cases", {
        method: "POST",
        cookie: fixture.tenantA.globalAdmin.cookieHeader,
        body: {
          empId: fixture.tenantA.orgOwner.empId,
          reason: "VOLUNTARY_RESIGNATION",
          noticeDate: "2026-12-01",
          lastWorkingDate: "2026-12-31",
        },
      })
    );
    expect(ownerCaseRes.status).toBe(201);
    ownerCaseId = ((await ownerCaseRes.json()) as { ofbId: string }).ofbId;

    const privCeilingKsRes = await postExecuteKillSwitch(
      makeRequest(`/api/workspace/offboarding/cases/${ownerCaseId}/execute-kill-switch`, {
        method: "POST",
        cookie: fixture.tenantA.globalAdmin.cookieHeader,
        body: {},
      }),
      { params: Promise.resolve({ ofbId: ownerCaseId }) }
    );
    expect(privCeilingKsRes.status).toBe(403);
    expect(((await privCeilingKsRes.json()) as { code?: string }).code).toBe(
      "403_PRIVILEGE_CEILING"
    );

    // 7. Precision Check #4: Execute kill switch omitting successorEmpId -> falls back to ofb_successor_emp_id!
    const ksRes = await postExecuteKillSwitch(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/execute-kill-switch`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {},
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(ksRes.status).toBe(200);
    const ksBody = (await ksRes.json()) as {
      reparentedCount: number;
      sessionsRevokedCount: number;
    };
    expect(ksBody.reparentedCount).toBe(1);
    expect(ksBody.sessionsRevokedCount).toBeGreaterThanOrEqual(1);

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [drEmp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.empId, fixture.tenantA.directReportEmp.empId!));
      const [peerEmp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.empId, fixture.tenantA.sameOuPeerEmp.empId!));
      const activeSessions = await tx
        .select()
        .from(sessions)
        .where(eq(sessions.userId, fixture.tenantA.directReportEmp.userId));
      expect(drEmp?.empLifecycleStatus).toBe("TERMINATED");
      expect(peerEmp?.empReportsToEmpId).toBe(fixture.tenantA.peopleManager.empId);
      expect(activeSessions).toHaveLength(0);
    });

    // 8. Sign off all 4 clearances (Manager signs MANAGER_HANDOVER, HR signs remaining 3)
    const mgrSignRes = await patchClearance(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clearances/MANAGER_HANDOVER`, {
        method: "PATCH",
        cookie: fixture.tenantA.peopleManager.cookieHeader,
        body: { status: "CLEARED", signoffNotes: "Handover verified" },
      }),
      { params: Promise.resolve({ ofbId: drCaseId, department: "MANAGER_HANDOVER" }) }
    );
    expect(mgrSignRes.status).toBe(200);

    for (const dept of ["IT_ASSETS", "FINANCE", "HR_DOCUMENTS"] as const) {
      const res = await patchClearance(
        makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clearances/${dept}`, {
          method: "PATCH",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { status: "CLEARED", signoffNotes: `${dept} verified` },
        }),
        { params: Promise.resolve({ ofbId: drCaseId, department: dept }) }
      );
      expect(res.status).toBe(200);
    }

    // 9. E2 Payroll Bridge checks: reject FINALIZED, succeed on DRAFT + create OTHER_DEDUCTION, reject duplicate!
    const finalizedRes = await postClearFinalPay(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clear-final-pay`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          finalPayPayrollPeriodId: finalizedPeriodId,
          postAssetDeductionToPayroll: true,
        },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(finalizedRes.status).toBe(409);
    expect(((await finalizedRes.json()) as { code?: string }).code).toBe(
      "409_PAYROLL_PERIOD_FINALIZED"
    );

    const clearRes = await postClearFinalPay(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clear-final-pay`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          finalPayPayrollPeriodId: draftPeriodId,
          postAssetDeductionToPayroll: true,
        },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(clearRes.status).toBe(200);
    const clearBody = (await clearRes.json()) as {
      unreturnedAssetDeductionCentavos: number;
      adjustmentCreated: boolean;
    };
    expect(clearBody.unreturnedAssetDeductionCentavos).toBe(6_500_000);
    expect(clearBody.adjustmentCreated).toBe(true);

    // Precision Check #2: duplicate clear-final-pay rejected with 409_FINAL_PAY_ALREADY_CLEARED
    const dupClearRes = await postClearFinalPay(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/clear-final-pay`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          finalPayPayrollPeriodId: draftPeriodId,
          postAssetDeductionToPayroll: true,
        },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(dupClearRes.status).toBe(409);
    expect(((await dupClearRes.json()) as { code?: string }).code).toBe(
      "409_FINAL_PAY_ALREADY_CLEARED"
    );

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const adjs = await tx
        .select()
        .from(payrollAdjustments)
        .where(
          and(
            eq(payrollAdjustments.praOrgId, fixture.tenantA.orgId),
            eq(payrollAdjustments.praPrpId, draftPeriodId),
            eq(payrollAdjustments.praEmpId, fixture.tenantA.directReportEmp.empId!)
          )
        );
      expect(adjs).toHaveLength(1);
      expect(adjs[0]?.praKind).toBe("OTHER_DEDUCTION");
      expect(Number(adjs[0]?.praAmountCentavos)).toBe(6_500_000);
      expect(adjs[0]?.praSourceRef).toBe(`OFFBOARDING:${drCaseId}`);
    });

    // 10. Complete case -> COMPLETED & sealed
    const completeRes = await postCompleteCase(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/complete`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {},
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(completeRes.status).toBe(200);

    // Trigger blocks tampering UPDATE & DELETE on COMPLETED case BEFORE COE issuance
    let tamperErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(offboardingCases)
          .set({ ofbExitNotes: "Tampered post-completion" })
          .where(eq(offboardingCases.ofbId, drCaseId));
      });
    } catch (err) {
      tamperErr = err;
    }
    expect(extractPgError(tamperErr).code).toBe("42501");
    expect(extractPgError(tamperErr).message).toContain(
      "405_OFFBOARDING_COMPLETED_IMMUTABLE"
    );

    // 11. Precision Check #3: BOPLA blocks client-supplied compensation field on issue-coe
    const boplaCoeRes = await postIssueCoe(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/issue-coe`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { includeCompensation: true, monthlyBasicCentavos: 99_999_900 },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(boplaCoeRes.status).toBe(422);

    // Issue COE POST-COMPLETION (permitted once by trg_offboarding_cases_completed_immutable!)
    const issueCoeRes = await postIssueCoe(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/issue-coe`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { includeCompensation: true },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(issueCoeRes.status).toBe(201);
    const coeBody = (await issueCoeRes.json()) as {
      coeDocId: string;
      coePdfSha256: string;
      includedCompensation: boolean;
    };
    coeDocId = coeBody.coeDocId;
    coeSha256 = coeBody.coePdfSha256;
    expect(coeBody.includedCompensation).toBe(true);

    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const [doc] = await tx
        .select()
        .from(employeeDocuments)
        .where(eq(employeeDocuments.docId, coeDocId));
      expect(doc?.docCategory).toBe("CERTIFICATE_OF_EMPLOYMENT");
      expect(doc?.docRetentionClass).toBe("CIVIL_CONTRACT_4Y");
      if (doc?.docStorageObjectKey) {
        createdStorageKeys.push(doc.docStorageObjectKey);
      }
    });

    // RAM-only preview stream verifies SHA-256, server-derived compensation, and zero adverse wording
    const previewRes = await getCoePreview(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/coe-preview`, {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("content-type")).toBe("application/pdf");
    expect(previewRes.headers.get("x-coe-sha256")).toBe(coeSha256);
    expect(previewRes.headers.get("cache-control")).toContain("no-store");
    const pdfBuffer = Buffer.from(await previewRes.arrayBuffer());
    expect(computeSha256Hex(pdfBuffer)).toBe(coeSha256);
    const pdfText = pdfBuffer.toString("latin1");
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("PHP 45,000.00");
    expect(pdfText).not.toContain("INVOLUNTARY_TERMINATION");
    expect(pdfText).not.toContain("Confidential internal reason");

    // Cross-employee preview blocked for unrelated EMPLOYEE
    const crossEmpPreview = await getCoePreview(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/coe-preview`, {
        cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(crossEmpPreview.status).toBe(403);
    expect(((await crossEmpPreview.json()) as { code?: string }).code).toBe(
      "403_CROSS_EMPLOYEE_OFFBOARDING_FORBIDDEN"
    );

    // Second COE issuance blocked (409_COE_ALREADY_ISSUED)
    const dupCoeRes = await postIssueCoe(
      makeRequest(`/api/workspace/offboarding/cases/${drCaseId}/issue-coe`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { includeCompensation: false },
      }),
      { params: Promise.resolve({ ofbId: drCaseId }) }
    );
    expect(dupCoeRes.status).toBe(409);

    // Precision Check #1: PG 16-18 portable ON DELETE RESTRICT on ofb_coe_doc_id & clr_ofb_id
    let docRestrictErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .delete(employeeDocuments)
          .where(eq(employeeDocuments.docId, coeDocId));
      });
    } catch (err) {
      docRestrictErr = err;
    }
    expect(["23001", "23503"]).toContain(extractPgError(docRestrictErr).code);

    let clrRestrictErr: unknown;
    try {
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .delete(offboardingCases)
          .where(eq(offboardingCases.ofbId, peerCaseId));
      });
    } catch (err) {
      clrRestrictErr = err;
    }
    expect(["23001", "23503"]).toContain(extractPgError(clrRestrictErr).code);

    // Export CSV (clearances & assets) strictly OU-scoped for Scoped HRBP
    const clrCsvRes = await getExportCsv(
      makeRequest("/api/workspace/offboarding/export?type=clearances", {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      })
    );
    expect(clrCsvRes.status).toBe(200);
    const clrCsvText = await clrCsvRes.text();
    expect(clrCsvText).toContain("SECA-006");
    expect(clrCsvText).not.toContain("SECA-008");

    const astCsvRes = await getExportCsv(
      makeRequest("/api/workspace/offboarding/export?type=assets", {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      })
    );
    expect(astCsvRes.status).toBe(200);
    const astCsvText = await astCsvRes.text();
    expect(astCsvText).toContain(`OPS-AST-${fixture.runTag.toUpperCase()}`);
    expect(astCsvText).not.toContain(`FIN-AST-${fixture.runTag.toUpperCase()}`);

    // Verify completed-case DELETE is blocked by trigger even as table owner
    const rawSql = getSqlClient();
    let deleteErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`DELETE FROM public.offboarding_cases WHERE ofb_id = ${drCaseId}::uuid`;
      });
    } catch (err) {
      deleteErr = err;
    }
    expect(extractPgError(deleteErr).code).toBe("42501");
    expect(extractPgError(deleteErr).message).toContain(
      "405_OFFBOARDING_COMPLETED_IMMUTABLE"
    );
  }, 180_000);
});
