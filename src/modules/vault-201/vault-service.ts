import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import {
  documentTemplates,
  employeeDocuments,
  esignEnvelopes,
} from "@/db/schema/04-vault-esign";
import { attendanceLogs, breakLogs } from "@/db/schema/05-attendance";
import {
  auditLogs,
  securityIncidents,
} from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertCanAccessPeme,
  assertNotSelfApproval,
  assertOuScope,
  AuthzError,
  requireAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  WORKSPACE_CHECKLIST_TEMPLATES,
  type WorkspaceChecklistTemplate,
  type WorkspaceDisposalCertificate,
  type WorkspaceDolePacketSummary,
} from "@/lib/fixtures/workspace-hr-ops";
import type {
  WorkspaceDtrException,
  WorkspaceDtrSummaryRow,
} from "@/lib/fixtures/workspace-operations";
import { SYNTHETIC_DPO_ALERT_HOST } from "@/lib/fixtures/workspace-probation-compliance";
import type {
  WorkspaceEsignCertificate,
  WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import {
  buildCanonicalVaultObjectKey,
  buildDisposalCertificateObjectKey,
  computeSha256Hex,
  getStorageMode,
  getStorageProvider,
  inspectRawFileBytes,
  putMemoryFallbackUploadObject,
  sanitizeRfc6266Filename,
  type PresignedDownloadUrlResult,
  type PresignedUploadUrlResult,
} from "@/lib/providers/storage";
import {
  addCalendarDaysIso,
  buildDoleInspectionPacket,
  computeStatutoryRetentionUntil,
  DEFAULT_WAIVER_DAYS,
  PRESIGN_ANOMALY_THRESHOLD,
} from "@/lib/workspace/hr-ops";
import {
  DTR_EXCEPTION_TYPE_LABELS,
  evaluateTier2EnfNotarizationGuard,
} from "@/lib/workspace/self-service";
import type { AuthzEmployeeNode } from "@/lib/workspace/team-access";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import { mapSecurityIncidentToDto } from "@/modules/compliance/service";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import {
  buildEnfArchivePdfBuffer,
  buildFrozenEsignPdfBuffer,
} from "@/modules/vault-201/pdf-generator";
import type {
  vaultChecklistSwapSchema,
  vaultDisposeDocumentSchema,
  vaultEnfArchiveSchema,
  vaultEsignSignSchema,
  vaultLegalHoldSchema,
  vaultPresignGetSchema,
  vaultReviewDocumentSchema,
  vaultUploadCompleteSchema,
  vaultUploadIntentSchema,
} from "@/modules/vault-201/schemas";

export type DbDocCategory = typeof employeeDocuments.$inferInsert.docCategory;
export type DbRetentionClass =
  typeof employeeDocuments.$inferInsert.docRetentionClass;

const TEN_MINUTES_MS = 10 * 60 * 1000;

export function mapTemplateCodeToDocCategory(tplCode: string): DbDocCategory {
  const code = tplCode.trim().toUpperCase();
  if (code.includes("PEME") || code === "HEALTH_PEME") return "HEALTH_PEME";
  if (code.includes("DAY1") || code.includes("PROB-DAY1")) return "DAY1_STANDARDS";
  if (code.includes("CONTRACT") || code.includes("OFFER")) return "CONTRACT_OFFER";
  if (code.includes("PRIVACY")) return "PRIVACY_CONSENT";
  if (code.includes("NDA")) return "NDA_IP";
  if (code.includes("SSS")) return "GOV_SSS";
  if (code.includes("BIR-2316") || code === "GOV_BIR2316") return "GOV_BIR2316";
  if (code.includes("TIN") || code.includes("1902")) return "GOV_TIN_BIR1902";
  if (code.includes("PHILHEALTH") || code.includes("MDR")) return "GOV_PHILHEALTH";
  if (code.includes("PAGIBIG") || code.includes("HDMF")) return "GOV_PAGIBIG";
  if (code.includes("PSA")) return "GOV_PSA";
  if (code.includes("NBI")) return "GOV_NBI";
  if (code.includes("ENF") || code.includes("NOTAR")) return "NOTARIZED_ENF_DOC";
  if (code.includes("GLOBAL-RTW") || code === "GLOBAL_RTW_ID") return "GLOBAL_RTW_ID";
  if (code.includes("GLOBAL-TAX") || code === "GLOBAL_TAX_ID") return "GLOBAL_TAX_ID";
  if (code.includes("OSH") || code.includes("HANDBOOK") || code.includes("POLICY")) {
    return "HANDBOOK_POLICY";
  }
  if (code.includes("PAYSLIP")) return "PAYSLIP";
  if (code.includes("PERF")) return "PERFORMANCE_REVIEW";
  if (code.includes("COE") || code === "CERTIFICATE_OF_EMPLOYMENT") {
    return "CERTIFICATE_OF_EMPLOYMENT";
  }
  if (code.includes("EXT")) return "PROBATION_EXTENSION";
  return "OTHER";
}

export function defaultRetentionForCategory(
  category: DbDocCategory
): DbRetentionClass {
  if (category === "GOV_SSS") return "SSS_CONTRIBUTION_20Y";
  if (
    category === "GOV_BIR2316" ||
    category === "GOV_TIN_BIR1902" ||
    category === "PAYSLIP"
  ) {
    return "TAX_BIR_5Y";
  }
  if (
    category === "CONTRACT_OFFER" ||
    category === "DAY1_STANDARDS" ||
    category === "NDA_IP" ||
    category === "PRIVACY_CONSENT" ||
    category === "PROBATION_EXTENSION" ||
    category === "NOTARIZED_ENF_DOC" ||
    category === "PERFORMANCE_REVIEW" ||
    category === "CERTIFICATE_OF_EMPLOYMENT"
  ) {
    return "CIVIL_CONTRACT_4Y";
  }
  return "LABOR_DOLE_3Y";
}

export function resolveChecklistTemplatePreset(
  rawCodeOrId: string
): WorkspaceChecklistTemplate | null {
  const norm = rawCodeOrId.trim().toUpperCase();
  if (
    norm === "PH_STANDARD" ||
    norm === "PH_STANDARD_201" ||
    norm === "CHK-PH-STANDARD"
  ) {
    return (
      WORKSPACE_CHECKLIST_TEMPLATES.find((t) => t.chk_id === "chk-ph-standard") ??
      null
    );
  }
  if (
    norm === "PH_BPO_NIGHT" ||
    norm === "PH_BPO_NIGHT_201" ||
    norm === "CHK-PH-BPO-NIGHT"
  ) {
    return (
      WORKSPACE_CHECKLIST_TEMPLATES.find(
        (t) => t.chk_id === "chk-ph-bpo-night"
      ) ?? null
    );
  }
  if (
    norm === "GLOBAL_REMOTE" ||
    norm === "GLOBAL_REMOTE_201" ||
    norm === "CHK-GLOBAL-REMOTE"
  ) {
    return (
      WORKSPACE_CHECKLIST_TEMPLATES.find(
        (t) => t.chk_id === "chk-global-remote"
      ) ?? null
    );
  }
  return (
    WORKSPACE_CHECKLIST_TEMPLATES.find(
      (t) =>
        t.chk_id.toUpperCase() === norm || t.chk_code.toUpperCase() === norm
    ) ?? null
  );
}

function assertTenantVaultContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant 201 vault records."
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
    !ctx.memberContext ||
    !ctx.entitlements
  ) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for 201 Vault operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

/**
 * Enforces PEME Health SPI Wall (`SEC-02`) translating `PEOPLE_MANAGER` blocks
 * into `403_HEALTH_SPI_ISOLATED` while preserving `assertCanAccessPeme` invariants.
 */
function enforcePemeWallOrThrow(
  ctx: VerifiedSessionContext,
  targetOuPath: string,
  options: { readonly targetEmpId: string; readonly allowSelfSubjectCopy: boolean }
): void {
  try {
    assertCanAccessPeme(ctx, targetOuPath, options);
  } catch (err) {
    if (err instanceof AuthzError && err.code === "403_PEME_MANAGER_BLOCKED") {
      throw new ModuleError(
        403,
        "403_HEALTH_SPI_ISOLATED",
        "403 Forbidden (403_HEALTH_SPI_ISOLATED): People Managers are strictly blocked from accessing HEALTH_PEME clinical records under RA 10173 Sec. 26(b). Zero clinical metadata disclosed."
      );
    }
    throw err;
  }
}

function isHrVaultReviewer(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.capabilities.has("vault.documents.verify") &&
    (ctx.baseAccessLevel === "ORG_OWNER" ||
      ctx.baseAccessLevel === "PEOPLE_ADMIN")
  );
}

function isManagerRole(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.baseAccessLevel === "PEOPLE_MANAGER" ||
    (ctx.capabilities.has("onboarding.readiness.view_reports") &&
      !ctx.capabilities.has("vault.health_peme.read"))
  );
}

