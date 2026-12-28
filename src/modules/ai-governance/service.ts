import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { users } from "@/db/schema/01-auth";
import { organizations } from "@/db/schema/02-tenant-billing";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { attendanceLogs, breakLogs, shiftPolicies } from "@/db/schema/05-attendance";
import {
  employeeEvaluations,
  probationPlans,
} from "@/db/schema/06-probation-compliance";
import {
  aiAnomalyDigests,
  aiDocumentPrechecks,
  aiGuardrailExplanations,
  aiHandbookChunks,
  aiHandbookDocuments,
  aiHandbookQueries,
  aiPiaAttestations,
  type AiAnomalyDigestJson,
  type AiGuardrailExplanationJson,
  type AiHandbookAnswerJson,
  type AiPrecheckFindingsJson,
} from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertNotSelfApproval,
  assertOuScope,
  AuthzError,
  requireAal2,
  requireFreshReauth,
  type VerifiedSessionContext,
} from "@/lib/authz";
import {
  getAiProvider,
  resolveAiProviderMode,
  runAnomalyDigestGenerator,
  runComplianceGuardrailExplainer,
  runHandbookRagQuestion,
  type AiProviderMode,
} from "@/lib/providers/ai";
import { computeSha256Hex, getStorageProvider } from "@/lib/providers/storage";
import {
  addCalendarDaysIso,
  AnomalyDigestError,
  assertAnomalyDigestEligible,
  type AiAnomalyDigestScope,
  type AiAnomalyDigestStatus,
  type AttendanceLogDigestInput,
  type BreakOverbreakDigestInput,
  type ProbationMilestoneDigestInput,
  type ProbationPlanDigestInput,
} from "@/lib/workspace/ai-anomaly-digest";
import {
  assertComplianceExplainerEligible,
  ComplianceExplainerError,
  isGuardrailAllowedForPeopleManager,
  scrubPiiAndStatutoryIds,
  type AiExplainerFeedbackStatus,
  type AiGuardrailDomain,
  type TenantExplainerPolicyContext,
} from "@/lib/workspace/ai-compliance-explainer";
import {
  assertHandbookRagEligible,
  chunkHandbookMarkdown,
  detectHandbookHealthSpiContent,
  HandbookRagError,
  isOuAncestorOrSame,
  isOuWithinSubtree,
  resolveEligibleAudiencesForRole,
  sha256HexUtf8,
  type HandbookAudienceScope,
  type HandbookCandidateChunk,
  type HandbookDocStatus,
  type HandbookDocumentCategory,
  type HandbookFeedbackStatus,
} from "@/lib/workspace/ai-handbook-rag";
import {
  ACTIVE_AI_SCOPES,
  AiEngineError,
  assertDocumentEligibleForAiPrecheck,
  type AiFeatureScope,
  type AiPrecheckDecision,
  type AiQualityGrade,
  type AiSuggestedDocStatus,
} from "@/lib/workspace/ai-ocr-engine";
import { assertTenantEntitlementWritable } from "@/modules/billing/entitlements";
import {
  enqueueOutboxJob,
  writeAuditLog,
} from "@/modules/compliance/audit-outbox";
import {
  ModuleError,
  type TrustedRequestMeta,
} from "@/modules/shared/http";
import type {
  ActivateAiPiaInput,
  AskHandbookQuestionInput,
  CreateHandbookDocumentInput,
  DecideAnomalyDigestInput,
  DecidePrecheckInput,
  ExplainGuardrailInput,
  GenerateAnomalyDigestInput,
  ListAnomalyDigestsQuery,
  ListExplanationsQuery,
  ListHandbookDocumentsQuery,
  ListHandbookQueriesQuery,
  ListPrechecksQuery,
  PublishHandbookDocumentInput,
  RevokeAiPiaInput,
  SubmitExplanationFeedbackInput,
  SubmitHandbookFeedbackInput,
  UpdateHandbookDocumentInput,
} from "@/modules/ai-governance/schemas";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

export interface AiPiaAttestationDto {
  readonly piaId: string;
  readonly piaReferenceCode: string;
  readonly piaDpoName: string;
  readonly piaApprovedByUsrId: string;
  readonly piaApprovedByName: string;
  readonly piaApprovedAt: string;
  readonly piaNextReviewDueAt: string;
  readonly piaEnabledScopes: readonly string[];
  readonly piaZeroTrainingAttested: boolean;
  readonly piaHealthSpiExcludedAttested: boolean;
  readonly piaHumanGateAttested: boolean;
  readonly piaStatus: "ACTIVE" | "REVOKED";
  readonly piaRevokedByUsrId: string | null;
  readonly piaRevokedByName: string | null;
  readonly piaRevokedAt: string | null;
  readonly piaRevokeReason: string | null;
  readonly piaCreatedAt: string;
}

export interface AiScopeCatalogEntryDto {
  readonly scope: AiFeatureScope;
  readonly label: string;
  readonly description: string;
  readonly availability: "AVAILABLE" | "UNAVAILABLE";
}

export interface AiGovernanceTelemetryDto {
  readonly totalPrechecks: number;
  readonly pendingReviewCount: number;
  readonly humanAcceptedCount: number;
  readonly humanDismissedCount: number;
  readonly supersededCount: number;
  readonly clearCount: number;
  readonly borderlineCount: number;
  readonly blurryOrUnreadableCount: number;
}

export interface AiExplainerStatsDto {
  readonly total: number;
  readonly helpful: number;
  readonly flaggedForLegalReview: number;
  readonly unreviewed: number;
}

export interface AiDigestStatsDto {
  readonly total: number;
  readonly draft: number;
  readonly approvedDispatched: number;
  readonly dismissed: number;
}

export interface AiHandbookStatsDto {
  readonly totalDocuments: number;
  readonly publishedDocuments: number;
  readonly draftDocuments: number;
  readonly archivedDocuments: number;
  readonly totalQueries: number;
  readonly abstainedQueries: number;
  readonly flaggedForHrReview: number;
}

export interface AiHandbookDocumentDto {
  readonly ahdId: string;
  readonly ouId: string | null;
  readonly ouName: string;
  readonly slug: string;
  readonly title: string;
  readonly category: HandbookDocumentCategory;
  readonly versionLabel: string;
  readonly audienceScope: HandbookAudienceScope;
  readonly effectiveDate: string;
  readonly contentSha256: string;
  readonly chunkCount: number;
  readonly status: HandbookDocStatus;
  readonly authoredByUsrId: string;
  readonly authoredByName: string;
  readonly publishedByUsrId: string | null;
  readonly publishedByName: string | null;
  readonly publishedAt: string | null;
  readonly archivedByUsrId: string | null;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly sourceMarkdown?: string;
}

export interface AiHandbookQueryDto {
  readonly ahqId: string;
  readonly piaId: string;
  readonly requestedByUsrId: string;
  readonly requestedByName: string;
  readonly requesterRoleSnapshot: string;
  readonly requesterOuId: string | null;
  readonly requesterOuName: string;
  readonly questionText: string;
  readonly questionFingerprint: string;
  readonly providerMode: string;
  readonly modelIdentifier: string;
  readonly groundedCitationCount: number;
  readonly abstained: boolean;
  readonly answer: AiHandbookAnswerJson;
  readonly feedbackStatus: HandbookFeedbackStatus;
  readonly feedbackByUsrId: string | null;
  readonly feedbackByName: string | null;
  readonly feedbackAt: string | null;
  readonly feedbackNote: string | null;
  readonly createdAt: string;
}

export interface AiAnomalyDigestDto {
  readonly aidId: string;
  readonly piaId: string;
  readonly ouId: string | null;
  readonly ouName: string;
  readonly scope: AiAnomalyDigestScope;
  readonly windowStartDate: string;
  readonly windowEndDate: string;
  readonly providerMode: string;
  readonly modelIdentifier: string;
  readonly inputFingerprint: string;
  readonly totalAnomalies: number;
  readonly highSeverityCount: number;
  readonly digest: AiAnomalyDigestJson;
  readonly status: AiAnomalyDigestStatus;
  readonly requestedByUsrId: string;
  readonly requestedByName: string;
  readonly reviewedByUsrId: string | null;
  readonly reviewedByName: string | null;
  readonly reviewedAt: string | null;
  readonly reviewNote: string | null;
  readonly dispatchedOutboxJobId: string | null;
  readonly createdAt: string;
}

export interface AiGuardrailExplanationDto {
  readonly aieId: string;
  readonly piaId: string;
  readonly requestedByUsrId: string;
  readonly requestedByName: string;
  readonly requestedByGrpCode: string;
  readonly domain: AiGuardrailDomain;
  readonly guardrailCode: string;
  readonly contextFingerprint: string;
  readonly providerMode: string;
  readonly modelIdentifier: string;
  readonly explanation: AiGuardrailExplanationJson;
  readonly feedbackStatus: AiExplainerFeedbackStatus;
  readonly feedbackByUsrId: string | null;
  readonly feedbackByName: string | null;
  readonly feedbackAt: string | null;
  readonly feedbackNote: string | null;
  readonly createdAt: string;
}

export interface AiGovernanceStateDto {
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly activeScopes: readonly string[];
  readonly canManagePia: boolean;
  readonly providerMode: AiProviderMode;
  readonly activePia: AiPiaAttestationDto | null;
  readonly piaHistory: readonly AiPiaAttestationDto[];
  readonly scopeCatalog: readonly AiScopeCatalogEntryDto[];
  readonly telemetry: AiGovernanceTelemetryDto;
  readonly explainerStats: AiExplainerStatsDto;
  readonly digestStats: AiDigestStatsDto;
  readonly handbookStats: AiHandbookStatsDto;
}

export interface AiDocumentPrecheckDto {
  readonly aipId: string;
  readonly docId: string;
  readonly empId: string;
  readonly docTitle: string;
  readonly docCategory: string;
  readonly docStatus: string;
  readonly docSha256Hash: string | null;
  readonly aipDocSha256Hash: string;
  readonly isStale: boolean;
  readonly providerMode: string;
  readonly modelIdentifier: string;
  readonly blurScoreBps: number;
  readonly qualityGrade: AiQualityGrade;
  readonly detectedCategory: string | null;
  readonly categoryMatch: boolean;
  readonly confidenceBps: number;
  readonly findings: AiPrecheckFindingsJson;
  readonly suggestedDocStatus: AiSuggestedDocStatus;
  readonly decision: AiPrecheckDecision;
  readonly reviewedByUsrId: string | null;
  readonly reviewedByName: string | null;
  readonly reviewedAt: string | null;
  readonly reviewNote: string | null;
  readonly requestedByUsrId: string;
  readonly createdAt: string;
}

export const AI_SCOPE_CATALOG: readonly AiScopeCatalogEntryDto[] = [
  {
    scope: "DOC_OCR_BLUR",
    label: "201 Document OCR & Blur Pre-Check",
    description:
      "Advisory legibility, sharpness, and non-SPI category pre-check on CLEAN 201 uploads. HEALTH_PEME clinical files are permanently excluded.",
    availability: "AVAILABLE",
  },
  {
    scope: "COMPLIANCE_EXPLAINER",
    label: "Compliance Guardrail Explainer",
    description:
      "Plain-language statutory and policy explanations across attendance, probation, retention, notarization, privacy, offboarding, and access guardrails with human legal-review escalation.",
    availability: "AVAILABLE",
  },
  {
    scope: "ANOMALY_DIGEST",
    label: "Probation & Attendance Anomaly Digests",
    description:
      "Advisory, zero-SPI HR triage digests summarizing active probation deadlines, unsigned Day-1 criteria, break overbreak clusters, unclosed shifts, DTR backlogs, and NSD fatigue windows.",
    availability: "AVAILABLE",
  },
  {
    scope: "HANDBOOK_RAG",
    label: "Employee Handbook Knowledge Assistant",
    description:
      "Citation-grounded Q&A over published organization handbooks and policies with role/OU filtering, strict abstention, and HR feedback review.",
    availability: "AVAILABLE",
  },
];

function assertTenantAiContext(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot access tenant AI governance or 201 pre-check records."
    );
  }
  if (!ctx.activeOrg || !ctx.membership) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required."
    );
  }
  return {
    orgId: ctx.activeOrg.orgId,
    memId: ctx.membership.memId,
  };
}

function assertOwnerOnlyAiControl(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
} {
  const base = assertTenantAiContext(ctx);
  if (
    ctx.baseAccessLevel === "PRE_BOARDING" ||
    !ctx.isOwner ||
    !ctx.capabilities.has("compliance.ai_governance.manage")
  ) {
    throw new ModuleError(
      403,
      "403_OWNER_ONLY_CONTROL",
      `403 Forbidden (403_OWNER_ONLY_CONTROL): Recording or revoking NPC Circular No. 2026-01 AI PIA governance is restricted strictly to an active ORG_OWNER. Security group ${ctx.roleCode} lacks compliance.ai_governance.manage authority.`
    );
  }
  requireAal2(ctx, { forceForAll: true });
  requireFreshReauth(ctx);
  return base;
}

function isHrVaultReviewer(ctx: VerifiedSessionContext): boolean {
  return (
    ctx.capabilities.has("vault.documents.verify") &&
    (ctx.baseAccessLevel === "ORG_OWNER" ||
      ctx.baseAccessLevel === "PEOPLE_ADMIN")
  );
}

function mapPiaRowToDto(
  row: typeof aiPiaAttestations.$inferSelect,
  userNames: ReadonlyMap<string, string>
): AiPiaAttestationDto {
  return {
    piaId: row.piaId,
    piaReferenceCode: row.piaReferenceCode,
    piaDpoName: row.piaDpoName,
    piaApprovedByUsrId: row.piaApprovedByUsrId,
    piaApprovedByName:
      userNames.get(row.piaApprovedByUsrId) ?? "Organization Owner",
    piaApprovedAt: row.piaApprovedAt.toISOString(),
    piaNextReviewDueAt: row.piaNextReviewDueAt.toISOString(),
    piaEnabledScopes: Array.isArray(row.piaEnabledScopesJson)
      ? row.piaEnabledScopesJson
      : [],
    piaZeroTrainingAttested: row.piaZeroTrainingAttested,
    piaHealthSpiExcludedAttested: row.piaHealthSpiExcludedAttested,
    piaHumanGateAttested: row.piaHumanGateAttested,
    piaStatus: row.piaStatus,
    piaRevokedByUsrId: row.piaRevokedByUsrId,
    piaRevokedByName: row.piaRevokedByUsrId
      ? (userNames.get(row.piaRevokedByUsrId) ?? "Organization Owner")
      : null,
    piaRevokedAt: row.piaRevokedAt ? row.piaRevokedAt.toISOString() : null,
    piaRevokeReason: row.piaRevokeReason,
    piaCreatedAt: row.piaCreatedAt.toISOString(),
  };
}

function parseNextReviewDate(raw?: string): Date {
  const nowMs = Date.now();
  if (!raw) {
    return new Date(nowMs + ONE_YEAR_MS);
  }
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}T23:59:59.000Z`
    : raw;
  const parsed = new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) {
    throw new ModuleError(
      422,
      "422_INVALID_REVIEW_DATE",
      "Next annual PIA review date must be a valid ISO date."
    );
  }
  if (parsed.getTime() <= nowMs) {
    throw new ModuleError(
      422,
      "422_INVALID_REVIEW_DATE",
      "Next annual PIA review date must be in the future."
    );
  }
  // Cap annual PIA review cadence at <= 366 days per NPC governance practice
  if (parsed.getTime() > nowMs + 366 * 86_400_000) {
    throw new ModuleError(
      422,
      "422_INVALID_REVIEW_DATE",
      "Next PIA review date must be scheduled within 12 months (366 days)."
    );
  }
  return parsed;
}

function toModuleError(err: unknown): never {
  if (err instanceof AiEngineError) {
    throw new ModuleError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof ComplianceExplainerError) {
    throw new ModuleError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof AnomalyDigestError) {
    throw new ModuleError(err.httpStatus, err.code, err.message);
  }
  if (err instanceof HandbookRagError) {
    throw new ModuleError(err.httpStatus, err.code, err.message);
  }
  throw err;
}

// =============================================================================
// 1. GET /api/workspace/ai/governance
// =============================================================================

export async function getAiGovernanceState(
  ctx: VerifiedSessionContext
): Promise<AiGovernanceStateDto> {
  const { orgId } = assertTenantAiContext(ctx);

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot inspect organization AI governance."
    );
  }

  const isGlobalGovernanceViewer =
    ctx.isOwner ||
    (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope);

  if (!isGlobalGovernanceViewer) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): AI governance posture is restricted to ORG_OWNER and Global PEOPLE_ADMIN (DPO). Current role ${ctx.roleCode} is not authorized.`
    );
  }
  requireAal2(ctx, { forceForAll: true });

  return withTenantContext(orgId, async (tx) => {
    const [
      [orgRow],
      piaRows,
      telemetryRows,
      explainerRows,
      digestRows,
      handbookDocRows,
      handbookQueryRows,
    ] = await Promise.all([
        tx
          .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
          .from(organizations)
          .where(eq(organizations.orgId, orgId))
          .limit(1),
        tx
          .select()
          .from(aiPiaAttestations)
          .where(eq(aiPiaAttestations.piaOrgId, orgId))
          .orderBy(desc(aiPiaAttestations.piaCreatedAt))
          .limit(20),
        tx
          .select({
            decision: aiDocumentPrechecks.aipDecision,
            grade: aiDocumentPrechecks.aipQualityGrade,
          })
          .from(aiDocumentPrechecks)
          .where(eq(aiDocumentPrechecks.aipOrgId, orgId)),
        tx
          .select({
            feedbackStatus: aiGuardrailExplanations.aieFeedbackStatus,
          })
          .from(aiGuardrailExplanations)
          .where(eq(aiGuardrailExplanations.aieOrgId, orgId)),
        tx
          .select({
            status: aiAnomalyDigests.aidStatus,
          })
          .from(aiAnomalyDigests)
          .where(eq(aiAnomalyDigests.aidOrgId, orgId)),
        tx
          .select({
            status: aiHandbookDocuments.ahdStatus,
          })
          .from(aiHandbookDocuments)
          .where(eq(aiHandbookDocuments.ahdOrgId, orgId)),
        tx
          .select({
            abstained: aiHandbookQueries.ahqAbstained,
            feedbackStatus: aiHandbookQueries.ahqFeedbackStatus,
          })
          .from(aiHandbookQueries)
          .where(eq(aiHandbookQueries.ahqOrgId, orgId)),
      ]);

    const userIds = Array.from(
      new Set(
        piaRows
          .flatMap((r) => [r.piaApprovedByUsrId, r.piaRevokedByUsrId])
          .filter((id): id is string => typeof id === "string")
      )
    );

    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }

    const mappedHistory = piaRows.map((row) => mapPiaRowToDto(row, userNames));
    const activePia =
      mappedHistory.find((entry) => entry.piaStatus === "ACTIVE") ?? null;

    let pendingReviewCount = 0;
    let humanAcceptedCount = 0;
    let humanDismissedCount = 0;
    let supersededCount = 0;
    let clearCount = 0;
    let borderlineCount = 0;
    let blurryOrUnreadableCount = 0;

    for (const row of telemetryRows) {
      if (row.decision === "PENDING_REVIEW") pendingReviewCount += 1;
      else if (row.decision === "HUMAN_ACCEPTED") humanAcceptedCount += 1;
      else if (row.decision === "HUMAN_DISMISSED") humanDismissedCount += 1;
      else if (row.decision === "SUPERSEDED") supersededCount += 1;

      if (row.grade === "CLEAR") clearCount += 1;
      else if (row.grade === "BORDERLINE") borderlineCount += 1;
      else blurryOrUnreadableCount += 1;
    }

    let helpfulCount = 0;
    let flaggedForLegalReviewCount = 0;
    let unreviewedCount = 0;

    for (const row of explainerRows) {
      if (row.feedbackStatus === "HELPFUL") helpfulCount += 1;
      else if (row.feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW")
        flaggedForLegalReviewCount += 1;
      else unreviewedCount += 1;
    }

    let draftDigestCount = 0;
    let approvedDigestCount = 0;
    let dismissedDigestCount = 0;

    for (const row of digestRows) {
      if (row.status === "DRAFT") draftDigestCount += 1;
      else if (row.status === "APPROVED_DISPATCHED") approvedDigestCount += 1;
      else if (row.status === "DISMISSED") dismissedDigestCount += 1;
    }

    let publishedHandbookCount = 0;
    let draftHandbookCount = 0;
    let archivedHandbookCount = 0;

    for (const row of handbookDocRows) {
      if (row.status === "PUBLISHED") publishedHandbookCount += 1;
      else if (row.status === "DRAFT") draftHandbookCount += 1;
      else archivedHandbookCount += 1;
    }

    let abstainedQueryCount = 0;
    let flaggedQueryCount = 0;

    for (const row of handbookQueryRows) {
      if (row.abstained) abstainedQueryCount += 1;
      if (row.feedbackStatus === "FLAGGED_FOR_HR_REVIEW") flaggedQueryCount += 1;
    }

    const orgAiEnabled = Boolean(orgRow?.orgAiFeaturesEnabled);
    const activeScopes =
      orgAiEnabled && activePia ? activePia.piaEnabledScopes : [];

    return {
      ok: true as const,
      orgAiFeaturesEnabled: orgAiEnabled,
      activeScopes,
      canManagePia:
        ctx.isOwner && ctx.capabilities.has("compliance.ai_governance.manage"),
      providerMode: resolveAiProviderMode(),
      activePia,
      piaHistory: mappedHistory,
      scopeCatalog: AI_SCOPE_CATALOG,
      telemetry: {
        totalPrechecks: telemetryRows.length,
        pendingReviewCount,
        humanAcceptedCount,
        humanDismissedCount,
        supersededCount,
        clearCount,
        borderlineCount,
        blurryOrUnreadableCount,
      },
      explainerStats: {
        total: explainerRows.length,
        helpful: helpfulCount,
        flaggedForLegalReview: flaggedForLegalReviewCount,
        unreviewed: unreviewedCount,
      },
      digestStats: {
        total: digestRows.length,
        draft: draftDigestCount,
        approvedDispatched: approvedDigestCount,
        dismissed: dismissedDigestCount,
      },
      handbookStats: {
        totalDocuments: handbookDocRows.length,
        publishedDocuments: publishedHandbookCount,
        draftDocuments: draftHandbookCount,
        archivedDocuments: archivedHandbookCount,
        totalQueries: handbookQueryRows.length,
        abstainedQueries: abstainedQueryCount,
        flaggedForHrReview: flaggedQueryCount,
      },
    };
  });
}

