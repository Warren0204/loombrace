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
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  accessLevelEnum,
  employeeLifecycleEnum,
  employmentTypeEnum,
  itTicketStatusEnum,
  jurisdictionEnum,
  membershipStatusEnum,
  scopeTypeEnum,
  tenantIsolationPolicy,
  utcTimestamp,
} from "./00-common";
import { users } from "./01-auth";
import { organizations } from "./02-tenant-billing";

// =============================================================================
// 6 Tenant-Scoped Identity, Org Hierarchy & Directory Tables (RLS Enabled)
// Prefixes: `ou_`, `grp_`, `mem_`, `mgs_`, `emp_`, `itp_`
// =============================================================================

export const orgUnits = pgTable(
  "org_units",
  {
    ouId: uuid("ou_id").defaultRandom().primaryKey(),
    ouOrgId: uuid("ou_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    ouParentOuId: uuid("ou_parent_ou_id").references(
      (): AnyPgColumn => orgUnits.ouId,
      { onDelete: "restrict" }
    ),
    ouName: text("ou_name").notNull(),
    ouSlug: varchar("ou_slug", { length: 64 }).notNull(),
    ouMaterializedPath: text("ou_materialized_path").notNull(),
    ouDepth: integer("ou_depth").notNull().default(0),
    ouIsRoot: boolean("ou_is_root").notNull().default(false),
    ouDefaultTimezone: varchar("ou_default_timezone", { length: 64 }),
    ouArchivedAt: utcTimestamp("ou_archived_at"),
    ouCreatedAt: utcTimestamp("ou_created_at").notNull().defaultNow(),
    ouUpdatedAt: utcTimestamp("ou_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_org_units_org_path").on(t.ouOrgId, t.ouMaterializedPath),
    uniqueIndex("ux_org_units_single_root")
      .on(t.ouOrgId)
      .where(sql`${t.ouIsRoot} = true`),
    index("ix_org_units_org_parent").on(t.ouOrgId, t.ouParentOuId),
    check("chk_ou_depth_bounds", sql`${t.ouDepth} >= 0 AND ${t.ouDepth} <= 5`),
    check(
      "chk_ou_no_self_parent",
      sql`${t.ouParentOuId} IS NULL OR ${t.ouParentOuId} <> ${t.ouId}`
    ),
    tenantIsolationPolicy("org_units", t.ouOrgId),
  ]
).enableRLS();

