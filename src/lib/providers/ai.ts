/**
 * Swappable Governed AI Pre-Check Provider Adapter.
 *
 * - Reads `AI_PROVIDER` lazily at invocation time (defaults to `"deterministic"`
 *   when unset; zero module-top-level env dependency so `next build` passes with
 *   all runtime env vars unset).
 * - `"deterministic"` mode runs 100% locally in Node.js 26 with zero network
 *   egress and zero PII egress.
 * - `"external_zdr"` mode enforces HTTPS SSRF validation, explicit
 *   Zero-Data-Retention / No-Training headers, strict 15-second timeout,
 *   unconditional `HEALTH_PEME` refusal, and deep PII sanitization on response.
 */

import type {
  AiAnomalyDigestJson,
  AiGuardrailExplanationJson,
  AiPrecheckFindingsJson,
} from "@/db/schema/12-ai-governance";
import {
  ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
  buildDeterministicAnomalyDigest,
  sanitizeAnomalyDigestPayload,
  type BuildAnomalyDigestInput,
} from "@/lib/workspace/ai-anomaly-digest";
import {
  buildDeterministicGuardrailExplanation,
  COMPLIANCE_LEGAL_DISCLAIMER,
  ComplianceExplainerError,
  containsHealthSpiClinicalPayload,
  sanitizeGuardrailExplanationPayload,
  scrubPiiAndStatutoryIds,
  type AiGuardrailDomain,
  type TenantExplainerPolicyContext,
} from "@/lib/workspace/ai-compliance-explainer";
import {
  AiEngineError,
  analyzeDocumentBufferDeterministic,
  classifyAndMaskExtractedText,
  computeAdvisorySuggestedStatus,
  sanitizeAiFindings,
  validateAiApiEndpoint,
  type AiClassifiableDocCategory,
  type AiQualityGrade,
  type AllowedAiPrecheckMimeType,
  type DocumentPrecheckAnalysisResult,
} from "@/lib/workspace/ai-ocr-engine";
import { ModuleError } from "@/modules/shared/http";

export type AiProviderMode = "deterministic" | "external_zdr";

export interface AiDocumentPrecheckRequest {
  readonly buffer: Buffer;
  readonly mimeType: AllowedAiPrecheckMimeType;
  readonly expectedCategory: string;
  readonly docIsHealthSpi: boolean;
  readonly fileName?: string | null;
  readonly referenceNow?: Date;
}

export interface AiDocumentPrecheckResponse
  extends DocumentPrecheckAnalysisResult {
  readonly providerMode: AiProviderMode;
  readonly modelIdentifier: string;
}

export interface AiPrecheckProvider {
  readonly mode: AiProviderMode;
  readonly modelIdentifier: string;
  analyzeDocument(
    input: AiDocumentPrecheckRequest
  ): Promise<AiDocumentPrecheckResponse>;
}

const DETERMINISTIC_MODEL_ID = "loombrace-deterministic-ocr-blur-v1";
const DETERMINISTIC_EXPLAINER_MODEL_ID =
  "loombrace-deterministic-compliance-explainer-v1";
const EXTERNAL_ZDR_TIMEOUT_MS = 15_000;

export interface AiComplianceExplainerRequest {
  readonly domain: AiGuardrailDomain;
  readonly guardrailCode: string;
  readonly questionNote?: string | null;
  readonly referencesHealthSpiClinicalData?: boolean;
  readonly tenantPolicyContext: TenantExplainerPolicyContext;
}

export interface AiComplianceExplainerResponse {
  readonly providerMode: AiProviderMode;
  readonly modelIdentifier: string;
  readonly explanation: AiGuardrailExplanationJson;
  readonly contextFingerprint: string;
  readonly sanitizedQuestionNote: string | null;
}

export interface AiExplainerProvider {
  readonly mode: AiProviderMode;
  readonly modelIdentifier: string;
  explainGuardrail(
    input: AiComplianceExplainerRequest
  ): Promise<AiComplianceExplainerResponse>;
}

export function resolveAiProviderMode(): AiProviderMode {
  const raw = (process.env.AI_PROVIDER ?? "deterministic")
    .trim()
    .toLowerCase();
  if (raw === "external_zdr") {
    return "external_zdr";
  }
  return "deterministic";
}

