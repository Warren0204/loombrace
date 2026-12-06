"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  Lock,
  Scale,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
  onNavigateTab,
}: OverviewPanelProps) {
  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );
  const ouMap = React.useMemo(
    () => new Map(SANDBOX_ORG_UNITS.map((ou) => [ou.ou_id, ou])),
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
      onBreak: visiblePresence.filter(
        (r) =>
          r.att_presence_status === "ON_SHORT_BREAK" ||
          r.att_presence_status === "ON_MEAL_BREAK"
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
      {/* Clean Page Header: Title + 1-line Description + 1 Primary Action */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1
            id="overview-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            Operations Overview
          </h1>
          <p className="text-sm text-muted-foreground">
            {SANDBOX_ORG.org_name} · Viewing as{" "}
            <strong className="font-semibold text-foreground">
              {activeActor?.emp_full_name}
            </strong>{" "}
            ({activeGroup.grp_name})
          </p>
        </div>

        <Button
          type="button"
          onClick={() => onNavigateTab("vault")}
          className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg px-4 text-sm font-semibold"
        >
          <span>Open 201 Vault</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </div>

      {/* 4-Card Clickable KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <a
          href="#scoped-roster"
          className="group flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-card p-5 text-left transition-colors hover:border-brand-indigo/50 hover:bg-muted/20"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Scoped Workforce
            </span>
            <Users className="size-4 text-brand-indigo" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {visibleEmployees.length}
              <span className="text-base font-medium text-muted-foreground">
                {" "}
                / {SANDBOX_EMPLOYEES.length}
              </span>
            </p>
            <p className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="truncate">{viewerScope.mgs_scope_badge}</span>
              <ArrowRight
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-indigo"
                aria-hidden="true"
              />
            </p>
          </div>
        </a>

        <button
          type="button"
          onClick={() => onNavigateTab("vault")}
          className="group flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-card p-5 text-left transition-colors hover:border-brand-indigo/50 hover:bg-muted/20"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              201 Vault Queue
            </span>
            <FileCheck2 className="size-4 text-brand-teal" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {visibleDocuments.length}
              <span className="text-sm font-medium text-muted-foreground">
                {" "}
                records
              </span>
            </p>
            <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {hiddenHealthSpiCount > 0
                  ? "PEME isolated (403)"
                  : `${docStats.actionable} pending · ${docStats.legalHolds} on hold`}
              </span>
              <ArrowRight
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-indigo"
                aria-hidden="true"
              />
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("presence")}
          className="group flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-card p-5 text-left transition-colors hover:border-brand-indigo/50 hover:bg-muted/20"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Live Shift Presence
            </span>
            <Clock className="size-4 text-brand-indigo" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {presenceStats.working}
              <span className="text-sm font-medium text-muted-foreground">
                {" "}
                working
              </span>
            </p>
            <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {presenceStats.onBreak} on break · {presenceStats.overbreak}{" "}
                overbreak · {connectionMode === "wss" ? "WSS" : "30s poll"}
              </span>
              <ArrowRight
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-indigo"
                aria-hidden="true"
              />
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab("probation")}
          className={cn(
            "group flex flex-col justify-between gap-4 rounded-xl border p-5 text-left transition-colors",
            day150Alerts.length > 0
              ? "border-status-overbreak-border bg-status-overbreak-bg/30 hover:bg-status-overbreak-bg/50"
              : "border-border/70 bg-card hover:border-brand-indigo/50 hover:bg-muted/20"
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Probation Watchlist
            </span>
            <ClipboardCheck
              className={cn(
                "size-4",
                day150Alerts.length > 0
                  ? "text-status-overbreak-fg"
                  : "text-brand-teal"
              )}
              aria-hidden="true"
            />
          </div>
          <div className="space-y-1">
            <p className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {day150Alerts.length}
              <span className="text-sm font-medium text-muted-foreground">
                {" "}
                Day-150 alert{day150Alerts.length === 1 ? "" : "s"}
              </span>
            </p>
            <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {visibleProbation.length} active probation plan
                {visibleProbation.length === 1 ? "" : "s"}
              </span>
              <ArrowRight
                className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-indigo"
                aria-hidden="true"
              />
            </p>
          </div>
        </button>
      </div>

      {/* Concise Active Role / OU Scope Summary Banner */}
      <div className="flex flex-col gap-4 rounded-xl border border-border/60 bg-muted/40 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">
              Active Access Scope: {activeGroup.grp_name}
            </span>
            {viewerScope.mgs_aal2_mfa_verified ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                <ShieldCheck className="size-3" aria-hidden="true" />
                <span>AAL2 MFA Verified</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                <Lock className="size-3" aria-hidden="true" />
                <span>Standard Session</span>
              </span>
            )}
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            {viewerScope.mgs_scope_description} Access is evaluated strictly via
            decoupled capability policies and org unit boundaries — never
            display job titles.
          </p>
        </div>

        {/* Progressive Disclosure: Policy Capabilities & Entitlements Dialog */}
        <Dialog>
          <DialogTrigger
            render={
              <Button
                type="button"
                variant="outline"
                className="min-h-11 shrink-0 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              />
            }
          >
            <Scale className="size-4 text-brand-indigo" aria-hidden="true" />
            <span>
              Policy Details ({activeGroup.grp_capabilities.length})
            </span>
          </DialogTrigger>

          <DialogContent className="max-h-[85vh] overflow-y-auto bg-card p-6 sm:max-w-lg">
            <DialogHeader className="pr-8">
              <DialogTitle className="text-base font-semibold text-foreground">
                Active Policy &amp; Tenant Entitlements
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                {activeGroup.grp_name} ({viewerScope.mgs_grp_code}) · Scope{" "}
                <span className="font-mono text-foreground">
                  {viewerScope.mgs_ou_materialized_path}
                </span>
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5 pt-2 text-xs">
              <div className="space-y-2">
                <p className="font-semibold text-foreground">
                  Granted Capabilities ({activeGroup.grp_capabilities.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeGroup.grp_capabilities.map((cap) => (
                    <span
                      key={cap}
                      className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-foreground"
                    >
                      {cap}
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-border/60 pt-4">
                <p className="font-semibold text-foreground">
                  Enabled Tenant Entitlements (
                  {SANDBOX_ORG.org_entitlements.length} ·{" "}
                  {SANDBOX_ORG.org_limits.maxActiveSeats} max seats)
                </p>
                <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {SANDBOX_ORG.org_entitlements.map((entitlement) => (
                    <li
                      key={entitlement}
                      className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
                    >
                      <CheckCircle2
                        className="size-3.5 shrink-0 text-brand-teal"
                        aria-hidden="true"
                      />
                      <span className="truncate">{entitlement}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Scannable Scoped Roster Preview */}
      <div
        id="scoped-roster"
        className="scroll-mt-24 overflow-hidden rounded-xl border border-border/70 bg-card"
      >
        <div className="flex flex-col gap-1 border-b border-border/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Scoped Workforce Roster
            </h2>
            <p className="text-xs text-muted-foreground">
              Switch the top-bar preview role to inspect tenant-wide, Operations
              OU, direct-report, and self-service boundaries.
            </p>
          </div>
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            Showing {visibleEmployees.length} of {SANDBOX_EMPLOYEES.length}
          </span>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="border-border/60 bg-muted/30 hover:bg-muted/30">
              <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground sm:px-6">
                Employee
              </TableHead>
              <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                Org Unit
              </TableHead>
              <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                Reports To
              </TableHead>
              <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground sm:px-6">
                Jurisdiction &amp; Start
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleEmployees.map((emp) => {
              const manager = emp.emp_reports_to_emp_id
                ? employeeMap.get(emp.emp_reports_to_emp_id)
                : null;
              const ou = ouMap.get(emp.emp_ou_id);
              return (
                <TableRow
                  key={emp.emp_id}
                  className="border-border/50 hover:bg-muted/30"
                >
                  <TableCell className="px-5 py-3.5 sm:px-6">
                    <div className="font-medium text-foreground">
                      {emp.emp_full_name}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {emp.emp_job_title} ·{" "}
                      <span className="font-mono">{emp.emp_code}</span>
                    </div>
                  </TableCell>
                  <TableCell className="py-3.5 text-sm text-foreground">
                    {ou?.ou_name ?? emp.emp_ou_materialized_path}
                  </TableCell>
                  <TableCell className="py-3.5 text-sm text-muted-foreground">
                    {manager ? manager.emp_full_name : "Executive Leadership"}
                  </TableCell>
                  <TableCell className="px-5 py-3.5 text-right sm:px-6">
                    <div className="text-xs font-medium text-foreground">
                      {emp.emp_jurisdiction} · {emp.emp_work_timezone}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground tabular-nums">
                      {emp.emp_actual_start_date}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Quiet Deep-Link Evaluation Strip (#trial, #guided, #help) */}
      <div className="grid grid-cols-1 divide-y divide-border/60 overflow-hidden rounded-xl border border-border/60 bg-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <div id="trial" className="scroll-mt-24 space-y-2 p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-foreground">
            7+7 Free Trial &amp; Capability Gating
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Workspace features unlock via structured tenant entitlements (
            {SANDBOX_ORG.org_entitlements.length} active, up to{" "}
            {SANDBOX_ORG.org_limits.maxActiveSeats} seats) with zero hardcoded
            plan checks.{" "}
            {hasCapability(viewerScope, "vault.health_peme.read")
              ? "Your current preview role includes AAL2 MFA PEME access."
              : "Switch to Org Owner or Scoped HRBP to inspect AAL2 MFA PEME records."}
          </p>
        </div>

        <div
          id="guided"
          className="scroll-mt-24 flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center sm:p-6"
        >
          <div id="help" className="scroll-mt-24 space-y-1">
            <h2 className="text-sm font-semibold text-foreground">
              Guided Rollout &amp; Compliance Walkthrough
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Need keyboard controls or DPO checklists? Open{" "}
              <strong className="font-semibold text-foreground">Help</strong> in
              the top-right header anytime.
            </p>
          </div>
          <Link
            href="/#pricing"
            className={cn(
              buttonVariants({ variant: "outline" }),
              "min-h-11 min-w-11 shrink-0 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            )}
          >
            View Pricing
          </Link>
        </div>
      </div>
    </section>
  );
}
