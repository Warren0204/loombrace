"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileLock2,
  FileSignature,
  Lock,
  MessageSquare,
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { ProbationMilestoneStatus } from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import { evaluateProbationDay1MutationGuard } from "@/lib/workspace/team-access";

export interface MeProbationTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
  readonly onOpenVaultTab: () => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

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

export function MeProbationTab({
  onNotify,
  onOpenVaultTab,
}: MeProbationTabProps) {
  const {
    isLiveMode,
    employees,
    activeMember,
    probationPlans,
    probationMilestones,
    acknowledgeOwnProbationEvaluation,
    attemptLockedCriteriaMutation,
  } = useWorkspaceState();

  const [ackDialogOpen, setAckDialogOpen] = React.useState(false);
  // Strictly initialized unchecked per NPC Advisory 2025-02 / RA 10173
  const [ackConsentChecked, setAckConsentChecked] = React.useState(false);
  const [ackSignature, setAckSignature] = React.useState("");
  const [ackInlineError, setAckInlineError] = React.useState<string | null>(
    null
  );
  const [conflict409Shown, setConflict409Shown] = React.useState(false);

  const activeEmployee = React.useMemo(
    () => employees.find((emp) => emp.emp_id === activeMember.emp_id) ?? null,
    [activeMember.emp_id, employees]
  );

  // Strictly self-scoped (`ppl_emp_id === activeMember.emp_id`)
  const ownPlan = React.useMemo(
    () =>
      probationPlans.find((plan) => plan.ppl_emp_id === activeMember.emp_id) ??
      null,
    [activeMember.emp_id, probationPlans]
  );

  const ownMilestones = React.useMemo(() => {
    if (!ownPlan) return [];
    return probationMilestones.filter((evl) => evl.evl_ppl_id === ownPlan.ppl_id);
  }, [ownPlan, probationMilestones]);

  const handleOpenAckDialog = () => {
    setAckConsentChecked(false);
    setAckSignature("");
    setAckInlineError(null);
    setAckDialogOpen(true);
  };

  const handleAckDialogChange = (open: boolean) => {
    setAckDialogOpen(open);
    if (!open) {
      setAckConsentChecked(false);
      setAckSignature("");
      setAckInlineError(null);
    }
  };

  const handleSubmitAck = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownPlan) return;

    const result = await acknowledgeOwnProbationEvaluation({
      pplId: ownPlan.ppl_id,
      consentChecked: ackConsentChecked,
      typedSignature: ackSignature,
    });

    if (!result.ok) {
      setAckInlineError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setAckInlineError(null);
    setAckDialogOpen(false);
    setAckConsentChecked(false);
    setAckSignature("");
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleTestDay1Immutable409 = async () => {
    if (!ownPlan) return;
    if (isLiveMode) {
      const liveGuard = await attemptLockedCriteriaMutation(ownPlan.ppl_id);
      setConflict409Shown(true);
      onNotify({
        tone: "error",
        code: liveGuard.code,
        message: liveGuard.message,
      });
      return;
    }
    const guard = evaluateProbationDay1MutationGuard(ownPlan.ppl_id);
    setConflict409Shown(true);
    onNotify({
      tone: "error",
      code: guard.code,
      message: guard.message,
    });
  };

  // Calm Regular Employment Empty State for `REGULAR` staff (ORG_OWNER / PEOPLE_MANAGER)
  if (
    !ownPlan ||
    (activeEmployee && activeEmployee.emp_employment_type === "REGULAR")
  ) {
    return (
      <Card className="border border-border bg-card">
        <CardContent className="flex flex-col items-center gap-4 px-6 py-12 text-center">
          <span className="inline-flex size-12 items-center justify-center rounded-xl border border-status-working-border bg-status-working-bg text-status-working-fg">
            <ShieldCheck className="size-6" aria-hidden="true" />
          </span>
          <div className="max-w-lg space-y-1.5">
            <Badge
              variant="secondary"
              className="rounded-full border border-status-working-border bg-status-working-bg px-3 py-0.5 font-mono text-xs font-semibold text-status-working-fg"
            >
              REGULAR EMPLOYMENT STATUS
            </Badge>
            <h2 className="font-heading text-lg font-semibold text-foreground">
              No Active Probation Plan
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {activeMember.emp_legal_full_name} ({activeMember.emp_code}) holds{" "}
              <strong className="font-medium text-foreground">Regular</strong>{" "}
              employment status with no active probationary ceiling under
              Philippine Labor Code Art. 296.
              {!isLiveMode && (
                <>
                  {" "}
                  Switch to{" "}
                  <strong className="font-medium text-foreground">
                    Bea Navarro (EMPLOYEE)
                  </strong>{" "}
                  in the topbar to inspect locked Day-1 probationary standards
                  and evaluation e-acknowledgment.
                </>
              )}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const daysRemaining = Math.max(
    0,
    ownPlan.ppl_ceiling_days - ownPlan.ppl_current_day
  );
  const progressPct = Math.min(
    100,
    Math.round((ownPlan.ppl_current_day / ownPlan.ppl_ceiling_days) * 100)
  );
  const isAlreadyAcknowledged = ownPlan.evl_acknowledged_at !== null;

  return (
    <div className="space-y-6">
      {/* 1. 180-Day Statutory Ceiling Countdown & Live Evaluation Status */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    {ownPlan.ppl_track_label}
                  </h2>
                </CardTitle>
                <Badge
                  variant="outline"
                  className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-foreground"
                >
                  {ownPlan.ppl_track_code}
                </Badge>
              </div>
              <CardDescription className="text-xs text-muted-foreground">
                Start Date{" "}
                <span className="font-mono text-foreground">
                  {ownPlan.ppl_start_date}
                </span>{" "}
                · Statutory 180-Day Ceiling (
                <code className="font-mono text-[11px] text-foreground">
                  ppl_ceiling_end_date
                </code>
                ):{" "}
                <span className="font-mono font-semibold text-foreground">
                  {ownPlan.ppl_ceiling_end_date}
                </span>
              </CardDescription>
            </div>

            {isAlreadyAcknowledged ? (
              <Button
                type="button"
                variant="outline"
                onClick={onOpenVaultTab}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-working-border bg-status-working-bg/40 px-4 text-xs font-semibold text-status-working-fg"
              >
                <FileCheck2 className="size-4" aria-hidden="true" />
                <span>View Receipt in My 201 Files</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="button"
                onClick={handleOpenAckDialog}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <FileSignature className="size-4" aria-hidden="true" />
                <span>E-Acknowledge Evaluation</span>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <Progress
            value={progressPct}
            aria-label={`Probation progress: Day ${ownPlan.ppl_current_day} of ${ownPlan.ppl_ceiling_days}`}
            className="gap-2 [&_[data-slot=progress-track]]:h-2"
          >
            <ProgressLabel className="text-xs font-semibold text-foreground">
              Day {ownPlan.ppl_current_day} of {ownPlan.ppl_ceiling_days} (
              {daysRemaining} {daysRemaining === 1 ? "day" : "days"} remaining
              before ceiling {ownPlan.ppl_ceiling_end_date})
            </ProgressLabel>
            <ProgressValue className="font-mono text-xs font-semibold text-foreground" />
          </Progress>

          {/* Live Synced Supervisor Notes / Recommendation / HR Final Outcome from `/team` */}
          {(ownPlan.evl_manager_recommendation || ownPlan.evl_final_outcome) && (
            <div className="space-y-2.5 rounded-xl border border-primary/30 bg-primary-subtle/40 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-primary">
                  Live Evaluation Update (Synced from Team Floor)
                </span>
                {ownPlan.evl_manager_recommendation && (
                  <Badge
                    variant="secondary"
                    className="rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                  >
                    {ownPlan.evl_manager_recommendation}
                  </Badge>
                )}
              </div>
              {ownPlan.evl_supervisor_notes && (
                <p className="leading-relaxed text-foreground">
                  &ldquo;{ownPlan.evl_supervisor_notes}&rdquo;
                </p>
              )}
              {ownPlan.evl_final_outcome && (
                <p className="font-mono text-[11px] font-semibold text-status-working-fg">
                  HR/Owner Final Statutory Outcome: {ownPlan.evl_final_outcome}
                  {ownPlan.ppl_extended_end_date
                    ? ` · Extended Ceiling ${ownPlan.ppl_extended_end_date} (${ownPlan.ppl_extension_doc_id})`
                    : ""}{" "}
                  ({ownPlan.evl_finalized_at_utc})
                </p>
              )}
            </div>
          )}

          {/* Recorded Employee E-Acknowledgment Summary */}
          {isAlreadyAcknowledged && (
            <div className="flex flex-col gap-2 rounded-xl border border-status-working-border bg-status-working-bg/50 p-4 text-xs text-status-working-fg sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Evaluation E-Acknowledged by{" "}
                    {ownPlan.evl_acknowledgment_signature}
                  </p>
                  <p className="font-mono text-[11px]">
                    evl_acknowledged_at: {ownPlan.evl_acknowledged_at} ·{" "}
                    {ownPlan.evl_acknowledgment_sha256}
                  </p>
                  <p className="text-[11px] text-foreground">
                    Receipt{" "}
                    <span className="font-mono font-semibold">
                      {ownPlan.evl_acknowledgment_receipt_doc_id}
                    </span>{" "}
                    archived in your 201 Vault under{" "}
                    <span className="font-mono font-semibold">
                      CIVIL_CONTRACT_4Y
                    </span>
                    .
                  </p>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Read-Only Locked Day-1 Criteria (`409 Conflict: DAY1_STANDARDS_IMMUTABLE`) */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-base font-semibold text-foreground">
                Locked Day-1 Regularization Criteria (Read-Only)
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              {ownPlan.ppl_locked_criteria_json.statutoryBasis}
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
            aria-label="Locked Day-1 probation criteria"
            className="divide-y divide-border px-5 sm:px-6"
          >
            {ownPlan.ppl_locked_criteria_json.items.map((item) => (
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
                  Day-1 Seal Timestamp &amp; Passing Threshold
                </dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  <span className="font-mono">{ownPlan.ppl_locked_at}</span> ·
                  Pass &ge;{" "}
                  {ownPlan.ppl_locked_criteria_json.passingScorePercent}%
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[11px] text-muted-foreground">
                  ppl_locked_criteria_sha256
                </dt>
                <dd className="mt-0.5 break-all font-mono text-xs font-semibold text-foreground">
                  {ownPlan.ppl_locked_criteria_sha256}
                </dd>
              </div>
            </dl>

            <Button
              type="button"
              variant="outline"
              onClick={handleTestDay1Immutable409}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              <Lock className="size-3.5 text-primary" aria-hidden="true" />
              <span>Verify Day-1 Criteria Immutability (409 Conflict)</span>
            </Button>

            {conflict409Shown && (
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
                    Under Labor Code Art. 296, criteria communicated on Day 1
                    cannot be retroactively altered. Your standards remain
                    sealed to{" "}
                    <span className="font-mono">
                      {ownPlan.ppl_locked_criteria_sha256}
                    </span>
                    .
                  </p>
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 3. CHECK_IN vs. FORMAL_EVALUATION Milestone Timeline */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <CardTitle>
            <h2 className="font-heading text-base font-semibold text-foreground">
              Probation Milestone Timeline
            </h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Distinguishes informal{" "}
            <code className="font-mono text-[11px] text-foreground">
              CHECK_IN
            </code>{" "}
            coaching sessions from formal{" "}
            <code className="font-mono text-[11px] text-foreground">
              FORMAL_EVALUATION
            </code>{" "}
            reviews.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-5 sm:p-6">
          <ol className="divide-y divide-border">
            {ownMilestones.map((evl) => {
              const isFormal = evl.evl_kind === "FORMAL_EVALUATION";
              const statusMeta = MILESTONE_STATUS_META[evl.evl_status];

              return (
                <li
                  key={evl.evl_id}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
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
                        <MessageSquare className="size-4" aria-hidden="true" />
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
                      {evl.evl_day_offset === 150 &&
                        ownPlan.evl_manager_recommendation && (
                          <p className="rounded-lg border border-primary/25 bg-primary-subtle/50 px-2.5 py-1.5 text-xs text-foreground">
                            <strong className="font-mono text-primary">
                              {ownPlan.evl_manager_recommendation}:
                            </strong>{" "}
                            {ownPlan.evl_supervisor_notes}
                          </p>
                        )}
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

      {/* =====================================================================
       * E-ACKNOWLEDGE EVALUATION DIALOG (`checked={false}` default -> CIVIL_CONTRACT_4Y 201 receipt)
       * =================================================================== */}
      <Dialog open={ackDialogOpen} onOpenChange={handleAckDialogChange}>
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold text-foreground">
              E-Acknowledge Probation Evaluation
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              Records{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                evl_acknowledged_at
              </code>{" "}
              and archives a tamper-evident SHA-256 receipt in your personal 201
              Vault under{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                CIVIL_CONTRACT_4Y
              </code>
              .
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitAck} className="space-y-4">
            <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs">
              <p className="font-semibold text-foreground">
                Evaluation Record Summary ({ownPlan.ppl_track_code})
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                Day-1 Standards Hash: {ownPlan.ppl_locked_criteria_sha256} ·
                Ceiling: {ownPlan.ppl_ceiling_end_date}
              </p>
              {ownPlan.evl_manager_recommendation ? (
                <div className="rounded-lg bg-card p-2.5 text-foreground">
                  <p className="font-mono text-[11px] font-semibold text-primary">
                    Recommendation: {ownPlan.evl_manager_recommendation}
                  </p>
                  {ownPlan.evl_supervisor_notes && (
                    <p className="mt-1 leading-relaxed">
                      &ldquo;{ownPlan.evl_supervisor_notes}&rdquo;
                    </p>
                  )}
                </div>
              ) : (
                <p className="leading-relaxed text-muted-foreground">
                  Acknowledges review of your locked Day-1 standards and active
                  Month-5 formal review window. Any supervisor notes entered on
                  Team Floor remain synced to this plan.
                </p>
              )}
            </div>

            {/* Pre-unchecked Consent Checkbox (NPC Advisory 2025-02) */}
            <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
              <Checkbox
                id="probation-ack-consent"
                checked={ackConsentChecked}
                onCheckedChange={(checked) => setAckConsentChecked(checked)}
                className="mt-0.5"
              />
              <label
                htmlFor="probation-ack-consent"
                className="cursor-pointer text-xs leading-relaxed text-foreground"
              >
                I confirm receipt of my probation evaluation against the locked
                Day-1 criteria and consent to record this electronic
                acknowledgment under{" "}
                <strong className="text-primary">RA 8792</strong> and{" "}
                <strong className="text-primary">RA 10173</strong>. This
                acknowledgment confirms receipt and does not waive statutory
                labor rights.
              </label>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="probation-ack-signature"
                className="block text-xs font-semibold text-foreground"
              >
                Typed Full Legal Name Signature
              </label>
              <input
                id="probation-ack-signature"
                type="text"
                value={ackSignature}
                onChange={(e) => setAckSignature(e.target.value)}
                placeholder={activeMember.emp_legal_full_name}
                aria-invalid={Boolean(ackInlineError)}
                aria-describedby={
                  ackInlineError
                    ? "probation-ack-error"
                    : "probation-ack-help"
                }
                className={INPUT_CLASS}
              />
              <p
                id="probation-ack-help"
                className="text-[11px] text-muted-foreground"
              >
                Appends an immutable SHA-256 receipt into your 201 Vault under
                4-Year Civil retention.
              </p>
            </div>

            {ackInlineError && (
              <div
                id="probation-ack-error"
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{ackInlineError}</span>
              </div>
            )}

            <DialogFooter className="-mx-6 -mb-6 mt-2 border-t border-border bg-muted/40 px-6 py-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleAckDialogChange(false)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!ackConsentChecked || ackSignature.trim().length < 3}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
              >
                <FileSignature className="size-4" aria-hidden="true" />
                <span>Confirm E-Acknowledgment</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