function assertNotHealthSpiBeforeProcessing(
  input: Pick<AiDocumentPrecheckRequest, "docIsHealthSpi" | "expectedCategory">
): void {
  if (
    input.docIsHealthSpi === true ||
    input.expectedCategory.trim().toUpperCase() === "HEALTH_PEME"
  ) {
    throw new AiEngineError(
      403,
      "403_AI_HEALTH_SPI_FORBIDDEN",
      "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): HEALTH_PEME and health-sensitive SPI documents are strictly prohibited from AI inspection or external transmission."
    );
  }
}

class DeterministicAiProvider implements AiPrecheckProvider {
  readonly mode: AiProviderMode = "deterministic";
  readonly modelIdentifier = DETERMINISTIC_MODEL_ID;

  async analyzeDocument(
    input: AiDocumentPrecheckRequest
  ): Promise<AiDocumentPrecheckResponse> {
    assertNotHealthSpiBeforeProcessing(input);

    const analysis = analyzeDocumentBufferDeterministic({
      buffer: input.buffer,
      mimeType: input.mimeType,
      expectedCategory: input.expectedCategory,
      fileName: input.fileName,
      referenceNow: input.referenceNow,
    });

    return {
      ...analysis,
      providerMode: "deterministic",
      modelIdentifier: this.modelIdentifier,
    };
  }
}

function normalizeQualityGrade(
  raw: unknown,
  blurScoreBps: number
): AiQualityGrade {
  if (
    raw === "CLEAR" ||
    raw === "BORDERLINE" ||
    raw === "BLURRY" ||
    raw === "UNREADABLE"
  ) {
    return raw;
  }
  if (blurScoreBps >= 6500) return "CLEAR";
  if (blurScoreBps >= 4500) return "BORDERLINE";
  if (blurScoreBps >= 1800) return "BLURRY";
  return "UNREADABLE";
}

class ExternalZdrAiProvider implements AiPrecheckProvider {
  readonly mode: AiProviderMode = "external_zdr";
  readonly modelIdentifier: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string;

