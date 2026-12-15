import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { utcTimestamp } from "./00-common";

// =============================================================================
// 6 Global Better Auth Tables — Intentionally Outside Tenant RLS
// Preserves Better Auth v1.x TypeScript property keys mapped directly to
// 100% SQL-prefixed columns (`usr_`, `ses_`, `acc_`, `ver_`, `tfa_`, `pky_`).
// =============================================================================

export const users = pgTable(
  "users",
  {
    id: uuid("usr_id").defaultRandom().primaryKey(),
    email: text("usr_email").notNull(),
    emailVerified: boolean("usr_email_verified").notNull().default(false),
    name: text("usr_name").notNull(),
    image: text("usr_image"),
    twoFactorEnabled: boolean("usr_two_factor_enabled").notNull().default(false),
    usrIsPlatformSuperadmin: boolean("usr_is_platform_superadmin")
      .notNull()
      .default(false),
    createdAt: utcTimestamp("usr_created_at").notNull().defaultNow(),
    updatedAt: utcTimestamp("usr_updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_users_email").on(t.email)]
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("ses_id").defaultRandom().primaryKey(),
    userId: uuid("ses_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text("ses_token").notNull(),
    expiresAt: utcTimestamp("ses_expires_at").notNull(),
    ipAddress: text("ses_ip_address"),
    userAgent: text("ses_user_agent"),
    sesActiveOrgId: uuid("ses_active_org_id"),
    sesLastActiveAt: utcTimestamp("ses_last_active_at").notNull().defaultNow(),
    sesAalLevel: varchar("ses_aal_level", { length: 8 })
      .notNull()
      .default("AAL1"),
    createdAt: utcTimestamp("ses_created_at").notNull().defaultNow(),
    updatedAt: utcTimestamp("ses_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_sessions_token").on(t.token),
    index("ix_sessions_usr_id").on(t.userId),
    index("ix_sessions_expires_at").on(t.expiresAt),
    check(
      "chk_ses_aal_level",
      sql`${t.sesAalLevel} IN ('AAL1', 'AAL2', 'AAL3')`
    ),
  ]
);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("acc_id").defaultRandom().primaryKey(),
    userId: uuid("acc_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("acc_account_id").notNull(),
    providerId: text("acc_provider_id").notNull(),
    accessToken: text("acc_access_token"),
    refreshToken: text("acc_refresh_token"),
    idToken: text("acc_id_token"),
    accessTokenExpiresAt: utcTimestamp("acc_access_token_expires_at"),
    refreshTokenExpiresAt: utcTimestamp("acc_refresh_token_expires_at"),
    scope: text("acc_scope"),
    password: text("acc_password"),
    createdAt: utcTimestamp("acc_created_at").notNull().defaultNow(),
    updatedAt: utcTimestamp("acc_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_accounts_provider_account").on(t.providerId, t.accountId),
    index("ix_accounts_usr_id").on(t.userId),
  ]
);

export const verifications = pgTable(
  "verifications",
  {
    id: uuid("ver_id").defaultRandom().primaryKey(),
    identifier: text("ver_identifier").notNull(),
    value: text("ver_value").notNull(),
    expiresAt: utcTimestamp("ver_expires_at").notNull(),
    createdAt: utcTimestamp("ver_created_at").notNull().defaultNow(),
    updatedAt: utcTimestamp("ver_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_verifications_identifier").on(t.identifier),
    index("ix_verifications_expires_at").on(t.expiresAt),
  ]
);

export const twoFactors = pgTable(
  "two_factors",
  {
    id: uuid("tfa_id").defaultRandom().primaryKey(),
    userId: uuid("tfa_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secret: text("tfa_secret").notNull(),
    backupCodes: text("tfa_backup_codes").notNull(),
    verified: boolean("tfa_verified").notNull().default(true),
    failedVerificationCount: integer("tfa_failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: utcTimestamp("tfa_locked_until"),
    tfaLastUsedStep: integer("tfa_last_used_step"),
    createdAt: utcTimestamp("tfa_created_at").notNull().defaultNow(),
    updatedAt: utcTimestamp("tfa_updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_two_factors_usr_id").on(t.userId)]
);

export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("pky_id").defaultRandom().primaryKey(),
    name: text("pky_name"),
    publicKey: text("pky_public_key").notNull(),
    userId: uuid("pky_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("pky_credential_id").notNull(),
    counter: integer("pky_counter").notNull().default(0),
    deviceType: text("pky_device_type").notNull(),
    backedUp: boolean("pky_backed_up").notNull().default(false),
    transports: text("pky_transports"),
    aaguid: text("pky_aaguid"),
    createdAt: utcTimestamp("pky_created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_passkeys_credential_id").on(t.credentialID),
    index("ix_passkeys_usr_id").on(t.userId),
  ]
);
