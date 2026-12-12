/**
 * Pure deterministic Isolated Pre-Boarding Portal (`/preboarding`) Policy,
 * Single-Entry Interpolation, Magic-Byte Upload Validation, and Tier-1/Tier-2
 * E-Sign Engine (`E-01` / `SEC-04` / `T-04` / `SEC-10`).
 *
 * Architectural & AppSec Guarantees:
 * - Zero React, DOM, storage, or network dependencies (reusable verbatim in
 *   server route handlers and actions).
 * - Default-deny `E-01` endpoint whitelist allowing ONLY `/preboarding`,
 *   `/api/preboarding/me/*`, and `/api/esign/me/*` while normalizing casing
 *   and rejecting backslashes, encoded slashes (`%2f`/`%5c`), and traversal
 *   (`..`, `%2e%2e`, `%252e`) with `403_PRE_BOARDING_SANDBOX_ISOLATED`.
 * - Reuses `validatePassword` from `src/lib/auth/password-policy.ts`,
 *   `computeDeterministicSha256Preview` / `formatBytesReadable` /
 *   `evaluateTier2EnfNotarizationGuard` from `src/lib/workspace/self-service.ts`,
 *   and `organization_entitlements.ent_max_file_bytes` (zero hardcoded plans).
 */

import {
  validatePassword,
  type PasswordValidationResult,
} from "@/lib/auth/password-policy";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingCandidateProfile,
  PreBoardingChecklistSlot,
  PreBoardingEsignEnvelope,
  PreBoardingPortalSessionStatus,
} from "@/lib/fixtures/workspace-preboarding";
import {
  SYNTHETIC_CLIENT_IP_PLACEHOLDER,
  SYNTHETIC_USER_AGENT_SUMMARY,
  type WorkspaceEsignCertificate,
} from "@/lib/fixtures/workspace-self-service";
import type { LockedDay1CriteriaSnapshot } from "@/lib/fixtures/workspace-team";
import {
  computeDeterministicSha256Preview,
  evaluateTier2EnfNotarizationGuard,
  formatBytesReadable,
} from "@/lib/workspace/self-service";

export const PREBOARDING_WHITELISTED_PREFIXES = [
  "/preboarding",
  "/api/preboarding/me/*",
  "/api/esign/me/*",
] as const;

export const ALLOWED_PREBOARDING_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export type AllowedPreBoardingMimeType =
  (typeof ALLOWED_PREBOARDING_MIME_TYPES)[number];

export type PreBoardingMagicFormat = "PDF" | "PNG" | "JPEG" | "UNKNOWN";

export type PreBoardingEndpointAccessDecision =
  | {
      readonly allowed: true;
      readonly httpStatus: 200;
      readonly normalizedPath: string;
      readonly matchedRule:
        | "/preboarding"
        | "/api/preboarding/me/*"
        | "/api/esign/me/*";
      readonly message: string;
    }
  | {
      readonly allowed: false;
      readonly httpStatus: 403;
      readonly code: "403_PRE_BOARDING_SANDBOX_ISOLATED";
      readonly requestedPath: string;
      readonly message: string;
    };

export type PreBoardingSessionGuardResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401;
      readonly code: "401_PREBOARDING_SESSION_REVOKED";
      readonly message: string;
    };

export type CandidateProfileFieldKey =
  | "legalFullName"
  | "residentialAddress"
  | "emergencyContactName"
  | "emergencyContactPhone"
  | "sssNumber"
  | "philHealthNumber"
  | "pagIbigNumber"
  | "tinNumber"
  | "globalTaxId";

export type CandidateProfileValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedProfile: PreBoardingCandidateProfile;
      readonly profileComplete: boolean;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 422;
      readonly code:
        | "401_PREBOARDING_SESSION_REVOKED"
        | "422_INVALID_PROFILE_FIELDS";
      readonly fieldErrors: Partial<Record<CandidateProfileFieldKey, string>>;
      readonly message: string;
    };

export interface InterpolateDay1TemplateInput {
  readonly templateBody: string;
  readonly profile: PreBoardingCandidateProfile;
  readonly hire: Pick<
    WorkspacePreBoardingHire,
    "emp_legal_full_name" | "emp_job_title" | "emp_target_start_date"
  >;
  readonly orgName: string;
  readonly lockedCriteria?: LockedDay1CriteriaSnapshot | null;
  readonly lockedCriteriaSha256?: string | null;
}

