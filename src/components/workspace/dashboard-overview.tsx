"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  FileLock2,
  FolderTree,
  Globe,
  Mail,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { computeNsdOverlap } from "@/lib/attendance/break-validator";
import {
  computeShiftDurationMins,
  formatDurationHoursMinutes,
} from "@/lib/fixtures/org-setup";
import { cn } from "@/lib/utils";

export function DashboardOverview() {
  const {
    organization,
    emailPolicy,
    domainRecord,
    shiftPolicy,
    entitlements,
    orgUnits,
    memberships,
    memberGroupScopes,
    employees,
    activeMember,
    sessionRevocationCount,
    presenceRecords,
    dtrExceptions,
  } = useWorkspaceState();

  const activeEmployees = React.useMemo(
    () => employees.filter((emp) => emp.emp_lifecycle_status === "ACTIVE"),
    [employees]
  );

  const activeTrackedEmpIds = React.useMemo(
    () =>
      new Set(
        activeEmployees
          .filter((emp) => emp.is_attendance_tracked)
          .map((emp) => emp.emp_id)
      ),
    [activeEmployees]
  );

  const activeOverbreakCount = React.useMemo(
    () =>
      presenceRecords.filter(
        (rec) =>
          activeTrackedEmpIds.has(rec.att_emp_id) &&
          rec.att_presence_status === "OVERBREAK"
      ).length,
    [activeTrackedEmpIds, presenceRecords]
  );

  const pendingDtrExceptionCount = React.useMemo(
    () => dtrExceptions.filter((exc) => exc.exc_status === "PENDING").length,
    [dtrExceptions]
  );

  const separatedCount = employees.length - activeEmployees.length;

  const activeOwnerMemberships = React.useMemo(
    () =>
      memberships.filter(
        (m) =>
          m.mem_status === "ACTIVE" && m.mem_primary_grp_code === "ORG_OWNER"
      ),
    [memberships]
  );

  const activeOwnerCount = activeOwnerMemberships.length;
  const isSingleOwnerAdvisory = activeOwnerCount <= 1;

  const seatUtilizationPercent = React.useMemo(() => {
    if (entitlements.ent_seat_cap <= 0) return 0;
    return Math.min(
      100,
      Math.round((activeEmployees.length / entitlements.ent_seat_cap) * 100)
    );
  }, [activeEmployees.length, entitlements.ent_seat_cap]);

  const maxTreeDepth = React.useMemo(
    () => orgUnits.reduce((max, unit) => Math.max(max, unit.ou_depth), 0),
    [orgUnits]
  );

  const shiftDurationMins = React.useMemo(
    () =>
      computeShiftDurationMins(
        shiftPolicy.shf_start_local,
        shiftPolicy.shf_end_local
      ),
    [shiftPolicy.shf_end_local, shiftPolicy.shf_start_local]
  );

  const nsdSummary = React.useMemo(
    () =>
      computeNsdOverlap(
        shiftPolicy.shf_start_local,
        shiftDurationMins,
        organization.org_default_timezone,
        !shiftPolicy.shf_meal_is_paid
          ? {
              offsetMins: shiftPolicy.shf_meal_start_offset_mins,
              durationMins: shiftPolicy.shf_meal_duration_mins,
            }
          : undefined
      ),
    [
      organization.org_default_timezone,
      shiftDurationMins,
      shiftPolicy.shf_meal_duration_mins,
      shiftPolicy.shf_meal_is_paid,
      shiftPolicy.shf_meal_start_offset_mins,
      shiftPolicy.shf_start_local,
    ]
  );

  const unitRows = React.useMemo(() => {
    return orgUnits.map((unit) => {
      const assignedActive = activeEmployees.filter(
        (emp) => emp.emp_ou_id === unit.ou_id
      );
      const trackedCount = assignedActive.filter(
        (emp) => emp.is_attendance_tracked
      ).length;
      const delegatedScopeCount = memberGroupScopes.filter(
        (scope) => scope.mgs_ou_id === unit.ou_id
      ).length;

      return {
        unit,
        activeHeadcount: assignedActive.length,
        trackedCount,
        delegatedScopeCount,
      };
    });
  }, [activeEmployees, memberGroupScopes, orgUnits]);

  const isCorporateDomainMode =
    emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY";

  return (
    <div className="space-y-8">
      {/* Top Executive Identity & Governance Header */}
      <section
        aria-labelledby="dashboard-heading"
        className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full bg-brand-indigo-subtle px-2.5 py-1 text-xs font-semibold text-brand-indigo"
              >
                <Building2 className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "Executive Overview · ORG_OWNER"
                    : `Global Overview · ${activeMember.grp_code}`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {organization.org_id}
              </Badge>
              {organization.org_setup_applied && (
                <Badge
                  variant="secondary"
                  className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-working-fg"
                >
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>Setup Applied</span>
                </Badge>
              )}
            </div>

            <h1
              id="dashboard-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              {organization.org_name}
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Unified view of active staff capacity, organization units, owner
              continuity, and statutory shift guardrails.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:max-w-md lg:justify-end">
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/60 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <Globe
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>{organization.org_default_timezone}</span>
            </Badge>

            <Badge
              variant="secondary"
              className={cn(
                "gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold",
                isCorporateDomainMode
                  ? "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo"
                  : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
              )}
            >
              <Mail className="size-3.5" aria-hidden="true" />
              <span>
                {isCorporateDomainMode
                  ? `Corporate Domain (@${domainRecord.dmn_hostname})`
                  : "Flexible SME Mode · MFA Required"}
              </span>
            </Badge>

            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-indigo"
                aria-hidden="true"
              />
              <span>
                AAL2 · {emailPolicy.pol_max_session_hours}h max /{" "}
                {emailPolicy.pol_idle_timeout_minutes}m idle
              </span>
            </Badge>
          </div>
        </div>
      </section>

      {/* 4 Executive KPI Cards */}
      <section aria-label="Key organization metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* KPI 1: Active Staff & Entitlement Seat Cap */}
          <Card className="border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="text-xs font-semibold text-muted-foreground">
                  Active Staff
                </CardDescription>
                <Users
                  className="size-4 text-brand-indigo"
                  aria-hidden="true"
                />
              </div>
              <CardTitle className="flex items-baseline gap-2 pt-1">
                <span className="font-heading text-3xl font-bold tracking-tight text-foreground tabular-nums">
                  {activeEmployees.length}
                </span>
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  / {entitlements.ent_seat_cap} seats
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <Progress
                value={seatUtilizationPercent}
                aria-label={`Active staff seat capacity: ${activeEmployees.length} of ${entitlements.ent_seat_cap} seats used`}
                className="gap-0"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {entitlements.ent_seat_cap - activeEmployees.length} remaining
                </span>
                <span className="font-mono tabular-nums">
                  {separatedCount > 0
                    ? `${separatedCount} separated`
                    : `${seatUtilizationPercent}% used`}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* KPI 2: Organization Units */}
          <Card className="border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="text-xs font-semibold text-muted-foreground">
                  Organization Units
                </CardDescription>
                <FolderTree
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
              </div>
              <CardTitle className="flex items-baseline gap-2 pt-1">
                <span className="font-heading text-3xl font-bold tracking-tight text-foreground tabular-nums">
                  {orgUnits.length}
                </span>
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  / {entitlements.ent_max_org_units} max
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-xs text-muted-foreground">
              <p>
                Hierarchy depth:{" "}
                <strong className="font-semibold text-foreground">
                  Level {maxTreeDepth}
                </strong>{" "}
                materialized paths
              </p>
              <p>
                <strong className="font-semibold text-foreground">
                  {memberGroupScopes.length}
                </strong>{" "}
                delegated security{" "}
                {memberGroupScopes.length === 1 ? "scope" : "scopes"} active
              </p>
            </CardContent>
          </Card>

          {/* KPI 3: Owner Continuity & AAL2 */}
          <Card
            className={cn(
              "border bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]",
              isSingleOwnerAdvisory
                ? "border-status-break-border"
                : "border-status-working-border"
            )}
          >
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="text-xs font-semibold text-muted-foreground">
                  Owner Continuity &amp; AAL2
                </CardDescription>
                {isSingleOwnerAdvisory ? (
                  <AlertTriangle
                    className="size-4 text-status-break-fg"
                    aria-hidden="true"
                  />
                ) : (
                  <ShieldCheck
                    className="size-4 text-status-working-fg"
                    aria-hidden="true"
                  />
                )}
              </div>
              <CardTitle className="flex items-baseline gap-2 pt-1">
                <span className="font-heading text-3xl font-bold tracking-tight text-foreground tabular-nums">
                  {activeOwnerCount}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">
                  active {activeOwnerCount === 1 ? "ORG_OWNER" : "ORG_OWNERS"}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {isSingleOwnerAdvisory ? (
                <div className="space-y-2 rounded-lg border border-status-break-border bg-status-break-bg/70 p-2.5 text-status-break-fg">
                  <p className="leading-snug font-medium">
                    Single-owner advisory: add a backup co-owner to prevent
                    governance lockout.
                  </p>
                  <Link
                    href="/governance"
                    className="inline-flex min-h-8 items-center gap-1 font-semibold underline underline-offset-4 hover:opacity-90"
                  >
                    <span>Add backup co-owner</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <div className="rounded-lg border border-status-working-border bg-status-working-bg/70 p-2.5 text-status-working-fg">
                  <p className="leading-snug font-medium">
                    Multi-owner continuity protected · All owners AAL2 verified.
                  </p>
                </div>
              )}
              {sessionRevocationCount > 0 && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  {sessionRevocationCount} offboarding session{" "}
                  {sessionRevocationCount === 1 ? "revocation" : "revocations"}{" "}
                  logged
                </p>
              )}
            </CardContent>
          </Card>

          {/* KPI 4: Default Shift & Break Policy */}
          <Card className="border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardDescription className="text-xs font-semibold text-muted-foreground">
                  Default Shift &amp; Break Policy
                </CardDescription>
                <Clock
                  className="size-4 text-brand-indigo"
                  aria-hidden="true"
                />
              </div>
              <CardTitle className="pt-1 font-mono text-lg font-bold tracking-tight text-foreground tabular-nums">
                {nsdSummary.shiftWindowLocal}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5 text-xs text-muted-foreground">
              <p className="truncate font-medium text-foreground">
                {shiftPolicy.shf_name} (
                {formatDurationHoursMinutes(shiftDurationMins)})
              </p>
              <p>
                Meal floor:{" "}
                <strong className="font-semibold text-foreground">
                  {shiftPolicy.shf_meal_duration_mins}m
                </strong>{" "}
                ({shiftPolicy.shf_meal_is_paid ? "Paid Sec. 7" : "Unpaid"}) ·{" "}
                {shiftPolicy.shf_short_break_duration_mins}m rest
              </p>
              <p className="font-mono text-[11px] font-semibold text-brand-teal">
                Art. 86 NSD: {nsdSummary.netPayableNsdMins}m payable (
                {nsdSummary.grossNsdOverlapMins}m gross)
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                    activeOverbreakCount > 0
                      ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  {activeOverbreakCount > 0 ? (
                    <AlertTriangle className="size-3" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                  )}
                  <span>{activeOverbreakCount} overbreak</span>
                </Badge>
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                    pendingDtrExceptionCount > 0
                      ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  <Clock className="size-3" aria-hidden="true" />
                  <span>{pendingDtrExceptionCount} pending DTR</span>
                </Badge>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Org Units & Headcount Breakdown Table */}
      <section aria-labelledby="ou-breakdown-heading">
        <Card className="border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(6)]">
          <CardHeader className="flex flex-col gap-3 border-b border-border/60 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2
                  id="ou-breakdown-heading"
                  className="font-heading text-lg font-semibold tracking-tight text-foreground"
                >
                  Organization Units &amp; Headcount Breakdown
                </h2>
              </CardTitle>
              <CardDescription className="text-sm text-muted-foreground">
                Active staff distribution, attendance tracking, and delegated
                HRBP scopes across your live materialized path tree.
              </CardDescription>
            </div>

            <Link
              href="/governance"
              className={cn(
                buttonVariants({ variant: "outline" }),
                "min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              )}
            >
              <FolderTree
                className="size-4 text-brand-indigo"
                aria-hidden="true"
              />
              <span>Manage Org Tree</span>
            </Link>
          </CardHeader>

          <CardContent className="pt-2">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Organization Unit
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Materialized Path
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                    Active Staff
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                    Attendance Tracked
                  </TableHead>
                  <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                    Delegated Scopes
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {unitRows.map(
                  ({
                    unit,
                    activeHeadcount,
                    trackedCount,
                    delegatedScopeCount,
                  }) => (
                    <TableRow key={unit.ou_id}>
                      <TableCell className="py-3 font-medium text-foreground">
                        <div
                          className="flex items-center gap-2"
                          style={{ paddingLeft: `${unit.ou_depth * 14}px` }}
                        >
                          {unit.ou_depth > 0 && (
                            <span
                              aria-hidden="true"
                              className="text-muted-foreground"
                            >
                              └
                            </span>
                          )}
                          <span>{unit.ou_name}</span>
                          {unit.ou_is_root && (
                            <Badge
                              variant="secondary"
                              className="rounded-md bg-brand-indigo-subtle px-1.5 py-0.5 text-[10px] font-semibold text-brand-indigo"
                            >
                              Root
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="py-3">
                        <code className="rounded bg-surface-subtle px-2 py-0.5 font-mono text-xs text-brand-teal">
                          {unit.ou_materialized_path}
                        </code>
                      </TableCell>
                      <TableCell className="py-3 text-right font-mono text-sm font-semibold text-foreground tabular-nums">
                        {activeHeadcount}
                      </TableCell>
                      <TableCell className="py-3 text-right font-mono text-xs text-muted-foreground tabular-nums">
                        {trackedCount} / {activeHeadcount}
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <Badge
                          variant={
                            delegatedScopeCount > 0 ? "secondary" : "outline"
                          }
                          className={cn(
                            "rounded-md font-mono text-xs tabular-nums",
                            delegatedScopeCount > 0
                              ? "bg-brand-teal-subtle text-accent-foreground"
                              : "border-border text-muted-foreground"
                          )}
                        >
                          {delegatedScopeCount}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  )
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>

      {/* Quick Actions Cards */}
      <section aria-labelledby="quick-actions-heading" className="space-y-4">
        <h2
          id="quick-actions-heading"
          className="font-heading text-lg font-semibold tracking-tight text-foreground"
        >
          Quick Actions
        </h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Card className="flex flex-col justify-between border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex size-10 items-center justify-center rounded-xl bg-brand-indigo-subtle text-brand-indigo">
                  <Activity className="size-5" aria-hidden="true" />
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                      activeOverbreakCount > 0
                        ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                        : "border-status-working-border bg-status-working-bg text-status-working-fg"
                    )}
                  >
                    {activeOverbreakCount > 0 ? (
                      <AlertTriangle className="size-3" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                    )}
                    <span>{activeOverbreakCount} overbreak</span>
                  </Badge>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                      pendingDtrExceptionCount > 0
                        ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                        : "border-status-working-border bg-status-working-bg text-status-working-fg"
                    )}
                  >
                    <Clock className="size-3" aria-hidden="true" />
                    <span>{pendingDtrExceptionCount} DTR</span>
                  </Badge>
                </div>
              </div>
              <CardTitle className="text-base font-semibold text-foreground">
                Monitor Live Presence &amp; DTR Exports
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Track live floor breaks and chat webhooks, tune statutory shift
                guardrails, review DTR exceptions, and export payroll NSD CSVs.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
              <Link
                href="/operations"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 w-full scroll-mt-24 justify-between rounded-lg px-4 text-xs font-semibold"
                )}
              >
                <span>Open Operations &amp; Presence</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          <Card className="flex flex-col justify-between border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="space-y-2">
              <div className="flex size-10 items-center justify-center rounded-xl bg-brand-indigo-subtle text-brand-indigo">
                <FolderTree className="size-5" aria-hidden="true" />
              </div>
              <CardTitle className="text-base font-semibold text-foreground">
                Manage Org Units &amp; Groups
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Expand organization branches, create custom permission groups,
                delegate HRBP OU scopes, and protect owner continuity.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
              <Link
                href="/governance"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-h-11 min-w-11 w-full scroll-mt-24 justify-between rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                )}
              >
                <span>Open Org &amp; Governance</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          <Card className="flex flex-col justify-between border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
            <CardHeader className="space-y-2">
              <div className="flex size-10 items-center justify-center rounded-xl bg-brand-teal-subtle text-brand-teal">
                <Users className="size-5" aria-hidden="true" />
              </div>
              <CardTitle className="text-base font-semibold text-foreground">
                Add or Import Active Staff
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Add individual staff records, run transactional bulk CSV
                imports, adjust reporting lines, or execute 1-click offboarding.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-2">
              <Link
                href="/roster"
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "min-h-11 min-w-11 w-full scroll-mt-24 justify-between rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                )}
              >
                <span>Open Staff Roster</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          {activeMember.isOwner ? (
            <Card className="flex flex-col justify-between border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
              <CardHeader className="space-y-2">
                <div className="flex size-10 items-center justify-center rounded-xl bg-surface-subtle text-foreground">
                  <SlidersHorizontal className="size-5" aria-hidden="true" />
                </div>
                <CardTitle className="text-base font-semibold text-foreground">
                  Adjust Company Setup
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Revisit organization timezone, scale preset, dual email
                  security mode, or default Labor Code Art. 85/86 shift break
                  guardrails.
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-2">
                <Link
                  href="/setup"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full scroll-mt-24 justify-between rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  )}
                >
                  <span>Open Setup Wizard</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          ) : (
            <Card className="flex flex-col justify-between border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(5)]">
              <CardHeader className="space-y-2">
                <div className="flex size-10 items-center justify-center rounded-xl bg-brand-indigo-subtle text-brand-indigo">
                  <FileLock2 className="size-5" aria-hidden="true" />
                </div>
                <CardTitle className="text-base font-semibold text-foreground">
                  Open HR 201 Vault
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Verify employee 201 uploads and PEME clearances, manage 4-tier
                  statutory retention and legal holds, and export DOLE packets.
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-2">
                <Link
                  href="/vault"
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full scroll-mt-24 justify-between rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  )}
                >
                  <span>Open 201 Vault</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </CardContent>
            </Card>
          )}
        </div>
      </section>
    </div>
  );
}
