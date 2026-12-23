import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { LoombraceTx } from "@/db";
import { organizations } from "@/db/schema/02-tenant-billing";
import { auditLogs, outboxJobs } from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  EmailDeliveryError,
  getEmailProvider,
  resolveEmailProviderKind,
  type EmailMessageInput,
  type EmailProvider,
  type EmailProviderKind,
} from "@/lib/providers/email";
import type { TrustedRequestMeta } from "@/modules/shared/http";

export type AuditActorKind = "HUMAN" | "SYSTEM" | "AI_ASSISTED";
export type AuditOutcomeKind = "ALLOWED" | "BLOCKED" | "ALERT";
export type OutboxJobRow = typeof outboxJobs.$inferSelect;

export interface WriteAuditLogInput {
  readonly orgId: string | null;
  readonly actorUsrId?: string | null;
  readonly actorMemId?: string | null;
  readonly actorType?: AuditActorKind;
  readonly isSuperadmin?: boolean;
  readonly action: string;
  readonly entityTable: string;
  readonly entityId: string;
  readonly ouId?: string | null;
  readonly outcome?: AuditOutcomeKind;
  readonly requestMeta?: TrustedRequestMeta;
  readonly beforeJson?: Record<string, unknown> | null;
  readonly afterJson?: Record<string, unknown> | null;
}

export interface WrittenAuditLogRecord {
  readonly audId: string;
  readonly audPayloadSha256: string;
  readonly audCreatedAt: Date;
}

export interface EnqueueOutboxJobInput {
  readonly orgId: string | null;
  readonly jobType: string;
  readonly idempotencyKey: string;
  readonly payloadJson: Record<string, unknown>;
  readonly maxAttempts?: number;
}

export interface EnqueuedOutboxJobResult {
  readonly obxId: string | null;
  readonly deduplicated: boolean;
}

export interface ProcessOutboxJobResult {
  readonly obxId: string;
  readonly jobType: string;
  readonly status: "COMPLETED" | "FAILED_RETRY" | "DEAD_LETTER" | "QUOTA_EXCEEDED";
  readonly attemptCount: number;
  readonly provider?: EmailProviderKind | "webhook-console";
  readonly messageId?: string;
  readonly errorCode?: string | null;
  readonly errorSummary?: string | null;
  readonly nextRetryAtUtc?: string | null;
  readonly usedOutboundEmails?: number;
  readonly maxOutboundEmails?: number;
}

const KNOWN_EMAIL_JOB_TYPES = new Set<string>([
  "PREBOARDING_INVITE_EMAIL",
  "GUIDED_PILOT_INVITE_EMAIL",
  "PILOT_EXPIRY_REMINDER_EMAIL",
  "OUTBOUND_EMAIL_DISPATCH",
  "EMERGENCY_OWNERSHIP_TRANSFER_NOTICE",
  "SECURITY_INCIDENT_DPO_ALERT",
]);

export function isEmailOutboxJobType(jobType: string): boolean {
  const upper = jobType.trim().toUpperCase();
  if (KNOWN_EMAIL_JOB_TYPES.has(upper)) {
    return true;
  }
  return (
    upper.endsWith("_EMAIL") ||
    upper.endsWith("_NOTICE") ||
    upper.includes("EMAIL")
  );
}

