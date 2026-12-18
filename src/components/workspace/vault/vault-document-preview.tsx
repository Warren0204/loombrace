"use client";

import * as React from "react";
import Image from "next/image";
import {
  AlertTriangle,
  Clock,
  Download,
  FileImage,
  FileText,
  Info,
  Loader2,
  Lock,
  Maximize2,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { WorkspaceSelfDocument } from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import type { PresignedGetDescriptor } from "@/lib/workspace/hr-ops";
import {
  fetchVaultPreviewBlob,
  normalizeAllowedPreviewMime,
  type AllowedPreviewMimeType,
} from "@/lib/workspace/live-api-client";
import { formatBytesReadable } from "@/lib/workspace/self-service";

export type VaultFileTypeBadge = "PDF" | "PNG" | "JPG";

export function getVaultFileTypeBadge(
  mimeType: string | null | undefined,
  fileName?: string | null
): VaultFileTypeBadge | null {
  const normalized = normalizeAllowedPreviewMime(mimeType);
  if (normalized === "application/pdf") return "PDF";
  if (normalized === "image/png") return "PNG";
  if (normalized === "image/jpeg") return "JPG";

  if (!mimeType && fileName) {
    const lower = fileName.trim().toLowerCase();
    if (lower.endsWith(".pdf")) return "PDF";
    if (lower.endsWith(".png")) return "PNG";
    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "JPG";
  }

  return null;
}

export interface VaultPresignedPreviewInput {
  readonly url: string;
  readonly mimeType: string;
  readonly fileName: string;
  readonly fileBytes: number | null;
  readonly storageMode: "s3" | "memory";
  readonly expiresAtUtc: string;
  readonly ttlSeconds?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

export function toVaultPresignedPreviewInput(
  descriptor: PresignedGetDescriptor,
  fallbackDoc: Pick<
    WorkspaceSelfDocument,
    "doc_file_name" | "doc_mime_type" | "doc_file_bytes"
  >
): VaultPresignedPreviewInput {
  const mimeType =
    descriptor.mimeType ??
    descriptor.responseHeaders["Content-Type"] ??
    fallbackDoc.doc_mime_type ??
    "application/pdf";
  const fileName =
    descriptor.fileName ?? fallbackDoc.doc_file_name ?? "document.pdf";
  const fileBytes =
    descriptor.fileBytes !== undefined
      ? descriptor.fileBytes
      : (fallbackDoc.doc_file_bytes ?? null);

  return {
    url: descriptor.presignedUrl,
    mimeType,
    fileName,
    fileBytes,
    storageMode: descriptor.storageMode ?? "memory",
    expiresAtUtc: descriptor.expiresAtUtc,
    ttlSeconds: descriptor.ttlSeconds,
    headers: descriptor.responseHeaders,
  };
}

export type VaultPreviewLifecycleStatus =
  | "idle"
  | "loading"
  | "ready"
  | "expired"
  | "not_found_seeded"
  | "memory_mode"
  | "unsupported_mime"
  | "error";

export interface VaultPreviewControllerState {
  readonly status: VaultPreviewLifecycleStatus;
  readonly docId: string | null;
  readonly presigned: VaultPresignedPreviewInput | null;
  readonly verifiedMimeType: AllowedPreviewMimeType | null;
  readonly blobUrl: string | null;
  readonly blob: Blob | null;
  readonly byteLength: number | null;
  readonly expiresAtMs: number | null;
  readonly remainingSeconds: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

const INITIAL_PREVIEW_STATE: VaultPreviewControllerState = {
  status: "idle",
  docId: null,
  presigned: null,
  verifiedMimeType: null,
  blobUrl: null,
  blob: null,
  byteLength: null,
  expiresAtMs: null,
  remainingSeconds: 0,
  errorCode: null,
  errorMessage: null,
};

export interface PreviewLoadTicket {
  readonly seq: number;
  readonly signal: AbortSignal;
}

/**
 * Manages RAM-only `Blob` lifecycle, 60-second TTL countdown, request abortion,
 * and automatic `URL.revokeObjectURL` cleanup on expiry, close, or unmount —
 * strictly avoiding synchronous `setState` inside `useEffect`.
 */
export function useVaultDocumentPreview() {
  const [state, setState] = React.useState<VaultPreviewControllerState>(
    INITIAL_PREVIEW_STATE
  );
  const activeBlobUrlRef = React.useRef<string | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const requestSeqRef = React.useRef(0);

  const revokeActiveBlob = React.useCallback(() => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  }, []);

  const resetPreview = React.useCallback(() => {
    requestSeqRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    revokeActiveBlob();
    setState(INITIAL_PREVIEW_STATE);
  }, [revokeActiveBlob]);

  const beginLoading = React.useCallback(
    (docId: string): PreviewLoadTicket => {
      requestSeqRef.current += 1;
      const seq = requestSeqRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      revokeActiveBlob();
      setState({
        ...INITIAL_PREVIEW_STATE,
        status: "loading",
        docId,
      });
      return { seq, signal: controller.signal };
    },
    [revokeActiveBlob]
  );

  const failPreview = React.useCallback(
    (
      ticket: PreviewLoadTicket,
      docId: string,
      params: {
        readonly status?:
          | "error"
          | "expired"
          | "memory_mode"
          | "not_found_seeded"
          | "unsupported_mime";
        readonly code?: string | null;
        readonly message: string;
      }
    ) => {
      if (ticket.seq !== requestSeqRef.current) return;
      revokeActiveBlob();
      setState({
        ...INITIAL_PREVIEW_STATE,
        status: params.status ?? "error",
        docId,
        errorCode: params.code ?? null,
        errorMessage: params.message,
      });
    },
    [revokeActiveBlob]
  );

  const loadFromPresigned = React.useCallback(
    async (
      docId: string,
      presigned: VaultPresignedPreviewInput,
      existingTicket?: PreviewLoadTicket
    ) => {
      const ticket = existingTicket ?? beginLoading(docId);
      const nowMs = Date.now();
      const parsedExpiryMs = Date.parse(presigned.expiresAtUtc);
      const effectiveExpiryMs = Number.isFinite(parsedExpiryMs)
        ? parsedExpiryMs
        : nowMs + (presigned.ttlSeconds ?? 60) * 1000;
      const initialRemaining = Math.max(
        0,
        Math.ceil((effectiveExpiryMs - nowMs) / 1000)
      );

      if (initialRemaining <= 0) {
        if (ticket.seq !== requestSeqRef.current) return;
        revokeActiveBlob();
        setState({
          ...INITIAL_PREVIEW_STATE,
          status: "expired",
          docId,
          presigned,
          expiresAtMs: effectiveExpiryMs,
          remainingSeconds: 0,
          errorCode: "60S_PREVIEW_EXPIRED",
          errorMessage:
            "The 60-second secure preview window expired. Reload to request a fresh link.",
        });
        return;
      }

      const fetchResult = await fetchVaultPreviewBlob({
        url: presigned.url,
        mimeType: presigned.mimeType,
        storageMode: presigned.storageMode,
        signal: ticket.signal,
      });

      if (ticket.seq !== requestSeqRef.current) {
        if (fetchResult.ok) {
          URL.revokeObjectURL(fetchResult.blobUrl);
        }
        return;
      }

      if (!fetchResult.ok) {
        if (fetchResult.kind === "aborted") {
          return;
        }
        revokeActiveBlob();
        setState({
          ...INITIAL_PREVIEW_STATE,
          status: fetchResult.kind,
          docId,
          presigned,
          expiresAtMs: effectiveExpiryMs,
          remainingSeconds: initialRemaining,
          errorCode: fetchResult.code,
          errorMessage: fetchResult.message,
        });
        return;
      }

      const remainingAfterFetch = Math.max(
        0,
        Math.ceil((effectiveExpiryMs - Date.now()) / 1000)
      );
      if (remainingAfterFetch <= 0) {
        URL.revokeObjectURL(fetchResult.blobUrl);
        revokeActiveBlob();
        setState({
          ...INITIAL_PREVIEW_STATE,
          status: "expired",
          docId,
          presigned,
          expiresAtMs: effectiveExpiryMs,
          remainingSeconds: 0,
          errorCode: "60S_PREVIEW_EXPIRED",
          errorMessage:
            "The 60-second secure preview window expired while downloading.",
        });
        return;
      }

      revokeActiveBlob();
      activeBlobUrlRef.current = fetchResult.blobUrl;
      setState({
        status: "ready",
        docId,
        presigned,
        verifiedMimeType: fetchResult.mimeType,
        blobUrl: fetchResult.blobUrl,
        blob: fetchResult.blob,
        byteLength: fetchResult.byteLength,
        expiresAtMs: effectiveExpiryMs,
        remainingSeconds: remainingAfterFetch,
        errorCode: null,
        errorMessage: null,
      });
    },
    [beginLoading, revokeActiveBlob]
  );

  const downloadCachedBlob = React.useCallback(
    (fallbackFileName?: string | null) => {
      if (!state.blob) return;
      const safeName =
        (
          state.presigned?.fileName ??
          fallbackFileName ??
          "document"
        ).replace(/[^a-zA-Z0-9._-]/g, "_") || "document";
      // Create an ephemeral object URL from the already-fetched RAM Blob so
      // downloading never triggers a second DOC_PRESIGN_GET audit request.
      const downloadUrl = URL.createObjectURL(state.blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = safeName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => {
        URL.revokeObjectURL(downloadUrl);
      }, 1000);
    },
    [state.blob, state.presigned?.fileName]
  );

  // 1-second TTL countdown tick (async interval callback only; revokes Blob immediately on expiry)
  React.useEffect(() => {
    if (state.status !== "ready" || state.expiresAtMs === null) {
      return;
    }
    const expiryMs = state.expiresAtMs;
    const timerId = window.setInterval(() => {
      const nextRemaining = Math.max(
        0,
        Math.ceil((expiryMs - Date.now()) / 1000)
      );
      if (nextRemaining <= 0) {
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
          activeBlobUrlRef.current = null;
        }
        window.clearInterval(timerId);
        setState((prev) =>
          prev.status === "ready"
            ? {
                ...prev,
                status: "expired",
                blobUrl: null,
                blob: null,
                remainingSeconds: 0,
                errorCode: "60S_PREVIEW_EXPIRED",
                errorMessage:
                  "60-second preview expired and the in-memory copy was cleared.",
              }
            : prev
        );
        return;
      }

      setState((prev) =>
        prev.status === "ready" && prev.remainingSeconds !== nextRemaining
          ? { ...prev, remainingSeconds: nextRemaining }
          : prev
      );
    }, 1000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [state.status, state.expiresAtMs]);

  // Cleanup-only unmount effect: abort in-flight request & revoke any active RAM Blob URL
  React.useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  return {
    state,
    beginLoading,
    failPreview,
    loadFromPresigned,
    resetPreview,
    downloadCachedBlob,
  };
}

export interface VaultDocumentPreviewProps {
  readonly document: Pick<
    WorkspaceSelfDocument,
    | "doc_id"
    | "doc_title"
    | "doc_status"
    | "doc_av_scan_status"
    | "doc_storage_object_key"
    | "doc_file_name"
    | "doc_mime_type"
    | "doc_file_bytes"
    | "doc_sha256_preview"
    | "doc_is_health_spi"
  >;
  readonly ownerName: string;
  readonly isLiveMode: boolean;
  readonly previewState: VaultPreviewControllerState;
  readonly onReloadPreview: () => void;
  readonly onDownloadBlob: () => void;
  /**
   * `"inline"` renders inside a sheet/card with an "Expand Full Screen" button
   * that opens an `@base-ui/react` `<Dialog>` (`max-w-5xl`).
   * `"expanded"` renders the full-height stage directly inside an existing `<Dialog>`.
   */
  readonly mode?: "inline" | "expanded";
  readonly fullscreenOpen?: boolean;
  readonly onFullscreenOpenChange?: (open: boolean) => void;
  readonly fullscreenAlert?: {
    readonly tone: "success" | "error";
    readonly code?: string;
    readonly message: string;
  } | null;
  readonly fullscreenFooterActions?: React.ReactNode;
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const ZOOM_STEP = 25;

export function VaultDocumentPreview({
  document: doc,
  ownerName,
  isLiveMode,
  previewState,
  onReloadPreview,
  onDownloadBlob,
  mode = "inline",
  fullscreenOpen: controlledFullscreenOpen,
  onFullscreenOpenChange,
  fullscreenAlert,
  fullscreenFooterActions,
}: VaultDocumentPreviewProps) {
  const [uncontrolledFullscreenOpen, setUncontrolledFullscreenOpen] =
    React.useState(false);

  const isFullscreenControlled = controlledFullscreenOpen !== undefined;
  const fullscreenOpen = isFullscreenControlled
    ? controlledFullscreenOpen
    : uncontrolledFullscreenOpen;

  const setFullscreenOpen = (next: boolean) => {
    if (!isFullscreenControlled) {
      setUncontrolledFullscreenOpen(next);
    }
    onFullscreenOpenChange?.(next);
  };

  // Document-scoped zoom & rotation without any reset useEffect
  const [transformState, setTransformState] = React.useState<{
    readonly docId: string;
    readonly zoom: number;
    readonly rotation: number;
  }>({
    docId: doc.doc_id,
    zoom: 100,
    rotation: 0,
  });

  const effectiveZoom =
    transformState.docId === doc.doc_id ? transformState.zoom : 100;
  const effectiveRotation =
    transformState.docId === doc.doc_id ? transformState.rotation : 0;

  const updateZoom = (nextZoom: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
    setTransformState({
      docId: doc.doc_id,
      zoom: clamped,
      rotation: effectiveRotation,
    });
  };

  const rotateQuarterTurn = () => {
    setTransformState({
      docId: doc.doc_id,
      zoom: effectiveZoom,
      rotation: (effectiveRotation + 90) % 360,
    });
  };

  const resetTransform = () => {
    setTransformState({
      docId: doc.doc_id,
      zoom: 100,
      rotation: 0,
    });
  };

  const activeForCurrentDoc = previewState.docId === doc.doc_id;
  const effectiveStatus: VaultPreviewLifecycleStatus = activeForCurrentDoc
    ? previewState.status
    : "idle";

  const displayFileName =
    (activeForCurrentDoc ? previewState.presigned?.fileName : null) ??
    doc.doc_file_name ??
    doc.doc_title;
  const resolvedMime =
    (activeForCurrentDoc ? previewState.verifiedMimeType : null) ??
    (activeForCurrentDoc ? previewState.presigned?.mimeType : null) ??
    doc.doc_mime_type;
  const resolvedBytes =
    (activeForCurrentDoc ? previewState.byteLength : null) ??
    (activeForCurrentDoc ? previewState.presigned?.fileBytes : null) ??
    doc.doc_file_bytes;

  const fileTypeBadge = getVaultFileTypeBadge(resolvedMime, displayFileName);
  const formattedSize =
    resolvedBytes !== null && resolvedBytes > 0
      ? formatBytesReadable(resolvedBytes)
      : null;

  const isDisposed = doc.doc_status === "DISPOSED";
  const isInfected = doc.doc_av_scan_status === "INFECTED";
  const isMissingBinary =
    doc.doc_status === "PENDING" || !doc.doc_storage_object_key;
  const isAvScanPending =
    !isMissingBinary && doc.doc_av_scan_status === "PENDING";
  const isImageReady =
    effectiveStatus === "ready" &&
    activeForCurrentDoc &&
    previewState.blobUrl !== null &&
    (previewState.verifiedMimeType === "image/png" ||
      previewState.verifiedMimeType === "image/jpeg");
  const isPdfReady =
    effectiveStatus === "ready" &&
    activeForCurrentDoc &&
    previewState.blobUrl !== null &&
    previewState.verifiedMimeType === "application/pdf";

  const shortSha =
    doc.doc_sha256_preview.length > 20
      ? `${doc.doc_sha256_preview.slice(0, 14)}…${doc.doc_sha256_preview.slice(-6)}`
      : doc.doc_sha256_preview;

  const renderStage = (expanded: boolean) => {
    // 1. Disposed state (hard non-previewable)
    if (isDisposed) {
      return (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface-subtle/60 px-6 py-10 text-center"
        >
          <Lock
            className="size-5 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            Document disposed — binary purged from storage.
          </p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            The private storage key was zeroed under statutory disposal controls
            and can no longer be retrieved or previewed.
          </p>
        </div>
      );
    }

    // 2. Quarantined / AV INFECTED (hard-blocked with 422_AV_SCAN_NOT_CLEAN)
    if (isInfected) {
      return (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg px-6 py-10 text-center text-status-overbreak-fg"
        >
          <ShieldAlert className="size-6 shrink-0" aria-hidden="true" />
          <p className="font-mono text-xs font-semibold">
            422_AV_SCAN_NOT_CLEAN · Preview Hard-Blocked
          </p>
          <p className="max-w-md text-xs leading-relaxed">
            This upload was quarantined because its antivirus or script scan
            returned <strong>INFECTED</strong>. Binary preview and pre-signed
            download links are permanently blocked. Request resubmission with a
            clean file.
          </p>
        </div>
      );
    }

    // 3. PENDING / No storage key uploaded yet
    if (isMissingBinary) {
      return (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface-subtle/60 px-6 py-10 text-center"
        >
          <Clock
            className="size-5 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="text-sm font-semibold text-foreground">
            Waiting for upload — no file submitted yet.
          </p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            Once the employee uploads a verified PDF, PNG, or JPEG file via{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
              /preboarding
            </code>{" "}
            or{" "}
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
              /me
            </code>
            , the inline preview will load here automatically.
          </p>
        </div>
      );
    }

    // 4. AV scan still pending
    if (isAvScanPending) {
      return (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-status-break-border bg-status-break-bg/70 px-6 py-10 text-center text-status-break-fg"
        >
          <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
          <p className="font-mono text-xs font-semibold">
            422_AV_SCAN_NOT_CLEAN · Antivirus Scan Pending
          </p>
          <p className="max-w-md text-xs leading-relaxed">
            Preview and pre-signed downloads remain blocked until antivirus and
            magic-byte inspection finishes with status <strong>CLEAN</strong>.
          </p>
        </div>
      );
    }

    // 5. Loading state
    if (effectiveStatus === "loading") {
      return (
        <div
          role="status"
          aria-busy="true"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-border bg-surface-subtle/60 px-6 py-14 text-center"
        >
          <Loader2
            className="size-5 animate-spin text-primary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <p className="text-xs font-semibold text-foreground">
            Fetching 60-second secure preview…
          </p>
          <p className="text-[11px] text-muted-foreground">
            Verifying MIME allowlist and loading binary into RAM-only memory.
          </p>
        </div>
      );
    }

    // 6. Expired 60s window
    if (effectiveStatus === "expired") {
      return (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 rounded-lg border border-status-break-border bg-status-break-bg/50 px-6 py-10 text-center"
        >
          <Clock
            className="size-5 text-status-break-fg"
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              60-second preview expired
            </p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              The short-lived preview window ended and the in-memory file copy
              was immediately revoked.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onReloadPreview}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Reload Secure Preview</span>
          </Button>
        </div>
      );
    }

    // 7. Seeded metadata-only (404 from R2) or memory/offline mode
    if (
      effectiveStatus === "not_found_seeded" ||
      effectiveStatus === "memory_mode" ||
      !isLiveMode
    ) {
      return (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-border bg-surface-subtle/60 px-6 py-10 text-center"
        >
          <Info className="size-5 text-primary" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              Seeded record — metadata only
            </p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {!isLiveMode || effectiveStatus === "memory_mode"
                ? "This workspace record currently carries metadata only without a live private bucket object. Upload a real PDF, PNG, or JPEG file via /preboarding or /me when live object storage is active to inspect it inline."
                : "Private object storage returned 404 for this seeded record because no binary file has been uploaded yet. Upload a real PDF, PNG, or JPEG via /preboarding or /me to inspect it inline."}
            </p>
          </div>
        </div>
      );
    }

    // 8. Unsupported MIME or binary verification error
    if (effectiveStatus === "unsupported_mime" || effectiveStatus === "error") {
      return (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-3 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/70 px-6 py-10 text-center text-status-overbreak-fg"
        >
          <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            {previewState.errorCode && (
              <p className="font-mono text-[11px] font-semibold">
                {previewState.errorCode}
              </p>
            )}
            <p className="max-w-md text-xs leading-relaxed">
              {previewState.errorMessage ??
                "Unable to render inline document preview."}
            </p>
          </div>
          {effectiveStatus === "error" && (
            <Button
              type="button"
              variant="outline"
              onClick={onReloadPreview}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>Reload Secure Preview</span>
            </Button>
          )}
        </div>
      );
    }

    // 9. Ready — Image viewer (PNG / JPEG) with undistorted zoom & 90° rotate
    if (isImageReady && previewState.blobUrl) {
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle/70 px-3 py-2">
            <div
              role="group"
              aria-label="Image zoom and rotation controls"
              className="flex flex-wrap items-center gap-1.5"
            >
              <Button
                type="button"
                variant="outline"
                onClick={() => updateZoom(effectiveZoom - ZOOM_STEP)}
                disabled={effectiveZoom <= MIN_ZOOM}
                aria-label="Zoom out image"
                className="min-h-11 min-w-11 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
              >
                <ZoomOut className="size-3.5" aria-hidden="true" />
                <span aria-hidden="true">-</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={resetTransform}
                aria-label={`${effectiveZoom}% — reset zoom to 100% and clear rotation`}
                className="min-h-11 min-w-16 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 font-mono text-xs font-semibold tabular-nums text-foreground"
              >
                {effectiveZoom}%
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => updateZoom(effectiveZoom + ZOOM_STEP)}
                disabled={effectiveZoom >= MAX_ZOOM}
                aria-label="Zoom in image"
                className="min-h-11 min-w-11 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
              >
                <ZoomIn className="size-3.5" aria-hidden="true" />
                <span aria-hidden="true">+</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={rotateQuarterTurn}
                aria-label={`Rotate 90° clockwise (currently ${effectiveRotation}°)`}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                <span>Rotate 90°</span>
              </Button>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                onClick={onDownloadBlob}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Download Original</span>
              </Button>
            </div>
          </div>

          <div
            className={cn(
              "flex overflow-auto rounded-lg border border-border bg-muted/40",
              expanded ? "h-[70vh] min-h-[420px]" : "h-[360px]"
            )}
          >
            <div
              className={cn(
                "m-auto flex items-center justify-center",
                effectiveZoom > 100 || effectiveRotation % 180 !== 0
                  ? "p-14"
                  : "p-5"
              )}
            >
              <div
                style={{
                  transform: `scale(${effectiveZoom / 100}) rotate(${effectiveRotation}deg)`,
                  transformOrigin: "center center",
                }}
                className="transition-transform duration-150 ease-out motion-reduce:transition-none"
              >
                <Image
                  src={previewState.blobUrl}
                  alt={`Preview of ${displayFileName}`}
                  width={1200}
                  height={900}
                  unoptimized
                  className={cn(
                    "block h-auto w-auto rounded border border-border bg-card object-contain select-none",
                    expanded
                      ? "max-h-[58vh] max-w-[78vw]"
                      : "max-h-[296px] max-w-full"
                  )}
                />
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 10. Ready — PDF viewer (iframe + accessible fallback + Download Original)
    if (isPdfReady && previewState.blobUrl) {
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle/70 px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <FileText
                className="size-3.5 text-primary"
                aria-hidden="true"
              />
              <span className="font-mono text-foreground">
                {displayFileName}
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                onClick={onDownloadBlob}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Download Original</span>
              </Button>
            </div>
          </div>

          <iframe
            src={previewState.blobUrl}
            title={`Preview of ${displayFileName}`}
            className={cn(
              "w-full rounded-lg border border-border bg-card",
              expanded ? "h-[75vh] min-h-[460px]" : "h-[420px]"
            )}
          />

          <div
            role="note"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle/50 px-3 py-2 text-[11px] text-muted-foreground"
          >
            <span>
              If your browser disables embedded PDF viewing, use{" "}
              <strong className="text-foreground">Download Original</strong> to
              inspect the verified copy offline (served from memory without an
              extra download audit event).
            </span>
          </div>
        </div>
      );
    }

    // 11. Idle eligible file (e.g., before manual load trigger)
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-surface-subtle/50 px-6 py-10 text-center">
        <ShieldCheck
          className="size-5 text-brand-teal"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">
            Secure document preview ready
          </p>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            Load a 60-second RAM-only preview to inspect{" "}
            <span className="font-mono text-foreground">{displayFileName}</span>{" "}
            inline.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onReloadPreview}
          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
        >
          <ShieldCheck
            className="size-4 text-brand-teal"
            aria-hidden="true"
          />
          <span>Load Secure Preview</span>
        </Button>
      </div>
    );
  };

  if (mode === "expanded") {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {fileTypeBadge && (
              <Badge
                variant="outline"
                className="gap-1 rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground"
              >
                {fileTypeBadge === "PDF" ? (
                  <FileText className="size-3 text-primary" aria-hidden="true" />
                ) : (
                  <FileImage
                    className="size-3 text-brand-teal"
                    aria-hidden="true"
                  />
                )}
                <span>{fileTypeBadge}</span>
                {formattedSize && <span>· {formattedSize}</span>}
              </Badge>
            )}
            <Badge
              variant="outline"
              className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
              title={doc.doc_sha256_preview}
            >
              SHA-256: {shortSha}
            </Badge>
          </div>

          {effectiveStatus === "ready" && (
            <Badge
              variant="secondary"
              aria-live="off"
              className={cn(
                "gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                previewState.remainingSeconds <= 15
                  ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                  : "border-status-working-border bg-status-working-bg text-status-working-fg"
              )}
            >
              <Clock className="size-3" aria-hidden="true" />
              <span>Expires in {previewState.remainingSeconds}s</span>
            </Badge>
          )}
        </div>

        {renderStage(true)}
      </div>
    );
  }

  return (
    <section
      aria-label="Submitted file preview"
      className="space-y-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold text-foreground">
            Submitted File Preview
          </h3>
          {fileTypeBadge && (
            <Badge
              variant="outline"
              className="gap-1 rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
            >
              {fileTypeBadge === "PDF" ? (
                <FileText className="size-3 text-primary" aria-hidden="true" />
              ) : (
                <FileImage
                  className="size-3 text-brand-teal"
                  aria-hidden="true"
                />
              )}
              <span>{fileTypeBadge}</span>
              {formattedSize && <span>· {formattedSize}</span>}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {effectiveStatus === "ready" && (
            <Badge
              variant="secondary"
              className={cn(
                "gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                previewState.remainingSeconds <= 15
                  ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                  : "border-status-working-border bg-status-working-bg text-status-working-fg"
              )}
            >
              <Clock className="size-3" aria-hidden="true" />
              <span>{previewState.remainingSeconds}s TTL</span>
            </Badge>
          )}

          {effectiveStatus === "ready" && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setFullscreenOpen(true)}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
              <span>Expand Full Screen</span>
            </Button>
          )}
        </div>
      </div>

      {renderStage(false)}

      {/* Full-Screen Inspection Modal (@base-ui/react Dialog — zero Radix asChild) */}
      <Dialog open={fullscreenOpen} onOpenChange={setFullscreenOpen}>
        <DialogContent
          showCloseButton={true}
          className="flex max-h-[94vh] w-full max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
        >
          <DialogHeader className="border-b border-border px-6 py-4 pr-14">
            <div className="flex flex-wrap items-center gap-2">
              {fileTypeBadge && (
                <Badge
                  variant="outline"
                  className="gap-1 rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground"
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
                  {formattedSize && <span>· {formattedSize}</span>}
                </Badge>
              )}
              <Badge
                variant="outline"
                className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                title={doc.doc_sha256_preview}
              >
                SHA-256: {shortSha}
              </Badge>
              {effectiveStatus === "ready" ? (
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                    previewState.remainingSeconds <= 15
                      ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  <Clock className="size-3" aria-hidden="true" />
                  <span>{previewState.remainingSeconds}s remaining</span>
                </Badge>
              ) : effectiveStatus === "expired" ? (
                <Badge
                  variant="secondary"
                  className="gap-1 rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-break-fg"
                >
                  <Clock className="size-3" aria-hidden="true" />
                  <span>60s Window Expired</span>
                </Badge>
              ) : null}
            </div>

            <DialogTitle className="mt-1 text-base font-semibold text-foreground">
              {doc.doc_title}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Employee: <strong className="text-foreground">{ownerName}</strong>{" "}
              · File:{" "}
              <span className="font-mono text-foreground">
                {displayFileName}
              </span>
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-4">
            {fullscreenAlert && (
              <div
                role={fullscreenAlert.tone === "error" ? "alert" : "status"}
                aria-live="polite"
                className={cn(
                  "rounded-xl border p-3 text-xs leading-relaxed font-medium",
                  fullscreenAlert.tone === "error"
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-status-working-border bg-status-working-bg text-status-working-fg"
                )}
              >
                {fullscreenAlert.code && (
                  <p className="mb-0.5 font-mono text-[11px] font-semibold">
                    {fullscreenAlert.code}
                  </p>
                )}
                <p>{fullscreenAlert.message}</p>
              </div>
            )}

            {renderStage(true)}
          </div>

          <DialogFooter className="mx-0 mb-0 flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-border bg-surface-subtle px-6 py-3.5 sm:flex-row sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {effectiveStatus === "ready" && previewState.blob && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={onDownloadBlob}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Download className="size-4" aria-hidden="true" />
                  <span>Download File</span>
                </Button>
              )}
              {fullscreenFooterActions}
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setFullscreenOpen(false)}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
