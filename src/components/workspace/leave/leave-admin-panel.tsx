"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  Coins,
  FileSpreadsheet,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LeaveApprovalsTab } from "@/components/workspace/leave/leave-approvals-tab";
import { LeaveBalancesTab } from "@/components/workspace/leave/leave-balances-tab";
import { LeavePoliciesTab } from "@/components/workspace/leave/leave-policies-tab";
import { useLeaveWorkspace } from "@/components/workspace/leave/use-leave-workspace";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export type LeaveAdminTab = "approvals" | "balances" | "policies";

export interface LeaveNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function LeaveFeedbackBanner({
  notice,
}: {
  readonly notice: LeaveNoticePayload | null;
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
 * `/leave` HR Leave & Time-Off Administration workspace for `ORG_OWNER` and
 * `PEOPLE_ADMIN` (Global & Scoped HRBP). Organizes Approval Queue & Roster,
 * Balances / Accruals / PH SIL Cash Conversion, and Statutory Leave Policies
 * across 3 accessible `@base-ui/react` tabs.
 */
export function LeaveAdminPanel() {
  const { activeMember } = useWorkspaceState();
  const {
    state,
    loading,
    error,
    busy,
    refresh,
    createPolicy,
    updatePolicy,
    decideRequest,
    cancelRequest,
    adjustBalances,
  } = useLeaveWorkspace();

  const [activeTab, setActiveTab] = React.useState<LeaveAdminTab>("approvals");
  const [notice, setNotice] = React.useState<LeaveNoticePayload | null>(null);

  const pendingCount = React.useMemo(
    () =>
      (state?.requests ?? []).filter((req) => req.lvrStatus === "PENDING")
        .length,
    [state?.requests]
  );

  const activePoliciesCount = React.useMemo(
    () => (state?.policies ?? []).filter((pol) => pol.lvpIsActive).length,
    [state?.policies]
  );

  return (
    <div className="space-y-6">
      {/* Calm Header & Active HR Scope Metadata */}
      <section
        aria-labelledby="leave-admin-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.isGlobalScope
                    ? "border-primary/30 bg-primary-subtle text-primary"
                    : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                )}
              >
                <CalendarDays className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "Leave Administration · ORG_OWNER (All OUs)"
                    : activeMember.isGlobalScope
                      ? "Leave Administration · Global PEOPLE_ADMIN (All OUs)"
                      : `Leave Administration · Scoped HRBP (${activeMember.primaryOuName})`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                Labor Code Art. 95 SIL · RA 11210 · RA 8187 · RA 11861
              </Badge>
            </div>

            <h1
              id="leave-admin-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Leave &amp; Time-Off Administration
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Review scoped leave requests with Anti-Self-Approval and RA 10173
              medical SPI isolation, run monthly accruals and year-end PH SIL
              cash conversions, and maintain statutory leave floors.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/70 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>
                {activeMember.isGlobalScope
                  ? "ALL OUs (/) · Policies Editable"
                  : `${activeMember.primaryOuPath} · Policies Read-Only`}
              </span>
            </Badge>

            <Button
              type="button"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void refresh()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </div>
      </section>

      <LeaveFeedbackBanner notice={notice} />

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs font-medium text-status-overbreak-fg"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      {/* 3 Clean @base-ui/react Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "approvals" ||
            value === "balances" ||
            value === "policies"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="approvals"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <CalendarCheck2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Approval Queue ({pendingCount} pending)
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="balances"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Coins className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Balances &amp; PH SIL ({state?.balances.length ?? 0})
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="policies"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <FileSpreadsheet className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Leave Policies ({activePoliciesCount} active)
            </span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="approvals" className="space-y-6">
          <LeaveApprovalsTab
            state={state}
            loading={loading}
            busy={busy}
            onDecide={decideRequest}
            onCancel={cancelRequest}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="balances" className="space-y-6">
          <LeaveBalancesTab
            state={state}
            loading={loading}
            busy={busy}
            onAdjust={adjustBalances}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="policies" className="space-y-6">
          <LeavePoliciesTab
            state={state}
            loading={loading}
            busy={busy}
            onCreatePolicy={createPolicy}
            onUpdatePolicy={updatePolicy}
            onNotify={setNotice}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
