/**
 * Typed synthetic Operations Floor fixtures for `/operations` and live
 * `/dashboard` metrics synchronization.
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `pol_`, `shf_`, `att_`, `brk_`, `obx_`, `exc_`, `dtr_`.
 * - Aligned directly with seeded employees (`emp-001`..`emp-007`) and
 *   `org_units` (`ou-hq`, `ou-ops`, `ou-northstar`, `ou-finance`, `ou-people`)
 *   in `src/lib/fixtures/workspace-org.ts`.
 * - Gitleaks CI safe: uses synthetic `.example` webhook URLs and low-entropy
 *   identifiers (`att-001`, `brk-001`, `obx-001`, `exc-001`, `dtr-001`).
 */

import { computeNsdOverlap } from "@/lib/attendance/break-validator";
import type { BreakType } from "@/lib/fixtures/sandbox";
import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";
import {
  buildSpiStrippedPresenceDto,
  type OperationalPresenceStatus,
  type WebhookPresenceEventType,
} from "@/lib/workspace/operations-engine";

export type RealtimeConnectionMode = "ABLY_WSS" | "DB_POLLING_30S";

export type WebhookProvider = "MS_TEAMS" | "SLACK";

export type WebhookSubscribedEvent =
  | "BREAK_STARTED"
  | "BACK_TO_WORK"
  | "OVERBREAK_ALERT";

export type OutboxJobStatus = "DELIVERED" | "QUEUED";

export type DtrExceptionType =
  | "MISSED_CLOCK_OUT"
  | "OVERBREAK_VARIANCE"
  | "LATE_MEAL_START"
  | "INTERRUPTED_MEAL";

export type DtrExceptionStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface WorkspaceAttendancePresence {
  readonly att_id: string;
  readonly att_org_id: string;
  readonly att_emp_id: string;
  readonly shf_id: string;
  readonly shf_label: string;
  readonly att_shift_date: string;
  readonly att_iana_timezone: string;
  readonly att_presence_status: OperationalPresenceStatus;
  readonly att_expected_return_local: string | null;
  readonly att_overbreak_mins: number;
  readonly brk_active_id: string | null;
  readonly brk_type: BreakType | null;
  readonly brk_planned_mins: number | null;
  readonly onApprovedLeave?: boolean;
  readonly att_last_updated_utc: string;
}

export interface WorkspaceWebhookConfig {
  readonly pol_webhook_id: string;
  readonly pol_org_id: string;
  readonly pol_webhook_provider: WebhookProvider;
  readonly pol_webhook_url: string;
  readonly pol_webhook_enabled: boolean;
  readonly pol_webhook_events: Readonly<Record<WebhookSubscribedEvent, boolean>>;
}

export interface WorkspaceOutboxJob {
  readonly obx_id: string;
  readonly obx_org_id: string;
  readonly obx_provider: WebhookProvider;
  readonly obx_endpoint_host: string;
  readonly obx_event_type: WebhookPresenceEventType;
  readonly obx_status: OutboxJobStatus;
  readonly obx_payload_json: string;
  readonly obx_created_at: string;
}

export interface WorkspaceDtrException {
  readonly exc_id: string;
  readonly exc_org_id: string;
  readonly exc_emp_id: string;
  readonly exc_mem_id: string;
  readonly exc_ou_id: string;
  readonly att_shift_date: string;
  readonly exc_type: DtrExceptionType;
  readonly exc_type_label: string;
  readonly exc_requested_adjustment: string;
  readonly exc_status: DtrExceptionStatus;
  readonly exc_submitted_at_utc: string;
  readonly exc_resolution_note: string | null;
  readonly exc_resolved_by_mem_id: string | null;
  readonly exc_resolved_at_utc: string | null;
}

export interface PayrollPayPeriod {
  readonly pol_period_id: string;
  readonly pol_period_label: string;
  readonly pol_period_start: string;
  readonly pol_period_end: string;
}

