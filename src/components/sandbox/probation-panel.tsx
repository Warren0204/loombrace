"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileLock2,
  Lock,
  MessageSquare,
  Scale,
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { canViewProbationPlan, hasCapability } from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  SANDBOX_PROBATION_MILESTONES,
  type OutboundLogChannel,
  type ProbationTrackCode,
  type SandboxMemberGroupScope,
  type SandboxProbationPlan,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

type TrackFilter = "ALL" | ProbationTrackCode;

export interface ProbationPanelProps {
  viewerScope: SandboxMemberGroupScope;
  probationPlans: readonly SandboxProbationPlan[];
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
  readonly key: TrackFilter;
  readonly label: string;
}[] = [
  { key: "ALL", label: "All Tracks" },
  { key: "PH_1_5_6", label: "PH 1-5-6 (30 / 150 / 170)" },
  { key: "PH_3_5", label: "PH 3-5 (90 / 150)" },
  { key: "GLOBAL_30_60_90", label: "Global 30-60-90" },
];

export function ProbationPanel({
  viewerScope,
  probationPlans,
  onRecordBilateralExtension,
  onAppendOutboundLog,
  onAnnounce,
}: ProbationPanelProps) {
  const [trackFilter, setTrackFilter] = React.useState<TrackFilter>("ALL");
  const [selectedPlanId, setSelectedPlanId] = React.useState<string>("");
  const [conflict409TriggeredForId, setConflict409TriggeredForId] =
    React.useState<string | null>(null);
  // Pre-unchecked bilateral consent verification checkbox
  const [bilateralConsentChecked, setBilateralConsentChecked] =
    React.useState<boolean>(false);

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );

  const scopedPlans = React.useMemo(
    () =>
      probationPlans.filter((plan) => {
        const owner = employeeMap.get(plan.ppl_emp_id);
        return owner ? canViewProbationPlan(viewerScope, plan, owner) : false;
      }),
    [employeeMap, probationPlans, viewerScope]
  );

  const filteredPlans = React.useMemo(() => {
    if (trackFilter === "ALL") return scopedPlans;
    return scopedPlans.filter((plan) => plan.ppl_track_code === trackFilter);
  }, [scopedPlans, trackFilter]);

  const activePlan = React.useMemo(() => {
    const matched = filteredPlans.find((p) => p.ppl_id === selectedPlanId);
    return matched ?? filteredPlans[0] ?? null;
  }, [filteredPlans, selectedPlanId]);

  const activeEmployee = activePlan
    ? employeeMap.get(activePlan.ppl_emp_id) ?? null
    : null;

  const activeMilestones = React.useMemo(() => {
    if (!activePlan) return [];
    return SANDBOX_PROBATION_MILESTONES.filter(
      (evl) => evl.evl_ppl_id === activePlan.ppl_id
    );
  }, [activePlan]);

  const canManageExtension = hasCapability(
    viewerScope,
    "probation.extension.manage"
  );

  const handleSelectPlan = (plan: SandboxProbationPlan) => {
    setSelectedPlanId(plan.ppl_id);
    setConflict409TriggeredForId(null);
    setBilateralConsentChecked(false);
    const emp = employeeMap.get(plan.ppl_emp_id);
    onAnnounce(
      `Inspecting locked Day-1 probation rubric for ${emp?.emp_full_name ?? plan.ppl_emp_id} (${plan.ppl_track_code}, Day ${plan.ppl_current_day}).`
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

  return (
    <section
      id="probation-panel"
      aria-labelledby="probation-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo"
            >
              Labor Code Art. 296 · Day-180 Ceiling Guard
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              Scope: {viewerScope.mgs_ou_materialized_path}
            </span>
          </div>
          <h1
            id="probation-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            Unified Probation Tracker &amp; Locked Day-1 Standards
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Tracks PH 1-5-6, PH 3-5, and Global 30-60-90 cadences anchored to{" "}
            <code className="font-mono text-foreground">
              emp_actual_start_date
            </code>
            , freezes Day-1 regularization criteria with SHA-256 tamper guards,
            and flags Day-150 anti-inaction alerts ahead of automatic
            regularization.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter probation plans by cadence track"
          className="flex flex-wrap gap-2"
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
                  setTrackFilter(opt.key);
                  setConflict409TriggeredForId(null);
                  onAnnounce(
                    `Probation cadence filter set to ${opt.label}: ${count} probationer${count === 1 ? "" : "s"}.`
                  );
                }}
                className={cn(
                  "min-h-11 min-w-11 px-3 text-xs font-semibold",
                  !selected && "border-border-strong text-foreground"
                )}
              >
                {opt.label} ({count})
              </Button>
            );
          })}
        </div>
      </div>

      {filteredPlans.length === 0 ? (
        <Card className="border border-border bg-card shadow-xs ring-0">
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            No probation plans match this track filter under your current scope.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Probationer List & Cadence Timelines */}
          <div className="space-y-4 xl:col-span-7">
            {filteredPlans.map((plan) => {
              const emp = employeeMap.get(plan.ppl_emp_id);
              if (!emp) return null;

              const milestones = SANDBOX_PROBATION_MILESTONES.filter(
                (evl) => evl.evl_ppl_id === plan.ppl_id
              );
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
                  (plan.ppl_current_day / plan.ppl_statutory_ceiling_days) * 100
                )
              );
              const isSelected = activePlan?.ppl_id === plan.ppl_id;

              return (
                <Card
                  key={plan.ppl_id}
                  className={cn(
                    "border transition-colors shadow-xs ring-0",
                    isSelected
                      ? "border-2 border-brand-indigo bg-card"
                      : isDay150Alert
                        ? "border-status-overbreak-border bg-status-overbreak-bg/20"
                        : "border-border bg-card"
                  )}
                >
                  <CardHeader className="space-y-3 p-5 pb-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-foreground">
                            {emp.emp_full_name}
                          </span>
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                            {emp.emp_code}
                          </span>
                          <Badge
                            variant="outline"
                            className="border-brand-indigo/30 bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo"
                          >
                            {plan.ppl_track_code}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Start Date ({" "}
                          <code className="font-mono text-foreground">
                            emp_actual_start_date
                          </code>
                          ):{" "}
                          <strong className="font-mono text-foreground">
                            {plan.ppl_start_date}
                          </strong>{" "}
                          · Ceiling:{" "}
                          <strong className="font-mono text-foreground">
                            {plan.ppl_statutory_ceiling_date}
                          </strong>{" "}
                          (Day {plan.ppl_statutory_ceiling_days})
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant={isSelected ? "default" : "outline"}
                        aria-pressed={isSelected}
                        onClick={() => handleSelectPlan(plan)}
                        className={cn(
                          "min-h-11 min-w-11 shrink-0 px-3.5 text-xs font-semibold",
                          !isSelected && "border-border-strong text-foreground"
                        )}
                      >
                        {isSelected ? "Inspecting Rubric" : "Inspect Day-1 Lock"}
                      </Button>
                    </div>

                    {/* Day-150 Anti-Inaction Alert Banner */}
                    {isDay150Alert && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg px-3.5 py-2.5 text-xs font-semibold text-status-overbreak-fg"
                      >
                        <span className="flex items-center gap-2">
                          <AlertTriangle
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Day-150 Anti-Inaction Alert: Day{" "}
                            {plan.ppl_current_day} of 180 ({daysRemaining} days
                            before statutory auto-regularization ceiling)
                          </span>
                        </span>
                      </div>
                    )}

                    {/* Progress Bar */}
                    <Progress
                      value={progressPct}
                      aria-label={`Probation progress for ${emp.emp_full_name}: Day ${plan.ppl_current_day} of ${plan.ppl_statutory_ceiling_days}`}
                      className="gap-1.5 [&_[data-slot=progress-track]]:h-2"
                    >
                      <ProgressLabel className="text-xs text-muted-foreground">
                        Day {plan.ppl_current_day} of{" "}
                        {plan.ppl_statutory_ceiling_days} ({daysRemaining}d
                        remaining)
                      </ProgressLabel>
                      <ProgressValue className="font-mono text-xs font-semibold text-foreground" />
                    </Progress>
                  </CardHeader>

                  <CardContent className="space-y-2.5 px-5 pt-1 pb-5">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Milestone Cadence (CHECK_IN vs. FORMAL_EVALUATION)
                    </p>
                    <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {milestones.map((evl) => {
                        const isFormal = evl.evl_kind === "FORMAL_EVALUATION";
                        return (
                          <li
                            key={evl.evl_id}
                            className={cn(
                              "rounded-xl border p-3 text-xs",
                              evl.evl_status === "ACTION_REQUIRED"
                                ? "border-status-overbreak-border bg-status-overbreak-bg/40"
                                : evl.evl_status === "COMPLETED"
                                  ? "border-status-working-border bg-status-working-bg/30"
                                  : "border-border bg-background"
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono font-bold text-foreground">
                                Day {evl.evl_day_offset}
                              </span>
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold",
                                  isFormal
                                    ? "bg-primary-subtle text-brand-indigo"
                                    : "bg-brand-teal-subtle text-accent-foreground"
                                )}
                              >
                                {isFormal ? (
                                  <ClipboardCheck
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <MessageSquare
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>{evl.evl_kind}</span>
                              </span>
                            </div>
                            <p className="mt-1.5 font-semibold text-foreground">
                              {evl.evl_title}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                              Due {evl.evl_due_date} · {evl.evl_status}
                            </p>
                          </li>
                        );
                      })}
                    </ol>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Locked Day-1 Regularization Criteria Preview + Pre-Expiry Bilateral Extension Guard */}
          {activePlan && activeEmployee && (
            <div className="space-y-5 xl:col-span-5">
              <Card className="border-2 border-brand-indigo/40 bg-card shadow-xs ring-0">
                <CardHeader className="space-y-2.5 border-b border-border bg-surface-subtle/60 p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-indigo/30 bg-primary-subtle px-2.5 py-1 text-xs font-bold text-brand-indigo">
                      <FileLock2 className="size-3.5" aria-hidden="true" />
                      <span>
                        Day-1 Standards Locked — 409 Conflict on post-signing
                        edit
                      </span>
                    </span>
                  </div>
                  <CardTitle className="text-base font-semibold text-foreground">
                    {activeEmployee.emp_full_name} — Frozen{" "}
                    <code className="font-mono text-sm">
                      ppl_locked_criteria_json
                    </code>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    {activePlan.ppl_locked_criteria_json.statutoryBasis}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4 p-5">
                  <dl className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-background p-3.5 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                        Locked At
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-foreground">
                        {activePlan.ppl_locked_at}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                        Passing Threshold
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-brand-teal">
                        &gt;= {activePlan.ppl_locked_criteria_json.passingScorePercent}% (
                        {activePlan.ppl_locked_criteria_json.rubricVersion})
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] font-semibold text-muted-foreground uppercase">
                        Snapshot SHA-256 Hash
                      </dt>
                      <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                        {activePlan.ppl_locked_sha256}
                      </dd>
                    </div>
                  </dl>

                  <ul
                    aria-label="Locked Day-1 regularization criteria items"
                    className="space-y-2"
                  >
                    {activePlan.ppl_locked_criteria_json.items.map((item) => (
                      <li
                        key={item.criterionCode}
                        className="rounded-xl border border-border bg-background p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {item.domain}
                          </span>
                          <span className="rounded bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-bold text-brand-indigo">
                            {item.weightPercent}%
                          </span>
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          {item.targetMetric}
                        </p>
                      </li>
                    ))}
                  </ul>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleTestPostSigningEdit}
                    className="min-h-11 w-full justify-center gap-2 border-border-strong text-xs font-semibold text-foreground"
                  >
                    <Lock className="size-4 text-brand-indigo" aria-hidden="true" />
                    <span>Test Post-Signing Criteria Edit (409 Guard)</span>
                  </Button>

                  {conflict409TriggeredForId === activePlan.ppl_id && (
                    <div
                      role="alert"
                      className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
                    >
                      <p className="flex items-center gap-1.5 font-bold">
                        <ShieldAlert
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>HTTP 409 Conflict — Criteria Immutable</span>
                      </p>
                      <p className="mt-1 leading-relaxed text-foreground">
                        Post-signing modification of{" "}
                        <code className="font-mono">
                          ppl_locked_criteria_json
                        </code>{" "}
                        is blocked under Labor Code Art. 296. Probationary
                        standards must be made known at engagement and cannot be
                        retroactively altered.
                      </p>
                    </div>
                  )}

                  {activeMilestones.length > 0 && (
                    <>
                      <Separator />
                      <div className="space-y-1.5 text-xs">
                        <p className="font-semibold text-foreground">
                          Upcoming Reviewer Assignment
                        </p>
                        {activeMilestones.map((evl) => (
                          <p
                            key={evl.evl_id}
                            className="text-muted-foreground"
                          >
                            <strong className="font-mono text-foreground">
                              Day {evl.evl_day_offset}
                            </strong>{" "}
                            ({evl.evl_kind}): {evl.evl_reviewer_label} —{" "}
                            {evl.evl_summary}
                          </p>
                        ))}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              {/* Pre-Expiry Bilateral Extension Consent Guard */}
              <Card className="border border-border bg-card shadow-xs ring-0">
                <CardHeader className="space-y-1.5 border-b border-border bg-surface-subtle/50 p-5">
                  <div className="flex items-center gap-2 text-brand-teal">
                    <Scale className="size-4" aria-hidden="true" />
                    <span className="font-mono text-xs font-semibold uppercase">
                      Pre-Expiry Bilateral Extension Consent Guard
                    </span>
                  </div>
                  <CardTitle className="text-base font-semibold text-foreground">
                    180-Day Ceiling &amp; Bilateral Extension Gate
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    Any probationary extension requires filing{" "}
                    <strong>before Day-{activePlan.ppl_statutory_ceiling_days} expiry</strong>{" "}
                    plus affirmative bilateral written employee consent as a
                    bona fide second chance. Unilateral or post-expiry
                    extensions are hard-blocked.
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4 p-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-semibold text-status-working-fg">
                      <CalendarClock className="size-3.5" aria-hidden="true" />
                      <span>
                        Pre-Expiry Window Open (Day {activePlan.ppl_current_day}{" "}
                        &lt; {activePlan.ppl_statutory_ceiling_days})
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] text-foreground">
                      Deadline: {activePlan.ppl_statutory_ceiling_date}
                    </span>
                  </div>

                  {activePlan.ppl_bilateral_consent_signed ? (
                    <div className="flex items-center gap-2 rounded-xl border border-status-working-border bg-status-working-bg px-3.5 py-3 text-xs font-semibold text-status-working-fg">
                      <CheckCircle2
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Pre-expiry bilateral extension agreement logged with
                        employee written consent.
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start gap-3 rounded-xl border border-border bg-background p-3.5">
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
                          Confirm written <strong>bilateral consent</strong>{" "}
                          executed prior to Day-
                          {activePlan.ppl_statutory_ceiling_days} expiry for{" "}
                          <strong>{activeEmployee.emp_full_name}</strong>{" "}
                          (employer offer + voluntary employee acceptance).
                        </label>
                      </div>

                      <Button
                        type="button"
                        disabled={
                          !canManageExtension || !bilateralConsentChecked
                        }
                        onClick={() =>
                          onRecordBilateralExtension(activePlan.ppl_id)
                        }
                        className="min-h-11 w-full justify-center gap-2 text-xs font-semibold"
                      >
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        <span>
                          Log Pre-Expiry Bilateral Extension Consent
                        </span>
                      </Button>

                      {!canManageExtension && (
                        <p className="text-xs text-muted-foreground">
                          Requires ORG_OWNER or scoped PEOPLE_ADMIN capability
                          to record a bilateral extension.
                        </p>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
