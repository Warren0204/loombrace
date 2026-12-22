"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileUp,
  HeartPulse,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PreBoardingPortalNotice } from "@/components/workspace/preboarding/preboarding-portal-shell";
import { AiPrecheckSummary } from "@/components/workspace/ai/ai-precheck-summary";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type { AiDocumentPrecheckDto } from "@/modules/ai-governance/service";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingCandidateRecord,
  PreBoardingChecklistSlot,
} from "@/lib/fixtures/workspace-preboarding";
import type { SelfDocumentStatus } from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import { formatBytesReadable } from "@/lib/workspace/self-service";

export interface PreBoardingChecklistTabProps {
  readonly hire: WorkspacePreBoardingHire;
  readonly candidate: PreBoardingCandidateRecord;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

type ChecklistFilterMode = "ACTION_NEEDED" | "ALL" | "COMPLETED";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const SLOT_STATUS_META: Record<
  SelfDocumentStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  PENDING: {
    label: "Pending Upload",
    badgeClass: "border-border bg-surface-subtle text-foreground",
    Icon: Clock,
  },
  SUBMITTED: {
    label: "Submitted · AV Clean",
    badgeClass: "border-primary/30 bg-primary-subtle text-primary",
    Icon: FileUp,
  },
  NEEDS_RESUBMISSION: {
    label: "Needs Resubmission",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
  WAIVED: {
    label: "15-Day Waiver Active",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: AlertTriangle,
  },
  VERIFIED: {
    label: "Verified by HR",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  ARCHIVED_UNFULFILLED: {
    label: "Archived",
    badgeClass: "border-border bg-muted text-muted-foreground",
    Icon: Lock,
  },
  DISPOSED: {
    label: "Disposed",
    badgeClass: "border-border bg-muted text-muted-foreground",
    Icon: Lock,
  },
};

interface UploadDialogFormProps {
  readonly hireId: string;
  readonly slot: PreBoardingChecklistSlot;
  readonly maxFileBytes: number;
  readonly onClose: () => void;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

function PreBoardingUploadDialogBody({
  hireId,
  slot,
  maxFileBytes,
  onClose,
  onNotify,
}: UploadDialogFormProps) {
  const { submitPreBoardingDocument } = useWorkspaceState();
  const safeBase = slot.tpl_code.toLowerCase().replace(/[^a-z0-9-]+/g, "-");

  const [fileName, setFileName] = React.useState(`${safeBase}-copy.pdf`);
  const [mimeType, setMimeType] = React.useState("application/pdf");
  const [magicHeader, setMagicHeader] = React.useState("%PDF-1.7");
  const [sizeBytes, setSizeBytes] = React.useState(1_640_000);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [dialogError, setDialogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const runUpload = async (payload: {
    readonly fileName: string;
    readonly mimeType: string;
    readonly magicHeaderSignature: string;
    readonly sizeBytes: number;
    readonly file?: File | null;
  }) => {
    const result = await submitPreBoardingDocument(hireId, slot.slot_id, payload);
    if (!result.ok) {
      setDialogError({ code: result.code, message: result.message });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setDialogError(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
    onClose();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runUpload({
      fileName,
      mimeType,
      magicHeaderSignature: magicHeader,
      sizeBytes,
      file: selectedFile,
    });
  };

  const oversizedBytes = maxFileBytes + 1_450_000;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>
          {slot.status === "NEEDS_RESUBMISSION"
            ? `Resubmit: ${slot.title}`
            : `Upload: ${slot.title}`}
        </DialogTitle>
        <DialogDescription className="text-xs leading-relaxed">
          Accepted formats: PDF, PNG, or JPEG verified against binary magic
          bytes. Active organization upload limit:{" "}
          <strong className="font-mono font-semibold text-foreground">
            {formatBytesReadable(maxFileBytes)}
          </strong>{" "}
          (<code className="font-mono">ent_max_file_bytes</code>).
        </DialogDescription>
      </DialogHeader>

      {slot.doc_is_health_spi && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-brand-teal/30 bg-brand-teal-subtle/70 p-3 text-xs leading-relaxed text-foreground"
        >
          <HeartPulse
            className="mt-0.5 size-4 shrink-0 text-brand-teal"
            aria-hidden="true"
          />
          <p>
            <strong>RA 10173 Sec. 26(b) Medical Privacy:</strong> This PEME file
            routes directly to HR&apos;s isolated AAL2 health vault. Line
            managers are permanently blocked (403) from viewing medical records.
          </p>
        </div>
      )}

      {dialogError && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs leading-relaxed font-medium text-status-overbreak-fg"
        >
          {dialogError.code && (
            <span className="mb-1 inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              {dialogError.code}
            </span>
          )}
          <p>{dialogError.message}</p>
        </div>
      )}

      <div className="space-y-3">
        <div className="space-y-1.5">
          <label
            htmlFor="pre-upload-file-picker"
            className="block text-xs font-semibold text-foreground"
          >
            Choose Document File (PDF, PNG, or JPEG)
          </label>
          <input
            id="pre-upload-file-picker"
            type="file"
            accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              setSelectedFile(file);
              if (file) {
                setFileName(file.name);
                const nextMime = file.type || "application/pdf";
                setMimeType(nextMime);
                setSizeBytes(file.size);
                if (nextMime === "image/png") {
                  setMagicHeader("89 50 4E 47");
                } else if (nextMime === "image/jpeg") {
                  setMagicHeader("FF D8 FF");
                } else {
                  setMagicHeader("%PDF-1.7");
                }
              }
            }}
            className="block w-full min-h-11 rounded-lg border border-input bg-card px-3 py-2 text-xs text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pre-upload-filename"
            className="block text-xs font-semibold text-foreground"
          >
            File Name
          </label>
          <input
            id="pre-upload-filename"
            type="text"
            value={fileName}
            onChange={(e) => setFileName(e.target.value)}
            className={cn(INPUT_CLASS, "font-mono text-xs")}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="pre-upload-mime"
              className="block text-xs font-semibold text-foreground"
            >
              Declared MIME Type
            </label>
            <select
              id="pre-upload-mime"
              value={mimeType}
              onChange={(e) => {
                const nextMime = e.target.value;
                setMimeType(nextMime);
                if (nextMime === "application/pdf") {
                  setMagicHeader("%PDF-1.7");
                } else if (nextMime === "image/png") {
                  setMagicHeader("89 50 4E 47");
                } else if (nextMime === "image/jpeg") {
                  setMagicHeader("FF D8 FF");
                }
              }}
              className={INPUT_CLASS}
            >
              <option value="application/pdf">application/pdf (PDF)</option>
              <option value="image/png">image/png (PNG)</option>
              <option value="image/jpeg">image/jpeg (JPEG)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pre-upload-magic"
              className="block text-xs font-semibold text-foreground"
            >
              Binary Magic Signature
            </label>
            <input
              id="pre-upload-magic"
              type="text"
              value={magicHeader}
              onChange={(e) => setMagicHeader(e.target.value)}
              className={cn(INPUT_CLASS, "font-mono text-xs")}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="pre-upload-bytes"
            className="block text-xs font-semibold text-foreground"
          >
            File Size (Bytes — {formatBytesReadable(sizeBytes)})
          </label>
          <input
            id="pre-upload-bytes"
            type="number"
            min={1}
            value={sizeBytes}
            onChange={(e) =>
              setSizeBytes(Math.max(0, Number.parseInt(e.target.value, 10) || 0))
            }
            className={cn(INPUT_CLASS, "font-mono text-xs tabular-nums")}
          />
        </div>
      </div>

      {/* Security Verification Probes (T-04 / SEC-10) */}
      <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/60 p-3">
        <p className="font-mono text-[11px] font-semibold text-muted-foreground uppercase">
          Security Validation Probes
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const spoofedPayload = {
                fileName: "spoofed-medical-scan.png",
                mimeType: "image/png",
                magicHeaderSignature: "<svg xmlns='http://www.w3.org/2000/svg'>",
                sizeBytes: 48_200,
              };
              setFileName(spoofedPayload.fileName);
              setMimeType(spoofedPayload.mimeType);
              setMagicHeader(spoofedPayload.magicHeaderSignature);
              setSizeBytes(spoofedPayload.sizeBytes);
              runUpload(spoofedPayload);
            }}
            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
          >
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            <span>Test Spoofed .svg Renamed .png (422)</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const oversizedPayload = {
                fileName: `${safeBase}-oversized.pdf`,
                mimeType: "application/pdf",
                magicHeaderSignature: "%PDF-1.7",
                sizeBytes: oversizedBytes,
              };
              setFileName(oversizedPayload.fileName);
              setMimeType(oversizedPayload.mimeType);
              setMagicHeader(oversizedPayload.magicHeaderSignature);
              setSizeBytes(oversizedPayload.sizeBytes);
              runUpload(oversizedPayload);
            }}
            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
          >
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            <span>
              Test Oversized File ({formatBytesReadable(oversizedBytes)} · 413)
            </span>
          </Button>
        </div>
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
        >
          <Upload className="size-4" aria-hidden="true" />
          <span>Validate &amp; Submit Document</span>
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Tab 2 — Mobile-First 201 Upload Checklist with RA 10173 Sec. 26(b) PEME
 * privacy assurance, HR resubmission feedback, 15-day waiver countdowns, and
 * entitlement-bound upload validation (`ent_max_file_bytes` + magic bytes).
 */
