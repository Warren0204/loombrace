import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { sessions, users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizations,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  itProvisioningTickets,
  membershipGroupScopes,
  organizationMemberships,
  orgUnits,
  permissionGroups,
} from "@/db/schema/03-identity-org";
import {
  documentTemplates,
  employeeDocuments,
  esignEnvelopes,
} from "@/db/schema/04-vault-esign";
import { withTenantContext } from "@/db/tenant-context";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  assertNotSelfApproval,
  assertOuScope,
  AuthzError,
  requireAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  buildSpiStrippedItProvisioningDto,
  computeStatutoryRetentionUntil,
} from "@/lib/workspace/hr-ops";
import { validateWebhookEndpoint } from "@/lib/workspace/operations-engine";
import { interpolateDay1Template } from "@/lib/workspace/preboarding";
import {
  assertTenantEntitlementWritable,
  evaluateTrialActivationMilestone,
} from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import type {
  onboardingInviteSchema,
  onboardingItTicketSchema,
  onboardingPromoteSchema,
} from "@/modules/vault-201/schemas";
import {
  defaultRetentionForCategory,
  mapTemplateCodeToDocCategory,
  resolveChecklistTemplatePreset,
  type DbDocCategory,
} from "@/modules/vault-201/vault-service";

const DAY1_PACKET_DEFAULTS: readonly {
  readonly tplCode: string;
  readonly docCategory: DbDocCategory;
  readonly title: string;
  readonly requiresEsign: boolean;
  readonly requiresNotarization: boolean;
  readonly bodyTemplate: string;
}[] = [
  {
    tplCode: "TPL-PRE-EMP-CONTRACT",
    docCategory: "CONTRACT_OFFER",
    title: "Employment Contract",
    requiresEsign: true,
    requiresNotarization: false,
    bodyTemplate: [
      "EMPLOYMENT AGREEMENT — {{org_name}}",
      "",
      'This Employment Agreement is executed between {{org_name}} ("Employer") and {{employee_name}}, residing at {{residential_address}} ("Employee"), for the role of {{job_title}}, effective {{start_date}}.',
      "",
      "1. Statutory Alignment: Governed by the Labor Code of the Philippines (Art. 85 duty-free 60-minute meal period, Art. 86 night shift differential, IRR paid rest periods).",
      "2. Emergency Contact on Record: {{emergency_contact}}.",
      "3. Electronic Validity: Executed under Republic Act No. 8792 (Electronic Commerce Act of 2000) with SHA-256 archival.",
    ].join("\n"),
  },
  {
    tplCode: "TPL-EMP-PROB-DAY1",
    docCategory: "DAY1_STANDARDS",
    title: "Day-1 Regularization Standards",
    requiresEsign: true,
    requiresNotarization: false,
    bodyTemplate: [
      "DAY-1 REGULARIZATION STANDARDS ACKNOWLEDGMENT (LABOR CODE ART. 296)",
      "",
      "Candidate: {{employee_name}} · Role: {{job_title}} · Start Date: {{start_date}} · Organization: {{org_name}}",
      "",
      "Pursuant to Article 296 of the Philippine Labor Code, reasonable standards for regularization are communicated prior to Day 1:",
      "",
      "{{regularization_criteria}}",
      "",
      "The Employee acknowledges receipt of these Day-1 standards prior to commencing probationary employment (maximum 180 calendar days).",
    ].join("\n"),
  },
  {
    tplCode: "TPL-PRE-PRIVACY-CONSENT",
    docCategory: "PRIVACY_CONSENT",
    title: "RA 10173 Privacy & Data Processing Consent",
    requiresEsign: true,
    requiresNotarization: false,
    bodyTemplate: [
      "RA 10173 PRIVACY & DATA PROCESSING CONSENT (NPC ADVISORY 2025-02)",
      "",
      "Data Subject: {{employee_name}} · Address: {{residential_address}} · Emergency Contact: {{emergency_contact}}",
      "Personal Information Controller: {{org_name}}",
      "",
      "1. Lawful Purpose & Minimization: Statutory 201 records are processed solely for employment administration and statutory compliance.",
      "2. Health & PEME SPI Isolation (RA 10173 Sec. 26(b)): Pre-Employment Medical Examination (PEME) files are isolated inside an AAL2-protected health vault.",
      "3. Statutory Retention Schedule: Records follow 3Y DOLE, 4Y Civil/Contract, 5Y BIR, and 20Y SSS retention schedules before certified disposal.",
    ].join("\n"),
  },
  {
    tplCode: "TPL-PRE-NDA-IP",
    docCategory: "NDA_IP",
    title: "Confidentiality & IP Assignment",
    requiresEsign: true,
    requiresNotarization: false,
    bodyTemplate: [
      "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT",
      "",
      "Executed by {{employee_name}} (residing at {{residential_address}}) upon engagement as {{job_title}} with {{org_name}}, effective {{start_date}}.",
      "",
      "1. Confidentiality: Employee agrees to protect proprietary operational workflows, credentials, and personal data processed under RA 10173.",
      "2. Intellectual Property: Work product created within the scope of employment for {{org_name}} is assigned to the Employer.",
      "3. Post-Engagement Survival: Confidentiality obligations survive separation and are archived under 4-year Civil Code Art. 1146 retention.",
    ].join("\n"),
  },
  {
    tplCode: "TPL-NOTARIZED-SPA-UNDERTAKING",
    docCategory: "NOTARIZED_ENF_DOC",
    title: "Special Power of Attorney / Sworn Undertaking",
    requiresEsign: false,
    requiresNotarization: true,
    bodyTemplate: [
      "SPECIAL POWER OF ATTORNEY & SWORN UNDERTAKING (TIER-2 NOTARIZATION REQUIRED)",
      "",
      "Principal: {{employee_name}} · Residence: {{residential_address}} · Organization: {{org_name}}",
      "",
      "Notice under SC A.M. No. 24-10-14-SC (2025 Rules on Electronic Notarization): This instrument is notarization-bound and CANNOT be executed via native Tier-1 RA 8792 electronic signature.",
      "Execute physically before a commissioned Notary Public or through a Supreme Court-accredited Electronic Notarization Facility (Twala, QLegal, NotarizeIT), then return the sealed QR PDF/A copy to HR.",
    ].join("\n"),
  },
];

function assertOnboardingDeskContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant onboarding records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions must use /api/preboarding/me/* and /api/esign/me/* exclusively."
    );
  }
  if (
    !ctx.activeOrg ||
    !ctx.membership ||
    !ctx.entitlements ||
    !ctx.memberContext
  ) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for HR Onboarding operations."
    );
  }
  if (!ctx.capabilities.has("onboarding.desk.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks onboarding.desk.manage.`
    );
  }
  requireAal2(ctx);

  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function extractEmailDomain(email: string): string {
  const atIndex = email.lastIndexOf("@");
  return atIndex > 0 ? email.slice(atIndex + 1).toLowerCase() : "";
}

function generatePreBoardingEmpCode(existingCodes: readonly string[]): string {
  const used = new Set(existingCodes.map((c) => c.toUpperCase()));
  for (let i = 1; i <= 9999; i += 1) {
    const candidate = `PRE-${String(i).padStart(3, "0")}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return `PRE-${randomUUID().slice(0, 6).toUpperCase()}`;
}

function generateItTicketRef(existingRefs: readonly string[]): string {
  const used = new Set(existingRefs.map((r) => r.toUpperCase()));
  for (let i = 1; i <= 9999; i += 1) {
    const candidate = `ITP-2026-${String(i).padStart(4, "0")}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return `ITP-${randomUUID().slice(0, 8).toUpperCase()}`;
}

// =============================================================================
// 1. Path A Pre-Boarding Invite (`POST /api/workspace/onboarding/invite`)
// =============================================================================
export async function invitePreBoardingHire(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof onboardingInviteSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly empId: string;
  readonly memId: string;
  readonly usrId: string;
  readonly empCode: string;
  readonly createdDocumentCount: number;
  readonly createdEnvelopeCount: number;
  readonly outboxJobId: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertOnboardingDeskContext(ctx);
  const normalizedPersonalEmail = input.empPersonalEmail.trim().toLowerCase();

  if (!isValidEmailSyntax(normalizedPersonalEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_EMAIL",
      "Enter a valid individual personal email address for pre-boarding."
    );
  }
  if (isSharedMailboxEmail(normalizedPersonalEmail)) {
    throw new ModuleError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      `422 Blocked (ISO 27001 A.5.16): Shared or generic role inbox "${normalizedPersonalEmail}" is prohibited for accountable accounts.`
    );
  }

  const checklistPreset =
    resolveChecklistTemplatePreset(input.checklistTemplateCode) ??
    resolveChecklistTemplatePreset("PH_STANDARD");
  if (!checklistPreset) {
    throw new ModuleError(
      422,
      "422_CHECKLIST_TEMPLATE_NOT_FOUND",
      `Unknown 201 checklist template "${input.checklistTemplateCode}".`
    );
  }

  const result = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [unitRows, empRows, tplRows, orgRowList] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
      tx
        .select()
        .from(documentTemplates)
        .where(
          and(
            eq(documentTemplates.tplOrgId, orgId),
            eq(documentTemplates.tplIsActive, true)
          )
        ),
      tx
        .select({
          orgName: organizations.orgName,
          orgJurisdiction: organizations.orgJurisdiction,
          orgDefaultTimezone: organizations.orgDefaultTimezone,
        })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
    ]);

    const orgRow = orgRowList[0];
    const targetUnit = unitRows.find((u) => u.ouId === input.empOuId);
    if (!targetUnit) {
      throw new ModuleError(
        422,
        "422_INVALID_OU",
        "Selected organization unit does not exist or is archived."
      );
    }

    assertOuScope(ctx, targetUnit.ouMaterializedPath);

    const managerRow = empRows.find(
      (e) =>
        e.empId === input.empReportsToEmpId &&
        e.empLifecycleStatus === "ACTIVE"
    );
    if (!managerRow) {
      throw new ModuleError(
        422,
        "422_INVALID_MANAGER",
        "Select an active reporting manager (emp_reports_to_emp_id)."
      );
    }

    const activeCount = empRows.filter(
      (e) => e.empLifecycleStatus === "ACTIVE"
    ).length;
    if (activeCount >= ctx.entitlements!.maxActiveEmployees) {
      throw new ModuleError(
        409,
        "409_ENTITLEMENT_SEAT_CAP_REACHED",
        `Active staff seat capacity reached (${activeCount}/${ctx.entitlements!.maxActiveEmployees}). Expand entitlements before adding incoming hires.`
      );
    }

    const duplicateEmail = empRows.some(
      (e) =>
        (e.empPersonalEmail ?? "").toLowerCase() === normalizedPersonalEmail ||
        (e.empWorkEmail ?? "").toLowerCase() === normalizedPersonalEmail
    );
    if (duplicateEmail) {
      throw new ModuleError(
        409,
        "409_DUPLICATE_EMAIL",
        `409 Conflict: Email "${normalizedPersonalEmail}" is already associated with an employee or pre-boarding record.`
      );
    }

    // Find or create global `users` row for the candidate personal email
    const [existingUser] = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.email, normalizedPersonalEmail))
      .limit(1);

    let candidateUsrId: string;
    if (existingUser) {
      const [existingMembership] = await tx
        .select({ memId: organizationMemberships.memId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.memOrgId, orgId),
            eq(organizationMemberships.memUsrId, existingUser.id)
          )
        )
        .limit(1);
      if (existingMembership) {
        throw new ModuleError(
          409,
          "409_DUPLICATE_EMAIL",
          `409 Conflict: Account "${normalizedPersonalEmail}" already holds a membership in this organization.`
        );
      }
      candidateUsrId = existingUser.id;
    } else {
      candidateUsrId = randomUUID();
      await tx.insert(users).values({
        id: candidateUsrId,
        email: normalizedPersonalEmail,
        emailVerified: true,
        name: input.empLegalFullName.trim(),
        twoFactorEnabled: false,
        usrIsPlatformSuperadmin: false,
      });
    }

    const [createdMem] = await tx
      .insert(organizationMemberships)
      .values({
        memOrgId: orgId,
        memUsrId: candidateUsrId,
        memBaseAccessLevel: "PRE_BOARDING",
        memStatus: "ACTIVE",
        memPrimaryGrpId: null,
        memIsDpo: false,
        memIsBreakGlass: false,
        memIdleTimeoutMins: 60,
      })
      .returning();

    const empCode = generatePreBoardingEmpCode(empRows.map((e) => e.empCode));
    const [createdEmp] = await tx
      .insert(employees)
      .values({
        empOrgId: orgId,
        empMemId: createdMem.memId,
        empOuId: targetUnit.ouId,
        empReportsToEmpId: managerRow.empId,
        empCode,
        empLegalFullName: input.empLegalFullName.trim(),
        empJobTitle: input.empJobTitle.trim(),
        empPersonalEmail: normalizedPersonalEmail,
        empJurisdiction: orgRow?.orgJurisdiction ?? ctx.activeOrg!.orgJurisdiction,
        empWorkTimezone:
          targetUnit.ouDefaultTimezone ??
          orgRow?.orgDefaultTimezone ??
          ctx.activeOrg!.orgDefaultTimezone,
        empEmploymentType: "PROBATIONARY",
        empLifecycleStatus: "PRE_BOARDING",
        empIsAttendanceTracked: false,
        empTargetStartDate: input.empTargetStartDate,
      })
      .returning();

    const tplByCode = new Map(
      tplRows.map((t) => [t.tplCode.toUpperCase(), t])
    );

    const baseDate = input.empTargetStartDate;
    let createdDocumentCount = 0;

    // 1. Provision 201 checklist upload slots (server-derived `docIsHealthSpi`)
    for (const slot of checklistPreset.slots) {
      const matchedTpl = tplByCode.get(slot.tpl_code.toUpperCase());
      const docCategory =
        matchedTpl?.tplDocCategory ??
        mapTemplateCodeToDocCategory(slot.tpl_code);
      // Hardening #4: unconditionally derive PEME SPI flag server-side
      const docIsHealthSpi = docCategory === "HEALTH_PEME";
      const retentionClass =
        matchedTpl?.tplRetentionClass ??
        defaultRetentionForCategory(docCategory);
      const retentionUntil = computeStatutoryRetentionUntil(
        retentionClass,
        baseDate
      );

      await tx.insert(employeeDocuments).values({
        docOrgId: orgId,
        docEmpId: createdEmp.empId,
        docOuId: targetUnit.ouId,
        docTplId: matchedTpl?.tplId ?? null,
        docTitle: slot.title,
        docCategory,
        docIsHealthSpi,
        docStatus: "PENDING",
        docAvScanStatus: "PENDING",
        docRetentionClass: retentionClass,
        docRetentionUntil: retentionUntil,
      });
      createdDocumentCount += 1;
    }

    // 2. Provision Day-1 Tier-1 RA 8792 envelopes + Tier-2 ENF reference instrument
    const orgName = orgRow?.orgName ?? ctx.activeOrg!.orgName;
    const emptyProfile = {
      legalFullName: createdEmp.empLegalFullName,
      residentialAddress: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      sssNumber: "",
      philHealthNumber: "",
      pagIbigNumber: "",
      tinNumber: "",
      globalTaxId: "",
    };

    let createdEnvelopeCount = 0;
    for (const item of DAY1_PACKET_DEFAULTS) {
      const matchedTpl = tplByCode.get(item.tplCode.toUpperCase());
      const docCategory = matchedTpl?.tplDocCategory ?? item.docCategory;
      const docIsHealthSpi = docCategory === "HEALTH_PEME";
      const retentionClass =
        matchedTpl?.tplRetentionClass ?? "CIVIL_CONTRACT_4Y";
      const retentionUntil = computeStatutoryRetentionUntil(
        retentionClass,
        baseDate
      );

      const [envDoc] = await tx
        .insert(employeeDocuments)
        .values({
          docOrgId: orgId,
          docEmpId: createdEmp.empId,
          docOuId: targetUnit.ouId,
          docTplId: matchedTpl?.tplId ?? null,
          docTitle: matchedTpl?.tplTitle ?? item.title,
          docCategory,
          docIsHealthSpi,
          docStatus: "PENDING",
          docAvScanStatus: "PENDING",
          docRetentionClass: retentionClass,
          docRetentionUntil: retentionUntil,
        })
        .returning({ docId: employeeDocuments.docId });
      createdDocumentCount += 1;

      const rawTemplateBody =
        matchedTpl?.tplBodyMarkdown?.trim() || item.bodyTemplate;
      const renderedSnapshot = interpolateDay1Template({
        templateBody: rawTemplateBody,
        profile: emptyProfile,
        hire: {
          emp_legal_full_name: createdEmp.empLegalFullName,
          emp_job_title: createdEmp.empJobTitle,
          emp_target_start_date: input.empTargetStartDate,
        },
        orgName,
      });

      await tx.insert(esignEnvelopes).values({
        esgOrgId: orgId,
        esgDocId: envDoc.docId,
        esgEmpId: createdEmp.empId,
        esgSignerUsrId: candidateUsrId,
        esgSignerEmail: normalizedPersonalEmail,
        esgStatus: "SENT",
        esgRequiresNotarization:
          matchedTpl?.tplRequiresNotarization ?? item.requiresNotarization,
        esgConsentChecked: false,
        esgRenderedBodySnapshot: renderedSnapshot,
      });
      createdEnvelopeCount += 1;
    }

    const outboxRes = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "PREBOARDING_INVITE_EMAIL",
      idempotencyKey: `preboarding-invite:${orgId}:${createdEmp.empId}`,
      payloadJson: {
        recipientEmail: normalizedPersonalEmail,
        candidateName: createdEmp.empLegalFullName,
        empId: createdEmp.empId,
        empCode,
        orgName,
        targetStartDate: input.empTargetStartDate,
        portalPath: "/preboarding",
        summary: `Pre-boarding portal invite dispatched to ${normalizedPersonalEmail} (${checklistPreset.chk_code}).`,
      },
    });
    const outboxJobId = outboxRes.obxId;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ONBOARDING_PREBOARDING_INVITED",
      entityTable: "employees",
      entityId: createdEmp.empId,
      ouId: targetUnit.ouId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        emp_code: empCode,
        emp_ou_id: targetUnit.ouId,
        emp_lifecycle_status: "PRE_BOARDING",
        checklist_template_code: checklistPreset.chk_code,
        created_document_count: createdDocumentCount,
        created_envelope_count: createdEnvelopeCount,
        outbox_job_id: outboxJobId,
        summary: `Invited ${createdEmp.empLegalFullName} (${empCode}) to Path A Pre-Boarding in ${targetUnit.ouName} with ${createdDocumentCount} 201/Day-1 slots.`,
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
      empId: createdEmp.empId,
      memId: createdMem.memId,
      usrId: candidateUsrId,
      empCode,
      createdDocumentCount,
      createdEnvelopeCount,
      outboxJobId,
      message: `Invited ${createdEmp.empLegalFullName} (${empCode}) to Path A Pre-Boarding in ${targetUnit.ouName} (${createdDocumentCount} 201 & Day-1 slots created).`,
    };
  });

  if (result.outboxJobId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [result.outboxJobId] });
  }
  return result;
}

// =============================================================================
// 2. Step 1: SPI-Stripped IT Provisioning Ticket (`POST /api/workspace/onboarding/it-ticket`)
// =============================================================================
export async function createItProvisioningTicket(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof onboardingItTicketSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly itpId: string;
  readonly ticketRef: string;
  readonly outboxJobId: string | null;
  readonly payloadDto: {
    readonly legalName: string;
    readonly jobTitle: string;
    readonly orgUnitName: string;
    readonly managerName: string;
    readonly startDate: string;
    readonly proposedEmail: string;
  };
  readonly webhookHost: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertOnboardingDeskContext(ctx);
  const normalizedProposedEmail = input.proposedEmail.trim().toLowerCase();

  if (!isValidEmailSyntax(normalizedProposedEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_PROPOSED_EMAIL",
      "Enter a valid proposed corporate email address for IT provisioning."
    );
  }
  if (isSharedMailboxEmail(normalizedProposedEmail)) {
    throw new ModuleError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      `Proposed mailbox "${normalizedProposedEmail}" is a generic shared role inbox and is blocked.`
    );
  }

  let webhookHost: string | null = null;
  let normalizedWebhookUrl: string | null = null;
  const trimmedWebhook = input.optionalWebhookUrl.trim();
  if (trimmedWebhook.length > 0) {
    if (!ctx.entitlements!.canUseWebhooks) {
      throw new ModuleError(
        403,
        "403_ENTITLEMENT_REQUIRED",
        "403 Forbidden: Outbound webhook dispatch is not enabled in organization_entitlements."
      );
    }
    const webhookCheck = validateWebhookEndpoint(trimmedWebhook);
    if (!webhookCheck.ok) {
      throw new ModuleError(422, webhookCheck.code, webhookCheck.message);
    }
    webhookHost = webhookCheck.hostname;
    normalizedWebhookUrl = webhookCheck.normalizedUrl;
  }

  const result = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [empRows, unitRows, existingTickets] = await Promise.all([
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx
        .select({ itpTicketRef: itProvisioningTickets.itpTicketRef })
        .from(itProvisioningTickets)
        .where(eq(itProvisioningTickets.itpOrgId, orgId)),
    ]);

    const targetEmp = empRows.find((e) => e.empId === input.empId);
    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target pre-boarding candidate could not be found."
      );
    }

    const targetOu = unitRows.find((u) => u.ouId === targetEmp.empOuId);
    if (!targetOu) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target candidate organization unit could not be found."
      );
    }
    assertOuScope(ctx, targetOu.ouMaterializedPath);

    if (
      targetEmp.empLifecycleStatus !== "PRE_BOARDING" &&
      targetEmp.empLifecycleStatus !== "READY_FOR_DAY1"
    ) {
      throw new ModuleError(
        409,
        "409_ALREADY_ACTIVE",
        `${targetEmp.empLegalFullName} is currently ${targetEmp.empLifecycleStatus} and does not require pre-boarding IT provisioning.`
      );
    }

    const managerRow = targetEmp.empReportsToEmpId
      ? empRows.find((e) => e.empId === targetEmp.empReportsToEmpId)
      : null;

    // Strictly 6-key SPI-stripped payload (RA 10173 data minimization — zero Gov IDs or PEME SPI)
    const payloadDto = buildSpiStrippedItProvisioningDto({
      legalName: targetEmp.empLegalFullName,
      jobTitle: targetEmp.empJobTitle,
      orgUnitName: targetOu.ouName,
      managerName: managerRow?.empLegalFullName ?? "Unassigned Manager",
      startDate:
        targetEmp.empTargetStartDate ?? new Date().toISOString().slice(0, 10),
      proposedEmail: normalizedProposedEmail,
    });

    const ticketRef = generateItTicketRef(
      existingTickets.map((t) => t.itpTicketRef)
    );

    const [createdTicket] = await tx
      .insert(itProvisioningTickets)
      .values({
        itpOrgId: orgId,
        itpEmpId: targetEmp.empId,
        itpTicketRef: ticketRef,
        itpStatus: "SENT",
        itpProposedEmail: normalizedProposedEmail,
        itpRequestedByMemId: memId,
        itpWebhookHost: webhookHost,
        itpPayloadDtoJson: payloadDto as unknown as Record<string, unknown>,
      })
      .returning();

    await tx
      .update(employees)
      .set({
        empLifecycleStatus: "READY_FOR_DAY1",
        empUpdatedAt: sql`now()`,
      })
      .where(eq(employees.empId, targetEmp.empId));

    const outboxRes = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "IT_PROVISIONING_DISPATCH",
      idempotencyKey: `it-prov:${orgId}:${createdTicket.itpId}`,
      payloadJson: {
        ticketRef,
        itpId: createdTicket.itpId,
        webhookHost,
        webhookUrl: normalizedWebhookUrl,
        spiStrippedPayload: payloadDto,
        summary: `Dispatched 6-key SPI-stripped IT provisioning ticket ${ticketRef} for ${payloadDto.legalName} (${payloadDto.proposedEmail}).`,
      },
    });
    const outboxJobId = outboxRes.obxId;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "IT_PROVISIONING_REQUESTED",
      entityTable: "it_provisioning_tickets",
      entityId: createdTicket.itpId,
      ouId: targetOu.ouId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        emp_lifecycle_status: targetEmp.empLifecycleStatus,
      },
      afterJson: {
        itp_ticket_ref: ticketRef,
        itp_status: "SENT",
        emp_lifecycle_status: "READY_FOR_DAY1",
        payload_keys: Object.keys(payloadDto),
        webhook_host: webhookHost,
        outbox_job_id: outboxJobId,
        summary: `Approved ${targetEmp.empLegalFullName} for Day 1 and dispatched 6-key SPI-stripped IT ticket ${ticketRef} (${normalizedProposedEmail}).`,
      },
    });

    return {
      ok: true as const,
      itpId: createdTicket.itpId,
      ticketRef,
      outboxJobId,
      payloadDto,
      webhookHost,
      message: `Created IT provisioning ticket ${ticketRef} for ${targetEmp.empLegalFullName} (6-key SPI-stripped payload dispatched).`,
    };
  });

  if (result.outboxJobId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [result.outboxJobId] });
  }
  return result;
}

// =============================================================================
// 3. Step 2: Atomic Corporate-Email Promotion (`POST /api/workspace/onboarding/promote`)
// =============================================================================
export async function promotePreBoardingHire(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof onboardingPromoteSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly empId: string;
  readonly corporateEmail: string;
  readonly recoveryExitEmail: string | null;
  readonly sessionsRevokedCount: number;
  readonly fulfilledTicketCount: number;
  readonly requiresAal2MfaEnrollmentNotice: boolean;
  readonly outboxJobId: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertOnboardingDeskContext(ctx);
  const normalizedCorporateEmail = input.corporateEmail.trim().toLowerCase();

  if (!isValidEmailSyntax(normalizedCorporateEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_EMAIL",
      "Enter a valid individual login email address for active staff promotion."
    );
  }
  if (isSharedMailboxEmail(normalizedCorporateEmail)) {
    throw new ModuleError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      `422 Blocked (ISO 27001 A.5.16): Shared role mailbox "${normalizedCorporateEmail}" cannot be assigned as an individual employee login.`
    );
  }

  const result = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // 1. Lock target employee row FOR UPDATE to prevent concurrent double-promotion
    await tx.execute(sql`
      SELECT emp_id
      FROM public.employees
      WHERE emp_org_id = ${orgId}::uuid
        AND emp_id = ${input.empId}::uuid
      FOR UPDATE
    `);

    const [
      [orgRow],
      domainRows,
      unitRows,
      empRows,
      groupRows,
      membershipRows,
    ] = await Promise.all([
      tx
        .select({
          orgName: organizations.orgName,
          orgEmailPolicy: organizations.orgEmailPolicy,
        })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(organizationDomains)
        .where(
          and(
            eq(organizationDomains.dmnOrgId, orgId),
            eq(organizationDomains.dmnIsVerified, true)
          )
        ),
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
      tx
        .select()
        .from(permissionGroups)
        .where(eq(permissionGroups.grpOrgId, orgId)),
      tx
        .select()
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memOrgId, orgId)),
    ]);

    const targetEmp = empRows.find((e) => e.empId === input.empId);
    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target pre-boarding candidate could not be found."
      );
    }

    const targetOu = unitRows.find((u) => u.ouId === targetEmp.empOuId);
    if (!targetOu) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target candidate organization unit could not be found."
      );
    }
    assertOuScope(ctx, targetOu.ouMaterializedPath);

    // Hardening #4: Anti-Self-Approval guard
    if (targetEmp.empMemId) {
      assertNotSelfApproval(ctx, targetEmp.empMemId);
    } else if (ctx.employee && ctx.employee.empId === targetEmp.empId) {
      throw new AuthzError(
        403,
        "403_SELF_APPROVAL_BLOCKED",
        "403 Forbidden (403_SELF_APPROVAL_BLOCKED): You cannot promote your own record."
      );
    }

    if (
      targetEmp.empLifecycleStatus !== "PRE_BOARDING" &&
      targetEmp.empLifecycleStatus !== "READY_FOR_DAY1"
    ) {
      throw new ModuleError(
        409,
        "409_ALREADY_ACTIVE",
        `${targetEmp.empLegalFullName} is currently ${targetEmp.empLifecycleStatus} and cannot be promoted again.`
      );
    }

    const activeCount = empRows.filter(
      (e) => e.empLifecycleStatus === "ACTIVE"
    ).length;
    if (activeCount >= ctx.entitlements!.maxActiveEmployees) {
      throw new ModuleError(
        409,
        "409_ENTITLEMENT_SEAT_CAP_REACHED",
        `Active staff seat capacity reached (${activeCount}/${ctx.entitlements!.maxActiveEmployees}). Expand entitlements before promoting additional staff.`
      );
    }

    const verifiedDomains = domainRows
      .filter((d) => d.dmnIsVerified && d.dmnVerifiedAt !== null)
      .map((d) => d.dmnHostname.trim().toLowerCase());
    const emailDomain = extractEmailDomain(normalizedCorporateEmail);
    const emailPolicy = orgRow?.orgEmailPolicy ?? ctx.activeOrg!.orgEmailPolicy;

    if (emailPolicy === "CORPORATE_DOMAIN_ONLY") {
      if (
        verifiedDomains.length === 0 ||
        !verifiedDomains.includes(emailDomain)
      ) {
        throw new ModuleError(
          422,
          "422_CORPORATE_DOMAIN_REQUIRED",
          `422 Unprocessable Entity (422_CORPORATE_DOMAIN_REQUIRED): Organization policy is CORPORATE_DOMAIN_ONLY — active login email must match a verified tenant domain (${verifiedDomains.map((d) => `@${d}`).join(", ") || "none verified"}).`
        );
      }
    }

    const duplicateInOrg = empRows.some(
      (e) =>
        e.empId !== targetEmp.empId &&
        ((e.empWorkEmail ?? "").toLowerCase() === normalizedCorporateEmail ||
          (e.empPersonalEmail ?? "").toLowerCase() === normalizedCorporateEmail)
    );
    if (duplicateInOrg) {
      throw new ModuleError(
        409,
        "409_DUPLICATE_EMAIL",
        `409 Conflict: Login email "${normalizedCorporateEmail}" is already assigned to another staff member.`
      );
    }

    const employeeGroup = groupRows.find((g) => g.grpCode === "EMPLOYEE");
    const targetMembership = targetEmp.empMemId
      ? membershipRows.find((m) => m.memId === targetEmp.empMemId)
      : undefined;

    const [existingGlobalUser] = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.email, normalizedCorporateEmail))
      .limit(1);

    let sessionsRevokedCount = 0;
    let finalMemId = targetEmp.empMemId;

    if (targetMembership) {
      const preBoardingUsrId = targetMembership.memUsrId;

      if (
        existingGlobalUser &&
        existingGlobalUser.id !== preBoardingUsrId
      ) {
        const collisionInOrg = membershipRows.some(
          (m) =>
            m.memUsrId === existingGlobalUser.id &&
            m.memId !== targetMembership.memId
        );
        if (collisionInOrg) {
          throw new ModuleError(
            409,
            "409_DUPLICATE_EMAIL",
            `409 Conflict: Account "${normalizedCorporateEmail}" already holds a membership in this organization.`
          );
        }

        // Rebind membership to existing global user and revoke 100% of sessions on the old pre-boarding account
        await tx
          .update(organizationMemberships)
          .set({
            memUsrId: existingGlobalUser.id,
            memBaseAccessLevel: "EMPLOYEE",
            memStatus: "ACTIVE",
            memPrimaryGrpId:
              employeeGroup?.grpId ?? targetMembership.memPrimaryGrpId,
            memUpdatedAt: sql`now()`,
          })
          .where(eq(organizationMemberships.memId, targetMembership.memId));

        const deletedOld = await tx
          .delete(sessions)
          .where(eq(sessions.userId, preBoardingUsrId))
          .returning({ id: sessions.id });
        sessionsRevokedCount += deletedOld.length;
      } else {
        await tx
          .update(users)
          .set({
            email: normalizedCorporateEmail,
            emailVerified: true,
            updatedAt: sql`now()`,
          })
          .where(eq(users.id, preBoardingUsrId));

        await tx
          .update(organizationMemberships)
          .set({
            memBaseAccessLevel: "EMPLOYEE",
            memStatus: "ACTIVE",
            memPrimaryGrpId:
              employeeGroup?.grpId ?? targetMembership.memPrimaryGrpId,
            memUpdatedAt: sql`now()`,
          })
          .where(eq(organizationMemberships.memId, targetMembership.memId));

        // ASVS V7.4.1 — Atomically revoke 100% of pre-boarding sessions
        const deletedSessions = await tx
          .delete(sessions)
          .where(eq(sessions.userId, preBoardingUsrId))
          .returning({ id: sessions.id });
        sessionsRevokedCount += deletedSessions.length;
      }

      if (employeeGroup) {
        const existingScopes = await tx
          .select({ mgsId: membershipGroupScopes.mgsId })
          .from(membershipGroupScopes)
          .where(
            and(
              eq(membershipGroupScopes.mgsOrgId, orgId),
              eq(membershipGroupScopes.mgsMemId, targetMembership.memId)
            )
          )
          .limit(1);

        if (existingScopes.length === 0) {
          await tx.insert(membershipGroupScopes).values({
            mgsOrgId: orgId,
            mgsMemId: targetMembership.memId,
            mgsGrpId: employeeGroup.grpId,
            mgsScopeType: "SELF",
            mgsOuId: null,
            mgsIncludeChildren: false,
            mgsGrantedByMemId: memId,
          });
        }
      }
    } else {
      let usrId = existingGlobalUser?.id;
      if (!usrId) {
        usrId = randomUUID();
        await tx.insert(users).values({
          id: usrId,
          email: normalizedCorporateEmail,
          emailVerified: true,
          name: targetEmp.empLegalFullName,
          twoFactorEnabled: false,
          usrIsPlatformSuperadmin: false,
        });
      }

      const [createdMem] = await tx
        .insert(organizationMemberships)
        .values({
          memOrgId: orgId,
          memUsrId: usrId,
          memBaseAccessLevel: "EMPLOYEE",
          memStatus: "ACTIVE",
          memPrimaryGrpId: employeeGroup?.grpId ?? null,
          memIsDpo: false,
          memIsBreakGlass: false,
          memIdleTimeoutMins: 60,
        })
        .returning();
      finalMemId = createdMem.memId;

      if (employeeGroup) {
        await tx.insert(membershipGroupScopes).values({
          mgsOrgId: orgId,
          mgsMemId: createdMem.memId,
          mgsGrpId: employeeGroup.grpId,
          mgsScopeType: "SELF",
          mgsOuId: null,
          mgsIncludeChildren: false,
          mgsGrantedByMemId: memId,
        });
      }
    }

    const recoveryExitEmail =
      targetEmp.empPersonalEmail ?? targetEmp.empRecoveryExitEmail ?? null;
    const todayIso = new Date().toISOString().slice(0, 10);

    await tx
      .update(employees)
      .set({
        empMemId: finalMemId,
        empWorkEmail: normalizedCorporateEmail,
        empRecoveryExitEmail: recoveryExitEmail,
        empLifecycleStatus: "ACTIVE",
        empActualStartDate: targetEmp.empTargetStartDate ?? todayIso,
        empIsAttendanceTracked: true,
        empUpdatedAt: sql`now()`,
      })
      .where(eq(employees.empId, targetEmp.empId));

    const fulfilledTickets = await tx
      .update(itProvisioningTickets)
      .set({
        itpStatus: "FULFILLED",
        itpFulfilledAt: sql`now()`,
        itpUpdatedAt: sql`now()`,
      })
      .where(
        and(
          eq(itProvisioningTickets.itpOrgId, orgId),
          eq(itProvisioningTickets.itpEmpId, targetEmp.empId),
          inArray(itProvisioningTickets.itpStatus, ["QUEUED", "SENT"])
        )
      )
      .returning({ itpId: itProvisioningTickets.itpId });

    const requiresAal2MfaEnrollmentNotice =
      emailPolicy === "PERSONAL_EMAIL_MFA_REQUIRED" &&
      !verifiedDomains.includes(emailDomain);

    const outboxRes = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "DAY1_ACCOUNT_ACTIVATED",
      idempotencyKey: `day1-promote:${orgId}:${targetEmp.empId}:${normalizedCorporateEmail}`,
      payloadJson: {
        corporateEmail: normalizedCorporateEmail,
        recoveryExitEmailArchived: Boolean(recoveryExitEmail),
        employeeName: targetEmp.empLegalFullName,
        empId: targetEmp.empId,
        orgName: orgRow?.orgName ?? ctx.activeOrg!.orgName,
        requiresAal2MfaEnrollmentNotice,
        loginPath: "/login",
        summary: `Promoted ${targetEmp.empLegalFullName} to ACTIVE (${normalizedCorporateEmail}); revoked ${sessionsRevokedCount} pre-boarding session(s).`,
      },
    });
    const outboxJobId = outboxRes.obxId;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "ONBOARDING_IDENTITY_PROMOTED",
      entityTable: "employees",
      entityId: targetEmp.empId,
      ouId: targetOu.ouId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        emp_lifecycle_status: targetEmp.empLifecycleStatus,
        mem_base_access_level:
          targetMembership?.memBaseAccessLevel ?? "PRE_BOARDING",
        emp_personal_email: targetEmp.empPersonalEmail,
      },
      afterJson: {
        emp_lifecycle_status: "ACTIVE",
        mem_base_access_level: "EMPLOYEE",
        emp_work_email: normalizedCorporateEmail,
        emp_recovery_exit_email: recoveryExitEmail,
        sessions_revoked_count: sessionsRevokedCount,
        fulfilled_ticket_count: fulfilledTickets.length,
        requires_aal2_mfa_notice: requiresAal2MfaEnrollmentNotice,
        outbox_job_id: outboxJobId,
        summary: `Atomically promoted ${targetEmp.empLegalFullName} to ACTIVE (${normalizedCorporateEmail}), archived personal email to emp_recovery_exit_email, fulfilled ${fulfilledTickets.length} IT ticket(s), and revoked ${sessionsRevokedCount} pre-boarding session(s).`,
      },
    });

    return {
      ok: true as const,
      empId: targetEmp.empId,
      corporateEmail: normalizedCorporateEmail,
      recoveryExitEmail,
      sessionsRevokedCount,
      fulfilledTicketCount: fulfilledTickets.length,
      requiresAal2MfaEnrollmentNotice,
      outboxJobId,
      message: `Promoted ${targetEmp.empLegalFullName} to ACTIVE (${normalizedCorporateEmail}). Archived personal email to recovery, fulfilled ${fulfilledTickets.length} IT ticket(s), and revoked ${sessionsRevokedCount} pre-boarding session(s).`,
    };
  });

  if (result.outboxJobId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [result.outboxJobId] });
  }
  return result;
}
