"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Building2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  LayoutDashboard,
  Menu,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCog,
} from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import {
  OverviewPanel,
  type WorkspaceTabId,
} from "@/components/sandbox/overview-panel";
import {
  PresencePanel,
  type PresenceActionKind,
} from "@/components/sandbox/presence-panel";
import { ProbationPanel } from "@/components/sandbox/probation-panel";
import { VaultPanel } from "@/components/sandbox/vault-panel";
import { HelpSheet } from "@/components/shared/help-sheet";
import { Button } from "@/components/ui/button";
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  canToggleLegalHold,
  canViewOperationalPresenceRow,
  canViewProbationPlan,
  evaluateDocumentVerification,
  evaluateDocumentVisibility,
} from "@/lib/authz/sandbox-policy";
import {
  INITIAL_ATTENDANCE_RECORDS,
  INITIAL_ESIGN_ENVELOPES,
  INITIAL_OUTBOUND_LOG,
  INITIAL_PROBATION_PLANS,
  INITIAL_SANDBOX_DOCUMENTS,
  SANDBOX_EMPLOYEES,
  SANDBOX_MEMBER_GROUP_SCOPES,
  SANDBOX_ORG,
  type OutboundLogChannel,
  type PermissionGroupCode,
  type SandboxAttendanceRecord,
  type SandboxEmployeeDocument,
  type SandboxEsignEnvelope,
  type SandboxProbationPlan,
  type SimulatedOutboundLogEntry,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export interface WorkspaceShellProps {
  supportUrl: string;
}

const ROLE_SWITCHER_ITEMS: Record<PermissionGroupCode, string> = {
  ORG_OWNER: "Org Owner (All OUs)",
  PEOPLE_ADMIN: "Scoped HRBP (Operations OU)",
  PEOPLE_MANAGER: "People Manager (Pod Lead)",
  EMPLOYEE: "Employee (Self-Service)",
};

const ROLE_SWITCHER_META: Record<
  PermissionGroupCode,
  { readonly title: string; readonly subtitle: string }
> = {
  ORG_OWNER: {
    title: "Org Owner",
    subtitle: "ORG_OWNER · All OUs",
  },
  PEOPLE_ADMIN: {
    title: "Scoped HRBP",
    subtitle: "PEOPLE_ADMIN · Operations OU",
  },
  PEOPLE_MANAGER: {
    title: "People Manager",
    subtitle: "PEOPLE_MANAGER · Pod Lead",
  },
  EMPLOYEE: {
    title: "Employee",
    subtitle: "EMPLOYEE · Self-Service",
  },
};

const NAV_ITEMS: readonly {
  readonly id: WorkspaceTabId;
  readonly label: string;
  readonly Icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: "overview",
    label: "Overview",
    Icon: LayoutDashboard,
  },
  {
    id: "vault",
    label: "201 Vault",
    Icon: FileCheck2,
  },
  {
    id: "presence",
    label: "Live Presence",
    Icon: Clock,
  },
  {
    id: "probation",
    label: "Probation",
    Icon: ClipboardCheck,
  },
];

const CHANNEL_BADGE_STYLES: Record<OutboundLogChannel, string> = {
  AUDIT: "border-brand-indigo/30 bg-primary-subtle text-brand-indigo",
  WEBHOOK: "border-status-break-border bg-status-break-bg text-status-break-fg",
  EMAIL: "border-brand-teal/40 bg-brand-teal-subtle text-accent-foreground",
  EXPORT:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
};

/**
 * Interactive authenticated workspace shell for /sandbox.
 * Strictly keeps all simulation state in React memory (zero localStorage/sessionStorage
 * per OWASP ASVS V14.2.1).
 */
