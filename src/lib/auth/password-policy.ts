/**
 * Pure deterministic NIST SP 800-63B-4 password and individual work-email validators.
 *
 * Standards aligned:
 * - NIST SP 800-63B-4: >= 8 chars with mandatory MFA (>= 15 chars single-factor),
 *   up to 128 chars, full Unicode & spaces supported, zero arbitrary character
 *   composition rules, and breached-password screening.
 * - ISO 27001 A.5.16 & RA 10173: blocks generic/shared role mailboxes to preserve
 *   named individual accountability across HR & 201 audit trails.
 */

export const MIN_PASSWORD_LENGTH_WITH_MFA = 8;
export const MIN_PASSWORD_LENGTH_SINGLE_FACTOR = 15;
export const MAX_PASSWORD_LENGTH = 128;

export const SYNTHETIC_BREACHED_PASSWORDS: readonly string[] = [
  "password123",
  "qwerty123456",
  "admin12345",
  "welcome12345678",
  "loombrace2026",
] as const;

export const SHARED_MAILBOX_PREFIXES: readonly string[] = [
  "hr",
  "admin",
  "info",
  "office",
  "payroll",
  "support",
  "team",
  "hello",
  "contact",
] as const;

const BREACHED_PASSWORD_SET = new Set<string>(SYNTHETIC_BREACHED_PASSWORDS);
const SHARED_MAILBOX_PREFIX_SET = new Set<string>(SHARED_MAILBOX_PREFIXES);

export interface PasswordValidationOptions {
  readonly requiresMfa: boolean;
}

export interface PasswordRuleResult {
  readonly id: "min_length" | "max_length" | "not_breached";
  readonly label: string;
  readonly passed: boolean;
}

export interface PasswordValidationResult {
  readonly valid: boolean;
  readonly characterCount: number;
  readonly minLength: number;
  readonly maxLength: number;
  readonly meetsMinLength: boolean;
  readonly withinMaxLength: boolean;
  readonly isBreached: boolean;
  readonly errors: readonly string[];
  readonly rules: readonly PasswordRuleResult[];
}

/**
 * Counts Unicode code points so multi-byte characters and passphrases
 * with spaces or emojis are measured accurately per NIST SP 800-63B-4.
 */
function countUnicodeCharacters(value: string): number {
  return Array.from(value).length;
}

export function validatePassword(
  password: string,
  options: PasswordValidationOptions
): PasswordValidationResult {
  const minLength = options.requiresMfa
    ? MIN_PASSWORD_LENGTH_WITH_MFA
    : MIN_PASSWORD_LENGTH_SINGLE_FACTOR;
  const maxLength = MAX_PASSWORD_LENGTH;
  const characterCount = countUnicodeCharacters(password);

  const meetsMinLength = characterCount >= minLength;
  const withinMaxLength = characterCount <= maxLength;

  const normalizedForBreachCheck = password.trim().toLowerCase();
  const isBreached =
    normalizedForBreachCheck.length > 0 &&
    BREACHED_PASSWORD_SET.has(normalizedForBreachCheck);

  const errors: string[] = [];

  if (!meetsMinLength) {
    errors.push(
      options.requiresMfa
        ? `Password must be at least ${minLength} characters (owner accounts require MFA).`
        : `Password must be at least ${minLength} characters for single-factor access.`
    );
  }

  if (!withinMaxLength) {
    errors.push(`Password must be ${maxLength} characters or fewer.`);
  }

  if (isBreached) {
    errors.push(
      "This password appears on a known breached-password list. Choose a unique passphrase instead."
    );
  }

  const rules: PasswordRuleResult[] = [
    {
      id: "min_length",
      label: options.requiresMfa
        ? `At least ${minLength} characters (mandatory owner MFA)`
        : `At least ${minLength} characters (single-factor minimum)`,
      passed: meetsMinLength,
    },
    {
      id: "max_length",
      label: `Up to ${maxLength} characters — spaces, Unicode, and passphrases welcome`,
      passed: characterCount > 0 && withinMaxLength,
    },
    {
      id: "not_breached",
      label: "Not found on known breached-password lists",
      passed: characterCount > 0 && !isBreached,
    },
  ];

  return {
    valid: meetsMinLength && withinMaxLength && !isBreached,
    characterCount,
    minLength,
    maxLength,
    meetsMinLength,
    withinMaxLength,
    isBreached,
    errors,
    rules,
  };
}

/**
 * Detects generic shared or role-based work inboxes (e.g., hr@, admin@, info@)
 * that violate individual accountability under ISO 27001 A.5.16 and RA 10173.
 */
export function isSharedMailboxEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const atIndex = normalized.indexOf("@");

  if (atIndex <= 0) {
    return false;
  }

  const localPart = normalized.slice(0, atIndex);
  const plusIndex = localPart.indexOf("+");
  const baseLocalPart =
    plusIndex > 0 ? localPart.slice(0, plusIndex) : localPart;

  return SHARED_MAILBOX_PREFIX_SET.has(baseLocalPart);
}

/**
 * Lightweight, linear-time email syntax validation (ReDoS-safe).
 */
export function isValidEmailSyntax(email: string): boolean {
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) {
    return false;
  }

  if (/\s/.test(trimmed)) {
    return false;
  }

  const parts = trimmed.split("@");
  if (parts.length !== 2) {
    return false;
  }

  const [localPart, domainPart] = parts;
  if (!localPart || localPart.length > 64) {
    return false;
  }

  if (
    !domainPart ||
    domainPart.startsWith(".") ||
    domainPart.endsWith(".") ||
    !domainPart.includes(".")
  ) {
    return false;
  }

  const labels = domainPart.split(".");
  return labels.every((label) => label.length > 0 && label.length <= 63);
}