function deriveDocTypeFromCategory(
  category: DbDocCategory
): WorkspaceSelfDocument["doc_type"] {
  if (category === "HEALTH_PEME") return "HEALTH_PEME";
  if (category === "NOTARIZED_ENF_DOC") return "NOTARIZED_ENF";
  if (category === "PROBATION_EXTENSION") return "PROBATION_EXTENSION";
  if (category === "PERFORMANCE_REVIEW") return "PERFORMANCE_REVIEW";
  if (category === "CERTIFICATE_OF_EMPLOYMENT") {
    return "CERTIFICATE_OF_EMPLOYMENT";
  }
  if (
    category === "GOV_BIR2316" ||
    category === "GOV_TIN_BIR1902" ||
    category === "PAYSLIP"
  ) {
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

function computeWaiverDaysRemaining(waiverDueAt: string | null): number | null {
  if (!waiverDueAt) return null;
  const dueMs = Date.parse(`${waiverDueAt}T23:59:59Z`);
  if (!Number.isFinite(dueMs)) return null;
  return Math.max(0, Math.ceil((dueMs - Date.now()) / 86_400_000));
}

export function mapDbDocumentToSelfDto(params: {
  readonly doc: typeof employeeDocuments.$inferSelect;
  readonly esg?: typeof esignEnvelopes.$inferSelect;
  readonly tpl?: typeof documentTemplates.$inferSelect;
  readonly verifiedByName?: string | null;
  readonly signerFallbackName?: string;
}): WorkspaceSelfDocument {
  const { doc, esg, tpl, verifiedByName, signerFallbackName } = params;
  const isSigned = esg?.esgStatus === "SIGNED";
  const isNotarized =
    doc.docCategory === "NOTARIZED_ENF_DOC" ||
    Boolean(esg?.esgRequiresNotarization) ||
    Boolean(tpl?.tplRequiresNotarization);
  const requiresEsign =
    !isNotarized && (Boolean(esg) || Boolean(tpl?.tplRequiresEsign));
  const mappedAvStatus: WorkspaceSelfDocument["doc_av_scan_status"] =
    !doc.docFileName && !doc.docStorageObjectKey
      ? "NOT_APPLICABLE"
      : doc.docAvScanStatus === "CLEAN"
        ? "CLEAN"
        : doc.docAvScanStatus === "PENDING"
          ? "PENDING"
          : "INFECTED";

  const waiverDaysRemaining = computeWaiverDaysRemaining(doc.docWaiverDueAt);
  const clauses = tpl?.tplBodyMarkdown
    ? tpl.tplBodyMarkdown
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return {
    doc_id: doc.docId,
    doc_org_id: doc.docOrgId,
    doc_emp_id: doc.docEmpId,
    doc_ou_id: doc.docOuId,
    doc_tpl_code: tpl?.tplCode ?? doc.docCategory,
    doc_tpl_version: tpl?.tplVersion ?? "v2026.1",
    doc_title: doc.docTitle,
    doc_type: deriveDocTypeFromCategory(doc.docCategory),
    doc_is_health_spi: doc.docIsHealthSpi,
    doc_av_scan_status: mappedAvStatus,
    doc_storage_object_key: doc.docStorageObjectKey ?? null,
    doc_status: doc.docStatus,
    doc_retention_class: doc.docRetentionClass,
    doc_retention_until: doc.docRetentionUntil ?? "2030-01-01",
    doc_waiver_days_remaining: waiverDaysRemaining,
    doc_waiver_window_days: doc.docWaiverDueAt ? DEFAULT_WAIVER_DAYS : null,
    doc_waiver_due_at: doc.docWaiverDueAt,
    doc_rejection_reason: doc.docRejectionReason,
    doc_legal_hold: doc.docLegalHold,
    doc_legal_hold_reason: doc.docLegalHoldReason,
    doc_legal_hold_set_by_mem_id: doc.docLegalHoldSetByMemId,
    doc_legal_hold_set_at_utc: doc.docLegalHoldSetAt
      ? doc.docLegalHoldSetAt.toISOString()
      : null,
    doc_disposed_at_utc: doc.docDisposedAt
      ? doc.docDisposedAt.toISOString()
      : null,
    doc_disposal_cert_id: doc.docDisposedAt
      ? `CERT-${doc.docId.slice(0, 8).toUpperCase()}`
      : null,
    doc_notary_commission_no: doc.docNotaryCommissionNo,
    doc_edst_stamp_ref: doc.docEdstStampRef,
    doc_ren_video_ref: doc.docRenVideoRef,
    doc_enf_provider: doc.docEnfProvider,
    doc_file_name: doc.docFileName
      ? sanitizeRfc6266Filename(doc.docFileName)
      : null,
    doc_mime_type: doc.docMimeType ?? null,
    doc_file_bytes: doc.docFileBytes ?? null,
    doc_submitted_at_utc: doc.docSubmittedAt
      ? doc.docSubmittedAt.toISOString()
      : null,
    doc_verified_by_name: verifiedByName ?? null,
    doc_verified_at_utc: doc.docVerifiedAt
      ? doc.docVerifiedAt.toISOString()
      : null,
    doc_sha256_preview: doc.docSha256Hash ?? "pending-upload",
    tpl_requires_esign: requiresEsign,
    tpl_requires_notarization: isNotarized,
    esg_id: esg?.esgId ?? null,
    esg_tier: isNotarized
      ? "TIER_2_SC_ENF"
      : requiresEsign
        ? "TIER_1_RA8792"
        : null,
    esg_body_clauses: clauses,
    esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
    esg_certificate: isSigned
      ? {
          esg_id: esg!.esgId,
          esg_signer_usr_id: esg!.esgSignerUsrId ?? doc.docEmpId,
          esg_signer_email: esg!.esgSignerEmail,
          esg_typed_signature:
            esg!.esgTypedSignature ?? signerFallbackName ?? "Verified Signer",
          esg_signed_at: (
            esg!.esgSignedAt ?? esg!.esgUpdatedAt
          ).toISOString(),
          esg_signer_ip_address: esg!.esgSignerIpAddress ?? "0.0.0.0",
          esg_signer_user_agent:
            esg!.esgSignerUserAgent ?? "Loombrace Web Client",
          esg_tpl_code: tpl?.tplCode ?? doc.docCategory,
          esg_tpl_version: tpl?.tplVersion ?? "v2026.1",
          esg_pdf_sha256_hash:
            esg!.esgPdfSha256Hash ?? doc.docSha256Hash ?? "verified",
          esg_consent_recorded: true,
          esg_statutory_basis:
            "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
        }
      : null,
  };
}

/**
 * `GET /api/workspace/vault`: OU-scoped 201 document list, templates, envelopes,
 * retention queue, and rolling 10-minute `DOC_PRESIGN_GET` meter.
 *
 * Unconditionally strips `doc_is_health_spi = true` (`HEALTH_PEME`) from
 * `PEOPLE_MANAGER` queries (`SEC-02`).
 */
export async function listVaultOverview(ctx: VerifiedSessionContext) {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  const hrReviewer = isHrVaultReviewer(ctx);
  if (hrReviewer) {
    requireAal2(ctx);
  }

  return withTenantContext(orgId, async (tx) => {
    const tenMinsAgo = new Date(Date.now() - TEN_MINUTES_MS);
    const [docRows, tplRows, esgRows, unitRows, empRows, presignAuditRows] =
      await Promise.all([
        tx
          .select()
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docOrgId, orgId))
          .orderBy(desc(employeeDocuments.docUpdatedAt)),
        tx
          .select()
          .from(documentTemplates)
          .where(
            and(
              eq(documentTemplates.tplOrgId, orgId),
              eq(documentTemplates.tplIsActive, true)
            )
          )
          .orderBy(asc(documentTemplates.tplCode)),
        tx
          .select()
          .from(esignEnvelopes)
          .where(eq(esignEnvelopes.esgOrgId, orgId)),
        tx
          .select()
          .from(orgUnits)
          .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
        tx
          .select({
            empId: employees.empId,
            empMemId: employees.empMemId,
            empLegalFullName: employees.empLegalFullName,
          })
          .from(employees)
          .where(eq(employees.empOrgId, orgId)),
        tx
          .select({
            audId: auditLogs.audId,
            audEntityId: auditLogs.audEntityId,
            audCreatedAt: auditLogs.audCreatedAt,
          })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audOrgId, orgId),
              eq(auditLogs.audActorMemId, memId),
              eq(auditLogs.audAction, "DOC_PRESIGN_GET"),
              gte(auditLogs.audCreatedAt, tenMinsAgo)
            )
          )
          .orderBy(desc(auditLogs.audCreatedAt)),
      ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const tplById = new Map(tplRows.map((t) => [t.tplId, t]));
    const esgByDocId = new Map(esgRows.map((e) => [e.esgDocId, e]));
    const nameByEmpId = new Map(empRows.map((e) => [e.empId, e.empLegalFullName]));
    const nameByMemId = new Map<string, string>();
    for (const emp of empRows) {
      if (emp.empMemId) nameByMemId.set(emp.empMemId, emp.empLegalFullName);
    }

    const canReadPemeAsHr =
      ctx.capabilities.has("vault.health_peme.read") &&
      ctx.session.isAal2 &&
      !isManagerRole(ctx);

    const visibleDocs = docRows
      .filter((doc) => {
        // SEC-02: Unconditionally strip HEALTH_PEME from PEOPLE_MANAGER queries
        if (doc.docIsHealthSpi || doc.docCategory === "HEALTH_PEME") {
          if (isManagerRole(ctx)) return false;
          if (!canReadPemeAsHr && doc.docEmpId !== ctx.employee?.empId) {
            return false;
          }
        }
        if (ctx.isGlobalScope) return true;
        if (ctx.isOuScopedHr) {
          const unit = unitById.get(doc.docOuId);
          if (!unit) return false;
          try {
            assertOuScope(ctx, unit.ouMaterializedPath);
            return true;
          } catch {
            return false;
          }
        }
        return doc.docEmpId === ctx.employee?.empId;
      })
      .map((doc) =>
        mapDbDocumentToSelfDto({
          doc,
          esg: esgByDocId.get(doc.docId),
          tpl: doc.docTplId ? tplById.get(doc.docTplId) : undefined,
          verifiedByName: doc.docVerifiedByMemId
            ? nameByMemId.get(doc.docVerifiedByMemId) ?? null
            : null,
          signerFallbackName: nameByEmpId.get(doc.docEmpId),
        })
      );

    const visibleDocIds = new Set(visibleDocs.map((d) => d.doc_id));
    const visibleEnvelopes = esgRows
      .filter((e) => visibleDocIds.has(e.esgDocId))
      .map((e) => ({
        esgId: e.esgId,
        docId: e.esgDocId,
        empId: e.esgEmpId,
        status: e.esgStatus,
        requiresNotarization: e.esgRequiresNotarization,
        consentChecked: e.esgConsentChecked,
        signedAtUtc: e.esgSignedAt ? e.esgSignedAt.toISOString() : null,
        pdfSha256Hash: e.esgPdfSha256Hash,
      }));

    const todayIso = new Date().toISOString().slice(0, 10);
    const retentionQueue = visibleDocs.filter(
      (doc) =>
        doc.doc_status === "DISPOSED" ||
        doc.doc_legal_hold === true ||
        doc.doc_retention_until <= todayIso
    );

    return {
      ok: true as const,
      storageMode: getStorageMode(),
      maxFileBytes: ctx.entitlements!.maxFileBytes,
      rolling10MinPresignCount: presignAuditRows.length,
      presignAnomalyThreshold: PRESIGN_ANOMALY_THRESHOLD,
      documents: visibleDocs,
      templates: tplRows.map((t) => ({
        tplId: t.tplId,
        tplCode: t.tplCode,
        tplVersion: t.tplVersion,
        tplTitle: t.tplTitle,
        tplJurisdiction: t.tplJurisdiction,
        tplDocCategory: t.tplDocCategory,
        tplRetentionClass: t.tplRetentionClass,
        tplIsHealthSpi: t.tplIsHealthSpi,
        tplRequiresEsign: t.tplRequiresEsign,
        tplRequiresNotarization: t.tplRequiresNotarization,
      })),
      envelopes: visibleEnvelopes,
      retentionQueue,
    };
  });
}

/**
 * `POST /api/workspace/vault/upload-intent`:
 * Enforces `ent_max_file_bytes` & MIME allowlist, creates/updates the
 * `employee_documents` slot (`doc_av_scan_status = 'PENDING'`, server-derived
 * `doc_is_health_spi`), and returns a 60-second single-object pre-signed PUT URL.
 */
