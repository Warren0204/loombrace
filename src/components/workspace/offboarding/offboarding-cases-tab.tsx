"use client";

import * as React from "react";
import {
  CheckCircle2,
  FileText,
  Lock,
  Plus,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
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
import {
  CoePdfPreviewDialog,
  type CoePdfPreviewTarget,
} from "@/components/workspace/offboarding/coe-pdf-preview-dialog";
import type { OffboardingNoticePayload } from "@/components/workspace/offboarding/offboarding-admin-panel";
import type { OffboardingActionOutcome } from "@/components/workspace/offboarding/use-offboarding-workspace";
import { cn } from "@/lib/utils";
import {
  ASSET_STATUS_LABELS,
  CLEARANCE_DEPARTMENT_LABELS,
  CLEARANCE_STATUS_LABELS,
  formatPhpCentavos,
  OFFBOARDING_REASON_LABELS,
  OFFBOARDING_STATUS_LABELS,
  type ClearanceDepartment,
  type ClearanceItemStatus,
  type OffboardingCaseStatus,
  type OffboardingReason,
} from "@/lib/workspace/offboarding-engine";
import type {
  OffboardingCaseDto,
  OffboardingWorkspaceStateDto,
} from "@/modules/offboarding/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const CASE_STATUS_BADGE: Record<OffboardingCaseStatus, string> = {
  INITIATED: "border-border bg-surface-subtle text-foreground",
  IN_CLEARANCE: "border-status-break-border bg-status-break-bg text-status-break-fg",
  CLEARED_FOR_FINAL_PAY:
    "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  COMPLETED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
  CANCELLED:
    "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
};

const CLEARANCE_BADGE: Record<ClearanceItemStatus, string> = {
  PENDING: "border-status-break-border bg-status-break-bg text-status-break-fg",
  CLEARED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
  WAIVED: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  BLOCKED:
    "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
};

export interface OffboardingCasesTabProps {
  readonly state: OffboardingWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onCreateCase: (payload: {
    empId: string;
    reason: OffboardingReason;
    noticeDate: string;
    lastWorkingDate: string;
    successorEmpId?: string | null;
    exitNotes?: string | null;
  }) => Promise<OffboardingActionOutcome>;
  readonly onUpdateClearance: (
    ofbId: string,
    department: ClearanceDepartment,
    payload: { status: ClearanceItemStatus; signoffNotes: string }
  ) => Promise<OffboardingActionOutcome>;
  readonly onExecuteKillSwitch: (
    ofbId: string,
    successorEmpId?: string | null
  ) => Promise<OffboardingActionOutcome>;
  readonly onClearFinalPay: (
    ofbId: string,
    payload: {
      finalPayPayrollPeriodId?: string | null;
      postAssetDeductionToPayroll: boolean;
    }
  ) => Promise<OffboardingActionOutcome>;
  readonly onCompleteCase: (ofbId: string) => Promise<OffboardingActionOutcome>;
  readonly onIssueCoe: (
    ofbId: string,
    includeCompensation: boolean
  ) => Promise<OffboardingActionOutcome>;
  readonly onNotify: (notice: OffboardingNoticePayload) => void;
}

