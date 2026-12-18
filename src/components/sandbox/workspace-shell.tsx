"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Building2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  FolderTree,
  LayoutDashboard,
  ListChecks,
  Menu,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
  UserCog,
} from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { GovernancePanel } from "@/components/sandbox/governance-panel";
import { OnboardingReadinessPanel } from "@/components/sandbox/onboarding-readiness-panel";
import { OverviewPanel } from "@/components/sandbox/overview-panel";
import { PreboardingPanel } from "@/components/sandbox/preboarding-panel";
import {
  PresencePanel,
  type PresenceActionKind,
} from "@/components/sandbox/presence-panel";
import { ProbationPanel } from "@/components/sandbox/probation-panel";
import { VaultPanel } from "@/components/sandbox/vault-panel";
import {
  createInitialRoleState,
  createInitialRoleStateMap,
  ORDERED_PERSONA_GROUPS,
  type RoleStateMap,
  type RoleWorkspaceState,
} from "@/components/sandbox/workspace-state";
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
  canViewPreboardingCandidate,
  canViewProbationPlan,
  evaluateDocumentVerification,
  evaluateDocumentVisibility,
  evaluateLastOwnerRemoval,
  evaluatePreboardingRouteProbe,
  getNavigationForScope,
  type LastOwnerGuardDecision,
  type NavIconKey,
} from "@/lib/authz/sandbox-policy";
import {
  BACKUP_ORG_OWNER_CANDIDATE,
  SANDBOX_DOMAIN_LOCK,
  SANDBOX_EMPLOYEES,
  SANDBOX_MEMBER_GROUP_SCOPES,
  SANDBOX_ORG,
  SANDBOX_PROBATION_MILESTONES,
  type FinalStatutoryOutcomeCode,
  type ManagerRecommendationCode,
  type OutboundLogChannel,
  type PermissionGroupCode,
  type PreboardingProfileDraft,
  type SimulatedOutboundLogEntry,
  type WorkspaceViewId,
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
  PRE_BOARDING: "Pre-Boarding (Pre-Day 1)",
};

const ROLE_SWITCHER_META: Record<
  PermissionGroupCode,
  { readonly title: string; readonly subtitle: string }
> = {
  ORG_OWNER: {
    title: "Org Owner",
    subtitle: "ORG_OWNER · Founder / Governance (All OUs)",
  },
  PEOPLE_ADMIN: {
    title: "Scoped HRBP",
    subtitle: "PEOPLE_ADMIN · Operations OU",
  },
  PEOPLE_MANAGER: {
    title: "People Manager",
    subtitle: "PEOPLE_MANAGER · Pod Lead (Direct & Indirect)",
  },
  EMPLOYEE: {
    title: "Employee",
    subtitle: "EMPLOYEE · Active Staff (Self + Dept Presence)",
  },
  PRE_BOARDING: {
    title: "Pre-Boarding New Hire",
    subtitle: "PRE_BOARDING · Sandboxed Pre-Day 1",
  },
};

const NAV_ICONS: Record<
  NavIconKey,
  React.ComponentType<{ className?: string }>
> = {
  overview: LayoutDashboard,
  governance: FolderTree,
  vault: FileCheck2,
  presence: Clock,
  probation: ClipboardCheck,
  readiness: UserCheck,
  checklist: ListChecks,
};

const CHANNEL_BADGE_STYLES: Record<OutboundLogChannel, string> = {
  AUDIT: "border-primary/30 bg-primary-subtle text-primary",
  WEBHOOK: "border-status-break-border bg-status-break-bg text-status-break-fg",
  EMAIL: "border-brand-teal/40 bg-brand-teal-subtle text-accent-foreground",
  EXPORT:
    "border-status-working-border bg-status-working-bg text-status-working-fg",
};

function formatNextTimestamp(seq: number): string {
  const mins = 15 + Math.floor(seq / 60);
  const secs = seq % 60;
  return `01:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} PHT`;
}

function appendLogToRoleState(
  state: RoleWorkspaceState,
  entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    actorGroup: PermissionGroupCode;
    actorName: string;
    summary: string;
    detail: string;
  }
): RoleWorkspaceState {
  const nextSeq = state.eventSeq + 1;
  const newItem: SimulatedOutboundLogEntry = {
    id: `log_${entry.actorGroup.toLowerCase()}_${nextSeq}`,
    timestamp: formatNextTimestamp(nextSeq),
    channel: entry.channel,
    eventKey: entry.eventKey,
    actorGroup: entry.actorGroup,
    actorName: entry.actorName,
    summary: entry.summary,
    detail: entry.detail,
  };
  return {
    ...state,
    eventSeq: nextSeq,
    outboundLog: [newItem, ...state.outboundLog],
  };
}

/**
 * Interactive authenticated workspace shell for /sandbox.
 * Enforces strict per-role state isolation in React memory (zero localStorage
 * or sessionStorage writes per OWASP ASVS V14.2.1).
 */