export async function createVaultUploadIntent(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof vaultUploadIntentSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly intent: PresignedUploadUrlResult;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  const hrReviewer = isHrVaultReviewer(ctx);
  if (hrReviewer) {
    requireAal2(ctx);
  } else if (!ctx.capabilities.has("self.vault.view_own") || !ctx.employee) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} cannot upload 201 documents.`
    );
  }

  const maxFileBytes = ctx.entitlements!.maxFileBytes;
  const storage = getStorageProvider();

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    let targetDocId: string;
    let targetEmpId: string;
    let targetOuId: string;

    if (input.docId) {
      const [existingDoc] = await tx
        .select()
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docId, input.docId)
          )
        )
        .limit(1);

      if (!existingDoc) {
        throw new ModuleError(
          404,
          "404_DOCUMENT_NOT_FOUND",
          "Target 201 document slot could not be found."
        );
      }

      const [unitRow] = await tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, existingDoc.docOuId))
        .limit(1);

      const isSelfOwned = existingDoc.docEmpId === ctx.employee?.empId;
      if (isSelfOwned) {
        // Allowed under self.vault.view_own
      } else if (hrReviewer) {
        if (!unitRow) {
          throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
        }
        assertOuScope(ctx, unitRow.ouMaterializedPath);
        if (existingDoc.docIsHealthSpi || existingDoc.docCategory === "HEALTH_PEME") {
          enforcePemeWallOrThrow(ctx, unitRow.ouMaterializedPath, {
            targetEmpId: existingDoc.docEmpId,
            allowSelfSubjectCopy: false,
          });
        }
      } else {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_VAULT_DENIED",
          "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): You may only upload files to your own 201 document slots."
        );
      }

      if (existingDoc.docCategory === "NOTARIZED_ENF_DOC") {
        const guard = evaluateTier2EnfNotarizationGuard({
          doc_id: existingDoc.docId,
          doc_title: existingDoc.docTitle,
        });
        throw new ModuleError(409, guard.code, guard.message);
      }

      if (
        existingDoc.docStatus === "VERIFIED" ||
        existingDoc.docStatus === "DISPOSED"
      ) {
        throw new ModuleError(
          409,
          "409_SLOT_NOT_UPLOADABLE",
          `Document slot "${existingDoc.docTitle}" is ${existingDoc.docStatus} and cannot be overwritten.`
        );
      }

      targetDocId = existingDoc.docId;
      targetEmpId = existingDoc.docEmpId;
      targetOuId = existingDoc.docOuId;

      const intent = await storage.createPresignedUploadUrl({
        orgId,
        empId: targetEmpId,
        docId: targetDocId,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        maxFileBytes,
      });

      await tx
        .update(employeeDocuments)
        .set({
          docStorageObjectKey: intent.objectKey,
          docFileName: intent.safeFileName,
          docMimeType: intent.mimeType,
          docFileBytes: input.sizeBytes,
          docAvScanStatus: "PENDING",
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docId, targetDocId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "VAULT_UPLOAD_INTENT_CREATED",
        entityTable: "employee_documents",
        entityId: targetDocId,
        ouId: targetOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { doc_status: existingDoc.docStatus },
        afterJson: {
          doc_file_name: intent.safeFileName,
          doc_mime_type: intent.mimeType,
          doc_file_bytes: input.sizeBytes,
          storage_mode: intent.storageMode,
          summary: `Issued 60s pre-signed PUT upload intent for "${existingDoc.docTitle}" (${intent.safeFileName}).`,
        },
      });

      return {
        ok: true as const,
        docId: targetDocId,
        intent,
        message: `Issued 60-second direct upload URL for "${intent.safeFileName}".`,
      };
    }

    // Creating a brand-new 201 document slot
    targetEmpId = input.empId ?? ctx.employee?.empId ?? "";
    if (!targetEmpId) {
      throw new ModuleError(
        422,
        "422_EMPLOYEE_ID_REQUIRED",
        "Target employee ID is required when creating a new 201 document slot."
      );
    }

    const [targetEmp] = await tx
      .select()
      .from(employees)
      .where(
        and(eq(employees.empOrgId, orgId), eq(employees.empId, targetEmpId))
      )
      .limit(1);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target employee could not be found in this organization."
      );
    }

    const [targetUnit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetEmp.empOuId))
      .limit(1);

    if (!targetUnit) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target employee organization unit could not be found."
      );
    }

    const isSelf = targetEmp.empId === ctx.employee?.empId;
    if (!isSelf) {
      if (!hrReviewer) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_VAULT_DENIED",
          "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): You may only create 201 uploads for your own dossier."
        );
      }
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    }

    const category: DbDocCategory = input.docCategory ?? "OTHER";
    // Hardening #4: Unconditionally derive docIsHealthSpi server-side (chk_doc_peme_flag_sync)
    const isHealthSpi = category === "HEALTH_PEME";
    const retentionClass = defaultRetentionForCategory(category);
    const todayIso = new Date().toISOString().slice(0, 10);
    const retentionUntil = computeStatutoryRetentionUntil(
      retentionClass,
      todayIso
    );
    targetDocId = randomUUID();
    targetOuId = targetEmp.empOuId;

    const intent = await storage.createPresignedUploadUrl({
      orgId,
      empId: targetEmpId,
      docId: targetDocId,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      maxFileBytes,
    });

    const docTitle = input.docTitle?.trim() || intent.safeFileName;

    await tx.insert(employeeDocuments).values({
      docId: targetDocId,
      docOrgId: orgId,
      docEmpId: targetEmpId,
      docOuId: targetOuId,
      docTitle,
      docCategory: category,
      docIsHealthSpi: isHealthSpi,
      docStatus: "PENDING",
      docAvScanStatus: "PENDING",
      docRetentionClass: retentionClass,
      docRetentionUntil: retentionUntil,
      docStorageObjectKey: intent.objectKey,
      docFileName: intent.safeFileName,
      docMimeType: intent.mimeType,
      docFileBytes: input.sizeBytes,
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_UPLOAD_INTENT_CREATED",
      entityTable: "employee_documents",
      entityId: targetDocId,
      ouId: targetOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        doc_category: category,
        doc_is_health_spi: isHealthSpi,
        doc_file_name: intent.safeFileName,
        doc_mime_type: intent.mimeType,
        doc_file_bytes: input.sizeBytes,
        summary: `Created 201 slot "${docTitle}" and issued 60s pre-signed PUT URL.`,
      },
    });

    return {
      ok: true as const,
      docId: targetDocId,
      intent,
      message: `Created 201 slot "${docTitle}" and issued 60-second direct upload URL.`,
    };
  });
}

/**
 * `POST /api/workspace/vault/upload-complete`:
 * Inspects uploaded binary bytes from private storage (strictly forbidding
 * inline/base64 payloads when `storageMode === "s3"`), verifies magic bytes,
 * actual byte size `<= ent_max_file_bytes`, computes true SHA-256, runs AV/script
 * scanning, and transitions to `SUBMITTED` (`CLEAN`) or quarantines (`INFECTED`).
 */
export async function completeVaultUpload(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof vaultUploadCompleteSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly objectKey: string;
  readonly sha256Hex: string;
  readonly byteLength: number;
  readonly mimeType: string;
  readonly avScanStatus: "CLEAN";
  readonly docStatus: "SUBMITTED";
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  const hrReviewer = isHrVaultReviewer(ctx);
  if (hrReviewer) {
    requireAal2(ctx);
  }

  const storage = getStorageProvider();

  // Hardening #2: Strictly reject client-supplied inline/base64 bytes when live S3/R2 is active
  if (storage.mode === "s3" && input.inlineBase64 !== undefined) {
    throw new ModuleError(
      422,
      "422_INLINE_PAYLOAD_FORBIDDEN",
      "422 Unprocessable Entity (422_INLINE_PAYLOAD_FORBIDDEN): Live S3/R2 object storage is active; inline/base64 uploads are rejected. Upload bytes directly via the 60-second pre-signed PUT URL."
    );
  }

  const docContext = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, input.docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [unit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, doc.docOuId))
      .limit(1);

    const isSelf = doc.docEmpId === ctx.employee?.empId;
    if (!isSelf) {
      if (!hrReviewer) {
        throw new ModuleError(
          403,
          "403_CROSS_EMPLOYEE_VAULT_DENIED",
          "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): You may only finalize uploads on your own 201 slots."
        );
      }
      if (!unit) {
        throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
      }
      assertOuScope(ctx, unit.ouMaterializedPath);
    }

    if (!doc.docStorageObjectKey) {
      throw new ModuleError(
        422,
        "422_UPLOAD_INTENT_REQUIRED",
        "Request a 60-second upload intent before finalizing this 201 document."
      );
    }

    return {
      doc,
      expectedMimeType:
        input.expectedMimeType?.trim().toLowerCase() ||
        doc.docMimeType ||
        "application/pdf",
    };
  });

  const { doc, expectedMimeType } = docContext;
  const objectKey = doc.docStorageObjectKey!;

  // Strictly memory-mode fallback staging when S3_* env vars are absent (CI/dev)
  if (storage.mode === "memory" && input.inlineBase64) {
    const decoded = Buffer.from(input.inlineBase64, "base64");
    putMemoryFallbackUploadObject(objectKey, decoded, expectedMimeType);
  }

  let inspection;
  try {
    inspection = await storage.inspectAndScanUploadedObject({
      objectKey,
      expectedMimeType,
      maxFileBytes: ctx.entitlements!.maxFileBytes,
    });
  } catch (err) {
    // Reject spoofed/malformed/oversized bytes: quarantine status + cleanup object + audit log
    if (err instanceof ModuleError && err.code !== "404_UPLOADED_OBJECT_NOT_FOUND") {
      await storage.deleteStoredObject(objectKey).catch(() => {});
      await withTenantContext(orgId, async (tx) => {
        await tx
          .update(employeeDocuments)
          .set({
            docAvScanStatus: "QUARANTINED",
            docStorageObjectKey: null,
            docRejectionReason: err.message,
            docUpdatedAt: sql`now()`,
          })
          .where(eq(employeeDocuments.docId, doc.docId));

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "SYSTEM",
          action: "VAULT_UPLOAD_REJECTED",
          entityTable: "employee_documents",
          entityId: doc.docId,
          ouId: doc.docOuId,
          outcome: "BLOCKED",
          requestMeta,
          beforeJson: { doc_file_name: doc.docFileName },
          afterJson: {
            code: err.code,
            summary: `Rejected unsafe upload on "${doc.docTitle}": ${err.code}.`,
          },
        });
      });
    }
    throw err;
  }

  if (inspection.avScanStatus === "INFECTED") {
    await withTenantContext(orgId, async (tx) => {
      await tx
        .update(employeeDocuments)
        .set({
          docAvScanStatus: "INFECTED",
          docStatus: "NEEDS_RESUBMISSION",
          docSha256Hash: inspection.sha256Hex,
          docFileBytes: inspection.byteLength,
          docMimeType: inspection.detectedMimeType,
          docRejectionReason: inspection.scanNotes,
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docId, doc.docId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "SYSTEM",
        action: "VAULT_UPLOAD_QUARANTINED",
        entityTable: "employee_documents",
        entityId: doc.docId,
        ouId: doc.docOuId,
        outcome: "ALERT",
        requestMeta,
        beforeJson: { doc_av_scan_status: doc.docAvScanStatus },
        afterJson: {
          doc_av_scan_status: "INFECTED",
          doc_sha256_hash: inspection.sha256Hex,
          doc_file_bytes: inspection.byteLength,
          summary: `Quarantined infected upload on "${doc.docTitle}" (${inspection.sha256Hex.slice(0, 12)}).`,
        },
      });
    });

    throw new ModuleError(
      422,
      "422_AV_SCAN_NOT_CLEAN",
      `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): ${inspection.scanNotes} Downloads and HR verification are hard-blocked.`,
      {
        docId: doc.docId,
        avScanStatus: "INFECTED",
        sha256Hex: inspection.sha256Hex,
      }
    );
  }

  await withTenantContext(orgId, async (tx) => {
    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "SUBMITTED",
        docAvScanStatus: "CLEAN",
        docSha256Hash: inspection.sha256Hex,
        docFileBytes: inspection.byteLength,
        docMimeType: inspection.detectedMimeType,
        docRejectionReason: null,
        docSubmittedAt: sql`now()`,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_UPLOAD_COMPLETED",
      entityTable: "employee_documents",
      entityId: doc.docId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        doc_status: doc.docStatus,
        doc_av_scan_status: doc.docAvScanStatus,
      },
      afterJson: {
        doc_status: "SUBMITTED",
        doc_av_scan_status: "CLEAN",
        doc_sha256_hash: inspection.sha256Hex,
        doc_file_bytes: inspection.byteLength,
        doc_mime_type: inspection.detectedMimeType,
        summary: `Finalized verified upload for "${doc.docTitle}" (${inspection.detectedMimeType}, ${inspection.byteLength} bytes, AV CLEAN).`,
      },
    });
  });

  return {
    ok: true as const,
    docId: doc.docId,
    objectKey,
    sha256Hex: inspection.sha256Hex,
    byteLength: inspection.byteLength,
    mimeType: inspection.detectedMimeType,
    avScanStatus: "CLEAN",
    docStatus: "SUBMITTED",
    message: `Uploaded and verified "${doc.docFileName ?? doc.docTitle}" (${inspection.byteLength} bytes, AV CLEAN, SHA-256 recorded).`,
  };
}

/**
 * `POST /api/workspace/vault/documents/[docId]/presign-get`:
 * Enforces AAL2 MFA for `ORG_OWNER`/`PEOPLE_ADMIN`, PEME Wall (`403_HEALTH_SPI_ISOLATED`),
 * OU scope (`403_OUT_OF_OU_SCOPE`), AV cleanliness (`422_AV_SCAN_NOT_CLEAN`),
 * disposed check (`410_DOCUMENT_DISPOSED`), mints 60-second RFC 6266 attachment
 * pre-signed GET URL, logs `DOC_PRESIGN_GET` inside the transaction, and triggers
 * deduplicated `security_incidents` (`TRIAGE`) + `<15m` DPO/Owner `outbox_jobs`
 * alert when rolling 10-minute actor downloads exceed 25 (`> 25`).
 */
export async function presignVaultDocumentDownload(
  ctx: VerifiedSessionContext,
  docId: string,
  input: z.infer<typeof vaultPresignGetSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly url: string;
  readonly ttlSeconds: 60;
  readonly expiresAtUtc: string;
  readonly mimeType: string;
  readonly fileName: string;
  readonly fileBytes: number | null;
  readonly storageMode: "s3" | "memory";
  readonly headers: PresignedDownloadUrlResult["responseHeaders"];
  readonly descriptor: PresignedDownloadUrlResult;
  readonly rolling10MinCount: number;
  readonly threshold: number;
  readonly isAnomaly: boolean;
  readonly alertCode: "VAULT_PRESIGN_BURST_ANOMALY" | null;
  readonly incident: ReturnType<typeof mapSecurityIncidentToDto> | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  const storage = getStorageProvider();

  const result = await withTenantContext(orgId, async (tx) => {
    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Requested 201 document could not be found."
      );
    }

    const [unit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, doc.docOuId))
      .limit(1);

    const targetOuPath = unit?.ouMaterializedPath ?? "/hq/";
    const isSelf = doc.docEmpId === ctx.employee?.empId;
    const isHealthSpi = doc.docIsHealthSpi || doc.docCategory === "HEALTH_PEME";

    // 1. SEC-02 PEME Health SPI isolation wall (checked first so PEOPLE_MANAGER always receives 403_HEALTH_SPI_ISOLATED)
    if (isHealthSpi) {
      enforcePemeWallOrThrow(ctx, targetOuPath, {
        targetEmpId: doc.docEmpId,
        allowSelfSubjectCopy: isSelf && !isManagerRole(ctx),
      });
    } else if (
      ctx.baseAccessLevel === "ORG_OWNER" ||
      ctx.baseAccessLevel === "PEOPLE_ADMIN"
    ) {
      if (!ctx.capabilities.has("vault.documents.verify") && !isSelf) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden: Security group ${ctx.roleCode} lacks vault.documents.verify.`
        );
      }
      if (!isSelf) {
        assertOuScope(ctx, targetOuPath);
      }
      requireAal2(ctx);
    } else if (isSelf && ctx.capabilities.has("self.vault.view_own")) {
      // Employee accessing own non-PEME 201 copy under RA 10173 Sec. 16(c)
    } else {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_VAULT_DENIED",
        "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): Direct access to another employee's 201 document is blocked. Zero metadata disclosed."
      );
    }

    if (doc.docStatus === "DISPOSED") {
      throw new ModuleError(
        410,
        "410_DOCUMENT_DISPOSED",
        `410 Gone (410_DOCUMENT_DISPOSED): Document ${doc.docId} was certified disposed and its binary storage key was zeroed.`
      );
    }

    if (!doc.docStorageObjectKey || !doc.docFileName) {
      throw new ModuleError(
        422,
        "422_NO_BINARY_ATTACHED",
        "No uploaded binary is attached to this 201 document slot yet."
      );
    }

    if (doc.docAvScanStatus !== "CLEAN") {
      throw new ModuleError(
        422,
        "422_AV_SCAN_NOT_CLEAN",
        `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Antivirus scan status is ${doc.docAvScanStatus}. Pre-signed GET links are hard-blocked until status is CLEAN.`
      );
    }

    const descriptor = await storage.createPresignedDownloadUrl({
      objectKey: doc.docStorageObjectKey,
      downloadFileName: doc.docFileName,
      mimeType: doc.docMimeType ?? "application/pdf",
    });

    const burstCount =
      input.simulateBurstCount && isHrVaultReviewer(ctx)
        ? Math.min(30, Math.max(1, input.simulateBurstCount))
        : 1;

    for (let i = 0; i < burstCount; i += 1) {
      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "DOC_PRESIGN_GET",
        entityTable: "employee_documents",
        entityId: doc.docId,
        ouId: doc.docOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: null,
        afterJson: {
          doc_file_name: doc.docFileName,
          doc_is_health_spi: isHealthSpi,
          ttl_seconds: descriptor.ttlSeconds,
          storage_mode: descriptor.storageMode,
          summary: `Issued 60-second pre-signed GET URL for "${doc.docTitle}" (${doc.docFileName}).`,
        },
      });
    }

    // Rolling 10-minute DOC_PRESIGN_GET anomaly counter (`SEC-13`)
    const tenMinsAgo = new Date(Date.now() - TEN_MINUTES_MS);
    const [countRow] = await tx
      .select({ cnt: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.audOrgId, orgId),
          eq(auditLogs.audActorMemId, memId),
          eq(auditLogs.audAction, "DOC_PRESIGN_GET"),
          gte(auditLogs.audCreatedAt, tenMinsAgo)
        )
      );

    const rolling10MinCount = Number(countRow?.cnt ?? burstCount);
    const isAnomaly = rolling10MinCount > PRESIGN_ANOMALY_THRESHOLD;
    let createdIncidentRow: typeof securityIncidents.$inferSelect | null = null;
    let enqueuedOutboxId: string | null = null;

    if (isAnomaly) {
      const windowBucket = Math.floor(Date.now() / TEN_MINUTES_MS);
      const dedupeRefCode = `INC-ANOM-${memId.slice(0, 6).toUpperCase()}-${windowBucket}`;

      const [existingIncident] = await tx
        .select()
        .from(securityIncidents)
        .where(
          and(
            eq(securityIncidents.incOrgId, orgId),
            eq(securityIncidents.incRefCode, dedupeRefCode)
          )
        )
        .limit(1);

      if (existingIncident) {
        createdIncidentRow = existingIncident;
      } else {
        const discoveredAt = new Date();
        const due72h = new Date(discoveredAt.getTime() + 72 * 3_600_000);
        const due5d = new Date(discoveredAt.getTime() + 120 * 3_600_000);
        const [insertedInc] = await tx
          .insert(securityIncidents)
          .values({
            incOrgId: orgId,
            incRefCode: dedupeRefCode,
            incTitle: `201 Vault Pre-Signed Download Burst (${rolling10MinCount} in 10m)`,
            incDescription: `Automated anomaly detector recorded ${rolling10MinCount} DOC_PRESIGN_GET downloads within a rolling 10-minute window for actor ${ctx.memberContext!.emp_legal_full_name} (${memId}), exceeding threshold >${PRESIGN_ANOMALY_THRESHOLD}. Queued for DPO & Owner triage under NPC Circular 16-03.`,
            incStatus: "TRIAGE",
            incImpactConfidentiality: true,
            incImpactIntegrity: false,
            incImpactAvailability: false,
            incInvolvesSpi: true,
            incAffectedSubjectsCount: 1,
            incIsNotifiableBreach: true,
            incDiscoveredAt: discoveredAt,
            incNpc72hDueAt: due72h,
            incNpc5dFullDueAt: due5d,
            incRemediationSummary:
              "Automated vault anomaly alert created; awaiting DPO/Owner session review.",
            incReportingYear: discoveredAt.getUTCFullYear(),
            incCreatedByMemId: memId,
          })
          .returning();

        createdIncidentRow = insertedInc ?? null;

        if (createdIncidentRow) {
          const outboxRes = await enqueueOutboxJob(tx, {
            orgId,
            jobType: "SECURITY_INCIDENT_DPO_ALERT",
            idempotencyKey: `vault-presign-anomaly:${orgId}:${memId}:${windowBucket}`,
            payloadJson: {
              inc_id: createdIncidentRow.incId,
              inc_ref_code: createdIncidentRow.incRefCode,
              alert_code: "VAULT_PRESIGN_BURST_ANOMALY",
              actor_mem_id: memId,
              rolling_10min_count: rolling10MinCount,
              threshold: PRESIGN_ANOMALY_THRESHOLD,
              endpoint_host: SYNTHETIC_DPO_ALERT_HOST,
              involves_spi: true,
              is_notifiable_breach: true,
              npc_72h_due_at: due72h.toISOString(),
              sla_minutes: 15,
            },
          });
          enqueuedOutboxId = outboxRes.obxId;

          await writeAuditLog(tx, {
            orgId,
            actorUsrId: ctx.user.id,
            actorMemId: memId,
            actorType: "SYSTEM",
            action: "VAULT_PRESIGN_BURST_ANOMALY",
            entityTable: "security_incidents",
            entityId: createdIncidentRow.incId,
            ouId: doc.docOuId,
            outcome: "ALERT",
            requestMeta,
            beforeJson: null,
            afterJson: {
              inc_ref_code: createdIncidentRow.incRefCode,
              rolling_10min_count: rolling10MinCount,
              threshold: PRESIGN_ANOMALY_THRESHOLD,
              summary: `Raised VAULT_PRESIGN_BURST_ANOMALY (${rolling10MinCount} downloads in 10m > ${PRESIGN_ANOMALY_THRESHOLD}) -> ${createdIncidentRow.incRefCode}.`,
            },
          });
        }
      }
    }

    const safeFileName = sanitizeRfc6266Filename(doc.docFileName);
    const resolvedMimeType =
      doc.docMimeType ?? descriptor.responseHeaders["Content-Type"];

    return {
      descriptor,
      rolling10MinCount,
      isAnomaly,
      incident: createdIncidentRow
        ? {
            ...mapSecurityIncidentToDto(createdIncidentRow),
            inc_source: "VAULT_ANOMALY_DETECTOR" as const,
            inc_anomaly_actor_mem_id: memId,
          }
        : null,
      enqueuedOutboxId,
      docTitle: doc.docTitle,
      fileName: safeFileName,
      mimeType: resolvedMimeType,
      fileBytes: doc.docFileBytes ?? null,
    };
  });

  if (result.enqueuedOutboxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [result.enqueuedOutboxId] });
  }

  return {
    ok: true as const,
    docId,
    url: result.descriptor.presignedUrl,
    ttlSeconds: result.descriptor.ttlSeconds,
    expiresAtUtc: result.descriptor.expiresAtUtc,
    mimeType: result.mimeType,
    fileName: result.fileName,
    fileBytes: result.fileBytes,
    storageMode: result.descriptor.storageMode,
    headers: result.descriptor.responseHeaders,
    descriptor: result.descriptor,
    rolling10MinCount: result.rolling10MinCount,
    threshold: PRESIGN_ANOMALY_THRESHOLD,
    isAnomaly: result.isAnomaly,
    alertCode: result.isAnomaly ? "VAULT_PRESIGN_BURST_ANOMALY" : null,
    incident: result.incident,
    message: result.isAnomaly
      ? `Anomaly Alert (VAULT_PRESIGN_BURST_ANOMALY): ${result.rolling10MinCount} DOC_PRESIGN_GET downloads in 10 minutes exceeded threshold (>${PRESIGN_ANOMALY_THRESHOLD}). Logged ${result.incident?.inc_ref_code ?? "triage incident"} and queued <15m DPO/Owner alert.`
      : `Issued 60-second single-object pre-signed GET URL for ${result.fileName} (AAL2 verified, AV CLEAN).`,
  };
}

