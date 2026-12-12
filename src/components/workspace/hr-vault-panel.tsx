"use client";

import * as React from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileCheck2,
  FileLock2,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { VaultEnfDoleTab } from "@/components/workspace/vault/vault-enf-dole-tab";
import { VaultRetentionTab } from "@/components/workspace/vault/vault-retention-tab";
import { VaultVerificationTab } from "@/components/workspace/vault/vault-verification-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import { isOuWithinActorScope } from "@/lib/workspace/hr-ops";

export type HrVaultTab = "verification" | "retention" | "enf-dole";

export interface HrVaultNoticePayload {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

function VaultFeedbackBanner({
  notice,
}: {
  readonly notice: HrVaultNoticePayload | null;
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
 * `/vault` Government 201 Vault, PEME Health SPI Governance, 4-Tier Retention,
 * Tier-2 ENF Archive & 1-Click DOLE DO 238-23 Inspection Packet workspace.
 */
export function HrVaultPanel() {
  const { activeMember, orgUnits, selfServiceDocuments } = useWorkspaceState();
  const [activeTab, setActiveTab] = React.useState<HrVaultTab>("verification");
  const [notice, setNotice] = React.useState<HrVaultNoticePayload | null>(null);

  const scopedDocs = React.useMemo(
    () =>
      selfServiceDocuments.filter((doc) =>
        isOuWithinActorScope(activeMember, doc.doc_ou_id, orgUnits)
      ),
    [activeMember, orgUnits, selfServiceDocuments]
  );

  const submittedCount = React.useMemo(
    () => scopedDocs.filter((doc) => doc.doc_status === "SUBMITTED").length,
    [scopedDocs]
  );

  const legalHoldCount = React.useMemo(
    () =>
      scopedDocs.filter(
        (doc) => doc.doc_legal_hold === true && doc.doc_status !== "DISPOSED"
      ).length,
    [scopedDocs]
  );

  const enfPendingCount = React.useMemo(
    () =>
      scopedDocs.filter(
        (doc) => doc.tpl_requires_notarization && doc.doc_status !== "VERIFIED"
      ).length,
    [scopedDocs]
  );

  return (
    <div className="space-y-6">
      {/* Calm Header & Active HR Scope Metadata */}
      <section
        aria-labelledby="hr-vault-heading"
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
                <FileLock2 className="size-3.5" aria-hidden="true" />
                <span>
                  {activeMember.isOwner
                    ? "HR 201 Vault · ORG_OWNER (All OUs)"
                    : activeMember.isGlobalScope
                      ? "HR 201 Vault · Global PEOPLE_ADMIN (All OUs)"
                      : `HR 201 Vault · Scoped HRBP (${activeMember.primaryOuName})`}
                </span>
              </Badge>
              <Badge
                variant="outline"
                className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
              >
                {activeMember.emp_legal_full_name} · Rank{" "}
                {activeMember.grp_privilege_rank}
                {activeMember.mem_is_dpo ? " · DPO" : ""}
              </Badge>
            </div>

            <h1
              id="hr-vault-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
            >
              Government 201 Vault &amp; Statutory Retention
            </h1>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Verify employee 201 files and isolated PEME health records under
              AAL2 MFA, manage 4-tier statutory retention clocks and Legal
              Holds, archive externally notarized Tier-2 ENF instruments, and
              assemble OU-scoped DOLE DO 238-23 inspection packets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:max-w-sm lg:justify-end">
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
                  ? "mgs_scope_type = ALL (/) · AAL2"
                  : `ASSIGNED (${activeMember.primaryOuPath}) · AAL2`}
              </span>
            </Badge>
          </div>
        </div>
      </section>

      {/* Live Status Announcement Region */}
      <VaultFeedbackBanner notice={notice} />

      {/* 3 Clean @base-ui/react Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "verification" ||
            value === "retention" ||
            value === "enf-dole"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-3">
          <TabsTrigger
            value="verification"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <FileCheck2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Verification &amp; PEME ({submittedCount} open)
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="retention"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Archive className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Retention &amp; Disposal ({legalHoldCount} held)
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="enf-dole"
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Scale className="size-4 shrink-0" aria-hidden="true" />
            <span>
              ENF Archive &amp; DOLE Packet ({enfPendingCount} ENF)
            </span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="verification" className="space-y-6">
          <VaultVerificationTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="retention" className="space-y-6">
          <VaultRetentionTab onNotify={setNotice} />
        </TabsContent>

        <TabsContent value="enf-dole" className="space-y-6">
          <VaultEnfDoleTab onNotify={setNotice} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