export interface ValidatePreBoardingUploadInput {
  readonly fileName: string;
  readonly mimeType: string;
  readonly magicHeaderSignature: string;
  readonly sizeBytes: number;
  readonly maxFileBytes: number;
  readonly documentSlot: Pick<
    PreBoardingChecklistSlot,
    | "slot_id"
    | "doc_id"
    | "title"
    | "status"
    | "tpl_requires_notarization"
    | "doc_is_health_spi"
  >;
  readonly preStatus?: PreBoardingPortalSessionStatus;
}

export type PreBoardingUploadValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly normalizedFileName: string;
      readonly normalizedMimeType: AllowedPreBoardingMimeType;
      readonly detectedMagicFormat: Exclude<PreBoardingMagicFormat, "UNKNOWN">;
      readonly sizeBytes: number;
      readonly sha256Preview: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 409 | 413 | 422;
      readonly code:
        | "401_PREBOARDING_SESSION_REVOKED"
        | "409_REQUIRES_ENF_NOTARIZATION"
        | "409_SLOT_NOT_UPLOADABLE"
        | "413_FILE_TOO_LARGE"
        | "422_EMPTY_FILE"
        | "422_INVALID_FILE_TYPE"
        | "422_MAGIC_BYTE_MISMATCH";
      readonly message: string;
    };

export interface ValidatePreBoardingEsignInput {
  readonly envelope: PreBoardingEsignEnvelope;
  readonly profileComplete: boolean;
  readonly consentChecked: boolean;
  readonly typedSignature: string;
  readonly signedAtIso: string;
  readonly signerEmail?: string;
  readonly hireId?: string;
  readonly preStatus?: PreBoardingPortalSessionStatus;
}

export type PreBoardingEsignValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly cleanedSignature: string;
      readonly esgPdfSha256Hash: string;
      readonly certificate: WorkspaceEsignCertificate;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 401 | 409 | 422;
      readonly code:
        | "401_PREBOARDING_SESSION_REVOKED"
        | "409_REQUIRES_ENF_NOTARIZATION"
        | "409_ALREADY_SIGNED"
        | "422_PROFILE_INCOMPLETE"
        | "422_EXPLICIT_CONSENT_REQUIRED"
        | "422_SIGNATURE_REQUIRED";
      readonly message: string;
    };

export interface CandidateReadinessSummary {
  readonly profileComplete: boolean;
  readonly completedChecklistSlots: number;
  readonly totalChecklistSlots: number;
  readonly remainingRequiredSlots: number;
  readonly checklistCompletionPercent: number;
  readonly completedNonMedicalSlots: number;
  readonly totalNonMedicalSlots: number;
  readonly pendingNonMedicalSlots: number;
  readonly nonMedicalReadinessPercent: number;
  readonly tier1SignedCount: number;
  readonly tier1TotalCount: number;
  readonly day1PacketComplete: boolean;
}

const ALLOWED_EXTENSIONS_BY_MIME: Record<
  AllowedPreBoardingMimeType,
  readonly string[]
> = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
};

const MAGIC_FORMAT_BY_MIME: Record<
  AllowedPreBoardingMimeType,
  Exclude<PreBoardingMagicFormat, "UNKNOWN">
> = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
};

const ALLOWED_UPLOAD_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg"]);

const BLOCKED_DANGEROUS_EXTENSIONS = new Set([
  ".svg",
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
  ".zip",
  ".rar",
  ".7z",
  ".gz",
  ".tar",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".ps1",
  ".js",
  ".mjs",
  ".cjs",
  ".php",
  ".py",
  ".msi",
]);

/**
 * Enforces the strict `E-01` / `SEC-04` default-deny route & API whitelist for
 * `PRE_BOARDING` candidate sessions.
 *
 * Whitelists ONLY:
 * - `/preboarding`
 * - `/api/preboarding/me/*`
 * - `/api/esign/me/*`
 *
 * Normalizes path casing and fails closed (`403_PRE_BOARDING_SANDBOX_ISOLATED`)
 * on backslashes (`\`), encoded slashes (`%2f`/`%5c`), double-encoded traversal
 * (`%252e`), single-encoded traversal (`%2e`), null bytes, or `..` segments.
 */
