"use client";

import * as React from "react";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  HeartPulse,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  canViewPreboardingCandidate,
  getReportingRelationship,
} from "@/lib/authz/sandbox-policy";
import {
  SANDBOX_EMPLOYEES,
  type OutboundLogChannel,
  type SandboxMemberGroupScope,
  type SandboxPreboardingCandidate,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export interface OnboardingReadinessPanelProps {
  viewerScope: SandboxMemberGroupScope;
  candidates: readonly SandboxPreboardingCandidate[];
  onAppendOutboundLog: (entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    summary: string;
    detail: string;
  }) => void;
  onAnnounce: (message: string) => void;
}

export function OnboardingReadinessPanel({
  viewerScope,
  candidates,
  onAppendOutboundLog,
  onAnnounce,
}: OnboardingReadinessPanelProps) {
  const [pemeDialogOpen, setPemeDialogOpen] = React.useState(false);

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((e) => [e.emp_id, e])),
    []
  );

  const scopedCandidates = React.useMemo(
    () =>
      candidates.filter((cand) =>
        canViewPreboardingCandidate(viewerScope, cand, SANDBOX_EMPLOYEES)
      ),
    [candidates, viewerScope]
  );

  const handlePemeModalOpenChange = (open: boolean) => {
    setPemeDialogOpen(open);
    if (open) {
      onAppendOutboundLog({
        channel: "AUDIT",
        eventKey: "vault.health_peme.direct_fetch_blocked_403",
        summary:
          "Blocked direct HEALTH_PEME fetch from PEOPLE_MANAGER (403 Forbidden).",
        detail:
          "RA 10173 Sec. 26(b) / NPC AO 2019-010 BOLA wall enforced: zero clinical payload, filenames, or record identifiers disclosed.",
      });
      onAnnounce(
        "Simulated direct PEME fetch returned 403 Forbidden under RA 10173 Sec. 26(b)."
      );
    }
  };

  return (
    <section
      id="onboarding-readiness-panel"
      aria-labelledby="onboarding-readiness-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Clean Page Header */}
      <div className="space-y-1">
        <h1
          id="onboarding-readiness-heading"
          className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
        >
          Onboarding Readiness
        </h1>
        <p className="text-sm text-muted-foreground">
          Non-SPI Day-1 readiness progress for your direct and indirect incoming
          hires. HR 201 files and medical records remain strictly isolated.
        </p>
      </div>

      {/* Crisp RA 10173 Sec. 26(b) / NPC AO 2019-010 Isolation Callout + Interactive 403 Modal */}
      <div
        role="note"
        className="flex flex-col gap-4 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/35 p-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-status-overbreak-bg text-status-overbreak-fg">
            <HeartPulse className="size-4" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">
              HR 201 Vault &amp; PEME Medical Records Isolated (RA 10173 Sec.
              26(b))
            </p>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
              People Managers view operational Day-1 readiness only. Government
              IDs, tax records, and Pre-Employment Medical Exam (PEME) files are
              enforced behind a fail-closed 403 BOLA wall per RA 10173 Sec.
              26(b) and NPC AO 2019-010.
            </p>
          </div>
        </div>

        <Dialog
          open={pemeDialogOpen}
          onOpenChange={handlePemeModalOpenChange}
        >
          <DialogTrigger
            render={
              <Button
                type="button"
                variant="outline"
                className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              />
            }
          >
            <Eye className="size-4" aria-hidden="true" />
            <span>Test Direct PEME Fetch (403 Forbidden)</span>
          </DialogTrigger>

          <DialogContent className="bg-card p-6 sm:max-w-md">
            <DialogHeader className="pr-8">
              <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <ShieldAlert
                  className="size-4 text-status-overbreak-fg"
                  aria-hidden="true"
                />
                <span>403 Forbidden — BOLA Health SPI Wall</span>
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                Direct API probes for a direct or indirect report&apos;s PEME
                medical record fail closed with zero clinical fields or
                filenames disclosed.
              </DialogDescription>
            </DialogHeader>

            <pre className="overflow-x-auto rounded-lg bg-muted/60 p-4 font-mono text-[11px] leading-relaxed text-foreground">
              {JSON.stringify(
                {
                  httpStatus: 403,
                  errorCode: "HEALTH_SPI_ISOLATED",
                  actorPermissionGroup: viewerScope.mgs_grp_code,
                  requiredCapability: "vault.health_peme.read + AAL2_MFA",
                  statutoryBasis: "RA 10173 Sec. 26(b) / NPC AO 2019-010",
                  clinicalPayload: null,
                  govIdMetadata: null,
                  filenameRedacted: true,
                },
                null,
                2
              )}
            </pre>
          </DialogContent>
        </Dialog>
      </div>

      {/* Incoming Direct & Indirect Report Readiness Cards */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-4 sm:px-6">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-foreground">
              Incoming Team Hires (Non-SPI Status Only)
            </h2>
            <p className="text-xs text-muted-foreground">
              Derived strictly from{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
                emp_reports_to_emp_id
              </code>{" "}
              reporting tree.
            </p>
          </div>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {scopedCandidates.length} incoming hire
            {scopedCandidates.length === 1 ? "" : "s"}
          </span>
        </div>

        {scopedCandidates.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            No incoming pre-boarding hires in your reporting tree.
          </div>
        ) : (
          <ul className="divide-y divide-border/60">
            {scopedCandidates.map((cand) => {
              const rel = getReportingRelationship(
                viewerScope.mgs_emp_id,
                cand.cand_emp_id,
                SANDBOX_EMPLOYEES
              );
              const directMgr = employeeMap.get(cand.cand_manager_emp_id);
              const pct = Math.round(
                (cand.cand_checklist_completed / cand.cand_checklist_total) *
                  100
              );
              const day1Ready =
                cand.cand_checklist_completed >= cand.cand_checklist_total;

              return (
                <li key={cand.cand_id} className="space-y-4 p-5 sm:p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-foreground">
                          {cand.cand_legal_name}
                        </p>
                        <span className="rounded-full border border-brand-indigo/30 bg-primary-subtle px-2.5 py-0.5 text-xs font-semibold text-brand-indigo">
                          {rel === "DIRECT"
                            ? "Direct Report"
                            : "Indirect Report"}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {cand.cand_job_title} · Reports to{" "}
                        <span className="font-medium text-foreground">
                          {directMgr?.emp_full_name ?? cand.cand_manager_emp_id}
                        </span>
                      </p>
                    </div>

                    <span
                      className={cn(
                        "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                        day1Ready
                          ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                          : "border-status-break-border bg-status-break-bg text-status-break-fg"
                      )}
                    >
                      {day1Ready ? (
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Clock className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {day1Ready
                          ? "Day-1 Ready (HR Verified)"
                          : "In Progress with HR"}
                      </span>
                    </span>
                  </div>

                  <Progress
                    value={pct}
                    aria-label={`Day-1 onboarding readiness for ${cand.cand_legal_name}: ${cand.cand_checklist_completed} of ${cand.cand_checklist_total} milestones complete`}
                    className="gap-1.5 [&_[data-slot=progress-track]]:h-2"
                  >
                    <ProgressLabel className="text-xs text-muted-foreground">
                      Day-1 Readiness: {cand.cand_checklist_completed} of{" "}
                      {cand.cand_checklist_total} onboarding items complete
                    </ProgressLabel>
                    <ProgressValue className="font-mono text-xs font-semibold text-foreground" />
                  </Progress>

                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarClock
                        className="size-3.5 text-brand-teal"
                        aria-hidden="true"
                      />
                      <span>
                        Target Start:{" "}
                        <strong className="font-mono font-semibold text-foreground">
                          {cand.cand_start_date}
                        </strong>
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <UserCheck
                        className="size-3.5 text-brand-indigo"
                        aria-hidden="true"
                      />
                      <span>
                        IT Account:{" "}
                        <strong className="font-medium text-foreground">
                          {cand.cand_it_ticket_ref
                            ? `Requested (${cand.cand_it_ticket_ref})`
                            : "Awaiting HR Handoff"}
                        </strong>
                      </span>
                    </span>
                    <span>
                      Sensitive docs (Gov ID / PEME):{" "}
                      <strong className="font-medium text-foreground">
                        Managed exclusively by HR
                      </strong>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
