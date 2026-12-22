"use client";

import * as React from "react";
import { Laptop, Plus } from "lucide-react";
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
import type { OffboardingNoticePayload } from "@/components/workspace/offboarding/offboarding-admin-panel";
import type { OffboardingActionOutcome } from "@/components/workspace/offboarding/use-offboarding-workspace";
import { cn } from "@/lib/utils";
import {
  ASSET_CATEGORY_LABELS,
  ASSET_STATUS_LABELS,
  formatPhpCentavos,
  type AssetCategory,
  type AssetStatus,
} from "@/lib/workspace/offboarding-engine";
import type {
  ItAssetDto,
  OffboardingWorkspaceStateDto,
} from "@/modules/offboarding/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring";

const ASSET_BADGE: Record<AssetStatus, string> = {
  AVAILABLE: "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
  ASSIGNED: "border-primary/30 bg-primary-subtle text-primary",
  RETURN_PENDING:
    "border-status-break-border bg-status-break-bg text-status-break-fg",
  RETURNED:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
  LOST_OR_DAMAGED:
    "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
  RETIRED: "border-border bg-surface-subtle text-muted-foreground",
};

export interface OffboardingAssetsTabProps {
  readonly state: OffboardingWorkspaceStateDto | null;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly onCreateAsset: (payload: {
    assetTag: string;
    category: AssetCategory;
    modelName: string;
    serialNumber?: string | null;
    status: AssetStatus;
    assignedEmpId?: string | null;
    assignedOuId?: string | null;
    replacementValueCentavos: number;
    notes?: string;
  }) => Promise<OffboardingActionOutcome>;
  readonly onUpdateAsset: (
    astId: string,
    payload: {
      status?: AssetStatus;
      assignedEmpId?: string | null;
      assignedOuId?: string | null;
      returnCondition?: string | null;
      replacementValueCentavos?: number;
      notes?: string;
    }
  ) => Promise<OffboardingActionOutcome>;
  readonly onNotify: (notice: OffboardingNoticePayload) => void;
}

