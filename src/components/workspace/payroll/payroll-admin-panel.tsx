"use client";

import * as React from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PayrollCompensationTab } from "@/components/workspace/payroll/payroll-compensation-tab";
import { PayrollExportsTab } from "@/components/workspace/payroll/payroll-exports-tab";
import { PayrollRunsTab } from "@/components/workspace/payroll/payroll-runs-tab";
import { usePayrollWorkspace } from "@/components/workspace/payroll/use-payroll-workspace";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export type PayrollAdminTab = "runs" | "compensation" | "exports";

export interface PayrollNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function PayrollFeedbackBanner({
  notice,
}: {
  readonly notice: PayrollNoticePayload | null;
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
 * `/payroll` PH Statutory Payroll Administration workspace for `ORG_OWNER` and
 * `PEOPLE_ADMIN` (Global & OU-Scoped HRBP). Organizes Payroll Runs &
 * Finalization, Employee Compensation & 13th-Month Ledger, and Bank & Statutory
 * Remittance Exports across 3 accessible `@base-ui/react` tabs.
 */
export function PayrollAdminPanel() {
  const { activeMember } = useWorkspaceState();
  const {
    state,
    selectedPeriodId,
    loading,
    error,
    busy,
    selectPeriod,
    refresh,
    upsertCompensation,
    createPeriod,
    addAdjustment,
    deleteAdjustment,
    computePeriod,
    approvePeriod,
    finalizePeriod,
  } = usePayrollWorkspace();

  const [activeTab, setActiveTab] = React.useState<PayrollAdminTab>("runs");
  const [notice, setNotice] = React.useState<PayrollNoticePayload | null>(null);

  const selectedPeriod = React.useMemo(
    () =>
      (state?.periods ?? []).find((p) => p.prpId === selectedPeriodId) ?? null,
    [selectedPeriodId, state?.periods]
  );

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="payroll-admin-heading"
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
                <Banknote className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isGlobalScope
                    ? "Global Payroll Scope (/)"
                    : `OU-Scoped Register (${activeMember.primaryOuPath})`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="gap-1 rounded-md border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground"
              >
                <ShieldCheck
                  className="size-3.5 text-brand-teal"
                  aria-hidden="true"
                />
                <span>AAL2 MFA Enforced</span>
              </Badge>
            </div>

            <h1
              id="payroll-admin-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Statutory Payroll &amp; Payslips
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Run exact centavo calculations for SSS (RA 11199 + WISP/EC),
              PhilHealth (5%), Pag-IBIG (Circular 460), BIR TRAIN withholding
              tax, Night Shift Differential (Art. 86), and PD 851 13th-month
              accruals. Finalized runs seal immutable archival PDF payslips
              under 5-year tax retention.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void refresh()}
              disabled={loading || busy}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
            >
              <RefreshCw
                className={cn(
                  "size-4",
                  loading && "animate-spin motion-reduce:animate-none"
                )}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </div>
        </div>
      </section>

      <PayrollFeedbackBanner notice={notice} />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs leading-relaxed text-status-overbreak-fg"
        >
          {error.code && (
            <p className="mb-1 font-mono text-[11px] font-semibold">
              {error.code}
            </p>
          )}
          <p>{error.message}</p>
        </div>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "runs" ||
            value === "compensation" ||
            value === "exports"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="runs"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Banknote className="size-4 shrink-0" aria-hidden="true" />
            <span>Payroll Runs &amp; Finalization</span>
          </TabsTrigger>
          <TabsTrigger
            value="compensation"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Wallet className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Compensation &amp; 13th-Month ({state?.compensation.length ?? 0})
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="exports"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Download className="size-4 shrink-0" aria-hidden="true" />
            <span>Bank &amp; Statutory Exports</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="runs" className="space-y-6">
          <PayrollRunsTab
            state={state}
            selectedPeriod={selectedPeriod}
            loading={loading}
            busy={busy}
            onSelectPeriod={(id) => void selectPeriod(id)}
            onCreatePeriod={createPeriod}
            onAddAdjustment={addAdjustment}
            onDeleteAdjustment={deleteAdjustment}
            onComputePeriod={computePeriod}
            onApprovePeriod={approvePeriod}
            onFinalizePeriod={finalizePeriod}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="compensation" className="space-y-6">
          <PayrollCompensationTab
            state={state}
            loading={loading}
            busy={busy}
            onUpsertCompensation={upsertCompensation}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="exports" className="space-y-6">
          <PayrollExportsTab
            state={state}
            selectedPeriod={selectedPeriod}
            onSelectPeriod={(id) => void selectPeriod(id)}
            onNotify={setNotice}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
