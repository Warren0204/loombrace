import { and, asc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { organizations } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import {
  documentTemplates,
  employeeDocuments,
  esignEnvelopes,
} from "@/db/schema/04-vault-esign";
import { aiPiaAttestations } from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import { AuthzError, type VerifiedSessionContext } from "@/lib/authz";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingCandidateProfile,
  PreBoardingCandidateRecord,
  PreBoardingChecklistSlot,
  PreBoardingEsignEnvelope,
} from "@/lib/fixtures/workspace-preboarding";
import {
  SC_ACCREDITED_ENF_PROVIDERS,
  type WorkspaceEsignCertificate,
} from "@/lib/fixtures/workspace-self-service";
import {
  buildCanonicalVaultObjectKey,
  getStorageMode,
  getStorageProvider,
  putMemoryFallbackUploadObject,
  type PresignedUploadUrlResult,
} from "@/lib/providers/storage";
import {
  interpolateDay1Template,
  isCandidateProfileComplete,
  validateCandidateProfileUpdate,
} from "@/lib/workspace/preboarding";
import { evaluateTier2EnfNotarizationGuard } from "@/lib/workspace/self-service";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import { writeAuditLog } from "@/modules/compliance/audit-outbox";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import { buildFrozenEsignPdfBuffer } from "@/modules/vault-201/pdf-generator";
import type {
  preBoardingProfileUpdateSchema,
  preBoardingUploadCompleteSchema,
  preBoardingUploadIntentSchema,
  vaultEsignSignSchema,
} from "@/modules/vault-201/schemas";
import type { DbDocCategory } from "@/modules/vault-201/vault-service";

export interface PreBoardingPortalLiveStateDto {
  readonly authenticated: true;
  readonly orgId: string;
  readonly orgName: string;
  readonly orgAiFeaturesEnabled: boolean;
  readonly maxFileBytes: number;
  readonly storageMode: "s3" | "memory";
  readonly assignedUnitName?: string;
  readonly assignedManagerName?: string | null;
  readonly hire: WorkspacePreBoardingHire;
  readonly candidate: PreBoardingCandidateRecord;
}

function assertPreBoardingSessionContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
  readonly empId: string;
  readonly empOuId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access pre-boarding candidate portals."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.entitlements || !ctx.employee) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "An active pre-boarding membership and employee profile are required."
    );
  }
  if (ctx.baseAccessLevel !== "PRE_BOARDING") {
    throw new ModuleError(
      401,
      "401_PREBOARDING_SESSION_REVOKED",
      "401 Unauthorized (401_PREBOARDING_SESSION_REVOKED): This account has been promoted or does not hold an active PRE_BOARDING session. Sign in at /login."
    );
  }
  if (
    ctx.employee.empLifecycleStatus !== "PRE_BOARDING" &&
    ctx.employee.empLifecycleStatus !== "READY_FOR_DAY1"
  ) {
    throw new ModuleError(
      401,
      "401_PREBOARDING_SESSION_REVOKED",
      "401 Unauthorized (401_PREBOARDING_SESSION_REVOKED): This pre-boarding session was revoked upon Day-1 account promotion. Sign in with your corporate email at /login."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
    empId: ctx.employee.empId,
    empOuId: ctx.employee.empOuId,
  };
}

function deriveSlotDocType(
  category: DbDocCategory
): PreBoardingChecklistSlot["doc_type"] {
  if (category === "HEALTH_PEME") return "HEALTH_PEME";
  if (category === "NOTARIZED_ENF_DOC") return "NOTARIZED_ENF";
  if (category === "PROBATION_EXTENSION") return "PROBATION_EXTENSION";
  if (category === "GOV_BIR2316" || category === "GOV_TIN_BIR1902") {
    return "TAX_BIR";
  }
  if (category === "GOV_NBI") return "CLEARANCE";
  if (category === "HANDBOOK_POLICY" || category === "PRIVACY_CONSENT") {
    return "POLICY_ACK";
  }
  if (category === "GLOBAL_TAX_ID" || category === "GLOBAL_RTW_ID") {
    return "GLOBAL_COMPLIANCE";
  }
  if (category.startsWith("GOV_")) return "GOV_ID";
  return "CONTRACT";
}

function extractCandidateProfile(
  emp: typeof employees.$inferSelect
): PreBoardingCandidateProfile {
  const ids = (emp.empStatutoryIdsJson ?? {}) as Record<string, string>;
  return {
    legalFullName: emp.empLegalFullName,
    residentialAddress: emp.empResidentialAddress ?? "",
    emergencyContactName: emp.empEmergencyContactName ?? "",
    emergencyContactPhone: emp.empEmergencyContactPhone ?? "",
    sssNumber: ids.sssNumber ?? "",
    philHealthNumber: ids.philHealthNumber ?? "",
    pagIbigNumber: ids.pagIbigNumber ?? "",
    tinNumber: ids.tinNumber ?? "",
    globalTaxId: ids.globalTaxId ?? "",
  };
}

