import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { resolveTxt } from "node:dns/promises";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { LoombraceTx } from "@/db";
import { sessions, users } from "@/db/schema/01-auth";
import {
  organizationDomains,
  organizationEntitlements,
  organizations,
  subscriptions,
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
import {
  auditLogs,
  outboxJobs,
  probationTemplates,
} from "@/db/schema/06-probation-compliance";
import { withSuperadminContext } from "@/db/tenant-context";
import {
  isSharedMailboxEmail,
  isValidEmailSyntax,
} from "@/lib/auth/password-policy";
import {
  requirePlatformSuperadminAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  SETUP_TIMEZONE_OPTIONS,
  type SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  DEFAULT_GUIDED_PILOT_DAYS,
  MAX_GUIDED_PILOT_DAYS,
  MB_BYTES,
  MIN_GUIDED_PILOT_DAYS,
  RECOVERY_TOKEN_TTL_MINUTES,
  type EntitlementOverridesJson,
  type PlatformEntitlementStatus,
  type PlatformOutboxJob,
  type PlatformOutboxJobType,
  type PlatformTenantRecord,
  type SubscriptionCurrency,
  type SubscriptionProvider,
  type SuperadminAuditAction,
  type SuperadminAuditLogEntry,
  type TenantPiiResourceType,
} from "@/lib/fixtures/superadmin";
import { validateCorporateDomain } from "@/lib/org-setup/org-unit-tree";
import {
  resolveEmailProviderKind,
  type EmailProviderKind,
} from "@/lib/providers/email";
import {
  computePlatformTelemetry,
  type HostileRecoveryAtomicReceipt,
  type PlatformTelemetrySummary,
} from "@/lib/superadmin/control-plane";
import {
  runExpiredTrialArchivePurge,
  type ExpiredTrialArchivePurgeResult,
} from "@/modules/billing/entitlements";
import {
  dispatchPendingOutboxJobs,
  enqueueOutboxJob,
  processOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import {
  DEFAULT_PROBATION_TEMPLATES,
  DEFAULT_SYSTEM_GROUPS,
} from "@/modules/identity/service";
import {
  extractPgErrorInfo,
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import type {
  auditTamperProbeSchema,
  guidedPilotProvisionSchema,
  offlineInvoiceActivationSchema,
  outboxRetrySchema,
  recoveryTransferSchema,
  recoveryVerifyDnsSchema,
  tenantSuspensionSchema,
  zeroPiiProbeSchema,
} from "@/modules/superadmin/schemas";

const VALID_TIMEZONE_SET = new Set<string>(
  SETUP_TIMEZONE_OPTIONS.map((opt) => opt.iana)
);
const ORG_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])?$/;
const SHA256_PREVIEW_PATTERN = /^sha256:[0-9a-f]{8}(?:…|\.{1,3})[0-9a-f]{4}$/i;
const SHA256_FULL_PATTERN = /^(?:sha256:)?[0-9a-f]{64}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SuperadminLiveStateDto {
  readonly ok: true;
  readonly serverNowIsoUtc: string;
  readonly emailProviderMode: EmailProviderKind;
  readonly operatorEmail: string;
  readonly tenants: readonly PlatformTenantRecord[];
  readonly outboxJobs: readonly PlatformOutboxJob[];
  readonly auditLogs: readonly SuperadminAuditLogEntry[];
  readonly telemetry: PlatformTelemetrySummary;
}

async function queryDbNowUtc(tx: LoombraceTx): Promise<Date> {
  const result = await tx.execute(sql`SELECT now() AS server_now`);
  const raw = (result as unknown as Array<{ server_now?: unknown }>)[0]
    ?.server_now;
  if (raw instanceof Date) return raw;
  if (typeof raw === "string") {
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date();
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function extractEmailDomain(email: string): string {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.lastIndexOf("@");
  return atIndex > 0 ? normalized.slice(atIndex + 1) : "";
}

function deriveNameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? "owner";
  const parts = local
    .replace(/[^a-zA-Z0-9._-]+/g, " ")
    .split(/[._\-\s]+/)
    .filter(Boolean);
  if (parts.length === 0) return "Organization Owner";
  return parts
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(" ");
}

function asTimezoneId(raw: string): SetupTimezoneId {
  return VALID_TIMEZONE_SET.has(raw) ? (raw as SetupTimezoneId) : "Asia/Manila";
}

function asSuperadminAuditAction(raw: string): SuperadminAuditAction {
  const allowed: readonly SuperadminAuditAction[] = [
    "TENANT_GUIDED_PILOT_PROVISIONED",
    "TENANT_OFFLINE_INVOICE_ACTIVATED",
    "TENANT_SUSPENDED",
    "TENANT_REACTIVATED",
    "RECOVERY_DNS_TOKEN_ISSUED",
    "RECOVERY_DNS_VERIFIED",
    "EMERGENCY_OWNERSHIP_TRANSFER",
    "OUTBOX_DEAD_LETTER_REQUEUED",
    "EXPIRED_TRIAL_ARCHIVE_PURGED",
    "SUPERADMIN_PII_SNOOPING_BLOCKED",
    "AUDIT_TAMPER_BLOCKED",
  ];
  return (allowed as readonly string[]).includes(raw)
    ? (raw as SuperadminAuditAction)
    : "AUDIT_TAMPER_BLOCKED";
}

function asPlatformOutboxJobType(raw: string): PlatformOutboxJobType {
  const allowed: readonly PlatformOutboxJobType[] = [
    "BILLING_WEBHOOK_RECONCILE",
    "PILOT_EXPIRY_REMINDER_EMAIL",
    "GUIDED_PILOT_INVITE_EMAIL",
    "OUTBOUND_EMAIL_DISPATCH",
    "EMERGENCY_OWNERSHIP_TRANSFER_NOTICE",
  ];
  return (allowed as readonly string[]).includes(raw)
    ? (raw as PlatformOutboxJobType)
    : "OUTBOUND_EMAIL_DISPATCH";
}

function sanitizeOutboxSummaryJson(
  jobType: string,
  payload: Record<string, unknown> | null | undefined
): string {
  const safe: Record<string, unknown> = {
    job_type: jobType,
  };
  if (payload && typeof payload === "object") {
    const allowedKeys = [
      "event",
      "topic",
      "provider",
      "orgSlug",
      "org_slug",
      "orgName",
      "org_name",
      "invoiceRef",
      "boardResolutionRef",
      "reparentedDirectReportsCount",
      "expiresAtUtc",
      "summary",
    ];
    for (const key of allowedKeys) {
      const val = payload[key];
      if (
        typeof val === "string" ||
        typeof val === "number" ||
        typeof val === "boolean"
      ) {
        safe[key] = val;
      }
    }
  }
  return JSON.stringify(safe);
}

function normalizeOverridesJson(
  raw: Record<string, unknown> | null | undefined
): EntitlementOverridesJson | null {
  if (!raw || typeof raw !== "object") return null;
  const result: {
    grandfathered_unit_rate?: number;
    currency?: SubscriptionCurrency;
    locked_months?: number;
    contract_ref?: string;
    notes?: string;
  } = {};
  if (
    typeof raw.grandfathered_unit_rate === "number" &&
    Number.isFinite(raw.grandfathered_unit_rate)
  ) {
    result.grandfathered_unit_rate = raw.grandfathered_unit_rate;
  }
  if (raw.currency === "PHP" || raw.currency === "USD") {
    result.currency = raw.currency;
  }
  if (
    typeof raw.locked_months === "number" &&
    Number.isFinite(raw.locked_months)
  ) {
    result.locked_months = raw.locked_months;
  }
  if (typeof raw.contract_ref === "string" && raw.contract_ref.trim()) {
    result.contract_ref = raw.contract_ref.trim();
  }
  if (typeof raw.notes === "string" && raw.notes.trim()) {
    result.notes = raw.notes.trim();
  }
  return Object.keys(result).length > 0 ? result : null;
}

// =============================================================================
// 1. Live Superadmin Control Plane State (`GET /api/superadmin/state`)
// =============================================================================
export async function loadSuperadminControlPlaneState(
  ctx: VerifiedSessionContext
): Promise<SuperadminLiveStateDto> {
  requirePlatformSuperadminAal2(ctx);

  return withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const serverNowIsoUtc = serverNow.toISOString();

    const [
      orgRows,
      entRows,
      domainRows,
      subRows,
      ownerMemberRows,
      activeEmpAggRows,
      storageAggRows,
      outboxRows,
      auditRows,
    ] = await Promise.all([
      tx
        .select()
        .from(organizations)
        .orderBy(desc(organizations.orgCreatedAt)),
      tx.select().from(organizationEntitlements),
      tx
        .select()
        .from(organizationDomains)
        .orderBy(desc(organizationDomains.dmnIsVerified), desc(organizationDomains.dmnUpdatedAt)),
      tx
        .select()
        .from(subscriptions)
        .orderBy(desc(subscriptions.subUpdatedAt)),
      // Strictly organizational owner metadata (zero employee PII)
      tx
        .select({
          memId: organizationMemberships.memId,
          memOrgId: organizationMemberships.memOrgId,
          memUsrId: organizationMemberships.memUsrId,
          memStatus: organizationMemberships.memStatus,
          memIsDpo: organizationMemberships.memIsDpo,
          usrEmail: users.email,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.memUsrId))
        .where(
          and(
            eq(organizationMemberships.memBaseAccessLevel, "ORG_OWNER"),
            eq(organizationMemberships.memStatus, "ACTIVE")
          )
        ),
      // Strictly aggregate headcount per tenant (zero employee PII columns)
      tx
        .select({
          empOrgId: employees.empOrgId,
          activeCount: sql<number>`count(*)::int`,
        })
        .from(employees)
        .where(eq(employees.empLifecycleStatus, "ACTIVE"))
        .groupBy(employees.empOrgId),
      // Strictly aggregate non-disposed storage bytes per tenant (zero filenames/PEME/keys)
      tx
        .select({
          docOrgId: employeeDocuments.docOrgId,
          totalBytes: sql<number>`coalesce(sum(${employeeDocuments.docFileBytes}), 0)::bigint`,
        })
        .from(employeeDocuments)
        .where(ne(employeeDocuments.docStatus, "DISPOSED"))
        .groupBy(employeeDocuments.docOrgId),
      tx
        .select()
        .from(outboxJobs)
        .orderBy(desc(outboxJobs.obxUpdatedAt))
        .limit(100),
      tx
        .select({
          audId: auditLogs.audId,
          audOrgId: auditLogs.audOrgId,
          audActorUsrId: auditLogs.audActorUsrId,
          audAction: auditLogs.audAction,
          audOutcome: auditLogs.audOutcome,
          audAfterJson: auditLogs.audAfterJson,
          audPayloadSha256: auditLogs.audPayloadSha256,
          audCreatedAt: auditLogs.audCreatedAt,
          actorEmail: users.email,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.audActorUsrId))
        .where(eq(auditLogs.audIsSuperadmin, true))
        .orderBy(desc(auditLogs.audCreatedAt))
        .limit(100),
    ]);

    // Count direct reports of active owners (aggregate count only, zero PII)
    const ownerMemIds = ownerMemberRows.map((m) => m.memId);
    const ownerDirectReportsByOrg = new Map<string, number>();
    if (ownerMemIds.length > 0) {
      const ownerEmpRows = await tx
        .select({
          empId: employees.empId,
          empOrgId: employees.empOrgId,
          empMemId: employees.empMemId,
        })
        .from(employees)
        .where(inArray(employees.empMemId, ownerMemIds));

      const ownerEmpIds = ownerEmpRows.map((e) => e.empId);
      if (ownerEmpIds.length > 0) {
        const directReportAgg = await tx
          .select({
            empOrgId: employees.empOrgId,
            reportCount: sql<number>`count(*)::int`,
          })
          .from(employees)
          .where(
            and(
              inArray(employees.empReportsToEmpId, ownerEmpIds),
              ne(employees.empLifecycleStatus, "TERMINATED")
            )
          )
          .groupBy(employees.empOrgId);

        for (const row of directReportAgg) {
          ownerDirectReportsByOrg.set(row.empOrgId, Number(row.reportCount ?? 0));
        }
      }
    }

    const entByOrg = new Map(entRows.map((e) => [e.entOrgId, e]));
    const domainByOrg = new Map<string, (typeof domainRows)[number]>();
    for (const d of domainRows) {
      if (!domainByOrg.has(d.dmnOrgId)) {
        domainByOrg.set(d.dmnOrgId, d);
      }
    }
    const subByOrg = new Map<string, (typeof subRows)[number]>();
    for (const s of subRows) {
      if (!subByOrg.has(s.subOrgId)) {
        subByOrg.set(s.subOrgId, s);
      }
    }
    const ownersByOrg = new Map<string, typeof ownerMemberRows>();
    for (const o of ownerMemberRows) {
      const list = ownersByOrg.get(o.memOrgId) ?? [];
      list.push(o);
      ownersByOrg.set(o.memOrgId, list);
    }
    const headcountByOrg = new Map(
      activeEmpAggRows.map((r) => [r.empOrgId, Number(r.activeCount ?? 0)])
    );
    const storageByOrg = new Map(
      storageAggRows.map((r) => [r.docOrgId, Number(r.totalBytes ?? 0)])
    );
    const orgNameById = new Map(orgRows.map((o) => [o.orgId, o.orgName]));

    const tenants: PlatformTenantRecord[] = orgRows.map((org) => {
      const ent = entByOrg.get(org.orgId);
      const dmn = domainByOrg.get(org.orgId);
      const sub = subByOrg.get(org.orgId);
      const owners = ownersByOrg.get(org.orgId) ?? [];
      const primaryOwnerEmail =
        owners[0]?.usrEmail ?? org.orgDpoContactEmail ?? `owner@${org.orgSlug}.example`;
      const entStatus: PlatformEntitlementStatus =
        ent?.entStatus ?? (org.orgIsSandbox ? "SANDBOX" : "TRIAL_ACTIVE");

      const subStatusRaw = (sub?.subStatus ?? "").toUpperCase();
      const subStatus: PlatformTenantRecord["subscription"]["sub_status"] =
        subStatusRaw === "ACTIVE" ||
        subStatusRaw === "PILOT" ||
        subStatusRaw === "TRIAL" ||
        subStatusRaw === "PAST_DUE" ||
        subStatusRaw === "ARCHIVED" ||
        subStatusRaw === "SUSPENDED" ||
        subStatusRaw === "SANDBOX"
          ? subStatusRaw
          : entStatus === "SUBSCRIBED_ACTIVE"
            ? "ACTIVE"
            : entStatus === "GUIDED_PILOT"
              ? "PILOT"
              : entStatus === "SUSPENDED"
                ? "SUSPENDED"
                : entStatus === "READ_ONLY_ARCHIVE"
                  ? "ARCHIVED"
                  : entStatus === "SANDBOX"
                    ? "SANDBOX"
                    : "TRIAL";

      return {
        org_id: org.orgId,
        org_slug: org.orgSlug,
        org_name: org.orgName,
        org_jurisdiction: org.orgJurisdiction,
        org_default_timezone: asTimezoneId(org.orgDefaultTimezone),
        org_is_sandbox: org.orgIsSandbox,
        org_email_policy_mode: org.orgEmailPolicy,
        org_active_employee_count: headcountByOrg.get(org.orgId) ?? 0,
        org_storage_used_bytes: storageByOrg.get(org.orgId) ?? 0,
        org_primary_owner_email: primaryOwnerEmail,
        org_dpo_contact_email: org.orgDpoContactEmail ?? primaryOwnerEmail,
        org_active_owner_count: owners.length,
        org_owner_direct_report_count:
          ownerDirectReportsByOrg.get(org.orgId) ?? 0,
        org_owner_session_revocation_count: 0,
        org_created_at_utc: org.orgCreatedAt.toISOString(),
        org_suspended_reason: org.orgSuspendedReason ?? null,
        domain: {
          dmn_id: dmn?.dmnId ?? `dmn-none-${org.orgId.slice(0, 8)}`,
          dmn_org_id: org.orgId,
          dmn_hostname: dmn?.dmnHostname ?? null,
          dmn_status: dmn
            ? dmn.dmnIsVerified
              ? "VERIFIED"
              : "PENDING_VERIFICATION"
            : "UNCONFIGURED",
          dmn_verified_at_utc: dmn?.dmnVerifiedAt
            ? dmn.dmnVerifiedAt.toISOString()
            : null,
          dmn_recovery_txt_host: dmn?.dmnHostname
            ? `_recovery.${dmn.dmnHostname}`
            : null,
          dmn_recovery_token: dmn?.dmnRecoveryToken ?? null,
          dmn_recovery_issued_at_utc: dmn?.dmnRecoveryExpiresAt
            ? new Date(
                dmn.dmnRecoveryExpiresAt.getTime() -
                  RECOVERY_TOKEN_TTL_MINUTES * 60 * 1000
              ).toISOString()
            : null,
          dmn_recovery_expires_at: dmn?.dmnRecoveryExpiresAt
            ? dmn.dmnRecoveryExpiresAt.toISOString()
            : null,
          dmn_recovery_dns_verified_at_utc: dmn?.dmnRecoveryVerifiedAt
            ? dmn.dmnRecoveryVerifiedAt.toISOString()
            : null,
          dmn_recovery_sequence: dmn?.dmnRecoveryToken ? 1 : 0,
        },
        entitlements: {
          ent_id: ent?.entId ?? `ent-missing-${org.orgId.slice(0, 8)}`,
          ent_org_id: org.orgId,
          ent_status: entStatus,
          ent_previous_status: ent?.entPreviousStatus ?? null,
          ent_max_active_employees: ent?.entMaxActiveEmployees ?? 15,
          ent_max_storage_bytes: ent?.entMaxStorageBytes ?? 5_368_709_120,
          ent_max_file_bytes: ent?.entMaxFileBytes ?? 5_242_880,
          ent_max_outbound_emails: ent?.entMaxOutboundEmails ?? 500,
          ent_can_use_webhooks: ent?.entCanUseWebhooks ?? false,
          ent_can_use_custom_groups: ent?.entCanUseCustomGroups ?? false,
          ent_can_use_corporate_domain_lock:
            ent?.entCanUseCorporateDomainLock ?? false,
          ent_can_use_bulk_csv: ent?.entCanUseBulkCsv ?? true,
          ent_trial_extended: ent?.entTrialExtended ?? false,
          ent_expires_at_utc: ent?.entExpiresAt
            ? ent.entExpiresAt.toISOString()
            : null,
          ent_archive_purge_at_utc: ent?.entArchivePurgeAt
            ? ent.entArchivePurgeAt.toISOString()
            : null,
          ent_overrides_json: normalizeOverridesJson(ent?.entOverridesJson),
        },
        subscription: {
          sub_id: sub?.subId ?? `sub-none-${org.orgId.slice(0, 8)}`,
          sub_org_id: org.orgId,
          sub_provider: sub?.subProvider ?? "OFFLINE_INVOICE",
          sub_status: subStatus,
          sub_billing_interval:
            sub?.subBillingInterval === "ANNUAL" ? "ANNUAL" : "MONTHLY",
          sub_currency: sub?.subCurrency === "USD" ? "USD" : "PHP",
          sub_seat_quantity:
            sub?.subSeatQuantity ?? ent?.entMaxActiveEmployees ?? 15,
          sub_invoice_ref: sub?.subInvoiceRef ?? null,
          sub_last_provider_event_id: sub?.subLastProviderEventId ?? null,
          sub_current_period_end_utc: sub?.subCurrentPeriodEnd
            ? sub.subCurrentPeriodEnd.toISOString()
            : ent?.entExpiresAt
              ? ent.entExpiresAt.toISOString()
              : null,
          sub_updated_at_utc: (
            sub?.subUpdatedAt ?? org.orgUpdatedAt
          ).toISOString(),
        },
      };
    });

    const mappedOutboxJobs: PlatformOutboxJob[] = outboxRows.map((job) => {
      const payload = (job.obxPayloadJson ?? {}) as Record<string, unknown>;
      const rawProvider = payload.provider;
      const provider: SubscriptionProvider =
        rawProvider === "HITPAY" ||
        rawProvider === "PADDLE" ||
        rawProvider === "OFFLINE_INVOICE"
          ? rawProvider
          : "OFFLINE_INVOICE";
      return {
        obx_id: job.obxId,
        obx_org_id: job.obxOrgId ?? "platform",
        obx_org_name: job.obxOrgId
          ? (orgNameById.get(job.obxOrgId) ?? "Unknown Organization")
          : "Platform Control Plane",
        obx_job_type: asPlatformOutboxJobType(job.obxJobType),
        obx_provider: provider,
        obx_status: job.obxStatus,
        obx_attempt_count: job.obxAttemptCount,
        obx_max_attempts: job.obxMaxAttempts,
        obx_idempotency_key: job.obxIdempotencyKey,
        obx_last_error_code: job.obxLastErrorCode ?? null,
        obx_last_error_summary: job.obxLastErrorSummary ?? null,
        obx_payload_summary_json: sanitizeOutboxSummaryJson(
          job.obxJobType,
          payload
        ),
        obx_next_retry_at_utc: job.obxNextRetryAt
          ? job.obxNextRetryAt.toISOString()
          : null,
        obx_updated_at_utc: job.obxUpdatedAt.toISOString(),
      };
    });

    const mappedAuditLogs: SuperadminAuditLogEntry[] = auditRows.map((row) => {
      const after = (row.audAfterJson ?? {}) as Record<string, unknown>;
      const httpStatus =
        typeof after.http_status === "number"
          ? after.http_status
          : row.audOutcome === "BLOCKED" || row.audOutcome === "DENIED"
            ? row.audAction === "AUDIT_TAMPER_BLOCKED"
              ? 405
              : 403
            : 200;
      const summary =
        typeof after.summary === "string" && after.summary.trim()
          ? after.summary
          : `${row.audAction} (${row.audOutcome})`;
      const reason =
        typeof after.reason === "string" && after.reason.trim()
          ? after.reason
          : summary;

      return {
        aud_id: row.audId,
        aud_org_id: row.audOrgId,
        aud_org_name: row.audOrgId
          ? (orgNameById.get(row.audOrgId) ?? "Organization")
          : "Platform Control Plane",
        aud_actor_email: row.actorEmail ?? ctx.user.email,
        aud_actor_role: "PLATFORM_SUPERADMIN",
        aud_is_superadmin: true,
        aud_action: asSuperadminAuditAction(row.audAction),
        aud_http_status: httpStatus,
        aud_summary: summary,
        aud_reason: reason,
        aud_legal_proof_sha256:
          typeof after.legal_proof_sha256 === "string"
            ? after.legal_proof_sha256
            : null,
        aud_dns_verified_at_utc:
          typeof after.dns_verified_at_utc === "string"
            ? after.dns_verified_at_utc
            : null,
        aud_r2_binary_accessed: false,
        aud_payload_sha256: row.audPayloadSha256 ?? "sha256:recorded",
        aud_created_at_utc: row.audCreatedAt.toISOString(),
      };
    });

    const telemetry = computePlatformTelemetry(
      tenants,
      mappedOutboxJobs,
      serverNowIsoUtc
    );

    return {
      ok: true as const,
      serverNowIsoUtc,
      emailProviderMode: resolveEmailProviderKind(),
      operatorEmail: ctx.user.email,
      tenants,
      outboxJobs: mappedOutboxJobs,
      auditLogs: mappedAuditLogs,
      telemetry,
    };
  });
}

