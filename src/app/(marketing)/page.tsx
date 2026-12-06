import Link from "next/link";
import {
  Accessibility,
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Coffee,
  FileSignature,
  HeartPulse,
  Lock,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { PricingSection } from "@/components/marketing/pricing-section";
import { WorkflowDemo } from "@/components/marketing/workflow-demo";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  COMPLIANCE_PILLARS,
  RETENTION_TIERS,
  WORKFLOW_WALKTHROUGH,
  type ComplianceIconKey,
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

const COMPLIANCE_ICONS: Record<
  ComplianceIconKey,
  React.ComponentType<{ className?: string }>
> = {
  clipboard_check: ClipboardCheck,
  archive_lock: Archive,
  file_signature: FileSignature,
  heart_shield: HeartPulse,
  shield_check: ShieldCheck,
  accessibility: Accessibility,
};

export default function HomePage() {
  return (
    <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
      {/* ====================================================================
       * HERO SECTION
       * ================================================================== */}
      <section
        aria-labelledby="hero-heading"
        className="border-b border-border bg-card"
      >
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
          <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12 lg:gap-10">
            <div className="space-y-6 lg:col-span-7">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className="border-brand-indigo/30 bg-primary-subtle px-3 py-1 text-xs font-semibold text-brand-indigo"
                >
                  Built for PH SMEs, BPOs &amp; Global Teams
                </Badge>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-3 py-1 font-mono text-xs font-medium text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-brand-teal" aria-hidden="true" />
                  <span>DOLE DO 238-23 · RA 10173 · WCAG 2.2 AA</span>
                </span>
              </div>

              <h1
                id="hero-heading"
                className="font-heading text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-[3.25rem] lg:leading-[1.1]"
              >
                Off spreadsheets. Onto one unbreakable HR backbone.
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Connect candidate Pre-Board uploads, audited 201 dossiers with sealed PEME
                medical vaults, automatic IT provisioning tickets, and live shift break
                presence into a single verifiable system of record.
              </p>

              {/* WCAG 2.5.8: >= 44x44px primary action buttons */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/sandbox#trial"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 gap-2 px-5 text-sm font-semibold"
                  )}
                >
                  <span>Start 7+7 Free Trial</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/sandbox"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 border-border-strong px-5 text-sm font-semibold text-foreground"
                  )}
                >
                  Try Live Demo
                </Link>
                <Link
                  href="#workflow"
                  className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-indigo transition-colors hover:bg-primary-subtle/60"
                >
                  <span>See 60-Second Workflow</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>

              <dl className="grid grid-cols-1 gap-4 border-t border-border pt-6 sm:grid-cols-3">
                <div className="space-y-0.5">
                  <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    PH Founding Partner
                  </dt>
                  <dd className="font-mono text-base font-bold text-foreground">
                    ₱99 / emp / mo
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    12-mo lock · ₱0 setup via HitPay
                  </dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Retention &amp; Privacy
                  </dt>
                  <dd className="font-mono text-base font-bold text-foreground">
                    3y / 4y / 5y / 20y
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    Legal Hold + RA 10173 PEME vault
                  </dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Global Billing
                  </dt>
                  <dd className="font-mono text-base font-bold text-foreground">
                    $4 / emp / mo USD
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    Paddle MoR · 20% off annual
                  </dd>
                </div>
              </dl>
            </div>

            {/* Hero Architectural Backbone Schematic */}
            <aside
              aria-label="Loombrace four-stage operational chain preview"
              className="lg:col-span-5"
            >
              <Card className="border border-border bg-background shadow-sm ring-0">
                <CardHeader className="border-b border-border bg-surface-subtle/60 px-5 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-brand-indigo">
                      BACKBONE PIPELINE · LIVE TELEMETRY
                    </span>
                    <span className="rounded bg-card px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                      Wave 14 Mock
                    </span>
                  </div>
                  <CardTitle className="text-base font-semibold text-foreground">
                    Zero handoff gaps from offer to live shift
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-4 p-5">
                  <ol className="space-y-2.5">
                    {WORKFLOW_WALKTHROUGH.stages.map((stage) => (
                      <li
                        key={stage.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3.5"
                      >
                        <div className="flex items-start gap-3">
                          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-subtle font-mono text-xs font-bold text-brand-indigo">
                            0{stage.stepNumber}
                          </span>
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-foreground">
                              {stage.shortLabel}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {stage.ownerRole}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-medium text-muted-foreground">
                          {stage.elapsedWindow}
                        </span>
                      </li>
                    ))}
                  </ol>

                  <div className="rounded-xl border border-border bg-card p-4">
                    <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      Semantic Presence Tokens (WCAG AA)
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 text-xs font-semibold text-status-working-fg">
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        <span>Working · 3</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-status-break-border bg-status-break-bg px-3 py-1 text-xs font-semibold text-status-break-fg">
                        <Coffee className="size-3.5" aria-hidden="true" />
                        <span>On Break · 1</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-3 py-1 text-xs font-semibold text-status-overbreak-fg">
                        <AlertTriangle className="size-3.5" aria-hidden="true" />
                        <span>Overbreak · 1</span>
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </aside>
          </div>
        </div>
      </section>

      {/* ====================================================================
       * 60-SECOND INTERACTIVE WORKFLOW WALKTHROUGH (WCAG 2.4.11 scroll-mt-24)
       * ================================================================== */}
      <section
        id="workflow"
        aria-labelledby="workflow-heading"
        className="scroll-mt-24 border-b border-border bg-background py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl space-y-8 px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-3">
            <p className="font-mono text-xs font-semibold tracking-wider text-brand-teal uppercase">
              End-to-End Operational Proof
            </p>
            <h2
              id="workflow-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              Inspect the entire onboarding-to-floor chain in 60 seconds.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Use the stage tabs or Previous/Next buttons below (zero drag-and-drop) to
              step through a realistic synthetic PH BPO hiring cohort — from candidate
              pre-boarding and isolated PEME clearance to auto-dispatched IT tickets and
              live overbreak governance.
            </p>
          </div>

          <WorkflowDemo />
        </div>
      </section>

      {/* ====================================================================
       * COMPLIANCE TRUST GRID (WCAG 2.4.11 scroll-mt-24)
       * ================================================================== */}
      <section
        id="compliance"
        aria-labelledby="compliance-heading"
        className="scroll-mt-24 border-b border-border bg-card py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-3">
            <p className="font-mono text-xs font-semibold tracking-wider text-brand-teal uppercase">
              Compliance-First Engineering
            </p>
            <h2
              id="compliance-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              Built for Philippine labor, privacy, and enterprise security audits.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Every statutory boundary is modeled explicitly in policy, retention clocks,
              and capability guards — never bolted on as afterthought checkboxes.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {COMPLIANCE_PILLARS.map((pillar) => {
              const Icon = COMPLIANCE_ICONS[pillar.icon];
              return (
                <Card
                  key={pillar.id}
                  className="flex flex-col justify-between border border-border bg-background shadow-xs ring-0"
                >
                  <CardHeader className="space-y-3 p-5 pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-card text-brand-indigo">
                        <Icon className="size-5" aria-hidden="true" />
                      </span>
                      <span className="rounded-md border border-border bg-surface-subtle px-2.5 py-1 font-mono text-[11px] font-semibold text-foreground">
                        {pillar.code}
                      </span>
                    </div>
                    <CardTitle className="text-base font-semibold text-foreground">
                      {pillar.title}
                    </CardTitle>
                    <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                      {pillar.summary}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="px-5 pt-0 pb-5">
                    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground">
                      {pillar.operationalProof}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* 4-Tier Retention Schedule + RA 8792 vs. SC ENF Boundary Callout */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <Card className="border border-border bg-background shadow-xs ring-0 lg:col-span-7">
              <CardHeader className="p-5 pb-3">
                <div className="flex items-center gap-2 text-brand-indigo">
                  <Scale className="size-4" aria-hidden="true" />
                  <span className="font-mono text-xs font-semibold uppercase">
                    4-Tier Retention Architecture + Legal Hold
                  </span>
                </div>
                <CardTitle className="text-lg font-semibold text-foreground">
                  Automated statutory retention clocks
                </CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  Documents inherit retention classes at intake; enabling Legal Hold
                  immediately freezes disposition timers for dispute readiness.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-3 p-5 pt-2 sm:grid-cols-2">
                {RETENTION_TIERS.map((tier) => (
                  <div
                    key={tier.code}
                    className="rounded-xl border border-border bg-card p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-brand-indigo">
                        {tier.durationLabel}
                      </span>
                      <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground">
                        Tier {tier.code.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {tier.scopeTitle}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {tier.examples}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border border-border bg-background shadow-xs ring-0 lg:col-span-5">
              <CardHeader className="p-5 pb-3">
                <div className="flex items-center gap-2 text-brand-teal">
                  <Lock className="size-4" aria-hidden="true" />
                  <span className="font-mono text-xs font-semibold uppercase">
                    Statutory Execution &amp; Privacy Boundaries
                  </span>
                </div>
                <CardTitle className="text-lg font-semibold text-foreground">
                  Clear separation of legal tracks
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 p-5 pt-1 text-sm">
                <div className="rounded-xl border border-border bg-card p-3.5">
                  <p className="font-semibold text-foreground">
                    RA 8792 Electronic Signatures
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Used for job offers, employment contracts, policy receipts, and shift
                    consents with SHA-256 checksums and immutable actor timestamps.
                  </p>
                </div>
                <div className="rounded-xl border border-status-break-border bg-status-break-bg/50 p-3.5">
                  <p className="font-semibold text-status-break-fg">
                    SC A.M. No. 24-10-14-SC ENF Handoff
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-status-break-fg">
                    Instruments requiring notarization (bonds, quitclaims, affidavits)
                    never masquerade as standard e-signs — Loombrace exports an ENF
                    notarization handoff packet and tracks the sealed return.
                  </p>
                </div>
                <div className="rounded-xl border border-brand-teal/40 bg-brand-teal-subtle p-3.5">
                  <p className="font-semibold text-accent-foreground">
                    RA 10173 PEME Isolation + DBNMS/ASIR
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-accent-foreground">
                    Clinical attachments stay isolated under Medical Officer capability
                    policies while breach logs align with NPC 72-hour DBNMS &amp; annual
                    ASIR reporting.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* ====================================================================
       * DUAL-REGION PRICING & 3-DOOR EVALUATION (WCAG 2.4.11 scroll-mt-24)
       * ================================================================== */}
      <section
        id="pricing"
        aria-labelledby="pricing-heading"
        className="scroll-mt-24 border-b border-border bg-background py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl space-y-8 px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl space-y-3">
            <p className="font-mono text-xs font-semibold tracking-wider text-brand-teal uppercase">
              Transparent Dual-Region Pricing
            </p>
            <h2
              id="pricing-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              Three clear doors in. Zero hidden setup or admin taxes.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Switch between Philippine local billing (HitPay, ₱0 setup/admin tax, 12-month
              Founding Partner rate at ₱99/emp vs. ₱149/emp standard) and Global USD
              billing ($4/emp via Paddle Merchant of Record) with 20% off annual plans and
              a simple 10-employee minimum.
            </p>
          </div>

          <PricingSection />
        </div>
      </section>

      {/* ====================================================================
       * CLOSING EVALUATION BAND
       * ================================================================== */}
      <section
        aria-labelledby="closing-cta-heading"
        className="bg-card py-14 sm:py-16"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-brand-indigo/25 bg-primary-subtle/50 p-6 sm:p-10 lg:flex-row lg:items-center">
            <div className="max-w-2xl space-y-2">
              <h2
                id="closing-cta-heading"
                className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
              >
                Ready to retire fragile HR &amp; attendance spreadsheets?
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                Inspect our synthetic Wave 14 BPO workspace in seconds or reserve your
                7+7 Free Trial window with zero setup fees.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/sandbox#trial"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 gap-2 px-5 text-sm font-semibold"
                )}
              >
                <span>Start 7+7 Free Trial</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/sandbox"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-h-11 min-w-11 border-border-strong bg-card px-5 text-sm font-semibold text-foreground"
                )}
              >
                Try Live Demo
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
