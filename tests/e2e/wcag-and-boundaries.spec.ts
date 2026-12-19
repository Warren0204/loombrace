import { expect, test } from "playwright/test";
import {
  assertCleanPage,
  assertSecurityHeaders,
  assertTopRightHelpSheet,
  assertZeroAxeViolations,
  assertZeroBrowserStorage,
} from "./helpers/live-auth";

const WCAG_ROUTES = [
  "/",
  "/sandbox",
  "/login",
  "/signup",
  "/preboarding",
  "/superadmin",
] as const;

const PROTECTED_WORKSPACE_ROUTES = [
  "/dashboard",
  "/leave",
  "/payroll",
  "/vault",
  "/team",
  "/me",
  "/compliance",
] as const;

const BLOCKED_INTERNAL_WORKSPACE_PATHS = [
  "/dashboard",
  "/roster",
  "/operations",
  "/leave",
  "/payroll",
  "/vault",
  "/governance",
  "/compliance",
  "/team",
  "/me",
  "/onboarding",
  "/probation",
] as const;

const SANDBOX_PERSONA_CHECKS = [
  {
    optionLabel: /Org Owner/i,
    expectedText: "ORG_OWNER",
  },
  {
    optionLabel: /Scoped HRBP/i,
    expectedText: "PEOPLE_ADMIN",
  },
  {
    optionLabel: /People Manager/i,
    expectedText: "PEOPLE_MANAGER",
  },
  {
    optionLabel: /Employee/i,
    expectedText: "EMPLOYEE",
  },
  {
    optionLabel: /Pre-Boarding New Hire/i,
    expectedText: "PRE_BOARDING",
  },
] as const;

test.describe("WCAG 2.2 AA Automated Accessibility Audit (@axe-core/playwright)", () => {
  for (const route of WCAG_ROUTES) {
    test(`${route} has zero critical or serious WCAG 2.2 AA violations and emits OWASP security headers`, async ({
      page,
    }) => {
      const tracker = assertCleanPage(page);
      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBeLessThan(400);
      assertSecurityHeaders(response?.headers() ?? {}, `public ${route}`);
      await expect(page.getByRole("main")).toBeVisible();

      await assertTopRightHelpSheet(page, `public ${route}`);
      await assertZeroAxeViolations(page, `public ${route}`);
      tracker.assertClean(`public ${route}`);
    });
  }
});

test.describe("Protected Workspace Route Redirects (Unauthenticated)", () => {
  for (const route of PROTECTED_WORKSPACE_ROUTES) {
    test(`unauthenticated visit to ${route} redirects cleanly to /login without leaking tenant rows`, async ({
      page,
    }) => {
      const tracker = assertCleanPage(page);
      await page.goto(route, { waitUntil: "domcontentloaded" });

      await page.waitForURL((url) => url.pathname === "/login", {
        timeout: 20_000,
      });
      await expect(
        page.getByRole("heading", { name: /Sign in to Loombrace/i })
      ).toBeVisible();

      const bodyText = await page.locator("body").innerText();
      expect(bodyText).not.toContain("CebuWave Operations Inc.");
      expect(bodyText).not.toContain("Hannah Ocampo");
      expect(bodyText).not.toContain("Bea Navarro");

      await assertZeroBrowserStorage(page, `unauthenticated redirect ${route}`);
      tracker.assertClean(`unauthenticated redirect ${route}`);
    });
  }
});

