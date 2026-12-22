"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderTree,
  KeyRound,
  Lock,
  Mail,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { EnterpriseSsoScimTab } from "@/components/workspace/governance/enterprise-sso-scim-tab";
import {
  IDLE_TIMEOUT_OPTIONS_MINS,
  type DnsVerificationStatus,
  type OrgEmailPolicyMode,
} from "@/lib/fixtures/org-setup";
import {
  WORKSPACE_CAPABILITY_CATALOG,
  type WorkspaceCapabilityKey,
} from "@/lib/fixtures/workspace-org";
import {
  MAX_ORG_UNIT_DEPTH,
  validateCorporateDomain,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import { cn } from "@/lib/utils";

type GovernanceTab = "units" | "groups" | "owners" | "sso";

type TreeEditorState =
  | { readonly mode: "add_child"; readonly unitId: string }
  | { readonly mode: "rename"; readonly unitId: string }
  | null;

interface FeedbackNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const DEPTH_INDENT_CLASSES: readonly string[] = [
  "ml-0",
  "ml-3 sm:ml-6",
  "ml-6 sm:ml-12",
  "ml-9 sm:ml-16",
  "ml-10 sm:ml-20",
  "ml-12 sm:ml-24",
];

function FeedbackBanner({ notice }: { notice: FeedbackNotice | null }) {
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
              <span className="inline-block rounded bg-card/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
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

export function GovernancePanel() {
  const {
    isLiveMode,
    emailPolicy,
    domainRecord,
    entitlements,
    orgUnits,
    permissionGroups,
    memberships,
    memberGroupScopes,
    employees,
    actorMemId,
    activeMember,
    addOrgUnit,
    renameOrgUnitById,
    archiveOrgUnit,
    createCustomGroup,
    assignDelegatedScope,
    revokeDelegatedScope,
    promoteToCoOwner,
    demoteOrRemoveOwner,
    updateEmailPolicyAndDomain,
    verifyDomainTxt,
    attemptOwnerOnlyOrganizationDeletion,
  } = useWorkspaceState();

  const [activeTab, setActiveTab] = React.useState<GovernanceTab>("units");
  const [notice, setNotice] = React.useState<FeedbackNotice | null>(null);

  // Tab 1: Org Units inline tree editor
  const [treeEditor, setTreeEditor] = React.useState<TreeEditorState>(null);
  const [treeDraftName, setTreeDraftName] = React.useState("");
  const treeInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (treeEditor) {
      treeInputRef.current?.focus();
    }
  }, [treeEditor]);

  // Tab 2: Create Custom Group state
  const [groupName, setGroupName] = React.useState("");
  const [groupCode, setGroupCode] = React.useState("");
  const [groupRank, setGroupRank] = React.useState("45");
  const [groupDescription, setGroupDescription] = React.useState("");
  const [selectedCapabilities, setSelectedCapabilities] = React.useState<
    WorkspaceCapabilityKey[]
  >(["attendance.shifts.schedule", "attendance.breaks.monitor"]);

  // Tab 2: Assign Delegated Scope state
  const [scopeActorMemId, setScopeActorMemId] =
    React.useState<string>(actorMemId);
  const [scopeTargetMemId, setScopeTargetMemId] = React.useState<string>(
    () =>
      memberships.find(
        (m) => m.mem_status === "ACTIVE" && m.mem_id !== actorMemId
      )?.mem_id ?? actorMemId
  );
  const [scopeGrpId, setScopeGrpId] = React.useState<string>(
    () =>
      permissionGroups.find((g) => g.grp_code === "PEOPLE_ADMIN")?.grp_id ??
      permissionGroups[0]?.grp_id ??
      ""
  );
  const [scopeOuId, setScopeOuId] = React.useState<string>(
    () => orgUnits.find((u) => !u.ou_is_root)?.ou_id ?? orgUnits[0]?.ou_id ?? ""
  );
  const [scopeIncludeChildren, setScopeIncludeChildren] = React.useState(true);

  // Tab 3: Co-Owner promotion state
  const activeNonOwnerMembers = React.useMemo(
    () =>
      memberships.filter(
        (m) =>
          m.mem_status === "ACTIVE" && m.mem_primary_grp_code !== "ORG_OWNER"
      ),
    [memberships]
  );
  const [promoteMemId, setPromoteMemId] = React.useState<string>(
    () => activeNonOwnerMembers[0]?.mem_id ?? ""
  );

  // Tab 3: Dual Email Security Policy editor draft (null tracks live context)
  const [emailPolicyDraft, setEmailPolicyDraft] = React.useState<{
    readonly pol_email_mode: OrgEmailPolicyMode;
    readonly pol_idle_timeout_minutes: number;
    readonly dmn_hostname: string;
    readonly dmn_status: DnsVerificationStatus;
  } | null>(null);

  const draftEmailMode =
    emailPolicyDraft?.pol_email_mode ?? emailPolicy.pol_email_mode;
  const draftIdleMins =
    emailPolicyDraft?.pol_idle_timeout_minutes ??
    emailPolicy.pol_idle_timeout_minutes;
  const draftHostname =
    emailPolicyDraft?.dmn_hostname ?? domainRecord.dmn_hostname;
  const draftDnsStatus =
    emailPolicyDraft?.dmn_status ?? domainRecord.dmn_status;

  const updateEmailDraft = React.useCallback(
    (
      patch: Partial<{
        readonly pol_email_mode: OrgEmailPolicyMode;
        readonly pol_idle_timeout_minutes: number;
        readonly dmn_hostname: string;
        readonly dmn_status: DnsVerificationStatus;
      }>
    ) => {
      setEmailPolicyDraft((prev) => ({
        pol_email_mode: prev?.pol_email_mode ?? emailPolicy.pol_email_mode,
        pol_idle_timeout_minutes:
          prev?.pol_idle_timeout_minutes ??
          emailPolicy.pol_idle_timeout_minutes,
        dmn_hostname: prev?.dmn_hostname ?? domainRecord.dmn_hostname,
        dmn_status: prev?.dmn_status ?? domainRecord.dmn_status,
        ...patch,
      }));
    },
    [
      domainRecord.dmn_hostname,
      domainRecord.dmn_status,
      emailPolicy.pol_email_mode,
      emailPolicy.pol_idle_timeout_minutes,
    ]
  );

  // Derived lookups
  const employeeById = React.useMemo(
    () => new Map(employees.map((e) => [e.emp_id, e])),
    [employees]
  );
  const membershipById = React.useMemo(
    () => new Map(memberships.map((m) => [m.mem_id, m])),
    [memberships]
  );
  const groupById = React.useMemo(
    () => new Map(permissionGroups.map((g) => [g.grp_id, g])),
    [permissionGroups]
  );
  const groupByCode = React.useMemo(
    () => new Map(permissionGroups.map((g) => [g.grp_code, g])),
    [permissionGroups]
  );
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((u) => [u.ou_id, u])),
    [orgUnits]
  );

  const activeHeadcountByOuId = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const emp of employees) {
      if (emp.emp_lifecycle_status === "ACTIVE") {
        counts.set(emp.emp_ou_id, (counts.get(emp.emp_ou_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [employees]);

  const directChildCountByOuId = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const unit of orgUnits) {
      if (unit.ou_parent_id) {
        counts.set(
          unit.ou_parent_id,
          (counts.get(unit.ou_parent_id) ?? 0) + 1
        );
      }
    }
    return counts;
  }, [orgUnits]);

  const activeMemberships = React.useMemo(
    () => memberships.filter((m) => m.mem_status === "ACTIVE"),
    [memberships]
  );

  const activeOwnerMemberships = React.useMemo(
    () =>
      activeMemberships.filter((m) => m.mem_primary_grp_code === "ORG_OWNER"),
    [activeMemberships]
  );

  // Derive valid selections against live memberships & org units (zero effect-driven setState)
  const resolvedScopeOuId = orgUnits.some((u) => u.ou_id === scopeOuId)
    ? scopeOuId
    : (orgUnits[0]?.ou_id ?? "");

  const resolvedScopeActorMemId = activeMemberships.some((m) => {
    const grp = groupByCode.get(m.mem_primary_grp_code);
    if (!grp || grp.grp_rank < 80) return false;
    if (!activeMember.isOwner && m.mem_id !== actorMemId) return false;
    return m.mem_id === scopeActorMemId;
  })
    ? scopeActorMemId
    : actorMemId;

  const resolvedScopeTargetMemId = activeMemberships.some(
    (m) => m.mem_id === scopeTargetMemId
  )
    ? scopeTargetMemId
    : (activeMemberships[0]?.mem_id ?? actorMemId);

  const resolvedPromoteMemId = activeNonOwnerMembers.some(
    (m) => m.mem_id === promoteMemId
  )
    ? promoteMemId
    : (activeNonOwnerMembers[0]?.mem_id ?? "");

  // Select option maps (Base UI Select `items` maps for human-readable labels)
  const actingAuthorityItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const mem of activeMemberships) {
      const grp = groupByCode.get(mem.mem_primary_grp_code);
      if (!grp || grp.grp_rank < 80) continue;
      if (!activeMember.isOwner && mem.mem_id !== actorMemId) continue;
      const emp = employeeById.get(mem.mem_emp_id);
      const isSelf = mem.mem_id === actorMemId;
      map[mem.mem_id] =
        `${emp?.emp_legal_full_name ?? mem.mem_id} · ${grp.grp_code} (Rank ${grp.grp_rank})${isSelf ? " — Current Session" : " — Policy Check"}`;
    }
    return map;
  }, [
    activeMember.isOwner,
    activeMemberships,
    actorMemId,
    employeeById,
    groupByCode,
  ]);

  const targetMemberItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const mem of activeMemberships) {
      const emp = employeeById.get(mem.mem_emp_id);
      const selfTag = mem.mem_id === resolvedScopeActorMemId ? " (Self)" : "";
      map[mem.mem_id] =
        `${emp?.emp_legal_full_name ?? mem.mem_id} (${emp?.emp_code ?? mem.mem_id})${selfTag}`;
    }
    return map;
  }, [activeMemberships, employeeById, resolvedScopeActorMemId]);

  const groupSelectItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const grp of permissionGroups) {
      map[grp.grp_id] = `${grp.grp_name} (${grp.grp_code} · Rank ${grp.grp_rank})`;
    }
    return map;
  }, [permissionGroups]);

  const ouSelectItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const unit of orgUnits) {
      map[unit.ou_id] = `${unit.ou_name} (${unit.ou_materialized_path})`;
    }
    return map;
  }, [orgUnits]);

  const promoteCandidateItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const mem of activeNonOwnerMembers) {
      const emp = employeeById.get(mem.mem_emp_id);
      map[mem.mem_id] =
        `${emp?.emp_legal_full_name ?? mem.mem_id} · ${mem.mem_primary_grp_code} (${emp?.emp_code ?? mem.mem_id})`;
    }
    return map;
  }, [activeNonOwnerMembers, employeeById]);

  const domainValidation = React.useMemo(
    () => validateCorporateDomain(draftHostname),
    [draftHostname]
  );

  // Handlers — Tab 1
  const handleOpenTreeEditor = (
    mode: "add_child" | "rename",
    unit: SetupOrgUnit
  ) => {
    setTreeEditor({ mode, unitId: unit.ou_id });
    setTreeDraftName(mode === "rename" ? unit.ou_name : "");
  };

  const handleSubmitTreeEditor = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!treeEditor) return;

    const result =
      treeEditor.mode === "add_child"
        ? await addOrgUnit(treeEditor.unitId, treeDraftName)
        : await renameOrgUnitById(treeEditor.unitId, treeDraftName);

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });

    if (result.ok) {
      setTreeEditor(null);
      setTreeDraftName("");
    } else {
      treeInputRef.current?.focus();
    }
  };

  const handleArchiveUnit = async (unit: SetupOrgUnit) => {
    const result = await archiveOrgUnit(unit.ou_id);
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
    if (result.ok && treeEditor?.unitId === unit.ou_id) {
      setTreeEditor(null);
      setTreeDraftName("");
    }
  };

  // Handlers — Tab 2
  const handleToggleCapability = (key: WorkspaceCapabilityKey) => {
    setSelectedCapabilities((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleCreateCustomGroup = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const parsedRank = Number.parseInt(groupRank, 10);
    const result = await createCustomGroup({
      name: groupName,
      code: groupCode,
      rank: Number.isNaN(parsedRank) ? 0 : parsedRank,
      description: groupDescription,
      capabilities: selectedCapabilities,
    });

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });

    if (result.ok) {
      setGroupName("");
      setGroupCode("");
      setGroupRank("45");
      setGroupDescription("");
    }
  };

  const handleAssignScope = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = await assignDelegatedScope({
      actingMemId: isLiveMode ? actorMemId : resolvedScopeActorMemId,
      targetMemId: resolvedScopeTargetMemId,
      grpId: scopeGrpId,
      ouId: resolvedScopeOuId,
      includeChildren: scopeIncludeChildren,
    });

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleRevokeScope = async (mgsId: string) => {
    const result = await revokeDelegatedScope(mgsId);
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  // Handlers — Tab 3
  const handlePromoteCoOwner = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!resolvedPromoteMemId) return;
    const result = await promoteToCoOwner(resolvedPromoteMemId);
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleDemoteOwner = async (memId: string) => {
    const result = await demoteOrRemoveOwner(memId, "PEOPLE_ADMIN");
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleVerifyDnsRecord = async () => {
    if (!activeMember.isOwner) {
      const guard = await updateEmailPolicyAndDomain({
        pol_email_mode: draftEmailMode,
        pol_idle_timeout_minutes: draftIdleMins,
        dmn_hostname: draftHostname,
        dmn_status: draftDnsStatus,
      });
      setNotice({
        tone: "error",
        code: guard.code,
        message: guard.message,
      });
      return;
    }
    if (!domainValidation.valid) {
      setNotice({
        tone: "error",
        code: domainValidation.reasonCode,
        message: domainValidation.message,
      });
      return;
    }

    if (isLiveMode) {
      const liveRes = await verifyDomainTxt(domainValidation.normalizedHostname);
      updateEmailDraft({
        dmn_status: liveRes.verified ? "VERIFIED" : "PENDING_VERIFICATION",
      });
      setNotice({
        tone: liveRes.verified ? "success" : "neutral",
        code: liveRes.code,
        message: liveRes.message,
      });
      return;
    }

    updateEmailDraft({ dmn_status: "VERIFIED" });
    setNotice({
      tone: "success",
      message: `DNS TXT verification succeeded for ${domainValidation.dnsTxtHost}. Save policy to apply.`,
    });
  };

  const handleAttemptOrgDeletion = () => {
    const result = attemptOwnerOnlyOrganizationDeletion();
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSaveEmailPolicy = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const result = await updateEmailPolicyAndDomain({
      pol_email_mode: draftEmailMode,
      pol_idle_timeout_minutes: draftIdleMins,
      dmn_hostname: draftHostname,
      dmn_status: draftDnsStatus,
    });

    if (result.ok) {
      setEmailPolicyDraft(null);
    }

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="space-y-1.5">
        <Badge
          variant="secondary"
          className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary"
        >
          <FolderTree className="size-3.5" aria-hidden="true" />
          <span>Org Structure &amp; Governance</span>
        </Badge>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Organization Units, Security Groups &amp; Owner Continuity
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          Manage your materialized-path unit tree, define custom permission
          groups, delegate HRBP scopes under privilege-ceiling and
          anti-self-approval guards, and protect multi-owner continuity.
        </p>
      </div>

      {/* Global PEOPLE_ADMIN Delegated Governance Scope Notice */}
      {!activeMember.isOwner && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-primary/30 bg-primary-subtle/50 p-4 text-xs leading-relaxed text-foreground"
        >
          <Lock
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <p>
            <strong className="font-semibold">
              Global {activeMember.grp_code} Governance Scope (Rank{" "}
              {activeMember.grp_privilege_rank}):
            </strong>{" "}
            Organization unit CRUD and Scoped HRBP delegation (Ranks &lt;{" "}
            {activeMember.grp_privilege_rank}) are active. Owner-only controls
            in <strong>Owners &amp; Email</strong> — Multi-Owner Continuity, DNS
            Domain Lock, and Organization Deletion — are strictly enforced with{" "}
            <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              403_OWNER_ONLY_CONTROL
            </code>
            .
          </p>
        </div>
      )}

      {/* Global Governance Mutation Live Feedback Region */}
      <FeedbackBanner notice={notice} />

      {/* Accessible 3-Tab Switcher (WCAG 2.5.8 >= 44px touch targets) */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "units" ||
            value === "groups" ||
            value === "owners" ||
            value === "sso"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-2 lg:grid-cols-4">
          <TabsTrigger
            value="units"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
          >
            <FolderTree className="size-4" aria-hidden="true" />
            <span>Org Units ({orgUnits.length})</span>
          </TabsTrigger>
          <TabsTrigger
            value="groups"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
          >
            <KeyRound className="size-4" aria-hidden="true" />
            <span>Groups &amp; Scopes ({memberGroupScopes.length})</span>
          </TabsTrigger>
          <TabsTrigger
            value="owners"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            <span>Owners &amp; Email ({activeOwnerMemberships.length})</span>
          </TabsTrigger>
          <TabsTrigger
            value="sso"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
          >
            <Lock className="size-4" aria-hidden="true" />
            <span>Enterprise SSO &amp; SCIM</span>
          </TabsTrigger>
        </TabsList>

        {/* =================================================================== */}
        {/* TAB 1: ORG UNITS (org_units)                                        */}
        {/* =================================================================== */}
        <TabsContent value="units" className="space-y-5">
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="text-lg font-semibold text-foreground">
                  Organization Units Tree (org_units)
                </CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  Keyboard-and-button hierarchy manager (zero drag-and-drop).
                  Archiving a unit with active assigned staff is blocked with an
                  exact headcount check.
                </CardDescription>
              </div>
              <Badge
                variant="secondary"
                className="w-fit rounded-lg bg-primary-subtle px-3 py-1 font-mono text-xs font-semibold text-primary tabular-nums"
              >
                {orgUnits.length} / {entitlements.ent_max_org_units} units
              </Badge>
            </CardHeader>

            <CardContent className="space-y-4 pt-2">
              <ul
                aria-label="Organization units hierarchy"
                className="space-y-3"
              >
                {orgUnits.map((unit) => {
                  const activeStaffCount =
                    activeHeadcountByOuId.get(unit.ou_id) ?? 0;
                  const childCount =
                    directChildCountByOuId.get(unit.ou_id) ?? 0;
                  const indentClass =
                    DEPTH_INDENT_CLASSES[
                      Math.min(unit.ou_depth, DEPTH_INDENT_CLASSES.length - 1)
                    ];
                  const isEditingThis = treeEditor?.unitId === unit.ou_id;

                  return (
                    <li
                      key={unit.ou_id}
                      className={cn(
                        "rounded-xl border border-border bg-card p-4 transition-colors",
                        indentClass,
                        unit.ou_depth > 0 &&
                          "border-l-4 border-l-primary/40"
                      )}
                    >
                      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {unit.ou_name}
                            </span>
                            {unit.ou_is_root && (
                              <Badge
                                variant="secondary"
                                className="gap-1 rounded-md bg-primary-subtle px-2 py-0.5 text-[11px] font-semibold text-primary"
                              >
                                <Lock className="size-3" aria-hidden="true" />
                                <span>Root HQ</span>
                              </Badge>
                            )}
                            <Badge
                              variant="outline"
                              className="rounded-md border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                            >
                              Depth {unit.ou_depth}
                            </Badge>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                                activeStaffCount > 0
                                  ? "bg-brand-teal-subtle text-accent-foreground"
                                  : "bg-muted text-muted-foreground"
                              )}
                            >
                              <Users className="size-3" aria-hidden="true" />
                              <span>
                                {activeStaffCount} active{" "}
                                {activeStaffCount === 1
                                  ? "employee"
                                  : "employees"}
                              </span>
                            </Badge>
                            {childCount > 0 && (
                              <span className="text-[11px] text-muted-foreground">
                                · {childCount}{" "}
                                {childCount === 1 ? "child" : "children"}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-muted-foreground">Path:</span>
                            <code className="break-all rounded bg-surface-subtle px-2 py-0.5 font-mono text-xs text-brand-teal">
                              {unit.ou_materialized_path}
                            </code>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              (slug: {unit.ou_slug})
                            </span>
                          </div>
                        </div>

                        {/* Keyboard/Button Row Actions (>= 44x44px) */}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={unit.ou_depth >= MAX_ORG_UNIT_DEPTH}
                            onClick={() =>
                              handleOpenTreeEditor("add_child", unit)
                            }
                            aria-label={`Add child unit under ${unit.ou_name}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>Add Child</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleOpenTreeEditor("rename", unit)}
                            aria-label={`Rename ${unit.ou_name}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>Rename</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleArchiveUnit(unit)}
                            aria-label={`Archive ${unit.ou_name}`}
                            className={cn(
                              "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold",
                              unit.ou_is_root ||
                                activeStaffCount > 0 ||
                                childCount > 0
                                ? "border-border-strong bg-card text-muted-foreground hover:border-status-overbreak-border hover:bg-status-overbreak-bg hover:text-status-overbreak-fg"
                                : "border-status-overbreak-border bg-card text-status-overbreak-fg hover:bg-status-overbreak-bg"
                            )}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            <span>Archive</span>
                          </Button>
                        </div>
                      </div>

                      {isEditingThis && treeEditor && (
                        <form
                          onSubmit={handleSubmitTreeEditor}
                          className="mt-4 flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary-subtle/35 p-3.5 sm:flex-row sm:items-end"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <label
                              htmlFor={`ou-inline-input-${unit.ou_id}`}
                              className="block text-xs font-semibold text-foreground"
                            >
                              {treeEditor.mode === "add_child"
                                ? `New child unit under ${unit.ou_name}`
                                : `Rename ${unit.ou_name}`}
                            </label>
                            <input
                              ref={treeInputRef}
                              id={`ou-inline-input-${unit.ou_id}`}
                              type="text"
                              required
                              value={treeDraftName}
                              onChange={(event) =>
                                setTreeDraftName(event.target.value)
                              }
                              placeholder={
                                treeEditor.mode === "add_child"
                                  ? "e.g., Cebu Night Ops Pod"
                                  : "Enter updated unit name"
                              }
                              className={INPUT_CLASS}
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              type="submit"
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                            >
                              {treeEditor.mode === "add_child"
                                ? "Save Child Unit"
                                : "Save Name"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setTreeEditor(null);
                                setTreeDraftName("");
                              }}
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground"
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 2: SECURITY GROUPS & DELEGATED SCOPES                           */}
        {/* =================================================================== */}
        <TabsContent value="groups" className="space-y-6">
          {/* Permission Groups Directory */}
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="border-b border-border">
              <CardTitle className="text-lg font-semibold text-foreground">
                Permission Groups (permission_groups)
              </CardTitle>
              <CardDescription className="text-sm text-muted-foreground">
                Built-in system groups and custom operational roles ordered by
                authority rank. Capabilities are decoupled from display job
                titles.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-2">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {permissionGroups
                  .slice()
                  .sort((a, b) => b.grp_rank - a.grp_rank)
                  .map((group) => (
                    <div
                      key={group.grp_id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface-subtle/40 p-4"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {group.grp_name}
                            </span>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                group.grp_is_system
                                  ? "bg-primary-subtle text-primary"
                                  : "bg-brand-teal-subtle text-accent-foreground"
                              )}
                            >
                              {group.grp_is_system ? "System" : "Custom"}
                            </Badge>
                          </div>
                          <Badge
                            variant="outline"
                            className="rounded-md border-border-strong font-mono text-[11px] font-semibold text-foreground tabular-nums"
                          >
                            Rank {group.grp_rank}
                          </Badge>
                        </div>

                        <p className="font-mono text-xs text-muted-foreground">
                          {group.grp_code}
                        </p>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {group.grp_description}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-1.5 border-t border-border pt-2.5">
                        {group.grp_capabilities.length > 0 ? (
                          group.grp_capabilities.map((cap) => (
                            <code
                              key={cap}
                              className="rounded bg-card px-2 py-0.5 font-mono text-[10px] font-medium text-foreground ring-1 ring-border/70"
                            >
                              {cap}
                            </code>
                          ))
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            Self-service baseline only (zero admin capabilities)
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </CardContent>
          </Card>

          {/* Create Custom Group + Delegated Scopes Grid */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Create Custom Group Form */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)] xl:col-span-5">
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold text-foreground">
                  Create Custom Security Group
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Define a least-privilege operational group (rank 1–99) with
                  explicit capability toggles.
                </CardDescription>
              </CardHeader>

              <CardContent className="pt-2">
                <form
                  onSubmit={handleCreateCustomGroup}
                  noValidate
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="custom-group-name"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Group display name
                    </label>
                    <input
                      id="custom-group-name"
                      type="text"
                      required
                      value={groupName}
                      onChange={(event) => setGroupName(event.target.value)}
                      placeholder="e.g., Payroll Coordinator"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="custom-group-code"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Group code (optional)
                      </label>
                      <input
                        id="custom-group-code"
                        type="text"
                        value={groupCode}
                        onChange={(event) => setGroupCode(event.target.value)}
                        placeholder="PAYROLL_COORD"
                        className={cn(INPUT_CLASS, "font-mono uppercase")}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="custom-group-rank"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Privilege rank (1–99)
                      </label>
                      <input
                        id="custom-group-rank"
                        type="number"
                        min={1}
                        max={99}
                        required
                        value={groupRank}
                        onChange={(event) => setGroupRank(event.target.value)}
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="custom-group-desc"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Purpose &amp; scope notes
                    </label>
                    <input
                      id="custom-group-desc"
                      type="text"
                      value={groupDescription}
                      onChange={(event) =>
                        setGroupDescription(event.target.value)
                      }
                      placeholder="Brief least-privilege operational scope"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-foreground">
                      Granular capability grants ({selectedCapabilities.length}{" "}
                      selected)
                    </legend>
                    <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg border border-border bg-surface-subtle/40 p-2.5">
                      {WORKSPACE_CAPABILITY_CATALOG.map((cap) => {
                        const checked = selectedCapabilities.includes(cap.key);
                        const checkboxId = `cap-${cap.key.replace(/\./g, "-")}`;
                        return (
                          <label
                            key={cap.key}
                            htmlFor={checkboxId}
                            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-xs transition-colors hover:bg-card"
                          >
                            <Checkbox
                              id={checkboxId}
                              checked={checked}
                              onCheckedChange={() =>
                                handleToggleCapability(cap.key)
                              }
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block font-medium text-foreground">
                                {cap.label}
                              </span>
                              <span className="block font-mono text-[10px] text-muted-foreground">
                                {cap.key}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <Button
                    type="submit"
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Create Custom Security Group</span>
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Delegated HRBP & Group Scopes */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)] xl:col-span-7">
              <CardHeader className="border-b border-border">
                <CardTitle className="text-base font-semibold text-foreground">
                  Delegated HRBP &amp; Group Scopes (membership_group_scopes)
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Bind a staff member to a security group on a specific org unit
                  subtree. Enforces Privilege Ceiling (403) and
                  Anti-Self-Approval (403).
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-6 pt-2">
                {/* Active Delegated Scopes Table */}
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="text-xs font-semibold text-muted-foreground">
                        Member
                      </TableHead>
                      <TableHead className="text-xs font-semibold text-muted-foreground">
                        Security Group
                      </TableHead>
                      <TableHead className="text-xs font-semibold text-muted-foreground">
                        Target Org Unit
                      </TableHead>
                      <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                        Action
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {memberGroupScopes.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={4}
                          className="py-6 text-center text-xs text-muted-foreground"
                        >
                          No delegated scopes assigned yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      memberGroupScopes.map((scope) => {
                        const member = membershipById.get(scope.mgs_mem_id);
                        const emp = member
                          ? employeeById.get(member.mem_emp_id)
                          : undefined;
                        const grp = groupById.get(scope.mgs_grp_id);
                        const unit = unitById.get(scope.mgs_ou_id);

                        return (
                          <TableRow key={scope.mgs_id}>
                            <TableCell className="py-3">
                              <div className="space-y-0.5">
                                <p className="text-xs font-semibold text-foreground">
                                  {emp?.emp_legal_full_name ?? scope.mgs_mem_id}
                                </p>
                                <p className="font-mono text-[11px] text-muted-foreground">
                                  {emp?.emp_code ?? scope.mgs_mem_id}
                                </p>
                              </div>
                            </TableCell>
                            <TableCell className="py-3">
                              <div className="space-y-1">
                                <Badge
                                  variant="secondary"
                                  className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-primary"
                                >
                                  {grp?.grp_code ?? scope.mgs_grp_id}
                                </Badge>
                                <p className="text-[11px] text-muted-foreground">
                                  Rank {grp?.grp_rank ?? "—"}
                                </p>
                              </div>
                            </TableCell>
                            <TableCell className="py-3">
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-foreground">
                                  {unit?.ou_name ?? scope.mgs_ou_id}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-brand-teal">
                                    {unit?.ou_materialized_path ?? "—"}
                                  </code>
                                  <Badge
                                    variant="outline"
                                    className="rounded px-1.5 py-0 text-[10px] text-muted-foreground"
                                  >
                                    {scope.mgs_include_children
                                      ? "+ Child units"
                                      : "Exact unit"}
                                  </Badge>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="py-3 text-right">
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => handleRevokeScope(scope.mgs_id)}
                                aria-label={`Revoke ${grp?.grp_name ?? "scope"} for ${emp?.emp_legal_full_name ?? scope.mgs_mem_id}`}
                                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                              >
                                Revoke
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>

                <Separator className="bg-border/60" />

                {/* Assign Delegated Scope Form */}
                <form
                  onSubmit={handleAssignScope}
                  noValidate
                  className="space-y-4 rounded-xl border border-border bg-surface-subtle/40 p-4"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <h3 className="text-xs font-semibold text-foreground">
                        Assign Delegated Scope
                      </h3>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        Select self as target to verify Anti-Self-Approval
                        (403), or test as a Rank 80 People Admin assigning Rank
                        100 ORG_OWNER to verify Privilege Ceiling (403).
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {isLiveMode ? (
                      <div className="rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs sm:col-span-2">
                        <span className="font-semibold text-foreground">
                          Signed-in acting authority:
                        </span>{" "}
                        <span className="font-mono text-primary">
                          {activeMember.emp_legal_full_name} ·{" "}
                          {activeMember.grp_code} (Rank{" "}
                          {activeMember.grp_privilege_rank})
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-1.5 sm:col-span-2">
                        <label
                          htmlFor="scope-acting-authority"
                          className="block text-xs font-semibold text-foreground"
                        >
                          Acting authority (policy evaluation perspective)
                        </label>
                        <Select
                          items={actingAuthorityItems}
                          value={resolvedScopeActorMemId}
                          onValueChange={(value) => {
                            if (value) setScopeActorMemId(value);
                          }}
                        >
                          <SelectTrigger
                            id="scope-acting-authority"
                            className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(actingAuthorityItems).map(
                              ([id, label]) => (
                                <SelectItem key={id} value={id}>
                                  {label}
                                </SelectItem>
                              )
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label
                        htmlFor="scope-target-member"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Target staff member
                      </label>
                      <Select
                        items={targetMemberItems}
                        value={resolvedScopeTargetMemId}
                        onValueChange={(value) => {
                          if (value) setScopeTargetMemId(value);
                        }}
                      >
                        <SelectTrigger
                          id="scope-target-member"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(targetMemberItems).map(
                            ([id, label]) => (
                              <SelectItem key={id} value={id}>
                                {label}
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="scope-security-group"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Security group
                      </label>
                      <Select
                        items={groupSelectItems}
                        value={scopeGrpId}
                        onValueChange={(value) => {
                          if (value) setScopeGrpId(value);
                        }}
                      >
                        <SelectTrigger
                          id="scope-security-group"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(groupSelectItems).map(
                            ([id, label]) => (
                              <SelectItem key={id} value={id}>
                                {label}
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <label
                        htmlFor="scope-target-ou"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Target organization unit
                      </label>
                      <Select
                        items={ouSelectItems}
                        value={resolvedScopeOuId}
                        onValueChange={(value) => {
                          if (value) setScopeOuId(value);
                        }}
                      >
                        <SelectTrigger
                          id="scope-target-ou"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(ouSelectItems).map(([id, label]) => (
                            <SelectItem key={id} value={id}>
                              {label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <label
                    htmlFor="scope-include-children"
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground"
                  >
                    <Checkbox
                      id="scope-include-children"
                      checked={scopeIncludeChildren}
                      onCheckedChange={(checked) =>
                        setScopeIncludeChildren(Boolean(checked))
                      }
                    />
                    <span>
                      Include child units (<code>mgs_include_children</code>) —
                      inherit visibility across descendant materialized paths
                    </span>
                  </label>

                  <Button
                    type="submit"
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                  >
                    <UserCheck className="size-4" aria-hidden="true" />
                    <span>Assign Delegated Scope</span>
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 3: OWNER CONTINUITY & EMAIL SECURITY                            */}
        {/* =================================================================== */}
        <TabsContent value="owners" className="space-y-6">
          {!activeMember.isOwner && (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/40 p-4 text-xs leading-relaxed text-status-overbreak-fg"
            >
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <p>
                <strong className="font-semibold">
                  Owner-Only Boundary Active (403_OWNER_ONLY_CONTROL):
                </strong>{" "}
                As Global <code>{activeMember.grp_code}</code> (Rank{" "}
                {activeMember.grp_privilege_rank}), you may inspect continuity
                status and DNS configuration below, but any mutation to
                Multi-Owner roles, Corporate Domain / DNS Lock, or Organization
                Deletion is blocked with HTTP 403 Forbidden.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Multi-Owner Continuity Panel */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
              <CardHeader className="border-b border-border">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base font-semibold text-foreground">
                    Organization Owner Continuity (ORG_OWNER)
                  </CardTitle>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                      activeOwnerMemberships.length <= 1
                        ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                        : "border-status-working-border bg-status-working-bg text-status-working-fg"
                    )}
                  >
                    {activeOwnerMemberships.length} Active{" "}
                    {activeOwnerMemberships.length === 1 ? "Owner" : "Owners"}
                  </Badge>
                </div>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  The Multi-Owner Continuity Guard blocks removing or demoting
                  the final active ORG_OWNER with HTTP 409 Conflict.
                </CardDescription>
              </CardHeader>

              <CardContent className="space-y-5 pt-2">
                {activeOwnerMemberships.length <= 1 && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/70 p-3.5 text-xs text-status-break-fg">
                    <AlertTriangle
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p className="leading-relaxed font-medium">
                      Only one active ORG_OWNER is configured. Promote a trusted
                      backup co-owner below to maintain uninterrupted governance
                      access.
                    </p>
                  </div>
                )}

                <ul
                  aria-label="Active organization owners"
                  className="space-y-2.5"
                >
                  {activeOwnerMemberships.map((ownerMem) => {
                    const emp = employeeById.get(ownerMem.mem_emp_id);
                    return (
                      <li
                        key={ownerMem.mem_id}
                        className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {emp?.emp_legal_full_name ?? ownerMem.mem_id}
                            </span>
                            <Badge
                              variant="secondary"
                              className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
                            >
                              ORG_OWNER · AAL2
                            </Badge>
                          </div>
                          <p className="truncate font-mono text-xs text-muted-foreground">
                            {emp?.emp_email ?? "—"}
                          </p>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => handleDemoteOwner(ownerMem.mem_id)}
                          className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                        >
                          <UserMinus className="size-3.5" aria-hidden="true" />
                          <span>Remove Owner Role</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>

                <Separator className="bg-border/60" />

                <form
                  onSubmit={handlePromoteCoOwner}
                  className="space-y-3 rounded-xl border border-border bg-surface-subtle/40 p-4"
                >
                  <div className="space-y-0.5">
                    <h3 className="text-xs font-semibold text-foreground">
                      Promote Active Staff Member to Co-Owner
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Grants full ORG_OWNER authority with mandatory AAL2 MFA
                      enforcement.
                    </p>
                  </div>

                  {activeNonOwnerMembers.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      All active staff members already hold ORG_OWNER status.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="promote-co-owner-select"
                          className="block text-xs font-medium text-foreground"
                        >
                          Eligible active staff
                        </label>
                        <Select
                          items={promoteCandidateItems}
                          value={resolvedPromoteMemId}
                          onValueChange={(value) => {
                            if (value) setPromoteMemId(value);
                          }}
                        >
                          <SelectTrigger
                            id="promote-co-owner-select"
                            className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(promoteCandidateItems).map(
                              ([id, label]) => (
                                <SelectItem key={id} value={id}>
                                  {label}
                                </SelectItem>
                              )
                            )}
                          </SelectContent>
                        </Select>
                      </div>

                      <Button
                        type="submit"
                        className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                      >
                        <UserPlus className="size-4" aria-hidden="true" />
                        <span>Promote to Co-Owner</span>
                      </Button>
                    </>
                  )}
                </form>
              </CardContent>
            </Card>

            {/* Dual Organization Email Security Policy Panel */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Mail
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>Dual Organization Email Security Policy</span>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Controls whether staff may authenticate using personal emails
                  under mandatory AAL2 MFA or must match your verified corporate
                  domain.
                </CardDescription>
              </CardHeader>

              <CardContent className="pt-2">
                <form
                  onSubmit={handleSaveEmailPolicy}
                  noValidate
                  className="space-y-5"
                >
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-foreground">
                      Active email authentication mode
                    </legend>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={
                          draftEmailMode === "PERSONAL_EMAIL_MFA_REQUIRED"
                        }
                        onClick={() =>
                          updateEmailDraft({
                            pol_email_mode: "PERSONAL_EMAIL_MFA_REQUIRED",
                          })
                        }
                        className={cn(
                          "min-h-14 h-auto scroll-mt-24 flex-col items-start justify-start gap-1 rounded-xl p-3.5 text-left whitespace-normal",
                          draftEmailMode === "PERSONAL_EMAIL_MFA_REQUIRED"
                            ? "border-brand-teal bg-brand-teal-subtle/60 text-foreground ring-1 ring-brand-teal"
                            : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                        )}
                      >
                        <span className="text-xs font-semibold">
                          Flexible SME Mode
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          PERSONAL_EMAIL_MFA_REQUIRED
                        </span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={
                          draftEmailMode === "CORPORATE_DOMAIN_ONLY"
                        }
                        onClick={() =>
                          updateEmailDraft({
                            pol_email_mode: "CORPORATE_DOMAIN_ONLY",
                          })
                        }
                        className={cn(
                          "min-h-14 h-auto scroll-mt-24 flex-col items-start justify-start gap-1 rounded-xl p-3.5 text-left whitespace-normal",
                          draftEmailMode === "CORPORATE_DOMAIN_ONLY"
                            ? "border-primary bg-primary-subtle/60 text-foreground ring-1 ring-primary"
                            : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                        )}
                      >
                        <span className="text-xs font-semibold">
                          Corporate Domain Only
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          CORPORATE_DOMAIN_ONLY
                        </span>
                      </Button>
                    </div>
                  </fieldset>

                  {/* Idle Session Timeout */}
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-foreground">
                      AAL2 idle session timeout (24-hour absolute maximum)
                    </legend>
                    <div className="grid grid-cols-3 gap-2">
                      {IDLE_TIMEOUT_OPTIONS_MINS.map((mins) => (
                        <Button
                          key={mins}
                          type="button"
                          variant={draftIdleMins === mins ? "default" : "outline"}
                          aria-pressed={draftIdleMins === mins}
                          onClick={() =>
                            updateEmailDraft({
                              pol_idle_timeout_minutes: mins,
                            })
                          }
                          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg text-xs font-semibold tabular-nums"
                        >
                          {mins} min
                        </Button>
                      ))}
                    </div>
                  </fieldset>

                  {/* Corporate Domain & DNS TXT Panel */}
                  <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="governance-corp-domain"
                        className="text-xs font-semibold text-foreground"
                      >
                        Corporate domain hostname
                      </label>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                          draftDnsStatus === "VERIFIED"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-status-break-border bg-status-break-bg text-status-break-fg"
                        )}
                      >
                        {draftDnsStatus === "VERIFIED"
                          ? "DNS Verified"
                          : "Pending Verification"}
                      </Badge>
                    </div>

                    <input
                      id="governance-corp-domain"
                      type="text"
                      value={draftHostname}
                      onChange={(event) => {
                        updateEmailDraft({
                          dmn_hostname: event.target.value,
                          dmn_status: "PENDING_VERIFICATION",
                        });
                      }}
                      placeholder="cebuwave.example"
                      aria-invalid={
                        draftEmailMode === "CORPORATE_DOMAIN_ONLY" &&
                        !domainValidation.valid
                      }
                      aria-describedby="governance-domain-status"
                      className={cn(INPUT_CLASS, "font-mono")}
                    />

                    <p
                      id="governance-domain-status"
                      className={cn(
                        "text-xs",
                        domainValidation.valid
                          ? "text-muted-foreground"
                          : "font-medium text-status-overbreak-fg"
                      )}
                    >
                      {domainValidation.message}
                    </p>

                    <dl className="space-y-1.5 rounded-lg border border-border bg-card p-3 font-mono text-[11px]">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <dt className="text-muted-foreground">TXT Host</dt>
                        <dd className="break-all font-semibold text-foreground">
                          {domainValidation.dnsTxtHost ??
                            domainRecord.dmn_txt_host}
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <dt className="text-muted-foreground">TXT Value</dt>
                        <dd className="break-all font-semibold text-brand-teal">
                          {domainRecord.dmn_verification_record_value}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleVerifyDnsRecord}
                        className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                      >
                        Verify DNS TXT Record
                      </Button>

                      <Button
                        type="submit"
                        className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
                      >
                        Save Email Security Policy
                      </Button>
                    </div>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>

          {/* Owner-Only Organization Deletion Guard */}
          <Card className="border border-status-overbreak-border/70 bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                  <Lock
                    className="size-4 text-status-overbreak-fg"
                    aria-hidden="true"
                  />
                  <span>Organization Deletion Control (Owner-Only)</span>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Tenant deletion requires Rank 100 <code>ORG_OWNER</code>{" "}
                  authority plus multi-owner statutory retention clearance.
                  Non-owners receive <code>403_OWNER_ONLY_CONTROL</code>.
                </CardDescription>
              </div>
              <Badge
                variant="secondary"
                className="w-fit rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-overbreak-fg"
              >
                ORG_OWNER Only · Rank 100
              </Badge>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Verify the owner-only deletion boundary directly against the
                active session ({activeMember.emp_legal_full_name} ·{" "}
                <code className="font-mono">{activeMember.grp_code}</code>).
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={handleAttemptOrgDeletion}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                <span>Request Organization Deletion</span>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 4: ENTERPRISE SSO & SCIM 2.0                                    */}
        {/* =================================================================== */}
        <TabsContent value="sso" className="space-y-6">
          <EnterpriseSsoScimTab
            isLiveMode={isLiveMode}
            isOwner={activeMember.isOwner}
            actorGroupCode={activeMember.grp_code}
            actorPrivilegeRank={activeMember.grp_privilege_rank}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
