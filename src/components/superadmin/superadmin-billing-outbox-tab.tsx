"use client";

import * as React from "react";
import {
  Activity,
  CreditCard,
  Eye,
  Lock,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  useSuperadminState,
  type SuperadminControlNotice,
} from "@/components/superadmin/superadmin-state-provider";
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
import type {
  OutboxJobStatus,
  PlatformOutboxJob,
} from "@/lib/fixtures/superadmin";
import { cn } from "@/lib/utils";

export interface SuperadminBillingOutboxTabProps {
  readonly onNotice: (notice: SuperadminControlNotice) => void;
}

const OUTBOX_STATUS_FILTER_ITEMS: Record<string, string> = {
  ALL: "All outbox statuses",
  DEAD_LETTER: "DEAD_LETTER",
  FAILED_RETRY: "FAILED_RETRY",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  PENDING: "PENDING",
  PROCESSING: "PROCESSING",
  COMPLETED: "COMPLETED",
};

function getOutboxBadgeClasses(status: OutboxJobStatus): string {
  switch (status) {
    case "COMPLETED":
      return "border-status-working-border bg-status-working-bg text-status-working-fg";
    case "PENDING":
    case "PROCESSING":
      return "border-primary/35 bg-primary-subtle text-primary";
    case "FAILED_RETRY":
    case "QUOTA_EXCEEDED":
      return "border-status-break-border bg-status-break-bg text-status-break-fg";
    case "DEAD_LETTER":
      return "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg";
  }
}

