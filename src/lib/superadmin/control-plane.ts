/**
 * Pure deterministic Platform Superadmin Control Plane Domain Engine (`/superadmin`).
 *
 * Architectural & AppSec Guarantees:
 * - Zero React, DOM, storage, or network dependencies (reusable verbatim in
 *   server route handlers and Server Actions).
 * - Enforces strict control-plane isolation (`403_PLATFORM_SUPERADMIN_REQUIRED`,
 *   `403_SUPERADMIN_AAL2_REQUIRED`) and unconditional zero-PII-snooping
 *   (`403_SUPERADMIN_ZERO_PII_SNOOPING`, `aud_r2_binary_accessed = false`).
 * - Zero hardcoded plan names: all limits, durations, and contract rate locks
 *   operate exclusively on `organization_entitlements` (`ent_*`, `ent_overrides_json`).
 * - Reuses `validateCorporateDomain`, `isSharedMailboxEmail`, `isValidEmailSyntax`,
 *   `computeDeterministicSha256Preview`, `formatBytesReadable`, and
 *   `attemptAuditLogTamper` without duplicating logic.
 */

import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  SETUP_TIMEZONE_OPTIONS,
  type SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  DEFAULT_GUIDED_PILOT_DAYS,
  DEFAULT_SUPERADMIN_SESSION,
  GB_BYTES,
  MAX_GUIDED_PILOT_DAYS,
  MIN_GUIDED_PILOT_DAYS,
  RECOVERY_TOKEN_TTL_MINUTES,
  SUPERADMIN_REFERENCE_NOW_ISO_UTC,
  type EntitlementOverridesJson,
  type OutboxJobStatus,
  type PlatformEntitlementStatus,
  type PlatformJurisdiction,
  type PlatformOutboxJob,
  type PlatformTenantRecord,
  type SubscriptionBillingInterval,
  type SubscriptionCurrency,
  type SubscriptionProvider,
  type SuperadminActorRole,
  type SuperadminAuditAction,
  type SuperadminAuditLogEntry,
  type TenantPiiResourceType,
} from "@/lib/fixtures/superadmin";
import { validateCorporateDomain } from "@/lib/org-setup/org-unit-tree";
import {
  attemptAuditLogTamper,
  type AuditLogTamperGuardResult,
} from "@/lib/workspace/probation-compliance";
import {
  computeDeterministicSha256Preview,
  formatBytesReadable,
} from "@/lib/workspace/self-service";

const VALID_TIMEZONE_SET = new Set<string>(
  SETUP_TIMEZONE_OPTIONS.map((opt) => opt.iana)
);
const ORG_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/;
const SHA256_PREVIEW_PATTERN = /^sha256:[0-9a-f]{8}(?:…|\.{1,3})[0-9a-f]{4}$/i;
const SHA256_FULL_PATTERN = /^(?:sha256:)?[0-9a-f]{64}$/i;

export interface SuperadminAccessInput {
  readonly actorRole: SuperadminActorRole | string;
  readonly aal2Verified: boolean;
  readonly isSandboxSession: boolean;
  readonly actorEmail?: string;
}

export type SuperadminAccessDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly code: "200_SUPERADMIN_AUTHORIZED";
      readonly actorRole: "PLATFORM_SUPERADMIN";
      readonly aal2Verified: true;
      readonly isSandboxSession: false;
      readonly message: string;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED";
      readonly actorRole: string;
      readonly aal2Verified: boolean;
      readonly isSandboxSession: boolean;
      readonly message: string;
    };

export interface SuperadminTenantPiiGuardResult {
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly code: "403_SUPERADMIN_ZERO_PII_SNOOPING";
  readonly targetOrgId: string;
  readonly resourceType: TenantPiiResourceType;
  readonly binaryPayload: null;
  readonly clinicalPayload: null;
  readonly spiPayload: null;
  readonly r2PresignUrlIssued: false;
  readonly statutoryBasis: "RA 10173 Sec. 20 & Sec. 26(b) · Zero-PII Control Plane";
  readonly message: string;
  readonly auditRecord: SuperadminAuditLogEntry;
}

export interface PlatformUpcomingExpiration {
  readonly org_id: string;
  readonly org_name: string;
  readonly ent_status: PlatformEntitlementStatus;
  readonly deadlineUtc: string;
  readonly daysRemaining: number;
  readonly kind: "TRIAL_OR_PILOT_EXPIRY" | "ARCHIVE_PURGE_TTL";
}

export interface PlatformTelemetrySummary {
  readonly totalTenants: number;
  readonly activeTenantCount: number;
  readonly subscribedAndPilotSeats: number;
  readonly totalActiveSeats: number;
  readonly totalSeatCapacity: number;
  readonly statusCounts: Readonly<Record<PlatformEntitlementStatus, number>>;
  readonly providerCounts: Readonly<Record<SubscriptionProvider, number>>;
  readonly totalStorageUsedBytes: number;
  readonly totalStorageAllocatedBytes: number;
  readonly storageUtilizationPct: number;
  readonly failedAndDeadLetterCount: number;
  readonly deadLetterCount: number;
  readonly failedRetryCount: number;
  readonly quotaExceededCount: number;
  readonly upcomingExpirations: readonly PlatformUpcomingExpiration[];
}

export interface GuidedPilotProvisioningInput {
  readonly orgName: string;
  readonly orgSlug: string;
  readonly jurisdiction: PlatformJurisdiction;
  readonly defaultTimezone: SetupTimezoneId;
  readonly founderEmail: string;
  readonly dpoContactEmail?: string;
  readonly corporateDomain?: string;
  readonly maxActiveEmployees: number;
  readonly maxStorageBytes: number;
  readonly maxFileBytes: number;
  readonly maxOutboundEmails?: number;
  readonly durationDays?: number;
}

export type GuidedPilotProvisioningResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_GUIDED_PILOT_PROVISIONED";
      readonly tenant: PlatformTenantRecord;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_DUPLICATE_ORG_SLUG"
        | "422_INVALID_ORG_NAME"
        | "422_INVALID_ORG_SLUG"
        | "422_INVALID_TIMEZONE"
        | "422_INVALID_FOUNDER_EMAIL"
        | "422_SHARED_MAILBOX_BLOCKED"
        | "422_INVALID_CORPORATE_DOMAIN"
        | "422_INVALID_ENTITLEMENT_CAPS"
        | "422_INVALID_PILOT_DURATION";
      readonly message: string;
    };

export interface OfflineInvoiceActivationInput {
  readonly invoiceRef: string;
  readonly currency: SubscriptionCurrency;
  readonly billingInterval: SubscriptionBillingInterval;
  readonly seatQuantity: number;
  readonly maxActiveEmployees: number;
  readonly maxStorageBytes: number;
  readonly maxFileBytes: number;
  readonly maxOutboundEmails: number;
  readonly overrides: EntitlementOverridesJson | null;
}

export type OfflineInvoiceActivationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_OFFLINE_INVOICE_ACTIVATED";
      readonly updatedTenant: PlatformTenantRecord;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_SANDBOX_PROTECTED"
        | "422_INVALID_INVOICE_REF"
        | "422_INVALID_SEAT_QUANTITY"
        | "422_INVALID_ENTITLEMENT_CAPS"
        | "422_INVALID_OVERRIDES_JSON";
      readonly message: string;
    };

export type TenantSuspensionToggleResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_TENANT_SUSPENDED" | "200_TENANT_REACTIVATED";
      readonly updatedTenant: PlatformTenantRecord;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 422;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_SANDBOX_PROTECTED"
        | "409_ALREADY_SUSPENDED"
        | "409_TENANT_NOT_SUSPENDED"
        | "422_REASON_REQUIRED"
        | "422_CONFIRMATION_REQUIRED";
      readonly message: string;
    };

export type RecoveryDnsTokenIssuanceResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_RECOVERY_DNS_TOKEN_ISSUED";
      readonly updatedTenant: PlatformTenantRecord;
      readonly txtHost: string;
      readonly token: string;
      readonly expiresAtUtc: string;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 412;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_SANDBOX_PROTECTED"
        | "412_VERIFIED_DOMAIN_REQUIRED";
      readonly message: string;
    };

export type RecoveryDnsVerificationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_RECOVERY_DNS_VERIFIED";
      readonly updatedTenant: PlatformTenantRecord;
      readonly verifiedAtUtc: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 412;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_SANDBOX_PROTECTED"
        | "412_VERIFIED_DOMAIN_REQUIRED"
        | "412_DNS_RECOVERY_PROOF_REQUIRED"
        | "412_RECOVERY_TOKEN_EXPIRED";
      readonly message: string;
    };

export interface HostileRecoveryLegalProofInput {
  readonly boardResolutionRef: string;
  readonly legalProofSha256: string;
  readonly notaryCommissionNo: string;
  readonly edstReference: string;
}

export interface HostileRecoveryDnsProofInput {
  readonly dnsTxtVerified: boolean;
  readonly observedTxtValue: string;
  readonly dnsVerifiedAtUtc?: string | null;
}

export interface HostileRecoverySuccessorInput {
  readonly email: string;
  readonly fullName?: string;
}

export interface HostileRecoveryAtomicReceipt {
  readonly step1GrantSuccessor: {
    readonly successorEmail: string;
    readonly grantedGroupCode: "ORG_OWNER";
    readonly membershipStatus: "ACTIVE";
    readonly forceFreshAal2: true;
  };
  readonly step2StripOustedAndReparent: {
    readonly oustedOwnerEmail: string;
    readonly membershipStatus: "TERMINATED";
    readonly revokedSessionsPercent: 100;
    readonly totalRevokedSessions: number;
    readonly reparentedDirectReportsCount: number;
    readonly reparentingSummary: string;
    readonly outboxJobId: string;
    readonly notifiedContacts: readonly string[];
  };
  readonly step3ClearSingleUseToken: {
    readonly dmn_recovery_token: null;
    readonly dmn_recovery_expires_at: null;
    readonly dmn_recovery_dns_verified_at_utc: null;
    readonly replayBlocked: true;
  };
  readonly step4ImmutableAudit: {
    readonly aud_id: string;
    readonly aud_is_superadmin: true;
    readonly aud_action: "EMERGENCY_OWNERSHIP_TRANSFER";
    readonly aud_legal_proof_sha256: string;
    readonly aud_dns_verified_at_utc: string;
    readonly aud_r2_binary_accessed: false;
  };
}

export type DualProofHostileRecoveryResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_EMERGENCY_OWNERSHIP_TRANSFER_COMPLETED";
      readonly updatedTenant: PlatformTenantRecord;
      readonly outboxJob: PlatformOutboxJob;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly receipt: HostileRecoveryAtomicReceipt;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409 | 412 | 422;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_SANDBOX_PROTECTED"
        | "412_VERIFIED_DOMAIN_REQUIRED"
        | "412_LEGAL_PROOF_REQUIRED"
        | "412_DNS_RECOVERY_PROOF_REQUIRED"
        | "412_RECOVERY_TOKEN_EXPIRED"
        | "422_REASON_REQUIRED"
        | "422_CONFIRMATION_REQUIRED"
        | "422_INVALID_SUCCESSOR";
      readonly message: string;
    };

export type OutboxRetryValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly code: "200_OUTBOX_JOB_REQUEUED";
      readonly updatedJob: PlatformOutboxJob;
      readonly auditRecord: SuperadminAuditLogEntry;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 409;
      readonly code:
        | "403_PLATFORM_SUPERADMIN_REQUIRED"
        | "403_SUPERADMIN_AAL2_REQUIRED"
        | "409_JOB_NOT_RETRYABLE";
      readonly message: string;
    };

export interface SuperadminAuditTamperResult {
  readonly guard: AuditLogTamperGuardResult;
  readonly auditRecord: SuperadminAuditLogEntry;
}

function addMinutesUtc(isoUtc: string, minutes: number): string {
  const baseMs = Date.parse(isoUtc);
  const safeBase = Number.isFinite(baseMs)
    ? baseMs
    : Date.parse(SUPERADMIN_REFERENCE_NOW_ISO_UTC);
  return new Date(safeBase + minutes * 60 * 1000).toISOString().replace(".000Z", "Z");
}

function addDaysUtc(isoUtc: string, days: number): string {
  return addMinutesUtc(isoUtc, days * 24 * 60);
}

function extractEmailDomain(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  return atIndex > 0 ? normalized.slice(atIndex + 1) : "";
}

function buildSuperadminAuditId(nextAudSeq?: number): string {
  const seq = typeof nextAudSeq === "number" && nextAudSeq > 0 ? nextAudSeq : 101;
  return `aud-sa-${String(seq).padStart(3, "0")}`;
}

function buildSuperadminAuditEntry(params: {
  readonly nextAudSeq?: number;
  readonly orgId: string | null;
  readonly orgName: string;
  readonly actorEmail?: string;
  readonly action: SuperadminAuditAction;
  readonly httpStatus: number;
  readonly summary: string;
  readonly reason: string;
  readonly legalProofSha256?: string | null;
  readonly dnsVerifiedAtUtc?: string | null;
  readonly referenceNowIsoUtc: string;
}): SuperadminAuditLogEntry {
  const audId = buildSuperadminAuditId(params.nextAudSeq);
  const actorEmail =
    params.actorEmail?.trim() || DEFAULT_SUPERADMIN_SESSION.actorEmail;

  return {
    aud_id: audId,
    aud_org_id: params.orgId,
    aud_org_name: params.orgName,
    aud_actor_email: actorEmail,
    aud_actor_role: "PLATFORM_SUPERADMIN",
    aud_is_superadmin: true,
    aud_action: params.action,
    aud_http_status: params.httpStatus,
    aud_summary: params.summary,
    aud_reason: params.reason,
    aud_legal_proof_sha256: params.legalProofSha256 ?? null,
    aud_dns_verified_at_utc: params.dnsVerifiedAtUtc ?? null,
    aud_r2_binary_accessed: false,
    aud_payload_sha256: computeDeterministicSha256Preview(
      `${audId}|${params.orgId ?? "platform"}|${params.action}|${params.httpStatus}|${params.legalProofSha256 ?? "none"}|${params.referenceNowIsoUtc}`
    ),
    aud_created_at_utc: params.referenceNowIsoUtc,
  };
}

/**
 * Formats byte counts cleanly across GB and MB/KB/B scales, delegating sub-GB
 * sizes directly to `formatBytesReadable()` from `self-service.ts`.
 */
export function formatPlatformStorageBytes(bytes: number): string {
  const safe = Math.max(0, bytes);
  if (safe >= GB_BYTES) {
    const gb = safe / GB_BYTES;
    return `${gb.toFixed(gb % 1 === 0 ? 0 : 1)} GB`;
  }
  return formatBytesReadable(safe);
}

/**
 * 1. Explicit Platform Control Plane Access Guard.
 *
 * Allows ONLY `PLATFORM_SUPERADMIN` with `aal2Verified === true` and
 * `isSandboxSession === false`. Rejects all tenant roles and sandbox sessions
 * with `403_PLATFORM_SUPERADMIN_REQUIRED`, and unverified Superadmin MFA with
 * `403_SUPERADMIN_AAL2_REQUIRED`.
 */
