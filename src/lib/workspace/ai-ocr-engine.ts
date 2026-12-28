/**
 * Pure deterministic Governed 201 Document OCR, Blur & Sharpness Pre-Check Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Pure TypeScript + Node.js 26 built-in `node:zlib` only (zero npm deps,
 *   zero DB, zero network, zero DOM, zero module-top-level env reads).
 * - Enforces RA 10173 HEALTH_PEME / doc_is_health_spi exclusion and NPC Circular
 *   No. 2026-01 opt-in + active PIA scope eligibility guards.
 * - Decompression-bomb bounded PNG/PDF inflation (`maxOutputLength`).
 * - Deep recursive sanitization across all string fields in `AiPrecheckFindingsJson`
 *   so zero raw SSS, TIN, PhilHealth, or Pag-IBIG digits can ever persist.
 */

import { inflateSync } from "node:zlib";
import type { AiPrecheckFindingsJson } from "@/db/schema/12-ai-governance";
import { validateWebhookEndpoint } from "@/lib/workspace/operations-engine";

export const AI_FEATURE_SCOPES = [
  "DOC_OCR_BLUR",
  "COMPLIANCE_EXPLAINER",
  "ANOMALY_DIGEST",
  "HANDBOOK_RAG",
] as const;

export type AiFeatureScope = (typeof AI_FEATURE_SCOPES)[number];

export const ACTIVE_AI_SCOPES = [
  "DOC_OCR_BLUR",
  "COMPLIANCE_EXPLAINER",
  "ANOMALY_DIGEST",
  "HANDBOOK_RAG",
] as const;

export const ALLOWED_AI_PRECHECK_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "application/pdf",
] as const;

export type AllowedAiPrecheckMimeType =
  (typeof ALLOWED_AI_PRECHECK_MIME_TYPES)[number];

export type AiQualityGrade =
  | "CLEAR"
  | "BORDERLINE"
  | "BLURRY"
  | "UNREADABLE";

export type AiPrecheckDecision =
  | "PENDING_REVIEW"
  | "HUMAN_ACCEPTED"
  | "HUMAN_DISMISSED"
  | "SUPERSEDED";

export type AiSuggestedDocStatus = "VERIFIED" | "NEEDS_RESUBMISSION" | null;

export type AiClassifiableDocCategory =
  | "GOV_SSS"
  | "GOV_PHILHEALTH"
  | "GOV_PAGIBIG"
  | "GOV_TIN_BIR1902"
  | "GOV_BIR2316"
  | "GOV_NBI"
  | "GOV_PSA"
  | "CONTRACT_OFFER"
  | "NDA_IP"
  | "DAY1_STANDARDS"
  | "GLOBAL_TAX_ID"
  | "GLOBAL_RTW_ID"
  | "OTHER";

export type AiEngineErrorCode =
  | "403_AI_FEATURES_DISABLED"
  | "403_AI_PIA_REQUIRED"
  | "403_AI_HEALTH_SPI_FORBIDDEN"
  | "410_DOCUMENT_DISPOSED"
  | "422_AV_SCAN_NOT_CLEAN"
  | "422_UNSUPPORTED_AI_MEDIA_TYPE"
  | "422_AI_ENDPOINT_INVALID"
  | "422_AI_ENDPOINT_SSRF_BLOCKED";

export class AiEngineError extends Error {
  readonly httpStatus: 403 | 410 | 422;
  readonly code: AiEngineErrorCode;

