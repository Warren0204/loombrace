"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleOff,
  Clock,
  Coffee,
  Globe,
  Moon,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  UtensilsCrossed,
  Wifi,
  XCircle,
} from "lucide-react";
import type { PresenceSubView } from "@/components/sandbox/workspace-state";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  computeNsdOverlap,
  SEC7_EXCEPTION_OPTIONS,
  validateShiftBreakPolicy,
  type BreakCategory,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
import {
  canOperatePresenceForEmployee,
  canUsePolicyGuardrailTester,
  canViewOperationalPresenceRow,
  hasCapability,
} from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  SANDBOX_SHIFTS,
  SANDBOX_SIMULATED_LOCAL_TIME,
  type OutboundLogChannel,
  type PresenceStatus,
  type SandboxAttendanceRecord,
  type SandboxMemberGroupScope,
  type SandboxOrgUnit,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export type PresenceActionKind =
  | "TOGGLE_CLOCK"
  | "START_SHORT_BREAK"
  | "START_MEAL"
  | "BACK_TO_WORK"
  | "SIMULATE_OVERBREAK";

export interface PresencePanelProps {
  viewerScope: SandboxMemberGroupScope;
  orgUnits: readonly SandboxOrgUnit[];
  attendance: readonly SandboxAttendanceRecord[];
  connectionMode: "wss" | "polling";
  subView: PresenceSubView;
  selectedEmpId: string;
  onSubViewChange: (next: PresenceSubView) => void;
  onSelectedEmpIdChange: (empId: string) => void;
  onToggleConnectionMode: () => void;
  onTriggerPresenceAction: (empId: string, action: PresenceActionKind) => void;
  onAppendOutboundLog: (entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    summary: string;
    detail: string;
  }) => void;
  onAnnounce: (message: string) => void;
}

const PRESENCE_STATUS_META: Record<
  PresenceStatus,
  {
    readonly baseLabel: string;
    readonly badgeClass: string;
    readonly dotClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WORKING: {
    baseLabel: "Working",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    dotClass: "bg-status-working-dot",
    Icon: CheckCircle2,
  },
  ON_SHORT_BREAK: {
    baseLabel: "On 15m Break",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    dotClass: "bg-status-break-dot",
    Icon: Coffee,
  },
  ON_MEAL_BREAK: {
    baseLabel: "On Meal",
    badgeClass: "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
    dotClass: "bg-brand-indigo",
    Icon: UtensilsCrossed,
  },
  OVERBREAK: {
    baseLabel: "Overbreak",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    dotClass: "bg-status-overbreak-dot",
    Icon: AlertTriangle,
  },
  OFF_SHIFT: {
    baseLabel: "Off Shift",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    dotClass: "bg-muted-foreground",
    Icon: CircleOff,
  },
};

const SHIFT_START_ITEMS: Record<string, string> = {
  "08:00": "08:00 (Day · 08:00–17:00)",
  "14:00": "14:00 (Mid · 14:00–23:00)",
  "16:00": "16:00 (Evening · 16:00–01:00)",
  "22:00": "22:00 (Overnight · 22:00–07:00)",
  "04:00": "04:00 (Dawn · 04:00–13:00)",
};

const TIMEZONE_ITEMS: Record<string, string> = {
  "Asia/Manila": "Asia/Manila (PHT · UTC+8)",
  "America/New_York": "America/New_York (ET)",
};

const SEC7_SELECT_ITEMS: Record<Sec7ExceptionCode, string> = {
  NONE: SEC7_EXCEPTION_OPTIONS.NONE.label,
  NON_MANUAL_WORK: SEC7_EXCEPTION_OPTIONS.NON_MANUAL_WORK.label,
  CONTINUOUS_16H_OPS: SEC7_EXCEPTION_OPTIONS.CONTINUOUS_16H_OPS.label,
  URGENT_EMERGENCY_WORK: SEC7_EXCEPTION_OPTIONS.URGENT_EMERGENCY_WORK.label,
  PERISHABLE_GOODS: SEC7_EXCEPTION_OPTIONS.PERISHABLE_GOODS.label,
};

function formatPresenceLabel(record: SandboxAttendanceRecord): string {
  if (record.att_presence_status === "ON_SHORT_BREAK") {
    return record.att_expected_return_local
      ? `On 15m Break — Back ${record.att_expected_return_local}`
      : "On 15m Break";
  }
  if (record.att_presence_status === "ON_MEAL_BREAK") {
    return record.att_expected_return_local
      ? `On Meal — Back ${record.att_expected_return_local}`
      : "On Meal";
  }
  if (record.att_presence_status === "OVERBREAK") {
    return record.att_overbreak_mins > 0
      ? `Overbreak (+${record.att_overbreak_mins}m)`
      : "Overbreak";
  }
  return PRESENCE_STATUS_META[record.att_presence_status].baseLabel;
}

