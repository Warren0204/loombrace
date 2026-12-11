import type { Metadata } from "next";
import Link from "next/link";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { OrgSetupWizard } from "@/components/workspace/org-setup-wizard";
import { getPublicUrls } from "@/lib/config/public-urls";

export const metadata: Metadata = {
  title: "Organization Setup",
  description:
    "Configure your organization profile, org_units hierarchy, email security policy, and statutory shift break guardrails.",
};

export default function OrganizationSetupPage() {
  const publicUrls = getPublicUrls();

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {/* Single-focus top bar with WCAG 3.2.6 Consistent Help in exact top-right slot */}
      <header className="sticky top-0 z-40 w-full border-b border-border/60 bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6 lg:px-8">
          <Link
            href="/"
            aria-label="Loombrace home"
            className="inline-flex min-h-11 min-w-11 shrink-0 scroll-mt-24 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
          >
            <LoombraceLogo size="md" />
          </Link>

          <HelpSheet supportUrl={publicUrls.supportUrl} />
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="scroll-mt-24 flex-1 px-4 py-8 sm:px-6 sm:py-10 lg:px-8"
      >
        <OrgSetupWizard />
      </main>

      <footer className="border-t border-border/60 bg-card/60">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-3 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:px-6 lg:px-8">
          <p className="text-center sm:text-left">
            Labor Code Art. 85/86 Guardrails · RA 10173 Data Privacy · WCAG 2.2
            AA
          </p>
          <nav
            aria-label="Organization setup footer"
            className="flex items-center gap-4"
          >
            <Link
              href="/"
              className="inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:text-brand-indigo hover:underline"
            >
              Home
            </Link>
            <Link
              href="/sandbox"
              className="inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:text-brand-indigo hover:underline"
            >
              Interactive Demo
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
