import { z } from "zod";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const leaveCategorySchema = z.enum([
  "PH_SIL",
  "VACATION",
  "SICK",
  "PH_MATERNITY",
  "PH_PATERNITY",
  "PH_SOLO_PARENT",
  "PH_VAWC",
  "PH_MAGNA_CARTA",
  "UNPAID_LWOP",
  "GLOBAL_PTO",
  "OTHER",
]);

export const leaveAccrualMethodSchema = z.enum([
  "ANNUAL_GRANT",
  "MONTHLY_ACCRUAL",
  "STATUTORY_EVENT",
]);

export const leaveJurisdictionSchema = z.enum(["PH", "GLOBAL"]);

export const leaveHalfDaySlotSchema = z.enum(["FIRST_HALF", "SECOND_HALF"]);

export const createLeavePolicySchema = z
  .object({
    lvpCode: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(
        /^[A-Z0-9_-]+$/,
        "Policy code must contain uppercase letters, numbers, underscores, or hyphens only."
      ),
    lvpName: z.string().trim().min(2).max(160),
    lvpCategory: leaveCategorySchema,
    lvpJurisdiction: leaveJurisdictionSchema.default("PH"),
    lvpIsPaid: z.boolean().default(true),
    lvpIsStatutory: z.boolean().default(false),
    lvpAnnualEntitlementDays: z.number().min(0).max(366),
    lvpAccrualMethod: leaveAccrualMethodSchema.default("ANNUAL_GRANT"),
    lvpMaxCarryOverDays: z.number().min(0).max(366).default(0),
    lvpIsConvertibleToCash: z.boolean().default(false),
    lvpMinTenureMonths: z.number().int().min(0).max(240).default(0),
    lvpRequiresAttachment: z.boolean().default(false),
    lvpAttachmentIsMedicalSpi: z.boolean().default(false),
    lvpAllowHalfDay: z.boolean().default(true),
    lvpIsActive: z.boolean().default(true),
  })
  .strict();

export const updateLeavePolicySchema = z
  .object({
    lvpName: z.string().trim().min(2).max(160).optional(),
    lvpIsPaid: z.boolean().optional(),
    lvpIsStatutory: z.boolean().optional(),
    lvpAnnualEntitlementDays: z.number().min(0).max(366).optional(),
    lvpAccrualMethod: leaveAccrualMethodSchema.optional(),
    lvpMaxCarryOverDays: z.number().min(0).max(366).optional(),
    lvpIsConvertibleToCash: z.boolean().optional(),
    lvpMinTenureMonths: z.number().int().min(0).max(240).optional(),
    lvpRequiresAttachment: z.boolean().optional(),
    lvpAttachmentIsMedicalSpi: z.boolean().optional(),
    lvpAllowHalfDay: z.boolean().optional(),
    lvpIsActive: z.boolean().optional(),
  })
  .strict();

export const submitLeaveRequestSchema = z
  .object({
    lvpId: z.string().uuid(),
    startDate: z
      .string()
      .trim()
      .regex(ISO_DATE_RE, "startDate must be formatted as YYYY-MM-DD."),
    endDate: z
      .string()
      .trim()
      .regex(ISO_DATE_RE, "endDate must be formatted as YYYY-MM-DD."),
    isHalfDay: z.boolean().default(false),
    halfDaySlot: leaveHalfDaySlotSchema.nullable().optional(),
    reason: z.string().trim().min(3).max(500),
    lvrAttachmentDocId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const decideLeaveRequestSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    decisionNotes: z.string().trim().max(500).optional().default(""),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.decision === "REJECTED" && val.decisionNotes.trim().length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["decisionNotes"],
        message: "Rejection requires decision notes of at least 3 characters.",
      });
    }
  });

export const cancelLeaveRequestSchema = z
  .object({
    reason: z.string().trim().max(300).optional().default(""),
  })
  .strict();

export const adjustLeaveBalanceSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("MANUAL_ADJUSTMENT"),
      empId: z.string().uuid(),
      lvpId: z.string().uuid(),
      cycleYear: z.number().int().min(2020).max(2100),
      deltaDays: z
        .number()
        .min(-365)
        .max(365)
        .refine((n) => n !== 0, "Adjustment deltaDays must be non-zero."),
      reasonCode: z
        .string()
        .trim()
        .min(2)
        .max(64)
        .regex(
          /^[A-Z0-9_-]+$/,
          "reasonCode must be an uppercase operational code (A-Z, 0-9, _, -)."
        )
        .default("HR_CORRECTION"),
    })
    .strict(),
  z
    .object({
      action: z.literal("RUN_MONTHLY_ACCRUAL"),
      cycleYear: z.number().int().min(2020).max(2100),
      empId: z.string().uuid().optional(),
      lvpId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("RUN_ANNUAL_GRANT"),
      cycleYear: z.number().int().min(2020).max(2100),
      empId: z.string().uuid().optional(),
      lvpId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("RUN_YEAR_END_CLOSE"),
      cycleYear: z.number().int().min(2020).max(2099),
      empId: z.string().uuid(),
      lvpId: z.string().uuid(),
    })
    .strict(),
]);
