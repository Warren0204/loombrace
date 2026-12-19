"use client";

import * as React from "react";
import {
  Clock,
  Download,
  FileText,
  Loader2,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import {
  callWorkspaceApi,
  fetchSameOriginPdfPreviewBlob,
} from "@/lib/workspace/live-api-client";
import { formatCentavos } from "@/lib/workspace/payroll-engine";
import type {
  MyPayslipsResponseDto,
  SelfPayslipDto,
} from "@/modules/payroll/service";

export interface MePayslipsTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
}

const PREVIEW_TTL_SECONDS = 60;

/**
 * `/me` -> Payslips tab displaying strictly the signed-in employee's own
 * finalized payslips with a RAM-only inline `%PDF-1.4` preview overlay
 * (`blob:` URL, 60s TTL countdown, zero browser storage writes).
 */
export function MePayslipsTab({ onNotify }: MePayslipsTabProps) {
  const [data, setData] = React.useState<MyPayslipsResponseDto | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [previewPayslip, setPreviewPayslip] =
    React.useState<SelfPayslipDto | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [blob, setBlob] = React.useState<Blob | null>(null);
  const [fileName, setFileName] = React.useState("payslip.pdf");
  const [remainingSeconds, setRemainingSeconds] =
    React.useState<number>(PREVIEW_TTL_SECONDS);

  const activeBlobUrlRef = React.useRef<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const clearPreviewBlob = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
    setBlobUrl(null);
    setBlob(null);
    setPreviewError(null);
  }, []);

  React.useEffect(() => {
    let active = true;
    void callWorkspaceApi<
      Omit<MyPayslipsResponseDto, "ok"> & Record<string, unknown>
    >("/api/workspace/payroll/my-payslips", "GET").then((res) => {
      if (!active) return;
      if (res.ok && res.data && Array.isArray(res.data.payslips)) {
        setData({
          ok: true,
          year: res.data.year,
          ytdThirteenthMonthAccrualCentavos:
            res.data.ytdThirteenthMonthAccrualCentavos,
          payslips: res.data.payslips,
        });
        setError(null);
      } else {
        setError(res.data?.message ?? "Unable to load your payslips.");
      }
      setLoading(false);
    });
    return () => {
      active = false;
      abortRef.current?.abort();
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  // 60s RAM-only TTL countdown while PDF dialog is active
  React.useEffect(() => {
    if (!blobUrl) return;
    const expiryMs = Date.now() + PREVIEW_TTL_SECONDS * 1000;
    const id = window.setInterval(() => {
      const next = Math.max(0, Math.ceil((expiryMs - Date.now()) / 1000));
      setRemainingSeconds(next);
      if (next <= 0) {
        window.clearInterval(id);
        if (activeBlobUrlRef.current) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
          activeBlobUrlRef.current = null;
        }
        setBlobUrl(null);
        setBlob(null);
        setPreviewError(
          "60-second preview expired and the in-memory copy was cleared."
        );
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [blobUrl]);

  const openPayslipPreview = async (payslip: SelfPayslipDto) => {
    clearPreviewBlob();
    setPreviewPayslip(payslip);
    setPreviewLoading(true);
    setRemainingSeconds(PREVIEW_TTL_SECONDS);

    const controller = new AbortController();
    abortRef.current = controller;

    const res = await fetchSameOriginPdfPreviewBlob(
      `/api/workspace/payroll/payslips/${encodeURIComponent(payslip.priId)}/preview`,
      controller.signal
    );

    if (controller.signal.aborted) return;
    setPreviewLoading(false);

    if (res.ok) {
      activeBlobUrlRef.current = res.blobUrl;
      setBlobUrl(res.blobUrl);
      setBlob(res.blob);
      setFileName(res.fileName);
    } else if (!res.aborted) {
      setPreviewError(res.message);
      onNotify({
        tone: "error",
        code: res.code,
        message: res.message,
      });
    }
  };

  const handleDownloadFromRam = () => {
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

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  My Finalized Payslips
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Only finalized, immutable payslips are visible here. PDF copies
                load into RAM-only memory for 60 seconds with zero browser
                storage writes.
              </CardDescription>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle px-4 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                YTD 13th-Month Accrual ({data?.year ?? 2026})
              </p>
              <p className="font-mono text-lg font-semibold text-primary tabular-nums">
                {formatCentavos(data?.ytdThirteenthMonthAccrualCentavos ?? 0)}
              </p>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {error && (
            <div
              role="alert"
              className="m-4 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
            >
              {error}
            </div>
          )}

          {loading ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              Loading your finalized payslips…
            </div>
          ) : (data?.payslips ?? []).length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-muted-foreground">
              No finalized payslips have been published for your account yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Period
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Pay Date
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Gross Pay
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Deductions
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Net Pay
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Integrity
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Document
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.payslips ?? []).map((ps) => (
                    <TableRow
                      key={ps.priId}
                      className="h-[56px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4">
                        <div className="font-mono text-xs font-semibold text-foreground">
                          {ps.prpCode}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {ps.prpCutoffStartDate} to {ps.prpCutoffEndDate}
                        </div>
                      </TableCell>
                      <TableCell className="px-4 font-mono text-xs text-foreground">
                        {ps.prpPayDate}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatCentavos(ps.priGrossPayCentavos, ps.priCurrency)}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {formatCentavos(
                          ps.priTotalDeductionsCentavos,
                          ps.priCurrency
                        )}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-primary">
                        {formatCentavos(ps.priNetPayCentavos, ps.priCurrency)}
                      </TableCell>
                      <TableCell className="px-4">
                        <Badge
                          variant="secondary"
                          className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                          title={ps.priPayslipSha256 ?? ""}
                        >
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          <span>
                            {ps.priPayslipSha256
                              ? `SHA-256 ${ps.priPayslipSha256.slice(0, 8)}`
                              : "Verified"}
                          </span>
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!ps.hasPdf}
                          onClick={() => void openPayslipPreview(ps)}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                        >
                          <FileText className="size-4" aria-hidden="true" />
                          <span>View Payslip PDF</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* RAM-Only Payslip PDF Preview Overlay Modal */}
      <Dialog
        open={previewPayslip !== null}
        onOpenChange={(open) => {
          if (!open) {
            clearPreviewBlob();
            setPreviewPayslip(null);
          }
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
                PDF · TAX_BIR_5Y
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
              Payslip — {previewPayslip?.prpCode}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Cutoff {previewPayslip?.prpCutoffStartDate} to{" "}
              {previewPayslip?.prpCutoffEndDate} · Pay Date{" "}
              {previewPayslip?.prpPayDate}
            </DialogDescription>
          </DialogHeader>

          <div
            tabIndex={0}
            role="region"
            aria-label={`Payslip document viewer for ${previewPayslip?.prpCode ?? "period"}`}
            className="flex-1 overflow-y-auto px-6 py-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
          >
            {previewLoading ? (
              <div
                role="status"
                aria-busy="true"
                className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-surface-subtle/60 py-14 text-xs text-muted-foreground"
              >
                <Loader2
                  className="size-5 animate-spin text-primary motion-reduce:animate-none"
                  aria-hidden="true"
                />
                <span>Loading verified PDF into RAM-only memory…</span>
              </div>
            ) : previewError ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg px-6 py-10 text-center text-xs text-status-overbreak-fg"
              >
                <ShieldAlert className="size-5" aria-hidden="true" />
                <p>{previewError}</p>
              </div>
            ) : blobUrl ? (
              <iframe
                src={blobUrl}
                title={`Payslip PDF preview ${previewPayslip?.prpCode ?? ""}`}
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
                  onClick={handleDownloadFromRam}
                  className="min-h-11 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Download className="size-4" aria-hidden="true" />
                  <span>Download PDF</span>
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                clearPreviewBlob();
                setPreviewPayslip(null);
              }}
              className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