// =============================================================================
// 2. POST /api/workspace/ai/pia
// =============================================================================

export async function activateAiPia(
  ctx: VerifiedSessionContext,
  input: ActivateAiPiaInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: true;
  readonly pia: AiPiaAttestationDto;
  readonly message: string;
}> {
  const { orgId, memId } = assertOwnerOnlyAiControl(ctx);

  if (
    !input.zeroTrainingAttested ||
    !input.healthSpiExcludedAttested ||
    !input.humanGateAttested
  ) {
    throw new ModuleError(
      422,
      "422_PIA_ATTESTATION_REQUIRED",
      "422 Unprocessable Entity (422_PIA_ATTESTATION_REQUIRED): All three NPC Circular No. 2026-01 PIA attestations (zero training, HEALTH_PEME SPI exclusion, and mandatory human review gate) must be explicitly checked."
    );
  }

  const dedupedScopes = Array.from(new Set(input.enabledScopes));
  const unsupportedScopes = dedupedScopes.filter(
    (s) => !(ACTIVE_AI_SCOPES as readonly string[]).includes(s)
  );
  if (unsupportedScopes.length > 0) {
    throw new ModuleError(
      422,
      "422_UNSUPPORTED_AI_SCOPE",
      `422 Unprocessable Entity (422_UNSUPPORTED_AI_SCOPE): Scope(s) ${unsupportedScopes.join(", ")} are not supported. Only DOC_OCR_BLUR, COMPLIANCE_EXPLAINER, ANOMALY_DIGEST, and HANDBOOK_RAG may be activated.`
    );
  }

  const nextReviewDueAt = parseNextReviewDate(input.piaNextReviewDueAt);
  const cleanedRefCode = input.piaReferenceCode.trim();
  const cleanedDpoName = input.piaDpoName.trim();

  const { piaDto, supersededPreviousPia } = await withTenantContext(
    orgId,
    async (tx) => {
      await assertTenantEntitlementWritable(tx, orgId, {
        actorUsrId: ctx.user.id,
        requestMeta,
      });

      const existingActiveRows = await tx.execute(sql`
        SELECT pia_id, pia_reference_code, pia_enabled_scopes_json
        FROM public.ai_pia_attestations
        WHERE pia_org_id = ${orgId}::uuid
          AND pia_status = 'ACTIVE'
        FOR UPDATE
      `);

      const existingActive = (
        existingActiveRows as unknown as Array<{
          pia_id: string;
          pia_reference_code: string;
          pia_enabled_scopes_json: unknown;
        }>
      )[0];

      if (existingActive && !input.supersedeActivePia) {
        throw new ModuleError(
          409,
          "409_ACTIVE_PIA_EXISTS",
          "409 Conflict (409_ACTIVE_PIA_EXISTS): An active NPC Circular No. 2026-01 PIA attestation already exists. Use Update Active PIA Scopes or revoke the active PIA before recording a replacement."
        );
      }

      if (existingActive && input.supersedeActivePia) {
        await tx
          .update(aiPiaAttestations)
          .set({
            piaStatus: "REVOKED",
            piaRevokedByUsrId: ctx.user.id,
            piaRevokedAt: sql`now()`,
            piaRevokeReason: "SUPERSEDED_BY_UPDATED_PIA_SCOPES",
          })
          .where(eq(aiPiaAttestations.piaId, existingActive.pia_id));
      }

      const [inserted] = await tx
        .insert(aiPiaAttestations)
        .values({
          piaOrgId: orgId,
          piaReferenceCode: cleanedRefCode,
          piaDpoName: cleanedDpoName,
          piaApprovedByUsrId: ctx.user.id,
          piaNextReviewDueAt: nextReviewDueAt,
          piaEnabledScopesJson: dedupedScopes,
          piaZeroTrainingAttested: true,
          piaHealthSpiExcludedAttested: true,
          piaHumanGateAttested: true,
          piaStatus: "ACTIVE",
        })
        .returning();

      await tx
        .update(organizations)
        .set({
          orgAiFeaturesEnabled: true,
          orgUpdatedAt: sql`now()`,
        })
        .where(eq(organizations.orgId, orgId));

      await writeAuditLog(tx, {
        orgId,
        actorUsrId: ctx.user.id,
        actorMemId: memId,
        actorType: "HUMAN",
        action: existingActive ? "AI_PIA_SUPERSEDED" : "AI_PIA_ACTIVATED",
        entityTable: "ai_pia_attestations",
        entityId: inserted.piaId,
        ouId: ctx.employee?.empOuId ?? null,
        outcome: "ALLOWED",
        requestMeta,
        beforeJson: existingActive
          ? {
              org_ai_features_enabled: true,
              superseded_pia_id: existingActive.pia_id,
              superseded_pia_reference_code: existingActive.pia_reference_code,
              superseded_pia_enabled_scopes:
                existingActive.pia_enabled_scopes_json,
            }
          : {
              org_ai_features_enabled: false,
            },
        afterJson: {
          org_ai_features_enabled: true,
          pia_reference_code: inserted.piaReferenceCode,
          pia_dpo_name: inserted.piaDpoName,
          pia_enabled_scopes: dedupedScopes,
          pia_next_review_due_at: inserted.piaNextReviewDueAt.toISOString(),
          summary: existingActive
            ? `Superseded PIA ${existingActive.pia_reference_code} with ${inserted.piaReferenceCode} (DPO: ${inserted.piaDpoName}) for scopes [${dedupedScopes.join(", ")}].`
            : `Activated NPC Circular No. 2026-01 PIA ${inserted.piaReferenceCode} (DPO: ${inserted.piaDpoName}) for scopes [${dedupedScopes.join(", ")}] and enabled org_ai_features_enabled.`,
        },
      });

      const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
      return {
        piaDto: mapPiaRowToDto(inserted, userNames),
        supersededPreviousPia: Boolean(existingActive),
      };
    }
  );

  return {
    ok: true,
    orgAiFeaturesEnabled: true,
    pia: piaDto,
    message: supersededPreviousPia
      ? `Updated active PIA to ${piaDto.piaReferenceCode} for scopes [${piaDto.piaEnabledScopes.join(", ")}].`
      : `Recorded NPC Circular No. 2026-01 PIA ${piaDto.piaReferenceCode} and enabled [${piaDto.piaEnabledScopes.join(", ")}] with mandatory human review.`,
  };
}

// =============================================================================
// 3. POST /api/workspace/ai/pia/revoke
// =============================================================================

export async function revokeAiPia(
  ctx: VerifiedSessionContext,
  input: RevokeAiPiaInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: false;
  readonly pia: AiPiaAttestationDto | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertOwnerOnlyAiControl(ctx);
  const cleanedReason = input.revokeReason.trim();

  const revokedDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [activeRow] = await tx
      .select()
      .from(aiPiaAttestations)
      .where(
        and(
          eq(aiPiaAttestations.piaOrgId, orgId),
          eq(aiPiaAttestations.piaStatus, "ACTIVE")
        )
      )
      .limit(1);

    let updatedRow: typeof aiPiaAttestations.$inferSelect | null = null;
    if (activeRow) {
      const [updated] = await tx
        .update(aiPiaAttestations)
        .set({
          piaStatus: "REVOKED",
          piaRevokedByUsrId: ctx.user.id,
          piaRevokedAt: sql`now()`,
          piaRevokeReason: cleanedReason,
        })
        .where(eq(aiPiaAttestations.piaId, activeRow.piaId))
        .returning();
      updatedRow = updated ?? null;
    }

    await tx
      .update(organizations)
      .set({
        orgAiFeaturesEnabled: false,
        orgUpdatedAt: sql`now()`,
      })
      .where(eq(organizations.orgId, orgId));

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_PIA_REVOKED",
      entityTable: "ai_pia_attestations",
      entityId: updatedRow?.piaId ?? orgId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        org_ai_features_enabled: true,
        pia_status: activeRow?.piaStatus ?? null,
      },
      afterJson: {
        org_ai_features_enabled: false,
        pia_status: updatedRow?.piaStatus ?? null,
        pia_reference_code: updatedRow?.piaReferenceCode ?? null,
        pia_revoke_reason: cleanedReason,
        summary: updatedRow
          ? `Revoked PIA ${updatedRow.piaReferenceCode} and returned workspace to Deterministic Mode.`
          : "Disabled optional AI features and returned workspace to Deterministic Mode.",
      },
    });

    if (!updatedRow) return null;
    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapPiaRowToDto(updatedRow, userNames);
  });

  return {
    ok: true,
    orgAiFeaturesEnabled: false,
    pia: revokedDto,
    message: revokedDto
      ? `Revoked PIA ${revokedDto.piaReferenceCode} and returned organization to strict Deterministic Mode.`
      : "Disabled optional AI features and returned organization to strict Deterministic Mode.",
  };
}

// =============================================================================
// 4. GET /api/workspace/ai/prechecks
// =============================================================================

