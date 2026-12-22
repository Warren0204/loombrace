import { randomBytes, randomUUID } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, type LoombraceTx } from "@/db";
import { sessions, users } from "@/db/schema/01-auth";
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
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { shiftPolicies } from "@/db/schema/05-attendance";
import { probationTemplates } from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  assertPrivilegeCeiling,
  AuthzError,
  requireAal2,
  requireFreshReauth,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  SELF_SERVICE_CAPABILITIES,
  WORKSPACE_CAPABILITY_CATALOG,
  type WorkspaceCapabilityKey,
} from "@/lib/fixtures/workspace-org";
import {
  addChildOrgUnit,
  rebuildMaterializedPaths,
  renameOrgUnit as renameOrgUnitInTree,
  slugifyOrgUnit,
  validateCorporateDomain,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import { computeStatutoryRetentionUntil } from "@/lib/workspace/hr-ops";
import { evaluateWorkspaceShiftGuardrails } from "@/lib/workspace/operations-engine";
import {
  canArchiveOrgUnit,
  canRemoveOrDemoteOwner,
  detectReportingCycle,
  validateBulkCsvRows,
  type BulkCsvValidationResult,
  type GovernanceEmployeeLike,
  type GovernanceMembershipLike,
} from "@/lib/workspace/org-governance";
import {
  assertTenantEntitlementWritable,
  evaluateTrialActivationMilestone,
} from "@/modules/billing/entitlements";
import { writeAuditLog } from "@/modules/compliance/audit-outbox";
import type {
  applyOrgSetupSchema,
  governanceActionSchema,
  rosterActionSchema,
} from "@/modules/identity/schemas";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import type { z } from "zod";

const VALID_CAPABILITY_KEYS = new Set<string>(
  WORKSPACE_CAPABILITY_CATALOG.map((item) => item.key)
);

export const DEFAULT_SYSTEM_GROUPS: readonly {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly rank: number;
  readonly capabilities: readonly WorkspaceCapabilityKey[];
}[] = [
  {
    code: "ORG_OWNER",
    name: "Organization Owner",
    description:
      "Full organization governance, continuity protection, DNS domain lock, entitlements, and tenant-wide oversight.",
    rank: 100,
    capabilities: WORKSPACE_CAPABILITY_CATALOG.map((c) => c.key),
  },
  {
    code: "PEOPLE_ADMIN",
    name: "Global People Admin",
    description:
      "Tenant-wide HR & DPO administration covering 201 vault governance, PEME isolation, onboarding, and scoped HRBP delegation.",
    rank: 80,
    capabilities: WORKSPACE_CAPABILITY_CATALOG.map((c) => c.key).filter(
      (key) =>
        key !== "governance.owners.manage" &&
        key !== "compliance.ai_governance.manage"
    ),
  },
  {
    code: "PEOPLE_ADMIN_SCOPED",
    name: "Scoped People Admin (HRBP)",
    description:
      "OU-scoped HR Business Partner limited strictly to assigned organization units.",
    rank: 70,
    capabilities: [
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.outcome.commit",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    code: "PEOPLE_MANAGER",
    name: "People Manager",
    description:
      "Direct and indirect reporting-line supervision for shift coverage, live break alerts, and probation recommendations.",
    rank: 50,
    capabilities: [
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    code: "EMPLOYEE",
    name: "Active Employee",
    description:
      "Self-service shift punching, break tracking, personal 201 document copy access, and team presence.",
    rank: 20,
    capabilities: [...SELF_SERVICE_CAPABILITIES],
  },
];

export const DEFAULT_PROBATION_TEMPLATES = [
  {
    prbCode: "PH_1_5_6",
    prbName: "Philippines 1-5-6 Statutory Track",
    prbJurisdiction: "PH" as const,
    prbMaxDurationDays: 180,
    prbDescription:
      "Philippine Labor Code Art. 296 probationary track with Month-1 check-in, Day-150 formal review, and Day-180 ceiling.",
    prbMilestonesJson: [
      { dayOffset: 30, kind: "CHECK_IN", title: "Month-1 Onboarding Check-In" },
      {
        dayOffset: 150,
        kind: "FORMAL_EVALUATION",
        title: "Month-5 Formal Regularization Review",
      },
      {
        dayOffset: 180,
        kind: "FORMAL_EVALUATION",
        title: "Statutory 180-Day Regularization Cutoff",
      },
    ],
    prbRubricCriteriaJson: [
      {
        criterionCode: "QA-ACC",
        domain: "Role Output Quality & Accuracy",
        targetMetric: "Achieve >= 90% audited quality score on deliverables.",
        weightPercent: 40,
      },
      {
        criterionCode: "SCH-ADH",
        domain: "Shift Adherence & Attendance Reliability",
        targetMetric: "Maintain >= 95% schedule adherence.",
        weightPercent: 30,
      },
      {
        criterionCode: "ESC-COM",
        domain: "Privacy Hygiene & Escalation Discipline",
        targetMetric: "Zero RA 10173 data handling violations.",
        weightPercent: 30,
      },
    ],
  },
  {
    prbCode: "PH_3_5",
    prbName: "Philippines 3-5 Statutory Track",
    prbJurisdiction: "PH" as const,
    prbMaxDurationDays: 180,
    prbDescription:
      "Mid-probation coaching at Day 90 followed by Month-5 formal evaluation before Day 180.",
    prbMilestonesJson: [
      {
        dayOffset: 90,
        kind: "CHECK_IN",
        title: "Month-3 Mid-Probation Coaching Check-In",
      },
      {
        dayOffset: 150,
        kind: "FORMAL_EVALUATION",
        title: "Month-5 Formal Regularization Evaluation",
      },
    ],
    prbRubricCriteriaJson: [
      {
        criterionCode: "OPS-SLA",
        domain: "Operational Throughput & SLA Compliance",
        targetMetric: "Resolve >= 92% of assigned queue work within SLA.",
        weightPercent: 45,
      },
      {
        criterionCode: "ATT-REL",
        domain: "Attendance & Shift Punctuality",
        targetMetric: "Maintain >= 95% on-time clock-ins.",
        weightPercent: 30,
      },
      {
        criterionCode: "DOC-AUD",
        domain: "Handoff & Incident Documentation",
        targetMetric: "100% completion of daily operational handoff notes.",
        weightPercent: 25,
      },
    ],
  },
  {
    prbCode: "GLOBAL_30_60_90",
    prbName: "Global 30-60-90 Onboarding Track",
    prbJurisdiction: "GLOBAL" as const,
    prbMaxDurationDays: 90,
    prbDescription:
      "90-day global remote onboarding cadence with Day-30/60 check-ins and Day-90 review.",
    prbMilestonesJson: [
      { dayOffset: 30, kind: "CHECK_IN", title: "Day-30 Onboarding Ramp Check-In" },
      { dayOffset: 60, kind: "CHECK_IN", title: "Day-60 Delivery Check-In" },
      {
        dayOffset: 90,
        kind: "FORMAL_EVALUATION",
        title: "Day-90 Formal Confirmation Review",
      },
    ],
    prbRubricCriteriaJson: [
      {
        criterionCode: "DEL-QUAL",
        domain: "Deliverable Execution & Craft",
        targetMetric: "Deliver scheduled milestones on time.",
        weightPercent: 40,
      },
      {
        criterionCode: "COL-COM",
        domain: "Async Collaboration & Documentation",
        targetMetric: "Maintain clear written updates across shifts.",
        weightPercent: 35,
      },
      {
        criterionCode: "SEC-COM",
        domain: "Security & Privacy Posture",
        targetMetric: "Adhere to zero-trust access controls.",
        weightPercent: 25,
      },
    ],
  },
];

function formatPolicyNameWithWindow(
  rawName: string,
  startLocal: string,
  endLocal: string
): string {
  const baseName = rawName
    .replace(/\s*\(\d{2}:\d{2}[–-]\d{2}:\d{2}\)\s*$/, "")
    .trim();
  return `${baseName || "Default Operations Shift"} (${startLocal}–${endLocal})`;
}

function generateDnsVerificationToken(): string {
  return `loombrace-verify-${randomBytes(12).toString("hex")}`;
}

function normalizeGroupCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function extractEmailDomain(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  return atIndex > 0 ? normalized.slice(atIndex + 1) : "";
}

function mapDbUnitsToSetupUnits(
  rows: readonly (typeof orgUnits.$inferSelect)[]
): SetupOrgUnit[] {
  return rows.map((row) => ({
    ou_id: row.ouId,
    ou_org_id: row.ouOrgId,
    ou_parent_id: row.ouParentOuId,
    ou_name: row.ouName,
    ou_slug: row.ouSlug,
    ou_materialized_path: row.ouMaterializedPath,
    ou_depth: row.ouDepth,
    ou_is_root: row.ouIsRoot,
  }));
}

function mapDbEmployeesToGovernance(
  rows: readonly (typeof employees.$inferSelect)[]
): GovernanceEmployeeLike[] {
  return rows.map((row) => ({
    emp_id: row.empId,
    emp_code: row.empCode,
    emp_email: row.empWorkEmail ?? row.empPersonalEmail ?? undefined,
    emp_ou_id: row.empOuId,
    emp_reports_to_emp_id: row.empReportsToEmpId,
    emp_lifecycle_status:
      row.empLifecycleStatus === "TERMINATED" ? "SEPARATED" : "ACTIVE",
  }));
}

function assertTenantIdentityContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot mutate tenant identity records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for this identity action."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

/**
 * Atomic Organization Setup (`/setup`).
 *
 * - For `ONBOARDING_OWNER`: creates a brand-new tenant (`organizations`,
 *   pending `organization_domains`, 7-day `TRIAL_ACTIVE` `organization_entitlements`,
 *   `org_units`, 5 default `permission_groups`, founder `ORG_OWNER` membership,
 *   founder `employees` record, default `shift_policies`, default `probation_templates`,
 *   and transactional `audit_logs`), then binds `sessions.ses_active_org_id`.
 * - For existing `ORG_OWNER`: atomically updates the active organization's
 *   profile, email policy, domain record, and default shift policy.
 */
export async function applyOrgSetup(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof applyOrgSetupSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly orgId: string;
  readonly createdNewOrg: boolean;
  readonly domainToken: string | null;
  readonly message: string;
}> {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot run tenant setup."
    );
  }

  requireAal2(ctx);

  const shiftEval = evaluateWorkspaceShiftGuardrails({
    shiftStartLocal: input.shf_start_local,
    shiftEndLocal: input.shf_end_local,
    ianaTimezone: input.org_default_timezone,
    mealDurationMins: input.shf_meal_duration_mins,
    mealStartOffsetMins: input.shf_meal_start_offset_mins,
    shortBreakDurationMins: input.shf_short_break_duration_mins,
    sec7Authorized: input.shf_meal_duration_mins < 60,
    sec7ExceptionReason: input.shf_sec7_exception_reason,
    actorGroup: "ORG_OWNER",
  });

  if (!shiftEval.allowed) {
    const failed = !shiftEval.mealValidation.allowed
      ? shiftEval.mealValidation
      : shiftEval.shortBreakValidation;
    throw new ModuleError(
      failed.httpStatus === 200 ? 422 : failed.httpStatus,
      failed.code,
      failed.summary
    );
  }

  const jurisdiction =
    input.org_compliance_profile === "GLOBAL_REMOTE" ? "GLOBAL" : "PH";
  const trimmedHostname = input.dmn_hostname.trim().toLowerCase();
  if (input.pol_email_mode === "CORPORATE_DOMAIN_ONLY") {
    const domainCheck = validateCorporateDomain(trimmedHostname);
    if (!domainCheck.valid) {
      throw new ModuleError(422, domainCheck.reasonCode, domainCheck.message);
    }
  }

  // Case 1: Brand-new ONBOARDING_OWNER creating their organization atomically
  if (ctx.kind === "ONBOARDING_OWNER") {
    const newOrgId = randomUUID();
    const baseSlug = slugifyOrgUnit(input.org_name).slice(0, 48);
    const orgSlug = `${baseSlug}-${newOrgId.slice(0, 6)}`;
    const verificationToken = trimmedHostname
      ? generateDnsVerificationToken()
      : null;

    await withTenantContext(newOrgId, async (tx) => {
      await tx.insert(organizations).values({
        orgId: newOrgId,
        orgSlug,
        orgName: input.org_name.trim(),
        orgJurisdiction: jurisdiction,
        orgDefaultTimezone: input.org_default_timezone,
        orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
        orgIsSandbox: false,
        orgAiFeaturesEnabled: false,
        orgSetupCompletedAt: sql`now()`,
        orgDpoContactEmail: ctx.user.email,
      });

      if (trimmedHostname && verificationToken) {
        const domainCheck = validateCorporateDomain(trimmedHostname);
        if (domainCheck.valid) {
          await tx.insert(organizationDomains).values({
            dmnOrgId: newOrgId,
            dmnHostname: domainCheck.normalizedHostname,
            dmnIsVerified: false,
            dmnVerificationToken: verificationToken,
            dmnVerificationExpiresAt: new Date(Date.now() + 72 * 3_600_000),
          });
        }
      }

      // 7-day initial TRIAL_ACTIVE structured entitlements (zero hardcoded plan names)
      await tx.insert(organizationEntitlements).values({
        entOrgId: newOrgId,
        entStatus: "TRIAL_ACTIVE",
        entMaxActiveEmployees: 15,
        entMaxOrgUnits: 10,
        entMaxStorageBytes: 5_368_709_120,
        entMaxFileBytes: 5_242_880,
        entMaxOutboundEmails: 500,
        entCanUseWebhooks: false,
        entCanUseCustomGroups: false,
        entCanUseCorporateDomainLock: false,
        entCanUseBulkCsv: true,
        entExpiresAt: new Date(Date.now() + 7 * 86_400_000),
      });

      // Rebuild submitted org_units into fresh UUIDs while preserving parent links
      const normalizedTree = rebuildMaterializedPaths(
        input.org_units.slice(0, 10).map((unit) => ({
          ou_id: unit.ou_id,
          ou_org_id: newOrgId,
          ou_parent_id: unit.ou_parent_id,
          ou_name: unit.ou_name,
          ou_slug: unit.ou_slug,
          ou_is_root: unit.ou_is_root,
        }))
      );

      const uuidByClientOuId = new Map<string, string>();
      for (const unit of normalizedTree) {
        uuidByClientOuId.set(unit.ou_id, randomUUID());
      }

      for (const unit of normalizedTree) {
        const mappedId = uuidByClientOuId.get(unit.ou_id)!;
        const mappedParentId = unit.ou_parent_id
          ? (uuidByClientOuId.get(unit.ou_parent_id) ?? null)
          : null;
        await tx.insert(orgUnits).values({
          ouId: mappedId,
          ouOrgId: newOrgId,
          ouParentOuId: mappedParentId,
          ouName: unit.ou_name,
          ouSlug: unit.ou_slug,
          ouMaterializedPath: unit.ou_materialized_path,
          ouDepth: unit.ou_depth,
          ouIsRoot: unit.ou_is_root,
          ouDefaultTimezone: input.org_default_timezone,
        });
      }

      const rootOuId =
        uuidByClientOuId.get(
          normalizedTree.find((u) => u.ou_is_root)?.ou_id ??
            normalizedTree[0]!.ou_id
        )!;

      const groupIdByCode = new Map<string, string>();
      for (const grp of DEFAULT_SYSTEM_GROUPS) {
        const grpId = randomUUID();
        groupIdByCode.set(grp.code, grpId);
        await tx.insert(permissionGroups).values({
          grpId,
          grpOrgId: newOrgId,
          grpCode: grp.code,
          grpName: grp.name,
          grpDescription: grp.description,
          grpPrivilegeRank: grp.rank,
          grpIsSystem: true,
          grpCapabilitiesJson: [...grp.capabilities],
        });
      }

      const ownerGrpId = groupIdByCode.get("ORG_OWNER")!;
      const ownerMemId = randomUUID();

      await tx.insert(organizationMemberships).values({
        memId: ownerMemId,
        memOrgId: newOrgId,
        memUsrId: ctx.user.id,
        memBaseAccessLevel: "ORG_OWNER",
        memStatus: "ACTIVE",
        memPrimaryGrpId: ownerGrpId,
        memIsDpo: true,
        memIdleTimeoutMins: input.pol_idle_timeout_minutes,
      });

      await tx.insert(membershipGroupScopes).values({
        mgsOrgId: newOrgId,
        mgsMemId: ownerMemId,
        mgsGrpId: ownerGrpId,
        mgsScopeType: "ALL",
        mgsOuId: null,
        mgsIncludeChildren: true,
      });

      await tx.insert(employees).values({
        empOrgId: newOrgId,
        empMemId: ownerMemId,
        empOuId: rootOuId,
        empReportsToEmpId: null,
        empCode: "EMP-001",
        empLegalFullName: ctx.user.name,
        empJobTitle: "Organization Owner",
        empWorkEmail: ctx.user.email,
        empJurisdiction: jurisdiction,
        empWorkTimezone: input.org_default_timezone,
        empEmploymentType: "REGULAR",
        empLifecycleStatus: "ACTIVE",
        empIsAttendanceTracked: false,
      });

      await tx.insert(shiftPolicies).values({
        polOrgId: newOrgId,
        polName: formatPolicyNameWithWindow(
          input.shf_name,
          input.shf_start_local,
          input.shf_end_local
        ),
        polIsDefault: true,
        polIanaTimezone: input.org_default_timezone,
        polPromptMode: "GUIDED",
        polMealMinMins: input.shf_meal_duration_mins,
        polMealMaxOffsetMins: input.shf_meal_start_offset_mins,
        polShortBreakMins: input.shf_short_break_duration_mins,
        polShortBreakCount: 2,
      });

      for (const tpl of DEFAULT_PROBATION_TEMPLATES) {
        await tx.insert(probationTemplates).values({
          prbOrgId: newOrgId,
          prbCode: tpl.prbCode,
          prbName: tpl.prbName,
          prbJurisdiction: tpl.prbJurisdiction,
          prbMaxDurationDays: tpl.prbMaxDurationDays,
          prbIsSystem: true,
          prbDescription: tpl.prbDescription,
          prbMilestonesJson: tpl.prbMilestonesJson,
          prbRubricCriteriaJson: tpl.prbRubricCriteriaJson,
        });
      }

      await writeAuditLog(tx, {
        orgId: newOrgId,
        actorUsrId: ctx.user.id,
        actorMemId: ownerMemId,
        actorType: "HUMAN",
        action: "ORGANIZATION_SETUP_INITIALIZED",
        entityTable: "organizations",
        entityId: newOrgId,
        ouId: rootOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: null,
        afterJson: {
          org_name: input.org_name.trim(),
          org_jurisdiction: jurisdiction,
          org_default_timezone: input.org_default_timezone,
          org_unit_count: normalizedTree.length,
          summary: `Initialized organization "${input.org_name.trim()}" with 7-day trial entitlements and ${normalizedTree.length} organization units.`,
        },
      });
    });

    // Bind active session to the newly created organization
    await db
      .update(sessions)
      .set({ sesActiveOrgId: newOrgId, updatedAt: new Date() })
      .where(eq(sessions.id, ctx.session.id));

    return {
      ok: true,
      orgId: newOrgId,
      createdNewOrg: true,
      domainToken: verificationToken,
      message: `Initialized "${input.org_name.trim()}" with live PostgreSQL persistence and 7-day trial entitlements.`,
    };
  }

  // Case 2: Existing ORG_OWNER updating active organization setup
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  if (!ctx.isOwner || !ctx.capabilities.has("governance.owners.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may update organization setup."
    );
  }

  let returnedToken: string | null = null;

  await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existingOrg] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.orgId, orgId))
      .limit(1);

    if (!existingOrg) {
      throw new ModuleError(404, "404_ORG_NOT_FOUND", "Organization not found.");
    }

    const existingDomains = await tx
      .select()
      .from(organizationDomains)
      .where(eq(organizationDomains.dmnOrgId, orgId))
      .orderBy(asc(organizationDomains.dmnCreatedAt));

    let effectiveEmailPolicy = input.pol_email_mode;

    if (trimmedHostname) {
      const domainCheck = validateCorporateDomain(trimmedHostname);
      if (domainCheck.valid) {
        const matchedDomain = existingDomains.find(
          (d) => d.dmnHostname === domainCheck.normalizedHostname
        );
        if (matchedDomain) {
          returnedToken = matchedDomain.dmnVerificationToken;
          if (
            effectiveEmailPolicy === "CORPORATE_DOMAIN_ONLY" &&
            !matchedDomain.dmnIsVerified
          ) {
            throw new ModuleError(
              422,
              "422_DOMAIN_VERIFICATION_REQUIRED",
              `Verify DNS TXT ownership for _verification.${domainCheck.normalizedHostname} before enabling CORPORATE_DOMAIN_ONLY mode.`
            );
          }
        } else {
          if (effectiveEmailPolicy === "CORPORATE_DOMAIN_ONLY") {
            throw new ModuleError(
              422,
              "422_DOMAIN_VERIFICATION_REQUIRED",
              `Domain ${domainCheck.normalizedHostname} is not yet verified. Run DNS TXT verification first or keep Flexible SME Mode.`
            );
          }
          const newToken = generateDnsVerificationToken();
          returnedToken = newToken;
          await tx.insert(organizationDomains).values({
            dmnOrgId: orgId,
            dmnHostname: domainCheck.normalizedHostname,
            dmnIsVerified: false,
            dmnVerificationToken: newToken,
            dmnVerificationExpiresAt: new Date(Date.now() + 72 * 3_600_000),
          });
        }
      }
    }

    if (
      effectiveEmailPolicy === "CORPORATE_DOMAIN_ONLY" &&
      !ctx.entitlements!.canUseCorporateDomainLock
    ) {
      effectiveEmailPolicy = existingOrg.orgEmailPolicy;
      throw new ModuleError(
        403,
        "403_ENTITLEMENT_REQUIRED",
        "403 Forbidden: Corporate domain lock is not enabled in organization_entitlements."
      );
    }

    await tx
      .update(organizations)
      .set({
        orgName: input.org_name.trim(),
        orgJurisdiction: jurisdiction,
        orgDefaultTimezone: input.org_default_timezone,
        orgEmailPolicy: effectiveEmailPolicy,
        orgSetupCompletedAt: existingOrg.orgSetupCompletedAt ?? sql`now()`,
        orgUpdatedAt: sql`now()`,
      })
      .where(eq(organizations.orgId, orgId));

    await tx
      .update(organizationMemberships)
      .set({
        memIdleTimeoutMins: input.pol_idle_timeout_minutes,
        memUpdatedAt: sql`now()`,
      })
      .where(
        and(
          eq(organizationMemberships.memOrgId, orgId),
          eq(organizationMemberships.memStatus, "ACTIVE")
        )
      );

    const [defaultPolicy] = await tx
      .select()
      .from(shiftPolicies)
      .where(
        and(
          eq(shiftPolicies.polOrgId, orgId),
          eq(shiftPolicies.polIsDefault, true)
        )
      )
      .limit(1);

    const formattedPolName = formatPolicyNameWithWindow(
      input.shf_name,
      input.shf_start_local,
      input.shf_end_local
    );

    if (defaultPolicy) {
      await tx
        .update(shiftPolicies)
        .set({
          polName: formattedPolName,
          polIanaTimezone: input.org_default_timezone,
          polMealMinMins: input.shf_meal_duration_mins,
          polMealMaxOffsetMins: input.shf_meal_start_offset_mins,
          polShortBreakMins: input.shf_short_break_duration_mins,
          polUpdatedAt: sql`now()`,
        })
        .where(eq(shiftPolicies.polId, defaultPolicy.polId));
    } else {
      await tx.insert(shiftPolicies).values({
        polOrgId: orgId,
        polName: formattedPolName,
        polIsDefault: true,
        polIanaTimezone: input.org_default_timezone,
        polPromptMode: "GUIDED",
        polMealMinMins: input.shf_meal_duration_mins,
        polMealMaxOffsetMins: input.shf_meal_start_offset_mins,
        polShortBreakMins: input.shf_short_break_duration_mins,
        polShortBreakCount: 2,
      });
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ORGANIZATION_SETUP_UPDATED",
      entityTable: "organizations",
      entityId: orgId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        org_name: existingOrg.orgName,
        org_default_timezone: existingOrg.orgDefaultTimezone,
        org_email_policy: existingOrg.orgEmailPolicy,
      },
      afterJson: {
        org_name: input.org_name.trim(),
        org_default_timezone: input.org_default_timezone,
        org_email_policy: effectiveEmailPolicy,
        summary: `Updated organization setup for "${input.org_name.trim()}" (${input.org_default_timezone}, ${effectiveEmailPolicy}).`,
      },
    });
  });

  return {
    ok: true,
    orgId,
    createdNewOrg: false,
    domainToken: returnedToken,
    message: `Saved live organization setup for "${input.org_name.trim()}".`,
  };
}

