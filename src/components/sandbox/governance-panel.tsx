"use client";

import * as React from "react";
import {
  Building2,
  CheckCircle2,
  FolderTree,
  GlobeLock,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  evaluateLastOwnerRemoval,
  hasCapability,
  type LastOwnerGuardDecision,
} from "@/lib/authz/sandbox-policy";
import {
  BACKUP_ORG_OWNER_CANDIDATE,
  SANDBOX_DOMAIN_LOCK,
  SANDBOX_ORG,
  type OutboundLogChannel,
  type SandboxMemberGroupScope,
  type SandboxOrgOwnerMember,
  type SandboxOrgUnit,
} from "@/lib/fixtures/sandbox";
import { cn } from "@/lib/utils";

export interface GovernancePanelProps {
  viewerScope: SandboxMemberGroupScope;
  orgUnits: readonly SandboxOrgUnit[];
  orgOwners: readonly SandboxOrgOwnerMember[];
  domainLockVerifiedAt: string;
  onCreateOrgUnit: (name: string, parentPath: string) => void;
  onRenameOrgUnit: (ouId: string, nextName: string) => void;
  onAddBackupOwner: () => void;
  onRemoveOwner: (ownerId: string) => LastOwnerGuardDecision;
  onReverifyDomainLock: () => void;
  onAppendOutboundLog: (entry: {
    channel: OutboundLogChannel;
    eventKey: string;
    summary: string;
    detail: string;
  }) => void;
  onAnnounce: (message: string) => void;
}

