export interface SecurityHeaderEntry {
  readonly key: string;
  readonly value: string;
}

export interface SecurityHeadersEnv {
  readonly NODE_ENV?: string;
  readonly APP_URL?: string;
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly S3_ENDPOINT?: string;
  readonly [key: string]: string | undefined;
}

const DEFAULT_R2_CONNECT_ORIGIN = "https://*.r2.cloudflarestorage.com";
const ABLY_REST_ORIGIN = "https://rest.ably.io";
const ABLY_REALTIME_ORIGIN = "wss://realtime.ably.io";

/**
 * Extracts a sanitized `scheme://host[:port]` origin from a configured URL,
 * rejecting malformed values, non-HTTP(S) schemes, and embedded credentials.
 */
export function extractSafeOrigin(
  rawUrl: string | undefined | null
): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Returns `true` strictly when running in production AND the configured
 * application URL uses `https://` (preventing local `http://localhost:3000`
 * `pnpm start` E2E runs from breaking under `upgrade-insecure-requests` or HSTS).
 */
export function isProductionHttpsEnvironment(
  env: SecurityHeadersEnv = process.env
): boolean {
  if (env.NODE_ENV !== "production") {
    return false;
  }

  const candidateUrl =
    env.APP_URL?.trim() || env.NEXT_PUBLIC_APP_URL?.trim() || "";
  if (!candidateUrl.toLowerCase().startsWith("https://")) {
    return false;
  }

  try {
    const parsed = new URL(candidateUrl);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Builds the OWASP ASVS 5.0 L2 Content-Security-Policy header calibrated for:
 * - Next.js 16.5 App Router (`cacheComponents: true` static shell + RSC hydration)
 * - Tailwind CSS v4 & `@base-ui/react` floating primitives
 * - RAM-only Cloudflare R2 PDF (`<iframe src="blob:...">`) and PNG/JPEG
 *   (`<img src="blob:...">`) preview overlays
 * - Ably scoped realtime presence transport (REST + WSS)
 */
export function buildContentSecurityPolicy(
  env: SecurityHeadersEnv = process.env
): string {
  const isDev = env.NODE_ENV === "development";
  const isProdHttps = isProductionHttpsEnvironment(env);

  const connectSources: string[] = [
    "'self'",
    DEFAULT_R2_CONNECT_ORIGIN,
    ABLY_REST_ORIGIN,
    ABLY_REALTIME_ORIGIN,
  ];

  const customS3Origin = extractSafeOrigin(env.S3_ENDPOINT);
  if (customS3Origin && !connectSources.includes(customS3Origin)) {
    connectSources.push(customS3Origin);
  }

  const scriptSrc = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

  const directives: string[] = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "frame-src 'self' blob:",
    `connect-src ${connectSources.join(" ")}`,
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
  ];

  if (isProdHttps) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * Builds the canonical OWASP ASVS 5.0 L2 global HTTP response security headers
 * applied to `/(.*)` via `next.config.ts`.
 */
export function buildGlobalSecurityHeaders(
  env: SecurityHeadersEnv = process.env
): SecurityHeaderEntry[] {
  const isProdHttps = isProductionHttpsEnvironment(env);

  const headers: SecurityHeaderEntry[] = [
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy(env),
    },
    {
      key: "X-Content-Type-Options",
      value: "nosniff",
    },
    {
      key: "Referrer-Policy",
      value: "no-referrer",
    },
    {
      key: "X-Frame-Options",
      value: "DENY",
    },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
    },
    {
      key: "Cross-Origin-Opener-Policy",
      value: "same-origin",
    },
  ];

  if (isProdHttps) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    });
  }

  return headers;
}
