"use client";

import * as React from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PerformanceCyclesTab } from "@/components/workspace/performance/performance-cycles-tab";
import { PerformanceDistributionTab } from "@/components/workspace/performance/performance-distribution-tab";
import { PerformanceGoalsTab } from "@/components/workspace/performance/performance-goals-tab";
import { usePerformanceWorkspace } from "@/components/workspace/performance/use-performance-workspace";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export type PerformanceAdminTab = "cycles" | "goals" | "distribution";

export interface PerformanceNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function PerformanceFeedbackBanner({
  notice,
}: {
  readonly notice: PerformanceNoticePayload | null;
}) {
  return (
    <div aria-live="polite" role="status">
      {notice && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border p-4 text-xs leading-relaxed font-medium",
            notice.tone === "error"
              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
              : notice.tone === "success"
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-border bg-surface-subtle text-foreground"
          )}
        >
          {notice.tone === "error" ? (
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            {notice.code && (
              <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                {notice.code}
              </span>
            )}
            <p>{notice.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * `/performance` HR Performance & Calibration workspace for `ORG_OWNER` and
 * `PEOPLE_ADMIN` (Global & OU-Scoped HRBP).
 */
export function PerformanceAdminPanel() {
  const { activeMember } = useWorkspaceState();
  const {
    state,
    selectedCycleId,
    loading,
    error,
    busy,
    selectCycle,
    refresh,
    createCycle,
    advanceCycleStatus,
    createGoal,
    updateGoal,
    deleteGoal,
    calibrateReview,
  } = usePerformanceWorkspace("hr");

  const [activeTab, setActiveTab] =
    React.useState<PerformanceAdminTab>("cycles");
  const [notice, setNotice] = React.useState<PerformanceNoticePayload | null>(
    null
  );

  const selectedCycle = React.useMemo(
    () =>
      (state?.cycles ?? []).find((c) => c.pcyId === selectedCycleId) ?? null,
    [selectedCycleId, state?.cycles]
  );

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="performance-admin-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.isOuScopedHr
                    ? "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                    : "border-primary/30 bg-primary-subtle text-primary"
                )}
              >
                <Target className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOuScopedHr
                    ? `Performance · Assigned OU (${activeMember.primaryOuName})`
                    : "Performance · Global Scope"}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {activeMember.emp_legal_full_name} · AAL2 Required
              </Badge>
            </div>

            <h1
              id="performance-admin-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Performance &amp; OKR Calibration
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {activeMember.isOuScopedHr
                ? `Manage weighted OKRs, calibration locks, and calibration exports inside ${activeMember.primaryOuPath}. Org-wide cycle creation and Finance reviews remain restricted.`
                : "Run annual and mid-year OKR cycles, verify 100% goal weights, lock calibrated ratings under anti-self-approval controls, and archive RA 8792 review certificates."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/70 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>
                {activeMember.isOuScopedHr
                  ? `OU Scope (${activeMember.primaryOuPath})`
                  : "Global HR Scope (/)"}
              </span>
            </Badge>
            <Button
              type="button"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void refresh()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs font-medium text-status-overbreak-fg"
        >
          {error}
        </div>
      )}

      <PerformanceFeedbackBanner notice={notice} />

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "cycles" ||
            value === "goals" ||
            value === "distribution"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="cycles"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Target className="size-4 shrink-0" aria-hidden="true" />
            <span>Cycles &amp; Calibration</span>
          </TabsTrigger>
          <TabsTrigger
            value="goals"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ListChecks className="size-4 shrink-0" aria-hidden="true" />
            <span>OKRs &amp; KPIs ({state?.goals.length ?? 0})</span>
          </TabsTrigger>
          <TabsTrigger
            value="distribution"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <BarChart3 className="size-4 shrink-0" aria-hidden="true" />
            <span>Distribution &amp; Export</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="cycles" className="space-y-6">
          <PerformanceCyclesTab
            state={state}
            selectedCycle={selectedCycle}
            loading={loading}
            busy={busy}
            onSelectCycle={selectCycle}
            onCreateCycle={createCycle}
            onAdvanceCycle={advanceCycleStatus}
            onCalibrateReview={calibrateReview}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="goals" className="space-y-6">
          <PerformanceGoalsTab
            state={state}
            selectedCycle={selectedCycle}
            loading={loading}
            busy={busy}
            onCreateGoal={createGoal}
            onUpdateGoal={updateGoal}
            onDeleteGoal={deleteGoal}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="distribution" className="space-y-6">
          <PerformanceDistributionTab
            state={state}
            selectedCycle={selectedCycle}
            loading={loading}
            onNotify={setNotice}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
