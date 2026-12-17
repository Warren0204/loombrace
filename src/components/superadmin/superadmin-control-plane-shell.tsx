"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Database,
  KeyRound,
  Lock,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Users,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { SuperadminAuditTab } from "@/components/superadmin/superadmin-audit-tab";
import { SuperadminBillingOutboxTab } from "@/components/superadmin/superadmin-billing-outbox-tab";
import { SuperadminRecoveryTab } from "@/components/superadmin/superadmin-recovery-tab";
import {
  useSuperadminState,
  type SuperadminControlNotice,
} from "@/components/superadmin/superadmin-state-provider";
import { SuperadminTenantsTab } from "@/components/superadmin/superadmin-tenants-tab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SUPERADMIN_SESSION_PRESETS } from "@/lib/fixtures/superadmin";
import { formatPlatformStorageBytes } from "@/lib/superadmin/control-plane";
import { cn } from "@/lib/utils";

export interface SuperadminControlPlaneShellProps {
  readonly supportUrl: string;
}

type SuperadminTabId = "tenants" | "recovery" | "billing" | "audit";

function ControlPlaneFeedbackBanner({
  notice,
}: {
  readonly notice: SuperadminControlNotice | null;
}) {
  return (
    <div aria-live="polite" role="status">
      {notice && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border p-4 text-xs leading-relaxed font-medium",
            notice.tone === "error"
              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
              : notice.tone === "success"
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-border bg-surface-subtle text-foreground"
          )}
        >
          {notice.tone === "error" ? (
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {notice.httpStatus !== undefined && (
                <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                  HTTP {notice.httpStatus}
                </span>
              )}
              {notice.code && (
                <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                  {notice.code}
                </span>
              )}
              {notice.auditId && (
                <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-medium">
                  Audit: {notice.auditId}
                </span>
              )}
            </div>
            <p>{notice.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Isolated Platform Superadmin Control Plane Shell (`/superadmin`).
 *
 * Strictly outside `(workspace)/` and `(shell)/`: renders a single-focus
 * topbar with zero tenant sidebar links, zero shared employee 201/PEME state,
 * operator access-guard simulation controls, and `<HelpSheet />` in the exact
 * top-right slot (WCAG 2.2 SC 3.2.6).
 */
export function SuperadminControlPlaneShell({
  supportUrl,
}: SuperadminControlPlaneShellProps) {
  const {
    authMode,
    isLiveMode,
    liveHomeRoute,
    emailProviderMode,
    operatorSession,
    activePresetId,
    accessDecision,
    telemetry,
    tenants,
    auditLogs,
    selectSessionPreset,
    toggleAal2Verified,
    restoreVerifiedSuperadmin,
    probeTenantPiiSnooping,
  } = useSuperadminState();

  const [activeTab, setActiveTab] = React.useState<SuperadminTabId>("tenants");
  const [notice, setNotice] = React.useState<SuperadminControlNotice | null>(
    null
  );

  const sessionPresetItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const preset of SUPERADMIN_SESSION_PRESETS) {
      map[preset.presetId] = preset.label;
    }
    return map;
  }, []);

  const handleSessionPresetChange = (nextPresetId: string) => {
    if (!nextPresetId || nextPresetId === activePresetId) return;
    selectSessionPreset(nextPresetId);
    const matched = SUPERADMIN_SESSION_PRESETS.find(
      (preset) => preset.presetId === nextPresetId
    );
    if (matched) {
      setNotice({
        tone:
          matched.session.actorRole === "PLATFORM_SUPERADMIN" &&
          matched.session.aal2Verified &&
          !matched.session.isSandboxSession
            ? "success"
            : "error",
        httpStatus:
          matched.session.actorRole === "PLATFORM_SUPERADMIN" &&
          matched.session.aal2Verified &&
          !matched.session.isSandboxSession
            ? 200
            : 403,
        message: `Switched control-plane session probe to ${matched.label}.`,
      });
    }
  };

  const handleHeaderPiiProbe = async () => {
    const targetOrg = tenants[0] ?? {
      org_id: "org-cebuwave",
      org_name: "CebuWave Operations Inc.",
    };
    const outcome = await probeTenantPiiSnooping({
      targetOrgId: targetOrg.org_id,
      resourceType: "HEALTH_PEME",
    });

    setNotice({
      tone: "error",
      httpStatus: outcome.httpStatus,
      code: outcome.code,
      auditId: outcome.auditId,
      message: outcome.message,
    });
  };

  const isSuperadminRole =
    operatorSession.actorRole === "PLATFORM_SUPERADMIN" &&
    !operatorSession.isSandboxSession;

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {/* Calm, Authoritative Single-Focus Control Plane Topbar */}
      <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-2 px-4 py-2 sm:gap-3 sm:px-6">
          {/* Left: Brand Logo + Platform Control Plane Tag */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="inline-flex min-h-11 shrink-0 items-center">
              <LoombraceLogo size="md" />
            </div>

            <Separator
              orientation="vertical"
              className="hidden h-6 bg-border sm:block"
            />

            <Badge
              variant="secondary"
              className="hidden items-center gap-1.5 rounded-md border border-primary/30 bg-primary-subtle px-2.5 py-0.5 text-[11px] font-semibold text-primary sm:inline-flex"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>Platform Control Plane</span>
            </Badge>
          </div>

          {/* Right: Operator Session Controls + Exact Top-Right HelpSheet (WCAG 3.2.6) */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {authMode === "LIVE_SUPERADMIN" ? (
              <div className="hidden items-center gap-2 sm:flex">
                <Badge
                  variant="secondary"
                  className="inline-flex items-center gap-1.5 rounded-md border border-status-working-border bg-status-working-bg px-2.5 py-1 font-mono text-[11px] font-semibold text-status-working-fg"
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  <span>AAL2 Verified</span>
                </Badge>
                <span className="max-w-56 truncate rounded-lg border border-border-strong bg-surface-subtle/60 px-3 py-1.5 font-mono text-xs font-semibold text-foreground">
                  {operatorSession.actorEmail}
                </span>
              </div>
            ) : authMode === "PREVIEW" ? (
              <>
                {isSuperadminRole && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      toggleAal2Verified();
                      setNotice({
                        tone: operatorSession.aal2Verified ? "error" : "success",
                        httpStatus: operatorSession.aal2Verified ? 403 : 200,
                        code: operatorSession.aal2Verified
                          ? "403_SUPERADMIN_AAL2_REQUIRED"
                          : "200_SUPERADMIN_AUTHORIZED",
                        message: operatorSession.aal2Verified
                          ? "AAL2 MFA toggled to unverified — control-plane operations are now hard-blocked (403)."
                          : "AAL2 MFA verified — Platform Superadmin control-plane access restored (200).",
                      });
                    }}
                    className={cn(
                      "hidden min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border px-3 text-xs font-semibold lg:inline-flex",
                      operatorSession.aal2Verified
                        ? "border-status-working-border bg-status-working-bg text-status-working-fg hover:bg-status-working-bg/80"
                        : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg hover:bg-status-overbreak-bg/80"
                    )}
                    aria-pressed={operatorSession.aal2Verified}
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    <span>
                      {operatorSession.aal2Verified
                        ? "AAL2 Verified"
                        : "AAL2 Unverified"}
                    </span>
                  </Button>
                )}

                <div className="hidden items-center sm:flex">
                  <label
                    htmlFor="superadmin-session-probe-desktop"
                    className="sr-only"
                  >
                    Operator session and access-guard probe selector
                  </label>
                  <Select
                    items={sessionPresetItems}
                    value={activePresetId}
                    onValueChange={(value) => {
                      if (value) handleSessionPresetChange(value);
                    }}
                  >
                    <SelectTrigger
                      id="superadmin-session-probe-desktop"
                      aria-label="Operator session probe selector"
                      className="min-h-11 w-64 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground md:w-72"
                    >
                      <ShieldCheck
                        className="size-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <SelectValue placeholder="Select operator session" />
                    </SelectTrigger>
                    <SelectContent align="end">
                      {SUPERADMIN_SESSION_PRESETS.map((preset) => (
                        <SelectItem key={preset.presetId} value={preset.presetId}>
                          {preset.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            ) : (
              <span className="hidden max-w-56 truncate rounded-lg border border-border-strong bg-surface-subtle/60 px-3 py-1.5 font-mono text-xs font-semibold text-foreground sm:inline-block">
                {operatorSession.actorEmail}
              </span>
            )}

            <SignOutButton
              label="Sign Out"
              variant="outline"
              className="border-border-strong bg-card px-3 font-semibold text-foreground hover:bg-muted/60"
            />

            {/* WCAG 2.2 SC 3.2.6 Consistent Help in exact top-right slot */}
            <HelpSheet supportUrl={supportUrl} />
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl flex-1 scroll-mt-24 space-y-6 px-4 py-6 sm:px-6 sm:py-8"
      >
        {/* Mobile Operator Session Controls (< 640px — Preview Mode Only) */}
        {authMode === "PREVIEW" && (
          <div className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 sm:hidden">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="superadmin-session-probe-mobile"
                className="text-xs font-semibold text-foreground"
              >
                Operator Session Guard Probe
              </label>
              <Badge
                variant="secondary"
                className="rounded-md border border-primary/30 bg-primary-subtle px-2 py-0.5 text-[10px] font-semibold text-primary"
              >
                Platform Control Plane
              </Badge>
            </div>
            <Select
              items={sessionPresetItems}
              value={activePresetId}
              onValueChange={(value) => {
                if (value) handleSessionPresetChange(value);
              }}
            >
              <SelectTrigger
                id="superadmin-session-probe-mobile"
                aria-label="Mobile operator session probe selector"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              >
                <SelectValue placeholder="Select operator session" />
              </SelectTrigger>
              <SelectContent align="start">
                {SUPERADMIN_SESSION_PRESETS.map((preset) => (
                  <SelectItem key={preset.presetId} value={preset.presetId}>
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Access Guard Gate: 403 Forbidden for Non-Superadmin, Sandbox, or Unverified AAL2 */}
        {!accessDecision.allowed ? (
          <section
            aria-labelledby="superadmin-forbidden-heading"
            className="mx-auto max-w-2xl py-4 sm:py-8"
          >
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
              <CardHeader className="space-y-3 border-b border-border pb-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="gap-1.5 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-3 py-1 font-mono text-xs font-semibold text-status-overbreak-fg"
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    <span>403 Forbidden</span>
                  </Badge>
                  <Badge
                    variant="outline"
                    className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                  >
                    {accessDecision.code}
                  </Badge>
                </div>

                <CardTitle>
                  <h1
                    id="superadmin-forbidden-heading"
                    className="font-heading text-2xl font-bold tracking-tight text-foreground"
                  >
                    Platform Control Plane Access Restricted
                  </h1>
                </CardTitle>
                <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                  {accessDecision.message}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4 pt-5">
                <dl className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/50 px-4 text-xs">
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      Simulated Actor Role
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {operatorSession.actorRole} ({operatorSession.actorEmail})
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      NIST SP 800-63B-4 AAL2 MFA
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {operatorSession.aal2Verified
                        ? "VERIFIED"
                        : "UNVERIFIED (REQUIRED)"}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      Session Origin
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {operatorSession.isSandboxSession
                        ? "SANDBOX_SESSION (BLOCKED)"
                        : "PRODUCTION_CONTROL_PLANE"}
                    </dd>
                  </div>
                </dl>

                <div
                  role="note"
                  className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-4 text-xs leading-relaxed text-muted-foreground"
                >
                  <Lock
                    className="mt-0.5 size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <p>
                    <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                      /superadmin
                    </code>{" "}
                    is isolated outside tenant workspaces and enforces{" "}
                    <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                      evaluateSuperadminAccess()
                    </code>{" "}
                    at both the shell boundary and every state mutation. Zero
                    tenant 201 binaries or PEME records are mounted here.
                  </p>
                </div>
              </CardContent>

              <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                {authMode === "PREVIEW" ? (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Return to verified Superadmin operator mode to continue
                      inspecting control-plane workflows.
                    </p>
                    <Button
                      type="button"
                      onClick={() => {
                        restoreVerifiedSuperadmin();
                        setNotice({
                          tone: "success",
                          httpStatus: 200,
                          code: "200_SUPERADMIN_AUTHORIZED",
                          message:
                            "Restored verified PLATFORM_SUPERADMIN session with AAL2 MFA active.",
                        });
                      }}
                      className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      <span>Restore Verified Superadmin (AAL2)</span>
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      {authMode === "LIVE_AAL2_REQUIRED"
                        ? "Complete NIST SP 800-63B-4 AAL2 MFA verification to unlock the live Platform Control Plane."
                        : "Your signed-in account is scoped to a tenant workspace and cannot access Platform Control Plane routes."}
                    </p>
                    <Link
                      href={liveHomeRoute ?? "/dashboard"}
                      className="inline-flex min-h-11 min-w-11 scroll-mt-24 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      <span>
                        {authMode === "LIVE_AAL2_REQUIRED"
                          ? "Complete AAL2 Verification"
                          : "Return to Authorized Workspace"}
                      </span>
                    </Link>
                  </>
                )}
              </CardFooter>
            </Card>
          </section>
        ) : (
          <>
            {/* Operator Guard Header */}
            <section
              aria-labelledby="superadmin-heading"
              className="rounded-xl border border-border bg-card p-5 sm:p-6"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant="secondary"
                      className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                    >
                      <ShieldCheck className="size-3.5" aria-hidden="true" />
                      <span>PLATFORM_SUPERADMIN · AAL2 Verified</span>
                    </Badge>
                    <Badge
                      variant="outline"
                      className="gap-1.5 rounded-full border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-[11px] font-semibold text-accent-foreground"
                    >
                      <Lock className="size-3" aria-hidden="true" />
                      <span>Zero Tenant 201 / PEME Access</span>
                    </Badge>
                    {isLiveMode && emailProviderMode && (
                      <Badge
                        variant="outline"
                        className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                      >
                        Email Provider: {emailProviderMode}
                      </Badge>
                    )}
                  </div>

                  <h1
                    id="superadmin-heading"
                    className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
                  >
                    Platform Control Plane
                  </h1>
                  <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
                    Isolated multi-tenant lifecycle governance, structured{" "}
                    <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs text-foreground">
                      organization_entitlements
                    </code>{" "}
                    caps, Dual-Proof Hostile Sole-Owner Recovery, billing outbox
                    operations, and append-only Superadmin auditing.
                  </p>
                </div>

                {/* Interactive Access-Guard Probe Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  {authMode === "PREVIEW" && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleSessionPresetChange("tenant-org-owner")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                      >
                        <ShieldOff
                          className="size-3.5 text-destructive"
                          aria-hidden="true"
                        />
                        <span>Simulate Non-Superadmin 403</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleSessionPresetChange("superadmin-no-aal2")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                      >
                        <KeyRound
                          className="size-3.5 text-status-break-fg"
                          aria-hidden="true"
                        />
                        <span>Simulate Unverified AAL2 403</span>
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleHeaderPiiProbe()}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/50 px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    <span>Test Tenant 201/PEME Snooping (403)</span>
                  </Button>
                </div>
              </div>
            </section>

            {/* 4 Clean Aggregate KPI Telemetry Cards (Zero Employee PII) */}
            <section
              aria-label="Platform telemetry summary"
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <Card className="border border-border bg-card">
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>Active Tenants</span>
                    <Building2
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                  </CardDescription>
                  <CardTitle className="font-heading text-2xl font-bold tabular-nums text-foreground">
                    {telemetry.activeTenantCount}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      / {telemetry.totalTenants} total
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0 text-xs text-muted-foreground">
                  {telemetry.statusCounts.SUBSCRIBED_ACTIVE} subscribed ·{" "}
                  {telemetry.statusCounts.GUIDED_PILOT} pilot ·{" "}
                  {telemetry.statusCounts.TRIAL_ACTIVE} trial ·{" "}
                  {telemetry.statusCounts.READ_ONLY_ARCHIVE} archive
                </CardContent>
              </Card>

              <Card className="border border-border bg-card">
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>Subscribed &amp; Pilot Seats</span>
                    <Users
                      className="size-4 text-brand-teal"
                      aria-hidden="true"
                    />
                  </CardDescription>
                  <CardTitle className="font-heading text-2xl font-bold tabular-nums text-foreground">
                    {telemetry.subscribedAndPilotSeats}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      / {telemetry.totalSeatCapacity} cap
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0 text-xs text-muted-foreground">
                  {telemetry.totalActiveSeats} active seats across all
                  organizations (zero employee PII)
                </CardContent>
              </Card>

              <Card className="border border-border bg-card">
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>Aggregate Storage Used</span>
                    <Database
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                  </CardDescription>
                  <CardTitle className="font-heading text-2xl font-bold tabular-nums text-foreground">
                    {formatPlatformStorageBytes(telemetry.totalStorageUsedBytes)}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      /{" "}
                      {formatPlatformStorageBytes(
                        telemetry.totalStorageAllocatedBytes
                      )}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 pt-0">
                  <Progress
                    value={telemetry.storageUtilizationPct}
                    aria-label="Aggregate platform storage utilization"
                    className="gap-1"
                  />
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {telemetry.storageUtilizationPct}% allocated across private
                    tenant buckets
                  </p>
                </CardContent>
              </Card>

              <Card className="border border-border bg-card">
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>Failed &amp; Dead-Letter Jobs</span>
                    <Activity
                      className={cn(
                        "size-4",
                        telemetry.failedAndDeadLetterCount > 0
                          ? "text-status-overbreak-dot"
                          : "text-status-working-dot"
                      )}
                      aria-hidden="true"
                    />
                  </CardDescription>
                  <CardTitle className="font-heading text-2xl font-bold tabular-nums text-foreground">
                    {telemetry.failedAndDeadLetterCount}
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0 text-xs text-muted-foreground">
                  {telemetry.deadLetterCount} dead-letter ·{" "}
                  {telemetry.failedRetryCount} retry ·{" "}
                  {telemetry.upcomingExpirations.length} upcoming
                  trial/archive deadlines
                </CardContent>
              </Card>
            </section>

            {/* Live Status Feedback Banner */}
            <ControlPlaneFeedbackBanner notice={notice} />

            {/* 4 Focused @base-ui/react Control Plane Tabs */}
            <Tabs
              value={activeTab}
              onValueChange={(value) => {
                if (
                  value === "tenants" ||
                  value === "recovery" ||
                  value === "billing" ||
                  value === "audit"
                ) {
                  setActiveTab(value);
                }
              }}
              className="gap-5"
            >
              <TabsList
                aria-label="Platform control plane sections"
                className="flex h-auto w-full flex-wrap justify-start gap-1.5 rounded-xl border border-border bg-surface-subtle p-1.5 group-data-horizontal/tabs:h-auto"
              >
                <TabsTrigger
                  value="tenants"
                  className="min-h-11 min-w-11 flex-none scroll-mt-24 gap-2 rounded-lg px-4 py-2 text-xs font-semibold data-active:bg-card data-active:text-primary"
                >
                  <Building2 className="size-4" aria-hidden="true" />
                  <span>Tenant Directory ({tenants.length})</span>
                </TabsTrigger>
                <TabsTrigger
                  value="recovery"
                  className="min-h-11 min-w-11 flex-none scroll-mt-24 gap-2 rounded-lg px-4 py-2 text-xs font-semibold data-active:bg-card data-active:text-primary"
                >
                  <KeyRound className="size-4" aria-hidden="true" />
                  <span>Dual-Proof Hostile Recovery</span>
                </TabsTrigger>
                <TabsTrigger
                  value="billing"
                  className="min-h-11 min-w-11 flex-none scroll-mt-24 gap-2 rounded-lg px-4 py-2 text-xs font-semibold data-active:bg-card data-active:text-primary"
                >
                  <CreditCard className="size-4" aria-hidden="true" />
                  <span>
                    Billing &amp; Outbox ({telemetry.failedAndDeadLetterCount})
                  </span>
                </TabsTrigger>
                <TabsTrigger
                  value="audit"
                  className="min-h-11 min-w-11 flex-none scroll-mt-24 gap-2 rounded-lg px-4 py-2 text-xs font-semibold data-active:bg-card data-active:text-primary"
                >
                  <ScrollText className="size-4" aria-hidden="true" />
                  <span>Superadmin Audit ({auditLogs.length})</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="tenants" className="space-y-4">
                <SuperadminTenantsTab onNotice={setNotice} />
              </TabsContent>

              <TabsContent value="recovery" className="space-y-4">
                <SuperadminRecoveryTab onNotice={setNotice} />
              </TabsContent>

              <TabsContent value="billing" className="space-y-4">
                <SuperadminBillingOutboxTab onNotice={setNotice} />
              </TabsContent>

              <TabsContent value="audit" className="space-y-4">
                <SuperadminAuditTab onNotice={setNotice} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            Loombrace Platform Control Plane · Isolated Operator Boundary · Zero
            Tenant 201 or PEME Access
          </p>
          <p className="font-mono text-[11px]">
            NIST SP 800-63B-4 AAL2 · RA 10173 Data Minimization · WCAG 2.2 AA
          </p>
        </div>
      </footer>
    </div>
  );
}
