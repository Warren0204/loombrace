"use client";

import * as React from "react";
import {
  CheckCircle2,
  Cpu,
  FileBarChart2,
  Lock,
  Printer,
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
import { Separator } from "@/components/ui/separator";
import type { ComplianceNoticePayload } from "@/components/workspace/compliance-register-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { WorkspaceDbnmsAsirPacket } from "@/lib/fixtures/workspace-probation-compliance";
import { cn } from "@/lib/utils";

export interface ComplianceAsirAiTabProps {
  readonly onNotify: (notice: ComplianceNoticePayload) => void;
}

const REPORTING_YEAR_ITEMS: Record<string, string> = {
  "2026": "2026 (Current Year · Populated Register)",
  "2025": "2025 (Prior Year · Zero-Incident ASIR Declaration)",
};

export function ComplianceAsirAiTab({ onNotify }: ComplianceAsirAiTabProps) {
  const {
    activeMember,
    organization,
    securityIncidents,
    asirPackets,
    generateDbnmsAsirPacket,
    toggleAiGovernanceFeature,
  } = useWorkspaceState();

  const [selectedYear, setSelectedYear] = React.useState<string>("2026");
  const [inspectedPacket, setInspectedPacket] =
    React.useState<WorkspaceDbnmsAsirPacket | null>(null);

  // Strictly initialized unchecked per NPC Advisory 2025-02 / NPC Circ. 2026-01
  const [piaAttested, setPiaAttested] = React.useState(false);
  const [aiGuardAlert, setAiGuardAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const parsedYear = Number.parseInt(selectedYear, 10) || 2026;
  const yearIncidentCount = React.useMemo(
    () =>
      securityIncidents.filter(
        (inc) =>
          inc.inc_reporting_year === parsedYear ||
          inc.inc_discovered_at.startsWith(`${parsedYear}-`)
      ).length,
    [parsedYear, securityIncidents]
  );

  const canManageAiGovernance =
    activeMember.isOwner &&
    activeMember.capabilities.has("compliance.ai_governance.manage");

  const handleGeneratePacket = () => {
    const result = generateDbnmsAsirPacket(parsedYear);
    if (!result.ok) {
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    if (result.packet) {
      setInspectedPacket(result.packet);
    }
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleToggleAi = (nextEnabled: boolean) => {
    const result = toggleAiGovernanceFeature({
      nextEnabled,
      piaAttested,
    });

    if (!result.ok) {
      setAiGuardAlert({
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setAiGuardAlert(null);
    if (!nextEnabled) {
      setPiaAttested(false);
    }
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <div className="space-y-8">
      {/* 1. DBNMS / ASIR Annual Security Incident Report Export */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full border border-brand-indigo/30 bg-brand-indigo-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo"
                >
                  <FileBarChart2 className="size-3.5" aria-hidden="true" />
                  <span>NPC Advisory No. 2026-03 · March 31 Filing</span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  DBNMS / Annual Security Incident Report (ASIR) Export
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Generates a Jan 1–Dec 31 DBNMS summary packet (CIA counts, SPI
                incidents, affected data subjects, remediation status, and
                deterministic SHA-256 manifest). Years with zero incidents
                produce a valid{" "}
                <strong className="text-foreground">
                  Zero-Incident ASIR Declaration Packet
                </strong>
                .
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-surface-subtle/50 p-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full space-y-1.5 sm:max-w-sm">
              <label
                htmlFor="asir-reporting-year"
                className="block text-xs font-semibold text-foreground"
              >
                Reporting Year (Jan 1 – Dec 31)
              </label>
              <Select
                items={REPORTING_YEAR_ITEMS}
                value={selectedYear}
                onValueChange={(value) => {
                  if (value) setSelectedYear(value);
                }}
              >
                <SelectTrigger
                  id="asir-reporting-year"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(REPORTING_YEAR_ITEMS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="font-mono text-[11px] text-muted-foreground">
                {yearIncidentCount === 0
                  ? `0 incidents in ${parsedYear} -> Zero-Incident ASIR Declaration Packet`
                  : `${yearIncidentCount} recorded incidents in ${parsedYear} · Filing deadline ${parsedYear + 1}-03-31`}
              </p>
            </div>

            <Button
              type="button"
              onClick={handleGeneratePacket}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
            >
              <FileBarChart2 className="size-4" aria-hidden="true" />
              <span>Generate DBNMS / ASIR Packet</span>
            </Button>
          </div>

          {asirPackets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Select <strong>2026</strong> (populated) or <strong>2025</strong>{" "}
              (zero-incident declaration) and click{" "}
              <strong>Generate DBNMS / ASIR Packet</strong> to compile an
              inspectable, printable packet and record it in the audit trail.
            </div>
          ) : (
            <ul
              aria-label="Generated DBNMS ASIR packets"
              className="space-y-3"
            >
              {asirPackets.map((pkt) => (
                <li
                  key={pkt.asir_id}
                  className="flex flex-col gap-3 rounded-xl border border-border/80 bg-surface-subtle/40 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-card px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {pkt.asir_id}
                      </code>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          pkt.isZeroIncidentDeclaration
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo"
                        )}
                      >
                        {pkt.isZeroIncidentDeclaration
                          ? "Zero-Incident ASIR Declaration"
                          : `${pkt.year} Annual ASIR Summary`}
                      </Badge>
                      <span className="font-mono text-[11px] text-brand-indigo">
                        {pkt.manifestSha256}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      Period {pkt.period_start_iso} to {pkt.period_end_iso} ·{" "}
                      {pkt.totalIncidents} incidents ({pkt.notifiableBreachCount}{" "}
                      notifiable · {pkt.spiInvolvedCount} SPI) · Due{" "}
                      <span className="font-mono text-foreground">
                        {pkt.filing_deadline_iso}
                      </span>
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setInspectedPacket(pkt)}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <Printer className="size-3.5" aria-hidden="true" />
                    <span>Inspect / Print</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Separator className="bg-border/70" />

      {/* 2. Optional AI Features (Disabled by Default) — NPC Circular 2026-01 */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    organization.org_ai_features_enabled
                      ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  {organization.org_ai_features_enabled ? (
                    <Cpu className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {organization.org_ai_features_enabled
                      ? "Optional AI Features Enabled"
                      : "Deterministic Mode Active"}
                  </span>
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                >
                  NPC Circular 2026-01 · Owner-Only Flag
                </Badge>
              </div>

              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Optional AI Features (Disabled by Default)
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Controls organization-wide{" "}
                <code className="font-mono text-[11px] text-foreground">
                  org_ai_features_enabled
                </code>
                . By default, Loombrace operates in strict deterministic mode
                with zero automated profiling, zero algorithmic hiring or
                regularization scoring, and mandatory human-in-the-loop review.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 p-5 sm:p-6">
          <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border/70 bg-surface-subtle/50 p-4 text-xs sm:grid-cols-3">
            <div>
              <dt className="font-medium text-muted-foreground">
                Current Organization Flag
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                org_ai_features_enabled ={" "}
                {String(organization.org_ai_features_enabled)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">
                Automated Profiling Posture
              </dt>
              <dd className="mt-1 font-semibold text-status-working-fg">
                Zero Automated Decision-Making
              </dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">
                Required Authority
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                ORG_OWNER (403_OWNER_ONLY_CONTROL)
              </dd>
            </div>
          </dl>

          {/* Pre-unchecked PIA Attestation Checkbox (NPC Circular 2026-01) */}
          <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/40 p-4">
            <Checkbox
              id="ai-governance-pia-attest"
              checked={piaAttested}
              onCheckedChange={(checked) => {
                setPiaAttested(checked);
                setAiGuardAlert(null);
              }}
              className="mt-0.5"
            />
            <label
              htmlFor="ai-governance-pia-attest"
              className="cursor-pointer text-xs leading-relaxed text-foreground"
            >
              <strong className="font-semibold">
                NPC Circular 2026-01 Privacy Impact Assessment (PIA) Attestation:
              </strong>{" "}
              I attest that a Privacy Impact Assessment and employee
              transparency notice have been completed before enabling optional
              AI-assisted features, that human-in-the-loop review remains
              mandatory, and that every AI-assisted event will be tagged{" "}
              <code className="font-mono text-[11px]">
                aud_actor_type = AI_ASSISTED
              </code>
              .
            </label>
          </div>

          {!canManageAiGovernance ? (
            <div className="space-y-3">
              <div
                role="note"
                className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface-subtle/60 p-4 text-xs leading-relaxed text-muted-foreground"
              >
                <Lock
                  className="mt-0.5 size-4 shrink-0 text-brand-indigo"
                  aria-hidden="true"
                />
                <p>
                  <strong className="font-semibold text-foreground">
                    Owner-Only Governance Control ({activeMember.grp_code}):
                  </strong>{" "}
                  Global People Admins and DPOs may inspect AI governance
                  posture, but toggling{" "}
                  <code className="font-mono text-foreground">
                    org_ai_features_enabled
                  </code>{" "}
                  requires{" "}
                  <code className="font-mono text-foreground">
                    compliance.ai_governance.manage
                  </code>{" "}
                  held exclusively by an active{" "}
                  <code className="font-mono text-foreground">ORG_OWNER</code>.
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => handleToggleAi(true)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                <ShieldAlert className="size-4" aria-hidden="true" />
                <span>Test AI Governance Toggle (403 Owner-Only)</span>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {!organization.org_ai_features_enabled ? (
                <Button
                  type="button"
                  onClick={() => handleToggleAi(true)}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                >
                  <Cpu className="size-4" aria-hidden="true" />
                  <span>Enable Optional AI Features</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleToggleAi(false)}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-5 text-xs font-semibold text-foreground"
                >
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>Disable &amp; Return to Deterministic Mode</span>
                </Button>
              )}
            </div>
          )}

          {aiGuardAlert && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
            >
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                {aiGuardAlert.code && (
                  <p className="font-mono text-[11px] font-semibold">
                    {aiGuardAlert.code}
                  </p>
                )}
                <p className="leading-relaxed">{aiGuardAlert.message}</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* =====================================================================
       * DBNMS / ASIR PACKET INSPECTOR & PRINTABLE DIALOG
       * =================================================================== */}
      <Dialog
        open={inspectedPacket !== null}
        onOpenChange={(open) => {
          if (!open) setInspectedPacket(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6 sm:max-w-xl">
          {inspectedPacket && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                      inspectedPacket.isZeroIncidentDeclaration
                        ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                        : "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo"
                    )}
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>
                      {inspectedPacket.isZeroIncidentDeclaration
                        ? "Zero-Incident ASIR Declaration Packet"
                        : "DBNMS / ASIR Summary Packet"}
                    </span>
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {inspectedPacket.asir_id}
                  </Badge>
                </div>
                <DialogTitle className="pt-1 font-heading text-base font-semibold text-foreground">
                  {inspectedPacket.year} Annual Security Incident Report (DBNMS)
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  {inspectedPacket.org_name} · DPO: {inspectedPacket.dpo_name} ·{" "}
                  {inspectedPacket.statutoryBasis}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <p className="rounded-xl border border-border/80 bg-surface-subtle/50 p-3.5 text-xs leading-relaxed text-foreground">
                  {inspectedPacket.declarationStatement}
                </p>

                <dl className="divide-y divide-border/60 rounded-xl border border-border/80 bg-card px-4 text-xs">
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">Reporting Period</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.period_start_iso} to{" "}
                      {inspectedPacket.period_end_iso}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Statutory Filing Deadline
                    </dt>
                    <dd className="font-mono font-semibold text-brand-indigo">
                      {inspectedPacket.filing_deadline_iso} (March 31)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Total Recorded Incidents
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.totalIncidents} (
                      {inspectedPacket.notifiableBreachCount} notifiable ·{" "}
                      {inspectedPacket.nonNotifiableCount} non-notifiable)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      CIA Triad Breakdown
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      C: {inspectedPacket.ciaCounts.confidentiality} · I:{" "}
                      {inspectedPacket.ciaCounts.integrity} · A:{" "}
                      {inspectedPacket.ciaCounts.availability}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      SPI Incidents &amp; Affected Subjects
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.spiInvolvedCount} SPI ·{" "}
                      {inspectedPacket.totalAffectedSubjects} data subjects
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Remediation Status
                    </dt>
                    <dd className="text-right font-mono text-foreground">
                      {inspectedPacket.remediationStatus.triage} triage ·{" "}
                      {inspectedPacket.remediationStatus.investigating}{" "}
                      investigating ·{" "}
                      {inspectedPacket.remediationStatus.npcNotified} notified ·{" "}
                      {inspectedPacket.remediationStatus.contained} contained ·{" "}
                      {inspectedPacket.remediationStatus.closed} closed
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Manifest SHA-256 Digest
                    </dt>
                    <dd className="font-mono font-semibold text-brand-teal">
                      {inspectedPacket.manifestSha256}
                    </dd>
                  </div>
                </dl>
              </div>

              <DialogFooter className="-mx-6 -mb-6 mt-2 border-t border-border/60 bg-muted/40 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (typeof window !== "undefined") {
                      window.print();
                    }
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Printer className="size-4" aria-hidden="true" />
                  <span>Print Packet</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => setInspectedPacket(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-5 text-xs font-semibold"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
