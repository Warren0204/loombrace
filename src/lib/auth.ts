import { createHmac, timingSafeEqual } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { symmetricDecrypt } from "better-auth/crypto";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { db } from "@/db";
import {
  accounts,
  passkeys,
  sessions,
  twoFactors,
  users,
  verifications,
} from "@/db/schema/01-auth";
import { organizationDomains } from "@/db/schema/02-tenant-billing";
import { organizationMemberships } from "@/db/schema/03-identity-org";
import { identityProviders } from "@/db/schema/11-enterprise-sso-scim";
import { withPreTenantLookupContext } from "@/db/tenant-context";
import {
  isSharedMailboxEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH_WITH_MFA,
  validatePassword,
} from "@/lib/auth/password-policy";

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_CLOCK_SKEW_STEPS = 1;
export const SESSION_ABSOLUTE_MAX_SECONDS = 60 * 60 * 24; // 24h (NIST SP 800-63B-4)
export const SESSION_UPDATE_AGE_SECONDS = 60 * 15; // 15m
export const SESSION_FRESH_AGE_SECONDS = 60 * 5; // 5m (ASVS V7.5.1)

const TWO_FACTOR_COOKIE_NAME = "two_factor";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SIX_DIGIT_TOTP_PATTERN = /^\d{6}$/;

const authSchema = {
  users,
  sessions,
  accounts,
  verifications,
  twoFactors,
  passkeys,
};

export function resolveAppBaseUrl(): string {
  const raw =
    process.env.APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";

  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function resolveRuntimeAuthSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (
    !secret ||
    secret.startsWith("change_me_") ||
    Buffer.byteLength(secret, "utf8") < 32
  ) {
    throw new Error(
      "BETTER_AUTH_SECRET must be configured with at least 32 bytes at runtime (never use placeholder defaults)."
    );
  }
  return secret;
}

function shouldRequireEmailVerification(): boolean {
  const emailProvider = (process.env.EMAIL_PROVIDER ?? "console")
    .trim()
    .toLowerCase();
  if (emailProvider === "console" || process.env.NODE_ENV !== "production") {
    return false;
  }
  return true;
}

function logConsoleAuthEmail(
  kind: "email_verification" | "password_reset",
  recipientEmail: string,
  actionUrl: string
): void {
  const emailProvider = (process.env.EMAIL_PROVIDER ?? "console")
    .trim()
    .toLowerCase();
  if (emailProvider === "console" || process.env.NODE_ENV !== "production") {
    console.info(
      `[Loombrace Auth][console] ${kind} dispatched for ${recipientEmail}: ${actionUrl}`
    );
  }
}

/**
 * Decodes RFC 4648 Base32 into raw bytes (used only when an imported secret
 * explicitly carries Better Auth's `base32:` prefix).
 */
function decodeBase32(encoded: string): Buffer {
  const cleaned = encoded.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(output);
}

/**
 * Mirrors Better Auth v1.7.30's `decryptTOTPSecret` + `createOTP` key encoding:
 * native secrets (stored as plain UTF-8 ASCII strings encrypted via
 * `symmetricEncrypt`) use their raw UTF-8 bytes; secrets explicitly prefixed
 * with `base32:` decode from RFC 4648 Base32.
 */
async function decryptTotpKeyBytes(
  encryptedSecret: string,
  secretKey: string
): Promise<Buffer> {
  const decrypted = await symmetricDecrypt({
    key: secretKey,
    data: encryptedSecret,
  });

  if (decrypted.startsWith("base32:")) {
    return decodeBase32(decrypted.slice(7));
  }

  return Buffer.from(decrypted, "utf8");
}

/**
 * Computes a standard RFC 6238 / RFC 4226 6-digit HMAC-SHA1 HOTP/TOTP code for
 * an exact 30-second integer counter step.
 */
export function computeTotpCodeForStep(
  keyBytes: Buffer,
  timeStep: number,
  digits: number = TOTP_DIGITS
): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(timeStep), 0);

  const digest = createHmac("sha1", keyBytes).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binaryCode =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binaryCode % 10 ** digits).padStart(digits, "0");
}

function constantTimeCodeMatch(expected: string, candidate: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const candidateBuf = Buffer.from(candidate, "utf8");
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, candidateBuf);
}