export function evaluateSuperadminAccess(
  input: SuperadminAccessInput
): SuperadminAccessDecision {
  if (input.isSandboxSession) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_PLATFORM_SUPERADMIN_REQUIRED",
      actorRole: input.actorRole,
      aal2Verified: input.aal2Verified,
      isSandboxSession: true,
      message:
        "403 Forbidden (403_PLATFORM_SUPERADMIN_REQUIRED): Interactive sandbox sessions are isolated from the Platform Superadmin Control Plane.",
    };
  }

  if (input.actorRole !== "PLATFORM_SUPERADMIN") {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_PLATFORM_SUPERADMIN_REQUIRED",
      actorRole: input.actorRole,
      aal2Verified: input.aal2Verified,
      isSandboxSession: false,
      message: `403 Forbidden (403_PLATFORM_SUPERADMIN_REQUIRED): Role ${input.actorRole} is a tenant workspace identity and cannot access Platform Superadmin Control Plane operations.`,
    };
  }

  if (!input.aal2Verified) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_SUPERADMIN_AAL2_REQUIRED",
      actorRole: "PLATFORM_SUPERADMIN",
      aal2Verified: false,
      isSandboxSession: false,
      message:
        "403 Forbidden (403_SUPERADMIN_AAL2_REQUIRED): NIST SP 800-63B-4 AAL2 MFA verification is mandatory before operating the Platform Superadmin Control Plane.",
    };
  }

  return {
    allowed: true,
    httpStatus: 200,
    code: "200_SUPERADMIN_AUTHORIZED",
    actorRole: "PLATFORM_SUPERADMIN",
    aal2Verified: true,
    isSandboxSession: false,
    message:
      "PLATFORM_SUPERADMIN session verified with AAL2 MFA on isolated control plane.",
  };
}

/**
 * 2. Unconditional Zero-PII-Snooping Boundary Guard.
 *
 * Hard-blocks any Superadmin attempt to read tenant 201 binaries, PEME health
 * files, or employee SPI with `403_SUPERADMIN_ZERO_PII_SNOOPING` and generates
 * an append-only `aud_is_superadmin = true` denial record.
 */
export function attemptSuperadminTenantPiiAccess(params: {
  readonly targetOrgId: string;
  readonly resourceType: TenantPiiResourceType;
  readonly targetOrgName?: string;
  readonly actorEmail?: string;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): SuperadminTenantPiiGuardResult {
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;
  const orgLabel = params.targetOrgName ?? params.targetOrgId;

  const message = `403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant ${params.resourceType} for ${orgLabel} (${params.targetOrgId}). Zero R2 presigned URLs issued and zero clinical or employee SPI disclosed.`;

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: params.targetOrgId,
    orgName: orgLabel,
    actorEmail: params.actorEmail,
    action: "SUPERADMIN_PII_SNOOPING_BLOCKED",
    httpStatus: 403,
    summary: `Blocked Superadmin read probe against ${params.resourceType} (aud_r2_binary_accessed = false).`,
    reason: `Automatic Zero-PII-Snooping policy block for ${params.resourceType}.`,
    referenceNowIsoUtc,
  });

  return {
    allowed: false,
    httpStatus: 403,
    code: "403_SUPERADMIN_ZERO_PII_SNOOPING",
    targetOrgId: params.targetOrgId,
    resourceType: params.resourceType,
    binaryPayload: null,
    clinicalPayload: null,
    spiPayload: null,
    r2PresignUrlIssued: false,
    statutoryBasis:
      "RA 10173 Sec. 20 & Sec. 26(b) · Zero-PII Control Plane",
    message,
    auditRecord,
  };
}

/**
 * 3. Cross-Tenant Aggregate Platform Telemetry (strictly zero employee PII).
 */
export function computePlatformTelemetry(
  tenants: readonly PlatformTenantRecord[],
  outboxJobs: readonly PlatformOutboxJob[],
  referenceNowIsoUtc: string = SUPERADMIN_REFERENCE_NOW_ISO_UTC
): PlatformTelemetrySummary {
  const statusCounts: Record<PlatformEntitlementStatus, number> = {
    SANDBOX: 0,
    TRIAL_ACTIVE: 0,
    GUIDED_PILOT: 0,
    SUBSCRIBED_ACTIVE: 0,
    PAST_DUE_GRACE: 0,
    READ_ONLY_ARCHIVE: 0,
    SUSPENDED: 0,
  };

  const providerCounts: Record<SubscriptionProvider, number> = {
    HITPAY: 0,
    PADDLE: 0,
    OFFLINE_INVOICE: 0,
  };

  let activeTenantCount = 0;
  let subscribedAndPilotSeats = 0;
  let totalActiveSeats = 0;
  let totalSeatCapacity = 0;
  let totalStorageUsedBytes = 0;
  let totalStorageAllocatedBytes = 0;

  const nowMs = Date.parse(referenceNowIsoUtc);
  const upcomingExpirations: PlatformUpcomingExpiration[] = [];

  for (const tenant of tenants) {
    const status = tenant.entitlements.ent_status;
    statusCounts[status] += 1;
    providerCounts[tenant.subscription.sub_provider] += 1;

    if (
      status === "SUBSCRIBED_ACTIVE" ||
      status === "GUIDED_PILOT" ||
      status === "TRIAL_ACTIVE" ||
      status === "PAST_DUE_GRACE"
    ) {
      activeTenantCount += 1;
    }

    if (status === "SUBSCRIBED_ACTIVE" || status === "GUIDED_PILOT") {
      subscribedAndPilotSeats += tenant.org_active_employee_count;
    }

    totalActiveSeats += tenant.org_active_employee_count;
    totalSeatCapacity += tenant.entitlements.ent_max_active_employees;
    totalStorageUsedBytes += tenant.org_storage_used_bytes;
    totalStorageAllocatedBytes += tenant.entitlements.ent_max_storage_bytes;

    if (
      (status === "TRIAL_ACTIVE" || status === "GUIDED_PILOT") &&
      tenant.entitlements.ent_expires_at_utc
    ) {
      const deadlineMs = Date.parse(tenant.entitlements.ent_expires_at_utc);
      if (Number.isFinite(deadlineMs) && Number.isFinite(nowMs)) {
        const daysRemaining = Math.max(
          0,
          Math.ceil((deadlineMs - nowMs) / (24 * 60 * 60 * 1000))
        );
        if (daysRemaining <= 35) {
          upcomingExpirations.push({
            org_id: tenant.org_id,
            org_name: tenant.org_name,
            ent_status: status,
            deadlineUtc: tenant.entitlements.ent_expires_at_utc,
            daysRemaining,
            kind: "TRIAL_OR_PILOT_EXPIRY",
          });
        }
      }
    }

    if (
      status === "READ_ONLY_ARCHIVE" &&
      tenant.entitlements.ent_archive_purge_at_utc
    ) {
      const purgeMs = Date.parse(tenant.entitlements.ent_archive_purge_at_utc);
      if (Number.isFinite(purgeMs) && Number.isFinite(nowMs)) {
        const daysRemaining = Math.max(
          0,
          Math.ceil((purgeMs - nowMs) / (24 * 60 * 60 * 1000))
        );
        upcomingExpirations.push({
          org_id: tenant.org_id,
          org_name: tenant.org_name,
          ent_status: status,
          deadlineUtc: tenant.entitlements.ent_archive_purge_at_utc,
          daysRemaining,
          kind: "ARCHIVE_PURGE_TTL",
        });
      }
    }
  }

  upcomingExpirations.sort((a, b) => a.daysRemaining - b.daysRemaining);

  let deadLetterCount = 0;
  let failedRetryCount = 0;
  let quotaExceededCount = 0;

  for (const job of outboxJobs) {
    if (job.obx_status === "DEAD_LETTER") deadLetterCount += 1;
    else if (job.obx_status === "FAILED_RETRY") failedRetryCount += 1;
    else if (job.obx_status === "QUOTA_EXCEEDED") quotaExceededCount += 1;
  }

  const storageUtilizationPct =
    totalStorageAllocatedBytes > 0
      ? Math.min(
          100,
          Math.round((totalStorageUsedBytes / totalStorageAllocatedBytes) * 100)
        )
      : 0;

  return {
    totalTenants: tenants.length,
    activeTenantCount,
    subscribedAndPilotSeats,
    totalActiveSeats,
    totalSeatCapacity,
    statusCounts,
    providerCounts,
    totalStorageUsedBytes,
    totalStorageAllocatedBytes,
    storageUtilizationPct,
    failedAndDeadLetterCount:
      deadLetterCount + failedRetryCount + quotaExceededCount,
    deadLetterCount,
    failedRetryCount,
    quotaExceededCount,
    upcomingExpirations,
  };
}

