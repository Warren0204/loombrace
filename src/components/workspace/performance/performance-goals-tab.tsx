"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from "lucide-react";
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
import type { PerformanceNoticePayload } from "@/components/workspace/performance/performance-admin-panel";
import type { PerformanceActionResult } from "@/components/workspace/performance/use-performance-workspace";
import { cn } from "@/lib/utils";
import {
  formatScoreX100,
  type PerfGoalKind,
  type PerformanceKeyResultDto,
} from "@/lib/workspace/performance-engine";
import type {
  PerformanceCycleDto,
  PerformanceWorkspaceStateDto,
} from "@/modules/performance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

export interface PerformanceGoalsTabProps {
  readonly state: PerformanceWorkspaceStateDto | null;
  readonly selectedCycle: PerformanceCycleDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onCreateGoal: (payload: {
    pcyId: string;
    empId?: string;
    kind: PerfGoalKind;
    title: string;
    description: string;
    keyResults: PerformanceKeyResultDto[];
    weightPct: number;
    progressPct: number;
  }) => Promise<PerformanceActionResult>;
  readonly onUpdateGoal: (
    pglId: string,
    payload: { progressPct?: number; weightPct?: number }
  ) => Promise<PerformanceActionResult>;
  readonly onDeleteGoal: (pglId: string) => Promise<PerformanceActionResult>;
  readonly onNotify: (notice: PerformanceNoticePayload) => void;
}