/**
 * Finds the exact 30-second TOTP time-step matching `code` across the allowed
 * skew window `[-1, 0, +1]`, returning `null` if no step matches.
 */
function findMatchingTotpStep(
  keyBytes: Buffer,
  normalizedCode: string,
  nowMs: number = Date.now()
): { readonly currentStep: number; readonly matchedStep: number | null } {
  const currentStep = Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000));
  let matchedStep: number | null = null;

  for (let delta = -TOTP_CLOCK_SKEW_STEPS; delta <= TOTP_CLOCK_SKEW_STEPS; delta += 1) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expectedCode = computeTotpCodeForStep(keyBytes, candidateStep);
    if (constantTimeCodeMatch(expectedCode, normalizedCode)) {
      matchedStep = candidateStep;
    }
  }

  return { currentStep, matchedStep };
}

export type TotpReplayGuardResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly step: number;
      readonly aalLevel: "AAL2";
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 400 | 401 | 409 | 422 | 429;
      readonly code:
        | "400_TOTP_NOT_CONFIGURED"
        | "401_INVALID_TOTP_CODE"
        | "409_TOTP_CODE_ALREADY_USED"
        | "422_INVALID_TOTP_FORMAT"
        | "429_ACCOUNT_TEMPORARILY_LOCKED";
      readonly message: string;
    };

/**
 * ASVS V6.5.5 TOTP Single-Use 30-Second Replay Guard.
 *
 * Computes the current 30-second time-step (`Math.floor(Date.now() / 30000)`),
 * verifies the 6-digit TOTP code in constant time against the user's decrypted
 * `two_factors.tfa_secret`, rejects any replay where `step <= tfa_last_used_step`
 * (`409_TOTP_CODE_ALREADY_USED`), and atomically updates `tfa_last_used_step` +
 * promotes the session to `ses_aal_level = 'AAL2'`.
 */
