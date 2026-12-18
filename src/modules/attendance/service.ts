import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import {
  attendanceLogs,
  breakLogs,
  shiftPolicies,
  shiftSchedules,
} from "@/db/schema/05-attendance";
import { leavePolicies, leaveRequests } from "@/db/schema/07-leave";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  assertReportingTreeScope,
  AuthzError,
  requireAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  computeUtcNsdMinutes,
  resolveAuthoritativePunchTimestamp,
  validateShiftBreakPolicy,
} from "@/lib/attendance/break-validator";
import { computeShiftDurationMins } from "@/lib/fixtures/org-setup";
import type {
  RealtimeConnectionMode,
  WebhookProvider,
  WebhookSubscribedEvent,
} from "@/lib/fixtures/workspace-operations";
import {
  publishPresenceEvent,
  resolveRuntimeRealtimeMode,
} from "@/lib/providers/realtime";
import {
  enumerateIsoDatesInRange,
  fromDayCents,
  toDayCents,
  usesCalendarDayCounting,
} from "@/lib/workspace/leave-engine";
import {
  buildSpiStrippedPresenceDto,
  evaluateWorkspaceShiftGuardrails,
  generatePayrollDtrCsv,
  validateWebhookEndpoint,
  type OperationalPresenceStatus,
  type PayrollDtrCsvRow,
  type WebhookPresenceEventType,
} from "@/lib/workspace/operations-engine";
import {
  evaluateSelfPresencePunch,
  validateSelfDtrCorrectionSubmission,
} from "@/lib/workspace/self-service";
import {
  evaluateTeamShiftSchedule,
  resolveBreakValidatorActorGroup,
  type AuthzEmployeeNode,
} from "@/lib/workspace/team-access";
import type {
  attendancePolicyActionSchema,
  attendancePunchSchema,
  attendanceScheduleActionSchema,
  resolveDtrExceptionSchema,
  submitDtrExceptionSchema,
} from "@/modules/attendance/schemas";
import {
  assertTenantEntitlementWritable,
  evaluateTrialActivationMilestone,
} from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

export interface OperationalPresenceRowDto {
  readonly att_id: string;
  readonly att_org_id: string;
  readonly att_emp_id: string;
  readonly emp_code: string;
  readonly displayName: string;
  readonly ou_id: string;
  readonly ouName: string;
  readonly shf_id: string;
  readonly shf_label: string;
  readonly att_shift_date: string;
  readonly att_iana_timezone: string;
  readonly att_presence_status: OperationalPresenceStatus;
  readonly att_expected_return_local: string | null;
  readonly att_overbreak_mins: number;
  readonly brk_active_id: string | null;
  readonly brk_type:
    | "MEAL_REGULAR_UNPAID"
    | "MEAL_SHORTENED_PAID"
    | "SHORT_BREAK_PAID"
    | null;
  readonly brk_planned_mins: number | null;
  readonly onApprovedLeave: boolean;
  readonly att_last_updated_utc: string;
}

function assertTenantAttendanceContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant attendance records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions have zero attendance access."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.memberContext || !ctx.entitlements) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for attendance operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

export function formatShiftPolicyDisplayName(
  rawName: string,
  startLocal: string,
  endLocal: string
): string {
  const baseName = rawName
    .replace(/\s*\(\d{2}:\d{2}[–-]\d{2}:\d{2}\)\s*$/, "")
    .trim();
  return `${baseName || "Default Operations Shift"} (${startLocal}–${endLocal})`;
}

export function parseShiftPolicyDisplayName(polName: string): {
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
} {
  const match = /^(.*?)\s*\((\d{2}:\d{2})[–-](\d{2}:\d{2})\)\s*$/.exec(
    polName.trim()
  );
  if (match) {
    return {
      shf_name: match[1]?.trim() || "Default Operations Shift",
      shf_start_local: match[2] ?? "09:00",
      shf_end_local: match[3] ?? "18:00",
    };
  }
  return {
    shf_name: polName.trim() || "Default Operations Shift",
    shf_start_local: "09:00",
    shf_end_local: "18:00",
  };
}

function getTimezoneOffsetMs(dateUtc: Date, ianaTimezone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: ianaTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(dateUtc);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const hour = map.hour === "24" ? 0 : Number.parseInt(map.hour ?? "0", 10);
  const asUtcMs = Date.UTC(
    Number.parseInt(map.year ?? "2026", 10),
    Number.parseInt(map.month ?? "1", 10) - 1,
    Number.parseInt(map.day ?? "1", 10),
    hour,
    Number.parseInt(map.minute ?? "0", 10),
    Number.parseInt(map.second ?? "0", 10)
  );
  return asUtcMs - dateUtc.getTime();
}

export function formatUtcDateToLocalDateIso(
  dateUtc: Date,
  ianaTimezone: string
): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: ianaTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return formatter.format(dateUtc);
  } catch {
    return dateUtc.toISOString().slice(0, 10);
  }
}

export function formatUtcDateToLocalHhMm(
  dateUtc: Date,
  ianaTimezone: string
): string {
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: ianaTimezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const formatted = formatter.format(dateUtc);
    return formatted.startsWith("24:") ? `00:${formatted.slice(3)}` : formatted;
  } catch {
    return dateUtc.toISOString().slice(11, 16);
  }
}

function localDateAndTimeToUtc(
  shiftDateIso: string,
  localTimeHhMm: string,
  ianaTimezone: string
): Date {
  const [yStr, mStr, dStr] = shiftDateIso.split("-");
  const [hhStr, mmStr] = localTimeHhMm.split(":");
  const guessUtcMs = Date.UTC(
    Number.parseInt(yStr ?? "2026", 10),
    Number.parseInt(mStr ?? "1", 10) - 1,
    Number.parseInt(dStr ?? "1", 10),
    Number.parseInt(hhStr ?? "9", 10),
    Number.parseInt(mmStr ?? "0", 10),
    0
  );

  try {
    const offset1 = getTimezoneOffsetMs(new Date(guessUtcMs), ianaTimezone);
    const refined = guessUtcMs - offset1;
    const offset2 = getTimezoneOffsetMs(new Date(refined), ianaTimezone);
    return new Date(guessUtcMs - offset2);
  } catch {
    return new Date(guessUtcMs);
  }
}

function resolveShiftWindowUtc(
  shiftDateIso: string,
  startLocal: string,
  endLocal: string,
  ianaTimezone: string
): { readonly startAtUtc: Date; readonly endAtUtc: Date } {
  const startAtUtc = localDateAndTimeToUtc(
    shiftDateIso,
    startLocal,
    ianaTimezone
  );
  const durationMins = computeShiftDurationMins(startLocal, endLocal);
  const endAtUtc = new Date(startAtUtc.getTime() + durationMins * 60_000);
  return { startAtUtc, endAtUtc };
}