/**
 * 4. Provision a Guided Pilot tenant with structured `organization_entitlements`
 * (zero hardcoded plan names).
 */
export function validateGuidedPilotProvisioning(params: {
  readonly actor: SuperadminAccessInput;
  readonly input: GuidedPilotProvisioningInput;
  readonly existingTenants: readonly PlatformTenantRecord[];
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): GuidedPilotProvisioningResult {
  const { actor, input, existingTenants } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  const cleanedName = input.orgName.trim();
  if (cleanedName.length < 2 || cleanedName.length > 100) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_ORG_NAME",
      message: "Enter an organization legal name between 2 and 100 characters.",
    };
  }

  const normalizedSlug = input.orgSlug.trim().toLowerCase();
  if (!ORG_SLUG_PATTERN.test(normalizedSlug)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_ORG_SLUG",
      message:
        "Organization slug must be 3–48 lowercase letters, digits, or internal hyphens (e.g., visayas-bpo).",
    };
  }

  const duplicateSlug = existingTenants.some(
    (tenant) => tenant.org_slug.toLowerCase() === normalizedSlug
  );
  if (duplicateSlug) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_DUPLICATE_ORG_SLUG",
      message: `409 Conflict (409_DUPLICATE_ORG_SLUG): Organization slug "${normalizedSlug}" is already registered.`,
    };
  }

  if (!VALID_TIMEZONE_SET.has(input.defaultTimezone)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_TIMEZONE",
      message: `Unsupported IANA timezone "${input.defaultTimezone}".`,
    };
  }

  const normalizedFounderEmail = input.founderEmail.trim().toLowerCase();
  if (!isValidEmailSyntax(normalizedFounderEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_FOUNDER_EMAIL",
      message: "Enter a valid individual founder email address.",
    };
  }

  if (isSharedMailboxEmail(normalizedFounderEmail)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SHARED_MAILBOX_BLOCKED",
      message: `Shared role inbox "${normalizedFounderEmail}" is blocked (ISO 27001 A.5.16). Assign a named individual founder account.`,
    };
  }

  const rawDpoEmail = input.dpoContactEmail?.trim().toLowerCase();
  const resolvedDpoEmail =
    rawDpoEmail &&
    isValidEmailSyntax(rawDpoEmail) &&
    !isSharedMailboxEmail(rawDpoEmail)
      ? rawDpoEmail
      : normalizedFounderEmail;

  const trimmedDomain = input.corporateDomain?.trim() ?? "";
  let verifiedHostname: string | null = null;
  if (trimmedDomain.length > 0) {
    const domainCheck = validateCorporateDomain(trimmedDomain);
    if (!domainCheck.valid) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_INVALID_CORPORATE_DOMAIN",
        message: domainCheck.message,
      };
    }
    verifiedHostname = domainCheck.normalizedHostname;
  }

  const maxOutboundEmails = input.maxOutboundEmails ?? 5000;
  if (
    !Number.isFinite(input.maxActiveEmployees) ||
    input.maxActiveEmployees <= 0 ||
    !Number.isInteger(input.maxActiveEmployees) ||
    !Number.isFinite(input.maxStorageBytes) ||
    input.maxStorageBytes <= 0 ||
    !Number.isFinite(input.maxFileBytes) ||
    input.maxFileBytes <= 0 ||
    !Number.isFinite(maxOutboundEmails) ||
    maxOutboundEmails <= 0
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_ENTITLEMENT_CAPS",
      message:
        "All numeric organization_entitlements caps (seats, storage bytes, file bytes, outbound emails) must be positive numbers.",
    };
  }

  const durationDays = input.durationDays ?? DEFAULT_GUIDED_PILOT_DAYS;
  if (
    !Number.isInteger(durationDays) ||
    durationDays < MIN_GUIDED_PILOT_DAYS ||
    durationDays > MAX_GUIDED_PILOT_DAYS
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_PILOT_DURATION",
      message: `Guided pilot duration must be an integer between ${MIN_GUIDED_PILOT_DAYS} and ${MAX_GUIDED_PILOT_DAYS} days.`,
    };
  }

  const expiresAtUtc = addDaysUtc(referenceNowIsoUtc, durationDays);
  const orgId = `org-${normalizedSlug}`;

  const tenant: PlatformTenantRecord = {
    org_id: orgId,
    org_slug: normalizedSlug,
    org_name: cleanedName,
    org_jurisdiction: input.jurisdiction,
    org_default_timezone: input.defaultTimezone,
    org_is_sandbox: false,
    org_email_policy_mode: verifiedHostname
      ? "CORPORATE_DOMAIN_ONLY"
      : "PERSONAL_EMAIL_MFA_REQUIRED",
    org_active_employee_count: 1,
    org_storage_used_bytes: 0,
    org_primary_owner_email: normalizedFounderEmail,
    org_dpo_contact_email: resolvedDpoEmail,
    org_active_owner_count: 1,
    org_owner_direct_report_count: 0,
    org_owner_session_revocation_count: 0,
    org_created_at_utc: referenceNowIsoUtc,
    org_suspended_reason: null,
    domain: {
      dmn_id: `dmn-${normalizedSlug}`,
      dmn_org_id: orgId,
      dmn_hostname: verifiedHostname,
      dmn_status: verifiedHostname ? "PENDING_VERIFICATION" : "UNCONFIGURED",
      dmn_verified_at_utc: null,
      dmn_recovery_txt_host: verifiedHostname
        ? `_recovery.${verifiedHostname}`
        : null,
      dmn_recovery_token: null,
      dmn_recovery_issued_at_utc: null,
      dmn_recovery_expires_at: null,
      dmn_recovery_dns_verified_at_utc: null,
      dmn_recovery_sequence: 0,
    },
    entitlements: {
      ent_id: `ent-${normalizedSlug}`,
      ent_org_id: orgId,
      ent_status: "GUIDED_PILOT",
      ent_previous_status: null,
      ent_max_active_employees: input.maxActiveEmployees,
      ent_max_storage_bytes: input.maxStorageBytes,
      ent_max_file_bytes: input.maxFileBytes,
      ent_max_outbound_emails: maxOutboundEmails,
      ent_can_use_webhooks: true,
      ent_can_use_custom_groups: true,
      ent_can_use_corporate_domain_lock: Boolean(verifiedHostname),
      ent_can_use_bulk_csv: true,
      ent_trial_extended: false,
      ent_expires_at_utc: expiresAtUtc,
      ent_archive_purge_at_utc: null,
      ent_overrides_json: null,
    },
    subscription: {
      sub_id: `sub-${normalizedSlug}`,
      sub_org_id: orgId,
      sub_provider: "OFFLINE_INVOICE",
      sub_status: "PILOT",
      sub_billing_interval: "MONTHLY",
      sub_currency: input.jurisdiction === "PH" ? "PHP" : "USD",
      sub_seat_quantity: input.maxActiveEmployees,
      sub_invoice_ref: `PILOT-${normalizedSlug.toUpperCase()}`,
      sub_last_provider_event_id: `evt-pilot-${normalizedSlug}`,
      sub_current_period_end_utc: expiresAtUtc,
      sub_updated_at_utc: referenceNowIsoUtc,
    },
  };

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId,
    orgName: cleanedName,
    actorEmail: actor.actorEmail,
    action: "TENANT_GUIDED_PILOT_PROVISIONED",
    httpStatus: 200,
    summary: `Provisioned ${durationDays}-day GUIDED_PILOT (${input.maxActiveEmployees} seats, ${formatPlatformStorageBytes(input.maxStorageBytes)} storage, ${formatBytesReadable(input.maxFileBytes)} max file) for ${normalizedFounderEmail}.`,
    reason: `Guided pilot provisioning (${durationDays}d) initiated by Platform Superadmin.`,
    referenceNowIsoUtc,
  });

  return {
    ok: true,
    httpStatus: 200,
    code: "200_GUIDED_PILOT_PROVISIONED",
    tenant,
    auditRecord,
    message: `Provisioned ${cleanedName} (${normalizedSlug}) with a ${durationDays}-day GUIDED_PILOT expiring ${expiresAtUtc.slice(0, 10)}.`,
  };
}