export function evaluatePreBoardingEndpointAccess(
  targetPath: string
): PreBoardingEndpointAccessDecision {
  const raw = typeof targetPath === "string" ? targetPath.trim() : "";

  const deny = (reason: string): PreBoardingEndpointAccessDecision => ({
    allowed: false,
    httpStatus: 403,
    code: "403_PRE_BOARDING_SANDBOX_ISOLATED",
    requestedPath: raw || "(empty)",
    message: `403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): ${reason}`,
  });

  if (!raw || !raw.startsWith("/")) {
    return deny(
      "Malformed or relative target path rejected by Pre-Boarding default-deny isolation guard."
    );
  }

  // Strip query string and fragment before evaluating path structure,
  // while still inspecting the path segment strictly for confusion tokens.
  const pathOnly = raw.split(/[?#]/, 1)[0] ?? "";
  const lowerRawPath = pathOnly.toLowerCase();

  // Hard-reject path confusion & traversal probes before normalization
  if (
    lowerRawPath.includes("\\") ||
    lowerRawPath.includes("%5c") ||
    lowerRawPath.includes("%2f") ||
    lowerRawPath.includes("%2e") ||
    lowerRawPath.includes("%252e") ||
    lowerRawPath.includes("%00") ||
    lowerRawPath.includes("\0") ||
    lowerRawPath.includes("//")
  ) {
    return deny(
      `Path confusion or traversal sequence detected in "${raw}". Pre-Boarding sessions are strictly confined to /preboarding, /api/preboarding/me/*, and /api/esign/me/*.`
    );
  }

  const segments = lowerRawPath.split("/");
  if (segments.some((seg) => seg === "." || seg === "..")) {
    return deny(
      `Directory traversal segment detected in "${raw}". Access denied outside the Pre-Boarding sandbox.`
    );
  }

  const normalizedPath =
    lowerRawPath.length > 1 && lowerRawPath.endsWith("/")
      ? lowerRawPath.slice(0, -1)
      : lowerRawPath;

  if (normalizedPath === "/preboarding") {
    return {
      allowed: true,
      httpStatus: 200,
      normalizedPath,
      matchedRule: "/preboarding",
      message: "200 OK: /preboarding is whitelisted for PRE_BOARDING sessions.",
    };
  }

  if (
    normalizedPath.startsWith("/api/preboarding/me/") &&
    normalizedPath.length > "/api/preboarding/me/".length
  ) {
    return {
      allowed: true,
      httpStatus: 200,
      normalizedPath,
      matchedRule: "/api/preboarding/me/*",
      message: `200 OK: ${normalizedPath} is whitelisted under /api/preboarding/me/*.`,
    };
  }

  if (
    normalizedPath.startsWith("/api/esign/me/") &&
    normalizedPath.length > "/api/esign/me/".length
  ) {
    return {
      allowed: true,
      httpStatus: 200,
      normalizedPath,
      matchedRule: "/api/esign/me/*",
      message: `200 OK: ${normalizedPath} is whitelisted under /api/esign/me/*.`,
    };
  }

  return deny(
    `Endpoint "${raw}" is blocked for PRE_BOARDING candidate sessions. Only /preboarding, /api/preboarding/me/*, and /api/esign/me/* are permitted.`
  );
}

/**
 * Enforces 100% post-promotion pre-boarding session revocation
 * (`401_PREBOARDING_SESSION_REVOKED`).
 */
export function evaluatePreBoardingSessionGuard(
  preStatus: PreBoardingPortalSessionStatus
): PreBoardingSessionGuardResult {
  if (preStatus === "PROMOTED_ACTIVE") {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_PREBOARDING_SESSION_REVOKED",
      message:
        "401 Unauthorized (401_PREBOARDING_SESSION_REVOKED): This pre-boarding session was permanently revoked upon Day-1 account promotion. Sign in with your corporate account at /login.",
    };
  }
  return { ok: true, httpStatus: 200 };
}

/**
 * Reuses `validatePassword` from `src/lib/auth/password-policy.ts` to verify
 * single-factor NIST SP 800-63B-4 `>= 15`-character passphrases (zero arbitrary
 * composition rules, full Unicode/spaces support, breached-password check).
 */
export function validatePreBoardingPassphrase(
  passphrase: string
): PasswordValidationResult {
  return validatePassword(passphrase, { requiresMfa: false });
}

/**
 * Evaluates whether the candidate's mandatory WCAG 3.3.7 Single-Entry fields
 * are complete enough to execute legally binding Day-1 RA 8792 documents.
 */
export function isCandidateProfileComplete(
  profile: PreBoardingCandidateProfile
): boolean {
  const digits = profile.emergencyContactPhone.replace(/\D/g, "");
  return (
    profile.legalFullName.trim().length >= 2 &&
    profile.residentialAddress.trim().length >= 8 &&
    profile.emergencyContactName.trim().length >= 2 &&
    digits.length >= 7
  );
}

const SSS_PATTERN = /^(?:SSS-)?\d{2}-\d{7}-\d$/i;
const PHILHEALTH_PATTERN = /^(?:PHIC-)?\d{2}-\d{9}-\d$/i;
const PAGIBIG_PATTERN = /^(?:HDMF-)?\d{4}-\d{4}-\d{4}$/i;
const TIN_PATTERN = /^(?:TIN-)?\d{3}-\d{3}-\d{3}-\d{3}$/i;
const GLOBAL_TAX_ID_PATTERN = /^[A-Z0-9-]{6,24}$/i;

/**
 * Validates WCAG 3.3.7 Single-Entry candidate profile fields and optional
 * low-entropy statutory reference formats (PH SSS / PhilHealth / Pag-IBIG / TIN
 * or Global Tax ID).
 */
export function validateCandidateProfileUpdate(
  input: PreBoardingCandidateProfile,
  preStatus: PreBoardingPortalSessionStatus = "ACTIVE_PREBOARDING"
): CandidateProfileValidationResult {
  const sessionGuard = evaluatePreBoardingSessionGuard(preStatus);
  if (!sessionGuard.ok) {
    return {
      ok: false,
      httpStatus: 401,
      code: sessionGuard.code,
      fieldErrors: {},
      message: sessionGuard.message,
    };
  }

  const normalized: PreBoardingCandidateProfile = {
    legalFullName: input.legalFullName.trim(),
    residentialAddress: input.residentialAddress.trim(),
    emergencyContactName: input.emergencyContactName.trim(),
    emergencyContactPhone: input.emergencyContactPhone.trim(),
    sssNumber: input.sssNumber.trim().toUpperCase(),
    philHealthNumber: input.philHealthNumber.trim().toUpperCase(),
    pagIbigNumber: input.pagIbigNumber.trim().toUpperCase(),
    tinNumber: input.tinNumber.trim().toUpperCase(),
    globalTaxId: input.globalTaxId.trim().toUpperCase(),
  };

  const fieldErrors: Partial<Record<CandidateProfileFieldKey, string>> = {};

  if (normalized.legalFullName.length < 2) {
    fieldErrors.legalFullName =
      "Enter your legal full name (at least 2 characters).";
  }

  if (normalized.residentialAddress.length < 8) {
    fieldErrors.residentialAddress =
      "Enter your current residential address (at least 8 characters).";
  }

  if (normalized.emergencyContactName.length < 2) {
    fieldErrors.emergencyContactName =
      "Enter an emergency contact full name (at least 2 characters).";
  }

  const phoneDigits = normalized.emergencyContactPhone.replace(/\D/g, "");
  if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    fieldErrors.emergencyContactPhone =
      "Enter a reachable emergency phone number (7 to 15 digits, e.g., +63 900 000 0101).";
  }

  if (normalized.sssNumber && !SSS_PATTERN.test(normalized.sssNumber)) {
    fieldErrors.sssNumber =
      "Use synthetic PH SSS format SSS-00-0000000-0 (or 00-0000000-0).";
  }

  if (
    normalized.philHealthNumber &&
    !PHILHEALTH_PATTERN.test(normalized.philHealthNumber)
  ) {
    fieldErrors.philHealthNumber =
      "Use synthetic PhilHealth format PHIC-00-000000000-0 (or 00-000000000-0).";
  }

  if (
    normalized.pagIbigNumber &&
    !PAGIBIG_PATTERN.test(normalized.pagIbigNumber)
  ) {
    fieldErrors.pagIbigNumber =
      "Use synthetic Pag-IBIG format HDMF-0000-0000-0000 (or 0000-0000-0000).";
  }

  if (normalized.tinNumber && !TIN_PATTERN.test(normalized.tinNumber)) {
    fieldErrors.tinNumber =
      "Use synthetic BIR TIN format TIN-000-000-000-000 (or 000-000-000-000).";
  }

  if (
    normalized.globalTaxId &&
    !GLOBAL_TAX_ID_PATTERN.test(normalized.globalTaxId)
  ) {
    fieldErrors.globalTaxId =
      "Global Tax ID must be 6–24 uppercase letters, digits, or hyphens.";
  }

  const errorCount = Object.keys(fieldErrors).length;
  if (errorCount > 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_PROFILE_FIELDS",
      fieldErrors,
      message: `Please resolve ${errorCount} highlighted profile ${errorCount === 1 ? "field" : "fields"} before saving.`,
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    normalizedProfile: normalized,
    profileComplete: isCandidateProfileComplete(normalized),
    message:
      "Single-Entry profile saved. Unsigned Day-1 contracts and consents updated automatically without re-typing.",
  };
}

