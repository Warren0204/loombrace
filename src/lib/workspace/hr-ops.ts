/**
 * Pure deterministic HR 201 Vault, PEME Health SPI, 4-Tier Retention/Disposal,
 * Tier-2 ENF Archive, DOLE DO 238-23 Inspection Packet, and Path A Pre-Boarding
 * Oversight Policy Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Strictly separates identity from authorization: derives every OU filter,
 *   Privilege Ceiling check, Anti-Self-Approval check, and AAL2 MFA gate from
 *   `permission_groups`, `membership_group_scopes`, and `mem_aal2_verified` —
 *   NEVER inspects `emp_job_title` and NEVER branches on hardcoded plan names.
 * - Reuses `isSharedMailboxEmail`, `isValidEmailSyntax`, `validateWebhookEndpoint`,
 *   `computeDeterministicSha256Preview`, `evaluateTier2EnfNotarizationGuard`,
 *   and `isOuWithinActorScope` without duplicating guards or hashing logic.
 * - Zero DOM, React, storage, or network dependencies so Phase B+ server
 *   handlers can reuse every function verbatim.
 */

import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  WORKSPACE_REFERENCE_DATE_ISO,
  type ChecklistTemplateSlot,
  type SpiStrippedItProvisioningDto,
  type VaultPresignGetEvent,
  type WorkspaceChecklistTemplate,
  type WorkspaceDisposalCertificate,
  type WorkspaceDolePacketSummary,
  type WorkspacePreBoardingHire,
} from "@/lib/fixtures/workspace-hr-ops";
import type {
  WorkspaceDtrException,
  WorkspaceDtrSummaryRow,
} from "@/lib/fixtures/workspace-operations";
import {
  WORKSPACE_SYNTHETIC_DOMAIN,
  type WorkspaceDomainRecord,
  type WorkspaceEmailPolicy,
} from "@/lib/fixtures/workspace-org";
import {
  SELF_RETENTION_META,
  type WorkspaceRetentionClass,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import type { SetupOrgUnit } from "@/lib/org-setup/org-unit-tree";
import { validateWebhookEndpoint } from "@/lib/workspace/operations-engine";
import { computeDeterministicSha256Preview } from "@/lib/workspace/self-service";
import {
  isOuWithinActorScope,
  type ActiveMemberContext,
  type AuthzEmployeeNode,
} from "@/lib/workspace/team-access";

export { isOuWithinActorScope };

export const PRESIGN_URL_TTL_SECONDS = 60;
export const PRESIGN_ANOMALY_WINDOW_MS = 10 * 60 * 1000;
export const PRESIGN_ANOMALY_THRESHOLD = 25;
export const DEFAULT_WAIVER_DAYS = 15;

export interface OutOfOuScopeGuardResult {
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly code: "403_OUT_OF_OU_SCOPE";
  readonly actorMemId: string;
  readonly actorGroupCode: string;
  readonly actorScopeSummary: string;
  readonly requestedRecordId: string;
  readonly payload: null;
  readonly filenameRedacted: true;
  readonly ownerMetadataRedacted: true;
  readonly message: string;
}

export type PrivilegeCeilingTargetCheck =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403;
      readonly code:
        | "403_PRIVILEGE_CEILING"
        | "403_SELF_OFFBOARD_BLOCKED"
        | "403_OUT_OF_OU_SCOPE";
      readonly message: string;
    };

export interface PresignedGetDescriptor {
  readonly presignedUrl: string;
  readonly ttlSeconds: 60;
  readonly expiresAtUtc: string;
  readonly mimeType?: string | null;
  readonly fileName?: string | null;
  readonly fileBytes?: number | null;
  readonly storageMode?: "s3" | "memory";
  readonly responseHeaders: {
    readonly "Cache-Control": "no-store, private";
    readonly "Content-Disposition": string;
    readonly "Content-Type"?: string;
    readonly "X-Content-Type-Options": "nosniff";
  };
}

export type PresignedGetDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly descriptor: PresignedGetDescriptor;
      readonly message: string;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403 | 410 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "403_AAL2_MFA_REQUIRED"
        | "410_DOCUMENT_DISPOSED"
        | "422_AV_SCAN_NOT_CLEAN"
        | "422_NO_BINARY_ATTACHED";
      readonly payload: null;
      readonly message: string;
    };

export interface PresignAnomalySummary {
  readonly rolling10MinCount: number;
  readonly threshold: number;
  readonly isAnomaly: boolean;
  readonly alertCode: "VAULT_PRESIGN_BURST_ANOMALY" | null;
  readonly summary: string;
}

export type VaultVerificationDecisionKind =
  | "VERIFIED"
  | "NEEDS_RESUBMISSION"
  | "WAIVED";

export type VaultVerificationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly nextStatus: VaultVerificationDecisionKind;
      readonly cleanedReason: string | null;
      readonly waiverDueAt: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "403_SELF_VERIFICATION_BLOCKED"
        | "409_DOCUMENT_DISPOSED"
        | "422_AV_SCAN_NOT_CLEAN"
        | "422_REJECTION_REASON_REQUIRED";
      readonly message: string;
    };

export interface ChecklistSwapPreview {
  readonly targetTemplate: WorkspaceChecklistTemplate;
  readonly addedSlots: readonly ChecklistTemplateSlot[];
  readonly archivedUnfulfilledDocs: readonly WorkspaceSelfDocument[];
  readonly preservedDocs: readonly WorkspaceSelfDocument[];
  readonly preservedUploadedCount: number;
  readonly deletedFilesCount: 0;
}

export interface SeparationRetentionPreviewRow {
  readonly doc_id: string;
  readonly doc_title: string;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly currentRetentionUntil: string;
  readonly recalculatedRetentionUntil: string;
  readonly isExpiredUnderPreview: boolean;
  readonly doc_legal_hold: boolean;
}

export type LegalHoldValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedReason: string | null;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "409_DOCUMENT_DISPOSED"
        | "422_LEGAL_HOLD_REASON_REQUIRED";
      readonly message: string;
    };

export type DocumentDisposalValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "409_LEGAL_HOLD_ACTIVE"
        | "409_ALREADY_DISPOSED"
        | "409_RETENTION_PERIOD_ACTIVE"
        | "422_DISPOSAL_CONFIRMATION_REQUIRED";
      readonly message: string;
    };

