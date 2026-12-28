import { and, eq, inArray, isNotNull, lte, ne, or, sql } from "drizzle-orm";
import type { LoombraceTx } from "@/db";
import { sessions } from "@/db/schema/01-auth";
import {
  organizationEntitlements,
  organizations,
  subscriptions,
} from "@/db/schema/02-tenant-billing";
import {
  employees,
  itProvisioningTickets,
  membershipGroupScopes,
  organizationMemberships,
} from "@/db/schema/03-identity-org";
import { employeeDocuments, esignEnvelopes } from "@/db/schema/04-vault-esign";
import {
  attendanceLogs,
  breakLogs,
  shiftSchedules,
} from "@/db/schema/05-attendance";
import {
  employeeEvaluations,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import { leaveRequests } from "@/db/schema/07-leave";
import {
  employeeCompensation,
  payrollAdjustments,
  payrollItems,
} from "@/db/schema/08-payroll";
import {
  performanceGoals,
  performanceReviews,
} from "@/db/schema/09-performance";
import {
  itAssets,
  offboardingCases,
} from "@/db/schema/10-offboarding-assets";
import {
  identityProviders,
  scimDirectoryLinks,
  scimTokens,
} from "@/db/schema/11-enterprise-sso-scim";
import {
  aiAnomalyDigests,
  aiDocumentPrechecks,
  aiHandbookDocuments,
  aiPiaAttestations,
} from "@/db/schema/12-ai-governance";
import {
  withSuperadminContext,
  withSystemCronContext,
  withTenantContext,
} from "@/db/tenant-context";
import { getStorageProvider } from "@/lib/providers/storage";
import { writeAuditLog } from "@/modules/compliance/audit-outbox";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export type TrialActivationMilestone =
  | "STAFF_ONBOARDED_2_PLUS"
  | "SHIFT_PUNCH_COMPLETED";

export interface TrialExtensionEvaluationResult {
  readonly extended: boolean;
  readonly reason:
    | "EXTENDED_7_PLUS_7"
    | "NOT_TRIAL_ACTIVE"
    | "ALREADY_EXTENDED"
    | "TRIAL_EXPIRED_OR_NO_DEADLINE"
    | "THRESHOLD_NOT_MET";
  readonly previousExpiresAtUtc?: string;
  readonly newExpiresAtUtc?: string;
}

export interface ExpiredTrialArchivePurgeResult {
  readonly ok: true;
  readonly purgedTenantCount: number;
  readonly purgedTenantIds: readonly string[];
  readonly deletedStorageObjectCount: number;
  readonly revokedSessionsCount: number;
  readonly anonymizedEmployeeCount: number;
  readonly executedAtUtc: string;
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
 * Durably transitions an expired `TRIAL_ACTIVE` tenant into `READ_ONLY_ARCHIVE`
 * (+30-day archive purge TTL) inside an independent committed transaction so
 * subsequent `ModuleError(402, "402_READ_ONLY_ARCHIVE", ...)` throws on the
 * caller's write transaction never roll back the lifecycle transition or audit row.
 */
async function commitExpiredTrialToArchiveTransition(
  orgId: string,
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<{
  readonly transitioned: boolean;
  readonly archivePurgeAt: Date | null;
}> {
  return withTenantContext(orgId, async (transitionTx) => {
    const serverNow = await queryDbNowUtc(transitionTx);

    const lockedRows = await transitionTx.execute(sql`
      SELECT ent_id, ent_status, ent_expires_at, ent_archive_purge_at
      FROM public.organization_entitlements
      WHERE ent_org_id = ${orgId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        ent_id?: unknown;
        ent_status?: unknown;
        ent_expires_at?: unknown;
        ent_archive_purge_at?: unknown;
      }>
    )[0];

    if (!locked || typeof locked.ent_id !== "string") {
      return { transitioned: false, archivePurgeAt: null };
    }

    if (locked.ent_status !== "TRIAL_ACTIVE") {
      const existingPurge =
        locked.ent_archive_purge_at instanceof Date
          ? locked.ent_archive_purge_at
          : typeof locked.ent_archive_purge_at === "string"
            ? new Date(locked.ent_archive_purge_at)
            : null;
      return { transitioned: false, archivePurgeAt: existingPurge };
    }

    const expiresAt =
      locked.ent_expires_at instanceof Date
        ? locked.ent_expires_at
        : typeof locked.ent_expires_at === "string"
          ? new Date(locked.ent_expires_at)
          : null;

    if (!expiresAt || expiresAt.getTime() > serverNow.getTime()) {
      return { transitioned: false, archivePurgeAt: null };
    }

    const [orgFlags] = await transitionTx
      .select({ orgIsSandbox: organizations.orgIsSandbox })
      .from(organizations)
      .where(eq(organizations.orgId, orgId))
      .limit(1);

    if (orgFlags?.orgIsSandbox) {
      return { transitioned: false, archivePurgeAt: null };
    }

    const [activePaidSubscription] = await transitionTx
      .select({ subId: subscriptions.subId })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.subOrgId, orgId),
          eq(subscriptions.subStatus, "ACTIVE")
        )
      )
      .limit(1);

    if (activePaidSubscription) {
      return { transitioned: false, archivePurgeAt: null };
    }

    const archivePurgeAt = new Date(serverNow.getTime() + THIRTY_DAYS_MS);

    await transitionTx
      .update(organizationEntitlements)
      .set({
        entPreviousStatus: "TRIAL_ACTIVE",
        entStatus: "READ_ONLY_ARCHIVE",
        entArchivePurgeAt: archivePurgeAt,
        entUpdatedAt: sql`now()`,
      })
      .where(eq(organizationEntitlements.entId, locked.ent_id));

    await writeAuditLog(transitionTx, {
      orgId,
      actorUsrId: options?.actorUsrId ?? null,
      actorMemId: null,
      actorType: "SYSTEM",
      isSuperadmin: false,
      action: "TENANT_ENTERED_READ_ONLY_ARCHIVE",
      entityTable: "organization_entitlements",
      entityId: locked.ent_id,
      ouId: null,
      outcome: "ALLOWED",
      requestMeta: options?.requestMeta,
      beforeJson: {
        ent_status: "TRIAL_ACTIVE",
        ent_expires_at: expiresAt.toISOString(),
      },
      afterJson: {
        ent_status: "READ_ONLY_ARCHIVE",
        ent_previous_status: "TRIAL_ACTIVE",
        ent_archive_purge_at: archivePurgeAt.toISOString(),
        summary: `Trial expired at ${expiresAt.toISOString()}; workspace entered READ_ONLY_ARCHIVE with 30-day export window until ${archivePurgeAt.toISOString()}.`,
      },
    });

    return { transitioned: true, archivePurgeAt };
  });
}

/**
 * Idempotently transitions an expired non-sandbox `TRIAL_ACTIVE` tenant (with
 * no `ACTIVE` paid subscription) into `READ_ONLY_ARCHIVE` (+30d purge TTL) and
 * writes an immutable `SYSTEM` audit entry.
 */
export async function transitionExpiredTrialToArchive(
  orgId: string,
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<{
  readonly transitioned: boolean;
  readonly archivePurgeAt: Date | null;
}> {
  return commitExpiredTrialToArchiveTransition(orgId, options);
}

/**
 * Non-blocking read-side check invoked by workspace bootstrap so expired trials
 * immediately reflect `READ_ONLY_ARCHIVE` in `/dashboard` while keeping reads
 * and compliance exports fully accessible.
 */
export async function maybeTransitionExpiredTrialOnRead(
  orgId: string,
  actorUsrId?: string | null
): Promise<void> {
  await commitExpiredTrialToArchiveTransition(orgId, { actorUsrId });
}

/**
 * Enforces structured `organization_entitlements` write availability strictly
 * inside the caller's active tenant transaction (call at the start of every
 * tenant mutation BEFORE acquiring any `FOR UPDATE` lock on `organization_entitlements`):
 * - `SUSPENDED` -> throws `ModuleError(403, "403_TENANT_SUSPENDED", ...)`.
 * - `TRIAL_ACTIVE` with `ent_expires_at <= now()` -> durably transitions to
 *   `READ_ONLY_ARCHIVE` (`ent_archive_purge_at = now() + 30d` + audit log),
 *   then throws `ModuleError(402, "402_READ_ONLY_ARCHIVE", ...)`.
 * - `READ_ONLY_ARCHIVE` -> throws `ModuleError(402, "402_READ_ONLY_ARCHIVE", ...)`.
 */
export async function assertTenantEntitlementWritable(
  tx: LoombraceTx,
  orgId: string,
  options?: {
    readonly actorUsrId?: string | null;
    readonly requestMeta?: TrustedRequestMeta;
  }
): Promise<void> {
  // Plain SELECT (ACCESS SHARE only) — never deadlocks with separate transition tx
  const [entRow] = await tx
    .select({
      entId: organizationEntitlements.entId,
      entStatus: organizationEntitlements.entStatus,
      entExpiresAt: organizationEntitlements.entExpiresAt,
      entArchivePurgeAt: organizationEntitlements.entArchivePurgeAt,
    })
    .from(organizationEntitlements)
    .where(eq(organizationEntitlements.entOrgId, orgId))
    .limit(1);

  if (!entRow) {
    throw new ModuleError(
      403,
      "403_TENANT_ENTITLEMENTS_MISSING",
      "Organization entitlements record could not be verified."
    );
  }

  if (entRow.entStatus === "SUSPENDED") {
    throw new ModuleError(
      403,
      "403_TENANT_SUSPENDED",
      "403 Forbidden (403_TENANT_SUSPENDED): This organization is currently suspended. Contact platform support to restore workspace access."
    );
  }

  if (entRow.entStatus === "READ_ONLY_ARCHIVE") {
    const purgeLabel = entRow.entArchivePurgeAt
      ? ` Compliance exports remain available until ${entRow.entArchivePurgeAt.toISOString().slice(0, 10)}.`
      : "";
    throw new ModuleError(
      402,
      "402_READ_ONLY_ARCHIVE",
      `402 Payment Required (402_READ_ONLY_ARCHIVE): Workspace is in Read-Only Archive mode. Operational writes are paused; DTR CSV, DOLE inspection packets, ASIR reports, and 201 document downloads remain accessible.${purgeLabel}`
    );
  }

  if (entRow.entStatus === "TRIAL_ACTIVE" && entRow.entExpiresAt !== null) {
    const serverNow = await queryDbNowUtc(tx);
    if (entRow.entExpiresAt.getTime() <= serverNow.getTime()) {
      const transition = await commitExpiredTrialToArchiveTransition(
        orgId,
        options
      );
      const purgeLabel = transition.archivePurgeAt
        ? ` Compliance exports remain available until ${transition.archivePurgeAt.toISOString().slice(0, 10)}.`
        : "";
      throw new ModuleError(
        402,
        "402_READ_ONLY_ARCHIVE",
        `402 Payment Required (402_READ_ONLY_ARCHIVE): Trial period expired; workspace transitioned to Read-Only Archive mode. DTR CSV, DOLE inspection packets, ASIR reports, and 201 document downloads remain accessible.${purgeLabel}`
      );
    }
  }
}

/**
 * Idempotent Conditional 7+7 Trial Auto-Extension Engine.
 *
 * Unlocks `+7` bonus trial days (14 days total) once when:
 * - `ent_status === 'TRIAL_ACTIVE'`
 * - `ent_trial_extended === false`
 * - `ent_expires_at > now()`
 * AND the organization achieves its first activation milestone:
 * - `"STAFF_ONBOARDED_2_PLUS"`: >= 2 non-owner, non-terminated staff invited or added
 * - `"SHIFT_PUNCH_COMPLETED"`: >= 1 completed shift punch (`att_clock_in_at` + `att_clock_out_at`)
 *
 * Subsequent milestone triggers are clean, atomic no-ops.
 */
export async function evaluateTrialActivationMilestone(
  tx: LoombraceTx,
  orgId: string,
  actorUsrId: string | null,
  milestone: TrialActivationMilestone,
  requestMeta?: TrustedRequestMeta
): Promise<TrialExtensionEvaluationResult> {
  const serverNow = await queryDbNowUtc(tx);

  const lockedRows = await tx.execute(sql`
    SELECT ent_id, ent_status, ent_trial_extended, ent_expires_at
    FROM public.organization_entitlements
    WHERE ent_org_id = ${orgId}::uuid
    FOR UPDATE
  `);

  const ent = (
    lockedRows as unknown as Array<{
      ent_id?: unknown;
      ent_status?: unknown;
      ent_trial_extended?: unknown;
      ent_expires_at?: unknown;
    }>
  )[0];

  if (!ent || typeof ent.ent_id !== "string") {
    return { extended: false, reason: "NOT_TRIAL_ACTIVE" };
  }

  if (ent.ent_status !== "TRIAL_ACTIVE") {
    return { extended: false, reason: "NOT_TRIAL_ACTIVE" };
  }

  if (ent.ent_trial_extended === true) {
    return { extended: false, reason: "ALREADY_EXTENDED" };
  }

  const currentExpiresAt =
    ent.ent_expires_at instanceof Date
      ? ent.ent_expires_at
      : typeof ent.ent_expires_at === "string"
        ? new Date(ent.ent_expires_at)
        : null;

  if (!currentExpiresAt || currentExpiresAt.getTime() <= serverNow.getTime()) {
    return { extended: false, reason: "TRIAL_EXPIRED_OR_NO_DEADLINE" };
  }

  let thresholdMet = false;
  let observedCount = 0;

  if (milestone === "STAFF_ONBOARDED_2_PLUS") {
    const countRows = await tx.execute(sql`
      SELECT count(*)::int AS cnt
      FROM public.employees e
      LEFT JOIN public.organization_memberships m
        ON m.mem_id = e.emp_mem_id
      WHERE e.emp_org_id = ${orgId}::uuid
        AND e.emp_lifecycle_status <> 'TERMINATED'
        AND (m.mem_id IS NULL OR m.mem_base_access_level <> 'ORG_OWNER')
    `);
    observedCount = Number(
      (countRows as unknown as Array<{ cnt?: unknown }>)[0]?.cnt ?? 0
    );
    thresholdMet = observedCount >= 2;
  } else if (milestone === "SHIFT_PUNCH_COMPLETED") {
    const countRows = await tx.execute(sql`
      SELECT count(*)::int AS cnt
      FROM public.attendance_logs a
      WHERE a.att_org_id = ${orgId}::uuid
        AND a.att_clock_in_at IS NOT NULL
        AND a.att_clock_out_at IS NOT NULL
    `);
    observedCount = Number(
      (countRows as unknown as Array<{ cnt?: unknown }>)[0]?.cnt ?? 0
    );
    thresholdMet = observedCount >= 1;
  }

  if (!thresholdMet) {
    return { extended: false, reason: "THRESHOLD_NOT_MET" };
  }

  const newExpiresAt = new Date(currentExpiresAt.getTime() + SEVEN_DAYS_MS);

  await tx
    .update(organizationEntitlements)
    .set({
      entTrialExtended: true,
      entExpiresAt: newExpiresAt,
      entUpdatedAt: sql`now()`,
    })
    .where(eq(organizationEntitlements.entId, ent.ent_id));

  await writeAuditLog(tx, {
    orgId,
    actorUsrId,
    actorMemId: null,
    actorType: "SYSTEM",
    isSuperadmin: false,
    action: "TRIAL_EXTENDED_7_PLUS_7",
    entityTable: "organization_entitlements",
    entityId: ent.ent_id,
    ouId: null,
    outcome: "ALLOWED",
    requestMeta,
    beforeJson: {
      ent_trial_extended: false,
      ent_expires_at: currentExpiresAt.toISOString(),
    },
    afterJson: {
      ent_trial_extended: true,
      ent_expires_at: newExpiresAt.toISOString(),
      milestone,
      observed_count: observedCount,
      bonus_days: 7,
      summary: `Unlocked +7 bonus trial days (14 days total) after reaching activation milestone ${milestone}.`,
    },
  });

  return {
    extended: true,
    reason: "EXTENDED_7_PLUS_7",
    previousExpiresAtUtc: currentExpiresAt.toISOString(),
    newExpiresAtUtc: newExpiresAt.toISOString(),
  };
}

/**
 * On-demand 30-Day Expired Trial Archive TTL Purge (zero background cron loop
 * so Neon Postgres auto-suspends cleanly after idle periods).
 *
 * Finds non-sandbox tenants where `ent_status = 'READ_ONLY_ARCHIVE'` and
 * `ent_archive_purge_at <= now()`, deletes stored R2 binaries idempotently,
 * zeroes `employee_documents.doc_storage_object_key`, deletes operational
 * records cleanly respecting FK order (`employee_evaluations` -> `probation_plans`
 * -> `break_logs` -> `attendance_logs` -> `shift_schedules` -> `it_provisioning_tickets`),
 * scrubs `esign_envelopes`, revokes 100% of tenant `sessions`, anonymizes
 * employee PII, tombstones tenant entitlements (`SUSPENDED` + `archive_purged_at_utc`),
 * and writes an immutable `aud_is_superadmin = true` audit entry.
 */
export async function runExpiredTrialArchivePurge(
  actorUsrId: string | null,
  requestMeta?: TrustedRequestMeta,
  options?: {
    readonly onlyOrgId?: string;
  }
): Promise<ExpiredTrialArchivePurgeResult> {
  const storage = getStorageProvider();

  const executePurge = async (tx: LoombraceTx): Promise<ExpiredTrialArchivePurgeResult> => {
    const serverNow = await queryDbNowUtc(tx);
    const executedAtUtc = serverNow.toISOString();

    const whereConditions = [
      eq(organizationEntitlements.entStatus, "READ_ONLY_ARCHIVE"),
      isNotNull(organizationEntitlements.entArchivePurgeAt),
      lte(organizationEntitlements.entArchivePurgeAt, serverNow),
      eq(organizations.orgIsSandbox, false),
    ];
    if (options?.onlyOrgId) {
      whereConditions.push(eq(organizationEntitlements.entOrgId, options.onlyOrgId));
    }

    const eligibleRows = await tx
      .select({
        orgId: organizations.orgId,
        orgName: organizations.orgName,
        orgSlug: organizations.orgSlug,
        entId: organizationEntitlements.entId,
        entArchivePurgeAt: organizationEntitlements.entArchivePurgeAt,
        entOverridesJson: organizationEntitlements.entOverridesJson,
      })
      .from(organizationEntitlements)
      .innerJoin(
        organizations,
        eq(organizations.orgId, organizationEntitlements.entOrgId)
      )
      .where(and(...whereConditions));

    const targets = eligibleRows.filter((row) => {
      const overrides = (row.entOverridesJson ?? {}) as Record<string, unknown>;
      return typeof overrides.archive_purged_at_utc !== "string";
    });

    const purgedTenantIds: string[] = [];
    let totalDeletedObjects = 0;
    let totalRevokedSessions = 0;
    let totalAnonymizedEmployees = 0;

    for (const target of targets) {
      const orgId = target.orgId;

      // 1. Collect all stored R2 object keys for this tenant and delete idempotently
      const docKeyRows = await tx
        .select({
          docId: employeeDocuments.docId,
          docStorageObjectKey: employeeDocuments.docStorageObjectKey,
        })
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            isNotNull(employeeDocuments.docStorageObjectKey)
          )
        );

      const objectKeys = Array.from(
        new Set(
          docKeyRows
            .map((r) => r.docStorageObjectKey)
            .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        )
      );

      for (const objectKey of objectKeys) {
        await storage.deleteStoredObject(objectKey);
      }

      // 2. Delete operational child tables strictly in FK-safe leaf-to-parent order
      //    (`trg_probation_criteria_lock` fires BEFORE UPDATE only, so DELETE succeeds cleanly)
      await tx
        .delete(scimDirectoryLinks)
        .where(eq(scimDirectoryLinks.sclOrgId, orgId));
      await tx.delete(scimTokens).where(eq(scimTokens.scmOrgId, orgId));
      await tx
        .delete(identityProviders)
        .where(eq(identityProviders.idpOrgId, orgId));
      await tx
        .delete(performanceGoals)
        .where(eq(performanceGoals.pglOrgId, orgId));
      await tx
        .delete(performanceReviews)
        .where(
          and(
            eq(performanceReviews.prvOrgId, orgId),
            eq(performanceReviews.prvIsCalibrationLocked, false),
            ne(performanceReviews.prvStatus, "ACKNOWLEDGED")
          )
        );
      await tx.execute(sql`
        DELETE FROM public.performance_cycles p
        WHERE p.pcy_org_id = ${orgId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM public.performance_reviews r
            WHERE r.prv_pcy_id = p.pcy_id
          )
      `);
      await tx.execute(sql`
        DELETE FROM public.offboarding_clearances c
        USING public.offboarding_cases oc
        WHERE c.clr_ofb_id = oc.ofb_id
          AND c.clr_org_id = ${orgId}::uuid
          AND oc.ofb_status <> 'COMPLETED'
      `);
      await tx
        .delete(offboardingCases)
        .where(
          and(
            eq(offboardingCases.ofbOrgId, orgId),
            ne(offboardingCases.ofbStatus, "COMPLETED")
          )
        );
      await tx.delete(itAssets).where(eq(itAssets.astOrgId, orgId));
      await tx
        .delete(payrollAdjustments)
        .where(eq(payrollAdjustments.praOrgId, orgId));
      await tx
        .delete(payrollItems)
        .where(
          and(
            eq(payrollItems.priOrgId, orgId),
            eq(payrollItems.priIsFinalized, false)
          )
        );
      await tx.execute(sql`
        DELETE FROM public.payroll_periods p
        WHERE p.prp_org_id = ${orgId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM public.payroll_items i
            WHERE i.pri_prp_id = p.prp_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.offboarding_cases oc
            WHERE oc.ofb_final_pay_prp_id = p.prp_id
          )
      `);
      // Scrub bank PII on all compensation rows and delete unreferenced rows
      await tx
        .update(employeeCompensation)
        .set({
          cmpBankName: null,
          cmpBankAccountMasked: null,
          cmpBankAccountNumber: null,
          cmpIsCurrent: false,
          cmpEffectiveTo: sql`COALESCE(${employeeCompensation.cmpEffectiveTo}, CURRENT_DATE)`,
          cmpUpdatedAt: sql`now()`,
        })
        .where(eq(employeeCompensation.cmpOrgId, orgId));
      await tx.execute(sql`
        DELETE FROM public.employee_compensation c
        WHERE c.cmp_org_id = ${orgId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM public.payroll_items i
            WHERE i.pri_cmp_id = c.cmp_id
          )
      `);
      await tx
        .delete(employeeEvaluations)
        .where(eq(employeeEvaluations.evlOrgId, orgId));
      await tx
        .delete(probationPlans)
        .where(eq(probationPlans.pplOrgId, orgId));
      await tx.delete(breakLogs).where(eq(breakLogs.brkOrgId, orgId));
      await tx
        .delete(attendanceLogs)
        .where(eq(attendanceLogs.attOrgId, orgId));
      await tx
        .delete(shiftSchedules)
        .where(eq(shiftSchedules.shfOrgId, orgId));
      await tx
        .delete(itProvisioningTickets)
        .where(eq(itProvisioningTickets.itpOrgId, orgId));

      // 3. Scrub esign_envelopes snapshots/signatures (respecting chk_esg_signed_requires_consent_and_hash)
      //    and scrub free-text PII on leave_requests (preserving immutable ledger FK references)
      await tx
        .update(leaveRequests)
        .set({
          lvrReason: "[PURGED_EXPIRED_TRIAL_ARCHIVE]",
          lvrDecisionNotes: null,
          lvrAttachmentDocId: null,
          lvrUpdatedAt: sql`now()`,
        })
        .where(eq(leaveRequests.lvrOrgId, orgId));

      await tx
        .update(esignEnvelopes)
        .set({
          esgRenderedBodySnapshot: "[PURGED_EXPIRED_TRIAL_ARCHIVE]",
          esgTypedSignature: null,
          esgSignerIpAddress: null,
          esgSignerUserAgent: null,
          esgUpdatedAt: sql`now()`,
        })
        .where(eq(esignEnvelopes.esgOrgId, orgId));

      // 4. Zero out employee_documents object keys & mark DISPOSED
      await tx
        .update(employeeDocuments)
        .set({
          docStorageObjectKey: null,
          docFileName: null,
          docFileBytes: null,
          docSha256Hash: null,
          docStatus: "DISPOSED",
          docDisposedAt: sql`now()`,
          docLegalHold: false,
          docLegalHoldReason: null,
          docUpdatedAt: sql`now()`,
        })
        .where(eq(employeeDocuments.docOrgId, orgId));

      // 5. Revoke 100% of active sessions for all memberships in this tenant
      const memberRows = await tx
        .select({
          memId: organizationMemberships.memId,
          memUsrId: organizationMemberships.memUsrId,
          memBaseAccessLevel: organizationMemberships.memBaseAccessLevel,
        })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.memOrgId, orgId));

      const memberUsrIds = Array.from(new Set(memberRows.map((m) => m.memUsrId)));
      let revokedCountForOrg = 0;

      if (memberUsrIds.length > 0) {
        const deletedSessions = await tx
          .delete(sessions)
          .where(
            or(
              inArray(sessions.userId, memberUsrIds),
              eq(sessions.sesActiveOrgId, orgId)
            )
          )
          .returning({ id: sessions.id });
        revokedCountForOrg = deletedSessions.length;
      } else {
        const deletedSessions = await tx
          .delete(sessions)
          .where(eq(sessions.sesActiveOrgId, orgId))
          .returning({ id: sessions.id });
        revokedCountForOrg = deletedSessions.length;
      }

      // 6. Terminate non-owner memberships & scopes (leaving ORG_OWNER row intact so
      //    trg_protect_last_org_owner stays green while sessions=0 + SUSPENDED blocks access)
      const nonOwnerMemIds = memberRows
        .filter((m) => m.memBaseAccessLevel !== "ORG_OWNER")
        .map((m) => m.memId);

      if (nonOwnerMemIds.length > 0) {
        await tx
          .delete(membershipGroupScopes)
          .where(inArray(membershipGroupScopes.mgsMemId, nonOwnerMemIds));

        await tx
          .update(organizationMemberships)
          .set({
            memStatus: "TERMINATED",
            memTerminatedAt: sql`now()`,
            memUpdatedAt: sql`now()`,
          })
          .where(
            and(
              eq(organizationMemberships.memOrgId, orgId),
              ne(organizationMemberships.memBaseAccessLevel, "ORG_OWNER")
            )
          );
      }

      // 7. Anonymize all employee PII rows & mark TERMINATED
      const anonymizedEmps = await tx
        .update(employees)
        .set({
          empLegalFullName: "PURGED_EXPIRED_TRIAL_SUBJECT",
          empWorkEmail: null,
          empPersonalEmail: null,
          empRecoveryExitEmail: null,
          empResidentialAddress: null,
          empEmergencyContactName: null,
          empEmergencyContactPhone: null,
          empStatutoryIdsJson: null,
          empLifecycleStatus: "TERMINATED",
          empIsAttendanceTracked: false,
          empSeparatedAt: sql`COALESCE(${employees.empSeparatedAt}, now())`,
          empUpdatedAt: sql`now()`,
        })
        .where(eq(employees.empOrgId, orgId))
        .returning({ empId: employees.empId });

      // 7b. Revoke any active NPC Circ. 2026-01 PIA and supersede pending AI
      //     pre-checks cleanly without violating ON DELETE RESTRICT or immutability triggers.
      await tx
        .update(aiPiaAttestations)
        .set({
          piaStatus: "REVOKED",
          piaRevokedByUsrId: actorUsrId,
          piaRevokedAt: sql`now()`,
          piaRevokeReason: "EXPIRED_TRIAL_ARCHIVE_PURGED",
        })
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        );

      await tx
        .update(aiDocumentPrechecks)
        .set({
          aipDecision: "SUPERSEDED",
          aipReviewNote: "Superseded during expired trial archive purge.",
        })
        .where(
          and(
            eq(aiDocumentPrechecks.aipOrgId, orgId),
            eq(aiDocumentPrechecks.aipDecision, "PENDING_REVIEW")
          )
        );

      await tx
        .update(aiAnomalyDigests)
        .set({
          aidStatus: "SUPERSEDED",
          aidReviewNote: "Superseded during expired trial archive purge.",
        })
        .where(
          and(
            eq(aiAnomalyDigests.aidOrgId, orgId),
            eq(aiAnomalyDigests.aidStatus, "DRAFT")
          )
        );

      await tx
        .update(aiHandbookDocuments)
        .set({
          ahdStatus: "ARCHIVED",
          ahdArchivedByUsrId: null,
          ahdArchivedAt: sql`now()`,
          ahdUpdatedAt: sql`now()`,
        })
        .where(
          and(
            eq(aiHandbookDocuments.ahdOrgId, orgId),
            inArray(aiHandbookDocuments.ahdStatus, ["DRAFT", "PUBLISHED"])
          )
        );

      // 8. Tombstone organization & entitlements cleanly (idempotent on re-run)
      await tx
        .update(organizations)
        .set({
          orgAiFeaturesEnabled: false,
          orgSuspendedReason: "EXPIRED_TRIAL_ARCHIVE_PURGED",
          orgDpoContactEmail: null,
          orgUpdatedAt: sql`now()`,
        })
        .where(eq(organizations.orgId, orgId));

      const nextOverrides: Record<string, unknown> = {
        ...((target.entOverridesJson ?? {}) as Record<string, unknown>),
        archive_purged_at_utc: executedAtUtc,
        archive_purged_objects_count: objectKeys.length,
      };

      await tx
        .update(organizationEntitlements)
        .set({
          entPreviousStatus: "READ_ONLY_ARCHIVE",
          entStatus: "SUSPENDED",
          entArchivePurgeAt: null,
          entOverridesJson: nextOverrides,
          entUpdatedAt: sql`now()`,
        })
        .where(eq(organizationEntitlements.entId, target.entId));

      // 9. Write immutable superadmin SYSTEM audit record (zero R2 binary read)
      await writeAuditLog(tx, {
        orgId,
        actorUsrId,
        actorMemId: null,
        actorType: "SYSTEM",
        isSuperadmin: true,
        action: "EXPIRED_TRIAL_ARCHIVE_PURGED",
        entityTable: "organizations",
        entityId: orgId,
        ouId: null,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: {
          ent_status: "READ_ONLY_ARCHIVE",
          ent_archive_purge_at: target.entArchivePurgeAt
            ? target.entArchivePurgeAt.toISOString()
            : null,
        },
        afterJson: {
          ent_status: "SUSPENDED",
          org_suspended_reason: "EXPIRED_TRIAL_ARCHIVE_PURGED",
          archive_purged_at_utc: executedAtUtc,
          deleted_storage_objects_count: objectKeys.length,
          revoked_sessions_count: revokedCountForOrg,
          anonymized_employees_count: anonymizedEmps.length,
          aud_r2_binary_accessed: false,
          summary: `Purged expired READ_ONLY_ARCHIVE tenant "${target.orgName}" (${target.orgSlug}): deleted ${objectKeys.length} storage object(s), revoked ${revokedCountForOrg} session(s), anonymized ${anonymizedEmps.length} employee record(s).`,
        },
      });

      purgedTenantIds.push(orgId);
      totalDeletedObjects += objectKeys.length;
      totalRevokedSessions += revokedCountForOrg;
      totalAnonymizedEmployees += anonymizedEmps.length;
    }

    return {
      ok: true,
      purgedTenantCount: purgedTenantIds.length,
      purgedTenantIds,
      deletedStorageObjectCount: totalDeletedObjects,
      revokedSessionsCount: totalRevokedSessions,
      anonymizedEmployeeCount: totalAnonymizedEmployees,
      executedAtUtc,
    };
  };

  if (actorUsrId) {
    return withSuperadminContext(actorUsrId, executePurge);
  }
  return withSystemCronContext(executePurge);
}

/**
 * System-cron wrapper around `runExpiredTrialArchivePurge` (zero human actor UUID)
 * used by the daily compliance & lifecycle maintenance worker.
 */
export async function purgeExpiredArchiveTenants(
  requestMeta?: TrustedRequestMeta,
  options?: {
    readonly onlyOrgId?: string;
  }
): Promise<ExpiredTrialArchivePurgeResult> {
  return runExpiredTrialArchivePurge(null, requestMeta, options);
}
