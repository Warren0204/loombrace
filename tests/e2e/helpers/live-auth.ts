import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import AxeBuilder from "@axe-core/playwright";
import { symmetricDecrypt } from "better-auth/crypto";
import {
  expect,
  type ConsoleMessage,
  type Locator,
  type Page,
  type Response,
} from "playwright/test";
import postgres from "postgres";

export const DEV_PASSPHRASE = "loombrace dev test pass";

export const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
] as const;

const TOTP_PERIOD_SECONDS = 30;
const TOTP_DIGITS = 6;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type SeededRoleKey =
  | "owner"
  | "admin"
  | "hrbp"
  | "manager"
  | "employee"
  | "preboarding"
  | "superadmin";

export interface SeededDevAccount {
  readonly key: SeededRoleKey;
  readonly roleLabel: string;
  readonly email: string;
  readonly name: string;
  readonly requiresAal2: boolean;
  readonly expectedGroupCode: string;
  readonly homeRoute: string;
  readonly expectedKind: "TENANT_MEMBER" | "PLATFORM_SUPERADMIN";
}

export const SEEDED_DEV_ACCOUNTS: Record<SeededRoleKey, SeededDevAccount> = {
  owner: {
    key: "owner",
    roleLabel: "ORG_OWNER (Global)",
    email: "elena.reyes@cebuwave.example",
    name: "Elena Reyes",
    requiresAal2: true,
    expectedGroupCode: "ORG_OWNER",
    homeRoute: "/dashboard",
    expectedKind: "TENANT_MEMBER",
  },
  admin: {
    key: "admin",
    roleLabel: "PEOPLE_ADMIN (Global · DPO)",
    email: "camille.soriano@cebuwave.example",
    name: "Camille Soriano",
    requiresAal2: true,
    expectedGroupCode: "PEOPLE_ADMIN",
    homeRoute: "/vault",
    expectedKind: "TENANT_MEMBER",
  },
  hrbp: {
    key: "hrbp",
    roleLabel: "PEOPLE_ADMIN (Scoped · Ops)",
    email: "marco.villanueva@cebuwave.example",
    name: "Marco Villanueva",
    requiresAal2: true,
    expectedGroupCode: "PEOPLE_ADMIN_SCOPED",
    homeRoute: "/vault",
    expectedKind: "TENANT_MEMBER",
  },
  manager: {
    key: "manager",
    roleLabel: "PEOPLE_MANAGER",
    email: "rafael.mendoza@cebuwave.example",
    name: "Rafael Mendoza",
    requiresAal2: false,
    expectedGroupCode: "PEOPLE_MANAGER",
    homeRoute: "/team",
    expectedKind: "TENANT_MEMBER",
  },
  employee: {
    key: "employee",
    roleLabel: "EMPLOYEE",
    email: "bea.navarro@cebuwave.example",
    name: "Bea Navarro",
    requiresAal2: false,
    expectedGroupCode: "EMPLOYEE",
    homeRoute: "/me",
    expectedKind: "TENANT_MEMBER",
  },
  preboarding: {
    key: "preboarding",
    roleLabel: "PRE_BOARDING",
    email: "katrina.morales@personal-mail.example",
    name: "Katrina Morales",
    requiresAal2: false,
    expectedGroupCode: "PRE_BOARDING",
    homeRoute: "/preboarding",
    expectedKind: "TENANT_MEMBER",
  },
  superadmin: {
    key: "superadmin",
    roleLabel: "PLATFORM_SUPERADMIN",
    email: "ops.superadmin@loombrace.example",
    name: "Loombrace Platform Operator",
    requiresAal2: true,
    expectedGroupCode: "PLATFORM_SUPERADMIN",
    homeRoute: "/superadmin",
    expectedKind: "PLATFORM_SUPERADMIN",
  },
};

let envLocalChecked = false;

/**
 * Loads `.env.local` via Node 26 native `process.loadEnvFile` strictly when
 * present on disk so Playwright discovery never fails if `.env.local` is absent.
 * Never logs secrets or connection strings.
 */