export type EnfReturnArchiveValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedFileName: string;
      readonly normalizedCommissionNo: string;
      readonly normalizedEdstRef: string;
      readonly normalizedRenVideoRef: string | null;
      readonly normalizedProvider: string;
      readonly sha256Digest: string;
      readonly storageObjectKey: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "403_SELF_VERIFICATION_BLOCKED"
        | "409_NOT_ENF_DOCUMENT"
        | "422_INVALID_ENF_METADATA"
        | "422_INVALID_PDFA_FILENAME";
      readonly message: string;
    };

export interface PreBoardingInviteInput {
  readonly emp_legal_full_name: string;
  readonly emp_job_title: string;
  readonly emp_personal_email: string;
  readonly emp_ou_id: string;
  readonly emp_reports_to_emp_id: string;
  readonly emp_checklist_tpl_id: string;
  readonly emp_target_start_date: string;
}

export type PreBoardingInviteValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedName: string;
      readonly cleanedJobTitle: string;
      readonly cleanedPersonalEmail: string;
      readonly targetOuName: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "409_DUPLICATE_EMAIL"
        | "422_INVALID_FULL_NAME"
        | "422_INVALID_JOB_TITLE"
        | "422_INVALID_EMAIL"
        | "422_SHARED_MAILBOX_BLOCKED"
        | "422_INVALID_OU"
        | "422_INVALID_MANAGER"
        | "422_INVALID_START_DATE";
      readonly message: string;
    };

export type ItProvisioningDispatchValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly proposedEmail: string;
      readonly normalizedWebhookUrl: string | null;
      readonly webhookHostname: string | null;
      readonly dto: SpiStrippedItProvisioningDto;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "409_ALREADY_ACTIVE"
        | "422_INVALID_PROPOSED_EMAIL"
        | "422_SHARED_MAILBOX_BLOCKED"
        | "WEBHOOK_URL_EMPTY"
        | "WEBHOOK_URL_MALFORMED"
        | "WEBHOOK_HTTPS_REQUIRED"
        | "WEBHOOK_CREDENTIALS_FORBIDDEN"
        | "WEBHOOK_SSRF_BLOCKED";
      readonly message: string;
    };

export type IdentityPromotionValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedCorporateEmail: string;
      readonly requiresAal2MfaEnrollmentNotice: boolean;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_CAPABILITY_REQUIRED"
        | "403_OUT_OF_OU_SCOPE"
        | "409_ALREADY_ACTIVE"
        | "409_DUPLICATE_EMAIL"
        | "ENTITLEMENT_SEAT_CAP_REACHED"
        | "422_INVALID_EMAIL"
        | "422_SHARED_MAILBOX_BLOCKED"
        | "422_CORPORATE_DOMAIN_REQUIRED";
      readonly message: string;
    };

/**
 * Adds whole calendar days to a `YYYY-MM-DD` date deterministically in UTC.
 */
export function addCalendarDaysIso(baseIso: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIso.trim());
  if (!match) return WORKSPACE_REFERENCE_DATE_ISO;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Computes deterministic Philippine 4-tier statutory retention expiry dates.
 * - `LABOR_DOLE_3Y`: +3 years from anchor/separation date (Labor Code Art. 306)
 * - `CIVIL_CONTRACT_4Y`: +4 years from anchor/separation date (Civil Code Art. 1146)
 * - `TAX_BIR_5Y`: +5 years from Dec 31 of anchor tax year (BIR RR 5-2014)
 * - `SSS_CONTRIBUTION_20Y`: +20 years from anchor/separation date (RA 11199)
 */
export function computeStatutoryRetentionUntil(
  retentionClass: WorkspaceRetentionClass,
  anchorDateIso: string
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anchorDateIso.trim());
  if (!match) return WORKSPACE_REFERENCE_DATE_ISO;

  const year = Number.parseInt(match[1], 10);
  const month = match[2];
  const day = match[3];
  const years = SELF_RETENTION_META[retentionClass].years;

  if (retentionClass === "TAX_BIR_5Y") {
    return `${year + years}-12-31`;
  }

  return `${year + years}-${month}-${day}`;
}

/**
 * Generates a deterministic corporate email proposal from a candidate's legal
 * name and the tenant's verified domain (`.example` in Phase A).
 */
export function proposeCorporateEmail(
  legalFullName: string,
  domainHostname: string
): string {
  const domain =
    domainHostname.trim().toLowerCase() || WORKSPACE_SYNTHETIC_DOMAIN;
  const tokens = legalFullName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return `new.hire@${domain}`;
  }
  const local =
    tokens.length === 1
      ? tokens[0]
      : `${tokens[0]}.${tokens[tokens.length - 1]}`;
  return `${local}@${domain}`;
}

/**
 * Fail-closed `403_OUT_OF_OU_SCOPE` probe with zero leaked metadata when a
 * Scoped HRBP attempts a direct fetch/action against an out-of-OU record.
 */
