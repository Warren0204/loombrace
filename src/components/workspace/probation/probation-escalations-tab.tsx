"use client";

import * as React from "react";
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { WORKSPACE_REFERENCE_DATE_ISO } from "@/lib/fixtures/workspace-hr-ops";
import { cn } from "@/lib/utils";
import {
  buildProbationEscalationQueue,
  type ProbationEscalationJobKind,
} from "@/lib/workspace/probation-compliance";

const JOB_KIND_META: Record<
  ProbationEscalationJobKind,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  DAY_181_AUTO_REGULARIZED_RISK: {
    label: "Day-181+ AUTO_REGULARIZED_RISK",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: AlertTriangle,
  },
  DAY_150_RED_HR_ESCALATION: {
    label: "Day-150 Red HR Escalation",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: ShieldAlert,
  },
  T14_MANAGER_REMINDER: {
    label: "T-14 Manager Reminder",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: CalendarClock,
  },
};

export function ProbationEscalationsTab() {
  const {
    activeMember,
    orgUnits,
    employees,
    probationPlans,
    probationMilestones,
  } = useWorkspaceState();

  const queueItems = React.useMemo(
    () =>
      buildProbationEscalationQueue({
        plans: probationPlans,
        milestones: probationMilestones,
        employees,
        orgUnits,
        actor: activeMember,
        referenceDateIso: WORKSPACE_REFERENCE_DATE_ISO,
      }),
    [activeMember, employees, orgUnits, probationMilestones, probationPlans]
  );

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2">
                <BellRing
                  className="size-5 text-primary"
                  aria-hidden="true"
                />
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Escalation &amp; Reminder Outbox Schedule
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Deterministic preview of T-14 Manager Reminders, Day-150 Red HR
                Escalations, and Day-181+{" "}
                <code className="font-mono text-[11px] text-foreground">
                  AUTO_REGULARIZED_RISK
                </code>{" "}
                alerts mapped to{" "}
                <code className="font-mono text-[11px] text-foreground">
                  outbox_jobs
                </code>
                . All payloads strip employee names, email addresses, government
                IDs, and medical records.
              </CardDescription>
            </div>

            <Badge
              variant="secondary"
              className="w-fit shrink-0 gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 font-mono text-[11px] font-semibold text-status-working-fg"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>Zero-PII Outbox Payloads</span>
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {queueItems.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              All probation plans inside your authorized scope have finalized
              outcomes or no upcoming statutory escalations.
            </div>
          ) : (
            <ul
              aria-label="Scheduled probation escalation outbox jobs"
              className="divide-y divide-border"
            >
              {queueItems.map((item) => {
                const meta = JOB_KIND_META[item.kind];
                const Icon = meta.Icon;

                return (
                  <li key={item.obx_preview_id} className="space-y-3 p-5 sm:p-6">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              meta.badgeClass
                            )}
                          >
                            <Icon className="size-3.5" aria-hidden="true" />
                            <span>{meta.label}</span>
                          </span>
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px] font-semibold"
                          >
                            {item.obx_preview_id}
                          </Badge>
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px]"
                          >
                            Target: {item.recipient_role}
                          </Badge>
                        </div>

                        <p className="text-sm font-medium text-foreground">
                          {item.summary}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {item.emp_code} · {item.ou_name} ({item.ou_path}) ·
                          Day {item.elapsed_days} / {item.ceiling_days} · Due{" "}
                          {item.due_date_iso}
                        </p>
                      </div>

                      <Badge
                        variant="outline"
                        className="w-fit shrink-0 font-mono text-[11px] font-semibold text-foreground"
                      >
                        {item.priority}
                      </Badge>
                    </div>

                    <details className="rounded-xl border border-border bg-surface-subtle/50 p-3 text-xs">
                      <summary className="cursor-pointer font-mono text-[11px] font-semibold text-foreground select-none">
                        Inspect Zero-PII outbox_jobs JSON Payload
                      </summary>
                      <pre
                        tabIndex={0}
                        className="mt-2.5 overflow-x-auto rounded-lg bg-card p-3 font-mono text-[11px] leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {item.payload_json}
                      </pre>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
