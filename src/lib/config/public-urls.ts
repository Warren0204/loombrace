/**
 * Public runtime URL resolver.
 * Never hardcode production domains or tenant hostnames anywhere in components or fixtures.
 */

export interface PublicUrlConfig {
  readonly appUrl: string;
  readonly marketingUrl: string;
  readonly supportUrl: string;
}

const SAFE_LOCAL_FALLBACK = "http://localhost:3000";

function sanitizePublicUrl(rawValue: string | undefined, fallback: string): string {
  const candidate = rawValue?.trim();
  if (!candidate) {
    return fallback;
  }

  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    return candidate;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    // Fall through to safe fallback when env string is malformed.
  }

  return fallback;
}

export function getPublicUrls(): PublicUrlConfig {
  const appUrl = sanitizePublicUrl(process.env.NEXT_PUBLIC_APP_URL, SAFE_LOCAL_FALLBACK);
  const marketingUrl = sanitizePublicUrl(
    process.env.NEXT_PUBLIC_MARKETING_URL,
    appUrl
  );
  const supportUrl = sanitizePublicUrl(
    process.env.NEXT_PUBLIC_SUPPORT_URL,
    "/sandbox#help"
  );

  return {
    appUrl,
    marketingUrl,
    supportUrl,
  };
}

export function getMetadataBaseUrl(): URL {
  const { marketingUrl } = getPublicUrls();
  try {
    return new URL(marketingUrl);
  } catch {
    return new URL(SAFE_LOCAL_FALLBACK);
  }
}