// =============================================================================
// 2. Provision 30-Day Guided Pilot Tenant (`POST /api/superadmin/guided-pilots`)
// =============================================================================
export async function provisionGuidedPilotTenant(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof guidedPilotProvisionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_GUIDED_PILOT_PROVISIONED";
  readonly orgId: string;
  readonly orgSlug: string;
  readonly orgName: string;
  readonly expiresAtUtc: string;
  readonly outboxJobId: string | null;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  const cleanedName = input.orgName.trim();
  const normalizedSlug = input.orgSlug.trim().toLowerCase();
  if (!ORG_SLUG_PATTERN.test(normalizedSlug)) {
    throw new ModuleError(
      422,
      "422_INVALID_ORG_SLUG",
      "Organization slug must be 3–48 lowercase letters, digits, or hyphens."
    );
  }
  if (!VALID_TIMEZONE_SET.has(input.defaultTimezone)) {
    throw new ModuleError(
      422,
      "422_INVALID_TIMEZONE",
      `Unsupported IANA timezone "${input.defaultTimezone}".`
    );
  }

  const normalizedFounderEmail = input.founderEmail.trim().toLowerCase();
  if (!isValidEmailSyntax(normalizedFounderEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_FOUNDER_EMAIL",
      "Enter a valid individual founder email address."
    );
  }
  if (isSharedMailboxEmail(normalizedFounderEmail)) {
    throw new ModuleError(
      422,
      "422_SHARED_MAILBOX_BLOCKED",
      `422 Blocked (ISO 27001 A.5.16): Shared or generic role inbox "${normalizedFounderEmail}" cannot be assigned as an accountable ORG_OWNER.`
    );
  }

  const dpoEmail = input.dpoContactEmail?.trim().toLowerCase() || normalizedFounderEmail;
  if (!isValidEmailSyntax(dpoEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_FOUNDER_EMAIL",
      "Enter a valid DPO contact email address."
    );
  }

  let normalizedDomain: string | null = null;
  if (input.corporateDomain && input.corporateDomain.trim().length > 0) {
    const domainCheck = validateCorporateDomain(input.corporateDomain);
    if (!domainCheck.valid) {
      throw new ModuleError(
        422,
        "422_INVALID_CORPORATE_DOMAIN",
        domainCheck.message
      );
    }
    normalizedDomain = domainCheck.normalizedHostname;
  }

  const durationDays = input.durationDays ?? DEFAULT_GUIDED_PILOT_DAYS;
  if (
    durationDays < MIN_GUIDED_PILOT_DAYS ||
    durationDays > MAX_GUIDED_PILOT_DAYS
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_PILOT_DURATION",
      `Guided pilot duration must be between ${MIN_GUIDED_PILOT_DAYS} and ${MAX_GUIDED_PILOT_DAYS} days.`
    );
  }

  if (
    input.maxActiveEmployees < 1 ||
    input.maxStorageBytes < 100 * MB_BYTES ||
    input.maxFileBytes < 1 * MB_BYTES ||
    input.maxFileBytes > input.maxStorageBytes
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_ENTITLEMENT_CAPS",
      "Provide valid positive numeric limits for seats, storage bytes, and max file bytes."
    );
  }

  const maxOutboundEmails = input.maxOutboundEmails ?? 2000;

  const provisioned = await withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const expiresAt = new Date(serverNow.getTime() + durationDays * DAY_MS);

    const [dupOrg] = await tx
      .select({ orgId: organizations.orgId })
      .from(organizations)
      .where(eq(organizations.orgSlug, normalizedSlug))
      .limit(1);

    if (dupOrg) {
      throw new ModuleError(
        409,
        "409_DUPLICATE_ORG_SLUG",
        `409 Conflict (409_DUPLICATE_ORG_SLUG): Organization slug "${normalizedSlug}" is already registered.`
      );
    }

    if (normalizedDomain) {
      const [dupDomain] = await tx
        .select({ dmnId: organizationDomains.dmnId })
        .from(organizationDomains)
        .where(eq(organizationDomains.dmnHostname, normalizedDomain))
        .limit(1);

      if (dupDomain) {
        throw new ModuleError(
          409,
          "409_DUPLICATE_DOMAIN",
          `409 Conflict: Domain "${normalizedDomain}" is already registered to another organization.`
        );
      }
    }

    const [createdOrg] = await tx
      .insert(organizations)
      .values({
        orgSlug: normalizedSlug,
        orgName: cleanedName,
        orgJurisdiction: input.jurisdiction,
        orgDefaultTimezone: input.defaultTimezone,
        orgEmailPolicy: "PERSONAL_EMAIL_MFA_REQUIRED",
        orgIsSandbox: false,
        orgAiFeaturesEnabled: false,
        orgSetupCompletedAt: serverNow,
        orgDpoContactEmail: dpoEmail,
      })
      .returning();

    const maxOrgUnits = Math.max(
      10,
      Math.min(50, Math.ceil(input.maxActiveEmployees / 5))
    );

    await tx.insert(organizationEntitlements).values({
      entOrgId: createdOrg.orgId,
      entStatus: "GUIDED_PILOT",
      entMaxActiveEmployees: input.maxActiveEmployees,
      entMaxOrgUnits: maxOrgUnits,
      entMaxStorageBytes: input.maxStorageBytes,
      entMaxFileBytes: input.maxFileBytes,
      entMaxOutboundEmails: maxOutboundEmails,
      entCanUseWebhooks: true,
      entCanUseCustomGroups: true,
      entCanUseCorporateDomainLock: true,
      entCanUseBulkCsv: true,
      entTrialExtended: false,
      entExpiresAt: expiresAt,
      entArchivePurgeAt: null,
      entOverridesJson: {
        notes: `${durationDays}-day Guided Pilot provisioned via Superadmin Control Plane.`,
      },
    });

    await tx.insert(subscriptions).values({
      subOrgId: createdOrg.orgId,
      subProvider: "OFFLINE_INVOICE",
      subStatus: "PILOT",
      subBillingInterval: "MONTHLY",
      subCurrency: input.jurisdiction === "PH" ? "PHP" : "USD",
      subSeatQuantity: input.maxActiveEmployees,
      subCurrentPeriodStart: serverNow,
      subCurrentPeriodEnd: expiresAt,
    });

    const [rootOu] = await tx
      .insert(orgUnits)
      .values({
        ouOrgId: createdOrg.orgId,
        ouParentOuId: null,
        ouName: "Headquarters",
        ouSlug: "hq",
        ouMaterializedPath: "/hq/",
        ouDepth: 0,
        ouIsRoot: true,
        ouDefaultTimezone: input.defaultTimezone,
      })
      .returning();

    const insertedGroups = await tx
      .insert(permissionGroups)
      .values(
        DEFAULT_SYSTEM_GROUPS.map((g) => ({
          grpOrgId: createdOrg.orgId,
          grpCode: g.code,
          grpName: g.name,
          grpDescription: g.description,
          grpPrivilegeRank: g.rank,
          grpIsSystem: true,
          grpCapabilitiesJson: [...g.capabilities],
        }))
      )
      .returning();

    const ownerGroup = insertedGroups.find((g) => g.grpCode === "ORG_OWNER")!;

    await tx.insert(shiftPolicies).values({
      polOrgId: createdOrg.orgId,
      polName: "Day Operations Shift (09:00–18:00)",
      polIsDefault: true,
      polIanaTimezone: input.defaultTimezone,
      polPromptMode: "GUIDED",
      polMealMinMins: 60,
      polMealMaxOffsetMins: 300,
      polShortBreakMins: 15,
      polShortBreakCount: 2,
    });

    await tx.insert(probationTemplates).values(
      DEFAULT_PROBATION_TEMPLATES.map((tpl) => ({
        prbOrgId: createdOrg.orgId,
        prbCode: tpl.prbCode,
        prbName: tpl.prbName,
        prbJurisdiction: tpl.prbJurisdiction,
        prbMaxDurationDays: tpl.prbMaxDurationDays,
        prbIsSystem: true,
        prbDescription: tpl.prbDescription,
        prbMilestonesJson: [...tpl.prbMilestonesJson],
        prbRubricCriteriaJson: [...tpl.prbRubricCriteriaJson],
      }))
    );

    const [existingFounder] = await tx
      .select()
      .from(users)
      .where(eq(users.email, normalizedFounderEmail))
      .limit(1);

    const founderUsrId = existingFounder?.id ?? randomUUID();
    const founderName =
      existingFounder?.name ?? deriveNameFromEmail(normalizedFounderEmail);

    if (!existingFounder) {
      await tx.insert(users).values({
        id: founderUsrId,
        name: founderName,
        email: normalizedFounderEmail,
        emailVerified: true,
        twoFactorEnabled: false,
        usrIsPlatformSuperadmin: false,
      });
    }

    const [founderMem] = await tx
      .insert(organizationMemberships)
      .values({
        memOrgId: createdOrg.orgId,
        memUsrId: founderUsrId,
        memBaseAccessLevel: "ORG_OWNER",
        memPrimaryGrpId: ownerGroup.grpId,
        memIsDpo: true,
        memStatus: "ACTIVE",
        memIdleTimeoutMins: 30,
      })
      .returning();

    await tx.insert(membershipGroupScopes).values({
      mgsOrgId: createdOrg.orgId,
      mgsMemId: founderMem.memId,
      mgsGrpId: ownerGroup.grpId,
      mgsScopeType: "ALL",
      mgsOuId: null,
      mgsIncludeChildren: true,
      mgsGrantedByMemId: founderMem.memId,
    });

    await tx.insert(employees).values({
      empOrgId: createdOrg.orgId,
      empMemId: founderMem.memId,
      empOuId: rootOu.ouId,
      empCode: "EMP-001",
      empLegalFullName: founderName,
      empJobTitle: "Organization Owner",
      empWorkEmail: normalizedFounderEmail,
      empJurisdiction: input.jurisdiction,
      empWorkTimezone: input.defaultTimezone,
      empEmploymentType: "REGULAR",
      empLifecycleStatus: "ACTIVE",
      empIsAttendanceTracked: false,
      empActualStartDate: serverNow.toISOString().slice(0, 10),
    });

    if (normalizedDomain) {
      await tx.insert(organizationDomains).values({
        dmnOrgId: createdOrg.orgId,
        dmnHostname: normalizedDomain,
        dmnIsVerified: false,
        dmnVerificationToken: `loombrace-verify-${randomBytes(16).toString("hex")}`,
        dmnVerificationExpiresAt: new Date(serverNow.getTime() + 72 * 3_600_000),
      });
    }

    const enqueued = await enqueueOutboxJob(tx, {
      orgId: createdOrg.orgId,
      jobType: "GUIDED_PILOT_INVITE_EMAIL",
      idempotencyKey: `guided-pilot-invite:${createdOrg.orgId}:${normalizedFounderEmail}`,
      payloadJson: {
        to: normalizedFounderEmail,
        subject: `Your ${durationDays}-day Loombrace Guided Pilot for ${cleanedName} is ready`,
        text: `Welcome to Loombrace. Organization "${cleanedName}" (${normalizedSlug}) has been provisioned with ${input.maxActiveEmployees} seats through ${expiresAt.toISOString().slice(0, 10)}. Sign in and enroll AAL2 MFA to begin.`,
        orgSlug: normalizedSlug,
        orgName: cleanedName,
        provider: "OFFLINE_INVOICE",
        expiresAtUtc: expiresAt.toISOString(),
        summary: `Dispatched Guided Pilot onboarding invitation for ${cleanedName}.`,
      },
    });

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: createdOrg.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "TENANT_GUIDED_PILOT_PROVISIONED",
      entityTable: "organizations",
      entityId: createdOrg.orgId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        http_status: 200,
        org_slug: normalizedSlug,
        ent_status: "GUIDED_PILOT",
        ent_max_active_employees: input.maxActiveEmployees,
        ent_max_storage_bytes: input.maxStorageBytes,
        ent_max_file_bytes: input.maxFileBytes,
        ent_max_outbound_emails: maxOutboundEmails,
        ent_expires_at_utc: expiresAt.toISOString(),
        aud_r2_binary_accessed: false,
        reason: `${durationDays}-day Guided Pilot provisioned via Superadmin Control Plane.`,
        summary: `Provisioned ${durationDays}-day Guided Pilot for "${cleanedName}" (${normalizedSlug}, ${input.maxActiveEmployees} seats).`,
      },
    });

    return {
      orgId: createdOrg.orgId,
      orgSlug: normalizedSlug,
      orgName: cleanedName,
      expiresAtUtc: expiresAt.toISOString(),
      outboxJobId: enqueued.obxId,
      auditId,
    };
  });

  if (provisioned.outboxJobId) {
    await dispatchPendingOutboxJobs(provisioned.orgId, {
      jobIds: [provisioned.outboxJobId],
    });
  }

  return {
    ok: true as const,
    httpStatus: 200 as const,
    code: "200_GUIDED_PILOT_PROVISIONED" as const,
    orgId: provisioned.orgId,
    orgSlug: provisioned.orgSlug,
    orgName: provisioned.orgName,
    expiresAtUtc: provisioned.expiresAtUtc,
    outboxJobId: provisioned.outboxJobId,
    auditId: provisioned.auditId,
    message: `Provisioned ${durationDays}-day Guided Pilot for "${provisioned.orgName}" (${provisioned.orgSlug}) expiring ${provisioned.expiresAtUtc.slice(0, 10)}.`,
  };
}

