import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  cronAuthErrorResponse,
  verifyCronAuthorization,
} from "@/lib/security/cron-auth";
import {
  buildContentSecurityPolicy,
  buildGlobalSecurityHeaders,
  extractSafeOrigin,
  isProductionHttpsEnvironment,
} from "@/lib/security/headers";
import {
  extractTrustedClientIp,
  resolveAuthRateLimitBucket,
  SlidingWindowRateLimiter,
} from "@/lib/security/rate-limit";

describe("OWASP ASVS 5.0 L2 Global HTTP Security Headers (src/lib/security/headers.ts)", () => {
  it("builds strict CSP & HSTS headers for HTTPS production with custom S3 origin stripped of credentials", () => {
    const env = {
      NODE_ENV: "production",
      APP_URL: "https://app.loombrace.example",
      S3_ENDPOINT: "https://r2-custom.loombrace.example/bucket-path",
    };

    expect(isProductionHttpsEnvironment(env)).toBe(true);

    const csp = buildContentSecurityPolicy(env);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("frame-src 'self' blob:");
    expect(csp).toContain(
      "connect-src 'self' https://*.r2.cloudflarestorage.com https://rest.ably.io wss://realtime.ably.io https://r2-custom.loombrace.example"
    );
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("upgrade-insecure-requests");

    const headers = new Map(
      buildGlobalSecurityHeaders(env).map((entry) => [entry.key, entry.value])
    );

    expect(headers.get("Content-Security-Policy")).toBe(csp);
    expect(headers.get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload"
    );
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=(), browsing-topics=()"
    );
    expect(headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  });

  it("omits upgrade-insecure-requests and HSTS on local HTTP production starts (pnpm start E2E) and unset env", () => {
    const localProdEnv = {
      NODE_ENV: "production",
      APP_URL: "http://localhost:3000",
      S3_ENDPOINT: "http://localhost:9000",
    };

    expect(isProductionHttpsEnvironment(localProdEnv)).toBe(false);

    const csp = buildContentSecurityPolicy(localProdEnv);
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("http://localhost:9000");

    const headers = new Map(
      buildGlobalSecurityHeaders(localProdEnv).map((entry) => [
        entry.key,
        entry.value,
      ])
    );
    expect(headers.has("Strict-Transport-Security")).toBe(false);
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(headers.get("X-Frame-Options")).toBe("DENY");

    // Unset env build parity
    const emptyEnvCsp = buildContentSecurityPolicy({});
    expect(emptyEnvCsp).toContain("default-src 'self'");
    expect(emptyEnvCsp).not.toContain("upgrade-insecure-requests");
  });

  it("enables unsafe-eval strictly in development and rejects malformed or credentialed S3 endpoints", () => {
    const devCsp = buildContentSecurityPolicy({
      NODE_ENV: "development",
      APP_URL: "https://dev.loombrace.example",
    });
    expect(devCsp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(devCsp).not.toContain("upgrade-insecure-requests");

    expect(extractSafeOrigin("https://user:pass@storage.example/bucket")).toBeNull();
    expect(extractSafeOrigin("javascript:alert(1)")).toBeNull();
    expect(extractSafeOrigin("not-a-url")).toBeNull();
    expect(extractSafeOrigin("https://account.r2.cloudflarestorage.com/vault")).toBe(
      "https://account.r2.cloudflarestorage.com"
    );
  });
});

describe("Constant-Time Cron Secret Verification (src/lib/security/cron-auth.ts)", () => {
  const validSecret = randomBytes(32).toString("hex");

  function makeCronRequest(authorization?: string): Request {
    const headers = new Headers();
    if (authorization !== undefined) {
      headers.set("authorization", authorization);
    }
    return new Request("http://localhost:3000/api/internal/cron/outbox", {
      method: "POST",
      headers,
    });
  }

  it("fails closed with 503 when CRON_SECRET is unset, short, or uses a change_me_* placeholder", async () => {
    for (const badSecret of [
      undefined,
      "",
      "too-short-secret",
      "change_me_cron_secret_32_bytes_minimum",
      "CHANGE_ME_PRODUCTION_SECRET_VALUE_LONG_ENOUGH",
    ]) {
      const result = verifyCronAuthorization(
        makeCronRequest(`Bearer ${badSecret ?? "anything"}`),
        { CRON_SECRET: badSecret }
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.httpStatus).toBe(503);
        expect(result.code).toBe("503_CRON_SECRET_NOT_CONFIGURED");
        const res = cronAuthErrorResponse(result);
        expect(res.status).toBe(503);
        expect(res.headers.get("cache-control")).toBe("no-store, private");
      }
    }
  });

  it("rejects missing header, wrong scheme, wrong length, and wrong secret with 401", () => {
    const invalidHeaders = [
      undefined,
      "",
      `Basic ${validSecret}`,
      "Bearer ",
      "Bearer short",
      `Bearer ${"a".repeat(validSecret.length)}`,
      `Bearer ${validSecret.slice(0, -1)}${validSecret.endsWith("0") ? "1" : "0"}`,
    ];

    for (const headerVal of invalidHeaders) {
      const result = verifyCronAuthorization(makeCronRequest(headerVal), {
        CRON_SECRET: validSecret,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.httpStatus).toBe(401);
        expect(result.code).toBe("401_INVALID_CRON_SECRET");
      }
    }
  });

  it("accepts exact matching Bearer CRON_SECRET", () => {
    const result = verifyCronAuthorization(
      makeCronRequest(`Bearer ${validSecret}`),
      { CRON_SECRET: validSecret }
    );
    expect(result).toEqual({ ok: true });
  });
});

