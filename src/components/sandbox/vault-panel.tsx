"use client";

import * as React from "react";
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Eye,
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
  onRecordEnfHandoff: (
    esgId: string,
    action: "EXPORT_PACKET" | "ARCHIVE_QR_PDFA"
  ) => void;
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
    badgeClass: "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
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
  { key: "SUBMITTED", label: "Submitted" },
  { key: "NEEDS_RESUBMISSION", label: "Needs Resubmission" },
  { key: "PENDING", label: "Pending" },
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
  const [inspectedDocId, setInspectedDocId] = React.useState<string | null>(
    null
  );
  const [pemeDialogOpen, setPemeDialogOpen] = React.useState(false);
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

  const inspectedItem = React.useMemo(() => {
    if (!inspectedDocId) return null;
    return (
      scopedVisibility.visible.find(
        (item) => item.doc.doc_id === inspectedDocId
      ) ?? null
    );
  }, [inspectedDocId, scopedVisibility.visible]);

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

  const handleOpenInspector = (docId: string, title: string) => {
    setInspectedDocId(docId);
    setTier1ConsentChecked(false);
    onAnnounce(`Opened 201 document inspector for ${title}.`);
  };

  const handlePemeDialogChange = (open: boolean) => {
    setPemeDialogOpen(open);
    if (open) {
      onAppendOutboundLog({
        channel: "AUDIT",
        eventKey: "vault.health_peme.direct_fetch_blocked_403",
        summary:
          "Simulated direct HEALTH_PEME fetch returned 403 Forbidden (RA 10173 Sec. 26(b) / NPC AO 2019-010).",
        detail:
          "Zero sensitive clinical fields or record identifiers disclosed to PEOPLE_MANAGER.",
      });
      onAnnounce(
        "Opened non-revealing 403 Forbidden enforcement trace for PEME medical records."
      );
    }
  };

  const inspectedDoc = inspectedItem?.doc ?? null;
  const inspectedOwner = inspectedDoc
    ? employeeMap.get(inspectedDoc.doc_emp_id) ?? null
    : null;
  const inspectedLinkedEnvelope = inspectedDoc
    ? envelopes.find((env) => env.esg_doc_id === inspectedDoc.doc_id) ?? null
    : null;
  const inspectedVerifyDecision = inspectedDoc
    ? evaluateDocumentVerification(viewerScope, inspectedDoc)
    : null;
  const inspectedLegalHoldAllowed = inspectedDoc
    ? canToggleLegalHold(viewerScope, inspectedDoc)
    : false;
  const inspectedIsSelfOwned =
    inspectedDoc !== null && inspectedDoc.doc_emp_id === viewerScope.mgs_emp_id;

  return (
    <section
      id="vault-panel"
      aria-labelledby="vault-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Clean Header: Title + 1-line Description + 1 Primary Action */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1
            id="vault-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            201 Document Vault
          </h1>
          <p className="text-sm text-muted-foreground">
            Verify employee dossiers with 4-tier retention clocks, Legal Hold
            locks, and RA 8792 / SC ENF execution tracks.
          </p>
        </div>

        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button
            type="button"
            disabled={!canExportDole}
            onClick={onExportDolePacket}
            className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg px-4 text-sm font-semibold"
          >
            <Download className="size-4" aria-hidden="true" />
            <span>Export DOLE DO 238-23 Packet</span>
          </Button>
          {!canExportDole && (
            <p className="text-xs text-muted-foreground">
              Available to Org Owner and Scoped HRBP roles.
            </p>
          )}
        </div>
      </div>

      {/* Calm OU Scoping Callout for Scoped HRBP */}
      {isScopedOuAdmin && (
        <div
          role="note"
          className="flex flex-col gap-3 rounded-xl border border-brand-indigo/25 bg-primary-subtle/50 px-5 py-4 text-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="mt-0.5 size-4 shrink-0 text-brand-indigo"
              aria-hidden="true"
            />
            <p className="leading-relaxed text-foreground">
              <strong className="font-semibold text-brand-indigo">
                Operations OU scope active:
              </strong>{" "}
              Showing Operations / Wave 14 records only (
              {scopedVisibility.excludedOutOfOu} Finance &amp; Executive items
              hidden). Click any PEME record to view its AAL2 MFA seal.
            </p>
          </div>
          <span className="inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
            <ShieldCheck className="size-3" aria-hidden="true" />
            <span>AAL2 MFA Verified</span>
          </span>
        </div>
      )}

      {/* Calm, Unmistakable PEME Health SPI Isolation Notice for People Managers */}
      {isHealthSpiRestrictedManager && (
        <div
          role="note"
          className="flex flex-col gap-4 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/40 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-status-overbreak-bg text-status-overbreak-fg">
              <HeartPulse className="size-4" aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                Medical Records Isolated from Manager View (403 Forbidden)
              </p>
              <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Pre-Employment Medical Exam (PEME) files are omitted for People
                Managers — including direct reports — to enforce RA 10173 Sec.
                26(b) and NPC AO 2019-010 sensitive health data isolation.
              </p>
            </div>
          </div>

          <Dialog open={pemeDialogOpen} onOpenChange={handlePemeDialogChange}>
            <DialogTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                />
              }
            >
              <Eye className="size-4" aria-hidden="true" />
              <span>Inspect 403 Trace</span>
            </DialogTrigger>

            <DialogContent className="bg-card p-6 sm:max-w-md">
              <DialogHeader className="pr-8">
                <DialogTitle className="text-base font-semibold text-foreground">
                  403 Forbidden — Health SPI Enforcement
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                  Direct requests for PEME medical records fail closed with zero
                  clinical fields or filenames disclosed.
                </DialogDescription>
              </DialogHeader>
              <pre className="overflow-x-auto rounded-lg bg-muted/60 p-4 font-mono text-[11px] leading-relaxed text-foreground">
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
            </DialogContent>
          </Dialog>
        </div>
      )}

      {/* Segmented Filter Bar + Airy Document Table */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex flex-col gap-3 border-b border-border/60 p-4 sm:px-6 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Verification Queue
            </h2>
            <span className="text-xs text-muted-foreground tabular-nums">
              Showing {filteredDocuments.length} of{" "}
              {scopedVisibility.visible.length} records
            </span>
          </div>

          <div
            role="group"
            aria-label="Filter 201 documents by verification status"
            className="flex flex-wrap gap-1.5"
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
                    "min-h-11 rounded-lg px-3 text-xs font-medium",
                    !selected &&
                      "border-border-strong bg-card text-foreground"
                  )}
                >
                  <span>{opt.label}</span>
                  <span
                    className={cn(
                      "ml-1.5 font-mono text-[11px] tabular-nums",
                      selected ? "text-primary-foreground/85" : "text-muted-foreground"
                    )}
                  >
                    {countsByStatus[opt.key]}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>

        {filteredDocuments.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            No 201 documents match the selected status filter under your current
            role scope.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="border-border/60 bg-muted/30 hover:bg-muted/30">
                <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground sm:px-6">
                  Employee &amp; Document
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Status
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Retention
                </TableHead>
                <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground sm:px-6">
                  Action
                </TableHead>
              </TableRow>
            </TableHeader>

            <TableBody>
              {filteredDocuments.map(({ doc }) => {
                const owner = employeeMap.get(doc.doc_emp_id);
                const statusMeta = STATUS_META[doc.doc_status];
                const StatusIcon = statusMeta.Icon;
                const retentionMeta =
                  RETENTION_BADGE_META[doc.doc_retention_class];
                const verifyDecision = evaluateDocumentVerification(
                  viewerScope,
                  doc
                );

                // Strictly max 1 secondary high-signal alert badge inline
                const secondarySignal = doc.doc_legal_hold_active
                  ? {
                      label: "Legal Hold",
                      className:
                        "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
                      Icon: ShieldAlert,
                    }
                  : doc.doc_requires_notarization
                    ? {
                        label: "ENF Required",
                        className:
                          "border-status-break-border bg-status-break-bg text-status-break-fg",
                        Icon: Lock,
                      }
                    : doc.doc_is_health_spi
                      ? {
                          label: "PEME Sealed",
                          className:
                            "border-brand-teal/40 bg-brand-teal-subtle text-accent-foreground",
                          Icon: HeartPulse,
                        }
                      : doc.doc_status === "WAIVED" &&
                          doc.doc_waiver_days_remaining !== null
                        ? {
                            label: `${doc.doc_waiver_days_remaining}d Waiver`,
                            className:
                              "border-status-break-border bg-status-break-bg text-status-break-fg",
                            Icon: Clock,
                          }
                        : null;

                const actionLabel = doc.doc_requires_notarization
                  ? "ENF Handoff"
                  : verifyDecision.allowed
                    ? "Review"
                    : "Inspect";

                return (
                  <TableRow
                    key={doc.doc_id}
                    className={cn(
                      "border-border/50 hover:bg-muted/30",
                      doc.doc_legal_hold_active &&
                        "border-l-2 border-l-status-overbreak-fg"
                    )}
                  >
                    <TableCell className="max-w-md px-5 py-4 whitespace-normal sm:px-6">
                      <p className="text-sm font-medium text-foreground">
                        {doc.doc_title}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {owner?.emp_full_name ?? doc.doc_emp_id} ·{" "}
                        <span className="font-mono">{doc.doc_masked_ref}</span>{" "}
                        · {doc.doc_jurisdiction}
                      </p>
                    </TableCell>

                    <TableCell className="py-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            statusMeta.badgeClass
                          )}
                        >
                          <StatusIcon className="size-3.5" aria-hidden="true" />
                          <span>{statusMeta.label}</span>
                        </span>

                        {secondarySignal && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              secondarySignal.className
                            )}
                          >
                            <secondarySignal.Icon
                              className="size-3"
                              aria-hidden="true"
                            />
                            <span>{secondarySignal.label}</span>
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="py-4">
                      <p className="text-xs font-semibold text-foreground">
                        {retentionMeta.shortLabel}
                      </p>
                      <p
                        className={cn(
                          "mt-0.5 font-mono text-xs tabular-nums",
                          doc.doc_legal_hold_active
                            ? "font-semibold text-status-overbreak-fg"
                            : "text-muted-foreground"
                        )}
                      >
                        {doc.doc_legal_hold_active
                          ? "Disposal frozen"
                          : doc.doc_retention_until}
                      </p>
                    </TableCell>

                    <TableCell className="px-5 py-4 text-right sm:px-6">
                      <Button
                        type="button"
                        variant={verifyDecision.allowed ? "default" : "outline"}
                        onClick={() =>
                          handleOpenInspector(doc.doc_id, doc.doc_title)
                        }
                        className={cn(
                          "min-h-11 min-w-24 rounded-lg px-3.5 text-xs font-semibold",
                          !verifyDecision.allowed &&
                            "border-border-strong bg-card text-foreground"
                        )}
                      >
                        {actionLabel}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Sleek 2-Track Electronic Signature & Notarization Quick Strip */}
      <div className="grid grid-cols-1 divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {tier1Envelope && (
          <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-brand-indigo">
                  Tier-1 Electronic Signature · RA 8792
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    tier1Envelope.esg_signed
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-brand-indigo/30 bg-primary-subtle text-brand-indigo"
                  )}
                >
                  {tier1Envelope.esg_signed ? (
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                  ) : (
                    <FileSignature className="size-3" aria-hidden="true" />
                  )}
                  <span>
                    {tier1Envelope.esg_signed ? "Signed" : "Ready to Sign"}
                  </span>
                </span>
              </div>
              <h2 className="text-sm font-semibold text-foreground">
                {tier1Envelope.esg_title}
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Uses a pre-unchecked affirmative consent checkbox (NPC Advisory
                2025-02) with tamper-evident SHA-256 hashing.
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() =>
                handleOpenInspector(
                  tier1Envelope.esg_doc_id,
                  tier1Envelope.esg_title
                )
              }
              className="min-h-11 w-fit gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              <span>
                {tier1Envelope.esg_signed
                  ? "View Executed Signature"
                  : "Open RA 8792 E-Sign"}
              </span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}

        {tier2Envelope && (
          <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-status-break-fg">
                  Tier-2 Notarization Handoff · SC A.M. No. 24-10-14-SC
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    tier2Envelope.esg_qr_sealed_pdfa_ref
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-status-break-border bg-status-break-bg text-status-break-fg"
                  )}
                >
                  <Lock className="size-3" aria-hidden="true" />
                  <span>
                    {tier2Envelope.esg_qr_sealed_pdfa_ref
                      ? "QR-Sealed Archived"
                      : "Notarization Required"}
                  </span>
                </span>
              </div>
              <h2 className="text-sm font-semibold text-foreground">
                {tier2Envelope.esg_title}
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Native e-sign is permanently disabled for notarized deeds. Route
                packets to a Notary Public or accredited ENF provider.
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() =>
                handleOpenInspector(
                  tier2Envelope.esg_doc_id,
                  tier2Envelope.esg_title
                )
              }
              className="min-h-11 w-fit gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              <span>
                {tier2Envelope.esg_qr_sealed_pdfa_ref
                  ? "Inspect Archived ENF Return"
                  : "Open SC ENF Handoff"}
              </span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {/* ====================================================================
       * DOCUMENT DETAIL & ACTION INSPECTOR SHEET (Progressive Disclosure)
       * ================================================================== */}
      <Sheet
        open={inspectedDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setInspectedDocId(null);
            setTier1ConsentChecked(false);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          {inspectedDoc && inspectedItem && (
            <>
              <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
                <div className="flex flex-wrap items-center gap-2 pb-1">
                  {(() => {
                    const meta = STATUS_META[inspectedDoc.doc_status];
                    const Icon = meta.Icon;
                    return (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                          meta.badgeClass
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                        <span>{meta.label}</span>
                      </span>
                    );
                  })()}

                  {inspectedItem.requiresAal2Badge && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      <span>AAL2 MFA Verified</span>
                    </span>
                  )}

                  {inspectedDoc.doc_is_health_spi && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">
                      <HeartPulse className="size-3" aria-hidden="true" />
                      <span>HEALTH_PEME</span>
                    </span>
                  )}

                  {inspectedDoc.doc_legal_hold_active && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 text-xs font-semibold text-status-overbreak-fg">
                      <ShieldAlert className="size-3" aria-hidden="true" />
                      <span>Legal Hold</span>
                    </span>
                  )}
                </div>

                <SheetTitle className="text-base font-semibold text-foreground">
                  {inspectedDoc.doc_title}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {inspectedOwner?.emp_full_name ?? inspectedDoc.doc_emp_id} (
                  {inspectedOwner?.emp_code}) · {inspectedDoc.doc_jurisdiction}
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-6 px-6 py-6">
                {/* Audit & Retention Metadata */}
                <dl className="grid grid-cols-1 gap-3 rounded-lg bg-muted/40 p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Retention Class</dt>
                    <dd className="mt-0.5 font-semibold text-foreground">
                      {
                        RETENTION_BADGE_META[inspectedDoc.doc_retention_class]
                          .fullLabel
                      }
                    </dd>
                    <dd className="text-[11px] text-muted-foreground">
                      {
                        RETENTION_BADGE_META[inspectedDoc.doc_retention_class]
                          .statutoryNote
                      }
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">Retention Horizon</dt>
                    <dd
                      className={cn(
                        "mt-0.5 font-mono font-semibold",
                        inspectedDoc.doc_legal_hold_active
                          ? "text-status-overbreak-fg"
                          : "text-foreground"
                      )}
                    >
                      {inspectedDoc.doc_legal_hold_active
                        ? "FROZEN (Legal Hold)"
                        : inspectedDoc.doc_retention_until}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">Reference &amp; OU</dt>
                    <dd className="mt-0.5 font-mono text-foreground">
                      {inspectedDoc.doc_masked_ref}
                    </dd>
                    <dd className="font-mono text-[11px] text-muted-foreground">
                      {inspectedDoc.doc_ou_materialized_path}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">SHA-256 Digest</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                      {inspectedLinkedEnvelope?.esg_sha256_hash ??
                        inspectedDoc.doc_sha256_preview}
                    </dd>
                  </div>

                  {inspectedDoc.doc_verified_by_name && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">Verified By</dt>
                      <dd className="mt-0.5 font-medium text-status-working-fg">
                        {inspectedDoc.doc_verified_by_name} on{" "}
                        <span className="font-mono">
                          {inspectedDoc.doc_verified_at}
                        </span>
                      </dd>
                    </div>
                  )}

                  {inspectedDoc.doc_disposed_at && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">Disposition Log</dt>
                      <dd className="mt-0.5 text-muted-foreground">
                        Crypto-shredded on{" "}
                        <span className="font-mono">
                          {inspectedDoc.doc_disposed_at}
                        </span>{" "}
                        after retention expiry.
                      </dd>
                    </div>
                  )}

                  {inspectedDoc.doc_status === "WAIVED" &&
                    inspectedDoc.doc_waiver_days_remaining !== null && (
                      <div className="sm:col-span-2">
                        <dt className="text-muted-foreground">Waiver Window</dt>
                        <dd className="mt-0.5 font-semibold text-status-break-fg">
                          {inspectedDoc.doc_waiver_days_remaining} of 15 days
                          remaining
                        </dd>
                      </div>
                    )}
                </dl>

                {/* Contextual Notes & Guardrail Alerts */}
                {inspectedDoc.doc_status === "NEEDS_RESUBMISSION" &&
                  inspectedDoc.doc_rejection_reason && (
                    <div className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/50 p-3.5 text-xs text-status-overbreak-fg">
                      <p className="font-semibold">Resubmission Requested</p>
                      <p className="mt-1 leading-relaxed text-foreground">
                        {inspectedDoc.doc_rejection_reason}
                      </p>
                    </div>
                  )}

                {inspectedDoc.doc_legal_hold_active &&
                  inspectedDoc.doc_legal_hold_reason && (
                    <div className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/50 p-3.5 text-xs text-status-overbreak-fg">
                      <p className="font-semibold">Active Legal Hold</p>
                      <p className="mt-1 leading-relaxed text-foreground">
                        {inspectedDoc.doc_legal_hold_reason}
                      </p>
                    </div>
                  )}

                {inspectedIsSelfOwned &&
                  hasCapability(viewerScope, "vault.documents.verify") && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-status-break-border bg-status-break-bg/60 p-3.5 text-xs text-status-break-fg">
                      <Lock
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <p className="leading-relaxed">
                        <strong>Anti-Self-Approval Active:</strong> You cannot
                        verify or approve your own 201 document. Another
                        authorized reviewer must clear this item.
                      </p>
                    </div>
                  )}

                {/* Primary Verification & Legal Hold Controls */}
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-muted-foreground">
                    Document Actions
                  </h3>

                  <div className="flex flex-col gap-2.5">
                    {inspectedDoc.doc_status !== "VERIFIED" &&
                      inspectedDoc.doc_status !== "DISPOSED" &&
                      inspectedVerifyDecision && (
                        <div className="space-y-1.5">
                          <Button
                            type="button"
                            disabled={!inspectedVerifyDecision.allowed}
                            onClick={() =>
                              onVerifyDocument(inspectedDoc.doc_id)
                            }
                            aria-describedby={
                              !inspectedVerifyDecision.allowed
                                ? "inspector-verify-block-reason"
                                : undefined
                            }
                            className="min-h-11 w-full justify-center gap-2 rounded-lg text-sm font-semibold"
                          >
                            <CheckCircle2
                              className="size-4"
                              aria-hidden="true"
                            />
                            <span>Verify &amp; Approve</span>
                          </Button>
                          {!inspectedVerifyDecision.allowed && (
                            <p
                              id="inspector-verify-block-reason"
                              className="text-xs leading-relaxed text-muted-foreground"
                            >
                              {inspectedVerifyDecision.reason}
                            </p>
                          )}
                        </div>
                      )}

                    {inspectedDoc.doc_status === "SUBMITTED" &&
                      inspectedVerifyDecision?.allowed && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            onRequestResubmission(inspectedDoc.doc_id)
                          }
                          className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                        >
                          <RotateCcw className="size-4" aria-hidden="true" />
                          <span>Flag for Resubmission</span>
                        </Button>
                      )}

                    <Button
                      type="button"
                      variant={
                        inspectedDoc.doc_legal_hold_active
                          ? "default"
                          : "outline"
                      }
                      disabled={!inspectedLegalHoldAllowed}
                      aria-pressed={inspectedDoc.doc_legal_hold_active}
                      onClick={() => onToggleLegalHold(inspectedDoc.doc_id)}
                      className={cn(
                        "min-h-11 w-full justify-center gap-2 rounded-lg text-xs font-semibold",
                        inspectedDoc.doc_legal_hold_active
                          ? "bg-status-overbreak-fg text-white hover:bg-status-overbreak-fg/90"
                          : "border-border-strong bg-card text-foreground"
                      )}
                    >
                      <Scale className="size-4" aria-hidden="true" />
                      <span>
                        {inspectedDoc.doc_legal_hold_active
                          ? "Release Legal Hold"
                          : "Place Legal Hold (Freeze Disposal)"}
                      </span>
                    </Button>
                  </div>
                </div>

                {/* Tier-1 RA 8792 Electronic Signature Section */}
                {inspectedLinkedEnvelope?.esg_tier === "TIER_1_RA8792" && (
                  <>
                    <Separator className="bg-border/60" />
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-foreground">
                          Tier-1 Electronic Signature (RA 8792)
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          {inspectedLinkedEnvelope.esg_statutory_basis}
                        </p>
                      </div>

                      {/* Pre-unchecked RA 10173 & RA 8792 Affirmative Consent Checkbox */}
                      <div className="flex items-start gap-3 rounded-lg bg-muted/40 p-3.5">
                        <Checkbox
                          id="tier1-esign-consent"
                          checked={tier1ConsentChecked}
                          disabled={inspectedLinkedEnvelope.esg_signed}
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
                          I acknowledge the{" "}
                          <strong className="text-brand-indigo">
                            RA 10173
                          </strong>{" "}
                          Data Privacy Notice and freely consent to execute this
                          document electronically under{" "}
                          <strong className="text-brand-indigo">RA 8792</strong>{" "}
                          (NPC Advisory 2025-02 affirmative opt-in).
                        </label>
                      </div>

                      {inspectedLinkedEnvelope.esg_signed ? (
                        <div className="flex items-center gap-2 rounded-lg border border-status-working-border bg-status-working-bg px-3.5 py-3 text-xs font-semibold text-status-working-fg">
                          <CheckCircle2
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Signed via RA 8792 on{" "}
                            <span className="font-mono">
                              {inspectedLinkedEnvelope.esg_signed_at}
                            </span>
                          </span>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          disabled={!tier1ConsentChecked}
                          onClick={() =>
                            onSignTier1Envelope(inspectedLinkedEnvelope.esg_id)
                          }
                          className="min-h-11 w-full justify-center gap-2 rounded-lg text-sm font-semibold"
                        >
                          <FileSignature
                            className="size-4"
                            aria-hidden="true"
                          />
                          <span>Execute Tier-1 RA 8792 E-Sign</span>
                        </Button>
                      )}
                    </div>
                  </>
                )}

                {/* Tier-2 SC A.M. No. 24-10-14-SC ENF Notarization Section */}
                {inspectedDoc.doc_requires_notarization &&
                  inspectedLinkedEnvelope?.esg_tier === "TIER_2_SC_ENF" && (
                    <>
                      <Separator className="bg-border/60" />
                      <div className="space-y-4">
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold text-foreground">
                            Tier-2 Notarization Handoff (SC A.M. No. 24-10-14-SC)
                          </h3>
                          <p className="text-xs text-muted-foreground">
                            Notarization-bound instruments cannot be executed
                            via standard RA 8792 e-sign.
                          </p>
                        </div>

                        {/* Unremovable Statutory Banner */}
                        <div
                          role="alert"
                          className="rounded-lg border border-status-break-border bg-status-break-bg p-4 text-xs leading-relaxed text-status-break-fg"
                        >
                          <p className="flex items-center gap-1.5 font-bold">
                            <ShieldAlert
                              className="size-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              Mandatory Notice — SC A.M. No. 24-10-14-SC
                            </span>
                          </p>
                          <p className="mt-1.5">
                            Under the Supreme Court Rules on Electronic
                            Notarization (
                            <strong>SC A.M. No. 24-10-14-SC</strong>), this
                            instrument requires notarization and cannot use
                            native e-sign. Route this packet to a physical
                            Notary Public or an SC-accredited Electronic
                            Notarization Facility (ENF):{" "}
                            <strong>
                              {inspectedLinkedEnvelope.esg_enf_accredited_providers.join(
                                ", "
                              )}
                            </strong>
                            .
                          </p>
                        </div>

                        {/* Hard-Disabled Native E-Sign Button */}
                        <Button
                          type="button"
                          variant="outline"
                          disabled
                          aria-disabled="true"
                          className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong text-xs font-semibold"
                        >
                          <Lock className="size-4" aria-hidden="true" />
                          <span>
                            Native E-Sign Disabled (Notarization Required)
                          </span>
                        </Button>

                        {/* QR-Sealed PDF/A Handoff Controls */}
                        <div className="space-y-3 rounded-lg bg-muted/40 p-4">
                          <div className="space-y-1">
                            <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                              <QrCode
                                className="size-4 text-brand-teal"
                                aria-hidden="true"
                              />
                              <span>QR-Sealed PDF/A Return Archive</span>
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {inspectedLinkedEnvelope.esg_qr_sealed_pdfa_ref
                                ? `Archived return: ${inspectedLinkedEnvelope.esg_qr_sealed_pdfa_ref} · Sealed under 4Y Civil retention.`
                                : "Export the unsigned packet for ENF notarization, then archive the returned QR-sealed PDF/A."}
                            </p>
                          </div>

                          <div className="flex flex-col gap-2 sm:flex-row">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={!canManageEnf}
                              onClick={() =>
                                onRecordEnfHandoff(
                                  inspectedLinkedEnvelope.esg_id,
                                  "EXPORT_PACKET"
                                )
                              }
                              className="min-h-11 flex-1 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              Export ENF Packet
                            </Button>
                            <Button
                              type="button"
                              variant="default"
                              disabled={
                                !canManageEnf ||
                                Boolean(
                                  inspectedLinkedEnvelope.esg_qr_sealed_pdfa_ref
                                )
                              }
                              onClick={() =>
                                onRecordEnfHandoff(
                                  inspectedLinkedEnvelope.esg_id,
                                  "ARCHIVE_QR_PDFA"
                                )
                              }
                              className="min-h-11 flex-1 rounded-lg px-3 text-xs font-semibold"
                            >
                              {inspectedLinkedEnvelope.esg_qr_sealed_pdfa_ref
                                ? "QR-Sealed Archived"
                                : "Attach QR-Sealed PDF/A"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    </>
                  )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
