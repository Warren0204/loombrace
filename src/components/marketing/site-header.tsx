"use client";

import * as React from "react";
import Link from "next/link";
import { LifeBuoy, Menu } from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { HelpSheet } from "@/components/shared/help-sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { PRIMARY_NAV_LINKS } from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

export interface SiteHeaderProps {
  supportUrl: string;
}

export function SiteHeader({ supportUrl }: SiteHeaderProps) {
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-card">
      <div className="mx-auto flex min-h-16 max-w-[1200px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            aria-label="Loombrace home"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center rounded-lg px-1 transition-opacity hover:opacity-90"
          >
            <LoombraceLogo size="md" />
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-1.5 lg:flex"
          >
            {PRIMARY_NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors duration-100 hover:bg-surface-subtle hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className={cn(
              buttonVariants({ variant: "ghost" }),
              "hidden min-h-11 min-w-11 rounded-lg px-3.5 text-sm font-medium text-foreground hover:bg-surface-subtle sm:inline-flex"
            )}
          >
            Sign In
          </Link>

          <Link
            href="/sandbox"
            className={cn(
              buttonVariants({ variant: "outline" }),
              "hidden min-h-11 min-w-11 rounded-lg border-border-strong bg-card px-3.5 text-sm font-medium text-foreground sm:inline-flex"
            )}
          >
            Try Live Demo
          </Link>

          <Link
            href="/signup"
            className={cn(
              buttonVariants({ variant: "default" }),
              "hidden min-h-11 min-w-11 rounded-lg px-3.5 text-sm font-semibold md:inline-flex"
            )}
          >
            Start 7+7 Free Trial
          </Link>

          {/* WCAG 3.2.6 Consistent Help: identical top-right position & label on every route */}
          <HelpSheet
            supportUrl={supportUrl}
            open={helpOpen}
            onOpenChange={setHelpOpen}
          />

          {/* Mobile & Tablet Menu */}
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card lg:hidden"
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
              <SheetHeader className="border-b border-border px-5 py-4 pr-12">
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
                    className="inline-flex min-h-11 items-center rounded-lg px-3 text-base font-medium text-foreground transition-colors duration-100 hover:bg-surface-subtle"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>

              <Separator className="bg-border" />

              <div className="flex flex-col gap-2.5 px-5 py-5">
                <Link
                  href="/signup"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 w-full justify-center rounded-lg px-4 text-sm font-semibold"
                  )}
                >
                  Start 7+7 Free Trial
                </Link>
                <Link
                  href="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full justify-center rounded-lg border-border-strong px-4 text-sm font-medium"
                  )}
                >
                  Sign In
                </Link>
                <Link
                  href="/sandbox"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    "min-h-11 min-w-11 w-full justify-center rounded-lg border-border-strong px-4 text-sm font-medium"
                  )}
                >
                  Try Live Demo
                </Link>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 min-w-11 w-full justify-center gap-2 rounded-lg text-sm font-medium"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setHelpOpen(true);
                  }}
                >
                  <LifeBuoy
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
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