export const permissionGroups = pgTable(
  "permission_groups",
  {
    grpId: uuid("grp_id").defaultRandom().primaryKey(),
    grpOrgId: uuid("grp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    grpCode: varchar("grp_code", { length: 64 }).notNull(),
    grpName: text("grp_name").notNull(),
    grpDescription: text("grp_description").notNull().default(""),
    grpPrivilegeRank: integer("grp_privilege_rank").notNull(),
    grpIsSystem: boolean("grp_is_system").notNull().default(false),
    grpCapabilitiesJson: jsonb("grp_capabilities_json")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    grpCreatedAt: utcTimestamp("grp_created_at").notNull().defaultNow(),
    grpUpdatedAt: utcTimestamp("grp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_permission_groups_org_code").on(t.grpOrgId, t.grpCode),
    check(
      "chk_grp_rank_bounds",
      sql`${t.grpPrivilegeRank} >= 1 AND ${t.grpPrivilegeRank} <= 100`
    ),
    tenantIsolationPolicy("permission_groups", t.grpOrgId),
  ]
).enableRLS();

export const organizationMemberships = pgTable(
  "organization_memberships",
  {
    memId: uuid("mem_id").defaultRandom().primaryKey(),
    memOrgId: uuid("mem_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    memUsrId: uuid("mem_usr_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    memBaseAccessLevel: accessLevelEnum("mem_base_access_level").notNull(),
    memStatus: membershipStatusEnum("mem_status").notNull().default("INVITED"),
    memPrimaryGrpId: uuid("mem_primary_grp_id").references(
      () => permissionGroups.grpId,
      { onDelete: "set null" }
    ),
    memIsDpo: boolean("mem_is_dpo").notNull().default(false),
    memIsBreakGlass: boolean("mem_is_break_glass").notNull().default(false),
    memIdleTimeoutMins: integer("mem_idle_timeout_mins").notNull().default(60),
    memTerminatedAt: utcTimestamp("mem_terminated_at"),
    memCreatedAt: utcTimestamp("mem_created_at").notNull().defaultNow(),
    memUpdatedAt: utcTimestamp("mem_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_organization_memberships_org_usr").on(
      t.memOrgId,
      t.memUsrId
    ),
    index("ix_organization_memberships_org_level_status").on(
      t.memOrgId,
      t.memBaseAccessLevel,
      t.memStatus
    ),
    check(
      "chk_mem_idle_bounds",
      sql`${t.memIdleTimeoutMins} >= 15 AND ${t.memIdleTimeoutMins} <= 60`
    ),
    tenantIsolationPolicy("organization_memberships", t.memOrgId),
  ]
).enableRLS();

export const membershipGroupScopes = pgTable(
  "membership_group_scopes",
  {
    mgsId: uuid("mgs_id").defaultRandom().primaryKey(),
    mgsOrgId: uuid("mgs_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    mgsMemId: uuid("mgs_mem_id")
      .notNull()
      .references(() => organizationMemberships.memId, { onDelete: "cascade" }),
    mgsGrpId: uuid("mgs_grp_id")
      .notNull()
      .references(() => permissionGroups.grpId, { onDelete: "restrict" }),
    mgsScopeType: scopeTypeEnum("mgs_scope_type")
      .notNull()
      .default("ASSIGNED_OU"),
    mgsOuId: uuid("mgs_ou_id").references(() => orgUnits.ouId, {
      onDelete: "restrict",
    }),
    mgsIncludeChildren: boolean("mgs_include_children").notNull().default(true),
    mgsGrantedByMemId: uuid("mgs_granted_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    mgsCreatedAt: utcTimestamp("mgs_created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_membership_group_scopes_org_mem").on(t.mgsOrgId, t.mgsMemId),
    index("ix_membership_group_scopes_org_ou").on(t.mgsOrgId, t.mgsOuId),
    check(
      "chk_mgs_assigned_ou_required",
      sql`${t.mgsScopeType} <> 'ASSIGNED_OU' OR ${t.mgsOuId} IS NOT NULL`
    ),
    tenantIsolationPolicy("membership_group_scopes", t.mgsOrgId),
  ]
).enableRLS();

export const employees = pgTable(
  "employees",
  {
    empId: uuid("emp_id").defaultRandom().primaryKey(),
    empOrgId: uuid("emp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    empMemId: uuid("emp_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    empOuId: uuid("emp_ou_id")
      .notNull()
      .references(() => orgUnits.ouId, { onDelete: "restrict" }),
    empReportsToEmpId: uuid("emp_reports_to_emp_id").references(
      (): AnyPgColumn => employees.empId,
      { onDelete: "set null" }
    ),
    empCode: varchar("emp_code", { length: 64 }).notNull(),
    empLegalFullName: text("emp_legal_full_name").notNull(),
    /** Display-only metadata — never inspected for authorization decisions. */
    empJobTitle: text("emp_job_title").notNull(),
    empWorkEmail: text("emp_work_email"),
    empPersonalEmail: text("emp_personal_email"),
    empRecoveryExitEmail: text("emp_recovery_exit_email"),
    empResidentialAddress: text("emp_residential_address"),
    empEmergencyContactName: text("emp_emergency_contact_name"),
    empEmergencyContactPhone: text("emp_emergency_contact_phone"),
    empStatutoryIdsJson: jsonb("emp_statutory_ids_json").$type<
      Record<string, string>
    >(),
    empJurisdiction: jurisdictionEnum("emp_jurisdiction")
      .notNull()
      .default("PH"),
    empWorkTimezone: varchar("emp_work_timezone", { length: 64 })
      .notNull()
      .default("Asia/Manila"),
    empEmploymentType: employmentTypeEnum("emp_employment_type")
      .notNull()
      .default("PROBATIONARY"),
    empLifecycleStatus: employeeLifecycleEnum("emp_lifecycle_status")
      .notNull()
      .default("PRE_BOARDING"),
    empIsAttendanceTracked: boolean("emp_is_attendance_tracked")
      .notNull()
      .default(true),
    empTargetStartDate: date("emp_target_start_date"),
    empActualStartDate: date("emp_actual_start_date"),
    empSeparatedAt: utcTimestamp("emp_separated_at"),
    empCreatedAt: utcTimestamp("emp_created_at").notNull().defaultNow(),
    empUpdatedAt: utcTimestamp("emp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_employees_org_code").on(t.empOrgId, t.empCode),
    uniqueIndex("ux_employees_org_mem")
      .on(t.empOrgId, t.empMemId)
      .where(sql`${t.empMemId} IS NOT NULL`),
    index("ix_employees_org_ou").on(t.empOrgId, t.empOuId),
    index("ix_employees_org_manager").on(t.empOrgId, t.empReportsToEmpId),
    check(
      "chk_emp_no_self_report",
      sql`${t.empReportsToEmpId} IS NULL OR ${t.empReportsToEmpId} <> ${t.empId}`
    ),
    tenantIsolationPolicy("employees", t.empOrgId),
  ]
).enableRLS();

export const itProvisioningTickets = pgTable(
  "it_provisioning_tickets",
  {
    itpId: uuid("itp_id").defaultRandom().primaryKey(),
    itpOrgId: uuid("itp_org_id")
      .notNull()
      .references(() => organizations.orgId, { onDelete: "cascade" }),
    itpEmpId: uuid("itp_emp_id")
      .notNull()
      .references(() => employees.empId, { onDelete: "cascade" }),
    itpTicketRef: varchar("itp_ticket_ref", { length: 64 }).notNull(),
    itpStatus: itTicketStatusEnum("itp_status").notNull().default("QUEUED"),
    itpProposedEmail: text("itp_proposed_email").notNull(),
    itpRequestedByMemId: uuid("itp_requested_by_mem_id").references(
      () => organizationMemberships.memId,
      { onDelete: "set null" }
    ),
    itpWebhookHost: text("itp_webhook_host"),
    itpPayloadDtoJson: jsonb("itp_payload_dto_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    itpRequestedAt: utcTimestamp("itp_requested_at").notNull().defaultNow(),
    itpFulfilledAt: utcTimestamp("itp_fulfilled_at"),
    itpUpdatedAt: utcTimestamp("itp_updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_it_provisioning_tickets_org_ref").on(
      t.itpOrgId,
      t.itpTicketRef
    ),
    index("ix_it_provisioning_tickets_org_emp").on(t.itpOrgId, t.itpEmpId),
    tenantIsolationPolicy("it_provisioning_tickets", t.itpOrgId),
  ]
).enableRLS();