function computeWaiverDaysRemaining(waiverDueAt: string | null): number | null {
  if (!waiverDueAt) return null;
  const dueMs = Date.parse(`${waiverDueAt}T23:59:59Z`);
  if (!Number.isFinite(dueMs)) return null;
  return Math.max(0, Math.ceil((dueMs - Date.now()) / 86_400_000));
}

// =============================================================================
// 1. Live Pre-Boarding Portal State (`GET /api/preboarding/me/state`)
// =============================================================================
export async function getPreBoardingPortalState(
  ctx: VerifiedSessionContext
): Promise<PreBoardingPortalLiveStateDto> {
  const { orgId, empId } = assertPreBoardingSessionContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    const [[orgRow], [activePiaRow], [empRow], docRows, esgRows, tplRows, unitRows] =
      await Promise.all([
        tx
          .select({
            orgName: organizations.orgName,
            orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled,
          })
          .from(organizations)
          .where(eq(organizations.orgId, orgId))
          .limit(1),
        tx
          .select({ piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson })
          .from(aiPiaAttestations)
          .where(
            and(
              eq(aiPiaAttestations.piaOrgId, orgId),
              eq(aiPiaAttestations.piaStatus, "ACTIVE")
            )
          )
          .limit(1),
        tx
          .select()
          .from(employees)
          .where(and(eq(employees.empOrgId, orgId), eq(employees.empId, empId)))
          .limit(1),
        tx
          .select()
          .from(employeeDocuments)
          .where(
            and(
              eq(employeeDocuments.docOrgId, orgId),
              eq(employeeDocuments.docEmpId, empId)
            )
          )
          .orderBy(asc(employeeDocuments.docCreatedAt)),
        tx
          .select()
          .from(esignEnvelopes)
          .where(
            and(
              eq(esignEnvelopes.esgOrgId, orgId),
              eq(esignEnvelopes.esgEmpId, empId)
            )
          )
          .orderBy(asc(esignEnvelopes.esgCreatedAt)),
        tx
          .select()
          .from(documentTemplates)
          .where(eq(documentTemplates.tplOrgId, orgId)),
        tx
          .select({ ouId: orgUnits.ouId, ouName: orgUnits.ouName })
          .from(orgUnits)
          .where(eq(orgUnits.ouOrgId, orgId)),
      ]);

    if (!empRow) {
      throw new ModuleError(
        404,
        "404_CANDIDATE_NOT_FOUND",
        "Candidate pre-boarding record could not be found."
      );
    }

    const tplById = new Map(tplRows.map((t) => [t.tplId, t]));
    const esgDocIds = new Set(esgRows.map((e) => e.esgDocId));
    const docById = new Map(docRows.map((d) => [d.docId, d]));
    const ouById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    const profile = extractCandidateProfile(empRow);

    const checklistSlots: PreBoardingChecklistSlot[] = docRows
      .filter((doc) => !esgDocIds.has(doc.docId))
      .map((doc) => {
        const tpl = doc.docTplId ? tplById.get(doc.docTplId) : undefined;
        const mappedAv: PreBoardingChecklistSlot["av_scan_status"] =
          !doc.docFileName && !doc.docStorageObjectKey
            ? "NOT_APPLICABLE"
            : doc.docAvScanStatus === "CLEAN"
              ? "CLEAN"
              : doc.docAvScanStatus === "PENDING"
                ? "PENDING"
                : "INFECTED";

        return {
          slot_id: `slot-${doc.docId}`,
          doc_id: doc.docId,
          doc_ou_id: doc.docOuId,
          tpl_code: tpl?.tplCode ?? `TPL-${doc.docCategory}`,
          tpl_version: tpl?.tplVersion ?? "v2026.1",
          title: doc.docTitle,
          description: doc.docIsHealthSpi
            ? "Confidential medical clearance routed directly to the AAL2-isolated PEME health vault."
            : "Upload a clear PDF, PNG, or JPEG document for HR verification.",
          doc_type: deriveSlotDocType(doc.docCategory),
          doc_is_health_spi: doc.docIsHealthSpi,
          doc_retention_class: doc.docRetentionClass,
          status: doc.docStatus,
          av_scan_status: mappedAv,
          required: true,
          tpl_requires_notarization:
            doc.docCategory === "NOTARIZED_ENF_DOC" ||
            Boolean(tpl?.tplRequiresNotarization),
          file_name: doc.docFileName,
          mime_type: doc.docMimeType,
          file_bytes: doc.docFileBytes,
          sha256_preview: doc.docSha256Hash ?? "sha256:pending-upload",
          submitted_at_utc: doc.docSubmittedAt
            ? doc.docSubmittedAt.toISOString()
            : null,
          rejection_reason: doc.docRejectionReason,
          waiver_days_remaining: computeWaiverDaysRemaining(doc.docWaiverDueAt),
          waiver_window_days: doc.docWaiverDueAt ? 15 : null,
          waiver_due_at: doc.docWaiverDueAt,
        };
      });

    const envelopes: PreBoardingEsignEnvelope[] = esgRows.map((esg) => {
      const doc = docById.get(esg.esgDocId);
      const tpl = doc?.docTplId ? tplById.get(doc.docTplId) : undefined;
      const isNotarized =
        esg.esgRequiresNotarization ||
        Boolean(tpl?.tplRequiresNotarization) ||
        doc?.docCategory === "NOTARIZED_ENF_DOC";
      const isSigned = esg.esgStatus === "SIGNED";
      const certificate: WorkspaceEsignCertificate | null = isSigned
        ? {
            esg_id: esg.esgId,
            esg_signer_usr_id: esg.esgSignerUsrId ?? ctx.user.id,
            esg_signer_email: esg.esgSignerEmail,
            esg_typed_signature:
              esg.esgTypedSignature ?? empRow.empLegalFullName,
            esg_signed_at: (
              esg.esgSignedAt ?? esg.esgUpdatedAt
            ).toISOString(),
            esg_signer_ip_address: esg.esgSignerIpAddress ?? "198.51.100.1",
            esg_signer_user_agent: esg.esgSignerUserAgent ?? "Loombrace Web",
            esg_tpl_code: tpl?.tplCode ?? `TPL-${doc?.docCategory ?? "ESIGN"}`,
            esg_tpl_version: tpl?.tplVersion ?? "v2026.1",
            esg_pdf_sha256_hash: esg.esgPdfSha256Hash ?? "",
            esg_consent_recorded: true as const,
            esg_statutory_basis:
              "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
          }
        : null;

      return {
        env_id: `env-${esg.esgId}`,
        doc_id: esg.esgDocId,
        doc_ou_id: doc?.docOuId ?? empRow.empOuId,
        esg_id: esg.esgId,
        tpl_code: tpl?.tplCode ?? `TPL-${doc?.docCategory ?? "ESIGN"}`,
        tpl_version: tpl?.tplVersion ?? "v2026.1",
        title: doc?.docTitle ?? tpl?.tplTitle ?? "Day-1 Document",
        summary: isNotarized
          ? "Notarization-bound instrument under SC A.M. No. 24-10-14-SC. Native RA 8792 e-sign is permanently disabled."
          : "Tier-1 RA 8792 Day-1 agreement frozen as an immutable SHA-256 PDF upon signature.",
        doc_type: deriveSlotDocType(doc?.docCategory ?? "CONTRACT_OFFER"),
        doc_retention_class: doc?.docRetentionClass ?? "CIVIL_CONTRACT_4Y",
        tpl_requires_esign: !isNotarized,
        tpl_requires_notarization: isNotarized,
        esg_tier: isNotarized ? "TIER_2_SC_ENF" : "TIER_1_RA8792",
        templateBody:
          tpl?.tplBodyMarkdown ??
          esg.esgRenderedBodySnapshot ??
          doc?.docTitle ??
          "",
        renderedBody: esg.esgRenderedBodySnapshot,
        ppl_locked_criteria_sha256: null,
        lockedCriteriaSnapshot: null,
        esg_certificate: certificate,
        esg_enf_accredited_providers: isNotarized
          ? [...SC_ACCREDITED_ENF_PROVIDERS]
          : [],
      };
    });

    const completedChecklist = checklistSlots.filter(
      (s) =>
        s.status === "VERIFIED" ||
        s.status === "SUBMITTED" ||
        s.status === "WAIVED"
    ).length;
    const tier1Envelopes = envelopes.filter(
      (e) => !e.tpl_requires_notarization
    );
    const tier1SignedCount = tier1Envelopes.filter(
      (e) => e.esg_certificate !== null
    ).length;
    const hire: WorkspacePreBoardingHire = {
      pre_emp_id: empRow.empId,
      pre_org_id: orgId,
      emp_legal_full_name: empRow.empLegalFullName,
      emp_job_title: empRow.empJobTitle,
      emp_personal_email:
        empRow.empPersonalEmail ?? ctx.user.email,
      emp_corporate_email: empRow.empWorkEmail,
      emp_recovery_exit_email: empRow.empRecoveryExitEmail,
      emp_ou_id: empRow.empOuId,
      emp_reports_to_emp_id: empRow.empReportsToEmpId ?? "",
      emp_checklist_tpl_id: "chk-ph-standard",
      emp_target_start_date:
        empRow.empTargetStartDate ?? new Date().toISOString().slice(0, 10),
      emp_lifecycle_status:
        empRow.empLifecycleStatus === "ACTIVE" ? "ACTIVE" : "PRE_BOARDING",
      pre_day1_packet_status:
        tier1Envelopes.length > 0 && tier1SignedCount === tier1Envelopes.length
          ? "SIGNED_RA8792"
          : "PENDING_SIGNATURE",
      pre_checklist_completed: completedChecklist,
      pre_checklist_total: checklistSlots.length,
      pre_it_ticket_id: null,
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: empRow.empCreatedAt.toISOString(),
    };

    const candidate: PreBoardingCandidateRecord = {
      pre_emp_id: empRow.empId,
      pre_org_id: orgId,
      pre_ou_id: empRow.empOuId,
      pre_status: "ACTIVE_PREBOARDING",
      profile,
      profileUpdatedAtUtc: empRow.empUpdatedAt.toISOString(),
      checklistSlots,
      envelopes,
    };

    // Resolve candidate's own non-SPI unit and direct manager display names only (zero directory/PII expansion)
    const assignedUnitName = ouById.get(empRow.empOuId);
    let assignedManagerName: string | null = null;
    if (empRow.empReportsToEmpId) {
      const [managerRow] = await tx
        .select({ empLegalFullName: employees.empLegalFullName })
        .from(employees)
        .where(
          and(
            eq(employees.empOrgId, orgId),
            eq(employees.empId, empRow.empReportsToEmpId)
          )
        )
        .limit(1);
      assignedManagerName = managerRow?.empLegalFullName ?? null;
    }

    const orgAiPrecheckEnabled =
      Boolean(orgRow?.orgAiFeaturesEnabled) &&
      Array.isArray(activePiaRow?.piaEnabledScopesJson) &&
      activePiaRow.piaEnabledScopesJson.includes("DOC_OCR_BLUR");

    return {
      authenticated: true as const,
      orgId,
      orgName: orgRow?.orgName ?? ctx.activeOrg!.orgName,
      orgAiFeaturesEnabled: orgAiPrecheckEnabled,
      maxFileBytes: ctx.entitlements!.maxFileBytes,
      storageMode: getStorageMode(),
      ...(assignedUnitName ? { assignedUnitName } : {}),
      assignedManagerName,
      hire,
      candidate,
    };
  });
}