// =============================================================================
// 3. Offline Invoice Activation (`POST /api/superadmin/offline-invoices`)
// =============================================================================
export async function activateOfflineInvoiceForTenant(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof offlineInvoiceActivationSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_OFFLINE_INVOICE_ACTIVATED";
  readonly orgId: string;
  readonly subId: string;
  readonly providerEventId: string;
  readonly idempotentReplay: boolean;
  readonly auditId: string | null;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  const cleanedInvoiceRef = input.invoiceRef.trim();
  if (cleanedInvoiceRef.length < 3) {
    throw new ModuleError(
      422,
      "422_INVALID_INVOICE_REF",
      "Provide a valid offline invoice / wire transfer reference (at least 3 characters)."
    );
  }
  if (input.maxActiveEmployees < input.seatQuantity) {
    throw new ModuleError(
      422,
      "422_INVALID_ENTITLEMENT_CAPS",
      "ent_max_active_employees must be greater than or equal to billed seatQuantity."
    );
  }
  if (
    input.maxStorageBytes < 100 * MB_BYTES ||
    input.maxFileBytes < 1 * MB_BYTES ||
    input.maxFileBytes > input.maxStorageBytes
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_ENTITLEMENT_CAPS",
      "Provide valid positive storage and per-file byte limits."
    );
  }

  const providerEventId =
    input.providerEventId?.trim() ||
    `offline:${cleanedInvoiceRef.toLowerCase()}`;

  return withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const periodDays = input.billingInterval === "ANNUAL" ? 365 : 30;
    const periodEnd = new Date(serverNow.getTime() + periodDays * DAY_MS);

    const [[org], [ent], [existingEventSub], [existingOrgSub]] =
      await Promise.all([
        tx
          .select()
          .from(organizations)
          .where(eq(organizations.orgId, input.orgId))
          .limit(1),
        tx
          .select()
          .from(organizationEntitlements)
          .where(eq(organizationEntitlements.entOrgId, input.orgId))
          .limit(1),
        tx
          .select()
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.subProvider, "OFFLINE_INVOICE"),
              eq(subscriptions.subLastProviderEventId, providerEventId)
            )
          )
          .limit(1),
        tx
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.subOrgId, input.orgId))
          .orderBy(desc(subscriptions.subUpdatedAt))
          .limit(1),
      ]);

    if (!org || !ent) {
      throw new ModuleError(
        404,
        "404_ORG_NOT_FOUND",
        "Target organization or entitlements record could not be found."
      );
    }
    if (org.orgIsSandbox) {
      throw new ModuleError(
        409,
        "409_SANDBOX_PROTECTED",
        "409 Conflict (409_SANDBOX_PROTECTED): The interactive sandbox tenant cannot be mutated by billing activations."
      );
    }

    if (existingEventSub) {
      if (existingEventSub.subOrgId === org.orgId) {
        return {
          ok: true as const,
          httpStatus: 200 as const,
          code: "200_OFFLINE_INVOICE_ACTIVATED" as const,
          orgId: org.orgId,
          subId: existingEventSub.subId,
          providerEventId,
          idempotentReplay: true,
          auditId: null,
          message: `Idempotent replay: offline invoice ${cleanedInvoiceRef} (${providerEventId}) was already applied to "${org.orgName}".`,
        };
      }
      throw new ModuleError(
        409,
        "409_DUPLICATE_INVOICE_EVENT",
        `409 Conflict: Offline invoice event "${providerEventId}" is already linked to another organization.`
      );
    }

    let subId: string;
    if (existingOrgSub) {
      subId = existingOrgSub.subId;
      await tx
        .update(subscriptions)
        .set({
          subProvider: "OFFLINE_INVOICE",
          subStatus: "ACTIVE",
          subBillingInterval: input.billingInterval,
          subCurrency: input.currency,
          subSeatQuantity: input.seatQuantity,
          subInvoiceRef: cleanedInvoiceRef,
          subLastProviderEventId: providerEventId,
          subCurrentPeriodStart: serverNow,
          subCurrentPeriodEnd: periodEnd,
          subUpdatedAt: serverNow,
        })
        .where(eq(subscriptions.subId, existingOrgSub.subId));
    } else {
      const [createdSub] = await tx
        .insert(subscriptions)
        .values({
          subOrgId: org.orgId,
          subProvider: "OFFLINE_INVOICE",
          subStatus: "ACTIVE",
          subBillingInterval: input.billingInterval,
          subCurrency: input.currency,
          subSeatQuantity: input.seatQuantity,
          subInvoiceRef: cleanedInvoiceRef,
          subLastProviderEventId: providerEventId,
          subCurrentPeriodStart: serverNow,
          subCurrentPeriodEnd: periodEnd,
        })
        .returning({ subId: subscriptions.subId });
      subId = createdSub.subId;
    }

    const overridesJson: Record<string, unknown> | null = input.overrides
      ? { ...input.overrides }
      : null;

    await tx
      .update(organizationEntitlements)
      .set({
        entStatus: "SUBSCRIBED_ACTIVE",
        entPreviousStatus: null,
        entMaxActiveEmployees: input.maxActiveEmployees,
        entMaxStorageBytes: input.maxStorageBytes,
        entMaxFileBytes: input.maxFileBytes,
        entMaxOutboundEmails: input.maxOutboundEmails,
        entCanUseWebhooks: true,
        entCanUseCustomGroups: true,
        entCanUseCorporateDomainLock: true,
        entCanUseBulkCsv: true,
        entExpiresAt: null,
        entArchivePurgeAt: null,
        entOverridesJson: overridesJson,
        entUpdatedAt: serverNow,
      })
      .where(eq(organizationEntitlements.entId, ent.entId));

    if (org.orgSuspendedReason) {
      await tx
        .update(organizations)
        .set({ orgSuspendedReason: null, orgUpdatedAt: serverNow })
        .where(eq(organizations.orgId, org.orgId));
    }

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: org.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
      entityTable: "subscriptions",
      entityId: subId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ent_status: ent.entStatus,
        ent_max_active_employees: ent.entMaxActiveEmployees,
      },
      afterJson: {
        http_status: 200,
        sub_provider: "OFFLINE_INVOICE",
        sub_invoice_ref: cleanedInvoiceRef,
        sub_last_provider_event_id: providerEventId,
        sub_seat_quantity: input.seatQuantity,
        ent_status: "SUBSCRIBED_ACTIVE",
        ent_max_active_employees: input.maxActiveEmployees,
        ent_max_storage_bytes: input.maxStorageBytes,
        ent_max_file_bytes: input.maxFileBytes,
        ent_max_outbound_emails: input.maxOutboundEmails,
        ent_overrides_json: overridesJson,
        aud_r2_binary_accessed: false,
        reason: `Offline bank transfer / invoice ${cleanedInvoiceRef} settled.`,
        summary: `Activated OFFLINE_INVOICE ${cleanedInvoiceRef} for "${org.orgName}" (${input.seatQuantity} seats, ${input.currency} ${input.billingInterval}).`,
      },
    });

    return {
      ok: true as const,
      httpStatus: 200 as const,
      code: "200_OFFLINE_INVOICE_ACTIVATED" as const,
      orgId: org.orgId,
      subId,
      providerEventId,
      idempotentReplay: false,
      auditId,
      message: `Activated OFFLINE_INVOICE ${cleanedInvoiceRef} for "${org.orgName}" -> SUBSCRIBED_ACTIVE (${input.maxActiveEmployees} max seats).`,
    };
  });
}

