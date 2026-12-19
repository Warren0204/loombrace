"use client";

import * as React from "react";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Lock,
  Plus,
  Trash2,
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
import type { PayrollNoticePayload } from "@/components/workspace/payroll/payroll-admin-panel";
import type {
  CreatePayrollAdjustmentPayload,
  CreatePayrollPeriodPayload,
  PayrollMutationResult,
} from "@/components/workspace/payroll/use-payroll-workspace";
import { cn } from "@/lib/utils";
import { fetchSameOriginPdfPreviewBlob } from "@/lib/workspace/live-api-client";
import {
  formatCentavos,
  type PayrollAdjustmentKind,
  type PayrollJurisdiction,
  type PayrollPayFrequency,
  type PayrollPeriodStatus,
  type PayrollStatutoryHalf,
} from "@/lib/workspace/payroll-engine";
import type {
  PayrollItemDto,
  PayrollPeriodDto,
  PayrollWorkspaceStateDto,
} from "@/modules/payroll/service";

const STATUS_BADGE_MAP: Record<
  PayrollPeriodStatus,
  { readonly label: string; readonly className: string }
> = {
  DRAFT: {
    label: "Draft",
    className: "border-border bg-surface-subtle text-foreground",
  },
  COMPUTED: {
    label: "Computed",
    className: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  },
  APPROVED: {
    label: "Approved",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
  },
  FINALIZED: {
    label: "Finalized",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
  },
};

const ADJUSTMENT_KIND_LABELS: Record<PayrollAdjustmentKind, string> = {
  TAXABLE_EARNING: "Taxable Earning",
  NON_TAXABLE_ALLOWANCE: "Non-Taxable Allowance",
  SIL_CASH_CONVERSION: "SIL Cash Conversion (Non-Taxable)",
  THIRTEENTH_MONTH_PAYOUT: "13th-Month Payout (PHP 90k Cap)",
  LOAN_DEDUCTION: "Loan Deduction",
  OTHER_DEDUCTION: "Other Deduction",
};

export interface PayrollRunsTabProps {
  readonly state: PayrollWorkspaceStateDto | null;
  readonly selectedPeriod: PayrollPeriodDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onSelectPeriod: (prpId: string) => void;
  readonly onCreatePeriod: (
    payload: CreatePayrollPeriodPayload
  ) => Promise<PayrollMutationResult>;
  readonly onAddAdjustment: (
    prpId: string,
    payload: CreatePayrollAdjustmentPayload
  ) => Promise<PayrollMutationResult>;
  readonly onDeleteAdjustment: (
    prpId: string,
    praId: string
  ) => Promise<PayrollMutationResult>;
  readonly onComputePeriod: (prpId: string) => Promise<PayrollMutationResult>;
  readonly onApprovePeriod: (prpId: string) => Promise<PayrollMutationResult>;
  readonly onFinalizePeriod: (
    prpId: string,
    confirmationChecked: boolean
  ) => Promise<PayrollMutationResult>;
  readonly onNotify: (notice: PayrollNoticePayload) => void;
}

