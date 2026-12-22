import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { organizations } from "@/db/schema/02-tenant-billing";
import {
  employees,
  organizationMemberships,
  orgUnits,
} from "@/db/schema/03-identity-org";
import {
  auditLogs,
  securityIncidents,
} from "@/db/schema/06-probation-compliance";
import { aiPiaAttestations } from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertOuScope,
  AuthzError,
  requireAal2,
  requireFreshReauth,
  type VerifiedSessionContext,
} from "@/lib/authz";
import type { WorkspaceHrAuditEvent } from "@/lib/fixtures/workspace-hr-ops";
import {
  SYNTHETIC_DPO_ALERT_HOST,
  type SecurityIncidentStatus,
  type WorkspaceDbnmsAsirPacket,
  type WorkspaceSecurityIncident,
} from "@/lib/fixtures/workspace-probation-compliance";
import {
  attemptAuditLogTamper,
  buildDbnmsAsirPacket,
  validateAiGovernanceToggle,
  validateSecurityIncidentMutation,
  type AuditLogTamperGuardResult,
  type SecurityIncidentMutationInput,
} from "@/lib/workspace/probation-compliance";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import {
  extractPgErrorInfo,
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

function assertTenantComplianceContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant compliance records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.memberContext) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active tenant organization membership is required."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function summarizeAuditRow(row: {
  readonly audAction: string;
  readonly audEntityTable: string;
  readonly audEntityId: string;
  readonly audOutcome: string;
  readonly audAfterJson: Record<string, unknown> | null;
}): string {
  const explicitSummary =
    row.audAfterJson && typeof row.audAfterJson.summary === "string"
      ? row.audAfterJson.summary
      : null;
  if (explicitSummary) {
    return explicitSummary;
  }
  return `${row.audAction} on ${row.audEntityTable} (${row.audEntityId}) — ${row.audOutcome}.`;
}

export function mapSecurityIncidentToDto(
  row: typeof securityIncidents.$inferSelect
): WorkspaceSecurityIncident {
  return {
    inc_id: row.incId,
    inc_org_id: row.incOrgId,
    inc_ref_code: row.incRefCode,
    inc_title: row.incTitle,
    inc_description: row.incDescription,
    inc_status: row.incStatus,
    inc_impact_confidentiality: row.incImpactConfidentiality,
    inc_impact_integrity: row.incImpactIntegrity,
    inc_impact_availability: row.incImpactAvailability,
    inc_involves_spi: row.incInvolvesSpi,
    inc_affected_subjects_count: row.incAffectedSubjectsCount,
    inc_is_notifiable_breach: row.incIsNotifiableBreach,
    inc_discovered_at: row.incDiscoveredAt.toISOString(),
    inc_npc_72h_due_at: row.incNpc72hDueAt.toISOString(),
    inc_npc_5d_full_due_at: row.incNpc5dFullDueAt.toISOString(),
    inc_npc_notified_at: row.incNpcNotifiedAt
      ? row.incNpcNotifiedAt.toISOString()
      : null,
    inc_dbnms_ticket_ref: row.incDbnmsTicketRef,
    inc_remediation_summary: row.incRemediationSummary,
    inc_reporting_year: row.incReportingYear,
    inc_source: "MANUAL_LOG",
    inc_anomaly_actor_mem_id: null,
    inc_anomaly_window_start_ms: null,
    inc_created_by_mem_id: row.incCreatedByMemId ?? "system",
    inc_updated_at_utc: row.incUpdatedAt.toISOString(),
  };
}

/**
 * Returns OU-scoped append-only `audit_logs` rows for authorized compliance viewers.
 */