export function ensureLocalEnvLoaded(): void {
  if (envLocalChecked) return;
  envLocalChecked = true;
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

function requiresTls(connectionUrl: string): boolean {
  try {
    const parsed = new URL(connectionUrl);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    return (
      sslMode === "require" ||
      sslMode === "verify-ca" ||
      sslMode === "verify-full"
    );
  } catch {
    return /sslmode=(?:require|verify-ca|verify-full)/i.test(connectionUrl);
  }
}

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

function computeTotpCode(keyBytes: Buffer, timeStep: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(timeStep), 0);

  const digest = createHmac("sha1", keyBytes).update(counterBuffer).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binaryCode =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);

  return String(binaryCode % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Computes a fresh single-use 6-digit RFC 6238 TOTP code for a seeded dev AAL2
 * account via the exact same decryption path used by `scripts/db-dev-totp.mjs`.
 *
 * Closes its `max: 1` Postgres connection before waiting for any 30-second
 * replay-guard boundary (`SEC-03`) so Neon connections are never held idle.
 */
export async function computeFreshLiveTotpCode(
  seededEmail: string
): Promise<string> {
  ensureLocalEnvLoaded();

  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  const authSecret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required in .env.local or the environment for live AAL2 E2E tests."
    );
  }
  if (
    !authSecret ||
    authSecret.startsWith("change_me_") ||
    Buffer.byteLength(authSecret, "utf8") < 32
  ) {
    throw new Error(
      "BETTER_AUTH_SECRET (>= 32 bytes) is required for live AAL2 E2E tests."
    );
  }

  const targetEmail = seededEmail.trim().toLowerCase();
  const sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    idle_timeout: 10,
    connect_timeout: 15,
    ssl: requiresTls(databaseUrl) ? "require" : undefined,
    onnotice: () => {},
  });

  let encryptedSecret: string;
  let lastUsedStep: number | null;

  try {
    const rows = await sql<
      Array<{
        tfa_secret: string;
        tfa_last_used_step: string | number | null;
      }>
    >`
      SELECT
        t.tfa_secret,
        t.tfa_last_used_step
      FROM public.users u
      INNER JOIN public.two_factors t ON t.tfa_usr_id = u.usr_id
      WHERE lower(u.usr_email) = ${targetEmail}
      LIMIT 1
    `;

    const row = rows[0];
    if (!row) {
      throw new Error(
        `No enrolled TOTP record found for "${targetEmail}". Run "pnpm db:seed-dev" first.`
      );
    }

    encryptedSecret = row.tfa_secret;
    lastUsedStep =
      row.tfa_last_used_step !== null && row.tfa_last_used_step !== undefined
        ? Number(row.tfa_last_used_step)
        : null;
  } finally {
    await sql.end({ timeout: 5 });
  }

  const decrypted = await symmetricDecrypt({
    key: authSecret,
    data: encryptedSecret,
  });
  const keyBytes = decrypted.startsWith("base32:")
    ? decodeBase32(decrypted.slice(7))
    : Buffer.from(decrypted, "utf8");

  const nowMs = Date.now();
  const currentStep = Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000));
  const secondsRemaining =
    TOTP_PERIOD_SECONDS -
    (Math.floor(nowMs / 1000) % TOTP_PERIOD_SECONDS);

  if (lastUsedStep !== null && currentStep <= lastUsedStep) {
    const nextStepStartMs = (lastUsedStep + 1) * TOTP_PERIOD_SECONDS * 1000;
    const waitMs = Math.max(500, nextStepStartMs - Date.now() + 400);
    await sleep(waitMs);
  } else if (secondsRemaining <= 3) {
    await sleep((secondsRemaining + 1) * 1000);
  }

  const activeStep = Math.floor(Date.now() / (TOTP_PERIOD_SECONDS * 1000));
  return computeTotpCode(keyBytes, activeStep);
}

export interface SessionContextSummary {
  readonly authenticated: boolean;
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly twoFactorEnabled: boolean;
    readonly isPlatformSuperadmin: boolean;
  };
  readonly session: {
    readonly aalLevel: string;
    readonly isAal2: boolean;
    readonly requiresAal2: boolean;
  };
  readonly role: {
    readonly kind: string;
    readonly baseAccessLevel: string;
    readonly groupCode: string;
    readonly isDpo: boolean;
    readonly isOwner: boolean;
    readonly isGlobalScope: boolean;
    readonly isOuScopedHr: boolean;
  };
  readonly organization: {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
  } | null;
  readonly homeRoute: string;
}

