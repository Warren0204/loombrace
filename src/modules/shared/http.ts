import { NextResponse } from "next/server";
import type { z } from "zod";
import { AuthzError } from "@/lib/authz";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
} as const;

export type ModuleHttpStatus =
  | 400
  | 401
  | 402
  | 403
  | 404
  | 405
  | 409
  | 410
  | 412
  | 413
  | 415
  | 422
  | 429
  | 500;

export class ModuleError extends Error {
  readonly httpStatus: ModuleHttpStatus;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    httpStatus: ModuleHttpStatus,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ModuleError";
    this.httpStatus = httpStatus;
    this.code = code;
    this.details = details;
  }

  toResponse(): NextResponse {
    return NextResponse.json(
      {
        ok: false,
        code: this.code,
        message: this.message,
        ...(this.details ?? {}),
      },
      {
        status: this.httpStatus,
        headers: NO_STORE_HEADERS,
      }
    );
  }
}

export interface TrustedRequestMeta {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

function sanitizeHeaderValue(
  raw: string | null | undefined,
  maxLength: number
): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength);
}

function firstForwardedIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const firstToken = raw.split(",")[0]?.trim();
  return sanitizeHeaderValue(firstToken, 128);
}

/**
 * Extracts trusted client IP and User-Agent metadata aligned with OWASP ASVS V4.1.3.
 *
 * Priority order:
 * 1. `x-vercel-forwarded-for` (Vercel edge-injected trusted client IP)
 * 2. `cf-connecting-ip` (Cloudflare proxy)
 * 3. `x-real-ip` (reverse proxy single-hop header)
 * 4. `x-forwarded-for` (local / generic reverse proxy fallback)
 */
export function extractTrustedRequestMeta(
  headers: Headers
): TrustedRequestMeta {
  const ipAddress =
    firstForwardedIp(headers.get("x-vercel-forwarded-for")) ??
    sanitizeHeaderValue(headers.get("cf-connecting-ip"), 128) ??
    sanitizeHeaderValue(headers.get("x-real-ip"), 128) ??
    firstForwardedIp(headers.get("x-forwarded-for")) ??
    null;

  const userAgent = sanitizeHeaderValue(headers.get("user-agent"), 256);

  return {
    ipAddress,
    userAgent,
  };
}

export interface PgErrorInfo {
  readonly code: string | undefined;
  readonly constraint: string | undefined;
  readonly message: string;
}

export function extractPgErrorInfo(error: unknown): PgErrorInfo {
  let cursor: unknown = error;
  let code: string | undefined;
  let constraint: string | undefined;
  const messages: string[] = [];

  for (let depth = 0; depth < 4 && cursor && typeof cursor === "object"; depth += 1) {
    const rec = cursor as {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
      message?: unknown;
      cause?: unknown;
    };

    if (!code && typeof rec.code === "string") {
      code = rec.code;
    }
    if (!constraint && typeof rec.constraint === "string") {
      constraint = rec.constraint;
    }
    if (!constraint && typeof rec.constraint_name === "string") {
      constraint = rec.constraint_name;
    }
    if (typeof rec.message === "string" && rec.message.trim().length > 0) {
      messages.push(rec.message.trim());
    }
    cursor = rec.cause;
  }

  return {
    code,
    constraint,
    message: messages.join(" ").trim(),
  };
}

/**
 * Parses and validates an incoming JSON request body using a strict Zod schema,
 * rejecting malformed JSON and unexpected properties (BOPLA / mass-assignment defense).
 */
export async function parseStrictJson<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<{ readonly data: T; readonly rawBody: Record<string, unknown> }> {
  let parsedJson: unknown;
  try {
    parsedJson = await request.json();
  } catch {
    throw new ModuleError(
      422,
      "422_INVALID_JSON",
      "Request body must be valid JSON."
    );
  }

  if (
    parsedJson === null ||
    typeof parsedJson !== "object" ||
    Array.isArray(parsedJson)
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_REQUEST_BODY",
      "Request body must be a JSON object."
    );
  }

  const validation = schema.safeParse(parsedJson);
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    const pathLabel =
      firstIssue && firstIssue.path.length > 0
        ? `${firstIssue.path.join(".")}: `
        : "";
    throw new ModuleError(
      422,
      "422_INVALID_REQUEST_BODY",
      `${pathLabel}${firstIssue?.message ?? "Request payload failed schema validation."}`,
      {
        issues: validation.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      }
    );
  }

  return {
    data: validation.data,
    rawBody: parsedJson as Record<string, unknown>,
  };
}