test.describe("Interactive /sandbox Zero-Login 5-Persona Demo", () => {
  test("/sandbox stays 100% zero-login and interactive across all 5 demo personas", async ({
    page,
  }) => {
    const tracker = assertCleanPage(page);
    await page.goto("/sandbox", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("main")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/sandbox");

    const switcher = page.locator("#workspace-role-switcher");
    await expect(switcher).toBeVisible();

    for (const persona of SANDBOX_PERSONA_CHECKS) {
      await switcher.click();
      const option = page
        .getByRole("option", { name: persona.optionLabel })
        .first();
      await expect(option).toBeVisible();
      await option.click();

      await expect(page.getByRole("main")).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/sandbox");
      await expect(page.getByText(persona.expectedText).first()).toBeVisible();
    }

    await assertZeroBrowserStorage(page, "/sandbox 5 personas");
    await assertZeroAxeViolations(page, "/sandbox after 5-persona walkthrough");
    tracker.assertClean("/sandbox 5 personas");
  });
});

test.describe("SEC-15: Browser Storage Hygiene & Signed-Out Auth Headers", () => {
  test("keeps localStorage and sessionStorage empty across /sandbox and /login", async ({
    page,
  }) => {
    for (const route of ["/sandbox", "/login"] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("main")).toBeVisible();
      await assertZeroBrowserStorage(page, route);
    }
  });

  test("returns 401 and Cache-Control: no-store, private on signed-out GET /api/auth/session-context", async ({
    request,
  }) => {
    const response = await request.get("/api/auth/session-context");
    expect(response.status()).toBe(401);

    const cacheControl = response.headers()["cache-control"] ?? "";
    expect(cacheControl).toContain("no-store");
    expect(cacheControl).toContain("private");

    const body = (await response.json()) as {
      authenticated?: boolean;
      code?: string;
    };
    expect(body.authenticated).toBe(false);
    expect(body.code).toBe("401_UNAUTHENTICATED");
    assertSecurityHeaders(response.headers(), "GET /api/auth/session-context");
  });

  test("serves shallow GET /api/health with security headers and fails closed on unauthenticated ?check=db", async ({
    request,
  }) => {
    const shallowRes = await request.get("/api/health");
    expect(shallowRes.status()).toBe(200);
    assertSecurityHeaders(shallowRes.headers(), "GET /api/health");
    const shallowCache = shallowRes.headers()["cache-control"] ?? "";
    expect(shallowCache).toContain("no-store");
    expect(shallowCache).toContain("private");

    const shallowBody = (await shallowRes.json()) as {
      ok?: boolean;
      status?: string;
      service?: string;
    };
    expect(shallowBody.ok).toBe(true);
    expect(shallowBody.status).toBe("ok");
    expect(shallowBody.service).toBe("loombrace");

    // Unauthenticated deep DB probe must fail closed (401 when CRON_SECRET set, 503 when unset)
    const deepRes = await request.get("/api/health?check=db");
    expect([401, 503]).toContain(deepRes.status());
    assertSecurityHeaders(deepRes.headers(), "GET /api/health?check=db");
    const deepCache = deepRes.headers()["cache-control"] ?? "";
    expect(deepCache).toContain("no-store");
    expect(deepCache).toContain("private");
  });
});

test.describe("SEC-04: Pre-Boarding Portal UI Isolation", () => {
  test("/preboarding renders zero internal workspace nav links and blocks internal route probes with 403_PRE_BOARDING_SANDBOX_ISOLATED", async ({
    page,
  }) => {
    await page.goto("/preboarding", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("main")).toBeVisible();

    const hrefs = await page
      .locator("a[href]")
      .evaluateAll((anchors) =>
        anchors.map((el) => el.getAttribute("href") ?? "")
      );

    for (const forbiddenRoute of BLOCKED_INTERNAL_WORKSPACE_PATHS) {
      expect(
        hrefs.some(
          (href) =>
            href === forbiddenRoute || href.startsWith(`${forbiddenRoute}/`)
        ),
        `Unexpected internal workspace link "${forbiddenRoute}" rendered on /preboarding`
      ).toBe(false);
    }

    // Open Tab 4 ("4. Isolation") and verify blocked internal probes return 403_PRE_BOARDING_SANDBOX_ISOLATED
    await page.getByRole("tab", { name: /4\.\s*Isolation/i }).click();

    for (const probePath of [
      "/dashboard",
      "/api/attendance",
      "/api/directory",
      "/api/org-units",
    ] as const) {
      await page.getByRole("button", { name: probePath, exact: true }).click();
      await expect(
        page.getByText("403_PRE_BOARDING_SANDBOX_ISOLATED").first()
      ).toBeVisible();
    }
  });
});