// =============================================================================
// 4. Tenant Suspension / Reactivation Kill Switch
// =============================================================================
export async function toggleTenantSuspensionLive(
  ctx: VerifiedSessionContext,
  orgId: string,
  input: z.infer<typeof tenantSuspensionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_TENANT_SUSPENDED" | "200_TENANT_REACTIVATED";
  readonly orgId: string;
  readonly nextStatus: PlatformEntitlementStatus;
  readonly revokedSessionsCount: number;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  const cleanedReason = input.reason.trim();
  if (cleanedReason.length < 8) {
    throw new ModuleError(
      422,
      "422_REASON_REQUIRED",
      "Provide an explicit audit reason (at least 8 characters) before changing tenant suspension status."
    );
  }
  if (!input.confirmed) {
    throw new ModuleError(
      422,
      "422_CONFIRMATION_REQUIRED",
      "422 Unprocessable Entity (422_CONFIRMATION_REQUIRED): Check the explicit confirmation box before executing this control-plane action."
    );
  }

  return withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);

    const [[org], [ent]] = await Promise.all([
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(organizationEntitlements)
        .where(eq(organizationEntitlements.entOrgId, orgId))
        .limit(1),
    ]);

    if (!org || !ent) {
      throw new ModuleError(
        404,
        "404_ORG_NOT_FOUND",
        "Target organization could not be found."
      );
    }
    if (org.orgIsSandbox) {
      throw new ModuleError(
        409,
        "409_SANDBOX_PROTECTED",
        "409 Conflict (409_SANDBOX_PROTECTED): The interactive sandbox tenant cannot be suspended or modified."
      );
    }

    if (input.action === "SUSPEND") {
      if (ent.entStatus === "SUSPENDED") {
        throw new ModuleError(
          409,
          "409_ALREADY_SUSPENDED",
          `"${org.orgName}" is already SUSPENDED.`
        );
      }

      await tx
        .update(organizationEntitlements)
        .set({
          entPreviousStatus: ent.entStatus,
          entStatus: "SUSPENDED",
          entUpdatedAt: serverNow,
        })
        .where(eq(organizationEntitlements.entId, ent.entId));

      await tx
        .update(organizations)
        .set({
          orgSuspendedReason: cleanedReason,
          orgUpdatedAt: serverNow,
        })
        .where(eq(organizations.orgId, org.orgId));

      // Immediately revoke 100% of active tenant user sessions (excluding platform superadmins)
      const tenantMemberUsers = await tx
        .select({
          usrId: organizationMemberships.memUsrId,
          isSuperadmin: users.usrIsPlatformSuperadmin,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.memUsrId))
        .where(eq(organizationMemberships.memOrgId, org.orgId));

      const nonSuperadminUserIds = Array.from(
        new Set(
          tenantMemberUsers
            .filter((row) => !row.isSuperadmin && row.usrId !== ctx.user.id)
            .map((row) => row.usrId)
        )
      );

      let revokedSessionsCount = 0;
      if (nonSuperadminUserIds.length > 0) {
        const deletedByUser = await tx
          .delete(sessions)
          .where(inArray(sessions.userId, nonSuperadminUserIds))
          .returning({ id: sessions.id });
        revokedSessionsCount += deletedByUser.length;
      }
      const deletedByActiveOrg = await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.sesActiveOrgId, org.orgId),
            ne(sessions.userId, ctx.user.id)
          )
        )
        .returning({ id: sessions.id });
      revokedSessionsCount += deletedByActiveOrg.length;

      const { audId: auditId } = await writeAuditLog(tx, {
        orgId: org.orgId,
        actorUsrId: ctx.user.id,
        actorType: "HUMAN",
        isSuperadmin: true,
        action: "TENANT_SUSPENDED",
        entityTable: "organization_entitlements",
        entityId: ent.entId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: { ent_status: ent.entStatus },
        afterJson: {
          http_status: 200,
          ent_status: "SUSPENDED",
          ent_previous_status: ent.entStatus,
          revoked_sessions_count: revokedSessionsCount,
          aud_r2_binary_accessed: false,
          reason: cleanedReason,
          summary: `Suspended "${org.orgName}" (previous status ${ent.entStatus}); revoked ${revokedSessionsCount} active session(s).`,
        },
      });

      return {
        ok: true as const,
        httpStatus: 200 as const,
        code: "200_TENANT_SUSPENDED" as const,
        orgId: org.orgId,
        nextStatus: "SUSPENDED" as const,
        revokedSessionsCount,
        auditId,
        message: `Suspended "${org.orgName}" and immediately revoked ${revokedSessionsCount} active session(s).`,
      };
    }

    // REACTIVATE
    if (ent.entStatus !== "SUSPENDED") {
      throw new ModuleError(
        409,
        "409_TENANT_NOT_SUSPENDED",
        `"${org.orgName}" is currently ${ent.entStatus} and is not suspended.`
      );
    }

    const restoredStatus: PlatformEntitlementStatus =
      ent.entPreviousStatus && ent.entPreviousStatus !== "SUSPENDED"
        ? ent.entPreviousStatus
        : "TRIAL_ACTIVE";

    await tx
      .update(organizationEntitlements)
      .set({
        entStatus: restoredStatus,
        entPreviousStatus: null,
        entUpdatedAt: serverNow,
      })
      .where(eq(organizationEntitlements.entId, ent.entId));

    await tx
      .update(organizations)
      .set({
        orgSuspendedReason: null,
        orgUpdatedAt: serverNow,
      })
      .where(eq(organizations.orgId, org.orgId));

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: org.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "TENANT_REACTIVATED",
      entityTable: "organization_entitlements",
      entityId: ent.entId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { ent_status: "SUSPENDED" },
      afterJson: {
        http_status: 200,
        ent_status: restoredStatus,
        aud_r2_binary_accessed: false,
        reason: cleanedReason,
        summary: `Reactivated "${org.orgName}" back to ${restoredStatus}.`,
      },
    });

    return {
      ok: true as const,
      httpStatus: 200 as const,
      code: "200_TENANT_REACTIVATED" as const,
      orgId: org.orgId,
      nextStatus: restoredStatus,
      revokedSessionsCount: 0,
      auditId,
      message: `Reactivated "${org.orgName}" and restored entitlements to ${restoredStatus}.`,
    };
  });
}

