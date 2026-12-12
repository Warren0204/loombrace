"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Zap,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ComplianceNoticePayload } from "@/components/workspace/compliance-register-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { AuditActorType } from "@/lib/fixtures/workspace-hr-ops";
import { cn } from "@/lib/utils";
import {
  PRESIGN_ANOMALY_THRESHOLD,
  resolvePresignAnomalyReferenceMs,
} from "@/lib/workspace/hr-ops";
import {
  evaluatePresignGetAnomaly,
  type AuditLogTamperGuardResult,
} from "@/lib/workspace/probation-compliance";

export interface ComplianceAuditTabProps {
  readonly onNotify: (notice: ComplianceNoticePayload) => void;
  readonly onOpenIncidentsTab: () => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const ACTOR_TYPE_ITEMS: Record<"ALL" | AuditActorType, string> = {
  ALL: "All Actor Types",
  HUMAN: "HUMAN (Named Account)",
  SYSTEM: "SYSTEM (Automated Worker)",
  AI_ASSISTED: "AI_ASSISTED (Optional AI)",
};

export function ComplianceAuditTab({
  onNotify,
  onOpenIncidentsTab,
}: ComplianceAuditTabProps) {
  const {
    activeMember,
    organization,
    auditLogs,
    presignGetEvents,
    securityIncidents,
    complianceOutboxAlerts,
    attemptAuditLogTamperAction,
    simulatePresignGetBurst,
  } = useWorkspaceState();

  const [actionSearch, setActionSearch] = React.useState("");
  const [tableFilter, setTableFilter] = React.useState("ALL");
  const [actorTypeFilter, setActorTypeFilter] = React.useState<
    "ALL" | AuditActorType
  >("ALL");
  const [tamper405Result, setTamper405Result] =
    React.useState<AuditLogTamperGuardResult | null>(null);

  // Shared deterministic rolling 10-minute reference timestamp (matches /vault)
  const anomalySummary = React.useMemo(() => {
    const refMs = resolvePresignAnomalyReferenceMs(
      presignGetEvents,
      activeMember.mem_id
    );
    return evaluatePresignGetAnomaly({
      presignEvents: presignGetEvents,
      actorUserId: activeMember.mem_id,
      referenceTimestampMs: refMs,
      actorDisplayName: activeMember.emp_legal_full_name,
      orgId: organization.org_id,
      existingIncidents: securityIncidents,
    });
  }, [
    activeMember.emp_legal_full_name,
    activeMember.mem_id,
    organization.org_id,
    presignGetEvents,
    securityIncidents,
  ]);

  const entityTableItems = React.useMemo(() => {
    const tables = new Set<string>();
    for (const row of auditLogs) {
      tables.add(row.aud_entity_table ?? "workspace_events");
    }
    const items: Record<string, string> = { ALL: "All Entity Tables" };
    for (const tbl of Array.from(tables).sort()) {
      items[tbl] = tbl;
    }
    return items;
  }, [auditLogs]);

  const filteredLogs = React.useMemo(() => {
    const query = actionSearch.trim().toLowerCase();
    return auditLogs.filter((row) => {
      const entityTable = row.aud_entity_table ?? "workspace_events";
      const actorType: AuditActorType = row.aud_actor_type ?? "HUMAN";
      if (tableFilter !== "ALL" && entityTable !== tableFilter) return false;
      if (actorTypeFilter !== "ALL" && actorType !== actorTypeFilter) {
        return false;
      }
      if (query) {
        const haystack = [
          row.aud_id,
          row.aud_action,
          entityTable,
          row.aud_target_id,
          row.aud_actor_name,
          row.aud_summary,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [actionSearch, actorTypeFilter, auditLogs, tableFilter]);

  const handleTamperProbe = (operation: "UPDATE" | "DELETE") => {
    const targetId = auditLogs[0]?.aud_id ?? "aud-hr-001";
    const result = attemptAuditLogTamperAction(operation, targetId);
    setTamper405Result(result);
    onNotify({
      tone: "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSimulateBurst = () => {
    const result = simulatePresignGetBurst();
    onNotify({
      tone: "error",
      code: result.ok ? "VAULT_PRESIGN_BURST_ANOMALY" : result.code,
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. Live Vault Bulk-Download Anomaly Monitor */}
      <Card
        className={cn(
          "overflow-hidden border bg-card shadow-xs ring-0",
          anomalySummary.isAnomaly
            ? "border-status-overbreak-border"
            : "border-border/80"
        )}
      >
        <CardHeader className="flex flex-col gap-4 border-b border-border/60 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                  anomalySummary.isAnomaly
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-status-working-border bg-status-working-bg text-status-working-fg"
                )}
              >
                <Activity className="size-3.5" aria-hidden="true" />
                <span>
                  {anomalySummary.rolling10MinCount} /{" "}
                  {PRESIGN_ANOMALY_THRESHOLD} GETs (10m Window)
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
              >
                &lt;15m DPO / Owner Alert SLA
              </Badge>
            </div>

            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Vault Bulk-Download Anomaly Monitor
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Reads live{" "}
              <code className="font-mono text-[11px] text-foreground">
                DOC_PRESIGN_GET
              </code>{" "}
              access velocity shared with HR 201 Vault. Exceeding{" "}
              <strong className="text-foreground">
                &gt;{PRESIGN_ANOMALY_THRESHOLD} downloads in 10 minutes
              </strong>{" "}
              automatically opens (and idempotently deduplicates) a{" "}
              <code className="font-mono text-[11px] text-foreground">
                TRIAGE
              </code>{" "}
              incident and dispatches a &lt;15m DPO/Owner outbox alert.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleSimulateBurst}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <Zap className="size-4" aria-hidden="true" />
              <span>Simulate Bulk Download Burst (26 GETs)</span>
            </Button>

            {anomalySummary.isAnomaly && (
              <Button
                type="button"
                onClick={onOpenIncidentsTab}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
              >
                <span>Open Triage Incident</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-3 p-5 sm:p-6">
          <p className="text-xs font-medium text-foreground">
            {anomalySummary.summary}
          </p>

          {complianceOutboxAlerts.length > 0 && (
            <div className="space-y-2 border-t border-border/60 pt-3">
              <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Recent &lt;15m DPO / Owner Security Outbox Alerts (
                {complianceOutboxAlerts.length})
              </p>
              <ul className="divide-y divide-border/60 rounded-xl border border-border/70 bg-surface-subtle/40">
                {complianceOutboxAlerts.slice(0, 3).map((alert) => (
                  <li
                    key={alert.obx_id}
                    className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="font-mono text-[11px] font-semibold text-foreground">
                        {alert.obx_id}
                      </code>
                      <Badge
                        variant="secondary"
                        className="rounded px-1.5 py-0 font-mono text-[10px] font-semibold text-status-overbreak-fg bg-status-overbreak-bg"
                      >
                        {alert.obx_event_type}
                      </Badge>
                      <span className="text-muted-foreground">
                        SLA &lt;{alert.obx_sla_minutes}m ·{" "}
                        {alert.obx_recipient_roles.join(", ")} ·{" "}
                        <span className="font-mono">
                          {alert.obx_endpoint_host}
                        </span>
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {alert.obx_inc_id} · {alert.obx_status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Append-Only Audit Trail Table & 405 Immutability Probes */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="space-y-4 border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                >
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  <span>24-Month Active Retention · &ge;12m NPC Circ. 2023-06</span>
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                >
                  Append-Only · trg_audit_logs_immutable
                </Badge>
              </div>

              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Tenant-Wide Append-Only Audit Trail
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Unified immutable ledger capturing 201 Vault verification,
                pre-boarding promotion, probation outcomes, DTR resolution,
                governance changes, and security incident events.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleTamperProbe("UPDATE")}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Test UPDATE (405)</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleTamperProbe("DELETE")}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                <ShieldAlert className="size-3.5" aria-hidden="true" />
                <span>Test DELETE (405)</span>
              </Button>
            </div>
          </div>

          {tamper405Result && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-mono text-[11px] font-semibold">
                  {tamper405Result.httpStatus} · {tamper405Result.code} ·{" "}
                  {tamper405Result.triggerRef}
                </p>
                <p className="leading-relaxed">{tamper405Result.message}</p>
                <p className="font-mono text-[10px]">
                  {tamper405Result.grantRef}
                </p>
              </div>
            </div>
          )}

          {/* Filter Bar */}
          <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-12">
            <div className="space-y-1 md:col-span-5">
              <label
                htmlFor="audit-action-search"
                className="block text-[11px] font-semibold text-muted-foreground"
              >
                Search Action, Actor, or Target
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  id="audit-action-search"
                  type="search"
                  value={actionSearch}
                  onChange={(e) => setActionSearch(e.target.value)}
                  placeholder="Filter by action (e.g. PROBATION, VAULT, TAMPER)..."
                  className={cn(INPUT_CLASS, "pl-9 text-xs")}
                />
              </div>
            </div>

            <div className="space-y-1 md:col-span-4">
              <label
                htmlFor="audit-table-filter"
                className="block text-[11px] font-semibold text-muted-foreground"
              >
                Entity Table
              </label>
              <Select
                items={entityTableItems}
                value={tableFilter}
                onValueChange={(value) => {
                  if (value) setTableFilter(value);
                }}
              >
                <SelectTrigger
                  id="audit-table-filter"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 font-mono text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(entityTableItems).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 md:col-span-3">
              <label
                htmlFor="audit-actor-type-filter"
                className="block text-[11px] font-semibold text-muted-foreground"
              >
                Actor Type (aud_actor_type)
              </label>
              <Select
                items={ACTOR_TYPE_ITEMS}
                value={actorTypeFilter}
                onValueChange={(value) => {
                  if (
                    value === "ALL" ||
                    value === "HUMAN" ||
                    value === "SYSTEM" ||
                    value === "AI_ASSISTED"
                  ) {
                    setActorTypeFilter(value);
                  }
                }}
              >
                <SelectTrigger
                  id="audit-actor-type-filter"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(ACTOR_TYPE_ITEMS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {filteredLogs.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-muted-foreground">
              {actorTypeFilter === "AI_ASSISTED" &&
              !organization.org_ai_features_enabled
                ? "Zero AI_ASSISTED audit events recorded — Deterministic Mode Active (optional AI features remain disabled by default)."
                : "No audit events match the active filters."}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-border/60 hover:bg-transparent">
                  <TableHead className="px-5 text-xs font-semibold text-muted-foreground">
                    Audit ID &amp; Timestamp
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Action &amp; Outcome
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Entity Table &amp; Target
                  </TableHead>
                  <TableHead className="text-xs font-semibold text-muted-foreground">
                    Actor &amp; Type
                  </TableHead>
                  <TableHead className="px-5 text-xs font-semibold text-muted-foreground">
                    Summary
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLogs.map((row) => {
                  const actorType: AuditActorType =
                    row.aud_actor_type ?? "HUMAN";
                  const entityTable =
                    row.aud_entity_table ?? "workspace_events";

                  return (
                    <TableRow key={row.aud_id} className="border-border/50">
                      <TableCell className="px-5 py-3.5 align-top font-mono text-[11px]">
                        <p className="font-semibold text-foreground">
                          {row.aud_id}
                        </p>
                        <p className="text-muted-foreground">
                          {row.aud_created_at_utc}
                        </p>
                      </TableCell>
                      <TableCell className="py-3.5 align-top whitespace-normal">
                        <div className="flex flex-col items-start gap-1">
                          <code className="font-mono text-[11px] font-semibold text-foreground">
                            {row.aud_action}
                          </code>
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-full border px-2 py-0 font-mono text-[10px] font-semibold",
                              row.aud_outcome === "ALLOWED"
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : row.aud_outcome === "ALERT"
                                  ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                                  : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                            )}
                          >
                            {row.aud_outcome}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="py-3.5 align-top font-mono text-[11px]">
                        <p className="text-brand-teal">{entityTable}</p>
                        <p className="text-muted-foreground">
                          {row.aud_target_id}
                        </p>
                      </TableCell>
                      <TableCell className="py-3.5 align-top whitespace-normal text-xs">
                        <p className="font-medium text-foreground">
                          {row.aud_actor_name}
                        </p>
                        <Badge
                          variant="outline"
                          className="mt-1 rounded px-1.5 py-0 font-mono text-[10px] font-medium text-muted-foreground"
                        >
                          {actorType}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-md px-5 py-3.5 align-top whitespace-normal text-xs leading-relaxed text-muted-foreground">
                        {row.aud_summary}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