/**
 * 5. Activate Offline Bank-Transfer Invoice (`OFFLINE_INVOICE`) and optional
 * contract-level `ent_overrides_json` grandfathering (zero hardcoded plan names).
 */
export function validateOfflineInvoiceActivation(params: {
  readonly actor: SuperadminAccessInput;
  readonly tenant: PlatformTenantRecord;
  readonly input: OfflineInvoiceActivationInput;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): OfflineInvoiceActivationResult {
  const { actor, tenant, input } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  if (tenant.org_is_sandbox) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SANDBOX_PROTECTED",
      message:
        "409 Conflict (409_SANDBOX_PROTECTED): Ephemeral interactive sandbox cannot be converted to a paid offline invoice subscription.",
    };
  }

  const cleanedInvoiceRef = input.invoiceRef.trim();
  if (cleanedInvoiceRef.length < 4 || cleanedInvoiceRef.length > 64) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_INVOICE_REF",
      message: "Enter a valid bank-transfer invoice reference (4–64 characters).",
    };
  }

  if (!Number.isInteger(input.seatQuantity) || input.seatQuantity <= 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_SEAT_QUANTITY",
      message: "Billed seat quantity must be a positive integer.",
    };
  }

  if (
    !Number.isInteger(input.maxActiveEmployees) ||
    input.maxActiveEmployees <= 0 ||
    !Number.isFinite(input.maxStorageBytes) ||
    input.maxStorageBytes <= 0 ||
    !Number.isFinite(input.maxFileBytes) ||
    input.maxFileBytes <= 0 ||
    !Number.isInteger(input.maxOutboundEmails) ||
    input.maxOutboundEmails <= 0
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_ENTITLEMENT_CAPS",
      message:
        "Numeric entitlement limits (employees, storage bytes, file bytes, outbound emails) must all be positive.",
    };
  }

  let normalizedOverrides: EntitlementOverridesJson | null = null;
  if (input.overrides !== null) {
    const ov = input.overrides;
    if (
      ov.grandfathered_unit_rate !== undefined &&
      (!Number.isFinite(ov.grandfathered_unit_rate) ||
        ov.grandfathered_unit_rate <= 0)
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_INVALID_OVERRIDES_JSON",
        message:
          "ent_overrides_json.grandfathered_unit_rate must be a positive number.",
      };
    }

    if (
      ov.locked_months !== undefined &&
      (!Number.isInteger(ov.locked_months) ||
        ov.locked_months < 1 ||
        ov.locked_months > 60)
    ) {
      return {
        ok: false,
        httpStatus: 422,
        code: "422_INVALID_OVERRIDES_JSON",
        message:
          "ent_overrides_json.locked_months must be an integer between 1 and 60.",
      };
    }

    normalizedOverrides = {
      ...(ov.grandfathered_unit_rate !== undefined
        ? { grandfathered_unit_rate: ov.grandfathered_unit_rate }
        : {}),
      ...(ov.currency ? { currency: ov.currency } : {}),
      ...(ov.locked_months !== undefined
        ? { locked_months: ov.locked_months }
        : {}),
      ...(ov.contract_ref?.trim()
        ? { contract_ref: ov.contract_ref.trim() }
        : {}),
      ...(ov.notes?.trim() ? { notes: ov.notes.trim() } : {}),
    };

    if (Object.keys(normalizedOverrides).length === 0) {
      normalizedOverrides = null;
    }
  }

  const periodDays = input.billingInterval === "ANNUAL" ? 365 : 30;
  const nextPeriodEndUtc = addDaysUtc(referenceNowIsoUtc, periodDays);

  const updatedTenant: PlatformTenantRecord = {
    ...tenant,
    org_suspended_reason: null,
    entitlements: {
      ...tenant.entitlements,
      ent_status: "SUBSCRIBED_ACTIVE",
      ent_previous_status: null,
      ent_max_active_employees: input.maxActiveEmployees,
      ent_max_storage_bytes: input.maxStorageBytes,
      ent_max_file_bytes: input.maxFileBytes,
      ent_max_outbound_emails: input.maxOutboundEmails,
      ent_expires_at_utc: nextPeriodEndUtc,
      ent_archive_purge_at_utc: null,
      ent_overrides_json: normalizedOverrides,
    },
    subscription: {
      ...tenant.subscription,
      sub_provider: "OFFLINE_INVOICE",
      sub_status: "ACTIVE",
      sub_billing_interval: input.billingInterval,
      sub_currency: input.currency,
      sub_seat_quantity: input.seatQuantity,
      sub_invoice_ref: cleanedInvoiceRef,
      sub_last_provider_event_id: `evt-offline-${cleanedInvoiceRef.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}`,
      sub_current_period_end_utc: nextPeriodEndUtc,
      sub_updated_at_utc: referenceNowIsoUtc,
    },
  };

  const overrideNote = normalizedOverrides?.grandfathered_unit_rate
    ? ` with grandfathered rate ${normalizedOverrides.currency ?? input.currency} ${normalizedOverrides.grandfathered_unit_rate}/seat`
    : "";

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: tenant.org_id,
    orgName: tenant.org_name,
    actorEmail: actor.actorEmail,
    action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
    httpStatus: 200,
    summary: `Activated SUBSCRIBED_ACTIVE via OFFLINE_INVOICE ${cleanedInvoiceRef} (${input.seatQuantity} billed seats, ${input.maxActiveEmployees} max seats, ${formatPlatformStorageBytes(input.maxStorageBytes)} storage, ${formatBytesReadable(input.maxFileBytes)} max file)${overrideNote}.`,
    reason: `Offline bank-transfer invoice ${cleanedInvoiceRef} verified.`,
    referenceNowIsoUtc,
  });

  return {
    ok: true,
    httpStatus: 200,
    code: "200_OFFLINE_INVOICE_ACTIVATED",
    updatedTenant,
    auditRecord,
    message: `Activated ${tenant.org_name} on SUBSCRIBED_ACTIVE (OFFLINE_INVOICE ${cleanedInvoiceRef})${overrideNote}.`,
  };
}

/**
 * 6. Tenant Suspension / Reactivation Kill Switch.
 */