export async function listAuditLogs(
  ctx: VerifiedSessionContext,
  options?: { readonly limit?: number }
): Promise<readonly WorkspaceHrAuditEvent[]> {
  const { orgId } = assertTenantComplianceContext(ctx);
  if (!ctx.capabilities.has("compliance.audit.view")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks compliance.audit.view capability.`
    );
  }
  requireAal2(ctx);

  const limit = Math.min(Math.max(options?.limit ?? 150, 1), 300);

  return withTenantContext(orgId, async (tx) => {
    const [rows, empRows, ouRows] = await Promise.all([
      tx
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.audOrgId, orgId))
        .orderBy(desc(auditLogs.audCreatedAt))
        .limit(limit),
      tx
        .select({
          empMemId: employees.empMemId,
          empLegalFullName: employees.empLegalFullName,
        })
        .from(employees),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits),
    ]);

    const nameByMemId = new Map<string, string>();
    for (const emp of empRows) {
      if (emp.empMemId) {
        nameByMemId.set(emp.empMemId, emp.empLegalFullName);
      }
    }

    const ouPathById = new Map(ouRows.map((u) => [u.ouId, u.ouMaterializedPath]));

    const filtered = ctx.isGlobalScope
      ? rows
      : rows.filter((row) => {
          if (!row.audOuId) return false;
          const ouPath = ouPathById.get(row.audOuId);
          if (!ouPath) return false;
          try {
            assertOuScope(ctx, ouPath);
            return true;
          } catch {
            return false;
          }
        });

    return filtered.map((row) => {
      const normalizedOutcome: "ALLOWED" | "BLOCKED" | "ALERT" =
        row.audOutcome === "BLOCKED"
          ? "BLOCKED"
          : row.audOutcome === "ALERT"
            ? "ALERT"
            : "ALLOWED";

      return {
        aud_id: row.audId,
        aud_org_id: row.audOrgId ?? orgId,
        aud_actor_mem_id: row.audActorMemId ?? "system",
        aud_actor_name:
          (row.audActorMemId && nameByMemId.get(row.audActorMemId)) ||
          (row.audActorType === "SYSTEM" ? "System Engine" : "Authorized Actor"),
        aud_actor_type: row.audActorType,
        aud_entity_table: row.audEntityTable,
        aud_action: row.audAction,
        aud_target_id: row.audEntityId,
        aud_ou_id: row.audOuId,
        aud_outcome: normalizedOutcome,
        aud_retention_months: 24,
        aud_summary: summarizeAuditRow(row),
        aud_created_at_utc: row.audCreatedAt.toISOString(),
      };
    });
  });
}

/**
 * Live 405 Append-Only Audit Tamper Probe.
 *
 * Executes an actual SQL UPDATE/DELETE against `public.audit_logs` under
 * `loombrace_app` wrapped in an explicit PostgreSQL SAVEPOINT, catches the
 * `42501` privilege/trigger rejection, executes `ROLLBACK TO SAVEPOINT` and
 * `RELEASE SAVEPOINT` before writing a permanent `BLOCKED` audit entry, and
 * returns HTTP 405 (`405_AUDIT_LOG_IMMUTABLE`).
 */
export async function probeAuditLogTamper(
  ctx: VerifiedSessionContext,
  input: { readonly operation: "UPDATE" | "DELETE"; readonly audId?: string },
  requestMeta: TrustedRequestMeta
): Promise<AuditLogTamperGuardResult & { readonly pgErrorCode: string }> {
  const { orgId, memId } = assertTenantComplianceContext(ctx);
  if (!ctx.capabilities.has("compliance.audit.view")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks compliance.audit.view capability.`
    );
  }
  requireAal2(ctx);

  const probeOutcome = await withTenantContext(orgId, async (tx) => {
    let targetAudId = input.audId ?? null;
    if (!targetAudId) {
      const [latest] = await tx
        .select({ audId: auditLogs.audId })
        .from(auditLogs)
        .where(eq(auditLogs.audOrgId, orgId))
        .orderBy(desc(auditLogs.audCreatedAt))
        .limit(1);
      targetAudId = latest?.audId ?? randomUUID();
    }

    let pgCode = "42501";
    let pgBlocked = false;

    // Nested Drizzle transaction invokes postgres.js's native SAVEPOINT + ROLLBACK TO
    // SAVEPOINT with an isolated error latch, keeping the outer `tx` healthy so the
    // permanent `BLOCKED` audit_logs row commits without 25P02 or outer rollback.
    try {
      await tx.transaction(async (spTx) => {
        if (input.operation === "UPDATE") {
          await spTx.execute(sql`
            UPDATE public.audit_logs
            SET aud_action = 'TAMPER_ATTEMPT'
            WHERE aud_id = ${targetAudId}::uuid
          `);
        } else {
          await spTx.execute(sql`
            DELETE FROM public.audit_logs
            WHERE aud_id = ${targetAudId}::uuid
          `);
        }
        // Defensive rollback if a non-standard privilege environment ever allowed execution
        throw new ModuleError(
          500,
          "500_AUDIT_IMMUTABILITY_VIOLATION",
          "Database append-only guard failed to reject audit_logs mutation."
        );
      });
    } catch (err) {
      if (err instanceof ModuleError && err.code === "500_AUDIT_IMMUTABILITY_VIOLATION") {
        throw err;
      }
      const pg = extractPgErrorInfo(err);
      pgCode = pg.code ?? "42501";
      pgBlocked = true;
    }

    if (!pgBlocked) {
      throw new ModuleError(
        500,
        "500_AUDIT_IMMUTABILITY_VIOLATION",
        "Database append-only guard failed to reject audit_logs mutation."
      );
    }

    const guard = attemptAuditLogTamper({
      operation: input.operation,
      audId: targetAudId,
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: `AUDIT_LOG_${input.operation}_TAMPER_BLOCKED`,
      entityTable: "audit_logs",
      entityId: targetAudId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "BLOCKED",
      requestMeta,
      beforeJson: {
        probed_operation: input.operation,
        target_aud_id: targetAudId,
      },
      afterJson: {
        blocked: true,
        code: guard.code,
        pg_error_code: pgCode,
        summary: guard.message,
      },
    });

    return {
      ...guard,
      pgErrorCode: pgCode,
    };
  });

  return probeOutcome;
}