// =============================================================================
// 2. WCAG 3.3.7 Single-Entry Profile Save (`PATCH /api/preboarding/me/profile`)
// =============================================================================
export async function updatePreBoardingProfile(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof preBoardingProfileUpdateSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly profileComplete: boolean;
  readonly reinterpolatedEnvelopeCount: number;
  readonly message: string;
}> {
  const { orgId, memId, empId, empOuId } = assertPreBoardingSessionContext(ctx);

  const validation = validateCandidateProfileUpdate(input, "ACTIVE_PREBOARDING");
  if (!validation.ok) {
    throw new ModuleError(
      validation.httpStatus,
      validation.code,
      validation.message,
      { fieldErrors: validation.fieldErrors }
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [empRow], esgRows, docRows, tplRows] = await Promise.all([
      tx
        .select({ orgName: organizations.orgName })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(employees)
        .where(and(eq(employees.empOrgId, orgId), eq(employees.empId, empId)))
        .limit(1),
      tx
        .select()
        .from(esignEnvelopes)
        .where(
          and(
            eq(esignEnvelopes.esgOrgId, orgId),
            eq(esignEnvelopes.esgEmpId, empId)
          )
        ),
      tx
        .select()
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docEmpId, empId)
          )
        ),
      tx
        .select()
        .from(documentTemplates)
        .where(eq(documentTemplates.tplOrgId, orgId)),
    ]);

    if (!empRow) {
      throw new ModuleError(
        404,
        "404_CANDIDATE_NOT_FOUND",
        "Candidate pre-boarding record could not be found."
      );
    }

    const p = validation.normalizedProfile;
    const statutoryIdsJson: Record<string, string> = {};
    if (p.sssNumber) statutoryIdsJson.sssNumber = p.sssNumber;
    if (p.philHealthNumber) statutoryIdsJson.philHealthNumber = p.philHealthNumber;
    if (p.pagIbigNumber) statutoryIdsJson.pagIbigNumber = p.pagIbigNumber;
    if (p.tinNumber) statutoryIdsJson.tinNumber = p.tinNumber;
    if (p.globalTaxId) statutoryIdsJson.globalTaxId = p.globalTaxId;

    await tx
      .update(employees)
      .set({
        empLegalFullName: p.legalFullName,
        empResidentialAddress: p.residentialAddress,
        empEmergencyContactName: p.emergencyContactName,
        empEmergencyContactPhone: p.emergencyContactPhone,
        empStatutoryIdsJson: statutoryIdsJson,
        empUpdatedAt: sql`now()`,
      })
      .where(eq(employees.empId, empId));

    const docById = new Map(docRows.map((d) => [d.docId, d]));
    const tplById = new Map(tplRows.map((t) => [t.tplId, t]));
    const orgName = orgRow?.orgName ?? ctx.activeOrg!.orgName;

    let reinterpolatedEnvelopeCount = 0;
    for (const esg of esgRows) {
      if (esg.esgStatus === "SIGNED") {
        continue;
      }
      const doc = docById.get(esg.esgDocId);
      const tpl = doc?.docTplId ? tplById.get(doc.docTplId) : undefined;
      const baseTemplate =
        tpl?.tplBodyMarkdown ?? esg.esgRenderedBodySnapshot ?? "";
      if (!baseTemplate) continue;

      const updatedRendered = interpolateDay1Template({
        templateBody: baseTemplate,
        profile: p,
        hire: {
          emp_legal_full_name: p.legalFullName,
          emp_job_title: empRow.empJobTitle,
          emp_target_start_date:
            empRow.empTargetStartDate ?? new Date().toISOString().slice(0, 10),
        },
        orgName,
      });

      await tx
        .update(esignEnvelopes)
        .set({
          esgRenderedBodySnapshot: updatedRendered,
          esgUpdatedAt: sql`now()`,
        })
        .where(eq(esignEnvelopes.esgId, esg.esgId));
      reinterpolatedEnvelopeCount += 1;
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PREBOARDING_PROFILE_UPDATED",
      entityTable: "employees",
      entityId: empId,
      ouId: empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        emp_legal_full_name: empRow.empLegalFullName,
      },
      afterJson: {
        emp_legal_full_name: p.legalFullName,
        profile_complete: validation.profileComplete,
        reinterpolated_envelope_count: reinterpolatedEnvelopeCount,
        summary: `Updated Single-Entry pre-boarding profile and re-interpolated ${reinterpolatedEnvelopeCount} unsigned Day-1 envelope(s).`,
      },
    });

    return {
      ok: true as const,
      profileComplete: validation.profileComplete,
      reinterpolatedEnvelopeCount,
      message: validation.message,
    };
  });
}

