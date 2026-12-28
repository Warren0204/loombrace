import { expect, test } from "playwright/test";
import {
  assertCleanPage,
  assertTopRightHelpSheet,
  assertZeroAxeViolations,
  assertZeroBrowserStorage,
  signInViaBrowserUi,
} from "./helpers/live-auth";

const BLOCKED_INTERNAL_PREBOARDING_LINKS = [
  "/dashboard",
  "/roster",
  "/operations",
  "/leave",
  "/payroll",
  "/performance",
  "/offboarding",
  "/vault",
  "/governance",
  "/compliance",
  "/team",
  "/me",
  "/onboarding",
  "/probation",
] as const;

test.describe("Full 7-Role Live Authenticated Journeys & WCAG 2.2 AA", () => {
  // =========================================================================
  // ROLE 1 — ORG_OWNER (elena.reyes@cebuwave.example, AAL2)
  // =========================================================================
  test("Role 1 — ORG_OWNER navigates all owner routes, opens live R2 RAM-only preview overlay, and is blocked on /superadmin", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "owner");

    // Live CebuWave Operations Inc. hydration, real operator identity, no mock switcher
    await expect(
      page.getByText("CebuWave Operations Inc.").first()
    ).toBeVisible();
    await expect(page.getByText("Elena Reyes").first()).toBeVisible();
    await expect(page.locator("#workspace-member-switcher")).toHaveCount(0);

    await assertTopRightHelpSheet(page, "ORG_OWNER /dashboard");
    await assertZeroAxeViolations(page, "ORG_OWNER /dashboard");

    // Traverse owner routes via sidebar/direct navigation and scan each with axe-core
    for (const route of [
      "/governance",
      "/roster",
      "/operations",
      "/leave",
      "/payroll",
      "/performance",
      "/offboarding",
      "/onboarding",
      "/probation",
      "/compliance",
    ] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByText("403 Forbidden")).toHaveCount(0);
      await assertTopRightHelpSheet(page, `ORG_OWNER ${route}`);
      await assertZeroAxeViolations(page, `ORG_OWNER ${route}`);
    }

    // /governance — verify Enterprise SSO & SCIM tab as ORG_OWNER (seeded IdPs, SAML metadata modal, SCIM tokens)
    await page.goto("/governance", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /Enterprise SSO & SCIM/i }).click();
    await expect(
      page.getByRole("heading", { name: /Identity Providers/i })
    ).toBeVisible();
    await expect(
      page.getByText("CebuWave Entra ID (Staging)").first()
    ).toBeVisible();
    await expect(page.getByText("Okta Directory Sync").first()).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /governance Enterprise SSO & SCIM tab"
    );

    const metadataBtn = page
      .getByRole("button", { name: /SAML SP Metadata/i })
      .first();
    await expect(metadataBtn).toBeVisible();
    await metadataBtn.click();
    const metadataDialog = page.getByRole("dialog").last();
    await expect(metadataDialog).toBeVisible();
    await expect(metadataDialog.getByText(/EntityDescriptor/i).first()).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /governance SAML SP Metadata dialog"
    );
    await metadataDialog.getByRole("button", { name: /^Close$/i }).first().click();
    await expect(metadataDialog).toBeHidden();

    // /leave — scan all 3 HR Leave Administration tabs with axe WCAG 2.2 AA
    await page.goto("/leave", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Leave & Time-Off Administration/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText("Hannah Ocampo").first()).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /leave Approvals tab");

    await page.getByRole("tab", { name: /Balances & PH SIL/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Scoped Employee Leave Balances/i,
      })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /leave Balances tab");

    await page.getByRole("tab", { name: /Leave Policies/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Leave Policies & Philippine Statutory Floors/i,
      })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /leave Policies tab");

    // /payroll — scan all 3 Payroll Administration tabs with axe WCAG 2.2 AA
    await page.goto("/payroll", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Statutory Payroll & Payslips/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText("Hannah Ocampo").first()).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /payroll Runs tab");

    await page
      .getByRole("tab", { name: /Compensation & 13th-Month/i })
      .click();
    await expect(
      page.getByRole("heading", {
        name: /Scoped Compensation & YTD 13th-Month Ledger/i,
      })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /payroll Compensation tab");

    await page
      .getByRole("tab", { name: /Bank & Statutory Exports/i })
      .click();
    await expect(
      page.getByRole("heading", {
        name: /Formula-Safe Bank & Statutory Remittance CSV Exports/i,
      })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /payroll Exports tab");

    // /performance — scan all 3 Performance & Calibration tabs with axe WCAG 2.2 AA
    await page.goto("/performance", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Performance & OKR Calibration/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText("Hannah Ocampo").first()).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /performance Cycles tab");

    await page.getByRole("tab", { name: /OKRs & KPIs/i }).click();
    await expect(
      page.getByRole("heading", { name: /Scoped OKR & KPI Directory/i })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /performance Goals tab");

    await page.getByRole("tab", { name: /Distribution & Export/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Rating Band Distribution & Calibration Export/i,
      })
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /performance Distribution tab"
    );

    // /offboarding — scan all 3 tabs + live R2 COE PDF preview overlay for Lourdes Pascual
    await page.goto("/offboarding", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Offboarding & IT Assets/i })
    ).toBeVisible();
    await expect(page.getByText("Lourdes Pascual").first()).toBeVisible();
    await expect(page.getByText("Jeric Bautista").first()).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /offboarding Cases tab");

    const previewCoeBtn = page
      .getByRole("button", { name: /Preview COE/i })
      .first();
    await expect(previewCoeBtn).toBeVisible();
    await previewCoeBtn.click();
    const coeDialog = page.getByRole("dialog").last();
    await expect(coeDialog).toBeVisible();
    await expect(coeDialog.locator('iframe[src^="blob:"]')).toBeVisible({
      timeout: 25_000,
    });
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /offboarding COE PDF preview overlay"
    );
    await coeDialog.getByRole("button", { name: /^Close$/i }).first().click();
    await expect(coeDialog).toBeHidden();

    await page.getByRole("tab", { name: /IT Asset Custody/i }).click();
    await expect(page.getByText("AST-CW-001").first()).toBeVisible();
    await expect(page.getByText("AST-CW-002").first()).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /offboarding Assets tab");

    await page.getByRole("tab", { name: /Final-Pay Gate & Exports/i }).click();
    await expect(
      page.getByRole("button", { name: /Export Clearances CSV/i })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "ORG_OWNER /offboarding Exports tab");

    // /compliance — verify upgraded NPC Circular No. 2026-01 AI Governance PIA panel (default off, 3 unchecked checkboxes)
    await page.goto("/compliance", { waitUntil: "domcontentloaded" });
    await page
      .getByRole("tab", { name: /DBNMS \/ ASIR & AI Governance/i })
      .click();
    await expect(
      page.getByRole("heading", {
        name: /Optional AI Features & NPC Circular No\. 2026-01 PIA Governance/i,
      })
    ).toBeVisible();
    await expect(
      page
        .getByText(/Disabled by Default — Deterministic Mode Active/i)
        .first()
    ).toBeVisible();
    await expect(
      page.getByText(/201 Document OCR & Blur Pre-Check/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Compliance Guardrail Explainer/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Probation & Attendance Anomaly Digests/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Employee Handbook Knowledge Assistant/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/CebuWave Employee Handbook/i).first()
    ).toBeVisible();
    await expect(
      page
        .getByText(
          /Probation & Attendance Anomaly Digests: Off by Organization Policy/i
        )
        .first()
    ).toBeVisible();
    await expect(
      page.getByText(/Off by Organization Policy/i).first()
    ).toBeVisible();
    await expect(page.locator("#ai-pia-scope-ocr")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-explainer")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-digest")).not.toBeChecked();
    await expect(page.locator("#ai-pia-scope-handbook")).not.toBeChecked();
    await expect(page.locator("#ai-pia-zero-training")).not.toBeChecked();
    await expect(page.locator("#ai-pia-health-spi")).not.toBeChecked();
    await expect(page.locator("#ai-pia-human-gate")).not.toBeChecked();
    for (const aiEndpoint of [
      "/api/workspace/ai/digests",
      "/api/workspace/ai/handbook/documents",
    ] as const) {
      const apiRes = await page.request.get(aiEndpoint);
      expect(apiRes.status()).toBe(200);
      expect(apiRes.headers()["cache-control"] ?? "").toContain("no-store");
      expect(apiRes.headers()["cache-control"] ?? "").toContain("private");
    }
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /compliance DBNMS ASIR & AI Governance tab"
    );

    // /vault — verify live R2 RAM-only inline & full-screen PDF + JPEG preview overlays
    await page.goto("/vault", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Government 201 Vault/i })
    ).toBeVisible();
    await expect(
      page
        .getByText(/Document Pre-Check: Off by Organization Policy/i)
        .first()
    ).toBeVisible();
    await assertTopRightHelpSheet(page, "ORG_OWNER /vault");
    await assertZeroAxeViolations(page, "ORG_OWNER /vault");

    // Open Inspector Sheet for Bea Navarro's CLEAN PEME PDF (live Cloudflare R2)
    const beaPemeRow = page
      .locator("tr", {
        hasText: "Pre-Employment Medical Examination (PEME) — Bea Navarro",
      })
      .first();
    await expect(beaPemeRow).toBeVisible();
    await beaPemeRow.getByRole("button", { name: /Inspect & Review/i }).click();

    const previewIframe = page.locator(
      'iframe[title*="bea-peme-clinic-clearance.pdf"]'
    );
    await expect(previewIframe).toBeVisible({ timeout: 25_000 });
    const inlineSrc = await previewIframe.getAttribute("src");
    expect(inlineSrc ?? "").toMatch(/^blob:/);

    // Expand full-screen overlay modal
    const expandBtn = page.getByRole("button", {
      name: /Expand Full Screen/i,
    });
    await expect(expandBtn).toBeVisible();
    await expandBtn.click();

    const fullscreenDialog = page.locator('[data-slot="dialog-content"]');
    await expect(fullscreenDialog).toBeVisible();
    await expect(
      fullscreenDialog.locator('iframe[src^="blob:"]')
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /vault full-screen PDF preview overlay"
    );

    // Close full-screen overlay and Inspector Sheet cleanly
    await fullscreenDialog
      .getByRole("button", { name: /^Close$/i })
      .first()
      .click();
    await expect(fullscreenDialog).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(previewIframe).toBeHidden();

    // Verify second live Cloudflare R2 RAM-only preview on Katrina's BIR 1902 slot
    // (supports both the seeded decodable JPEG and any manually uploaded dev PDF)
    const katrinaBirRow = page
      .locator("tr", {
        hasText: "BIR Form 1902 / TIN Registration Copy",
      })
      .first();
    await expect(katrinaBirRow).toBeVisible();
    await katrinaBirRow
      .getByRole("button", { name: /Inspect & Review/i })
      .click();

    const previewRegion = page.getByRole("region", {
      name: /Submitted file preview/i,
    });
    const blobMedia = previewRegion
      .locator('img[src^="blob:"], iframe[src^="blob:"]')
      .first();
    await expect(blobMedia).toBeVisible({ timeout: 25_000 });

    const mediaTag = await blobMedia.evaluate((el) => el.tagName.toLowerCase());
    if (mediaTag === "img") {
      const imgMetrics = await blobMedia.evaluate((el) => {
        const img = el as HTMLImageElement;
        return {
          src: img.currentSrc || img.src,
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
        };
      });
      expect(imgMetrics.src).toMatch(/^blob:/);
      expect(imgMetrics.complete).toBe(true);
      expect(imgMetrics.naturalWidth).toBeGreaterThan(0);
      expect(imgMetrics.naturalHeight).toBeGreaterThan(0);
    } else {
      const iframeSrc = await blobMedia.getAttribute("src");
      expect(iframeSrc ?? "").toMatch(/^blob:/);
    }

    await assertZeroAxeViolations(
      page,
      "ORG_OWNER /vault Katrina BIR 1902 R2 preview"
    );
    await page.keyboard.press("Escape");
    await expect(previewRegion).toBeHidden();

    // Confirm /superadmin renders 403_PLATFORM_SUPERADMIN_REQUIRED
    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();
    await expect(page.getByText("Mactan Peak Support Corp.")).toHaveCount(0);
    await assertZeroAxeViolations(page, "ORG_OWNER /superadmin 403 guard");

    await assertZeroBrowserStorage(page, "Role 1 ORG_OWNER");
    tracker.assertClean("Role 1 ORG_OWNER");
  });

  // =========================================================================
  // ROLE 2 — PEOPLE_ADMIN Global · DPO (camille.soriano@cebuwave.example, AAL2)
  // =========================================================================
  test("Role 2 — PEOPLE_ADMIN Global DPO lands on /vault, verifies All-OUs visibility, and is blocked on /superadmin", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "admin");

    await expect(
      page.getByRole("heading", { name: /Government 201 Vault/i })
    ).toBeVisible();
    await expect(page.getByText("Camille Soriano").first()).toBeVisible();
    await expect(page.locator("#workspace-member-switcher")).toHaveCount(0);

    // All-OUs visibility: both Operations (Bea Navarro) and Finance (Hannah Ocampo) visible
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText("Hannah Ocampo").first()).toBeVisible();

    await assertTopRightHelpSheet(page, "PEOPLE_ADMIN Global /vault");
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Global /vault");

    for (const route of ["/probation", "/compliance", "/dashboard"] as const) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByText("403 Forbidden")).toHaveCount(0);
      await assertTopRightHelpSheet(page, `PEOPLE_ADMIN Global ${route}`);
      await assertZeroAxeViolations(page, `PEOPLE_ADMIN Global ${route}`);
    }

    // /compliance — Global PEOPLE_ADMIN (DPO) read-only AI Governance PIA view
    await page.goto("/compliance", { waitUntil: "domcontentloaded" });
    await page
      .getByRole("tab", { name: /DBNMS \/ ASIR & AI Governance/i })
      .click();
    await expect(
      page.getByRole("heading", {
        name: /Optional AI Features & NPC Circular No\. 2026-01 PIA Governance/i,
      })
    ).toBeVisible();
    await expect(
      page.getByText(/403_OWNER_ONLY_CONTROL/i).first()
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "PEOPLE_ADMIN Global /compliance AI Governance read-only tab"
    );

    // /governance — Enterprise SSO & SCIM read-only lock for Global PEOPLE_ADMIN
    await page.goto("/governance", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: /Enterprise SSO & SCIM/i }).click();
    await expect(
      page.getByText(/403_OWNER_ONLY_CONTROL/i).first()
    ).toBeVisible();
    await expect(
      page.getByText("CebuWave Entra ID (Staging)").first()
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "PEOPLE_ADMIN Global /governance Enterprise SSO & SCIM read-only"
    );

    // /superadmin blocked (403)
    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 2 PEOPLE_ADMIN Global DPO");
    tracker.assertClean("Role 2 PEOPLE_ADMIN Global DPO");
  });

  // =========================================================================
  // ROLE 3 — PEOPLE_ADMIN Scoped HRBP (marco.villanueva@cebuwave.example, AAL2)
  // =========================================================================
  test("Role 3 — PEOPLE_ADMIN Scoped HRBP is strictly confined to /hq/operations/ and blocked on /dashboard, /governance, /superadmin", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "hrbp");

    await expect(
      page.getByRole("heading", { name: /Government 201 Vault/i })
    ).toBeVisible();
    await expect(page.getByText("Marco Villanueva").first()).toBeVisible();
    await expect(page.getByText("/hq/operations/").first()).toBeVisible();
    await expect(page.locator("#workspace-member-switcher")).toHaveCount(0);

    // Operations OU staff visible; Finance OU staff strictly excluded
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    const vaultMainText = await page.getByRole("main").innerText();
    expect(vaultMainText).not.toContain("Hannah Ocampo");
    expect(vaultMainText).not.toContain("hannah-peme-medical.pdf");
    expect(vaultMainText).not.toContain("hannah-bir-2316.pdf");

    await assertTopRightHelpSheet(page, "PEOPLE_ADMIN Scoped /vault");
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /vault");

    // /leave — Scoped HRBP sees Operations staff, excludes Finance OU (Hannah Ocampo), and sees read-only policy notice
    await page.goto("/leave", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Leave & Time-Off Administration/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    const scopedLeaveText = await page.getByRole("main").innerText();
    expect(scopedLeaveText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /leave Approvals");

    await page.getByRole("tab", { name: /Leave Policies/i }).click();
    await expect(
      page.getByText(/403_GLOBAL_POLICY_READ_ONLY/i).first()
    ).toBeVisible();
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /leave Policies");

    // /payroll — Scoped HRBP sees Ops staff, excludes Finance OU (Hannah Ocampo), and sees global lock on remittance exports
    await page.goto("/payroll", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Statutory Payroll & Payslips/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    const scopedPayrollText = await page.getByRole("main").innerText();
    expect(scopedPayrollText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /payroll Runs");

    await page
      .getByRole("tab", { name: /Bank & Statutory Exports/i })
      .click();
    await expect(
      page.getByText(/403_GLOBAL_PAYROLL_ADMIN_REQUIRED/i).first()
    ).toBeVisible();
    await assertZeroAxeViolations(
      page,
      "PEOPLE_ADMIN Scoped /payroll Exports"
    );

    // /performance — Scoped HRBP sees Ops staff, excludes Finance OU (Hannah Ocampo), and sees global cycle lock
    await page.goto("/performance", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Performance & OKR Calibration/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(
      page.getByText(/403_GLOBAL_PERFORMANCE_ADMIN_REQUIRED/i).first()
    ).toBeVisible();
    const scopedPerfText = await page.getByRole("main").innerText();
    expect(scopedPerfText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(
      page,
      "PEOPLE_ADMIN Scoped /performance Cycles"
    );

    // /offboarding — Scoped HRBP sees Ops items, strictly excludes Finance AST-CW-002 / Hannah Ocampo
    await page.goto("/offboarding", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { name: /Offboarding & IT Assets/i })
    ).toBeVisible();
    await expect(page.getByText("Jeric Bautista").first()).toBeVisible();
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /offboarding Cases");

    await page.getByRole("tab", { name: /IT Asset Custody/i }).click();
    await expect(page.getByText("AST-CW-001").first()).toBeVisible();
    const scopedAssetsText = await page.getByRole("main").innerText();
    expect(scopedAssetsText).not.toContain("AST-CW-002");
    expect(scopedAssetsText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "PEOPLE_ADMIN Scoped /offboarding Assets");

    // Access guards on /dashboard, /governance, and /superadmin
    for (const blockedRoute of ["/dashboard", "/governance"] as const) {
      await page.goto(blockedRoute, { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { name: /Access Restricted for This Route/i })
      ).toBeVisible();
      await expect(page.getByText("403 Forbidden").first()).toBeVisible();
      await assertZeroAxeViolations(
        page,
        `PEOPLE_ADMIN Scoped ${blockedRoute} 403`
      );
    }

    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 3 PEOPLE_ADMIN Scoped HRBP");
    tracker.assertClean("Role 3 PEOPLE_ADMIN Scoped HRBP");
  });

  // =========================================================================
  // ROLE 4 — PEOPLE_MANAGER (rafael.mendoza@cebuwave.example, AAL1)
  // =========================================================================
  test("Role 4 — PEOPLE_MANAGER views reporting-tree roster, non-SPI readiness, PEME Health Wall (403), and blocked routes", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "manager");

    await expect(
      page.getByRole("heading", { name: /Team Floor Operations/i })
    ).toBeVisible();
    await expect(page.getByText("Rafael Mendoza").first()).toBeVisible();
    await expect(page.locator("#workspace-member-switcher")).toHaveCount(0);

    // Reporting-tree roster includes Bea Navarro, excludes Finance OU Hannah Ocampo, and shows non-PII On Leave pill
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText("On Leave").first()).toBeVisible();
    const teamText = await page.getByRole("main").innerText();
    expect(teamText).not.toContain("Hannah Ocampo");
    expect(teamText).not.toContain("jeric-sick-leave-medcert.pdf");

    await assertTopRightHelpSheet(page, "PEOPLE_MANAGER /team");
    await assertZeroAxeViolations(page, "PEOPLE_MANAGER /team presence");

    // Leave Approvals tab (reporting-tree scoped + RA 10173 Medical SPI isolation)
    await page.getByRole("tab", { name: /Leave Approvals/i }).click();
    await expect(
      page.getByRole("heading", { name: /Reporting-Tree Leave Approvals/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.getByText(/Medical SPI Isolated/i).first()).toBeVisible();
    const teamLeaveText = await page.getByRole("main").innerText();
    expect(teamLeaveText).not.toContain("Hannah Ocampo");
    expect(teamLeaveText).not.toContain("jeric-sick-leave-medcert.pdf");
    await assertZeroAxeViolations(page, "PEOPLE_MANAGER /team Leave Approvals");

    // Performance tab (reporting-tree scoped, excludes Finance OU Hannah Ocampo)
    await page.getByRole("tab", { name: /^Performance$/i }).click();
    await expect(
      page.getByRole("heading", { name: /Reporting-Tree Performance & OKRs/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    const teamPerfText = await page.getByRole("main").innerText();
    expect(teamPerfText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "PEOPLE_MANAGER /team Performance");

    // Offboarding tab (reporting-tree scoped — Jeric Bautista visible, Finance excluded)
    await page.getByRole("tab", { name: /^Offboarding$/i }).click();
    await expect(
      page.getByRole("heading", { name: /Reporting-Tree Offboarding Handovers/i })
    ).toBeVisible();
    await expect(page.getByText("Jeric Bautista").first()).toBeVisible();
    const teamOfbText = await page.getByRole("main").innerText();
    expect(teamOfbText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "PEOPLE_MANAGER /team Offboarding");

    // Non-SPI onboarding readiness + PEME Health Wall (403)
    await page.getByRole("tab", { name: /Readiness & PEME Wall/i }).click();
    await expect(
      page.getByRole("heading", { name: /Non-SPI Day-1 Onboarding Readiness/i })
    ).toBeVisible();
    await expect(
      page.getByText(/403 PEME & Health SPI Isolation Wall/i).first()
    ).toBeVisible();

    await page
      .getByRole("button", { name: /Test Direct PEME Fetch \(403\)/i })
      .click();
    const pemeDialog = page.getByRole("dialog").last();
    await expect(pemeDialog).toBeVisible();
    await expect(
      pemeDialog.getByText("403_HEALTH_SPI_ISOLATED").first()
    ).toBeVisible();
    await assertZeroAxeViolations(page, "PEOPLE_MANAGER PEME 403 dialog");
    await page.keyboard.press("Escape");
    await expect(pemeDialog).toBeHidden();

    // Direct API PEME probe against Bea's PEME doc returns 403
    const pemeApiRes = await page.request.post(
      "/api/workspace/vault/documents/88888888-8888-4888-8888-000000001101/presign-get",
      { data: {} }
    );
    expect(pemeApiRes.status()).toBe(403);

    // Blocked internal & superadmin routes
    for (const blockedRoute of [
      "/leave",
      "/payroll",
      "/performance",
      "/offboarding",
      "/vault",
      "/onboarding",
      "/governance",
      "/dashboard",
    ] as const) {
      await page.goto(blockedRoute, { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { name: /Access Restricted for This Route/i })
      ).toBeVisible();
      await expect(page.getByText("403 Forbidden").first()).toBeVisible();
    }

    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 4 PEOPLE_MANAGER");
    tracker.assertClean("Role 4 PEOPLE_MANAGER");
  });

  // =========================================================================
  // ROLE 5 — EMPLOYEE (bea.navarro@cebuwave.example, AAL1)
  // =========================================================================
  test("Role 5 — EMPLOYEE accesses self-service attendance, personal 201 R2 preview, locked Day-1 probation, and is blocked on privileged routes", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "employee");

    await expect(
      page.getByRole("heading", { name: /My Daily Workspace/i })
    ).toBeVisible();
    await expect(page.getByText("Bea Navarro").first()).toBeVisible();
    await expect(page.locator("#workspace-member-switcher")).toHaveCount(0);

    // Self-service attendance controls & own-department presence
    await expect(
      page.getByRole("heading", { name: /My Shift & Break Controls/i })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Clock In$/i })).toBeVisible();
    await expect(page.getByText(/Operations/i).first()).toBeVisible();

    await assertTopRightHelpSheet(page, "EMPLOYEE /me");
    await assertZeroAxeViolations(page, "EMPLOYEE /me shift tab");

    // Verify Ask Handbook sheet opens cleanly in default-off mode with zero axe violations
    await page.getByRole("button", { name: /^Ask Handbook$/i }).click();
    await expect(
      page.getByRole("heading", { name: /Employee Handbook Assistant/i })
    ).toBeVisible();
    await expect(
      page.getByText(/Handbook Assistant: Off by Organization Policy/i).first()
    ).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me Ask Handbook sheet");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("heading", { name: /Employee Handbook Assistant/i })
    ).toBeHidden();

    // Leave & Time Off self-service tab + Request Leave sheet
    await page.getByRole("tab", { name: /Leave & Time Off/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Leave Balances/i })
    ).toBeVisible();
    const requestLeaveBtn = page.getByRole("button", {
      name: /Request Leave/i,
    });
    await expect(requestLeaveBtn).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me leave tab");

    await requestLeaveBtn.click();
    await expect(
      page.getByRole("heading", { name: /Request Leave & Time Off/i })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me Request Leave sheet");
    await page.keyboard.press("Escape");

    // Payslips tab — view live R2 %PDF-1.4 payslip inside RAM-only preview overlay
    await page.getByRole("tab", { name: /^Payslips$/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Finalized Payslips/i })
    ).toBeVisible();
    await expect(page.getByText("2026-03-B").first()).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me Payslips tab");

    const viewPayslipBtn = page
      .getByRole("button", { name: /View Payslip PDF/i })
      .first();
    await expect(viewPayslipBtn).toBeVisible();
    await viewPayslipBtn.click();

    const payslipDialog = page.getByRole("dialog").last();
    await expect(payslipDialog).toBeVisible();
    await expect(payslipDialog.locator('iframe[src^="blob:"]')).toBeVisible({
      timeout: 25_000,
    });
    await assertZeroAxeViolations(page, "EMPLOYEE /me Payslip PDF overlay");
    await page.keyboard.press("Escape");
    await expect(payslipDialog).toBeHidden();

    // Personal 201 Vault + RAM-only R2 preview overlay
    await page.getByRole("tab", { name: /My 201 Files & E-Sign/i }).click();
    await expect(
      page.getByRole("heading", { name: /My 201 Documents & Statutory Retention/i })
    ).toBeVisible();
    const selfVaultText = await page.getByRole("main").innerText();
    expect(selfVaultText).not.toContain("Hannah Ocampo");
    await assertZeroAxeViolations(page, "EMPLOYEE /me personal vault tab");

    const previewBtn = page
      .getByRole("button", {
        name: /Preview SSS E-1 & Contribution Registration/i,
      })
      .first();
    await expect(previewBtn).toBeVisible();
    await previewBtn.click();

    const selfPreviewDialog = page.getByRole("dialog").last();
    await expect(selfPreviewDialog).toBeVisible();
    const selfIframe = selfPreviewDialog.locator('iframe[src^="blob:"]');
    await expect(selfIframe).toBeVisible({ timeout: 25_000 });
    await assertZeroAxeViolations(page, "EMPLOYEE /me R2 preview overlay");
    await page.keyboard.press("Escape");
    await expect(selfPreviewDialog).toBeHidden();

    // Performance tab — RA 8792 unchecked consent dialog (2026-H1) & live R2 PDF preview (2025-ANNUAL)
    await page.getByRole("tab", { name: /^Performance$/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Performance Reviews/i })
    ).toBeVisible();
    await expect(page.getByText("2025-ANNUAL").first()).toBeVisible();
    await expect(page.getByText("2026-H1").first()).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me Performance tab");

    await page
      .getByRole("button", { name: /Acknowledge \(RA 8792\)/i })
      .first()
      .click();
    const perfConsent = page.locator("#perf-ack-consent-checkbox");
    await expect(perfConsent).toBeVisible();
    await expect(perfConsent).not.toBeChecked();
    await assertZeroAxeViolations(
      page,
      "EMPLOYEE /me Performance RA 8792 Ack dialog"
    );
    await page.getByRole("button", { name: /^Cancel$/i }).click();
    await expect(perfConsent).toBeHidden();

    await page
      .getByRole("button", { name: /View Review PDF/i })
      .first()
      .click();
    const perfPdfDialog = page.getByRole("dialog").last();
    await expect(perfPdfDialog).toBeVisible();
    await expect(perfPdfDialog.locator('iframe[src^="blob:"]')).toBeVisible({
      timeout: 25_000,
    });
    await assertZeroAxeViolations(
      page,
      "EMPLOYEE /me Performance PDF overlay"
    );
    await page.keyboard.press("Escape");
    await expect(perfPdfDialog).toBeHidden();

    // Locked Day-1 Probation Standards
    await page.getByRole("tab", { name: /My Probation Standards/i }).click();
    await expect(
      page.getByRole("heading", {
        name: /Locked Day-1 Regularization Criteria/i,
      })
    ).toBeVisible();
    await expect(
      page.getByText("409 DAY1_STANDARDS_IMMUTABLE").first()
    ).toBeVisible();
    await assertZeroAxeViolations(page, "EMPLOYEE /me probation tab");

    // Assets & Exit tab (shows Bea's assigned laptop AST-CW-001, excludes Finance AST-CW-002)
    await page.getByRole("tab", { name: /Assets & Exit/i }).click();
    await expect(
      page.getByRole("heading", { name: /My Assigned IT Assets/i })
    ).toBeVisible();
    await expect(page.getByText("AST-CW-001").first()).toBeVisible();
    const empAssetsText = await page.getByRole("main").innerText();
    expect(empAssetsText).not.toContain("AST-CW-002");
    await assertZeroAxeViolations(page, "EMPLOYEE /me Assets & Exit tab");

    // Blocked privileged routes
    for (const blockedRoute of [
      "/leave",
      "/payroll",
      "/performance",
      "/offboarding",
      "/team",
      "/vault",
      "/roster",
      "/dashboard",
    ] as const) {
      await page.goto(blockedRoute, { waitUntil: "domcontentloaded" });
      await expect(
        page.getByRole("heading", { name: /Access Restricted for This Route/i })
      ).toBeVisible();
      await expect(page.getByText("403 Forbidden").first()).toBeVisible();
    }

    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 5 EMPLOYEE");
    tracker.assertClean("Role 5 EMPLOYEE");
  });

  // =========================================================================
  // ROLE 6 — PRE_BOARDING (katrina.morales@personal-mail.example, single-factor)
  // =========================================================================
  test("Role 6 — PRE_BOARDING enforces zero internal links, Single-Entry profile, 201 checklist, unchecked e-sign consent, Tier-2 ENF lock, and 403 isolation", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "preboarding");

    await expect(
      page.getByRole("heading", { name: /Welcome, Katrina Morales/i })
    ).toBeVisible();
    await expect(
      page.getByText("katrina.morales@personal-mail.example").first()
    ).toBeVisible();
    // Live mode hides the demo candidate switcher and resolves non-SPI unit & manager labels
    await expect(
      page.locator("#preboarding-candidate-switcher-desktop")
    ).toHaveCount(0);
    await expect(page.getByText("Operations").first()).toBeVisible();
    await expect(page.getByText("Rafael Mendoza").first()).toBeVisible();

    // Zero internal workspace links rendered in the active view
    const hrefs = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => el.getAttribute("href") ?? "")
    );
    for (const forbidden of BLOCKED_INTERNAL_PREBOARDING_LINKS) {
      expect(
        hrefs.some(
          (href) => href === forbidden || href.startsWith(`${forbidden}/`)
        ),
        `Unexpected internal link "${forbidden}" on live /preboarding`
      ).toBe(false);
    }

    // Tab 1: WCAG 3.3.7 Single-Entry Profile
    await expect(page.locator("#pre-legal-full-name")).toBeVisible();
    await expect(page.locator("#pre-residential-address")).toBeVisible();
    await assertTopRightHelpSheet(page, "PRE_BOARDING /preboarding");
    await assertZeroAxeViolations(page, "PRE_BOARDING Tab 1 Profile");

    // Tab 2: 201 Upload Checklist
    await page.getByRole("tab", { name: /2\.\s*201 Checklist/i }).click();
    await expect(
      page.getByRole("heading", { name: /201 Pre-Boarding Document Checklist/i })
    ).toBeVisible();
    await assertZeroAxeViolations(page, "PRE_BOARDING Tab 2 Checklist");

    // Tab 3: Day-1 RA 8792 E-Sign (consent defaults to unchecked) & Tier-2 ENF Banner
    await page.getByRole("tab", { name: /3\.\s*Day-1 E-Sign/i }).click();
    await expect(
      page.getByRole("heading", { name: /Tier-1 RA 8792 Day-1 Signing Packet/i })
    ).toBeVisible();
    await expect(
      page.getByText(/SC A\.M\. No\. 24-10-14-SC Statutory Notarization Handoff/i)
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Native E-Sign Disabled/i })
    ).toBeDisabled();

    // Non-destructive check: open Tier-1 signing dialog, assert unchecked consent default, then cancel
    await page.getByRole("button", { name: /Review & Sign/i }).first().click();
    const consentCheckbox = page.locator("#pre-esign-consent-checkbox");
    await expect(consentCheckbox).toBeVisible();
    await expect(consentCheckbox).not.toBeChecked();
    await assertZeroAxeViolations(page, "PRE_BOARDING Tab 3 E-Sign dialog");
    await page.getByRole("button", { name: /^Cancel$/i }).click();
    await expect(consentCheckbox).toBeHidden();

    // Tab 4: Isolation Probes
    await page.getByRole("tab", { name: /4\.\s*Isolation/i }).click();
    await page.getByRole("button", { name: "/dashboard", exact: true }).click();
    await expect(
      page.getByText("403_PRE_BOARDING_SANDBOX_ISOLATED").first()
    ).toBeVisible();
    await assertZeroAxeViolations(page, "PRE_BOARDING Tab 4 Isolation");

    // Server-side 403_PRE_BOARDING_SANDBOX_ISOLATED enforcement on internal workspace APIs
    for (const apiPath of [
      "/api/workspace/state",
      "/api/workspace/presence",
      "/api/workspace/leave/state",
      "/api/workspace/payroll/state",
      "/api/workspace/performance/state?view=me",
      "/api/workspace/offboarding/state?view=me",
    ] as const) {
      const apiRes = await page.request.get(apiPath);
      expect(apiRes.status()).toBe(403);
      const errBody = (await apiRes.json()) as { code?: string };
      expect(errBody.code).toBe("403_PRE_BOARDING_SANDBOX_ISOLATED");
    }

    // Visiting internal workspace routes rejects with 403_PRE_BOARDING_SANDBOX_ISOLATED and returns to /preboarding
    for (const internalRoute of [
      "/dashboard",
      "/roster",
      "/vault",
      "/me",
    ] as const) {
      const stateResPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/workspace/state") && res.status() === 403
      );
      await page.goto(internalRoute, { waitUntil: "domcontentloaded" });
      const stateRes = await stateResPromise;
      const payload = (await stateRes.json()) as { code?: string };
      expect(payload.code).toBe("403_PRE_BOARDING_SANDBOX_ISOLATED");
      await page.waitForURL((url) => url.pathname === "/preboarding", {
        timeout: 20_000,
      });
    }

    // Visiting /superadmin renders 403 guard with zero tenant rows
    await page.goto("/superadmin", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByText("403_PLATFORM_SUPERADMIN_REQUIRED").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 6 PRE_BOARDING");
    tracker.assertClean("Role 6 PRE_BOARDING");
  });

  // =========================================================================
  // ROLE 7 — PLATFORM_SUPERADMIN (ops.superadmin@loombrace.example, AAL2)
  // =========================================================================
  test("Role 7 — PLATFORM_SUPERADMIN hydrates live tenants, scans all 4 tabs, runs Zero-PII & Audit Tamper probes, and signs out cleanly", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tracker = assertCleanPage(page);

    await signInViaBrowserUi(page, "superadmin");

    await expect(
      page.getByRole("heading", { name: /Platform Control Plane/i })
    ).toBeVisible();
    await expect(
      page.getByText("ops.superadmin@loombrace.example").first()
    ).toBeVisible();
    // Demo session preset switcher must be hidden in live mode
    await expect(
      page.locator("#superadmin-session-probe-desktop")
    ).toHaveCount(0);

    // Live Postgres tenant hydration (both seeded tenants visible)
    await expect(
      page.getByText("CebuWave Operations Inc.").first()
    ).toBeVisible();
    await expect(
      page.getByText("Mactan Peak Support Corp.").first()
    ).toBeVisible();

    await assertTopRightHelpSheet(page, "SUPERADMIN Tenants tab");
    await assertZeroAxeViolations(page, "SUPERADMIN Tenants tab");

    // Non-destructive live Zero-PII Probe (403_SUPERADMIN_ZERO_PII_SNOOPING)
    await page
      .getByRole("button", { name: /Test Tenant 201\/PEME Snooping \(403\)/i })
      .click();
    await expect(
      page.getByText("403_SUPERADMIN_ZERO_PII_SNOOPING").first()
    ).toBeVisible();

    // Navigate remaining 3 tabs with zero axe violations
    await page
      .getByRole("tab", { name: /Dual-Proof Hostile Recovery/i })
      .click();
    await assertZeroAxeViolations(page, "SUPERADMIN Recovery tab");

    await page.getByRole("tab", { name: /Billing & Outbox/i }).click();
    await assertZeroAxeViolations(page, "SUPERADMIN Billing & Outbox tab");

    await page.getByRole("tab", { name: /Superadmin Audit/i }).click();
    await assertZeroAxeViolations(page, "SUPERADMIN Audit tab");

    // Non-destructive live Audit Tamper Probe (405_AUDIT_LOG_IMMUTABLE)
    await page.getByRole("button", { name: /Test UPDATE \(405\)/i }).click();
    await expect(
      page.getByText("405_AUDIT_LOG_IMMUTABLE").first()
    ).toBeVisible();

    await assertZeroBrowserStorage(page, "Role 7 PLATFORM_SUPERADMIN");

    // Real Sign Out clears server session
    await page
      .getByRole("banner")
      .getByRole("button", { name: /^Sign Out$/i })
      .click();
    await page.waitForURL((url) => url.pathname === "/login", {
      timeout: 20_000,
    });

    const postSignOutCtx = await page.request.get("/api/auth/session-context");
    expect(postSignOutCtx.status()).toBe(401);

    tracker.assertClean("Role 7 PLATFORM_SUPERADMIN");
  });
});
