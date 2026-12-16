import { z } from "zod";

const sec7ReasonEnum = z.enum([
  "NONE",
  "NON_MANUAL_WORK",
  "CONTINUOUS_16H_OPS",
  "URGENT_EMERGENCY_WORK",
  "PERISHABLE_GOODS",
]);

const updateShiftPolicyActionSchema = z
  .object({
    action: z.literal("UPDATE_SHIFT_POLICY"),
    shf_name: z.string().min(2).max(120),
    shf_start_local: z.string().regex(/^\d{2}:\d{2}$/),
    shf_end_local: z.string().regex(/^\d{2}:\d{2}$/),
    pol_prompt_mode: z.enum(["GUIDED", "STRICT"]),
    shf_meal_duration_mins: z.number().int().min(1).max(180),
    shf_meal_start_offset_mins: z.number().int().min(0).max(600),
    shf_short_break_duration_mins: z.number().int().min(1).max(60),
    sec7Authorized: z.boolean(),
    shf_sec7_exception_reason: sec7ReasonEnum,
  })
  .strict();

const updateWebhookConfigActionSchema = z
  .object({
    action: z.literal("UPDATE_WEBHOOK_CONFIG"),
    pol_webhook_provider: z.enum(["MS_TEAMS", "SLACK"]),
    pol_webhook_url: z.string().max(512),
    pol_webhook_enabled: z.boolean(),
    pol_webhook_events: z
      .object({
        BREAK_STARTED: z.boolean(),
        BACK_TO_WORK: z.boolean(),
        OVERBREAK_ALERT: z.boolean(),
      })
      .strict(),
  })
  .strict();

const dispatchTestWebhookActionSchema = z
  .object({
    action: z.literal("DISPATCH_TEST_WEBHOOK"),
    pol_webhook_url: z.string().max(512).optional(),
    pol_webhook_provider: z.enum(["MS_TEAMS", "SLACK"]).optional(),
  })
  .strict();

export const attendancePolicyActionSchema = z.discriminatedUnion("action", [
  updateShiftPolicyActionSchema,
  updateWebhookConfigActionSchema,
  dispatchTestWebhookActionSchema,
]);

const saveTeamShiftScheduleActionSchema = z
  .object({
    action: z.literal("SAVE_SHIFT_SCHEDULE"),
    empId: z.string().uuid(),
    shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    shf_name: z.string().min(2).max(120),
    shf_start_local: z.string().regex(/^\d{2}:\d{2}$/),
    shf_end_local: z.string().regex(/^\d{2}:\d{2}$/),
    brk1_start_offset_mins: z.number().int().min(0).max(600),
    brk1_duration_mins: z.number().int().min(1).max(60),
    brk1_requested_is_paid: z.boolean().optional(),
    meal_start_offset_mins: z.number().int().min(0).max(600),
    meal_duration_mins: z.number().int().min(1).max(180),
    meal_requested_is_paid: z.boolean().optional(),
    sec7_exception_reason: sec7ReasonEnum,
    brk2_start_offset_mins: z.number().int().min(0).max(800),
    brk2_duration_mins: z.number().int().min(1).max(60),
    brk2_requested_is_paid: z.boolean().optional(),
  })
  .strict();

const authorizeOuShortenedMealActionSchema = z
  .object({
    action: z.literal("AUTHORIZE_OU_SHORTENED_MEAL"),
    empId: z.string().uuid(),
    mealDurationMins: z.number().int().min(1).max(180),
    mealStartOffsetMins: z.number().int().min(0).max(600),
    sec7ExceptionReason: sec7ReasonEnum,
  })
  .strict();

export const attendanceScheduleActionSchema = z.discriminatedUnion("action", [
  saveTeamShiftScheduleActionSchema,
  authorizeOuShortenedMealActionSchema,
]);

export const attendancePunchSchema = z
  .object({
    action: z.enum([
      "CLOCK_IN",
      "START_SHORT_BREAK",
      "START_MEAL_BREAK",
      "BACK_TO_WORK",
      "CLOCK_OUT",
      "FLAG_OVERBREAK",
    ]),
    targetEmpId: z.string().uuid().optional(),
    idempotencyKey: z.string().min(4).max(128).optional(),
    brkIsDutyFree: z.boolean().optional(),
    /** Explicitly accepted only to prove server PostgreSQL now() unconditionally ignores client clock fields. */
    clientTimestamp: z.string().max(64).optional(),
  })
  .strict();

export const submitDtrExceptionSchema = z
  .object({
    shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    excType: z.enum([
      "MISSED_CLOCK_OUT",
      "OVERBREAK_VARIANCE",
      "LATE_MEAL_START",
      "INTERRUPTED_MEAL",
    ]),
    requestedAdjustment: z.string().min(5).max(2000),
  })
  .strict();

export const resolveDtrExceptionSchema = z
  .object({
    excId: z.string().uuid(),
    decision: z.enum(["APPROVED", "REJECTED"]),
    resolutionNote: z.string().min(3).max(2000),
  })
  .strict();
