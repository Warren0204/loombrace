/**
 * Pure server-side Billing Webhook HMAC-SHA256 Verification, Event Idempotency,
 * and `organization_entitlements` Quota Enforcement (`SEC-14`).
 *
 * Architectural & AppSec Guarantees:
 * - Constant-time HMAC-SHA256 signature verification via `node:crypto`
 *   `timingSafeEqual` (safe on length mismatch, rejects placeholder secrets).
 * - Provider-scoped idempotency matching PostgreSQL `uq_sub_provider_event`
 *   (`(sub_provider, sub_last_provider_event_id)`).
 * - Zero hardcoded plan names: enforces seat, outbound email, OU, and file-byte
 *   limits exclusively from structured `organization_entitlements` columns.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export type BillingWebhookProvider = "HITPAY" | "PADDLE";

export type BillingWebhookSignatureResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly provider: BillingWebhookProvider;
      readonly digestHex: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 500;
      readonly code:
        | "401_INVALID_WEBHOOK_SIGNATURE"
        | "401_MISSING_WEBHOOK_SIGNATURE"
        | "500_WEBHOOK_SECRET_NOT_CONFIGURED";
      readonly message: string;
    };

export type WebhookIdempotencyResult =
  | {
      readonly duplicate: false;
      readonly httpStatus: 200;
      readonly action: "PROCESS";
      readonly idempotencyKey: string;
    }
  | {
      readonly duplicate: true;
      readonly httpStatus: 200;
      readonly action: "NO_OP_IDEMPOTENT";
      readonly idempotencyKey: string;
      readonly message: string;
    };

export interface StructuredEntitlementLimits {
  readonly entStatus:
    | "SANDBOX"
    | "TRIAL_ACTIVE"
    | "GUIDED_PILOT"
    | "SUBSCRIBED_ACTIVE"
    | "PAST_DUE_GRACE"
    | "READ_ONLY_ARCHIVE"
    | "SUSPENDED";
  readonly entMaxActiveEmployees: number;
  readonly entMaxOutboundEmails: number;
  readonly entMaxFileBytes?: number;
  readonly entMaxOrgUnits?: number;
}

export interface EntitlementQuotaUsage {
  readonly activeEmployees: number;
  readonly outboundEmailsSent: number;
  readonly requestedFileBytes?: number;
  readonly activeOrgUnits?: number;
}

export type EntitlementQuotaDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly remainingSeats: number;
      readonly remainingOutboundEmails: number;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403 | 409 | 413 | 429;
      readonly code:
        | "403_WORKSPACE_WRITE_BLOCKED"
        | "409_ENTITLEMENT_SEAT_CAP_REACHED"
        | "409_ENTITLEMENT_OU_CAP_REACHED"
        | "413_FILE_TOO_LARGE"
        | "429_OUTBOX_EMAIL_QUOTA_EXCEEDED";
      readonly outboxStatus: "QUOTA_EXCEEDED" | null;
      readonly message: string;
    };

const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Computes a lowercase hex HMAC-SHA256 signature over `rawBody` using `secret`.
 */
export function computeBillingWebhookHmac(
  rawBody: string,
  secret: string
): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

function extractCandidateSignatureHex(
  signatureHeader: string,
  provider: BillingWebhookProvider
): { readonly signedPayloadPrefix: string; readonly hex: string | null } {
  const trimmed = signatureHeader.trim();
  if (!trimmed) {
    return { signedPayloadPrefix: "", hex: null };
  }

  // Paddle format: `ts=<unix>;h1=<64-hex>`
  if (provider === "PADDLE" && trimmed.includes("h1=")) {
    const parts = new Map<string, string>();
    for (const pair of trimmed.split(";")) {
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = pair.slice(0, eqIdx).trim().toLowerCase();
      const val = pair.slice(eqIdx + 1).trim();
      parts.set(key, val);
    }
    const ts = parts.get("ts") ?? "";
    const h1 = parts.get("h1") ?? "";
    if (!ts || !HEX_SHA256_REGEX.test(h1)) {
      return { signedPayloadPrefix: "", hex: null };
    }
    return {
      signedPayloadPrefix: `${ts}:`,
      hex: h1.toLowerCase(),
    };
  }

  // HitPay / direct hex HMAC-SHA256 (supports optional `sha256=` prefix)
  const stripped = trimmed.toLowerCase().startsWith("sha256=")
    ? trimmed.slice(7).trim()
    : trimmed;

  if (!HEX_SHA256_REGEX.test(stripped)) {
    return { signedPayloadPrefix: "", hex: null };
  }

  return {
    signedPayloadPrefix: "",
    hex: stripped.toLowerCase(),
  };
}

/**
 * Verifies an inbound HitPay or Paddle billing webhook HMAC-SHA256 signature
 * using constant-time byte comparison (`crypto.timingSafeEqual`).
 */