  constructor(config?: {
    readonly endpoint?: string;
    readonly apiKey?: string;
    readonly model?: string;
  }) {
    const rawEndpoint = config?.endpoint ?? process.env.AI_API_ENDPOINT ?? "";
    const rawKey = (config?.apiKey ?? process.env.AI_API_KEY ?? "").trim();
    const rawModel = (config?.model ?? process.env.AI_MODEL ?? "").trim();

    const validated = validateAiApiEndpoint(rawEndpoint);
    if (!rawKey || rawKey.startsWith("change_me_")) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_API_KEY must be configured before using AI_PROVIDER=external_zdr."
      );
    }
    if (!rawModel) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_MODEL must be configured before using AI_PROVIDER=external_zdr."
      );
    }

    this.endpointUrl = validated.normalizedUrl;
    this.apiKey = rawKey;
    this.modelIdentifier = rawModel.slice(0, 100);
  }

  async analyzeDocument(
    input: AiDocumentPrecheckRequest
  ): Promise<AiDocumentPrecheckResponse> {
    // Hard-refuse HEALTH_PEME bytes prior to any outbound HTTP request
    assertNotHealthSpiBeforeProcessing(input);

    // Compute local binary baseline so dimensions and structural metrics are verified
    const localBaseline = analyzeDocumentBufferDeterministic({
      buffer: input.buffer,
      mimeType: input.mimeType,
      expectedCategory: input.expectedCategory,
      fileName: input.fileName,
      referenceNow: input.referenceNow,
    });

    let response: Response;
    try {
      response = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Data-Retention": "none",
          "X-No-Training": "true",
          "X-Zero-Data-Retention": "true",
        },
        body: JSON.stringify({
          model: this.modelIdentifier,
          task: "document_ocr_blur_precheck",
          expectedCategory: input.expectedCategory,
          mimeType: input.mimeType,
          contentBase64: input.buffer.toString("base64"),
          zeroDataRetention: true,
          noTraining: true,
        }),
        signal: AbortSignal.timeout(EXTERNAL_ZDR_TIMEOUT_MS),
      });
    } catch {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_UNAVAILABLE",
        "External zero-data-retention AI endpoint timed out or could not be reached within 15 seconds."
      );
    }

    if (!response.ok) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_ERROR",
        `External zero-data-retention AI endpoint returned HTTP ${response.status}.`
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      readonly blurScoreBps?: unknown;
      readonly qualityGrade?: unknown;
      readonly extractedText?: unknown;
      readonly advisoryReason?: unknown;
      readonly reuploadGuidance?: unknown;
    };

    const rawBlur =
      typeof payload.blurScoreBps === "number" &&
      Number.isFinite(payload.blurScoreBps)
        ? Math.max(0, Math.min(10000, Math.round(payload.blurScoreBps)))
        : localBaseline.blurScoreBps;

    const qualityGrade = normalizeQualityGrade(payload.qualityGrade, rawBlur);
    const extractedText =
      typeof payload.extractedText === "string"
        ? payload.extractedText
        : "";

    const classification = classifyAndMaskExtractedText({
      extractedText,
      expectedCategory: input.expectedCategory,
      referenceNow: input.referenceNow,
    });

    const detectedCategory: AiClassifiableDocCategory | null =
      classification.detectedCategory ?? localBaseline.detectedCategory;
    const categoryMatch =
      detectedCategory !== null &&
      detectedCategory === input.expectedCategory.trim().toUpperCase();
    const isExpired = classification.isExpired;

    const externalGuidance = Array.isArray(payload.reuploadGuidance)
      ? payload.reuploadGuidance.filter((g): g is string => typeof g === "string")
      : [];

    const combinedGuidance = Array.from(
      new Set([
        ...localBaseline.findings.reuploadGuidance,
        ...externalGuidance,
        ...(classification.expiryWarning ? [classification.expiryWarning] : []),
      ])
    );

    const suggestedDocStatus = computeAdvisorySuggestedStatus({
      qualityGrade,
      detectedCategory,
      categoryMatch,
      isExpired,
    });

    const rawFindings: AiPrecheckFindingsJson = {
      mediaFormat: localBaseline.findings.mediaFormat,
      dimensions: localBaseline.findings.dimensions,
      pageCount: localBaseline.findings.pageCount,
      readableTextDetected:
        extractedText.trim().length >= 24 ||
        localBaseline.findings.readableTextDetected,
      extractedTextLength: Math.max(
        extractedText.trim().length,
        localBaseline.findings.extractedTextLength
      ),
      categoryMismatch: detectedCategory !== null && !categoryMatch,
      expectedCategory: input.expectedCategory.trim().toUpperCase(),
      detectedCategory,
      expiryWarning:
        classification.expiryWarning ?? localBaseline.findings.expiryWarning,
      maskedIndicators: Array.from(
        new Set([
          ...localBaseline.findings.maskedIndicators,
          ...classification.maskedIndicators,
        ])
      ),
      reuploadGuidance: combinedGuidance,
      advisoryReason:
        typeof payload.advisoryReason === "string" &&
        payload.advisoryReason.trim().length > 0
          ? `${payload.advisoryReason.trim()} Advisory only — human HR verification is mandatory.`
          : localBaseline.findings.advisoryReason,
      zeroRawSpiGuarantee: true,
    };

    const sanitizedFindings = sanitizeAiFindings(rawFindings);

    return {
      providerMode: "external_zdr",
      modelIdentifier: this.modelIdentifier,
      blurScoreBps: rawBlur,
      qualityGrade,
      detectedCategory,
      categoryMatch,
      confidenceBps:
        classification.classificationConfidenceBps > 0
          ? Math.min(
              9800,
              Math.round(
                rawBlur * 0.45 +
                  classification.classificationConfidenceBps * 0.55
              )
            )
          : localBaseline.confidenceBps,
      findings: sanitizedFindings,
      suggestedDocStatus,
    };
  }
}

export function getAiProvider(
  overrideMode?: AiProviderMode
): AiPrecheckProvider {
  const mode = overrideMode ?? resolveAiProviderMode();
  if (mode === "external_zdr") {
    return new ExternalZdrAiProvider();
  }
  return new DeterministicAiProvider();
}