export function PreBoardingChecklistTab({
  hire,
  candidate,
  onNotify,
}: PreBoardingChecklistTabProps) {
  const { isPreBoardingLive, organization, entitlements } = useWorkspaceState();
  const [filterMode, setFilterMode] =
    React.useState<ChecklistFilterMode>("ALL");
  const [activeSlot, setActiveSlot] =
    React.useState<PreBoardingChecklistSlot | null>(null);
  const [clarityByDocId, setClarityByDocId] = React.useState<
    Record<string, AiDocumentPrecheckDto>
  >({});
  const [clarityLoadingDocId, setClarityLoadingDocId] = React.useState<
    string | null
  >(null);

  const canCheckSlotClarity = (slot: PreBoardingChecklistSlot): boolean =>
    isPreBoardingLive &&
    organization.org_ai_features_enabled &&
    !slot.doc_is_health_spi &&
    slot.doc_type !== "HEALTH_PEME" &&
    slot.status !== "DISPOSED" &&
    slot.status !== "PENDING" &&
    Boolean(slot.file_name) &&
    slot.av_scan_status === "CLEAN";

  const handleCheckSlotClarity = async (slot: PreBoardingChecklistSlot) => {
    if (!canCheckSlotClarity(slot)) return;
    setClarityLoadingDocId(slot.doc_id);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly precheck?: AiDocumentPrecheckDto;
        readonly message?: string;
      }>(`/api/preboarding/me/documents/${slot.doc_id}/precheck`, "POST", {});

      if (!res.ok || !res.data.precheck) {
        onNotify({
          tone: "error",
          code: res.data.code,
          message:
            res.data.message ??
            "Unable to run advisory clarity and legibility check.",
        });
        return;
      }

      const precheck = res.data.precheck;
      setClarityByDocId((prev) => ({
        ...prev,
        [slot.doc_id]: precheck,
      }));
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          `Advisory legibility check finished (${precheck.qualityGrade}).`,
      });
    } finally {
      setClarityLoadingDocId(null);
    }
  };

  const actionNeededSlots = React.useMemo(
    () =>
      candidate.checklistSlots.filter(
        (slot) =>
          slot.status === "PENDING" || slot.status === "NEEDS_RESUBMISSION"
      ),
    [candidate.checklistSlots]
  );

  const completedSlots = React.useMemo(
    () =>
      candidate.checklistSlots.filter(
        (slot) =>
          slot.status === "SUBMITTED" ||
          slot.status === "WAIVED" ||
          slot.status === "VERIFIED"
      ),
    [candidate.checklistSlots]
  );

  const visibleSlots = React.useMemo(() => {
    if (filterMode === "ACTION_NEEDED") return actionNeededSlots;
    if (filterMode === "COMPLETED") return completedSlots;
    return [...actionNeededSlots, ...completedSlots];
  }, [actionNeededSlots, completedSlots, filterMode]);

  return (
    <div className="space-y-5">
      {/* Checklist Filter Bar & Entitlement File Cap Info */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            201 Pre-Boarding Document Checklist
          </h2>
          <p className="text-xs text-muted-foreground">
            Upload PDF, PNG, or JPEG copies up to{" "}
            <strong className="font-mono font-semibold text-foreground">
              {formatBytesReadable(entitlements.ent_max_file_bytes)}
            </strong>
            . Uploads sync live into HR&apos;s scoped 201 verification queue.
          </p>
        </div>

        <div
          role="group"
          aria-label="Filter checklist documents"
          className="flex flex-wrap gap-2"
        >
          {(
            [
              {
                id: "ALL" as const,
                label: `All (${candidate.checklistSlots.length})`,
              },
              {
                id: "ACTION_NEEDED" as const,
                label: `Action Needed (${actionNeededSlots.length})`,
              },
              {
                id: "COMPLETED" as const,
                label: `Submitted / Waived / Verified (${completedSlots.length})`,
              },
            ] as const
          ).map((chip) => {
            const active = filterMode === chip.id;
            return (
              <Button
                key={chip.id}
                type="button"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => setFilterMode(chip.id)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold"
              >
                {chip.label}
              </Button>
            );
          })}
        </div>
      </div>

      {/* Checklist Cards */}
      {visibleSlots.length === 0 ? (
        <Card className="border border-border bg-card">
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <FileCheck2
              className="size-8 text-status-working-fg"
              aria-hidden="true"
            />
            <p className="text-sm font-semibold text-foreground">
              No remaining action items in this filter
            </p>
            <p className="max-w-md text-xs text-muted-foreground">
              All required 201 uploads for this view have been submitted,
              waived, or verified by HR.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {visibleSlots.map((slot) => {
            const statusMeta = SLOT_STATUS_META[slot.status];
            const StatusIcon = statusMeta.Icon;
            const canUpload =
              slot.status === "PENDING" ||
              slot.status === "NEEDS_RESUBMISSION" ||
              slot.status === "WAIVED";

            return (
              <Card
                key={slot.slot_id}
                className={cn(
                  "border bg-card transition-colors",
                  slot.status === "NEEDS_RESUBMISSION"
                    ? "border-status-overbreak-border"
                    : slot.doc_is_health_spi
                      ? "border-brand-teal/40"
                      : "border-border"
                )}
              >
                <CardHeader className="p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            statusMeta.badgeClass
                          )}
                        >
                          <StatusIcon
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{statusMeta.label}</span>
                        </Badge>

                        {slot.doc_is_health_spi && (
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-full border border-brand-teal/35 bg-brand-teal-subtle px-2.5 py-0.5 font-mono text-[10px] font-semibold text-accent-foreground"
                          >
                            <HeartPulse
                              className="size-3 shrink-0"
                              aria-hidden="true"
                            />
                            <span>HEALTH_PEME · Isolated SPI</span>
                          </Badge>
                        )}

                        {slot.status === "WAIVED" &&
                          slot.waiver_days_remaining !== null && (
                            <Badge
                              variant="outline"
                              className="rounded-full border-status-break-border font-mono text-[10px] font-semibold text-status-break-fg tabular-nums"
                            >
                              {slot.waiver_days_remaining}d left of{" "}
                              {slot.waiver_window_days ?? 15}d waiver (due{" "}
                              {slot.waiver_due_at})
                            </Badge>
                          )}
                      </div>

                      <CardTitle>
                        <h3 className="text-sm font-semibold text-foreground sm:text-base">
                          {slot.title}
                        </h3>
                      </CardTitle>
                      <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                        {slot.description}
                      </CardDescription>

                      {slot.file_name && (
                        <p className="font-mono text-[11px] text-muted-foreground">
                          File: {slot.file_name}
                          {slot.file_bytes !== null &&
                            ` (${formatBytesReadable(slot.file_bytes)})`}{" "}
                          · {slot.sha256_preview}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap shrink-0 items-center gap-2 sm:pt-1">
                      {canCheckSlotClarity(slot) && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={clarityLoadingDocId === slot.doc_id}
                          aria-label={`Check Clarity & Legibility for ${slot.title}`}
                          onClick={() => void handleCheckSlotClarity(slot)}
                          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-1.5 rounded-lg border-primary/40 bg-card px-3.5 text-xs font-semibold text-primary hover:bg-primary-subtle sm:w-auto"
                        >
                          <Sparkles className="size-3.5" aria-hidden="true" />
                          <span>
                            {clarityLoadingDocId === slot.doc_id
                              ? "Checking..."
                              : "Check Clarity & Legibility"}
                          </span>
                        </Button>
                      )}
                      {canUpload ? (
                        <Button
                          type="button"
                          variant={
                            slot.status === "NEEDS_RESUBMISSION"
                              ? "default"
                              : "outline"
                          }
                          onClick={() => setActiveSlot(slot)}
                          className={cn(
                            "min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:w-auto",
                            slot.status !== "NEEDS_RESUBMISSION" &&
                              "border-primary/40 text-primary hover:bg-primary-subtle"
                          )}
                        >
                          <Upload className="size-4" aria-hidden="true" />
                          <span>
                            {slot.status === "NEEDS_RESUBMISSION"
                              ? "Resubmit Document"
                              : slot.doc_is_health_spi
                                ? "Upload Confidential PEME"
                                : "Upload Document"}
                          </span>
                        </Button>
                      ) : (
                        <span className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-surface-subtle/70 px-3 text-xs font-semibold text-muted-foreground">
                          <ShieldCheck
                            className="size-4 text-status-working-fg"
                            aria-hidden="true"
                          />
                          <span>
                            {slot.status === "VERIFIED"
                              ? "Locked · Verified"
                              : "Queued for HR Review"}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* HR Rejection Note for NEEDS_RESUBMISSION */}
                  {slot.status === "NEEDS_RESUBMISSION" &&
                    slot.rejection_reason && (
                      <div
                        role="alert"
                        className="mt-3 flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs leading-relaxed font-medium text-status-overbreak-fg"
                      >
                        <AlertTriangle
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <p>{slot.rejection_reason}</p>
                      </div>
                    )}

                  {/* Advisory Clarity & Legibility Guidance (Non-PEME only) */}
                  {!slot.doc_is_health_spi && clarityByDocId[slot.doc_id] && (
                    <div className="mt-3">
                      <AiPrecheckSummary
                        precheck={clarityByDocId[slot.doc_id]}
                      />
                    </div>
                  )}

                  {/* RA 10173 Sec. 26(b) Assurance Callout on HEALTH_PEME */}
                  {slot.doc_is_health_spi && (
                    <div
                      role="note"
                      className="mt-3 flex items-start gap-2.5 rounded-xl border border-brand-teal/30 bg-brand-teal-subtle/70 p-3 text-xs leading-relaxed text-foreground"
                    >
                      <Lock
                        className="mt-0.5 size-4 shrink-0 text-brand-teal"
                        aria-hidden="true"
                      />
                      <p>
                        <strong>
                          RA 10173 Sec. 26(b) Protected Health Record:
                        </strong>{" "}
                        Your PEME certificate is strictly isolated inside HR&apos;s
                        AAL2 health vault. Line managers are permanently blocked
                        (403) from viewing medical documents or medical
                        completion counts.
                      </p>
                    </div>
                  )}
                </CardHeader>
              </Card>
            );
          })}
        </div>
      )}

      {/* Upload / Resubmit Dialog */}
      <Dialog
        open={activeSlot !== null}
        onOpenChange={(open) => {
          if (!open) setActiveSlot(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {activeSlot && (
            <PreBoardingUploadDialogBody
              key={activeSlot.slot_id}
              hireId={hire.pre_emp_id}
              slot={activeSlot}
              maxFileBytes={entitlements.ent_max_file_bytes}
              onClose={() => setActiveSlot(null)}
              onNotify={onNotify}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
