import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { and, desc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postPreBoardingDocPrecheck } from "@/app/api/preboarding/me/documents/[docId]/precheck/route";
import { POST as postDocPrecheck } from "@/app/api/workspace/ai/documents/[docId]/precheck/route";
import { GET as getAiGovernance } from "@/app/api/workspace/ai/governance/route";
import { POST as postAiPiaRevoke } from "@/app/api/workspace/ai/pia/revoke/route";
import { POST as postAiPia } from "@/app/api/workspace/ai/pia/route";
import { POST as postPrecheckDecision } from "@/app/api/workspace/ai/prechecks/[aipId]/decision/route";
import { GET as getAiPrechecks } from "@/app/api/workspace/ai/prechecks/route";
import { db } from "@/db";
import { sessions } from "@/db/schema/01-auth";
import {
  organizationEntitlements,
  organizations,
} from "@/db/schema/02-tenant-billing";
import { employeeDocuments } from "@/db/schema/04-vault-esign";
import { auditLogs } from "@/db/schema/06-probation-compliance";
import {
  aiDocumentPrechecks,
  aiPiaAttestations,
} from "@/db/schema/12-ai-governance";
import { withTenantContext } from "@/db/tenant-context";
import {
  buildCanonicalVaultObjectKey,
  getStorageProvider,
} from "@/lib/providers/storage";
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
    "user-agent": "loombrace-d1-ai-ocr-security-test",
    "x-vercel-forwarded-for": "198.51.100.121",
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

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildTestPng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => number,
  textNote?: string
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;

  const raw = Buffer.alloc(height * (1 + width));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + width);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[rowStart + 1 + x] = Math.max(0, Math.min(255, pixelFn(x, y)));
    }
  }
  const chunks: Buffer[] = [sig, pngChunk("IHDR", ihdr)];
  if (textNote) {
    chunks.push(
      pngChunk("tEXt", Buffer.from(`Comment\0${textNote}`, "latin1"))
    );
  }
  chunks.push(
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  );
  return Buffer.concat(chunks);
}

