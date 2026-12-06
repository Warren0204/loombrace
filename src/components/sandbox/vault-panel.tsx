"use client";

import * as React from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileSignature,
  HeartPulse,
  Lock,
  QrCode,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  XCircle,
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
import { Separator } from "@/components/ui/separator";
import {
  canToggleLegalHold,
  evaluateDocumentVerification,
  evaluateDocumentVisibility,
  hasCapability,
} from "@/lib/authz/sandbox-policy";
import {
  RETENTION_BADGE_META,
  SANDBOX_EMPLOYEES,
  type DocumentStatus,
  type OutboundLogChannel,
  type SandboxEmployeeDocument,
  type SandboxEsignEnvelope,
  type SandboxMemberGroupScope,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

type VaultFilter = "ALL" | DocumentStatus;

export interface VaultPanelProps {
  viewerScope: SandboxMemberGroupScope;
  documents: readonly SandboxEmployeeDocument[];
  envelopes: readonly SandboxEsignEnvelope[];
  onVerifyDocument: (docId: string) => void;
  onRequestResubmission: (docId: string) => void;
  onToggleLegalHold: (docId: string) => void;
  onSignTier1Envelope: (esgId: string) => void;
  onRecordEnfHandoff: (esgId: string, action: "EXPORT_PACKET" | "ARCHIVE_QR_PDFA") => void;
  onExportDolePacket: () => void;
  onAppendOutboundLog: (entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    summary: string;
    detail: string;
  }) => void;
  onAnnounce: (message: string) => void;
}