export function validateTenantSuspensionToggle(params: {
  readonly actor: SuperadminAccessInput;
  readonly tenant: PlatformTenantRecord;
  readonly nextAction: "SUSPEND" | "REACTIVATE";
  readonly reason: string;
  readonly confirmationChecked: boolean;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): TenantSuspensionToggleResult {
  const { actor, tenant, nextAction, reason, confirmationChecked } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  if (tenant.org_is_sandbox) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SANDBOX_PROTECTED",
      message:
        "409 Conflict (409_SANDBOX_PROTECTED): The ephemeral interactive sandbox organization is protected and cannot be suspended.",
    };
  }

  const cleanedReason = reason.trim();
  if (cleanedReason.length < 10) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_REASON_REQUIRED",
      message:
        "Provide an operational justification of at least 10 characters for the immutable control-plane audit log.",
    };
  }

  if (!confirmationChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_CONFIRMATION_REQUIRED",
      message:
        "422 Unprocessable Entity (422_CONFIRMATION_REQUIRED): Explicitly check the operator confirmation checkbox before changing tenant availability.",
    };
  }

  if (nextAction === "SUSPEND") {
    if (tenant.entitlements.ent_status === "SUSPENDED") {
      return {
        ok: false,
        httpStatus: 409,
        code: "409_ALREADY_SUSPENDED",
        message: `${tenant.org_name} is already SUSPENDED.`,
      };
    }

    const updatedTenant: PlatformTenantRecord = {
      ...tenant,
      org_suspended_reason: cleanedReason,
      entitlements: {
        ...tenant.entitlements,
        ent_previous_status: tenant.entitlements.ent_status,
        ent_status: "SUSPENDED",
      },
      subscription: {
        ...tenant.subscription,
        sub_status: "SUSPENDED",
        sub_updated_at_utc: referenceNowIsoUtc,
      },
    };

    const auditRecord = buildSuperadminAuditEntry({
      nextAudSeq: params.nextAudSeq,
      orgId: tenant.org_id,
      orgName: tenant.org_name,
      actorEmail: actor.actorEmail,
      action: "TENANT_SUSPENDED",
      httpStatus: 200,
      summary: `Suspended ${tenant.org_name} (previous ent_status: ${tenant.entitlements.ent_status}).`,
      reason: cleanedReason,
      referenceNowIsoUtc,
    });

    return {
      ok: true,
      httpStatus: 200,
      code: "200_TENANT_SUSPENDED",
      updatedTenant,
      auditRecord,
      message: `Suspended ${tenant.org_name}. Prior lifecycle state (${tenant.entitlements.ent_status}) preserved for clean reactivation.`,
    };
  }

  if (tenant.entitlements.ent_status !== "SUSPENDED") {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_TENANT_NOT_SUSPENDED",
      message: `${tenant.org_name} is not currently SUSPENDED.`,
    };
  }

  const restoredStatus: PlatformEntitlementStatus =
    tenant.entitlements.ent_previous_status ?? "SUBSCRIBED_ACTIVE";

  const restoredSubStatus =
    restoredStatus === "GUIDED_PILOT"
      ? "PILOT"
      : restoredStatus === "TRIAL_ACTIVE"
        ? "TRIAL"
        : restoredStatus === "READ_ONLY_ARCHIVE"
          ? "ARCHIVED"
          : restoredStatus === "PAST_DUE_GRACE"
            ? "PAST_DUE"
            : "ACTIVE";

  const updatedTenant: PlatformTenantRecord = {
    ...tenant,
    org_suspended_reason: null,
    entitlements: {
      ...tenant.entitlements,
      ent_status: restoredStatus,
      ent_previous_status: null,
    },
    subscription: {
      ...tenant.subscription,
      sub_status: restoredSubStatus,
      sub_updated_at_utc: referenceNowIsoUtc,
    },
  };

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: tenant.org_id,
    orgName: tenant.org_name,
    actorEmail: actor.actorEmail,
    action: "TENANT_REACTIVATED",
    httpStatus: 200,
    summary: `Reactivated ${tenant.org_name} and restored ent_status to ${restoredStatus}.`,
    reason: cleanedReason,
    referenceNowIsoUtc,
  });

  return {
    ok: true,
    httpStatus: 200,
    code: "200_TENANT_REACTIVATED",
    updatedTenant,
    auditRecord,
    message: `Reactivated ${tenant.org_name} — restored ent_status to ${restoredStatus}.`,
  };
}

/**
 * 7. Issue a single-use, low-entropy Gitleaks-safe 15-minute recovery DNS TXT token
 * bound to `_recovery.<dmn_hostname>`.
 */
export function issueRecoveryDnsToken(params: {
  readonly actor: SuperadminAccessInput;
  readonly tenant: PlatformTenantRecord;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): RecoveryDnsTokenIssuanceResult {
  const { actor, tenant } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  if (tenant.org_is_sandbox) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SANDBOX_PROTECTED",
      message:
        "409 Conflict (409_SANDBOX_PROTECTED): Dual-Proof Hostile Recovery is disabled for the ephemeral sandbox organization.",
    };
  }

  if (
    tenant.domain.dmn_status !== "VERIFIED" ||
    !tenant.domain.dmn_hostname ||
    !validateCorporateDomain(tenant.domain.dmn_hostname).valid
  ) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_VERIFIED_DOMAIN_REQUIRED",
      message: `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): ${tenant.org_name} has no DNS-verified corporate domain required for _recovery TXT technical proof.`,
    };
  }

  const nextSeq = tenant.domain.dmn_recovery_sequence + 1;
  const normalizedDomain = tenant.domain.dmn_hostname.toLowerCase();
  const txtHost = `_recovery.${normalizedDomain}`;
  const token = `loombrace-recovery-demo-${tenant.org_slug}-${String(nextSeq).padStart(2, "0")}`;
  const expiresAtUtc = addMinutesUtc(
    referenceNowIsoUtc,
    RECOVERY_TOKEN_TTL_MINUTES
  );

  const updatedTenant: PlatformTenantRecord = {
    ...tenant,
    domain: {
      ...tenant.domain,
      dmn_recovery_txt_host: txtHost,
      dmn_recovery_token: token,
      dmn_recovery_issued_at_utc: referenceNowIsoUtc,
      dmn_recovery_expires_at: expiresAtUtc,
      dmn_recovery_dns_verified_at_utc: null,
      dmn_recovery_sequence: nextSeq,
    },
  };

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: tenant.org_id,
    orgName: tenant.org_name,
    actorEmail: actor.actorEmail,
    action: "RECOVERY_DNS_TOKEN_ISSUED",
    httpStatus: 200,
    summary: `Issued single-use 15m recovery DNS TXT token on ${txtHost} (expires ${expiresAtUtc}).`,
    reason: "Dual-Proof Hostile Sole-Owner Recovery technical challenge issued.",
    referenceNowIsoUtc,
  });

  return {
    ok: true,
    httpStatus: 200,
    code: "200_RECOVERY_DNS_TOKEN_ISSUED",
    updatedTenant,
    txtHost,
    token,
    expiresAtUtc,
    auditRecord,
    message: `Issued single-use 15-minute recovery token for ${txtHost} (valid until ${expiresAtUtc}).`,
  };
}

/**
 * Verifies observed `_recovery.<dmn_hostname>` DNS TXT record within the 15-minute TTL window.
 */
export function verifyRecoveryDnsTxt(params: {
  readonly actor: SuperadminAccessInput;
  readonly tenant: PlatformTenantRecord;
  readonly observedTxtValue: string;
  readonly referenceNowIsoUtc?: string;
}): RecoveryDnsVerificationResult {
  const { actor, tenant, observedTxtValue } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  if (tenant.org_is_sandbox) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SANDBOX_PROTECTED",
      message:
        "409 Conflict (409_SANDBOX_PROTECTED): Ephemeral sandbox does not support recovery DNS verification.",
    };
  }

  if (tenant.domain.dmn_status !== "VERIFIED" || !tenant.domain.dmn_hostname) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_VERIFIED_DOMAIN_REQUIRED",
      message:
        "412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): Tenant requires a verified corporate domain before recovery DNS lookup.",
    };
  }

  const activeToken = tenant.domain.dmn_recovery_token;
  const expiresAt = tenant.domain.dmn_recovery_expires_at;
  if (!activeToken || !expiresAt) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_DNS_RECOVERY_PROOF_REQUIRED",
      message:
        "412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): No active single-use recovery DNS token exists. Issue a fresh 15-minute token first.",
    };
  }

  if (Date.parse(referenceNowIsoUtc) > Date.parse(expiresAt)) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_RECOVERY_TOKEN_EXPIRED",
      message: `412 Precondition Failed (412_RECOVERY_TOKEN_EXPIRED): Recovery DNS token expired at ${expiresAt}. Issue a fresh 15-minute token.`,
    };
  }

  if (observedTxtValue.trim() !== activeToken) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_DNS_RECOVERY_PROOF_REQUIRED",
      message: `412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): Live TXT lookup at _recovery.${tenant.domain.dmn_hostname} did not match the issued single-use token.`,
    };
  }

  const updatedTenant: PlatformTenantRecord = {
    ...tenant,
    domain: {
      ...tenant.domain,
      dmn_recovery_dns_verified_at_utc: referenceNowIsoUtc,
    },
  };

  return {
    ok: true,
    httpStatus: 200,
    code: "200_RECOVERY_DNS_VERIFIED",
    updatedTenant,
    verifiedAtUtc: referenceNowIsoUtc,
    message: `Verified live DNS TXT match at _recovery.${tenant.domain.dmn_hostname} at ${referenceNowIsoUtc}.`,
  };
}

