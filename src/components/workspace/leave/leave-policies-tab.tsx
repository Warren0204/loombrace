"use client";

import * as React from "react";
import {
  Coins,
  Edit3,
  Lock,
  Plus,
  Scale,
  ShieldCheck,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { LeaveNoticePayload } from "@/components/workspace/leave/leave-admin-panel";
import type {
  CreateLeavePolicyPayload,
  LeaveMutationResult,
  UpdateLeavePolicyPayload,
} from "@/components/workspace/leave/use-leave-workspace";
import {
  formatLeaveDays,
  LEAVE_CATEGORY_LABELS,
  validateLeavePolicyRule,
  type LeaveAccrualMethod,
  type LeaveCategory,
  type LeaveJurisdiction,
} from "@/lib/workspace/leave-engine";
import type {
  LeavePolicyDto,
  LeaveWorkspaceStateDto,
} from "@/modules/leave/service";

export interface LeavePoliciesTabProps {
  readonly state: LeaveWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onCreatePolicy: (
    payload: CreateLeavePolicyPayload
  ) => Promise<LeaveMutationResult>;
  readonly onUpdatePolicy: (
    lvpId: string,
    payload: UpdateLeavePolicyPayload
  ) => Promise<LeaveMutationResult>;
  readonly onNotify: (notice: LeaveNoticePayload) => void;
}

const ACCRUAL_METHOD_LABELS: Record<LeaveAccrualMethod, string> = {
  ANNUAL_GRANT: "Annual Grant",
  MONTHLY_ACCRUAL: "Monthly Accrual",
  STATUTORY_EVENT: "Statutory Event",
};

export function LeavePoliciesTab({
  state,
  loading,
  busy,
  onCreatePolicy,
  onUpdatePolicy,
  onNotify,
}: LeavePoliciesTabProps) {
  const canManagePolicies = state?.actor.canManagePolicies ?? false;
  const policies = React.useMemo(() => state?.policies ?? [], [state?.policies]);

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingPolicy, setEditingPolicy] =
    React.useState<LeavePolicyDto | null>(null);
  const [lvpCode, setLvpCode] = React.useState("");
  const [lvpName, setLvpName] = React.useState("");
  const [lvpCategory, setLvpCategory] = React.useState<LeaveCategory>("OTHER");
  const [lvpJurisdiction, setLvpJurisdiction] =
    React.useState<LeaveJurisdiction>("PH");
  const [lvpAccrualMethod, setLvpAccrualMethod] =
    React.useState<LeaveAccrualMethod>("ANNUAL_GRANT");
  const [annualDays, setAnnualDays] = React.useState("5");
  const [maxCarryOver, setMaxCarryOver] = React.useState("0");
  const [minTenure, setMinTenure] = React.useState("0");
  const [isPaid, setIsPaid] = React.useState(true);
  const [isStatutory, setIsStatutory] = React.useState(false);
  const [isConvertible, setIsConvertible] = React.useState(false);
  const [requiresAttachment, setRequiresAttachment] = React.useState(false);
  const [isMedicalSpi, setIsMedicalSpi] = React.useState(false);
  const [allowHalfDay, setAllowHalfDay] = React.useState(true);
  const [formError, setFormError] = React.useState<string | null>(null);

  const openCreateDialog = () => {
    setEditingPolicy(null);
    setLvpCode("");
    setLvpName("");
    setLvpCategory("OTHER");
    setLvpJurisdiction("PH");
    setLvpAccrualMethod("ANNUAL_GRANT");
    setAnnualDays("5");
    setMaxCarryOver("0");
    setMinTenure("0");
    setIsPaid(true);
    setIsStatutory(false);
    setIsConvertible(false);
    setRequiresAttachment(false);
    setIsMedicalSpi(false);
    setAllowHalfDay(true);
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (policy: LeavePolicyDto) => {
    setEditingPolicy(policy);
    setLvpCode(policy.lvpCode);
    setLvpName(policy.lvpName);
    setLvpCategory(policy.lvpCategory);
    setLvpJurisdiction(policy.lvpJurisdiction);
    setLvpAccrualMethod(policy.lvpAccrualMethod);
    setAnnualDays(String(policy.lvpAnnualEntitlementDays));
    setMaxCarryOver(String(policy.lvpMaxCarryOverDays));
    setMinTenure(String(policy.lvpMinTenureMonths));
    setIsPaid(policy.lvpIsPaid);
    setIsStatutory(policy.lvpIsStatutory);
    setIsConvertible(policy.lvpIsConvertibleToCash);
    setRequiresAttachment(policy.lvpRequiresAttachment);
    setIsMedicalSpi(policy.lvpAttachmentIsMedicalSpi);
    setAllowHalfDay(policy.lvpAllowHalfDay);
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSavePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const parsedAnnual = Number.parseFloat(annualDays);
    const parsedCarry = Number.parseFloat(maxCarryOver);
    const parsedTenure = Number.parseInt(minTenure, 10);

    const validation = validateLeavePolicyRule({
      category: lvpCategory,
      jurisdiction: lvpJurisdiction,
      isPaid,
      isStatutory,
      annualEntitlementDays: parsedAnnual,
      maxCarryOverDays: parsedCarry,
      isConvertibleToCash: isConvertible,
      minTenureMonths: parsedTenure,
      isActive: true,
    });

    if (!validation.ok) {
      setFormError(validation.message);
      return;
    }

    const res = editingPolicy
      ? await onUpdatePolicy(editingPolicy.lvpId, {
          lvpName: lvpName.trim(),
          lvpIsPaid: isPaid,
          lvpIsStatutory: isStatutory,
          lvpAnnualEntitlementDays: parsedAnnual,
          lvpAccrualMethod,
          lvpMaxCarryOverDays: parsedCarry,
          lvpIsConvertibleToCash: isConvertible,
          lvpMinTenureMonths: parsedTenure,
          lvpRequiresAttachment: requiresAttachment,
          lvpAttachmentIsMedicalSpi: isMedicalSpi,
          lvpAllowHalfDay: allowHalfDay,
        })
      : await onCreatePolicy({
          lvpCode: lvpCode.trim().toUpperCase(),
          lvpName: lvpName.trim(),
          lvpCategory,
          lvpJurisdiction,
          lvpIsPaid: isPaid,
          lvpIsStatutory: isStatutory,
          lvpAnnualEntitlementDays: parsedAnnual,
          lvpAccrualMethod,
          lvpMaxCarryOverDays: parsedCarry,
          lvpIsConvertibleToCash: isConvertible,
          lvpMinTenureMonths: parsedTenure,
          lvpRequiresAttachment: requiresAttachment,
          lvpAttachmentIsMedicalSpi: isMedicalSpi,
          lvpAllowHalfDay: allowHalfDay,
          lvpIsActive: true,
        });

    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setDialogOpen(false);
    } else {
      setFormError(res.message);
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  return (
    <div className="space-y-6">
      {!canManagePolicies && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle p-4 text-xs leading-relaxed text-muted-foreground"
        >
          <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <p>
            Global leave policies are read-only for your assigned scope (
            <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
              403_GLOBAL_POLICY_READ_ONLY
            </code>
            ). Only Global{" "}
            <strong className="font-semibold text-foreground">ORG_OWNER</strong>{" "}
            or Global{" "}
            <strong className="font-semibold text-foreground">
              PEOPLE_ADMIN
            </strong>{" "}
            accounts with AAL2 MFA may create or edit organization leave
            policies.
          </p>
        </div>
      )}

      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                Leave Policies &amp; Philippine Statutory Floors
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Statutory guardrails block reducing PH SIL below 5 paid
              cash-convertible days (Labor Code Art. 95) or weakening RA 11210,
              RA 8187, RA 11861, RA 9262, and RA 9710 entitlements.
            </CardDescription>
          </div>

          {canManagePolicies && (
            <Button
              type="button"
              disabled={busy || loading}
              onClick={openCreateDialog}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>Add Leave Policy</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="p-0" aria-busy={loading}>
          {loading && !state ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              Loading organization leave policies…
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Policy &amp; Legal Citation</TableHead>
                  <TableHead>Accrual</TableHead>
                  <TableHead className="text-right">Entitlement</TableHead>
                  <TableHead className="text-right">Carry-Over</TableHead>
                  <TableHead className="text-right">Min Tenure</TableHead>
                  <TableHead>Guardrails</TableHead>
                  {canManagePolicies && (
                    <TableHead className="text-right">Actions</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {policies.map((pol) => (
                  <TableRow key={pol.lvpId}>
                    <TableCell>
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-foreground">
                            {pol.lvpName}
                          </span>
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                            {pol.lvpCode}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {pol.statutoryCitation}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-foreground">
                      {ACCRUAL_METHOD_LABELS[pol.lvpAccrualMethod]}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold text-foreground tabular-nums">
                      {pol.lvpCategory === "UNPAID_LWOP"
                        ? "Unpaid"
                        : `${formatLeaveDays(pol.lvpAnnualEntitlementDays)}d`}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                      {formatLeaveDays(pol.lvpMaxCarryOverDays)}d
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                      {pol.lvpMinTenureMonths}m
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pol.lvpIsStatutory && (
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-md border border-primary/25 bg-primary-subtle px-2 py-0.5 text-[10px] font-semibold text-primary"
                          >
                            <Scale className="size-2.5" aria-hidden="true" />
                            <span>Statutory</span>
                          </Badge>
                        )}
                        {pol.lvpIsConvertibleToCash && (
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-md border border-brand-teal/30 bg-brand-teal-subtle px-2 py-0.5 text-[10px] font-semibold text-accent-foreground"
                          >
                            <Coins className="size-2.5" aria-hidden="true" />
                            <span>Cash-Convertible</span>
                          </Badge>
                        )}
                        {pol.lvpAttachmentIsMedicalSpi && (
                          <Badge
                            variant="outline"
                            className="gap-1 rounded-md border-border-strong px-2 py-0.5 text-[10px] font-semibold text-foreground"
                          >
                            <ShieldCheck
                              className="size-2.5 text-brand-teal"
                              aria-hidden="true"
                            />
                            <span>Medical SPI</span>
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    {canManagePolicies && (
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => openEditDialog(pol)}
                          className="h-9 scroll-mt-24 gap-1 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                        >
                          <Edit3 className="size-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Leave Policy Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleSavePolicy} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {editingPolicy ? "Edit Leave Policy" : "Create Leave Policy"}
              </DialogTitle>
              <DialogDescription>
                Statutory floor protections automatically reject PH SIL below
                5.00 paid cash-convertible days (Labor Code Art. 95) and
                statutory floors under RA 11210 / RA 8187 / RA 11861.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="lvp-code-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Policy Code
                </label>
                <Input
                  id="lvp-code-input"
                  value={lvpCode}
                  disabled={editingPolicy !== null}
                  onChange={(e) => setLvpCode(e.target.value.toUpperCase())}
                  placeholder="e.g., BEREAVEMENT"
                  required
                  className="min-h-11 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lvp-name-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Policy Display Name
                </label>
                <Input
                  id="lvp-name-input"
                  value={lvpName}
                  onChange={(e) => setLvpName(e.target.value)}
                  placeholder="e.g., Bereavement Leave"
                  required
                  className="min-h-11"
                />
              </div>
            </div>

            {!editingPolicy && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="lvp-category-select"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Leave Category
                  </label>
                  <Select
                    items={LEAVE_CATEGORY_LABELS}
                    value={lvpCategory}
                    onValueChange={(val) => {
                      if (val) setLvpCategory(val as LeaveCategory);
                    }}
                  >
                    <SelectTrigger
                      id="lvp-category-select"
                      className="min-h-11 w-full rounded-lg border-input bg-card"
                    >
                      <SelectValue placeholder="Category" />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        Object.keys(LEAVE_CATEGORY_LABELS) as LeaveCategory[]
                      ).map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {LEAVE_CATEGORY_LABELS[cat]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="lvp-accrual-select"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Accrual Method
                  </label>
                  <Select
                    items={ACCRUAL_METHOD_LABELS}
                    value={lvpAccrualMethod}
                    onValueChange={(val) => {
                      if (val) setLvpAccrualMethod(val as LeaveAccrualMethod);
                    }}
                  >
                    <SelectTrigger
                      id="lvp-accrual-select"
                      className="min-h-11 w-full rounded-lg border-input bg-card"
                    >
                      <SelectValue placeholder="Accrual method" />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        Object.keys(
                          ACCRUAL_METHOD_LABELS
                        ) as LeaveAccrualMethod[]
                      ).map((m) => (
                        <SelectItem key={m} value={m}>
                          {ACCRUAL_METHOD_LABELS[m]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="lvp-annual-days"
                  className="block text-xs font-semibold text-foreground"
                >
                  Annual Days
                </label>
                <Input
                  id="lvp-annual-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={annualDays}
                  onChange={(e) => setAnnualDays(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lvp-carry-days"
                  className="block text-xs font-semibold text-foreground"
                >
                  Max Carry-Over
                </label>
                <Input
                  id="lvp-carry-days"
                  type="number"
                  step="0.5"
                  min="0"
                  value={maxCarryOver}
                  onChange={(e) => setMaxCarryOver(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="lvp-tenure-months"
                  className="block text-xs font-semibold text-foreground"
                >
                  Min Tenure (Mos)
                </label>
                <Input
                  id="lvp-tenure-months"
                  type="number"
                  min="0"
                  value={minTenure}
                  onChange={(e) => setMinTenure(e.target.value)}
                  className="min-h-11 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border bg-surface-subtle p-3 sm:grid-cols-2">
              <label
                htmlFor="lvp-chk-paid"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <Checkbox
                  id="lvp-chk-paid"
                  checked={isPaid}
                  onCheckedChange={(v) => setIsPaid(v === true)}
                />
                <span>Paid Leave</span>
              </label>
              <label
                htmlFor="lvp-chk-cash"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <Checkbox
                  id="lvp-chk-cash"
                  checked={isConvertible}
                  onCheckedChange={(v) => setIsConvertible(v === true)}
                />
                <span>Convertible to Cash (SIL)</span>
              </label>
              <label
                htmlFor="lvp-chk-halfday"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <Checkbox
                  id="lvp-chk-halfday"
                  checked={allowHalfDay}
                  onCheckedChange={(v) => setAllowHalfDay(v === true)}
                />
                <span>Allow Half-Day Requests</span>
              </label>
              <label
                htmlFor="lvp-chk-medspi"
                className="flex items-center gap-2 text-xs font-medium text-foreground"
              >
                <Checkbox
                  id="lvp-chk-medspi"
                  checked={isMedicalSpi}
                  onCheckedChange={(v) => setIsMedicalSpi(v === true)}
                />
                <span>Medical SPI Attachment Wall</span>
              </label>
            </div>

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
                {editingPolicy ? "Save Policy Changes" : "Create Policy"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
