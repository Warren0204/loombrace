"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Coffee,
  FileCheck2,
  Lock,
  Radio,
  Scale,
  ShieldCheck,
  Sparkles,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  canViewEmployeeRecord,
  canViewOperationalPresenceRow,
  canViewProbationPlan,
  evaluateDocumentVisibility,
  hasCapability,
} from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  SANDBOX_ORG,
  SANDBOX_ORG_UNITS,
  SANDBOX_PERMISSION_GROUPS,
  type SandboxAttendanceRecord,
  type SandboxEmployeeDocument,
  type SandboxMemberGroupScope,
  type SandboxProbationPlan,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export type WorkspaceTabId = "overview" | "vault" | "presence" | "probation";

export interface OverviewPanelProps {
  viewerScope: SandboxMemberGroupScope;
  documents: readonly SandboxEmployeeDocument[];
  attendance: readonly SandboxAttendanceRecord[];
  probationPlans: readonly SandboxProbationPlan[];
  connectionMode: "wss" | "polling";
  outboundLogCount: number;
  onNavigateTab: (tab: WorkspaceTabId) => void;
  onOpenOutboundLog: () => void;
}

export function OverviewPanel({
  viewerScope,
  documents,
  attendance,
  probationPlans,
  connectionMode,
  outboundLogCount,
  onNavigateTab,
  onOpenOutboundLog,
}: OverviewPanelProps) {
  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );

  const visibleEmployees = React.useMemo(
    () =>
      SANDBOX_EMPLOYEES.filter((emp) =>
        canViewEmployeeRecord(viewerScope, emp)
      ),
    [viewerScope]
  );

  const visibleDocuments = React.useMemo(
    () =>
      documents.filter((doc) => {
        const owner = employeeMap.get(doc.doc_emp_id);
        if (!owner) return false;
        return evaluateDocumentVisibility(viewerScope, doc, owner).allowed;
      }),
    [documents, employeeMap, viewerScope]
  );

  const hiddenHealthSpiCount = React.useMemo(
    () =>
      documents.filter((doc) => {
        const owner = employeeMap.get(doc.doc_emp_id);
        if (!owner) return false;
        const decision = evaluateDocumentVisibility(viewerScope, doc, owner);
        return !decision.allowed && decision.code === "HEALTH_SPI_FORBIDDEN_403";
      }).length,
    [documents, employeeMap, viewerScope]
  );

  const visiblePresence = React.useMemo(
    () =>
      attendance.filter((row) => {
        const emp = employeeMap.get(row.att_emp_id);
        return emp ? canViewOperationalPresenceRow(viewerScope, emp) : false;
      }),
    [attendance, employeeMap, viewerScope]
  );

  const visibleProbation = React.useMemo(
    () =>
      probationPlans.filter((plan) => {
        const emp = employeeMap.get(plan.ppl_emp_id);
        return emp ? canViewProbationPlan(viewerScope, plan, emp) : false;
      }),
    [probationPlans, employeeMap, viewerScope]
  );

  const docStats = React.useMemo(() => {
    const actionable = visibleDocuments.filter(
      (d) =>
        d.doc_status === "SUBMITTED" ||
        d.doc_status === "NEEDS_RESUBMISSION" ||
        d.doc_status === "PENDING"
    ).length;
    const verified = visibleDocuments.filter(
      (d) => d.doc_status === "VERIFIED"
    ).length;
    const legalHolds = visibleDocuments.filter(
      (d) => d.doc_legal_hold_active
    ).length;
    return { actionable, verified, legalHolds };
  }, [visibleDocuments]);

  const presenceStats = React.useMemo(
    () => ({
      working: visiblePresence.filter(
        (r) => r.att_presence_status === "WORKING"
      ).length,
      shortBreak: visiblePresence.filter(
        (r) => r.att_presence_status === "ON_SHORT_BREAK"
      ).length,
      mealBreak: visiblePresence.filter(
        (r) => r.att_presence_status === "ON_MEAL_BREAK"
      ).length,
      overbreak: visiblePresence.filter(
        (r) => r.att_presence_status === "OVERBREAK"
      ).length,
    }),
    [visiblePresence]
  );

  const day150Alerts = React.useMemo(
    () =>
      visibleProbation.filter(
        (plan) =>
          plan.ppl_statutory_ceiling_days === 180 && plan.ppl_current_day >= 150
      ),
    [visibleProbation]
  );

  const activeGroup = SANDBOX_PERMISSION_GROUPS[viewerScope.mgs_grp_code];
  const activeActor = employeeMap.get(viewerScope.mgs_emp_id);

  return (
    <section
      id="overview-panel"
      aria-labelledby="overview-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Header Banner */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo"
            >
              {viewerScope.mgs_grp_code}
            </Badge>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-xs font-medium text-foreground">
              <Building2 className="size-3.5 text-brand-teal" aria-hidden="true" />
              <span>{viewerScope.mgs_ou_materialized_path}</span>
            </span>
            {viewerScope.mgs_aal2_mfa_verified ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>AAL2 MFA Verified</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Standard Session (Non-PEME)</span>
              </span>
            )}
          </div>

          <h1
            id="overview-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            {SANDBOX_ORG.org_name} — Operations Overview
          </h1>

          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Viewing as{" "}
            <strong className="font-semibold text-foreground">
              {activeActor?.emp_full_name}
            </strong>{" "}
            ({activeGroup.grp_name}). {viewerScope.mgs_scope_description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            onClick={onOpenOutboundLog}
            className="min-h-11 min-w-11 gap-2 border-border-strong px-4 text-sm font-medium text-foreground"
          >
            <Radio className="size-4 text-brand-teal" aria-hidden="true" />
            <span>Outbound Log ({outboundLogCount})</span>
          </Button>
          <Button
            type="button"
            onClick={() => onNavigateTab("vault")}
            className="min-h-11 min-w-11 gap-2 px-4 text-sm font-semibold"
          >
            <span>Open 201 Vault</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Scoped Workforce
              </span>
              <Users className="size-4 text-brand-indigo" aria-hidden="true" />
            </div>
            <CardTitle className="font-mono text-2xl font-bold text-foreground">
              {visibleEmployees.length} / {SANDBOX_EMPLOYEES.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-5 pt-0 pb-5 text-xs text-muted-foreground">
            <p>
              Visible under{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-foreground">
                {viewerScope.mgs_grp_code}
              </code>{" "}
              scope.
            </p>
            <p>
              Tenant OUs configured: {SANDBOX_ORG_UNITS.length - 1} active units
              (Metro Cebu).
            </p>
          </CardContent>
        </Card>

        <Card className="border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                201 Vault Queue
              </span>
              <FileCheck2 className="size-4 text-brand-teal" aria-hidden="true" />
            </div>
            <CardTitle className="font-mono text-2xl font-bold text-foreground">
              {visibleDocuments.length} records
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-5 pt-0 pb-5 text-xs text-muted-foreground">
            <p>
              <strong className="text-foreground">{docStats.verified}</strong>{" "}
              verified ·{" "}
              <strong className="text-foreground">{docStats.actionable}</strong>{" "}
              actionable ·{" "}
              <strong className="text-foreground">{docStats.legalHolds}</strong>{" "}
              Legal Hold
            </p>
            {hiddenHealthSpiCount > 0 ? (
              <p className="font-medium text-status-overbreak-fg">
                HEALTH_PEME records isolated (403 Forbidden under RA 10173).
              </p>
            ) : (
              <p>
                {hasCapability(viewerScope, "vault.health_peme.read")
                  ? "AAL2 MFA verified for scoped PEME records."
                  : "Personal 201 view active."}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Live Shift Presence
              </span>
              <Clock className="size-4 text-brand-indigo" aria-hidden="true" />
            </div>
            <CardTitle className="font-mono text-2xl font-bold text-foreground">
              {presenceStats.working} Working
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 px-5 pt-0 pb-5 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2 py-0.5 font-semibold text-status-break-fg">
                <Coffee className="size-3" aria-hidden="true" />
                <span>Break {presenceStats.shortBreak}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-brand-indigo/30 bg-primary-subtle px-2 py-0.5 font-semibold text-brand-indigo">
                <UtensilsCrossed className="size-3" aria-hidden="true" />
                <span>Meal {presenceStats.mealBreak}</span>
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2 py-0.5 font-semibold text-status-overbreak-fg">
                <AlertTriangle className="size-3" aria-hidden="true" />
                <span>Over {presenceStats.overbreak}</span>
              </span>
            </div>
            <p className="text-muted-foreground">
              Transport:{" "}
              {connectionMode === "wss"
                ? "Realtime Simulated WSS"
                : "30s DB Polling Fallback"}
            </p>
          </CardContent>
        </Card>

        <Card
          className={cn(
            "border shadow-xs ring-0",
            day150Alerts.length > 0
              ? "border-status-overbreak-border bg-status-overbreak-bg/30"
              : "border-border bg-card"
          )}
        >
          <CardHeader className="p-5 pb-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Day-150 Watchlist
              </span>
              <Scale
                className={cn(
                  "size-4",
                  day150Alerts.length > 0
                    ? "text-status-overbreak-fg"
                    : "text-brand-teal"
                )}
                aria-hidden="true"
              />
            </div>
            <CardTitle className="font-mono text-2xl font-bold text-foreground">
              {day150Alerts.length} Alert{day150Alerts.length === 1 ? "" : "s"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-5 pt-0 pb-5 text-xs text-muted-foreground">
            <p>
              Tracking {visibleProbation.length} active probation plan
              {visibleProbation.length === 1 ? "" : "s"} in scope.
            </p>
            <p className="font-medium text-foreground">
              {day150Alerts.length > 0
                ? "Action required before 180-day auto-regularization ceiling."
                : "No records currently at or past Day-150 alert threshold."}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Quick Module Launchers */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="flex flex-col justify-between border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-base font-semibold text-foreground">
              Government 201 Vault
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Verify PH &amp; Global 201 dossiers, test Anti-Self-Approval,
              toggle 4-tier Legal Holds, inspect PEME isolation, and execute
              RA 8792 vs. SC ENF workflows.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-5 pt-0 pb-5">
            <Button
              type="button"
              variant="outline"
              onClick={() => onNavigateTab("vault")}
              className="min-h-11 w-full justify-between border-border-strong px-4 text-sm font-semibold text-foreground"
            >
              <span>Inspect 201 Vault</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>

        <Card className="flex flex-col justify-between border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-base font-semibold text-foreground">
              Shift &amp; Live Break Presence
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Operate one-tap clock and break controls, toggle WSS vs. 30s
              polling fallback, and run live Labor Code Art. 85/86 policy checks
              with NSD overlap calculation.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-5 pt-0 pb-5">
            <Button
              type="button"
              variant="outline"
              onClick={() => onNavigateTab("presence")}
              className="min-h-11 w-full justify-between border-border-strong px-4 text-sm font-semibold text-foreground"
            >
              <span>Open Live Presence</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>

        <Card className="flex flex-col justify-between border border-border bg-card shadow-xs ring-0">
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-base font-semibold text-foreground">
              Unified Probation Tracker
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Filter PH 1-5-6, PH 3-5, and Global 30-60-90 cadences, inspect
              immutable Day-1 standards (409 Conflict guard), and monitor
              Day-150 alerts.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-5 pt-0 pb-5">
            <Button
              type="button"
              variant="outline"
              onClick={() => onNavigateTab("probation")}
              className="min-h-11 w-full justify-between border-border-strong px-4 text-sm font-semibold text-foreground"
            >
              <span>Open Probation Tracker</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Decoupled AuthZ & Scoped Roster Verification */}
      <Card className="border border-border bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border bg-surface-subtle/60 p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base font-semibold text-foreground">
                Decoupled Authorization &amp; OU Scope Audit
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Visibility is derived strictly from{" "}
                <code className="font-mono text-foreground">
                  permission_groups
                </code>
                ,{" "}
                <code className="font-mono text-foreground">
                  ou_materialized_path
                </code>
                , and{" "}
                <code className="font-mono text-foreground">
                  emp_reports_to_emp_id
                </code>{" "}
                — never from display job titles.
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className="w-fit border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-1 font-mono text-xs font-semibold text-accent-foreground"
            >
              {activeGroup.grp_capabilities.length} Active Capabilities
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="px-5">Employee Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Org Unit Path</TableHead>
                <TableHead>Reports To</TableHead>
                <TableHead>Jurisdiction / TZ</TableHead>
                <TableHead className="px-5">Start Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleEmployees.map((emp) => {
                const manager = emp.emp_reports_to_emp_id
                  ? employeeMap.get(emp.emp_reports_to_emp_id)
                  : null;
                return (
                  <TableRow key={emp.emp_id}>
                    <TableCell className="px-5 font-mono text-xs font-semibold text-foreground">
                      {emp.emp_code}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">
                        {emp.emp_full_name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {emp.emp_job_title}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {emp.emp_ou_materialized_path}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {manager ? `${manager.emp_full_name} (${manager.emp_id})` : "Top-Level"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-foreground">
                      {emp.emp_jurisdiction} · {emp.emp_work_timezone}
                    </TableCell>
                    <TableCell className="px-5 font-mono text-xs text-muted-foreground">
                      {emp.emp_actual_start_date}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Evaluation & Rollout Reference Strip (deep-link targets for #trial, #guided, #help) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card
          id="trial"
          className="scroll-mt-24 border border-border bg-card shadow-xs ring-0"
        >
          <CardHeader className="p-5 pb-3">
            <div className="flex items-center gap-2 text-brand-indigo">
              <Sparkles className="size-4" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold uppercase">
                7+7 Guided Workspace Evaluation
              </span>
            </div>
            <CardTitle className="text-base font-semibold text-foreground">
              Entitlement-Driven Workspace Capabilities
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Active tenant features are gated strictly via structured{" "}
              <code className="font-mono text-foreground">org_entitlements</code>{" "}
              keys ({SANDBOX_ORG.org_entitlements.length} enabled) and seat
              limits ({SANDBOX_ORG.org_limits.maxActiveSeats} max seats) with
              zero hardcoded tier checks.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2 px-5 pt-0 pb-5">
            {SANDBOX_ORG.org_entitlements.slice(0, 6).map((entitlement) => (
              <span
                key={entitlement}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2 py-1 font-mono text-[11px] font-medium text-foreground"
              >
                <CheckCircle2
                  className="size-3 text-brand-teal"
                  aria-hidden="true"
                />
                <span>{entitlement}</span>
              </span>
            ))}
          </CardContent>
        </Card>

        <Card
          id="guided"
          className="scroll-mt-24 border border-border bg-card shadow-xs ring-0"
        >
          <CardHeader className="p-5 pb-3">
            <div className="flex items-center gap-2 text-brand-teal">
              <ShieldCheck className="size-4" aria-hidden="true" />
              <span className="font-mono text-xs font-semibold uppercase">
                DPO, Legal &amp; Compliance Walkthrough
              </span>
            </div>
            <CardTitle className="text-base font-semibold text-foreground">
              Verify Statutory Controls in Memory
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Use the Role-View Switcher in the top bar to test scoped HRBP OU
              isolation, RA 10173 PEME 403 blocks for managers, Labor Code Art.
              85/86 guardrails, and Art. 296 Day-1 probation locks.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 px-5 pt-0 pb-5">
            <div
              id="help"
              className="scroll-mt-24 text-xs text-muted-foreground"
            >
              Need keyboard shortcuts? Open{" "}
              <strong className="text-foreground">Help</strong> in the top-right
              header bar.
            </div>
            <Link
              href="/#pricing"
              className={cn(
                buttonVariants({ variant: "outline" }),
                "min-h-11 min-w-11 border-border-strong px-4 text-xs font-semibold text-foreground"
              )}
            >
              View Regional Pricing
            </Link>
          </CardContent>
        </Card>
      </div>

      <Separator />
    </section>
  );
}
