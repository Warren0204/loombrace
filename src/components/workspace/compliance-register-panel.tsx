"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileBarChart2,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ComplianceAsirAiTab } from "@/components/workspace/compliance/compliance-asir-ai-tab";
import { ComplianceAuditTab } from "@/components/workspace/compliance/compliance-audit-tab";
import { ComplianceIncidentsTab } from "@/components/workspace/compliance/compliance-incidents-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export type ComplianceRegisterTab = "audit" | "incidents" | "asir-ai";

export interface ComplianceNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function ComplianceFeedbackBanner({
  notice,
}: {
  readonly notice: ComplianceNoticePayload | null;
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
 * `/compliance` Compliance, Audit & Security Incident Register workspace:
 * append-only audit trail & bulk-download anomaly feed, security incident
 * register with 72h NPC timers, DBNMS/ASIR exports, and AI governance opt-out.
 */
export function ComplianceRegisterPanel() {
  const { activeMember, organization, auditLogs, securityIncidents } =
    useWorkspaceState();
  const [activeTab, setActiveTab] =
    React.useState<ComplianceRegisterTab>("audit");
  const [notice, setNotice] = React.useState<ComplianceNoticePayload | null>(
    null
  );

  const openIncidentCount = React.useMemo(
    () =>
      securityIncidents.filter(
        (inc) => inc.inc_status !== "CLOSED" && inc.inc_status !== "CONTAINED"
      ).length,
    [securityIncidents]
  );

  return (
    <div className="space-y-6">
      {/* Calm Header & DPO / Owner Authorization Metadata */}
      <section
        aria-labelledby="compliance-register-heading"
        className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full border border-brand-indigo/30 bg-brand-indigo-subtle px-2.5 py-1 text-xs font-semibold text-brand-indigo"
              >
                <ShieldAlert className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "Compliance Register · ORG_OWNER (Full Governance)"
                    : "Compliance Register · Global PEOPLE_ADMIN (DPO)"}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                RA 10173 · NPC Circ. 2023-06 &amp; 16-03
              </Badge>
            </div>

            <h1
              id="compliance-register-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Compliance, Audit &amp; Security Incident Register
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Inspect the tenant-wide append-only audit log and 201 vault
              download anomaly monitor, manage data-breach triage against
              72-hour NPC notification clocks, export annual DBNMS / ASIR
              packets, and govern optional AI features.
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
                {organization.org_ai_features_enabled
                  ? "Optional AI Enabled"
                  : "Deterministic Mode Active"}
              </span>
            </Badge>
          </div>
        </div>
      </section>

      {/* Live Status Announcement Region */}
      <ComplianceFeedbackBanner notice={notice} />

      {/* 3 Clean @base-ui/react Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "audit" ||
            value === "incidents" ||
            value === "asir-ai"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="audit"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ScrollText className="size-4 shrink-0" aria-hidden="true" />
            <span>Audit Trail &amp; Anomalies ({auditLogs.length})</span>
          </TabsTrigger>
          <TabsTrigger
            value="incidents"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Security Incidents ({securityIncidents.length} ·{" "}
              {openIncidentCount} active)
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="asir-ai"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <FileBarChart2 className="size-4 shrink-0" aria-hidden="true" />
            <span>DBNMS / ASIR &amp; AI Governance</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="audit" className="space-y-6">
          <ComplianceAuditTab
            onNotify={setNotice}
            onOpenIncidentsTab={() => setActiveTab("incidents")}
          />
        </TabsContent>

        <TabsContent value="incidents" className="space-y-6">
          <ComplianceIncidentsTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="asir-ai" className="space-y-6">
          <ComplianceAsirAiTab onNotify={setNotice} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
