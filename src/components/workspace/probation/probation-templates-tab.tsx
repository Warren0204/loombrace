"use client";

import * as React from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  Layers,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  ShieldAlert,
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
import type { ProbationNoticePayload } from "@/components/workspace/probation-oversight-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type {
  ProbationTemplateJurisdiction,
  ProbationTemplateMilestone,
  WorkspaceProbationTemplate,
} from "@/lib/fixtures/workspace-probation-compliance";
import type {
  ProbationCriteriaItem,
  ProbationMilestoneKind,
} from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import { PH_STATUTORY_PROBATION_CAP_DAYS } from "@/lib/workspace/probation-compliance";

export interface ProbationTemplatesTabProps {
  readonly onNotify: (notice: ProbationNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const JURISDICTION_ITEMS: Record<ProbationTemplateJurisdiction, string> = {
  PH: "Philippines (Labor Code Art. 296 · <= 180d cap)",
  GLOBAL: "Global Remote (30–365 days)",
};

const MILESTONE_KIND_ITEMS: Record<ProbationMilestoneKind, string> = {
  CHECK_IN: "CHECK_IN (Coaching)",
  FORMAL_EVALUATION: "FORMAL_EVALUATION",
};

export function ProbationTemplatesTab({
  onNotify,
}: ProbationTemplatesTabProps) {
  const { activeMember, probationTemplates, saveProbationTemplate } =
    useWorkspaceState();

  const canManageTemplates = activeMember.capabilities.has(
    "probation.templates.manage"
  );

  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [editingPrbId, setEditingPrbId] = React.useState<string | null>(null);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [jurisdiction, setJurisdiction] =
    React.useState<ProbationTemplateJurisdiction>("PH");
  const [maxDurationDays, setMaxDurationDays] = React.useState("180");
  const [description, setDescription] = React.useState("");
  const [milestones, setMilestones] = React.useState<
    ProbationTemplateMilestone[]
  >([]);
  const [criteria, setCriteria] = React.useState<ProbationCriteriaItem[]>([]);
  const [formError, setFormError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [scopedGuardAlert, setScopedGuardAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const rubricSum = React.useMemo(
    () => criteria.reduce((sum, item) => sum + (item.weightPercent || 0), 0),
    [criteria]
  );

  const openCreateSheet = () => {
    setEditingPrbId(null);
    setCode("PH_TECH_150");
    setName("PH Engineering Probation Track");
    setJurisdiction("PH");
    setMaxDurationDays("180");
    setDescription(
      "Engineering probation rubric with Month-1 architecture check-in, Month-3 delivery review, and Day-150 formal regularization gate."
    );
    setMilestones([
      { dayOffset: 30, kind: "CHECK_IN", title: "Day-30 Onboarding Check-In" },
      {
        dayOffset: 90,
        kind: "CHECK_IN",
        title: "Day-90 Delivery Calibration Check-In",
      },
      {
        dayOffset: 150,
        kind: "FORMAL_EVALUATION",
        title: "Day-150 Formal Regularization Review",
      },
    ]);
    setCriteria([
      {
        criterionCode: "ENG-QUAL",
        domain: "Code Quality & Reliability",
        targetMetric: "Pass peer review and automated quality gates cleanly.",
        weightPercent: 50,
      },
      {
        criterionCode: "ENG-SEC",
        domain: "Security & Privacy Hygiene",
        targetMetric: "Zero secrets leakage and strict access-control compliance.",
        weightPercent: 50,
      },
    ]);
    setFormError(null);
    setSheetOpen(true);
  };

  const openEditSheet = (tpl: WorkspaceProbationTemplate) => {
    setEditingPrbId(tpl.prb_id);
    setCode(tpl.prb_code);
    setName(tpl.prb_name);
    setJurisdiction(tpl.prb_jurisdiction);
    setMaxDurationDays(String(tpl.prb_max_duration_days));
    setDescription(tpl.prb_description);
    setMilestones(tpl.prb_milestones.map((m) => ({ ...m })));
    setCriteria(tpl.prb_rubric_criteria.map((c) => ({ ...c })));
    setFormError(null);
    setSheetOpen(true);
  };

  const handleTestReadOnly403 = () => {
    const result = saveProbationTemplate({
      prb_code: "SCOPED_ATTEMPT",
      prb_name: "Scoped HRBP Attempt",
      prb_jurisdiction: "PH",
      prb_max_duration_days: 180,
      prb_description: "Verifies global template write guard.",
      prb_milestones: [
        { dayOffset: 150, kind: "FORMAL_EVALUATION", title: "Formal Review" },
      ],
      prb_rubric_criteria: [
        {
          criterionCode: "QA-1",
          domain: "Quality",
          targetMetric: "Meet Day-1 rubric threshold.",
          weightPercent: 100,
        },
      ],
    });
    setScopedGuardAlert({
      code: result.code,
      message: result.message,
    });
    onNotify({
      tone: "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSubmitTemplate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedDays = Number.parseInt(maxDurationDays, 10);

    const result = saveProbationTemplate({
      editingPrbId,
      prb_code: code,
      prb_name: name,
      prb_jurisdiction: jurisdiction,
      prb_max_duration_days: Number.isFinite(parsedDays) ? parsedDays : 0,
      prb_description: description,
      prb_milestones: milestones,
      prb_rubric_criteria: criteria,
    });

    if (!result.ok) {
      setFormError({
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

    setFormError(null);
    setSheetOpen(false);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold text-foreground">
            Global Probation Cadence Templates
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Standardized tracks enforcing the Philippine{" "}
            <strong className="text-foreground">
              {PH_STATUTORY_PROBATION_CAP_DAYS}-day maximum cap
            </strong>{" "}
            (Labor Code Art. 296), clear{" "}
            <code className="font-mono text-[11px] text-foreground">
              CHECK_IN
            </code>{" "}
            vs.{" "}
            <code className="font-mono text-[11px] text-foreground">
              FORMAL_EVALUATION
            </code>{" "}
            milestones, and 100% Day-1 rubric weight totals.
          </p>
        </div>

        {canManageTemplates ? (
          <Button
            type="button"
            onClick={openCreateSheet}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Create Custom Template</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={handleTestReadOnly403}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
          >
            <Lock className="size-4" aria-hidden="true" />
            <span>Test Global Template Write (403)</span>
          </Button>
        )}
      </div>

      {/* Read-Only Notice for Scoped HRBP */}
      {!canManageTemplates && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-surface-subtle/60 p-4 text-xs leading-relaxed text-muted-foreground"
        >
          <Lock
            className="mt-0.5 size-4 shrink-0 text-brand-indigo"
            aria-hidden="true"
          />
          <p>
            <strong className="font-semibold text-foreground">
              Read-Only Global Templates ({activeMember.grp_code}):
            </strong>{" "}
            Scoped HR Business Partners may inspect organization-wide probation
            templates for their assigned units, but creating or modifying global
            templates requires{" "}
            <code className="font-mono text-foreground">
              probation.templates.manage
            </code>{" "}
            (ORG_OWNER or Global PEOPLE_ADMIN; blocked with{" "}
            <code className="font-mono text-foreground">
              403_GLOBAL_TEMPLATE_READ_ONLY
            </code>
            ).
          </p>
        </div>
      )}

      {scopedGuardAlert && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs text-status-overbreak-fg"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            {scopedGuardAlert.code && (
              <p className="font-mono text-[11px] font-semibold">
                {scopedGuardAlert.code}
              </p>
            )}
            <p className="leading-relaxed">{scopedGuardAlert.message}</p>
          </div>
        </div>
      )}

      {/* Template Cards Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {probationTemplates.map((tpl) => {
          const totalWeight = tpl.prb_rubric_criteria.reduce(
            (sum, item) => sum + item.weightPercent,
            0
          );

          return (
            <Card
              key={tpl.prb_id}
              className="flex flex-col justify-between overflow-hidden border border-border/80 bg-card shadow-xs ring-0"
            >
              <div>
                <CardHeader className="border-b border-border/60 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="rounded-md border-border bg-surface-subtle font-mono text-[11px] font-semibold text-foreground"
                        >
                          {tpl.prb_code}
                        </Badge>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                            tpl.prb_jurisdiction === "PH"
                              ? "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo"
                              : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                          )}
                        >
                          {tpl.prb_jurisdiction} · {tpl.prb_max_duration_days}d
                          cap
                        </Badge>
                        {!tpl.prb_is_system && (
                          <Badge
                            variant="outline"
                            className="rounded-full border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                          >
                            Custom
                          </Badge>
                        )}
                      </div>
                      <CardTitle className="pt-1 text-base font-semibold text-foreground">
                        {tpl.prb_name}
                      </CardTitle>
                    </div>

                    {canManageTemplates && !tpl.prb_is_system && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => openEditSheet(tpl)}
                        className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </Button>
                    )}
                  </div>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    {tpl.prb_description}
                  </CardDescription>
                </CardHeader>

                <CardContent className="divide-y divide-border/60 p-0">
                  <div className="space-y-2 p-5">
                    <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                      Milestones ({tpl.prb_milestones.length})
                    </p>
                    <ul className="space-y-1.5">
                      {tpl.prb_milestones.map((m, idx) => (
                        <li
                          key={`${tpl.prb_id}-m-${idx}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="flex items-center gap-1.5 text-foreground">
                            {m.kind === "FORMAL_EVALUATION" ? (
                              <ClipboardCheck
                                className="size-3.5 shrink-0 text-brand-indigo"
                                aria-hidden="true"
                              />
                            ) : (
                              <MessageSquare
                                className="size-3.5 shrink-0 text-brand-teal"
                                aria-hidden="true"
                              />
                            )}
                            <span>
                              <strong className="font-mono">
                                Day {m.dayOffset}
                              </strong>{" "}
                              · {m.title}
                            </span>
                          </span>
                          <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                            {m.kind}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                        Day-1 Rubric Criteria
                      </p>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-status-working-fg">
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                        <span>{totalWeight}% Total</span>
                      </span>
                    </div>
                    <ul className="space-y-1.5 text-xs">
                      {tpl.prb_rubric_criteria.map((item) => (
                        <li
                          key={item.criterionCode}
                          className="flex items-start justify-between gap-3"
                        >
                          <span className="text-muted-foreground">
                            <strong className="font-medium text-foreground">
                              {item.domain}
                            </strong>{" "}
                            <span className="font-mono text-[10px]">
                              ({item.criterionCode})
                            </span>
                          </span>
                          <span className="shrink-0 font-mono font-semibold text-foreground tabular-nums">
                            {item.weightPercent}%
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </CardContent>
              </div>
            </Card>
          );
        })}
      </div>

      {/* =====================================================================
       * CREATE / EDIT CUSTOM TEMPLATE SHEET
       * =================================================================== */}
      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open) setFormError(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-xl"
        >
          <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
            <SheetTitle className="flex items-center gap-2 font-heading text-lg font-semibold">
              <Layers
                className="size-5 text-brand-indigo"
                aria-hidden="true"
              />
              <span>
                {editingPrbId
                  ? "Edit Custom Probation Template"
                  : "Create Custom Probation Template"}
              </span>
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed">
              Enforces the Philippine 180-day statutory cap (
              <code className="font-mono">422_PH_180_DAY_CAP_EXCEEDED</code>)
              and strict 100% Day-1 rubric weight totals.
            </SheetDescription>
          </SheetHeader>

          <form
            id="probation-template-form"
            onSubmit={handleSubmitTemplate}
            noValidate
            className="space-y-4 px-6 py-5"
          >
            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs text-status-overbreak-fg"
              >
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  {formError.code && (
                    <p className="font-mono text-[11px] font-semibold">
                      {formError.code}
                    </p>
                  )}
                  <p className="leading-relaxed">{formError.message}</p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="prb-code-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Template Code (prb_code)
                </label>
                <input
                  id="prb-code-input"
                  type="text"
                  required
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="PH_TECH_150"
                  className={cn(INPUT_CLASS, "font-mono uppercase")}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="prb-duration-input"
                  className="block text-xs font-semibold text-foreground"
                >
                  Max Duration Days (prb_max_duration_days)
                </label>
                <input
                  id="prb-duration-input"
                  type="number"
                  min={1}
                  max={365}
                  required
                  value={maxDurationDays}
                  onChange={(e) => {
                    setMaxDurationDays(e.target.value);
                    setFormError(null);
                  }}
                  className={cn(INPUT_CLASS, "font-mono")}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="prb-name-input"
                className="block text-xs font-semibold text-foreground"
              >
                Template Display Name
              </label>
              <input
                id="prb-name-input"
                type="text"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormError(null);
                }}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="prb-jurisdiction-select"
                className="block text-xs font-semibold text-foreground"
              >
                Statutory Jurisdiction
              </label>
              <Select
                items={JURISDICTION_ITEMS}
                value={jurisdiction}
                onValueChange={(value) => {
                  if (value === "PH" || value === "GLOBAL") {
                    setJurisdiction(value);
                    setFormError(null);
                  }
                }}
              >
                <SelectTrigger
                  id="prb-jurisdiction-select"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PH">{JURISDICTION_ITEMS.PH}</SelectItem>
                  <SelectItem value="GLOBAL">
                    {JURISDICTION_ITEMS.GLOBAL}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="prb-description-input"
                className="block text-xs font-semibold text-foreground"
              >
                Description
              </label>
              <textarea
                id="prb-description-input"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full min-h-16 scroll-mt-24 rounded-lg border border-input bg-card p-3 text-xs leading-relaxed text-foreground focus-visible:border-ring"
              />
            </div>

            {/* Milestones Editor */}
            <div className="space-y-2 rounded-xl border border-border/70 bg-surface-subtle/40 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  Milestones (CHECK_IN / FORMAL_EVALUATION)
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setMilestones((prev) => [
                      ...prev,
                      {
                        dayOffset: 120,
                        kind: "CHECK_IN",
                        title: "Mid-Track Coaching Review",
                      },
                    ])
                  }
                  className="min-h-9 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>Add Milestone</span>
                </Button>
              </div>

              <div className="space-y-2">
                {milestones.map((m, idx) => (
                  <div
                    key={`edit-m-${idx}`}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-border/60 bg-card p-2.5 sm:grid-cols-12"
                  >
                    <input
                      aria-label={`Milestone ${idx + 1} day offset`}
                      type="number"
                      min={1}
                      max={365}
                      value={m.dayOffset}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 1;
                        setMilestones((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, dayOffset: val } : row
                          )
                        );
                      }}
                      className="min-h-11 rounded-md border border-input bg-card px-2.5 font-mono text-xs sm:col-span-2"
                    />
                    <Select
                      items={MILESTONE_KIND_ITEMS}
                      value={m.kind}
                      onValueChange={(value) => {
                        if (
                          value === "CHECK_IN" ||
                          value === "FORMAL_EVALUATION"
                        ) {
                          setMilestones((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, kind: value } : row
                            )
                          );
                        }
                      }}
                    >
                      <SelectTrigger
                        aria-label={`Milestone ${idx + 1} kind`}
                        className="min-h-11 w-full rounded-md border-input bg-card px-2 text-xs data-[size=default]:h-11 sm:col-span-4"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CHECK_IN">CHECK_IN</SelectItem>
                        <SelectItem value="FORMAL_EVALUATION">
                          FORMAL_EVALUATION
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    <input
                      aria-label={`Milestone ${idx + 1} title`}
                      type="text"
                      value={m.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setMilestones((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, title: val } : row
                          )
                        );
                      }}
                      className="min-h-11 rounded-md border border-input bg-card px-2.5 text-xs sm:col-span-5"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`Remove milestone ${idx + 1}`}
                      onClick={() =>
                        setMilestones((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive sm:col-span-1"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* Rubric Weights Editor */}
            <div className="space-y-2 rounded-xl border border-border/70 bg-surface-subtle/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  Day-1 Rubric Weights (Must Sum to 100%)
                </p>
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold",
                    rubricSum === 100
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                  )}
                >
                  Sum: {rubricSum}%
                </span>
              </div>

              <div className="space-y-2">
                {criteria.map((item, idx) => (
                  <div
                    key={`edit-c-${idx}`}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-border/60 bg-card p-2.5 sm:grid-cols-12"
                  >
                    <input
                      aria-label={`Criterion ${idx + 1} domain`}
                      type="text"
                      value={item.domain}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCriteria((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, domain: val } : row
                          )
                        );
                      }}
                      className="min-h-11 rounded-md border border-input bg-card px-2.5 text-xs sm:col-span-5"
                    />
                    <input
                      aria-label={`Criterion ${idx + 1} target metric`}
                      type="text"
                      value={item.targetMetric}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCriteria((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, targetMetric: val } : row
                          )
                        );
                      }}
                      className="min-h-11 rounded-md border border-input bg-card px-2.5 text-xs sm:col-span-5"
                    />
                    <input
                      aria-label={`Criterion ${idx + 1} weight percent`}
                      type="number"
                      min={1}
                      max={100}
                      value={item.weightPercent}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 0;
                        setCriteria((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, weightPercent: val } : row
                          )
                        );
                        setFormError(null);
                      }}
                      className="min-h-11 rounded-md border border-input bg-card px-2 font-mono text-xs sm:col-span-2"
                    />
                  </div>
                ))}
              </div>
            </div>
          </form>

          <SheetFooter className="flex-row gap-2 border-t border-border/60 bg-muted/30 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSheetOpen(false)}
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="probation-template-form"
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
            >
              {editingPrbId ? "Save Template Changes" : "Create Template"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
