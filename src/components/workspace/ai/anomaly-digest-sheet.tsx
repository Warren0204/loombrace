"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSearch,
  Info,
  Scale,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import {
  ANOMALY_DIGEST_ADVISORY_DISCLAIMER,
  type AiAnomalyDigestScope,
  type AiAnomalySeverity,
} from "@/lib/workspace/ai-anomaly-digest";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import { getAuthorizedOrgUnits } from "@/lib/workspace/team-access";
import type { AiAnomalyDigestDto } from "@/modules/ai-governance/service";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const SCOPE_ITEMS: Record<AiAnomalyDigestScope, string> = {
  ALL: "All (Probation & Attendance)",
  PROBATION: "Probation Only",
  ATTENDANCE: "Attendance Only",
};

const WINDOW_ITEMS: Record<string, string> = {
  "7": "Last 7 Days",
  "14": "Last 14 Days",
  "30": "Last 30 Days",
};

const SEVERITY_META: Readonly<
  Record<
    AiAnomalySeverity,
    {
      readonly label: string;
      readonly badgeClass: string;
      readonly Icon: React.ComponentType<{ className?: string }>;
    }
  >
> = {
  HIGH: {
    label: "High Severity",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: AlertTriangle,
  },
  MEDIUM: {
    label: "Medium Severity",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Clock,
  },
  LOW: {
    label: "Low Severity",
    badgeClass:
      "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
    Icon: Info,
  },
};

export interface AnomalyDigestSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialScope?: AiAnomalyDigestScope;
  readonly initialDigest?: AiAnomalyDigestDto | null;
  readonly onDigestChanged?: (digest: AiAnomalyDigestDto) => void;
}

interface AnomalyDigestSheetBodyProps {
  readonly initialScope: AiAnomalyDigestScope;
  readonly initialDigest: AiAnomalyDigestDto | null;
  readonly onDigestChanged?: (digest: AiAnomalyDigestDto) => void;
}

