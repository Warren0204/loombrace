"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSignature,
  FileText,
  Lock,
  Plus,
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
  Sheet,
  SheetContent,
  SheetDescription,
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
import {
  ReviewPdfPreviewDialog,
  type ReviewPdfPreviewTarget,
} from "@/components/workspace/performance/review-pdf-preview-dialog";
import { usePerformanceWorkspace } from "@/components/workspace/performance/use-performance-workspace";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { cn } from "@/lib/utils";
import {
  formatScoreX100,
  PERF_RATING_BAND_LABELS,
  PERF_REVIEW_STATUS_LABELS,
  type PerfGoalKind,
  type PerfReviewStatus,
} from "@/lib/workspace/performance-engine";
import type { PerformanceReviewDto } from "@/modules/performance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const STATUS_BADGE: Record<PerfReviewStatus, string> = {
  NOT_STARTED: "border-border bg-surface-subtle text-muted-foreground",
  SELF_SUBMITTED: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  MANAGER_SUBMITTED:
    "border-status-break-border bg-status-break-bg text-status-break-fg",
  CALIBRATED: "border-primary/30 bg-primary-subtle text-primary",
  ACKNOWLEDGED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
};

export interface MePerformanceTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
}

/**
 * `/me` -> Performance tab:
 * - Manage own active OKRs/KPIs (with live 100% weight badge)
 * - Submit self-review during `SELF_REVIEW`
 * - Complete RA 8792 e-acknowledgment (`checked={false}` consent default) on
 *   `CALIBRATED` reviews (even if cycle is `CLOSED`)
 * - Preview acknowledged `%PDF-1.4` reviews in RAM-only 60s overlay
 */
