"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileLock2,
  FileSignature,
  Lock,
  MessageSquare,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { ProbationTrackFilter } from "@/components/sandbox/workspace-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  canAcknowledgeSelfProbation,
  canFinalizeProbationOutcome,
  canSubmitProbationRecommendation,
  canViewProbationPlan,
  hasCapability,
} from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  SANDBOX_PROBATION_MILESTONES,
  type FinalStatutoryOutcomeCode,
  type ManagerRecommendationCode,
  type OutboundLogChannel,
  type ProbationFinalOutcomeRecord,
  type ProbationRecommendationRecord,
  type ProbationTrackCode,
  type SandboxMemberGroupScope,
  type SandboxProbationPlan,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export interface ProbationPanelProps {
  viewerScope: SandboxMemberGroupScope;
  probationPlans: readonly SandboxProbationPlan[];
  trackFilter: ProbationTrackFilter;
  selectedPlanId: string;
  recommendations: Readonly<Record<string, ProbationRecommendationRecord>>;
  outcomes: Readonly<Record<string, ProbationFinalOutcomeRecord>>;
  acknowledgedMilestoneIds: readonly string[];
  onTrackFilterChange: (next: ProbationTrackFilter) => void;
  onSelectedPlanIdChange: (pplId: string) => void;
  onSubmitRecommendation: (
    pplId: string,
    recommendation: ManagerRecommendationCode,
    note: string
  ) => void;
  onFinalizeOutcome: (
    pplId: string,
    outcome: FinalStatutoryOutcomeCode
  ) => void;
  onAcknowledgeMilestone: (evlId: string) => void;
  onRecordBilateralExtension: (pplId: string) => void;
  onAppendOutboundLog: (entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    summary: string;
    detail: string;
  }) => void;
  onAnnounce: (message: string) => void;
}

const TRACK_FILTER_OPTIONS: readonly {
  readonly key: ProbationTrackFilter;
  readonly label: string;
}[] = [
  { key: "ALL", label: "All" },
  { key: "PH_1_5_6", label: "PH 1-5-6" },
  { key: "PH_3_5", label: "PH 3-5" },
  { key: "GLOBAL_30_60_90", label: "Global 30-60-90" },
];

const TRACK_SHORT_LABELS: Record<ProbationTrackCode, string> = {
  PH_1_5_6: "PH 1-5-6",
  PH_3_5: "PH 3-5",
  GLOBAL_30_60_90: "Global 30-60-90",
};

const RECOMMENDATION_OPTIONS: readonly {
  readonly code: ManagerRecommendationCode;
  readonly label: string;
}[] = [
  { code: "PASS", label: "Pass Milestone" },
  { code: "COACHING_NEEDED", label: "Coaching Needed" },
  { code: "RECOMMEND_REGULARIZATION", label: "Recommend Regularization" },
];

const OUTCOME_LABELS: Record<FinalStatutoryOutcomeCode, string> = {
  REGULARIZED: "Confirmed Regularization",
  EXTENDED: "Approved Bilateral Extension",
  NON_REGULARIZATION: "Issued Non-Regularization Notice",
};

const MILESTONE_STATUS_META: Record<
  "COMPLETED" | "DUE_SOON" | "UPCOMING" | "ACTION_REQUIRED",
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

