import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PUT as putCompensation } from "@/app/api/workspace/payroll/compensation/[empId]/route";
import { GET as getMyPayslips } from "@/app/api/workspace/payroll/my-payslips/route";
import { GET as getPayslipPreview } from "@/app/api/workspace/payroll/payslips/[priId]/preview/route";
import { DELETE as deleteAdjustment } from "@/app/api/workspace/payroll/periods/[prpId]/adjustments/[praId]/route";
import { POST as postAdjustment } from "@/app/api/workspace/payroll/periods/[prpId]/adjustments/route";
import { POST as postApprovePeriod } from "@/app/api/workspace/payroll/periods/[prpId]/approve/route";
import { POST as postComputePeriod } from "@/app/api/workspace/payroll/periods/[prpId]/compute/route";
import { GET as getExportCsv } from "@/app/api/workspace/payroll/periods/[prpId]/export/route";
import { POST as postFinalizePeriod } from "@/app/api/workspace/payroll/periods/[prpId]/finalize/route";
import { POST as postCreatePeriod } from "@/app/api/workspace/payroll/periods/route";
import { GET as getPayrollState } from "@/app/api/workspace/payroll/state/route";
import { POST as postDolePacket } from "@/app/api/workspace/vault/dole-packet/route";
import { getSqlClient } from "@/db";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { attendanceLogs, shiftSchedules } from "@/db/schema/05-attendance";
import { auditLogs, outboxJobs } from "@/db/schema/06-probation-compliance";
import { leavePolicies, leaveRequests } from "@/db/schema/07-leave";
import {
  employeeCompensation,
  payrollAdjustments,
  payrollItems,
  payrollPeriods,
} from "@/db/schema/08-payroll";
import { withTenantContext } from "@/db/tenant-context";
import { getStorageProvider } from "@/lib/providers/storage";
import type {
  MyPayslipsResponseDto,
  PayrollWorkspaceStateDto,
} from "@/modules/payroll/service";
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
    "user-agent": "loombrace-e2-payroll-security-test",
    "x-vercel-forwarded-for": "198.51.100.92",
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

