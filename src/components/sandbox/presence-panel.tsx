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
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  computeNsdOverlap,
  SEC7_EXCEPTION_OPTIONS,
  validateShiftBreakPolicy,
  type BreakCategory,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
import {
  canOperatePresenceForEmployee,
  canViewOperationalPresenceRow,
} from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  SANDBOX_ORG_UNITS,
  SANDBOX_SHIFTS,
  SANDBOX_SIMULATED_LOCAL_TIME,
  type OutboundLogChannel,
  type PresenceStatus,
  type SandboxAttendanceRecord,
  type SandboxMemberGroupScope,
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
  attendance: readonly SandboxAttendanceRecord[];
  connectionMode: "wss" | "polling";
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
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WORKING: {
    baseLabel: "Working",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  ON_SHORT_BREAK: {
    baseLabel: "On 15m Break",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Coffee,
  },
  ON_MEAL_BREAK: {
    baseLabel: "On Meal",
    badgeClass:
      "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
    Icon: UtensilsCrossed,
  },
  OVERBREAK: {
    baseLabel: "Overbreak",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: AlertTriangle,
  },
  OFF_SHIFT: {
    baseLabel: "Off Shift",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    Icon: CircleOff,
  },
};

const SHIFT_START_ITEMS: Record<string, string> = {
  "08:00": "08:00 (Day Shift · 08:00–17:00)",
  "14:00": "14:00 (Mid Shift · 14:00–23:00)",
  "16:00": "16:00 (Evening Shift · 16:00–01:00)",
  "22:00": "22:00 (Overnight BPO · 22:00–07:00)",
  "04:00": "04:00 (Early Dawn · 04:00–13:00)",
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
  attendance,
  connectionMode,
  onToggleConnectionMode,
  onTriggerPresenceAction,
  onAppendOutboundLog,
  onAnnounce,
}: PresencePanelProps) {
  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );
  const shiftMap = React.useMemo(
    () => new Map(SANDBOX_SHIFTS.map((shf) => [shf.shf_id, shf])),
    []
  );
  const ouMap = React.useMemo(
    () => new Map(SANDBOX_ORG_UNITS.map((ou) => [ou.ou_id, ou])),
    []
  );

  const visibleRows = React.useMemo(
    () =>
      attendance.filter((row) => {
        const emp = employeeMap.get(row.att_emp_id);
        return emp ? canViewOperationalPresenceRow(viewerScope, emp) : false;
      }),
    [attendance, employeeMap, viewerScope]
  );

  const operableEmployees = React.useMemo(
    () =>
      visibleRows
        .map((row) => employeeMap.get(row.att_emp_id))
        .filter(
          (emp): emp is NonNullable<typeof emp> =>
            emp !== undefined && canOperatePresenceForEmployee(viewerScope, emp)
        ),
    [employeeMap, viewerScope, visibleRows]
  );

  const [selectedEmpId, setSelectedEmpId] = React.useState<string>(
    viewerScope.mgs_emp_id
  );
  const [panelLiveMessage, setPanelLiveMessage] = React.useState<string>(
    `Department presence board ready (${visibleRows.length} scoped team members).`
  );

  // Ensure selected employee always stays within the active viewer's operable scope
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

  // Guardrail Tester State (purely wired to validateShiftBreakPolicy)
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
      TOGGLE_CLOCK: "toggled Clock In / Out",
      START_SHORT_BREAK: "started 15m Paid Break",
      START_MEAL: "started 60m Meal Break",
      BACK_TO_WORK: "returned Back to Work",
      SIMULATE_OVERBREAK: "triggered Overbreak alert (non-deductible)",
    };
    const msg = `${activeTargetEmployee.emp_full_name} (${activeTargetEmployee.emp_code}) ${actionLabels[action]}.`;
    setPanelLiveMessage(msg);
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
    const announcement = `Loaded guardrail scenario: ${presetName}.`;
    setPanelLiveMessage(announcement);
    onAnnounce(announcement);
  };

  const handleLogGuardrailTest = () => {
    onAppendOutboundLog({
      channel: "AUDIT",
      eventKey: `attendance.break_policy.${guardrailResult.httpStatus}`,
      summary: `Guardrail test (${guardrailResult.httpStatus} ${guardrailResult.code}) as ${viewerScope.mgs_grp_code}.`,
      detail: `${guardrailResult.summary} NSD overlap: ${guardrailResult.nsd.grossNsdOverlapMins}m gross / ${guardrailResult.nsd.netPayableNsdMins}m net.`,
    });
    const msg = `Recorded guardrail result (${guardrailResult.httpStatus} ${guardrailResult.code}) to Simulated Outbound Log.`;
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

  return (
    <section
      id="presence-panel"
      aria-labelledby="presence-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Header & Connection Mode Indicator */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo"
            >
              Operational Status Only · Zero PII / Gov IDs
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              Clock Snapshot: {SANDBOX_SIMULATED_LOCAL_TIME} PHT
            </span>
          </div>
          <h1
            id="presence-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            Shift &amp; Live Break Presence Board
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            OU-scoped real-time shift telemetry displaying operational presence
            only, backed by one-tap accessible break controls (zero drag-and-drop)
            and Philippine Labor Code Art. 85/86 guardrails.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 text-xs font-semibold",
              connectionMode === "wss"
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-status-break-border bg-status-break-bg text-status-break-fg"
            )}
          >
            {connectionMode === "wss" ? (
              <Wifi className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {connectionMode === "wss"
                ? "Realtime: Simulated WSS"
                : "30s DB Polling Fallback"}
            </span>
          </span>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onToggleConnectionMode();
              setPanelLiveMessage(
                connectionMode === "wss"
                  ? "Switched presence transport to 30s DB Polling Fallback."
                  : "Restored presence transport to Realtime: Simulated WSS."
              );
            }}
            className="min-h-11 min-w-11 border-border-strong px-3.5 text-xs font-semibold text-foreground"
          >
            {connectionMode === "wss"
              ? "Preview 30s Polling Fallback"
              : "Switch to Simulated WSS"}
          </Button>
        </div>
      </div>

      {/* Live Status Region (WCAG 4.1.3) */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-4 py-3 text-xs text-foreground"
      >
        <Radio
          className="size-4 shrink-0 text-brand-teal"
          aria-hidden="true"
        />
        <p>
          <strong className="font-semibold">Presence Feed: </strong>
          <span className="text-muted-foreground">{panelLiveMessage}</span>
        </p>
      </div>

      {/* One-Tap Simulation Controls (WCAG 2.5.7 & 2.5.8 >= 44x44px) */}
      <Card className="border border-border bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border bg-surface-subtle/60 p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-base font-semibold text-foreground">
                One-Tap Shift &amp; Break Controls
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Single-pointer &amp; keyboard controls (&gt;= 44&times;44px
                targets). All break transitions enforce paid-rest-break
                non-deductibility and emit live presence events.
              </CardDescription>
            </div>

            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
              <label
                htmlFor="presence-target-employee"
                className="text-xs font-semibold text-foreground"
              >
                Target Employee:
              </label>
              <Select
                items={operableEmployeeItems}
                value={activeTargetEmpId}
                onValueChange={(value) => {
                  if (value) {
                    setSelectedEmpId(value);
                    const emp = employeeMap.get(value);
                    if (emp) {
                      const msg = `Selected ${emp.emp_full_name} for one-tap presence simulation.`;
                      setPanelLiveMessage(msg);
                      onAnnounce(msg);
                    }
                  }
                }}
              >
                <SelectTrigger
                  id="presence-target-employee"
                  className="min-h-11 min-w-60 border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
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
          </div>
        </CardHeader>

        <CardContent className="space-y-4 p-5">
          <div
            role="group"
            aria-label="One-tap shift and break simulation buttons"
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5"
          >
            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("TOGGLE_CLOCK")}
              className="min-h-11 min-w-11 justify-center gap-2 border-border-strong px-3 text-xs font-semibold text-foreground"
            >
              <Clock className="size-4 text-brand-indigo" aria-hidden="true" />
              <span>
                {activeTargetRecord?.att_presence_status === "OFF_SHIFT"
                  ? "Clock In"
                  : "Clock In / Out"}
              </span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("START_SHORT_BREAK")}
              className="min-h-11 min-w-11 justify-center gap-2 border-status-break-border bg-status-break-bg/50 px-3 text-xs font-semibold text-status-break-fg hover:bg-status-break-bg"
            >
              <Coffee className="size-4" aria-hidden="true" />
              <span>Start 15m Paid Break</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("START_MEAL")}
              className="min-h-11 min-w-11 justify-center gap-2 border-brand-indigo/30 bg-primary-subtle/50 px-3 text-xs font-semibold text-brand-indigo hover:bg-primary-subtle"
            >
              <UtensilsCrossed className="size-4" aria-hidden="true" />
              <span>Start 60m Meal</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("BACK_TO_WORK")}
              className="min-h-11 min-w-11 justify-center gap-2 border-status-working-border bg-status-working-bg/50 px-3 text-xs font-semibold text-status-working-fg hover:bg-status-working-bg"
            >
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <span>Back to Work</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => handlePresenceTap("SIMULATE_OVERBREAK")}
              className="min-h-11 min-w-11 justify-center gap-2 border-status-overbreak-border bg-status-overbreak-bg/50 px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <AlertTriangle className="size-4" aria-hidden="true" />
              <span>Simulate Overbreak</span>
            </Button>
          </div>

          {/* Operational Roster Cards (Zero PII) */}
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <span className="font-semibold text-muted-foreground">
              Board Summary:
            </span>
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
              const Icon = meta.Icon;
              return (
                <span
                  key={status}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold",
                    meta.badgeClass
                  )}
                >
                  <Icon className="size-3" aria-hidden="true" />
                  <span>
                    {meta.baseLabel}: {statusCounts[status]}
                  </span>
                </span>
              );
            })}
          </div>

          <ul
            aria-label="Department scoped operational presence roster"
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            {visibleRows.map((record) => {
              const emp = employeeMap.get(record.att_emp_id);
              const shift = shiftMap.get(record.att_shf_id);
              const ou = ouMap.get(record.att_ou_id);
              if (!emp || !shift) return null;

              const statusMeta =
                PRESENCE_STATUS_META[record.att_presence_status];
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
                    "flex flex-col justify-between gap-3 rounded-xl border p-4",
                    record.att_presence_status === "OVERBREAK"
                      ? "border-status-overbreak-border bg-status-overbreak-bg/30"
                      : isSelectedTarget
                        ? "border-brand-indigo bg-primary-subtle/20"
                        : "border-border bg-background"
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {emp.emp_full_name}
                        </span>
                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                          {emp.emp_code}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {ou?.ou_name ?? record.att_ou_materialized_path}
                      </p>
                    </div>

                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
                        statusMeta.badgeClass
                      )}
                    >
                      <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{formatPresenceLabel(record)}</span>
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-mono text-foreground">
                        <Globe className="size-3.5 text-brand-teal" aria-hidden="true" />
                        <span>
                          {shift.shf_start_local}–{shift.shf_end_local}{" "}
                          {shift.shf_iana_timezone}
                        </span>
                      </span>
                      {nsd.grossNsdOverlapMins > 0 && (
                        <span className="inline-flex items-center gap-1 rounded bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo">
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
        </CardContent>
      </Card>

      <Separator />

      {/* Interactive Labor Code Art. 85/86 Shift & Break Guardrail Tester */}
      <Card
        id="break-guardrail-tester"
        className="scroll-mt-24 border border-border bg-card shadow-xs ring-0"
      >
        <CardHeader className="border-b border-border bg-surface-subtle/60 p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className="border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-xs font-semibold text-accent-foreground"
                >
                  Labor Code Art. 85 / Art. 86 &amp; IRR Sec. 7 Validator
                </Badge>
                <span className="font-mono text-xs text-muted-foreground">
                  Active Actor: {viewerScope.mgs_grp_code}
                </span>
              </div>
              <CardTitle className="text-base font-semibold text-foreground sm:text-lg">
                Interactive Shift &amp; Break Policy Guardrail Tester
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Wired directly to{" "}
                <code className="font-mono text-foreground">
                  validateShiftBreakPolicy()
                </code>
                . Test 422 statutory blocks, 403 manager shortened-meal locks,
                22:00–06:00 NSD overlap calculation, and non-deductible
                paid-break overbreak alerts.
              </CardDescription>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleLogGuardrailTest}
              className="min-h-11 min-w-11 shrink-0 gap-2 border-border-strong px-3.5 text-xs font-semibold text-foreground"
            >
              <Play className="size-3.5 text-brand-indigo" aria-hidden="true" />
              <span>Record Test to Outbound Log</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5">
          {/* One-Click Statutory Scenarios */}
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Quick Statutory Test Scenarios
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  applyPreset("15m Meal (422 Art. 85 Hard Block)", {
                    breakCategory: "MEAL",
                    shiftStartLocal: "22:00",
                    ianaTimezone: "Asia/Manila",
                    mealDurationMins: 15,
                    mealStartOffsetMins: 240,
                    requestedIsPaid: false,
                    sec7Reason: "CONTINUOUS_16H_OPS",
                  })
                }
                className="min-h-11 border-border-strong px-3 text-xs font-semibold text-foreground"
              >
                15m Meal (422 Block)
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  applyPreset("Meal at 5h 15m (422 300m Ceiling)", {
                    breakCategory: "MEAL",
                    shiftStartLocal: "22:00",
                    ianaTimezone: "Asia/Manila",
                    mealDurationMins: 60,
                    mealStartOffsetMins: 315,
                    requestedIsPaid: false,
                    sec7Reason: "NONE",
                  })
                }
                className="min-h-11 border-border-strong px-3 text-xs font-semibold text-foreground"
              >
                Meal &gt; 300m Offset (422 Block)
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  applyPreset(
                    "30m Shortened Meal (403 as Manager / 200 Paid as HRBP)",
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
                className="min-h-11 border-border-strong px-3 text-xs font-semibold text-foreground"
              >
                30m Shortened Meal (Sec. 7 / 403 Manager)
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  applyPreset("15m Short Paid Break + 5m Overbreak", {
                    breakCategory: "SHORT_BREAK",
                    shiftStartLocal: "22:00",
                    ianaTimezone: "Asia/Manila",
                    shortBreakDurationMins: 15,
                    requestedIsPaid: false,
                    simulateOverbreakMins: 5,
                  })
                }
                className="min-h-11 border-border-strong px-3 text-xs font-semibold text-foreground"
              >
                15m Paid Break + Overbreak Alert
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  applyPreset("Overnight 22:00–07:00 NSD + 60m Regular Meal", {
                    breakCategory: "MEAL",
                    shiftStartLocal: "22:00",
                    ianaTimezone: "Asia/Manila",
                    mealDurationMins: 60,
                    mealStartOffsetMins: 240,
                    requestedIsPaid: false,
                    sec7Reason: "NONE",
                  })
                }
                className="min-h-11 border-border-strong px-3 text-xs font-semibold text-foreground"
              >
                Overnight NSD + 60m Meal (200 OK)
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Accessible Parameter Controls */}
            <div className="space-y-4 rounded-xl border border-border bg-background p-4 lg:col-span-7">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span
                    id="break-cat-label"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Break Category
                  </span>
                  <div
                    role="group"
                    aria-labelledby="break-cat-label"
                    className="grid grid-cols-2 gap-2"
                  >
                    <Button
                      type="button"
                      variant={breakCategory === "MEAL" ? "default" : "outline"}
                      aria-pressed={breakCategory === "MEAL"}
                      onClick={() => setBreakCategory("MEAL")}
                      className={cn(
                        "min-h-11 text-xs font-semibold",
                        breakCategory !== "MEAL" &&
                          "border-border-strong text-foreground"
                      )}
                    >
                      Meal Period
                    </Button>
                    <Button
                      type="button"
                      variant={
                        breakCategory === "SHORT_BREAK" ? "default" : "outline"
                      }
                      aria-pressed={breakCategory === "SHORT_BREAK"}
                      onClick={() => setBreakCategory("SHORT_BREAK")}
                      className={cn(
                        "min-h-11 text-xs font-semibold",
                        breakCategory !== "SHORT_BREAK" &&
                          "border-border-strong text-foreground"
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
                    IANA Shift Timezone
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
                      className="min-h-11 w-full border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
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
                      className="min-h-11 w-full border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(SHIFT_START_ITEMS).map(([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <span
                    id="overbreak-sim-label"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Observed Overbreak Simulation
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
                      className="min-h-11 border-border-strong text-xs font-semibold"
                    >
                      On-Time (0m)
                    </Button>
                    <Button
                      type="button"
                      variant={
                        simulateOverbreakMins > 0 ? "default" : "outline"
                      }
                      aria-pressed={simulateOverbreakMins > 0}
                      onClick={() => setSimulateOverbreakMins(5)}
                      className={cn(
                        "min-h-11 text-xs font-semibold",
                        simulateOverbreakMins === 0 &&
                          "border-border-strong text-foreground"
                      )}
                    >
                      +5m Overbreak
                    </Button>
                  </div>
                </div>
              </div>

              {breakCategory === "MEAL" ? (
                <>
                  <div className="space-y-1.5">
                    <span
                      id="meal-duration-label"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Meal Duration (minutes)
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
                            "min-h-11 min-w-14 font-mono text-xs font-semibold",
                            mealDurationMins !== mins &&
                              "border-border-strong text-foreground"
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
                      Meal Start Offset From Shift Start (Max 300m / 5th Hour)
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
                            "min-h-11 min-w-20 font-mono text-xs font-semibold",
                            mealStartOffsetMins !== offset &&
                              "border-border-strong text-foreground"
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
                      Sec. 7 Exception Reason (Required for 20–59m Shortened
                      Meals)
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
                        className="min-h-11 w-full border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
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
                </>
              ) : (
                <div className="space-y-1.5">
                  <span
                    id="short-break-dur-label"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Short Break Duration (5–20m Locked Paid)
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
                          "min-h-11 min-w-14 font-mono text-xs font-semibold",
                          shortBreakDurationMins !== mins &&
                            "border-border-strong text-foreground"
                        )}
                      >
                        {mins}m
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle/60 px-3 py-2 text-xs">
                <span className="text-muted-foreground">
                  Caller Requested Paid Flag (to test statutory coercion):
                </span>
                <Button
                  type="button"
                  variant="outline"
                  aria-pressed={requestedIsPaid}
                  onClick={() => setRequestedIsPaid((prev) => !prev)}
                  className="min-h-11 border-border-strong bg-card px-3 font-mono text-xs font-semibold text-foreground"
                >
                  requestedIsPaid = {String(requestedIsPaid)}
                </Button>
              </div>
            </div>

            {/* Live Policy Decision Output */}
            <div
              className={cn(
                "flex flex-col justify-between gap-4 rounded-xl border-2 p-5 lg:col-span-5",
                guardrailResult.httpStatus === 200
                  ? "border-status-working-border bg-status-working-bg/30"
                  : guardrailResult.httpStatus === 403
                    ? "border-status-break-border bg-status-break-bg/40"
                    : "border-status-overbreak-border bg-status-overbreak-bg/40"
              )}
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold",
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
                      HTTP {guardrailResult.httpStatus} · {guardrailResult.code}
                    </span>
                  </span>
                </div>

                <p className="text-sm font-semibold leading-relaxed text-foreground">
                  {guardrailResult.summary}
                </p>

                <p className="text-xs leading-relaxed text-muted-foreground">
                  <strong className="text-foreground">Citation: </strong>
                  {guardrailResult.statutoryCitation}
                </p>

                <dl className="grid grid-cols-2 gap-2.5 rounded-xl border border-border bg-card p-3.5 text-xs">
                  <div>
                    <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                      Resolved Break Type
                    </dt>
                    <dd className="mt-0.5 font-mono font-bold text-foreground">
                      {guardrailResult.resolvedBreakType ?? "BLOCKED"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                      Compensable (isPaid)
                    </dt>
                    <dd className="mt-0.5 font-mono font-bold text-foreground">
                      {guardrailResult.isPaid === null
                        ? "N/A"
                        : guardrailResult.isPaid
                          ? "true (PAID LOCK)"
                          : "false (UNPAID)"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                      NSD Overlap (22:00–06:00)
                    </dt>
                    <dd className="mt-0.5 font-mono font-bold text-brand-indigo">
                      {guardrailResult.nsd.grossNsdOverlapMins}m gross (
                      {guardrailResult.nsd.grossNsdOverlapHours}h)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                      Net Payable NSD
                    </dt>
                    <dd className="mt-0.5 font-mono font-bold text-brand-teal">
                      {guardrailResult.nsd.netPayableNsdMins}m (
                      {guardrailResult.nsd.shiftWindowLocal})
                    </dd>
                  </div>
                </dl>

                {guardrailResult.overbreak.isOverbreak && (
                  <div
                    role="alert"
                    className="rounded-xl border border-status-overbreak-border bg-card p-3.5 text-xs text-status-overbreak-fg"
                  >
                    <p className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Non-Deductible Paid-Break Overbreak Alert (+
                        {guardrailResult.overbreak.overbreakMins}m)
                      </span>
                    </p>
                    <p className="mt-1 leading-relaxed text-foreground">
                      {guardrailResult.overbreak.guidance}
                    </p>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-muted-foreground">
                Tip: Switch the top-bar Role-View Switcher between{" "}
                <strong className="text-foreground">PEOPLE_MANAGER</strong>{" "}
                (receives 403 on 20–59m shortened meals) and{" "}
                <strong className="text-foreground">PEOPLE_ADMIN</strong> /{" "}
                <strong className="text-foreground">ORG_OWNER</strong> (forces
                MEAL_SHORTENED_PAID).
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
