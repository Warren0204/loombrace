"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Laptop,
  RefreshCw,
  ShieldCheck,
  UserMinus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OffboardingAssetsTab } from "@/components/workspace/offboarding/offboarding-assets-tab";
import { OffboardingCasesTab } from "@/components/workspace/offboarding/offboarding-cases-tab";
import { OffboardingExportsTab } from "@/components/workspace/offboarding/offboarding-exports-tab";
import { useOffboardingWorkspace } from "@/components/workspace/offboarding/use-offboarding-workspace";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export type OffboardingAdminTab = "cases" | "assets" | "exports";

export interface OffboardingNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function OffboardingFeedbackBanner({
  notice,
}: {
  readonly notice: OffboardingNoticePayload | null;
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
 * `/offboarding` HR Offboarding, IT Asset Custody, Multi-Department Exit
 * Clearance, Final-Pay Bridge & DOLE COE Archival workspace.
 */
export function OffboardingAdminPanel() {
  const { activeMember } = useWorkspaceState();
  const {
    state,
    loading,
    busy,
    error,
    refresh,
    createAsset,
    updateAsset,
    createCase,
    updateClearance,
    executeKillSwitch,
    clearFinalPay,
    completeCase,
    issueCoe,
  } = useOffboardingWorkspace("hr");

  const [activeTab, setActiveTab] =
    React.useState<OffboardingAdminTab>("cases");
  const [notice, setNotice] = React.useState<OffboardingNoticePayload | null>(
    null
  );

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="offboarding-admin-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  activeMember.isOuScopedHr
                    ? "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                    : "border-primary/30 bg-primary-subtle text-primary"
                )}
              >
                <UserMinus className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOuScopedHr
                    ? `Offboarding · Assigned OU (${activeMember.primaryOuName})`
                    : "Offboarding · Global Scope"}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {activeMember.emp_legal_full_name} · AAL2 Required
              </Badge>
            </div>

            <h1
              id="offboarding-admin-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Offboarding &amp; IT Assets
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {activeMember.isOuScopedHr
                ? `Manage IT asset custody, multi-department exit clearance, and DOLE Certificates of Employment inside ${activeMember.primaryOuPath}. Out-of-scope organization units remain hidden.`
                : "Track company IT asset custody, enforce 4-department exit clearance before final pay, execute atomic access revocation, and archive PH DOLE Labor Advisory No. 06-20 Certificates of Employment."}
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
                {activeMember.isOuScopedHr
                  ? `OU Scope (${activeMember.primaryOuPath})`
                  : "Global HR Scope (/)"}
              </span>
            </Badge>
            <Button
              type="button"
              variant="outline"
              disabled={loading || busy}
              onClick={() => void refresh()}
              className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-4 text-xs font-medium text-status-overbreak-fg"
        >
          {error}
        </div>
      )}

      <OffboardingFeedbackBanner notice={notice} />

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === "cases" || value === "assets" || value === "exports") {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="cases"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <UserMinus className="size-4 shrink-0" aria-hidden="true" />
            <span>Exit Clearance &amp; Kill Switch</span>
          </TabsTrigger>
          <TabsTrigger
            value="assets"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Laptop className="size-4 shrink-0" aria-hidden="true" />
            <span>IT Asset Custody ({state?.assets.length ?? 0})</span>
          </TabsTrigger>
          <TabsTrigger
            value="exports"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Download className="size-4 shrink-0" aria-hidden="true" />
            <span>Final-Pay Gate &amp; Exports</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="cases" className="space-y-6">
          <OffboardingCasesTab
            state={state}
            loading={loading}
            busy={busy}
            onCreateCase={createCase}
            onUpdateClearance={updateClearance}
            onExecuteKillSwitch={executeKillSwitch}
            onClearFinalPay={clearFinalPay}
            onCompleteCase={completeCase}
            onIssueCoe={issueCoe}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="assets" className="space-y-6">
          <OffboardingAssetsTab
            state={state}
            loading={loading}
            busy={busy}
            onCreateAsset={createAsset}
            onUpdateAsset={updateAsset}
            onNotify={setNotice}
          />
        </TabsContent>

        <TabsContent value="exports" className="space-y-6">
          <OffboardingExportsTab
            state={state}
            loading={loading}
            onNotify={setNotice}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
