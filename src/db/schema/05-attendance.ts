import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  breakTypeEnum,
  presenceStatusEnum,
  promptModeEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { organizations } from "./02-tenant-billing";
import {
  employees,
  organizationMemberships,
  orgUnits,
} from "./03-identity-org";

// =============================================================================
// 4 Tenant-Scoped Attendance, Shifts & Labor Code Break Tables (RLS Enabled)
// Prefixes: `pol_`, `shf_`, `att_`, `brk_`
// =============================================================================

export const shiftPolicies = pgTable(
  "shift_policies",
  {
    polId: uuid("pol_id").defaultRandom().primaryKey(),
    polOrgId: uuid("pol_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    polName: text("pol_name").notNull(),
    polIsDefault: boolean("pol_is_default").notNull().default(false),
    polIanaTimezone: varchar("pol_iana_timezone", { length: 64 })
      .notNull()
      .default("Asia/Manila"),
    polPromptMode: promptModeEnum("pol_prompt_mode")
      .notNull()
      .default("GUIDED"),
    polMealMinMins: integer("pol_meal_min_mins").notNull().default(60),
    polMealMaxOffsetMins: integer("pol_meal_max_offset_mins")
      .notNull()
      .default(300),
    polShortBreakMins: integer("pol_short_break_mins").notNull().default(15),
    polShortBreakCount: integer("pol_short_break_count").notNull().default(2),
    polWebhookProvider: varchar("pol_webhook_provider", { length: 32 }),
    polWebhookUrl: text("pol_webhook_url"),
    polWebhookEnabled: boolean("pol_webhook_enabled").notNull().default(false),
    polWebhookEventsJson: jsonb("pol_webhook_events_json").$type<
      Record<string, boolean>
    >(),
    polCreatedAt: utcTimestamp("pol_created_at").notNull().defaultNow(),
    polUpdatedAt: utcTimestamp("pol_updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_shift_policies_org_id").on(t.polOrgId),
    uniqueIndex("ux_shift_policies_single_default")
      .on(t.polOrgId)
      .where(sql`${t.polIsDefault} = true`),
    check(
      "chk_pol_meal_floor",
      sql`${t.polMealMinMins} >= 20 AND ${t.polMealMaxOffsetMins} > 0 AND ${t.polMealMaxOffsetMins} <= 300`
    ),
    check(
      "chk_pol_short_break_bounds",
      sql`${t.polShortBreakMins} >= 5 AND ${t.polShortBreakMins} <= 20 AND ${t.polShortBreakCount} >= 0`
    ),
    tenantIsolationPolicy("shift_policies", t.polOrgId),
  ]
).enableRLS();

export const shiftSchedules = pgTable(
  "shift_schedules",
  {
    shfId: uuid("shf_id").defaultRandom().primaryKey(),
    shfOrgId: uuid("shf_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    shfEmpId: uuid("shf_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    shfPolId: uuid("shf_pol_id").references(() => shiftPolicies.polId, {
      onDelete: "set null",
    }),
    shfShiftDate: date("shf_shift_date").notNull(),
    shfName: text("shf_name").notNull(),
    shfIanaTimezone: varchar("shf_iana_timezone", { length: 64 })
      .notNull()
      .default("Asia/Manila"),
    shfStartAtUtc: utcTimestamp("shf_start_at_utc").notNull(),
    shfEndAtUtc: utcTimestamp("shf_end_at_utc").notNull(),
    shfMealStartOffsetMins: integer("shf_meal_start_offset_mins")
      .notNull()
      .default(240),
    shfMealDurationMins: integer("shf_meal_duration_mins")
      .notNull()
      .default(60),
    shfMealIsPaid: boolean("shf_meal_is_paid").notNull().default(false),
    shfSec7ExceptionReason: text("shf_sec7_exception_reason"),
    shfShortBreak1OffsetMins: integer("shf_short_break1_offset_mins"),
    shfShortBreak1DurationMins: integer("shf_short_break1_duration_mins")
      .notNull()
      .default(15),
    shfShortBreak2OffsetMins: integer("shf_short_break2_offset_mins"),
    shfShortBreak2DurationMins: integer("shf_short_break2_duration_mins")
      .notNull()
      .default(15),
    shfUpdatedByMemId: uuid("shf_updated_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    shfCreatedAt: utcTimestamp("shf_created_at").notNull().defaultNow(),
    shfUpdatedAt: utcTimestamp("shf_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_shift_schedules_org_emp_date").on(
      t.shfOrgId,
      t.shfEmpId,
      t.shfShiftDate
    ),
    index("ix_shift_schedules_org_window").on(
      t.shfOrgId,
      t.shfStartAtUtc,
      t.shfEndAtUtc
    ),
    check(
      "chk_shf_meal_min_20",
      sql`${t.shfMealDurationMins} >= 20 AND ${t.shfMealStartOffsetMins} >= 0 AND ${t.shfMealStartOffsetMins} <= 300`
    ),
    check(
      "chk_shf_short_meal_must_be_paid",
      sql`${t.shfMealDurationMins} >= 60 OR (${t.shfMealIsPaid} = true AND ${t.shfSec7ExceptionReason} IS NOT NULL AND length(btrim(${t.shfSec7ExceptionReason})) > 0)`
    ),
    check("chk_shf_valid_window", sql`${t.shfEndAtUtc} > ${t.shfStartAtUtc}`),
    tenantIsolationPolicy("shift_schedules", t.shfOrgId),
  ]
).enableRLS();

export const attendanceLogs = pgTable(
  "attendance_logs",
  {
    attId: uuid("att_id").defaultRandom().primaryKey(),
    attOrgId: uuid("att_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    attEmpId: uuid("att_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    attOuId: uuid("att_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    attShfId: uuid("att_shf_id").references(() => shiftSchedules.shfId, {
      onDelete: "set null",
    }),
    attShiftDate: date("att_shift_date").notNull(),
    attIanaTimezone: varchar("att_iana_timezone", { length: 64 })
      .notNull()
      .default("Asia/Manila"),
    attPresenceStatus: presenceStatusEnum("att_presence_status")
      .notNull()
      .default("OFF_SHIFT"),
    attClockInAt: utcTimestamp("att_clock_in_at"),
    attClockOutAt: utcTimestamp("att_clock_out_at"),
    attExpectedReturnAt: utcTimestamp("att_expected_return_at"),
    attNsdPayableMins: integer("att_nsd_payable_mins").notNull().default(0),
    attOverbreakMins: integer("att_overbreak_mins").notNull().default(0),
    attIdempotencyKey: varchar("att_idempotency_key", {
      length: 128,
    }).notNull(),
    attExceptionFlag: boolean("att_exception_flag").notNull().default(false),
    attExceptionType: varchar("att_exception_type", { length: 64 }),
    attExceptionStatus: varchar("att_exception_status", { length: 32 }),
    attExceptionNotes: text("att_exception_notes"),
    attResolvedByMemId: uuid("att_resolved_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    attResolvedAt: utcTimestamp("att_resolved_at"),
    attCreatedAt: utcTimestamp("att_created_at").notNull().defaultNow(),
    attUpdatedAt: utcTimestamp("att_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_att_idempotency").on(t.attOrgId, t.attIdempotencyKey),
    index("ix_attendance_logs_org_emp_date").on(
      t.attOrgId,
      t.attEmpId,
      t.attShiftDate
    ),
    index("ix_attendance_logs_org_ou_presence").on(
      t.attOrgId,
      t.attOuId,
      t.attPresenceStatus
    ),
    check(
      "chk_att_valid_clock_window",
      sql`${t.attClockOutAt} IS NULL OR ${t.attClockInAt} IS NULL OR ${t.attClockOutAt} >= ${t.attClockInAt}`
    ),
    tenantIsolationPolicy("attendance_logs", t.attOrgId),
  ]
).enableRLS();

export const breakLogs = pgTable(
  "break_logs",
  {
    brkId: uuid("brk_id").defaultRandom().primaryKey(),
    brkOrgId: uuid("brk_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    brkAttId: uuid("brk_att_id")
      .notNull()
      .references(() => attendanceLogs.attId, { onDelete: "cascade" }),
    brkEmpId: uuid("brk_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    brkType: breakTypeEnum("brk_type").notNull(),
    brkIsPaid: boolean("brk_is_paid").notNull(),
    brkIsDutyFree: boolean("brk_is_duty_free").notNull().default(true),
    brkPlannedDurationMins: integer("brk_planned_duration_mins").notNull(),
    brkStartedAt: utcTimestamp("brk_started_at").notNull(),
    brkEndedAt: utcTimestamp("brk_ended_at"),
    brkOverbreakMins: integer("brk_overbreak_mins").notNull().default(0),
    brkSec7ExceptionReason: text("brk_sec7_exception_reason"),
    brkCreatedAt: utcTimestamp("brk_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_break_logs_org_att").on(t.brkOrgId, t.brkAttId),
    index("ix_break_logs_org_emp_started").on(
      t.brkOrgId,
      t.brkEmpId,
      t.brkStartedAt
    ),
    check(
      "chk_brk_paid_statutory_lock",
      sql`(${t.brkType} IN ('SHORT_BREAK_PAID', 'MEAL_SHORTENED_PAID') AND ${t.brkIsPaid} = true) OR (${t.brkType} = 'MEAL_REGULAR_UNPAID' AND (${t.brkIsDutyFree} = true OR ${t.brkIsPaid} = true))`
    ),
    check(
      "chk_brk_valid_window",
      sql`${t.brkEndedAt} IS NULL OR ${t.brkEndedAt} >= ${t.brkStartedAt}`
    ),
    tenantIsolationPolicy("break_logs", t.brkOrgId),
  ]
).enableRLS();