async function queryServerNowUtc(
  tx: Parameters<Parameters<typeof withTenantContext>[1]>[0]
): Promise<Date> {
  const result = await tx.execute(sql`SELECT now() AS server_now`);
  const raw = (result as unknown as Array<{ server_now?: unknown }>)[0]
    ?.server_now;
  if (raw instanceof Date) return raw;
  if (typeof raw === "string") {
    const parsed = new Date(raw);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date();
}

function mapEmployeesToAuthzNodes(
  rows: readonly (typeof employees.$inferSelect)[]
): AuthzEmployeeNode[] {
  return rows.map((e) => ({
    emp_id: e.empId,
    emp_code: e.empCode,
    emp_legal_full_name: e.empLegalFullName,
    emp_ou_id: e.empOuId,
    emp_reports_to_emp_id: e.empReportsToEmpId,
    emp_lifecycle_status:
      e.empLifecycleStatus === "TERMINATED" ? "SEPARATED" : "ACTIVE",
    is_attendance_tracked: e.empIsAttendanceTracked,
  }));
}

/**
 * Updates global shift policy, webhook configuration, or dispatches an
 * SPI-stripped test webhook into `outbox_jobs`.
 */
export async function executeAttendancePolicyAction(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof attendancePolicyActionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly obxId?: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);
  if (!ctx.capabilities.has("operations.policy.manage")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} has read-only access to global shift and webhook policies.`
    );
  }
  requireAal2(ctx);

  switch (input.action) {
    case "UPDATE_SHIFT_POLICY": {
      const actorGroup = resolveBreakValidatorActorGroup(ctx.memberContext!);
      const evaluation = evaluateWorkspaceShiftGuardrails({
        shiftStartLocal: input.shf_start_local,
        shiftEndLocal: input.shf_end_local,
        ianaTimezone: ctx.activeOrg!.orgDefaultTimezone,
        mealDurationMins: input.shf_meal_duration_mins,
        mealStartOffsetMins: input.shf_meal_start_offset_mins,
        shortBreakDurationMins: input.shf_short_break_duration_mins,
        sec7Authorized: input.sec7Authorized,
        sec7ExceptionReason: input.shf_sec7_exception_reason,
        actorGroup,
      });

      if (!evaluation.allowed) {
        const failed = !evaluation.mealValidation.allowed
          ? evaluation.mealValidation
          : evaluation.shortBreakValidation;
        throw new ModuleError(
          failed.httpStatus === 200 ? 422 : failed.httpStatus,
          failed.code,
          failed.summary
        );
      }

      const formattedName = formatShiftPolicyDisplayName(
        input.shf_name,
        input.shf_start_local,
        input.shf_end_local
      );

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [existing] = await tx
          .select()
          .from(shiftPolicies)
          .where(
            and(
              eq(shiftPolicies.polOrgId, orgId),
              eq(shiftPolicies.polIsDefault, true)
            )
          )
          .limit(1);

        let policyId: string;
        if (existing) {
          policyId = existing.polId;
          await tx
            .update(shiftPolicies)
            .set({
              polName: formattedName,
              polPromptMode: input.pol_prompt_mode,
              polMealMinMins: input.shf_meal_duration_mins,
              polMealMaxOffsetMins: input.shf_meal_start_offset_mins,
              polShortBreakMins: input.shf_short_break_duration_mins,
              polUpdatedAt: sql`now()`,
            })
            .where(eq(shiftPolicies.polId, existing.polId));
        } else {
          const [created] = await tx
            .insert(shiftPolicies)
            .values({
              polOrgId: orgId,
              polName: formattedName,
              polIsDefault: true,
              polIanaTimezone: ctx.activeOrg!.orgDefaultTimezone,
              polPromptMode: input.pol_prompt_mode,
              polMealMinMins: input.shf_meal_duration_mins,
              polMealMaxOffsetMins: input.shf_meal_start_offset_mins,
              polShortBreakMins: input.shf_short_break_duration_mins,
              polShortBreakCount: 2,
            })
            .returning({ polId: shiftPolicies.polId });
          policyId = created.polId;
        }

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "SHIFT_POLICY_UPDATED",
          entityTable: "shift_policies",
          entityId: policyId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: existing
            ? {
                pol_name: existing.polName,
                pol_prompt_mode: existing.polPromptMode,
                pol_meal_min_mins: existing.polMealMinMins,
                pol_short_break_mins: existing.polShortBreakMins,
              }
            : null,
          afterJson: {
            pol_name: formattedName,
            pol_prompt_mode: input.pol_prompt_mode,
            pol_meal_min_mins: input.shf_meal_duration_mins,
            pol_meal_max_offset_mins: input.shf_meal_start_offset_mins,
            pol_short_break_mins: input.shf_short_break_duration_mins,
            sec7_exception_reason: input.sec7Authorized
              ? input.shf_sec7_exception_reason
              : "NONE",
            nsd_payable_mins: evaluation.nsd.netPayableNsdMins,
            summary: `Saved global shift policy "${formattedName}" (${input.pol_prompt_mode}, meal ${input.shf_meal_duration_mins}m, short break ${input.shf_short_break_duration_mins}m).`,
          },
        });

        return {
          ok: true as const,
          message: `Saved global shift policy "${input.shf_name}" (${input.shf_start_local}–${input.shf_end_local}, ${evaluation.mealValidation.resolvedBreakType}, net NSD ${evaluation.nsd.netPayableNsdMins}m).`,
        };
      });
    }

    case "UPDATE_WEBHOOK_CONFIG": {
      if (!ctx.entitlements!.canUseWebhooks) {
        throw new ModuleError(
          403,
          "403_ENTITLEMENT_REQUIRED",
          "403 Forbidden: Outbound presence webhooks are not enabled in organization_entitlements."
        );
      }

      const urlCheck = validateWebhookEndpoint(input.pol_webhook_url);
      if (!urlCheck.ok) {
        throw new ModuleError(422, urlCheck.code, urlCheck.message);
      }

      return withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [existing] = await tx
          .select()
          .from(shiftPolicies)
          .where(
            and(
              eq(shiftPolicies.polOrgId, orgId),
              eq(shiftPolicies.polIsDefault, true)
            )
          )
          .limit(1);

        let policyId: string;
        if (existing) {
          policyId = existing.polId;
          await tx
            .update(shiftPolicies)
            .set({
              polWebhookProvider: input.pol_webhook_provider,
              polWebhookUrl: urlCheck.normalizedUrl,
              polWebhookEnabled: input.pol_webhook_enabled,
              polWebhookEventsJson: { ...input.pol_webhook_events },
              polUpdatedAt: sql`now()`,
            })
            .where(eq(shiftPolicies.polId, existing.polId));
        } else {
          const [created] = await tx
            .insert(shiftPolicies)
            .values({
              polOrgId: orgId,
              polName: "Day Operations Shift (09:00–18:00)",
              polIsDefault: true,
              polIanaTimezone: ctx.activeOrg!.orgDefaultTimezone,
              polWebhookProvider: input.pol_webhook_provider,
              polWebhookUrl: urlCheck.normalizedUrl,
              polWebhookEnabled: input.pol_webhook_enabled,
              polWebhookEventsJson: { ...input.pol_webhook_events },
            })
            .returning({ polId: shiftPolicies.polId });
          policyId = created.polId;
        }

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "PRESENCE_WEBHOOK_CONFIG_UPDATED",
          entityTable: "shift_policies",
          entityId: policyId,
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: existing
            ? {
                pol_webhook_provider: existing.polWebhookProvider,
                pol_webhook_enabled: existing.polWebhookEnabled,
              }
            : null,
          afterJson: {
            pol_webhook_provider: input.pol_webhook_provider,
            pol_webhook_host: urlCheck.hostname,
            pol_webhook_enabled: input.pol_webhook_enabled,
            summary: `Updated ${input.pol_webhook_provider} outbound presence webhook (${urlCheck.hostname}, enabled=${String(input.pol_webhook_enabled)}).`,
          },
        });

        return {
          ok: true as const,
          message: `Saved ${input.pol_webhook_provider} webhook config (${urlCheck.hostname}).`,
        };
      });
    }

    case "DISPATCH_TEST_WEBHOOK": {
      if (!ctx.entitlements!.canUseWebhooks) {
        throw new ModuleError(
          403,
          "403_ENTITLEMENT_REQUIRED",
          "403 Forbidden: Outbound presence webhooks are not enabled in organization_entitlements."
        );
      }

      const queued = await withTenantContext(orgId, async (tx) => {
        await assertTenantEntitlementWritable(tx, orgId, {
          actorUsrId: ctx.user.id,
          requestMeta,
        });

        const [policy] = await tx
          .select()
          .from(shiftPolicies)
          .where(
            and(
              eq(shiftPolicies.polOrgId, orgId),
              eq(shiftPolicies.polIsDefault, true)
            )
          )
          .limit(1);

        const targetUrl =
          input.pol_webhook_url?.trim() || policy?.polWebhookUrl || "";
        const provider: WebhookProvider =
          input.pol_webhook_provider ??
          (policy?.polWebhookProvider === "SLACK" ? "SLACK" : "MS_TEAMS");

        const urlCheck = validateWebhookEndpoint(targetUrl);
        if (!urlCheck.ok) {
          throw new ModuleError(422, urlCheck.code, urlCheck.message);
        }

        const serverNow = await queryServerNowUtc(tx);
        const shiftDateIso = formatUtcDateToLocalDateIso(
          serverNow,
          ctx.activeOrg!.orgDefaultTimezone
        );

        const dto = buildSpiStrippedPresenceDto(
          {
            eventType: "WEBHOOK_TEST_PING",
            displayName: ctx.employee?.empLegalFullName ?? ctx.user.name,
            presenceStatus: "WORKING",
            expectedReturnTime: null,
            shiftDate: shiftDateIso,
            emittedAtUtc: serverNow.toISOString(),
          },
          ctx.employee?.empOuName ?? "Operations"
        );

        const enqueued = await enqueueOutboxJob(tx, {
          orgId,
          jobType: "PRESENCE_WEBHOOK_DISPATCH",
          idempotencyKey: `whk-test:${orgId}:${randomUUID()}`,
          payloadJson: {
            provider,
            endpointHost: urlCheck.hostname,
            eventType: "WEBHOOK_TEST_PING",
            dto,
          },
        });

        await writeAuditLog(tx, {
          orgId,
          actorUsrId: ctx.user.id,
          actorMemId: memId,
          actorType: "HUMAN",
          action: "PRESENCE_WEBHOOK_TEST_ENQUEUED",
          entityTable: "outbox_jobs",
          entityId: enqueued.obxId ?? "deduplicated",
          ouId: ctx.employee?.empOuId ?? null,
          outcome: "ALLOWED",
          requestMeta,
          beforeJson: null,
          afterJson: {
            provider,
            endpoint_host: urlCheck.hostname,
            event_type: "WEBHOOK_TEST_PING",
            summary: `Enqueued SPI-stripped 7-key test webhook to ${urlCheck.hostname} (${provider}).`,
          },
        });

        return {
          obxId: enqueued.obxId,
          hostname: urlCheck.hostname,
          provider,
        };
      });

      if (queued.obxId) {
        await dispatchConsoleOutboxJobs(orgId, { jobIds: [queued.obxId] });
      }

      return {
        ok: true as const,
        obxId: queued.obxId,
        message: `Enqueued SPI-stripped 7-key test webhook for ${queued.hostname} (${queued.provider}) in outbox_jobs.`,
      };
    }
  }
}

/**
 * Persists employee `shift_schedules` or Scoped HRBP / Owner Sec. 7 shortened
 * meal exceptions reusing `validateShiftBreakPolicy()` and
 * `evaluateTeamShiftSchedule()` verbatim.
 */
export async function executeAttendanceScheduleAction(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof attendanceScheduleActionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly shfId: string; readonly message: string }> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [empRows, unitRows, [defaultPolicy]] = await Promise.all([
      tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
      tx
        .select()
        .from(orgUnits)
        .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
      tx
        .select()
        .from(shiftPolicies)
        .where(
          and(
            eq(shiftPolicies.polOrgId, orgId),
            eq(shiftPolicies.polIsDefault, true)
          )
        )
        .limit(1),
    ]);

    const targetEmp = empRows.find((e) => e.empId === input.empId);
    if (!targetEmp || targetEmp.empLifecycleStatus === "TERMINATED") {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target active employee could not be found."
      );
    }

    const targetUnit = unitRows.find((u) => u.ouId === targetEmp.empOuId);
    if (!targetUnit) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target employee organization unit could not be found."
      );
    }

    if (input.action === "AUTHORIZE_OU_SHORTENED_MEAL") {
      if (!ctx.capabilities.has("attendance.shortened_meal.authorize")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} cannot authorize Labor Code Sec. 7 shortened meals.`
        );
      }
      requireAal2(ctx);
      assertOuScope(ctx, targetUnit.ouMaterializedPath);

      const parsedPolicy = parseShiftPolicyDisplayName(
        defaultPolicy?.polName ?? "Day Operations Shift (09:00–18:00)"
      );
      const timezone =
        targetEmp.empWorkTimezone || ctx.activeOrg!.orgDefaultTimezone;
      const shiftDurationMins = computeShiftDurationMins(
        parsedPolicy.shf_start_local,
        parsedPolicy.shf_end_local
      );

      const validation = validateShiftBreakPolicy({
        shiftStartLocal: parsedPolicy.shf_start_local,
        shiftDurationMins,
        ianaTimezone: timezone,
        breakCategory: "MEAL",
        mealDurationMins: input.mealDurationMins,
        mealStartOffsetMins: input.mealStartOffsetMins,
        requestedIsPaid: false,
        actorGroup: resolveBreakValidatorActorGroup(ctx.memberContext!),
        sec7ExceptionReason: input.sec7ExceptionReason,
      });

      if (!validation.allowed) {
        throw new ModuleError(
          validation.httpStatus === 200 ? 422 : validation.httpStatus,
          validation.code,
          validation.summary
        );
      }

      const serverNow = await queryServerNowUtc(tx);
      const shiftDateIso = formatUtcDateToLocalDateIso(serverNow, timezone);
      const windowUtc = resolveShiftWindowUtc(
        shiftDateIso,
        parsedPolicy.shf_start_local,
        parsedPolicy.shf_end_local,
        timezone
      );

      const isShortenedPaid = validation.isPaid === true;
      const reasonValue =
        input.mealDurationMins < 60 ? input.sec7ExceptionReason : null;

      const [saved] = await tx
        .insert(shiftSchedules)
        .values({
          shfOrgId: orgId,
          shfEmpId: targetEmp.empId,
          shfPolId: defaultPolicy?.polId ?? null,
          shfShiftDate: shiftDateIso,
          shfName: parsedPolicy.shf_name,
          shfIanaTimezone: timezone,
          shfStartAtUtc: windowUtc.startAtUtc,
          shfEndAtUtc: windowUtc.endAtUtc,
          shfMealStartOffsetMins: input.mealStartOffsetMins,
          shfMealDurationMins: input.mealDurationMins,
          shfMealIsPaid: isShortenedPaid,
          shfSec7ExceptionReason: reasonValue,
          shfShortBreak1OffsetMins: 120,
          shfShortBreak1DurationMins: defaultPolicy?.polShortBreakMins ?? 15,
          shfShortBreak2OffsetMins: 390,
          shfShortBreak2DurationMins: defaultPolicy?.polShortBreakMins ?? 15,
          shfUpdatedByMemId: memId,
        })
        .onConflictDoUpdate({
          target: [
            shiftSchedules.shfOrgId,
            shiftSchedules.shfEmpId,
            shiftSchedules.shfShiftDate,
          ],
          set: {
            shfMealStartOffsetMins: input.mealStartOffsetMins,
            shfMealDurationMins: input.mealDurationMins,
            shfMealIsPaid: isShortenedPaid,
            shfSec7ExceptionReason: reasonValue,
            shfUpdatedByMemId: memId,
            shfUpdatedAt: sql`now()`,
          },
        })
        .returning({ shfId: shiftSchedules.shfId });

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "OU_SHORTENED_MEAL_AUTHORIZED",
        entityTable: "shift_schedules",
        entityId: saved.shfId,
        ouId: targetEmp.empOuId,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: null,
        afterJson: {
          emp_id: targetEmp.empId,
          meal_duration_mins: input.mealDurationMins,
          meal_is_paid: isShortenedPaid,
          sec7_exception_reason: reasonValue,
          summary: `Authorized ${input.mealDurationMins}m paid Sec. 7 shortened meal (${reasonValue ?? "REGULAR"}) for ${targetEmp.empLegalFullName} (${targetUnit.ouMaterializedPath}).`,
        },
      });

      return {
        ok: true as const,
        shfId: saved.shfId,
        message: validation.summary,
      };
    }

    // SAVE_SHIFT_SCHEDULE
    if (!ctx.capabilities.has("attendance.shifts.schedule")) {
      throw new AuthzError(
        403,
        "403_CAPABILITY_REQUIRED",
        `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks attendance.shifts.schedule.`
      );
    }

    if (ctx.isGlobalScope) {
      // Global HR / Owner permitted across tenant
    } else if (ctx.isOuScopedHr) {
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    } else {
      await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
    }

    const timezone =
      targetEmp.empWorkTimezone || ctx.activeOrg!.orgDefaultTimezone;
    const evaluation = evaluateTeamShiftSchedule({
      actor: ctx.memberContext!,
      targetEmpId: targetEmp.empId,
      employees: mapEmployeesToAuthzNodes(empRows),
      orgUnits: unitRows.map((u) => ({
        ou_id: u.ouId,
        ou_org_id: u.ouOrgId,
        ou_parent_id: u.ouParentOuId,
        ou_name: u.ouName,
        ou_slug: u.ouSlug,
        ou_materialized_path: u.ouMaterializedPath,
        ou_depth: u.ouDepth,
        ou_is_root: u.ouIsRoot,
      })),
      shiftStartLocal: input.shf_start_local,
      shiftEndLocal: input.shf_end_local,
      ianaTimezone: timezone,
      break1StartOffsetMins: input.brk1_start_offset_mins,
      break1DurationMins: input.brk1_duration_mins,
      break1RequestedIsPaid: input.brk1_requested_is_paid,
      mealStartOffsetMins: input.meal_start_offset_mins,
      mealDurationMins: input.meal_duration_mins,
      mealRequestedIsPaid: input.meal_requested_is_paid,
      sec7ExceptionReason: input.sec7_exception_reason,
      break2StartOffsetMins: input.brk2_start_offset_mins,
      break2DurationMins: input.brk2_duration_mins,
      break2RequestedIsPaid: input.brk2_requested_is_paid,
    });

    if (!evaluation.ok) {
      throw new ModuleError(
        evaluation.httpStatus === 200 ? 422 : evaluation.httpStatus,
        evaluation.code,
        evaluation.message
      );
    }

    const windowUtc = resolveShiftWindowUtc(
      input.shiftDate,
      input.shf_start_local,
      input.shf_end_local,
      timezone
    );
    const mealIsPaid = evaluation.mealValidation.isPaid === true;
    const sec7Reason =
      input.meal_duration_mins < 60 ? input.sec7_exception_reason : null;

    const [saved] = await tx
      .insert(shiftSchedules)
      .values({
        shfOrgId: orgId,
        shfEmpId: targetEmp.empId,
        shfPolId: defaultPolicy?.polId ?? null,
        shfShiftDate: input.shiftDate,
        shfName: input.shf_name.trim(),
        shfIanaTimezone: timezone,
        shfStartAtUtc: windowUtc.startAtUtc,
        shfEndAtUtc: windowUtc.endAtUtc,
        shfMealStartOffsetMins: input.meal_start_offset_mins,
        shfMealDurationMins: input.meal_duration_mins,
        shfMealIsPaid: mealIsPaid,
        shfSec7ExceptionReason: sec7Reason,
        shfShortBreak1OffsetMins: input.brk1_start_offset_mins,
        shfShortBreak1DurationMins: input.brk1_duration_mins,
        shfShortBreak2OffsetMins: input.brk2_start_offset_mins,
        shfShortBreak2DurationMins: input.brk2_duration_mins,
        shfUpdatedByMemId: memId,
      })
      .onConflictDoUpdate({
        target: [
          shiftSchedules.shfOrgId,
          shiftSchedules.shfEmpId,
          shiftSchedules.shfShiftDate,
        ],
        set: {
          shfName: input.shf_name.trim(),
          shfStartAtUtc: windowUtc.startAtUtc,
          shfEndAtUtc: windowUtc.endAtUtc,
          shfMealStartOffsetMins: input.meal_start_offset_mins,
          shfMealDurationMins: input.meal_duration_mins,
          shfMealIsPaid: mealIsPaid,
          shfSec7ExceptionReason: sec7Reason,
          shfShortBreak1OffsetMins: input.brk1_start_offset_mins,
          shfShortBreak1DurationMins: input.brk1_duration_mins,
          shfShortBreak2OffsetMins: input.brk2_start_offset_mins,
          shfShortBreak2DurationMins: input.brk2_duration_mins,
          shfUpdatedByMemId: memId,
          shfUpdatedAt: sql`now()`,
        },
      })
      .returning({ shfId: shiftSchedules.shfId });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SHIFT_SCHEDULE_SAVED",
      entityTable: "shift_schedules",
      entityId: saved.shfId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        shf_emp_id: targetEmp.empId,
        shf_shift_date: input.shiftDate,
        shf_window_local: `${input.shf_start_local}–${input.shf_end_local}`,
        meal_duration_mins: input.meal_duration_mins,
        meal_is_paid: mealIsPaid,
        nsd_payable_mins: evaluation.nsd.netPayableNsdMins,
        summary: `Scheduled ${targetEmp.empLegalFullName} (${input.shiftDate}, ${input.shf_start_local}–${input.shf_end_local}, NSD ${evaluation.nsd.netPayableNsdMins}m).`,
      },
    });

    return {
      ok: true as const,
      shfId: saved.shfId,
      message: evaluation.message,
    };
  });
}

