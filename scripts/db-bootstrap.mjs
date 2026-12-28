#!/usr/bin/env node
/**
 * Loombrace Windows/Neon-Compatible PostgreSQL Bootstrap & RLS Verification Script.
 *
 * Modes:
 *   --apply       Applies init-roles.sql, Drizzle migrations, 0001_rls_force_and_triggers.sql,
 *                 and runs the full security verification suite.
 *   --verify-only Runs the read-only + rolled-back transaction RLS verification suite.
 *
 * Zero native `psql` dependency; never prints DATABASE_URL or credentials.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const GLOBAL_AUTH_TABLES = [
  "users",
  "sessions",
  "accounts",
  "verifications",
  "two_factors",
  "passkeys",
];

const TENANT_RLS_TABLES = [
  "organizations",
  "organization_domains",
  "organization_entitlements",
  "subscriptions",
  "org_units",
  "permission_groups",
  "organization_memberships",
  "membership_group_scopes",
  "employees",
  "it_provisioning_tickets",
  "document_templates",
  "employee_documents",
  "esign_envelopes",
  "shift_policies",
  "shift_schedules",
  "attendance_logs",
  "break_logs",
  "probation_templates",
  "probation_plans",
  "employee_evaluations",
  "security_incidents",
  "audit_logs",
  "outbox_jobs",
  "leave_policies",
  "leave_balances",
  "leave_requests",
  "leave_ledger_entries",
  "employee_compensation",
  "payroll_periods",
  "payroll_items",
  "payroll_adjustments",
  "performance_cycles",
  "performance_goals",
  "performance_reviews",
  "it_assets",
  "offboarding_cases",
  "offboarding_clearances",
  "identity_providers",
  "scim_tokens",
  "scim_directory_links",
  "ai_pia_attestations",
  "ai_document_prechecks",
  "ai_guardrail_explanations",
  "ai_anomaly_digests",
  "ai_handbook_documents",
  "ai_handbook_chunks",
  "ai_handbook_queries",
];

const ALL_EXPECTED_TABLES = [...GLOBAL_AUTH_TABLES, ...TENANT_RLS_TABLES];

const EXPECTED_TRIGGERS = [
  "trg_audit_logs_immutable",
  "trg_probation_criteria_lock",
  "trg_protect_last_org_owner",
  "trg_leave_ledger_immutable",
  "trg_payroll_items_finalized_immutable",
  "trg_performance_reviews_locked_immutable",
  "trg_offboarding_cases_completed_immutable",
  "trg_idp_verified_domain_guard",
  "trg_scim_tokens_hash_immutable",
  "trg_ai_pia_attestations_immutable",
  "trg_ai_document_prechecks_guard",
  "trg_ai_guardrail_explanations_guard",
  "trg_ai_anomaly_digests_guard",
  "trg_ai_handbook_documents_guard",
  "trg_ai_handbook_chunks_immutable",
  "trg_ai_handbook_queries_guard",
];

function redactConnectionStrings(text) {
  return String(text ?? "").replace(
    /postgres(?:ql)?:\/\/[^\s'"]+/gi,
    "postgresql://[REDACTED]"
  );
}

function requiresTls(connectionUrl) {
  try {
    const parsed = new URL(connectionUrl);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    return (
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full"
    );
  } catch {
    return /sslmode=(?:require|verify-ca|verify-full)/i.test(connectionUrl);
  }
}

function describeDatabaseHost(connectionUrl) {
  try {
    const parsed = new URL(connectionUrl);
    const dbName = parsed.pathname.replace(/^\//, "") || "(default)";
    return `${parsed.hostname}/${dbName}`;
  } catch {
    return "(configured database)";
  }
}

async function verifyDatabase(sql) {
  const failures = [];

  // 1. Assert loombrace_app role exists with rolbypassrls = false, rolsuper = false, rolcanlogin = false
  const roleRows = await sql`
    SELECT rolname, rolbypassrls, rolsuper, rolcanlogin
    FROM pg_roles
    WHERE rolname = 'loombrace_app'
  `;
  if (roleRows.length !== 1) {
    failures.push("Role 'loombrace_app' does not exist in pg_roles.");
  } else {
    const role = roleRows[0];
    if (role.rolbypassrls !== false) {
      failures.push(
        `Role 'loombrace_app' has rolbypassrls=${String(role.rolbypassrls)} (expected false).`
      );
    }
    if (role.rolsuper !== false) {
      failures.push(
        `Role 'loombrace_app' has rolsuper=${String(role.rolsuper)} (expected false).`
      );
    }
    if (role.rolcanlogin !== false) {
      failures.push(
        `Role 'loombrace_app' has rolcanlogin=${String(role.rolcanlogin)} (expected false).`
      );
    }
  }

  // 2. Assert all 29 expected tables exist in public
  const tableRows = await sql`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
  `;
  const existingTables = new Set(tableRows.map((row) => row.table_name));
  const missingTables = ALL_EXPECTED_TABLES.filter(
    (name) => !existingTables.has(name)
  );
  if (missingTables.length > 0) {
    failures.push(
      `Missing expected public tables (${missingTables.length}): ${missingTables.join(", ")}`
    );
  }

  // 3. Assert all 23 tenant tables have relrowsecurity = true AND relforcerowsecurity = true
  //    and the 6 global Better Auth tables remain outside RLS.
  const rlsRows = await sql`
    SELECT c.relname AS table_name, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
  `;
  const rlsByTable = new Map(rlsRows.map((row) => [row.table_name, row]));

  const badRlsTenantTables = [];
  for (const tableName of TENANT_RLS_TABLES) {
    const entry = rlsByTable.get(tableName);
    if (!entry || entry.relrowsecurity !== true || entry.relforcerowsecurity !== true) {
      badRlsTenantTables.push(tableName);
    }
  }
  if (badRlsTenantTables.length > 0) {
    failures.push(
      `Tenant tables missing ENABLE+FORCE RLS (${badRlsTenantTables.length}): ${badRlsTenantTables.join(", ")}`
    );
  }

  const unexpectedRlsGlobalTables = GLOBAL_AUTH_TABLES.filter((tableName) => {
    const entry = rlsByTable.get(tableName);
    return entry && (entry.relrowsecurity === true || entry.relforcerowsecurity === true);
  });
  if (unexpectedRlsGlobalTables.length > 0) {
    failures.push(
      `Global Better Auth tables unexpectedly have RLS enabled: ${unexpectedRlsGlobalTables.join(", ")}`
    );
  }

  // 4. Assert all 11 security/continuity triggers exist and are active (tgenabled = 'O')
  const triggerRows = await sql`
    SELECT t.tgname AS trigger_name, t.tgenabled
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND NOT t.tgisinternal
  `;
  const triggerEnabledByName = new Map(
    triggerRows.map((row) => [row.trigger_name, row.tgenabled])
  );
  const missingTriggers = EXPECTED_TRIGGERS.filter(
    (name) => !triggerEnabledByName.has(name)
  );
  if (missingTriggers.length > 0) {
    failures.push(`Missing triggers: ${missingTriggers.join(", ")}`);
  }
  const disabledTriggers = EXPECTED_TRIGGERS.filter(
    (name) =>
      triggerEnabledByName.has(name) && triggerEnabledByName.get(name) !== "O"
  );
  if (disabledTriggers.length > 0) {
    failures.push(
      `Triggers not in active 'O' state: ${disabledTriggers.map((n) => `${n}=${String(triggerEnabledByName.get(n))}`).join(", ")}`
    );
  }

  // 5. Assert append-only & no-DELETE privilege revokes
  const appendOnlyTables = [
    "public.audit_logs",
    "public.leave_ledger_entries",
    "public.ai_handbook_chunks",
  ];
  for (const tableRef of appendOnlyTables) {
    const privRows = await sql`
      SELECT
        has_table_privilege('loombrace_app', ${tableRef}, 'SELECT') AS can_select,
        has_table_privilege('loombrace_app', ${tableRef}, 'INSERT') AS can_insert,
        has_table_privilege('loombrace_app', ${tableRef}, 'UPDATE') AS can_update,
        has_table_privilege('loombrace_app', ${tableRef}, 'DELETE') AS can_delete
    `;
    const priv = privRows[0];
    if (
      !priv ||
      priv.can_select !== true ||
      priv.can_insert !== true ||
      priv.can_update !== false ||
      priv.can_delete !== false
    ) {
      failures.push(
        `Unexpected loombrace_app privileges on ${tableRef}: SELECT=${String(priv?.can_select)}, INSERT=${String(priv?.can_insert)}, UPDATE=${String(priv?.can_update)}, DELETE=${String(priv?.can_delete)}`
      );
    }
  }

  const noDeleteAiTables = [
    "public.ai_pia_attestations",
    "public.ai_document_prechecks",
    "public.ai_guardrail_explanations",
    "public.ai_anomaly_digests",
    "public.ai_handbook_documents",
    "public.ai_handbook_queries",
  ];
  for (const tableRef of noDeleteAiTables) {
    const privRows = await sql`
      SELECT
        has_table_privilege('loombrace_app', ${tableRef}, 'SELECT') AS can_select,
        has_table_privilege('loombrace_app', ${tableRef}, 'INSERT') AS can_insert,
        has_table_privilege('loombrace_app', ${tableRef}, 'UPDATE') AS can_update,
        has_table_privilege('loombrace_app', ${tableRef}, 'DELETE') AS can_delete
    `;
    const priv = privRows[0];
    if (
      !priv ||
      priv.can_select !== true ||
      priv.can_insert !== true ||
      priv.can_update !== true ||
      priv.can_delete !== false
    ) {
      failures.push(
        `Unexpected loombrace_app privileges on ${tableRef}: SELECT=${String(priv?.can_select)}, INSERT=${String(priv?.can_insert)}, UPDATE=${String(priv?.can_update)}, DELETE=${String(priv?.can_delete)}`
      );
    }
  }

  // 6. Assert SET LOCAL ROLE loombrace_app + nil tenant UUID returns 0 rows (default-deny)
  const ROLLBACK_SENTINEL = Symbol("rls-probe-rollback");
  let observedOrgRows = -1;
  let observedLeaveRows = -1;
  let observedPayrollRows = -1;
  let observedPerformanceRows = -1;
  let observedOffboardingRows = -1;
  let observedSsoScimRows = -1;
  let observedAiGovernanceRows = -1;
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe("SET LOCAL ROLE loombrace_app");
      await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
      await tx`SELECT set_config('app.organization_id', '00000000-0000-0000-0000-000000000000', true)`;
      const countRows = await tx`
        SELECT count(*)::int AS cnt
        FROM public.organizations
      `;
      observedOrgRows = Number(countRows[0]?.cnt ?? -1);

      const leaveCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.leave_policies) +
          (SELECT count(*)::int FROM public.leave_balances) +
          (SELECT count(*)::int FROM public.leave_requests) +
          (SELECT count(*)::int FROM public.leave_ledger_entries) AS cnt
      `;
      observedLeaveRows = Number(leaveCountRows[0]?.cnt ?? -1);

      const payrollCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.employee_compensation) +
          (SELECT count(*)::int FROM public.payroll_periods) +
          (SELECT count(*)::int FROM public.payroll_items) +
          (SELECT count(*)::int FROM public.payroll_adjustments) AS cnt
      `;
      observedPayrollRows = Number(payrollCountRows[0]?.cnt ?? -1);

      const performanceCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.performance_cycles) +
          (SELECT count(*)::int FROM public.performance_goals) +
          (SELECT count(*)::int FROM public.performance_reviews) AS cnt
      `;
      observedPerformanceRows = Number(performanceCountRows[0]?.cnt ?? -1);

      const offboardingCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.it_assets) +
          (SELECT count(*)::int FROM public.offboarding_cases) +
          (SELECT count(*)::int FROM public.offboarding_clearances) AS cnt
      `;
      observedOffboardingRows = Number(offboardingCountRows[0]?.cnt ?? -1);

      const ssoScimCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.identity_providers) +
          (SELECT count(*)::int FROM public.scim_tokens) +
          (SELECT count(*)::int FROM public.scim_directory_links) AS cnt
      `;
      observedSsoScimRows = Number(ssoScimCountRows[0]?.cnt ?? -1);

      const aiGovCountRows = await tx`
        SELECT
          (SELECT count(*)::int FROM public.ai_pia_attestations) +
          (SELECT count(*)::int FROM public.ai_document_prechecks) +
          (SELECT count(*)::int FROM public.ai_guardrail_explanations) +
          (SELECT count(*)::int FROM public.ai_anomaly_digests) +
          (SELECT count(*)::int FROM public.ai_handbook_documents) +
          (SELECT count(*)::int FROM public.ai_handbook_chunks) +
          (SELECT count(*)::int FROM public.ai_handbook_queries) AS cnt
      `;
      observedAiGovernanceRows = Number(aiGovCountRows[0]?.cnt ?? -1);
      throw ROLLBACK_SENTINEL;
    });
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) {
      failures.push(
        `SET LOCAL ROLE loombrace_app default-deny probe failed: ${redactConnectionStrings(err?.message ?? err)}`
      );
    }
  }

  if (observedOrgRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.organizations returned ${observedOrgRows} rows (expected 0).`
    );
  }
  if (observedLeaveRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.leave_* tables returned ${observedLeaveRows} rows (expected 0).`
    );
  }
  if (observedPayrollRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.payroll_* / employee_compensation tables returned ${observedPayrollRows} rows (expected 0).`
    );
  }
  if (observedPerformanceRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.performance_* tables returned ${observedPerformanceRows} rows (expected 0).`
    );
  }
  if (observedOffboardingRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.it_assets / offboarding_* tables returned ${observedOffboardingRows} rows (expected 0).`
    );
  }
  if (observedSsoScimRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.identity_providers / scim_* tables returned ${observedSsoScimRows} rows (expected 0).`
    );
  }
  if (observedAiGovernanceRows !== 0) {
    failures.push(
      `Default-deny RLS probe on public.ai_pia_attestations / ai_document_prechecks / ai_guardrail_explanations / ai_anomaly_digests tables returned ${observedAiGovernanceRows} rows (expected 0).`
    );
  }

  if (failures.length > 0) {
    process.stderr.write("RLS verification FAILED:\n");
    for (const msg of failures) {
      process.stderr.write(`  - ${msg}\n`);
    }
    process.exitCode = 1;
    return false;
  }

  process.stdout.write(
    [
      "RLS verification PASSED:",
      "  - Role loombrace_app: rolbypassrls=false, rolsuper=false, rolcanlogin=false",
      `  - Public tables verified: ${ALL_EXPECTED_TABLES.length}/${ALL_EXPECTED_TABLES.length} present`,
      `  - Tenant FORCE RLS verified: ${TENANT_RLS_TABLES.length}/${TENANT_RLS_TABLES.length} enabled+forced (${GLOBAL_AUTH_TABLES.length}/${GLOBAL_AUTH_TABLES.length} global auth tables excluded)`,
      `  - Triggers verified (${EXPECTED_TRIGGERS.length}/${EXPECTED_TRIGGERS.length} tgenabled='O'): ${EXPECTED_TRIGGERS.join(", ")}`,
      "  - Append-only audit_logs, leave_ledger_entries & ai_handbook_chunks privileges: SELECT=true, INSERT=true, UPDATE=false, DELETE=false",
      "  - No-DELETE AI governance tables (ai_pia_attestations, ai_document_prechecks, ai_guardrail_explanations, ai_anomaly_digests, ai_handbook_documents, ai_handbook_queries): SELECT=true, INSERT=true, UPDATE=true, DELETE=false",
      "  - Default-deny probe (SET LOCAL ROLE loombrace_app + nil org UUID): 0 rows from public.organizations, public.leave_*, payroll, performance, offboarding/asset, SSO/SCIM, & AI governance tables",
    ].join("\n") + "\n"
  );
  return true;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const applyMode = args.has("--apply");
  const verifyOnlyMode = args.has("--verify-only");

  if ((applyMode && verifyOnlyMode) || (!applyMode && !verifyOnlyMode)) {
    process.stderr.write(
      "Usage: node scripts/db-bootstrap.mjs <--apply | --verify-only>\n"
    );
    process.exit(1);
  }

  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    process.stderr.write(
      "Error: DATABASE_URL is not set. Configure DATABASE_URL in .env.local or your environment.\n"
    );
    process.exit(1);
  }

  const tlsEnabled = requiresTls(databaseUrl);
  const targetLabel = describeDatabaseHost(databaseUrl);

  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: tlsEnabled ? "require" : undefined,
    onnotice: () => {
      // Suppress verbose Postgres NOTICE messages during idempotent DDL runs
    },
  });

  try {
    process.stdout.write(
      `Connected target: ${targetLabel} (TLS=${tlsEnabled ? "require" : "disabled"})\n`
    );

    if (applyMode) {
      const initRolesPath = path.resolve("docker/postgres/init-roles.sql");
      const rlsTriggersPath = path.resolve("drizzle/0001_rls_force_and_triggers.sql");
      const leaveRlsForcePath = path.resolve("drizzle/0003_leave_rls_force.sql");
      const payrollRlsForcePath = path.resolve("drizzle/0004_payroll_rls_force.sql");
      const performanceRlsForcePath = path.resolve("drizzle/0005_performance_rls_force.sql");
      const offboardingRlsForcePath = path.resolve("drizzle/0006_offboarding_rls_force.sql");
      const ssoScimRlsForcePath = path.resolve("drizzle/0007_sso_scim_rls_force.sql");
      const aiGovernanceRlsForcePath = path.resolve("drizzle/0008_ai_governance_rls_force.sql");
      const aiExplainerRlsForcePath = path.resolve("drizzle/0009_ai_explainer_rls_force.sql");
      const aiAnomalyDigestsRlsForcePath = path.resolve("drizzle/0010_ai_anomaly_digests_rls_force.sql");
      const aiHandbookRagRlsForcePath = path.resolve("drizzle/0011_ai_handbook_rag_rls_force.sql");
      const migrationsFolder = path.resolve("drizzle");

      process.stdout.write("1/13 Applying docker/postgres/init-roles.sql...\n");
      const initRolesSql = readFileSync(initRolesPath, "utf8");
      await sql.unsafe(initRolesSql);

      process.stdout.write("2/13 Running Drizzle migrations from ./drizzle...\n");
      const migrationDb = drizzle(sql);
      await migrate(migrationDb, { migrationsFolder });

      process.stdout.write(
        "3/13 Applying drizzle/0001_rls_force_and_triggers.sql...\n"
      );
      const rlsTriggersSql = readFileSync(rlsTriggersPath, "utf8");
      await sql.unsafe(rlsTriggersSql);

      process.stdout.write(
        "4/13 Applying drizzle/0003_leave_rls_force.sql...\n"
      );
      const leaveRlsForceSql = readFileSync(leaveRlsForcePath, "utf8");
      await sql.unsafe(leaveRlsForceSql);

      process.stdout.write(
        "5/13 Applying drizzle/0004_payroll_rls_force.sql...\n"
      );
      const payrollRlsForceSql = readFileSync(payrollRlsForcePath, "utf8");
      await sql.unsafe(payrollRlsForceSql);

      process.stdout.write(
        "6/13 Applying drizzle/0005_performance_rls_force.sql...\n"
      );
      const performanceRlsForceSql = readFileSync(performanceRlsForcePath, "utf8");
      await sql.unsafe(performanceRlsForceSql);

      process.stdout.write(
        "7/13 Applying drizzle/0006_offboarding_rls_force.sql...\n"
      );
      const offboardingRlsForceSql = readFileSync(offboardingRlsForcePath, "utf8");
      await sql.unsafe(offboardingRlsForceSql);

      process.stdout.write(
        "8/13 Applying drizzle/0007_sso_scim_rls_force.sql...\n"
      );
      const ssoScimRlsForceSql = readFileSync(ssoScimRlsForcePath, "utf8");
      await sql.unsafe(ssoScimRlsForceSql);

      process.stdout.write(
        "9/13 Applying drizzle/0008_ai_governance_rls_force.sql...\n"
      );
      const aiGovernanceRlsForceSql = readFileSync(aiGovernanceRlsForcePath, "utf8");
      await sql.unsafe(aiGovernanceRlsForceSql);

      process.stdout.write(
        "10/13 Applying drizzle/0009_ai_explainer_rls_force.sql...\n"
      );
      const aiExplainerRlsForceSql = readFileSync(aiExplainerRlsForcePath, "utf8");
      await sql.unsafe(aiExplainerRlsForceSql);

      process.stdout.write(
        "11/13 Applying drizzle/0010_ai_anomaly_digests_rls_force.sql...\n"
      );
      const aiAnomalyDigestsRlsForceSql = readFileSync(aiAnomalyDigestsRlsForcePath, "utf8");
      await sql.unsafe(aiAnomalyDigestsRlsForceSql);

      process.stdout.write(
        "12/13 Applying drizzle/0011_ai_handbook_rag_rls_force.sql...\n"
      );
      const aiHandbookRagRlsForceSql = readFileSync(aiHandbookRagRlsForcePath, "utf8");
      await sql.unsafe(aiHandbookRagRlsForceSql);

      process.stdout.write(
        `13/13 Verifying roles, ${ALL_EXPECTED_TABLES.length} tables, ${TENANT_RLS_TABLES.length} FORCE RLS flags, ${EXPECTED_TRIGGERS.length} triggers, and default-deny probes...\n`
      );
    }

    await verifyDatabase(sql);
  } catch (err) {
    process.stderr.write(
      `Database bootstrap error: ${redactConnectionStrings(err?.message ?? err)}\n`
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
