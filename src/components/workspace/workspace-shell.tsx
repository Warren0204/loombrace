"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Banknote,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Clock,
  FileLock2,
  FlaskConical,
  FolderTree,
  GitBranch,
  LayoutDashboard,
  Menu,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  UserCheck,
  UserCog,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { WorkspaceForbiddenGuard } from "@/components/workspace/workspace-forbidden-guard";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import {
  evaluateRouteAccess,
  getAuthorizedSidebarNav,
  type ActiveMemberContext,
  type AuthorizedNavItem,
  type SwitchableWorkspaceMember,
  type WorkspaceNavIconKey,
} from "@/lib/workspace/team-access";

export interface ProductionWorkspaceShellProps {
  supportUrl: string;
  children: React.ReactNode;
}

const NAV_ICON_MAP: Record<
  WorkspaceNavIconKey,
  React.ComponentType<{ className?: string }>
> = {
  dashboard: LayoutDashboard,
  vault: FileLock2,
  onboarding: UserPlus,
  probation: ClipboardCheck,
  compliance: ShieldAlert,
  governance: FolderTree,
  roster: Users,
  operations: Clock,
  leave: CalendarDays,
  payroll: Banknote,
  performance: Target,
  offboarding: UserMinus,
  team: GitBranch,
  me: UserCheck,
  setup: SlidersHorizontal,
};

interface SidebarNavigationContentProps {
  pathname: string;
  orgName: string;
  activeEmployeeCount: number;
  seatCap: number;
  activeMember: ActiveMemberContext;
  navItems: readonly AuthorizedNavItem[];
  switchableMembers: readonly SwitchableWorkspaceMember[];
  switcherItems: Record<string, string>;
  onSwitchMember: (memId: string) => void;
  onNavigate?: () => void;
  onResetWorkspace: () => void;
  isLiveMode: boolean;
  showMobileMemberSwitcher?: boolean;
}