export interface WorkspaceDtrSummaryRow {
  readonly dtr_id: string;
  readonly pol_period_id: string;
  readonly att_emp_id: string;
  readonly att_ou_id: string;
  readonly employee_code: string;
  readonly legal_full_name: string;
  readonly org_unit: string;
  readonly shift_date: string;
  readonly iana_timezone: string;
  readonly regular_hours: number;
  readonly nsd_minutes_22_06: number;
  readonly paid_short_break_mins_non_deductible: number;
  readonly unpaid_meal_mins: number;
  readonly overbreak_mins: number;
  readonly exception_status: string;
  readonly paid_leave_days?: number;
  readonly unpaid_lwop_days?: number;
  readonly linked_exc_id: string | null;
}

export interface WorkspaceOperationsState {
  readonly presenceRecords: readonly WorkspaceAttendancePresence[];
  readonly realtimeMode: RealtimeConnectionMode;
  readonly webhookConfig: WorkspaceWebhookConfig;
  readonly outboxJobs: readonly WorkspaceOutboxJob[];
  readonly dtrExceptions: readonly WorkspaceDtrException[];
  readonly payPeriods: readonly PayrollPayPeriod[];
  readonly dtrSummaryRows: readonly WorkspaceDtrSummaryRow[];
}

export const SYNTHETIC_WEBHOOK_URL =
  "https://chat-relay.cebuwave.example/webhooks/ops-floor";

export const SYNTHETIC_WEBHOOK_HOST = "chat-relay.cebuwave.example";

export const PAYROLL_PAY_PERIODS: readonly PayrollPayPeriod[] = [
  {
    pol_period_id: "2026-12-01-to-2026-12-15",
    pol_period_label: "Dec 1–15, 2026",
    pol_period_start: "2026-12-01",
    pol_period_end: "2026-12-15",
  },
  {
    pol_period_id: "2026-11-16-to-2026-11-30",
    pol_period_label: "Nov 16–30, 2026",
    pol_period_start: "2026-11-16",
    pol_period_end: "2026-11-30",
  },
] as const;

export function createInitialPresenceRecords(): WorkspaceAttendancePresence[] {
  return [
    {
      att_id: "att-001",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-002",
      shf_id: "shf-day-001",
      shf_label: "Day Shift (09:00–18:00)",
      att_shift_date: "2026-12-12",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "WORKING",
      att_expected_return_local: null,
      att_overbreak_mins: 0,
      brk_active_id: null,
      brk_type: null,
      brk_planned_mins: null,
      att_last_updated_utc: "2026-12-12T01:05:00Z",
    },
    {
      att_id: "att-002",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-003",
      shf_id: "shf-day-001",
      shf_label: "Day Shift (09:00–18:00)",
      att_shift_date: "2026-12-12",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "ON_SHORT_BREAK",
      att_expected_return_local: "10:45",
      att_overbreak_mins: 0,
      brk_active_id: "brk-001",
      brk_type: "SHORT_BREAK_PAID",
      brk_planned_mins: 15,
      att_last_updated_utc: "2026-12-12T02:30:00Z",
    },
    {
      att_id: "att-003",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-004",
      shf_id: "shf-mid-001",
      shf_label: "Mid Shift (14:00–23:00)",
      att_shift_date: "2026-12-12",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "WORKING",
      att_expected_return_local: null,
      att_overbreak_mins: 0,
      brk_active_id: null,
      brk_type: null,
      brk_planned_mins: null,
      att_last_updated_utc: "2026-12-12T05:10:00Z",
    },
    {
      att_id: "att-004",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-005",
      shf_id: "shf-night-001",
      shf_label: "Night Shift (21:00–06:00)",
      att_shift_date: "2026-12-11",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "ON_MEAL_BREAK",
      att_expected_return_local: "02:00",
      att_overbreak_mins: 0,
      brk_active_id: "brk-002",
      brk_type: "MEAL_REGULAR_UNPAID",
      brk_planned_mins: 60,
      att_last_updated_utc: "2026-12-12T05:00:00Z",
    },
    {
      att_id: "att-005",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-006",
      shf_id: "shf-night-001",
      shf_label: "Night Shift (21:00–06:00)",
      att_shift_date: "2026-12-11",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "OVERBREAK",
      att_expected_return_local: "01:15",
      att_overbreak_mins: 7,
      brk_active_id: "brk-003",
      brk_type: "SHORT_BREAK_PAID",
      brk_planned_mins: 15,
      att_last_updated_utc: "2026-12-12T05:22:00Z",
    },
    {
      att_id: "att-006",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-007",
      shf_id: "shf-mid-001",
      shf_label: "Mid Shift (14:00–23:00)",
      att_shift_date: "2026-12-12",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "OFF_SHIFT",
      att_expected_return_local: null,
      att_overbreak_mins: 0,
      brk_active_id: null,
      brk_type: null,
      brk_planned_mins: null,
      att_last_updated_utc: "2026-12-11T15:02:00Z",
    },
    {
      att_id: "att-007",
      att_org_id: WORKSPACE_ORG_ID,
      att_emp_id: "emp-008",
      shf_id: "shf-day-001",
      shf_label: "Day Shift (09:00–18:00)",
      att_shift_date: "2026-12-12",
      att_iana_timezone: "Asia/Manila",
      att_presence_status: "WORKING",
      att_expected_return_local: null,
      att_overbreak_mins: 0,
      brk_active_id: null,
      brk_type: null,
      brk_planned_mins: null,
      att_last_updated_utc: "2026-12-12T01:15:00Z",
    },
  ];
}