export function createExternalZdrAiProviderForConfig(config: {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
}): AiPrecheckProvider {
  return new ExternalZdrAiProvider(config);
}

// =============================================================================
// Governed Compliance Guardrail Explainer Provider (`COMPLIANCE_EXPLAINER`)
// =============================================================================

function assertNotClinicalHealthSpiForExplainer(
  input: Pick<
    AiComplianceExplainerRequest,
    "guardrailCode" | "questionNote" | "referencesHealthSpiClinicalData"
  >
): void {
  const codeNorm = input.guardrailCode.trim().toUpperCase();
  if (
    input.referencesHealthSpiClinicalData === true ||
    codeNorm === "HEALTH_PEME" ||
    containsHealthSpiClinicalPayload(input.questionNote ?? "")
  ) {
    throw new ComplianceExplainerError(
      403,
      "403_AI_HEALTH_SPI_FORBIDDEN",
      "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): Clinical PEME results and medical diagnoses are permanently excluded from AI processing or external transmission."
    );
  }
}

class DeterministicComplianceExplainerProvider implements AiExplainerProvider {
  readonly mode: AiProviderMode = "deterministic";
  readonly modelIdentifier = DETERMINISTIC_EXPLAINER_MODEL_ID;

  async explainGuardrail(
    input: AiComplianceExplainerRequest
  ): Promise<AiComplianceExplainerResponse> {
    assertNotClinicalHealthSpiForExplainer(input);
    const result = buildDeterministicGuardrailExplanation({
      domain: input.domain,
      guardrailCode: input.guardrailCode,
      questionNote: input.questionNote,
      tenantPolicyContext: input.tenantPolicyContext,
    });
    return {
      providerMode: "deterministic",
      modelIdentifier: this.modelIdentifier,
      ...result,
    };
  }
}

class ExternalZdrComplianceExplainerProvider implements AiExplainerProvider {
  readonly mode: AiProviderMode = "external_zdr";
  readonly modelIdentifier: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string;

  constructor(config?: {
    readonly endpoint?: string;
    readonly apiKey?: string;
    readonly model?: string;
  }) {
    const rawEndpoint = config?.endpoint ?? process.env.AI_API_ENDPOINT ?? "";
    const rawKey = (config?.apiKey ?? process.env.AI_API_KEY ?? "").trim();
    const rawModel = (config?.model ?? process.env.AI_MODEL ?? "").trim();

    const validated = validateAiApiEndpoint(rawEndpoint);
    if (!rawKey || rawKey.startsWith("change_me_")) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_API_KEY must be configured before using AI_PROVIDER=external_zdr."
      );
    }
    if (!rawModel) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_MODEL must be configured before using AI_PROVIDER=external_zdr."
      );
    }

    this.endpointUrl = validated.normalizedUrl;
    this.apiKey = rawKey;
    this.modelIdentifier = rawModel.slice(0, 100);
  }

  async explainGuardrail(
    input: AiComplianceExplainerRequest
  ): Promise<AiComplianceExplainerResponse> {
    // Hard-refuse clinical Health-SPI content before any outbound HTTP call
    assertNotClinicalHealthSpiForExplainer(input);

    const baseline = buildDeterministicGuardrailExplanation({
      domain: input.domain,
      guardrailCode: input.guardrailCode,
      questionNote: input.questionNote,
      tenantPolicyContext: input.tenantPolicyContext,
    });

    const outboundQuestion = input.questionNote
      ? scrubPiiAndStatutoryIds(input.questionNote.trim()).slice(0, 600)
      : null;

    let response: Response;
    try {
      response = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Data-Retention": "none",
          "X-No-Training": "true",
          "X-Zero-Data-Retention": "true",
        },
        body: JSON.stringify({
          model: this.modelIdentifier,
          task: "compliance_guardrail_explainer",
          domain: input.domain,
          guardrailCode: input.guardrailCode.trim().toUpperCase(),
          sanitizedQuestionNote: outboundQuestion,
          tenantPolicyContext: input.tenantPolicyContext,
          zeroDataRetention: true,
          noTraining: true,
        }),
        signal: AbortSignal.timeout(EXTERNAL_ZDR_TIMEOUT_MS),
      });
    } catch {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_UNAVAILABLE",
        "External zero-data-retention AI endpoint timed out or could not be reached within 15 seconds."
      );
    }

    if (!response.ok) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_ERROR",
        `External zero-data-retention AI endpoint returned HTTP ${response.status}.`
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      readonly plainLanguageSummary?: unknown;
      readonly whyBlockedOrFlagged?: unknown;
      readonly compliantNextSteps?: unknown;
      readonly escalationNote?: unknown;
    };

    const mergedRaw: AiGuardrailExplanationJson = {
      ...baseline.explanation,
      plainLanguageSummary:
        typeof payload.plainLanguageSummary === "string" &&
        payload.plainLanguageSummary.trim().length > 0
          ? payload.plainLanguageSummary.trim()
          : baseline.explanation.plainLanguageSummary,
      whyBlockedOrFlagged:
        typeof payload.whyBlockedOrFlagged === "string" &&
        payload.whyBlockedOrFlagged.trim().length > 0
          ? payload.whyBlockedOrFlagged.trim()
          : baseline.explanation.whyBlockedOrFlagged,
      compliantNextSteps: Array.isArray(payload.compliantNextSteps)
        ? payload.compliantNextSteps
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .slice(0, 8)
            .concat(
              payload.compliantNextSteps.length > 0
                ? []
                : baseline.explanation.compliantNextSteps
            )
        : baseline.explanation.compliantNextSteps,
      escalationNote:
        typeof payload.escalationNote === "string" &&
        payload.escalationNote.trim().length > 0
          ? payload.escalationNote.trim()
          : baseline.explanation.escalationNote,
      legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
      zeroRawPiiGuarantee: true,
    };

    return {
      providerMode: "external_zdr",
      modelIdentifier: this.modelIdentifier,
      explanation: sanitizeGuardrailExplanationPayload(mergedRaw),
      contextFingerprint: baseline.contextFingerprint,
      sanitizedQuestionNote: baseline.sanitizedQuestionNote,
    };
  }
}

