import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "playwright/test";

const WCAG_ROUTES = [
  "/",
  "/sandbox",
  "/login",
  "/signup",
  "/preboarding",
  "/superadmin",
] as const;

const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22aa",
] as const;

const BLOCKED_INTERNAL_WORKSPACE_PATHS = [
  "/dashboard",
  "/roster",
  "/operations",
  "/vault",
  "/governance",
  "/compliance",
  "/team",
  "/me",
  "/onboarding",
  "/probation",
] as const;

test.describe("WCAG 2.2 AA Automated Accessibility Audit (@axe-core/playwright)", () => {
  for (const route of WCAG_ROUTES) {
    test(`${route} has zero critical or serious WCAG 2.2 AA violations`, async ({
      page,
    }) => {
      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBeLessThan(400);
      await expect(page.locator("main")).toBeVisible();

      const scan = await new AxeBuilder({ page })
        .withTags([...WCAG_TAGS])
        .analyze();

      const severeViolations = scan.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );

      expect(
        severeViolations,
        `WCAG 2.2 AA severe violations on ${route}:\n${JSON.stringify(
          severeViolations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.map((n) => n.target),
          })),
          null,
          2
        )}`
      ).toEqual([]);
    });
  }
});

test.describe("SEC-15: Browser Storage Hygiene & Signed-Out Auth Headers", () => {
  test("keeps localStorage and sessionStorage empty across /sandbox and /login", async ({
    page,
  }) => {
    for (const route of ["/sandbox", "/login"] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.locator("main")).toBeVisible();

      const storageCounts = await page.evaluate(() => ({
        localStorageLength: window.localStorage.length,
        sessionStorageLength: window.sessionStorage.length,
      }));

      expect(storageCounts.localStorageLength).toBe(0);
      expect(storageCounts.sessionStorageLength).toBe(0);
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
  });
});

test.describe("SEC-04: Pre-Boarding Portal UI Isolation", () => {
  test("/preboarding renders zero internal workspace nav links and blocks internal route probes with 403_PRE_BOARDING_SANDBOX_ISOLATED", async ({
    page,
  }) => {
    await page.goto("/preboarding", { waitUntil: "domcontentloaded" });
    await expect(page.locator("main")).toBeVisible();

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
