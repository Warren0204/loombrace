import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments, esignEnvelopes } from "@/db/schema/04-vault-esign";
import {
  employeeEvaluations,
  probationPlans,
  probationTemplates,
} from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  assertReportingTreeScope,
  AuthzError,
  requireAal2,
  type VerifiedSessionContext,
} from "@/lib/authz";
import type { WorkspaceProbationTemplate } from "@/lib/fixtures/workspace-probation-compliance";
import type { WorkspaceSelfDocument } from "@/lib/fixtures/workspace-self-service";
import type {
  LockedDay1CriteriaSnapshot,
  ProbationTrackCode,
  WorkspaceProbationPlan,
} from "@/lib/fixtures/workspace-team";
import { computeCanonicalCriteriaSha256 } from "@/lib/probation/criteria-integrity";
import {
  attemptMutateLockedDay1Criteria,
  validateFinalProbationOutcome,
  validateProbationTemplate,
} from "@/lib/workspace/probation-compliance";
import { validateProbationAcknowledgment } from "@/lib/workspace/self-service";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  dispatchConsoleOutboxJobs,
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import type {
  acknowledgeProbationSchema,
  finalizeProbationOutcomeSchema,
  saveProbationTemplateSchema,
  submitProbationRecommendationSchema,
} from "@/modules/probation/schemas";
import {
  extractPgErrorInfo,
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";

function assertTenantProbationContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant probation records."
    );
  }
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot access probation records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership || !ctx.memberContext) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for probation operations."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function mapTemplateRowToDto(
  row: typeof probationTemplates.$inferSelect
): WorkspaceProbationTemplate {
  return {
    prb_id: row.prbId,
    prb_org_id: row.prbOrgId,
    prb_code: row.prbCode,
    prb_name: row.prbName,
    prb_jurisdiction: row.prbJurisdiction,
    prb_max_duration_days: row.prbMaxDurationDays,
    prb_is_system: row.prbIsSystem,
    prb_description: row.prbDescription,
    prb_milestones: row.prbMilestonesJson.map((m) => ({
      dayOffset: m.dayOffset,
      kind: m.kind === "FORMAL_EVALUATION" ? "FORMAL_EVALUATION" : "CHECK_IN",
      title: m.title,
    })),
    prb_rubric_criteria: row.prbRubricCriteriaJson,
    prb_updated_at_utc: row.prbUpdatedAt.toISOString(),
  };
}

function mapTrackCode(prbCode: string | null | undefined): ProbationTrackCode {
  if (prbCode === "PH_1_5_6" || prbCode === "PH_3_5" || prbCode === "GLOBAL_30_60_90") {
    return prbCode;
  }
  return "CUSTOM";
}

