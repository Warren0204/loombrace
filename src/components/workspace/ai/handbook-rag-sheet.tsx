"use client";

import * as React from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  Flag,
  HelpCircle,
  Scale,
  Search,
  ShieldAlert,
  ThumbsUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  HANDBOOK_RAG_DISCLAIMER,
} from "@/lib/workspace/ai-handbook-rag";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  AiHandbookDocumentDto,
  AiHandbookQueryDto,
} from "@/modules/ai-governance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const STARTER_PROMPTS = [
  "How many days of Service Incentive Leave do eligible staff get?",
  "What are the meal break and paid short break rules?",
  "What are the remote work and VPN security rules?",
  "How should I handle employee medical files or suspected data breaches?",
] as const;

export interface HandbookRagSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onQueryRecorded?: (query: AiHandbookQueryDto) => void;
  readonly onFeedbackRecorded?: (query: AiHandbookQueryDto) => void;
}

function HandbookRagSheetBody({
  onQueryRecorded,
  onFeedbackRecorded,
}: Omit<HandbookRagSheetProps, "open" | "onOpenChange">) {
  const [metaLoading, setMetaLoading] = React.useState(true);
  const [handbookRagEnabled, setHandbookRagEnabled] = React.useState<
    boolean | null
  >(null);
  const [publishedDocs, setPublishedDocs] = React.useState<
    readonly AiHandbookDocumentDto[]
  >([]);

  const [question, setQuestion] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorAlert, setErrorAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [activeResult, setActiveResult] =
    React.useState<AiHandbookQueryDto | null>(null);

  const [flagMode, setFlagMode] = React.useState(false);
  const [feedbackNote, setFeedbackNote] = React.useState("");
  const [feedbackSubmitting, setFeedbackSubmitting] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    void fetch("/api/workspace/ai/handbook/documents?status=PUBLISHED&limit=50", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json()) as {
            readonly handbookRagEnabled?: boolean;
            readonly documents?: readonly AiHandbookDocumentDto[];
          };
          setHandbookRagEnabled(Boolean(data.handbookRagEnabled));
          setPublishedDocs(
            (data.documents ?? []).filter((d) => d.status === "PUBLISHED")
          );
        } else {
          setHandbookRagEnabled(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHandbookRagEnabled(false);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMetaLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAsk = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (trimmed.length < 4) {
      setErrorAlert({
        code: "422_INVALID_REQUEST_BODY",
        message: "Enter a policy question of at least 4 characters.",
      });
      return;
    }

    setSubmitting(true);
    setErrorAlert(null);
    setStatusMessage("Searching published policy handbooks...");
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly query?: AiHandbookQueryDto;
        readonly message?: string;
      }>("/api/workspace/ai/handbook/ask", "POST", {
        question: trimmed,
      });

      if (!res.ok || !res.data.query) {
        const msg =
          res.data.message ??
          "Unable to search published policy handbooks right now.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setActiveResult(res.data.query);
      setFlagMode(false);
      setFeedbackNote("");
      setStatusMessage(
        res.data.message ?? "Policy handbook answer is ready."
      );
      onQueryRecorded?.(res.data.query);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFeedback = async (
    feedbackStatus: "HELPFUL" | "FLAGGED_FOR_HR_REVIEW"
  ) => {
    if (!activeResult) return;
    const cleanedNote = feedbackNote.trim();
    if (feedbackStatus === "FLAGGED_FOR_HR_REVIEW" && cleanedNote.length < 8) {
      setErrorAlert({
        code: "422_FEEDBACK_NOTE_REQUIRED",
        message:
          "Enter a brief note of at least 8 characters when flagging an answer for HR review.",
      });
      return;
    }

    setFeedbackSubmitting(true);
    setErrorAlert(null);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly query?: AiHandbookQueryDto;
        readonly message?: string;
      }>(
        `/api/workspace/ai/handbook/queries/${activeResult.ahqId}/feedback`,
        "POST",
        {
          feedbackStatus,
          ...(cleanedNote.length > 0 ? { feedbackNote: cleanedNote } : {}),
        }
      );

      if (!res.ok || !res.data.query) {
        const msg =
          res.data.message ?? "Unable to save feedback for this answer.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setActiveResult(res.data.query);
      setFlagMode(false);
      setFeedbackNote("");
      setStatusMessage(res.data.message ?? "Feedback recorded.");
      onFeedbackRecorded?.(res.data.query);
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 px-4 pb-6">
      {/* Persistent Policy-Reference Disclaimer Banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/55 p-3.5 text-xs leading-relaxed text-status-break-fg"
      >
        <Scale className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>{HANDBOOK_RAG_DISCLAIMER}</p>
      </div>

      {/* Corpus & Governance Posture Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs">
        <div className="flex items-center gap-2 text-foreground">
          <FileText className="size-4 text-primary" aria-hidden="true" />
          <span className="font-medium">
            {metaLoading
              ? "Checking published handbooks..."
              : `${publishedDocs.length} published handbook${publishedDocs.length === 1 ? "" : "s"} accessible to your role`}
          </span>
        </div>
        {!metaLoading && (
          <Badge
            variant="secondary"
            className={cn(
              "rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
              handbookRagEnabled
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-border bg-card text-muted-foreground"
            )}
          >
            {handbookRagEnabled
              ? "Assistant Active"
              : "Off by Organization Policy"}
          </Badge>
        )}
      </div>

      {/* Default-Off Governance Notice */}
      {!metaLoading && handbookRagEnabled === false && (
        <div
          role="note"
          className="rounded-xl border border-dashed border-border bg-surface-subtle/40 p-4 text-xs leading-relaxed text-muted-foreground"
        >
          <p className="font-semibold text-foreground">
            Handbook Assistant: Off by Organization Policy
          </p>
          <p className="mt-1">
            An Organization Owner must record an active NPC Circular No.
            2026-01 Privacy Impact Assessment (PIA) covering{" "}
            <code className="font-mono text-foreground">HANDBOOK_RAG</code>{" "}
            before automated policy answers can run.
          </p>
        </div>
      )}

      {/* Question Form */}
      <form onSubmit={handleAsk} className="space-y-3">
        <div className="space-y-1.5">
          <label
            htmlFor="handbook-rag-question"
            className="block text-xs font-semibold text-foreground"
          >
            Ask a Policy Question (No Personal IDs or Medical Details)
          </label>
          <textarea
            id="handbook-rag-question"
            rows={3}
            maxLength={600}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setErrorAlert(null);
            }}
            aria-describedby="handbook-rag-question-help"
            placeholder="Example: What is the minimum meal break duration and when does Night Shift Differential apply?"
            className={cn(INPUT_CLASS, "min-h-20 resize-y text-xs")}
          />
          <p
            id="handbook-rag-question-help"
            className="text-[11px] leading-relaxed text-muted-foreground"
          >
            Answers cite only published handbooks authorized for your role and
            unit. Personal 201 files and health records are never indexed.
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Starter Policy Prompts
          </p>
          <div className="flex flex-wrap gap-2">
            {STARTER_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => {
                  setQuestion(prompt);
                  setErrorAlert(null);
                }}
                className="min-h-11 scroll-mt-24 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-left text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary-subtle/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        <Button
          type="submit"
          disabled={submitting || metaLoading || handbookRagEnabled === false}
          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:w-auto"
        >
          <Search className="size-4" aria-hidden="true" />
          <span>{submitting ? "Searching Handbooks..." : "Ask Handbook"}</span>
        </Button>
      </form>

      {/* Polite Status Announcement */}
      <div aria-live="polite" role="status" className="text-xs">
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

      {/* Grounded Answer or Transparent Abstention */}
      {activeResult && (
        <div className="space-y-4 rounded-xl border border-border bg-surface-subtle/35 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                  activeResult.abstained
                    ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                    : "border-status-working-border bg-status-working-bg text-status-working-fg"
                )}
              >
                {activeResult.abstained ? (
                  <AlertTriangle className="size-3" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                )}
                <span>
                  {activeResult.abstained
                    ? "Abstained (No Verified Match)"
                    : `${activeResult.groundedCitationCount} Grounded Citation${activeResult.groundedCitationCount === 1 ? "" : "s"}`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
              >
                {activeResult.providerMode === "deterministic"
                  ? "Zero-Egress Engine"
                  : "External ZDR"}
              </Badge>
            </div>
          </div>

          {activeResult.abstained ? (
            <div className="space-y-1.5 rounded-lg border border-status-break-border bg-status-break-bg/40 p-3 text-status-break-fg">
              <p className="flex items-center gap-1.5 font-semibold">
                <HelpCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Abstained to Prevent Unsupported Claims</span>
              </p>
              <p className="leading-relaxed text-foreground">
                {activeResult.answer.answerSummary}
              </p>
              {activeResult.answer.abstentionReason && (
                <p className="font-mono text-[11px] text-muted-foreground">
                  {activeResult.answer.abstentionReason}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="leading-relaxed text-foreground">
                {activeResult.answer.answerSummary}
              </p>

              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">
                  Supporting Handbook Citations
                </h3>
                <ul className="space-y-2">
                  {activeResult.answer.citations.map((citation) => (
                    <li
                      key={citation.ahcId}
                      className="rounded-lg border border-border bg-card p-3"
                    >
                      <details open>
                        <summary className="cursor-pointer list-none font-semibold text-primary">
                          <span>
                            {citation.ahdTitle} · {citation.ahdVersionLabel} ·{" "}
                            {citation.sectionHeading}
                          </span>
                          <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                            {Math.round(citation.relevanceScoreBps / 100)}%
                            relevance
                          </span>
                        </summary>
                        <p className="mt-2 leading-relaxed text-muted-foreground">
                          {citation.excerpt}
                        </p>
                      </details>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Feedback Gate */}
          <div className="space-y-3 border-t border-border pt-3">
            {activeResult.feedbackStatus === "UNREVIEWED" ? (
              <>
                <p className="text-[11px] font-semibold text-foreground">
                  Was this policy answer helpful?
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={feedbackSubmitting}
                    onClick={() => void handleFeedback("HELPFUL")}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <ThumbsUp className="size-3.5" aria-hidden="true" />
                    <span>Helpful</span>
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
                    <span>Flag for HR Review</span>
                  </Button>
                </div>

                {flagMode && (
                  <div className="space-y-2 rounded-lg border border-status-overbreak-border bg-card p-3">
                    <label
                      htmlFor="handbook-feedback-note"
                      className="block text-xs font-semibold text-foreground"
                    >
                      HR Review Note (Minimum 8 Characters, No PII)
                    </label>
                    <textarea
                      id="handbook-feedback-note"
                      rows={2}
                      maxLength={1000}
                      value={feedbackNote}
                      onChange={(e) => setFeedbackNote(e.target.value)}
                      placeholder="Explain what policy clarification HR should review..."
                      className={cn(INPUT_CLASS, "min-h-16 text-xs")}
                    />
                    <Button
                      type="button"
                      disabled={feedbackSubmitting}
                      onClick={() =>
                        void handleFeedback("FLAGGED_FOR_HR_REVIEW")
                      }
                      className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
                    >
                      {feedbackSubmitting
                        ? "Submitting Flag..."
                        : "Submit HR Review Flag"}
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
                    Feedback recorded:{" "}
                    {activeResult.feedbackStatus.replaceAll("_", " ")}
                  </p>
                  {activeResult.feedbackNote && (
                    <p className="text-foreground">
                      {activeResult.feedbackNote}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function HandbookRagSheet({
  open,
  onOpenChange,
  onQueryRecorded,
  onFeedbackRecorded,
}: HandbookRagSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto bg-card sm:max-w-xl"
      >
        <SheetHeader className="border-b border-border p-5 pr-12">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 text-primary" aria-hidden="true" />
            <SheetTitle className="font-heading text-base font-semibold text-foreground">
              Employee Handbook Assistant
            </SheetTitle>
          </div>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            Ask policy questions grounded exclusively in published organization
            handbooks authorized for your role and unit.
          </SheetDescription>
        </SheetHeader>

        {open && (
          <HandbookRagSheetBody
            onQueryRecorded={onQueryRecorded}
            onFeedbackRecorded={onFeedbackRecorded}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