export function createExternalZdrExplainerForConfig(config: {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
}): AiExplainerProvider {
  return new ExternalZdrComplianceExplainerProvider(config);
}

export async function runComplianceGuardrailExplainer(
  input: AiComplianceExplainerRequest,
  overrideMode?: AiProviderMode
): Promise<AiComplianceExplainerResponse> {
  const mode = overrideMode ?? resolveAiProviderMode();
  const provider: AiExplainerProvider =
    mode === "external_zdr"
      ? new ExternalZdrComplianceExplainerProvider()
      : new DeterministicComplianceExplainerProvider();
  return provider.explainGuardrail(input);
}

// =============================================================================
// Governed Probation & Attendance Anomaly Digest Provider (`ANOMALY_DIGEST`)
// =============================================================================

const DETERMINISTIC_DIGEST_MODEL_ID =
  "loombrace-deterministic-anomaly-digest-v1";

export type AiAnomalyDigestProviderRequest = BuildAnomalyDigestInput;

export interface AiAnomalyDigestProviderResponse {
  readonly providerMode: AiProviderMode;
  readonly modelIdentifier: string;
  readonly digest: AiAnomalyDigestJson;
  readonly inputFingerprint: string;
  readonly totalAnomalies: number;
  readonly highSeverityCount: number;
}

export interface AiAnomalyDigestProvider {
  readonly mode: AiProviderMode;
  readonly modelIdentifier: string;
  generateDigest(
    input: AiAnomalyDigestProviderRequest
  ): Promise<AiAnomalyDigestProviderResponse>;
}

class DeterministicAnomalyDigestProvider implements AiAnomalyDigestProvider {
  readonly mode: AiProviderMode = "deterministic";
  readonly modelIdentifier = DETERMINISTIC_DIGEST_MODEL_ID;

  async generateDigest(
    input: AiAnomalyDigestProviderRequest
  ): Promise<AiAnomalyDigestProviderResponse> {
    const result = buildDeterministicAnomalyDigest(input);
    return {
      providerMode: "deterministic",
      modelIdentifier: this.modelIdentifier,
      ...result,
    };
  }
}

