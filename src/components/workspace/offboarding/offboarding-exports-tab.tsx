"use client";

import * as React from "react";
import { Download } from "lucide-react";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OffboardingNoticePayload } from "@/components/workspace/offboarding/offboarding-admin-panel";
import { downloadOffboardingExportCsv } from "@/lib/workspace/live-api-client";
import {
  formatPhpCentavos,
  OFFBOARDING_STATUS_LABELS,
} from "@/lib/workspace/offboarding-engine";
import type { OffboardingWorkspaceStateDto } from "@/modules/offboarding/service";

export interface OffboardingExportsTabProps {
  readonly state: OffboardingWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly onNotify: (notice: OffboardingNoticePayload) => void;
}

export function OffboardingExportsTab({
  state,
  loading,
  onNotify,
}: OffboardingExportsTabProps) {
  const [downloading, setDownloading] = React.useState<
    "clearances" | "assets" | null
  >(null);

  const handleDownload = async (type: "clearances" | "assets") => {
    setDownloading(type);
    const res = await downloadOffboardingExportCsv(type);
    setDownloading(null);
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.ok ? undefined : res.code,
      message: res.message,
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="font-heading text-lg font-semibold text-foreground">
              Final-Pay Clearance Gate &amp; Audit Exports
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Review clearance readiness linked to open payroll periods and
              download formula-safe RFC 4180 CSV registers (zero medical SPI or
              bank account numbers).
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={downloading !== null}
              onClick={() => void handleDownload("clearances")}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              <Download className="size-4" aria-hidden="true" />
              <span>Export Clearances CSV</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={downloading !== null}
              onClick={() => void handleDownload("assets")}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              <Download className="size-4" aria-hidden="true" />
              <span>Export Asset Register CSV</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          <div
            tabIndex={0}
            role="region"
            aria-label="Final-pay clearance readiness table"
            className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Final Pay Due</TableHead>
                  <TableHead>Open Assets</TableHead>
                  <TableHead>Deduction</TableHead>
                  <TableHead>Payroll Link</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !state ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      Loading final-pay readiness summary…
                    </TableCell>
                  </TableRow>
                ) : (state?.cases.length ?? 0) === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No offboarding cases found in your authorized scope.
                    </TableCell>
                  </TableRow>
                ) : (
                  state!.cases.map((row) => (
                    <TableRow key={row.ofbId} className="h-[52px]">
                      <TableCell>
                        <div className="text-xs font-medium text-foreground">
                          {row.empLegalFullName}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {row.empCode} · {row.empOuName}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {row.ofbFinalPayDueDate}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {row.gate.openAssetCount}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums">
                        {formatPhpCentavos(
                          row.ofbStatus === "CLEARED_FOR_FINAL_PAY" ||
                            row.ofbStatus === "COMPLETED"
                            ? row.ofbUnreturnedAssetDeductionCentavos
                            : row.gate.unreturnedAssetDeductionCentavos
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {row.finalPayPayrollPeriodCode ?? "Unlinked"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        >
                          {OFFBOARDING_STATUS_LABELS[row.ofbStatus]}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