export async function listAiDocumentPrechecks(
  ctx: VerifiedSessionContext,
  query: ListPrechecksQuery
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly prechecks: readonly AiDocumentPrecheckDto[];
}> {
  const { orgId } = assertTenantAiContext(ctx);

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot list workspace AI pre-checks."
    );
  }

  const hrReviewer = isHrVaultReviewer(ctx);
  if (hrReviewer) {
    requireAal2(ctx, { forceForAll: true });
  } else if (
    ctx.baseAccessLevel === "EMPLOYEE" &&
    ctx.capabilities.has("self.vault.view_own") &&
    ctx.employee
  ) {
    // Self-only read access on /me
  } else {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} is not authorized to view 201 AI document pre-checks.`
    );
  }

  return withTenantContext(orgId, async (tx) => {
    const conditions = [eq(aiDocumentPrechecks.aipOrgId, orgId)];
    if (query.docId) {
      conditions.push(eq(aiDocumentPrechecks.aipDocId, query.docId));
    }
    if (query.decision) {
      conditions.push(eq(aiDocumentPrechecks.aipDecision, query.decision));
    }
    if (!hrReviewer && ctx.employee) {
      conditions.push(eq(aiDocumentPrechecks.aipEmpId, ctx.employee.empId));
    }

    const [[orgRow], rows, unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          precheck: aiDocumentPrechecks,
          docTitle: employeeDocuments.docTitle,
          docCategory: employeeDocuments.docCategory,
          docIsHealthSpi: employeeDocuments.docIsHealthSpi,
          docStatus: employeeDocuments.docStatus,
          docOuId: employeeDocuments.docOuId,
          docSha256Hash: employeeDocuments.docSha256Hash,
        })
        .from(aiDocumentPrechecks)
        .innerJoin(
          employeeDocuments,
          and(
            eq(employeeDocuments.docId, aiDocumentPrechecks.aipDocId),
            eq(employeeDocuments.docOrgId, orgId)
          )
        )
        .where(and(...conditions))
        .orderBy(desc(aiDocumentPrechecks.aipCreatedAt))
        .limit(query.limit),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const unitPathById = new Map(
      unitRows.map((u) => [u.ouId, u.ouMaterializedPath])
    );

    const visibleRows = rows.filter((item) => {
      // Defense-in-depth: unconditionally exclude HEALTH_PEME / SPI records
      if (item.docIsHealthSpi || item.docCategory === "HEALTH_PEME") {
        return false;
      }
      if (!hrReviewer) {
        return item.precheck.aipEmpId === ctx.employee?.empId;
      }
      if (ctx.isGlobalScope) {
        return true;
      }
      const ouPath = unitPathById.get(item.docOuId);
      if (!ouPath) return false;
      try {
        assertOuScope(ctx, ouPath);
        return true;
      } catch {
        return false;
      }
    });

    const reviewerIds = Array.from(
      new Set(
        visibleRows
          .map((r) => r.precheck.aipReviewedByUsrId)
          .filter((id): id is string => typeof id === "string")
      )
    );
    const reviewerNames = new Map<string, string>();
    if (reviewerIds.length > 0) {
      const reviewerRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, reviewerIds));
      for (const r of reviewerRows) {
        reviewerNames.set(r.id, r.name);
      }
    }

    const prechecks: AiDocumentPrecheckDto[] = visibleRows.map((item) => {
      const p = item.precheck;
      const currentSha = item.docSha256Hash?.toLowerCase() ?? null;
      const isStale =
        currentSha === null ||
        currentSha !== p.aipDocSha256Hash.toLowerCase();

      return {
        aipId: p.aipId,
        docId: p.aipDocId,
        empId: p.aipEmpId,
        docTitle: item.docTitle,
        docCategory: item.docCategory,
        docStatus: item.docStatus,
        docSha256Hash: currentSha,
        aipDocSha256Hash: p.aipDocSha256Hash,
        isStale,
        providerMode: p.aipProviderMode,
        modelIdentifier: p.aipModelIdentifier,
        blurScoreBps: p.aipBlurScoreBps,
        qualityGrade: p.aipQualityGrade,
        detectedCategory: p.aipDetectedCategory,
        categoryMatch: p.aipCategoryMatch,
        confidenceBps: p.aipConfidenceBps,
        findings: p.aipFindingsJson,
        suggestedDocStatus:
          p.aipSuggestedDocStatus === "VERIFIED" ||
          p.aipSuggestedDocStatus === "NEEDS_RESUBMISSION"
            ? p.aipSuggestedDocStatus
            : null,
        decision: p.aipDecision,
        reviewedByUsrId: p.aipReviewedByUsrId,
        reviewedByName: p.aipReviewedByUsrId
          ? (reviewerNames.get(p.aipReviewedByUsrId) ?? "Authorized Reviewer")
          : null,
        reviewedAt: p.aipReviewedAt ? p.aipReviewedAt.toISOString() : null,
        reviewNote: p.aipReviewNote,
        requestedByUsrId: p.aipRequestedByUsrId,
        createdAt: p.aipCreatedAt.toISOString(),
      };
    });

    return {
      ok: true as const,
      orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
      prechecks,
    };
  });
}

// =============================================================================
// 5 & 6. POST /api/workspace/ai/documents/[docId]/precheck
//        POST /api/preboarding/me/documents/[docId]/precheck
// =============================================================================

export async function runDocumentAiPrecheck(
  ctx: VerifiedSessionContext,
  docId: string,
  requestMeta: TrustedRequestMeta,
  options?: { readonly preBoardingSelfOnly?: boolean }
): Promise<{
  readonly ok: true;
  readonly precheck: AiDocumentPrecheckDto;
  readonly message: string;
}> {
  const preBoardingSelfOnly = options?.preBoardingSelfOnly === true;
  const { orgId, memId } = assertTenantAiContext(ctx);

  let hrReviewer = false;
  if (preBoardingSelfOnly) {
    if (ctx.baseAccessLevel !== "PRE_BOARDING" || !ctx.employee) {
      throw new ModuleError(
        401,
        "401_PREBOARDING_SESSION_REVOKED",
        "401 Unauthorized (401_PREBOARDING_SESSION_REVOKED): An active PRE_BOARDING candidate session is required."
      );
    }
    if (
      ctx.employee.empLifecycleStatus !== "PRE_BOARDING" &&
      ctx.employee.empLifecycleStatus !== "READY_FOR_DAY1"
    ) {
      throw new ModuleError(
        401,
        "401_PREBOARDING_SESSION_REVOKED",
        "401 Unauthorized (401_PREBOARDING_SESSION_REVOKED): Pre-boarding session was revoked upon Day-1 account promotion."
      );
    }
  } else {
    if (ctx.baseAccessLevel === "PRE_BOARDING") {
      throw new AuthzError(
        403,
        "403_PRE_BOARDING_SANDBOX_ISOLATED",
        "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidates must use /api/preboarding/me/documents/[docId]/precheck exclusively."
      );
    }
    if (isHrVaultReviewer(ctx)) {
      hrReviewer = true;
      requireAal2(ctx, { forceForAll: true });
    } else if (
      ctx.baseAccessLevel === "EMPLOYEE" &&
      ctx.capabilities.has("self.vault.view_own") &&
      ctx.employee
    ) {
      hrReviewer = false;
    } else {
      throw new AuthzError(
        403,
        "403_CAPABILITY_REQUIRED",
        `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} is not permitted to run 201 document OCR & blur pre-checks.`
      );
    }
  }

  // Phase A: Enforce AuthZ, write availability, PIA governance & document eligibility inside RLS tx
  const preflight = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [activePia], [docRow]] = await Promise.all([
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
      tx
        .select()
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docId, docId)
          )
        )
        .limit(1),
    ]);

    if (!docRow) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document could not be found in this organization."
      );
    }

    // Enforce ownership / OU isolation BEFORE leaking document eligibility metadata (BOLA defense)
    if (preBoardingSelfOnly) {
      if (docRow.docEmpId !== ctx.employee!.empId) {
        throw new AuthzError(
          403,
          "403_PRE_BOARDING_SANDBOX_ISOLATED",
          "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding candidates may run legibility checks only on their own uploaded 201 documents."
        );
      }
    } else if (hrReviewer) {
      const [unitRow] = await tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, docRow.docOuId))
        .limit(1);
      if (!unitRow) {
        throw new ModuleError(404, "404_OU_NOT_FOUND", "Document unit missing.");
      }
      assertOuScope(ctx, unitRow.ouMaterializedPath);
    } else if (docRow.docEmpId !== ctx.employee?.empId) {
      throw new ModuleError(
        403,
        "403_CROSS_EMPLOYEE_VAULT_DENIED",
        "403 Forbidden (403_CROSS_EMPLOYEE_VAULT_DENIED): You may run legibility pre-checks only on your own 201 documents."
      );
    }

    let eligibility;
    try {
      eligibility = assertDocumentEligibleForAiPrecheck({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(activePia),
        piaEnabledScopes: activePia?.piaEnabledScopesJson ?? [],
        requiredScope: "DOC_OCR_BLUR",
        docIsHealthSpi: docRow.docIsHealthSpi,
        docCategory: docRow.docCategory,
        docAvScanStatus: docRow.docAvScanStatus,
        docStatus: docRow.docStatus,
        docMimeType: docRow.docMimeType,
      });
    } catch (err) {
      toModuleError(err);
    }

    if (!docRow.docStorageObjectKey) {
      throw new ModuleError(
        422,
        "422_NO_BINARY_ATTACHED",
        "No stored document binary is attached to this 201 slot yet."
      );
    }

    return {
      doc: docRow,
      normalizedMimeType: eligibility.normalizedMimeType,
    };
  });

  // Phase B: Retrieve private storage binary & execute pure/swappable analysis outside DB tx
  const storage = getStorageProvider();
  const stored = await storage.getStoredObjectBuffer(
    preflight.doc.docStorageObjectKey!
  );
  const actualSha256 = computeSha256Hex(stored.buffer);
  const recordedSha = preflight.doc.docSha256Hash?.trim().toLowerCase() ?? "";

  if (
    recordedSha.length > 0 &&
    SHA256_HEX_REGEX.test(recordedSha) &&
    recordedSha !== actualSha256
  ) {
    throw new ModuleError(
      409,
      "409_DOCUMENT_INTEGRITY_MISMATCH",
      "409 Conflict (409_DOCUMENT_INTEGRITY_MISMATCH): Stored binary SHA-256 digest does not match the recorded 201 document digest."
    );
  }

  const boundSha256 =
    recordedSha.length === 64 && SHA256_HEX_REGEX.test(recordedSha)
      ? recordedSha
      : actualSha256;

  const aiProvider = getAiProvider();
  let analysis;
  try {
    analysis = await aiProvider.analyzeDocument({
      buffer: stored.buffer,
      mimeType: preflight.normalizedMimeType,
      expectedCategory: preflight.doc.docCategory,
      docIsHealthSpi: preflight.doc.docIsHealthSpi,
      fileName: preflight.doc.docFileName,
    });
  } catch (err) {
    toModuleError(err);
  }

  // Phase C: Persist pre-check row, supersede any prior PENDING_REVIEW, and log AI_ASSISTED audit entry
  // Strictly NEVER mutates `employee_documents`.
  const persisted = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // Re-verify live org AI flag + active PIA inside commit tx (defense against mid-flight revoke)
    const [[orgRow], [activePia], [latestDoc]] = await Promise.all([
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
      tx
        .select()
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.docOrgId, orgId),
            eq(employeeDocuments.docId, docId)
          )
        )
        .limit(1),
    ]);

    if (!latestDoc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Target 201 document is no longer available."
      );
    }

    try {
      assertDocumentEligibleForAiPrecheck({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(activePia),
        piaEnabledScopes: activePia?.piaEnabledScopesJson ?? [],
        requiredScope: "DOC_OCR_BLUR",
        docIsHealthSpi: latestDoc.docIsHealthSpi,
        docCategory: latestDoc.docCategory,
        docAvScanStatus: latestDoc.docAvScanStatus,
        docStatus: latestDoc.docStatus,
        docMimeType: latestDoc.docMimeType,
      });
    } catch (err) {
      toModuleError(err);
    }

    // Supersede any prior PENDING_REVIEW pre-checks on this document atomically
    await tx
      .update(aiDocumentPrechecks)
      .set({
        aipDecision: "SUPERSEDED",
        aipReviewNote: "Superseded by a newer quality pre-check run.",
      })
      .where(
        and(
          eq(aiDocumentPrechecks.aipOrgId, orgId),
          eq(aiDocumentPrechecks.aipDocId, latestDoc.docId),
          eq(aiDocumentPrechecks.aipDecision, "PENDING_REVIEW")
        )
      );

    const [inserted] = await tx
      .insert(aiDocumentPrechecks)
      .values({
        aipOrgId: orgId,
        aipDocId: latestDoc.docId,
        aipEmpId: latestDoc.docEmpId,
        aipDocSha256Hash: boundSha256,
        aipProviderMode: analysis.providerMode,
        aipModelIdentifier: analysis.modelIdentifier,
        aipBlurScoreBps: analysis.blurScoreBps,
        aipQualityGrade: analysis.qualityGrade,
        aipDetectedCategory: analysis.detectedCategory,
        aipCategoryMatch: analysis.categoryMatch,
        aipConfidenceBps: analysis.confidenceBps,
        aipFindingsJson: analysis.findings,
        aipSuggestedDocStatus: analysis.suggestedDocStatus,
        aipDecision: "PENDING_REVIEW",
        aipRequestedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "AI_ASSISTED",
      action: preBoardingSelfOnly
        ? "AI_PREBOARDING_DOCUMENT_PRECHECK"
        : "AI_DOCUMENT_PRECHECK_RUN",
      entityTable: "ai_document_prechecks",
      entityId: inserted.aipId,
      ouId: latestDoc.docOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        aip_doc_id: latestDoc.docId,
        aip_doc_sha256_hash: inserted.aipDocSha256Hash,
        aip_provider_mode: inserted.aipProviderMode,
        aip_model_identifier: inserted.aipModelIdentifier,
        aip_blur_score_bps: inserted.aipBlurScoreBps,
        aip_quality_grade: inserted.aipQualityGrade,
        aip_detected_category: inserted.aipDetectedCategory,
        aip_category_match: inserted.aipCategoryMatch,
        aip_confidence_bps: inserted.aipConfidenceBps,
        aip_suggested_doc_status: inserted.aipSuggestedDocStatus,
        masked_indicators: inserted.aipFindingsJson.maskedIndicators,
        summary: `Ran advisory OCR & blur pre-check on "${latestDoc.docTitle}": grade ${inserted.aipQualityGrade} (${inserted.aipBlurScoreBps} bps, suggested ${inserted.aipSuggestedDocStatus ?? "HUMAN_REVIEW"}).`,
      },
    });

    const dto: AiDocumentPrecheckDto = {
      aipId: inserted.aipId,
      docId: inserted.aipDocId,
      empId: inserted.aipEmpId,
      docTitle: latestDoc.docTitle,
      docCategory: latestDoc.docCategory,
      docStatus: latestDoc.docStatus,
      docSha256Hash: latestDoc.docSha256Hash?.toLowerCase() ?? boundSha256,
      aipDocSha256Hash: inserted.aipDocSha256Hash,
      isStale: false,
      providerMode: inserted.aipProviderMode,
      modelIdentifier: inserted.aipModelIdentifier,
      blurScoreBps: inserted.aipBlurScoreBps,
      qualityGrade: inserted.aipQualityGrade,
      detectedCategory: inserted.aipDetectedCategory,
      categoryMatch: inserted.aipCategoryMatch,
      confidenceBps: inserted.aipConfidenceBps,
      findings: inserted.aipFindingsJson,
      suggestedDocStatus: analysis.suggestedDocStatus,
      decision: inserted.aipDecision,
      reviewedByUsrId: null,
      reviewedByName: null,
      reviewedAt: null,
      reviewNote: null,
      requestedByUsrId: inserted.aipRequestedByUsrId,
      createdAt: inserted.aipCreatedAt.toISOString(),
    };

    return dto;
  });

  return {
    ok: true,
    precheck: persisted,
    message: `Pre-check complete (${persisted.qualityGrade}, ${(persisted.blurScoreBps / 100).toFixed(1)}% sharpness). Advisory only — human HR verification remains required.`,
  };
}

// =============================================================================
// 7. POST /api/workspace/ai/prechecks/[aipId]/decision (Human-in-the-Loop Gate)
// =============================================================================

export async function decideAiDocumentPrecheck(
  ctx: VerifiedSessionContext,
  aipId: string,
  input: DecidePrecheckInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly precheck: AiDocumentPrecheckDto;
  readonly appliedToDocument: boolean;
  readonly updatedDocStatus: string | null;
  readonly message: string;
}> {
  const { orgId, memId } = assertTenantAiContext(ctx);

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding accounts cannot review AI document pre-checks."
    );
  }

  if (!isHrVaultReviewer(ctx)) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Reviewing AI pre-check suggestions requires ORG_OWNER or OU-scoped PEOPLE_ADMIN with vault.documents.verify.`
    );
  }
  requireAal2(ctx, { forceForAll: true });

  const cleanedNote = (input.reviewNote ?? "").trim();

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // Lock ai_document_prechecks row FOR UPDATE first
    const lockedPrecheckRows = await tx.execute(sql`
      SELECT
        aip_id,
        aip_org_id,
        aip_doc_id,
        aip_emp_id,
        aip_doc_sha256_hash,
        aip_provider_mode,
        aip_model_identifier,
        aip_blur_score_bps,
        aip_quality_grade,
        aip_detected_category,
        aip_category_match,
        aip_confidence_bps,
        aip_findings_json,
        aip_suggested_doc_status,
        aip_decision,
        aip_requested_by_usr_id,
        aip_created_at
      FROM public.ai_document_prechecks
      WHERE aip_org_id = ${orgId}::uuid
        AND aip_id = ${aipId}::uuid
      FOR UPDATE
    `);

    const lockedAip = (
      lockedPrecheckRows as unknown as Array<{
        aip_id: string;
        aip_org_id: string;
        aip_doc_id: string;
        aip_emp_id: string;
        aip_doc_sha256_hash: string;
        aip_provider_mode: string;
        aip_model_identifier: string;
        aip_blur_score_bps: number;
        aip_quality_grade: AiQualityGrade;
        aip_detected_category: string | null;
        aip_category_match: boolean;
        aip_confidence_bps: number;
        aip_findings_json: AiPrecheckFindingsJson;
        aip_suggested_doc_status: string | null;
        aip_decision: AiPrecheckDecision;
        aip_requested_by_usr_id: string;
        aip_created_at: Date | string;
      }>
    )[0];

    if (!lockedAip) {
      throw new ModuleError(
        404,
        "404_AI_PRECHECK_NOT_FOUND",
        "Requested AI document pre-check record could not be found."
      );
    }

    // Lock parent employee_documents row FOR UPDATE in the same transaction
    const lockedDocRows = await tx.execute(sql`
      SELECT
        doc_id,
        doc_org_id,
        doc_emp_id,
        doc_ou_id,
        doc_title,
        doc_category,
        doc_is_health_spi,
        doc_status,
        doc_av_scan_status,
        doc_sha256_hash
      FROM public.employee_documents
      WHERE doc_org_id = ${orgId}::uuid
        AND doc_id = ${lockedAip.aip_doc_id}::uuid
      FOR UPDATE
    `);

    const lockedDoc = (
      lockedDocRows as unknown as Array<{
        doc_id: string;
        doc_org_id: string;
        doc_emp_id: string;
        doc_ou_id: string;
        doc_title: string;
        doc_category: string;
        doc_is_health_spi: boolean;
        doc_status: string;
        doc_av_scan_status: string;
        doc_sha256_hash: string | null;
      }>
    )[0];

    if (!lockedDoc) {
      throw new ModuleError(
        404,
        "404_DOCUMENT_NOT_FOUND",
        "Parent 201 document could not be located."
      );
    }

    const [[unitRow], [ownerEmp]] = await Promise.all([
      tx
        .select({ ouMaterializedPath: orgUnits.ouMaterializedPath })
        .from(orgUnits)
        .where(eq(orgUnits.ouId, lockedDoc.doc_ou_id))
        .limit(1),
      tx
        .select({ empId: employees.empId, empMemId: employees.empMemId })
        .from(employees)
        .where(eq(employees.empId, lockedDoc.doc_emp_id))
        .limit(1),
    ]);

    const targetOuPath = unitRow?.ouMaterializedPath ?? "/hq/";
    assertOuScope(ctx, targetOuPath);

    // E-02 Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`)
    const isOwnDoc =
      lockedDoc.doc_emp_id === ctx.employee?.empId ||
      (ownerEmp?.empMemId !== null &&
        ownerEmp?.empMemId !== undefined &&
        ownerEmp.empMemId === memId);
    if (isOwnDoc) {
      throw new ModuleError(
        403,
        "403_SELF_VERIFICATION_BLOCKED",
        `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks reviewing or accepting AI suggestions for your own 201 document (${lockedDoc.doc_id}). Route to another authorized HR reviewer.`
      );
    }
    if (ownerEmp?.empMemId) {
      try {
        assertNotSelfApproval(ctx, ownerEmp.empMemId);
      } catch (err) {
        if (err instanceof AuthzError && err.code === "403_SELF_APPROVAL_BLOCKED") {
          throw new ModuleError(
            403,
            "403_SELF_VERIFICATION_BLOCKED",
            `403 Forbidden (403_SELF_VERIFICATION_BLOCKED): Anti-Self-Approval blocks deciding AI pre-checks on your own 201 document (${lockedDoc.doc_id}).`
          );
        }
        throw err;
      }
    }

    // Must still be PENDING_REVIEW
    if (lockedAip.aip_decision !== "PENDING_REVIEW") {
      throw new ModuleError(
        409,
        "409_AI_PRECHECK_ALREADY_DECIDED",
        `409 Conflict (409_AI_PRECHECK_ALREADY_DECIDED): Pre-check ${lockedAip.aip_id} is already finalized with decision ${lockedAip.aip_decision}.`
      );
    }

    const suggestedStatus: AiSuggestedDocStatus =
      lockedAip.aip_suggested_doc_status === "VERIFIED" ||
      lockedAip.aip_suggested_doc_status === "NEEDS_RESUBMISSION"
        ? lockedAip.aip_suggested_doc_status
        : null;

    if (input.applySuggestedStatus) {
      if (input.decision === "HUMAN_DISMISSED" || suggestedStatus === null) {
        throw new ModuleError(
          422,
          "422_NO_SUGGESTED_STATUS_TO_APPLY",
          "422 Unprocessable Entity (422_NO_SUGGESTED_STATUS_TO_APPLY): applySuggestedStatus requires HUMAN_ACCEPTED on a pre-check with a non-null suggested status."
        );
      }

      if (
        lockedDoc.doc_is_health_spi === true ||
        lockedDoc.doc_category === "HEALTH_PEME"
      ) {
        throw new ModuleError(
          403,
          "403_AI_HEALTH_SPI_FORBIDDEN",
          "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): HEALTH_PEME documents cannot be mutated via AI pre-check acceptance."
        );
      }

      if (lockedDoc.doc_status === "DISPOSED") {
        throw new ModuleError(
          410,
          "410_DOCUMENT_DISPOSED",
          `410 Gone (410_DOCUMENT_DISPOSED): Document ${lockedDoc.doc_id} has been certified disposed.`
        );
      }

      if (lockedDoc.doc_av_scan_status !== "CLEAN") {
        throw new ModuleError(
          422,
          "422_AV_SCAN_NOT_CLEAN",
          `422 Unprocessable Entity (422_AV_SCAN_NOT_CLEAN): Document antivirus status is ${lockedDoc.doc_av_scan_status}; CLEAN status is required before applying a suggested status.`
        );
      }

      // Freshness check: exact binary SHA-256 hash binding (`409_AI_PRECHECK_STALE`)
      const currentDocSha = (lockedDoc.doc_sha256_hash ?? "")
        .trim()
        .toLowerCase();
      if (
        !currentDocSha ||
        currentDocSha !== lockedAip.aip_doc_sha256_hash.trim().toLowerCase()
      ) {
        throw new ModuleError(
          409,
          "409_AI_PRECHECK_STALE",
          "409 Conflict (409_AI_PRECHECK_STALE): The document binary changed since this pre-check was executed. Re-run the quality pre-check before applying its suggestion."
        );
      }

      if (
        suggestedStatus === "NEEDS_RESUBMISSION" &&
        cleanedNote.length < 8
      ) {
        throw new ModuleError(
          422,
          "422_REJECTION_REASON_REQUIRED",
          "422 Unprocessable Entity (422_REJECTION_REASON_REQUIRED): Provide a review note of at least 8 characters when applying NEEDS_RESUBMISSION so the employee knows what to correct."
        );
      }
    }

    const [updatedPrecheck] = await tx
      .update(aiDocumentPrechecks)
      .set({
        aipDecision: input.decision,
        aipReviewedByUsrId: ctx.user.id,
        aipReviewedAt: sql`now()`,
        aipReviewNote: cleanedNote.length > 0 ? cleanedNote : null,
      })
      .where(eq(aiDocumentPrechecks.aipId, lockedAip.aip_id))
      .returning();

    let appliedToDocument = false;
    let updatedDocStatus: string | null = null;

    if (
      input.decision === "HUMAN_ACCEPTED" &&
      input.applySuggestedStatus &&
      suggestedStatus !== null
    ) {
      if (suggestedStatus === "VERIFIED") {
        await tx
          .update(employeeDocuments)
          .set({
            docStatus: "VERIFIED",
            docRejectionReason: null,
            docWaiverDueAt: null,
            docVerifiedByMemId: memId,
            docVerifiedAt: sql`now()`,
            docUpdatedAt: sql`now()`,
          })
          .where(eq(employeeDocuments.docId, lockedDoc.doc_id));
      } else {
        await tx
          .update(employeeDocuments)
          .set({
            docStatus: "NEEDS_RESUBMISSION",
            docRejectionReason: cleanedNote,
            docWaiverDueAt: null,
            docVerifiedByMemId: null,
            docVerifiedAt: null,
            docUpdatedAt: sql`now()`,
          })
          .where(eq(employeeDocuments.docId, lockedDoc.doc_id));
      }
      appliedToDocument = true;
      updatedDocStatus = suggestedStatus;
    }

    const auditActorType =
      input.decision === "HUMAN_ACCEPTED" ? "AI_ASSISTED" : "HUMAN";
    const auditAction =
      input.decision === "HUMAN_ACCEPTED"
        ? appliedToDocument
          ? "AI_PRECHECK_ACCEPTED_AND_APPLIED"
          : "AI_PRECHECK_ACCEPTED"
        : "AI_PRECHECK_DISMISSED";

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: auditActorType,
      action: auditAction,
      entityTable: "ai_document_prechecks",
      entityId: updatedPrecheck.aipId,
      ouId: lockedDoc.doc_ou_id,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        aip_decision: lockedAip.aip_decision,
        doc_status: lockedDoc.doc_status,
      },
      afterJson: {
        aip_decision: updatedPrecheck.aipDecision,
        aip_doc_id: lockedDoc.doc_id,
        applied_to_document: appliedToDocument,
        updated_doc_status: updatedDocStatus,
        summary: appliedToDocument
          ? `Reviewer accepted AI pre-check and applied ${updatedDocStatus} to "${lockedDoc.doc_title}".`
          : input.decision === "HUMAN_ACCEPTED"
            ? `Reviewer recorded HUMAN_ACCEPTED on AI pre-check for "${lockedDoc.doc_title}" (document status unchanged).`
            : `Reviewer dismissed AI pre-check for "${lockedDoc.doc_title}" (document status unchanged).`,
      },
    });

    const finalDocStatus = updatedDocStatus ?? lockedDoc.doc_status;
    const currentSha = lockedDoc.doc_sha256_hash?.toLowerCase() ?? null;

    const dto: AiDocumentPrecheckDto = {
      aipId: updatedPrecheck.aipId,
      docId: updatedPrecheck.aipDocId,
      empId: updatedPrecheck.aipEmpId,
      docTitle: lockedDoc.doc_title,
      docCategory: lockedDoc.doc_category,
      docStatus: finalDocStatus,
      docSha256Hash: currentSha,
      aipDocSha256Hash: updatedPrecheck.aipDocSha256Hash,
      isStale:
        currentSha === null ||
        currentSha !== updatedPrecheck.aipDocSha256Hash.toLowerCase(),
      providerMode: updatedPrecheck.aipProviderMode,
      modelIdentifier: updatedPrecheck.aipModelIdentifier,
      blurScoreBps: updatedPrecheck.aipBlurScoreBps,
      qualityGrade: updatedPrecheck.aipQualityGrade,
      detectedCategory: updatedPrecheck.aipDetectedCategory,
      categoryMatch: updatedPrecheck.aipCategoryMatch,
      confidenceBps: updatedPrecheck.aipConfidenceBps,
      findings: updatedPrecheck.aipFindingsJson,
      suggestedDocStatus: suggestedStatus,
      decision: updatedPrecheck.aipDecision,
      reviewedByUsrId: updatedPrecheck.aipReviewedByUsrId,
      reviewedByName: ctx.user.name,
      reviewedAt: updatedPrecheck.aipReviewedAt
        ? updatedPrecheck.aipReviewedAt.toISOString()
        : null,
      reviewNote: updatedPrecheck.aipReviewNote,
      requestedByUsrId: updatedPrecheck.aipRequestedByUsrId,
      createdAt: updatedPrecheck.aipCreatedAt.toISOString(),
    };

    return {
      precheck: dto,
      appliedToDocument,
      updatedDocStatus,
    };
  });

  return {
    ok: true,
    precheck: outcome.precheck,
    appliedToDocument: outcome.appliedToDocument,
    updatedDocStatus: outcome.updatedDocStatus,
    message: outcome.appliedToDocument
      ? `Accepted suggestion and updated "${outcome.precheck.docTitle}" to ${outcome.updatedDocStatus}.`
      : input.decision === "HUMAN_ACCEPTED"
        ? `Accepted pre-check note for "${outcome.precheck.docTitle}" without altering document status.`
        : `Dismissed AI pre-check suggestion for "${outcome.precheck.docTitle}". Document status remains unchanged.`,
  };
}