/**
 * 8. Dual-Proof Hostile Sole-Owner Recovery (`E-03` / `SEC-06`).
 *
 * Complete 4-step atomic sequence:
 * 1. Grant Board successor active `ORG_OWNER` first (`forceFreshAal2: true`).
 * 2. Strip ousted owner (`mem_status = 'TERMINATED'`), revoke 100% sessions,
 *    record direct-report re-parenting (or clean 0-report no-op), and enqueue
 *    a non-PII `outbox_jobs` notification for successor + company/DPO contact.
 * 3. Null out single-use `dmn_recovery_token` so replay immediately fails `412`.
 * 4. Write `aud_is_superadmin = true` audit log with `aud_legal_proof_sha256`,
 *    `aud_dns_verified_at_utc`, and `aud_r2_binary_accessed: false`.
 */
export function validateDualProofHostileRecovery(params: {
  readonly actor: SuperadminAccessInput;
  readonly tenant: PlatformTenantRecord;
  readonly legalProof: HostileRecoveryLegalProofInput;
  readonly dnsProof: HostileRecoveryDnsProofInput;
  readonly successor: HostileRecoverySuccessorInput;
  readonly reason: string;
  readonly confirmationChecked: boolean;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
  readonly nextOutboxSeq?: number;
}): DualProofHostileRecoveryResult {
  const {
    actor,
    tenant,
    legalProof,
    dnsProof,
    successor,
    reason,
    confirmationChecked,
  } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  if (tenant.org_is_sandbox) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SANDBOX_PROTECTED",
      message:
        "409 Conflict (409_SANDBOX_PROTECTED): Ephemeral sandbox cannot undergo hostile ownership recovery.",
    };
  }

  if (
    tenant.domain.dmn_status !== "VERIFIED" ||
    !tenant.domain.dmn_hostname ||
    !validateCorporateDomain(tenant.domain.dmn_hostname).valid
  ) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_VERIFIED_DOMAIN_REQUIRED",
      message: `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): ${tenant.org_name} lacks a verified corporate domain and cannot complete DNS-based Dual-Proof Hostile Recovery.`,
    };
  }

  const cleanedReason = reason.trim();
  if (cleanedReason.length < 10) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_REASON_REQUIRED",
      message:
        "Provide a recovery case justification of at least 10 characters.",
    };
  }

  if (!confirmationChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_CONFIRMATION_REQUIRED",
      message:
        "422 Unprocessable Entity (422_CONFIRMATION_REQUIRED): Explicitly check the legal attestation confirmation before executing EMERGENCY_OWNERSHIP_TRANSFER.",
    };
  }

  // Proof 1: Legal Proof (Notarized Secretary's Certificate / Board Resolution)
  const boardRef = legalProof.boardResolutionRef.trim();
  const proofHash = legalProof.legalProofSha256.trim();
  const notaryNo = legalProof.notaryCommissionNo.trim();
  const edstRef = legalProof.edstReference.trim();
  const validSha256 =
    SHA256_PREVIEW_PATTERN.test(proofHash) ||
    SHA256_FULL_PATTERN.test(proofHash);

  if (
    boardRef.length < 4 ||
    notaryNo.length < 4 ||
    edstRef.length < 4 ||
    !validSha256
  ) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_LEGAL_PROOF_REQUIRED",
      message:
        "412 Precondition Failed (412_LEGAL_PROOF_REQUIRED): Complete notarized Secretary's Certificate / Board Resolution reference, valid legal_proof_sha256 digest, Notary Commission No., and eDST reference are mandatory.",
    };
  }

  // Proof 2: Technical Proof (_recovery.<dmn_hostname> DNS TXT within 15m TTL)
  const activeToken = tenant.domain.dmn_recovery_token;
  const expiresAt = tenant.domain.dmn_recovery_expires_at;
  if (!activeToken || !expiresAt) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_DNS_RECOVERY_PROOF_REQUIRED",
      message:
        "412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): No active single-use _recovery DNS TXT token exists (already consumed or not yet issued). Issue and verify a fresh 15-minute token.",
    };
  }

  if (Date.parse(referenceNowIsoUtc) > Date.parse(expiresAt)) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_RECOVERY_TOKEN_EXPIRED",
      message: `412 Precondition Failed (412_RECOVERY_TOKEN_EXPIRED): Single-use _recovery DNS token expired at ${expiresAt} (exceeded 15-minute TTL). Issue a new token before retrying.`,
    };
  }

  if (
    !dnsProof.dnsTxtVerified ||
    dnsProof.observedTxtValue.trim() !== activeToken
  ) {
    return {
      ok: false,
      httpStatus: 412,
      code: "412_DNS_RECOVERY_PROOF_REQUIRED",
      message: `412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): Live _recovery.${tenant.domain.dmn_hostname} DNS TXT match is not verified against the active single-use token.`,
    };
  }

  // Validate Board successor account
  const successorEmail = successor.email.trim().toLowerCase();
  const oustedOwnerEmail = tenant.org_primary_owner_email.trim().toLowerCase();
  const verifiedDomain = tenant.domain.dmn_hostname.toLowerCase();

  if (
    !isValidEmailSyntax(successorEmail) ||
    isSharedMailboxEmail(successorEmail) ||
    successorEmail === oustedOwnerEmail ||
    extractEmailDomain(successorEmail) !== verifiedDomain
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_SUCCESSOR",
      message: `422 Unprocessable Entity (422_INVALID_SUCCESSOR): Board successor must be a distinct named individual mailbox on @${verifiedDomain} (shared role inboxes and ousted owner email are rejected).`,
    };
  }

  const dnsVerifiedAtUtc =
    dnsProof.dnsVerifiedAtUtc ??
    tenant.domain.dmn_recovery_dns_verified_at_utc ??
    referenceNowIsoUtc;

  const nextRevocationCount = tenant.org_owner_session_revocation_count + 1;
  const reparentedCount = tenant.org_owner_direct_report_count;
  const reparentingSummary =
    reparentedCount > 0
      ? `Re-parented ${reparentedCount} direct ${reparentedCount === 1 ? "report" : "reports"} from ${oustedOwnerEmail} to ${successorEmail} (emp_reports_to_emp_id continuity preserved).`
      : "Clean 0-report no-op (ousted owner held zero active direct reports).";

  const outboxSeq =
    typeof params.nextOutboxSeq === "number" && params.nextOutboxSeq > 0
      ? params.nextOutboxSeq
      : 101;
  const outboxJobId = `obx-${String(outboxSeq).padStart(3, "0")}`;

  const notifiedContacts = Array.from(
    new Set([successorEmail, tenant.org_dpo_contact_email.toLowerCase()])
  );

  // Non-PII outbox notification for Board successor & registered company/DPO contact
  const outboxJob: PlatformOutboxJob = {
    obx_id: outboxJobId,
    obx_org_id: tenant.org_id,
    obx_org_name: tenant.org_name,
    obx_job_type: "EMERGENCY_OWNERSHIP_TRANSFER_NOTICE",
    obx_provider: tenant.subscription.sub_provider,
    obx_status: "PENDING",
    obx_attempt_count: 0,
    obx_max_attempts: 5,
    obx_idempotency_key: `recovery-${tenant.org_slug}-${tenant.domain.dmn_recovery_sequence}`,
    obx_last_error_code: null,
    obx_last_error_summary: null,
    obx_payload_summary_json: JSON.stringify(
      {
        org_id: tenant.org_id,
        action: "EMERGENCY_OWNERSHIP_TRANSFER",
        notified_contacts: notifiedContacts,
        force_fresh_aal2: true,
        reparented_direct_reports_count: reparentedCount,
        legal_proof_sha256: proofHash,
        dns_verified_at_utc: dnsVerifiedAtUtc,
        pii_redacted: true,
      },
      null,
      2
    ),
    obx_next_retry_at_utc: referenceNowIsoUtc,
    obx_updated_at_utc: referenceNowIsoUtc,
  };

  // Atomic tenant update: Step 1 (successor ORG_OWNER) + Step 2 (strip ousted + revoke sessions) + Step 3 (null single-use token)
  const updatedTenant: PlatformTenantRecord = {
    ...tenant,
    org_primary_owner_email: successorEmail,
    org_active_owner_count: Math.max(1, tenant.org_active_owner_count),
    org_owner_session_revocation_count: nextRevocationCount,
    domain: {
      ...tenant.domain,
      dmn_recovery_token: null,
      dmn_recovery_issued_at_utc: null,
      dmn_recovery_expires_at: null,
      dmn_recovery_dns_verified_at_utc: null,
    },
  };

  // Step 4: Immutable Superadmin audit entry with legal_proof_sha256, DNS timestamp & zero R2 binary access
  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: tenant.org_id,
    orgName: tenant.org_name,
    actorEmail: actor.actorEmail,
    action: "EMERGENCY_OWNERSHIP_TRANSFER",
    httpStatus: 200,
    summary: `Executed Dual-Proof EMERGENCY_OWNERSHIP_TRANSFER for ${tenant.org_name}: granted ${successorEmail} ORG_OWNER (forceFreshAal2 = true), terminated ${oustedOwnerEmail} (100% sessions revoked), ${reparentedCount} direct reports handled, queued ${outboxJobId}, cleared single-use DNS token.`,
    reason: `${cleanedReason} [Board Ref: ${boardRef} · Notary: ${notaryNo} · eDST: ${edstRef}]`,
    legalProofSha256: proofHash,
    dnsVerifiedAtUtc,
    referenceNowIsoUtc,
  });

  const receipt: HostileRecoveryAtomicReceipt = {
    step1GrantSuccessor: {
      successorEmail,
      grantedGroupCode: "ORG_OWNER",
      membershipStatus: "ACTIVE",
      forceFreshAal2: true,
    },
    step2StripOustedAndReparent: {
      oustedOwnerEmail,
      membershipStatus: "TERMINATED",
      revokedSessionsPercent: 100,
      totalRevokedSessions: nextRevocationCount,
      reparentedDirectReportsCount: reparentedCount,
      reparentingSummary,
      outboxJobId,
      notifiedContacts,
    },
    step3ClearSingleUseToken: {
      dmn_recovery_token: null,
      dmn_recovery_expires_at: null,
      dmn_recovery_dns_verified_at_utc: null,
      replayBlocked: true,
    },
    step4ImmutableAudit: {
      aud_id: auditRecord.aud_id,
      aud_is_superadmin: true,
      aud_action: "EMERGENCY_OWNERSHIP_TRANSFER",
      aud_legal_proof_sha256: proofHash,
      aud_dns_verified_at_utc: dnsVerifiedAtUtc,
      aud_r2_binary_accessed: false,
    },
  };

  return {
    ok: true,
    httpStatus: 200,
    code: "200_EMERGENCY_OWNERSHIP_TRANSFER_COMPLETED",
    updatedTenant,
    outboxJob,
    auditRecord,
    receipt,
    message: `Dual-Proof EMERGENCY_OWNERSHIP_TRANSFER completed for ${tenant.org_name}. ${successorEmail} is now active ORG_OWNER (fresh AAL2 required); ${oustedOwnerEmail} terminated with 100% session revocation; single-use DNS token cleared.`,
  };
}