export function evaluateOutOfOuScopeProbe(params: {
  readonly actor: ActiveMemberContext;
  readonly targetOuId: string;
  readonly requestedRecordId: string;
  readonly orgUnits: readonly SetupOrgUnit[];
}): { readonly allowed: true; readonly httpStatus: 200 } | OutOfOuScopeGuardResult {
  const { actor, targetOuId, requestedRecordId, orgUnits } = params;

  if (isOuWithinActorScope(actor, targetOuId, orgUnits)) {
    return { allowed: true, httpStatus: 200 };
  }

  return {
    allowed: false,
    httpStatus: 403,
    code: "403_OUT_OF_OU_SCOPE",
    actorMemId: actor.mem_id,
    actorGroupCode: actor.grp_code,
    actorScopeSummary: `${actor.mgs_scope_type} (${actor.primaryOuPath})`,
    requestedRecordId,
    payload: null,
    filenameRedacted: true,
    ownerMetadataRedacted: true,
    message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Record ${requestedRecordId} resides outside your assigned organization unit scope (${actor.primaryOuPath}). Zero file metadata or owner identifiers disclosed.`,
  };
}

/**
 * Enforces OU Scope, Privilege Ceiling (`403_PRIVILEGE_CEILING`), and
 * Anti-Self-Offboarding (`403_SELF_OFFBOARD_BLOCKED`) for roster mutations.
 */
export function evaluateRosterTargetAuthority(params: {
  readonly actor: ActiveMemberContext;
  readonly targetEmpOuId: string;
  readonly targetMemId: string | null;
  readonly targetRank: number;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly isOffboarding?: boolean;
}): PrivilegeCeilingTargetCheck {
  const {
    actor,
    targetEmpOuId,
    targetMemId,
    targetRank,
    orgUnits,
    isOffboarding = false,
  } = params;

  if (!isOuWithinActorScope(actor, targetEmpOuId, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Target employee resides outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (isOffboarding && targetMemId && targetMemId === actor.mem_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_OFFBOARD_BLOCKED",
      message:
        "403 Forbidden (403_SELF_OFFBOARD_BLOCKED): Anti-Self-Approval blocks executing offboarding session revocation against your own active membership.",
    };
  }

  if (targetRank > actor.grp_privilege_rank) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_PRIVILEGE_CEILING",
      message: `403 Forbidden (403_PRIVILEGE_CEILING): Your active privilege rank (${actor.grp_privilege_rank}) cannot mutate or offboard a staff member with higher security group rank (${targetRank}).`,
    };
  }

  return { ok: true, httpStatus: 200 };
}

/**
 * Evaluates AAL2 MFA, OU isolation, PEME capability, AV scan cleanliness, and
 * generates a 60-second single-object pre-signed GET preview descriptor.
 */
export function evaluatePresignedGetAccess(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly nowIsoUtc: string;
  /** Optional probe override to test `403_AAL2_MFA_REQUIRED` live. */
  readonly overrideAal2Verified?: boolean;
}): PresignedGetDecision {
  const { actor, doc, orgUnits, nowIsoUtc, overrideAal2Verified } = params;

  const isSelf = doc.doc_emp_id === actor.emp_id;
  const isHrReviewer = actor.capabilities.has("vault.documents.verify");
  const canSelfView = isSelf && actor.capabilities.has("self.vault.view_own");
  const isManagerOnly =
    actor.grp_code === "PEOPLE_MANAGER" ||
    (actor.capabilities.has("onboarding.readiness.view_reports") &&
      !actor.capabilities.has("vault.health_peme.read"));

  if (!isHrReviewer && !canSelfView) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      payload: null,
      message: `403 Forbidden: Security group ${actor.grp_code} lacks vault.documents.verify capability.`,
    };
  }

  if (doc.doc_is_health_spi) {
    if (
      isManagerOnly ||
      (!actor.capabilities.has("vault.health_peme.read") && !canSelfView)
    ) {
      return {
        allowed: false,
        httpStatus: 403,
        code: "403_CAPABILITY_REQUIRED",
        payload: null,
        message:
          "403 Forbidden: Accessing isolated HEALTH_PEME records requires vault.health_peme.read capability.",
      };
    }
  }

  if (!isSelf && !isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      payload: null,
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Document ${doc.doc_id} is outside your assigned OU scope (${actor.primaryOuPath}). Zero metadata disclosed.`,
    };
  }

  const effectiveAal2 =
    overrideAal2Verified !== undefined
      ? overrideAal2Verified
      : actor.mem_aal2_verified;

  if (overrideAal2Verified === false || (!isSelf && !effectiveAal2)) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_AAL2_MFA_REQUIRED",
      payload: null,
      message:
        "403 Forbidden (403_AAL2_MFA_REQUIRED): NIST SP 800-63B-4 AAL2 MFA verification is required before issuing a 60-second 201 Vault or PEME pre-signed GET URL.",
    };
  }

  if (doc.doc_status === "DISPOSED") {
    return {
      allowed: false,
      httpStatus: 410,
      code: "410_DOCUMENT_DISPOSED",
      payload: null,
      message: `410 Gone (410_DOCUMENT_DISPOSED): Binary for ${doc.doc_id} was certified disposed and its storage key was zeroed.`,
    };
  }

  if (!doc.doc_file_name) {
    return {
      allowed: false,
      httpStatus: 422,
      code: "422_NO_BINARY_ATTACHED",
      payload: null,
      message:
        "No uploaded binary is attached to this 201 slot yet. Awaiting employee upload or Tier-1/Tier-2 execution.",
    };
  }

  const avStatus = doc.doc_av_scan_status ?? "CLEAN";
  if (avStatus !== "CLEAN") {
    return {
      allowed: false,
      httpStatus: 422,
      code: "422_AV_SCAN_NOT_CLEAN",
      payload: null,
      message: `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Antivirus scan status is ${avStatus}. Downloads and pre-signed GET links are hard-blocked until scan status equals CLEAN.`,
    };
  }

  const safeAttachmentName = doc.doc_file_name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const resolvedMimeType = doc.doc_mime_type ?? "application/pdf";
  const baseMs = Date.parse(nowIsoUtc);
  const expiresAtUtc = Number.isFinite(baseMs)
    ? new Date(baseMs + PRESIGN_URL_TTL_SECONDS * 1000).toISOString()
    : nowIsoUtc;

  return {
    allowed: true,
    httpStatus: 200,
    descriptor: {
      presignedUrl: `https://r2-vault.${WORKSPACE_SYNTHETIC_DOMAIN}/presigned/${doc.doc_id}?expiresIn=60&ref=synthetic-preview`,
      ttlSeconds: PRESIGN_URL_TTL_SECONDS,
      expiresAtUtc,
      mimeType: resolvedMimeType,
      fileName: safeAttachmentName,
      fileBytes: doc.doc_file_bytes ?? null,
      storageMode: "memory",
      responseHeaders: {
        "Cache-Control": "no-store, private",
        "Content-Disposition": `attachment; filename="${safeAttachmentName}"`,
        "Content-Type": resolvedMimeType,
        "X-Content-Type-Options": "nosniff",
      },
    },
    message: `Issued 60-second single-object pre-signed GET for ${doc.doc_file_name} (AAL2 verified, AV CLEAN).`,
  };
}

/**
 * Shared deterministic rolling 10-minute reference timestamp across `/vault`
 * and `/compliance` so both screens compute identical anomaly windows without
 * calling `Date.now()` during render.
 */
export function resolvePresignAnomalyReferenceMs(
  events: readonly VaultPresignGetEvent[],
  actorMemId?: string
): number {
  let latest = 0;
  for (const evt of events) {
    if (actorMemId && evt.actor_mem_id !== actorMemId) continue;
    if (evt.timestamp_ms > latest) {
      latest = evt.timestamp_ms;
    }
  }
  return latest;
}

/**
 * Evaluates rolling 10-minute `DOC_PRESIGN_GET` access volume per actor and
 * raises a preview anomaly alert when downloads exceed 25 (`> 25`).
 */
