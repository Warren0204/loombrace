"use client";

import * as React from "react";
import {
  AlertTriangle,
  BellRing,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  Layers,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnomalyDigestSheet } from "@/components/workspace/ai/anomaly-digest-sheet";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import { ProbationEscalationsTab } from "@/components/workspace/probation/probation-escalations-tab";
import { ProbationTemplatesTab } from "@/components/workspace/probation/probation-templates-tab";
import { ProbationTriageTab } from "@/components/workspace/probation/probation-triage-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { WORKSPACE_REFERENCE_DATE_ISO } from "@/lib/fixtures/workspace-hr-ops";
import { cn } from "@/lib/utils";
import { isOuWithinActorScope } from "@/lib/workspace/hr-ops";
import {
  buildProbationEscalationQueue,
  computeProbationTriageState,
} from "@/lib/workspace/probation-compliance";

export type ProbationOversightTab = "triage" | "templates" | "escalations";

export interface ProbationNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function ProbationFeedbackBanner({
  notice,
}: {
  readonly notice: ProbationNoticePayload | null;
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
 * `/probation` HR Probation Oversight workspace: OU-scoped 180-day statutory
 * triage, immutable Day-1 standards, Mariwasa bilateral extension enforcement,
 * cadence templates, and escalation outbox schedule.
 */
export function ProbationOversightPanel() {
  const {
    isLiveMode,
    liveSession,
    organization,
    aiEnabledScopes,
    activeMember,
    orgUnits,
    employees,
    probationPlans,
    probationMilestones,
    probationTemplates,
  } = useWorkspaceState();
  const [activeTab, setActiveTab] =
    React.useState<ProbationOversightTab>("triage");
  const [notice, setNotice] = React.useState<ProbationNoticePayload | null>(
    null
  );
  const [explainerOpen, setExplainerOpen] = React.useState(false);
  const [digestOpen, setDigestOpen] = React.useState(false);

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const anomalyDigestEnabled =
    isLiveMode &&
    (liveSession?.role.baseAccessLevel === "ORG_OWNER" ||
      liveSession?.role.baseAccessLevel === "PEOPLE_ADMIN") &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("ANOMALY_DIGEST");

  const scopedPlans = React.useMemo(
    () =>
      probationPlans.filter((plan) =>
        isOuWithinActorScope(activeMember, plan.ppl_ou_id, orgUnits)
      ),
    [activeMember, orgUnits, probationPlans]
  );

  const urgentCount = React.useMemo(
    () =>
      scopedPlans.filter((plan) => {
        const triage = computeProbationTriageState(
          plan,
          WORKSPACE_REFERENCE_DATE_ISO,
          probationMilestones
        );
        return triage.isAutoRegularizedRisk || triage.isDay150RedEscalation;
      }).length,
    [probationMilestones, scopedPlans]
  );

  const escalationQueueCount = React.useMemo(
    () =>
      buildProbationEscalationQueue({
        plans: probationPlans,
        milestones: probationMilestones,
        employees,
        orgUnits,
        actor: activeMember,
        referenceDateIso: WORKSPACE_REFERENCE_DATE_ISO,
      }).length,
    [activeMember, employees, orgUnits, probationMilestones, probationPlans]
  );

  return (
    <div className="space-y-6">
      {/* Calm Header & Active HR Scope Metadata */}
      <section
        aria-labelledby="probation-oversight-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.isGlobalScope
                    ? "border-primary/30 bg-primary-subtle text-primary"
                    : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                )}
              >
                <ClipboardCheck className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "Probation Oversight · ORG_OWNER (All OUs)"
                    : activeMember.isGlobalScope
                      ? "Probation Oversight · Global PEOPLE_ADMIN (All OUs)"
                      : `Probation Oversight · Scoped HRBP (${activeMember.primaryOuName})`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                Labor Code Art. 296 · 180-Day Cap
              </Badge>
            </div>

            <h1
              id="probation-oversight-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              HR Probation Oversight &amp; Statutory Triage
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Monitor probationary staff against the 180-day Philippine
              statutory ceiling, inspect cryptographically sealed Day-1
              regularization standards, commit written final outcomes with
              bilateral extension guards, and maintain standardized cadence
              templates.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:max-w-sm lg:justify-end">
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/70 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>
                {activeMember.isGlobalScope
                  ? "ALL OUs (/) · Templates Editable"
                  : `${activeMember.primaryOuPath} · Templates Read-Only`}
              </span>
            </Badge>
            {explainerEnabled && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setExplainerOpen(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
              >
                <BookOpenCheck className="size-4 text-primary" aria-hidden="true" />
                <span>Explain Guardrail</span>
              </Button>
            )}
            {anomalyDigestEnabled && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setDigestOpen(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
              >
                <FileSearch className="size-4 text-primary" aria-hidden="true" />
                <span>Run Probation Anomaly Digest</span>
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* Live Status Announcement Region */}
      <ProbationFeedbackBanner notice={notice} />

      {/* 3 Clean @base-ui/react Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "triage" ||
            value === "templates" ||
            value === "escalations"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="triage"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Users className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Active Probationers ({scopedPlans.length} · {urgentCount} urgent)
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="templates"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Layers className="size-4 shrink-0" aria-hidden="true" />
            <span>Cadence Templates ({probationTemplates.length})</span>
          </TabsTrigger>
          <TabsTrigger
            value="escalations"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <BellRing className="size-4 shrink-0" aria-hidden="true" />
            <span>Escalation Schedule ({escalationQueueCount})</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="triage" className="space-y-6">
          <ProbationTriageTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="templates" className="space-y-6">
          <ProbationTemplatesTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="escalations" className="space-y-6">
          <ProbationEscalationsTab />
        </TabsContent>
      </Tabs>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="PROBATION"
          initialGuardrailCode="ART296_PROBATION_180D_CEILING"
        />
      )}

      {anomalyDigestEnabled && (
        <AnomalyDigestSheet
          open={digestOpen}
          onOpenChange={setDigestOpen}
          initialScope="PROBATION"
        />
      )}
    </div>
  );
}