/**
 * Server-UTC Attendance & Break Punch Handler (`CLOCK_IN`, `START_SHORT_BREAK`,
 * `START_MEAL_BREAK`, `BACK_TO_WORK`, `CLOCK_OUT`, `FLAG_OVERBREAK`).
 *
 * Uses strictly PostgreSQL `now()` (unconditionally ignoring client clock
 * timestamps via `resolveAuthoritativePunchTimestamp()`), enforces
 * `att_idempotency_key` deduplication, anchors overnight shifts to start-date
 * `att_shift_date`, calculates Labor Code Art. 86 NSD via
 * `computeUtcNsdMinutes()`, supports *Pan American* interrupted-meal
 * reclassification (`brk_is_duty_free = false` -> `brk_is_paid = true`), and
 * enqueues strictly 7-key SPI-stripped presence payloads into `outbox_jobs`.
 */
export async function recordAttendancePunch(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof attendancePunchSchema>,
  requestMeta: TrustedRequestMeta,
  rawClientBody: Record<string, unknown> = {}
): Promise<{
  readonly ok: true;
  readonly attId: string;
  readonly presenceStatus: OperationalPresenceStatus;
  readonly authoritativeUtcIso: string;
  readonly ignoredClientClockFields: readonly string[];
  readonly nsdPayableMins: number;
  readonly deduplicated: boolean;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);
  const isSelfTarget =
    !input.targetEmpId || input.targetEmpId === ctx.employee?.empId;
  const targetEmpId = input.targetEmpId ?? ctx.employee?.empId ?? "";

  if (!targetEmpId) {
    throw new ModuleError(
      422,
      "422_EMPLOYEE_CONTEXT_REQUIRED",
      "No active employee profile is linked to this membership."
    );
  }

  if (isSelfTarget && input.action === "FLAG_OVERBREAK") {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      "FLAG_OVERBREAK requires supervisor break-monitoring capability."
    );
  }

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // 1. Authoritative server UTC clock directly from PostgreSQL now()
    const serverNow = await queryServerNowUtc(tx);
    const authoritative = resolveAuthoritativePunchTimestamp(
      rawClientBody,
      serverNow
    );

    // 2. Idempotency deduplication when caller supplies att_idempotency_key
    if (input.idempotencyKey) {
      const [existingIdem] = await tx
        .select()
        .from(attendanceLogs)
        .where(
          and(
            eq(attendanceLogs.attOrgId, orgId),
            eq(attendanceLogs.attIdempotencyKey, input.idempotencyKey)
          )
        )
        .limit(1);

      if (existingIdem) {
        return {
          ok: true as const,
          attId: existingIdem.attId,
          presenceStatus: existingIdem.attPresenceStatus,
          authoritativeUtcIso: authoritative.authoritativeUtcIso,
          ignoredClientClockFields: authoritative.ignoredClientClockFields,
          nsdPayableMins: existingIdem.attNsdPayableMins,
          deduplicated: true,
          queuedOutboxId: null as string | null,
          message: `Deduplicated punch via att_idempotency_key (${existingIdem.attPresenceStatus}).`,
        };
      }
    }

    const [[targetEmp], [defaultPolicy]] = await Promise.all([
      tx
        .select()
        .from(employees)
        .where(
          and(eq(employees.empOrgId, orgId), eq(employees.empId, targetEmpId))
        )
        .limit(1),
      tx
        .select()
        .from(shiftPolicies)
        .where(
          and(
            eq(shiftPolicies.polOrgId, orgId),
            eq(shiftPolicies.polIsDefault, true)
          )
        )
        .limit(1),
    ]);

    if (!targetEmp || targetEmp.empLifecycleStatus === "TERMINATED") {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target active employee could not be found."
      );
    }

    const [targetUnit] = await tx
      .select()
      .from(orgUnits)
      .where(eq(orgUnits.ouId, targetEmp.empOuId))
      .limit(1);

    if (!isSelfTarget) {
      if (!ctx.capabilities.has("attendance.breaks.monitor")) {
        throw new AuthzError(
          403,
          "403_CAPABILITY_REQUIRED",
          `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks attendance.breaks.monitor.`
        );
      }
      if (ctx.isGlobalScope) {
        // Allowed
      } else if (ctx.isOuScopedHr && targetUnit) {
        assertOuScope(ctx, targetUnit.ouMaterializedPath);
      } else {
        await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
      }
    }

    const timezone =
      targetEmp.empWorkTimezone ||
      defaultPolicy?.polIanaTimezone ||
      ctx.activeOrg!.orgDefaultTimezone;
    const localTodayIso = formatUtcDateToLocalDateIso(serverNow, timezone);

    // Fetch latest attendance log & matching schedule
    const [latestAttRows, scheduleRows] = await Promise.all([
      tx
        .select()
        .from(attendanceLogs)
        .where(
          and(
            eq(attendanceLogs.attOrgId, orgId),
            eq(attendanceLogs.attEmpId, targetEmp.empId)
          )
        )
        .orderBy(desc(attendanceLogs.attUpdatedAt))
        .limit(1),
      tx
        .select()
        .from(shiftSchedules)
        .where(
          and(
            eq(shiftSchedules.shfOrgId, orgId),
            eq(shiftSchedules.shfEmpId, targetEmp.empId)
          )
        )
        .orderBy(desc(shiftSchedules.shfShiftDate))
        .limit(5),
    ]);

    const latestAtt = latestAttRows[0] ?? null;
    const activeShiftLog =
      latestAtt && latestAtt.attPresenceStatus !== "OFF_SHIFT"
        ? latestAtt
        : null;
    const currentStatus: OperationalPresenceStatus =
      activeShiftLog?.attPresenceStatus ?? "OFF_SHIFT";

    if (isSelfTarget && input.action !== "FLAG_OVERBREAK") {
      const decision = evaluateSelfPresencePunch({
        actor: ctx.memberContext!,
        targetEmpId: targetEmp.empId,
        isAttendanceTracked: targetEmp.empIsAttendanceTracked,
        currentStatus,
        action: input.action,
      });
      if (!decision.ok) {
        throw new ModuleError(decision.httpStatus, decision.code, decision.message);
      }
    } else if (!targetEmp.empIsAttendanceTracked) {
      throw new ModuleError(
        422,
        "422_EMPLOYEE_ATTENDANCE_EXEMPT",
        `${targetEmp.empLegalFullName} is marked attendance-exempt (emp_is_attendance_tracked = false).`
      );
    }

    // Resolve active schedule (for overnight shift-date anchoring)
    const activeSchedule =
      scheduleRows.find(
        (s) =>
          serverNow.getTime() >= s.shfStartAtUtc.getTime() - 2 * 3_600_000 &&
          serverNow.getTime() <= s.shfEndAtUtc.getTime() + 4 * 3_600_000
      ) ??
      scheduleRows.find((s) => s.shfShiftDate === localTodayIso) ??
      scheduleRows[0] ??
      null;

    const anchoredShiftDate =
      activeShiftLog?.attShiftDate ??
      activeSchedule?.shfShiftDate ??
      localTodayIso;
    const idempotencyKey =
      input.idempotencyKey ?? `att-${targetEmp.empId}-${randomUUID()}`;

    let attRow = activeShiftLog;
    let nextStatus: OperationalPresenceStatus = currentStatus;
    let expectedReturnAt: Date | null = null;
    let emittedWebhookEvent: WebhookPresenceEventType | null = null;
    let nsdPayableMins = attRow?.attNsdPayableMins ?? 0;

    if (input.action === "CLOCK_IN") {
      nextStatus = "WORKING";
      const [inserted] = await tx
        .insert(attendanceLogs)
        .values({
          attOrgId: orgId,
          attEmpId: targetEmp.empId,
          attOuId: targetEmp.empOuId,
          attShfId: activeSchedule?.shfId ?? null,
          attShiftDate: anchoredShiftDate,
          attIanaTimezone: timezone,
          attPresenceStatus: "WORKING",
          attClockInAt: serverNow,
          attExpectedReturnAt: null,
          attNsdPayableMins: 0,
          attOverbreakMins: 0,
          attIdempotencyKey: idempotencyKey,
        })
        .returning();
      attRow = inserted;
    } else {
      // Ensure an open shift row exists for floor transitions (or auto-open for supervisor override)
      if (!attRow) {
        if (isSelfTarget) {
          throw new ModuleError(
            409,
            "409_SHIFT_NOT_STARTED",
            "Clock in first before starting a break, meal, or clocking out."
          );
        }
        const [opened] = await tx
          .insert(attendanceLogs)
          .values({
            attOrgId: orgId,
            attEmpId: targetEmp.empId,
            attOuId: targetEmp.empOuId,
            attShfId: activeSchedule?.shfId ?? null,
            attShiftDate: anchoredShiftDate,
            attIanaTimezone: timezone,
            attPresenceStatus: "WORKING",
            attClockInAt: serverNow,
            attIdempotencyKey: idempotencyKey,
          })
          .returning();
        attRow = opened;
      }

      const openBreaks = await tx
        .select()
        .from(breakLogs)
        .where(
          and(
            eq(breakLogs.brkOrgId, orgId),
            eq(breakLogs.brkAttId, attRow.attId),
            isNull(breakLogs.brkEndedAt)
          )
        )
        .orderBy(desc(breakLogs.brkStartedAt));

      const closeOpenBreaks = async (dutyFreeOverride?: boolean) => {
        let addedOverbreak = 0;
        for (const brk of openBreaks) {
          const elapsedMins = Math.max(
            0,
            Math.round((serverNow.getTime() - brk.brkStartedAt.getTime()) / 60_000)
          );
          const overbreakMins = Math.max(
            0,
            elapsedMins - brk.brkPlannedDurationMins
          );
          addedOverbreak += overbreakMins;

          // Pan American rule: interrupted meal (`brk_is_duty_free = false`)
          // is reclassified as compensable (`brk_is_paid = true`) to satisfy
          // Labor Code Art. 85 & DB constraint `chk_brk_paid_statutory_lock`.
          const isMealBreak =
            brk.brkType === "MEAL_REGULAR_UNPAID" ||
            brk.brkType === "MEAL_SHORTENED_PAID";
          const nextDutyFree =
            isMealBreak && dutyFreeOverride === false
              ? false
              : brk.brkIsDutyFree;
          const nextIsPaid =
            brk.brkType === "MEAL_REGULAR_UNPAID" && !nextDutyFree
              ? true
              : brk.brkIsPaid;

          await tx
            .update(breakLogs)
            .set({
              brkEndedAt: serverNow,
              brkOverbreakMins: overbreakMins,
              brkIsDutyFree: nextDutyFree,
              brkIsPaid: nextIsPaid,
            })
            .where(eq(breakLogs.brkId, brk.brkId));
        }
        return addedOverbreak;
      };

      if (input.action === "START_SHORT_BREAK") {
        await closeOpenBreaks();
        const plannedMins = defaultPolicy?.polShortBreakMins ?? 15;
        expectedReturnAt = new Date(serverNow.getTime() + plannedMins * 60_000);
        nextStatus = "ON_SHORT_BREAK";
        emittedWebhookEvent = "BREAK_STARTED";

        await tx.insert(breakLogs).values({
          brkOrgId: orgId,
          brkAttId: attRow.attId,
          brkEmpId: targetEmp.empId,
          brkType: "SHORT_BREAK_PAID",
          brkIsPaid: true,
          brkIsDutyFree: true,
          brkPlannedDurationMins: plannedMins,
          brkStartedAt: serverNow,
        });

        await tx
          .update(attendanceLogs)
          .set({
            attPresenceStatus: "ON_SHORT_BREAK",
            attExpectedReturnAt: expectedReturnAt,
            attUpdatedAt: serverNow,
          })
          .where(eq(attendanceLogs.attId, attRow.attId));
      } else if (input.action === "START_MEAL_BREAK") {
        await closeOpenBreaks();
        const mealMins =
          activeSchedule?.shfMealDurationMins ??
          defaultPolicy?.polMealMinMins ??
          60;
        const isShortenedMeal = mealMins < 60;
        const isDutyFree = input.brkIsDutyFree !== false;
        const isPaid = isShortenedMeal || !isDutyFree;
        expectedReturnAt = new Date(serverNow.getTime() + mealMins * 60_000);
        nextStatus = "ON_MEAL_BREAK";
        emittedWebhookEvent = "BREAK_STARTED";

        await tx.insert(breakLogs).values({
          brkOrgId: orgId,
          brkAttId: attRow.attId,
          brkEmpId: targetEmp.empId,
          brkType: isShortenedMeal
            ? "MEAL_SHORTENED_PAID"
            : "MEAL_REGULAR_UNPAID",
          brkIsPaid: isPaid,
          brkIsDutyFree: isDutyFree,
          brkPlannedDurationMins: mealMins,
          brkStartedAt: serverNow,
          brkSec7ExceptionReason: isShortenedMeal
            ? activeSchedule?.shfSec7ExceptionReason ?? "CONTINUOUS_16H_OPS"
            : null,
        });

        await tx
          .update(attendanceLogs)
          .set({
            attPresenceStatus: "ON_MEAL_BREAK",
            attExpectedReturnAt: expectedReturnAt,
            attUpdatedAt: serverNow,
          })
          .where(eq(attendanceLogs.attId, attRow.attId));
      } else if (input.action === "BACK_TO_WORK") {
        const addedOverbreak = await closeOpenBreaks(input.brkIsDutyFree);
        nextStatus = "WORKING";
        emittedWebhookEvent = "BACK_TO_WORK";

        await tx
          .update(attendanceLogs)
          .set({
            attPresenceStatus: "WORKING",
            attExpectedReturnAt: null,
            attOverbreakMins: attRow.attOverbreakMins + addedOverbreak,
            attUpdatedAt: serverNow,
          })
          .where(eq(attendanceLogs.attId, attRow.attId));
      } else if (input.action === "FLAG_OVERBREAK") {
        nextStatus = "OVERBREAK";
        emittedWebhookEvent = "OVERBREAK_ALERT";
        const nextOverbreakMins = Math.max(attRow.attOverbreakMins, 5);
        await tx
          .update(attendanceLogs)
          .set({
            attPresenceStatus: "OVERBREAK",
            attOverbreakMins: nextOverbreakMins,
            attUpdatedAt: serverNow,
          })
          .where(eq(attendanceLogs.attId, attRow.attId));
      } else if (input.action === "CLOCK_OUT") {
        const addedOverbreak = await closeOpenBreaks(input.brkIsDutyFree);
        nextStatus = "OFF_SHIFT";

        // Compute authoritative Labor Code Art. 86 NSD minutes over UTC timestamps
        const allBreaks = await tx
          .select()
          .from(breakLogs)
          .where(
            and(
              eq(breakLogs.brkOrgId, orgId),
              eq(breakLogs.brkAttId, attRow.attId)
            )
          );

        const unpaidDutyFreeMeals = allBreaks
          .filter(
            (b) =>
              b.brkType === "MEAL_REGULAR_UNPAID" &&
              b.brkIsDutyFree &&
              !b.brkIsPaid &&
              b.brkEndedAt !== null
          )
          .map((b) => ({
            startUtcIso: b.brkStartedAt.toISOString(),
            endUtcIso: b.brkEndedAt!.toISOString(),
          }));

        const clockInIso = (attRow.attClockInAt ?? serverNow).toISOString();
        const nsdCalc = computeUtcNsdMinutes({
          clockInUtcIso: clockInIso,
          clockOutUtcIso: serverNow.toISOString(),
          ianaTimezone: attRow.attIanaTimezone,
          unpaidMealWindowsUtc: unpaidDutyFreeMeals,
        });
        nsdPayableMins = nsdCalc.netPayableNsdMins;

        await tx
          .update(attendanceLogs)
          .set({
            attPresenceStatus: "OFF_SHIFT",
            attClockOutAt: serverNow,
            attExpectedReturnAt: null,
            attNsdPayableMins: nsdPayableMins,
            attOverbreakMins: attRow.attOverbreakMins + addedOverbreak,
            attUpdatedAt: serverNow,
          })
          .where(eq(attendanceLogs.attId, attRow.attId));

        await evaluateTrialActivationMilestone(
          tx,
          orgId,
          ctx.user.id,
          "SHIFT_PUNCH_COMPLETED",
          requestMeta
        );
      }
    }

    // Enqueue 7-key SPI-stripped presence webhook when enabled & subscribed
    let queuedOutboxId: string | null = null;
    if (
      emittedWebhookEvent &&
      ctx.entitlements!.canUseWebhooks &&
      defaultPolicy?.polWebhookEnabled &&
      defaultPolicy.polWebhookUrl
    ) {
      const subscribedMap = defaultPolicy.polWebhookEventsJson ?? {};
      const eventKey = emittedWebhookEvent as WebhookSubscribedEvent;
      if (subscribedMap[eventKey] !== false) {
        const urlCheck = validateWebhookEndpoint(defaultPolicy.polWebhookUrl);
        if (urlCheck.ok) {
          const dto = buildSpiStrippedPresenceDto(
            {
              eventType: emittedWebhookEvent,
              displayName: targetEmp.empLegalFullName,
              presenceStatus: nextStatus,
              expectedReturnTime: expectedReturnAt
                ? formatUtcDateToLocalHhMm(expectedReturnAt, timezone)
                : null,
              shiftDate: anchoredShiftDate,
              emittedAtUtc: serverNow.toISOString(),
            },
            targetUnit?.ouName ?? "Operations"
          );

          const enqueued = await enqueueOutboxJob(tx, {
            orgId,
            jobType: "PRESENCE_WEBHOOK_DISPATCH",
            idempotencyKey: `whk-presence:${attRow!.attId}:${emittedWebhookEvent}:${serverNow.getTime()}`,
            payloadJson: {
              provider:
                defaultPolicy.polWebhookProvider === "SLACK"
                  ? "SLACK"
                  : "MS_TEAMS",
              endpointHost: urlCheck.hostname,
              eventType: emittedWebhookEvent,
              dto,
            },
          });
          queuedOutboxId = enqueued.obxId;
        }
      }
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: `ATTENDANCE_PUNCH_${input.action}`,
      entityTable: "attendance_logs",
      entityId: attRow!.attId,
      ouId: targetEmp.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { att_presence_status: currentStatus },
      afterJson: {
        att_presence_status: nextStatus,
        att_shift_date: anchoredShiftDate,
        authoritative_utc: authoritative.authoritativeUtcIso,
        ignored_client_clock_fields: authoritative.ignoredClientClockFields,
        nsd_payable_mins: nsdPayableMins,
        summary: `${targetEmp.empLegalFullName} (${targetEmp.empCode}) recorded ${input.action} -> ${nextStatus} at server UTC ${authoritative.authoritativeUtcIso}.`,
      },
    });

    return {
      ok: true as const,
      attId: attRow!.attId,
      presenceStatus: nextStatus,
      authoritativeUtcIso: authoritative.authoritativeUtcIso,
      ignoredClientClockFields: authoritative.ignoredClientClockFields,
      nsdPayableMins,
      deduplicated: false,
      queuedOutboxId,
      realtimeEvent: {
        empId: targetEmp.empId,
        empCode: targetEmp.empCode,
        displayName: targetEmp.empLegalFullName,
        ouId: targetEmp.empOuId,
        presenceStatus: nextStatus,
        expectedReturnLocal: expectedReturnAt
          ? formatUtcDateToLocalHhMm(expectedReturnAt, timezone)
          : null,
        overbreakMins:
          nextStatus === "OVERBREAK"
            ? Math.max(attRow?.attOverbreakMins ?? 0, 5)
            : (attRow?.attOverbreakMins ?? 0),
        updatedAtUtc: authoritative.authoritativeUtcIso,
      },
      message: `Recorded ${input.action} (${nextStatus}) using authoritative PostgreSQL UTC time (${authoritative.authoritativeUtcIso}).`,
    };
  });

  if (outcome.queuedOutboxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [outcome.queuedOutboxId] });
  }

  if (!outcome.deduplicated && "realtimeEvent" in outcome && outcome.realtimeEvent) {
    void publishPresenceEvent({
      orgId,
      ouId: outcome.realtimeEvent.ouId,
      event: {
        eventType: "PRESENCE_UPDATED",
        ...outcome.realtimeEvent,
      },
    });
  }

  return {
    ok: true,
    attId: outcome.attId,
    presenceStatus: outcome.presenceStatus,
    authoritativeUtcIso: outcome.authoritativeUtcIso,
    ignoredClientClockFields: outcome.ignoredClientClockFields,
    nsdPayableMins: outcome.nsdPayableMins,
    deduplicated: outcome.deduplicated,
    message: outcome.message,
  };
}

