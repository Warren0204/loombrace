"use client";

import * as React from "react";
import {
  AlertTriangle,
  Archive,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  FileCheck2,
  Lock,
  Printer,
  ShieldAlert,
  ShieldCheck,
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
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import type { HrVaultNoticePayload } from "@/components/workspace/hr-vault-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  WORKSPACE_REFERENCE_DATE_ISO,
  type WorkspaceDisposalCertificate,
} from "@/lib/fixtures/workspace-hr-ops";
import {
  SELF_RETENTION_META,
  type WorkspaceRetentionClass,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import {
  isOuWithinActorScope,
  previewSeparationRetentionRecalculation,
} from "@/lib/workspace/hr-ops";

export interface VaultRetentionTabProps {
  readonly onNotify: (notice: HrVaultNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const RETENTION_ORDER: readonly WorkspaceRetentionClass[] = [
  "LABOR_DOLE_3Y",
  "CIVIL_CONTRACT_4Y",
  "TAX_BIR_5Y",
  "SSS_CONTRIBUTION_20Y",
];

export function VaultRetentionTab({ onNotify }: VaultRetentionTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    activeMember,
    orgUnits,
    employees,
    selfServiceDocuments,
    disposalCertificates,
    toggleDocumentLegalHold,
    disposeExpiredDocument,
  } = useWorkspaceState();
  const [explainerOpen, setExplainerOpen] = React.useState(false);

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  // Separation recalculation preview state
  const [previewEmpId, setPreviewEmpId] = React.useState<string>("emp-010");
  const [previewSepDate, setPreviewSepDate] =
    React.useState<string>("2022-05-15");

  // Legal Hold Dialog state
  const [holdDialogDoc, setHoldDialogDoc] =
    React.useState<WorkspaceSelfDocument | null>(null);
  const [holdReasonDraft, setHoldReasonDraft] = React.useState("");
  const [holdDialogError, setHoldDialogError] = React.useState<string | null>(
    null
  );

  // Certified Disposal Dialog state (strictly checked={false} default)
  const [disposeDialogDoc, setDisposeDialogDoc] =
    React.useState<WorkspaceSelfDocument | null>(null);
  const [disposeConfirmed, setDisposeConfirmed] = React.useState(false);
  const [disposeDialogError, setDisposeDialogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  // Certificate of Disposal Viewer Dialog
  const [activeCertificate, setActiveCertificate] =
    React.useState<WorkspaceDisposalCertificate | null>(null);

  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );

  const scopedEmployees = React.useMemo(
    () =>
      employees.filter((emp) =>
        isOuWithinActorScope(activeMember, emp.emp_ou_id, orgUnits)
      ),
    [activeMember, employees, orgUnits]
  );

  const resolvedPreviewEmpId = scopedEmployees.some(
    (emp) => emp.emp_id === previewEmpId
  )
    ? previewEmpId
    : (scopedEmployees[0]?.emp_id ?? "");

  const previewEmployeeItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of scopedEmployees) {
      map[emp.emp_id] =
        `${emp.emp_legal_full_name} (${emp.emp_code} · ${emp.emp_lifecycle_status})`;
    }
    return map;
  }, [scopedEmployees]);

  const scopedRetentionDocs = React.useMemo(() => {
    return selfServiceDocuments
      .filter(
        (doc) =>
          doc.doc_status !== "ARCHIVED_UNFULFILLED" &&
          isOuWithinActorScope(activeMember, doc.doc_ou_id, orgUnits)
      )
      .sort((a, b) => {
        const aExpired = a.doc_retention_until <= WORKSPACE_REFERENCE_DATE_ISO;
        const bExpired = b.doc_retention_until <= WORKSPACE_REFERENCE_DATE_ISO;
        if (aExpired !== bExpired) return aExpired ? -1 : 1;
        return a.doc_retention_until.localeCompare(b.doc_retention_until);
      });
  }, [activeMember, orgUnits, selfServiceDocuments]);

  const separationPreviewRows = React.useMemo(() => {
    if (!resolvedPreviewEmpId) return [];
    const empDocs = selfServiceDocuments.filter(
      (doc) => doc.doc_emp_id === resolvedPreviewEmpId
    );
    return previewSeparationRetentionRecalculation(
      empDocs,
      previewSepDate,
      WORKSPACE_REFERENCE_DATE_ISO
    );
  }, [previewSepDate, resolvedPreviewEmpId, selfServiceDocuments]);

  const scopedCertificates = React.useMemo(
    () =>
      disposalCertificates.filter((cert) =>
        isOuWithinActorScope(activeMember, cert.doc_ou_id, orgUnits)
      ),
    [activeMember, disposalCertificates, orgUnits]
  );

  const handleOpenHoldDialog = (doc: WorkspaceSelfDocument) => {
    setHoldDialogDoc(doc);
    setHoldReasonDraft(doc.doc_legal_hold_reason ?? "");
    setHoldDialogError(null);
  };

  const handleSubmitLegalHold = async (enableHold: boolean) => {
    if (!holdDialogDoc) return;
    const result = await toggleDocumentLegalHold({
      docId: holdDialogDoc.doc_id,
      enableHold,
      reason: holdReasonDraft,
    });

    if (!result.ok) {
      setHoldDialogError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setHoldDialogDoc(null);
    setHoldDialogError(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const handleOpenDisposeDialog = (doc: WorkspaceSelfDocument) => {
    setDisposeDialogDoc(doc);
    setDisposeConfirmed(false); // Strictly unchecked default per NPC Advisory 2025-02
    setDisposeDialogError(null);
  };

  const handleConfirmDisposal = async () => {
    if (!disposeDialogDoc) return;
    const result = await disposeExpiredDocument({
      docId: disposeDialogDoc.doc_id,
      confirmationChecked: disposeConfirmed,
    });

    if (!result.ok) {
      setDisposeDialogError({
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setDisposeDialogDoc(null);
    setDisposeConfirmed(false);
    setDisposeDialogError(null);
    if (result.certificate) {
      setActiveCertificate(result.certificate);
    }
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. 4-Tier Philippine Statutory Retention Reference Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {RETENTION_ORDER.map((tier) => {
          const meta = SELF_RETENTION_META[tier];
          return (
            <Card
              key={tier}
              className="border border-border bg-card [--card-spacing:--spacing(4)]"
            >
              <CardHeader className="pb-1.5">
                <Badge
                  variant="outline"
                  className="w-fit rounded-md font-mono text-[10px] font-semibold text-primary"
                >
                  {meta.code}
                </Badge>
                <CardTitle className="pt-1 text-sm font-semibold text-foreground">
                  {meta.fullLabel}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {meta.statutoryCitation}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* 2. Separation Date Recalculation Preview (`emp_separated_at`) */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(5)]">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <CalendarClock
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <h2>
                    Separation Clock Recalculation Preview (
                    <code className="font-mono text-sm">emp_separated_at</code>)
                  </h2>
                </CardTitle>
                {explainerEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setExplainerOpen(true)}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <BookOpenCheck
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Explain Guardrail</span>
                  </Button>
                )}
              </div>
              <CardDescription className="text-xs text-muted-foreground">
                Preview how separation anchors deterministic 3Y DOLE, 4Y Civil,
                5Y BIR (year-end), and 20Y SSS clocks relative to reference date{" "}
                <span className="font-mono font-semibold text-foreground">
                  {WORKSPACE_REFERENCE_DATE_ISO}
                </span>
                .
              </CardDescription>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="ret-preview-emp"
                  className="block text-[11px] font-semibold text-foreground"
                >
                  Employee
                </label>
                <Select
                  items={previewEmployeeItems}
                  value={resolvedPreviewEmpId}
                  onValueChange={(value) => {
                    if (!value) return;
                    setPreviewEmpId(value);
                    const matched = employeeById.get(value);
                    if (matched?.emp_separated_at) {
                      setPreviewSepDate(matched.emp_separated_at);
                    }
                  }}
                >
                  <SelectTrigger
                    id="ret-preview-emp"
                    className="min-h-11 w-full min-w-52 scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(previewEmployeeItems).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="ret-preview-date"
                  className="block text-[11px] font-semibold text-foreground"
                >
                  Simulated separation date
                </label>
                <input
                  id="ret-preview-date"
                  type="date"
                  value={previewSepDate}
                  onChange={(event) => setPreviewSepDate(event.target.value)}
                  className={cn(INPUT_CLASS, "font-mono text-xs")}
                />
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {separationPreviewRows.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No active retention rows found for this employee.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {separationPreviewRows.map((row) => (
                <div
                  key={row.doc_id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface-subtle/40 p-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate font-semibold text-foreground">
                      {row.doc_title}
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {row.doc_retention_class} · Re-anchored:{" "}
                      <strong className="text-foreground">
                        {row.recalculatedRetentionUntil}
                      </strong>
                    </p>
                  </div>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                      row.doc_legal_hold
                        ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                        : row.isExpiredUnderPreview
                          ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                          : "border-status-working-border bg-status-working-bg text-status-working-fg"
                    )}
                  >
                    {row.doc_legal_hold
                      ? "Legal Hold"
                      : row.isExpiredUnderPreview
                        ? "Expired"
                        : "Retained"}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. OU-Scoped Retention, Legal Hold & Certified Disposal Queue */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Legal Hold &amp; Disposal Queue ({scopedRetentionDocs.length}{" "}
                records)
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Separated staff rows past expiry (such as{" "}
              <strong className="text-foreground">
                Lourdes Pascual · CW-010
              </strong>{" "}
              in Operations OU) surface first. Legal Hold freezes disposal with{" "}
              <code className="font-mono">409_LEGAL_HOLD_ACTIVE</code> while
              preserving RA 10173 Sec. 16(c) employee copy access.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border bg-muted/30 hover:bg-muted/30">
                <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground">
                  Employee &amp; Status
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Document &amp; Storage Key
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Retention Tier &amp; Expiry
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Legal Hold
                </TableHead>
                <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scopedRetentionDocs.map((doc) => {
                const emp = employeeById.get(doc.doc_emp_id);
                const unit = unitById.get(doc.doc_ou_id);
                const isExpired =
                  doc.doc_retention_until <= WORKSPACE_REFERENCE_DATE_ISO;
                const isDisposed = doc.doc_status === "DISPOSED";
                const isHeld = doc.doc_legal_hold === true;
                const cert = doc.doc_disposal_cert_id
                  ? scopedCertificates.find(
                      (c) => c.cert_id === doc.doc_disposal_cert_id
                    )
                  : undefined;

                return (
                  <TableRow
                    key={doc.doc_id}
                    className={cn(
                      "border-border hover:bg-muted/30",
                      isDisposed && "bg-muted/25"
                    )}
                  >
                    <TableCell className="px-5 py-3.5 align-top whitespace-normal">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-foreground">
                            {emp?.emp_legal_full_name ?? doc.doc_emp_id}
                          </span>
                          <Badge
                            variant="outline"
                            className="rounded px-1.5 py-0 font-mono text-[10px]"
                          >
                            {emp?.emp_code ?? doc.doc_emp_id}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {unit?.ou_name ?? doc.doc_ou_id} ·{" "}
                          {emp?.emp_lifecycle_status === "SEPARATED"
                            ? `Separated ${emp.emp_separated_at ?? ""}`
                            : "Active"}
                        </p>
                      </div>
                    </TableCell>

                    <TableCell className="max-w-xs py-3.5 align-top whitespace-normal">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-foreground">
                          {doc.doc_title}
                        </p>
                        <p className="truncate font-mono text-[10px] text-muted-foreground">
                          Key: {doc.doc_storage_object_key ?? "null (zeroed)"}
                        </p>
                      </div>
                    </TableCell>

                    <TableCell className="py-3.5 align-top">
                      <div className="space-y-1">
                        <Badge
                          variant="outline"
                          className="rounded-md font-mono text-[10px] font-semibold"
                        >
                          {doc.doc_retention_class}
                        </Badge>
                        <p className="font-mono text-[11px] text-foreground">
                          Until {doc.doc_retention_until}
                        </p>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2 py-0 text-[10px] font-semibold",
                            isDisposed
                              ? "border-border bg-muted text-muted-foreground"
                              : isExpired
                                ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                                : "border-status-working-border bg-status-working-bg text-status-working-fg"
                          )}
                        >
                          {isDisposed
                            ? "DISPOSED"
                            : isExpired
                              ? "Expired · Disposal Window"
                              : "Retained"}
                        </Badge>
                      </div>
                    </TableCell>

                    <TableCell className="max-w-xs py-3.5 align-top whitespace-normal">
                      {isHeld ? (
                        <div className="space-y-1">
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2 py-0.5 text-[10px] font-semibold text-status-overbreak-fg"
                          >
                            <Lock className="size-3" aria-hidden="true" />
                            <span>Legal Hold Active</span>
                          </Badge>
                          <p className="text-[11px] leading-snug text-muted-foreground">
                            {doc.doc_legal_hold_reason}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          None
                        </span>
                      )}
                    </TableCell>

                    <TableCell className="px-5 py-3.5 text-right align-top">
                      {isDisposed ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!cert}
                          onClick={() => cert && setActiveCertificate(cert)}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                        >
                          <FileCheck2 className="size-3.5" aria-hidden="true" />
                          <span>Certificate</span>
                        </Button>
                      ) : (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenHoldDialog(doc)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Lock className="size-3.5" aria-hidden="true" />
                            <span>{isHeld ? "Edit Hold" : "Legal Hold"}</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenDisposeDialog(doc)}
                            className={cn(
                              "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold",
                              isExpired && !isHeld
                                ? "border-status-overbreak-border bg-card text-status-overbreak-fg hover:bg-status-overbreak-bg"
                                : "border-border-strong bg-card text-muted-foreground hover:bg-muted/60"
                            )}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Dispose</span>
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* 4. Issued Certificates of Disposal (RA 10173 Sec. 27(b)) */}
      {scopedCertificates.length > 0 && (
        <Card className="border border-border bg-card [--card-spacing:--spacing(5)]">
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Archive className="size-4 text-brand-teal" aria-hidden="true" />
              <span>
                Issued Certificates of Disposal ({scopedCertificates.length})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 pt-4">
            {scopedCertificates.map((cert) => (
              <div
                key={cert.cert_id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-foreground">
                    {cert.cert_id} · {cert.doc_title} ({cert.emp_code})
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    {cert.doc_retention_class} · Zeroed Key ·{" "}
                    {cert.cert_sha256_digest}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveCertificate(cert)}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                >
                  <Printer className="size-3.5" aria-hidden="true" />
                  <span>Inspect / Print</span>
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* LEGAL HOLD DIALOG */}
      <Dialog
        open={holdDialogDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setHoldDialogDoc(null);
            setHoldDialogError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {holdDialogDoc && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                  <Lock className="size-4 text-primary" aria-hidden="true" />
                  <span>Manage Statutory Legal Hold</span>
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  {holdDialogDoc.doc_title} ({holdDialogDoc.doc_id}). Legal Hold
                  blocks manual or scheduled disposal (
                  <code className="font-mono">409_LEGAL_HOLD_ACTIVE</code>).
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                <div
                  role="note"
                  className="flex items-start gap-2 rounded-xl border border-brand-teal/30 bg-brand-teal-subtle/60 p-3 text-xs text-accent-foreground"
                >
                  <ShieldCheck
                    className="mt-0.5 size-4 shrink-0 text-brand-teal"
                    aria-hidden="true"
                  />
                  <p className="leading-relaxed">
                    <strong>RA 10173 Sec. 16(c) Notice:</strong> Enabling Legal
                    Hold freezes record destruction only — the data
                    subject&apos;s statutory right to inspect copies of their
                    own 201 dossier remains intact.
                  </p>
                </div>

                {holdDialogError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                  >
                    {holdDialogError}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="legal-hold-reason-input"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Legal hold preservation reason (
                    <code className="font-mono">doc_legal_hold_reason</code>)
                  </label>
                  <textarea
                    id="legal-hold-reason-input"
                    rows={3}
                    value={holdReasonDraft}
                    onChange={(event) => {
                      setHoldReasonDraft(event.target.value);
                      setHoldDialogError(null);
                    }}
                    placeholder="e.g., Pending NLRC conciliation docket or BIR audit preservation notice..."
                    className={cn(INPUT_CLASS, "min-h-20")}
                  />
                </div>
              </div>

              <DialogFooter>
                {holdDialogDoc.doc_legal_hold && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleSubmitLegalHold(false)}
                    className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-break-border bg-card px-4 text-xs font-semibold text-status-break-fg hover:bg-status-break-bg"
                  >
                    Release Legal Hold
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => handleSubmitLegalHold(true)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  {holdDialogDoc.doc_legal_hold
                    ? "Update Legal Hold"
                    : "Enable Legal Hold"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* CERTIFIED DISPOSAL DIALOG (checked={false} default) */}
      <Dialog
        open={disposeDialogDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDisposeDialogDoc(null);
            setDisposeConfirmed(false);
            setDisposeDialogError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {disposeDialogDoc && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                  <Trash2
                    className="size-4 text-status-overbreak-fg"
                    aria-hidden="true"
                  />
                  <span>Certified 201 Record Disposal (RA 10173 Sec. 27(b))</span>
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  {disposeDialogDoc.doc_title} ({disposeDialogDoc.doc_id}) ·{" "}
                  {disposeDialogDoc.doc_retention_class} (until{" "}
                  {disposeDialogDoc.doc_retention_until}).
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                {disposeDialogDoc.doc_legal_hold && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed">
                      <strong>Legal Hold Active:</strong> Attempting disposal on
                      this document will fail closed with{" "}
                      <code className="font-mono font-semibold">
                        409_LEGAL_HOLD_ACTIVE
                      </code>
                      .
                    </p>
                  </div>
                )}

                {disposeDialogError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                  >
                    {disposeDialogError.code && (
                      <p className="mb-1 font-mono text-[11px] font-semibold">
                        {disposeDialogError.code}
                      </p>
                    )}
                    <p>{disposeDialogError.message}</p>
                  </div>
                )}

                <label
                  htmlFor="disposal-confirm-checkbox"
                  className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs leading-relaxed text-foreground"
                >
                  <Checkbox
                    id="disposal-confirm-checkbox"
                    checked={disposeConfirmed}
                    onCheckedChange={(checked) => {
                      setDisposeConfirmed(Boolean(checked));
                      setDisposeDialogError(null);
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    I attest that the statutory retention period has expired, no
                    active Legal Hold or pending labor/tax dispute applies, and
                    confirm permanent zeroing of{" "}
                    <code className="font-mono">doc_storage_object_key</code>{" "}
                    with Certificate of Disposal issuance.
                  </span>
                </label>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDisposeDialogDoc(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleConfirmDisposal}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  Confirm Certified Disposal
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* CERTIFICATE OF DISPOSAL INSPECTOR / PRINT DIALOG */}
      <Dialog
        open={activeCertificate !== null}
        onOpenChange={(open) => {
          if (!open) setActiveCertificate(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {activeCertificate && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <Badge
                    variant="secondary"
                    className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>Certified Disposed</span>
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {activeCertificate.cert_id}
                  </Badge>
                </div>
                <DialogTitle className="pt-1 text-base font-semibold">
                  Certificate of Secure Record Disposal
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {activeCertificate.statutory_basis}
                </DialogDescription>
              </DialogHeader>

              <dl className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/50 px-4 text-xs">
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Data Subject</dt>
                  <dd className="font-semibold text-foreground">
                    {activeCertificate.emp_legal_full_name} (
                    {activeCertificate.emp_code})
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Disposed Document</dt>
                  <dd className="text-right font-medium text-foreground">
                    {activeCertificate.doc_title} ({activeCertificate.doc_id})
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Retention Expiry</dt>
                  <dd className="font-mono text-foreground">
                    {activeCertificate.doc_retention_class} ·{" "}
                    {activeCertificate.doc_retention_until}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Storage Key State</dt>
                  <dd className="font-mono font-semibold text-status-working-fg">
                    doc_storage_object_key = null (Zeroed)
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Authorized By</dt>
                  <dd className="font-medium text-foreground">
                    {activeCertificate.disposed_by_name} (
                    {activeCertificate.disposed_by_mem_id})
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Disposed UTC</dt>
                  <dd className="font-mono text-foreground">
                    {activeCertificate.disposed_at_utc}
                  </dd>
                </div>
                <div className="flex justify-between gap-2 py-2.5">
                  <dt className="text-muted-foreground">Certificate Digest</dt>
                  <dd className="font-mono font-semibold text-primary">
                    {activeCertificate.cert_sha256_digest}
                  </dd>
                </div>
              </dl>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.print()}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
                >
                  <Printer className="size-4" aria-hidden="true" />
                  <span>Print Certificate</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => setActiveCertificate(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  Done
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Retention advisory footer note */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs text-muted-foreground">
        <AlertTriangle
          className="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        <p className="leading-relaxed">
          All disposal and Legal Hold actions append immutable records to the
          HR audit trail and respect assigned OU boundaries.
        </p>
      </div>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="VAULT_RETENTION"
          initialGuardrailCode="409_LEGAL_HOLD_ACTIVE"
        />
      )}
    </div>
  );
}
