/**
 * Pure server-side Day-1 Probation Criteria Cryptographic Integrity Verifier
 * (`SEC-07` · Labor Code Art. 296 / Abbott Laboratories / Sameer).
 *
 * Uses deterministic canonical JSON serialization + Node `node:crypto` SHA-256
 * with constant-time comparison so any 1-byte mutation to sealed Day-1
 * standards immediately fails with `TAMPER_DETECTED`.
 */

import { createHash, timingSafeEqual } from "node:crypto";

export type LockedCriteriaIntegrityResult =
  | {
      readonly valid: true;
      readonly status: "VERIFIED";
      readonly computedSha256: string;
    }
  | {
      readonly valid: false;
      readonly status: "TAMPER_DETECTED";
      readonly code: "409_TAMPER_DETECTED";
      readonly computedSha256: string;
      readonly expectedSha256: string;
      readonly message: string;
    };

const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeValue(record[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Serializes `criteria` with recursively sorted object keys so equivalent JSON
 * payloads always produce an identical byte stream.
 */
export function canonicalizeCriteriaJson(criteria: unknown): string {
  return JSON.stringify(canonicalizeValue(criteria));
}

/**
 * Computes a lowercase 64-character hex SHA-256 digest over canonicalized
 * Day-1 probation criteria JSON.
 */
export function computeCanonicalCriteriaSha256(criteria: unknown): string {
  return createHash("sha256")
    .update(canonicalizeCriteriaJson(criteria), "utf8")
    .digest("hex");
}

/**
 * Verifies locked Day-1 probation criteria against its sealed SHA-256 hash in
 * constant time. Detects any 1-byte mutation to either the JSON payload or the
 * stored SHA-256 digest.
 */
export function verifyLockedCriteriaIntegrity(
  criteria: unknown,
  expectedSha256: string
): LockedCriteriaIntegrityResult {
  const computedSha256 = computeCanonicalCriteriaSha256(criteria);
  const normalizedExpected = expectedSha256
    .trim()
    .replace(/^sha256:/i, "")
    .toLowerCase();

  if (!HEX_SHA256_PATTERN.test(normalizedExpected)) {
    return {
      valid: false,
      status: "TAMPER_DETECTED",
      code: "409_TAMPER_DETECTED",
      computedSha256,
      expectedSha256: normalizedExpected,
      message:
        "TAMPER_DETECTED: Stored Day-1 criteria SHA-256 digest is malformed or corrupted.",
    };
  }

  const computedBuf = Buffer.from(computedSha256, "hex");
  const expectedBuf = Buffer.from(normalizedExpected, "hex");

  if (
    computedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(computedBuf, expectedBuf)
  ) {
    return {
      valid: false,
      status: "TAMPER_DETECTED",
      code: "409_TAMPER_DETECTED",
      computedSha256,
      expectedSha256: normalizedExpected,
      message:
        "TAMPER_DETECTED: Computed SHA-256 of ppl_locked_criteria_json does not match sealed ppl_locked_criteria_sha256.",
    };
  }

  return {
    valid: true,
    status: "VERIFIED",
    computedSha256,
  };
}
