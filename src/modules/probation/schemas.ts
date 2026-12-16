import { z } from "zod";

const milestoneItemSchema = z
  .object({
    dayOffset: z.number().int().min(1).max(365),
    kind: z.enum(["CHECK_IN", "FORMAL_EVALUATION"]),
    title: z.string().min(3).max(160),
  })
  .strict();

const rubricItemSchema = z
  .object({
    criterionCode: z.string().min(2).max(32),
    domain: z.string().min(3).max(160),
    targetMetric: z.string().min(5).max(500),
    weightPercent: z.number().int().min(1).max(100),
  })
  .strict();

export const saveProbationTemplateSchema = z
  .object({
    editingPrbId: z.string().uuid().nullable().optional(),
    prb_code: z.string().min(3).max(64),
    prb_name: z.string().min(3).max(160),
    prb_jurisdiction: z.enum(["PH", "GLOBAL"]),
    prb_max_duration_days: z.number().int().min(1).max(400),
    prb_description: z.string().max(1000).default(""),
    prb_milestones: z.array(milestoneItemSchema).min(1).max(12),
    prb_rubric_criteria: z.array(rubricItemSchema).min(1).max(12),
  })
  .strict();

export const submitProbationRecommendationSchema = z
  .object({
    pplId: z.string().uuid(),
    recommendation: z.enum([
      "PASS",
      "COACHING_NEEDED",
      "RECOMMEND_REGULARIZATION",
      "RECOMMEND_NON_REGULARIZATION",
    ]),
    supervisorNotes: z.string().min(10).max(4000),
  })
  .strict();

export const finalizeProbationOutcomeSchema = z
  .object({
    pplId: z.string().uuid(),
    finalOutcome: z.enum([
      "REGULARIZE",
      "CONTINUE_PROBATION",
      "EXTEND_PROBATION",
      "NON_REGULARIZE",
    ]),
    extendedEndDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    extensionDocId: z.string().uuid().nullable().optional(),
    outcomeNotes: z.string().max(4000).optional(),
    confirmationChecked: z.boolean().optional(),
  })
  .strict();

export const acknowledgeProbationSchema = z
  .object({
    pplId: z.string().uuid(),
    consentChecked: z.boolean(),
    typedSignature: z.string().min(2).max(160),
  })
  .strict();

export const probeProbationLockSchema = z
  .object({
    pplId: z.string().uuid(),
  })
  .strict();
