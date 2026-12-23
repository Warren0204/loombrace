"use client";

import * as React from "react";
import {
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  HeartPulse,
  Laptop,
  Lock,
  ShieldAlert,
  UserCheck,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import type { TeamFloorNoticePayload } from "@/components/workspace/team/team-presence-dtr-tab";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { ItSeatReadinessStatus } from "@/lib/fixtures/workspace-team";
import { cn } from "@/lib/utils";
import {
  evaluatePemeAccessGuard,
  getReportingRelationshipByManagerId,
  isOuWithinActorScope,
} from "@/lib/workspace/team-access";

export interface TeamReadinessPemeTabProps {
  readonly onNotify: (notice: TeamFloorNoticePayload) => void;
}

const IT_SEAT_META: Record<
  ItSeatReadinessStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  READY: {
    label: "IT Seat Ready",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  PROVISIONING_REQUESTED: {
    label: "IT Provisioning Requested",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: Laptop,
  },
  PENDING_HR_HANDOFF: {
    label: "Awaiting HR Handoff",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    Icon: Clock,
  },
};

export function TeamReadinessPemeTab({ onNotify }: TeamReadinessPemeTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    orgUnits,
    employees,
    activeMember,
    onboardingReadiness,
  } = useWorkspaceState();

  const [pemeDialogOpen, setPemeDialogOpen] = React.useState(false);
  const [explainerOpen, setExplainerOpen] = React.useState(false);

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );

  // Scoped strictly by Global Preview, Assigned OU Preview, or recursive reporting tree for PEOPLE_MANAGER
  const scopedRecords = React.useMemo(() => {
    return onboardingReadiness
      .map((record) => {
        const relationship =
          activeMember.teamScopeMode === "GLOBAL_PREVIEW"
            ? ("GLOBAL" as const)
            : activeMember.teamScopeMode === "ASSIGNED_OU_PREVIEW"
              ? isOuWithinActorScope(activeMember, record.onb_ou_id, orgUnits)
                ? ("OU_SCOPE" as const)
                : ("NONE" as const)
              : getReportingRelationshipByManagerId(
                  activeMember.emp_id,
                  record.onb_reports_to_emp_id,
                  employees
                );

        return {
          record,
          relationship,
          ouName: unitById.get(record.onb_ou_id)?.ou_name ?? "Operations",
          directManagerName:
            employeeById.get(record.onb_reports_to_emp_id)
              ?.emp_legal_full_name ?? record.onb_reports_to_emp_id,
        };
      })
      .filter((entry) => entry.relationship !== "NONE");
  }, [
    activeMember,
    employeeById,
    employees,
    onboardingReadiness,
    orgUnits,
    unitById,
  ]);

  const probeTargetEmpId =
    scopedRecords[0]?.record.onb_emp_id ?? "emp-pre-001";
  const pemeProbePayload = React.useMemo(
    () => evaluatePemeAccessGuard(activeMember, probeTargetEmpId),
    [activeMember, probeTargetEmpId]
  );

  const handlePemeDialogChange = (open: boolean) => {
    setPemeDialogOpen(open);
    if (open) {
      onNotify({
        tone: "error",
        code: pemeProbePayload.errorCode,
        message: pemeProbePayload.message,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* RA 10173 Sec. 26(b) / NPC AO 2019-010 PEME Isolation Wall */}
      <div
        role="note"
        className="flex flex-col gap-4 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/35 p-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-status-overbreak-bg text-status-overbreak-fg">
            <HeartPulse className="size-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                403 PEME &amp; Health SPI Isolation Wall (RA 10173 Sec. 26(b))
              </h2>
              <Badge
                variant="secondary"
                className="gap-1 rounded-full border border-status-overbreak-border bg-card px-2 py-0.5 font-mono text-[10px] font-semibold text-status-overbreak-fg"
              >
                <Lock className="size-3" aria-hidden="true" />
                <span>doc_is_health_spi = true</span>
              </Badge>
            </div>
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
              Team Floor onboarding views expose non-SPI Day-1 operational
              readiness only. Government IDs, tax forms, and Pre-Employment
              Medical Examination (
              <code className="rounded bg-card/80 px-1 py-0.5 font-mono text-[11px] text-foreground">
                HEALTH_PEME
              </code>
              ) records are hard-blocked behind a fail-closed 403 isolation
              boundary per RA 10173 Sec. 26(b) and NPC AO 2019-010.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {explainerEnabled && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setExplainerOpen(true)}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              <BookOpenCheck
                className="size-4 text-primary"
                aria-hidden="true"
              />
              <span>Explain Rule</span>
            </Button>
          )}
          <Dialog open={pemeDialogOpen} onOpenChange={handlePemeDialogChange}>
          <DialogTrigger
            render={
              <Button
                type="button"
                variant="outline"
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
              />
            }
          >
            <Eye className="size-4" aria-hidden="true" />
            <span>Test Direct PEME Fetch (403)</span>
          </DialogTrigger>

          <DialogContent className="bg-card p-6 sm:max-w-lg">
            <DialogHeader className="pr-8">
              <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <ShieldAlert
                  className="size-4 text-status-overbreak-fg"
                  aria-hidden="true"
                />
                <span>403 Forbidden — HEALTH_PEME Isolation Verified</span>
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                Direct fetch probes against{" "}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  doc_is_health_spi = true
                </code>{" "}
                fail closed with zero clinical payloads, government IDs,
                filenames, or document identifiers leaked.
              </DialogDescription>
            </DialogHeader>

            <pre
              tabIndex={0}
              className="overflow-x-auto rounded-xl border border-border bg-surface-subtle p-4 font-mono text-[11px] leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {JSON.stringify(pemeProbePayload, null, 2)}
            </pre>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {activeMember.teamScopeMode !== "REPORTING_TREE"
                ? `Note: Even while previewing Team Floor as ${activeMember.grp_code}, this operational endpoint stays strictly non-SPI. Verified AAL2 PEME inspection is confined exclusively to /vault.`
                : "Medical clearances remain managed exclusively by AAL2-verified HR personnel holding vault.health_peme.read."}
            </p>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {/* Non-SPI Day-1 Readiness List */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold tracking-tight text-foreground">
                Non-SPI Day-1 Onboarding Readiness
              </h2>
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Incoming and probationary reporting-tree members resolved via{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                emp_reports_to_emp_id
              </code>
              . Zero government ID numbers or medical fields included.
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className="w-fit rounded-full border-border px-3 py-1 font-mono text-xs font-medium text-muted-foreground tabular-nums"
          >
            {scopedRecords.length}{" "}
            {scopedRecords.length === 1 ? "member" : "members"} in scope
          </Badge>
        </CardHeader>

        <CardContent className="p-0">
          {scopedRecords.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              No incoming or probationary onboarding records in your reporting
              tree.
            </div>
          ) : (
            <ul
              aria-label="Non-SPI team onboarding readiness records"
              className="divide-y divide-border"
            >
              {scopedRecords.map(
                ({ record, relationship, ouName, directManagerName }) => {
                  const seatMeta = IT_SEAT_META[record.onb_it_seat_readiness];
                  const SeatIcon = seatMeta.Icon;
                  const isReady = record.onb_pending_non_medical_count === 0;

                  return (
                    <li
                      key={record.onb_id}
                      className="space-y-4 px-5 py-5 sm:px-6"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-foreground">
                              {record.onb_legal_full_name}
                            </p>
                            <Badge
                              variant="secondary"
                              className="rounded-full border border-primary/25 bg-primary-subtle px-2.5 py-0.5 text-[11px] font-semibold text-primary"
                            >
                              {relationship === "DIRECT"
                                ? "Direct Report"
                                : relationship === "INDIRECT"
                                  ? "Indirect Report"
                                  : relationship === "OU_SCOPE"
                                    ? "Assigned OU"
                                    : "Global Preview"}
                            </Badge>
                            <Badge
                              variant="outline"
                              className="rounded-full border-border bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
                            >
                              {record.onb_cohort_kind === "INCOMING_PREBOARDING"
                                ? "Incoming Hire"
                                : "Probationary Active"}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {record.onb_role_label} · {ouName} · Reports to{" "}
                            <span className="font-medium text-foreground">
                              {directManagerName}
                            </span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="secondary"
                            className={cn(
                              "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              isReady
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : "border-status-break-border bg-status-break-bg text-status-break-fg"
                            )}
                          >
                            {isReady ? (
                              <CheckCircle2
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            ) : (
                              <Clock
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            )}
                            <span>
                              {isReady
                                ? "0 Pending Non-Medical"
                                : `${record.onb_pending_non_medical_count} Pending Non-Medical`}
                            </span>
                          </Badge>

                          <Badge
                            variant="secondary"
                            className={cn(
                              "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              seatMeta.badgeClass
                            )}
                          >
                            <SeatIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>{seatMeta.label}</span>
                          </Badge>
                        </div>
                      </div>

                      <Progress
                        value={record.onb_readiness_percent}
                        aria-label={`Day-1 non-SPI readiness for ${record.onb_legal_full_name}: ${record.onb_readiness_percent}% (${record.onb_completed_non_medical_items} of ${record.onb_total_non_medical_items} non-medical items complete)`}
                        className="gap-1.5 [&_[data-slot=progress-track]]:h-2"
                      >
                        <ProgressLabel className="text-xs text-muted-foreground">
                          Non-Medical Readiness:{" "}
                          {record.onb_completed_non_medical_items} of{" "}
                          {record.onb_total_non_medical_items} checklist items
                          complete
                        </ProgressLabel>
                        <ProgressValue className="font-mono text-xs font-semibold text-foreground" />
                      </Progress>

                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {record.onb_non_medical_summary}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-surface-subtle/70 px-4 py-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarClock
                            className="size-3.5 text-brand-teal"
                            aria-hidden="true"
                          />
                          <span>
                            Target Start Date:{" "}
                            <strong className="font-mono font-semibold text-foreground">
                              {record.onb_target_start_date}
                            </strong>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <UserCheck
                            className="size-3.5 text-primary"
                            aria-hidden="true"
                          />
                          <span>
                            IT Seat Ref:{" "}
                            <strong className="font-mono font-semibold text-foreground">
                              {record.onb_it_ticket_ref ?? "Pending HR Ticket"}
                            </strong>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <Lock
                            className="size-3.5 text-status-overbreak-fg"
                            aria-hidden="true"
                          />
                          <span>
                            Gov IDs &amp; PEME:{" "}
                            <strong className="font-semibold text-foreground">
                              Isolated (HR Only)
                            </strong>
                          </span>
                        </span>
                      </div>
                    </li>
                  );
                }
              )}
            </ul>
          )}
        </CardContent>
      </Card>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="VAULT_RETENTION"
          initialGuardrailCode="403_PEME_HEALTH_SPI_WALL"
          managerMode={activeMember.grp_code === "PEOPLE_MANAGER"}
        />
      )}
    </div>
  );
}