  constructor(
    httpStatus: 403 | 410 | 422,
    code: AiEngineErrorCode,
    message: string
  ) {
    super(message);
    this.name = "AiEngineError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export interface DocumentAiEligibilityInput {
  readonly orgAiFeaturesEnabled: boolean;
  readonly hasActivePia: boolean;
  readonly piaEnabledScopes: readonly string[];
  readonly requiredScope?: AiFeatureScope;
  readonly docIsHealthSpi: boolean;
  readonly docCategory: string;
  readonly docAvScanStatus: string;
  readonly docStatus: string;
  readonly docMimeType: string | null;
}

export interface DocumentAiEligibilityResult {
  readonly eligible: true;
  readonly normalizedMimeType: AllowedAiPrecheckMimeType;
}

export interface DeterministicPrecheckInput {
  readonly buffer: Buffer;
  readonly mimeType: AllowedAiPrecheckMimeType;
  readonly expectedCategory: string;
  readonly fileName?: string | null;
  readonly referenceNow?: Date;
}

export interface DocumentPrecheckAnalysisResult {
  readonly blurScoreBps: number;
  readonly qualityGrade: AiQualityGrade;
  readonly detectedCategory: AiClassifiableDocCategory | null;
  readonly categoryMatch: boolean;
  readonly confidenceBps: number;
  readonly findings: AiPrecheckFindingsJson;
  readonly suggestedDocStatus: AiSuggestedDocStatus;
}

export interface ClassificationAndMaskingResult {
  readonly detectedCategory: AiClassifiableDocCategory | null;
  readonly categoryMatch: boolean;
  readonly classificationConfidenceBps: number;
  readonly maskedIndicators: readonly string[];
  readonly expiryWarning: string | null;
  readonly isExpired: boolean;
}

// Strict decompression-bomb and parser limits
const MAX_PNG_PIXELS = 25_000_000;
const MAX_PNG_DIMENSION = 12_000;
const MAX_PNG_COMPRESSED_BYTES = 12 * 1024 * 1024;
const MAX_PNG_INFLATED_BYTES = 16 * 1024 * 1024;
const MAX_PDF_STREAM_INFLATED_BYTES = 2 * 1024 * 1024;
const MAX_PDF_TOTAL_INFLATED_BYTES = 8 * 1024 * 1024;
const MAX_PDF_STREAMS = 64;
const MAX_EXTRACTED_TEXT_CHARS = 32_768;

const MIN_UNREADABLE_WIDTH = 120;
const MIN_UNREADABLE_HEIGHT = 120;
const MIN_CLEAR_WIDTH = 400;
const MIN_CLEAR_HEIGHT = 300;

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// =============================================================================
// 1. Document Eligibility Guard (`assertDocumentEligibleForAiPrecheck`)
// =============================================================================

export function assertDocumentEligibleForAiPrecheck(
  input: DocumentAiEligibilityInput
): DocumentAiEligibilityResult {
  const requiredScope = input.requiredScope ?? "DOC_OCR_BLUR";

  if (input.orgAiFeaturesEnabled !== true) {
    throw new AiEngineError(
      403,
      "403_AI_FEATURES_DISABLED",
      "403 Forbidden (403_AI_FEATURES_DISABLED): Optional AI features are disabled for this organization. An Organization Owner must record an NPC Circular No. 2026-01 PIA attestation first."
    );
  }

  if (!input.hasActivePia || !input.piaEnabledScopes.includes(requiredScope)) {
    throw new AiEngineError(
      403,
      "403_AI_PIA_REQUIRED",
      `403 Forbidden (403_AI_PIA_REQUIRED): An active NPC Circular No. 2026-01 PIA attestation covering scope ${requiredScope} is required before running document pre-checks.`
    );
  }

  if (
    input.docIsHealthSpi === true ||
    input.docCategory.trim().toUpperCase() === "HEALTH_PEME"
  ) {
    throw new AiEngineError(
      403,
      "403_AI_HEALTH_SPI_FORBIDDEN",
      "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): HEALTH_PEME and health-sensitive SPI documents are permanently excluded from AI processing under RA 10173 Sec. 26(b)."
    );
  }

  if (input.docStatus.trim().toUpperCase() === "DISPOSED") {
    throw new AiEngineError(
      410,
      "410_DOCUMENT_DISPOSED",
      "410 Gone (410_DOCUMENT_DISPOSED): Disposed 201 documents cannot undergo quality pre-checks."
    );
  }

  if (input.docAvScanStatus.trim().toUpperCase() !== "CLEAN") {
    throw new AiEngineError(
      422,
      "422_AV_SCAN_NOT_CLEAN",
      `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Antivirus scan status is ${input.docAvScanStatus || "UNKNOWN"}. Only CLEAN files are eligible for quality pre-checks.`
    );
  }

  const normalizedMime = (input.docMimeType ?? "").trim().toLowerCase();
  if (
    !(ALLOWED_AI_PRECHECK_MIME_TYPES as readonly string[]).includes(
      normalizedMime
    )
  ) {
    throw new AiEngineError(
      422,
      "422_UNSUPPORTED_AI_MEDIA_TYPE",
      `422 Unprocessable Entity (422_UNSUPPORTED_AI_MEDIA_TYPE): Media type "${input.docMimeType ?? "unknown"}" is unsupported. Only image/png, image/jpeg, and application/pdf are accepted.`
    );
  }

  return {
    eligible: true,
    normalizedMimeType: normalizedMime as AllowedAiPrecheckMimeType,
  };
}

// =============================================================================
// 2. External ZDR Endpoint SSRF Guard (`validateAiApiEndpoint`)
// =============================================================================

export function validateAiApiEndpoint(rawUrl: string): {
  readonly normalizedUrl: string;
  readonly hostname: string;
} {
  const result = validateWebhookEndpoint(rawUrl);
  if (!result.ok) {
    if (result.code === "WEBHOOK_SSRF_BLOCKED") {
      throw new AiEngineError(
        422,
        "422_AI_ENDPOINT_SSRF_BLOCKED",
        `422 Unprocessable Entity (422_AI_ENDPOINT_SSRF_BLOCKED): ${result.message}`
      );
    }
    throw new AiEngineError(
      422,
      "422_AI_ENDPOINT_INVALID",
      `422 Unprocessable Entity (422_AI_ENDPOINT_INVALID): ${result.message}`
    );
  }

  return {
    normalizedUrl: result.normalizedUrl,
    hostname: result.hostname,
  };
}

// =============================================================================
// 3. Statutory ID Sanitization (Zero Raw Gov ID Digits Guarantee)
// =============================================================================

const RAW_PHILHEALTH_REGEX = /\b(?:PHIC[\s:-]*)?\d{2}-\d{9}-\d\b/gi;
const RAW_PAGIBIG_REGEX = /\b(?:HDMF[\s:-]*)?\d{4}-\d{4}-\d{4}\b/gi;
const RAW_TIN_DASHED_REGEX = /\b(?:TIN[\s:-]*)?\d{3}-\d{3}-\d{3}(?:-\d{3,5})?\b/gi;
const RAW_SSS_REGEX = /\b(?:SSS[\s:-]*)?\d{2}-\d{7}-\d\b/gi;
const RAW_LONG_DIGIT_RUN_REGEX = /\b\d{9,16}\b/g;

export function scrubRawStatutoryIdsFromText(raw: string): string {
  return raw
    .replace(RAW_PHILHEALTH_REGEX, "[REDACTED_PHILHEALTH]")
    .replace(RAW_PAGIBIG_REGEX, "[REDACTED_PAGIBIG]")
    .replace(RAW_TIN_DASHED_REGEX, "[REDACTED_TIN]")
    .replace(RAW_SSS_REGEX, "[REDACTED_SSS]")
    .replace(RAW_LONG_DIGIT_RUN_REGEX, "[REDACTED_ID]");
}

/**
 * Recursively sanitizes every string field in `AiPrecheckFindingsJson` so zero
 * raw SSS, TIN, PhilHealth, or Pag-IBIG digits can ever persist in PostgreSQL
 * `ai_document_prechecks` or `audit_logs`.
 */
export function sanitizeAiFindings(
  findings: AiPrecheckFindingsJson
): AiPrecheckFindingsJson {
  return {
    mediaFormat: findings.mediaFormat,
    dimensions: findings.dimensions
      ? {
          width: Math.max(0, Math.round(findings.dimensions.width)),
          height: Math.max(0, Math.round(findings.dimensions.height)),
        }
      : null,
    pageCount:
      findings.pageCount !== null
        ? Math.max(0, Math.round(findings.pageCount))
        : null,
    readableTextDetected: Boolean(findings.readableTextDetected),
    extractedTextLength: Math.max(0, Math.round(findings.extractedTextLength)),
    categoryMismatch: Boolean(findings.categoryMismatch),
    expectedCategory: scrubRawStatutoryIdsFromText(
      String(findings.expectedCategory ?? "OTHER")
    ).slice(0, 64),
    detectedCategory: findings.detectedCategory
      ? scrubRawStatutoryIdsFromText(String(findings.detectedCategory)).slice(
          0,
          64
        )
      : null,
    expiryWarning: findings.expiryWarning
      ? scrubRawStatutoryIdsFromText(findings.expiryWarning).slice(0, 320)
      : null,
    maskedIndicators: findings.maskedIndicators
      .map((entry) => scrubRawStatutoryIdsFromText(String(entry)).slice(0, 160))
      .filter((entry) => entry.length > 0)
      .slice(0, 16),
    reuploadGuidance: findings.reuploadGuidance
      .map((entry) => scrubRawStatutoryIdsFromText(String(entry)).slice(0, 240))
      .filter((entry) => entry.length > 0)
      .slice(0, 8),
    advisoryReason: scrubRawStatutoryIdsFromText(
      String(findings.advisoryReason ?? "")
    ).slice(0, 500),
    zeroRawSpiGuarantee: true,
  };
}

// =============================================================================
// 4. PH & Global 201 Pattern Classifier + PII Masking
// =============================================================================

interface CategoryPatternSpec {
  readonly category: AiClassifiableDocCategory;
  readonly phrases: readonly { readonly pattern: RegExp; readonly weight: number }[];
}

const CATEGORY_SPECS: readonly CategoryPatternSpec[] = [
  {
    category: "GOV_BIR2316",
    phrases: [
      { pattern: /\bBIR\s*(?:FORM\s*)?2316\b/i, weight: 6 },
      { pattern: /\bCERTIFICATE\s+OF\s+COMPENSATION\s+PAYMENT\b/i, weight: 6 },
      { pattern: /\bTAX\s+WITHHELD\b/i, weight: 3 },
      { pattern: /\bBUREAU\s+OF\s+INTERNAL\s+REVENUE\b/i, weight: 2 },
    ],
  },
  {
    category: "GOV_TIN_BIR1902",
    phrases: [
      { pattern: /\bBIR\s*(?:FORM\s*)?1902\b/i, weight: 6 },
      { pattern: /\bTAXPAYER\s+IDENTIFICATION\s+NUMBER\b/i, weight: 5 },
      { pattern: /\bTIN\s*(?:ID|CARD|NO|NUMBER|REGISTRATION)?\b/i, weight: 3 },
      { pattern: /\bBUREAU\s+OF\s+INTERNAL\s+REVENUE\b/i, weight: 2 },
    ],
  },
  {
    category: "GOV_SSS",
    phrases: [
      { pattern: /\bSOCIAL\s+SECURITY\s+SYSTEM\b/i, weight: 6 },
      { pattern: /\bSSS\s*(?:FORM\s*)?E-?1\b/i, weight: 6 },
      { pattern: /\bUMID\b/i, weight: 4 },
      { pattern: /\bSSS\s*(?:NO|NUMBER|ID|STATIC|CONTRIBUTION)?\b/i, weight: 3 },
    ],
  },
  {
    category: "GOV_PHILHEALTH",
    phrases: [
      { pattern: /\bPHILIPPINE\s+HEALTH\s+INSURANCE\b/i, weight: 6 },
      { pattern: /\bPHILHEALTH\b/i, weight: 5 },
      { pattern: /\bMEMBER\s+DATA\s+RECORD\b/i, weight: 5 },
      { pattern: /\bPHIC\b/i, weight: 3 },
    ],
  },
  {
    category: "GOV_PAGIBIG",
    phrases: [
      { pattern: /\bHOME\s+DEVELOPMENT\s+MUTUAL\s+FUND\b/i, weight: 6 },
      { pattern: /\bPAG-?IBIG\b/i, weight: 5 },
      { pattern: /\bHDMF\b/i, weight: 4 },
      { pattern: /\bMID\s*(?:NO|NUMBER)\b/i, weight: 3 },
    ],
  },
  {
    category: "GOV_NBI",
    phrases: [
      { pattern: /\bNATIONAL\s+BUREAU\s+OF\s+INVESTIGATION\b/i, weight: 7 },
      { pattern: /\bNBI\s+CLEARANCE\b/i, weight: 7 },
      { pattern: /\bNO\s+RECORD\s+ON\s+FILE\b/i, weight: 4 },
      { pattern: /\bNO\s+DEROGATORY\s+RECORD\b/i, weight: 4 },
    ],
  },
  {
    category: "GOV_PSA",
    phrases: [
      { pattern: /\bPHILIPPINE\s+STATISTICS\s+AUTHORITY\b/i, weight: 6 },
      { pattern: /\bCERTIFICATE\s+OF\s+LIVE\s+BIRTH\b/i, weight: 6 },
      { pattern: /\bPSA\s+(?:BIRTH|MARRIAGE)\s+CERTIFICATE\b/i, weight: 6 },
      { pattern: /\bNSO\s+BIRTH\b/i, weight: 4 },
    ],
  },
  {
    category: "DAY1_STANDARDS",
    phrases: [
      { pattern: /\bPROBATIONARY\s+(?:STANDARDS|CRITERIA|RUBRIC)\b/i, weight: 6 },
      { pattern: /\bDAY-?1\s+REGULARIZATION\s+STANDARDS\b/i, weight: 6 },
      { pattern: /\bLABOR\s+CODE\s+ART\.?\s*296\b/i, weight: 4 },
    ],
  },
  {
    category: "NDA_IP",
    phrases: [
      { pattern: /\bNON-?DISCLOSURE\s+AGREEMENT\b/i, weight: 6 },
      { pattern: /\bINTELLECTUAL\s+PROPERTY\s+ASSIGNMENT\b/i, weight: 6 },
      { pattern: /\bCONFIDENTIALITY\s+AGREEMENT\b/i, weight: 5 },
    ],
  },
  {
    category: "CONTRACT_OFFER",
    phrases: [
      { pattern: /\bEMPLOYMENT\s+(?:CONTRACT|AGREEMENT|OFFER)\b/i, weight: 6 },
      { pattern: /\bOFFER\s+OF\s+EMPLOYMENT\b/i, weight: 6 },
      { pattern: /\bCOMPENSATION\s+AND\s+BENEFITS\b/i, weight: 3 },
    ],
  },
  {
    category: "GLOBAL_TAX_ID",
    phrases: [
      { pattern: /\bFORM\s+W-?8BEN\b/i, weight: 6 },
      { pattern: /\bFORM\s+W-?9\b/i, weight: 6 },
      { pattern: /\bFOREIGN\s+TAX\s+IDENTIFICATION\b/i, weight: 5 },
      { pattern: /\bGLOBAL\s+TAX\s+ID\b/i, weight: 5 },
    ],
  },
  {
    category: "GLOBAL_RTW_ID",
    phrases: [
      { pattern: /\bRIGHT\s+TO\s+WORK\b/i, weight: 6 },
      { pattern: /\bWORK\s+(?:PERMIT|AUTHORIZATION)\b/i, weight: 5 },
      { pattern: /\bPASSPORT\b/i, weight: 4 },
    ],
  },
];

const MONTH_NAME_TO_INDEX: Readonly<Record<string, number>> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function parseFlexibleDateUtc(raw: string): Date | null {
  const cleaned = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (isoMatch) {
    const year = Number.parseInt(isoMatch[1], 10);
    const month = Number.parseInt(isoMatch[2], 10) - 1;
    const day = Number.parseInt(isoMatch[3], 10);
    const d = new Date(Date.UTC(year, month, day));
    return Number.isFinite(d.getTime()) ? d : null;
  }

  const mdyText = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(cleaned);
  if (mdyText) {
    const month = MONTH_NAME_TO_INDEX[mdyText[1].toLowerCase()];
    if (month !== undefined) {
      const day = Number.parseInt(mdyText[2], 10);
      const year = Number.parseInt(mdyText[3], 10);
      const d = new Date(Date.UTC(year, month, day));
      return Number.isFinite(d.getTime()) ? d : null;
    }
  }

  const dmyText = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/.exec(cleaned);
  if (dmyText) {
    const month = MONTH_NAME_TO_INDEX[dmyText[2].toLowerCase()];
    if (month !== undefined) {
      const day = Number.parseInt(dmyText[1], 10);
      const year = Number.parseInt(dmyText[3], 10);
      const d = new Date(Date.UTC(year, month, day));
      return Number.isFinite(d.getTime()) ? d : null;
    }
  }

  return null;
}

function evaluateNbiExpiry(
  text: string,
  referenceNow: Date
): { readonly expiryWarning: string | null; readonly isExpired: boolean } {
  const refUtcMs = Date.UTC(
    referenceNow.getUTCFullYear(),
    referenceNow.getUTCMonth(),
    referenceNow.getUTCDate()
  );
  const thirtyDaysMs = 30 * 86_400_000;
  const oneYearMs = 365 * 86_400_000;

  const validUntilPattern =
    /(?:VALID\s+UNTIL|EXPIR(?:ES|ATION|Y)\s*(?:DATE)?)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i;
  const validMatch = validUntilPattern.exec(text);
  if (validMatch) {
    const expiryDate = parseFlexibleDateUtc(validMatch[1]);
    if (expiryDate) {
      const iso = expiryDate.toISOString().slice(0, 10);
      if (expiryDate.getTime() < refUtcMs) {
        return {
          expiryWarning: `NBI clearance validity expired on ${iso}. Request a renewed clearance before verification.`,
          isExpired: true,
        };
      }
      if (expiryDate.getTime() - refUtcMs <= thirtyDaysMs) {
        return {
          expiryWarning: `NBI clearance expires within 30 days (${iso}). Confirm whether renewal is required.`,
          isExpired: false,
        };
      }
      return { expiryWarning: null, isExpired: false };
    }
  }

  const dateIssuedPattern =
    /(?:DATE\s+ISSUED|ISSUED\s+ON)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i;
  const issuedMatch = dateIssuedPattern.exec(text);
  if (issuedMatch) {
    const issuedDate = parseFlexibleDateUtc(issuedMatch[1]);
    if (issuedDate) {
      const impliedExpiryMs = issuedDate.getTime() + oneYearMs;
      const impliedExpiryIso = new Date(impliedExpiryMs)
        .toISOString()
        .slice(0, 10);
      if (impliedExpiryMs < refUtcMs) {
        return {
          expiryWarning: `NBI clearance exceeds its 1-year validity window (expired around ${impliedExpiryIso}). Request a renewed clearance.`,
          isExpired: true,
        };
      }
      if (impliedExpiryMs - refUtcMs <= thirtyDaysMs) {
        return {
          expiryWarning: `NBI clearance 1-year validity ends soon (around ${impliedExpiryIso}).`,
          isExpired: false,
        };
      }
    }
  }

  return { expiryWarning: null, isExpired: false };
}

export function classifyAndMaskExtractedText(params: {
  readonly extractedText: string;
  readonly expectedCategory: string;
  readonly referenceNow?: Date;
}): ClassificationAndMaskingResult {
  const text = params.extractedText.slice(0, MAX_EXTRACTED_TEXT_CHARS);
  const expectedNorm = params.expectedCategory.trim().toUpperCase();
  const referenceNow = params.referenceNow ?? new Date();

  const maskedIndicators: string[] = [];
  const scores = new Map<AiClassifiableDocCategory, number>();
  const addScore = (cat: AiClassifiableDocCategory, pts: number) => {
    scores.set(cat, (scores.get(cat) ?? 0) + pts);
  };

  // Detect & strictly mask statutory ID formats (zero personal digits retained)
  const sssMatch = /\b(?:SSS[\s:-]*)?\d{2}-\d{7}-\d\b/i.exec(text);
  if (sssMatch) {
    maskedIndicators.push("SSS number format detected (**-*******-*)");
    addScore("GOV_SSS", 5);
  }

  const philHealthMatch = /\b(?:PHIC[\s:-]*)?\d{2}-\d{9}-\d\b/i.exec(text);
  if (philHealthMatch) {
    maskedIndicators.push("PhilHealth number format detected (**-*********-*)");
    addScore("GOV_PHILHEALTH", 5);
  }

  const pagIbigMatch = /\b(?:HDMF[\s:-]*)?\d{4}-\d{4}-\d{4}\b/i.exec(text);
  if (pagIbigMatch) {
    maskedIndicators.push("Pag-IBIG MID format detected (****-****-****)");
    addScore("GOV_PAGIBIG", 5);
  }

  const tinMatch = /\b(?:TIN[\s:-]*)?\d{3}-\d{3}-\d{3}(?:-(\d{3,5}))?\b/i.exec(
    text
  );
  if (tinMatch) {
    const branchSuffix = tinMatch[1] === "000" ? "000" : "***";
    maskedIndicators.push(
      `TIN format detected (***-***-***-${branchSuffix})`
    );
    // Boost expected BIR slot if BIR 2316 vs BIR 1902
    if (/\b2316\b|COMPENSATION\s+PAYMENT/i.test(text)) {
      addScore("GOV_BIR2316", 4);
    } else {
      addScore("GOV_TIN_BIR1902", 4);
    }
  }

  // Evaluate category phrase weights
  for (const spec of CATEGORY_SPECS) {
    for (const cue of spec.phrases) {
      if (cue.pattern.test(text)) {
        addScore(spec.category, cue.weight);
      }
    }
  }

  let detectedCategory: AiClassifiableDocCategory | null = null;
  let bestScore = 0;
  let secondScore = 0;
  for (const [cat, score] of scores.entries()) {
    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      detectedCategory = cat;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (bestScore < 3) {
    detectedCategory = null;
  }

  const categoryMatch =
    detectedCategory !== null && detectedCategory === expectedNorm;

  let classificationConfidenceBps = 0;
  if (detectedCategory !== null) {
    const marginBonus = Math.min(2000, Math.max(0, (bestScore - secondScore) * 350));
    classificationConfidenceBps = Math.min(
      9800,
      4500 + Math.min(3500, bestScore * 420) + marginBonus
    );
  }

  let expiryWarning: string | null = null;
  let isExpired = false;
  if (expectedNorm === "GOV_NBI" || detectedCategory === "GOV_NBI") {
    const nbiCheck = evaluateNbiExpiry(text, referenceNow);
    expiryWarning = nbiCheck.expiryWarning;
    isExpired = nbiCheck.isExpired;
    if (nbiCheck.expiryWarning) {
      maskedIndicators.push(
        nbiCheck.isExpired
          ? "NBI clearance expiry status: EXPIRED"
          : "NBI clearance expiry status: EXPIRING_SOON"
      );
    } else if (detectedCategory === "GOV_NBI") {
      maskedIndicators.push("NBI clearance document markers detected");
    }
  }

  return {
    detectedCategory,
    categoryMatch,
    classificationConfidenceBps,
    maskedIndicators: maskedIndicators.map((m) =>
      scrubRawStatutoryIdsFromText(m)
    ),
    expiryWarning: expiryWarning
      ? scrubRawStatutoryIdsFromText(expiryWarning)
      : null,
    isExpired,
  };
}

// =============================================================================
// 5. PNG Binary Quality & Laplacian Sharpness Inspector
// =============================================================================

interface BinaryMediaInspection {
  readonly mediaFormat: "PNG" | "JPEG" | "PDF";
  readonly dimensions: { readonly width: number; readonly height: number } | null;
  readonly pageCount: number | null;
  readonly blurScoreBps: number;
  readonly qualityGrade: AiQualityGrade;
  readonly extractedText: string;
  readonly hasEmbeddedImages: boolean;
  readonly mediaGuidance: readonly string[];
  readonly mediaReason: string;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function inspectPngBuffer(buffer: Buffer): BinaryMediaInspection {
  if (
    buffer.byteLength < 33 ||
    !buffer.subarray(0, 8).equals(PNG_SIGNATURE)
  ) {
    return {
      mediaFormat: "PNG",
      dimensions: null,
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText: "",
      hasEmbeddedImages: false,
      mediaGuidance: [
        "Upload a valid, non-corrupted PNG image exported cleanly from a scanner or camera.",
      ],
      mediaReason: "Invalid PNG header or truncated PNG stream.",
    };
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let hasIhdr = false;

  const idatChunks: Buffer[] = [];
  let totalCompressed = 0;
  let palette: Buffer | null = null;
  const textSnippets: string[] = [];

  let offset = 8;
  while (offset + 12 <= buffer.byteLength) {
    const chunkLen = buffer.readUInt32BE(offset);
    const chunkType = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > buffer.byteLength) {
      break;
    }

    if (chunkType === "IHDR" && chunkLen >= 13) {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8] ?? 0;
      colorType = buffer[dataStart + 9] ?? 0;
      interlace = buffer[dataStart + 12] ?? 0;
      hasIhdr = true;
    } else if (chunkType === "PLTE") {
      palette = buffer.subarray(dataStart, dataEnd);
    } else if (chunkType === "IDAT") {
      totalCompressed += chunkLen;
      if (totalCompressed > MAX_PNG_COMPRESSED_BYTES) {
        return {
          mediaFormat: "PNG",
          dimensions: hasIhdr ? { width, height } : null,
          pageCount: 1,
          blurScoreBps: 0,
          qualityGrade: "UNREADABLE",
          extractedText: "",
          hasEmbeddedImages: true,
          mediaGuidance: [
            "Re-export the PNG at standard document scan resolution (150–300 DPI).",
          ],
          mediaReason:
            "PNG compressed data exceeded safe inspection bounds and was rejected.",
        };
      }
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (chunkType === "tEXt" && chunkLen > 0 && chunkLen <= 4096) {
      const rawText = buffer
        .subarray(dataStart, dataEnd)
        .toString("latin1")
        .replace(/\0/g, " ");
      textSnippets.push(rawText);
    } else if (chunkType === "IEND") {
      break;
    }

    offset = dataEnd + 4;
  }

  const extractedText = textSnippets
    .join("\n")
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);

  if (!hasIhdr || width <= 0 || height <= 0) {
    return {
      mediaFormat: "PNG",
      dimensions: null,
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: false,
      mediaGuidance: [
        "Upload a valid PNG scan with intact image dimensions.",
      ],
      mediaReason: "PNG IHDR dimensions missing or invalid.",
    };
  }

  if (
    width > MAX_PNG_DIMENSION ||
    height > MAX_PNG_DIMENSION ||
    width * height > MAX_PNG_PIXELS
  ) {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "Resize the image to standard document dimensions (under 25 megapixels) and re-upload.",
      ],
      mediaReason: `PNG dimensions (${width}x${height}) exceed decompression-bomb safety ceiling.`,
    };
  }

