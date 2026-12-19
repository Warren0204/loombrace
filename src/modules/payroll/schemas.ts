import { z } from "zod";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD_CODE_RE = /^[A-Za-z0-9_-]{3,32}$/;

const safeIsoDateSchema = z
  .string()
  .trim()
  .regex(ISO_DATE_RE, "Date must be formatted as YYYY-MM-DD.")
  .refine((val) => {
    const [y, m, d] = val.split("-").map((v) => Number.parseInt(v, 10));
    const dt = new Date(Date.UTC(y, m - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d
    );
  }, "Date must be a valid calendar date.");

export const payrollPayFrequencySchema = z.enum(["SEMI_MONTHLY", "MONTHLY"]);
export const payrollStatutoryHalfSchema = z.enum([
  "FIRST_HALF",
  "SECOND_HALF",
  "FULL_MONTH",
]);
export const payrollJurisdictionSchema = z.enum(["PH", "GLOBAL"]);
export const payrollAdjustmentKindSchema = z.enum([
  "TAXABLE_EARNING",
  "NON_TAXABLE_ALLOWANCE",
  "SIL_CASH_CONVERSION",
  "THIRTEENTH_MONTH_PAYOUT",
  "LOAN_DEDUCTION",
  "OTHER_DEDUCTION",
]);
export const payrollExportTypeSchema = z.enum([
  "register",
  "bank",
  "sss",
  "philhealth",
  "pagibig",
  "bir",
]);

export const upsertCompensationSchema = z
  .object({
    currency: z.enum(["PHP", "USD"]).default("PHP"),
    payFrequency: payrollPayFrequencySchema.default("SEMI_MONTHLY"),
    monthlyBasicCentavos: z
      .number()
      .int("Monthly basic must be integer centavos.")
      .min(0, "Monthly basic cannot be negative.")
      .max(10_000_000_000, "Monthly basic exceeds allowed limit."),
    deMinimisMonthlyCentavos: z
      .number()
      .int("De minimis must be integer centavos.")
      .min(0, "De minimis cannot be negative.")
      .max(1_000_000_000)
      .default(0),
    taxableAllowanceMonthlyCentavos: z
      .number()
      .int("Taxable allowance must be integer centavos.")
      .min(0, "Taxable allowance cannot be negative.")
      .max(1_000_000_000)
      .default(0),
    workDaysPerYear: z.union([z.literal(261), z.literal(313)]).default(261),
    isMwe: z.boolean().default(false),
    sssExempt: z.boolean().default(false),
    philhealthExempt: z.boolean().default(false),
    pagibigExempt: z.boolean().default(false),
    bankName: z.string().trim().max(80).nullable().optional(),
    bankAccountNumber: z.string().trim().max(64).nullable().optional(),
    effectiveFrom: safeIsoDateSchema,
  })
  .strict();

export const createPayrollPeriodSchema = z
  .object({
    prpCode: z
      .string()
      .trim()
      .regex(
        PERIOD_CODE_RE,
        "Period code must be 3–32 characters (letters, numbers, underscore, or hyphen)."
      ),
    prpLabel: z.string().trim().min(3).max(120),
    jurisdiction: payrollJurisdictionSchema.default("PH"),
    payFrequency: payrollPayFrequencySchema.default("SEMI_MONTHLY"),
    statutoryHalf: payrollStatutoryHalfSchema.default("FIRST_HALF"),
    cutoffStartDate: safeIsoDateSchema,
    cutoffEndDate: safeIsoDateSchema,
    payDate: safeIsoDateSchema,
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.cutoffEndDate < val.cutoffStartDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cutoffEndDate"],
        message: "Cutoff end date must be on or after cutoff start date.",
      });
    }
    if (val.payDate < val.cutoffEndDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["payDate"],
        message: "Pay date must be on or after cutoff end date.",
      });
    }
    if (val.payFrequency === "MONTHLY" && val.statutoryHalf !== "FULL_MONTH") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["statutoryHalf"],
        message: "Monthly payroll periods must use FULL_MONTH statutory allocation.",
      });
    }
    if (
      val.payFrequency === "SEMI_MONTHLY" &&
      val.statutoryHalf === "FULL_MONTH"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["statutoryHalf"],
        message:
          "Semi-monthly payroll periods must use FIRST_HALF or SECOND_HALF allocation.",
      });
    }
  });

export const createPayrollAdjustmentSchema = z
  .object({
    empId: z.string().uuid("Employee identifier must be a valid UUID."),
    kind: payrollAdjustmentKindSchema,
    label: z.string().trim().min(2).max(120),
    amountCentavos: z
      .number()
      .int("Adjustment amount must be integer centavos.")
      .positive("Adjustment amount must be greater than zero.")
      .max(10_000_000_000),
    sourceRef: z.string().trim().max(120).nullable().optional(),
  })
  .strict();

export const finalizePayrollPeriodSchema = z
  .object({
    confirmationChecked: z.boolean(),
  })
  .strict();
