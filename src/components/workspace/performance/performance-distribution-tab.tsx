"use client";

import * as React from "react";
import { Download } from "lucide-react";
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
import type { PerformanceNoticePayload } from "@/components/workspace/performance/performance-admin-panel";
import { downloadPerformanceExportCsv } from "@/lib/workspace/live-api-client";
import {
  formatScoreX100,
  PERF_RATING_BAND_LABELS,
  PERF_RATING_BAND_ORDER,
} from "@/lib/workspace/performance-engine";
import type {
  PerformanceCycleDto,
  PerformanceWorkspaceStateDto,
} from "@/modules/performance/service";

export interface PerformanceDistributionTabProps {
  readonly state: PerformanceWorkspaceStateDto | null;
  readonly selectedCycle: PerformanceCycleDto | null;
  readonly loading: boolean;
  readonly onNotify: (notice: PerformanceNoticePayload) => void;
}

export function PerformanceDistributionTab({
  state,
  selectedCycle,
  loading,
  onNotify,
}: PerformanceDistributionTabProps) {
  const [exporting, setExporting] = React.useState(false);
  const dist = state?.distribution;

  const handleExportCsv = async () => {
    if (!selectedCycle) return;
    setExporting(true);
    const res = await downloadPerformanceExportCsv(selectedCycle.pcyId);
    setExporting(false);
    onNotify(
      res.ok
        ? { tone: "success", message: res.message }
        : { tone: "error", code: res.code, message: res.message }
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Enrolled Reviews
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
            {dist?.totalEnrolled ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-primary/25 bg-primary-subtle/50 p-4">
          <p className="text-xs font-medium text-primary">
            Calibrated Ratings
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-primary tabular-nums">
            {dist?.calibratedCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface-subtle p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Average Calibrated Score
          </p>
          <p className="mt-1 font-mono text-2xl font-bold text-foreground tabular-nums">
            {formatScoreX100(dist?.averageCalibratedScoreX100) || "—"}
          </p>
        </div>
      </div>

      <Card className="overflow-hidden border-border bg-card">
        <CardHeader className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Rating Band Distribution &amp; Calibration Export
              </h2>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Formula-safe RFC 4180 CSV export excludes health and medical
              information and logs an append-only audit entry.
            </CardDescription>
          </div>
          <Button
            type="button"
            disabled={!selectedCycle || exporting || loading}
            onClick={() => void handleExportCsv()}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
          >
            <Download className="size-4" aria-hidden="true" />
            <span>Export Calibration CSV</span>
          </Button>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow className="hover:bg-surface-subtle">
                  <TableHead className="px-4 text-xs font-semibold">
                    Rating Band
                  </TableHead>
                  <TableHead className="px-4 text-xs font-semibold">
                    Distribution Share
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Count
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Percent
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {PERF_RATING_BAND_ORDER.map((band) => {
                  const bucket = dist?.ratingBands[band] ?? {
                    count: 0,
                    pct: 0,
                  };
                  return (
                    <TableRow
                      key={band}
                      className="h-[52px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4 text-xs font-semibold text-foreground">
                        {PERF_RATING_BAND_LABELS[band]}
                      </TableCell>
                      <TableCell className="px-4">
                        <div className="h-2.5 w-full max-w-xs overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${bucket.pct}%` }}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-foreground">
                        {bucket.count}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-primary">
                        {bucket.pct}%
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
