import { z } from "zod";

export const UUID_PARAM_SCHEMA = z
  .string()
  .uuid("Identifier must be a valid UUID.");

const ISO_DATE_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format.");

export const performanceViewSchema = z.enum(["hr", "team", "me"]);

export const perfCycleKindSchema = z.enum([
  "ANNUAL",
  "SEMI_ANNUAL",
  "QUARTERLY",
  "CUSTOM",
]);

export const perfCycleStatusSchema = z.enum([
  "DRAFT",
  "GOAL_SETTING",
  "SELF_REVIEW",
  "MANAGER_REVIEW",
  "CALIBRATION",
  "CLOSED",
]);

export const perfGoalKindSchema = z.enum(["OKR", "KPI", "COMPETENCY"]);

export const perfGoalStatusSchema = z.enum([
  "DRAFT",
  "ACTIVE",
  "LOCKED",
  "COMPLETED",
  "CANCELLED",
]);

export const perfRatingBandSchema = z.enum([
  "EXCEEDS_EXPECTATIONS",
  "MEETS_EXPECTATIONS",
  "PARTIALLY_MEETS",
  "NEEDS_IMPROVEMENT",
]);

export const performanceKeyResultSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    metric: z.string().trim().min(1).max(160),
    target: z.string().trim().min(1).max(120),
    progressPct: z.number().int().min(0).max(100),
  })
  .strict();

export const createPerformanceCycleSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(
        /^[A-Za-z0-9_-]+$/,
        "Cycle code may only contain letters, numbers, hyphens, and underscores."
      ),
    title: z.string().trim().min(3).max(120),
    kind: perfCycleKindSchema.default("ANNUAL"),
    periodStartDate: ISO_DATE_SCHEMA,
    periodEndDate: ISO_DATE_SCHEMA,
    selfReviewDueDate: ISO_DATE_SCHEMA,
    managerReviewDueDate: ISO_DATE_SCHEMA,
    calibrationDueDate: ISO_DATE_SCHEMA,
    initialStatus: z.enum(["DRAFT", "GOAL_SETTING"]).default("GOAL_SETTING"),
    ratingScaleMax: z.number().int().min(3).max(5).default(5),
    requireWeightSum100: z.boolean().default(true),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.periodEndDate < val.periodStartDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["periodEndDate"],
        message: "periodEndDate must be on or after periodStartDate.",
      });
    }
    if (val.managerReviewDueDate < val.selfReviewDueDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["managerReviewDueDate"],
        message: "managerReviewDueDate must be on or after selfReviewDueDate.",
      });
    }
    if (val.calibrationDueDate < val.managerReviewDueDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["calibrationDueDate"],
        message: "calibrationDueDate must be on or after managerReviewDueDate.",
      });
    }
  });

export const updateCycleStatusSchema = z
  .object({
    status: perfCycleStatusSchema,
  })
  .strict();

export const createPerformanceGoalSchema = z
  .object({
    pcyId: UUID_PARAM_SCHEMA,
    empId: UUID_PARAM_SCHEMA.optional(),
    kind: perfGoalKindSchema.default("OKR"),
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().max(1500).default(""),
    keyResults: z.array(performanceKeyResultSchema).max(10).default([]),
    weightPct: z.number().int().min(1).max(100),
    progressPct: z.number().int().min(0).max(100).default(0),
    status: z.enum(["DRAFT", "ACTIVE"]).default("ACTIVE"),
  })
  .strict();

export const updatePerformanceGoalSchema = z
  .object({
    kind: perfGoalKindSchema.optional(),
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().trim().max(1500).optional(),
    keyResults: z.array(performanceKeyResultSchema).max(10).optional(),
    weightPct: z.number().int().min(1).max(100).optional(),
    progressPct: z.number().int().min(0).max(100).optional(),
    status: z.enum(["DRAFT", "ACTIVE", "CANCELLED"]).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one goal field to update.",
  });

export const submitSelfReviewSchema = z
  .object({
    selfSummary: z.string().trim().min(5).max(3000),
    scores: z
      .array(
        z
          .object({
            pglId: UUID_PARAM_SCHEMA,
            scoreX100: z.number().int().min(100).max(500),
            progressPct: z.number().int().min(0).max(100).optional(),
          })
          .strict()
      )
      .min(1)
      .max(50),
  })
  .strict();

export const submitManagerReviewSchema = z
  .object({
    managerSummary: z.string().trim().min(5).max(3000),
    managerStrengths: z.string().trim().min(3).max(2000),
    managerGrowthAreas: z.string().trim().min(3).max(2000),
    scores: z
      .array(
        z
          .object({
            pglId: UUID_PARAM_SCHEMA,
            scoreX100: z.number().int().min(100).max(500),
          })
          .strict()
      )
      .min(1)
      .max(50),
  })
  .strict();

export const calibrateReviewSchema = z
  .object({
    calibratedScoreX100: z.number().int().min(100).max(500),
    calibratedRatingBand: perfRatingBandSchema.optional(),
    calibrationNotes: z.string().trim().min(3).max(2000),
  })
  .strict();

export const acknowledgeReviewSchema = z
  .object({
    consentChecked: z.boolean(),
    typedLegalName: z.string().trim().min(2).max(160),
    employeeComment: z.string().trim().max(2000).optional().default(""),
  })
  .strict();