  if (width < MIN_UNREADABLE_WIDTH || height < MIN_UNREADABLE_HEIGHT) {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 1100,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        `Image resolution (${width}x${height}px) is too small to read document fields. Re-upload at least 400x300px.`,
      ],
      mediaReason: `PNG resolution (${width}x${height}px) is below minimum legible size (120x120px).`,
    };
  }

  const channelsByColorType: Record<number, number> = {
    0: 1,
    2: 3,
    3: 1,
    4: 2,
    6: 4,
  };
  const channels = channelsByColorType[colorType];
  if (!channels || (bitDepth !== 8 && bitDepth !== 16) || interlace !== 0) {
    // Graceful structural fallback for unusual bit depths or interlaced PNGs
    const bytesPerPixel = totalCompressed / Math.max(1, width * height);
    const lowRes = width < MIN_CLEAR_WIDTH || height < MIN_CLEAR_HEIGHT;
    const score = lowRes ? 3200 : bytesPerPixel >= 0.08 ? 5800 : 2800;
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: score,
      qualityGrade: lowRes ? "BLURRY" : score >= 5000 ? "BORDERLINE" : "BLURRY",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: lowRes
        ? [
            `Image resolution (${width}x${height}px) is low; re-scan at 400x300px or higher.`,
          ]
        : [
            "Non-standard PNG encoding inspected via structural heuristic; verify text legibility manually.",
          ],
      mediaReason: lowRes
        ? `Low-resolution PNG (${width}x${height}px) flagged for clearer capture.`
        : `PNG (${width}x${height}px, depth ${bitDepth}, colorType ${colorType}) evaluated structurally.`,
    };
  }

  const strideBytes = Math.ceil((width * channels * bitDepth) / 8);
  const expectedRawLen = height * (1 + strideBytes);
  if (expectedRawLen > MAX_PNG_INFLATED_BYTES) {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "Export a smaller standard-resolution scan (under 16 MiB uncompressed raster size).",
      ],
      mediaReason:
        "PNG raster size exceeded 16 MiB decompression safety ceiling.",
    };
  }

  let inflated: Buffer;
  try {
    inflated = inflateSync(Buffer.concat(idatChunks), {
      maxOutputLength: MAX_PNG_INFLATED_BYTES,
    });
  } catch {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "PNG image stream is corrupted or exceeded decompression safety bounds. Re-export and re-upload.",
      ],
      mediaReason: "PNG zlib inflation failed or tripped decompression-bomb cap.",
    };
  }

  if (inflated.byteLength < expectedRawLen) {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "Uploaded PNG appears truncated. Save the complete image and re-upload.",
      ],
      mediaReason: "Decompressed PNG scanlines are truncated.",
    };
  }

  const bpp = Math.max(1, Math.floor((channels * bitDepth) / 8));
  const bytesPerSample = bitDepth === 16 ? 2 : 1;

  // Bounded grayscale grid (<= 256x256) via integer subsampling
  const stepX = Math.max(1, Math.floor(width / 256));
  const stepY = Math.max(1, Math.floor(height / 256));
  const gridW = Math.max(1, Math.ceil(width / stepX));
  const gridH = Math.max(1, Math.ceil(height / stepY));
  const gray = new Uint8Array(gridW * gridH);

  let prevRow = new Uint8Array(strideBytes);
  let currRow = new Uint8Array(strideBytes);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + strideBytes);
    const filterType = inflated[rowStart] ?? 0;

    for (let i = 0; i < strideBytes; i += 1) {
      const rawByte = inflated[rowStart + 1 + i] ?? 0;
      const left = i >= bpp ? currRow[i - bpp] : 0;
      const up = prevRow[i];
      const upLeft = i >= bpp ? prevRow[i - bpp] : 0;

      if (filterType === 0) {
        currRow[i] = rawByte;
      } else if (filterType === 1) {
        currRow[i] = (rawByte + left) & 0xff;
      } else if (filterType === 2) {
        currRow[i] = (rawByte + up) & 0xff;
      } else if (filterType === 3) {
        currRow[i] = (rawByte + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        currRow[i] = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
      } else {
        currRow[i] = rawByte;
      }
    }

    if (y % stepY === 0) {
      const gy = Math.floor(y / stepY);
      if (gy < gridH) {
        for (let gx = 0; gx < gridW; gx += 1) {
          const x = gx * stepX;
          const pxOffset = x * bpp;
          let lum = 0;

          if (colorType === 0 || colorType === 4) {
            lum = currRow[pxOffset] ?? 0;
          } else if (colorType === 2 || colorType === 6) {
            const r = currRow[pxOffset] ?? 0;
            const g = currRow[pxOffset + bytesPerSample] ?? 0;
            const b = currRow[pxOffset + 2 * bytesPerSample] ?? 0;
            lum = (77 * r + 150 * g + 29 * b) >> 8;
          } else if (colorType === 3) {
            const idx = currRow[pxOffset] ?? 0;
            if (palette && idx * 3 + 2 < palette.byteLength) {
              const r = palette[idx * 3] ?? 0;
              const g = palette[idx * 3 + 1] ?? 0;
              const b = palette[idx * 3 + 2] ?? 0;
              lum = (77 * r + 150 * g + 29 * b) >> 8;
            } else {
              lum = idx;
            }
          }
          gray[gy * gridW + gx] = lum;
        }
      }
    }

    const swap = prevRow;
    prevRow = currRow;
    currRow = swap;
  }

  // Exact integer contrast & discrete 4-neighbor Laplacian variance
  let minLum = 255;
  let maxLum = 0;
  let lumSum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    const v = gray[i];
    if (v < minLum) minLum = v;
    if (v > maxLum) maxLum = v;
    lumSum += v;
  }
  const contrastRange = maxLum - minLum;
  const meanLum = lumSum / Math.max(1, gray.length);

  let lapSum = 0;
  let lapSqSum = 0;
  let strongEdges = 0;
  let sampleCount = 0;

  for (let y = 1; y < gridH - 1; y += 1) {
    const rowIdx = y * gridW;
    for (let x = 1; x < gridW - 1; x += 1) {
      const center = gray[rowIdx + x];
      const lap =
        4 * center -
        gray[rowIdx + x - 1] -
        gray[rowIdx + x + 1] -
        gray[rowIdx - gridW + x] -
        gray[rowIdx + gridW + x];
      lapSum += lap;
      lapSqSum += lap * lap;
      if (Math.abs(lap) >= 24) {
        strongEdges += 1;
      }
      sampleCount += 1;
    }
  }

  const lapMean = lapSum / Math.max(1, sampleCount);
  const lapVariance = Math.max(
    0,
    lapSqSum / Math.max(1, sampleCount) - lapMean * lapMean
  );
  const edgeRatio = strongEdges / Math.max(1, sampleCount);

  // Blank / uniform / extreme washed-out check
  if (contrastRange < 12 || lapVariance < 4) {
    return {
      mediaFormat: "PNG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: Math.min(1200, Math.round(contrastRange * 40 + lapVariance * 50)),
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "Image appears blank, uniform, or washed out with insufficient contrast. Capture the document under even lighting against a contrasting background.",
      ],
      mediaReason: `PNG contrast range (${contrastRange}) and sharpness variance (${Math.round(lapVariance)}) indicate a blank or unreadable image (mean luminance ${Math.round(meanLum)}).`,
    };
  }

  const isLowRes = width < MIN_CLEAR_WIDTH || height < MIN_CLEAR_HEIGHT;

  // Map sharpness variance + contrast + edge ratio onto 0..10000 bps
  const sharpnessComponent = Math.min(
    6500,
    Math.round(Math.log1p(lapVariance) * 1050)
  );
  const contrastComponent = Math.min(2000, Math.round((contrastRange / 255) * 2000));
  const edgeComponent = Math.min(1500, Math.round(Math.min(0.18, edgeRatio) * 8333));

  let blurScoreBps = Math.max(
    0,
    Math.min(10000, sharpnessComponent + contrastComponent + edgeComponent)
  );

  // Penalize very low Laplacian sharpness regardless of overall contrast (catches smooth gradients/blur)
  if (lapVariance < 45) {
    blurScoreBps = Math.min(blurScoreBps, 3800);
  } else if (lapVariance < 160) {
    blurScoreBps = Math.min(blurScoreBps, 6100);
  }

  if (isLowRes) {
    blurScoreBps = Math.min(blurScoreBps, 4100);
  }

  let qualityGrade: AiQualityGrade;
  if (blurScoreBps >= 6500 && !isLowRes && lapVariance >= 160 && contrastRange >= 45) {
    qualityGrade = "CLEAR";
  } else if (blurScoreBps >= 4500 && !isLowRes) {
    qualityGrade = "BORDERLINE";
  } else if (blurScoreBps >= 1800) {
    qualityGrade = "BLURRY";
  } else {
    qualityGrade = "UNREADABLE";
  }

  const guidance: string[] = [];
  if (isLowRes) {
    guidance.push(
      `Resolution (${width}x${height}px) is below recommended 400x300px minimum. Re-capture closer to the document.`
    );
  }
  if (qualityGrade === "BLURRY" || qualityGrade === "UNREADABLE") {
    guidance.push(
      "Hold the camera steady and allow focus to lock so printed text edges appear crisp before uploading."
    );
  } else if (qualityGrade === "BORDERLINE") {
    guidance.push(
      "Edge sharpness is moderate; reviewer should zoom in to confirm ID numbers and signatures are legible."
    );
  }

  return {
    mediaFormat: "PNG",
    dimensions: { width, height },
    pageCount: 1,
    blurScoreBps,
    qualityGrade,
    extractedText,
    hasEmbeddedImages: true,
    mediaGuidance: guidance,
    mediaReason:
      qualityGrade === "CLEAR"
        ? `Sharp PNG scan (${width}x${height}px, contrast ${contrastRange}, Laplacian variance ${Math.round(lapVariance)}).`
        : `PNG sharpness assessment: ${qualityGrade} (${width}x${height}px, contrast ${contrastRange}, Laplacian variance ${Math.round(lapVariance)}).`,
  };
}

