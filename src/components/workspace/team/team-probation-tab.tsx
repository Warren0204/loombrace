"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileLock2,
  Lock,
  MessageSquare,
  Send,
  ShieldAlert,
  ShieldCheck,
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
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import type { TeamFloorNoticePayload } from "@/components/workspace/team/team-presence-dtr-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type {
  ProbationFinalOutcome,
  ProbationManagerRecommendation,
  ProbationMilestoneStatus,
} from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import {
  evaluateProbationDay1MutationGuard,
  getReportingRelationship,
  isEmployeeInActorTeamScope,
} from "@/lib/workspace/team-access";

export interface TeamProbationTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

const RECOMMENDATION_OPTIONS: readonly {
  readonly value: ProbationManagerRecommendation;
  readonly label: string;
  readonly helper: string;
}[] = [
  {
    value: "PASS",
    label: "Pass Milestone",
    helper: "Meets locked Day-1 standards for current check-in.",
  },
  {
    value: "COACHING_NEEDED",
    label: "Coaching Needed",
    helper: "Document structured coaching plan against Day-1 rubric.",
  },
  {
    value: "RECOMMEND_REGULARIZATION",
    label: "Recommend Regularization",
    helper: "Endorse conversion to regular status prior to Day 180.",
  },
  {
    value: "RECOMMEND_NON_REGULARIZATION",
    label: "Recommend Non-Regularization",
    helper: "Escalate to HR for due-process notice before ceiling.",
  },
];

const FINAL_OUTCOME_OPTIONS: readonly {
  readonly value: ProbationFinalOutcome;
  readonly label: string;
}[] = [
  { value: "REGULARIZE", label: "Confirm Regularization" },
  { value: "CONTINUE_PROBATION", label: "Continue Probation" },
  { value: "EXTEND_PROBATION", label: "Record Bilateral Extension" },
  { value: "NON_REGULARIZE", label: "Issue Non-Regularization Notice" },
];

const MILESTONE_STATUS_META: Record<
  ProbationMilestoneStatus,
  { readonly label: string; readonly className: string }
> = {
  COMPLETED: {
    label: "Completed",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
  },
  ACTION_REQUIRED: {
    label: "Action Required",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
  },
  DUE_SOON: {
    label: "Due Soon",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
  },
  UPCOMING: {
    label: "Upcoming",
    className: "border-border bg-surface-subtle text-muted-foreground",
  },
};

const DEFAULT_RECOMMENDATION: ProbationManagerRecommendation =
  "RECOMMEND_REGULARIZATION";