export function createInitialWebhookConfig(): WorkspaceWebhookConfig {
  return {
    pol_webhook_id: "pol-whk-001",
    pol_org_id: WORKSPACE_ORG_ID,
    pol_webhook_provider: "MS_TEAMS",
    pol_webhook_url: SYNTHETIC_WEBHOOK_URL,
    pol_webhook_enabled: true,
    pol_webhook_events: {
      BREAK_STARTED: true,
      BACK_TO_WORK: true,
      OVERBREAK_ALERT: true,
    },
  };
}

export function createInitialOutboxJobs(): WorkspaceOutboxJob[] {
  const overbreakPayload = buildSpiStrippedPresenceDto(
    {
      eventType: "OVERBREAK_ALERT",
      displayName: "Jeric Bautista",
      presenceStatus: "OVERBREAK",
      expectedReturnTime: "01:15",
      shiftDate: "2026-12-11",
      emittedAtUtc: "2026-12-12T05:22:00Z",
    },
    "Northstar Account"
  );

  const mealPayload = buildSpiStrippedPresenceDto(
    {
      eventType: "BREAK_STARTED",
      displayName: "Clarissa Dizon",
      presenceStatus: "ON_MEAL_BREAK",
      expectedReturnTime: "02:00",
      shiftDate: "2026-12-11",
      emittedAtUtc: "2026-12-12T05:00:00Z",
    },
    "Northstar Account"
  );

  const shortBreakPayload = buildSpiStrippedPresenceDto(
    {
      eventType: "BREAK_STARTED",
      displayName: "Marco Villanueva",
      presenceStatus: "ON_SHORT_BREAK",
      expectedReturnTime: "10:45",
      shiftDate: "2026-12-12",
      emittedAtUtc: "2026-12-12T02:30:00Z",
    },
    "Operations Division"
  );

  return [
    {
      obx_id: "obx-001",
      obx_org_id: WORKSPACE_ORG_ID,
      obx_provider: "MS_TEAMS",
      obx_endpoint_host: SYNTHETIC_WEBHOOK_HOST,
      obx_event_type: "OVERBREAK_ALERT",
      obx_status: "DELIVERED",
      obx_payload_json: JSON.stringify(overbreakPayload, null, 2),
      obx_created_at: "2026-12-12T05:22:00Z",
    },
    {
      obx_id: "obx-002",
      obx_org_id: WORKSPACE_ORG_ID,
      obx_provider: "MS_TEAMS",
      obx_endpoint_host: SYNTHETIC_WEBHOOK_HOST,
      obx_event_type: "BREAK_STARTED",
      obx_status: "DELIVERED",
      obx_payload_json: JSON.stringify(mealPayload, null, 2),
      obx_created_at: "2026-12-12T05:00:00Z",
    },
    {
      obx_id: "obx-003",
      obx_org_id: WORKSPACE_ORG_ID,
      obx_provider: "MS_TEAMS",
      obx_endpoint_host: SYNTHETIC_WEBHOOK_HOST,
      obx_event_type: "BREAK_STARTED",
      obx_status: "DELIVERED",
      obx_payload_json: JSON.stringify(shortBreakPayload, null, 2),
      obx_created_at: "2026-12-12T02:30:00Z",
    },
  ];
}

