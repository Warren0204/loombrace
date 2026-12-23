"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Flag,
  Scale,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import {
  AI_GUARDRAIL_DOMAIN_LABELS,
  AI_GUARDRAIL_DOMAINS,
  COMPLIANCE_LEGAL_DISCLAIMER,
  GUARDRAIL_EXPLAINER_CATALOG,
  isGuardrailAllowedForPeopleManager,
  PEOPLE_MANAGER_ALLOWED_DOMAINS,
  type AiGuardrailDomain,
} from "@/lib/workspace/ai-compliance-explainer";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type { AiGuardrailExplanationDto } from "@/modules/ai-governance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

export interface GuardrailExplainerSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialDomain?: AiGuardrailDomain;
  readonly initialGuardrailCode?: string;
  readonly allowedDomains?: readonly AiGuardrailDomain[];
  readonly managerMode?: boolean;
  readonly onExplained?: (explanation: AiGuardrailExplanationDto) => void;
  readonly onFeedbackRecorded?: (explanation: AiGuardrailExplanationDto) => void;
}

interface GuardrailExplainerSheetBodyProps {
  readonly initialDomain: AiGuardrailDomain;
  readonly initialGuardrailCode?: string;
  readonly availableDomains: readonly AiGuardrailDomain[];
  readonly managerMode: boolean;
  readonly onExplained?: (explanation: AiGuardrailExplanationDto) => void;
  readonly onFeedbackRecorded?: (explanation: AiGuardrailExplanationDto) => void;
}

function getCatalogForDomain(
  domain: AiGuardrailDomain,
  managerMode: boolean
) {
  return GUARDRAIL_EXPLAINER_CATALOG.filter(
    (item) =>
      item.domain === domain &&
      (!managerMode || isGuardrailAllowedForPeopleManager(domain, item.code))
  );
}