const STATUS_META: Record<
  DocumentStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  PENDING: {
    label: "Pending",
    badgeClass: "border-border bg-surface-subtle text-foreground",
    Icon: Clock,
  },
  SUBMITTED: {
    label: "Submitted",
    badgeClass:
      "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
    Icon: FileSignature,
  },
  NEEDS_RESUBMISSION: {
    label: "Needs Resubmission",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
  WAIVED: {
    label: "Waived",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: AlertTriangle,
  },
  VERIFIED: {
    label: "Verified",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  DISPOSED: {
    label: "Disposed",
    badgeClass: "border-border bg-muted text-muted-foreground",
    Icon: Archive,
  },
};

const FILTER_OPTIONS: readonly {
  readonly key: VaultFilter;
  readonly label: string;
}[] = [
  { key: "ALL", label: "All" },
  { key: "PENDING", label: "Pending" },
  { key: "SUBMITTED", label: "Submitted" },
  { key: "NEEDS_RESUBMISSION", label: "Needs Resubmission" },
  { key: "WAIVED", label: "Waived" },
  { key: "VERIFIED", label: "Verified" },
  { key: "DISPOSED", label: "Disposed" },
];

export function VaultPanel({
  viewerScope,
  documents,
  envelopes,
  onVerifyDocument,
  onRequestResubmission,
  onToggleLegalHold,
  onSignTier1Envelope,
  onRecordEnfHandoff,
  onExportDolePacket,
  onAppendOutboundLog,
  onAnnounce,
}: VaultPanelProps) {
  const [statusFilter, setStatusFilter] = React.useState<VaultFilter>("ALL");
  const [showPemeEnforcementPreview, setShowPemeEnforcementPreview] =
    React.useState(false);
  // Pre-unchecked consent checkbox per NPC Advisory 2025-02 (affirmative opt-in)
  const [tier1ConsentChecked, setTier1ConsentChecked] = React.useState(false);

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );

  const scopedVisibility = React.useMemo(() => {
    const visible: {
      doc: SandboxEmployeeDocument;
      requiresAal2Badge: boolean;
    }[] = [];
    let excludedHealthSpi = 0;
    let excludedOutOfOu = 0;

    for (const doc of documents) {
      const owner = employeeMap.get(doc.doc_emp_id);
      if (!owner) continue;
      const decision = evaluateDocumentVisibility(viewerScope, doc, owner);
      if (decision.allowed) {
        visible.push({
          doc,
          requiresAal2Badge: decision.requiresAal2Badge,
        });
      } else if (decision.code === "HEALTH_SPI_FORBIDDEN_403") {
        excludedHealthSpi += 1;
      } else if (decision.code === "OUT_OF_SCOPE") {
        excludedOutOfOu += 1;
      }
    }

    return { visible, excludedHealthSpi, excludedOutOfOu };
  }, [documents, employeeMap, viewerScope]);

  const countsByStatus = React.useMemo(() => {
    const counts: Record<VaultFilter, number> = {
      ALL: scopedVisibility.visible.length,
      PENDING: 0,
      SUBMITTED: 0,
      NEEDS_RESUBMISSION: 0,
      WAIVED: 0,
      VERIFIED: 0,
      DISPOSED: 0,
    };
    for (const item of scopedVisibility.visible) {
      counts[item.doc.doc_status] += 1;
    }
    return counts;
  }, [scopedVisibility.visible]);

  const filteredDocuments = React.useMemo(() => {
    if (statusFilter === "ALL") {
      return scopedVisibility.visible;
    }
    return scopedVisibility.visible.filter(
      (item) => item.doc.doc_status === statusFilter
    );
  }, [scopedVisibility.visible, statusFilter]);

  const tier1Envelope = envelopes.find(
    (env) => env.esg_tier === "TIER_1_RA8792"
  );
  const tier2Envelope = envelopes.find(
    (env) => env.esg_tier === "TIER_2_SC_ENF"
  );

  const canExportDole = hasCapability(viewerScope, "vault.dole_packet.export");
  const canManageEnf = hasCapability(viewerScope, "vault.enf_handoff.manage");
  const isScopedOuAdmin =
    !hasCapability(viewerScope, "vault.documents.view_tenant") &&
    hasCapability(viewerScope, "vault.documents.view_ou");
  const isHealthSpiRestrictedManager =
    !hasCapability(viewerScope, "vault.health_peme.read") &&
    hasCapability(viewerScope, "vault.documents.view_reports");

  const handleTogglePemeEnforcementPreview = () => {
    const next = !showPemeEnforcementPreview;
    setShowPemeEnforcementPreview(next);
    if (next) {
      onAppendOutboundLog({
        channel: "AUDIT",
        eventKey: "vault.health_peme.direct_fetch_blocked_403",
        summary:
          "Simulated direct HEALTH_PEME fetch returned 403 Forbidden (RA 10173 Sec. 26(b) / NPC AO 2019-010).",
        detail:
          "Zero sensitive clinical fields or record identifiers disclosed to PEOPLE_MANAGER.",
      });
      onAnnounce(
        "Expanded non-revealing 403 Forbidden enforcement preview for HEALTH_PEME records."
      );
    } else {
      onAnnounce("Collapsed HEALTH_PEME 403 enforcement preview.");
    }
  };

  return (
    <section
      id="vault-panel"
      aria-labelledby="vault-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Header & DOLE DO 238-23 Export */}
      <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-xs font-semibold text-accent-foreground"
            >
              Government 201 Vault · PH &amp; Global
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              Scope: {viewerScope.mgs_ou_materialized_path}
            </span>
          </div>
          <h1
            id="vault-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            201 Verification Queue &amp; Statutory Controls
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Enforces 4-tier statutory retention clocks (3Y DOLE, 4Y Civil, 5Y
            BIR, 20Y SSS), Anti-Self-Approval checks, Legal Hold disposal
            freezes, RA 10173 PEME isolation, and honest RA 8792 vs. SC ENF
            notarization tracks.
          </p>
        </div>

        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <Button
            type="button"
            disabled={!canExportDole}
            onClick={onExportDolePacket}
            className="min-h-11 min-w-11 gap-2 px-4 text-sm font-semibold"
          >
            <Download className="size-4" aria-hidden="true" />
            <span>Export DOLE DO 238-23 Packet</span>
          </Button>
          {!canExportDole && (
            <p className="text-xs text-muted-foreground">
              Requires ORG_OWNER or scoped PEOPLE_ADMIN export capability.
            </p>
          )}
        </div>
      </div>

      {/* OU Scoping Notice for Scoped PEOPLE_ADMIN (HRBP — Operations OU) */}
      {isScopedOuAdmin && (
        <div
          role="note"
          className="flex flex-col gap-2 rounded-xl border border-brand-indigo/30 bg-primary-subtle/60 p-4 text-xs text-foreground sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="mt-0.5 size-4 shrink-0 text-brand-indigo"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold text-brand-indigo">
                Scoped HRBP OU Boundary Active ({viewerScope.mgs_ou_materialized_path})
              </p>
              <p className="leading-relaxed text-foreground">
                Showing Operations / Wave 14 Delivery records only. Finance &amp;
                Executive OU records ({scopedVisibility.excludedOutOfOu} out-of-scope
                items) are hidden by{" "}
                <code className="font-mono">ou_materialized_path</code> scoping.
                Visible{" "}
                <code className="font-mono">HEALTH_PEME</code> rows display
                AAL2 MFA verification badges.
              </p>
            </div>
          </div>
          <Badge
            variant="outline"
            className="w-fit shrink-0 border-status-working-border bg-status-working-bg px-2.5 py-1 text-xs font-semibold text-status-working-fg"
          >
            AAL2 MFA Verified
          </Badge>
        </div>
      )}

      {/* RA 10173 Sec. 26(b) / NPC AO 2019-010 Live PEME Isolation Notice for PEOPLE_MANAGER */}
      {isHealthSpiRestrictedManager && (
        <Card className="border-2 border-status-overbreak-border bg-status-overbreak-bg/40 shadow-xs ring-0">
          <CardHeader className="p-5 pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-status-overbreak-border bg-card px-2.5 py-0.5 font-mono text-xs font-bold text-status-overbreak-fg">
                    <HeartPulse className="size-3.5" aria-hidden="true" />
                    <span>403 Forbidden · HEALTH_PEME Isolated</span>
                  </span>
                  <span className="font-mono text-xs font-semibold text-status-overbreak-fg">
                    RA 10173 Sec. 26(b) · NPC AO 2019-010
                  </span>
                </div>
                <CardTitle className="text-base font-semibold text-foreground">
                  Sensitive Health SPI Excluded from Manager View
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-foreground">
                  Pre-Employment Medical Exam (
                  <code className="font-mono font-semibold">HEALTH_PEME</code> /{" "}
                  <code className="font-mono font-semibold">
                    doc_is_health_spi = true
                  </code>
                  ) rows are strictly omitted for{" "}
                  <code className="font-mono font-semibold">PEOPLE_MANAGER</code>{" "}
                  actors — including direct reports. Direct API or document
                  fetches return{" "}
                  <code className="font-mono font-semibold">403 Forbidden</code>{" "}
                  to enforce Philippine Data Privacy Act sensitive personal
                  information isolation.
                </CardDescription>
              </div>

              <Button
                type="button"
                variant="outline"
                aria-expanded={showPemeEnforcementPreview}
                onClick={handleTogglePemeEnforcementPreview}
                className="min-h-11 min-w-11 shrink-0 gap-2 border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                {showPemeEnforcementPreview ? (
                  <EyeOff className="size-4" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
                <span>
                  {showPemeEnforcementPreview
                    ? "Hide 403 Enforcement Trace"
                    : "Preview 403 Enforcement"}
                </span>
              </Button>
            </div>
          </CardHeader>

          {showPemeEnforcementPreview && (
            <CardContent className="px-5 pt-0 pb-5">
              <div className="rounded-xl border border-status-overbreak-border bg-card p-4 font-mono text-xs text-foreground">
                <p className="font-semibold text-status-overbreak-fg">
                  Non-Revealing Policy Trace (Zero Clinical Data Disclosed)
                </p>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">
                  {JSON.stringify(
                    {
                      httpStatus: 403,
                      errorCode: "HEALTH_SPI_ISOLATED",
                      actorPermissionGroup: viewerScope.mgs_grp_code,
                      requiredCapability: "vault.health_peme.read + AAL2_MFA",
                      statutoryBasis: "RA 10173 Sec. 26(b) / NPC AO 2019-010",
                      clinicalPayload: null,
                      filenameRedacted: true,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            </CardContent>
          )}
        </Card>
      )}

      {/* Filterable Verification Queue */}
      <Card className="border border-border bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border bg-surface-subtle/60 p-5">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base font-semibold text-foreground">
                Document Verification Queue
              </CardTitle>
              <span className="font-mono text-xs text-muted-foreground">
                Showing {filteredDocuments.length} of{" "}
                {scopedVisibility.visible.length} scoped documents
              </span>
            </div>

            <div
              role="group"
              aria-label="Filter 201 documents by verification status"
              className="flex flex-wrap gap-2"
            >
              {FILTER_OPTIONS.map((opt) => {
                const selected = statusFilter === opt.key;
                return (
                  <Button
                    key={opt.key}
                    type="button"
                    variant={selected ? "default" : "outline"}
                    aria-pressed={selected}
                    onClick={() => {
                      setStatusFilter(opt.key);
                      onAnnounce(
                        `201 Vault filter set to ${opt.label}: ${countsByStatus[opt.key]} document${countsByStatus[opt.key] === 1 ? "" : "s"}.`
                      );
                    }}
                    className={cn(
                      "min-h-11 min-w-11 px-3 text-xs font-semibold",
                      !selected && "border-border-strong text-foreground"
                    )}
                  >
                    {opt.label} ({countsByStatus[opt.key]})
                  </Button>
                );
              })}
            </div>
          </div>
        </CardHeader>

        <CardContent className="divide-y divide-border p-0">
          {filteredDocuments.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No 201 documents match the selected status filter under your
              current scope.
            </div>
          ) : (
            filteredDocuments.map(({ doc, requiresAal2Badge }) => {
              const owner = employeeMap.get(doc.doc_emp_id);
              const statusMeta = STATUS_META[doc.doc_status];
              const StatusIcon = statusMeta.Icon;
              const retentionMeta = RETENTION_BADGE_META[doc.doc_retention_class];
              const verifyDecision = evaluateDocumentVerification(
                viewerScope,
                doc
              );
              const legalHoldAllowed = canToggleLegalHold(viewerScope, doc);
              const isSelfOwned = doc.doc_emp_id === viewerScope.mgs_emp_id;

              return (
                <article
                  key={doc.doc_id}
                  className={cn(
                    "flex flex-col gap-4 p-5 transition-colors lg:flex-row lg:items-start lg:justify-between",
                    doc.doc_is_health_spi && "bg-brand-teal-subtle/30",
                    doc.doc_legal_hold_active &&
                      "border-l-4 border-l-status-overbreak-fg"
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                          statusMeta.badgeClass
                        )}
                      >
                        <StatusIcon className="size-3.5" aria-hidden="true" />
                        <span>{statusMeta.label}</span>
                      </span>

                      <span
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2 py-0.5 font-mono text-xs font-bold text-foreground"
                        title={retentionMeta.statutoryNote}
                      >
                        <Scale className="size-3 text-brand-indigo" aria-hidden="true" />
                        <span>{retentionMeta.shortLabel}</span>
                      </span>

                      <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                        {doc.doc_jurisdiction} · {doc.doc_masked_ref}
                      </span>

                      {doc.doc_is_health_spi && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                          <HeartPulse className="size-3.5" aria-hidden="true" />
                          <span>HEALTH_PEME</span>
                        </span>
                      )}

                      {requiresAal2Badge && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                          <ShieldCheck className="size-3.5" aria-hidden="true" />
                          <span>AAL2 MFA Verified</span>
                        </span>
                      )}

                      {doc.doc_requires_notarization && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 text-xs font-semibold text-status-break-fg">
                          <Lock className="size-3.5" aria-hidden="true" />
                          <span>SC ENF Notarization Required</span>
                        </span>
                      )}

                      {doc.doc_legal_hold_active && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 text-xs font-bold text-status-overbreak-fg">
                          <ShieldAlert className="size-3.5" aria-hidden="true" />
                          <span>Legal Hold — Disposal Frozen</span>
                        </span>
                      )}

                      {doc.doc_status === "WAIVED" &&
                        doc.doc_waiver_days_remaining !== null && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 font-mono text-xs font-semibold text-status-break-fg">
                            <Clock className="size-3.5" aria-hidden="true" />
                            <span>
                              {doc.doc_waiver_days_remaining}d / 15d Waiver
                              Countdown
                            </span>
                          </span>
                        )}
                    </div>

                    <div>
                      <h2 className="text-sm font-semibold text-foreground sm:text-base">
                        {doc.doc_title}
                      </h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Employee:{" "}
                        <strong className="font-semibold text-foreground">
                          {owner?.emp_full_name ?? doc.doc_emp_id}
                        </strong>{" "}
                        ({owner?.emp_code}) · OU:{" "}
                        <code className="font-mono text-foreground">
                          {doc.doc_ou_materialized_path}
                        </code>{" "}
                        · Retain until{" "}
                        <span className="font-mono font-medium text-foreground">
                          {doc.doc_legal_hold_active
                            ? "FROZEN (Legal Hold)"
                            : doc.doc_retention_until}
                        </span>
                      </p>
                    </div>

                    {/* Status-specific audit metadata */}
                    {doc.doc_status === "NEEDS_RESUBMISSION" &&
                      doc.doc_rejection_reason && (
                        <div className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/50 px-3 py-2 text-xs text-status-overbreak-fg">
                          <strong>Resubmission Reason: </strong>
                          {doc.doc_rejection_reason}
                        </div>
                      )}

                    {doc.doc_status === "VERIFIED" && doc.doc_verified_by_name && (
                      <p className="text-xs font-medium text-status-working-fg">
                        Verified by {doc.doc_verified_by_name} on{" "}
                        <span className="font-mono">{doc.doc_verified_at}</span>{" "}
                        · {doc.doc_sha256_preview}
                      </p>
                    )}

                    {doc.doc_status === "DISPOSED" && doc.doc_disposed_at && (
                      <p className="text-xs text-muted-foreground">
                        Crypto-shredded on{" "}
                        <span className="font-mono">{doc.doc_disposed_at}</span>{" "}
                        after retention window expiry ({doc.doc_sha256_preview}).
                      </p>
                    )}

                    {doc.doc_legal_hold_active && doc.doc_legal_hold_reason && (
                      <p className="text-xs font-medium text-status-overbreak-fg">
                        Hold Note: {doc.doc_legal_hold_reason}
                      </p>
                    )}

                    {isSelfOwned &&
                      hasCapability(viewerScope, "vault.documents.verify") && (
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-status-break-border bg-status-break-bg/60 px-3 py-1.5 text-xs font-semibold text-status-break-fg">
                          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            Anti-Self-Approval Active: You cannot verify or
                            approve your own 201 document.
                          </span>
                        </div>
                      )}
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap lg:w-64 lg:shrink-0 lg:flex-col lg:items-stretch">
                    {doc.doc_status !== "VERIFIED" &&
                      doc.doc_status !== "DISPOSED" && (
                        <div className="flex flex-col gap-1">
                          <Button
                            type="button"
                            size="sm"
                            disabled={!verifyDecision.allowed}
                            onClick={() => onVerifyDocument(doc.doc_id)}
                            aria-describedby={
                              !verifyDecision.allowed
                                ? `verify-block-${doc.doc_id}`
                                : undefined
                            }
                            className="min-h-11 min-w-11 justify-center gap-1.5 px-3 text-xs font-semibold"
                          >
                            <CheckCircle2 className="size-4" aria-hidden="true" />
                            <span>Verify &amp; Approve</span>
                          </Button>
                          {!verifyDecision.allowed && (
                            <p
                              id={`verify-block-${doc.doc_id}`}
                              className="text-[11px] leading-snug text-muted-foreground"
                            >
                              {verifyDecision.reason}
                            </p>
                          )}
                        </div>
                      )}

                    {doc.doc_status === "SUBMITTED" &&
                      verifyDecision.allowed && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onRequestResubmission(doc.doc_id)}
                          className="min-h-11 min-w-11 justify-center gap-1.5 border-border-strong px-3 text-xs font-semibold text-foreground"
                        >
                          <RotateCcw className="size-4" aria-hidden="true" />
                          <span>Flag Resubmission</span>
                        </Button>
                      )}

                    <Button
                      type="button"
                      variant={doc.doc_legal_hold_active ? "default" : "outline"}
                      size="sm"
                      disabled={!legalHoldAllowed}
                      aria-pressed={doc.doc_legal_hold_active}
                      onClick={() => onToggleLegalHold(doc.doc_id)}
                      className={cn(
                        "min-h-11 min-w-11 justify-center gap-1.5 px-3 text-xs font-semibold",
                        doc.doc_legal_hold_active
                          ? "bg-status-overbreak-fg text-white hover:bg-status-overbreak-fg/90"
                          : "border-border-strong text-foreground"
                      )}
                    >
                      <Scale className="size-4" aria-hidden="true" />
                      <span>
                        {doc.doc_legal_hold_active
                          ? "Release Legal Hold"
                          : "Place Legal Hold"}
                      </span>
                    </Button>
                  </div>
                </article>
              );
            })
          )}
        </CardContent>
      </Card>

      <Separator />

      {/* Tier-1 RA 8792 E-Sign vs. Tier-2 SC A.M. No. 24-10-14-SC ENF Notarization */}
      <div className="space-y-3">
        <div>
          <h2 className="font-heading text-lg font-bold tracking-tight text-foreground">
            Statutory Execution Tracks: Tier-1 RA 8792 vs. Tier-2 SC ENF
            Notarization
          </h2>
          <p className="text-xs text-muted-foreground">
            Loombrace cleanly separates routine electronic signatures from
            instruments requiring physical or SC-accredited Electronic
            Notarization Facility (ENF) execution.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Tier-1 RA 8792 Card */}
          {tier1Envelope && (
            <Card className="flex flex-col justify-between border border-border bg-card shadow-xs ring-0">
              <CardHeader className="space-y-2 border-b border-border bg-surface-subtle/50 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className="border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo"
                  >
                    Tier-1 · RA 8792 Electronic Signature
                  </Badge>
                  <span className="font-mono text-[11px] font-semibold text-muted-foreground">
                    NPC Adv. 2025-02
                  </span>
                </div>
                <CardTitle className="text-base font-semibold text-foreground">
                  {tier1Envelope.esg_title}
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  {tier1Envelope.esg_statutory_basis}
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4 p-5">
                <div className="rounded-xl border border-border bg-background p-3.5 text-xs">
                  <p className="font-semibold text-foreground">
                    Document SHA-256 Digest Preview
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                    {tier1Envelope.esg_sha256_hash}
                  </p>
                </div>

                {/* Pre-unchecked RA 10173 & RA 8792 Affirmative Consent Checkbox */}
                <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5">
                  <Checkbox
                    id="tier1-esign-consent"
                    checked={tier1ConsentChecked}
                    disabled={tier1Envelope.esg_signed}
                    onCheckedChange={(checked) => {
                      setTier1ConsentChecked(checked);
                      onAnnounce(
                        checked
                          ? "RA 10173 privacy and RA 8792 electronic signature consent checked."
                          : "RA 10173 privacy and RA 8792 electronic signature consent unchecked."
                      );
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="tier1-esign-consent"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong>Affirmative Consent (Pre-Unchecked):</strong> I
                    acknowledge the{" "}
                    <strong className="text-brand-indigo">RA 10173</strong> Data
                    Privacy Notice and freely consent to execute this document
                    electronically under{" "}
                    <strong className="text-brand-indigo">RA 8792</strong>{" "}
                    (NPC Advisory 2025-02 — affirmative opt-in required).
                  </label>
                </div>

                {tier1Envelope.esg_signed ? (
                  <div className="flex items-center gap-2 rounded-xl border border-status-working-border bg-status-working-bg px-3.5 py-3 text-xs font-semibold text-status-working-fg">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      Executed via Tier-1 RA 8792 on{" "}
                      <span className="font-mono">
                        {tier1Envelope.esg_signed_at}
                      </span>
                    </span>
                  </div>
                ) : (
                  <Button
                    type="button"
                    disabled={!tier1ConsentChecked}
                    onClick={() => onSignTier1Envelope(tier1Envelope.esg_id)}
                    className="min-h-11 w-full justify-center gap-2 text-sm font-semibold"
                  >
                    <FileSignature className="size-4" aria-hidden="true" />
                    <span>Execute Tier-1 RA 8792 E-Sign</span>
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {/* Tier-2 SC A.M. No. 24-10-14-SC ENF Notarization Card */}
          {tier2Envelope && (
            <Card className="flex flex-col justify-between border-2 border-status-break-border bg-card shadow-xs ring-0">
              <CardHeader className="space-y-2 border-b border-border bg-status-break-bg/40 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge
                    variant="outline"
                    className="border-status-break-border bg-card px-2.5 py-0.5 text-xs font-semibold text-status-break-fg"
                  >
                    Tier-2 · tpl_requires_notarization = true
                  </Badge>
                  <span className="font-mono text-[11px] font-bold text-status-break-fg">
                    SC A.M. No. 24-10-14-SC
                  </span>
                </div>
                <CardTitle className="text-base font-semibold text-foreground">
                  {tier2Envelope.esg_title}
                </CardTitle>
                <CardDescription className="text-xs text-status-break-fg">
                  Native e-sign is permanently disabled for notarization-bound
                  instruments.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-4 p-5">
                {/* Unremovable Statutory Banner */}
                <div
                  role="alert"
                  className="rounded-xl border border-status-break-border bg-status-break-bg p-3.5 text-xs leading-relaxed text-status-break-fg"
                >
                  <p className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      Mandatory Statutory Notice — SC A.M. No. 24-10-14-SC
                    </span>
                  </p>
                  <p className="mt-1">
                    Under the Supreme Court Rules on Electronic Notarization (
                    <strong>SC A.M. No. 24-10-14-SC</strong>), instruments
                    requiring notarization cannot be executed via standard RA
                    8792 e-sign. Route this packet to a physical Notary Public
                    or an SC-accredited Electronic Notarization Facility (ENF):{" "}
                    <strong>
                      {tier2Envelope.esg_enf_accredited_providers.join(", ")}
                    </strong>
                    .
                  </p>
                </div>

                {/* Hard-Disabled Native E-Sign Button */}
                <div className="space-y-1">
                  <Button
                    type="button"
                    variant="outline"
                    disabled
                    aria-disabled="true"
                    className="min-h-11 w-full justify-center gap-2 border-border-strong text-xs font-semibold"
                  >
                    <Lock className="size-4" aria-hidden="true" />
                    <span>Native E-Sign Disabled (Notarization Required)</span>
                  </Button>
                </div>

                {/* Archived QR-Sealed PDF/A Handoff Slot */}
                <div className="rounded-xl border border-dashed border-border-strong bg-background p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <QrCode
                          className="size-4 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>Archived QR-Sealed PDF/A Handoff Slot</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tier2Envelope.esg_qr_sealed_pdfa_ref
                          ? `Archived sealed return: ${tier2Envelope.esg_qr_sealed_pdfa_ref} · Ready for 4Y Civil retention.`
                          : "Export unsigned packet for Twala / QLegal / NotarizeIT, then archive the returned QR-sealed PDF/A."}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!canManageEnf}
                      onClick={() =>
                        onRecordEnfHandoff(
                          tier2Envelope.esg_id,
                          "EXPORT_PACKET"
                        )
                      }
                      className="min-h-11 flex-1 border-border-strong px-3 text-xs font-semibold text-foreground"
                    >
                      Generate ENF Handoff Packet
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        !canManageEnf || Boolean(tier2Envelope.esg_qr_sealed_pdfa_ref)
                      }
                      onClick={() =>
                        onRecordEnfHandoff(
                          tier2Envelope.esg_id,
                          "ARCHIVE_QR_PDFA"
                        )
                      }
                      className="min-h-11 flex-1 px-3 text-xs font-semibold"
                    >
                      {tier2Envelope.esg_qr_sealed_pdfa_ref
                        ? "QR-Sealed PDF/A Archived"
                        : "Attach QR-Sealed PDF/A"}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </section>
  );
}
