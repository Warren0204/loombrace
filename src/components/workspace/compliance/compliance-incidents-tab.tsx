"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileWarning,
  Plus,
  ShieldAlert,
  ShieldCheck,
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
import { Checkbox } from "@/components/ui/checkbox";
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { ComplianceNoticePayload } from "@/components/workspace/compliance-register-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  WORKSPACE_REFERENCE_NOW_ISO_UTC,
  type SecurityIncidentStatus,
  type WorkspaceSecurityIncident,
} from "@/lib/fixtures/workspace-probation-compliance";
import { cn } from "@/lib/utils";
import { evaluateSecurityIncidentTimers } from "@/lib/workspace/probation-compliance";

export interface ComplianceIncidentsTabProps {
  readonly onNotify: (notice: ComplianceNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const INCIDENT_STATUS_ITEMS: Record<SecurityIncidentStatus, string> = {
  TRIAGE: "TRIAGE (Initial Containment)",
  INVESTIGATING: "INVESTIGATING (Forensic Scope)",
  NPC_NOTIFIED: "NPC_NOTIFIED (72h DBNMS Filed)",
  CONTAINED: "CONTAINED (Remediation Verified)",
  CLOSED: "CLOSED (Post-Incident Complete)",
};

const INCIDENT_STATUS_META: Record<
  SecurityIncidentStatus,
  { readonly label: string; readonly className: string }
> = {
  TRIAGE: {
    label: "TRIAGE",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
  },
  INVESTIGATING: {
    label: "INVESTIGATING",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
  },
  NPC_NOTIFIED: {
    label: "NPC_NOTIFIED",
    className:
      "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo",
  },
  CONTAINED: {
    label: "CONTAINED",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
  },
  CLOSED: {
    label: "CLOSED",
    className: "border-border bg-surface-subtle text-muted-foreground",
  },
};

export function ComplianceIncidentsTab({
  onNotify,
}: ComplianceIncidentsTabProps) {
  const { securityIncidents, createSecurityIncident, updateSecurityIncident } =
    useWorkspaceState();

  // Log New Incident Sheet state
  const [logSheetOpen, setLogSheetOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [impactC, setImpactC] = React.useState(false);
  const [impactI, setImpactI] = React.useState(false);
  const [impactA, setImpactA] = React.useState(false);
  const [involvesSpi, setInvolvesSpi] = React.useState(false);
  const [affectedCount, setAffectedCount] = React.useState("0");
  const [discoveredAt, setDiscoveredAt] = React.useState(
    WORKSPACE_REFERENCE_NOW_ISO_UTC
  );
  const [logError, setLogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  // Inspect & Update Incident Sheet state
  const [editingIncId, setEditingIncId] = React.useState<string | null>(null);
  const [editStatus, setEditStatus] =
    React.useState<SecurityIncidentStatus>("INVESTIGATING");
  const [editDbnmsRef, setEditDbnmsRef] = React.useState("");
  const [editRemediation, setEditRemediation] = React.useState("");
  const [editError, setEditError] = React.useState<string | null>(null);

  const editingIncident = React.useMemo(
    () => securityIncidents.find((inc) => inc.inc_id === editingIncId) ?? null,
    [editingIncId, securityIncidents]
  );

  const parsedAffected = Number.parseInt(affectedCount, 10);
  const derivedNotifiablePreview =
    involvesSpi || (Number.isFinite(parsedAffected) && parsedAffected >= 100);

  const handleOpenLogSheet = () => {
    setTitle("");
    setDescription("");
    setImpactC(false);
    setImpactI(false);
    setImpactA(false);
    setInvolvesSpi(false);
    setAffectedCount("12");
    setDiscoveredAt(WORKSPACE_REFERENCE_NOW_ISO_UTC);
    setLogError(null);
    setLogSheetOpen(true);
  };

  const handleOpenEditSheet = (inc: WorkspaceSecurityIncident) => {
    setEditingIncId(inc.inc_id);
    setEditStatus(inc.inc_status);
    setEditDbnmsRef(inc.inc_dbnms_ticket_ref ?? "");
    setEditRemediation(inc.inc_remediation_summary);
    setEditError(null);
  };

  const handleCreateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = createSecurityIncident({
      inc_title: title,
      inc_description: description,
      inc_impact_confidentiality: impactC,
      inc_impact_integrity: impactI,
      inc_impact_availability: impactA,
      inc_involves_spi: involvesSpi,
      inc_affected_subjects_count: Number.isFinite(parsedAffected)
        ? parsedAffected
        : -1,
      inc_discovered_at: discoveredAt,
    });

    if (!result.ok) {
      setLogError({ code: result.code, message: result.message });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setLogError(null);
    setLogSheetOpen(false);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleUpdateSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingIncident) return;

    const result = updateSecurityIncident({
      incId: editingIncident.inc_id,
      inc_status: editStatus,
      inc_dbnms_ticket_ref: editDbnmsRef,
      inc_remediation_summary: editRemediation,
    });

    if (!result.ok) {
      setEditError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setEditError(null);
    setEditingIncId(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Security Incident Register &amp; 72-Hour NPC Breach Timers
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Auto-derives{" "}
            <code className="font-mono text-[11px] text-foreground">
              inc_is_notifiable_breach
            </code>{" "}
            whenever SPI is involved or &ge; 100 data subjects are affected,
            tracking exact +72h initial notification, +5d full report deadlines,
            and T-24h / T-12h / T-2h checkpoints under NPC Circular 16-03.
          </p>
        </div>

        <Button
          type="button"
          onClick={handleOpenLogSheet}
          className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Log Security Incident</span>
        </Button>
      </div>

      {/* Incident Register List */}
      <div className="space-y-4">
        {securityIncidents.map((inc) => {
          const timers = evaluateSecurityIncidentTimers(
            inc,
            WORKSPACE_REFERENCE_NOW_ISO_UTC
          );
          const statusMeta = INCIDENT_STATUS_META[inc.inc_status];

          return (
            <Card
              key={inc.inc_id}
              className={cn(
                "overflow-hidden border bg-card shadow-xs ring-0",
                inc.inc_is_notifiable_breach &&
                  inc.inc_status !== "CLOSED" &&
                  inc.inc_status !== "CONTAINED"
                  ? "border-status-overbreak-border"
                  : "border-border/80"
              )}
            >
              <CardHeader className="border-b border-border/60 p-5 sm:p-6">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant="outline"
                        className="font-mono text-[11px] font-semibold"
                      >
                        {inc.inc_ref_code}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                          statusMeta.className
                        )}
                      >
                        {statusMeta.label}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                          inc.inc_is_notifiable_breach
                            ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                            : "border-border bg-surface-subtle text-muted-foreground"
                        )}
                      >
                        {inc.inc_is_notifiable_breach ? (
                          <AlertTriangle
                            className="size-3"
                            aria-hidden="true"
                          />
                        ) : (
                          <ShieldCheck
                            className="size-3"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {inc.inc_is_notifiable_breach
                            ? "Notifiable Breach (72h NPC)"
                            : "Non-Notifiable (ASIR Only)"}
                        </span>
                      </Badge>
                      {inc.inc_source === "VAULT_ANOMALY_DETECTOR" && (
                        <Badge
                          variant="outline"
                          className="rounded-full border-status-overbreak-border font-mono text-[10px] font-semibold text-status-overbreak-fg"
                        >
                          VAULT ANOMALY
                        </Badge>
                      )}
                    </div>

                    <CardTitle className="pt-0.5 text-base font-semibold text-foreground">
                      {inc.inc_title}
                    </CardTitle>
                    <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                      {inc.inc_description}
                    </CardDescription>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleOpenEditSheet(inc)}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  >
                    Inspect &amp; Advance
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 p-5 sm:p-6">
                {/* CIA Triad + Impact Facts */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-muted-foreground">
                    CIA Triad:
                  </span>
                  {inc.inc_impact_confidentiality && (
                    <Badge
                      variant="outline"
                      className="rounded-md border-status-overbreak-border bg-status-overbreak-bg/40 font-mono text-[10px] font-semibold text-status-overbreak-fg"
                    >
                      Confidentiality
                    </Badge>
                  )}
                  {inc.inc_impact_integrity && (
                    <Badge
                      variant="outline"
                      className="rounded-md border-status-break-border bg-status-break-bg/40 font-mono text-[10px] font-semibold text-status-break-fg"
                    >
                      Integrity
                    </Badge>
                  )}
                  {inc.inc_impact_availability && (
                    <Badge
                      variant="outline"
                      className="rounded-md border-brand-indigo/30 bg-brand-indigo-subtle/60 font-mono text-[10px] font-semibold text-brand-indigo"
                    >
                      Availability
                    </Badge>
                  )}
                  <span className="text-muted-foreground">·</span>
                  <span className="font-mono text-foreground">
                    SPI: {inc.inc_involves_spi ? "YES" : "NO"}
                  </span>
                  <span className="text-muted-foreground">·</span>
                  <span className="font-mono text-foreground">
                    {inc.inc_affected_subjects_count} affected subjects
                  </span>
                  {inc.inc_dbnms_ticket_ref && (
                    <>
                      <span className="text-muted-foreground">·</span>
                      <span className="font-mono font-semibold text-brand-indigo">
                        DBNMS: {inc.inc_dbnms_ticket_ref}
                      </span>
                    </>
                  )}
                </div>

                {/* Live 72-Hour & 5-Day NPC Countdown Block */}
                {inc.inc_is_notifiable_breach && (
                  <div className="space-y-3 rounded-xl border border-border/80 bg-surface-subtle/50 p-4 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Discovered (UTC)
                        </p>
                        <p className="mt-0.5 font-mono font-semibold text-foreground">
                          {inc.inc_discovered_at}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-muted-foreground">
                          72-Hour Initial Notice Due
                        </p>
                        <p className="mt-0.5 font-mono font-semibold text-status-overbreak-fg">
                          {inc.inc_npc_72h_due_at}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-foreground">
                          {inc.inc_npc_notified_at ? (
                            <span className="text-status-working-fg">
                              Notified at {inc.inc_npc_notified_at}
                            </span>
                          ) : timers.isOverdue72h ? (
                            <span className="text-status-overbreak-fg">
                              OVERDUE 72h window
                            </span>
                          ) : (
                            `${timers.hoursRemaining72h}h ${timers.minutesRemaining72h}m remaining`
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-muted-foreground">
                          5-Day Full Report Due
                        </p>
                        <p className="mt-0.5 font-mono font-semibold text-foreground">
                          {inc.inc_npc_5d_full_due_at}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {timers.hoursRemaining5d}h remaining
                        </p>
                      </div>
                    </div>

                    {/* T-24h / T-12h / T-2h Escalation Checkpoints */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        NPC Checkpoints:
                      </span>
                      {timers.checkpoints.map((cp) => (
                        <span
                          key={cp.label}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                            cp.status === "SATISFIED"
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : cp.status === "PASSED"
                                ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                                : cp.status === "ACTIVE_WINDOW"
                                  ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                                  : "border-border bg-card text-muted-foreground"
                          )}
                        >
                          {cp.status === "SATISFIED" ? (
                            <CheckCircle2
                              className="size-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <Clock className="size-3" aria-hidden="true" />
                          )}
                          <span>
                            {cp.label} ({cp.status})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-xs leading-relaxed text-muted-foreground">
                  <strong className="font-semibold text-foreground">
                    Remediation Summary:
                  </strong>{" "}
                  {inc.inc_remediation_summary}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* =====================================================================
       * LOG NEW SECURITY INCIDENT SHEET
       * =================================================================== */}
      <Sheet
        open={logSheetOpen}
        onOpenChange={(open) => {
          setLogSheetOpen(open);
          if (!open) setLogError(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
            <SheetTitle className="flex items-center gap-2 font-heading text-lg font-semibold">
              <FileWarning
                className="size-5 text-brand-indigo"
                aria-hidden="true"
              />
              <span>Log Security Incident</span>
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed">
              Requires at least one CIA triad impact flag (
              <code className="font-mono">422_CIA_IMPACT_REQUIRED</code>) and
              auto-computes NPC 72h &amp; 5-day deadlines.
            </SheetDescription>
          </SheetHeader>

          <form
            id="log-incident-form"
            onSubmit={handleCreateSubmit}
            noValidate
            className="space-y-4 px-6 py-5"
          >
            {logError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
              >
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  {logError.code && (
                    <p className="font-mono text-[11px] font-semibold">
                      {logError.code}
                    </p>
                  )}
                  <p className="leading-relaxed">{logError.message}</p>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="inc-title-input"
                className="block text-xs font-semibold text-foreground"
              >
                Incident Title
              </label>
              <input
                id="inc-title-input"
                type="text"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setLogError(null);
                }}
                placeholder="e.g., Misdirected onboarding CSV export"
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="inc-description-input"
                className="block text-xs font-semibold text-foreground"
              >
                Incident Summary &amp; Scope
              </label>
              <textarea
                id="inc-description-input"
                rows={3}
                required
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setLogError(null);
                }}
                placeholder="Describe affected systems, exposure window, and immediate containment..."
                className="w-full min-h-20 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-xs leading-relaxed text-foreground focus-visible:border-ring"
              />
            </div>

            {/* CIA Triad Checkboxes */}
            <fieldset className="space-y-2 rounded-xl border border-border/80 bg-surface-subtle/40 p-3.5">
              <legend className="px-1 text-xs font-semibold text-foreground">
                CIA Triad Impact (Select at least one)
              </legend>
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="inc-cia-c"
                    checked={impactC}
                    onCheckedChange={(checked) => {
                      setImpactC(checked);
                      setLogError(null);
                    }}
                  />
                  <label
                    htmlFor="inc-cia-c"
                    className="cursor-pointer text-xs text-foreground"
                  >
                    Confidentiality (Unauthorized disclosure or access)
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="inc-cia-i"
                    checked={impactI}
                    onCheckedChange={(checked) => {
                      setImpactI(checked);
                      setLogError(null);
                    }}
                  />
                  <label
                    htmlFor="inc-cia-i"
                    className="cursor-pointer text-xs text-foreground"
                  >
                    Integrity (Unauthorized alteration or corruption)
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="inc-cia-a"
                    checked={impactA}
                    onCheckedChange={(checked) => {
                      setImpactA(checked);
                      setLogError(null);
                    }}
                  />
                  <label
                    htmlFor="inc-cia-a"
                    className="cursor-pointer text-xs text-foreground"
                  >
                    Availability (Service outage or loss of access)
                  </label>
                </div>
              </div>
            </fieldset>

            {/* SPI & Affected Subjects */}
            <div className="space-y-3 rounded-xl border border-border/80 bg-muted/30 p-3.5">
              <div className="flex items-start gap-2.5">
                <Checkbox
                  id="inc-spi-flag"
                  checked={involvesSpi}
                  onCheckedChange={(checked) => setInvolvesSpi(checked)}
                  className="mt-0.5"
                />
                <label
                  htmlFor="inc-spi-flag"
                  className="cursor-pointer text-xs leading-relaxed text-foreground"
                >
                  Involves Sensitive Personal Information (
                  <code className="font-mono">inc_involves_spi</code> — e.g.,
                  health/PEME, government IDs, tax records)
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="inc-affected-count"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Affected Data Subjects
                  </label>
                  <input
                    id="inc-affected-count"
                    type="number"
                    min={0}
                    value={affectedCount}
                    onChange={(e) => setAffectedCount(e.target.value)}
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inc-discovered-at"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Discovered At (ISO UTC)
                  </label>
                  <input
                    id="inc-discovered-at"
                    type="text"
                    value={discoveredAt}
                    onChange={(e) => setDiscoveredAt(e.target.value)}
                    className={cn(INPUT_CLASS, "font-mono text-xs")}
                  />
                </div>
              </div>

              <p
                className={cn(
                  "rounded-lg border px-3 py-2 font-mono text-[11px] font-semibold",
                  derivedNotifiablePreview
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-status-working-border bg-status-working-bg text-status-working-fg"
                )}
              >
                Auto-Derived:{" "}
                {derivedNotifiablePreview
                  ? "inc_is_notifiable_breach = true (72h NPC Notification Required)"
                  : "inc_is_notifiable_breach = false (Track in Annual ASIR)"}
              </p>
            </div>
          </form>

          <SheetFooter className="flex-row gap-2 border-t border-border/60 bg-muted/30 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLogSheetOpen(false)}
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="log-incident-form"
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
            >
              Record Incident
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* =====================================================================
       * INSPECT & ADVANCE INCIDENT STATUS SHEET
       * =================================================================== */}
      <Sheet
        open={editingIncident !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditingIncId(null);
            setEditError(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          {editingIncident && (
            <>
              <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
                <SheetTitle className="font-heading text-lg font-semibold">
                  Update {editingIncident.inc_ref_code}
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed">
                  {editingIncident.inc_title} · Advancing to{" "}
                  <code className="font-mono">NPC_NOTIFIED</code> stamps{" "}
                  <code className="font-mono">inc_npc_notified_at</code> and
                  satisfies T-24h / T-12h / T-2h escalation checkpoints.
                </SheetDescription>
              </SheetHeader>

              <form
                id="edit-incident-form"
                onSubmit={handleUpdateSubmit}
                noValidate
                className="space-y-4 px-6 py-5"
              >
                {editError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                  >
                    {editError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-inc-status"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Lifecycle Status
                  </label>
                  <Select
                    items={INCIDENT_STATUS_ITEMS}
                    value={editStatus}
                    onValueChange={(value) => {
                      if (
                        value === "TRIAGE" ||
                        value === "INVESTIGATING" ||
                        value === "NPC_NOTIFIED" ||
                        value === "CONTAINED" ||
                        value === "CLOSED"
                      ) {
                        setEditStatus(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="edit-inc-status"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(INCIDENT_STATUS_ITEMS).map(
                        ([val, label]) => (
                          <SelectItem key={val} value={val}>
                            {label}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-inc-dbnms"
                    className="block text-xs font-semibold text-foreground"
                  >
                    NPC DBNMS Ticket Reference (
                    <code className="font-mono">inc_dbnms_ticket_ref</code>)
                  </label>
                  <input
                    id="edit-inc-dbnms"
                    type="text"
                    value={editDbnmsRef}
                    onChange={(e) => setEditDbnmsRef(e.target.value)}
                    placeholder="DBNMS-2026-04192"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-inc-remediation"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Remediation &amp; Containment Summary
                  </label>
                  <textarea
                    id="edit-inc-remediation"
                    rows={4}
                    value={editRemediation}
                    onChange={(e) => setEditRemediation(e.target.value)}
                    className="w-full min-h-24 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-xs leading-relaxed text-foreground focus-visible:border-ring"
                  />
                </div>
              </form>

              <SheetFooter className="flex-row gap-2 border-t border-border/60 bg-muted/30 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingIncId(null)}
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form="edit-incident-form"
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
                >
                  Save Incident Update
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