export function verifyBillingWebhookSignature(params: {
  readonly provider: BillingWebhookProvider;
  readonly rawBody: string;
  readonly signatureHeader: string;
  readonly secret: string;
}): BillingWebhookSignatureResult {
  const trimmedSecret = params.secret.trim();
  if (!trimmedSecret || trimmedSecret.startsWith("change_me_")) {
    return {
      ok: false,
      httpStatus: 500,
      code: "500_WEBHOOK_SECRET_NOT_CONFIGURED",
      message:
        "Billing webhook signing secret is not configured. Rejecting unverified payload.",
    };
  }

  const trimmedSig = params.signatureHeader.trim();
  if (!trimmedSig) {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_MISSING_WEBHOOK_SIGNATURE",
      message: "401 Unauthorized: Missing billing webhook HMAC-SHA256 signature.",
    };
  }

  const extracted = extractCandidateSignatureHex(trimmedSig, params.provider);
  if (!extracted.hex) {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_INVALID_WEBHOOK_SIGNATURE",
      message:
        "401 Unauthorized (401_INVALID_WEBHOOK_SIGNATURE): Malformed HMAC-SHA256 signature header.",
    };
  }

  const payloadToSign = `${extracted.signedPayloadPrefix}${params.rawBody}`;
  const expectedHex = computeBillingWebhookHmac(payloadToSign, trimmedSecret);

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const candidateBuf = Buffer.from(extracted.hex, "hex");

  if (
    expectedBuf.length !== candidateBuf.length ||
    !timingSafeEqual(expectedBuf, candidateBuf)
  ) {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_INVALID_WEBHOOK_SIGNATURE",
      message:
        "401 Unauthorized (401_INVALID_WEBHOOK_SIGNATURE): Webhook HMAC-SHA256 verification failed.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    provider: params.provider,
    digestHex: expectedHex,
  };
}

/**
 * Evaluates provider webhook event idempotency matching the database
 * `uq_sub_provider_event` partial unique constraint on
 * `(sub_provider, sub_last_provider_event_id)`.
 */
export function evaluateWebhookEventIdempotency(params: {
  readonly provider: BillingWebhookProvider | "OFFLINE_INVOICE";
  readonly providerEventId: string;
  readonly processedEventKeys: ReadonlySet<string>;
}): WebhookIdempotencyResult {
  const normalizedEventId = params.providerEventId.trim();
  const idempotencyKey = `${params.provider}:${normalizedEventId}`;

  if (params.processedEventKeys.has(idempotencyKey)) {
    return {
      duplicate: true,
      httpStatus: 200,
      action: "NO_OP_IDEMPOTENT",
      idempotencyKey,
      message: `Duplicate billing webhook event "${normalizedEventId}" ignored idempotently.`,
    };
  }

  return {
    duplicate: false,
    httpStatus: 200,
    action: "PROCESS",
    idempotencyKey,
  };
}

/**
 * Enforces numeric tenant quotas exclusively from `organization_entitlements`
 * columns (zero hardcoded plan names).
 */
export function evaluateEntitlementQuota(
  limits: StructuredEntitlementLimits,
  usage: EntitlementQuotaUsage,
  requestedDelta?: {
    readonly addEmployees?: number;
    readonly addOutboundEmails?: number;
    readonly addOrgUnits?: number;
  }
): EntitlementQuotaDecision {
  if (
    limits.entStatus === "SUSPENDED" ||
    limits.entStatus === "READ_ONLY_ARCHIVE"
  ) {
    return {
      allowed: false,
      httpStatus: 403,
      code: "403_WORKSPACE_WRITE_BLOCKED",
      outboxStatus: null,
      message: `403 Forbidden: Organization entitlement status ${limits.entStatus} blocks write operations.`,
    };
  }

  const nextEmployees = usage.activeEmployees + (requestedDelta?.addEmployees ?? 0);
  if (nextEmployees > limits.entMaxActiveEmployees) {
    return {
      allowed: false,
      httpStatus: 409,
      code: "409_ENTITLEMENT_SEAT_CAP_REACHED",
      outboxStatus: null,
      message: `409 Conflict (409_ENTITLEMENT_SEAT_CAP_REACHED): Requested active employee count (${nextEmployees}) exceeds ent_max_active_employees (${limits.entMaxActiveEmployees}).`,
    };
  }

  const nextEmails =
    usage.outboundEmailsSent + (requestedDelta?.addOutboundEmails ?? 0);
  if (nextEmails > limits.entMaxOutboundEmails) {
    return {
      allowed: false,
      httpStatus: 429,
      code: "429_OUTBOX_EMAIL_QUOTA_EXCEEDED",
      outboxStatus: "QUOTA_EXCEEDED",
      message: `429 Too Many Requests (429_OUTBOX_EMAIL_QUOTA_EXCEEDED): Outbound email count (${nextEmails}) exceeds ent_max_outbound_emails (${limits.entMaxOutboundEmails}).`,
    };
  }

  if (
    limits.entMaxOrgUnits !== undefined &&
    usage.activeOrgUnits !== undefined
  ) {
    const nextUnits = usage.activeOrgUnits + (requestedDelta?.addOrgUnits ?? 0);
    if (nextUnits > limits.entMaxOrgUnits) {
      return {
        allowed: false,
        httpStatus: 409,
        code: "409_ENTITLEMENT_OU_CAP_REACHED",
        outboxStatus: null,
        message: `409 Conflict: Organization unit count (${nextUnits}) exceeds ent_max_org_units (${limits.entMaxOrgUnits}).`,
      };
    }
  }

  if (
    limits.entMaxFileBytes !== undefined &&
    usage.requestedFileBytes !== undefined &&
    usage.requestedFileBytes > limits.entMaxFileBytes
  ) {
    return {
      allowed: false,
      httpStatus: 413,
      code: "413_FILE_TOO_LARGE",
      outboxStatus: null,
      message: `413 Payload Too Large: File size (${usage.requestedFileBytes} bytes) exceeds ent_max_file_bytes (${limits.entMaxFileBytes} bytes).`,
    };
  }

  return {
    allowed: true,
    httpStatus: 200,
    remainingSeats: Math.max(0, limits.entMaxActiveEmployees - nextEmployees),
    remainingOutboundEmails: Math.max(
      0,
      limits.entMaxOutboundEmails - nextEmails
    ),
  };
}
