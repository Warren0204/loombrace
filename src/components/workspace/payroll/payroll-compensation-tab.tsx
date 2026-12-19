"use client";

import * as React from "react";
import { Lock, Pencil } from "lucide-react";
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
  PayrollMutationResult,
  UpsertCompensationPayload,
} from "@/components/workspace/payroll/use-payroll-workspace";
import {
  formatCentavos,
  type PayrollPayFrequency,
} from "@/lib/workspace/payroll-engine";
import type {
  EmployeeCompensationDto,
  PayrollEmployeeSummaryDto,
  PayrollWorkspaceStateDto,
} from "@/modules/payroll/service";

export interface PayrollCompensationTabProps {
  readonly state: PayrollWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onUpsertCompensation: (
    empId: string,
    payload: UpsertCompensationPayload
  ) => Promise<PayrollMutationResult>;
  readonly onNotify: (notice: PayrollNoticePayload) => void;
}

export function PayrollCompensationTab({
  state,
  loading,
  busy,
  onUpsertCompensation,
  onNotify,
}: PayrollCompensationTabProps) {
  const [editingEmp, setEditingEmp] =
    React.useState<PayrollEmployeeSummaryDto | null>(null);
  const [currency, setCurrency] = React.useState<"PHP" | "USD">("PHP");
  const [payFrequency, setPayFrequency] =
    React.useState<PayrollPayFrequency>("SEMI_MONTHLY");
  const [monthlyBasicPhp, setMonthlyBasicPhp] = React.useState("0.00");
  const [deMinimisPhp, setDeMinimisPhp] = React.useState("0.00");
  const [taxableAllowPhp, setTaxableAllowPhp] = React.useState("0.00");
  const [workDaysPerYear, setWorkDaysPerYear] = React.useState<261 | 313>(261);
  const [isMwe, setIsMwe] = React.useState(false);
  const [sssExempt, setSssExempt] = React.useState(false);
  const [philhealthExempt, setPhilhealthExempt] = React.useState(false);
  const [pagibigExempt, setPagibigExempt] = React.useState(false);
  const [bankName, setBankName] = React.useState("");
  const [bankNumber, setBankNumber] = React.useState("");
  const [effectiveFrom, setEffectiveFrom] = React.useState("2026-04-01");

  const compByEmpId = React.useMemo(() => {
    const map = new Map<string, EmployeeCompensationDto>();
    for (const c of state?.compensation ?? []) {
      map.set(c.cmpEmpId, c);
    }
    return map;
  }, [state?.compensation]);

  const openEditor = (emp: PayrollEmployeeSummaryDto) => {
    const existing = compByEmpId.get(emp.empId);
    setEditingEmp(emp);
    setCurrency(existing?.cmpCurrency === "USD" ? "USD" : "PHP");
    setPayFrequency(existing?.cmpPayFrequency ?? "SEMI_MONTHLY");
    setMonthlyBasicPhp(
      existing ? (existing.cmpMonthlyBasicCentavos / 100).toFixed(2) : "25000.00"
    );
    setDeMinimisPhp(
      existing ? (existing.cmpDeMinimisMonthlyCentavos / 100).toFixed(2) : "0.00"
    );
    setTaxableAllowPhp(
      existing
        ? (existing.cmpTaxableAllowanceMonthlyCentavos / 100).toFixed(2)
        : "0.00"
    );
    setWorkDaysPerYear(existing?.cmpWorkDaysPerYear ?? 261);
    setIsMwe(existing?.cmpIsMwe ?? false);
    setSssExempt(existing?.cmpSssExempt ?? false);
    setPhilhealthExempt(existing?.cmpPhilhealthExempt ?? false);
    setPagibigExempt(existing?.cmpPagibigExempt ?? false);
    setBankName(existing?.cmpBankName ?? "");
    // Never prefill raw account number (strictly masked in list DTOs)
    setBankNumber("");
    setEffectiveFrom(existing?.cmpEffectiveFrom ?? "2026-04-01");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    const toCentavos = (val: string) => {
      const n = Number.parseFloat(val);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
    };

    const res = await onUpsertCompensation(editingEmp.empId, {
      currency,
      payFrequency,
      monthlyBasicCentavos: toCentavos(monthlyBasicPhp),
      deMinimisMonthlyCentavos: toCentavos(deMinimisPhp),
      taxableAllowanceMonthlyCentavos: toCentavos(taxableAllowPhp),
      workDaysPerYear,
      isMwe,
      sssExempt,
      philhealthExempt,
      pagibigExempt,
      bankName: bankName.trim() || null,
      // Only send bankAccountNumber when the admin explicitly enters a new value
      ...(bankNumber.trim().length > 0
        ? { bankAccountNumber: bankNumber.trim() }
        : {}),
      effectiveFrom,
    });

    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.code,
      message: res.message,
    });
    if (res.ok) setEditingEmp(null);
  };

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>
            <h2 className="text-base font-semibold text-foreground">
              Scoped Compensation &amp; YTD 13th-Month Ledger ({state?.year ?? 2026})
            </h2>
          </CardTitle>
          <CardDescription className="text-xs text-muted-foreground">
            Full bank account numbers are never returned in list responses and
            are restricted strictly to AAL2 global bank disbursement CSV
            exports. Self-edits are blocked under anti-self-approval rules.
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
                    Monthly Basic
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    De Minimis / Allow
                  </TableHead>
                  <TableHead className="px-4 text-xs font-semibold">
                    Bank (Masked)
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    YTD 13th-Month
                  </TableHead>
                  <TableHead className="px-4 text-right text-xs font-semibold">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && (state?.employees ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="px-4 py-8 text-center text-xs text-muted-foreground"
                    >
                      Loading compensation ledger…
                    </TableCell>
                  </TableRow>
                ) : (state?.employees ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="px-4 py-8 text-center text-xs text-muted-foreground"
                    >
                      No active employees found in your authorized scope.
                    </TableCell>
                  </TableRow>
                ) : (
                  (state?.employees ?? []).map((emp) => {
                    const comp = compByEmpId.get(emp.empId);
                    return (
                      <TableRow
                        key={emp.empId}
                        className="h-[52px] hover:bg-surface-subtle"
                      >
                        <TableCell className="px-4">
                          <div className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                            <span>{emp.empLegalFullName}</span>
                            {comp?.cmpIsMwe && (
                              <Badge
                                variant="secondary"
                                className="rounded-md border border-brand-teal/30 bg-brand-teal-subtle px-1.5 py-0 font-mono text-[10px] font-semibold text-accent-foreground"
                              >
                                MWE
                              </Badge>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {emp.empCode} · {comp?.cmpPayFrequency ?? "UNSET"}
                          </div>
                        </TableCell>
                        <TableCell className="px-4 text-xs text-muted-foreground">
                          {emp.empOuName}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs font-semibold tabular-nums text-foreground">
                          {comp
                            ? formatCentavos(
                                comp.cmpMonthlyBasicCentavos,
                                comp.cmpCurrency
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {comp
                            ? `${formatCentavos(comp.cmpDeMinimisMonthlyCentavos, comp.cmpCurrency)} / ${formatCentavos(comp.cmpTaxableAllowanceMonthlyCentavos, comp.cmpCurrency)}`
                            : "—"}
                        </TableCell>
                        <TableCell className="px-4 font-mono text-xs text-muted-foreground">
                          {comp?.cmpBankAccountMasked ? (
                            <span>
                              {comp.cmpBankName ? `${comp.cmpBankName} ` : ""}
                              <strong className="text-foreground">
                                {comp.cmpBankAccountMasked}
                              </strong>
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="px-4 text-right font-mono text-xs tabular-nums text-primary">
                          {comp
                            ? formatCentavos(
                                comp.ytdThirteenthMonthAccrualCentavos,
                                comp.cmpCurrency
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="px-4 text-right">
                          {emp.isSelf ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-subtle px-2.5 py-1 font-mono text-[11px] font-medium text-muted-foreground">
                              <Lock className="size-3" aria-hidden="true" />
                              Self-Edit Blocked
                            </span>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditor(emp)}
                              className="h-9 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                              <span>{comp ? "Edit" : "Configure"}</span>
                            </Button>
                          )}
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
        open={editingEmp !== null}
        onOpenChange={(open) => {
          if (!open) setEditingEmp(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-6 text-foreground sm:max-w-lg"
        >
          {editingEmp && (
            <form onSubmit={handleSave} className="space-y-4">
              <SheetHeader className="space-y-1 pr-8">
                <SheetTitle className="font-heading text-lg font-semibold">
                  Edit Compensation — {editingEmp.empLegalFullName}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {editingEmp.empCode} · {editingEmp.empOuName}. Saves a new
                  versioned record without overwriting prior payroll snapshots.
                </SheetDescription>
              </SheetHeader>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-currency"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Currency
                  </label>
                  <Select
                    items={{ PHP: "PHP", USD: "USD" }}
                    value={currency}
                    onValueChange={(val) => {
                      if (val === "PHP" || val === "USD") setCurrency(val);
                    }}
                  >
                    <SelectTrigger
                      id="cmp-currency"
                      className="min-h-11 w-full rounded-lg border-input bg-card"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PHP">PHP</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-freq"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Pay Frequency
                  </label>
                  <Select
                    items={{ SEMI_MONTHLY: "Semi-Monthly", MONTHLY: "Monthly" }}
                    value={payFrequency}
                    onValueChange={(val) => {
                      if (val === "SEMI_MONTHLY" || val === "MONTHLY") {
                        setPayFrequency(val);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="cmp-freq"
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
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="cmp-basic"
                  className="block text-xs font-semibold text-foreground"
                >
                  Monthly Basic Salary ({currency})
                </label>
                <Input
                  id="cmp-basic"
                  type="number"
                  step="0.01"
                  min="0"
                  value={monthlyBasicPhp}
                  onChange={(e) => setMonthlyBasicPhp(e.target.value)}
                  required
                  className="min-h-11 font-mono"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-deminimis"
                    className="block text-xs font-semibold text-foreground"
                  >
                    De Minimis / Month
                  </label>
                  <Input
                    id="cmp-deminimis"
                    type="number"
                    step="0.01"
                    min="0"
                    value={deMinimisPhp}
                    onChange={(e) => setDeMinimisPhp(e.target.value)}
                    required
                    className="min-h-11 font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-taxallow"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Taxable Allowance / Month
                  </label>
                  <Input
                    id="cmp-taxallow"
                    type="number"
                    step="0.01"
                    min="0"
                    value={taxableAllowPhp}
                    onChange={(e) => setTaxableAllowPhp(e.target.value)}
                    required
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-days"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Work Days / Year
                  </label>
                  <Select
                    items={{ "261": "261 days (5-day week)", "313": "313 days (6-day week)" }}
                    value={String(workDaysPerYear)}
                    onValueChange={(val) => {
                      if (val === "261" || val === "313") {
                        setWorkDaysPerYear(Number(val) as 261 | 313);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="cmp-days"
                      className="min-h-11 w-full rounded-lg border-input bg-card"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="261">261 days (5-day week)</SelectItem>
                      <SelectItem value="313">313 days (6-day week)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-effective"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Effective From
                  </label>
                  <Input
                    id="cmp-effective"
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                    required
                    className="min-h-11"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-bank-name"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Bank Name
                  </label>
                  <Input
                    id="cmp-bank-name"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g., BDO Unibank"
                    className="min-h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="cmp-bank-number"
                    className="block text-xs font-semibold text-foreground"
                  >
                    New Account No. (Optional)
                  </label>
                  <Input
                    id="cmp-bank-number"
                    value={bankNumber}
                    onChange={(e) => setBankNumber(e.target.value)}
                    placeholder="Leave blank to keep existing"
                    className="min-h-11 font-mono"
                  />
                </div>
              </div>

              <fieldset className="space-y-2.5 rounded-lg border border-border bg-surface-subtle/60 p-3.5">
                <legend className="px-1 text-xs font-semibold text-foreground">
                  Statutory Exemptions
                </legend>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="cmp-mwe"
                    checked={isMwe}
                    onCheckedChange={(v) => setIsMwe(v === true)}
                  />
                  <label htmlFor="cmp-mwe" className="text-xs text-foreground">
                    Minimum Wage Earner (BIR Withholding Tax Exempt)
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="cmp-sss-ex"
                    checked={sssExempt}
                    onCheckedChange={(v) => setSssExempt(v === true)}
                  />
                  <label
                    htmlFor="cmp-sss-ex"
                    className="text-xs text-foreground"
                  >
                    SSS Exempt
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="cmp-ph-ex"
                    checked={philhealthExempt}
                    onCheckedChange={(v) => setPhilhealthExempt(v === true)}
                  />
                  <label
                    htmlFor="cmp-ph-ex"
                    className="text-xs text-foreground"
                  >
                    PhilHealth Exempt
                  </label>
                </div>
                <div className="flex items-center gap-2.5">
                  <Checkbox
                    id="cmp-hdmf-ex"
                    checked={pagibigExempt}
                    onCheckedChange={(v) => setPagibigExempt(v === true)}
                  />
                  <label
                    htmlFor="cmp-hdmf-ex"
                    className="text-xs text-foreground"
                  >
                    Pag-IBIG Exempt
                  </label>
                </div>
              </fieldset>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingEmp(null)}
                  className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                >
                  Save Compensation
                </Button>
              </div>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