export async function verifyTotpWithReplayGuard(
  userId: string,
  code: string,
  options?: {
    readonly sessionToken?: string;
    readonly refreshSessionFreshness?: boolean;
    readonly nowMs?: number;
  }
): Promise<TotpReplayGuardResult> {
  const normalizedCode = code.replace(/\s+/g, "");
  if (!SIX_DIGIT_TOTP_PATTERN.test(normalizedCode)) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_TOTP_FORMAT",
      message: "Enter the 6-digit numeric code from your authenticator app.",
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const [factorRow] = await db
    .select()
    .from(twoFactors)
    .where(eq(twoFactors.userId, userId))
    .limit(1);

  if (!factorRow) {
    return {
      ok: false,
      httpStatus: 400,
      code: "400_TOTP_NOT_CONFIGURED",
      message: "Two-factor authenticator app is not enrolled for this account.",
    };
  }

  if (factorRow.lockedUntil && factorRow.lockedUntil.getTime() > nowMs) {
    return {
      ok: false,
      httpStatus: 429,
      code: "429_ACCOUNT_TEMPORARILY_LOCKED",
      message:
        "Too many failed verification attempts. Wait before trying another authenticator code.",
    };
  }

  const secretKey = resolveRuntimeAuthSecret();
  const keyBytes = await decryptTotpKeyBytes(factorRow.secret, secretKey);
  const { matchedStep } = findMatchingTotpStep(keyBytes, normalizedCode, nowMs);

  if (matchedStep === null) {
    return {
      ok: false,
      httpStatus: 401,
      code: "401_INVALID_TOTP_CODE",
      message:
        "Invalid authenticator code. Check your authenticator app clock and try again.",
    };
  }

  if (
    factorRow.tfaLastUsedStep !== null &&
    matchedStep <= factorRow.tfaLastUsedStep
  ) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_TOTP_CODE_ALREADY_USED",
      message:
        "This 30-second authenticator code has already been used. Wait for the next code and try again.",
    };
  }

  const committed = await db.transaction(async (tx) => {
    const [updatedFactor] = await tx
      .update(twoFactors)
      .set({
        tfaLastUsedStep: matchedStep,
        verified: true,
        failedVerificationCount: 0,
        lockedUntil: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(twoFactors.id, factorRow.id),
          or(
            isNull(twoFactors.tfaLastUsedStep),
            lt(twoFactors.tfaLastUsedStep, matchedStep)
          )
        )
      )
      .returning({ id: twoFactors.id });

    if (!updatedFactor) {
      return false;
    }

    if (options?.sessionToken) {
      await tx
        .update(sessions)
        .set({
          sesAalLevel: "AAL2",
          sesLastActiveAt: now,
          ...(options.refreshSessionFreshness ? { createdAt: now } : {}),
          updatedAt: now,
        })
        .where(
          and(
            eq(sessions.token, options.sessionToken),
            eq(sessions.userId, userId)
          )
        );
    } else {
      const [latestSession] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, userId))
        .orderBy(desc(sessions.createdAt))
        .limit(1);

      if (latestSession) {
        await tx
          .update(sessions)
          .set({
            sesAalLevel: "AAL2",
            sesLastActiveAt: now,
            ...(options?.refreshSessionFreshness ? { createdAt: now } : {}),
            updatedAt: now,
          })
          .where(eq(sessions.id, latestSession.id));
      }
    }

    return true;
  });

  if (!committed) {
    return {
      ok: false,
      httpStatus: 409,
      code: "409_TOTP_CODE_ALREADY_USED",
      message:
        "This 30-second authenticator code has already been used. Wait for the next code and try again.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    step: matchedStep,
    aalLevel: "AAL2",
    message:
      "Authenticator code verified and recorded as single-use. Session promoted to AAL2.",
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function isErrorLike(value: unknown): boolean {
  return value instanceof Error || value instanceof APIError;
}

function createAuthInstance() {
  const baseURL = resolveAppBaseUrl();
  const secret = resolveRuntimeAuthSecret();
  const rpID = new URL(baseURL).hostname;
  const requireEmailVerification = shouldRequireEmailVerification();

  return betterAuth({
    appName: "Loombrace",
    baseURL,
    secret,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: authSchema,
      usePlural: true,
    }),
    advanced: {
      database: {
        generateId: "uuid",
      },
    },
    user: {
      additionalFields: {
        usrIsPlatformSuperadmin: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: SESSION_ABSOLUTE_MAX_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      freshAge: SESSION_FRESH_AGE_SECONDS,
      additionalFields: {
        sesActiveOrgId: {
          type: "string",
          required: false,
          input: false,
        },
        sesLastActiveAt: {
          type: "date",
          required: false,
          defaultValue: () => new Date(),
          input: false,
        },
        sesAalLevel: {
          type: "string",
          required: false,
          defaultValue: "AAL1",
          input: false,
        },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
      },
    },
    emailVerification: {
      sendOnSignUp: false,
      sendVerificationEmail: async ({ user, url }) => {
        logConsoleAuthEmail("email_verification", user.email, url);
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH_WITH_MFA,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      requireEmailVerification,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        // ASVS V6.4.3: password reset never clears or disables enrolled MFA.
        logConsoleAuthEmail("password_reset", user.email, url);
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = asRecord(ctx.body);

        // 0. Enterprise SSO-Only enforcement with ORG_OWNER / break-glass / Superadmin exemption
        if (ctx.path === "/sign-in/email") {
          const rawEmail =
            typeof body?.email === "string"
              ? body.email.trim().toLowerCase()
              : "";
          const atIdx = rawEmail.lastIndexOf("@");
          if (atIdx > 0) {
            const domain = rawEmail.slice(atIdx + 1);
            const enforcement = await withPreTenantLookupContext(async (tx) => {
              const enforcedRows = await tx
                .select({
                  idpOrgId: identityProviders.idpOrgId,
                  idpDisplayName: identityProviders.idpDisplayName,
                })
                .from(organizationDomains)
                .innerJoin(
                  identityProviders,
                  eq(identityProviders.idpDmnId, organizationDomains.dmnId)
                )
                .where(
                  and(
                    eq(organizationDomains.dmnHostname, domain),
                    eq(organizationDomains.dmnIsVerified, true),
                    eq(identityProviders.idpStatus, "ACTIVE"),
                    eq(identityProviders.idpEnforceSsoOnly, true)
                  )
                )
                .limit(1);

              const matched = enforcedRows[0];
              if (!matched) {
                return { enforced: false as const, exempt: true as const };
              }

              const [userRow] = await tx
                .select({
                  id: users.id,
                  usrIsPlatformSuperadmin: users.usrIsPlatformSuperadmin,
                })
                .from(users)
                .where(eq(users.email, rawEmail))
                .limit(1);

              if (userRow?.usrIsPlatformSuperadmin) {
                return { enforced: true as const, exempt: true as const };
              }

              if (userRow) {
                const [memRow] = await tx
                  .select({
                    memBaseAccessLevel:
                      organizationMemberships.memBaseAccessLevel,
                    memStatus: organizationMemberships.memStatus,
                    memIsBreakGlass: organizationMemberships.memIsBreakGlass,
                  })
                  .from(organizationMemberships)
                  .where(
                    and(
                      eq(organizationMemberships.memOrgId, matched.idpOrgId),
                      eq(organizationMemberships.memUsrId, userRow.id)
                    )
                  )
                  .limit(1);

                if (
                  memRow &&
                  memRow.memStatus === "ACTIVE" &&
                  (memRow.memBaseAccessLevel === "ORG_OWNER" ||
                    memRow.memIsBreakGlass)
                ) {
                  return { enforced: true as const, exempt: true as const };
                }
              }

              return {
                enforced: true as const,
                exempt: false as const,
                displayName: matched.idpDisplayName,
              };
            });

            if (enforcement.enforced && !enforcement.exempt) {
              throw new APIError("FORBIDDEN", {
                code: "403_SSO_REQUIRED",
                message: `Enterprise SSO (${enforcement.displayName}) is enforced for this corporate domain. Use "Continue with Enterprise SSO" on /login.`,
              });
            }
          }
          return;
        }

        // 1. Self-serve signup: enforce individual accountability + NIST SP 800-63B-4
        if (ctx.path === "/sign-up/email") {
          const rawEmail = typeof body?.email === "string" ? body.email : "";
          const rawPassword =
            typeof body?.password === "string" ? body.password : "";

          if (isSharedMailboxEmail(rawEmail)) {
            throw new APIError("UNPROCESSABLE_ENTITY", {
              code: "422_SHARED_MAILBOX_BLOCKED",
              message:
                "Shared or role-based mailboxes cannot own an accountable Loombrace account. Use your individual work email.",
            });
          }

          // Owner signup enforces mandatory AAL2 MFA enrollment immediately on /mfa-verify
          const passwordEval = validatePassword(rawPassword, {
            requiresMfa: true,
          });
          if (!passwordEval.valid) {
            throw new APIError("UNPROCESSABLE_ENTITY", {
              code: passwordEval.isBreached
                ? "422_BREACHED_PASSWORD"
                : "422_PASSWORD_POLICY_FAILED",
              message:
                passwordEval.errors[0] ??
                "Password does not meet NIST SP 800-63B-4 requirements.",
            });
          }
          return;
        }

        // 2. Email change: block shared/role inboxes
        if (ctx.path === "/change-email") {
          const newEmail =
            typeof body?.newEmail === "string" ? body.newEmail : "";
          if (isSharedMailboxEmail(newEmail)) {
            throw new APIError("UNPROCESSABLE_ENTITY", {
              code: "422_SHARED_MAILBOX_BLOCKED",
              message:
                "Shared or role-based mailboxes cannot be assigned to an accountable user account.",
            });
          }
          return;
        }

        // 3. Password change / reset: enforce NIST >=15 single-factor vs >=8 with MFA
        if (
          ctx.path === "/change-password" ||
          ctx.path === "/reset-password"
        ) {
          const newPassword =
            typeof body?.newPassword === "string" ? body.newPassword : "";
          let requiresMfa = false;

          if (ctx.path === "/change-password") {
            const sessionToken = await ctx.getSignedCookie(
              ctx.context.authCookies.sessionToken.name,
              ctx.context.secret
            );
            if (sessionToken) {
              const found =
                await ctx.context.internalAdapter.findSession(sessionToken);
              requiresMfa = Boolean(
                (found?.user as Record<string, unknown> | undefined)
                  ?.twoFactorEnabled
              );
            }
          } else {
            const query = asRecord(ctx.query);
            const resetToken =
              (typeof body?.token === "string" && body.token) ||
              (typeof query?.token === "string" && query.token) ||
              "";
            if (resetToken) {
              const verification =
                await ctx.context.internalAdapter.findVerificationValue(
                  `reset-password:${resetToken}`
                );
              if (verification?.value) {
                const [targetUser] = await db
                  .select({ twoFactorEnabled: users.twoFactorEnabled })
                  .from(users)
                  .where(eq(users.id, verification.value))
                  .limit(1);
                requiresMfa = Boolean(targetUser?.twoFactorEnabled);
              }
            }
          }

          const passwordEval = validatePassword(newPassword, { requiresMfa });
          if (!passwordEval.valid) {
            throw new APIError("UNPROCESSABLE_ENTITY", {
              code: passwordEval.isBreached
                ? "422_BREACHED_PASSWORD"
                : "422_PASSWORD_POLICY_FAILED",
              message:
                passwordEval.errors[0] ??
                "Password does not meet NIST SP 800-63B-4 requirements.",
            });
          }
          return;
        }

        // 4. ASVS V6.5.5 Pre-check: reject replayed 30-second TOTP codes before session creation
        if (ctx.path === "/two-factor/verify-totp") {
          const rawCode = typeof body?.code === "string" ? body.code : "";
          const normalizedCode = rawCode.replace(/\s+/g, "");
          if (!SIX_DIGIT_TOTP_PATTERN.test(normalizedCode)) {
            return;
          }

          let targetUserId: string | null = null;
          const sessionToken = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret
          );
          if (sessionToken) {
            const active =
              await ctx.context.internalAdapter.findSession(sessionToken);
            targetUserId = active?.user.id ?? null;
          }

          if (!targetUserId) {
            const twoFactorCookie = ctx.context.createAuthCookie(
              TWO_FACTOR_COOKIE_NAME
            );
            const challengeId = await ctx.getSignedCookie(
              twoFactorCookie.name,
              ctx.context.secret
            );
            if (challengeId) {
              const verification =
                await ctx.context.internalAdapter.findVerificationValue(
                  challengeId
                );
              targetUserId = verification?.value ?? null;
            }
          }

          if (!targetUserId) {
            return;
          }

          const [factorRow] = await db
            .select()
            .from(twoFactors)
            .where(eq(twoFactors.userId, targetUserId))
            .limit(1);

          if (!factorRow || factorRow.tfaLastUsedStep === null) {
            return;
          }

          const keyBytes = await decryptTotpKeyBytes(
            factorRow.secret,
            ctx.context.secret
          );
          const { matchedStep } = findMatchingTotpStep(
            keyBytes,
            normalizedCode
          );

          if (
            matchedStep !== null &&
            matchedStep <= factorRow.tfaLastUsedStep
          ) {
            throw new APIError("CONFLICT", {
              code: "409_TOTP_CODE_ALREADY_USED",
              message:
                "This 30-second authenticator code has already been used. Wait for the next code and try again.",
            });
          }
        }
      }),

      after: createAuthMiddleware(async (ctx) => {
        const returned = ctx.context.returned;
        if (isErrorLike(returned)) {
          return;
        }

        const returnedObj = asRecord(returned);
        const now = new Date();

        // 1. After TOTP verification: atomically commit tfa_last_used_step & promote session to AAL2
        if (ctx.path === "/two-factor/verify-totp") {
          const token =
            typeof returnedObj?.token === "string" ? returnedObj.token : null;
          const userObj = asRecord(returnedObj?.user);
          const userId =
            typeof userObj?.id === "string" ? userObj.id : null;
          const body = asRecord(ctx.body);
          const normalizedCode =
            typeof body?.code === "string"
              ? body.code.replace(/\s+/g, "")
              : "";

          if (!userId || !token) {
            return;
          }

          const [factorRow] = await db
            .select()
            .from(twoFactors)
            .where(eq(twoFactors.userId, userId))
            .limit(1);

          if (!factorRow) {
            return;
          }

          const keyBytes = await decryptTotpKeyBytes(
            factorRow.secret,
            ctx.context.secret
          );
          const { currentStep, matchedStep } = findMatchingTotpStep(
            keyBytes,
            normalizedCode
          );
          const stepToRecord = matchedStep ?? currentStep;

          const [committed] = await db
            .update(twoFactors)
            .set({
              tfaLastUsedStep: stepToRecord,
              updatedAt: now,
            })
            .where(
              and(
                eq(twoFactors.id, factorRow.id),
                or(
                  isNull(twoFactors.tfaLastUsedStep),
                  lt(twoFactors.tfaLastUsedStep, stepToRecord)
                )
              )
            )
            .returning({ id: twoFactors.id });

          if (!committed) {
            // Concurrent replay race detected: revoke newly issued session immediately
            await db.delete(sessions).where(eq(sessions.token, token));
            throw new APIError("CONFLICT", {
              code: "409_TOTP_CODE_ALREADY_USED",
              message:
                "This 30-second authenticator code has already been used. Wait for the next code and try again.",
            });
          }

          await db
            .update(sessions)
            .set({
              sesAalLevel: "AAL2",
              sesLastActiveAt: now,
              updatedAt: now,
            })
            .where(and(eq(sessions.token, token), eq(sessions.userId, userId)));
          return;
        }

        // 2. After Backup Code verification: promote session to AAL2
        if (ctx.path === "/two-factor/verify-backup-code") {
          const token =
            typeof returnedObj?.token === "string" ? returnedObj.token : null;
          const userObj = asRecord(returnedObj?.user);
          const userId =
            typeof userObj?.id === "string" ? userObj.id : null;
          if (token && userId) {
            await db
              .update(sessions)
              .set({
                sesAalLevel: "AAL2",
                sesLastActiveAt: now,
                updatedAt: now,
              })
              .where(
                and(eq(sessions.token, token), eq(sessions.userId, userId))
              );
          }
          return;
        }

        // 3. After WebAuthn Passkey authentication or enrollment: promote session to AAL2
        if (
          ctx.path === "/passkey/verify-authentication" ||
          ctx.path === "/passkey/verify-registration"
        ) {
          const returnedSession = asRecord(returnedObj?.session);
          const sessionToken =
            (typeof returnedSession?.token === "string" &&
              returnedSession.token) ||
            ctx.context.session?.session.token ||
            null;
          if (sessionToken) {
            await db
              .update(sessions)
              .set({
                sesAalLevel: "AAL2",
                sesLastActiveAt: now,
                updatedAt: now,
              })
              .where(eq(sessions.token, sessionToken));
          }
          return;
        }

        // 4. Sign-Out hardening: append Clear-Site-Data & no-store headers
        if (ctx.path === "/sign-out") {
          ctx.setHeader("Clear-Site-Data", '"cookies"');
          ctx.setHeader("Cache-Control", "no-store, private");
        }
      }),
    },
    plugins: [
      // Better Auth v1.7.30 with drizzleAdapter({ usePlural: true }) automatically
      // appends "s" to each modelName: "twoFactor" -> "twoFactors", "passkey" -> "passkeys".
      twoFactor({
        issuer: "Loombrace",
        schema: {
          twoFactor: {
            modelName: "twoFactor",
          },
        },
      }),
      passkey({
        rpID,
        rpName: "Loombrace",
        schema: {
          passkey: {
            modelName: "passkey",
          },
        },
      }),
      nextCookies(),
    ],
  });
}