// =============================================================================
// 8. POST /api/workspace/ai/explain-guardrail
// =============================================================================

function mapExplanationRowToDto(
  row: typeof aiGuardrailExplanations.$inferSelect,
  userNames: ReadonlyMap<string, string>
): AiGuardrailExplanationDto {
  return {
    aieId: row.aieId,
    piaId: row.aiePiaId,
    requestedByUsrId: row.aieRequestedByUsrId,
    requestedByName:
      userNames.get(row.aieRequestedByUsrId) ?? "Authorized Operator",
    requestedByGrpCode: row.aieRequestedByGrpCode,
    domain: row.aieDomain,
    guardrailCode: row.aieGuardrailCode,
    contextFingerprint: row.aieContextFingerprint,
    providerMode: row.aieProviderMode,
    modelIdentifier: row.aieModelIdentifier,
    explanation: row.aieExplanationJson,
    feedbackStatus: row.aieFeedbackStatus,
    feedbackByUsrId: row.aieFeedbackByUsrId,
    feedbackByName: row.aieFeedbackByUsrId
      ? (userNames.get(row.aieFeedbackByUsrId) ?? "Authorized Reviewer")
      : null,
    feedbackAt: row.aieFeedbackAt ? row.aieFeedbackAt.toISOString() : null,
    feedbackNote: row.aieFeedbackNote,
    createdAt: row.aieCreatedAt.toISOString(),
  };
}

function assertExplainerCallerAuthorized(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
  readonly isGlobalGovernanceViewer: boolean;
  readonly isPeopleManager: boolean;
} {
  const { orgId, memId } = assertTenantAiContext(ctx);

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot access the Compliance Guardrail Explainer."
    );
  }

  if (
    ctx.isOwner ||
    ctx.baseAccessLevel === "PEOPLE_ADMIN"
  ) {
    requireAal2(ctx, { forceForAll: true });
    return {
      orgId,
      memId,
      isGlobalGovernanceViewer:
        ctx.isOwner || (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope),
      isPeopleManager: false,
    };
  }

  if (ctx.baseAccessLevel === "PEOPLE_MANAGER") {
    return {
      orgId,
      memId,
      isGlobalGovernanceViewer: false,
      isPeopleManager: true,
    };
  }

  throw new AuthzError(
    403,
    "403_CAPABILITY_REQUIRED",
    `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} is not authorized to access the Compliance Guardrail Explainer.`
  );
}

export async function explainComplianceGuardrail(
  ctx: VerifiedSessionContext,
  input: ExplainGuardrailInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly explanation: AiGuardrailExplanationDto;
  readonly message: string;
}> {
  const { orgId, memId, isPeopleManager } = assertExplainerCallerAuthorized(ctx);
  const normalizedCode = input.guardrailCode.trim().toUpperCase();

  // Strict PEOPLE_MANAGER domain gating: allow ATTENDANCE_BREAK, PROBATION,
  // OFFBOARDING_PAYROLL, ACCESS_RBAC, and VAULT_RETENTION strictly for
  // 403_PEME_HEALTH_SPI_WALL / 403_AI_HEALTH_SPI_FORBIDDEN.
  if (
    isPeopleManager &&
    !isGuardrailAllowedForPeopleManager(input.domain, normalizedCode)
  ) {
    throw new ModuleError(
      403,
      "403_DOMAIN_OUT_OF_ROLE_SCOPE",
      `403 Forbidden (403_DOMAIN_OUT_OF_ROLE_SCOPE): People Managers may request explanations for team operations, probation, offboarding/payroll, access boundaries, and the PEME privacy access wall (403_PEME_HEALTH_SPI_WALL) only.`
    );
  }

  // Phase 1: Preflight tx — enforce write availability (402/403 before provider!),
  // active PIA scope COMPLIANCE_EXPLAINER, clinical Health-SPI wall, and read
  // strictly non-PII tenant policy snapshot.
  const preflight = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [activePia], [defaultShiftPolicy]] = await Promise.all([
      tx
        .select({
          orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled,
          orgJurisdiction: organizations.orgJurisdiction,
          orgDefaultTimezone: organizations.orgDefaultTimezone,
          orgEmailPolicy: organizations.orgEmailPolicy,
        })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          polName: shiftPolicies.polName,
          polPromptMode: shiftPolicies.polPromptMode,
          polMealMinMins: shiftPolicies.polMealMinMins,
          polMealMaxOffsetMins: shiftPolicies.polMealMaxOffsetMins,
          polShortBreakMins: shiftPolicies.polShortBreakMins,
          polShortBreakCount: shiftPolicies.polShortBreakCount,
        })
        .from(shiftPolicies)
        .where(eq(shiftPolicies.polOrgId, orgId))
        .orderBy(desc(shiftPolicies.polIsDefault), asc(shiftPolicies.polCreatedAt))
        .limit(1),
    ]);

    try {
      assertComplianceExplainerEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(activePia),
        piaEnabledScopes: activePia?.piaEnabledScopesJson ?? [],
        domain: input.domain,
        guardrailCode: normalizedCode,
        questionNote: input.questionNote ?? null,
      });
    } catch (err) {
      toModuleError(err);
    }

    const tenantPolicyContext: TenantExplainerPolicyContext = {
      orgJurisdiction: orgRow?.orgJurisdiction ?? "PH",
      orgDefaultTimezone: orgRow?.orgDefaultTimezone ?? "Asia/Manila",
      orgEmailPolicy:
        orgRow?.orgEmailPolicy ?? "PERSONAL_EMAIL_MFA_REQUIRED",
      shiftPolicyName:
        defaultShiftPolicy?.polName ?? "Standard Day Shift (09:00–18:00)",
      mealMinMins: defaultShiftPolicy?.polMealMinMins ?? 60,
      mealMaxOffsetMins: defaultShiftPolicy?.polMealMaxOffsetMins ?? 300,
      shortBreakMins: defaultShiftPolicy?.polShortBreakMins ?? 15,
      shortBreakCount: defaultShiftPolicy?.polShortBreakCount ?? 2,
      shiftPromptMode: defaultShiftPolicy?.polPromptMode ?? "GUIDED",
    };

    return {
      piaId: activePia!.piaId,
      tenantPolicyContext,
    };
  });

  // Phase 2: Execute deterministic or external_zdr provider strictly outside DB tx
  let generated;
  try {
    generated = await runComplianceGuardrailExplainer({
      domain: input.domain,
      guardrailCode: normalizedCode,
      questionNote: input.questionNote ?? null,
      tenantPolicyContext: preflight.tenantPolicyContext,
    });
  } catch (err) {
    toModuleError(err);
  }

  // Phase 3: Commit tx — re-verify entitlement writability & active PIA (mid-flight revoke guard),
  // insert immutable explanation row, and write AI_ASSISTED audit entry (zero PII/SPI).
  const explanationDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [latestActivePia]] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
    ]);

    try {
      assertComplianceExplainerEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(latestActivePia),
        piaEnabledScopes: latestActivePia?.piaEnabledScopesJson ?? [],
        domain: input.domain,
        guardrailCode: normalizedCode,
        questionNote: input.questionNote ?? null,
      });
    } catch (err) {
      toModuleError(err);
    }

    const [inserted] = await tx
      .insert(aiGuardrailExplanations)
      .values({
        aieOrgId: orgId,
        aiePiaId: latestActivePia!.piaId,
        aieRequestedByUsrId: ctx.user.id,
        aieRequestedByGrpCode: ctx.roleCode,
        aieDomain: input.domain,
        aieGuardrailCode: normalizedCode,
        aieContextFingerprint: generated.contextFingerprint,
        aieProviderMode: generated.providerMode,
        aieModelIdentifier: generated.modelIdentifier,
        aieExplanationJson: generated.explanation,
        aieFeedbackStatus: "UNREVIEWED",
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "AI_ASSISTED",
      action: "AI_COMPLIANCE_EXPLAINER_RUN",
      entityTable: "ai_guardrail_explanations",
      entityId: inserted.aieId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        aie_domain: inserted.aieDomain,
        aie_guardrail_code: inserted.aieGuardrailCode,
        aie_context_fingerprint: inserted.aieContextFingerprint,
        aie_provider_mode: inserted.aieProviderMode,
        aie_model_identifier: inserted.aieModelIdentifier,
        aie_pia_id: inserted.aiePiaId,
        sanitized_question_note: generated.sanitizedQuestionNote,
        summary: scrubPiiAndStatutoryIds(
          `Generated compliance guardrail explanation for ${inserted.aieDomain} / ${inserted.aieGuardrailCode} (${inserted.aieProviderMode}).`
        ),
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapExplanationRowToDto(inserted, userNames);
  });

  return {
    ok: true,
    explanation: explanationDto,
    message: `Generated compliance guardrail explanation for ${explanationDto.guardrailCode}. Informational guidance only — not legal advice.`,
  };
}

// =============================================================================
// 9. GET /api/workspace/ai/explanations
// =============================================================================

export async function listGuardrailExplanations(
  ctx: VerifiedSessionContext,
  query: ListExplanationsQuery
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly explainerEnabled: boolean;
  readonly explanations: readonly AiGuardrailExplanationDto[];
}> {
  const { orgId, isGlobalGovernanceViewer } =
    assertExplainerCallerAuthorized(ctx);

  return withTenantContext(orgId, async (tx) => {
    const conditions = [eq(aiGuardrailExplanations.aieOrgId, orgId)];
    if (query.domain) {
      conditions.push(eq(aiGuardrailExplanations.aieDomain, query.domain));
    }
    if (query.feedbackStatus) {
      conditions.push(
        eq(aiGuardrailExplanations.aieFeedbackStatus, query.feedbackStatus)
      );
    }
    if (query.guardrailCode) {
      conditions.push(
        eq(
          aiGuardrailExplanations.aieGuardrailCode,
          query.guardrailCode.trim().toUpperCase()
        )
      );
    }
    // Scoped PEOPLE_ADMIN and PEOPLE_MANAGER view strictly their own requests
    if (!isGlobalGovernanceViewer) {
      conditions.push(
        eq(aiGuardrailExplanations.aieRequestedByUsrId, ctx.user.id)
      );
    }

    const [[orgRow], [activePia], rows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({ piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select()
        .from(aiGuardrailExplanations)
        .where(and(...conditions))
        .orderBy(desc(aiGuardrailExplanations.aieCreatedAt))
        .limit(query.limit),
    ]);

    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.aieRequestedByUsrId, r.aieFeedbackByUsrId])
          .filter((id): id is string => typeof id === "string")
      )
    );
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }

    const orgAiEnabled = Boolean(orgRow?.orgAiFeaturesEnabled);
    const explainerEnabled =
      orgAiEnabled &&
      Array.isArray(activePia?.piaEnabledScopesJson) &&
      activePia.piaEnabledScopesJson.includes("COMPLIANCE_EXPLAINER");

    return {
      ok: true as const,
      orgAiFeaturesEnabled: orgAiEnabled,
      explainerEnabled,
      explanations: rows.map((row) => mapExplanationRowToDto(row, userNames)),
    };
  });
}

// =============================================================================
// 10. POST /api/workspace/ai/explanations/[aieId]/feedback
// =============================================================================

export async function submitGuardrailExplanationFeedback(
  ctx: VerifiedSessionContext,
  aieId: string,
  input: SubmitExplanationFeedbackInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly explanation: AiGuardrailExplanationDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalGovernanceViewer } =
    assertExplainerCallerAuthorized(ctx);

  const scrubbedNote = scrubPiiAndStatutoryIds(
    (input.feedbackNote ?? "").trim()
  ).trim();

  if (
    input.feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW" &&
    scrubbedNote.length < 8
  ) {
    throw new ModuleError(
      422,
      "422_FEEDBACK_NOTE_REQUIRED",
      "422 Unprocessable Entity (422_FEEDBACK_NOTE_REQUIRED): Provide a sanitized review note of at least 8 characters when flagging an explanation for legal counsel review."
    );
  }

  const updatedDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT
        aie_id,
        aie_requested_by_usr_id,
        aie_feedback_status,
        aie_domain,
        aie_guardrail_code
      FROM public.ai_guardrail_explanations
      WHERE aie_org_id = ${orgId}::uuid
        AND aie_id = ${aieId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        aie_id: string;
        aie_requested_by_usr_id: string;
        aie_feedback_status: AiExplainerFeedbackStatus;
        aie_domain: AiGuardrailDomain;
        aie_guardrail_code: string;
      }>
    )[0];

    if (!locked) {
      throw new ModuleError(
        404,
        "404_AI_EXPLANATION_NOT_FOUND",
        "Requested compliance guardrail explanation could not be found."
      );
    }

    if (
      !isGlobalGovernanceViewer &&
      locked.aie_requested_by_usr_id !== ctx.user.id
    ) {
      throw new ModuleError(
        403,
        "403_EXPLANATION_ACCESS_DENIED",
        "403 Forbidden (403_EXPLANATION_ACCESS_DENIED): Only the explanation requester, an Organization Owner, or Global DPO may record review feedback."
      );
    }

    if (locked.aie_feedback_status !== "UNREVIEWED") {
      throw new ModuleError(
        409,
        "409_AI_EXPLANATION_ALREADY_REVIEWED",
        `409 Conflict (409_AI_EXPLANATION_ALREADY_REVIEWED): Explanation ${locked.aie_id} was already reviewed with status ${locked.aie_feedback_status}.`
      );
    }

    const [updated] = await tx
      .update(aiGuardrailExplanations)
      .set({
        aieFeedbackStatus: input.feedbackStatus,
        aieFeedbackByUsrId: ctx.user.id,
        aieFeedbackAt: sql`now()`,
        aieFeedbackNote: scrubbedNote.length > 0 ? scrubbedNote : null,
      })
      .where(eq(aiGuardrailExplanations.aieId, locked.aie_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action:
        input.feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW"
          ? "AI_EXPLANATION_FLAGGED_FOR_LEGAL_REVIEW"
          : "AI_EXPLANATION_MARKED_HELPFUL",
      entityTable: "ai_guardrail_explanations",
      entityId: updated.aieId,
      ouId: ctx.employee?.empOuId ?? null,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        aie_feedback_status: locked.aie_feedback_status,
      },
      afterJson: {
        aie_feedback_status: updated.aieFeedbackStatus,
        aie_domain: updated.aieDomain,
        aie_guardrail_code: updated.aieGuardrailCode,
        aie_feedback_note: updated.aieFeedbackNote,
        summary: scrubPiiAndStatutoryIds(
          `Reviewer recorded ${updated.aieFeedbackStatus} on explanation ${updated.aieDomain} / ${updated.aieGuardrailCode}.`
        ),
      },
    });

    const userIds = Array.from(
      new Set([updated.aieRequestedByUsrId, ctx.user.id])
    );
    const userRows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    const userNames = new Map(userRows.map((u) => [u.id, u.name]));

    return mapExplanationRowToDto(updated, userNames);
  });

  return {
    ok: true,
    explanation: updatedDto,
    message:
      input.feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW"
        ? `Flagged ${updatedDto.guardrailCode} explanation for legal counsel review.`
        : `Marked ${updatedDto.guardrailCode} explanation as helpful.`,
  };
}

