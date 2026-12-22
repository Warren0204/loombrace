"use client";

import * as React from "react";
import { FileText, Laptop } from "lucide-react";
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
import {
  CoePdfPreviewDialog,
  type CoePdfPreviewTarget,
} from "@/components/workspace/offboarding/coe-pdf-preview-dialog";
import { useOffboardingWorkspace } from "@/components/workspace/offboarding/use-offboarding-workspace";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { cn } from "@/lib/utils";
import {
  ASSET_CATEGORY_LABELS,
  ASSET_STATUS_LABELS,
  CLEARANCE_DEPARTMENT_LABELS,
  CLEARANCE_STATUS_LABELS,
  OFFBOARDING_STATUS_LABELS,
  type ClearanceItemStatus,
} from "@/lib/workspace/offboarding-engine";

const CLEARANCE_BADGE: Record<ClearanceItemStatus, string> = {
  PENDING: "border-status-break-border bg-status-break-bg text-status-break-fg",
  CLEARED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
  WAIVED: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  BLOCKED:
    "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
};

export interface MeAssetsOffboardingTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
}

/**
 * `/me` -> Assets & Exit tab displaying strictly the signed-in employee's own
 * assigned IT assets, own offboarding clearance status (if any), and 60s
 * RAM-only DOLE COE `%PDF-1.4` preview overlay when issued.
 */
export function MeAssetsOffboardingTab({
  onNotify,
}: MeAssetsOffboardingTabProps) {
  const { state, loading, error } = useOffboardingWorkspace("me");
  const [previewTarget, setPreviewTarget] =
    React.useState<CoePdfPreviewTarget | null>(null);

  const ownCase = state?.cases[0] ?? null;

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
        >
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-heading text-lg font-semibold text-foreground">
            <Laptop className="size-5 text-primary" aria-hidden="true" />
            <h2>My Assigned IT Assets</h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Company devices and security hardware currently issued to your
            account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div
            tabIndex={0}
            role="region"
            aria-label="My assigned IT assets table"
            className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow>
                  <TableHead>Asset Tag</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !state ? (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      Loading your assigned IT assets…
                    </TableCell>
                  </TableRow>
                ) : (state?.assets.length ?? 0) === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No IT assets are currently assigned to your account.
                    </TableCell>
                  </TableRow>
                ) : (
                  state!.assets.map((asset) => (
                    <TableRow key={asset.astId} className="h-[52px]">
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        {asset.astAssetTag}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {ASSET_CATEGORY_LABELS[asset.astCategory]}
                      </TableCell>
                      <TableCell className="text-xs font-medium text-foreground">
                        {asset.astModelName}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        >
                          {ASSET_STATUS_LABELS[asset.astStatus]}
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

      <Card>
        <CardHeader>
          <CardTitle className="font-heading text-lg font-semibold text-foreground">
            <h2>My Exit Clearance &amp; Certificate of Employment</h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            View your offboarding clearance checklist and Certificate of
            Employment copy when applicable.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!ownCase ? (
            <p className="rounded-lg border border-border bg-surface-subtle px-4 py-3 text-xs text-muted-foreground">
              You have no active offboarding or exit clearance records.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline" className="rounded-full px-2.5 py-0.5 font-semibold">
                  {OFFBOARDING_STATUS_LABELS[ownCase.ofbStatus]}
                </Badge>
                <span className="font-mono text-muted-foreground">
                  Last Working Day: {ownCase.ofbLastWorkingDate}
                </span>
                <span className="font-mono text-muted-foreground">
                  Final Pay Due: {ownCase.ofbFinalPayDueDate}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ownCase.clearances.map((clr) => (
                  <div
                    key={clr.clrId}
                    className="flex items-center justify-between rounded-lg border border-border px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium text-foreground">
                      {CLEARANCE_DEPARTMENT_LABELS[clr.clrDepartment]}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                        CLEARANCE_BADGE[clr.clrStatus]
                      )}
                    >
                      {CLEARANCE_STATUS_LABELS[clr.clrStatus]}
                    </Badge>
                  </div>
                ))}
              </div>

              {ownCase.ofbCoeDocId && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setPreviewTarget({
                      ofbId: ownCase.ofbId,
                      empCode: ownCase.empCode,
                      employeeName: ownCase.empLegalFullName,
                      coePdfSha256: ownCase.ofbCoePdfSha256,
                    })
                  }
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  <FileText className="size-4" aria-hidden="true" />
                  <span>Preview My COE PDF</span>
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <CoePdfPreviewDialog
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onError={(code, message) => onNotify({ tone: "error", code, message })}
      />
    </div>
  );
}