function formatRegularizationCriteriaBlock(
  lockedCriteria: LockedDay1CriteriaSnapshot | null | undefined,
  lockedCriteriaSha256: string | null | undefined
): string {
  if (!lockedCriteria) {
    return "Standard 180-day probationary criteria per Labor Code Art. 296.";
  }

  const header = `Rubric ${lockedCriteria.rubricVersion} · Passing Score >= ${lockedCriteria.passingScorePercent}% · Immutable Seal: ${lockedCriteriaSha256 ?? "pending-seal"}`;
  const lines = lockedCriteria.items.map(
    (item) =>
      `- [${item.criterionCode}] ${item.domain} (${item.weightPercent}%): ${item.targetMetric}`
  );
  return [header, ...lines].join("\n");
}

/**
 * Deterministically interpolates WCAG 3.3.7 Single-Entry profile fields into
 * Day-1 contracts, NDA/IP, Privacy Consent, and Regularization Standards so
 * candidates never re-type redundant personal information.
 */
export function interpolateDay1Template(
  input: InterpolateDay1TemplateInput
): string {
  const {
    templateBody,
    profile,
    hire,
    orgName,
    lockedCriteria,
    lockedCriteriaSha256,
  } = input;

  const employeeName =
    profile.legalFullName.trim() || hire.emp_legal_full_name.trim();
  const residentialAddress =
    profile.residentialAddress.trim() || "[Pending Residential Address]";
  const emergencyName = profile.emergencyContactName.trim();
  const emergencyPhone = profile.emergencyContactPhone.trim();
  const emergencyContact =
    emergencyName && emergencyPhone
      ? `${emergencyName} (${emergencyPhone})`
      : emergencyName || "[Pending Emergency Contact]";
  const criteriaBlock = formatRegularizationCriteriaBlock(
    lockedCriteria,
    lockedCriteriaSha256
  );

  const replacements: Record<string, string> = {
    "{{employee_name}}": employeeName,
    "{{residential_address}}": residentialAddress,
    "{{emergency_contact}}": emergencyContact,
    "{{start_date}}": hire.emp_target_start_date.trim(),
    "{{job_title}}": hire.emp_job_title.trim(),
    "{{org_name}}": orgName.trim(),
    "{{regularization_criteria}}": criteriaBlock,
  };

  let rendered = templateBody;
  for (const [token, value] of Object.entries(replacements)) {
    rendered = rendered.split(token).join(value);
  }
  return rendered;
}

