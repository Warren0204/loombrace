import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { LoombraceTx } from "@/db";
import { auditLogs, outboxJobs } from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import type { TrustedRequestMeta } from "@/modules/shared/http";

export type AuditActorKind = "HUMAN" | "SYSTEM" | "AI_ASSISTED";
export type AuditOutcomeKind = "ALLOWED" | "BLOCKED" | "ALERT";

export interface WriteAuditLogInput {
  readonly orgId: string;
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
  readonly orgId: string;
  readonly jobType: string;
  readonly idempotencyKey: string;
  readonly payloadJson: Record<string, unknown>;
  readonly maxAttempts?: number;
}

export interface EnqueuedOutboxJobResult {
  readonly obxId: string | null;
  readonly deduplicated: boolean;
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
 * caller's active `withTenantContext()` transaction. Any insert error propagates
 * to roll back the enclosing business transaction atomically.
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

function isConsoleOutboxMode(): boolean {
  const emailProvider = (process.env.EMAIL_PROVIDER ?? "console")
    .trim()
    .toLowerCase();
  if (emailProvider === "console") {
    return true;
  }
  return (
    process.env.NODE_ENV !== "production" &&
    !(process.env.RESEND_API_KEY?.trim())
  );
}

/**
 * Console-mode outbox dispatcher (`EMAIL_PROVIDER="console"` or local dev).
 *
 * Claims `PENDING` rows strictly inside `withTenantContext(orgId, ...)`, logs a
 * zero-PII structured operational line, and transitions rows to `COMPLETED`
 * without making live outbound network calls to `.example` endpoints.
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
  if (!isConsoleOutboxMode()) {
    return { dispatchedCount: 0, mode: "deferred" };
  }

  const maxBatch = Math.min(Math.max(options?.maxBatch ?? 20, 1), 50);

  const dispatchedCount = await withTenantContext(orgId, async (tx) => {
    const conditions = [
      eq(outboxJobs.obxOrgId, orgId),
      eq(outboxJobs.obxStatus, "PENDING"),
    ];

    if (options?.jobIds && options.jobIds.length > 0) {
      conditions.push(inArray(outboxJobs.obxId, [...options.jobIds]));
    }

    const pendingRows = await tx
      .select({
        obxId: outboxJobs.obxId,
        obxJobType: outboxJobs.obxJobType,
        obxIdempotencyKey: outboxJobs.obxIdempotencyKey,
        obxAttemptCount: outboxJobs.obxAttemptCount,
      })
      .from(outboxJobs)
      .where(and(...conditions))
      .orderBy(asc(outboxJobs.obxCreatedAt))
      .limit(maxBatch);

    for (const row of pendingRows) {
      if (process.env.NODE_ENV !== "test") {
        console.info(
          `[Loombrace Outbox][console] dispatched job=${row.obxId} type=${row.obxJobType} key=${row.obxIdempotencyKey}`
        );
      }

      await tx
        .update(outboxJobs)
        .set({
          obxStatus: "COMPLETED",
          obxAttemptCount: row.obxAttemptCount + 1,
          obxCompletedAt: sql`now()`,
          obxUpdatedAt: sql`now()`,
        })
        .where(eq(outboxJobs.obxId, row.obxId));
    }

    return pendingRows.length;
  });

  return {
    dispatchedCount,
    mode: "console",
  };
}
