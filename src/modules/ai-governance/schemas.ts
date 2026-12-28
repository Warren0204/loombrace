import { z } from "zod";

export const aiFeatureScopeSchema = z.enum([
  "DOC_OCR_BLUR",
  "COMPLIANCE_EXPLAINER",
  "ANOMALY_DIGEST",
  "HANDBOOK_RAG",
]);

export const aiGuardrailDomainSchema = z.enum([
  "ATTENDANCE_BREAK",
  "PROBATION",
  "VAULT_RETENTION",
  "ESIGN_NOTARIZATION",
  "PRIVACY_BREACH",
  "OFFBOARDING_PAYROLL",
  "ACCESS_RBAC",
]);

export const aiExplainerFeedbackSchema = z.enum([
  "HELPFUL",
  "FLAGGED_FOR_LEGAL_REVIEW",
]);

export const activateAiPiaSchema = z
  .object({
    piaReferenceCode: z
      .string()
      .trim()
      .min(3, "Enter a PIA reference code (at least 3 characters).")
      .max(64, "PIA reference code cannot exceed 64 characters."),
    piaDpoName: z
      .string()
      .trim()
      .min(2, "Enter the Data Protection Officer name (at least 2 characters).")
      .max(160, "DPO name cannot exceed 160 characters."),
    piaNextReviewDueAt: z.string().trim().min(10).max(64).optional(),
    enabledScopes: z
      .array(aiFeatureScopeSchema)
      .min(1, "Select at least one enabled AI feature scope."),
    supersedeActivePia: z.boolean().optional().default(false),
    zeroTrainingAttested: z.boolean(),
    healthSpiExcludedAttested: z.boolean(),
    humanGateAttested: z.boolean(),
  })
  .strict();

export const revokeAiPiaSchema = z
  .object({
    revokeReason: z
      .string()
      .trim()
      .min(8, "Provide a revocation reason of at least 8 characters.")
      .max(500, "Revocation reason cannot exceed 500 characters."),
  })
  .strict();

export const runDocumentPrecheckSchema = z.object({}).strict();

export const decidePrecheckSchema = z
  .object({
    decision: z.enum(["HUMAN_ACCEPTED", "HUMAN_DISMISSED"]),
    applySuggestedStatus: z.boolean().optional().default(false),
    reviewNote: z.string().trim().max(1000).optional(),
  })
  .strict();

