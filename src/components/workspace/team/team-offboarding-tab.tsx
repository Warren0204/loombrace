"use client";

import * as React from "react";
import { ClipboardCheck, RefreshCw } from "lucide-react";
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
import { useOffboardingWorkspace } from "@/components/workspace/offboarding/use-offboarding-workspace";
import type { TeamFloorNoticePayload } from "@/components/workspace/team/team-presence-dtr-tab";
import { cn } from "@/lib/utils";
import {
  CLEARANCE_STATUS_LABELS,
  OFFBOARDING_STATUS_LABELS,
  type ClearanceItemStatus,
} from "@/lib/workspace/offboarding-engine";
import type { OffboardingCaseDto } from "@/modules/offboarding/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const CLEARANCE_BADGE: Record<ClearanceItemStatus, string> = {
  PENDING: "border-status-break-border bg-status-break-bg text-status-break-fg",
  CLEARED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
  WAIVED: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  BLOCKED:
    "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
};

export interface TeamOffboardingTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

/**
 * `/team` -> Offboarding tab strictly scoped to `emp_reports_to_emp_id`
 * reporting tree: inspect handover readiness and submit `MANAGER_HANDOVER`
 * clearance sign-off only.
 */
export function TeamOffboardingTab({ onNotify }: TeamOffboardingTabProps) {
  const { state, loading, busy, error, refresh, updateClearance } =
    useOffboardingWorkspace("team");

  const [selectedCase, setSelectedCase] =
    React.useState<OffboardingCaseDto | null>(null);
  const [status, setStatus] = React.useState<ClearanceItemStatus>("CLEARED");
  const [notes, setNotes] = React.useState("");

  const openSignoffSheet = (row: OffboardingCaseDto) => {
    const mgrClr = row.clearances.find(
      (c) => c.clrDepartment === "MANAGER_HANDOVER"
    );
    setSelectedCase(row);
    setStatus(mgrClr?.clrStatus ?? "CLEARED");
    setNotes(mgrClr?.clrSignoffNotes ?? "");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase) return;
    const res = await updateClearance(selectedCase.ofbId, "MANAGER_HANDOVER", {
      status,
      signoffNotes: notes.trim(),
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setSelectedCase(null);
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 font-heading text-lg font-semibold text-foreground">
              <ClipboardCheck
                className="size-5 text-brand-teal"
                aria-hidden="true"
              />
              <h2>Reporting-Tree Offboarding Handovers</h2>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Review handover status for direct and indirect reports and record
              your Manager Handover clearance sign-off.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={loading || busy}
            onClick={() => void refresh()}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg px-4 py-3 text-xs text-status-overbreak-fg"
            >
              {error}
            </div>
          )}

          <div
            tabIndex={0}
            role="region"
            aria-label="Team offboarding handovers table"
            className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Last Working Day</TableHead>
                  <TableHead>Case Status</TableHead>
                  <TableHead>Manager Handover</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !state ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      Loading team handovers…
                    </TableCell>
                  </TableRow>
                ) : (state?.cases.length ?? 0) === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No active or past exit handovers in your reporting tree.
                    </TableCell>
                  </TableRow>
                ) : (
                  state!.cases.map((row) => {
                    const mgrClr = row.clearances.find(
                      (c) => c.clrDepartment === "MANAGER_HANDOVER"
                    );
                    const mgrStatus: ClearanceItemStatus =
                      mgrClr?.clrStatus ?? "PENDING";
                    const canSign =
                      row.ofbStatus !== "COMPLETED" &&
                      row.ofbStatus !== "CANCELLED" &&
                      !row.isSelf;

                    return (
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
                          {row.ofbLastWorkingDate}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {OFFBOARDING_STATUS_LABELS[row.ofbStatus]}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                              CLEARANCE_BADGE[mgrStatus]
                            )}
                          >
                            {CLEARANCE_STATUS_LABELS[mgrStatus]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={!canSign || busy}
                            onClick={() => openSignoffSheet(row)}
                            className="h-9 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold"
                          >
                            {canSign ? "Sign Off Handover" : "Closed"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Sheet
        open={selectedCase !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedCase(null);
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto bg-card sm:max-w-md">
          {selectedCase && (
            <div className="space-y-5 p-6">
              <SheetHeader className="space-y-1 border-b border-border pb-4 pr-8">
                <SheetTitle className="font-heading text-lg font-semibold">
                  Manager Handover Sign-Off
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {selectedCase.empLegalFullName} ({selectedCase.empCode}) ·
                  Last working day {selectedCase.ofbLastWorkingDate}
                </SheetDescription>
              </SheetHeader>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="team-ofb-status"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Clearance Decision
                  </label>
                  <select
                    id="team-ofb-status"
                    className={INPUT_CLASS}
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as ClearanceItemStatus)
                    }
                  >
                    <option value="CLEARED">Cleared</option>
                    <option value="PENDING">Pending</option>
                    <option value="BLOCKED">Blocked</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="team-ofb-notes"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Handover Notes
                  </label>
                  <textarea
                    id="team-ofb-notes"
                    rows={4}
                    className={INPUT_CLASS}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Confirm knowledge transfer, open tickets reassigned, and queue documentation completed."
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSelectedCase(null)}
                    className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    Save Handover Sign-Off
                  </Button>
                </div>
              </form>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