export function MePerformanceTab({ onNotify }: MePerformanceTabProps) {
  const {
    state,
    loading,
    error,
    busy,
    createGoal,
    submitSelfReview,
    acknowledgeReview,
  } = usePerformanceWorkspace("me");

  const [goalSheetOpen, setGoalSheetOpen] = React.useState(false);
  const [goalKind, setGoalKind] = React.useState<PerfGoalKind>("OKR");
  const [goalTitle, setGoalTitle] = React.useState("");
  const [goalDesc, setGoalDesc] = React.useState("");
  const [goalWeight, setGoalWeight] = React.useState("50");

  const [selfReviewTarget, setSelfReviewTarget] =
    React.useState<PerformanceReviewDto | null>(null);
  const [selfSummary, setSelfSummary] = React.useState("");
  const [selfScoreByGoalId, setSelfScoreByGoalId] = React.useState<
    Record<string, string>
  >({});

  const [ackTarget, setAckTarget] = React.useState<PerformanceReviewDto | null>(
    null
  );
  // Mandatory NPC Advisory 2025-02 / RA 10173 lock: consent ALWAYS starts unchecked
  const [ackConsentChecked, setAckConsentChecked] = React.useState(false);
  const [ackTypedName, setAckTypedName] = React.useState("");
  const [ackComment, setAckComment] = React.useState("");
  const [ackError, setAckError] = React.useState<string | null>(null);

  const [previewTarget, setPreviewTarget] =
    React.useState<ReviewPdfPreviewTarget | null>(null);

  const activeCycle = React.useMemo(
    () =>
      (state?.cycles ?? []).find((c) => c.pcyId === state?.selectedCycleId) ??
      null,
    [state]
  );

  const activeCycleGoals = React.useMemo(() => {
    if (!activeCycle) return [];
    return (state?.goals ?? []).filter(
      (g) => g.pglPcyId === activeCycle.pcyId && g.pglStatus !== "CANCELLED"
    );
  }, [activeCycle, state?.goals]);

  const activeWeightSum = React.useMemo(
    () => activeCycleGoals.reduce((acc, g) => acc + g.pglWeightPct, 0),
    [activeCycleGoals]
  );

  const selfReviewGoals = React.useMemo(() => {
    if (!selfReviewTarget) return [];
    return (state?.goals ?? []).filter(
      (g) =>
        g.pglPcyId === selfReviewTarget.prvPcyId && g.pglStatus !== "CANCELLED"
    );
  }, [selfReviewTarget, state?.goals]);

  const canEditOwnGoals =
    activeCycle?.pcyStatus === "GOAL_SETTING" ||
    activeCycle?.pcyStatus === "SELF_REVIEW";

  const openAckDialog = (rev: PerformanceReviewDto) => {
    setAckTarget(rev);
    setAckConsentChecked(false);
    setAckTypedName("");
    setAckComment("");
    setAckError(null);
  };

  const openSelfReviewSheet = (rev: PerformanceReviewDto) => {
    setSelfReviewTarget(rev);
    setSelfSummary(rev.prvSelfSummary ?? "");
    const next: Record<string, string> = {};
    for (const g of state?.goals ?? []) {
      if (g.pglPcyId === rev.prvPcyId && g.pglStatus !== "CANCELLED") {
        next[g.pglId] = formatScoreX100(g.pglSelfScoreX100 ?? 400);
      }
    }
    setSelfScoreByGoalId(next);
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCycle) return;
    const res = await createGoal({
      pcyId: activeCycle.pcyId,
      kind: goalKind,
      title: goalTitle.trim(),
      description: goalDesc.trim(),
      keyResults: [],
      weightPct: Number.parseInt(goalWeight, 10) || 50,
      progressPct: 0,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setGoalSheetOpen(false);
      setGoalTitle("");
      setGoalDesc("");
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleSelfReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selfReviewTarget) return;
    const scores = selfReviewGoals.map((g) => ({
      pglId: g.pglId,
      scoreX100: Math.round(
        (Number.parseFloat(selfScoreByGoalId[g.pglId] ?? "0") || 0) * 100
      ),
    }));
    const res = await submitSelfReview(selfReviewTarget.prvId, {
      selfSummary: selfSummary.trim(),
      scores,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setSelfReviewTarget(null);
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleAckSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ackTarget) return;
    if (!ackConsentChecked) {
      setAckError(
        "Check the explicit RA 8792 electronic acknowledgment consent box before continuing."
      );
      return;
    }
    if (ackTypedName.trim().length < 2) {
      setAckError("Enter your typed legal full name (at least 2 characters).");
      return;
    }
    setAckError(null);
    const res = await acknowledgeReview(ackTarget.prvId, {
      consentChecked: ackConsentChecked,
      typedLegalName: ackTypedName.trim(),
      employeeComment: ackComment.trim(),
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setAckTarget(null);
      setAckConsentChecked(false);
    } else {
      setAckError(res.message);
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs font-medium text-status-overbreak-fg"
        >
          {error}
        </div>
      )}

      {/* My Performance Reviews (Active & Archived) */}
      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="font-heading text-lg font-semibold text-foreground">
              My Performance Reviews
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Review calibrated ratings, complete RA 8792 electronic
            acknowledgments, and preview archived review PDFs in RAM-only memory
            with zero browser storage writes.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              Loading your performance reviews…
            </div>
          ) : (state?.reviews ?? []).length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              No performance reviews have been assigned to your account yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Cycle
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Status
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Calibrated Score
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Rating Band
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Action
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(state?.reviews ?? []).map((rev) => (
                    <TableRow
                      key={rev.prvId}
                      className="h-[56px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4">
                        <div className="font-mono text-xs font-semibold text-foreground">
                          {rev.cycleCode}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {rev.cycleTitle}
                        </div>
                      </TableCell>
                      <TableCell className="px-4">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            STATUS_BADGE[rev.prvStatus]
                          )}
                        >
                          {rev.prvStatus === "ACKNOWLEDGED" ? (
                            <CheckCircle2 className="size-3" aria-hidden="true" />
                          ) : rev.prvIsCalibrationLocked ? (
                            <Lock className="size-3" aria-hidden="true" />
                          ) : (
                            <Clock className="size-3" aria-hidden="true" />
                          )}
                          <span>{PERF_REVIEW_STATUS_LABELS[rev.prvStatus]}</span>
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-primary">
                        {formatScoreX100(rev.prvCalibratedScoreX100) || "—"}
                      </TableCell>
                      <TableCell className="px-4 text-xs text-foreground">
                        {rev.prvCalibratedRatingBand
                          ? PERF_RATING_BAND_LABELS[rev.prvCalibratedRatingBand]
                          : "Pending"}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        {rev.prvStatus === "ACKNOWLEDGED" &&
                        rev.hasArchivedPdf ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              setPreviewTarget({
                                prvId: rev.prvId,
                                cycleCode: rev.cycleCode,
                                employeeName: rev.empLegalFullName,
                                archivedPdfSha256: rev.prvArchivedPdfSha256,
                              })
                            }
                            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                          >
                            <FileText className="size-4" aria-hidden="true" />
                            <span>View Review PDF</span>
                          </Button>
                        ) : rev.prvStatus === "CALIBRATED" &&
                          rev.prvIsCalibrationLocked ? (
                          <Button
                            type="button"
                            onClick={() => openAckDialog(rev)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold"
                          >
                            <FileSignature
                              className="size-4"
                              aria-hidden="true"
                            />
                            <span>Acknowledge (RA 8792)</span>
                          </Button>
                        ) : rev.cycleStatus === "SELF_REVIEW" &&
                          (rev.prvStatus === "NOT_STARTED" ||
                            rev.prvStatus === "SELF_SUBMITTED") ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => openSelfReviewSheet(rev)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                          >
                            <ClipboardCheck
                              className="size-4"
                              aria-hidden="true"
                            />
                            <span>Submit Self-Review</span>
                          </Button>
                        ) : (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            In Progress
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Active Cycle OKRs & KPIs */}
      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                My OKRs &amp; KPIs ({activeCycle?.pcyCode ?? "None"})
              </h2>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Track your weighted objectives and progress for the current cycle.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className={cn(
                "gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold",
                activeWeightSum === 100
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : "border-status-break-border bg-status-break-bg text-status-break-fg"
              )}
            >
              {activeWeightSum === 100 ? (
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="size-3.5" aria-hidden="true" />
              )}
              <span>Total Weight: {activeWeightSum}%</span>
            </Badge>
            {canEditOwnGoals && (
              <Button
                type="button"
                onClick={() => setGoalSheetOpen(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>Add OKR</span>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {activeCycleGoals.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground">
              No active goals recorded for this cycle yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Objective / Metric
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Weight
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Progress
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Self / Mgr
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeCycleGoals.map((g) => (
                    <TableRow
                      key={g.pglId}
                      className="h-[52px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4">
                        <div className="text-xs font-semibold text-foreground">
                          <span className="mr-1.5 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px]">
                            {g.pglKind}
                          </span>
                          {g.pglTitle}
                        </div>
                        {g.pglDescription && (
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {g.pglDescription}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        {g.pglWeightPct}%
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums">
                        {g.pglProgressPct}%
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {formatScoreX100(g.pglSelfScoreX100) || "—"} /{" "}
                        {formatScoreX100(g.pglManagerScoreX100) || "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Own Goal Sheet */}
      <Sheet open={goalSheetOpen} onOpenChange={setGoalSheetOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-md overflow-y-auto bg-card p-6"
        >
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="font-heading text-lg font-semibold">
              Add Personal OKR / KPI
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Cycle {activeCycle?.pcyCode} · Keep total active weight at 100%.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleAddGoal} className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="me-goal-kind"
                  className="block text-xs font-semibold text-foreground"
                >
                  Kind
                </label>
                <select
                  id="me-goal-kind"
                  value={goalKind}
                  onChange={(e) => setGoalKind(e.target.value as PerfGoalKind)}
                  className={INPUT_CLASS}
                >
                  <option value="OKR">OKR</option>
                  <option value="KPI">KPI</option>
                  <option value="COMPETENCY">Competency</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="me-goal-weight"
                  className="block text-xs font-semibold text-foreground"
                >
                  Weight (%)
                </label>
                <input
                  id="me-goal-weight"
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={goalWeight}
                  onChange={(e) => setGoalWeight(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="me-goal-title"
                className="block text-xs font-semibold text-foreground"
              >
                Goal Title
              </label>
              <input
                id="me-goal-title"
                required
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="me-goal-desc"
                className="block text-xs font-semibold text-foreground"
              >
                Description
              </label>
              <textarea
                id="me-goal-desc"
                rows={2}
                value={goalDesc}
                onChange={(e) => setGoalDesc(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <Button
              type="submit"
              disabled={busy}
              className="min-h-11 w-full rounded-lg text-xs font-semibold"
            >
              Save Goal
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {/* Self-Review Sheet */}
      <Sheet
        open={selfReviewTarget !== null}
        onOpenChange={(open) => {
          if (!open) setSelfReviewTarget(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-6"
        >
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="font-heading text-lg font-semibold">
              Submit Self-Review — {selfReviewTarget?.cycleCode}
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Score each active goal on the 1.00–
              {selfReviewTarget?.cycleRatingScaleMax}.00 scale.
            </SheetDescription>
          </SheetHeader>
          {selfReviewTarget && (
            <form onSubmit={handleSelfReviewSubmit} className="mt-5 space-y-4">
              {selfReviewGoals.map((g) => (
                <div
                  key={g.pglId}
                  className="space-y-1.5 rounded-lg border border-border bg-surface-subtle/50 p-3"
                >
                  <div className="flex items-start justify-between gap-2 text-xs">
                    <span className="font-semibold text-foreground">
                      [{g.pglKind}] {g.pglTitle}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {g.pglWeightPct}%
                    </span>
                  </div>
                  <label
                    htmlFor={`self-score-${g.pglId}`}
                    className="block text-[11px] text-muted-foreground"
                  >
                    Self Score
                  </label>
                  <input
                    id={`self-score-${g.pglId}`}
                    type="number"
                    step="0.01"
                    min="1"
                    max={selfReviewTarget.cycleRatingScaleMax}
                    required
                    value={selfScoreByGoalId[g.pglId] ?? ""}
                    onChange={(e) =>
                      setSelfScoreByGoalId((prev) => ({
                        ...prev,
                        [g.pglId]: e.target.value,
                      }))
                    }
                    className={INPUT_CLASS}
                  />
                </div>
              ))}
              <div className="space-y-1.5">
                <label
                  htmlFor="self-summary-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Self-Assessment Summary
                </label>
                <textarea
                  id="self-summary-input"
                  rows={3}
                  required
                  value={selfSummary}
                  onChange={(e) => setSelfSummary(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 w-full rounded-lg text-xs font-semibold"
              >
                Submit Self-Review
              </Button>
            </form>
          )}
        </SheetContent>
      </Sheet>

      {/* RA 8792 Electronic Acknowledgment Dialog (consent defaults to unchecked!) */}
      <Dialog
        open={ackTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAckTarget(null);
            setAckConsentChecked(false);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold text-foreground">
              RA 8792 Review E-Acknowledgment
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              {ackTarget?.cycleCode} · Calibrated Rating:{" "}
              <strong className="font-mono text-foreground">
                {formatScoreX100(ackTarget?.prvCalibratedScoreX100)} /{" "}
                {ackTarget?.cycleRatingScaleMax}.00
              </strong>{" "}
              (
              {ackTarget?.prvCalibratedRatingBand
                ? PERF_RATING_BAND_LABELS[ackTarget.prvCalibratedRatingBand]
                : "Locked"}
              )
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAckSubmit} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-primary/25 bg-primary-subtle/50 p-3.5 text-xs leading-relaxed text-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <p>
                Acknowledging seals a frozen PDF copy with a SHA-256 certificate
                in your 201 Vault under <strong>CIVIL_CONTRACT_4Y</strong>{" "}
                retention. This records receipt of your review (not waiver of
                your right to share comments).
              </p>
            </div>

            {ackError && (
              <div
                role="alert"
                className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
              >
                {ackError}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="perf-ack-typed-name"
                className="block text-xs font-semibold text-foreground"
              >
                Typed Legal Full Name
              </label>
              <input
                id="perf-ack-typed-name"
                required
                placeholder="Type your full legal name"
                value={ackTypedName}
                onChange={(e) => setAckTypedName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="perf-ack-comment"
                className="block text-xs font-semibold text-foreground"
              >
                Optional Employee Comment
              </label>
              <textarea
                id="perf-ack-comment"
                rows={2}
                value={ackComment}
                onChange={(e) => setAckComment(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-border bg-surface-subtle/60 p-3">
              <Checkbox
                id="perf-ack-consent-checkbox"
                checked={ackConsentChecked}
                onCheckedChange={(checked) =>
                  setAckConsentChecked(checked === true)
                }
                className="mt-0.5 border-input"
              />
              <label
                htmlFor="perf-ack-consent-checkbox"
                className="text-xs leading-relaxed text-foreground"
              >
                I consent under RA 8792 and NPC Advisory 2025-02 to execute this
                electronic acknowledgment and archive the sealed PDF certificate
                to my 201 Vault.
              </label>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setAckTarget(null);
                  setAckConsentChecked(false);
                }}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg px-4 text-xs font-semibold"
              >
                Acknowledge &amp; Seal PDF
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ReviewPdfPreviewDialog
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onError={(code, message) =>
          onNotify({ tone: "error", code, message })
        }
      />
    </div>
  );
}
