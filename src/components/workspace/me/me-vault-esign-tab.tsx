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
  FileCheck2,
  FileImage,
  FileSignature,
  FileText,
  FileUp,
  Lock,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { AiPrecheckSummary } from "@/components/workspace/ai/ai-precheck-summary";
import {
  getVaultFileTypeBadge,
  toVaultPresignedPreviewInput,
  useVaultDocumentPreview,
  VaultDocumentPreview,
} from "@/components/workspace/vault/vault-document-preview";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type { AiDocumentPrecheckDto } from "@/modules/ai-governance/service";
import { PAID_MAX_FILE_BYTES } from "@/lib/fixtures/workspace-org";
import {
  SELF_RETENTION_META,
  VAULT_DOCUMENT_TYPE_LABELS,
  type SelfDocumentStatus,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import {
  evaluateCrossEmployeeVaultAccess,
  evaluateSelfVaultVerificationGuard,
  evaluateTier2EnfNotarizationGuard,
  filterOwnEmployeeDocuments,
  formatBytesReadable,
} from "@/lib/workspace/self-service";

export interface MeVaultEsignTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const DOC_STATUS_META: Record<
  SelfDocumentStatus,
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
  ARCHIVED_UNFULFILLED: {
    label: "Archived Slot",
    badgeClass: "border-border bg-muted text-muted-foreground",
    Icon: Archive,
  },
  DISPOSED: {
    label: "Disposed",
    badgeClass: "border-border bg-muted text-muted-foreground",
    Icon: Lock,
  },
};

interface UploadTestPreset {
  readonly id: string;
  readonly label: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fileBytes: number;
  readonly tone: "valid" | "blocked";
}

const UPLOAD_TEST_PRESETS: readonly UploadTestPreset[] = [
  {
    id: "valid-pdf",
    label: "Valid PDF (1.8 MB)",
    fileName: "updated-document-copy.pdf",
    mimeType: "application/pdf",
    fileBytes: 1_887_436,
    tone: "valid",
  },
  {
    id: "oversized-pdf",
    label: "Oversized PDF (6.4 MB · 413)",
    fileName: "high-res-packet.pdf",
    mimeType: "application/pdf",
    fileBytes: 6_710_886,
    tone: "blocked",
  },
  {
    id: "blocked-svg",
    label: "Blocked SVG (.svg · 415)",
    fileName: "vector-id.svg",
    mimeType: "image/svg+xml",
    fileBytes: 42_000,
    tone: "blocked",
  },
  {
    id: "blocked-html",
    label: "Blocked HTML / Exe (.html · 415)",
    fileName: "receipt-loader.html",
    mimeType: "text/html",
    fileBytes: 18_432,
    tone: "blocked",
  },
];

