"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  CircleOff,
  Clock,
  Coffee,
  GitBranch,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UtensilsCrossed,
  Wifi,
  XCircle,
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
import {
  useWorkspaceState,
  type PresenceTransitionAction,
} from "@/components/workspace/workspace-state-provider";
import type { WorkspaceAttendancePresence } from "@/lib/fixtures/workspace-operations";
import { cn } from "@/lib/utils";
import {
  evaluateTeamDtrResolution,
  getReportingRelationship,
  isEmployeeInActorTeamScope,
  mapOperationalPresenceCode,
  type TeamOperationalPresenceCode,
} from "@/lib/workspace/team-access";

export interface TeamFloorNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

export interface TeamPresenceDtrTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const PRESENCE_BADGE_META: Record<
  TeamOperationalPresenceCode,
  {
    readonly label: string;
    readonly code: TeamOperationalPresenceCode;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WORKING: {
    label: "Working",
    code: "WORKING",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  ON_SHORT_BREAK: {
    label: "On Short Break",
    code: "ON_SHORT_BREAK",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Coffee,
  },
  ON_MEAL: {
    label: "On Meal",
    code: "ON_MEAL",
    badgeClass:
      "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
    Icon: UtensilsCrossed,
  },
  OVERBREAK: {
    label: "Overbreak",
    code: "OVERBREAK",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: AlertTriangle,
  },
  CLOCKED_OUT: {
    label: "Clocked Out",
    code: "CLOCKED_OUT",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    Icon: CircleOff,
  },
};

export function TeamPresenceDtrTab({ onNotify }: TeamPresenceDtrTabProps) {
  const {
    organization,
    shiftPolicy,
    orgUnits,
    employees,
    activeMember,
    presenceRecords,
    realtimeMode,
    dtrExceptions,
    simulatePresenceTransition,
    toggleRealtimeMode,
    resolveDtrException,
  } = useWorkspaceState();

  const [exceptionNotes, setExceptionNotes] = React.useState<
    Record<string, string>
  >({});
  const [inlineExceptionError, setInlineExceptionError] = React.useState<{
    readonly excId: string;
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [outOfTreeProbeError, setOutOfTreeProbeError] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);

  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const presenceByEmpId = React.useMemo(
    () => new Map(presenceRecords.map((rec) => [rec.att_emp_id, rec])),
    [presenceRecords]
  );

  // Scoped active staff: Global Preview, Assigned OU Preview, or strict reporting tree for PEOPLE_MANAGER
  const scopedActiveEmployees = React.useMemo(
    () =>
      employees.filter(
        (emp) =>
          emp.emp_lifecycle_status === "ACTIVE" &&
          isEmployeeInActorTeamScope(
            activeMember,
            emp.emp_id,
            employees,
            orgUnits,
            { includeSelf: false }
          )
      ),
    [activeMember, employees, orgUnits]
  );

  const trackedRows = React.useMemo(() => {
    return scopedActiveEmployees
      .filter((emp) => emp.is_attendance_tracked)
      .map((emp) => {
        const existing = presenceByEmpId.get(emp.emp_id);
        const record: WorkspaceAttendancePresence = existing ?? {
          att_id: `att-virtual-${emp.emp_id}`,
          att_org_id: organization.org_id,
          att_emp_id: emp.emp_id,
          shf_id: "shf-default",
          shf_label: `${shiftPolicy.shf_name} (${shiftPolicy.shf_start_local}–${shiftPolicy.shf_end_local})`,
          att_shift_date: "2026-12-12",
          att_iana_timezone: organization.org_default_timezone,
          att_presence_status: "OFF_SHIFT",
          att_expected_return_local: null,
          att_overbreak_mins: 0,
          brk_active_id: null,
          brk_type: null,
          brk_planned_mins: null,
          att_last_updated_utc: "2026-12-12T00:00:00Z",
        };

        const rel =
          activeMember.teamScopeMode === "GLOBAL_PREVIEW"
            ? "GLOBAL"
            : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
              ? "OU_SCOPE"
              : getReportingRelationship(
                  activeMember.emp_id,
                  emp.emp_id,
                  employees
                );

        return {
          empId: emp.emp_id,
          empCode: emp.emp_code,
          displayName: emp.emp_legal_full_name,
          ouName: unitById.get(emp.emp_ou_id)?.ou_name ?? "Headquarters",
          relationship: rel,
          statusCode: mapOperationalPresenceCode(record.att_presence_status),
          onApprovedLeave: Boolean(record.onApprovedLeave),
          expectedReturnAt: record.att_expected_return_local,
          overbreakMins: record.att_overbreak_mins,
          shiftLabel: record.shf_label,
          plannedBreakMins: record.brk_planned_mins,
        };
      });
  }, [
    activeMember.emp_id,
    activeMember.teamScopeMode,
    employees,
    organization.org_default_timezone,
    organization.org_id,
    presenceByEmpId,
    scopedActiveEmployees,
    shiftPolicy.shf_end_local,
    shiftPolicy.shf_name,
    shiftPolicy.shf_start_local,
    unitById,
  ]);

  const exemptTeamStaff = React.useMemo(
    () => scopedActiveEmployees.filter((emp) => !emp.is_attendance_tracked),
    [scopedActiveEmployees]
  );

  const summaryCounts = React.useMemo(() => {
    let working = 0;
    let onBreakOrMeal = 0;
    let overbreak = 0;
    let clockedOut = 0;
    for (const row of trackedRows) {
      if (row.statusCode === "WORKING") working += 1;
      else if (
        row.statusCode === "ON_SHORT_BREAK" ||
        row.statusCode === "ON_MEAL"
      ) {
        onBreakOrMeal += 1;
      } else if (row.statusCode === "OVERBREAK") overbreak += 1;
      else clockedOut += 1;
    }
    return {
      totalReports: scopedActiveEmployees.length,
      working,
      onBreakOrMeal,
      overbreak,
      clockedOut,
      exempt: exemptTeamStaff.length,
    };
  }, [exemptTeamStaff.length, scopedActiveEmployees.length, trackedRows]);

  // Team DTR exceptions scoped by Global Preview, Assigned OU Preview, or reporting tree (+ self for 403_SELF_APPROVAL_BLOCKED)
  const scopedExceptions = React.useMemo(() => {
    return dtrExceptions.filter((exc) =>
      isEmployeeInActorTeamScope(
        activeMember,
        exc.exc_emp_id,
        employees,
        orgUnits,
        { includeSelf: true }
      )
    );
  }, [activeMember, dtrExceptions, employees, orgUnits]);

  const pendingScopedCount = React.useMemo(
    () => scopedExceptions.filter((exc) => exc.exc_status === "PENDING").length,
    [scopedExceptions]
  );

  const handleTransition = async (
    empId: string,
    action: PresenceTransitionAction
  ) => {
    const result = await simulatePresenceTransition(empId, action);
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleToggleTransport = () => {
    const result = toggleRealtimeMode();
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleResolveException = async (
    excId: string,
    decision: "APPROVED" | "REJECTED"
  ) => {
    const note = exceptionNotes[excId] ?? "";
    const result = await resolveDtrException({
      excId,
      decision,
      resolutionNote: note,
      actingMemId: activeMember.mem_id,
    });

    if (!result.ok) {
      setInlineExceptionError({
        excId,
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setInlineExceptionError(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleTestOutOfTreeDtrGuard = () => {
    const outOfScopeException = dtrExceptions.find(
      (exc) =>
        !isEmployeeInActorTeamScope(
          activeMember,
          exc.exc_emp_id,
          employees,
          orgUnits,
          { includeSelf: true }
        )
    );

    const fallbackTarget =
      activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
        ? { empId: "emp-001", memId: "mem-001" }
        : { empId: "emp-003", memId: "mem-003" };

    const check = evaluateTeamDtrResolution({
      actor: activeMember,
      targetEmpId: outOfScopeException?.exc_emp_id ?? fallbackTarget.empId,
      targetMemId: outOfScopeException?.exc_mem_id ?? fallbackTarget.memId,
      employees,
      orgUnits,
    });

    if (!check.ok) {
      setOutOfTreeProbeError({
        code: check.code,
        message: check.message,
      });
      onNotify({
        tone: "error",
        code: check.code,
        message: check.message,
      });
      return;
    }

    setOutOfTreeProbeError(null);
  };

  return (
    <div className="space-y-6">
      {/* Reporting-Tree Roster Summary & Realtime Transport Bar */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(5)]">
        <CardContent className="space-y-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <GitBranch
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>
                    {activeMember.teamScopeMode === "GLOBAL_PREVIEW"
                      ? `Tenant Global Preview (${summaryCounts.totalReports} active staff)`
                      : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                        ? `Assigned OU Preview · ${activeMember.primaryOuPath} (${summaryCounts.totalReports} active staff)`
                        : `Reporting-Tree Roster (${summaryCounts.totalReports} reports · ${activeMember.directReportEmpIds.length} direct, ${activeMember.indirectReportEmpIds.length} indirect)`}
                  </span>
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Operational presence payload only — zero emails, government IDs,
                or health records. Staff with{" "}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  emp_is_attendance_tracked = false
                </code>{" "}
                are excluded from missing-punch alerts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold",
                  realtimeMode === "ABLY_WSS"
                    ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                    : "border-status-break-border bg-status-break-bg text-status-break-fg"
                )}
              >
                {realtimeMode === "ABLY_WSS" ? (
                  <Wifi className="size-3.5" aria-hidden="true" />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {realtimeMode === "ABLY_WSS"
                    ? "Realtime: Ably WSS"
                    : "30s DB Polling Fallback"}
                </span>
              </Badge>

              <Button
                type="button"
                variant="outline"
                onClick={handleToggleTransport}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                <span>
                  {realtimeMode === "ABLY_WSS"
                    ? "Test 30s DB Polling"
                    : "Reconnect Ably WSS"}
                </span>
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-xl border border-border bg-surface-subtle/60 p-3.5">
              <p className="text-xs font-semibold text-muted-foreground">
                Team Roster
              </p>
              <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
                {summaryCounts.totalReports}
              </p>
            </div>

            <div className="rounded-xl border border-status-working-border bg-status-working-bg/60 p-3.5">
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-status-working-fg">
                <span>Working</span>
                <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
                {summaryCounts.working}
              </p>
            </div>

            <div className="rounded-xl border border-status-break-border bg-status-break-bg/60 p-3.5">
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-status-break-fg">
                <span>On Break / Meal</span>
                <Coffee className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
                {summaryCounts.onBreakOrMeal}
              </p>
            </div>

            <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/60 p-3.5">
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-status-overbreak-fg">
                <span>Overbreak</span>
                <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-overbreak-fg tabular-nums">
                {summaryCounts.overbreak}
              </p>
            </div>

            <div className="col-span-2 rounded-xl border border-border bg-card p-3.5 sm:col-span-1">
              <div className="flex items-center justify-between gap-1 text-xs font-semibold text-muted-foreground">
                <span>Exempt Staff</span>
                <UserCheck className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
                {summaryCounts.exempt}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Live Presence Board (Zero PII, Hairline-Divided) */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
              Live Team Presence Board
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Direct and indirect reports resolved recursively from{" "}
            <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
              emp_reports_to_emp_id
            </code>
            . Simulate break transitions below to confirm live state
            synchronization.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-0">
          {trackedRows.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">
              No attendance-tracked team members found inside your active
              reporting tree.
            </div>
          ) : (
            <ul
              aria-label="Reporting-tree live presence records"
              className="divide-y divide-border"
            >
              {trackedRows.map((row) => {
                const meta = PRESENCE_BADGE_META[row.statusCode];
                const StatusIcon = meta.Icon;

                return (
                  <li
                    key={row.empId}
                    className="flex flex-col gap-4 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-foreground">
                          {row.displayName}
                        </p>
                        <span className="font-mono text-xs text-muted-foreground">
                          {row.empCode}
                        </span>
                        <Badge
                          variant="outline"
                          className="rounded-full border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-foreground"
                        >
                          {row.relationship === "DIRECT"
                            ? "Direct Report"
                            : row.relationship === "INDIRECT"
                              ? "Indirect Report"
                              : row.relationship === "OU_SCOPE"
                                ? "Assigned OU"
                                : "Global Preview"}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {row.ouName}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 text-xs">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            meta.badgeClass
                          )}
                        >
                          <StatusIcon className="size-3.5" aria-hidden="true" />
                          <span>{meta.label}</span>
                          <span className="font-mono text-[10px]">
                            ({meta.code})
                          </span>
                        </Badge>

                        {row.onApprovedLeave && (
                          <Badge
                            variant="secondary"
                            className="gap-1.5 rounded-full border border-status-meal-border bg-status-meal-bg px-2.5 py-0.5 text-xs font-semibold text-status-meal-fg"
                          >
                            <CalendarOff
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>On Leave</span>
                          </Badge>
                        )}

                        {row.expectedReturnAt && (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-medium text-foreground">
                            <Clock
                              className="size-3.5 text-brand-teal"
                              aria-hidden="true"
                            />
                            <span>
                              expected_return_at: {row.expectedReturnAt}
                            </span>
                          </span>
                        )}

                        {row.statusCode === "OVERBREAK" &&
                          row.overbreakMins > 0 && (
                            <span className="font-mono text-xs font-semibold text-status-overbreak-fg">
                              +{row.overbreakMins}m variance (coaching only ·
                              non-deductible)
                            </span>
                          )}
                      </div>

                      <p className="font-mono text-[11px] text-muted-foreground">
                        {row.shiftLabel}
                      </p>
                    </div>

                    <div
                      role="group"
                      aria-label={`Presence transitions for ${row.displayName}`}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleTransition(row.empId, "START_SHORT_BREAK")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                      >
                        <Coffee className="size-3.5" aria-hidden="true" />
                        <span>Short Break</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleTransition(row.empId, "START_MEAL_BREAK")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                      >
                        <UtensilsCrossed
                          className="size-3.5"
                          aria-hidden="true"
                        />
                        <span>Meal</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleTransition(row.empId, "BACK_TO_WORK")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>Working</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          handleTransition(row.empId, "FLAG_OVERBREAK")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                      >
                        <AlertTriangle
                          className="size-3.5"
                          aria-hidden="true"
                        />
                        <span>Overbreak</span>
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {exemptTeamStaff.length > 0 && (
            <div className="border-t border-border bg-surface-subtle/50 px-5 py-4 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5 text-xs">
                  <UserCheck
                    className="mt-0.5 size-4 shrink-0 text-brand-teal"
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-foreground">
                      Excluded from Missing-Punch Alerts (
                      <code className="font-mono text-[11px]">
                        emp_is_attendance_tracked = false
                      </code>
                      )
                    </p>
                    <p className="text-muted-foreground">
                      {exemptTeamStaff
                        .map(
                          (emp) =>
                            `${emp.emp_legal_full_name} (${emp.emp_code})`
                        )
                        .join(" · ")}
                    </p>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className="w-fit rounded-full border-border bg-card px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                >
                  {exemptTeamStaff.length} Exempt
                </Badge>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Team DTR Exception Queue (Reporting-Tree Scoped + Anti-Self-Approval + Out-of-Tree 403) */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                Team DTR Exception Queue
              </h2>
              <Badge
                variant="secondary"
                className="rounded-full bg-primary-subtle px-2.5 py-0.5 font-mono text-xs font-semibold text-primary tabular-nums"
              >
                {pendingScopedCount} pending
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Scoped to direct/indirect reports. Enforces{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                403_SELF_APPROVAL_BLOCKED
              </code>{" "}
              on self-submitted corrections and{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                403_OUT_OF_REPORTING_TREE
              </code>{" "}
              on non-subordinate records.
            </CardDescription>
          </div>

          {activeMember.teamScopeMode !== "GLOBAL_PREVIEW" && (
            <Button
              type="button"
              variant="outline"
              onClick={handleTestOutOfTreeDtrGuard}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <ShieldAlert className="size-4" aria-hidden="true" />
              <span>
                {activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                  ? "Test Out-of-OU Resolve (403)"
                  : "Test Out-of-Tree Resolve (403)"}
              </span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          {outOfTreeProbeError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
            >
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                  {outOfTreeProbeError.code}
                </span>
                <p className="leading-relaxed font-medium">
                  {outOfTreeProbeError.message}
                </p>
              </div>
            </div>
          )}

          {scopedExceptions.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No DTR exceptions in your reporting tree.
            </p>
          ) : (
            <ul
              aria-label="Reporting-tree DTR exceptions"
              className="divide-y divide-border rounded-xl border border-border"
            >
              {scopedExceptions.map((exc) => {
                const emp = employeeById.get(exc.exc_emp_id);
                const ouName =
                  unitById.get(exc.exc_ou_id)?.ou_name ?? "Operations";
                const isSelfSubmitted = exc.exc_mem_id === activeMember.mem_id;
                const isPending = exc.exc_status === "PENDING";
                const noteInputId = `team-dtr-note-${exc.exc_id}`;
                const hasInlineError =
                  inlineExceptionError?.excId === exc.exc_id;

                return (
                  <li key={exc.exc_id} className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-foreground">
                            {emp?.emp_legal_full_name ?? exc.exc_emp_id}
                          </p>
                          <span className="font-mono text-xs text-muted-foreground">
                            {emp?.emp_code ?? exc.exc_emp_id} · {exc.exc_id}
                          </span>
                          <Badge
                            variant="outline"
                            className="rounded-full border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-foreground"
                          >
                            {exc.exc_type_label}
                          </Badge>
                          {isSelfSubmitted && (
                            <Badge
                              variant="secondary"
                              className="gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-overbreak-fg"
                            >
                              <ShieldAlert
                                className="size-3"
                                aria-hidden="true"
                              />
                              <span>Self-Submitted · Anti-Self-Approval</span>
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {exc.exc_requested_adjustment}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          Shift Date: {exc.att_shift_date} · Unit: {ouName}
                        </p>
                      </div>

                      <Badge
                        variant="secondary"
                        className={cn(
                          "w-fit shrink-0 gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                          exc.exc_status === "APPROVED"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : exc.exc_status === "REJECTED"
                              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                              : "border-status-break-border bg-status-break-bg text-status-break-fg"
                        )}
                      >
                        {exc.exc_status === "APPROVED" ? (
                          <CheckCircle2
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        ) : exc.exc_status === "REJECTED" ? (
                          <XCircle className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Clock className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{exc.exc_status}</span>
                      </Badge>
                    </div>

                    {isPending ? (
                      <div className="space-y-3 pt-1">
                        <div className="space-y-1.5">
                          <label
                            htmlFor={noteInputId}
                            className="block text-xs font-semibold text-foreground"
                          >
                            Supervisor Audit Note ({exc.exc_id})
                          </label>
                          <input
                            id={noteInputId}
                            type="text"
                            value={exceptionNotes[exc.exc_id] ?? ""}
                            onChange={(e) =>
                              setExceptionNotes((prev) => ({
                                ...prev,
                                [exc.exc_id]: e.target.value,
                              }))
                            }
                            placeholder="Record shift handoff verification or coaching note..."
                            className={INPUT_CLASS}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant={isSelfSubmitted ? "outline" : "default"}
                            onClick={() =>
                              handleResolveException(exc.exc_id, "APPROVED")
                            }
                            className={cn(
                              "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold",
                              isSelfSubmitted &&
                                "border-status-overbreak-border bg-card text-status-overbreak-fg hover:bg-status-overbreak-bg"
                            )}
                          >
                            <CheckCircle2
                              className="size-4"
                              aria-hidden="true"
                            />
                            <span>
                              {isSelfSubmitted
                                ? "Test Self-Approve (403)"
                                : "Approve Exception"}
                            </span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handleResolveException(exc.exc_id, "REJECTED")
                            }
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                          >
                            <XCircle className="size-4" aria-hidden="true" />
                            <span>
                              {isSelfSubmitted
                                ? "Test Self-Reject (403)"
                                : "Reject"}
                            </span>
                          </Button>
                        </div>

                        {hasInlineError && inlineExceptionError && (
                          <div
                            role="alert"
                            className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                          >
                            <ShieldAlert
                              className="mt-0.5 size-4 shrink-0"
                              aria-hidden="true"
                            />
                            <div className="space-y-0.5">
                              {inlineExceptionError.code && (
                                <p className="font-mono text-[11px] font-semibold">
                                  {inlineExceptionError.code}
                                </p>
                              )}
                              <p className="leading-relaxed">
                                {inlineExceptionError.message}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 rounded-lg bg-surface-subtle/70 p-3 text-xs text-muted-foreground">
                        <ShieldCheck
                          className="mt-0.5 size-4 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                        <p>
                          <strong className="font-semibold text-foreground">
                            Resolution Note:
                          </strong>{" "}
                          {exc.exc_resolution_note} (by{" "}
                          <span className="font-mono">
                            {exc.exc_resolved_by_mem_id}
                          </span>
                          )
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