export function TeamProbationTab({ onNotify }: TeamProbationTabProps) {
  const {
    isLiveMode,
    orgUnits,
    employees,
    activeMember,
    probationPlans,
    probationMilestones,
    submitProbationRecommendation,
    finalizeProbationOutcome,
    attemptLockedCriteriaMutation,
  } = useWorkspaceState();

  const [selectedPlanId, setSelectedPlanId] = React.useState<string>("");
  // Per-plan local draft state avoids any useEffect reset on plan selection
  const [choiceByPlanId, setChoiceByPlanId] = React.useState<
    Record<string, ProbationManagerRecommendation>
  >({});
  const [notesByPlanId, setNotesByPlanId] = React.useState<
    Record<string, string>
  >({});
  const [conflict409PlanId, setConflict409PlanId] = React.useState<
    string | null
  >(null);
  const [outcomeGuardAlert, setOutcomeGuardAlert] = React.useState<{
    readonly pplId: string;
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

  // Scoped probation plans (Global Preview, Assigned OU Preview, or strict reporting tree)
  const scopedPlans = React.useMemo(() => {
    return probationPlans.filter((plan) =>
      isEmployeeInActorTeamScope(
        activeMember,
        plan.ppl_emp_id,
        employees,
        orgUnits,
        { includeSelf: false }
      )
    );
  }, [activeMember, employees, orgUnits, probationPlans]);

  const activePlan = React.useMemo(() => {
    const matched = scopedPlans.find((plan) => plan.ppl_id === selectedPlanId);
    return matched ?? scopedPlans[0] ?? null;
  }, [scopedPlans, selectedPlanId]);

  const activeEmployee = activePlan
    ? (employeeById.get(activePlan.ppl_emp_id) ?? null)
    : null;

  const activeMilestones = React.useMemo(() => {
    if (!activePlan) return [];
    return probationMilestones.filter(
      (evl) => evl.evl_ppl_id === activePlan.ppl_id
    );
  }, [activePlan, probationMilestones]);

  const canFinalizeOutcome = activeMember.capabilities.has(
    "probation.outcome.finalize"
  );

  const currentChoice: ProbationManagerRecommendation = activePlan
    ? (choiceByPlanId[activePlan.ppl_id] ??
      activePlan.evl_manager_recommendation ??
      DEFAULT_RECOMMENDATION)
    : DEFAULT_RECOMMENDATION;

  const currentNotes: string = activePlan
    ? (notesByPlanId[activePlan.ppl_id] ??
      activePlan.evl_supervisor_notes ??
      "")
    : "";

  const handleTestDay1Edit409 = async () => {
    if (!activePlan) return;
    if (isLiveMode) {
      const liveGuard = await attemptLockedCriteriaMutation(activePlan.ppl_id);
      setConflict409PlanId(activePlan.ppl_id);
      onNotify({
        tone: "error",
        code: liveGuard.code,
        message: liveGuard.message,
      });
      return;
    }
    const guard = evaluateProbationDay1MutationGuard(activePlan.ppl_id);
    setConflict409PlanId(activePlan.ppl_id);
    onNotify({
      tone: "error",
      code: guard.code,
      message: guard.message,
    });
  };

  const handleSubmitRecommendation = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!activePlan) return;

    const result = await submitProbationRecommendation({
      pplId: activePlan.ppl_id,
      recommendation: currentChoice,
      supervisorNotes: currentNotes,
    });

    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleAttemptFinalOutcome = async (outcome: ProbationFinalOutcome) => {
    if (!activePlan) return;
    const result = await finalizeProbationOutcome({
      pplId: activePlan.ppl_id,
      finalOutcome: outcome,
    });

    if (!result.ok) {
      setOutcomeGuardAlert({
        pplId: activePlan.ppl_id,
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

    setOutcomeGuardAlert(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  if (scopedPlans.length === 0) {
    return (
      <Card className="border border-border bg-card">
        <CardContent className="px-6 py-12 text-center text-sm text-muted-foreground">
          No active probationary employees found in your reporting tree.
        </CardContent>
      </Card>
    );
  }

  const activeIsAutoRegRisk =
    activePlan !== null &&
    activePlan.ppl_current_day > activePlan.ppl_ceiling_days;
  const activeIsDay150Alert =
    activePlan !== null &&
    !activeIsAutoRegRisk &&
    activePlan.ppl_ceiling_days === 180 &&
    activePlan.ppl_current_day >= 150;
  const activeDaysRemaining = activePlan
    ? Math.max(0, activePlan.ppl_ceiling_days - activePlan.ppl_current_day)
    : 0;
  const activeDaysPastCeiling = activePlan
    ? Math.max(0, activePlan.ppl_current_day - activePlan.ppl_ceiling_days)
    : 0;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
      {/* Left Master List: Reporting-Tree Probationers */}
      <Card className="overflow-hidden border border-border bg-card lg:col-span-5">
        <CardHeader className="flex flex-row items-center justify-between border-b border-border bg-muted/30 px-5 py-4">
          <div className="space-y-0.5">
            <CardTitle>
              <h2 className="text-sm font-semibold text-foreground">
                Reporting-Tree Probationers
              </h2>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              180-day statutory ceiling tracker
            </CardDescription>
          </div>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {scopedPlans.length} active
          </span>
        </CardHeader>

        <CardContent className="p-0">
          <ul
            aria-label="Reporting-tree probationers"
            className="divide-y divide-border"
          >
            {scopedPlans.map((plan) => {
              const emp = employeeById.get(plan.ppl_emp_id);
              if (!emp) return null;

              const isAutoRegRisk =
                plan.ppl_current_day > plan.ppl_ceiling_days;
              const isDay150Alert =
                !isAutoRegRisk &&
                plan.ppl_ceiling_days === 180 &&
                plan.ppl_current_day >= 150;
              const daysRemaining = Math.max(
                0,
                plan.ppl_ceiling_days - plan.ppl_current_day
              );
              const progressPct = Math.min(
                100,
                Math.round((plan.ppl_current_day / plan.ppl_ceiling_days) * 100)
              );
              const isSelected = activePlan?.ppl_id === plan.ppl_id;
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

              return (
                <li key={plan.ppl_id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedPlanId(plan.ppl_id);
                      setConflict409PlanId(null);
                      setOutcomeGuardAlert(null);
                    }}
                    className={cn(
                      "relative flex min-h-11 w-full scroll-mt-24 flex-col gap-3 p-5 text-left transition-colors hover:bg-muted/30",
                      isSelected && "bg-primary-subtle/40"
                    )}
                  >
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 bottom-0 left-0 w-1 bg-primary"
                      />
                    )}

                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {emp.emp_legal_full_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          <span className="font-mono">{emp.emp_code}</span> ·{" "}
                          {rel === "DIRECT"
                            ? "Direct Report"
                            : rel === "INDIRECT"
                              ? "Indirect Report"
                              : rel === "OU_SCOPE"
                                ? "Assigned OU"
                                : "Global Preview"}{" "}
                          · {unitById.get(plan.ppl_ou_id)?.ou_name ?? "Ops"}
                        </p>
                      </div>

                      {isAutoRegRisk ? (
                        <Badge
                          variant="secondary"
                          className="shrink-0 gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-overbreak-fg"
                        >
                          <AlertTriangle
                            className="size-3"
                            aria-hidden="true"
                          />
                          <span>AUTO_REGULARIZED_RISK</span>
                        </Badge>
                      ) : isDay150Alert ? (
                        <Badge
                          variant="secondary"
                          className="shrink-0 gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 text-xs font-semibold text-status-overbreak-fg"
                        >
                          <AlertTriangle
                            className="size-3"
                            aria-hidden="true"
                          />
                          <span>Day-150 Alert</span>
                        </Badge>
                      ) : null}
                    </div>

                    <Progress
                      value={progressPct}
                      aria-label={`Probation timeline for ${emp.emp_legal_full_name}: Day ${plan.ppl_current_day} of ${plan.ppl_ceiling_days}`}
                      className="gap-1.5 [&_[data-slot=progress-track]]:h-1.5"
                    >
                      <ProgressLabel className="text-xs text-muted-foreground">
                        {isAutoRegRisk
                          ? `Day ${plan.ppl_current_day} / ${plan.ppl_ceiling_days} (+${plan.ppl_current_day - plan.ppl_ceiling_days}d past ceiling)`
                          : `Day ${plan.ppl_current_day} / ${plan.ppl_ceiling_days} (${daysRemaining}d remaining)`}
                      </ProgressLabel>
                      <ProgressValue className="font-mono text-xs font-medium text-foreground" />
                    </Progress>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        Ceiling{" "}
                        <span className="font-mono text-foreground">
                          {plan.ppl_ceiling_end_date}
                        </span>
                      </span>
                      {plan.evl_manager_recommendation && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-status-working-fg">
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                          <span>{plan.evl_manager_recommendation}</span>
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* Right Detail View */}
      {activePlan && activeEmployee && (
        <div className="space-y-6 lg:col-span-7">
          {/* 1. Statutory Ceiling Alert & Milestone Timeline */}
          <Card className="overflow-hidden border border-border bg-card">
            <CardHeader className="space-y-4 border-b border-border p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle>
                    <h2 className="font-heading text-lg font-semibold text-foreground">
                      {activeEmployee.emp_legal_full_name}
                    </h2>
                  </CardTitle>
                  <CardDescription className="text-xs text-muted-foreground">
                    {activePlan.ppl_track_label} · Start{" "}
                    <span className="font-mono text-foreground">
                      {activePlan.ppl_start_date}
                    </span>{" "}
                    ·{" "}
                    <code className="font-mono text-[11px] text-foreground">
                      ppl_ceiling_end_date
                    </code>{" "}
                    <span className="font-mono font-semibold text-foreground">
                      {activePlan.ppl_ceiling_end_date}
                    </span>
                  </CardDescription>
                </div>

                <span className="rounded-lg bg-surface-subtle px-2.5 py-1 font-mono text-xs font-semibold text-foreground tabular-nums">
                  Day {activePlan.ppl_current_day} /{" "}
                  {activePlan.ppl_ceiling_days}
                </span>
              </div>

              {activeIsAutoRegRisk && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-mono text-[11px] font-semibold">
                      AUTO_REGULARIZED_RISK · +{activeDaysPastCeiling}d Past
                      Day-180 Ceiling
                    </p>
                    <p className="leading-relaxed">
                      <strong>Statutory Escalation Required:</strong>{" "}
                      {activeEmployee.emp_legal_full_name} has passed the
                      180-day ceiling (
                      <span className="font-mono">
                        {activePlan.ppl_ceiling_end_date}
                      </span>
                      ). Under Labor Code Art. 296, employees allowed to work
                      after a probationary period are deemed regular by
                      operation of law. Submit supervisor notes and coordinate
                      immediately with HR/Owner.
                    </p>
                  </div>
                </div>
              )}

              {activeIsDay150Alert && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/70 p-4 text-xs text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <p className="leading-relaxed">
                    <strong>Day-150 Anti-Inaction Alert:</strong>{" "}
                    {activeDaysRemaining} days remaining before the 180-day
                    statutory ceiling (
                    <span className="font-mono">
                      {activePlan.ppl_ceiling_end_date}
                    </span>
                    ). Submit your supervisor recommendation below so HR/Owner
                    can serve timely written notice.
                  </p>
                </div>
              )}
            </CardHeader>

            <CardContent className="p-5 sm:p-6">
              <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                CHECK_IN vs. FORMAL_EVALUATION Milestones
              </h3>
              <ol className="divide-y divide-border">
                {activeMilestones.map((evl) => {
                  const isFormal = evl.evl_kind === "FORMAL_EVALUATION";
                  const statusMeta = MILESTONE_STATUS_META[evl.evl_status];

                  return (
                    <li
                      key={evl.evl_id}
                      className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                            isFormal
                              ? "bg-primary-subtle text-primary"
                              : "bg-brand-teal-subtle text-brand-teal"
                          )}
                        >
                          {isFormal ? (
                            <ClipboardCheck
                              className="size-4"
                              aria-hidden="true"
                            />
                          ) : (
                            <MessageSquare
                              className="size-4"
                              aria-hidden="true"
                            />
                          )}
                        </span>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium text-foreground">
                              Day {evl.evl_day_offset} · {evl.evl_title}
                            </p>
                            <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                              {evl.evl_kind}
                            </span>
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {evl.evl_summary}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Reviewer: {evl.evl_reviewer_label} · Due{" "}
                            <span className="font-mono text-foreground">
                              {evl.evl_due_date}
                            </span>
                          </p>
                        </div>
                      </div>

                      <span
                        className={cn(
                          "inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                          statusMeta.className
                        )}
                      >
                        {evl.evl_status === "COMPLETED" ? (
                          <CheckCircle2 className="size-3" aria-hidden="true" />
                        ) : (
                          <Clock className="size-3" aria-hidden="true" />
                        )}
                        <span>{statusMeta.label}</span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>

          {/* 2. Read-Only Locked Day-1 Criteria (`409 Conflict: DAY1_STANDARDS_IMMUTABLE`) */}
          <Card className="overflow-hidden border border-border bg-card">
            <CardHeader className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
              <div className="space-y-1">
                <CardTitle>
                  <h3 className="text-base font-semibold text-foreground">
                    Locked Day-1 Regularization Criteria (Read-Only)
                  </h3>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  {activePlan.ppl_locked_criteria_json.statutoryBasis}
                </CardDescription>
              </div>
              <Badge
                variant="secondary"
                className="w-fit shrink-0 gap-1.5 rounded-full border border-primary/30 bg-primary-subtle px-2.5 py-1 font-mono text-[11px] font-semibold text-primary"
              >
                <FileLock2 className="size-3.5" aria-hidden="true" />
                <span>409 DAY1_STANDARDS_IMMUTABLE</span>
              </Badge>
            </CardHeader>

            <CardContent className="p-0">
              <ul
                aria-label="Locked Day-1 regularization criteria items"
                className="divide-y divide-border px-5 sm:px-6"
              >
                {activePlan.ppl_locked_criteria_json.items.map((item) => (
                  <li
                    key={item.criterionCode}
                    className="flex items-start justify-between gap-4 py-4"
                  >
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-foreground">
                        {item.domain}{" "}
                        <span className="font-mono text-[11px] text-muted-foreground">
                          ({item.criterionCode})
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.targetMetric}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md bg-surface-subtle px-2 py-0.5 font-mono text-xs font-semibold text-foreground tabular-nums">
                      {item.weightPercent}%
                    </span>
                  </li>
                ))}
              </ul>

              <div className="space-y-4 border-t border-border bg-muted/30 p-5 sm:p-6">
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">
                      Sealed At &amp; Passing Threshold
                    </dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      <span className="font-mono">
                        {activePlan.ppl_locked_at}
                      </span>{" "}
                      · Pass &ge;{" "}
                      {activePlan.ppl_locked_criteria_json.passingScorePercent}%
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[11px] text-muted-foreground">
                      ppl_locked_criteria_sha256
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-xs font-semibold text-foreground">
                      {activePlan.ppl_locked_criteria_sha256}
                    </dd>
                  </div>
                </dl>

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleTestDay1Edit409}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Lock
                    className="size-3.5 text-primary"
                    aria-hidden="true"
                  />
                  <span>Test Post-Signing Criteria Edit (409 Conflict)</span>
                </Button>

                {conflict409PlanId === activePlan.ppl_id && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <p className="font-mono text-[11px] font-semibold">
                        409 Conflict: DAY1_STANDARDS_IMMUTABLE
                      </p>
                      <p className="leading-relaxed">
                        Post-signing edits to{" "}
                        <code className="font-mono">
                          ppl_locked_criteria_json
                        </code>{" "}
                        are blocked under Labor Code Art. 296. Probationary
                        standards remain cryptographically sealed to{" "}
                        <span className="font-mono">
                          {activePlan.ppl_locked_criteria_sha256}
                        </span>
                        .
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* 3. Manager Recommendation & Supervisor Notes (All 4 Schema Enum Values) */}
          <Card className="border border-border bg-card">
            <CardHeader className="border-b border-border p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <CardTitle>
                    <h3 className="text-base font-semibold text-foreground">
                      Supervisor Recommendation &amp; Notes
                    </h3>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    Record{" "}
                    <code className="font-mono text-[11px] text-foreground">
                      evl_manager_recommendation
                    </code>{" "}
                    and{" "}
                    <code className="font-mono text-[11px] text-foreground">
                      evl_supervisor_notes
                    </code>{" "}
                    grounded in locked Day-1 criteria for HR/Owner review.
                  </CardDescription>
                </div>

                {activePlan.evl_manager_recommendation && (
                  <Badge
                    variant="secondary"
                    className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>{activePlan.evl_manager_recommendation}</span>
                  </Badge>
                )}
              </div>
            </CardHeader>

            <CardContent className="space-y-4 p-5 sm:p-6">
              <form onSubmit={handleSubmitRecommendation} className="space-y-4">
                <fieldset className="space-y-2">
                  <legend className="text-xs font-semibold text-foreground">
                    Manager Recommendation (evl_manager_recommendation)
                  </legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {RECOMMENDATION_OPTIONS.map((option) => {
                      const selected = currentChoice === option.value;
                      return (
                        <Button
                          key={option.value}
                          type="button"
                          variant={selected ? "default" : "outline"}
                          aria-pressed={selected}
                          onClick={() =>
                            setChoiceByPlanId((prev) => ({
                              ...prev,
                              [activePlan.ppl_id]: option.value,
                            }))
                          }
                          className={cn(
                            "min-h-11 h-auto scroll-mt-24 flex-col items-start gap-0.5 rounded-lg px-3.5 py-2.5 text-left whitespace-normal",
                            !selected &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          <span className="text-xs font-semibold">
                            {option.label}
                          </span>
                          <span
                            className={cn(
                              "font-mono text-[10px]",
                              selected
                                ? "text-primary-foreground/85"
                                : "text-muted-foreground"
                            )}
                          >
                            {option.value}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="space-y-1.5">
                  <label
                    htmlFor={`supervisor-notes-${activePlan.ppl_id}`}
                    className="block text-xs font-semibold text-foreground"
                  >
                    Supervisor Notes (evl_supervisor_notes)
                  </label>
                  <textarea
                    id={`supervisor-notes-${activePlan.ppl_id}`}
                    rows={3}
                    value={currentNotes}
                    onChange={(e) =>
                      setNotesByPlanId((prev) => ({
                        ...prev,
                        [activePlan.ppl_id]: e.target.value,
                      }))
                    }
                    placeholder="Document observed metrics against the locked Day-1 rubric (QA %, shift adherence, coaching follow-ups)..."
                    className="w-full min-h-24 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-ring"
                  />
                </div>

                <Button
                  type="submit"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
                >
                  <Send className="size-3.5" aria-hidden="true" />
                  <span>
                    {activePlan.evl_manager_recommendation
                      ? "Update Manager Recommendation"
                      : "Submit Manager Recommendation"}
                  </span>
                </Button>
              </form>

              {activePlan.evl_manager_recommendation &&
                activePlan.evl_supervisor_notes && (
                  <div className="space-y-1 rounded-xl border border-status-working-border bg-status-working-bg/50 p-3.5 text-xs">
                    <p className="font-semibold text-status-working-fg">
                      Saved Recommendation:{" "}
                      <span className="font-mono">
                        {activePlan.evl_manager_recommendation}
                      </span>
                    </p>
                    <p className="leading-relaxed text-foreground">
                      &ldquo;{activePlan.evl_supervisor_notes}&rdquo;
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Recorded by {activePlan.evl_recommendation_by_mem_id} ·
                      Awaiting HR/Owner final statutory sign-off
                    </p>
                  </div>
                )}

              {activePlan.evl_acknowledged_at && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-teal/35 bg-brand-teal-subtle/60 px-3.5 py-2.5 text-xs text-accent-foreground">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Employee E-Acknowledged ({activePlan.evl_acknowledgment_signature})
                    </span>
                  </span>
                  <span className="font-mono text-[11px]">
                    {activePlan.evl_acknowledged_at} ·{" "}
                    {activePlan.evl_acknowledgment_sha256}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 4. Final Statutory Outcome (HR/Owner Only — Hard 403 for PEOPLE_MANAGER) */}
          <Card className="border border-border bg-card">
            <CardHeader className="border-b border-border p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <CardTitle>
                    <h3 className="text-base font-semibold text-foreground">
                      Final Statutory Outcome (evl_final_outcome)
                    </h3>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    Separation of duties under Labor Code Art. 296: People
                    Managers submit recommendations above; final statutory
                    outcomes are restricted to{" "}
                    <code className="font-mono text-[11px] text-foreground">
                      PEOPLE_ADMIN
                    </code>{" "}
                    or{" "}
                    <code className="font-mono text-[11px] text-foreground">
                      ORG_OWNER
                    </code>
                    .
                  </CardDescription>
                </div>
                <Badge
                  variant="outline"
                  className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                >
                  {canFinalizeOutcome ? "HR/Owner Authorized" : "403 Restricted"}
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 p-5 sm:p-6">
              {!canFinalizeOutcome ? (
                <div className="space-y-3">
                  <div
                    role="note"
                    className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs text-muted-foreground"
                  >
                    <Lock
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      <strong className="font-semibold text-foreground">
                        Blocked for {activeMember.grp_code} (403):
                      </strong>{" "}
                      Final statutory notices (
                      <code className="font-mono">REGULARIZE</code>,{" "}
                      <code className="font-mono">CONTINUE_PROBATION</code>,{" "}
                      <code className="font-mono">EXTEND_PROBATION</code>,{" "}
                      <code className="font-mono">NON_REGULARIZE</code>) require{" "}
                      <code className="font-mono">
                        probation.outcome.commit
                      </code>{" "}
                      capability held only by HR/Owner.
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleAttemptFinalOutcome("REGULARIZE")}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <ShieldAlert className="size-4" aria-hidden="true" />
                    <span>Test Final Statutory Outcome Write (403)</span>
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {activePlan.evl_final_outcome ? (
                    <div className="flex items-center gap-2 rounded-xl border border-status-working-border bg-status-working-bg px-4 py-3 text-xs font-semibold text-status-working-fg">
                      <ShieldCheck
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Finalized Outcome:{" "}
                        <span className="font-mono">
                          {activePlan.evl_final_outcome}
                        </span>{" "}
                        (by{" "}
                        <span className="font-mono">
                          {activePlan.evl_finalized_by_mem_id}
                        </span>
                        )
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {FINAL_OUTCOME_OPTIONS.map((opt) => (
                        <Button
                          key={opt.value}
                          type="button"
                          variant={
                            opt.value === "REGULARIZE" ? "default" : "outline"
                          }
                          onClick={() => handleAttemptFinalOutcome(opt.value)}
                          className={cn(
                            "min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold",
                            opt.value === "NON_REGULARIZE" &&
                              "border-status-overbreak-border bg-card text-status-overbreak-fg hover:bg-status-overbreak-bg",
                            (opt.value === "EXTEND_PROBATION" ||
                              opt.value === "CONTINUE_PROBATION") &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {outcomeGuardAlert &&
                outcomeGuardAlert.pplId === activePlan.ppl_id && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      {outcomeGuardAlert.code && (
                        <p className="font-mono text-[11px] font-semibold">
                          {outcomeGuardAlert.code}
                        </p>
                      )}
                      <p className="leading-relaxed">
                        {outcomeGuardAlert.message}
                      </p>
                    </div>
                  </div>
                )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