export function WorkspaceShell({ supportUrl }: WorkspaceShellProps) {
  const [activeGroup, setActiveGroup] =
    React.useState<PermissionGroupCode>("ORG_OWNER");
  const [roleStates, setRoleStates] = React.useState<RoleStateMap>(() =>
    createInitialRoleStateMap()
  );
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState<string>(
    "Signed into Org Owner workspace (All OUs · Executive Overview)."
  );

  const viewerScope = SANDBOX_MEMBER_GROUP_SCOPES[activeGroup];
  const activeState = roleStates[activeGroup];

  const employeeMap = React.useMemo(
    () => new Map(SANDBOX_EMPLOYEES.map((emp) => [emp.emp_id, emp])),
    []
  );
  const activeActor = employeeMap.get(viewerScope.mgs_emp_id);
  const activeActorName = activeActor?.emp_full_name ?? activeGroup;

  const navItems = React.useMemo(
    () => getNavigationForScope(viewerScope),
    [viewerScope]
  );

  const activeNavItem =
    navItems.find((item) => item.id === activeState.activeView) ?? navItems[0];
  const resolvedView: WorkspaceViewId = activeNavItem.id;

  const updateActiveRole = React.useCallback(
    (updater: (prev: RoleWorkspaceState) => RoleWorkspaceState) => {
      setRoleStates((prevMap) => ({
        ...prevMap,
        [activeGroup]: updater(prevMap[activeGroup]),
      }));
    },
    [activeGroup]
  );

  const appendOutboundLog = React.useCallback(
    (entry: {
      channel: OutboundLogChannel;
      eventKey: string;
      summary: string;
      detail: string;
    }) => {
      updateActiveRole((prev) =>
        appendLogToRoleState(prev, {
          ...entry,
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
        })
      );
    },
    [activeActorName, updateActiveRole, viewerScope.mgs_grp_code]
  );

  const handleRoleSwitch = React.useCallback(
    (nextGroup: PermissionGroupCode) => {
      const nextScope = SANDBOX_MEMBER_GROUP_SCOPES[nextGroup];
      const nextActor = employeeMap.get(nextScope.mgs_emp_id);
      const nextNav = getNavigationForScope(nextScope);
      const nextState = roleStates[nextGroup];
      const nextActive =
        nextNav.find((item) => item.id === nextState.activeView) ?? nextNav[0];
      setActiveGroup(nextGroup);
      setMobileNavOpen(false);
      setLiveAnnouncement(
        `Switched workspace to ${ROLE_SWITCHER_ITEMS[nextGroup]} — ${nextActor?.emp_full_name ?? nextGroup} (${nextActive?.label ?? "Workspace"}). State isolated per role.`
      );
    },
    [employeeMap, roleStates]
  );

  const handleSelectView = React.useCallback(
    (view: WorkspaceViewId) => {
      const matched = navItems.find((item) => item.id === view);
      if (!matched) return;
      updateActiveRole((prev) => ({ ...prev, activeView: view }));
      setMobileNavOpen(false);
      setLiveAnnouncement(`Opened ${matched.label}.`);
    },
    [navItems, updateActiveRole]
  );

  const handleResetActiveRoleState = () => {
    setRoleStates((prevMap) => ({
      ...prevMap,
      [activeGroup]: createInitialRoleState(activeGroup),
    }));
    setMobileNavOpen(false);
    setLiveAnnouncement(
      `Reset ${ROLE_SWITCHER_ITEMS[activeGroup]} workspace state to initial defaults. Other roles untouched.`
    );
  };

  /* --------------------------------------------------------------------------
   * Governance Handlers (ORG_OWNER)
   * ------------------------------------------------------------------------ */

  const handleCreateOrgUnit = (name: string, parentPath: string) => {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const nextPath = `${parentPath}/${slug || "unit"}`;
    const nextId = `ou_custom_${activeState.orgUnits.length + 1}`;
    const nextCostCenter = `CC-CEB-OU-0${activeState.orgUnits.length + 1}`;

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          orgUnits: [
            ...prev.orgUnits,
            {
              ou_id: nextId,
              ou_org_id: SANDBOX_ORG.org_id,
              ou_name: name,
              ou_materialized_path: nextPath,
              ou_cost_center: nextCostCenter,
              ou_default_timezone: "Asia/Manila",
            },
          ],
        },
        {
          channel: "AUDIT",
          eventKey: "governance.org_unit.created",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Created org unit "${name}" at ${nextPath}.`,
          detail: `Cost center ${nextCostCenter} assigned within maxOrgUnits (${SANDBOX_ORG.org_limits.maxOrgUnits}) limit.`,
        }
      )
    );
    setLiveAnnouncement(`Created org unit "${name}" (${nextPath}).`);
  };

  const handleRenameOrgUnit = (ouId: string, nextName: string) => {
    const target = activeState.orgUnits.find((ou) => ou.ou_id === ouId);
    if (!target) return;

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          orgUnits: prev.orgUnits.map((ou) =>
            ou.ou_id === ouId ? { ...ou, ou_name: nextName } : ou
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "governance.org_unit.renamed",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Renamed org unit "${target.ou_name}" to "${nextName}".`,
          detail: `Materialized path ${target.ou_materialized_path} preserved for scoped HRBP bindings.`,
        }
      )
    );
    setLiveAnnouncement(`Renamed org unit to "${nextName}".`);
  };

  const handleAddBackupOwner = () => {
    if (
      activeState.orgOwners.some(
        (o) => o.owner_id === BACKUP_ORG_OWNER_CANDIDATE.owner_id
      )
    ) {
      return;
    }

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          orgOwners: [...prev.orgOwners, BACKUP_ORG_OWNER_CANDIDATE],
        },
        {
          channel: "AUDIT",
          eventKey: "governance.org_owner.backup_assigned",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Assigned backup ORG_OWNER (${BACKUP_ORG_OWNER_CANDIDATE.full_name}).`,
          detail:
            "Tenant now has 2 active AAL2 MFA-verified ORG_OWNER principals.",
        }
      )
    );
    setLiveAnnouncement(
      `Assigned ${BACKUP_ORG_OWNER_CANDIDATE.full_name} as backup ORG_OWNER.`
    );
  };

  const handleRemoveOwner = (ownerId: string): LastOwnerGuardDecision => {
    const decision = evaluateLastOwnerRemoval(activeState.orgOwners.length);
    const target = activeState.orgOwners.find((o) => o.owner_id === ownerId);

    if (!decision.allowed) {
      appendOutboundLog({
        channel: "AUDIT",
        eventKey: "governance.org_owner.remove_blocked_409",
        summary: `409 Conflict: Blocked removal of last active ORG_OWNER (${target?.full_name ?? ownerId}).`,
        detail: `${decision.triggerName}: ${decision.message}`,
      });
      setLiveAnnouncement(decision.message);
      return decision;
    }

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          orgOwners: prev.orgOwners.filter((o) => o.owner_id !== ownerId),
        },
        {
          channel: "AUDIT",
          eventKey: "governance.org_owner.removed",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Removed backup ORG_OWNER (${target?.full_name ?? ownerId}).`,
          detail: decision.message,
        }
      )
    );
    setLiveAnnouncement(
      `Removed ${target?.full_name ?? "backup owner"}. One active ORG_OWNER remains protected.`
    );
    return decision;
  };

  const handleReverifyDomainLock = () => {
    const nextTime = "2026-12-07 01:15 PHT";
    updateActiveRole((prev) =>
      appendLogToRoleState(
        { ...prev, domainLockVerifiedAt: nextTime },
        {
          channel: "AUDIT",
          eventKey: "governance.domain_lock.verified",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Re-verified DNS TXT domain lock (${SANDBOX_DOMAIN_LOCK.txtHost}).`,
          detail: `Matched token ${SANDBOX_DOMAIN_LOCK.txtValue}. Domain lock remains active.`,
        }
      )
    );
    setLiveAnnouncement(
      `Re-verified DNS TXT domain lock for ${SANDBOX_DOMAIN_LOCK.domain}.`
    );
  };

  /* --------------------------------------------------------------------------
   * Pre-Boarding Handoff Handlers (PEOPLE_ADMIN Operations OU / ORG_OWNER)
   * ------------------------------------------------------------------------ */

  const handleApproveForDay1AndRequestIt = (candId: string) => {
    const cand = activeState.preboardingCandidates.find(
      (c) => c.cand_id === candId
    );
    if (!cand) return;
    const manager = employeeMap.get(cand.cand_manager_emp_id);
    const ou = activeState.orgUnits.find((u) => u.ou_id === cand.cand_ou_id);
    const ticketRef = `IT-PROV-2026-${cand.cand_emp_id.slice(-3)}`;

    const spiStrippedPayload = JSON.stringify({
      ticketRef,
      legalName: cand.cand_legal_name,
      jobTitle: cand.cand_job_title,
      orgUnit: ou?.ou_name ?? cand.cand_ou_materialized_path,
      manager: manager?.emp_full_name ?? cand.cand_manager_emp_id,
      startDate: cand.cand_start_date,
      suggestedEmail: cand.cand_suggested_email,
    });

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          preboardingCandidates: prev.preboardingCandidates.map((c) =>
            c.cand_id === candId
              ? {
                  ...c,
                  cand_stage: "IT_PROVISIONING_REQUESTED",
                  cand_it_ticket_ref: ticketRef,
                }
              : c
          ),
        },
        {
          channel: "WEBHOOK",
          eventKey: "onboarding.it_provisioning.ticket_dispatched",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Dispatched SPI-stripped IT Account Ticket (${ticketRef}) for ${cand.cand_legal_name}.`,
          detail: `Payload (zero gov IDs, zero PEME): ${spiStrippedPayload}`,
        }
      )
    );
    setLiveAnnouncement(
      `Approved ${cand.cand_legal_name} for Day 1 and logged SPI-stripped IT provisioning ticket ${ticketRef}.`
    );
  };

  const handlePromoteCandidateToActive = (candId: string) => {
    const cand = activeState.preboardingCandidates.find(
      (c) => c.cand_id === candId
    );
    if (!cand) return;

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          preboardingCandidates: prev.preboardingCandidates.map((c) =>
            c.cand_id === candId
              ? {
                  ...c,
                  cand_stage: "PROMOTED_ACTIVE",
                  cand_sessions_revoked: true,
                }
              : c
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "preboarding.candidate.promoted_active",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Promoted ${cand.cand_legal_name} to Active employee and revoked pre-boarding sessions.`,
          detail: `Pre-Day 1 tokens invalidated; corporate identity ${cand.cand_suggested_email} activated in ${cand.cand_ou_materialized_path}.`,
        }
      )
    );
    setLiveAnnouncement(
      `Promoted ${cand.cand_legal_name} to Active and revoked pre-boarding sessions.`
    );
  };

  /* --------------------------------------------------------------------------
   * Pre-Boarding Self-Service Handlers (PRE_BOARDING)
   * ------------------------------------------------------------------------ */

  const handleUpdatePreboardingProfile = (
    patch: Partial<PreboardingProfileDraft>
  ) => {
    updateActiveRole((prev) => ({
      ...prev,
      preboardingProfile: { ...prev.preboardingProfile, ...patch },
    }));
  };

  const handleSimulatePreboardingUpload = (itemId: string) => {
    const item = activeState.preboardingChecklist.find(
      (i) => i.item_id === itemId
    );
    if (!item || item.completed) return;

    const refLabel =
      item.kind === "PEME_UPLOAD"
        ? "PEME-SEALED-201 · Routed to AAL2 HR Vault"
        : "NBI-STAGE-201 · sha256:c31e9a…02d4";

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          preboardingChecklist: prev.preboardingChecklist.map((i) =>
            i.item_id === itemId
              ? {
                  ...i,
                  completed: true,
                  completedAt: "2026-12-07 01:15 PHT",
                  metadataRef: refLabel,
                }
              : i
          ),
        },
        {
          channel: "AUDIT",
          eventKey:
            item.kind === "PEME_UPLOAD"
              ? "preboarding.peme_metadata.staged_isolated"
              : "preboarding.document_metadata.staged",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Staged metadata for "${item.title}" (zero real file storage).`,
          detail:
            item.kind === "PEME_UPLOAD"
              ? "Routed directly into AAL2 MFA-isolated HR vault; blocked from People Managers (RA 10173 Sec. 26(b))."
              : `Metadata digest ${refLabel} queued for Operations HRBP verification.`,
        }
      )
    );
    setLiveAnnouncement(`Completed "${item.title}" metadata staging.`);
  };

  const handleSignPreboardingDay1Packet = () => {
    if (
      !activeState.preboardingPacketConsentChecked ||
      activeState.preboardingPacketSignedAt
    ) {
      return;
    }
    const signedAt = "2026-12-07 01:16:08 PHT";
    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          preboardingPacketSignedAt: signedAt,
          preboardingChecklist: prev.preboardingChecklist.map((i) =>
            i.kind === "DAY1_ESIGN"
              ? {
                  ...i,
                  completed: true,
                  completedAt: signedAt,
                  metadataRef: "RA8792-DAY1-201 · Signed",
                }
              : i
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "preboarding.day1_packet.signed_ra8792",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Executed Day-1 contract & privacy consent for ${activeState.preboardingProfile.legalName}.`,
          detail:
            "Auto-populated from single-entry profile (WCAG 3.3.7); affirmative RA 10173 / RA 8792 opt-in recorded.",
        }
      )
    );
    setLiveAnnouncement(
      "Signed Day-1 employment contract and RA 10173 / RA 8792 privacy packet."
    );
  };

  const handleTestPreboardingRouteGuard = (
    route: "/api/attendance" | "/api/directory"
  ) => {
    const timestamp = formatNextTimestamp(activeState.eventSeq + 1);
    const result = evaluatePreboardingRouteProbe(viewerScope, route, timestamp);
    updateActiveRole((prev) =>
      appendLogToRoleState(
        { ...prev, preboardingRouteGuardResult: result },
        {
          channel: "AUDIT",
          eventKey: "preboarding.route_guard.blocked_403",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `403 Forbidden: Blocked PRE_BOARDING request to ${route}.`,
          detail: `${result.errorCode} — ${result.reason}`,
        }
      )
    );
    setLiveAnnouncement(
      `Sandbox Route Guard: GET ${route} returned 403 Forbidden (${result.errorCode}).`
    );
  };

  /* --------------------------------------------------------------------------
   * Vault Handlers
   * ------------------------------------------------------------------------ */

  const handleVerifyDocument = (docId: string) => {
    const target = activeState.documents.find((d) => d.doc_id === docId);
    if (!target) return;
    const decision = evaluateDocumentVerification(viewerScope, target);
    if (!decision.allowed) {
      setLiveAnnouncement(decision.reason);
      return;
    }

    const owner = employeeMap.get(target.doc_emp_id);
    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          documents: prev.documents.map((doc) =>
            doc.doc_id === docId
              ? {
                  ...doc,
                  doc_status: "VERIFIED",
                  doc_rejection_reason: null,
                  doc_verified_by_emp_id: viewerScope.mgs_emp_id,
                  doc_verified_by_name: activeActorName,
                  doc_verified_at: "2026-12-07 01:15 PHT",
                }
              : doc
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "vault.document.verified",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Verified "${target.doc_title}" for ${owner?.emp_code ?? target.doc_emp_id}.`,
          detail: `Verifier: ${activeActorName} (${viewerScope.mgs_grp_code}) · Retention class: ${target.doc_retention_class}.`,
        }
      )
    );
    setLiveAnnouncement(
      `Verified "${target.doc_title}" for ${owner?.emp_full_name ?? target.doc_emp_id}.`
    );
  };

  const handleRequestResubmission = (docId: string) => {
    const target = activeState.documents.find((d) => d.doc_id === docId);
    if (!target) return;
    const decision = evaluateDocumentVerification(viewerScope, target);
    if (!decision.allowed) return;

    const reason =
      "HR verification flagged an illegible page corner; please upload a clear full-frame PDF.";
    const owner = employeeMap.get(target.doc_emp_id);

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          documents: prev.documents.map((doc) =>
            doc.doc_id === docId
              ? {
                  ...doc,
                  doc_status: "NEEDS_RESUBMISSION",
                  doc_rejection_reason: reason,
                }
              : doc
          ),
        },
        {
          channel: "EMAIL",
          eventKey: "vault.document.resubmission_requested",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Resubmission notice queued for ${owner?.emp_code ?? target.doc_emp_id} (${target.doc_tpl_code}).`,
          detail: reason,
        }
      )
    );
    setLiveAnnouncement(
      `Flagged "${target.doc_title}" as Needs Resubmission and logged email notice.`
    );
  };

  const handleToggleLegalHold = (docId: string) => {
    const target = activeState.documents.find((d) => d.doc_id === docId);
    if (!target || !canToggleLegalHold(viewerScope, target)) return;

    const nextHold = !target.doc_legal_hold_active;
    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          documents: prev.documents.map((doc) =>
            doc.doc_id === docId
              ? {
                  ...doc,
                  doc_legal_hold_active: nextHold,
                  doc_legal_hold_reason: nextHold
                    ? `Manual Legal Hold enabled by ${activeActorName} — disposal clock frozen.`
                    : null,
                }
              : doc
          ),
        },
        {
          channel: "AUDIT",
          eventKey: nextHold
            ? "vault.legal_hold.enabled"
            : "vault.legal_hold.released",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `${nextHold ? "Enabled" : "Released"} Legal Hold on ${target.doc_masked_ref} (${target.doc_retention_class}).`,
          detail: nextHold
            ? "Automated disposal schedule frozen until hold is formally cleared."
            : "Standard statutory retention clock resumed.",
        }
      )
    );
    setLiveAnnouncement(
      nextHold
        ? `Legal Hold enabled on ${target.doc_title}. Disposal timer frozen.`
        : `Legal Hold released on ${target.doc_title}. Standard retention schedule resumed.`
    );
  };

  const handleSignTier1Envelope = (esgId: string) => {
    const env = activeState.envelopes.find((e) => e.esg_id === esgId);
    if (!env || env.esg_tier !== "TIER_1_RA8792") return;

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          envelopes: prev.envelopes.map((item) =>
            item.esg_id === esgId
              ? {
                  ...item,
                  esg_signed: true,
                  esg_signed_at: "2026-12-07 01:15:32 PHT",
                }
              : item
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "esign.tier1_ra8792.executed",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Tier-1 RA 8792 e-sign executed on "${env.esg_title}".`,
          detail: `SHA-256: ${env.esg_sha256_hash.slice(0, 24)}… · Affirmative RA 10173 / NPC Adv. 2025-02 opt-in verified.`,
        }
      )
    );
    setLiveAnnouncement(
      `Executed Tier-1 RA 8792 electronic signature for "${env.esg_title}".`
    );
  };

  const handleRecordEnfHandoff = (
    esgId: string,
    action: "EXPORT_PACKET" | "ARCHIVE_QR_PDFA"
  ) => {
    const env = activeState.envelopes.find((e) => e.esg_id === esgId);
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
    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          envelopes: prev.envelopes.map((item) =>
            item.esg_id === esgId
              ? { ...item, esg_qr_sealed_pdfa_ref: sealedRef }
              : item
          ),
          documents: prev.documents.map((doc) =>
            doc.doc_id === env.esg_doc_id
              ? {
                  ...doc,
                  doc_enf_qr_archived: true,
                  doc_status: "VERIFIED",
                  doc_verified_by_emp_id: viewerScope.mgs_emp_id,
                  doc_verified_by_name: `${activeActorName} (ENF Return)`,
                  doc_verified_at: "2026-12-07 01:16 PHT",
                }
              : doc
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "esign.tier2_enf.qr_pdfa_archived",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Archived QR-sealed PDF/A (${sealedRef}) for "${env.esg_title}".`,
          detail:
            "SC A.M. No. 24-10-14-SC notarized instrument sealed under CIVIL_CONTRACT_4Y retention.",
        }
      )
    );
    setLiveAnnouncement(
      `Archived QR-sealed PDF/A return (${sealedRef}) for Tier-2 notarized instrument.`
    );
  };

  const handleExportDolePacket = () => {
    const visibleDocCount = activeState.documents.filter((doc) => {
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
    const next = activeState.connectionMode === "wss" ? "polling" : "wss";
    updateActiveRole((prev) =>
      appendLogToRoleState(
        { ...prev, connectionMode: next },
        {
          channel: "AUDIT",
          eventKey: "presence.transport.mode_changed",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary:
            next === "polling"
              ? "Switched live presence transport to 30s DB Polling Fallback."
              : "Restored live presence transport to Realtime: WSS.",
          detail:
            next === "polling"
              ? "Graceful degradation active; state reconciles every 30s without dropping punches."
              : "Low-latency simulated websocket channel active.",
        }
      )
    );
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

    const isOverbreak = action === "SIMULATE_OVERBREAK";
    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          attendance: prev.attendance.map((row) => {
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
          }),
        },
        {
          channel: isOverbreak ? "WEBHOOK" : "AUDIT",
          eventKey: isOverbreak
            ? "attendance.paid_break.overbreak_alert"
            : `attendance.presence.${action.toLowerCase()}`,
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `${emp.emp_code} (${emp.emp_full_name}): ${action.replaceAll("_", " ").toLowerCase()}.`,
          detail: isOverbreak
            ? "Overbreak (+5m) logged on SHORT_BREAK_PAID. Non-deductible under Labor Code Art. 113 / IRR Sec. 7."
            : `Dispatched over ${prev.connectionMode === "wss" ? "Realtime WSS" : "30s Polling Fallback"} channel.`,
        }
      )
    );
    setLiveAnnouncement(
      `Updated presence for ${emp.emp_full_name} (${action.replaceAll("_", " ").toLowerCase()}).`
    );
  };

  /* --------------------------------------------------------------------------
   * Probation Handlers
   * ------------------------------------------------------------------------ */

  const handleSubmitProbationRecommendation = (
    pplId: string,
    recommendation: ManagerRecommendationCode,
    note: string
  ) => {
    const plan = activeState.probationPlans.find((p) => p.ppl_id === pplId);
    if (!plan) return;
    const emp = employeeMap.get(plan.ppl_emp_id);

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          probationRecommendations: {
            ...prev.probationRecommendations,
            [pplId]: {
              ppl_id: pplId,
              recommendation,
              supervisorNote: note,
              submittedByName: activeActorName,
              submittedAt: "2026-12-07 01:16 PHT",
            },
          },
        },
        {
          channel: "AUDIT",
          eventKey: "probation.manager_recommendation.submitted",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Submitted ${recommendation} recommendation for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`,
          detail: `Supervisor note: "${note}" · Routed to HR/Owner for final statutory sign-off.`,
        }
      )
    );
    setLiveAnnouncement(
      `Submitted ${recommendation} recommendation for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`
    );
  };

  const handleFinalizeProbationOutcome = (
    pplId: string,
    outcome: FinalStatutoryOutcomeCode
  ) => {
    const plan = activeState.probationPlans.find((p) => p.ppl_id === pplId);
    if (!plan) return;
    const emp = employeeMap.get(plan.ppl_emp_id);

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          probationOutcomes: {
            ...prev.probationOutcomes,
            [pplId]: {
              ppl_id: pplId,
              outcome,
              finalizedByName: activeActorName,
              finalizedAt: "2026-12-07 01:16 PHT",
            },
          },
        },
        {
          channel: "AUDIT",
          eventKey: "probation.statutory_outcome.finalized",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Finalized statutory probation outcome (${outcome}) for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`,
          detail: `Executed under Labor Code Art. 296 prior to Day-${plan.ppl_statutory_ceiling_days} ceiling.`,
        }
      )
    );
    setLiveAnnouncement(
      `Recorded final statutory outcome (${outcome}) for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`
    );
  };

  const handleAcknowledgeMilestone = (evlId: string) => {
    if (activeState.acknowledgedMilestoneIds.includes(evlId)) return;
    const milestone = SANDBOX_PROBATION_MILESTONES.find(
      (m) => m.evl_id === evlId
    );

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          acknowledgedMilestoneIds: [...prev.acknowledgedMilestoneIds, evlId],
        },
        {
          channel: "AUDIT",
          eventKey: "probation.evaluation.employee_acknowledged",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Employee e-acknowledged "${milestone?.evl_title ?? evlId}".`,
          detail:
            "RA 8792 electronic acknowledgment sealed with timestamp in employee probation dossier.",
        }
      )
    );
    setLiveAnnouncement(
      `E-acknowledged completed evaluation "${milestone?.evl_title ?? evlId}".`
    );
  };

  const handleRecordBilateralExtension = (pplId: string) => {
    const plan = activeState.probationPlans.find((p) => p.ppl_id === pplId);
    if (!plan) return;
    const emp = employeeMap.get(plan.ppl_emp_id);

    updateActiveRole((prev) =>
      appendLogToRoleState(
        {
          ...prev,
          probationPlans: prev.probationPlans.map((item) =>
            item.ppl_id === pplId
              ? {
                  ...item,
                  ppl_extension_requested: true,
                  ppl_bilateral_consent_signed: true,
                }
              : item
          ),
        },
        {
          channel: "AUDIT",
          eventKey: "probation.bilateral_extension.recorded",
          actorGroup: viewerScope.mgs_grp_code,
          actorName: activeActorName,
          summary: `Pre-expiry bilateral extension consent logged for ${emp?.emp_code ?? plan.ppl_emp_id}.`,
          detail: `Submitted on Day ${plan.ppl_current_day} (< Day ${plan.ppl_statutory_ceiling_days} ceiling) with written employee bilateral consent.`,
        }
      )
    );
    setLiveAnnouncement(
      `Recorded pre-expiry bilateral extension consent for ${emp?.emp_full_name ?? plan.ppl_emp_id}.`
    );
  };

  /* --------------------------------------------------------------------------
   * Role-Scoped Sidebar Badge Counts
   * ------------------------------------------------------------------------ */

  const navBadgeCounts = React.useMemo((): Partial<
    Record<WorkspaceViewId, number | string>
  > => {
    const docsCount = activeState.documents.filter((doc) => {
      const owner = employeeMap.get(doc.doc_emp_id);
      return owner
        ? evaluateDocumentVisibility(viewerScope, doc, owner).allowed
        : false;
    }).length;
    const presenceCount = activeState.attendance.filter((row) => {
      const emp = employeeMap.get(row.att_emp_id);
      return emp
        ? canViewOperationalPresenceRow(viewerScope, emp, SANDBOX_EMPLOYEES)
        : false;
    }).length;
    const probationCount = activeState.probationPlans.filter((plan) => {
      const emp = employeeMap.get(plan.ppl_emp_id);
      return emp
        ? canViewProbationPlan(viewerScope, plan, emp, SANDBOX_EMPLOYEES)
        : false;
    }).length;
    const readinessCount = activeState.preboardingCandidates.filter((c) =>
      canViewPreboardingCandidate(viewerScope, c, SANDBOX_EMPLOYEES)
    ).length;
    const checklistDone = activeState.preboardingChecklist.filter(
      (i) => i.completed
    ).length;

    return {
      org_governance: activeState.orgUnits.length,
      vault: docsCount,
      presence: presenceCount,
      probation: probationCount,
      onboarding_readiness: readinessCount,
      preboarding_checklist: `${checklistDone}/${activeState.preboardingChecklist.length}`,
    };
  }, [
    activeState.attendance,
    activeState.documents,
    activeState.orgUnits.length,
    activeState.preboardingCandidates,
    activeState.preboardingChecklist,
    activeState.probationPlans,
    employeeMap,
    viewerScope,
  ]);

  const renderSidebarNav = (mobile: boolean) => (
    <div className="flex h-full flex-col justify-between gap-6">
      <div className="space-y-5">
        {/* Persona Identity Card (Display Name, Job Title as Display Metadata, Security Group, OU/Reporting Scope) */}
        <div className="space-y-2.5 border-b border-border pb-4">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Building2
              className="size-3.5 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span className="truncate">{SANDBOX_ORG.org_name}</span>
          </div>

          <div className="space-y-1 rounded-lg border border-border bg-card p-3">
            <p className="truncate text-sm font-semibold text-foreground">
              {activeActor?.emp_full_name ?? activeGroup}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {activeActor?.emp_job_title} · Display metadata
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">
                {viewerScope.mgs_grp_code}
              </span>
              {viewerScope.mgs_aal2_mfa_verified && (
                <span className="inline-flex items-center gap-1 rounded-md border border-status-working-border bg-status-working-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-working-fg">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  <span>AAL2</span>
                </span>
              )}
            </div>
            <p className="pt-1 text-[11px] font-medium text-muted-foreground">
              {viewerScope.mgs_scope_badge}
            </p>
          </div>
        </div>

        {/* Authentic Role-Adapted Navigation */}
        <nav
          aria-label={
            mobile ? "Mobile workspace navigation" : "Workspace navigation"
          }
          className="space-y-1"
        >
          {navItems.map((item) => {
            const Icon = NAV_ICONS[item.icon];
            const active = resolvedView === item.id;
            const badgeCount = navBadgeCounts[item.id];
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => handleSelectView(item.id)}
                className={cn(
                  "relative flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm transition-colors duration-100 ease-out",
                  active
                    ? "bg-primary-subtle font-semibold text-primary"
                    : "font-medium text-muted-foreground hover:bg-card/80 hover:text-foreground"
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 left-0 w-0.5 rounded-r bg-primary"
                  />
                )}
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {badgeCount !== undefined && (
                  <span
                    className={cn(
                      "shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-medium tabular-nums",
                      active
                        ? "bg-card text-primary"
                        : "bg-card text-muted-foreground"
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
      <div className="space-y-3 border-t border-border pt-4 text-xs">
        <div className="space-y-1">
          <p className="flex items-center gap-1.5 font-medium text-foreground">
            <ShieldCheck
              className="size-3.5 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span>Isolated role state</span>
          </p>
          <p className="leading-relaxed text-muted-foreground">
            Changes inside{" "}
            <strong className="font-mono font-medium text-foreground">
              {viewerScope.mgs_grp_code}
            </strong>{" "}
            stay strictly isolated in React memory. Zero browser storage.
          </p>
        </div>

        <Link
          href="/"
          className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-100 hover:bg-card hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      {/* ====================================================================
       * SINGLE STICKY WORKSPACE TOPBAR
       * ================================================================== */}
      <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
        <div className="mx-auto flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          {/* Left: Mobile Drawer Trigger + Brand + Active View Title */}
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
                className="w-full max-w-xs overflow-y-auto bg-background p-0 text-foreground"
              >
                <SheetHeader className="border-b border-border bg-card px-5 py-4 pr-12">
                  <SheetTitle className="text-left">
                    <LoombraceLogo size="sm" subtitle="Workspace Sandbox" />
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    Role-adapted workspace navigation and persona context.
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

          {/* Right: 5-Role Switcher + Reset Role State + Isolated Outbound Log + Consistent HelpSheet (WCAG 3.2.6) */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <div className="flex items-center gap-2">
              <label
                htmlFor="workspace-role-switcher"
                className="hidden text-xs font-medium text-muted-foreground xl:inline"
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
                  className="min-h-11 max-w-[205px] rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground sm:max-w-[245px] data-[size=default]:h-11"
                >
                  <UserCog
                    className="size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" className="min-w-72">
                  {ORDERED_PERSONA_GROUPS.map((code) => (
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

            <Button
              type="button"
              variant="outline"
              onClick={handleResetActiveRoleState}
              className="min-h-11 min-w-11 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
              aria-label={`Reset Role State (${ROLE_SWITCHER_META[activeGroup].title})`}
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">Reset Role State</span>
            </Button>

            {/* Isolated Per-Role Outbound Log Drawer */}
            <Sheet
              open={activeState.outboundDrawerOpen}
              onOpenChange={(open) =>
                updateActiveRole((prev) => ({
                  ...prev,
                  outboundDrawerOpen: open,
                }))
              }
            >
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 min-w-11 gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                  />
                }
              >
                <Terminal
                  className="size-4 text-primary"
                  aria-hidden="true"
                />
                <span className="sr-only sm:not-sr-only">Outbound Log</span>
                <span className="inline-flex min-w-5 items-center justify-center rounded-md bg-primary-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary tabular-nums">
                  {activeState.outboundLog.length}
                </span>
                <span className="sr-only">
                  {" "}
                  {activeState.outboundLog.length === 1 ? "event" : "events"} for{" "}
                  {ROLE_SWITCHER_META[activeGroup].title}
                </span>
              </SheetTrigger>

              <SheetContent
                side="right"
                className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
              >
                <SheetHeader className="border-b border-border px-6 py-5 pr-12">
                  <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
                    <Terminal
                      className="size-5 text-primary"
                      aria-hidden="true"
                    />
                    <span>
                      Outbound Log · {ROLE_SWITCHER_META[activeGroup].title}
                    </span>
                  </SheetTitle>
                  <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
                    Isolated in-memory ledger for{" "}
                    <span className="font-mono text-foreground">
                      {viewerScope.mgs_grp_code}
                    </span>
                    . Switching roles never leaks events across personas.
                  </SheetDescription>
                </SheetHeader>

                <div className="divide-y divide-border px-6">
                  {activeState.outboundLog.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      Outbound log cleared for this persona. Trigger an action
                      to record events here.
                    </p>
                  ) : (
                    activeState.outboundLog.map((entry) => (
                      <article
                        key={entry.id}
                        className="space-y-1.5 py-4 text-xs"
                      >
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
                        <p className="break-words leading-relaxed text-muted-foreground">
                          {entry.detail}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Actor: {entry.actorName} ({entry.actorGroup})
                        </p>
                      </article>
                    ))
                  )}
                </div>

                <SheetFooter className="border-t border-border bg-surface-subtle px-6 py-4">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={activeState.outboundLog.length === 0}
                    onClick={() => {
                      updateActiveRole((prev) => ({
                        ...prev,
                        outboundLog: [],
                      }));
                      setLiveAnnouncement(
                        `Cleared Outbound Log for ${ROLE_SWITCHER_META[activeGroup].title}.`
                      );
                    }}
                    className="min-h-11 w-full justify-center gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                    <span>Clear Role Outbound Log</span>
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
       * WORKSPACE BODY: MIST SLATE 240PX SIDEBAR + PURE WHITE MAIN CANVAS
       * ================================================================== */}
      <div className="mx-auto flex w-full max-w-[1600px] flex-1 bg-card">
        <aside
          aria-label="Workspace sidebar"
          className="hidden w-60 shrink-0 border-r border-border bg-background p-4 lg:block"
        >
          <div className="sticky top-20 h-[calc(100vh-6rem)] overflow-y-auto">
            {renderSidebarNav(false)}
          </div>
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 bg-card focus:outline-none"
        >
          <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
            {/* Mobile / Tablet Role-Adapted Navigation (omitted for single-focus PRE_BOARDING) */}
            {navItems.length > 1 && (
              <nav
                aria-label="Workspace sections"
                className={cn(
                  "grid grid-cols-2 gap-2 lg:hidden",
                  navItems.length === 3 && "sm:grid-cols-3",
                  navItems.length === 4 && "sm:grid-cols-4",
                  navItems.length >= 5 && "sm:grid-cols-5"
                )}
              >
                {navItems.map((item) => {
                  const Icon = NAV_ICONS[item.icon];
                  const active = resolvedView === item.id;
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      variant={active ? "default" : "outline"}
                      aria-current={active ? "page" : undefined}
                      onClick={() => handleSelectView(item.id)}
                      className={cn(
                        "min-h-11 justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold",
                        !active &&
                          "border-border-strong bg-card text-foreground"
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.shortLabel}</span>
                    </Button>
                  );
                })}
              </nav>
            )}

            {/* Quiet Accessible Live Region (WCAG 4.1.3) */}
            <p
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="rounded-lg border border-border bg-surface-subtle px-3.5 py-2 text-xs text-muted-foreground"
            >
              {liveAnnouncement}
            </p>

            {/* Active Role-Adapted Workspace View */}
            {(resolvedView === "executive_overview" ||
              resolvedView === "ops_hr_desk" ||
              resolvedView === "team_overview") && (
              <OverviewPanel
                key={`${activeGroup}-${resolvedView}`}
                mode={resolvedView}
                viewerScope={viewerScope}
                orgUnits={activeState.orgUnits}
                documents={activeState.documents}
                attendance={activeState.attendance}
                probationPlans={activeState.probationPlans}
                preboardingCandidates={activeState.preboardingCandidates}
                connectionMode={activeState.connectionMode}
                onNavigateView={handleSelectView}
                onApproveForDay1AndRequestIt={handleApproveForDay1AndRequestIt}
                onPromoteCandidateToActive={handlePromoteCandidateToActive}
              />
            )}

            {resolvedView === "org_governance" && (
              <GovernancePanel
                key={`${activeGroup}-governance`}
                viewerScope={viewerScope}
                orgUnits={activeState.orgUnits}
                orgOwners={activeState.orgOwners}
                domainLockVerifiedAt={activeState.domainLockVerifiedAt}
                onCreateOrgUnit={handleCreateOrgUnit}
                onRenameOrgUnit={handleRenameOrgUnit}
                onAddBackupOwner={handleAddBackupOwner}
                onRemoveOwner={handleRemoveOwner}
                onReverifyDomainLock={handleReverifyDomainLock}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {resolvedView === "onboarding_readiness" && (
              <OnboardingReadinessPanel
                key={`${activeGroup}-readiness`}
                viewerScope={viewerScope}
                candidates={activeState.preboardingCandidates}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {resolvedView === "preboarding_checklist" && (
              <PreboardingPanel
                key={`${activeGroup}-preboarding`}
                viewerScope={viewerScope}
                checklist={activeState.preboardingChecklist}
                profile={activeState.preboardingProfile}
                packetConsentChecked={
                  activeState.preboardingPacketConsentChecked
                }
                packetSignedAt={activeState.preboardingPacketSignedAt}
                routeGuardResult={activeState.preboardingRouteGuardResult}
                onUpdateProfile={handleUpdatePreboardingProfile}
                onSimulateUploadItem={handleSimulatePreboardingUpload}
                onTogglePacketConsent={(checked) => {
                  updateActiveRole((prev) => ({
                    ...prev,
                    preboardingPacketConsentChecked: checked,
                  }));
                  setLiveAnnouncement(
                    checked
                      ? "RA 10173 privacy and RA 8792 electronic execution consent checked."
                      : "RA 10173 privacy and RA 8792 electronic execution consent unchecked."
                  );
                }}
                onSignDay1Packet={handleSignPreboardingDay1Packet}
                onTestRouteGuard={handleTestPreboardingRouteGuard}
              />
            )}

            {resolvedView === "vault" && (
              <VaultPanel
                key={`${activeGroup}-vault`}
                viewerScope={viewerScope}
                documents={activeState.documents}
                envelopes={activeState.envelopes}
                statusFilter={activeState.vaultStatusFilter}
                inspectedDocId={activeState.vaultInspectedDocId}
                onStatusFilterChange={(next) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    vaultStatusFilter: next,
                  }))
                }
                onInspectedDocIdChange={(docId) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    vaultInspectedDocId: docId,
                  }))
                }
                onVerifyDocument={handleVerifyDocument}
                onRequestResubmission={handleRequestResubmission}
                onToggleLegalHold={handleToggleLegalHold}
                onSignTier1Envelope={handleSignTier1Envelope}
                onRecordEnfHandoff={handleRecordEnfHandoff}
                onExportDolePacket={handleExportDolePacket}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {resolvedView === "presence" && (
              <PresencePanel
                key={`${activeGroup}-presence`}
                viewerScope={viewerScope}
                orgUnits={activeState.orgUnits}
                attendance={activeState.attendance}
                connectionMode={activeState.connectionMode}
                subView={activeState.presenceSubView}
                selectedEmpId={activeState.presenceSelectedEmpId}
                onSubViewChange={(next) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    presenceSubView: next,
                  }))
                }
                onSelectedEmpIdChange={(empId) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    presenceSelectedEmpId: empId,
                  }))
                }
                onToggleConnectionMode={handleToggleConnectionMode}
                onTriggerPresenceAction={handleTriggerPresenceAction}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            {resolvedView === "probation" && (
              <ProbationPanel
                key={`${activeGroup}-probation`}
                viewerScope={viewerScope}
                probationPlans={activeState.probationPlans}
                trackFilter={activeState.probationTrackFilter}
                selectedPlanId={activeState.probationSelectedPlanId}
                recommendations={activeState.probationRecommendations}
                outcomes={activeState.probationOutcomes}
                acknowledgedMilestoneIds={activeState.acknowledgedMilestoneIds}
                onTrackFilterChange={(next) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    probationTrackFilter: next,
                  }))
                }
                onSelectedPlanIdChange={(pplId) =>
                  updateActiveRole((prev) => ({
                    ...prev,
                    probationSelectedPlanId: pplId,
                  }))
                }
                onSubmitRecommendation={handleSubmitProbationRecommendation}
                onFinalizeOutcome={handleFinalizeProbationOutcome}
                onAcknowledgeMilestone={handleAcknowledgeMilestone}
                onRecordBilateralExtension={handleRecordBilateralExtension}
                onAppendOutboundLog={appendOutboundLog}
                onAnnounce={setLiveAnnouncement}
              />
            )}

            <footer className="flex flex-col gap-2 border-t border-border pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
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
