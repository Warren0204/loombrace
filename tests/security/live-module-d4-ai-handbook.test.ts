import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getAiGovernance } from "@/app/api/workspace/ai/governance/route";
import { POST as postHandbookAsk } from "@/app/api/workspace/ai/handbook/ask/route";
import { POST as postArchiveHandbook } from "@/app/api/workspace/ai/handbook/documents/[ahdId]/archive/route";
import { POST as postPublishHandbook } from "@/app/api/workspace/ai/handbook/documents/[ahdId]/publish/route";
import { PATCH as patchHandbookDoc } from "@/app/api/workspace/ai/handbook/documents/[ahdId]/route";
import {
  GET as getHandbookDocs,
  POST as postHandbookDoc,
} from "@/app/api/workspace/ai/handbook/documents/route";
import { POST as postHandbookFeedback } from "@/app/api/workspace/ai/handbook/queries/[ahqId]/feedback/route";
import { GET as getHandbookQueries } from "@/app/api/workspace/ai/handbook/queries/route";
import { POST as postAiPia } from "@/app/api/workspace/ai/pia/route";
import { getSqlClient } from "@/db";
import { organizationEntitlements } from "@/db/schema/02-tenant-billing";
import { employees } from "@/db/schema/03-identity-org";
import { auditLogs } from "@/db/schema/06-probation-compliance";
import {
  aiHandbookChunks,
  aiHandbookDocuments,
  aiHandbookQueries,
} from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import { HANDBOOK_RAG_DISCLAIMER } from "@/lib/workspace/ai-handbook-rag";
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
    "user-agent": "loombrace-d4-ai-handbook-security-test",
    "x-vercel-forwarded-for": "198.51.100.144",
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