export function OffboardingAssetsTab({
  state,
  loading,
  busy,
  onCreateAsset,
  onUpdateAsset,
  onNotify,
}: OffboardingAssetsTabProps) {
  const [registerOpen, setRegisterOpen] = React.useState(false);
  const [tag, setTag] = React.useState("");
  const [category, setCategory] = React.useState<AssetCategory>("LAPTOP");
  const [modelName, setModelName] = React.useState("");
  const [serialNumber, setSerialNumber] = React.useState("");
  const [initStatus, setInitStatus] = React.useState<AssetStatus>("AVAILABLE");
  const [initEmpId, setInitEmpId] = React.useState("");
  const [initOuId, setInitOuId] = React.useState("");
  const [valuePhp, setValuePhp] = React.useState("0");

  const [selectedAsset, setSelectedAsset] = React.useState<ItAssetDto | null>(
    null
  );
  const [editStatus, setEditStatus] = React.useState<AssetStatus>("AVAILABLE");
  const [editEmpId, setEditEmpId] = React.useState("");
  const [editCondition, setEditCondition] = React.useState("");
  const [editValuePhp, setEditValuePhp] = React.useState("0");
  const [editNotes, setEditNotes] = React.useState("");

  const openCustodySheet = (asset: ItAssetDto) => {
    setSelectedAsset(asset);
    setEditStatus(asset.astStatus);
    setEditEmpId(asset.astAssignedEmpId ?? "");
    setEditCondition(asset.astReturnCondition ?? "");
    setEditValuePhp((asset.astReplacementValueCentavos / 100).toFixed(2));
    setEditNotes(asset.astNotes);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPhp = Number.parseFloat(valuePhp);
    const centavos =
      Number.isFinite(parsedPhp) && parsedPhp >= 0
        ? Math.round(parsedPhp * 100)
        : 0;
    const res = await onCreateAsset({
      assetTag: tag.trim(),
      category,
      modelName: modelName.trim(),
      serialNumber: serialNumber.trim() || null,
      status: initStatus,
      assignedEmpId:
        initStatus === "ASSIGNED" || initStatus === "RETURN_PENDING"
          ? initEmpId || null
          : null,
      assignedOuId: initOuId || state?.actor.primaryOuId || null,
      replacementValueCentavos: centavos,
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setRegisterOpen(false);
      setTag("");
      setModelName("");
      setSerialNumber("");
      setValuePhp("0");
    } else {
      onNotify({ tone: "error", code: res.code, message: res.message });
    }
  };

  const handleUpdateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAsset) return;
    const parsedPhp = Number.parseFloat(editValuePhp);
    const centavos =
      Number.isFinite(parsedPhp) && parsedPhp >= 0
        ? Math.round(parsedPhp * 100)
        : 0;
    const res = await onUpdateAsset(selectedAsset.astId, {
      status: editStatus,
      assignedEmpId:
        editStatus === "RETURNED" ||
        editStatus === "AVAILABLE" ||
        editStatus === "RETIRED"
          ? null
          : editEmpId || null,
      returnCondition: editCondition.trim() || null,
      replacementValueCentavos: centavos,
      notes: editNotes.trim(),
    });
    if (res.ok) {
      onNotify({ tone: "success", message: res.message });
      setSelectedAsset(null);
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
              <Laptop className="size-5 text-primary" aria-hidden="true" />
              <span>IT Asset Custody Register</span>
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Assign company hardware, record check-in returns, or mark lost and
              damaged items with exact replacement value attribution.
            </CardDescription>
          </div>
          <Button
            type="button"
            onClick={() => {
              setInitOuId(state?.orgUnits[0]?.ouId ?? "");
              setRegisterOpen(true);
            }}
            disabled={busy}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Register Asset</span>
          </Button>
        </CardHeader>

        <CardContent>
          <div
            tabIndex={0}
            role="region"
            aria-label="IT asset custody table"
            className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Table>
              <TableHeader className="bg-surface-subtle">
                <TableRow>
                  <TableHead>Asset Tag</TableHead>
                  <TableHead>Device</TableHead>
                  <TableHead>Custodian / Unit</TableHead>
                  <TableHead>Replacement Value</TableHead>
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
                      Loading IT asset register…
                    </TableCell>
                  </TableRow>
                ) : (state?.assets.length ?? 0) === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="h-24 text-center text-xs text-muted-foreground"
                    >
                      No IT assets found in your authorized scope.
                    </TableCell>
                  </TableRow>
                ) : (
                  state!.assets.map((asset) => (
                    <TableRow key={asset.astId} className="h-[52px]">
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        {asset.astAssetTag}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs font-medium text-foreground">
                          {asset.astModelName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {ASSET_CATEGORY_LABELS[asset.astCategory]}
                          {asset.astSerialNumber
                            ? ` · S/N ${asset.astSerialNumber}`
                            : ""}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="text-xs text-foreground">
                          {asset.assignedEmpName ?? "Unassigned"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {asset.assignedOuName}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums text-foreground">
                        {formatPhpCentavos(asset.astReplacementValueCentavos)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            ASSET_BADGE[asset.astStatus]
                          )}
                        >
                          {ASSET_STATUS_LABELS[asset.astStatus]}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openCustodySheet(asset)}
                          className="h-9 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold"
                        >
                          Manage Custody
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Register Asset Dialog */}
      <Dialog open={registerOpen} onOpenChange={setRegisterOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading text-lg font-semibold">
              Register IT Asset
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Add a tracked hardware asset or security key to your organization
              unit custody register.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-tag"
                  className="block text-xs font-semibold text-foreground"
                >
                  Asset Tag
                </label>
                <input
                  id="ast-new-tag"
                  type="text"
                  required
                  placeholder="AST-CW-010"
                  className={INPUT_CLASS}
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-category"
                  className="block text-xs font-semibold text-foreground"
                >
                  Category
                </label>
                <select
                  id="ast-new-category"
                  className={INPUT_CLASS}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AssetCategory)}
                >
                  {Object.entries(ASSET_CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ast-new-model"
                className="block text-xs font-semibold text-foreground"
              >
                Model Name
              </label>
              <input
                id="ast-new-model"
                type="text"
                required
                className={INPUT_CLASS}
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-serial"
                  className="block text-xs font-semibold text-foreground"
                >
                  Serial Number (Optional)
                </label>
                <input
                  id="ast-new-serial"
                  type="text"
                  className={INPUT_CLASS}
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-value"
                  className="block text-xs font-semibold text-foreground"
                >
                  Replacement Value (PHP)
                </label>
                <input
                  id="ast-new-value"
                  type="number"
                  min="0"
                  step="0.01"
                  className={INPUT_CLASS}
                  value={valuePhp}
                  onChange={(e) => setValuePhp(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-status"
                  className="block text-xs font-semibold text-foreground"
                >
                  Initial Status
                </label>
                <select
                  id="ast-new-status"
                  className={INPUT_CLASS}
                  value={initStatus}
                  onChange={(e) => setInitStatus(e.target.value as AssetStatus)}
                >
                  <option value="AVAILABLE">Available</option>
                  <option value="ASSIGNED">Assigned</option>
                  <option value="RETURN_PENDING">Return Pending</option>
                  <option value="RETIRED">Retired</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-ou"
                  className="block text-xs font-semibold text-foreground"
                >
                  Custodial Unit
                </label>
                <select
                  id="ast-new-ou"
                  className={INPUT_CLASS}
                  value={initOuId}
                  onChange={(e) => setInitOuId(e.target.value)}
                >
                  {(state?.orgUnits ?? []).map((ou) => (
                    <option key={ou.ouId} value={ou.ouId}>
                      {ou.ouName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(initStatus === "ASSIGNED" || initStatus === "RETURN_PENDING") && (
              <div className="space-y-1.5">
                <label
                  htmlFor="ast-new-emp"
                  className="block text-xs font-semibold text-foreground"
                >
                  Assigned Employee
                </label>
                <select
                  id="ast-new-emp"
                  required
                  className={INPUT_CLASS}
                  value={initEmpId}
                  onChange={(e) => setInitEmpId(e.target.value)}
                >
                  <option value="">Select employee</option>
                  {(state?.employees ?? []).map((emp) => (
                    <option key={emp.empId} value={emp.empId}>
                      {emp.empLegalFullName} ({emp.empCode})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRegisterOpen(false)}
                className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy}
                className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Save Asset
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Custody Action Sheet */}
      <Sheet
        open={selectedAsset !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedAsset(null);
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto bg-card sm:max-w-md">
          {selectedAsset && (
            <div className="space-y-5 p-6">
              <SheetHeader className="space-y-1 border-b border-border pb-4 pr-8">
                <SheetTitle className="font-heading text-lg font-semibold">
                  {selectedAsset.astAssetTag}
                </SheetTitle>
                <SheetDescription className="text-xs text-muted-foreground">
                  {selectedAsset.astModelName} · {selectedAsset.assignedOuName}
                </SheetDescription>
              </SheetHeader>

              <form onSubmit={handleUpdateSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ast-edit-status"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Custody Status
                  </label>
                  <select
                    id="ast-edit-status"
                    className={INPUT_CLASS}
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as AssetStatus)}
                  >
                    {Object.entries(ASSET_STATUS_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                {(editStatus === "ASSIGNED" ||
                  editStatus === "RETURN_PENDING" ||
                  editStatus === "LOST_OR_DAMAGED") && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ast-edit-emp"
                      className="block text-xs font-semibold text-foreground"
                    >
                      {editStatus === "LOST_OR_DAMAGED"
                        ? "Attributed Custodian"
                        : "Assigned Employee"}
                    </label>
                    <select
                      id="ast-edit-emp"
                      className={INPUT_CLASS}
                      value={editEmpId}
                      onChange={(e) => setEditEmpId(e.target.value)}
                      required={editStatus !== "LOST_OR_DAMAGED"}
                    >
                      <option value="">Unassigned</option>
                      {(state?.employees ?? []).map((emp) => (
                        <option key={emp.empId} value={emp.empId}>
                          {emp.empLegalFullName} ({emp.empCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="ast-edit-value"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Replacement Value (PHP)
                  </label>
                  <input
                    id="ast-edit-value"
                    type="number"
                    min="0"
                    step="0.01"
                    className={INPUT_CLASS}
                    value={editValuePhp}
                    onChange={(e) => setEditValuePhp(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ast-edit-condition"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Return Condition / Incident Summary
                  </label>
                  <input
                    id="ast-edit-condition"
                    type="text"
                    className={INPUT_CLASS}
                    value={editCondition}
                    onChange={(e) => setEditCondition(e.target.value)}
                    placeholder="e.g., Good condition, charger included"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ast-edit-notes"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Custody Notes
                  </label>
                  <textarea
                    id="ast-edit-notes"
                    rows={3}
                    className={INPUT_CLASS}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSelectedAsset(null)}
                    className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy}
                    className="min-h-11 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
                  >
                    Save Custody Update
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
