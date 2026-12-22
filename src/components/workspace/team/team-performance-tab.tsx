"use client";

import * as React from "react";
import {
  CheckCircle2,
  ClipboardEdit,
  Clock,
  Lock,
  Plus,
  RefreshCw,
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
import { usePerformanceWorkspace } from "@/components/workspace/performance/use-performance-workspace";
import type { TeamFloorNoticePayload } from "@/components/workspace/team/team-presence-dtr-tab";
import { cn } from "@/lib/utils";
import {
  computeWeightedScoreX100,
  formatScoreX100,
  PERF_RATING_BAND_LABELS,
  PERF_REVIEW_STATUS_LABELS,
  resolveRatingBand,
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

export interface TeamPerformanceTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

/**
 * `/team` -> Performance tab strictly scoped to `emp_reports_to_emp_id`
 * reporting tree: co-manage subordinate OKRs/KPIs and submit manager reviews.
 */
export function TeamPerformanceTab({ onNotify }: TeamPerformanceTabProps) {
  const {
    state,
    loading,
    error,
    busy,
    refresh,
    createGoal,
    submitManagerReview,
  } = usePerformanceWorkspace("team");

  const [goalSheetOpen, setGoalSheetOpen] = React.useState(false);
  const [goalEmpId, setGoalEmpId] = React.useState("");
  const [goalKind, setGoalKind] = React.useState<PerfGoalKind>("OKR");
  const [goalTitle, setGoalTitle] = React.useState("");
  const [goalDesc, setGoalDesc] = React.useState("");
  const [goalWeight, setGoalWeight] = React.useState("50");

  const [activeReview, setActiveReview] =
    React.useState<PerformanceReviewDto | null>(null);
  const [mgrSummary, setMgrSummary] = React.useState("");
  const [mgrStrengths, setMgrStrengths] = React.useState("");
  const [mgrGrowth, setMgrGrowth] = React.useState("");
  const [scoreByGoalId, setScoreByGoalId] = React.useState<
    Record<string, string>
  >({});

  const selectedCycle = React.useMemo(
    () =>
      (state?.cycles ?? []).find((c) => c.pcyId === state?.selectedCycleId) ??
      null,
    [state]
  );

  const activeReviewGoals = React.useMemo(() => {
    if (!activeReview) return [];
    return (state?.goals ?? []).filter(
      (g) =>
        g.pglPcyId === activeReview.prvPcyId &&
        g.pglEmpId === activeReview.prvEmpId &&
        g.pglStatus !== "CANCELLED"
    );
  }, [activeReview, state?.goals]);

  const liveWeightedPreview = React.useMemo(() => {
    if (!activeReview || activeReviewGoals.length === 0) return null;
    const scored = activeReviewGoals.map((g) => {
      const raw = scoreByGoalId[g.pglId] ?? "";
      const num = Number.parseFloat(raw);
      return {
        weightPct: g.pglWeightPct,
        scoreX100: Number.isFinite(num) ? Math.round(num * 100) : 0,
        status: g.pglStatus,
      };
    });
    const res = computeWeightedScoreX100(
      scored,
      activeReview.cycleRatingScaleMax
    );
    if (!res.ok) return null;
    return {
      scoreX100: res.weightedScoreX100,
      band: resolveRatingBand(
        res.weightedScoreX100,
        activeReview.cycleRatingScaleMax
      ),
    };
  }, [activeReview, activeReviewGoals, scoreByGoalId]);

  const openManagerReviewSheet = (rev: PerformanceReviewDto) => {
    setActiveReview(rev);
    setMgrSummary(rev.prvManagerSummary ?? "");
    setMgrStrengths(rev.prvManagerStrengths ?? "");
    setMgrGrowth(rev.prvManagerGrowthAreas ?? "");
    const nextScores: Record<string, string> = {};
    for (const g of state?.goals ?? []) {
      if (g.pglPcyId === rev.prvPcyId && g.pglEmpId === rev.prvEmpId) {
        const seedScore = g.pglManagerScoreX100 ?? g.pglSelfScoreX100 ?? 400;
        nextScores[g.pglId] = formatScoreX100(seedScore);
      }
    }
    setScoreByGoalId(nextScores);
  };

  const handleGoalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCycle) return;
    const empId = goalEmpId || state?.employees[0]?.empId;
    if (!empId) return;
    const res = await createGoal({
      pcyId: selectedCycle.pcyId,
      empId,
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

  const handleManagerReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReview) return;
    const scores = activeReviewGoals.map((g) => ({
      pglId: g.pglId,
      scoreX100: Math.round(
        (Number.parseFloat(scoreByGoalId[g.pglId] ?? "0") || 0) * 100
      ),
    }));
    const res = await submitManagerReview(activeReview.prvId, {
      managerSummary: mgrSummary.trim(),
      managerStrengths: mgrStrengths.trim(),
      managerGrowthAreas: mgrGrowth.trim(),
      scores,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setActiveReview(null);
    } else {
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

      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Reporting-Tree Performance &amp; OKRs
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              {selectedCycle
                ? `${selectedCycle.pcyCode} — ${selectedCycle.pcyTitle}. Strictly limited to your direct and indirect reporting tree.`
                : "No active performance cycle is open."}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedCycle &&
              selectedCycle.pcyStatus !== "CLOSED" &&
              (state?.employees.length ?? 0) > 0 && (
                <Button
                  type="button"
                  onClick={() => {
                    setGoalEmpId(state?.employees[0]?.empId ?? "");
                    setGoalSheetOpen(true);
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Add Team Goal</span>
                </Button>
              )}
            <Button
              type="button"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void refresh()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              Loading subordinate performance reviews…
            </div>
          ) : (state?.reviews ?? []).length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              No subordinate reviews found in your reporting tree for this cycle.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Team Member
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Status
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      OKR Weight
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Self / Mgr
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
                      className="h-[52px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4">
                        <div className="font-medium text-foreground">
                          {rev.empLegalFullName}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {rev.empCode} · {rev.empOuName}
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
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums">
                        {rev.activeGoalWeightPct}%
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {formatScoreX100(rev.prvSelfWeightedScoreX100) || "—"} /{" "}
                        {formatScoreX100(rev.prvManagerWeightedScoreX100) || "—"}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={rev.prvIsCalibrationLocked || rev.isSelf}
                          onClick={() => openManagerReviewSheet(rev)}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                        >
                          <ClipboardEdit className="size-3.5" aria-hidden="true" />
                          <span>
                            {rev.prvIsCalibrationLocked
                              ? "Locked"
                              : "Review"}
                          </span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Subordinate Goal Sheet */}
      <Sheet open={goalSheetOpen} onOpenChange={setGoalSheetOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-md overflow-y-auto bg-card p-6"
        >
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="font-heading text-lg font-semibold">
              Add Subordinate Goal
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Cycle {selectedCycle?.pcyCode} · Assigned inside your reporting
              tree.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleGoalSubmit} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="team-goal-emp"
                className="block text-xs font-semibold text-foreground"
              >
                Team Member
              </label>
              <select
                id="team-goal-emp"
                required
                value={goalEmpId}
                onChange={(e) => setGoalEmpId(e.target.value)}
                className={INPUT_CLASS}
              >
                {(state?.employees ?? []).map((emp) => (
                  <option key={emp.empId} value={emp.empId}>
                    {emp.empLegalFullName} ({emp.empCode})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="team-goal-kind"
                  className="block text-xs font-semibold text-foreground"
                >
                  Kind
                </label>
                <select
                  id="team-goal-kind"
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
                  htmlFor="team-goal-weight"
                  className="block text-xs font-semibold text-foreground"
                >
                  Weight (%)
                </label>
                <input
                  id="team-goal-weight"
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
                htmlFor="team-goal-title"
                className="block text-xs font-semibold text-foreground"
              >
                Goal Title
              </label>
              <input
                id="team-goal-title"
                required
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="team-goal-desc"
                className="block text-xs font-semibold text-foreground"
              >
                Description
              </label>
              <textarea
                id="team-goal-desc"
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
              Save Team Goal
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {/* Manager Review Sheet */}
      <Sheet
        open={activeReview !== null}
        onOpenChange={(open) => {
          if (!open) setActiveReview(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-6 sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="font-heading text-lg font-semibold">
              Manager Review — {activeReview?.empLegalFullName}
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              {activeReview?.cycleCode} · Scale 1.00–
              {activeReview?.cycleRatingScaleMax}.00
            </SheetDescription>
          </SheetHeader>

          {activeReview && (
            <form onSubmit={handleManagerReviewSubmit} className="mt-5 space-y-4">
              {liveWeightedPreview && (
                <div className="flex items-center justify-between rounded-lg border border-primary/25 bg-primary-subtle/60 px-3.5 py-2.5 text-xs">
                  <span className="font-medium text-primary">
                    Live Weighted Score Preview
                  </span>
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    {formatScoreX100(liveWeightedPreview.scoreX100)} ·{" "}
                    {PERF_RATING_BAND_LABELS[liveWeightedPreview.band]}
                  </span>
                </div>
              )}

              <div className="space-y-3">
                {activeReviewGoals.map((g) => (
                  <div
                    key={g.pglId}
                    className="space-y-1.5 rounded-lg border border-border bg-surface-subtle/50 p-3"
                  >
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        [{g.pglKind}] {g.pglTitle}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {g.pglWeightPct}%
                      </span>
                    </div>
                    <label
                      htmlFor={`mgr-score-${g.pglId}`}
                      className="block text-[11px] text-muted-foreground"
                    >
                      Manager Score (Self:{" "}
                      {formatScoreX100(g.pglSelfScoreX100) || "—"})
                    </label>
                    <input
                      id={`mgr-score-${g.pglId}`}
                      type="number"
                      step="0.01"
                      min="1"
                      max={activeReview.cycleRatingScaleMax}
                      required
                      value={scoreByGoalId[g.pglId] ?? ""}
                      onChange={(e) =>
                        setScoreByGoalId((prev) => ({
                          ...prev,
                          [g.pglId]: e.target.value,
                        }))
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="mgr-review-summary"
                  className="block text-xs font-semibold text-foreground"
                >
                  Overall Evaluation Summary
                </label>
                <textarea
                  id="mgr-review-summary"
                  rows={3}
                  required
                  value={mgrSummary}
                  onChange={(e) => setMgrSummary(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="mgr-review-strengths"
                  className="block text-xs font-semibold text-foreground"
                >
                  Key Strengths
                </label>
                <textarea
                  id="mgr-review-strengths"
                  rows={2}
                  required
                  value={mgrStrengths}
                  onChange={(e) => setMgrStrengths(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="mgr-review-growth"
                  className="block text-xs font-semibold text-foreground"
                >
                  Growth Areas
                </label>
                <textarea
                  id="mgr-review-growth"
                  rows={2}
                  required
                  value={mgrGrowth}
                  onChange={(e) => setMgrGrowth(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>

              <Button
                type="submit"
                disabled={busy || activeReviewGoals.length === 0}
                className="min-h-11 w-full rounded-lg text-xs font-semibold"
              >
                Submit Manager Review
              </Button>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