describe("Non-Cognitive Sliding-Window Rate Limiter (src/lib/security/rate-limit.ts)", () => {
  it("blocks bursts above limit, computes Retry-After accurately, and recovers after window expiry", () => {
    const limiter = new SlidingWindowRateLimiter(100);
    const policy = { limit: 3, windowMs: 60_000 };
    const startMs = 1_700_000_000_000;

    const r1 = limiter.consume("auth:sign-in:198.51.100.10", policy, startMs);
    expect(r1).toEqual({
      allowed: true,
      remaining: 2,
      limit: 3,
      retryAfterSeconds: 0,
    });

    const r2 = limiter.consume(
      "auth:sign-in:198.51.100.10",
      policy,
      startMs + 10_000
    );
    expect(r2).toEqual({
      allowed: true,
      remaining: 1,
      limit: 3,
      retryAfterSeconds: 0,
    });

    const r3 = limiter.consume(
      "auth:sign-in:198.51.100.10",
      policy,
      startMs + 20_000
    );
    expect(r3).toEqual({
      allowed: true,
      remaining: 0,
      limit: 3,
      retryAfterSeconds: 0,
    });

    // 4th attempt inside 60s window blocked; oldest timestamp expires at startMs + 60_000 -> 35s left
    const r4 = limiter.consume(
      "auth:sign-in:198.51.100.10",
      policy,
      startMs + 25_000
    );
    expect(r4).toEqual({
      allowed: false,
      remaining: 0,
      limit: 3,
      retryAfterSeconds: 35,
    });

    // After oldest request falls outside window (startMs + 60_001), slot recovers cleanly
    const r5 = limiter.consume(
      "auth:sign-in:198.51.100.10",
      policy,
      startMs + 60_001
    );
    expect(r5).toEqual({
      allowed: true,
      remaining: 0,
      limit: 3,
      retryAfterSeconds: 0,
    });
  });

  it("enforces bounded LRU eviction without leaking memory", () => {
    const limiter = new SlidingWindowRateLimiter(3);
    const policy = { limit: 1, windowMs: 60_000 };
    const now = 1_700_000_000_000;

    limiter.consume("k1", policy, now);
    limiter.consume("k2", policy, now + 1);
    limiter.consume("k3", policy, now + 2);
    expect(limiter.size).toBe(3);

    // Touch k1 (blocked, refreshes recency so k2 becomes oldest)
    expect(limiter.consume("k1", policy, now + 3).allowed).toBe(false);

    // Insert k4 -> evicts k2 (least recently used), keeping size capped at 3
    limiter.consume("k4", policy, now + 4);
    expect(limiter.size).toBe(3);

    // k1 is still tracked (blocked), while evicted k2 starts fresh (allowed)
    expect(limiter.consume("k1", policy, now + 5).allowed).toBe(false);
    expect(limiter.consume("k2", policy, now + 6).allowed).toBe(true);
  });

  it("extracts trusted client IP in ASVS V4.1.3 order and classifies auth buckets accurately", () => {
    const vercelHeaders = new Headers({
      "x-vercel-forwarded-for": "198.51.100.77, 10.0.0.1",
      "cf-connecting-ip": "203.0.113.5",
      "x-real-ip": "203.0.113.6",
      "x-forwarded-for": "203.0.113.7",
    });
    expect(extractTrustedClientIp(vercelHeaders)).toBe("198.51.100.77");

    const cfHeaders = new Headers({
      "cf-connecting-ip": "203.0.113.5",
      "x-forwarded-for": "203.0.113.7",
    });
    expect(extractTrustedClientIp(cfHeaders)).toBe("203.0.113.5");

    expect(extractTrustedClientIp(new Headers())).toBe("unknown");

    expect(resolveAuthRateLimitBucket("/api/auth/sign-in/email")).toBe(
      "auth:sign-in"
    );
    expect(resolveAuthRateLimitBucket("/api/auth/sign-up/email")).toBe(
      "auth:sign-up"
    );
    expect(resolveAuthRateLimitBucket("/api/auth/request-password-reset")).toBe(
      "auth:reset-password"
    );
    expect(resolveAuthRateLimitBucket("/api/auth/two-factor/verify-totp")).toBe(
      "auth:totp"
    );
    expect(resolveAuthRateLimitBucket("/api/auth/totp-reverify")).toBe(
      "auth:totp"
    );
    expect(resolveAuthRateLimitBucket("/api/auth/sign-out")).toBeNull();
  });
});