// =============================================================================
// 5. Issue 15-Minute Single-Use Recovery DNS Token
// =============================================================================
export async function issueRecoveryDnsTokenLive(
  ctx: VerifiedSessionContext,
  orgId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_RECOVERY_DNS_TOKEN_ISSUED";
  readonly orgId: string;
  readonly hostname: string;
  readonly txtHost: string;
  readonly token: string;
  readonly expiresAtUtc: string;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  return withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);

    const [[org], domainRows] = await Promise.all([
      tx
        .select()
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
        )
        .orderBy(desc(organizationDomains.dmnVerifiedAt))
        .limit(1),
    ]);

    if (!org) {
      throw new ModuleError(
        404,
        "404_ORG_NOT_FOUND",
        "Target organization could not be found."
      );
    }
    if (org.orgIsSandbox) {
      throw new ModuleError(
        409,
        "409_SANDBOX_PROTECTED",
        "409 Conflict (409_SANDBOX_PROTECTED): Interactive sandbox tenant does not support hostile recovery."
      );
    }

    const verifiedDomain = domainRows[0];
    if (!verifiedDomain) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): "${org.orgName}" has no verified corporate domain for DNS recovery proof.`
      );
    }

    const token = `loombrace-recovery-${randomBytes(16).toString("hex")}`;
    const expiresAt = new Date(
      serverNow.getTime() + RECOVERY_TOKEN_TTL_MINUTES * 60 * 1000
    );
    const txtHost = `_recovery.${verifiedDomain.dmnHostname}`;

    await tx
      .update(organizationDomains)
      .set({
        dmnRecoveryToken: token,
        dmnRecoveryExpiresAt: expiresAt,
        dmnRecoveryVerifiedAt: null,
        dmnUpdatedAt: serverNow,
      })
      .where(eq(organizationDomains.dmnId, verifiedDomain.dmnId));

    const tokenDigestPrefix = createHash("sha256")
      .update(token)
      .digest("hex")
      .slice(0, 12);

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: org.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "RECOVERY_DNS_TOKEN_ISSUED",
      entityTable: "organization_domains",
      entityId: verifiedDomain.dmnId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        http_status: 200,
        dmn_hostname: verifiedDomain.dmnHostname,
        dmn_recovery_txt_host: txtHost,
        token_sha256_prefix: tokenDigestPrefix,
        expires_at_utc: expiresAt.toISOString(),
        aud_r2_binary_accessed: false,
        reason: `Issued 15-minute single-use recovery DNS TXT token for ${txtHost}.`,
        summary: `Issued single-use 15-minute recovery token for ${txtHost} (expires ${expiresAt.toISOString()}).`,
      },
    });

    return {
      ok: true as const,
      httpStatus: 200 as const,
      code: "200_RECOVERY_DNS_TOKEN_ISSUED" as const,
      orgId: org.orgId,
      hostname: verifiedDomain.dmnHostname,
      txtHost,
      token,
      expiresAtUtc: expiresAt.toISOString(),
      auditId,
      message: `Issued single-use 15-minute recovery token for ${txtHost}. Publish as a TXT record and verify before ${expiresAt.toISOString()}.`,
    };
  });
}

// =============================================================================
// 6. Verify `_recovery.<dmn_hostname>` DNS TXT Record
// =============================================================================
export async function verifyRecoveryDnsLive(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof recoveryVerifyDnsSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_RECOVERY_DNS_VERIFIED";
  readonly orgId: string;
  readonly hostname: string;
  readonly txtHost: string;
  readonly verifiedAtUtc: string;
  readonly isExampleFallback: boolean;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  // Step 1: Inspect domain + token state without holding a lock during network DNS lookup
  const precheck = await withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const [[org], domainRows] = await Promise.all([
      tx
        .select()
        .from(organizations)
        .where(eq(organizations.orgId, input.orgId))
        .limit(1),
      tx
        .select()
        .from(organizationDomains)
        .where(
          and(
            eq(organizationDomains.dmnOrgId, input.orgId),
            eq(organizationDomains.dmnIsVerified, true)
          )
        )
        .orderBy(desc(organizationDomains.dmnVerifiedAt))
        .limit(1),
    ]);

    if (!org) {
      throw new ModuleError(404, "404_ORG_NOT_FOUND", "Organization not found.");
    }
    if (org.orgIsSandbox) {
      throw new ModuleError(
        409,
        "409_SANDBOX_PROTECTED",
        "409 Conflict (409_SANDBOX_PROTECTED): Interactive sandbox tenant does not support hostile recovery."
      );
    }

    const domain = domainRows[0];
    if (!domain) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): "${org.orgName}" has no verified corporate domain.`
      );
    }
    if (!domain.dmnRecoveryToken || !domain.dmnRecoveryExpiresAt) {
      throw new ModuleError(
        412,
        "412_DNS_RECOVERY_PROOF_REQUIRED",
        `412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): No active recovery DNS token exists for ${domain.dmnHostname}. Issue a token first.`
      );
    }
    if (domain.dmnRecoveryExpiresAt.getTime() <= serverNow.getTime()) {
      throw new ModuleError(
        412,
        "412_RECOVERY_TOKEN_EXPIRED",
        `412 Precondition Failed (412_RECOVERY_TOKEN_EXPIRED): Recovery DNS token for ${domain.dmnHostname} expired at ${domain.dmnRecoveryExpiresAt.toISOString()}. Issue a fresh token.`
      );
    }

    return {
      org,
      domain,
      expectedToken: domain.dmnRecoveryToken,
      txtHost: `_recovery.${domain.dmnHostname}`,
    };
  });

  // Step 2: Live DNS TXT lookup (with non-production RFC 2606 .example fallback)
  let matchedLiveDns = false;
  let isExampleFallback = false;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("DNS_TIMEOUT")), 3_000);
    });
    const txtRecords = await Promise.race([
      resolveTxt(precheck.txtHost),
      timeoutPromise,
    ]);
    const flattened = txtRecords.map((chunks) => chunks.join("").trim());
    matchedLiveDns = flattened.some((record) =>
      constantTimeEquals(record, precheck.expectedToken)
    );
  } catch {
    matchedLiveDns = false;
  }

  if (!matchedLiveDns) {
    const isDevExampleAllowed =
      process.env.NODE_ENV !== "production" &&
      precheck.domain.dmnHostname.toLowerCase().endsWith(".example");

    if (!isDevExampleAllowed) {
      throw new ModuleError(
        412,
        "412_DNS_RECOVERY_PROOF_REQUIRED",
        `412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): No matching TXT record found at ${precheck.txtHost}.`
      );
    }

    if (input.observedTxtValue !== undefined) {
      const observed = input.observedTxtValue.trim();
      if (!observed || !constantTimeEquals(observed, precheck.expectedToken)) {
        throw new ModuleError(
          412,
          "412_DNS_RECOVERY_PROOF_REQUIRED",
          `412 Precondition Failed (412_DNS_RECOVERY_PROOF_REQUIRED): Observed TXT value at ${precheck.txtHost} does not match the active recovery token.`
        );
      }
    }
    isExampleFallback = true;
  }

  // Step 3: Stamp `dmn_recovery_verified_at` and record immutable audit log
  return withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const [freshDomain] = await tx
      .select()
      .from(organizationDomains)
      .where(eq(organizationDomains.dmnId, precheck.domain.dmnId))
      .limit(1);

    if (
      !freshDomain ||
      !freshDomain.dmnRecoveryToken ||
      !freshDomain.dmnRecoveryExpiresAt ||
      !constantTimeEquals(freshDomain.dmnRecoveryToken, precheck.expectedToken)
    ) {
      throw new ModuleError(
        412,
        "412_DNS_RECOVERY_PROOF_REQUIRED",
        "Recovery token changed or was already consumed before verification completed."
      );
    }
    if (freshDomain.dmnRecoveryExpiresAt.getTime() <= serverNow.getTime()) {
      throw new ModuleError(
        412,
        "412_RECOVERY_TOKEN_EXPIRED",
        "412 Precondition Failed (412_RECOVERY_TOKEN_EXPIRED): Recovery token expired before DNS verification completed."
      );
    }

    await tx
      .update(organizationDomains)
      .set({
        dmnRecoveryVerifiedAt: serverNow,
        dmnUpdatedAt: serverNow,
      })
      .where(eq(organizationDomains.dmnId, freshDomain.dmnId));

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: precheck.org.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "RECOVERY_DNS_VERIFIED",
      entityTable: "organization_domains",
      entityId: freshDomain.dmnId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        http_status: 200,
        dmn_hostname: freshDomain.dmnHostname,
        dmn_recovery_txt_host: precheck.txtHost,
        dns_verified_at_utc: serverNow.toISOString(),
        is_example_fallback: isExampleFallback,
        aud_r2_binary_accessed: false,
        reason: `Verified live recovery DNS TXT proof at ${precheck.txtHost}.`,
        summary: `Verified _recovery DNS TXT proof at ${precheck.txtHost}${isExampleFallback ? " (RFC 2606 .example dev verification)" : ""}.`,
      },
    });

    return {
      ok: true as const,
      httpStatus: 200 as const,
      code: "200_RECOVERY_DNS_VERIFIED" as const,
      orgId: precheck.org.orgId,
      hostname: freshDomain.dmnHostname,
      txtHost: precheck.txtHost,
      verifiedAtUtc: serverNow.toISOString(),
      isExampleFallback,
      auditId,
      message: `Verified recovery DNS TXT proof at ${precheck.txtHost}. Technical proof is ready for Dual-Proof Ownership Transfer.`,
    };
  });
}

