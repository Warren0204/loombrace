"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Coffee,
  FileCheck2,
  FileUp,
  Laptop,
  Lock,
  Radio,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Terminal,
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
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  WORKFLOW_WALKTHROUGH,
  type PresenceStatus,
  type WorkflowStageId,
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

type PresenceFilter = "all" | PresenceStatus;

const STAGE_IDS: readonly WorkflowStageId[] = WORKFLOW_WALKTHROUGH.stages.map(
  (stage) => stage.id
);

function isWorkflowStageId(value: unknown): value is WorkflowStageId {
  return (
    typeof value === "string" &&
    STAGE_IDS.includes(value as WorkflowStageId)
  );
}

const PRESENCE_META: Record<
  PresenceStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly dotClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  working: {
    label: "Working",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    dotClass: "bg-status-working-dot",
    Icon: CheckCircle2,
  },
  on_break: {
    label: "On Break",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    dotClass: "bg-status-break-dot",
    Icon: Coffee,
  },
  overbreak: {
    label: "Overbreak",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    dotClass: "bg-status-overbreak-dot",
    Icon: AlertTriangle,
  },
};

export function WorkflowDemo() {
  const [activeStage, setActiveStage] =
    React.useState<WorkflowStageId>("preboard-upload");
  const [statutoryReviewed, setStatutoryReviewed] = React.useState(false);
  const [legalHoldEnabled, setLegalHoldEnabled] = React.useState(
    WORKFLOW_WALKTHROUGH.hrVerifier.legalHoldDefault
  );
  const [completedItTaskIds, setCompletedItTaskIds] = React.useState<string[]>(
    () =>
      WORKFLOW_WALKTHROUGH.itTicket.tasks
        .slice(0, 3)
        .map((task) => task.id)
  );
  const [presenceFilter, setPresenceFilter] =
    React.useState<PresenceFilter>("all");
  const [liveAnnouncement, setLiveAnnouncement] = React.useState(
    WORKFLOW_WALKTHROUGH.stages[0].announcementText
  );

  const activeStageIndex = WORKFLOW_WALKTHROUGH.stages.findIndex(
    (stage) => stage.id === activeStage
  );
  const currentStage =
    WORKFLOW_WALKTHROUGH.stages[activeStageIndex] ??
    WORKFLOW_WALKTHROUGH.stages[0];

  const handleSelectStage = React.useCallback((nextStageId: WorkflowStageId) => {
    setActiveStage(nextStageId);
    const matched = WORKFLOW_WALKTHROUGH.stages.find(
      (stage) => stage.id === nextStageId
    );
    if (matched) {
      setLiveAnnouncement(matched.announcementText);
    }
  }, []);

  const handleStep = React.useCallback(
    (delta: -1 | 1) => {
      const nextIndex = activeStageIndex + delta;
      if (nextIndex < 0 || nextIndex >= WORKFLOW_WALKTHROUGH.stages.length) {
        return;
      }
      const nextStage = WORKFLOW_WALKTHROUGH.stages[nextIndex];
      if (nextStage) {
        handleSelectStage(nextStage.id);
      }
    },
    [activeStageIndex, handleSelectStage]
  );

  const handleToggleStatutory = () => {
    setStatutoryReviewed((prev) => {
      const next = !prev;
      setLiveAnnouncement(
        next
          ? "Statutory Numbers Sheet marked pre-checked and queued for HR 201 verification."
          : "Statutory Numbers Sheet returned to pending HR audit state."
      );
      return next;
    });
  };

  const handleToggleLegalHold = () => {
    setLegalHoldEnabled((prev) => {
      const next = !prev;
      setLiveAnnouncement(
        next
          ? `Legal Hold enabled on dossier ${WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}. All 3y, 4y, 5y, and 20y purge timers paused.`
          : `Legal Hold released on dossier ${WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}. Standard 4-tier statutory retention clocks active.`
      );
      return next;
    });
  };

  const handleToggleItTask = (taskId: string, taskLabel: string) => {
    setCompletedItTaskIds((prev) => {
      const exists = prev.includes(taskId);
      const next = exists
        ? prev.filter((id) => id !== taskId)
        : [...prev, taskId];
      setLiveAnnouncement(
        exists
          ? `IT provisioning task reopened: ${taskLabel}. ${next.length} of ${WORKFLOW_WALKTHROUGH.itTicket.tasks.length} tasks verified.`
          : `IT provisioning task verified: ${taskLabel}. ${next.length} of ${WORKFLOW_WALKTHROUGH.itTicket.tasks.length} tasks verified.`
      );
      return next;
    });
  };

  const presenceCounts = React.useMemo(() => {
    const records = WORKFLOW_WALKTHROUGH.liveShift.records;
    return {
      all: records.length,
      working: records.filter((r) => r.status === "working").length,
      on_break: records.filter((r) => r.status === "on_break").length,
      overbreak: records.filter((r) => r.status === "overbreak").length,
    };
  }, []);

  const filteredPresenceRecords = React.useMemo(() => {
    if (presenceFilter === "all") {
      return WORKFLOW_WALKTHROUGH.liveShift.records;
    }
    return WORKFLOW_WALKTHROUGH.liveShift.records.filter(
      (record) => record.status === presenceFilter
    );
  }, [presenceFilter]);

  const handlePresenceFilter = (filter: PresenceFilter) => {
    setPresenceFilter(filter);
    const matchingCount =
      filter === "all" ? presenceCounts.all : presenceCounts[filter];
    const label =
      filter === "all"
        ? "All agents"
        : PRESENCE_META[filter].label;
    setLiveAnnouncement(
      `Shift presence filter set to ${label}: showing ${matchingCount} of ${presenceCounts.all} mock agents.`
    );
  };

  return (
    <Card className="border border-border bg-card shadow-sm ring-0">
      <CardHeader className="border-b border-border bg-surface-subtle/60 px-5 py-4 sm:px-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo"
              >
                60-Second Interactive Walkthrough
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">
                {WORKFLOW_WALKTHROUGH.tenantLabel}
              </span>
            </div>
            <CardTitle className="text-lg font-semibold text-foreground sm:text-xl">
              {currentStage.title}
            </CardTitle>
            <CardDescription className="text-sm leading-relaxed text-muted-foreground">
              {currentStage.summary}
            </CardDescription>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 font-mono text-xs font-semibold text-foreground">
              <Clock className="size-3.5 text-brand-teal" aria-hidden="true" />
              <span>
                Stage {currentStage.stepNumber} / {WORKFLOW_WALKTHROUGH.stages.length} ·{" "}
                {currentStage.elapsedWindow}
              </span>
            </span>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 p-5 sm:p-6">
        <Tabs
          value={activeStage}
          onValueChange={(value) => {
            if (isWorkflowStageId(value)) {
              handleSelectStage(value);
            }
          }}
          className="gap-5"
        >
          {/* WCAG 2.5.7 & 2.5.8: Pure keyboard/button Tabs, >= 44px height, zero drag-and-drop */}
          <TabsList
            aria-label="Four onboarding to live shift workflow stages"
            className="grid h-auto w-full grid-cols-1 gap-2 rounded-xl border border-border bg-surface-subtle p-1.5 sm:grid-cols-2 lg:grid-cols-4"
          >
            {WORKFLOW_WALKTHROUGH.stages.map((stage) => {
              const isCurrent = stage.id === activeStage;
              return (
                <TabsTrigger
                  key={stage.id}
                  value={stage.id}
                  className={cn(
                    "min-h-14 flex-col items-start justify-center gap-0.5 rounded-lg border px-3.5 py-2.5 text-left whitespace-normal transition-colors",
                    isCurrent
                      ? "border-brand-indigo bg-card text-foreground shadow-xs"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-card/70 hover:text-foreground"
                  )}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-xs font-mono">
                    <span
                      className={cn(
                        "font-semibold",
                        isCurrent ? "text-brand-indigo" : "text-muted-foreground"
                      )}
                    >
                      0{stage.stepNumber}
                    </span>
                    <span className="text-muted-foreground">{stage.elapsedWindow}</span>
                  </span>
                  <span className="text-sm font-semibold text-foreground">
                    {stage.shortLabel}
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* Accessible live status announcer (WCAG 4.1.3) */}
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="flex items-start gap-2.5 rounded-lg border border-border bg-background px-3.5 py-2.5 text-xs text-foreground"
          >
            <Radio
              className="mt-0.5 size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <p className="leading-relaxed">
              <span className="font-semibold text-foreground">Workflow state: </span>
              <span className="text-muted-foreground">{liveAnnouncement}</span>
            </p>
          </div>

          {/* STAGE 1: Pre-Board Upload */}
          <TabsContent value="preboard-upload" className="space-y-4">
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Incoming Candidate Packet (Synthetic Fixture)
                </p>
                <p className="text-base font-semibold text-foreground">
                  {WORKFLOW_WALKTHROUGH.candidate.name}{" "}
                  <span className="font-mono text-xs font-medium text-muted-foreground">
                    ({WORKFLOW_WALKTHROUGH.candidate.employeeCode})
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.candidate.roleTitle} ·{" "}
                  {WORKFLOW_WALKTHROUGH.candidate.siteLabel} · Start{" "}
                  {WORKFLOW_WALKTHROUGH.candidate.startDate}
                </p>
              </div>
              <Button
                type="button"
                variant={statutoryReviewed ? "secondary" : "outline"}
                aria-pressed={statutoryReviewed}
                onClick={handleToggleStatutory}
                className="min-h-11 min-w-11 shrink-0 gap-2 border-border-strong px-4 text-xs font-semibold"
              >
                <FileUp className="size-4 text-brand-indigo" aria-hidden="true" />
                <span>
                  {statutoryReviewed
                    ? "Statutory Sheet Pre-Checked"
                    : "Mark Statutory Sheet Ready"}
                </span>
              </Button>
            </div>

            <ul className="space-y-2.5" aria-label="Candidate uploaded pre-boarding items">
              {WORKFLOW_WALKTHROUGH.preboardDocuments.map((doc) => {
                const isStatutoryDoc = doc.id === "doc-statutory";
                const resolvedStatus =
                  isStatutoryDoc && statutoryReviewed
                    ? "Pre-Checked · Queued for HR"
                    : doc.statusLabel;

                return (
                  <li
                    key={doc.id}
                    className={cn(
                      "flex flex-col gap-2 rounded-xl border p-4 sm:flex-row sm:items-start sm:justify-between",
                      doc.isolatedVault
                        ? "border-brand-teal/40 bg-brand-teal-subtle/60"
                        : "border-border bg-card"
                    )}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {doc.isolatedVault ? (
                          <Lock
                            className="size-4 shrink-0 text-brand-teal"
                            aria-hidden="true"
                          />
                        ) : (
                          <FileCheck2
                            className="size-4 shrink-0 text-brand-indigo"
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-sm font-semibold text-foreground">
                          {doc.label}
                        </span>
                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {doc.maskedRef}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {doc.policyNote}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                        doc.isolatedVault
                          ? "border-brand-teal/40 bg-card text-accent-foreground"
                          : "border-status-working-border bg-status-working-bg text-status-working-fg"
                      )}
                    >
                      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{resolvedStatus}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </TabsContent>

          {/* STAGE 2: HR 201 Verify */}
          <TabsContent value="hr-201-verify" className="space-y-4">
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Dossier Audit · {WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}
                </p>
                <p className="text-sm font-semibold text-foreground">
                  Reviewer: {WORKFLOW_WALKTHROUGH.hrVerifier.name}
                </p>
                <p className="font-mono text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.hrVerifier.title}
                </p>
              </div>

              <Button
                type="button"
                variant={legalHoldEnabled ? "default" : "outline"}
                aria-pressed={legalHoldEnabled}
                onClick={handleToggleLegalHold}
                className={cn(
                  "min-h-11 min-w-11 shrink-0 gap-2 px-4 text-xs font-semibold",
                  legalHoldEnabled
                    ? "bg-status-overbreak-fg text-white hover:bg-status-overbreak-fg/90"
                    : "border-border-strong text-foreground"
                )}
              >
                <Scale className="size-4" aria-hidden="true" />
                <span>
                  {legalHoldEnabled
                    ? "Legal Hold Active (Purge Paused)"
                    : "Simulate Legal Hold Lock"}
                </span>
              </Button>
            </div>

            <div className="overflow-hidden rounded-xl border border-border">
              <ul className="divide-y divide-border" aria-label="HR 201 verification checklist">
                {WORKFLOW_WALKTHROUGH.verificationChecks.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-2.5 bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">
                        {item.label}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono font-semibold text-foreground">
                          {item.retentionTier.toUpperCase()}
                        </span>
                        <span className="text-muted-foreground">
                          {legalHoldEnabled
                            ? `${item.retentionSummary} · Purge clock frozen by Legal Hold`
                            : item.retentionSummary}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold",
                          item.executionTrack === "sc_enf_handoff"
                            ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                            : item.executionTrack === "peme_isolated"
                              ? "border-brand-teal/40 bg-brand-teal-subtle text-accent-foreground"
                              : "border-brand-indigo/30 bg-primary-subtle text-brand-indigo"
                        )}
                      >
                        {item.executionTrack === "peme_isolated" ? (
                          <Lock className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{item.executionBadge}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-1 text-xs font-semibold text-status-working-fg">
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        <span>{item.statusLabel}</span>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </TabsContent>

          {/* STAGE 3: Auto IT Ticket */}
          <TabsContent value="auto-it-ticket" className="space-y-4">
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-primary-subtle px-2 py-0.5 font-mono text-xs font-semibold text-brand-indigo">
                    {WORKFLOW_WALKTHROUGH.itTicket.ticketId}
                  </span>
                  <span className="text-xs font-medium text-muted-foreground">
                    {WORKFLOW_WALKTHROUGH.itTicket.triggerEvent}
                  </span>
                </div>
                <p className="text-sm font-semibold text-foreground">
                  Assignee: {WORKFLOW_WALKTHROUGH.itTicket.assigneeName} (
                  {WORKFLOW_WALKTHROUGH.itTicket.assigneeRole})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 text-xs font-semibold text-status-working-fg">
                  <Laptop className="size-3.5" aria-hidden="true" />
                  <span>
                    {completedItTaskIds.length} /{" "}
                    {WORKFLOW_WALKTHROUGH.itTicket.tasks.length} Ready
                  </span>
                </span>
                <span className="rounded-md border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.itTicket.slaBadge}
                </span>
              </div>
            </div>

            <ul className="space-y-2.5" aria-label="Automated IT provisioning checklist">
              {WORKFLOW_WALKTHROUGH.itTicket.tasks.map((task) => {
                const isDone = completedItTaskIds.includes(task.id);
                return (
                  <li
                    key={task.id}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">
                        {task.taskLabel}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono font-medium text-foreground">
                          {task.assetTag}
                        </span>
                        <span>Owner: {task.ownerGroup}</span>
                        <span>SLA: {task.slaTarget}</span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant={isDone ? "secondary" : "outline"}
                      aria-pressed={isDone}
                      onClick={() => handleToggleItTask(task.id, task.taskLabel)}
                      className={cn(
                        "min-h-11 min-w-11 shrink-0 gap-1.5 px-3.5 text-xs font-semibold",
                        isDone
                          ? "border border-status-working-border bg-status-working-bg text-status-working-fg hover:bg-status-working-bg/80"
                          : "border-border-strong text-foreground"
                      )}
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      <span>{isDone ? task.statusLabel : "Mark Provisioned"}</span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </TabsContent>

          {/* STAGE 4: Shift & Live Break Presence */}
          <TabsContent value="shift-live-presence" className="space-y-4">
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {WORKFLOW_WALKTHROUGH.liveShift.shiftName}
                </p>
                <p className="text-xs text-muted-foreground">
                  {WORKFLOW_WALKTHROUGH.liveShift.windowLabel} ·{" "}
                  {WORKFLOW_WALKTHROUGH.liveShift.breakAllowanceSummary}
                </p>
              </div>

              <div
                role="group"
                aria-label="Filter shift roster by presence status"
                className="flex flex-wrap gap-2"
              >
                {(
                  [
                    { key: "all", label: `All (${presenceCounts.all})` },
                    { key: "working", label: `Working (${presenceCounts.working})` },
                    { key: "on_break", label: `On Break (${presenceCounts.on_break})` },
                    { key: "overbreak", label: `Overbreak (${presenceCounts.overbreak})` },
                  ] as const
                ).map((item) => {
                  const selected = presenceFilter === item.key;
                  return (
                    <Button
                      key={item.key}
                      type="button"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => handlePresenceFilter(item.key)}
                      className={cn(
                        "min-h-11 min-w-11 px-3 text-xs font-semibold",
                        !selected && "border-border-strong text-foreground"
                      )}
                    >
                      {item.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <ul className="space-y-2.5" aria-label="Live shift presence roster">
              {filteredPresenceRecords.map((record) => {
                const statusMeta = PRESENCE_META[record.status];
                const StatusIcon = statusMeta.Icon;

                return (
                  <li
                    key={record.id}
                    className={cn(
                      "flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between",
                      record.status === "overbreak"
                        ? "border-status-overbreak-border bg-status-overbreak-bg/40"
                        : "border-border bg-card"
                    )}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {record.name}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {record.employeeCode}
                        </span>
                        <span className="rounded bg-surface-subtle px-2 py-0.5 text-xs text-muted-foreground">
                          {record.pod}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {record.roleTitle} · {record.policyNote}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {record.elapsedLabel}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
                          statusMeta.badgeClass
                        )}
                      >
                        <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />
                        <span>{statusMeta.label}</span>
                      </span>
                      {record.alertCode && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-status-overbreak-border bg-card px-2 py-1 font-mono text-[11px] font-semibold text-status-overbreak-fg">
                          <ShieldAlert className="size-3" aria-hidden="true" />
                          <span>{record.alertCode}</span>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </TabsContent>
        </Tabs>

        <Separator />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
            <Terminal className="size-4 shrink-0 text-brand-indigo" aria-hidden="true" />
            <span>{currentStage.auditEvent}</span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={activeStageIndex <= 0}
              onClick={() => handleStep(-1)}
              className="min-h-11 min-w-11 gap-1.5 border-border-strong px-4 text-sm font-medium"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Previous Stage</span>
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={activeStageIndex >= WORKFLOW_WALKTHROUGH.stages.length - 1}
              onClick={() => handleStep(1)}
              className="min-h-11 min-w-11 gap-1.5 px-4 text-sm font-semibold"
            >
              <span>Next Stage</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