// =============================================================================
// 11. POST /api/workspace/ai/digests/generate (`ANOMALY_DIGEST`)
// =============================================================================

function formatPgDateOnly(raw: Date | string): string {
  if (raw instanceof Date) {
    return raw.toISOString().slice(0, 10);
  }
  return String(raw).slice(0, 10);
}

function assertAnomalyDigestCallerAuthorized(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
  readonly isGlobalHr: boolean;
} {
  const { orgId, memId } = assertTenantAiContext(ctx);

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot access probation or attendance anomaly digests."
    );
  }

  if (ctx.isOwner || ctx.baseAccessLevel === "PEOPLE_ADMIN") {
    requireAal2(ctx, { forceForAll: true });
    return {
      orgId,
      memId,
      isGlobalHr:
        ctx.isOwner ||
        (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope),
    };
  }

  throw new AuthzError(
    403,
    "403_CAPABILITY_REQUIRED",
    `403 Forbidden (403_CAPABILITY_REQUIRED): Anomaly digests are restricted to ORG_OWNER and PEOPLE_ADMIN with AAL2 MFA. Current role ${ctx.roleCode} is not authorized.`
  );
}

function mapAnomalyDigestRowToDto(
  row: typeof aiAnomalyDigests.$inferSelect,
  ouNameById: ReadonlyMap<string, string>,
  userNames: ReadonlyMap<string, string>
): AiAnomalyDigestDto {
  return {
    aidId: row.aidId,
    piaId: row.aidPiaId,
    ouId: row.aidOuId,
    ouName: row.aidOuId
      ? (ouNameById.get(row.aidOuId) ?? "Scoped Organization Unit")
      : "Company-Wide (All OUs)",
    scope: row.aidScope,
    windowStartDate: formatPgDateOnly(row.aidWindowStartDate),
    windowEndDate: formatPgDateOnly(row.aidWindowEndDate),
    providerMode: row.aidProviderMode,
    modelIdentifier: row.aidModelIdentifier,
    inputFingerprint: row.aidInputFingerprint,
    totalAnomalies: row.aidTotalAnomalies,
    highSeverityCount: row.aidHighSeverityCount,
    digest: row.aidDigestJson,
    status: row.aidStatus,
    requestedByUsrId: row.aidRequestedByUsrId,
    requestedByName:
      userNames.get(row.aidRequestedByUsrId) ?? "Authorized Operator",
    reviewedByUsrId: row.aidReviewedByUsrId,
    reviewedByName: row.aidReviewedByUsrId
      ? (userNames.get(row.aidReviewedByUsrId) ?? "Authorized Reviewer")
      : null,
    reviewedAt: row.aidReviewedAt ? row.aidReviewedAt.toISOString() : null,
    reviewNote: row.aidReviewNote,
    dispatchedOutboxJobId: row.aidDispatchedOutboxJobId,
    createdAt: row.aidCreatedAt.toISOString(),
  };
}

export async function generateAnomalyDigest(
  ctx: VerifiedSessionContext,
  input: GenerateAnomalyDigestInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly digest: AiAnomalyDigestDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertAnomalyDigestCallerAuthorized(ctx);

  const referenceNow = new Date();
  const referenceNowIsoUtc = referenceNow.toISOString();
  const referenceDateIso = referenceNowIsoUtc.slice(0, 10);

  let windowStartDate: string;
  let windowEndDate: string;
  if (input.windowStartDate && input.windowEndDate) {
    windowStartDate = input.windowStartDate;
    windowEndDate = input.windowEndDate;
  } else if (input.windowStartDate || input.windowEndDate) {
    throw new ModuleError(
      422,
      "422_INVALID_DIGEST_WINDOW",
      "422 Unprocessable Entity (422_INVALID_DIGEST_WINDOW): Specify both windowStartDate and windowEndDate, or use windowDays."
    );
  } else {
    const rollingDays = input.windowDays ?? 14;
    windowEndDate = referenceDateIso;
    windowStartDate = addCalendarDaysIso(referenceDateIso, -(rollingDays - 1));
  }

  const targetOuId = input.ouId ?? null;

  // Phase 1: Preflight tx — enforce writability, OU subtree boundary, PIA scope,
  // and read strictly non-PII / zero-SPI operational projections (ZERO employee_documents).
  const preflight = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [activePia], unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    let ouScopeLabel = "Company-Wide (All Organization Units)";
    let allowedOuIds: string[];

    if (!isGlobalHr) {
      if (!targetOuId) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators must specify an assigned organization unit (company-wide digests require ORG_OWNER or Global PEOPLE_ADMIN)."
        );
      }
      const targetUnit = unitById.get(targetOuId);
      if (!targetUnit) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit was not found inside your delegated scope."
        );
      }
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
      ouScopeLabel = `${targetUnit.ouName} (Subtree)`;
      allowedOuIds = unitRows
        .filter((u) =>
          u.ouMaterializedPath.startsWith(targetUnit.ouMaterializedPath)
        )
        .map((u) => u.ouId);
    } else if (targetOuId) {
      const targetUnit = unitById.get(targetOuId);
      if (!targetUnit) {
        throw new ModuleError(
          404,
          "404_OU_NOT_FOUND",
          "Target organization unit could not be found in this organization."
        );
      }
      ouScopeLabel = `${targetUnit.ouName} (Subtree)`;
      allowedOuIds = unitRows
        .filter((u) =>
          u.ouMaterializedPath.startsWith(targetUnit.ouMaterializedPath)
        )
        .map((u) => u.ouId);
    } else {
      allowedOuIds = unitRows.map((u) => u.ouId);
    }

    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(activePia),
        piaEnabledScopes: activePia?.piaEnabledScopesJson ?? [],
        windowStartDate,
        windowEndDate,
      });
    } catch (err) {
      toModuleError(err);
    }

    // Query strictly active, non-separated employee probation plans (zero PII/SPI)
    let probationInputs: ProbationPlanDigestInput[] = [];
    if (
      allowedOuIds.length > 0 &&
      (input.scope === "ALL" || input.scope === "PROBATION")
    ) {
      const planRows = await tx
        .select({
          pplId: probationPlans.pplId,
          pplOuId: probationPlans.pplOuId,
          pplActualStartDate: probationPlans.pplActualStartDate,
          pplCeilingDays: probationPlans.pplCeilingDays,
          pplCeilingEndDate: probationPlans.pplCeilingEndDate,
          pplExtendedEndDate: probationPlans.pplExtendedEndDate,
          pplSignedEsgId: probationPlans.pplSignedEsgId,
          pplFinalOutcome: probationPlans.pplFinalOutcome,
          empCode: employees.empCode,
          empLifecycleStatus: employees.empLifecycleStatus,
          empSeparatedAt: employees.empSeparatedAt,
          ouName: orgUnits.ouName,
        })
        .from(probationPlans)
        .innerJoin(
          employees,
          and(
            eq(employees.empId, probationPlans.pplEmpId),
            eq(employees.empOrgId, orgId)
          )
        )
        .innerJoin(
          orgUnits,
          and(
            eq(orgUnits.ouId, probationPlans.pplOuId),
            eq(orgUnits.ouOrgId, orgId)
          )
        )
        .where(
          and(
            eq(probationPlans.pplOrgId, orgId),
            inArray(probationPlans.pplOuId, allowedOuIds),
            eq(employees.empLifecycleStatus, "ACTIVE"),
            isNull(employees.empSeparatedAt)
          )
        );

      const planIds = planRows.map((p) => p.pplId);
      const milestonesByPlan = new Map<string, ProbationMilestoneDigestInput[]>();

      if (planIds.length > 0) {
        const evalRows = await tx
          .select({
            evlId: employeeEvaluations.evlId,
            evlPplId: employeeEvaluations.evlPplId,
            evlDayOffset: employeeEvaluations.evlDayOffset,
            evlDueDate: employeeEvaluations.evlDueDate,
            evlMilestoneType: employeeEvaluations.evlMilestoneType,
            evlTitle: employeeEvaluations.evlTitle,
            evlSubmittedAt: employeeEvaluations.evlSubmittedAt,
            evlFinalizedAt: employeeEvaluations.evlFinalizedAt,
            evlFinalOutcome: employeeEvaluations.evlFinalOutcome,
          })
          .from(employeeEvaluations)
          .where(
            and(
              eq(employeeEvaluations.evlOrgId, orgId),
              inArray(employeeEvaluations.evlPplId, planIds)
            )
          );

        for (const ev of evalRows) {
          const bucket = milestonesByPlan.get(ev.evlPplId) ?? [];
          bucket.push({
            evlId: ev.evlId,
            evlDayOffset: ev.evlDayOffset,
            evlDueDate: formatPgDateOnly(ev.evlDueDate),
            evlMilestoneType: ev.evlMilestoneType,
            evlTitle: ev.evlTitle,
            isCompleted:
              ev.evlFinalizedAt !== null ||
              ev.evlSubmittedAt !== null ||
              ev.evlFinalOutcome !== null,
          });
          milestonesByPlan.set(ev.evlPplId, bucket);
        }
      }

      probationInputs = planRows.map((p) => ({
        pplId: p.pplId,
        empCode: p.empCode,
        empLifecycleStatus: p.empLifecycleStatus,
        empSeparatedAt: p.empSeparatedAt ? p.empSeparatedAt.toISOString() : null,
        ouId: p.pplOuId,
        ouName: p.ouName,
        actualStartDate: formatPgDateOnly(p.pplActualStartDate),
        ceilingDays: p.pplCeilingDays,
        ceilingEndDate: formatPgDateOnly(p.pplCeilingEndDate),
        extendedEndDate: p.pplExtendedEndDate
          ? formatPgDateOnly(p.pplExtendedEndDate)
          : null,
        hasSignedDay1Envelope: p.pplSignedEsgId !== null,
        finalOutcome: p.pplFinalOutcome,
        milestones: milestonesByPlan.get(p.pplId) ?? [],
      }));
    }

    // Query strictly active, non-separated, attendance-tracked staff logs
    // (ZERO employee_documents, ZERO attExceptionNotes, ZERO brkSec7ExceptionReason)
    let attendanceInputs: AttendanceLogDigestInput[] = [];
    if (
      allowedOuIds.length > 0 &&
      (input.scope === "ALL" || input.scope === "ATTENDANCE")
    ) {
      const attRows = await tx
        .select({
          attId: attendanceLogs.attId,
          attOuId: attendanceLogs.attOuId,
          attShiftDate: attendanceLogs.attShiftDate,
          attPresenceStatus: attendanceLogs.attPresenceStatus,
          attClockInAt: attendanceLogs.attClockInAt,
          attClockOutAt: attendanceLogs.attClockOutAt,
          attNsdPayableMins: attendanceLogs.attNsdPayableMins,
          attOverbreakMins: attendanceLogs.attOverbreakMins,
          attExceptionFlag: attendanceLogs.attExceptionFlag,
          attExceptionStatus: attendanceLogs.attExceptionStatus,
          attResolvedAt: attendanceLogs.attResolvedAt,
          attUpdatedAt: attendanceLogs.attUpdatedAt,
          empCode: employees.empCode,
          empLifecycleStatus: employees.empLifecycleStatus,
          empSeparatedAt: employees.empSeparatedAt,
          empIsAttendanceTracked: employees.empIsAttendanceTracked,
          ouName: orgUnits.ouName,
        })
        .from(attendanceLogs)
        .innerJoin(
          employees,
          and(
            eq(employees.empId, attendanceLogs.attEmpId),
            eq(employees.empOrgId, orgId)
          )
        )
        .innerJoin(
          orgUnits,
          and(
            eq(orgUnits.ouId, attendanceLogs.attOuId),
            eq(orgUnits.ouOrgId, orgId)
          )
        )
        .where(
          and(
            eq(attendanceLogs.attOrgId, orgId),
            inArray(attendanceLogs.attOuId, allowedOuIds),
            eq(employees.empLifecycleStatus, "ACTIVE"),
            isNull(employees.empSeparatedAt),
            eq(employees.empIsAttendanceTracked, true),
            or(
              and(
                gte(attendanceLogs.attShiftDate, windowStartDate),
                lte(attendanceLogs.attShiftDate, windowEndDate)
              ),
              and(
                sql`${attendanceLogs.attClockInAt} IS NOT NULL`,
                isNull(attendanceLogs.attClockOutAt)
              ),
              and(
                eq(attendanceLogs.attExceptionFlag, true),
                isNull(attendanceLogs.attResolvedAt)
              )
            )
          )
        );

      const attIds = attRows.map((a) => a.attId);
      const breaksByAttId = new Map<string, BreakOverbreakDigestInput[]>();

      if (attIds.length > 0) {
        const brkRows = await tx
          .select({
            brkId: breakLogs.brkId,
            brkAttId: breakLogs.brkAttId,
            brkType: breakLogs.brkType,
            brkOverbreakMins: breakLogs.brkOverbreakMins,
          })
          .from(breakLogs)
          .where(
            and(
              eq(breakLogs.brkOrgId, orgId),
              inArray(breakLogs.brkAttId, attIds),
              sql`${breakLogs.brkOverbreakMins} > 0`
            )
          );

        for (const b of brkRows) {
          const list = breaksByAttId.get(b.brkAttId) ?? [];
          list.push({
            brkId: b.brkId,
            brkType: b.brkType,
            overbreakMins: b.brkOverbreakMins,
          });
          breaksByAttId.set(b.brkAttId, list);
        }
      }

      attendanceInputs = attRows.map((a) => ({
        attId: a.attId,
        empCode: a.empCode,
        empLifecycleStatus: a.empLifecycleStatus,
        empSeparatedAt: a.empSeparatedAt ? a.empSeparatedAt.toISOString() : null,
        empIsAttendanceTracked: a.empIsAttendanceTracked,
        ouId: a.attOuId,
        ouName: a.ouName,
        shiftDate: formatPgDateOnly(a.attShiftDate),
        presenceStatus: a.attPresenceStatus,
        clockInAtIso: a.attClockInAt ? a.attClockInAt.toISOString() : null,
        clockOutAtIso: a.attClockOutAt ? a.attClockOutAt.toISOString() : null,
        nsdPayableMins: a.attNsdPayableMins,
        overbreakMins: a.attOverbreakMins,
        exceptionFlag: a.attExceptionFlag,
        exceptionStatus: a.attExceptionStatus,
        resolvedAtIso: a.attResolvedAt ? a.attResolvedAt.toISOString() : null,
        updatedAtIso: a.attUpdatedAt.toISOString(),
        paidBreakOverbreakEvents: breaksByAttId.get(a.attId) ?? [],
      }));
    }

    return {
      ouScopeLabel,
      ouNameById,
      probationInputs,
      attendanceInputs,
    };
  });

  // Phase 2: Execute deterministic or external_zdr anomaly generator strictly outside DB tx
  let generated;
  try {
    generated = await runAnomalyDigestGenerator({
      scope: input.scope,
      ouId: targetOuId,
      ouScopeLabel: preflight.ouScopeLabel,
      windowStartDate,
      windowEndDate,
      referenceDateIso,
      referenceNowIsoUtc,
      probationPlans: preflight.probationInputs,
      attendanceLogs: preflight.attendanceInputs,
    });
  } catch (err) {
    toModuleError(err);
  }

  // Phase 3: Commit tx — re-verify writability & active ANOMALY_DIGEST PIA, supersede
  // prior DRAFT for same (org, ou, scope), insert DRAFT, write AI_ASSISTED audit log.
  // Never mutates HR tables and never enqueues outbox_jobs on generation.
  const digestDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [latestActivePia]] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
    ]);

    try {
      assertAnomalyDigestEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(latestActivePia),
        piaEnabledScopes: latestActivePia?.piaEnabledScopesJson ?? [],
        windowStartDate,
        windowEndDate,
      });
    } catch (err) {
      toModuleError(err);
    }

    if (input.supersedeExistingDraft) {
      await tx
        .update(aiAnomalyDigests)
        .set({
          aidStatus: "SUPERSEDED",
          aidReviewNote: "Superseded by a newer anomaly digest draft.",
        })
        .where(
          and(
            eq(aiAnomalyDigests.aidOrgId, orgId),
            eq(aiAnomalyDigests.aidScope, input.scope),
            eq(aiAnomalyDigests.aidStatus, "DRAFT"),
            targetOuId === null
              ? isNull(aiAnomalyDigests.aidOuId)
              : eq(aiAnomalyDigests.aidOuId, targetOuId)
          )
        );
    }

    const [inserted] = await tx
      .insert(aiAnomalyDigests)
      .values({
        aidOrgId: orgId,
        aidPiaId: latestActivePia!.piaId,
        aidOuId: targetOuId,
        aidScope: input.scope,
        aidWindowStartDate: windowStartDate,
        aidWindowEndDate: windowEndDate,
        aidProviderMode: generated.providerMode,
        aidModelIdentifier: generated.modelIdentifier,
        aidInputFingerprint: generated.inputFingerprint,
        aidTotalAnomalies: generated.totalAnomalies,
        aidHighSeverityCount: generated.highSeverityCount,
        aidDigestJson: generated.digest,
        aidStatus: "DRAFT",
        aidRequestedByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "AI_ASSISTED",
      action: "AI_ANOMALY_DIGEST_GENERATED",
      entityTable: "ai_anomaly_digests",
      entityId: inserted.aidId,
      ouId: targetOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        aid_scope: inserted.aidScope,
        aid_ou_id: inserted.aidOuId,
        aid_window_start_date: formatPgDateOnly(inserted.aidWindowStartDate),
        aid_window_end_date: formatPgDateOnly(inserted.aidWindowEndDate),
        aid_provider_mode: inserted.aidProviderMode,
        aid_model_identifier: inserted.aidModelIdentifier,
        aid_input_fingerprint: inserted.aidInputFingerprint,
        aid_total_anomalies: inserted.aidTotalAnomalies,
        aid_high_severity_count: inserted.aidHighSeverityCount,
        aid_status: inserted.aidStatus,
        summary: scrubPiiAndStatutoryIds(
          `Generated draft ${inserted.aidScope} anomaly digest (${formatPgDateOnly(inserted.aidWindowStartDate)} to ${formatPgDateOnly(inserted.aidWindowEndDate)}): ${inserted.aidTotalAnomalies} total finding(s), ${inserted.aidHighSeverityCount} high-severity.`
        ),
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapAnomalyDigestRowToDto(inserted, preflight.ouNameById, userNames);
  });

  return {
    ok: true,
    digest: digestDto,
    message: `Draft ${digestDto.scope} anomaly digest generated (${digestDto.totalAnomalies} finding(s), ${digestDto.highSeverityCount} high severity). Human HR review is required before approval or notice dispatch.`,
  };
}