export function evaluatePresignAnomalyCounter(params: {
  readonly events: readonly VaultPresignGetEvent[];
  readonly actorMemId: string;
  readonly referenceNowMs: number;
}): PresignAnomalySummary {
  const cutoffMs = params.referenceNowMs - PRESIGN_ANOMALY_WINDOW_MS;
  const rolling10MinCount = params.events.filter(
    (evt) =>
      evt.actor_mem_id === params.actorMemId && evt.timestamp_ms >= cutoffMs
  ).length;
  const isAnomaly = rolling10MinCount > PRESIGN_ANOMALY_THRESHOLD;

  return {
    rolling10MinCount,
    threshold: PRESIGN_ANOMALY_THRESHOLD,
    isAnomaly,
    alertCode: isAnomaly ? "VAULT_PRESIGN_BURST_ANOMALY" : null,
    summary: isAnomaly
      ? `Anomaly Alert (VAULT_PRESIGN_BURST_ANOMALY): ${rolling10MinCount} DOC_PRESIGN_GET downloads in rolling 10-minute window exceeded threshold (>${PRESIGN_ANOMALY_THRESHOLD}). Queued for DPO security review.`
      : `${rolling10MinCount} / ${PRESIGN_ANOMALY_THRESHOLD} DOC_PRESIGN_GET downloads in rolling 10-minute window (normal velocity).`,
  };
}

/**
 * Validates HR verification actions (`VERIFIED`, `NEEDS_RESUBMISSION`, `WAIVED`)
 * enforcing OU boundaries, Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`),
 * AV cleanliness, mandatory rejection reasons, and 15-day waiver countdowns.
 */
export function evaluateVaultVerificationAction(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly decision: VaultVerificationDecisionKind;
  readonly rejectionReason?: string;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly referenceDateIso?: string;
}): VaultVerificationResult {
  const {
    actor,
    doc,
    decision,
    rejectionReason = "",
    orgUnits,
    referenceDateIso = WORKSPACE_REFERENCE_DATE_ISO,
  } = params;

  if (!actor.capabilities.has("vault.documents.verify")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks vault.documents.verify capability.`,
    };
  }

  if (doc.doc_is_health_spi && !actor.capabilities.has("vault.health_peme.read")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message:
        "403 Forbidden: Reviewing HEALTH_PEME records requires vault.health_peme.read capability.",
    };
  }

  if (!isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Document ${doc.doc_id} belongs to an organization unit outside your assigned scope (${actor.primaryOuPath}).`,
    };
  }

  if (doc.doc_emp_id === actor.emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_VERIFICATION_BLOCKED",
      message: `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks ${actor.emp_legal_full_name} (${actor.mem_id}) from verifying, waiving, or modifying their own 201 document (${doc.doc_id}). Route to another authorized HR reviewer.`,
    };
  }

  if (doc.doc_status === "DISPOSED") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DOCUMENT_DISPOSED",
      message: `409 Conflict: Document ${doc.doc_id} has already been certified disposed.`,
    };
  }

  if (decision === "VERIFIED") {
    const avStatus = doc.doc_av_scan_status ?? "CLEAN";
    if (doc.doc_file_name && avStatus !== "CLEAN") {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_AV_SCAN_NOT_CLEAN",
        message: `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Cannot mark ${doc.doc_id} VERIFIED while antivirus scan status is ${avStatus}. Request resubmission instead.`,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "VERIFIED",
      cleanedReason: null,
      waiverDueAt: null,
      message: `Marked "${doc.doc_title}" (${doc.doc_id}) as VERIFIED. Status synced immediately to employee /me dossier.`,
    };
  }

  if (decision === "NEEDS_RESUBMISSION") {
    const cleaned = rejectionReason.trim();
    if (cleaned.length < 8) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_REJECTION_REASON_REQUIRED",
        message:
          "Provide a clear resubmission reason (at least 8 characters) so the employee knows what to correct.",
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      nextStatus: "NEEDS_RESUBMISSION",
      cleanedReason: cleaned,
      waiverDueAt: null,
      message: `Requested resubmission on "${doc.doc_title}" (${doc.doc_id}). Employee /me dossier updated with HR note.`,
    };
  }

  const waiverDueAt = addCalendarDaysIso(referenceDateIso, DEFAULT_WAIVER_DAYS);
  return {
    ok: true,
    httpStatus: 200,
    nextStatus: "WAIVED",
    cleanedReason: null,
    waiverDueAt,
    message: `Granted 15-day conditional waiver on "${doc.doc_title}" (${doc.doc_id}, due ${waiverDueAt}). Synced to employee /me dossier.`,
  };
}

/**
 * Deterministic Non-Destructive Checklist Template Swap preview (US-3.1).
 * Guarantees ZERO previously uploaded, submitted, waived, or verified files
 * are ever deleted — only unfulfilled `PENDING` slots absent from the target
 * template transition to `ARCHIVED_UNFULFILLED`.
 */
export function previewChecklistTemplateSwap(
  employeeDocs: readonly WorkspaceSelfDocument[],
  targetTemplate: WorkspaceChecklistTemplate
): ChecklistSwapPreview {
  const activeDocs = employeeDocs.filter(
    (doc) =>
      doc.doc_status !== "DISPOSED" &&
      doc.doc_status !== "ARCHIVED_UNFULFILLED"
  );
  const targetCodes = new Set(targetTemplate.slots.map((slot) => slot.tpl_code));
  const existingActiveCodes = new Set(activeDocs.map((doc) => doc.doc_tpl_code));

  const addedSlots = targetTemplate.slots.filter(
    (slot) => !existingActiveCodes.has(slot.tpl_code)
  );

  const archivedUnfulfilledDocs: WorkspaceSelfDocument[] = [];
  const preservedDocs: WorkspaceSelfDocument[] = [];

  for (const doc of activeDocs) {
    const hasUploadedOrExecutedArtifact =
      doc.doc_file_name !== null ||
      doc.esg_certificate !== null ||
      doc.doc_status === "SUBMITTED" ||
      doc.doc_status === "VERIFIED" ||
      doc.doc_status === "WAIVED" ||
      doc.doc_status === "NEEDS_RESUBMISSION";

    if (!targetCodes.has(doc.doc_tpl_code) && !hasUploadedOrExecutedArtifact) {
      archivedUnfulfilledDocs.push(doc);
    } else {
      preservedDocs.push(doc);
    }
  }

  const preservedUploadedCount = preservedDocs.filter(
    (doc) => doc.doc_file_name !== null || doc.esg_certificate !== null
  ).length;

  return {
    targetTemplate,
    addedSlots,
    archivedUnfulfilledDocs,
    preservedDocs,
    preservedUploadedCount,
    deletedFilesCount: 0,
  };
}

