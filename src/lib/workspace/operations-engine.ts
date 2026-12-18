/**
 * Pure deterministic Operations Floor validators, SPI-stripped webhook DTO
 * builder, Anti-Self-Approval guard, and payroll-ready CSV engine.
 *
 * Standards aligned:
 * - Reuses `validateShiftBreakPolicy()` and `computeNsdOverlap()` from
 *   `src/lib/attendance/break-validator.ts` without duplicating statutory math.
 * - OWASP ASVS V1.3 SSRF hygiene for outbound webhook endpoints.
 * - RA 10173 data minimization: strictly operational presence fields only.
 * - Anti-Self-Approval segregation of duties (`403_SELF_APPROVAL_BLOCKED`).
 * - RFC 4180 CSV generation with spreadsheet formula-injection neutralization.
 * - Zero DOM, storage, or network dependencies.
 */

import {
  computeNsdOverlap,
  validateShiftBreakPolicy,
  type NsdOverlapSummary,
  type Sec7ExceptionCode,
  type ShiftBreakPolicyResult,
} from "@/lib/attendance/break-validator";
import { computeShiftDurationMins } from "@/lib/fixtures/org-setup";
import type { PermissionGroupCode } from "@/lib/fixtures/sandbox";

export { computeNsdOverlap, validateShiftBreakPolicy };

export type OperationalPresenceStatus =
  | "WORKING"
  | "ON_SHORT_BREAK"
  | "ON_MEAL_BREAK"
  | "OVERBREAK"
  | "OFF_SHIFT";

export type WebhookPresenceEventType =
  | "BREAK_STARTED"
  | "BACK_TO_WORK"
  | "OVERBREAK_ALERT"
  | "WEBHOOK_TEST_PING";

export type WebhookEndpointErrorCode =
  | "WEBHOOK_URL_EMPTY"
  | "WEBHOOK_URL_MALFORMED"
  | "WEBHOOK_HTTPS_REQUIRED"
  | "WEBHOOK_CREDENTIALS_FORBIDDEN"
  | "WEBHOOK_SSRF_BLOCKED";

export type WebhookEndpointValidationResult =
  | {
      readonly ok: true;
      readonly normalizedUrl: string;
      readonly hostname: string;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly code: WebhookEndpointErrorCode;
      readonly message: string;
    };

export interface PresenceDtoSourceEntry {
  readonly eventType: WebhookPresenceEventType;
  readonly displayName: string;
  readonly presenceStatus: OperationalPresenceStatus;
  readonly expectedReturnTime: string | null;
  readonly shiftDate: string;
  readonly emittedAtUtc?: string;
}

/**
 * Strictly operational presence event DTO safe for outbound chat webhooks.
 * Excludes personal emails, government IDs, PEME/health records, and salary fields.
 */
export interface SpiStrippedPresenceDto {
  readonly eventType: WebhookPresenceEventType;
  readonly displayName: string;
  readonly ouName: string;
  readonly presenceStatus: OperationalPresenceStatus;
  readonly expectedReturnTime: string | null;
  readonly shiftDate: string;
  readonly emittedAtUtc: string;
}

export interface DtrExceptionResolutionCheckInput {
  readonly actorMemId: string;
  readonly targetMemId: string;
}

export type DtrExceptionResolutionCheckResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code: "403_SELF_APPROVAL_BLOCKED" | "422_INVALID_MEMBER_ID";
      readonly message: string;
    };

export const PAYROLL_DTR_CSV_HEADERS = [
  "employee_code",
  "legal_full_name",
  "org_unit",
  "shift_date",
  "iana_timezone",
  "regular_hours",
  "nsd_minutes_22_06",
  "paid_short_break_mins_non_deductible",
  "unpaid_meal_mins",
  "overbreak_mins",
  "exception_status",
  "paid_leave_days",
  "unpaid_lwop_days",
] as const;

export interface PayrollDtrCsvRow {
  readonly employee_code: string;
  readonly legal_full_name: string;
  readonly org_unit: string;
  readonly shift_date: string;
  readonly iana_timezone: string;
  readonly regular_hours: number;
  readonly nsd_minutes_22_06: number;
  readonly paid_short_break_mins_non_deductible: number;
  readonly unpaid_meal_mins: number;
  readonly overbreak_mins: number;
  readonly exception_status: string;
  readonly paid_leave_days?: number;
  readonly unpaid_lwop_days?: number;
}

