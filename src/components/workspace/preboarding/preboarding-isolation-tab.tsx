"use client";

import * as React from "react";
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import type { PreBoardingPortalNotice } from "@/components/workspace/preboarding/preboarding-portal-shell";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import {
  evaluatePreBoardingEndpointAccess,
  PREBOARDING_WHITELISTED_PREFIXES,
  type PreBoardingEndpointAccessDecision,
} from "@/lib/workspace/preboarding";

export interface PreBoardingIsolationTabProps {
  readonly hire: WorkspacePreBoardingHire;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

const BLOCKED_INTERNAL_PROBES = [
  { label: "/dashboard", path: "/dashboard" },
  { label: "/roster", path: "/roster" },
  { label: "/operations", path: "/operations" },
  { label: "/vault", path: "/vault" },
  { label: "/api/attendance", path: "/api/attendance" },
  { label: "/api/directory", path: "/api/directory" },
  { label: "/api/org-units", path: "/api/org-units" },
  {
    label: "/api/vault-201/doc-hr-peme-ops",
    path: "/api/vault-201/doc-hr-peme-ops",
  },
] as const;

/**
 * Tab 4 — Portal Isolation & Account Security (`E-01` / `SEC-04`).
 * Displays whitelisted candidate endpoints, explains Day-1 atomic identity
 * promotion and session revocation, and provides interactive 403 boundary probes.
 */
export function PreBoardingIsolationTab({
  hire,
  onNotify,
}: PreBoardingIsolationTabProps) {
  const [lastProbe, setLastProbe] =
    React.useState<PreBoardingEndpointAccessDecision | null>(null);

  const handleProbeBlockedEndpoint = (targetPath: string) => {
    const decision = evaluatePreBoardingEndpointAccess(targetPath);
    setLastProbe(decision);
    onNotify({
      tone: decision.allowed ? "success" : "error",
      code: decision.allowed ? "200_ALLOWED" : decision.code,
      message: decision.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Default-Deny Endpoint Whitelist Card */}
      <Card className="border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="size-4 text-brand-teal"
                aria-hidden="true"
              />
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Pre-Boarding Sandbox Boundary (Default-Deny)
                </h2>
              </CardTitle>
            </div>
            <Badge
              variant="secondary"
              className="rounded-full border border-brand-teal/30 bg-brand-teal-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-accent-foreground"
            >
              PRE_BOARDING · Zero Internal Access
            </Badge>
          </div>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Until Day-1 identity promotion completes, your candidate session (
            <code className="font-mono text-foreground">
              {hire.emp_personal_email}
            </code>
            ) is strictly isolated to your own checklist and Day-1 signing
            packet. Internal staff directories, shift boards, org units, and HR
            vault endpoints return{" "}
            <code className="font-mono font-semibold text-foreground">
              403_PRE_BOARDING_SANDBOX_ISOLATED
            </code>
            .
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Whitelisted Candidate Endpoints Only
            </h3>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {PREBOARDING_WHITELISTED_PREFIXES.map((prefix) => (
                <li
                  key={prefix}
                  className="flex items-center gap-2 rounded-xl border border-status-working-border/70 bg-status-working-bg/50 px-3.5 py-2.5 font-mono text-xs font-semibold text-status-working-fg"
                >
                  <CheckCircle2
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">{prefix}</span>
                </li>
              ))}
            </ul>
          </div>

          <Separator className="bg-border/60" />

          {/* Interactive 403 Boundary Probes */}
          <div className="space-y-3">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground">
                Test Blocked Internal Routes &amp; APIs (403)
              </h3>
              <p className="text-xs text-muted-foreground">
                Verify default-deny enforcement against internal workspace
                routes and API endpoints. Every non-whitelisted request fails
                closed with zero metadata disclosure.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {BLOCKED_INTERNAL_PROBES.map((probe) => (
                <Button
                  key={probe.path}
                  type="button"
                  variant="outline"
                  onClick={() => handleProbeBlockedEndpoint(probe.path)}
                  className="min-h-11 min-w-11 scroll-mt-24 justify-start gap-2 rounded-lg border-status-overbreak-border bg-card px-3 font-mono text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                >
                  <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{probe.label}</span>
                </Button>
              ))}
            </div>

            <div aria-live="polite" role="status">
              {lastProbe && !lastProbe.allowed && (
                <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs leading-relaxed text-status-overbreak-fg">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <ShieldAlert
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="rounded bg-card/90 px-2 py-0.5 font-mono text-[11px] font-semibold">
                      HTTP {lastProbe.httpStatus} · {lastProbe.code}
                    </span>
                    <span className="font-mono text-[11px]">
                      Target: {lastProbe.requestedPath}
                    </span>
                  </div>
                  <p className="font-medium">{lastProbe.message}</p>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Day-1 Atomic Identity Promotion & Session Revocation Explainer */}
      <Card className="border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <CardTitle>
            <h2 className="font-heading text-base font-semibold text-foreground">
              What Happens on Day 1? (Identity Promotion &amp; Session
              Revocation)
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Your pre-boarding portal automatically transitions into an active
            employee workspace once HR verifies your checklist and IT issues
            your corporate mailbox.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-5 sm:p-6">
          <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <li className="space-y-1.5 rounded-xl border border-border/70 bg-surface-subtle/50 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-brand-indigo">
                  Step 1
                </span>
                <ArrowRight
                  className="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </div>
              <p className="text-sm font-semibold text-foreground">
                SPI-Stripped IT Account Handoff
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                HR dispatches only 6 operational fields (name, title, unit,
                manager, start date, proposed email) to IT. Zero government IDs
                or PEME records leave HR.
              </p>
            </li>

            <li className="space-y-1.5 rounded-xl border border-border/70 bg-surface-subtle/50 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-brand-indigo">
                  Step 2
                </span>
                <ArrowRight
                  className="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
              </div>
              <p className="text-sm font-semibold text-foreground">
                Atomic Identity Promotion
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Your active login switches to your verified corporate email, and
                your personal email ({hire.emp_personal_email}) is archived to{" "}
                <code className="font-mono text-foreground">
                  emp_recovery_exit_email
                </code>
                .
              </p>
            </li>

            <li className="space-y-1.5 rounded-xl border border-border/70 bg-surface-subtle/50 p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-brand-teal">
                  Step 3
                </span>
                <Lock className="size-3.5 text-brand-teal" aria-hidden="true" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                100% Pre-Boarding Session Revocation
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                All pre-boarding tokens are immediately revoked (
                <code className="font-mono text-foreground">
                  401_PREBOARDING_SESSION_REVOKED
                </code>
                ) so your active workspace opens cleanly under corporate
                credentials at <code className="font-mono">/login</code>.
              </p>
            </li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