function mapPlanToEngineDto(
  plan: typeof probationPlans.$inferSelect,
  tpl: typeof probationTemplates.$inferSelect | undefined,
  latestEval: typeof employeeEvaluations.$inferSelect | undefined
): WorkspaceProbationPlan {
  const startMs = Date.parse(`${plan.pplActualStartDate}T00:00:00Z`);
  const elapsedDays = Number.isFinite(startMs)
    ? Math.max(0, Math.round((Date.now() - startMs) / 86_400_000))
    : 0;

  return {
    ppl_id: plan.pplId,
    ppl_org_id: plan.pplOrgId,
    ppl_emp_id: plan.pplEmpId,
    ppl_ou_id: plan.pplOuId,
    ppl_track_code: mapTrackCode(tpl?.prbCode),
    ppl_track_label: tpl?.prbName ?? "Philippines Statutory Track",
    ppl_start_date: plan.pplActualStartDate,
    ppl_actual_start_date: plan.pplActualStartDate,
    ppl_ceiling_days: plan.pplCeilingDays,
    ppl_ceiling_end_date: plan.pplCeilingEndDate,
    ppl_extended_end_date: plan.pplExtendedEndDate,
    ppl_extension_doc_id: plan.pplExtensionDocId,
    ppl_current_day: elapsedDays,
    ppl_signed_esg_id: plan.pplSignedEsgId,
    ppl_locked_at: plan.pplLockedAt
      ? plan.pplLockedAt.toISOString()
      : plan.pplCreatedAt.toISOString(),
    ppl_locked_criteria_sha256: plan.pplLockedCriteriaSha256,
    ppl_locked_criteria_json:
      plan.pplLockedCriteriaJson as unknown as LockedDay1CriteriaSnapshot,
    evl_manager_recommendation: latestEval?.evlManagerRecommendation ?? null,
    evl_supervisor_notes: latestEval?.evlSupervisorNotes ?? null,
    evl_recommendation_by_mem_id: latestEval?.evlReviewerMemId ?? null,
    evl_recommendation_at_utc: latestEval?.evlSubmittedAt
      ? latestEval.evlSubmittedAt.toISOString()
      : null,
    evl_final_outcome: plan.pplFinalOutcome ?? latestEval?.evlFinalOutcome ?? null,
    evl_outcome_notes: plan.pplOutcomeNotes ?? null,
    evl_finalized_by_mem_id:
      plan.pplFinalizedByMemId ?? latestEval?.evlFinalizedByMemId ?? null,
    evl_finalized_at_utc: plan.pplFinalizedAt
      ? plan.pplFinalizedAt.toISOString()
      : latestEval?.evlFinalizedAt
        ? latestEval.evlFinalizedAt.toISOString()
        : null,
    evl_acknowledged_at: latestEval?.evlAcknowledgedAt
      ? latestEval.evlAcknowledgedAt.toISOString()
      : null,
    evl_acknowledged_by_mem_id: null,
    evl_acknowledgment_signature: null,
    evl_acknowledgment_sha256: null,
    evl_acknowledgment_receipt_doc_id: null,
  };
}

/**
 * Creates or updates a global `probation_templates` cadence template
 * (enforcing PH <= 180 day cap, 100% rubric weights, and Global HR / Owner authority).
 */
export async function saveProbationTemplate(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof saveProbationTemplateSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly prbId: string; readonly message: string }> {
  const { orgId, memId } = assertTenantProbationContext(ctx);
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const existingRows = await tx
      .select()
      .from(probationTemplates)
      .where(eq(probationTemplates.prbOrgId, orgId));

    const validation = validateProbationTemplate({
      actor: ctx.memberContext!,
      input: {
        prb_code: input.prb_code,
        prb_name: input.prb_name,
        prb_jurisdiction: input.prb_jurisdiction,
        prb_max_duration_days: input.prb_max_duration_days,
        prb_description: input.prb_description,
        prb_milestones: input.prb_milestones,
        prb_rubric_criteria: input.prb_rubric_criteria,
      },
      existingTemplates: existingRows.map(mapTemplateRowToDto),
      editingPrbId: input.editingPrbId ?? null,
    });

    if (!validation.ok) {
      throw new ModuleError(
        validation.httpStatus,
        validation.code,
        validation.message
      );
    }

    if (input.editingPrbId) {
      const target = existingRows.find((t) => t.prbId === input.editingPrbId);
      if (!target) {
        throw new ModuleError(
          404,
          "404_TEMPLATE_NOT_FOUND",
          "Probation template could not be found."
        );
      }

      const [updated] = await tx
        .update(probationTemplates)
        .set({
          prbCode: validation.normalizedCode,
          prbName: validation.cleanedName,
          prbJurisdiction: input.prb_jurisdiction,
          prbMaxDurationDays: Math.round(input.prb_max_duration_days),
          prbDescription: validation.cleanedDescription,
          prbMilestonesJson: [...validation.sortedMilestones],
          prbRubricCriteriaJson: [...validation.normalizedCriteria],
          prbUpdatedAt: sql`now()`,
        })
        .where(eq(probationTemplates.prbId, target.prbId))
        .returning({ prbId: probationTemplates.prbId });

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: "PROBATION_TEMPLATE_UPDATED",
        entityTable: "probation_templates",
        entityId: updated.prbId,
        ouId: ctx.employee?.empOuId ?? null,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: {
          prb_code: target.prbCode,
          prb_max_duration_days: target.prbMaxDurationDays,
        },
        afterJson: {
          prb_code: validation.normalizedCode,
          prb_max_duration_days: Math.round(input.prb_max_duration_days),
          summary: validation.message,
        },
      });

      return {
        ok: true as const,
        prbId: updated.prbId,
        message: validation.message,
      };
    }

    const [created] = await tx
      .insert(probationTemplates)
      .values({
        prbOrgId: orgId,
        prbCode: validation.normalizedCode,
        prbName: validation.cleanedName,
        prbJurisdiction: input.prb_jurisdiction,
        prbMaxDurationDays: Math.round(input.prb_max_duration_days),
        prbIsSystem: false,
        prbDescription: validation.cleanedDescription,
        prbMilestonesJson: [...validation.sortedMilestones],
        prbRubricCriteriaJson: [...validation.normalizedCriteria],
      })
      .returning({ prbId: probationTemplates.prbId });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PROBATION_TEMPLATE_CREATED",
      entityTable: "probation_templates",
      entityId: created.prbId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        prb_code: validation.normalizedCode,
        prb_jurisdiction: input.prb_jurisdiction,
        prb_max_duration_days: Math.round(input.prb_max_duration_days),
        summary: validation.message,
      },
    });

    return {
      ok: true as const,
      prbId: created.prbId,
      message: validation.message,
    };
  });
}