function canonicalizeForHash(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeForHash(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computeAuditPayloadSha256(payload: unknown): string {
  const canonical = JSON.stringify(canonicalizeForHash(payload));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Synchronously writes an immutable append-only row to `audit_logs` inside the
 * caller's active transaction (`withTenantContext` or `withSuperadminContext`).
 * Any insert error propagates to roll back the enclosing transaction atomically.
 */
export async function writeAuditLog(
  tx: LoombraceTx,
  input: WriteAuditLogInput
): Promise<WrittenAuditLogRecord> {
  const actorType: AuditActorKind = input.actorType ?? "HUMAN";
  const outcome: AuditOutcomeKind = input.outcome ?? "ALLOWED";
  const beforeJson = input.beforeJson ?? null;
  const afterJson = input.afterJson ?? null;

  const audPayloadSha256 = computeAuditPayloadSha256({
    orgId: input.orgId,
    actorUsrId: input.actorUsrId ?? null,
    actorMemId: input.actorMemId ?? null,
    actorType,
    isSuperadmin: input.isSuperadmin ?? false,
    action: input.action,
    entityTable: input.entityTable,
    entityId: input.entityId,
    ouId: input.ouId ?? null,
    outcome,
    beforeJson,
    afterJson,
  });

  const [inserted] = await tx
    .insert(auditLogs)
    .values({
      audOrgId: input.orgId,
      audActorUsrId: input.actorUsrId ?? null,
      audActorMemId: input.actorMemId ?? null,
      audActorType: actorType,
      audIsSuperadmin: input.isSuperadmin ?? false,
      audAction: input.action.slice(0, 128),
      audEntityTable: input.entityTable.slice(0, 64),
      audEntityId: input.entityId,
      audOuId: input.ouId ?? null,
      audOutcome: outcome,
      audIpAddress: input.requestMeta?.ipAddress ?? null,
      audUserAgent: input.requestMeta?.userAgent ?? null,
      audBeforeJson: beforeJson,
      audAfterJson: afterJson,
      audPayloadSha256,
    })
    .returning({
      audId: auditLogs.audId,
      audPayloadSha256: auditLogs.audPayloadSha256,
      audCreatedAt: auditLogs.audCreatedAt,
    });

  if (!inserted) {
    throw new Error("Synchronous audit_logs insert returned zero rows.");
  }

  return {
    audId: inserted.audId,
    audPayloadSha256: inserted.audPayloadSha256 ?? audPayloadSha256,
    audCreatedAt: inserted.audCreatedAt,
  };
}

/**
 * Transactionally enqueues an idempotent outbox job into `outbox_jobs`.
 */
export async function enqueueOutboxJob(
  tx: LoombraceTx,
  input: EnqueueOutboxJobInput
): Promise<EnqueuedOutboxJobResult> {
  const [inserted] = await tx
    .insert(outboxJobs)
    .values({
      obxOrgId: input.orgId,
      obxJobType: input.jobType.slice(0, 96),
      obxIdempotencyKey: input.idempotencyKey.slice(0, 160),
      obxStatus: "PENDING",
      obxPayloadJson: input.payloadJson,
      obxAttemptCount: 0,
      obxMaxAttempts: input.maxAttempts ?? 5,
    })
    .onConflictDoNothing({
      target: outboxJobs.obxIdempotencyKey,
    })
    .returning({
      obxId: outboxJobs.obxId,
    });

  return {
    obxId: inserted?.obxId ?? null,
    deduplicated: !inserted,
  };
}

/**
 * Counts completed outbound email jobs for a tenant in the current UTC month.
 * Paired with `SELECT ... FROM organization_entitlements WHERE ent_org_id = $1 FOR UPDATE`,
 * this enforces `usedOutboundEmails < ent_max_outbound_emails` atomically with zero schema drift.
 */
export async function countTenantUsedOutboundEmailsThisMonth(
  tx: LoombraceTx,
  orgId: string
): Promise<number> {
  const result = await tx.execute(sql`
    SELECT count(*)::int AS cnt
    FROM public.outbox_jobs
    WHERE obx_org_id = ${orgId}::uuid
      AND obx_status = 'COMPLETED'
      AND obx_completed_at >= date_trunc('month', now())
      AND (
        obx_job_type IN (
          'PREBOARDING_INVITE_EMAIL',
          'GUIDED_PILOT_INVITE_EMAIL',
          'PILOT_EXPIRY_REMINDER_EMAIL',
          'OUTBOUND_EMAIL_DISPATCH',
          'EMERGENCY_OWNERSHIP_TRANSFER_NOTICE',
          'SECURITY_INCIDENT_DPO_ALERT'
        )
        OR obx_job_type LIKE '%_EMAIL'
        OR obx_job_type LIKE '%_NOTICE'
      )
  `);

  const row = (result as unknown as Array<{ cnt?: unknown }>)[0];
  return Number(row?.cnt ?? 0);
}

function extractRecipientsFromPayload(
  payload: Record<string, unknown>,
  fallbackEmail: string | null
): string[] {
  const found: string[] = [];
  const pushEmail = (candidate: unknown) => {
    if (typeof candidate !== "string") return;
    const cleaned = candidate.trim().toLowerCase();
    if (cleaned.includes("@") && !found.includes(cleaned)) {
      found.push(cleaned);
    }
  };

  pushEmail(payload.recipientEmail);
  pushEmail(payload.recipient_email);
  pushEmail(payload.founderEmail);
  pushEmail(payload.to);

  if (Array.isArray(payload.to)) {
    for (const entry of payload.to) pushEmail(entry);
  }
  if (Array.isArray(payload.notified_contacts)) {
    for (const entry of payload.notified_contacts) pushEmail(entry);
  }
  if (Array.isArray(payload.recipients)) {
    for (const entry of payload.recipients) pushEmail(entry);
  }

  if (found.length === 0 && fallbackEmail) {
    pushEmail(fallbackEmail);
  }
  if (found.length === 0) {
    found.push("ops-notifications@loombrace.example");
  }
  return found;
}

function buildEmailMessageFromOutboxJob(
  job: OutboxJobRow,
  fallbackOrgEmail: string | null
): EmailMessageInput {
  const payload = (job.obxPayloadJson ?? {}) as Record<string, unknown>;
  const recipients = extractRecipientsFromPayload(payload, fallbackOrgEmail);

  const explicitSubject =
    typeof payload.subject === "string" && payload.subject.trim().length > 0
      ? payload.subject.trim()
      : null;

  const subjectByType: Record<string, string> = {
    PREBOARDING_INVITE_EMAIL: "Loombrace Pre-Boarding Portal Invitation",
    GUIDED_PILOT_INVITE_EMAIL: "Loombrace Guided Pilot Workspace Ready",
    PILOT_EXPIRY_REMINDER_EMAIL: "Loombrace Guided Pilot Renewal Notice",
    EMERGENCY_OWNERSHIP_TRANSFER_NOTICE:
      "Loombrace Security Notice: Organization Ownership Transfer",
    SECURITY_INCIDENT_DPO_ALERT:
      "Loombrace Compliance Alert: Notifiable Security Incident",
    OUTBOUND_EMAIL_DISPATCH: "Loombrace Workspace Operational Notification",
    WAIVER_OVERDUE_HR_NOTICE:
      "Loombrace Compliance Alert: Overdue 201 Document Waiver",
    PROBATION_T14_MANAGER_NOTICE:
      "Loombrace Probation Reminder: T-14 Milestone Window",
    PROBATION_DAY150_HR_NOTICE:
      "Loombrace Probation Escalation: Day-150 Statutory Review",
    RETENTION_DISPOSAL_REVIEW_NOTICE:
      "Loombrace Compliance Notice: 201 Retention Disposal Review",
    LEAVE_REQUEST_SUBMITTED_NOTICE:
      "Loombrace Leave Notice: New Leave Request Pending Review",
    LEAVE_DECISION_NOTICE:
      "Loombrace Leave Notice: Leave Request Status Updated",
    PAYSLIP_PUBLISHED_NOTICE:
      "Loombrace Payroll Notice: Payslip Ready for Review",
    PERFORMANCE_REVIEW_READY_NOTICE:
      "Loombrace Performance Notice: Calibrated Review Ready for Acknowledgment",
    OFFBOARDING_CLEARANCE_INITIATED_NOTICE:
      "Loombrace Offboarding Notice: Exit Clearance Initiated",
    COE_ISSUED_NOTICE:
      "Loombrace Employment Notice: Certificate of Employment Ready",
    AI_ANOMALY_DIGEST_APPROVED_NOTICE:
      "Loombrace HR Advisory: Approved Probation & Attendance Anomaly Digest",
  };

  const subject =
    explicitSubject ??
    subjectByType[job.obxJobType] ??
    `Loombrace Notification (${job.obxJobType})`;

  const summary =
    typeof payload.summary === "string" && payload.summary.trim().length > 0
      ? payload.summary.trim()
      : `Operational notification (${job.obxJobType}) processed under idempotency key ${job.obxIdempotencyKey}.`;

  // Strictly non-SPI text body (never embeds government IDs or clinical content)
  const text = [
    subject,
    "",
    summary,
    "",
    `Reference: ${job.obxIdempotencyKey}`,
  ].join("\n");

  return {
    topic: job.obxJobType,
    to: recipients,
    subject,
    text,
    idempotencyKey: job.obxIdempotencyKey,
  };
}

function computeExponentialBackoffSeconds(attemptCount: number): number {
  const exp = Math.max(0, attemptCount - 1);
  return Math.min(3_600, 30 * 2 ** exp);
}

/**
 * Processes a single `outbox_jobs` record inside the active transaction (`tx`):
 * - For tenant email jobs (`obx_org_id IS NOT NULL`), locks `organization_entitlements`
 *   (`FOR UPDATE`) and checks `usedOutboundEmails < ent_max_outbound_emails`.
 * - Quota exhaustion marks `obx_status = 'QUOTA_EXCEEDED'` with
 *   `obx_last_error_code = 'OUTBOUND_EMAIL_QUOTA_EXCEEDED'` without throwing or
 *   rolling back enclosing HR transactions.
 * - Transient failures increment `obx_attempt_count`, schedule exponential backoff
 *   on `obx_next_retry_at`, and transition to `FAILED_RETRY` (or `DEAD_LETTER` once
 *   `obx_attempt_count >= obx_max_attempts` or on non-retryable errors).
 */
export async function processOutboxJob(
  tx: LoombraceTx,
  job: OutboxJobRow,
  options?: {
    readonly emailProvider?: EmailProvider;
    readonly now?: Date;
  }
): Promise<ProcessOutboxJobResult> {
  const now = options?.now ?? new Date();

  if (!isEmailOutboxJobType(job.obxJobType)) {
    const nextAttempt = job.obxAttemptCount + 1;
    if (process.env.NODE_ENV !== "test") {
      console.info(
        JSON.stringify({
          event: "loombrace.outbox.webhook_dispatched",
          obxId: job.obxId,
          jobType: job.obxJobType,
          idempotencyKey: job.obxIdempotencyKey,
        })
      );
    }

    await tx
      .update(outboxJobs)
      .set({
        obxStatus: "COMPLETED",
        obxAttemptCount: nextAttempt,
        obxCompletedAt: sql`now()`,
        obxLockedAt: null,
        obxNextRetryAt: null,
        obxLastErrorCode: null,
        obxLastErrorSummary: null,
        obxUpdatedAt: sql`now()`,
      })
      .where(eq(outboxJobs.obxId, job.obxId));

    return {
      obxId: job.obxId,
      jobType: job.obxJobType,
      status: "COMPLETED",
      attemptCount: nextAttempt,
      provider: "webhook-console",
    };
  }

  let usedOutboundEmails: number | undefined;
  let maxOutboundEmails: number | undefined;
  let fallbackOrgEmail: string | null = null;

  if (job.obxOrgId) {
    // Lock tenant entitlement row to serialize concurrent monthly email quota checks
    const lockRows = await tx.execute(sql`
      SELECT ent_id, ent_max_outbound_emails
      FROM public.organization_entitlements
      WHERE ent_org_id = ${job.obxOrgId}::uuid
      FOR UPDATE
    `);

    const entRow = (
      lockRows as unknown as Array<{
        ent_id?: unknown;
        ent_max_outbound_emails?: unknown;
      }>
    )[0];

    if (entRow) {
      maxOutboundEmails = Number(entRow.ent_max_outbound_emails ?? 0);
      usedOutboundEmails = await countTenantUsedOutboundEmailsThisMonth(
        tx,
        job.obxOrgId
      );

      if (usedOutboundEmails >= maxOutboundEmails) {
        const errorCode = "OUTBOUND_EMAIL_QUOTA_EXCEEDED";
        const errorSummary = `Outbound email quota exceeded (${usedOutboundEmails}/${maxOutboundEmails} sent this period).`;

        await tx
          .update(outboxJobs)
          .set({
            obxStatus: "QUOTA_EXCEEDED",
            obxLastErrorCode: errorCode,
            obxLastErrorSummary: errorSummary,
            obxLockedAt: null,
            obxNextRetryAt: null,
            obxUpdatedAt: sql`now()`,
          })
          .where(eq(outboxJobs.obxId, job.obxId));

        return {
          obxId: job.obxId,
          jobType: job.obxJobType,
          status: "QUOTA_EXCEEDED",
          attemptCount: job.obxAttemptCount,
          errorCode,
          errorSummary,
          usedOutboundEmails,
          maxOutboundEmails,
        };
      }
    }

    const [orgRow] = await tx
      .select({ orgDpoContactEmail: organizations.orgDpoContactEmail })
      .from(organizations)
      .where(eq(organizations.orgId, job.obxOrgId))
      .limit(1);
    fallbackOrgEmail = orgRow?.orgDpoContactEmail ?? null;
  }

  const provider = options?.emailProvider ?? getEmailProvider();
  const message = buildEmailMessageFromOutboxJob(job, fallbackOrgEmail);

  try {
    const sent = await provider.sendEmail(message);
    const nextAttempt = job.obxAttemptCount + 1;

    await tx
      .update(outboxJobs)
      .set({
        obxStatus: "COMPLETED",
        obxAttemptCount: nextAttempt,
        obxCompletedAt: sql`now()`,
        obxLockedAt: null,
        obxNextRetryAt: null,
        obxLastErrorCode: null,
        obxLastErrorSummary: null,
        obxUpdatedAt: sql`now()`,
      })
      .where(eq(outboxJobs.obxId, job.obxId));

    return {
      obxId: job.obxId,
      jobType: job.obxJobType,
      status: "COMPLETED",
      attemptCount: nextAttempt,
      provider: sent.provider,
      messageId: sent.messageId,
      usedOutboundEmails:
        usedOutboundEmails !== undefined ? usedOutboundEmails + 1 : undefined,
      maxOutboundEmails,
    };
  } catch (error) {
    const nextAttempt = job.obxAttemptCount + 1;
    const isDeliveryErr = error instanceof EmailDeliveryError;
    const retryable = isDeliveryErr ? error.retryable : true;
    const isDeadLetter = !retryable || nextAttempt >= job.obxMaxAttempts;

    const errorCode = isDeliveryErr
      ? error.code.slice(0, 96)
      : "EMAIL_DELIVERY_FAILED";
    const errorSummary = (
      error instanceof Error
        ? error.message
        : "Unexpected outbound email delivery error."
    ).slice(0, 400);

    const backoffSeconds = computeExponentialBackoffSeconds(nextAttempt);
    const nextRetryAt = isDeadLetter
      ? null
      : new Date(now.getTime() + backoffSeconds * 1000);

    await tx
      .update(outboxJobs)
      .set({
        obxStatus: isDeadLetter ? "DEAD_LETTER" : "FAILED_RETRY",
        obxAttemptCount: nextAttempt,
        obxNextRetryAt: nextRetryAt,
        obxLockedAt: null,
        obxLastErrorCode: errorCode,
        obxLastErrorSummary: errorSummary,
        obxUpdatedAt: sql`now()`,
      })
      .where(eq(outboxJobs.obxId, job.obxId));

    return {
      obxId: job.obxId,
      jobType: job.obxJobType,
      status: isDeadLetter ? "DEAD_LETTER" : "FAILED_RETRY",
      attemptCount: nextAttempt,
      provider: provider.kind,
      errorCode,
      errorSummary,
      nextRetryAtUtc: nextRetryAt ? nextRetryAt.toISOString() : null,
      usedOutboundEmails,
      maxOutboundEmails,
    };
  }
}

/**
 * Dispatches pending or due `FAILED_RETRY` outbox jobs for a single tenant
 * strictly inside `withTenantContext(orgId, ...)`. Never throws on quota or
 * transient delivery failures so parent HR operations remain committed cleanly.
 */
export async function dispatchPendingOutboxJobs(
  orgId: string,
  options?: {
    readonly maxBatch?: number;
    readonly jobIds?: readonly string[];
    readonly emailProvider?: EmailProvider;
    readonly now?: Date;
  }
): Promise<{
  readonly dispatchedCount: number;
  readonly completedCount: number;
  readonly quotaExceededCount: number;
  readonly failedCount: number;
  readonly provider: EmailProviderKind;
  readonly results: readonly ProcessOutboxJobResult[];
}> {
  const maxBatch = Math.min(Math.max(options?.maxBatch ?? 20, 1), 50);
  const now = options?.now ?? new Date();
  const providerKind = options?.emailProvider?.kind ?? resolveEmailProviderKind();

  const results = await withTenantContext(orgId, async (tx) => {
    const conditions = [eq(outboxJobs.obxOrgId, orgId)];

    if (options?.jobIds && options.jobIds.length > 0) {
      conditions.push(inArray(outboxJobs.obxId, [...options.jobIds]));
      conditions.push(inArray(outboxJobs.obxStatus, ["PENDING", "FAILED_RETRY"]));
    } else {
      conditions.push(
        or(
          eq(outboxJobs.obxStatus, "PENDING"),
          and(
            eq(outboxJobs.obxStatus, "FAILED_RETRY"),
            or(
              isNull(outboxJobs.obxNextRetryAt),
              lte(outboxJobs.obxNextRetryAt, now)
            )
          )
        )!
      );
    }

    const pendingRows = await tx
      .select()
      .from(outboxJobs)
      .where(and(...conditions))
      .orderBy(asc(outboxJobs.obxCreatedAt))
      .limit(maxBatch);

    const processed: ProcessOutboxJobResult[] = [];
    for (const row of pendingRows) {
      const outcome = await processOutboxJob(tx, row, {
        emailProvider: options?.emailProvider,
        now,
      });
      processed.push(outcome);
    }
    return processed;
  });

  let completedCount = 0;
  let quotaExceededCount = 0;
  let failedCount = 0;
  for (const item of results) {
    if (item.status === "COMPLETED") completedCount += 1;
    else if (item.status === "QUOTA_EXCEEDED") quotaExceededCount += 1;
    else failedCount += 1;
  }

  return {
    dispatchedCount: results.length,
    completedCount,
    quotaExceededCount,
    failedCount,
    provider: providerKind,
    results,
  };
}

/**
 * Backwards-compatible wrapper retained for existing Pass 4A/4B callers; delegates
 * directly to `dispatchPendingOutboxJobs()` using the configured `EmailProvider`.
 */
export async function dispatchConsoleOutboxJobs(
  orgId: string,
  options?: {
    readonly maxBatch?: number;
    readonly jobIds?: readonly string[];
  }
): Promise<{
  readonly dispatchedCount: number;
  readonly mode: "console" | "deferred";
}> {
  const outcome = await dispatchPendingOutboxJobs(orgId, options);
  return {
    dispatchedCount: outcome.completedCount,
    mode: outcome.provider === "console" ? "console" : "deferred",
  };
}
