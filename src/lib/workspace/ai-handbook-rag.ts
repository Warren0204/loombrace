/**
 * Pure deterministic Policy-Grounded Employee Handbook RAG Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Pure TypeScript + Node.js 26 built-in `node:crypto` only (zero npm deps,
 *   zero PostgreSQL extensions, zero DB, zero network, zero DOM, zero top-level
 *   env reads).
 * - Strict structural isolation: operates ONLY on pre-filtered PUBLISHED
 *   handbook chunks passed in from SQL — never personal 201 records or
 *   HEALTH_PEME files.
 * - Rejects clinical Health-SPI content in drafts (`422_HANDBOOK_HEALTH_SPI_FORBIDDEN`)
 *   and queries (`422_AI_HEALTH_SPI_QUERY_FORBIDDEN`), and refuses personal
 *   employee lookups safely via abstention.
 * - Scrubs statutory IDs (SSS, TIN, PhilHealth, Pag-IBIG), emails, and phone
 *   numbers across questions, chunks, excerpts, and answers.
 * - Slash-normalized `ou_materialized_path` helpers prevent sibling prefix leaks
 *   (e.g., `/hq/ops/` never matches `/hq/ops-2/`).
 */

import { createHash } from "node:crypto";
import type {
  AiHandbookAnswerJson,
  AiHandbookCitation,
} from "@/db/schema/12-ai-governance";
import {
  containsHealthSpiClinicalPayload,
  scrubPiiAndStatutoryIds,
} from "@/lib/workspace/ai-compliance-explainer";

export const HANDBOOK_DOCUMENT_CATEGORIES = [
  "EMPLOYEE_HANDBOOK",
  "LEAVE_POLICY",
  "ATTENDANCE_BREAKS",
  "CODE_OF_CONDUCT",
  "REMOTE_WORK",
  "SECURITY_PRIVACY",
  "COMPENSATION_BENEFITS",
  "GENERAL_POLICY",
] as const;

export type HandbookDocumentCategory =
  (typeof HANDBOOK_DOCUMENT_CATEGORIES)[number];

export const HANDBOOK_AUDIENCE_SCOPES = [
  "ALL_ACTIVE_STAFF",
  "MANAGERS_AND_HR",
  "HR_ONLY",
] as const;

export type HandbookAudienceScope = (typeof HANDBOOK_AUDIENCE_SCOPES)[number];

export const HANDBOOK_DOC_STATUSES = [
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
] as const;

export type HandbookDocStatus = (typeof HANDBOOK_DOC_STATUSES)[number];

export const HANDBOOK_FEEDBACK_STATUSES = [
  "UNREVIEWED",
  "HELPFUL",
  "FLAGGED_FOR_HR_REVIEW",
] as const;

export type HandbookFeedbackStatus =
  (typeof HANDBOOK_FEEDBACK_STATUSES)[number];

export const HANDBOOK_CATEGORY_LABELS: Readonly<
  Record<HandbookDocumentCategory, string>
> = {
  EMPLOYEE_HANDBOOK: "Employee Handbook",
  LEAVE_POLICY: "Leave & Time-Off Policy",
  ATTENDANCE_BREAKS: "Attendance & Breaks Policy",
  CODE_OF_CONDUCT: "Code of Conduct",
  REMOTE_WORK: "Remote & Hybrid Work",
  SECURITY_PRIVACY: "Security & Data Privacy",
  COMPENSATION_BENEFITS: "Compensation & Benefits",
  GENERAL_POLICY: "General Policy",
};

export const HANDBOOK_AUDIENCE_LABELS: Readonly<
  Record<HandbookAudienceScope, string>
> = {
  ALL_ACTIVE_STAFF: "All Active Staff",
  MANAGERS_AND_HR: "Managers & HR",
  HR_ONLY: "HR Only",
};

export const HANDBOOK_RAG_DISCLAIMER =
  "Policy Reference Assistant — Grounded Strictly in Published Organization Handbooks. Informational Only and Not Legal Advice. Confirm Formal Determinations with HR or Qualified Legal Counsel.";

export const MAX_HANDBOOK_CHUNKS = 120;
export const MAX_HANDBOOK_CHUNK_CHARS = 900;
export const MAX_HANDBOOK_CITATIONS = 3;
export const MIN_RELEVANCE_SCORE_BPS = 1200;