describe("Phase D Slice D4 — Policy-Grounded Employee Handbook RAG (HANDBOOK_RAG)", () => {
  let fixture: SecurityTestFixture;
  let orgWideDocId = "";
  let managersOnlyDocId = "";
  let hrOnlyDocId = "";
  let opsOnlyDocId = "";
  let draftOnlyDocId = "";
  let archivedDocId = "";
  let empGroundedQueryId = "";
  let piaWithoutRagId = "";

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
  });

  afterAll(async () => {
    if (fixture) {
      await teardownSecurityTestFixture(fixture);
    }
  });

  describe("D4-01: Default-Off Guards, Privileges, RLS & SQL Triggers", () => {
    it("enforces least-privilege grants (no DELETE on 7 AI tables, no UPDATE on chunks) and nil-UUID default-deny", async () => {
      const rawSql = getSqlClient();
      const appendOnlyPrivs = await rawSql`
        SELECT
          has_table_privilege('loombrace_app', 'public.ai_handbook_chunks', 'SELECT') AS can_select,
          has_table_privilege('loombrace_app', 'public.ai_handbook_chunks', 'INSERT') AS can_insert,
          has_table_privilege('loombrace_app', 'public.ai_handbook_chunks', 'UPDATE') AS can_update,
          has_table_privilege('loombrace_app', 'public.ai_handbook_chunks', 'DELETE') AS can_delete
      `;
      expect(appendOnlyPrivs[0]).toMatchObject({
        can_select: true,
        can_insert: true,
        can_update: false,
        can_delete: false,
      });

      for (const tbl of [
        "public.ai_pia_attestations",
        "public.ai_document_prechecks",
        "public.ai_guardrail_explanations",
        "public.ai_anomaly_digests",
        "public.ai_handbook_documents",
        "public.ai_handbook_queries",
      ]) {
        const rows = await rawSql`
          SELECT has_table_privilege('loombrace_app', ${tbl}, 'DELETE') AS can_delete
        `;
        expect(rows[0]?.can_delete).toBe(false);
      }

      // Nil-UUID default-deny RLS probe
      await rawSql.begin(async (tx) => {
        await tx.unsafe("SET LOCAL ROLE loombrace_app");
        await tx`SELECT set_config('app.bypass_rls', 'off', true)`;
        await tx`SELECT set_config('app.organization_id', '00000000-0000-0000-0000-000000000000', true)`;
        const [cnt] = await tx`
          SELECT
            (SELECT count(*)::int FROM public.ai_handbook_documents) +
            (SELECT count(*)::int FROM public.ai_handbook_chunks) +
            (SELECT count(*)::int FROM public.ai_handbook_queries) AS total
        `;
        expect(Number(cnt?.total ?? -1)).toBe(0);
      });
    });

    it("blocks /ask when AI disabled or active PIA lacks HANDBOOK_RAG, then atomically supersedes", async () => {
      const offRes = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { question: "What is our leave policy?" },
        })
      );
      expect(offRes.status).toBe(403);
      expect(((await offRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // Record PIA covering ONLY DOC_OCR_BLUR
      const piaRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D4-NO-RAG",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(piaRes.status).toBe(201);
      piaWithoutRagId = ((await piaRes.json()) as { pia: { piaId: string } }).pia
        .piaId;

      const scopeBlockedRes = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { question: "What is our leave policy?" },
        })
      );
      expect(scopeBlockedRes.status).toBe(403);
      expect(((await scopeBlockedRes.json()) as { code: string }).code).toBe(
        "403_AI_PIA_SCOPE_REQUIRED"
      );

      // Trigger also blocks direct SQL insert referencing PIA without HANDBOOK_RAG
      let triggerErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiHandbookQueries).values({
            ahqOrgId: fixture.tenantA.orgId,
            ahqPiaId: piaWithoutRagId,
            ahqRequestedByUsrId: fixture.tenantA.orgOwner.userId,
            ahqRequesterRoleSnapshot: "ORG_OWNER",
            ahqQuestionText: "Bypass test",
            ahqQuestionFingerprint: "a".repeat(64),
            ahqProviderMode: "deterministic",
            ahqModelIdentifier: "test",
            ahqGroundedCitationCount: 0,
            ahqAbstained: true,
            ahqResponseJson: {
              abstained: true,
              abstentionReason: "test",
              answerSummary: "test",
              groundedCitationCount: 0,
              citations: [],
              disclaimer: HANDBOOK_RAG_DISCLAIMER,
              sanitizedQuestion: "Bypass test",
              zeroHealthSpiGuarantee: true,
              zeroRawPiiGuarantee: true,
            },
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(extractPgError(triggerErr).message).toContain(
        "403_AI_PIA_SCOPE_REQUIRED"
      );

      // Supersede active PIA to include HANDBOOK_RAG
      const supRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-D4-RAG-ACTIVE",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR", "HANDBOOK_RAG"],
            supersedeActivePia: true,
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(supRes.status).toBe(201);
    });
  });

  describe("D4-02: Authoring, Health-SPI Guard, Cross-OU Slug Hijack Guard & Immutability Triggers", () => {
    it("rejects Health-SPI drafts, blocks Scoped HRBP on org-wide/foreign OU, and verifies publish attestation & trigger chunk count lock", async () => {
      // Clinical Health-SPI draft rejected
      const spiDraftRes = await postHandbookDoc(
        makeReq("/api/workspace/ai/handbook/documents", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            slug: "bad-medical-doc",
            title: "Medical Findings Summary",
            category: "GENERAL_POLICY",
            versionLabel: "v1.0",
            audienceScope: "ALL_ACTIVE_STAFF",
            effectiveDate: "2026-01-01",
            sourceMarkdown:
              "## Clinical Notes\n\nChest x-ray showed PTB diagnosis and positive urinalysis results.",
          },
        })
      );
      expect(spiDraftRes.status).toBe(422);
      expect(((await spiDraftRes.json()) as { code: string }).code).toBe(
        "422_HANDBOOK_HEALTH_SPI_FORBIDDEN"
      );

      // Scoped HRBP (Ops) blocked on org-wide (ouId=null) & foreign OU (Finance)
      const hrbpOrgWideRes = await postHandbookDoc(
        makeReq("/api/workspace/ai/handbook/documents", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            slug: "hrbp-org-wide",
            title: "Attempted Org-Wide Policy",
            category: "GENERAL_POLICY",
            versionLabel: "v1.0",
            audienceScope: "ALL_ACTIVE_STAFF",
            effectiveDate: "2026-01-01",
            ouId: null,
            sourceMarkdown:
              "## Policy\n\nScoped HRBP should never create org-wide policies.",
          },
        })
      );
      expect(hrbpOrgWideRes.status).toBe(403);
      expect(((await hrbpOrgWideRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      const hrbpFinRes = await postHandbookDoc(
        makeReq("/api/workspace/ai/handbook/documents", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {
            slug: "hrbp-finance-policy",
            title: "Attempted Finance Policy",
            category: "GENERAL_POLICY",
            versionLabel: "v1.0",
            audienceScope: "ALL_ACTIVE_STAFF",
            effectiveDate: "2026-01-01",
            ouId: fixture.tenantA.finOuId,
            sourceMarkdown:
              "## Policy\n\nScoped Ops HRBP should never author Finance policies.",
          },
        })
      );
      expect(hrbpFinRes.status).toBe(403);
      expect(((await hrbpFinRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // Create & publish org-wide, managers-only, HR-only, Ops-OU addendum, plus draft & archived docs
      const makeDoc = async (payload: Record<string, unknown>, cookie: string) => {
        const res = await postHandbookDoc(
          makeReq("/api/workspace/ai/handbook/documents", {
            method: "POST",
            cookie,
            body: payload,
          })
        );
        expect(res.status).toBe(201);
        return ((await res.json()) as { document: { ahdId: string } }).document
          .ahdId;
      };

      orgWideDocId = await makeDoc(
        {
          slug: "org-wide-handbook",
          title: "Tenant A Staff Handbook",
          category: "EMPLOYEE_HANDBOOK",
          versionLabel: "v1.0",
          audienceScope: "ALL_ACTIVE_STAFF",
          effectiveDate: "2026-01-01",
          ouId: null,
          sourceMarkdown:
            "## Service Incentive Leave Policy\n\nEligible regular staff receive five paid Service Incentive Leave (SIL) days each year under Art. 95. Reach HR at hr@sec-a.example or SSS 34-9999999-1 for general inquiries.",
        },
        fixture.tenantA.orgOwner.cookieHeader
      );

      // Publish gate rejects unchecked confirmedNoPiiOrHealthSpi
      const unconfirmedPub = await postPublishHandbook(
        makeReq(`/api/workspace/ai/handbook/documents/${orgWideDocId}/publish`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { confirmedNoPiiOrHealthSpi: false },
        }),
        { params: Promise.resolve({ ahdId: orgWideDocId }) }
      );
      expect(unconfirmedPub.status).toBe(422);

      // Trigger blocks DRAFT -> DRAFT with non-null ahd_published_at
      let draftPubMetaErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiHandbookDocuments)
            .set({ ahdPublishedAt: new Date() })
            .where(eq(aiHandbookDocuments.ahdId, orgWideDocId));
        });
      } catch (err) {
        draftPubMetaErr = err;
      }
      expect(extractPgError(draftPubMetaErr).message).toContain(
        "405_AI_HANDBOOK_IMMUTABLE"
      );

      // Trigger blocks DRAFT -> PUBLISHED with mismatched chunk count
      let badChunkCountErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiHandbookDocuments)
            .set({
              ahdStatus: "PUBLISHED",
              ahdChunkCount: 99,
              ahdPublishedByUsrId: fixture.tenantA.orgOwner.userId,
              ahdPublishedAt: new Date(),
            })
            .where(eq(aiHandbookDocuments.ahdId, orgWideDocId));
        });
      } catch (err) {
        badChunkCountErr = err;
      }
      expect(extractPgError(badChunkCountErr).message).toContain(
        "405_AI_HANDBOOK_IMMUTABLE"
      );

      // Publish org-wide handbook legitimately
      const pubRes = await postPublishHandbook(
        makeReq(`/api/workspace/ai/handbook/documents/${orgWideDocId}/publish`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { confirmedNoPiiOrHealthSpi: true },
        }),
        { params: Promise.resolve({ ahdId: orgWideDocId }) }
      );
      expect(pubRes.status).toBe(200);

      // Published doc cannot be edited via PATCH
      const editPubRes = await patchHandbookDoc(
        makeReq(`/api/workspace/ai/handbook/documents/${orgWideDocId}`, {
          method: "PATCH",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { title: "Tampered Title" },
        }),
        { params: Promise.resolve({ ahdId: orgWideDocId }) }
      );
      expect(editPubRes.status).toBe(405);
      expect(((await editPubRes.json()) as { code: string }).code).toBe(
        "405_AI_HANDBOOK_IMMUTABLE"
      );

      // Chunks cannot be inserted into an already-PUBLISHED document
      let insertChunkOnPubErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiHandbookChunks).values({
            ahcOrgId: fixture.tenantA.orgId,
            ahcAhdId: orgWideDocId,
            ahcChunkIndex: 99,
            ahcSectionHeading: "Injected",
            ahcContentText: "Unauthorized chunk injection",
            ahcContentSha256: "b".repeat(64),
            ahcTokenCount: 3,
            ahcKeywordsJson: ["injected"],
          });
        });
      } catch (err) {
        insertChunkOnPubErr = err;
      }
      expect(extractPgError(insertChunkOnPubErr).message).toContain(
        "405_AI_HANDBOOK_IMMUTABLE"
      );

      // Refinement #1: Scoped HRBP cannot hijack/archive org-wide slug via publish or archive
      const hrbpArchiveOrgWide = await postArchiveHandbook(
        makeReq(`/api/workspace/ai/handbook/documents/${orgWideDocId}/archive`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ ahdId: orgWideDocId }) }
      );
      expect(hrbpArchiveOrgWide.status).toBe(403);
      expect(((await hrbpArchiveOrgWide.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      const hrbpHijackDraftId = await makeDoc(
        {
          slug: "org-wide-handbook",
          title: "Ops Slug Hijack Attempt",
          category: "EMPLOYEE_HANDBOOK",
          versionLabel: "v2.0",
          audienceScope: "ALL_ACTIVE_STAFF",
          effectiveDate: "2026-02-01",
          ouId: fixture.tenantA.opsOuId,
          sourceMarkdown:
            "## Hijack\n\nAttempting to hijack an org-wide handbook slug from Ops.",
        },
        fixture.tenantA.scopedHrbp.cookieHeader
      );

      const hrbpHijackPub = await postPublishHandbook(
        makeReq(
          `/api/workspace/ai/handbook/documents/${hrbpHijackDraftId}/publish`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { confirmedNoPiiOrHealthSpi: true },
          }
        ),
        { params: Promise.resolve({ ahdId: hrbpHijackDraftId }) }
      );
      expect(hrbpHijackPub.status).toBe(403);
      expect(((await hrbpHijackPub.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // Global Owner also blocked with 409_HANDBOOK_SLUG_CONFLICT on cross-OU slug collision
      const ownerConflictPub = await postPublishHandbook(
        makeReq(
          `/api/workspace/ai/handbook/documents/${hrbpHijackDraftId}/publish`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { confirmedNoPiiOrHealthSpi: true },
          }
        ),
        { params: Promise.resolve({ ahdId: hrbpHijackDraftId }) }
      );
      expect(ownerConflictPub.status).toBe(409);
      expect(((await ownerConflictPub.json()) as { code: string }).code).toBe(
        "409_HANDBOOK_SLUG_CONFLICT"
      );

      // Create & publish remaining audience/OU test documents
      managersOnlyDocId = await makeDoc(
        {
          slug: "manager-pip-guide",
          title: "Manager Escalation Playbook",
          category: "CODE_OF_CONDUCT",
          versionLabel: "v1.0",
          audienceScope: "MANAGERS_AND_HR",
          effectiveDate: "2026-01-01",
          ouId: null,
          sourceMarkdown:
            "## Manager Calibration Rubric\n\nSupervisors use the secretmanagerword rubric for quarterly calibration reviews.",
        },
        fixture.tenantA.orgOwner.cookieHeader
      );
      await postPublishHandbook(
        makeReq(
          `/api/workspace/ai/handbook/documents/${managersOnlyDocId}/publish`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { confirmedNoPiiOrHealthSpi: true },
          }
        ),
        { params: Promise.resolve({ ahdId: managersOnlyDocId }) }
      );

      hrOnlyDocId = await makeDoc(
        {
          slug: "hr-litigation-matrix",
          title: "HR Confidential Settlement Matrix",
          category: "GENERAL_POLICY",
          versionLabel: "v1.0",
          audienceScope: "HR_ONLY",
          effectiveDate: "2026-01-01",
          ouId: null,
          sourceMarkdown:
            "## Executive Severance Matrix\n\nConfidential secrethronlytoken settlement guidance restricted exclusively to HR administrators.",
        },
        fixture.tenantA.orgOwner.cookieHeader
      );
      await postPublishHandbook(
        makeReq(`/api/workspace/ai/handbook/documents/${hrOnlyDocId}/publish`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { confirmedNoPiiOrHealthSpi: true },
        }),
        { params: Promise.resolve({ ahdId: hrOnlyDocId }) }
      );

      opsOnlyDocId = await makeDoc(
        {
          slug: "ops-floor-addendum",
          title: "Operations Floor Addendum",
          category: "ATTENDANCE_BREAKS",
          versionLabel: "v1.0",
          audienceScope: "ALL_ACTIVE_STAFF",
          effectiveDate: "2026-01-01",
          ouId: fixture.tenantA.opsOuId,
          sourceMarkdown:
            "## Operations Locker Rule\n\nOperations floor associates follow the opslockerbeta locker key exchange protocol before every shift.",
        },
        fixture.tenantA.scopedHrbp.cookieHeader
      );
      await postPublishHandbook(
        makeReq(`/api/workspace/ai/handbook/documents/${opsOnlyDocId}/publish`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { confirmedNoPiiOrHealthSpi: true },
        }),
        { params: Promise.resolve({ ahdId: opsOnlyDocId }) }
      );

      draftOnlyDocId = await makeDoc(
        {
          slug: "draft-bonus-policy",
          title: "Unpublished Draft Bonus Policy",
          category: "COMPENSATION_BENEFITS",
          versionLabel: "v0.1",
          audienceScope: "ALL_ACTIVE_STAFF",
          effectiveDate: "2026-05-01",
          ouId: null,
          sourceMarkdown:
            "## Draft Bonus\n\nContains draftbonuszulu token that must never be cited while DRAFT.",
        },
        fixture.tenantA.orgOwner.cookieHeader
      );

      archivedDocId = await makeDoc(
        {
          slug: "retired-travel-policy",
          title: "Retired Travel Policy",
          category: "GENERAL_POLICY",
          versionLabel: "v0.9",
          audienceScope: "ALL_ACTIVE_STAFF",
          effectiveDate: "2025-01-01",
          ouId: null,
          sourceMarkdown:
            "## Retired Per Diem\n\nContains archivedperdiemomega token that must never be cited after archiving.",
        },
        fixture.tenantA.orgOwner.cookieHeader
      );
      await postPublishHandbook(
        makeReq(
          `/api/workspace/ai/handbook/documents/${archivedDocId}/publish`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { confirmedNoPiiOrHealthSpi: true },
          }
        ),
        { params: Promise.resolve({ ahdId: archivedDocId }) }
      );
      await postArchiveHandbook(
        makeReq(
          `/api/workspace/ai/handbook/documents/${archivedDocId}/archive`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ ahdId: archivedDocId }) }
      );
    });
  });

  describe("D4-03: RBAC & OU Pre-Filtering, Metadata Redaction, Abstention & Feedback BOLA", () => {
    it("omits raw sourceMarkdown for non-HR readers and strictly enforces audience & OU isolation", async () => {
      // EMPLOYEE gets metadata only (no sourceMarkdown) and only ALL_ACTIVE_STAFF
      const empDocsRes = await getHandbookDocs(
        makeReq("/api/workspace/ai/handbook/documents", {
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
        })
      );
      expect(empDocsRes.status).toBe(200);
      expect(empDocsRes.headers.get("cache-control")).toContain("no-store");
      const empDocsJson = (await empDocsRes.json()) as {
        documents: Array<{
          ahdId: string;
          audienceScope: string;
          sourceMarkdown?: string;
        }>;
      };
      expect(
        empDocsJson.documents.every((d) => d.sourceMarkdown === undefined)
      ).toBe(true);
      expect(
        empDocsJson.documents.every(
          (d) => d.audienceScope === "ALL_ACTIVE_STAFF"
        )
      ).toBe(true);

      // EMPLOYEE cannot cite MANAGERS_AND_HR, HR_ONLY, DRAFT, or ARCHIVED
      for (const secretQuestion of [
        "Explain the secretmanagerword calibration rubric",
        "Explain the secrethronlytoken settlement guidance",
        "Explain the draftbonuszulu bonus",
        "Explain the archivedperdiemomega travel per diem",
      ]) {
        const res = await postHandbookAsk(
          makeReq("/api/workspace/ai/handbook/ask", {
            method: "POST",
            cookie: fixture.tenantA.directReportEmp.cookieHeader,
            body: { question: secretQuestion },
          })
        );
        expect(res.status).toBe(201);
        const body = (await res.json()) as {
          query: { abstained: boolean; groundedCitationCount: number };
        };
        expect(body.query.abstained).toBe(true);
        expect(body.query.groundedCitationCount).toBe(0);
      }

      // PEOPLE_MANAGER cites MANAGERS_AND_HR but NEVER HR_ONLY
      const mgrHit = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            question: "What is the secretmanagerword calibration rubric?",
          },
        })
      );
      expect(mgrHit.status).toBe(201);
      expect(
        ((await mgrHit.json()) as { query: { abstained: boolean } }).query
          .abstained
      ).toBe(false);

      const mgrMissHr = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {
            question: "What is the secrethronlytoken settlement matrix?",
          },
        })
      );
      expect(mgrMissHr.status).toBe(201);
      expect(
        ((await mgrMissHr.json()) as { query: { abstained: boolean } }).query
          .abstained
      ).toBe(true);

      // Finance employee cannot cite Operations-OU addendum
      const finMissOps = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.financeEmp.cookieHeader,
          body: {
            question: "Explain the opslockerbeta locker key exchange protocol",
          },
        })
      );
      expect(finMissOps.status).toBe(201);
      expect(
        ((await finMissOps.json()) as { query: { abstained: boolean } }).query
          .abstained
      ).toBe(true);

      // Ops employee CAN cite Operations-OU addendum and gets grounded citations for SIL
      const opsHit = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            question: "Explain the opslockerbeta locker key exchange protocol",
          },
        })
      );
      expect(opsHit.status).toBe(201);
      const opsHitJson = (await opsHit.json()) as {
        query: { ahqId: string; abstained: boolean; groundedCitationCount: number };
      };
      expect(opsHitJson.query.abstained).toBe(false);
      expect(opsHitJson.query.groundedCitationCount).toBeGreaterThanOrEqual(1);
      empGroundedQueryId = opsHitJson.query.ahqId;

      // PRE_BOARDING and PLATFORM_SUPERADMIN hard-blocked 403
      for (const cookie of [
        fixture.tenantA.preBoardingUser.cookieHeader,
        fixture.platformSuperadmin.cookieHeader,
      ]) {
        const blocked = await postHandbookAsk(
          makeReq("/api/workspace/ai/handbook/ask", {
            method: "POST",
            cookie,
            body: { question: "What is our leave policy?" },
          })
        );
        expect(blocked.status).toBe(403);
      }

      // Clinical Health-SPI query rejected 422_AI_HEALTH_SPI_QUERY_FORBIDDEN
      const spiAsk = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            question: "Explain this employee's chest x-ray and PTB diagnosis",
          },
        })
      );
      expect(spiAsk.status).toBe(422);
      expect(((await spiAsk.json()) as { code: string }).code).toBe(
        "422_AI_HEALTH_SPI_QUERY_FORBIDDEN"
      );
    });

    it("enforces owner-without-employee safety, feedback BOLA/AAL2, immutability, READ_ONLY_ARCHIVE 402, and audit logs", async () => {
      // Detach Tenant B soleOwner? No — detach Tenant A? Better: insert a temporary query
      // via Tenant A owner with empId temporarily nulled inside a transaction test, or check API:
      // Ensure feedback BOLA blocks peer employee, Scoped HRBP, and un-MFA Global Admin
      const peerFb = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.sameOuPeerEmp.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(peerFb.status).toBe(403);

      const hrbpFb = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(hrbpFb.status).toBe(403);

      const unMfaFb = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(unMfaFb.status).toBe(403);

      // AAL2 Global Admin CAN flag with >= 8 char note
      const flagRes = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {
              feedbackStatus: "FLAGGED_FOR_HR_REVIEW",
              feedbackNote: "Please confirm updated locker exchange schedule.",
            },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(flagRes.status).toBe(200);

      // Repeat feedback returns 409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED
      const repeatFb = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(repeatFb.status).toBe(409);
      expect(((await repeatFb.json()) as { code: string }).code).toBe(
        "409_AI_HANDBOOK_QUERY_ALREADY_REVIEWED"
      );

      // Direct SQL immutability & DELETE blocks on ai_handbook_queries and ai_handbook_documents
      let tamperQueryErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiHandbookQueries)
            .set({ ahqQuestionText: "Tampered question text" })
            .where(eq(aiHandbookQueries.ahqId, empGroundedQueryId));
        });
      } catch (err) {
        tamperQueryErr = err;
      }
      expect(extractPgError(tamperQueryErr).code).toBe("42501");

      let rollbackFeedbackErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiHandbookQueries)
            .set({
              ahqFeedbackStatus: "UNREVIEWED",
              ahqFeedbackByUsrId: null,
              ahqFeedbackAt: null,
              ahqFeedbackNote: null,
            })
            .where(eq(aiHandbookQueries.ahqId, empGroundedQueryId));
        });
      } catch (err) {
        rollbackFeedbackErr = err;
      }
      expect(extractPgError(rollbackFeedbackErr).code).toBe("42501");

      let deleteQueryErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .delete(aiHandbookQueries)
            .where(eq(aiHandbookQueries.ahqId, empGroundedQueryId));
        });
      } catch (err) {
        deleteQueryErr = err;
      }
      expect(extractPgError(deleteQueryErr).code).toBe("42501");

      let deleteDocErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .delete(aiHandbookDocuments)
            .where(eq(aiHandbookDocuments.ahdId, orgWideDocId));
        });
      } catch (err) {
        deleteDocErr = err;
      }
      expect(extractPgError(deleteDocErr).code).toBe("42501");

      // Cross-tenant RLS isolation: Tenant B sees 0 of Tenant A's handbooks, chunks, or queries
      const tenantBDocsRes = await getHandbookDocs(
        makeReq("/api/workspace/ai/handbook/documents", {
          cookie: fixture.tenantB.soleOwner.cookieHeader,
        })
      );
      expect(tenantBDocsRes.status).toBe(200);
      const tenantBDocsJson = (await tenantBDocsRes.json()) as {
        documents: Array<{ ahdId: string }>;
      };
      expect(
        tenantBDocsJson.documents.some((d) => d.ahdId === orgWideDocId)
      ).toBe(false);

      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        const docsB = await tx
          .select({ ahdId: aiHandbookDocuments.ahdId })
          .from(aiHandbookDocuments)
          .where(eq(aiHandbookDocuments.ahdId, orgWideDocId));
        const chunksB = await tx
          .select({ ahcId: aiHandbookChunks.ahcId })
          .from(aiHandbookChunks)
          .where(eq(aiHandbookChunks.ahcAhdId, orgWideDocId));
        const queriesB = await tx
          .select({ ahqId: aiHandbookQueries.ahqId })
          .from(aiHandbookQueries)
          .where(eq(aiHandbookQueries.ahqId, empGroundedQueryId));
        expect(docsB).toHaveLength(0);
        expect(chunksB).toHaveLength(0);
        expect(queriesB).toHaveLength(0);
      });

      // Flagged queries visible on /queries?flaggedOnly=true for Global HR, hidden from peer
      const flaggedList = await getHandbookQueries(
        makeReq("/api/workspace/ai/handbook/queries?flaggedOnly=true", {
          cookie: fixture.tenantA.orgOwner.cookieHeader,
        })
      );
      expect(flaggedList.status).toBe(200);
      const flaggedJson = (await flaggedList.json()) as {
        queries: Array<{ ahqId: string }>;
      };
      expect(flaggedJson.queries.some((q) => q.ahqId === empGroundedQueryId)).toBe(
        true
      );

      // Governance summary reports handbookStats
      const govRes = await getAiGovernance(
        makeReq("/api/workspace/ai/governance", {
          cookie: fixture.tenantA.orgOwner.cookieHeader,
        })
      );
      expect(govRes.status).toBe(200);
      const govJson = (await govRes.json()) as {
        handbookStats: {
          publishedDocuments: number;
          flaggedForHrReview: number;
        };
      };
      expect(govJson.handbookStats.publishedDocuments).toBeGreaterThanOrEqual(4);
      expect(govJson.handbookStats.flaggedForHrReview).toBe(1);

      // AI_ASSISTED and HUMAN audit logs exist
      const audRows = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({
              action: auditLogs.audAction,
              actorType: auditLogs.audActorType,
            })
            .from(auditLogs)
            .where(eq(auditLogs.audOrgId, fixture.tenantA.orgId))
      );
      expect(
        audRows.some(
          (r) =>
            r.action === "AI_HANDBOOK_QUERY_ANSWERED" &&
            r.actorType === "AI_ASSISTED"
        )
      ).toBe(true);
      expect(
        audRows.some(
          (r) =>
            r.action === "AI_HANDBOOK_PUBLISHED" && r.actorType === "HUMAN"
        )
      ).toBe(true);

      // Refinement #2: Verify ORG_OWNER without an employee row succeeds with ahq_requester_ou_id = null
      const ownerMemId = fixture.tenantA.orgOwner.memId!;
      const ownerEmpId = fixture.tenantA.orgOwner.empId!;
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(employees)
          .set({ empMemId: null })
          .where(eq(employees.empId, ownerEmpId));
      });
      try {
        const ownerNoEmpAsk = await postHandbookAsk(
          makeReq("/api/workspace/ai/handbook/ask", {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: {
              question: "How many days of Service Incentive Leave do staff receive?",
            },
          })
        );
        expect(ownerNoEmpAsk.status).toBe(201);
        const ownerNoEmpJson = (await ownerNoEmpAsk.json()) as {
          query: { abstained: boolean; requesterOuId: string | null };
        };
        expect(ownerNoEmpJson.query.abstained).toBe(false);
        expect(ownerNoEmpJson.query.requesterOuId).toBeNull();
      } finally {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(employees)
            .set({ empMemId: ownerMemId })
            .where(eq(employees.empId, ownerEmpId));
        });
      }

      // Verify READ_ONLY_ARCHIVE returns 402 on both /ask and /feedback
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({ entStatus: "READ_ONLY_ARCHIVE" })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const archiveAsk = await postHandbookAsk(
        makeReq("/api/workspace/ai/handbook/ask", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { question: "What is our leave policy?" },
        })
      );
      expect(archiveAsk.status).toBe(402);

      const archiveFb = await postHandbookFeedback(
        makeReq(
          `/api/workspace/ai/handbook/queries/${empGroundedQueryId}/feedback`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: { feedbackStatus: "HELPFUL" },
          }
        ),
        { params: Promise.resolve({ ahqId: empGroundedQueryId }) }
      );
      expect(archiveFb.status).toBe(402);

      // Test runExpiredTrialArchivePurge() archives DRAFT & PUBLISHED handbooks without DELETE
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({ entArchivePurgeAt: new Date(Date.now() - 60_000) })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const purgeRes = await runExpiredTrialArchivePurge(null, undefined, {
        onlyOrgId: fixture.tenantA.orgId,
      });
      expect(purgeRes.purgedTenantCount).toBe(1);

      const remainingDocs = await withTenantContext(
        fixture.tenantA.orgId,
        async (tx) =>
          tx
            .select({ status: aiHandbookDocuments.ahdStatus })
            .from(aiHandbookDocuments)
            .where(eq(aiHandbookDocuments.ahdOrgId, fixture.tenantA.orgId))
      );
      expect(remainingDocs.length).toBeGreaterThan(0);
      expect(remainingDocs.every((d) => d.status === "ARCHIVED")).toBe(true);

      expect(draftOnlyDocId.length).toBeGreaterThan(0);
      expect(archivedDocId.length).toBeGreaterThan(0);
    });
  });
});
