"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleOff,
  Clock,
  Coffee,
  Download,
  FileSearch,
  FileSpreadsheet,
  Globe,
  Lock,
  Moon,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UtensilsCrossed,
  Webhook,
  Wifi,
  XCircle,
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
import { AnomalyDigestSheet } from "@/components/workspace/ai/anomaly-digest-sheet";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import {
  useWorkspaceState,
  type PresenceTransitionAction,
} from "@/components/workspace/workspace-state-provider";
import { downloadLivePayrollCsv } from "@/lib/workspace/live-api-client";
import {
  SEC7_EXCEPTION_OPTIONS,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
import {
  formatDurationHoursMinutes,
  SETUP_SHIFT_PRESETS,
} from "@/lib/fixtures/org-setup";
import {
  SYNTHETIC_WEBHOOK_URL,
  type WebhookProvider,
  type WebhookSubscribedEvent,
  type WorkspaceAttendancePresence,
  type WorkspaceDtrException,
} from "@/lib/fixtures/workspace-operations";
import type { ShiftPromptMode } from "@/lib/fixtures/workspace-org";
import { cn } from "@/lib/utils";
import {
  evaluateWorkspaceShiftGuardrails,
  generatePayrollDtrCsv,
  validateWebhookEndpoint,
  type OperationalPresenceStatus,
} from "@/lib/workspace/operations-engine";
import {
  getAuthorizedOrgUnits,
  isOuWithinActorScope,
  resolveBreakValidatorActorGroup,
} from "@/lib/workspace/team-access";

type OperationsTab = "presence" | "guardrails" | "exceptions" | "exports";
type ExceptionFilter = "PENDING" | "RESOLVED" | "ALL";

interface OperationsNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

interface WebhookDraftState {
  readonly pol_webhook_provider: WebhookProvider;
  readonly pol_webhook_url: string;
  readonly pol_webhook_enabled: boolean;
  readonly pol_webhook_events: Readonly<Record<WebhookSubscribedEvent, boolean>>;
}

interface ShiftPolicyDraftState {
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly pol_prompt_mode: ShiftPromptMode;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
  readonly sec7Authorized: boolean;
  readonly shf_sec7_exception_reason: Sec7ExceptionCode;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const PRESENCE_STATUS_META: Record<
  OperationalPresenceStatus,
  {
    readonly label: string;
    readonly badgeClass: string;
    readonly dotClass: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  WORKING: {
    label: "Working",
    badgeClass:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    dotClass: "bg-status-working-dot",
    Icon: CheckCircle2,
  },
  ON_SHORT_BREAK: {
    label: "On Short Break",
    badgeClass:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    dotClass: "bg-status-break-dot",
    Icon: Coffee,
  },
  ON_MEAL_BREAK: {
    label: "On Meal Break",
    badgeClass:
      "border-status-meal-border bg-status-meal-bg text-status-meal-fg",
    dotClass: "bg-status-meal-dot",
    Icon: UtensilsCrossed,
  },
  OVERBREAK: {
    label: "Overbreak",
    badgeClass:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    dotClass: "bg-status-overbreak-dot",
    Icon: AlertTriangle,
  },
  OFF_SHIFT: {
    label: "Off Shift",
    badgeClass: "border-border bg-surface-subtle text-muted-foreground",
    dotClass: "bg-muted-foreground",
    Icon: CircleOff,
  },
};

const SEC7_SELECT_ITEMS: Record<Sec7ExceptionCode, string> = {
  NONE: SEC7_EXCEPTION_OPTIONS.NONE.label,
  NON_MANUAL_WORK: SEC7_EXCEPTION_OPTIONS.NON_MANUAL_WORK.label,
  CONTINUOUS_16H_OPS: SEC7_EXCEPTION_OPTIONS.CONTINUOUS_16H_OPS.label,
  URGENT_EMERGENCY_WORK: SEC7_EXCEPTION_OPTIONS.URGENT_EMERGENCY_WORK.label,
  PERISHABLE_GOODS: SEC7_EXCEPTION_OPTIONS.PERISHABLE_GOODS.label,
};

const WEBHOOK_EVENT_META: readonly {
  readonly eventType: WebhookSubscribedEvent;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    eventType: "BREAK_STARTED",
    label: "Break & Meal Started",
    description: "Emit when staff start a paid short break or duty-free meal.",
  },
  {
    eventType: "BACK_TO_WORK",
    label: "Back to Work",
    description: "Emit when staff return to active floor coverage.",
  },
  {
    eventType: "OVERBREAK_ALERT",
    label: "Overbreak Coaching Alert",
    description:
      "Emit supervisor floor alert when break duration exceeds policy threshold.",
  },
] as const;

function formatPresenceStatusText(record: WorkspaceAttendancePresence): string {
  if (record.att_presence_status === "ON_SHORT_BREAK") {
    return record.att_expected_return_local
      ? `On ${record.brk_planned_mins ?? 15}m Break · Back ${record.att_expected_return_local}`
      : "On Short Break";
  }
  if (record.att_presence_status === "ON_MEAL_BREAK") {
    return record.att_expected_return_local
      ? `On ${record.brk_planned_mins ?? 60}m Meal · Back ${record.att_expected_return_local}`
      : "On Meal Break";
  }
  if (record.att_presence_status === "OVERBREAK") {
    return record.att_overbreak_mins > 0
      ? `Overbreak (+${record.att_overbreak_mins}m)${record.att_expected_return_local ? ` · Due ${record.att_expected_return_local}` : ""}`
      : "Overbreak";
  }
  return PRESENCE_STATUS_META[record.att_presence_status].label;
}

function formatUtcShort(iso: string): string {
  return iso.replace("T", " ").replace("Z", " UTC").slice(0, 23);
}

function FeedbackBanner({ notice }: { notice: OperationsNotice | null }) {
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
              <span className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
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

export function OperationsPanel() {
  const {
    isLiveMode,
    liveSession,
    refreshWorkspaceState,
    organization,
    aiEnabledScopes,
    shiftPolicy,
    entitlements,
    orgUnits,
    memberships,
    employees,
    actorMemId,
    activeMember,
    presenceRecords,
    realtimeMode,
    realtimeChannels,
    webhookConfig,
    outboxJobs,
    dtrExceptions,
    payPeriods,
    dtrSummaryRows,
    updateShiftPolicy,
    authorizeOuShortenedMeal,
    simulatePresenceTransition,
    toggleRealtimeMode,
    updateWebhookConfig,
    dispatchTestWebhook,
    resolveDtrException,
  } = useWorkspaceState();

  const [activeTab, setActiveTab] = React.useState<OperationsTab>("presence");
  const [notice, setNotice] = React.useState<OperationsNotice | null>(null);
  const [explainerState, setExplainerState] = React.useState<{
    readonly open: boolean;
    readonly domain: "ATTENDANCE_BREAK" | "ACCESS_RBAC";
    readonly code: string;
  }>({
    open: false,
    domain: "ATTENDANCE_BREAK",
    code: "ART85_MEAL_FLOOR_60M",
  });

  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const [digestOpen, setDigestOpen] = React.useState(false);
  const anomalyDigestEnabled =
    isLiveMode &&
    (liveSession?.role.baseAccessLevel === "ORG_OWNER" ||
      liveSession?.role.baseAccessLevel === "PEOPLE_ADMIN") &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("ANOMALY_DIGEST");

  // Tab 1: Presence filters & Webhook draft (null tracks live context — zero useEffect sync)
  const [presenceOuFilter, setPresenceOuFilter] = React.useState<string>("ALL");
  const [webhookDraft, setWebhookDraft] =
    React.useState<WebhookDraftState | null>(null);
  const [expandedOutboxId, setExpandedOutboxId] = React.useState<string | null>(
    () => outboxJobs[0]?.obx_id ?? null
  );

  // Tab 2: Shift & Break Guardrail draft (null tracks live context shiftPolicy)
  const [shiftDraft, setShiftDraft] =
    React.useState<ShiftPolicyDraftState | null>(null);

  // Tab 2: Assigned-OU Sec. 7 Shortened Meal Authorization draft (usable by Scoped HRBP & Global HR/Owner)
  const [ouSec7TargetEmpId, setOuSec7TargetEmpId] = React.useState<string>("");
  const [ouSec7MealDurationMins, setOuSec7MealDurationMins] =
    React.useState<number>(30);
  const [ouSec7MealOffsetMins, setOuSec7MealOffsetMins] =
    React.useState<number>(240);
  const [ouSec7Reason, setOuSec7Reason] =
    React.useState<Sec7ExceptionCode>("NON_MANUAL_WORK");

  // Tab 3: DTR Exceptions filter, per-item audit notes & inline guard errors
  const [exceptionFilter, setExceptionFilter] =
    React.useState<ExceptionFilter>("PENDING");
  const [exceptionNotes, setExceptionNotes] = React.useState<
    Record<string, string>
  >({});
  const [inlineExceptionAlert, setInlineExceptionAlert] = React.useState<{
    readonly excId: string;
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  // Tab 4: Payroll CSV filters
  const [selectedPeriodId, setSelectedPeriodId] = React.useState<string>(
    () => payPeriods[0]?.pol_period_id ?? ""
  );
  const [exportOuFilter, setExportOuFilter] = React.useState<string>("ALL");

  // Derived lookups
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const membershipById = React.useMemo(
    () => new Map(memberships.map((mem) => [mem.mem_id, mem])),
    [memberships]
  );
  const presenceByEmpId = React.useMemo(
    () => new Map(presenceRecords.map((rec) => [rec.att_emp_id, rec])),
    [presenceRecords]
  );

  const actorMembership = membershipById.get(actorMemId);
  const actorEmployee = actorMembership
    ? employeeById.get(actorMembership.mem_emp_id)
    : undefined;

  const canManageGlobalOps = activeMember.capabilities.has(
    "operations.policy.manage"
  );
  const authorizedOrgUnits = React.useMemo(
    () => getAuthorizedOrgUnits(activeMember, orgUnits),
    [activeMember, orgUnits]
  );

  // Derived OU filter selections (safe even if an OU is archived or persona switches)
  const resolvedPresenceOuFilter =
    presenceOuFilter === "ALL" ||
    authorizedOrgUnits.some((u) => u.ou_id === presenceOuFilter)
      ? presenceOuFilter
      : "ALL";

  const resolvedExportOuFilter =
    exportOuFilter === "ALL" ||
    authorizedOrgUnits.some((u) => u.ou_id === exportOuFilter)
      ? exportOuFilter
      : "ALL";

  const resolvedPeriodId = payPeriods.some(
    (p) => p.pol_period_id === selectedPeriodId
  )
    ? selectedPeriodId
    : (payPeriods[0]?.pol_period_id ?? "");

  const ouFilterItems = React.useMemo(() => {
    const map: Record<string, string> = {
      ALL: activeMember.isGlobalScope
        ? "All Organization Units"
        : `All Authorized Units (${activeMember.primaryOuPath})`,
    };
    for (const unit of authorizedOrgUnits) {
      map[unit.ou_id] = unit.ou_name;
    }
    return map;
  }, [activeMember.isGlobalScope, activeMember.primaryOuPath, authorizedOrgUnits]);

  const payPeriodItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const period of payPeriods) {
      map[period.pol_period_id] = period.pol_period_label;
    }
    return map;
  }, [payPeriods]);

  // Tab 1 derived presence rows synced with live OU-scoped active employees
  const activeEmployees = React.useMemo(
    () =>
      employees.filter(
        (emp) =>
          emp.emp_lifecycle_status === "ACTIVE" &&
          isOuWithinActorScope(activeMember, emp.emp_ou_id, orgUnits)
      ),
    [activeMember, employees, orgUnits]
  );

  const trackedOuEmployees = React.useMemo(
    () => activeEmployees.filter((emp) => emp.is_attendance_tracked),
    [activeEmployees]
  );

  const resolvedOuSec7EmpId = trackedOuEmployees.some(
    (emp) => emp.emp_id === ouSec7TargetEmpId
  )
    ? ouSec7TargetEmpId
    : (trackedOuEmployees[0]?.emp_id ?? "");

  const ouSec7EmployeeItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of trackedOuEmployees) {
      const ouName = unitById.get(emp.emp_ou_id)?.ou_name ?? emp.emp_ou_id;
      map[emp.emp_id] =
        `${emp.emp_legal_full_name} (${emp.emp_code} · ${ouName})`;
    }
    return map;
  }, [trackedOuEmployees, unitById]);

  const scopedActiveEmployees = React.useMemo(
    () =>
      activeEmployees.filter(
        (emp) =>
          resolvedPresenceOuFilter === "ALL" ||
          emp.emp_ou_id === resolvedPresenceOuFilter
      ),
    [activeEmployees, resolvedPresenceOuFilter]
  );

  const trackedPresenceRows = React.useMemo(() => {
    return scopedActiveEmployees
      .filter((emp) => emp.is_attendance_tracked)
      .map((emp) => {
        const existing = presenceByEmpId.get(emp.emp_id);
        const record: WorkspaceAttendancePresence = existing ?? {
          att_id: `att-virtual-${emp.emp_id}`,
          att_org_id: organization.org_id,
          att_emp_id: emp.emp_id,
          shf_id: "shf-default",
          shf_label: `${shiftPolicy.shf_name} (${shiftPolicy.shf_start_local}–${shiftPolicy.shf_end_local})`,
          att_shift_date: "2026-12-12",
          att_iana_timezone: organization.org_default_timezone,
          att_presence_status: "OFF_SHIFT",
          att_expected_return_local: null,
          att_overbreak_mins: 0,
          brk_active_id: null,
          brk_type: null,
          brk_planned_mins: null,
          att_last_updated_utc: "2026-12-12T00:00:00Z",
        };
        return {
          employee: emp,
          record,
          ouName: unitById.get(emp.emp_ou_id)?.ou_name ?? "Headquarters",
        };
      });
  }, [
    organization.org_default_timezone,
    organization.org_id,
    presenceByEmpId,
    scopedActiveEmployees,
    shiftPolicy.shf_end_local,
    shiftPolicy.shf_name,
    shiftPolicy.shf_start_local,
    unitById,
  ]);

  const exemptActiveEmployees = React.useMemo(
    () => scopedActiveEmployees.filter((emp) => !emp.is_attendance_tracked),
    [scopedActiveEmployees]
  );

  const presenceCounts = React.useMemo(() => {
    let working = 0;
    let onBreakOrMeal = 0;
    let overbreak = 0;
    for (const row of trackedPresenceRows) {
      if (row.record.att_presence_status === "WORKING") {
        working += 1;
      } else if (
        row.record.att_presence_status === "ON_SHORT_BREAK" ||
        row.record.att_presence_status === "ON_MEAL_BREAK"
      ) {
        onBreakOrMeal += 1;
      } else if (row.record.att_presence_status === "OVERBREAK") {
        overbreak += 1;
      }
    }
    return {
      working,
      onBreakOrMeal,
      overbreak,
      exempt: exemptActiveEmployees.length,
    };
  }, [exemptActiveEmployees.length, trackedPresenceRows]);

  // Tab 1 derived webhook draft
  const draftWebhookProvider =
    webhookDraft?.pol_webhook_provider ?? webhookConfig.pol_webhook_provider;
  const draftWebhookUrl =
    webhookDraft?.pol_webhook_url ?? webhookConfig.pol_webhook_url;
  const draftWebhookEnabled =
    webhookDraft?.pol_webhook_enabled ?? webhookConfig.pol_webhook_enabled;
  const draftWebhookEvents =
    webhookDraft?.pol_webhook_events ?? webhookConfig.pol_webhook_events;

  const webhookUrlValidation = React.useMemo(
    () => validateWebhookEndpoint(draftWebhookUrl),
    [draftWebhookUrl]
  );

  const patchWebhookDraft = React.useCallback(
    (patch: Partial<WebhookDraftState>) => {
      setWebhookDraft((prev) => ({
        pol_webhook_provider:
          prev?.pol_webhook_provider ?? webhookConfig.pol_webhook_provider,
        pol_webhook_url: prev?.pol_webhook_url ?? webhookConfig.pol_webhook_url,
        pol_webhook_enabled:
          prev?.pol_webhook_enabled ?? webhookConfig.pol_webhook_enabled,
        pol_webhook_events:
          prev?.pol_webhook_events ?? webhookConfig.pol_webhook_events,
        ...patch,
      }));
    },
    [webhookConfig]
  );

  // Tab 2 derived shift policy draft + live guardrail evaluation
  const effectiveShiftDraft: ShiftPolicyDraftState = React.useMemo(
    () =>
      shiftDraft ?? {
        shf_name: shiftPolicy.shf_name,
        shf_start_local: shiftPolicy.shf_start_local,
        shf_end_local: shiftPolicy.shf_end_local,
        pol_prompt_mode: shiftPolicy.pol_prompt_mode,
        shf_meal_duration_mins: shiftPolicy.shf_meal_duration_mins,
        shf_meal_start_offset_mins: shiftPolicy.shf_meal_start_offset_mins,
        shf_short_break_duration_mins:
          shiftPolicy.shf_short_break_duration_mins,
        sec7Authorized: shiftPolicy.shf_sec7_exception_reason !== "NONE",
        shf_sec7_exception_reason: shiftPolicy.shf_sec7_exception_reason,
      },
    [shiftDraft, shiftPolicy]
  );

  const patchShiftDraft = React.useCallback(
    (patch: Partial<ShiftPolicyDraftState>) => {
      setShiftDraft((prev) => ({
        ...(prev ?? {
          shf_name: shiftPolicy.shf_name,
          shf_start_local: shiftPolicy.shf_start_local,
          shf_end_local: shiftPolicy.shf_end_local,
          pol_prompt_mode: shiftPolicy.pol_prompt_mode,
          shf_meal_duration_mins: shiftPolicy.shf_meal_duration_mins,
          shf_meal_start_offset_mins: shiftPolicy.shf_meal_start_offset_mins,
          shf_short_break_duration_mins:
            shiftPolicy.shf_short_break_duration_mins,
          sec7Authorized: shiftPolicy.shf_sec7_exception_reason !== "NONE",
          shf_sec7_exception_reason: shiftPolicy.shf_sec7_exception_reason,
        }),
        ...patch,
      }));
    },
    [shiftPolicy]
  );

  const shiftEvaluation = React.useMemo(
    () =>
      evaluateWorkspaceShiftGuardrails({
        shiftStartLocal: effectiveShiftDraft.shf_start_local,
        shiftEndLocal: effectiveShiftDraft.shf_end_local,
        ianaTimezone: organization.org_default_timezone,
        mealDurationMins: effectiveShiftDraft.shf_meal_duration_mins,
        mealStartOffsetMins: effectiveShiftDraft.shf_meal_start_offset_mins,
        shortBreakDurationMins:
          effectiveShiftDraft.shf_short_break_duration_mins,
        sec7Authorized: effectiveShiftDraft.sec7Authorized,
        sec7ExceptionReason: effectiveShiftDraft.shf_sec7_exception_reason,
        actorGroup: resolveBreakValidatorActorGroup(activeMember),
      }),
    [activeMember, effectiveShiftDraft, organization.org_default_timezone]
  );

  // Tab 3 derived OU-scoped exceptions counts & filtered list
  const scopedDtrExceptions = React.useMemo(
    () =>
      dtrExceptions.filter((exc) =>
        isOuWithinActorScope(activeMember, exc.exc_ou_id, orgUnits)
      ),
    [activeMember, dtrExceptions, orgUnits]
  );

  const pendingExceptionsCount = React.useMemo(
    () =>
      scopedDtrExceptions.filter((exc) => exc.exc_status === "PENDING").length,
    [scopedDtrExceptions]
  );
  const resolvedExceptionsCount =
    scopedDtrExceptions.length - pendingExceptionsCount;

  const filteredExceptions = React.useMemo(() => {
    return scopedDtrExceptions.filter((exc) => {
      if (exceptionFilter === "PENDING") return exc.exc_status === "PENDING";
      if (exceptionFilter === "RESOLVED") return exc.exc_status !== "PENDING";
      return true;
    });
  }, [exceptionFilter, scopedDtrExceptions]);

  // Tab 4 derived OU-scoped payroll rows & totals
  const filteredExportRows = React.useMemo(() => {
    return dtrSummaryRows.filter((row) => {
      if (!isOuWithinActorScope(activeMember, row.att_ou_id, orgUnits)) {
        return false;
      }
      if (row.pol_period_id !== resolvedPeriodId) return false;
      if (
        resolvedExportOuFilter !== "ALL" &&
        row.att_ou_id !== resolvedExportOuFilter
      ) {
        return false;
      }
      return true;
    });
  }, [
    activeMember,
    dtrSummaryRows,
    orgUnits,
    resolvedExportOuFilter,
    resolvedPeriodId,
  ]);

  const exportTotals = React.useMemo(() => {
    let regularHours = 0;
    let nsdMinutes = 0;
    let paidShortBreakMins = 0;
    let overbreakMins = 0;

    for (const row of filteredExportRows) {
      regularHours += row.regular_hours;
      nsdMinutes += row.nsd_minutes_22_06;
      paidShortBreakMins += row.paid_short_break_mins_non_deductible;
      overbreakMins += row.overbreak_mins;
    }

    return {
      regularHours: Math.round(regularHours * 100) / 100,
      nsdMinutes,
      nsdHours: Math.round((nsdMinutes / 60) * 100) / 100,
      paidShortBreakMins,
      overbreakMins,
    };
  }, [filteredExportRows]);

  // Action Handlers
  const handleToggleRealtime = () => {
    const result = toggleRealtimeMode();
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handlePresenceAction = async (
    empId: string,
    action: PresenceTransitionAction
  ) => {
    const result = await simulatePresenceTransition(empId, action);
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSaveWebhookPolicy = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const result = await updateWebhookConfig({
      pol_webhook_provider: draftWebhookProvider,
      pol_webhook_url: draftWebhookUrl,
      pol_webhook_enabled: draftWebhookEnabled,
      pol_webhook_events: draftWebhookEvents,
    });
    if (result.ok) {
      setWebhookDraft(null);
    }
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleDispatchTestWebhook = async () => {
    const result = await dispatchTestWebhook({
      pol_webhook_url: draftWebhookUrl,
      pol_webhook_provider: draftWebhookProvider,
    });
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleSaveShiftPolicy = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const result = await updateShiftPolicy({
      shf_name: effectiveShiftDraft.shf_name,
      shf_start_local: effectiveShiftDraft.shf_start_local,
      shf_end_local: effectiveShiftDraft.shf_end_local,
      pol_prompt_mode: effectiveShiftDraft.pol_prompt_mode,
      shf_meal_duration_mins: effectiveShiftDraft.shf_meal_duration_mins,
      shf_meal_start_offset_mins:
        effectiveShiftDraft.shf_meal_start_offset_mins,
      shf_short_break_duration_mins:
        effectiveShiftDraft.shf_short_break_duration_mins,
      sec7Authorized: effectiveShiftDraft.sec7Authorized,
      shf_sec7_exception_reason: effectiveShiftDraft.shf_sec7_exception_reason,
    });

    if (result.ok) {
      setShiftDraft(null);
    }

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleAuthorizeOuSec7 = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!resolvedOuSec7EmpId) return;
    const result = await authorizeOuShortenedMeal({
      empId: resolvedOuSec7EmpId,
      mealDurationMins: ouSec7MealDurationMins,
      mealStartOffsetMins: ouSec7MealOffsetMins,
      sec7ExceptionReason: ouSec7Reason,
    });
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleTestOutOfOuSec7Probe = async () => {
    const outOfOuEmployee =
      employees.find(
        (emp) =>
          emp.emp_lifecycle_status === "ACTIVE" &&
          !isOuWithinActorScope(activeMember, emp.emp_ou_id, orgUnits)
      ) ?? employees[0];
    if (!outOfOuEmployee) return;
    const result = await authorizeOuShortenedMeal({
      empId: outOfOuEmployee.emp_id,
      mealDurationMins: 30,
      mealStartOffsetMins: 240,
      sec7ExceptionReason: "NON_MANUAL_WORK",
    });
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleResolveException = async (
    exc: WorkspaceDtrException,
    decision: "APPROVED" | "REJECTED"
  ) => {
    const result = await resolveDtrException({
      excId: exc.exc_id,
      decision,
      resolutionNote: exceptionNotes[exc.exc_id] ?? "",
    });

    if (!result.ok) {
      setInlineExceptionAlert({
        excId: exc.exc_id,
        code: result.code,
        message: result.message,
      });
    } else if (inlineExceptionAlert?.excId === exc.exc_id) {
      setInlineExceptionAlert(null);
    }

    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleDownloadPayrollCsv = async () => {
    if (isLiveMode) {
      const selectedPeriod = payPeriods.find(
        (p) => p.pol_period_id === resolvedPeriodId
      );
      const res = await downloadLivePayrollCsv({
        periodStart: selectedPeriod?.pol_period_start,
        periodEnd: selectedPeriod?.pol_period_end,
      });
      if (res.ok) {
        await refreshWorkspaceState();
        setNotice({ tone: "success", message: res.message });
      } else {
        setNotice({
          tone: "error",
          code: res.code,
          message: res.message,
        });
      }
      return;
    }

    if (filteredExportRows.length === 0) {
      setNotice({
        tone: "error",
        code: "CSV_NO_ROWS",
        message:
          "No payroll DTR rows match the current pay period and organization unit filter.",
      });
      return;
    }

    const csvContent = generatePayrollDtrCsv(filteredExportRows);
    const filename = `loombrace-dtr-${resolvedPeriodId}.csv`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);

    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);

    const activePeriodLabel =
      payPeriodItems[resolvedPeriodId] ?? resolvedPeriodId;

    setNotice({
      tone: "success",
      message: `Downloaded ${filename} (${filteredExportRows.length} payroll-ready DTR ${filteredExportRows.length === 1 ? "row" : "rows"} for ${activePeriodLabel}; formula injection sanitization applied).`,
    });
  };

  const isShortenedMealRange =
    effectiveShiftDraft.shf_meal_duration_mins >= 20 &&
    effectiveShiftDraft.shf_meal_duration_mins <= 59;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <Badge
            variant="secondary"
            className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary"
          >
            <Clock className="size-3.5" aria-hidden="true" />
            <span>Operations &amp; Presence</span>
          </Badge>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Operational Floor Controls &amp; Payroll DTR Exports
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Monitor live team breaks and SPI-stripped chat webhooks, tune Labor
            Code Art. 85/86 shift guardrails, review DTR correction requests, and
            export payroll-ready NSD timesheets.
          </p>
        </div>

        {anomalyDigestEnabled && (
          <Button
            type="button"
            variant="outline"
            onClick={() => setDigestOpen(true)}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
          >
            <FileSearch className="size-4 text-primary" aria-hidden="true" />
            <span>Run Attendance Anomaly Digest</span>
          </Button>
        )}
      </div>

      {/* Scoped HRBP Operations Boundary Banner */}
      {activeMember.isOuScopedHr && (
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
              Assigned OU Operations Scope ({activeMember.primaryOuPath} + child
              units):
            </strong>{" "}
            Presence cards, DTR exceptions, payroll CSV exports, and Sec. 7
            shortened meal authorizations are filtered strictly to your assigned
            units. Global tenant shift policy and outbound chat webhooks remain
            read-only (
            <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              403_GLOBAL_POLICY_READ_ONLY
            </code>
            ).
          </p>
        </div>
      )}

      {/* Global Live Status Announcement Region */}
      <FeedbackBanner notice={notice} />

      {/* Accessible 4-Tab Layout (>= 44px touch targets) */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (
            value === "presence" ||
            value === "guardrails" ||
            value === "exceptions" ||
            value === "exports"
          ) {
            setActiveTab(value);
          }
        }}
        className="space-y-6"
      >
        <TabsList className="grid h-auto w-full grid-cols-1 gap-1.5 rounded-xl bg-muted p-1.5 sm:grid-cols-2 xl:grid-cols-4">
          <TabsTrigger
            value="presence"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <Activity className="size-4" aria-hidden="true" />
            <span>Live Presence &amp; Webhooks</span>
          </TabsTrigger>
          <TabsTrigger
            value="guardrails"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            <span>Shift &amp; Break Guardrails</span>
          </TabsTrigger>
          <TabsTrigger
            value="exceptions"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <ShieldAlert className="size-4" aria-hidden="true" />
            <span>DTR Exceptions ({pendingExceptionsCount})</span>
          </TabsTrigger>
          <TabsTrigger
            value="exports"
            className="min-h-11 scroll-mt-24 gap-2 rounded-lg px-3.5 text-xs font-semibold sm:text-sm"
          >
            <FileSpreadsheet className="size-4" aria-hidden="true" />
            <span>Payroll DTR / NSD CSV</span>
          </TabsTrigger>
        </TabsList>

        {/* =================================================================== */}
        {/* TAB 1: LIVE BREAK PRESENCE & CHAT WEBHOOKS                          */}
        {/* =================================================================== */}
        <TabsContent value="presence" className="space-y-6">
          {/* Top Status Bar: OU Filter, Connection Mode Toggle & Live KPIs */}
          <Card className="border border-border bg-card [--card-spacing:--spacing(5)]">
            <CardContent className="space-y-5">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="w-full space-y-1.5 lg:max-w-xs">
                  <label
                    htmlFor="presence-ou-filter"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Filter by Organization Unit
                  </label>
                  <Select
                    items={ouFilterItems}
                    value={resolvedPresenceOuFilter}
                    onValueChange={(value) => {
                      if (value) setPresenceOuFilter(value);
                    }}
                  >
                    <SelectTrigger
                      id="presence-ou-filter"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm"
                    >
                      <SelectValue placeholder="All Organization Units" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">{ouFilterItems.ALL}</SelectItem>
                      {authorizedOrgUnits.map((unit) => (
                        <SelectItem key={unit.ou_id} value={unit.ou_id}>
                          {unit.ou_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold",
                      realtimeMode === "ABLY_WSS"
                        ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                        : "border-status-break-border bg-status-break-bg text-status-break-fg"
                    )}
                  >
                    {realtimeMode === "ABLY_WSS" ? (
                      <Wifi className="size-3.5" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {realtimeMode === "ABLY_WSS"
                        ? "Realtime: Ably WSS"
                        : "30s DB Polling Fallback"}
                      {realtimeChannels.length > 0
                        ? ` · ${realtimeChannels.length} OU ${realtimeChannels.length === 1 ? "channel" : "channels"}`
                        : ""}
                    </span>
                  </Badge>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleToggleRealtime}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    <span>
                      Switch to{" "}
                      {realtimeMode === "ABLY_WSS"
                        ? "30s DB Polling"
                        : "Ably WSS"}
                    </span>
                  </Button>
                </div>
              </div>

              {/* 4 Live Presence KPI Tiles */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-status-working-border bg-status-working-bg/60 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-status-working-fg">
                    <span>Working</span>
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  </div>
                  <p className="mt-1 font-heading text-2xl font-bold text-status-working-fg tabular-nums">
                    {presenceCounts.working}
                  </p>
                </div>

                <div className="rounded-xl border border-status-break-border bg-status-break-bg/60 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-status-break-fg">
                    <span>On Break / Meal</span>
                    <Coffee className="size-4 shrink-0" aria-hidden="true" />
                  </div>
                  <p className="mt-1 font-heading text-2xl font-bold text-status-break-fg tabular-nums">
                    {presenceCounts.onBreakOrMeal}
                  </p>
                </div>

                <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/60 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-status-overbreak-fg">
                    <span>Overbreak</span>
                    <AlertTriangle
                      className="size-4 shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="mt-1 font-heading text-2xl font-bold text-status-overbreak-fg tabular-nums">
                    {presenceCounts.overbreak}
                  </p>
                </div>

                <div className="rounded-xl border border-border bg-surface-subtle/70 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                    <span>Exempt from Tracking</span>
                    <UserCheck className="size-4 shrink-0" aria-hidden="true" />
                  </div>
                  <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
                    {presenceCounts.exempt}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Presence Grid */}
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="border-b border-border">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <CardTitle>
                    <h2 className="font-heading text-lg font-semibold text-foreground">
                      Live Break Presence Board
                    </h2>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    Keyboard-accessible floor presence controls. Status changes
                    update counts immediately and enqueue SPI-stripped outbound
                    chat events when enabled.
                  </CardDescription>
                </div>
                <Badge
                  variant="outline"
                  className="w-fit rounded-lg border-border px-2.5 py-1 font-mono text-xs text-muted-foreground tabular-nums"
                >
                  {trackedPresenceRows.length} tracked{" "}
                  {trackedPresenceRows.length === 1 ? "employee" : "employees"}
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-2">
              {trackedPresenceRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                  No attendance-tracked active employees are assigned to the
                  selected organization unit.
                </div>
              ) : (
                <ul
                  aria-label="Tracked employee live presence"
                  className="grid grid-cols-1 gap-4 lg:grid-cols-2"
                >
                  {trackedPresenceRows.map(({ employee, record, ouName }) => {
                    const statusMeta =
                      PRESENCE_STATUS_META[record.att_presence_status];
                    const StatusIcon = statusMeta.Icon;

                    return (
                      <li
                        key={employee.emp_id}
                        className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-4 shadow-2xs"
                      >
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-semibold text-foreground">
                                {employee.emp_legal_full_name}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <span className="font-mono">
                                  {employee.emp_code}
                                </span>
                                <span aria-hidden="true">·</span>
                                <Badge
                                  variant="outline"
                                  className="rounded-md border-border px-1.5 py-0 text-[11px] font-medium text-foreground"
                                >
                                  {ouName}
                                </Badge>
                              </div>
                            </div>

                            <Badge
                              variant="secondary"
                              className={cn(
                                "gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                                statusMeta.badgeClass
                              )}
                            >
                              <StatusIcon
                                className="size-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span>{formatPresenceStatusText(record)}</span>
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-subtle/60 px-3 py-2 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                              <Clock
                                className="size-3.5 text-primary"
                                aria-hidden="true"
                              />
                              <span>{record.att_shift_date}</span>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{record.shf_label}</span>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-mono text-brand-teal">
                              <Globe className="size-3" aria-hidden="true" />
                              <span>{record.att_iana_timezone}</span>
                            </span>
                          </div>
                        </div>

                        {/* Accessible Simulation Controls (>= 44x44px, zero drag-and-drop) */}
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handlePresenceAction(
                                employee.emp_id,
                                "START_SHORT_BREAK"
                              )
                            }
                            aria-label={`Start ${shiftPolicy.shf_short_break_duration_mins}m Break for ${employee.emp_legal_full_name}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                          >
                            <Coffee className="size-3.5" aria-hidden="true" />
                            <span>
                              Start {shiftPolicy.shf_short_break_duration_mins}m
                              Break
                            </span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handlePresenceAction(
                                employee.emp_id,
                                "START_MEAL_BREAK"
                              )
                            }
                            aria-label={`Start ${shiftPolicy.shf_meal_duration_mins}m Meal for ${employee.emp_legal_full_name}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-2.5 text-xs font-semibold text-foreground"
                          >
                            <UtensilsCrossed
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>
                              Start {shiftPolicy.shf_meal_duration_mins}m Meal
                            </span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handlePresenceAction(
                                employee.emp_id,
                                "BACK_TO_WORK"
                              )
                            }
                            aria-label={`Mark ${employee.emp_legal_full_name} Back to Work`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-working-border bg-status-working-bg/50 px-2.5 text-xs font-semibold text-status-working-fg hover:bg-status-working-bg"
                          >
                            <Play className="size-3.5" aria-hidden="true" />
                            <span>Back to Work</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handlePresenceAction(
                                employee.emp_id,
                                "FLAG_OVERBREAK"
                              )
                            }
                            aria-label={`Flag Overbreak for ${employee.emp_legal_full_name}`}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/50 px-2.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                          >
                            <AlertTriangle
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>Flag Overbreak</span>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Attendance-Exempt Executive Indicator */}
              {exemptActiveEmployees.length > 0 && (
                <div className="rounded-xl border border-border bg-surface-subtle/50 p-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <UserCheck
                      className="size-4 shrink-0 text-brand-teal"
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-foreground">
                      Exempt from Attendance Tracking (
                      {exemptActiveEmployees.length}):
                    </span>
                    {exemptActiveEmployees.map((emp) => (
                      <Badge
                        key={emp.emp_id}
                        variant="outline"
                        className="rounded-md border-border bg-card px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        {emp.emp_legal_full_name} ({emp.emp_code}) ·{" "}
                        {unitById.get(emp.emp_ou_id)?.ou_name ?? "Executive"}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Outbound Chat Webhook Card (Gated Strictly via organization_entitlements) */}
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="border-b border-border">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <CardTitle className="flex items-center gap-2">
                    <Webhook
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    <h2 className="font-heading text-lg font-semibold text-foreground">
                      Outbound Chat Webhooks &amp; Outbox Dispatch Log
                    </h2>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    Stream SPI-stripped operational presence alerts to Microsoft
                    Teams or Slack over verified HTTPS endpoints. Personal
                    emails, government IDs, PEME records, and salary fields are
                    excluded from all payloads.
                  </CardDescription>
                </div>
                <Badge
                  variant="secondary"
                  className={cn(
                    "w-fit gap-1.5 rounded-full px-3 py-1 font-mono text-xs font-semibold",
                    entitlements.ent_can_use_webhooks
                      ? "bg-brand-teal-subtle text-accent-foreground"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  <span>
                    {entitlements.ent_can_use_webhooks
                      ? "Entitlement Active"
                      : "Entitlement Locked"}
                  </span>
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="space-y-6 pt-2">
              {!canManageGlobalOps && (
                <div
                  role="note"
                  className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/40 p-3.5 text-xs leading-relaxed text-status-break-fg"
                >
                  <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <p>
                    <strong className="font-semibold">
                      Read-Only for Scoped HRBP (403_GLOBAL_POLICY_READ_ONLY):
                    </strong>{" "}
                    Tenant-wide webhook configuration requires{" "}
                    <code>operations.policy.manage</code> (Global{" "}
                    <code>PEOPLE_ADMIN</code> or <code>ORG_OWNER</code>).
                    Submitting changes or test dispatches returns HTTP 403.
                  </p>
                </div>
              )}

              {!entitlements.ent_can_use_webhooks ? (
                <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs text-muted-foreground">
                  <Lock
                    className="mt-0.5 size-4 shrink-0 text-foreground"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">
                      Outbound chat webhooks are disabled in organization
                      entitlements.
                    </p>
                    <p>
                      Enable the{" "}
                      <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px]">
                        ent_can_use_webhooks
                      </code>{" "}
                      entitlement on your organization record to configure MS
                      Teams or Slack delivery.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                  {/* Webhook Policy Form */}
                  <form
                    onSubmit={handleSaveWebhookPolicy}
                    noValidate
                    className="space-y-4 xl:col-span-6"
                  >
                    <fieldset className="space-y-2">
                      <legend className="text-xs font-semibold text-foreground">
                        Chat Relay Provider
                      </legend>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { code: "MS_TEAMS", label: "Microsoft Teams" },
                            { code: "SLACK", label: "Slack" },
                          ] as const
                        ).map((provider) => {
                          const active = draftWebhookProvider === provider.code;
                          return (
                            <Button
                              key={provider.code}
                              type="button"
                              variant={active ? "default" : "outline"}
                              aria-pressed={active}
                              onClick={() =>
                                patchWebhookDraft({
                                  pol_webhook_provider: provider.code,
                                })
                              }
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg text-xs font-semibold"
                            >
                              {provider.label}
                            </Button>
                          );
                        })}
                      </div>
                    </fieldset>

                    <label
                      htmlFor="webhook-enabled-toggle"
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface-subtle/50 px-3 py-2 text-xs"
                    >
                      <Checkbox
                        id="webhook-enabled-toggle"
                        checked={draftWebhookEnabled}
                        onCheckedChange={(checked) =>
                          patchWebhookDraft({
                            pol_webhook_enabled: Boolean(checked),
                          })
                        }
                      />
                      <span className="font-medium text-foreground">
                        Enable automatic presence webhook delivery via{" "}
                        <code className="font-mono">outbox_jobs</code>
                      </span>
                    </label>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="webhook-endpoint-url"
                        className="block text-xs font-semibold text-foreground"
                      >
                        HTTPS Webhook Endpoint URL
                      </label>
                      <input
                        id="webhook-endpoint-url"
                        type="url"
                        value={draftWebhookUrl}
                        onChange={(event) =>
                          patchWebhookDraft({
                            pol_webhook_url: event.target.value,
                          })
                        }
                        placeholder={SYNTHETIC_WEBHOOK_URL}
                        aria-invalid={!webhookUrlValidation.ok}
                        aria-describedby="webhook-url-feedback"
                        className={cn(INPUT_CLASS, "font-mono text-xs")}
                      />
                      <p
                        id="webhook-url-feedback"
                        className={cn(
                          "flex items-center gap-1.5 text-xs font-medium",
                          webhookUrlValidation.ok
                            ? "text-status-working-fg"
                            : "text-status-overbreak-fg"
                        )}
                      >
                        {webhookUrlValidation.ok ? (
                          <CheckCircle2
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>{webhookUrlValidation.message}</span>
                      </p>
                    </div>

                    <fieldset className="space-y-2">
                      <legend className="text-xs font-semibold text-foreground">
                        Subscribed Presence Events
                      </legend>
                      <div className="space-y-1.5 rounded-xl border border-border bg-surface-subtle/40 p-2.5">
                        {WEBHOOK_EVENT_META.map((ev) => {
                          const checkboxId = `webhook-ev-${ev.eventType.toLowerCase()}`;
                          return (
                            <label
                              key={ev.eventType}
                              htmlFor={checkboxId}
                              className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 text-xs transition-colors hover:bg-card"
                            >
                              <Checkbox
                                id={checkboxId}
                                checked={draftWebhookEvents[ev.eventType]}
                                onCheckedChange={(checked) =>
                                  patchWebhookDraft({
                                    pol_webhook_events: {
                                      ...draftWebhookEvents,
                                      [ev.eventType]: Boolean(checked),
                                    },
                                  })
                                }
                                className="mt-0.5"
                              />
                              <span className="min-w-0 flex-1 space-y-0.5">
                                <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                                  <span>{ev.label}</span>
                                  <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                                    {ev.eventType}
                                  </code>
                                </span>
                                <span className="block text-[11px] text-muted-foreground">
                                  {ev.description}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <Button
                        type="submit"
                        className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                      >
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        <span>Save Webhook Policy</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleDispatchTestWebhook}
                        className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                      >
                        <Send className="size-4" aria-hidden="true" />
                        <span>Dispatch Test Webhook</span>
                      </Button>
                    </div>
                  </form>

                  {/* Recent outbox_jobs Dispatch Log */}
                  <div className="space-y-3 xl:col-span-6">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Bell
                          className="size-4 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>
                          Recent <code className="font-mono">outbox_jobs</code>{" "}
                          Dispatch Log
                        </span>
                      </h3>
                      <Badge
                        variant="outline"
                        className="rounded-md font-mono text-[11px] text-muted-foreground tabular-nums"
                      >
                        {outboxJobs.length}{" "}
                        {outboxJobs.length === 1 ? "event" : "events"}
                      </Badge>
                    </div>

                    <ul
                      aria-label="Recent outbound webhook dispatch log"
                      className="max-h-[28rem] space-y-2.5 overflow-y-auto pr-1"
                    >
                      {outboxJobs.map((job) => {
                        const isExpanded = expandedOutboxId === job.obx_id;
                        const panelId = `outbox-payload-${job.obx_id}`;

                        return (
                          <li
                            key={job.obx_id}
                            className="rounded-xl border border-border bg-surface-subtle/40 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                    {job.obx_id}
                                  </code>
                                  <Badge
                                    variant="secondary"
                                    className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
                                  >
                                    {job.obx_event_type}
                                  </Badge>
                                  <Badge
                                    variant="secondary"
                                    className="rounded-md border border-status-working-border bg-status-working-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                                  >
                                    {job.obx_status}
                                  </Badge>
                                </div>
                                <p className="break-all font-mono text-[11px] text-muted-foreground">
                                  {job.obx_provider === "MS_TEAMS"
                                    ? "MS Teams"
                                    : "Slack"}{" "}
                                  · {job.obx_endpoint_host} ·{" "}
                                  {formatUtcShort(job.obx_created_at)}
                                </p>
                              </div>

                              <Button
                                type="button"
                                variant="ghost"
                                aria-expanded={isExpanded}
                                aria-controls={panelId}
                                onClick={() =>
                                  setExpandedOutboxId(
                                    isExpanded ? null : job.obx_id
                                  )
                                }
                                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1 rounded-lg px-2.5 text-xs font-semibold text-foreground"
                              >
                                <span>
                                  {isExpanded ? "Hide JSON" : "Inspect Payload"}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp
                                    className="size-4"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <ChevronDown
                                    className="size-4"
                                    aria-hidden="true"
                                  />
                                )}
                              </Button>
                            </div>

                            {isExpanded && (
                              <div id={panelId} className="mt-3 space-y-2">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-brand-teal">
                                  <ShieldCheck
                                    className="size-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    SPI-Stripped Operational DTO (Zero PII, Zero
                                    Emails, Zero Gov IDs)
                                  </span>
                                </div>
                                <pre
                                  tabIndex={0}
                                  className="overflow-x-auto rounded-lg border border-border bg-card p-3 font-mono text-[11px] leading-relaxed text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                >
                                  {job.obx_payload_json}
                                </pre>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 2: SHIFT & LEGAL BREAK GUARDRAILS                               */}
        {/* =================================================================== */}
        <TabsContent value="guardrails" className="space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Policy Editor Form */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)] xl:col-span-7">
              <CardHeader className="border-b border-border">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <CardTitle>
                      <h2 className="font-heading text-lg font-semibold text-foreground">
                        Tenant Shift &amp; Statutory Break Policy
                      </h2>
                    </CardTitle>
                    <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                      Validated live against Labor Code Art. 85 (meal floor &amp;
                      5th-hour ceiling), Art. 86 (22:00–06:00 NSD), and IRR Book III
                      Rule I Sec. 7. Saving syncs directly with your Overview KPIs.
                    </CardDescription>
                  </div>
                  {explainerEnabled && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setExplainerState({
                          open: true,
                          domain: "ATTENDANCE_BREAK",
                          code: "ART85_MEAL_FLOOR_60M",
                        })
                      }
                      className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                    >
                      <BookOpenCheck
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      <span>Explain Guardrail</span>
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent className="pt-2">
                {!canManageGlobalOps && (
                  <div
                    role="note"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg/40 p-3.5 text-xs leading-relaxed text-status-break-fg"
                  >
                    <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>
                      <strong className="font-semibold">
                        Global Tenant Shift Policy Locked Read-Only
                        (403_GLOBAL_POLICY_READ_ONLY):
                      </strong>{" "}
                      Scoped HRBPs cannot alter tenant-wide shift defaults. Use
                      the <strong>Assigned-OU Sec. 7 Shortened Meal</strong>{" "}
                      control below for in-scope unit authorizations.
                    </p>
                  </div>
                )}

                <form
                  onSubmit={handleSaveShiftPolicy}
                  noValidate
                  className="space-y-5"
                >
                  {/* Quick Shift Presets */}
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-foreground">
                      Quick Shift Presets
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {SETUP_SHIFT_PRESETS.map((preset) => {
                        const isSelected =
                          effectiveShiftDraft.shf_start_local ===
                            preset.shf_start_local &&
                          effectiveShiftDraft.shf_end_local ===
                            preset.shf_end_local;
                        return (
                          <Button
                            key={preset.shf_preset_id}
                            type="button"
                            variant={isSelected ? "default" : "outline"}
                            onClick={() =>
                              patchShiftDraft({
                                shf_name: preset.shf_name,
                                shf_start_local: preset.shf_start_local,
                                shf_end_local: preset.shf_end_local,
                                shf_meal_duration_mins:
                                  preset.shf_meal_duration_mins,
                                shf_meal_start_offset_mins:
                                  preset.shf_meal_start_offset_mins,
                                shf_short_break_duration_mins:
                                  preset.shf_short_break_duration_mins,
                                sec7Authorized: false,
                                shf_sec7_exception_reason: "NONE",
                              })
                            }
                            className="min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start gap-0.5 rounded-lg px-3 py-2 text-left"
                          >
                            <span className="text-xs font-semibold">
                              {preset.shf_label}
                            </span>
                            <span
                              className={cn(
                                "text-[11px] font-normal",
                                isSelected
                                  ? "text-primary-foreground/85"
                                  : "text-muted-foreground"
                              )}
                            >
                              {preset.shf_window_hint}
                            </span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Shift Name & Times */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5 sm:col-span-2">
                      <label
                        htmlFor="ops-shift-name"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Shift Template Name
                      </label>
                      <input
                        id="ops-shift-name"
                        type="text"
                        value={effectiveShiftDraft.shf_name}
                        onChange={(event) =>
                          patchShiftDraft({ shf_name: event.target.value })
                        }
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-shift-start"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Shift Start ({organization.org_default_timezone})
                      </label>
                      <input
                        id="ops-shift-start"
                        type="time"
                        value={effectiveShiftDraft.shf_start_local}
                        onChange={(event) =>
                          patchShiftDraft({
                            shf_start_local: event.target.value,
                          })
                        }
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-shift-end"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Shift End ({organization.org_default_timezone})
                      </label>
                      <input
                        id="ops-shift-end"
                        type="time"
                        value={effectiveShiftDraft.shf_end_local}
                        onChange={(event) =>
                          patchShiftDraft({ shf_end_local: event.target.value })
                        }
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                    </div>
                  </div>

                  {/* Prompt Mode Selector (GUIDED vs STRICT) */}
                  <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-foreground">
                      Floor Break Prompt Mode
                    </legend>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(
                        [
                          {
                            mode: "GUIDED",
                            title: "Guided Mode",
                            desc: "Proactive return reminders & supervisor overbreak notifications without blocking clock-out.",
                          },
                          {
                            mode: "STRICT",
                            title: "Strict Mode",
                            desc: "Requires documented exception reason when break return or meal window deviates from policy.",
                          },
                        ] as const
                      ).map((option) => {
                        const selected =
                          effectiveShiftDraft.pol_prompt_mode === option.mode;
                        return (
                          <button
                            key={option.mode}
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              patchShiftDraft({ pol_prompt_mode: option.mode })
                            }
                            className={cn(
                              "min-h-11 scroll-mt-24 rounded-xl border p-3.5 text-left transition-colors",
                              selected
                                ? "border-primary bg-primary-subtle/60 ring-1 ring-primary/30"
                                : "border-border bg-card hover:bg-surface-subtle/60"
                            )}
                          >
                            <span className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
                              <span>{option.title}</span>
                              <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[10px] text-primary">
                                {option.mode}
                              </code>
                            </span>
                            <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">
                              {option.desc}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  {/* Break Durations & Offsets */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-meal-duration"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Duration (mins)
                      </label>
                      <input
                        id="ops-meal-duration"
                        type="number"
                        min={5}
                        max={120}
                        value={effectiveShiftDraft.shf_meal_duration_mins}
                        onChange={(event) =>
                          patchShiftDraft({
                            shf_meal_duration_mins: Number.parseInt(
                              event.target.value || "0",
                              10
                            ),
                          })
                        }
                        aria-invalid={!shiftEvaluation.mealValidation.allowed}
                        aria-describedby="ops-guardrail-readout"
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        60m unpaid standard; 20–59m requires Sec. 7 paid lock.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-meal-offset"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Meal Start Offset (mins)
                      </label>
                      <input
                        id="ops-meal-offset"
                        type="number"
                        min={60}
                        max={420}
                        value={effectiveShiftDraft.shf_meal_start_offset_mins}
                        onChange={(event) =>
                          patchShiftDraft({
                            shf_meal_start_offset_mins: Number.parseInt(
                              event.target.value || "0",
                              10
                            ),
                          })
                        }
                        aria-invalid={
                          effectiveShiftDraft.shf_meal_start_offset_mins > 300
                        }
                        aria-describedby="ops-guardrail-readout"
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Hard ceiling: &le; 300m (5th work hour).
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-short-break"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Short Paid Break (5–20m)
                      </label>
                      <input
                        id="ops-short-break"
                        type="number"
                        min={1}
                        max={30}
                        value={
                          effectiveShiftDraft.shf_short_break_duration_mins
                        }
                        onChange={(event) =>
                          patchShiftDraft({
                            shf_short_break_duration_mins: Number.parseInt(
                              event.target.value || "0",
                              10
                            ),
                          })
                        }
                        aria-invalid={
                          !shiftEvaluation.shortBreakValidation.allowed
                        }
                        aria-describedby="ops-guardrail-readout"
                        className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                      />
                      <p className="flex items-center gap-1 text-[11px] font-medium text-brand-teal">
                        <Lock className="size-3 shrink-0" aria-hidden="true" />
                        <span>Locked paid (IRR Sec. 7)</span>
                      </p>
                    </div>
                  </div>

                  {/* HR Sec. 7 Shortened Meal Authorization */}
                  <div
                    className={cn(
                      "space-y-3 rounded-xl border p-4",
                      isShortenedMealRange
                        ? "border-primary/40 bg-primary-subtle/40"
                        : "border-border bg-surface-subtle/40"
                    )}
                  >
                    <label
                      htmlFor="ops-sec7-toggle"
                      className="flex min-h-11 cursor-pointer items-start gap-3 text-xs"
                    >
                      <Checkbox
                        id="ops-sec7-toggle"
                        checked={effectiveShiftDraft.sec7Authorized}
                        onCheckedChange={(checked) => {
                          const enabled = Boolean(checked);
                          patchShiftDraft({
                            sec7Authorized: enabled,
                            shf_sec7_exception_reason: enabled
                              ? effectiveShiftDraft.shf_sec7_exception_reason ===
                                "NONE"
                                ? "NON_MANUAL_WORK"
                                : effectiveShiftDraft.shf_sec7_exception_reason
                              : "NONE",
                          });
                        }}
                        className="mt-0.5"
                      />
                      <span className="space-y-0.5">
                        <span className="block font-semibold text-foreground">
                          HR Sec. 7 Shortened Meal Authorization (20–59m)
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          Required for shortened meal periods between 20 and 59
                          minutes. Automatically forces compensable paid status
                          (isPaid = true).
                        </span>
                      </span>
                    </label>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="ops-sec7-reason"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Statutory Sec. 7 Exception Ground
                      </label>
                      <Select
                        items={SEC7_SELECT_ITEMS}
                        value={effectiveShiftDraft.shf_sec7_exception_reason}
                        disabled={!effectiveShiftDraft.sec7Authorized}
                        onValueChange={(value) => {
                          if (value) {
                            patchShiftDraft({
                              shf_sec7_exception_reason:
                                value as Sec7ExceptionCode,
                            });
                          }
                        }}
                      >
                        <SelectTrigger
                          id="ops-sec7-reason"
                          className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs sm:text-sm"
                        >
                          <SelectValue placeholder="Select statutory ground" />
                        </SelectTrigger>
                        <SelectContent>
                          {(
                            Object.keys(
                              SEC7_EXCEPTION_OPTIONS
                            ) as Sec7ExceptionCode[]
                          ).map((code) => (
                            <SelectItem key={code} value={code}>
                              {SEC7_EXCEPTION_OPTIONS[code].label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                  >
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    <span>Save Active Shift Policy</span>
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Live Compliance Readout */}
            <Card className="border border-border bg-card [--card-spacing:--spacing(6)] xl:col-span-5">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center justify-between gap-2">
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    Live Statutory Compliance Readout
                  </h2>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1.5 rounded-full border px-2.5 py-1 font-mono text-xs font-semibold",
                      shiftEvaluation.allowed
                        ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                        : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    )}
                  >
                    {shiftEvaluation.allowed ? (
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    ) : (
                      <XCircle className="size-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {shiftEvaluation.allowed
                        ? "PASS (200)"
                        : `BLOCKED (${!shiftEvaluation.mealValidation.allowed ? shiftEvaluation.mealValidation.httpStatus : shiftEvaluation.shortBreakValidation.httpStatus})`}
                    </span>
                  </Badge>
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  Deterministic Labor Code Art. 85/86 &amp; IRR Book III Rule I
                  Sec. 7 evaluation.
                </CardDescription>
              </CardHeader>

              <CardContent
                id="ops-guardrail-readout"
                aria-live="polite"
                className="space-y-4 pt-2"
              >
                {/* Meal Policy Result */}
                <div
                  className={cn(
                    "space-y-2 rounded-xl border p-4 text-xs",
                    shiftEvaluation.mealValidation.allowed
                      ? "border-status-working-border bg-status-working-bg/50 text-status-working-fg"
                      : "border-status-overbreak-border bg-status-overbreak-bg/70 text-status-overbreak-fg"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      Meal Period Evaluation
                    </span>
                    <code className="rounded bg-card/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                      {shiftEvaluation.mealValidation.code}
                    </code>
                  </div>
                  <p className="leading-relaxed">
                    {shiftEvaluation.mealValidation.summary}
                  </p>
                  <p className="text-[11px] font-medium opacity-90">
                    Citation: {shiftEvaluation.mealValidation.statutoryCitation}
                  </p>
                </div>

                {/* Short Paid Break Result */}
                <div
                  className={cn(
                    "space-y-2 rounded-xl border p-4 text-xs",
                    shiftEvaluation.shortBreakValidation.allowed
                      ? "border-brand-teal/30 bg-brand-teal-subtle/60 text-accent-foreground"
                      : "border-status-overbreak-border bg-status-overbreak-bg/70 text-status-overbreak-fg"
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      Short Rest Break Evaluation
                    </span>
                    <code className="rounded bg-card/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                      {shiftEvaluation.shortBreakValidation.code}
                    </code>
                  </div>
                  <p className="leading-relaxed">
                    {shiftEvaluation.shortBreakValidation.summary}
                  </p>
                  <p className="text-[11px] font-medium opacity-90">
                    Citation:{" "}
                    {shiftEvaluation.shortBreakValidation.statutoryCitation}
                  </p>
                </div>

                <Separator className="bg-border/60" />

                {/* Art. 86 Night Shift Differential Readout */}
                <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Moon
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      <span>Labor Code Art. 86 NSD Overlap (22:00–06:00)</span>
                    </span>
                    <Badge
                      variant="outline"
                      className="rounded-md font-mono text-[11px]"
                    >
                      {shiftEvaluation.nsd.ianaTimezone}
                    </Badge>
                  </div>

                  <dl className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-card p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Shift Window
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                        {shiftEvaluation.nsd.shiftWindowLocal}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-card p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Net Compensable Time
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                        {formatDurationHoursMinutes(
                          shiftEvaluation.netCompensableMins
                        )}{" "}
                        ({shiftEvaluation.netCompensableMins}m)
                      </dd>
                    </div>
                    <div className="rounded-lg bg-card p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Gross NSD Overlap
                      </dt>
                      <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                        {shiftEvaluation.nsd.grossNsdOverlapMins}m (
                        {shiftEvaluation.nsd.grossNsdOverlapHours}h)
                      </dd>
                    </div>
                    <div className="rounded-lg bg-card p-2.5">
                      <dt className="text-[11px] text-muted-foreground">
                        Net Payable NSD
                      </dt>
                      <dd className="mt-0.5 font-mono font-bold text-brand-teal tabular-nums">
                        {shiftEvaluation.nsd.netPayableNsdMins}m (
                        {Math.round(
                          (shiftEvaluation.nsd.netPayableNsdMins / 60) * 100
                        ) / 100}
                        h)
                      </dd>
                    </div>
                  </dl>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Assigned-OU Sec. 7 Shortened Meal Authorization (Scoped HRBP + Global HR + Owner) */}
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="flex flex-col gap-3 border-b border-border sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle>
                  <h2 className="font-heading text-base font-semibold text-foreground">
                    Assigned-OU Sec. 7 Shortened Meal Authorization (20–59m Paid)
                  </h2>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Authorize an individual IRR Book III Rule I Sec. 7 shortened
                  paid meal period for tracked staff inside your authorized OU
                  scope (
                  <code className="font-mono">
                    {activeMember.isGlobalScope
                      ? "/"
                      : activeMember.primaryOuPath}
                  </code>
                  ). Validates live through{" "}
                  <code className="font-mono">validateShiftBreakPolicy()</code>{" "}
                  and locks <code className="font-mono">meal_is_paid = true</code>.
                </CardDescription>
              </div>
              {activeMember.isOuScopedHr && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleTestOutOfOuSec7Probe}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                >
                  <ShieldAlert className="size-4" aria-hidden="true" />
                  <span>Test Out-of-OU Sec. 7 Override (403)</span>
                </Button>
              )}
            </CardHeader>

            <CardContent className="pt-2">
              {trackedOuEmployees.length === 0 ? (
                <p className="py-4 text-xs text-muted-foreground">
                  No attendance-tracked employees are currently assigned inside
                  your authorized organization units.
                </p>
              ) : (
                <form
                  onSubmit={handleAuthorizeOuSec7}
                  noValidate
                  className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end"
                >
                  <div className="space-y-1.5 md:col-span-4">
                    <label
                      htmlFor="ou-sec7-employee"
                      className="block text-xs font-semibold text-foreground"
                    >
                      In-Scope Tracked Employee
                    </label>
                    <Select
                      items={ouSec7EmployeeItems}
                      value={resolvedOuSec7EmpId}
                      onValueChange={(value) => {
                        if (value) setOuSec7TargetEmpId(value);
                      }}
                    >
                      <SelectTrigger
                        id="ou-sec7-employee"
                        className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.entries(ouSec7EmployeeItems).map(
                          ([id, label]) => (
                            <SelectItem key={id} value={id}>
                              {label}
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5 md:col-span-2">
                    <label
                      htmlFor="ou-sec7-meal-mins"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Meal (20–59m)
                    </label>
                    <input
                      id="ou-sec7-meal-mins"
                      type="number"
                      min={10}
                      max={59}
                      value={ouSec7MealDurationMins}
                      onChange={(event) =>
                        setOuSec7MealDurationMins(
                          Number.parseInt(event.target.value || "0", 10)
                        )
                      }
                      className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                    />
                  </div>

                  <div className="space-y-1.5 md:col-span-2">
                    <label
                      htmlFor="ou-sec7-meal-offset"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Offset (&le;300m)
                    </label>
                    <input
                      id="ou-sec7-meal-offset"
                      type="number"
                      min={60}
                      max={360}
                      value={ouSec7MealOffsetMins}
                      onChange={(event) =>
                        setOuSec7MealOffsetMins(
                          Number.parseInt(event.target.value || "0", 10)
                        )
                      }
                      className={cn(INPUT_CLASS, "font-mono tabular-nums")}
                    />
                  </div>

                  <div className="space-y-1.5 md:col-span-4">
                    <label
                      htmlFor="ou-sec7-ground"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Statutory Sec. 7 Ground
                    </label>
                    <Select
                      items={SEC7_SELECT_ITEMS}
                      value={ouSec7Reason}
                      onValueChange={(value) => {
                        if (value) setOuSec7Reason(value as Sec7ExceptionCode);
                      }}
                    >
                      <SelectTrigger
                        id="ou-sec7-ground"
                        className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(
                          Object.keys(
                            SEC7_EXCEPTION_OPTIONS
                          ) as Sec7ExceptionCode[]
                        ).map((code) => (
                          <SelectItem key={code} value={code}>
                            {SEC7_EXCEPTION_OPTIONS[code].label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="md:col-span-12">
                    <Button
                      type="submit"
                      className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      <span>Authorize Paid Sec. 7 Shortened Meal</span>
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 3: DTR EXCEPTIONS & CORRECTION QUEUE                            */}
        {/* =================================================================== */}
        <TabsContent value="exceptions" className="space-y-5">
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="flex flex-col gap-4 border-b border-border lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <CardTitle>
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    DTR Exceptions &amp; Correction Queue
                  </h2>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Review missed clock-outs, overbreak variances, and late meal
                  entries. Active reviewer:{" "}
                  <strong className="font-semibold text-foreground">
                    {actorEmployee?.emp_legal_full_name ?? actorMemId} (
                    {actorMemId})
                  </strong>
                  . Anti-Self-Approval blocks approving or rejecting your own
                  submission.
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {explainerEnabled && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setExplainerState({
                        open: true,
                        domain: "ACCESS_RBAC",
                        code: "403_SELF_APPROVAL_BLOCKED",
                      })
                    }
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <BookOpenCheck
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Explain Guardrail</span>
                  </Button>
                )}
                <div
                  role="group"
                  aria-label="Filter DTR exceptions by status"
                  className="flex flex-wrap gap-2"
                >
                {(
                  [
                    {
                      status: "PENDING",
                      label: `Pending (${pendingExceptionsCount})`,
                    },
                    {
                      status: "RESOLVED",
                      label: `Resolved (${resolvedExceptionsCount})`,
                    },
                    {
                      status: "ALL",
                      label: `All (${scopedDtrExceptions.length})`,
                    },
                  ] as const
                ).map((filterOpt) => (
                  <Button
                    key={filterOpt.status}
                    type="button"
                    variant={
                      exceptionFilter === filterOpt.status
                        ? "default"
                        : "outline"
                    }
                    aria-pressed={exceptionFilter === filterOpt.status}
                    onClick={() => setExceptionFilter(filterOpt.status)}
                    className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold"
                  >
                    {filterOpt.label}
                  </Button>
                ))}
              </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-2">
              {filteredExceptions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                  No DTR exceptions match the selected filter.
                </div>
              ) : (
                <ul
                  aria-label="DTR exception queue"
                  className="space-y-4"
                >
                  {filteredExceptions.map((exc) => {
                    const emp = employeeById.get(exc.exc_emp_id);
                    const unit = unitById.get(exc.exc_ou_id);
                    const isSelfSubmitted = exc.exc_mem_id === actorMemId;
                    const noteInputId = `exc-audit-note-${exc.exc_id}`;
                    const inlineAlert =
                      inlineExceptionAlert?.excId === exc.exc_id
                        ? inlineExceptionAlert
                        : null;
                    const resolverMem = exc.exc_resolved_by_mem_id
                      ? membershipById.get(exc.exc_resolved_by_mem_id)
                      : undefined;
                    const resolverEmp = resolverMem
                      ? employeeById.get(resolverMem.mem_emp_id)
                      : undefined;

                    return (
                      <li
                        key={exc.exc_id}
                        className={cn(
                          "space-y-4 rounded-xl border p-4",
                          isSelfSubmitted && exc.exc_status === "PENDING"
                            ? "border-status-break-border bg-status-break-bg/25"
                            : "border-border bg-card"
                        )}
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
                                {exc.exc_id}
                              </code>
                              <span className="text-sm font-semibold text-foreground">
                                {emp?.emp_legal_full_name ?? exc.exc_emp_id}
                              </span>
                              <span className="font-mono text-xs text-muted-foreground">
                                ({emp?.emp_code ?? exc.exc_emp_id})
                              </span>
                              <Badge
                                variant="outline"
                                className="rounded-md border-border px-2 py-0.5 text-[11px]"
                              >
                                {unit?.ou_name ?? exc.exc_ou_id}
                              </Badge>
                              {isSelfSubmitted && (
                                <Badge
                                  variant="secondary"
                                  className="gap-1 rounded-md border border-status-break-border bg-status-break-bg px-2 py-0.5 text-[11px] font-semibold text-status-break-fg"
                                >
                                  <ShieldAlert
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  <span>Self-Submitted ({actorMemId})</span>
                                </Badge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-mono text-foreground">
                                Shift Date: {exc.att_shift_date}
                              </span>
                              <span aria-hidden="true">·</span>
                              <Badge
                                variant="secondary"
                                className="rounded-md bg-primary-subtle px-2 py-0.5 text-[11px] font-semibold text-primary"
                              >
                                {exc.exc_type_label}
                              </Badge>
                            </div>
                          </div>

                          <Badge
                            variant="secondary"
                            className={cn(
                              "w-fit gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold",
                              exc.exc_status === "PENDING"
                                ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                                : exc.exc_status === "APPROVED"
                                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                  : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                            )}
                          >
                            {exc.exc_status === "PENDING" ? (
                              <Clock className="size-3.5" aria-hidden="true" />
                            ) : exc.exc_status === "APPROVED" ? (
                              <CheckCircle2
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            )}
                            <span>{exc.exc_status}</span>
                          </Badge>
                        </div>

                        <p className="rounded-lg bg-surface-subtle/60 p-3 text-xs leading-relaxed text-foreground">
                          <strong className="font-semibold">
                            Requested Adjustment:
                          </strong>{" "}
                          {exc.exc_requested_adjustment}
                        </p>

                        {exc.exc_status === "PENDING" ? (
                          <div className="space-y-3">
                            <div className="space-y-1.5">
                              <label
                                htmlFor={noteInputId}
                                className="block text-xs font-semibold text-foreground"
                              >
                                Reviewer Audit Note
                              </label>
                              <input
                                id={noteInputId}
                                type="text"
                                value={exceptionNotes[exc.exc_id] ?? ""}
                                onChange={(event) =>
                                  setExceptionNotes((prev) => ({
                                    ...prev,
                                    [exc.exc_id]: event.target.value,
                                  }))
                                }
                                placeholder="Document verification source or coaching follow-up"
                                className={INPUT_CLASS}
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5">
                              <Button
                                type="button"
                                onClick={() =>
                                  handleResolveException(exc, "APPROVED")
                                }
                                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
                              >
                                <CheckCircle2
                                  className="size-4"
                                  aria-hidden="true"
                                />
                                <span>Approve Correction</span>
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                onClick={() =>
                                  handleResolveException(exc, "REJECTED")
                                }
                                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                              >
                                <XCircle
                                  className="size-4"
                                  aria-hidden="true"
                                />
                                <span>Reject Correction</span>
                              </Button>
                            </div>

                            {inlineAlert && (
                              <div
                                role="alert"
                                aria-live="polite"
                                className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs font-medium text-status-overbreak-fg"
                              >
                                <ShieldAlert
                                  className="mt-0.5 size-4 shrink-0"
                                  aria-hidden="true"
                                />
                                <div className="space-y-1">
                                  {inlineAlert.code && (
                                    <code className="inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                                      {inlineAlert.code}
                                    </code>
                                  )}
                                  <p>{inlineAlert.message}</p>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="rounded-lg border border-border bg-surface-subtle/40 p-3 text-xs text-muted-foreground">
                            <p className="font-medium text-foreground">
                              Audit Note: {exc.exc_resolution_note}
                            </p>
                            <p className="mt-1 font-mono text-[11px]">
                              Resolved by{" "}
                              {resolverEmp?.emp_legal_full_name ??
                                exc.exc_resolved_by_mem_id}{" "}
                              ·{" "}
                              {exc.exc_resolved_at_utc
                                ? formatUtcShort(exc.exc_resolved_at_utc)
                                : "Recorded"}
                            </p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* =================================================================== */}
        {/* TAB 4: PAYROLL-READY DTR / NSD CSV EXPORT                           */}
        {/* =================================================================== */}
        <TabsContent value="exports" className="space-y-5">
          <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
            <CardHeader className="flex flex-col gap-4 border-b border-border lg:flex-row lg:items-end lg:justify-between">
              <div className="space-y-1">
                <CardTitle>
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    Payroll-Ready DTR &amp; Night Shift Differential CSV Export
                  </h2>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                  Export RFC 4180 payroll timesheets with 22:00–06:00 NSD
                  minutes, non-deductible paid short breaks, and spreadsheet
                  formula-injection sanitization.
                </CardDescription>
              </div>

              <Button
                type="button"
                onClick={handleDownloadPayrollCsv}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <Download className="size-4" aria-hidden="true" />
                <span>Download Payroll CSV</span>
              </Button>
            </CardHeader>

            <CardContent className="space-y-5 pt-2">
              {/* Pay Period & OU Filters */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="export-period-select"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Pay Period
                  </label>
                  <Select
                    items={payPeriodItems}
                    value={resolvedPeriodId}
                    onValueChange={(value) => {
                      if (value) setSelectedPeriodId(value);
                    }}
                  >
                    <SelectTrigger
                      id="export-period-select"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm"
                    >
                      <SelectValue placeholder="Select pay period" />
                    </SelectTrigger>
                    <SelectContent>
                      {payPeriods.map((period) => (
                        <SelectItem
                          key={period.pol_period_id}
                          value={period.pol_period_id}
                        >
                          {period.pol_period_label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="export-ou-select"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Organization Unit
                  </label>
                  <Select
                    items={ouFilterItems}
                    value={resolvedExportOuFilter}
                    onValueChange={(value) => {
                      if (value) setExportOuFilter(value);
                    }}
                  >
                    <SelectTrigger
                      id="export-ou-select"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-sm"
                    >
                      <SelectValue placeholder="All Organization Units" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">{ouFilterItems.ALL}</SelectItem>
                      {authorizedOrgUnits.map((unit) => (
                        <SelectItem key={unit.ou_id} value={unit.ou_id}>
                          {unit.ou_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Explicit Labor Code Art. 85 Non-Deductible Paid Short Break Compliance Callout */}
              <div className="flex items-start gap-2.5 rounded-xl border border-brand-teal/35 bg-brand-teal-subtle/70 p-4 text-xs leading-relaxed text-accent-foreground">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-brand-teal"
                  aria-hidden="true"
                />
                <p>
                  <strong className="font-semibold">
                    Short breaks (5–20m) are paid work time under Labor Code
                    Art. 85 and are never auto-deducted from payroll hours.
                  </strong>{" "}
                  Overbreak minutes are exported strictly for supervisor
                  coaching &amp; audit reconciliation.
                </p>
              </div>

              {/* Summary Totals Strip */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border bg-surface-subtle/50 p-4">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Total Regular Hours
                  </p>
                  <p className="mt-1 font-heading text-2xl font-bold text-foreground tabular-nums">
                    {exportTotals.regularHours}h
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Includes {exportTotals.paidShortBreakMins}m non-deductible
                    short breaks
                  </p>
                </div>

                <div className="rounded-xl border border-primary/25 bg-primary-subtle/50 p-4">
                  <p className="text-xs font-semibold text-primary">
                    Total NSD (22:00–06:00)
                  </p>
                  <p className="mt-1 font-heading text-2xl font-bold text-primary tabular-nums">
                    {exportTotals.nsdHours}h{" "}
                    <span className="font-mono text-sm font-semibold">
                      ({exportTotals.nsdMinutes}m)
                    </span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Labor Code Art. 86 net payable night differential
                  </p>
                </div>

                <div className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg/40 p-4">
                  <p className="text-xs font-semibold text-status-overbreak-fg">
                    Total Overbreak Minutes
                  </p>
                  <p className="mt-1 font-heading text-2xl font-bold text-status-overbreak-fg tabular-nums">
                    {exportTotals.overbreakMins}m
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Coaching variance only — zero automatic deduction
                  </p>
                </div>
              </div>

              {/* Payroll DTR Preview Table */}
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Employee
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Org Unit
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Shift Date &amp; TZ
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      Regular (h)
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      NSD 22–06 (m)
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      Paid Short Break (m)
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      Unpaid Meal (m)
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                      Overbreak (m)
                    </TableHead>
                    <TableHead className="text-xs font-semibold text-muted-foreground">
                      Exception Status
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredExportRows.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={9}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        No payroll DTR rows found for this pay period and
                        organization unit.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredExportRows.map((row) => (
                      <TableRow key={row.dtr_id}>
                        <TableCell className="py-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-foreground">
                              {row.legal_full_name}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {row.employee_code}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-3 text-xs text-foreground">
                          {row.org_unit}
                        </TableCell>
                        <TableCell className="py-3">
                          <div className="space-y-0.5 font-mono text-xs">
                            <p className="text-foreground">{row.shift_date}</p>
                            <p className="text-[11px] text-brand-teal">
                              {row.iana_timezone}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell className="py-3 text-right font-mono text-xs font-semibold text-foreground tabular-nums">
                          {row.regular_hours.toFixed(2)}
                        </TableCell>
                        <TableCell className="py-3 text-right font-mono text-xs font-semibold text-primary tabular-nums">
                          {row.nsd_minutes_22_06}
                        </TableCell>
                        <TableCell className="py-3 text-right font-mono text-xs font-semibold text-brand-teal tabular-nums">
                          {row.paid_short_break_mins_non_deductible}
                        </TableCell>
                        <TableCell className="py-3 text-right font-mono text-xs text-muted-foreground tabular-nums">
                          {row.unpaid_meal_mins}
                        </TableCell>
                        <TableCell className="py-3 text-right font-mono text-xs tabular-nums">
                          <span
                            className={cn(
                              row.overbreak_mins > 0
                                ? "font-semibold text-status-overbreak-fg"
                                : "text-muted-foreground"
                            )}
                          >
                            {row.overbreak_mins}
                          </span>
                        </TableCell>
                        <TableCell className="py-3">
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold",
                              row.exception_status === "CLEAN" ||
                                row.exception_status === "RESOLVED_APPROVED"
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : row.exception_status.startsWith("PENDING")
                                  ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                                  : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                            )}
                          >
                            {row.exception_status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerState.open}
          onOpenChange={(open) =>
            setExplainerState((prev) => ({ ...prev, open }))
          }
          initialDomain={explainerState.domain}
          initialGuardrailCode={explainerState.code}
        />
      )}

      {anomalyDigestEnabled && (
        <AnomalyDigestSheet
          open={digestOpen}
          onOpenChange={setDigestOpen}
          initialScope="ATTENDANCE"
        />
      )}
    </div>
  );
}