/**
 * `PATCH /api/workspace/vault/documents/[docId]/review`:
 * HR verification (`VERIFIED`, `NEEDS_RESUBMISSION`, `WAIVED`) with `requireAal2()`,
 * OU scope, PEME wall, and `assertNotSelfApproval()` (`403_SELF_VERIFICATION_BLOCKED`).
 */
export async function reviewVaultDocument(
  ctx: VerifiedSessionContext,
  docId: string,
  input: z.infer<typeof vaultReviewDocumentSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly docStatus: "VERIFIED" | "NEEDS_RESUBMISSION" | "WAIVED";
  readonly waiverDueAt: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.documents.verify")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.documents.verify capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [[unit], [ownerEmp]] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, doc.docOuId))
        .limit(1),
      tx
        .select({ empId: employees.empId, empMemId: employees.empMemId })
        .from(employees)
        .where(eq(employees.empId, doc.docEmpId))
        .limit(1),
    ]);

    const targetOuPath = unit?.ouMaterializedPath ?? "/hq/";
    if (doc.docIsHealthSpi || doc.docCategory === "HEALTH_PEME") {
      enforcePemeWallOrThrow(ctx, targetOuPath, {
        targetEmpId: doc.docEmpId,
        allowSelfSubjectCopy: false,
      });
    } else {
      assertOuScope(ctx, targetOuPath);
    }

    // E-02 Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`)
    const isOwnDoc =
      doc.docEmpId === ctx.employee?.empId ||
      (ownerEmp?.empMemId !== null &&
        ownerEmp?.empMemId !== undefined &&
        ownerEmp.empMemId === memId);
    if (isOwnDoc) {
      throw new ModuleError(
        403,
        "403_SELF_VERIFICATION_BLOCKED",
        `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks reviewing, verifying, or waiving your own 201 document (${doc.docId}). Route to another authorized HR reviewer.`
      );
    }
    if (ownerEmp?.empMemId) {
      try {
        assertNotSelfApproval(ctx, ownerEmp.empMemId);
      } catch (err) {
        if (err instanceof AuthzError && err.code === "403_SELF_APPROVAL_BLOCKED") {
          throw new ModuleError(
            403,
            "403_SELF_VERIFICATION_BLOCKED",
            `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks verifying your own 201 document (${doc.docId}).`
          );
        }
        throw err;
      }
    }

    if (doc.docStatus === "DISPOSED") {
      throw new ModuleError(
        409,
        "409_DOCUMENT_DISPOSED",
        `409 Conflict: Document ${doc.docId} has already been certified disposed.`
      );
    }

    if (input.decision === "VERIFIED") {
      if (doc.docFileName && doc.docAvScanStatus !== "CLEAN") {
        throw new ModuleError(
          422,
          "422_AV_SCAN_NOT_CLEAN",
          `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Cannot verify "${doc.docTitle}" while AV scan status is ${doc.docAvScanStatus}.`
        );
      }

      await tx
        .update(employeeDocuments)
        .set({
          docStatus: "VERIFIED",
          docRejectionReason: null,
          docWaiverDueAt: null,
          docVerifiedByMemId: memId,
          docVerifiedAt: sql`now()`,
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docId, doc.docId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "VAULT_DOCUMENT_VERIFIED",
        entityTable: "employee_documents",
        entityId: doc.docId,
        ouId: doc.docOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { doc_status: doc.docStatus },
        afterJson: {
          doc_status: "VERIFIED",
          summary: `Verified "${doc.docTitle}" (${doc.docId}).`,
        },
      });

      return {
        ok: true as const,
        docId: doc.docId,
        docStatus: "VERIFIED",
        waiverDueAt: null,
        message: `Marked "${doc.docTitle}" as VERIFIED.`,
      };
    }

    if (input.decision === "NEEDS_RESUBMISSION") {
      const cleanedReason = (input.rejectionReason ?? "").trim();
      if (cleanedReason.length < 8) {
        throw new ModuleError(
          422,
          "422_REJECTION_REASON_REQUIRED",
          "Provide a clear resubmission reason (at least 8 characters) so the employee knows what to correct."
        );
      }

      await tx
        .update(employeeDocuments)
        .set({
          docStatus: "NEEDS_RESUBMISSION",
          docRejectionReason: cleanedReason,
          docWaiverDueAt: null,
          docVerifiedByMemId: null,
          docVerifiedAt: null,
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docId, doc.docId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "VAULT_DOCUMENT_RESUBMISSION_REQUESTED",
        entityTable: "employee_documents",
        entityId: doc.docId,
        ouId: doc.docOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { doc_status: doc.docStatus },
        afterJson: {
          doc_status: "NEEDS_RESUBMISSION",
          doc_rejection_reason: cleanedReason,
          summary: `Requested resubmission on "${doc.docTitle}": ${cleanedReason}`,
        },
      });

      return {
        ok: true as const,
        docId: doc.docId,
        docStatus: "NEEDS_RESUBMISSION",
        waiverDueAt: null,
        message: `Requested resubmission on "${doc.docTitle}".`,
      };
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const waiverDueAt =
      input.waiverDueAt ?? addCalendarDaysIso(todayIso, DEFAULT_WAIVER_DAYS);

    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "WAIVED",
        docWaiverDueAt: waiverDueAt,
        docRejectionReason: null,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_DOCUMENT_WAIVED",
      entityTable: "employee_documents",
      entityId: doc.docId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { doc_status: doc.docStatus },
      afterJson: {
        doc_status: "WAIVED",
        doc_waiver_due_at: waiverDueAt,
        summary: `Granted conditional 15-day waiver on "${doc.docTitle}" (due ${waiverDueAt}).`,
      },
    });

    return {
      ok: true as const,
      docId: doc.docId,
      docStatus: "WAIVED",
      waiverDueAt,
      message: `Granted conditional waiver on "${doc.docTitle}" (due ${waiverDueAt}).`,
    };
  });
}