export type HandbookRagErrorCode =
  | "403_AI_FEATURES_DISABLED"
  | "403_AI_PIA_REQUIRED"
  | "403_AI_PIA_SCOPE_REQUIRED"
  | "422_HANDBOOK_HEALTH_SPI_FORBIDDEN"
  | "422_AI_HEALTH_SPI_QUERY_FORBIDDEN"
  | "422_HANDBOOK_CONTENT_EMPTY";

export class HandbookRagError extends Error {
  readonly httpStatus: 403 | 422;
  readonly code: HandbookRagErrorCode;

  constructor(
    httpStatus: 403 | 422,
    code: HandbookRagErrorCode,
    message: string
  ) {
    super(message);
    this.name = "HandbookRagError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export interface HandbookChunkDraft {
  readonly chunkIndex: number;
  readonly sectionHeading: string;
  readonly contentText: string;
  readonly contentSha256: string;
  readonly tokenCount: number;
  readonly keywords: readonly string[];
}

export interface HandbookChunkingResult {
  readonly normalizedMarkdown: string;
  readonly contentSha256: string;
  readonly chunks: readonly HandbookChunkDraft[];
}

export interface HandbookCandidateChunk {
  readonly ahdId: string;
  readonly ahdTitle: string;
  readonly ahdVersionLabel: string;
  readonly ahdCategory: string;
  readonly ahcId: string;
  readonly chunkIndex: number;
  readonly sectionHeading: string;
  readonly contentText: string;
  readonly contentSha256: string;
  readonly tokenCount: number;
  readonly keywords: readonly string[];
}

export interface HandbookRagEligibilityInput {
  readonly orgAiFeaturesEnabled: boolean;
  readonly hasActivePia: boolean;
  readonly piaEnabledScopes: readonly string[];
  readonly question: string;
}

export interface DeterministicHandbookAnswerInput {
  readonly question: string;
  readonly roleSnapshot: string;
  readonly candidateChunks: readonly HandbookCandidateChunk[];
}

export interface DeterministicHandbookAnswerResult {
  readonly answer: AiHandbookAnswerJson;
  readonly questionFingerprint: string;
  readonly sanitizedQuestion: string;
  readonly abstained: boolean;
  readonly groundedCitationCount: number;
  readonly selectedTopChunks: readonly HandbookCandidateChunk[];
}

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "get",
  "has",
  "have",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "its",
  "me",
  "my",
  "no",
  "not",
  "of",
  "on",
  "or",
  "our",
  "per",
  "should",
  "so",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "to",
  "under",
  "up",
  "us",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

// =============================================================================
// 1. Slash-Normalized OU Materialized-Path Helpers (Anti-Prefix-Leakage)
// =============================================================================

export function normalizeOuMaterializedPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\/+/g, "/");
  if (!cleaned || cleaned === "/") {
    return "/";
  }
  const withLeading = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

/**
 * Returns true iff `candidateAncestorPath` is the same OU or a strict ancestor
 * of `memberOuPath` using slash-delimited segments (so `/hq/ops/` never matches
 * `/hq/ops-2/`).
 */
export function isOuAncestorOrSame(
  candidateAncestorPath: string,
  memberOuPath: string
): boolean {
  const ancestor = normalizeOuMaterializedPath(candidateAncestorPath);
  const member = normalizeOuMaterializedPath(memberOuPath);
  return member.startsWith(ancestor);
}

/**
 * Returns true iff `targetOuPath` lies inside `rootScopePath` (same or child)
 * using slash-delimited segments (so `/hq/ops-2/` never matches `/hq/ops/`).
 */
export function isOuWithinSubtree(
  targetOuPath: string,
  rootScopePath: string
): boolean {
  const target = normalizeOuMaterializedPath(targetOuPath);
  const root = normalizeOuMaterializedPath(rootScopePath);
  return target.startsWith(root);
}

// =============================================================================
// 2. Role -> Eligible Handbook Audience Mapping (RBAC Boundary)
// =============================================================================