export interface CombinedShiftGuardrailInput {
  readonly shiftStartLocal: string;
  readonly shiftEndLocal: string;
  readonly ianaTimezone: string;
  readonly mealDurationMins: number;
  readonly mealStartOffsetMins: number;
  readonly shortBreakDurationMins: number;
  readonly sec7Authorized: boolean;
  readonly sec7ExceptionReason: Sec7ExceptionCode;
  readonly actorGroup?: PermissionGroupCode;
}

export interface CombinedShiftGuardrailResult {
  readonly allowed: boolean;
  readonly shiftDurationMins: number;
  readonly netCompensableMins: number;
  readonly mealValidation: ShiftBreakPolicyResult;
  readonly shortBreakValidation: ShiftBreakPolicyResult;
  readonly nsd: NsdOverlapSummary;
}

const HOST_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_LITERAL_REGEX = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

function isPrivateOrRestrictedIpv4(hostname: string): "PRIVATE" | "MALFORMED" | null {
  const match = IPV4_LITERAL_REGEX.exec(hostname);
  if (!match) return null;

  const octets = [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
    Number.parseInt(match[4], 10),
  ];

  if (octets.some((octet) => Number.isNaN(octet) || octet < 0 || octet > 255)) {
    return "MALFORMED";
  }

  const [a, b] = octets;

  // 0.0.0.0/8 (unspecified), 10.0.0.0/8 (RFC1918), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) return "PRIVATE";
  // 100.64.0.0/10 (CGNAT / shared address space)
  if (a === 100 && b >= 64 && b <= 127) return "PRIVATE";
  // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 169 && b === 254) return "PRIVATE";
  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31) return "PRIVATE";
  // 192.168.0.0/16 (RFC1918) & 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && (b === 168 || b === 0)) return "PRIVATE";
  // 198.18.0.0/15 (benchmarking), 224.0.0.0/4 (multicast), 240.0.0.0/4 (reserved)
  if ((a === 198 && (b === 18 || b === 19)) || a >= 224) return "PRIVATE";

  return null;
}

function isRestrictedIpv6(rawHost: string): boolean {
  const normalized = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized.includes(":")) return false;

  // Loopback (::1), unspecified (::), IPv4-mapped (::ffff:*), ULA (fc00::/7),
  // link-local (fe80::/10), site-local (fec0::/10), multicast (ff00::/8)
  if (
    normalized === "::1" ||
    normalized === "::" ||
    normalized === "0:0:0:0:0:0:0:1" ||
    normalized === "0:0:0:0:0:0:0:0" ||
    normalized.startsWith("::ffff:") ||
    normalized.startsWith("0:0:0:0:0:ffff:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    /^fe[89ab][0-9a-f]?:/.test(normalized) ||
    normalized.startsWith("ff")
  ) {
    return true;
  }

  // Strip zero-padded loopback representations like 0000:0000:...:0001
  const compressedGroups = normalized.split(":").filter((g) => g.length > 0);
  if (
    compressedGroups.length > 0 &&
    compressedGroups.every((g) => /^0+$/.test(g))
  ) {
    return true;
  }
  if (
    compressedGroups.length >= 2 &&
    compressedGroups.slice(0, -1).every((g) => /^0+$/.test(g)) &&
    /^0*1$/.test(compressedGroups[compressedGroups.length - 1])
  ) {
    return true;
  }

  return false;
}

/**
 * Validates outbound chat webhook URLs against SSRF and transport hygiene
 * requirements (OWASP ASVS V1.3).
 */
