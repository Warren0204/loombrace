import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/modules/shared/http";

export type AuthRateLimitBucket =
  | "auth:sign-in"
  | "auth:sign-up"
  | "auth:reset-password"
  | "auth:totp"
  | "auth:sso-discover";

export type WorkspaceRateLimitBucket =
  | "ai:precheck"
  | "ai:explainer"
  | "ai:digest"
  | "ai:handbook";

export interface RateLimitPolicy {
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly limit: number;
  readonly retryAfterSeconds: number;
}

export const DEFAULT_MAX_LRU_ENTRIES = 10_000;

/**
 * Calibrated non-cognitive sliding-window limits (OWASP ASVS V4.2 / WCAG 3.3.8).
 * Blocks brute-force bursts per client IP while allowing sequential multi-role
 * sign-ins and local E2E runs without cognitive CAPTCHA puzzles.
 */
export const AUTH_RATE_LIMIT_POLICIES: Readonly<
  Record<AuthRateLimitBucket, RateLimitPolicy>
> = {
  "auth:sign-in": {
    limit: 25,
    windowMs: 5 * 60 * 1000, // 5 minutes
  },
  "auth:sign-up": {
    limit: 10,
    windowMs: 15 * 60 * 1000, // 15 minutes
  },
  "auth:reset-password": {
    limit: 10,
    windowMs: 15 * 60 * 1000, // 15 minutes
  },
  "auth:totp": {
    limit: 15,
    windowMs: 5 * 60 * 1000, // 5 minutes
  },
  "auth:sso-discover": {
    limit: 30,
    windowMs: 5 * 60 * 1000, // 5 minutes
  },
};

export const AI_PRECHECK_RATE_LIMIT_POLICY: RateLimitPolicy = {
  limit: 30,
  windowMs: 60 * 1000, // 30 pre-checks per minute per org+user
};

export const AI_EXPLAINER_RATE_LIMIT_POLICY: RateLimitPolicy = {
  limit: 30,
  windowMs: 60 * 1000, // 30 compliance explanations per minute per org+user
};

export const AI_DIGEST_RATE_LIMIT_POLICY: RateLimitPolicy = {
  limit: 20,
  windowMs: 60 * 1000, // 20 anomaly digests per minute per org+user
};

export const AI_HANDBOOK_RATE_LIMIT_POLICY: RateLimitPolicy = {
  limit: 30,
  windowMs: 60 * 1000, // 30 handbook queries per minute per org+user
};

function sanitizeIpToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.slice(0, 128).toLowerCase();
}

function firstCommaSeparatedIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(",")[0]?.trim();
  return sanitizeIpToken(first);
}

/**
 * Extracts trusted client IP aligned with OWASP ASVS V4.1.3:
 * 1. `x-vercel-forwarded-for` (Vercel edge-injected trusted IP)
 * 2. `cf-connecting-ip` (Cloudflare edge IP)
 * 3. `x-real-ip` (single-hop reverse proxy)
 * 4. `x-forwarded-for` (local / generic proxy fallback)
 */
export function extractTrustedClientIp(headers: Headers): string {
  return (
    firstCommaSeparatedIp(headers.get("x-vercel-forwarded-for")) ??
    sanitizeIpToken(headers.get("cf-connecting-ip")) ??
    sanitizeIpToken(headers.get("x-real-ip")) ??
    firstCommaSeparatedIp(headers.get("x-forwarded-for")) ??
    "unknown"
  );
}

/**
 * Maps public authentication POST pathnames to normalized rate-limit buckets.
 * Returns `null` for non-rate-limited auth endpoints (e.g., `/sign-out`).
 */
export function resolveAuthRateLimitBucket(
  pathname: string
): AuthRateLimitBucket | null {
  const normalized = pathname.trim().toLowerCase().replace(/\/+$/, "");

  if (
    normalized.startsWith("/api/auth/sign-in") ||
    normalized === "/api/auth/passkey/verify-authentication"
  ) {
    return "auth:sign-in";
  }

  if (normalized.startsWith("/api/auth/sign-up")) {
    return "auth:sign-up";
  }

  if (
    normalized === "/api/auth/request-password-reset" ||
    normalized === "/api/auth/forget-password" ||
    normalized === "/api/auth/reset-password" ||
    normalized.startsWith("/api/auth/reset-password/")
  ) {
    return "auth:reset-password";
  }

  if (
    normalized === "/api/auth/two-factor/verify-totp" ||
    normalized === "/api/auth/two-factor/verify-backup-code" ||
    normalized === "/api/auth/totp-reverify"
  ) {
    return "auth:totp";
  }

  if (normalized === "/api/auth/sso/discover") {
    return "auth:sso-discover";
  }

  return null;
}

/**
 * Pure deterministic sliding-window rate limiter with bounded LRU capacity.
 * Uses lazy pruning on access (zero background `setInterval` timers so Neon
 * and serverless workers idle cleanly with bounded RAM usage).
 */