/**
 * Generates or inspects `_verification.<domain>` DNS TXT token and performs
 * live `dns.promises.resolveTxt` validation with clean RFC 2606 `.example`
 * fallback messaging for local/dev testing.
 */
export async function verifyOrgDomainTxt(
  ctx: VerifiedSessionContext,
  hostname: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: boolean;
  readonly verified: boolean;
  readonly hostname: string;
  readonly dnsTxtHost: string;
  readonly verificationToken: string;
  readonly isExampleFallback: boolean;
  readonly code: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  if (!ctx.isOwner || !ctx.capabilities.has("governance.owners.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may verify corporate domain ownership."
    );
  }
  requireAal2(ctx);

  const check = validateCorporateDomain(hostname);
  if (!check.valid || !check.dnsTxtHost) {
    throw new ModuleError(422, check.reasonCode, check.message);
  }

  const normalizedHostname = check.normalizedHostname;
  const dnsTxtHost = check.dnsTxtHost;

  const domainRecord = await withTenantContext(orgId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(organizationDomains)
      .where(
        and(
          eq(organizationDomains.dmnOrgId, orgId),
          eq(organizationDomains.dmnHostname, normalizedHostname)
        )
      )
      .limit(1);

    if (existing) {
      return existing;
    }

    const token = generateDnsVerificationToken();
    const [created] = await tx
      .insert(organizationDomains)
      .values({
        dmnOrgId: orgId,
        dmnHostname: normalizedHostname,
        dmnIsVerified: false,
        dmnVerificationToken: token,
        dmnVerificationExpiresAt: new Date(Date.now() + 72 * 3_600_000),
      })
      .returning();

    return created;
  });

  const isExampleDomain = normalizedHostname.endsWith(".example");

  let matchedTxt = false;
  let lookupFailedReason: string | null = null;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("DNS_TIMEOUT")), 4_000);
    });
    const txtRecords = await Promise.race([
      resolveTxt(dnsTxtHost),
      timeoutPromise,
    ]);
    const flattened = txtRecords.map((chunks) => chunks.join("").trim());
    matchedTxt = flattened.some(
      (record) =>
        record === domainRecord.dmnVerificationToken ||
        record.includes(domainRecord.dmnVerificationToken)
    );
  } catch (err) {
    lookupFailedReason =
      err instanceof Error ? err.message : "DNS TXT lookup did not return a record";
  }

  if (matchedTxt) {
    await withTenantContext(orgId, async (tx) => {
      await tx
        .update(organizationDomains)
        .set({
          dmnIsVerified: true,
          dmnVerifiedAt: sql`now()`,
          dmnUpdatedAt: sql`now()`,
        })
        .where(eq(organizationDomains.dmnId, domainRecord.dmnId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "DOMAIN_DNS_TXT_VERIFIED",
        entityTable: "organization_domains",
        entityId: domainRecord.dmnId,
        ouId: ctx.employee?.empOuId ?? null,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { dmn_is_verified: domainRecord.dmnIsVerified },
        afterJson: {
          dmn_hostname: normalizedHostname,
          dmn_is_verified: true,
          summary: `Verified live DNS TXT ownership for ${dnsTxtHost}.`,
        },
      });
    });

    return {
      ok: true,
      verified: true,
      hostname: normalizedHostname,
      dnsTxtHost,
      verificationToken: domainRecord.dmnVerificationToken,
      isExampleFallback: false,
      code: "DOMAIN_VERIFIED",
      message: `Verified DNS TXT record at ${dnsTxtHost}. Corporate Domain Mode is unlocked for @${normalizedHostname}.`,
    };
  }

  if (isExampleDomain) {
    return {
      ok: true,
      verified: domainRecord.dmnIsVerified,
      hostname: normalizedHostname,
      dnsTxtHost,
      verificationToken: domainRecord.dmnVerificationToken,
      isExampleFallback: true,
      code: domainRecord.dmnIsVerified
        ? "EXAMPLE_DOMAIN_SEEDED_VERIFIED"
        : "EXAMPLE_DOMAIN_LOCAL_FALLBACK",
      message: domainRecord.dmnIsVerified
        ? `${normalizedHostname} is a reserved RFC 2606 local/dev domain (no public DNS TXT exists) and remains verified via local dev seed.`
        : `${normalizedHostname} uses the RFC 2606 .example TLD which has no public DNS TXT records (${lookupFailedReason ?? "ENOTFOUND"}). Publish TXT ${domainRecord.dmnVerificationToken} at ${dnsTxtHost} on a live domain for production DNS verification.`,
    };
  }

  return {
    ok: false,
    verified: false,
    hostname: normalizedHostname,
    dnsTxtHost,
    verificationToken: domainRecord.dmnVerificationToken,
    isExampleFallback: false,
    code: "422_DNS_TXT_NOT_FOUND",
    message: `No matching TXT record found at ${dnsTxtHost}. Publish TXT value "${domainRecord.dmnVerificationToken}" and retry verification.`,
  };
}

