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
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  AiGovernanceStateDto,
  AiPiaAttestationDto,
} from "@/modules/ai-governance/service";

export interface ComplianceAsirAiTabProps {
  readonly onNotify: (notice: ComplianceNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const REPORTING_YEAR_ITEMS: Record<string, string> = {
  "2026": "2026 (Current Year · Populated Register)",
  "2025": "2025 (Prior Year · Zero-Incident ASIR Declaration)",
};

const FALLBACK_SCOPE_CATALOG = [
  {
    scope: "DOC_OCR_BLUR",
    label: "201 Document OCR & Blur Pre-Check",
    description:
      "Advisory legibility, sharpness, and non-SPI category pre-check on CLEAN 201 uploads. HEALTH_PEME clinical files are permanently excluded.",
    availability: "AVAILABLE" as const,
  },
  {
    scope: "COMPLIANCE_EXPLAINER",
    label: "Compliance Policy Explainer",
    description:
      "Guided statutory citation summaries for HR administrators with mandatory human sign-off.",
    availability: "UNAVAILABLE" as const,
  },
  {
    scope: "ANOMALY_DIGEST",
    label: "Audit & Security Anomaly Digest",
    description:
      "Summarized DPO triage digests over append-only security and access events.",
    availability: "UNAVAILABLE" as const,
  },
  {
    scope: "HANDBOOK_RAG",
    label: "Employee Handbook Knowledge Assistant",
    description:
      "Citation-grounded Q&A over published organization handbooks and policies.",
    availability: "UNAVAILABLE" as const,
  },
] as const;

function defaultNextYearIsoDate(): string {
  const next = new Date();
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next.toISOString().slice(0, 10);
}

export function ComplianceAsirAiTab({ onNotify }: ComplianceAsirAiTabProps) {
  const {
    isLiveMode,
    activeMember,
    organization,
    securityIncidents,
    asirPackets,
    generateDbnmsAsirPacket,
    toggleAiGovernanceFeature,
    refreshWorkspaceState,
  } = useWorkspaceState();

  const [selectedYear, setSelectedYear] = React.useState<string>("2026");
  const [inspectedPacket, setInspectedPacket] =
    React.useState<WorkspaceDbnmsAsirPacket | null>(null);

  // Live AI Governance & NPC Circular No. 2026-01 PIA ledger state
  const [aiGovernance, setAiGovernance] =
    React.useState<AiGovernanceStateDto | null>(null);
  const [aiLoading, setAiLoading] = React.useState(false);
  const [aiSubmitting, setAiSubmitting] = React.useState(false);

  // PIA form fields + 3 strictly pre-unchecked NPC Circular No. 2026-01 checkboxes
  const [piaReferenceCode, setPiaReferenceCode] =
    React.useState("PIA-2026-001");
  const [piaDpoName, setPiaDpoName] = React.useState("Camille Soriano");
  const [piaNextReviewDate, setPiaNextReviewDate] = React.useState(
    defaultNextYearIsoDate
  );
  const [zeroTrainingAttested, setZeroTrainingAttested] = React.useState(false);
  const [healthSpiExcludedAttested, setHealthSpiExcludedAttested] =
    React.useState(false);
  const [humanGateAttested, setHumanGateAttested] = React.useState(false);

  // Revoke PIA dialog state
  const [revokeDialogOpen, setRevokeDialogOpen] = React.useState(false);
  const [revokeReason, setRevokeReason] = React.useState("");

  const [aiGuardAlert, setAiGuardAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const loadAiGovernance = React.useCallback(async () => {
    if (!isLiveMode) return;
    setAiLoading(true);
    try {
      const response = await fetch("/api/workspace/ai/governance", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (response.ok) {
        const data = (await response.json()) as AiGovernanceStateDto;
        setAiGovernance(data);
      }
    } finally {
      setAiLoading(false);
    }
  }, [isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode) return;
    let cancelled = false;
    void fetch("/api/workspace/ai/governance", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as AiGovernanceStateDto;
          if (!cancelled) {
            setAiGovernance(data);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLiveMode]);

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

  const aiEnabled =
    aiGovernance?.orgAiFeaturesEnabled ?? organization.org_ai_features_enabled;
  const activePia: AiPiaAttestationDto | null = aiGovernance?.activePia ?? null;
  const piaHistory: readonly AiPiaAttestationDto[] =
    aiGovernance?.piaHistory ?? [];
  const scopeCatalog = aiGovernance?.scopeCatalog ?? FALLBACK_SCOPE_CATALOG;
  const providerMode = aiGovernance?.providerMode ?? "deterministic";
  const telemetry = aiGovernance?.telemetry ?? {
    totalPrechecks: 0,
    pendingReviewCount: 0,
    humanAcceptedCount: 0,
    humanDismissedCount: 0,
    supersededCount: 0,
    clearCount: 0,
    borderlineCount: 0,
    blurryOrUnreadableCount: 0,
  };

  const canManageAiGovernance =
    (aiGovernance?.canManagePia ??
      (activeMember.isOwner &&
        activeMember.capabilities.has("compliance.ai_governance.manage"))) &&
    activeMember.isOwner;

  const handleGeneratePacket = async () => {
    const result = await generateDbnmsAsirPacket(parsedYear);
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

  const handleActivatePia = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (
      !zeroTrainingAttested ||
      !healthSpiExcludedAttested ||
      !humanGateAttested
    ) {
      const msg =
        "Check all three NPC Circular No. 2026-01 PIA attestations before enabling optional AI features.";
      setAiGuardAlert({ code: "422_PIA_ATTESTATION_REQUIRED", message: msg });
      onNotify({
        tone: "error",
        code: "422_PIA_ATTESTATION_REQUIRED",
        message: msg,
      });
      return;
    }

    if (!isLiveMode) {
      const localRes = await toggleAiGovernanceFeature({
        nextEnabled: true,
        piaAttested: true,
      });
      if (!localRes.ok) {
        setAiGuardAlert({ code: localRes.code, message: localRes.message });
        onNotify({
          tone: "error",
          code: localRes.code,
          message: localRes.message,
        });
        return;
      }
      setAiGuardAlert(null);
      onNotify({ tone: "success", message: localRes.message });
      return;
    }

    setAiSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>("/api/workspace/ai/pia", "POST", {
        piaReferenceCode: piaReferenceCode.trim(),
        piaDpoName: piaDpoName.trim(),
        piaNextReviewDueAt: piaNextReviewDate,
        enabledScopes: ["DOC_OCR_BLUR"],
        zeroTrainingAttested,
        healthSpiExcludedAttested,
        humanGateAttested,
      });

      if (!res.ok) {
        const msg =
          res.data.message ?? "Unable to activate NPC Circular No. 2026-01 PIA.";
        setAiGuardAlert({ code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      setAiGuardAlert(null);
      await Promise.all([loadAiGovernance(), refreshWorkspaceState()]);
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          "Recorded PIA attestation and enabled Document Quality Pre-Check.",
      });
    } finally {
      setAiSubmitting(false);
    }
  };

  const handleConfirmRevokePia = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const cleaned = revokeReason.trim();
    if (cleaned.length < 8) {
      setAiGuardAlert({
        code: "422_INVALID_REQUEST_BODY",
        message: "Provide a revocation reason of at least 8 characters.",
      });
      return;
    }

    if (!isLiveMode) {
      const localRes = await toggleAiGovernanceFeature({
        nextEnabled: false,
        piaAttested: false,
      });
      setRevokeDialogOpen(false);
      setRevokeReason("");
      setZeroTrainingAttested(false);
      setHealthSpiExcludedAttested(false);
      setHumanGateAttested(false);
      onNotify({
        tone: localRes.ok ? "success" : "error",
        code: localRes.code,
        message: localRes.message,
      });
      return;
    }

    setAiSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>("/api/workspace/ai/pia/revoke", "POST", {
        revokeReason: cleaned,
      });

      if (!res.ok) {
        const msg = res.data.message ?? "Unable to revoke active PIA.";
        setAiGuardAlert({ code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      setAiGuardAlert(null);
      setRevokeDialogOpen(false);
      setRevokeReason("");
      setZeroTrainingAttested(false);
      setHealthSpiExcludedAttested(false);
      setHumanGateAttested(false);
      await Promise.all([loadAiGovernance(), refreshWorkspaceState()]);
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          "Revoked active PIA and returned workspace to Deterministic Mode.",
      });
    } finally {
      setAiSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. DBNMS / ASIR Annual Security Incident Report Export */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full border border-primary/30 bg-primary-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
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
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 p-4 sm:flex-row sm:items-end sm:justify-between">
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
                  className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/40 p-4 sm:flex-row sm:items-center sm:justify-between"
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
                            : "border-primary/30 bg-primary-subtle text-primary"
                        )}
                      >
                        {pkt.isZeroIncidentDeclaration
                          ? "Zero-Incident ASIR Declaration"
                          : `${pkt.year} Annual ASIR Summary`}
                      </Badge>
                      <span className="font-mono text-[11px] text-primary">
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

      {/* 2. Optional AI Features & NPC Circular No. 2026-01 PIA Governance */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    aiEnabled
                      ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  {aiEnabled ? (
                    <Cpu className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {aiEnabled
                      ? "Opt-In Active"
                      : "Disabled by Default — Deterministic Mode Active"}
                  </span>
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                >
                  NPC Circular No. 2026-01 ·{" "}
                  {providerMode === "deterministic"
                    ? "Zero-Egress Engine"
                    : "External ZDR Provider"}
                </Badge>
              </div>

              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Optional AI Features &amp; NPC Circular No. 2026-01 PIA
                  Governance
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Governs organization-wide{" "}
                <code className="font-mono text-[11px] text-foreground">
                  org_ai_features_enabled
                </code>{" "}
                backed by an immutable Privacy Impact Assessment (PIA) ledger.
                By default, Loombrace runs in strict deterministic mode with
                zero automated decision-making, permanent exclusion of{" "}
                <code className="font-mono text-[11px] text-foreground">
                  HEALTH_PEME
                </code>{" "}
                clinical records, and mandatory human-in-the-loop review.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 p-5 sm:p-6">
          {/* Posture & Aggregate Telemetry Frame (Zero PII) */}
          <dl className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-subtle/40 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Organization Posture
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                {aiEnabled ? "OPT_IN_ACTIVE" : "DETERMINISTIC_ONLY"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Active PIA Record
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                {activePia
                  ? `${activePia.piaReferenceCode} (DPO: ${activePia.piaDpoName})`
                  : aiLoading
                    ? "Checking ledger..."
                    : "None Recorded"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Next Annual PIA Review
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                {activePia
                  ? activePia.piaNextReviewDueAt.slice(0, 10)
                  : "Not Scheduled"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Pre-Check Telemetry
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                {telemetry.totalPrechecks} total ·{" "}
                {telemetry.pendingReviewCount} pending
              </dd>
            </div>
          </dl>

          {/* Governed AI Capability Scopes */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold tracking-tight text-foreground">
              Governed AI Feature Scopes
            </h3>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {scopeCatalog.map((entry) => {
                const isScopeEnabled =
                  aiEnabled &&
                  Boolean(activePia?.piaEnabledScopes.includes(entry.scope));
                const isAvailable = entry.availability === "AVAILABLE";
                return (
                  <li
                    key={entry.scope}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {entry.label}
                      </span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                          isScopeEnabled
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : isAvailable
                              ? "border-primary/30 bg-primary-subtle text-primary"
                              : "border-border bg-muted text-muted-foreground"
                        )}
                      >
                        {isScopeEnabled
                          ? "Active"
                          : isAvailable
                            ? "Available on PIA Opt-In"
                            : "Unavailable"}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {entry.description}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Governance Action Section: ORG_OWNER vs Read-Only Global PEOPLE_ADMIN (DPO) */}
          {!canManageAiGovernance ? (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs leading-relaxed text-muted-foreground"
            >
              <Lock
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-mono text-[11px] font-semibold text-foreground">
                  403_OWNER_ONLY_CONTROL · Read-Only DPO View (
                  {activeMember.grp_code})
                </p>
                <p>
                  Global People Admins and Data Protection Officers may audit
                  PIA status, review dates, and aggregate pre-check telemetry,
                  but activating or revoking optional AI features requires an
                  active{" "}
                  <code className="font-mono text-foreground">ORG_OWNER</code>{" "}
                  with fresh AAL2 MFA verification.
                </p>
              </div>
            </div>
          ) : !aiEnabled ? (
            <form
              onSubmit={handleActivatePia}
              className="space-y-4 rounded-xl border border-border bg-surface-subtle/30 p-5"
            >
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">
                  Record NPC Circular No. 2026-01 PIA Attestation
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Complete the DPO PIA reference details and explicitly attest
                  all three privacy safeguards to enable{" "}
                  <strong className="text-foreground">
                    201 Document OCR &amp; Blur Pre-Check
                  </strong>{" "}
                  (requires fresh AAL2 verification within 5 minutes).
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-ref-code"
                    className="block text-xs font-semibold text-foreground"
                  >
                    PIA Reference Code
                  </label>
                  <input
                    id="ai-pia-ref-code"
                    type="text"
                    required
                    minLength={3}
                    maxLength={64}
                    value={piaReferenceCode}
                    onChange={(e) => setPiaReferenceCode(e.target.value)}
                    placeholder="PIA-2026-001"
                    className={cn(INPUT_CLASS, "font-mono text-xs")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-dpo-name"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Data Protection Officer (DPO) Name
                  </label>
                  <input
                    id="ai-pia-dpo-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    value={piaDpoName}
                    onChange={(e) => setPiaDpoName(e.target.value)}
                    placeholder="Named DPO full name"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-review-date"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Next Annual Review Date
                  </label>
                  <input
                    id="ai-pia-review-date"
                    type="date"
                    required
                    value={piaNextReviewDate}
                    onChange={(e) => setPiaNextReviewDate(e.target.value)}
                    className={cn(INPUT_CLASS, "font-mono text-xs")}
                  />
                </div>
              </div>

              {/* 3 Pre-Unchecked NPC Circular No. 2026-01 Attestation Checkboxes */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-semibold text-foreground">
                  Mandatory Privacy &amp; Human-in-the-Loop Attestations
                </legend>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-zero-training"
                    checked={zeroTrainingAttested}
                    onCheckedChange={(checked) => {
                      setZeroTrainingAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-zero-training"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      Zero Model Training &amp; Zero Retention:
                    </strong>{" "}
                    I attest that employee 201 documents processed for legibility
                    pre-checks will never be retained by third-party AI vendors
                    or used for model training.
                  </label>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-health-spi"
                    checked={healthSpiExcludedAttested}
                    onCheckedChange={(checked) => {
                      setHealthSpiExcludedAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-health-spi"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      HEALTH_PEME Clinical SPI Exclusion (RA 10173 Sec. 26(b)):
                    </strong>{" "}
                    I acknowledge that medical examination records (
                    <code className="font-mono text-[11px]">HEALTH_PEME</code>)
                    are permanently blocked from AI inspection at the
                    application and database trigger layers.
                  </label>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-human-gate"
                    checked={humanGateAttested}
                    onCheckedChange={(checked) => {
                      setHumanGateAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-human-gate"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      Mandatory Human-in-the-Loop Gate (NPC Circular No.
                      2026-01):
                    </strong>{" "}
                    I attest that employee transparency notices are in place, AI
                    outputs remain strictly advisory until explicitly accepted
                    or dismissed by a human HR reviewer, and every AI-assisted
                    action is logged as{" "}
                    <code className="font-mono text-[11px]">
                      aud_actor_type = AI_ASSISTED
                    </code>
                    .
                  </label>
                </div>
              </fieldset>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={aiSubmitting}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                >
                  <Cpu className="size-4" aria-hidden="true" />
                  <span>
                    {aiSubmitting
                      ? "Recording PIA Attestation..."
                      : "Record PIA & Enable Document Pre-Check"}
                  </span>
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl border border-status-break-border bg-status-break-bg/40 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-foreground">
                  Active PIA Governance ({activePia?.piaReferenceCode ?? "OPT-IN"})
                </p>
                <p className="leading-relaxed text-muted-foreground">
                  Revoking immediately sets{" "}
                  <code className="font-mono text-foreground">
                    org_ai_features_enabled = false
                  </code>{" "}
                  and blocks all new document pre-checks while preserving
                  immutable review history.
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                disabled={aiSubmitting}
                onClick={() => {
                  setRevokeReason("");
                  setRevokeDialogOpen(true);
                }}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>Revoke PIA &amp; Disable AI</span>
              </Button>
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

          {piaHistory.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">
                PIA Attestation Ledger History ({piaHistory.length})
              </h3>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-xs">
                {piaHistory.map((item) => (
                  <li
                    key={item.piaId}
                    className="flex flex-col gap-1.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">
                          {item.piaReferenceCode}
                        </span>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2 py-0 text-[10px] font-semibold",
                            item.piaStatus === "ACTIVE"
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : "border-border bg-muted text-muted-foreground"
                          )}
                        >
                          {item.piaStatus}
                        </Badge>
                        <span className="text-muted-foreground">
                          DPO: {item.piaDpoName}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Approved by {item.piaApprovedByName} on{" "}
                        {item.piaApprovedAt.slice(0, 10)} · Scopes:{" "}
                        {item.piaEnabledScopes.join(", ")}
                        {item.piaRevokedAt
                          ? ` · Revoked ${item.piaRevokedAt.slice(0, 10)}`
                          : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* =====================================================================
       * REVOKE PIA & DISABLE AI DIALOG
       * =================================================================== */}
      <Dialog open={revokeDialogOpen} onOpenChange={setRevokeDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleConfirmRevokePia} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="font-heading text-base font-semibold text-foreground">
                Revoke Active PIA &amp; Return to Deterministic Mode
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                This immediately transitions the active PIA record to{" "}
                <code className="font-mono text-foreground">REVOKED</code>, sets{" "}
                <code className="font-mono text-foreground">
                  org_ai_features_enabled = false
                </code>
                , and blocks all subsequent document pre-checks.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <label
                htmlFor="ai-pia-revoke-reason"
                className="block text-xs font-semibold text-foreground"
              >
                Revocation Reason (minimum 8 characters)
              </label>
              <textarea
                id="ai-pia-revoke-reason"
                rows={3}
                required
                minLength={8}
                maxLength={500}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Document the DPO or Owner reason for pausing optional AI document pre-checks..."
                className={cn(INPUT_CLASS, "min-h-24")}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRevokeDialogOpen(false)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={aiSubmitting}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
              >
                {aiSubmitting ? "Revoking..." : "Confirm Revoke & Disable AI"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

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
                        : "border-primary/30 bg-primary-subtle text-primary"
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
                <p className="rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs leading-relaxed text-foreground">
                  {inspectedPacket.declarationStatement}
                </p>

                <dl className="divide-y divide-border rounded-xl border border-border bg-card px-4 text-xs">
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
                    <dd className="font-mono font-semibold text-primary">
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

              <DialogFooter className="-mx-6 -mb-6 mt-2 border-t border-border bg-muted/40 px-6 py-4">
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
