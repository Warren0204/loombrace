"use client";

import * as React from "react";
import {
  AlertTriangle,
  Banknote,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSignature,
  Laptop,
  ShieldCheck,
  Target,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HandbookRagSheet } from "@/components/workspace/ai/handbook-rag-sheet";
import { MeAssetsOffboardingTab } from "@/components/workspace/me/me-assets-offboarding-tab";
import { MeLeaveTab } from "@/components/workspace/me/me-leave-tab";
import { MePayslipsTab } from "@/components/workspace/me/me-payslips-tab";
import { MePerformanceTab } from "@/components/workspace/me/me-performance-tab";
import { MeProbationTab } from "@/components/workspace/me/me-probation-tab";
import { MeShiftPresenceTab } from "@/components/workspace/me/me-shift-presence-tab";
import { MeVaultEsignTab } from "@/components/workspace/me/me-vault-esign-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import { filterOwnEmployeeDocuments } from "@/lib/workspace/self-service";

export type SelfServiceTab =
  | "shift"
  | "leave"
  | "payslips"
  | "vault"
  | "probation"
  | "performance"
  | "assets";

export interface SelfServiceNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function SelfServiceFeedbackBanner({
  notice,
}: {
  readonly notice: SelfServiceNoticePayload | null;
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
 * `/me` Daily Self-Service Workspace for `EMPLOYEE` (Home) and internal
 * `ORG_OWNER` / `PEOPLE_MANAGER` accounts (Self-Service).
 *
 * Organizes My Shift & Department Presence, My 201 Files & E-Sign, and
 * My Probation Standards across 3 accessible `@base-ui/react` tabs with
 * strictly in-memory synchronization to `WorkspaceStateProvider`.
 */
export function SelfServiceWorkspacePanel() {
  const { activeMember, employees, probationPlans, selfServiceDocuments } =
    useWorkspaceState();
  const [activeTab, setActiveTab] = React.useState<SelfServiceTab>("shift");
  const [notice, setNotice] = React.useState<SelfServiceNoticePayload | null>(
    null
  );
  const [handbookOpen, setHandbookOpen] = React.useState(false);

  const activeEmployee = React.useMemo(
    () => employees.find((emp) => emp.emp_id === activeMember.emp_id) ?? null,
    [activeMember.emp_id, employees]
  );

  const ownDocuments = React.useMemo(
    () => filterOwnEmployeeDocuments(activeMember, selfServiceDocuments),
    [activeMember, selfServiceDocuments]
  );

  const pendingActionDocCount = React.useMemo(
    () =>
      ownDocuments.filter(
        (doc) =>
          doc.doc_status === "PENDING" ||
          doc.doc_status === "NEEDS_RESUBMISSION"
      ).length,
    [ownDocuments]
  );

  const ownProbationPlan = React.useMemo(
    () =>
      probationPlans.find((plan) => plan.ppl_emp_id === activeMember.emp_id) ??
      null,
    [activeMember.emp_id, probationPlans]
  );

  const isEmployeeHome = activeMember.homeRoute === "/me";

  return (
    <div className="space-y-6">
      {/* Calm Header & Self-Service Scope Metadata */}
      <section
        aria-labelledby="my-workspace-heading"
        className="rounded-xl border border-border bg-card p-6"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="secondary"
                className={cn(
                  "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                  isEmployeeHome
                    ? "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
                    : "border-primary/30 bg-primary-subtle text-primary"
                )}
              >
                <UserCheck className="size-3.5" aria-hidden="true" />
                <span>
                  {isEmployeeHome
                    ? "My Workspace · EMPLOYEE"
                    : `Self-Service View · ${activeMember.grp_code}`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {activeMember.emp_legal_full_name} ({activeMember.emp_code}) ·
                Rank {activeMember.grp_privilege_rank}
              </Badge>
              {activeEmployee && (
                <Badge
                  variant="outline"
                  className="rounded-full border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground"
                >
                  {activeEmployee.emp_employment_type}
                </Badge>
              )}
            </div>

            <h1
              id="my-workspace-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              My Daily Workspace
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Manage your daily shift punches and paid breaks, view live
              operational presence for{" "}
              <strong className="font-medium text-foreground">
                {activeMember.primaryOuName}
              </strong>
              , access your personal 201 dossier (RA 10173 Sec. 16(c)), and
              review your locked Day-1 probation standards.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:max-w-sm lg:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setHandbookOpen(true)}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <BookOpen className="size-4" aria-hidden="true" />
              <span>Ask Handbook</span>
            </Button>
            <Badge
              variant="outline"
              className="gap-1.5 rounded-lg border-border-strong bg-surface-subtle/70 px-3 py-1.5 font-mono text-xs font-medium text-foreground"
            >
              <ShieldCheck
                className="size-3.5 text-brand-teal"
                aria-hidden="true"
              />
              <span>
                SELF (+ Dept Presence) · {activeMember.primaryOuPath}
              </span>
            </Badge>
          </div>
        </div>
      </section>

      {/* Live Status Announcement Banner */}
      <SelfServiceFeedbackBanner notice={notice} />

      {/* 5 Accessible Operational Tabs (@base-ui/react) */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "shift" ||
            value === "leave" ||
            value === "payslips" ||
            value === "vault" ||
            value === "probation" ||
            value === "performance" ||
            value === "assets"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <TabsTrigger
            value="shift"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Clock className="size-4 shrink-0" aria-hidden="true" />
            <span>My Shift &amp; Presence</span>
          </TabsTrigger>
          <TabsTrigger
            value="leave"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
            <span>Leave &amp; Time Off</span>
          </TabsTrigger>
          <TabsTrigger
            value="payslips"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Banknote className="size-4 shrink-0" aria-hidden="true" />
            <span>Payslips</span>
          </TabsTrigger>
          <TabsTrigger
            value="vault"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <FileSignature className="size-4 shrink-0" aria-hidden="true" />
            <span>
              My 201 Files &amp; E-Sign ({ownDocuments.length}
              {pendingActionDocCount > 0 ? ` · ${pendingActionDocCount} open` : ""})
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="probation"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ClipboardCheck className="size-4 shrink-0" aria-hidden="true" />
            <span>
              My Probation Standards
              {ownProbationPlan ? ` (Day ${ownProbationPlan.ppl_current_day})` : ""}
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="performance"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Target className="size-4 shrink-0" aria-hidden="true" />
            <span>Performance</span>
          </TabsTrigger>
          <TabsTrigger
            value="assets"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Laptop className="size-4 shrink-0" aria-hidden="true" />
            <span>Assets &amp; Exit</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="shift" className="space-y-6">
          <MeShiftPresenceTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="leave" className="space-y-6">
          <MeLeaveTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="payslips" className="space-y-6">
          <MePayslipsTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="vault" className="space-y-6">
          <MeVaultEsignTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="probation" className="space-y-6">
          <MeProbationTab
            onNotify={setNotice}
            onOpenVaultTab={() => setActiveTab("vault")}
          />
        </TabsContent>

        <TabsContent value="performance" className="space-y-6">
          <MePerformanceTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="assets" className="space-y-6">
          <MeAssetsOffboardingTab onNotify={setNotice} />
        </TabsContent>
      </Tabs>

      <HandbookRagSheet open={handbookOpen} onOpenChange={setHandbookOpen} />
    </div>
  );
}