/**
 * `POST /api/workspace/vault/checklist-swap`:
 * Non-destructive checklist template swap (`PH_STANDARD`, `PH_BPO_NIGHT`,
 * `GLOBAL_REMOTE`). Adds missing required slots while NEVER deleting previously
 * uploaded `employee_documents` rows or R2 objects.
 */
export async function swapEmployeeChecklistTemplate(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof vaultChecklistSwapSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly empId: string;
  readonly targetTemplateCode: string;
  readonly addedCount: number;
  readonly preservedCount: number;
  readonly deletedFilesCount: 0;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.documents.verify")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.documents.verify capability.`
    );
  }
  requireAal2(ctx);

  const templatePreset = resolveChecklistTemplatePreset(
    input.targetTemplateCode
  );
  if (!templatePreset) {
    throw new ModuleError(
      422,
      "422_INVALID_CHECKLIST_TEMPLATE",
      `Unknown checklist template "${input.targetTemplateCode}". Use PH_STANDARD, PH_BPO_NIGHT, or GLOBAL_REMOTE.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [targetEmp] = await tx
      .select()
      .from(employees)
      .where(
        and(eq(employees.empOrgId, orgId), eq(employees.empId, input.empId))
      )
      .limit(1);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target employee could not be found."
      );
    }

    const [unit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetEmp.empOuId))
      .limit(1);

    if (!unit) {
      throw new ModuleError(404, "404_OU_NOT_FOUND", "Employee unit missing.");
    }
    assertOuScope(ctx, unit.ouMaterializedPath);

    const [existingDocs, orgTemplates] = await Promise.all([
      tx
        .select()
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docEmpId, targetEmp.empId),
            ne(employeeDocuments.docStatus, "DISPOSED")
          )
        ),
      tx
        .select()
        .from(documentTemplates)
        .where(eq(documentTemplates.tplOrgId, orgId)),
    ]);

    const tplByCode = new Map(
      orgTemplates.map((t) => [t.tplCode.toUpperCase(), t])
    );
    const existingKeys = new Set(
      existingDocs.map(
        (d) => `${d.docCategory}::${d.docTitle.trim().toLowerCase()}`
      )
    );
    const existingCategories = new Set(existingDocs.map((d) => d.docCategory));

    const todayIso = new Date().toISOString().slice(0, 10);
    let addedCount = 0;

    for (const slot of templatePreset.slots) {
      const category = mapTemplateCodeToDocCategory(slot.tpl_code);
      const key = `${category}::${slot.title.trim().toLowerCase()}`;
      // Avoid duplicating an existing slot of the same category or title
      if (existingKeys.has(key) || (category !== "OTHER" && existingCategories.has(category))) {
        continue;
      }

      // Hardening #4: unconditionally derive docIsHealthSpi = docCategory === "HEALTH_PEME"
      const isHealthSpi = category === "HEALTH_PEME";
      const linkedTpl = tplByCode.get(slot.tpl_code.toUpperCase());
      const retentionUntil = computeStatutoryRetentionUntil(
        slot.retention_class,
        todayIso
      );

      await tx.insert(employeeDocuments).values({
        docOrgId: orgId,
        docEmpId: targetEmp.empId,
        docOuId: targetEmp.empOuId,
        docTplId: linkedTpl?.tplId ?? null,
        docTitle: slot.title,
        docCategory: category,
        docIsHealthSpi: isHealthSpi,
        docStatus: "PENDING",
        docAvScanStatus: "PENDING",
        docRetentionClass: slot.retention_class,
        docRetentionUntil: retentionUntil,
      });

      existingKeys.add(key);
      existingCategories.add(category);
      addedCount += 1;
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_CHECKLIST_SWAPPED",
      entityTable: "employee_documents",
      entityId: targetEmp.empId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { existing_doc_count: existingDocs.length },
      afterJson: {
        target_template_code: templatePreset.chk_code,
        added_slots: addedCount,
        preserved_docs: existingDocs.length,
        deleted_files_count: 0,
        summary: `Applied non-destructive checklist template ${templatePreset.chk_code} to ${targetEmp.empLegalFullName}: added ${addedCount} slot(s), preserved ${existingDocs.length} existing record(s), 0 files deleted.`,
      },
    });

    return {
      ok: true as const,
      empId: targetEmp.empId,
      targetTemplateCode: templatePreset.chk_code,
      addedCount,
      preservedCount: existingDocs.length,
      deletedFilesCount: 0,
      message: `Applied ${templatePreset.chk_name} to ${targetEmp.empLegalFullName}: added ${addedCount} missing slot(s) and preserved ${existingDocs.length} existing 201 record(s) with 0 files deleted.`,
    };
  });
}

/**
 * `PATCH /api/workspace/vault/documents/[docId]/legal-hold`:
 * Toggles `doc_legal_hold` with required non-empty reason (preserving employee
 * RA 10173 Sec. 16(c) copy access).
 */
export async function toggleVaultLegalHold(
  ctx: VerifiedSessionContext,
  docId: string,
  input: z.infer<typeof vaultLegalHoldSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly docLegalHold: boolean;
  readonly docLegalHoldReason: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.retention.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.retention.manage capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [unit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, doc.docOuId))
      .limit(1);
    if (!unit) {
      throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
    }
    assertOuScope(ctx, unit.ouMaterializedPath);

    if (doc.docStatus === "DISPOSED") {
      throw new ModuleError(
        409,
        "409_DOCUMENT_DISPOSED",
        `409 Conflict: Cannot modify Legal Hold on already-disposed record ${doc.docId}.`
      );
    }

    const cleanedReason = input.reason.trim();
    if (input.enableHold && cleanedReason.length < 8) {
      throw new ModuleError(
        422,
        "422_LEGAL_HOLD_REASON_REQUIRED",
        "Enter a non-empty statutory Legal Hold reason (at least 8 characters, e.g., NLRC docket or audit preservation notice)."
      );
    }

    await tx
      .update(employeeDocuments)
      .set({
        docLegalHold: input.enableHold,
        docLegalHoldReason: input.enableHold ? cleanedReason : null,
        docLegalHoldSetByMemId: input.enableHold ? memId : null,
        docLegalHoldSetAt: input.enableHold ? sql`now()` : null,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: input.enableHold
        ? "VAULT_LEGAL_HOLD_ENABLED"
        : "VAULT_LEGAL_HOLD_RELEASED",
      entityTable: "employee_documents",
      entityId: doc.docId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        doc_legal_hold: doc.docLegalHold,
        doc_legal_hold_reason: doc.docLegalHoldReason,
      },
      afterJson: {
        doc_legal_hold: input.enableHold,
        doc_legal_hold_reason: input.enableHold ? cleanedReason : null,
        summary: input.enableHold
          ? `Enabled Legal Hold on "${doc.docTitle}" (${cleanedReason}). Employee RA 10173 Sec. 16(c) copy access preserved.`
          : `Released Legal Hold on "${doc.docTitle}". Statutory retention resumed.`,
      },
    });

    return {
      ok: true as const,
      docId: doc.docId,
      docLegalHold: input.enableHold,
      docLegalHoldReason: input.enableHold ? cleanedReason : null,
      message: input.enableHold
        ? `Enabled Legal Hold on "${doc.docTitle}". Automated and manual disposal are frozen while RA 10173 Sec. 16(c) copy access remains intact.`
        : `Released Legal Hold on "${doc.docTitle}". Statutory 4-tier retention schedule resumed.`,
    };
  });
}

/**
 * `POST /api/workspace/vault/documents/[docId]/dispose`:
 * Enforces Legal Hold (`409_LEGAL_HOLD_ACTIVE`), retention expiry
 * (`409_RETENTION_NOT_EXPIRED`), and explicit confirmation (`confirmed === true`),
 * deletes the R2 binary, zeroes `doc_storage_object_key`, stamps `doc_disposed_at`,
 * stores a frozen Certificate of Disposal record (`docDisposalCertKey` +
 * `doc_disposal_cert_sha256`), and writes `audit_logs`.
 */
export async function disposeVaultDocument(
  ctx: VerifiedSessionContext,
  docId: string,
  input: z.infer<typeof vaultDisposeDocumentSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly docDisposalCertKey: string;
  readonly docDisposalCertSha256: string;
  readonly certificate: WorkspaceDisposalCertificate;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.disposal.execute")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.disposal.execute capability.`
    );
  }
  requireAal2(ctx);

  const storage = getStorageProvider();

  const prepared = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [[unit], [emp], [tpl]] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, doc.docOuId))
        .limit(1),
      tx
        .select({
          empCode: employees.empCode,
          empLegalFullName: employees.empLegalFullName,
        })
        .from(employees)
        .where(eq(employees.empId, doc.docEmpId))
        .limit(1),
      doc.docTplId
        ? tx
            .select({ tplCode: documentTemplates.tplCode })
            .from(documentTemplates)
            .where(eq(documentTemplates.tplId, doc.docTplId))
            .limit(1)
        : Promise.resolve([undefined]),
    ]);

    if (!unit) {
      throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
    }
    assertOuScope(ctx, unit.ouMaterializedPath);

    if (doc.docStatus === "DISPOSED") {
      throw new ModuleError(
        409,
        "409_ALREADY_DISPOSED",
        `409 Conflict: Document ${doc.docId} has already been certified disposed.`
      );
    }

    if (doc.docLegalHold) {
      throw new ModuleError(
        409,
        "409_LEGAL_HOLD_ACTIVE",
        `409 Conflict (409_LEGAL_HOLD_ACTIVE): Disposal blocked because Legal Hold is active on "${doc.docTitle}" ("${doc.docLegalHoldReason ?? "Preservation order active"}").`
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    if (!doc.docRetentionUntil || doc.docRetentionUntil > todayIso) {
      throw new ModuleError(
        409,
        "409_RETENTION_NOT_EXPIRED",
        `409 Conflict (409_RETENTION_NOT_EXPIRED): Statutory retention (${doc.docRetentionClass}) remains active until ${doc.docRetentionUntil ?? "unanchored"}. Early destruction is prohibited.`
      );
    }

    if (!input.confirmed) {
      throw new ModuleError(
        422,
        "422_DISPOSAL_CONFIRMATION_REQUIRED",
        "Check the affirmative disposal attestation box before permanently deleting the object and issuing the Certificate of Disposal."
      );
    }

    return {
      doc,
      empCode: emp?.empCode ?? "UNKNOWN",
      empName: emp?.empLegalFullName ?? "Former Employee",
      tplCode: tpl?.tplCode ?? doc.docCategory,
    };
  });

  const { doc, empCode, empName, tplCode } = prepared;
  const previousObjectKey = doc.docStorageObjectKey;

  // 1. Permanently delete original binary from R2 / memory storage
  if (previousObjectKey) {
    await storage.deleteStoredObject(previousObjectKey);
  }

  // 2. Build & persist frozen Certificate of Disposal artifact in private storage
  const disposedAtUtc = new Date().toISOString();
  const certId = `CERT-${doc.docId.slice(0, 8).toUpperCase()}`;
  const certKey = buildDisposalCertificateObjectKey({
    orgId,
    empId: doc.docEmpId,
    docId: doc.docId,
  });

  const certBodyPayload = {
    cert_id: certId,
    doc_id: doc.docId,
    doc_org_id: orgId,
    doc_emp_id: doc.docEmpId,
    emp_code: empCode,
    emp_legal_full_name: empName,
    doc_ou_id: doc.docOuId,
    doc_title: doc.docTitle,
    doc_tpl_code: tplCode,
    doc_retention_class: doc.docRetentionClass,
    doc_retention_until: doc.docRetentionUntil ?? "",
    previous_sha256_hash: doc.docSha256Hash,
    disposed_by_mem_id: memId,
    disposed_by_name: ctx.memberContext!.emp_legal_full_name,
    disposed_at_utc: disposedAtUtc,
    storage_key_zeroed: true as const,
    statutory_basis: "RA 10173 Sec. 27(b) & NPC Circular 2023-04" as const,
  };

  const certBuffer = Buffer.from(JSON.stringify(certBodyPayload, null, 2), "utf8");
  const storedCert = await storage.putFrozenDocumentBuffer({
    objectKey: certKey,
    buffer: certBuffer,
    mimeType: "application/json",
  });

  const certificate: WorkspaceDisposalCertificate = {
    cert_id: certId,
    doc_id: doc.docId,
    doc_emp_id: doc.docEmpId,
    emp_legal_full_name: empName,
    emp_code: empCode,
    doc_ou_id: doc.docOuId,
    doc_title: doc.docTitle,
    doc_tpl_code: tplCode,
    doc_retention_class: doc.docRetentionClass,
    doc_retention_until: doc.docRetentionUntil ?? "",
    disposed_by_mem_id: memId,
    disposed_by_name: ctx.memberContext!.emp_legal_full_name,
    disposed_at_utc: disposedAtUtc,
    storage_key_zeroed: true,
    statutory_basis: "RA 10173 Sec. 27(b) & NPC Circular 2023-04",
    cert_sha256_digest: storedCert.sha256Hex,
  };

  // 3. Zero storage key, stamp disposal metadata, and write audit_logs
  await withTenantContext(orgId, async (tx) => {
    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "DISPOSED",
        docStorageObjectKey: null,
        docDisposedByMemId: memId,
        docDisposedAt: new Date(disposedAtUtc),
        docDisposalCertSha256: storedCert.sha256Hex,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_DOCUMENT_DISPOSED",
      entityTable: "employee_documents",
      entityId: doc.docId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        doc_status: doc.docStatus,
        doc_storage_object_key_present: Boolean(previousObjectKey),
      },
      afterJson: {
        doc_status: "DISPOSED",
        doc_storage_object_key: null,
        doc_disposal_cert_key: certKey,
        doc_disposal_cert_sha256: storedCert.sha256Hex,
        certificate,
        summary: `Certified disposal completed for "${doc.docTitle}" (${empCode}): binary deleted, storage key zeroed, Certificate ${certId} sealed.`,
      },
    });
  });

  return {
    ok: true as const,
    docId: doc.docId,
    docDisposalCertKey: certKey,
    docDisposalCertSha256: storedCert.sha256Hex,
    certificate,
    message: `Certified disposal completed for "${doc.docTitle}". Binary deleted, storage key zeroed, and Certificate ${certId} issued.`,
  };
}