/**
 * Authenticates a seeded dev account through the real Loombrace browser UI:
 * `/login` -> email + passphrase -> `/mfa-verify` 6-digit TOTP (for AAL2 roles)
 * -> authorized `homeRoute`, and asserts `/api/auth/session-context` parity.
 */
export async function signInViaBrowserUi(
  page: Page,
  roleKey: SeededRoleKey
): Promise<SessionContextSummary> {
  const account = SEEDED_DEV_ACCOUNTS[roleKey];

  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#login-email")).toBeVisible();

  await page.locator("#login-email").fill(account.email);
  await page.locator("#login-password").fill(DEV_PASSPHRASE);

  // Better Auth enforces production rate limiting on /api/auth/sign-in/email
  // (3 req / 10s per IP). Handle HTTP 429 cleanly by honoring Retry-After
  // without weakening production auth rate limits.
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const signInResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/sign-in/email") &&
        res.request().method() === "POST",
      { timeout: 25_000 }
    );
    await page.getByRole("button", { name: /^Sign In$/i }).click();
    const signInRes = await signInResponsePromise;

    if (signInRes.status() === 429 && attempt < 4) {
      const retryAfterRaw =
        signInRes.headers()["x-retry-after"] ??
        signInRes.headers()["retry-after"] ??
        "11";
      const retryAfterSec = Math.max(
        1,
        Math.min(30, Number.parseInt(retryAfterRaw, 10) || 11)
      );
      await sleep((retryAfterSec + 1) * 1000);
      continue;
    }

    expect(
      signInRes.status(),
      `Expected HTTP 200 from POST /api/auth/sign-in/email for ${account.email}, got ${signInRes.status()}`
    ).toBe(200);
    break;
  }

  if (account.requiresAal2) {
    await page.waitForURL((url) => url.pathname === "/mfa-verify", {
      timeout: 25_000,
    });
    const totpInput = page.locator("#verify-totp-code");
    await expect(totpInput).toBeVisible();

    const code = await computeFreshLiveTotpCode(account.email);
    await totpInput.fill(code);
    await page.getByRole("button", { name: /Verify 6-Digit Code/i }).click();

    await expect(
      page.getByRole("heading", { name: /Identity verified at AAL2/i })
    ).toBeVisible({ timeout: 25_000 });

    const continueLink = page
      .getByRole("main")
      .locator(`a[href="${account.homeRoute}"]`)
      .first();
    await expect(continueLink).toBeVisible();
    await continueLink.click();
  }

  await page.waitForURL((url) => url.pathname === account.homeRoute, {
    timeout: 25_000,
  });
  await expect(page.getByRole("main")).toBeVisible();

  const ctxResponse = await page.request.get("/api/auth/session-context");
  expect(ctxResponse.status()).toBe(200);
  const cacheControl = ctxResponse.headers()["cache-control"] ?? "";
  expect(cacheControl).toContain("no-store");
  expect(cacheControl).toContain("private");

  const sessionContext = (await ctxResponse.json()) as SessionContextSummary;
  expect(sessionContext.authenticated).toBe(true);
  expect(sessionContext.user.email.toLowerCase()).toBe(account.email);
  expect(sessionContext.role.kind).toBe(account.expectedKind);
  expect(sessionContext.role.groupCode).toBe(account.expectedGroupCode);
  expect(sessionContext.session.isAal2).toBe(account.requiresAal2);
  expect(sessionContext.homeRoute).toBe(account.homeRoute);

  return sessionContext;
}

export interface CleanPageTracker {
  readonly assertClean: (contextLabel: string) => void;
  readonly reset: () => void;
  readonly detach: () => void;
}

/**
 * Tracks uncaught `pageerror` exceptions, unexpected HTTP `5xx` responses, and
 * Content Security Policy console violations across a live browser journey
 * (intentionally allowing expected `401`, `403`, and `405` authorization probes).
 */