export function OffboardingCasesTab({
  state,
  loading,
  busy,
  onCreateCase,
  onUpdateClearance,
  onExecuteKillSwitch,
  onClearFinalPay,
  onCompleteCase,
  onIssueCoe,
  onNotify,
}: OffboardingCasesTabProps) {
  const [initiateOpen, setInitiateOpen] = React.useState(false);
  const [newEmpId, setNewEmpId] = React.useState("");
  const [newReason, setNewReason] = React.useState<OffboardingReason>(
    "VOLUNTARY_RESIGNATION"
  );
  const [newNoticeDate, setNewNoticeDate] = React.useState("2026-12-22");
  const [newLastWorkingDate, setNewLastWorkingDate] =
    React.useState("2027-01-21");
  const [newSuccessorEmpId, setNewSuccessorEmpId] = React.useState("");
  const [newExitNotes, setNewExitNotes] = React.useState("");

  const [selectedCaseId, setSelectedCaseId] = React.useState<string | null>(
    null
  );
  const [clearanceDrafts, setClearanceDrafts] = React.useState<
    Record<string, { status: ClearanceItemStatus; notes: string }>
  >({});

  const [killSwitchOpen, setKillSwitchOpen] = React.useState(false);
  const [killSwitchSuccessor, setKillSwitchSuccessor] = React.useState("");

  const [finalPayPeriodId, setFinalPayPeriodId] = React.useState("");
  const [postDeduction, setPostDeduction] = React.useState(false);

  // Default strictly unchecked (opt-in compensation disclosure)
  const [includeCoeComp, setIncludeCoeComp] = React.useState(false);

  const [previewTarget, setPreviewTarget] =
    React.useState<CoePdfPreviewTarget | null>(null);

  const selectedCase: OffboardingCaseDto | null = React.useMemo(() => {
    if (!selectedCaseId || !state) return null;
    return state.cases.find((c) => c.ofbId === selectedCaseId) ?? null;
  }, [selectedCaseId, state]);

  const eligibleEmployees = React.useMemo(
    () =>
      (state?.employees ?? []).filter(
        (e) =>
          !e.hasActiveOffboarding &&
          !e.isSelf &&
          e.empLifecycleStatus !== "PRE_BOARDING"
      ),
    [state?.employees]
  );

  const activeSuccessors = React.useMemo(
    () =>
      (state?.employees ?? []).filter(
        (e) => e.empLifecycleStatus === "ACTIVE"
      ),
    [state?.employees]
  );

  const openInspector = (row: OffboardingCaseDto) => {
    setSelectedCaseId(row.ofbId);
    const nextDrafts: Record<
      string,
      { status: ClearanceItemStatus; notes: string }
    > = {};
    for (const clr of row.clearances) {
      nextDrafts[clr.clrDepartment] = {
        status: clr.clrStatus,
        notes: clr.clrSignoffNotes,
      };
    }
    setClearanceDrafts(nextDrafts);
    setKillSwitchSuccessor(row.ofbSuccessorEmpId ?? "");
    setFinalPayPeriodId(row.ofbFinalPayPrpId ?? "");
    setPostDeduction(row.gate.unreturnedAssetDeductionCentavos > 0);
    setIncludeCoeComp(false);
  };

  const handleInitiateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmpId = newEmpId || eligibleEmployees[0]?.empId;
    if (!targetEmpId) {
      onNotify({
        tone: "error",
        message: "Select an eligible employee to initiate offboarding.",
      });
      return;
    }
    const res = await onCreateCase({
      empId: targetEmpId,
      reason: newReason,
      noticeDate: newNoticeDate,
      lastWorkingDate: newLastWorkingDate,
      successorEmpId: newSuccessorEmpId || null,
      exitNotes: newExitNotes.trim() || null,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setInitiateOpen(false);
      setNewEmpId("");
      setNewSuccessorEmpId("");
      setNewExitNotes("");
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleSaveClearance = async (department: ClearanceDepartment) => {
    if (!selectedCase) return;
    const draft = clearanceDrafts[department];
    if (!draft) return;
    const res = await onUpdateClearance(selectedCase.ofbId, department, {
      status: draft.status,
      signoffNotes: draft.notes,
    });
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
  };

  const handleConfirmKillSwitch = async () => {
    if (!selectedCase) return;
    const res = await onExecuteKillSwitch(
      selectedCase.ofbId,
      killSwitchSuccessor ? killSwitchSuccessor : undefined
    );
    if (res.ok) {
      setKillSwitchOpen(false);
      onNotify({ tone: "success", message: res.message });
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleClearFinalPay = async () => {
    if (!selectedCase) return;
    const res = await onClearFinalPay(selectedCase.ofbId, {
      finalPayPayrollPeriodId: finalPayPeriodId || null,
      postAssetDeductionToPayroll: postDeduction,
    });
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
  };

  const handleComplete = async () => {
    if (!selectedCase) return;
    const res = await onCompleteCase(selectedCase.ofbId);
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
  };

  const handleIssueCoe = async () => {
    if (!selectedCase) return;
    const res = await onIssueCoe(selectedCase.ofbId, includeCoeComp);
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
  };

  const kpis = state?.kpis ?? {
    activeCases: 0,
    pendingClearances: 0,
    clearedForFinalPay: 0,
    completedCases: 0,
    openAssets: 0,
    lostAssets: 0,
  };

  return (
    <div className="space-y-6">
      {/* Unified Architectural KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {[
          { label: "Active Cases", value: kpis.activeCases },
          { label: "Pending Clearances", value: kpis.pendingClearances },
          { label: "Cleared for Final Pay", value: kpis.clearedForFinalPay },
          { label: "Completed", value: kpis.completedCases },
        ].map((metric) => (
          <div key={metric.label} className="space-y-1 p-5">
            <p className="text-xs font-medium text-muted-foreground">
              {metric.label}
            </p>
            <p className="font-mono text-2xl font-semibold text-foreground tabular-nums">
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="font-heading text-lg font-semibold text-foreground">
              Structured Exit Clearance Cases
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Track 4-department clearance sign-offs, PH DOLE Labor Advisory No.
              06-20 30-day final-pay deadlines, atomic access revocation, and
              neutral Certificates of Employment.
            </CardDescription>
          </div>

          <Button
            type="button"
            onClick={() => {
              setNewEmpId(eligibleEmployees[0]?.empId ?? "");
              setInitiateOpen(true);
            }}
            disabled={busy || eligibleEmployees.length === 0}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Initiate Offboarding</span>
          </Button>
        </CardHeader>

        <CardContent>
          <div
            tabIndex={0}
            role="region"
            aria-label="Exit clearance cases table"
            className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead>Last Day / Final Pay Due</TableHead>
                  <TableHead>Clearance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && !state ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      Loading exit clearance cases…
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
                  state!.cases.map((row) => {
                    const clearedCount = row.clearances.filter(
                      (c) =>
                        c.clrStatus === "CLEARED" || c.clrStatus === "WAIVED"
                    ).length;
                    return (
                      <TableRow key={row.ofbId} className="h-[52px]">
                        <TableCell>
                          <div className="font-medium text-foreground">
                            {row.empLegalFullName}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {row.empCode} ·{" "}
                            {OFFBOARDING_REASON_LABELS[row.ofbReason]}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {row.empOuName}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-foreground">
                          <div>{row.ofbLastWorkingDate}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Due {row.ofbFinalPayDueDate}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {clearedCount} / {row.clearances.length} cleared
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                              CASE_STATUS_BADGE[row.ofbStatus]
                            )}
                          >
                            {OFFBOARDING_STATUS_LABELS[row.ofbStatus]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {row.ofbCoeDocId && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  setPreviewTarget({
                                    ofbId: row.ofbId,
                                    empCode: row.empCode,
                                    employeeName: row.empLegalFullName,
                                    coePdfSha256: row.ofbCoePdfSha256,
                                  })
                                }
                                className="h-9 gap-1.5 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                              >
                                <FileText
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>Preview COE</span>
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => openInspector(row)}
                              className="h-9 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              Inspect Case
                            </Button>
                          </div>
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

      {/* Initiate Offboarding Dialog */}
      <Dialog open={initiateOpen} onOpenChange={setInitiateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Initiate Offboarding Case
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Creates all 4 required department clearance rows and flags
              assigned IT assets as Return Pending.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleInitiateSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="ofb-new-emp"
                className="block text-xs font-semibold text-foreground"
              >
                Employee
              </label>
              <select
                id="ofb-new-emp"
                className={INPUT_CLASS}
                value={newEmpId}
                onChange={(e) => setNewEmpId(e.target.value)}
                required
              >
                {eligibleEmployees.map((emp) => (
                  <option key={emp.empId} value={emp.empId}>
                    {emp.empLegalFullName} ({emp.empCode} · {emp.empOuName})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ofb-new-reason"
                className="block text-xs font-semibold text-foreground"
              >
                Separation Reason (Internal Only)
              </label>
              <select
                id="ofb-new-reason"
                className={INPUT_CLASS}
                value={newReason}
                onChange={(e) =>
                  setNewReason(e.target.value as OffboardingReason)
                }
              >
                {Object.entries(OFFBOARDING_REASON_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="ofb-notice-date"
                  className="block text-xs font-semibold text-foreground"
                >
                  Notice Date
                </label>
                <input
                  id="ofb-notice-date"
                  type="date"
                  required
                  className={INPUT_CLASS}
                  value={newNoticeDate}
                  onChange={(e) => setNewNoticeDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ofb-last-working-date"
                  className="block text-xs font-semibold text-foreground"
                >
                  Last Working Date
                </label>
                <input
                  id="ofb-last-working-date"
                  type="date"
                  required
                  className={INPUT_CLASS}
                  value={newLastWorkingDate}
                  onChange={(e) => setNewLastWorkingDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ofb-new-successor"
                className="block text-xs font-semibold text-foreground"
              >
                Successor Manager (Optional)
              </label>
              <select
                id="ofb-new-successor"
                className={INPUT_CLASS}
                value={newSuccessorEmpId}
                onChange={(e) => setNewSuccessorEmpId(e.target.value)}
              >
                <option value="">None selected</option>
                {activeSuccessors
                  .filter((e) => e.empId !== newEmpId)
                  .map((emp) => (
                    <option key={emp.empId} value={emp.empId}>
                      {emp.empLegalFullName} ({emp.empCode})
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ofb-exit-notes"
                className="block text-xs font-semibold text-foreground"
              >
                Operational Handover Notes (Non-Medical)
              </label>
              <textarea
                id="ofb-exit-notes"
                rows={3}
                className={INPUT_CLASS}
                value={newExitNotes}
                onChange={(e) => setNewExitNotes(e.target.value)}
                placeholder="Transition notes for queues, documentation, and equipment."
              />
            </div>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setInitiateOpen(false)}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Create Offboarding Case
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Case Inspector Sheet */}
      <Sheet
        open={selectedCase !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedCaseId(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full overflow-y-auto bg-card sm:max-w-2xl"
        >
          {selectedCase && (
            <div className="space-y-6 p-6">
              <SheetHeader className="space-y-2 border-b border-border pb-4 pr-8">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                      CASE_STATUS_BADGE[selectedCase.ofbStatus]
                    )}
                  >
                    {OFFBOARDING_STATUS_LABELS[selectedCase.ofbStatus]}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px]"
                  >
                    Final Pay Due: {selectedCase.ofbFinalPayDueDate}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[11px]"
                  >
                    COE SLA: {selectedCase.coeSlaDeadline}
                  </Badge>
                </div>
                <SheetTitle className="font-heading text-xl font-semibold text-foreground">
                  {selectedCase.empLegalFullName} ({selectedCase.empCode})
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {selectedCase.empOuName} ·{" "}
                  {OFFBOARDING_REASON_LABELS[selectedCase.ofbReason]} · Last
                  working day {selectedCase.ofbLastWorkingDate}
                </SheetDescription>
              </SheetHeader>

              {/* 1. IT Assets Linked */}
              <section className="space-y-2.5">
                <h2 className="font-heading text-sm font-semibold text-foreground">
                  Custody Assets ({selectedCase.assets.length})
                </h2>
                {selectedCase.assets.length === 0 ? (
                  <p className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-xs text-muted-foreground">
                    No open or lost IT assets attributed to this employee.
                  </p>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {selectedCase.assets.map((asset) => (
                      <div
                        key={asset.astId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-mono font-semibold text-foreground">
                            {asset.astAssetTag}
                          </span>{" "}
                          <span className="text-muted-foreground">
                            · {asset.astModelName}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {formatPhpCentavos(
                              asset.astReplacementValueCentavos
                            )}
                          </span>
                          <Badge
                            variant="outline"
                            className="rounded-full px-2 py-0.5 text-[11px]"
                          >
                            {ASSET_STATUS_LABELS[asset.astStatus]}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 2. 4-Department Exit Clearance Sign-Offs */}
              <section className="space-y-3">
                <h2 className="font-heading text-sm font-semibold text-foreground">
                  Multi-Department Exit Clearance
                </h2>
                <div className="space-y-3">
                  {selectedCase.clearances.map((clr) => {
                    const draft = clearanceDrafts[clr.clrDepartment] ?? {
                      status: clr.clrStatus,
                      notes: clr.clrSignoffNotes,
                    };
                    const isReadOnly =
                      selectedCase.ofbStatus === "COMPLETED" ||
                      selectedCase.ofbStatus === "CANCELLED" ||
                      selectedCase.isSelf;

                    return (
                      <div
                        key={clr.clrId}
                        className="space-y-2.5 rounded-lg border border-border bg-surface-subtle/50 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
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

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div>
                            <label
                              htmlFor={`clr-status-${clr.clrDepartment}`}
                              className="mb-1 block text-[11px] font-semibold text-muted-foreground"
                            >
                              {CLEARANCE_DEPARTMENT_LABELS[clr.clrDepartment]}{" "}
                              status
                            </label>
                            <select
                              id={`clr-status-${clr.clrDepartment}`}
                              disabled={isReadOnly || busy}
                              className={INPUT_CLASS}
                              value={draft.status}
                              onChange={(e) =>
                                setClearanceDrafts((prev) => ({
                                  ...prev,
                                  [clr.clrDepartment]: {
                                    ...draft,
                                    status: e.target
                                      .value as ClearanceItemStatus,
                                  },
                                }))
                              }
                            >
                              <option value="PENDING">Pending</option>
                              <option value="CLEARED">Cleared</option>
                              <option value="WAIVED">Waived</option>
                              <option value="BLOCKED">Blocked</option>
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <label
                              htmlFor={`clr-notes-${clr.clrDepartment}`}
                              className="mb-1 block text-[11px] font-semibold text-muted-foreground"
                            >
                              {CLEARANCE_DEPARTMENT_LABELS[clr.clrDepartment]}{" "}
                              notes
                            </label>
                            <input
                              id={`clr-notes-${clr.clrDepartment}`}
                              type="text"
                              disabled={isReadOnly || busy}
                              className={INPUT_CLASS}
                              value={draft.notes}
                              placeholder="Verification notes"
                              onChange={(e) =>
                                setClearanceDrafts((prev) => ({
                                  ...prev,
                                  [clr.clrDepartment]: {
                                    ...draft,
                                    notes: e.target.value,
                                  },
                                }))
                              }
                            />
                          </div>
                        </div>

                        {!isReadOnly && (
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() =>
                                void handleSaveClearance(clr.clrDepartment)
                              }
                              className="h-9 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold"
                            >
                              Save{" "}
                              {CLEARANCE_DEPARTMENT_LABELS[clr.clrDepartment]}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 3. Atomic 4-Step Kill Switch */}
              <section className="space-y-2.5 rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-1.5 font-heading text-sm font-semibold text-foreground">
                    <ShieldAlert
                      className="size-4 text-destructive"
                      aria-hidden="true"
                    />
                    <span>Atomic 4-Step Access Kill Switch</span>
                  </h2>
                  {selectedCase.ofbKillSwitchExecutedAt ? (
                    <Badge
                      variant="outline"
                      className="rounded-full border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-working-fg"
                    >
                      Executed
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="rounded-full px-2.5 py-0.5 text-[11px]"
                    >
                      Pending
                    </Badge>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Re-parents {selectedCase.directReportCount} active direct
                  report(s), revokes group scopes &amp; active sessions, marks
                  employment terminated, and recalculates 4-tier 201 retention
                  clocks.
                </p>
                {!selectedCase.ofbKillSwitchExecutedAt &&
                  selectedCase.ofbStatus !== "COMPLETED" &&
                  selectedCase.ofbStatus !== "CANCELLED" && (
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={busy || selectedCase.isSelf}
                      onClick={() => setKillSwitchOpen(true)}
                      className="min-h-11 gap-2 rounded-lg px-4 text-xs font-semibold"
                    >
                      <UserMinus className="size-4" aria-hidden="true" />
                      <span>Execute Kill Switch</span>
                    </Button>
                  )}
              </section>

              {/* 4. Final-Pay Bridge & Completion */}
              <section className="space-y-3 rounded-lg border border-border p-4">
                <h2 className="flex items-center gap-1.5 font-heading text-sm font-semibold text-foreground">
                  <ShieldCheck
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>Final-Pay Gate &amp; Case Completion</span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  Lost/damaged asset deduction total:{" "}
                  <strong className="font-mono text-foreground tabular-nums">
                    {formatPhpCentavos(
                      selectedCase.ofbStatus === "CLEARED_FOR_FINAL_PAY" ||
                        selectedCase.ofbStatus === "COMPLETED"
                        ? selectedCase.ofbUnreturnedAssetDeductionCentavos
                        : selectedCase.gate.unreturnedAssetDeductionCentavos
                    )}
                  </strong>
                </p>

                {(selectedCase.ofbStatus === "INITIATED" ||
                  selectedCase.ofbStatus === "IN_CLEARANCE") && (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="ofb-final-pay-period"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Link Open Payroll Period (Optional)
                      </label>
                      <select
                        id="ofb-final-pay-period"
                        className={INPUT_CLASS}
                        value={finalPayPeriodId}
                        onChange={(e) => setFinalPayPeriodId(e.target.value)}
                      >
                        <option value="">No linked payroll period</option>
                        {(state?.openPayrollPeriods ?? []).map((p) => (
                          <option key={p.prpId} value={p.prpId}>
                            {p.prpCode} — {p.prpLabel} ({p.prpStatus})
                          </option>
                        ))}
                      </select>
                    </div>

                    {finalPayPeriodId &&
                      selectedCase.gate.unreturnedAssetDeductionCentavos > 0 && (
                        <div className="flex items-start gap-2.5">
                          <Checkbox
                            id="ofb-post-deduction"
                            className="mt-0.5 border-input"
                            checked={postDeduction}
                            onCheckedChange={(checked) =>
                              setPostDeduction(checked === true)
                            }
                          />
                          <label
                            htmlFor="ofb-post-deduction"
                            className="text-xs leading-snug text-foreground"
                          >
                            Post{" "}
                            <span className="font-mono font-semibold tabular-nums">
                              {formatPhpCentavos(
                                selectedCase.gate
                                  .unreturnedAssetDeductionCentavos
                              )}
                            </span>{" "}
                            as Other Deduction adjustment in the linked payroll
                            period
                          </label>
                        </div>
                      )}

                    <Button
                      type="button"
                      disabled={busy || selectedCase.isSelf}
                      onClick={() => void handleClearFinalPay()}
                      className="min-h-11 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      <span>Clear for Final Pay</span>
                    </Button>
                  </div>
                )}

                {selectedCase.ofbStatus === "CLEARED_FOR_FINAL_PAY" && (
                  <Button
                    type="button"
                    disabled={
                      busy ||
                      selectedCase.isSelf ||
                      !selectedCase.ofbKillSwitchExecutedAt
                    }
                    onClick={() => void handleComplete()}
                    className="min-h-11 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    <Lock className="size-4" aria-hidden="true" />
                    <span>Complete &amp; Seal Case</span>
                  </Button>
                )}

                {selectedCase.ofbStatus === "COMPLETED" && (
                  <p className="rounded-lg border border-status-working-border bg-status-working-bg px-3 py-2 text-xs text-status-working-fg">
                    Case sealed and immutable (405_OFFBOARDING_COMPLETED_IMMUTABLE).
                  </p>
                )}
              </section>

              {/* 5. DOLE Certificate of Employment (COE) */}
              <section className="space-y-3 rounded-lg border border-border p-4">
                <h2 className="flex items-center gap-1.5 font-heading text-sm font-semibold text-foreground">
                  <FileText
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>Certificate of Employment (DOLE LA 06-20)</span>
                </h2>
                {selectedCase.ofbCoeDocId ? (
                  <div className="space-y-2.5">
                    <p className="font-mono text-[11px] text-muted-foreground">
                      SHA-256: {selectedCase.ofbCoePdfSha256?.slice(0, 20)}…
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setPreviewTarget({
                          ofbId: selectedCase.ofbId,
                          empCode: selectedCase.empCode,
                          employeeName: selectedCase.empLegalFullName,
                          coePdfSha256: selectedCase.ofbCoePdfSha256,
                        })
                      }
                      className="min-h-11 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                    >
                      <FileText className="size-4" aria-hidden="true" />
                      <span>Preview COE PDF</span>
                    </Button>
                  </div>
                ) : selectedCase.ofbStatus !== "CANCELLED" ? (
                  <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Generates a neutral statutory certification PDF (never
                      prints adverse termination reasons). Archived under{" "}
                      <span className="font-mono">CIVIL_CONTRACT_4Y</span>.
                    </p>
                    <div className="flex items-start gap-2.5">
                      <Checkbox
                        id="ofb-coe-include-comp"
                        className="mt-0.5 border-input"
                        checked={includeCoeComp}
                        onCheckedChange={(checked) =>
                          setIncludeCoeComp(checked === true)
                        }
                      />
                      <label
                        htmlFor="ofb-coe-include-comp"
                        className="text-xs leading-snug text-foreground"
                      >
                        Include current monthly basic compensation from payroll
                        master (opt-in)
                      </label>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || selectedCase.isSelf}
                      onClick={() => void handleIssueCoe()}
                      className="min-h-11 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                    >
                      <FileText className="size-4" aria-hidden="true" />
                      <span>Issue COE PDF</span>
                    </Button>
                  </div>
                ) : null}
              </section>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Kill-Switch Confirmation Dialog */}
      <Dialog open={killSwitchOpen} onOpenChange={setKillSwitchOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Confirm Atomic Access Kill Switch
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Immediately revokes all active sessions, terminates membership,
              re-parents active direct reports, and recalculates 4-tier
              retention clocks for {selectedCase?.empLegalFullName}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <label
              htmlFor="ks-successor-emp"
              className="block text-xs font-semibold text-foreground"
            >
              Successor Manager{" "}
              {selectedCase && selectedCase.directReportCount > 0
                ? "(Required for Direct Reports)"
                : "(Optional)"}
            </label>
            <select
              id="ks-successor-emp"
              className={INPUT_CLASS}
              value={killSwitchSuccessor}
              onChange={(e) => setKillSwitchSuccessor(e.target.value)}
            >
              <option value="">Use case default / none</option>
              {activeSuccessors
                .filter((e) => e.empId !== selectedCase?.ofbEmpId)
                .map((emp) => (
                  <option key={emp.empId} value={emp.empId}>
                    {emp.empLegalFullName} ({emp.empCode})
                  </option>
                ))}
            </select>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setKillSwitchOpen(false)}
              className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void handleConfirmKillSwitch()}
              className="min-h-11 rounded-lg px-4 text-xs font-semibold"
            >
              Confirm Kill Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CoePdfPreviewDialog
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onError={(code, message) => onNotify({ tone: "error", code, message })}
      />
    </div>
  );
}