export type LoombraceAuth = ReturnType<typeof createAuthInstance>;

interface GlobalAuthCache {
  __loombraceAuth?: LoombraceAuth;
}

const globalForAuth = globalThis as unknown as GlobalAuthCache;

/**
 * Returns the cached Better Auth v1.x instance, initializing lazily on first
 * runtime call so Next.js static prerendering (`pnpm build` in CI without
 * `DATABASE_URL` or `BETTER_AUTH_SECRET`) never crashes at module load time.
 */
export function getAuth(): LoombraceAuth {
  if (!globalForAuth.__loombraceAuth) {
    globalForAuth.__loombraceAuth = createAuthInstance();
  }
  return globalForAuth.__loombraceAuth;
}

/**
 * Lazy proxy over `getAuth()` supporting `toNextJsHandler(auth)` and
 * `auth.api.getSession({ headers })` without eager build-time instantiation.
 */
export const auth: LoombraceAuth = new Proxy({} as LoombraceAuth, {
  get(_target, prop, receiver) {
    if (prop === "then") {
      return undefined;
    }
    if (prop === Symbol.toStringTag) {
      return "LoombraceAuth";
    }
    const instance = getAuth();
    const value: unknown = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
  has(_target, prop) {
    if (prop === "handler") {
      return true;
    }
    return Reflect.has(getAuth(), prop);
  },
});
