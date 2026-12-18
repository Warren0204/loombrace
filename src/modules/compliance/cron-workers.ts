import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { LoombraceTx } from "@/db";
import {
  organizationEntitlements,
  organizations,
  subscriptions,
} from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import {
  employeeEvaluations,
  outboxJobs,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import { withSystemCronContext, withTenantContext } from "@/db/tenant-context";
import type {
  LockedDay1CriteriaSnapshot,
  WorkspaceProbationMilestone,
  WorkspaceProbationPlan,
} from "@/lib/fixtures/workspace-team";
import { computeProbationTriageState } from "@/lib/workspace/probation-compliance";
import {
  purgeExpiredArchiveTenants,
  transitionExpiredTrialToArchive,
} from "@/modules/billing/entitlements";
import {
  dispatchPendingOutboxJobs,
  enqueueOutboxJob,
} from "@/modules/compliance/audit-outbox";
import type { TrustedRequestMeta } from "@/modules/shared/http";

const MAX_TENANTS_PER_OUTBOX_RUN = 50;
const MAX_TENANTS_PER_MAINTENANCE_RUN = 100;

export interface CronOutboxDispatchSummary {
  readonly ok: true;
  readonly worker: "outbox";
  readonly executedAtUtc: string;
  readonly tenantsProcessed: number;
  readonly completed: number;
  readonly quotaExceeded: number;
  readonly failedRetry: number;
  readonly deadLetter: number;
}

export interface CronMaintenanceSummary {
  readonly ok: true;
  readonly worker: "maintenance";
  readonly executedAtUtc: string;
  readonly trialsArchived: number;
  readonly archivesPurged: number;
  readonly waiverAlertsQueued: number;
  readonly probationAlertsQueued: number;
  readonly retentionAlertsQueued: number;
}

async function queryDbNowUtc(tx: LoombraceTx): Promise<Date> {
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

/**
 * Secret-authenticated Outbox Dispatcher Worker (zero background timers).
 *
 * 1. Discovers distinct tenant `orgId` values with due `PENDING` or
 *    `FAILED_RETRY` `outbox_jobs` via `withSystemCronContext()`.
 * 2. Dispatches each tenant strictly inside `withTenantContext(orgId)` using
 *    `dispatchPendingOutboxJobs()`, preserving `ent_max_outbound_emails`
 *    monthly quota locks and exponential backoff.
 * 3. Returns strictly non-PII aggregate counts.
 */
export async function runCronOutboxDispatcher(options?: {
  readonly onlyOrgId?: string;
  readonly maxBatchPerTenant?: number;
}): Promise<CronOutboxDispatchSummary> {
  const { serverNow, dueOrgIds } = await withSystemCronContext(async (tx) => {
    const dbNow = await queryDbNowUtc(tx);

    const conditions = [
      isNotNull(outboxJobs.obxOrgId),
      or(
        eq(outboxJobs.obxStatus, "PENDING"),
        and(
          eq(outboxJobs.obxStatus, "FAILED_RETRY"),
          or(
            isNull(outboxJobs.obxNextRetryAt),
            lte(outboxJobs.obxNextRetryAt, dbNow)
          )
        )
      )!,
    ];

    if (options?.onlyOrgId) {
      conditions.push(eq(outboxJobs.obxOrgId, options.onlyOrgId));
    }

    const rows = await tx
      .selectDistinct({ orgId: outboxJobs.obxOrgId })
      .from(outboxJobs)
      .where(and(...conditions))
      .limit(MAX_TENANTS_PER_OUTBOX_RUN);

    const orgIds = rows
      .map((r) => r.orgId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    return { serverNow: dbNow, dueOrgIds: orgIds };
  });

  let tenantsProcessed = 0;
  let completed = 0;
  let quotaExceeded = 0;
  let failedRetry = 0;
  let deadLetter = 0;

  for (const orgId of dueOrgIds) {
    const outcome = await dispatchPendingOutboxJobs(orgId, {
      maxBatch: options?.maxBatchPerTenant ?? 25,
      now: serverNow,
    });
    tenantsProcessed += 1;

    for (const item of outcome.results) {
      if (item.status === "COMPLETED") completed += 1;
      else if (item.status === "QUOTA_EXCEEDED") quotaExceeded += 1;
      else if (item.status === "DEAD_LETTER") deadLetter += 1;
      else if (item.status === "FAILED_RETRY") failedRetry += 1;
    }
  }

  return {
    ok: true,
    worker: "outbox",
    executedAtUtc: serverNow.toISOString(),
    tenantsProcessed,
    completed,
    quotaExceeded,
    failedRetry,
    deadLetter,
  };
}

function toTriagePlanDto(
  row: typeof probationPlans.$inferSelect
): WorkspaceProbationPlan {
  return {
    ppl_id: row.pplId,
    ppl_org_id: row.pplOrgId,
    ppl_emp_id: row.pplEmpId,
    ppl_ou_id: row.pplOuId,
    ppl_track_code: "PH_1_5_6",
    ppl_track_label: "Statutory Probation Track",
    ppl_start_date: row.pplActualStartDate,
    ppl_actual_start_date: row.pplActualStartDate,
    ppl_ceiling_days: row.pplCeilingDays,
    ppl_ceiling_end_date: row.pplCeilingEndDate,
    ppl_extended_end_date: row.pplExtendedEndDate,
    ppl_extension_doc_id: row.pplExtensionDocId,
    ppl_current_day: 0,
    ppl_signed_esg_id: row.pplSignedEsgId,
    ppl_locked_at: (row.pplLockedAt ?? row.pplCreatedAt).toISOString(),
    ppl_locked_criteria_sha256: row.pplLockedCriteriaSha256,
    ppl_locked_criteria_json:
      row.pplLockedCriteriaJson as unknown as LockedDay1CriteriaSnapshot,
    evl_manager_recommendation: null,
    evl_supervisor_notes: null,
    evl_recommendation_by_mem_id: null,
    evl_recommendation_at_utc: null,
    evl_final_outcome: row.pplFinalOutcome,
    evl_outcome_notes: row.pplOutcomeNotes,
    evl_finalized_by_mem_id: row.pplFinalizedByMemId,
    evl_finalized_at_utc: row.pplFinalizedAt
      ? row.pplFinalizedAt.toISOString()
      : null,
    evl_acknowledged_at: null,
    evl_acknowledged_by_mem_id: null,
    evl_acknowledgment_signature: null,
    evl_acknowledgment_sha256: null,
    evl_acknowledgment_receipt_doc_id: null,
  };
}

function toTriageMilestoneDto(
  row: typeof employeeEvaluations.$inferSelect
): WorkspaceProbationMilestone {
  const isCompleted = row.evlFinalizedAt !== null || row.evlSubmittedAt !== null;
  return {
    evl_id: row.evlId,
    evl_ppl_id: row.evlPplId,
    evl_day_offset: row.evlDayOffset,
    evl_due_date: row.evlDueDate,
    evl_kind: row.evlMilestoneType,
    evl_title: row.evlTitle,
    evl_status: isCompleted ? "COMPLETED" : "DUE_SOON",
    evl_reviewer_label: "Assigned Reviewer",
    evl_summary: "",
  };
}

/**
 * Secret-authenticated Daily Compliance & Lifecycle Maintenance Worker
 * (idempotent; zero background timers; strictly zero-PII JSON responses).
 *
 * 1. Transitions expired non-sandbox trials (`TRIAL_ACTIVE` + `now() > ent_expires_at`
 *    with no `ACTIVE` paid subscription) to `READ_ONLY_ARCHIVE` + immutable `SYSTEM` audit row.
 * 2. Invokes `purgeExpiredArchiveTenants()` to delete expired 30-day archive R2 binaries
 *    idempotently while preserving immutable `audit_logs`.
 * 3. Scans active non-sandbox tenants strictly inside `withTenantContext(orgId)` and
 *    enqueues idempotent (`ON CONFLICT (obx_idempotency_key) DO NOTHING RETURNING obx_id`)
 *    non-PII compliance notices for:
 *    - Overdue 15-day `WAIVED` 201 documents (`doc_waiver_due_at < todayUtcIso`),
 *    - Probation `T-14` / `Day-150` / `Day-181+` escalation thresholds,
 *    - 4-tier retention-expired, non-held 201 documents ready for HR/DPO disposal review.
 */
export async function runCronMaintenanceWorker(options?: {
  readonly requestMeta?: TrustedRequestMeta;
  readonly onlyOrgId?: string;
}): Promise<CronMaintenanceSummary> {
  // Step 1a: Discover expired non-sandbox TRIAL_ACTIVE tenants with no ACTIVE paid subscription
  const { serverNow, expiredTrialOrgIds } = await withSystemCronContext(
    async (tx) => {
      const dbNow = await queryDbNowUtc(tx);

      const conditions = [
        eq(organizationEntitlements.entStatus, "TRIAL_ACTIVE"),
        isNotNull(organizationEntitlements.entExpiresAt),
        lte(organizationEntitlements.entExpiresAt, dbNow),
        eq(organizations.orgIsSandbox, false),
      ];
      if (options?.onlyOrgId) {
        conditions.push(eq(organizationEntitlements.entOrgId, options.onlyOrgId));
      }

      const candidateRows = await tx
        .select({ orgId: organizations.orgId })
        .from(organizationEntitlements)
        .innerJoin(
          organizations,
          eq(organizations.orgId, organizationEntitlements.entOrgId)
        )
        .where(and(...conditions))
        .limit(MAX_TENANTS_PER_MAINTENANCE_RUN);

      if (candidateRows.length === 0) {
        return { serverNow: dbNow, expiredTrialOrgIds: [] as string[] };
      }

      const candidateOrgIds = candidateRows.map((r) => r.orgId);
      const activeSubs = await tx
        .selectDistinct({ subOrgId: subscriptions.subOrgId })
        .from(subscriptions)
        .where(
          and(
            inArray(subscriptions.subOrgId, candidateOrgIds),
            eq(subscriptions.subStatus, "ACTIVE")
          )
        );
      const paidOrgSet = new Set(activeSubs.map((s) => s.subOrgId));

      return {
        serverNow: dbNow,
        expiredTrialOrgIds: candidateOrgIds.filter((id) => !paidOrgSet.has(id)),
      };
    }
  );

  // Step 1b: Transition each expired trial strictly inside its own tenant context
  let trialsArchived = 0;
  for (const orgId of expiredTrialOrgIds) {
    const outcome = await transitionExpiredTrialToArchive(orgId, {
      actorUsrId: null,
      requestMeta: options?.requestMeta,
    });
    if (outcome.transitioned) {
      trialsArchived += 1;
    }
  }

  // Step 2: Execute idempotent 30-day expired archive TTL purge
  const purgeOutcome = await purgeExpiredArchiveTenants(options?.requestMeta, {
    onlyOrgId: options?.onlyOrgId,
  });
  const archivesPurged = purgeOutcome.purgedTenantCount;

  // Step 3: Discover active non-sandbox tenants for statutory compliance scans
  const activeTenantOrgIds = await withSystemCronContext(async (tx) => {
    const conditions = [
      eq(organizations.orgIsSandbox, false),
      inArray(organizationEntitlements.entStatus, [
        "TRIAL_ACTIVE",
        "GUIDED_PILOT",
        "SUBSCRIBED_ACTIVE",
        "PAST_DUE_GRACE",
      ]),
    ];
    if (options?.onlyOrgId) {
      conditions.push(eq(organizations.orgId, options.onlyOrgId));
    }

    const rows = await tx
      .select({ orgId: organizations.orgId })
      .from(organizationEntitlements)
      .innerJoin(
        organizations,
        eq(organizations.orgId, organizationEntitlements.entOrgId)
      )
      .where(and(...conditions))
      .orderBy(asc(organizations.orgCreatedAt))
      .limit(MAX_TENANTS_PER_MAINTENANCE_RUN);

    return rows.map((r) => r.orgId);
  });

  const todayUtcIso = serverNow.toISOString().slice(0, 10);
  let waiverAlertsQueued = 0;
  let probationAlertsQueued = 0;
  let retentionAlertsQueued = 0;

  for (const orgId of activeTenantOrgIds) {
    const tenantCounts = await withTenantContext(orgId, async (tx) => {
      let tenantWaivers = 0;
      let tenantProbations = 0;
      let tenantRetentions = 0;

      // 3a. Overdue 15-day WAIVED 201 documents
      const overdueWaiverDocs = await tx
        .select({
          docId: employeeDocuments.docId,
          docCategory: employeeDocuments.docCategory,
          docWaiverDueAt: employeeDocuments.docWaiverDueAt,
          empCode: employees.empCode,
          ouPath: orgUnits.ouMaterializedPath,
        })
        .from(employeeDocuments)
        .innerJoin(employees, eq(employees.empId, employeeDocuments.docEmpId))
        .innerJoin(orgUnits, eq(orgUnits.ouId, employeeDocuments.docOuId))
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docStatus, "WAIVED"),
            isNotNull(employeeDocuments.docWaiverDueAt),
            lt(employeeDocuments.docWaiverDueAt, todayUtcIso),
            ne(employees.empLifecycleStatus, "TERMINATED")
          )
        );

      for (const doc of overdueWaiverDocs) {
        const enqueued = await enqueueOutboxJob(tx, {
          orgId,
          jobType: "WAIVER_OVERDUE_HR_NOTICE",
          idempotencyKey: `cron:waiver:${orgId}:${doc.docId}:${todayUtcIso}`,
          payloadJson: {
            event: "VAULT_WAIVER_OVERDUE",
            docId: doc.docId,
            docCategory: doc.docCategory,
            empCode: doc.empCode,
            ouPath: doc.ouPath,
            waiverDueAt: doc.docWaiverDueAt,
            recipientRole: "HR_ADMIN_AND_DPO",
            summary: `Overdue 201 waiver (${doc.docCategory}) for employee code ${doc.empCode} in ${doc.ouPath} passed deadline ${doc.docWaiverDueAt}.`,
          },
        });
        if (!enqueued.deduplicated && enqueued.obxId !== null) {
          tenantWaivers += 1;
        }
      }

      // 3b. Active probation plans at T-14 / Day-150 / Day-181+ statutory thresholds
      const activePlanRows = await tx
        .select({
          plan: probationPlans,
          empCode: employees.empCode,
          ouPath: orgUnits.ouMaterializedPath,
        })
        .from(probationPlans)
        .innerJoin(employees, eq(employees.empId, probationPlans.pplEmpId))
        .innerJoin(orgUnits, eq(orgUnits.ouId, probationPlans.pplOuId))
        .where(
          and(
            eq(probationPlans.pplOrgId, orgId),
            eq(employees.empLifecycleStatus, "ACTIVE"),
            or(
              isNull(probationPlans.pplFinalOutcome),
              eq(probationPlans.pplFinalOutcome, "CONTINUE_PROBATION")
            )!
          )
        );

      if (activePlanRows.length > 0) {
        const planIds = activePlanRows.map((entry) => entry.plan.pplId);
        const evalRows = await tx
          .select()
          .from(employeeEvaluations)
          .where(
            and(
              eq(employeeEvaluations.evlOrgId, orgId),
              inArray(employeeEvaluations.evlPplId, planIds)
            )
          );
        const milestoneDtos = evalRows.map(toTriageMilestoneDto);

        for (const entry of activePlanRows) {
          const planDto = toTriagePlanDto(entry.plan);
          const triage = computeProbationTriageState(
            planDto,
            todayUtcIso,
            milestoneDtos
          );

          let jobType: string | null = null;
          let milestoneTag: string | null = null;
          let eventCode: string | null = null;
          let recipientRole: string | null = null;
          let summary: string | null = null;

          if (triage.isAutoRegularizedRisk) {
            jobType = "PROBATION_DAY150_HR_NOTICE";
            milestoneTag = "DAY181_RISK";
            eventCode = "PROBATION_AUTO_REGULARIZED_RISK";
            recipientRole = "HR_ADMIN_AND_OWNER";
            summary = `Employee code ${entry.empCode} (${entry.ouPath}) exceeded Day-${entry.plan.pplCeilingDays} ceiling (${triage.effectiveEndDate}) without a finalized statutory outcome.`;
          } else if (triage.isDay150RedEscalation) {
            jobType = "PROBATION_DAY150_HR_NOTICE";
            milestoneTag = "DAY150";
            eventCode = "PROBATION_DAY_150_HR_ESCALATION";
            recipientRole = "HR_ADMIN_AND_OWNER";
            summary = `Employee code ${entry.empCode} (${entry.ouPath}) reached Day ${triage.elapsedDays} (${triage.daysRemaining}d remaining until ${triage.effectiveEndDate}). Final HR review window active.`;
          } else if (
            triage.isT14MilestoneReminder ||
            (triage.daysRemaining >= 0 && triage.daysRemaining <= 14)
          ) {
            jobType = "PROBATION_T14_MANAGER_NOTICE";
            milestoneTag = "T14";
            eventCode = "PROBATION_T14_MANAGER_REMINDER";
            recipientRole = "PEOPLE_MANAGER_AND_HR";
            summary = `Employee code ${entry.empCode} (${entry.ouPath}) entered the T-14 probation review window (Day ${triage.elapsedDays}, ceiling ${triage.effectiveEndDate}).`;
          }

          if (jobType && milestoneTag && eventCode && recipientRole && summary) {
            const enqueued = await enqueueOutboxJob(tx, {
              orgId,
              jobType,
              idempotencyKey: `cron:probation:${orgId}:${entry.plan.pplId}:${milestoneTag}:${todayUtcIso}`,
              payloadJson: {
                event: eventCode,
                pplId: entry.plan.pplId,
                empCode: entry.empCode,
                ouPath: entry.ouPath,
                milestone: milestoneTag,
                elapsedDays: triage.elapsedDays,
                daysRemaining: triage.daysRemaining,
                ceilingEndDate: triage.effectiveEndDate,
                recipientRole,
                summary,
              },
            });
            if (!enqueued.deduplicated && enqueued.obxId !== null) {
              tenantProbations += 1;
            }
          }
        }
      }

      // 3c. 4-tier retention-expired, non-held 201 documents eligible for HR/DPO disposal review
      const expiredRetentionDocs = await tx
        .select({
          docId: employeeDocuments.docId,
          docCategory: employeeDocuments.docCategory,
          docRetentionClass: employeeDocuments.docRetentionClass,
          docRetentionUntil: employeeDocuments.docRetentionUntil,
          empCode: employees.empCode,
          ouPath: orgUnits.ouMaterializedPath,
        })
        .from(employeeDocuments)
        .innerJoin(employees, eq(employees.empId, employeeDocuments.docEmpId))
        .innerJoin(orgUnits, eq(orgUnits.ouId, employeeDocuments.docOuId))
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            isNotNull(employeeDocuments.docRetentionUntil),
            lt(employeeDocuments.docRetentionUntil, todayUtcIso),
            eq(employeeDocuments.docLegalHold, false),
            ne(employeeDocuments.docStatus, "DISPOSED")
          )
        );

      for (const doc of expiredRetentionDocs) {
        const enqueued = await enqueueOutboxJob(tx, {
          orgId,
          jobType: "RETENTION_DISPOSAL_REVIEW_NOTICE",
          idempotencyKey: `cron:retention:${orgId}:${doc.docId}:${todayUtcIso}`,
          payloadJson: {
            event: "VAULT_RETENTION_DISPOSAL_REVIEW",
            docId: doc.docId,
            docCategory: doc.docCategory,
            retentionClass: doc.docRetentionClass,
            retentionUntil: doc.docRetentionUntil,
            empCode: doc.empCode,
            ouPath: doc.ouPath,
            recipientRole: "HR_ADMIN_AND_DPO",
            summary: `Retention-expired 201 document (${doc.docCategory}, ${doc.docRetentionClass}, expired ${doc.docRetentionUntil}) for employee code ${doc.empCode} is ready for HR/DPO disposal review.`,
          },
        });
        if (!enqueued.deduplicated && enqueued.obxId !== null) {
          tenantRetentions += 1;
        }
      }

      return {
        tenantWaivers,
        tenantProbations,
        tenantRetentions,
      };
    });

    waiverAlertsQueued += tenantCounts.tenantWaivers;
    probationAlertsQueued += tenantCounts.tenantProbations;
    retentionAlertsQueued += tenantCounts.tenantRetentions;
  }

  return {
    ok: true,
    worker: "maintenance",
    executedAtUtc: serverNow.toISOString(),
    trialsArchived,
    archivesPurged,
    waiverAlertsQueued,
    probationAlertsQueued,
    retentionAlertsQueued,
  };
}