/**
 * Returns strictly operational presence rows for `GET /api/workspace/presence`
 * (30-second DB polling, zero emails, zero job titles, zero government IDs, zero SPI).
 */
export async function listOperationalPresence(
  ctx: VerifiedSessionContext
): Promise<{
  readonly realtimeMode: RealtimeConnectionMode;
  readonly pollIntervalSeconds: 30;
  readonly serverTimeUtc: string;
  readonly records: readonly OperationalPresenceRowDto[];
}> {
  const { orgId } = assertTenantAttendanceContext(ctx);

  return withTenantContext(orgId, async (tx) => {
    const serverNow = await queryServerNowUtc(tx);
    const [
      empRows,
      unitRows,
      attRows,
      brkRows,
      schRows,
      [defaultPolicy],
      approvedLeaveRows,
    ] = await Promise.all([
        tx
          .select({
            empId: employees.empId,
            empCode: employees.empCode,
            empLegalFullName: employees.empLegalFullName,
            empOuId: employees.empOuId,
            empReportsToEmpId: employees.empReportsToEmpId,
            empLifecycleStatus: employees.empLifecycleStatus,
            empIsAttendanceTracked: employees.empIsAttendanceTracked,
            empWorkTimezone: employees.empWorkTimezone,
          })
          .from(employees)
          .where(
            and(
              eq(employees.empOrgId, orgId),
              eq(employees.empLifecycleStatus, "ACTIVE"),
              eq(employees.empIsAttendanceTracked, true)
            )
          )
          .orderBy(asc(employees.empCode)),
        tx
          .select({
            ouId: orgUnits.ouId,
            ouName: orgUnits.ouName,
            ouMaterializedPath: orgUnits.ouMaterializedPath,
          })
          .from(orgUnits)
          .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
        tx
          .select()
          .from(attendanceLogs)
          .where(eq(attendanceLogs.attOrgId, orgId))
          .orderBy(desc(attendanceLogs.attUpdatedAt)),
        tx
          .select()
          .from(breakLogs)
          .where(and(eq(breakLogs.brkOrgId, orgId), isNull(breakLogs.brkEndedAt))),
        tx
          .select()
          .from(shiftSchedules)
          .where(eq(shiftSchedules.shfOrgId, orgId))
          .orderBy(desc(shiftSchedules.shfShiftDate)),
        tx
          .select()
          .from(shiftPolicies)
          .where(
            and(
              eq(shiftPolicies.polOrgId, orgId),
              eq(shiftPolicies.polIsDefault, true)
            )
          )
          .limit(1),
        tx
          .select({
            lvrEmpId: leaveRequests.lvrEmpId,
            lvrStartDate: leaveRequests.lvrStartDate,
            lvrEndDate: leaveRequests.lvrEndDate,
          })
          .from(leaveRequests)
          .where(
            and(
              eq(leaveRequests.lvrOrgId, orgId),
              eq(leaveRequests.lvrStatus, "APPROVED")
            )
          ),
      ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const reportingSet = new Set(ctx.memberContext?.reportingTreeEmpIds ?? []);
    if (ctx.employee?.empId) {
      reportingSet.add(ctx.employee.empId);
    }

    const visibleEmployees = empRows.filter((emp) => {
      const unit = unitById.get(emp.empOuId);
      if (!unit) return false;

      if (ctx.isGlobalScope) return true;
      if (ctx.isOuScopedHr) {
        try {
          assertOuScope(ctx, unit.ouMaterializedPath);
          return true;
        } catch {
          return false;
        }
      }
      if (ctx.capabilities.has("team.floor.view")) {
        return (
          reportingSet.has(emp.empId) ||
          emp.empOuId === ctx.employee?.empOuId
        );
      }
      if (ctx.capabilities.has("self.presence.view_ou")) {
        return emp.empOuId === ctx.employee?.empOuId;
      }
      return emp.empId === ctx.employee?.empId;
    });

    const latestAttByEmpId = new Map<string, typeof attendanceLogs.$inferSelect>();
    for (const att of attRows) {
      if (!latestAttByEmpId.has(att.attEmpId)) {
        latestAttByEmpId.set(att.attEmpId, att);
      }
    }

    const activeBreakByAttId = new Map(brkRows.map((b) => [b.brkAttId, b]));
    const latestSchByEmpId = new Map<string, typeof shiftSchedules.$inferSelect>();
    for (const sch of schRows) {
      if (!latestSchByEmpId.has(sch.shfEmpId)) {
        latestSchByEmpId.set(sch.shfEmpId, sch);
      }
    }

    const parsedPolicy = parseShiftPolicyDisplayName(
      defaultPolicy?.polName ?? "Day Operations Shift (09:00–18:00)"
    );

    const approvedLeavesByEmpId = new Map<
      string,
      Array<{ readonly lvrStartDate: string; readonly lvrEndDate: string }>
    >();
    for (const lv of approvedLeaveRows) {
      const bucket = approvedLeavesByEmpId.get(lv.lvrEmpId) ?? [];
      bucket.push(lv);
      approvedLeavesByEmpId.set(lv.lvrEmpId, bucket);
    }

    const records: OperationalPresenceRowDto[] = visibleEmployees.map((emp) => {
      const att = latestAttByEmpId.get(emp.empId);
      const sch = latestSchByEmpId.get(emp.empId);
      const activeBrk = att ? activeBreakByAttId.get(att.attId) : undefined;
      const unit = unitById.get(emp.empOuId);
      const tz =
        att?.attIanaTimezone ??
        sch?.shfIanaTimezone ??
        emp.empWorkTimezone ??
        ctx.activeOrg!.orgDefaultTimezone;
      const localTodayIso = formatUtcDateToLocalDateIso(serverNow, tz);
      const empLeaves = approvedLeavesByEmpId.get(emp.empId) ?? [];
      const onApprovedLeave = empLeaves.some(
        (lv) =>
          lv.lvrStartDate <= localTodayIso && lv.lvrEndDate >= localTodayIso
      );

      const schLabel = sch
        ? `${sch.shfName} (${formatUtcDateToLocalHhMm(sch.shfStartAtUtc, tz)}–${formatUtcDateToLocalHhMm(sch.shfEndAtUtc, tz)})`
        : `${parsedPolicy.shf_name} (${parsedPolicy.shf_start_local}–${parsedPolicy.shf_end_local})`;

      return {
        att_id: att?.attId ?? `att-empty-${emp.empId}`,
        att_org_id: orgId,
        att_emp_id: emp.empId,
        emp_code: emp.empCode,
        displayName: emp.empLegalFullName,
        ou_id: emp.empOuId,
        ouName: unit?.ouName ?? "Operations",
        shf_id: sch?.shfId ?? defaultPolicy?.polId ?? "default-shift",
        shf_label: schLabel,
        att_shift_date: att?.attShiftDate ?? localTodayIso,
        att_iana_timezone: tz,
        att_presence_status: att?.attPresenceStatus ?? "OFF_SHIFT",
        att_expected_return_local: att?.attExpectedReturnAt
          ? formatUtcDateToLocalHhMm(att.attExpectedReturnAt, tz)
          : null,
        att_overbreak_mins: att?.attOverbreakMins ?? 0,
        brk_active_id: activeBrk?.brkId ?? null,
        brk_type: activeBrk?.brkType ?? null,
        brk_planned_mins: activeBrk?.brkPlannedDurationMins ?? null,
        onApprovedLeave,
        att_last_updated_utc: (att?.attUpdatedAt ?? serverNow).toISOString(),
      };
    });

    return {
      realtimeMode: resolveRuntimeRealtimeMode().uiMode,
      pollIntervalSeconds: 30 as const,
      serverTimeUtc: serverNow.toISOString(),
      records,
    };
  });
}

/**
 * Submits a self-service DTR correction request onto `attendance_logs`,
 * applying *Pan American* interrupted-meal reclassification when requested.
 */
export async function submitDtrException(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof submitDtrExceptionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly excId: string; readonly message: string }> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);
  if (!ctx.employee) {
    throw new ModuleError(
      422,
      "422_EMPLOYEE_CONTEXT_REQUIRED",
      "An active employee profile is required to submit a DTR correction."
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const empRows = await tx
      .select()
      .from(employees)
      .where(eq(employees.empOrgId, orgId));

    const validation = validateSelfDtrCorrectionSubmission({
      actor: ctx.memberContext!,
      shiftDate: input.shiftDate,
      excType: input.excType,
      requestedAdjustment: input.requestedAdjustment,
      employees: mapEmployeesToAuthzNodes(empRows),
    });

    if (!validation.ok) {
      throw new ModuleError(
        validation.httpStatus,
        validation.code,
        validation.message
      );
    }

    const [existingLog] = await tx
      .select()
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.attOrgId, orgId),
          eq(attendanceLogs.attEmpId, ctx.employee!.empId),
          eq(attendanceLogs.attShiftDate, input.shiftDate)
        )
      )
      .orderBy(desc(attendanceLogs.attCreatedAt))
      .limit(1);

    let attId: string;
    if (existingLog) {
      attId = existingLog.attId;
      await tx
        .update(attendanceLogs)
        .set({
          attExceptionFlag: true,
          attExceptionType: input.excType,
          attExceptionStatus: "PENDING",
          attExceptionNotes: validation.cleanedAdjustment,
          attResolvedByMemId: null,
          attResolvedAt: null,
          attUpdatedAt: sql`now()`,
        })
        .where(eq(attendanceLogs.attId, existingLog.attId));

      // Pan American rule: reclassify meal break on interrupted-meal claim
      if (input.excType === "INTERRUPTED_MEAL") {
        await tx
          .update(breakLogs)
          .set({
            brkIsDutyFree: false,
            brkIsPaid: true,
          })
          .where(
            and(
              eq(breakLogs.brkOrgId, orgId),
              eq(breakLogs.brkAttId, existingLog.attId),
              eq(breakLogs.brkType, "MEAL_REGULAR_UNPAID")
            )
          );

        if (existingLog.attClockInAt && existingLog.attClockOutAt) {
          const recalc = computeUtcNsdMinutes({
            clockInUtcIso: existingLog.attClockInAt.toISOString(),
            clockOutUtcIso: existingLog.attClockOutAt.toISOString(),
            ianaTimezone: existingLog.attIanaTimezone,
            unpaidMealWindowsUtc: [],
          });
          await tx
            .update(attendanceLogs)
            .set({
              attNsdPayableMins: recalc.netPayableNsdMins,
              attUpdatedAt: sql`now()`,
            })
            .where(eq(attendanceLogs.attId, existingLog.attId));
        }
      }
    } else {
      const [created] = await tx
        .insert(attendanceLogs)
        .values({
          attOrgId: orgId,
          attEmpId: ctx.employee!.empId,
          attOuId: ctx.employee!.empOuId,
          attShiftDate: input.shiftDate,
          attIanaTimezone: ctx.activeOrg!.orgDefaultTimezone,
          attPresenceStatus: "OFF_SHIFT",
          attIdempotencyKey: `dtr-exc:${ctx.employee!.empId}:${input.shiftDate}:${randomUUID()}`,
          attExceptionFlag: true,
          attExceptionType: input.excType,
          attExceptionStatus: "PENDING",
          attExceptionNotes: validation.cleanedAdjustment,
        })
        .returning({ attId: attendanceLogs.attId });
      attId = created.attId;
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "DTR_EXCEPTION_SUBMITTED",
      entityTable: "attendance_logs",
      entityId: attId,
      ouId: ctx.employee!.empOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        att_shift_date: input.shiftDate,
        exc_type: input.excType,
        exc_status: "PENDING",
        summary: `Submitted ${validation.typeLabel} DTR correction for ${input.shiftDate} (routed to ${validation.approver.approverName}).`,
      },
    });

    return {
      ok: true as const,
      excId: attId,
      message: `Submitted ${validation.typeLabel} correction for ${input.shiftDate}. ${validation.approver.routingNote}`,
    };
  });
}