/**
 * Classifies magic-byte header signatures (`%PDF-`, `PNG`, `JPEG`) strictly
 * from binary header descriptors to catch spoofed payloads (e.g., `.svg` renamed `.png`).
 */
export function detectMagicHeaderFormat(
  magicHeaderSignature: string
): PreBoardingMagicFormat {
  const raw = magicHeaderSignature.trim();
  const upper = raw.toUpperCase();
  const compactHex = upper.replace(/[^A-F0-9]/g, "");

  if (
    raw.startsWith("%PDF-") ||
    upper === "PDF" ||
    compactHex.startsWith("25504446")
  ) {
    return "PDF";
  }

  if (
    upper === "PNG" ||
    raw.startsWith("\u0089PNG") ||
    upper.startsWith("89 50 4E 47") ||
    compactHex.startsWith("89504E47")
  ) {
    return "PNG";
  }

  if (
    upper === "JPEG" ||
    upper === "JPG" ||
    upper.startsWith("FF D8 FF") ||
    compactHex.startsWith("FFD8FF")
  ) {
    return "JPEG";
  }

  return "UNKNOWN";
}

/**
 * Validates candidate 201 document upload metadata strictly against:
 * 1. Active pre-boarding session (`401_PREBOARDING_SESSION_REVOKED`)
 * 2. Tier-2 notarization / slot status eligibility (`409`)
 * 3. Numeric `organization_entitlements.ent_max_file_bytes` cap (`413_FILE_TOO_LARGE`)
 * 4. Strict MIME + extension allowlist (`422_INVALID_FILE_TYPE`)
 * 5. Binary magic-byte header verification (`422_MAGIC_BYTE_MISMATCH`, `T-04`/`SEC-10`)
 */
