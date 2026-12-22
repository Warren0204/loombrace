"use client";

import * as React from "react";
import { Clock, Download, Loader2, ShieldAlert } from "lucide-react";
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
import { fetchSameOriginPdfPreviewBlob } from "@/lib/workspace/live-api-client";

const PREVIEW_TTL_SECONDS = 60;

export interface CoePdfPreviewTarget {
  readonly ofbId: string;
  readonly empCode: string;
  readonly employeeName: string;
  readonly coePdfSha256: string | null;
}

export interface CoePdfPreviewDialogProps {
  readonly target: CoePdfPreviewTarget | null;
  readonly onClose: () => void;
  readonly onError?: (code: string | undefined, message: string) => void;
}

/**
 * RAM-only inline `%PDF-1.4` preview overlay for PH DOLE Labor Advisory No. 06-20
 * Certificate of Employment records.
 *
 * Verifies `content-type: application/pdf` and `%PDF-` magic bytes via
 * `fetchSameOriginPdfPreviewBlob`, holds `new Blob([arrayBuffer], { type: "application/pdf" })`
 * strictly in RAM for 60 seconds, stabilizes `onErrorRef`, and revokes the
 * object URL immediately on expiry, close, or unmount.
 */
export function CoePdfPreviewDialog({
  target,
  onClose,
  onError,
}: CoePdfPreviewDialogProps) {
  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [blob, setBlob] = React.useState<Blob | null>(null);
  const [fileName, setFileName] = React.useState("certificate-of-employment.pdf");
  const [remainingSeconds, setRemainingSeconds] =
    React.useState<number>(PREVIEW_TTL_SECONDS);

  const activeBlobUrlRef = React.useRef<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const onErrorRef = React.useRef(onError);

  React.useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const clearBlob = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setBlobUrl(null);
    setBlob(null);
    setErrorMessage(null);
  }, []);

  React.useEffect(() => {
    if (!target) {
      abortRef.current?.abort();
      abortRef.current = null;
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setErrorMessage(null);
      setRemainingSeconds(PREVIEW_TTL_SECONDS);

      const res = await fetchSameOriginPdfPreviewBlob(
        `/api/workspace/offboarding/cases/${encodeURIComponent(target.ofbId)}/coe-preview`,
        controller.signal
      );

      if (cancelled || controller.signal.aborted) {
        if (res.ok) URL.revokeObjectURL(res.blobUrl);
        return;
      }
      setLoading(false);

      if (res.ok) {
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
        }
        activeBlobUrlRef.current = res.blobUrl;
        setBlobUrl(res.blobUrl);
        setBlob(res.blob);
        setFileName(res.fileName);
      } else if (!res.aborted) {
        setErrorMessage(res.message);
        onErrorRef.current?.(res.code, res.message);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, [target]);

  // 60s TTL countdown; revokes RAM Blob URL immediately on expiry
  React.useEffect(() => {
    if (!blobUrl) return;
    const expiryMs = Date.now() + PREVIEW_TTL_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((expiryMs - Date.now()) / 1000));
      setRemainingSeconds(next);
      if (next <= 0) {
        window.clearInterval(timer);
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
          activeBlobUrlRef.current = null;
        }
        setBlobUrl(null);
        setBlob(null);
        setErrorMessage(
          "60-second preview expired and the in-memory copy was cleared."
        );
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [blobUrl]);

  const handleDownload = () => {
    if (!blob) return;
    const downloadUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const handleClose = () => {
    clearBlob();
    onClose();
  };

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        showCloseButton={true}
        className="flex max-h-[92vh] w-full max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
      >
        <DialogHeader className="border-b border-border px-6 py-4 pr-14">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground"
            >
              COE · CIVIL_CONTRACT_4Y
            </Badge>
            {blobUrl && (
              <Badge
                variant="secondary"
                className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-status-working-fg"
              >
                <Clock className="size-3" aria-hidden="true" />
                <span>Expires in {remainingSeconds}s</span>
              </Badge>
            )}
          </div>
          <DialogTitle className="mt-1 font-heading text-base font-semibold text-foreground">
            Certificate of Employment — {target?.employeeName}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {target?.empCode} · PH DOLE Labor Advisory No. 06-20
            {target?.coePdfSha256
              ? ` · SHA-256 ${target.coePdfSha256.slice(0, 12)}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div
          tabIndex={0}
          role="region"
          aria-label={`Certificate of Employment viewer for ${target?.employeeName ?? "employee"}`}
          className="flex-1 overflow-y-auto px-6 py-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
        >
          {loading ? (
            <div
              role="status"
              aria-busy="true"
              className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface-subtle/60 py-14 text-xs text-muted-foreground"
            >
              <Loader2
                className="size-5 animate-spin text-primary motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>Verifying PDF signature and loading into RAM-only memory…</span>
            </div>
          ) : errorMessage ? (
            <div
              role="alert"
              className="flex flex-col items-center justify-center gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg px-6 py-10 text-center text-xs text-status-overbreak-fg"
            >
              <ShieldAlert className="size-5" aria-hidden="true" />
              <p>{errorMessage}</p>
            </div>
          ) : blobUrl ? (
            <iframe
              src={blobUrl}
              title={`Certificate of Employment PDF preview ${target?.empCode ?? ""}`}
              className="h-[68vh] min-h-[420px] w-full rounded-lg border border-border bg-card"
            />
          ) : null}
        </div>

        <DialogFooter className="mx-0 mb-0 flex flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-border bg-surface-subtle px-6 py-3.5 sm:flex-row sm:justify-between">
          <div>
            {blob && (
              <Button
                type="button"
                variant="outline"
                onClick={handleDownload}
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>Download PDF</span>
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