/**
 * Resolves a pending DTR exception enforcing `attendance.dtr.resolve_reports`,
 * `assertNotSelfApproval` (`403_SELF_APPROVAL_BLOCKED`), and reporting-tree /
 * OU scope (`403_OUT_OF_REPORTING_TREE` / `403_OUT_OF_OU_SCOPE`).
 */
export async function resolveDtrException(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof resolveDtrExceptionSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly excId: string; readonly message: string }> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);
  if (!ctx.capabilities.has("attendance.dtr.resolve_reports")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks attendance.dtr.resolve_reports.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [attRow] = await tx
      .select()
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.attOrgId, orgId),
          eq(attendanceLogs.attId, input.excId)
        )
      )
      .limit(1);

    if (!attRow || !attRow.attExceptionFlag) {
      throw new ModuleError(
        404,
        "404_DTR_EXCEPTION_NOT_FOUND",
        "DTR exception record could not be found."
      );
    }

    const [[targetEmp], [targetUnit]] = await Promise.all([
      tx
        .select()
        .from(employees)
        .where(eq(employees.empId, attRow.attEmpId))
        .limit(1),
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, attRow.attOuId))
        .limit(1),
    ]);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Target employee for DTR exception could not be found."
      );
    }

    // E-02 Anti-Self-Approval guard
    if (targetEmp.empMemId) {
      assertNotSelfApproval(ctx, targetEmp.empMemId);
    } else if (ctx.employee?.empId === targetEmp.empId) {
      throw new AuthzError(
        403,
        "403_SELF_APPROVAL_BLOCKED",
        "403 Forbidden (403_SELF_APPROVAL_BLOCKED): Anti-Self-Approval blocks resolving your own DTR exception."
      );
    }

    // Role scope check
    if (ctx.isGlobalScope) {
      // Allowed across tenant
    } else if (ctx.isOuScopedHr && targetUnit) {
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    } else {
      await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
    }

    const combinedNote = attRow.attExceptionNotes
      ? `${attRow.attExceptionNotes} | Resolution (${input.decision}): ${input.resolutionNote.trim()}`
      : `Resolution (${input.decision}): ${input.resolutionNote.trim()}`;

    await tx
      .update(attendanceLogs)
      .set({
        attExceptionStatus: input.decision,
        attExceptionNotes: combinedNote,
        attResolvedByMemId: memId,
        attResolvedAt: sql`now()`,
        attUpdatedAt: sql`now()`,
      })
      .where(eq(attendanceLogs.attId, attRow.attId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: `DTR_EXCEPTION_${input.decision}`,
      entityTable: "attendance_logs",
      entityId: attRow.attId,
      ouId: attRow.attOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { att_exception_status: attRow.attExceptionStatus },
      afterJson: {
        att_exception_status: input.decision,
        resolution_note: input.resolutionNote.trim(),
        summary: `${input.decision} DTR exception for ${targetEmp.empLegalFullName} (${attRow.attShiftDate}).`,
      },
    });

    return {
      ok: true as const,
      excId: attRow.attId,
      message: `${input.decision} DTR exception for ${targetEmp.empLegalFullName} (${attRow.attShiftDate}).`,
    };
  });
}