// =============================================================================
// 3. Candidate 201 Upload Intent (`POST /api/preboarding/me/upload-intent`)
// =============================================================================
export async function createPreBoardingUploadIntent(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof preBoardingUploadIntentSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly upload: PresignedUploadUrlResult;
  readonly storageMode: "s3" | "memory";
  readonly message: string;
}> {
  const { orgId, memId, empId, empOuId } = assertPreBoardingSessionContext(ctx);
  const maxFileBytes = ctx.entitlements!.maxFileBytes;
  const storage = getStorageProvider();

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [docRow] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, input.docId)
        )
      )
      .limit(1);

    if (!docRow) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Requested pre-boarding document slot could not be found."
      );
    }

    // Strict self-only boundary (`SEC-04` / BOLA)
    if (docRow.docEmpId !== empId) {
      throw new AuthzError(
        403,
        "403_PRE_BOARDING_SANDBOX_ISOLATED",
        "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidates may upload only to their own assigned 201 slots."
      );
    }

    if (docRow.docCategory === "NOTARIZED_ENF_DOC") {
      const guard = evaluateTier2EnfNotarizationGuard({
        doc_id: docRow.docId,
        doc_title: docRow.docTitle,
      });
      throw new ModuleError(409, "409_REQUIRES_ENF_NOTARIZATION", guard.message);
    }

    if (docRow.docStatus === "VERIFIED" || docRow.docStatus === "DISPOSED") {
      throw new ModuleError(
        409,
        "409_SLOT_NOT_UPLOADABLE",
        `Slot "${docRow.docTitle}" is already ${docRow.docStatus} and cannot be overwritten.`
      );
    }

    let presigned: PresignedUploadUrlResult;
    try {
      presigned = await storage.createPresignedUploadUrl({
        orgId,
        empId,
        docId: docRow.docId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        maxFileBytes,
      });
    } catch (err) {
      if (err instanceof ModuleError) throw err;
      throw new ModuleError(
        422,
        "422_UPLOAD_INTENT_REJECTED",
        err instanceof Error ? err.message : "Upload intent rejected."
      );
    }

    await tx
      .update(employeeDocuments)
      .set({
        docStorageObjectKey: presigned.objectKey,
        docFileName: presigned.safeFileName,
        docMimeType: presigned.mimeType,
        docFileBytes: input.sizeBytes,
        docAvScanStatus: "PENDING",
        docRejectionReason: null,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, docRow.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PREBOARDING_UPLOAD_INTENT_CREATED",
      entityTable: "employee_documents",
      entityId: docRow.docId,
      ouId: empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { doc_status: docRow.docStatus },
      afterJson: {
        doc_file_name: presigned.safeFileName,
        doc_mime_type: presigned.mimeType,
        doc_file_bytes: input.sizeBytes,
        doc_is_health_spi: docRow.docIsHealthSpi,
        summary: `Issued 60-second pre-signed PUT URL for candidate slot "${docRow.docTitle}" (${presigned.safeFileName}).`,
      },
    });

    return {
      ok: true as const,
      docId: docRow.docId,
      upload: presigned,
      storageMode: getStorageMode(),
      message: `Issued 60-second pre-signed upload URL for "${docRow.docTitle}".`,
    };
  });
}