function SidebarNavigationContent({
  pathname,
  orgName,
  activeEmployeeCount,
  seatCap,
  activeMember,
  navItems,
  switchableMembers,
  switcherItems,
  onSwitchMember,
  onNavigate,
  onResetWorkspace,
  isLiveMode,
  showMobileMemberSwitcher = false,
}: SidebarNavigationContentProps) {
  const hasTeamFloor = activeMember.capabilities.has("team.floor.view");
  const isGlobalHr = activeMember.isGlobalScope && !activeMember.isOwner;
  const sidebarSectionLabel = activeMember.isOwner
    ? "Organization"
    : isGlobalHr
      ? "HR & Organization"
      : activeMember.isOuScopedHr
        ? "Scoped HR Operations"
        : hasTeamFloor
          ? "Team Workspace"
          : "My Workspace";

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-4 px-3 py-4">
        <div className="rounded-lg border border-border bg-card px-3 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            {activeMember.isOwner ? (
              <Building2
                className="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
            ) : isGlobalHr ? (
              <ShieldCheck
                className="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
            ) : activeMember.isOuScopedHr ? (
              <FileLock2
                className="size-4 shrink-0 text-brand-teal"
                aria-hidden="true"
              />
            ) : hasTeamFloor ? (
              <GitBranch
                className="size-4 shrink-0 text-brand-teal"
                aria-hidden="true"
              />
            ) : (
              <UserCheck
                className="size-4 shrink-0 text-brand-teal"
                aria-hidden="true"
              />
            )}
            <span className="truncate">
              {activeMember.isGlobalScope
                ? orgName
                : activeMember.primaryOuName}
            </span>
          </div>
          {activeMember.isOwner ? (
            <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
              {activeEmployeeCount} / {seatCap} active seats
            </p>
          ) : isGlobalHr ? (
            <div className="mt-1 space-y-0.5">
              <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {activeEmployeeCount} / {seatCap} active seats
                {activeMember.mem_is_dpo ? " · DPO" : ""}
              </p>
              <p className="truncate font-mono text-[10px] text-primary">
                ALL OUs (/) · {activeMember.mem_aal2_verified ? "AAL2 Active" : "AAL1"}
              </p>
            </div>
          ) : activeMember.isOuScopedHr ? (
            <div className="mt-1 space-y-0.5">
              <p className="font-mono text-[11px] text-muted-foreground">
                Scoped HRBP · Rank {activeMember.grp_privilege_rank}
              </p>
              <p className="truncate font-mono text-[10px] text-brand-teal">
                {activeMember.primaryOuPath} (+ children)
              </p>
            </div>
          ) : hasTeamFloor ? (
            <div className="mt-1 space-y-0.5">
              <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {activeMember.reportingTreeEmpIds.length} team{" "}
                {activeMember.reportingTreeEmpIds.length === 1
                  ? "report"
                  : "reports"}{" "}
                ({activeMember.directReportEmpIds.length} direct ·{" "}
                {activeMember.indirectReportEmpIds.length} indirect)
              </p>
              <p className="truncate font-mono text-[10px] text-brand-teal">
                {activeMember.primaryOuPath}
              </p>
            </div>
          ) : (
            <div className="mt-1 space-y-0.5">
              <p className="font-mono text-[11px] text-muted-foreground">
                SELF (+ Dept Presence) · {activeMember.emp_code}
              </p>
              <p className="truncate font-mono text-[10px] text-brand-teal">
                {activeMember.primaryOuPath}
              </p>
            </div>
          )}
        </div>

        {showMobileMemberSwitcher && switchableMembers.length > 0 && (
          <div className="space-y-1.5 rounded-xl border border-border bg-background p-2.5">
            <label
              htmlFor="mobile-member-switcher"
              className="block text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
            >
              Active Member
            </label>
            <Select
              items={switcherItems}
              value={activeMember.mem_id}
              onValueChange={(value) => {
                if (value) {
                  onSwitchMember(value);
                  onNavigate?.();
                }
              }}
            >
              <SelectTrigger
                id="mobile-member-switcher"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-2.5 text-xs font-medium"
              >
                <SelectValue placeholder="Select member" />
              </SelectTrigger>
              <SelectContent>
                {switchableMembers.map((member) => (
                  <SelectItem key={member.mem_id} value={member.mem_id}>
                    {member.switcherLabel}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <nav aria-label="Workspace navigation" className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            {sidebarSectionLabel}
          </p>
          <ul className="space-y-1">
            {navItems.map((item) => {
              const Icon = NAV_ICON_MAP[item.iconKey];
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" &&
                  pathname.startsWith(`${item.href}/`));

              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "group relative flex min-h-11 min-w-11 scroll-mt-24 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-100 ease-out",
                      isActive
                        ? "bg-primary-subtle font-semibold text-primary"
                        : "font-medium text-foreground hover:bg-card/80 hover:text-foreground"
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute top-2 bottom-2 left-0 w-0.5 rounded-r bg-primary"
                      />
                    )}
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        isActive
                          ? "text-primary"
                          : "text-muted-foreground group-hover:text-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>
                    {item.badgeText && (
                      <span className="rounded bg-card px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                        {item.badgeText}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <div className="mt-auto space-y-2 border-t border-border px-3 py-4">
        {!isLiveMode && (
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                onResetWorkspace();
                onNavigate?.();
              }}
              className="min-h-11 min-w-11 w-full scroll-mt-24 justify-start gap-2.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground"
            >
              <RotateCcw className="size-4 shrink-0" aria-hidden="true" />
              <span>Reset Session Data</span>
            </Button>

            <Separator className="bg-border" />
          </>
        )}

        <nav
          aria-label="Secondary workspace links"
          className="space-y-1 pt-0.5"
        >
          <Link
            href="/sandbox"
            onClick={onNavigate}
            className="flex min-h-11 min-w-11 scroll-mt-24 items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors duration-100 hover:bg-card hover:text-foreground"
          >
            <FlaskConical
              className="size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span>Interactive Sandbox</span>
          </Link>

          <SignOutButton
            label="Sign Out"
            variant="ghost"
            onBeforeSignOut={onNavigate}
            className="w-full justify-start gap-2.5 px-3 py-2 text-muted-foreground hover:bg-card hover:text-foreground"
          />
        </nav>
      </div>
    </div>
  );
}

/**
 * Role-Adapted Production Workspace Shell wrapping `/dashboard`, `/governance`,
 * `/roster`, `/operations`, `/team`, and `/me`.
 *
 * Enforces the locked `(shell)` route matrix strictly from decoupled
 * `permission_groups`, `membership_group_scopes`, `emp_id`, and recursive
 * `emp_reports_to_emp_id`, keeping active-member selection strictly in React
 * memory while preserving `<HelpSheet />` in the exact top-right slot
 * (WCAG 3.2.6 Consistent Help).
 */
export function ProductionWorkspaceShell({
  supportUrl,
  children,
}: ProductionWorkspaceShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    authStatus,
    isLiveMode,
    liveSession,
    organization,
    emailPolicy,
    entitlements,
    employees,
    activeMember,
    switchableMembers,
    switchActiveMember,
    resetWorkspaceState,
  } = useWorkspaceState();
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [shellAnnouncement, setShellAnnouncement] = React.useState("");

  React.useEffect(() => {
    if (authStatus === "unauthenticated") {
      router.replace("/login");
    } else if (authStatus === "onboarding_owner") {
      router.replace("/setup");
    } else if (authStatus === "mfa_required") {
      router.replace("/mfa-verify");
    } else if (authStatus === "superadmin") {
      router.replace("/superadmin");
    } else if (authStatus === "preboarding") {
      router.replace("/preboarding");
    }
  }, [authStatus, router]);

  const activeEmployeeCount = React.useMemo(
    () =>
      employees.filter((emp) => emp.emp_lifecycle_status === "ACTIVE").length,
    [employees]
  );

  const navItems = React.useMemo(
    () => getAuthorizedSidebarNav(activeMember),
    [activeMember]
  );

  const routeDecision = React.useMemo(
    () => evaluateRouteAccess(activeMember, pathname),
    [activeMember, pathname]
  );

  const switcherItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const member of switchableMembers) {
      map[member.mem_id] = member.switcherLabel;
    }
    return map;
  }, [switchableMembers]);

  const hasTeamFloor = activeMember.capabilities.has("team.floor.view");
  const aalBadge = activeMember.mem_aal2_verified ? "AAL2" : "AAL1";
  const scopePillLabel = activeMember.isOwner
    ? aalBadge
    : activeMember.isGlobalScope
      ? activeMember.mem_is_dpo
        ? `Global · DPO · ${aalBadge}`
        : `Global · ${aalBadge}`
      : activeMember.isOuScopedHr
        ? `OU · ${aalBadge}`
        : hasTeamFloor
          ? `Tree Scope · ${aalBadge}`
          : `SELF + Dept · ${aalBadge}`;

  const handleSwitchMember = React.useCallback(
    (nextMemId: string) => {
      if (nextMemId === activeMember.mem_id) return;
      const target = switchableMembers.find((m) => m.mem_id === nextMemId);
      const result = switchActiveMember(nextMemId);
      if (!result.ok) {
        setShellAnnouncement(result.message);
        return;
      }

      const destination = target?.homeRoute ?? "/me";
      const destinationLabel =
        destination === "/dashboard"
          ? "Owner Overview"
          : destination === "/vault"
            ? "HR 201 Vault"
            : destination === "/team"
              ? "Team Floor"
              : "My Workspace";

      setShellAnnouncement(
        `Switched active member to ${target?.displayName ?? nextMemId} (${target?.grp_code ?? "MEMBER"} · ${target?.scopeTag ?? "Workspace"}). Navigated to ${destinationLabel}.`
      );
      router.push(destination);
    },
    [activeMember.mem_id, router, switchActiveMember, switchableMembers]
  );

  const handleResetWorkspace = React.useCallback(() => {
    resetWorkspaceState();
    setShellAnnouncement(
      "Workspace session state reset to seeded organization defaults (Elena Reyes · ORG_OWNER)."
    );
    if (pathname !== "/dashboard") {
      router.push("/dashboard");
    }
  }, [pathname, resetWorkspaceState, router]);

  if (authStatus !== "authenticated") {
    const statusTitle =
      authStatus === "loading"
        ? "Loading workspace session"
        : authStatus === "unauthenticated"
          ? "Redirecting to sign in"
          : authStatus === "onboarding_owner"
            ? "Redirecting to organization setup"
            : authStatus === "mfa_required"
              ? "Redirecting to MFA verification"
              : "Redirecting to your workspace";

    return (
      <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
        <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
          <div className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <Link
              href="/"
              aria-label="Loombrace Home"
              className="inline-flex min-h-11 min-w-11 items-center rounded-lg px-1"
            >
              <LoombraceLogo size="md" />
            </Link>
            <HelpSheet supportUrl={supportUrl} />
          </div>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          aria-busy={authStatus === "loading"}
          className="flex flex-1 items-center justify-center bg-card px-4 py-12"
        >
          <div
            role="status"
            aria-live="polite"
            className="w-full max-w-md space-y-2 rounded-xl border border-border bg-surface-subtle/50 p-6 text-center"
          >
            <h1 className="font-heading text-lg font-semibold text-foreground">
              {statusTitle}
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Verifying your authenticated session and tenant authorization
              scope before rendering workspace records.
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      <div className="sr-only" aria-live="polite" role="status">
        {shellAnnouncement}
      </div>

      {/* Single sticky workspace topbar */}
      <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
        <div className="flex min-h-16 w-full items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-6">
          {/* Topbar Left: Mobile drawer trigger + Logo + Organization tag */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Open workspace navigation menu"
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 rounded-lg border-border-strong bg-card px-2.5 lg:hidden"
                  />
                }
              >
                <Menu className="size-5 text-foreground" aria-hidden="true" />
              </SheetTrigger>

              <SheetContent
                side="left"
                className="w-72 max-w-[85vw] bg-background p-0 text-foreground sm:max-w-xs"
              >
                <SheetHeader className="border-b border-border bg-card px-4 py-4 pr-12">
                  <SheetTitle>
                    <Link
                      href={activeMember.homeRoute}
                      onClick={() => setMobileNavOpen(false)}
                      className="inline-flex min-h-11 items-center rounded-lg"
                    >
                      <LoombraceLogo size="sm" />
                    </Link>
                  </SheetTitle>
                  <SheetDescription className="text-xs text-muted-foreground">
                    {activeMember.grp_name} workspace navigation
                  </SheetDescription>
                </SheetHeader>

                <div className="flex-1 overflow-y-auto">
                  <SidebarNavigationContent
                    pathname={pathname}
                    orgName={organization.org_name}
                    activeEmployeeCount={activeEmployeeCount}
                    seatCap={entitlements.ent_seat_cap}
                    activeMember={activeMember}
                    navItems={navItems}
                    switchableMembers={switchableMembers}
                    switcherItems={switcherItems}
                    onSwitchMember={handleSwitchMember}
                    onNavigate={() => setMobileNavOpen(false)}
                    onResetWorkspace={handleResetWorkspace}
                    isLiveMode={isLiveMode}
                    showMobileMemberSwitcher
                  />
                </div>

                <SheetFooter className="border-t border-border bg-card px-4 py-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5 font-mono">
                    <ShieldCheck
                      className="size-3.5 text-brand-teal"
                      aria-hidden="true"
                    />
                    {activeMember.grp_code} · {scopePillLabel} (
                    {emailPolicy.pol_max_session_hours}h /{" "}
                    {emailPolicy.pol_idle_timeout_minutes}m)
                  </span>
                </SheetFooter>
              </SheetContent>
            </Sheet>

            <Link
              href={activeMember.homeRoute}
              aria-label={
                activeMember.homeRoute === "/dashboard"
                  ? "Loombrace Owner Workspace Overview"
                  : activeMember.homeRoute === "/vault"
                    ? "Loombrace HR 201 Vault"
                    : activeMember.homeRoute === "/team"
                      ? "Loombrace Team Floor"
                      : "Loombrace My Workspace"
              }
              className="inline-flex min-h-11 min-w-11 shrink-0 scroll-mt-24 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
            >
              <LoombraceLogo size="md" />
            </Link>

            <Separator
              orientation="vertical"
              className="hidden h-6 bg-border md:block"
            />

            <div className="hidden min-w-0 items-center gap-1.5 rounded-md border border-border bg-surface-subtle px-2.5 py-1.5 text-xs font-semibold text-foreground md:inline-flex">
              <Building2
                className="size-3.5 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span className="max-w-36 truncate xl:max-w-56">
                {organization.org_name}
              </span>
            </div>
          </div>

          {/* Topbar Right: Real Signed-In User Pill (Live) or Member Switcher + Role/AAL2 Tag + exact top-right HelpSheet */}
          <div className="flex min-w-0 shrink-0 items-center gap-2 sm:gap-2.5">
            {isLiveMode ? (
              <div
                aria-label="Signed-in workspace account"
                className="hidden items-center gap-2 rounded-lg border border-border-strong bg-surface-subtle/60 px-3 py-1.5 text-xs sm:inline-flex"
              >
                <UserCog
                  className="size-3.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="max-w-44 truncate font-semibold text-foreground">
                  {liveSession?.user.name ?? activeMember.emp_legal_full_name}
                </span>
                <span className="text-muted-foreground" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Rank {activeMember.grp_privilege_rank} ·{" "}
                  {activeMember.isGlobalScope
                    ? "ALL OUs"
                    : activeMember.primaryOuPath}
                </span>
              </div>
            ) : (
              switchableMembers.length > 0 && (
                <div className="hidden items-center gap-1.5 sm:flex">
                  <label htmlFor="workspace-member-switcher" className="sr-only">
                    Switch active workspace member
                  </label>
                  <Select
                    items={switcherItems}
                    value={activeMember.mem_id}
                    onValueChange={(value) => {
                      if (value) handleSwitchMember(value);
                    }}
                  >
                    <SelectTrigger
                      id="workspace-member-switcher"
                      aria-label="Active workspace member"
                      className="min-h-11 w-60 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground md:w-72"
                    >
                      <UserCog
                        className="size-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <SelectValue placeholder="Active member" />
                    </SelectTrigger>
                    <SelectContent align="end">
                      {switchableMembers.map((member) => (
                        <SelectItem key={member.mem_id} value={member.mem_id}>
                          {member.switcherLabel}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )
            )}

            <Badge
              variant="secondary"
              className={cn(
                "hidden items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold xl:inline-flex",
                activeMember.isGlobalScope
                  ? "border-primary/25 bg-primary-subtle text-primary"
                  : "border-brand-teal/30 bg-brand-teal-subtle text-accent-foreground"
              )}
            >
              <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {activeMember.grp_code} · {scopePillLabel}
              </span>
              <span className="text-muted-foreground" aria-hidden="true">
                |
              </span>
              <span className="tabular-nums">
                {emailPolicy.pol_max_session_hours}h /{" "}
                {emailPolicy.pol_idle_timeout_minutes}m
              </span>
            </Badge>

            {/* WCAG 3.2.6 Consistent Help in exact top-right slot */}
            <HelpSheet supportUrl={supportUrl} />
          </div>
        </div>
      </header>

      {/* Main layout grid: Mist Slate 240px Sidebar + Pure White Fluid Workspace */}
      <div className="flex flex-1 bg-card">
        <aside
          aria-label="Primary workspace sidebar"
          className="hidden lg:sticky lg:top-16 lg:flex lg:h-[calc(100vh-4rem)] lg:w-60 lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-border lg:bg-background"
        >
          <SidebarNavigationContent
            pathname={pathname}
            orgName={organization.org_name}
            activeEmployeeCount={activeEmployeeCount}
            seatCap={entitlements.ent_seat_cap}
            activeMember={activeMember}
            navItems={navItems}
            switchableMembers={switchableMembers}
            switcherItems={switcherItems}
            onSwitchMember={handleSwitchMember}
            onResetWorkspace={handleResetWorkspace}
            isLiveMode={isLiveMode}
          />
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="scroll-mt-24 min-w-0 flex-1 bg-card px-4 py-6 sm:px-6"
        >
          <div className="mx-auto w-full max-w-7xl space-y-5">
            {isLiveMode && entitlements.ent_status === "READ_ONLY_ARCHIVE" && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-status-break-border bg-status-break-bg px-4 py-3 text-xs leading-relaxed text-status-break-fg"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-block rounded bg-card/85 px-2 py-0.5 font-mono text-[11px] font-semibold">
                      READ_ONLY_ARCHIVE
                    </span>
                    <span className="font-semibold">
                      Trial window ended — workspace writes are paused
                    </span>
                  </div>
                  <p>
                    Full read access and statutory exports (Payroll DTR CSV, DOLE
                    inspection packets, ASIR declarations, and 201 document
                    downloads) remain enabled
                    {entitlements.ent_archive_purge_at_utc
                      ? ` through ${entitlements.ent_archive_purge_at_utc.slice(0, 10)}.`
                      : "."}
                  </p>
                </div>
              </div>
            )}

            {isLiveMode &&
              entitlements.ent_status === "TRIAL_ACTIVE" &&
              entitlements.ent_expires_at_utc &&
              entitlements.ent_server_now_utc && (() => {
                const expMs = Date.parse(entitlements.ent_expires_at_utc);
                const nowMs = Date.parse(entitlements.ent_server_now_utc);
                if (!Number.isFinite(expMs) || !Number.isFinite(nowMs)) {
                  return null;
                }
                const daysRemaining = Math.max(
                  0,
                  Math.ceil((expMs - nowMs) / (24 * 60 * 60 * 1000))
                );
                return (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-4 py-2.5 text-xs text-foreground"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        Active Trial · {daysRemaining}{" "}
                        {daysRemaining === 1 ? "day" : "days"} remaining
                      </span>
                      <span className="text-muted-foreground">
                        (ends {entitlements.ent_expires_at_utc.slice(0, 10)})
                      </span>
                      {entitlements.ent_trial_extended ? (
                        <Badge
                          variant="secondary"
                          className="rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 text-[11px] font-semibold text-status-working-fg"
                        >
                          +7 Bonus Unlocked
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">
                          · Add 2 staff or log 1 completed shift to unlock +7
                          bonus days
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

            {routeDecision.allowed ? (
              children
            ) : (
              <WorkspaceForbiddenGuard
                decision={routeDecision}
                activeMemberName={activeMember.emp_legal_full_name}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