// =============================================================================
// 12. GET /api/workspace/ai/digests (`ANOMALY_DIGEST`)
// =============================================================================

export async function listAnomalyDigests(
  ctx: VerifiedSessionContext,
  query: ListAnomalyDigestsQuery
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly digestEnabled: boolean;
  readonly digests: readonly AiAnomalyDigestDto[];
}> {
  const { orgId, isGlobalHr } = assertAnomalyDigestCallerAuthorized(ctx);

  return withTenantContext(orgId, async (tx) => {
    const [[orgRow], [activePia], unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({ piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    // Enforce explicit OU query parameter against delegated OU subtree (Refinement #3)
    if (query.ouId && !isGlobalHr) {
      const requestedUnit = unitById.get(query.ouId);
      if (!requestedUnit) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Requested organization unit is outside your delegated scope."
        );
      }
      assertOuScope(ctx, requestedUnit.ouMaterializedPath);
    }

    const conditions = [eq(aiAnomalyDigests.aidOrgId, orgId)];
    if (query.status) {
      conditions.push(eq(aiAnomalyDigests.aidStatus, query.status));
    }
    if (query.scope) {
      conditions.push(eq(aiAnomalyDigests.aidScope, query.scope));
    }
    if (query.ouId) {
      conditions.push(eq(aiAnomalyDigests.aidOuId, query.ouId));
    }

    const rows = await tx
      .select()
      .from(aiAnomalyDigests)
      .where(and(...conditions))
      .orderBy(desc(aiAnomalyDigests.aidCreatedAt))
      .limit(query.limit);

    // Scoped HRBPs see strictly digests whose non-null aid_ou_id is within delegated OU scope
    const visibleRows = rows.filter((row) => {
      if (isGlobalHr) return true;
      if (!row.aidOuId) return false;
      const unit = unitById.get(row.aidOuId);
      if (!unit) return false;
      try {
        assertOuScope(ctx, unit.ouMaterializedPath);
        return true;
      } catch {
        return false;
      }
    });

    const userIds = Array.from(
      new Set(
        visibleRows
          .flatMap((r) => [r.aidRequestedByUsrId, r.aidReviewedByUsrId])
          .filter((id): id is string => typeof id === "string")
      )
    );
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }

    const orgAiEnabled = Boolean(orgRow?.orgAiFeaturesEnabled);
    const digestEnabled =
      orgAiEnabled &&
      Array.isArray(activePia?.piaEnabledScopesJson) &&
      activePia.piaEnabledScopesJson.includes("ANOMALY_DIGEST");

    return {
      ok: true as const,
      orgAiFeaturesEnabled: orgAiEnabled,
      digestEnabled,
      digests: visibleRows.map((row) =>
        mapAnomalyDigestRowToDto(row, ouNameById, userNames)
      ),
    };
  });
}

// =============================================================================
// 13. POST /api/workspace/ai/digests/[aidId]/decision (Human-in-the-Loop Gate)
// =============================================================================

export async function decideAnomalyDigest(
  ctx: VerifiedSessionContext,
  aidId: string,
  input: DecideAnomalyDigestInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly digest: AiAnomalyDigestDto;
  readonly outboxJobId: string | null;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertAnomalyDigestCallerAuthorized(ctx);

  const scrubbedNote = scrubPiiAndStatutoryIds(
    (input.reviewNote ?? "").trim()
  ).trim();

  if (input.decision === "DISMISSED" && input.dispatchOutboxNotice) {
    throw new ModuleError(
      422,
      "422_DISMISS_CANNOT_DISPATCH",
      "422 Unprocessable Entity (422_DISMISS_CANNOT_DISPATCH): Dismissed anomaly digests cannot queue an HR notice."
    );
  }

  if (input.decision === "DISMISSED" && scrubbedNote.length < 8) {
    throw new ModuleError(
      422,
      "422_DISMISS_NOTE_REQUIRED",
      "422 Unprocessable Entity (422_DISMISS_NOTE_REQUIRED): Provide a sanitized dismissal reason of at least 8 characters."
    );
  }

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT
        aid_id,
        aid_org_id,
        aid_ou_id,
        aid_scope,
        aid_window_start_date,
        aid_window_end_date,
        aid_total_anomalies,
        aid_high_severity_count,
        aid_status
      FROM public.ai_anomaly_digests
      WHERE aid_org_id = ${orgId}::uuid
        AND aid_id = ${aidId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        aid_id: string;
        aid_org_id: string;
        aid_ou_id: string | null;
        aid_scope: AiAnomalyDigestScope;
        aid_window_start_date: Date | string;
        aid_window_end_date: Date | string;
        aid_total_anomalies: number;
        aid_high_severity_count: number;
        aid_status: AiAnomalyDigestStatus;
      }>
    )[0];

    if (!locked) {
      throw new ModuleError(
        404,
        "404_AI_DIGEST_NOT_FOUND",
        "Requested anomaly digest could not be found."
      );
    }

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    // Refinement #3: Scoped HRBP cannot decide company-wide or foreign-OU digests
    if (!isGlobalHr) {
      if (!locked.aid_ou_id) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Company-wide anomaly digests may only be decided by ORG_OWNER or Global PEOPLE_ADMIN."
        );
      }
      const targetUnit = unitById.get(locked.aid_ou_id);
      if (!targetUnit) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target digest organization unit is outside your delegated scope."
        );
      }
      assertOuScope(ctx, targetUnit.ouMaterializedPath);
    }

    if (locked.aid_status !== "DRAFT") {
      throw new ModuleError(
        409,
        "409_AI_DIGEST_ALREADY_DECIDED",
        `409 Conflict (409_AI_DIGEST_ALREADY_DECIDED): Anomaly digest ${locked.aid_id} is already finalized with status ${locked.aid_status}.`
      );
    }

    const windowStartIso = formatPgDateOnly(locked.aid_window_start_date);
    const windowEndIso = formatPgDateOnly(locked.aid_window_end_date);

    // Refinement #4: Enqueue strictly non-PII notice with deterministic idempotency key
    let outboxJobId: string | null = null;
    if (
      input.decision === "APPROVED_DISPATCHED" &&
      input.dispatchOutboxNotice
    ) {
      const enqueued = await enqueueOutboxJob(tx, {
        orgId,
        jobType: "AI_ANOMALY_DIGEST_APPROVED_NOTICE",
        idempotencyKey: `ai-digest-approved:${locked.aid_id}`,
        payloadJson: {
          digestId: locked.aid_id,
          scope: locked.aid_scope,
          ouId: locked.aid_ou_id,
          ouLabel: locked.aid_ou_id
            ? (ouNameById.get(locked.aid_ou_id) ?? "Assigned Organization Unit")
            : "Company-Wide (All OUs)",
          windowStartDate: windowStartIso,
          windowEndDate: windowEndIso,
          totalAnomalies: Number(locked.aid_total_anomalies),
          highSeverityCount: Number(locked.aid_high_severity_count),
          recipientEmail: ctx.user.email,
          subject:
            "Loombrace HR Advisory: Approved Probation & Attendance Anomaly Digest",
          summary: `Approved ${locked.aid_scope} anomaly digest (${windowStartIso} to ${windowEndIso}): ${locked.aid_total_anomalies} total finding(s), ${locked.aid_high_severity_count} high-severity item(s). Review inside Loombrace workspace.`,
        },
      });
      outboxJobId = enqueued.obxId;
    }

    const [updated] = await tx
      .update(aiAnomalyDigests)
      .set({
        aidStatus: input.decision,
        aidReviewedByUsrId: ctx.user.id,
        aidReviewedAt: sql`now()`,
        aidReviewNote: scrubbedNote.length > 0 ? scrubbedNote : null,
        aidDispatchedOutboxJobId: outboxJobId,
      })
      .where(eq(aiAnomalyDigests.aidId, locked.aid_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType:
        input.decision === "APPROVED_DISPATCHED" ? "AI_ASSISTED" : "HUMAN",
      action:
        input.decision === "APPROVED_DISPATCHED"
          ? outboxJobId
            ? "AI_ANOMALY_DIGEST_APPROVED_AND_QUEUED"
            : "AI_ANOMALY_DIGEST_APPROVED"
          : "AI_ANOMALY_DIGEST_DISMISSED",
      entityTable: "ai_anomaly_digests",
      entityId: updated.aidId,
      ouId: updated.aidOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        aid_status: locked.aid_status,
      },
      afterJson: {
        aid_status: updated.aidStatus,
        aid_scope: updated.aidScope,
        aid_total_anomalies: updated.aidTotalAnomalies,
        aid_high_severity_count: updated.aidHighSeverityCount,
        aid_dispatched_outbox_job_id: outboxJobId,
        summary: scrubPiiAndStatutoryIds(
          input.decision === "APPROVED_DISPATCHED"
            ? outboxJobId
              ? `Approved ${updated.aidScope} anomaly digest and queued non-PII HR advisory notice.`
              : `Approved ${updated.aidScope} anomaly digest (no outbox notice requested).`
            : `Dismissed ${updated.aidScope} anomaly digest after human review.`
        ),
      },
    });

    const userIds = Array.from(
      new Set([updated.aidRequestedByUsrId, ctx.user.id])
    );
    const userRows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    const userNames = new Map(userRows.map((u) => [u.id, u.name]));

    return {
      digest: mapAnomalyDigestRowToDto(updated, ouNameById, userNames),
      outboxJobId,
    };
  });

  return {
    ok: true,
    digest: outcome.digest,
    outboxJobId: outcome.outboxJobId,
    message:
      input.decision === "APPROVED_DISPATCHED"
        ? outcome.outboxJobId
          ? "Approved anomaly digest and queued a non-PII HR advisory notice."
          : "Approved anomaly digest after human review."
        : "Dismissed anomaly digest with recorded human review reason.",
  };
}

// =============================================================================
// 14–21. Policy-Grounded Employee Handbook RAG (`HANDBOOK_RAG` PIA Scope)
// =============================================================================

function isOuPathInActorAssignedSubtree(
  ctx: VerifiedSessionContext,
  targetOuPath: string
): boolean {
  if (ctx.isOwner || (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope)) {
    return true;
  }
  const scopes = ctx.ouScopes.filter(
    (s) => s.scopeType === "ASSIGNED_OU" && s.ouMaterializedPath.trim().length > 0
  );
  if (scopes.length > 0) {
    return scopes.some((scope) =>
      scope.includeChildren
        ? isOuWithinSubtree(targetOuPath, scope.ouMaterializedPath)
        : isOuWithinSubtree(targetOuPath, scope.ouMaterializedPath) &&
          isOuWithinSubtree(scope.ouMaterializedPath, targetOuPath)
    );
  }
  try {
    assertOuScope(ctx, targetOuPath);
    return true;
  } catch {
    return false;
  }
}

function assertHandbookManagerAuthorized(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
  readonly isGlobalHr: boolean;
} {
  const { orgId, memId } = assertTenantAiContext(ctx);
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot manage organization handbooks."
    );
  }
  if (ctx.isOwner || ctx.baseAccessLevel === "PEOPLE_ADMIN") {
    requireAal2(ctx, { forceForAll: true });
    return {
      orgId,
      memId,
      isGlobalHr:
        ctx.isOwner ||
        (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope),
    };
  }
  throw new AuthzError(
    403,
    "403_CAPABILITY_REQUIRED",
    `403 Forbidden (403_CAPABILITY_REQUIRED): Managing policy handbooks requires ORG_OWNER or PEOPLE_ADMIN with AAL2 MFA. Current role ${ctx.roleCode} is not authorized.`
  );
}

function assertHandbookReaderAuthorized(ctx: VerifiedSessionContext): {
  readonly orgId: string;
  readonly memId: string;
  readonly isGlobalHr: boolean;
  readonly isHrRole: boolean;
} {
  const { orgId, memId } = assertTenantAiContext(ctx);
  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions cannot access internal employee handbooks."
    );
  }
  const eligible = resolveEligibleAudiencesForRole(ctx.baseAccessLevel);
  if (eligible.length === 0) {
    throw new AuthzError(
      403,
      "403_CAPABILITY_REQUIRED",
      `403 Forbidden (403_CAPABILITY_REQUIRED): Security group ${ctx.roleCode} is not authorized to access organization handbooks.`
    );
  }
  const isHrRole = ctx.isOwner || ctx.baseAccessLevel === "PEOPLE_ADMIN";
  return {
    orgId,
    memId,
    isGlobalHr:
      ctx.isOwner ||
      (ctx.baseAccessLevel === "PEOPLE_ADMIN" && ctx.isGlobalScope),
    isHrRole,
  };
}

function mapHandbookDocRowToDto(
  row: typeof aiHandbookDocuments.$inferSelect,
  ouNameById: ReadonlyMap<string, string>,
  userNames: ReadonlyMap<string, string>,
  includeSourceMarkdown: boolean
): AiHandbookDocumentDto {
  const base: AiHandbookDocumentDto = {
    ahdId: row.ahdId,
    ouId: row.ahdOuId,
    ouName: row.ahdOuId
      ? (ouNameById.get(row.ahdOuId) ?? "Scoped Organization Unit")
      : "Org-Wide (All OUs)",
    slug: row.ahdSlug,
    title: row.ahdTitle,
    category: row.ahdCategory as HandbookDocumentCategory,
    versionLabel: row.ahdVersionLabel,
    audienceScope: row.ahdAudienceScope,
    effectiveDate: formatPgDateOnly(row.ahdEffectiveDate),
    contentSha256: row.ahdContentSha256,
    chunkCount: row.ahdChunkCount,
    status: row.ahdStatus,
    authoredByUsrId: row.ahdAuthoredByUsrId,
    authoredByName:
      userNames.get(row.ahdAuthoredByUsrId) ?? "Authorized HR Author",
    publishedByUsrId: row.ahdPublishedByUsrId,
    publishedByName: row.ahdPublishedByUsrId
      ? (userNames.get(row.ahdPublishedByUsrId) ?? "Authorized HR Publisher")
      : null,
    publishedAt: row.ahdPublishedAt ? row.ahdPublishedAt.toISOString() : null,
    archivedByUsrId: row.ahdArchivedByUsrId,
    archivedAt: row.ahdArchivedAt ? row.ahdArchivedAt.toISOString() : null,
    createdAt: row.ahdCreatedAt.toISOString(),
    updatedAt: row.ahdUpdatedAt.toISOString(),
  };

  if (includeSourceMarkdown) {
    return {
      ...base,
      sourceMarkdown: row.ahdSourceMarkdown,
    };
  }
  return base;
}

function mapHandbookQueryRowToDto(
  row: typeof aiHandbookQueries.$inferSelect,
  ouNameById: ReadonlyMap<string, string>,
  userNames: ReadonlyMap<string, string>
): AiHandbookQueryDto {
  return {
    ahqId: row.ahqId,
    piaId: row.ahqPiaId,
    requestedByUsrId: row.ahqRequestedByUsrId,
    requestedByName: userNames.get(row.ahqRequestedByUsrId) ?? "Team Member",
    requesterRoleSnapshot: row.ahqRequesterRoleSnapshot,
    requesterOuId: row.ahqRequesterOuId,
    requesterOuName: row.ahqRequesterOuId
      ? (ouNameById.get(row.ahqRequesterOuId) ?? "Organization Unit")
      : "Org-Wide / No Unit Assigned",
    questionText: row.ahqQuestionText,
    questionFingerprint: row.ahqQuestionFingerprint,
    providerMode: row.ahqProviderMode,
    modelIdentifier: row.ahqModelIdentifier,
    groundedCitationCount: row.ahqGroundedCitationCount,
    abstained: row.ahqAbstained,
    answer: row.ahqResponseJson,
    feedbackStatus: row.ahqFeedbackStatus,
    feedbackByUsrId: row.ahqFeedbackByUsrId,
    feedbackByName: row.ahqFeedbackByUsrId
      ? (userNames.get(row.ahqFeedbackByUsrId) ?? "Authorized Reviewer")
      : null,
    feedbackAt: row.ahqFeedbackAt ? row.ahqFeedbackAt.toISOString() : null,
    feedbackNote: row.ahqFeedbackNote,
    createdAt: row.ahqCreatedAt.toISOString(),
  };
}

function assertNoHandbookHealthSpi(markdown: string, title?: string): void {
  if (
    detectHandbookHealthSpiContent(markdown) ||
    (title && detectHandbookHealthSpiContent(title))
  ) {
    throw new ModuleError(
      422,
      "422_HANDBOOK_HEALTH_SPI_FORBIDDEN",
      "422 Unprocessable Entity (422_HANDBOOK_HEALTH_SPI_FORBIDDEN): Clinical health records, PEME results, and medical diagnoses are strictly prohibited in policy handbooks under RA 10173 Sec. 26(b)."
    );
  }
}