export function assertCleanPage(page: Page): CleanPageTracker {
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];
  const cspViolations: string[] = [];

  const handlePageError = (err: Error) => {
    pageErrors.push(err.message || String(err));
  };

  const handleResponse = (response: Response) => {
    const status = response.status();
    if (status >= 500) {
      serverErrors.push(`${status} ${response.request().method()} ${response.url()}`);
    }
  };

  const handleConsole = (msg: ConsoleMessage) => {
    const type = msg.type();
    if (type !== "error" && type !== "warning") {
      return;
    }
    const text = msg.text();
    if (
      /content security policy|violates the following content security policy|refused to (load|execute|connect|frame|apply inline)/i.test(
        text
      )
    ) {
      cspViolations.push(`[${type}] ${text}`);
    }
  };

  page.on("pageerror", handlePageError);
  page.on("response", handleResponse);
  page.on("console", handleConsole);

  return {
    assertClean(contextLabel: string) {
      expect(
        pageErrors,
        `Uncaught pageerror(s) during ${contextLabel}:\n${pageErrors.join("\n")}`
      ).toEqual([]);
      expect(
        serverErrors,
        `Unexpected 5xx response(s) during ${contextLabel}:\n${serverErrors.join("\n")}`
      ).toEqual([]);
      expect(
        cspViolations,
        `Content-Security-Policy violation(s) during ${contextLabel}:\n${cspViolations.join("\n")}`
      ).toEqual([]);
    },
    reset() {
      pageErrors.length = 0;
      serverErrors.length = 0;
      cspViolations.length = 0;
    },
    detach() {
      page.off("pageerror", handlePageError);
      page.off("response", handleResponse);
      page.off("console", handleConsole);
    },
  };
}

/**
 * Asserts OWASP ASVS 5.0 L2 global HTTP security headers emitted by `next.config.ts`
 * on live page and API responses.
 */
export function assertSecurityHeaders(
  headers: Record<string, string>,
  contextLabel: string
): void {
  const csp = headers["content-security-policy"] ?? "";
  expect(csp, `Missing Content-Security-Policy on ${contextLabel}`).toContain(
    "default-src 'self'"
  );
  expect(csp, `CSP missing frame-ancestors 'none' on ${contextLabel}`).toContain(
    "frame-ancestors 'none'"
  );
  expect(csp, `CSP missing object-src 'none' on ${contextLabel}`).toContain(
    "object-src 'none'"
  );
  expect(csp, `CSP missing frame-src 'self' blob: on ${contextLabel}`).toContain(
    "frame-src 'self' blob:"
  );
  expect(csp, `CSP missing img-src 'self' data: blob: on ${contextLabel}`).toContain(
    "img-src 'self' data: blob:"
  );
  expect(csp, `CSP missing R2 connect-src on ${contextLabel}`).toContain(
    "https://*.r2.cloudflarestorage.com"
  );
  expect(csp, `CSP missing Ably REST connect-src on ${contextLabel}`).toContain(
    "https://rest.ably.io"
  );
  expect(csp, `CSP missing Ably WSS connect-src on ${contextLabel}`).toContain(
    "wss://realtime.ably.io"
  );

  expect(
    headers["x-content-type-options"],
    `Invalid X-Content-Type-Options on ${contextLabel}`
  ).toBe("nosniff");
  expect(
    headers["referrer-policy"],
    `Invalid Referrer-Policy on ${contextLabel}`
  ).toBe("no-referrer");
  expect(
    headers["x-frame-options"],
    `Invalid X-Frame-Options on ${contextLabel}`
  ).toBe("DENY");
  expect(
    headers["permissions-policy"] ?? "",
    `Invalid Permissions-Policy on ${contextLabel}`
  ).toContain("camera=()");
  expect(
    headers["permissions-policy"] ?? "",
    `Permissions-Policy missing browsing-topics=() on ${contextLabel}`
  ).toContain("browsing-topics=()");
  expect(
    headers["cross-origin-opener-policy"],
    `Invalid Cross-Origin-Opener-Policy on ${contextLabel}`
  ).toBe("same-origin");
  expect(
    headers["x-powered-by"],
    `X-Powered-By header must be disabled on ${contextLabel}`
  ).toBeUndefined();
}

/**
 * Runs `@axe-core/playwright` with full WCAG 2.2 AA tags and asserts zero
 * critical and zero serious accessibility violations.
 */