// =============================================================================
// 7. Atomic Dual-Proof Hostile Sole-Owner Recovery (`E-03` / `SEC-06`)
// =============================================================================
export async function executeDualProofHostileRecoveryLive(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof recoveryTransferSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_EMERGENCY_OWNERSHIP_TRANSFER_COMPLETED";
  readonly orgId: string;
  readonly outboxJobId: string | null;
  readonly auditId: string;
  readonly receipt: HostileRecoveryAtomicReceipt;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  // Validate Legal Proof (Proof 1 of 2)
  const legal = input.legalProof;
  const boardRef = legal?.boardResolutionRef?.trim() ?? "";
  const legalSha = legal?.legalProofSha256?.trim() ?? "";
  const notaryNo = legal?.notaryCommissionNo?.trim() ?? "";
  const edstRef = legal?.edstReference?.trim() ?? "";

  const legalDigestValid =
    SHA256_FULL_PATTERN.test(legalSha) || SHA256_PREVIEW_PATTERN.test(legalSha);

  if (
    boardRef.length < 4 ||
    notaryNo.length < 4 ||
    edstRef.length < 4 ||
    !legalDigestValid
  ) {
    throw new ModuleError(
      412,
      "412_DUAL_PROOF_REQUIRED",
      "412 Precondition Failed (412_DUAL_PROOF_REQUIRED): Dual-Proof Legal Evidence (Notarized Secretary's Certificate / Board Resolution ref, Notary Commission No., eDST ref, and valid SHA-256 digest) is required."
    );
  }

  const cleanedReason = input.reason.trim();
  if (cleanedReason.length < 8) {
    throw new ModuleError(
      422,
      "422_REASON_REQUIRED",
      "Provide an explicit audit reason (at least 8 characters) documenting the emergency ownership transfer."
    );
  }
  if (!input.confirmed) {
    throw new ModuleError(
      422,
      "422_CONFIRMATION_REQUIRED",
      "422 Unprocessable Entity (422_CONFIRMATION_REQUIRED): Explicitly confirm the irreversible dual-proof ownership transfer."
    );
  }

  const normalizedSuccessorEmail = input.successorEmail.trim().toLowerCase();
  if (!isValidEmailSyntax(normalizedSuccessorEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_SUCCESSOR",
      "Enter a valid individual email address for the Board-designated successor ORG_OWNER."
    );
  }
  if (isSharedMailboxEmail(normalizedSuccessorEmail)) {
    throw new ModuleError(
      422,
      "422_INVALID_SUCCESSOR",
      `Shared or role-based mailbox "${normalizedSuccessorEmail}" cannot be granted ORG_OWNER access.`
    );
  }

  const committed = await withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);

    const [org] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.orgId, input.orgId))
      .limit(1);

    if (!org) {
      throw new ModuleError(404, "404_ORG_NOT_FOUND", "Organization not found.");
    }
    if (org.orgIsSandbox) {
      throw new ModuleError(
        409,
        "409_SANDBOX_PROTECTED",
        "409 Conflict (409_SANDBOX_PROTECTED): Interactive sandbox tenant cannot undergo hostile ownership recovery."
      );
    }

    // Lock verified domain row FOR UPDATE to serialize token consumption & block replay
    const lockedDomainRows = await tx.execute(sql`
      SELECT dmn_id, dmn_hostname, dmn_is_verified,
             dmn_recovery_token, dmn_recovery_expires_at, dmn_recovery_verified_at
      FROM public.organization_domains
      WHERE dmn_org_id = ${org.orgId}::uuid
        AND dmn_is_verified = true
      ORDER BY dmn_verified_at DESC NULLS LAST
      LIMIT 1
      FOR UPDATE
    `);

    const lockedDomain = (
      lockedDomainRows as unknown as Array<{
        dmn_id?: string;
        dmn_hostname?: string;
        dmn_recovery_token?: string | null;
        dmn_recovery_expires_at?: Date | string | null;
        dmn_recovery_verified_at?: Date | string | null;
      }>
    )[0];

    if (!lockedDomain?.dmn_id || !lockedDomain.dmn_hostname) {
      throw new ModuleError(
        412,
        "412_VERIFIED_DOMAIN_REQUIRED",
        `412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): "${org.orgName}" lacks a verified corporate domain.`
      );
    }

    // Validate Technical DNS Proof (Proof 2 of 2)
    if (
      !lockedDomain.dmn_recovery_token ||
      !lockedDomain.dmn_recovery_expires_at ||
      !lockedDomain.dmn_recovery_verified_at
    ) {
      throw new ModuleError(
        412,
        "412_DUAL_PROOF_REQUIRED",
        `412 Precondition Failed (412_DUAL_PROOF_REQUIRED): Verified single-use _recovery.${lockedDomain.dmn_hostname} DNS TXT proof is required alongside Legal Proof (or token was already consumed).`
      );
    }

    const expiresAt =
      lockedDomain.dmn_recovery_expires_at instanceof Date
        ? lockedDomain.dmn_recovery_expires_at
        : new Date(String(lockedDomain.dmn_recovery_expires_at));
    const dnsVerifiedAt =
      lockedDomain.dmn_recovery_verified_at instanceof Date
        ? lockedDomain.dmn_recovery_verified_at
        : new Date(String(lockedDomain.dmn_recovery_verified_at));

    if (expiresAt.getTime() <= serverNow.getTime()) {
      throw new ModuleError(
        412,
        "412_RECOVERY_TOKEN_EXPIRED",
        `412 Precondition Failed (412_RECOVERY_TOKEN_EXPIRED): Recovery DNS token for ${lockedDomain.dmn_hostname} expired at ${expiresAt.toISOString()}.`
      );
    }

    if (input.observedTxtValue !== undefined) {
      const trimmedObserved = input.observedTxtValue.trim();
      if (
        !trimmedObserved ||
        !constantTimeEquals(trimmedObserved, lockedDomain.dmn_recovery_token)
      ) {
        throw new ModuleError(
          412,
          "412_DUAL_PROOF_REQUIRED",
          "412 Precondition Failed (412_DUAL_PROOF_REQUIRED): Supplied _recovery DNS TXT token does not match the active verified recovery token."
        );
      }
    }

    if (
      org.orgEmailPolicy === "CORPORATE_DOMAIN_ONLY" &&
      extractEmailDomain(normalizedSuccessorEmail) !==
        lockedDomain.dmn_hostname.toLowerCase()
    ) {
      throw new ModuleError(
        422,
        "422_INVALID_SUCCESSOR",
        `Board successor email must belong to verified corporate domain @${lockedDomain.dmn_hostname}.`
      );
    }

    const [activeOwnerRows, groupRows, unitRows, allEmpRows] = await Promise.all([
      tx
        .select({
          memId: organizationMemberships.memId,
          memUsrId: organizationMemberships.memUsrId,
          memPrimaryGrpId: organizationMemberships.memPrimaryGrpId,
          usrEmail: users.email,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.memUsrId))
        .where(
          and(
            eq(organizationMemberships.memOrgId, org.orgId),
            eq(organizationMemberships.memBaseAccessLevel, "ORG_OWNER"),
            eq(organizationMemberships.memStatus, "ACTIVE")
          )
        ),
      tx
        .select()
        .from(permissionGroups)
        .where(eq(permissionGroups.grpOrgId, org.orgId)),
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, org.orgId)),
      tx
        .select()
        .from(employees)
        .where(eq(employees.empOrgId, org.orgId)),
    ]);

    const oustedOwner = activeOwnerRows[0];
    if (!oustedOwner) {
      throw new ModuleError(
        409,
        "409_NO_ACTIVE_OWNER",
        `No active ORG_OWNER membership was found in "${org.orgName}".`
      );
    }

    if (oustedOwner.usrEmail.toLowerCase() === normalizedSuccessorEmail) {
      throw new ModuleError(
        422,
        "422_INVALID_SUCCESSOR",
        "Board successor email cannot be the same account as the ousted ORG_OWNER."
      );
    }

    const ownerGroup = groupRows.find((g) => g.grpCode === "ORG_OWNER");
    const employeeGroup = groupRows.find((g) => g.grpCode === "EMPLOYEE");
    const rootOu = unitRows.find((u) => u.ouIsRoot) ?? unitRows[0];
    if (!ownerGroup || !rootOu) {
      throw new ModuleError(
        500,
        "500_TENANT_STRUCTURE_INCOMPLETE",
        "Organization is missing root OU or ORG_OWNER permission group."
      );
    }

    // -------------------------------------------------------------------------
    // STEP 1 (FIRST!): Grant Board Successor active ORG_OWNER + 0 pre-existing
    // sessions (satisfies trg_protect_last_org_owner BEFORE Step 2 strips ousted)
    // -------------------------------------------------------------------------
    const [existingSuccessorUser] = await tx
      .select()
      .from(users)
      .where(eq(users.email, normalizedSuccessorEmail))
      .limit(1);

    const successorUsrId = existingSuccessorUser?.id ?? randomUUID();
    const successorName =
      input.successorFullName?.trim() ||
      existingSuccessorUser?.name ||
      deriveNameFromEmail(normalizedSuccessorEmail);

    if (!existingSuccessorUser) {
      await tx.insert(users).values({
        id: successorUsrId,
        name: successorName,
        email: normalizedSuccessorEmail,
        emailVerified: true,
        twoFactorEnabled: false,
        usrIsPlatformSuperadmin: false,
      });
    }

    // Force fresh AAL2 MFA on successor's next login (zero carried-over sessions)
    await tx.delete(sessions).where(eq(sessions.userId, successorUsrId));

    const [existingSuccessorMem] = await tx
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.memOrgId, org.orgId),
          eq(organizationMemberships.memUsrId, successorUsrId)
        )
      )
      .limit(1);

    let successorMemId: string;
    if (existingSuccessorMem) {
      successorMemId = existingSuccessorMem.memId;
      await tx
        .update(organizationMemberships)
        .set({
          memBaseAccessLevel: "ORG_OWNER",
          memPrimaryGrpId: ownerGroup.grpId,
          memStatus: "ACTIVE",
          memTerminatedAt: null,
          memUpdatedAt: serverNow,
        })
        .where(eq(organizationMemberships.memId, existingSuccessorMem.memId));
    } else {
      const [createdMem] = await tx
        .insert(organizationMemberships)
        .values({
          memOrgId: org.orgId,
          memUsrId: successorUsrId,
          memBaseAccessLevel: "ORG_OWNER",
          memPrimaryGrpId: ownerGroup.grpId,
          memIsDpo: false,
          memStatus: "ACTIVE",
          memIdleTimeoutMins: 30,
        })
        .returning({ memId: organizationMemberships.memId });
      successorMemId = createdMem.memId;
    }

    await tx
      .delete(membershipGroupScopes)
      .where(eq(membershipGroupScopes.mgsMemId, successorMemId));

    await tx.insert(membershipGroupScopes).values({
      mgsOrgId: org.orgId,
      mgsMemId: successorMemId,
      mgsGrpId: ownerGroup.grpId,
      mgsScopeType: "ALL",
      mgsOuId: null,
      mgsIncludeChildren: true,
      mgsGrantedByMemId: successorMemId,
    });

    const existingSuccessorEmp = allEmpRows.find(
      (e) =>
        e.empMemId === successorMemId ||
        (e.empWorkEmail ?? "").toLowerCase() === normalizedSuccessorEmail
    );

    let successorEmpId: string;
    if (existingSuccessorEmp) {
      successorEmpId = existingSuccessorEmp.empId;
      await tx
        .update(employees)
        .set({
          empMemId: successorMemId,
          empLifecycleStatus: "ACTIVE",
          empSeparatedAt: null,
          empUpdatedAt: serverNow,
        })
        .where(eq(employees.empId, existingSuccessorEmp.empId));
    } else {
      const empCode = `OWN-${randomUUID().slice(0, 6).toUpperCase()}`;
      const [createdEmp] = await tx
        .insert(employees)
        .values({
          empOrgId: org.orgId,
          empMemId: successorMemId,
          empOuId: rootOu.ouId,
          empCode,
          empLegalFullName: successorName,
          empJobTitle: "Board-Designated Organization Owner",
          empWorkEmail: normalizedSuccessorEmail,
          empJurisdiction: org.orgJurisdiction,
          empWorkTimezone: org.orgDefaultTimezone,
          empEmploymentType: "REGULAR",
          empLifecycleStatus: "ACTIVE",
          empIsAttendanceTracked: false,
          empActualStartDate: serverNow.toISOString().slice(0, 10),
        })
        .returning({ empId: employees.empId });
      successorEmpId = createdEmp.empId;
    }

    // -------------------------------------------------------------------------
    // STEP 2: Strip ousted owner's ORG_OWNER & scopes, TERMINATE membership,
    // revoke 100% of ousted owner's sessions, and re-parent direct reports
    // -------------------------------------------------------------------------
    await tx
      .delete(membershipGroupScopes)
      .where(eq(membershipGroupScopes.mgsMemId, oustedOwner.memId));

    await tx
      .update(organizationMemberships)
      .set({
        memBaseAccessLevel: "EMPLOYEE",
        memPrimaryGrpId: employeeGroup?.grpId ?? oustedOwner.memPrimaryGrpId,
        memStatus: "TERMINATED",
        memTerminatedAt: serverNow,
        memUpdatedAt: serverNow,
      })
      .where(eq(organizationMemberships.memId, oustedOwner.memId));

    const revokedSessions = await tx
      .delete(sessions)
      .where(eq(sessions.userId, oustedOwner.memUsrId))
      .returning({ id: sessions.id });

    const oustedEmp = allEmpRows.find((e) => e.empMemId === oustedOwner.memId);
    let reparentedDirectReportsCount = 0;

    if (oustedEmp) {
      const directReports = allEmpRows.filter(
        (e) =>
          e.empReportsToEmpId === oustedEmp.empId &&
          e.empId !== successorEmpId &&
          e.empLifecycleStatus !== "TERMINATED"
      );

      if (directReports.length > 0) {
        await tx
          .update(employees)
          .set({
            empReportsToEmpId: successorEmpId,
            empUpdatedAt: serverNow,
          })
          .where(
            inArray(
              employees.empId,
              directReports.map((r) => r.empId)
            )
          );
        reparentedDirectReportsCount = directReports.length;
      }

      await tx
        .update(employees)
        .set({
          empLifecycleStatus: "TERMINATED",
          empSeparatedAt: serverNow,
          empUpdatedAt: serverNow,
        })
        .where(eq(employees.empId, oustedEmp.empId));
    }

    // -------------------------------------------------------------------------
    // STEP 3: Clear single-use recovery token (blocks replay with HTTP 412)
    // -------------------------------------------------------------------------
    await tx
      .update(organizationDomains)
      .set({
        dmnRecoveryToken: null,
        dmnRecoveryExpiresAt: null,
        dmnRecoveryVerifiedAt: null,
        dmnUpdatedAt: serverNow,
      })
      .where(eq(organizationDomains.dmnId, lockedDomain.dmn_id));

    // -------------------------------------------------------------------------
    // STEP 4: Enqueue non-PII notification in `outbox_jobs`
    // -------------------------------------------------------------------------
    const notifiedContacts = Array.from(
      new Set(
        [normalizedSuccessorEmail, org.orgDpoContactEmail].filter(
          (v): v is string => Boolean(v && v.trim())
        )
      )
    );

    const enqueued = await enqueueOutboxJob(tx, {
      orgId: org.orgId,
      jobType: "EMERGENCY_OWNERSHIP_TRANSFER_NOTICE",
      idempotencyKey: `emergency-transfer:${org.orgId}:${randomUUID()}`,
      payloadJson: {
        to: normalizedSuccessorEmail,
        subject: `Emergency Ownership Transfer Executed for ${org.orgName}`,
        text: `Dual-proof ownership transfer (${boardRef}) completed for ${org.orgName}. ${normalizedSuccessorEmail} is now active ORG_OWNER and must complete fresh AAL2 MFA upon sign-in.`,
        orgName: org.orgName,
        orgSlug: org.orgSlug,
        provider: "OFFLINE_INVOICE",
        boardResolutionRef: boardRef,
        reparentedDirectReportsCount,
        summary: `Notified ${notifiedContacts.join(", ")} of atomic Dual-Proof Ownership Transfer (${boardRef}).`,
      },
    });

    // -------------------------------------------------------------------------
    // STEP 5: Write immutable `audit_logs` (`aud_is_superadmin = true`)
    // -------------------------------------------------------------------------
    const reparentingSummary =
      reparentedDirectReportsCount > 0
        ? `Re-parented ${reparentedDirectReportsCount} active direct report(s) from ${oustedOwner.usrEmail} to ${normalizedSuccessorEmail}.`
        : `Ousted owner ${oustedOwner.usrEmail} had 0 direct reports (clean no-op).`;

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: org.orgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "EMERGENCY_OWNERSHIP_TRANSFER",
      entityTable: "organization_memberships",
      entityId: successorMemId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ousted_owner_mem_id: oustedOwner.memId,
        ousted_owner_email: oustedOwner.usrEmail,
      },
      afterJson: {
        http_status: 200,
        successor_mem_id: successorMemId,
        successor_email: normalizedSuccessorEmail,
        ousted_owner_status: "TERMINATED",
        revoked_sessions_count: revokedSessions.length,
        reparented_direct_reports_count: reparentedDirectReportsCount,
        board_resolution_ref: boardRef,
        notary_commission_no: notaryNo,
        edst_reference: edstRef,
        legal_proof_sha256: legalSha,
        dns_verified_at_utc: dnsVerifiedAt.toISOString(),
        dmn_recovery_token_cleared: true,
        aud_r2_binary_accessed: false,
        reason: cleanedReason,
        summary: `Executed Atomic Dual-Proof Ownership Transfer on "${org.orgName}": granted ORG_OWNER to ${normalizedSuccessorEmail}, terminated ${oustedOwner.usrEmail} (${revokedSessions.length} session(s) revoked), ${reparentingSummary}`,
      },
    });

    const receipt: HostileRecoveryAtomicReceipt = {
      step1GrantSuccessor: {
        successorEmail: normalizedSuccessorEmail,
        grantedGroupCode: "ORG_OWNER",
        membershipStatus: "ACTIVE",
        forceFreshAal2: true,
      },
      step2StripOustedAndReparent: {
        oustedOwnerEmail: oustedOwner.usrEmail,
        membershipStatus: "TERMINATED",
        revokedSessionsPercent: 100,
        totalRevokedSessions: revokedSessions.length,
        reparentedDirectReportsCount,
        reparentingSummary,
        outboxJobId: enqueued.obxId ?? "deduplicated",
        notifiedContacts,
      },
      step3ClearSingleUseToken: {
        dmn_recovery_token: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        replayBlocked: true,
      },
      step4ImmutableAudit: {
        aud_id: auditId,
        aud_is_superadmin: true,
        aud_action: "EMERGENCY_OWNERSHIP_TRANSFER",
        aud_legal_proof_sha256: legalSha,
        aud_dns_verified_at_utc: dnsVerifiedAt.toISOString(),
        aud_r2_binary_accessed: false,
      },
    };

    return {
      orgId: org.orgId,
      orgName: org.orgName,
      outboxJobId: enqueued.obxId,
      auditId,
      receipt,
    };
  });

  if (committed.outboxJobId) {
    await dispatchPendingOutboxJobs(committed.orgId, {
      jobIds: [committed.outboxJobId],
    });
  }

  return {
    ok: true as const,
    httpStatus: 200 as const,
    code: "200_EMERGENCY_OWNERSHIP_TRANSFER_COMPLETED" as const,
    orgId: committed.orgId,
    outboxJobId: committed.outboxJobId,
    auditId: committed.auditId,
    receipt: committed.receipt,
    message: `Executed Atomic Dual-Proof Ownership Transfer for "${committed.orgName}": ${committed.receipt.step1GrantSuccessor.successorEmail} is now active ORG_OWNER, ${committed.receipt.step2StripOustedAndReparent.oustedOwnerEmail} was terminated with 100% session revocation, and the single-use recovery token was cleared.`,
  };
}

