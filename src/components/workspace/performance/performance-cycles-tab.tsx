"use client";

import * as React from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Plus,
  ShieldAlert,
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import type { PerformanceNoticePayload } from "@/components/workspace/performance/performance-admin-panel";
import {
  ReviewPdfPreviewDialog,
  type ReviewPdfPreviewTarget,
} from "@/components/workspace/performance/review-pdf-preview-dialog";
import type { PerformanceActionResult } from "@/components/workspace/performance/use-performance-workspace";
import { cn } from "@/lib/utils";
import {
  formatScoreX100,
  getNextCycleStatus,
  PERF_CYCLE_STATUS_LABELS,
  PERF_RATING_BAND_LABELS,
  PERF_REVIEW_STATUS_LABELS,
  resolveRatingBand,
  type PerfCycleKind,
  type PerfCycleStatus,
  type PerfRatingBand,
  type PerfReviewStatus,
} from "@/lib/workspace/performance-engine";
import type {
  PerformanceCycleDto,
  PerformanceReviewDto,
  PerformanceWorkspaceStateDto,
} from "@/modules/performance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const REVIEW_STATUS_BADGE: Record<PerfReviewStatus, string> = {
  NOT_STARTED: "border-border bg-surface-subtle text-muted-foreground",
  SELF_SUBMITTED: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  MANAGER_SUBMITTED:
    "border-status-break-border bg-status-break-bg text-status-break-fg",
  CALIBRATED: "border-primary/30 bg-primary-subtle text-primary",
  ACKNOWLEDGED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
};

export interface PerformanceCyclesTabProps {
  readonly state: PerformanceWorkspaceStateDto | null;
  readonly selectedCycle: PerformanceCycleDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onSelectCycle: (cycleId: string) => Promise<void>;
  readonly onCreateCycle: (payload: {
    code: string;
    title: string;
    kind: PerfCycleKind;
    periodStartDate: string;
    periodEndDate: string;
    selfReviewDueDate: string;
    managerReviewDueDate: string;
    calibrationDueDate: string;
    initialStatus: "DRAFT" | "GOAL_SETTING";
    ratingScaleMax: number;
    requireWeightSum100: boolean;
  }) => Promise<PerformanceActionResult>;
  readonly onAdvanceCycle: (
    pcyId: string,
    status: PerfCycleStatus
  ) => Promise<PerformanceActionResult>;
  readonly onCalibrateReview: (
    prvId: string,
    payload: {
      calibratedScoreX100: number;
      calibratedRatingBand?: PerfRatingBand;
      calibrationNotes: string;
    }
  ) => Promise<PerformanceActionResult>;
  readonly onNotify: (notice: PerformanceNoticePayload) => void;
}