export function WorkspaceShell({ supportUrl }: WorkspaceShellProps) {
  const [activeGroup, setActiveGroup] =
    React.useState<PermissionGroupCode>("ORG_OWNER");
  const [activeTab, setActiveTab] = React.useState<WorkspaceTabId>("overview");
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [outboundDrawerOpen, setOutboundDrawerOpen] = React.useState(false);
  const [connectionMode, setConnectionMode] = React.useState<"wss" | "polling">(
    "wss"
  );

  // In-memory simulation datasets (zero browser storage writes)
  const [documents, setDocuments] = React.useState<SandboxEmployeeDocument[]>(
    () => [...INITIAL_SANDBOX_DOCUMENTS]
  );
  const [envelopes, setEnvelopes] = React.useState<SandboxEsignEnvelope[]>(() => [
    ...INITIAL_ESIGN_ENVELOPES,
  ]);
  const [attendance, setAttendance] = React.useState<SandboxAttendanceRecord[]>(
    () => [...INITIAL_ATTENDANCE_RECORDS]
  );
  const [probationPlans, setProbationPlans] = React.useState<
    SandboxProbationPlan[]
  >(() => [...INITIAL_PROBATION_PLANS]);
  const [outboundLog, setOutboundLog] = React.useState<
    SimulatedOutboundLogEntry[]
  >(() => [...INITIAL_OUTBOUND_LOG]);
  const eventSeqRef = React.useRef<number>(3);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState<string>(
    "Viewing workspace as Org Owner (All OUs)."
  );

  const viewerScope = SANDBOX_MEMBER_GROUP_SCOPES[activeGroup];

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );
  const activeActor = employeeMap.get(viewerScope.mgs_emp_id);
  const activeNavItem =
    NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  const appendOutboundLog = React.useCallback(
    (entry: {
      channel: OutboundLogChannel;
      eventKey: string;
      summary: string;
      detail: string;
      actorGroupOverride?: PermissionGroupCode;
      actorNameOverride?: string;
    }) => {
      eventSeqRef.current += 1;
      const nextSeq = eventSeqRef.current;
      const mins = 15 + Math.floor(nextSeq / 60);
      const secs = nextSeq % 60;
      const timestamp = `01:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} PHT`;

      const newItem: SimulatedOutboundLogEntry = {
        id: `log_mem_${nextSeq}`,
        timestamp,
        channel: entry.channel,
        eventKey: entry.eventKey,
        actorGroup: entry.actorGroupOverride ?? viewerScope.mgs_grp_code,
        actorName:
          entry.actorNameOverride ??
          activeActor?.emp_full_name ??
          viewerScope.mgs_grp_code,
        summary: entry.summary,
        detail: entry.detail,
      };

      setOutboundLog((prev) => [newItem, ...prev]);
    },
    [activeActor?.emp_full_name, viewerScope.mgs_grp_code]
  );

  const handleRoleSwitch = React.useCallback(
    (nextGroup: PermissionGroupCode) => {
      setActiveGroup(nextGroup);
      const nextScope = SANDBOX_MEMBER_GROUP_SCOPES[nextGroup];
      const nextActor = employeeMap.get(nextScope.mgs_emp_id);
      const msg = `Preview role switched to ${ROLE_SWITCHER_ITEMS[nextGroup]} — ${nextActor?.emp_full_name ?? nextGroup}.`;
      setLiveAnnouncement(msg);
      appendOutboundLog({
        channel: "AUDIT",
        eventKey: "sandbox.role_view.switched",
        actorGroupOverride: nextGroup,
        actorNameOverride: nextActor?.emp_full_name ?? nextGroup,
        summary: `Active role preview switched to ${nextGroup}.`,
        detail: `Evaluated scope path: ${nextScope.mgs_ou_materialized_path} · AAL2 MFA: ${String(nextScope.mgs_aal2_mfa_verified)}.`,
      });
    },
    [appendOutboundLog, employeeMap]
  );

  const handleSelectTab = React.useCallback((tab: WorkspaceTabId) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
    const matched = NAV_ITEMS.find((item) => item.id === tab);
    if (matched) {
      setLiveAnnouncement(`Opened ${matched.label}.`);
    }
  }, []);

  const handleResetSandbox = () => {
    setDocuments([...INITIAL_SANDBOX_DOCUMENTS]);
    setEnvelopes([...INITIAL_ESIGN_ENVELOPES]);
    setAttendance([...INITIAL_ATTENDANCE_RECORDS]);
    setProbationPlans([...INITIAL_PROBATION_PLANS]);
    setOutboundLog([...INITIAL_OUTBOUND_LOG]);
    setConnectionMode("wss");
    setLiveAnnouncement(
      "Reset all in-memory workspace data to initial Metro Cebu sample records."
    );
  };

  /* --------------------------------------------------------------------------
   * Vault Handlers
   * ------------------------------------------------------------------------ */

  const handleVerifyDocument = (docId: string) => {
    const target = documents.find((d) => d.doc_id === docId);
    if (!target) return;
    const decision = evaluateDocumentVerification(viewerScope, target);
    if (!decision.allowed) {
      setLiveAnnouncement(decision.reason);
      return;
    }

    setDocuments((prev) =>
      prev.map((doc) =>
        doc.doc_id === docId
          ? {
              ...doc,
              doc_status: "VERIFIED",
              doc_rejection_reason: null,
              doc_verified_by_emp_id: viewerScope.mgs_emp_id,
              doc_verified_by_name: activeActor?.emp_full_name ?? activeGroup,
              doc_verified_at: "2026-12-07 01:15 PHT",
            }
          : doc
      )
    );

    const owner = employeeMap.get(target.doc_emp_id);
    appendOutboundLog({
      channel: "AUDIT",
      eventKey: "vault.document.verified",
      summary: `Verified "${target.doc_title}" for ${owner?.emp_code ?? target.doc_emp_id}.`,
      detail: `Verifier: ${activeActor?.emp_full_name} (${viewerScope.mgs_grp_code}) · Retention class: ${target.doc_retention_class}.`,
    });
    setLiveAnnouncement(
      `Verified "${target.doc_title}" for ${owner?.emp_full_name ?? target.doc_emp_id}.`
    );
  };

  const handleRequestResubmission = (docId: string) => {
    const target = documents.find((d) => d.doc_id === docId);
    if (!target) return;
    const decision = evaluateDocumentVerification(viewerScope, target);
    if (!decision.allowed) return;

    const reason =
      "HR verification flagged an illegible page corner; please upload a clear full-frame PDF.";
    setDocuments((prev) =>
      prev.map((doc) =>
        doc.doc_id === docId
          ? {
              ...doc,
              doc_status: "NEEDS_RESUBMISSION",
              doc_rejection_reason: reason,
            }
          : doc
      )
    );

    const owner = employeeMap.get(target.doc_emp_id);
    appendOutboundLog({
      channel: "EMAIL",
      eventKey: "vault.document.resubmission_requested",
      summary: `Resubmission notice queued for ${owner?.emp_code ?? target.doc_emp_id} (${target.doc_tpl_code}).`,
      detail: reason,
    });
    setLiveAnnouncement(
      `Flagged "${target.doc_title}" as Needs Resubmission and logged email notice.`
    );
  };

  const handleToggleLegalHold = (docId: string) => {
    const target = documents.find((d) => d.doc_id === docId);
    if (!target || !canToggleLegalHold(viewerScope, target)) return;

    const nextHold = !target.doc_legal_hold_active;
    setDocuments((prev) =>
      prev.map((doc) =>
        doc.doc_id === docId
          ? {
              ...doc,
              doc_legal_hold_active: nextHold,
              doc_legal_hold_reason: nextHold
                ? `Manual Legal Hold enabled by ${activeActor?.emp_full_name ?? activeGroup} — disposal clock frozen.`
                : null,
            }
          : doc
      )
    );

    appendOutboundLog({
      channel: "AUDIT",
      eventKey: nextHold
        ? "vault.legal_hold.enabled"
        : "vault.legal_hold.released",
      summary: `${nextHold ? "Enabled" : "Released"} Legal Hold on ${target.doc_masked_ref} (${target.doc_retention_class}).`,
      detail: nextHold
        ? "Automated disposal schedule frozen until hold is formally cleared."
        : "Standard statutory retention clock resumed.",
    });
    setLiveAnnouncement(
      nextHold
        ? `Legal Hold enabled on ${target.doc_title}. Disposal timer frozen.`
        : `Legal Hold released on ${target.doc_title}. Standard retention schedule resumed.`
    );
  };

  const handleSignTier1Envelope = (esgId: string) => {
    const env = envelopes.find((e) => e.esg_id === esgId);
    if (!env || env.esg_tier !== "TIER_1_RA8792") return;

    setEnvelopes((prev) =>
      prev.map((item) =>
        item.esg_id === esgId
          ? {
              ...item,
              esg_signed: true,
              esg_signed_at: "2026-12-07 01:15:32 PHT",
            }
          : item
      )
    );

    appendOutboundLog({
      channel: "AUDIT",
      eventKey: "esign.tier1_ra8792.executed",
      summary: `Tier-1 RA 8792 e-sign executed on "${env.esg_title}".`,
      detail: `SHA-256: ${env.esg_sha256_hash.slice(0, 24)}… · Affirmative RA 10173 / NPC Adv. 2025-02 opt-in verified.`,
    });
    setLiveAnnouncement(
      `Executed Tier-1 RA 8792 electronic signature for "${env.esg_title}".`
    );
  };

  const handleRecordEnfHandoff = (
    esgId: string,
    action: "EXPORT_PACKET" | "ARCHIVE_QR_PDFA"
  ) => {
    const env = envelopes.find((e) => e.esg_id === esgId);
    if (!env || env.esg_tier !== "TIER_2_SC_ENF") return;

    if (action === "EXPORT_PACKET") {
      appendOutboundLog({
        channel: "EXPORT",
        eventKey: "esign.tier2_enf.handoff_packet_generated",
        summary: `Generated SC A.M. No. 24-10-14-SC ENF handoff packet for "${env.esg_title}".`,
        detail:
          "Routed for physical or SC-accredited ENF notarization (Twala, QLegal, NotarizeIT). Native e-sign remains blocked.",
      });
      setLiveAnnouncement(
        "Generated SC A.M. No. 24-10-14-SC ENF handoff packet and recorded event in Outbound Log."
      );
      return;
    }

    const sealedRef = "ENF-QR-PDFA-2026-8841";
    setEnvelopes((prev) =>
      prev.map((item) =>
        item.esg_id === esgId
          ? { ...item, esg_qr_sealed_pdfa_ref: sealedRef }
          : item
      )
    );
    setDocuments((prev) =>
      prev.map((doc) =>
        doc.doc_id === env.esg_doc_id
          ? {
              ...doc,
              doc_enf_qr_archived: true,
              doc_status: "VERIFIED",
              doc_verified_by_emp_id: viewerScope.mgs_emp_id,
              doc_verified_by_name: `${activeActor?.emp_full_name ?? activeGroup} (ENF Return)`,
              doc_verified_at: "2026-12-07 01:16 PHT",
            }
          : doc
      )
    );
    appendOutboundLog({
      channel: "AUDIT",
      eventKey: "esign.tier2_enf.qr_pdfa_archived",
      summary: `Archived QR-sealed PDF/A (${sealedRef}) for "${env.esg_title}".`,
      detail:
        "SC A.M. No. 24-10-14-SC notarized instrument sealed under CIVIL_CONTRACT_4Y retention.",
    });
    setLiveAnnouncement(
      `Archived QR-sealed PDF/A return (${sealedRef}) for Tier-2 notarized instrument.`
    );
  };

  const handleExportDolePacket = () => {
    const visibleDocCount = documents.filter((doc) => {
      const owner = employeeMap.get(doc.doc_emp_id);
      return owner
        ? evaluateDocumentVisibility(viewerScope, doc, owner).allowed
        : false;
    }).length;

    appendOutboundLog({
      channel: "EXPORT",
      eventKey: "dole.do238_23.inspection_packet_dry_run",
      summary: `Simulated DOLE DO 238-23 Inspection Packet exported (${visibleDocCount} scoped 201 records + shift/break register).`,
      detail: `Dry-run bundle scoped to ${viewerScope.mgs_ou_materialized_path}; HEALTH_PEME clinical attachments isolated per RA 10173.`,
    });
    setLiveAnnouncement(
      "Dry-run DOLE DO 238-23 packet appended to Outbound Log."
    );
  };

  /* --------------------------------------------------------------------------
   * Presence Handlers
   * ------------------------------------------------------------------------ */

  const handleToggleConnectionMode = () => {
    const next = connectionMode === "wss" ? "polling" : "wss";
    setConnectionMode(next);
    appendOutboundLog({
      channel: "AUDIT",
      eventKey: "presence.transport.mode_changed",
      summary:
        next === "polling"
          ? "Switched live presence transport to 30s DB Polling Fallback."
          : "Restored live presence transport to Realtime: WSS.",
      detail:
        next === "polling"
          ? "Graceful degradation active; state reconciles every 30s without dropping punches."
          : "Low-latency simulated websocket channel active.",
    });
    setLiveAnnouncement(
      next === "polling"
        ? "Presence transport switched to 30s Polling fallback."
        : "Presence transport switched to Realtime WSS."
    );
  };

  const handleTriggerPresenceAction = (
    empId: string,
    action: PresenceActionKind
  ) => {
    const emp = employeeMap.get(empId);
    if (!emp) return;

    setAttendance((prev) =>
      prev.map((row) => {
        if (row.att_emp_id !== empId) return row;

        switch (action) {
          case "TOGGLE_CLOCK": {
            const clockingIn = row.att_presence_status === "OFF_SHIFT";
            return {
              ...row,
              att_presence_status: clockingIn ? "WORKING" : "OFF_SHIFT",
              att_clock_in_local: clockingIn ? "01:15" : null,
              att_expected_return_local: null,
              att_active_brk_type: null,
              att_break_elapsed_mins: 0,
              att_break_limit_mins: 0,
              att_overbreak_mins: 0,
              att_operational_note: clockingIn
                ? "Clocked in via one-tap control · Active on shift"
                : "Clocked out via one-tap control · Shift ended",
            };
          }
          case "START_SHORT_BREAK":
            return {
              ...row,
              att_presence_status: "ON_SHORT_BREAK",
              att_clock_in_local: row.att_clock_in_local ?? "22:00",
              att_expected_return_local: "01:30",
              att_active_brk_type: "SHORT_BREAK_PAID",
              att_break_elapsed_mins: 0,
              att_break_limit_mins: 15,
              att_overbreak_mins: 0,
              att_operational_note:
                "15m paid rest break started · Compensable per IRR Sec. 7",
            };
          case "START_MEAL":
            return {
              ...row,
              att_presence_status: "ON_MEAL_BREAK",
              att_clock_in_local: row.att_clock_in_local ?? "22:00",
              att_expected_return_local: "02:15",
              att_active_brk_type: "MEAL_REGULAR_UNPAID",
              att_break_elapsed_mins: 0,
              att_break_limit_mins: 60,
              att_overbreak_mins: 0,
              att_operational_note:
                "60m duty-free meal started · Unpaid per Labor Code Art. 85",
            };
          case "BACK_TO_WORK":
            return {
              ...row,
              att_presence_status: "WORKING",
              att_clock_in_local: row.att_clock_in_local ?? "22:00",
              att_expected_return_local: null,
              att_active_brk_type: null,
              att_break_elapsed_mins: 0,
              att_break_limit_mins: 0,
              att_overbreak_mins: 0,
              att_operational_note:
                "Returned to active work · Break closed cleanly",
            };
          case "SIMULATE_OVERBREAK":
            return {
              ...row,
              att_presence_status: "OVERBREAK",
              att_clock_in_local: row.att_clock_in_local ?? "22:00",
              att_expected_return_local: "01:10",
              att_active_brk_type: "SHORT_BREAK_PAID",
              att_break_elapsed_mins: 20,
              att_break_limit_mins: 15,
              att_overbreak_mins: 5,
              att_operational_note:
                "Paid rest break exceeded by +5m · Non-deductible supervisor alert emitted",
            };
        }
      })
    );

    const isOverbreak = action === "SIMULATE_OVERBREAK";
    appendOutboundLog({
      channel: isOverbreak ? "WEBHOOK" : "AUDIT",
      eventKey: isOverbreak
        ? "attendance.paid_break.overbreak_alert"
        : `attendance.presence.${action.toLowerCase()}`,
      summary: `${emp.emp_code} (${emp.emp_full_name}): ${action.replaceAll("_", " ").toLowerCase()}.`,
      detail: isOverbreak
        ? "Overbreak (+5m) logged on SHORT_BREAK_PAID. Non-deductible under Labor Code Art. 113 / IRR Sec. 7."
        : `Dispatched over ${connectionMode === "wss" ? "Realtime WSS" : "30s Polling Fallback"} channel.`,
    });
    setLiveAnnouncement(
      `Updated presence for ${emp.emp_full_name} (${action.replaceAll("_", " ").toLowerCase()}).`
    );
  };

  /* --------------------------------------------------------------------------
   * Probation Handler
   * ------------------------------------------------------------------------ */

  const handleRecordBilateralExtension = (pplId: string) => {
    const plan = probationPlans.find((p) => p.ppl_id === pplId);
    if (!plan) return;
    const emp = employeeMap.get(plan.ppl_emp_id);

    setProbationPlans((prev) =>
      prev.map((item) =>
        item.ppl_id === pplId
          ? {
              ...item,
              ppl_extension_requested: true,
              ppl_bilateral_consent_signed: true,
            }
          : item
      )
    );

    appendOutboundLog({
      channel: "AUDIT",
      eventKey: "probation.bilateral_extension.recorded",
      summary: `Pre-expiry bilateral extension consent logged for ${emp?.emp_code ?? plan.ppl_emp_id}.`,
      detail: `Submitted on Day ${plan.ppl_current_day} (< Day ${plan.ppl_statutory_ceiling_days} ceiling) with written employee bilateral consent.`,
    });
    setLiveAnnouncement(
      `Recorded pre-expiry bilateral extension consent for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`
    );
  };

  /* --------------------------------------------------------------------------
   * Scoped Nav Badge Counts
   * ------------------------------------------------------------------------ */

  const navCounts = React.useMemo(() => {
    const docsCount = documents.filter((doc) => {
      const owner = employeeMap.get(doc.doc_emp_id);
      return owner
        ? evaluateDocumentVisibility(viewerScope, doc, owner).allowed
        : false;
    }).length;
    const presenceCount = attendance.filter((row) => {
      const emp = employeeMap.get(row.att_emp_id);
      return emp ? canViewOperationalPresenceRow(viewerScope, emp) : false;
    }).length;
    const probationCount = probationPlans.filter((plan) => {
      const emp = employeeMap.get(plan.ppl_emp_id);
      return emp ? canViewProbationPlan(viewerScope, plan, emp) : false;
    }).length;
    return {
      overview: null,
      vault: docsCount,
      presence: presenceCount,
      probation: probationCount,
    };
  }, [attendance, documents, employeeMap, probationPlans, viewerScope]);

  const renderSidebarNav = (mobile: boolean) => (
    <div className="flex h-full flex-col justify-between gap-6">
      <div className="space-y-5">
        {/* Quiet Tenant & OU Scope Identity */}
        <div className="space-y-1.5 border-b border-border/60 pb-4">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Building2
              className="size-3.5 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span className="truncate">{SANDBOX_ORG.org_name}</span>
          </div>
          <p className="inline-flex max-w-full items-center truncate rounded-md bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground">
            {viewerScope.mgs_scope_badge}
          </p>
        </div>

        {/* Compact Navigation */}
        <nav
          aria-label={
            mobile ? "Mobile workspace navigation" : "Workspace navigation"
          }
          className="space-y-1"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.Icon;
            const active = activeTab === item.id;
            const badgeCount = navCounts[item.id];
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => handleSelectTab(item.id)}
                className={cn(
                  "relative flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm transition-colors",
                  active
                    ? "bg-primary-subtle font-semibold text-brand-indigo"
                    : "font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 left-0 w-0.5 rounded-r bg-brand-indigo"
                  />
                )}
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {badgeCount !== null && (
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 font-mono text-xs font-medium tabular-nums",
                      active
                        ? "bg-card text-brand-indigo"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Quiet Session Footer */}
      <div className="space-y-3 border-t border-border/60 pt-4 text-xs">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            <ShieldCheck
              className="size-3.5 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span>In-memory demo</span>
          </p>
          <p className="leading-relaxed text-muted-foreground">
            Acting as{" "}
            <strong className="font-medium text-foreground">
              {activeActor?.emp_full_name}
            </strong>
            . Zero cookies or browser storage.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Button
            type="button"
            variant="outline"
            onClick={handleResetSandbox}
            className="min-h-11 w-full justify-center gap-1.5 rounded-lg border-border-strong bg-card text-xs font-medium text-foreground"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>Reset Demo Data</span>
          </Button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </Link>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {/* ====================================================================
       * SINGLE STICKY WORKSPACE TOPBAR
       * ================================================================== */}
      <header className="sticky top-0 z-40 w-full border-b border-border/60 bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          {/* Left: Mobile Drawer Trigger + Brand + Active Page Context Title */}
          <div className="flex min-w-0 items-center gap-3">
            <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="min-h-11 min-w-11 shrink-0 rounded-lg border-border-strong bg-card lg:hidden"
                    aria-label="Open workspace navigation drawer"
                  />
                }
              >
                <Menu className="size-5" aria-hidden="true" />
              </SheetTrigger>

              <SheetContent
                side="left"
                className="w-full max-w-xs overflow-y-auto bg-card p-0 text-card-foreground"
              >
                <SheetHeader className="border-b border-border/60 px-5 py-4 pr-12">
                  <SheetTitle className="text-left">
                    <LoombraceLogo size="sm" subtitle="Workspace Sandbox" />
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    Workspace views and active demo controls.
                  </SheetDescription>
                </SheetHeader>
                <div className="flex-1 p-5">{renderSidebarNav(true)}</div>
              </SheetContent>
            </Sheet>

            <Link
              href="/"
              aria-label="Loombrace home"
              className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
            >
              <LoombraceLogo size="sm" />
            </Link>

            <span
              aria-hidden="true"
              className="hidden h-5 w-px bg-border sm:inline-block"
            />
            <span className="hidden truncate text-sm font-semibold text-foreground sm:inline">
              {activeNavItem.label}
            </span>
          </div>

          {/* Right: Preview Role Switcher + Outbound Log + Consistent HelpSheet (WCAG 3.2.6) */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <div className="flex items-center gap-2">
              <label
                htmlFor="workspace-role-switcher"
                className="hidden text-xs font-medium text-muted-foreground md:inline"
              >
                Preview role
              </label>
              <Select
                items={ROLE_SWITCHER_ITEMS}
                value={activeGroup}
                onValueChange={(value) => {
                  if (value) {
                    handleRoleSwitch(value as PermissionGroupCode);
                  }
                }}
              >
                <SelectTrigger
                  id="workspace-role-switcher"
                  aria-label="Preview workspace as role"
                  className="min-h-11 max-w-[210px] rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground sm:max-w-[250px] data-[size=default]:h-11"
                >
                  <UserCog
                    className="size-4 shrink-0 text-brand-indigo"
                    aria-hidden="true"
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" className="min-w-64">
                  {(
                    Object.keys(ROLE_SWITCHER_ITEMS) as PermissionGroupCode[]
                  ).map((code) => (
                    <SelectItem key={code} value={code} className="py-2">
                      <div className="flex flex-col">
                        <span className="text-xs font-semibold text-foreground">
                          {ROLE_SWITCHER_META[code].title}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {ROLE_SWITCHER_META[code].subtitle}
                        </span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Compact Outbound Log Trigger */}
            <Sheet
              open={outboundDrawerOpen}
              onOpenChange={setOutboundDrawerOpen}
            >
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 min-w-11 gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                    aria-label={`Open Outbound Log (${outboundLog.length} events)`}
                  />
                }
              >
                <Terminal
                  className="size-4 text-brand-indigo"
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Outbound Log</span>
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo tabular-nums">
                  {outboundLog.length}
                </span>
              </SheetTrigger>

              <SheetContent
                side="right"
                className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
              >
                <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
                  <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
                    <Terminal
                      className="size-5 text-brand-indigo"
                      aria-hidden="true"
                    />
                    <span>Outbound Audit &amp; Event Log</span>
                  </SheetTitle>
                  <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
                    In-memory ledger of audit trail records, overbreak webhooks,
                    email notices, and DOLE DO 238-23 dry-run exports.
                  </SheetDescription>
                </SheetHeader>

                <div className="divide-y divide-border/60 px-6">
                  {outboundLog.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      Outbound log cleared. Trigger a verification, Legal Hold,
                      break action, or DOLE export to record events here.
                    </p>
                  ) : (
                    outboundLog.map((entry) => (
                      <article key={entry.id} className="space-y-1.5 py-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                                CHANNEL_BADGE_STYLES[entry.channel]
                              )}
                            >
                              {entry.channel}
                            </span>
                            <span className="font-mono text-[11px] font-medium text-foreground">
                              {entry.eventKey}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {entry.timestamp}
                          </span>
                        </div>
                        <p className="font-medium text-foreground">
                          {entry.summary}
                        </p>
                        <p className="leading-relaxed text-muted-foreground">
                          {entry.detail}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Actor: {entry.actorName} ({entry.actorGroup})
                        </p>
                      </article>
                    ))
                  )}
                </div>

                <SheetFooter className="border-t border-border/60 bg-muted/30 px-6 py-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={outboundLog.length === 0}
                    onClick={() => {
                      setOutboundLog([]);
                      setLiveAnnouncement("Cleared Outbound Log.");
                    }}
                    className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    <span>Clear Outbound Log</span>
                  </Button>
                </SheetFooter>
              </SheetContent>
            </Sheet>

            {/* WCAG 3.2.6 Consistent Help: identical top-right position across / and /sandbox */}
            <HelpSheet supportUrl={supportUrl} />
          </div>
        </div>
      </header>

      {/* ====================================================================
       * WORKSPACE BODY: QUIET LEFT SIDEBAR + CALM MAIN CANVAS
       * ================================================================== */}
      <div className="mx-auto flex w-full max-w-[1600px] flex-1">
        <aside
          aria-label="Workspace sidebar"
          className="hidden w-60 shrink-0 border-r border-border/60 bg-card p-5 lg:block"
        >
          <div className="sticky top-20 h-[calc(100vh-6rem)] overflow-y-auto">
            {renderSidebarNav(false)}
          </div>
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 focus:outline-none"
        >
          <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {/* Mobile / Tablet Quick View Tabs */}
            <nav
              aria-label="Workspace sections"
              className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:hidden"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.Icon;
                const active = activeTab === item.id;
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant={active ? "default" : "outline"}
                    aria-current={active ? "page" : undefined}
                    onClick={() => handleSelectTab(item.id)}
                    className={cn(
                      "min-h-11 justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold",
                      !active && "border-border-strong bg-card text-foreground"
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </Button>
                );
              })}
            </nav>

            {/* Quiet Accessible Live Region (WCAG 4.1.3) */}
            <p
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="rounded-lg bg-muted/50 px-3.5 py-2 text-xs text-muted-foreground"
            >
              {liveAnnouncement}
            </p>

            {/* Active Workspace Panel */}
            {activeTab === "overview" && (
              <OverviewPanel
                viewerScope={viewerScope}
                documents={documents}
                attendance={attendance}
                probationPlans={probationPlans}
                connectionMode={connectionMode}
                outboundLogCount={outboundLog.length}
                onNavigateTab={handleSelectTab}
                onOpenOutboundLog={() => setOutboundDrawerOpen(true)}
              />
            )}

            {activeTab === "vault" && (
              <VaultPanel
                viewerScope={viewerScope}
                documents={documents}
                envelopes={envelopes}
                onVerifyDocument={handleVerifyDocument}
                onRequestResubmission={handleRequestResubmission}
                onToggleLegalHold={handleToggleLegalHold}
                onSignTier1Envelope={handleSignTier1Envelope}
                onRecordEnfHandoff={handleRecordEnfHandoff}
                onExportDolePacket={handleExportDolePacket}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {activeTab === "presence" && (
              <PresencePanel
                viewerScope={viewerScope}
                attendance={attendance}
                connectionMode={connectionMode}
                onToggleConnectionMode={handleToggleConnectionMode}
                onTriggerPresenceAction={handleTriggerPresenceAction}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {activeTab === "probation" && (
              <ProbationPanel
                viewerScope={viewerScope}
                probationPlans={probationPlans}
                onRecordBilateralExtension={handleRecordBilateralExtension}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            <footer className="flex flex-col gap-2 border-t border-border/60 pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
              <p>
                {SANDBOX_ORG.org_name} · Synthetic Metro Cebu evaluation dataset
                · Zero real PII
              </p>
              <p>
                WCAG 2.2 AA · OWASP ASVS 5.0 L2 · RA 10173 · Labor Code Art.
                85/86/296
              </p>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
