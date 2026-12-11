"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  Clock,
  FlaskConical,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Menu,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";

export interface ProductionWorkspaceShellProps {
  supportUrl: string;
  children: React.ReactNode;
}

interface PrimaryNavItem {
  readonly href: "/dashboard" | "/governance" | "/roster" | "/setup";
  readonly label: string;
  readonly description: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV_ITEMS: readonly PrimaryNavItem[] = [
  {
    href: "/dashboard",
    label: "Overview",
    description: "KPIs & org summary",
    icon: LayoutDashboard,
  },
  {
    href: "/governance",
    label: "Org & Governance",
    description: "Units, groups & owners",
    icon: FolderTree,
  },
  {
    href: "/roster",
    label: "Staff Roster",
    description: "Directory & reporting tree",
    icon: Users,
  },
  {
    href: "/setup",
    label: "Setup Wizard",
    description: "Profile & shift defaults",
    icon: SlidersHorizontal,
  },
] as const;

interface SidebarNavigationContentProps {
  pathname: string;
  orgName: string;
  activeEmployeeCount: number;
  seatCap: number;
  onNavigate?: () => void;
  onResetWorkspace: () => void;
}

function SidebarNavigationContent({
  pathname,
  orgName,
  activeEmployeeCount,
  seatCap,
  onNavigate,
  onResetWorkspace,
}: SidebarNavigationContentProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-4 px-3 py-4">
        <div className="rounded-xl border border-border/80 bg-surface-subtle/60 px-3 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Building2
              className="size-4 shrink-0 text-brand-indigo"
              aria-hidden="true"
            />
            <span className="truncate">{orgName}</span>
          </div>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground tabular-nums">
            {activeEmployeeCount} / {seatCap} active seats
          </p>
        </div>

        <nav aria-label="Workspace navigation" className="space-y-1">
          <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            Organization
          </p>
          <ul className="space-y-1">
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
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
                      "group flex min-h-11 min-w-11 scroll-mt-24 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      isActive
                        ? "bg-brand-indigo-subtle font-semibold text-brand-indigo ring-1 ring-brand-indigo/25"
                        : "font-medium text-foreground hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        isActive
                          ? "text-brand-indigo"
                          : "text-muted-foreground group-hover:text-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {item.label}
                    </span>
                  </Link>
                </li>
              );
            })}

            {/* Upcoming Operations & Presence indicator (non-link, accessible disabled state) */}
            <li className="pt-1">
              <div
                aria-disabled="true"
                className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-dashed border-border/80 bg-muted/30 px-3 py-2 text-sm text-muted-foreground select-none"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Clock className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">
                    Operations &amp; Presence
                  </span>
                </span>
                <Badge
                  variant="secondary"
                  className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground"
                >
                  Upcoming
                </Badge>
              </div>
            </li>
          </ul>
        </nav>
      </div>

      <div className="mt-auto space-y-2 border-t border-border/60 px-3 py-4">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            onResetWorkspace();
            onNavigate?.();
          }}
          className="min-h-11 min-w-11 w-full scroll-mt-24 justify-start gap-2.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground"
        >
          <RotateCcw className="size-4 shrink-0" aria-hidden="true" />
          <span>Reset Session Data</span>
        </Button>

        <Separator className="bg-border/60" />

        <nav
          aria-label="Secondary workspace links"
          className="space-y-1 pt-0.5"
        >
          <Link
            href="/sandbox"
            onClick={onNavigate}
            className="flex min-h-11 min-w-11 scroll-mt-24 items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            <FlaskConical
              className="size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span>Interactive Sandbox</span>
          </Link>

          <Link
            href="/login"
            onClick={onNavigate}
            className="flex min-h-11 min-w-11 scroll-mt-24 items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}

/**
 * Production `ORG_OWNER` Workspace Shell wrapping `/dashboard`, `/governance`,
 * and `/roster`. Preserves a single sticky header with `<HelpSheet />` in the
 * exact top-right slot (WCAG 3.2.6 Consistent Help).
 */
