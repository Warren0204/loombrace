"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  CircleOff,
  Clock,
  Coffee,
  FileEdit,
  Globe,
  Info,
  LogIn,
  LogOut,
  Moon,
  Play,
  RefreshCw,
  Send,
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { formatMinutesToLocalTime } from "@/lib/attendance/break-validator";
import { formatDurationHoursMinutes } from "@/lib/fixtures/org-setup";
import type { DtrExceptionType } from "@/lib/fixtures/workspace-operations";
import { cn } from "@/lib/utils";
import type { OperationalPresenceStatus } from "@/lib/workspace/operations-engine";
import {
  DTR_EXCEPTION_TYPE_LABELS,
  evaluateMealDutyFreeReclassification,
  filterDepartmentPresenceBoard,
  resolveDtrCorrectionApprover,
  resolveOvernightShiftAnchor,
  type SelfPresencePunchAction,
} from "@/lib/workspace/self-service";
import {
  mapOperationalPresenceCode,
  type TeamOperationalPresenceCode,
} from "@/lib/workspace/team-access";

export interface MeShiftPresenceTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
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
    badgeClass: "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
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

function parseLocalTimeToMins(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return 0;
  return (
    Math.min(23, Math.max(0, Number.parseInt(match[1], 10))) * 60 +
    Math.min(59, Math.max(0, Number.parseInt(match[2], 10)))
  );
}

function formatBreakWindow(
  shiftStartLocal: string,
  offsetMins: number,
  durationMins: number
): string {
  const startMins = parseLocalTimeToMins(shiftStartLocal) + offsetMins;
  return `${formatMinutesToLocalTime(startMins)}–${formatMinutesToLocalTime(startMins + durationMins)}`;
}