export async function listHandbookDocuments(
  ctx: VerifiedSessionContext,
  query: ListHandbookDocumentsQuery
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly handbookRagEnabled: boolean;
  readonly canManageHandbooks: boolean;
  readonly documents: readonly AiHandbookDocumentDto[];
}> {
  const { orgId, isGlobalHr, isHrRole } = assertHandbookReaderAuthorized(ctx);

  // Refinement #3: Include raw ahdSourceMarkdown strictly for AAL2 HR/Owner accounts
  const includeSourceMarkdown = isHrRole && ctx.session.isAal2;
  if (isHrRole) {
    requireAal2(ctx, { forceForAll: true });
  }

  return withTenantContext(orgId, async (tx) => {
    const [[orgRow], [activePia], unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({ piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));
    const eligibleAudiences = resolveEligibleAudiencesForRole(
      ctx.baseAccessLevel
    );

    const conditions = [eq(aiHandbookDocuments.ahdOrgId, orgId)];
    if (!isHrRole) {
      conditions.push(eq(aiHandbookDocuments.ahdStatus, "PUBLISHED"));
      conditions.push(
        inArray(aiHandbookDocuments.ahdAudienceScope, [...eligibleAudiences])
      );
    } else if (query.status) {
      conditions.push(eq(aiHandbookDocuments.ahdStatus, query.status));
    }
    if (query.category) {
      conditions.push(eq(aiHandbookDocuments.ahdCategory, query.category));
    }
    if (query.audienceScope) {
      if (
        !isHrRole &&
        !eligibleAudiences.includes(query.audienceScope)
      ) {
        return {
          ok: true as const,
          orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
          handbookRagEnabled:
            Boolean(orgRow?.orgAiFeaturesEnabled) &&
            Array.isArray(activePia?.piaEnabledScopesJson) &&
            activePia.piaEnabledScopesJson.includes("HANDBOOK_RAG"),
          canManageHandbooks: false,
          documents: [],
        };
      }
      conditions.push(
        eq(aiHandbookDocuments.ahdAudienceScope, query.audienceScope)
      );
    }

    const rows = await tx
      .select()
      .from(aiHandbookDocuments)
      .where(and(...conditions))
      .orderBy(
        desc(aiHandbookDocuments.ahdUpdatedAt),
        asc(aiHandbookDocuments.ahdTitle)
      )
      .limit(query.limit);

    const memberOuPath = ctx.employee?.empOuId
      ? (unitById.get(ctx.employee.empOuId)?.ouMaterializedPath ?? null)
      : null;

    const visibleRows = rows.filter((row) => {
      if (isGlobalHr) return true;
      if (row.ahdOuId === null) {
        // Non-global roles only see org-wide docs once PUBLISHED
        return row.ahdStatus === "PUBLISHED";
      }
      const docUnit = unitById.get(row.ahdOuId);
      if (!docUnit) return false;

      if (isHrRole) {
        if (isOuPathInActorAssignedSubtree(ctx, docUnit.ouMaterializedPath)) {
          return true;
        }
        // Scoped HRBP can also see PUBLISHED ancestor handbooks applying to their unit
        return (
          row.ahdStatus === "PUBLISHED" &&
          memberOuPath !== null &&
          isOuAncestorOrSame(docUnit.ouMaterializedPath, memberOuPath)
        );
      }

      // PEOPLE_MANAGER / EMPLOYEE: strictly ancestor-or-same OU path match (slash-normalized)
      if (!memberOuPath) return false;
      return isOuAncestorOrSame(docUnit.ouMaterializedPath, memberOuPath);
    });

    const userIds = Array.from(
      new Set(
        visibleRows
          .flatMap((r) => [r.ahdAuthoredByUsrId, r.ahdPublishedByUsrId])
          .filter((id): id is string => typeof id === "string")
      )
    );
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }

    const orgAiEnabled = Boolean(orgRow?.orgAiFeaturesEnabled);
    const handbookRagEnabled =
      orgAiEnabled &&
      Array.isArray(activePia?.piaEnabledScopesJson) &&
      activePia.piaEnabledScopesJson.includes("HANDBOOK_RAG");

    return {
      ok: true as const,
      orgAiFeaturesEnabled: orgAiEnabled,
      handbookRagEnabled,
      canManageHandbooks: isHrRole && ctx.session.isAal2,
      documents: visibleRows.map((row) =>
        mapHandbookDocRowToDto(row, ouNameById, userNames, includeSourceMarkdown)
      ),
    };
  });
}

export async function createHandbookDocument(
  ctx: VerifiedSessionContext,
  input: CreateHandbookDocumentInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly document: AiHandbookDocumentDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertHandbookManagerAuthorized(ctx);
  const targetOuId = input.ouId ?? null;

  assertNoHandbookHealthSpi(input.sourceMarkdown, input.title);
  const scrubbedTitle = scrubPiiAndStatutoryIds(input.title.trim()).slice(
    0,
    180
  );
  const scrubbedMarkdown = scrubPiiAndStatutoryIds(input.sourceMarkdown.trim());

  let chunked;
  try {
    chunked = chunkHandbookMarkdown(scrubbedMarkdown);
  } catch (err) {
    toModuleError(err);
  }

  const createdDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    if (!isGlobalHr) {
      if (!targetOuId) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators cannot author org-wide handbooks; select an assigned organization unit."
        );
      }
      const targetUnit = unitById.get(targetOuId);
      if (
        !targetUnit ||
        !isOuPathInActorAssignedSubtree(ctx, targetUnit.ouMaterializedPath)
      ) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit is outside your delegated scope."
        );
      }
    } else if (targetOuId && !unitById.has(targetOuId)) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target organization unit could not be found in this organization."
      );
    }

    const [inserted] = await tx
      .insert(aiHandbookDocuments)
      .values({
        ahdOrgId: orgId,
        ahdOuId: targetOuId,
        ahdSlug: input.slug.trim().toLowerCase(),
        ahdTitle: scrubbedTitle,
        ahdCategory: input.category,
        ahdVersionLabel: input.versionLabel.trim(),
        ahdAudienceScope: input.audienceScope,
        ahdEffectiveDate: input.effectiveDate,
        ahdSourceMarkdown: chunked.normalizedMarkdown,
        ahdContentSha256: chunked.contentSha256,
        ahdChunkCount: 0,
        ahdStatus: "DRAFT",
        ahdAuthoredByUsrId: ctx.user.id,
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_HANDBOOK_DRAFT_CREATED",
      entityTable: "ai_handbook_documents",
      entityId: inserted.ahdId,
      ouId: inserted.ahdOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        ahd_slug: inserted.ahdSlug,
        ahd_title: inserted.ahdTitle,
        ahd_version_label: inserted.ahdVersionLabel,
        ahd_audience_scope: inserted.ahdAudienceScope,
        ahd_content_sha256: inserted.ahdContentSha256,
        ahd_status: inserted.ahdStatus,
        summary: `Created handbook draft "${inserted.ahdTitle}" (${inserted.ahdVersionLabel}, ${inserted.ahdAudienceScope}).`,
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapHandbookDocRowToDto(inserted, ouNameById, userNames, true);
  });

  return {
    ok: true,
    document: createdDto,
    message: `Created handbook draft "${createdDto.title}" (${createdDto.versionLabel}). Review and publish when ready.`,
  };
}

export async function updateHandbookDocument(
  ctx: VerifiedSessionContext,
  ahdId: string,
  input: UpdateHandbookDocumentInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly document: AiHandbookDocumentDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertHandbookManagerAuthorized(ctx);

  if (input.sourceMarkdown !== undefined || input.title !== undefined) {
    assertNoHandbookHealthSpi(input.sourceMarkdown ?? "", input.title);
  }

  const updatedDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT
        ahd_id,
        ahd_org_id,
        ahd_ou_id,
        ahd_slug,
        ahd_title,
        ahd_status,
        ahd_source_markdown
      FROM public.ai_handbook_documents
      WHERE ahd_org_id = ${orgId}::uuid
        AND ahd_id = ${ahdId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        ahd_id: string;
        ahd_ou_id: string | null;
        ahd_slug: string;
        ahd_title: string;
        ahd_status: HandbookDocStatus;
        ahd_source_markdown: string;
      }>
    )[0];

    if (!locked) {
      throw new ModuleError(
        404,
        "404_HANDBOOK_NOT_FOUND",
        "Target handbook document could not be found."
      );
    }

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    if (!isGlobalHr) {
      if (!locked.ahd_ou_id) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators cannot modify org-wide handbooks."
        );
      }
      const existingUnit = unitById.get(locked.ahd_ou_id);
      if (
        !existingUnit ||
        !isOuPathInActorAssignedSubtree(ctx, existingUnit.ouMaterializedPath)
      ) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Handbook belongs to an organization unit outside your delegated scope."
        );
      }
    }

    if (locked.ahd_status !== "DRAFT") {
      throw new ModuleError(
        405,
        "405_AI_HANDBOOK_IMMUTABLE",
        `405 Method Not Allowed (405_AI_HANDBOOK_IMMUTABLE): Handbook document is ${locked.ahd_status} and cannot be edited. Create a new DRAFT version instead.`
      );
    }

    const nextOuId =
      input.ouId !== undefined ? input.ouId : locked.ahd_ou_id;
    if (!isGlobalHr) {
      if (!nextOuId) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators cannot move a handbook to org-wide scope."
        );
      }
      const nextUnit = unitById.get(nextOuId);
      if (
        !nextUnit ||
        !isOuPathInActorAssignedSubtree(ctx, nextUnit.ouMaterializedPath)
      ) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target organization unit is outside your delegated scope."
        );
      }
    } else if (nextOuId && !unitById.has(nextOuId)) {
      throw new ModuleError(
        404,
        "404_OU_NOT_FOUND",
        "Target organization unit could not be found in this organization."
      );
    }

    const nextMarkdown =
      input.sourceMarkdown !== undefined
        ? scrubPiiAndStatutoryIds(input.sourceMarkdown.trim())
        : locked.ahd_source_markdown;

    let chunked;
    try {
      chunked = chunkHandbookMarkdown(nextMarkdown);
    } catch (err) {
      toModuleError(err);
    }

    const nextTitle =
      input.title !== undefined
        ? scrubPiiAndStatutoryIds(input.title.trim()).slice(0, 180)
        : undefined;

    const [updated] = await tx
      .update(aiHandbookDocuments)
      .set({
        ...(input.slug !== undefined
          ? { ahdSlug: input.slug.trim().toLowerCase() }
          : {}),
        ...(nextTitle !== undefined ? { ahdTitle: nextTitle } : {}),
        ...(input.category !== undefined ? { ahdCategory: input.category } : {}),
        ...(input.versionLabel !== undefined
          ? { ahdVersionLabel: input.versionLabel.trim() }
          : {}),
        ...(input.audienceScope !== undefined
          ? { ahdAudienceScope: input.audienceScope }
          : {}),
        ...(input.effectiveDate !== undefined
          ? { ahdEffectiveDate: input.effectiveDate }
          : {}),
        ahdOuId: nextOuId,
        ahdSourceMarkdown: chunked.normalizedMarkdown,
        ahdContentSha256: chunked.contentSha256,
        ahdUpdatedAt: sql`now()`,
      })
      .where(eq(aiHandbookDocuments.ahdId, locked.ahd_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_HANDBOOK_DRAFT_UPDATED",
      entityTable: "ai_handbook_documents",
      entityId: updated.ahdId,
      ouId: updated.ahdOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ahd_slug: locked.ahd_slug,
        ahd_title: locked.ahd_title,
      },
      afterJson: {
        ahd_slug: updated.ahdSlug,
        ahd_title: updated.ahdTitle,
        ahd_version_label: updated.ahdVersionLabel,
        ahd_audience_scope: updated.ahdAudienceScope,
        ahd_content_sha256: updated.ahdContentSha256,
        summary: `Updated handbook draft "${updated.ahdTitle}" (${updated.ahdVersionLabel}).`,
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapHandbookDocRowToDto(updated, ouNameById, userNames, true);
  });

  return {
    ok: true,
    document: updatedDto,
    message: `Saved updates to handbook draft "${updatedDto.title}".`,
  };
}

export async function publishHandbookDocument(
  ctx: VerifiedSessionContext,
  ahdId: string,
  input: PublishHandbookDocumentInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly document: AiHandbookDocumentDto;
  readonly archivedPreviousId: string | null;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertHandbookManagerAuthorized(ctx);

  if (input.confirmedNoPiiOrHealthSpi !== true) {
    throw new ModuleError(
      422,
      "422_HANDBOOK_ATTESTATION_REQUIRED",
      "422 Unprocessable Entity (422_HANDBOOK_ATTESTATION_REQUIRED): Confirm that this handbook contains zero personal employee data and zero clinical health SPI before publishing."
    );
  }

  const outcome = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    // Discover target slug before deterministic multi-row locking ordered by ahd_id
    const [peekRow] = await tx
      .select({ ahdId: aiHandbookDocuments.ahdId, ahdSlug: aiHandbookDocuments.ahdSlug })
      .from(aiHandbookDocuments)
      .where(
        and(
          eq(aiHandbookDocuments.ahdOrgId, orgId),
          eq(aiHandbookDocuments.ahdId, ahdId)
        )
      )
      .limit(1);

    if (!peekRow) {
      throw new ModuleError(
        404,
        "404_HANDBOOK_NOT_FOUND",
        "Target handbook document could not be found."
      );
    }

    // Refinement #1: Lock target DRAFT and any prior PUBLISHED row on (orgId, slug)
    // in deterministic ahd_id ASC order to prevent deadlocks and cross-OU slug hijacks.
    const lockedRows = await tx.execute(sql`
      SELECT
        ahd_id,
        ahd_org_id,
        ahd_ou_id,
        ahd_slug,
        ahd_title,
        ahd_version_label,
        ahd_source_markdown,
        ahd_status
      FROM public.ai_handbook_documents
      WHERE ahd_org_id = ${orgId}::uuid
        AND (
          ahd_id = ${ahdId}::uuid
          OR (ahd_slug = ${peekRow.ahdSlug} AND ahd_status = 'PUBLISHED')
        )
      ORDER BY ahd_id ASC
      FOR UPDATE
    `);

    const lockedList = lockedRows as unknown as Array<{
      ahd_id: string;
      ahd_org_id: string;
      ahd_ou_id: string | null;
      ahd_slug: string;
      ahd_title: string;
      ahd_version_label: string;
      ahd_source_markdown: string;
      ahd_status: HandbookDocStatus;
    }>;

    const target = lockedList.find((r) => r.ahd_id === ahdId);
    if (!target) {
      throw new ModuleError(
        404,
        "404_HANDBOOK_NOT_FOUND",
        "Target handbook document could not be locked."
      );
    }

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    if (!isGlobalHr) {
      if (!target.ahd_ou_id) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators cannot publish org-wide handbooks."
        );
      }
      const targetUnit = unitById.get(target.ahd_ou_id);
      if (
        !targetUnit ||
        !isOuPathInActorAssignedSubtree(ctx, targetUnit.ouMaterializedPath)
      ) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target handbook belongs to an organization unit outside your delegated scope."
        );
      }
    }

    if (target.ahd_status !== "DRAFT") {
      throw new ModuleError(
        405,
        "405_AI_HANDBOOK_IMMUTABLE",
        `405 Method Not Allowed (405_AI_HANDBOOK_IMMUTABLE): Only DRAFT handbooks can be published (current status: ${target.ahd_status}).`
      );
    }

    assertNoHandbookHealthSpi(target.ahd_source_markdown, target.ahd_title);

    // Refinement #1: Cross-OU Slug Hijack Guard
    const priorPublished = lockedList.find(
      (r) =>
        r.ahd_id !== ahdId &&
        r.ahd_slug === target.ahd_slug &&
        r.ahd_status === "PUBLISHED"
    );

    let archivedPreviousId: string | null = null;
    if (priorPublished) {
      if (!isGlobalHr) {
        if (!priorPublished.ahd_ou_id) {
          throw new AuthzError(
            403,
            "403_OUT_OF_OU_SCOPE",
            "403 Forbidden (403_OUT_OF_OU_SCOPE): A published org-wide handbook already uses this slug and cannot be superseded by a scoped HR administrator."
          );
        }
        const priorUnit = unitById.get(priorPublished.ahd_ou_id);
        if (
          !priorUnit ||
          !isOuPathInActorAssignedSubtree(ctx, priorUnit.ouMaterializedPath)
        ) {
          throw new AuthzError(
            403,
            "403_OUT_OF_OU_SCOPE",
            "403 Forbidden (403_OUT_OF_OU_SCOPE): A published handbook outside your delegated OU scope already uses this slug."
          );
        }
      }

      if (priorPublished.ahd_ou_id !== target.ahd_ou_id) {
        throw new ModuleError(
          409,
          "409_HANDBOOK_SLUG_CONFLICT",
          `409 Conflict (409_HANDBOOK_SLUG_CONFLICT): Published handbook "${priorPublished.ahd_title}" uses slug "${target.ahd_slug}" under a different organization unit scope. Use a distinct slug for OU-specific addenda.`
        );
      }

      await tx
        .update(aiHandbookDocuments)
        .set({
          ahdStatus: "ARCHIVED",
          ahdArchivedByUsrId: ctx.user.id,
          ahdArchivedAt: sql`now()`,
          ahdUpdatedAt: sql`now()`,
        })
        .where(eq(aiHandbookDocuments.ahdId, priorPublished.ahd_id));
      archivedPreviousId = priorPublished.ahd_id;
    }

    let chunked;
    try {
      chunked = chunkHandbookMarkdown(target.ahd_source_markdown);
    } catch (err) {
      toModuleError(err);
    }

    // Insert frozen append-only chunks strictly while parent document is DRAFT
    await tx.insert(aiHandbookChunks).values(
      chunked.chunks.map((chunk) => ({
        ahcOrgId: orgId,
        ahcAhdId: target.ahd_id,
        ahcChunkIndex: chunk.chunkIndex,
        ahcSectionHeading: chunk.sectionHeading,
        ahcContentText: chunk.contentText,
        ahcContentSha256: chunk.contentSha256,
        ahcTokenCount: chunk.tokenCount,
        ahcKeywordsJson: [...chunk.keywords],
      }))
    );

    const [published] = await tx
      .update(aiHandbookDocuments)
      .set({
        ahdSourceMarkdown: chunked.normalizedMarkdown,
        ahdContentSha256: chunked.contentSha256,
        ahdChunkCount: chunked.chunks.length,
        ahdStatus: "PUBLISHED",
        ahdPublishedByUsrId: ctx.user.id,
        ahdPublishedAt: sql`now()`,
        ahdUpdatedAt: sql`now()`,
      })
      .where(eq(aiHandbookDocuments.ahdId, target.ahd_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_HANDBOOK_PUBLISHED",
      entityTable: "ai_handbook_documents",
      entityId: published.ahdId,
      ouId: published.ahdOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ahd_status: "DRAFT",
        archived_previous_id: archivedPreviousId,
      },
      afterJson: {
        ahd_status: "PUBLISHED",
        ahd_slug: published.ahdSlug,
        ahd_title: published.ahdTitle,
        ahd_version_label: published.ahdVersionLabel,
        ahd_chunk_count: published.ahdChunkCount,
        ahd_content_sha256: published.ahdContentSha256,
        archived_previous_id: archivedPreviousId,
        confirmed_no_pii_or_health_spi: true,
        summary: `Published handbook "${published.ahdTitle}" (${published.ahdVersionLabel}) with ${published.ahdChunkCount} frozen chunk(s)${archivedPreviousId ? " (superseded prior version)" : ""}.`,
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return {
      document: mapHandbookDocRowToDto(published, ouNameById, userNames, true),
      archivedPreviousId,
    };
  });

  return {
    ok: true,
    document: outcome.document,
    archivedPreviousId: outcome.archivedPreviousId,
    message: `Published "${outcome.document.title}" (${outcome.document.versionLabel}) with ${outcome.document.chunkCount} indexed policy section(s).`,
  };
}

