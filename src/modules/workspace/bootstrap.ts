import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizationEntitlements,
  organizations,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import { employeeDocuments, esignEnvelopes } from "@/db/schema/04-vault-esign";
import {
  attendanceLogs,
  breakLogs,
  shiftPolicies,
  shiftSchedules,
} from "@/db/schema/05-attendance";
import {
  auditLogs,
  employeeEvaluations,
  outboxJobs,
  probationPlans,
  probationTemplates,
  securityIncidents,
} from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertOuScope,
  AuthzError,
  toSessionContextDto,
  type SessionContextDto,
  type VerifiedSessionContext,
} from "@/lib/authz";
import type { Sec7ExceptionCode } from "@/lib/attendance/break-validator";
import type {
  DnsVerificationStatus,
  OrgScalePresetCode,
  SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import type { WorkspaceHrAuditEvent } from "@/lib/fixtures/workspace-hr-ops";
import {
  SYNTHETIC_WEBHOOK_HOST,
  type DtrExceptionStatus,
  type DtrExceptionType,
  type PayrollPayPeriod,
  type RealtimeConnectionMode,
  type WebhookProvider,
  type WorkspaceAttendancePresence,
  type WorkspaceDtrException,
  type WorkspaceDtrSummaryRow,
  type WorkspaceOutboxJob,
  type WorkspaceWebhookConfig,
} from "@/lib/fixtures/workspace-operations";
import type {
  WorkspaceCapabilityKey,
  WorkspaceDomainRecord,
  WorkspaceEmailPolicy,
  WorkspaceEmployee,
  WorkspaceEntitlements,
  WorkspaceMemberGroupScope,
  WorkspaceMembership,
  WorkspaceOrganizationProfile,
  WorkspacePermissionGroup,
  WorkspaceShiftPolicy,
} from "@/lib/fixtures/workspace-org";
import {
  SYNTHETIC_DPO_ALERT_HOST,
  type WorkspaceComplianceOutboxAlert,
  type WorkspaceProbationTemplate,
  type WorkspaceSecurityIncident,
} from "@/lib/fixtures/workspace-probation-compliance";
import type { WorkspaceSelfDocument } from "@/lib/fixtures/workspace-self-service";
import type {
  LockedDay1CriteriaSnapshot,
  ProbationMilestoneStatus,
  ProbationTrackCode,
  WorkspaceProbationMilestone,
  WorkspaceProbationPlan,
  WorkspaceTeamShiftSchedule,
} from "@/lib/fixtures/workspace-team";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import { DTR_EXCEPTION_TYPE_LABELS } from "@/lib/workspace/self-service";
import {
  formatUtcDateToLocalDateIso,
  formatUtcDateToLocalHhMm,
  parseShiftPolicyDisplayName,
} from "@/modules/attendance/service";
import { mapSecurityIncidentToDto } from "@/modules/compliance/service";

export interface WorkspaceBootstrapDto {
  readonly mode: "LIVE_TENANT" | "ONBOARDING_OWNER";
  readonly session: SessionContextDto;
  readonly actorMemId: string;
  readonly activeOrg: WorkspaceOrganizationProfile | null;
  readonly emailPolicy: WorkspaceEmailPolicy | null;
  readonly domainRecord: WorkspaceDomainRecord | null;
  readonly shiftPolicy: WorkspaceShiftPolicy | null;
  readonly entitlements: WorkspaceEntitlements | null;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly permissionGroups: readonly WorkspacePermissionGroup[];
  readonly memberships: readonly WorkspaceMembership[];
  readonly memberGroupScopes: readonly WorkspaceMemberGroupScope[];
  readonly employees: readonly WorkspaceEmployee[];
  readonly presenceRecords: readonly WorkspaceAttendancePresence[];
  readonly realtimeMode: RealtimeConnectionMode;
  readonly webhookConfig: WorkspaceWebhookConfig | null;
  readonly outboxJobs: readonly WorkspaceOutboxJob[];
  readonly dtrExceptions: readonly WorkspaceDtrException[];
  readonly payPeriods: readonly PayrollPayPeriod[];
  readonly dtrSummaryRows: readonly WorkspaceDtrSummaryRow[];
  readonly teamShiftSchedules: readonly WorkspaceTeamShiftSchedule[];
  readonly probationTemplates: readonly WorkspaceProbationTemplate[];
  readonly probationPlans: readonly WorkspaceProbationPlan[];
  readonly probationMilestones: readonly WorkspaceProbationMilestone[];
  readonly selfServiceDocuments: readonly WorkspaceSelfDocument[];
  readonly securityIncidents: readonly WorkspaceSecurityIncident[];
  readonly complianceOutboxAlerts: readonly WorkspaceComplianceOutboxAlert[];
  readonly auditLogs: readonly WorkspaceHrAuditEvent[];
}

function asSetupTimezone(tz: string): SetupTimezoneId {
  const valid: readonly SetupTimezoneId[] = [
    "Asia/Manila",
    "Asia/Singapore",
    "America/New_York",
    "UTC",
  ];
  return (valid as readonly string[]).includes(tz)
    ? (tz as SetupTimezoneId)
    : "Asia/Manila";
}

function asSec7Code(raw: string | null | undefined): Sec7ExceptionCode {
  const valid: readonly Sec7ExceptionCode[] = [
    "NONE",
    "NON_MANUAL_WORK",
    "CONTINUOUS_16H_OPS",
    "URGENT_EMERGENCY_WORK",
    "PERISHABLE_GOODS",
  ];
  return raw && (valid as readonly string[]).includes(raw)
    ? (raw as Sec7ExceptionCode)
    : "NONE";
}

function buildDynamicPayPeriods(nowDate: Date): PayrollPayPeriod[] {
  const year = nowDate.getUTCFullYear();
  const month = nowDate.getUTCMonth(); // 0-indexed
  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const makePeriod = (y: number, m: number, firstHalf: boolean): PayrollPayPeriod => {
    const mm = String(m + 1).padStart(2, "0");
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const start = firstHalf ? `${y}-${mm}-01` : `${y}-${mm}-16`;
    const end = firstHalf
      ? `${y}-${mm}-15`
      : `${y}-${mm}-${String(lastDay).padStart(2, "0")}`;
    const label = firstHalf
      ? `${monthNames[m]} 1–15, ${y}`
      : `${monthNames[m]} 16–${lastDay}, ${y}`;
    return {
      pol_period_id: `${start}-to-${end}`,
      pol_period_label: label,
      pol_period_start: start,
      pol_period_end: end,
    };
  };

  const prevMonthDate = new Date(Date.UTC(year, month - 1, 1));
  const prevY = prevMonthDate.getUTCFullYear();
  const prevM = prevMonthDate.getUTCMonth();

  return [
    makePeriod(year, month, true),
    makePeriod(year, month, false),
    makePeriod(prevY, prevM, false),
    makePeriod(prevY, prevM, true),
  ];
}

function inferScalePreset(unitCount: number, maxDepth: number): OrgScalePresetCode {
  if (unitCount <= 1) return "FLAT_SME";
  if (maxDepth >= 2) return "MULTI_SITE_BPO";
  return "DEPARTMENTAL_SME";
}

function mapTrackCode(prbCode: string | null | undefined): ProbationTrackCode {
  if (
    prbCode === "PH_1_5_6" ||
    prbCode === "PH_3_5" ||
    prbCode === "GLOBAL_30_60_90"
  ) {
    return prbCode;
  }
  return "CUSTOM";
}

function parseDtrExceptionType(raw: string | null): DtrExceptionType {
  if (
    raw === "MISSED_CLOCK_OUT" ||
    raw === "OVERBREAK_VARIANCE" ||
    raw === "LATE_MEAL_START" ||
    raw === "INTERRUPTED_MEAL"
  ) {
    return raw;
  }
  return "MISSED_CLOCK_OUT";
}

function parseDtrExceptionStatus(raw: string | null): DtrExceptionStatus {
  if (raw === "APPROVED" || raw === "REJECTED") return raw;
  return "PENDING";
}

/**
 * Loads the authenticated workspace bootstrap state strictly inside PostgreSQL
 * `withTenantContext()` under `loombrace_app` native RLS, applying role-based
 * OU and reporting-tree scoping so zero unauthorized tenant records are emitted.
 */
export async function loadWorkspaceBootstrapState(
  ctx: VerifiedSessionContext
): Promise<WorkspaceBootstrapDto> {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin accounts are isolated to /superadmin."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions are isolated to /preboarding."
    );
  }

  const sessionDto = toSessionContextDto(ctx);
  const now = new Date();

  if (ctx.kind === "ONBOARDING_OWNER" || !ctx.activeOrg || !ctx.membership) {
    return {
      mode: "ONBOARDING_OWNER",
      session: sessionDto,
      actorMemId: "",
      activeOrg: null,
      emailPolicy: null,
      domainRecord: null,
      shiftPolicy: null,
      entitlements: null,
      orgUnits: [],
      permissionGroups: [],
      memberships: [],
      memberGroupScopes: [],
      employees: [],
      presenceRecords: [],
      realtimeMode: "DB_POLLING_30S",
      webhookConfig: null,
      outboxJobs: [],
      dtrExceptions: [],
      payPeriods: buildDynamicPayPeriods(now),
      dtrSummaryRows: [],
      teamShiftSchedules: [],
      probationTemplates: [],
      probationPlans: [],
      probationMilestones: [],
      selfServiceDocuments: [],
      securityIncidents: [],
      complianceOutboxAlerts: [],
      auditLogs: [],
    };
  }

  const orgId = ctx.activeOrg.orgId;
  const canViewCompliance =
    ctx.capabilities.has("compliance.audit.view") && ctx.session.isAal2;
  const canViewIncidents =
    (ctx.capabilities.has("compliance.incidents.manage") ||
      ctx.capabilities.has("compliance.audit.view")) &&
    ctx.session.isAal2;
  const canViewOperations =
    ctx.capabilities.has("operations.floor.view") ||
    ctx.capabilities.has("operations.policy.manage");

  return withTenantContext(orgId, async (tx) => {
    const [
      [orgRow],
      domainRows,
      [entRow],
      unitRows,
      groupRows,
      membershipRows,
      scopeRows,
      empRows,
      policyRows,
      scheduleRows,
      attRows,
      brkRows,
      prbTplRows,
      prbPlanRows,
      evalRows,
      docRows,
      esgRows,
      incidentRows,
      outboxRows,
      auditRows,
    ] = await Promise.all([
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(organizationDomains)
        .where(eq(organizationDomains.dmnOrgId, orgId))
        .orderBy(desc(organizationDomains.dmnIsVerified), asc(organizationDomains.dmnCreatedAt)),
      tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, orgId))
        .limit(1),
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt)))
        .orderBy(asc(orgUnits.ouDepth), asc(orgUnits.ouMaterializedPath)),
      tx
        .select()
        .from(permissionGroups)
        .where(eq(permissionGroups.grpOrgId, orgId))
        .orderBy(desc(permissionGroups.grpPrivilegeRank), asc(permissionGroups.grpName)),
      tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memOrgId, orgId)),
      tx
        .select()
        .from(membershipGroupScopes)
        .where(eq(membershipGroupScopes.mgsOrgId, orgId)),
      tx
        .select()
        .from(employees)
        .where(eq(employees.empOrgId, orgId))
        .orderBy(asc(employees.empCode)),
      tx
        .select()
        .from(shiftPolicies)
        .where(eq(shiftPolicies.polOrgId, orgId))
        .orderBy(desc(shiftPolicies.polIsDefault), asc(shiftPolicies.polCreatedAt)),
      tx
        .select()
        .from(shiftSchedules)
        .where(eq(shiftSchedules.shfOrgId, orgId))
        .orderBy(desc(shiftSchedules.shfShiftDate)),
      tx
        .select()
        .from(attendanceLogs)
        .where(eq(attendanceLogs.attOrgId, orgId))
        .orderBy(desc(attendanceLogs.attUpdatedAt))
        .limit(400),
      tx
        .select()
        .from(breakLogs)
        .where(eq(breakLogs.brkOrgId, orgId))
        .orderBy(desc(breakLogs.brkStartedAt))
        .limit(500),
      tx
        .select()
        .from(probationTemplates)
        .where(eq(probationTemplates.prbOrgId, orgId))
        .orderBy(desc(probationTemplates.prbIsSystem), asc(probationTemplates.prbName)),
      tx
        .select()
        .from(probationPlans)
        .where(eq(probationPlans.pplOrgId, orgId))
        .orderBy(asc(probationPlans.pplCeilingEndDate)),
      tx
        .select()
        .from(employeeEvaluations)
        .where(eq(employeeEvaluations.evlOrgId, orgId))
        .orderBy(asc(employeeEvaluations.evlDayOffset)),
      tx
        .select()
        .from(employeeDocuments)
        .where(eq(employeeDocuments.docOrgId, orgId)),
      tx
        .select()
        .from(esignEnvelopes)
        .where(eq(esignEnvelopes.esgOrgId, orgId)),
      canViewIncidents
        ? tx
            .select()
            .from(securityIncidents)
            .where(eq(securityIncidents.incOrgId, orgId))
            .orderBy(desc(securityIncidents.incDiscoveredAt))
        : Promise.resolve([]),
      canViewOperations || canViewCompliance
        ? tx
            .select()
            .from(outboxJobs)
            .where(eq(outboxJobs.obxOrgId, orgId))
            .orderBy(desc(outboxJobs.obxCreatedAt))
            .limit(80)
        : Promise.resolve([]),
      canViewCompliance
        ? tx
            .select()
            .from(auditLogs)
            .where(eq(auditLogs.audOrgId, orgId))
            .orderBy(desc(auditLogs.audCreatedAt))
            .limit(150)
        : Promise.resolve([]),
    ]);

    if (!orgRow) {
      throw new AuthzError(
        401,
        "401_MEMBERSHIP_INACTIVE",
        "Active organization could not be loaded."
      );
    }

    // Load twoFactorEnabled flags for tenant members (global auth table, minimal projection)
    const memberUsrIds = membershipRows.map((m) => m.memUsrId);
    const userMfaRows =
      memberUsrIds.length > 0
        ? await tx
            .select({
              id: users.id,
              twoFactorEnabled: users.twoFactorEnabled,
            })
            .from(users)
            .where(inArray(users.id, memberUsrIds))
        : [];
    const mfaByUsrId = new Map(
      userMfaRows.map((u) => [u.id, u.twoFactorEnabled])
    );

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const groupById = new Map(groupRows.map((g) => [g.grpId, g]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const empByMemId = new Map<string, typeof employees.$inferSelect>();
    for (const emp of empRows) {
      if (emp.empMemId) {
        empByMemId.set(emp.empMemId, emp);
      }
    }

    const isUnitVisible = (ouId: string): boolean => {
      if (ctx.isGlobalScope) return true;
      const unit = unitById.get(ouId);
      if (!unit) return false;
      if (ctx.isOuScopedHr) {
        try {
          assertOuScope(ctx, unit.ouMaterializedPath);
          return true;
        } catch {
          return false;
        }
      }
      return true;
    };

    const reportingSet = new Set(ctx.memberContext?.reportingTreeEmpIds ?? []);
    if (ctx.employee?.empId) {
      reportingSet.add(ctx.employee.empId);
    }

    const canSeeEmployeeRecord = (
      emp: typeof employees.$inferSelect
    ): { readonly visible: boolean; readonly redactEmail: boolean } => {
      if (emp.empLifecycleStatus === "PRE_BOARDING") {
        return { visible: false, redactEmail: true };
      }
      if (ctx.isGlobalScope) {
        return { visible: true, redactEmail: false };
      }
      if (ctx.isOuScopedHr) {
        return {
          visible: isUnitVisible(emp.empOuId) || emp.empId === ctx.employee?.empId,
          redactEmail: false,
        };
      }
      if (ctx.capabilities.has("team.floor.view")) {
        if (reportingSet.has(emp.empId)) {
          return { visible: true, redactEmail: false };
        }
        if (emp.empOuId === ctx.employee?.empOuId && emp.empIsAttendanceTracked) {
          return { visible: true, redactEmail: true };
        }
        return { visible: false, redactEmail: true };
      }
      if (emp.empId === ctx.employee?.empId) {
        return { visible: true, redactEmail: false };
      }
      if (
        ctx.capabilities.has("self.presence.view_ou") &&
        emp.empOuId === ctx.employee?.empOuId &&
        emp.empLifecycleStatus === "ACTIVE" &&
        emp.empIsAttendanceTracked
      ) {
        return { visible: true, redactEmail: true };
      }
      return { visible: false, redactEmail: true };
    };

    const visibleEmployees: WorkspaceEmployee[] = [];
    const visibleEmpIds = new Set<string>();
    for (const emp of empRows) {
      const access = canSeeEmployeeRecord(emp);
      if (!access.visible) continue;
      visibleEmpIds.add(emp.empId);
      visibleEmployees.push({
        emp_id: emp.empId,
        emp_org_id: emp.empOrgId,
        emp_code: emp.empCode,
        emp_legal_full_name: emp.empLegalFullName,
        emp_job_title: emp.empJobTitle,
        emp_email: access.redactEmail
          ? ""
          : emp.empWorkEmail ?? emp.empPersonalEmail ?? "",
        emp_recovery_exit_email: access.redactEmail
          ? null
          : emp.empRecoveryExitEmail,
        emp_ou_id: emp.empOuId,
        emp_reports_to_emp_id: emp.empReportsToEmpId,
        emp_employment_type:
          emp.empEmploymentType === "PROBATIONARY" ? "PROBATIONARY" : "REGULAR",
        emp_lifecycle_status:
          emp.empLifecycleStatus === "TERMINATED" ? "SEPARATED" : "ACTIVE",
        emp_separated_at: emp.empSeparatedAt
          ? emp.empSeparatedAt.toISOString().slice(0, 10)
          : null,
        is_attendance_tracked: emp.empIsAttendanceTracked,
      });
    }

    const mappedUnits: SetupOrgUnit[] = unitRows.map((u) => ({
      ou_id: u.ouId,
      ou_org_id: u.ouOrgId,
      ou_parent_id: u.ouParentOuId,
      ou_name: u.ouName,
      ou_slug: u.ouSlug,
      ou_materialized_path: u.ouMaterializedPath,
      ou_depth: u.ouDepth,
      ou_is_root: u.ouIsRoot,
    }));

    const mappedGroups: WorkspacePermissionGroup[] = groupRows.map((g) => ({
      grp_id: g.grpId,
      grp_org_id: g.grpOrgId,
      grp_code: g.grpCode,
      grp_name: g.grpName,
      grp_description: g.grpDescription,
      grp_rank: g.grpPrivilegeRank,
      grp_is_system: g.grpIsSystem,
      grp_capabilities: g.grpCapabilitiesJson as WorkspaceCapabilityKey[],
    }));

    const mappedMemberships: WorkspaceMembership[] = membershipRows
      .filter((m) => m.memBaseAccessLevel !== "PRE_BOARDING")
      .filter((m) => {
        if (ctx.isGlobalScope) return true;
        if (m.memId === ctx.membership!.memId) return true;
        const emp = empByMemId.get(m.memId);
        return emp ? visibleEmpIds.has(emp.empId) : false;
      })
      .map((m) => {
        const linkedEmp = empByMemId.get(m.memId);
        const primaryGrp = m.memPrimaryGrpId
          ? groupById.get(m.memPrimaryGrpId)
          : undefined;
        return {
          mem_id: m.memId,
          mem_org_id: m.memOrgId,
          mem_emp_id: linkedEmp?.empId ?? "",
          mem_primary_grp_code: primaryGrp?.grpCode ?? m.memBaseAccessLevel,
          mem_status: m.memStatus === "ACTIVE" ? "ACTIVE" : "TERMINATED",
          mem_aal2_verified:
            m.memId === ctx.membership!.memId
              ? ctx.session.isAal2
              : Boolean(mfaByUsrId.get(m.memUsrId)),
          mem_is_dpo: m.memIsDpo,
        };
      });

    const visibleMemIds = new Set(mappedMemberships.map((m) => m.mem_id));
    const rootOuId =
      unitRows.find((u) => u.ouIsRoot)?.ouId ?? unitRows[0]?.ouId ?? "";

    const mappedScopes: WorkspaceMemberGroupScope[] = scopeRows
      .filter((s) => visibleMemIds.has(s.mgsMemId))
      .map((s) => ({
        mgs_id: s.mgsId,
        mgs_org_id: s.mgsOrgId,
        mgs_mem_id: s.mgsMemId,
        mgs_grp_id: s.mgsGrpId,
        mgs_scope_type: s.mgsScopeType === "ALL" ? "ALL" : "ASSIGNED",
        mgs_ou_id: s.mgsOuId ?? rootOuId,
        mgs_include_children: s.mgsIncludeChildren,
        mgs_granted_by_mem_id: s.mgsGrantedByMemId ?? ctx.membership!.memId,
      }));

    const maxDepth = unitRows.reduce((max, u) => Math.max(max, u.ouDepth), 0);
    const activeOrgProfile: WorkspaceOrganizationProfile = {
      org_id: orgRow.orgId,
      org_name: orgRow.orgName,
      org_default_timezone: asSetupTimezone(orgRow.orgDefaultTimezone),
      org_compliance_profile:
        orgRow.orgJurisdiction === "GLOBAL"
          ? "GLOBAL_REMOTE"
          : "PH_DOLE_RA10173",
      org_scale_preset: inferScalePreset(unitRows.length, maxDepth),
      org_setup_applied: Boolean(orgRow.orgSetupCompletedAt),
      org_ai_features_enabled: orgRow.orgAiFeaturesEnabled,
    };

    const emailPolicy: WorkspaceEmailPolicy = {
      pol_email_mode: orgRow.orgEmailPolicy,
      pol_idle_timeout_minutes: ctx.session.idleTimeoutMins,
      pol_max_session_hours: 24,
      pol_offboarding_kill_switch_enabled: true,
    };

    const primaryDomain = domainRows[0];
    const dmnHostname = primaryDomain?.dmnHostname ?? "";
    const dmnStatus: DnsVerificationStatus = primaryDomain?.dmnIsVerified
      ? "VERIFIED"
      : "PENDING_VERIFICATION";

    const domainRecord: WorkspaceDomainRecord = {
      dmn_hostname: dmnHostname,
      dmn_txt_host: dmnHostname ? `_verification.${dmnHostname}` : "",
      dmn_verification_record_value: primaryDomain?.dmnVerificationToken ?? "",
      dmn_status: dmnStatus,
      dmn_verification_expiry_hours: 72,
    };

    const defaultPolicy = policyRows[0];
    const parsedPol = parseShiftPolicyDisplayName(
      defaultPolicy?.polName ?? "Day Operations Shift (09:00–18:00)"
    );
    const shiftPolicy: WorkspaceShiftPolicy = {
      shf_name: parsedPol.shf_name,
      shf_start_local: parsedPol.shf_start_local,
      shf_end_local: parsedPol.shf_end_local,
      shf_meal_duration_mins: defaultPolicy?.polMealMinMins ?? 60,
      shf_meal_start_offset_mins: defaultPolicy?.polMealMaxOffsetMins ?? 240,
      shf_short_break_duration_mins: defaultPolicy?.polShortBreakMins ?? 15,
      shf_meal_is_paid: (defaultPolicy?.polMealMinMins ?? 60) < 60,
      shf_sec7_exception_reason:
        (defaultPolicy?.polMealMinMins ?? 60) < 60
          ? "CONTINUOUS_16H_OPS"
          : "NONE",
      pol_prompt_mode: defaultPolicy?.polPromptMode ?? "GUIDED",
    };

    const mappedEntStatus =
      entRow?.entStatus === "PAST_DUE_GRACE"
        ? "PAST_DUE"
        : entRow?.entStatus === "SUBSCRIBED_ACTIVE" ||
            entRow?.entStatus === "GUIDED_PILOT"
          ? "ACTIVE"
          : "TRIAL_ACTIVE";

    const mappedEntitlements: WorkspaceEntitlements = {
      ent_id: entRow?.entId ?? `ent-${orgId}`,
      ent_org_id: orgId,
      ent_status: mappedEntStatus,
      ent_seat_cap: entRow?.entMaxActiveEmployees ?? 15,
      ent_max_org_units: entRow?.entMaxOrgUnits ?? 10,
      ent_max_file_bytes: entRow?.entMaxFileBytes ?? 5_242_880,
      ent_can_use_webhooks: entRow?.entCanUseWebhooks ?? false,
      ent_capabilities: {
        custom_permission_groups: entRow?.entCanUseCustomGroups ?? false,
        delegated_hrbp_scopes: true,
        corporate_domain_lock: entRow?.entCanUseCorporateDomainLock ?? false,
        bulk_csv_import: entRow?.entCanUseBulkCsv ?? true,
        offboarding_kill_switch: true,
      },
    };

    // Attendance presence, schedules, DTR exceptions & summary rows
    const activeBreaksByAttId = new Map<string, typeof breakLogs.$inferSelect>();
    const allBreaksByAttId = new Map<string, (typeof breakLogs.$inferSelect)[]>();
    for (const brk of brkRows) {
      const list = allBreaksByAttId.get(brk.brkAttId) ?? [];
      list.push(brk);
      allBreaksByAttId.set(brk.brkAttId, list);
      if (brk.brkEndedAt === null && !activeBreaksByAttId.has(brk.brkAttId)) {
        activeBreaksByAttId.set(brk.brkAttId, brk);
      }
    }

    const latestSchByEmpId = new Map<string, typeof shiftSchedules.$inferSelect>();
    const mappedSchedules: WorkspaceTeamShiftSchedule[] = [];
    for (const sch of scheduleRows) {
      if (!latestSchByEmpId.has(sch.shfEmpId)) {
        latestSchByEmpId.set(sch.shfEmpId, sch);
      }
      if (!visibleEmpIds.has(sch.shfEmpId)) continue;
      mappedSchedules.push({
        sch_id: sch.shfId,
        sch_org_id: sch.shfOrgId,
        sch_emp_id: sch.shfEmpId,
        sch_shift_date: sch.shfShiftDate,
        shf_name: sch.shfName,
        shf_start_local: formatUtcDateToLocalHhMm(
          sch.shfStartAtUtc,
          sch.shfIanaTimezone
        ),
        shf_end_local: formatUtcDateToLocalHhMm(
          sch.shfEndAtUtc,
          sch.shfIanaTimezone
        ),
        shf_iana_timezone: asSetupTimezone(sch.shfIanaTimezone),
        brk1_start_offset_mins: sch.shfShortBreak1OffsetMins ?? 120,
        brk1_duration_mins: sch.shfShortBreak1DurationMins,
        brk1_is_paid: true,
        meal_start_offset_mins: sch.shfMealStartOffsetMins,
        meal_duration_mins: sch.shfMealDurationMins,
        meal_is_paid: sch.shfMealIsPaid,
        sec7_exception_reason: asSec7Code(sch.shfSec7ExceptionReason),
        brk2_start_offset_mins: sch.shfShortBreak2OffsetMins ?? 390,
        brk2_duration_mins: sch.shfShortBreak2DurationMins,
        brk2_is_paid: true,
        sch_updated_by_mem_id: sch.shfUpdatedByMemId ?? ctx.membership!.memId,
        sch_updated_at_utc: sch.shfUpdatedAt.toISOString(),
      });
    }

    const latestAttByEmpId = new Map<string, typeof attendanceLogs.$inferSelect>();
    for (const att of attRows) {
      if (!latestAttByEmpId.has(att.attEmpId)) {
        latestAttByEmpId.set(att.attEmpId, att);
      }
    }

    const presenceRecords: WorkspaceAttendancePresence[] = visibleEmployees
      .filter(
        (emp) => emp.emp_lifecycle_status === "ACTIVE" && emp.is_attendance_tracked
      )
      .map((emp) => {
        const att = latestAttByEmpId.get(emp.emp_id);
        const sch = latestSchByEmpId.get(emp.emp_id);
        const activeBrk = att ? activeBreaksByAttId.get(att.attId) : undefined;
        const tz =
          att?.attIanaTimezone ??
          sch?.shfIanaTimezone ??
          orgRow.orgDefaultTimezone;
        const shfLabel = sch
          ? `${sch.shfName} (${formatUtcDateToLocalHhMm(sch.shfStartAtUtc, tz)}–${formatUtcDateToLocalHhMm(sch.shfEndAtUtc, tz)})`
          : `${shiftPolicy.shf_name} (${shiftPolicy.shf_start_local}–${shiftPolicy.shf_end_local})`;

        return {
          att_id: att?.attId ?? `att-init-${emp.emp_id}`,
          att_org_id: orgId,
          att_emp_id: emp.emp_id,
          shf_id: sch?.shfId ?? defaultPolicy?.polId ?? "default-shift",
          shf_label: shfLabel,
          att_shift_date:
            att?.attShiftDate ?? formatUtcDateToLocalDateIso(now, tz),
          att_iana_timezone: tz,
          att_presence_status: att?.attPresenceStatus ?? "OFF_SHIFT",
          att_expected_return_local: att?.attExpectedReturnAt
            ? formatUtcDateToLocalHhMm(att.attExpectedReturnAt, tz)
            : null,
          att_overbreak_mins: att?.attOverbreakMins ?? 0,
          brk_active_id: activeBrk?.brkId ?? null,
          brk_type: activeBrk?.brkType ?? null,
          brk_planned_mins: activeBrk?.brkPlannedDurationMins ?? null,
          att_last_updated_utc: (att?.attUpdatedAt ?? now).toISOString(),
        };
      });

    const payPeriods = buildDynamicPayPeriods(now);
    const findPeriodId = (shiftDate: string): string => {
      const matched = payPeriods.find(
        (p) => shiftDate >= p.pol_period_start && shiftDate <= p.pol_period_end
      );
      return matched?.pol_period_id ?? payPeriods[0]!.pol_period_id;
    };

    const dtrExceptions: WorkspaceDtrException[] = [];
    const dtrSummaryRows: WorkspaceDtrSummaryRow[] = [];

    for (const att of attRows) {
      if (!visibleEmpIds.has(att.attEmpId)) continue;
      const emp = empById.get(att.attEmpId);
      const unit = unitById.get(att.attOuId);
      if (!emp || !unit) continue;

      if (att.attExceptionFlag) {
        const excType = parseDtrExceptionType(att.attExceptionType);
        const excStatus = parseDtrExceptionStatus(att.attExceptionStatus);
        dtrExceptions.push({
          exc_id: att.attId,
          exc_org_id: att.attOrgId,
          exc_emp_id: att.attEmpId,
          exc_mem_id: emp.empMemId ?? "",
          exc_ou_id: att.attOuId,
          att_shift_date: att.attShiftDate,
          exc_type: excType,
          exc_type_label: DTR_EXCEPTION_TYPE_LABELS[excType],
          exc_requested_adjustment:
            att.attExceptionNotes ?? "DTR adjustment requested.",
          exc_status: excStatus,
          exc_submitted_at_utc: att.attCreatedAt.toISOString(),
          exc_resolution_note:
            excStatus !== "PENDING" ? att.attExceptionNotes : null,
          exc_resolved_by_mem_id: att.attResolvedByMemId,
          exc_resolved_at_utc: att.attResolvedAt
            ? att.attResolvedAt.toISOString()
            : null,
        });
      }

      if (canViewOperations) {
        const breaks = allBreaksByAttId.get(att.attId) ?? [];
        const paidShortMins = breaks
          .filter((b) => b.brkType === "SHORT_BREAK_PAID")
          .reduce((sum, b) => sum + b.brkPlannedDurationMins, 0);
        const unpaidMealMins = breaks
          .filter(
            (b) =>
              b.brkType === "MEAL_REGULAR_UNPAID" &&
              b.brkIsDutyFree &&
              !b.brkIsPaid
          )
          .reduce((sum, b) => sum + b.brkPlannedDurationMins, 0);
        let regularHours = 8;
        if (att.attClockInAt && att.attClockOutAt) {
          const grossMins = Math.max(
            0,
            Math.round(
              (att.attClockOutAt.getTime() - att.attClockInAt.getTime()) /
                60_000
            )
          );
          regularHours =
            Math.round((Math.max(0, grossMins - unpaidMealMins) / 60) * 100) /
            100;
        }
        const excStatusLabel = att.attExceptionFlag
          ? att.attExceptionStatus === "PENDING"
            ? `PENDING_${att.attExceptionType ?? "EXCEPTION"}`
            : `RESOLVED_${att.attExceptionStatus ?? "APPROVED"}`
          : "CLEAN";

        dtrSummaryRows.push({
          dtr_id: att.attId,
          pol_period_id: findPeriodId(att.attShiftDate),
          att_emp_id: att.attEmpId,
          att_ou_id: att.attOuId,
          employee_code: emp.empCode,
          legal_full_name: emp.empLegalFullName,
          org_unit: unit.ouName,
          shift_date: att.attShiftDate,
          iana_timezone: att.attIanaTimezone,
          regular_hours: regularHours,
          nsd_minutes_22_06: att.attNsdPayableMins,
          paid_short_break_mins_non_deductible: paidShortMins,
          unpaid_meal_mins: unpaidMealMins,
          overbreak_mins: att.attOverbreakMins,
          exception_status: excStatusLabel,
          linked_exc_id: att.attExceptionFlag ? att.attId : null,
        });
      }
    }

    const rawWebhookEvents = defaultPolicy?.polWebhookEventsJson ?? {};
    const webhookConfig: WorkspaceWebhookConfig = {
      pol_webhook_id: defaultPolicy?.polId ?? `pol-whk-${orgId}`,
      pol_org_id: orgId,
      pol_webhook_provider:
        defaultPolicy?.polWebhookProvider === "SLACK" ? "SLACK" : "MS_TEAMS",
      pol_webhook_url: defaultPolicy?.polWebhookUrl ?? "",
      pol_webhook_enabled: Boolean(defaultPolicy?.polWebhookEnabled),
      pol_webhook_events: {
        BREAK_STARTED: rawWebhookEvents.BREAK_STARTED !== false,
        BACK_TO_WORK: rawWebhookEvents.BACK_TO_WORK !== false,
        OVERBREAK_ALERT: rawWebhookEvents.OVERBREAK_ALERT !== false,
      },
    };

    const presenceOutboxJobs: WorkspaceOutboxJob[] = [];
    const complianceOutboxAlerts: WorkspaceComplianceOutboxAlert[] = [];

    for (const job of outboxRows) {
      const payload = job.obxPayloadJson ?? {};
      if (job.obxJobType === "PRESENCE_WEBHOOK_DISPATCH") {
        const provider: WebhookProvider =
          payload.provider === "SLACK" ? "SLACK" : "MS_TEAMS";
        const eventTypeRaw = payload.eventType;
        const eventType =
          eventTypeRaw === "BREAK_STARTED" ||
          eventTypeRaw === "BACK_TO_WORK" ||
          eventTypeRaw === "OVERBREAK_ALERT" ||
          eventTypeRaw === "WEBHOOK_TEST_PING"
            ? eventTypeRaw
            : "BREAK_STARTED";
        const dto =
          payload.dto && typeof payload.dto === "object" ? payload.dto : payload;
        presenceOutboxJobs.push({
          obx_id: job.obxId,
          obx_org_id: job.obxOrgId ?? orgId,
          obx_provider: provider,
          obx_endpoint_host:
            typeof payload.endpointHost === "string"
              ? payload.endpointHost
              : SYNTHETIC_WEBHOOK_HOST,
          obx_event_type: eventType,
          obx_status: job.obxStatus === "COMPLETED" ? "DELIVERED" : "QUEUED",
          obx_payload_json: JSON.stringify(dto, null, 2),
          obx_created_at: job.obxCreatedAt.toISOString(),
        });
      } else if (job.obxJobType === "SECURITY_INCIDENT_DPO_ALERT") {
        complianceOutboxAlerts.push({
          obx_id: job.obxId,
          obx_org_id: job.obxOrgId ?? orgId,
          obx_inc_id:
            typeof payload.inc_id === "string" ? payload.inc_id : job.obxId,
          obx_event_type: "SECURITY_INCIDENT_DPO_ALERT",
          obx_recipient_roles: ["ORG_OWNER", "DPO"],
          obx_sla_minutes: 15,
          obx_endpoint_host:
            typeof payload.endpoint_host === "string"
              ? payload.endpoint_host
              : SYNTHETIC_DPO_ALERT_HOST,
          obx_status: job.obxStatus === "COMPLETED" ? "DELIVERED" : "QUEUED",
          obx_payload_json: JSON.stringify(payload, null, 2),
          obx_created_at: job.obxCreatedAt.toISOString(),
        });
      }
    }

    // Probation templates, plans & milestones (strictly scoped)
    const mappedProbationTemplates: WorkspaceProbationTemplate[] =
      prbTplRows.map((tpl) => ({
        prb_id: tpl.prbId,
        prb_org_id: tpl.prbOrgId,
        prb_code: tpl.prbCode,
        prb_name: tpl.prbName,
        prb_jurisdiction: tpl.prbJurisdiction,
        prb_max_duration_days: tpl.prbMaxDurationDays,
        prb_is_system: tpl.prbIsSystem,
        prb_description: tpl.prbDescription,
        prb_milestones: tpl.prbMilestonesJson.map((m) => ({
          dayOffset: m.dayOffset,
          kind:
            m.kind === "FORMAL_EVALUATION" ? "FORMAL_EVALUATION" : "CHECK_IN",
          title: m.title,
        })),
        prb_rubric_criteria: tpl.prbRubricCriteriaJson,
        prb_updated_at_utc: tpl.prbUpdatedAt.toISOString(),
      }));

    const tplById = new Map(prbTplRows.map((t) => [t.prbId, t]));
    const evalsByPlanId = new Map<
      string,
      (typeof employeeEvaluations.$inferSelect)[]
    >();
    for (const evl of evalRows) {
      const list = evalsByPlanId.get(evl.evlPplId) ?? [];
      list.push(evl);
      evalsByPlanId.set(evl.evlPplId, list);
    }

    const canSeeProbationPlan = (
      plan: typeof probationPlans.$inferSelect
    ): boolean => {
      if (ctx.isGlobalScope) return true;
      if (ctx.isOuScopedHr) return isUnitVisible(plan.pplOuId);
      if (ctx.capabilities.has("probation.recommendation.submit")) {
        return reportingSet.has(plan.pplEmpId);
      }
      return plan.pplEmpId === ctx.employee?.empId;
    };

    const esgById = new Map(esgRows.map((e) => [e.esgId, e]));
    const todayIso = now.toISOString().slice(0, 10);
    const mappedProbationPlans: WorkspaceProbationPlan[] = [];
    const mappedProbationMilestones: WorkspaceProbationMilestone[] = [];

    for (const plan of prbPlanRows) {
      if (!canSeeProbationPlan(plan)) continue;
      const tpl = plan.pplPrbId ? tplById.get(plan.pplPrbId) : undefined;
      const planEvals = evalsByPlanId.get(plan.pplId) ?? [];
      const formalEval =
        [...planEvals]
          .reverse()
          .find(
            (e) =>
              e.evlManagerRecommendation !== null ||
              e.evlFinalOutcome !== null ||
              e.evlAcknowledgedAt !== null
          ) ?? planEvals[planEvals.length - 1];
      const ackEsg = formalEval?.evlAcknowledgmentEsgId
        ? esgById.get(formalEval.evlAcknowledgmentEsgId)
        : undefined;

      const startMs = Date.parse(`${plan.pplActualStartDate}T00:00:00Z`);
      const currentDay = Number.isFinite(startMs)
        ? Math.max(0, Math.round((now.getTime() - startMs) / 86_400_000))
        : 0;

      mappedProbationPlans.push({
        ppl_id: plan.pplId,
        ppl_org_id: plan.pplOrgId,
        ppl_emp_id: plan.pplEmpId,
        ppl_ou_id: plan.pplOuId,
        ppl_track_code: mapTrackCode(tpl?.prbCode),
        ppl_track_label: tpl?.prbName ?? "Philippines Statutory Track",
        ppl_start_date: plan.pplActualStartDate,
        ppl_actual_start_date: plan.pplActualStartDate,
        ppl_ceiling_days: plan.pplCeilingDays,
        ppl_ceiling_end_date: plan.pplCeilingEndDate,
        ppl_extended_end_date: plan.pplExtendedEndDate,
        ppl_extension_doc_id: plan.pplExtensionDocId,
        ppl_current_day: currentDay,
        ppl_signed_esg_id: plan.pplSignedEsgId,
        ppl_locked_at: (plan.pplLockedAt ?? plan.pplCreatedAt).toISOString(),
        ppl_locked_criteria_sha256: plan.pplLockedCriteriaSha256,
        ppl_locked_criteria_json:
          plan.pplLockedCriteriaJson as unknown as LockedDay1CriteriaSnapshot,
        evl_manager_recommendation: formalEval?.evlManagerRecommendation ?? null,
        evl_supervisor_notes: formalEval?.evlSupervisorNotes ?? null,
        evl_recommendation_by_mem_id: formalEval?.evlReviewerMemId ?? null,
        evl_recommendation_at_utc: formalEval?.evlSubmittedAt
          ? formalEval.evlSubmittedAt.toISOString()
          : null,
        evl_final_outcome:
          plan.pplFinalOutcome ?? formalEval?.evlFinalOutcome ?? null,
        evl_outcome_notes: plan.pplOutcomeNotes ?? null,
        evl_finalized_by_mem_id:
          plan.pplFinalizedByMemId ?? formalEval?.evlFinalizedByMemId ?? null,
        evl_finalized_at_utc: plan.pplFinalizedAt
          ? plan.pplFinalizedAt.toISOString()
          : formalEval?.evlFinalizedAt
            ? formalEval.evlFinalizedAt.toISOString()
            : null,
        evl_acknowledged_at: formalEval?.evlAcknowledgedAt
          ? formalEval.evlAcknowledgedAt.toISOString()
          : null,
        evl_acknowledged_by_mem_id: formalEval?.evlAcknowledgedAt
          ? empById.get(plan.pplEmpId)?.empMemId ?? null
          : null,
        evl_acknowledgment_signature: ackEsg?.esgTypedSignature ?? null,
        evl_acknowledgment_sha256: ackEsg?.esgPdfSha256Hash ?? null,
        evl_acknowledgment_receipt_doc_id: ackEsg?.esgDocId ?? null,
      });

      for (const evl of planEvals) {
        const status: ProbationMilestoneStatus =
          evl.evlFinalizedAt || evl.evlSubmittedAt
            ? "COMPLETED"
            : evl.evlDueDate <= todayIso
              ? "ACTION_REQUIRED"
              : "UPCOMING";

        mappedProbationMilestones.push({
          evl_id: evl.evlId,
          evl_ppl_id: evl.evlPplId,
          evl_day_offset: evl.evlDayOffset,
          evl_due_date: evl.evlDueDate,
          evl_kind: evl.evlMilestoneType,
          evl_title: evl.evlTitle,
          evl_status: status,
          evl_reviewer_label:
            evl.evlMilestoneType === "FORMAL_EVALUATION"
              ? "People Manager -> HR Final Sign-Off"
              : "Direct Manager Check-In",
          evl_summary:
            evl.evlSupervisorNotes ??
            `Scheduled Day-${evl.evlDayOffset} milestone (${evl.evlDueDate}).`,
        });
      }
    }

    // Documents projection (strictly scoped & PEME-protected for managers; supports Mariwasa extension picker)
    const esgByDocId = new Map(esgRows.map((e) => [e.esgDocId, e]));
    const canReadPeme =
      ctx.capabilities.has("vault.health_peme.read") && ctx.session.isAal2;
    const mappedDocs: WorkspaceSelfDocument[] = docRows
      .filter((doc) => {
        if (doc.docIsHealthSpi && !canReadPeme && doc.docEmpId !== ctx.employee?.empId) {
          return false;
        }
        if (ctx.isGlobalScope) return true;
        if (ctx.isOuScopedHr) return isUnitVisible(doc.docOuId);
        return doc.docEmpId === ctx.employee?.empId;
      })
      .map((doc) => {
        const esg = esgByDocId.get(doc.docId);
        const emp = empById.get(doc.docEmpId);
        const isSigned = esg?.esgStatus === "SIGNED";
        const mappedAvStatus: WorkspaceSelfDocument["doc_av_scan_status"] =
          doc.docAvScanStatus === "CLEAN"
            ? "CLEAN"
            : doc.docAvScanStatus === "PENDING"
              ? "PENDING"
              : "INFECTED";

        return {
          doc_id: doc.docId,
          doc_org_id: doc.docOrgId,
          doc_emp_id: doc.docEmpId,
          doc_ou_id: doc.docOuId,
          doc_tpl_code: doc.docCategory,
          doc_tpl_version: "v1",
          doc_title: doc.docTitle,
          doc_type:
            doc.docCategory === "PROBATION_EXTENSION"
              ? "PROBATION_EXTENSION"
              : doc.docCategory === "HEALTH_PEME"
                ? "HEALTH_PEME"
                : doc.docCategory === "NOTARIZED_ENF_DOC"
                  ? "NOTARIZED_ENF"
                  : doc.docCategory.startsWith("GOV_")
                    ? "GOV_ID"
                    : "CONTRACT",
          doc_is_health_spi: doc.docIsHealthSpi,
          doc_status: doc.docStatus,
          doc_av_scan_status: mappedAvStatus,
          doc_retention_class: doc.docRetentionClass,
          doc_retention_until: doc.docRetentionUntil ?? "2030-01-01",
          doc_waiver_days_remaining: null,
          doc_waiver_window_days: null,
          doc_waiver_due_at: doc.docWaiverDueAt ?? null,
          doc_legal_hold: doc.docLegalHold,
          doc_legal_hold_reason: doc.docLegalHoldReason,
          doc_file_name: doc.docFileName,
          doc_mime_type: doc.docMimeType,
          doc_file_bytes: doc.docFileBytes,
          doc_submitted_at_utc: doc.docSubmittedAt
            ? doc.docSubmittedAt.toISOString()
            : null,
          doc_verified_by_name: null,
          doc_verified_at_utc: doc.docVerifiedAt
            ? doc.docVerifiedAt.toISOString()
            : null,
          doc_sha256_preview: doc.docSha256Hash ?? "sha256:verified",
          doc_rejection_reason: doc.docRejectionReason,
          tpl_requires_esign: Boolean(esg),
          tpl_requires_notarization: Boolean(esg?.esgRequiresNotarization),
          esg_tier: esg
            ? esg.esgRequiresNotarization
              ? "TIER_2_SC_ENF"
              : "TIER_1_RA8792"
            : null,
          esg_id: esg?.esgId ?? null,
          esg_body_clauses: [],
          esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
          esg_certificate: isSigned
            ? {
                esg_id: esg!.esgId,
                esg_signer_usr_id: esg!.esgSignerUsrId ?? emp?.empId ?? doc.docEmpId,
                esg_signer_email: esg!.esgSignerEmail,
                esg_typed_signature:
                  esg!.esgTypedSignature ?? emp?.empLegalFullName ?? "Signer",
                esg_signed_at: (
                  esg!.esgSignedAt ?? esg!.esgUpdatedAt
                ).toISOString(),
                esg_signer_ip_address: esg!.esgSignerIpAddress ?? "0.0.0.0",
                esg_signer_user_agent:
                  esg!.esgSignerUserAgent ?? "Verified Signer",
                esg_tpl_code: doc.docCategory,
                esg_tpl_version: "v1",
                esg_pdf_sha256_hash: esg!.esgPdfSha256Hash ?? "sha256:signed",
                esg_consent_recorded: true,
                esg_statutory_basis: "RA 8792 Electronic Commerce Act",
              }
            : null,
        };
      });

    // Audit logs (OU-scoped)
    const nameByMemId = new Map<string, string>();
    for (const emp of empRows) {
      if (emp.empMemId) {
        nameByMemId.set(emp.empMemId, emp.empLegalFullName);
      }
    }

    const mappedAuditLogs: WorkspaceHrAuditEvent[] = auditRows
      .filter((row) => ctx.isGlobalScope || (row.audOuId ? isUnitVisible(row.audOuId) : false))
      .map((row) => ({
        aud_id: row.audId,
        aud_org_id: row.audOrgId ?? orgId,
        aud_actor_mem_id: row.audActorMemId ?? "system",
        aud_actor_name:
          (row.audActorMemId && nameByMemId.get(row.audActorMemId)) ||
          (row.audActorType === "SYSTEM" ? "System Engine" : "Authorized Actor"),
        aud_actor_type: row.audActorType,
        aud_entity_table: row.audEntityTable,
        aud_action: row.audAction,
        aud_target_id: row.audEntityId,
        aud_ou_id: row.audOuId,
        aud_outcome:
          row.audOutcome === "BLOCKED"
            ? "BLOCKED"
            : row.audOutcome === "ALERT"
              ? "ALERT"
              : "ALLOWED",
        aud_retention_months: 24,
        aud_summary:
          row.audAfterJson && typeof row.audAfterJson.summary === "string"
            ? row.audAfterJson.summary
            : `${row.audAction} on ${row.audEntityTable} (${row.audEntityId})`,
        aud_created_at_utc: row.audCreatedAt.toISOString(),
      }));

    return {
      mode: "LIVE_TENANT",
      session: sessionDto,
      actorMemId: ctx.membership!.memId,
      activeOrg: activeOrgProfile,
      emailPolicy,
      domainRecord,
      shiftPolicy,
      entitlements: mappedEntitlements,
      orgUnits: mappedUnits,
      permissionGroups: mappedGroups,
      memberships: mappedMemberships,
      memberGroupScopes: mappedScopes,
      employees: visibleEmployees,
      presenceRecords,
      realtimeMode: "DB_POLLING_30S",
      webhookConfig: canViewOperations ? webhookConfig : null,
      outboxJobs: canViewOperations ? presenceOutboxJobs : [],
      dtrExceptions,
      payPeriods,
      dtrSummaryRows,
      teamShiftSchedules: mappedSchedules,
      probationTemplates: mappedProbationTemplates,
      probationPlans: mappedProbationPlans,
      probationMilestones: mappedProbationMilestones,
      selfServiceDocuments: mappedDocs,
      securityIncidents: incidentRows.map(mapSecurityIncidentToDto),
      complianceOutboxAlerts: canViewCompliance ? complianceOutboxAlerts : [],
      auditLogs: mappedAuditLogs,
    };
  });
}
