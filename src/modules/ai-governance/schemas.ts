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

export type ActivateAiPiaInput = z.infer<typeof activateAiPiaSchema>;
export type RevokeAiPiaInput = z.infer<typeof revokeAiPiaSchema>;
export type DecidePrecheckInput = z.infer<typeof decidePrecheckSchema>;
export type ListPrechecksQuery = z.infer<typeof listPrechecksQuerySchema>;
export type ExplainGuardrailInput = z.infer<typeof explainGuardrailSchema>;
export type ListExplanationsQuery = z.infer<typeof listExplanationsQuerySchema>;
export type SubmitExplanationFeedbackInput = z.infer<
  typeof submitExplanationFeedbackSchema
>;