// =============================================================================
// 6. JPEG SOF Marker, Density & Entropy Inspector
// =============================================================================

function computeByteEntropyBits(slice: Buffer): number {
  if (slice.byteLength === 0) return 0;
  const freq = new Uint32Array(256);
  const sampleLimit = Math.min(slice.byteLength, 131_072);
  for (let i = 0; i < sampleLimit; i += 1) {
    freq[slice[i]] += 1;
  }
  let entropy = 0;
  for (let i = 0; i < 256; i += 1) {
    const count = freq[i];
    if (count > 0) {
      const p = count / sampleLimit;
      entropy -= p * Math.log2(p);
    }
  }
  return entropy;
}

function inspectJpegBuffer(buffer: Buffer): BinaryMediaInspection {
  if (
    buffer.byteLength < 16 ||
    buffer[0] !== 0xff ||
    buffer[1] !== 0xd8 ||
    buffer[2] !== 0xff
  ) {
    return {
      mediaFormat: "JPEG",
      dimensions: null,
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText: "",
      hasEmbeddedImages: false,
      mediaGuidance: ["Upload a valid JPEG photograph or scan."],
      mediaReason: "Invalid JPEG SOI header.",
    };
  }

  let width = 0;
  let height = 0;
  let sofFound = false;
  let scanDataStart = -1;
  let scanDataEnd = buffer.byteLength;
  const comments: string[] = [];

  let offset = 2;
  let guardSteps = 0;
  while (offset + 4 <= buffer.byteLength && guardSteps < 2048) {
    guardSteps += 1;
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buffer.byteLength && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.byteLength) break;

    const marker = buffer[offset];
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd9) {
      scanDataEnd = offset - 2;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (offset + 2 > buffer.byteLength) break;
    const segLen = buffer.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buffer.byteLength) {
      break;
    }

    // SOF0 (Baseline), SOF1 (Extended), SOF2 (Progressive)
    if (
      (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) &&
      segLen >= 8
    ) {
      height = buffer.readUInt16BE(offset + 3);
      width = buffer.readUInt16BE(offset + 5);
      sofFound = true;
    } else if (marker === 0xfe && segLen > 2 && segLen <= 4096) {
      comments.push(
        buffer.subarray(offset + 2, offset + segLen).toString("latin1")
      );
    } else if (marker === 0xda) {
      // Start of Scan: entropy-coded scan data follows header
      scanDataStart = offset + segLen;
      // Locate trailing EOI (FF D9) if present
      const eoiPos = buffer.lastIndexOf(Buffer.from([0xff, 0xd9]));
      scanDataEnd = eoiPos > scanDataStart ? eoiPos : buffer.byteLength;
      break;
    }

    offset += segLen;
  }

  const extractedText = comments
    .join("\n")
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);

  if (!sofFound || width <= 0 || height <= 0) {
    return {
      mediaFormat: "JPEG",
      dimensions: null,
      pageCount: 1,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: false,
      mediaGuidance: [
        "JPEG metadata frame (SOF) is missing or corrupted. Re-save the image and re-upload.",
      ],
      mediaReason: "JPEG SOF0/SOF2 frame header could not be parsed.",
    };
  }

  if (width < MIN_UNREADABLE_WIDTH || height < MIN_UNREADABLE_HEIGHT) {
    return {
      mediaFormat: "JPEG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: 1000,
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        `JPEG resolution (${width}x${height}px) is too small to read. Capture at least 400x300px.`,
      ],
      mediaReason: `JPEG dimensions (${width}x${height}px) below minimum 120x120px threshold.`,
    };
  }

  const scanSlice =
    scanDataStart >= 0 && scanDataEnd > scanDataStart
      ? buffer.subarray(scanDataStart, scanDataEnd)
      : buffer;
  const pixelCount = Math.max(1, width * height);
  const bytesPerPixel = scanSlice.byteLength / pixelCount;
  const entropy = computeByteEntropyBits(scanSlice);

  if (width < MIN_CLEAR_WIDTH || height < MIN_CLEAR_HEIGHT) {
    const lowResScore = Math.min(
      4200,
      Math.max(1900, Math.round(1800 + Math.min(1, bytesPerPixel / 0.25) * 1200 + (entropy / 8) * 1100))
    );
    return {
      mediaFormat: "JPEG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: lowResScore,
      qualityGrade: "BLURRY",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        `JPEG resolution (${width}x${height}px) is below recommended 400x300px document clarity threshold. Upload a higher-resolution photo or scan.`,
      ],
      mediaReason: `Low-resolution JPEG (${width}x${height}px, ${bytesPerPixel.toFixed(3)} B/px, entropy ${entropy.toFixed(2)} bits).`,
    };
  }

  // Uniform / blank JPEG has very low scan entropy and tiny BPP
  if (entropy < 1.2 || bytesPerPixel < 0.004) {
    return {
      mediaFormat: "JPEG",
      dimensions: { width, height },
      pageCount: 1,
      blurScoreBps: Math.min(1600, Math.round(entropy * 800 + bytesPerPixel * 50000)),
      qualityGrade: "UNREADABLE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "JPEG appears blank, heavily over-compressed, or uniformly flat. Re-capture the full document clearly.",
      ],
      mediaReason: `JPEG structural density (${bytesPerPixel.toFixed(4)} B/px) and entropy (${entropy.toFixed(2)} bits) indicate a blank or unreadable capture.`,
    };
  }

  const densityScore = Math.min(4500, Math.round((bytesPerPixel / 0.12) * 4500));
  const entropyScore = Math.min(3500, Math.round((entropy / 7.2) * 3500));
  const resolutionScore = width >= 800 && height >= 600 ? 2000 : 1400;
  const blurScoreBps = Math.max(
    0,
    Math.min(10000, densityScore + entropyScore + resolutionScore)
  );

  let qualityGrade: AiQualityGrade;
  if (blurScoreBps >= 6800 && bytesPerPixel >= 0.04 && entropy >= 4.5) {
    qualityGrade = "CLEAR";
  } else if (blurScoreBps >= 4500) {
    qualityGrade = "BORDERLINE";
  } else {
    qualityGrade = "BLURRY";
  }

  const guidance: string[] = [];
  if (qualityGrade === "BLURRY") {
    guidance.push(
      "JPEG appears overly compressed or soft. Re-capture at higher quality without heavy messaging-app compression."
    );
  } else if (qualityGrade === "BORDERLINE") {
    guidance.push(
      "Moderate JPEG compression detected; visually confirm fine text and reference stamps."
    );
  }

  return {
    mediaFormat: "JPEG",
    dimensions: { width, height },
    pageCount: 1,
    blurScoreBps,
    qualityGrade,
    extractedText,
    hasEmbeddedImages: true,
    mediaGuidance: guidance,
    mediaReason: `JPEG (${width}x${height}px, ${bytesPerPixel.toFixed(3)} B/px, entropy ${entropy.toFixed(2)} bits) graded ${qualityGrade}.`,
  };
}