/**
 * Logs a new RA 10173 / NPC Circular 16-03 security incident, calculates 72h & 5d
 * statutory deadlines, enqueues a DPO/Owner alert into `outbox_jobs` when
 * notifiable, and records a synchronous `audit_logs` entry.
 */
export async function createSecurityIncident(
  ctx: VerifiedSessionContext,
  input: SecurityIncidentMutationInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly incident: WorkspaceSecurityIncident;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantComplianceContext(ctx);
  requireAal2(ctx);

  const actor = ctx.memberContext!;
  const nowIso = new Date().toISOString();

  const validation = validateSecurityIncidentMutation({
    actor,
    input,
    referenceNowIsoUtc: nowIso,
  });

  if (!validation.ok) {
    throw new ModuleError(
      validation.httpStatus,
      validation.code,
      validation.message
    );
  }

  const created = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const existingYearRows = await tx
      .select({ incId: securityIncidents.incId })
      .from(securityIncidents)
      .where(
        and(
          eq(securityIncidents.incOrgId, orgId),
          eq(securityIncidents.incReportingYear, validation.reportingYear)
        )
      );

    const nextSeq = existingYearRows.length + 1;
    const suffix = randomUUID().slice(0, 4).toUpperCase();
    const incRefCode = `INC-${validation.reportingYear}-${String(nextSeq).padStart(3, "0")}-${suffix}`;
    const incStatus: SecurityIncidentStatus = input.inc_status ?? "TRIAGE";
    const npcNotifiedAt =
      incStatus === "NPC_NOTIFIED"
        ? new Date(input.inc_npc_notified_at ?? nowIso)
        : input.inc_npc_notified_at
          ? new Date(input.inc_npc_notified_at)
          : null;

    const [inserted] = await tx
      .insert(securityIncidents)
      .values({
        incOrgId: orgId,
        incRefCode,
        incTitle: validation.cleanedTitle,
        incDescription: validation.cleanedDescription,
        incStatus,
        incImpactConfidentiality: input.inc_impact_confidentiality,
        incImpactIntegrity: input.inc_impact_integrity,
        incImpactAvailability: input.inc_impact_availability,
        incInvolvesSpi: input.inc_involves_spi,
        incAffectedSubjectsCount: input.inc_affected_subjects_count,
        incIsNotifiableBreach: validation.timers.inc_is_notifiable_breach,
        incDiscoveredAt: new Date(validation.timers.inc_discovered_at),
        incNpc72hDueAt: new Date(validation.timers.inc_npc_72h_due_at),
        incNpc5dFullDueAt: new Date(validation.timers.inc_npc_5d_full_due_at),
        incNpcNotifiedAt: npcNotifiedAt,
        incDbnmsTicketRef: validation.cleanedDbnmsRef,
        incRemediationSummary: validation.cleanedRemediation,
        incReportingYear: validation.reportingYear,
        incCreatedByMemId: memId,
      })
      .returning();

    let queuedObxId: string | null = null;
    if (inserted.incIsNotifiableBreach) {
      const enqueued = await enqueueOutboxJob(tx, {
        orgId,
        jobType: "SECURITY_INCIDENT_DPO_ALERT",
        idempotencyKey: `sec-inc-alert:${orgId}:${inserted.incId}`,
        payloadJson: {
          event: "SECURITY_INCIDENT_DPO_ALERT",
          inc_id: inserted.incId,
          inc_ref_code: inserted.incRefCode,
          notifiable_breach: true,
          involves_spi: inserted.incInvolvesSpi,
          affected_subjects_count: inserted.incAffectedSubjectsCount,
          npc_72h_due_at: inserted.incNpc72hDueAt.toISOString(),
          npc_5d_full_due_at: inserted.incNpc5dFullDueAt.toISOString(),
          recipient_roles: ["ORG_OWNER", "DPO"],
          sla_minutes: 15,
          endpoint_host: SYNTHETIC_DPO_ALERT_HOST,
        },
      });
      queuedObxId = enqueued.obxId;
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SECURITY_INCIDENT_CREATED",
      entityTable: "security_incidents",
      entityId: inserted.incId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: inserted.incIsNotifiableBreach ? "ALERT" : "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        inc_ref_code: inserted.incRefCode,
        inc_status: inserted.incStatus,
        inc_is_notifiable_breach: inserted.incIsNotifiableBreach,
        inc_npc_72h_due_at: inserted.incNpc72hDueAt.toISOString(),
        summary: `Logged ${inserted.incRefCode} ("${inserted.incTitle}") — ${inserted.incIsNotifiableBreach ? "Notifiable breach (72h NPC timer armed)" : "Non-notifiable ASIR incident"}.`,
      },
    });

    return {
      incident: mapSecurityIncidentToDto(inserted),
      queuedObxId,
    };
  });

  if (created.queuedObxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [created.queuedObxId] });
  }

  return {
    ok: true,
    incident: created.incident,
    message: `Logged ${created.incident.inc_ref_code}: ${validation.message}`,
  };
}

