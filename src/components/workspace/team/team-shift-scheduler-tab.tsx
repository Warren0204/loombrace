"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coffee,
  Lock,
  Moon,
  ShieldAlert,
  SlidersHorizontal,
  UtensilsCrossed,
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
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import type { TeamFloorNoticePayload } from "@/components/workspace/team/team-presence-dtr-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  SEC7_EXCEPTION_OPTIONS,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
import {
  formatDurationHoursMinutes,
  SETUP_SHIFT_PRESETS,
} from "@/lib/fixtures/org-setup";
import type { WorkspaceTeamShiftSchedule } from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import {
  evaluateTeamShiftSchedule,
  getReportingRelationship,
  isEmployeeInActorTeamScope,
} from "@/lib/workspace/team-access";

export interface TeamShiftSchedulerTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

interface ShiftEditorDraft {
  readonly empId: string;
  readonly shiftDate: string;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly brk1_start_offset_mins: number;
  readonly brk1_duration_mins: number;
  readonly brk1_requested_is_paid: boolean;
  readonly meal_start_offset_mins: number;
  readonly meal_duration_mins: number;
  readonly sec7_exception_reason: Sec7ExceptionCode;
  readonly brk2_start_offset_mins: number;
  readonly brk2_duration_mins: number;
  readonly brk2_requested_is_paid: boolean;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const SEC7_SELECT_ITEMS: Record<Sec7ExceptionCode, string> = {
  NONE: SEC7_EXCEPTION_OPTIONS.NONE.label,
  NON_MANUAL_WORK: SEC7_EXCEPTION_OPTIONS.NON_MANUAL_WORK.label,
  CONTINUOUS_16H_OPS: SEC7_EXCEPTION_OPTIONS.CONTINUOUS_16H_OPS.label,
  URGENT_EMERGENCY_WORK: SEC7_EXCEPTION_OPTIONS.URGENT_EMERGENCY_WORK.label,
  PERISHABLE_GOODS: SEC7_EXCEPTION_OPTIONS.PERISHABLE_GOODS.label,
};

function parseSafeInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function TeamShiftSchedulerTab({
  onNotify,
}: TeamShiftSchedulerTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    shiftPolicy,
    orgUnits,
    employees,
    activeMember,
    teamShiftSchedules,
    saveTeamShiftSchedule,
  } = useWorkspaceState();
  const [explainerOpen, setExplainerOpen] = React.useState(false);

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<ShiftEditorDraft | null>(null);
  const [submitGuardAlert, setSubmitGuardAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [outOfTreeAlert, setOutOfTreeAlert] = React.useState<{
    readonly code?: string;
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
  const scheduleByEmpId = React.useMemo(
    () => new Map(teamShiftSchedules.map((sch) => [sch.sch_emp_id, sch])),
    [teamShiftSchedules]
  );

  // Scoped tracked active staff
  const scheduledRows = React.useMemo(() => {
    return employees
      .filter(
        (emp) =>
          emp.emp_lifecycle_status === "ACTIVE" &&
          emp.is_attendance_tracked &&
          isEmployeeInActorTeamScope(
            activeMember,
            emp.emp_id,
            employees,
            orgUnits,
            { includeSelf: false }
          )
      )
      .map((emp) => {
        const existing: WorkspaceTeamShiftSchedule = scheduleByEmpId.get(
          emp.emp_id
        ) ?? {
          sch_id: `sch-virtual-${emp.emp_id}`,
          sch_org_id: organization.org_id,
          sch_emp_id: emp.emp_id,
          sch_shift_date: "2026-12-12",
          shf_name: shiftPolicy.shf_name,
          shf_start_local: shiftPolicy.shf_start_local,
          shf_end_local: shiftPolicy.shf_end_local,
          shf_iana_timezone: organization.org_default_timezone,
          brk1_start_offset_mins: 120,
          brk1_duration_mins: shiftPolicy.shf_short_break_duration_mins,
          brk1_is_paid: true,
          meal_start_offset_mins: shiftPolicy.shf_meal_start_offset_mins,
          meal_duration_mins: shiftPolicy.shf_meal_duration_mins,
          meal_is_paid: shiftPolicy.shf_meal_is_paid,
          sec7_exception_reason: shiftPolicy.shf_sec7_exception_reason,
          brk2_start_offset_mins: 390,
          brk2_duration_mins: shiftPolicy.shf_short_break_duration_mins,
          brk2_is_paid: true,
          sch_updated_by_mem_id: activeMember.mem_id,
          sch_updated_at_utc: "2026-12-12T00:00:00Z",
        };

        const evaluation = evaluateTeamShiftSchedule({
          actor: activeMember,
          targetEmpId: emp.emp_id,
          employees,
          orgUnits,
          shiftStartLocal: existing.shf_start_local,
          shiftEndLocal: existing.shf_end_local,
          ianaTimezone: organization.org_default_timezone,
          break1StartOffsetMins: existing.brk1_start_offset_mins,
          break1DurationMins: existing.brk1_duration_mins,
          mealStartOffsetMins: existing.meal_start_offset_mins,
          mealDurationMins: existing.meal_duration_mins,
          sec7ExceptionReason: existing.sec7_exception_reason,
          break2StartOffsetMins: existing.brk2_start_offset_mins,
          break2DurationMins: existing.brk2_duration_mins,
        });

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
          employee: emp,
          ouName: unitById.get(emp.emp_ou_id)?.ou_name ?? "Headquarters",
          relationship: rel,
          schedule: existing,
          evaluation,
        };
      });
  }, [
    activeMember,
    employees,
    orgUnits,
    organization.org_default_timezone,
    organization.org_id,
    scheduleByEmpId,
    shiftPolicy.shf_end_local,
    shiftPolicy.shf_meal_duration_mins,
    shiftPolicy.shf_meal_is_paid,
    shiftPolicy.shf_meal_start_offset_mins,
    shiftPolicy.shf_name,
    shiftPolicy.shf_sec7_exception_reason,
    shiftPolicy.shf_short_break_duration_mins,
    shiftPolicy.shf_start_local,
    unitById,
  ]);

  // Initialize editor draft strictly inside click event handler (zero useEffect)
  const openEditorForSchedule = (schedule: WorkspaceTeamShiftSchedule) => {
    setDraft({
      empId: schedule.sch_emp_id,
      shiftDate: schedule.sch_shift_date,
      shf_name: schedule.shf_name,
      shf_start_local: schedule.shf_start_local,
      shf_end_local: schedule.shf_end_local,
      brk1_start_offset_mins: schedule.brk1_start_offset_mins,
      brk1_duration_mins: schedule.brk1_duration_mins,
      brk1_requested_is_paid: true,
      meal_start_offset_mins: schedule.meal_start_offset_mins,
      meal_duration_mins: schedule.meal_duration_mins,
      sec7_exception_reason: schedule.sec7_exception_reason,
      brk2_start_offset_mins: schedule.brk2_start_offset_mins,
      brk2_duration_mins: schedule.brk2_duration_mins,
      brk2_requested_is_paid: true,
    });
    setSubmitGuardAlert(null);
    setEditorOpen(true);
  };

  const patchDraft = (patch: Partial<ShiftEditorDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setSubmitGuardAlert(null);
  };

  const liveEvaluation = React.useMemo(() => {
    if (!draft) return null;
    return evaluateTeamShiftSchedule({
      actor: activeMember,
      targetEmpId: draft.empId,
      employees,
      orgUnits,
      shiftStartLocal: draft.shf_start_local,
      shiftEndLocal: draft.shf_end_local,
      ianaTimezone: organization.org_default_timezone,
      break1StartOffsetMins: draft.brk1_start_offset_mins,
      break1DurationMins: draft.brk1_duration_mins,
      break1RequestedIsPaid: draft.brk1_requested_is_paid,
      mealStartOffsetMins: draft.meal_start_offset_mins,
      mealDurationMins: draft.meal_duration_mins,
      sec7ExceptionReason: draft.sec7_exception_reason,
      break2StartOffsetMins: draft.brk2_start_offset_mins,
      break2DurationMins: draft.brk2_duration_mins,
      break2RequestedIsPaid: draft.brk2_requested_is_paid,
    });
  }, [
    activeMember,
    draft,
    employees,
    orgUnits,
    organization.org_default_timezone,
  ]);

  const handleSaveSchedule = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!draft) return;