export function createInitialDtrExceptions(): WorkspaceDtrException[] {
  return [
    {
      exc_id: "exc-001",
      exc_org_id: WORKSPACE_ORG_ID,
      exc_emp_id: "emp-006",
      exc_mem_id: "mem-006",
      exc_ou_id: "ou-northstar",
      att_shift_date: "2026-12-11",
      exc_type: "OVERBREAK_VARIANCE",
      exc_type_label: "Overbreak Variance (+7m)",
      exc_requested_adjustment:
        "Acknowledge +7m short-break variance as coaching log entry; retain 15m paid short break intact without wage deduction (Labor Code Art. 113).",
      exc_status: "PENDING",
      exc_submitted_at_utc: "2026-12-12T05:25:00Z",
      exc_resolution_note: null,
      exc_resolved_by_mem_id: null,
      exc_resolved_at_utc: null,
    },
    {
      exc_id: "exc-002",
      exc_org_id: WORKSPACE_ORG_ID,
      exc_emp_id: "emp-007",
      exc_mem_id: "mem-007",
      exc_ou_id: "ou-northstar",
      att_shift_date: "2026-12-10",
      exc_type: "MISSED_CLOCK_OUT",
      exc_type_label: "Missed Clock-Out",
      exc_requested_adjustment:
        "Record verified 23:00 PHT shift clock-out corroborated by Northstar pod handoff log.",
      exc_status: "PENDING",
      exc_submitted_at_utc: "2026-12-11T01:12:00Z",
      exc_resolution_note: null,
      exc_resolved_by_mem_id: null,
      exc_resolved_at_utc: null,
    },
    {
      exc_id: "exc-003",
      exc_org_id: WORKSPACE_ORG_ID,
      exc_emp_id: "emp-004",
      exc_mem_id: "mem-004",
      exc_ou_id: "ou-ops",
      att_shift_date: "2026-12-11",
      exc_type: "LATE_MEAL_START",
      exc_type_label: "Late Meal Start",
      exc_requested_adjustment:
        "Meal started at +295m offset during queue spike (within 300m Labor Code Art. 85 continuous-work ceiling); confirm DTR sign-off.",
      exc_status: "PENDING",
      exc_submitted_at_utc: "2026-12-11T14:40:00Z",
      exc_resolution_note: null,
      exc_resolved_by_mem_id: null,
      exc_resolved_at_utc: null,
    },
    {
      exc_id: "exc-004",
      exc_org_id: WORKSPACE_ORG_ID,
      exc_emp_id: "emp-001",
      exc_mem_id: "mem-001",
      exc_ou_id: "ou-finance",
      att_shift_date: "2026-12-11",
      exc_type: "MISSED_CLOCK_OUT",
      exc_type_label: "Missed Clock-Out (Self-Submitted)",
      exc_requested_adjustment:
        "Confirm offsite Cebu IT Park governance review attendance log for 2026-12-11 (must route to co-owner or separate authorized reviewer).",
      exc_status: "PENDING",
      exc_submitted_at_utc: "2026-12-11T11:30:00Z",
      exc_resolution_note: null,
      exc_resolved_by_mem_id: null,
      exc_resolved_at_utc: null,
    },
  ];
}

