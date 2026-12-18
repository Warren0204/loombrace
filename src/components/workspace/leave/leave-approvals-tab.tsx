"use client";

import * as React from "react";
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { LeaveNoticePayload } from "@/components/workspace/leave/leave-admin-panel";
import type { LeaveMutationResult } from "@/components/workspace/leave/use-leave-workspace";
import { cn } from "@/lib/utils";
import { formatLeaveDays, type LeaveRequestStatus } from "@/lib/workspace/leave-engine";
import type {
  LeaveRequestDto,
  LeaveWorkspaceStateDto,
} from "@/modules/leave/service";

export interface LeaveApprovalsTabProps {
  readonly state: LeaveWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onDecide: (
    lvrId: string,
    payload: {
      readonly decision: "APPROVED" | "REJECTED";
      readonly decisionNotes: string;
    }
  ) => Promise<LeaveMutationResult>;
  readonly onCancel: (
    lvrId: string,
    reason?: string
  ) => Promise<LeaveMutationResult>;
  readonly onNotify: (notice: LeaveNoticePayload) => void;
}

const STATUS_FILTERS: readonly ("ALL" | LeaveRequestStatus)[] = [
  "ALL",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
];

const STATUS_BADGE: Record<
  LeaveRequestStatus,
  {
    readonly label: string;
    readonly className: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  PENDING: {
    label: "Pending",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Clock,
  },
  APPROVED: {
    label: "Approved",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rejected",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
  CANCELLED: {
    label: "Cancelled",
    className: "border-border bg-surface-subtle text-muted-foreground",
    Icon: Ban,
  },
};

export function LeaveApprovalsTab({
  state,
  loading,
  busy,
  onDecide,
  onCancel,
  onNotify,
}: LeaveApprovalsTabProps) {
  const [statusFilter, setStatusFilter] = React.useState<
    "ALL" | LeaveRequestStatus
  >("ALL");
  const [dialogTarget, setDialogTarget] = React.useState<{
    readonly request: LeaveRequestDto;
    readonly decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [decisionNotes, setDecisionNotes] = React.useState("");
  const [notesError, setNotesError] = React.useState<string | null>(null);

  const requests = React.useMemo(() => state?.requests ?? [], [state?.requests]);
  const filteredRequests = React.useMemo(() => {
    if (statusFilter === "ALL") return requests;
    return requests.filter((req) => req.lvrStatus === statusFilter);
  }, [requests, statusFilter]);

  const counts = React.useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of requests) {
      if (r.lvrStatus === "PENDING") pending += 1;
      else if (r.lvrStatus === "APPROVED") approved += 1;
      else if (r.lvrStatus === "REJECTED") rejected += 1;
    }
    return { total: requests.length, pending, approved, rejected };
  }, [requests]);

  const openDecisionDialog = (
    request: LeaveRequestDto,
    decision: "APPROVED" | "REJECTED"
  ) => {
    setDialogTarget({ request, decision });
    setDecisionNotes("");
    setNotesError(null);
  };

  const handleConfirmDecision = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!dialogTarget) return;
    if (
      dialogTarget.decision === "REJECTED" &&
      decisionNotes.trim().length < 3
    ) {
      setNotesError(
        "Rejection requires decision notes of at least 3 characters."
      );
      return;
    }
    setNotesError(null);

    const res = await onDecide(dialogTarget.request.lvrId, {
      decision: dialogTarget.decision,
      decisionNotes: decisionNotes.trim(),
    });

    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setDialogTarget(null);
      setDecisionNotes("");
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleCancelApproved = async (req: LeaveRequestDto) => {
    const res = await onCancel(req.lvrId, "HR_CANCELLED_FUTURE_LEAVE");
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const serverTodayIso = state?.serverTodayIso ?? "";

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-status-break-border bg-status-break-bg/50 p-4">
          <p className="text-xs font-semibold text-status-break-fg">
            Pending Review
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
            {counts.pending}
          </p>
        </div>
        <div className="rounded-xl border border-status-working-border bg-status-working-bg/50 p-4">
          <p className="text-xs font-semibold text-status-working-fg">
            Approved
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
            {counts.approved}
          </p>
        </div>
        <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/50 p-4">
          <p className="text-xs font-semibold text-status-overbreak-fg">
            Rejected
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-overbreak-fg tabular-nums">
            {counts.rejected}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface-subtle/60 p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Scoped Requests
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
            {counts.total}
          </p>
        </div>
      </div>

      {/* Main Queue Card */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                Scoped Leave Approval Queue &amp; Roster
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Scoped strictly to your authorized organization units. Approving
              atomically converts pending holds into used balance and appends an
              immutable ledger entry.
            </CardDescription>
          </div>

          <div
            role="group"
            aria-label="Filter leave requests by status"
            className="flex flex-wrap items-center gap-1.5"
          >
            {STATUS_FILTERS.map((status) => {
              const active = statusFilter === status;
              return (
                <Button
                  key={status}
                  type="button"
                  variant={active ? "default" : "outline"}
                  onClick={() => setStatusFilter(status)}
                  aria-pressed={active}
                  className={cn(
                    "min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3 text-xs font-semibold",
                    !active && "border-border-strong bg-card text-foreground"
                  )}
                >
                  {status === "ALL" ? "All" : STATUS_BADGE[status].label}
                </Button>
              );
            })}
          </div>
        </CardHeader>

        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Loading scoped leave requests…
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No leave requests match the selected filter within your authorized
              scope.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Leave Policy</TableHead>
                  <TableHead>Dates &amp; Days</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Compliance &amp; Attachment</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((req) => {
                  const statusMeta = STATUS_BADGE[req.lvrStatus];
                  const StatusIcon = statusMeta.Icon;
                  const isFutureApproved =
                    req.lvrStatus === "APPROVED" &&
                    serverTodayIso.length === 10 &&
                    req.lvrStartDate > serverTodayIso;

                  return (
                    <TableRow key={req.lvrId}>
                      <TableCell>
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground">
                            {req.empLegalFullName}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {req.empCode} · {req.empOuName}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="space-y-0.5">
                          <p className="font-medium text-foreground">
                            {req.lvpName}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {req.lvpCode} · {req.lvrIsPaidSnapshot ? "Paid" : "Unpaid"}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="space-y-0.5 font-mono text-xs tabular-nums">
                          <p className="font-semibold text-foreground">
                            {req.lvrStartDate === req.lvrEndDate
                              ? req.lvrStartDate
                              : `${req.lvrStartDate} → ${req.lvrEndDate}`}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {formatLeaveDays(req.lvrRequestedDays)}d
                            {req.lvrIsHalfDay && req.lvrHalfDaySlot
                              ? ` (${req.lvrHalfDaySlot === "FIRST_HALF" ? "First Half" : "Second Half"})`
                              : ""}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            statusMeta.className
                          )}
                        >
                          <StatusIcon className="size-3" aria-hidden="true" />
                          <span>{statusMeta.label}</span>
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {req.lvpAttachmentIsMedicalSpi && (
                            <Badge
                              variant="outline"
                              className="gap-1 rounded-md border-primary/30 bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-primary"
                            >
                              <Lock className="size-3" aria-hidden="true" />
                              <span>Medical SPI</span>
                            </Badge>
                          )}
                          {req.hasAttachment && req.attachmentFileName && (
                            <span className="max-w-44 truncate font-mono text-[11px] text-muted-foreground">
                              {req.attachmentFileName}
                            </span>
                          )}
                          {!req.lvpAttachmentIsMedicalSpi && !req.hasAttachment && (
                            <span className="text-xs text-muted-foreground">
                              Standard
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {req.lvrStatus === "PENDING" ? (
                            req.isSelfRequest ? (
                              <Badge
                                variant="outline"
                                className="gap-1 rounded-md border-status-break-border bg-status-break-bg px-2 py-1 text-[11px] font-semibold text-status-break-fg"
                              >
                                <ShieldAlert
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                <span>Self — Route to Reviewer</span>
                              </Badge>
                            ) : (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    openDecisionDialog(req, "APPROVED")
                                  }
                                  className="h-9 scroll-mt-24 gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                                >
                                  <CheckCircle2
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Approve</span>
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() =>
                                    openDecisionDialog(req, "REJECTED")
                                  }
                                  className="h-9 scroll-mt-24 gap-1 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                                >
                                  <XCircle
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Reject</span>
                                </Button>
                              </>
                            )
                          ) : isFutureApproved && !req.isSelfRequest ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleCancelApproved(req)}
                              className="h-9 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              <CalendarClock
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>Cancel Leave</span>
                            </Button>
                          ) : (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {req.lvrReviewedByName ?? "—"}
                            </span>
                          )}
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

      {/* Approve / Reject Confirmation Dialog */}
      <Dialog
        open={dialogTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDialogTarget(null);
            setNotesError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          {dialogTarget && (
            <form onSubmit={handleConfirmDecision} className="space-y-4">
              <DialogHeader>
                <DialogTitle>
                  {dialogTarget.decision === "APPROVED"
                    ? "Approve Leave Request"
                    : "Reject Leave Request"}
                </DialogTitle>
                <DialogDescription>
                  {dialogTarget.request.empLegalFullName} (
                  {dialogTarget.request.empCode}) ·{" "}
                  {dialogTarget.request.lvpName} (
                  {formatLeaveDays(dialogTarget.request.lvrRequestedDays)}d,{" "}
                  {dialogTarget.request.lvrStartDate} to{" "}
                  {dialogTarget.request.lvrEndDate})
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-border bg-surface-subtle p-3 text-xs text-muted-foreground">
                <p className="font-semibold text-foreground">
                  Employee Reason
                </p>
                <p className="mt-1 leading-relaxed">
                  {dialogTarget.request.lvrReason}
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="hr-leave-decision-notes"
                  className="block text-xs font-semibold text-foreground"
                >
                  Decision Notes{" "}
                  {dialogTarget.decision === "REJECTED"
                    ? "(Required)"
                    : "(Optional)"}
                </label>
                <textarea
                  id="hr-leave-decision-notes"
                  rows={3}
                  value={decisionNotes}
                  onChange={(e) => {
                    setDecisionNotes(e.target.value);
                    if (notesError) setNotesError(null);
                  }}
                  aria-invalid={notesError !== null}
                  aria-describedby={
                    notesError ? "hr-leave-decision-notes-error" : undefined
                  }
                  placeholder={
                    dialogTarget.decision === "REJECTED"
                      ? "Provide operational reason for declining this request..."
                      : "Optional coverage confirmation note..."
                  }
                  className="w-full min-h-24 scroll-mt-24 rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-ring aria-invalid:border-destructive"
                />
                {notesError && (
                  <p
                    id="hr-leave-decision-notes-error"
                    className="text-xs font-medium text-status-overbreak-fg"
                  >
                    {notesError}
                  </p>
                )}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialogTarget(null)}
                  className="min-h-11 rounded-lg border-border-strong px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={busy}
                  className={cn(
                    "min-h-11 rounded-lg px-4 text-xs font-semibold",
                    dialogTarget.decision === "REJECTED"
                      ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      : "bg-primary text-primary-foreground hover:bg-primary-hover"
                  )}
                >
                  {dialogTarget.decision === "APPROVED"
                    ? "Confirm Approval"
                    : "Confirm Rejection"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
