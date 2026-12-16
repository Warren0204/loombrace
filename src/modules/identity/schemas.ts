import { z } from "zod";

const setupOrgUnitInputSchema = z
  .object({
    ou_id: z.string().min(1).max(128),
    ou_org_id: z.string().min(1).max(128).optional(),
    ou_parent_id: z.string().min(1).max(128).nullable(),
    ou_name: z.string().min(2).max(64),
    ou_slug: z.string().min(1).max(64).optional(),
    ou_materialized_path: z.string().min(1).max(512).optional(),
    ou_depth: z.number().int().min(0).max(5).optional(),
    ou_is_root: z.boolean().optional(),
  })
  .strict();

export const applyOrgSetupSchema = z
  .object({
    org_name: z.string().min(2).max(120),
    org_default_timezone: z.string().min(3).max(64),
    org_compliance_profile: z.enum(["PH_DOLE_RA10173", "GLOBAL_REMOTE"]),
    org_scale_preset: z.enum(["FLAT_SME", "DEPARTMENTAL_SME", "MULTI_SITE_BPO"]).optional(),
    org_units: z.array(setupOrgUnitInputSchema).min(1).max(50),
    pol_email_mode: z.enum([
      "CORPORATE_DOMAIN_ONLY",
      "PERSONAL_EMAIL_MFA_REQUIRED",
    ]),
    pol_idle_timeout_minutes: z.number().int().min(15).max(60),
    dmn_hostname: z.string().max(253),
    dmn_status: z.enum(["PENDING_VERIFICATION", "VERIFIED"]).optional(),
    shf_name: z.string().min(2).max(120),
    shf_start_local: z.string().regex(/^\d{2}:\d{2}$/),
    shf_end_local: z.string().regex(/^\d{2}:\d{2}$/),
    shf_meal_duration_mins: z.number().int().min(20).max(180),
    shf_meal_start_offset_mins: z.number().int().min(0).max(300),
    shf_short_break_duration_mins: z.number().int().min(5).max(20),
    shf_meal_is_paid: z.boolean(),
    shf_sec7_exception_reason: z.enum([
      "NONE",
      "NON_MANUAL_WORK",
      "CONTINUOUS_16H_OPS",
      "URGENT_EMERGENCY_WORK",
      "PERISHABLE_GOODS",
    ]),
  })
  .strict();

export const verifyDomainTxtSchema = z
  .object({
    hostname: z.string().min(3).max(253),
  })
  .strict();

export const createOrgUnitSchema = z
  .object({
    parentOuId: z.string().uuid(),
    name: z.string().min(2).max(64),
  })
  .strict();

export const renameOrgUnitSchema = z
  .object({
    ouId: z.string().uuid(),
    name: z.string().min(2).max(64),
  })
  .strict();

export const archiveOrgUnitSchema = z
  .object({
    ouId: z.string().uuid(),
  })
  .strict();

const createGroupActionSchema = z
  .object({
    action: z.literal("CREATE_GROUP"),
    name: z.string().min(3).max(80),
    code: z.string().min(2).max(64),
    rank: z.number().int().min(1).max(99),
    description: z.string().max(500).default(""),
    capabilities: z.array(z.string().min(3).max(80)).min(1).max(50),
  })
  .strict();

const assignScopeActionSchema = z
  .object({
    action: z.literal("ASSIGN_SCOPE"),
    targetMemId: z.string().uuid(),
    grpId: z.string().uuid(),
    ouId: z.string().uuid(),
    includeChildren: z.boolean(),
  })
  .strict();

const revokeScopeActionSchema = z
  .object({
    action: z.literal("REVOKE_SCOPE"),
    mgsId: z.string().uuid(),
  })
  .strict();

const promoteOwnerActionSchema = z
  .object({
    action: z.literal("PROMOTE_OWNER"),
    targetMemId: z.string().uuid(),
  })
  .strict();

const demoteOwnerActionSchema = z
  .object({
    action: z.literal("DEMOTE_OWNER"),
    targetMemId: z.string().uuid(),
    fallbackGrpCode: z.string().min(2).max(64).optional(),
  })
  .strict();

const updateEmailPolicyActionSchema = z
  .object({
    action: z.literal("UPDATE_EMAIL_POLICY"),
    pol_email_mode: z.enum([
      "CORPORATE_DOMAIN_ONLY",
      "PERSONAL_EMAIL_MFA_REQUIRED",
    ]),
    pol_idle_timeout_minutes: z.number().int().min(15).max(60),
    dmn_hostname: z.string().max(253),
  })
  .strict();

export const governanceActionSchema = z.discriminatedUnion("action", [
  createGroupActionSchema,
  assignScopeActionSchema,
  revokeScopeActionSchema,
  promoteOwnerActionSchema,
  demoteOwnerActionSchema,
  updateEmailPolicyActionSchema,
]);

const addEmployeeActionSchema = z
  .object({
    action: z.literal("ADD_EMPLOYEE"),
    emp_code: z.string().min(2).max(64),
    emp_legal_full_name: z.string().min(2).max(160),
    emp_job_title: z.string().min(2).max(160),
    emp_email: z.string().min(5).max(254),
    emp_ou_id: z.string().uuid(),
    emp_reports_to_emp_id: z.string().uuid().nullable(),
    emp_employment_type: z.enum(["REGULAR", "PROBATIONARY"]),
    is_attendance_tracked: z.boolean(),
  })
  .strict();

const bulkCsvImportActionSchema = z
  .object({
    action: z.literal("BULK_CSV_IMPORT"),
    csvText: z.string().min(10).max(250_000),
  })
  .strict();

const reassignManagerActionSchema = z
  .object({
    action: z.literal("REASSIGN_MANAGER"),
    empId: z.string().uuid(),
    proposedManagerEmpId: z.string().uuid().nullable(),
  })
  .strict();

const toggleAttendanceTrackedActionSchema = z
  .object({
    action: z.literal("TOGGLE_ATTENDANCE_TRACKED"),
    empId: z.string().uuid(),
  })
  .strict();

const offboardEmployeeActionSchema = z
  .object({
    action: z.literal("OFFBOARD_EMPLOYEE"),
    empId: z.string().uuid(),
    replacementManagerEmpId: z.string().uuid().nullable(),
  })
  .strict();

export const rosterActionSchema = z.discriminatedUnion("action", [
  addEmployeeActionSchema,
  bulkCsvImportActionSchema,
  reassignManagerActionSchema,
  toggleAttendanceTrackedActionSchema,
  offboardEmployeeActionSchema,
]);
