"use client";

import * as React from "react";
import {
  Ban,
  BookOpen,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Coins,
  Lock,
  RefreshCw,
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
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
import { useLeaveWorkspace } from "@/components/workspace/leave/use-leave-workspace";
import type { SelfServiceNoticePayload } from "@/components/workspace/self-service-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import {
  computeLeaveRequestDays,
  formatLeaveDays,
  usesCalendarDayCounting,
  type LeaveHalfDaySlot,
  type LeaveRequestStatus,
} from "@/lib/workspace/leave-engine";
import { filterOwnEmployeeDocuments } from "@/lib/workspace/self-service";

export interface MeLeaveTabProps {
  readonly onNotify: (notice: SelfServiceNoticePayload) => void;
}

const STATUS_META: Record<
  LeaveRequestStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  PENDING: {
    label: "Pending",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Clock,
  },
  APPROVED: {
    label: "Approved",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  REJECTED: {
    label: "Rejected",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
  CANCELLED: {
    label: "Cancelled",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    Icon: Ban,
  },
};

const HALF_DAY_SLOT_LABELS: Record<LeaveHalfDaySlot, string> = {
  FIRST_HALF: "First Half (Start of Shift)",
  SECOND_HALF: "Second Half (End of Shift)",
};

export function MeLeaveTab({ onNotify }: MeLeaveTabProps) {
  const { activeMember, selfServiceDocuments } = useWorkspaceState();
  const { state, loading, error, busy, refresh, submitRequest, cancelRequest } =
    useLeaveWorkspace();

  const [requestSheetOpen, setRequestSheetOpen] = React.useState(false);
  const [ledgerSheetOpen, setLedgerSheetOpen] = React.useState(false);
  const [ledgerBalanceIdFilter, setLedgerBalanceIdFilter] = React.useState<
    string | null
  >(null);

  const [selectedPolicyId, setSelectedPolicyId] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [isHalfDay, setIsHalfDay] = React.useState(false);
  const [halfDaySlot, setHalfDaySlot] =
    React.useState<LeaveHalfDaySlot>("FIRST_HALF");
  const [attachmentDocId, setAttachmentDocId] = React.useState<string>("NONE");
  const [reason, setReason] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);

  const ownEmpId = state?.actor.empId ?? activeMember.emp_id;

  const activePolicies = React.useMemo(
    () => (state?.policies ?? []).filter((policy) => policy.lvpIsActive),
    [state?.policies]
  );

  const ownBalances = React.useMemo(
    () => (state?.balances ?? []).filter((bal) => bal.lvbEmpId === ownEmpId),
    [ownEmpId, state?.balances]
  );

  const ownRequests = React.useMemo(
    () => (state?.requests ?? []).filter((req) => req.lvrEmpId === ownEmpId),
    [ownEmpId, state?.requests]
  );

  const ownLedgerEntries = React.useMemo(() => {
    const entries = (state?.ledgerEntries ?? []).filter(
      (entry) => entry.lvbEmpId === ownEmpId
    );
    if (!ledgerBalanceIdFilter) return entries;
    return entries.filter((entry) => entry.lvlLvbId === ledgerBalanceIdFilter);
  }, [ledgerBalanceIdFilter, ownEmpId, state?.ledgerEntries]);

  const attachableOwnDocuments = React.useMemo(
    () =>
      filterOwnEmployeeDocuments(activeMember, selfServiceDocuments).filter(
        (doc) =>
          doc.doc_status !== "DISPOSED" && doc.doc_av_scan_status !== "INFECTED"
      ),
    [activeMember, selfServiceDocuments]
  );

  const kpis = React.useMemo(() => {
    let available = 0;
    let pending = 0;
    let used = 0;
    let carryOverOrSil = 0;

    for (const bal of ownBalances) {
      if (bal.lvpIsPaid) {
        available += bal.availableDays;
      }
      pending += bal.lvbPendingDays;
      used += bal.lvbUsedDays;
      carryOverOrSil += bal.lvbCarriedOverDays;
      if (bal.lvpIsConvertibleToCash) {
        carryOverOrSil += bal.availableDays;
      }
    }

    return { available, pending, used, carryOverOrSil };
  }, [ownBalances]);

  const policyLabelMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const policy of activePolicies) {
      map[policy.lvpId] = `${policy.lvpName} (${policy.lvpCode})`;
    }
    return map;
  }, [activePolicies]);

  const docLabelMap = React.useMemo(() => {
    const map: Record<string, string> = {
      NONE: "No Supporting Document",
    };
    for (const doc of attachableOwnDocuments) {
      map[doc.doc_id] = `${doc.doc_title} (${doc.doc_type ?? doc.doc_tpl_code})`;
    }
    return map;
  }, [attachableOwnDocuments]);

  const selectedPolicy = React.useMemo(
    () => activePolicies.find((p) => p.lvpId === selectedPolicyId) ?? null,
    [activePolicies, selectedPolicyId]
  );

  const dayPreview = React.useMemo(() => {
    if (!startDate) return null;
    const effectiveEndDate = isHalfDay ? startDate : endDate || startDate;
    return computeLeaveRequestDays({
      startDate,
      endDate: effectiveEndDate,
      isHalfDay,
      halfDaySlot: isHalfDay ? halfDaySlot : null,
      countCalendarDays: selectedPolicy
        ? usesCalendarDayCounting(selectedPolicy.lvpCategory)
        : false,
    });
  }, [endDate, halfDaySlot, isHalfDay, selectedPolicy, startDate]);

  const openRequestSheet = () => {
    const defaultPolicy =
      activePolicies.find((p) => p.lvpCategory === "VACATION") ??
      activePolicies[0] ??
      null;
    const defaultDate = state?.serverTodayIso ?? "";
    setSelectedPolicyId(defaultPolicy?.lvpId ?? "");
    setStartDate(defaultDate);
    setEndDate(defaultDate);
    setIsHalfDay(false);
    setHalfDaySlot("FIRST_HALF");
    setAttachmentDocId("NONE");
    setReason("");
    setFormError(null);
    setRequestSheetOpen(true);
  };

  const openLedgerSheet = (lvbId: string | null) => {
    setLedgerBalanceIdFilter(lvbId);
    setLedgerSheetOpen(true);
  };

  const handleSubmitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPolicy) {
      setFormError("Select a leave policy before submitting.");
      return;
    }
    if (!startDate) {
      setFormError("Select a start date.");
      return;
    }
    const effectiveEndDate = isHalfDay ? startDate : endDate || startDate;
    if (dayPreview && !dayPreview.ok) {
      setFormError(dayPreview.message);
      return;
    }
    if (reason.trim().length < 3) {
      setFormError("Provide a brief reason of at least 3 characters.");
      return;
    }

    setFormError(null);
    const res = await submitRequest({
      lvpId: selectedPolicy.lvpId,
      startDate,
      endDate: effectiveEndDate,
      isHalfDay: selectedPolicy.lvpAllowHalfDay ? isHalfDay : false,
      halfDaySlot:
        selectedPolicy.lvpAllowHalfDay && isHalfDay ? halfDaySlot : null,
      reason: reason.trim(),
      lvrAttachmentDocId:
        attachmentDocId === "NONE" ? null : attachmentDocId,
    });

    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setRequestSheetOpen(false);
      setReason("");
    } else {
      setFormError(res.message);
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleCancelPending = async (lvrId: string) => {
    const res = await cancelRequest(lvrId, "EMPLOYEE_WITHDREW_REQUEST");
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  return (
    <div className="space-y-6">
      {/* Personal Leave KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-status-working-border bg-status-working-bg/50 p-4">
          <p className="text-xs font-semibold text-status-working-fg">
            Available Paid Days
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
            {formatLeaveDays(kpis.available)}d
          </p>
        </div>
        <div className="rounded-xl border border-status-break-border bg-status-break-bg/50 p-4">
          <p className="text-xs font-semibold text-status-break-fg">
            Pending Hold
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
            {formatLeaveDays(kpis.pending)}d
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface-subtle/60 p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Used This Year
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
            {formatLeaveDays(kpis.used)}d
          </p>
        </div>
        <div className="rounded-xl border border-primary/25 bg-primary-subtle/50 p-4">
          <p className="text-xs font-semibold text-primary">
            Carry-Over / SIL Cash
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-primary tabular-nums">
            {formatLeaveDays(kpis.carryOverOrSil)}d
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs font-medium text-status-overbreak-fg"
        >
          {error}
        </div>
      )}

      {/* Personal Balances & Request CTA */}
      <Card className="border border-border bg-card">
        <CardHeader className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                My Leave Balances ({state?.cycleYear ?? new Date().getFullYear()})
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Balances update atomically when requests are submitted, approved,
              or cancelled. Unused PH Service Incentive Leave is cash-convertible
              at year-end (Labor Code Art. 95).
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={loading || busy || activePolicies.length === 0}
              onClick={openRequestSheet}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover sm:text-sm"
            >
              <CalendarPlus className="size-4" aria-hidden="true" />
              <span>Request Leave</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => openLedgerSheet(null)}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <BookOpen className="size-4" aria-hidden="true" />
              <span>View Ledger</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void refresh()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-5 sm:p-6" aria-busy={loading}>
          {loading && !state ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Loading your leave balances…
            </p>
          ) : ownBalances.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No cycle-year leave balances initialized yet. Submit a statutory
              or unpaid leave request, or contact HR to run annual grants.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {ownBalances.map((bal) => (
                <div
                  key={bal.lvbId}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface-subtle/40 p-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {bal.lvpName}
                      </h3>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {bal.lvpCode}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className="rounded-md border-border bg-card px-2 py-0.5 text-[11px] font-medium text-foreground"
                      >
                        {bal.lvpIsPaid ? "Paid" : "Unpaid"}
                      </Badge>
                      {bal.lvpIsConvertibleToCash && (
                        <Badge
                          variant="outline"
                          className="gap-1 rounded-md border-primary/30 bg-primary-subtle px-2 py-0.5 text-[11px] font-semibold text-primary"
                        >
                          <Coins className="size-3" aria-hidden="true" />
                          <span>Cash-Convertible</span>
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-y border-border py-3 font-mono text-xs tabular-nums">
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Available
                      </p>
                      <p className="font-semibold text-status-working-fg">
                        {formatLeaveDays(bal.availableDays)}d
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">
                        Pending
                      </p>
                      <p className="font-semibold text-status-break-fg">
                        {formatLeaveDays(bal.lvbPendingDays)}d
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted-foreground">Used</p>
                      <p className="font-semibold text-foreground">
                        {formatLeaveDays(bal.lvbUsedDays)}d
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      Accrued {formatLeaveDays(bal.lvbAccruedDays)}d · Carry{" "}
                      {formatLeaveDays(bal.lvbCarriedOverDays)}d
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => openLedgerSheet(bal.lvbId)}
                      className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-2.5 text-xs font-semibold text-primary hover:bg-primary-subtle"
                    >
                      Ledger
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Personal Leave Requests Table */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <CardTitle>
            <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
              My Leave Requests ({ownRequests.length})
            </h2>
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Pending requests hold balance days until reviewed. Cancelling a
            pending request releases held days immediately.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-0">
          {ownRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              You have not filed any leave requests for this cycle year.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Policy</TableHead>
                  <TableHead>Dates &amp; Days</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reviewer &amp; Notes</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ownRequests.map((req) => {
                  const statusMeta = STATUS_META[req.lvrStatus];
                  const StatusIcon = statusMeta.Icon;

                  return (
                    <TableRow key={req.lvrId}>
                      <TableCell>
                        <div className="space-y-0.5">
                          <p className="font-semibold text-foreground">
                            {req.lvpName}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {req.lvpCode} ·{" "}
                            {req.lvrIsPaidSnapshot ? "Paid" : "Unpaid"}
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
                            statusMeta.badgeClass
                          )}
                        >
                          <StatusIcon className="size-3" aria-hidden="true" />
                          <span>{statusMeta.label}</span>
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="max-w-xs space-y-0.5 text-xs">
                          <p className="font-medium text-foreground">
                            {req.lvrReviewedByName ?? "Awaiting review"}
                          </p>
                          {req.lvrDecisionNotes && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {req.lvrDecisionNotes}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        {req.lvrStatus === "PENDING" ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleCancelPending(req.lvrId)}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                          >
                            Cancel
                          </Button>
                        ) : (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            —
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Request Leave Slide-Over Sheet */}
      <Sheet
        open={requestSheetOpen}
        onOpenChange={(open) => {
          setRequestSheetOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto p-6 sm:max-w-lg"
        >
          <form onSubmit={handleSubmitRequest} className="space-y-5">
            <SheetHeader className="p-0">
              <SheetTitle>Request Leave &amp; Time Off</SheetTitle>
              <SheetDescription>
                Working days are calculated automatically. Balance holds are
                reserved on submission and finalized upon supervisor or HR
                approval.
              </SheetDescription>
            </SheetHeader>

            {formError && (
              <div
                role="alert"
                className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
              >
                {formError}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="me-leave-policy"
                className="block text-xs font-semibold text-foreground"
              >
                Leave Policy
              </label>
              <Select
                value={selectedPolicyId}
                items={policyLabelMap}
                onValueChange={(value) => {
                  if (typeof value === "string") {
                    setSelectedPolicyId(value);
                    const nextPolicy = activePolicies.find(
                      (p) => p.lvpId === value
                    );
                    if (nextPolicy && !nextPolicy.lvpAllowHalfDay) {
                      setIsHalfDay(false);
                    }
                  }
                }}
              >
                <SelectTrigger id="me-leave-policy" className="w-full min-h-11">
                  <SelectValue placeholder="Select a leave policy" />
                </SelectTrigger>
                <SelectContent>
                  {activePolicies.map((policy) => (
                    <SelectItem key={policy.lvpId} value={policy.lvpId}>
                      {policy.lvpName} ({policy.lvpCode})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedPolicy && (
                <div className="space-y-1 pt-1 text-[11px] text-muted-foreground">
                  <p>
                    {selectedPolicy.statutoryCitation} ·{" "}
                    {usesCalendarDayCounting(selectedPolicy.lvpCategory)
                      ? "Counts continuous calendar days"
                      : "Counts Mon–Fri working days"}
                  </p>
                  {selectedPolicy.lvpMinTenureMonths > 0 && state && (
                    <p
                      className={cn(
                        "font-medium",
                        state.actor.tenureMonths >=
                          selectedPolicy.lvpMinTenureMonths
                          ? "text-status-working-fg"
                          : "text-status-overbreak-fg"
                      )}
                    >
                      Tenure check: {state.actor.tenureMonths} months on record
                      (minimum {selectedPolicy.lvpMinTenureMonths} months
                      required).
                    </p>
                  )}
                  {selectedPolicy.lvpAttachmentIsMedicalSpi && (
                    <p className="flex items-center gap-1 font-medium text-primary">
                      <Lock className="size-3 shrink-0" aria-hidden="true" />
                      <span>
                        Medical attachments are isolated under RA 10173 Sec.
                        26(b) and never exposed to peers or managers.
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="me-leave-start-date"
                  className="block text-xs font-semibold text-foreground"
                >
                  Start Date
                </label>
                <Input
                  id="me-leave-start-date"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setStartDate(nextStart);
                    if (isHalfDay || !endDate || endDate < nextStart) {
                      setEndDate(nextStart);
                    }
                  }}
                  className="min-h-11 scroll-mt-24"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="me-leave-end-date"
                  className="block text-xs font-semibold text-foreground"
                >
                  End Date
                </label>
                <Input
                  id="me-leave-end-date"
                  type="date"
                  required
                  disabled={isHalfDay}
                  value={isHalfDay ? startDate : endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-11 scroll-mt-24"
                />
              </div>
            </div>

            {selectedPolicy?.lvpAllowHalfDay && (
              <div className="space-y-3 rounded-lg border border-border bg-surface-subtle/60 p-3.5">
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="me-leave-half-day"
                    checked={isHalfDay}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked);
                      setIsHalfDay(next);
                      if (next && startDate) {
                        setEndDate(startDate);
                      }
                    }}
                  />
                  <label
                    htmlFor="me-leave-half-day"
                    className="text-xs font-semibold text-foreground"
                  >
                    Request Half-Day Leave (0.50 day)
                  </label>
                </div>

                {isHalfDay && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="me-leave-half-slot"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Half-Day Slot
                    </label>
                    <Select
                      value={halfDaySlot}
                      items={HALF_DAY_SLOT_LABELS}
                      onValueChange={(value) => {
                        if (
                          value === "FIRST_HALF" ||
                          value === "SECOND_HALF"
                        ) {
                          setHalfDaySlot(value);
                        }
                      }}
                    >
                      <SelectTrigger
                        id="me-leave-half-slot"
                        className="w-full min-h-11"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="FIRST_HALF">
                          {HALF_DAY_SLOT_LABELS.FIRST_HALF}
                        </SelectItem>
                        <SelectItem value="SECOND_HALF">
                          {HALF_DAY_SLOT_LABELS.SECOND_HALF}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            )}

            {/* Live Deterministic Calculation Preview */}
            {dayPreview && (
              <div
                aria-live="polite"
                className={cn(
                  "rounded-lg border p-3 text-xs",
                  dayPreview.ok
                    ? "border-primary/25 bg-primary-subtle/50 text-foreground"
                    : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                )}
              >
                {dayPreview.ok ? (
                  <p className="font-mono font-semibold tabular-nums">
                    Calculated Duration:{" "}
                    {formatLeaveDays(dayPreview.requestedDays)} day
                    {dayPreview.requestedDays === 1 ? "" : "s"}
                    {isHalfDay
                      ? ` (${halfDaySlot === "FIRST_HALF" ? "First Half" : "Second Half"})`
                      : selectedPolicy &&
                          usesCalendarDayCounting(selectedPolicy.lvpCategory)
                        ? " (calendar days)"
                        : " (working days)"}
                  </p>
                ) : (
                  <p className="font-medium">{dayPreview.message}</p>
                )}
              </div>
            )}

            {attachableOwnDocuments.length > 0 && (
              <div className="space-y-1.5">
                <label
                  htmlFor="me-leave-attachment"
                  className="block text-xs font-semibold text-foreground"
                >
                  Supporting 201 Vault Document (Optional)
                </label>
                <Select
                  value={attachmentDocId}
                  items={docLabelMap}
                  onValueChange={(value) => {
                    if (typeof value === "string") {
                      setAttachmentDocId(value);
                    }
                  }}
                >
                  <SelectTrigger
                    id="me-leave-attachment"
                    className="w-full min-h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">
                      No Supporting Document
                    </SelectItem>
                    {attachableOwnDocuments.map((doc) => (
                      <SelectItem key={doc.doc_id} value={doc.doc_id}>
                        {doc.doc_title} ({doc.doc_type ?? doc.doc_tpl_code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="me-leave-reason"
                className="block text-xs font-semibold text-foreground"
              >
                Reason / Handover Notes
              </label>
              <textarea
                id="me-leave-reason"
                rows={3}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Share brief coverage or scheduling details (avoid entering sensitive clinical diagnoses)..."
                className="w-full min-h-24 scroll-mt-24 rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-ring"
              />
            </div>

            <SheetFooter className="flex-row justify-end gap-2 p-0 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRequestSheetOpen(false)}
                className="min-h-11 min-w-11 rounded-lg border-border-strong px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || (dayPreview !== null && !dayPreview.ok)}
                className="min-h-11 min-w-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Submit Leave Request
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Personal Append-Only Leave Ledger Sheet */}
      <Sheet open={ledgerSheetOpen} onOpenChange={setLedgerSheetOpen}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto p-6 sm:max-w-lg"
        >
          <SheetHeader className="p-0">
            <SheetTitle>My Immutable Leave Ledger</SheetTitle>
            <SheetDescription>
              Append-only audit trail of your annual grants, monthly accruals,
              pending holds, deductions, and releases.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 space-y-3">
            {ownLedgerEntries.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No ledger entries recorded yet for this selection.
              </p>
            ) : (
              <ul
                aria-label="Personal leave ledger entries"
                className="divide-y divide-border rounded-xl border border-border"
              >
                {ownLedgerEntries.map((entry) => {
                  const isPositive = entry.lvlDeltaDays >= 0;
                  return (
                    <li
                      key={entry.lvlId}
                      className="flex items-start justify-between gap-3 p-3.5 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="outline"
                            className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground"
                          >
                            {entry.lvlEntryType}
                          </Badge>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {entry.lvpCode}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {entry.lvlNotes}
                        </p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {entry.lvlCreatedAt.slice(0, 19).replace("T", " ")} UTC
                        </p>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 font-mono text-sm font-bold tabular-nums",
                          isPositive
                            ? "text-status-working-fg"
                            : "text-status-overbreak-fg"
                        )}
                      >
                        {isPositive ? "+" : ""}
                        {formatLeaveDays(entry.lvlDeltaDays)}d
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