/**
 * Creates a child organization unit enforcing `ent_max_org_units`,
 * `MAX_ORG_UNIT_DEPTH = 5`, materialized paths, and OU scope.
 */
export async function createOrgUnit(
  ctx: VerifiedSessionContext,
  input: { readonly parentOuId: string; readonly name: string },
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ouId: string;
  readonly materializedPath: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  if (!ctx.capabilities.has("org.units.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks org.units.manage capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const activeRows = await tx
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt)))
      .orderBy(asc(orgUnits.ouDepth), asc(orgUnits.ouMaterializedPath));

    if (activeRows.length >= ctx.entitlements!.maxOrgUnits) {
      throw new ModuleError(
        409,
        "409_ORG_UNIT_CAP_EXCEEDED",
        `409 Conflict: Active organization unit cap (${ctx.entitlements!.maxOrgUnits}) reached.`
      );
    }

    const parentRow = activeRows.find((u) => u.ouId === input.parentOuId);
    if (!parentRow) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Selected parent organization unit could not be found."
      );
    }
    assertOuScope(ctx, parentRow.ouMaterializedPath);

    const treeEval = addChildOrgUnit(
      mapDbUnitsToSetupUnits(activeRows),
      input.parentOuId,
      input.name
    );
    if (!treeEval.ok) {
      throw new ModuleError(422, treeEval.code, treeEval.message);
    }

    const created = treeEval.affectedUnit;
    const [inserted] = await tx
      .insert(orgUnits)
      .values({
        ouOrgId: orgId,
        ouParentOuId: parentRow.ouId,
        ouName: created.ou_name,
        ouSlug: created.ou_slug,
        ouMaterializedPath: created.ou_materialized_path,
        ouDepth: created.ou_depth,
        ouIsRoot: false,
        ouDefaultTimezone: parentRow.ouDefaultTimezone ?? ctx.activeOrg!.orgDefaultTimezone,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ORG_UNIT_CREATED",
      entityTable: "org_units",
      entityId: inserted.ouId,
      ouId: inserted.ouId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        ou_name: inserted.ouName,
        ou_materialized_path: inserted.ouMaterializedPath,
        ou_depth: inserted.ouDepth,
        summary: `Created organization unit "${inserted.ouName}" at ${inserted.ouMaterializedPath}.`,
      },
    });

    return {
      ok: true as const,
      ouId: inserted.ouId,
      materializedPath: inserted.ouMaterializedPath,
      message: `Added "${inserted.ouName}" at ${inserted.ouMaterializedPath}.`,
    };
  });
}