export function jsonSuccess<T>(payload: T, status: number = 200): NextResponse {
  return NextResponse.json(payload, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

export function handleModuleError(error: unknown): NextResponse {
  if (error instanceof AuthzError) {
    return error.toResponse();
  }

  if (error instanceof ModuleError) {
    return error.toResponse();
  }

  const pg = extractPgErrorInfo(error);

  if (pg.message.includes("409_LAST_ORG_OWNER")) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_LAST_ORG_OWNER",
        message:
          "409 Conflict (409_LAST_ORG_OWNER): Cannot remove, demote, or deactivate the last active ORG_OWNER. Promote a backup co-owner first.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.message.includes("409_DAY1_STANDARDS_IMMUTABLE")) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_DAY1_STANDARDS_IMMUTABLE",
        message:
          "409 Conflict (409_DAY1_STANDARDS_IMMUTABLE): Day-1 probation standards are sealed after RA 8792 signing and cannot be modified.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    (pg.message.includes("405_AUDIT_LOG_IMMUTABLE") ||
      pg.message.toLowerCase().includes("audit_logs"))
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AUDIT_LOG_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AUDIT_LOG_IMMUTABLE): audit_logs is strictly append-only.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    (pg.message.includes("405_LEAVE_LEDGER_IMMUTABLE") ||
      pg.message.toLowerCase().includes("leave_ledger_entries"))
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_LEAVE_LEDGER_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_LEAVE_LEDGER_IMMUTABLE): leave_ledger_entries is strictly append-only.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    (pg.message.includes("405_PAYROLL_FINALIZED_IMMUTABLE") ||
      pg.message.toLowerCase().includes("payroll_items"))
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_PAYROLL_FINALIZED_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_PAYROLL_FINALIZED_IMMUTABLE): Finalized payroll items are immutable.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    (pg.message.includes("405_PERFORMANCE_REVIEW_IMMUTABLE") ||
      pg.message.toLowerCase().includes("performance_reviews"))
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_PERFORMANCE_REVIEW_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_PERFORMANCE_REVIEW_IMMUTABLE): Locked or acknowledged performance reviews are immutable.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    (pg.message.includes("405_OFFBOARDING_COMPLETED_IMMUTABLE") ||
      pg.message.toLowerCase().includes("offboarding_cases"))
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_OFFBOARDING_COMPLETED_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_OFFBOARDING_COMPLETED_IMMUTABLE): Completed offboarding cases are immutable.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("405_SCIM_TOKEN_HASH_IMMUTABLE")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_SCIM_TOKEN_HASH_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_SCIM_TOKEN_HASH_IMMUTABLE): SCIM token hash and identity fields are immutable.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("412_VERIFIED_DOMAIN_REQUIRED")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "412_VERIFIED_DOMAIN_REQUIRED",
        message:
          "412 Precondition Failed (412_VERIFIED_DOMAIN_REQUIRED): Active identity providers require a DNS-verified corporate domain.",
      },
      { status: 412, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("403_CROSS_TENANT_DOMAIN_FORBIDDEN")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_CROSS_TENANT_DOMAIN_FORBIDDEN",
        message:
          "403 Forbidden (403_CROSS_TENANT_DOMAIN_FORBIDDEN): Selected domain does not belong to this organization.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("405_AI_PIA_IMMUTABLE")) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_PIA_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_PIA_IMMUTABLE): NPC Circular No. 2026-01 PIA attestation records are immutable except for ACTIVE -> REVOKED.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("405_AI_PRECHECK_IMMUTABLE")) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_PRECHECK_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_PRECHECK_IMMUTABLE): AI document pre-check analysis fields and finalized human decisions are immutable.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("403_AI_HEALTH_SPI_FORBIDDEN")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_AI_HEALTH_SPI_FORBIDDEN",
        message:
          "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): HEALTH_PEME and health-sensitive SPI documents are permanently excluded from AI processing under RA 10173.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("403_AI_FEATURES_DISABLED")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_AI_FEATURES_DISABLED",
        message:
          "403 Forbidden (403_AI_FEATURES_DISABLED): Optional AI features are disabled for this organization.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("403_AI_PIA_REQUIRED")) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_AI_PIA_REQUIRED",
        message:
          "403 Forbidden (403_AI_PIA_REQUIRED): An active NPC Circular No. 2026-01 Privacy Impact Assessment (PIA) attestation is required before running AI pre-checks.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("403_AI_PIA_SCOPE_REQUIRED")) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_AI_PIA_SCOPE_REQUIRED",
        message:
          "403 Forbidden (403_AI_PIA_SCOPE_REQUIRED): The active NPC Circular No. 2026-01 PIA attestation does not authorize this AI feature scope.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("405_AI_EXPLANATION_IMMUTABLE")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_EXPLANATION_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_EXPLANATION_IMMUTABLE): Compliance guardrail explanations are immutable except for the single UNREVIEWED -> HELPFUL | FLAGGED_FOR_LEGAL_REVIEW human review transition.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("409_AI_EXPLANATION_ALREADY_REVIEWED")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_AI_EXPLANATION_ALREADY_REVIEWED",
        message:
          "409 Conflict (409_AI_EXPLANATION_ALREADY_REVIEWED): This compliance guardrail explanation has already been reviewed.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("405_AI_DIGEST_IMMUTABLE")) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_DIGEST_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_DIGEST_IMMUTABLE): Anomaly digests must be inserted as DRAFT and only permit DRAFT -> APPROVED_DISPATCHED | DISMISSED | SUPERSEDED without mutating digest fields.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("409_AI_DIGEST_ALREADY_DECIDED")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_AI_DIGEST_ALREADY_DECIDED",
        message:
          "409 Conflict (409_AI_DIGEST_ALREADY_DECIDED): This anomaly digest has already been decided.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("405_AI_HANDBOOK_IMMUTABLE")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_HANDBOOK_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_HANDBOOK_IMMUTABLE): Handbook documents and chunks are immutable once published or archived.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("405_AI_HANDBOOK_QUERY_IMMUTABLE")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "405_AI_HANDBOOK_QUERY_IMMUTABLE",
        message:
          "405 Method Not Allowed (405_AI_HANDBOOK_QUERY_IMMUTABLE): Handbook Q&A ledger entries are immutable except for the single UNREVIEWED -> HELPFUL | FLAGGED_FOR_HR_REVIEW feedback transition.",
      },
      { status: 405, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.message.includes("409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED",
        message:
          "409 Conflict (409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED): Feedback has already been recorded for this handbook query.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.message.includes("409_HANDBOOK_SLUG_CONFLICT")) {
    return NextResponse.json(
      {
        ok: false,
        code: "409_HANDBOOK_SLUG_CONFLICT",
        message:
          "409 Conflict (409_HANDBOOK_SLUG_CONFLICT): Another published handbook in a different organization unit already uses this slug.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.message.includes("422_HANDBOOK_HEALTH_SPI_FORBIDDEN")) {
    return NextResponse.json(
      {
        ok: false,
        code: "422_HANDBOOK_HEALTH_SPI_FORBIDDEN",
        message:
          "422 Unprocessable Entity (422_HANDBOOK_HEALTH_SPI_FORBIDDEN): Clinical health records and medical diagnoses are prohibited inside policy handbooks.",
      },
      { status: 422, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.message.includes("422_AI_HEALTH_SPI_QUERY_FORBIDDEN")) {
    return NextResponse.json(
      {
        ok: false,
        code: "422_AI_HEALTH_SPI_QUERY_FORBIDDEN",
        message:
          "422 Unprocessable Entity (422_AI_HEALTH_SPI_QUERY_FORBIDDEN): Clinical medical questions and PEME diagnostic queries are excluded from handbook search.",
      },
      { status: 422, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "42501" && pg.message.includes("403_OUT_OF_OU_SCOPE")) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_OUT_OF_OU_SCOPE",
        message:
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit is outside your tenant or delegated OU scope.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pg.code === "42501" &&
    pg.message.includes("403_CROSS_TENANT_DOCUMENT_FORBIDDEN")
  ) {
    return NextResponse.json(
      {
        ok: false,
        code: "403_CROSS_TENANT_DOCUMENT_FORBIDDEN",
        message:
          "403 Forbidden (403_CROSS_TENANT_DOCUMENT_FORBIDDEN): Target document does not belong to this organization or employee.",
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "23505") {
    return NextResponse.json(
      {
        ok: false,
        code: "409_CONFLICT",
        message:
          "A record with the same unique identifier or code already exists in this organization.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  // PostgreSQL 16-17 emits 23503 (foreign_key_violation) for ON DELETE RESTRICT,
  // whereas PostgreSQL 18+ emits 23001 (restrict_violation); map both identically.
  if (pg.code === "23503" || pg.code === "23001") {
    return NextResponse.json(
      {
        ok: false,
        code: "409_CONFLICT",
        message:
          "This record cannot be created, updated, or deleted because it references or is referenced by another protected record.",
      },
      { status: 409, headers: NO_STORE_HEADERS }
    );
  }

  if (pg.code === "23514") {
    return NextResponse.json(
      {
        ok: false,
        code: "422_CONSTRAINT_VIOLATION",
        message:
          "Requested update violated a statutory or structural database integrity rule.",
      },
      { status: 422, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      ok: false,
      code: "500_INTERNAL_ERROR",
      message:
        "An unexpected server error occurred while processing the workspace request.",
    },
    { status: 500, headers: NO_STORE_HEADERS }
  );
}