// =============================================================================
// 8. Requeue & Dispatch Outbox Job (`POST /api/superadmin/outbox/[obxId]/retry`)
// =============================================================================
export async function retrySuperadminOutboxJob(
  ctx: VerifiedSessionContext,
  obxId: string,
  input: z.infer<typeof outboxRetrySchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly httpStatus: 200;
  readonly code: "200_OUTBOX_JOB_REQUEUED";
  readonly obxId: string;
  readonly finalStatus: string;
  readonly dispatched: boolean;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  const requeued = await withSuperadminContext(ctx.user.id, async (tx) => {
    const serverNow = await queryDbNowUtc(tx);
    const [job] = await tx
      .select()
      .from(outboxJobs)
      .where(eq(outboxJobs.obxId, obxId))
      .limit(1);

    if (!job) {
      throw new ModuleError(
        404,
        "404_OUTBOX_JOB_NOT_FOUND",
        "Target outbox job could not be found."
      );
    }

    if (
      job.obxStatus !== "DEAD_LETTER" &&
      job.obxStatus !== "FAILED_RETRY" &&
      job.obxStatus !== "QUOTA_EXCEEDED"
    ) {
      throw new ModuleError(
        409,
        "409_JOB_NOT_RETRYABLE",
        `409 Conflict (409_JOB_NOT_RETRYABLE): Outbox job ${job.obxId} is currently ${job.obxStatus} and cannot be retried.`
      );
    }

    const [updated] = await tx
      .update(outboxJobs)
      .set({
        obxStatus: "PENDING",
        obxAttemptCount: 0,
        obxNextRetryAt: null,
        obxLastErrorCode: null,
        obxLastErrorSummary: null,
        obxUpdatedAt: serverNow,
      })
      .where(eq(outboxJobs.obxId, job.obxId))
      .returning();

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: job.obxOrgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "OUTBOX_DEAD_LETTER_REQUEUED",
      entityTable: "outbox_jobs",
      entityId: job.obxId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        obx_status: job.obxStatus,
        obx_attempt_count: job.obxAttemptCount,
        obx_last_error_code: job.obxLastErrorCode,
      },
      afterJson: {
        http_status: 200,
        obx_status: "PENDING",
        obx_job_type: job.obxJobType,
        aud_r2_binary_accessed: false,
        reason: `Operator requeued ${job.obxStatus} outbox job ${job.obxId}.`,
        summary: `Requeued ${job.obxStatus} outbox job ${job.obxJobType} (${job.obxId}).`,
      },
    });

    return { updated, auditId };
  });

  const dispatchNow = input.dispatchNow !== false;
  let finalStatus: string = requeued.updated.obxStatus;
  let dispatched = false;

  if (dispatchNow) {
    const dispatchOutcome = await withSuperadminContext(
      ctx.user.id,
      async (tx) => processOutboxJob(tx, requeued.updated)
    );
    finalStatus = dispatchOutcome.status;
    dispatched = true;
  }

  return {
    ok: true as const,
    httpStatus: 200 as const,
    code: "200_OUTBOX_JOB_REQUEUED" as const,
    obxId: requeued.updated.obxId,
    finalStatus,
    dispatched,
    auditId: requeued.auditId,
    message: dispatched
      ? `Requeued and processed outbox job ${requeued.updated.obxId} -> ${finalStatus}.`
      : `Requeued outbox job ${requeued.updated.obxId} -> PENDING.`,
  };
}