class ExternalZdrAnomalyDigestProvider implements AiAnomalyDigestProvider {
  readonly mode: AiProviderMode = "external_zdr";
  readonly modelIdentifier: string;
  private readonly endpointUrl: string;
  private readonly apiKey: string;

  constructor(config?: {
    readonly endpoint?: string;
    readonly apiKey?: string;
    readonly model?: string;
  }) {
    const rawEndpoint = config?.endpoint ?? process.env.AI_API_ENDPOINT ?? "";
    const rawKey = (config?.apiKey ?? process.env.AI_API_KEY ?? "").trim();
    const rawModel = (config?.model ?? process.env.AI_MODEL ?? "").trim();

    const validated = validateAiApiEndpoint(rawEndpoint);
    if (!rawKey || rawKey.startsWith("change_me_")) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_API_KEY must be configured before using AI_PROVIDER=external_zdr."
      );
    }
    if (!rawModel) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_MISCONFIGURED",
        "AI_MODEL must be configured before using AI_PROVIDER=external_zdr."
      );
    }

    this.endpointUrl = validated.normalizedUrl;
    this.apiKey = rawKey;
    this.modelIdentifier = rawModel.slice(0, 100);
  }

  async generateDigest(
    input: AiAnomalyDigestProviderRequest
  ): Promise<AiAnomalyDigestProviderResponse> {
    // Always compute the deterministic baseline locally first (zero-SPI/zero-PII)
    const baseline = buildDeterministicAnomalyDigest(input);

    let response: Response;
    try {
      response = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Data-Retention": "none",
          "X-No-Training": "true",
          "X-Zero-Data-Retention": "true",
        },
        body: JSON.stringify({
          model: this.modelIdentifier,
          task: "probation_attendance_anomaly_digest",
          scope: baseline.digest.scope,
          ouScopeLabel: baseline.digest.ouScopeLabel,
          windowStartDate: baseline.digest.windowStartDate,
          windowEndDate: baseline.digest.windowEndDate,
          counts: baseline.digest.counts,
          items: baseline.digest.items,
          zeroDataRetention: true,
          noTraining: true,
        }),
        signal: AbortSignal.timeout(EXTERNAL_ZDR_TIMEOUT_MS),
      });
    } catch {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_UNAVAILABLE",
        "External zero-data-retention AI endpoint timed out or could not be reached within 15 seconds."
      );
    }

    if (!response.ok) {
      throw new ModuleError(
        422,
        "422_AI_PROVIDER_ERROR",
        `External zero-data-retention AI endpoint returned HTTP ${response.status}.`
      );
    }

    const payload = (await response.json().catch(() => ({}))) as {
      readonly executiveSummary?: unknown;
    };

    const mergedDigest = sanitizeAnomalyDigestPayload({
      ...baseline.digest,
      executiveSummary:
        typeof payload.executiveSummary === "string" &&
        payload.executiveSummary.trim().length > 0
          ? payload.executiveSummary.trim()
          : baseline.digest.executiveSummary,
      advisoryDisclaimer: ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
      zeroSpiGuarantee: true,
      zeroPiiGuarantee: true,
    });

    return {
      providerMode: "external_zdr",
      modelIdentifier: this.modelIdentifier,
      digest: mergedDigest,
      inputFingerprint: baseline.inputFingerprint,
      totalAnomalies: mergedDigest.counts.total,
      highSeverityCount: mergedDigest.counts.high,
    };
  }
}

export function createExternalZdrDigestGeneratorForConfig(config: {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly model: string;
}): AiAnomalyDigestProvider {
  return new ExternalZdrAnomalyDigestProvider(config);
}

export async function runAnomalyDigestGenerator(
  input: AiAnomalyDigestProviderRequest,
  overrideMode?: AiProviderMode
): Promise<AiAnomalyDigestProviderResponse> {
  const mode = overrideMode ?? resolveAiProviderMode();
  const provider: AiAnomalyDigestProvider =
    mode === "external_zdr"
      ? new ExternalZdrAnomalyDigestProvider()
      : new DeterministicAnomalyDigestProvider();
  return provider.generateDigest(input);
}