export function SuperadminBillingOutboxTab({
  onNotice,
}: SuperadminBillingOutboxTabProps) {
  const { tenants, outboxJobs, requeueOutboxJob, runExpiredArchivePurge } =
    useSuperadminState();
  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
  const [inspectedJob, setInspectedJob] =
    React.useState<PlatformOutboxJob | null>(null);
  const [purging, setPurging] = React.useState(false);

  const filteredJobs = React.useMemo(() => {
    if (statusFilter === "ALL") return outboxJobs;
    return outboxJobs.filter((job) => job.obx_status === statusFilter);
  }, [outboxJobs, statusFilter]);

  const handleRequeue = async (obxId: string) => {
    const result = await requeueOutboxJob(obxId);
    if (!result.ok) {
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditId,
      message: result.message,
    });
  };

  const handleArchivePurge = async () => {
    setPurging(true);
    try {
      const result = await runExpiredArchivePurge();
      onNotice({
        tone: result.ok ? "success" : "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Section 1: Cross-Tenant Billing Subscriptions & Webhook Idempotency */}
      <Card className="border border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CreditCard
                  className="size-4 text-primary"
                  aria-hidden="true"
                />
                <CardTitle className="text-base font-semibold text-foreground">
                  Cross-Tenant Billing Subscriptions &amp; Webhook Idempotency
                </CardTitle>
              </div>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Tracks{" "}
                <code className="font-mono text-foreground">HITPAY</code>,{" "}
                <code className="font-mono text-foreground">PADDLE</code>, and{" "}
                <code className="font-mono text-foreground">
                  OFFLINE_INVOICE
                </code>{" "}
                subscriptions alongside{" "}
                <code className="font-mono text-foreground">
                  sub_last_provider_event_id
                </code>{" "}
                idempotency checkpoints.
              </CardDescription>
            </div>

            <Button
              type="button"
              variant="outline"
              disabled={purging}
              onClick={() => void handleArchivePurge()}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <Trash2 className="size-3.5 text-destructive" aria-hidden="true" />
              <span>
                {purging ? "Running Archive Purge…" : "Run 30-Day Archive Purge"}
              </span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-border bg-surface-subtle/50 hover:bg-surface-subtle/50">
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Organization
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Provider
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Billing Terms
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Invoice Ref
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  sub_last_provider_event_id
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Period End (UTC)
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.map((tenant) => (
                <TableRow
                  key={tenant.subscription.sub_id}
                  className="border-b border-border"
                >
                  <TableCell className="px-4 py-3 text-xs font-semibold text-foreground">
                    {tenant.org_name}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <Badge
                      variant="outline"
                      className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-semibold text-foreground"
                    >
                      {tenant.subscription.sub_provider}
                    </Badge>
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {tenant.subscription.sub_seat_quantity} seats ·{" "}
                    {tenant.subscription.sub_currency} ·{" "}
                    {tenant.subscription.sub_billing_interval}
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono text-xs text-foreground">
                    {tenant.subscription.sub_invoice_ref ?? "—"}
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                    {tenant.subscription.sub_last_provider_event_id ?? "none"}
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono text-[11px] text-muted-foreground">
                    {tenant.subscription.sub_current_period_end_utc ??
                      "Perpetual sandbox"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Section 2: Platform Outbox Jobs Queue (Zero Employee SPI) */}
      <Card className="border border-border bg-card">
        <CardHeader className="gap-4 border-b border-border pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Activity
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
                <CardTitle className="text-base font-semibold text-foreground">
                  Platform Outbox Queue (outbox_jobs)
                </CardTitle>
              </div>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Requeue{" "}
                <code className="font-mono text-foreground">DEAD_LETTER</code>,{" "}
                <code className="font-mono text-foreground">FAILED_RETRY</code>,
                or{" "}
                <code className="font-mono text-foreground">
                  QUOTA_EXCEEDED
                </code>{" "}
                billing and delivery jobs. Payloads are strictly PII-redacted
                control-plane metadata.
              </CardDescription>
            </div>

            <div className="w-full sm:w-56">
              <label htmlFor="outbox-status-filter" className="sr-only">
                Filter outbox jobs by status
              </label>
              <Select
                items={OUTBOX_STATUS_FILTER_ITEMS}
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value ?? "ALL")}
              >
                <SelectTrigger
                  id="outbox-status-filter"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
                >
                  <SlidersHorizontal
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(OUTBOX_STATUS_FILTER_ITEMS).map(
                    ([val, label]) => (
                      <SelectItem key={val} value={val}>
                        {label}
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-border bg-surface-subtle/50 hover:bg-surface-subtle/50">
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Job ID &amp; Type
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Organization
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Status (obx_status)
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Attempts &amp; Key
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Diagnostic
                </TableHead>
                <TableHead className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredJobs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="px-4 py-8 text-center text-xs text-muted-foreground"
                  >
                    No platform outbox jobs match the selected status filter.
                  </TableCell>
                </TableRow>
              ) : (
                filteredJobs.map((job) => {
                  const isRetryable =
                    job.obx_status === "DEAD_LETTER" ||
                    job.obx_status === "FAILED_RETRY" ||
                    job.obx_status === "QUOTA_EXCEEDED";

                  return (
                    <TableRow
                      key={job.obx_id}
                      className="border-b border-border"
                    >
                      <TableCell className="px-4 py-3.5 align-top">
                        <p className="font-mono text-xs font-semibold text-foreground">
                          {job.obx_id}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {job.obx_job_type}
                        </p>
                      </TableCell>
                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <p className="text-xs font-medium text-foreground">
                          {job.obx_org_name}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {job.obx_provider}
                        </p>
                      </TableCell>
                      <TableCell className="px-4 py-3.5 align-top">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                            getOutboxBadgeClasses(job.obx_status)
                          )}
                        >
                          {job.obx_status}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-4 py-3.5 align-top font-mono text-[11px] text-muted-foreground tabular-nums">
                        <p>
                          {job.obx_attempt_count} / {job.obx_max_attempts}
                        </p>
                        <p>{job.obx_idempotency_key}</p>
                      </TableCell>
                      <TableCell className="max-w-xs px-4 py-3.5 align-top whitespace-normal text-xs text-muted-foreground">
                        {job.obx_last_error_code ? (
                          <div className="space-y-0.5">
                            <p className="font-mono text-[11px] font-semibold text-status-overbreak-fg">
                              {job.obx_last_error_code}
                            </p>
                            <p className="text-[11px]">
                              {job.obx_last_error_summary}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px]">
                            Healthy — updated {job.obx_updated_at_utc}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="px-4 py-3.5 text-right align-top">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setInspectedJob(job)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong px-2.5 text-xs font-medium"
                          >
                            <Eye className="size-3.5" aria-hidden="true" />
                            <span>Payload</span>
                          </Button>
                          {isRetryable && (
                            <Button
                              type="button"
                              onClick={() => handleRequeue(job.obx_id)}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold"
                            >
                              <RefreshCw
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>Requeue Job</span>
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Zero-PII Outbox Payload Inspector Sheet */}
      <Sheet
        open={inspectedJob !== null}
        onOpenChange={(open) => {
          if (!open) setInspectedJob(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-md overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-md"
        >
          <SheetHeader className="border-b border-border px-6 py-5 pr-12">
            <SheetTitle className="text-base font-semibold text-foreground">
              Zero-PII Outbox Payload Inspector
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground">
              {inspectedJob
                ? `${inspectedJob.obx_id} · ${inspectedJob.obx_job_type} (${inspectedJob.obx_org_name})`
                : ""}
            </SheetDescription>
          </SheetHeader>

          {inspectedJob && (
            <div className="space-y-4 px-6 py-5 text-xs">
              <div
                role="note"
                className="flex items-start gap-2 rounded-lg border border-brand-teal/40 bg-brand-teal-subtle/70 p-3 text-accent-foreground"
              >
                <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p>
                  Strict Zero-PII-Snooping boundary: outbox inspection displays
                  only billing reconciliation IDs, status metadata, and
                  non-sensitive operational summaries. Zero employee SPI or 201
                  content is serialized.
                </p>
              </div>

              <pre
                tabIndex={0}
                className="overflow-x-auto rounded-lg border border-border bg-surface-subtle/60 p-4 font-mono text-[11px] leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {inspectedJob.obx_payload_summary_json}
              </pre>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