/**
 * Previews deterministic 4-tier retention clock recalculations for an employee
 * based on a target `emp_separated_at` date.
 */
export function previewSeparationRetentionRecalculation(
  employeeDocs: readonly WorkspaceSelfDocument[],
  separatedAtIso: string,
  referenceDateIso = WORKSPACE_REFERENCE_DATE_ISO
): readonly SeparationRetentionPreviewRow[] {
  return employeeDocs
    .filter((doc) => doc.doc_status !== "DISPOSED")
    .map((doc) => {
      const recalculated = computeStatutoryRetentionUntil(
        doc.doc_retention_class,
        separatedAtIso
      );
      return {
        doc_id: doc.doc_id,
        doc_title: doc.doc_title,
        doc_retention_class: doc.doc_retention_class,
        currentRetentionUntil: doc.doc_retention_until,
        recalculatedRetentionUntil: recalculated,
        isExpiredUnderPreview: recalculated <= referenceDateIso,
        doc_legal_hold: doc.doc_legal_hold === true,
      };
    });
}

/**
 * Validates toggling `doc_legal_hold` with a required non-empty reason when
 * enabling hold (explicitly preserving RA 10173 Sec. 16(c) employee copy access).
 */
export function validateLegalHoldMutation(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly enableHold: boolean;
  readonly reason: string;
  readonly orgUnits: readonly SetupOrgUnit[];
}): LegalHoldValidationResult {
  const { actor, doc, enableHold, reason, orgUnits } = params;

  if (!actor.capabilities.has("vault.retention.manage")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks vault.retention.manage capability.`,
    };
  }

  if (!isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Document ${doc.doc_id} is outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (doc.doc_status === "DISPOSED") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DOCUMENT_DISPOSED",
      message: `409 Conflict: Cannot modify Legal Hold on already-disposed record ${doc.doc_id}.`,
    };
  }

  if (enableHold) {
    const cleaned = reason.trim();
    if (cleaned.length < 8) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_LEGAL_HOLD_REASON_REQUIRED",
        message:
          "Enter a non-empty statutory Legal Hold reason (at least 8 characters, e.g., NLRC docket or audit preservation order).",
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      cleanedReason: cleaned,
      message: `Enabled Legal Hold on ${doc.doc_id}. Automated and manual disposal are frozen; employee RA 10173 Sec. 16(c) copy access remains intact.`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    cleanedReason: null,
    message: `Released Legal Hold on ${doc.doc_id}. Statutory 4-tier retention schedule resumed.`,
  };
}

/**
 * Validates certified disposal of an expired 201 document:
 * - Hard-blocks `doc_legal_hold = true` with `409_LEGAL_HOLD_ACTIVE`
 * - Blocks unexpired statutory retention rows with `409_RETENTION_PERIOD_ACTIVE`
 * - Requires explicit unchecked-by-default confirmation (`checked={false}`)
 */
export function validateDocumentDisposal(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly confirmationChecked: boolean;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly referenceDateIso?: string;
}): DocumentDisposalValidationResult {
  const {
    actor,
    doc,
    confirmationChecked,
    orgUnits,
    referenceDateIso = WORKSPACE_REFERENCE_DATE_ISO,
  } = params;

  if (!actor.capabilities.has("vault.disposal.execute")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks vault.disposal.execute capability.`,
    };
  }

  if (!isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Document ${doc.doc_id} is outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (doc.doc_status === "DISPOSED") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_DISPOSED",
      message: `409 Conflict: Document ${doc.doc_id} has already been certified disposed.`,
    };
  }

  if (doc.doc_legal_hold === true) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_LEGAL_HOLD_ACTIVE",
      message: `409 Conflict (409_LEGAL_HOLD_ACTIVE): Disposal blocked because Legal Hold is active on ${doc.doc_id} ("${doc.doc_legal_hold_reason ?? "Preservation order active"}"). Release Legal Hold with documented authorization before disposing.`,
    };
  }

  if (doc.doc_retention_until > referenceDateIso) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_RETENTION_PERIOD_ACTIVE",
      message: `409 Conflict (409_RETENTION_PERIOD_ACTIVE): Statutory retention (${doc.doc_retention_class}) remains active until ${doc.doc_retention_until}. Early destruction is prohibited.`,
    };
  }

  if (!confirmationChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_DISPOSAL_CONFIRMATION_REQUIRED",
      message:
        "Check the affirmative disposal attestation box before permanently zeroing the storage object key and issuing the Certificate of Disposal.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    message: `Certified disposal validated for ${doc.doc_id}.`,
  };
}

/**
 * Builds an inspectable/printable RA 10173 Sec. 27(b) Certificate of Disposal.
 */
export function buildDisposalCertificate(params: {
  readonly certId: string;
  readonly doc: WorkspaceSelfDocument;
  readonly employee: Pick<AuthzEmployeeNode, "emp_code" | "emp_legal_full_name">;
  readonly actor: ActiveMemberContext;
  readonly disposedAtUtc: string;
}): WorkspaceDisposalCertificate {
  const { certId, doc, employee, actor, disposedAtUtc } = params;
  const digest = computeDeterministicSha256Preview(
    `${certId}|${doc.doc_id}|${doc.doc_emp_id}|${doc.doc_retention_class}|${actor.mem_id}|${disposedAtUtc}`
  );

  return {
    cert_id: certId,
    doc_id: doc.doc_id,
    doc_emp_id: doc.doc_emp_id,
    emp_legal_full_name: employee.emp_legal_full_name,
    emp_code: employee.emp_code,
    doc_ou_id: doc.doc_ou_id,
    doc_title: doc.doc_title,
    doc_tpl_code: doc.doc_tpl_code,
    doc_retention_class: doc.doc_retention_class,
    doc_retention_until: doc.doc_retention_until,
    disposed_by_mem_id: actor.mem_id,
    disposed_by_name: actor.emp_legal_full_name,
    disposed_at_utc: disposedAtUtc,
    storage_key_zeroed: true,
    statutory_basis: "RA 10173 Sec. 27(b) & NPC Circular 2023-04",
    cert_sha256_digest: digest,
  };
}

/**
 * Validates archiving a returned externally notarized Tier-2 ENF PDF/A
 * pursuant to Supreme Court A.M. No. 24-10-14-SC.
 */
