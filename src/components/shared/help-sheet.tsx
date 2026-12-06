"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  ExternalLink,
  Keyboard,
  LifeBuoy,
  ShieldCheck,
} from "lucide-react";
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
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

export interface HelpSheetProps {
  supportUrl: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerClassName?: string;
}

function isExternalHttpUrl(href: string): boolean {
  return href.startsWith("http://") || href.startsWith("https://");
}

/**
 * Shared Consistent Help drawer rendered in the exact same top-right header
 * position across both public marketing and authenticated workspace routes
 * (WCAG 2.2 SC 3.2.6 Consistent Help).
 */
export function HelpSheet({
  supportUrl,
  open,
  onOpenChange,
  triggerClassName,
}: HelpSheetProps) {
  const [internalOpen, setInternalOpen] = React.useState(false);

  const isControlled = open !== undefined;
  const resolvedOpen = isControlled ? open : internalOpen;

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!isControlled) {
        setInternalOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [isControlled, onOpenChange]
  );

  const externalSupport = isExternalHttpUrl(supportUrl);

  return (
    <Sheet open={resolvedOpen} onOpenChange={handleOpenChange}>
      <SheetTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            className={cn(
              "min-h-11 min-w-11 gap-1.5 px-3 text-sm font-medium text-foreground hover:bg-surface-subtle",
              triggerClassName
            )}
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
            <span>Help &amp; Compliance Guide</span>
          </SheetTitle>
          <SheetDescription className="text-sm leading-relaxed text-muted-foreground">
            Consistent help available across every Loombrace page (WCAG 3.2.6).
            Jump directly to evaluation paths, compliance briefs, or keyboard
            controls.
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
                    onClick={() => handleOpenChange(false)}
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

          <section
            aria-labelledby="help-keyboard-heading"
            className="space-y-3"
          >
            <h3
              id="help-keyboard-heading"
              className="flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              <Keyboard
                className="size-4 text-brand-indigo"
                aria-hidden="true"
              />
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
              <span>Interactive Sandbox Notice</span>
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-accent-foreground">
              This interactive evaluation environment runs on synthetic Metro
              Cebu SME &amp; BPO mock records with zero real PII and strictly
              in-memory session state. Every workflow is operable via keyboard
              and single-pointer controls with zero drag-and-drop requirements.
            </p>
          </section>
        </div>

        <SheetFooter className="border-t border-border bg-surface-subtle/50 px-6 py-4">
          <Link
            href="/sandbox#guided"
            onClick={() => handleOpenChange(false)}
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
              onClick={() => handleOpenChange(false)}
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
  );
}