export function ProbationPanel({
  viewerScope,
  probationPlans,
  trackFilter,
  selectedPlanId,
  recommendations,
  outcomes,
  acknowledgedMilestoneIds,
  onTrackFilterChange,
  onSelectedPlanIdChange,
  onSubmitRecommendation,
  onFinalizeOutcome,
  onAcknowledgeMilestone,
  onRecordBilateralExtension,
  onAppendOutboundLog,
  onAnnounce,
}: ProbationPanelProps) {
  const [conflict409TriggeredForId, setConflict409TriggeredForId] =
    React.useState<string | null>(null);
  // Pre-unchecked bilateral consent verification checkbox
  const [bilateralConsentChecked, setBilateralConsentChecked] =
    React.useState<boolean>(false);

  // Manager recommendation local draft
  const [recChoice, setRecChoice] = React.useState<ManagerRecommendationCode>(
    "RECOMMEND_REGULARIZATION"
  );
  const [supervisorNote, setSupervisorNote] = React.useState<string>(
    "Consistently meets QA >= 90% and schedule adherence >= 95% against locked Day-1 standards."
  );

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );

  const canManageExtension = hasCapability(
    viewerScope,
    "probation.extension.manage"
  );
  const canRecommend = canSubmitProbationRecommendation(viewerScope);
  const canFinalizeOutcome = canFinalizeProbationOutcome(viewerScope);
  const isEmployeeSelfOnly =
    !canRecommend &&
    !canFinalizeOutcome &&
    hasCapability(viewerScope, "probation.view_self");
  const isManagerReviewer = canRecommend && !canFinalizeOutcome;
  const isScopedHrAdmin =
    !hasCapability(viewerScope, "probation.view_tenant") &&
    hasCapability(viewerScope, "probation.view_ou");

  const scopedPlans = React.useMemo(
    () =>
      probationPlans.filter((plan) => {
        const owner = employeeMap.get(plan.ppl_emp_id);
        return owner
          ? canViewProbationPlan(viewerScope, plan, owner, SANDBOX_EMPLOYEES)
          : false;
      }),
    [employeeMap, probationPlans, viewerScope]
  );

  const filteredPlans = React.useMemo(() => {
    if (isEmployeeSelfOnly || trackFilter === "ALL") return scopedPlans;
    return scopedPlans.filter((plan) => plan.ppl_track_code === trackFilter);
  }, [isEmployeeSelfOnly, scopedPlans, trackFilter]);

  const activePlan = React.useMemo(() => {
    const matched = filteredPlans.find((p) => p.ppl_id === selectedPlanId);
    return matched ?? filteredPlans[0] ?? null;
  }, [filteredPlans, selectedPlanId]);

  const activeEmployee = activePlan
    ? (employeeMap.get(activePlan.ppl_emp_id) ?? null)
    : null;

  const activeMilestones = React.useMemo(() => {
    if (!activePlan) return [];
    return SANDBOX_PROBATION_MILESTONES.filter(
      (evl) => evl.evl_ppl_id === activePlan.ppl_id
    );
  }, [activePlan]);

  const activeRecommendation = activePlan
    ? (recommendations[activePlan.ppl_id] ?? null)
    : null;
  const activeOutcome = activePlan
    ? (outcomes[activePlan.ppl_id] ?? null)
    : null;

  const handleSelectPlan = (plan: SandboxProbationPlan) => {
    onSelectedPlanIdChange(plan.ppl_id);
    setConflict409TriggeredForId(null);
    setBilateralConsentChecked(false);
    const emp = employeeMap.get(plan.ppl_emp_id);
    onAnnounce(
      `Selected probation plan for ${emp?.emp_full_name ?? plan.ppl_emp_id} (${TRACK_SHORT_LABELS[plan.ppl_track_code]}, Day ${plan.ppl_current_day}).`
    );
  };

  const handleTestPostSigningEdit = () => {
    if (!activePlan || !activeEmployee) return;
    setConflict409TriggeredForId(activePlan.ppl_id);
    onAppendOutboundLog({
      channel: "AUDIT",
      eventKey: "probation.day1_criteria.edit_blocked_409",
      summary: `409 Conflict: Blocked post-signing criteria edit on ${activeEmployee.emp_code} (${activePlan.ppl_id}).`,
      detail:
        "Labor Code Art. 296 immutability guard: Day-1 regularization standards hash is sealed after signing.",
    });
    onAnnounce(
      `409 Conflict: Post-signing edit blocked on locked Day-1 standards for ${activeEmployee.emp_full_name}.`
    );
  };

  const activeIsDay150Alert =
    activePlan !== null &&
    activePlan.ppl_statutory_ceiling_days === 180 &&
    activePlan.ppl_current_day >= 150;
  const activeDaysRemaining = activePlan
    ? Math.max(
        0,
        activePlan.ppl_statutory_ceiling_days - activePlan.ppl_current_day
      )
    : 0;

  const headingTitle = isEmployeeSelfOnly
    ? "My Probation"
    : isManagerReviewer
      ? "Probation Reviews"
      : isScopedHrAdmin
        ? "Probation (Operations OU)"
        : "Probation Tracker";

  const headingDescription = isEmployeeSelfOnly
    ? "Your locked Day-1 regularization criteria, milestone dates, and e-acknowledgments for completed evaluations."
    : isManagerReviewer
      ? "Submit supervisor recommendations and coaching notes against locked Day-1 criteria. Final statutory outcomes belong to HR/Owner."
      : "Track statutory cadences, immutable Day-1 standards, Day-150 anti-inaction alerts, and final statutory outcomes.";

  return (
    <section
      id="probation-panel"
      aria-labelledby="probation-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Clean Header + Compact Cadence Filter (omitted for single-plan Employee Self-Service) */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h1
            id="probation-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            {headingTitle}
          </h1>
          <p className="text-sm text-muted-foreground">{headingDescription}</p>
        </div>

        {!isEmployeeSelfOnly && (
          <div
            role="group"
            aria-label="Filter probation plans by cadence track"
            className="flex flex-wrap gap-1.5"
          >
            {TRACK_FILTER_OPTIONS.map((opt) => {
              const selected = trackFilter === opt.key;
              const count =
                opt.key === "ALL"
                  ? scopedPlans.length
                  : scopedPlans.filter((p) => p.ppl_track_code === opt.key)
                      .length;
              return (
                <Button
                  key={opt.key}
                  type="button"
                  variant={selected ? "default" : "outline"}
                  aria-pressed={selected}
                  onClick={() => {
                    onTrackFilterChange(opt.key);
                    setConflict409TriggeredForId(null);
                    onAnnounce(
                      `Probation cadence filter set to ${opt.label}: ${count} probationer${count === 1 ? "" : "s"}.`
                    );
                  }}
                  className={cn(
                    "min-h-11 rounded-lg px-3.5 text-xs font-semibold",
                    !selected && "border-border-strong bg-card text-foreground"
                  )}
                >
                  <span>{opt.label}</span>
                  <span
                    className={cn(
                      "ml-1.5 font-mono text-[11px] tabular-nums",
                      selected
                        ? "text-primary-foreground/85"
                        : "text-muted-foreground"
                    )}
                  >
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
        )}
      </div>

      {filteredPlans.length === 0 ? (
        <div className="rounded-xl border border-border/70 bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          No probation plans match this cadence filter under your current role
          scope.
        </div>
      ) : (
        <div
          className={cn(
            "grid grid-cols-1 gap-6 lg:items-start",
            !isEmployeeSelfOnly && "lg:grid-cols-12"
          )}
        >
          {/* LEFT MASTER LIST (Omitted for Employee Self-Service) */}
          {!isEmployeeSelfOnly && (
            <div className="overflow-hidden rounded-xl border border-border/70 bg-card lg:col-span-5">
              <div className="flex items-center justify-between border-b border-border/60 bg-muted/30 px-5 py-3.5">
                <h2 className="text-xs font-semibold text-foreground">
                  {isManagerReviewer
                    ? "Team Probationers"
                    : "Active Probationers"}
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filteredPlans.length} in view
                </span>
              </div>

              <ul
                aria-label="Probationary employees"
                className="divide-y divide-border/60"
              >
                {filteredPlans.map((plan) => {
                  const emp = employeeMap.get(plan.ppl_emp_id);
                  if (!emp) return null;

                  const isDay150Alert =
                    plan.ppl_statutory_ceiling_days === 180 &&
                    plan.ppl_current_day >= 150;
                  const daysRemaining = Math.max(
                    0,
                    plan.ppl_statutory_ceiling_days - plan.ppl_current_day
                  );
                  const progressPct = Math.min(
                    100,
                    Math.round(
                      (plan.ppl_current_day / plan.ppl_statutory_ceiling_days) *
                        100
                    )
                  );
                  const isSelected = activePlan?.ppl_id === plan.ppl_id;
                  const hasRec = Boolean(recommendations[plan.ppl_id]);

                  return (
                    <li key={plan.ppl_id}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectPlan(plan)}
                        className={cn(
                          "relative flex w-full flex-col gap-3 p-5 text-left transition-colors hover:bg-muted/30",
                          isSelected && "bg-primary-subtle/40"
                        )}
                      >
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className="absolute top-0 bottom-0 left-0 w-1 bg-brand-indigo"
                          />
                        )}

                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {emp.emp_full_name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {TRACK_SHORT_LABELS[plan.ppl_track_code]} ·{" "}
                              <span className="font-mono">{emp.emp_code}</span>
                            </p>
                          </div>

                          {isDay150Alert ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 text-xs font-semibold text-status-overbreak-fg">
                              <AlertTriangle
                                className="size-3"
                                aria-hidden="true"
                              />
                              <span>Day-150 Alert</span>
                            </span>
                          ) : hasRec ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                              <CheckCircle2
                                className="size-3"
                                aria-hidden="true"
                              />
                              <span>Reviewed</span>
                            </span>
                          ) : null}
                        </div>

                        <Progress
                          value={progressPct}
                          aria-label={`Probation progress for ${emp.emp_full_name}: Day ${plan.ppl_current_day} of ${plan.ppl_statutory_ceiling_days}`}
                          className="gap-1.5 [&_[data-slot=progress-track]]:h-1.5"
                        >
                          <ProgressLabel className="text-xs text-muted-foreground">
                            Day {plan.ppl_current_day} of{" "}
                            {plan.ppl_statutory_ceiling_days} ({daysRemaining}d
                            left)
                          </ProgressLabel>
                          <ProgressValue className="font-mono text-xs font-medium text-foreground" />
                        </Progress>

                        <p className="text-xs text-muted-foreground">
                          Start{" "}
                          <span className="font-mono text-foreground">
                            {plan.ppl_start_date}
                          </span>{" "}
                          · Ceiling{" "}
                          <span className="font-mono text-foreground">
                            {plan.ppl_statutory_ceiling_date}
                          </span>
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* RIGHT DETAIL VIEW */}
          {activePlan && activeEmployee && (
            <div
              className={cn(
                "space-y-6",
                !isEmployeeSelfOnly && "lg:col-span-7"
              )}
            >
              {/* 1. Selected Probationer Summary & Milestone Timeline */}
              <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
                <div className="space-y-4 border-b border-border/60 p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h2 className="font-heading text-lg font-semibold text-foreground">
                        {activeEmployee.emp_full_name}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {activePlan.ppl_track_label} · Start{" "}
                        <span className="font-mono text-foreground">
                          {activePlan.ppl_start_date}
                        </span>{" "}
                        · Ceiling{" "}
                        <span className="font-mono text-foreground">
                          {activePlan.ppl_statutory_ceiling_date}
                        </span>
                      </p>
                    </div>
                    <span className="rounded-md bg-muted px-2.5 py-1 font-mono text-xs font-semibold text-foreground tabular-nums">
                      Day {activePlan.ppl_current_day} /{" "}
                      {activePlan.ppl_statutory_ceiling_days}
                    </span>
                  </div>

                  {activeIsDay150Alert && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/60 p-3.5 text-xs text-status-overbreak-fg"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <p className="leading-relaxed">
                        <strong>Day-150 Anti-Inaction Alert:</strong>{" "}
                        {activeDaysRemaining} days left before the 180-day
                        statutory auto-regularization ceiling (
                        <span className="font-mono">
                          {activePlan.ppl_statutory_ceiling_date}
                        </span>
                        ). Complete formal review and written decision notice.
                      </p>
                    </div>
                  )}
                </div>

                {/* Calm Milestone Timeline (+ Interactive Self E-Acknowledgment for Employee) */}
                <div className="p-5 sm:p-6">
                  <h3 className="mb-3 text-xs font-semibold text-muted-foreground">
                    Milestone Timeline
                  </h3>
                  <ol className="divide-y divide-border/50">
                    {activeMilestones.map((evl) => {
                      const isFormal = evl.evl_kind === "FORMAL_EVALUATION";
                      const statusMeta = MILESTONE_STATUS_META[evl.evl_status];
                      const canSelfAck =
                        canAcknowledgeSelfProbation(viewerScope, activePlan) &&
                        evl.evl_status === "COMPLETED";
                      const isAcknowledged = acknowledgedMilestoneIds.includes(
                        evl.evl_id
                      );

                      return (
                        <li
                          key={evl.evl_id}
                          className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="flex items-start gap-3">
                            <span
                              className={cn(
                                "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md",
                                isFormal
                                  ? "bg-primary-subtle text-brand-indigo"
                                  : "bg-brand-teal-subtle text-brand-teal"
                              )}
                            >
                              {isFormal ? (
                                <ClipboardCheck
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              ) : (
                                <MessageSquare
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                            <div className="space-y-0.5">
                              <p className="text-sm font-medium text-foreground">
                                Day {evl.evl_day_offset} · {evl.evl_title}
                              </p>
                              <p className="text-xs leading-relaxed text-muted-foreground">
                                {evl.evl_summary}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {isFormal ? "Formal Evaluation" : "Check-In"} ·
                                Reviewer: {evl.evl_reviewer_label} · Due{" "}
                                <span className="font-mono">
                                  {evl.evl_due_date}
                                </span>
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                            <span
                              className={cn(
                                "inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                                statusMeta.className
                              )}
                            >
                              {evl.evl_status === "COMPLETED" ? (
                                <CheckCircle2
                                  className="size-3"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Clock className="size-3" aria-hidden="true" />
                              )}
                              <span>{statusMeta.label}</span>
                            </span>

                            {canSelfAck &&
                              (isAcknowledged ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-status-working-fg">
                                  <FileSignature
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>E-Acknowledged</span>
                                </span>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() =>
                                    onAcknowledgeMilestone(evl.evl_id)
                                  }
                                  className="min-h-11 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                                >
                                  E-Acknowledge Evaluation
                                </Button>
                              ))}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>

              {/* 2. Locked Day-1 Regularization Criteria Card */}
              <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
                <div className="flex flex-col gap-3 border-b border-border/60 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-foreground">
                      Locked Day-1 Regularization Criteria
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {activePlan.ppl_locked_criteria_json.statutoryBasis}
                    </p>
                  </div>

                  <span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border border-brand-indigo/30 bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-brand-indigo">
                    <FileLock2 className="size-3.5" aria-hidden="true" />
                    <span>Locked · 409 Guard</span>
                  </span>
                </div>

                {/* Hairline-Divided Criteria List */}
                <ul
                  aria-label="Locked Day-1 regularization criteria items"
                  className="divide-y divide-border/50 px-5 sm:px-6"
                >
                  {activePlan.ppl_locked_criteria_json.items.map((item) => (
                    <li
                      key={item.criterionCode}
                      className="flex items-start justify-between gap-4 py-4"
                    >
                      <div className="space-y-0.5">
                        <p className="text-sm font-medium text-foreground">
                          {item.domain}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {item.targetMetric}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground tabular-nums">
                        {item.weightPercent}%
                      </span>
                    </li>
                  ))}
                </ul>

                {/* Audit Hash Footnote + 409 Conflict Test */}
                <div className="space-y-4 border-t border-border/60 bg-muted/30 p-5 sm:p-6">
                  <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-muted-foreground">
                        Sealed At &amp; Threshold
                      </dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        <span className="font-mono">
                          {activePlan.ppl_locked_at}
                        </span>{" "}
                        · Pass &ge;{" "}
                        {
                          activePlan.ppl_locked_criteria_json
                            .passingScorePercent
                        }
                        %
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">
                        Snapshot SHA-256
                      </dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                        {activePlan.ppl_locked_sha256}
                      </dd>
                    </div>
                  </dl>

                  {!isEmployeeSelfOnly && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleTestPostSigningEdit}
                      className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground sm:w-auto sm:px-4"
                    >
                      <Lock
                        className="size-3.5 text-brand-indigo"
                        aria-hidden="true"
                      />
                      <span>Test Post-Signing Edit (409 Conflict Guard)</span>
                    </Button>
                  )}

                  {conflict409TriggeredForId === activePlan.ppl_id && (
                    <div
                      role="alert"
                      className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs"
                    >
                      <p className="flex items-center gap-1.5 font-semibold text-status-overbreak-fg">
                        <ShieldAlert
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>409 Conflict — Day-1 Criteria Immutable</span>
                      </p>
                      <p className="mt-1 leading-relaxed text-foreground">
                        Post-signing edits to regularization criteria are
                        blocked under Labor Code Art. 296. Probationary
                        standards must remain unchanged from engagement.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 3. Manager Recommendation Form (PEOPLE_MANAGER primary action) */}
              {canRecommend && (
                <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-foreground">
                        Manager Recommendation &amp; Supervisor Notes
                      </h3>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Record your operational recommendation against locked
                        Day-1 criteria. HR/Owner reviews this before issuing a
                        final statutory decision.
                      </p>
                    </div>
                    {activeRecommendation && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                        <span>{activeRecommendation.recommendation}</span>
                      </span>
                    )}
                  </div>

                  {activeRecommendation ? (
                    <div className="space-y-2 rounded-lg bg-muted/40 p-4 text-xs">
                      <p className="font-semibold text-foreground">
                        Submitted Recommendation:{" "}
                        <span className="font-mono text-brand-indigo">
                          {activeRecommendation.recommendation}
                        </span>
                      </p>
                      <p className="leading-relaxed text-muted-foreground">
                        &ldquo;{activeRecommendation.supervisorNote}&rdquo;
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Logged by {activeRecommendation.submittedByName} ·{" "}
                        <span className="font-mono">
                          {activeRecommendation.submittedAt}
                        </span>
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div
                        role="group"
                        aria-label="Manager recommendation options"
                        className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                      >
                        {RECOMMENDATION_OPTIONS.map((opt) => {
                          const selected = recChoice === opt.code;
                          return (
                            <Button
                              key={opt.code}
                              type="button"
                              variant={selected ? "default" : "outline"}
                              aria-pressed={selected}
                              onClick={() => setRecChoice(opt.code)}
                              className={cn(
                                "min-h-11 rounded-lg px-3 text-xs font-semibold",
                                !selected &&
                                  "border-border-strong bg-card text-foreground"
                              )}
                            >
                              {opt.label}
                            </Button>
                          );
                        })}
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="probation-supervisor-note"
                          className="block text-xs font-semibold text-foreground"
                        >
                          Supervisor Evaluation Note
                        </label>
                        <textarea
                          id="probation-supervisor-note"
                          rows={3}
                          value={supervisorNote}
                          onChange={(e) => setSupervisorNote(e.target.value)}
                          className="w-full rounded-lg border border-border-strong bg-card p-3 text-xs leading-relaxed text-foreground"
                        />
                      </div>

                      <Button
                        type="button"
                        disabled={supervisorNote.trim().length < 5}
                        onClick={() =>
                          onSubmitRecommendation(
                            activePlan.ppl_id,
                            recChoice,
                            supervisorNote.trim()
                          )
                        }
                        className="min-h-11 gap-2 rounded-lg px-4 text-xs font-semibold"
                      >
                        <Send className="size-3.5" aria-hidden="true" />
                        <span>Submit Manager Recommendation</span>
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* 4. Final Statutory Outcome & Pre-Expiry Bilateral Extension (HR/Owner Actionable; Restricted Notice for Managers) */}
              {!isEmployeeSelfOnly && (
                <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-foreground">
                        Final Statutory Outcome &amp; Bilateral Extension
                      </h3>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Statutory regularization notices and pre-expiry
                        bilateral extensions require HR/Owner authority and
                        written employee consent prior to Day-
                        {activePlan.ppl_statutory_ceiling_days}.
                      </p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                      <CalendarClock className="size-3.5" aria-hidden="true" />
                      <span>
                        Window Open (Day {activePlan.ppl_current_day} &lt;{" "}
                        {activePlan.ppl_statutory_ceiling_days})
                      </span>
                    </span>
                  </div>

                  {!canFinalizeOutcome ? (
                    <div
                      role="note"
                      className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/40 p-4 text-xs text-muted-foreground"
                    >
                      <Lock
                        className="mt-0.5 size-4 shrink-0 text-brand-indigo"
                        aria-hidden="true"
                      />
                      <p className="leading-relaxed">
                        <strong className="font-semibold text-foreground">
                          Restricted to Scoped HRBP &amp; Org Owner:
                        </strong>{" "}
                        People Managers submit recommendations above, while
                        final statutory outcomes (Regularization, Extension, or
                        Non-Regularization notices) are executed exclusively by
                        HR/Owner under Labor Code Art. 296.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {activeOutcome ? (
                        <div className="flex items-center gap-2 rounded-lg border border-status-working-border bg-status-working-bg px-4 py-3 text-xs font-semibold text-status-working-fg">
                          <ShieldCheck
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            {OUTCOME_LABELS[activeOutcome.outcome]} · Signed off
                            by {activeOutcome.finalizedByName} (
                            <span className="font-mono">
                              {activeOutcome.finalizedAt}
                            </span>
                            )
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            onClick={() =>
                              onFinalizeOutcome(
                                activePlan.ppl_id,
                                "REGULARIZED"
                              )
                            }
                            className="min-h-11 rounded-lg px-4 text-xs font-semibold"
                          >
                            Confirm Regularization
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              onFinalizeOutcome(
                                activePlan.ppl_id,
                                "NON_REGULARIZATION"
                              )
                            }
                            className="min-h-11 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                          >
                            Issue Non-Regularization Notice
                          </Button>
                        </div>
                      )}

                      {/* Pre-Expiry Bilateral Extension Guard */}
                      <div className="space-y-3 border-t border-border/60 pt-4">
                        {activePlan.ppl_bilateral_consent_signed ? (
                          <div className="flex items-center gap-2 rounded-lg border border-status-working-border bg-status-working-bg px-4 py-3 text-xs font-semibold text-status-working-fg">
                            <CheckCircle2
                              className="size-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Pre-expiry bilateral extension agreement logged
                              with written employee consent.
                            </span>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start gap-3 rounded-lg bg-muted/40 p-3.5">
                              <Checkbox
                                id="bilateral-extension-consent"
                                checked={bilateralConsentChecked}
                                disabled={!canManageExtension}
                                onCheckedChange={(checked) => {
                                  setBilateralConsentChecked(checked);
                                  onAnnounce(
                                    checked
                                      ? "Bilateral extension employee consent verification checked."
                                      : "Bilateral extension employee consent verification unchecked."
                                  );
                                }}
                                className="mt-0.5"
                              />
                              <label
                                htmlFor="bilateral-extension-consent"
                                className="cursor-pointer text-xs leading-relaxed text-foreground"
                              >
                                Confirm written{" "}
                                <strong>bilateral consent</strong> signed before
                                Day-{activePlan.ppl_statutory_ceiling_days}{" "}
                                expiry for{" "}
                                <strong>{activeEmployee.emp_full_name}</strong>{" "}
                                (employer offer + voluntary employee
                                acceptance).
                              </label>
                            </div>

                            <Button
                              type="button"
                              variant="outline"
                              disabled={
                                !canManageExtension || !bilateralConsentChecked
                              }
                              onClick={() =>
                                onRecordBilateralExtension(activePlan.ppl_id)
                              }
                              className="min-h-11 justify-center gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                            >
                              <ShieldCheck
                                className="size-4 text-brand-indigo"
                                aria-hidden="true"
                              />
                              <span>Log Pre-Expiry Bilateral Extension</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