export class SlidingWindowRateLimiter {
  private readonly store = new Map<string, number[]>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = DEFAULT_MAX_LRU_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  consume(
    key: string,
    policy: RateLimitPolicy,
    nowMs: number = Date.now()
  ): RateLimitDecision {
    const limit = Math.max(1, Math.floor(policy.limit));
    const windowMs = Math.max(1_000, Math.floor(policy.windowMs));
    const windowStart = nowMs - windowMs;

    const existing = this.store.get(key);
    const activeTimestamps = existing
      ? existing.filter((ts) => ts > windowStart)
      : [];

    if (activeTimestamps.length >= limit) {
      // Refresh LRU recency for the blocked key so hot abusers stay tracked.
      this.touch(key, activeTimestamps);
      const oldestInWindow = activeTimestamps[0] ?? nowMs;
      const retryAfterMs = Math.max(1_000, oldestInWindow + windowMs - nowMs);
      return {
        allowed: false,
        remaining: 0,
        limit,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1_000),
      };
    }

    activeTimestamps.push(nowMs);
    this.touch(key, activeTimestamps);

    return {
      allowed: true,
      remaining: Math.max(0, limit - activeTimestamps.length),
      limit,
      retryAfterSeconds: 0,
    };
  }

  private touch(key: string, timestamps: number[]): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, timestamps);
  }
}

interface GlobalRateLimiterCache {
  __loombraceAuthRateLimiter?: SlidingWindowRateLimiter;
}

const globalRateLimiter = globalThis as unknown as GlobalRateLimiterCache;

export function getAuthRateLimiter(): SlidingWindowRateLimiter {
  if (!globalRateLimiter.__loombraceAuthRateLimiter) {
    globalRateLimiter.__loombraceAuthRateLimiter =
      new SlidingWindowRateLimiter(DEFAULT_MAX_LRU_ENTRIES);
  }
  return globalRateLimiter.__loombraceAuthRateLimiter;
}

export function checkAuthPostRateLimit(
  request: Request,
  explicitBucket?: AuthRateLimitBucket,
  nowMs: number = Date.now()
): { readonly bucket: AuthRateLimitBucket; readonly decision: RateLimitDecision } | null {
  let pathname = "";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = "";
  }

  const bucket = explicitBucket ?? resolveAuthRateLimitBucket(pathname);
  if (!bucket) {
    return null;
  }

  const clientIp = extractTrustedClientIp(request.headers);
  const policy = AUTH_RATE_LIMIT_POLICIES[bucket];
  const decision = getAuthRateLimiter().consume(
    `${bucket}:${clientIp}`,
    policy,
    nowMs
  );

  return { bucket, decision };
}

export function buildRateLimitExceededResponse(
  decision: RateLimitDecision,
  customMessage?: string
): NextResponse {
  const retryAfterSeconds = Math.max(1, decision.retryAfterSeconds);
  return NextResponse.json(
    {
      ok: false,
      code: "429_RATE_LIMIT_EXCEEDED",
      message:
        customMessage ??
        "Too many authentication attempts from this network. Wait before retrying.",
      retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        ...NO_STORE_HEADERS,
        "Retry-After": String(retryAfterSeconds),
        "X-RateLimit-Limit": String(decision.limit),
        "X-RateLimit-Remaining": "0",
      },
    }
  );
}

export function checkAiPrecheckRateLimit(
  actorScopeKey: string,
  nowMs: number = Date.now()
): { readonly bucket: WorkspaceRateLimitBucket; readonly decision: RateLimitDecision } {
  const bucket: WorkspaceRateLimitBucket = "ai:precheck";
  const decision = getAuthRateLimiter().consume(
    `${bucket}:${actorScopeKey}`,
    AI_PRECHECK_RATE_LIMIT_POLICY,
    nowMs
  );
  return { bucket, decision };
}

export function checkAiExplainerRateLimit(
  actorScopeKey: string,
  nowMs: number = Date.now()
): { readonly bucket: WorkspaceRateLimitBucket; readonly decision: RateLimitDecision } {
  const bucket: WorkspaceRateLimitBucket = "ai:explainer";
  const decision = getAuthRateLimiter().consume(
    `${bucket}:${actorScopeKey}`,
    AI_EXPLAINER_RATE_LIMIT_POLICY,
    nowMs
  );
  return { bucket, decision };
}

export function checkAiDigestRateLimit(
  actorScopeKey: string,
  nowMs: number = Date.now()
): { readonly bucket: WorkspaceRateLimitBucket; readonly decision: RateLimitDecision } {
  const bucket: WorkspaceRateLimitBucket = "ai:digest";
  const decision = getAuthRateLimiter().consume(
    `${bucket}:${actorScopeKey}`,
    AI_DIGEST_RATE_LIMIT_POLICY,
    nowMs
  );
  return { bucket, decision };
}

export function checkAiHandbookRateLimit(
  actorScopeKey: string,
  nowMs: number = Date.now()
): { readonly bucket: WorkspaceRateLimitBucket; readonly decision: RateLimitDecision } {
  const bucket: WorkspaceRateLimitBucket = "ai:handbook";
  const decision = getAuthRateLimiter().consume(
    `${bucket}:${actorScopeKey}`,
    AI_HANDBOOK_RATE_LIMIT_POLICY,
    nowMs
  );
  return { bucket, decision };
}