/**
 * `POST /api/workspace/vault/esign/[esgId]/sign`:
 * Tier-1 RA 8792 e-sign for authenticated internal staff (`/me`).
 */
export async function signInternalVaultEnvelope(
  ctx: VerifiedSessionContext,
  esgId: string,
  input: z.infer<typeof vaultEsignSignSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly esgId: string;
  readonly docId: string;
  readonly objectKey: string;
  readonly sha256Hex: string;
  readonly certificate: WorkspaceEsignCertificate;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.employee) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "An active employee profile is required to execute Tier-1 RA 8792 signatures."
    );
  }

  const storage = getStorageProvider();

  const prepared = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [esg] = await tx
      .select()
      .from(esignEnvelopes)
      .where(
        and(
          eq(esignEnvelopes.esgOrgId, orgId),
          eq(esignEnvelopes.esgId, esgId)
        )
      )
      .limit(1);

    if (!esg) {
      throw new ModuleError(
        404,
        "404_ENVELOPE_NOT_FOUND",
        "Requested electronic signature envelope could not be found."
      );
    }

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(eq(employeeDocuments.docId, esg.esgDocId))
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Linked 201 document for this signature envelope could not be found."
      );
    }

    if (esg.esgEmpId !== ctx.employee!.empId) {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_VAULT_DENIED",
        "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): You may only sign electronic signature envelopes assigned to your own employee record."
      );
    }

    const [tpl] = doc.docTplId
      ? await tx
          .select()
          .from(documentTemplates)
          .where(eq(documentTemplates.tplId, doc.docTplId))
          .limit(1)
      : [undefined];

    if (
      esg.esgRequiresNotarization ||
      tpl?.tplRequiresNotarization ||
      doc.docCategory === "NOTARIZED_ENF_DOC"
    ) {
      const guard = evaluateTier2EnfNotarizationGuard({
        doc_id: doc.docId,
        doc_title: doc.docTitle,
      });
      throw new ModuleError(409, guard.code, guard.message);
    }

    if (esg.esgStatus === "SIGNED") {
      throw new ModuleError(
        409,
        "409_ALREADY_SIGNED",
        `Envelope "${doc.docTitle}" was already executed under RA 8792.`
      );
    }

    if (!input.consentChecked) {
      throw new ModuleError(
        422,
        "422_EXPLICIT_CONSENT_REQUIRED",
        "422 Unprocessable Entity (422_EXPLICIT_CONSENT_REQUIRED): Check the explicit RA 8792 / RA 10173 consent box affirmatively before signing (NPC Advisory 2025-02)."
      );
    }

    const cleanedSignature = input.typedSignature.trim();
    if (cleanedSignature.length < 3) {
      throw new ModuleError(
        422,
        "422_SIGNATURE_REQUIRED",
        "Enter your typed full legal name (at least 3 characters) to execute this Tier-1 RA 8792 signature."
      );
    }

    return { esg, doc, tpl, cleanedSignature };
  });

  const { esg, doc, tpl, cleanedSignature } = prepared;
  const signedAt = new Date();
  const signedAtIso = signedAt.toISOString();
  const tplCode = tpl?.tplCode ?? doc.docCategory;
  const tplVersion = tpl?.tplVersion ?? "v2026.1";
  const renderedBody =
    esg.esgRenderedBodySnapshot ||
    tpl?.tplBodyMarkdown ||
    `${doc.docTitle} — Executed electronically by ${cleanedSignature} for ${ctx.activeOrg!.orgName}.`;

  const signerIp = requestMeta.ipAddress ?? "127.0.0.1";
  const signerUa = requestMeta.userAgent ?? "Loombrace Web Client";

  const { buffer, sha256Hex } = buildFrozenEsignPdfBuffer({
    orgName: ctx.activeOrg!.orgName,
    docId: doc.docId,
    esgId: esg.esgId,
    docTitle: doc.docTitle,
    tplCode,
    tplVersion,
    renderedBody,
    signerName: ctx.employee.empLegalFullName,
    signerEmail: ctx.user.email,
    typedSignature: cleanedSignature,
    signedAtIso,
    signerIpAddress: signerIp,
    signerUserAgent: signerUa,
  });

  const pdfFileName = sanitizeRfc6266Filename(
    `${ctx.employee.empCode.toLowerCase()}-${tplCode.toLowerCase()}-signed.pdf`
  );
  const objectKey = buildCanonicalVaultObjectKey({
    orgId,
    empId: doc.docEmpId,
    docId: doc.docId,
    fileName: pdfFileName,
  });

  const stored = await storage.putFrozenDocumentBuffer({
    objectKey,
    buffer,
    mimeType: "application/pdf",
  });

  const retentionUntil = computeStatutoryRetentionUntil(
    "CIVIL_CONTRACT_4Y",
    signedAtIso.slice(0, 10)
  );

  await withTenantContext(orgId, async (tx) => {
    await tx
      .update(esignEnvelopes)
      .set({
        esgSignerUsrId: ctx.user.id,
        esgSignerEmail: ctx.user.email,
        esgStatus: "SIGNED",
        esgConsentChecked: true,
        esgTypedSignature: cleanedSignature,
        esgRenderedBodySnapshot: renderedBody,
        esgPdfSha256Hash: stored.sha256Hex,
        esgSignerIpAddress: signerIp,
        esgSignerUserAgent: signerUa,
        esgSignedAt: signedAt,
        esgUpdatedAt: sql`now()`,
      })
      .where(eq(esignEnvelopes.esgId, esg.esgId));

    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "CIVIL_CONTRACT_4Y",
        docRetentionUntil: retentionUntil,
        docStorageObjectKey: objectKey,
        docFileName: pdfFileName,
        docMimeType: "application/pdf",
        docFileBytes: stored.byteLength,
        docSha256Hash: stored.sha256Hex,
        docSubmittedAt: signedAt,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_ESIGN_EXECUTED",
      entityTable: "esign_envelopes",
      entityId: esg.esgId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { esg_status: esg.esgStatus },
      afterJson: {
        esg_status: "SIGNED",
        doc_id: doc.docId,
        esg_pdf_sha256_hash: stored.sha256Hex,
        doc_retention_class: "CIVIL_CONTRACT_4Y",
        summary: `Executed Tier-1 RA 8792 signature on "${doc.docTitle}" (${stored.sha256Hex.slice(0, 12)}).`,
      },
    });
  });

  const certificate: WorkspaceEsignCertificate = {
    esg_id: esg.esgId,
    esg_signer_usr_id: ctx.user.id,
    esg_signer_email: ctx.user.email,
    esg_typed_signature: cleanedSignature,
    esg_signed_at: signedAtIso,
    esg_signer_ip_address: signerIp,
    esg_signer_user_agent: signerUa,
    esg_tpl_code: tplCode,
    esg_tpl_version: tplVersion,
    esg_pdf_sha256_hash: stored.sha256Hex,
    esg_consent_recorded: true,
    esg_statutory_basis:
      "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
  };

  return {
    ok: true as const,
    esgId: esg.esgId,
    docId: doc.docId,
    objectKey,
    sha256Hex: sha256Hex,
    certificate,
    message: `Executed "${doc.docTitle}" under Tier-1 RA 8792. Frozen PDF + Certificate of Completion archived (${stored.sha256Hex.slice(0, 12)}).`,
  };
}