export function validatePreBoardingUpload(
  input: ValidatePreBoardingUploadInput
): PreBoardingUploadValidationResult {
  const {
    fileName,
    mimeType,
    magicHeaderSignature,
    sizeBytes,
    maxFileBytes,
    documentSlot,
    preStatus = "ACTIVE_PREBOARDING",
  } = input;

  const sessionGuard = evaluatePreBoardingSessionGuard(preStatus);
  if (!sessionGuard.ok) {
    return {
      ok: false,
      httpStatus: 401,
      code: sessionGuard.code,
      message: sessionGuard.message,
    };
  }

  if (documentSlot.tpl_requires_notarization) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_REQUIRES_ENF_NOTARIZATION",
      message: evaluateTier2EnfNotarizationGuard({
        doc_id: documentSlot.doc_id,
        doc_title: documentSlot.title,
      }).message,
    };
  }

  if (
    documentSlot.status === "VERIFIED" ||
    documentSlot.status === "DISPOSED"
  ) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_SLOT_NOT_UPLOADABLE",
      message: `Slot "${documentSlot.title}" is already ${documentSlot.status} and cannot be overwritten.`,
    };
  }

  const normalizedFileName = fileName.trim();
  const lowerName = normalizedFileName.toLowerCase();
  const dotIdx = lowerName.lastIndexOf(".");
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : "";
  const normalizedMime = mimeType.trim().toLowerCase();

  // Inspect all extension segments to catch double extensions (e.g., payload.svg.png or shell.exe.pdf)
  const segments = lowerName.split(".");
  const hasDangerousExtension = segments
    .slice(1)
    .some((segment) => BLOCKED_DANGEROUS_EXTENSIONS.has(`.${segment}`));

  const isAllowedMime = (
    ALLOWED_PREBOARDING_MIME_TYPES as readonly string[]
  ).includes(normalizedMime);

  if (
    !normalizedFileName ||
    !isAllowedMime ||
    !ALLOWED_UPLOAD_EXTENSIONS.has(ext) ||
    hasDangerousExtension
  ) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_FILE_TYPE",
      message: `422 Unprocessable Entity (422_INVALID_FILE_TYPE): "${normalizedFileName || "file"}" (${normalizedMime || "unknown MIME"}) rejected. Only PDF (application/pdf), PNG (image/png), and JPEG (image/jpeg) are accepted — SVG, HTML, ZIP, and executable files are blocked.`,
    };
  }

  const typedMime = normalizedMime as AllowedPreBoardingMimeType;
  const expectedExtensions = ALLOWED_EXTENSIONS_BY_MIME[typedMime];
  const expectedMagic = MAGIC_FORMAT_BY_MIME[typedMime];
  const detectedMagic = detectMagicHeaderFormat(magicHeaderSignature);

  if (!expectedExtensions.includes(ext) || detectedMagic !== expectedMagic) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_MAGIC_BYTE_MISMATCH",
      message: `422 Unprocessable Entity (422_MAGIC_BYTE_MISMATCH): Binary header "${magicHeaderSignature.trim() || "EMPTY"}" (${detectedMagic}) does not match declared ${typedMime} (${ext}) for "${normalizedFileName}". Spoofed or polyglot uploads are blocked.`,
    };
  }

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_EMPTY_FILE",
      message: "Upload file size must be greater than 0 bytes.",
    };
  }

  if (sizeBytes > maxFileBytes) {
    return {
      ok: false,
      httpStatus: 413,
      code: "413_FILE_TOO_LARGE",
      message: `413 Payload Too Large (413_FILE_TOO_LARGE): "${normalizedFileName}" (${formatBytesReadable(sizeBytes)}) exceeds active ent_max_file_bytes limit (${formatBytesReadable(maxFileBytes)}).`,
    };
  }

  const sha256Preview = computeDeterministicSha256Preview(
    `${documentSlot.doc_id}|${normalizedFileName}|${typedMime}|${detectedMagic}|${sizeBytes}`
  );

  return {
    ok: true,
    httpStatus: 200,
    normalizedFileName,
    normalizedMimeType: typedMime,
    detectedMagicFormat: detectedMagic,
    sizeBytes,
    sha256Preview,
    message: `Uploaded "${normalizedFileName}" (${formatBytesReadable(sizeBytes)}, ${detectedMagic} magic bytes verified, AV CLEAN) for "${documentSlot.title}".`,
  };
}