export function createInitialDtrSummaryRows(): WorkspaceDtrSummaryRow[] {
  const dayNsd = computeNsdOverlap("09:00", 540, "Asia/Manila", {
    offsetMins: 240,
    durationMins: 60,
  }).netPayableNsdMins;

  const midNsd = computeNsdOverlap("14:00", 540, "Asia/Manila", {
    offsetMins: 240,
    durationMins: 60,
  }).netPayableNsdMins;

  const nightNsd = computeNsdOverlap("21:00", 540, "Asia/Manila", {
    offsetMins: 240,
    durationMins: 60,
  }).netPayableNsdMins;

  return [
    // Pay Period 1: Dec 1–15, 2026
    {
      dtr_id: "dtr-001",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-002",
      att_ou_id: "ou-people",
      employee_code: "CW-002",
      legal_full_name: "Camille Soriano",
      org_unit: "People & Culture",
      shift_date: "2026-12-12",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: dayNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-002",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-003",
      att_ou_id: "ou-ops",
      employee_code: "CW-003",
      legal_full_name: "Marco Villanueva",
      org_unit: "Operations Division",
      shift_date: "2026-12-12",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: dayNsd,
      paid_short_break_mins_non_deductible: 15,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-003",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-004",
      att_ou_id: "ou-ops",
      employee_code: "CW-004",
      legal_full_name: "Rafael Mendoza",
      org_unit: "Operations Division",
      shift_date: "2026-12-11",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: midNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "PENDING_LATE_MEAL_START",
      linked_exc_id: "exc-003",
    },
    {
      dtr_id: "dtr-004",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-005",
      att_ou_id: "ou-northstar",
      employee_code: "CW-005",
      legal_full_name: "Clarissa Dizon",
      org_unit: "Northstar Account",
      shift_date: "2026-12-11",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: nightNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-005",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-006",
      att_ou_id: "ou-northstar",
      employee_code: "CW-006",
      legal_full_name: "Jeric Bautista",
      org_unit: "Northstar Account",
      shift_date: "2026-12-11",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: nightNsd,
      paid_short_break_mins_non_deductible: 15,
      unpaid_meal_mins: 60,
      overbreak_mins: 7,
      exception_status: "PENDING_OVERBREAK_VARIANCE",
      linked_exc_id: "exc-001",
    },
    {
      dtr_id: "dtr-006",
      pol_period_id: "2026-12-01-to-2026-12-15",
      att_emp_id: "emp-007",
      att_ou_id: "ou-northstar",
      employee_code: "CW-007",
      legal_full_name: "Bea Navarro",
      org_unit: "Northstar Account",
      shift_date: "2026-12-10",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: midNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "PENDING_MISSED_CLOCK_OUT",
      linked_exc_id: "exc-002",
    },
    // Pay Period 2: Nov 16–30, 2026
    {
      dtr_id: "dtr-007",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-002",
      att_ou_id: "ou-people",
      employee_code: "CW-002",
      legal_full_name: "Camille Soriano",
      org_unit: "People & Culture",
      shift_date: "2026-11-28",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: dayNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-008",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-003",
      att_ou_id: "ou-ops",
      employee_code: "CW-003",
      legal_full_name: "Marco Villanueva",
      org_unit: "Operations Division",
      shift_date: "2026-11-28",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: dayNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-009",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-004",
      att_ou_id: "ou-ops",
      employee_code: "CW-004",
      legal_full_name: "Rafael Mendoza",
      org_unit: "Operations Division",
      shift_date: "2026-11-29",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: midNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-010",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-005",
      att_ou_id: "ou-northstar",
      employee_code: "CW-005",
      legal_full_name: "Clarissa Dizon",
      org_unit: "Northstar Account",
      shift_date: "2026-11-29",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: nightNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-011",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-006",
      att_ou_id: "ou-northstar",
      employee_code: "CW-006",
      legal_full_name: "Jeric Bautista",
      org_unit: "Northstar Account",
      shift_date: "2026-11-29",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: nightNsd,
      paid_short_break_mins_non_deductible: 15,
      unpaid_meal_mins: 60,
      overbreak_mins: 4,
      exception_status: "RESOLVED_APPROVED",
      linked_exc_id: null,
    },
    {
      dtr_id: "dtr-012",
      pol_period_id: "2026-11-16-to-2026-11-30",
      att_emp_id: "emp-007",
      att_ou_id: "ou-northstar",
      employee_code: "CW-007",
      legal_full_name: "Bea Navarro",
      org_unit: "Northstar Account",
      shift_date: "2026-11-30",
      iana_timezone: "Asia/Manila",
      regular_hours: 8,
      nsd_minutes_22_06: nightNsd,
      paid_short_break_mins_non_deductible: 30,
      unpaid_meal_mins: 60,
      overbreak_mins: 0,
      exception_status: "CLEAN",
      linked_exc_id: null,
    },
  ];
}

export function createInitialWorkspaceOperationsState(): WorkspaceOperationsState {
  return {
    presenceRecords: createInitialPresenceRecords(),
    realtimeMode: "ABLY_WSS",
    webhookConfig: createInitialWebhookConfig(),
    outboxJobs: createInitialOutboxJobs(),
    dtrExceptions: createInitialDtrExceptions(),
    payPeriods: PAYROLL_PAY_PERIODS,
    dtrSummaryRows: createInitialDtrSummaryRows(),
  };
}
