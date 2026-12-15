#!/usr/bin/env node
/**
 * Loombrace Idempotent Local/Dev Role Seed Script (`pnpm db:seed-dev`).
 *
 * Seeds `CebuWave Operations Inc.` (`cebuwave`), 3 organization units,
 * 5 built-in permission groups (ranks 100/80/70/50/20), and 7 test accounts
 * covering every Loombrace role using Better Auth's native Scrypt password
 * hashing and XChaCha20-Poly1305 TOTP secret encryption.
 *
 * Safety:
 * - Refuses to run when `NODE_ENV === "production"`.
 * - Never prints `DATABASE_URL`, `BETTER_AUTH_SECRET`, or raw credentials from `.env.local`.
 */

import { existsSync } from "node:fs";
import process from "node:process";
import { hashPassword, symmetricEncrypt } from "better-auth/crypto";
import postgres from "postgres";

const DEV_PASSPHRASE = "loombrace dev test pass";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const SELF_SERVICE_CAPABILITIES = [
  "self.workspace.view",
  "self.attendance.punch",
  "self.presence.view_ou",
  "self.dtr.request_correction",
  "self.vault.view_own",
  "self.probation.acknowledge",
];

const PERMISSION_GROUP_SEEDS = [
  {
    id: "11111111-1111-4111-8111-000000000101",
    code: "ORG_OWNER",
    name: "Organization Owner",
    description:
      "Full organization governance, continuity protection, DNS domain lock, billing entitlements, and tenant-wide oversight.",
    rank: 100,
    capabilities: [
      "dashboard.overview.view",
      "org.units.manage",
      "governance.groups.manage",
      "governance.owners.manage",
      "governance.scopes.delegate",
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "operations.policy.manage",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.templates.manage",
      "probation.outcome.commit",
      "compliance.audit.view",
      "compliance.incidents.manage",
      "compliance.asir.export",
      "compliance.ai_governance.manage",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000102",
    code: "PEOPLE_ADMIN",
    name: "Global People Admin",
    description:
      "Tenant-wide HR & DPO administration covering 201 vault governance, PEME isolation, onboarding, OU management, and scoped HRBP delegation.",
    rank: 80,
    capabilities: [
      "dashboard.overview.view",
      "org.units.manage",
      "governance.groups.manage",
      "governance.scopes.delegate",
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "operations.policy.manage",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.templates.manage",
      "probation.outcome.commit",
      "compliance.audit.view",
      "compliance.incidents.manage",
      "compliance.asir.export",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000103",
    code: "PEOPLE_ADMIN_SCOPED",
    name: "Scoped People Admin (HRBP)",
    description:
      "OU-scoped HR Business Partner limited strictly to assigned organization units for 201 vault, PEME, onboarding, roster, and OU attendance.",
    rank: 70,
    capabilities: [
      "roster.staff.manage",
      "roster.csv.import",
      "offboarding.revoke.execute",
      "operations.floor.view",
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "attendance.shortened_meal.authorize",
      "onboarding.desk.manage",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      "probation.outcome.finalize",
      "probation.oversight.view",
      "probation.outcome.commit",
      "vault.documents.verify",
      "vault.health_peme.read",
      "vault.retention.manage",
      "vault.disposal.execute",
      "vault.enf.archive",
      "vault.dole_packet.export",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000104",
    code: "PEOPLE_MANAGER",
    name: "People Manager",
    description:
      "Direct and indirect reporting-line supervision for shift coverage, live break alerts, non-SPI readiness, and probation recommendations.",
    rank: 50,
    capabilities: [
      "team.floor.view",
      "attendance.shifts.schedule",
      "attendance.breaks.monitor",
      "attendance.dtr.resolve_reports",
      "onboarding.readiness.view_reports",
      "probation.recommendation.submit",
      ...SELF_SERVICE_CAPABILITIES,
    ],
  },
  {
    id: "11111111-1111-4111-8111-000000000105",
    code: "EMPLOYEE",
    name: "Active Employee",
    description:
      "Self-service shift punching, break tracking, personal 201 document copy access, and team presence.",
    rank: 20,
    capabilities: [...SELF_SERVICE_CAPABILITIES],
  },
];

const SEED_ACCOUNTS = [
  {
    key: "owner",
    userId: "22222222-2222-4222-8222-000000000001",
    accountRowId: "33333333-3333-4333-8333-000000000001",
    twoFactorRowId: "44444444-4444-4444-8444-000000000001",
    memId: "55555555-5555-4555-8555-000000000001",
    mgsId: "66666666-6666-4666-8666-000000000001",
    empId: "77777777-7777-4777-8777-000000000001",
    roleLabel: "ORG_OWNER (Global)",
    email: "elena.reyes@cebuwave.example",
    name: "Elena Reyes",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-owner-01",
    backupCodes: [
      "DEV01-AAA01",
      "DEV01-BBB02",
      "DEV01-CCC03",
      "DEV01-DDD04",
      "DEV01-EEE05",
      "DEV01-FFF06",
    ],
    baseAccessLevel: "ORG_OWNER",
    groupCode: "ORG_OWNER",
    isDpo: false,
    scopeType: "ALL",
    scopeOuPath: null,
    includeChildren: true,
    empCode: "CW-001",
    empOuPath: "/hq/finance/",
    reportsToKey: null,
    jobTitle: "Chief Executive Officer",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: false,
    homeRoute: "/dashboard",
  },
  {
    key: "admin",
    userId: "22222222-2222-4222-8222-000000000002",
    accountRowId: "33333333-3333-4333-8333-000000000002",
    twoFactorRowId: "44444444-4444-4444-8444-000000000002",
    memId: "55555555-5555-4555-8555-000000000002",
    mgsId: "66666666-6666-4666-8666-000000000002",
    empId: "77777777-7777-4777-8777-000000000002",
    roleLabel: "PEOPLE_ADMIN (Global · DPO)",
    email: "camille.soriano@cebuwave.example",
    name: "Camille Soriano",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-admin-02",
    backupCodes: [
      "DEV02-AAA01",
      "DEV02-BBB02",
      "DEV02-CCC03",
      "DEV02-DDD04",
      "DEV02-EEE05",
      "DEV02-FFF06",
    ],
    baseAccessLevel: "PEOPLE_ADMIN",
    groupCode: "PEOPLE_ADMIN",
    isDpo: true,
    scopeType: "ALL",
    scopeOuPath: null,
    includeChildren: true,
    empCode: "CW-002",
    empOuPath: "/hq/",
    reportsToKey: "owner",
    jobTitle: "Head of People & Culture",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/vault",
  },
  {
    key: "hrbp",
    userId: "22222222-2222-4222-8222-000000000003",
    accountRowId: "33333333-3333-4333-8333-000000000003",
    twoFactorRowId: "44444444-4444-4444-8444-000000000003",
    memId: "55555555-5555-4555-8555-000000000003",
    mgsId: "66666666-6666-4666-8666-000000000003",
    empId: "77777777-7777-4777-8777-000000000003",
    roleLabel: "PEOPLE_ADMIN (Scoped · Ops)",
    email: "marco.villanueva@cebuwave.example",
    name: "Marco Villanueva",
    isSuperadmin: false,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-hrbp-03",
    backupCodes: [
      "DEV03-AAA01",
      "DEV03-BBB02",
      "DEV03-CCC03",
      "DEV03-DDD04",
      "DEV03-EEE05",
      "DEV03-FFF06",
    ],
    baseAccessLevel: "PEOPLE_ADMIN",
    groupCode: "PEOPLE_ADMIN_SCOPED",
    isDpo: false,
    scopeType: "ASSIGNED_OU",
    scopeOuPath: "/hq/operations/",
    includeChildren: true,
    empCode: "CW-003",
    empOuPath: "/hq/operations/",
    reportsToKey: "admin",
    jobTitle: "Unit HR Business Partner",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/vault",
  },
  {
    key: "manager",
    userId: "22222222-2222-4222-8222-000000000004",
    accountRowId: "33333333-3333-4333-8333-000000000004",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000004",
    mgsId: "66666666-6666-4666-8666-000000000004",
    empId: "77777777-7777-4777-8777-000000000004",
    roleLabel: "PEOPLE_MANAGER",
    email: "rafael.mendoza@cebuwave.example",
    name: "Rafael Mendoza",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "PEOPLE_MANAGER",
    groupCode: "PEOPLE_MANAGER",
    isDpo: false,
    scopeType: "DIRECT_AND_INDIRECT",
    scopeOuPath: "/hq/operations/",
    includeChildren: false,
    empCode: "CW-004",
    empOuPath: "/hq/operations/",
    reportsToKey: "owner",
    jobTitle: "Operations Division Lead",
    employmentType: "REGULAR",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/team",
  },
  {
    key: "employee",
    userId: "22222222-2222-4222-8222-000000000005",
    accountRowId: "33333333-3333-4333-8333-000000000005",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000005",
    mgsId: "66666666-6666-4666-8666-000000000005",
    empId: "77777777-7777-4777-8777-000000000005",
    roleLabel: "EMPLOYEE",
    email: "bea.navarro@cebuwave.example",
    name: "Bea Navarro",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "EMPLOYEE",
    groupCode: "EMPLOYEE",
    isDpo: false,
    scopeType: "SELF",
    scopeOuPath: "/hq/operations/",
    includeChildren: false,
    empCode: "CW-007",
    empOuPath: "/hq/operations/",
    reportsToKey: "manager",
    jobTitle: "Workforce Support Associate",
    employmentType: "PROBATIONARY",
    lifecycleStatus: "ACTIVE",
    isAttendanceTracked: true,
    homeRoute: "/me",
  },
  {
    key: "preboarding",
    userId: "22222222-2222-4222-8222-000000000006",
    accountRowId: "33333333-3333-4333-8333-000000000006",
    twoFactorRowId: null,
    memId: "55555555-5555-4555-8555-000000000006",
    mgsId: null,
    empId: "77777777-7777-4777-8777-000000000006",
    roleLabel: "PRE_BOARDING",
    email: "katrina.morales@personal-mail.example",
    name: "Katrina Morales",
    isSuperadmin: false,
    aal2Enrolled: false,
    totpRawAscii: null,
    backupCodes: null,
    baseAccessLevel: "PRE_BOARDING",
    groupCode: null,
    isDpo: false,
    scopeType: null,
    scopeOuPath: null,
    includeChildren: false,
    empCode: "CW-PRE-001",
    empOuPath: "/hq/operations/",
    reportsToKey: "manager",
    jobTitle: "Incoming Operations Specialist",
    employmentType: "PROBATIONARY",
    lifecycleStatus: "PRE_BOARDING",
    isAttendanceTracked: false,
    homeRoute: "/preboarding",
  },
  {
    key: "superadmin",
    userId: "22222222-2222-4222-8222-000000000007",
    accountRowId: "33333333-3333-4333-8333-000000000007",
    twoFactorRowId: "44444444-4444-4444-8444-000000000007",
    memId: null,
    mgsId: null,
    empId: null,
    roleLabel: "PLATFORM_SUPERADMIN",
    email: "ops.superadmin@loombrace.example",
    name: "Loombrace Platform Operator",
    isSuperadmin: true,
    aal2Enrolled: true,
    totpRawAscii: "loombrace-dev-totp-super-04",
    backupCodes: [
      "DEV04-AAA01",
      "DEV04-BBB02",
      "DEV04-CCC03",
      "DEV04-DDD04",
      "DEV04-EEE05",
      "DEV04-FFF06",
    ],
    baseAccessLevel: null,
    groupCode: null,
    isDpo: false,
    scopeType: null,
    scopeOuPath: null,
    includeChildren: false,
    empCode: null,
    empOuPath: null,
    reportsToKey: null,
    jobTitle: null,
    employmentType: null,
    lifecycleStatus: null,
    isAttendanceTracked: false,
    homeRoute: "/superadmin",
  },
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

/**
 * Encodes UTF-8 bytes into RFC 4648 Base32 (without padding) matching
 * Better Auth's `otpauth://` URI format for authenticator apps.
 */
function encodeUtf8ToBase32(rawAscii) {
  const bytes = Buffer.from(rawAscii, "utf8");
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return out;
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    process.stderr.write(
      "Refusing to run dev role seeder when NODE_ENV=production.\n"
    );
    process.exit(1);
  }

  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    process.stderr.write(
      "Error: DATABASE_URL is not set. Configure DATABASE_URL in .env.local before running pnpm db:seed-dev.\n"
    );
    process.exit(1);
  }

  const authSecret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (
    !authSecret ||
    authSecret.startsWith("change_me_") ||
    Buffer.byteLength(authSecret, "utf8") < 32
  ) {
    process.stderr.write(
      "Error: BETTER_AUTH_SECRET must be set (>= 32 bytes) in .env.local before running pnpm db:seed-dev.\n"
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
    onnotice: () => {},
  });

  try {
    process.stdout.write(
      `Seeding dev roles on ${targetLabel} (TLS=${tlsEnabled ? "require" : "disabled"})...\n`
    );

    const hashedPassphrase = await hashPassword(DEV_PASSPHRASE);
    const userIdByKey = new Map();

    // 1. Idempotently upsert all 7 global Better Auth user, credential account, and two_factors rows
    for (const acc of SEED_ACCOUNTS) {
      const [userRow] = await sql`
        INSERT INTO public.users (
          usr_id,
          usr_email,
          usr_email_verified,
          usr_name,
          usr_two_factor_enabled,
          usr_is_platform_superadmin
        )
        VALUES (
          ${acc.userId}::uuid,
          ${acc.email},
          true,
          ${acc.name},
          ${acc.aal2Enrolled},
          ${acc.isSuperadmin}
        )
        ON CONFLICT (usr_email) DO UPDATE SET
          usr_email_verified = true,
          usr_name = EXCLUDED.usr_name,
          usr_two_factor_enabled = EXCLUDED.usr_two_factor_enabled,
          usr_is_platform_superadmin = EXCLUDED.usr_is_platform_superadmin,
          usr_updated_at = now()
        RETURNING usr_id
      `;

      const resolvedUserId = userRow.usr_id;
      userIdByKey.set(acc.key, resolvedUserId);

      await sql`
        INSERT INTO public.accounts (
          acc_id,
          acc_usr_id,
          acc_account_id,
          acc_provider_id,
          acc_password
        )
        VALUES (
          ${acc.accountRowId}::uuid,
          ${resolvedUserId}::uuid,
          ${resolvedUserId},
          'credential',
          ${hashedPassphrase}
        )
        ON CONFLICT (acc_provider_id, acc_account_id) DO UPDATE SET
          acc_password = EXCLUDED.acc_password,
          acc_updated_at = now()
      `;

      if (acc.aal2Enrolled && acc.totpRawAscii && acc.backupCodes) {
        const encryptedSecret = await symmetricEncrypt({
          key: authSecret,
          data: acc.totpRawAscii,
        });
        const encryptedBackupCodes = await symmetricEncrypt({
          key: authSecret,
          data: JSON.stringify(acc.backupCodes),
        });

        await sql`
          INSERT INTO public.two_factors (
            tfa_id,
            tfa_usr_id,
            tfa_secret,
            tfa_backup_codes,
            tfa_verified,
            tfa_failed_verification_count,
            tfa_locked_until
          )
          VALUES (
            ${acc.twoFactorRowId}::uuid,
            ${resolvedUserId}::uuid,
            ${encryptedSecret},
            ${encryptedBackupCodes},
            true,
            0,
            NULL
          )
          ON CONFLICT (tfa_usr_id) DO UPDATE SET
            tfa_secret = EXCLUDED.tfa_secret,
            tfa_backup_codes = EXCLUDED.tfa_backup_codes,
            tfa_verified = true,
            tfa_failed_verification_count = 0,
            tfa_locked_until = NULL,
            tfa_updated_at = now()
        `;
      }
    }

    // 2. Idempotently upsert CebuWave Operations Inc. inside an RLS-scoped transaction
    const orgSeedId = "11111111-1111-4111-8111-000000000001";
    const domainSeedId = "11111111-1111-4111-8111-000000000002";
    const entSeedId = "11111111-1111-4111-8111-000000000003";

    const seedSummary = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.bypass_rls', 'on', true)`;

      const [orgRow] = await tx`
        INSERT INTO public.organizations (
          org_id,
          org_slug,
          org_name,
          org_jurisdiction,
          org_default_timezone,
          org_email_policy,
          org_is_sandbox,
          org_ai_features_enabled,
          org_setup_completed_at,
          org_dpo_contact_email
        )
        VALUES (
          ${orgSeedId}::uuid,
          'cebuwave',
          'CebuWave Operations Inc.',
          'PH',
          'Asia/Manila',
          'CORPORATE_DOMAIN_ONLY',
          false,
          false,
          now(),
          'camille.soriano@cebuwave.example'
        )
        ON CONFLICT (org_slug) DO UPDATE SET
          org_name = EXCLUDED.org_name,
          org_jurisdiction = EXCLUDED.org_jurisdiction,
          org_default_timezone = EXCLUDED.org_default_timezone,
          org_email_policy = EXCLUDED.org_email_policy,
          org_is_sandbox = false,
          org_setup_completed_at = COALESCE(public.organizations.org_setup_completed_at, now()),
          org_dpo_contact_email = EXCLUDED.org_dpo_contact_email,
          org_updated_at = now()
        RETURNING org_id
      `;

      const orgId = orgRow.org_id;

      // Switch strictly into tenant RLS isolation for all child tables
      await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
      await tx`SELECT set_config('app.organization_id', ${orgId}, true)`;

      // Verified corporate domain
      await tx`
        INSERT INTO public.organization_domains (
          dmn_id,
          dmn_org_id,
          dmn_hostname,
          dmn_is_verified,
          dmn_verification_token,
          dmn_verification_expires_at,
          dmn_verified_at
        )
        VALUES (
          ${domainSeedId}::uuid,
          ${orgId}::uuid,
          'cebuwave.example',
          true,
          'loombrace-dev-dns-verify-cebuwave',
          now() + interval '365 days',
          now()
        )
        ON CONFLICT (dmn_hostname) DO UPDATE SET
          dmn_is_verified = true,
          dmn_verified_at = COALESCE(public.organization_domains.dmn_verified_at, now()),
          dmn_updated_at = now()
      `;

      // Structured SUBSCRIBED_ACTIVE entitlements (zero hardcoded plan names)
      await tx`
        INSERT INTO public.organization_entitlements (
          ent_id,
          ent_org_id,
          ent_status,
          ent_max_active_employees,
          ent_max_org_units,
          ent_max_storage_bytes,
          ent_max_file_bytes,
          ent_max_outbound_emails,
          ent_can_use_webhooks,
          ent_can_use_custom_groups,
          ent_can_use_corporate_domain_lock,
          ent_can_use_bulk_csv
        )
        VALUES (
          ${entSeedId}::uuid,
          ${orgId}::uuid,
          'SUBSCRIBED_ACTIVE',
          100,
          25,
          53687091200,
          10485760,
          5000,
          true,
          true,
          true,
          true
        )
        ON CONFLICT (ent_org_id) DO UPDATE SET
          ent_status = 'SUBSCRIBED_ACTIVE',
          ent_max_active_employees = EXCLUDED.ent_max_active_employees,
          ent_max_org_units = EXCLUDED.ent_max_org_units,
          ent_max_storage_bytes = EXCLUDED.ent_max_storage_bytes,
          ent_max_file_bytes = EXCLUDED.ent_max_file_bytes,
          ent_max_outbound_emails = EXCLUDED.ent_max_outbound_emails,
          ent_can_use_webhooks = true,
          ent_can_use_custom_groups = true,
          ent_can_use_corporate_domain_lock = true,
          ent_can_use_bulk_csv = true,
          ent_updated_at = now()
      `;

      // 3 Organization Units: /hq/, /hq/operations/, /hq/finance/
      const [hqOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000011'::uuid,
          ${orgId}::uuid,
          NULL,
          'Headquarters',
          'hq',
          '/hq/',
          0,
          true,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 0,
          ou_is_root = true,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const [opsOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000012'::uuid,
          ${orgId}::uuid,
          ${hqOu.ou_id}::uuid,
          'Operations Division',
          'operations',
          '/hq/operations/',
          1,
          false,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_parent_ou_id = EXCLUDED.ou_parent_ou_id,
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 1,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const [finOu] = await tx`
        INSERT INTO public.org_units (
          ou_id,
          ou_org_id,
          ou_parent_ou_id,
          ou_name,
          ou_slug,
          ou_materialized_path,
          ou_depth,
          ou_is_root,
          ou_default_timezone
        )
        VALUES (
          '11111111-1111-4111-8111-000000000013'::uuid,
          ${orgId}::uuid,
          ${hqOu.ou_id}::uuid,
          'Finance & Executive',
          'finance',
          '/hq/finance/',
          1,
          false,
          'Asia/Manila'
        )
        ON CONFLICT (ou_org_id, ou_materialized_path) DO UPDATE SET
          ou_parent_ou_id = EXCLUDED.ou_parent_ou_id,
          ou_name = EXCLUDED.ou_name,
          ou_slug = EXCLUDED.ou_slug,
          ou_depth = 1,
          ou_archived_at = NULL,
          ou_updated_at = now()
        RETURNING ou_id
      `;

      const ouIdByPath = new Map([
        ["/hq/", hqOu.ou_id],
        ["/hq/operations/", opsOu.ou_id],
        ["/hq/finance/", finOu.ou_id],
      ]);

      // 5 Built-in Permission Groups (ranks 100 / 80 / 70 / 50 / 20)
      const groupIdByCode = new Map();
      for (const grp of PERMISSION_GROUP_SEEDS) {
        const [grpRow] = await tx`
          INSERT INTO public.permission_groups (
            grp_id,
            grp_org_id,
            grp_code,
            grp_name,
            grp_description,
            grp_privilege_rank,
            grp_is_system,
            grp_capabilities_json
          )
          VALUES (
            ${grp.id}::uuid,
            ${orgId}::uuid,
            ${grp.code},
            ${grp.name},
            ${grp.description},
            ${grp.rank},
            true,
            ${JSON.stringify(grp.capabilities)}::jsonb
          )
          ON CONFLICT (grp_org_id, grp_code) DO UPDATE SET
            grp_name = EXCLUDED.grp_name,
            grp_description = EXCLUDED.grp_description,
            grp_privilege_rank = EXCLUDED.grp_privilege_rank,
            grp_is_system = true,
            grp_capabilities_json = EXCLUDED.grp_capabilities_json,
            grp_updated_at = now()
          RETURNING grp_id
        `;
        groupIdByCode.set(grp.code, grpRow.grp_id);
      }

      // Memberships, Delegated Scopes & Employees (strictly excluding Platform Superadmin)
      const memIdByKey = new Map();
      const empIdByKey = new Map();
      const tenantAccounts = SEED_ACCOUNTS.filter((acc) => !acc.isSuperadmin);

      for (const acc of tenantAccounts) {
        const resolvedUserId = userIdByKey.get(acc.key);
        const primaryGrpId = acc.groupCode
          ? groupIdByCode.get(acc.groupCode)
          : null;

        const [memRow] = await tx`
          INSERT INTO public.organization_memberships (
            mem_id,
            mem_org_id,
            mem_usr_id,
            mem_base_access_level,
            mem_status,
            mem_primary_grp_id,
            mem_is_dpo,
            mem_is_break_glass,
            mem_idle_timeout_mins
          )
          VALUES (
            ${acc.memId}::uuid,
            ${orgId}::uuid,
            ${resolvedUserId}::uuid,
            ${acc.baseAccessLevel},
            'ACTIVE',
            ${primaryGrpId},
            ${acc.isDpo},
            false,
            60
          )
          ON CONFLICT (mem_org_id, mem_usr_id) DO UPDATE SET
            mem_base_access_level = EXCLUDED.mem_base_access_level,
            mem_status = 'ACTIVE',
            mem_primary_grp_id = EXCLUDED.mem_primary_grp_id,
            mem_is_dpo = EXCLUDED.mem_is_dpo,
            mem_idle_timeout_mins = 60,
            mem_terminated_at = NULL,
            mem_updated_at = now()
          RETURNING mem_id
        `;
        memIdByKey.set(acc.key, memRow.mem_id);
      }

      const ownerMemId = memIdByKey.get("owner");

      for (const acc of tenantAccounts) {
        const resolvedMemId = memIdByKey.get(acc.key);
        const primaryGrpId = acc.groupCode
          ? groupIdByCode.get(acc.groupCode)
          : null;

        if (acc.mgsId && acc.scopeType && primaryGrpId) {
          const scopeOuId = acc.scopeOuPath
            ? ouIdByPath.get(acc.scopeOuPath)
            : null;
          const grantedBy =
            resolvedMemId === ownerMemId ? null : ownerMemId;

          await tx`
            INSERT INTO public.membership_group_scopes (
              mgs_id,
              mgs_org_id,
              mgs_mem_id,
              mgs_grp_id,
              mgs_scope_type,
              mgs_ou_id,
              mgs_include_children,
              mgs_granted_by_mem_id
            )
            VALUES (
              ${acc.mgsId}::uuid,
              ${orgId}::uuid,
              ${resolvedMemId}::uuid,
              ${primaryGrpId}::uuid,
              ${acc.scopeType},
              ${scopeOuId},
              ${acc.includeChildren},
              ${grantedBy}
            )
            ON CONFLICT (mgs_id) DO UPDATE SET
              mgs_mem_id = EXCLUDED.mgs_mem_id,
              mgs_grp_id = EXCLUDED.mgs_grp_id,
              mgs_scope_type = EXCLUDED.mgs_scope_type,
              mgs_ou_id = EXCLUDED.mgs_ou_id,
              mgs_include_children = EXCLUDED.mgs_include_children,
              mgs_granted_by_mem_id = EXCLUDED.mgs_granted_by_mem_id
          `;
        }

        const empOuId = ouIdByPath.get(acc.empOuPath);
        const reportsToEmpId = acc.reportsToKey
          ? empIdByKey.get(acc.reportsToKey) ?? null
          : null;
        const isPreBoarding = acc.baseAccessLevel === "PRE_BOARDING";

        const [empRow] = await tx`
          INSERT INTO public.employees (
            emp_id,
            emp_org_id,
            emp_mem_id,
            emp_ou_id,
            emp_reports_to_emp_id,
            emp_code,
            emp_legal_full_name,
            emp_job_title,
            emp_work_email,
            emp_personal_email,
            emp_jurisdiction,
            emp_work_timezone,
            emp_employment_type,
            emp_lifecycle_status,
            emp_is_attendance_tracked
          )
          VALUES (
            ${acc.empId}::uuid,
            ${orgId}::uuid,
            ${resolvedMemId}::uuid,
            ${empOuId}::uuid,
            ${reportsToEmpId},
            ${acc.empCode},
            ${acc.name},
            ${acc.jobTitle},
            ${isPreBoarding ? null : acc.email},
            ${isPreBoarding ? acc.email : null},
            'PH',
            'Asia/Manila',
            ${acc.employmentType},
            ${acc.lifecycleStatus},
            ${acc.isAttendanceTracked}
          )
          ON CONFLICT (emp_org_id, emp_code) DO UPDATE SET
            emp_mem_id = EXCLUDED.emp_mem_id,
            emp_ou_id = EXCLUDED.emp_ou_id,
            emp_reports_to_emp_id = EXCLUDED.emp_reports_to_emp_id,
            emp_legal_full_name = EXCLUDED.emp_legal_full_name,
            emp_job_title = EXCLUDED.emp_job_title,
            emp_work_email = EXCLUDED.emp_work_email,
            emp_personal_email = EXCLUDED.emp_personal_email,
            emp_employment_type = EXCLUDED.emp_employment_type,
            emp_lifecycle_status = EXCLUDED.emp_lifecycle_status,
            emp_is_attendance_tracked = EXCLUDED.emp_is_attendance_tracked,
            emp_updated_at = now()
          RETURNING emp_id
        `;

        empIdByKey.set(acc.key, empRow.emp_id);
      }

      return {
        orgId,
        orgUnitCount: ouIdByPath.size,
        groupCount: groupIdByCode.size,
        tenantAccountCount: tenantAccounts.length,
      };
    });

    process.stdout.write("\nDev role seed PASSED (idempotent):\n");
    process.stdout.write(
      `  Organization : CebuWave Operations Inc. (slug: cebuwave, org_id: ${seedSummary.orgId})\n`
    );
    process.stdout.write(
      `  Structure    : ${seedSummary.orgUnitCount} org_units (/hq/, /hq/operations/, /hq/finance/) · ${seedSummary.groupCount} built-in permission_groups (100/80/70/50/20)\n`
    );
    process.stdout.write(
      `  Dev Passphrase (all 7 accounts): "${DEV_PASSPHRASE}" (23 chars)\n\n`
    );

    const header =
      "Role".padEnd(30) +
      "Email".padEnd(40) +
      "MFA".padEnd(6) +
      "Home".padEnd(14) +
      "Base32 TOTP Setup Key (Authenticator App)";
    process.stdout.write(`${header}\n${"-".repeat(134)}\n`);

    for (const acc of SEED_ACCOUNTS) {
      const base32Key = acc.totpRawAscii
        ? encodeUtf8ToBase32(acc.totpRawAscii)
        : "— (single-factor)";
      const line =
        acc.roleLabel.padEnd(30) +
        acc.email.padEnd(40) +
        (acc.aal2Enrolled ? "AAL2" : "AAL1").padEnd(6) +
        acc.homeRoute.padEnd(14) +
        base32Key;
      process.stdout.write(`${line}\n`);
    }

    process.stdout.write(
      "\nTip: Generate a live 6-digit TOTP code for any AAL2 test account via:\n" +
        "  pnpm db:dev-totp elena.reyes@cebuwave.example\n"
    );
  } catch (err) {
    process.stderr.write(
      `Dev role seed FAILED: ${redactConnectionStrings(err?.message ?? err)}\n`
    );
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

await main();