// =============================================================================
// 7. PDF Text Extraction, MediaBox & Decompression-Bomb Guarded Inspector
// =============================================================================

function unescapePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") {
        out += "\n";
        i += 1;
      } else if (next === "r") {
        out += "\r";
        i += 1;
      } else if (next === "t") {
        out += "\t";
        i += 1;
      } else if (next === "(" || next === ")" || next === "\\") {
        out += next;
        i += 1;
      } else if (next >= "0" && next <= "7") {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        out += String.fromCharCode(Number.parseInt(oct, 8));
        i += oct.length;
      } else {
        i += 1;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/[^0-9a-fA-F]/g, "");
  if (cleaned.length < 2) return "";
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = Buffer.from(padded, "hex");
  // Handle UTF-16BE BOM (FE FF)
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.byteLength; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      if (code >= 0x20 && code <= 0x7e) {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }
  return bytes.toString("latin1").replace(/[^\x20-\x7e\n]/g, " ");
}

function extractTextOperatorsFromPdfStream(streamText: string): string {
  const parts: string[] = [];

  // Extract `(literal) Tj` and `(literal) '`
  const tjLiteralRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|')/g;
  let match: RegExpExecArray | null;
  while ((match = tjLiteralRegex.exec(streamText)) !== null) {
    const decoded = unescapePdfLiteralString(match[1]).trim();
    if (decoded) parts.push(decoded);
    if (parts.length > 2000) break;
  }

  // Extract `<hex> Tj`
  const tjHexRegex = /<([0-9a-fA-F\s]{2,2048})>\s*Tj/g;
  while ((match = tjHexRegex.exec(streamText)) !== null) {
    const decoded = decodePdfHexString(match[1]).trim();
    if (decoded) parts.push(decoded);
    if (parts.length > 2500) break;
  }

  // Extract `[ ... ] TJ`
  const tjArrayRegex = /\[([\s\S]{1,8192}?)\]\s*TJ/g;
  while ((match = tjArrayRegex.exec(streamText)) !== null) {
    const arrayBody = match[1];
    const tokenRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]{2,1024})>/g;
    let tok: RegExpExecArray | null;
    const lineChunks: string[] = [];
    while ((tok = tokenRegex.exec(arrayBody)) !== null) {
      if (tok[1] !== undefined) {
        lineChunks.push(unescapePdfLiteralString(tok[1]));
      } else if (tok[2] !== undefined) {
        lineChunks.push(decodePdfHexString(tok[2]));
      }
    }
    const joined = lineChunks.join("").trim();
    if (joined) parts.push(joined);
    if (parts.length > 3000) break;
  }

  return parts.join("\n");
}