/**
 * Generates an authenticated, OU-scoped, RFC 4180 formula-safe payroll DTR CSV
 * and records a synchronous `audit_logs` entry.
 */
export async function exportPayrollDtrCsv(
  ctx: VerifiedSessionContext,
  options: { readonly periodStart?: string; readonly periodEnd?: string },
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly csv: string;
  readonly filename: string;
  readonly rowCount: number;
}> {
  const { orgId, memId } = assertTenantAttendanceContext(ctx);
  if (!ctx.capabilities.has("operations.floor.view")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks operations.floor.view for payroll DTR export.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    const [attRows, brkRows, empRows, unitRows, approvedLeaveRows] =
      await Promise.all([
        tx
          .select()
          .from(attendanceLogs)
          .where(eq(attendanceLogs.attOrgId, orgId))
          .orderBy(desc(attendanceLogs.attShiftDate), asc(attendanceLogs.attEmpId)),
        tx.select().from(breakLogs).where(eq(breakLogs.brkOrgId, orgId)),
        tx.select().from(employees).where(eq(employees.empOrgId, orgId)),
        tx.select().from(orgUnits).where(eq(orgUnits.ouOrgId, orgId)),
        tx
          .select({
            lvrEmpId: leaveRequests.lvrEmpId,
            lvrStartDate: leaveRequests.lvrStartDate,
            lvrEndDate: leaveRequests.lvrEndDate,
            lvrIsHalfDay: leaveRequests.lvrIsHalfDay,
            lvrIsPaidSnapshot: leaveRequests.lvrIsPaidSnapshot,
            lvpCategory: leavePolicies.lvpCategory,
          })
          .from(leaveRequests)
          .innerJoin(
            leavePolicies,
            eq(leaveRequests.lvrLvpId, leavePolicies.lvpId)
          )
          .where(
            and(
              eq(leaveRequests.lvrOrgId, orgId),
              eq(leaveRequests.lvrStatus, "APPROVED")
            )
          ),
      ]);

    const empById = new Map(empRows.map((e) => [e.empId, e]));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const breaksByAttId = new Map<string, (typeof breakLogs.$inferSelect)[]>();
    for (const brk of brkRows) {
      const bucket = breaksByAttId.get(brk.brkAttId) ?? [];
      bucket.push(brk);
      breaksByAttId.set(brk.brkAttId, bucket);
    }

    // Build per-(empId, date) approved leave day-cent breakdown (strictly non-PII)
    const leaveDaysByEmpDate = new Map<
      string,
      { paidCents: number; unpaidCents: number }
    >();
    const approvedLeaveEntries: Array<{
      readonly empId: string;
      readonly dateIso: string;
    }> = [];

    for (const lv of approvedLeaveRows) {
      const dates = enumerateIsoDatesInRange(lv.lvrStartDate, lv.lvrEndDate);
      const countCalendar = usesCalendarDayCounting(lv.lvpCategory);
      const dayCents = lv.lvrIsHalfDay ? 50 : 100;
      for (const dateIso of dates) {
        if (!countCalendar && dates.length > 1) {
          const dow = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
          if (dow === 0 || dow === 6) continue;
        }
        if (options.periodStart && dateIso < options.periodStart) continue;
        if (options.periodEnd && dateIso > options.periodEnd) continue;
        const key = `${lv.lvrEmpId}:${dateIso}`;
        const existing = leaveDaysByEmpDate.get(key) ?? {
          paidCents: 0,
          unpaidCents: 0,
        };
        if (lv.lvrIsPaidSnapshot) {
          existing.paidCents = Math.min(100, existing.paidCents + dayCents);
        } else {
          existing.unpaidCents = Math.min(100, existing.unpaidCents + dayCents);
        }
        if (!leaveDaysByEmpDate.has(key)) {
          approvedLeaveEntries.push({ empId: lv.lvrEmpId, dateIso });
        }
        leaveDaysByEmpDate.set(key, existing);
      }
    }

    const csvRows: PayrollDtrCsvRow[] = [];
    const emittedLeaveKeys = new Set<string>();

    for (const att of attRows) {
      if (options.periodStart && att.attShiftDate < options.periodStart) continue;
      if (options.periodEnd && att.attShiftDate > options.periodEnd) continue;

      const emp = empById.get(att.attEmpId);
      const unit = unitById.get(att.attOuId);
      if (!emp || !unit) continue;

      if (!ctx.isGlobalScope) {
        try {
          assertOuScope(ctx, unit.ouMaterializedPath);
        } catch {
          continue;
        }
      }

      const breaks = breaksByAttId.get(att.attId) ?? [];
      const paidShortBreakMins = breaks
        .filter((b) => b.brkType === "SHORT_BREAK_PAID")
        .reduce((sum, b) => sum + b.brkPlannedDurationMins, 0);
      const unpaidMealMins = breaks
        .filter(
          (b) =>
            b.brkType === "MEAL_REGULAR_UNPAID" &&
            b.brkIsDutyFree &&
            !b.brkIsPaid
        )
        .reduce((sum, b) => sum + b.brkPlannedDurationMins, 0);

      let regularHours = 8;
      if (att.attClockInAt && att.attClockOutAt) {
        const grossMins = Math.max(
          0,
          Math.round(
            (att.attClockOutAt.getTime() - att.attClockInAt.getTime()) / 60_000
          )
        );
        regularHours =
          Math.round((Math.max(0, grossMins - unpaidMealMins) / 60) * 100) /
          100;
      }

      const exceptionStatus = att.attExceptionFlag
        ? att.attExceptionStatus === "PENDING"
          ? `PENDING_${att.attExceptionType ?? "EXCEPTION"}`
          : `RESOLVED_${att.attExceptionStatus ?? "APPROVED"}`
        : "CLEAN";

      const leaveKey = `${att.attEmpId}:${att.attShiftDate}`;
      const leaveForDay = !emittedLeaveKeys.has(leaveKey)
        ? leaveDaysByEmpDate.get(leaveKey)
        : undefined;
      if (leaveForDay) {
        emittedLeaveKeys.add(leaveKey);
      }

      csvRows.push({
        employee_code: emp.empCode,
        legal_full_name: emp.empLegalFullName,
        org_unit: unit.ouName,
        shift_date: att.attShiftDate,
        iana_timezone: att.attIanaTimezone,
        regular_hours: regularHours,
        nsd_minutes_22_06: att.attNsdPayableMins,
        paid_short_break_mins_non_deductible: paidShortBreakMins,
        unpaid_meal_mins: unpaidMealMins,
        overbreak_mins: att.attOverbreakMins,
        exception_status: exceptionStatus,
        paid_leave_days: leaveForDay
          ? fromDayCents(leaveForDay.paidCents)
          : 0,
        unpaid_lwop_days: leaveForDay
          ? fromDayCents(leaveForDay.unpaidCents)
          : 0,
      });
    }

    // Emit APPROVED_LEAVE rows for approved leave days with no clock-in attendance log
    for (const entry of approvedLeaveEntries) {
      const leaveKey = `${entry.empId}:${entry.dateIso}`;
      if (emittedLeaveKeys.has(leaveKey)) continue;
      const emp = empById.get(entry.empId);
      if (!emp) continue;
      const unit = unitById.get(emp.empOuId);
      if (!unit) continue;

      if (!ctx.isGlobalScope) {
        try {
          assertOuScope(ctx, unit.ouMaterializedPath);
        } catch {
          continue;
        }
      }

      const leaveForDay = leaveDaysByEmpDate.get(leaveKey);
      if (!leaveForDay) continue;
      emittedLeaveKeys.add(leaveKey);

      csvRows.push({
        employee_code: emp.empCode,
        legal_full_name: emp.empLegalFullName,
        org_unit: unit.ouName,
        shift_date: entry.dateIso,
        iana_timezone: emp.empWorkTimezone || ctx.activeOrg!.orgDefaultTimezone,
        regular_hours: 0,
        nsd_minutes_22_06: 0,
        paid_short_break_mins_non_deductible: 0,
        unpaid_meal_mins: 0,
        overbreak_mins: 0,
        exception_status: "APPROVED_LEAVE",
        paid_leave_days: fromDayCents(toDayCents(fromDayCents(leaveForDay.paidCents))),
        unpaid_lwop_days: fromDayCents(toDayCents(fromDayCents(leaveForDay.unpaidCents))),
      });
    }

    const csv = generatePayrollDtrCsv(csvRows);
    const periodLabel =
      options.periodStart && options.periodEnd
        ? `${options.periodStart}-to-${options.periodEnd}`
        : new Date().toISOString().slice(0, 10);
    const filename = `loombrace-dtr-${ctx.activeOrg!.orgSlug}-${periodLabel}.csv`;

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PAYROLL_DTR_CSV_EXPORTED",
      entityTable: "attendance_logs",
      entityId: filename,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        filename,
        row_count: csvRows.length,
        period_start: options.periodStart ?? null,
        period_end: options.periodEnd ?? null,
        summary: `Exported formula-safe payroll DTR CSV (${csvRows.length} rows, ${filename}).`,
      },
    });

    return {
      csv,
      filename,
      rowCount: csvRows.length,
    };
  });
}