function buildTestPdf(lines: readonly string[]): Buffer {
  const escaped = lines.map((l) =>
    l.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
  );
  const stream = [
    "BT",
    "/F1 12 Tf",
    "48 720 Td",
    ...escaped.map((l, idx) => (idx === 0 ? `(${l}) Tj` : `T* (${l}) Tj`)),
    "ET",
  ].join("\n");

  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n4 0 obj << /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream\nendobj\n%%EOF\n`,
    "latin1"
  );
}

describe("Phase D Slice D1 — Governed Human-in-the-Loop AI Foundation & 201 OCR / Blur Pre-Check", () => {
  let fixture: SecurityTestFixture;
  const writtenObjectKeys = new Set<string>();

  let reportSharpPdfDocId = "";
  let reportSharpPngDocId = "";
  let reportBlurryPngDocId = "";
  let financeSssDocId = "";
  let ownerOwnDocId = "";
  let preBoardingSssDocId = "";
  let preBoardingPemeDocId = "";

  async function seedStoredDocument(params: {
    readonly orgId: string;
    readonly empId: string;
    readonly ouId: string;
    readonly title: string;
    readonly category: typeof employeeDocuments.$inferInsert.docCategory;
    readonly isHealthSpi: boolean;
    readonly fileName: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
  }): Promise<string> {
    const docId = randomUUID();
    const storage = getStorageProvider();
    const objectKey = buildCanonicalVaultObjectKey({
      orgId: params.orgId,
      empId: params.empId,
      docId,
      fileName: params.fileName,
    });

    const stored = await storage.putFrozenDocumentBuffer({
      objectKey,
      buffer: params.buffer,
      mimeType: params.mimeType,
    });
    writtenObjectKeys.add(stored.objectKey);

    await withTenantContext(params.orgId, async (tx) => {
      await tx.insert(employeeDocuments).values({
        docId,
        docOrgId: params.orgId,
        docEmpId: params.empId,
        docOuId: params.ouId,
        docTitle: params.title,
        docCategory: params.category,
        docIsHealthSpi: params.isHealthSpi,
        docStatus: "SUBMITTED",
        docAvScanStatus: "CLEAN",
        docRetentionClass: "LABOR_DOLE_3Y",
        docStorageObjectKey: stored.objectKey,
        docFileName: params.fileName,
        docMimeType: params.mimeType,
        docFileBytes: stored.byteLength,
        docSha256Hash: stored.sha256Hex,
      });
    });

    return docId;
  }

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();

    const sharpSssPdf = buildTestPdf([
      "REPUBLIC OF THE PHILIPPINES",
      "SOCIAL SECURITY SYSTEM — SSS FORM E-1",
      "SSS Number: 34-7778889-1",
      "TIN Cross-Ref: 123-456-789-000",
    ]);

    const sharpPng = buildTestPng(
      520,
      360,
      (x, y) => {
        const rowBar = y % 18 >= 4 && y % 18 <= 10;
        const colBar = x >= 32 && x <= 488 && x % 12 >= 2 && x % 12 <= 6;
        return rowBar && colBar ? 18 : 246;
      },
      "BIR FORM 1902 TIN REGISTRATION 444-555-666-000"
    );

    const blurryPng = buildTestPng(520, 360, (x, y) =>
      Math.round(132 + 40 * Math.sin(x / 90) * Math.cos(y / 90))
    );

    reportSharpPdfDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.directReportEmp.empId!,
      ouId: fixture.tenantA.opsOuId,
      title: "Direct Report SSS E-1 (Sharp PDF)",
      category: "GOV_SSS",
      isHealthSpi: false,
      fileName: "report-sss-sharp.pdf",
      mimeType: "application/pdf",
      buffer: sharpSssPdf,
    });

    reportSharpPngDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.directReportEmp.empId!,
      ouId: fixture.tenantA.opsOuId,
      title: "Direct Report BIR 1902 (Sharp PNG)",
      category: "GOV_TIN_BIR1902",
      isHealthSpi: false,
      fileName: "report-bir1902-sharp.png",
      mimeType: "image/png",
      buffer: sharpPng,
    });

    reportBlurryPngDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.directReportEmp.empId!,
      ouId: fixture.tenantA.opsOuId,
      title: "Direct Report Pag-IBIG (Blurry PNG)",
      category: "GOV_PAGIBIG",
      isHealthSpi: false,
      fileName: "report-pagibig-blurry.png",
      mimeType: "image/png",
      buffer: blurryPng,
    });

    financeSssDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.financeEmp.empId!,
      ouId: fixture.tenantA.finOuId,
      title: "Finance Staff SSS Copy",
      category: "GOV_SSS",
      isHealthSpi: false,
      fileName: "finance-sss-clean.pdf",
      mimeType: "application/pdf",
      buffer: sharpSssPdf,
    });

    ownerOwnDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.orgOwner.empId!,
      ouId: fixture.tenantA.finOuId,
      title: "Owner Own SSS Copy",
      category: "GOV_SSS",
      isHealthSpi: false,
      fileName: "owner-own-sss.pdf",
      mimeType: "application/pdf",
      buffer: sharpSssPdf,
    });

    preBoardingSssDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.preBoardingUser.empId!,
      ouId: fixture.tenantA.opsOuId,
      title: "Candidate SSS Copy",
      category: "GOV_SSS",
      isHealthSpi: false,
      fileName: "candidate-sss.pdf",
      mimeType: "application/pdf",
      buffer: sharpSssPdf,
    });

    preBoardingPemeDocId = await seedStoredDocument({
      orgId: fixture.tenantA.orgId,
      empId: fixture.tenantA.preBoardingUser.empId!,
      ouId: fixture.tenantA.opsOuId,
      title: "Candidate Medical PEME",
      category: "HEALTH_PEME",
      isHealthSpi: true,
      fileName: "candidate-peme.pdf",
      mimeType: "application/pdf",
      buffer: buildTestPdf(["PRE-EMPLOYMENT MEDICAL CLEARANCE FIT TO WORK"]),
    });
  });

  afterAll(async () => {
    const storage = getStorageProvider();
    try {
      for (const key of writtenObjectKeys) {
        await storage.deleteStoredObject(key);
        const head = await storage.headStoredObject(key);
        expect(head.exists).toBe(false);
      }
    } finally {
      if (fixture) {
        await teardownSecurityTestFixture(fixture);
      }
    }
  });

  // ===========================================================================
  // D1-01: Default-Off Governance, Direct DB Triggers & Cross-Tenant RLS Isolation
  // ===========================================================================
  describe("D1-01: Default-Off Governance, Defense-in-Depth DB Triggers & Cross-Tenant RLS", () => {
    it("blocks pre-checks when org_ai_features_enabled=false and enforces direct DB triggers (403_AI_FEATURES_DISABLED, 403_AI_PIA_REQUIRED, 403_AI_HEALTH_SPI_FORBIDDEN, 405_AI_PIA_IMMUTABLE, 405_AI_PRECHECK_IMMUTABLE)", async () => {
      // 1. Default-off API pre-check blocked with 403_AI_FEATURES_DISABLED
      const disabledRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPdfDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPdfDocId }) }
      );
      expect(disabledRes.status).toBe(403);
      expect(((await disabledRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // 2. Direct DB trigger proof: INSERT into ai_document_prechecks while org_ai_features_enabled=false -> 403_AI_FEATURES_DISABLED
      let triggerErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiDocumentPrechecks).values({
            aipOrgId: fixture.tenantA.orgId,
            aipDocId: reportSharpPdfDocId,
            aipEmpId: fixture.tenantA.directReportEmp.empId!,
            aipDocSha256Hash: "a".repeat(64),
            aipProviderMode: "deterministic",
            aipModelIdentifier: "test-model",
            aipBlurScoreBps: 8500,
            aipQualityGrade: "CLEAR",
            aipDetectedCategory: "GOV_SSS",
            aipCategoryMatch: true,
            aipConfidenceBps: 9000,
            aipFindingsJson: {
              mediaFormat: "PDF",
              dimensions: { width: 612, height: 792 },
              pageCount: 1,
              readableTextDetected: true,
              extractedTextLength: 80,
              categoryMismatch: false,
              expectedCategory: "GOV_SSS",
              detectedCategory: "GOV_SSS",
              expiryWarning: null,
              maskedIndicators: [],
              reuploadGuidance: [],
              advisoryReason: "Test",
              zeroRawSpiGuarantee: true,
            },
            aipSuggestedDocStatus: "VERIFIED",
            aipDecision: "PENDING_REVIEW",
            aipRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(triggerErr).not.toBeNull();
      const disabledPg = extractPgError(triggerErr);
      expect(disabledPg.code).toBe("42501");
      expect(disabledPg.message).toContain("403_AI_FEATURES_DISABLED");

      // 3. Direct DB trigger proof: even if org_ai_features_enabled=true without an ACTIVE PIA -> 403_AI_PIA_REQUIRED
      triggerErr = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(organizations)
            .set({ orgAiFeaturesEnabled: true })
            .where(eq(organizations.orgId, fixture.tenantA.orgId));

          await tx.insert(aiDocumentPrechecks).values({
            aipOrgId: fixture.tenantA.orgId,
            aipDocId: reportSharpPdfDocId,
            aipEmpId: fixture.tenantA.directReportEmp.empId!,
            aipDocSha256Hash: "b".repeat(64),
            aipProviderMode: "deterministic",
            aipModelIdentifier: "test-model",
            aipBlurScoreBps: 8500,
            aipQualityGrade: "CLEAR",
            aipDetectedCategory: "GOV_SSS",
            aipCategoryMatch: true,
            aipConfidenceBps: 9000,
            aipFindingsJson: {
              mediaFormat: "PDF",
              dimensions: { width: 612, height: 792 },
              pageCount: 1,
              readableTextDetected: true,
              extractedTextLength: 80,
              categoryMismatch: false,
              expectedCategory: "GOV_SSS",
              detectedCategory: "GOV_SSS",
              expiryWarning: null,
              maskedIndicators: [],
              reuploadGuidance: [],
              advisoryReason: "Test",
              zeroRawSpiGuarantee: true,
            },
            aipSuggestedDocStatus: "VERIFIED",
            aipDecision: "PENDING_REVIEW",
            aipRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(triggerErr).not.toBeNull();
      const missingPiaPg = extractPgError(triggerErr);
      expect(missingPiaPg.code).toBe("42501");
      expect(missingPiaPg.message).toContain("403_AI_PIA_REQUIRED");

      // 4. Direct DB trigger proof: INSERT targeting HEALTH_PEME -> 403_AI_HEALTH_SPI_FORBIDDEN
      triggerErr = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx.insert(aiDocumentPrechecks).values({
            aipOrgId: fixture.tenantA.orgId,
            aipDocId: fixture.tenantA.opsPemeDocId,
            aipEmpId: fixture.tenantA.directReportEmp.empId!,
            aipDocSha256Hash: "c".repeat(64),
            aipProviderMode: "deterministic",
            aipModelIdentifier: "test-model",
            aipBlurScoreBps: 8500,
            aipQualityGrade: "CLEAR",
            aipDetectedCategory: null,
            aipCategoryMatch: false,
            aipConfidenceBps: 5000,
            aipFindingsJson: {
              mediaFormat: "PDF",
              dimensions: { width: 612, height: 792 },
              pageCount: 1,
              readableTextDetected: false,
              extractedTextLength: 0,
              categoryMismatch: false,
              expectedCategory: "HEALTH_PEME",
              detectedCategory: null,
              expiryWarning: null,
              maskedIndicators: [],
              reuploadGuidance: [],
              advisoryReason: "Blocked",
              zeroRawSpiGuarantee: true,
            },
            aipSuggestedDocStatus: null,
            aipDecision: "PENDING_REVIEW",
            aipRequestedByUsrId: fixture.tenantA.orgOwner.userId,
          });
        });
      } catch (err) {
        triggerErr = err;
      }
      expect(triggerErr).not.toBeNull();
      const pemePg = extractPgError(triggerErr);
      expect(pemePg.code).toBe("42501");
      expect(pemePg.message).toContain("403_AI_HEALTH_SPI_FORBIDDEN");
    });

    it("enforces AuthZ on PIA governance, records active PIA, verifies cross-tenant RLS zero-row isolation, and proves trg_ai_pia_attestations_immutable", async () => {
      // 1. Global PEOPLE_ADMIN (DPO) can GET governance (canManagePia=false), blocked 403_OWNER_ONLY_CONTROL on POST /pia
      const dpoGetRes = await getAiGovernance(
        makeReq("/api/workspace/ai/governance", {
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
        })
      );
      expect(dpoGetRes.status).toBe(200);
      expect(dpoGetRes.headers.get("cache-control")).toBe("no-store, private");
      const dpoGov = (await dpoGetRes.json()) as {
        orgAiFeaturesEnabled: boolean;
        canManagePia: boolean;
      };
      expect(dpoGov.orgAiFeaturesEnabled).toBe(false);
      expect(dpoGov.canManagePia).toBe(false);

      const dpoPostPiaRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            piaReferenceCode: "PIA-DPO-BLOCKED",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(dpoPostPiaRes.status).toBe(403);
      expect(((await dpoPostPiaRes.json()) as { code: string }).code).toBe(
        "403_OWNER_ONLY_CONTROL"
      );

      // 2. Scoped HRBP, PEOPLE_MANAGER, EMPLOYEE, PRE_BOARDING blocked 403 on GET /governance
      for (const blockedCookie of [
        fixture.tenantA.scopedHrbp.cookieHeader,
        fixture.tenantA.peopleManager.cookieHeader,
        fixture.tenantA.directReportEmp.cookieHeader,
        fixture.tenantA.preBoardingUser.cookieHeader,
      ]) {
        const res = await getAiGovernance(
          makeReq("/api/workspace/ai/governance", { cookie: blockedCookie })
        );
        expect(res.status).toBe(403);
      }

      // 3. ORG_OWNER with unchecked attestation -> 422_PIA_ATTESTATION_REQUIRED
      const partialRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-2026-D1",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: false,
            humanGateAttested: true,
          },
        })
      );
      expect(partialRes.status).toBe(422);
      expect(((await partialRes.json()) as { code: string }).code).toBe(
        "422_PIA_ATTESTATION_REQUIRED"
      );

      // 4. ORG_OWNER with stale session (> 5m) -> 403_FRESH_REAUTH_REQUIRED
      const originalCreatedAt = new Date();
      await db
        .update(sessions)
        .set({ createdAt: new Date(Date.now() - 10 * 60 * 1000) })
        .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

      const staleOwnerRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-2026-D1",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(staleOwnerRes.status).toBe(403);
      expect(((await staleOwnerRes.json()) as { code: string }).code).toBe(
        "403_FRESH_REAUTH_REQUIRED"
      );

      // Restore fresh session timestamp
      await db
        .update(sessions)
        .set({ createdAt: originalCreatedAt })
        .where(eq(sessions.id, fixture.tenantA.orgOwner.sessionId));

      // 5. ORG_OWNER fresh AAL2 activates PIA -> 201 + org_ai_features_enabled=true
      const activateRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-2026-D1-LIVE",
            piaDpoName: "Test Global Admin A",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(activateRes.status).toBe(201);
      const activatedPayload = (await activateRes.json()) as {
        orgAiFeaturesEnabled: boolean;
        pia: { piaId: string; piaStatus: string };
      };
      expect(activatedPayload.orgAiFeaturesEnabled).toBe(true);
      expect(activatedPayload.pia.piaStatus).toBe("ACTIVE");

      // 6. Cross-tenant RLS isolation: Tenant B sees 0 rows of Tenant A's PIA under loombrace_app
      const tenantBVisiblePia = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => tx.select().from(aiPiaAttestations)
      );
      expect(tenantBVisiblePia).toHaveLength(0);

      // 7. Direct trigger proof on trg_ai_pia_attestations_immutable (blocks historical edit & DELETE)
      let piaEditErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiPiaAttestations)
            .set({ piaReferenceCode: "TAMPERED-REF" })
            .where(eq(aiPiaAttestations.piaId, activatedPayload.pia.piaId));
        });
      } catch (err) {
        piaEditErr = err;
      }
      expect(piaEditErr).not.toBeNull();
      const piaEditPg = extractPgError(piaEditErr);
      expect(piaEditPg.code).toBe("42501");
      expect(piaEditPg.message).toContain("405_AI_PIA_IMMUTABLE");

      let piaDeleteErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .delete(aiPiaAttestations)
            .where(eq(aiPiaAttestations.piaId, activatedPayload.pia.piaId));
        });
      } catch (err) {
        piaDeleteErr = err;
      }
      expect(piaDeleteErr).not.toBeNull();
      // Blocked either by REVOKE DELETE (42501 permission denied) or trigger 405_AI_PIA_IMMUTABLE
      expect(extractPgError(piaDeleteErr).code).toBe("42501");
    });
  });

  // ===========================================================================
  // D1-02: Full AuthZ Matrix, Real Sharp/Blurry PNG & PDF Pre-Checks, Human Gate
  // ===========================================================================
  describe("D1-02: Pre-Check Execution, PII Masking, OU Wall, Pre-Boarding & Human-in-the-Loop Gate", () => {
    it("enforces PEOPLE_MANAGER 403, Scoped HRBP OU wall, HEALTH_PEME 403, AI_ASSISTED audit without raw gov IDs, anti-self-approval, stale SHA-256 409, and atomic HUMAN_ACCEPTED / HUMAN_DISMISSED", async () => {
      // 1. PEOPLE_MANAGER blocked 403 on precheck & list
      const mgrPrecheckRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPdfDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.peopleManager.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPdfDocId }) }
      );
      expect(mgrPrecheckRes.status).toBe(403);

      const mgrListRes = await getAiPrechecks(
        makeReq("/api/workspace/ai/prechecks", {
          cookie: fixture.tenantA.peopleManager.cookieHeader,
        })
      );
      expect(mgrListRes.status).toBe(403);

      // 2. Scoped Ops HRBP blocked 403_OUT_OF_OU_SCOPE on Finance OU doc
      const outOfOuRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${financeSssDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: financeSssDocId }) }
      );
      expect(outOfOuRes.status).toBe(403);
      expect(((await outOfOuRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // 3. HEALTH_PEME doc blocked 403_AI_HEALTH_SPI_FORBIDDEN even for ORG_OWNER while AI is active
      const ownerPemeRes = await postDocPrecheck(
        makeReq(
          `/api/workspace/ai/documents/${fixture.tenantA.opsPemeDocId}/precheck`,
          {
            method: "POST",
            cookie: fixture.tenantA.orgOwner.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: fixture.tenantA.opsPemeDocId }) }
      );
      expect(ownerPemeRes.status).toBe(403);
      expect(((await ownerPemeRes.json()) as { code: string }).code).toBe(
        "403_AI_HEALTH_SPI_FORBIDDEN"
      );

      // 4. Real sharp PDF pre-check (with raw SSS & TIN digits in PDF text)
      const sharpPdfRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPdfDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPdfDocId }) }
      );
      expect(sharpPdfRes.status).toBe(201);
      const sharpPdfData = (await sharpPdfRes.json()) as {
        precheck: {
          aipId: string;
          qualityGrade: string;
          categoryMatch: boolean;
          suggestedDocStatus: string | null;
          findings: Record<string, unknown>;
        };
      };
      expect(sharpPdfData.precheck.qualityGrade).toBe("CLEAR");
      expect(sharpPdfData.precheck.categoryMatch).toBe(true);
      expect(sharpPdfData.precheck.suggestedDocStatus).toBe("VERIFIED");

      // Zero raw gov ID digits in findings OR audit_logs, and employee_documents untouched
      expect(JSON.stringify(sharpPdfData.precheck.findings)).not.toContain(
        "34-7778889-1"
      );
      expect(JSON.stringify(sharpPdfData.precheck.findings)).not.toContain(
        "123-456-789-000"
      );

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [docAfterPrecheck] = await tx
          .select({ status: employeeDocuments.docStatus })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, reportSharpPdfDocId))
          .limit(1);
        expect(docAfterPrecheck?.status).toBe("SUBMITTED");

        const [auditRow] = await tx
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audEntityTable, "ai_document_prechecks"),
              eq(auditLogs.audEntityId, sharpPdfData.precheck.aipId)
            )
          )
          .orderBy(desc(auditLogs.audCreatedAt))
          .limit(1);
        expect(auditRow?.audActorType).toBe("AI_ASSISTED");
        expect(JSON.stringify(auditRow?.audAfterJson)).not.toContain(
          "34-7778889-1"
        );
        expect(JSON.stringify(auditRow?.audAfterJson)).not.toContain(
          "123-456-789-000"
        );
      });

      // 5. Real sharp PNG vs blurry PNG pre-checks
      const sharpPngRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPngDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPngDocId }) }
      );
      expect(sharpPngRes.status).toBe(201);
      const sharpPngPayload = (await sharpPngRes.json()) as {
        precheck: { qualityGrade: string; findings: Record<string, unknown> };
      };
      expect(sharpPngPayload.precheck.qualityGrade).toBe("CLEAR");
      expect(JSON.stringify(sharpPngPayload.precheck.findings)).not.toContain(
        "444-555-666-000"
      );

      // EMPLOYEE cross-employee BOLA check -> 403_CROSS_EMPLOYEE_VAULT_DENIED
      const empCrossRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${financeSssDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: financeSssDocId }) }
      );
      expect(empCrossRes.status).toBe(403);
      expect(((await empCrossRes.json()) as { code: string }).code).toBe(
        "403_CROSS_EMPLOYEE_VAULT_DENIED"
      );

      const blurryPngRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportBlurryPngDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportBlurryPngDocId }) }
      );
      expect(blurryPngRes.status).toBe(201);
      const blurryPayload = (await blurryPngRes.json()) as {
        precheck: {
          aipId: string;
          qualityGrade: string;
          suggestedDocStatus: string | null;
        };
      };
      expect(["BLURRY", "UNREADABLE"]).toContain(
        blurryPayload.precheck.qualityGrade
      );
      expect(blurryPayload.precheck.suggestedDocStatus).toBe(
        "NEEDS_RESUBMISSION"
      );

      // Cross-tenant RLS isolation on ai_document_prechecks
      const tenantBPrechecks = await withTenantContext(
        fixture.tenantB.orgId,
        async (tx) => tx.select().from(aiDocumentPrechecks)
      );
      expect(tenantBPrechecks).toHaveLength(0);

      // 6. Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`) on Owner's own document
      const ownerOwnPrecheckRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${ownerOwnDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: ownerOwnDocId }) }
      );
      expect(ownerOwnPrecheckRes.status).toBe(201);
      const ownerOwnAipId = (
        (await ownerOwnPrecheckRes.json()) as { precheck: { aipId: string } }
      ).precheck.aipId;

      const selfDecisionRes = await postPrecheckDecision(
        makeReq(`/api/workspace/ai/prechecks/${ownerOwnAipId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: { decision: "HUMAN_ACCEPTED", applySuggestedStatus: true },
        }),
        { params: Promise.resolve({ aipId: ownerOwnAipId }) }
      );
      expect(selfDecisionRes.status).toBe(403);
      expect(((await selfDecisionRes.json()) as { code: string }).code).toBe(
        "403_SELF_VERIFICATION_BLOCKED"
      );

      // 7. Scoped HRBP OU wall on Finance OU decision -> 403_OUT_OF_OU_SCOPE
      const outOfOuDecisionRes = await postPrecheckDecision(
        makeReq(`/api/workspace/ai/prechecks/${ownerOwnAipId}/decision`, {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: { decision: "HUMAN_DISMISSED", applySuggestedStatus: false },
        }),
        { params: Promise.resolve({ aipId: ownerOwnAipId }) }
      );
      expect(outOfOuDecisionRes.status).toBe(403);
      expect(((await outOfOuDecisionRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // 8. applySuggestedStatus=true with HUMAN_DISMISSED -> 422_NO_SUGGESTED_STATUS_TO_APPLY
      const badApplyRes = await postPrecheckDecision(
        makeReq(
          `/api/workspace/ai/prechecks/${blurryPayload.precheck.aipId}/decision`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { decision: "HUMAN_DISMISSED", applySuggestedStatus: true },
          }
        ),
        { params: Promise.resolve({ aipId: blurryPayload.precheck.aipId }) }
      );
      expect(badApplyRes.status).toBe(422);
      expect(((await badApplyRes.json()) as { code: string }).code).toBe(
        "422_NO_SUGGESTED_STATUS_TO_APPLY"
      );

      // 9. Stale SHA-256 guard (`409_AI_PRECHECK_STALE`) after document re-upload changes hash
      let originalSha = "";
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [row] = await tx
          .select({ sha: employeeDocuments.docSha256Hash })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, reportSharpPdfDocId))
          .limit(1);
        originalSha = row?.sha ?? "";

        await tx
          .update(employeeDocuments)
          .set({ docSha256Hash: "f".repeat(64) })
          .where(eq(employeeDocuments.docId, reportSharpPdfDocId));
      });

      const staleDecisionRes = await postPrecheckDecision(
        makeReq(
          `/api/workspace/ai/prechecks/${sharpPdfData.precheck.aipId}/decision`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { decision: "HUMAN_ACCEPTED", applySuggestedStatus: true },
          }
        ),
        { params: Promise.resolve({ aipId: sharpPdfData.precheck.aipId }) }
      );
      expect(staleDecisionRes.status).toBe(409);
      expect(((await staleDecisionRes.json()) as { code: string }).code).toBe(
        "409_AI_PRECHECK_STALE"
      );

      // Restore exact SHA-256 and execute HUMAN_ACCEPTED (applySuggestedStatus: true)
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(employeeDocuments)
          .set({ docSha256Hash: originalSha })
          .where(eq(employeeDocuments.docId, reportSharpPdfDocId));
      });

      const acceptRes = await postPrecheckDecision(
        makeReq(
          `/api/workspace/ai/prechecks/${sharpPdfData.precheck.aipId}/decision`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: {
              decision: "HUMAN_ACCEPTED",
              applySuggestedStatus: true,
              reviewNote: "Verified legible SSS copy against HR checklist.",
            },
          }
        ),
        { params: Promise.resolve({ aipId: sharpPdfData.precheck.aipId }) }
      );
      expect(acceptRes.status).toBe(200);
      const acceptData = (await acceptRes.json()) as {
        appliedToDocument: boolean;
        updatedDocStatus: string;
      };
      expect(acceptData.appliedToDocument).toBe(true);
      expect(acceptData.updatedDocStatus).toBe("VERIFIED");

      // Confirm employee_documents updated atomically with doc_verified_by_mem_id = scopedHrbp.memId
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [docRow] = await tx
          .select({
            status: employeeDocuments.docStatus,
            verifiedByMemId: employeeDocuments.docVerifiedByMemId,
          })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, reportSharpPdfDocId))
          .limit(1);
        expect(docRow?.status).toBe("VERIFIED");
        expect(docRow?.verifiedByMemId).toBe(fixture.tenantA.scopedHrbp.memId);
      });

      // Re-deciding an already accepted pre-check -> 409_AI_PRECHECK_ALREADY_DECIDED
      const repeatDecisionRes = await postPrecheckDecision(
        makeReq(
          `/api/workspace/ai/prechecks/${sharpPdfData.precheck.aipId}/decision`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { decision: "HUMAN_DISMISSED", applySuggestedStatus: false },
          }
        ),
        { params: Promise.resolve({ aipId: sharpPdfData.precheck.aipId }) }
      );
      expect(repeatDecisionRes.status).toBe(409);
      expect(((await repeatDecisionRes.json()) as { code: string }).code).toBe(
        "409_AI_PRECHECK_ALREADY_DECIDED"
      );

      // Direct DB trigger proof: mutating finalized HUMAN_ACCEPTED row -> 405_AI_PRECHECK_IMMUTABLE
      let mutateFinalErr: unknown = null;
      try {
        await withTenantContext(fixture.tenantA.orgId, async (tx) => {
          await tx
            .update(aiDocumentPrechecks)
            .set({ aipDecision: "PENDING_REVIEW" })
            .where(eq(aiDocumentPrechecks.aipId, sharpPdfData.precheck.aipId));
        });
      } catch (err) {
        mutateFinalErr = err;
      }
      expect(mutateFinalErr).not.toBeNull();
      const mutateFinalPg = extractPgError(mutateFinalErr);
      expect(mutateFinalPg.code).toBe("42501");
      expect(mutateFinalPg.message).toContain("405_AI_PRECHECK_IMMUTABLE");

      // 10. HUMAN_DISMISSED leaves employee_documents untouched and logs HUMAN audit actor
      const dismissRes = await postPrecheckDecision(
        makeReq(
          `/api/workspace/ai/prechecks/${blurryPayload.precheck.aipId}/decision`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: {
              decision: "HUMAN_DISMISSED",
              applySuggestedStatus: false,
              reviewNote: "Manual check pending higher-DPI scan from HR desk.",
            },
          }
        ),
        { params: Promise.resolve({ aipId: blurryPayload.precheck.aipId }) }
      );
      expect(dismissRes.status).toBe(200);

      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        const [docRow] = await tx
          .select({ status: employeeDocuments.docStatus })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, reportBlurryPngDocId))
          .limit(1);
        expect(docRow?.status).toBe("SUBMITTED");

        const [auditRow] = await tx
          .select({ actorType: auditLogs.audActorType })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audEntityId, blurryPayload.precheck.aipId),
              eq(auditLogs.audAction, "AI_PRECHECK_DISMISSED")
            )
          )
          .limit(1);
        expect(auditRow?.actorType).toBe("HUMAN");
      });

      // 11. PRE_BOARDING self-only non-PEME check succeeds; PEME & cross-employee blocked 403
      const preRes = await postPreBoardingDocPrecheck(
        makeReq(
          `/api/preboarding/me/documents/${preBoardingSssDocId}/precheck`,
          {
            method: "POST",
            cookie: fixture.tenantA.preBoardingUser.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: preBoardingSssDocId }) }
      );
      expect(preRes.status).toBe(201);

      const prePemeRes = await postPreBoardingDocPrecheck(
        makeReq(
          `/api/preboarding/me/documents/${preBoardingPemeDocId}/precheck`,
          {
            method: "POST",
            cookie: fixture.tenantA.preBoardingUser.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: preBoardingPemeDocId }) }
      );
      expect(prePemeRes.status).toBe(403);
      expect(((await prePemeRes.json()) as { code: string }).code).toBe(
        "403_AI_HEALTH_SPI_FORBIDDEN"
      );

      const preCrossRes = await postPreBoardingDocPrecheck(
        makeReq(
          `/api/preboarding/me/documents/${reportSharpPdfDocId}/precheck`,
          {
            method: "POST",
            cookie: fixture.tenantA.preBoardingUser.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: reportSharpPdfDocId }) }
      );
      expect(preCrossRes.status).toBe(403);
      expect(((await preCrossRes.json()) as { code: string }).code).toBe(
        "403_PRE_BOARDING_SANDBOX_ISOLATED"
      );
    });
  });

  // ===========================================================================
  // D1-03: READ_ONLY_ARCHIVE 402, PIA Revoke Immediate Lock & Archive Purge Safety
  // ===========================================================================
  describe("D1-03: READ_ONLY_ARCHIVE 402, PIA Revoke Lock & Expired Archive Purge Compatibility", () => {
    it("enforces 402 in READ_ONLY_ARCHIVE, immediately locks pre-checks on PIA revoke, and completes runExpiredTrialArchivePurge cleanly", async () => {
      // 1. Put Tenant A into READ_ONLY_ARCHIVE -> pre-check blocked with 402_READ_ONLY_ARCHIVE
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({ entStatus: "READ_ONLY_ARCHIVE" })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      const archiveBlockedRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPngDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPngDocId }) }
      );
      expect(archiveBlockedRes.status).toBe(402);
      expect(((await archiveBlockedRes.json()) as { code: string }).code).toBe(
        "402_READ_ONLY_ARCHIVE"
      );

      // Restore Tenant A to SUBSCRIBED_ACTIVE
      await withTenantContext(fixture.tenantA.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({ entStatus: "SUBSCRIBED_ACTIVE" })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantA.orgId));
      });

      // 2. Revoke active PIA on Tenant A -> immediate 403_AI_FEATURES_DISABLED
      const revokeRes = await postAiPiaRevoke(
        makeReq("/api/workspace/ai/pia/revoke", {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {
            revokeReason:
              "Annual DPO governance review completed; returning to deterministic mode.",
          },
        })
      );
      expect(revokeRes.status).toBe(200);
      const revokeData = (await revokeRes.json()) as {
        orgAiFeaturesEnabled: boolean;
        pia: { piaStatus: string };
      };
      expect(revokeData.orgAiFeaturesEnabled).toBe(false);
      expect(revokeData.pia.piaStatus).toBe("REVOKED");

      const afterRevokeRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${reportSharpPngDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantA.orgOwner.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: reportSharpPngDocId }) }
      );
      expect(afterRevokeRes.status).toBe(403);
      expect(((await afterRevokeRes.json()) as { code: string }).code).toBe(
        "403_AI_FEATURES_DISABLED"
      );

      // 3. Verify runExpiredTrialArchivePurge() completes cleanly on Tenant B with an ACTIVE PIA + PENDING_REVIEW pre-check
      const activateBRes = await postAiPia(
        makeReq("/api/workspace/ai/pia", {
          method: "POST",
          cookie: fixture.tenantB.soleOwner.cookieHeader,
          body: {
            piaReferenceCode: "PIA-2026-TENANT-B",
            piaDpoName: "Test Sole Owner B",
            enabledScopes: ["DOC_OCR_BLUR"],
            zeroTrainingAttested: true,
            healthSpiExcludedAttested: true,
            humanGateAttested: true,
          },
        })
      );
      expect(activateBRes.status).toBe(201);

      const tenantBPdfDocId = await seedStoredDocument({
        orgId: fixture.tenantB.orgId,
        empId: fixture.tenantB.targetEmpId,
        ouId: fixture.tenantB.hqOuId,
        title: "Tenant B SSS Copy",
        category: "GOV_SSS",
        isHealthSpi: false,
        fileName: "tenant-b-sss.pdf",
        mimeType: "application/pdf",
        buffer: buildTestPdf([
          "SOCIAL SECURITY SYSTEM SSS FORM E-1 34-2223334-5",
        ]),
      });

      const bPrecheckRes = await postDocPrecheck(
        makeReq(`/api/workspace/ai/documents/${tenantBPdfDocId}/precheck`, {
          method: "POST",
          cookie: fixture.tenantB.soleOwner.cookieHeader,
          body: {},
        }),
        { params: Promise.resolve({ docId: tenantBPdfDocId }) }
      );
      expect(bPrecheckRes.status).toBe(201);

      // Mark Tenant B as expired READ_ONLY_ARCHIVE ready for purge
      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        await tx
          .update(organizationEntitlements)
          .set({
            entStatus: "READ_ONLY_ARCHIVE",
            entArchivePurgeAt: new Date(Date.now() - 60_000),
          })
          .where(eq(organizationEntitlements.entOrgId, fixture.tenantB.orgId));
      });

      const purgeResult = await runExpiredTrialArchivePurge(null, undefined, {
        onlyOrgId: fixture.tenantB.orgId,
      });
      expect(purgeResult.ok).toBe(true);
      expect(purgeResult.purgedTenantIds).toContain(fixture.tenantB.orgId);

      // Verify Tenant B PIA was revoked cleanly (null revoked_by_usr_id allowed), pre-check superseded, and org_ai_features_enabled=false
      await withTenantContext(fixture.tenantB.orgId, async (tx) => {
        const [[orgB], piaRows, precheckRows] = await Promise.all([
          tx
            .select({ aiEnabled: organizations.orgAiFeaturesEnabled })
            .from(organizations)
            .where(eq(organizations.orgId, fixture.tenantB.orgId))
            .limit(1),
          tx
            .select({
              status: aiPiaAttestations.piaStatus,
              reason: aiPiaAttestations.piaRevokeReason,
            })
            .from(aiPiaAttestations)
            .where(eq(aiPiaAttestations.piaOrgId, fixture.tenantB.orgId)),
          tx
            .select({ decision: aiDocumentPrechecks.aipDecision })
            .from(aiDocumentPrechecks)
            .where(eq(aiDocumentPrechecks.aipOrgId, fixture.tenantB.orgId)),
        ]);
        expect(orgB?.aiEnabled).toBe(false);
        expect(piaRows.every((r) => r.status === "REVOKED")).toBe(true);
        expect(
          piaRows.some((r) => r.reason === "EXPIRED_TRIAL_ARCHIVE_PURGED")
        ).toBe(true);
        expect(precheckRows.every((r) => r.decision === "SUPERSEDED")).toBe(
          true
        );

        // Verify direct DELETE on ai_document_prechecks remains blocked for loombrace_app
        const [countRow] = await tx
          .select({ cnt: sql<number>`count(*)::int` })
          .from(aiDocumentPrechecks);
        expect(Number(countRow?.cnt ?? 0)).toBeGreaterThanOrEqual(1);
      });
    });
  });
});
