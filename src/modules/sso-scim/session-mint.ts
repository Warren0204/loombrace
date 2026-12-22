import { createHash, randomBytes } from "node:crypto";
import { getCookies } from "better-auth/cookies";
import { makeSignature } from "better-auth/crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { sessions, verifications } from "@/db/schema/01-auth";
import {
  resolveAppBaseUrl,
  resolveRuntimeAuthSecret,
  SESSION_ABSOLUTE_MAX_SECONDS,
} from "@/lib/auth";
import { ModuleError, type TrustedRequestMeta } from "@/modules/shared/http";

export function resolveSsoEncryptionMasterSecret(): string {
  const dedicated = process.env.SSO_ENCRYPTION_KEY?.trim();
  if (dedicated && Buffer.byteLength(dedicated, "utf8") >= 32) {
    return dedicated;
  }
  return resolveRuntimeAuthSecret();
}

export function isHttpsAppBaseUrl(): boolean {
  try {
    return new URL(resolveAppBaseUrl()).protocol === "https:";
  } catch {
    return false;
  }
}

export interface CookieSerializeOptions {
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: "lax" | "strict" | "none" | boolean;
  readonly path?: string;
  readonly maxAge?: number;
}

export function serializeSetCookieHeader(
  name: string,
  value: string,
  options: CookieSerializeOptions
): string {
  const parts: string[] = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  if (options.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  const sameSite =
    typeof options.sameSite === "string"
      ? options.sameSite.charAt(0).toUpperCase() +
        options.sameSite.slice(1).toLowerCase()
      : "Lax";
  parts.push(`SameSite=${sameSite}`);
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearCookieHeader(
  name: string,
  secure: boolean = isHttpsAppBaseUrl()
): string {
  return serializeSetCookieHeader(name, "", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure,
    maxAge: 0,
  });
}

export interface MintedBetterAuthSession {
  readonly sessionId: string;
  readonly token: string;
  readonly cookieName: string;
  readonly cookieValue: string;
  readonly setCookieHeader: string;
  readonly expiresAt: Date;
  readonly aalLevel: "AAL1" | "AAL2";
}

/**
 * Mints a genuine Better Auth database `sessions` row (with `ses_active_org_id`
 * and `ses_last_active_at` pre-populated) plus a HMAC-SHA256 signed session
 * cookie matching Better Auth v1.7.x's cookie verification contract.
 */
export async function mintBetterAuthSessionForSso(params: {
  readonly userId: string;
  readonly orgId: string;
  readonly assertedMfa: boolean;
  readonly requestMeta?: TrustedRequestMeta;
}): Promise<MintedBetterAuthSession> {
  const authSecret = resolveRuntimeAuthSecret();
  const baseURL = resolveAppBaseUrl();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_MAX_SECONDS * 1000);
  const token = randomBytes(32).toString("base64url");
  const aalLevel: "AAL1" | "AAL2" = params.assertedMfa ? "AAL2" : "AAL1";

  const [inserted] = await db
    .insert(sessions)
    .values({
      userId: params.userId,
      token,
      expiresAt,
      ipAddress: params.requestMeta?.ipAddress ?? null,
      userAgent: params.requestMeta?.userAgent ?? null,
      sesActiveOrgId: params.orgId,
      sesLastActiveAt: now,
      sesAalLevel: aalLevel,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: sessions.id });

  if (!inserted) {
    throw new Error("Failed to insert Better Auth session row for SSO login.");
  }

  const signature = await makeSignature(token, authSecret);
  const cookieConfig = getCookies({
    secret: authSecret,
    baseURL,
    session: { expiresIn: SESSION_ABSOLUTE_MAX_SECONDS },
  }).sessionToken;

  const signedValue = `${token}.${signature}`;
  const setCookieHeader = serializeSetCookieHeader(
    cookieConfig.name,
    signedValue,
    {
      path: cookieConfig.attributes.path ?? "/",
      httpOnly: cookieConfig.attributes.httpOnly ?? true,
      sameSite: (cookieConfig.attributes.sameSite as "lax" | "strict" | "none") ?? "lax",
      secure: cookieConfig.attributes.secure ?? isHttpsAppBaseUrl(),
      maxAge: SESSION_ABSOLUTE_MAX_SECONDS,
    }
  );

  return {
    sessionId: inserted.id,
    token,
    cookieName: cookieConfig.name,
    cookieValue: signedValue,
    setCookieHeader,
    expiresAt,
    aalLevel,
  };
}

/**
 * Atomic SAML 2.0 AssertionID Replay Guard using `public.verifications`.
 * Acquires a PostgreSQL transaction-scoped advisory lock on the identifier hash
 * and rejects any duplicate signed assertion replayed before `notOnOrAfter`.
 */
export async function claimSamlAssertionReplayToken(params: {
  readonly idpId: string;
  readonly orgId: string;
  readonly assertionId: string;
  readonly notOnOrAfter: Date;
}): Promise<void> {
  const assertionDigest = createHash("sha256")
    .update(params.assertionId.trim(), "utf8")
    .digest("hex");
  const identifier = `saml_assertion_replay:${params.idpId}:${assertionDigest}`;
  const now = new Date();
  const expiresAt =
    params.notOnOrAfter.getTime() > now.getTime()
      ? params.notOnOrAfter
      : new Date(now.getTime() + 5 * 60_000);

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${identifier})::bigint)`
    );

    const [existing] = await tx
      .select({ id: verifications.id })
      .from(verifications)
      .where(
        and(
          eq(verifications.identifier, identifier),
          gt(verifications.expiresAt, now)
        )
      )
      .limit(1);

    if (existing) {
      throw new ModuleError(
        409,
        "409_SAML_ASSERTION_REPLAYED",
        "409 Conflict (409_SAML_ASSERTION_REPLAYED): This SAML assertion ID has already been consumed."
      );
    }

    await tx.insert(verifications).values({
      identifier,
      value: params.orgId,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    });
  });
}

export function extractCookieValueFromHeader(
  cookieHeader: string | null,
  cookieName: string
): string | null {
  if (!cookieHeader) return null;
  const segments = cookieHeader.split(";");
  for (const segment of segments) {
    const eqIdx = segment.indexOf("=");
    if (eqIdx === -1) continue;
    const rawName = segment.slice(0, eqIdx).trim();
    if (rawName === cookieName) {
      const rawValue = segment.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}