/**
 * 9. Requeue a `DEAD_LETTER`, `FAILED_RETRY`, or `QUOTA_EXCEEDED` platform
 * billing or delivery outbox job cleanly without exposing tenant employee SPI.
 */
export function validateOutboxDeadLetterRetry(params: {
  readonly actor: SuperadminAccessInput;
  readonly job: PlatformOutboxJob;
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): OutboxRetryValidationResult {
  const { actor, job } = params;
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const access = evaluateSuperadminAccess(actor);
  if (!access.allowed) {
    return {
      ok: false,
      httpStatus: 403,
      code: access.code,
      message: access.message,
    };
  }

  const retryableStatuses: readonly OutboxJobStatus[] = [
    "DEAD_LETTER",
    "FAILED_RETRY",
    "QUOTA_EXCEEDED",
  ];
  if (!retryableStatuses.includes(job.obx_status)) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_JOB_NOT_RETRYABLE",
      message: `409 Conflict (409_JOB_NOT_RETRYABLE): Outbox job ${job.obx_id} is currently ${job.obx_status} and does not require manual requeue.`,
    };
  }

  const nextAttempt = job.obx_attempt_count + 1;
  const updatedJob: PlatformOutboxJob = {
    ...job,
    obx_status: "PENDING",
    obx_attempt_count: nextAttempt,
    obx_max_attempts: Math.max(job.obx_max_attempts, nextAttempt + 1),
    obx_last_error_code: null,
    obx_last_error_summary: null,
    obx_next_retry_at_utc: addMinutesUtc(referenceNowIsoUtc, 1),
    obx_updated_at_utc: referenceNowIsoUtc,
  };

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: job.obx_org_id,
    orgName: job.obx_org_name,
    actorEmail: actor.actorEmail,
    action: "OUTBOX_DEAD_LETTER_REQUEUED",
    httpStatus: 200,
    summary: `Requeued ${job.obx_id} (${job.obx_job_type}) from ${job.obx_status} -> PENDING (attempt ${nextAttempt}, idempotency key ${job.obx_idempotency_key}).`,
    reason: `Manual Platform Superadmin dead-letter requeue for ${job.obx_id}.`,
    referenceNowIsoUtc,
  });

  return {
    ok: true,
    httpStatus: 200,
    code: "200_OUTBOX_JOB_REQUEUED",
    updatedJob,
    auditRecord,
    message: `Requeued ${job.obx_id} (${job.obx_org_name}) to PENDING (attempt #${nextAttempt}).`,
  };
}

/**
 * 10. Append-only audit immutability tamper probe (`405_AUDIT_LOG_IMMUTABLE`).
 */
export function attemptSuperadminAuditTamper(params: {
  readonly actor: SuperadminAccessInput;
  readonly audId: string;
  readonly operation: "UPDATE" | "DELETE";
  readonly referenceNowIsoUtc?: string;
  readonly nextAudSeq?: number;
}): SuperadminAuditTamperResult {
  const referenceNowIsoUtc =
    params.referenceNowIsoUtc ?? SUPERADMIN_REFERENCE_NOW_ISO_UTC;
  const guard = attemptAuditLogTamper({
    operation: params.operation,
    audId: params.audId,
  });

  const auditRecord = buildSuperadminAuditEntry({
    nextAudSeq: params.nextAudSeq,
    orgId: null,
    orgName: "Platform Control Plane",
    actorEmail: params.actor.actorEmail,
    action: "AUDIT_TAMPER_BLOCKED",
    httpStatus: 405,
    summary: `Blocked ${params.operation} tamper probe against ${params.audId} via ${guard.triggerRef} (405_AUDIT_LOG_IMMUTABLE).`,
    reason: `Immutable control-plane audit guard triggered (${params.operation}).`,
    referenceNowIsoUtc,
  });

  return {
    guard,
    auditRecord,
  };
}