    const result = await saveTeamShiftSchedule({
      empId: draft.empId,
      shiftDate: draft.shiftDate,
      shf_name: draft.shf_name,
      shf_start_local: draft.shf_start_local,
      shf_end_local: draft.shf_end_local,
      brk1_start_offset_mins: draft.brk1_start_offset_mins,
      brk1_duration_mins: draft.brk1_duration_mins,
      brk1_requested_is_paid: draft.brk1_requested_is_paid,
      meal_start_offset_mins: draft.meal_start_offset_mins,
      meal_duration_mins: draft.meal_duration_mins,
      sec7_exception_reason: draft.sec7_exception_reason,
      brk2_start_offset_mins: draft.brk2_start_offset_mins,
      brk2_duration_mins: draft.brk2_duration_mins,
      brk2_requested_is_paid: draft.brk2_requested_is_paid,
    });

    if (!result.ok) {
      setSubmitGuardAlert({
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

    setSubmitGuardAlert(null);
    setEditorOpen(false);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleTestOutOfTreeSchedule = async () => {
    // Targets out-of-OU `emp-002` (for Scoped HRBP) or same-OU non-subordinate `emp-003` (for PEOPLE_MANAGER)
    const probeEmpId =
      activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
        ? "emp-002"
        : "emp-003";
    const result = await saveTeamShiftSchedule({
      empId: probeEmpId,
      shiftDate: "2026-12-12",
      shf_name: "Day Operations Shift",
      shf_start_local: "09:00",
      shf_end_local: "18:00",
      brk1_start_offset_mins: 120,
      brk1_duration_mins: 15,
      meal_start_offset_mins: 240,
      meal_duration_mins: 60,
      sec7_exception_reason: "NONE",
      brk2_start_offset_mins: 390,
      brk2_duration_mins: 15,
    });

    if (!result.ok) {
      setOutOfTreeAlert({
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
    }
  };

  const activeDraftEmployee = draft ? employeeById.get(draft.empId) : undefined;
  const isShortenedMealDraft =
    draft !== null &&
    draft.meal_duration_mins >= 20 &&
    draft.meal_duration_mins <= 59;

  return (
    <div className="space-y-6">
      {/* Tenant Shift Policy Baseline & Guardrail Summary */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(5)]">
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-primary"
                >
                  <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                  <span>Active Policy: {shiftPolicy.shf_name}</span>
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                >
                  {organization.org_default_timezone}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Every shift assignment validates live against Philippine Labor
                Code Art. 85/86 &amp; IRR Book III Rule I Sec. 7: 5–20m short
                breaks are unconditionally locked to{" "}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  brk_is_paid = true
                </code>
                , 20–59m shortened meals fail with{" "}
                <strong className="font-semibold text-foreground">403</strong>{" "}
                for People Managers, and &lt;20m meals or &gt;300m offsets fail
                with{" "}
                <strong className="font-semibold text-foreground">422</strong>.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {explainerEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setExplainerOpen(true)}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                >
                  <BookOpenCheck
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>Explain Rule</span>
                </Button>
              )}
              {activeMember.teamScopeMode !== "GLOBAL_PREVIEW" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleTestOutOfTreeSchedule}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                >
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  <span>
                    {activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                      ? "Test Out-of-OU Schedule (403)"
                      : "Test Same-OU Non-Report (403)"}
                  </span>
                </Button>
              )}
            </div>
          </div>

          {outOfTreeAlert && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
            >
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                {outOfTreeAlert.code && (
                  <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                    {outOfTreeAlert.code}
                  </span>
                )}
                <p className="leading-relaxed font-medium">
                  {outOfTreeAlert.message}
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Reporting-Tree Shift & Staggered Break Schedule Table */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
              Staggered Team Shift &amp; Break Windows
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Single-pointer and keyboard schedule controls (zero drag-and-drop
            required). Select any team member to adjust shift times and
            staggered Break 1 / Meal / Break 2 offsets.
          </CardDescription>
        </CardHeader>

        <CardContent className="pt-2">
          {scheduledRows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No attendance-tracked direct or indirect reports to schedule.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Team Member
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Shift Window
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Break 1 (Paid)
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Meal Period
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Break 2 (Paid)
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      22:00–06:00 NSD
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      Action
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scheduledRows.map(
                    ({ employee, ouName, relationship, schedule, evaluation }) => (
                      <TableRow key={employee.emp_id}>
                        <TableCell className="py-3.5">
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-foreground">
                              {employee.emp_legal_full_name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              <span className="font-mono">
                                {employee.emp_code}
                              </span>{" "}
                              ·{" "}
                              {relationship === "DIRECT"
                                ? "Direct"
                                : relationship === "INDIRECT"
                                  ? "Indirect"
                                  : relationship === "OU_SCOPE"
                                    ? "Assigned OU"
                                    : "Global"}{" "}
                              · {ouName}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-3.5">
                          <div className="space-y-0.5">
                            <p className="font-mono text-xs font-semibold text-foreground tabular-nums">
                              {evaluation.nsd.shiftWindowLocal}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {schedule.shf_name} (
                              {formatDurationHoursMinutes(
                                evaluation.shiftDurationMins
                              )}
                              )
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-3.5">
                          <div className="space-y-0.5">
                            <p className="font-mono text-xs font-medium text-foreground tabular-nums">
                              {evaluation.bounds.break1WindowLocal}
                            </p>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-working-fg">
                              <Lock className="size-3" aria-hidden="true" />
                              <span>
                                {schedule.brk1_duration_mins}m · Paid
                              </span>
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="py-3.5">
                          <div className="space-y-0.5">
                            <p className="font-mono text-xs font-medium text-foreground tabular-nums">
                              {evaluation.bounds.mealWindowLocal}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {schedule.meal_duration_mins}m (+
                              {schedule.meal_start_offset_mins}m) ·{" "}
                              {schedule.meal_is_paid ? "Paid Sec. 7" : "Unpaid"}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-3.5">
                          <div className="space-y-0.5">
                            <p className="font-mono text-xs font-medium text-foreground tabular-nums">
                              {evaluation.bounds.break2WindowLocal}
                            </p>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-working-fg">
                              <Lock className="size-3" aria-hidden="true" />
                              <span>
                                {schedule.brk2_duration_mins}m · Paid
                              </span>
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="py-3.5">
                          <Badge
                            variant="secondary"
                            className={cn(
                              "gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                              evaluation.nsd.qualifiesForNsdPremium
                                ? "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                                : "border-border bg-surface-subtle text-muted-foreground"
                            )}
                          >
                            <Moon className="size-3" aria-hidden="true" />
                            <span>
                              {evaluation.nsd.netPayableNsdMins}m payable
                            </span>
                          </Badge>
                        </TableCell>
                        <TableCell className="py-3.5 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => openEditorForSchedule(schedule)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                          >
                            <CalendarClock
                              className="size-4 text-primary"
                              aria-hidden="true"
                            />
                            <span>Edit Shift</span>
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Progressive-Disclosure Guardrailed Shift & Break Sheet Editor */}
      <Sheet open={editorOpen} onOpenChange={setEditorOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-xl"
        >
          {draft && liveEvaluation && (
            <form
              onSubmit={handleSaveSchedule}
              className="flex min-h-full flex-col"
            >
              <SheetHeader className="border-b border-border px-6 py-5 pr-12">
                <SheetTitle className="font-heading text-lg font-semibold text-foreground">
                  Schedule Shift &amp; Staggered Breaks
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
                  Editing{" "}
                  <strong className="font-semibold text-foreground">
                    {activeDraftEmployee?.emp_legal_full_name ?? draft.empId}
                  </strong>{" "}
                  ({activeDraftEmployee?.emp_code ?? draft.empId}) ·{" "}
                  {organization.org_default_timezone}. Validated live via Labor
                  Code Art. 85/86 &amp; IRR Sec. 7.
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 px-6 py-5">
                {/* Quick Shift Presets */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-foreground">
                    Shift Presets (Single-Click)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {SETUP_SHIFT_PRESETS.map((preset) => (
                      <Button
                        key={preset.shf_preset_id}
                        type="button"
                        variant="outline"
                        onClick={() =>
                          patchDraft({
                            shf_name: preset.shf_name,
                            shf_start_local: preset.shf_start_local,
                            shf_end_local: preset.shf_end_local,
                            brk1_start_offset_mins: 120,
                            brk1_duration_mins:
                              preset.shf_short_break_duration_mins,
                            meal_start_offset_mins:
                              preset.shf_meal_start_offset_mins,
                            meal_duration_mins: preset.shf_meal_duration_mins,
                            sec7_exception_reason: "NONE",
                            brk2_start_offset_mins: 390,
                            brk2_duration_mins:
                              preset.shf_short_break_duration_mins,
                          })
                        }
                        className="min-h-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                      >
                        {preset.shf_label}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Guardrail Test Scenarios */}
                <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/50 p-3.5">
                  <p className="text-xs font-semibold text-foreground">
                    Statutory Guardrail Verification Presets
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        patchDraft({
                          meal_duration_mins: 30,
                          meal_start_offset_mins: 240,
                          sec7_exception_reason: "NON_MANUAL_WORK",
                        })
                      }
                      className="min-h-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                    >
                      Test 30m Shortened Meal (403)
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        patchDraft({
                          meal_duration_mins: 15,
                          meal_start_offset_mins: 240,
                        })
                      }
                      className="min-h-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                    >
                      Test 15m Meal Floor (422)
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        patchDraft({
                          meal_duration_mins: 60,
                          meal_start_offset_mins: 330,
                        })
                      }
                      className="min-h-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                    >
                      Test +330m Late Meal (422)
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        patchDraft({
                          meal_duration_mins: 60,
                          meal_start_offset_mins: 240,
                          brk1_start_offset_mins: 120,
                          brk2_start_offset_mins: 390,
                          sec7_exception_reason: "NONE",
                        })
                      }
                      className="min-h-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                    >
                      Restore 60m Compliant Meal
                    </Button>
                  </div>
                </div>

                {/* Shift Window Inputs */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-3">
                    <label
                      htmlFor="sched-shift-name"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Shift Template Label
                    </label>
                    <input
                      id="sched-shift-name"
                      type="text"
                      value={draft.shf_name}
                      onChange={(e) => patchDraft({ shf_name: e.target.value })}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sched-date"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Shift Date
                    </label>
                    <input
                      id="sched-date"
                      type="date"
                      value={draft.shiftDate}
                      onChange={(e) =>
                        patchDraft({ shiftDate: e.target.value })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sched-start-local"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Start Time (Local)
                    </label>
                    <input
                      id="sched-start-local"
                      type="time"
                      value={draft.shf_start_local}
                      onChange={(e) =>
                        patchDraft({ shf_start_local: e.target.value })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="sched-end-local"
                      className="block text-xs font-semibold text-foreground"
                    >
                      End Time (Local)
                    </label>
                    <input
                      id="sched-end-local"
                      type="time"
                      value={draft.shf_end_local}
                      onChange={(e) =>
                        patchDraft({ shf_end_local: e.target.value })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Staggered Break 1 */}
                <div className="space-y-3 rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Coffee
                        className="size-4 text-status-break-fg"
                        aria-hidden="true"
                      />
                      <span>
                        Break 1 · {liveEvaluation.bounds.break1WindowLocal}
                      </span>
                    </span>
                    <Badge
                      variant="secondary"
                      className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                    >
                      <Lock className="size-3" aria-hidden="true" />
                      <span>brk_is_paid = true (Locked)</span>
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-brk1-offset"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Start Offset (mins from shift start)
                      </label>
                      <input
                        id="sched-brk1-offset"
                        type="number"
                        min={0}
                        max={480}
                        step={15}
                        value={draft.brk1_start_offset_mins}
                        onChange={(e) =>
                          patchDraft({
                            brk1_start_offset_mins: parseSafeInt(
                              e.target.value,
                              120
                            ),
                          })
                        }
                        aria-describedby="sched-brk1-hint"
                        className={INPUT_CLASS}
                      />
                      <p
                        id="sched-brk1-hint"
                        className="font-mono text-[11px] text-muted-foreground"
                      >
                        Allowed: +{liveEvaluation.bounds.break1MinOffset}m to +
                        {liveEvaluation.bounds.break1MaxOffset}m
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-brk1-duration"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Duration (5–20 mins)
                      </label>
                      <input
                        id="sched-brk1-duration"
                        type="number"
                        min={1}
                        max={30}
                        value={draft.brk1_duration_mins}
                        onChange={(e) =>
                          patchDraft({
                            brk1_duration_mins: parseSafeInt(
                              e.target.value,
                              15
                            ),
                          })
                        }
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 rounded-lg bg-surface-subtle/60 p-2.5">
                    <Checkbox
                      id="sched-brk1-test-unpaid"
                      checked={!draft.brk1_requested_is_paid}
                      onCheckedChange={(checked) =>
                        patchDraft({ brk1_requested_is_paid: !checked })
                      }
                      className="mt-0.5"
                    />
                    <label
                      htmlFor="sched-brk1-test-unpaid"
                      className="cursor-pointer text-xs leading-snug text-muted-foreground"
                    >
                      Test unpaid toggle on Break 1 (validator forces{" "}
                      <code className="font-mono text-[11px] text-foreground">
                        brk_is_paid = true
                      </code>{" "}
                      for 5–20m breaks)
                    </label>
                  </div>
                  {liveEvaluation.break1Validation.paidFlagCoerced && (
                    <p className="text-xs font-medium text-status-working-fg">
                      {liveEvaluation.break1Validation.summary}
                    </p>
                  )}
                </div>

                {/* Meal Period */}
                <div className="space-y-3 rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <UtensilsCrossed
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      <span>
                        Meal Period · {liveEvaluation.bounds.mealWindowLocal}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Art. 85: &ge;60m standard · &le;300m offset
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-meal-offset"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Start Offset (max 300 mins)
                      </label>
                      <input
                        id="sched-meal-offset"
                        type="number"
                        min={60}
                        max={480}
                        step={15}
                        value={draft.meal_start_offset_mins}
                        onChange={(e) =>
                          patchDraft({
                            meal_start_offset_mins: parseSafeInt(
                              e.target.value,
                              240
                            ),
                          })
                        }
                        aria-invalid={draft.meal_start_offset_mins > 300}
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-meal-duration"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Duration (mins)
                      </label>
                      <input
                        id="sched-meal-duration"
                        type="number"
                        min={5}
                        max={120}
                        step={5}
                        value={draft.meal_duration_mins}
                        onChange={(e) =>
                          patchDraft({
                            meal_duration_mins: parseSafeInt(
                              e.target.value,
                              60
                            ),
                          })
                        }
                        aria-invalid={!liveEvaluation.mealValidation.allowed}
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>

                  {isShortenedMealDraft && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-sec7-reason"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Sec. 7 Statutory Exception Reason (HR / Owner Only)
                      </label>
                      <Select
                        items={SEC7_SELECT_ITEMS}
                        value={draft.sec7_exception_reason}
                        onValueChange={(value) => {
                          if (value) {
                            patchDraft({
                              sec7_exception_reason: value as Sec7ExceptionCode,
                            });
                          }
                        }}
                      >
                        <SelectTrigger
                          id="sched-sec7-reason"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs"
                        >
                          <SelectValue placeholder="Select Sec. 7 reason" />
                        </SelectTrigger>
                        <SelectContent>
                          {(
                            Object.keys(
                              SEC7_EXCEPTION_OPTIONS
                            ) as Sec7ExceptionCode[]
                          ).map((code) => (
                            <SelectItem key={code} value={code}>
                              {SEC7_EXCEPTION_OPTIONS[code].label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                {/* Staggered Break 2 */}
                <div className="space-y-3 rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Coffee
                        className="size-4 text-status-break-fg"
                        aria-hidden="true"
                      />
                      <span>
                        Break 2 · {liveEvaluation.bounds.break2WindowLocal}
                      </span>
                    </span>
                    <Badge
                      variant="secondary"
                      className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                    >
                      <Lock className="size-3" aria-hidden="true" />
                      <span>brk_is_paid = true (Locked)</span>
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-brk2-offset"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Start Offset (mins from shift start)
                      </label>
                      <input
                        id="sched-brk2-offset"
                        type="number"
                        min={60}
                        max={600}
                        step={15}
                        value={draft.brk2_start_offset_mins}
                        onChange={(e) =>
                          patchDraft({
                            brk2_start_offset_mins: parseSafeInt(
                              e.target.value,
                              390
                            ),
                          })
                        }
                        aria-describedby="sched-brk2-hint"
                        className={INPUT_CLASS}
                      />
                      <p
                        id="sched-brk2-hint"
                        className="font-mono text-[11px] text-muted-foreground"
                      >
                        Allowed: +{liveEvaluation.bounds.break2MinOffset}m to +
                        {liveEvaluation.bounds.break2MaxOffset}m
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="sched-brk2-duration"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Duration (5–20 mins)
                      </label>
                      <input
                        id="sched-brk2-duration"
                        type="number"
                        min={1}
                        max={30}
                        value={draft.brk2_duration_mins}
                        onChange={(e) =>
                          patchDraft({
                            brk2_duration_mins: parseSafeInt(
                              e.target.value,
                              15
                            ),
                          })
                        }
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Live Guardrail & 22:00–06:00 NSD Overlap Preview */}
                <div
                  role={liveEvaluation.ok ? "status" : "alert"}
                  className={cn(
                    "space-y-2.5 rounded-xl border p-4 text-xs",
                    liveEvaluation.ok
                      ? "border-status-working-border bg-status-working-bg/60 text-status-working-fg"
                      : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      {liveEvaluation.ok ? (
                        <CheckCircle2 className="size-4" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="size-4" aria-hidden="true" />
                      )}
                      <span>
                        HTTP {liveEvaluation.httpStatus} · {liveEvaluation.code}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono font-semibold tabular-nums">
                      <Moon className="size-3.5" aria-hidden="true" />
                      <span>
                        NSD (22:00–06:00): {liveEvaluation.nsd.netPayableNsdMins}
                        m payable ({liveEvaluation.nsd.grossNsdOverlapMins}m
                        gross)
                      </span>
                    </span>
                  </div>
                  <p className="leading-relaxed font-medium">
                    {liveEvaluation.message}
                  </p>
                  <p className="font-mono text-[11px] opacity-90">
                    Shift {liveEvaluation.nsd.shiftWindowLocal} · Net
                    compensable:{" "}
                    {formatDurationHoursMinutes(
                      liveEvaluation.netCompensableMins
                    )}{" "}
                    · {liveEvaluation.mealValidation.statutoryCitation}
                  </p>
                </div>

                {submitGuardAlert && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      {submitGuardAlert.code && (
                        <p className="font-mono text-[11px] font-semibold">
                          {submitGuardAlert.code}
                        </p>
                      )}
                      <p>{submitGuardAlert.message}</p>
                    </div>
                  </div>
                )}
              </div>

              <SheetFooter className="border-t border-border bg-muted/30 px-6 py-4 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditorOpen(false)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                >
                  <Clock className="size-4" aria-hidden="true" />
                  <span>
                    {liveEvaluation.ok
                      ? "Save Shift Schedule"
                      : `Attempt Save (Enforces ${liveEvaluation.httpStatus})`}
                  </span>
                </Button>
              </SheetFooter>
            </form>
          )}
        </SheetContent>
      </Sheet>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="ATTENDANCE_BREAK"
          initialGuardrailCode="403_SEC7_HR_ONLY"
          managerMode={activeMember.grp_code === "PEOPLE_MANAGER"}
        />
      )}
    </div>
  );
}
