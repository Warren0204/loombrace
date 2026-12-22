import { z } from "zod";

const UUID_SCHEMA = z.string().uuid("Must be a valid UUID.");

export const vaultUploadIntentSchema = z
  .object({
    docId: UUID_SCHEMA.optional(),
    empId: UUID_SCHEMA.optional(),
    docCategory: z
      .enum([
        "GOV_SSS",
        "GOV_PHILHEALTH",
        "GOV_PAGIBIG",
        "GOV_TIN_BIR1902",
        "GOV_BIR2316",
        "GOV_PSA",
        "GOV_NBI",
        "HEALTH_PEME",
        "CONTRACT_OFFER",
        "DAY1_STANDARDS",
        "NDA_IP",
        "PRIVACY_CONSENT",
        "HANDBOOK_POLICY",
        "PROBATION_EVAL",
        "PROBATION_EXTENSION",
        "NOTARIZED_ENF_DOC",
        "GLOBAL_TAX_ID",
        "GLOBAL_RTW_ID",
        "PERFORMANCE_REVIEW",
        "CERTIFICATE_OF_EMPLOYMENT",
        "OTHER",
      ])
      .optional(),
    docTitle: z.string().trim().min(2).max(200).optional(),
    fileName: z.string().trim().min(1).max(160),
    mimeType: z.string().trim().min(3).max(128),
    sizeBytes: z.number().int().positive().max(200_000_000),
  })
  .strict();

export const vaultUploadCompleteSchema = z
  .object({
    docId: UUID_SCHEMA,
    expectedMimeType: z.string().trim().min(3).max(128).optional(),
    /**
     * Strictly permitted ONLY when `storageMode === "memory"` (CI / unconfigured S3).
     * Hard-rejected with `422_INLINE_PAYLOAD_FORBIDDEN` when live S3/R2 is active.
     */
    inlineBase64: z.string().min(1).max(25_000_000).optional(),
  })
  .strict();

export const vaultPresignGetSchema = z
  .object({
    simulateBurstCount: z.number().int().min(1).max(30).optional(),
  })
  .strict();

export const vaultReviewDocumentSchema = z
  .object({
    decision: z.enum(["VERIFIED", "NEEDS_RESUBMISSION", "WAIVED"]),
    rejectionReason: z.string().trim().max(1000).optional(),
    waiverDueAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "waiverDueAt must use YYYY-MM-DD format.")
      .optional(),
  })
  .strict();

export const vaultChecklistSwapSchema = z
  .object({
    empId: UUID_SCHEMA,
    targetTemplateCode: z.string().trim().min(2).max(80),
  })
  .strict();

export const vaultLegalHoldSchema = z
  .object({
    enableHold: z.boolean(),
    reason: z.string().trim().max(1000).optional().default(""),
  })
  .strict();

export const vaultDisposeDocumentSchema = z
  .object({
    confirmed: z.boolean(),
  })
  .strict();

export const vaultEsignSignSchema = z
  .object({
    consentChecked: z.boolean(),
    typedSignature: z.string().trim().min(1).max(180),
  })
  .strict();

export const vaultEnfArchiveSchema = z
  .object({
    provider: z.string().trim().min(2).max(80).default("Twala"),
    docNotaryCommissionNo: z.string().trim().min(5).max(120),
    docEdstStampRef: z.string().trim().min(5).max(120),
    docRenVideoRef: z.string().trim().max(180).optional().nullable(),
    fileName: z.string().trim().min(5).max(160),
    /** Optional base64 PDF/A buffer when HR uploads the returned notarized file inline. */
    pdfBase64: z.string().min(1).max(25_000_000).optional(),
  })
  .strict();

export const vaultDolePacketSchema = z
  .object({
    includePendingExceptions: z.boolean().optional(),
  })
  .strict();

export const onboardingInviteSchema = z
  .object({
    empLegalFullName: z.string().trim().min(2).max(160),
    empJobTitle: z.string().trim().min(2).max(160),
    empPersonalEmail: z.string().trim().min(5).max(254),
    empOuId: UUID_SCHEMA,
    empReportsToEmpId: UUID_SCHEMA,
    checklistTemplateCode: z.string().trim().min(2).max(80).default("PH_STANDARD"),
    empTargetStartDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "empTargetStartDate must use YYYY-MM-DD format."),
  })
  .strict();

export const onboardingItTicketSchema = z
  .object({
    empId: UUID_SCHEMA,
    proposedEmail: z.string().trim().min(5).max(254),
    optionalWebhookUrl: z.string().trim().max(512).optional().default(""),
  })
  .strict();

export const onboardingPromoteSchema = z
  .object({
    empId: UUID_SCHEMA,
    corporateEmail: z.string().trim().min(5).max(254),
  })
  .strict();

export const preBoardingProfileUpdateSchema = z
  .object({
    legalFullName: z.string().trim().min(1).max(160),
    residentialAddress: z.string().trim().min(1).max(400),
    emergencyContactName: z.string().trim().min(1).max(160),
    emergencyContactPhone: z.string().trim().min(1).max(40),
    sssNumber: z.string().trim().max(40).optional().default(""),
    philHealthNumber: z.string().trim().max(40).optional().default(""),
    pagIbigNumber: z.string().trim().max(40).optional().default(""),
    tinNumber: z.string().trim().max(40).optional().default(""),
    globalTaxId: z.string().trim().max(40).optional().default(""),
  })
  .strict();

export const preBoardingUploadIntentSchema = z
  .object({
    docId: UUID_SCHEMA,
    fileName: z.string().trim().min(1).max(160),
    mimeType: z.string().trim().min(3).max(128),
    sizeBytes: z.number().int().positive().max(200_000_000),
  })
  .strict();

export const preBoardingUploadCompleteSchema = z
  .object({
    docId: UUID_SCHEMA,
    expectedMimeType: z.string().trim().min(3).max(128).optional(),
    inlineBase64: z.string().min(1).max(25_000_000).optional(),
  })
  .strict();

export const realtimeTokenRequestSchema = z
  .object({
    requestedChannels: z.array(z.string().trim().min(1).max(160)).max(32).optional(),
  })
  .strict();