export const listPrechecksQuerySchema = z.object({
  docId: z.string().uuid().optional(),
  decision: z
    .enum([
      "PENDING_REVIEW",
      "HUMAN_ACCEPTED",
      "HUMAN_DISMISSED",
      "SUPERSEDED",
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const explainGuardrailSchema = z
  .object({
    domain: aiGuardrailDomainSchema,
    guardrailCode: z
      .string()
      .trim()
      .min(3, "Guardrail code must be at least 3 characters.")
      .max(96, "Guardrail code cannot exceed 96 characters.")
      .regex(
        /^[A-Z0-9_]+$/,
        "Guardrail code must use uppercase letters, digits, or underscores only."
      ),
    questionNote: z
      .string()
      .trim()
      .max(600, "Scenario question cannot exceed 600 characters.")
      .optional(),
  })
  .strict();

export const listExplanationsQuerySchema = z.object({
  domain: aiGuardrailDomainSchema.optional(),
  feedbackStatus: z
    .enum(["UNREVIEWED", "HELPFUL", "FLAGGED_FOR_LEGAL_REVIEW"])
    .optional(),
  guardrailCode: z.string().trim().max(96).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const submitExplanationFeedbackSchema = z
  .object({
    feedbackStatus: aiExplainerFeedbackSchema,
    feedbackNote: z
      .string()
      .trim()
      .max(1000, "Review note cannot exceed 1000 characters.")
      .optional(),
  })
  .strict();

export const aiAnomalyDigestScopeSchema = z.enum([
  "ALL",
  "PROBATION",
  "ATTENDANCE",
]);

export const aiAnomalyDigestStatusSchema = z.enum([
  "DRAFT",
  "APPROVED_DISPATCHED",
  "DISMISSED",
  "SUPERSEDED",
]);

export const generateAnomalyDigestSchema = z
  .object({
    scope: aiAnomalyDigestScopeSchema.default("ALL"),
    ouId: z.string().uuid().nullable().optional(),
    windowDays: z.number().int().min(1).max(90).optional(),
    windowStartDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format.")
      .optional(),
    windowEndDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format.")
      .optional(),
    supersedeExistingDraft: z.boolean().optional().default(true),
  })
  .strict();

export const listAnomalyDigestsQuerySchema = z.object({
  status: aiAnomalyDigestStatusSchema.optional(),
  scope: aiAnomalyDigestScopeSchema.optional(),
  ouId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const decideAnomalyDigestSchema = z
  .object({
    decision: z.enum(["APPROVED_DISPATCHED", "DISMISSED"]),
    dispatchOutboxNotice: z.boolean().optional().default(false),
    reviewNote: z
      .string()
      .trim()
      .max(1000, "Review note cannot exceed 1000 characters.")
      .optional(),
  })
  .strict();

export const handbookDocumentCategorySchema = z.enum([
  "EMPLOYEE_HANDBOOK",
  "LEAVE_POLICY",
  "ATTENDANCE_BREAKS",
  "CODE_OF_CONDUCT",
  "REMOTE_WORK",
  "SECURITY_PRIVACY",
  "COMPENSATION_BENEFITS",
  "GENERAL_POLICY",
]);

export const handbookAudienceScopeSchema = z.enum([
  "ALL_ACTIVE_STAFF",
  "MANAGERS_AND_HR",
  "HR_ONLY",
]);

export const handbookDocStatusSchema = z.enum([
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
]);

export const handbookFeedbackStatusSchema = z.enum([
  "UNREVIEWED",
  "HELPFUL",
  "FLAGGED_FOR_HR_REVIEW",
]);

const HANDBOOK_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const createHandbookDocumentSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3, "Slug must be at least 3 characters.")
      .max(80, "Slug cannot exceed 80 characters.")
      .regex(
        HANDBOOK_SLUG_REGEX,
        "Slug must use lowercase letters, digits, and single hyphens only."
      ),
    title: z
      .string()
      .trim()
      .min(3, "Handbook title must be at least 3 characters.")
      .max(180, "Handbook title cannot exceed 180 characters."),
    category: handbookDocumentCategorySchema,
    versionLabel: z
      .string()
      .trim()
      .min(1, "Enter a version label (e.g., v1.0).")
      .max(32, "Version label cannot exceed 32 characters."),
    audienceScope: handbookAudienceScopeSchema.default("ALL_ACTIVE_STAFF"),
    effectiveDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format."),
    ouId: z.string().uuid().nullable().optional(),
    sourceMarkdown: z
      .string()
      .trim()
      .min(20, "Provide at least 20 characters of policy Markdown content.")
      .max(60_000, "Handbook content cannot exceed 60,000 characters."),
  })
  .strict();

export const updateHandbookDocumentSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(3)
      .max(80)
      .regex(
        HANDBOOK_SLUG_REGEX,
        "Slug must use lowercase letters, digits, and single hyphens only."
      )
      .optional(),
    title: z.string().trim().min(3).max(180).optional(),
    category: handbookDocumentCategorySchema.optional(),
    versionLabel: z.string().trim().min(1).max(32).optional(),
    audienceScope: handbookAudienceScopeSchema.optional(),
    effectiveDate: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format.")
      .optional(),
    ouId: z.string().uuid().nullable().optional(),
    sourceMarkdown: z.string().trim().min(20).max(60_000).optional(),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one handbook field to update.",
  });

export const publishHandbookDocumentSchema = z
  .object({
    confirmedNoPiiOrHealthSpi: z.boolean(),
  })
  .strict();

export const archiveHandbookDocumentSchema = z.object({}).strict();

export const listHandbookDocumentsQuerySchema = z.object({
  status: handbookDocStatusSchema.optional(),
  category: handbookDocumentCategorySchema.optional(),
  audienceScope: handbookAudienceScopeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const askHandbookQuestionSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(4, "Enter a policy question of at least 4 characters.")
      .max(600, "Policy question cannot exceed 600 characters."),
  })
  .strict();

export const listHandbookQueriesQuerySchema = z.object({
  flaggedOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const submitHandbookFeedbackSchema = z
  .object({
    feedbackStatus: z.enum(["HELPFUL", "FLAGGED_FOR_HR_REVIEW"]),
    feedbackNote: z
      .string()
      .trim()
      .max(1000, "Feedback note cannot exceed 1000 characters.")
      .optional(),
  })
  .strict();

export type ActivateAiPiaInput = z.infer<typeof activateAiPiaSchema>;
export type RevokeAiPiaInput = z.infer<typeof revokeAiPiaSchema>;
export type DecidePrecheckInput = z.infer<typeof decidePrecheckSchema>;
export type ListPrechecksQuery = z.infer<typeof listPrechecksQuerySchema>;
export type ExplainGuardrailInput = z.infer<typeof explainGuardrailSchema>;
export type ListExplanationsQuery = z.infer<typeof listExplanationsQuerySchema>;
export type SubmitExplanationFeedbackInput = z.infer<
  typeof submitExplanationFeedbackSchema
>;
export type GenerateAnomalyDigestInput = z.infer<
  typeof generateAnomalyDigestSchema
>;
export type ListAnomalyDigestsQuery = z.infer<
  typeof listAnomalyDigestsQuerySchema
>;
export type DecideAnomalyDigestInput = z.infer<
  typeof decideAnomalyDigestSchema
>;
export type CreateHandbookDocumentInput = z.infer<
  typeof createHandbookDocumentSchema
>;
export type UpdateHandbookDocumentInput = z.infer<
  typeof updateHandbookDocumentSchema
>;
export type PublishHandbookDocumentInput = z.infer<
  typeof publishHandbookDocumentSchema
>;
export type ListHandbookDocumentsQuery = z.infer<
  typeof listHandbookDocumentsQuerySchema
>;
export type AskHandbookQuestionInput = z.infer<typeof askHandbookQuestionSchema>;
export type ListHandbookQueriesQuery = z.infer<
  typeof listHandbookQueriesQuerySchema
>;
export type SubmitHandbookFeedbackInput = z.infer<
  typeof submitHandbookFeedbackSchema
>;
