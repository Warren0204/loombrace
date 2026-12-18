"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  FileSignature,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
  User,
  UserCheck,
  Users,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { PreBoardingChecklistTab } from "@/components/workspace/preboarding/preboarding-checklist-tab";
import { PreBoardingEsignTab } from "@/components/workspace/preboarding/preboarding-esign-tab";
import { PreBoardingIsolationTab } from "@/components/workspace/preboarding/preboarding-isolation-tab";
import { PreBoardingProfileTab } from "@/components/workspace/preboarding/preboarding-profile-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import { computeCandidateReadinessSummary } from "@/lib/workspace/preboarding";

export interface PreBoardingPortalNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

export interface PreBoardingPortalShellProps {
  readonly supportUrl: string;
}

type PreBoardingTabId = "profile" | "checklist" | "esign" | "isolation";

function PortalFeedbackBanner({
  notice,
}: {
  readonly notice: PreBoardingPortalNotice | null;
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
            {notice.code && (
              <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                {notice.code}
              </span>
            )}
            <p>{notice.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Isolated Pre-Boarding Portal Shell (`/preboarding`).
 *
 * Strictly outside `(shell)/`: renders a calm, mobile-first single-focus
 * topbar with zero internal workspace navigation links while sharing live
 * React-memory state with `/onboarding`, `/vault`, `/team`, and `/compliance`.
 */
export function PreBoardingPortalShell({
  supportUrl,
}: PreBoardingPortalShellProps) {
  const {
    isPreBoardingLive,
    preBoardingAssignedUnitName,
    preBoardingAssignedManagerName,
    organization,
    orgUnits,
    employees,
    preBoardingHires,
    preBoardingCandidates,
    selectedPreBoardingHireId,
    selectPreBoardingCandidate,
    submitPreBoardingDocument,
  } = useWorkspaceState();

  const [activeTab, setActiveTab] = React.useState<PreBoardingTabId>("profile");
  const [notice, setNotice] = React.useState<PreBoardingPortalNotice | null>(
    null
  );

  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const candidateByHireId = React.useMemo(
    () => new Map(preBoardingCandidates.map((c) => [c.pre_emp_id, c])),
    [preBoardingCandidates]
  );

  const activeHire =
    preBoardingHires.find((h) => h.pre_emp_id === selectedPreBoardingHireId) ??
    preBoardingHires[0] ??
    null;

  const activeCandidate = activeHire
    ? (candidateByHireId.get(activeHire.pre_emp_id) ??
      preBoardingCandidates[0] ??
      null)
    : null;

  const switcherItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const hire of preBoardingHires) {
      const statusSuffix =
        hire.emp_lifecycle_status === "ACTIVE"
          ? "Promoted · Revoked"
          : `${Math.min(
              100,
              Math.round(
                (hire.pre_checklist_completed /
                  Math.max(1, hire.pre_checklist_total)) *
                  100
              )
            )}%`;
      map[hire.pre_emp_id] = `${hire.emp_legal_full_name} · ${statusSuffix}`;
    }
    return map;
  }, [preBoardingHires]);

  const handleCandidateSwitch = (nextHireId: string) => {
    if (!nextHireId || nextHireId === activeHire?.pre_emp_id) return;
    selectPreBoardingCandidate(nextHireId);
    const nextHire = preBoardingHires.find((h) => h.pre_emp_id === nextHireId);
    setNotice({
      tone: "neutral",
      message: nextHire
        ? `Previewing Pre-Boarding session for ${nextHire.emp_legal_full_name} (${nextHire.emp_personal_email}).`
        : "Switched candidate pre-boarding session.",
    });
  };

  if (!activeHire || !activeCandidate) {
    return null;
  }

  const assignedUnit = unitById.get(activeHire.emp_ou_id);
  const assignedManager = employeeById.get(activeHire.emp_reports_to_emp_id);
  const resolvedUnitName =
    preBoardingAssignedUnitName ??
    assignedUnit?.ou_name ??
    (isPreBoardingLive ? "Assigned Unit" : activeHire.emp_ou_id);
  const resolvedManagerName =
    preBoardingAssignedManagerName ??
    assignedManager?.emp_legal_full_name ??
    (isPreBoardingLive ? "Assigned Manager" : activeHire.emp_reports_to_emp_id);
  const isPromotedRevoked =
    activeHire.emp_lifecycle_status === "ACTIVE" ||
    activeCandidate.pre_status === "PROMOTED_ACTIVE";

  const readiness = computeCandidateReadinessSummary({
    checklistSlots: activeCandidate.checklistSlots,
    envelopes: activeCandidate.envelopes,
    profile: activeCandidate.profile,
  });

  const handleProbeRevokedSession401 = async () => {
    const firstSlot = activeCandidate.checklistSlots[0];
    if (!firstSlot) return;
    const result = await submitPreBoardingDocument(
      activeHire.pre_emp_id,
      firstSlot.slot_id,
      {
        fileName: "post-promotion-attempt.pdf",
        mimeType: "application/pdf",
        magicHeaderSignature: "%PDF-1.7",
        sizeBytes: 312_000,
      }
    );
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {/* Calm Single-Focus Candidate Topbar (Zero Internal Workspace Navigation) */}
      <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-2 px-4 py-2 sm:gap-3 sm:px-6">
          {/* Left: Logo + Tenant Name + Pre-Boarding Portal Scope Tag */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <div className="inline-flex min-h-11 shrink-0 items-center">
              <LoombraceLogo size="md" />
            </div>

            <Separator
              orientation="vertical"
              className="hidden h-6 bg-border sm:block"
            />

            <div className="hidden min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground md:flex">
              <Building2
                className="size-3.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span className="max-w-44 truncate">{organization.org_name}</span>
            </div>

            <Badge
              variant="secondary"
              className="hidden rounded-md border border-brand-teal/35 bg-brand-teal-subtle px-2.5 py-0.5 text-[11px] font-semibold text-accent-foreground sm:inline-flex"
            >
              Pre-Boarding Portal
            </Badge>
          </div>

          {/* Right: Authenticated Candidate Pill (Live) or Preview Switcher + Exact Top-Right HelpSheet (WCAG 3.2.6) */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {isPreBoardingLive ? (
              <div
                aria-label="Signed-in pre-boarding account"
                className="hidden items-center gap-2 rounded-lg border border-border-strong bg-surface-subtle/60 px-3 py-1.5 font-mono text-xs font-semibold text-foreground sm:inline-flex"
              >
                <User
                  className="size-3.5 shrink-0 text-brand-teal"
                  aria-hidden="true"
                />
                <span className="max-w-56 truncate">
                  {activeHire.emp_personal_email}
                </span>
              </div>
            ) : (
              <div className="hidden items-center sm:flex">
                <label
                  htmlFor="preboarding-candidate-switcher-desktop"
                  className="sr-only"
                >
                  Switch candidate pre-boarding session
                </label>
                <Select
                  items={switcherItems}
                  value={activeHire.pre_emp_id}
                  onValueChange={(value) => {
                    if (value) handleCandidateSwitch(value);
                  }}
                >
                  <SelectTrigger
                    id="preboarding-candidate-switcher-desktop"
                    aria-label="Candidate session switcher"
                    className="min-h-11 w-56 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground md:w-64"
                  >
                    <Users
                      className="size-3.5 shrink-0 text-brand-teal"
                      aria-hidden="true"
                    />
                    <SelectValue placeholder="Select candidate" />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {preBoardingHires.map((hireItem) => (
                      <SelectItem
                        key={hireItem.pre_emp_id}
                        value={hireItem.pre_emp_id}
                      >
                        {switcherItems[hireItem.pre_emp_id]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <SignOutButton
              label="Sign Out"
              variant="outline"
              className="border-border-strong bg-card px-2.5 font-semibold text-foreground hover:bg-muted/60 sm:px-3"
            />

            {/* WCAG 3.2.6 Consistent Help in exact top-right slot */}
            <HelpSheet supportUrl={supportUrl} />
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-5xl flex-1 scroll-mt-24 space-y-6 px-4 py-6 sm:px-6 sm:py-8"
      >
        {/* Mobile Candidate Switcher (375px phones — Preview Mode Only) */}
        {!isPreBoardingLive && (
          <div className="space-y-2 rounded-xl border border-border bg-card p-3.5 sm:hidden">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="preboarding-candidate-switcher-mobile"
                className="text-xs font-semibold text-foreground"
              >
                Candidate Session Preview
              </label>
              <Badge
                variant="secondary"
                className="rounded-md border border-brand-teal/30 bg-brand-teal-subtle px-2 py-0.5 text-[10px] font-semibold text-accent-foreground"
              >
                Pre-Boarding Portal
              </Badge>
            </div>
            <Select
              items={switcherItems}
              value={activeHire.pre_emp_id}
              onValueChange={(value) => {
                if (value) handleCandidateSwitch(value);
              }}
            >
              <SelectTrigger
                id="preboarding-candidate-switcher-mobile"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              >
                <SelectValue placeholder="Select candidate" />
              </SelectTrigger>
              <SelectContent>
                {preBoardingHires.map((hireItem) => (
                  <SelectItem
                    key={hireItem.pre_emp_id}
                    value={hireItem.pre_emp_id}
                  >
                    {switcherItems[hireItem.pre_emp_id]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Live Feedback Banner */}
        <PortalFeedbackBanner notice={notice} />

        {isPromotedRevoked ? (
          /* Locked Post-Promotion Revocation State (401_PREBOARDING_SESSION_REVOKED) */
          <section
            aria-labelledby="preboarding-revoked-heading"
            className="mx-auto max-w-2xl py-2 sm:py-6"
          >
            <Card className="border border-status-working-border bg-card">
              <CardHeader className="space-y-3 border-b border-border p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="gap-1.5 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-3 py-1 font-mono text-xs font-semibold text-status-overbreak-fg"
                  >
                    <Lock className="size-3.5" aria-hidden="true" />
                    <span>401_PREBOARDING_SESSION_REVOKED</span>
                  </Badge>
                  <Badge
                    variant="secondary"
                    className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 text-xs font-semibold text-status-working-fg"
                  >
                    <UserCheck className="size-3.5" aria-hidden="true" />
                    <span>Promoted to Active Staff</span>
                  </Badge>
                </div>

                <CardTitle>
                  <h1
                    id="preboarding-revoked-heading"
                    className="font-heading text-2xl font-bold tracking-tight text-foreground"
                  >
                    Pre-Boarding Session Revoked — Account Promoted
                  </h1>
                </CardTitle>
                <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                  Welcome to{" "}
                  <strong className="font-semibold text-foreground">
                    {organization.org_name}
                  </strong>
                  , {activeHire.emp_legal_full_name}. HR has completed your
                  Day-1 identity promotion and revoked 100% of pre-boarding
                  portal tokens. Further pre-boarding uploads and e-signatures
                  are permanently locked.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4 p-5 sm:p-6">
                <dl className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/50 px-4 text-xs">
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      New Corporate Login Email
                    </dt>
                    <dd className="font-mono font-semibold text-primary">
                      {activeHire.emp_corporate_email ?? "Assigned on Day 1"}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      Archived Recovery Email (emp_recovery_exit_email)
                    </dt>
                    <dd className="font-mono font-medium text-foreground">
                      {activeHire.emp_recovery_exit_email ??
                        activeHire.emp_personal_email}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <dt className="font-medium text-muted-foreground">
                      Revoked Pre-Boarding Sessions
                    </dt>
                    <dd className="font-mono font-semibold text-status-overbreak-fg tabular-nums">
                      {activeHire.pre_sessions_revoked_count} revoked (100%)
                    </dd>
                  </div>
                  {activeHire.pre_promoted_at_utc && (
                    <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <dt className="font-medium text-muted-foreground">
                        Promoted At (UTC)
                      </dt>
                      <dd className="font-mono text-foreground">
                        {activeHire.pre_promoted_at_utc}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleProbeRevokedSession401}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <ShieldAlert className="size-4" aria-hidden="true" />
                    <span>Verify Revoked Session Block (401)</span>
                  </Button>
                </div>
              </CardContent>

              <CardFooter className="flex flex-col gap-3 border-t border-border bg-surface-subtle p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <p className="text-xs text-muted-foreground">
                  Sign in with your active corporate login credentials to access
                  your employee workspace.
                </p>
                <Link
                  href="/login"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-5 text-sm font-semibold sm:w-auto"
                  )}
                >
                  <span>Continue to Sign In</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardFooter>
            </Card>
          </section>
        ) : (
          /* Active Candidate Pre-Boarding Portal */
          <>
            {/* Candidate Progress Header */}
            <section
              aria-labelledby="preboarding-candidate-heading"
              className="rounded-xl border border-border bg-card p-5 sm:p-6"
            >
              <div className="space-y-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="gap-1.5 rounded-full border border-brand-teal/35 bg-brand-teal-subtle px-2.5 py-0.5 text-[11px] font-semibold text-accent-foreground"
                      >
                        <ShieldCheck
                          className="size-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          Single-Factor &gt;=15-Char Passphrase · Zero Internal
                          Workspace Access
                        </span>
                      </Badge>

                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                          readiness.day1PacketComplete
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-status-break-border bg-status-break-bg text-status-break-fg"
                        )}
                      >
                        {readiness.day1PacketComplete
                          ? "Day-1 Packet Signed (RA 8792)"
                          : `Day-1 Packet Pending (${readiness.tier1SignedCount}/${readiness.tier1TotalCount})`}
                      </Badge>
                    </div>

                    <h1
                      id="preboarding-candidate-heading"
                      className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
                    >
                      Welcome, {activeHire.emp_legal_full_name}
                    </h1>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                        <Mail
                          className="size-3.5 text-primary"
                          aria-hidden="true"
                        />
                        <span>{activeHire.emp_personal_email}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar
                          className="size-3.5 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>
                          Target Start:{" "}
                          <strong className="font-mono font-semibold text-foreground">
                            {activeHire.emp_target_start_date}
                          </strong>
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Building2
                          className="size-3.5 text-primary"
                          aria-hidden="true"
                        />
                        <span>
                          Unit:{" "}
                          <strong className="font-semibold text-foreground">
                            {resolvedUnitName}
                          </strong>
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <User
                          className="size-3.5 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>
                          Manager:{" "}
                          <strong className="font-semibold text-foreground">
                            {resolvedManagerName}
                          </strong>
                        </span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Checklist Readiness Progress Bar */}
                <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-foreground">
                      201 Checklist Progress ({readiness.completedChecklistSlots}
                      /{readiness.totalChecklistSlots} items satisfied)
                    </span>
                    <span className="font-mono font-semibold text-primary tabular-nums">
                      {readiness.checklistCompletionPercent}%
                      {readiness.remainingRequiredSlots > 0
                        ? ` · ${readiness.remainingRequiredSlots} remaining`
                        : " · Complete"}
                    </span>
                  </div>
                  <Progress
                    value={readiness.checklistCompletionPercent}
                    aria-label={`Pre-boarding checklist completion ${readiness.checklistCompletionPercent}%`}
                    className="gap-0"
                  />
                </div>
              </div>
            </section>

            {/* 4 Focused @base-ui/react Tabs */}
            <Tabs
              value={activeTab}
              onValueChange={(value) => {
                if (
                  value === "profile" ||
                  value === "checklist" ||
                  value === "esign" ||
                  value === "isolation"
                ) {
                  setActiveTab(value);
                }
              }}
              className="space-y-6"
            >
              <TabsList className="grid h-auto w-full grid-cols-2 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-4">
                <TabsTrigger
                  value="profile"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                >
                  <User className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">1. Profile</span>
                </TabsTrigger>
                <TabsTrigger
                  value="checklist"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                >
                  <ClipboardCheck
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    2. 201 Checklist ({readiness.remainingRequiredSlots} open)
                  </span>
                </TabsTrigger>
                <TabsTrigger
                  value="esign"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                >
                  <FileSignature
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    3. Day-1 E-Sign ({readiness.tier1SignedCount}/
                    {readiness.tier1TotalCount})
                  </span>
                </TabsTrigger>
                <TabsTrigger
                  value="isolation"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                >
                  <Lock className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">4. Isolation</span>
                </TabsTrigger>
              </TabsList>

              <TabsContent value="profile" className="space-y-6">
                <PreBoardingProfileTab
                  key={activeCandidate.pre_emp_id}
                  hire={activeHire}
                  candidate={activeCandidate}
                  onNotify={setNotice}
                />
              </TabsContent>

              <TabsContent value="checklist" className="space-y-6">
                <PreBoardingChecklistTab
                  hire={activeHire}
                  candidate={activeCandidate}
                  onNotify={setNotice}
                />
              </TabsContent>

              <TabsContent value="esign" className="space-y-6">
                <PreBoardingEsignTab
                  hire={activeHire}
                  candidate={activeCandidate}
                  onGoToProfile={() => setActiveTab("profile")}
                  onNotify={setNotice}
                />
              </TabsContent>

              <TabsContent value="isolation" className="space-y-6">
                <PreBoardingIsolationTab
                  hire={activeHire}
                  onNotify={setNotice}
                />
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>

      {/* Minimal Isolated Footer — Zero Links to Internal Workspace Routes */}
      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-2 px-4 py-4 text-xs text-muted-foreground sm:flex-row sm:px-6">
          <p className="text-center sm:text-left">
            {organization.org_name} · Isolated Pre-Boarding Portal · RA 8792
            E-Sign &amp; RA 10173 Data Privacy
          </p>
          <p className="font-mono text-[11px]">
            WCAG 2.2 AA · NIST SP 800-63B-4
          </p>
        </div>
      </footer>
    </div>
  );
}