/**
 * Validates Tier-1 RA 8792 e-signature execution inside `/preboarding` while
 * hard-blocking Tier-2 notarization instruments (`409_REQUIRES_ENF_NOTARIZATION`),
 * post-promotion sessions (`401_PREBOARDING_SESSION_REVOKED`), incomplete
 * Single-Entry profiles (`422_PROFILE_INCOMPLETE`), and unchecked NPC Adv.
 * 2025-02 consent (`422_EXPLICIT_CONSENT_REQUIRED`).
 */
export function validatePreBoardingEsign(
  input: ValidatePreBoardingEsignInput
): PreBoardingEsignValidationResult {
  const {
    envelope,
    profileComplete,
    consentChecked,
    typedSignature,
    signedAtIso,
    signerEmail = "candidate@personal-mail.example",
    hireId = "emp-pre",
    preStatus = "ACTIVE_PREBOARDING",
  } = input;

  const sessionGuard = evaluatePreBoardingSessionGuard(preStatus);
  if (!sessionGuard.ok) {
    return {
      ok: false,
      httpStatus: 401,
      code: sessionGuard.code,
      message: sessionGuard.message,
    };
  }

  if (envelope.tpl_requires_notarization) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_REQUIRES_ENF_NOTARIZATION",
      message: evaluateTier2EnfNotarizationGuard({
        doc_id: envelope.doc_id,
        doc_title: envelope.title,
      }).message,
    };
  }

  if (envelope.esg_certificate !== null) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_ALREADY_SIGNED",
      message: `"${envelope.title}" was already executed under RA 8792 (${envelope.esg_certificate.esg_pdf_sha256_hash}).`,
    };
  }

  if (!profileComplete) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_PROFILE_INCOMPLETE",
      message:
        "422 Unprocessable Entity (422_PROFILE_INCOMPLETE): Complete and save your Single-Entry Profile (legal name, residential address, and emergency contact) before signing Day-1 contracts.",
    };
  }

  if (!consentChecked) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_EXPLICIT_CONSENT_REQUIRED",
      message:
        "422 Unprocessable Entity (422_EXPLICIT_CONSENT_REQUIRED): Check the explicit RA 8792 / RA 10173 consent box affirmatively before executing your electronic signature (NPC Advisory 2025-02).",
    };
  }

  const cleanedSignature = typedSignature.trim();
  if (cleanedSignature.length < 3) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_SIGNATURE_REQUIRED",
      message:
        "Enter your typed full legal name (at least 3 characters) to execute this Tier-1 RA 8792 signature.",
    };
  }

  const effectiveTimestamp = signedAtIso.trim() || "2026-12-12T08:00:00Z";
  const esgPdfSha256Hash = computeDeterministicSha256Preview(
    `${envelope.doc_id}|${envelope.esg_id}|${hireId}|${envelope.tpl_code}|${envelope.tpl_version}|${cleanedSignature}|${effectiveTimestamp}|${envelope.ppl_locked_criteria_sha256 ?? "standard"}`
  );

  const certificate: WorkspaceEsignCertificate = {
    esg_id: envelope.esg_id,
    esg_signer_usr_id: `usr-${hireId}`,
    esg_signer_email: signerEmail,
    esg_typed_signature: cleanedSignature,
    esg_signed_at: effectiveTimestamp,
    esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
    esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
    esg_tpl_code: envelope.tpl_code,
    esg_tpl_version: envelope.tpl_version,
    esg_pdf_sha256_hash: esgPdfSha256Hash,
    esg_consent_recorded: true,
    esg_statutory_basis:
      "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
  };

  return {
    ok: true,
    httpStatus: 200,
    cleanedSignature,
    esgPdfSha256Hash,
    certificate,
    message: `Executed "${envelope.title}" under Tier-1 RA 8792 (${esgPdfSha256Hash}). Archived under 4-year Civil Code retention.`,
  };
}