export function validateEnfReturnArchive(params: {
  readonly actor: ActiveMemberContext;
  readonly doc: WorkspaceSelfDocument;
  readonly provider: string;
  readonly notaryCommissionNo: string;
  readonly edstStampRef: string;
  readonly renVideoRef?: string;
  readonly fileName: string;
  readonly orgUnits: readonly SetupOrgUnit[];
}): EnfReturnArchiveValidationResult {
  const {
    actor,
    doc,
    provider,
    notaryCommissionNo,
    edstStampRef,
    renVideoRef = "",
    fileName,
    orgUnits,
  } = params;

  if (!actor.capabilities.has("vault.enf.archive")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks vault.enf.archive capability.`,
    };
  }

  if (!isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Document ${doc.doc_id} is outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (doc.doc_emp_id === actor.emp_id) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_VERIFICATION_BLOCKED",
      message: `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks archiving and verifying a notarized ENF return on your own 201 record (${doc.doc_id}).`,
    };
  }

  if (!doc.tpl_requires_notarization) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_NOT_ENF_DOCUMENT",
      message: `409 Conflict: Document ${doc.doc_id} is not a Tier-2 notarization-bound instrument.`,
    };
  }

  const normalizedCommissionNo = notaryCommissionNo.trim().toUpperCase();
  const normalizedEdstRef = edstStampRef.trim().toUpperCase();
  const normalizedProvider = provider.trim() || "Twala";
  const normalizedRenVideoRef = renVideoRef.trim() || null;

  if (normalizedCommissionNo.length < 5 || normalizedEdstRef.length < 5) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_ENF_METADATA",
      message:
        "Enter valid Notary Commission No. (min 5 chars, e.g., NC-2026-CEB-0418) and eDST Stamp Reference (min 5 chars, e.g., EDST-2026-091842).",
    };
  }

  const normalizedFileName = fileName.trim();
  if (!normalizedFileName || !normalizedFileName.toLowerCase().endsWith(".pdf")) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_PDFA_FILENAME",
      message:
        "Returned ENF notarized archive must be a PDF/A file ending in .pdf.",
    };
  }

  const sha256Digest = computeDeterministicSha256Preview(
    `${doc.doc_id}|${normalizedProvider}|${normalizedCommissionNo}|${normalizedEdstRef}|${normalizedRenVideoRef ?? "NONE"}|${normalizedFileName}`
  );

  return {
    ok: true,
    httpStatus: 200,
    normalizedFileName,
    normalizedCommissionNo,
    normalizedEdstRef,
    normalizedRenVideoRef,
    normalizedProvider,
    sha256Digest,
    storageObjectKey: `r2://${doc.doc_org_id}/201/${doc.doc_emp_id}/enf/${doc.doc_id}/${normalizedFileName}`,
    message: `Archived Tier-2 ENF notarized PDF/A for ${doc.doc_id} (${normalizedProvider} · ${normalizedCommissionNo} · ${sha256Digest}).`,
  };
}

/**
 * Generates an OU-scoped 1-Click DOLE DO 238-23 Inspection Packet summary.
 * Strictly filters employees, 201 verification matrix, DTR/NSD rows, and OSH
 * policy acknowledgments to the actor's authorized OUs and excludes raw clinical
 * PEME binaries from general labor inspection bundles.
 */
export function buildDoleInspectionPacket(params: {
  readonly pktId: string;
  readonly actor: ActiveMemberContext;
  readonly orgName: string;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly employees: readonly AuthzEmployeeNode[];
  readonly documents: readonly WorkspaceSelfDocument[];
  readonly dtrSummaryRows: readonly WorkspaceDtrSummaryRow[];
  readonly dtrExceptions: readonly WorkspaceDtrException[];
  readonly generatedAtUtc: string;
}): WorkspaceDolePacketSummary {
  const {
    pktId,
    actor,
    orgName,
    orgUnits,
    employees,
    documents,
    dtrSummaryRows,
    dtrExceptions,
    generatedAtUtc,
  } = params;

  const scopedEmployees = employees.filter(
    (emp) =>
      emp.emp_lifecycle_status === "ACTIVE" &&
      isOuWithinActorScope(actor, emp.emp_ou_id, orgUnits)
  );
  const totalActiveEmployees = employees.filter(
    (emp) => emp.emp_lifecycle_status === "ACTIVE"
  ).length;
  const excludedOutOfOuCount = Math.max(
    0,
    totalActiveEmployees - scopedEmployees.length
  );

  const scopedDocs = documents.filter(
    (doc) =>
      doc.doc_status !== "DISPOSED" &&
      doc.doc_status !== "ARCHIVED_UNFULFILLED" &&
      isOuWithinActorScope(actor, doc.doc_ou_id, orgUnits)
  );

  const scopedDtrRows = dtrSummaryRows.filter((row) =>
    isOuWithinActorScope(actor, row.att_ou_id, orgUnits)
  );
  const scopedPendingDtrExceptions = dtrExceptions.filter(
    (exc) =>
      exc.exc_status === "PENDING" &&
      isOuWithinActorScope(actor, exc.exc_ou_id, orgUnits)
  ).length;

  let verified = 0;
  let submitted = 0;
  let waived = 0;
  let needsResubmission = 0;
  let pending = 0;
  let pemeExcluded = 0;
  let contractCount = 0;
  let acknowledgedOshCount = 0;

  for (const doc of scopedDocs) {
    if (doc.doc_is_health_spi) {
      pemeExcluded += 1;
      continue;
    }
    if (doc.doc_type === "CONTRACT" || doc.doc_tpl_code.includes("CONTRACT") || doc.doc_tpl_code.includes("PROB-DAY1")) {
      contractCount += 1;
    }
    if (
      (doc.doc_type === "POLICY_ACK" || doc.doc_tpl_code.includes("OSH") || doc.doc_tpl_code.includes("HANDBOOK")) &&
      doc.doc_status === "VERIFIED"
    ) {
      acknowledgedOshCount += 1;
    }

    if (doc.doc_status === "VERIFIED") verified += 1;
    else if (doc.doc_status === "SUBMITTED") submitted += 1;
    else if (doc.doc_status === "WAIVED") waived += 1;
    else if (doc.doc_status === "NEEDS_RESUBMISSION") needsResubmission += 1;
    else if (doc.doc_status === "PENDING") pending += 1;
  }

  const totalPayableNsdMins = scopedDtrRows.reduce(
    (sum, row) => sum + row.nsd_minutes_22_06,
    0
  );

  const scopedOuPaths = actor.isGlobalScope
    ? ["/"]
    : actor.scopedOuPaths;

  const scopeLabel = actor.isGlobalScope
    ? "All Organization Units (/)"
    : `${actor.primaryOuName} (${actor.primaryOuPath} + child units)`;

  const manifestDigest = computeDeterministicSha256Preview(
    `${pktId}|${actor.mem_id}|${scopedOuPaths.join(",")}|${scopedEmployees.length}|${scopedDocs.length}|${totalPayableNsdMins}|${generatedAtUtc}`
  );

  return {
    pkt_id: pktId,
    org_name: orgName,
    scope_label: scopeLabel,
    generated_by_mem_id: actor.mem_id,
    generated_by_name: actor.emp_legal_full_name,
    generated_at_utc: generatedAtUtc,
    scoped_ou_paths: scopedOuPaths,
    excluded_out_of_ou_count: excludedOutOfOuCount,
    employee_count: scopedEmployees.length,
    contract_count: contractCount,
    dtr_row_count: scopedDtrRows.length,
    total_payable_nsd_mins: totalPayableNsdMins,
    pending_dtr_exceptions: scopedPendingDtrExceptions,
    verification_matrix: {
      verified,
      submitted,
      waived,
      needs_resubmission: needsResubmission,
      pending,
      peme_isolated_excluded_count: pemeExcluded,
    },
    acknowledged_osh_policy_count: acknowledgedOshCount,
    manifest_sha256_digest: manifestDigest,
  };
}

