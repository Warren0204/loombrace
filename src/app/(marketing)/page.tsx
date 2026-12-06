import Link from "next/link";
import {
  Accessibility,
  AlertTriangle,
  Archive,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Coffee,
  FileSignature,
  FileUp,
  HeartPulse,
  Lock,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { PricingSection } from "@/components/marketing/pricing-section";
import { WorkflowDemo } from "@/components/marketing/workflow-demo";
import { buttonVariants } from "@/components/ui/button";
import {
  COMPLIANCE_PILLARS,
  RETENTION_TIERS,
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

const HERO_LIFECYCLE_STEPS = [
  {
    id: "preboarding",
    label: "Pre-Boarding",
    detail: "201 packet submitted · PEME clinic-sealed",
    status: "Cleared",
    Icon: FileUp,
    accentClass: "bg-primary-subtle text-brand-indigo",
  },
  {
    id: "vault",
    label: "201 Vault",
    detail: "HR verified · 4-tier retention clocks armed",
    status: "Verified",
    Icon: ShieldCheck,
    accentClass: "bg-brand-teal-subtle text-brand-teal",
  },
  {
    id: "presence",
    label: "Live Break Presence",
    detail: "22:00–07:00 PHT · 15m paid break policy active",
    status: "On shift",
    Icon: Clock,
    accentClass: "bg-primary-subtle text-brand-indigo",
  },
  {
    id: "probation",
    label: "Probation",
    detail: "Day-1 rubric locked · Day-150 reminder armed",
    status: "Protected",
    Icon: ClipboardCheck,
    accentClass: "bg-brand-teal-subtle text-brand-teal",
  },
] as const;

export default function HomePage() {
  return (
    <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
      {/* ====================================================================
       * HERO SECTION
       * ================================================================== */}
      <section
        aria-labelledby="hero-heading"
        className="border-b border-border/60 bg-card"
      >
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 md:py-24 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-6 lg:col-span-7">
              <p className="inline-flex items-center gap-2 text-sm font-semibold text-brand-teal">
                <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                <span>Built for PH SMEs, BPOs &amp; Global Teams</span>
              </p>

              <h1
                id="hero-heading"
                className="font-heading text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-[3.25rem] lg:leading-[1.08]"
              >
                Off spreadsheets. Onto one unbreakable HR backbone.
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Connect Pre-Boarding, audited 201 dossiers with sealed medical
                vaults, live shift break presence, and locked Day-1 probation
                standards in one verifiable system of record.
              </p>

              {/* WCAG 2.5.8: >= 44x44px architectural rounded-lg actions */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/sandbox#trial"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 gap-2 rounded-lg px-5 text-sm font-semibold"
                  )}
                >
                  <span>Start 7+7 Free Trial</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/sandbox"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-5 text-sm font-semibold text-foreground"
                  )}
                >
                  Try Live Demo
                </Link>
                <Link
                  href="#workflow"
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-brand-indigo transition-colors hover:bg-primary-subtle/60"
                >
                  <span>60-second tour</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </div>

              <dl className="grid grid-cols-1 gap-6 border-t border-border/60 pt-6 sm:grid-cols-3">
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">
                    PH Founding Partner
                  </dt>
                  <dd className="text-lg font-bold tracking-tight text-foreground tabular-nums">
                    ₱99{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      / emp / mo
                    </span>
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    12-month lock · ₱0 setup via HitPay
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">
                    Statutory Retention
                  </dt>
                  <dd className="text-lg font-bold tracking-tight text-foreground tabular-nums">
                    3Y · 4Y · 5Y · 20Y
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    DOLE, Civil, BIR, SSS + Legal Hold
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-muted-foreground">
                    Global Billing
                  </dt>
                  <dd className="text-lg font-bold tracking-tight text-foreground tabular-nums">
                    $4{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      / emp / mo USD
                    </span>
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    Paddle MoR · 20% off annual
                  </dd>
                </div>
              </dl>
            </div>

            {/* Streamlined Product Preview: Connected Employee Lifecycle */}
            <aside
              aria-label="Loombrace connected employee lifecycle preview"
              className="lg:col-span-5"
            >
              <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
                {/* Preview Header */}
                <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-muted/40 px-5 py-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      Camille Reyes
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      Operations · Wave 14 Night Shift
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>Working</span>
                  </span>
                </div>

                {/* Connected Four-Stage Backbone */}
                <ol className="divide-y divide-border/50 px-5">
                  {HERO_LIFECYCLE_STEPS.map((step) => {
                    const StepIcon = step.Icon;
                    return (
                      <li
                        key={step.id}
                        className="flex items-start justify-between gap-3 py-4"
                      >
                        <div className="flex min-w-0 items-start gap-3.5">
                          <span
                            className={cn(
                              "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                              step.accentClass
                            )}
                          >
                            <StepIcon className="size-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-semibold text-foreground">
                              {step.label}
                            </p>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {step.detail}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium text-muted-foreground">
                          {step.status}
                        </span>
                      </li>
                    );
                  })}
                </ol>

                {/* Live Floor Presence Glance */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/40 px-5 py-3.5">
                  <span className="text-xs font-medium text-muted-foreground">
                    Live floor pulse
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      <span>Working · 3</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 text-xs font-semibold text-status-break-fg">
                      <Coffee className="size-3" aria-hidden="true" />
                      <span>Break · 1</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 text-xs font-semibold text-status-overbreak-fg">
                      <AlertTriangle className="size-3" aria-hidden="true" />
                      <span>Overbreak · 1</span>
                    </span>
                  </div>
                </div>
              </div>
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
        className="scroll-mt-24 border-b border-border/60 bg-background py-16 md:py-24"
      >
        <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-semibold text-brand-teal">
              60-second product walkthrough
            </p>
            <h2
              id="workflow-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              From candidate upload to live shift governance without handoff
              gaps.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Step through all four stages below to see how one verified 201
              dossier drives IT provisioning, retention clocks, and real-time
              break compliance.
            </p>
          </div>

          <WorkflowDemo />
        </div>
      </section>

      {/* ====================================================================
       * COMPLIANCE & 4-TIER RETENTION MATRIX (WCAG 2.4.11 scroll-mt-24)
       * ================================================================== */}
      <section
        id="compliance"
        aria-labelledby="compliance-heading"
        className="scroll-mt-24 border-b border-border/60 bg-card py-16 md:py-24"
      >
        <div className="mx-auto max-w-7xl space-y-12 px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-semibold text-brand-teal">
              Compliance-first engineering
            </p>
            <h2
              id="compliance-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              Built for Philippine labor, privacy, and enterprise security
              audits.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Statutory retention schedules, medical record isolation, and
              capability boundaries are enforced natively — never bolted on as
              spreadsheets.
            </p>
          </div>

          {/* Scannable 6-Pillar Grid (Zero nested boxes) */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3 lg:gap-8">
            {COMPLIANCE_PILLARS.map((pillar) => {
              const Icon = COMPLIANCE_ICONS[pillar.icon];
              return (
                <article
                  key={pillar.id}
                  className="flex flex-col justify-between rounded-xl border border-border/60 bg-background/60 p-6"
                >
                  <div className="space-y-3">
                    <span className="inline-flex size-10 items-center justify-center rounded-lg bg-primary-subtle text-brand-indigo">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>

                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-foreground">
                        {pillar.title}
                      </h3>
                      <p className="text-xs font-medium text-brand-teal">
                        {pillar.code}
                      </p>
                    </div>

                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {pillar.summary}
                    </p>
                  </div>

                  <p className="mt-5 flex items-center gap-2 border-t border-border/50 pt-4 text-xs font-medium text-foreground">
                    <Check
                      className="size-3.5 shrink-0 text-brand-teal"
                      aria-hidden="true"
                    />
                    <span>{pillar.operationalProof}</span>
                  </p>
                </article>
              );
            })}
          </div>

          {/* 4-Tier Statutory Retention Matrix (Sleek Horizontal Strip) */}
          <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
            <div className="flex flex-col gap-2 border-b border-border/60 bg-muted/30 px-6 py-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-foreground">
                  4-Tier Statutory Retention Matrix
                </h3>
                <p className="text-sm text-muted-foreground">
                  Every uploaded record automatically inherits its legal
                  retention clock at intake.
                </p>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-3 py-1 text-xs font-semibold text-status-overbreak-fg">
                <Scale className="size-3.5" aria-hidden="true" />
                <span>Legal Hold freezes any tier</span>
              </span>
            </div>

            <div className="grid grid-cols-1 divide-y divide-border/60 md:grid-cols-2 md:divide-y-0 lg:grid-cols-4 lg:divide-x">
              {RETENTION_TIERS.map((tier) => (
                <div
                  key={tier.code}
                  className="flex flex-col justify-between gap-3 p-6 md:border-b md:border-border/60 lg:border-b-0"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-2xl font-bold tracking-tight text-brand-indigo tabular-nums">
                        {tier.durationLabel}
                      </span>
                      <span className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-xs font-semibold text-brand-indigo">
                        {tier.shortBadge}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-foreground">
                      {tier.scopeTitle}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {tier.examples}
                    </p>
                  </div>
                  <p className="pt-1 text-xs font-medium text-brand-teal">
                    {tier.statutoryBasis}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Clean Legal Track Separation Strip */}
          <div className="grid grid-cols-1 divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-background/60 lg:grid-cols-3 lg:divide-x lg:divide-y-0">
            <div className="space-y-2 p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <FileSignature
                  className="size-4 text-brand-indigo"
                  aria-hidden="true"
                />
                <span>Routine Electronic Signatures</span>
              </div>
              <p className="text-xs font-medium text-brand-teal">
                RA 8792 · NPC Advisory 2025-02
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Offers, employment contracts, and privacy notices sign digitally
                with affirmative opt-in consent and SHA-256 audit hashes.
              </p>
            </div>

            <div className="space-y-2 p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Lock
                  className="size-4 text-status-break-dot"
                  aria-hidden="true"
                />
                <span>Notarized Deed Handoff</span>
              </div>
              <p className="text-xs font-medium text-status-break-fg">
                SC A.M. No. 24-10-14-SC (ENF)
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Bonds, quitclaims, and affidavits hard-disable native e-sign and
                route cleanly to physical notaries or SC-accredited ENF
                providers.
              </p>
            </div>

            <div className="space-y-2 p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <HeartPulse
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
                <span>Sealed Medical &amp; Breach Readiness</span>
              </div>
              <p className="text-xs font-medium text-brand-teal">
                RA 10173 Sec. 26(b) · DBNMS &amp; ASIR
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                PEME health files remain hidden from people managers (403
                Forbidden), paired with 72-hour NPC breach dossier readiness.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ====================================================================
       * DUAL-REGION PRICING & 3-DOOR EVALUATION (WCAG 2.4.11 scroll-mt-24)
       * ================================================================== */}
      <section
        id="pricing"
        aria-labelledby="pricing-heading"
        className="scroll-mt-24 border-b border-border/60 bg-background py-16 md:py-24"
      >
        <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-semibold text-brand-teal">
              Transparent dual-region pricing
            </p>
            <h2
              id="pricing-heading"
              className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl"
            >
              Three clear doors in. Zero hidden setup or admin fees.
            </h2>
            <p className="text-base leading-relaxed text-muted-foreground">
              Compare Philippine local billing via HitPay and Global USD billing
              via Paddle MoR, with 20% off annual plans and a simple 10-employee
              minimum.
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
        className="bg-card py-16 md:py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-8 rounded-xl border border-brand-indigo/20 bg-primary-subtle/40 px-6 py-10 sm:px-10 sm:py-12 lg:flex-row lg:items-center">
            <div className="max-w-2xl space-y-2">
              <h2
                id="closing-cta-heading"
                className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
              >
                Ready to retire fragile HR and attendance spreadsheets?
              </h2>
              <p className="text-base leading-relaxed text-muted-foreground">
                Explore the live synthetic workspace in one click, or start your
                7+7 Free Trial with zero setup fees.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/sandbox#trial"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 gap-2 rounded-lg px-5 text-sm font-semibold"
                )}
              >
                <span>Start 7+7 Free Trial</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/sandbox"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-5 text-sm font-semibold text-foreground"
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