export function GovernancePanel({
  viewerScope,
  orgUnits,
  orgOwners,
  domainLockVerifiedAt,
  onCreateOrgUnit,
  onRenameOrgUnit,
  onAddBackupOwner,
  onRemoveOwner,
  onReverifyDomainLock,
  onAnnounce,
}: GovernancePanelProps) {
  const canManageOrgUnits = hasCapability(
    viewerScope,
    "governance.org_units.manage"
  );
  const canManageOwners = hasCapability(
    viewerScope,
    "governance.owners.manage"
  );

  // Create Child OU Dialog State
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newOuName, setNewOuName] = React.useState("");
  const [newOuParentPath, setNewOuParentPath] = React.useState("/mactan");
  const [createError, setCreateError] = React.useState<string | null>(null);

  // Inline Rename OU State
  const [renamingOuId, setRenamingOuId] = React.useState<string | null>(null);
  const [renameDraft, setRenameDraft] = React.useState("");

  // Multi-Owner 409 Continuity Alert
  const [ownerGuardFeedback, setOwnerGuardFeedback] =
    React.useState<LastOwnerGuardDecision | null>(null);

  const atOrgUnitLimit = orgUnits.length >= SANDBOX_ORG.org_limits.maxOrgUnits;
  const hasBackupOwner = orgOwners.some(
    (o) => o.owner_id === BACKUP_ORG_OWNER_CANDIDATE.owner_id
  );

  const handleSubmitNewOu = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newOuName.trim();
    if (trimmed.length < 3) {
      setCreateError("Enter an org unit name of at least 3 characters.");
      return;
    }
    if (atOrgUnitLimit) {
      setCreateError(
        `Tenant entitlement limit reached (${SANDBOX_ORG.org_limits.maxOrgUnits} org units).`
      );
      return;
    }
    onCreateOrgUnit(trimmed, newOuParentPath);
    setNewOuName("");
    setCreateError(null);
    setCreateOpen(false);
  };

  const handleStartRename = (ou: SandboxOrgUnit) => {
    setRenamingOuId(ou.ou_id);
    setRenameDraft(ou.ou_name);
    onAnnounce(`Editing name for org unit ${ou.ou_name}.`);
  };

  const handleSaveRename = (ouId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed.length < 3) return;
    onRenameOrgUnit(ouId, trimmed);
    setRenamingOuId(null);
    setRenameDraft("");
  };

  const handleAttemptRemoveOwner = (owner: SandboxOrgOwnerMember) => {
    const decision = onRemoveOwner(owner.owner_id);
    setOwnerGuardFeedback(decision);
  };

  return (
    <section
      id="governance-panel"
      aria-labelledby="governance-heading"
      className="scroll-mt-24 space-y-6"
    >
      {/* Clean Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1
            id="governance-heading"
            className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            Org Units &amp; Governance
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage AD-style org unit paths, multi-owner continuity guards,
            verified tenant domains, and entitlement limits.
          </p>
        </div>

        <Dialog
          open={createOpen}
          onOpenChange={(open) => {
            setCreateOpen(open);
            if (!open) {
              setCreateError(null);
            }
          }}
        >
          <DialogTrigger
            render={
              <Button
                type="button"
                disabled={!canManageOrgUnits || atOrgUnitLimit}
                className="min-h-11 min-w-11 shrink-0 gap-2 rounded-lg px-4 text-sm font-semibold"
              />
            }
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Create Org Unit</span>
          </DialogTrigger>

          <DialogContent className="bg-card p-6 sm:max-w-md">
            <DialogHeader className="pr-8">
              <DialogTitle className="text-base font-semibold text-foreground">
                Create Child Org Unit
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                Adds a new materialized path node under {SANDBOX_ORG.org_name}{" "}
                for scoped HRBP and presence delegation.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmitNewOu} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="new-ou-parent"
                  className="block text-xs font-semibold text-foreground"
                >
                  Parent Materialized Path
                </label>
                <select
                  id="new-ou-parent"
                  value={newOuParentPath}
                  onChange={(e) => setNewOuParentPath(e.target.value)}
                  className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-xs font-mono text-foreground"
                >
                  {orgUnits.map((ou) => (
                    <option key={ou.ou_id} value={ou.ou_materialized_path}>
                      {ou.ou_materialized_path} ({ou.ou_name})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="new-ou-name"
                  className="block text-xs font-semibold text-foreground"
                >
                  Org Unit Display Name
                </label>
                <input
                  id="new-ou-name"
                  type="text"
                  value={newOuName}
                  onChange={(e) => {
                    setNewOuName(e.target.value);
                    setCreateError(null);
                  }}
                  placeholder="e.g. Cebu Night Escalations Pod"
                  aria-invalid={createError !== null}
                  aria-describedby={createError ? "new-ou-error" : undefined}
                  className="min-h-11 w-full rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground"
                />
                {createError && (
                  <p
                    id="new-ou-error"
                    className="text-xs font-medium text-status-overbreak-fg"
                  >
                    {createError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-11 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="min-h-11 rounded-lg px-4 text-xs font-semibold"
                >
                  Create Org Unit
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* 1. AD-Style Org Unit Hierarchy Tree */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex flex-col gap-1 border-b border-border/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-center gap-2">
            <FolderTree
              className="size-4 text-brand-indigo"
              aria-hidden="true"
            />
            <h2 className="text-sm font-semibold text-foreground">
              Org Units Hierarchy (ou_materialized_path)
            </h2>
          </div>
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {orgUnits.length} / {SANDBOX_ORG.org_limits.maxOrgUnits} units
          </span>
        </div>

        <ul
          aria-label="Organization unit hierarchy"
          className="divide-y divide-border/60"
        >
          {orgUnits.map((ou) => {
            const segments = ou.ou_materialized_path.split("/").filter(Boolean);
            const depth = Math.max(0, segments.length - 1);
            const isEditing = renamingOuId === ou.ou_id;

            return (
              <li
                key={ou.ou_id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div
                  className={cn(
                    "min-w-0 flex-1 space-y-1",
                    depth === 1 && "sm:pl-5",
                    depth >= 2 && "sm:pl-10"
                  )}
                >
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor={`rename-ou-${ou.ou_id}`}
                        className="sr-only"
                      >
                        New name for {ou.ou_name}
                      </label>
                      <input
                        id={`rename-ou-${ou.ou_id}`}
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        className="min-h-11 min-w-56 flex-1 rounded-lg border border-border-strong bg-card px-3 text-sm text-foreground"
                      />
                      <Button
                        type="button"
                        onClick={() => handleSaveRename(ou.ou_id)}
                        disabled={renameDraft.trim().length < 3}
                        className="min-h-11 rounded-lg px-3.5 text-xs font-semibold"
                      >
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setRenamingOuId(null)}
                        className="min-h-11 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <Building2
                          className="size-3.5 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                        <p className="text-sm font-semibold text-foreground">
                          {ou.ou_name}
                        </p>
                        {depth === 0 && (
                          <span className="rounded-full border border-brand-indigo/30 bg-primary-subtle px-2 py-0.5 text-[11px] font-semibold text-brand-indigo">
                            Root
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        <span className="font-mono text-foreground">
                          {ou.ou_materialized_path}
                        </span>{" "}
                        · Cost Center{" "}
                        <span className="font-mono">{ou.ou_cost_center}</span> ·{" "}
                        {ou.ou_default_timezone}
                      </p>
                    </>
                  )}
                </div>

                {!isEditing && canManageOrgUnits && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleStartRename(ou)}
                    className="min-h-11 min-w-11 shrink-0 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    <span>Rename</span>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* 2. Multi-Owner Continuity Guard (trg_protect_last_org_owner) */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card">
        <div className="flex flex-col gap-3 border-b border-border/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-foreground">
              Multi-Owner Continuity Guard
            </h2>
            <p className="text-xs text-muted-foreground">
              Database trigger{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                trg_protect_last_org_owner
              </code>{" "}
              blocks removing or demoting the final active ORG_OWNER with 409
              Conflict.
            </p>
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={!canManageOwners || hasBackupOwner}
            onClick={() => {
              onAddBackupOwner();
              setOwnerGuardFeedback(null);
            }}
            className="min-h-11 shrink-0 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
          >
            <UserPlus className="size-4 text-brand-indigo" aria-hidden="true" />
            <span>
              {hasBackupOwner ? "Backup Owner Assigned" : "Add Backup Owner"}
            </span>
          </Button>
        </div>

        <ul
          aria-label="Active organization owners"
          className="divide-y divide-border/60"
        >
          {orgOwners.map((owner) => {
            const wouldTrigger409 =
              !evaluateLastOwnerRemoval(orgOwners.length).allowed;
            return (
              <li
                key={owner.owner_id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {owner.full_name}
                    </p>
                    <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                      <ShieldCheck className="size-3" aria-hidden="true" />
                      <span>AAL2 MFA</span>
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {owner.job_title} (display metadata) ·{" "}
                    <span className="font-mono">{owner.work_email}</span>
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  disabled={!canManageOwners}
                  onClick={() => handleAttemptRemoveOwner(owner)}
                  className={cn(
                    "min-h-11 shrink-0 gap-1.5 rounded-lg px-3.5 text-xs font-semibold",
                    wouldTrigger409
                      ? "border-status-overbreak-border bg-status-overbreak-bg/40 text-status-overbreak-fg hover:bg-status-overbreak-bg"
                      : "border-border-strong bg-card text-foreground"
                  )}
                >
                  <UserMinus className="size-3.5" aria-hidden="true" />
                  <span>
                    {wouldTrigger409
                      ? "Test Remove Last Owner (409)"
                      : "Remove / Demote"}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>

        {ownerGuardFeedback && (
          <div className="border-t border-border/60 bg-muted/30 px-5 py-4 sm:px-6">
            <div
              role="alert"
              className={cn(
                "flex items-start gap-2.5 rounded-lg border p-3.5 text-xs",
                ownerGuardFeedback.httpStatus === 409
                  ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                  : "border-status-working-border bg-status-working-bg text-status-working-fg"
              )}
            >
              {ownerGuardFeedback.httpStatus === 409 ? (
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <CheckCircle2
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
              )}
              <div className="space-y-1">
                <p className="font-semibold">
                  HTTP {ownerGuardFeedback.httpStatus} ·{" "}
                  <span className="font-mono">{ownerGuardFeedback.code}</span>
                </p>
                <p className="leading-relaxed text-foreground">
                  {ownerGuardFeedback.message}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. DNS TXT Domain Lock + Entitlements Summary (Zero Hardcoded Plan Names) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* DNS TXT Domain Lock */}
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <GlobeLock
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
                <span>DNS TXT Domain Lock</span>
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-xs font-semibold text-status-working-fg">
                <CheckCircle2 className="size-3" aria-hidden="true" />
                <span>Verified &amp; Locked</span>
              </span>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              Prevents unauthorized tenant claim or email domain hijacking by
              binding the synthetic tenant domain to a verified DNS TXT record.
            </p>

            <dl className="space-y-2 rounded-lg bg-muted/40 p-4 text-xs">
              <div>
                <dt className="text-muted-foreground">TXT Host</dt>
                <dd className="mt-0.5 break-all font-mono font-semibold text-foreground">
                  {SANDBOX_DOMAIN_LOCK.txtHost}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">TXT Value</dt>
                <dd className="mt-0.5 break-all font-mono text-foreground">
                  {SANDBOX_DOMAIN_LOCK.txtValue}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Last Verified</dt>
                <dd className="mt-0.5 font-mono text-muted-foreground">
                  {domainLockVerifiedAt}
                </dd>
              </div>
            </dl>
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={onReverifyDomainLock}
            className="min-h-11 w-fit gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Re-verify DNS TXT Record</span>
          </Button>
        </div>

        {/* Fixture-Driven Entitlements & Quotas */}
        <div className="space-y-4 rounded-xl border border-border/70 bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Layers className="size-4 text-brand-indigo" aria-hidden="true" />
              <span>Active Entitlements &amp; Limits</span>
            </h2>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {SANDBOX_ORG.org_entitlements.length} keys enabled
            </span>
          </div>

          <p className="text-xs leading-relaxed text-muted-foreground">
            Features gate strictly on structured tenant entitlement keys and
            numeric quotas loaded from workspace configuration — zero hardcoded
            plan checks.
          </p>

          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-4 text-xs">
            <div>
              <dt className="text-muted-foreground">Max Active Seats</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                {SANDBOX_ORG.org_limits.maxActiveSeats}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Max Org Units</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                {SANDBOX_ORG.org_limits.maxOrgUnits}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Waiver Window</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                {SANDBOX_ORG.org_limits.waiverWindowDays} days
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Probation Ceiling</dt>
              <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                {SANDBOX_ORG.org_limits.statutoryProbationCeilingDays} days
              </dd>
            </div>
          </dl>

          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {SANDBOX_ORG.org_entitlements.map((key) => (
              <li
                key={key}
                className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
              >
                <CheckCircle2
                  className="size-3.5 shrink-0 text-brand-teal"
                  aria-hidden="true"
                />
                <span className="truncate">{key}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