/**
 * Renames an organization unit and cascades updated `ou_materialized_path`
 * across all descendant units inside one atomic transaction.
 */
export async function renameOrgUnit(
  ctx: VerifiedSessionContext,
  input: { readonly ouId: string; readonly name: string },
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ouId: string;
  readonly materializedPath: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  if (!ctx.capabilities.has("org.units.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks org.units.manage capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const activeRows = await tx
      .select()
      .from(orgUnits)
      .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt)));

    const targetRow = activeRows.find((u) => u.ouId === input.ouId);
    if (!targetRow) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Selected organization unit could not be found."
      );
    }
    assertOuScope(ctx, targetRow.ouMaterializedPath);

    const renameEval = renameOrgUnitInTree(
      mapDbUnitsToSetupUnits(activeRows),
      input.ouId,
      input.name
    );
    if (!renameEval.ok) {
      throw new ModuleError(422, renameEval.code, renameEval.message);
    }

    const oldById = new Map(activeRows.map((row) => [row.ouId, row]));
    const changedUnits = renameEval.units.filter((u) => {
      const prev = oldById.get(u.ou_id);
      return (
        prev &&
        (prev.ouName !== u.ou_name ||
          prev.ouSlug !== u.ou_slug ||
          prev.ouMaterializedPath !== u.ou_materialized_path)
      );
    });

    // Two-pass path update avoids intermediate unique-index collisions during cascade
    const stagingToken = randomUUID().slice(0, 8);
    for (const unit of changedUnits) {
      await tx
        .update(orgUnits)
        .set({
          ouMaterializedPath: `/__tmp_${stagingToken}/${unit.ou_id}/`,
        })
        .where(eq(orgUnits.ouId, unit.ou_id));
    }

    for (const unit of changedUnits) {
      await tx
        .update(orgUnits)
        .set({
          ouName: unit.ou_name,
          ouSlug: unit.ou_slug,
          ouMaterializedPath: unit.ou_materialized_path,
          ouDepth: unit.ou_depth,
          ouUpdatedAt: sql`now()`,
        })
        .where(eq(orgUnits.ouId, unit.ou_id));
    }

    const updated = renameEval.affectedUnit;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ORG_UNIT_RENAMED",
      entityTable: "org_units",
      entityId: updated.ou_id,
      ouId: updated.ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ou_name: targetRow.ouName,
        ou_materialized_path: targetRow.ouMaterializedPath,
      },
      afterJson: {
        ou_name: updated.ou_name,
        ou_materialized_path: updated.ou_materialized_path,
        cascaded_units: changedUnits.length,
        summary: `Renamed organization unit "${targetRow.ouName}" to "${updated.ou_name}" (${updated.ou_materialized_path}).`,
      },
    });

    return {
      ok: true as const,
      ouId: updated.ou_id,
      materializedPath: updated.ou_materialized_path,
      message: renameEval.message,
    };
  });
}

/**
 * Archives a leaf organization unit, blocking root protection, active children,
 * and active employees (`409_OU_HAS_ACTIVE_EMPLOYEES`).
 */
export async function archiveOrgUnit(
  ctx: VerifiedSessionContext,
  ouId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly ouId: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  if (!ctx.capabilities.has("org.units.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks org.units.manage capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [activeUnits, empRows] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
    ]);

    const target = activeUnits.find((u) => u.ouId === ouId);
    if (!target) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Selected organization unit could not be found."
      );
    }
    assertOuScope(ctx, target.ouMaterializedPath);

    const guard = canArchiveOrgUnit(
      mapDbUnitsToSetupUnits(activeUnits),
      mapDbEmployeesToGovernance(empRows),
      ouId
    );
    if (!guard.ok) {
      throw new ModuleError(guard.httpStatus, guard.code, guard.message);
    }

    const archivedPath = `${target.ouMaterializedPath}~archived-${target.ouId.slice(0, 8)}`;

    await tx
      .update(orgUnits)
      .set({
        ouArchivedAt: sql`now()`,
        ouMaterializedPath: archivedPath,
        ouUpdatedAt: sql`now()`,
      })
      .where(eq(orgUnits.ouId, target.ouId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ORG_UNIT_ARCHIVED",
      entityTable: "org_units",
      entityId: target.ouId,
      ouId: target.ouId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ou_name: target.ouName,
        ou_materialized_path: target.ouMaterializedPath,
        ou_archived_at: null,
      },
      afterJson: {
        ou_archived_at: new Date().toISOString(),
        summary: guard.message,
      },
    });

    return {
      ok: true as const,
      ouId: target.ouId,
      message: guard.message,
    };
  });
}

/**
 * Executes Governance actions (`CREATE_GROUP`, `ASSIGN_SCOPE`, `REVOKE_SCOPE`,
 * `PROMOTE_OWNER`, `DEMOTE_OWNER`, `UPDATE_EMAIL_POLICY`).
 */
