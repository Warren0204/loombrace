"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FileLock2,
  Lock,
  ShieldAlert,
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
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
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
import type { ProbationNoticePayload } from "@/components/workspace/probation-oversight-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { WORKSPACE_REFERENCE_DATE_ISO } from "@/lib/fixtures/workspace-hr-ops";
import { VAULT_DOCUMENT_TYPE_LABELS } from "@/lib/fixtures/workspace-self-service";
import type {
  ProbationOutcomeEnum,
  WorkspaceProbationPlan,
} from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import {
  addCalendarDaysIso,
  evaluateOutOfOuScopeProbe,
  isOuWithinActorScope,
} from "@/lib/workspace/hr-ops";
import {
  computeProbationTriageState,
  type ProbationTriageSeverity,
} from "@/lib/workspace/probation-compliance";

export interface ProbationTriageTabProps {
  readonly onNotify: (notice: ProbationNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const OUTCOME_OPTIONS: readonly {
  readonly value: ProbationOutcomeEnum;
  readonly label: string;
  readonly subtitle: string;
}[] = [
  {
    value: "REGULARIZE",
    label: "Regularize Employee",
    subtitle: "Convert to REGULAR status across Roster & My Workspace.",
  },
  {
    value: "CONTINUE_PROBATION",
    label: "Continue Probation",
    subtitle: "Document coaching checkpoint while keeping ceiling active.",
  },
  {
    value: "EXTEND_PROBATION",
    label: "Extend Probation (Mariwasa)",
    subtitle: "Requires pre-expiry execution & bilaterally signed 201 document.",
  },
  {
    value: "NON_REGULARIZE",
    label: "Non-Regularization Notice",
    subtitle: "Serve written notice strictly against locked Day-1 standards.",
  },
];

const SEVERITY_BADGE_META: Record<
  ProbationTriageSeverity,
  {
    readonly label: string;
    readonly className: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  AUTO_REGULARIZED_RISK: {
    label: "AUTO_REGULARIZED_RISK",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: AlertTriangle,
  },
  DAY_150_ESCALATION: {
    label: "Day-150 Red Escalation",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: ShieldAlert,
  },
  T14_REMINDER: {
    label: "T-14 Reminder",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: CalendarClock,
  },
  ON_TRACK: {
    label: "On Track",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: Clock,
  },
  DECIDED: {
    label: "Outcome Committed",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
};

const NO_EXTENSION_DOC_VALUE = "__NONE__";

export function ProbationTriageTab({ onNotify }: ProbationTriageTabProps) {
  const {
    activeMember,
    orgUnits,
    employees,
    probationPlans,
    probationMilestones,
    selfServiceDocuments,
    commitProbationOutcome,
    attemptLockedCriteriaMutation,
  } = useWorkspaceState();

  const [inspectedPlanId, setInspectedPlanId] = React.useState<string | null>(
    null
  );
  const [locked409Alert, setLocked409Alert] = React.useState<{
    readonly pplId: string;
    readonly code: string;
    readonly message: string;
  } | null>(null);
  const [ouProbe403Alert, setOuProbe403Alert] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);

  // Commit Final Statutory Outcome Dialog state
  const [outcomeDialogPlanId, setOutcomeDialogPlanId] = React.useState<
    string | null
  >(null);
  const [selectedOutcome, setSelectedOutcome] =
    React.useState<ProbationOutcomeEnum>("REGULARIZE");
  const [extendedEndDate, setExtendedEndDate] = React.useState("");
  const [extensionDocId, setExtensionDocId] = React.useState<string>(
    NO_EXTENSION_DOC_VALUE
  );
  const [outcomeNotes, setOutcomeNotes] = React.useState("");
  // Strictly initialized unchecked per Compliance UX Lock
  const [confirmationChecked, setConfirmationChecked] = React.useState(false);
  const [dialogError, setDialogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );

  // Strictly OU-scoped triage list (Finance OU hidden from Scoped HRBP)
  const scopedPlans = React.useMemo(
    () =>
      probationPlans.filter((plan) =>
        isOuWithinActorScope(activeMember, plan.ppl_ou_id, orgUnits)
      ),
    [activeMember, orgUnits, probationPlans]
  );

  const hiddenOutOfOuCount = Math.max(
    0,
    probationPlans.length - scopedPlans.length
  );

  const inspectedPlan = React.useMemo(
    () => scopedPlans.find((plan) => plan.ppl_id === inspectedPlanId) ?? null,
    [inspectedPlanId, scopedPlans]
  );

  const inspectedEmployee = inspectedPlan
    ? (employeeById.get(inspectedPlan.ppl_emp_id) ?? null)
    : null;

  const inspectedTriage = inspectedPlan
    ? computeProbationTriageState(
        inspectedPlan,
        WORKSPACE_REFERENCE_DATE_ISO,
        probationMilestones
      )
    : null;

  const inspectedMilestones = React.useMemo(() => {
    if (!inspectedPlan) return [];
    return probationMilestones.filter(
      (evl) => evl.evl_ppl_id === inspectedPlan.ppl_id
    );
  }, [inspectedPlan, probationMilestones]);

  const outcomeDialogPlan = React.useMemo(
    () =>
      scopedPlans.find((plan) => plan.ppl_id === outcomeDialogPlanId) ?? null,
    [outcomeDialogPlanId, scopedPlans]
  );

  const outcomeDialogEmployee = outcomeDialogPlan
    ? (employeeById.get(outcomeDialogPlan.ppl_emp_id) ?? null)
    : null;

  const outcomeDialogTriage = outcomeDialogPlan
    ? computeProbationTriageState(
        outcomeDialogPlan,
        WORKSPACE_REFERENCE_DATE_ISO,
        probationMilestones
      )
    : null;

  const candidateExtensionDocs = React.useMemo(() => {
    if (!outcomeDialogPlan) return [];
    return selfServiceDocuments.filter(
      (doc) =>
        doc.doc_emp_id === outcomeDialogPlan.ppl_emp_id &&
        doc.doc_status !== "DISPOSED"
    );
  }, [outcomeDialogPlan, selfServiceDocuments]);

  const extensionDocSelectItems = React.useMemo(() => {
    const items: Record<string, string> = {
      [NO_EXTENSION_DOC_VALUE]:
        "No bilateral extension document linked (tests Mariwasa 422)",
    };
    for (const doc of candidateExtensionDocs) {
      const typeLabel = doc.doc_type
        ? VAULT_DOCUMENT_TYPE_LABELS[doc.doc_type]
        : "201 Document";
      items[doc.doc_id] =
        `${doc.doc_id} · ${typeLabel} (${doc.doc_status})`;
    }
    return items;
  }, [candidateExtensionDocs]);

  const handleOpenOutcomeDialog = (plan: WorkspaceProbationPlan) => {
    setOutcomeDialogPlanId(plan.ppl_id);
    setSelectedOutcome("REGULARIZE");
    setExtendedEndDate(addCalendarDaysIso(plan.ppl_ceiling_end_date, 30));
    setExtensionDocId(NO_EXTENSION_DOC_VALUE);
    setOutcomeNotes(plan.evl_outcome_notes ?? "");
    setConfirmationChecked(false);
    setDialogError(null);
  };

  const handleCloseOutcomeDialog = (open: boolean) => {
    if (!open) {
      setOutcomeDialogPlanId(null);
      setConfirmationChecked(false);
      setDialogError(null);
    }
  };

  const handleTestOutOfOuFetch403 = () => {
    const financePlan =
      probationPlans.find(
        (plan) => !isOuWithinActorScope(activeMember, plan.ppl_ou_id, orgUnits)
      ) ?? probationPlans[probationPlans.length - 1];

    const probe = evaluateOutOfOuScopeProbe({
      actor: activeMember,
      targetOuId: financePlan?.ppl_ou_id ?? "ou-finance",
      requestedRecordId: financePlan?.ppl_id ?? "ppl-003",
      orgUnits,
    });

    if (!probe.allowed) {
      setOuProbe403Alert({
        code: probe.code,
        message: probe.message,
      });
      onNotify({
        tone: "error",
        code: probe.code,
        message: probe.message,
      });
    }
  };

  const handleTestMutateLockedCriteria = (pplId: string) => {
    const result = attemptLockedCriteriaMutation(pplId);
    setLocked409Alert({
      pplId,
      code: result.code ?? "409_DAY1_STANDARDS_IMMUTABLE",
      message: result.message,
    });
    onNotify({
      tone: "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSubmitOutcome = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!outcomeDialogPlan) return;

    const result = commitProbationOutcome({
      pplId: outcomeDialogPlan.ppl_id,
      finalOutcome: selectedOutcome,
      extendedEndDate:
        selectedOutcome === "EXTEND_PROBATION" ? extendedEndDate : null,
      extensionDocId:
        selectedOutcome === "EXTEND_PROBATION" &&
        extensionDocId !== NO_EXTENSION_DOC_VALUE
          ? extensionDocId
          : null,
      outcomeNotes,
      confirmationChecked,
    });

    if (!result.ok) {
      setDialogError({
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

    setDialogError(null);
    setOutcomeDialogPlanId(null);
    setConfirmationChecked(false);
    onNotify({
      tone: "success",
      message: result.icmcPostCeilingWarning
        ? `${result.message} ${result.icmcPostCeilingWarning}`
        : result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Scoped HRBP OU Isolation Banner + Fail-Closed 403 Probe */}
      {activeMember.isOuScopedHr && (
        <div className="flex flex-col gap-3 rounded-xl border border-brand-teal/35 bg-brand-teal-subtle/60 p-4 text-xs text-accent-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="mt-0.5 size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold">
                OU-Scoped Probation Isolation Active ({activeMember.primaryOuPath}
                )
              </p>
              <p className="leading-relaxed text-foreground">
                Showing {scopedPlans.length} active probation{" "}
                {scopedPlans.length === 1 ? "plan" : "plans"} inside your
                assigned division. {hiddenOutOfOuCount} out-of-OU Finance &amp;
                Executive{" "}
                {hiddenOutOfOuCount === 1 ? "record is" : "records are"}{" "}
                strictly hidden.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={handleTestOutOfOuFetch403}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
          >
            <ShieldAlert className="size-4" aria-hidden="true" />
            <span>Test Out-of-OU Probation Fetch (403)</span>
          </Button>
        </div>
      )}

      {ouProbe403Alert && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-mono text-[11px] font-semibold">
              {ouProbe403Alert.code}
            </p>
            <p className="leading-relaxed">{ouProbe403Alert.message}</p>
          </div>
        </div>
      )}

      {/* Main OU-Scoped Triage Table */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Active Probationers &amp; Statutory Escalations
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Live-synced with Team Floor supervisor recommendations and
                employee e-acknowledgment receipts from My Workspace. Reference
                date:{" "}
                <span className="font-mono font-semibold text-foreground">
                  {WORKSPACE_REFERENCE_DATE_ISO}
                </span>
                .
              </CardDescription>
            </div>

            <Badge
              variant="outline"
              className="w-fit rounded-full border-border bg-surface-subtle px-3 py-1 font-mono text-xs font-medium text-foreground"
            >
              {scopedPlans.length} in scope
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border/60 hover:bg-transparent">
                <TableHead className="px-5 text-xs font-semibold text-muted-foreground">
                  Employee &amp; Unit
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Day Progress &amp; Ceiling
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Statutory Triage
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Supervisor / Employee Sync
                </TableHead>
                <TableHead className="px-5 text-right text-xs font-semibold text-muted-foreground">
                  Action
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scopedPlans.map((plan) => {
                const emp = employeeById.get(plan.ppl_emp_id);
                const unit = unitById.get(plan.ppl_ou_id);
                const triage = computeProbationTriageState(
                  plan,
                  WORKSPACE_REFERENCE_DATE_ISO,
                  probationMilestones
                );
                const sevMeta = SEVERITY_BADGE_META[triage.triageSeverity];
                const SevIcon = sevMeta.Icon;
                const progressPct = Math.min(
                  100,
                  Math.round((triage.elapsedDays / plan.ppl_ceiling_days) * 100)
                );

                return (
                  <TableRow key={plan.ppl_id} className="border-border/50">
                    <TableCell className="px-5 py-4 align-top whitespace-normal">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-foreground">
                          {emp?.emp_legal_full_name ?? plan.ppl_emp_id}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {emp?.emp_code ?? plan.ppl_emp_id} · {plan.ppl_id} ·{" "}
                          {plan.ppl_track_code}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {unit?.ou_name ?? plan.ppl_ou_id}{" "}
                          <code className="font-mono text-[10px] text-brand-teal">
                            {unit?.ou_materialized_path ?? ""}
                          </code>
                        </p>
                      </div>
                    </TableCell>

                    <TableCell className="min-w-48 py-4 align-top whitespace-normal">
                      <div className="space-y-2">
                        <Progress
                          value={progressPct}
                          aria-label={`Probation day ${triage.elapsedDays} of ${plan.ppl_ceiling_days} for ${emp?.emp_legal_full_name ?? plan.ppl_emp_id}`}
                          className="gap-1.5 [&_[data-slot=progress-track]]:h-1.5"
                        >
                          <ProgressLabel className="font-mono text-xs font-semibold text-foreground">
                            Day {triage.elapsedDays} / {plan.ppl_ceiling_days}
                          </ProgressLabel>
                          <ProgressValue className="font-mono text-[11px] text-muted-foreground" />
                        </Progress>
                        <p className="text-xs text-muted-foreground">
                          Ceiling{" "}
                          <span className="font-mono font-semibold text-foreground">
                            {triage.effectiveEndDate}
                          </span>{" "}
                          {triage.daysPastCeiling > 0
                            ? `(+${triage.daysPastCeiling}d past)`
                            : `(${triage.daysRemaining}d left)`}
                        </p>
                        {plan.ppl_extended_end_date && (
                          <p className="font-mono text-[11px] font-semibold text-brand-indigo">
                            Extended via {plan.ppl_extension_doc_id}
                          </p>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="py-4 align-top whitespace-normal">
                      <div className="flex flex-col items-start gap-1.5">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            sevMeta.className
                          )}
                        >
                          <SevIcon
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{sevMeta.label}</span>
                        </span>

                        {plan.evl_final_outcome && (
                          <Badge
                            variant="outline"
                            className="rounded-md border-status-working-border bg-status-working-bg/50 font-mono text-[10px] font-semibold text-status-working-fg"
                          >
                            {plan.evl_final_outcome}
                          </Badge>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="max-w-xs py-4 align-top whitespace-normal">
                      <div className="space-y-1 text-xs">
                        <p className="text-muted-foreground">
                          Manager:{" "}
                          <span className="font-mono font-semibold text-foreground">
                            {plan.evl_manager_recommendation ?? "Pending"}
                          </span>
                        </p>
                        <p className="text-muted-foreground">
                          Employee Ack:{" "}
                          <span
                            className={cn(
                              "font-semibold",
                              plan.evl_acknowledged_at
                                ? "text-status-working-fg"
                                : "text-muted-foreground"
                            )}
                          >
                            {plan.evl_acknowledged_at
                              ? `Signed (${plan.evl_acknowledgment_signature})`
                              : "Awaiting /me E-Ack"}
                          </span>
                        </p>
                      </div>
                    </TableCell>

                    <TableCell className="px-5 py-4 text-right align-top">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setInspectedPlanId(plan.ppl_id);
                            setLocked409Alert(null);
                          }}
                          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                        >
                          Inspect Dossier
                        </Button>
                        <Button
                          type="button"
                          onClick={() => handleOpenOutcomeDialog(plan)}
                          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold"
                        >
                          Commit Outcome
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* =====================================================================
       * MASTER-DETAIL SHEET: Sealed Day-1 Criteria (409) + /team & /me Sync
       * =================================================================== */}
      <Sheet
        open={inspectedPlan !== null}
        onOpenChange={(open) => {
          if (!open) {
            setInspectedPlanId(null);
            setLocked409Alert(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-xl"
        >
          {inspectedPlan && inspectedEmployee && inspectedTriage && (
            <>
              <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className="font-mono text-[11px] font-semibold"
                  >
                    {inspectedPlan.ppl_id} · {inspectedPlan.ppl_track_code}
                  </Badge>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                      SEVERITY_BADGE_META[inspectedTriage.triageSeverity]
                        .className
                    )}
                  >
                    {SEVERITY_BADGE_META[inspectedTriage.triageSeverity].label}
                  </Badge>
                </div>
                <SheetTitle className="pt-1 font-heading text-lg font-semibold text-foreground">
                  {inspectedEmployee.emp_legal_full_name} (
                  {inspectedEmployee.emp_code})
                </SheetTitle>
                <SheetDescription className="text-xs leading-relaxed">
                  Start{" "}
                  <span className="font-mono text-foreground">
                    {inspectedPlan.ppl_actual_start_date}
                  </span>{" "}
                  · Ceiling{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {inspectedTriage.effectiveEndDate}
                  </span>{" "}
                  · Day {inspectedTriage.elapsedDays} /{" "}
                  {inspectedPlan.ppl_ceiling_days}
                </SheetDescription>
              </SheetHeader>

              <div className="space-y-5 px-6 py-5">
                {/* 1. Sealed Day-1 Criteria + 409 Mutation Probe */}
                <section className="space-y-3 rounded-xl border border-border/80 bg-surface-subtle/40 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <FileLock2
                          className="size-4 text-brand-indigo"
                          aria-hidden="true"
                        />
                        <span>Locked Day-1 Regularization Criteria</span>
                      </h3>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Envelope {inspectedPlan.ppl_signed_esg_id} ·{" "}
                        {inspectedPlan.ppl_locked_criteria_sha256}
                      </p>
                    </div>
                    <Badge
                      variant="secondary"
                      className="rounded-full border border-brand-indigo/30 bg-brand-indigo-subtle px-2.5 py-0.5 font-mono text-[10px] font-semibold text-brand-indigo"
                    >
                      409 IMMUTABLE
                    </Badge>
                  </div>

                  <ul className="divide-y divide-border/60 rounded-lg border border-border/70 bg-card px-3.5">
                    {inspectedPlan.ppl_locked_criteria_json.items.map(
                      (item) => (
                        <li
                          key={item.criterionCode}
                          className="flex items-start justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="space-y-0.5">
                            <p className="font-medium text-foreground">
                              {item.domain}{" "}
                              <span className="font-mono text-[10px] text-muted-foreground">
                                ({item.criterionCode})
                              </span>
                            </p>
                            <p className="text-muted-foreground">
                              {item.targetMetric}
                            </p>
                          </div>
                          <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-mono font-semibold text-foreground">
                            {item.weightPercent}%
                          </span>
                        </li>
                      )
                    )}
                  </ul>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      handleTestMutateLockedCriteria(inspectedPlan.ppl_id)
                    }
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  >
                    <Lock
                      className="size-3.5 text-brand-indigo"
                      aria-hidden="true"
                    />
                    <span>Test Mutate Locked Criteria (409)</span>
                  </Button>

                  {locked409Alert?.pplId === inspectedPlan.ppl_id && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                    >
                      <ShieldAlert
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="space-y-0.5">
                        <p className="font-mono text-[11px] font-semibold">
                          {locked409Alert.code}
                        </p>
                        <p className="leading-relaxed">
                          {locked409Alert.message}
                        </p>
                      </div>
                    </div>
                  )}
                </section>

                {/* 2. Live Supervisor Notes (/team) & Employee E-Ack (/me) */}
                <section className="space-y-3 rounded-xl border border-border/80 bg-card p-4 text-xs">
                  <h3 className="text-sm font-semibold text-foreground">
                    Live Supervisor &amp; Employee Evaluation Sync
                  </h3>
                  <dl className="divide-y divide-border/60">
                    <div className="py-2.5">
                      <dt className="font-medium text-muted-foreground">
                        Supervisor Recommendation (from Team Floor)
                      </dt>
                      <dd className="mt-1 space-y-1 text-foreground">
                        <p className="font-mono font-semibold">
                          {inspectedPlan.evl_manager_recommendation ??
                            "No supervisor recommendation submitted yet"}
                        </p>
                        {inspectedPlan.evl_supervisor_notes && (
                          <p className="leading-relaxed text-muted-foreground">
                            &ldquo;{inspectedPlan.evl_supervisor_notes}&rdquo;
                          </p>
                        )}
                      </dd>
                    </div>
                    <div className="py-2.5">
                      <dt className="font-medium text-muted-foreground">
                        Employee E-Acknowledgment (from My Workspace)
                      </dt>
                      <dd className="mt-1 text-foreground">
                        {inspectedPlan.evl_acknowledged_at ? (
                          <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-status-working-fg">
                            <FileCheck2
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>
                              Signed by{" "}
                              {inspectedPlan.evl_acknowledgment_signature} at{" "}
                              <span className="font-mono">
                                {inspectedPlan.evl_acknowledged_at}
                              </span>{" "}
                              ({inspectedPlan.evl_acknowledgment_receipt_doc_id}
                              )
                            </span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            Awaiting employee RA 8792 e-acknowledgment on /me.
                          </span>
                        )}
                      </dd>
                    </div>
                    <div className="py-2.5">
                      <dt className="font-medium text-muted-foreground">
                        Final Statutory Outcome
                      </dt>
                      <dd className="mt-1 font-mono font-semibold text-foreground">
                        {inspectedPlan.evl_final_outcome ? (
                          <span>
                            {inspectedPlan.evl_final_outcome} (by{" "}
                            {inspectedPlan.evl_finalized_by_mem_id} ·{" "}
                            {inspectedPlan.evl_finalized_at_utc})
                          </span>
                        ) : (
                          <span className="font-sans font-normal text-muted-foreground">
                            Pending HR / Owner written determination
                          </span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>

                {/* 3. Milestone Timeline */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Milestone Schedule ({inspectedMilestones.length})
                  </h3>
                  <ol className="divide-y divide-border/60 rounded-xl border border-border/80 bg-card px-4">
                    {inspectedMilestones.map((evl) => (
                      <li key={evl.evl_id} className="space-y-1 py-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            Day {evl.evl_day_offset} · {evl.evl_title}
                          </span>
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                            {evl.evl_kind} · {evl.evl_due_date}
                          </span>
                        </div>
                        <p className="text-muted-foreground">
                          {evl.evl_summary}
                        </p>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>

              <SheetFooter className="flex-row gap-2 border-t border-border/60 bg-muted/30 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setInspectedPlanId(null)}
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
                >
                  Close
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    const target = inspectedPlan;
                    setInspectedPlanId(null);
                    handleOpenOutcomeDialog(target);
                  }}
                  className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-1.5 rounded-lg text-xs font-semibold"
                >
                  <ClipboardCheck className="size-4" aria-hidden="true" />
                  <span>Commit Statutory Outcome</span>
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* =====================================================================
       * COMMIT FINAL STATUTORY OUTCOME DIALOG (All 4 Enums + Mariwasa 422 + ICMC)
       * =================================================================== */}
      <Dialog
        open={outcomeDialogPlan !== null}
        onOpenChange={handleCloseOutcomeDialog}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6 sm:max-w-xl">
          {outcomeDialogPlan && outcomeDialogEmployee && outcomeDialogTriage && (
            <>
              <DialogHeader>
                <DialogTitle className="font-heading text-lg font-semibold text-foreground">
                  Commit Final Statutory Probation Outcome
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  {outcomeDialogEmployee.emp_legal_full_name} (
                  {outcomeDialogEmployee.emp_code}) · Day{" "}
                  {outcomeDialogTriage.elapsedDays} of{" "}
                  {outcomeDialogPlan.ppl_ceiling_days} · Ceiling{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {outcomeDialogPlan.ppl_ceiling_end_date}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSubmitOutcome} className="space-y-4">
                <fieldset className="space-y-2">
                  <legend className="text-xs font-semibold text-foreground">
                    Statutory Outcome (probationOutcomeEnum)
                  </legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {OUTCOME_OPTIONS.map((option) => {
                      const active = selectedOutcome === option.value;
                      return (
                        <Button
                          key={option.value}
                          type="button"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          onClick={() => {
                            setSelectedOutcome(option.value);
                            setDialogError(null);
                          }}
                          className={cn(
                            "min-h-11 h-auto scroll-mt-24 flex-col items-start gap-0.5 rounded-lg px-3.5 py-2.5 text-left whitespace-normal",
                            !active &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          <span className="text-xs font-semibold">
                            {option.label}
                          </span>
                          <span
                            className={cn(
                              "font-mono text-[10px]",
                              active
                                ? "text-primary-foreground/85"
                                : "text-muted-foreground"
                            )}
                          >
                            {option.value}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </fieldset>

                {/* ICMC Legal-Risk Callout when NON_REGULARIZE is selected past Day 180 */}
                {selectedOutcome === "NON_REGULARIZE" &&
                  outcomeDialogTriage.isAutoRegularizedRisk && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p className="font-mono text-[11px] font-semibold">
                          ICMC DOCTRINE LEGAL RISK · DAY{" "}
                          {outcomeDialogTriage.elapsedDays} (+
                          {outcomeDialogTriage.daysPastCeiling}d PAST CEILING)
                        </p>
                        <p className="leading-relaxed">
                          Under Labor Code Art. 296 and the{" "}
                          <em>International Catholic Migration Commission</em>{" "}
                          doctrine, an employee allowed to work beyond the
                          180-day ceiling is deemed regular by operation of law.
                          Serving{" "}
                          <code className="font-mono font-semibold">
                            NON_REGULARIZE
                          </code>{" "}
                          after{" "}
                          <span className="font-mono">
                            {outcomeDialogPlan.ppl_ceiling_end_date}
                          </span>{" "}
                          carries high illegal-dismissal exposure; obtain legal
                          counsel sign-off before proceeding.
                        </p>
                      </div>
                    </div>
                  )}

                {/* Mariwasa Bilateral Extension Controls */}
                {selectedOutcome === "EXTEND_PROBATION" && (
                  <div className="space-y-3 rounded-xl border border-brand-indigo/30 bg-primary-subtle/40 p-4">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-brand-indigo">
                        Mariwasa Bilateral Extension Guardrails
                      </p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Must be executed strictly before{" "}
                        <span className="font-mono font-semibold text-foreground">
                          {outcomeDialogPlan.ppl_ceiling_end_date}
                        </span>{" "}
                        and linked to a bilaterally e-signed{" "}
                        <code className="font-mono text-[11px] text-foreground">
                          PROBATION_EXTENSION
                        </code>{" "}
                        document in the 201 Vault.
                      </p>
                    </div>

                    {WORKSPACE_REFERENCE_DATE_ISO >=
                      outcomeDialogPlan.ppl_ceiling_end_date && (
                      <div
                        role="alert"
                        className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                      >
                        <strong>Pre-Expiry Window Closed:</strong> Ceiling{" "}
                        <span className="font-mono">
                          {outcomeDialogPlan.ppl_ceiling_end_date}
                        </span>{" "}
                        has already passed. Submitting will trigger{" "}
                        <code className="font-mono font-semibold">
                          422_EXTENSION_REQUIRES_PRE_EXPIRY
                        </code>
                        .
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="extension-doc-select"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Bilateral Extension Agreement (201 Vault Document)
                      </label>
                      <Select
                        items={extensionDocSelectItems}
                        value={extensionDocId}
                        onValueChange={(value) => {
                          if (value) {
                            setExtensionDocId(value);
                            setDialogError(null);
                          }
                        }}
                      >
                        <SelectTrigger
                          id="extension-doc-select"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                        >
                          <SelectValue placeholder="Select bilateral extension document" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(extensionDocSelectItems).map(
                            ([val, label]) => (
                              <SelectItem key={val} value={val}>
                                {label}
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="extended-end-date-input"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Extended Probation End Date (must exceed{" "}
                        {outcomeDialogPlan.ppl_ceiling_end_date})
                      </label>
                      <input
                        id="extended-end-date-input"
                        type="date"
                        value={extendedEndDate}
                        onChange={(e) => {
                          setExtendedEndDate(e.target.value);
                          setDialogError(null);
                        }}
                        className={cn(INPUT_CLASS, "font-mono")}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="probation-outcome-notes"
                    className="block text-xs font-semibold text-foreground"
                  >
                    HR Statutory Determination Notes (optional)
                  </label>
                  <textarea
                    id="probation-outcome-notes"
                    rows={3}
                    value={outcomeNotes}
                    onChange={(e) => setOutcomeNotes(e.target.value)}
                    placeholder="Record due-process notice delivery details or rubric assessment summary..."
                    className="w-full min-h-20 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-ring"
                  />
                </div>

                {/* Unchecked-by-default statutory confirmation checkbox */}
                <div className="flex items-start gap-3 rounded-xl border border-border/70 bg-muted/40 p-3.5">
                  <Checkbox
                    id="probation-statutory-confirm"
                    checked={confirmationChecked}
                    onCheckedChange={(checked) => {
                      setConfirmationChecked(checked);
                      setDialogError(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="probation-statutory-confirm"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    I confirm this statutory determination is grounded in the
                    locked Day-1 criteria (
                    <code className="font-mono text-[11px]">
                      {outcomeDialogPlan.ppl_locked_criteria_sha256}
                    </code>
                    ) under Philippine Labor Code Art. 296 and authorize
                    recording an immutable audit entry.
                  </label>
                </div>

                {dialogError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
                  >
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      {dialogError.code && (
                        <p className="font-mono text-[11px] font-semibold">
                          {dialogError.code}
                        </p>
                      )}
                      <p className="leading-relaxed">{dialogError.message}</p>
                    </div>
                  </div>
                )}

                <DialogFooter className="-mx-6 -mb-6 mt-2 border-t border-border/60 bg-muted/40 px-6 py-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleCloseOutcomeDialog(false)}
                    className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                  >
                    <ClipboardCheck className="size-4" aria-hidden="true" />
                    <span>Commit {selectedOutcome}</span>
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
