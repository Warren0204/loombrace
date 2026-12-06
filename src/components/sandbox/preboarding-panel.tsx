"use client";

import * as React from "react";
import {
  CheckCircle2,
  FileSignature,
  HeartPulse,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import type { RouteGuardProbeResult } from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_ORG,
  type PreboardingChecklistItem,
  type PreboardingProfileDraft,
  type SandboxMemberGroupScope,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export interface PreboardingPanelProps {
  viewerScope: SandboxMemberGroupScope;
  checklist: readonly PreboardingChecklistItem[];
  profile: PreboardingProfileDraft;
  packetConsentChecked: boolean;
  packetSignedAt: string | null;
  routeGuardResult: RouteGuardProbeResult | null;
  onUpdateProfile: (patch: Partial<PreboardingProfileDraft>) => void;
  onSimulateUploadItem: (itemId: string) => void;
  onTogglePacketConsent: (checked: boolean) => void;
  onSignDay1Packet: () => void;
  onTestRouteGuard: (route: "/api/attendance" | "/api/directory") => void;
}

export function PreboardingPanel({
  checklist,
  profile,
  packetConsentChecked,
  packetSignedAt,
  routeGuardResult,
  onUpdateProfile,
  onSimulateUploadItem,
  onTogglePacketConsent,
  onSignDay1Packet,
  onTestRouteGuard,
}: PreboardingPanelProps) {
  const completedCount = checklist.filter((item) => item.completed).length;
  const totalCount = checklist.length;
  const progressPct = Math.round((completedCount / totalCount) * 100);

  return (
    <section
      id="preboarding-panel"
      aria-labelledby="preboarding-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Mobile-First Header + Progress Summary */}
      <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h1
              id="preboarding-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              My Onboarding Checklist
            </h1>
            <p className="text-sm text-muted-foreground">
              Welcome to {SANDBOX_ORG.org_name}, {profile.preferredName || profile.legalName}. Complete your pre-Day 1 steps ahead of{" "}
              <span className="font-mono font-medium text-foreground">
                2026-12-14
              </span>
              .
            </p>
          </div>
          <span className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border border-brand-indigo/30 bg-primary-subtle px-3 py-1 font-mono text-xs font-semibold text-brand-indigo tabular-nums">
            {completedCount} of {totalCount} complete
          </span>
        </div>

        <Progress
          value={progressPct}
          aria-label={`Pre-boarding checklist progress: ${completedCount} of ${totalCount} items complete`}
          className="gap-2 [&_[data-slot=progress-track]]:h-2"
        >
          <ProgressLabel className="text-xs text-muted-foreground">
            Pre-Day 1 Readiness ({completedCount} of {totalCount} steps verified
            or staged)
          </ProgressLabel>
          <ProgressValue className="font-mono text-xs font-semibold text-foreground" />
        </Progress>
      </div>

      {/* Checklist Items (Metadata-Only Uploads) */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-4 sm:px-6">
          <h2 className="text-sm font-semibold text-foreground">
            Pre-Day 1 Tasks &amp; Document Staging
          </h2>
          <span className="text-xs text-muted-foreground">
            Metadata-only simulation · Zero files stored
          </span>
        </div>

        <ul className="divide-y divide-border/60">
          {checklist.map((item) => {
            const isUploadActionable =
              !item.completed &&
              (item.kind === "DOC_UPLOAD" || item.kind === "PEME_UPLOAD");
            const isDay1SignItem = item.kind === "DAY1_ESIGN";

            return (
              <li
                key={item.item_id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                      item.completed
                        ? "bg-status-working-bg text-status-working-fg"
                        : item.kind === "PEME_UPLOAD"
                          ? "bg-brand-teal-subtle text-brand-teal"
                          : "bg-muted text-muted-foreground"
                    )}
                  >
                    {item.completed ? (
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                    ) : item.kind === "PEME_UPLOAD" ? (
                      <HeartPulse className="size-4" aria-hidden="true" />
                    ) : item.kind === "DAY1_ESIGN" ? (
                      <FileSignature className="size-4" aria-hidden="true" />
                    ) : (
                      <Upload className="size-4" aria-hidden="true" />
                    )}
                  </span>

                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-foreground">
                        {item.title}
                      </p>
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                          item.completed
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-border bg-surface-subtle text-muted-foreground"
                        )}
                      >
                        {item.completed ? "Complete" : "Pending"}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {item.statutoryNote}
                      {item.metadataRef && (
                        <>
                          {" "}
                          ·{" "}
                          <span className="font-mono text-foreground">
                            {item.metadataRef}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {isUploadActionable && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => onSimulateUploadItem(item.item_id)}
                    className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    <span>
                      {item.kind === "PEME_UPLOAD"
                        ? "Stage PEME Metadata"
                        : "Stage Upload Metadata"}
                    </span>
                  </Button>
                )}

                {isDay1SignItem && !item.completed && (
                  <a
                    href="#preboarding-day1-packet"
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-brand-indigo/30 bg-primary-subtle px-4 text-xs font-semibold text-brand-indigo transition-colors hover:bg-primary-subtle/80"
                  >
                    Review &amp; E-Sign Below
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Single-Entry Personal Profile (WCAG 3.3.7) -> Auto-Fills Day-1 Contract & Consent */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Single-Entry Profile Form */}
        <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6 lg:col-span-6">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserRound
                className="size-4 text-brand-indigo"
                aria-hidden="true"
              />
              <span>Single-Entry Personal Profile</span>
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Enter your details once. Changes automatically populate your Day-1
              contract and privacy consent without re-typing (WCAG 3.3.7).
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="pb-legal-name"
                className="block text-xs font-semibold text-foreground"
              >
                Full Legal Name
              </label>
              <input
                id="pb-legal-name"
                type="text"
                value={profile.legalName}
                onChange={(e) => onUpdateProfile({ legalName: e.target.value })}
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pb-preferred-name"
                className="block text-xs font-semibold text-foreground"
              >
                Preferred Name
              </label>
              <input
                id="pb-preferred-name"
                type="text"
                value={profile.preferredName}
                onChange={(e) =>
                  onUpdateProfile({ preferredName: e.target.value })
                }
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pb-mobile"
                className="block text-xs font-semibold text-foreground"
              >
                Mobile Number
              </label>
              <input
                id="pb-mobile"
                type="tel"
                value={profile.mobileNumber}
                onChange={(e) =>
                  onUpdateProfile({ mobileNumber: e.target.value })
                }
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <label
                htmlFor="pb-city-address"
                className="block text-xs font-semibold text-foreground"
              >
                Residential Address
              </label>
              <input
                id="pb-city-address"
                type="text"
                value={profile.cityAddress}
                onChange={(e) =>
                  onUpdateProfile({ cityAddress: e.target.value })
                }
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pb-emergency-name"
                className="block text-xs font-semibold text-foreground"
              >
                Emergency Contact
              </label>
              <input
                id="pb-emergency-name"
                type="text"
                value={profile.emergencyContactName}
                onChange={(e) =>
                  onUpdateProfile({ emergencyContactName: e.target.value })
                }
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pb-emergency-phone"
                className="block text-xs font-semibold text-foreground"
              >
                Emergency Contact Phone
              </label>
              <input
                id="pb-emergency-phone"
                type="tel"
                value={profile.emergencyContactPhone}
                onChange={(e) =>
                  onUpdateProfile({ emergencyContactPhone: e.target.value })
                }
                className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
              />
            </div>
          </div>
        </div>

        {/* Right: Auto-Populated Day-1 Contract & RA 10173 / RA 8792 Packet E-Sign */}
        <div
          id="preboarding-day1-packet"
          className="scroll-mt-24 space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6 lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <FileSignature
                className="size-4 text-brand-teal"
                aria-hidden="true"
              />
              <span>Day-1 Contract &amp; RA 10173 / RA 8792 Packet</span>
            </h2>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                packetSignedAt
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : "border-brand-indigo/30 bg-primary-subtle text-brand-indigo"
              )}
            >
              {packetSignedAt ? (
                <CheckCircle2 className="size-3" aria-hidden="true" />
              ) : (
                <FileSignature className="size-3" aria-hidden="true" />
              )}
              <span>{packetSignedAt ? "Executed" : "Ready to Sign"}</span>
            </span>
          </div>

          {/* Live Auto-Filled Contract Preview */}
          <dl className="grid grid-cols-1 gap-2.5 rounded-lg bg-muted/40 p-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Auto-Filled Legal Name</dt>
              <dd className="mt-0.5 font-semibold text-foreground">
                {profile.legalName || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Assigned Start Date</dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                2026-12-14
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">
                Auto-Filled Address &amp; Contact
              </dt>
              <dd className="mt-0.5 text-foreground">
                {profile.cityAddress || "—"} · {profile.mobileNumber || "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Emergency Notification</dt>
              <dd className="mt-0.5 text-foreground">
                {profile.emergencyContactName || "—"} (
                {profile.emergencyContactPhone || "—"})
              </dd>
            </div>
          </dl>

          {/* Pre-unchecked Affirmative Consent Checkbox (NPC Advisory 2025-02) */}
          <div className="flex items-start gap-3 rounded-lg bg-muted/40 p-3.5">
            <Checkbox
              id="preboarding-ra8792-consent"
              checked={packetConsentChecked}
              disabled={packetSignedAt !== null}
              onCheckedChange={(checked) => onTogglePacketConsent(checked)}
              className="mt-0.5"
            />
            <label
              htmlFor="preboarding-ra8792-consent"
              className="cursor-pointer text-xs leading-relaxed text-foreground"
            >
              I confirm my single-entry profile details above, acknowledge the{" "}
              <strong className="text-brand-indigo">RA 10173</strong> Data
              Privacy Notice, and affirmatively consent to execute my Day-1
              employment agreement electronically under{" "}
              <strong className="text-brand-indigo">RA 8792</strong>.
            </label>
          </div>

          {packetSignedAt ? (
            <div className="flex items-center gap-2 rounded-lg border border-status-working-border bg-status-working-bg px-4 py-3 text-xs font-semibold text-status-working-fg">
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>
                Day-1 packet executed electronically on{" "}
                <span className="font-mono">{packetSignedAt}</span>.
              </span>
            </div>
          ) : (
            <Button
              type="button"
              disabled={!packetConsentChecked}
              onClick={onSignDay1Packet}
              className="min-h-11 w-full justify-center gap-2 rounded-lg text-sm font-semibold"
            >
              <FileSignature className="size-4" aria-hidden="true" />
              <span>Sign Day-1 Packet (RA 8792)</span>
            </Button>
          )}
        </div>
      </div>

      {/* Compact, Non-Intrusive Sandbox Route Guard Verification Strip */}
      <div className="space-y-3 rounded-xl border border-border/60 bg-muted/40 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Lock
              className="mt-0.5 size-4 shrink-0 text-brand-indigo"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <h2 className="text-xs font-semibold text-foreground">
                Sandbox Route Guard (Pre-Day 1 Isolation Check)
              </h2>
              <p className="text-xs text-muted-foreground">
                Verify that internal workforce endpoints fail closed with 403
                Forbidden prior to HR Day-1 promotion.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onTestRouteGuard("/api/attendance")}
              className="min-h-11 rounded-lg border-border-strong bg-card px-3.5 font-mono text-xs font-semibold text-foreground"
            >
              Test /api/attendance
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => onTestRouteGuard("/api/directory")}
              className="min-h-11 rounded-lg border-border-strong bg-card px-3.5 font-mono text-xs font-semibold text-foreground"
            >
              Test /api/directory
            </Button>
          </div>
        </div>

        {routeGuardResult && (
          <div
            role="alert"
            className="rounded-lg border border-status-overbreak-border bg-card p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 font-semibold text-status-overbreak-fg">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  HTTP {routeGuardResult.httpStatus} Forbidden —{" "}
                  <span className="font-mono">{routeGuardResult.route}</span>
                </span>
              </p>
              <span className="font-mono text-[11px] text-muted-foreground">
                {routeGuardResult.errorCode}
              </span>
            </div>
            <p className="mt-1.5 leading-relaxed text-foreground">
              {routeGuardResult.reason}
            </p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              Actor: {routeGuardResult.actorGroup} ·{" "}
              {routeGuardResult.policyCitation} · {routeGuardResult.timestamp}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
