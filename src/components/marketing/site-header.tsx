"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  ExternalLink,
  Keyboard,
  LifeBuoy,
  Menu,
  ShieldCheck,
} from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { Button, buttonVariants } from "@/components/ui/button";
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
import {
  HELP_KEYBOARD_SHORTCUTS,
  HELP_QUICK_ACTIONS,
  PRIMARY_NAV_LINKS,
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

export interface SiteHeaderProps {
  supportUrl: string;
}

function isExternalHttpUrl(href: string): boolean {
  return href.startsWith("http://") || href.startsWith("https://");
}

export function SiteHeader({ supportUrl }: SiteHeaderProps) {
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const externalSupport = isExternalHttpUrl(supportUrl);

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-background/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:px-8">
        <Link
          href="/"
          aria-label="Loombrace home"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
        >
          <LoombraceLogo size="md" />
        </Link>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-1 lg:flex"
        >
          {PRIMARY_NAV_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-11 items-center rounded-lg px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          {/* WCAG 3.2.6 Consistent Help: identical position & label on every route */}
          <Sheet open={helpOpen} onOpenChange={setHelpOpen}>
            <SheetTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 min-w-11 gap-1.5 px-3 text-sm font-medium text-foreground hover:bg-surface-subtle"
                  aria-label="Open Help and Accessibility Guide"
                />
              }
            >
              <LifeBuoy className="size-4 text-brand-teal" aria-hidden="true" />
              <span>Help</span>
            </SheetTrigger>

            <SheetContent
              side="right"
              className="w-full max-w-md overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-md"
            >
              <SheetHeader className="border-b border-border px-6 py-5">
                <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
                  <LifeBuoy className="size-5 text-brand-teal" aria-hidden="true" />
                  <span>Help &amp; Evaluation Guide</span>
                </SheetTitle>
                <SheetDescription className="text-sm leading-relaxed text-muted-foreground">
                  Consistent help available across every Loombrace page (WCAG 3.2.6).
                  Jump directly to evaluation paths, compliance briefs, or keyboard controls.
                </SheetDescription>
              </SheetHeader>

              <div className="flex flex-col gap-6 px-6 py-5">
                <section aria-labelledby="help-actions-heading" className="space-y-3">
                  <h3
                    id="help-actions-heading"
                    className="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    Quick Paths
                  </h3>
                  <ul className="space-y-2.5">
                    {HELP_QUICK_ACTIONS.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={item.href}
                          onClick={() => setHelpOpen(false)}
                          className="group block rounded-xl border border-border bg-background p-4 transition-colors hover:border-brand-indigo hover:bg-primary-subtle/40"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-foreground group-hover:text-brand-indigo">
                              {item.title}
                            </span>
                            <ArrowRight
                              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-indigo"
                              aria-hidden="true"
                            />
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {item.description}
                          </p>
                          <span className="mt-2 inline-flex text-xs font-semibold text-brand-indigo">
                            {item.actionLabel}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>

                <Separator />

                <section aria-labelledby="help-keyboard-heading" className="space-y-3">
                  <h3
                    id="help-keyboard-heading"
                    className="flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    <Keyboard className="size-4 text-brand-indigo" aria-hidden="true" />
                    <span>Keyboard &amp; Accessibility Controls</span>
                  </h3>
                  <dl className="space-y-2 rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs">
                    {HELP_KEYBOARD_SHORTCUTS.map((shortcut) => (
                      <div
                        key={shortcut.keys}
                        className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3"
                      >
                        <dt className="font-mono font-semibold text-foreground">
                          {shortcut.keys}
                        </dt>
                        <dd className="text-muted-foreground sm:text-right">
                          {shortcut.action}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>

                <section
                  aria-labelledby="help-trust-heading"
                  className="rounded-xl border border-border bg-brand-teal-subtle p-4"
                >
                  <h3
                    id="help-trust-heading"
                    className="flex items-center gap-2 text-xs font-semibold tracking-wider text-accent-foreground uppercase"
                  >
                    <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                    <span>Sprint 0 Evaluation Notice</span>
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-accent-foreground">
                    This public evaluation build runs purely on typed static fixtures with
                    zero real PII and zero database persistence. Every interactive workflow
                    is operable via keyboard and buttons with zero drag-and-drop requirements.
                  </p>
                </section>
              </div>

              <SheetFooter className="border-t border-border bg-surface-subtle/50 px-6 py-4">
                <Link
                  href="/sandbox#guided"
                  onClick={() => setHelpOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 w-full justify-center px-4 text-sm font-semibold"
                  )}
                >
                  Open Compliance &amp; Rollout Checklist
                </Link>
                {externalSupport ? (
                  <a
                    href={supportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "min-h-11 min-w-11 w-full justify-center gap-1.5 border-border-strong px-4 text-sm font-medium"
                    )}
                  >
                    <span>Support Desk</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <Link
                    href={supportUrl}
                    onClick={() => setHelpOpen(false)}
                    className={cn(
                      buttonVariants({ variant: "outline" }),
                      "min-h-11 min-w-11 w-full justify-center border-border-strong px-4 text-sm font-medium"
                    )}
                  >
                    Support &amp; Rollout Desk
                  </Link>
                )}
              </SheetFooter>
            </SheetContent>
          </Sheet>

          <Link
            href="/sandbox"
            className={cn(
              buttonVariants({ variant: "outline" }),
              "hidden min-h-11 min-w-11 border-border-strong px-4 text-sm font-medium text-foreground sm:inline-flex"
            )}
          >
            Try Live Demo
          </Link>

          <Link
            href="/sandbox#trial"
            className={cn(
              buttonVariants({ variant: "default" }),
              "hidden min-h-11 min-w-11 px-4 text-sm font-semibold md:inline-flex"
            )}
          >
            Start 7+7 Free Trial
          </Link>

          {/* Mobile & Tablet Menu */}
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="min-h-11 min-w-11 border-border-strong lg:hidden"
                  aria-label="Open navigation menu"
                />
              }
            >
              <Menu className="size-5" aria-hidden="true" />
            </SheetTrigger>

            <SheetContent
              side="right"
              className="w-full max-w-xs bg-card p-0 text-card-foreground"
            >
              <SheetHeader className="border-b border-border px-5 py-4">
                <SheetTitle className="text-left">
                  <LoombraceLogo size="sm" />
                </SheetTitle>
                <SheetDescription className="sr-only">
                  Primary site navigation and evaluation links.
                </SheetDescription>
              </SheetHeader>

              <nav
                aria-label="Mobile navigation"
                className="flex flex-col gap-1 px-4 py-4"
              >
                {PRIMARY_NAV_LINKS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className="inline-flex min-h-11 items-center rounded-lg px-3 text-base font-medium text-foreground transition-colors hover:bg-surface-subtle"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>

              <Separator />

              <div className="flex flex-col gap-2.5 px-5 py-5">
                <Link
                  href="/sandbox#trial"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 w-full justify-center px-4 text-sm font-semibold"
                  )}
                >
                  Start 7+7 Free Trial
                </Link>
                <Link
                  href="/sandbox"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full justify-center border-border-strong px-4 text-sm font-medium"
                  )}
                >
                  Try Live Demo
                </Link>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 min-w-11 w-full justify-center gap-2 text-sm font-medium"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setHelpOpen(true);
                  }}
                >
                  <LifeBuoy className="size-4 text-brand-teal" aria-hidden="true" />
                  <span>Open Help Guide</span>
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