function inspectPdfBuffer(buffer: Buffer): BinaryMediaInspection {
  if (
    buffer.byteLength < 16 ||
    buffer.subarray(0, 5).toString("ascii") !== "%PDF-"
  ) {
    return {
      mediaFormat: "PDF",
      dimensions: null,
      pageCount: 0,
      blurScoreBps: 0,
      qualityGrade: "UNREADABLE",
      extractedText: "",
      hasEmbeddedImages: false,
      mediaGuidance: ["Upload a valid PDF document."],
      mediaReason: "Invalid PDF signature.",
    };
  }

  const latin1 = buffer.toString("latin1");

  // Parse `/MediaBox [ x1 y1 x2 y2 ]`
  let dimensions: { readonly width: number; readonly height: number } | null =
    null;
  const mediaBoxMatch =
    /\/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/.exec(
      latin1
    );
  if (mediaBoxMatch) {
    const w = Math.abs(
      Number.parseFloat(mediaBoxMatch[3]) - Number.parseFloat(mediaBoxMatch[1])
    );
    const h = Math.abs(
      Number.parseFloat(mediaBoxMatch[4]) - Number.parseFloat(mediaBoxMatch[2])
    );
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      dimensions = { width: Math.round(w), height: Math.round(h) };
    }
  }

  // Estimate page count
  const pagesCountMatch = /\/Type\s*\/Pages\b[\s\S]{0,240}?\/Count\s+(\d+)/.exec(
    latin1
  );
  const pageLeaves = latin1.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = pagesCountMatch
    ? Math.max(1, Number.parseInt(pagesCountMatch[1], 10))
    : Math.max(1, pageLeaves?.length ?? 0);

  const hasEmbeddedImages = /\/Subtype\s*\/Image\b/.test(latin1);

  // Extract content from streams (both uncompressed and FlateDecode with decompression-bomb bounds)
  const extractedSegments: string[] = [];
  let totalInflatedBytes = 0;
  let streamCount = 0;
  let searchPos = 0;
  let decompressionBombHit = false;

  while (streamCount < MAX_PDF_STREAMS && searchPos < buffer.byteLength) {
    const streamIdx = latin1.indexOf("stream", searchPos);
    if (streamIdx === -1) break;

    const endStreamIdx = latin1.indexOf("endstream", streamIdx + 6);
    if (endStreamIdx === -1) break;

    // Look back up to 300 bytes for enclosing dictionary `/Filter /FlateDecode`
    const dictWindow = latin1.slice(Math.max(0, streamIdx - 300), streamIdx);
    const isFlate = /\/FlateDecode\b/.test(dictWindow);
    const isImageStream = /\/Subtype\s*\/Image\b/.test(dictWindow);

    let dataStart = streamIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) {
      dataStart += 1;
    }

    let dataEnd = endStreamIdx;
    while (
      dataEnd > dataStart &&
      (buffer[dataEnd - 1] === 0x0a || buffer[dataEnd - 1] === 0x0d)
    ) {
      dataEnd -= 1;
    }

    searchPos = endStreamIdx + 9;
    streamCount += 1;

    if (isImageStream || dataEnd <= dataStart) {
      continue;
    }

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    let streamDecodedText = "";
    if (isFlate) {
      const remainingBudget = MAX_PDF_TOTAL_INFLATED_BYTES - totalInflatedBytes;
      if (remainingBudget <= 0) {
        decompressionBombHit = true;
        break;
      }
      try {
        const inflated = inflateSync(rawSlice, {
          maxOutputLength: Math.min(
            MAX_PDF_STREAM_INFLATED_BYTES,
            remainingBudget
          ),
        });
        totalInflatedBytes += inflated.byteLength;
        streamDecodedText = inflated.toString("latin1");
      } catch {
        decompressionBombHit = true;
        continue;
      }
    } else {
      streamDecodedText = rawSlice.toString("latin1");
    }

    const textFromOps = extractTextOperatorsFromPdfStream(streamDecodedText);
    if (textFromOps.trim().length > 0) {
      extractedSegments.push(textFromOps);
    }
  }

  // Fallback for minimal inline PDFs that place text operators directly outside streams
  if (extractedSegments.length === 0) {
    const directOps = extractTextOperatorsFromPdfStream(latin1);
    if (directOps.trim().length > 0) {
      extractedSegments.push(directOps);
    }
  }

  const extractedText = extractedSegments
    .join("\n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);

  if (extractedText.length >= 24) {
    const hasStandardPageSize =
      dimensions !== null && dimensions.width >= 200 && dimensions.height >= 200;
    const score = Math.min(
      9600,
      (hasStandardPageSize ? 8400 : 7600) +
        Math.min(1200, Math.floor(extractedText.length * 4))
    );
    return {
      mediaFormat: "PDF",
      dimensions,
      pageCount,
      blurScoreBps: score,
      qualityGrade: "CLEAR",
      extractedText,
      hasEmbeddedImages,
      mediaGuidance: [],
      mediaReason: `Text-bearing PDF (${pageCount} page${pageCount === 1 ? "" : "s"}${dimensions ? `, ${dimensions.width}x${dimensions.height} pt` : ""}) with selectable text layer.`,
    };
  }

  if (hasEmbeddedImages) {
    return {
      mediaFormat: "PDF",
      dimensions,
      pageCount,
      blurScoreBps: 5600,
      qualityGrade: "BORDERLINE",
      extractedText,
      hasEmbeddedImages: true,
      mediaGuidance: [
        "Image-only scanned PDF detected without an embedded text layer. Visually inspect scan legibility or upload a crisp PDF/PNG copy.",
      ],
      mediaReason: `Scanned image-only PDF (${pageCount} page${pageCount === 1 ? "" : "s"}) without selectable text layer; human visual inspection required.`,
    };
  }

  return {
    mediaFormat: "PDF",
    dimensions,
    pageCount,
    blurScoreBps: decompressionBombHit ? 500 : 1200,
    qualityGrade: "UNREADABLE",
    extractedText,
    hasEmbeddedImages: false,
    mediaGuidance: [
      decompressionBombHit
        ? "PDF stream exceeded safe inspection bounds or could not be decompressed. Export a clean standard PDF and re-upload."
        : "PDF appears blank or contains no readable text or scanned page images. Re-export the complete document and re-upload.",
    ],
    mediaReason: decompressionBombHit
      ? "PDF stream decompression failed or tripped safety bounds."
      : "PDF contains neither selectable text nor embedded page images.",
  };
}

