import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Coffee,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  ENTITLEMENT_CATALOG,
  PRICING_CATALOG,
  WORKFLOW_WALKTHROUGH,
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Live Demo Sandbox",
  description:
    "Sprint 0 UI-first interactive sandbox entry point for Loombrace using synthetic PH SME and BPO mock fixtures with zero real PII.",
};

export default function SandboxPage() {
  const workingCount = WORKFLOW_WALKTHROUGH.liveShift.records.filter(
    (record) => record.status === "working"
  ).length;
  const breakCount = WORKFLOW_WALKTHROUGH.liveShift.records.filter(
    (record) => record.status === "on_break"
  ).length;
  const overbreakCount = WORKFLOW_WALKTHROUGH.liveShift.records.filter(
    (record) => record.status === "overbreak"
  ).length;

  return (
    <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
      <section className="border-b border-border bg-card py-12 sm:py-16">
        <div className="mx-auto max-w-7xl space-y-6 px-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="inline-flex min-h-11 min-w-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-brand-indigo transition-colors hover:bg-primary-subtle/60"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to Loombrace Overview</span>
          </Link>

          <div className="max-w-3xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="border-brand-indigo/30 bg-primary-subtle px-3 py-1 text-xs font-semibold text-brand-indigo"
              >
                Sprint 0 · UI-First Placeholder Workspace
              </Badge>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-3 py-1 font-mono text-xs font-medium text-muted-foreground">
                <Lock className="size-3.5 text-brand-teal" aria-hidden="true" />
                <span>Static Mock Fixtures · Zero Database · Zero Real PII</span>
              </span>
            </div>

            <h1 className="font-heading text-3xl font-bold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
              Loombrace Live Demo Sandbox
            </h1>

            <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">
              This Sprint 0 entry point previews our synthetic{" "}
              <span className="font-semibold text-foreground">
                {WORKFLOW_WALKTHROUGH.tenantLabel}
              </span>{" "}
              evaluation environment before Sprint 1 activates persistent authentication,
              PostgreSQL RLS tenant isolation, and live billing webhooks.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/#workflow"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 gap-2 px-5 text-sm font-semibold"
                )}
              >
                <span>Launch 60-Second Walkthrough</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/#pricing"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-h-11 min-w-11 border-border-strong px-5 text-sm font-semibold text-foreground"
                )}
              >
                Compare PH &amp; Global Pricing
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-background py-12 sm:py-16">
        <div className="mx-auto max-w-7xl space-y-10 px-4 sm:px-6 lg:px-8">
          {/* Pre-loaded Synthetic Dataset Summary */}
          <Card className="border border-border bg-card shadow-xs ring-0">
            <CardHeader className="border-b border-border bg-surface-subtle/60 p-5 sm:p-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <p className="font-mono text-xs font-semibold text-brand-teal uppercase">
                    Pre-Loaded Synthetic Tenant Dataset
                  </p>
                  <CardTitle className="text-lg font-semibold text-foreground">
                    {WORKFLOW_WALKTHROUGH.waveLabel}
                  </CardTitle>
                  <CardDescription className="text-sm text-muted-foreground">
                    Deterministic mock records ready for UI inspection, keyboard navigation
                    verification, and compliance walkthroughs.
                  </CardDescription>
                </div>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-mono text-xs font-semibold text-foreground">
                  <Layers className="size-3.5 text-brand-indigo" aria-hidden="true" />
                  <span>4 Pipeline Stages Active</span>
                </span>
              </div>
            </CardHeader>

            <CardContent className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
              <div className="rounded-xl border border-border bg-background p-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Sample Candidate
                </p>
                <p className="mt-1 text-sm font-semibold text-foreground">
                  {WORKFLOW_WALKTHROUGH.candidate.name}
                </p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.candidate.employeeCode}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-background p-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Auto IT Ticket
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-foreground">
                  {WORKFLOW_WALKTHROUGH.itTicket.ticketId}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.itTicket.tasks.length} provisioning checks staged
                </p>
              </div>

              <div className="rounded-xl border border-border bg-background p-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  PEME Health Vault
                </p>
                <p className="mt-1 text-sm font-semibold text-accent-foreground">
                  RA 10173 Isolated
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  HR sees clearance status only
                </p>
              </div>

              <div className="rounded-xl border border-border bg-background p-4">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Live Break Telemetry
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2 py-0.5 text-[11px] font-semibold text-status-working-fg">
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>Working {workingCount}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2 py-0.5 text-[11px] font-semibold text-status-break-fg">
                    <Coffee className="size-3" aria-hidden="true" />
                    <span>Break {breakCount}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2 py-0.5 text-[11px] font-semibold text-status-overbreak-fg">
                    <AlertTriangle className="size-3" aria-hidden="true" />
                    <span>Over {overbreakCount}</span>
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Trial & Guided Rollout Anchor Targets (WCAG 2.4.11 scroll-mt-24) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card
              id="trial"
              className="scroll-mt-24 flex flex-col justify-between border-2 border-brand-indigo bg-card shadow-xs ring-0"
            >
              <div>
                <CardHeader className="space-y-2 p-6 pb-4">
                  <div className="flex items-center gap-2 text-brand-indigo">
                    <Sparkles className="size-4" aria-hidden="true" />
                    <span className="font-mono text-xs font-semibold uppercase">
                      7+7 Free Trial Path
                    </span>
                  </div>
                  <CardTitle className="text-xl font-semibold text-foreground">
                    14-Day Guided Trial Activation (Sprint 1 Ready)
                  </CardTitle>
                  <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                    Start with 7 days of full workspace access, then unlock 7 additional
                    days automatically once your first 201 checklist and shift break rule
                    are configured.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 px-6 pb-6">
                  <div className="rounded-xl border border-border bg-background p-4 text-xs text-muted-foreground">
                    <p className="font-semibold text-foreground">
                      Transparent Regional Billing When Ready:
                    </p>
                    <p className="mt-1 leading-relaxed">
                      Philippines: {PRICING_CATALOG.regions.ph.currencySymbol}
                      {PRICING_CATALOG.regions.ph.introductoryRate?.monthlyPerSeat}/emp/mo
                      12-month Founding Partner rate (
                      {PRICING_CATALOG.regions.ph.currencySymbol}
                      {PRICING_CATALOG.regions.ph.standardMonthlyPerSeat}/emp standard,
                      10-emp min, 20% off annual, ₱0 setup/admin tax via HitPay). Global:{" "}
                      {PRICING_CATALOG.regions.global.currencySymbol}
                      {PRICING_CATALOG.regions.global.standardMonthlyPerSeat}/emp/mo USD
                      via Paddle MoR.
                    </p>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Account registration, tenant creation, and live HitPay/Paddle webhooks
                    unlock in Sprint 1 alongside PostgreSQL RLS enforcement.
                  </p>
                </CardContent>
              </div>
              <CardFooter className="border-t border-border bg-surface-subtle/50 p-6">
                <Link
                  href="/#pricing"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 w-full justify-center gap-2 px-4 text-sm font-semibold"
                  )}
                >
                  <span>Estimate Team Pricing</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardFooter>
            </Card>

            <Card
              id="guided"
              className="scroll-mt-24 flex flex-col justify-between border border-border bg-card shadow-xs ring-0"
            >
              <div>
                <CardHeader className="space-y-2 p-6 pb-4">
                  <div className="flex items-center gap-2 text-brand-teal">
                    <ClipboardList className="size-4" aria-hidden="true" />
                    <span className="font-mono text-xs font-semibold uppercase">
                      Compliance &amp; Rollout Checklist
                    </span>
                  </div>
                  <CardTitle className="text-xl font-semibold text-foreground">
                    DPO, IT &amp; Legal Evaluation Packet
                  </CardTitle>
                  <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                    Key architecture checks teams review before migrating off HR and
                    attendance spreadsheets:
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2.5 px-6 pb-6">
                  {(
                    [
                      "peme_health_isolation",
                      "retention_4tier_legal_hold",
                      "esign_ra8792_enf_handoff",
                      "dole_do238_audit_exports",
                      "dbnms_asir_incident_ready",
                    ] as const
                  ).map((key) => {
                    const capability = ENTITLEMENT_CATALOG[key];
                    return (
                      <div
                        key={capability.key}
                        className="flex items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs"
                      >
                        <ShieldCheck
                          className="mt-0.5 size-4 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-semibold text-foreground">
                            {capability.label}
                          </p>
                          <p className="mt-0.5 text-muted-foreground">
                            {capability.detail}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </div>
              <CardFooter className="border-t border-border bg-surface-subtle/50 p-6">
                <Link
                  href="/#compliance"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full justify-center gap-2 border-border-strong px-4 text-sm font-semibold text-foreground"
                  )}
                >
                  <span>Review Full Compliance Grid</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardFooter>
            </Card>
          </div>

          <Separator />

          <div
            id="help"
            className="scroll-mt-24 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground"
          >
            <p className="font-semibold text-foreground">
              Need keyboard or evaluation assistance?
            </p>
            <p className="mt-1 leading-relaxed">
              Open the <strong className="text-foreground">Help</strong> drawer in the
              sticky top navigation bar at any time (consistent across all routes per WCAG
              3.2.6) for keyboard navigation shortcuts and quick evaluation links.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