export function MeVaultEsignTab({ onNotify }: MeVaultEsignTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    entitlements,
    employees,
    activeMember,
    selfServiceDocuments,
    recordPresignedGetAccess,
    uploadSelfDocumentMetadata,
    executeSelfTier1Esign,
  } = useWorkspaceState();

  const [inspectedDocId, setInspectedDocId] = React.useState<string | null>(
    null
  );
  const [previewDocId, setPreviewDocId] = React.useState<string | null>(null);
  const selfPreview = useVaultDocumentPreview();
  // Strictly initialized unchecked per NPC Advisory 2025-02 / RA 10173
  const [tier1ConsentChecked, setTier1ConsentChecked] = React.useState(false);
  const [typedSignature, setTypedSignature] = React.useState("");
  const [sheetAlert, setSheetAlert] = React.useState<{
    readonly tone: "success" | "error";
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [selfVerifyAlert, setSelfVerifyAlert] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);
  const [bolaAlert, setBolaAlert] = React.useState<{
    readonly code: string;
    readonly requestedDocId: string;
    readonly message: string;
  } | null>(null);
  const [enf409Alert, setEnf409Alert] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);
  const [clarityLoadingDocId, setClarityLoadingDocId] = React.useState<
    string | null
  >(null);
  const [clarityResult, setClarityResult] =
    React.useState<AiDocumentPrecheckDto | null>(null);

  const activeEmployee = React.useMemo(
    () => employees.find((emp) => emp.emp_id === activeMember.emp_id) ?? null,
    [activeMember.emp_id, employees]
  );

  // Strictly self-scoped (`doc_emp_id === activeMember.emp_id`)
  const ownDocuments = React.useMemo(
    () => filterOwnEmployeeDocuments(activeMember, selfServiceDocuments),
    [activeMember, selfServiceDocuments]
  );

  // Teammate document used solely as target for live Cross-Employee BOLA Wall probe (never listed)
  const teammateProbeTarget = React.useMemo(
    () =>
      selfServiceDocuments.find(
        (doc) => doc.doc_emp_id !== activeMember.emp_id
      ) ?? null,
    [activeMember.emp_id, selfServiceDocuments]
  );

  const inspectedDoc: WorkspaceSelfDocument | null = React.useMemo(() => {
    if (!inspectedDocId) return null;
    return (
      ownDocuments.find((doc) => doc.doc_id === inspectedDocId) ?? null
    );
  }, [inspectedDocId, ownDocuments]);

  const previewDoc: WorkspaceSelfDocument | null = React.useMemo(() => {
    if (!previewDocId) return null;
    return ownDocuments.find((doc) => doc.doc_id === previewDocId) ?? null;
  }, [ownDocuments, previewDocId]);

  const tier1PendingDoc = React.useMemo(
    () =>
      ownDocuments.find(
        (doc) =>
          doc.tpl_requires_esign &&
          !doc.tpl_requires_notarization &&
          doc.esg_tier === "TIER_1_RA8792" &&
          doc.esg_certificate === null
      ) ??
      ownDocuments.find(
        (doc) =>
          doc.tpl_requires_esign &&
          !doc.tpl_requires_notarization &&
          doc.esg_tier === "TIER_1_RA8792"
      ) ??
      null,
    [ownDocuments]
  );

  const tier2EnfDoc = React.useMemo(
    () =>
      ownDocuments.find((doc) => doc.tpl_requires_notarization) ?? null,
    [ownDocuments]
  );

  const openDocumentSheet = (doc: WorkspaceSelfDocument) => {
    setInspectedDocId(doc.doc_id);
    setTier1ConsentChecked(false);
    setTypedSignature("");
    setSheetAlert(null);
    setEnf409Alert(null);
  };

  const handleCloseSheet = (open: boolean) => {
    if (!open) {
      setInspectedDocId(null);
      setTier1ConsentChecked(false);
      setTypedSignature("");
      setSheetAlert(null);
      setEnf409Alert(null);
    }
  };

  const handleSimulatedUpload = async (
    docId: string,
    fileName: string,
    mimeType: string,
    fileBytes: number,
    file?: File
  ) => {
    const result = await uploadSelfDocumentMetadata({
      docId,
      fileName,
      mimeType,
      fileBytes,
      file: file ?? null,
    });

    setSheetAlert({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleNativeFileInput = (
    docId: string,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    void handleSimulatedUpload(
      docId,
      file.name,
      file.type || "application/octet-stream",
      file.size,
      file
    );
    event.target.value = "";
  };

  const handleSubmitTier1Esign = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!inspectedDoc) return;

    const result = await executeSelfTier1Esign({
      docId: inspectedDoc.doc_id,
      consentChecked: tier1ConsentChecked,
      typedSignature,
    });

    setSheetAlert({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleTestSelfVerification403 = () => {
    const targetDoc =
      ownDocuments.find((doc) => doc.doc_status === "SUBMITTED") ??
      ownDocuments[0];
    if (!targetDoc) return;

    const result = evaluateSelfVaultVerificationGuard(activeMember, targetDoc);
    setSelfVerifyAlert({
      code: result.code,
      message: result.message,
    });
    onNotify({
      tone: "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleTestCrossEmployeeBola403 = () => {
    const target = teammateProbeTarget ?? {
      doc_id: "doc-me-301",
      doc_emp_id: "emp-006",
    };
    const result = evaluateCrossEmployeeVaultAccess(activeMember, target);
    if (!result.allowed) {
      setBolaAlert({
        code: result.code,
        requestedDocId: result.requestedDocId,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
    }
  };

  const handleVerifyTier2Enf409 = (doc: WorkspaceSelfDocument) => {
    const guard = evaluateTier2EnfNotarizationGuard(doc);
    setEnf409Alert({
      code: guard.code,
      message: guard.message,
    });
    onNotify({
      tone: "error",
      code: guard.code,
      message: guard.message,
    });
  };

  const isUploadableSlot = (doc: WorkspaceSelfDocument): boolean =>
    !doc.tpl_requires_esign &&
    !doc.tpl_requires_notarization &&
    (doc.doc_status === "PENDING" || doc.doc_status === "NEEDS_RESUBMISSION");

  // Strictly employee's own CLEAN uploaded or signed documents (RA 10173 Sec. 16(c))
  const canPreviewOwnDocument = (doc: WorkspaceSelfDocument): boolean =>
    doc.doc_emp_id === activeMember.emp_id &&
    doc.doc_status !== "DISPOSED" &&
    doc.doc_status !== "PENDING" &&
    Boolean(doc.doc_storage_object_key) &&
    Boolean(doc.doc_file_name) &&
    (doc.doc_av_scan_status ?? "NOT_APPLICABLE") === "CLEAN";

  const loadOwnDocumentPreview = async (doc: WorkspaceSelfDocument) => {
    if (doc.doc_emp_id !== activeMember.emp_id) return;
    if (!isLiveMode) {
      selfPreview.resetPreview();
      return;
    }

    const ticket = selfPreview.beginLoading(doc.doc_id);
    const result = await recordPresignedGetAccess({ docId: doc.doc_id });

    if (!result.ok || !result.descriptor) {
      selfPreview.failPreview(ticket, doc.doc_id, {
        code: result.code ?? null,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    void selfPreview.loadFromPresigned(
      doc.doc_id,
      toVaultPresignedPreviewInput(result.descriptor, doc),
      ticket
    );
  };

  const handleOpenSelfPreview = (doc: WorkspaceSelfDocument) => {
    if (!canPreviewOwnDocument(doc)) return;
    setPreviewDocId(doc.doc_id);
    void loadOwnDocumentPreview(doc);
  };

  const handleCloseSelfPreview = (open: boolean) => {
    if (!open) {
      selfPreview.resetPreview();
      setPreviewDocId(null);
    }
  };

  const canCheckOwnClarity = (doc: WorkspaceSelfDocument): boolean =>
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("DOC_OCR_BLUR") &&
    doc.doc_emp_id === activeMember.emp_id &&
    !doc.doc_is_health_spi &&
    doc.doc_type !== "HEALTH_PEME" &&
    doc.doc_status !== "DISPOSED" &&
    doc.doc_status !== "PENDING" &&
    Boolean(doc.doc_storage_object_key) &&
    Boolean(doc.doc_file_name) &&
    (doc.doc_av_scan_status ?? "NOT_APPLICABLE") === "CLEAN";

  const handleCheckOwnClarity = async (doc: WorkspaceSelfDocument) => {
    if (!canCheckOwnClarity(doc)) return;
    setClarityLoadingDocId(doc.doc_id);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly precheck?: AiDocumentPrecheckDto;
        readonly message?: string;
      }>(`/api/workspace/ai/documents/${doc.doc_id}/precheck`, "POST", {});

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

      setClarityResult(res.data.precheck);
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          `Advisory clarity check completed (${res.data.precheck.qualityGrade}).`,
      });
    } finally {
      setClarityLoadingDocId(null);
    }
  };

  const activeMaxFileLabel = formatBytesReadable(
    entitlements.ent_max_file_bytes
  );
  const paidMaxFileLabel = formatBytesReadable(PAID_MAX_FILE_BYTES);

  return (
    <div className="space-y-6">
      {/* 1. RA 10173 Sec. 16(c) Self-Access Banner */}
      <div
        role="note"
        className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 px-5 py-4 text-xs sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-brand-teal"
            aria-hidden="true"
          />
          <p className="leading-relaxed text-foreground">
            <strong className="font-semibold">
              Personal 201 Dossier (RA 10173 Sec. 16(c)):
            </strong>{" "}
            Strictly scoped to{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px]">
              doc_emp_id === {activeMember.emp_id}
            </code>{" "}
            with zero teammate rows. Upload cap:{" "}
            <strong className="font-mono">{activeMaxFileLabel}</strong> via{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px]">
              ent_max_file_bytes
            </code>{" "}
            (active entitlement; paid entitlements provision up to{" "}
            {paidMaxFileLabel}). Legal Hold and HR Verify controls are strictly
            omitted.
          </p>
        </div>
        <Badge
          variant="outline"
          className="w-fit shrink-0 rounded-full border-border bg-card px-2.5 py-1 font-mono text-[11px] font-semibold text-foreground"
        >
          {ownDocuments.length} Personal{" "}
          {ownDocuments.length === 1 ? "Record" : "Records"}
        </Badge>
      </div>

      {/* 2. Personal 201 Dossier Table */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                  My 201 Documents &amp; Statutory Retention
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Inspect your personal copies, submit metadata-validated
                re-uploads (PDF, PNG, JPEG only), and sign Tier-1 RA 8792
                documents.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {ownDocuments.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">
              No personal 201 documents are currently assigned to your account.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-border bg-muted/30 hover:bg-muted/30">
                  <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground sm:px-6">
                    Document &amp; Template
                  </TableHead>
                  <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                    Status
                  </TableHead>
                  <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                    Statutory Retention
                  </TableHead>
                  <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground sm:px-6">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ownDocuments.map((doc) => {
                  const statusMeta = DOC_STATUS_META[doc.doc_status];
                  const StatusIcon = statusMeta.Icon;
                  const retention =
                    SELF_RETENTION_META[doc.doc_retention_class];
                  const fileTypeBadge = getVaultFileTypeBadge(
                    doc.doc_mime_type,
                    doc.doc_file_name
                  );
                  const formattedFileSize =
                    doc.doc_file_bytes !== null && doc.doc_file_bytes > 0
                      ? formatBytesReadable(doc.doc_file_bytes)
                      : null;
                  const showPreviewButton = canPreviewOwnDocument(doc);

                  const actionLabel = doc.tpl_requires_notarization
                    ? "View ENF Notice"
                    : doc.tpl_requires_esign && doc.esg_certificate === null
                      ? "Review & E-Sign"
                      : isUploadableSlot(doc)
                        ? doc.doc_status === "NEEDS_RESUBMISSION"
                          ? "Re-Upload"
                          : "Upload File"
                        : doc.esg_certificate !== null
                          ? "Certificate"
                          : "Inspect Copy";

                  return (
                    <TableRow
                      key={doc.doc_id}
                      className="border-border/50 hover:bg-muted/30"
                    >
                      <TableCell className="max-w-md px-5 py-4 whitespace-normal sm:px-6">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-medium text-foreground">
                            {doc.doc_title}
                          </p>
                          {doc.doc_type && (
                            <Badge
                              variant="outline"
                              className={cn(
                                "rounded-full px-2 py-0 text-[10px] font-semibold",
                                doc.doc_type === "PROBATION_EXTENSION"
                                  ? "border-primary/30 bg-primary-subtle text-primary"
                                  : "border-border bg-surface-subtle text-muted-foreground"
                              )}
                            >
                              {VAULT_DOCUMENT_TYPE_LABELS[doc.doc_type]}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {doc.doc_id} · {doc.doc_tpl_code} ({doc.doc_tpl_version})
                          {" · "}
                          {doc.doc_sha256_preview}
                        </p>
                        {(doc.doc_file_name || fileTypeBadge) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {fileTypeBadge && (
                              <Badge
                                variant="outline"
                                className="gap-1 rounded-md border-border bg-surface-subtle px-1.5 py-0 font-mono text-[10px] font-semibold text-foreground"
                              >
                                {fileTypeBadge === "PDF" ? (
                                  <FileText
                                    className="size-3 text-primary"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <FileImage
                                    className="size-3 text-brand-teal"
                                    aria-hidden="true"
                                  />
                                )}
                                <span>{fileTypeBadge}</span>
                                {formattedFileSize && (
                                  <span>· {formattedFileSize}</span>
                                )}
                              </Badge>
                            )}
                            {doc.doc_file_name && (
                              <span className="max-w-[220px] truncate font-mono text-[11px] text-foreground">
                                {doc.doc_file_name}
                              </span>
                            )}
                          </div>
                        )}
                        {doc.doc_status === "NEEDS_RESUBMISSION" &&
                          doc.doc_rejection_reason && (
                            <p className="mt-1 text-xs font-medium text-status-overbreak-fg">
                              HR Note: {doc.doc_rejection_reason}
                            </p>
                          )}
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

                          {doc.doc_status === "WAIVED" &&
                            doc.doc_waiver_days_remaining !== null && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-status-break-fg">
                                <Clock className="size-3" aria-hidden="true" />
                                <span>
                                  {doc.doc_waiver_days_remaining}/
                                  {doc.doc_waiver_window_days ?? 15}d left
                                </span>
                              </span>
                            )}

                          {doc.tpl_requires_notarization && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2 py-0.5 font-mono text-[11px] font-semibold text-status-break-fg">
                              <Lock className="size-3" aria-hidden="true" />
                              <span>409 ENF Required</span>
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="py-4">
                        <Badge
                          variant="outline"
                          className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground"
                        >
                          {doc.doc_retention_class}
                        </Badge>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {retention.shortLabel} · until{" "}
                          <span className="font-mono text-foreground">
                            {doc.doc_retention_until}
                          </span>
                        </p>
                      </TableCell>

                      <TableCell className="px-5 py-4 text-right sm:px-6">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canCheckOwnClarity(doc) && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={clarityLoadingDocId === doc.doc_id}
                              aria-label={`Check Clarity & Legibility for ${doc.doc_title}`}
                              onClick={() => void handleCheckOwnClarity(doc)}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-primary/40 bg-card px-3 text-xs font-semibold text-primary hover:bg-primary-subtle"
                            >
                              <Sparkles
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>
                                {clarityLoadingDocId === doc.doc_id
                                  ? "Checking..."
                                  : "Check Clarity & Legibility"}
                              </span>
                            </Button>
                          )}
                          {showPreviewButton && (
                            <Button
                              type="button"
                              variant="outline"
                              aria-label={`Preview ${doc.doc_title}`}
                              onClick={() => handleOpenSelfPreview(doc)}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>Preview</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant={
                              (doc.tpl_requires_esign &&
                                doc.esg_certificate === null) ||
                              isUploadableSlot(doc)
                                ? "default"
                                : "outline"
                            }
                            onClick={() => openDocumentSheet(doc)}
                            className={cn(
                              "min-h-11 min-w-28 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold",
                              !(
                                (doc.tpl_requires_esign &&
                                  doc.esg_certificate === null) ||
                                isUploadableSlot(doc)
                              ) &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {actionLabel}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 3. Two-Track Electronic Signature & Tier-2 ENF Guardrail Cards */}
      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {tier1PendingDoc && (
          <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-primary">
                  Tier-1 Native Electronic Signature · RA 8792
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                    tier1PendingDoc.esg_certificate
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-primary/30 bg-primary-subtle text-primary"
                  )}
                >
                  {tier1PendingDoc.esg_certificate ? (
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                  ) : (
                    <FileSignature className="size-3" aria-hidden="true" />
                  )}
                  <span>
                    {tier1PendingDoc.esg_certificate
                      ? "Executed"
                      : "Pending Signature"}
                  </span>
                </span>
              </div>
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {tier1PendingDoc.doc_title}
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Requires pre-unchecked affirmative consent (NPC Advisory
                2025-02) and typed legal name, sealing a SHA-256 preview and
                printable Certificate of Completion directly into your 201 list.
              </p>
            </div>

            <Button
              type="button"
              variant={tier1PendingDoc.esg_certificate ? "outline" : "default"}
              onClick={() => openDocumentSheet(tier1PendingDoc)}
              className={cn(
                "min-h-11 min-w-11 w-fit scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold",
                tier1PendingDoc.esg_certificate &&
                  "border-border-strong bg-card text-foreground"
              )}
            >
              <span>
                {tier1PendingDoc.esg_certificate
                  ? "View Certificate of Completion"
                  : "Open RA 8792 E-Sign"}
              </span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}

        {tier2EnfDoc && (
          <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-status-break-fg">
                  Tier-2 ENF Notarization Guardrail · SC A.M. No. 24-10-14-SC
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-break-fg">
                  <Lock className="size-3" aria-hidden="true" />
                  <span>409 REQUIRES_ENF_NOTARIZATION</span>
                </span>
              </div>
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {tier2EnfDoc.doc_title}
              </h3>
              <div
                role="alert"
                className="rounded-lg border border-status-break-border bg-status-break-bg/70 p-3 text-xs leading-relaxed text-status-break-fg"
              >
                <strong>Unremovable Statutory Notice:</strong> Native RA 8792
                e-sign is permanently disabled for notarization-bound
                instruments. Complete execution before a physical Notary Public
                or an SC-accredited Electronic Notarization Facility (
                <strong>
                  {tier2EnfDoc.esg_enf_accredited_providers.join(", ")}
                </strong>
                ).
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled
                aria-disabled="true"
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong px-3.5 text-xs font-semibold"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Native E-Sign Disabled</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => openDocumentSheet(tier2EnfDoc)}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
              >
                <span>Open ENF Guidance</span>
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 4. Interactive Security Guardrail Verification (Anti-Self-Approval + Cross-Employee BOLA Wall) */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <CardTitle>
            <h2 className="font-heading text-base font-semibold text-foreground">
              201 Vault Security Guardrail Checks
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Verify live Anti-Self-Approval and Cross-Employee BOLA isolation
            without exposing teammate records.
          </CardDescription>
        </CardHeader>

        <CardContent className="grid grid-cols-1 gap-4 p-5 sm:p-6 lg:grid-cols-2">
          {/* Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`) */}
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/40 p-4">
            <div className="space-y-1">
              <p className="font-mono text-[11px] font-semibold text-primary">
                403_SELF_VERIFICATION_BLOCKED
              </p>
              <h3 className="text-sm font-semibold text-foreground">
                Anti-Self-Approval Guard
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                HR verification controls are disabled for self-owned uploads.
                Test direct verification against your own 201 file below.
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleTestSelfVerification403}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <ShieldAlert className="size-4" aria-hidden="true" />
              <span>Test Self-Verification (403)</span>
            </Button>

            {selfVerifyAlert && (
              <div
                role="alert"
                className="space-y-1 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
              >
                <p className="font-mono text-[11px] font-semibold">
                  {selfVerifyAlert.code}
                </p>
                <p className="leading-relaxed">{selfVerifyAlert.message}</p>
              </div>
            )}
          </div>

          {/* Cross-Employee BOLA Wall (`403_CROSS_EMPLOYEE_VAULT_DENIED`) */}
          <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/40 p-4">
            <div className="space-y-1">
              <p className="font-mono text-[11px] font-semibold text-primary">
                403_CROSS_EMPLOYEE_VAULT_DENIED
              </p>
              <h3 className="text-sm font-semibold text-foreground">
                Cross-Employee BOLA Wall
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Simulates a direct fetch against a teammate&apos;s{" "}
                <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                  doc_id
                </code>{" "}
                confirming 403 Forbidden with zero metadata leakage.
              </p>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleTestCrossEmployeeBola403}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <Lock className="size-4" aria-hidden="true" />
              <span>
                Test Teammate Doc Fetch (
                {teammateProbeTarget?.doc_id ?? "doc-me-301"} · 403)
              </span>
            </Button>

            {bolaAlert && (
              <div
                role="alert"
                className="space-y-1 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
              >
                <p className="font-mono text-[11px] font-semibold">
                  {bolaAlert.code} · Target: {bolaAlert.requestedDocId} ·
                  Payload: null
                </p>
                <p className="leading-relaxed">{bolaAlert.message}</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* =====================================================================
       * DOCUMENT INSPECTOR, RE-UPLOAD, TIER-1 E-SIGN & ENF SHEET
       * =================================================================== */}
      <Sheet open={inspectedDoc !== null} onOpenChange={handleCloseSheet}>
        <SheetContent
          side="right"
          className="w-full max-w-xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-xl"
        >
          {inspectedDoc && (
            <>
              <SheetHeader className="border-b border-border px-6 py-5 pr-12">
                <div className="flex flex-wrap items-center gap-2 pb-1">
                  {(() => {
                    const meta = DOC_STATUS_META[inspectedDoc.doc_status];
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
                  <Badge
                    variant="outline"
                    className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-foreground"
                  >
                    {inspectedDoc.doc_retention_class}
                  </Badge>
                </div>

                <SheetTitle className="font-heading text-base font-semibold text-foreground">
                  {inspectedDoc.doc_title}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {activeMember.emp_legal_full_name} ({activeMember.emp_code}) ·{" "}
                  {inspectedDoc.doc_tpl_code} ({inspectedDoc.doc_tpl_version})
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-6 px-6 py-6">
                {sheetAlert && (
                  <div
                    role={sheetAlert.tone === "error" ? "alert" : "status"}
                    aria-live="polite"
                    className={cn(
                      "flex items-start gap-2.5 rounded-xl border p-3.5 text-xs leading-relaxed font-medium",
                      sheetAlert.tone === "error"
                        ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                        : "border-status-working-border bg-status-working-bg text-status-working-fg"
                    )}
                  >
                    {sheetAlert.tone === "error" ? (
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
                    <div className="space-y-0.5">
                      {sheetAlert.code && (
                        <p className="font-mono text-[11px] font-semibold">
                          {sheetAlert.code}
                        </p>
                      )}
                      <p>{sheetAlert.message}</p>
                    </div>
                  </div>
                )}

                {/* Document Retention & File Metadata */}
                <dl className="grid grid-cols-1 gap-3 rounded-xl bg-muted/40 p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Retention Class</dt>
                    <dd className="mt-0.5 font-semibold text-foreground">
                      {
                        SELF_RETENTION_META[inspectedDoc.doc_retention_class]
                          .fullLabel
                      }
                    </dd>
                    <dd className="text-[11px] text-muted-foreground">
                      {
                        SELF_RETENTION_META[inspectedDoc.doc_retention_class]
                          .statutoryCitation
                      }
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">Retention Horizon</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-foreground">
                      {inspectedDoc.doc_retention_until}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">SHA-256 Digest</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] font-semibold text-foreground">
                      {inspectedDoc.esg_certificate?.esg_pdf_sha256_hash ??
                        inspectedDoc.doc_sha256_preview}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-muted-foreground">File Metadata</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-foreground">
                      {inspectedDoc.doc_status === "DISPOSED"
                        ? "Disposed (storage key zeroed per RA 10173 Sec. 27(b))"
                        : inspectedDoc.doc_file_name
                          ? `${inspectedDoc.doc_file_name} (${inspectedDoc.doc_file_bytes ? formatBytesReadable(inspectedDoc.doc_file_bytes) : "PDF"})`
                          : "No file uploaded yet"}
                    </dd>
                  </div>

                  {inspectedDoc.doc_status === "WAIVED" &&
                    inspectedDoc.doc_waiver_days_remaining !== null && (
                      <div className="sm:col-span-2">
                        <dt className="text-muted-foreground">
                          15-Day Waiver Countdown
                        </dt>
                        <dd className="mt-0.5 font-semibold text-status-break-fg">
                          {inspectedDoc.doc_waiver_days_remaining} of{" "}
                          {inspectedDoc.doc_waiver_window_days ?? 15} days
                          remaining before HR follow-up escalation
                          {inspectedDoc.doc_waiver_due_at
                            ? ` (Due ${inspectedDoc.doc_waiver_due_at})`
                            : ""}
                        </dd>
                      </div>
                    )}

                  {inspectedDoc.doc_verified_by_name && (
                    <div className="sm:col-span-2">
                      <dt className="text-muted-foreground">Verified By</dt>
                      <dd className="mt-0.5 font-medium text-status-working-fg">
                        {inspectedDoc.doc_verified_by_name} ·{" "}
                        <span className="font-mono">
                          {inspectedDoc.doc_verified_at_utc}
                        </span>
                      </dd>
                    </div>
                  )}

                  {canPreviewOwnDocument(inspectedDoc) && (
                    <div className="sm:col-span-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleOpenSelfPreview(inspectedDoc)}
                        className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                      >
                        <Eye className="size-4 text-primary" aria-hidden="true" />
                        <span>Open Secure File Preview</span>
                      </Button>
                    </div>
                  )}
                </dl>

                {inspectedDoc.doc_status === "NEEDS_RESUBMISSION" &&
                  inspectedDoc.doc_rejection_reason && (
                    <div
                      role="alert"
                      className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/60 p-3.5 text-xs text-status-overbreak-fg"
                    >
                      <p className="font-semibold">HR Resubmission Note</p>
                      <p className="mt-1 leading-relaxed text-foreground">
                        {inspectedDoc.doc_rejection_reason}
                      </p>
                    </div>
                  )}

                {/* A. Metadata-Only Upload / Re-Upload Simulation */}
                {isUploadableSlot(inspectedDoc) && (
                  <>
                    <Separator className="bg-border/60" />
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-foreground">
                          Metadata-Only Upload Validation
                        </h3>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Enforces active{" "}
                          <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                            ent_max_file_bytes
                          </code>{" "}
                          ({activeMaxFileLabel} trial / {paidMaxFileLabel} paid)
                          and strict MIME allowlist (
                          <code className="font-mono text-[11px]">
                            application/pdf
                          </code>
                          ,{" "}
                          <code className="font-mono text-[11px]">
                            image/png
                          </code>
                          ,{" "}
                          <code className="font-mono text-[11px]">
                            image/jpeg
                          </code>
                          ). SVG, HTML, and executable payloads are rejected.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`self-upload-${inspectedDoc.doc_id}`}
                          className="block text-xs font-semibold text-foreground"
                        >
                          Select Local File (Metadata Read Only — Zero Storage)
                        </label>
                        <input
                          id={`self-upload-${inspectedDoc.doc_id}`}
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg"
                          onChange={(e) =>
                            handleNativeFileInput(inspectedDoc.doc_id, e)
                          }
                          className="block min-h-11 w-full cursor-pointer rounded-lg border border-input bg-card px-3 py-2 text-xs text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary-subtle file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary"
                        />
                      </div>

                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-muted-foreground">
                          Quick Metadata Simulation Presets
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {UPLOAD_TEST_PRESETS.map((preset) => (
                            <Button
                              key={preset.id}
                              type="button"
                              variant={
                                preset.tone === "valid" ? "default" : "outline"
                              }
                              onClick={() =>
                                handleSimulatedUpload(
                                  inspectedDoc.doc_id,
                                  preset.fileName,
                                  preset.mimeType,
                                  preset.fileBytes
                                )
                              }
                              className={cn(
                                "min-h-11 min-w-11 scroll-mt-24 justify-start gap-2 rounded-lg px-3 text-xs font-semibold",
                                preset.tone === "blocked" &&
                                  "border-status-overbreak-border bg-card text-status-overbreak-fg hover:bg-status-overbreak-bg"
                              )}
                            >
                              {preset.tone === "valid" ? (
                                <FileUp
                                  className="size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : (
                                <ShieldAlert
                                  className="size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">{preset.label}</span>
                            </Button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}

                {/* B. Tier-1 Native RA 8792 E-Sign Flow & Printable Certificate of Completion */}
                {inspectedDoc.tpl_requires_esign &&
                  !inspectedDoc.tpl_requires_notarization && (
                    <>
                      <Separator className="bg-border/60" />
                      <div className="space-y-4">
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold text-foreground">
                            Tier-1 Native Electronic Signature (RA 8792)
                          </h3>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            Interpolated with your employee profile for{" "}
                            {organization.org_name}.
                          </p>
                        </div>

                        {/* Interpolated Document Preview */}
                        <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                            <span className="font-semibold text-foreground">
                              {inspectedDoc.doc_title}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {inspectedDoc.doc_tpl_code} ·{" "}
                              {inspectedDoc.doc_tpl_version}
                            </span>
                          </div>
                          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div>
                              <dt className="text-muted-foreground">
                                Employee Legal Name
                              </dt>
                              <dd className="font-semibold text-foreground">
                                {activeMember.emp_legal_full_name}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground">
                                Employee Code &amp; Unit
                              </dt>
                              <dd className="font-mono text-foreground">
                                {activeMember.emp_code} ·{" "}
                                {activeMember.primaryOuName}
                              </dd>
                            </div>
                            <div className="sm:col-span-2">
                              <dt className="text-muted-foreground">
                                Account Email
                              </dt>
                              <dd className="font-mono text-foreground">
                                {activeEmployee?.emp_email ??
                                  `${activeMember.emp_code.toLowerCase()}@cebuwave.example`}
                              </dd>
                            </div>
                          </dl>
                          <div className="space-y-1.5 border-t border-border pt-2.5 leading-relaxed text-muted-foreground">
                            {inspectedDoc.esg_body_clauses.map(
                              (clause, idx) => (
                                <p key={idx}>{clause}</p>
                              )
                            )}
                          </div>
                        </div>

                        {inspectedDoc.esg_certificate ? (
                          <div className="space-y-3 rounded-xl border border-status-working-border bg-status-working-bg/50 p-4 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 font-semibold text-status-working-fg">
                                <FileCheck2
                                  className="size-4 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  RA 8792 Certificate of Completion
                                </span>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => window.print()}
                                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-working-border bg-card px-3 text-xs font-semibold text-foreground"
                              >
                                <Printer
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>Print Certificate</span>
                              </Button>
                            </div>

                            <dl className="grid grid-cols-1 gap-2.5 rounded-lg bg-card/90 p-3.5 sm:grid-cols-2">
                              <div>
                                <dt className="text-muted-foreground">
                                  Signer User ID (esg_signer_usr_id)
                                </dt>
                                <dd className="font-mono font-semibold text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_signer_usr_id
                                  }
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">
                                  Typed Signature
                                </dt>
                                <dd className="font-semibold text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_typed_signature
                                  }
                                </dd>
                              </div>
                              <div className="sm:col-span-2">
                                <dt className="text-muted-foreground">
                                  Signer Email (esg_signer_email)
                                </dt>
                                <dd className="font-mono text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_signer_email
                                  }
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">
                                  Server-UTC Signed At (esg_signed_at)
                                </dt>
                                <dd className="font-mono text-foreground tabular-nums">
                                  {inspectedDoc.esg_certificate.esg_signed_at}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">
                                  Template Version (esg_tpl_version)
                                </dt>
                                <dd className="font-mono text-foreground">
                                  {inspectedDoc.esg_certificate.esg_tpl_code} ·{" "}
                                  {inspectedDoc.esg_certificate.esg_tpl_version}
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">
                                  Client IP (RFC 5737 Audit Ref)
                                </dt>
                                <dd className="font-mono text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_signer_ip_address
                                  }
                                </dd>
                              </div>
                              <div>
                                <dt className="text-muted-foreground">
                                  User-Agent Summary
                                </dt>
                                <dd className="text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_signer_user_agent
                                  }
                                </dd>
                              </div>
                              <div className="sm:col-span-2">
                                <dt className="text-muted-foreground">
                                  Frozen SHA-256 Digest (esg_pdf_sha256_hash)
                                </dt>
                                <dd className="break-all font-mono font-semibold text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_pdf_sha256_hash
                                  }
                                </dd>
                              </div>
                              <div className="sm:col-span-2">
                                <dt className="text-muted-foreground">
                                  Statutory Basis
                                </dt>
                                <dd className="text-foreground">
                                  {
                                    inspectedDoc.esg_certificate
                                      .esg_statutory_basis
                                  }
                                </dd>
                              </div>
                            </dl>
                          </div>
                        ) : (
                          <form
                            onSubmit={handleSubmitTier1Esign}
                            className="space-y-4"
                          >
                            {/* Pre-unchecked RA 10173 / RA 8792 Consent Checkbox (NPC Adv. 2025-02) */}
                            <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
                              <Checkbox
                                id={`me-tier1-consent-${inspectedDoc.doc_id}`}
                                checked={tier1ConsentChecked}
                                onCheckedChange={(checked) =>
                                  setTier1ConsentChecked(checked)
                                }
                                className="mt-0.5"
                              />
                              <label
                                htmlFor={`me-tier1-consent-${inspectedDoc.doc_id}`}
                                className="cursor-pointer text-xs leading-relaxed text-foreground"
                              >
                                I have read the{" "}
                                <strong className="text-primary">
                                  RA 10173
                                </strong>{" "}
                                Data Privacy Notice and affirmatively consent to
                                sign this document electronically under{" "}
                                <strong className="text-primary">
                                  RA 8792
                                </strong>{" "}
                                (NPC Advisory 2025-02 opt-in).
                              </label>
                            </div>

                            <div className="space-y-1.5">
                              <label
                                htmlFor={`me-tier1-sig-${inspectedDoc.doc_id}`}
                                className="block text-xs font-semibold text-foreground"
                              >
                                Typed Full Legal Name Signature
                              </label>
                              <input
                                id={`me-tier1-sig-${inspectedDoc.doc_id}`}
                                type="text"
                                value={typedSignature}
                                onChange={(e) =>
                                  setTypedSignature(e.target.value)
                                }
                                placeholder={activeMember.emp_legal_full_name}
                                aria-describedby={`me-tier1-sig-help-${inspectedDoc.doc_id}`}
                                className={INPUT_CLASS}
                              />
                              <p
                                id={`me-tier1-sig-help-${inspectedDoc.doc_id}`}
                                className="text-[11px] text-muted-foreground"
                              >
                                Generates a frozen SHA-256 preview digest and
                                printable Certificate of Completion.
                              </p>
                            </div>

                            <Button
                              type="submit"
                              disabled={
                                !tier1ConsentChecked ||
                                typedSignature.trim().length < 3
                              }
                              className="min-h-11 min-w-11 w-full scroll-mt-24 justify-center gap-2 rounded-lg text-sm font-semibold"
                            >
                              <FileSignature
                                className="size-4"
                                aria-hidden="true"
                              />
                              <span>Execute Tier-1 RA 8792 E-Sign</span>
                            </Button>
                          </form>
                        )}
                      </div>
                    </>
                  )}

                {/* C. Tier-2 SC A.M. No. 24-10-14-SC ENF Notarization Guardrail */}
                {inspectedDoc.tpl_requires_notarization && (
                  <>
                    <Separator className="bg-border/60" />
                    <div className="space-y-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold text-foreground">
                          Tier-2 ENF Notarization Required (SC A.M. No.
                          24-10-14-SC)
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                            tpl_requires_notarization = true
                          </code>{" "}
                          permanently blocks native RA 8792 e-sign.
                        </p>
                      </div>

                      {/* Unremovable Statutory Banner */}
                      <div
                        role="alert"
                        className="rounded-xl border border-status-break-border bg-status-break-bg p-4 text-xs leading-relaxed text-status-break-fg"
                      >
                        <p className="flex items-center gap-1.5 font-bold">
                          <ShieldAlert
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span>
                            Mandatory Statutory Notice — SC A.M. No. 24-10-14-SC
                          </span>
                        </p>
                        <p className="mt-1.5">
                          This instrument requires formal notarization and
                          cannot be executed via native electronic signature.
                          Coordinate with HR to complete notarization before a
                          physical Notary Public or an SC-accredited Electronic
                          Notarization Facility (ENF):{" "}
                          <strong>
                            {inspectedDoc.esg_enf_accredited_providers.join(
                              ", "
                            )}
                          </strong>
                          .
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        disabled
                        aria-disabled="true"
                        className="min-h-11 min-w-11 w-full scroll-mt-24 justify-center gap-2 rounded-lg border-border-strong text-xs font-semibold"
                      >
                        <Lock className="size-4" aria-hidden="true" />
                        <span>
                          Native E-Sign Permanently Disabled (409 Conflict)
                        </span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleVerifyTier2Enf409(inspectedDoc)}
                        className="min-h-11 min-w-11 w-full scroll-mt-24 justify-center gap-2 rounded-lg border-status-overbreak-border bg-card text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                      >
                        <ShieldAlert className="size-4" aria-hidden="true" />
                        <span>Verify 409 REQUIRES_ENF_NOTARIZATION Guard</span>
                      </Button>

                      {enf409Alert && (
                        <div
                          role="alert"
                          className="space-y-1 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                        >
                          <p className="font-mono text-[11px] font-semibold">
                            409 Conflict: {enf409Alert.code}
                          </p>
                          <p className="leading-relaxed">
                            {enf409Alert.message}
                          </p>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* =====================================================================
       * SELF-SERVICE SECURE DOCUMENT PREVIEW DIALOG (RA 10173 Sec. 16(c))
       * Strictly employee's own CLEAN documents via @base-ui/react Dialog
       * =================================================================== */}
      <Dialog open={previewDoc !== null} onOpenChange={handleCloseSelfPreview}>
        <DialogContent
          showCloseButton={true}
          className="flex max-h-[94vh] w-full max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
        >
          {previewDoc && (
            <>
              <DialogHeader className="border-b border-border px-6 py-4 pr-14">
                <DialogTitle className="text-base font-semibold text-foreground">
                  {previewDoc.doc_title}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Personal 201 Copy (RA 10173 Sec. 16(c)) ·{" "}
                  <strong className="text-foreground">
                    {activeMember.emp_legal_full_name}
                  </strong>{" "}
                  ({activeMember.emp_code})
                  {previewDoc.doc_file_name ? (
                    <>
                      {" · "}
                      <span className="font-mono text-foreground">
                        {previewDoc.doc_file_name}
                      </span>
                    </>
                  ) : null}
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto px-6 py-4">
                <VaultDocumentPreview
                  mode="expanded"
                  document={previewDoc}
                  ownerName={activeMember.emp_legal_full_name}
                  isLiveMode={isLiveMode}
                  previewState={selfPreview.state}
                  onReloadPreview={() => void loadOwnDocumentPreview(previewDoc)}
                  onDownloadBlob={() =>
                    selfPreview.downloadCachedBlob(previewDoc.doc_file_name)
                  }
                />
              </div>

              <DialogFooter className="mx-0 mb-0 flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-border bg-surface-subtle px-6 py-3.5 sm:flex-row sm:justify-between">
                <div>
                  {selfPreview.state.status === "ready" &&
                    selfPreview.state.blob && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          selfPreview.downloadCachedBlob(
                            previewDoc.doc_file_name
                          )
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                      >
                        <Download className="size-4" aria-hidden="true" />
                        <span>Download File</span>
                      </Button>
                    )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleCloseSelfPreview(false)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Advisory Clarity & Legibility Dialog (Optional, Non-PEME, Never Auto-Verifies) */}
      <Dialog
        open={clarityResult !== null}
        onOpenChange={(open) => {
          if (!open) setClarityResult(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {clarityResult && (
            <>
              <DialogHeader>
                <DialogTitle className="font-heading text-base font-semibold text-foreground">
                  Clarity &amp; Legibility Feedback — {clarityResult.docTitle}
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  Advisory feedback only. HR verification remains required
                  before your 201 document is marked Verified.
                </DialogDescription>
              </DialogHeader>

              <AiPrecheckSummary precheck={clarityResult} />

              <DialogFooter>
                <Button
                  type="button"
                  onClick={() => setClarityResult(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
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