export function MeShiftPresenceTab({ onNotify }: MeShiftPresenceTabProps) {
  const {
    organization,
    shiftPolicy,
    orgUnits,
    employees,
    activeMember,
    presenceRecords,
    realtimeMode,
    dtrExceptions,
    teamShiftSchedules,
    submitSelfPresencePunch,
    submitSelfDtrException,
  } = useWorkspaceState();

  const [interruptedMealPreview, setInterruptedMealPreview] =
    React.useState(false);
  const [dtrSheetOpen, setDtrSheetOpen] = React.useState(false);
  const [dtrShiftDate, setDtrShiftDate] = React.useState("2026-12-12");
  const [dtrType, setDtrType] =
    React.useState<DtrExceptionType>("MISSED_CLOCK_OUT");
  const [dtrAdjustment, setDtrAdjustment] = React.useState("");
  const [dtrInlineError, setDtrInlineError] = React.useState<string | null>(
    null
  );
  const [presenceLiveNote, setPresenceLiveNote] = React.useState("");

  const activeEmployee = React.useMemo(
    () => employees.find((emp) => emp.emp_id === activeMember.emp_id) ?? null,
    [activeMember.emp_id, employees]
  );

  const ownPresenceRecord = React.useMemo(
    () =>
      presenceRecords.find((rec) => rec.att_emp_id === activeMember.emp_id) ??
      null,
    [activeMember.emp_id, presenceRecords]
  );

  const ownSchedule = React.useMemo(
    () =>
      teamShiftSchedules.find(
        (sch) => sch.sch_emp_id === activeMember.emp_id
      ) ?? null,
    [activeMember.emp_id, teamShiftSchedules]
  );

  const currentRawStatus: OperationalPresenceStatus =
    ownPresenceRecord?.att_presence_status ?? "OFF_SHIFT";
  const currentStatusCode = mapOperationalPresenceCode(currentRawStatus);
  const currentStatusMeta = PRESENCE_BADGE_META[currentStatusCode];
  const CurrentStatusIcon = currentStatusMeta.Icon;

  const isTracked = activeEmployee?.is_attendance_tracked ?? false;
  const shiftName = ownSchedule?.shf_name ?? shiftPolicy.shf_name;
  const shiftStartLocal =
    ownSchedule?.shf_start_local ?? shiftPolicy.shf_start_local;
  const shiftEndLocal = ownSchedule?.shf_end_local ?? shiftPolicy.shf_end_local;
  const shiftDate =
    ownPresenceRecord?.att_shift_date ??
    ownSchedule?.sch_shift_date ??
    "2026-12-12";
  const ianaTimezone =
    ownPresenceRecord?.att_iana_timezone ??
    ownSchedule?.shf_iana_timezone ??
    organization.org_default_timezone;
  const serverUtcReadout =
    ownPresenceRecord?.att_last_updated_utc ?? "2026-12-12T01:00:00Z";

  const break1Offset = ownSchedule?.brk1_start_offset_mins ?? 120;
  const break1Mins =
    ownSchedule?.brk1_duration_mins ?? shiftPolicy.shf_short_break_duration_mins;
  const mealOffset =
    ownSchedule?.meal_start_offset_mins ??
    shiftPolicy.shf_meal_start_offset_mins;
  const mealMins =
    ownSchedule?.meal_duration_mins ?? shiftPolicy.shf_meal_duration_mins;
  const mealIsPaidBySec7 =
    ownSchedule?.meal_is_paid ?? shiftPolicy.shf_meal_is_paid;
  const break2Offset = ownSchedule?.brk2_start_offset_mins ?? 390;
  const break2Mins =
    ownSchedule?.brk2_duration_mins ?? shiftPolicy.shf_short_break_duration_mins;

  const shiftAnchor = React.useMemo(
    () =>
      resolveOvernightShiftAnchor({
        shiftStartLocal,
        shiftEndLocal,
        shiftDate,
      }),
    [shiftDate, shiftEndLocal, shiftStartLocal]
  );

  const mealEvaluation = React.useMemo(
    () =>
      evaluateMealDutyFreeReclassification({
        shiftStartLocal,
        shiftEndLocal,
        ianaTimezone,
        mealStartOffsetMins: mealOffset,
        mealDurationMins: mealMins,
        mealIsPaidBySec7,
        brkIsDutyFree: !interruptedMealPreview,
      }),
    [
      ianaTimezone,
      interruptedMealPreview,
      mealIsPaidBySec7,
      mealMins,
      mealOffset,
      shiftEndLocal,
      shiftStartLocal,
    ]
  );

  const approver = React.useMemo(
    () => resolveDtrCorrectionApprover({ actor: activeMember, employees }),
    [activeMember, employees]
  );

  const ownDtrExceptions = React.useMemo(
    () =>
      dtrExceptions.filter((exc) => exc.exc_emp_id === activeMember.emp_id),
    [activeMember.emp_id, dtrExceptions]
  );

  const departmentBoard = React.useMemo(
    () =>
      filterDepartmentPresenceBoard({
        actor: activeMember,
        employees,
        presenceRecords,
        orgUnits,
        shiftPolicy,
        defaultTimezone: organization.org_default_timezone,
      }),
    [
      activeMember,
      employees,
      orgUnits,
      organization.org_default_timezone,
      presenceRecords,
      shiftPolicy,
    ]
  );

  const departmentCounts = React.useMemo(() => {
    let working = 0;
    let onBreak = 0;
    let overbreak = 0;
    let clockedOut = 0;
    for (const row of departmentBoard) {
      if (row.statusCode === "WORKING") working += 1;
      else if (
        row.statusCode === "ON_SHORT_BREAK" ||
        row.statusCode === "ON_MEAL"
      ) {
        onBreak += 1;
      } else if (row.statusCode === "OVERBREAK") overbreak += 1;
      else clockedOut += 1;
    }
    return {
      total: departmentBoard.length,
      working,
      onBreak,
      overbreak,
      clockedOut,
    };
  }, [departmentBoard]);

  const handlePunch = (action: SelfPresencePunchAction) => {
    const result = submitSelfPresencePunch(action);
    setPresenceLiveNote(result.message);
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleOpenDtrSheet = (presetType?: DtrExceptionType) => {
    setDtrShiftDate(shiftDate);
    setDtrType(presetType ?? "MISSED_CLOCK_OUT");
    setDtrAdjustment(
      presetType === "INTERRUPTED_MEAL"
        ? `Meal period (${mealMins}m) was interrupted for an urgent Northstar queue escalation (brk_is_duty_free = false). Requesting compensable-time credit under the Pan American rule.`
        : ""
    );
    setDtrInlineError(null);
    setDtrSheetOpen(true);
  };

  const handleSubmitDtr = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = submitSelfDtrException({
      shiftDate: dtrShiftDate,
      excType: dtrType,
      requestedAdjustment: dtrAdjustment,
    });

    if (!result.ok) {
      setDtrInlineError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setDtrInlineError(null);
    setDtrAdjustment("");
    setDtrSheetOpen(false);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const isClockedOut = currentRawStatus === "OFF_SHIFT";
  const isWorking = currentRawStatus === "WORKING";
  const isOnBreakOrMeal =
    currentRawStatus === "ON_SHORT_BREAK" ||
    currentRawStatus === "ON_MEAL_BREAK" ||
    currentRawStatus === "OVERBREAK";

  return (
    <div className="space-y-6">
      <div className="sr-only" aria-live="polite" role="status">
        {presenceLiveNote}
      </div>

      {/* 1. Primary Mobile-First Shift & Break Control Console */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>
                  <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                    My Shift &amp; Break Controls
                  </h2>
                </CardTitle>
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    currentStatusMeta.badgeClass
                  )}
                >
                  <CurrentStatusIcon className="size-3.5" aria-hidden="true" />
                  <span>{currentStatusMeta.label}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    ({currentStatusMeta.code})
                  </span>
                </Badge>
              </div>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Single-tap and keyboard-accessible controls synced immediately
                with live team and operations presence boards.
              </CardDescription>
            </div>

            <Sheet
              open={dtrSheetOpen}
              onOpenChange={(open) => {
                setDtrSheetOpen(open);
                if (!open) setDtrInlineError(null);
              }}
            >
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleOpenDtrSheet()}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  />
                }
              >
                <FileEdit className="size-4 text-brand-indigo" aria-hidden="true" />
                <span>Request DTR Correction</span>
              </SheetTrigger>

              <SheetContent
                side="right"
                className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
              >
                <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
                  <SheetTitle className="font-heading text-base font-semibold text-foreground">
                    Request DTR Correction
                  </SheetTitle>
                  <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
                    Submits a{" "}
                    <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                      PENDING
                    </code>{" "}
                    exception directly to your reporting manager. Self-approval
                    is permanently disabled.
                  </SheetDescription>
                </SheetHeader>

                <form
                  onSubmit={handleSubmitDtr}
                  className="flex flex-1 flex-col justify-between"
                >
                  <div className="space-y-5 px-6 py-6">
                    <div
                      role="note"
                      className="flex items-start gap-2.5 rounded-xl border border-brand-teal/30 bg-brand-teal-subtle/60 p-3.5 text-xs text-accent-foreground"
                    >
                      <ShieldCheck
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          Routed Reviewer: {approver.approverName}
                          {approver.approverCode
                            ? ` (${approver.approverCode})`
                            : ""}
                        </p>
                        <p className="leading-relaxed opacity-90">
                          {approver.routingNote}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="dtr-correction-type"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Exception Category
                      </label>
                      <Select
                        items={DTR_EXCEPTION_TYPE_LABELS}
                        value={dtrType}
                        onValueChange={(value) => {
                          if (
                            value === "MISSED_CLOCK_OUT" ||
                            value === "OVERBREAK_VARIANCE" ||
                            value === "LATE_MEAL_START" ||
                            value === "INTERRUPTED_MEAL"
                          ) {
                            setDtrType(value);
                          }
                        }}
                      >
                        <SelectTrigger
                          id="dtr-correction-type"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm font-medium text-foreground"
                        >
                          <SelectValue placeholder="Select exception category" />
                        </SelectTrigger>
                        <SelectContent>
                          {(
                            Object.keys(
                              DTR_EXCEPTION_TYPE_LABELS
                            ) as DtrExceptionType[]
                          ).map((key) => (
                            <SelectItem key={key} value={key}>
                              {DTR_EXCEPTION_TYPE_LABELS[key]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="dtr-shift-date"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Anchored Shift Date (att_shift_date)
                      </label>
                      <input
                        id="dtr-shift-date"
                        type="date"
                        value={dtrShiftDate}
                        onChange={(e) => setDtrShiftDate(e.target.value)}
                        aria-describedby="dtr-shift-date-help"
                        className={INPUT_CLASS}
                      />
                      <p
                        id="dtr-shift-date-help"
                        className="text-[11px] text-muted-foreground"
                      >
                        For overnight shifts crossing midnight, enter the shift
                        start date.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="dtr-adjustment-note"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Requested Adjustment &amp; Context
                      </label>
                      <textarea
                        id="dtr-adjustment-note"
                        rows={4}
                        value={dtrAdjustment}
                        onChange={(e) => setDtrAdjustment(e.target.value)}
                        aria-invalid={Boolean(dtrInlineError)}
                        aria-describedby={
                          dtrInlineError
                            ? "dtr-inline-error"
                            : "dtr-adjustment-help"
                        }
                        placeholder="Describe exact timestamp, shift handoff reference, or interrupted meal details for manager review..."
                        className="w-full min-h-28 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-ring aria-invalid:border-destructive"
                      />
                      <p
                        id="dtr-adjustment-help"
                        className="text-[11px] text-muted-foreground"
                      >
                        Minimum 10 characters. Appends immediately to your
                        manager&apos;s DTR review queue.
                      </p>
                    </div>

                    {dtrInlineError && (
                      <div
                        id="dtr-inline-error"
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                      >
                        <AlertTriangle
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{dtrInlineError}</span>
                      </div>
                    )}
                  </div>

                  <SheetFooter className="flex flex-col-reverse gap-2 border-t border-border/60 bg-muted/30 px-6 py-4 sm:flex-row sm:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setDtrSheetOpen(false)}
                      className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                    >
                      <Send className="size-3.5" aria-hidden="true" />
                      <span>Submit PENDING Request</span>
                    </Button>
                  </SheetFooter>
                </form>
              </SheetContent>
            </Sheet>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          {!isTracked && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle/70 p-4 text-xs leading-relaxed text-foreground"
            >
              <Info
                className="mt-0.5 size-4 shrink-0 text-brand-indigo"
                aria-hidden="true"
              />
              <p id="attendance-exempt-note">
                <strong className="font-semibold">
                  Attendance-Exempt Profile:
                </strong>{" "}
                Your employee record is marked{" "}
                <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px]">
                  is_attendance_tracked = false
                </code>
                . Shift punch controls are disabled; switch to{" "}
                <strong>Bea Navarro (EMPLOYEE)</strong> or{" "}
                <strong>Rafael Mendoza (PEOPLE_MANAGER)</strong> in the topbar
                to execute live shift and break punches.
              </p>
            </div>
          )}

          {/* Mobile-First >=44x44px Single-Pointer / Keyboard Punch Buttons */}
          <div
            role="group"
            aria-label="Daily shift and break controls"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <Button
              type="button"
              variant={isClockedOut ? "default" : "outline"}
              disabled={!isTracked || !isClockedOut}
              aria-describedby={!isTracked ? "attendance-exempt-note" : undefined}
              onClick={() => handlePunch("CLOCK_IN")}
              className={cn(
                "min-h-11 min-w-11 h-12 scroll-mt-24 justify-center gap-2 rounded-xl px-4 text-sm font-semibold",
                !isClockedOut && "border-border-strong bg-card text-foreground"
              )}
            >
              <LogIn className="size-4 shrink-0" aria-hidden="true" />
              <span>Clock In</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!isTracked || isClockedOut}
              aria-describedby={!isTracked ? "attendance-exempt-note" : undefined}
              onClick={() => handlePunch("START_SHORT_BREAK")}
              className="min-h-11 min-w-11 h-12 scroll-mt-24 justify-center gap-2 rounded-xl border-border-strong bg-card px-4 text-sm font-semibold text-foreground"
            >
              <Coffee
                className="size-4 shrink-0 text-status-break-dot"
                aria-hidden="true"
              />
              <span>Start {break1Mins}m Paid Break</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!isTracked || isClockedOut}
              aria-describedby={!isTracked ? "attendance-exempt-note" : undefined}
              onClick={() => handlePunch("START_MEAL_BREAK")}
              className="min-h-11 min-w-11 h-12 scroll-mt-24 justify-center gap-2 rounded-xl border-border-strong bg-card px-4 text-sm font-semibold text-foreground"
            >
              <UtensilsCrossed
                className="size-4 shrink-0 text-brand-indigo"
                aria-hidden="true"
              />
              <span>Start {mealMins}m Meal</span>
            </Button>

            <Button
              type="button"
              variant={isOnBreakOrMeal ? "default" : "outline"}
              disabled={!isTracked || isClockedOut || isWorking}
              aria-describedby={!isTracked ? "attendance-exempt-note" : undefined}
              onClick={() => handlePunch("BACK_TO_WORK")}
              className={cn(
                "min-h-11 min-w-11 h-12 scroll-mt-24 justify-center gap-2 rounded-xl px-4 text-sm font-semibold",
                !isOnBreakOrMeal &&
                  "border-border-strong bg-card text-foreground"
              )}
            >
              <Play className="size-4 shrink-0" aria-hidden="true" />
              <span>Back to Work</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!isTracked || isClockedOut}
              aria-describedby={!isTracked ? "attendance-exempt-note" : undefined}
              onClick={() => handlePunch("CLOCK_OUT")}
              className="min-h-11 min-w-11 h-12 scroll-mt-24 justify-center gap-2 rounded-xl border-status-overbreak-border bg-card px-4 text-sm font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <LogOut className="size-4 shrink-0" aria-hidden="true" />
              <span>Clock Out</span>
            </Button>
          </div>

          {/* Server-UTC Timestamp, IANA Timezone & Overnight Shift-Date Anchor Strip */}
          <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border/60 bg-surface-subtle/50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-0.5">
              <dt className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <Clock className="size-3.5 text-brand-indigo" aria-hidden="true" />
                <span>Server-UTC Timestamp</span>
              </dt>
              <dd className="font-mono text-xs font-semibold text-foreground tabular-nums">
                {serverUtcReadout}
              </dd>
            </div>

            <div className="space-y-0.5">
              <dt className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <Globe className="size-3.5 text-brand-teal" aria-hidden="true" />
                <span>Timezone (att_iana_timezone)</span>
              </dt>
              <dd className="font-mono text-xs font-semibold text-foreground">
                {ianaTimezone}
              </dd>
            </div>

            <div className="space-y-0.5">
              <dt className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <Moon className="size-3.5 text-brand-indigo" aria-hidden="true" />
                <span>Shift Anchor (att_shift_date)</span>
              </dt>
              <dd className="font-mono text-xs font-semibold text-foreground tabular-nums">
                {shiftAnchor.anchoredShiftDate}
                {shiftAnchor.isOvernight ? " (Overnight)" : ""}
              </dd>
            </div>

            <div className="space-y-0.5">
              <dt className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <CalendarClock
                  className="size-3.5 text-brand-teal"
                  aria-hidden="true"
                />
                <span>Expected Return / NSD</span>
              </dt>
              <dd className="font-mono text-xs font-semibold text-foreground tabular-nums">
                {ownPresenceRecord?.att_expected_return_local
                  ? `Back ${ownPresenceRecord.att_expected_return_local}`
                  : `${mealEvaluation.nsd.netPayableNsdMins}m payable NSD`}
              </dd>
            </div>
          </dl>

          <p className="text-xs leading-relaxed text-muted-foreground">
            {shiftAnchor.anchorExplanation}
          </p>
        </CardContent>
      </Card>

      {/* 2. Assigned Shift Schedule, Staggered Breaks & Pan American Interrupted Meal Preview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0 lg:col-span-7">
          <CardHeader className="border-b border-border/60 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <CardTitle>
                  <h2 className="font-heading text-base font-semibold text-foreground">
                    Assigned Shift &amp; Staggered Break Windows
                  </h2>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  {shiftName} ·{" "}
                  <span className="font-mono text-foreground">
                    {shiftAnchor.shiftWindowLocal}
                  </span>{" "}
                  ({formatDurationHoursMinutes(shiftAnchor.shiftDurationMins)}{" "}
                  gross · synced from Team Floor schedule)
                </CardDescription>
              </div>
              <Badge
                variant="outline"
                className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground"
              >
                {ownSchedule?.sch_id ?? "Default Policy"}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="divide-y divide-border/60 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Break 1 · Paid Short Rest ({break1Mins}m)
                </p>
                <p className="text-xs text-muted-foreground">
                  Unconditionally compensable working time (Labor Code IRR Book
                  III Rule I Sec. 7)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {formatBreakWindow(shiftStartLocal, break1Offset, break1Mins)}
                </span>
                <Badge
                  variant="secondary"
                  className="rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-working-fg"
                >
                  Paid
                </Badge>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Meal Period ({mealMins}m)
                </p>
                <p className="text-xs text-muted-foreground">
                  Starts at +{mealOffset}m offset (within 300m Labor Code Art.
                  85 5th-hour ceiling)
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {formatBreakWindow(shiftStartLocal, mealOffset, mealMins)}
                </span>
                <Badge
                  variant="secondary"
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                    mealEvaluation.reclassifiedAsCompensable
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-border bg-surface-subtle text-foreground"
                  )}
                >
                  {mealEvaluation.reclassifiedAsCompensable
                    ? "Compensable"
                    : "Unpaid Duty-Free"}
                </Badge>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  Break 2 · Paid Short Rest ({break2Mins}m)
                </p>
                <p className="text-xs text-muted-foreground">
                  Staggered at least 60m after meal end and 30m before shift end
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                  {formatBreakWindow(shiftStartLocal, break2Offset, break2Mins)}
                </span>
                <Badge
                  variant="secondary"
                  className="rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-working-fg"
                >
                  Paid
                </Badge>
              </div>
            </div>

            {/* Non-deductible Paid-Break Overbreak Coaching Notice */}
            <div className="bg-surface-subtle/40 px-5 py-4 sm:px-6">
              <div className="flex items-start gap-2.5 text-xs leading-relaxed text-foreground">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-brand-teal"
                  aria-hidden="true"
                />
                <p>
                  <strong className="font-semibold">
                    Non-Deductible Paid-Break Policy (Labor Code Art. 85 &amp;
                    IRR Book III Rule I Sec. 7):
                  </strong>{" "}
                  Short rest breaks (5–20m) are counted unconditionally as hours
                  worked. Exceeding a break window emits a supervisor coaching
                  alert only — automatic wage deduction is strictly prohibited
                  under Labor Code Art. 113.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Pan American Interrupted Meal Reclassification Preview */}
        <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0 lg:col-span-5">
          <CardHeader className="border-b border-border/60 p-5 sm:p-6">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-base font-semibold text-foreground">
                  Interrupted Meal Reclassification
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Preview the <em>Pan American</em> compensable-time rule when a
                meal period is not completely duty-free (
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  brk_is_duty_free = false
                </code>
                ).
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 p-5 sm:p-6">
            <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-surface-subtle/50 p-3.5">
              <Checkbox
                id="interrupted-meal-toggle"
                checked={interruptedMealPreview}
                onCheckedChange={(checked) => {
                  setInterruptedMealPreview(checked);
                  setPresenceLiveNote(
                    checked
                      ? "Interrupted Meal preview enabled: meal period reclassified as compensable working time under Pan American rule."
                      : "Duty-free meal preview restored: standard 60-minute meal remains non-compensable."
                  );
                }}
                className="mt-0.5"
              />
              <label
                htmlFor="interrupted-meal-toggle"
                className="cursor-pointer space-y-0.5 text-xs leading-relaxed text-foreground"
              >
                <span className="block font-semibold">
                  Simulate Interrupted Meal (
                  <code className="font-mono text-[11px]">
                    brk_is_duty_free = false
                  </code>
                  )
                </span>
                <span className="block text-muted-foreground">
                  Called back to handle a live customer escalation or required
                  to stay on call during your meal period.
                </span>
              </label>
            </div>

            <div
              className={cn(
                "space-y-2.5 rounded-xl border p-4 text-xs leading-relaxed",
                mealEvaluation.reclassificationCode ===
                  "PAN_AMERICAN_COMPENSABLE_MEAL"
                  ? "border-status-break-border bg-status-break-bg/70 text-status-break-fg"
                  : "border-border/70 bg-muted/30 text-foreground"
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold">
                  {mealEvaluation.reclassificationCode}
                </span>
                <span className="font-mono text-xs font-bold tabular-nums">
                  {formatDurationHoursMinutes(
                    mealEvaluation.effectiveCompensableMins
                  )}{" "}
                  compensable
                  {mealEvaluation.compensableDeltaMins > 0
                    ? ` (+${mealEvaluation.compensableDeltaMins}m)`
                    : ""}
                </span>
              </div>
              <p>{mealEvaluation.summary}</p>
              <p className="font-mono text-[11px] opacity-85">
                {mealEvaluation.statutoryCitation} · Payable NSD:{" "}
                {mealEvaluation.nsd.netPayableNsdMins}m (22:00–06:00)
              </p>
            </div>

            {interruptedMealPreview && (
              <Button
                type="button"
                variant="outline"
                onClick={() => handleOpenDtrSheet("INTERRUPTED_MEAL")}
                className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              >
                <FileEdit className="size-4 text-brand-indigo" aria-hidden="true" />
                <span>File Interrupted Meal DTR Correction</span>
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      {/* 3. Department Live Break Presence Board (Strict Own OU Only, Zero PII) */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                  Department Live Break Presence ({activeMember.primaryOuName})
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Operational coverage board scoped strictly to your unit (
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  {activeMember.primaryOuId}
                </code>
                ). Displays live break statuses and expected return times only —
                zero personal emails, job titles, or government IDs.
              </CardDescription>
            </div>

            <Badge
              variant="secondary"
              className={cn(
                "w-fit shrink-0 gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold",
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
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-status-working-border bg-status-working-bg/50 p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-status-working-fg">
                <span>Working</span>
                <CheckCircle2 className="size-4" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
                {departmentCounts.working}
              </p>
            </div>

            <div className="rounded-xl border border-status-break-border bg-status-break-bg/50 p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-status-break-fg">
                <span>On Break / Meal</span>
                <Coffee className="size-4" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
                {departmentCounts.onBreak}
              </p>
            </div>

            <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/50 p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-status-overbreak-fg">
                <span>Overbreak</span>
                <AlertTriangle className="size-4" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-status-overbreak-fg tabular-nums">
                {departmentCounts.overbreak}
              </p>
            </div>

            <div className="rounded-xl border border-border/70 bg-surface-subtle/60 p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground">
                <span>Clocked Out</span>
                <CircleOff className="size-4" aria-hidden="true" />
              </div>
              <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
                {departmentCounts.clockedOut}
              </p>
            </div>
          </div>

          {departmentBoard.length === 0 ? (
            <div className="rounded-xl border border-border/60 bg-surface-subtle/40 px-5 py-8 text-center text-sm text-muted-foreground">
              No attendance-tracked staff currently assigned to{" "}
              {activeMember.primaryOuName}.
            </div>
          ) : (
            <ul
              aria-label={`Live break presence for ${activeMember.primaryOuName}`}
              className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3"
            >
              {departmentBoard.map((row) => {
                const meta = PRESENCE_BADGE_META[row.statusCode];
                const Icon = meta.Icon;

                return (
                  <li
                    key={row.emp_id}
                    className={cn(
                      "flex flex-col justify-between gap-3 rounded-xl border p-4",
                      row.isSelf
                        ? "border-brand-indigo/35 bg-primary-subtle/25"
                        : "border-border/60 bg-card"
                    )}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">
                            {row.displayName}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {row.emp_code}
                            {row.isSelf ? " · You" : ""}
                          </p>
                        </div>

                        <Badge
                          variant="secondary"
                          className={cn(
                            "shrink-0 gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            meta.badgeClass
                          )}
                        >
                          <Icon className="size-3" aria-hidden="true" />
                          <span>{meta.label}</span>
                        </Badge>
                      </div>

                      <p className="font-mono text-[11px] text-muted-foreground">
                        {row.shiftLabel}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-[11px]">
                      <span className="font-mono text-muted-foreground">
                        {meta.code}
                      </span>
                      {row.expected_return_at ? (
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-foreground tabular-nums">
                          <Clock
                            className="size-3 text-brand-teal"
                            aria-hidden="true"
                          />
                          <span>expected_return_at: {row.expected_return_at}</span>
                        </span>
                      ) : row.statusCode === "OVERBREAK" &&
                        row.overbreakMins > 0 ? (
                        <span className="font-mono font-semibold text-status-overbreak-fg">
                          +{row.overbreakMins}m overbreak
                        </span>
                      ) : (
                        <span className="font-mono text-muted-foreground">
                          {row.att_iana_timezone}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* 4. My Submitted DTR Correction Requests (Read-Only Status — Zero Self-Approval Controls) */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-base font-semibold text-foreground">
                  My DTR Correction Requests
                </h2>
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Routed strictly to {approver.approverName}. Self-approval
                actions are omitted under Anti-Self-Approval controls.
              </CardDescription>
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {ownDtrExceptions.length}{" "}
              {ownDtrExceptions.length === 1 ? "request" : "requests"}
            </span>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {ownDtrExceptions.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-muted-foreground">
              You have not filed any DTR correction requests yet.
            </div>
          ) : (
            <ul
              aria-label="My submitted DTR correction requests"
              className="divide-y divide-border/60"
            >
              {ownDtrExceptions.map((exc) => (
                <li
                  key={exc.exc_id}
                  className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {exc.exc_type_label}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {exc.exc_id} · Shift {exc.att_shift_date}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {exc.exc_requested_adjustment}
                    </p>
                    {exc.exc_resolution_note && (
                      <p className="text-xs font-medium text-foreground">
                        Reviewer Note: {exc.exc_resolution_note}
                      </p>
                    )}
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
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    ) : exc.exc_status === "REJECTED" ? (
                      <XCircle className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{exc.exc_status}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
