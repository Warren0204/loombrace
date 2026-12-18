"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Laptop,
  Lock,
  Mail,
  ShieldCheck,
  UserCheck,
  Webhook,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { HrOnboardingNoticePayload } from "@/components/workspace/hr-onboarding-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  SYNTHETIC_IT_WEBHOOK_URL,
  type WorkspaceItProvisioningTicket,
  type WorkspaceOnboardingOutboxJob,
  type WorkspacePreBoardingHire,
} from "@/lib/fixtures/workspace-hr-ops";
import { cn } from "@/lib/utils";
import { proposeCorporateEmail } from "@/lib/workspace/hr-ops";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

/* ============================================================================
 * STEP 1: APPROVE FOR DAY 1 & REQUEST IT ACCOUNT DIALOG
 * ========================================================================== */

export interface ItProvisioningRequestDialogProps {
  readonly hire: WorkspacePreBoardingHire | null;
  readonly onClose: () => void;
  readonly onCreatedTicket: (ticket: WorkspaceItProvisioningTicket) => void;
  readonly onNotify: (notice: HrOnboardingNoticePayload) => void;
}

export function ItProvisioningRequestDialog({
  hire,
  onClose,
  onCreatedTicket,
  onNotify,
}: ItProvisioningRequestDialogProps) {
  const { domainRecord, requestItProvisioningForHire } = useWorkspaceState();

  const [proposedEmail, setProposedEmail] = React.useState<string>(() =>
    hire
      ? proposeCorporateEmail(
          hire.emp_legal_full_name,
          domainRecord.dmn_hostname
        )
      : ""
  );
  const [optionalWebhookUrl, setOptionalWebhookUrl] = React.useState<string>(
    SYNTHETIC_IT_WEBHOOK_URL
  );
  const [dialogError, setDialogError] = React.useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hire) return;

    const result = await requestItProvisioningForHire({
      preEmpId: hire.pre_emp_id,
      proposedEmail,
      optionalWebhookUrl,
    });

    if (!result.ok) {
      setDialogError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    onClose();
    if (result.ticket) {
      onCreatedTicket(result.ticket);
    }
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <Dialog
      open={hire !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        {hire && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <Laptop
                  className="size-4 text-primary"
                  aria-hidden="true"
                />
                <span>Step 1 · Approve for Day 1 &amp; Request IT Account</span>
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                Creates an <code className="font-mono">it_provisioning_tickets</code>{" "}
                record and dispatches strictly 6 operational fields (zero
                government IDs, zero PEME health records, zero personal SPI).
              </DialogDescription>
            </DialogHeader>

            <form
              id="it-provisioning-form"
              onSubmit={handleSubmit}
              noValidate
              className="space-y-4 py-1"
            >
              {dialogError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{dialogError}</span>
                </div>
              )}

              <div className="rounded-xl border border-brand-teal/30 bg-brand-teal-subtle/60 p-3 text-xs text-accent-foreground">
                <strong>RA 10173 Data Minimization Guarantee:</strong> Outbound
                email and optional webhook transmit strictly{" "}
                <code className="font-mono">
                  legalName, jobTitle, orgUnitName, managerName, startDate,
                  proposedEmail
                </code>
                .
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="itp-proposed-email"
                  className="block text-xs font-semibold text-foreground"
                >
                  Proposed corporate email
                </label>
                <input
                  id="itp-proposed-email"
                  type="email"
                  required
                  value={proposedEmail}
                  onChange={(event) => {
                    setProposedEmail(event.target.value);
                    setDialogError(null);
                  }}
                  className={cn(INPUT_CLASS, "font-mono")}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="itp-webhook-url"
                  className="block text-xs font-semibold text-foreground"
                >
                  Optional IT Service Desk HTTPS webhook (SSRF guarded)
                </label>
                <input
                  id="itp-webhook-url"
                  type="url"
                  value={optionalWebhookUrl}
                  onChange={(event) => {
                    setOptionalWebhookUrl(event.target.value);
                    setDialogError(null);
                  }}
                  placeholder={SYNTHETIC_IT_WEBHOOK_URL}
                  aria-describedby="itp-webhook-hint"
                  className={cn(INPUT_CLASS, "font-mono text-xs")}
                />
                <p
                  id="itp-webhook-hint"
                  className="text-[11px] text-muted-foreground"
                >
                  Leave blank for HTML email handoff only, or enter an HTTPS
                  endpoint (rejects HTTP, credentials, and private/loopback
                  SSRF addresses).
                </p>
              </div>
            </form>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="it-provisioning-form"
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Create IT Ticket &amp; Dispatch
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * STEP 1: SPI-STRIPPED HTML EMAIL & OUTBOX JSON PAYLOAD INSPECTOR SHEET
 * ========================================================================== */

export interface ItPayloadViewerSheetProps {
  readonly ticket: WorkspaceItProvisioningTicket | null;
  readonly outboxJob: WorkspaceOnboardingOutboxJob | null;
  readonly onClose: () => void;
}

export function ItPayloadViewerSheet({
  ticket,
  outboxJob,
  onClose,
}: ItPayloadViewerSheetProps) {
  return (
    <Sheet
      open={ticket !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full max-w-xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-xl"
      >
        {ticket && (
          <>
            <SheetHeader className="border-b border-border px-6 py-5 pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="rounded-full bg-primary-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                >
                  {ticket.itp_ticket_ref} · {ticket.itp_id}
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full font-mono text-[10px]"
                >
                  {ticket.itp_status}
                </Badge>
              </div>
              <SheetTitle className="pt-1 text-lg font-semibold">
                SPI-Stripped IT Provisioning Dispatch
              </SheetTitle>
              <SheetDescription className="text-xs leading-relaxed">
                Inspect both the formatted IT email handoff and the exact{" "}
                <code className="font-mono">outbox_jobs</code> JSON payload
                transmitted outside Loombrace.
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-5 px-6 py-5">
              {/* Privacy Exclusion Verification Strip */}
              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-lg border border-status-working-border bg-status-working-bg/50 p-2.5 font-semibold text-status-working-fg">
                  0 Gov IDs
                </div>
                <div className="rounded-lg border border-status-working-border bg-status-working-bg/50 p-2.5 font-semibold text-status-working-fg">
                  0 PEME / Health
                </div>
                <div className="rounded-lg border border-status-working-border bg-status-working-bg/50 p-2.5 font-semibold text-status-working-fg">
                  0 Personal SPI
                </div>
              </div>

              {/* Formatted HTML Email Preview (Safe React JSX — zero dangerouslySetInnerHTML) */}
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Mail
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>Formatted IT Provisioning Email Preview</span>
                </h3>
                <div className="overflow-hidden rounded-xl border border-border bg-background text-xs">
                  <div className="border-b border-border bg-surface-subtle/70 px-4 py-2.5 text-[11px] text-muted-foreground">
                    <p>
                      <strong className="text-foreground">Subject:</strong> [
                      {ticket.itp_ticket_ref}] Day-1 Account Provisioning —{" "}
                      {ticket.itp_payload_dto.legalName} (Start{" "}
                      {ticket.itp_payload_dto.startDate})
                    </p>
                    <p>
                      <strong className="text-foreground">Channel:</strong>{" "}
                      {outboxJob?.obx_channel ?? "EMAIL_AND_WEBHOOK"} ·{" "}
                      {outboxJob?.obx_endpoint_host ?? "mail-relay"}
                    </p>
                  </div>
                  <div className="space-y-3 p-4">
                    <p className="text-foreground">
                      Hello IT Service Desk, please provision a corporate
                      workstation and mailbox for the approved incoming hire
                      below:
                    </p>
                    <dl className="divide-y divide-border rounded-lg border border-border bg-card px-3">
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">Legal Name</dt>
                        <dd className="font-semibold text-foreground">
                          {ticket.itp_payload_dto.legalName}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">Job Title</dt>
                        <dd className="font-medium text-foreground">
                          {ticket.itp_payload_dto.jobTitle}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">
                          Organization Unit
                        </dt>
                        <dd className="font-medium text-foreground">
                          {ticket.itp_payload_dto.orgUnitName}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">
                          Reporting Manager
                        </dt>
                        <dd className="font-medium text-foreground">
                          {ticket.itp_payload_dto.managerName}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">Start Date</dt>
                        <dd className="font-mono text-foreground">
                          {ticket.itp_payload_dto.startDate}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">
                          Proposed Email
                        </dt>
                        <dd className="font-mono font-semibold text-primary">
                          {ticket.itp_payload_dto.proposedEmail}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>

              <Separator className="bg-border/60" />

              {/* Outbox JSON Payload */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Webhook
                      className="size-4 text-brand-teal"
                      aria-hidden="true"
                    />
                    <span>
                      SPI-Stripped <code className="font-mono">outbox_jobs</code>{" "}
                      JSON ({outboxJob?.obx_id ?? "obx"})
                    </span>
                  </h3>
                  <Badge
                    variant="secondary"
                    className="gap-1 rounded-full bg-status-working-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>6 Operational Keys</span>
                  </Badge>
                </div>
                <pre
                  tabIndex={0}
                  className="overflow-x-auto rounded-xl border border-border bg-surface-subtle/50 p-3.5 font-mono text-[11px] leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {outboxJob?.obx_payload_json ??
                    JSON.stringify(ticket.itp_payload_dto, null, 2)}
                </pre>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/* ============================================================================
 * STEP 2: ATOMIC IDENTITY PROMOTION DIALOG
 * ========================================================================== */

export interface PromoteHireDialogProps {
  readonly hire: WorkspacePreBoardingHire | null;
  readonly linkedTicket: WorkspaceItProvisioningTicket | null;
  readonly onClose: () => void;
  readonly onNotify: (notice: HrOnboardingNoticePayload) => void;
}

export function PromoteHireDialog({
  hire,
  linkedTicket,
  onClose,
  onNotify,
}: PromoteHireDialogProps) {
  const { emailPolicy, domainRecord, promotePreBoardingHireToActive } =
    useWorkspaceState();

  const [corporateEmail, setCorporateEmail] = React.useState<string>(() =>
    linkedTicket?.itp_proposed_email ??
    (hire
      ? proposeCorporateEmail(
          hire.emp_legal_full_name,
          domainRecord.dmn_hostname
        )
      : "")
  );
  const [dialogError, setDialogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const isCorporateDomainOnly =
    emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY";

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hire) return;

    const result = await promotePreBoardingHireToActive({
      preEmpId: hire.pre_emp_id,
      corporateEmail,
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

    onClose();
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <Dialog
      open={hire !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        {hire && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <UserCheck
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
                <span>Step 2 · Atomic Identity Promotion</span>
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                Promote{" "}
                <strong className="text-foreground">
                  {hire.emp_legal_full_name}
                </strong>{" "}
                from <code className="font-mono">PRE_BOARDING</code> to{" "}
                <code className="font-mono">ACTIVE</code>.
              </DialogDescription>
            </DialogHeader>

            <form
              id="promote-hire-form"
              onSubmit={handleSubmit}
              noValidate
              className="space-y-4 py-1"
            >
              {/* Dual Email Policy Banner */}
              <div
                role="note"
                className={cn(
                  "flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed",
                  isCorporateDomainOnly
                    ? "border-primary/30 bg-primary-subtle/60 text-primary"
                    : "border-brand-teal/30 bg-brand-teal-subtle/60 text-accent-foreground"
                )}
              >
                {isCorporateDomainOnly ? (
                  <Lock
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <ShieldCheck
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <p>
                  {isCorporateDomainOnly ? (
                    <>
                      <strong>CORPORATE_DOMAIN_ONLY active:</strong> Active
                      login email must match verified domain{" "}
                      <code className="font-mono font-semibold">
                        @{domainRecord.dmn_hostname}
                      </code>
                      . Personal domains fail with{" "}
                      <code className="font-mono font-semibold">
                        422_CORPORATE_DOMAIN_REQUIRED
                      </code>
                      .
                    </>
                  ) : (
                    <>
                      <strong>
                        Flexible SME Mode (PERSONAL_EMAIL_MFA_REQUIRED):
                      </strong>{" "}
                      Corporate or individual personal email accepted; personal
                      logins require mandatory AAL2 MFA enrollment upon first
                      active sign-in.
                    </>
                  )}
                </p>
              </div>

              {dialogError && (
                <div
                  role="alert"
                  className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                >
                  {dialogError.code && (
                    <p className="mb-1 font-mono text-[11px] font-semibold">
                      {dialogError.code}
                    </p>
                  )}
                  <p>{dialogError.message}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="promote-corp-email"
                  className="block text-xs font-semibold text-foreground"
                >
                  Active login email (
                  <code className="font-mono">emp_corporate_email</code>)
                </label>
                <input
                  id="promote-corp-email"
                  type="email"
                  required
                  value={corporateEmail}
                  onChange={(event) => {
                    setCorporateEmail(event.target.value);
                    setDialogError(null);
                  }}
                  placeholder={`name@${domainRecord.dmn_hostname}`}
                  className={cn(INPUT_CLASS, "font-mono")}
                />
              </div>

              <div className="space-y-1.5 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs">
                <p className="font-semibold text-foreground">
                  Atomic Promotion Commit Summary
                </p>
                <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>
                    Archives{" "}
                    <code className="font-mono text-foreground">
                      {hire.emp_personal_email}
                    </code>{" "}
                    into{" "}
                    <code className="font-mono">emp_recovery_exit_email</code>
                  </li>
                  <li>
                    Transitions <code className="font-mono">emp_lifecycle_status</code>{" "}
                    → <strong className="text-foreground">ACTIVE</strong> and
                    marks{" "}
                    <code className="font-mono">itp_status = FULFILLED</code>
                  </li>
                  <li>
                    Revokes <strong>100% of pre-boarding sessions</strong>{" "}
                    (<code className="font-mono">sessions_revoked_count</code>)
                  </li>
                  <li>
                    Appends promoted employee immediately to{" "}
                    <strong>/roster</strong> and <strong>/vault</strong>
                  </li>
                </ul>
              </div>
            </form>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="promote-hire-form"
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Promote to Active
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