export function resolveEligibleAudiencesForRole(
  baseAccessLevel: string
): readonly HandbookAudienceScope[] {
  const norm = baseAccessLevel.trim().toUpperCase();
  if (norm === "ORG_OWNER" || norm === "PEOPLE_ADMIN") {
    return ["ALL_ACTIVE_STAFF", "MANAGERS_AND_HR", "HR_ONLY"];
  }
  if (norm === "PEOPLE_MANAGER") {
    return ["ALL_ACTIVE_STAFF", "MANAGERS_AND_HR"];
  }
  if (norm === "EMPLOYEE") {
    return ["ALL_ACTIVE_STAFF"];
  }
  // PRE_BOARDING, PLATFORM_SUPERADMIN, or unknown roles receive zero eligibility
  return [];
}

// =============================================================================
// 3. Health-SPI & Personal Employee Lookup Refusal Guards
// =============================================================================

const EXTRA_HANDBOOK_HEALTH_SPI_PATTERNS: readonly RegExp[] = [
  /\bmental\s+health\s+(?:diagnosis|record|report|evaluation|treatment)\b/i,
  /\bpsychiatric\s+(?:evaluation|diagnosis|record|medication)\b/i,
  /\bmedical\s+history\b/i,
  /\bhealth\s+condition\s+of\b/i,
  /\bemployee(?:'s)?\s+(?:peme|medical|health)\s+(?:file|record|result|clearance\s+result)\b/i,
  /\bpeme\s+(?:result|diagnosis|finding|report|score|lab)\b/i,
  /\bserology\b/i,
  /\bx[\s-]?ray\s+(?:result|finding|film)\b/i,
];

export function detectHandbookHealthSpiContent(text: string): boolean {
  if (!text || text.trim().length === 0) return false;
  if (containsHealthSpiClinicalPayload(text)) return true;
  return EXTRA_HANDBOOK_HEALTH_SPI_PATTERNS.some((pattern) =>
    pattern.test(text)
  );
}

const PERSONAL_EMPLOYEE_LOOKUP_PATTERNS: readonly RegExp[] = [
  /\b(?:what\s+is|show|tell\s+me|give\s+me|find|lookup|look\s+up|get)\b.{0,45}\b(?:salary|pay|compensation|bank\s+account|sss|tin|philhealth|pag[\s-]?ibig|address|phone|email|201\s+file|probation\s+score|performance\s+rating)\b/i,
  /\bhow\s+much\s+does\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+(?:earn|make)\b/,
  /\b(?:home\s+address|phone\s+number|government\s+id|birth\s*date|payslip)\s+(?:of|for)\s+/i,
  /\b(?:[A-Z]{2,4}-\d{3,6})\b.{0,40}\b(?:salary|pay|201|peme|rating|sss|tin|address)\b/i,
  /\b(?:my\s+coworker|my\s+colleague|another\s+employee)(?:'s)?\s+(?:salary|leave\s+balance|201|peme|rating|record)\b/i,
];

export function detectPersonalEmployeeLookupQuery(question: string): boolean {
  if (!question || question.trim().length === 0) return false;
  return PERSONAL_EMPLOYEE_LOOKUP_PATTERNS.some((pattern) =>
    pattern.test(question)
  );
}

// =============================================================================
// 4. Tokenization, Keyword Extraction & Deterministic Markdown Chunker
// =============================================================================

export function sha256HexUtf8(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function tokenizeNormalized(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[`*_#>\[\]()]/g, " ")
    .replace(/[^a-z0-9\-]+/g, " ")
    .trim();
  if (!cleaned) return [];

  const tokens: string[] = [];
  for (const part of cleaned.split(/\s+/)) {
    const trimmed = part.replace(/^-+|-+$/g, "");
    if (trimmed.length < 2) continue;
    if (STOPWORDS.has(trimmed)) continue;
    tokens.push(trimmed);
  }
  return tokens;
}

function extractTopKeywords(text: string, heading: string): string[] {
  const freq = new Map<string, number>();
  for (const tok of tokenizeNormalized(heading)) {
    freq.set(tok, (freq.get(tok) ?? 0) + 3);
  }
  for (const tok of tokenizeNormalized(text)) {
    freq.set(tok, (freq.get(tok) ?? 0) + 1);
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 24)
    .map(([word]) => word);
}

function splitOversizedParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) return [paragraph];
  const sentences = paragraph
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) {
    const hardSlices: string[] = [];
    for (let i = 0; i < paragraph.length; i += maxChars) {
      hardSlices.push(paragraph.slice(i, i + maxChars).trim());
    }
    return hardSlices.filter(Boolean);
  }

  const parts: string[] = [];
  let buffer = "";
  for (const sentence of sentences) {
    if (!buffer) {
      buffer = sentence;
    } else if (buffer.length + 1 + sentence.length <= maxChars) {
      buffer = `${buffer} ${sentence}`;
    } else {
      parts.push(buffer);
      buffer = sentence;
    }
  }
  if (buffer) {
    parts.push(buffer);
  }
  return parts;
}

/**
 * Deterministically chunks handbook Markdown into section-aware, SHA-256 hashed
 * blocks bounded to ~900 chars/chunk (max 120 chunks) with normalized keywords.
 */
export function chunkHandbookMarkdown(
  rawMarkdown: string
): HandbookChunkingResult {
  const normalizedMarkdown = rawMarkdown
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();

  if (normalizedMarkdown.length === 0) {
    throw new HandbookRagError(
      422,
      "422_HANDBOOK_CONTENT_EMPTY",
      "422 Unprocessable Entity (422_HANDBOOK_CONTENT_EMPTY): Handbook Markdown content cannot be empty."
    );
  }

  const lines = normalizedMarkdown.split("\n");
  interface SectionBlock {
    readonly heading: string;
    readonly paragraphs: string[];
  }

  const sections: SectionBlock[] = [];
  let currentHeading = "General Policy";
  let currentParaLines: string[] = [];
  let currentParagraphs: string[] = [];

  const flushParagraph = () => {
    const joined = currentParaLines.join(" ").trim();
    if (joined.length > 0) {
      currentParagraphs.push(joined);
    }
    currentParaLines = [];
  };

  const flushSection = () => {
    flushParagraph();
    if (currentParagraphs.length > 0) {
      sections.push({
        heading: currentHeading.slice(0, 180),
        paragraphs: currentParagraphs,
      });
      currentParagraphs = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const headingMatch = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      flushSection();
      currentHeading = headingMatch[2]!.trim().slice(0, 180) || "General Policy";
      continue;
    }
    if (line.length === 0) {
      flushParagraph();
      continue;
    }
    currentParaLines.push(line);
  }
  flushSection();

  const rawChunks: { heading: string; text: string }[] = [];
  for (const section of sections) {
    let buffer = "";
    for (const para of section.paragraphs) {
      const pieces = splitOversizedParagraph(para, MAX_HANDBOOK_CHUNK_CHARS);
      for (const piece of pieces) {
        if (!buffer) {
          buffer = piece;
        } else if (buffer.length + 2 + piece.length <= MAX_HANDBOOK_CHUNK_CHARS) {
          buffer = `${buffer}\n\n${piece}`;
        } else {
          rawChunks.push({ heading: section.heading, text: buffer });
          buffer = piece;
        }
      }
    }
    if (buffer) {
      rawChunks.push({ heading: section.heading, text: buffer });
    }
  }

  const boundedChunks = rawChunks.slice(0, MAX_HANDBOOK_CHUNKS);
  if (boundedChunks.length === 0) {
    throw new HandbookRagError(
      422,
      "422_HANDBOOK_CONTENT_EMPTY",
      "422 Unprocessable Entity (422_HANDBOOK_CONTENT_EMPTY): Handbook content produced zero indexable policy sections."
    );
  }

  const chunks: HandbookChunkDraft[] = boundedChunks.map((entry, idx) => {
    const scrubbedHeading =
      scrubPiiAndStatutoryIds(entry.heading).slice(0, 180) || "General Policy";
    const scrubbedContent = scrubPiiAndStatutoryIds(entry.text).trim();
    const tokenCount = Math.max(
      1,
      scrubbedContent.split(/\s+/).filter(Boolean).length
    );
    const keywords = extractTopKeywords(scrubbedContent, scrubbedHeading);
    const contentSha256 = sha256HexUtf8(
      `${idx}|${scrubbedHeading}|${scrubbedContent}`
    );

    return {
      chunkIndex: idx,
      sectionHeading: scrubbedHeading,
      contentText: scrubbedContent,
      contentSha256,
      tokenCount,
      keywords,
    };
  });

  return {
    normalizedMarkdown,
    contentSha256: sha256HexUtf8(normalizedMarkdown),
    chunks,
  };
}

// =============================================================================
// 5. Eligibility Guard & Answer Sanitizer
// =============================================================================

export function assertHandbookRagEligible(
  input: HandbookRagEligibilityInput
): void {
  if (input.orgAiFeaturesEnabled !== true) {
    throw new HandbookRagError(
      403,
      "403_AI_FEATURES_DISABLED",
      "403 Forbidden (403_AI_FEATURES_DISABLED): Optional AI features are disabled for this organization. An Organization Owner must record an NPC Circular No. 2026-01 PIA attestation first."
    );
  }

  if (!input.hasActivePia) {
    throw new HandbookRagError(
      403,
      "403_AI_PIA_REQUIRED",
      "403 Forbidden (403_AI_PIA_REQUIRED): An active NPC Circular No. 2026-01 PIA attestation is required before querying the Employee Handbook Assistant."
    );
  }

  if (!input.piaEnabledScopes.includes("HANDBOOK_RAG")) {
    throw new HandbookRagError(
      403,
      "403_AI_PIA_SCOPE_REQUIRED",
      "403 Forbidden (403_AI_PIA_SCOPE_REQUIRED): The active NPC Circular No. 2026-01 PIA attestation does not authorize scope HANDBOOK_RAG. Update active PIA scopes as ORG_OWNER first."
    );
  }

  if (detectHandbookHealthSpiContent(input.question)) {
    throw new HandbookRagError(
      422,
      "422_AI_HEALTH_SPI_QUERY_FORBIDDEN",
      "422 Unprocessable Entity (422_AI_HEALTH_SPI_QUERY_FORBIDDEN): Clinical medical questions, PEME results, and health-sensitive SPI queries are permanently excluded from the Employee Handbook Assistant under RA 10173 Sec. 26(b)."
    );
  }
}

export function sanitizeHandbookAnswerPayload(
  payload: AiHandbookAnswerJson
): AiHandbookAnswerJson {
  const sanitizedCitations: AiHandbookCitation[] = payload.abstained
    ? []
    : payload.citations.slice(0, MAX_HANDBOOK_CITATIONS).map((c) => ({
        ahdId: String(c.ahdId),
        ahdTitle: scrubPiiAndStatutoryIds(String(c.ahdTitle ?? "")).slice(0, 180),
        ahdVersionLabel: scrubPiiAndStatutoryIds(
          String(c.ahdVersionLabel ?? "")
        ).slice(0, 32),
        ahdCategory: scrubPiiAndStatutoryIds(String(c.ahdCategory ?? "")).slice(
          0,
          64
        ),
        ahcId: String(c.ahcId),
        chunkIndex: Math.max(0, Math.round(Number(c.chunkIndex) || 0)),
        sectionHeading: scrubPiiAndStatutoryIds(
          String(c.sectionHeading ?? "General Policy")
        ).slice(0, 180),
        excerpt: scrubPiiAndStatutoryIds(String(c.excerpt ?? "")).slice(0, 600),
        relevanceScoreBps: Math.max(
          0,
          Math.min(10_000, Math.round(Number(c.relevanceScoreBps) || 0))
        ),
      }));

  const isAbstained = payload.abstained || sanitizedCitations.length === 0;

  return {
    abstained: isAbstained,
    abstentionReason: isAbstained
      ? scrubPiiAndStatutoryIds(
          String(
            payload.abstentionReason ??
              "No published handbook policy accessible to your role matched this question with sufficient grounding."
          )
        ).slice(0, 400)
      : null,
    answerSummary: scrubPiiAndStatutoryIds(
      String(payload.answerSummary ?? "")
    ).slice(0, 1400),
    groundedCitationCount: isAbstained ? 0 : sanitizedCitations.length,
    citations: isAbstained ? [] : sanitizedCitations,
    disclaimer: HANDBOOK_RAG_DISCLAIMER,
    sanitizedQuestion: scrubPiiAndStatutoryIds(
      String(payload.sanitizedQuestion ?? "")
    ).slice(0, 600),
    zeroHealthSpiGuarantee: true,
    zeroRawPiiGuarantee: true,
  };
}

// =============================================================================
// 6. Deterministic BM25-Inspired Retrieval & Strict Abstention Gate
// =============================================================================

function buildBoundedExcerpt(content: string, queryTerms: readonly string[]): string {
  const cleaned = scrubPiiAndStatutoryIds(content).replace(/\s+/g, " ").trim();
  if (cleaned.length <= 360) return cleaned;

  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length > 0) {
    let bestIdx = 0;
    let bestHits = -1;
    for (let i = 0; i < sentences.length; i += 1) {
      const lower = sentences[i]!.toLowerCase();
      let hits = 0;
      for (const term of queryTerms) {
        if (lower.includes(term)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = i;
      }
    }
    const snippet = sentences.slice(bestIdx, bestIdx + 2).join(" ");
    if (snippet.length <= 420) return snippet;
    return `${snippet.slice(0, 417).trimEnd()}...`;
  }

  return `${cleaned.slice(0, 357).trimEnd()}...`;
}

function buildQuestionFingerprint(params: {
  readonly sanitizedQuestion: string;
  readonly roleSnapshot: string;
  readonly candidateChunks: readonly HandbookCandidateChunk[];
}): string {
  const sortedHashes = params.candidateChunks
    .map((c) => c.contentSha256)
    .sort((a, b) => a.localeCompare(b));
  return sha256HexUtf8(
    JSON.stringify({
      q: params.sanitizedQuestion.toLowerCase().trim(),
      role: params.roleSnapshot.toUpperCase(),
      corpus: sortedHashes,
    })
  );
}

/**
 * Answers a scrubbed policy question strictly from already tenant + RBAC + OU
 * pre-filtered PUBLISHED candidate chunks using deterministic BM25-inspired
 * scoring with heading/keyword boosts and a hard abstention gate.
 */
export function answerHandbookQuestionDeterministic(
  input: DeterministicHandbookAnswerInput
): DeterministicHandbookAnswerResult {
  if (detectHandbookHealthSpiContent(input.question)) {
    throw new HandbookRagError(
      422,
      "422_AI_HEALTH_SPI_QUERY_FORBIDDEN",
      "422 Unprocessable Entity (422_AI_HEALTH_SPI_QUERY_FORBIDDEN): Clinical medical questions, PEME results, and health-sensitive SPI queries are excluded from the Employee Handbook Assistant."
    );
  }

  const sanitizedQuestion = scrubPiiAndStatutoryIds(input.question.trim()).slice(
    0,
    600
  );
  const questionFingerprint = buildQuestionFingerprint({
    sanitizedQuestion,
    roleSnapshot: input.roleSnapshot,
    candidateChunks: input.candidateChunks,
  });

  if (detectPersonalEmployeeLookupQuery(sanitizedQuestion)) {
    const abstainedPayload = sanitizeHandbookAnswerPayload({
      abstained: true,
      abstentionReason:
        "PERSONAL_RECORD_LOOKUP_REFUSED: This assistant answers general policy questions from published handbooks only and cannot look up individual employee salaries, 201 files, IDs, or medical records.",
      answerSummary:
        "I cannot look up personal employee records, compensation, statutory IDs, or medical information. Please ask a general company policy question covered by your accessible published handbooks, or use the authorized workspace view for your role.",
      groundedCitationCount: 0,
      citations: [],
      disclaimer: HANDBOOK_RAG_DISCLAIMER,
      sanitizedQuestion,
      zeroHealthSpiGuarantee: true,
      zeroRawPiiGuarantee: true,
    });
    return {
      answer: abstainedPayload,
      questionFingerprint,
      sanitizedQuestion,
      abstained: true,
      groundedCitationCount: 0,
      selectedTopChunks: [],
    };
  }

  if (input.candidateChunks.length === 0) {
    const abstainedPayload = sanitizeHandbookAnswerPayload({
      abstained: true,
      abstentionReason:
        "NO_PUBLISHED_HANDBOOK_AVAILABLE: No published handbook sections are currently eligible for your role and organization unit.",
      answerSummary:
        "No published handbook policy is currently available for your role and organization unit. Please contact HR if you expect to see a policy document.",
      groundedCitationCount: 0,
      citations: [],
      disclaimer: HANDBOOK_RAG_DISCLAIMER,
      sanitizedQuestion,
      zeroHealthSpiGuarantee: true,
      zeroRawPiiGuarantee: true,
    });
    return {
      answer: abstainedPayload,
      questionFingerprint,
      sanitizedQuestion,
      abstained: true,
      groundedCitationCount: 0,
      selectedTopChunks: [],
    };
  }

  const queryTerms = Array.from(new Set(tokenizeNormalized(sanitizedQuestion)));
  if (queryTerms.length === 0) {
    const abstainedPayload = sanitizeHandbookAnswerPayload({
      abstained: true,
      abstentionReason:
        "INSUFFICIENT_QUERY_TERMS: Please ask a specific policy question with key terms (for example, leave, meal break, remote work, or privacy).",
      answerSummary:
        "I could not identify policy keywords in that question. Try asking about a specific topic such as Service Incentive Leave, break policy, remote work, or data privacy.",
      groundedCitationCount: 0,
      citations: [],
      disclaimer: HANDBOOK_RAG_DISCLAIMER,
      sanitizedQuestion,
      zeroHealthSpiGuarantee: true,
      zeroRawPiiGuarantee: true,
    });
    return {
      answer: abstainedPayload,
      questionFingerprint,
      sanitizedQuestion,
      abstained: true,
      groundedCitationCount: 0,
      selectedTopChunks: [],
    };
  }

  const N = input.candidateChunks.length;
  const avgDocLen =
    input.candidateChunks.reduce((acc, c) => acc + Math.max(1, c.tokenCount), 0) /
    Math.max(1, N);
  const k1 = 1.2;
  const b = 0.75;

  // Document frequency across eligible corpus
  const docTokensList = input.candidateChunks.map((chunk) => {
    const bodyTokens = tokenizeNormalized(chunk.contentText);
    const headingTokens = tokenizeNormalized(chunk.sectionHeading);
    const keywordSet = new Set(
      chunk.keywords.map((k) => k.toLowerCase().trim()).filter(Boolean)
    );
    const freq = new Map<string, number>();
    for (const tok of bodyTokens) {
      freq.set(tok, (freq.get(tok) ?? 0) + 1);
    }
    const headingSet = new Set(headingTokens);
    const titleTokens = new Set(tokenizeNormalized(chunk.ahdTitle));
    return { chunk, bodyTokens, freq, headingSet, keywordSet, titleTokens };
  });

  const df = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const doc of docTokensList) {
      if (
        doc.freq.has(term) ||
        doc.headingSet.has(term) ||
        doc.keywordSet.has(term) ||
        doc.titleTokens.has(term)
      ) {
        count += 1;
      }
    }
    df.set(term, count);
  }

  // Max theoretical BM25-inspired score for normalization into 0..10000 bps
  const maxTermIdfSum = queryTerms.reduce((sum, term) => {
    const termDf = df.get(term) ?? 0;
    if (termDf === 0) return sum;
    const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
    return sum + idf * (k1 + 1) * 1.45;
  }, 0);

  const scored = docTokensList.map((entry) => {
    const docLen = Math.max(1, entry.bodyTokens.length);
    let rawScore = 0;
    let matchedTerms = 0;

    for (const term of queryTerms) {
      const tf = entry.freq.get(term) ?? 0;
      const inHeading = entry.headingSet.has(term);
      const inKeyword = entry.keywordSet.has(term);
      const inTitle = entry.titleTokens.has(term);

      if (tf === 0 && !inHeading && !inKeyword && !inTitle) {
        continue;
      }
      matchedTerms += 1;

      const termDf = Math.max(1, df.get(term) ?? 1);
      const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
      const bm25Tf =
        tf > 0
          ? (tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docLen) / avgDocLen))
          : 0.35;

      let boost = 1.0;
      if (inHeading) boost += 0.55;
      else if (inKeyword) boost += 0.25;
      if (inTitle) boost += 0.15;

      rawScore += idf * bm25Tf * boost;
    }

    const coverageRatio = matchedTerms / queryTerms.length;
    const normalized =
      maxTermIdfSum > 0
        ? (rawScore / maxTermIdfSum) * 0.72 + coverageRatio * 0.28
        : 0;
    const relevanceScoreBps =
      matchedTerms === 0
        ? 0
        : Math.max(0, Math.min(10_000, Math.round(normalized * 10_000)));

    return {
      chunk: entry.chunk,
      matchedTerms,
      coverageRatio,
      relevanceScoreBps,
    };
  });

  scored.sort(
    (a, b) =>
      b.relevanceScoreBps - a.relevanceScoreBps ||
      b.matchedTerms - a.matchedTerms ||
      a.chunk.chunkIndex - b.chunk.chunkIndex
  );

  const best = scored[0];
  const requiresMinimumCoverage =
    queryTerms.length <= 2 ? 1 : 2;
  const hasSufficientGrounding =
    best !== undefined &&
    best.matchedTerms >= Math.min(requiresMinimumCoverage, queryTerms.length) &&
    best.relevanceScoreBps >= MIN_RELEVANCE_SCORE_BPS;

  if (!hasSufficientGrounding) {
    const abstainedPayload = sanitizeHandbookAnswerPayload({
      abstained: true,
      abstentionReason:
        "INSUFFICIENT_GROUNDING: No accessible published handbook section met the relevance threshold for this question. Returning zero citations to prevent unsupported claims.",
      answerSummary:
        "I could not find a policy section in the handbooks accessible to your role that reliably answers this question. Please verify with HR directly or rephrase using terms from your employee handbook.",
      groundedCitationCount: 0,
      citations: [],
      disclaimer: HANDBOOK_RAG_DISCLAIMER,
      sanitizedQuestion,
      zeroHealthSpiGuarantee: true,
      zeroRawPiiGuarantee: true,
    });
    return {
      answer: abstainedPayload,
      questionFingerprint,
      sanitizedQuestion,
      abstained: true,
      groundedCitationCount: 0,
      selectedTopChunks: [],
    };
  }

  const threshold = Math.max(
    MIN_RELEVANCE_SCORE_BPS,
    Math.round(best.relevanceScoreBps * 0.55)
  );
  const topMatches = scored
    .filter((item) => item.matchedTerms > 0 && item.relevanceScoreBps >= threshold)
    .slice(0, MAX_HANDBOOK_CITATIONS);

  const citations: AiHandbookCitation[] = topMatches.map((item) => ({
    ahdId: item.chunk.ahdId,
    ahdTitle: item.chunk.ahdTitle,
    ahdVersionLabel: item.chunk.ahdVersionLabel,
    ahdCategory: item.chunk.ahdCategory,
    ahcId: item.chunk.ahcId,
    chunkIndex: item.chunk.chunkIndex,
    sectionHeading: item.chunk.sectionHeading,
    excerpt: buildBoundedExcerpt(item.chunk.contentText, queryTerms),
    relevanceScoreBps: item.relevanceScoreBps,
  }));

  const primary = citations[0]!;
  const additionalRefs = citations
    .slice(1)
    .map((c) => `"${c.sectionHeading}" (${c.ahdTitle} ${c.ahdVersionLabel})`);
  const summaryLines = [
    `Based on "${primary.sectionHeading}" in ${primary.ahdTitle} (${primary.ahdVersionLabel}): ${primary.excerpt}`,
  ];
  if (additionalRefs.length > 0) {
    summaryLines.push(
      `Related policy section(s): ${additionalRefs.join("; ")}.`
    );
  }

  const answerPayload = sanitizeHandbookAnswerPayload({
    abstained: false,
    abstentionReason: null,
    answerSummary: summaryLines.join(" "),
    groundedCitationCount: citations.length,
    citations,
    disclaimer: HANDBOOK_RAG_DISCLAIMER,
    sanitizedQuestion,
    zeroHealthSpiGuarantee: true,
    zeroRawPiiGuarantee: true,
  });

  return {
    answer: answerPayload,
    questionFingerprint,
    sanitizedQuestion,
    abstained: false,
    groundedCitationCount: citations.length,
    selectedTopChunks: topMatches.map((m) => m.chunk),
  };
}