// =============================================================================
// 4. Candidate 201 Upload Complete (`POST /api/preboarding/me/upload-complete`)
// =============================================================================
export async function completePreBoardingUpload(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof preBoardingUploadCompleteSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly docStatus: "SUBMITTED";
  readonly docAvScanStatus: "CLEAN";
  readonly sha256Hex: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
  readonly message: string;
}> {
  const { orgId, memId, empId, empOuId } = assertPreBoardingSessionContext(ctx);
  const maxFileBytes = ctx.entitlements!.maxFileBytes;
  const storageMode = getStorageMode();
  const storage = getStorageProvider();

  // Hardening #2: Reject inline/base64 payloads whenever live S3/R2 is active
  if (storageMode === "s3" && input.inlineBase64 !== undefined) {
    throw new ModuleError(
      422,
      "422_INLINE_PAYLOAD_FORBIDDEN",
      "422 Unprocessable Entity (422_INLINE_PAYLOAD_FORBIDDEN): Client-supplied inline file bytes are forbidden when live object storage is active. Upload directly to the pre-signed PUT URL first."
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [docRow] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, input.docId)
        )
      )
      .limit(1);

    if (!docRow) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Requested pre-boarding document slot could not be found."
      );
    }

    if (docRow.docEmpId !== empId) {
      throw new AuthzError(
        403,
        "403_PRE_BOARDING_SANDBOX_ISOLATED",
        "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidates may finalize only their own 201 uploads."
      );
    }

    if (!docRow.docStorageObjectKey) {
      throw new ModuleError(
        422,
        "422_UPLOAD_INTENT_MISSING",
        "No pre-signed upload object key is registered on this slot. Call upload-intent first."
      );
    }

    const expectedMime =
      input.expectedMimeType ?? docRow.docMimeType ?? "application/pdf";

    if (storageMode === "memory" && input.inlineBase64) {
      const decoded = Buffer.from(input.inlineBase64, "base64");
      putMemoryFallbackUploadObject(
        docRow.docStorageObjectKey,
        decoded,
        expectedMime
      );
    }

    let inspection;
    try {
      inspection = await storage.inspectAndScanUploadedObject({
        objectKey: docRow.docStorageObjectKey,
        expectedMimeType: expectedMime,
        maxFileBytes,
      });
    } catch (err) {
      if (err instanceof ModuleError) throw err;
      throw new ModuleError(
        422,
        "422_UPLOAD_INSPECTION_FAILED",
        err instanceof Error ? err.message : "Uploaded file inspection failed."
      );
    }

    if (inspection.avScanStatus === "INFECTED") {
      await tx
        .update(employeeDocuments)
        .set({
          docAvScanStatus: "INFECTED",
          docFileBytes: inspection.byteLength,
          docSha256Hash: inspection.sha256Hex,
          docRejectionReason:
            inspection.scanNotes ||
            "Quarantined by security scanner during pre-boarding upload.",
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docId, docRow.docId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "PREBOARDING_UPLOAD_QUARANTINED",
        entityTable: "employee_documents",
        entityId: docRow.docId,
        ouId: empOuId,
        outcome: "ALERT",
        requestMeta,
        beforeJson: { doc_av_scan_status: docRow.docAvScanStatus },
        afterJson: {
          doc_av_scan_status: "INFECTED",
          threat: inspection.scanNotes,
          sha256: inspection.sha256Hex,
          summary: `Quarantined candidate upload for "${docRow.docTitle}" (${inspection.scanNotes || "malware signature"}).`,
        },
      });

      throw new ModuleError(
        422,
        "422_AV_SCAN_NOT_CLEAN",
        `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Uploaded file quarantined (${inspection.scanNotes || "disallowed payload"}).`
      );
    }

    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "SUBMITTED",
        docAvScanStatus: "CLEAN",
        docMimeType: inspection.detectedMimeType,
        docFileBytes: inspection.byteLength,
        docSha256Hash: inspection.sha256Hex,
        docRejectionReason: null,
        docSubmittedAt: sql`now()`,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, docRow.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PREBOARDING_DOCUMENT_SUBMITTED",
      entityTable: "employee_documents",
      entityId: docRow.docId,
      ouId: empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { doc_status: docRow.docStatus },
      afterJson: {
        doc_status: "SUBMITTED",
        doc_av_scan_status: "CLEAN",
        doc_mime_type: inspection.detectedMimeType,
        doc_file_bytes: inspection.byteLength,
        doc_sha256_hash: inspection.sha256Hex,
        doc_is_health_spi: docRow.docIsHealthSpi,
        summary: `Verified magic bytes (${inspection.detectedMimeType}), AV CLEAN, and SHA-256 for candidate upload "${docRow.docTitle}".`,
      },
    });

    return {
      ok: true as const,
      docId: docRow.docId,
      docStatus: "SUBMITTED",
      docAvScanStatus: "CLEAN",
      sha256Hex: inspection.sha256Hex,
      sizeBytes: inspection.byteLength,
      mimeType: inspection.detectedMimeType,
      message: `Uploaded "${docRow.docFileName ?? docRow.docTitle}" (${inspection.detectedMimeType} verified, AV CLEAN, SHA-256 recorded).`,
    };
  });
}