export async function executeGovernanceAction(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof governanceActionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly id?: string; readonly message: string }> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  requireAal2(ctx);

  switch (input.action) {
    case "CREATE_GROUP": {
      if (!ctx.capabilities.has("governance.groups.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks governance.groups.manage.`
        );
      }
      if (!ctx.entitlements!.canUseCustomGroups) {
        throw new ModuleError(
          403,
          "403_ENTITLEMENT_REQUIRED",
          "403 Forbidden: Custom permission groups are not enabled in organization_entitlements."
        );
      }

      assertPrivilegeCeiling(ctx, input.rank);

      const normalizedCode = normalizeGroupCode(input.code);
      if (normalizedCode.length < 2) {
        throw new ModuleError(
          422,
          "422_INVALID_GROUP_CODE",
          "Enter a valid alphanumeric security group code."
        );
      }

      const filteredCapabilities = Array.from(
        new Set(
          input.capabilities.filter((cap) => VALID_CAPABILITY_KEYS.has(cap))
        )
      );
      if (filteredCapabilities.length === 0) {
        throw new ModuleError(
          422,
          "422_CAPABILITIES_REQUIRED",
          "Select at least one valid capability for the custom security group."
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [duplicate] = await tx
          .select({ grpId: permissionGroups.grpId })
          .from(permissionGroups)
          .where(
            and(
              eq(permissionGroups.grpOrgId, orgId),
              eq(permissionGroups.grpCode, normalizedCode)
            )
          )
          .limit(1);

        if (duplicate) {
          throw new ModuleError(
            409,
            "409_DUPLICATE_GROUP_CODE",
            `409 Conflict: Permission group code "${normalizedCode}" already exists.`
          );
        }

        const [created] = await tx
          .insert(permissionGroups)
          .values({
            grpOrgId: orgId,
            grpCode: normalizedCode,
            grpName: input.name.trim(),
            grpDescription: input.description.trim(),
            grpPrivilegeRank: input.rank,
            grpIsSystem: false,
            grpCapabilitiesJson: filteredCapabilities,
          })
          .returning();

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "PERMISSION_GROUP_CREATED",
          entityTable: "permission_groups",
          entityId: created.grpId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: null,
          afterJson: {
            grp_code: created.grpCode,
            grp_privilege_rank: created.grpPrivilegeRank,
            capability_count: filteredCapabilities.length,
            summary: `Created custom permission group "${created.grpName}" (${created.grpCode}, rank ${created.grpPrivilegeRank}).`,
          },
        });

        return {
          ok: true as const,
          id: created.grpId,
          message: `Created custom security group "${created.grpName}" (${created.grpCode}, rank ${created.grpPrivilegeRank}).`,
        };
      });
    }

    case "ASSIGN_SCOPE": {
      if (!ctx.capabilities.has("governance.scopes.delegate")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks governance.scopes.delegate.`
        );
      }

      assertNotSelfApproval(ctx, input.targetMemId);

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [[targetMember], [targetGroup], [targetUnit]] = await Promise.all(
          [
            tx
              .select()
              .from(organizationMemberships)
              .where(
                and(
                  eq(organizationMemberships.memOrgId, orgId),
                  eq(organizationMemberships.memId, input.targetMemId)
                )
              )
              .limit(1),
            tx
              .select()
              .from(permissionGroups)
              .where(
                and(
                  eq(permissionGroups.grpOrgId, orgId),
                  eq(permissionGroups.grpId, input.grpId)
                )
              )
              .limit(1),
            tx
              .select()
              .from(orgUnits)
              .where(
                and(
                  eq(orgUnits.ouOrgId, orgId),
                  eq(orgUnits.ouId, input.ouId),
                  isNull(orgUnits.ouArchivedAt)
                )
              )
              .limit(1),
          ]
        );

        if (!targetMember || targetMember.memStatus !== "ACTIVE") {
          throw new ModuleError(
            404,
            "404_MEMBERSHIP_NOT_FOUND",
            "Target active membership could not be found."
          );
        }
        if (!targetGroup) {
          throw new ModuleError(
            404,
            "404_GROUP_NOT_FOUND",
            "Selected security group could not be found."
          );
        }
        if (!targetUnit) {
          throw new ModuleError(
            404,
            "404_OU_NOT_FOUND",
            "Selected organization unit could not be found."
          );
        }

        assertPrivilegeCeiling(
          ctx,
          targetGroup.grpPrivilegeRank,
          targetUnit.ouMaterializedPath
        );

        const [created] = await tx
          .insert(membershipGroupScopes)
          .values({
            mgsOrgId: orgId,
            mgsMemId: targetMember.memId,
            mgsGrpId: targetGroup.grpId,
            mgsScopeType: "ASSIGNED_OU",
            mgsOuId: targetUnit.ouId,
            mgsIncludeChildren: input.includeChildren,
            mgsGrantedByMemId: memId,
          })
          .returning();

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "DELEGATED_SCOPE_ASSIGNED",
          entityTable: "membership_group_scopes",
          entityId: created.mgsId,
          ouId: targetUnit.ouId,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: null,
          afterJson: {
            mgs_mem_id: targetMember.memId,
            grp_code: targetGroup.grpCode,
            ou_path: targetUnit.ouMaterializedPath,
            mgs_include_children: input.includeChildren,
            summary: `Delegated ${targetGroup.grpCode} scope on ${targetUnit.ouMaterializedPath} (${input.includeChildren ? "+ children" : "unit only"}).`,
          },
        });

        return {
          ok: true as const,
          id: created.mgsId,
          message: `Delegated ${targetGroup.grpName} scope on ${targetUnit.ouName} (${targetUnit.ouMaterializedPath}).`,
        };
      });
    }

    case "REVOKE_SCOPE": {
      if (!ctx.capabilities.has("governance.scopes.delegate")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks governance.scopes.delegate.`
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [scopeRow] = await tx
          .select()
          .from(membershipGroupScopes)
          .where(
            and(
              eq(membershipGroupScopes.mgsOrgId, orgId),
              eq(membershipGroupScopes.mgsId, input.mgsId)
            )
          )
          .limit(1);

        if (!scopeRow) {
          throw new ModuleError(
            404,
            "404_SCOPE_NOT_FOUND",
            "Delegated scope assignment could not be found."
          );
        }

        assertNotSelfApproval(ctx, scopeRow.mgsMemId);

        const [scopeGroup] = await tx
          .select({ grpPrivilegeRank: permissionGroups.grpPrivilegeRank })
          .from(permissionGroups)
          .where(eq(permissionGroups.grpId, scopeRow.mgsGrpId))
          .limit(1);

        if (scopeGroup) {
          assertPrivilegeCeiling(ctx, scopeGroup.grpPrivilegeRank);
        }

        await tx
          .delete(membershipGroupScopes)
          .where(eq(membershipGroupScopes.mgsId, scopeRow.mgsId));

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "DELEGATED_SCOPE_REVOKED",
          entityTable: "membership_group_scopes",
          entityId: scopeRow.mgsId,
          ouId: scopeRow.mgsOuId,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: {
            mgs_mem_id: scopeRow.mgsMemId,
            mgs_grp_id: scopeRow.mgsGrpId,
            mgs_scope_type: scopeRow.mgsScopeType,
          },
          afterJson: {
            revoked: true,
            summary: `Revoked delegated scope assignment ${scopeRow.mgsId}.`,
          },
        });

        return {
          ok: true as const,
          id: scopeRow.mgsId,
          message: "Revoked delegated scope assignment.",
        };
      });
    }

    case "PROMOTE_OWNER": {
      if (!ctx.isOwner || !ctx.capabilities.has("governance.owners.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may promote a co-owner."
        );
      }
      requireFreshReauth(ctx);

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [[targetMember], [ownerGroup]] = await Promise.all([
          tx
            .select()
            .from(organizationMemberships)
            .where(
              and(
                eq(organizationMemberships.memOrgId, orgId),
                eq(organizationMemberships.memId, input.targetMemId)
              )
            )
            .limit(1),
          tx
            .select()
            .from(permissionGroups)
            .where(
              and(
                eq(permissionGroups.grpOrgId, orgId),
                eq(permissionGroups.grpCode, "ORG_OWNER")
              )
            )
            .limit(1),
        ]);

        if (!targetMember || targetMember.memStatus !== "ACTIVE") {
          throw new ModuleError(
            404,
            "404_MEMBERSHIP_NOT_FOUND",
            "Target active membership could not be found."
          );
        }
        if (!ownerGroup) {
          throw new ModuleError(
            500,
            "500_OWNER_GROUP_MISSING",
            "ORG_OWNER permission group is missing for this organization."
          );
        }

        await tx
          .update(organizationMemberships)
          .set({
            memBaseAccessLevel: "ORG_OWNER",
            memPrimaryGrpId: ownerGroup.grpId,
            memUpdatedAt: sql`now()`,
          })
          .where(eq(organizationMemberships.memId, targetMember.memId));

        await tx.insert(membershipGroupScopes).values({
          mgsOrgId: orgId,
          mgsMemId: targetMember.memId,
          mgsGrpId: ownerGroup.grpId,
          mgsScopeType: "ALL",
          mgsOuId: null,
          mgsIncludeChildren: true,
          mgsGrantedByMemId: memId,
        });

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ORG_OWNER_PROMOTED",
          entityTable: "organization_memberships",
          entityId: targetMember.memId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: {
            mem_base_access_level: targetMember.memBaseAccessLevel,
          },
          afterJson: {
            mem_base_access_level: "ORG_OWNER",
            summary: `Promoted membership ${targetMember.memId} to active co-owner (ORG_OWNER).`,
          },
        });

        return {
          ok: true as const,
          id: targetMember.memId,
          message:
            "Promoted member to co-owner (ORG_OWNER) with tenant-wide governance scope.",
        };
      });
    }

    case "DEMOTE_OWNER": {
      if (!ctx.isOwner || !ctx.capabilities.has("governance.owners.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may demote an owner."
        );
      }
      requireFreshReauth(ctx);

      const fallbackCode = input.fallbackGrpCode ?? "PEOPLE_ADMIN";

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [allMemberships, allGroups] = await Promise.all([
          tx
            .select()
            .from(organizationMemberships)
            .where(eq(organizationMemberships.memOrgId, orgId)),
          tx
            .select()
            .from(permissionGroups)
            .where(eq(permissionGroups.grpOrgId, orgId)),
        ]);

        const groupById = new Map(allGroups.map((g) => [g.grpId, g]));
        const fallbackGroup =
          allGroups.find((g) => g.grpCode === fallbackCode) ??
          allGroups.find((g) => g.grpCode === "PEOPLE_ADMIN") ??
          allGroups.find((g) => g.grpCode === "EMPLOYEE");

        if (!fallbackGroup) {
          throw new ModuleError(
            404,
            "404_GROUP_NOT_FOUND",
            "Fallback security group could not be found."
          );
        }

        const govMemberships: GovernanceMembershipLike[] = allMemberships.map(
          (m) => ({
            mem_id: m.memId,
            mem_status: m.memStatus === "ACTIVE" ? "ACTIVE" : "TERMINATED",
            mem_primary_grp_code:
              (m.memPrimaryGrpId && groupById.get(m.memPrimaryGrpId)?.grpCode) ||
              m.memBaseAccessLevel,
            mem_is_org_owner: m.memBaseAccessLevel === "ORG_OWNER",
          })
        );

        const guard = canRemoveOrDemoteOwner(govMemberships, input.targetMemId);
        if (!guard.ok) {
          throw new ModuleError(guard.httpStatus, guard.code, guard.message);
        }

        const targetMember = allMemberships.find(
          (m) => m.memId === input.targetMemId
        )!;
        const nextLevel =
          fallbackGroup.grpCode === "EMPLOYEE"
            ? ("EMPLOYEE" as const)
            : fallbackGroup.grpCode === "PEOPLE_MANAGER"
              ? ("PEOPLE_MANAGER" as const)
              : ("PEOPLE_ADMIN" as const);

        await tx
          .update(organizationMemberships)
          .set({
            memBaseAccessLevel: nextLevel,
            memPrimaryGrpId: fallbackGroup.grpId,
            memUpdatedAt: sql`now()`,
          })
          .where(eq(organizationMemberships.memId, targetMember.memId));

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ORG_OWNER_DEMOTED",
          entityTable: "organization_memberships",
          entityId: targetMember.memId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: {
            mem_base_access_level: targetMember.memBaseAccessLevel,
          },
          afterJson: {
            mem_base_access_level: nextLevel,
            fallback_group: fallbackGroup.grpCode,
            summary: `Demoted owner ${targetMember.memId} to ${fallbackGroup.grpCode}. ${guard.remainingActiveOwners} active ORG_OWNER remaining.`,
          },
        });

        return {
          ok: true as const,
          id: targetMember.memId,
          message: guard.message,
        };
      });
    }

    case "UPDATE_EMAIL_POLICY": {
      if (!ctx.isOwner || !ctx.capabilities.has("governance.owners.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          "403 Forbidden (403_CAPABILITY_REQUIRED): Only an active ORG_OWNER may update organization email policy."
        );
      }

      const trimmedHost = input.dmn_hostname.trim().toLowerCase();

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [existingOrg] = await tx
          .select()
          .from(organizations)
          .where(eq(organizations.orgId, orgId))
          .limit(1);

        if (!existingOrg) {
          throw new ModuleError(404, "404_ORG_NOT_FOUND", "Organization not found.");
        }

        if (input.pol_email_mode === "CORPORATE_DOMAIN_ONLY") {
          if (!ctx.entitlements!.canUseCorporateDomainLock) {
            throw new ModuleError(
              403,
              "403_ENTITLEMENT_REQUIRED",
              "403 Forbidden: Corporate domain lock is not enabled in organization_entitlements."
            );
          }
          const check = validateCorporateDomain(trimmedHost);
          if (!check.valid) {
            throw new ModuleError(422, check.reasonCode, check.message);
          }

          const [verifiedDomain] = await tx
            .select()
            .from(organizationDomains)
            .where(
              and(
                eq(organizationDomains.dmnOrgId, orgId),
                eq(organizationDomains.dmnHostname, check.normalizedHostname)
              )
            )
            .limit(1);

          if (!verifiedDomain || !verifiedDomain.dmnIsVerified) {
            throw new ModuleError(
              422,
              "422_DOMAIN_VERIFICATION_REQUIRED",
              `Complete DNS TXT verification for _verification.${check.normalizedHostname} before activating CORPORATE_DOMAIN_ONLY mode.`
            );
          }
        }

        await tx
          .update(organizations)
          .set({
            orgEmailPolicy: input.pol_email_mode,
            orgUpdatedAt: sql`now()`,
          })
          .where(eq(organizations.orgId, orgId));

        await tx
          .update(organizationMemberships)
          .set({
            memIdleTimeoutMins: input.pol_idle_timeout_minutes,
            memUpdatedAt: sql`now()`,
          })
          .where(
            and(
              eq(organizationMemberships.memOrgId, orgId),
              eq(organizationMemberships.memStatus, "ACTIVE")
            )
          );

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "EMAIL_SECURITY_POLICY_UPDATED",
          entityTable: "organizations",
          entityId: orgId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: { org_email_policy: existingOrg.orgEmailPolicy },
          afterJson: {
            org_email_policy: input.pol_email_mode,
            idle_timeout_mins: input.pol_idle_timeout_minutes,
            summary: `Updated organization email security policy to ${input.pol_email_mode} (${input.pol_idle_timeout_minutes}m idle timeout).`,
          },
        });

        return {
          ok: true as const,
          message: `Saved email security policy (${input.pol_email_mode}, ${input.pol_idle_timeout_minutes}m idle timeout).`,
        };
      });
    }
  }
}