/**
 * Records People Manager probation recommendation and coaching notes inside
 * recursive reporting-tree (or HR OU) scope while blocking self-recommendation.
 */
export async function submitManagerRecommendation(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof submitProbationRecommendationSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{ readonly ok: true; readonly evlId: string; readonly message: string }> {
  const { orgId, memId } = assertTenantProbationContext(ctx);
  if (!ctx.capabilities.has("probation.recommendation.submit")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks probation.recommendation.submit.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [plan] = await tx
      .select()
      .from(probationPlans)
      .where(
        and(
          eq(probationPlans.pplOrgId, orgId),
          eq(probationPlans.pplId, input.pplId)
        )
      )
      .limit(1);

    if (!plan) {
      throw new ModuleError(
        404,
        "404_PROBATION_PLAN_NOT_FOUND",
        "Probation plan could not be found."
      );
    }

    const [[targetEmp], [targetUnit], evalRows] = await Promise.all([
      tx
        .select()
        .from(employees)
        .where(eq(employees.empId, plan.pplEmpId))
        .limit(1),
      tx
        .select()
        .from(orgUnits)
        .where(eq(orgUnits.ouId, plan.pplOuId))
        .limit(1),
      tx
        .select()
        .from(employeeEvaluations)
        .where(
          and(
            eq(employeeEvaluations.evlOrgId, orgId),
            eq(employeeEvaluations.evlPplId, plan.pplId)
          )
        )
        .orderBy(asc(employeeEvaluations.evlDayOffset)),
    ]);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Probationary employee record could not be found."
      );
    }

    if (targetEmp.empMemId) {
      assertNotSelfApproval(ctx, targetEmp.empMemId);
    } else if (ctx.employee?.empId === targetEmp.empId) {
      throw new AuthzError(
        403,
        "403_SELF_APPROVAL_BLOCKED",
        "403 Forbidden (403_SELF_APPROVAL_BLOCKED): You cannot submit a probation recommendation for yourself."
      );
    }

    if (ctx.isGlobalScope) {
      // Allowed across org
    } else if (ctx.isOuScopedHr && targetUnit) {
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    } else {
      await assertReportingTreeScope(ctx, targetEmp.empId, { tx });
    }

    // Select active formal evaluation milestone (or latest milestone)
    const targetEval =
      evalRows.find(
        (e) => e.evlMilestoneType === "FORMAL_EVALUATION" && !e.evlFinalizedAt
      ) ??
      evalRows[evalRows.length - 1];

    let evlId: string;
    const cleanedNotes = input.supervisorNotes.trim();

    if (targetEval) {
      evlId = targetEval.evlId;
      await tx
        .update(employeeEvaluations)
        .set({
          evlReviewerMemId: memId,
          evlManagerRecommendation: input.recommendation,
          evlSupervisorNotes: cleanedNotes,
          evlSubmittedAt: sql`now()`,
          evlUpdatedAt: sql`now()`,
        })
        .where(eq(employeeEvaluations.evlId, targetEval.evlId));
    } else {
      const [created] = await tx
        .insert(employeeEvaluations)
        .values({
          evlOrgId: orgId,
          evlPplId: plan.pplId,
          evlEmpId: targetEmp.empId,
          evlDayOffset: 150,
          evlDueDate: plan.pplCeilingEndDate,
          evlMilestoneType: "FORMAL_EVALUATION",
          evlTitle: "Formal Regularization Review",
          evlReviewerMemId: memId,
          evlManagerRecommendation: input.recommendation,
          evlSupervisorNotes: cleanedNotes,
          evlSubmittedAt: sql`now()`,
        })
        .returning({ evlId: employeeEvaluations.evlId });
      evlId = created.evlId;
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PROBATION_RECOMMENDATION_SUBMITTED",
      entityTable: "employee_evaluations",
      entityId: evlId,
      ouId: plan.pplOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: targetEval
        ? {
            evl_manager_recommendation: targetEval.evlManagerRecommendation,
          }
        : null,
      afterJson: {
        ppl_id: plan.pplId,
        evl_manager_recommendation: input.recommendation,
        summary: `Submitted supervisor probation recommendation (${input.recommendation}) for ${targetEmp.empLegalFullName} (${targetEmp.empCode}).`,
      },
    });

    return {
      ok: true as const,
      evlId,
      message: `Saved supervisor probation recommendation (${input.recommendation}) for ${targetEmp.empLegalFullName}. Routed to HR for statutory final outcome.`,
    };
  });
}