export function PerformanceGoalsTab({
  state,
  selectedCycle,
  loading,
  busy,
  onCreateGoal,
  onDeleteGoal,
  onNotify,
}: PerformanceGoalsTabProps) {
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [empId, setEmpId] = React.useState("");
  const [kind, setKind] = React.useState<PerfGoalKind>("OKR");
  const [title, setTitle] = React.useState("");
  const [desc, setDesc] = React.useState("");
  const [weightPct, setWeightPct] = React.useState("25");
  const [krMetric, setKrMetric] = React.useState("");
  const [krTarget, setKrTarget] = React.useState("");

  const weightByEmpId = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const g of state?.goals ?? []) {
      if (g.pglStatus !== "CANCELLED") {
        map.set(g.pglEmpId, (map.get(g.pglEmpId) ?? 0) + g.pglWeightPct);
      }
    }
    return map;
  }, [state?.goals]);

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCycle) return;
    const targetEmp = empId || state?.employees[0]?.empId;
    if (!targetEmp) {
      onNotify({
        tone: "error",
        message: "Select an employee in scope before adding a goal.",
      });
      return;
    }
    const keyResults: PerformanceKeyResultDto[] =
      krMetric.trim() && krTarget.trim()
        ? [
            {
              id: `kr-${Date.now()}`,
              metric: krMetric.trim(),
              target: krTarget.trim(),
              progressPct: 0,
            },
          ]
        : [];
    const res = await onCreateGoal({
      pcyId: selectedCycle.pcyId,
      empId: targetEmp,
      kind,
      title: title.trim(),
      description: desc.trim(),
      keyResults,
      weightPct: Number.parseInt(weightPct, 10) || 25,
      progressPct: 0,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setDrawerOpen(false);
      setTitle("");
      setDesc("");
      setKrMetric("");
      setKrTarget("");
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Scoped OKR &amp; KPI Directory
              </h2>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Active non-cancelled goals should sum to exactly 100% per employee
              before self and manager reviews are submitted.
            </CardDescription>
          </div>
          {selectedCycle && selectedCycle.pcyStatus !== "CLOSED" && (
            <Button
              type="button"
              onClick={() => {
                setEmpId(state?.employees[0]?.empId ?? "");
                setDrawerOpen(true);
              }}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>Add Goal</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              Loading scoped goals…
            </div>
          ) : (state?.goals ?? []).length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              No OKRs or KPIs found for the selected cycle.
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
                      Goal
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Weight
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Self / Mgr
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Total Sum
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Manage
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(state?.goals ?? []).map((g) => {
                    const totalWeight = weightByEmpId.get(g.pglEmpId) ?? 0;
                    const weightOk = totalWeight === 100;
                    const locked =
                      g.pglStatus === "LOCKED" ||
                      g.pglStatus === "COMPLETED" ||
                      selectedCycle?.pcyStatus === "CLOSED";
                    return (
                      <TableRow
                        key={g.pglId}
                        className="h-[52px] hover:bg-surface-subtle"
                      >
                        <TableCell className="px-4">
                          <div className="font-medium text-foreground">
                            {g.empLegalFullName}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {g.empCode} · {g.empOuName}
                          </div>
                        </TableCell>
                        <TableCell className="max-w-sm px-4">
                          <div className="truncate text-xs font-semibold text-foreground">
                            <span className="mr-1.5 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px]">
                              {g.pglKind}
                            </span>
                            {g.pglTitle}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Progress {g.pglProgressPct}% · {g.pglStatus}
                          </div>
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums">
                          {g.pglWeightPct}%
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatScoreX100(g.pglSelfScoreX100) || "—"} /{" "}
                          {formatScoreX100(g.pglManagerScoreX100) || "—"}
                        </TableCell>
                        <TableCell className="px-4">
                          <Badge
                            variant="secondary"
                            className={cn(
                              "gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                              weightOk
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : "border-status-break-border bg-status-break-bg text-status-break-fg"
                            )}
                          >
                            {weightOk ? (
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="size-3" aria-hidden="true" />
                            )}
                            <span>{totalWeight}%</span>
                          </Badge>
                        </TableCell>
                        <TableCell className="px-4 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy || locked}
                            onClick={async () => {
                              const res = await onDeleteGoal(g.pglId);
                              onNotify(
                                res.ok
                                  ? { tone: "success", message: res.message }
                                  : {
                                      tone: "error",
                                      code: res.code,
                                      message: res.message,
                                    }
                              );
                            }}
                            aria-label={`Remove goal ${g.pglTitle}`}
                            className="h-9 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs text-foreground"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-md overflow-y-auto bg-card p-6"
        >
          <SheetHeader className="border-b border-border pb-4 pr-8">
            <SheetTitle className="font-heading text-lg font-semibold">
              Add Scoped Goal
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              Cycle {selectedCycle?.pcyCode} · Assigned to an employee inside
              your authorized scope.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleAddGoal} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="hr-goal-emp"
                className="block text-xs font-semibold text-foreground"
              >
                Employee
              </label>
              <select
                id="hr-goal-emp"
                required
                value={empId}
                onChange={(e) => setEmpId(e.target.value)}
                className={INPUT_CLASS}
              >
                {(state?.employees ?? []).map((emp) => (
                  <option key={emp.empId} value={emp.empId}>
                    {emp.empLegalFullName} ({emp.empCode} · {emp.empOuName})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="hr-goal-kind"
                  className="block text-xs font-semibold text-foreground"
                >
                  Goal Kind
                </label>
                <select
                  id="hr-goal-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as PerfGoalKind)}
                  className={INPUT_CLASS}
                >
                  <option value="OKR">OKR</option>
                  <option value="KPI">KPI</option>
                  <option value="COMPETENCY">Competency</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="hr-goal-weight"
                  className="block text-xs font-semibold text-foreground"
                >
                  Weight (%)
                </label>
                <input
                  id="hr-goal-weight"
                  type="number"
                  min={1}
                  max={100}
                  required
                  value={weightPct}
                  onChange={(e) => setWeightPct(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="hr-goal-title"
                className="block text-xs font-semibold text-foreground"
              >
                Goal Title
              </label>
              <input
                id="hr-goal-title"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="hr-goal-desc"
                className="block text-xs font-semibold text-foreground"
              >
                Description
              </label>
              <textarea
                id="hr-goal-desc"
                rows={2}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="hr-goal-kr-metric"
                  className="block text-xs font-semibold text-foreground"
                >
                  Key Result Metric
                </label>
                <input
                  id="hr-goal-kr-metric"
                  value={krMetric}
                  onChange={(e) => setKrMetric(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="hr-goal-kr-target"
                  className="block text-xs font-semibold text-foreground"
                >
                  Target
                </label>
                <input
                  id="hr-goal-kr-target"
                  value={krTarget}
                  onChange={(e) => setKrTarget(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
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
    </div>
  );
}