// =============================================================================
// 5. Candidate Tier-1 RA 8792 E-Sign (`POST /api/esign/me/[esgId]/sign`)
// =============================================================================
export async function signPreBoardingEnvelope(
  ctx: VerifiedSessionContext,
  esgId: string,
  input: z.infer<typeof vaultEsignSignSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly esgId: string;
  readonly docId: string;
  readonly sha256Hex: string;
  readonly signedAtIso: string;
  readonly objectKey: string;
  readonly message: string;
}> {
  const { orgId, memId, empId, empOuId } = assertPreBoardingSessionContext(ctx);
  const storage = getStorageProvider();

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [empRow], [esgRow]] = await Promise.all([
      tx
        .select({ orgName: organizations.orgName })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(employees)
        .where(and(eq(employees.empOrgId, orgId), eq(employees.empId, empId)))
        .limit(1),
      tx
        .select()
        .from(esignEnvelopes)
        .where(
          and(
            eq(esignEnvelopes.esgOrgId, orgId),
            eq(esignEnvelopes.esgId, esgId)
          )
        )
        .limit(1),
    ]);

    if (!empRow) {
      throw new ModuleError(
        404,
        "404_CANDIDATE_NOT_FOUND",
        "Candidate pre-boarding record could not be found."
      );
    }
    if (!esgRow) {
      throw new ModuleError(
        404,
        "404_ENVELOPE_NOT_FOUND",
        "Requested e-sign envelope could not be found."
      );
    }
    if (esgRow.esgEmpId !== empId) {
      throw new AuthzError(
        403,
        "403_PRE_BOARDING_SANDBOX_ISOLATED",
        "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidates may sign only their own Day-1 envelopes."
      );
    }

    const [docRow] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, esgRow.esgDocId)
        )
      )
      .limit(1);

    if (!docRow) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Backing document row for this envelope could not be found."
      );
    }

    const [tplRow] = docRow.docTplId
      ? await tx
          .select()
          .from(documentTemplates)
          .where(eq(documentTemplates.tplId, docRow.docTplId))
          .limit(1)
      : [undefined];

    if (
      esgRow.esgRequiresNotarization ||
      tplRow?.tplRequiresNotarization ||
      docRow.docCategory === "NOTARIZED_ENF_DOC"
    ) {
      const guard = evaluateTier2EnfNotarizationGuard({
        doc_id: docRow.docId,
        doc_title: docRow.docTitle,
      });
      throw new ModuleError(
        409,
        "409_REQUIRES_ENF_NOTARIZATION",
        guard.message
      );
    }

    if (esgRow.esgStatus === "SIGNED") {
      throw new ModuleError(
        409,
        "409_ALREADY_SIGNED",
        `"${docRow.docTitle}" has already been executed and cryptographically sealed.`
      );
    }

    const profile = extractCandidateProfile(empRow);
    if (!isCandidateProfileComplete(profile)) {
      throw new ModuleError(
        422,
        "422_PROFILE_INCOMPLETE",
        "Complete and save your Single-Entry Personal Info & Statutory IDs (Tab 1) before signing Day-1 legal documents."
      );
    }

    if (!input.consentChecked) {
      throw new ModuleError(
        422,
        "422_EXPLICIT_CONSENT_REQUIRED",
        "422 Unprocessable Entity (422_EXPLICIT_CONSENT_REQUIRED): Explicit affirmative consent under RA 8792 & NPC Advisory 2025-02 is required."
      );
    }

    const cleanedSignature = input.typedSignature.trim();
    if (cleanedSignature.length < 3) {
      throw new ModuleError(
        422,
        "422_SIGNATURE_REQUIRED",
        "Type your full legal name (at least 3 characters) to execute this Tier-1 RA 8792 electronic signature."
      );
    }

    const signedAt = new Date();
    const signedAtIso = signedAt.toISOString();
    const orgName = orgRow?.orgName ?? ctx.activeOrg!.orgName;
    const rawBody =
      esgRow.esgRenderedBodySnapshot ??
      tplRow?.tplBodyMarkdown ??
      docRow.docTitle;
    const frozenBody = interpolateDay1Template({
      templateBody: rawBody,
      profile,
      hire: {
        emp_legal_full_name: profile.legalFullName,
        emp_job_title: empRow.empJobTitle,
        emp_target_start_date:
          empRow.empTargetStartDate ?? signedAtIso.slice(0, 10),
      },
      orgName,
    });

    const frozenPdf = buildFrozenEsignPdfBuffer({
      orgName,
      docId: docRow.docId,
      esgId: esgRow.esgId,
      docTitle: docRow.docTitle,
      tplCode: tplRow?.tplCode ?? `TPL-${docRow.docCategory}`,
      tplVersion: tplRow?.tplVersion ?? "v2026.1",
      renderedBody: frozenBody,
      signerName: empRow.empLegalFullName,
      signerEmail: ctx.user.email,
      typedSignature: cleanedSignature,
      signedAtIso,
      signerIpAddress: requestMeta.ipAddress ?? "198.51.100.1",
      signerUserAgent: requestMeta.userAgent ?? "Loombrace Web",
    });

    const safePdfName = `${docRow.docTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48)}-signed.pdf`;
    const objectKey = buildCanonicalVaultObjectKey({
      orgId,
      empId,
      docId: docRow.docId,
      fileName: safePdfName,
    });

    const stored = await storage.putFrozenDocumentBuffer({
      objectKey,
      buffer: frozenPdf.buffer,
      mimeType: "application/pdf",
    });

    await tx
      .update(esignEnvelopes)
      .set({
        esgStatus: "SIGNED",
        esgSignerUsrId: ctx.user.id,
        esgSignerEmail: ctx.user.email,
        esgConsentChecked: true,
        esgTypedSignature: cleanedSignature,
        esgRenderedBodySnapshot: frozenBody,
        esgPdfSha256Hash: stored.sha256Hex,
        esgSignerIpAddress: requestMeta.ipAddress ?? "198.51.100.1",
        esgSignerUserAgent: requestMeta.userAgent ?? "Loombrace Web",
        esgSignedAt: signedAt,
        esgUpdatedAt: sql`now()`,
      })
      .where(eq(esignEnvelopes.esgId, esgRow.esgId));

    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "CIVIL_CONTRACT_4Y",
        docStorageObjectKey: stored.objectKey,
        docFileName: safePdfName,
        docMimeType: "application/pdf",
        docFileBytes: stored.byteLength,
        docSha256Hash: stored.sha256Hex,
        docSubmittedAt: signedAt,
        docVerifiedAt: signedAt,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, docRow.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PREBOARDING_ESIGN_EXECUTED",
      entityTable: "esign_envelopes",
      entityId: esgRow.esgId,
      ouId: empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { esg_status: esgRow.esgStatus },
      afterJson: {
        esg_status: "SIGNED",
        esg_pdf_sha256_hash: stored.sha256Hex,
        doc_id: docRow.docId,
        doc_storage_object_key: stored.objectKey,
        summary: `Candidate executed Tier-1 RA 8792 e-signature on "${docRow.docTitle}" and froze PDF (${stored.sha256Hex.slice(0, 16)}…).`,
      },
    });

    return {
      ok: true as const,
      esgId: esgRow.esgId,
      docId: docRow.docId,
      sha256Hex: stored.sha256Hex,
      signedAtIso,
      objectKey: stored.objectKey,
      message: `Signed "${docRow.docTitle}" under Tier-1 RA 8792 and archived frozen PDF with Certificate of Completion.`,
    };
  });
}