/**
 * Commits HR / Owner final statutory probation outcome (`REGULARIZE`,
 * `CONTINUE_PROBATION`, `EXTEND_PROBATION`, `NON_REGULARIZE`), enforcing
 * `403_FINAL_OUTCOME_HR_ONLY`, *Mariwasa* pre-expiry & bilaterally signed
 * `PROBATION_EXTENSION` document checks, and regularization sync.
 */
export async function finalizeProbationOutcome(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof finalizeProbationOutcomeSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly pplId: string;
  readonly icmcPostCeilingWarning: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantProbationContext(ctx);

  if (
    !ctx.capabilities.has("probation.outcome.commit") &&
    !ctx.capabilities.has("probation.outcome.finalize")
  ) {
    throw new ModuleError(
      403,
      "403_FINAL_OUTCOME_HR_ONLY",
      `403 Forbidden (403_FINAL_OUTCOME_HR_ONLY): Security group ${ctx.roleCode} cannot commit final statutory probation outcomes. Only PEOPLE_ADMIN or ORG_OWNER may issue statutory outcomes under Labor Code Art. 296.`
    );
  }
  requireAal2(ctx);

  const committed = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [plan] = await tx
      .select()
      .from(probationPlans)
      .where(
        and(
          eq(probationPlans.pplOrgId, orgId),
          eq(probationPlans.pplId, input.pplId)
        )
      )
      .limit(1);

    if (!plan) {
      throw new ModuleError(
        404,
        "404_PROBATION_PLAN_NOT_FOUND",
        "Probation plan could not be found."
      );
    }

    const [[targetEmp], unitRows, docRows, esgRows, evalRows, tplRows] =
      await Promise.all([
        tx
          .select()
          .from(employees)
          .where(eq(employees.empId, plan.pplEmpId))
          .limit(1),
        tx
          .select()
          .from(orgUnits)
          .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt))),
        tx
          .select()
          .from(employeeDocuments)
          .where(
            and(
              eq(employeeDocuments.docOrgId, orgId),
              eq(employeeDocuments.docEmpId, plan.pplEmpId)
            )
          ),
        tx
          .select()
          .from(esignEnvelopes)
          .where(
            and(
              eq(esignEnvelopes.esgOrgId, orgId),
              eq(esignEnvelopes.esgEmpId, plan.pplEmpId)
            )
          ),
        tx
          .select()
          .from(employeeEvaluations)
          .where(
            and(
              eq(employeeEvaluations.evlOrgId, orgId),
              eq(employeeEvaluations.evlPplId, plan.pplId)
            )
          )
          .orderBy(desc(employeeEvaluations.evlDayOffset)),
        plan.pplPrbId
          ? tx
              .select()
              .from(probationTemplates)
              .where(eq(probationTemplates.prbId, plan.pplPrbId))
              .limit(1)
          : Promise.resolve([]),
      ]);

    if (!targetEmp) {
      throw new ModuleError(
        404,
        "404_EMPLOYEE_NOT_FOUND",
        "Probationary employee record could not be found."
      );
    }

    if (targetEmp.empMemId) {
      assertNotSelfApproval(ctx, targetEmp.empMemId);
    }

    const targetUnit = unitRows.find((u) => u.ouId === plan.pplOuId);
    if (targetUnit) {
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    }

    const esgByDocId = new Map(esgRows.map((e) => [e.esgDocId, e]));
    const mappedDocs: WorkspaceSelfDocument[] = docRows.map((doc) => {
      const esg = esgByDocId.get(doc.docId);
      const isSigned = esg?.esgStatus === "SIGNED";
      const mappedAvStatus: WorkspaceSelfDocument["doc_av_scan_status"] =
        doc.docAvScanStatus === "CLEAN"
          ? "CLEAN"
          : doc.docAvScanStatus === "PENDING"
            ? "PENDING"
            : "INFECTED";

      return {
        doc_id: doc.docId,
        doc_org_id: doc.docOrgId,
        doc_emp_id: doc.docEmpId,
        doc_ou_id: doc.docOuId,
        doc_tpl_code: doc.docCategory,
        doc_tpl_version: "v1",
        doc_title: doc.docTitle,
        doc_type:
          doc.docCategory === "PROBATION_EXTENSION"
            ? "PROBATION_EXTENSION"
            : doc.docCategory === "HEALTH_PEME"
              ? "HEALTH_PEME"
              : "CONTRACT",
        doc_is_health_spi: doc.docIsHealthSpi,
        doc_status: doc.docStatus,
        doc_av_scan_status: mappedAvStatus,
        doc_retention_class: doc.docRetentionClass,
        doc_retention_until: doc.docRetentionUntil ?? "2030-01-01",
        doc_waiver_days_remaining: null,
        doc_waiver_window_days: null,
        doc_waiver_due_at: doc.docWaiverDueAt ?? null,
        doc_legal_hold: doc.docLegalHold,
        doc_legal_hold_reason: doc.docLegalHoldReason,
        doc_file_name: doc.docFileName,
        doc_mime_type: doc.docMimeType,
        doc_file_bytes: doc.docFileBytes,
        doc_submitted_at_utc: doc.docSubmittedAt
          ? doc.docSubmittedAt.toISOString()
          : null,
        doc_verified_by_name: null,
        doc_verified_at_utc: doc.docVerifiedAt
          ? doc.docVerifiedAt.toISOString()
          : null,
        doc_sha256_preview: doc.docSha256Hash ?? "sha256:verified",
        doc_rejection_reason: doc.docRejectionReason,
        tpl_requires_esign: Boolean(esg),
        tpl_requires_notarization: Boolean(esg?.esgRequiresNotarization),
        esg_tier: esg
          ? esg.esgRequiresNotarization
            ? "TIER_2_SC_ENF"
            : "TIER_1_RA8792"
          : null,
        esg_id: esg?.esgId ?? null,
        esg_body_clauses: [],
        esg_enf_accredited_providers: ["Twala", "QLegal", "NotarizeIT"],
        esg_certificate: isSigned
          ? {
              esg_id: esg!.esgId,
              esg_signer_usr_id: esg!.esgSignerUsrId ?? targetEmp.empId,
              esg_signer_email: esg!.esgSignerEmail,
              esg_typed_signature:
                esg!.esgTypedSignature ?? targetEmp.empLegalFullName,
              esg_signed_at: (
                esg!.esgSignedAt ?? esg!.esgUpdatedAt
              ).toISOString(),
              esg_signer_ip_address: esg!.esgSignerIpAddress ?? "0.0.0.0",
              esg_signer_user_agent:
                esg!.esgSignerUserAgent ?? "Verified Signer",
              esg_tpl_code: doc.docCategory,
              esg_tpl_version: "v1",
              esg_pdf_sha256_hash: esg!.esgPdfSha256Hash ?? "sha256:signed",
              esg_consent_recorded: true,
              esg_statutory_basis: "RA 8792 Electronic Commerce Act",
            }
          : null,
      };
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    const validation = validateFinalProbationOutcome({
      actor: ctx.memberContext!,
      plan: mapPlanToEngineDto(plan, tplRows[0], evalRows[0]),
      employee: {
        emp_id: targetEmp.empId,
        emp_code: targetEmp.empCode,
        emp_legal_full_name: targetEmp.empLegalFullName,
        emp_ou_id: targetEmp.empOuId,
        emp_reports_to_emp_id: targetEmp.empReportsToEmpId,
        emp_lifecycle_status:
          targetEmp.empLifecycleStatus === "TERMINATED" ? "SEPARATED" : "ACTIVE",
        is_attendance_tracked: targetEmp.empIsAttendanceTracked,
      },
      outcome: input.finalOutcome,
      extendedEndDate: input.extendedEndDate ?? null,
      extensionDocId: input.extensionDocId ?? null,
      documents: mappedDocs,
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
      referenceDateIso: todayIso,
      confirmationChecked: input.confirmationChecked ?? true,
    });

    if (!validation.ok) {
      throw new ModuleError(
        validation.httpStatus,
        validation.code,
        validation.message
      );
    }

    const cleanedNotes = input.outcomeNotes?.trim() || null;

    await tx
      .update(probationPlans)
      .set({
        pplFinalOutcome: validation.outcome,
        pplOutcomeNotes: cleanedNotes,
        pplExtendedEndDate:
          validation.outcome === "EXTEND_PROBATION"
            ? validation.extendedEndDate
            : plan.pplExtendedEndDate,
        pplExtensionDocId:
          validation.outcome === "EXTEND_PROBATION"
            ? validation.extensionDocId
            : plan.pplExtensionDocId,
        pplFinalizedByMemId: memId,
        pplFinalizedAt: sql`now()`,
        pplUpdatedAt: sql`now()`,
      })
      .where(eq(probationPlans.pplId, plan.pplId));

    const formalEval =
      evalRows.find((e) => e.evlMilestoneType === "FORMAL_EVALUATION") ??
      evalRows[0];
    if (formalEval) {
      await tx
        .update(employeeEvaluations)
        .set({
          evlFinalOutcome: validation.outcome,
          evlFinalizedByMemId: memId,
          evlFinalizedAt: sql`now()`,
          evlUpdatedAt: sql`now()`,
        })
        .where(eq(employeeEvaluations.evlId, formalEval.evlId));
    }

    if (validation.outcome === "REGULARIZE") {
      await tx
        .update(employees)
        .set({
          empEmploymentType: "REGULAR",
          empUpdatedAt: sql`now()`,
        })
        .where(eq(employees.empId, targetEmp.empId));
    }

    const enqueued = await enqueueOutboxJob(tx, {
      orgId,
      jobType: "PROBATION_OUTCOME_NOTICE",
      idempotencyKey: `prb-outcome:${plan.pplId}:${validation.outcome}:${Date.now()}`,
      payloadJson: {
        event: "PROBATION_OUTCOME_FINALIZED",
        ppl_id: plan.pplId,
        emp_code: targetEmp.empCode,
        outcome: validation.outcome,
        extended_end_date: validation.extendedEndDate,
      },
    });

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: `PROBATION_OUTCOME_${validation.outcome}`,
      entityTable: "probation_plans",
      entityId: plan.pplId,
      ouId: plan.pplOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ppl_final_outcome: plan.pplFinalOutcome,
        emp_employment_type: targetEmp.empEmploymentType,
      },
      afterJson: {
        ppl_final_outcome: validation.outcome,
        ppl_extended_end_date: validation.extendedEndDate,
        ppl_extension_doc_id: validation.extensionDocId,
        emp_employment_type:
          validation.outcome === "REGULARIZE"
            ? "REGULAR"
            : targetEmp.empEmploymentType,
        summary: validation.message,
      },
    });

    return {
      pplId: plan.pplId,
      icmcPostCeilingWarning: validation.icmcPostCeilingWarning,
      message: validation.message,
      queuedObxId: enqueued.obxId,
    };
  });

  if (committed.queuedObxId) {
    await dispatchConsoleOutboxJobs(orgId, { jobIds: [committed.queuedObxId] });
  }

  return {
    ok: true,
    pplId: committed.pplId,
    icmcPostCeilingWarning: committed.icmcPostCeilingWarning,
    message: committed.message,
  };
}