/**
 * Updates security incident workflow status, DBNMS ticket reference, and
 * remediation summary (`ORG_OWNER` or `mem_is_dpo = true` + AAL2).
 */
export async function updateSecurityIncident(
  ctx: VerifiedSessionContext,
  input: {
    readonly incId: string;
    readonly inc_status: SecurityIncidentStatus;
    readonly inc_dbnms_ticket_ref?: string | null;
    readonly inc_remediation_summary: string;
  },
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly incident: WorkspaceSecurityIncident;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantComplianceContext(ctx);
  requireAal2(ctx);

  const isAuthorizedDpoOrOwner =
    (ctx.isOwner || ctx.isDpo) &&
    ctx.capabilities.has("compliance.incidents.manage");

  if (!isAuthorizedDpoOrOwner) {
    throw new ModuleError(
      403,
      "403_DPO_OR_OWNER_REQUIRED",
      "403 Forbidden (403_DPO_OR_OWNER_REQUIRED): Updating security incidents requires ORG_OWNER or designated DPO (mem_is_dpo = true)."
    );
  }

  const cleanedRemediation = input.inc_remediation_summary.trim();
  const cleanedDbnmsRef = input.inc_dbnms_ticket_ref?.trim() || null;

  const updatedIncident = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [existing] = await tx
      .select()
      .from(securityIncidents)
      .where(
        and(
          eq(securityIncidents.incOrgId, orgId),
          eq(securityIncidents.incId, input.incId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_INCIDENT_NOT_FOUND",
        "Security incident record not found in this organization."
      );
    }

    const nextNpcNotifiedAt =
      input.inc_status === "NPC_NOTIFIED"
        ? existing.incNpcNotifiedAt ?? new Date()
        : existing.incNpcNotifiedAt;

    const [updated] = await tx
      .update(securityIncidents)
      .set({
        incStatus: input.inc_status,
        incDbnmsTicketRef: cleanedDbnmsRef,
        incRemediationSummary: cleanedRemediation,
        incNpcNotifiedAt: nextNpcNotifiedAt,
        incUpdatedAt: sql`now()`,
      })
      .where(eq(securityIncidents.incId, existing.incId))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "SECURITY_INCIDENT_UPDATED",
      entityTable: "security_incidents",
      entityId: updated.incId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        inc_status: existing.incStatus,
        inc_dbnms_ticket_ref: existing.incDbnmsTicketRef,
      },
      afterJson: {
        inc_ref_code: updated.incRefCode,
        inc_status: updated.incStatus,
        inc_dbnms_ticket_ref: updated.incDbnmsTicketRef,
        summary: `Updated ${updated.incRefCode} to ${updated.incStatus}${updated.incDbnmsTicketRef ? ` (DBNMS Ref ${updated.incDbnmsTicketRef})` : ""}.`,
      },
    });

    return mapSecurityIncidentToDto(updated);
  });

  return {
    ok: true,
    incident: updatedIncident,
    message: `Updated ${updatedIncident.inc_ref_code} status to ${updatedIncident.inc_status}.`,
  };
}