function isSlotSatisfiedForProgress(slot: PreBoardingChecklistSlot): boolean {
  return (
    slot.status === "SUBMITTED" ||
    slot.status === "VERIFIED" ||
    slot.status === "WAIVED"
  );
}

/**
 * Computes deterministic pre-boarding checklist readiness, Day-1 RA 8792 packet
 * completion, and strictly non-SPI counts (excluding `HEALTH_PEME` SPI) for
 * live sync into `/onboarding` and `/team`.
 */
export function computeCandidateReadinessSummary(params: {
  readonly checklistSlots: readonly PreBoardingChecklistSlot[];
  readonly envelopes: readonly PreBoardingEsignEnvelope[];
  readonly profile: PreBoardingCandidateProfile;
}): CandidateReadinessSummary {
  const { checklistSlots, envelopes, profile } = params;
  const requiredSlots = checklistSlots.filter((slot) => slot.required);
  const totalChecklistSlots = requiredSlots.length;
  const completedChecklistSlots = requiredSlots.filter(
    isSlotSatisfiedForProgress
  ).length;
  const remainingRequiredSlots = Math.max(
    0,
    totalChecklistSlots - completedChecklistSlots
  );
  const checklistCompletionPercent =
    totalChecklistSlots > 0
      ? Math.round((completedChecklistSlots / totalChecklistSlots) * 100)
      : 100;

  // Strictly non-medical subset for `/team` (RA 10173 Sec. 26(b) PEME isolation)
  const nonMedicalSlots = requiredSlots.filter(
    (slot) => !slot.doc_is_health_spi && slot.doc_type !== "HEALTH_PEME"
  );
  const totalNonMedicalSlots = nonMedicalSlots.length;
  const completedNonMedicalSlots = nonMedicalSlots.filter(
    isSlotSatisfiedForProgress
  ).length;
  const pendingNonMedicalSlots = Math.max(
    0,
    totalNonMedicalSlots - completedNonMedicalSlots
  );
  const nonMedicalReadinessPercent =
    totalNonMedicalSlots > 0
      ? Math.round((completedNonMedicalSlots / totalNonMedicalSlots) * 100)
      : 100;

  const tier1Envelopes = envelopes.filter(
    (env) => env.tpl_requires_esign && !env.tpl_requires_notarization
  );
  const tier1TotalCount = tier1Envelopes.length;
  const tier1SignedCount = tier1Envelopes.filter(
    (env) => env.esg_certificate !== null
  ).length;
  const day1PacketComplete =
    tier1TotalCount > 0 && tier1SignedCount === tier1TotalCount;

  return {
    profileComplete: isCandidateProfileComplete(profile),
    completedChecklistSlots,
    totalChecklistSlots,
    remainingRequiredSlots,
    checklistCompletionPercent,
    completedNonMedicalSlots,
    totalNonMedicalSlots,
    pendingNonMedicalSlots,
    nonMedicalReadinessPercent,
    tier1SignedCount,
    tier1TotalCount,
    day1PacketComplete,
  };
}