/**
 * Executes Roster & Path B operations: Direct Add, Transactional Bulk CSV Import,
 * Manager Reassignment (cycle-checked), Attendance Tracked Toggle, and Atomic
 * 4-Step Executive/Staff Offboarding Kill Switch.
 */
export interface AtomicOffboardingKillSwitchResult {
  readonly empId: string;
  readonly empCode: string;
  readonly empLegalFullName: string;
  readonly empOuId: string;
  readonly separatedDateIso: string;
  readonly sessionsRevokedCount: number;
  readonly reparentedCount: number;
  readonly retentionRecalculatedCount: number;
}

/**
 * Shared atomic 4-step offboarding kill switch executed strictly inside the
 * caller's active `withTenantContext(orgId, ...)` transaction:
 * 1. Re-parent active direct reports (`detectReportingCycle` + successor check)
 * 2. Enforce Multi-Owner Continuity (`canRemoveOrDemoteOwner` + `trg_protect_last_org_owner`)
 *    and revoke `membership_group_scopes`
 * 3. Delete 100% of active `sessions` for target user atomically
 * 4. Soft-deactivate `employees` (`TERMINATED` + `emp_separated_at = now()`)
 *    and recalculate 4-tier `employee_documents.doc_retention_until`
 */
export interface ScimKillSwitchActor {
  readonly scmId: string;
  readonly scmName: string;
}

export async function executeAtomicOffboardingKillSwitchInTx(
  tx: LoombraceTx,
  params: {
    readonly ctx?: VerifiedSessionContext;
    readonly scimActor?: ScimKillSwitchActor;
    readonly orgId: string;
    readonly memId?: string | null;
    readonly empId: string;
    readonly replacementManagerEmpId: string | null;
    readonly requestMeta: TrustedRequestMeta;
    readonly selfBlockCode?:
      | "403_SELF_OFFBOARD_BLOCKED"
      | "403_SELF_APPROVAL_BLOCKED";
    readonly skipEntitlementCheck?: boolean;
  }
): Promise<AtomicOffboardingKillSwitchResult> {
  const {
    ctx,
    scimActor,
    orgId,
    memId = null,
    empId,
    replacementManagerEmpId,
    requestMeta,
    selfBlockCode = "403_SELF_OFFBOARD_BLOCKED",
    skipEntitlementCheck = false,
  } = params;

  if (!scimActor) {
    if (!ctx) {
      throw new AuthzError(
        401,
        "401_UNAUTHENTICATED",
        "Authenticated session context is required for offboarding."
      );
    }
    if (!ctx.capabilities.has("offboarding.revoke.execute")) {
      throw new AuthzError(
        403,
        "403_CAPABILITY_REQUIRED",
        `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks offboarding.revoke.execute.`
      );
    }
    if (ctx.employee?.empId === empId) {
      throw new ModuleError(
        403,
        selfBlockCode,
        `403 Forbidden (${selfBlockCode}): You cannot execute offboarding against your own account.`
      );
    }
  }

  if (!skipEntitlementCheck) {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: scimActor ? null : (ctx?.user.id ?? null),
      requestMeta,
    });
  }

  const [allEmployees, allUnits, allMemberships, allGroups] =
    await Promise.all([
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
      tx.select().from(orgUnits).where(eq(orgUnits.ouOrgId, orgId)),
      tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memOrgId, orgId)),
      tx
        .select()
        .from(permissionGroups)
        .where(eq(permissionGroups.grpOrgId, orgId)),
    ]);

  const targetEmp = allEmployees.find((e) => e.empId === empId);
  if (!targetEmp) {
    throw new ModuleError(
      404,
      "404_EMPLOYEE_NOT_FOUND",
      "Target employee could not be found."
    );
  }
  if (targetEmp.empLifecycleStatus === "TERMINATED") {
    throw new ModuleError(
      409,
      "409_ALREADY_TERMINATED",
      `${targetEmp.empLegalFullName} is already offboarded.`
    );
  }

  const targetUnit = allUnits.find((u) => u.ouId === targetEmp.empOuId);
  if (!scimActor && ctx && targetUnit) {
    assertOuScope(ctx, targetUnit.ouMaterializedPath);
  }

  const groupById = new Map(allGroups.map((g) => [g.grpId, g]));
  const targetMembership = targetEmp.empMemId
    ? allMemberships.find((m) => m.memId === targetEmp.empMemId)
    : undefined;
  const targetGroup = targetMembership?.memPrimaryGrpId
    ? groupById.get(targetMembership.memPrimaryGrpId)
    : undefined;
  const targetRank = targetGroup?.grpPrivilegeRank ?? 20;

  if (scimActor) {
    if (
      targetMembership?.memBaseAccessLevel === "ORG_OWNER" ||
      targetRank >= 100
    ) {
      throw new ModuleError(
        403,
        "403_SCIM_OWNER_DEPROVISION_FORBIDDEN",
        "403 Forbidden (403_SCIM_OWNER_DEPROVISION_FORBIDDEN): SCIM directory sync cannot deprovision an ORG_OWNER account."
      );
    }
  } else if (ctx && targetMembership) {
    assertNotSelfApproval(ctx, targetMembership.memId);
    assertPrivilegeCeiling(ctx, targetRank);

    const isPrivilegedTarget =
      targetMembership.memBaseAccessLevel === "ORG_OWNER" ||
      targetMembership.memBaseAccessLevel === "PEOPLE_ADMIN" ||
      targetMembership.memBaseAccessLevel === "PEOPLE_MANAGER" ||
      targetRank >= 50;

    if (isPrivilegedTarget) {
      requireFreshReauth(ctx);
    }
  }

  // STEP 1: Re-parent active direct reports
  const activeDirectReports = allEmployees.filter(
    (e) =>
      e.empReportsToEmpId === targetEmp.empId &&
      e.empLifecycleStatus !== "TERMINATED"
  );

  let reparentedCount = 0;
  if (activeDirectReports.length > 0) {
    let effectiveReplacementManagerEmpId = replacementManagerEmpId;

    if (!effectiveReplacementManagerEmpId && scimActor) {
      const candidateFallbackId = targetEmp.empReportsToEmpId;
      const fallbackEmp = candidateFallbackId
        ? allEmployees.find(
            (e) =>
              e.empId === candidateFallbackId &&
              e.empLifecycleStatus !== "TERMINATED" &&
              e.empId !== targetEmp.empId
          )
        : undefined;
      effectiveReplacementManagerEmpId = fallbackEmp?.empId ?? null;
    }

    if (!effectiveReplacementManagerEmpId && !scimActor) {
      throw new ModuleError(
        422,
        "422_REPLACEMENT_MANAGER_REQUIRED",
        `Select a replacement manager to re-parent ${activeDirectReports.length} active direct report(s) before offboarding ${targetEmp.empLegalFullName}.`
      );
    }

    if (effectiveReplacementManagerEmpId === targetEmp.empId) {
      throw new ModuleError(
        422,
        "422_REPORTING_CYCLE",
        "Replacement manager cannot be the departing employee."
      );
    }

    if (effectiveReplacementManagerEmpId) {
      const govEmployees = mapDbEmployeesToGovernance(allEmployees);
      for (const report of activeDirectReports) {
        const cycleCheck = detectReportingCycle(
          govEmployees,
          report.empId,
          effectiveReplacementManagerEmpId
        );
        if (!cycleCheck.ok) {
          throw new ModuleError(
            cycleCheck.httpStatus,
            cycleCheck.code,
            cycleCheck.message
          );
        }
      }
    }

    await tx
      .update(employees)
      .set({
        empReportsToEmpId: effectiveReplacementManagerEmpId,
        empUpdatedAt: sql`now()`,
      })
      .where(
        inArray(
          employees.empId,
          activeDirectReports.map((r) => r.empId)
        )
      );
    reparentedCount = activeDirectReports.length;
  }

  // STEP 2: Enforce Multi-Owner Continuity & revoke scopes/membership
  let sessionsRevokedCount = 0;
  if (targetMembership) {
    const govMemberships: GovernanceMembershipLike[] = allMemberships.map(
      (m) => ({
        mem_id: m.memId,
        mem_status: m.memStatus === "ACTIVE" ? "ACTIVE" : "TERMINATED",
        mem_primary_grp_code:
          (m.memPrimaryGrpId && groupById.get(m.memPrimaryGrpId)?.grpCode) ||
          m.memBaseAccessLevel,
        mem_is_org_owner: m.memBaseAccessLevel === "ORG_OWNER",
      })
    );

    const ownerGuard = canRemoveOrDemoteOwner(
      govMemberships,
      targetMembership.memId
    );
    if (!ownerGuard.ok) {
      throw new ModuleError(
        ownerGuard.httpStatus,
        ownerGuard.code,
        ownerGuard.message
      );
    }

    // Also protected at PostgreSQL trigger level (`trg_protect_last_org_owner`)
    await tx
      .update(organizationMemberships)
      .set({
        memStatus: "TERMINATED",
        memTerminatedAt: sql`now()`,
        memUpdatedAt: sql`now()`,
      })
      .where(eq(organizationMemberships.memId, targetMembership.memId));

    await tx
      .delete(membershipGroupScopes)
      .where(eq(membershipGroupScopes.mgsMemId, targetMembership.memId));

    // STEP 3: Delete 100% of active sessions for target user atomically
    const deletedSessions = await tx
      .delete(sessions)
      .where(eq(sessions.userId, targetMembership.memUsrId))
      .returning({ id: sessions.id });
    sessionsRevokedCount = deletedSessions.length;
  }

  // STEP 4: Set TERMINATED + emp_separated_at = now() & recalculate 4-tier retention clocks
  const [updatedEmp] = await tx
    .update(employees)
    .set({
      empLifecycleStatus: "TERMINATED",
      empSeparatedAt: sql`now()`,
      empIsAttendanceTracked: false,
      empUpdatedAt: sql`now()`,
    })
    .where(eq(employees.empId, targetEmp.empId))
    .returning({
      empSeparatedAt: employees.empSeparatedAt,
    });

  const separatedDateIso = (updatedEmp?.empSeparatedAt ?? new Date())
    .toISOString()
    .slice(0, 10);

  const nonDisposedDocs = await tx
    .select({
      docId: employeeDocuments.docId,
      docRetentionClass: employeeDocuments.docRetentionClass,
    })
    .from(employeeDocuments)
    .where(
      and(
        eq(employeeDocuments.docOrgId, orgId),
        eq(employeeDocuments.docEmpId, targetEmp.empId),
        ne(employeeDocuments.docStatus, "DISPOSED")
      )
    );

  for (const doc of nonDisposedDocs) {
    const recalculatedUntil = computeStatutoryRetentionUntil(
      doc.docRetentionClass,
      separatedDateIso
    );
    await tx
      .update(employeeDocuments)
      .set({
        docRetentionUntil: recalculatedUntil,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));
  }

  await writeAuditLog(tx, {
    orgId,
    actorUsrId: scimActor ? null : (ctx?.user.id ?? null),
    actorMemId: scimActor ? null : memId,
    actorType: scimActor ? "SYSTEM" : "HUMAN",
    action: scimActor
      ? "SCIM_USER_DEPROVISIONED"
      : "STAFF_OFFBOARDED_KILL_SWITCH",
    entityTable: "employees",
    entityId: targetEmp.empId,
    ouId: targetEmp.empOuId,
    outcome: "ALLOWED",
    requestMeta,
    beforeJson: {
      emp_lifecycle_status: targetEmp.empLifecycleStatus,
      mem_status: targetMembership?.memStatus ?? null,
    },
    afterJson: {
      emp_lifecycle_status: "TERMINATED",
      emp_separated_at: separatedDateIso,
      reparented_direct_reports: reparentedCount,
      sessions_revoked_count: sessionsRevokedCount,
      retention_clocks_recalculated: nonDisposedDocs.length,
      ...(scimActor
        ? {
            scm_id: scimActor.scmId,
            scm_name: scimActor.scmName,
            summary: `SCIM directory sync (${scimActor.scmName}) deprovisioned ${targetEmp.empLegalFullName} (${targetEmp.empCode}): re-parented ${reparentedCount} report(s), revoked ${sessionsRevokedCount} session(s), recalculated ${nonDisposedDocs.length} retention clock(s).`,
          }
        : {
            summary: `Executed atomic 4-step offboarding for ${targetEmp.empLegalFullName} (${targetEmp.empCode}): re-parented ${reparentedCount} report(s), revoked ${sessionsRevokedCount} session(s), recalculated ${nonDisposedDocs.length} retention clock(s).`,
          }),
    },
  });

  // Also touch users.updatedAt if membership existed for audit consistency
  if (targetMembership) {
    await tx
      .update(users)
      .set({ updatedAt: sql`now()` })
      .where(eq(users.id, targetMembership.memUsrId));
  }

  return {
    empId: targetEmp.empId,
    empCode: targetEmp.empCode,
    empLegalFullName: targetEmp.empLegalFullName,
    empOuId: targetEmp.empOuId,
    separatedDateIso,
    sessionsRevokedCount,
    reparentedCount,
    retentionRecalculatedCount: nonDisposedDocs.length,
  };
}