export function validateWebhookEndpoint(
  url: string
): WebhookEndpointValidationResult {
  const trimmed = url.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "WEBHOOK_URL_EMPTY",
      message: "Enter an HTTPS webhook endpoint URL before saving or testing.",
    };
  }

  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message: "Webhook URL cannot contain whitespace characters.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message:
        "Malformed webhook URL. Provide a valid HTTPS endpoint (e.g., https://chat-relay.cebuwave.example/webhooks/ops-floor).",
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "WEBHOOK_HTTPS_REQUIRED",
      message: `Insecure protocol "${parsed.protocol}" rejected. Outbound webhooks require HTTPS (https://).`,
    };
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return {
      ok: false,
      code: "WEBHOOK_CREDENTIALS_FORBIDDEN",
      message:
        "Embedded credentials (user:pass@host) are forbidden in webhook URLs.",
    };
  }

  const rawHostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!rawHostname) {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message: "Webhook URL must include a valid destination hostname.",
    };
  }

  // Block IPv6 loopback, ULA, link-local, and IPv4-mapped literals
  if (rawHostname.includes(":")) {
    if (isRestrictedIpv6(rawHostname)) {
      return {
        ok: false,
        code: "WEBHOOK_SSRF_BLOCKED",
        message:
          "SSRF guard blocked loopback, link-local, or private IPv6 webhook destination.",
      };
    }
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message:
        "Raw IPv6 literals are not permitted for outbound chat webhooks. Use a verified HTTPS hostname.",
    };
  }

  // Block localhost and internal-only domain suffixes
  if (
    rawHostname === "localhost" ||
    rawHostname.endsWith(".localhost") ||
    rawHostname.endsWith(".local") ||
    rawHostname.endsWith(".internal") ||
    rawHostname.endsWith(".home.arpa")
  ) {
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message: `SSRF guard blocked loopback or internal hostname "${rawHostname}".`,
    };
  }

  // Block integer/hex/octal encoded single-token IP literals
  if (/^\d+$/.test(rawHostname) || /^0x[0-9a-f]+$/i.test(rawHostname)) {
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message: "SSRF guard blocked numeric IP literal webhook destination.",
    };
  }

  // Check IPv4 literals
  const ipv4Check = isPrivateOrRestrictedIpv4(rawHostname);
  if (ipv4Check === "PRIVATE") {
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message: `SSRF guard blocked private, loopback, or link-local IP address "${rawHostname}".`,
    };
  }
  if (ipv4Check === "MALFORMED") {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message: `Malformed IPv4 literal "${rawHostname}".`,
    };
  }

  // Require multi-label DNS hostname (rejects single-label internal hosts like "intranet")
  const labels = rawHostname.split(".");
  if (labels.length < 2) {
    return {
      ok: false,
      code: "WEBHOOK_SSRF_BLOCKED",
      message: `Single-label internal hostname "${rawHostname}" is blocked. Provide a fully qualified HTTPS domain.`,
    };
  }

  if (labels.some((label) => !HOST_LABEL_REGEX.test(label))) {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message: `Hostname "${rawHostname}" contains invalid DNS label characters.`,
    };
  }

  const tld = labels[labels.length - 1];
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return {
      ok: false,
      code: "WEBHOOK_URL_MALFORMED",
      message: `Hostname "${rawHostname}" does not end with a valid top-level domain.`,
    };
  }

  return {
    ok: true,
    normalizedUrl: parsed.toString(),
    hostname: rawHostname,
    message: `Verified HTTPS destination (${rawHostname}).`,
  };
}

/**
 * Constructs a strictly SPI-stripped operational presence payload for outbound
 * chat webhooks. Always copies only the 7 permitted operational keys, excluding
 * personal emails, government IDs, PEME/health records, and salary fields.
 */
export function buildSpiStrippedPresenceDto(
  entry: PresenceDtoSourceEntry,
  ouName: string
): SpiStrippedPresenceDto {
  return {
    eventType: entry.eventType,
    displayName: entry.displayName.trim(),
    ouName: ouName.trim(),
    presenceStatus: entry.presenceStatus,
    expectedReturnTime: entry.expectedReturnTime,
    shiftDate: entry.shiftDate,
    emittedAtUtc: entry.emittedAtUtc ?? new Date().toISOString(),
  };
}

/**
 * Enforces Anti-Self-Approval (`403_SELF_APPROVAL_BLOCKED`) for DTR exception
 * approvals and rejections.
 */