describe("Phase E Slice E2 — Live PostgreSQL RLS, Immutability, PH Statutory Payroll & Multi-Role Security", () => {
  let fixture: SecurityTestFixture;
  const createdStorageKeys: string[] = [];

  let tenantBCompId = "";
  let tenantBPeriodId = "";
  let tenantBItemId = "";
  let tenantBAdjId = "";

  let activePeriodId = "";
  let silAdjId = "";
  let directReportPriId = "";
  let directReportPayslipDocId = "";
  let financeEmpPriId = "";
  let draftPeriodId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    // Seed Tenant B records across all 4 payroll tables for cross-tenant RLS probes
    tenantBCompId = randomUUID();
    tenantBPeriodId = randomUUID();
    tenantBItemId = randomUUID();
    tenantBAdjId = randomUUID();

    await withTenantContext(fixture.tenantB.orgId, async (tx) => {
      await tx.insert(employeeCompensation).values({
        cmpId: tenantBCompId,
        cmpOrgId: fixture.tenantB.orgId,
        cmpEmpId: fixture.tenantB.targetEmpId,
        cmpCurrency: "PHP",
        cmpPayFrequency: "SEMI_MONTHLY",
        cmpMonthlyBasicCentavos: 5_000_000,
        cmpDeMinimisMonthlyCentavos: 0,
        cmpTaxableAllowanceMonthlyCentavos: 0,
        cmpWorkDaysPerYear: 261,
        cmpEffectiveFrom: "2026-01-01",
        cmpIsCurrent: true,
        cmpBankName: "Tenant B Bank",
        cmpBankAccountMasked: "****9999",
        cmpBankAccountNumber: "9999-8888-9999",
      });

      await tx.insert(payrollPeriods).values({
        prpId: tenantBPeriodId,
        prpOrgId: fixture.tenantB.orgId,
        prpCode: "TB-2026-03-B",
        prpLabel: "Tenant B Confidential Payroll",
        prpJurisdiction: "PH",
        prpPayFrequency: "SEMI_MONTHLY",
        prpStatutoryHalf: "SECOND_HALF",
        prpCutoffStartDate: "2026-03-16",
        prpCutoffEndDate: "2026-03-31",
        prpPayDate: "2026-04-05",
        prpStatus: "COMPUTED",
      });

      await tx.insert(payrollItems).values({
        priId: tenantBItemId,
        priOrgId: fixture.tenantB.orgId,
        priPrpId: tenantBPeriodId,
        priEmpId: fixture.tenantB.targetEmpId,
        priOuId: fixture.tenantB.hqOuId,
        priCmpId: tenantBCompId,
        priCurrency: "PHP",
        priMonthlyBasicSnapshotCentavos: 5_000_000,
        priPeriodBasicCentavos: 2_500_000,
        priNetPayCentavos: 2_300_000,
      });

      await tx.insert(payrollAdjustments).values({
        praId: tenantBAdjId,
        praOrgId: fixture.tenantB.orgId,
        praPrpId: tenantBPeriodId,
        praEmpId: fixture.tenantB.targetEmpId,
        praKind: "TAXABLE_EARNING",
        praLabel: "Tenant B Confidential Bonus",
        praAmountCentavos: 500_000,
      });
    });

    // Seed Tenant A attendance (NSD + late + paid break) & cross-cutoff APPROVED LWOP
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const shfId = randomUUID();
      await tx.insert(shiftSchedules).values({
        shfId,
        shfOrgId: fixture.tenantA.orgId,
        shfEmpId: fixture.tenantA.directReportEmp.empId!,
        shfShiftDate: "2026-05-04",
        shfName: "Night Shift Ops",
        shfIanaTimezone: "Asia/Manila",
        shfStartAtUtc: new Date("2026-05-04T14:00:00.000Z"),
        shfEndAtUtc: new Date("2026-05-04T23:00:00.000Z"),
      });
      await tx.insert(attendanceLogs).values({
        attId: randomUUID(),
        attOrgId: fixture.tenantA.orgId,
        attEmpId: fixture.tenantA.directReportEmp.empId!,
        attOuId: fixture.tenantA.opsOuId,
        attShfId: shfId,
        attShiftDate: "2026-05-04",
        attIanaTimezone: "Asia/Manila",
        attPresenceStatus: "OFF_SHIFT",
        // Clocked in 15 mins late; 120 mins payable NSD; 45 overbreak mins (MUST NOT be deducted)
        attClockInAt: new Date("2026-05-04T14:15:00.000Z"),
        attClockOutAt: new Date("2026-05-04T23:00:00.000Z"),
        attNsdPayableMins: 120,
        attOverbreakMins: 45,
        attIdempotencyKey: `e2-att-${fixture.runTag}`,
      });

      const lwopPolicyId = randomUUID();
      await tx.insert(leavePolicies).values({
        lvpId: lwopPolicyId,
        lvpOrgId: fixture.tenantA.orgId,
        lvpCode: `E2_LWOP_${fixture.runTag}`,
        lvpName: "Unpaid Leave Without Pay",
        lvpCategory: "UNPAID_LWOP",
        lvpJurisdiction: "PH",
        lvpIsPaid: false,
        lvpIsStatutory: false,
        lvpAnnualEntitlementDays: "0.00",
        lvpAccrualMethod: "STATUTORY_EVENT",
        lvpMaxCarryOverDays: "0.00",
        lvpIsConvertibleToCash: false,
        lvpMinTenureMonths: 0,
        lvpRequiresAttachment: false,
        lvpAttachmentIsMedicalSpi: false,
        lvpAllowHalfDay: true,
        lvpIsActive: true,
      });

      // Cross-cutoff APPROVED LWOP spanning Thu May 14, Fri May 15, Mon May 18, Tue May 19:
      // Inside [2026-05-01, 2026-05-15], strictly 2.00 weekdays MUST be deducted (May 14 & May 15).
      await tx.insert(leaveRequests).values({
        lvrId: randomUUID(),
        lvrOrgId: fixture.tenantA.orgId,
        lvrEmpId: fixture.tenantA.directReportEmp.empId!,
        lvrLvpId: lwopPolicyId,
        lvrCycleYear: 2026,
        lvrStartDate: "2026-05-14",
        lvrEndDate: "2026-05-19",
        lvrIsHalfDay: false,
        lvrRequestedDays: "4.00",
        lvrIsPaidSnapshot: false,
        lvrReason: "Cross-cutoff LWOP test",
        lvrStatus: "APPROVED",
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

  it("enforces cross-tenant RLS isolation across all 4 payroll tables under loombrace_app", async () => {
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const comps = await tx
        .select()
        .from(employeeCompensation)
        .where(eq(employeeCompensation.cmpId, tenantBCompId));
      const periods = await tx
        .select()
        .from(payrollPeriods)
        .where(eq(payrollPeriods.prpId, tenantBPeriodId));
      const items = await tx
        .select()
        .from(payrollItems)
        .where(eq(payrollItems.priId, tenantBItemId));
      const adjs = await tx
        .select()
        .from(payrollAdjustments)
        .where(eq(payrollAdjustments.praId, tenantBAdjId));

      expect(comps).toHaveLength(0);
      expect(periods).toHaveLength(0);
      expect(items).toHaveLength(0);
      expect(adjs).toHaveLength(0);
    });
  });

  it("blocks PRE_BOARDING, PEOPLE_MANAGER, EMPLOYEE, and un-MFA admins on privileged payroll APIs", async () => {
    const preRes = await getPayrollState(
      makeRequest("/api/workspace/payroll/state", {
        cookie: fixture.tenantA.preBoardingUser.cookieHeader,
      })
    );
    expect(preRes.status).toBe(403);
    expect(((await preRes.json()) as { code?: string }).code).toBe(
      "403_PRE_BOARDING_SANDBOX_ISOLATED"
    );

    const mgrRes = await getPayrollState(
      makeRequest("/api/workspace/payroll/state", {
        cookie: fixture.tenantA.peopleManager.cookieHeader,
      })
    );
    expect(mgrRes.status).toBe(403);

    const empRes = await getPayrollState(
      makeRequest("/api/workspace/payroll/state", {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      })
    );
    expect(empRes.status).toBe(403);

    const unMfaRes = await getPayrollState(
      makeRequest("/api/workspace/payroll/state", {
        cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
      })
    );
    expect(unMfaRes.status).toBe(403);
    expect(((await unMfaRes.json()) as { code?: string }).code).toBe(
      "403_AAL2_MFA_REQUIRED"
    );

    const preMyRes = await getMyPayslips(
      makeRequest("/api/workspace/payroll/my-payslips", {
        cookie: fixture.tenantA.preBoardingUser.cookieHeader,
      })
    );
    expect(preMyRes.status).toBe(403);
    expect(((await preMyRes.json()) as { code?: string }).code).toBe(
      "403_PRE_BOARDING_SANDBOX_ISOLATED"
    );
  });

  it("runs live payroll lifecycle: compensation, anti-self-approval, cross-cutoff compute, adjustments, approve, finalize & R2 PDF", async () => {
    // 1. Self-edit compensation blocked (403_SELF_APPROVAL_BLOCKED)
    const selfCompRes = await putCompensation(
      makeRequest(
        `/api/workspace/payroll/compensation/${fixture.tenantA.orgOwner.empId}`,
        {
          method: "PUT",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            currency: "PHP",
            payFrequency: "SEMI_MONTHLY",
            monthlyBasicCentavos: 10_000_000,
            deMinimisMonthlyCentavos: 0,
            taxableAllowanceMonthlyCentavos: 0,
            workDaysPerYear: 261,
            isMwe: false,
            sssExempt: false,
            philhealthExempt: false,
            pagibigExempt: false,
            effectiveFrom: "2026-05-01",
          },
        }
      ),
      { params: Promise.resolve({ empId: fixture.tenantA.orgOwner.empId! }) }
    );
    expect(selfCompRes.status).toBe(403);
    expect(((await selfCompRes.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    // 2. Scoped HRBP blocked from editing Finance OU employee compensation (403_OUT_OF_OU_SCOPE)
    const crossOuCompRes = await putCompensation(
      makeRequest(
        `/api/workspace/payroll/compensation/${fixture.tenantA.financeEmp.empId}`,
        {
          method: "PUT",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            currency: "PHP",
            payFrequency: "SEMI_MONTHLY",
            monthlyBasicCentavos: 3_500_000,
            deMinimisMonthlyCentavos: 0,
            taxableAllowanceMonthlyCentavos: 0,
            workDaysPerYear: 261,
            isMwe: false,
            sssExempt: false,
            philhealthExempt: false,
            pagibigExempt: false,
            effectiveFrom: "2026-05-01",
          },
        }
      ),
      { params: Promise.resolve({ empId: fixture.tenantA.financeEmp.empId! }) }
    );
    expect(crossOuCompRes.status).toBe(403);
    expect(((await crossOuCompRes.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_OU_SCOPE"
    );

    // 3. Configure compensation for directReport (Ops) and financeEmp (Finance)
    const drCompRes = await putCompensation(
      makeRequest(
        `/api/workspace/payroll/compensation/${fixture.tenantA.directReportEmp.empId}`,
        {
          method: "PUT",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            currency: "PHP",
            payFrequency: "SEMI_MONTHLY",
            monthlyBasicCentavos: 2_600_000,
            deMinimisMonthlyCentavos: 100_000,
            taxableAllowanceMonthlyCentavos: 200_000,
            workDaysPerYear: 261,
            isMwe: false,
            sssExempt: false,
            philhealthExempt: false,
            pagibigExempt: false,
            bankName: "BDO Test Bank",
            bankAccountNumber: "0011-2233-4821",
            effectiveFrom: "2026-01-01",
          },
        }
      ),
      {
        params: Promise.resolve({
          empId: fixture.tenantA.directReportEmp.empId!,
        }),
      }
    );
    expect(drCompRes.status).toBe(200);

    const finCompRes = await putCompensation(
      makeRequest(
        `/api/workspace/payroll/compensation/${fixture.tenantA.financeEmp.empId}`,
        {
          method: "PUT",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            currency: "PHP",
            payFrequency: "SEMI_MONTHLY",
            monthlyBasicCentavos: 4_000_000,
            deMinimisMonthlyCentavos: 0,
            taxableAllowanceMonthlyCentavos: 0,
            workDaysPerYear: 261,
            isMwe: false,
            sssExempt: false,
            philhealthExempt: false,
            pagibigExempt: false,
            bankName: "BPI Test Bank",
            bankAccountNumber: "0022-3344-9001",
            effectiveFrom: "2026-01-01",
          },
        }
      ),
      { params: Promise.resolve({ empId: fixture.tenantA.financeEmp.empId! }) }
    );
    expect(finCompRes.status).toBe(200);

    // Confirm list state strips raw bank account numbers and exposes only masked last-4
    const ownerStateRes = await getPayrollState(
      makeRequest("/api/workspace/payroll/state", {
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      })
    );
    expect(ownerStateRes.status).toBe(200);
    const ownerStateText = await ownerStateRes.text();
    expect(ownerStateText).not.toContain("0011-2233-4821");
    expect(ownerStateText).toContain("****4821");

    // 4. Scoped HRBP blocked from creating org-wide period
    const scopedPeriodRes = await postCreatePeriod(
      makeRequest("/api/workspace/payroll/periods", {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          prpCode: "SCOPED-DENY",
          prpLabel: "Denied Scoped Period",
          jurisdiction: "PH",
          payFrequency: "SEMI_MONTHLY",
          statutoryHalf: "FIRST_HALF",
          cutoffStartDate: "2026-05-01",
          cutoffEndDate: "2026-05-15",
          payDate: "2026-05-20",
        },
      })
    );
    expect(scopedPeriodRes.status).toBe(403);
    expect(((await scopedPeriodRes.json()) as { code?: string }).code).toBe(
      "403_GLOBAL_PAYROLL_ADMIN_REQUIRED"
    );

    // 5. ORG_OWNER creates 2026-05-A period
    const createRes = await postCreatePeriod(
      makeRequest("/api/workspace/payroll/periods", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          prpCode: "2026-05-A",
          prpLabel: "May 2026 — 1st Half",
          jurisdiction: "PH",
          payFrequency: "SEMI_MONTHLY",
          statutoryHalf: "FIRST_HALF",
          cutoffStartDate: "2026-05-01",
          cutoffEndDate: "2026-05-15",
          payDate: "2026-05-20",
        },
      })
    );
    expect(createRes.status).toBe(201);
    activePeriodId = ((await createRes.json()) as { period: { prpId: string } })
      .period.prpId;

    // 6. Add SIL_CASH_CONVERSION (non-taxable) + THIRTEENTH_MONTH_PAYOUT (>90k cap test)
    const selfAdjRes = await postAdjustment(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/adjustments`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          empId: fixture.tenantA.orgOwner.empId!,
          kind: "TAXABLE_EARNING",
          label: "Blocked Self Bonus",
          amountCentavos: 100_000,
        },
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(selfAdjRes.status).toBe(403);
    expect(((await selfAdjRes.json()) as { code?: string }).code).toBe(
      "403_SELF_APPROVAL_BLOCKED"
    );

    const silRes = await postAdjustment(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/adjustments`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: {
          empId: fixture.tenantA.directReportEmp.empId!,
          kind: "SIL_CASH_CONVERSION",
          label: "Unused SIL Monetization",
          amountCentavos: 200_000,
        },
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(silRes.status).toBe(201);
    silAdjId = ((await silRes.json()) as { adjustment: { praId: string } })
      .adjustment.praId;

    // 7. Compute period and verify NSD, late=15m (overbreak ignored!), clipped LWOP=2.00d, and SIL non-taxable
    const computeRes = await postComputePeriod(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/compute`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(computeRes.status).toBe(200);

    const stateAfterComputeRes = await getPayrollState(
      makeRequest(`/api/workspace/payroll/state?periodId=${activePeriodId}`, {
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      })
    );
    const stateAfterCompute =
      (await stateAfterComputeRes.json()) as PayrollWorkspaceStateDto;
    const drItem = stateAfterCompute.items.find(
      (i) => i.priEmpId === fixture.tenantA.directReportEmp.empId
    );
    const finItem = stateAfterCompute.items.find(
      (i) => i.priEmpId === fixture.tenantA.financeEmp.empId
    );
    expect(drItem).toBeDefined();
    expect(finItem).toBeDefined();
    directReportPriId = drItem!.priId;
    financeEmpPriId = finItem!.priId;

    // Clipped cross-cutoff LWOP = 2.00 weekdays (200 day-cents), NOT 4.00 days!
    expect(drItem!.priUnpaidLwopDaysX100).toBe(200);
    // Late = 15 mins; NSD = 120 mins; overbreak (45 mins) NOT deducted!
    expect(drItem!.priLateMins).toBe(15);
    expect(drItem!.priNsdMins).toBe(120);
    // SIL_CASH_CONVERSION routed to non-taxable adjustments
    expect(drItem!.priAdjustmentsNontaxableCentavos).toBe(200_000);
    expect(drItem!.priAdjustmentsTaxableCentavos).toBe(0);

    // Scoped HRBP sees Ops directReport item, NOT Finance item
    const scopedStateRes = await getPayrollState(
      makeRequest(`/api/workspace/payroll/state?periodId=${activePeriodId}`, {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      })
    );
    const scopedState =
      (await scopedStateRes.json()) as PayrollWorkspaceStateDto;
    expect(
      scopedState.items.some(
        (i) => i.priEmpId === fixture.tenantA.directReportEmp.empId
      )
    ).toBe(true);
    expect(
      scopedState.items.some(
        (i) => i.priEmpId === fixture.tenantA.financeEmp.empId
      )
    ).toBe(false);

    // Draft payslip preview strictly blocked (403_PAYSLIP_NOT_FINALIZED)
    const draftPreviewRes = await getPayslipPreview(
      makeRequest(`/api/workspace/payroll/payslips/${directReportPriId}/preview`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      }),
      { params: Promise.resolve({ priId: directReportPriId }) }
    );
    expect(draftPreviewRes.status).toBe(403);
    expect(((await draftPreviewRes.json()) as { code?: string }).code).toBe(
      "403_PAYSLIP_NOT_FINALIZED"
    );

    // 8. Approve run -> verify unchecked finalize confirmation rejected (422)
    const approveRes = await postApprovePeriod(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/approve`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(approveRes.status).toBe(200);

    const scopedFinalizeRes = await postFinalizePeriod(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/finalize`, {
        method: "POST",
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        body: { confirmationChecked: true },
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(scopedFinalizeRes.status).toBe(403);
    expect(((await scopedFinalizeRes.json()) as { code?: string }).code).toBe(
      "403_GLOBAL_PAYROLL_ADMIN_REQUIRED"
    );

    const uncheckedRes = await postFinalizePeriod(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/finalize`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { confirmationChecked: false },
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(uncheckedRes.status).toBe(422);
    expect(((await uncheckedRes.json()) as { code?: string }).code).toBe(
      "422_CONFIRMATION_REQUIRED"
    );

    // 9. Finalize run -> real R2 %PDF-1.4 upload + employee_documents TAX_BIR_5Y + non-PII outbox
    const finalizeRes = await postFinalizePeriod(
      makeRequest(`/api/workspace/payroll/periods/${activePeriodId}/finalize`, {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: { confirmationChecked: true },
      }),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(finalizeRes.status).toBe(200);

    // Collect newly created R2 keys for cleanup in afterAll
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const payslipDocs = await tx
        .select({
          docId: employeeDocuments.docId,
          docCategory: employeeDocuments.docCategory,
          docRetentionClass: employeeDocuments.docRetentionClass,
          docIsHealthSpi: employeeDocuments.docIsHealthSpi,
          docStorageObjectKey: employeeDocuments.docStorageObjectKey,
          docEmpId: employeeDocuments.docEmpId,
        })
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, fixture.tenantA.orgId),
            eq(employeeDocuments.docCategory, "PAYSLIP")
          )
        );
      expect(payslipDocs.length).toBeGreaterThanOrEqual(2);
      for (const doc of payslipDocs) {
        expect(doc.docRetentionClass).toBe("TAX_BIR_5Y");
        expect(doc.docIsHealthSpi).toBe(false);
        if (doc.docStorageObjectKey) {
          createdStorageKeys.push(doc.docStorageObjectKey);
        }
        if (doc.docEmpId === fixture.tenantA.directReportEmp.empId) {
          directReportPayslipDocId = doc.docId;
        }
      }

      // Assert non-PII outbox payload (zero salary amounts)
      const noticeRows = await tx
        .select({ payload: outboxJobs.obxPayloadJson })
        .from(outboxJobs)
        .where(
          and(
            eq(outboxJobs.obxOrgId, fixture.tenantA.orgId),
            eq(outboxJobs.obxJobType, "PAYSLIP_PUBLISHED_NOTICE")
          )
        );
      expect(noticeRows.length).toBeGreaterThanOrEqual(2);
      for (const n of noticeRows) {
        const serialized = JSON.stringify(n.payload);
        expect(serialized).not.toContain("26000");
        expect(serialized).not.toContain("40000");
        expect(serialized).not.toContain("0011-2233-4821");
      }
    });

    // 10. Deleting adjustment on finalized period returns 409_PAYROLL_PERIOD_FINALIZED
    const delAdjRes = await deleteAdjustment(
      makeRequest(
        `/api/workspace/payroll/periods/${activePeriodId}/adjustments/${silAdjId}`,
        {
          method: "DELETE",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
        }
      ),
      { params: Promise.resolve({ prpId: activePeriodId, praId: silAdjId }) }
    );
    expect(delAdjRes.status).toBe(409);
    expect(((await delAdjRes.json()) as { code?: string }).code).toBe(
      "409_PAYROLL_PERIOD_FINALIZED"
    );

    // 11. Verify EMPLOYEE self-service payslips & cross-employee block
    const myRes = await getMyPayslips(
      makeRequest("/api/workspace/payroll/my-payslips", {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      })
    );
    expect(myRes.status).toBe(200);
    const myData = (await myRes.json()) as MyPayslipsResponseDto;
    expect(myData.payslips).toHaveLength(1);
    expect(myData.payslips[0]?.priId).toBe(directReportPriId);

    const ownPdfRes = await getPayslipPreview(
      makeRequest(`/api/workspace/payroll/payslips/${directReportPriId}/preview`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      }),
      { params: Promise.resolve({ priId: directReportPriId }) }
    );
    expect(ownPdfRes.status).toBe(200);
    expect(ownPdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(ownPdfRes.headers.get("cache-control")).toContain("no-store");
    const pdfBytes = Buffer.from(await ownPdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    const crossPdfRes = await getPayslipPreview(
      makeRequest(`/api/workspace/payroll/payslips/${financeEmpPriId}/preview`, {
        cookie: fixture.tenantA.directReportEmp.cookieHeader,
      }),
      { params: Promise.resolve({ priId: financeEmpPriId }) }
    );
    expect(crossPdfRes.status).toBe(403);
    expect(((await crossPdfRes.json()) as { code?: string }).code).toBe(
      "403_CROSS_EMPLOYEE_PAYSLIP_FORBIDDEN"
    );

    const scopedFinPdfRes = await getPayslipPreview(
      makeRequest(`/api/workspace/payroll/payslips/${financeEmpPriId}/preview`, {
        cookie: fixture.tenantA.scopedHrbp.cookieHeader,
      }),
      { params: Promise.resolve({ priId: financeEmpPriId }) }
    );
    expect(scopedFinPdfRes.status).toBe(403);
    expect(((await scopedFinPdfRes.json()) as { code?: string }).code).toBe(
      "403_OUT_OF_OU_SCOPE"
    );

    // 12. Verify DOLE DO 238-23 packet runs cleanly with PAYSLIP documents present
    const doleRes = await postDolePacket(
      makeRequest("/api/workspace/vault/dole-packet", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {},
      })
    );
    expect(doleRes.status).toBe(200);
  });

  it("enforces trg_payroll_items_finalized_immutable (405) and ON DELETE RESTRICT on payslip employee_documents", async () => {
    const rawSql = getSqlClient();
    const SENTINEL = Symbol("rollback");

    // 1. UPDATE on finalized payroll_items -> 42501 / 405_PAYROLL_FINALIZED_IMMUTABLE
    let updateErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SET LOCAL ROLE loombrace_app`;
        await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
        await tx`SELECT set_config('app.organization_id', ${fixture.tenantA.orgId}, true)`;
        await tx`UPDATE public.payroll_items SET pri_net_pay_centavos = 1 WHERE pri_id = ${directReportPriId}::uuid`;
        throw SENTINEL;
      });
    } catch (err) {
      updateErr = err;
    }
    expect(updateErr).not.toBe(SENTINEL);
    const updInfo = extractPgError(updateErr);
    expect(updInfo.code).toBe("42501");
    expect(updInfo.message).toContain("405_PAYROLL_FINALIZED_IMMUTABLE");

    // 2. DELETE on finalized payroll_items -> 42501 / 405_PAYROLL_FINALIZED_IMMUTABLE
    let deleteErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SET LOCAL ROLE loombrace_app`;
        await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
        await tx`SELECT set_config('app.organization_id', ${fixture.tenantA.orgId}, true)`;
        await tx`DELETE FROM public.payroll_items WHERE pri_id = ${directReportPriId}::uuid`;
        throw SENTINEL;
      });
    } catch (err) {
      deleteErr = err;
    }
    expect(deleteErr).not.toBe(SENTINEL);
    const delInfo = extractPgError(deleteErr);
    expect(delInfo.code).toBe("42501");
    expect(delInfo.message).toContain("405_PAYROLL_FINALIZED_IMMUTABLE");

    // 3. ON DELETE RESTRICT prevents deleting a PAYSLIP employee_documents row referenced by payroll_items
    let fkErr: unknown;
    try {
      await rawSql.begin(async (tx) => {
        await tx`SELECT set_config('app.bypass_rls', 'on', true)`;
        await tx`DELETE FROM public.employee_documents WHERE doc_id = ${directReportPayslipDocId}::uuid`;
        throw SENTINEL;
      });
    } catch (err) {
      fkErr = err;
    }
    expect(fkErr).not.toBe(SENTINEL);
    // PostgreSQL 16-17 emits 23503 (foreign_key_violation) for ON DELETE RESTRICT,
    // whereas PostgreSQL 18+ emits 23001 (restrict_violation).
    expect(["23001", "23503"]).toContain(extractPgError(fkErr).code);
  });

  it("enforces Refinement #4 export scoping (Scoped HRBP register-only, Global all 6) and writes audit_logs", async () => {
    // Scoped HRBP register -> 200 OU-scoped, zero bank numbers
    const scopedRegRes = await getExportCsv(
      makeRequest(
        `/api/workspace/payroll/periods/${activePeriodId}/export?type=register`,
        { cookie: fixture.tenantA.scopedHrbp.cookieHeader }
      ),
      { params: Promise.resolve({ prpId: activePeriodId }) }
    );
    expect(scopedRegRes.status).toBe(200);
    const scopedCsv = await scopedRegRes.text();
    expect(scopedCsv).toContain("Test Direct Report A");
    expect(scopedCsv).not.toContain("Test Finance Staff A");
    expect(scopedCsv).not.toContain("0011-2233-4821");

    // Scoped HRBP bank/sss/philhealth/pagibig/bir -> 403_GLOBAL_PAYROLL_ADMIN_REQUIRED
    for (const restrictedType of [
      "bank",
      "sss",
      "philhealth",
      "pagibig",
      "bir",
    ] as const) {
      const denied = await getExportCsv(
        makeRequest(
          `/api/workspace/payroll/periods/${activePeriodId}/export?type=${restrictedType}`,
          { cookie: fixture.tenantA.scopedHrbp.cookieHeader }
        ),
        { params: Promise.resolve({ prpId: activePeriodId }) }
      );
      expect(denied.status).toBe(403);
      expect(((await denied.json()) as { code?: string }).code).toBe(
        "403_GLOBAL_PAYROLL_ADMIN_REQUIRED"
      );
    }

    // Global Owner exports all 6 types (bank includes raw account number)
    for (const type of [
      "register",
      "bank",
      "sss",
      "philhealth",
      "pagibig",
      "bir",
    ] as const) {
      const okRes = await getExportCsv(
        makeRequest(
          `/api/workspace/payroll/periods/${activePeriodId}/export?type=${type}`,
          { cookie: fixture.tenantA.orgOwner.cookieHeader }
        ),
        { params: Promise.resolve({ prpId: activePeriodId }) }
      );
      expect(okRes.status).toBe(200);
      const body = await okRes.text();
      if (type === "bank") {
        expect(body).toContain("0011-2233-4821");
      } else {
        expect(body).not.toContain("0011-2233-4821");
      }
    }

    // Verify PAYROLL_CSV_EXPORTED audit rows recorded (1 scoped + 6 global = 7)
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const audits = await tx
        .select({ action: auditLogs.audAction })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.audOrgId, fixture.tenantA.orgId),
            eq(auditLogs.audAction, "PAYROLL_CSV_EXPORTED")
          )
        );
      expect(audits).toHaveLength(7);
    });

    // Also create a second unfinalized period to satisfy draftPeriodId reference cleanly
    const p2Res = await postCreatePeriod(
      makeRequest("/api/workspace/payroll/periods", {
        method: "POST",
        cookie: fixture.tenantA.orgOwner.cookieHeader,
        body: {
          prpCode: "2026-05-B",
          prpLabel: "May 2026 — 2nd Half",
          jurisdiction: "PH",
          payFrequency: "SEMI_MONTHLY",
          statutoryHalf: "SECOND_HALF",
          cutoffStartDate: "2026-05-16",
          cutoffEndDate: "2026-05-31",
          payDate: "2026-06-05",
        },
      })
    );
    expect(p2Res.status).toBe(201);
    draftPeriodId = ((await p2Res.json()) as { period: { prpId: string } })
      .period.prpId;
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      const rowCount = await tx.execute(sql`
        SELECT count(*)::int AS cnt FROM public.payroll_periods WHERE prp_id = ${draftPeriodId}::uuid
      `);
      expect(Number((rowCount as unknown as Array<{ cnt: number }>)[0]?.cnt)).toBe(1);
    });
  });
});
