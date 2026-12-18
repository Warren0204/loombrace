import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/modules/shared/http";

export const MIN_CRON_SECRET_BYTES = 32;

export interface CronAuthEnv {
  readonly CRON_SECRET?: string;
  readonly [key: string]: string | undefined;
}

export type CronAuthorizationResult =
  | {
      readonly ok: true;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 503;
      readonly code: "401_INVALID_CRON_SECRET" | "503_CRON_SECRET_NOT_CONFIGURED";
      readonly message: string;
    };

function resolveConfiguredCronSecret(
  env: CronAuthEnv = process.env
): string | null {
  const raw = env.CRON_SECRET?.trim() ?? "";
  if (!raw) {
    return null;
  }
  if (raw.toLowerCase().startsWith("change_me_")) {
    return null;
  }
  if (Buffer.byteLength(raw, "utf8") < MIN_CRON_SECRET_BYTES) {
    return null;
  }
  return raw;
}

function constantTimeSecretEquals(expected: string, candidate: string): boolean {
  const expectedBytes = Buffer.from(expected, "utf8");
  const candidateBytes = Buffer.from(candidate, "utf8");

  // Always run constant-time comparison over fixed 32-byte SHA-256 digests so
  // different-length inputs neither throw RangeError nor short-circuit early.
  const expectedDigest = createHash("sha256").update(expectedBytes).digest();
  const candidateDigest = createHash("sha256").update(candidateBytes).digest();
  const digestsMatch = timingSafeEqual(expectedDigest, candidateDigest);

  if (expectedBytes.length !== candidateBytes.length) {
    return false;
  }

  return digestsMatch && timingSafeEqual(expectedBytes, candidateBytes);
}

/**
 * Validates `Authorization: Bearer <CRON_SECRET>` using `node:crypto.timingSafeEqual`.
 *
 * Fail-closed guarantees:
 * - Unset, < 32 bytes, or `change_me_*` placeholder `CRON_SECRET` -> `503`
 *   (`503_CRON_SECRET_NOT_CONFIGURED`)
 * - Missing, non-Bearer, or mismatched token -> `401` (`401_INVALID_CRON_SECRET`)
 */
export function verifyCronAuthorization(
  request: Request,
  env: CronAuthEnv = process.env
): CronAuthorizationResult {
  const configuredSecret = resolveConfiguredCronSecret(env);
  if (!configuredSecret) {
    return {
      ok: false,
      httpStatus: 503,
      code: "503_CRON_SECRET_NOT_CONFIGURED",
      message:
        "Scheduled worker authentication secret is not configured on this server.",
    };
  }

  const rawHeader = request.headers.get("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(rawHeader.trim());
  const candidateToken = bearerMatch?.[1]?.trim() ?? "";

  if (
    !candidateToken ||
    !constantTimeSecretEquals(configuredSecret, candidateToken)
  ) {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_INVALID_CRON_SECRET",
      message: "Valid Bearer authorization token is required.",
    };
  }

  return { ok: true };
}

/**
 * Converts a failed `CronAuthorizationResult` into a standardized JSON response
 * with `Cache-Control: no-store, private`.
 */
export function cronAuthErrorResponse(
  result: Extract<CronAuthorizationResult, { readonly ok: false }>
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      code: result.code,
      message: result.message,
    },
    {
      status: result.httpStatus,
      headers: NO_STORE_HEADERS,
    }
  );
}
