import { expect, test } from "playwright/test";
import {
  assertCleanPage,
  assertNoHorizontalOverflow,
  assertPrimaryTouchTarget,
  assertSecurityHeaders,
  assertTopRightHelpSheet,
  assertZeroAxeViolations,
  assertZeroBrowserStorage,
  signInViaBrowserUi,
} from "./helpers/live-auth";

const MOBILE_VIEWPORT = { width: 375, height: 812 } as const;

function assertNoStorePrivate(
  headers: Record<string, string>,
  endpointLabel: string
): void {
  const cacheControl = headers["cache-control"] ?? "";
  expect(
    cacheControl,
    `Expected Cache-Control to contain "no-store" on ${endpointLabel}, got "${cacheControl}"`
  ).toContain("no-store");
  expect(
    cacheControl,
    `Expected Cache-Control to contain "private" on ${endpointLabel}, got "${cacheControl}"`
  ).toContain("private");
}

test.describe("375px Mobile Ergonomics, WCAG 2.2 AA & Live SEC-15 Verification", () => {
  // =========================================================================
  // 1. Public & Auth Routes at 375x812 (/, /login, /signup)
  // =========================================================================
  test("375px mobile public & auth routes (/, /login, /signup) have zero overflow, >=44px primary targets, and zero axe violations", async ({
    page,
  }) => {
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    // `/` Marketing Landing
    const homeRes = await page.goto("/", { waitUntil: "domcontentloaded" });
    assertSecurityHeaders(homeRes?.headers() ?? {}, "375px /");
    await expect(page.getByRole("main")).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px /");
    await assertTopRightHelpSheet(page, "375px /");
    await assertPrimaryTouchTarget(
      page.getByRole("banner").getByRole("button", { name: "Open navigation menu" }),
      "375px / mobile menu button"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("link", { name: /Start 7\+7 Free Trial/i }).first(),
      "375px / hero primary CTA"
    );
    await assertZeroAxeViolations(page, "375px /");
    await assertZeroBrowserStorage(page, "375px /");

    // `/login`
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#login-email")).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px /login");
    await assertTopRightHelpSheet(page, "375px /login");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /^Sign In$/i }),
      "375px /login Sign In CTA"
    );
    const ssoToggle = page.getByRole("button", {
      name: /Continue with Enterprise SSO/i,
    });
    await assertPrimaryTouchTarget(
      ssoToggle,
      "375px /login Enterprise SSO toggle"
    );
    await ssoToggle.click();
    await expect(page.locator("#sso-discover-email")).toBeVisible();
    await page.locator("#sso-discover-email").fill("elena.reyes@cebuwave.example");
    const discoverBtn = page.getByRole("button", {
      name: /Find Organization SSO/i,
    });
    await assertPrimaryTouchTarget(
      discoverBtn,
      "375px /login Find Organization SSO CTA"
    );
    await discoverBtn.click();
    await expect(
      page.getByText("CebuWave Entra ID (Staging)").first()
    ).toBeVisible({ timeout: 15_000 });
    await assertNoHorizontalOverflow(page, "375px /login SSO discovery");
    await assertZeroAxeViolations(page, "375px /login");
    await assertZeroBrowserStorage(page, "375px /login");

    // `/signup`
    await page.goto("/signup", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#signup-full-name")).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px /signup");
    await assertTopRightHelpSheet(page, "375px /signup");
    await assertZeroAxeViolations(page, "375px /signup");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Create Owner Account & Set Up MFA/i }),
      "375px /signup Submit CTA"
    );
    await assertZeroBrowserStorage(page, "375px /signup");

    tracker.assertClean("375px public & auth routes");
  });

  // =========================================================================
  // 2. Mobile 375x812 & SEC-15 — EMPLOYEE (/me)
  // =========================================================================
  test("375px mobile & SEC-15 — EMPLOYEE on /me has zero overflow, >=44px Clock/Break targets, zero storage, and no-store API headers", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "employee");
    await expect(
      page.getByRole("heading", { name: /My Daily Workspace/i })
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "375px EMPLOYEE /me");
    await assertTopRightHelpSheet(page, "375px EMPLOYEE /me");
    await assertZeroAxeViolations(page, "375px EMPLOYEE /me");
    await assertPrimaryTouchTarget(
      page
        .getByRole("banner")
        .getByRole("button", { name: "Open workspace navigation menu" }),
      "375px /me mobile drawer toggle"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /^Ask Handbook$/i }),
      "375px /me Ask Handbook CTA"
    );

    // Primary Clock / Break operational buttons must be >= 44x44px
    for (const btnPattern of [
      /^Clock In$/i,
      /Start .* Paid Break/i,
      /Start .* Meal/i,
      /^Back to Work$/i,
      /^Clock Out$/i,
    ] as const) {
      await assertPrimaryTouchTarget(
        page.getByRole("button", { name: btnPattern }),
        `375px /me ${btnPattern.source}`
      );
    }

    // Leave & Time Off tab at 375px mobile width (>=44x44px Request Leave CTA, zero overflow, zero axe)
    await page.getByRole("tab", { name: /Leave & Time Off/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Leave Balances/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px EMPLOYEE /me leave tab");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Request Leave/i }),
      "375px /me Request Leave CTA"
    );
    await assertZeroAxeViolations(page, "375px EMPLOYEE /me leave tab");

    // Payslips tab at 375px mobile width (>=44x44px View Payslip PDF CTA, zero overflow, zero axe)
    await page.getByRole("tab", { name: /^Payslips$/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Finalized Payslips/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px EMPLOYEE /me payslips tab");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /View Payslip PDF/i }).first(),
      "375px /me View Payslip PDF CTA"
    );
    await assertZeroAxeViolations(page, "375px EMPLOYEE /me payslips tab");

    // Performance tab at 375px mobile width (>=44x44px View Review PDF & Ack CTAs, zero overflow, zero axe)
    await page.getByRole("tab", { name: /^Performance$/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Performance Reviews/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px EMPLOYEE /me performance tab");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /View Review PDF/i }).first(),
      "375px /me View Review PDF CTA"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Acknowledge \(RA 8792\)/i }).first(),
      "375px /me Acknowledge RA 8792 CTA"
    );
    await assertZeroAxeViolations(page, "375px EMPLOYEE /me performance tab");

    // Assets & Exit tab at 375px mobile width
    await page.getByRole("tab", { name: /Assets & Exit/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Assigned IT Assets/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px EMPLOYEE /me assets tab");
    await assertZeroAxeViolations(page, "375px EMPLOYEE /me assets tab");

    await assertZeroBrowserStorage(page, "375px EMPLOYEE /me");

    // SEC-15 Cache-Control headers on live authenticated workspace endpoints
    for (const endpoint of [
      "/api/auth/session-context",
      "/api/workspace/state",
      "/api/workspace/presence",
      "/api/workspace/leave/state",
      "/api/workspace/payroll/my-payslips",
      "/api/workspace/performance/state?view=me",
      "/api/workspace/offboarding/state?view=me",
    ] as const) {
      const res = await page.request.get(endpoint);
      expect(res.status()).toBe(200);
      assertNoStorePrivate(res.headers(), `EMPLOYEE ${endpoint}`);
      assertSecurityHeaders(res.headers(), `EMPLOYEE ${endpoint}`);
    }

    tracker.assertClean("375px EMPLOYEE /me");
  });

  // =========================================================================
  // 3. Mobile 375x812 — PEOPLE_MANAGER (/team)
  // =========================================================================
  test("375px mobile — PEOPLE_MANAGER on /team has zero overflow, >=44px drawer/help targets, and zero axe violations", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "manager");
    await expect(
      page.getByRole("heading", { name: /Team Floor Operations/i })
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "375px PEOPLE_MANAGER /team");
    await assertTopRightHelpSheet(page, "375px PEOPLE_MANAGER /team");
    await assertPrimaryTouchTarget(
      page
        .getByRole("banner")
        .getByRole("button", { name: "Open workspace navigation menu" }),
      "375px /team mobile drawer toggle"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /^Ask Handbook$/i }),
      "375px /team Ask Handbook CTA"
    );
    await assertZeroAxeViolations(page, "375px PEOPLE_MANAGER /team");

    await page.getByRole("tab", { name: /^Offboarding$/i }).click();
    await expect(
      page.getByRole("heading", { name: /Reporting-Tree Offboarding Handovers/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px PEOPLE_MANAGER /team offboarding");
    await assertZeroAxeViolations(page, "375px PEOPLE_MANAGER /team offboarding");

    await assertZeroBrowserStorage(page, "375px PEOPLE_MANAGER /team");

    tracker.assertClean("375px PEOPLE_MANAGER /team");
  });

  // =========================================================================
  // 4. Mobile 375x812 & SEC-15 — PRE_BOARDING (/preboarding)
  // =========================================================================
  test("375px mobile & SEC-15 — PRE_BOARDING on /preboarding has zero overflow, >=44px Upload/Sign targets, and zero storage", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "preboarding");
    await expect(
      page.getByRole("heading", { name: /Welcome, Katrina Morales/i })
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "375px PRE_BOARDING Profile");
    await assertTopRightHelpSheet(page, "375px PRE_BOARDING");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Save Single-Entry Profile/i }),
      "375px /preboarding Save Profile CTA"
    );
    await assertZeroAxeViolations(page, "375px PRE_BOARDING Profile");

    // Tab 2 Checklist — Upload/Resubmit primary touch target
    await page.getByRole("tab", { name: /2\.\s*201 Checklist/i }).click();
    await assertNoHorizontalOverflow(page, "375px PRE_BOARDING Checklist");
    await assertPrimaryTouchTarget(
      page
        .getByRole("button", { name: /Resubmit Document|Upload/i })
        .first(),
      "375px /preboarding Upload/Resubmit CTA"
    );
    await assertZeroAxeViolations(page, "375px PRE_BOARDING Checklist");

    // Tab 3 Day-1 E-Sign — Review & Sign primary touch target
    await page.getByRole("tab", { name: /3\.\s*Day-1 E-Sign/i }).click();
    await assertNoHorizontalOverflow(page, "375px PRE_BOARDING E-Sign");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Review & Sign/i }).first(),
      "375px /preboarding Review & Sign CTA"
    );
    await assertZeroAxeViolations(page, "375px PRE_BOARDING E-Sign");

    await assertZeroBrowserStorage(page, "375px PRE_BOARDING");

    const ctxRes = await page.request.get("/api/auth/session-context");
    expect(ctxRes.status()).toBe(200);
    assertNoStorePrivate(ctxRes.headers(), "PRE_BOARDING /api/auth/session-context");

    const preStateRes = await page.request.get("/api/preboarding/me/state");
    expect(preStateRes.status()).toBe(200);
    assertNoStorePrivate(preStateRes.headers(), "PRE_BOARDING /api/preboarding/me/state");

    tracker.assertClean("375px PRE_BOARDING");
  });

  // =========================================================================
  // 5. Mobile 375x812 & SEC-15 Sign-Out — ORG_OWNER (/vault + Clear-Site-Data)
  // =========================================================================
  test("375px mobile & SEC-15 — ORG_OWNER on /vault passes overflow/axe/headers and real Sign Out emits Clear-Site-Data & blocks /dashboard", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "owner");
    await page.goto("/vault", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Government 201 Vault/i })
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "375px ORG_OWNER /vault");
    await assertTopRightHelpSheet(page, "375px ORG_OWNER /vault");

    const drawerTrigger = page
      .getByRole("banner")
      .getByRole("button", { name: "Open workspace navigation menu" });
    await assertPrimaryTouchTarget(
      drawerTrigger,
      "375px /vault mobile drawer toggle"
    );
    await assertZeroAxeViolations(page, "375px ORG_OWNER /vault");

    // /governance Enterprise SSO & SCIM tab at 375px mobile width (>=44x44px primary buttons, zero overflow, zero axe)
    await page.goto("/governance", { waitUntil: "domcontentloaded" });
    const ssoTab = page.getByRole("tab", { name: /Enterprise SSO & SCIM/i });
    await assertPrimaryTouchTarget(ssoTab, "375px /governance SSO tab");
    await ssoTab.click();
    await expect(
      page.getByRole("heading", { name: /Identity Providers/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "375px ORG_OWNER /governance Enterprise SSO & SCIM"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Add Identity Provider/i }),
      "375px /governance Add Identity Provider CTA"
    );
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Generate SCIM Token/i }),
      "375px /governance Generate SCIM Token CTA"
    );
    await assertZeroAxeViolations(
      page,
      "375px ORG_OWNER /governance Enterprise SSO & SCIM"
    );

    // /offboarding at 375px mobile width (>=44x44px primary buttons, zero overflow, zero axe)
    await page.goto("/offboarding", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Offboarding & IT Assets/i })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "375px ORG_OWNER /offboarding");
    await assertPrimaryTouchTarget(
      page.getByRole("button", { name: /Initiate Offboarding/i }),
      "375px /offboarding Initiate Offboarding CTA"
    );
    await assertZeroAxeViolations(page, "375px ORG_OWNER /offboarding");

    // /compliance AI Governance PIA tab at 375px mobile width (>=44x44px primary CTA, zero overflow, zero axe)
    await page.goto("/compliance", { waitUntil: "domcontentloaded" });
    const aiGovTab = page.getByRole("tab", {
      name: /DBNMS \/ ASIR & AI Governance/i,
    });
    await assertPrimaryTouchTarget(aiGovTab, "375px /compliance AI Governance tab");
    await aiGovTab.click();
    await expect(
      page.getByRole("heading", {
        name: /Optional AI Features & NPC Circular No\. 2026-01 PIA Governance/i,
      })
    ).toBeVisible();
    await assertNoHorizontalOverflow(
      page,
      "375px ORG_OWNER /compliance AI Governance"
    );
    await expect(
      page.getByText(/Compliance Guardrail Explainer/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Probation & Attendance Anomaly Digests/i).first()
    ).toBeVisible();
    await expect(page.locator("#ai-pia-scope-ocr")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-explainer")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-digest")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-handbook")).not.toBeChecked();
    await assertPrimaryTouchTarget(
      page.getByRole("button", {
        name: /Record PIA & Enable Selected AI Scopes/i,
      }),
      "375px /compliance Record PIA CTA"
    );
    await assertZeroAxeViolations(
      page,
      "375px ORG_OWNER /compliance AI Governance"
    );

    await assertZeroBrowserStorage(page, "375px ORG_OWNER /vault");

    for (const endpoint of [
      "/api/auth/session-context",
      "/api/workspace/state",
      "/api/workspace/presence",
      "/api/workspace/offboarding/state?view=hr",
      "/api/workspace/ai/governance",
      "/api/workspace/ai/prechecks",
      "/api/workspace/ai/explanations",
      "/api/workspace/ai/digests",
      "/api/workspace/ai/handbook/documents",
    ] as const) {
      const res = await page.request.get(endpoint);
      expect(res.status()).toBe(200);
      assertNoStorePrivate(res.headers(), `ORG_OWNER ${endpoint}`);
      assertSecurityHeaders(res.headers(), `ORG_OWNER ${endpoint}`);
    }

    // Open mobile navigation drawer and click real UI Sign Out
    await drawerTrigger.click();
    const drawerSignOut = page
      .getByRole("dialog")
      .getByRole("button", { name: /^Sign Out$/i });
    await assertPrimaryTouchTarget(
      drawerSignOut,
      "375px /vault drawer Sign Out button"
    );

    const signOutResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/sign-out") &&
        res.request().method() === "POST"
    );
    await drawerSignOut.click();
    const signOutRes = await signOutResponsePromise;

    const signOutHeaders = await signOutRes.allHeaders();
    expect(
      signOutHeaders["clear-site-data"] ?? "",
      "POST /api/auth/sign-out must emit Clear-Site-Data containing cookies"
    ).toContain("cookies");
    assertNoStorePrivate(signOutHeaders, "POST /api/auth/sign-out (ORG_OWNER)");

    await page.waitForURL((url) => url.pathname === "/login", {
      timeout: 20_000,
    });

    // Post sign-out: /api/auth/session-context returns 401 and /dashboard redirects to /login
    const afterCtx = await page.request.get("/api/auth/session-context");
    expect(afterCtx.status()).toBe(401);

    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await page.waitForURL((url) => url.pathname === "/login", {
      timeout: 20_000,
    });

    tracker.assertClean("375px ORG_OWNER /vault & SEC-15 Sign Out");
  });

  // =========================================================================
  // 6. Mobile 375x812 & SEC-15 — PLATFORM_SUPERADMIN (/superadmin + Sign Out)
  // =========================================================================
  test("375px mobile & SEC-15 — PLATFORM_SUPERADMIN on /superadmin passes overflow/axe/headers and Sign Out emits Clear-Site-Data", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(MOBILE_VIEWPORT);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "superadmin");
    await expect(
      page.getByRole("heading", { name: /Platform Control Plane/i })
    ).toBeVisible();

    await assertNoHorizontalOverflow(page, "375px SUPERADMIN /superadmin");
    await assertTopRightHelpSheet(page, "375px SUPERADMIN /superadmin");
    await assertZeroAxeViolations(page, "375px SUPERADMIN /superadmin");
    await assertZeroBrowserStorage(page, "375px SUPERADMIN /superadmin");

    for (const endpoint of [
      "/api/auth/session-context",
      "/api/superadmin/state",
    ] as const) {
      const res = await page.request.get(endpoint);
      expect(res.status()).toBe(200);
      assertNoStorePrivate(res.headers(), `SUPERADMIN ${endpoint}`);
    }

    const signOutBtn = page
      .getByRole("banner")
      .getByRole("button", { name: /^Sign Out$/i });
    await assertPrimaryTouchTarget(
      signOutBtn,
      "375px /superadmin header Sign Out button"
    );

    const signOutResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/sign-out") &&
        res.request().method() === "POST"
    );
    await signOutBtn.click();
    const signOutRes = await signOutResponsePromise;

    const signOutHeaders = await signOutRes.allHeaders();
    expect(
      signOutHeaders["clear-site-data"] ?? "",
      "POST /api/auth/sign-out must emit Clear-Site-Data containing cookies"
    ).toContain("cookies");
    assertNoStorePrivate(
      signOutHeaders,
      "POST /api/auth/sign-out (PLATFORM_SUPERADMIN)"
    );

    await page.waitForURL((url) => url.pathname === "/login", {
      timeout: 20_000,
    });

    const afterCtx = await page.request.get("/api/auth/session-context");
    expect(afterCtx.status()).toBe(401);

    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await page.waitForURL((url) => url.pathname === "/login", {
      timeout: 20_000,
    });

    tracker.assertClean("375px SUPERADMIN /superadmin & SEC-15 Sign Out");
  });
});
