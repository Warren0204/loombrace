import { sql } from "drizzle-orm";
import { getDb, type LoombraceTx } from "./index";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidUuid(value: string, label: string): string {
  const trimmed = value.trim();
  if (!UUID_PATTERN.test(trimmed)) {
    throw new Error(`Invalid UUID provided for ${label}.`);
  }
  return trimmed;
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to the least-privileged
 * `loombrace_app` role with strict tenant RLS isolation (`app.bypass_rls = 'off'`
 * and `app.organization_id = orgId`).
 *
 * PostgreSQL automatically reverts transaction-local `SET LOCAL ROLE` and
 * `set_config(..., true)` settings upon commit or rollback.
 */
export async function withTenantContext<T>(
  orgId: string,
  fn: (tx: LoombraceTx) => Promise<T>
): Promise<T> {
  const validatedOrgId = assertValidUuid(orgId, "orgId");

  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE loombrace_app`);
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'off', true)`);
    await tx.execute(
      sql`SELECT set_config('app.organization_id', ${validatedOrgId}, true)`
    );
    return fn(tx);
  });
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to `loombrace_app`
 * with explicit Platform Superadmin RLS bypass (`app.bypass_rls = 'on'`) and
 * actor attribution (`app.actor_usr_id = superadminUsrId`).
 *
 * Caller must verify Platform Superadmin identity and AAL2 MFA prior to entry.
 */
export async function withSuperadminContext<T>(
  superadminUsrId: string,
  fn: (tx: LoombraceTx) => Promise<T>
): Promise<T> {
  const validatedActorId = assertValidUuid(superadminUsrId, "superadminUsrId");

  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE loombrace_app`);
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);
    await tx.execute(
      sql`SELECT set_config('app.actor_usr_id', ${validatedActorId}, true)`
    );
    return fn(tx);
  });
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to the least-privileged
 * `loombrace_app` role for secret-authenticated internal system cron workers
 * (no human user session). Clears transaction-local `app.organization_id` and
 * `app.actor_usr_id` while enabling `app.bypass_rls = 'on'` strictly for
 * cross-tenant discovery and expired-archive TTL cleanup.
 *
 * Per-tenant operational reads, enqueues, and dispatches MUST run inside
 * `withTenantContext(orgId, ...)`.
 */
export async function withSystemCronContext<T>(
  fn: (tx: LoombraceTx) => Promise<T>
): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE loombrace_app`);
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);
    await tx.execute(sql`SELECT set_config('app.organization_id', '', true)`);
    await tx.execute(sql`SELECT set_config('app.actor_usr_id', '', true)`);
    return fn(tx);
  });
}

/**
 * Executes a strictly READ-ONLY pre-tenant lookup transaction under the
 * least-privileged `loombrace_app` role using the exact `app.bypass_rls = 'on'`
 * setting honored by `tenantIsolationPolicy`.
 *
 * `SET LOCAL TRANSACTION READ ONLY` runs as the very first statement so
 * PostgreSQL mathematically rejects any accidental INSERT/UPDATE/DELETE during
 * SCIM bearer token resolution, SSO domain discovery, or `/sign-in/email`
 * SSO-only enforcement checks.
 *
 * All subsequent tenant reads, mutations, seat-cap checks, and `audit_logs`
 * inserts MUST execute inside `withTenantContext(orgId, ...)`.
 */
export async function withPreTenantLookupContext<T>(
  fn: (tx: LoombraceTx) => Promise<T>
): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL TRANSACTION READ ONLY`);
    await tx.execute(sql`SET LOCAL ROLE loombrace_app`);
    await tx.execute(sql`SELECT set_config('app.bypass_rls', 'on', true)`);
    await tx.execute(sql`SELECT set_config('app.organization_id', '', true)`);
    await tx.execute(sql`SELECT set_config('app.actor_usr_id', '', true)`);
    return fn(tx);
  });
}
