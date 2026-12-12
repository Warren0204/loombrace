"use client";

import Link from "next/link";
import { ArrowRight, GitBranch, Lock, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { WorkspaceRouteGuardDecision } from "@/lib/workspace/team-access";

export interface WorkspaceForbiddenGuardProps {
  readonly decision: Extract<
    WorkspaceRouteGuardDecision,
    { readonly allowed: false }
  >;
  readonly activeMemberName: string;
}

/**
 * Calm, WCAG 2.2 AA `403 Forbidden` route guard rendered when an active
 * member visits a `(shell)` route outside their authorized security group
 * capabilities.
 */
export function WorkspaceForbiddenGuard({
  decision,
  activeMemberName,
}: WorkspaceForbiddenGuardProps) {
  return (
    <section
      aria-labelledby="workspace-forbidden-heading"
      className="mx-auto max-w-2xl py-6 sm:py-10"
    >
      <Card className="border border-border/80 bg-card shadow-xs ring-0 [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-3 border-b border-border/60 pb-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-3 py-1 font-mono text-xs font-semibold text-status-overbreak-fg"
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              <span>403 Forbidden</span>
            </Badge>
            <Badge
              variant="outline"
              className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
            >
              {decision.code}
            </Badge>
          </div>

          <CardTitle>
            <h1
              id="workspace-forbidden-heading"
              className="font-heading text-2xl font-bold tracking-tight text-foreground"
            >
              Access Restricted for This Route
            </h1>
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed text-muted-foreground">
            {decision.message}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          <dl className="divide-y divide-border/60 rounded-xl border border-border/60 bg-surface-subtle/50 px-4 text-xs">
            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <dt className="font-medium text-muted-foreground">
                Requested Route
              </dt>
              <dd className="font-mono font-semibold text-foreground">
                {decision.route}
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <dt className="font-medium text-muted-foreground">
                Active Member &amp; Security Group
              </dt>
              <dd className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                <span>{activeMemberName}</span>
                <span className="rounded bg-brand-indigo-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo">
                  {decision.actorGroupCode} (Rank {decision.actorPrivilegeRank})
                </span>
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <dt className="flex items-center gap-1.5 font-medium text-muted-foreground">
                <GitBranch
                  className="size-3.5 text-brand-teal"
                  aria-hidden="true"
                />
                <span>Authorized Scope</span>
              </dt>
              <dd className="font-mono text-[11px] font-medium text-foreground sm:text-right">
                {decision.scopeSummary}
              </dd>
            </div>
          </dl>

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-border/60 bg-muted/40 p-4 text-xs leading-relaxed text-muted-foreground"
          >
            <Lock
              className="mt-0.5 size-4 shrink-0 text-brand-indigo"
              aria-hidden="true"
            />
            <p>
              Route access is derived strictly from{" "}
              <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                permission_groups
              </code>
              ,{" "}
              <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                membership_group_scopes
              </code>
              ,{" "}
              <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                emp_id
              </code>
              , and recursive{" "}
              <code className="rounded bg-card px-1 py-0.5 font-mono text-[11px] text-foreground">
                emp_reports_to_emp_id
              </code>{" "}
              reporting lines — never display job titles.
            </p>
          </div>
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
          <p className="text-xs text-muted-foreground">
            Return to your authorized operational workspace below.
          </p>
          <Link
            href={decision.fallbackRoute}
            className={cn(
              buttonVariants({ variant: "default" }),
              "min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
            )}
          >
            <span>{decision.fallbackLabel}</span>
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </CardFooter>
      </Card>
    </section>
  );
}
