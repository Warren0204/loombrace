import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getWorkspaceState } from "@/app/api/workspace/state/route";
import { GET as getWorkspacePresence } from "@/app/api/workspace/presence/route";
import { POST as postDomainVerify } from "@/app/api/workspace/identity/domains/verify/route";
import {
  DELETE as deleteOrgUnit,
  PATCH as patchOrgUnit,
  POST as postOrgUnit,
} from "@/app/api/workspace/identity/org-units/route";
import { POST as postGovernance } from "@/app/api/workspace/identity/governance/route";
import { POST as postRoster } from "@/app/api/workspace/identity/roster/route";
import { POST as postAttendancePolicies } from "@/app/api/workspace/attendance/policies/route";
import { POST as postAttendanceSchedules } from "@/app/api/workspace/attendance/schedules/route";
import { POST as postAttendancePunches } from "@/app/api/workspace/attendance/punches/route";
import {
  PATCH as patchAttendanceExceptions,
  POST as postAttendanceExceptions,
} from "@/app/api/workspace/attendance/exceptions/route";
import { GET as getPayrollCsv } from "@/app/api/workspace/attendance/payroll-csv/route";
import { POST as postProbationTemplates } from "@/app/api/workspace/probation/templates/route";
import { POST as postProbationRecommendations } from "@/app/api/workspace/probation/recommendations/route";
import { POST as postProbationOutcomes } from "@/app/api/workspace/probation/outcomes/route";
import { POST as postProbationAcknowledge } from "@/app/api/workspace/probation/acknowledge/route";
import { POST as postProbationLockProbe } from "@/app/api/workspace/probation/lock-probe/route";
import {
  GET as getComplianceAuditLogs,
  POST as postComplianceAuditTamper,
} from "@/app/api/workspace/compliance/audit-logs/route";
import {
  PATCH as patchComplianceIncidents,
  POST as postComplianceIncidents,
} from "@/app/api/workspace/compliance/incidents/route";
import { GET as getComplianceAsir } from "@/app/api/workspace/compliance/asir/route";
import { POST as postAiPia } from "@/app/api/workspace/ai/pia/route";
import { POST as postAiGovernance } from "@/app/api/workspace/compliance/ai-governance/route";
import { db } from "@/db";
import { sessions } from "@/db/schema/01-auth";
import { organizations } from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
} from "@/db/schema/03-identity-org";
import { employeeDocuments, esignEnvelopes } from "@/db/schema/04-vault-esign";
import { attendanceLogs, breakLogs } from "@/db/schema/05-attendance";
import {
  auditLogs,
  employeeEvaluations,
  outboxJobs,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import { computeCanonicalCriteriaSha256 } from "@/lib/probation/criteria-integrity";
import {
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
    readonly extraHeaders?: Record<string, string>;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-pass4a-integration-test",
    ...options.extraHeaders,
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

describe("Phase B Pass 4A — Live Persistence Modules (identity, attendance, probation, compliance & outbox_jobs)", () => {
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
  // PASS4A-01: Live Workspace Bootstrap & Cross-Tenant RLS Isolation
  // ===========================================================================
  describe("PASS4A-01: Workspace Bootstrap & Tenant RLS Isolation", () => {
    it("rejects unauthenticated requests with 401 and Cache-Control: no-store, private", async () => {
      const res = await getWorkspaceState(makeRequest("/api/workspace/state"));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store, private");
    });

    it("hydrates Tenant A for orgOwner with zero Tenant B bleed and enforces OU isolation for scopedHrbp", async () => {
      const ownerRes = await getWorkspaceState(
        makeRequest("/api/workspace/state", {
          cookie: fixture.tenantA.orgOwner.cookieHeader,
        })
      );
      expect(ownerRes.status).toBe(200);
      expect(ownerRes.headers.get("cache-control")).toBe("no-store, private");
      const ownerData = (await ownerRes.json()) as {
        activeOrg: { org_id: string };
        employees: Array<{ emp_id: string }>;
        selfServiceDocuments: Array<{ doc_id: string }>;
      };

      expect(ownerData.activeOrg.org_id).toBe(fixture.tenantA.orgId);
      expect(
        ownerData.employees.some((e) => e.emp_id === fixture.tenantB.targetEmpId)
      ).toBe(false);
      expect(
        ownerData.selfServiceDocuments.some(
          (d) => d.doc_id === fixture.tenantB.targetDocId
        )
      ).toBe(false);

      const hrbpRes = await getWorkspaceState(
        makeRequest("/api/workspace/state", {
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        })
      );
      expect(hrbpRes.status).toBe(200);
      const hrbpData = (await hrbpRes.json()) as {
        employees: Array<{ emp_id: string }>;
      };
      expect(
        hrbpData.employees.some(
          (e) => e.emp_id === fixture.tenantA.directReportEmp.empId
        )
      ).toBe(true);
      expect(
        hrbpData.employees.some(
          (e) => e.emp_id === fixture.tenantA.financeEmp.empId
        )
      ).toBe(false);
    });

    it("blocks PRE_BOARDING and PLATFORM_SUPERADMIN from /api/workspace/state", async () => {
      const preRes = await getWorkspaceState(
        makeRequest("/api/workspace/state", {
          cookie: fixture.tenantA.preBoardingUser.cookieHeader,
        })
      );
      expect(preRes.status).toBe(403);
      expect(((await preRes.json()) as { code: string }).code).toBe(
        "403_PRE_BOARDING_SANDBOX_ISOLATED"
      );

      const superRes = await getWorkspaceState(
        makeRequest("/api/workspace/state", {
          cookie: fixture.platformSuperadmin.cookieHeader,
        })
      );
      expect(superRes.status).toBe(403);
      expect(((await superRes.json()) as { code: string }).code).toBe(
        "403_SUPERADMIN_ZERO_PII_SNOOPING"
      );
    });
  });

  // ===========================================================================
  // PASS4A-02: Identity Module — Org Units, Governance, Roster & 4-Step Offboarding
  // ===========================================================================
  describe("PASS4A-02: Identity Module & Atomic 4-Step Offboarding", () => {
    it("enforces strict Zod schemas, trusted x-vercel-forwarded-for IP extraction, org_units CRUD, and 409 active-headcount guard", async () => {
      // Unknown properties rejected by `.strict()` Zod schema
      const badRes = await postOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            parentOuId: fixture.tenantA.opsOuId,
            name: "Injected Field Unit",
            unexpectedField: true,
          },
        })
      );
      expect(badRes.status).toBe(422);

      // DNS TXT check with RFC 2606 `.example` hostname returns clean local fallback note
      const dnsRes = await postDomainVerify(
        makeRequest("/api/workspace/identity/domains/verify", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { hostname: `cebuwave-live-${fixture.runTag}.example` },
        })
      );
      expect(dnsRes.status).toBe(200);
      const dnsBody = (await dnsRes.json()) as {
        ok: boolean;
        verified: boolean;
        isExampleFallback: boolean;
        verificationToken: string;
      };
      expect(dnsBody.ok).toBe(true);
      expect(dnsBody.isExampleFallback).toBe(true);
      expect(dnsBody.verificationToken).toMatch(/^loombrace-verify-/);

      // Create child OU with both x-vercel-forwarded-for and spoofed x-forwarded-for
      const createRes = await postOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          extraHeaders: {
            "x-vercel-forwarded-for": "198.51.100.42",
            "x-forwarded-for": "203.0.113.99",
          },
          body: {
            parentOuId: fixture.tenantA.opsOuId,
            name: "Cebu Night Desk",
          },
        })
      );
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as {
        ok: boolean;
        ouId: string;
        materializedPath: string;
      };
      expect(createdBody.materializedPath).toBe(
        "/hq/operations/cebu-night-desk/"
      );

      // Verify synchronous audit_logs captured trusted x-vercel-forwarded-for IP first
      const [ouAudit] = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select()
            .from(auditLogs)
            .where(
              and(
                eq(auditLogs.audAction, "ORG_UNIT_CREATED"),
                eq(auditLogs.audEntityId, createdBody.ouId)
              )
            )
            .limit(1)
      );
      expect(ouAudit).toBeDefined();
      expect(ouAudit?.audIpAddress).toBe("198.51.100.42");
      expect(ouAudit?.audPayloadSha256).toMatch(/^[0-9a-f]{64}$/);

      // Rename child OU
      const renameRes = await patchOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "PATCH",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { ouId: createdBody.ouId, name: "Cebu Priority Desk" },
        })
      );
      expect(renameRes.status).toBe(200);

      // Archiving an OU with active child unit fails with 409_OU_HAS_ACTIVE_CHILDREN
      const blockedChildrenArchive = await deleteOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "DELETE",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { ouId: fixture.tenantA.opsOuId },
        })
      );
      expect(blockedChildrenArchive.status).toBe(409);
      expect(
        ((await blockedChildrenArchive.json()) as { code: string }).code
      ).toBe("409_OU_HAS_ACTIVE_CHILDREN");

      // Archiving the empty child OU succeeds
      const okArchive = await deleteOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "DELETE",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { ouId: createdBody.ouId },
        })
      );
      expect(okArchive.status).toBe(200);

      // Now archiving /hq/operations/ (0 children, active employees) fails with 409_OU_HAS_ACTIVE_EMPLOYEES
      const blockedArchive = await deleteOrgUnit(
        makeRequest("/api/workspace/identity/org-units", {
          method: "DELETE",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { ouId: fixture.tenantA.opsOuId },
        })
      );
      expect(blockedArchive.status).toBe(409);
      expect(((await blockedArchive.json()) as { code: string }).code).toBe(
        "409_OU_HAS_ACTIVE_EMPLOYEES"
      );
    });

    it("enforces privilege ceiling, anti-self-approval, custom groups, bulk CSV, reporting cycles, and atomic 4-step offboarding", async () => {
      // Privilege ceiling: Rank 80 Global Admin cannot assign Rank 100 ORG_OWNER
      const ceilingRes = await postGovernance(
        makeRequest("/api/workspace/identity/governance", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            action: "ASSIGN_SCOPE",
            targetMemId: fixture.tenantA.peopleManager.memId,
            grpId: fixture.tenantA.ownerGrpId,
            ouId: fixture.tenantA.hqOuId,
            includeChildren: true,
          },
        })
      );
      expect(ceilingRes.status).toBe(403);
      expect(((await ceilingRes.json()) as { code: string }).code).toBe(
        "403_PRIVILEGE_CEILING"
      );

      // Anti-self-approval: ORG_OWNER cannot assign scope to self
      const selfRes = await postGovernance(
        makeRequest("/api/workspace/identity/governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "ASSIGN_SCOPE",
            targetMemId: fixture.tenantA.orgOwner.memId,
            grpId: fixture.tenantA.adminGrpId,
            ouId: fixture.tenantA.hqOuId,
            includeChildren: true,
          },
        })
      );
      expect(selfRes.status).toBe(403);
      expect(((await selfRes.json()) as { code: string }).code).toBe(
        "403_SELF_APPROVAL_BLOCKED"
      );

      // Create custom permission group
      const grpRes = await postGovernance(
        makeRequest("/api/workspace/identity/governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "CREATE_GROUP",
            name: "Shift Coordinator",
            code: "SHIFT_COORD",
            rank: 45,
            description: "Least-privilege shift scheduling helper.",
            capabilities: [
              "attendance.shifts.schedule",
              "attendance.breaks.monitor",
            ],
          },
        })
      );
      expect(grpRes.status).toBe(200);

      // Direct Add Employee + Reporting cycle rejection
      const addRes = await postRoster(
        makeRequest("/api/workspace/identity/roster", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "ADD_EMPLOYEE",
            emp_code: "SECA-091",
            emp_legal_full_name: "Liza Mendoza",
            emp_job_title: "Operations Coordinator",
            emp_email: `liza.mendoza@sec-a-${fixture.runTag}.example`,
            emp_ou_id: fixture.tenantA.opsOuId,
            emp_reports_to_emp_id: fixture.tenantA.peopleManager.empId,
            emp_employment_type: "REGULAR",
            is_attendance_tracked: true,
          },
        })
      );
      expect(addRes.status).toBe(200);

      // Reporting cycle: Manager -> DirectReport (who already reports to Manager) -> 422_REPORTING_CYCLE
      const cycleRes = await postRoster(
        makeRequest("/api/workspace/identity/roster", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "REASSIGN_MANAGER",
            empId: fixture.tenantA.peopleManager.empId,
            proposedManagerEmpId: fixture.tenantA.directReportEmp.empId,
          },
        })
      );
      expect(cycleRes.status).toBe(422);
      expect(((await cycleRes.json()) as { code: string }).code).toBe(
        "422_REPORTING_CYCLE"
      );

      // Transactional Bulk CSV import
      const csvText = [
        "employee_code,legal_full_name,job_title,email,ou_code,reports_to_code",
        `SECA-092,Paolo Santos,Support Analyst,paolo.santos@sec-a-${fixture.runTag}.example,operations,SECA-005`,
      ].join("\n");
      const csvRes = await postRoster(
        makeRequest("/api/workspace/identity/roster", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { action: "BULK_CSV_IMPORT", csvText },
        })
      );
      expect(csvRes.status).toBe(200);

      // Last ORG_OWNER continuity guard on Tenant B soleOwner via DEMOTE_OWNER -> 409_LAST_ORG_OWNER
      const lastOwnerRes = await postGovernance(
        makeRequest("/api/workspace/identity/governance", {
          method: "POST",
          cookie: fixture.tenantB.soleOwner.cookieHeader,
          body: {
            action: "DEMOTE_OWNER",
            targetMemId: fixture.tenantB.soleOwner.memId,
            fallbackGrpCode: "EMPLOYEE",
          },
        })
      );
      expect(lastOwnerRes.status).toBe(409);
      expect(((await lastOwnerRes.json()) as { code: string }).code).toBe(
        "409_LAST_ORG_OWNER"
      );

      // Fresh re-auth <= 5m check for privileged target (`unMfaAdmin`, Rank 80):
      // Age owner's session createdAt by 10 minutes first -> must fail with 403_FRESH_REAUTH_REQUIRED
      await db
        .update(sessions)
        .set({ createdAt: new Date(Date.now() - 10 * 60 * 1000) })
        .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

      const staleOffboard = await postRoster(
        makeRequest("/api/workspace/identity/roster", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "OFFBOARD_EMPLOYEE",
            empId: fixture.tenantA.unMfaAdmin.empId,
            replacementManagerEmpId: null,
          },
        })
      );
      expect(staleOffboard.status).toBe(403);
      expect(((await staleOffboard.json()) as { code: string }).code).toBe(
        "403_FRESH_REAUTH_REQUIRED"
      );

      // Refresh owner's session createdAt timestamp -> execute Atomic 4-Step Offboarding
      await db
        .update(sessions)
        .set({ createdAt: new Date() })
        .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

      const offboardRes = await postRoster(
        makeRequest("/api/workspace/identity/roster", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "OFFBOARD_EMPLOYEE",
            empId: fixture.tenantA.unMfaAdmin.empId,
            replacementManagerEmpId: null,
          },
        })
      );
      expect(offboardRes.status).toBe(200);

      // Verify 100% session deletion + scope revocation + TERMINATED status + audit_logs
      const remainingSessions = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, fixture.tenantA.unMfaAdmin.userId));
      expect(remainingSessions).toHaveLength(0);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [empRow] = await tx
          .select()
          .from(employees)
          .where(eq(employees.empId, fixture.tenantA.unMfaAdmin.empId!))
          .limit(1);
        expect(empRow?.empLifecycleStatus).toBe("TERMINATED");
        expect(empRow?.empSeparatedAt).not.toBeNull();

        const [memRow] = await tx
          .select()
          .from(organizationMemberships)
          .where(
            eq(
              organizationMemberships.memId,
              fixture.tenantA.unMfaAdmin.memId!
            )
          )
          .limit(1);
        expect(memRow?.memStatus).toBe("TERMINATED");

        const remainingScopes = await tx
          .select()
          .from(membershipGroupScopes)
          .where(
            eq(
              membershipGroupScopes.mgsMemId,
              fixture.tenantA.unMfaAdmin.memId!
            )
          );
        expect(remainingScopes).toHaveLength(0);

        const [offboardAudit] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audAction, "STAFF_OFFBOARDED_KILL_SWITCH"),
              eq(auditLogs.audEntityId, fixture.tenantA.unMfaAdmin.empId!)
            )
          )
          .limit(1);
        expect(offboardAudit).toBeDefined();
      });
    });
  });

  // ===========================================================================
  // PASS4A-03: Attendance Module — Policies, Server-UTC Punches, Pan American, Webhooks & Payroll CSV
  // ===========================================================================
  describe("PASS4A-03: Attendance, Break Guardrails, Server-UTC Punches & Payroll CSV", () => {
    it("enforces global policy boundaries, SSRF webhook validation, OU Sec. 7 rules, and reporting-tree schedules", async () => {
      // Scoped HRBP cannot mutate global shift policy
      const hrbpPolRes = await postAttendancePolicies(
        makeRequest("/api/workspace/attendance/policies", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "UPDATE_SHIFT_POLICY",
            shf_name: "Unauthorized Policy Edit",
            shf_start_local: "09:00",
            shf_end_local: "18:00",
            pol_prompt_mode: "GUIDED",
            shf_meal_duration_mins: 60,
            shf_meal_start_offset_mins: 240,
            shf_short_break_duration_mins: 15,
            sec7Authorized: false,
            shf_sec7_exception_reason: "NONE",
          },
        })
      );
      expect(hrbpPolRes.status).toBe(403);
      expect(((await hrbpPolRes.json()) as { code: string }).code).toBe(
        "403_CAPABILITY_REQUIRED"
      );

      // Owner updates global policy cleanly
      const ownerPolRes = await postAttendancePolicies(
        makeRequest("/api/workspace/attendance/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "UPDATE_SHIFT_POLICY",
            shf_name: "Day Operations Shift",
            shf_start_local: "09:00",
            shf_end_local: "18:00",
            pol_prompt_mode: "GUIDED",
            shf_meal_duration_mins: 60,
            shf_meal_start_offset_mins: 240,
            shf_short_break_duration_mins: 15,
            sec7Authorized: false,
            shf_sec7_exception_reason: "NONE",
          },
        })
      );
      expect(ownerPolRes.status).toBe(200);

      // SSRF webhook rejection
      const ssrfRes = await postAttendancePolicies(
        makeRequest("/api/workspace/attendance/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "UPDATE_WEBHOOK_CONFIG",
            pol_webhook_provider: "MS_TEAMS",
            pol_webhook_url: "http://127.0.0.1/internal",
            pol_webhook_enabled: true,
            pol_webhook_events: {
              BREAK_STARTED: true,
              BACK_TO_WORK: true,
              OVERBREAK_ALERT: true,
            },
          },
        })
      );
      expect(ssrfRes.status).toBe(422);

      // Valid .example webhook + test ping enqueues 7-key SPI-stripped outbox_jobs
      const okWebhookRes = await postAttendancePolicies(
        makeRequest("/api/workspace/attendance/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            action: "UPDATE_WEBHOOK_CONFIG",
            pol_webhook_provider: "MS_TEAMS",
            pol_webhook_url: "https://chat-relay.sec-a.example/webhooks/floor",
            pol_webhook_enabled: true,
            pol_webhook_events: {
              BREAK_STARTED: true,
              BACK_TO_WORK: true,
              OVERBREAK_ALERT: true,
            },
          },
        })
      );
      expect(okWebhookRes.status).toBe(200);

      const pingRes = await postAttendancePolicies(
        makeRequest("/api/workspace/attendance/policies", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { action: "DISPATCH_TEST_WEBHOOK" },
        })
      );
      expect(pingRes.status).toBe(200);

      // Scoped HRBP can authorize Sec. 7 shortened meal inside /hq/operations/, blocked in /hq/finance/
      const okSec7Res = await postAttendanceSchedules(
        makeRequest("/api/workspace/attendance/schedules", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "AUTHORIZE_OU_SHORTENED_MEAL",
            empId: fixture.tenantA.directReportEmp.empId,
            mealDurationMins: 30,
            mealStartOffsetMins: 240,
            sec7ExceptionReason: "NON_MANUAL_WORK",
          },
        })
      );
      expect(okSec7Res.status).toBe(200);

      const outOuSec7Res = await postAttendanceSchedules(
        makeRequest("/api/workspace/attendance/schedules", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            action: "AUTHORIZE_OU_SHORTENED_MEAL",
            empId: fixture.tenantA.financeEmp.empId,
            mealDurationMins: 30,
            mealStartOffsetMins: 240,
            sec7ExceptionReason: "NON_MANUAL_WORK",
          },
        })
      );
      expect(outOuSec7Res.status).toBe(403);
      expect(((await outOuSec7Res.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // People Manager scheduling out-of-tree same-OU peer -> 403_OUT_OF_REPORTING_TREE
      const todayIso = new Date().toISOString().slice(0, 10);
      const outTreeSch = await postAttendanceSchedules(
        makeRequest("/api/workspace/attendance/schedules", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            action: "SAVE_SHIFT_SCHEDULE",
            empId: fixture.tenantA.sameOuPeerEmp.empId,
            shiftDate: todayIso,
            shf_name: "Day Shift",
            shf_start_local: "09:00",
            shf_end_local: "18:00",
            brk1_start_offset_mins: 120,
            brk1_duration_mins: 15,
            meal_start_offset_mins: 240,
            meal_duration_mins: 60,
            sec7_exception_reason: "NONE",
            brk2_start_offset_mins: 390,
            brk2_duration_mins: 15,
          },
        })
      );
      expect(outTreeSch.status).toBe(403);
      expect(((await outTreeSch.json()) as { code: string }).code).toBe(
        "403_OUT_OF_REPORTING_TREE"
      );

      // People Manager schedules directReportEmp on regular 60m unpaid meal shift -> 200
      const okMgrSch = await postAttendanceSchedules(
        makeRequest("/api/workspace/attendance/schedules", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            action: "SAVE_SHIFT_SCHEDULE",
            empId: fixture.tenantA.directReportEmp.empId,
            shiftDate: todayIso,
            shf_name: "Day Shift",
            shf_start_local: "09:00",
            shf_end_local: "18:00",
            brk1_start_offset_mins: 120,
            brk1_duration_mins: 15,
            meal_start_offset_mins: 240,
            meal_duration_mins: 60,
            sec7_exception_reason: "NONE",
            brk2_start_offset_mins: 390,
            brk2_duration_mins: 15,
          },
        })
      );
      expect(okMgrSch.status).toBe(200);
    });

    it("enforces server-UTC punches, idempotency, Pan American interrupted meal, OU-scoped presence, DTR & payroll CSV export", async () => {
      const todayIso = new Date().toISOString().slice(0, 10);

      // Server-UTC punch ignoring spoofed clientTimestamp + idempotency deduplication
      const idemKey = `clockin-${fixture.runTag}-001`;
      const clockIn1 = await postAttendancePunches(
        makeRequest("/api/workspace/attendance/punches", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            action: "CLOCK_IN",
            idempotencyKey: idemKey,
            clientTimestamp: "1999-01-01T00:00:00Z",
          },
        })
      );
      expect(clockIn1.status).toBe(200);
      const clockInBody1 = (await clockIn1.json()) as {
        attId: string;
        authoritativeUtcIso: string;
        ignoredClientClockFields: string[];
      };
      expect(
        new Date(clockInBody1.authoritativeUtcIso).getUTCFullYear()
      ).toBeGreaterThanOrEqual(2026);
      expect(clockInBody1.ignoredClientClockFields).toContain("clientTimestamp");

      // Duplicate idempotency key returns deduplicated response without duplicating row
      const clockIn2 = await postAttendancePunches(
        makeRequest("/api/workspace/attendance/punches", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            action: "CLOCK_IN",
            idempotencyKey: idemKey,
          },
        })
      );
      expect(clockIn2.status).toBe(200);
      const clockInBody2 = (await clockIn2.json()) as {
        deduplicated: boolean;
        attId: string;
      };
      expect(clockInBody2.deduplicated).toBe(true);
      expect(clockInBody2.attId).toBe(clockInBody1.attId);

      // Start Meal + Pan American Interrupted Meal (`brkIsDutyFree: false` -> `brk_is_paid = true`)
      const startMealRes = await postAttendancePunches(
        makeRequest("/api/workspace/attendance/punches", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { action: "START_MEAL_BREAK" },
        })
      );
      expect(startMealRes.status).toBe(200);

      // Verify GET /api/workspace/presence returns OU-scoped zero-PII operational payload
      const presenceRes = await getWorkspacePresence(
        makeRequest("/api/workspace/presence", {
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
        })
      );
      expect(presenceRes.status).toBe(200);
      expect(presenceRes.headers.get("cache-control")).toBe(
        "no-store, private"
      );
      const presenceJson = (await presenceRes.json()) as {
        realtimeMode: string;
        records: Array<Record<string, unknown>>;
      };
      expect(presenceJson.realtimeMode).toBe("DB_POLLING_30S");
      const directPresence = presenceJson.records.find(
        (r) => r.att_emp_id === fixture.tenantA.directReportEmp.empId
      );
      expect(directPresence).toBeDefined();
      expect(directPresence?.att_presence_status).toBe("ON_MEAL_BREAK");
      expect("emp_work_email" in (directPresence ?? {})).toBe(false);
      expect("emp_job_title" in (directPresence ?? {})).toBe(false);
      expect(
        presenceJson.records.some(
          (r) => r.att_emp_id === fixture.tenantA.financeEmp.empId
        )
      ).toBe(false);

      // Return from interrupted meal -> Pan American reclassification
      const returnRes = await postAttendancePunches(
        makeRequest("/api/workspace/attendance/punches", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { action: "BACK_TO_WORK", brkIsDutyFree: false },
        })
      );
      expect(returnRes.status).toBe(200);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [brkRow] = await tx
          .select()
          .from(breakLogs)
          .where(eq(breakLogs.brkAttId, clockInBody1.attId))
          .orderBy(desc(breakLogs.brkStartedAt))
          .limit(1);
        expect(brkRow?.brkIsDutyFree).toBe(false);
        expect(brkRow?.brkIsPaid).toBe(true);

        const obxRows = await tx
          .select()
          .from(outboxJobs)
          .where(eq(outboxJobs.obxJobType, "PRESENCE_WEBHOOK_DISPATCH"));
        expect(obxRows.length).toBeGreaterThanOrEqual(1);
        const dto = (obxRows[0]?.obxPayloadJson?.dto ?? {}) as Record<
          string,
          unknown
        >;
        expect(Object.keys(dto).sort()).toEqual([
          "displayName",
          "emittedAtUtc",
          "eventType",
          "expectedReturnTime",
          "ouName",
          "presenceStatus",
          "shiftDate",
        ]);
      });

      // Clock out cleanly
      const clockOutRes = await postAttendancePunches(
        makeRequest("/api/workspace/attendance/punches", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { action: "CLOCK_OUT" },
        })
      );
      expect(clockOutRes.status).toBe(200);

      // DTR exception submit + anti-self-approval + manager resolution
      const dtrSubmitRes = await postAttendanceExceptions(
        makeRequest("/api/workspace/attendance/exceptions", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            shiftDate: todayIso,
            excType: "INTERRUPTED_MEAL",
            requestedAdjustment:
              "Meal interrupted for escalation queue; requesting Pan American paid meal credit.",
          },
        })
      );
      expect(dtrSubmitRes.status).toBe(201);
      const { excId } = (await dtrSubmitRes.json()) as { excId: string };

      const selfApproveRes = await patchAttendanceExceptions(
        makeRequest("/api/workspace/attendance/exceptions", {
          method: "PATCH",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            excId,
            decision: "APPROVED",
            resolutionNote: "Attempting self-approval",
          },
        })
      );
      expect(selfApproveRes.status).toBe(403);

      const mgrApproveRes = await patchAttendanceExceptions(
        makeRequest("/api/workspace/attendance/exceptions", {
          method: "PATCH",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            excId,
            decision: "APPROVED",
            resolutionNote: "Verified queue handoff timestamp; approved.",
          },
        })
      );
      expect(mgrApproveRes.status).toBe(200);

      // Verify payroll CSV export + synchronous audit_logs entry
      const csvExportRes = await getPayrollCsv(
        makeRequest("/api/workspace/attendance/payroll-csv", {
          cookie: fixture.tenantA.orgOwner.cookieHeader,
        })
      );
      expect(csvExportRes.status).toBe(200);
      expect(csvExportRes.headers.get("content-type")).toContain("text/csv");
      const csvBody = await csvExportRes.text();
      expect(csvBody).toContain("employee_code");
      expect(csvBody).toContain("SECA-006");

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [csvAudit] = await tx
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.audAction, "PAYROLL_DTR_CSV_EXPORTED"))
          .limit(1);
        expect(csvAudit).toBeDefined();

        const [attRow] = await tx
          .select()
          .from(attendanceLogs)
          .where(eq(attendanceLogs.attId, clockInBody1.attId))
          .limit(1);
        expect(attRow?.attClockOutAt).not.toBeNull();
      });
    });
  });

  // ===========================================================================
  // PASS4A-04: Probation Module — Templates, Lock Probe (SAVEPOINT), Outcome & E-Ack
  // ===========================================================================
  describe("PASS4A-04: Probation Templates, Day-1 Lock Probe, Outcome & E-Ack", () => {
    it("enforces 180-day PH cap, live 409 trigger SAVEPOINT recovery, Mariwasa extension guard, regularization sync, and employee e-ack", async () => {
      // Scoped HRBP cannot write global probation templates
      const hrbpTplRes = await postProbationTemplates(
        makeRequest("/api/workspace/probation/templates", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            prb_code: "SCOPED_TRY",
            prb_name: "Scoped Attempt",
            prb_jurisdiction: "PH",
            prb_max_duration_days: 180,
            prb_description: "Should fail 403",
            prb_milestones: [
              { dayOffset: 150, kind: "FORMAL_EVALUATION", title: "Final Review" },
            ],
            prb_rubric_criteria: [
              {
                criterionCode: "Q1",
                domain: "Quality",
                targetMetric: "Meet SLA threshold",
                weightPercent: 100,
              },
            ],
          },
        })
      );
      expect(hrbpTplRes.status).toBe(403);
      expect(((await hrbpTplRes.json()) as { code: string }).code).toBe(
        "403_GLOBAL_TEMPLATE_READ_ONLY"
      );

      // PH > 180d rejected with 422_PH_180_DAY_CAP_EXCEEDED
      const overCapRes = await postProbationTemplates(
        makeRequest("/api/workspace/probation/templates", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            prb_code: "PH_INVALID_210",
            prb_name: "Invalid 210d PH Track",
            prb_jurisdiction: "PH",
            prb_max_duration_days: 210,
            prb_description: "Exceeds Labor Code Art. 296 cap",
            prb_milestones: [
              { dayOffset: 180, kind: "FORMAL_EVALUATION", title: "Review" },
            ],
            prb_rubric_criteria: [
              {
                criterionCode: "Q1",
                domain: "Quality",
                targetMetric: "Meet SLA threshold",
                weightPercent: 100,
              },
            ],
          },
        })
      );
      expect(overCapRes.status).toBe(422);
      expect(((await overCapRes.json()) as { code: string }).code).toBe(
        "422_PH_180_DAY_CAP_EXCEEDED"
      );

      // Valid PH 180d template persists
      const okTplRes = await postProbationTemplates(
        makeRequest("/api/workspace/probation/templates", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            prb_code: "PH_OPS_180",
            prb_name: "PH Operations 180d Track",
            prb_jurisdiction: "PH",
            prb_max_duration_days: 180,
            prb_description: "Standard PH operations rubric.",
            prb_milestones: [
              { dayOffset: 30, kind: "CHECK_IN", title: "Day-30 Check-In" },
              {
                dayOffset: 150,
                kind: "FORMAL_EVALUATION",
                title: "Day-150 Formal Gate",
              },
            ],
            prb_rubric_criteria: [
              {
                criterionCode: "OPS-1",
                domain: "Operational Quality",
                targetMetric: "Maintain >= 95% QA score.",
                weightPercent: 100,
              },
            ],
          },
        })
      );
      expect(okTplRes.status).toBe(201);
      const { prbId } = (await okTplRes.json()) as { prbId: string };

      // Provision a signed Day-1 probation plan + formal milestone for directReportEmp
      const day1DocId = randomUUID();
      const day1EsgId = randomUUID();
      const pplId = randomUUID();
      const criteriaPayload = {
        templateCode: "PH_OPS_180",
        statutoryBasis: "Labor Code Art. 296",
        passingScorePercent: 80,
        items: [
          {
            criterionCode: "OPS-1",
            domain: "Operational Quality",
            targetMetric: "Maintain >= 95% QA score.",
            weightPercent: 100,
          },
        ],
      };
      const criteriaSha = computeCanonicalCriteriaSha256(criteriaPayload);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx.insert(employeeDocuments).values({
          docId: day1DocId,
          docOrgId: fixture.tenantA.orgId,
          docEmpId: fixture.tenantA.directReportEmp.empId!,
          docOuId: fixture.tenantA.opsOuId,
          docTitle: "Day-1 Standards",
          docCategory: "DAY1_STANDARDS",
          docIsHealthSpi: false,
          docStatus: "VERIFIED",
          docAvScanStatus: "CLEAN",
          docRetentionClass: "CIVIL_CONTRACT_4Y",
          docSha256Hash: criteriaSha,
        });
        await tx.insert(esignEnvelopes).values({
          esgId: day1EsgId,
          esgOrgId: fixture.tenantA.orgId,
          esgDocId: day1DocId,
          esgEmpId: fixture.tenantA.directReportEmp.empId!,
          esgSignerUsrId: fixture.tenantA.directReportEmp.userId,
          esgSignerEmail: fixture.tenantA.directReportEmp.email,
          esgStatus: "SIGNED",
          esgRequiresNotarization: false,
          esgConsentChecked: true,
          esgTypedSignature: "Test Direct Report A",
          esgPdfSha256Hash: criteriaSha,
          esgSignedAt: new Date(),
        });
        await tx.insert(probationPlans).values({
          pplId,
          pplOrgId: fixture.tenantA.orgId,
          pplEmpId: fixture.tenantA.directReportEmp.empId!,
          pplOuId: fixture.tenantA.opsOuId,
          pplPrbId: prbId,
          pplActualStartDate: "2026-07-15",
          pplCeilingDays: 180,
          pplCeilingEndDate: "2027-01-11",
          pplLockedCriteriaJson: criteriaPayload,
          pplLockedCriteriaSha256: criteriaSha,
          pplSignedEsgId: day1EsgId,
          pplLockedAt: new Date(),
        });
        await tx.insert(employeeEvaluations).values({
          evlOrgId: fixture.tenantA.orgId,
          evlPplId: pplId,
          evlEmpId: fixture.tenantA.directReportEmp.empId!,
          evlDayOffset: 150,
          evlDueDate: "2026-12-12",
          evlMilestoneType: "FORMAL_EVALUATION",
          evlTitle: "Day-150 Formal Gate",
        });
      });

      // Live Day-1 lock probe: verifies trg_probation_criteria_lock 409 + SAVEPOINT recovery audit_logs write
      const lockProbeRes = await postProbationLockProbe(
        makeRequest("/api/workspace/probation/lock-probe", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { pplId },
        })
      );
      expect(lockProbeRes.status).toBe(409);
      expect(((await lockProbeRes.json()) as { code: string }).code).toBe(
        "409_DAY1_STANDARDS_IMMUTABLE"
      );

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [lockAudit] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audAction, "PROBATION_DAY1_CRITERIA_TAMPER_BLOCKED"),
              eq(auditLogs.audEntityId, pplId)
            )
          )
          .limit(1);
        expect(lockAudit).toBeDefined();
        expect(lockAudit?.audOutcome).toBe("BLOCKED");
      });

      // Manager submits recommendation
      const recRes = await postProbationRecommendations(
        makeRequest("/api/workspace/probation/recommendations", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            pplId,
            recommendation: "RECOMMEND_REGULARIZATION",
            supervisorNotes:
              "Consistently exceeded 97% QA targets across Months 1–5.",
          },
        })
      );
      expect(recRes.status).toBe(200);

      // Manager attempting final outcome -> 403_FINAL_OUTCOME_HR_ONLY
      const mgrFinalRes = await postProbationOutcomes(
        makeRequest("/api/workspace/probation/outcomes", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            pplId,
            finalOutcome: "REGULARIZE",
            confirmationChecked: true,
          },
        })
      );
      expect(mgrFinalRes.status).toBe(403);
      expect(((await mgrFinalRes.json()) as { code: string }).code).toBe(
        "403_FINAL_OUTCOME_HR_ONLY"
      );

      // Mariwasa guard: EXTEND_PROBATION without bilateral doc -> 422_EXTENSION_REQUIRES_BILATERAL_DOC
      const mariwasaBlock = await postProbationOutcomes(
        makeRequest("/api/workspace/probation/outcomes", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            pplId,
            finalOutcome: "EXTEND_PROBATION",
            extendedEndDate: "2027-02-10",
            extensionDocId: null,
            confirmationChecked: true,
          },
        })
      );
      expect(mariwasaBlock.status).toBe(422);
      expect(((await mariwasaBlock.json()) as { code: string }).code).toBe(
        "422_EXTENSION_REQUIRES_BILATERAL_DOC"
      );

      // Global HR finalizes REGULARIZE -> updates employee record to REGULAR
      const regRes = await postProbationOutcomes(
        makeRequest("/api/workspace/probation/outcomes", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            pplId,
            finalOutcome: "REGULARIZE",
            outcomeNotes: "Approved regularization prior to Day-180 ceiling.",
            confirmationChecked: true,
          },
        })
      );
      expect(regRes.status).toBe(200);

      // Employee E-Acknowledgment (consent unchecked -> 422; consent checked -> 200)
      const ackBlocked = await postProbationAcknowledge(
        makeRequest("/api/workspace/probation/acknowledge", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            pplId,
            consentChecked: false,
            typedSignature: "Test Direct Report A",
          },
        })
      );
      expect(ackBlocked.status).toBe(422);

      const ackOk = await postProbationAcknowledge(
        makeRequest("/api/workspace/probation/acknowledge", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            pplId,
            consentChecked: true,
            typedSignature: "Test Direct Report A",
          },
        })
      );
      expect(ackOk.status).toBe(200);
      const ackOkBody = (await ackOk.json()) as {
        receiptSha256: string;
        acknowledgedAtUtc: string;
      };
      expect(ackOkBody.receiptSha256).toMatch(/^[0-9a-f]{64}$/);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [empRow] = await tx
          .select()
          .from(employees)
          .where(eq(employees.empId, fixture.tenantA.directReportEmp.empId!))
          .limit(1);
        expect(empRow?.empEmploymentType).toBe("REGULAR");

        const [evalRow] = await tx
          .select()
          .from(employeeEvaluations)
          .where(eq(employeeEvaluations.evlPplId, pplId))
          .limit(1);
        expect(evalRow?.evlAcknowledgedAt).not.toBeNull();

        const [ackAudit] = await tx
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.audAction, "PROBATION_EVALUATION_ACKNOWLEDGED"))
          .limit(1);
        expect(ackAudit).toBeDefined();
      });
    });
  });

  // ===========================================================================
  // PASS4A-05: Compliance Module — Live 405 Tamper Probe (SAVEPOINT), Incidents, ASIR & AI Governance
  // ===========================================================================
  describe("PASS4A-05: Compliance Audit Tamper Probe, Incidents, ASIR & AI Governance", () => {
    it("verifies live 405 audit tamper SAVEPOINT recovery, DPO incident lifecycle, DBNMS/Zero-Incident ASIR, and Owner-only AI governance", async () => {
      // Live 405 audit tamper probe -> SAVEPOINT recovery writes permanent BLOCKED audit_logs row
      const tamperRes = await postComplianceAuditTamper(
        makeRequest("/api/workspace/compliance/audit-logs", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { operation: "DELETE" },
        })
      );
      expect(tamperRes.status).toBe(405);
      const tamperBody = (await tamperRes.json()) as {
        code: string;
        httpStatus: number;
      };
      expect(tamperBody.code).toBe("405_AUDIT_LOG_IMMUTABLE");

      const listAuditRes = await getComplianceAuditLogs(
        makeRequest("/api/workspace/compliance/audit-logs", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(listAuditRes.status).toBe(200);
      const auditListBody = (await listAuditRes.json()) as {
        auditLogs: Array<{ aud_action: string; aud_outcome: string }>;
      };
      expect(
        auditListBody.auditLogs.some(
          (l) =>
            l.aud_action === "AUDIT_LOG_DELETE_TAMPER_BLOCKED" &&
            l.aud_outcome === "BLOCKED"
        )
      ).toBe(true);

      // Non-DPO manager cannot log security incidents
      const mgrIncRes = await postComplianceIncidents(
        makeRequest("/api/workspace/compliance/incidents", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            inc_title: "Unauthorized incident attempt",
            inc_description: "Non-DPO user attempting to log incident.",
            inc_impact_confidentiality: true,
            inc_impact_integrity: false,
            inc_impact_availability: false,
            inc_involves_spi: true,
            inc_affected_subjects_count: 1,
            inc_discovered_at: new Date().toISOString(),
          },
        })
      );
      expect(mgrIncRes.status).toBe(403);
      expect(((await mgrIncRes.json()) as { code: string }).code).toBe(
        "403_DPO_OR_OWNER_REQUIRED"
      );

      // DPO creates notifiable SPI security incident -> enqueues DPO outbox alert
      const createIncRes = await postComplianceIncidents(
        makeRequest("/api/workspace/compliance/incidents", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            inc_title: "Test SPI Vault Export Misrouting",
            inc_description:
              "Verified test incident for RA 10173 72-hour NPC notification workflow.",
            inc_impact_confidentiality: true,
            inc_impact_integrity: false,
            inc_impact_availability: false,
            inc_involves_spi: true,
            inc_affected_subjects_count: 3,
            inc_discovered_at: "2026-12-15T08:00:00.000Z",
          },
        })
      );
      expect(createIncRes.status).toBe(201);
      const { incident } = (await createIncRes.json()) as {
        incident: { inc_id: string; inc_is_notifiable_breach: boolean };
      };
      expect(incident.inc_is_notifiable_breach).toBe(true);

      // Advance incident to NPC_NOTIFIED
      const updateIncRes = await patchComplianceIncidents(
        makeRequest("/api/workspace/compliance/incidents", {
          method: "PATCH",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            incId: incident.inc_id,
            inc_status: "NPC_NOTIFIED",
            inc_dbnms_ticket_ref: "DBNMS-2026-TEST-001",
            inc_remediation_summary:
              "Initial 72-hour NPC notification filed via DBNMS.",
          },
        })
      );
      expect(updateIncRes.status).toBe(200);

      // DBNMS / ASIR populated (2026) and Zero-Incident Declaration (2025)
      const asir2026Res = await getComplianceAsir(
        makeRequest("/api/workspace/compliance/asir?year=2026", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(asir2026Res.status).toBe(200);
      const asir2026 = (await asir2026Res.json()) as {
        packet: { totalIncidents: number; isZeroIncidentDeclaration: boolean };
      };
      expect(asir2026.packet.totalIncidents).toBeGreaterThanOrEqual(1);
      expect(asir2026.packet.isZeroIncidentDeclaration).toBe(false);

      const asir2025Res = await getComplianceAsir(
        makeRequest("/api/workspace/compliance/asir?year=2025", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(asir2025Res.status).toBe(200);
      const asir2025 = (await asir2025Res.json()) as {
        packet: { totalIncidents: number; isZeroIncidentDeclaration: boolean };
      };
      expect(asir2025.packet.totalIncidents).toBe(0);
      expect(asir2025.packet.isZeroIncidentDeclaration).toBe(true);

      // Owner-only AI governance flag (`org_ai_features_enabled`, default false)
      // Reconciled to enforce the NPC Circ. 2026-01 PIA ledger invariant (no bypass).
      const adminAiRes = await postAiGovernance(
        makeRequest("/api/workspace/compliance/ai-governance", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { nextEnabled: true, piaAttested: true },
        })
      );
      expect(adminAiRes.status).toBe(403);
      expect(((await adminAiRes.json()) as { code: string }).code).toBe(
        "403_OWNER_ONLY_CONTROL"
      );

      const unattestedAiRes = await postAiGovernance(
        makeRequest("/api/workspace/compliance/ai-governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { nextEnabled: true, piaAttested: false },
        })
      );
      expect(unattestedAiRes.status).toBe(422);
      expect(((await unattestedAiRes.json()) as { code: string }).code).toBe(
        "422_PIA_ATTESTATION_REQUIRED"
      );

      // Attempting to bypass ai_pia_attestations without an ACTIVE PIA must fail 422
      const bypassAiRes = await postAiGovernance(
        makeRequest("/api/workspace/compliance/ai-governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { nextEnabled: true, piaAttested: true },
        })
      );
      expect(bypassAiRes.status).toBe(422);
      expect(((await bypassAiRes.json()) as { code: string }).code).toBe(
        "422_PIA_ATTESTATION_REQUIRED"
      );

      // Activate properly via NPC Circular No. 2026-01 PIA ledger
      const activatePiaRes = await postAiPia(
        makeRequest("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-PASS4A-001",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(activatePiaRes.status).toBe(201);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [orgRow] = await tx
          .select({ aiEnabled: organizations.orgAiFeaturesEnabled })
          .from(organizations)
          .where(eq(organizations.orgId, fixture.tenantA.orgId))
          .limit(1);
        expect(orgRow?.aiEnabled).toBe(true);
      });

      // Disabling revokes the active PIA and is idempotent on repeat disable
      const disableAiRes = await postAiGovernance(
        makeRequest("/api/workspace/compliance/ai-governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { nextEnabled: false, piaAttested: false },
        })
      );
      expect(disableAiRes.status).toBe(200);

      const repeatDisableRes = await postAiGovernance(
        makeRequest("/api/workspace/compliance/ai-governance", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { nextEnabled: false, piaAttested: false },
        })
      );
      expect(repeatDisableRes.status).toBe(200);
    });
  });
});
