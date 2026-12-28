"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  GitBranch,
  HeartPulse,
  ShieldCheck,
  Target,
  UserMinus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HandbookRagSheet } from "@/components/workspace/ai/handbook-rag-sheet";
import { TeamLeaveApprovalsTab } from "@/components/workspace/team/team-leave-approvals-tab";
import { TeamOffboardingTab } from "@/components/workspace/team/team-offboarding-tab";
import { TeamPerformanceTab } from "@/components/workspace/team/team-performance-tab";
import {
  TeamPresenceDtrTab,
  type TeamFloorNoticePayload,
} from "@/components/workspace/team/team-presence-dtr-tab";
import { TeamProbationTab } from "@/components/workspace/team/team-probation-tab";
import { TeamReadinessPemeTab } from "@/components/workspace/team/team-readiness-peme-tab";
import { TeamShiftSchedulerTab } from "@/components/workspace/team/team-shift-scheduler-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import { isEmployeeInActorTeamScope } from "@/lib/workspace/team-access";

type TeamFloorTab =
  | "presence"
  | "leave"
  | "scheduler"
  | "readiness"
  | "probation"
  | "performance"
  | "offboarding";

function TeamFeedbackBanner({
  notice,
}: {
  readonly notice: TeamFloorNoticePayload | null;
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
 * `/team` Operational Floor for `PEOPLE_MANAGER` (Reporting-Tree Scoped) and
 * `ORG_OWNER` (Global Preview). Organizes Live Presence & DTR Exceptions,
 * Guardrailed Shift & Break Scheduling, Non-SPI Onboarding Readiness & 403
 * PEME Wall, and Probation Recommendations across 4 accessible tabs.
 */
export function TeamFloorPanel() {
  const { activeMember, orgUnits, employees, dtrExceptions, probationPlans } =
    useWorkspaceState();
  const [activeTab, setActiveTab] = React.useState<TeamFloorTab>("presence");
  const [notice, setNotice] = React.useState<TeamFloorNoticePayload | null>(
    null
  );
  const [handbookOpen, setHandbookOpen] = React.useState(false);

  const pendingTeamExceptions = React.useMemo(
    () =>
      dtrExceptions.filter(
        (exc) =>
          exc.exc_status === "PENDING" &&
          isEmployeeInActorTeamScope(
            activeMember,
            exc.exc_emp_id,
            employees,
            orgUnits,
            { includeSelf: true }
          )
      ).length,
    [activeMember, dtrExceptions, employees, orgUnits]
  );

  const scopedProbationCount = React.useMemo(
    () =>
      probationPlans.filter((plan) =>
        isEmployeeInActorTeamScope(
          activeMember,
          plan.ppl_emp_id,
          employees,
          orgUnits,
          { includeSelf: false }
        )
      ).length,
    [activeMember, employees, orgUnits, probationPlans]
  );

  return (
    <div className="space-y-6">
      {/* Calm Header & Active Scope Metadata */}
      <section
        aria-labelledby="team-floor-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.teamScopeMode === "GLOBAL_PREVIEW" ||
                    activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                    ? "border-primary/30 bg-primary-subtle text-primary"
                    : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                )}
              >
                <GitBranch className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.teamScopeMode === "GLOBAL_PREVIEW"
                    ? `Team Floor · Global Preview (${activeMember.grp_code})`
                    : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                      ? `Team Floor · Assigned OU Preview (${activeMember.primaryOuName})`
                      : "Team Floor · PEOPLE_MANAGER"}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {activeMember.emp_legal_full_name} · Rank{" "}
                {activeMember.grp_privilege_rank}
              </Badge>
            </div>

            <h1
              id="team-floor-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Team Floor Operations
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {activeMember.teamScopeMode === "GLOBAL_PREVIEW"
                ? "Global preview across all active reporting lines. Switch to Scoped HRBP or Rafael Mendoza (PEOPLE_MANAGER) in the topbar to verify strict OU and reporting-tree isolation."
                : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                  ? `Assigned organization unit preview (${activeMember.primaryOuPath} + child units). Finance & Executive staff remain strictly hidden while Sec. 7 shortened meal exceptions work inside authorized units.`
                  : "Reporting-tree supervision for live team breaks, DTR exceptions, guardrailed shift schedules, non-SPI Day-1 readiness, and probation recommendations."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:max-w-sm lg:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setHandbookOpen(true)}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <BookOpen className="size-4" aria-hidden="true" />
              <span>Ask Handbook</span>
            </Button>
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/70 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>
                {activeMember.teamScopeMode === "GLOBAL_PREVIEW"
                  ? `Global Scope (${activeMember.primaryOuPath})`
                  : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
                    ? `OU Scope (${activeMember.primaryOuPath})`
                    : `${activeMember.reportingTreeEmpIds.length} Reports (${activeMember.directReportEmpIds.length}D / ${activeMember.indirectReportEmpIds.length}I)`}
              </span>
            </Badge>
          </div>
        </div>
      </section>

      {/* Global Live Status Announcement Banner */}
      <TeamFeedbackBanner notice={notice} />

      {/* 5 Accessible Operational Sections */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "presence" ||
            value === "leave" ||
            value === "scheduler" ||
            value === "readiness" ||
            value === "probation" ||
            value === "performance" ||
            value === "offboarding"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <TabsTrigger
            value="presence"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Activity className="size-4" aria-hidden="true" />
            <span>Presence &amp; DTR ({pendingTeamExceptions})</span>
          </TabsTrigger>
          <TabsTrigger
            value="leave"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <CalendarDays className="size-4" aria-hidden="true" />
            <span>Leave Approvals</span>
          </TabsTrigger>
          <TabsTrigger
            value="scheduler"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <CalendarClock className="size-4" aria-hidden="true" />
            <span>Shift &amp; Break Scheduler</span>
          </TabsTrigger>
          <TabsTrigger
            value="readiness"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <HeartPulse className="size-4" aria-hidden="true" />
            <span>Readiness &amp; PEME Wall</span>
          </TabsTrigger>
          <TabsTrigger
            value="probation"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ClipboardCheck className="size-4" aria-hidden="true" />
            <span>Probation ({scopedProbationCount})</span>
          </TabsTrigger>
          <TabsTrigger
            value="performance"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Target className="size-4" aria-hidden="true" />
            <span>Performance</span>
          </TabsTrigger>
          <TabsTrigger
            value="offboarding"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <UserMinus className="size-4" aria-hidden="true" />
            <span>Offboarding</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="presence" className="space-y-6">
          <TeamPresenceDtrTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="leave" className="space-y-6">
          <TeamLeaveApprovalsTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="scheduler" className="space-y-6">
          <TeamShiftSchedulerTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="readiness" className="space-y-6">
          <TeamReadinessPemeTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="probation" className="space-y-6">
          <TeamProbationTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="performance" className="space-y-6">
          <TeamPerformanceTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="offboarding" className="space-y-6">
          <TeamOffboardingTab onNotify={setNotice} />
        </TabsContent>
      </Tabs>

      <HandbookRagSheet open={handbookOpen} onOpenChange={setHandbookOpen} />
    </div>
  );
}
