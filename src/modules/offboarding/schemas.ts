import { z } from "zod";

export const UUID_PARAM_SCHEMA = z.string().uuid("Must be a valid UUID.");

const ISO_DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.");

export const offboardingViewSchema = z.enum(["hr", "team", "me"]);

export const offboardingExportTypeSchema = z.enum(["clearances", "assets"]);

export const assetCategorySchema = z.enum([
  "LAPTOP",
  "MONITOR",
  "ACCESS_BADGE",
  "HARDWARE_SECURITY_KEY",
  "MOBILE_DEVICE",
  "PERIPHERAL",
  "OTHER",
]);

export const assetStatusSchema = z.enum([
  "AVAILABLE",
  "ASSIGNED",
  "RETURN_PENDING",
  "RETURNED",
  "LOST_OR_DAMAGED",
  "RETIRED",
]);

export const offboardingReasonSchema = z.enum([
  "VOLUNTARY_RESIGNATION",
  "INVOLUNTARY_TERMINATION",
  "END_OF_CONTRACT",
  "PROBATION_NON_REGULARIZATION",
  "RETIREMENT",
  "MUTUAL_SEPARATION",
]);

export const clearanceDepartmentParamSchema = z.enum([
  "IT_ASSETS",
  "FINANCE",
  "MANAGER_HANDOVER",
  "HR_DOCUMENTS",
]);

export const clearanceItemStatusSchema = z.enum([
  "PENDING",
  "CLEARED",
  "WAIVED",
  "BLOCKED",
]);

export const createAssetSchema = z
  .object({
    assetTag: z.string().trim().min(2).max(64),
    category: assetCategorySchema,
    modelName: z.string().trim().min(2).max(160),
    serialNumber: z.string().trim().max(120).optional().nullable(),
    status: assetStatusSchema.optional().default("AVAILABLE"),
    assignedEmpId: UUID_PARAM_SCHEMA.optional().nullable(),
    assignedOuId: UUID_PARAM_SCHEMA.optional().nullable(),
    replacementValueCentavos: z
      .number()
      .int("Replacement value must be an integer in centavos.")
      .min(0)
      .max(500_000_000)
      .optional()
      .default(0),
    notes: z.string().trim().max(1000).optional().default(""),
  })
  .strict();

export const updateAssetSchema = z
  .object({
    modelName: z.string().trim().min(2).max(160).optional(),
    serialNumber: z.string().trim().max(120).optional().nullable(),
    status: assetStatusSchema.optional(),
    assignedEmpId: UUID_PARAM_SCHEMA.optional().nullable(),
    assignedOuId: UUID_PARAM_SCHEMA.optional().nullable(),
    returnCondition: z.string().trim().max(256).optional().nullable(),
    replacementValueCentavos: z
      .number()
      .int("Replacement value must be an integer in centavos.")
      .min(0)
      .max(500_000_000)
      .optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const createOffboardingCaseSchema = z
  .object({
    empId: UUID_PARAM_SCHEMA,
    reason: offboardingReasonSchema,
    noticeDate: ISO_DATE_SCHEMA,
    lastWorkingDate: ISO_DATE_SCHEMA,
    successorEmpId: UUID_PARAM_SCHEMA.optional().nullable(),
    exitNotes: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

export const updateClearanceSchema = z
  .object({
    status: clearanceItemStatusSchema,
    signoffNotes: z.string().trim().max(1000).optional().default(""),
  })
  .strict();

export const executeKillSwitchSchema = z
  .object({
    successorEmpId: UUID_PARAM_SCHEMA.optional().nullable(),
  })
  .strict();

export const clearFinalPaySchema = z
  .object({
    finalPayPayrollPeriodId: UUID_PARAM_SCHEMA.optional().nullable(),
    postAssetDeductionToPayroll: z.boolean().optional().default(false),
  })
  .strict();

export const completeCaseSchema = z.object({}).strict();

/**
 * Strictly accepts only the opt-in `includeCompensation` flag (defaults false).
 * Compensation figures are ALWAYS derived server-side from `employee_compensation`.
 */
export const issueCoeSchema = z
  .object({
    includeCompensation: z.boolean().optional().default(false),
  })
  .strict();