export function PresencePanel({
  viewerScope,
  orgUnits,
  attendance,
  connectionMode,
  subView,
  selectedEmpId,
  onSubViewChange,
  onSelectedEmpIdChange,
  onToggleConnectionMode,
  onTriggerPresenceAction,
  onAppendOutboundLog,
  onAnnounce,
}: PresencePanelProps) {
  const showGuardrailTab = canUsePolicyGuardrailTester(viewerScope);
  const canAuthorizeShortenedMeal = hasCapability(
    viewerScope,
    "attendance.shortened_meal.authorize"
  );
  const isEmployeeSelfOnly =
    !showGuardrailTab &&
    hasCapability(viewerScope, "presence.controls.manage_self");
  const isManagerView =
    hasCapability(viewerScope, "onboarding.readiness.view_reports") &&
    !canAuthorizeShortenedMeal;
  const isScopedHrAdmin =
    !hasCapability(viewerScope, "presence.board.view_tenant") &&
    canAuthorizeShortenedMeal;

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );
  const shiftMap = React.useMemo(
    () => new Map(SANDBOX_SHIFTS.map((shf) => [shf.shf_id, shf])),
    []
  );
  const ouMap = React.useMemo(
    () => new Map(orgUnits.map((ou) => [ou.ou_id, ou])),
    [orgUnits]
  );

  const visibleRows = React.useMemo(
    () =>
      attendance.filter((row) => {
        const emp = employeeMap.get(row.att_emp_id);
        return emp
          ? canViewOperationalPresenceRow(viewerScope, emp, SANDBOX_EMPLOYEES)
          : false;
      }),
    [attendance, employeeMap, viewerScope]
  );

  const operableEmployees = React.useMemo(
    () =>
      visibleRows
        .map((row) => employeeMap.get(row.att_emp_id))
        .filter(
          (emp): emp is NonNullable<typeof emp> =>
            emp !== undefined &&
            canOperatePresenceForEmployee(viewerScope, emp, SANDBOX_EMPLOYEES)
        ),
    [employeeMap, viewerScope, visibleRows]
  );

  const [panelLiveMessage, setPanelLiveMessage] = React.useState<string>(
    `Showing ${visibleRows.length} scoped team members.`
  );

  const activeTargetEmpId = React.useMemo(() => {
    if (operableEmployees.some((emp) => emp.emp_id === selectedEmpId)) {
      return selectedEmpId;
    }
    return operableEmployees[0]?.emp_id ?? viewerScope.mgs_emp_id;
  }, [operableEmployees, selectedEmpId, viewerScope.mgs_emp_id]);

  const activeTargetEmployee = employeeMap.get(activeTargetEmpId);
  const activeTargetRecord = attendance.find(
    (row) => row.att_emp_id === activeTargetEmpId
  );

  const operableEmployeeItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of operableEmployees) {
      map[emp.emp_id] = `${emp.emp_full_name} (${emp.emp_code})`;
    }
    return map;
  }, [operableEmployees]);

  // Guardrail Tester State (wired directly to validateShiftBreakPolicy)
  const [breakCategory, setBreakCategory] =
    React.useState<BreakCategory>("MEAL");
  const [shiftStartLocal, setShiftStartLocal] = React.useState<string>("22:00");
  const [ianaTimezone, setIanaTimezone] = React.useState<string>("Asia/Manila");
  const [mealDurationMins, setMealDurationMins] = React.useState<number>(30);
  const [mealStartOffsetMins, setMealStartOffsetMins] =
    React.useState<number>(240);
  const [shortBreakDurationMins, setShortBreakDurationMins] =
    React.useState<number>(15);
  const [requestedIsPaid, setRequestedIsPaid] = React.useState<boolean>(false);
  const [sec7Reason, setSec7Reason] =
    React.useState<Sec7ExceptionCode>("CONTINUOUS_16H_OPS");
  const [simulateOverbreakMins, setSimulateOverbreakMins] =
    React.useState<number>(0);

  const guardrailResult = React.useMemo(
    () =>
      validateShiftBreakPolicy({
        shiftStartLocal,
        shiftDurationMins: 540,
        ianaTimezone,
        breakCategory,
        mealDurationMins,
        mealStartOffsetMins,
        shortBreakDurationMins,
        requestedIsPaid,
        actorGroup: viewerScope.mgs_grp_code,
        sec7ExceptionReason: sec7Reason,
        actualBreakElapsedMins:
          simulateOverbreakMins > 0
            ? (breakCategory === "MEAL"
                ? mealDurationMins
                : shortBreakDurationMins) + simulateOverbreakMins
            : undefined,
      }),
    [
      breakCategory,
      ianaTimezone,
      mealDurationMins,
      mealStartOffsetMins,
      requestedIsPaid,
      sec7Reason,
      shiftStartLocal,
      shortBreakDurationMins,
      simulateOverbreakMins,
      viewerScope.mgs_grp_code,
    ]
  );

  const handlePresenceTap = (action: PresenceActionKind) => {
    if (!activeTargetEmployee) return;
    onTriggerPresenceAction(activeTargetEmployee.emp_id, action);
    const actionLabels: Record<PresenceActionKind, string> = {
      TOGGLE_CLOCK:
        activeTargetRecord?.att_presence_status === "OFF_SHIFT"
          ? "clocked in"
          : "clocked out",
      START_SHORT_BREAK: "started a 15m paid break",
      START_MEAL: "started a 60m meal break",
      BACK_TO_WORK: "returned to active work",
      SIMULATE_OVERBREAK: "triggered a non-deductible overbreak alert",
    };
    setPanelLiveMessage(
      `${activeTargetEmployee.emp_full_name} ${actionLabels[action]}.`
    );
  };

  const applyPreset = (
    presetName: string,
    config: {
      breakCategory: BreakCategory;
      shiftStartLocal: string;
      ianaTimezone: string;
      mealDurationMins?: number;
      mealStartOffsetMins?: number;
      shortBreakDurationMins?: number;
      requestedIsPaid?: boolean;
      sec7Reason?: Sec7ExceptionCode;
      simulateOverbreakMins?: number;
    }
  ) => {
    setBreakCategory(config.breakCategory);
    setShiftStartLocal(config.shiftStartLocal);
    setIanaTimezone(config.ianaTimezone);
    if (config.mealDurationMins !== undefined) {
      setMealDurationMins(config.mealDurationMins);
    }
    if (config.mealStartOffsetMins !== undefined) {
      setMealStartOffsetMins(config.mealStartOffsetMins);
    }
    if (config.shortBreakDurationMins !== undefined) {
      setShortBreakDurationMins(config.shortBreakDurationMins);
    }
    if (config.requestedIsPaid !== undefined) {
      setRequestedIsPaid(config.requestedIsPaid);
    }
    if (config.sec7Reason !== undefined) {
      setSec7Reason(config.sec7Reason);
    }
    setSimulateOverbreakMins(config.simulateOverbreakMins ?? 0);
    const announcement = `Loaded policy scenario: ${presetName}.`;
    setPanelLiveMessage(announcement);
    onAnnounce(announcement);
  };

  const handleLogGuardrailTest = () => {
    onAppendOutboundLog({
      channel: "AUDIT",
      eventKey: `attendance.break_policy.${guardrailResult.httpStatus}`,
      summary: `Break policy check (${guardrailResult.httpStatus} ${guardrailResult.code}) as ${viewerScope.mgs_grp_code}.`,
      detail: `${guardrailResult.summary} NSD overlap: ${guardrailResult.nsd.grossNsdOverlapMins}m gross / ${guardrailResult.nsd.netPayableNsdMins}m net.`,
    });
    const msg = `Recorded policy decision (${guardrailResult.httpStatus}) to Outbound Log.`;
    setPanelLiveMessage(msg);
    onAnnounce(msg);
  };

  const statusCounts = React.useMemo(
    () => ({
      WORKING: visibleRows.filter((r) => r.att_presence_status === "WORKING")
        .length,
      ON_SHORT_BREAK: visibleRows.filter(
        (r) => r.att_presence_status === "ON_SHORT_BREAK"
      ).length,
      ON_MEAL_BREAK: visibleRows.filter(
        (r) => r.att_presence_status === "ON_MEAL_BREAK"
      ).length,
      OVERBREAK: visibleRows.filter(
        (r) => r.att_presence_status === "OVERBREAK"
      ).length,
      OFF_SHIFT: visibleRows.filter(
        (r) => r.att_presence_status === "OFF_SHIFT"
      ).length,
    }),
    [visibleRows]
  );

  const headingTitle = isEmployeeSelfOnly
    ? "My Shift & Team Presence"
    : isManagerView
      ? "Shift & Live Break Board"
      : isScopedHrAdmin
        ? "Attendance & Policy (Operations OU)"
        : "Attendance & Guardrails";

  const headingDescription = isEmployeeSelfOnly
    ? `One-tap self-service controls for your shift plus Operations OU non-PII presence · Snapshot ${SANDBOX_SIMULATED_LOCAL_TIME} PHT`
    : isManagerView
      ? `Live presence for your direct and indirect reports plus shift/break scheduling within HR legal bounds · Snapshot ${SANDBOX_SIMULATED_LOCAL_TIME} PHT`
      : `Operational shift status (zero PII) and Labor Code Art. 85/86 Sec. 7 break guardrails · Snapshot ${SANDBOX_SIMULATED_LOCAL_TIME} PHT`;

  const renderOperationalFloor = () => (
    <div className="space-y-6">
      {/* One-Tap Shift & Break Action Bar (WCAG 2.5.7 & 2.5.8 >= 44x44px) */}
      <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-foreground">
              {isEmployeeSelfOnly
                ? "My Shift Controls"
                : "One-Tap Shift & Break Controls"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {isEmployeeSelfOnly && activeTargetEmployee
                ? `${activeTargetEmployee.emp_full_name} · Current status: ${activeTargetRecord ? formatPresenceLabel(activeTargetRecord) : "Off Shift"}`
                : "Single-tap controls for daily shift transitions and overbreak checks."}
            </p>
          </div>

          {operableEmployees.length > 1 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="presence-target-employee"
                className="text-xs font-medium text-muted-foreground"
              >
                Employee
              </label>
              <Select
                items={operableEmployeeItems}
                value={activeTargetEmpId}
                onValueChange={(value) => {
                  if (value) {
                    onSelectedEmpIdChange(value);
                    const emp = employeeMap.get(value);
                    if (emp) {
                      const msg = `Selected ${emp.emp_full_name} for shift controls.`;
                      setPanelLiveMessage(msg);
                      onAnnounce(msg);
                    }
                  }
                }}
              >
                <SelectTrigger
                  id="presence-target-employee"
                  className="min-h-11 min-w-56 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {operableEmployees.map((emp) => (
                    <SelectItem key={emp.emp_id} value={emp.emp_id}>
                      {emp.emp_full_name} ({emp.emp_code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <div
          role="group"
          aria-label="One-tap shift and break actions"
          className={cn(
            "grid grid-cols-1 gap-2.5 sm:grid-cols-2",
            isEmployeeSelfOnly ? "lg:grid-cols-4" : "lg:grid-cols-5"
          )}
        >
          <Button
            type="button"
            variant="outline"
            onClick={() => handlePresenceTap("TOGGLE_CLOCK")}
            className="min-h-11 min-w-11 justify-center gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
          >
            <Clock className="size-4 text-brand-indigo" aria-hidden="true" />
            <span>
              {activeTargetRecord?.att_presence_status === "OFF_SHIFT"
                ? "Clock In"
                : "Clock Out"}
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => handlePresenceTap("START_SHORT_BREAK")}
            className="min-h-11 min-w-11 justify-center gap-2 rounded-lg border-status-break-border bg-status-break-bg/50 px-3 text-xs font-semibold text-status-break-fg hover:bg-status-break-bg"
          >
            <Coffee className="size-4" aria-hidden="true" />
            <span>Start 15m Paid Break</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => handlePresenceTap("START_MEAL")}
            className="min-h-11 min-w-11 justify-center gap-2 rounded-lg border-brand-indigo/30 bg-primary-subtle/50 px-3 text-xs font-semibold text-brand-indigo hover:bg-primary-subtle"
          >
            <UtensilsCrossed className="size-4" aria-hidden="true" />
            <span>Start 60m Meal</span>
          </Button>

          <Button
            type="button"
            variant="default"
            onClick={() => handlePresenceTap("BACK_TO_WORK")}
            className="min-h-11 min-w-11 justify-center gap-2 rounded-lg px-3 text-xs font-semibold"
          >
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <span>Back to Work</span>
          </Button>

          {!isEmployeeSelfOnly && (
            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("SIMULATE_OVERBREAK")}
              className="min-h-11 min-w-11 justify-center gap-2 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/50 px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <AlertTriangle className="size-4" aria-hidden="true" />
              <span>Test Overbreak</span>
            </Button>
          )}
        </div>
      </div>

      {/* Quiet Horizontal Summary Strip + Live Status */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          {(
            [
              "WORKING",
              "ON_SHORT_BREAK",
              "ON_MEAL_BREAK",
              "OVERBREAK",
              "OFF_SHIFT",
            ] as const
          ).map((status) => {
            const meta = PRESENCE_STATUS_META[status];
            return (
              <span key={status} className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", meta.dotClass)}
                />
                <span>{meta.baseLabel}</span>
                <strong className="font-semibold text-foreground tabular-nums">
                  {statusCounts[status]}
                </strong>
              </span>
            );
          })}
        </div>

        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="text-xs text-muted-foreground"
        >
          {panelLiveMessage}
        </p>
      </div>

      {/* Scannable Team Presence Grid (Non-PII) */}
      <ul
        aria-label="Department scoped operational presence roster"
        className="grid grid-cols-1 gap-4 md:grid-cols-2"
      >
        {visibleRows.map((record) => {
          const emp = employeeMap.get(record.att_emp_id);
          const shift = shiftMap.get(record.att_shf_id);
          const ou = ouMap.get(record.att_ou_id);
          if (!emp || !shift) return null;

          const statusMeta = PRESENCE_STATUS_META[record.att_presence_status];
          const StatusIcon = statusMeta.Icon;
          const nsd = computeNsdOverlap(
            shift.shf_start_local,
            shift.shf_duration_mins,
            shift.shf_iana_timezone
          );
          const isSelectedTarget = emp.emp_id === activeTargetEmpId;

          return (
            <li
              key={record.att_id}
              className={cn(
                "flex flex-col justify-between gap-3.5 rounded-xl border bg-card p-5 transition-colors",
                record.att_presence_status === "OVERBREAK"
                  ? "border-status-overbreak-border bg-status-overbreak-bg/25"
                  : isSelectedTarget
                    ? "border-brand-indigo/60 ring-1 ring-brand-indigo/20"
                    : "border-border/70"
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {emp.emp_full_name}
                    {emp.emp_id === viewerScope.mgs_emp_id && (
                      <span className="ml-1.5 text-xs font-medium text-brand-indigo">
                        (You)
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {ou?.ou_name ?? record.att_ou_materialized_path} ·{" "}
                    <span className="font-mono">{emp.emp_code}</span>
                  </p>
                </div>

                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    statusMeta.badgeClass
                  )}
                >
                  <StatusIcon
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{formatPresenceLabel(record)}</span>
                </span>
              </div>

              <div className="space-y-1.5 border-t border-border/50 pt-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 font-mono text-foreground tabular-nums">
                    <Globe
                      className="size-3.5 text-brand-teal"
                      aria-hidden="true"
                    />
                    <span>
                      {shift.shf_start_local}–{shift.shf_end_local}{" "}
                      {shift.shf_iana_timezone}
                    </span>
                  </span>
                  {nsd.grossNsdOverlapMins > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo">
                      <Moon className="size-3" aria-hidden="true" />
                      <span>NSD {nsd.grossNsdOverlapHours}h</span>
                    </span>
                  )}
                </div>
                <p className="text-muted-foreground">
                  {record.att_operational_note}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <section
      id="presence-panel"
      aria-labelledby="presence-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Clean Header + Compact Realtime Transport Toggle */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1
            id="presence-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            {headingTitle}
          </h1>
          <p className="text-sm text-muted-foreground">{headingDescription}</p>
        </div>

        {/* Compact Realtime: WSS / 30s Polling Control */}
        <Button
          type="button"
          variant="outline"
          aria-pressed={connectionMode === "polling"}
          onClick={() => {
            onToggleConnectionMode();
            setPanelLiveMessage(
              connectionMode === "wss"
                ? "Switched transport to 30s Polling fallback."
                : "Restored transport to Realtime WSS."
            );
          }}
          className="min-h-11 min-w-11 shrink-0 gap-2.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
        >
          {connectionMode === "wss" ? (
            <Wifi
              className="size-4 text-status-working-dot"
              aria-hidden="true"
            />
          ) : (
            <RefreshCw
              className="size-4 text-status-break-dot"
              aria-hidden="true"
            />
          )}
          <span>
            {connectionMode === "wss"
              ? "Realtime: WSS"
              : "Fallback: 30s Polling"}
          </span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            Switch
          </span>
        </Button>
      </div>

      {/* EMPLOYEE lands purely on Operational Floor — zero HR Policy Guardrail Tester clutter */}
      {!showGuardrailTab ? (
        renderOperationalFloor()
      ) : (
        <Tabs
          value={subView}
          onValueChange={(value) => {
            if (value === "floor" || value === "guardrail") {
              onSubViewChange(value);
              onAnnounce(
                value === "floor"
                  ? "Viewing Operational Floor presence board."
                  : isManagerView
                    ? "Viewing Shift and Break Scheduler."
                    : "Viewing Labor Code Art. 85/86 Policy Guardrails."
              );
            }
          }}
          className="space-y-6"
        >
          <TabsList
            aria-label="Attendance and break views"
            className="h-auto w-full rounded-lg bg-muted/60 p-1 sm:w-fit"
          >
            <TabsTrigger
              value="floor"
              className="min-h-11 flex-1 gap-2 rounded-md px-4 text-xs font-semibold sm:flex-initial"
            >
              <Users className="size-4" aria-hidden="true" />
              <span>Operational Floor ({visibleRows.length})</span>
            </TabsTrigger>
            <TabsTrigger
              value="guardrail"
              className="min-h-11 flex-1 gap-2 rounded-md px-4 text-xs font-semibold sm:flex-initial"
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              <span>
                {isManagerView
                  ? "Shift & Break Scheduler"
                  : isScopedHrAdmin
                    ? "Sec. 7 Meal Policy (Ops OU)"
                    : "Policy Guardrail Tester"}
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="floor" className="mt-0">
            {renderOperationalFloor()}
          </TabsContent>

          {/* SECONDARY TAB: LABOR CODE ART. 85/86 POLICY GUARDRAIL / SCHEDULER */}
          <TabsContent
            value="guardrail"
            id="break-guardrail-tester"
            className="scroll-mt-24 mt-0 space-y-6"
          >
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-muted-foreground">
                Quick Labor Code Art. 85/86 scenarios (evaluating as{" "}
                <strong className="font-semibold text-foreground">
                  {viewerScope.mgs_grp_code}
                </strong>
                {isScopedHrAdmin && " · Scoped to Operations OU"}):
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    applyPreset("15m Meal (422 Legal Floor)", {
                      breakCategory: "MEAL",
                      shiftStartLocal: "22:00",
                      ianaTimezone: "Asia/Manila",
                      mealDurationMins: 15,
                      mealStartOffsetMins: 240,
                      requestedIsPaid: false,
                      sec7Reason: "CONTINUOUS_16H_OPS",
                    })
                  }
                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                >
                  15m Meal (422 Block)
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    applyPreset("Meal after 5h (422 Ceiling)", {
                      breakCategory: "MEAL",
                      shiftStartLocal: "22:00",
                      ianaTimezone: "Asia/Manila",
                      mealDurationMins: 60,
                      mealStartOffsetMins: 315,
                      requestedIsPaid: false,
                      sec7Reason: "NONE",
                    })
                  }
                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                >
                  Meal &gt; 5h Offset (422 Block)
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    applyPreset(
                      canAuthorizeShortenedMeal
                        ? "30m Shortened Meal (200 Forced Paid)"
                        : "30m Shortened Meal (403 Manager Forbidden)",
                      {
                        breakCategory: "MEAL",
                        shiftStartLocal: "22:00",
                        ianaTimezone: "Asia/Manila",
                        mealDurationMins: 30,
                        mealStartOffsetMins: 240,
                        requestedIsPaid: false,
                        sec7Reason: "CONTINUOUS_16H_OPS",
                      }
                    )
                  }
                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                >
                  {canAuthorizeShortenedMeal
                    ? "30m Shortened Meal (Sec. 7 Paid)"
                    : "30m Shortened Meal (403 Forbidden)"}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    applyPreset("15m Paid Break + 5m Overbreak", {
                      breakCategory: "SHORT_BREAK",
                      shiftStartLocal: "22:00",
                      ianaTimezone: "Asia/Manila",
                      shortBreakDurationMins: 15,
                      requestedIsPaid: false,
                      simulateOverbreakMins: 5,
                    })
                  }
                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                >
                  15m Paid Break + Overbreak
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    applyPreset("Overnight 22:00–07:00 NSD + 60m Meal", {
                      breakCategory: "MEAL",
                      shiftStartLocal: "22:00",
                      ianaTimezone: "Asia/Manila",
                      mealDurationMins: 60,
                      mealStartOffsetMins: 240,
                      requestedIsPaid: false,
                      sec7Reason: "NONE",
                    })
                  }
                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                >
                  Overnight NSD + 60m Meal (200 OK)
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Left: Clean Policy Parameter Form */}
              <div className="space-y-5 rounded-xl border border-border/70 bg-card p-5 sm:p-6 lg:col-span-7">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span
                      id="break-cat-label"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Break Type
                    </span>
                    <div
                      role="group"
                      aria-labelledby="break-cat-label"
                      className="grid grid-cols-2 gap-2"
                    >
                      <Button
                        type="button"
                        variant={
                          breakCategory === "MEAL" ? "default" : "outline"
                        }
                        aria-pressed={breakCategory === "MEAL"}
                        onClick={() => setBreakCategory("MEAL")}
                        className={cn(
                          "min-h-11 rounded-lg text-xs font-semibold",
                          breakCategory !== "MEAL" &&
                            "border-border-strong bg-card text-foreground"
                        )}
                      >
                        Meal Period
                      </Button>
                      <Button
                        type="button"
                        variant={
                          breakCategory === "SHORT_BREAK"
                            ? "default"
                            : "outline"
                        }
                        aria-pressed={breakCategory === "SHORT_BREAK"}
                        onClick={() => setBreakCategory("SHORT_BREAK")}
                        className={cn(
                          "min-h-11 rounded-lg text-xs font-semibold",
                          breakCategory !== "SHORT_BREAK" &&
                            "border-border-strong bg-card text-foreground"
                        )}
                      >
                        Short Break
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="guardrail-timezone"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Shift Timezone
                    </label>
                    <Select
                      items={TIMEZONE_ITEMS}
                      value={ianaTimezone}
                      onValueChange={(value) => {
                        if (value) setIanaTimezone(value);
                      }}
                    >
                      <SelectTrigger
                        id="guardrail-timezone"
                        className="min-h-11 w-full rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(TIMEZONE_ITEMS).map(([key, label]) => (
                          <SelectItem key={key} value={key}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="guardrail-shift-start"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Shift Start (9h Window · NSD 22:00–06:00)
                    </label>
                    <Select
                      items={SHIFT_START_ITEMS}
                      value={shiftStartLocal}
                      onValueChange={(value) => {
                        if (value) setShiftStartLocal(value);
                      }}
                    >
                      <SelectTrigger
                        id="guardrail-shift-start"
                        className="min-h-11 w-full rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(SHIFT_START_ITEMS).map(
                          ([key, label]) => (
                            <SelectItem key={key} value={key}>
                              {label}
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <span
                      id="overbreak-sim-label"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Overbreak Check
                    </span>
                    <div
                      role="group"
                      aria-labelledby="overbreak-sim-label"
                      className="grid grid-cols-2 gap-2"
                    >
                      <Button
                        type="button"
                        variant={
                          simulateOverbreakMins === 0 ? "secondary" : "outline"
                        }
                        aria-pressed={simulateOverbreakMins === 0}
                        onClick={() => setSimulateOverbreakMins(0)}
                        className="min-h-11 rounded-lg border-border-strong text-xs font-semibold"
                      >
                        On-Time
                      </Button>
                      <Button
                        type="button"
                        variant={
                          simulateOverbreakMins > 0 ? "default" : "outline"
                        }
                        aria-pressed={simulateOverbreakMins > 0}
                        onClick={() => setSimulateOverbreakMins(5)}
                        className={cn(
                          "min-h-11 rounded-lg text-xs font-semibold",
                          simulateOverbreakMins === 0 &&
                            "border-border-strong bg-card text-foreground"
                        )}
                      >
                        +5m Overbreak
                      </Button>
                    </div>
                  </div>
                </div>

                {breakCategory === "MEAL" ? (
                  <div className="space-y-4 border-t border-border/60 pt-5">
                    <div className="space-y-1.5">
                      <span
                        id="meal-duration-label"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Duration (20m statutory floor · 60m regular unpaid)
                      </span>
                      <div
                        role="group"
                        aria-labelledby="meal-duration-label"
                        className="flex flex-wrap gap-2"
                      >
                        {[15, 20, 30, 45, 60].map((mins) => (
                          <Button
                            key={mins}
                            type="button"
                            variant={
                              mealDurationMins === mins ? "default" : "outline"
                            }
                            aria-pressed={mealDurationMins === mins}
                            onClick={() => setMealDurationMins(mins)}
                            className={cn(
                              "min-h-11 min-w-14 rounded-lg font-mono text-xs font-semibold",
                              mealDurationMins !== mins &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {mins}m
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span
                        id="meal-offset-label"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Start Offset (300m / 5th-hour ceiling)
                      </span>
                      <div
                        role="group"
                        aria-labelledby="meal-offset-label"
                        className="flex flex-wrap gap-2"
                      >
                        {[180, 240, 300, 315].map((offset) => (
                          <Button
                            key={offset}
                            type="button"
                            variant={
                              mealStartOffsetMins === offset
                                ? "default"
                                : "outline"
                            }
                            aria-pressed={mealStartOffsetMins === offset}
                            onClick={() => setMealStartOffsetMins(offset)}
                            className={cn(
                              "min-h-11 min-w-20 rounded-lg font-mono text-xs font-semibold",
                              mealStartOffsetMins !== offset &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {offset}m
                          </Button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="sec7-exception-select"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Sec. 7 Statutory Exception (Required for 20–59m
                        Shortened Meals)
                      </label>
                      <Select
                        items={SEC7_SELECT_ITEMS}
                        value={sec7Reason}
                        onValueChange={(value) => {
                          if (value) setSec7Reason(value as Sec7ExceptionCode);
                        }}
                      >
                        <SelectTrigger
                          id="sec7-exception-select"
                          className="min-h-11 w-full rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(
                            Object.entries(SEC7_SELECT_ITEMS) as [
                              Sec7ExceptionCode,
                              string,
                            ][]
                          ).map(([code, label]) => (
                            <SelectItem key={code} value={code}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5 border-t border-border/60 pt-5">
                    <span
                      id="short-break-dur-label"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Short Break Duration (5–20m unconditionally paid)
                    </span>
                    <div
                      role="group"
                      aria-labelledby="short-break-dur-label"
                      className="flex flex-wrap gap-2"
                    >
                      {[5, 10, 15, 20, 25].map((mins) => (
                        <Button
                          key={mins}
                          type="button"
                          variant={
                            shortBreakDurationMins === mins
                              ? "default"
                              : "outline"
                          }
                          aria-pressed={shortBreakDurationMins === mins}
                          onClick={() => setShortBreakDurationMins(mins)}
                          className={cn(
                            "min-h-11 min-w-14 rounded-lg font-mono text-xs font-semibold",
                            shortBreakDurationMins !== mins &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          {mins}m
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-4 py-3 text-xs">
                  <span className="text-muted-foreground">
                    Test unpaid override flag (proves paid-break statutory
                    lock):
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={requestedIsPaid}
                    onClick={() => setRequestedIsPaid((prev) => !prev)}
                    className="min-h-11 rounded-lg border-border-strong bg-card px-3 font-mono text-xs font-semibold text-foreground"
                  >
                    requestedIsPaid = {String(requestedIsPaid)}
                  </Button>
                </div>
              </div>

              {/* Right: Calm Instant Policy Decision Panel */}
              <div
                className={cn(
                  "flex flex-col justify-between gap-5 rounded-xl border p-5 sm:p-6 lg:col-span-5",
                  guardrailResult.httpStatus === 200
                    ? "border-status-working-border bg-status-working-bg/25"
                    : guardrailResult.httpStatus === 403
                      ? "border-status-break-border bg-status-break-bg/35"
                      : "border-status-overbreak-border bg-status-overbreak-bg/35"
                )}
              >
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
                        guardrailResult.httpStatus === 200
                          ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                          : guardrailResult.httpStatus === 403
                            ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                            : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                      )}
                    >
                      {guardrailResult.httpStatus === 200 ? (
                        <ShieldCheck className="size-3.5" aria-hidden="true" />
                      ) : guardrailResult.httpStatus === 403 ? (
                        <ShieldAlert className="size-3.5" aria-hidden="true" />
                      ) : (
                        <XCircle className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {guardrailResult.httpStatus === 200
                          ? "Allowed (200)"
                          : guardrailResult.httpStatus === 403
                            ? "Forbidden (403)"
                            : "Blocked (422)"}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {guardrailResult.code}
                    </span>
                  </div>

                  <p className="text-sm font-semibold leading-relaxed text-foreground">
                    {guardrailResult.summary}
                  </p>

                  <dl className="grid grid-cols-2 gap-3 rounded-lg bg-card p-4 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Break Type</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-foreground">
                        {guardrailResult.resolvedBreakType ?? "BLOCKED"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Compensable</dt>
                      <dd className="mt-0.5 font-semibold text-foreground">
                        {guardrailResult.isPaid === null
                          ? "N/A"
                          : guardrailResult.isPaid
                            ? "Paid (Locked)"
                            : "Unpaid (Duty-Free)"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        NSD (22:00–06:00)
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-brand-indigo tabular-nums">
                        {guardrailResult.nsd.grossNsdOverlapMins}m (
                        {guardrailResult.nsd.grossNsdOverlapHours}h)
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Net Payable NSD</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-brand-teal tabular-nums">
                        {guardrailResult.nsd.netPayableNsdMins}m (
                        {guardrailResult.nsd.shiftWindowLocal})
                      </dd>
                    </div>
                  </dl>

                  {guardrailResult.overbreak.isOverbreak && (
                    <div
                      role="alert"
                      className="rounded-lg border border-status-overbreak-border bg-card p-3.5 text-xs"
                    >
                      <p className="flex items-center gap-1.5 font-semibold text-status-overbreak-fg">
                        <AlertTriangle
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          Non-Deductible Overbreak Alert (+
                          {guardrailResult.overbreak.overbreakMins}m)
                        </span>
                      </p>
                      <p className="mt-1 leading-relaxed text-muted-foreground">
                        {guardrailResult.overbreak.guidance}
                      </p>
                    </div>
                  )}

                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {guardrailResult.statutoryCitation}
                  </p>
                </div>

                <div className="space-y-3 border-t border-border/60 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleLogGuardrailTest}
                    className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                  >
                    <Play
                      className="size-3.5 text-brand-indigo"
                      aria-hidden="true"
                    />
                    <span>Record Result to Outbound Log</span>
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      )}
    </section>
  );
}