export function PerformanceCyclesTab({
  state,
  selectedCycle,
  loading,
  busy,
  onSelectCycle,
  onCreateCycle,
  onAdvanceCycle,
  onCalibrateReview,
  onNotify,
}: PerformanceCyclesTabProps) {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [code, setCode] = React.useState("2026-H2");
  const [title, setTitle] = React.useState("2026 H2 Performance & OKR Cycle");
  const [kind, setKind] = React.useState<PerfCycleKind>("SEMI_ANNUAL");
  const [startDate, setStartDate] = React.useState("2026-07-01");
  const [endDate, setEndDate] = React.useState("2026-12-31");
  const [selfDue, setSelfDue] = React.useState("2026-12-10");
  const [mgrDue, setMgrDue] = React.useState("2026-12-18");
  const [calDue, setCalDue] = React.useState("2026-12-28");
  const [scaleMax, setScaleMax] = React.useState("5");

  const [activeReview, setActiveReview] =
    React.useState<PerformanceReviewDto | null>(null);
  const [calScoreInput, setCalScoreInput] = React.useState("4.00");
  const [calNotes, setCalNotes] = React.useState("");
  const [previewTarget, setPreviewTarget] =
    React.useState<ReviewPdfPreviewTarget | null>(null);

  const cycleItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of state?.cycles ?? []) {
      map[c.pcyId] = `${c.pcyCode} — ${PERF_CYCLE_STATUS_LABELS[c.pcyStatus]}`;
    }
    return map;
  }, [state?.cycles]);

  const nextStatus = selectedCycle
    ? getNextCycleStatus(selectedCycle.pcyStatus)
    : null;
  const dist = state?.distribution;

  const openCalibrationDrawer = (review: PerformanceReviewDto) => {
    setActiveReview(review);
    const defaultScore =
      review.prvCalibratedScoreX100 ??
      review.prvManagerWeightedScoreX100 ??
      review.prvSelfWeightedScoreX100 ??
      400;
    setCalScoreInput(formatScoreX100(defaultScore));
    setCalNotes(review.prvCalibrationNotes ?? "");
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCreateCycle({
      code: code.trim().toUpperCase(),
      title: title.trim(),
      kind,
      periodStartDate: startDate,
      periodEndDate: endDate,
      selfReviewDueDate: selfDue,
      managerReviewDueDate: mgrDue,
      calibrationDueDate: calDue,
      initialStatus: "GOAL_SETTING",
      ratingScaleMax: Number(scaleMax),
      requireWeightSum100: true,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setCreateOpen(false);
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleCalibrateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReview) return;
    const parsedFloat = Number.parseFloat(calScoreInput);
    const scoreX100 = Number.isFinite(parsedFloat)
      ? Math.round(parsedFloat * 100)
      : 0;
    const band = resolveRatingBand(scoreX100, activeReview.cycleRatingScaleMax);
    const res = await onCalibrateReview(activeReview.prvId, {
      calibratedScoreX100: scoreX100,
      calibratedRatingBand: band,
      calibrationNotes: calNotes.trim(),
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setActiveReview(null);
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const reviewGoals = React.useMemo(() => {
    if (!activeReview) return [];
    return (state?.goals ?? []).filter(
      (g) =>
        g.pglPcyId === activeReview.prvPcyId &&
        g.pglEmpId === activeReview.prvEmpId &&
        g.pglStatus !== "CANCELLED"
    );
  }, [activeReview, state?.goals]);

  return (
    <div className="space-y-6">
      {!state?.actor.canManageCycles && state !== null && (
        <div className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/50 p-4 text-xs leading-relaxed text-status-break-fg">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <strong className="font-mono font-semibold">
              403_GLOBAL_PERFORMANCE_ADMIN_REQUIRED:
            </strong>{" "}
            Scoped HRBP sessions can calibrate and review assigned organization
            units only. Creating, advancing, or closing org-wide cycles requires
            Global People Admin or Organization Owner authority.
          </p>
        </div>
      )}

      {/* Cycle Control Bar */}
      <Card className="border-border bg-card">
        <CardContent className="flex flex-col gap-4 p-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="w-full max-w-md space-y-1.5">
            <label
              htmlFor="perf-cycle-selector"
              className="block text-xs font-semibold text-foreground"
            >
              Active Performance Cycle
            </label>
            <Select
              items={cycleItems}
              value={selectedCycle?.pcyId ?? ""}
              onValueChange={(value) => {
                if (value) void onSelectCycle(value);
              }}
            >
              <SelectTrigger
                id="perf-cycle-selector"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm"
              >
                <SelectValue placeholder="Select a performance cycle" />
              </SelectTrigger>
              <SelectContent>
                {(state?.cycles ?? []).map((c) => (
                  <SelectItem key={c.pcyId} value={c.pcyId}>
                    {c.pcyCode} — {PERF_CYCLE_STATUS_LABELS[c.pcyStatus]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedCycle && (
              <Badge
                variant="outline"
                className="min-h-9 rounded-md border-border bg-surface-subtle px-3 font-mono text-xs font-medium text-foreground"
              >
                Scale 1.00–{selectedCycle.pcyRatingScaleMax}.00 ·{" "}
                {selectedCycle.pcyPeriodStartDate} to{" "}
                {selectedCycle.pcyPeriodEndDate}
              </Badge>
            )}
            {state?.actor.canManageCycles && selectedCycle && nextStatus && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  const res = await onAdvanceCycle(
                    selectedCycle.pcyId,
                    nextStatus
                  );
                  onNotify(
                    res.ok
                      ? { tone: "success", message: res.message }
                      : { tone: "error", code: res.code, message: res.message }
                  );
                }}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              >
                <ArrowRight className="size-4" aria-hidden="true" />
                <span>Advance to {PERF_CYCLE_STATUS_LABELS[nextStatus]}</span>
              </Button>
            )}
            {state?.actor.canManageCycles && (
              <Button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>Create Cycle</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 5-Tile Stage KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">Enrolled</p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
            {dist?.totalEnrolled ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-status-meal-border bg-status-meal-bg/50 p-4">
          <p className="text-xs font-medium text-status-meal-fg">
            Self-Submitted
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-meal-fg tabular-nums">
            {dist?.stages.SELF_SUBMITTED.count ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-status-break-border bg-status-break-bg/50 p-4">
          <p className="text-xs font-medium text-status-break-fg">
            Manager-Submitted
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
            {dist?.stages.MANAGER_SUBMITTED.count ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-primary/25 bg-primary-subtle/60 p-4">
          <p className="text-xs font-medium text-primary">Calibrated</p>
          <p className="mt-1 font-heading text-2xl font-bold text-primary tabular-nums">
            {dist?.stages.CALIBRATED.count ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-status-working-border bg-status-working-bg/50 p-4">
          <p className="text-xs font-medium text-status-working-fg">
            Acknowledged
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
            {dist?.stages.ACKNOWLEDGED.count ?? 0}
          </p>
        </div>
      </div>

      {/* OU-Scoped Review Table */}
      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="font-heading text-lg font-semibold text-foreground">
              Cycle Calibration Roster
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Compare weighted self and manager scores, lock calibrated ratings
            under anti-self-approval controls, and inspect RA 8792 archived
            certificates.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              Loading performance cycle roster…
            </div>
          ) : (state?.reviews ?? []).length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              No enrolled reviews match your authorized scope for this cycle.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Employee
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Stage
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Weight
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Self
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Manager
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Calibrated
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
                            REVIEW_STATUS_BADGE[rev.prvStatus]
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
                        {formatScoreX100(rev.prvSelfWeightedScoreX100) || "—"}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatScoreX100(rev.prvManagerWeightedScoreX100) || "—"}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-primary">
                        {formatScoreX100(rev.prvCalibratedScoreX100) || "—"}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {rev.hasArchivedPdf && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setPreviewTarget({
                                  prvId: rev.prvId,
                                  cycleCode: rev.cycleCode,
                                  employeeName: rev.empLegalFullName,
                                  archivedPdfSha256: rev.prvArchivedPdfSha256,
                                })
                              }
                              className="h-9 gap-1.5 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                            >
                              <FileText className="size-3.5" aria-hidden="true" />
                              <span>PDF</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openCalibrationDrawer(rev)}
                            className="h-9 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            {rev.prvIsCalibrationLocked ? "Inspect" : "Calibrate"}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Cycle Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Create Performance Cycle
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Automatically enrolls all active staff using their current
              reporting-line manager snapshot.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-code"
                  className="block text-xs font-semibold text-foreground"
                >
                  Cycle Code
                </label>
                <input
                  id="cycle-code"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-kind"
                  className="block text-xs font-semibold text-foreground"
                >
                  Cycle Cadence
                </label>
                <select
                  id="cycle-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as PerfCycleKind)}
                  className={INPUT_CLASS}
                >
                  <option value="ANNUAL">Annual</option>
                  <option value="SEMI_ANNUAL">Semi-Annual</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="CUSTOM">Custom</option>
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="cycle-title"
                className="block text-xs font-semibold text-foreground"
              >
                Title
              </label>
              <input
                id="cycle-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-start"
                  className="block text-xs font-semibold text-foreground"
                >
                  Period Start
                </label>
                <input
                  id="cycle-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-end"
                  className="block text-xs font-semibold text-foreground"
                >
                  Period End
                </label>
                <input
                  id="cycle-end"
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-self-due"
                  className="block text-xs font-semibold text-foreground"
                >
                  Self-Review Due
                </label>
                <input
                  id="cycle-self-due"
                  type="date"
                  required
                  value={selfDue}
                  onChange={(e) => setSelfDue(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-mgr-due"
                  className="block text-xs font-semibold text-foreground"
                >
                  Manager Review Due
                </label>
                <input
                  id="cycle-mgr-due"
                  type="date"
                  required
                  value={mgrDue}
                  onChange={(e) => setMgrDue(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-cal-due"
                  className="block text-xs font-semibold text-foreground"
                >
                  Calibration Due
                </label>
                <input
                  id="cycle-cal-due"
                  type="date"
                  required
                  value={calDue}
                  onChange={(e) => setCalDue(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="cycle-scale"
                  className="block text-xs font-semibold text-foreground"
                >
                  Rating Scale Ceiling
                </label>
                <select
                  id="cycle-scale"
                  value={scaleMax}
                  onChange={(e) => setScaleMax(e.target.value)}
                  className={INPUT_CLASS}
                >
                  <option value="5">5-Point Scale (1.00–5.00)</option>
                  <option value="4">4-Point Scale (1.00–4.00)</option>
                  <option value="3">3-Point Scale (1.00–3.00)</option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg px-4 text-xs font-semibold"
              >
                Create &amp; Enroll Staff
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Calibration Slide-Over Drawer */}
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
            <SheetTitle className="font-heading text-lg font-semibold text-foreground">
              {activeReview?.empLegalFullName}
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              {activeReview?.cycleCode} · {activeReview?.empOuName} · Manager:{" "}
              {activeReview?.managerName}
            </SheetDescription>
          </SheetHeader>

          {activeReview && (
            <div className="mt-5 space-y-5">
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-border bg-surface-subtle p-3">
                  <p className="text-[11px] text-muted-foreground">Self</p>
                  <p className="font-mono text-base font-semibold text-foreground tabular-nums">
                    {formatScoreX100(activeReview.prvSelfWeightedScoreX100) || "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-surface-subtle p-3">
                  <p className="text-[11px] text-muted-foreground">Manager</p>
                  <p className="font-mono text-base font-semibold text-foreground tabular-nums">
                    {formatScoreX100(activeReview.prvManagerWeightedScoreX100) || "—"}
                  </p>
                </div>
                <div className="rounded-lg border border-primary/25 bg-primary-subtle/60 p-3">
                  <p className="text-[11px] text-primary">Calibrated</p>
                  <p className="font-mono text-base font-semibold text-primary tabular-nums">
                    {formatScoreX100(activeReview.prvCalibratedScoreX100) || "—"}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-foreground">
                  Weighted OKRs &amp; KPIs
                </h3>
                {reviewGoals.length === 0 ? (
                  <p className="rounded-lg border border-border bg-surface-subtle p-3 text-xs text-muted-foreground">
                    No active goals recorded for this employee yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {reviewGoals.map((g) => (
                      <li
                        key={g.pglId}
                        className="rounded-lg border border-border bg-surface-subtle/50 p-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            [{g.pglKind}] {g.pglTitle}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {g.pglWeightPct}%
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                          Self: {formatScoreX100(g.pglSelfScoreX100) || "—"} ·
                          Mgr: {formatScoreX100(g.pglManagerScoreX100) || "—"} ·
                          Progress: {g.pglProgressPct}%
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {activeReview.isSelf && !activeReview.prvIsCalibrationLocked ? (
                <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg">
                  <strong className="font-mono font-semibold">
                    403_SELF_APPROVAL_BLOCKED:
                  </strong>{" "}
                  Anti-Self-Approval prevents calibrating your own performance
                  review. Route calibration to a separate authorized HR Admin or
                  Organization Owner.
                </div>
              ) : activeReview.prvIsCalibrationLocked ? (
                <div className="space-y-2 rounded-xl border border-border bg-surface-subtle p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <Lock className="size-4 text-primary" aria-hidden="true" />
                    <span>Calibration Locked (Immutable)</span>
                  </div>
                  <p className="text-muted-foreground">
                    Band:{" "}
                    <strong className="text-foreground">
                      {activeReview.prvCalibratedRatingBand
                        ? PERF_RATING_BAND_LABELS[
                            activeReview.prvCalibratedRatingBand
                          ]
                        : "—"}
                    </strong>
                  </p>
                  <p className="text-muted-foreground">
                    {activeReview.prvCalibrationNotes}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleCalibrateSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="cal-score-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Calibrated Score (1.00 – {activeReview.cycleRatingScaleMax}
                      .00)
                    </label>
                    <input
                      id="cal-score-input"
                      type="number"
                      step="0.01"
                      min="1"
                      max={activeReview.cycleRatingScaleMax}
                      required
                      value={calScoreInput}
                      onChange={(e) => setCalScoreInput(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="cal-notes-input"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Calibration Notes
                    </label>
                    <textarea
                      id="cal-notes-input"
                      rows={3}
                      required
                      value={calNotes}
                      onChange={(e) => setCalNotes(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={
                      busy || activeReview.cycleStatus !== "CALIBRATION"
                    }
                    className="min-h-11 w-full rounded-lg px-4 text-xs font-semibold"
                  >
                    <Lock className="mr-2 size-4" aria-hidden="true" />
                    <span>Lock Calibration &amp; Notify Employee</span>
                  </Button>
                </form>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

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