/**
 * `GET /api/workspace/vault/documents/[docId]/verify-integrity`:
 * Re-hashes stored R2 object bytes and compares in constant time against
 * `doc_sha256_hash` / `esg_pdf_sha256_hash` for 1-byte tamper detection.
 */
export async function verifyVaultDocumentIntegrity(
  ctx: VerifiedSessionContext,
  docId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly verified: boolean;
  readonly tamperDetected: boolean;
  readonly expectedSha256: string;
  readonly actualSha256: string;
  readonly byteLength: number;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  const storage = getStorageProvider();

  const target = await withTenantContext(orgId, async (tx) => {
    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [[unit], [esg]] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, doc.docOuId))
        .limit(1),
      tx
        .select()
        .from(esignEnvelopes)
        .where(eq(esignEnvelopes.esgDocId, doc.docId))
        .limit(1),
    ]);

    const targetOuPath = unit?.ouMaterializedPath ?? "/hq/";
    const isSelf = doc.docEmpId === ctx.employee?.empId;

    if (doc.docIsHealthSpi || doc.docCategory === "HEALTH_PEME") {
      enforcePemeWallOrThrow(ctx, targetOuPath, {
        targetEmpId: doc.docEmpId,
        allowSelfSubjectCopy: isSelf && !isManagerRole(ctx),
      });
    } else if (isHrVaultReviewer(ctx)) {
      if (!isSelf) assertOuScope(ctx, targetOuPath);
      requireAal2(ctx);
    } else if (!isSelf) {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_VAULT_DENIED",
        "403 Forbidden: Cannot verify integrity of another employee's document."
      );
    }

    if (doc.docStatus === "DISPOSED") {
      throw new ModuleError(
        410,
        "410_DOCUMENT_DISPOSED",
        "410 Gone: Document binary was certified disposed."
      );
    }

    if (!doc.docStorageObjectKey) {
      throw new ModuleError(
        422,
        "422_NO_BINARY_ATTACHED",
        "No stored object exists to verify."
      );
    }

    const expectedSha256 = (
      esg?.esgPdfSha256Hash ||
      doc.docSha256Hash ||
      ""
    ).toLowerCase();

    if (!expectedSha256) {
      throw new ModuleError(
        422,
        "422_NO_STORED_DIGEST",
        "No recorded SHA-256 digest is available for this document."
      );
    }

    return { doc, expectedSha256 };
  });

  const rehashed = await storage.rehashStoredObject(
    target.doc.docStorageObjectKey!
  );
  const actualBuf = Buffer.from(rehashed.sha256Hex.toLowerCase(), "utf8");
  const expectedBuf = Buffer.from(target.expectedSha256, "utf8");
  const verified =
    actualBuf.length === expectedBuf.length &&
    timingSafeEqual(actualBuf, expectedBuf);

  await withTenantContext(orgId, async (tx) => {
    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: verified
        ? "VAULT_INTEGRITY_VERIFIED"
        : "VAULT_INTEGRITY_TAMPER_DETECTED",
      entityTable: "employee_documents",
      entityId: target.doc.docId,
      ouId: target.doc.docOuId,
      outcome: verified ? "ALLOWED" : "ALERT",
      requestMeta,
      beforeJson: null,
      afterJson: {
        verified,
        expected_sha256: target.expectedSha256,
        actual_sha256: rehashed.sha256Hex,
        byte_length: rehashed.byteLength,
        summary: verified
          ? `Cryptographic SHA-256 integrity verified for "${target.doc.docTitle}".`
          : `TAMPER ALERT: 1+ byte SHA-256 mismatch detected on "${target.doc.docTitle}".`,
      },
    });
  });

  return {
    ok: true as const,
    docId: target.doc.docId,
    verified,
    tamperDetected: !verified,
    expectedSha256: target.expectedSha256,
    actualSha256: rehashed.sha256Hex,
    byteLength: rehashed.byteLength,
    message: verified
      ? `SHA-256 integrity verified (${rehashed.sha256Hex.slice(0, 16)}… matches stored seal).`
      : `Tamper mismatch detected! Stored hash ${target.expectedSha256.slice(0, 16)}… does not match re-hashed object ${rehashed.sha256Hex.slice(0, 16)}….`,
  };
}

/**
 * `POST /api/workspace/vault/documents/[docId]/enf-archive`:
 * Archives an externally notarized Tier-2 ENF PDF/A pursuant to SC A.M. No. 24-10-14-SC.
 */