export function canResolveDtrException(
  input: DtrExceptionResolutionCheckInput
): DtrExceptionResolutionCheckResult {
  const actor = input.actorMemId.trim();
  const target = input.targetMemId.trim();

  if (!actor || !target) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_MEMBER_ID",
      message:
        "Both reviewer and target member identifiers are required to evaluate DTR exception authority.",
    };
  }

  if (actor === target) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_SELF_APPROVAL_BLOCKED",
      message:
        "403 Forbidden: Anti-Self-Approval blocks approving or rejecting your own DTR exception. Route this correction to a co-owner or separate authorized reviewer.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    message:
      "Segregation-of-duties check passed. Authorized reviewer may resolve this DTR exception.",
  };
}

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV Injection) by prefixing
 * cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading single
 * quote (`'`) and applying standard RFC 4180 quoting.
 */
export function sanitizeCsvCell(value: string | number): string {
  const raw = String(value);
  const neutralized = FORMULA_PREFIX_REGEX.test(raw) ? `'${raw}` : raw;

  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }

  return neutralized;
}

/**
 * Generates a payroll-ready DTR & NSD CSV string with RFC 4180 CRLF line
 * endings and per-cell formula-injection neutralization.
 */
export function generatePayrollDtrCsv(rows: readonly PayrollDtrCsvRow[]): string {
  const headerLine = PAYROLL_DTR_CSV_HEADERS.join(",");
  const dataLines = rows.map((row) =>
    [
      sanitizeCsvCell(row.employee_code),
      sanitizeCsvCell(row.legal_full_name),
      sanitizeCsvCell(row.org_unit),
      sanitizeCsvCell(row.shift_date),
      sanitizeCsvCell(row.iana_timezone),
      sanitizeCsvCell(row.regular_hours),
      sanitizeCsvCell(row.nsd_minutes_22_06),
      sanitizeCsvCell(row.paid_short_break_mins_non_deductible),
      sanitizeCsvCell(row.unpaid_meal_mins),
      sanitizeCsvCell(row.overbreak_mins),
      sanitizeCsvCell(row.exception_status),
      sanitizeCsvCell(row.paid_leave_days ?? 0),
      sanitizeCsvCell(row.unpaid_lwop_days ?? 0),
    ].join(",")
  );

  return [headerLine, ...dataLines].join("\r\n");
}

/**
 * Evaluates a complete shift & break guardrail configuration directly through
 * `validateShiftBreakPolicy()` and `computeNsdOverlap()` from `break-validator.ts`.
 */
export function evaluateWorkspaceShiftGuardrails(
  input: CombinedShiftGuardrailInput
): CombinedShiftGuardrailResult {
  const shiftDurationMins = computeShiftDurationMins(
    input.shiftStartLocal,
    input.shiftEndLocal
  );
  const actorGroup = input.actorGroup ?? "ORG_OWNER";

  const mealValidation = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "MEAL",
    mealDurationMins: input.mealDurationMins,
    mealStartOffsetMins: input.mealStartOffsetMins,
    requestedIsPaid: false,
    actorGroup,
    sec7ExceptionReason: input.sec7Authorized
      ? input.sec7ExceptionReason
      : "NONE",
  });

  const shortBreakValidation = validateShiftBreakPolicy({
    shiftStartLocal: input.shiftStartLocal,
    shiftDurationMins,
    ianaTimezone: input.ianaTimezone,
    breakCategory: "SHORT_BREAK",
    shortBreakDurationMins: input.shortBreakDurationMins,
    requestedIsPaid: false,
    actorGroup,
  });

  const nsd = computeNsdOverlap(
    input.shiftStartLocal,
    shiftDurationMins,
    input.ianaTimezone,
    mealValidation.allowed && mealValidation.isPaid === false
      ? {
          offsetMins: input.mealStartOffsetMins,
          durationMins: input.mealDurationMins,
        }
      : undefined
  );

  const netCompensableMins =
    mealValidation.allowed && mealValidation.isPaid === false
      ? Math.max(0, shiftDurationMins - input.mealDurationMins)
      : shiftDurationMins;

  return {
    allowed: mealValidation.allowed && shortBreakValidation.allowed,
    shiftDurationMins,
    netCompensableMins,
    mealValidation,
    shortBreakValidation,
    nsd,
  };
}