/**
 * Validates creating a new Path A `PRE_BOARDING` hire via `emp_personal_email`,
 * blocking shared mailboxes and out-of-OU assignments.
 */
export function validatePreBoardingInvite(params: {
  readonly actor: ActiveMemberContext;
  readonly input: PreBoardingInviteInput;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly employees: readonly (AuthzEmployeeNode & {
    readonly emp_email?: string;
  })[];
  readonly existingPreBoardingHires: readonly WorkspacePreBoardingHire[];
}): PreBoardingInviteValidationResult {
  const { actor, input, orgUnits, employees, existingPreBoardingHires } = params;

  if (!actor.capabilities.has("onboarding.desk.manage")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks onboarding.desk.manage capability.`,
    };
  }

  const targetUnit = orgUnits.find((unit) => unit.ou_id === input.emp_ou_id);
  if (!targetUnit) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_OU",
      message: "Select a valid active organization unit for the incoming hire.",
    };
  }

  if (!isOuWithinActorScope(actor, targetUnit.ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Cannot invite a pre-boarding hire into "${targetUnit.ou_name}" (${targetUnit.ou_materialized_path}) — outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  const cleanedName = input.emp_legal_full_name.trim();
  if (cleanedName.length < 2) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_FULL_NAME",
      message: "Enter the incoming hire's legal full name (at least 2 characters).",
    };
  }

  const cleanedJobTitle = input.emp_job_title.trim();
  if (cleanedJobTitle.length < 2) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_JOB_TITLE",
      message: "Enter a display job title (at least 2 characters).",
    };
  }

  const cleanedEmail = input.emp_personal_email.trim().toLowerCase();
  if (!isValidEmailSyntax(cleanedEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_EMAIL",
      message: "Enter a valid individual personal email address for pre-boarding.",
    };
  }

  if (isSharedMailboxEmail(cleanedEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SHARED_MAILBOX_BLOCKED",
      message: `422 Blocked (ISO 27001 A.5.16): Shared or generic role inbox "${cleanedEmail}" (hr@, admin@, info@, etc.) is prohibited for accountable accounts.`,
    };
  }

  const emailInUse =
    employees.some((emp) => emp.emp_email?.toLowerCase() === cleanedEmail) ||
    existingPreBoardingHires.some(
      (hire) =>
        hire.emp_personal_email.toLowerCase() === cleanedEmail ||
        hire.emp_corporate_email?.toLowerCase() === cleanedEmail
    );

  if (emailInUse) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DUPLICATE_EMAIL",
      message: `409 Conflict: Email "${cleanedEmail}" is already associated with an active or pre-boarding record.`,
    };
  }

  const manager = employees.find(
    (emp) =>
      emp.emp_id === input.emp_reports_to_emp_id &&
      emp.emp_lifecycle_status === "ACTIVE"
  );
  if (!manager) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_MANAGER",
      message: "Select an active reporting manager (emp_reports_to_emp_id).",
    };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.emp_target_start_date.trim())) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_START_DATE",
      message: "Select a valid target start date (YYYY-MM-DD).",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    cleanedName,
    cleanedJobTitle,
    cleanedPersonalEmail: cleanedEmail,
    targetOuName: targetUnit.ou_name,
    message: `Invited ${cleanedName} as PRE_BOARDING into ${targetUnit.ou_name}.`,
  };
}

/**
 * Constructs strictly the 6 operational keys allowed to leave Loombrace during
 * Path A Step 1 IT provisioning handoff (RA 10173 data minimization).
 * Never includes government IDs, PEME/health status, or personal SPI.
 */
export function buildSpiStrippedItProvisioningDto(params: {
  readonly legalName: string;
  readonly jobTitle: string;
  readonly orgUnitName: string;
  readonly managerName: string;
  readonly startDate: string;
  readonly proposedEmail: string;
}): SpiStrippedItProvisioningDto {
  return {
    legalName: params.legalName.trim(),
    jobTitle: params.jobTitle.trim(),
    orgUnitName: params.orgUnitName.trim(),
    managerName: params.managerName.trim(),
    startDate: params.startDate.trim(),
    proposedEmail: params.proposedEmail.trim().toLowerCase(),
  };
}

/**
 * Validates Path A Step 1 ("Approve for Day 1 & Request IT Account"), enforcing
 * OU scope, shared-mailbox screening, and optional SSRF-safe webhook validation.
 */
export function validateItProvisioningDispatch(params: {
  readonly actor: ActiveMemberContext;
  readonly hire: WorkspacePreBoardingHire;
  readonly proposedEmail: string;
  readonly optionalWebhookUrl: string;
  readonly orgUnits: readonly SetupOrgUnit[];
  readonly employees: readonly AuthzEmployeeNode[];
}): ItProvisioningDispatchValidationResult {
  const {
    actor,
    hire,
    proposedEmail,
    optionalWebhookUrl,
    orgUnits,
    employees,
  } = params;

  if (!actor.capabilities.has("onboarding.desk.manage")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks onboarding.desk.manage capability.`,
    };
  }

  if (!isOuWithinActorScope(actor, hire.emp_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Candidate ${hire.pre_emp_id} is outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (hire.emp_lifecycle_status === "ACTIVE") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_ACTIVE",
      message: `${hire.emp_legal_full_name} has already been promoted to ACTIVE.`,
    };
  }

  const cleanedEmail = proposedEmail.trim().toLowerCase();
  if (!isValidEmailSyntax(cleanedEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_PROPOSED_EMAIL",
      message: "Enter a valid proposed corporate email address for IT provisioning.",
    };
  }

  if (isSharedMailboxEmail(cleanedEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SHARED_MAILBOX_BLOCKED",
      message: `Proposed mailbox "${cleanedEmail}" is a generic shared role inbox and is blocked.`,
    };
  }

  let normalizedWebhookUrl: string | null = null;
  let webhookHostname: string | null = null;

  const trimmedWebhook = optionalWebhookUrl.trim();
  if (trimmedWebhook.length > 0) {
    const webhookCheck = validateWebhookEndpoint(trimmedWebhook);
    if (!webhookCheck.ok) {
      return {
        ok: false,
        httpStatus: 422,
        code: webhookCheck.code,
        message: webhookCheck.message,
      };
    }
    normalizedWebhookUrl = webhookCheck.normalizedUrl;
    webhookHostname = webhookCheck.hostname;
  }

  const unitName =
    orgUnits.find((unit) => unit.ou_id === hire.emp_ou_id)?.ou_name ??
    "Operations";
  const managerName =
    employees.find((emp) => emp.emp_id === hire.emp_reports_to_emp_id)
      ?.emp_legal_full_name ?? hire.emp_reports_to_emp_id;

  const dto = buildSpiStrippedItProvisioningDto({
    legalName: hire.emp_legal_full_name,
    jobTitle: hire.emp_job_title,
    orgUnitName: unitName,
    managerName,
    startDate: hire.emp_target_start_date,
    proposedEmail: cleanedEmail,
  });

  return {
    ok: true,
    httpStatus: 200,
    proposedEmail: cleanedEmail,
    normalizedWebhookUrl,
    webhookHostname,
    dto,
    message: `Created IT provisioning ticket & SPI-stripped outbox dispatch for ${hire.emp_legal_full_name}.`,
  };
}