export function PayrollRunsTab({
  state,
  selectedPeriod,
  loading,
  busy,
  onSelectPeriod,
  onCreatePeriod,
  onAddAdjustment,
  onDeleteAdjustment,
  onComputePeriod,
  onApprovePeriod,
  onFinalizePeriod,
  onNotify,
}: PayrollRunsTabProps) {
  const [createOpen, setCreateOpen] = React.useState(false);
  const [adjOpen, setAdjOpen] = React.useState(false);
  const [finalizeOpen, setFinalizeOpen] = React.useState(false);
  const [finalizeChecked, setFinalizeChecked] = React.useState(false);
  const [inspectedItem, setInspectedItem] =
    React.useState<PayrollItemDto | null>(null);

  // RAM-only PDF preview state inside the Item Inspector Sheet
  const [pdfBlobUrl, setPdfBlobUrl] = React.useState<string | null>(null);
  const [pdfBlob, setPdfBlob] = React.useState<Blob | null>(null);
  const [pdfFileName, setPdfFileName] = React.useState("payslip.pdf");
  const [pdfLoading, setPdfLoading] = React.useState(false);
  const [pdfError, setPdfError] = React.useState<string | null>(null);
  const pdfBlobRef = React.useRef<string | null>(null);

  const revokePdf = React.useCallback(() => {
    if (pdfBlobRef.current) {
      URL.revokeObjectURL(pdfBlobRef.current);
      pdfBlobRef.current = null;
    }
    setPdfBlobUrl(null);
    setPdfBlob(null);
    setPdfError(null);
  }, []);

  React.useEffect(() => {
    return () => {
      if (pdfBlobRef.current) {
        URL.revokeObjectURL(pdfBlobRef.current);
        pdfBlobRef.current = null;
      }
    };
  }, []);

  // Create Period Form State
  const [newCode, setNewCode] = React.useState("2026-04-B");
  const [newLabel, setNewLabel] = React.useState("April 2026 — 2nd Half Cutoff");
  const [newJurisdiction, setNewJurisdiction] =
    React.useState<PayrollJurisdiction>("PH");
  const [newFrequency, setNewFrequency] =
    React.useState<PayrollPayFrequency>("SEMI_MONTHLY");
  const [newHalf, setNewHalf] =
    React.useState<PayrollStatutoryHalf>("SECOND_HALF");
  const [newStart, setNewStart] = React.useState("2026-04-16");
  const [newEnd, setNewEnd] = React.useState("2026-04-30");
  const [newPayDate, setNewPayDate] = React.useState("2026-05-05");

  // Add Adjustment Form State
  const [adjEmpId, setAdjEmpId] = React.useState("");
  const [adjKind, setAdjKind] =
    React.useState<PayrollAdjustmentKind>("TAXABLE_EARNING");
  const [adjLabel, setAdjLabel] = React.useState("");
  const [adjAmountPhp, setAdjAmountPhp] = React.useState("1000.00");
  const [adjSourceRef, setAdjSourceRef] = React.useState("");

  const periodItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of state?.periods ?? []) {
      map[p.prpId] = `${p.prpCode} · ${p.prpLabel} (${p.prpStatus})`;
    }
    return map;
  }, [state?.periods]);

  const employeeSelectItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of state?.employees ?? []) {
      if (!emp.isSelf) {
        map[emp.empId] = `${emp.empCode} — ${emp.empLegalFullName}`;
      }
    }
    return map;
  }, [state?.employees]);

  const eligibleAdjEmployees = React.useMemo(
    () => (state?.employees ?? []).filter((e) => !e.isSelf),
    [state?.employees]
  );

  const canManagePeriods = state?.actor.canManagePeriods === true;
  const isFinalized = selectedPeriod?.prpStatus === "FINALIZED";

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCreatePeriod({
      prpCode: newCode.trim(),
      prpLabel: newLabel.trim(),
      jurisdiction: newJurisdiction,
      payFrequency: newFrequency,
      statutoryHalf: newFrequency === "MONTHLY" ? "FULL_MONTH" : newHalf,
      cutoffStartDate: newStart,
      cutoffEndDate: newEnd,
      payDate: newPayDate,
    });
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
    if (res.ok) setCreateOpen(false);
  };

  const handleAddAdjSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeriod) return;
    const parsedPhp = Number.parseFloat(adjAmountPhp);
    const amountCentavos = Number.isFinite(parsedPhp)
      ? Math.round(parsedPhp * 100)
      : 0;
    const targetEmpId = adjEmpId || eligibleAdjEmployees[0]?.empId || "";
    const res = await onAddAdjustment(selectedPeriod.prpId, {
      empId: targetEmpId,
      kind: adjKind,
      label: adjLabel.trim(),
      amountCentavos,
      sourceRef: adjSourceRef.trim() || null,
    });
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
    if (res.ok) {
      setAdjOpen(false);
      setAdjLabel("");
      setAdjSourceRef("");
    }
  };

  const handleLoadItemPdf = async (item: PayrollItemDto) => {
    revokePdf();
    setPdfLoading(true);
    const res = await fetchSameOriginPdfPreviewBlob(
      `/api/workspace/payroll/payslips/${encodeURIComponent(item.priId)}/preview`
    );
    setPdfLoading(false);
    if (res.ok) {
      pdfBlobRef.current = res.blobUrl;
      setPdfBlobUrl(res.blobUrl);
      setPdfBlob(res.blob);
      setPdfFileName(res.fileName);
    } else {
      setPdfError(res.message);
    }
  };

  const handleDownloadPdf = () => {
    if (!pdfBlob) return;
    const url = URL.createObjectURL(pdfBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = pdfFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const totals = state?.scopedTotals ?? {
    employeeCount: 0,
    totalGrossCentavos: 0,
    totalDeductionsCentavos: 0,
    totalNetCentavos: 0,
  };

  return (
    <div className="space-y-6">
      {/* Period Selector & Lifecycle Actions */}
      <Card className="border-border bg-card">
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <label
                htmlFor="payroll-period-select"
                className="block text-xs font-semibold text-foreground"
              >
                Active Payroll Period
              </label>
              <Select
                items={periodItems}
                value={selectedPeriod?.prpId ?? ""}
                onValueChange={(value) => {
                  if (value) onSelectPeriod(value);
                }}
              >
                <SelectTrigger
                  id="payroll-period-select"
                  className="min-h-11 w-full max-w-xl scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm"
                >
                  <SelectValue placeholder="Select a payroll period" />
                </SelectTrigger>
                <SelectContent>
                  {(state?.periods ?? []).map((p) => (
                    <SelectItem key={p.prpId} value={p.prpId}>
                      {p.prpCode} · {p.prpLabel} ({p.prpStatus})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedPeriod && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                      STATUS_BADGE_MAP[selectedPeriod.prpStatus].className
                    )}
                  >
                    {STATUS_BADGE_MAP[selectedPeriod.prpStatus].label}
                  </Badge>
                  <span className="font-mono">
                    {selectedPeriod.prpCutoffStartDate} to{" "}
                    {selectedPeriod.prpCutoffEndDate}
                  </span>
                  <span>·</span>
                  <span>
                    Pay Date:{" "}
                    <strong className="font-mono text-foreground">
                      {selectedPeriod.prpPayDate}
                    </strong>
                  </span>
                  <span>·</span>
                  <span className="font-mono">
                    {selectedPeriod.prpStatutoryHalf}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManagePeriods && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(true)}
                  disabled={busy}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Create Period</span>
                </Button>
              )}

              {selectedPeriod && !isFinalized && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (!adjEmpId && eligibleAdjEmployees[0]) {
                      setAdjEmpId(eligibleAdjEmployees[0].empId);
                    }
                    setAdjOpen(true);
                  }}
                  disabled={busy || eligibleAdjEmployees.length === 0}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>Add Adjustment</span>
                </Button>
              )}

              {canManagePeriods && selectedPeriod && !isFinalized && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    const res = await onComputePeriod(selectedPeriod.prpId);
                    onNotify({
                      tone: res.ok ? "success" : "error",
                      code: res.code,
                      message: res.message,
                    });
                  }}
                  disabled={busy}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-primary/40 bg-primary-subtle px-4 text-xs font-semibold text-primary hover:bg-primary-subtle/80"
                >
                  <Calculator className="size-4" aria-hidden="true" />
                  <span>Compute Run</span>
                </Button>
              )}

              {canManagePeriods &&
                selectedPeriod?.prpStatus === "COMPUTED" && (
                  <Button
                    type="button"
                    onClick={async () => {
                      const res = await onApprovePeriod(selectedPeriod.prpId);
                      onNotify({
                        tone: res.ok ? "success" : "error",
                        code: res.code,
                        message: res.message,
                      });
                    }}
                    disabled={busy}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    <span>Approve Run</span>
                  </Button>
                )}

              {canManagePeriods &&
                selectedPeriod?.prpStatus === "APPROVED" && (
                  <Button
                    type="button"
                    onClick={() => {
                      setFinalizeChecked(false);
                      setFinalizeOpen(true);
                    }}
                    disabled={busy}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    <Lock className="size-4" aria-hidden="true" />
                    <span>Finalize &amp; Publish Payslips</span>
                  </Button>
                )}
            </div>
          </div>
        </CardHeader>

        {/* Woven 4-KPI Architectural Strip */}
        <CardContent className="p-0">
          <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="space-y-1 p-5">
              <p className="text-xs font-medium text-muted-foreground">
                Headcount (In Scope)
              </p>
              <p className="font-mono text-2xl font-semibold text-foreground tabular-nums">
                {totals.employeeCount}
              </p>
            </div>
            <div className="space-y-1 p-5">
              <p className="text-xs font-medium text-muted-foreground">
                Total Gross Pay
              </p>
              <p className="font-mono text-2xl font-semibold text-foreground tabular-nums">
                {formatCentavos(totals.totalGrossCentavos)}
              </p>
            </div>
            <div className="space-y-1 p-5">
              <p className="text-xs font-medium text-muted-foreground">
                Statutory, Tax &amp; Deductions
              </p>
              <p className="font-mono text-2xl font-semibold text-foreground tabular-nums">
                {formatCentavos(totals.totalDeductionsCentavos)}
              </p>
            </div>
            <div className="space-y-1 p-5">
              <p className="text-xs font-medium text-muted-foreground">
                Total Net Pay
              </p>
              <p className="font-mono text-2xl font-semibold text-primary tabular-nums">
                {formatCentavos(totals.totalNetCentavos)}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Scoped HRBP Org-Wide Control Notice */}
      {!canManagePeriods && (
        <div
          role="note"
          className="rounded-xl border border-border bg-surface-subtle px-4 py-3 text-xs leading-relaxed text-muted-foreground"
        >
          <strong className="font-mono text-foreground">
            403_GLOBAL_PAYROLL_ADMIN_REQUIRED
          </strong>{" "}
          · Your account is scoped strictly to{" "}
          <strong className="text-foreground">
            {state?.actor.primaryOuName ?? "assigned OU"}
          </strong>{" "}
          ({state?.actor.primaryOuPath}). You may review register figures and
          manage OU adjustments. Creating, computing, approving, and finalizing
          org-wide payroll periods require Global People Admin or Organization
          Owner access.
        </div>
      )}

      {/* Payroll Item Register Table */}
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold text-foreground">
              Payroll Item Register
            </h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Exact centavo breakdown per employee in your authorized scope. Paid
            short breaks are strictly non-deductible under Labor Code Art. 85.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow className="hover:bg-surface-subtle">
                  <TableHead className="px-4 text-xs font-semibold">
                    Employee
                  </TableHead>
                  <TableHead className="px-4 text-xs font-semibold">
                    Unit
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Gross Pay
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    SSS / PhilH / HDMF
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Withholding Tax
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Net Pay
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && (state?.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="px-4 py-8 text-center text-xs text-muted-foreground"
                    >
                      Loading payroll register…
                    </TableCell>
                  </TableRow>
                ) : (state?.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="px-4 py-8 text-center text-xs text-muted-foreground"
                    >
                      No computed items in this period yet. Run Compute Run to
                      calculate statutory contributions and net pay.
                    </TableCell>
                  </TableRow>
                ) : (
                  (state?.items ?? []).map((item) => {
                    const statutorySum =
                      item.priSssEeCentavos +
                      item.priSssWispEeCentavos +
                      item.priPhilhealthEeCentavos +
                      item.priPagibigEeCentavos;
                    return (
                      <TableRow
                        key={item.priId}
                        className="h-[52px] hover:bg-surface-subtle"
                      >
                        <TableCell className="px-4">
                          <div className="font-medium text-foreground">
                            {item.empLegalFullName}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {item.empCode}
                            {item.hasDeductionCapWarning && (
                              <span className="ml-2 inline-flex items-center gap-1 rounded border border-status-overbreak-border bg-status-overbreak-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-overbreak-fg">
                                <AlertTriangle
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                Cap Warning
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="px-4 text-xs text-muted-foreground">
                          {item.empOuName}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-foreground">
                          {formatCentavos(
                            item.priGrossPayCentavos,
                            item.priCurrency
                          )}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatCentavos(statutorySum, item.priCurrency)}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatCentavos(
                            item.priWithholdingTaxCentavos,
                            item.priCurrency
                          )}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-primary">
                          {formatCentavos(
                            item.priNetPayCentavos,
                            item.priCurrency
                          )}
                        </TableCell>
                        <TableCell className="px-4 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              revokePdf();
                              setInspectedItem(item);
                            }}
                            className="h-9 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Eye className="size-3.5" aria-hidden="true" />
                            <span>Inspect</span>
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

      {/* Period Adjustments List */}
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold text-foreground">
              Period Adjustments ({state?.adjustments.length ?? 0})
            </h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Taxable earnings, non-taxable allowances, SIL cash conversions,
            13th-month payouts (PHP 90,000 annual exemption cap), and voluntary
            loan deductions.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {(state?.adjustments ?? []).length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-muted-foreground">
              No adjustments recorded for this payroll period.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-surface-subtle">
                  <TableRow className="hover:bg-surface-subtle">
                    <TableHead className="px-4 text-xs font-semibold">
                      Employee
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Type
                    </TableHead>
                    <TableHead className="px-4 text-xs font-semibold">
                      Label
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Amount
                    </TableHead>
                    <TableHead className="px-4 text-right text-xs font-semibold">
                      Action
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(state?.adjustments ?? []).map((adj) => (
                    <TableRow
                      key={adj.praId}
                      className="h-[52px] hover:bg-surface-subtle"
                    >
                      <TableCell className="px-4 text-xs font-medium text-foreground">
                        {adj.empLegalFullName}{" "}
                        <span className="font-mono text-muted-foreground">
                          ({adj.empCode})
                        </span>
                      </TableCell>
                      <TableCell className="px-4 text-xs text-muted-foreground">
                        {ADJUSTMENT_KIND_LABELS[adj.praKind]}
                      </TableCell>
                      <TableCell className="px-4 text-xs text-foreground">
                        {adj.praLabel}
                      </TableCell>
                      <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-foreground">
                        {formatCentavos(adj.praAmountCentavos)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        {!isFinalized && !adj.isSelf ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={async () => {
                              if (!selectedPeriod) return;
                              const res = await onDeleteAdjustment(
                                selectedPeriod.prpId,
                                adj.praId
                              );
                              onNotify({
                                tone: res.ok ? "success" : "error",
                                code: res.code,
                                message: res.message,
                              });
                            }}
                            className="h-9 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </Button>
                        ) : (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {isFinalized ? "Locked" : "Self-Blocked"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Itemized Breakdown & Frozen Payslip Inspector Sheet */}
      <Sheet
        open={inspectedItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            revokePdf();
            setInspectedItem(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-xl overflow-y-auto bg-card p-6 text-foreground sm:max-w-xl"
        >
          {inspectedItem && (
            <div className="space-y-5">
              <SheetHeader className="space-y-1 pr-8">
                <SheetTitle className="font-heading text-lg font-semibold text-foreground">
                  {inspectedItem.empLegalFullName} ({inspectedItem.empCode})
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {inspectedItem.empOuName} ·{" "}
                  {selectedPeriod?.prpCode ?? "Period"} ·{" "}
                  {inspectedItem.priIsFinalized ? "Finalized" : "Draft / Unsealed"}
                </SheetDescription>
              </SheetHeader>

              <div className="divide-y divide-border rounded-xl border border-border bg-card text-xs">
                {[
                  [
                    "Period Basic Pay",
                    formatCentavos(
                      inspectedItem.priPeriodBasicCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    `Unpaid LWOP (${(inspectedItem.priUnpaidLwopDaysX100 / 100).toFixed(2)} day)`,
                    `-${formatCentavos(inspectedItem.priLwopDeductionCentavos, inspectedItem.priCurrency)}`,
                  ],
                  [
                    `Tardiness (${inspectedItem.priLateMins} mins)`,
                    `-${formatCentavos(inspectedItem.priLateDeductionCentavos, inspectedItem.priCurrency)}`,
                  ],
                  [
                    `NSD (${inspectedItem.priNsdMins} mins @ 10%)`,
                    formatCentavos(
                      inspectedItem.priNsdPayCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "De Minimis (Non-Taxable)",
                    formatCentavos(
                      inspectedItem.priDeMinimisCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Taxable Allowance",
                    formatCentavos(
                      inspectedItem.priTaxableAllowanceCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Taxable Adjustments",
                    formatCentavos(
                      inspectedItem.priAdjustmentsTaxableCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Non-Taxable / SIL Cash Conversion",
                    formatCentavos(
                      inspectedItem.priAdjustmentsNontaxableCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Gross Pay",
                    formatCentavos(
                      inspectedItem.priGrossPayCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "SSS Regular (EE 5%)",
                    formatCentavos(
                      inspectedItem.priSssEeCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "SSS WISP / MPF (EE 5%)",
                    formatCentavos(
                      inspectedItem.priSssWispEeCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "PhilHealth (EE 2.5%)",
                    formatCentavos(
                      inspectedItem.priPhilhealthEeCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Pag-IBIG / HDMF (EE)",
                    formatCentavos(
                      inspectedItem.priPagibigEeCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "BIR TRAIN Withholding Tax",
                    formatCentavos(
                      inspectedItem.priWithholdingTaxCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Loan / Other Deductions",
                    formatCentavos(
                      inspectedItem.priAdjustmentsDeductionCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "13th-Month Accrual (PD 851)",
                    formatCentavos(
                      inspectedItem.priThirteenthMonthAccrualCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                  [
                    "Net Pay",
                    formatCentavos(
                      inspectedItem.priNetPayCentavos,
                      inspectedItem.priCurrency
                    ),
                  ],
                ].map(([label, val]) => (
                  <div
                    key={label}
                    className={cn(
                      "flex items-center justify-between px-4 py-2.5",
                      label === "Net Pay" || label === "Gross Pay"
                        ? "bg-surface-subtle font-semibold text-foreground"
                        : ""
                    )}
                  >
                    <span>{label}</span>
                    <span className="font-mono tabular-nums">{val}</span>
                  </div>
                ))}
              </div>

              {inspectedItem.priIsFinalized && inspectedItem.priPayslipDocId && (
                <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-foreground">
                        Immutable R2 Payslip PDF (TAX_BIR_5Y)
                      </p>
                      <p className="font-mono text-[10px] text-muted-foreground">
                        SHA-256:{" "}
                        {inspectedItem.priPayslipSha256?.slice(0, 20) ?? "—"}…
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleLoadItemPdf(inspectedItem)}
                      disabled={pdfLoading}
                      className="min-h-11 gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                    >
                      <FileText className="size-4" aria-hidden="true" />
                      <span>
                        {pdfLoading ? "Loading PDF…" : "Preview Payslip PDF"}
                      </span>
                    </Button>
                  </div>

                  {pdfError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg px-3 py-2 text-xs text-status-overbreak-fg"
                    >
                      {pdfError}
                    </p>
                  )}

                  {pdfBlobUrl && (
                    <div className="space-y-2">
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleDownloadPdf}
                          className="min-h-11 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold"
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          <span>Download PDF</span>
                        </Button>
                      </div>
                      <iframe
                        src={pdfBlobUrl}
                        title={`Payslip PDF for ${inspectedItem.empLegalFullName}`}
                        className="h-[420px] w-full rounded-lg border border-border bg-card"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Create Payroll Period Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Create Draft Payroll Period
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Define cutoff window, statutory half allocation, and pay date.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-code"
                  className="block text-xs font-semibold text-foreground"
                >
                  Period Code
                </label>
                <Input
                  id="prp-code"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  required
                  className="min-h-11 font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-jurisdiction"
                  className="block text-xs font-semibold text-foreground"
                >
                  Jurisdiction
                </label>
                <Select
                  items={{ PH: "PH (SSS/PhilH/Pag-IBIG/BIR)", GLOBAL: "GLOBAL" }}
                  value={newJurisdiction}
                  onValueChange={(val) => {
                    if (val === "PH" || val === "GLOBAL") {
                      setNewJurisdiction(val);
                    }
                  }}
                >
                  <SelectTrigger
                    id="prp-jurisdiction"
                    className="min-h-11 w-full rounded-lg border-input bg-card"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PH">
                      PH (SSS/PhilH/Pag-IBIG/BIR)
                    </SelectItem>
                    <SelectItem value="GLOBAL">GLOBAL</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="prp-label"
                className="block text-xs font-semibold text-foreground"
              >
                Display Label
              </label>
              <Input
                id="prp-label"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                required
                className="min-h-11"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-frequency"
                  className="block text-xs font-semibold text-foreground"
                >
                  Pay Frequency
                </label>
                <Select
                  items={{ SEMI_MONTHLY: "Semi-Monthly", MONTHLY: "Monthly" }}
                  value={newFrequency}
                  onValueChange={(val) => {
                    if (val === "SEMI_MONTHLY" || val === "MONTHLY") {
                      setNewFrequency(val);
                      setNewHalf(
                        val === "MONTHLY" ? "FULL_MONTH" : "FIRST_HALF"
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    id="prp-frequency"
                    className="min-h-11 w-full rounded-lg border-input bg-card"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="SEMI_MONTHLY">Semi-Monthly</SelectItem>
                    <SelectItem value="MONTHLY">Monthly</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-half"
                  className="block text-xs font-semibold text-foreground"
                >
                  Statutory Allocation
                </label>
                <Select
                  items={{
                    FIRST_HALF: "1st Half (50%)",
                    SECOND_HALF: "2nd Half (50% + remainder)",
                    FULL_MONTH: "Full Month (100%)",
                  }}
                  value={newFrequency === "MONTHLY" ? "FULL_MONTH" : newHalf}
                  onValueChange={(val) => {
                    if (
                      val === "FIRST_HALF" ||
                      val === "SECOND_HALF" ||
                      val === "FULL_MONTH"
                    ) {
                      setNewHalf(val);
                    }
                  }}
                >
                  <SelectTrigger
                    id="prp-half"
                    className="min-h-11 w-full rounded-lg border-input bg-card"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {newFrequency === "MONTHLY" ? (
                      <SelectItem value="FULL_MONTH">
                        Full Month (100%)
                      </SelectItem>
                    ) : (
                      <>
                        <SelectItem value="FIRST_HALF">
                          1st Half (50%)
                        </SelectItem>
                        <SelectItem value="SECOND_HALF">
                          2nd Half (50% + remainder)
                        </SelectItem>
                      </>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-start"
                  className="block text-xs font-semibold text-foreground"
                >
                  Cutoff Start
                </label>
                <Input
                  id="prp-start"
                  type="date"
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  required
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-end"
                  className="block text-xs font-semibold text-foreground"
                >
                  Cutoff End
                </label>
                <Input
                  id="prp-end"
                  type="date"
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  required
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="prp-pay-date"
                  className="block text-xs font-semibold text-foreground"
                >
                  Pay Date
                </label>
                <Input
                  id="prp-pay-date"
                  type="date"
                  value={newPayDate}
                  onChange={(e) => setNewPayDate(e.target.value)}
                  required
                  className="min-h-11"
                />
              </div>
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Create Draft Period
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Adjustment Dialog */}
      <Dialog open={adjOpen} onOpenChange={setAdjOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Add Payroll Adjustment
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Self-adjustments are blocked under segregation-of-duties rules.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddAdjSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="pra-emp"
                className="block text-xs font-semibold text-foreground"
              >
                Employee
              </label>
              <Select
                items={employeeSelectItems}
                value={adjEmpId || eligibleAdjEmployees[0]?.empId || ""}
                onValueChange={(val) => {
                  if (val) setAdjEmpId(val);
                }}
              >
                <SelectTrigger
                  id="pra-emp"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue placeholder="Select employee" />
                </SelectTrigger>
                <SelectContent>
                  {eligibleAdjEmployees.map((emp) => (
                    <SelectItem key={emp.empId} value={emp.empId}>
                      {emp.empCode} — {emp.empLegalFullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pra-kind"
                className="block text-xs font-semibold text-foreground"
              >
                Adjustment Type
              </label>
              <Select
                items={ADJUSTMENT_KIND_LABELS}
                value={adjKind}
                onValueChange={(val) => {
                  if (val && val in ADJUSTMENT_KIND_LABELS) {
                    setAdjKind(val as PayrollAdjustmentKind);
                  }
                }}
              >
                <SelectTrigger
                  id="pra-kind"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(
                    Object.keys(
                      ADJUSTMENT_KIND_LABELS
                    ) as PayrollAdjustmentKind[]
                  ).map((k) => (
                    <SelectItem key={k} value={k}>
                      {ADJUSTMENT_KIND_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="pra-label"
                  className="block text-xs font-semibold text-foreground"
                >
                  Description
                </label>
                <Input
                  id="pra-label"
                  value={adjLabel}
                  onChange={(e) => setAdjLabel(e.target.value)}
                  placeholder="e.g., Holiday Premium"
                  required
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="pra-amount"
                  className="block text-xs font-semibold text-foreground"
                >
                  Amount (PHP)
                </label>
                <Input
                  id="pra-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={adjAmountPhp}
                  onChange={(e) => setAdjAmountPhp(e.target.value)}
                  required
                  className="min-h-11 font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pra-ref"
                className="block text-xs font-semibold text-foreground"
              >
                Source Reference (Optional)
              </label>
              <Input
                id="pra-ref"
                value={adjSourceRef}
                onChange={(e) => setAdjSourceRef(e.target.value)}
                placeholder="e.g., SIL-2026-001"
                className="min-h-11 font-mono"
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAdjOpen(false)}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Save Adjustment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Finalize & Publish Payslips Dialog (strictly unchecked confirmation default) */}
      <Dialog open={finalizeOpen} onOpenChange={setFinalizeOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Finalize &amp; Publish Frozen Payslips
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              Finalizing seals all payroll items immutably inside PostgreSQL,
              generates tamper-evident PDF payslips in private storage under
              5-year BIR tax retention, and notifies employees without including
              salary figures in email.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-surface-subtle p-3.5 text-xs">
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Period</span>
                <span className="font-mono font-semibold text-foreground">
                  {selectedPeriod?.prpCode}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted-foreground">Total Net Pay</span>
                <span className="font-mono font-semibold text-primary tabular-nums">
                  {formatCentavos(selectedPeriod?.prpTotalNetCentavos ?? 0)}
                </span>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
              <Checkbox
                id="finalize-confirm-checkbox"
                checked={finalizeChecked}
                onCheckedChange={(checked) =>
                  setFinalizeChecked(checked === true)
                }
                className="mt-0.5"
              />
              <label
                htmlFor="finalize-confirm-checkbox"
                className="cursor-pointer text-xs leading-relaxed text-foreground"
              >
                I confirm that gross earnings, statutory contributions, BIR
                TRAIN withholding tax, and net pay figures are accurate and
                understand that finalized payroll items and published PDF
                payslips cannot be modified or deleted.
              </label>
            </div>
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFinalizeOpen(false)}
              className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy || !finalizeChecked || !selectedPeriod}
              onClick={async () => {
                if (!selectedPeriod) return;
                const res = await onFinalizePeriod(
                  selectedPeriod.prpId,
                  finalizeChecked
                );
                onNotify({
                  tone: res.ok ? "success" : "error",
                  code: res.code,
                  message: res.message,
                });
                if (res.ok) {
                  setFinalizeOpen(false);
                  setFinalizeChecked(false);
                }
              }}
              className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              Confirm &amp; Finalize Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