function AnomalyDigestSheetBody({
  initialScope,
  initialDigest,
  onDigestChanged,
}: AnomalyDigestSheetBodyProps) {
  const { activeMember, orgUnits } = useWorkspaceState();
  const isGlobalHr = activeMember.isOwner || activeMember.isGlobalScope;

  const authorizedUnits = React.useMemo(
    () => getAuthorizedOrgUnits(activeMember, orgUnits),
    [activeMember, orgUnits]
  );

  const defaultOuKey = isGlobalHr
    ? "COMPANY_WIDE"
    : (authorizedUnits[0]?.ou_id ?? "");

  const ouItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    if (isGlobalHr) {
      map.COMPANY_WIDE = "Company-Wide (All Organization Units)";
    }
    for (const unit of authorizedUnits) {
      map[unit.ou_id] = unit.ou_name;
    }
    return map;
  }, [authorizedUnits, isGlobalHr]);

  const [scope, setScope] = React.useState<AiAnomalyDigestScope>(initialScope);
  const [windowDays, setWindowDays] = React.useState<string>("14");
  const [selectedOuKey, setSelectedOuKey] =
    React.useState<string>(defaultOuKey);

  const [activeDigest, setActiveDigest] =
    React.useState<AiAnomalyDigestDto | null>(initialDigest);
  const [generating, setGenerating] = React.useState(false);
  const [deciding, setDeciding] = React.useState(false);

  // Mandatory pre-unchecked checkbox default (NPC Advisory 2025-02 / compliance lock)
  const [dispatchOutboxNotice, setDispatchOutboxNotice] = React.useState(false);
  const [dismissMode, setDismissMode] = React.useState(false);
  const [dismissNote, setDismissNote] = React.useState("");

  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [errorAlert, setErrorAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const handleGenerate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const parsedWindowDays = Number.parseInt(windowDays, 10) || 14;
    const ouId =
      isGlobalHr && selectedOuKey === "COMPANY_WIDE"
        ? null
        : selectedOuKey || null;

    if (!isGlobalHr && !ouId) {
      setErrorAlert({
        code: "403_OUT_OF_OU_SCOPE",
        message:
          "Select an assigned organization unit before generating a digest.",
      });
      return;
    }

    setGenerating(true);
    setErrorAlert(null);
    setStatusMessage("Generating draft probation and attendance digest...");
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly digest?: AiAnomalyDigestDto;
        readonly message?: string;
      }>("/api/workspace/ai/digests/generate", "POST", {
        scope,
        ouId,
        windowDays: parsedWindowDays,
        supersedeExistingDraft: true,
      });

      if (!res.ok || !res.data.digest) {
        const msg =
          res.data.message ?? "Unable to generate anomaly digest draft.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setActiveDigest(res.data.digest);
      setDispatchOutboxNotice(false);
      setDismissMode(false);
      setDismissNote("");
      setStatusMessage(
        res.data.message ??
          "Draft anomaly digest generated. Human review is required."
      );
      onDigestChanged?.(res.data.digest);
    } finally {
      setGenerating(false);
    }
  };

  const handleDecision = async (
    decision: "APPROVED_DISPATCHED" | "DISMISSED"
  ) => {
    if (!activeDigest) return;

    const cleanedNote = dismissNote.trim();
    if (decision === "DISMISSED" && cleanedNote.length < 8) {
      setErrorAlert({
        code: "422_DISMISS_NOTE_REQUIRED",
        message:
          "Provide a sanitized dismissal reason of at least 8 characters.",
      });
      return;
    }

    setDeciding(true);
    setErrorAlert(null);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly digest?: AiAnomalyDigestDto;
        readonly message?: string;
      }>(`/api/workspace/ai/digests/${activeDigest.aidId}/decision`, "POST", {
        decision,
        dispatchOutboxNotice:
          decision === "APPROVED_DISPATCHED" ? dispatchOutboxNotice : false,
        ...(cleanedNote.length > 0 ? { reviewNote: cleanedNote } : {}),
      });

      if (!res.ok || !res.data.digest) {
        const msg =
          res.data.message ?? "Unable to record human review decision.";
        setErrorAlert({ code: res.data.code, message: msg });
        setStatusMessage(msg);
        return;
      }

      setActiveDigest(res.data.digest);
      setDispatchOutboxNotice(false);
      setDismissMode(false);
      setDismissNote("");
      setStatusMessage(res.data.message ?? "Digest decision recorded.");
      onDigestChanged?.(res.data.digest);
    } finally {
      setDeciding(false);
    }
  };

  return (
    <div className="space-y-5 px-4 pb-6">
      {/* Persistent Advisory Disclaimer Banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/55 p-3.5 text-xs leading-relaxed text-status-break-fg"
      >
        <Scale className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>{ANOMALY_DIGEST_ADVISORY_DISCLAIMER}</p>
      </div>

      {/* Digest Generator Form */}
      <form onSubmit={handleGenerate} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="digest-scope-select"
              className="block text-xs font-semibold text-foreground"
            >
              Digest Scope
            </label>
            <Select
              items={SCOPE_ITEMS}
              value={scope}
              onValueChange={(value) => {
                if (
                  value === "ALL" ||
                  value === "PROBATION" ||
                  value === "ATTENDANCE"
                ) {
                  setScope(value);
                  setErrorAlert(null);
                }
              }}
            >
              <SelectTrigger
                id="digest-scope-select"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SCOPE_ITEMS) as AiAnomalyDigestScope[]).map(
                  (key) => (
                    <SelectItem key={key} value={key}>
                      {SCOPE_ITEMS[key]}
                    </SelectItem>
                  )
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="digest-window-select"
              className="block text-xs font-semibold text-foreground"
            >
              Rolling Window
            </label>
            <Select
              items={WINDOW_ITEMS}
              value={windowDays}
              onValueChange={(value) => {
                if (value) {
                  setWindowDays(value);
                  setErrorAlert(null);
                }
              }}
            >
              <SelectTrigger
                id="digest-window-select"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(WINDOW_ITEMS).map(([val, label]) => (
                  <SelectItem key={val} value={val}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="digest-ou-select"
            className="block text-xs font-semibold text-foreground"
          >
            Organization Unit Scope
          </label>
          <Select
            items={ouItems}
            value={selectedOuKey}
            onValueChange={(value) => {
              if (value) {
                setSelectedOuKey(value);
                setErrorAlert(null);
              }
            }}
          >
            <SelectTrigger
              id="digest-ou-select"
              className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(ouItems).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Digests inspect opaque employee codes, dates, counts, and minutes
            only — never employee names, emails, medical files, or 201 document
            bytes.
          </p>
        </div>

        <Button
          type="submit"
          disabled={generating || Object.keys(ouItems).length === 0}
          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:w-auto"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          <span>
            {generating
              ? "Generating Draft Digest..."
              : "Generate Draft Anomaly Digest"}
          </span>
        </Button>
      </form>

      {/* Polite Status Announcement Region */}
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

      {/* Digest Results & Mandatory Human-in-the-Loop Gate */}
      {activeDigest && (
        <div className="space-y-4 rounded-xl border border-border bg-surface-subtle/35 p-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                >
                  {activeDigest.scope}
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                >
                  {activeDigest.windowStartDate} to {activeDigest.windowEndDate}
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-card px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                >
                  {activeDigest.providerMode === "deterministic"
                    ? "Zero-Egress Engine"
                    : "External ZDR"}
                </Badge>
              </div>
              <h3 className="font-heading text-sm font-semibold text-foreground">
                {activeDigest.ouName}
              </h3>
            </div>

            <Badge
              variant="secondary"
              className={cn(
                "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                activeDigest.status === "APPROVED_DISPATCHED"
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : activeDigest.status === "DISMISSED"
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : activeDigest.status === "SUPERSEDED"
                      ? "border-border bg-muted text-muted-foreground"
                      : "border-status-break-border bg-status-break-bg text-status-break-fg"
              )}
            >
              {activeDigest.status.replaceAll("_", " ")}
            </Badge>
          </div>

          <p className="leading-relaxed text-foreground">
            {activeDigest.digest.executiveSummary}
          </p>

          <dl className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-lg border border-border bg-card sm:grid-cols-4 sm:divide-y-0">
            <div className="p-2.5">
              <dt className="text-[11px] text-muted-foreground">Total</dt>
              <dd className="font-mono text-sm font-semibold text-foreground tabular-nums">
                {activeDigest.digest.counts.total}
              </dd>
            </div>
            <div className="p-2.5">
              <dt className="text-[11px] text-muted-foreground">High</dt>
              <dd className="font-mono text-sm font-semibold text-status-overbreak-fg tabular-nums">
                {activeDigest.digest.counts.high}
              </dd>
            </div>
            <div className="p-2.5">
              <dt className="text-[11px] text-muted-foreground">Medium</dt>
              <dd className="font-mono text-sm font-semibold text-status-break-fg tabular-nums">
                {activeDigest.digest.counts.medium}
              </dd>
            </div>
            <div className="p-2.5">
              <dt className="text-[11px] text-muted-foreground">Low</dt>
              <dd className="font-mono text-sm font-semibold text-status-meal-fg tabular-nums">
                {activeDigest.digest.counts.low}
              </dd>
            </div>
          </dl>

          {activeDigest.digest.items.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-status-working-border bg-status-working-bg/50 p-3.5 text-status-working-fg">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <p className="font-medium">
                Clean window: zero probation or attendance anomalies detected.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {activeDigest.digest.items.map((item) => {
                const sev = SEVERITY_META[item.severity];
                const SevIcon = sev.Icon;
                return (
                  <li
                    key={item.itemId}
                    className="space-y-2 rounded-lg border border-border bg-card p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="secondary"
                        className={cn(
                          "gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                          sev.badgeClass
                        )}
                      >
                        <SevIcon className="size-3" aria-hidden="true" />
                        <span>{sev.label}</span>
                      </Badge>
                      <Badge
                        variant="outline"
                        className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                      >
                        {item.domain}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="rounded-md border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                      >
                        {item.empCode} · {item.ouName}
                      </Badge>
                    </div>
                    <h4 className="font-semibold text-foreground">
                      {item.title}
                    </h4>
                    <p className="leading-relaxed text-muted-foreground">
                      {item.summary}
                    </p>
                    <p className="font-mono text-[11px] text-primary">
                      {item.statutoryBasis}
                    </p>
                    <p className="rounded-md border border-border bg-surface-subtle/55 px-2.5 py-2 leading-relaxed text-foreground">
                      <strong className="font-semibold">
                        Recommended Human Action:
                      </strong>{" "}
                      {item.recommendedHumanAction}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Mandatory Human-in-the-Loop Decision Gate */}
          <div className="space-y-3 border-t border-border pt-3">
            {activeDigest.status === "DRAFT" ? (
              <>
                <p className="text-[11px] font-semibold text-foreground">
                  Mandatory Human Review Gate
                </p>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                  <Checkbox
                    id="digest-dispatch-outbox-notice"
                    checked={dispatchOutboxNotice}
                    onCheckedChange={(checked) => {
                      setDispatchOutboxNotice(Boolean(checked));
                      setErrorAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="digest-dispatch-outbox-notice"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    Queue non-PII HR summary notice upon approval
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={deciding}
                    onClick={() => void handleDecision("APPROVED_DISPATCHED")}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
                  >
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    <span>
                      {dispatchOutboxNotice
                        ? "Approve & Queue HR Notice"
                        : "Approve Digest"}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={deciding}
                    onClick={() => {
                      setDismissMode((prev) => !prev);
                      setErrorAlert(null);
                    }}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <XCircle className="size-4" aria-hidden="true" />
                    <span>Dismiss with Reason</span>
                  </Button>
                </div>

                {dismissMode && (
                  <div className="space-y-2 rounded-lg border border-status-overbreak-border bg-card p-3">
                    <label
                      htmlFor="digest-dismiss-note"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Dismissal Reason (Minimum 8 Characters, No PII)
                    </label>
                    <textarea
                      id="digest-dismiss-note"
                      rows={2}
                      maxLength={1000}
                      value={dismissNote}
                      onChange={(e) => setDismissNote(e.target.value)}
                      placeholder="Explain why this draft digest is being dismissed..."
                      className={cn(INPUT_CLASS, "min-h-16 text-xs")}
                    />
                    <Button
                      type="button"
                      disabled={deciding}
                      onClick={() => void handleDecision("DISMISSED")}
                      className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
                    >
                      {deciding ? "Recording Dismissal..." : "Confirm Dismissal"}
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-1 rounded-lg border border-border bg-card p-3 text-[11px]">
                <p className="font-semibold text-foreground">
                  Decision: {activeDigest.status.replaceAll("_", " ")}
                  {activeDigest.reviewedByName
                    ? ` by ${activeDigest.reviewedByName}`
                    : ""}
                </p>
                {activeDigest.reviewNote && (
                  <p className="text-muted-foreground">
                    Note: {activeDigest.reviewNote}
                  </p>
                )}
                {activeDigest.dispatchedOutboxJobId && (
                  <p className="font-mono text-brand-teal">
                    Outbox Notice ID:{" "}
                    {activeDigest.dispatchedOutboxJobId.slice(0, 12)}…
                  </p>
                )}
              </div>
            )}
          </div>

          <p className="font-mono text-[10px] text-muted-foreground">
            Digest SHA-256: {activeDigest.inputFingerprint.slice(0, 16)}… · Zero
            raw names, gov IDs, emails, phones, or health SPI stored
          </p>
        </div>
      )}
    </div>
  );
}

export function AnomalyDigestSheet({
  open,
  onOpenChange,
  initialScope = "ALL",
  initialDigest = null,
  onDigestChanged,
}: AnomalyDigestSheetProps) {
  const bodyKey = `${initialScope}:${initialDigest?.aidId ?? "new"}`;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto bg-card sm:max-w-2xl"
      >
        <SheetHeader className="border-b border-border p-5 pr-12">
          <div className="flex items-center gap-2">
            <FileSearch className="size-4 text-primary" aria-hidden="true" />
            <SheetTitle className="font-heading text-base font-semibold text-foreground">
              Probation &amp; Attendance Anomaly Digest
            </SheetTitle>
          </div>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            Advisory, zero-SPI triage over active probationary milestones, break
            overbreak clusters, unclosed shifts, DTR backlogs, and NSD fatigue
            windows. Mandatory human review required.
          </SheetDescription>
        </SheetHeader>

        {open && (
          <AnomalyDigestSheetBody
            key={bodyKey}
            initialScope={initialScope}
            initialDigest={initialDigest}
            onDigestChanged={onDigestChanged}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