/**
 * Validates Path A Step 2 ("Atomic Identity Promotion") against OU scope,
 * active seat cap, shared-mailbox block, and the live Dual Organization Email
 * Security Policy (`CORPORATE_DOMAIN_ONLY` -> `422_CORPORATE_DOMAIN_REQUIRED`;
 * `PERSONAL_EMAIL_MFA_REQUIRED` -> allows personal email with mandatory AAL2 MFA notice).
 */
export function validateIdentityPromotion(params: {
  readonly actor: ActiveMemberContext;
  readonly hire: WorkspacePreBoardingHire;
  readonly corporateEmail: string;
  readonly emailPolicy: WorkspaceEmailPolicy;
  readonly domainRecord: WorkspaceDomainRecord;
  readonly activeEmployeeCount: number;
  readonly seatCap: number;
  readonly existingEmployees: readonly (AuthzEmployeeNode & {
    readonly emp_email?: string;
  })[];
  readonly orgUnits: readonly SetupOrgUnit[];
}): IdentityPromotionValidationResult {
  const {
    actor,
    hire,
    corporateEmail,
    emailPolicy,
    domainRecord,
    activeEmployeeCount,
    seatCap,
    existingEmployees,
    orgUnits,
  } = params;

  if (!actor.capabilities.has("onboarding.desk.manage")) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CAPABILITY_REQUIRED",
      message: `403 Forbidden: Security group ${actor.grp_code} lacks onboarding.desk.manage capability.`,
    };
  }

  if (!isOuWithinActorScope(actor, hire.emp_ou_id, orgUnits)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_SCOPE",
      message: `403 Forbidden (403_OUT_OF_OU_SCOPE): Candidate ${hire.pre_emp_id} is outside your assigned OU scope (${actor.primaryOuPath}).`,
    };
  }

  if (hire.emp_lifecycle_status === "ACTIVE") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_ACTIVE",
      message: `${hire.emp_legal_full_name} has already been promoted to ACTIVE.`,
    };
  }

  if (activeEmployeeCount >= seatCap) {
    return {
      ok: false,
      httpStatus: 409,
      code: "ENTITLEMENT_SEAT_CAP_REACHED",
      message: `Active staff seat capacity reached (${activeEmployeeCount}/${seatCap} active seats). Expand seat entitlements before promoting additional staff.`,
    };
  }

  const normalized = corporateEmail.trim().toLowerCase();
  if (!isValidEmailSyntax(normalized)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_EMAIL",
      message: "Enter a valid individual login email address for active staff promotion.",
    };
  }

  if (isSharedMailboxEmail(normalized)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SHARED_MAILBOX_BLOCKED",
      message: `422 Blocked (ISO 27001 A.5.16): Shared role mailbox "${normalized}" cannot be assigned as an individual employee login.`,
    };
  }

  const atIndex = normalized.lastIndexOf("@");
  const emailDomain = atIndex > 0 ? normalized.slice(atIndex + 1) : "";
  const verifiedDomain = domainRecord.dmn_hostname.trim().toLowerCase();

  if (emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY") {
    if (
      domainRecord.dmn_status !== "VERIFIED" ||
      !verifiedDomain ||
      emailDomain !== verifiedDomain
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_CORPORATE_DOMAIN_REQUIRED",
        message: `422 Unprocessable Entity (422_CORPORATE_DOMAIN_REQUIRED): Organization policy is CORPORATE_DOMAIN_ONLY — active login email must match verified tenant domain @${verifiedDomain}.`,
      };
    }
  }

  const duplicateEmail = existingEmployees.some(
    (emp) => emp.emp_email?.toLowerCase() === normalized
  );
  if (duplicateEmail) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DUPLICATE_EMAIL",
      message: `409 Conflict: Login email "${normalized}" is already assigned to an existing staff member.`,
    };
  }

  const isPersonalDomainInSmeMode =
    emailPolicy.pol_email_mode === "PERSONAL_EMAIL_MFA_REQUIRED" &&
    emailDomain !== verifiedDomain;

  return {
    ok: true,
    httpStatus: 200,
    normalizedCorporateEmail: normalized,
    requiresAal2MfaEnrollmentNotice: isPersonalDomainInSmeMode,
    message: isPersonalDomainInSmeMode
      ? `Validated promotion in Flexible SME Mode (${normalized}; mandatory AAL2 MFA enrollment notice applied).`
      : `Validated promotion against verified corporate domain (@${verifiedDomain}).`,
  };
}