export async function assertZeroAxeViolations(
  page: Page,
  contextLabel: string,
  options?: { readonly disabledRules?: readonly string[] }
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags([...WCAG_TAGS]);
  if (options?.disabledRules && options.disabledRules.length > 0) {
    builder = builder.disableRules([...options.disabledRules]);
  }
  const scan = await builder.analyze();

  const severeViolations = scan.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious"
  );

  expect(
    severeViolations,
    `WCAG 2.2 AA critical/serious violations on ${contextLabel}:\n${JSON.stringify(
      severeViolations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map((n) => ({
          target: n.target,
          failureSummary: n.failureSummary,
        })),
      })),
      null,
      2
    )}`
  ).toEqual([]);
}

/**
 * Asserts WCAG 3.2.6 Consistent Help placement in the top-right header slot
 * with ergonomic `>= 44x44px` target sizing.
 */
export async function assertTopRightHelpSheet(
  page: Page,
  contextLabel: string
): Promise<void> {
  const trigger = page
    .getByRole("banner")
    .getByRole("button", { name: "Open Help and Accessibility Guide" })
    .first();
  await expect(trigger, `HelpSheet trigger missing on ${contextLabel}`).toBeVisible();

  const viewport = page.viewportSize();
  const box = await trigger.boundingBox();
  expect(box, `HelpSheet boundingBox unavailable on ${contextLabel}`).not.toBeNull();
  if (box && viewport) {
    expect(
      box.height,
      `HelpSheet height < 44px on ${contextLabel} (${box.height}px)`
    ).toBeGreaterThanOrEqual(44);
    expect(
      box.width,
      `HelpSheet width < 44px on ${contextLabel} (${box.width}px)`
    ).toBeGreaterThanOrEqual(44);
    expect(
      box.y,
      `HelpSheet not inside top header on ${contextLabel} (y=${box.y})`
    ).toBeLessThan(96);
    expect(
      box.x + box.width,
      `HelpSheet not positioned in top-right header slot on ${contextLabel}`
    ).toBeGreaterThanOrEqual(viewport.width * 0.55);
  }
}

/**
 * Asserts zero unintended horizontal overflow (`scrollWidth <= innerWidth + 1`).
 */
export async function assertNoHorizontalOverflow(
  page: Page,
  contextLabel: string
): Promise<void> {
  const metrics = await page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const offenders: Array<{ tag: string; text: string; right: number }> = [];

    if (scrollWidth > innerWidth + 1) {
      const elements = document.querySelectorAll<HTMLElement>("body *");
      for (const el of elements) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.right > innerWidth + 2) {
          offenders.push({
            tag: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}`,
            text: (el.innerText || el.getAttribute("aria-label") || "")
              .trim()
              .slice(0, 48),
            right: Math.round(rect.right),
          });
          if (offenders.length >= 8) break;
        }
      }
    }

    return { innerWidth, scrollWidth, offenders };
  });

  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${contextLabel}: scrollWidth=${metrics.scrollWidth}px > innerWidth=${metrics.innerWidth}px. Offenders: ${JSON.stringify(metrics.offenders)}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

/**
 * Asserts WCAG 2.5.8 primary mobile touch target sizing (`>= 44x44` CSS px).
 */
export async function assertPrimaryTouchTarget(
  locator: Locator,
  label: string
): Promise<void> {
  await expect(locator, `Primary action not visible: ${label}`).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box, `Primary action boundingBox missing: ${label}`).not.toBeNull();
  if (box) {
    expect(
      box.height,
      `Primary action "${label}" height ${box.height}px < 44px`
    ).toBeGreaterThanOrEqual(44);
    expect(
      box.width,
      `Primary action "${label}" width ${box.width}px < 44px`
    ).toBeGreaterThanOrEqual(44);
  }
}

/**
 * Asserts `SEC-15` zero browser storage persistence (`localStorage` & `sessionStorage`).
 */
export async function assertZeroBrowserStorage(
  page: Page,
  contextLabel: string
): Promise<void> {
  const counts = await page.evaluate(() => ({
    localStorageLength: window.localStorage.length,
    sessionStorageLength: window.sessionStorage.length,
  }));
  expect(
    counts.localStorageLength,
    `localStorage must stay empty on ${contextLabel}`
  ).toBe(0);
  expect(
    counts.sessionStorageLength,
    `sessionStorage must stay empty on ${contextLabel}`
  ).toBe(0);
}