/**
 * Compiles an Annual Security Incident Report (DBNMS / ASIR) or Zero-Incident
 * ASIR Declaration Packet directly from live PostgreSQL `security_incidents`.
 */
export async function exportDbnmsAsirPacket(
  ctx: VerifiedSessionContext,
  year: number,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly packet: WorkspaceDbnmsAsirPacket;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantComplianceContext(ctx);
  if (!ctx.capabilities.has("compliance.asir.export")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks compliance.asir.export capability.`
    );
  }
  requireAal2(ctx);

  const packet = await withTenantContext(orgId, async (tx) => {
    const [incidentRows, dpoMemberRows] = await Promise.all([
      tx
        .select()
        .from(securityIncidents)
        .where(
          and(
            eq(securityIncidents.incOrgId, orgId),
            eq(securityIncidents.incReportingYear, year)
          )
        )
        .orderBy(desc(securityIncidents.incDiscoveredAt)),
      tx
        .select({
          empLegalFullName: employees.empLegalFullName,
        })
        .from(organizationMemberships)
        .innerJoin(
          employees,
          eq(employees.empMemId, organizationMemberships.memId)
        )
        .where(
          and(
            eq(organizationMemberships.memOrgId, orgId),
            eq(organizationMemberships.memIsDpo, true),
            eq(organizationMemberships.memStatus, "ACTIVE")
          )
        )
        .limit(1),
    ]);

    const dpoName =
      dpoMemberRows[0]?.empLegalFullName ??
      ctx.employee?.empLegalFullName ??
      ctx.user.name;

    const generatedAtIso = new Date().toISOString();
    const compiled = buildDbnmsAsirPacket({
      year,
      incidents: incidentRows.map(mapSecurityIncidentToDto),
      orgName: ctx.activeOrg!.orgName,
      dpoName,
      generatedAtIso,
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "COMPLIANCE_ASIR_EXPORTED",
      entityTable: "security_incidents",
      entityId: compiled.asir_id,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        year,
        total_incidents: compiled.totalIncidents,
        is_zero_incident_declaration: compiled.isZeroIncidentDeclaration,
        manifest_sha256: compiled.manifestSha256,
        summary: compiled.isZeroIncidentDeclaration
          ? `Exported ${year} Zero-Incident ASIR Declaration Packet (${compiled.asir_id}).`
          : `Exported ${year} DBNMS / ASIR Summary Packet (${compiled.totalIncidents} incidents, ${compiled.asir_id}).`,
      },
    });

    return compiled;
  });

  return {
    ok: true,
    packet,
    message: packet.isZeroIncidentDeclaration
      ? `Compiled ${year} Zero-Incident ASIR Declaration Packet (${packet.asir_id}) from live register.`
      : `Compiled ${year} DBNMS / ASIR Summary Packet (${packet.totalIncidents} recorded incidents, ${packet.asir_id}).`,
  };
}

/**
 * Reconciled Owner-only toggle for `organizations.org_ai_features_enabled`:
 * - Enforces `ORG_OWNER` authority, `requireAal2`, and `requireFreshReauth`.
 * - Enabling (`nextEnabled = true`) strictly requires an existing `ACTIVE`
 *   `ai_pia_attestations` record so this route can never bypass the NPC
 *   Circular No. 2026-01 PIA governance ledger (`POST /api/workspace/ai/pia`).
 * - Disabling (`nextEnabled = false`) is idempotent: revokes any `ACTIVE` PIA
 *   row cleanly (or succeeds cleanly if none exists) and sets
 *   `org_ai_features_enabled = false`.
 */
export async function toggleAiGovernance(
  ctx: VerifiedSessionContext,
  input: { readonly nextEnabled: boolean; readonly piaAttested: boolean },
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantComplianceContext(ctx);
  requireAal2(ctx, { forceForAll: true });

  const actor = ctx.memberContext!;
  const check = validateAiGovernanceToggle({
    actor,
    nextEnabled: input.nextEnabled,
    piaAttested: input.piaAttested,
  });

  if (!check.ok) {
    throw new ModuleError(check.httpStatus, check.code, check.message);
  }

  requireFreshReauth(ctx);

  const result = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[existing], [activePia]] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select()
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
    ]);

    if (!existing) {
      throw new ModuleError(
        404,
        "404_ORG_NOT_FOUND",
        "Organization record could not be located."
      );
    }

    if (check.nextEnabled && !activePia) {
      throw new ModuleError(
        422,
        "422_PIA_ATTESTATION_REQUIRED",
        "422 Unprocessable Entity (422_PIA_ATTESTATION_REQUIRED): Enabling optional AI features requires recording a full NPC Circular No. 2026-01 PIA attestation (reference code, DPO name, and all three attestations) via POST /api/workspace/ai/pia."
      );
    }

    if (!check.nextEnabled && activePia) {
      await tx
        .update(aiPiaAttestations)
        .set({
          piaStatus: "REVOKED",
          piaRevokedByUsrId: ctx.user.id,
          piaRevokedAt: sql`now()`,
          piaRevokeReason: "Disabled via AI Governance compliance control.",
        })
        .where(eq(aiPiaAttestations.piaId, activePia.piaId));
    }

    await tx
      .update(organizations)
      .set({
        orgAiFeaturesEnabled: check.nextEnabled,
        orgUpdatedAt: sql`now()`,
      })
      .where(eq(organizations.orgId, orgId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_GOVERNANCE_TOGGLED",
      entityTable: "organizations",
      entityId: orgId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        org_ai_features_enabled: existing.orgAiFeaturesEnabled,
        active_pia_id: activePia?.piaId ?? null,
      },
      afterJson: {
        org_ai_features_enabled: check.nextEnabled,
        pia_attested: input.piaAttested,
        revoked_pia_id: !check.nextEnabled && activePia ? activePia.piaId : null,
        summary: check.message,
      },
    });

    return {
      ok: true as const,
      orgAiFeaturesEnabled: check.nextEnabled,
      message: check.message,
    };
  });

  return result;
}