export function ProductionWorkspaceShell({
  supportUrl,
  children,
}: ProductionWorkspaceShellProps) {
  const pathname = usePathname();
  const {
    organization,
    emailPolicy,
    entitlements,
    employees,
    resetWorkspaceState,
  } = useWorkspaceState();
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);
  const [shellAnnouncement, setShellAnnouncement] = React.useState("");

  const activeEmployeeCount = React.useMemo(
    () =>
      employees.filter((emp) => emp.emp_lifecycle_status === "ACTIVE").length,
    [employees]
  );

  const handleResetWorkspace = React.useCallback(() => {
    resetWorkspaceState();
    setShellAnnouncement(
      "Workspace session state reset to seeded organization defaults."
    );
  }, [resetWorkspaceState]);

  return (
    <div className="flex min-h-screen flex-1 flex-col bg-background text-foreground">
      <div className="sr-only" aria-live="polite" role="status">
        {shellAnnouncement}
      </div>

      {/* Single sticky workspace topbar */}
      <header className="sticky top-0 z-40 w-full border-b border-border/60 bg-card/95 backdrop-blur-md">
        <div className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 sm:px-6">
          {/* Topbar Left: Mobile drawer trigger + Logo + Organization pill */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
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
                className="w-72 max-w-[85vw] bg-card p-0 text-card-foreground sm:max-w-xs"
              >
                <SheetHeader className="border-b border-border/60 px-4 py-4 pr-12">
                  <SheetTitle>
                    <Link
                      href="/dashboard"
                      onClick={() => setMobileNavOpen(false)}
                      className="inline-flex min-h-11 items-center rounded-lg"
                    >
                      <LoombraceLogo size="sm" />
                    </Link>
                  </SheetTitle>
                  <SheetDescription className="text-xs text-muted-foreground">
                    Organization Owner workspace navigation
                  </SheetDescription>
                </SheetHeader>

                <div className="flex-1 overflow-y-auto">
                  <SidebarNavigationContent
                    pathname={pathname}
                    orgName={organization.org_name}
                    activeEmployeeCount={activeEmployeeCount}
                    seatCap={entitlements.ent_seat_cap}
                    onNavigate={() => setMobileNavOpen(false)}
                    onResetWorkspace={handleResetWorkspace}
                  />
                </div>

                <SheetFooter className="border-t border-border/60 bg-muted/30 px-4 py-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5 font-mono">
                    <ShieldCheck
                      className="size-3.5 text-brand-teal"
                      aria-hidden="true"
                    />
                    ORG_OWNER · AAL2 ({emailPolicy.pol_max_session_hours}h /{" "}
                    {emailPolicy.pol_idle_timeout_minutes}m)
                  </span>
                </SheetFooter>
              </SheetContent>
            </Sheet>

            <Link
              href="/dashboard"
              aria-label="Loombrace Owner Workspace Overview"
              className="inline-flex min-h-11 min-w-11 shrink-0 scroll-mt-24 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
            >
              <LoombraceLogo size="md" />
            </Link>

            <Separator
              orientation="vertical"
              className="hidden h-6 bg-border/80 sm:block"
            />

            <div className="hidden min-w-0 items-center gap-1.5 rounded-full border border-border/80 bg-surface-subtle/80 px-3 py-1.5 text-xs font-semibold text-foreground sm:inline-flex">
              <Building2
                className="size-3.5 shrink-0 text-brand-indigo"
                aria-hidden="true"
              />
              <span className="max-w-44 truncate md:max-w-64">
                {organization.org_name}
              </span>
            </div>
          </div>

          {/* Topbar Right: ORG_OWNER · AAL2 session badge + exact top-right HelpSheet */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Badge
              variant="secondary"
              className="hidden items-center gap-1.5 rounded-full border border-brand-indigo/25 bg-brand-indigo-subtle px-3 py-1 font-mono text-[11px] font-semibold text-brand-indigo sm:inline-flex"
            >
              <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
              <span>ORG_OWNER · AAL2</span>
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

      {/* Main layout grid: Desktop Sidebar + Fluid Content Area */}
      <div className="flex flex-1">
        <aside
          aria-label="Primary workspace sidebar"
          className="hidden lg:sticky lg:top-16 lg:flex lg:h-[calc(100vh-4rem)] lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-border/60 lg:bg-card"
        >
          <SidebarNavigationContent
            pathname={pathname}
            orgName={organization.org_name}
            activeEmployeeCount={activeEmployeeCount}
            seatCap={entitlements.ent_seat_cap}
            onResetWorkspace={handleResetWorkspace}
          />
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="scroll-mt-24 min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8"
        >
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