export async function archiveHandbookDocument(
  ctx: VerifiedSessionContext,
  ahdId: string,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly document: AiHandbookDocumentDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertHandbookManagerAuthorized(ctx);

  const archivedDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT
        ahd_id,
        ahd_ou_id,
        ahd_title,
        ahd_version_label,
        ahd_status
      FROM public.ai_handbook_documents
      WHERE ahd_org_id = ${orgId}::uuid
        AND ahd_id = ${ahdId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        ahd_id: string;
        ahd_ou_id: string | null;
        ahd_title: string;
        ahd_version_label: string;
        ahd_status: HandbookDocStatus;
      }>
    )[0];

    if (!locked) {
      throw new ModuleError(
        404,
        "404_HANDBOOK_NOT_FOUND",
        "Target handbook document could not be found."
      );
    }

    const unitRows = await tx
      .select({
        ouId: orgUnits.ouId,
        ouName: orgUnits.ouName,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    // Refinement #1: Enforce Scoped HRBP OU bound in archiveHandbookDocument()
    if (!isGlobalHr) {
      if (!locked.ahd_ou_id) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Scoped HR administrators cannot archive org-wide handbooks."
        );
      }
      const targetUnit = unitById.get(locked.ahd_ou_id);
      if (
        !targetUnit ||
        !isOuPathInActorAssignedSubtree(ctx, targetUnit.ouMaterializedPath)
      ) {
        throw new AuthzError(
          403,
          "403_OUT_OF_OU_SCOPE",
          "403 Forbidden (403_OUT_OF_OU_SCOPE): Target handbook belongs to an organization unit outside your delegated scope."
        );
      }
    }

    if (locked.ahd_status === "ARCHIVED") {
      throw new ModuleError(
        405,
        "405_AI_HANDBOOK_IMMUTABLE",
        "405 Method Not Allowed (405_AI_HANDBOOK_IMMUTABLE): Handbook document is already ARCHIVED."
      );
    }

    const [archived] = await tx
      .update(aiHandbookDocuments)
      .set({
        ahdStatus: "ARCHIVED",
        ahdArchivedByUsrId: ctx.user.id,
        ahdArchivedAt: sql`now()`,
        ahdUpdatedAt: sql`now()`,
      })
      .where(eq(aiHandbookDocuments.ahdId, locked.ahd_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action: "AI_HANDBOOK_ARCHIVED",
      entityTable: "ai_handbook_documents",
      entityId: archived.ahdId,
      ouId: archived.ahdOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ahd_status: locked.ahd_status,
      },
      afterJson: {
        ahd_status: "ARCHIVED",
        ahd_title: archived.ahdTitle,
        ahd_version_label: archived.ahdVersionLabel,
        summary: `Archived handbook "${archived.ahdTitle}" (${archived.ahdVersionLabel}); excluded from future RAG queries.`,
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapHandbookDocRowToDto(archived, ouNameById, userNames, true);
  });

  return {
    ok: true,
    document: archivedDto,
    message: `Archived "${archivedDto.title}" (${archivedDto.versionLabel}). It will no longer appear in future answers.`,
  };
}

export async function askHandbookQuestion(
  ctx: VerifiedSessionContext,
  input: AskHandbookQuestionInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly query: AiHandbookQueryDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr, isHrRole } =
    assertHandbookReaderAuthorized(ctx);
  const eligibleAudiences = resolveEligibleAudiencesForRole(
    ctx.baseAccessLevel
  );
  // Refinement #2: Safe for ORG_OWNER without an employee row (`null`)
  const requesterOuId = ctx.employee?.empOuId ?? null;

  // Phase 1: Preflight tx — enforce writability, active HANDBOOK_RAG PIA, Health-SPI guard,
  // and pre-filter PUBLISHED chunks strictly in SQL by audience + slash-normalized OU path.
  const preflight = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [activePia], unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    try {
      assertHandbookRagEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(activePia),
        piaEnabledScopes: activePia?.piaEnabledScopesJson ?? [],
        question: input.question,
      });
    } catch (err) {
      toModuleError(err);
    }

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));
    const requesterOuPath = requesterOuId
      ? (unitById.get(requesterOuId)?.ouMaterializedPath ?? null)
      : null;

    // Slash-normalized OU allowlist computed BEFORE querying `ai_handbook_chunks`
    let allowedOuIds: string[];
    if (isGlobalHr) {
      allowedOuIds = unitRows.map((u) => u.ouId);
    } else if (isHrRole) {
      allowedOuIds = unitRows
        .filter(
          (u) =>
            isOuPathInActorAssignedSubtree(ctx, u.ouMaterializedPath) ||
            (requesterOuPath !== null &&
              isOuAncestorOrSame(u.ouMaterializedPath, requesterOuPath))
        )
        .map((u) => u.ouId);
    } else if (requesterOuPath !== null) {
      allowedOuIds = unitRows
        .filter((u) => isOuAncestorOrSame(u.ouMaterializedPath, requesterOuPath))
        .map((u) => u.ouId);
    } else {
      allowedOuIds = [];
    }

    const ouCondition =
      allowedOuIds.length > 0
        ? or(
            isNull(aiHandbookDocuments.ahdOuId),
            inArray(aiHandbookDocuments.ahdOuId, allowedOuIds)
          )
        : isNull(aiHandbookDocuments.ahdOuId);

    const chunkRows = await tx
      .select({
        ahdId: aiHandbookDocuments.ahdId,
        ahdTitle: aiHandbookDocuments.ahdTitle,
        ahdVersionLabel: aiHandbookDocuments.ahdVersionLabel,
        ahdCategory: aiHandbookDocuments.ahdCategory,
        ahcId: aiHandbookChunks.ahcId,
        chunkIndex: aiHandbookChunks.ahcChunkIndex,
        sectionHeading: aiHandbookChunks.ahcSectionHeading,
        contentText: aiHandbookChunks.ahcContentText,
        contentSha256: aiHandbookChunks.ahcContentSha256,
        tokenCount: aiHandbookChunks.ahcTokenCount,
        keywords: aiHandbookChunks.ahcKeywordsJson,
      })
      .from(aiHandbookChunks)
      .innerJoin(
        aiHandbookDocuments,
        and(
          eq(aiHandbookDocuments.ahdId, aiHandbookChunks.ahcAhdId),
          eq(aiHandbookDocuments.ahdOrgId, orgId)
        )
      )
      .where(
        and(
          eq(aiHandbookChunks.ahcOrgId, orgId),
          eq(aiHandbookDocuments.ahdOrgId, orgId),
          eq(aiHandbookDocuments.ahdStatus, "PUBLISHED"),
          inArray(aiHandbookDocuments.ahdAudienceScope, [...eligibleAudiences]),
          ouCondition
        )
      );

    const candidates: HandbookCandidateChunk[] = chunkRows.map((row) => ({
      ahdId: row.ahdId,
      ahdTitle: row.ahdTitle,
      ahdVersionLabel: row.ahdVersionLabel,
      ahdCategory: row.ahdCategory,
      ahcId: row.ahcId,
      chunkIndex: row.chunkIndex,
      sectionHeading: row.sectionHeading,
      contentText: row.contentText,
      contentSha256: row.contentSha256,
      tokenCount: row.tokenCount,
      keywords: Array.isArray(row.keywords) ? row.keywords : [],
    }));

    return {
      ouNameById,
      candidates,
    };
  });

  // Phase 2: Execute deterministic or external_zdr RAG provider outside DB transaction
  let generated;
  try {
    generated = await runHandbookRagQuestion({
      question: input.question,
      roleSnapshot: ctx.baseAccessLevel,
      candidateChunks: preflight.candidates,
    });
  } catch (err) {
    toModuleError(err);
  }

  // Phase 3: Commit tx — re-verify writability & active HANDBOOK_RAG PIA, insert immutable row,
  // and write AI_ASSISTED audit log entry.
  const queryDto = await withTenantContext(orgId, async (tx) => {
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const [[orgRow], [latestActivePia]] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({
          piaId: aiPiaAttestations.piaId,
          piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson,
        })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
    ]);

    try {
      assertHandbookRagEligible({
        orgAiFeaturesEnabled: Boolean(orgRow?.orgAiFeaturesEnabled),
        hasActivePia: Boolean(latestActivePia),
        piaEnabledScopes: latestActivePia?.piaEnabledScopesJson ?? [],
        question: input.question,
      });
    } catch (err) {
      toModuleError(err);
    }

    const questionFingerprint =
      generated.questionFingerprint.length === 64
        ? generated.questionFingerprint
        : sha256HexUtf8(generated.sanitizedQuestion);

    const [inserted] = await tx
      .insert(aiHandbookQueries)
      .values({
        ahqOrgId: orgId,
        ahqPiaId: latestActivePia!.piaId,
        ahqRequestedByUsrId: ctx.user.id,
        ahqRequesterRoleSnapshot: ctx.baseAccessLevel,
        ahqRequesterOuId: requesterOuId,
        ahqQuestionText: generated.sanitizedQuestion,
        ahqQuestionFingerprint: questionFingerprint,
        ahqProviderMode: generated.providerMode,
        ahqModelIdentifier: generated.modelIdentifier,
        ahqGroundedCitationCount: generated.groundedCitationCount,
        ahqAbstained: generated.abstained,
        ahqResponseJson: generated.answer,
        ahqFeedbackStatus: "UNREVIEWED",
      })
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "AI_ASSISTED",
      action: generated.abstained
        ? "AI_HANDBOOK_QUERY_ABSTAINED"
        : "AI_HANDBOOK_QUERY_ANSWERED",
      entityTable: "ai_handbook_queries",
      entityId: inserted.ahqId,
      ouId: requesterOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: null,
      afterJson: {
        ahq_requester_role_snapshot: inserted.ahqRequesterRoleSnapshot,
        ahq_question_fingerprint: inserted.ahqQuestionFingerprint,
        ahq_provider_mode: inserted.ahqProviderMode,
        ahq_model_identifier: inserted.ahqModelIdentifier,
        ahq_grounded_citation_count: inserted.ahqGroundedCitationCount,
        ahq_abstained: inserted.ahqAbstained,
        summary: generated.abstained
          ? "Handbook query safely abstained with 0 citations (ungrounded or out-of-scope)."
          : `Answered policy handbook question with ${inserted.ahqGroundedCitationCount} grounded citation(s).`,
      },
    });

    const userNames = new Map<string, string>([[ctx.user.id, ctx.user.name]]);
    return mapHandbookQueryRowToDto(inserted, preflight.ouNameById, userNames);
  });

  return {
    ok: true,
    query: queryDto,
    message: queryDto.abstained
      ? "No matching published policy section met the grounding threshold."
      : `Found ${queryDto.groundedCitationCount} grounded handbook citation(s).`,
  };
}

export async function listHandbookQueries(
  ctx: VerifiedSessionContext,
  query: ListHandbookQueriesQuery
): Promise<{
  readonly ok: true;
  readonly orgAiFeaturesEnabled: boolean;
  readonly handbookRagEnabled: boolean;
  readonly queries: readonly AiHandbookQueryDto[];
}> {
  const { orgId, isGlobalHr, isHrRole } = assertHandbookReaderAuthorized(ctx);
  if (isHrRole) {
    requireAal2(ctx, { forceForAll: true });
  }

  return withTenantContext(orgId, async (tx) => {
    const [[orgRow], [activePia], unitRows] = await Promise.all([
      tx
        .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
        .from(organizations)
        .where(eq(organizations.orgId, orgId))
        .limit(1),
      tx
        .select({ piaEnabledScopesJson: aiPiaAttestations.piaEnabledScopesJson })
        .from(aiPiaAttestations)
        .where(
          and(
            eq(aiPiaAttestations.piaOrgId, orgId),
            eq(aiPiaAttestations.piaStatus, "ACTIVE")
          )
        )
        .limit(1),
      tx
        .select({
          ouId: orgUnits.ouId,
          ouName: orgUnits.ouName,
          ouMaterializedPath: orgUnits.ouMaterializedPath,
        })
        .from(orgUnits)
        .where(eq(orgUnits.ouOrgId, orgId)),
    ]);

    const unitById = new Map(unitRows.map((u) => [u.ouId, u]));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    const conditions = [eq(aiHandbookQueries.ahqOrgId, orgId)];
    if (query.flaggedOnly) {
      conditions.push(
        eq(aiHandbookQueries.ahqFeedbackStatus, "FLAGGED_FOR_HR_REVIEW")
      );
    }
    if (!isHrRole) {
      conditions.push(eq(aiHandbookQueries.ahqRequestedByUsrId, ctx.user.id));
    }

    const rows = await tx
      .select()
      .from(aiHandbookQueries)
      .where(and(...conditions))
      .orderBy(desc(aiHandbookQueries.ahqCreatedAt))
      .limit(query.limit);

    const visibleRows = rows.filter((row) => {
      if (isGlobalHr) return true;
      if (row.ahqRequestedByUsrId === ctx.user.id) return true;
      if (!isHrRole) return false;
      if (!row.ahqRequesterOuId) return false;
      const unit = unitById.get(row.ahqRequesterOuId);
      if (!unit) return false;
      return isOuPathInActorAssignedSubtree(ctx, unit.ouMaterializedPath);
    });

    const userIds = Array.from(
      new Set(
        visibleRows
          .flatMap((r) => [r.ahqRequestedByUsrId, r.ahqFeedbackByUsrId])
          .filter((id): id is string => typeof id === "string")
      )
    );
    const userNames = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userNames.set(u.id, u.name);
      }
    }

    const orgAiEnabled = Boolean(orgRow?.orgAiFeaturesEnabled);
    const handbookRagEnabled =
      orgAiEnabled &&
      Array.isArray(activePia?.piaEnabledScopesJson) &&
      activePia.piaEnabledScopesJson.includes("HANDBOOK_RAG");

    return {
      ok: true as const,
      orgAiFeaturesEnabled: orgAiEnabled,
      handbookRagEnabled,
      queries: visibleRows.map((row) =>
        mapHandbookQueryRowToDto(row, ouNameById, userNames)
      ),
    };
  });
}

export async function submitHandbookQueryFeedback(
  ctx: VerifiedSessionContext,
  ahqId: string,
  input: SubmitHandbookFeedbackInput,
  requestMeta: TrustedRequestMeta
): Promise<{
  readonly ok: true;
  readonly query: AiHandbookQueryDto;
  readonly message: string;
}> {
  const { orgId, memId, isGlobalHr } = assertHandbookReaderAuthorized(ctx);
  const scrubbedNote = scrubPiiAndStatutoryIds(
    (input.feedbackNote ?? "").trim()
  ).trim();

  if (
    input.feedbackStatus === "FLAGGED_FOR_HR_REVIEW" &&
    scrubbedNote.length < 8
  ) {
    throw new ModuleError(
      422,
      "422_FEEDBACK_NOTE_REQUIRED",
      "422 Unprocessable Entity (422_FEEDBACK_NOTE_REQUIRED): Provide a sanitized note of at least 8 characters when flagging a handbook answer for HR review."
    );
  }

  const updatedDto = await withTenantContext(orgId, async (tx) => {
    // Refinement #3: Enforce assertTenantEntitlementWritable() -> 402 on READ_ONLY_ARCHIVE
    await assertTenantEntitlementWritable(tx, orgId, {
      actorUsrId: ctx.user.id,
      requestMeta,
    });

    const lockedRows = await tx.execute(sql`
      SELECT
        ahq_id,
        ahq_requested_by_usr_id,
        ahq_requester_ou_id,
        ahq_feedback_status
      FROM public.ai_handbook_queries
      WHERE ahq_org_id = ${orgId}::uuid
        AND ahq_id = ${ahqId}::uuid
      FOR UPDATE
    `);

    const locked = (
      lockedRows as unknown as Array<{
        ahq_id: string;
        ahq_requested_by_usr_id: string;
        ahq_requester_ou_id: string | null;
        ahq_feedback_status: HandbookFeedbackStatus;
      }>
    )[0];

    if (!locked) {
      throw new ModuleError(
        404,
        "404_HANDBOOK_QUERY_NOT_FOUND",
        "Requested handbook query could not be found."
      );
    }

    // Refinement #3: BOLA & AAL2 check — non-own queries strictly require ORG_OWNER or
    // Global PEOPLE_ADMIN with AAL2 MFA. Scoped PEOPLE_ADMIN / peers rejected 403.
    if (locked.ahq_requested_by_usr_id !== ctx.user.id) {
      if (!isGlobalHr) {
        throw new ModuleError(
          403,
          "403_HANDBOOK_QUERY_ACCESS_DENIED",
          "403 Forbidden (403_HANDBOOK_QUERY_ACCESS_DENIED): Only the requester, an Organization Owner, or Global People Admin may submit feedback on this query."
        );
      }
      requireAal2(ctx, { forceForAll: true });
    }

    if (locked.ahq_feedback_status !== "UNREVIEWED") {
      throw new ModuleError(
        409,
        "409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED",
        `409 Conflict (409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED): Feedback was already recorded (${locked.ahq_feedback_status}).`
      );
    }

    const [updated] = await tx
      .update(aiHandbookQueries)
      .set({
        ahqFeedbackStatus: input.feedbackStatus,
        ahqFeedbackByUsrId: ctx.user.id,
        ahqFeedbackAt: sql`now()`,
        ahqFeedbackNote: scrubbedNote.length > 0 ? scrubbedNote : null,
      })
      .where(eq(aiHandbookQueries.ahqId, locked.ahq_id))
      .returning();

    await writeAuditLog(tx, {
      orgId,
      actorUsrId: ctx.user.id,
      actorMemId: memId,
      actorType: "HUMAN",
      action:
        input.feedbackStatus === "FLAGGED_FOR_HR_REVIEW"
          ? "AI_HANDBOOK_QUERY_FLAGGED_FOR_HR"
          : "AI_HANDBOOK_QUERY_MARKED_HELPFUL",
      entityTable: "ai_handbook_queries",
      entityId: updated.ahqId,
      ouId: updated.ahqRequesterOuId,
      outcome: "ALLOWED",
      requestMeta,
      beforeJson: {
        ahq_feedback_status: locked.ahq_feedback_status,
      },
      afterJson: {
        ahq_feedback_status: updated.ahqFeedbackStatus,
        ahq_feedback_note: updated.ahqFeedbackNote,
        summary: scrubPiiAndStatutoryIds(
          `Recorded ${updated.ahqFeedbackStatus} feedback on handbook query.`
        ),
      },
    });

    const unitRows = await tx
      .select({ ouId: orgUnits.ouId, ouName: orgUnits.ouName })
      .from(orgUnits)
      .where(eq(orgUnits.ouOrgId, orgId));
    const ouNameById = new Map(unitRows.map((u) => [u.ouId, u.ouName]));

    const userIds = Array.from(
      new Set([updated.ahqRequestedByUsrId, ctx.user.id])
    );
    const userRows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    const userNames = new Map(userRows.map((u) => [u.id, u.name]));

    return mapHandbookQueryRowToDto(updated, ouNameById, userNames);
  });

  return {
    ok: true,
    query: updatedDto,
    message:
      input.feedbackStatus === "FLAGGED_FOR_HR_REVIEW"
        ? "Flagged this answer for HR policy review."
        : "Thank you — marked this policy answer as helpful.",
  };
}