export async function archiveVaultEnfDocument(
  ctx: VerifiedSessionContext,
  docId: string,
  input: z.infer<typeof vaultEnfArchiveSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly docId: string;
  readonly objectKey: string;
  readonly sha256Hex: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.enf.archive")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.enf.archive capability.`
    );
  }
  requireAal2(ctx);

  const normalizedFileName = sanitizeRfc6266Filename(input.fileName);
  if (!normalizedFileName.toLowerCase().endsWith(".pdf")) {
    throw new ModuleError(
      422,
      "422_INVALID_PDFA_FILENAME",
      "Returned ENF notarized archive must be a PDF/A file ending in .pdf."
    );
  }

  const normalizedCommissionNo = input.docNotaryCommissionNo.trim().toUpperCase();
  const normalizedEdstRef = input.docEdstStampRef.trim().toUpperCase();
  const normalizedRenVideoRef = input.docRenVideoRef?.trim() || null;
  const normalizedProvider = input.provider.trim() || "Twala";

  const storage = getStorageProvider();

  const prepared = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [doc] = await tx
      .select()
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          eq(employeeDocuments.docId, docId)
        )
      )
      .limit(1);

    if (!doc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found."
      );
    }

    const [[unit], [emp], [esg], [tpl]] = await Promise.all([
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, doc.docOuId))
        .limit(1),
      tx
        .select({
          empId: employees.empId,
          empMemId: employees.empMemId,
          empLegalFullName: employees.empLegalFullName,
        })
        .from(employees)
        .where(eq(employees.empId, doc.docEmpId))
        .limit(1),
      tx
        .select()
        .from(esignEnvelopes)
        .where(eq(esignEnvelopes.esgDocId, doc.docId))
        .limit(1),
      doc.docTplId
        ? tx
            .select()
            .from(documentTemplates)
            .where(eq(documentTemplates.tplId, doc.docTplId))
            .limit(1)
        : Promise.resolve([undefined]),
    ]);

    if (!unit) {
      throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
    }
    assertOuScope(ctx, unit.ouMaterializedPath);

    if (
      doc.docEmpId === ctx.employee?.empId ||
      (emp?.empMemId && emp.empMemId === memId)
    ) {
      throw new ModuleError(
        403,
        "403_SELF_VERIFICATION_BLOCKED",
        `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks archiving a notarized ENF return on your own 201 record (${doc.docId}).`
      );
    }

    const isEnf =
      doc.docCategory === "NOTARIZED_ENF_DOC" ||
      Boolean(esg?.esgRequiresNotarization) ||
      Boolean(tpl?.tplRequiresNotarization);

    if (!isEnf) {
      throw new ModuleError(
        409,
        "409_NOT_ENF_DOCUMENT",
        `409 Conflict: Document ${doc.docId} is not a Tier-2 notarization-bound instrument.`
      );
    }

    return {
      doc,
      empName: emp?.empLegalFullName ?? "Employee",
    };
  });

  const { doc, empName } = prepared;
  const objectKey = buildCanonicalVaultObjectKey({
    orgId,
    empId: doc.docEmpId,
    docId: doc.docId,
    fileName: normalizedFileName,
  });

  let pdfBuffer: Buffer;
  if (input.pdfBase64) {
    pdfBuffer = Buffer.from(input.pdfBase64, "base64");
    const check = inspectRawFileBytes({
      objectKey,
      buffer: pdfBuffer,
      expectedMimeType: "application/pdf",
      maxFileBytes: ctx.entitlements!.maxFileBytes,
    });
    if (check.avScanStatus !== "CLEAN") {
      throw new ModuleError(
        422,
        "422_AV_SCAN_NOT_CLEAN",
        `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): ${check.scanNotes}`
      );
    }
  } else {
    pdfBuffer = buildEnfArchivePdfBuffer({
      orgName: ctx.activeOrg!.orgName,
      docId: doc.docId,
      docTitle: doc.docTitle,
      employeeName: empName,
      provider: normalizedProvider,
      notaryCommissionNo: normalizedCommissionNo,
      edstStampRef: normalizedEdstRef,
      renVideoRef: normalizedRenVideoRef,
      archivedAtIso: new Date().toISOString(),
    }).buffer;
  }

  const stored = await storage.putFrozenDocumentBuffer({
    objectKey,
    buffer: pdfBuffer,
    mimeType: "application/pdf",
  });

  await withTenantContext(orgId, async (tx) => {
    await tx
      .update(employeeDocuments)
      .set({
        docStatus: "VERIFIED",
        docAvScanStatus: "CLEAN",
        docStorageObjectKey: objectKey,
        docFileName: normalizedFileName,
        docMimeType: "application/pdf",
        docFileBytes: stored.byteLength,
        docSha256Hash: stored.sha256Hex,
        docNotaryCommissionNo: normalizedCommissionNo,
        docEdstStampRef: normalizedEdstRef,
        docRenVideoRef: normalizedRenVideoRef,
        docEnfProvider: normalizedProvider,
        docVerifiedByMemId: memId,
        docVerifiedAt: sql`now()`,
        docSubmittedAt: doc.docSubmittedAt ?? sql`now()`,
        docUpdatedAt: sql`now()`,
      })
      .where(eq(employeeDocuments.docId, doc.docId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "VAULT_ENF_ARCHIVED",
      entityTable: "employee_documents",
      entityId: doc.docId,
      ouId: doc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { doc_status: doc.docStatus },
      afterJson: {
        doc_status: "VERIFIED",
        doc_enf_provider: normalizedProvider,
        doc_notary_commission_no: normalizedCommissionNo,
        doc_edst_stamp_ref: normalizedEdstRef,
        doc_ren_video_ref: normalizedRenVideoRef,
        doc_sha256_hash: stored.sha256Hex,
        summary: `Archived Tier-2 ENF notarized PDF/A for "${doc.docTitle}" (${normalizedProvider} · ${normalizedCommissionNo}).`,
      },
    });
  });

  return {
    ok: true as const,
    docId: doc.docId,
    objectKey,
    sha256Hex: stored.sha256Hex,
    message: `Archived Tier-2 ENF notarized PDF/A (${normalizedProvider} · ${normalizedCommissionNo} · ${stored.sha256Hex.slice(0, 12)}).`,
  };
}

/**
 * `POST /api/workspace/vault/dole-packet`:
 * Builds an OU-scoped DOLE DO 238-23 indexed compliance packet (contracts,
 * DTR/NSD index, 201 verification matrix, acknowledged policies, manifest
 * SHA-256 — zero PEME binaries leaked) and logs to `audit_logs`.
 */
export async function generateDoleCompliancePacket(
  ctx: VerifiedSessionContext,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly packet: WorkspaceDolePacketSummary;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantVaultContext(ctx);
  if (!ctx.capabilities.has("vault.dole_packet.export")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden: Security group ${ctx.roleCode} lacks vault.dole_packet.export capability.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    const [unitRows, empRows, docRows, attRows, brkRows, tplRows] =
      await Promise.all([
        tx
          .select()
          .from(orgUnits)
          .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
        tx
          .select()
          .from(employees)
          .where(eq(employees.empOrgId, orgId)),
        tx
          .select()
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docOrgId, orgId)),
        tx
          .select()
          .from(attendanceLogs)
          .where(eq(attendanceLogs.attOrgId, orgId))
          .limit(500),
        tx
          .select()
          .from(breakLogs)
          .where(eq(breakLogs.brkOrgId, orgId))
          .limit(500),
        tx
          .select()
          .from(documentTemplates)
          .where(eq(documentTemplates.tplOrgId, orgId)),
      ]);

    const setupUnits: SetupOrgUnit[] = unitRows.map((u) => ({
      ou_id: u.ouId,
      ou_org_id: u.ouOrgId,
      ou_parent_id: u.ouParentOuId,
      ou_name: u.ouName,
      ou_slug: u.ouSlug,
      ou_materialized_path: u.ouMaterializedPath,
      ou_depth: u.ouDepth,
      ou_is_root: u.ouIsRoot,
    }));

    const empNodes: AuthzEmployeeNode[] = empRows
      .filter(
        (e) =>
          e.empLifecycleStatus === "ACTIVE" ||
          e.empLifecycleStatus === "TERMINATED"
      )
      .map((e) => ({
        emp_id: e.empId,
        emp_code: e.empCode,
        emp_legal_full_name: e.empLegalFullName,
        emp_ou_id: e.empOuId,
        emp_reports_to_emp_id: e.empReportsToEmpId,
        emp_lifecycle_status:
          e.empLifecycleStatus === "TERMINATED" ? "SEPARATED" : "ACTIVE",
        is_attendance_tracked: e.empIsAttendanceTracked,
      }));

    const tplById = new Map(tplRows.map((t) => [t.tplId, t]));
    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const breaksByAttId = new Map<string, (typeof breakLogs.$inferSelect)[]>();
    for (const brk of brkRows) {
      const list = breaksByAttId.get(brk.brkAttId) ?? [];
      list.push(brk);
      breaksByAttId.set(brk.brkAttId, list);
    }

    const mappedDocs: WorkspaceSelfDocument[] = docRows.map((doc) =>
      mapDbDocumentToSelfDto({
        doc,
        tpl: doc.docTplId ? tplById.get(doc.docTplId) : undefined,
      })
    );

    const dtrSummaryRows: WorkspaceDtrSummaryRow[] = [];
    const dtrExceptions: WorkspaceDtrException[] = [];

    for (const att of attRows) {
      const emp = empById.get(att.attEmpId);
      const unit = unitById.get(att.attOuId);
      if (!emp || !unit) continue;

      const breaks = breaksByAttId.get(att.attId) ?? [];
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

      dtrSummaryRows.push({
        dtr_id: att.attId,
        pol_period_id: att.attShiftDate.slice(0, 7),
        att_emp_id: att.attEmpId,
        att_ou_id: att.attOuId,
        employee_code: emp.empCode,
        legal_full_name: emp.empLegalFullName,
        org_unit: unit.ouName,
        shift_date: att.attShiftDate,
        iana_timezone: att.attIanaTimezone,
        regular_hours: 8,
        nsd_minutes_22_06: att.attNsdPayableMins,
        paid_short_break_mins_non_deductible: paidShortMins,
        unpaid_meal_mins: unpaidMealMins,
        overbreak_mins: att.attOverbreakMins,
        exception_status: att.attExceptionFlag ? "PENDING" : "CLEAN",
        linked_exc_id: att.attExceptionFlag ? att.attId : null,
      });

      if (att.attExceptionFlag) {
        const excType =
          att.attExceptionType === "OVERBREAK_VARIANCE" ||
          att.attExceptionType === "LATE_MEAL_START" ||
          att.attExceptionType === "INTERRUPTED_MEAL"
            ? att.attExceptionType
            : "MISSED_CLOCK_OUT";
        dtrExceptions.push({
          exc_id: att.attId,
          exc_org_id: att.attOrgId,
          exc_emp_id: att.attEmpId,
          exc_mem_id: emp.empMemId ?? "",
          exc_ou_id: att.attOuId,
          att_shift_date: att.attShiftDate,
          exc_type: excType,
          exc_type_label: DTR_EXCEPTION_TYPE_LABELS[excType],
          exc_requested_adjustment: att.attExceptionNotes ?? "",
          exc_status:
            att.attExceptionStatus === "APPROVED" ||
            att.attExceptionStatus === "REJECTED"
              ? att.attExceptionStatus
              : "PENDING",
          exc_submitted_at_utc: att.attCreatedAt.toISOString(),
          exc_resolution_note: null,
          exc_resolved_by_mem_id: att.attResolvedByMemId,
          exc_resolved_at_utc: att.attResolvedAt
            ? att.attResolvedAt.toISOString()
            : null,
        });
      }
    }

    const generatedAtUtc = new Date().toISOString();
    const pktId = `PKT-DOLE-${randomUUID().slice(0, 8).toUpperCase()}`;

    const basePacket = buildDoleInspectionPacket({
      pktId,
      actor: ctx.memberContext!,
      orgName: ctx.activeOrg!.orgName,
      orgUnits: setupUnits,
      employees: empNodes,
      documents: mappedDocs,
      dtrSummaryRows,
      dtrExceptions,
      generatedAtUtc,
    });

    // Replace preview hash with real cryptographic SHA-256 over the packet manifest
    const manifestSha256 = computeSha256Hex(
      Buffer.from(
        JSON.stringify({
          pkt_id: basePacket.pkt_id,
          org_id: orgId,
          scope_label: basePacket.scope_label,
          scoped_ou_paths: basePacket.scoped_ou_paths,
          employee_count: basePacket.employee_count,
          contract_count: basePacket.contract_count,
          dtr_row_count: basePacket.dtr_row_count,
          total_payable_nsd_mins: basePacket.total_payable_nsd_mins,
          verification_matrix: basePacket.verification_matrix,
          acknowledged_osh_policy_count:
            basePacket.acknowledged_osh_policy_count,
          generated_at_utc: generatedAtUtc,
        }),
        "utf8"
      )
    );

    const packet: WorkspaceDolePacketSummary = {
      ...basePacket,
      manifest_sha256_digest: manifestSha256,
    };

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "DOLE_INSPECTION_PACKET_GENERATED",
      entityTable: "employee_documents",
      entityId: pktId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        pkt_id: pktId,
        manifest_sha256_digest: manifestSha256,
        packet,
        summary: `Generated OU-scoped DOLE DO 238-23 inspection packet ${pktId} (${packet.employee_count} staff, ${packet.verification_matrix.peme_isolated_excluded_count} PEME binaries excluded).`,
      },
    });

    return {
      ok: true as const,
      packet,
      message: `Assembled OU-scoped DOLE DO 238-23 inspection packet ${pktId} (${packet.employee_count} active staff, ${packet.verification_matrix.peme_isolated_excluded_count} PEME records isolated).`,
    };
  });
}

// Re-export helper to allow tests to query active document keys safely
export async function getOrgDocumentObjectKeys(
  orgId: string,
  docIds: readonly string[]
): Promise<string[]> {
  if (docIds.length === 0) return [];
  return withTenantContext(orgId, async (tx) => {
    const rows = await tx
      .select({ key: employeeDocuments.docStorageObjectKey })
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.docOrgId, orgId),
          inArray(employeeDocuments.docId, [...docIds])
        )
      );
    return rows
      .map((r) => r.key)
      .filter((k): k is string => Boolean(k));
  });
}
