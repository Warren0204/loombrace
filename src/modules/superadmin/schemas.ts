import { z } from "zod";

const uuidSchema = z.string().uuid();

export const entitlementOverridesSchema = z
  .object({
    grandfathered_unit_rate: z.number().finite().positive().optional(),
    currency: z.enum(["PHP", "USD"]).optional(),
    locked_months: z.number().int().min(1).max(120).optional(),
    contract_ref: z.string().trim().min(2).max(120).optional(),
    notes: z.string().trim().max(400).optional(),
  })
  .strict();

export const guidedPilotProvisionSchema = z
  .object({
    orgName: z.string().trim().min(2).max(120),
    orgSlug: z.string().trim().min(2).max(64),
    jurisdiction: z.enum(["PH", "GLOBAL"]),
    defaultTimezone: z.string().trim().min(3).max(64),
    founderEmail: z.string().trim().min(5).max(254),
    dpoContactEmail: z.string().trim().max(254).optional(),
    corporateDomain: z.string().trim().max(253).optional(),
    maxActiveEmployees: z.number().int().min(1).max(100_000),
    maxStorageBytes: z.number().int().positive(),
    maxFileBytes: z.number().int().positive(),
    maxOutboundEmails: z.number().int().min(0).max(1_000_000).optional(),
    durationDays: z.number().int().min(1).max(365).optional(),
  })
  .strict();

export const offlineInvoiceActivationSchema = z
  .object({
    orgId: uuidSchema,
    invoiceRef: z.string().trim().min(1).max(120),
    currency: z.enum(["PHP", "USD"]),
    billingInterval: z.enum(["MONTHLY", "ANNUAL"]),
    seatQuantity: z.number().int().min(1).max(100_000),
    maxActiveEmployees: z.number().int().min(1).max(100_000),
    maxStorageBytes: z.number().int().positive(),
    maxFileBytes: z.number().int().positive(),
    maxOutboundEmails: z.number().int().min(0).max(1_000_000),
    overrides: entitlementOverridesSchema.nullable().optional(),
    providerEventId: z.string().trim().min(3).max(160).optional(),
  })
  .strict();

export const tenantSuspensionSchema = z
  .object({
    action: z.enum(["SUSPEND", "REACTIVATE"]),
    reason: z.string().max(500),
    confirmed: z.boolean(),
  })
  .strict();

export const recoveryIssueTokenSchema = z
  .object({
    orgId: uuidSchema,
  })
  .strict();

export const recoveryVerifyDnsSchema = z
  .object({
    orgId: uuidSchema,
    observedTxtValue: z.string().max(256).optional(),
  })
  .strict();

export const recoveryTransferSchema = z
  .object({
    orgId: uuidSchema,
    legalProof: z
      .object({
        boardResolutionRef: z.string().max(160),
        legalProofSha256: z.string().max(160),
        notaryCommissionNo: z.string().max(120),
        edstReference: z.string().max(120),
      })
      .strict()
      .optional(),
    observedTxtValue: z.string().max(256).optional(),
    successorEmail: z.string().trim().max(254),
    successorFullName: z.string().trim().max(120).optional(),
    reason: z.string().max(500),
    confirmed: z.boolean(),
  })
  .strict();

export const outboxRetrySchema = z
  .object({
    dispatchNow: z.boolean().optional(),
  })
  .strict();

export const archivePurgeSchema = z.object({}).strict();

export const auditTamperProbeSchema = z
  .object({
    operation: z.enum(["UPDATE", "DELETE"]),
    targetAudId: uuidSchema.optional(),
  })
  .strict();

export const zeroPiiProbeSchema = z
  .object({
    orgId: uuidSchema.nullable().optional(),
    resourceType: z.enum(["VAULT_201_BINARY", "HEALTH_PEME", "EMPLOYEE_SPI"]),
  })
  .strict();
