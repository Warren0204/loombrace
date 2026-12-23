"use client";

import * as React from "react";
import {
  BookOpenCheck,
  CheckCircle2,
  ClipboardList,
  FileArchive,
  FileCheck2,
  Lock,
  Printer,
  Scale,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import type { HrVaultNoticePayload } from "@/components/workspace/hr-vault-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { WorkspaceDolePacketSummary } from "@/lib/fixtures/workspace-hr-ops";
import {
  SC_ACCREDITED_ENF_PROVIDERS,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import { isOuWithinActorScope } from "@/lib/workspace/hr-ops";
import { evaluateTier2EnfNotarizationGuard } from "@/lib/workspace/self-service";

export interface VaultEnfDoleTabProps {
  readonly onNotify: (notice: HrVaultNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const ENF_PROVIDER_ITEMS: Record<string, string> = {
  Twala: "Twala (SC-Accredited ENF)",
  QLegal: "QLegal (SC-Accredited ENF)",
  NotarizeIT: "NotarizeIT (SC-Accredited ENF)",
  "Physical Notary": "Physical Notary Public (Wet Seal Scan PDF/A)",
};

export function VaultEnfDoleTab({ onNotify }: VaultEnfDoleTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    activeMember,
    orgUnits,
    employees,
    selfServiceDocuments,
    dolePackets,
    hrAuditEvents,
    archiveEnfNotarizedDocument,
    generateDoleInspectionPacket,
  } = useWorkspaceState();
  const [explainerOpen, setExplainerOpen] = React.useState(false);

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const [enf409ProbeAlert, setEnf409ProbeAlert] = React.useState<{
    readonly docId: string;
    readonly code: string;
    readonly message: string;
  } | null>(null);

  // Archive Returned ENF PDF/A Sheet state
  const [archiveDocId, setArchiveDocId] = React.useState<string | null>(null);
  const [provider, setProvider] = React.useState<string>("Twala");
  const [commissionNo, setCommissionNo] = React.useState("");
  const [edstRef, setEdstRef] = React.useState("");
  const [renVideoRef, setRenVideoRef] = React.useState("");
  const [pdfFileName, setPdfFileName] = React.useState("");
  const [archiveError, setArchiveError] = React.useState<string | null>(null);

  // DOLE Packet viewer Dialog state
  const [inspectedPacket, setInspectedPacket] =
    React.useState<WorkspaceDolePacketSummary | null>(null);

  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );

  const scopedEnfDocs = React.useMemo(
    () =>
      selfServiceDocuments.filter(
        (doc) =>
          doc.tpl_requires_notarization &&
          doc.doc_status !== "DISPOSED" &&
          isOuWithinActorScope(activeMember, doc.doc_ou_id, orgUnits)
      ),
    [activeMember, orgUnits, selfServiceDocuments]
  );

  const activeArchiveDoc = React.useMemo(
    () => scopedEnfDocs.find((doc) => doc.doc_id === archiveDocId) ?? null,
    [archiveDocId, scopedEnfDocs]
  );

  const scopedAuditEvents = React.useMemo(
    () =>
      hrAuditEvents
        .filter(
          (evt) =>
            evt.aud_ou_id === null ||
            isOuWithinActorScope(activeMember, evt.aud_ou_id, orgUnits)
        )
        .slice(0, 6),
    [activeMember, hrAuditEvents, orgUnits]
  );

  const handleOpenArchiveSheet = (doc: WorkspaceSelfDocument) => {
    const empCode =
      employeeById.get(doc.doc_emp_id)?.emp_code ?? doc.doc_emp_id;
    setArchiveDocId(doc.doc_id);
    setProvider(doc.doc_enf_provider ?? "Twala");
    setCommissionNo(doc.doc_notary_commission_no ?? "NC-2026-CEB-0418");
    setEdstRef(doc.doc_edst_stamp_ref ?? "EDST-2026-091842");
    setRenVideoRef(doc.doc_ren_video_ref ?? "REN-VID-2026-0042");
    setPdfFileName(
      doc.doc_file_name ?? `${empCode}-${doc.doc_id}-notarized-pdfa.pdf`
    );
    setArchiveError(null);
  };

  const handleTestEnf409 = (doc: WorkspaceSelfDocument) => {
    const guard = evaluateTier2EnfNotarizationGuard(doc);
    setEnf409ProbeAlert({
      docId: doc.doc_id,
      code: guard.code,
      message: guard.message,
    });
    onNotify({
      tone: "error",
      code: guard.code,
      message: guard.message,
    });
  };

  const handleSubmitEnfArchive = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!activeArchiveDoc) return;

    const result = await archiveEnfNotarizedDocument({
      docId: activeArchiveDoc.doc_id,
      provider,
      notaryCommissionNo: commissionNo,
      edstStampRef: edstRef,
      renVideoRef,
      fileName: pdfFileName,
    });

    if (!result.ok) {
      setArchiveError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setArchiveDocId(null);
    setArchiveError(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleGenerateDolePacket = async () => {
    const result = await generateDoleInspectionPacket();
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

  return (
    <div className="space-y-6">
      {/* 1. Tier-2 ENF Return Archive (SC A.M. No. 24-10-14-SC) */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-break-fg"
                >
                  <Scale className="size-3.5" aria-hidden="true" />
                  <span>SC A.M. No. 24-10-14-SC · Tier-2 ENF Archive</span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Notarization-Bound Instruments (
                  <code className="font-mono text-sm">
                    tpl_requires_notarization = true
                  </code>
                  )
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Native RA 8792 e-sign is permanently disabled for these
                instruments. Archive returned externally notarized PDF/A files
                with Notary Commission No., eDST stamp reference, optional REN
                video reference, and deterministic SHA-256 digest.
              </CardDescription>
            </div>
            {explainerEnabled && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setExplainerOpen(true)}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
              >
                <BookOpenCheck
                  className="size-4 text-primary"
                  aria-hidden="true"
                />
                <span>Explain Guardrail</span>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4 p-5 sm:p-6">
          {/* Unremovable ENF Statutory Banner */}
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/70 p-4 text-xs leading-relaxed text-status-break-fg"
          >
            <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              <strong>Unremovable Tier-2 ENF Statutory Boundary:</strong>{" "}
              Notarization-bound instruments cannot use native Tier-1 RA 8792
              e-signatures (hard-blocked{" "}
              <code className="font-mono font-semibold">
                409_REQUIRES_ENF_NOTARIZATION
              </code>
              ). Complete execution via a physical Notary Public or SC-accredited
              ENF ({SC_ACCREDITED_ENF_PROVIDERS.join(", ")}) and archive the
              returned PDF/A below.
            </p>
          </div>

          <ul
            aria-label="Notarization-bound documents"
            className="divide-y divide-border rounded-xl border border-border bg-card"
          >
            {scopedEnfDocs.map((doc) => {
              const emp = employeeById.get(doc.doc_emp_id);
              const unit = unitById.get(doc.doc_ou_id);
              const isArchived =
                doc.doc_status === "VERIFIED" &&
                Boolean(doc.doc_notary_commission_no);
              const alertForDoc =
                enf409ProbeAlert?.docId === doc.doc_id
                  ? enf409ProbeAlert
                  : null;

              return (
                <li key={doc.doc_id} className="space-y-3 p-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {doc.doc_title}
                        </span>
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px]"
                        >
                          {doc.doc_id}
                        </Badge>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            isArchived
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : "border-status-break-border bg-status-break-bg text-status-break-fg"
                          )}
                        >
                          {isArchived
                            ? "ENF PDF/A Archived"
                            : "Awaiting ENF Return"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {emp?.emp_legal_full_name ?? doc.doc_emp_id} (
                        {emp?.emp_code ?? doc.doc_emp_id}) ·{" "}
                        {unit?.ou_name ?? doc.doc_ou_id}
                      </p>

                      {isArchived && (
                        <div className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-status-working-border/60 bg-status-working-bg/35 p-2.5 font-mono text-[11px] text-foreground sm:grid-cols-2">
                          <span>Provider: {doc.doc_enf_provider}</span>
                          <span>
                            Commission: {doc.doc_notary_commission_no}
                          </span>
                          <span>eDST Stamp: {doc.doc_edst_stamp_ref}</span>
                          <span>Digest: {doc.doc_sha256_preview}</span>
                          {doc.doc_ren_video_ref && (
                            <span className="sm:col-span-2">
                              REN Video Ref: {doc.doc_ren_video_ref}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled
                        aria-disabled="true"
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong px-3 text-xs font-semibold"
                      >
                        <Lock className="size-3.5" aria-hidden="true" />
                        <span>Native E-Sign Blocked</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleTestEnf409(doc)}
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-break-border bg-card px-3 text-xs font-semibold text-status-break-fg hover:bg-status-break-bg"
                      >
                        <ShieldAlert className="size-3.5" aria-hidden="true" />
                        <span>Verify 409 Lock</span>
                      </Button>

                      <Button
                        type="button"
                        onClick={() => handleOpenArchiveSheet(doc)}
                        className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
                      >
                        <FileArchive className="size-3.5" aria-hidden="true" />
                        <span>
                          {isArchived
                            ? "Update ENF Archive"
                            : "Archive Returned PDF/A"}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {alertForDoc && (
                    <div
                      role="alert"
                      className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                    >
                      <p className="font-mono text-[11px] font-semibold">
                        {alertForDoc.code}
                      </p>
                      <p>{alertForDoc.message}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* 2. 1-Click DOLE DO 238-23 Inspection Packet */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="flex flex-col gap-4 border-b border-border lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ClipboardList
                className="size-5 text-primary"
                aria-hidden="true"
              />
              <h2 className="font-heading text-lg font-semibold text-foreground">
                1-Click DOLE DO 238-23 Inspection Packet
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Assembles an indexed compliance bundle (contracts, Art. 86 DTR/NSD
              summary, 201 verification matrix, acknowledged OSH/statutory
              policies, and manifest SHA-256) strictly scoped to{" "}
              <strong className="text-foreground">
                {activeMember.isGlobalScope
                  ? "All Organization Units (/)"
                  : `${activeMember.primaryOuName} (${activeMember.primaryOuPath})`}
              </strong>
              . Raw clinical PEME records are automatically excluded.
            </CardDescription>
          </div>

          <Button
            type="button"
            onClick={handleGenerateDolePacket}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold sm:text-sm"
          >
            <FileCheck2 className="size-4" aria-hidden="true" />
            <span>Generate DOLE DO 238-23 Packet</span>
          </Button>
        </CardHeader>

        <CardContent className="space-y-5 pt-4">
          {dolePackets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Click <strong>Generate DOLE DO 238-23 Packet</strong> above to
              compile a live OU-scoped inspection bundle and log its manifest
              SHA-256 digest to the HR audit trail.
            </div>
          ) : (
            <ul
              aria-label="Generated DOLE inspection packets"
              className="space-y-3"
            >
              {dolePackets.map((pkt) => (
                <li
                  key={pkt.pkt_id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/40 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-card px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {pkt.pkt_id}
                      </code>
                      <Badge
                        variant="secondary"
                        className="rounded-full bg-brand-teal-subtle px-2 py-0.5 text-[10px] font-semibold text-accent-foreground"
                      >
                        {pkt.scope_label}
                      </Badge>
                      <span className="font-mono text-[11px] text-primary">
                        {pkt.manifest_sha256_digest}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      {pkt.employee_count} active staff · {pkt.contract_count}{" "}
                      contracts · {pkt.dtr_row_count} DTR rows (
                      {pkt.total_payable_nsd_mins}m NSD) ·{" "}
                      {pkt.acknowledged_osh_policy_count} OSH/policy acks ·{" "}
                      {pkt.verification_matrix.peme_isolated_excluded_count}{" "}
                      PEME binaries excluded
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setInspectedPacket(pkt)}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <Printer className="size-3.5" aria-hidden="true" />
                    <span>Inspect Bundle</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {/* In-Memory HR Audit Log Preview */}
          <div className="space-y-2.5 border-t border-border pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>Recent Append-Only HR Audit Events</span>
            </h3>
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/30">
              {scopedAuditEvents.map((evt) => (
                <li
                  key={evt.aud_id}
                  className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="font-mono text-[11px] font-semibold text-foreground">
                        {evt.aud_action}
                      </code>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded px-1.5 py-0 font-mono text-[10px]",
                          evt.aud_outcome === "ALLOWED"
                            ? "bg-status-working-bg text-status-working-fg"
                            : "bg-status-overbreak-bg text-status-overbreak-fg"
                        )}
                      >
                        {evt.aud_outcome}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {evt.aud_summary}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {evt.aud_actor_name}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>

      {/* TIER-2 ENF ARCHIVE SHEET */}
      <Sheet
        open={activeArchiveDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveDocId(null);
            setArchiveError(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          {activeArchiveDoc && (
            <>
              <SheetHeader className="border-b border-border px-6 py-5 pr-12">
                <SheetTitle className="flex items-center gap-2 text-lg font-semibold">
                  <FileArchive
                    className="size-5 text-primary"
                    aria-hidden="true"
                  />
                  <span>Archive Externally Notarized PDF/A</span>
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed">
                  {activeArchiveDoc.doc_title} ({activeArchiveDoc.doc_id}) · SC
                  A.M. No. 24-10-14-SC return archive slot.
                </SheetDescription>
              </SheetHeader>

              <form
                id="enf-archive-form"
                onSubmit={handleSubmitEnfArchive}
                noValidate
                className="space-y-4 px-6 py-5"
              >
                {archiveError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                  >
                    {archiveError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="enf-provider-select"
                    className="block text-xs font-semibold text-foreground"
                  >
                    SC-Accredited ENF / Notary Channel
                  </label>
                  <Select
                    items={ENF_PROVIDER_ITEMS}
                    value={provider}
                    onValueChange={(value) => {
                      if (value) setProvider(value);
                    }}
                  >
                    <SelectTrigger
                      id="enf-provider-select"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(ENF_PROVIDER_ITEMS).map(([val, label]) => (
                        <SelectItem key={val} value={val}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="enf-commission-no"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Notary Commission No. (
                    <code className="font-mono">doc_notary_commission_no</code>)
                  </label>
                  <input
                    id="enf-commission-no"
                    type="text"
                    required
                    value={commissionNo}
                    onChange={(event) => {
                      setCommissionNo(event.target.value);
                      setArchiveError(null);
                    }}
                    placeholder="NC-2026-CEB-0418"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="enf-edst-ref"
                    className="block text-xs font-semibold text-foreground"
                  >
                    eDST Stamp Reference (
                    <code className="font-mono">doc_edst_stamp_ref</code>)
                  </label>
                  <input
                    id="enf-edst-ref"
                    type="text"
                    required
                    value={edstRef}
                    onChange={(event) => {
                      setEdstRef(event.target.value);
                      setArchiveError(null);
                    }}
                    placeholder="EDST-2026-091842"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="enf-ren-video"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Remote Electronic Notarization Video Ref (optional —{" "}
                    <code className="font-mono">doc_ren_video_ref</code>)
                  </label>
                  <input
                    id="enf-ren-video"
                    type="text"
                    value={renVideoRef}
                    onChange={(event) => setRenVideoRef(event.target.value)}
                    placeholder="REN-VID-2026-0042"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="enf-pdf-filename"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Returned Notarized PDF/A Filename
                  </label>
                  <input
                    id="enf-pdf-filename"
                    type="text"
                    required
                    value={pdfFileName}
                    onChange={(event) => {
                      setPdfFileName(event.target.value);
                      setArchiveError(null);
                    }}
                    placeholder="CW-007-doc-me-007-notarized-pdfa.pdf"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </div>
              </form>

              <SheetFooter className="flex-row gap-2 border-t border-border bg-muted/30 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setArchiveDocId(null)}
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form="enf-archive-form"
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
                >
                  Seal &amp; Archive PDF/A
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* DOLE DO 238-23 PACKET INSPECTOR DIALOG */}
      <Dialog
        open={inspectedPacket !== null}
        onOpenChange={(open) => {
          if (!open) setInspectedPacket(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          {inspectedPacket && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>DOLE DO 238-23 Ready</span>
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {inspectedPacket.pkt_id}
                  </Badge>
                </div>
                <DialogTitle className="pt-1 text-base font-semibold">
                  Indexed Labor Inspection Compliance Bundle
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {inspectedPacket.org_name} · Scope:{" "}
                  <strong className="text-foreground">
                    {inspectedPacket.scope_label}
                  </strong>
                </DialogDescription>
              </DialogHeader>

              <dl className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/50 px-4 text-xs">
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Authorized OU Paths</dt>
                  <dd className="font-mono font-semibold text-brand-teal">
                    {inspectedPacket.scoped_ou_paths.join(", ")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    Scoped Active Employees
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {inspectedPacket.employee_count}
                    {inspectedPacket.excluded_out_of_ou_count > 0
                      ? ` (${inspectedPacket.excluded_out_of_ou_count} out-of-OU excluded)`
                      : ""}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    1. Employment Contracts &amp; Day-1 Standards
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {inspectedPacket.contract_count} indexed
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    2. DTR &amp; Art. 86 NSD Ledger
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {inspectedPacket.dtr_row_count} rows ·{" "}
                    {inspectedPacket.total_payable_nsd_mins}m NSD ·{" "}
                    {inspectedPacket.pending_dtr_exceptions} pending exceptions
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    3. 201 Verification Matrix
                  </dt>
                  <dd className="text-right font-mono text-foreground">
                    {inspectedPacket.verification_matrix.verified} verified ·{" "}
                    {inspectedPacket.verification_matrix.submitted} submitted ·{" "}
                    {inspectedPacket.verification_matrix.waived} waived ·{" "}
                    {inspectedPacket.verification_matrix.needs_resubmission}{" "}
                    resubmit
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    PEME Health SPI Isolation
                  </dt>
                  <dd className="font-mono font-semibold text-brand-teal">
                    {
                      inspectedPacket.verification_matrix
                        .peme_isolated_excluded_count
                    }{" "}
                    clinical records excluded (RA 10173 Sec. 26(b))
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">
                    4. Acknowledged OSH &amp; Statutory Policies
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {inspectedPacket.acknowledged_osh_policy_count} verified
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Manifest SHA-256</dt>
                  <dd className="font-mono font-semibold text-primary">
                    {inspectedPacket.manifest_sha256_digest}
                  </dd>
                </div>
              </dl>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.print()}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  <Printer className="size-4" aria-hidden="true" />
                  <span>Print Bundle Index</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => setInspectedPacket(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="ESIGN_NOTARIZATION"
          initialGuardrailCode="409_REQUIRES_ENF_NOTARIZATION"
        />
      )}
    </div>
  );
}
