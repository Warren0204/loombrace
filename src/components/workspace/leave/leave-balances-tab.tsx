"use client";

import * as React from "react";
import {
  Calculator,
  Coins,
  History,
  SlidersHorizontal,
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
import type { LeaveNoticePayload } from "@/components/workspace/leave/leave-admin-panel";
import type {
  AdjustLeaveBalancePayload,
  LeaveMutationResult,
} from "@/components/workspace/leave/use-leave-workspace";
import {
  computeYearEndCarryOverAndSilMonetization,
  formatLeaveDays,
} from "@/lib/workspace/leave-engine";
import type {
  LeaveBalanceDto,
  LeaveWorkspaceStateDto,
} from "@/modules/leave/service";

export interface LeaveBalancesTabProps {
  readonly state: LeaveWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onAdjust: (
    payload: AdjustLeaveBalancePayload
  ) => Promise<LeaveMutationResult>;
  readonly onNotify: (notice: LeaveNoticePayload) => void;
}

type HrActionMode =
  | "MANUAL_ADJUSTMENT"
  | "RUN_MONTHLY_ACCRUAL"
  | "RUN_ANNUAL_GRANT"
  | "RUN_YEAR_END_CLOSE";

const ACTION_MODE_LABELS: Record<HrActionMode, string> = {
  MANUAL_ADJUSTMENT: "Manual Balance Adjustment",
  RUN_MONTHLY_ACCRUAL: "Run Monthly Accrual",
  RUN_ANNUAL_GRANT: "Run Annual Grant",
  RUN_YEAR_END_CLOSE: "Year-End Carry-Over & PH SIL Monetization",
};

export function LeaveBalancesTab({
  state,
  loading,
  busy,
  onAdjust,
  onNotify,
}: LeaveBalancesTabProps) {
  const [ledgerBalance, setLedgerBalance] =
    React.useState<LeaveBalanceDto | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [mode, setMode] = React.useState<HrActionMode>("RUN_MONTHLY_ACCRUAL");
  const [selectedEmpId, setSelectedEmpId] = React.useState<string>("");
  const [selectedLvpId, setSelectedLvpId] = React.useState<string>("");
  const [deltaDaysInput, setDeltaDaysInput] = React.useState<string>("1.00");
  const [reasonCode, setReasonCode] = React.useState<string>("HR_CORRECTION");
  const [formError, setFormError] = React.useState<string | null>(null);

  const balances = React.useMemo(() => state?.balances ?? [], [state?.balances]);
  const employees = React.useMemo(
    () => state?.employees ?? [],
    [state?.employees]
  );
  const policies = React.useMemo(
    () => (state?.policies ?? []).filter((p) => p.lvpIsActive),
    [state?.policies]
  );
  const cycleYear = state?.cycleYear ?? 2026;

  const employeeItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of employees) {
      map[e.empId] = `${e.empLegalFullName} (${e.empCode} · ${e.empOuName})`;
    }
    return map;
  }, [employees]);

  const policyItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of policies) {
      map[p.lvpId] = `${p.lvpName} (${p.lvpCode})`;
    }
    return map;
  }, [policies]);

  const openActionDialog = (
    initialMode: HrActionMode,
    presetBalance?: LeaveBalanceDto
  ) => {
    setMode(initialMode);
    setSelectedEmpId(
      presetBalance?.lvbEmpId ??
        employees.find((e) => e.empId !== state?.actor.empId)?.empId ??
        employees[0]?.empId ??
        ""
    );
    setSelectedLvpId(
      presetBalance?.lvbLvpId ?? policies[0]?.lvpId ?? ""
    );
    setDeltaDaysInput("1.00");
    setReasonCode("HR_CORRECTION");
    setFormError(null);
    setDialogOpen(true);
  };

  const selectedBalanceForPreview = React.useMemo(
    () =>
      balances.find(
        (b) => b.lvbEmpId === selectedEmpId && b.lvbLvpId === selectedLvpId
      ) ?? null,
    [balances, selectedEmpId, selectedLvpId]
  );

  const yearEndPreview = React.useMemo(() => {
    if (mode !== "RUN_YEAR_END_CLOSE" || !selectedBalanceForPreview) {
      return null;
    }
    return computeYearEndCarryOverAndSilMonetization({
      policy: {
        maxCarryOverDays: selectedBalanceForPreview.lvpMaxCarryOverDays,
        isConvertibleToCash: selectedBalanceForPreview.lvpIsConvertibleToCash,
      },
      balance: {
        accruedDays: selectedBalanceForPreview.lvbAccruedDays,
        carriedOverDays: selectedBalanceForPreview.lvbCarriedOverDays,
        usedDays: selectedBalanceForPreview.lvbUsedDays,
        pendingDays: selectedBalanceForPreview.lvbPendingDays,
        monetizedDays: selectedBalanceForPreview.lvbMonetizedDays,
      },
    });
  }, [mode, selectedBalanceForPreview]);

  const ledgerForSelected = React.useMemo(() => {
    if (!ledgerBalance || !state) return [];
    return state.ledgerEntries.filter(
      (entry) => entry.lvlLvbId === ledgerBalance.lvbId
    );
  }, [ledgerBalance, state]);

  const handleSubmitAction = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    let payload: AdjustLeaveBalancePayload;
    if (mode === "MANUAL_ADJUSTMENT") {
      const parsedDelta = Number.parseFloat(deltaDaysInput);
      if (!selectedEmpId || !selectedLvpId) {
        setFormError("Select both an employee and a leave policy.");
        return;
      }
      if (!Number.isFinite(parsedDelta) || parsedDelta === 0) {
        setFormError("Enter a non-zero day adjustment (e.g., 1.00 or -0.50).");
        return;
      }
      payload = {
        action: "MANUAL_ADJUSTMENT",
        empId: selectedEmpId,
        lvpId: selectedLvpId,
        cycleYear,
        deltaDays: parsedDelta,
        reasonCode: reasonCode.trim().toUpperCase() || "HR_CORRECTION",
      };
    } else if (mode === "RUN_YEAR_END_CLOSE") {
      if (!selectedEmpId || !selectedLvpId) {
        setFormError("Select both an employee and a leave policy.");
        return;
      }
      payload = {
        action: "RUN_YEAR_END_CLOSE",
        cycleYear,
        empId: selectedEmpId,
        lvpId: selectedLvpId,
      };
    } else if (mode === "RUN_MONTHLY_ACCRUAL") {
      payload = {
        action: "RUN_MONTHLY_ACCRUAL",
        cycleYear,
        ...(selectedEmpId ? { empId: selectedEmpId } : {}),
        ...(selectedLvpId ? { lvpId: selectedLvpId } : {}),
      };
    } else {
      payload = {
        action: "RUN_ANNUAL_GRANT",
        cycleYear,
        ...(selectedEmpId ? { empId: selectedEmpId } : {}),
        ...(selectedLvpId ? { lvpId: selectedLvpId } : {}),
      };
    }

    const res = await onAdjust(payload);
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setDialogOpen(false);
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
      setFormError(res.message);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                Scoped Employee Leave Balances ({cycleYear})
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Exact cent-precision balance matrix with immutable ledger history
              and Philippine Labor Code Art. 95 SIL cash-conversion controls.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={busy || loading}
              onClick={() => openActionDialog("RUN_MONTHLY_ACCRUAL")}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <Calculator className="size-4" aria-hidden="true" />
              <span>Run Accrual / SIL Conversion</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Loading employee leave balances…
            </div>
          ) : balances.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              No leave balances initialized for {cycleYear} within your scope.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Policy</TableHead>
                  <TableHead className="text-right">Accrued</TableHead>
                  <TableHead className="text-right">Carry-Over</TableHead>
                  <TableHead className="text-right">Pending</TableHead>
                  <TableHead className="text-right">Used</TableHead>
                  <TableHead className="text-right">Monetized</TableHead>
                  <TableHead className="text-right">Available</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {balances.map((bal) => (
                  <TableRow key={bal.lvbId}>
                    <TableCell>
                      <div>
                        <p className="font-semibold text-foreground">
                          {bal.empLegalFullName}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {bal.empCode} · {bal.empOuName}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-foreground">
                          {bal.lvpName}
                        </span>
                        {bal.lvpIsConvertibleToCash && (
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-md border border-brand-teal/30 bg-brand-teal-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-foreground"
                          >
                            <Coins className="size-2.5" aria-hidden="true" />
                            <span>SIL Cash</span>
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatLeaveDays(bal.lvbAccruedDays)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatLeaveDays(bal.lvbCarriedOverDays)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-status-break-fg tabular-nums">
                      {formatLeaveDays(bal.lvbPendingDays)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatLeaveDays(bal.lvbUsedDays)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatLeaveDays(bal.lvbMonetizedDays)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-bold text-primary tabular-nums">
                      {formatLeaveDays(bal.availableDays)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setLedgerBalance(bal)}
                          className="h-9 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                        >
                          <History className="size-3.5" aria-hidden="true" />
                          <span>Ledger</span>
                        </Button>
                        {bal.lvbEmpId !== state?.actor.empId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              openActionDialog(
                                bal.lvpIsConvertibleToCash
                                  ? "RUN_YEAR_END_CLOSE"
                                  : "MANUAL_ADJUSTMENT",
                                bal
                              )
                            }
                            className="h-9 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                          >
                            <SlidersHorizontal
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>Adjust</span>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Immutable Ledger Slide-Over Sheet */}
      <Sheet
        open={ledgerBalance !== null}
        onOpenChange={(open) => {
          if (!open) setLedgerBalance(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg bg-card p-6 text-foreground"
        >
          {ledgerBalance && (
            <div className="flex h-full flex-col space-y-5">
              <SheetHeader className="border-b border-border pb-4">
                <SheetTitle className="font-heading text-lg font-semibold">
                  Append-Only Leave Ledger
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {ledgerBalance.empLegalFullName} ({ledgerBalance.empCode}) ·{" "}
                  {ledgerBalance.lvpName} ({ledgerBalance.lvbCycleYear})
                </SheetDescription>
              </SheetHeader>

              <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-surface-subtle p-3 text-center font-mono text-xs tabular-nums">
                <div>
                  <p className="text-[11px] text-muted-foreground">Available</p>
                  <p className="mt-0.5 font-bold text-primary">
                    {formatLeaveDays(ledgerBalance.availableDays)}d
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Pending</p>
                  <p className="mt-0.5 font-semibold text-status-break-fg">
                    {formatLeaveDays(ledgerBalance.lvbPendingDays)}d
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Used</p>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {formatLeaveDays(ledgerBalance.lvbUsedDays)}d
                  </p>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {ledgerForSelected.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    No ledger entries recorded for this balance row yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {ledgerForSelected.map((entry) => (
                      <li
                        key={entry.lvlId}
                        className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-mono font-semibold text-foreground">
                            {entry.lvlEntryType}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            {entry.lvlNotes}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {entry.lvlCreatedAt.slice(0, 19).replace("T", " ")} UTC
                          </p>
                        </div>
                        <span
                          className={
                            entry.lvlDeltaDays >= 0
                              ? "shrink-0 font-mono font-bold text-status-working-fg tabular-nums"
                              : "shrink-0 font-mono font-bold text-status-overbreak-fg tabular-nums"
                          }
                        >
                          {entry.lvlDeltaDays >= 0 ? "+" : ""}
                          {formatLeaveDays(entry.lvlDeltaDays)}d
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* HR Accrual / Adjustment / Year-End SIL Monetization Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleSubmitAction} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                Run Accrual, Adjustment, or PH SIL Cash Conversion
              </DialogTitle>
              <DialogDescription>
                Requires AAL2 MFA, authorized OU scope, and enforces
                Anti-Self-Approval. Every credit or monetization writes an
                immutable ledger entry.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <label
                htmlFor="hr-leave-adjust-mode"
                className="block text-xs font-semibold text-foreground"
              >
                Operation Mode
              </label>
              <Select
                items={ACTION_MODE_LABELS}
                value={mode}
                onValueChange={(val) => {
                  if (
                    val === "MANUAL_ADJUSTMENT" ||
                    val === "RUN_MONTHLY_ACCRUAL" ||
                    val === "RUN_ANNUAL_GRANT" ||
                    val === "RUN_YEAR_END_CLOSE"
                  ) {
                    setMode(val);
                    setFormError(null);
                  }
                }}
              >
                <SelectTrigger
                  id="hr-leave-adjust-mode"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue placeholder="Select operation" />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(ACTION_MODE_LABELS) as HrActionMode[]).map(
                    (key) => (
                      <SelectItem key={key} value={key}>
                        {ACTION_MODE_LABELS[key]}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="hr-leave-adjust-emp"
                className="block text-xs font-semibold text-foreground"
              >
                Target Employee
              </label>
              <Select
                items={employeeItems}
                value={selectedEmpId}
                onValueChange={(val) => {
                  if (val) setSelectedEmpId(val);
                }}
              >
                <SelectTrigger
                  id="hr-leave-adjust-emp"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue placeholder="Select employee" />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((emp) => (
                    <SelectItem key={emp.empId} value={emp.empId}>
                      {emp.empLegalFullName} ({emp.empCode} · {emp.empOuName})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="hr-leave-adjust-policy"
                className="block text-xs font-semibold text-foreground"
              >
                Leave Policy
              </label>
              <Select
                items={policyItems}
                value={selectedLvpId}
                onValueChange={(val) => {
                  if (val) setSelectedLvpId(val);
                }}
              >
                <SelectTrigger
                  id="hr-leave-adjust-policy"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue placeholder="Select leave policy" />
                </SelectTrigger>
                <SelectContent>
                  {policies.map((pol) => (
                    <SelectItem key={pol.lvpId} value={pol.lvpId}>
                      {pol.lvpName} ({pol.lvpCode})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {mode === "MANUAL_ADJUSTMENT" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="hr-leave-delta-days"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Delta Days (e.g., 1.00 or -0.50)
                  </label>
                  <Input
                    id="hr-leave-delta-days"
                    type="number"
                    step="0.5"
                    value={deltaDaysInput}
                    onChange={(e) => setDeltaDaysInput(e.target.value)}
                    className="min-h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="hr-leave-reason-code"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Operational Code (Non-PII)
                  </label>
                  <Input
                    id="hr-leave-reason-code"
                    type="text"
                    value={reasonCode}
                    onChange={(e) => setReasonCode(e.target.value)}
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>
            )}

            {yearEndPreview && (
              <div className="rounded-xl border border-border bg-surface-subtle p-3 text-xs">
                <p className="font-semibold text-foreground">
                  {cycleYear} Year-End Close Preview
                </p>
                <dl className="mt-2 grid grid-cols-3 gap-2 font-mono tabular-nums">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">
                      Carry-Over ({cycleYear + 1})
                    </dt>
                    <dd className="font-bold text-primary">
                      {yearEndPreview.carryOverDaysFixed}d
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">
                      SIL Cash-Convertible
                    </dt>
                    <dd className="font-bold text-status-working-fg">
                      {yearEndPreview.cashConvertibleDaysFixed}d
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">
                      Forfeited
                    </dt>
                    <dd className="font-semibold text-muted-foreground">
                      {yearEndPreview.forfeitedDaysFixed}d
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {formError && (
              <p
                role="alert"
                className="text-xs font-medium text-status-overbreak-fg"
              >
                {formError}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                className="min-h-11 rounded-lg border-border-strong px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Apply Balance Update
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
