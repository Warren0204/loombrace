"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  FileCheck2,
  FileUp,
  Laptop,
  Lock,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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

const STAGE_ICONS: Record<
  WorkflowStageId,
  React.ComponentType<{ className?: string }>
> = {
  "preboard-upload": FileUp,
  "hr-201-verify": ShieldCheck,
  "auto-it-ticket": Laptop,
  "shift-live-presence": Clock,
};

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
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  working: {
    label: "Working",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  on_break: {
    label: "On Break",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Coffee,
  },
  overbreak: {
    label: "Overbreak",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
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
          ? "Statutory Numbers Sheet marked ready and queued for HR 201 verification."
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
          ? `Legal Hold enabled on dossier ${WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}. All retention purge clocks paused.`
          : `Legal Hold released on dossier ${WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}. Standard 4-tier retention clocks active.`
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
          ? `IT provisioning task reopened: ${taskLabel}. ${next.length} of ${WORKFLOW_WALKTHROUGH.itTicket.tasks.length} ready.`
          : `IT provisioning task marked ready: ${taskLabel}. ${next.length} of ${WORKFLOW_WALKTHROUGH.itTicket.tasks.length} ready.`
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
      filter === "all" ? "All agents" : PRESENCE_META[filter].label;
    setLiveAnnouncement(
      `Shift presence filter set to ${label}: showing ${matchingCount} of ${presenceCounts.all} team members.`
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-xs">
      <Tabs
        value={activeStage}
        onValueChange={(value) => {
          if (isWorkflowStageId(value)) {
            handleSelectStage(value);
          }
        }}
        className="gap-0"
      >
        {/* Clean Step Tabs Header (WCAG 2.5.7 & 2.5.8: keyboard Tabs, >= 44px, zero drag) */}
        <div className="border-b border-border/60 bg-muted/40 p-2 sm:p-3">
          <TabsList
            aria-label="Four onboarding to live shift workflow stages"
            className="grid h-auto w-full grid-cols-1 gap-1.5 bg-transparent p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {WORKFLOW_WALKTHROUGH.stages.map((stage) => {
              const isCurrent = stage.id === activeStage;
              const StageIcon = STAGE_ICONS[stage.id];
              return (
                <TabsTrigger
                  key={stage.id}
                  value={stage.id}
                  className={cn(
                    "min-h-12 justify-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-left whitespace-normal transition-colors",
                    isCurrent
                      ? "border-border bg-card text-foreground shadow-xs"
                      : "border-transparent bg-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                  )}
                >
                  <StageIcon
                    className={cn(
                      "size-4 shrink-0",
                      isCurrent ? "text-brand-indigo" : "text-muted-foreground"
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate text-sm font-semibold">
                    {stage.shortLabel}
                  </span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        {/* Airy 2-Column Stage Body */}
        <div className="grid grid-cols-1 gap-8 p-6 sm:p-8 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Plain-English "What Happens" + Crisp Outcomes */}
          <div className="space-y-6 lg:col-span-5">
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-brand-teal">
                What happens · {currentStage.ownerRole}
              </p>
              <h3 className="font-heading text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {currentStage.title}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {currentStage.summary}
              </p>
            </div>

            <ul
              className="space-y-3"
              aria-label={`Key outcomes for ${currentStage.shortLabel}`}
            >
              {currentStage.outcomes.map((outcome) => (
                <li
                  key={outcome}
                  className="flex items-start gap-2.5 text-sm leading-relaxed text-foreground"
                >
                  <Check
                    className="mt-0.5 size-4 shrink-0 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>{outcome}</span>
                </li>
              ))}
            </ul>

            <p className="border-t border-border/60 pt-4 font-mono text-xs text-muted-foreground">
              Audit trail: {currentStage.auditEvent}
            </p>
          </div>

          {/* Right Column: Focused Realistic UI Preview Card */}
          <div className="lg:col-span-7">
            {/* STAGE 1: Pre-Board Upload */}
            <TabsContent value="preboard-upload" className="mt-0">
              <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
                <div className="flex flex-col gap-3 border-b border-border/60 bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      {WORKFLOW_WALKTHROUGH.candidate.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {WORKFLOW_WALKTHROUGH.candidate.roleTitle} · Start{" "}
                      {WORKFLOW_WALKTHROUGH.candidate.startDate}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant={statutoryReviewed ? "secondary" : "default"}
                    aria-pressed={statutoryReviewed}
                    onClick={handleToggleStatutory}
                    className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg px-4 text-xs font-semibold"
                  >
                    <FileCheck2 className="size-4" aria-hidden="true" />
                    <span>
                      {statutoryReviewed
                        ? "Statutory Sheet Ready"
                        : "Mark Statutory Ready"}
                    </span>
                  </Button>
                </div>

                <ul
                  className="divide-y divide-border/50 bg-card"
                  aria-label="Candidate uploaded pre-boarding items"
                >
                  {WORKFLOW_WALKTHROUGH.preboardDocuments.map((doc) => {
                    const isStatutoryDoc = doc.id === "doc-statutory";
                    const resolvedStatus =
                      isStatutoryDoc && statutoryReviewed
                        ? "Pre-Checked"
                        : doc.isolatedVault
                          ? "Clinic Sealed"
                          : doc.statusLabel;

                    return (
                      <li
                        key={doc.id}
                        className={cn(
                          "flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between",
                          doc.isolatedVault && "bg-brand-teal-subtle/40"
                        )}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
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
                            <span className="truncate text-sm font-medium text-foreground">
                              {doc.label}
                            </span>
                          </div>
                          <p className="pl-6 text-xs text-muted-foreground">
                            {doc.policyNote}
                          </p>
                        </div>

                        <span
                          className={cn(
                            "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            doc.isolatedVault
                              ? "border-brand-teal/40 bg-card text-accent-foreground"
                              : "border-status-working-border bg-status-working-bg text-status-working-fg"
                          )}
                        >
                          <CheckCircle2
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{resolvedStatus}</span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </TabsContent>

            {/* STAGE 2: HR 201 Verify */}
            <TabsContent value="hr-201-verify" className="mt-0">
              <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
                <div className="flex flex-col gap-3 border-b border-border/60 bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      Dossier {WORKFLOW_WALKTHROUGH.hrVerifier.dossierId}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Reviewer: {WORKFLOW_WALKTHROUGH.hrVerifier.name}
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant={legalHoldEnabled ? "default" : "outline"}
                    aria-pressed={legalHoldEnabled}
                    onClick={handleToggleLegalHold}
                    className={cn(
                      "min-h-11 min-w-11 shrink-0 gap-2 rounded-lg px-4 text-xs font-semibold",
                      legalHoldEnabled
                        ? "bg-status-overbreak-fg text-white hover:bg-status-overbreak-fg/90"
                        : "border-border-strong bg-card text-foreground"
                    )}
                  >
                    <Scale className="size-4" aria-hidden="true" />
                    <span>
                      {legalHoldEnabled
                        ? "Legal Hold Active"
                        : "Simulate Legal Hold"}
                    </span>
                  </Button>
                </div>

                <ul
                  className="divide-y divide-border/50 bg-card"
                  aria-label="HR 201 verification checklist"
                >
                  {WORKFLOW_WALKTHROUGH.verificationChecks.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm font-medium text-foreground">
                          {item.label}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {legalHoldEnabled
                            ? `${item.retentionSummary} · Disposal frozen`
                            : item.retentionSummary}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {item.executionTrack === "sc_enf_handoff" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 text-xs font-semibold text-status-break-fg">
                            <Lock className="size-3" aria-hidden="true" />
                            <span>ENF Handoff</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                            <CheckCircle2
                              className="size-3"
                              aria-hidden="true"
                            />
                            <span>{item.statusLabel}</span>
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </TabsContent>

            {/* STAGE 3: Auto IT Ticket */}
            <TabsContent value="auto-it-ticket" className="mt-0">
              <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
                <div className="flex flex-col gap-2 border-b border-border/60 bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      {WORKFLOW_WALKTHROUGH.itTicket.ticketId} ·{" "}
                      {WORKFLOW_WALKTHROUGH.itTicket.assigneeName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {WORKFLOW_WALKTHROUGH.itTicket.slaBadge}
                    </p>
                  </div>
                  <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 text-xs font-semibold text-status-working-fg tabular-nums">
                    <Laptop className="size-3.5" aria-hidden="true" />
                    <span>
                      {completedItTaskIds.length} /{" "}
                      {WORKFLOW_WALKTHROUGH.itTicket.tasks.length} Ready
                    </span>
                  </span>
                </div>

                <ul
                  className="divide-y divide-border/50 bg-card"
                  aria-label="Automated IT provisioning checklist"
                >
                  {WORKFLOW_WALKTHROUGH.itTicket.tasks.map((task) => {
                    const isDone = completedItTaskIds.includes(task.id);
                    return (
                      <li
                        key={task.id}
                        className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-foreground">
                            {task.taskLabel}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {task.ownerGroup} ·{" "}
                            <span className="font-mono">{task.assetTag}</span> ·
                            SLA {task.slaTarget}
                          </p>
                        </div>

                        <Button
                          type="button"
                          variant={isDone ? "secondary" : "outline"}
                          aria-pressed={isDone}
                          onClick={() =>
                            handleToggleItTask(task.id, task.taskLabel)
                          }
                          className={cn(
                            "min-h-11 min-w-11 shrink-0 gap-1.5 rounded-lg px-3.5 text-xs font-semibold",
                            isDone
                              ? "border border-status-working-border bg-status-working-bg text-status-working-fg hover:bg-status-working-bg/80"
                              : "border-border-strong bg-card text-foreground"
                          )}
                        >
                          <CheckCircle2 className="size-4" aria-hidden="true" />
                          <span>{isDone ? task.statusLabel : "Mark Ready"}</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </TabsContent>

            {/* STAGE 4: Shift & Live Break Presence */}
            <TabsContent value="shift-live-presence" className="mt-0">
              <div className="overflow-hidden rounded-xl border border-border/70 bg-background">
                <div className="flex flex-col gap-3 border-b border-border/60 bg-muted/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-foreground">
                      {WORKFLOW_WALKTHROUGH.liveShift.shiftName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      22:00–07:00 PHT · 2 × 15m paid breaks + 60m meal
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label="Filter shift roster by presence status"
                    className="flex flex-wrap gap-1.5"
                  >
                    {(
                      [
                        { key: "all", label: `All (${presenceCounts.all})` },
                        {
                          key: "working",
                          label: `Working (${presenceCounts.working})`,
                        },
                        {
                          key: "on_break",
                          label: `Break (${presenceCounts.on_break})`,
                        },
                        {
                          key: "overbreak",
                          label: `Overbreak (${presenceCounts.overbreak})`,
                        },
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
                            "min-h-11 rounded-lg px-3 text-xs font-semibold",
                            !selected &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          {item.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <ul
                  className="divide-y divide-border/50 bg-card"
                  aria-label="Live shift presence roster"
                >
                  {filteredPresenceRecords.map((record) => {
                    const statusMeta = PRESENCE_META[record.status];
                    const StatusIcon = statusMeta.Icon;

                    return (
                      <li
                        key={record.id}
                        className={cn(
                          "flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between",
                          record.status === "overbreak" &&
                            "bg-status-overbreak-bg/30"
                        )}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-foreground">
                            {record.name}{" "}
                            <span className="font-normal text-muted-foreground">
                              · {record.pod}
                            </span>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {record.policyNote}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {record.elapsedLabel}
                          </span>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              statusMeta.badgeClass
                            )}
                          >
                            <StatusIcon
                              className="size-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{statusMeta.label}</span>
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </TabsContent>
          </div>
        </div>
      </Tabs>

      {/* Clean Footer: Accessible Live Status + Previous/Next Navigation */}
      <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/30 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="text-xs leading-relaxed text-muted-foreground"
        >
          {liveAnnouncement}
        </p>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={activeStageIndex <= 0}
            onClick={() => handleStep(-1)}
            className="min-h-11 min-w-11 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-sm font-medium text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Previous</span>
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={
              activeStageIndex >= WORKFLOW_WALKTHROUGH.stages.length - 1
            }
            onClick={() => handleStep(1)}
            className="min-h-11 min-w-11 gap-1.5 rounded-lg px-4 text-sm font-semibold"
          >
            <span>Next Stage</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