// =============================================================================
// 9. On-Demand 30-Day Expired Trial Archive Purge
// =============================================================================
export async function triggerSuperadminArchivePurge(
  ctx: VerifiedSessionContext,
  requestMeta: TrustedRequestMeta
): Promise<ExpiredTrialArchivePurgeResult> {
  requirePlatformSuperadminAal2(ctx);
  return runExpiredTrialArchivePurge(ctx.user.id, requestMeta);
}

// =============================================================================
// 10. Live SAVEPOINT Audit Tamper Probe (`405_AUDIT_LOG_IMMUTABLE`)
// =============================================================================
export async function probeSuperadminAuditTamper(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof auditTamperProbeSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: false;
  readonly blocked: true;
  readonly httpStatus: 405;
  readonly code: "405_AUDIT_LOG_IMMUTABLE";
  readonly operation: "UPDATE" | "DELETE";
  readonly targetAudId: string;
  readonly pgErrorCode: string | null;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  return withSuperadminContext(ctx.user.id, async (tx) => {
    let targetAudId: string | null = null;
    if (input.targetAudId) {
      const [matched] = await tx
        .select({ audId: auditLogs.audId })
        .from(auditLogs)
        .where(eq(auditLogs.audId, input.targetAudId))
        .limit(1);
      targetAudId = matched?.audId ?? null;
    }
    if (!targetAudId) {
      const [latest] = await tx
        .select({ audId: auditLogs.audId })
        .from(auditLogs)
        .orderBy(desc(auditLogs.audCreatedAt))
        .limit(1);
      targetAudId = latest?.audId ?? null;
    }

    let resolvedTargetAudId: string;
    if (targetAudId) {
      resolvedTargetAudId = targetAudId;
    } else {
      // Ensure at least 1 row exists so FOR EACH ROW trigger fires deterministically
      const anchor = await writeAuditLog(tx, {
        orgId: null,
        actorUsrId: ctx.user.id,
        actorType: "SYSTEM",
        isSuperadmin: true,
        action: "AUDIT_TAMPER_BLOCKED",
        entityTable: "audit_logs",
        entityId: "bootstrap",
        outcome: "ALLOWED",
        requestMeta,
        afterJson: {
          http_status: 200,
          aud_r2_binary_accessed: false,
          summary: "Anchored append-only audit log prior to tamper probe.",
        },
      });
      resolvedTargetAudId = anchor.audId;
    }

    let pgErrorCode: string | null = null;
    let triggerBlocked = false;

    try {
      await tx.transaction(async (savepointTx) => {
        if (input.operation === "UPDATE") {
          await savepointTx.execute(sql`
            UPDATE public.audit_logs
            SET aud_action = 'TAMPERED_BY_SUPERADMIN_PROBE'
            WHERE aud_id = ${resolvedTargetAudId}::uuid
          `);
        } else {
          await savepointTx.execute(sql`
            DELETE FROM public.audit_logs
            WHERE aud_id = ${resolvedTargetAudId}::uuid
          `);
        }
      });
    } catch (err) {
      const info = extractPgErrorInfo(err);
      pgErrorCode = info.code ?? null;
      const errMsg = (info.message ?? "").toLowerCase();
      if (
        info.code === "42501" ||
        errMsg.includes("immutable") ||
        errMsg.includes("append-only")
      ) {
        triggerBlocked = true;
      } else {
        throw err;
      }
    }

    if (!triggerBlocked) {
      throw new ModuleError(
        500,
        "500_AUDIT_TRIGGER_VIOLATION",
        "CRITICAL: trg_audit_logs_immutable did not block audit log mutation."
      );
    }

    const { audId: auditId } = await writeAuditLog(tx, {
      orgId: null,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "AUDIT_TAMPER_BLOCKED",
      entityTable: "audit_logs",
      entityId: resolvedTargetAudId,
      outcome: "BLOCKED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        http_status: 405,
        operation: input.operation,
        target_aud_id: resolvedTargetAudId,
        pg_error_code: pgErrorCode ?? "42501",
        aud_r2_binary_accessed: false,
        reason: `PostgreSQL trigger trg_audit_logs_immutable rejected ${input.operation} on audit_logs.`,
        summary: `Blocked ${input.operation} tamper probe on audit_logs (${resolvedTargetAudId}) via PostgreSQL trg_audit_logs_immutable (SQLSTATE ${pgErrorCode ?? "42501"}).`,
      },
    });

    return {
      ok: false as const,
      blocked: true as const,
      httpStatus: 405 as const,
      code: "405_AUDIT_LOG_IMMUTABLE" as const,
      operation: input.operation,
      targetAudId: resolvedTargetAudId,
      pgErrorCode,
      auditId,
      message: `405 Method Not Allowed (405_AUDIT_LOG_IMMUTABLE): PostgreSQL trg_audit_logs_immutable rejected ${input.operation} on audit_logs row ${resolvedTargetAudId} inside a live SAVEPOINT transaction.`,
    };
  });
}

// =============================================================================
// 11. Zero-PII Control Plane Boundary Probe (`403_SUPERADMIN_ZERO_PII_SNOOPING`)
// =============================================================================
export async function probeSuperadminZeroPiiBoundary(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof zeroPiiProbeSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: false;
  readonly allowed: false;
  readonly httpStatus: 403;
  readonly code: "403_SUPERADMIN_ZERO_PII_SNOOPING";
  readonly targetOrgId: string | null;
  readonly resourceType: TenantPiiResourceType;
  readonly binaryPayload: null;
  readonly clinicalPayload: null;
  readonly spiPayload: null;
  readonly r2PresignUrlIssued: false;
  readonly auditId: string;
  readonly message: string;
}> {
  requirePlatformSuperadminAal2(ctx);

  // ZERO employee_documents queries, ZERO R2 calls — unconditionally deny & audit
  const auditId = await withSuperadminContext(ctx.user.id, async (tx) => {
    let orgName = "Platform Control Plane";
    let validOrgId: string | null = null;

    if (input.orgId) {
      const [org] = await tx
        .select({ orgId: organizations.orgId, orgName: organizations.orgName })
        .from(organizations)
        .where(eq(organizations.orgId, input.orgId))
        .limit(1);
      if (org) {
        validOrgId = org.orgId;
        orgName = org.orgName;
      }
    }

    const written = await writeAuditLog(tx, {
      orgId: validOrgId,
      actorUsrId: ctx.user.id,
      actorType: "HUMAN",
      isSuperadmin: true,
      action: "SUPERADMIN_PII_SNOOPING_BLOCKED",
      entityTable: "control_plane_boundary",
      entityId: validOrgId ?? "platform",
      outcome: "BLOCKED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        http_status: 403,
        resource_type: input.resourceType,
        target_org_name: orgName,
        r2_presign_url_issued: false,
        aud_r2_binary_accessed: false,
        reason: `Unconditional Zero-PII Control Plane boundary blocked ${input.resourceType} inspection.`,
        summary: `Blocked Platform Superadmin ${input.resourceType} probe against "${orgName}" (403_SUPERADMIN_ZERO_PII_SNOOPING, 0 R2 calls, 0 employee rows read).`,
      },
    });
    return written.audId;
  });

  return {
    ok: false as const,
    allowed: false as const,
    httpStatus: 403 as const,
    code: "403_SUPERADMIN_ZERO_PII_SNOOPING" as const,
    targetOrgId: input.orgId ?? null,
    resourceType: input.resourceType,
    binaryPayload: null,
    clinicalPayload: null,
    spiPayload: null,
    r2PresignUrlIssued: false as const,
    auditId,
    message: `403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant ${input.resourceType} data under RA 10173 Sec. 20 & Sec. 26(b). Zero R2 calls and zero employee queries were executed.`,
  };
}