export async function executeRosterAction(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof rosterActionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly id?: string;
  readonly committedCount?: number;
  readonly validation?: BulkCsvValidationResult;
  readonly sessionsRevokedCount?: number;
  readonly reparentedCount?: number;
  readonly retentionRecalculatedCount?: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantIdentityContext(ctx);
  requireAal2(ctx);

  switch (input.action) {
    case "ADD_EMPLOYEE": {
      if (!ctx.capabilities.has("roster.staff.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks roster.staff.manage.`
        );
      }

      const normalizedEmail = input.emp_email.trim().toLowerCase();
      if (!isValidEmailSyntax(normalizedEmail)) {
        throw new ModuleError(
          422,
          "422_INVALID_EMAIL",
          "Provide a valid individual work email address."
        );
      }
      if (isSharedMailboxEmail(normalizedEmail)) {
        throw new ModuleError(
          422,
          "422_SHARED_MAILBOX_BLOCKED",
          "Shared or role-based mailboxes cannot be assigned to an employee record."
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [unitRows, empRows, domainRows] = await Promise.all([
          tx
            .select()
            .from(orgUnits)
            .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
          tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
          tx
            .select()
            .from(organizationDomains)
            .where(
              and(
                eq(organizationDomains.dmnOrgId, orgId),
                eq(organizationDomains.dmnIsVerified, true)
              )
            ),
        ]);

        const targetOu = unitRows.find((u) => u.ouId === input.emp_ou_id);
        if (!targetOu) {
          throw new ModuleError(
            404,
            "404_OU_NOT_FOUND",
            "Selected organization unit could not be found."
          );
        }
        assertOuScope(ctx, targetOu.ouMaterializedPath);

        const activeCount = empRows.filter(
          (e) => e.empLifecycleStatus === "ACTIVE"
        ).length;
        if (activeCount >= ctx.entitlements!.maxActiveEmployees) {
          throw new ModuleError(
            409,
            "409_SEAT_CAP_EXCEEDED",
            `409 Conflict: Active employee seat limit (${ctx.entitlements!.maxActiveEmployees}) reached.`
          );
        }

        if (ctx.activeOrg!.orgEmailPolicy === "CORPORATE_DOMAIN_ONLY") {
          const emailDomain = extractEmailDomain(normalizedEmail);
          const allowedDomains = new Set(
            domainRows.map((d) => d.dmnHostname.toLowerCase())
          );
          if (!allowedDomains.has(emailDomain)) {
            throw new ModuleError(
              422,
              "422_CORPORATE_DOMAIN_REQUIRED",
              `Work email must match a verified corporate domain (${Array.from(allowedDomains).join(", ") || "none verified"}).`
            );
          }
        }

        const trimmedCode = input.emp_code.trim();
        if (
          empRows.some(
            (e) => e.empCode.toLowerCase() === trimmedCode.toLowerCase()
          )
        ) {
          throw new ModuleError(
            409,
            "409_DUPLICATE_EMP_CODE",
            `409 Conflict: Employee code "${trimmedCode}" already exists.`
          );
        }

        if (
          empRows.some(
            (e) =>
              (e.empWorkEmail ?? "").toLowerCase() === normalizedEmail ||
              (e.empPersonalEmail ?? "").toLowerCase() === normalizedEmail
          )
        ) {
          throw new ModuleError(
            409,
            "409_DUPLICATE_EMAIL",
            `409 Conflict: Email "${normalizedEmail}" is already assigned in the roster.`
          );
        }

        const provisionalEmpId = randomUUID();
        if (input.emp_reports_to_emp_id) {
          const cycleCheck = detectReportingCycle(
            mapDbEmployeesToGovernance(empRows),
            provisionalEmpId,
            input.emp_reports_to_emp_id
          );
          if (!cycleCheck.ok) {
            throw new ModuleError(
              cycleCheck.httpStatus,
              cycleCheck.code,
              cycleCheck.message
            );
          }
        }

        const [inserted] = await tx
          .insert(employees)
          .values({
            empId: provisionalEmpId,
            empOrgId: orgId,
            empOuId: targetOu.ouId,
            empReportsToEmpId: input.emp_reports_to_emp_id,
            empCode: trimmedCode,
            empLegalFullName: input.emp_legal_full_name.trim(),
            empJobTitle: input.emp_job_title.trim(),
            empWorkEmail: normalizedEmail,
            empJurisdiction: ctx.activeOrg!.orgJurisdiction,
            empWorkTimezone:
              targetOu.ouDefaultTimezone ?? ctx.activeOrg!.orgDefaultTimezone,
            empEmploymentType: input.emp_employment_type,
            empLifecycleStatus: "ACTIVE",
            empIsAttendanceTracked: input.is_attendance_tracked,
            empActualStartDate: new Date().toISOString().slice(0, 10),
          })
          .returning();

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ROSTER_EMPLOYEE_ADDED",
          entityTable: "employees",
          entityId: inserted.empId,
          ouId: targetOu.ouId,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: null,
          afterJson: {
            emp_code: inserted.empCode,
            emp_ou_id: targetOu.ouId,
            emp_employment_type: inserted.empEmploymentType,
            summary: `Added ${inserted.empLegalFullName} (${inserted.empCode}) to ${targetOu.ouName}.`,
          },
        });

        await evaluateTrialActivationMilestone(
          tx,
          orgId,
          ctx.user.id,
          "STAFF_ONBOARDED_2_PLUS",
          requestMeta
        );

        return {
          ok: true as const,
          id: inserted.empId,
          message: `Added ${inserted.empLegalFullName} (${inserted.empCode}) to ${targetOu.ouName}.`,
        };
      });
    }

    case "BULK_CSV_IMPORT": {
      if (!ctx.capabilities.has("roster.csv.import")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks roster.csv.import.`
        );
      }
      if (!ctx.entitlements!.canUseBulkCsv) {
        throw new ModuleError(
          403,
          "403_ENTITLEMENT_REQUIRED",
          "403 Forbidden: Bulk CSV roster import is not enabled in organization_entitlements."
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [unitRows, empRows, domainRows] = await Promise.all([
          tx
            .select()
            .from(orgUnits)
            .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
          tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
          tx
            .select()
            .from(organizationDomains)
            .where(
              and(
                eq(organizationDomains.dmnOrgId, orgId),
                eq(organizationDomains.dmnIsVerified, true)
              )
            ),
        ]);

        const verifiedDomain = domainRows[0]?.dmnHostname ?? "";
        const validation = validateBulkCsvRows(input.csvText, {
          units: mapDbUnitsToSetupUnits(unitRows),
          existingEmployees: mapDbEmployeesToGovernance(empRows),
          emailPolicy: ctx.activeOrg!.orgEmailPolicy,
          verifiedDomain,
        });

        if (!validation.ok) {
          throw new ModuleError(
            422,
            "422_BULK_CSV_VALIDATION_FAILED",
            `Bulk CSV import aborted (0 rows committed): ${validation.errors[0]?.message ?? "Fix validation errors and retry."}`,
            { validation, committedCount: 0 }
          );
        }

        const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
        for (const row of validation.validRows) {
          const targetUnit = unitById.get(row.resolved_ou_id);
          if (!targetUnit) {
            throw new ModuleError(
              422,
              "422_UNKNOWN_ORG_UNIT",
              `Row ${row.rowNumber}: unknown organization unit.`
            );
          }
          assertOuScope(ctx, targetUnit.ouMaterializedPath);
        }

        const activeCount = empRows.filter(
          (e) => e.empLifecycleStatus === "ACTIVE"
        ).length;
        if (
          activeCount + validation.validRows.length >
          ctx.entitlements!.maxActiveEmployees
        ) {
          throw new ModuleError(
            409,
            "409_SEAT_CAP_EXCEEDED",
            `409 Conflict: Importing ${validation.validRows.length} staff would exceed active employee seat cap (${activeCount}/${ctx.entitlements!.maxActiveEmployees}).`,
            { validation, committedCount: 0 }
          );
        }

        const empIdByCode = new Map<string, string>();
        for (const existing of empRows) {
          empIdByCode.set(existing.empCode.toLowerCase(), existing.empId);
        }

        // Pass 1: assign UUIDs & insert rows with already-existing managers
        const insertedByCode = new Map<string, string>();
        const pendingManagerUpdates: Array<{
          readonly empId: string;
          readonly managerCode: string;
        }> = [];

        for (const row of validation.validRows) {
          const newEmpId = randomUUID();
          const lowerCode = row.employee_code.toLowerCase();
          insertedByCode.set(lowerCode, newEmpId);
          empIdByCode.set(lowerCode, newEmpId);
        }

        const todayIso = new Date().toISOString().slice(0, 10);

        for (const row of validation.validRows) {
          const newEmpId = insertedByCode.get(row.employee_code.toLowerCase())!;
          const targetUnit = unitById.get(row.resolved_ou_id)!;
          const managerCodeLower = row.reports_to_code?.toLowerCase() ?? null;
          const existingMgrId =
            managerCodeLower && !insertedByCode.has(managerCodeLower)
              ? (empIdByCode.get(managerCodeLower) ?? null)
              : null;

          if (managerCodeLower && insertedByCode.has(managerCodeLower)) {
            pendingManagerUpdates.push({
              empId: newEmpId,
              managerCode: managerCodeLower,
            });
          }

          await tx.insert(employees).values({
            empId: newEmpId,
            empOrgId: orgId,
            empOuId: targetUnit.ouId,
            empReportsToEmpId: existingMgrId,
            empCode: row.employee_code,
            empLegalFullName: row.legal_full_name,
            empJobTitle: row.job_title,
            empWorkEmail: row.email,
            empJurisdiction: ctx.activeOrg!.orgJurisdiction,
            empWorkTimezone:
              targetUnit.ouDefaultTimezone ?? ctx.activeOrg!.orgDefaultTimezone,
            empEmploymentType: "REGULAR",
            empLifecycleStatus: "ACTIVE",
            empIsAttendanceTracked: true,
            empActualStartDate: todayIso,
          });
        }

        // Pass 2: link intra-batch manager references atomically
        for (const pending of pendingManagerUpdates) {
          const mgrId = empIdByCode.get(pending.managerCode) ?? null;
          if (mgrId && mgrId !== pending.empId) {
            await tx
              .update(employees)
              .set({ empReportsToEmpId: mgrId, empUpdatedAt: sql`now()` })
              .where(eq(employees.empId, pending.empId));
          }
        }

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ROSTER_BULK_CSV_IMPORTED",
          entityTable: "employees",
          entityId: `csv-batch-${validation.validRows.length}`,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: { active_employee_count: activeCount },
          afterJson: {
            committed_count: validation.validRows.length,
            active_employee_count: activeCount + validation.validRows.length,
            summary: `Committed ${validation.validRows.length} staff rows atomically via Bulk CSV Import.`,
          },
        });

        await evaluateTrialActivationMilestone(
          tx,
          orgId,
          ctx.user.id,
          "STAFF_ONBOARDED_2_PLUS",
          requestMeta
        );

        return {
          ok: true as const,
          committedCount: validation.validRows.length,
          validation,
          message: `Imported ${validation.validRows.length} staff records atomically into PostgreSQL.`,
        };
      });
    }

    case "REASSIGN_MANAGER": {
      if (!ctx.capabilities.has("roster.staff.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks roster.staff.manage.`
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [empRows, unitRows] = await Promise.all([
          tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
          tx.select().from(orgUnits).where(eq(orgUnits.ouOrgId, orgId)),
        ]);

        const target = empRows.find((e) => e.empId === input.empId);
        if (!target) {
          throw new ModuleError(
            404,
            "404_EMPLOYEE_NOT_FOUND",
            "Target employee could not be found."
          );
        }
        const targetUnit = unitRows.find((u) => u.ouId === target.empOuId);
        if (targetUnit) {
          assertOuScope(ctx, targetUnit.ouMaterializedPath);
        }

        const cycleCheck = detectReportingCycle(
          mapDbEmployeesToGovernance(empRows),
          target.empId,
          input.proposedManagerEmpId
        );
        if (!cycleCheck.ok) {
          throw new ModuleError(
            cycleCheck.httpStatus,
            cycleCheck.code,
            cycleCheck.message
          );
        }

        await tx
          .update(employees)
          .set({
            empReportsToEmpId: input.proposedManagerEmpId,
            empUpdatedAt: sql`now()`,
          })
          .where(eq(employees.empId, target.empId));

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ROSTER_MANAGER_REASSIGNED",
          entityTable: "employees",
          entityId: target.empId,
          ouId: target.empOuId,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: { emp_reports_to_emp_id: target.empReportsToEmpId },
          afterJson: {
            emp_reports_to_emp_id: input.proposedManagerEmpId,
            summary: `Updated reporting manager for ${target.empLegalFullName} (${target.empCode}).`,
          },
        });

        return {
          ok: true as const,
          id: target.empId,
          message: `Updated reporting line for ${target.empLegalFullName} (${target.empCode}).`,
        };
      });
    }

    case "TOGGLE_ATTENDANCE_TRACKED": {
      if (!ctx.capabilities.has("roster.staff.manage")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks roster.staff.manage.`
        );
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [target] = await tx
          .select()
          .from(employees)
          .where(
            and(eq(employees.empOrgId, orgId), eq(employees.empId, input.empId))
          )
          .limit(1);

        if (!target) {
          throw new ModuleError(
            404,
            "404_EMPLOYEE_NOT_FOUND",
            "Target employee could not be found."
          );
        }

        const [targetUnit] = await tx
          .select()
          .from(orgUnits)
          .where(eq(orgUnits.ouId, target.empOuId))
          .limit(1);
        if (targetUnit) {
          assertOuScope(ctx, targetUnit.ouMaterializedPath);
        }

        const nextValue = !target.empIsAttendanceTracked;

        await tx
          .update(employees)
          .set({
            empIsAttendanceTracked: nextValue,
            empUpdatedAt: sql`now()`,
          })
          .where(eq(employees.empId, target.empId));

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "ROSTER_ATTENDANCE_TRACKING_UPDATED",
          entityTable: "employees",
          entityId: target.empId,
          ouId: target.empOuId,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: {
            emp_is_attendance_tracked: target.empIsAttendanceTracked,
          },
          afterJson: {
            emp_is_attendance_tracked: nextValue,
            summary: `Set attendance tracking for ${target.empLegalFullName} (${target.empCode}) to ${nextValue ? "Tracked" : "Exempt"}.`,
          },
        });

        return {
          ok: true as const,
          id: target.empId,
          message: `Updated ${target.empLegalFullName} (${target.empCode}) to ${nextValue ? "Attendance Tracked" : "Attendance Exempt"}.`,
        };
      });
    }

    case "OFFBOARD_EMPLOYEE": {
      if (!ctx.capabilities.has("offboarding.revoke.execute")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks offboarding.revoke.execute.`
        );
      }

      if (ctx.employee?.empId === input.empId) {
        throw new ModuleError(
          403,
          "403_SELF_OFFBOARD_BLOCKED",
          "403 Forbidden (403_SELF_OFFBOARD_BLOCKED): You cannot execute offboarding against your own account."
        );
      }

      return withTenantContext(orgId, async (tx) => {
        const result = await executeAtomicOffboardingKillSwitchInTx(tx, {
          ctx,
          orgId,
          memId,
          empId: input.empId,
          replacementManagerEmpId: input.replacementManagerEmpId,
          requestMeta,
          selfBlockCode: "403_SELF_OFFBOARD_BLOCKED",
        });

        return {
          ok: true as const,
          id: result.empId,
          sessionsRevokedCount: result.sessionsRevokedCount,
          reparentedCount: result.reparentedCount,
          retentionRecalculatedCount: result.retentionRecalculatedCount,
          message: `Completed atomic 4-step offboarding for ${result.empLegalFullName} (${result.empCode}): ${result.reparentedCount} report(s) re-parented, ${result.sessionsRevokedCount} active session(s) revoked, ${result.retentionRecalculatedCount} 4-tier retention clock(s) recalculated.`,
        };
      });
    }
  }
}