// =============================================================================
// 8. Combined Deterministic Analyzer (`analyzeDocumentBufferDeterministic`)
// =============================================================================

export function computeAdvisorySuggestedStatus(params: {
  readonly qualityGrade: AiQualityGrade;
  readonly detectedCategory: AiClassifiableDocCategory | null;
  readonly categoryMatch: boolean;
  readonly isExpired: boolean;
}): AiSuggestedDocStatus {
  const { qualityGrade, detectedCategory, categoryMatch, isExpired } = params;

  if (qualityGrade === "BLURRY" || qualityGrade === "UNREADABLE") {
    return "NEEDS_RESUBMISSION";
  }

  // Explicit category mismatch (e.g., SSS document uploaded into NBI slot)
  if (detectedCategory !== null && !categoryMatch) {
    return "NEEDS_RESUBMISSION";
  }

  if (isExpired) {
    return "NEEDS_RESUBMISSION";
  }

  if (qualityGrade === "CLEAR" && categoryMatch && !isExpired) {
    return "VERIFIED";
  }

  // BORDERLINE or CLEAR image-only scan without text confirmation remains human-decided (null)
  return null;
}

export function analyzeDocumentBufferDeterministic(
  input: DeterministicPrecheckInput
): DocumentPrecheckAnalysisResult {
  const media =
    input.mimeType === "image/png"
      ? inspectPngBuffer(input.buffer)
      : input.mimeType === "image/jpeg"
        ? inspectJpegBuffer(input.buffer)
        : inspectPdfBuffer(input.buffer);

  const expectedNorm = input.expectedCategory.trim().toUpperCase();
  const classification = classifyAndMaskExtractedText({
    extractedText: media.extractedText,
    expectedCategory: expectedNorm,
    referenceNow: input.referenceNow,
  });

  const categoryMismatch =
    classification.detectedCategory !== null && !classification.categoryMatch;

  const reuploadGuidance: string[] = [...media.mediaGuidance];
  if (categoryMismatch) {
    reuploadGuidance.push(
      `Uploaded file appears to match ${classification.detectedCategory} instead of the expected ${expectedNorm} slot. Confirm the correct file was uploaded.`
    );
  }
  if (classification.expiryWarning) {
    reuploadGuidance.push(classification.expiryWarning);
  }

  const suggestedDocStatus = computeAdvisorySuggestedStatus({
    qualityGrade: media.qualityGrade,
    detectedCategory: classification.detectedCategory,
    categoryMatch: classification.categoryMatch,
    isExpired: classification.isExpired,
  });

  // Combine media & classification confidence cleanly into 0..10000 bps
  const confidenceBps =
    classification.classificationConfidenceBps > 0
      ? Math.min(
          9800,
          Math.round(
            media.blurScoreBps * 0.45 +
              classification.classificationConfidenceBps * 0.55
          )
        )
      : Math.min(8500, Math.round(media.blurScoreBps * 0.8));

  const advisoryParts: string[] = [media.mediaReason];
  if (classification.categoryMatch) {
    advisoryParts.push(
      `Document patterns match expected category ${expectedNorm}.`
    );
  } else if (categoryMismatch) {
    advisoryParts.push(
      `Detected category ${classification.detectedCategory} differs from expected ${expectedNorm}.`
    );
  }
  if (classification.expiryWarning) {
    advisoryParts.push(classification.expiryWarning);
  }
  advisoryParts.push("Advisory only — human HR verification is mandatory.");

  const rawFindings: AiPrecheckFindingsJson = {
    mediaFormat: media.mediaFormat,
    dimensions: media.dimensions,
    pageCount: media.pageCount,
    readableTextDetected: media.extractedText.length >= 24,
    extractedTextLength: media.extractedText.length,
    categoryMismatch,
    expectedCategory: expectedNorm,
    detectedCategory: classification.detectedCategory,
    expiryWarning: classification.expiryWarning,
    maskedIndicators: classification.maskedIndicators,
    reuploadGuidance,
    advisoryReason: advisoryParts.join(" "),
    zeroRawSpiGuarantee: true,
  };

  // Final deep sanitization pass over every string field in aip_findings_json
  const sanitizedFindings = sanitizeAiFindings(rawFindings);

  return {
    blurScoreBps: Math.max(0, Math.min(10000, Math.round(media.blurScoreBps))),
    qualityGrade: media.qualityGrade,
    detectedCategory: classification.detectedCategory,
    categoryMatch: classification.categoryMatch,
    confidenceBps: Math.max(0, Math.min(10000, Math.round(confidenceBps))),
    findings: sanitizedFindings,
    suggestedDocStatus,
  };
}