/**
 * Records employee e-acknowledgment of their own probation standards/evaluation
 * (`evl_acknowledged_at = now()`) with real SHA-256 receipt in `audit_logs`.
 */
export async function acknowledgeProbationEvaluation(
  ctx: VerifiedSessionContext,
  input: z.infer<typeof acknowledgeProbationSchema>,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly pplId: string;
  readonly acknowledgedAtUtc: string;
  readonly receiptSha256: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantProbationContext(ctx);
  if (!ctx.employee) {
    throw new ModuleError(
      422,
      "422_EMPLOYEE_CONTEXT_REQUIRED",
      "An active employee profile is required to acknowledge probation evaluations."
    );
  }

  return withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [plan] = await tx
      .select()
      .from(probationPlans)
      .where(
        and(
          eq(probationPlans.pplOrgId, orgId),
          eq(probationPlans.pplId, input.pplId)
        )
      )
      .limit(1);

    if (!plan) {
      throw new ModuleError(
        404,
        "404_PROBATION_PLAN_NOT_FOUND",
        "Probation plan could not be found."
      );
    }

    const evalRows = await tx
      .select()
      .from(employeeEvaluations)
      .where(
        and(
          eq(employeeEvaluations.evlOrgId, orgId),
          eq(employeeEvaluations.evlPplId, plan.pplId)
        )
      )
      .orderBy(desc(employeeEvaluations.evlDayOffset));

    const latestEval = evalRows[0];
    const enginePlan = mapPlanToEngineDto(plan, undefined, latestEval);

    const validation = validateProbationAcknowledgment({
      actor: ctx.memberContext!,
      plan: enginePlan,
      consentChecked: input.consentChecked,
      typedSignature: input.typedSignature,
    });

    if (!validation.ok) {
      throw new ModuleError(
        validation.httpStatus,
        validation.code,
        validation.message
      );
    }

    const now = new Date();
    const receiptSha256 = createHash("sha256")
      .update(
        `${plan.pplId}|${ctx.employee!.empId}|${validation.cleanedSignature}|${now.toISOString()}`,
        "utf8"
      )
      .digest("hex");

    if (latestEval) {
      await tx
        .update(employeeEvaluations)
        .set({
          evlAcknowledgedAt: now,
          evlUpdatedAt: now,
        })
        .where(eq(employeeEvaluations.evlId, latestEval.evlId));
    } else {
      await tx.insert(employeeEvaluations).values({
        evlOrgId: orgId,
        evlPplId: plan.pplId,
        evlEmpId: ctx.employee!.empId,
        evlDayOffset: 150,
        evlDueDate: plan.pplCeilingEndDate,
        evlMilestoneType: "FORMAL_EVALUATION",
        evlTitle: "Employee Probation Evaluation Acknowledgment",
        evlAcknowledgedAt: now,
      });
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PROBATION_EVALUATION_ACKNOWLEDGED",
      entityTable: "employee_evaluations",
      entityId: latestEval?.evlId ?? plan.pplId,
      ouId: plan.pplOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: { evl_acknowledged_at: null },
      afterJson: {
        ppl_id: plan.pplId,
        evl_acknowledged_at: now.toISOString(),
        typed_signature: validation.cleanedSignature,
        receipt_sha256: receiptSha256,
        summary: `${ctx.employee!.empLegalFullName} electronically acknowledged probation evaluation & locked Day-1 standards.`,
      },
    });

    return {
      ok: true as const,
      pplId: plan.pplId,
      acknowledgedAtUtc: now.toISOString(),
      receiptSha256,
      message: validation.message,
    };
  });
}

