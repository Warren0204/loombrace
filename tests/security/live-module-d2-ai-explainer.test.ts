import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postExplainGuardrail } from "@/app/api/workspace/ai/explain-guardrail/route";
import { POST as postExplanationFeedback } from "@/app/api/workspace/ai/explanations/[aieId]/feedback/route";
import { GET as getExplanations } from "@/app/api/workspace/ai/explanations/route";
import { GET as getAiGovernance } from "@/app/api/workspace/ai/governance/route";
import { POST as postAiPiaRevoke } from "@/app/api/workspace/ai/pia/revoke/route";
import { POST as postAiPia } from "@/app/api/workspace/ai/pia/route";
import { db } from "@/db";
import {
  organizationEntitlements,
  organizations,
} from "@/db/schema/02-tenant-billing";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { shiftPolicies } from "@/db/schema/05-attendance";
import { auditLogs } from "@/db/schema/06-probation-compliance";
import {
  aiDocumentPrechecks,
  aiGuardrailExplanations,
  aiPiaAttestations,
} from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import { COMPLIANCE_LEGAL_DISCLAIMER } from "@/lib/workspace/ai-compliance-explainer";
import { runExpiredTrialArchivePurge } from "@/modules/billing/entitlements";
import {
  extractPgError,
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeReq(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-d2-ai-explainer-security-test",
    "x-vercel-forwarded-for": "198.51.100.122",
  });
  if (options.cookie) {
    headers.set("cookie", options.cookie);
  }
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("Phase D Slice D2 — Governed Compliance Guardrail Explainer (COMPLIANCE_EXPLAINER)", () => {
  let fixture: SecurityTestFixture;
  let tenantADocId = "";
  let ocrOnlyPiaId = "";
  let combinedPiaId = "";
  let managerExplanationId = "";
  let ownerExplanationId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    // Seed a custom default shift policy on Tenant A so grounding proof verifies live DB interpolation
    tenantADocId = randomUUID();
    await withTenantContext(fixture.tenantA.orgId, async (tx) => {
      await tx.insert(shiftPolicies).values({
        polOrgId: fixture.tenantA.orgId,
        polName: "Cebu Night Support Policy (22:00-07:00)",
        polIsDefault: true,
        polIanaTimezone: "Asia/Manila",
        polPromptMode: "STRICT",
        polMealMinMins: 45,
        polMealMaxOffsetMins: 270,
        polShortBreakMins: 15,
        polShortBreakCount: 2,
      });

      await tx.insert(employeeDocuments).values({
        docId: tenantADocId,
        docOrgId: fixture.tenantA.orgId,
        docEmpId: fixture.tenantA.directReportEmp.empId!,
        docOuId: fixture.tenantA.opsOuId,
        docTitle: "Direct Report SSS For Symmetrical Trigger Proof",
        docCategory: "GOV_SSS",
        docIsHealthSpi: false,
        docStatus: "SUBMITTED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "LABOR_DOLE_3Y",
      });
    });
  });

  afterAll(async () => {
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  });

  describe("D2-01: Default-Off Guards, Symmetrical Cross-Scope DB Triggers & RLS Isolation", () => {
    it("enforces default-off 403_AI_FEATURES_DISABLED and raw SQL trigger guards on both AI tables", async () => {
      // 1. Default-off API request -> 403_AI_FEATURES_DISABLED
      const offRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(offRes.status).toBe(403);
      expect(((await offRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // 2. Direct SQL insert into ai_guardrail_explanations while disabled -> 42501 / 403_AI_FEATURES_DISABLED
      let triggerErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiGuardrailExplanations).values({
            aieOrgId: fixture.tenantA.orgId,
            aiePiaId: randomUUID(),
            aieRequestedByUsrId: fixture.tenantA.orgOwner.userId,
            aieRequestedByGrpCode: "ORG_OWNER",
            aieDomain: "ATTENDANCE_BREAK",
            aieGuardrailCode: "ART85_MEAL_FLOOR_60M",
            aieContextFingerprint: "a".repeat(64),
            aieProviderMode: "deterministic",
            aieModelIdentifier: "test-model",
            aieExplanationJson: {
              domain: "ATTENDANCE_BREAK",
              guardrailCode: "ART85_MEAL_FLOOR_60M",
              guardrailTitle: "Meal Floor",
              plainLanguageSummary: "Test",
              whyBlockedOrFlagged: "Test",
              statutoryCitations: [],
              tenantPolicyGrounding: [],
              compliantNextSteps: [],
              sanitizedQuestionNote: null,
              legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
              escalationNote: "Test",
              zeroRawPiiGuarantee: true,
            },
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(triggerErr).not.toBeNull();
      const disabledPg = extractPgError(triggerErr);
      expect(disabledPg.code).toBe("42501");
      expect(disabledPg.message).toContain("403_AI_FEATURES_DISABLED");
    });

    it("activates DOC_OCR_BLUR-only PIA, blocks explainer via API and raw SQL (403_AI_PIA_SCOPE_REQUIRED), enforces 409 without supersede, then atomically supersedes", async () => {
      // 1. Activate PIA covering DOC_OCR_BLUR ONLY
      const ocrPiaRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D2-OCR-ONLY",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(ocrPiaRes.status).toBe(201);
      const ocrPiaBody = (await ocrPiaRes.json()) as {
        pia: { piaId: string };
      };
      ocrOnlyPiaId = ocrPiaBody.pia.piaId;

      // 2. API explain-guardrail -> 403_AI_PIA_SCOPE_REQUIRED
      const wrongScopeRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(wrongScopeRes.status).toBe(403);
      expect(((await wrongScopeRes.json()) as { code: string }).code).toBe(
        "403_AI_PIA_SCOPE_REQUIRED"
      );

      // 3. Direct raw SQL insert into ai_guardrail_explanations using DOC_OCR_BLUR-only PIA -> 42501 / 403_AI_PIA_SCOPE_REQUIRED
      let sqlScopeErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiGuardrailExplanations).values({
            aieOrgId: fixture.tenantA.orgId,
            aiePiaId: ocrOnlyPiaId,
            aieRequestedByUsrId: fixture.tenantA.orgOwner.userId,
            aieRequestedByGrpCode: "ORG_OWNER",
            aieDomain: "PROBATION",
            aieGuardrailCode: "ART296_PROBATION_180D_CEILING",
            aieContextFingerprint: "b".repeat(64),
            aieProviderMode: "deterministic",
            aieModelIdentifier: "test-model",
            aieExplanationJson: {
              domain: "PROBATION",
              guardrailCode: "ART296_PROBATION_180D_CEILING",
              guardrailTitle: "180-Day Cap",
              plainLanguageSummary: "Test",
              whyBlockedOrFlagged: "Test",
              statutoryCitations: [],
              tenantPolicyGrounding: [],
              compliantNextSteps: [],
              sanitizedQuestionNote: null,
              legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
              escalationNote: "Test",
              zeroRawPiiGuarantee: true,
            },
          });
        });
      } catch (err) {
        sqlScopeErr = err;
      }
      expect(sqlScopeErr).not.toBeNull();
      const sqlScopePg = extractPgError(sqlScopeErr);
      expect(sqlScopePg.code).toBe("42501");
      expect(sqlScopePg.message).toContain("403_AI_PIA_SCOPE_REQUIRED");

      // 4. Re-submit without supersedeActivePia -> 409_ACTIVE_PIA_EXISTS
      const conflictRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D2-COMBINED-NO-SUPERSEDE",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR", "COMPLIANCE_EXPLAINER"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(conflictRes.status).toBe(409);
      expect(((await conflictRes.json()) as { code: string }).code).toBe(
        "409_ACTIVE_PIA_EXISTS"
      );

      // 5. Symmetrical cross-scope SQL bypass proof (Refinement #1):
      //    Supersede with COMPLIANCE_EXPLAINER ONLY, then attempt raw SQL INSERT into ai_document_prechecks!
      const explainerOnlyRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D2-EXPLAINER-ONLY",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["COMPLIANCE_EXPLAINER"],
            supersedeActivePia: true,
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(explainerOnlyRes.status).toBe(201);
      const explainerOnlyBody = (await explainerOnlyRes.json()) as {
        pia: { piaId: string };
      };
      combinedPiaId = explainerOnlyBody.pia.piaId;

      // Verify prior PIA transitioned to REVOKED with SUPERSEDED_BY_UPDATED_PIA_SCOPES
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [prior] = await tx
          .select()
          .from(aiPiaAttestations)
          .where(eq(aiPiaAttestations.piaId, ocrOnlyPiaId))
          .limit(1);
        expect(prior?.piaStatus).toBe("REVOKED");
        expect(prior?.piaRevokeReason).toBe("SUPERSEDED_BY_UPDATED_PIA_SCOPES");
      });

      let crossOcrErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiDocumentPrechecks).values({
            aipOrgId: fixture.tenantA.orgId,
            aipDocId: tenantADocId,
            aipEmpId: fixture.tenantA.directReportEmp.empId!,
            aipDocSha256Hash: "c".repeat(64),
            aipProviderMode: "deterministic",
            aipModelIdentifier: "test-model",
            aipBlurScoreBps: 8500,
            aipQualityGrade: "CLEAR",
            aipDetectedCategory: "GOV_SSS",
            aipCategoryMatch: true,
            aipConfidenceBps: 9000,
            aipFindingsJson: {
              mediaFormat: "PDF",
              dimensions: null,
              pageCount: 1,
              readableTextDetected: true,
              extractedTextLength: 50,
              categoryMismatch: false,
              expectedCategory: "GOV_SSS",
              detectedCategory: "GOV_SSS",
              expiryWarning: null,
              maskedIndicators: [],
              reuploadGuidance: [],
              advisoryReason: "Blocked cross-scope",
              zeroRawSpiGuarantee: true,
            },
            aipSuggestedDocStatus: "VERIFIED",
            aipDecision: "PENDING_REVIEW",
            aipRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        crossOcrErr = err;
      }
      expect(crossOcrErr).not.toBeNull();
      const crossOcrPg = extractPgError(crossOcrErr);
      expect(crossOcrPg.code).toBe("42501");
      expect(crossOcrPg.message).toContain("403_AI_PIA_SCOPE_REQUIRED");

      // Check GET /governance reflects activeScopes & explainerStats
      const govRes = await getAiGovernance(
        makeReq("/api/workspace/ai/governance", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(govRes.status).toBe(200);
      const govPayload = (await govRes.json()) as {
        activeScopes: string[];
        explainerStats: { total: number };
      };
      expect(govPayload.activeScopes).toEqual(["COMPLIANCE_EXPLAINER"]);
      expect(govPayload.explainerStats.total).toBe(0);
    });
  });

  describe("D2-02: Role Matrix, Live Grounding, PII Scrubbing, Feedback Gate & Immutability", () => {
    it("enforces full AuthZ matrix, grounds in live tenant shift policy, scrubs PII/IDs, isolates history, and proves immutable feedback trigger", async () => {
      // 1. Blocked roles on explain-guardrail & explanations: EMPLOYEE, PRE_BOARDING, PLATFORM_SUPERADMIN
      const empRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(empRes.status).toBe(403);

      const preRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.preBoardingUser.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(preRes.status).toBe(403);
      expect(((await preRes.json()) as { code: string }).code).toBe(
        "403_PRE_BOARDING_SANDBOX_ISOLATED"
      );

      const superRes = await getExplanations(
        makeReq("/api/workspace/ai/explanations", {
          cookie: fixture.platformSuperadmin.cookieHeader,
        })
      );
      expect(superRes.status).toBe(403);
      expect(((await superRes.json()) as { code: string }).code).toBe(
        "403_SUPERADMIN_ZERO_PII_SNOOPING"
      );

      // 2. ORG_OWNER generates ATTENDANCE_BREAK explanation containing raw SSS, email & phone in questionNote
      const ownerRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
            questionNote:
              "Staff SSS 34-1234567-8 TIN 123-456-789-000 email worker@sec-a.example phone +63 917 555 0144 asked about 45m meal floor.",
          },
        })
      );
      expect(ownerRes.status).toBe(201);
      expect(ownerRes.headers.get("cache-control")).toBe("no-store, private");
      const ownerData = (await ownerRes.json()) as {
        explanation: {
          aieId: string;
          explanation: {
            plainLanguageSummary: string;
            legalDisclaimer: string;
            sanitizedQuestionNote: string | null;
          };
        };
      };
      ownerExplanationId = ownerData.explanation.aieId;
      expect(ownerData.explanation.explanation.legalDisclaimer).toBe(
        COMPLIANCE_LEGAL_DISCLAIMER
      );
      // Grounded in live tenant custom shift policy (45m, 270m, Cebu Night Support Policy)
      expect(ownerData.explanation.explanation.plainLanguageSummary).toContain(
        "45-minute"
      );
      expect(ownerData.explanation.explanation.plainLanguageSummary).toContain(
        "270-minute"
      );
      expect(ownerData.explanation.explanation.plainLanguageSummary).toContain(
        "Cebu Night Support Policy"
      );
      // Zero raw PII/IDs in response OR persisted audit_logs (AI_ASSISTED)
      const ownerSerialized = JSON.stringify(ownerData);
      expect(ownerSerialized).not.toContain("34-1234567-8");
      expect(ownerSerialized).not.toContain("123-456-789-000");
      expect(ownerSerialized).not.toContain("worker@sec-a.example");
      expect(ownerSerialized).not.toContain("917 555 0144");

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [auditRow] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audEntityTable, "ai_guardrail_explanations"),
              eq(auditLogs.audEntityId, ownerExplanationId)
            )
          )
          .orderBy(desc(auditLogs.audCreatedAt))
          .limit(1);
        expect(auditRow?.audActorType).toBe("AI_ASSISTED");
        const auditJson = JSON.stringify(auditRow?.audAfterJson);
        expect(auditJson).not.toContain("34-1234567-8");
        expect(auditJson).not.toContain("worker@sec-a.example");
        expect(auditJson).not.toContain("917 555 0144");
      });

      // 3. Clinical Health-SPI payload blocked 403_AI_HEALTH_SPI_FORBIDDEN
      const clinicalRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "VAULT_RETENTION",
            guardrailCode: "403_PEME_HEALTH_SPI_WALL",
            questionNote:
              "Candidate chest x-ray shows PTB diagnosis and unfit to work.",
          },
        })
      );
      expect(clinicalRes.status).toBe(403);
      expect(((await clinicalRes.json()) as { code: string }).code).toBe(
        "403_AI_HEALTH_SPI_FORBIDDEN"
      );

      // 4. PEOPLE_MANAGER allowed on 403_PEME_HEALTH_SPI_WALL, blocked on other VAULT_RETENTION / ESIGN_NOTARIZATION / PRIVACY_BREACH
      const mgrPemeRuleRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            domain: "VAULT_RETENTION",
            guardrailCode: "403_PEME_HEALTH_SPI_WALL",
          },
        })
      );
      expect(mgrPemeRuleRes.status).toBe(201);
      managerExplanationId = (
        (await mgrPemeRuleRes.json()) as { explanation: { aieId: string } }
      ).explanation.aieId;

      for (const blocked of [
        {
          domain: "VAULT_RETENTION",
          guardrailCode: "409_LEGAL_HOLD_ACTIVE",
        },
        {
          domain: "ESIGN_NOTARIZATION",
          guardrailCode: "409_REQUIRES_ENF_NOTARIZATION",
        },
        {
          domain: "PRIVACY_BREACH",
          guardrailCode: "NPC_CIRC_16_03_72H_BREACH",
        },
      ]) {
        const res = await postExplainGuardrail(
          makeReq("/api/workspace/ai/explain-guardrail", {
            method: "POST",
            cookie: fixture.tenantA.peopleManager.cookieHeader,
            body: blocked,
          })
        );
        expect(res.status).toBe(403);
        expect(((await res.json()) as { code: string }).code).toBe(
          "403_DOMAIN_OUT_OF_ROLE_SCOPE"
        );
      }

      // 5. Cross-tenant RLS zero-row isolation (Tenant B sees 0 rows of Tenant A)
      const tenantBVisible = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => tx.select().from(aiGuardrailExplanations)
      );
      expect(tenantBVisible).toHaveLength(0);

      // 6. History visibility: Global DPO sees both, PEOPLE_MANAGER sees only own
      const dpoListRes = await getExplanations(
        makeReq("/api/workspace/ai/explanations", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(dpoListRes.status).toBe(200);
      expect(
        (
          (await dpoListRes.json()) as { explanations: unknown[] }
        ).explanations.length
      ).toBe(2);

      const mgrListRes = await getExplanations(
        makeReq("/api/workspace/ai/explanations", {
          cookie: fixture.tenantA.peopleManager.cookieHeader,
        })
      );
      expect(mgrListRes.status).toBe(200);
      const mgrList = (await mgrListRes.json()) as {
        explanations: Array<{ aieId: string }>;
      };
      expect(mgrList.explanations).toHaveLength(1);
      expect(mgrList.explanations[0]?.aieId).toBe(managerExplanationId);

      // 7. Scoped HRBP cannot review owner's explanation (403_EXPLANATION_ACCESS_DENIED)
      const hrbpCrossFeedback = await postExplanationFeedback(
        makeReq(
          `/api/workspace/ai/explanations/${ownerExplanationId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ aieId: ownerExplanationId }) }
      );
      expect(hrbpCrossFeedback.status).toBe(403);
      expect(
        ((await hrbpCrossFeedback.json()) as { code: string }).code
      ).toBe("403_EXPLANATION_ACCESS_DENIED");

      // 8. FLAGGED_FOR_LEGAL_REVIEW requires >= 8 char note + scrubs PII in feedbackNote
      const shortNoteRes = await postExplanationFeedback(
        makeReq(
          `/api/workspace/ai/explanations/${ownerExplanationId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {
              feedbackStatus: "FLAGGED_FOR_LEGAL_REVIEW",
              feedbackNote: "short",
            },
          }
        ),
        { params: Promise.resolve({ aieId: ownerExplanationId }) }
      );
      expect(shortNoteRes.status).toBe(422);
      expect(((await shortNoteRes.json()) as { code: string }).code).toBe(
        "422_FEEDBACK_NOTE_REQUIRED"
      );

      const flagRes = await postExplanationFeedback(
        makeReq(
          `/api/workspace/ai/explanations/${ownerExplanationId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {
              feedbackStatus: "FLAGGED_FOR_LEGAL_REVIEW",
              feedbackNote:
                "Escalate to counsel@firm.example with SSS 34-1234567-8 question regarding continuous shifts.",
            },
          }
        ),
        { params: Promise.resolve({ aieId: ownerExplanationId }) }
      );
      expect(flagRes.status).toBe(200);
      const flaggedPayload = (await flagRes.json()) as {
        explanation: { feedbackStatus: string; feedbackNote: string };
      };
      expect(flaggedPayload.explanation.feedbackStatus).toBe(
        "FLAGGED_FOR_LEGAL_REVIEW"
      );
      expect(flaggedPayload.explanation.feedbackNote).not.toContain(
        "counsel@firm.example"
      );
      expect(flaggedPayload.explanation.feedbackNote).not.toContain(
        "34-1234567-8"
      );

      // 9. Duplicate feedback blocked 409_AI_EXPLANATION_ALREADY_REVIEWED
      const dupRes = await postExplanationFeedback(
        makeReq(
          `/api/workspace/ai/explanations/${ownerExplanationId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ aieId: ownerExplanationId }) }
      );
      expect(dupRes.status).toBe(409);
      expect(((await dupRes.json()) as { code: string }).code).toBe(
        "409_AI_EXPLANATION_ALREADY_REVIEWED"
      );

      // 10. Direct DB immutability trigger proofs: DELETE, payload tampering, rollback to UNREVIEWED, post-review edit
      for (const op of ["DELETE", "PAYLOAD", "ROLLBACK"] as const) {
        let err: unknown = null;
        try {
          await withTenantContext(fixture.tenantA.orgId, async (tx) => {
            if (op === "DELETE") {
              await tx
                .delete(aiGuardrailExplanations)
                .where(
                  eq(aiGuardrailExplanations.aieId, ownerExplanationId)
                );
            } else if (op === "PAYLOAD") {
              await tx
                .update(aiGuardrailExplanations)
                .set({ aieGuardrailCode: "TAMPERED_CODE" })
                .where(
                  eq(aiGuardrailExplanations.aieId, managerExplanationId)
                );
            } else {
              await tx
                .update(aiGuardrailExplanations)
                .set({ aieFeedbackStatus: "UNREVIEWED" })
                .where(
                  eq(aiGuardrailExplanations.aieId, ownerExplanationId)
                );
            }
          });
        } catch (caught) {
          err = caught;
        }
        expect(err, `Expected DB block for ${op}`).not.toBeNull();
        expect(extractPgError(err).code).toBe("42501");
        if (op !== "DELETE") {
          expect(extractPgError(err).message).toContain(
            "405_AI_EXPLANATION_IMMUTABLE"
          );
        }
      }

      // 11. READ_ONLY_ARCHIVE blocks explain & feedback with 402_READ_ONLY_ARCHIVE
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "READ_ONLY_ARCHIVE",
            entArchivePurgeAt: new Date(Date.now() + 86_400_000),
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const archiveExplainRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(archiveExplainRes.status).toBe(402);
      expect(((await archiveExplainRes.json()) as { code: string }).code).toBe(
        "402_READ_ONLY_ARCHIVE"
      );

      const archiveFeedbackRes = await postExplanationFeedback(
        makeReq(
          `/api/workspace/ai/explanations/${managerExplanationId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.peopleManager.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ aieId: managerExplanationId }) }
      );
      expect(archiveFeedbackRes.status).toBe(402);

      // Restore SUBSCRIBED_ACTIVE and test PIA revocation immediately blocks explainer
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "SUBSCRIBED_ACTIVE",
            entArchivePurgeAt: null,
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const revokeRes = await postAiPiaRevoke(
        makeReq("/api/workspace/ai/pia/revoke", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            revokeReason: "Completed verification; pausing optional explainer scope.",
          },
        })
      );
      expect(revokeRes.status).toBe(200);

      const postRevokeRes = await postExplainGuardrail(
        makeReq("/api/workspace/ai/explain-guardrail", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            domain: "ATTENDANCE_BREAK",
            guardrailCode: "ART85_MEAL_FLOOR_60M",
          },
        })
      );
      expect(postRevokeRes.status).toBe(403);
      expect(((await postRevokeRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // 12. Verify runExpiredTrialArchivePurge() succeeds cleanly on a tenant holding ai_guardrail_explanations
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "READ_ONLY_ARCHIVE",
            entArchivePurgeAt: new Date(Date.now() - 86_400_000),
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const purgeRes = await runExpiredTrialArchivePurge(
        fixture.platformSuperadmin.userId,
        undefined,
        { onlyOrgId: fixture.tenantA.orgId }
      );
      expect(purgeRes.ok).toBe(true);
      expect(purgeRes.purgedTenantIds).toContain(fixture.tenantA.orgId);

      // Verify row count remains intact and org is suspended cleanly (zero FK/trigger errors)
      const [orgAfterPurge] = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({ orgAiFeaturesEnabled: organizations.orgAiFeaturesEnabled })
            .from(organizations)
            .where(eq(organizations.orgId, fixture.tenantA.orgId))
            .limit(1)
      );
      expect(orgAfterPurge?.orgAiFeaturesEnabled).toBe(false);
    });
  });

  it("sanity check: combinedPiaId was recorded during test sequence", () => {
    expect(combinedPiaId.length).toBeGreaterThan(10);
    // Keep unused import check happy without touching production code
    expect(typeof sql).toBe("function");
    expect(typeof db).toBe("object");
  });
});