function GuardrailExplainerSheetBody({
  initialDomain,
  initialGuardrailCode,
  availableDomains,
  managerMode,
  onExplained,
  onFeedbackRecorded,
}: GuardrailExplainerSheetBodyProps) {
  const safeInitialDomain = availableDomains.includes(initialDomain)
    ? initialDomain
    : (availableDomains[0] ?? "ATTENDANCE_BREAK");

  const initialOptions = getCatalogForDomain(safeInitialDomain, managerMode);
  const safeInitialCode =
    initialGuardrailCode &&
    initialOptions.some((o) => o.code === initialGuardrailCode)
      ? initialGuardrailCode
      : (initialOptions[0]?.code ?? "ART85_MEAL_FLOOR_60M");

  const [domain, setDomain] =
    React.useState<AiGuardrailDomain>(safeInitialDomain);
  const [guardrailCode, setGuardrailCode] =
    React.useState<string>(safeInitialCode);
  const [questionNote, setQuestionNote] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorAlert, setErrorAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [result, setResult] = React.useState<AiGuardrailExplanationDto | null>(
    null
  );
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  // Human review feedback state
  const [flagMode, setFlagMode] = React.useState(false);
  const [feedbackNote, setFeedbackNote] = React.useState("");
  const [feedbackSubmitting, setFeedbackSubmitting] = React.useState(false);

  const domainItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of availableDomains) {
      map[d] = AI_GUARDRAIL_DOMAIN_LABELS[d];
    }
    return map;
  }, [availableDomains]);

  const guardrailOptions = React.useMemo(
    () => getCatalogForDomain(domain, managerMode),
    [domain, managerMode]
  );

  const guardrailItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const opt of guardrailOptions) {
      map[opt.code] = `${opt.title} (${opt.code})`;
    }
    return map;
  }, [guardrailOptions]);

  const selectedCatalogEntry = guardrailOptions.find(
    (opt) => opt.code === guardrailCode
  );

  const handleDomainChange = (nextDomain: AiGuardrailDomain) => {
    setDomain(nextDomain);
    const nextOptions = getCatalogForDomain(nextDomain, managerMode);
    setGuardrailCode(nextOptions[0]?.code ?? "");
    setErrorAlert(null);
  };

  const handleGenerate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!guardrailCode) return;

    setSubmitting(true);
    setErrorAlert(null);
    setStatusMessage("Generating statutory and policy explanation...");
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly explanation?: AiGuardrailExplanationDto;
        readonly message?: string;
      }>("/api/workspace/ai/explain-guardrail", "POST", {
        domain,
        guardrailCode,
        ...(questionNote.trim().length > 0
          ? { questionNote: questionNote.trim() }
          : {}),
      });

      if (!res.ok || !res.data.explanation) {
        const msg =
          res.data.message ??
          "Unable to generate compliance guardrail explanation.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setResult(res.data.explanation);
      setFlagMode(false);
      setFeedbackNote("");
      setStatusMessage(
        res.data.message ?? "Compliance guardrail explanation ready."
      );
      onExplained?.(res.data.explanation);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitFeedback = async (
    feedbackStatus: "HELPFUL" | "FLAGGED_FOR_LEGAL_REVIEW"
  ) => {
    if (!result) return;
    const cleanedNote = feedbackNote.trim();
    if (feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW" && cleanedNote.length < 8) {
      setErrorAlert({
        code: "422_FEEDBACK_NOTE_REQUIRED",
        message:
          "Enter a sanitized review note of at least 8 characters when flagging for legal counsel review.",
      });
      return;
    }

    setFeedbackSubmitting(true);
    setErrorAlert(null);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly explanation?: AiGuardrailExplanationDto;
        readonly message?: string;
      }>(`/api/workspace/ai/explanations/${result.aieId}/feedback`, "POST", {
        feedbackStatus,
        ...(cleanedNote.length > 0 ? { feedbackNote: cleanedNote } : {}),
      });

      if (!res.ok || !res.data.explanation) {
        const msg =
          res.data.message ?? "Unable to record review feedback.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setResult(res.data.explanation);
      setFlagMode(false);
      setFeedbackNote("");
      const msg =
        res.data.message ??
        (feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW"
          ? "Explanation flagged for legal counsel review."
          : "Explanation marked helpful.");
      setStatusMessage(msg);
      onFeedbackRecorded?.(res.data.explanation);
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 px-4 pb-6">
      {/* Persistent Non-Legal-Advice Banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/55 p-3.5 text-xs leading-relaxed text-status-break-fg"
      >
        <Scale className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>{COMPLIANCE_LEGAL_DISCLAIMER}</p>
      </div>

      <form onSubmit={handleGenerate} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="explainer-domain-select"
              className="block text-xs font-semibold text-foreground"
            >
              Compliance Domain
            </label>
            <Select
              items={domainItems}
              value={domain}
              onValueChange={(value) => {
                if (
                  value &&
                  availableDomains.includes(value as AiGuardrailDomain)
                ) {
                  handleDomainChange(value as AiGuardrailDomain);
                }
              }}
            >
              <SelectTrigger
                id="explainer-domain-select"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableDomains.map((d) => (
                  <SelectItem key={d} value={d}>
                    {AI_GUARDRAIL_DOMAIN_LABELS[d]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="explainer-guardrail-select"
              className="block text-xs font-semibold text-foreground"
            >
              Guardrail or Rule Code
            </label>
            <Select
              items={guardrailItems}
              value={guardrailCode}
              onValueChange={(value) => {
                if (value) {
                  setGuardrailCode(value);
                  setErrorAlert(null);
                }
              }}
            >
              <SelectTrigger
                id="explainer-guardrail-select"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {guardrailOptions.map((opt) => (
                  <SelectItem key={opt.code} value={opt.code}>
                    {opt.title} ({opt.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {selectedCatalogEntry && (
          <p className="rounded-lg border border-border bg-surface-subtle/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {selectedCatalogEntry.shortDescription}
          </p>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="explainer-question-note"
            className="block text-xs font-semibold text-foreground"
          >
            Optional Scenario Context (No Names, IDs, or Medical Data)
          </label>
          <textarea
            id="explainer-question-note"
            rows={3}
            maxLength={600}
            value={questionNote}
            onChange={(e) => setQuestionNote(e.target.value)}
            aria-describedby="explainer-question-help"
            placeholder="Describe the general operational policy question without employee names, government IDs, emails, phone numbers, or medical results..."
            className={cn(INPUT_CLASS, "min-h-20 resize-y text-xs")}
          />
          <p
            id="explainer-question-help"
            className="text-[11px] leading-relaxed text-muted-foreground"
          >
            Inputs are automatically scrubbed of statutory IDs, emails, and
            phone numbers before logging. Clinical medical details are always
            blocked.
          </p>
        </div>

        <Button
          type="submit"
          disabled={submitting || !guardrailCode}
          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:w-auto"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          <span>
            {submitting
              ? "Generating Explanation..."
              : "Generate Explanation"}
          </span>
        </Button>
      </form>

      {/* Polite Status Announcement Region */}
      <div aria-live="polite" role="status" className="text-xs text-muted-foreground">
        {statusMessage && !errorAlert ? (
          <p className="rounded-lg border border-border bg-surface-subtle/60 px-3 py-2 text-foreground">
            {statusMessage}
          </p>
        ) : null}
      </div>

      {errorAlert && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-0.5">
            {errorAlert.code && (
              <p className="font-mono text-[11px] font-semibold">
                {errorAlert.code}
              </p>
            )}
            <p className="leading-relaxed">{errorAlert.message}</p>
          </div>
        </div>
      )}

      {result && (
        <div className="space-y-4 rounded-xl border border-border bg-surface-subtle/35 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="secondary"
                  className="rounded-md border border-primary/30 bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
                >
                  {result.guardrailCode}
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                >
                  {result.providerMode === "deterministic"
                    ? "Zero-Egress Engine"
                    : "External ZDR"}
                </Badge>
              </div>
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {result.explanation.guardrailTitle}
              </h3>
            </div>

            <Badge
              variant="secondary"
              className={cn(
                "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                result.feedbackStatus === "HELPFUL"
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : result.feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW"
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-border bg-card text-muted-foreground"
              )}
            >
              {result.feedbackStatus.replaceAll("_", " ")}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <h4 className="font-semibold text-foreground">
              Plain-Language Summary
            </h4>
            <p className="leading-relaxed text-foreground">
              {result.explanation.plainLanguageSummary}
            </p>
          </div>

          <div className="space-y-1.5">
            <h4 className="font-semibold text-foreground">
              Why Blocked or Flagged
            </h4>
            <p className="leading-relaxed text-muted-foreground">
              {result.explanation.whyBlockedOrFlagged}
            </p>
          </div>

          <div className="space-y-2">
            <h4 className="font-semibold text-foreground">
              Statutory &amp; Jurisprudence Citations
            </h4>
            <ul className="space-y-1.5">
              {result.explanation.statutoryCitations.map((citation) => (
                <li
                  key={citation.reference}
                  className="rounded-lg border border-border bg-card p-3"
                >
                  <p className="font-mono text-[11px] font-semibold text-primary">
                    {citation.reference}
                  </p>
                  <p className="mt-1 leading-relaxed text-muted-foreground">
                    {citation.summary}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2">
            <h4 className="font-semibold text-foreground">
              Organization Policy Grounding (Non-PII)
            </h4>
            <dl className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {result.explanation.tenantPolicyGrounding.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col justify-between gap-1 px-3 py-2 sm:flex-row sm:items-center"
                >
                  <dt className="text-[11px] text-muted-foreground">
                    {item.label}
                  </dt>
                  <dd className="font-mono text-[11px] font-semibold text-foreground">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="space-y-1.5">
            <h4 className="font-semibold text-foreground">
              Compliant Next Steps
            </h4>
            <ul className="list-disc space-y-1 pl-4 leading-relaxed text-foreground">
              {result.explanation.compliantNextSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-border bg-card p-3">
            <p className="flex items-start gap-2 leading-relaxed text-muted-foreground">
              <AlertTriangle
                className="mt-0.5 size-3.5 shrink-0 text-status-break-dot"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-foreground">
                  Escalation Note:
                </strong>{" "}
                {result.explanation.escalationNote}
              </span>
            </p>
          </div>

          {/* Human Review Feedback Gate */}
          <div className="space-y-3 border-t border-border pt-3">
            {result.feedbackStatus === "UNREVIEWED" ? (
              <>
                <p className="text-[11px] font-semibold text-foreground">
                  Human Review &amp; Legal Escalation Gate
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={feedbackSubmitting}
                    onClick={() => void handleSubmitFeedback("HELPFUL")}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <ThumbsUp className="size-3.5" aria-hidden="true" />
                    <span>Mark Helpful</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={feedbackSubmitting}
                    onClick={() => {
                      setFlagMode((prev) => !prev);
                      setErrorAlert(null);
                    }}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <Flag className="size-3.5" aria-hidden="true" />
                    <span>Flag for Legal Review</span>
                  </Button>
                </div>

                {flagMode && (
                  <div className="space-y-2 rounded-lg border border-status-overbreak-border bg-card p-3">
                    <label
                      htmlFor="explainer-feedback-note"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Legal Review Note (Minimum 8 Characters, No PII)
                    </label>
                    <textarea
                      id="explainer-feedback-note"
                      rows={2}
                      maxLength={1000}
                      value={feedbackNote}
                      onChange={(e) => setFeedbackNote(e.target.value)}
                      placeholder="Summarize why counsel or DPO review is requested..."
                      className={cn(INPUT_CLASS, "min-h-16 text-xs")}
                    />
                    <Button
                      type="button"
                      disabled={feedbackSubmitting}
                      onClick={() =>
                        void handleSubmitFeedback("FLAGGED_FOR_LEGAL_REVIEW")
                      }
                      className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
                    >
                      {feedbackSubmitting
                        ? "Submitting Flag..."
                        : "Submit Legal Review Flag"}
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-status-working-border bg-status-working-bg/50 p-3 text-[11px] text-status-working-fg">
                <CheckCircle2
                  className="mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Reviewed as {result.feedbackStatus.replaceAll("_", " ")} by{" "}
                    {result.feedbackByName ?? "Authorized Reviewer"}
                  </p>
                  {result.feedbackNote && (
                    <p className="text-foreground">{result.feedbackNote}</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <p className="font-mono text-[10px] text-muted-foreground">
            Digest: {result.contextFingerprint.slice(0, 16)}… · Stored without
            raw gov IDs, emails, phones, or health SPI
          </p>
        </div>
      )}
    </div>
  );
}

export function GuardrailExplainerSheet({
  open,
  onOpenChange,
  initialDomain = "ATTENDANCE_BREAK",
  initialGuardrailCode,
  allowedDomains,
  managerMode = false,
  onExplained,
  onFeedbackRecorded,
}: GuardrailExplainerSheetProps) {
  const availableDomains = React.useMemo<readonly AiGuardrailDomain[]>(() => {
    if (allowedDomains && allowedDomains.length > 0) {
      return allowedDomains;
    }
    if (managerMode) {
      return [...PEOPLE_MANAGER_ALLOWED_DOMAINS, "VAULT_RETENTION"];
    }
    return AI_GUARDRAIL_DOMAINS;
  }, [allowedDomains, managerMode]);

  const bodyKey = `${initialDomain}:${initialGuardrailCode ?? ""}:${managerMode ? "mgr" : "full"}`;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto bg-card sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border p-5 pr-12">
          <div className="flex items-center gap-2">
            <BookOpenCheck
              className="size-4 text-primary"
              aria-hidden="true"
            />
            <SheetTitle className="font-heading text-base font-semibold text-foreground">
              Compliance Guardrail Explainer
            </SheetTitle>
          </div>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            Plain-language statutory references grounded in your active
            organization policy. Informational guidance only — human review
            remains mandatory.
          </SheetDescription>
        </SheetHeader>

        {open && (
          <GuardrailExplainerSheetBody
            key={bodyKey}
            initialDomain={initialDomain}
            initialGuardrailCode={initialGuardrailCode}
            availableDomains={availableDomains}
            managerMode={managerMode}
            onExplained={onExplained}
            onFeedbackRecorded={onFeedbackRecorded}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