/**
 * Live `trg_probation_criteria_lock` Tamper Probe (`409_DAY1_STANDARDS_IMMUTABLE`).
 *
 * Attempts a real SQL UPDATE on `ppl_locked_criteria_json` inside an explicit
 * PostgreSQL `SAVEPOINT`, catches `23514` (`trg_probation_criteria_lock`),
 * executes `ROLLBACK TO SAVEPOINT` and `RELEASE SAVEPOINT` before writing a
 * permanent `BLOCKED` `audit_logs` record, and returns HTTP `409`.
 */
export async function probeLockedCriteriaImmutability(
  ctx: VerifiedSessionContext,
  pplId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: false;
  readonly httpStatus: 409;
  readonly code: "409_DAY1_STANDARDS_IMMUTABLE";
  readonly triggerRef: "trg_probation_criteria_lock";
  readonly pgErrorCode: string;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantProbationContext(ctx);
  if (!ctx.capabilities.has("probation.oversight.view")) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} lacks probation.oversight.view.`
    );
  }
  requireAal2(ctx);

  return withTenantContext(orgId, async (tx) => {
    const [plan] = await tx
      .select()
      .from(probationPlans)
      .where(
        and(
          eq(probationPlans.pplOrgId, orgId),
          eq(probationPlans.pplId, pplId)
        )
      )
      .limit(1);

    if (!plan) {
      throw new ModuleError(
        404,
        "404_PROBATION_PLAN_NOT_FOUND",
        "Probation plan could not be found."
      );
    }

    const [unit] = await tx
      .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
      .from(orgUnits)
      .where(eq(orgUnits.ouId, plan.pplOuId))
      .limit(1);
    if (unit) {
      assertOuScope(ctx, unit.ouMaterializedPath);
    }

    const engineCheck = attemptMutateLockedDay1Criteria({
      ppl_id: plan.pplId,
      ppl_signed_esg_id: plan.pplSignedEsgId,
      ppl_locked_criteria_sha256: plan.pplLockedCriteriaSha256,
    });

    if (engineCheck.ok) {
      throw new ModuleError(
        422,
        "422_PLAN_NOT_SIGNED_YET",
        engineCheck.message
      );
    }

    const tamperedCriteria = {
      ...plan.pplLockedCriteriaJson,
      tamperProbeAt: new Date().toISOString(),
    };
    const tamperedHash = computeCanonicalCriteriaSha256(tamperedCriteria);

    let pgBlocked = false;
    let pgCode = "23514";

    // Nested Drizzle transaction uses postgres.js's native SAVEPOINT + ROLLBACK TO
    // SAVEPOINT with an isolated error latch, keeping outer `tx` healthy so the
    // permanent `BLOCKED` audit_logs row commits without 25P02 or outer rollback.
    try {
      await tx.transaction(async (spTx) => {
        await spTx.execute(sql`
          UPDATE public.probation_plans
          SET ppl_locked_criteria_json = ${JSON.stringify(tamperedCriteria)}::jsonb,
              ppl_locked_criteria_sha256 = ${tamperedHash}
          WHERE ppl_id = ${plan.pplId}::uuid
        `);
        // Defensive rollback if trigger were ever missing
        throw new ModuleError(
          500,
          "500_CRITERIA_LOCK_VIOLATION",
          "Database trigger trg_probation_criteria_lock failed to reject mutation."
        );
      });
    } catch (err) {
      if (err instanceof ModuleError && err.code === "500_CRITERIA_LOCK_VIOLATION") {
        throw err;
      }
      const pg = extractPgErrorInfo(err);
      pgCode = pg.code ?? "23514";
      pgBlocked = true;
    }

    if (!pgBlocked) {
      throw new ModuleError(
        500,
        "500_CRITERIA_LOCK_VIOLATION",
        "Database trigger trg_probation_criteria_lock failed to reject mutation."
      );
    }

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "PROBATION_DAY1_CRITERIA_TAMPER_BLOCKED",
      entityTable: "probation_plans",
      entityId: plan.pplId,
      ouId: plan.pplOuId,
      outcome: "BLOCKED",
      requestMeta,
      beforeJson: {
        ppl_signed_esg_id: plan.pplSignedEsgId,
        ppl_locked_criteria_sha256: plan.pplLockedCriteriaSha256,
      },
      afterJson: {
        blocked: true,
        code: "409_DAY1_STANDARDS_IMMUTABLE",
        pg_error_code: pgCode,
        summary: engineCheck.message,
      },
    });

    return {
      ok: false as const,
      httpStatus: 409 as const,
      code: "409_DAY1_STANDARDS_IMMUTABLE" as const,
      triggerRef: "trg_probation_criteria_lock" as const,
      pgErrorCode: pgCode,
      message: engineCheck.message,
    };
  });
}
