"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Laptop,
  Lock,
  Mail,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { InvitePreBoardingSheet } from "@/components/workspace/onboarding/invite-preboarding-sheet";
import {
  ItPayloadViewerSheet,
  ItProvisioningRequestDialog,
  PromoteHireDialog,
} from "@/components/workspace/onboarding/it-provisioning-and-promotion-dialogs";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type {
  WorkspaceItProvisioningTicket,
  WorkspacePreBoardingHire,
} from "@/lib/fixtures/workspace-hr-ops";
import { cn } from "@/lib/utils";
import {
  isOuWithinActorScope,
  validatePreBoardingInvite,
} from "@/lib/workspace/hr-ops";

export interface HrOnboardingNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function OnboardingFeedbackBanner({
  notice,
}: {
  readonly notice: HrOnboardingNoticePayload | null;
}) {
  return (
    <div aria-live="polite" role="status">
      {notice && (
        <div
          className={cn(
            "flex items-start gap-2.5 rounded-xl border p-4 text-xs leading-relaxed font-medium",
            notice.tone === "error"
              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
              : notice.tone === "success"
                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                : "border-border bg-surface-subtle text-foreground"
          )}
        >
          {notice.tone === "error" ? (
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            {notice.code && (
              <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                {notice.code}
              </span>
            )}
            <p>{notice.message}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * `/onboarding` HR Onboarding Oversight Desk (Path A).
 * Strictly OU-scoped pipeline covering Pre-Boarding Invites, Step 1 IT
 * Provisioning Requests (6-field SPI-stripped DTO + HTML email preview),
 * and Step 2 Atomic Identity Promotion.
 */
export function HrOnboardingPanel() {
  const {
    emailPolicy,
    domainRecord,
    activeMember,
    orgUnits,
    employees,
    checklistTemplates,
    preBoardingHires,
    itProvisioningTickets,
    onboardingOutboxJobs,
  } = useWorkspaceState();

  const [notice, setNotice] = React.useState<HrOnboardingNoticePayload | null>(
    null
  );
  const [inviteSheetOpen, setInviteSheetOpen] = React.useState(false);
  const [itRequestHire, setItRequestHire] =
    React.useState<WorkspacePreBoardingHire | null>(null);
  const [promoteHire, setPromoteHire] =
    React.useState<WorkspacePreBoardingHire | null>(null);
  const [inspectedTicket, setInspectedTicket] =
    React.useState<WorkspaceItProvisioningTicket | null>(null);
  const [ouInviteProbeAlert, setOuInviteProbeAlert] = React.useState<{
    readonly tone: "error" | "neutral";
    readonly code: string;
    readonly message: string;
  } | null>(null);

  const unitById = React.useMemo(
    () => new Map(orgUnits.map((u) => [u.ou_id, u])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((e) => [e.emp_id, e])),
    [employees]
  );
  const templateById = React.useMemo(
    () => new Map(checklistTemplates.map((t) => [t.chk_id, t])),
    [checklistTemplates]
  );
  const ticketByPreEmpId = React.useMemo(() => {
    const map = new Map<string, WorkspaceItProvisioningTicket>();
    for (const ticket of itProvisioningTickets) {
      if (!map.has(ticket.itp_pre_emp_id)) {
        map.set(ticket.itp_pre_emp_id, ticket);
      }
    }
    return map;
  }, [itProvisioningTickets]);
  const outboxByTicketId = React.useMemo(() => {
    const map = new Map<string, (typeof onboardingOutboxJobs)[number]>();
    for (const job of onboardingOutboxJobs) {
      if (!map.has(job.obx_ticket_id)) {
        map.set(job.obx_ticket_id, job);
      }
    }
    return map;
  }, [onboardingOutboxJobs]);

  // Strictly OU-scoped pre-boarding pipeline (Finance & Executive hidden from Scoped HRBP)
  const scopedHires = React.useMemo(
    () =>
      preBoardingHires.filter((hire) =>
        isOuWithinActorScope(activeMember, hire.emp_ou_id, orgUnits)
      ),
    [activeMember, orgUnits, preBoardingHires]
  );

  const hiddenOutOfOuCount = preBoardingHires.length - scopedHires.length;

  const pipelineCounts = React.useMemo(() => {
    let preBoarding = 0;
    let itRequested = 0;
    let promoted = 0;
    for (const hire of scopedHires) {
      if (hire.emp_lifecycle_status === "ACTIVE") {
        promoted += 1;
      } else {
        preBoarding += 1;
        if (hire.pre_it_ticket_id) itRequested += 1;
      }
    }
    return { preBoarding, itRequested, promoted };
  }, [scopedHires]);

  const handleTestOutOfOuInvite403 = () => {
    const check = validatePreBoardingInvite({
      actor: activeMember,
      input: {
        emp_legal_full_name: "Out Of Scope Candidate",
        emp_job_title: "Finance Analyst",
        emp_personal_email: "out.of.scope@personal.example",
        emp_ou_id: "ou-finance",
        emp_reports_to_emp_id: "emp-001",
        emp_checklist_tpl_id: "chk-ph-standard",
        emp_target_start_date: "2027-01-05",
      },
      orgUnits,
      employees,
      existingPreBoardingHires: preBoardingHires,
    });

    if (!check.ok) {
      setOuInviteProbeAlert({
        tone: "error",
        code: check.code,
        message: check.message,
      });
      onNotifySafe({
        tone: "error",
        code: check.code,
        message: check.message,
      });
      return;
    }

    setOuInviteProbeAlert({
      tone: "neutral",
      code: "200_GLOBAL_SCOPE_ACTIVE",
      message:
        "Active session holds mgs_scope_type = ALL (/) and may invite into Finance & Executive. Switch to Marco Villanueva (Scoped Ops) to test 403_OUT_OF_OU_SCOPE.",
    });
    onNotifySafe({
      tone: "neutral",
      message:
        "Global scope active (All OUs). Switch to Marco Villanueva (Scoped Ops) to verify 403_OUT_OF_OU_SCOPE on Finance & Executive invites.",
    });
  };

  const onNotifySafe = (payload: HrOnboardingNoticePayload) => {
    setNotice(payload);
  };

  const isCorporateDomainOnly =
    emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY";

  return (
    <div className="space-y-6">
      {/* Header & Invite Trigger */}
      <section
        aria-labelledby="onboarding-desk-heading"
        className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.isGlobalScope
                    ? "border-brand-indigo/30 bg-brand-indigo-subtle text-brand-indigo"
                    : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                )}
              >
                <UserPlus className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "Onboarding Oversight Desk · ORG_OWNER (All OUs)"
                    : activeMember.isGlobalScope
                      ? "Onboarding Oversight Desk · Global PEOPLE_ADMIN"
                      : `Onboarding Oversight Desk · Scoped HRBP (${activeMember.primaryOuName})`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="gap-1.5 rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                <Mail className="size-3 text-brand-teal" aria-hidden="true" />
                <span>
                  {isCorporateDomainOnly
                    ? `CORPORATE_DOMAIN_ONLY (@${domainRecord.dmn_hostname})`
                    : "PERSONAL_EMAIL_MFA_REQUIRED (SME Mode)"}
                </span>
              </Badge>
            </div>

            <h1
              id="onboarding-desk-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              HR Onboarding Oversight Desk
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Manage incoming pre-boarding hires, dispatch strictly SPI-stripped
              IT provisioning requests (zero government IDs or PEME status), and
              execute atomic Day-1 identity promotion with 100% pre-boarding
              session revocation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/preboarding"
              className={cn(
                buttonVariants({ variant: "outline" }),
                "min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground hover:bg-surface-subtle sm:text-sm"
              )}
            >
              <Eye className="size-4 text-brand-teal" aria-hidden="true" />
              <span>Open Pre-Boarding Portal</span>
            </Link>
            <Button
              type="button"
              onClick={() => setInviteSheetOpen(true)}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
            >
              <UserPlus className="size-4" aria-hidden="true" />
              <span>Invite Pre-Boarding Hire</span>
            </Button>
          </div>
        </div>
      </section>

      {/* Live Status Feedback */}
      <OnboardingFeedbackBanner notice={notice} />

      {/* Pipeline Summary Strip + Scoped OU Boundary Check */}
      <div className="grid grid-cols-1 divide-y divide-border/60 overflow-hidden rounded-xl border border-border/80 bg-card shadow-xs lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Active Pre-Boarding
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
            {pipelineCounts.preBoarding}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {activeMember.isGlobalScope
              ? "All organization units"
              : `${hiddenOutOfOuCount} out-of-OU hidden`}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Step 1 · IT Tickets Requested
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-brand-indigo tabular-nums">
            {pipelineCounts.itRequested}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            6 operational keys only (0 SPI)
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            Step 2 · Promoted to Active
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
            {pipelineCounts.promoted}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Synced live to /roster &amp; /vault
          </p>
        </div>

        <div className="flex flex-col justify-between gap-2 p-4">
          <div className="space-y-0.5">
            <p className="font-mono text-[11px] font-semibold text-brand-teal">
              OU Invite Boundary
            </p>
            <p className="text-[11px] text-muted-foreground">
              Verify Scoped HRBP cannot invite into Finance &amp; Executive.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handleTestOutOfOuInvite403}
            className="min-h-11 min-w-11 w-full scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
          >
            <Lock className="size-3.5" aria-hidden="true" />
            <span>Test Out-of-OU Invite (403)</span>
          </Button>
        </div>
      </div>

      {ouInviteProbeAlert && (
        <div
          role="alert"
          className={cn(
            "rounded-xl border p-3.5 text-xs leading-relaxed font-medium",
            ouInviteProbeAlert.tone === "error"
              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
              : "border-border bg-surface-subtle text-foreground"
          )}
        >
          <span className="mr-2 rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
            {ouInviteProbeAlert.code}
          </span>
          <span>{ouInviteProbeAlert.message}</span>
        </div>
      )}

      {/* Pre-Boarding Queue & Readiness Review Table */}
      <Card className="overflow-hidden border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Pre-Boarding Queue &amp; Identity Promotion Pipeline (
                  {scopedHires.length})
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Step 1 approves Day-1 readiness and dispatches a strictly
                SPI-stripped IT provisioning ticket. Step 2 atomically switches
                login email, archives personal recovery email, revokes 100% of
                pre-boarding sessions, and appends the staff record to{" "}
                <Link
                  href="/roster"
                  className="font-semibold text-brand-indigo underline underline-offset-4"
                >
                  /roster
                </Link>{" "}
                and{" "}
                <Link
                  href="/vault"
                  className="font-semibold text-brand-indigo underline underline-offset-4"
                >
                  /vault
                </Link>
                .
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border/60 bg-muted/30 hover:bg-muted/30">
                <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground">
                  Candidate &amp; Contact
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Target OU &amp; Manager
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Checklist &amp; Day-1 Packet
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  IT Provisioning (Step 1)
                </TableHead>
                <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground">
                  Oversight Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {scopedHires.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    No pre-boarding candidates are currently queued inside your
                    authorized organization units.
                  </TableCell>
                </TableRow>
              ) : (
                scopedHires.map((hire) => {
                  const unit = unitById.get(hire.emp_ou_id);
                  const manager = employeeById.get(hire.emp_reports_to_emp_id);
                  const template = templateById.get(hire.emp_checklist_tpl_id);
                  const ticket = ticketByPreEmpId.get(hire.pre_emp_id) ?? null;
                  const pct = Math.min(
                    100,
                    Math.round(
                      (hire.pre_checklist_completed /
                        Math.max(1, hire.pre_checklist_total)) *
                        100
                    )
                  );
                  const isActive = hire.emp_lifecycle_status === "ACTIVE";

                  return (
                    <TableRow
                      key={hire.pre_emp_id}
                      className={cn(
                        "border-border/60 hover:bg-muted/30",
                        isActive && "bg-status-working-bg/20"
                      )}
                    >
                      <TableCell className="px-5 py-4 align-top whitespace-normal">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-foreground">
                              {hire.emp_legal_full_name}
                            </span>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "rounded-full border px-2 py-0 text-[10px] font-semibold",
                                isActive
                                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                  : "border-brand-indigo/30 bg-primary-subtle text-brand-indigo"
                              )}
                            >
                              {hire.emp_lifecycle_status}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {hire.emp_job_title}
                          </p>
                          <p className="font-mono text-[11px] text-foreground">
                            {isActive
                              ? `Login: ${hire.emp_corporate_email}`
                              : `Personal: ${hire.emp_personal_email}`}
                          </p>
                          {isActive && hire.emp_recovery_exit_email && (
                            <p className="font-mono text-[10px] text-muted-foreground">
                              Recovery archived: {hire.emp_recovery_exit_email}{" "}
                              · {hire.pre_sessions_revoked_count} pre-boarding
                              sessions revoked
                            </p>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="py-4 align-top whitespace-normal">
                        <div className="space-y-1 text-xs">
                          <p className="font-medium text-foreground">
                            {unit?.ou_name ?? hire.emp_ou_id}
                          </p>
                          <code className="inline-block rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-brand-teal">
                            {unit?.ou_materialized_path ?? "—"}
                          </code>
                          <p className="text-[11px] text-muted-foreground">
                            Reports to:{" "}
                            <span className="font-medium text-foreground">
                              {manager?.emp_legal_full_name ??
                                hire.emp_reports_to_emp_id}
                            </span>
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            Start: {hire.emp_target_start_date}
                          </p>
                        </div>
                      </TableCell>

                      <TableCell className="min-w-48 py-4 align-top whitespace-normal">
                        <div className="space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-foreground">
                              {hire.pre_checklist_completed}/
                              {hire.pre_checklist_total} items
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                              {pct}%
                            </span>
                          </div>
                          <Progress
                            value={pct}
                            aria-label={`${hire.emp_legal_full_name} checklist completion ${pct}%`}
                            className="gap-0"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className="rounded px-1.5 py-0 font-mono text-[10px]"
                            >
                              {template?.chk_code ?? hire.emp_checklist_tpl_id}
                            </Badge>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "rounded-full border px-2 py-0 text-[10px] font-semibold",
                                hire.pre_day1_packet_status === "SIGNED_RA8792"
                                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                  : "border-status-break-border bg-status-break-bg text-status-break-fg"
                              )}
                            >
                              {hire.pre_day1_packet_status === "SIGNED_RA8792"
                                ? "RA 8792 Signed"
                                : "Packet Pending"}
                            </Badge>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell className="py-4 align-top whitespace-normal">
                        {ticket ? (
                          <div className="space-y-1.5 text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant="secondary"
                                className={cn(
                                  "gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                                  ticket.itp_status === "FULFILLED"
                                    ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                    : "border-status-break-border bg-status-break-bg text-status-break-fg"
                                )}
                              >
                                <Laptop
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                <span>
                                  {ticket.itp_ticket_ref} · {ticket.itp_status}
                                </span>
                              </Badge>
                            </div>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {ticket.itp_proposed_email}
                            </p>
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => setInspectedTicket(ticket)}
                              className="h-9 min-h-9 px-2 text-xs font-semibold text-brand-indigo hover:bg-brand-indigo-subtle"
                            >
                              <Eye
                                className="mr-1.5 size-3.5"
                                aria-hidden="true"
                              />
                              <span>Inspect SPI-Stripped Payload</span>
                            </Button>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-subtle px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                            <ClipboardCheck
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>Awaiting Step 1 Approval</span>
                          </span>
                        )}
                      </TableCell>

                      <TableCell className="px-5 py-4 text-right align-top">
                        {isActive ? (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Link
                              href="/roster"
                              className={cn(
                                buttonVariants({ variant: "outline" }),
                                "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                              )}
                            >
                              <ShieldCheck
                                className="size-3.5 text-status-working-fg"
                                aria-hidden="true"
                              />
                              <span>View in Roster</span>
                              <ArrowRight
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            </Link>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {!ticket && (
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setItRequestHire(hire)}
                                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-brand-indigo/40 bg-card px-3 text-xs font-semibold text-brand-indigo hover:bg-brand-indigo-subtle"
                              >
                                <Laptop
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>Step 1: Request IT Account</span>
                              </Button>
                            )}

                            <Button
                              type="button"
                              onClick={() => setPromoteHire(hire)}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
                            >
                              <UserCheck
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>Step 2: Promote to Active</span>
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Invite Pre-Boarding Hire Sheet */}
      <InvitePreBoardingSheet
        open={inviteSheetOpen}
        onOpenChange={setInviteSheetOpen}
        onNotify={onNotifySafe}
      />

      {/* Step 1: Approve for Day 1 & Request IT Account Dialog */}
      <ItProvisioningRequestDialog
        key={itRequestHire?.pre_emp_id ?? "it-closed"}
        hire={itRequestHire}
        onClose={() => setItRequestHire(null)}
        onCreatedTicket={(ticket) => setInspectedTicket(ticket)}
        onNotify={onNotifySafe}
      />

      {/* Step 1: SPI-Stripped HTML Email & JSON Payload Viewer Sheet */}
      <ItPayloadViewerSheet
        ticket={inspectedTicket}
        outboxJob={
          inspectedTicket
            ? (outboxByTicketId.get(inspectedTicket.itp_id) ?? null)
            : null
        }
        onClose={() => setInspectedTicket(null)}
      />

      {/* Step 2: Atomic Identity Promotion Dialog */}
      <PromoteHireDialog
        key={promoteHire?.pre_emp_id ?? "promote-closed"}
        hire={promoteHire}
        linkedTicket={
          promoteHire
            ? (ticketByPreEmpId.get(promoteHire.pre_emp_id) ?? null)
            : null
        }
        onClose={() => setPromoteHire(null)}
        onNotify={onNotifySafe}
      />
    </div>
  );
}
