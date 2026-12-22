"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AiQualityGrade } from "@/lib/workspace/ai-ocr-engine";
import type { AiDocumentPrecheckDto } from "@/modules/ai-governance/service";

export const AI_QUALITY_GRADE_META: Record<
  AiQualityGrade,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  CLEAR: {
    label: "Clear",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  BORDERLINE: {
    label: "Borderline",
    badgeClass:
      "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
    Icon: Eye,
  },
  BLURRY: {
    label: "Blurry",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: AlertTriangle,
  },
  UNREADABLE: {
    label: "Unreadable",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
};

export function AiQualityGradePill({
  grade,
  blurScoreBps,
}: {
  readonly grade: AiQualityGrade;
  readonly blurScoreBps?: number;
}) {
  const meta = AI_QUALITY_GRADE_META[grade];
  const Icon = meta.Icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
        meta.badgeClass
      )}
    >
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
      {typeof blurScoreBps === "number" && (
        <span className="tabular-nums">
          · {(blurScoreBps / 100).toFixed(0)}%
        </span>
      )}
    </span>
  );
}

export interface AiPrecheckSummaryProps {
  readonly precheck: AiDocumentPrecheckDto;
  readonly showReviewerMeta?: boolean;
}

export function AiPrecheckSummary({
  precheck,
  showReviewerMeta = false,
}: AiPrecheckSummaryProps) {
  const sharpnessPercent = (precheck.blurScoreBps / 100).toFixed(1);
  const confidencePercent = (precheck.confidenceBps / 100).toFixed(1);
  const dims = precheck.findings.dimensions;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="secondary"
            className="gap-1 rounded-md border border-primary/30 bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
          >
            <Sparkles className="size-3" aria-hidden="true" />
            <span>Advisory Pre-Check</span>
          </Badge>
          <AiQualityGradePill
            grade={precheck.qualityGrade}
            blurScoreBps={precheck.blurScoreBps}
          />
          <Badge
            variant="outline"
            className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-foreground"
          >
            {precheck.decision.replaceAll("_", " ")}
          </Badge>
        </div>

        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
          {precheck.providerMode === "deterministic"
            ? "Zero-Egress Engine"
            : "External ZDR"}
        </span>
      </div>

      {precheck.isStale && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-status-break-border bg-status-break-bg p-2.5 text-[11px] text-status-break-fg"
        >
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            <strong>Stale Pre-Check:</strong> A newer binary version was
            uploaded after this pre-check ran. Run Quality Pre-Check again
            before applying any suggestion.
          </p>
        </div>
      )}

      {precheck.findings.expiryWarning && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-2.5 text-[11px] text-status-overbreak-fg"
        >
          <ShieldAlert
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          <p className="leading-relaxed">{precheck.findings.expiryWarning}</p>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-2.5 rounded-lg border border-border bg-card p-3 sm:grid-cols-4">
        <div>
          <dt className="text-[11px] text-muted-foreground">Sharpness</dt>
          <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
            {sharpnessPercent}%
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Confidence</dt>
          <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
            {confidencePercent}%
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Category Check</dt>
          <dd className="mt-0.5 font-mono font-semibold text-foreground">
            {precheck.categoryMatch
              ? "Matched"
              : precheck.findings.categoryMismatch
                ? `Mismatch (${precheck.detectedCategory ?? "Other"})`
                : "Manual Check"}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Format</dt>
          <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
            {precheck.findings.mediaFormat}
            {dims ? ` · ${dims.width}×${dims.height}` : ""}
          </dd>
        </div>
      </dl>

      <p className="leading-relaxed text-foreground">
        {precheck.findings.advisoryReason}
      </p>

      {precheck.suggestedDocStatus && (
        <p className="font-mono text-[11px] text-primary">
          Suggested status (human approval required):{" "}
          <strong>{precheck.suggestedDocStatus}</strong>
        </p>
      )}

      {precheck.findings.maskedIndicators.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-muted-foreground">
            Detected Indicators (Masked · Zero Raw IDs Stored)
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {precheck.findings.maskedIndicators.map((indicator) => (
              <li
                key={indicator}
                className="rounded-md border border-border bg-card px-2 py-0.5 font-mono text-[10px] text-foreground"
              >
                {indicator}
              </li>
            ))}
          </ul>
        </div>
      )}

      {precheck.findings.reuploadGuidance.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-foreground">
            Legibility &amp; Re-Upload Guidance
          </p>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
            {precheck.findings.reuploadGuidance.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {showReviewerMeta && precheck.reviewedAt && (
        <p className="border-t border-border pt-2 font-mono text-[11px] text-muted-foreground">
          Reviewed by {precheck.reviewedByName ?? "Authorized HR Reviewer"} on{" "}
          {precheck.reviewedAt.slice(0, 10)}
          {precheck.reviewNote ? ` · Note: ${precheck.reviewNote}` : ""}
        </p>
      )}
    </div>
  );
}
