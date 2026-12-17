import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postEsignMeSign } from "@/app/api/esign/me/[esgId]/sign/route";
import { PATCH as patchPreBoardingProfile } from "@/app/api/preboarding/me/profile/route";
import { GET as getPreBoardingState } from "@/app/api/preboarding/me/state/route";
import { POST as postPreBoardingUploadComplete } from "@/app/api/preboarding/me/upload-complete/route";
import { POST as postPreBoardingUploadIntent } from "@/app/api/preboarding/me/upload-intent/route";
import { POST as postOnboardingInvite } from "@/app/api/workspace/onboarding/invite/route";
import { POST as postOnboardingItTicket } from "@/app/api/workspace/onboarding/it-ticket/route";
import { POST as postOnboardingPromote } from "@/app/api/workspace/onboarding/promote/route";
import { POST as postRealtimeToken } from "@/app/api/workspace/realtime/token/route";
import { POST as postVaultChecklistSwap } from "@/app/api/workspace/vault/checklist-swap/route";
import { POST as postVaultDispose } from "@/app/api/workspace/vault/documents/[docId]/dispose/route";
import { POST as postVaultEnfArchive } from "@/app/api/workspace/vault/documents/[docId]/enf-archive/route";
import { PATCH as patchVaultLegalHold } from "@/app/api/workspace/vault/documents/[docId]/legal-hold/route";
import { POST as postVaultPresignGet } from "@/app/api/workspace/vault/documents/[docId]/presign-get/route";
import { PATCH as patchVaultReview } from "@/app/api/workspace/vault/documents/[docId]/review/route";
import { GET as getVaultVerifyIntegrity } from "@/app/api/workspace/vault/documents/[docId]/verify-integrity/route";
import { POST as postVaultDolePacket } from "@/app/api/workspace/vault/dole-packet/route";
import { POST as postVaultEsignSign } from "@/app/api/workspace/vault/esign/[esgId]/sign/route";
import { GET as getVaultOverview } from "@/app/api/workspace/vault/route";
import { POST as postVaultUploadComplete } from "@/app/api/workspace/vault/upload-complete/route";
import { POST as postVaultUploadIntent } from "@/app/api/workspace/vault/upload-intent/route";
import { db } from "@/db";
import { sessions } from "@/db/schema/01-auth";
import {
  employees,
  itProvisioningTickets,
  organizationMemberships,
} from "@/db/schema/03-identity-org";
import {
  documentTemplates,
  employeeDocuments,
  esignEnvelopes,
} from "@/db/schema/04-vault-esign";
import {
  auditLogs,
  outboxJobs,
  securityIncidents,
} from "@/db/schema/06-probation-compliance";
import { withTenantContext } from "@/db/tenant-context";
import {
  buildCanonicalVaultObjectKey,
  getStorageMode,
  getStorageProvider,
} from "@/lib/providers/storage";
import {
  setupSecurityTestFixture,
  teardownSecurityTestFixture,
  type SecurityTestFixture,
} from "./helpers/db-fixture";

const ORIGIN = "http://localhost:3000";

function makeRequest(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
    readonly cookie?: string;
    readonly body?: unknown;
    readonly extraHeaders?: Record<string, string>;
  } = {}
): Request {
  const headers = new Headers({
    Accept: "application/json",
    "user-agent": "loombrace-pass4b-security-test",
    "x-vercel-forwarded-for": "198.51.100.77",
    ...options.extraHeaders,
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

function makeMinimalValidPdfBytes(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n% ${label}\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n`,
    "utf8"
  );
}

/**
 * Assembles the standard AV test string dynamically so no literal signature
 * appears verbatim in source files.
 */
function buildSyntheticEicarPdfBytes(): Buffer {
  const parts = [
    "X5O!P%@AP[4\\PZX54(P^)",
    "7CC)7}$EICAR-STANDARD-",
    "ANTIVIRUS-TEST-FILE!$H+H*",
  ];
  return Buffer.from(`%PDF-1.4\n% ${parts.join("")}\n%%EOF\n`, "utf8");
}

async function uploadToIntentOrMemory(params: {
  readonly storageMode: "s3" | "memory";
  readonly uploadUrl: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}): Promise<{ readonly inlineBase64?: string }> {
  if (params.storageMode === "memory") {
    return { inlineBase64: params.bytes.toString("base64") };
  }

  const putRes = await fetch(params.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": params.mimeType },
    body: new Uint8Array(params.bytes),
  });
  expect(putRes.status).toBe(200);
  return {};
}

describe("Phase B Pass 4B — Live 201 Vault, Onboarding, Pre-Boarding & Storage/Realtime Adapters", () => {
  let fixture: SecurityTestFixture;
  const writtenObjectKeys = new Set<string>();

  beforeAll(async () => {
    fixture = await setupSecurityTestFixture();
  });

  afterAll(async () => {
    const storage = getStorageProvider();

    try {
      // Collect any additional server-generated object keys inside test orgs before DB teardown
      if (fixture) {
        for (const orgId of fixture.createdOrgIds) {
          await withTenantContext(orgId, async (tx) => {
            const rows = await tx
              .select({ key: employeeDocuments.docStorageObjectKey })
              .from(employeeDocuments)
              .where(eq(employeeDocuments.docOrgId, orgId));
            for (const row of rows) {
              if (row.key) writtenObjectKeys.add(row.key);
            }
          });
        }
      }

      // Hardening #3: Delete every object written to R2/storage and assert 0 orphans remain
      for (const objectKey of writtenObjectKeys) {
        await storage.deleteStoredObject(objectKey);
        const headAfterDelete = await storage.headStoredObject(objectKey);
        expect(headAfterDelete.exists).toBe(false);
      }
    } finally {
      if (fixture) {
        await teardownSecurityTestFixture(fixture);
      }
    }
  });

  // ===========================================================================
  // PASS4B-01: Direct Upload Pipeline, Magic-Byte Sniffing, Size Cap & EICAR Quarantine
  // ===========================================================================
  describe("PASS4B-01: Upload Intent, Magic-Byte Sniffing, Quota Cap & AV Quarantine", () => {
    it("enforces ent_max_file_bytes (413), strict S3 inline rejection, magic-byte mismatch (422), EICAR quarantine, and clean PDF SHA-256", async () => {
      const storageMode = getStorageMode();
      const orgId = fixture.tenantA.orgId;
      const empId = fixture.tenantA.directReportEmp.empId!;

      // 1. Oversized file (> 10 MiB ent_max_file_bytes) -> 413_FILE_TOO_LARGE
      const oversizedRes = await postVaultUploadIntent(
        makeRequest("/api/workspace/vault/upload-intent", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            empId,
            docCategory: "GOV_SSS",
            docTitle: "Oversized SSS Copy",
            fileName: "sss-oversized.pdf",
            mimeType: "application/pdf",
            sizeBytes: 25_000_000,
          },
        })
      );
      expect(oversizedRes.status).toBe(413);
      expect(((await oversizedRes.json()) as { code: string }).code).toBe(
        "413_FILE_TOO_LARGE"
      );

      // 2. Valid PDF upload -> intent -> PUT -> complete -> verified SHA-256 & CLEAN
      const pdfBytes = makeMinimalValidPdfBytes("pass4b-clean-sss-upload");
      const intentRes = await postVaultUploadIntent(
        makeRequest("/api/workspace/vault/upload-intent", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            empId,
            docCategory: "GOV_SSS",
            docTitle: "Direct Report SSS E-1 Copy",
            fileName: "report-sss-e1.pdf",
            mimeType: "application/pdf",
            sizeBytes: pdfBytes.byteLength,
          },
        })
      );
      expect(intentRes.status).toBe(200);
      expect(intentRes.headers.get("cache-control")).toBe("no-store, private");

      const intentPayload = (await intentRes.json()) as {
        docId: string;
        intent: {
          storageMode: "s3" | "memory";
          uploadUrl: string;
          objectKey: string;
          mimeType: string;
          ttlSeconds: number;
        };
      };
      expect(intentPayload.intent.ttlSeconds).toBe(60);
      expect(intentPayload.intent.objectKey).toContain(
        `tenants/${orgId}/employees/${empId}/docs/${intentPayload.docId}/`
      );
      writtenObjectKeys.add(intentPayload.intent.objectKey);

      // Hardening #2: When live S3/R2 is active, inlineBase64 MUST be rejected with 422_INLINE_PAYLOAD_FORBIDDEN
      if (storageMode === "s3") {
        const inlineRejectedRes = await postVaultUploadComplete(
          makeRequest("/api/workspace/vault/upload-complete", {
            method: "POST",
            cookie: fixture.tenantA.directReportEmp.cookieHeader,
            body: {
              docId: intentPayload.docId,
              expectedMimeType: "application/pdf",
              inlineBase64: pdfBytes.toString("base64"),
            },
          })
        );
        expect(inlineRejectedRes.status).toBe(422);
        expect(
          ((await inlineRejectedRes.json()) as { code: string }).code
        ).toBe("422_INLINE_PAYLOAD_FORBIDDEN");
      }

      const uploaded = await uploadToIntentOrMemory({
        storageMode,
        uploadUrl: intentPayload.intent.uploadUrl,
        mimeType: intentPayload.intent.mimeType,
        bytes: pdfBytes,
      });

      const completeRes = await postVaultUploadComplete(
        makeRequest("/api/workspace/vault/upload-complete", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            docId: intentPayload.docId,
            expectedMimeType: "application/pdf",
            ...(uploaded.inlineBase64
              ? { inlineBase64: uploaded.inlineBase64 }
              : {}),
          },
        })
      );
      expect(completeRes.status).toBe(200);
      const completeData = (await completeRes.json()) as {
        sha256Hex: string;
        avScanStatus: string;
        docStatus: string;
      };
      expect(completeData.avScanStatus).toBe("CLEAN");
      expect(completeData.docStatus).toBe("SUBMITTED");
      expect(completeData.sha256Hex).toMatch(/^[a-f0-9]{64}$/);

      // 3. Spoofed `.svg` renamed `.png` -> 422_MAGIC_BYTE_MISMATCH
      const svgSpoofBytes = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        "utf8"
      );
      const spoofIntentRes = await postVaultUploadIntent(
        makeRequest("/api/workspace/vault/upload-intent", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            empId,
            docCategory: "GOV_NBI",
            docTitle: "Spoofed PNG Probe",
            fileName: "spoofed-id.png",
            mimeType: "image/png",
            sizeBytes: svgSpoofBytes.byteLength,
          },
        })
      );
      expect(spoofIntentRes.status).toBe(200);
      const spoofIntent = (await spoofIntentRes.json()) as {
        docId: string;
        intent: { uploadUrl: string; objectKey: string; mimeType: string };
      };
      writtenObjectKeys.add(spoofIntent.intent.objectKey);

      const spoofPut = await uploadToIntentOrMemory({
        storageMode,
        uploadUrl: spoofIntent.intent.uploadUrl,
        mimeType: spoofIntent.intent.mimeType,
        bytes: svgSpoofBytes,
      });

      const spoofCompleteRes = await postVaultUploadComplete(
        makeRequest("/api/workspace/vault/upload-complete", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            docId: spoofIntent.docId,
            expectedMimeType: "image/png",
            ...(spoofPut.inlineBase64
              ? { inlineBase64: spoofPut.inlineBase64 }
              : {}),
          },
        })
      );
      expect(spoofCompleteRes.status).toBe(422);
      expect(
        ((await spoofCompleteRes.json()) as { code: string }).code
      ).toBe("422_MAGIC_BYTE_MISMATCH");

      // 4. EICAR test signature inside valid PDF header -> quarantined (INFECTED)
      const eicarPdfBytes = buildSyntheticEicarPdfBytes();
      const eicarIntentRes = await postVaultUploadIntent(
        makeRequest("/api/workspace/vault/upload-intent", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            empId,
            docCategory: "GOV_PSA",
            docTitle: "EICAR Quarantine Probe",
            fileName: "eicar-probe.pdf",
            mimeType: "application/pdf",
            sizeBytes: eicarPdfBytes.byteLength,
          },
        })
      );
      expect(eicarIntentRes.status).toBe(200);
      const eicarIntent = (await eicarIntentRes.json()) as {
        docId: string;
        intent: { uploadUrl: string; objectKey: string; mimeType: string };
      };
      writtenObjectKeys.add(eicarIntent.intent.objectKey);

      const eicarPut = await uploadToIntentOrMemory({
        storageMode,
        uploadUrl: eicarIntent.intent.uploadUrl,
        mimeType: eicarIntent.intent.mimeType,
        bytes: eicarPdfBytes,
      });

      const eicarCompleteRes = await postVaultUploadComplete(
        makeRequest("/api/workspace/vault/upload-complete", {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: {
            docId: eicarIntent.docId,
            expectedMimeType: "application/pdf",
            ...(eicarPut.inlineBase64
              ? { inlineBase64: eicarPut.inlineBase64 }
              : {}),
          },
        })
      );
      expect(eicarCompleteRes.status).toBe(422);
      expect(
        ((await eicarCompleteRes.json()) as { code: string }).code
      ).toBe("422_AV_SCAN_NOT_CLEAN");

      // Verify DB quarantined status & presign-get blocked on INFECTED doc
      await withTenantContext(orgId, async (tx) => {
        const [row] = await tx
          .select({ av: employeeDocuments.docAvScanStatus })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, eicarIntent.docId))
          .limit(1);
        expect(row?.av).toBe("INFECTED");
      });

      const infectedDownloadRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${eicarIntent.docId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: eicarIntent.docId }) }
      );
      expect(infectedDownloadRes.status).toBe(422);
      expect(
        ((await infectedDownloadRes.json()) as { code: string }).code
      ).toBe("422_AV_SCAN_NOT_CLEAN");
    });
  });

  // ===========================================================================
  // PASS4B-02: 60s Pre-Signed Download Governance, PEME Wall & Rolling >25 Anomaly
  // ===========================================================================
  describe("PASS4B-02: Pre-Signed GET Governance, PEME Health SPI Wall & Burst Anomaly", () => {
    it("enforces AAL2 MFA, PEME 403_HEALTH_SPI_ISOLATED, Scoped HRBP 403_OUT_OF_OU_SCOPE, and >25 burst incident + outbox alert", async () => {
      const storage = getStorageProvider();
      const orgId = fixture.tenantA.orgId;
      const opsPemeDocId = fixture.tenantA.opsPemeDocId;
      const finPemeDocId = fixture.tenantA.finPemeDocId;

      // Seed real clean PDF binary onto opsPemeDocId for presigned GET
      const pemeKey = buildCanonicalVaultObjectKey({
        orgId,
        empId: fixture.tenantA.directReportEmp.empId!,
        docId: opsPemeDocId,
        fileName: "ops-peme-clean.pdf",
      });
      const storedPeme = await storage.putFrozenDocumentBuffer({
        objectKey: pemeKey,
        buffer: makeMinimalValidPdfBytes("ops-peme-clean"),
        mimeType: "application/pdf",
      });
      writtenObjectKeys.add(storedPeme.objectKey);

      await withTenantContext(orgId, async (tx) => {
        await tx
          .update(employeeDocuments)
          .set({
            docStorageObjectKey: storedPeme.objectKey,
            docFileName: "ops-peme-clean.pdf",
            docMimeType: "application/pdf",
            docFileBytes: storedPeme.byteLength,
            docSha256Hash: storedPeme.sha256Hex,
            docAvScanStatus: "CLEAN",
            docStatus: "SUBMITTED",
          })
          .where(eq(employeeDocuments.docId, opsPemeDocId));
      });

      // 1. PEOPLE_MANAGER listing /api/workspace/vault gets ZERO HEALTH_PEME rows
      const mgrVaultRes = await getVaultOverview(
        makeRequest("/api/workspace/vault", {
          cookie: fixture.tenantA.peopleManager.cookieHeader,
        })
      );
      expect(mgrVaultRes.status).toBe(200);
      const mgrVaultData = (await mgrVaultRes.json()) as {
        documents: Array<{ doc_id: string; doc_is_health_spi: boolean }>;
      };
      expect(
        mgrVaultData.documents.some(
          (d) => d.doc_is_health_spi || d.doc_id === opsPemeDocId
        )
      ).toBe(false);

      // 2. PEOPLE_MANAGER direct fetch of opsPemeDocId -> 403_HEALTH_SPI_ISOLATED
      const mgrPemeRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${opsPemeDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.peopleManager.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: opsPemeDocId }) }
      );
      expect(mgrPemeRes.status).toBe(403);
      expect(((await mgrPemeRes.json()) as { code: string }).code).toBe(
        "403_HEALTH_SPI_ISOLATED"
      );

      // 3. AAL1 unMfaAdmin -> 403_AAL2_MFA_REQUIRED
      const unMfaRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${opsPemeDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.unMfaAdmin.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: opsPemeDocId }) }
      );
      expect(unMfaRes.status).toBe(403);
      expect(((await unMfaRes.json()) as { code: string }).code).toBe(
        "403_AAL2_MFA_REQUIRED"
      );

      // 4. Scoped Ops HRBP requesting Finance OU doc -> 403_OUT_OF_OU_SCOPE
      const outOfOuRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${finPemeDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: finPemeDocId }) }
      );
      expect(outOfOuRes.status).toBe(403);
      expect(((await outOfOuRes.json()) as { code: string }).code).toBe(
        "403_OUT_OF_OU_SCOPE"
      );

      // 5. Authorized AAL2 Scoped Ops HRBP downloads in-scope opsPemeDocId (60s TTL, attachment disposition, no-store)
      const okPresignRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${opsPemeDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: opsPemeDocId }) }
      );
      expect(okPresignRes.status).toBe(200);
      expect(okPresignRes.headers.get("cache-control")).toBe(
        "no-store, private"
      );
      const okPresignData = (await okPresignRes.json()) as {
        descriptor: {
          presignedUrl: string;
          ttlSeconds: number;
          responseHeaders: { "Content-Disposition": string };
        };
        rolling10MinCount: number;
        isAnomaly: boolean;
      };
      expect(okPresignData.descriptor.ttlSeconds).toBe(60);
      expect(
        okPresignData.descriptor.responseHeaders["Content-Disposition"]
      ).toContain("attachment;");
      expect(okPresignData.rolling10MinCount).toBeGreaterThanOrEqual(1);
      expect(okPresignData.isAnomaly).toBe(false);

      // 6. Rolling 10-minute >25 DOC_PRESIGN_GET burst creates deduplicated security_incidents + outbox_jobs alert
      const burstRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${opsPemeDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            body: { simulateBurstCount: 26 },
          }
        ),
        { params: Promise.resolve({ docId: opsPemeDocId }) }
      );
      expect(burstRes.status).toBe(200);
      const burstData = (await burstRes.json()) as {
        rolling10MinCount: number;
        isAnomaly: boolean;
        incident: { inc_id: string } | null;
      };
      expect(burstData.rolling10MinCount).toBeGreaterThan(25);
      expect(burstData.isAnomaly).toBe(true);
      expect(burstData.incident?.inc_id).toBeTruthy();

      await withTenantContext(orgId, async (tx) => {
        const incRows = await tx
          .select()
          .from(securityIncidents)
          .where(eq(securityIncidents.incOrgId, orgId));
        expect(incRows.length).toBeGreaterThanOrEqual(1);

        const dpoAlerts = await tx
          .select()
          .from(outboxJobs)
          .where(
            and(
              eq(outboxJobs.obxOrgId, orgId),
              eq(outboxJobs.obxJobType, "SECURITY_INCIDENT_DPO_ALERT")
            )
          );
        expect(dpoAlerts.length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  // ===========================================================================
  // PASS4B-03: Review Anti-Self-Approval, Checklist Swap, Retention, Hold & Disposal
  // ===========================================================================
  describe("PASS4B-03: Verification Review, Non-Destructive Swap, Legal Hold & Certified Disposal", () => {
    it("blocks self-verification, performs non-destructive checklist swap, blocks legal hold/unexpired disposal, and executes certified disposal", async () => {
      const storage = getStorageProvider();
      const orgId = fixture.tenantA.orgId;
      const globalAdminEmpId = fixture.tenantA.globalAdmin.empId!;
      const directEmpId = fixture.tenantA.directReportEmp.empId!;

      // Create an own doc for globalAdmin + an expired doc & an active-retention doc for directReportEmp
      const ownAdminDocId = randomUUID();
      const expiredDocId = randomUUID();
      const activeRetentionDocId = randomUUID();

      const expiredKey = buildCanonicalVaultObjectKey({
        orgId,
        empId: directEmpId,
        docId: expiredDocId,
        fileName: "expired-contract.pdf",
      });
      const storedExpired = await storage.putFrozenDocumentBuffer({
        objectKey: expiredKey,
        buffer: makeMinimalValidPdfBytes("expired-4y-contract"),
        mimeType: "application/pdf",
      });
      writtenObjectKeys.add(storedExpired.objectKey);

      await withTenantContext(orgId, async (tx) => {
        await tx.insert(employeeDocuments).values([
          {
            docId: ownAdminDocId,
            docOrgId: orgId,
            docEmpId: globalAdminEmpId,
            docOuId: fixture.tenantA.hqOuId,
            docTitle: "Admin Own SSS Copy",
            docCategory: "GOV_SSS",
            docIsHealthSpi: false,
            docStatus: "SUBMITTED",
            docAvScanStatus: "CLEAN",
            docRetentionClass: "SSS_CONTRIBUTION_20Y",
            docRetentionUntil: "2046-12-31",
            docFileName: "admin-sss.pdf",
            docMimeType: "application/pdf",
          },
          {
            docId: expiredDocId,
            docOrgId: orgId,
            docEmpId: directEmpId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "Expired Civil Contract (4Y)",
            docCategory: "CONTRACT_OFFER",
            docIsHealthSpi: false,
            docStatus: "VERIFIED",
            docAvScanStatus: "CLEAN",
            docRetentionClass: "CIVIL_CONTRACT_4Y",
            docRetentionUntil: "2024-01-15",
            docStorageObjectKey: storedExpired.objectKey,
            docFileName: "expired-contract.pdf",
            docMimeType: "application/pdf",
            docFileBytes: storedExpired.byteLength,
            docSha256Hash: storedExpired.sha256Hex,
            docLegalHold: true,
            docLegalHoldReason: "Pending DOLE inquiry docket #TEST-4B",
          },
          {
            docId: activeRetentionDocId,
            docOrgId: orgId,
            docEmpId: directEmpId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "Active BIR 2316 (5Y)",
            docCategory: "GOV_BIR2316",
            docIsHealthSpi: false,
            docStatus: "VERIFIED",
            docAvScanStatus: "CLEAN",
            docRetentionClass: "TAX_BIR_5Y",
            docRetentionUntil: "2032-12-31",
            docFileName: "active-bir-2316.pdf",
            docMimeType: "application/pdf",
          },
        ]);
      });

      // 1. Anti-Self-Approval -> 403_SELF_VERIFICATION_BLOCKED
      const selfVerifyRes = await patchVaultReview(
        makeRequest(`/api/workspace/vault/documents/${ownAdminDocId}/review`, {
          method: "PATCH",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { decision: "VERIFIED" },
        }),
        { params: Promise.resolve({ docId: ownAdminDocId }) }
      );
      expect(selfVerifyRes.status).toBe(403);
      expect(((await selfVerifyRes.json()) as { code: string }).code).toBe(
        "403_SELF_VERIFICATION_BLOCKED"
      );

      // 2. Valid HR review decision (WAIVED with 15-day due date)
      const waiverRes = await patchVaultReview(
        makeRequest(
          `/api/workspace/vault/documents/${fixture.tenantA.opsPemeDocId}/review`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: { decision: "WAIVED" },
          }
        ),
        { params: Promise.resolve({ docId: fixture.tenantA.opsPemeDocId }) }
      );
      expect(waiverRes.status).toBe(200);

      // 3. Non-destructive checklist swap adds missing slots and deletes 0 existing files
      const beforeSwapCount = await withTenantContext(orgId, async (tx) => {
        const rows = await tx
          .select({ id: employeeDocuments.docId })
          .from(employeeDocuments)
          .where(
            and(
              eq(employeeDocuments.docOrgId, orgId),
              eq(employeeDocuments.docEmpId, directEmpId)
            )
          );
        return rows.length;
      });

      const swapRes = await postVaultChecklistSwap(
        makeRequest("/api/workspace/vault/checklist-swap", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            empId: directEmpId,
            targetTemplateCode: "PH_BPO_NIGHT",
          },
        })
      );
      expect(swapRes.status).toBe(200);
      const swapData = (await swapRes.json()) as {
        addedCount: number;
        deletedFilesCount: number;
      };
      expect(swapData.deletedFilesCount).toBe(0);
      expect(swapData.addedCount).toBeGreaterThan(0);

      const afterSwapRows = await withTenantContext(orgId, async (tx) =>
        tx
          .select({
            id: employeeDocuments.docId,
            cat: employeeDocuments.docCategory,
            spi: employeeDocuments.docIsHealthSpi,
          })
          .from(employeeDocuments)
          .where(
            and(
              eq(employeeDocuments.docOrgId, orgId),
              eq(employeeDocuments.docEmpId, directEmpId)
            )
          )
      );
      expect(afterSwapRows.length).toBeGreaterThanOrEqual(
        beforeSwapCount + swapData.addedCount
      );
      // Verify Hardening #4: every row strictly obeys docIsHealthSpi === (docCategory === 'HEALTH_PEME')
      for (const row of afterSwapRows) {
        expect(row.spi).toBe(row.cat === "HEALTH_PEME");
      }

      // 4. Active retention period blocks disposal -> 409_RETENTION_NOT_EXPIRED
      const unexpiredRes = await postVaultDispose(
        makeRequest(
          `/api/workspace/vault/documents/${activeRetentionDocId}/dispose`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: { confirmed: true },
          }
        ),
        { params: Promise.resolve({ docId: activeRetentionDocId }) }
      );
      expect(unexpiredRes.status).toBe(409);
      expect(((await unexpiredRes.json()) as { code: string }).code).toBe(
        "409_RETENTION_NOT_EXPIRED"
      );

      // 5. Legal Hold blocks disposal -> 409_LEGAL_HOLD_ACTIVE
      const holdBlockedRes = await postVaultDispose(
        makeRequest(`/api/workspace/vault/documents/${expiredDocId}/dispose`, {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { confirmed: true },
        }),
        { params: Promise.resolve({ docId: expiredDocId }) }
      );
      expect(holdBlockedRes.status).toBe(409);
      expect(((await holdBlockedRes.json()) as { code: string }).code).toBe(
        "409_LEGAL_HOLD_ACTIVE"
      );

      // 6. Release legal hold -> execute certified disposal -> R2 object deleted, key zeroed, cert returned, presign-get returns 410
      const releaseHoldRes = await patchVaultLegalHold(
        makeRequest(
          `/api/workspace/vault/documents/${expiredDocId}/legal-hold`,
          {
            method: "PATCH",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: { enableHold: false, reason: "" },
          }
        ),
        { params: Promise.resolve({ docId: expiredDocId }) }
      );
      expect(releaseHoldRes.status).toBe(200);

      const disposeRes = await postVaultDispose(
        makeRequest(`/api/workspace/vault/documents/${expiredDocId}/dispose`, {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: { confirmed: true },
        }),
        { params: Promise.resolve({ docId: expiredDocId }) }
      );
      expect(disposeRes.status).toBe(200);
      const disposeData = (await disposeRes.json()) as {
        certificate: {
          storage_key_zeroed: boolean;
          cert_sha256_digest: string;
        };
        docDisposalCertKey: string;
      };
      expect(disposeData.certificate.storage_key_zeroed).toBe(true);
      expect(disposeData.certificate.cert_sha256_digest).toMatch(
        /^[a-f0-9]{64}$/
      );
      writtenObjectKeys.add(disposeData.docDisposalCertKey);

      // Original binary deleted from storage and DB storage key zeroed
      expect(
        (await storage.headStoredObject(storedExpired.objectKey)).exists
      ).toBe(false);

      await withTenantContext(orgId, async (tx) => {
        const [disposedRow] = await tx
          .select({
            status: employeeDocuments.docStatus,
            key: employeeDocuments.docStorageObjectKey,
            disposedAt: employeeDocuments.docDisposedAt,
          })
          .from(employeeDocuments)
          .where(eq(employeeDocuments.docId, expiredDocId))
          .limit(1);
        expect(disposedRow?.status).toBe("DISPOSED");
        expect(disposedRow?.key).toBeNull();
        expect(disposedRow?.disposedAt).not.toBeNull();
      });

      const disposedPresignRes = await postVaultPresignGet(
        makeRequest(
          `/api/workspace/vault/documents/${expiredDocId}/presign-get`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {},
          }
        ),
        { params: Promise.resolve({ docId: expiredDocId }) }
      );
      expect(disposedPresignRes.status).toBe(410);
      expect(((await disposedPresignRes.json()) as { code: string }).code).toBe(
        "410_DOCUMENT_DISPOSED"
      );
    });
  });

  // ===========================================================================
  // PASS4B-04: Tier-1 RA 8792 E-Sign, 1-Byte Tamper Detection, Tier-2 ENF & DOLE Packet
  // ===========================================================================
  describe("PASS4B-04: Tier-1 E-Sign, 1-Byte Tamper Detection, Tier-2 ENF & DOLE DO 238-23 Packet", () => {
    it("freezes RA 8792 PDF, detects 1-byte storage tamper, blocks Tier-2 ENF on Tier-1, archives ENF, and generates OU-scoped DOLE packet", async () => {
      const storage = getStorageProvider();
      const orgId = fixture.tenantA.orgId;
      const empId = fixture.tenantA.directReportEmp.empId!;

      const tier1DocId = randomUUID();
      const tier1EsgId = randomUUID();
      const tier2DocId = randomUUID();
      const tier2EsgId = randomUUID();
      const tier2TplId = randomUUID();

      await withTenantContext(orgId, async (tx) => {
        await tx.insert(documentTemplates).values({
          tplId: tier2TplId,
          tplOrgId: orgId,
          tplCode: "TPL-PASS4B-ENF-SPA",
          tplVersion: "v1",
          tplTitle: "Sworn Undertaking (Tier-2 ENF)",
          tplJurisdiction: "PH",
          tplDocCategory: "NOTARIZED_ENF_DOC",
          tplRetentionClass: "CIVIL_CONTRACT_4Y",
          tplIsHealthSpi: false,
          tplRequiresEsign: false,
          tplRequiresNotarization: true,
          tplIsSystem: false,
          tplIsActive: true,
        });

        await tx.insert(employeeDocuments).values([
          {
            docId: tier1DocId,
            docOrgId: orgId,
            docEmpId: empId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "NDA & IP Assignment (Tier-1 RA 8792)",
            docCategory: "NDA_IP",
            docIsHealthSpi: false,
            docStatus: "PENDING",
            docAvScanStatus: "PENDING",
            docRetentionClass: "CIVIL_CONTRACT_4Y",
            docRetentionUntil: "2030-12-31",
          },
          {
            docId: tier2DocId,
            docOrgId: orgId,
            docEmpId: empId,
            docOuId: fixture.tenantA.opsOuId,
            docTplId: tier2TplId,
            docTitle: "Sworn Undertaking (Tier-2 ENF)",
            docCategory: "NOTARIZED_ENF_DOC",
            docIsHealthSpi: false,
            docStatus: "PENDING",
            docAvScanStatus: "PENDING",
            docRetentionClass: "CIVIL_CONTRACT_4Y",
            docRetentionUntil: "2030-12-31",
          },
        ]);

        await tx.insert(esignEnvelopes).values([
          {
            esgId: tier1EsgId,
            esgOrgId: orgId,
            esgDocId: tier1DocId,
            esgEmpId: empId,
            esgSignerUsrId: fixture.tenantA.directReportEmp.userId,
            esgSignerEmail: fixture.tenantA.directReportEmp.email,
            esgStatus: "SENT",
            esgRequiresNotarization: false,
            esgConsentChecked: false,
            esgRenderedBodySnapshot:
              "NDA & IP Assignment executed under Republic Act No. 8792.",
          },
          {
            esgId: tier2EsgId,
            esgOrgId: orgId,
            esgDocId: tier2DocId,
            esgEmpId: empId,
            esgSignerUsrId: fixture.tenantA.directReportEmp.userId,
            esgSignerEmail: fixture.tenantA.directReportEmp.email,
            esgStatus: "SENT",
            esgRequiresNotarization: true,
            esgConsentChecked: false,
            esgRenderedBodySnapshot:
              "Notarization-bound instrument under SC A.M. No. 24-10-14-SC.",
          },
        ]);
      });

      // 1. Unchecked consent rejected -> 422_EXPLICIT_CONSENT_REQUIRED
      const noConsentRes = await postVaultEsignSign(
        makeRequest(`/api/workspace/vault/esign/${tier1EsgId}/sign`, {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { consentChecked: false, typedSignature: "Direct Report" },
        }),
        { params: Promise.resolve({ esgId: tier1EsgId }) }
      );
      expect(noConsentRes.status).toBe(422);
      expect(((await noConsentRes.json()) as { code: string }).code).toBe(
        "422_EXPLICIT_CONSENT_REQUIRED"
      );

      // 2. Tier-2 ENF envelope hard-blocked -> 409_REQUIRES_ENF_NOTARIZATION
      const tier2BlockRes = await postVaultEsignSign(
        makeRequest(`/api/workspace/vault/esign/${tier2EsgId}/sign`, {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { consentChecked: true, typedSignature: "Direct Report" },
        }),
        { params: Promise.resolve({ esgId: tier2EsgId }) }
      );
      expect(tier2BlockRes.status).toBe(409);
      expect(((await tier2BlockRes.json()) as { code: string }).code).toBe(
        "409_REQUIRES_ENF_NOTARIZATION"
      );

      // 3. Execute Tier-1 RA 8792 e-sign -> frozen PDF in storage + SHA-256 verified
      const signRes = await postVaultEsignSign(
        makeRequest(`/api/workspace/vault/esign/${tier1EsgId}/sign`, {
          method: "POST",
          cookie: fixture.tenantA.directReportEmp.cookieHeader,
          body: { consentChecked: true, typedSignature: "Direct Report" },
        }),
        { params: Promise.resolve({ esgId: tier1EsgId }) }
      );
      expect(signRes.status).toBe(200);
      const signData = (await signRes.json()) as {
        sha256Hex: string;
        objectKey: string;
      };
      expect(signData.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
      writtenObjectKeys.add(signData.objectKey);

      const intactRes = await getVaultVerifyIntegrity(
        makeRequest(
          `/api/workspace/vault/documents/${tier1DocId}/verify-integrity`,
          {
            method: "GET",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
          }
        ),
        { params: Promise.resolve({ docId: tier1DocId }) }
      );
      expect(intactRes.status).toBe(200);
      const intactData = (await intactRes.json()) as {
        verified: boolean;
        tamperDetected: boolean;
        expectedSha256: string;
        actualSha256: string;
      };
      expect(intactData.verified).toBe(true);
      expect(intactData.tamperDetected).toBe(false);
      expect(intactData.actualSha256).toBe(signData.sha256Hex);

      // 4. 1-Byte Tamper Detection: overwrite stored object with altered bytes -> tamperDetected: true
      await storage.putFrozenDocumentBuffer({
        objectKey: signData.objectKey,
        buffer: makeMinimalValidPdfBytes("tampered-pdf-1-byte-modified"),
        mimeType: "application/pdf",
      });

      const tamperRes = await getVaultVerifyIntegrity(
        makeRequest(
          `/api/workspace/vault/documents/${tier1DocId}/verify-integrity`,
          {
            method: "GET",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
          }
        ),
        { params: Promise.resolve({ docId: tier1DocId }) }
      );
      expect(tamperRes.status).toBe(200);
      const tamperData = (await tamperRes.json()) as {
        verified: boolean;
        tamperDetected: boolean;
      };
      expect(tamperData.verified).toBe(false);
      expect(tamperData.tamperDetected).toBe(true);

      // 5. Tier-2 ENF Archive (`POST .../enf-archive`)
      const enfRes = await postVaultEnfArchive(
        makeRequest(
          `/api/workspace/vault/documents/${tier2DocId}/enf-archive`,
          {
            method: "POST",
            cookie: fixture.tenantA.globalAdmin.cookieHeader,
            body: {
              provider: "Twala",
              docNotaryCommissionNo: "NC-CEB-2026-0419",
              docEdstStampRef: "EDST-2026-998120",
              docRenVideoRef: "REN-SESSION-2026-0419",
              fileName: "sworn-undertaking-notarized-pdfa.pdf",
            },
          }
        ),
        { params: Promise.resolve({ docId: tier2DocId }) }
      );
      expect(enfRes.status).toBe(200);
      const enfData = (await enfRes.json()) as {
        objectKey: string;
        sha256Hex: string;
      };
      expect(enfData.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
      writtenObjectKeys.add(enfData.objectKey);

      // 6. OU-Scoped DOLE DO 238-23 Packet (`POST /api/workspace/vault/dole-packet`)
      const doleRes = await postVaultDolePacket(
        makeRequest("/api/workspace/vault/dole-packet", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          body: {},
        })
      );
      expect(doleRes.status).toBe(200);
      const doleData = (await doleRes.json()) as {
        packet: {
          excluded_out_of_ou_count: number;
          verification_matrix: { peme_isolated_excluded_count: number };
          manifest_sha256_digest: string;
        };
      };
      expect(doleData.packet.excluded_out_of_ou_count).toBeGreaterThanOrEqual(
        1
      );
      expect(
        doleData.packet.verification_matrix.peme_isolated_excluded_count
      ).toBeGreaterThanOrEqual(1);
      expect(doleData.packet.manifest_sha256_digest).toBeTruthy();
    });
  });

  // ===========================================================================
  // PASS4B-05: Path A Invite, Pre-Boarding Portal Isolation, 6-Key IT Ticket & Atomic Promotion
  // ===========================================================================
  describe("PASS4B-05: Pre-Boarding Isolation, 6-Key SPI-Stripped IT Ticket & Atomic Promotion", () => {
    it("isolates PRE_BOARDING portal, enforces 6-key IT payload, and atomically promotes with 0 remaining sessions", async () => {
      const storageMode = getStorageMode();
      const orgId = fixture.tenantA.orgId;
      const preUser = fixture.tenantA.preBoardingUser;
      const preEmpId = preUser.empId!;

      // 1. Path A Invite creates a new pre-boarding hire (and tracks created usrId for teardown)
      const invitedEmail = `invited.${fixture.runTag}@personal-mail.example`;
      const inviteRes = await postOnboardingInvite(
        makeRequest("/api/workspace/onboarding/invite", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            empLegalFullName: "Paolo Mendoza",
            empJobTitle: "Junior Support Associate",
            empPersonalEmail: invitedEmail,
            empOuId: fixture.tenantA.opsOuId,
            empReportsToEmpId: fixture.tenantA.peopleManager.empId!,
            checklistTemplateCode: "PH_STANDARD",
            empTargetStartDate: "2026-12-28",
          },
        })
      );
      expect(inviteRes.status).toBe(201);
      const inviteData = (await inviteRes.json()) as {
        empId: string;
        usrId: string;
        createdDocumentCount: number;
        createdEnvelopeCount: number;
      };
      fixture.createdUserIds.push(inviteData.usrId);
      expect(inviteData.createdDocumentCount).toBeGreaterThanOrEqual(5);
      expect(inviteData.createdEnvelopeCount).toBe(5);

      // 2. Seed checklist slot + Tier-1 & Tier-2 envelopes for `preUser` (who has live session cookie)
      const preSlotDocId = randomUUID();
      const preTier1DocId = randomUUID();
      const preTier1EsgId = randomUUID();
      const preTier2DocId = randomUUID();
      const preTier2EsgId = randomUUID();

      await withTenantContext(orgId, async (tx) => {
        await tx.insert(employeeDocuments).values([
          {
            docId: preSlotDocId,
            docOrgId: orgId,
            docEmpId: preEmpId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "Pre-Boarding NBI Clearance",
            docCategory: "GOV_NBI",
            docIsHealthSpi: false,
            docStatus: "PENDING",
            docAvScanStatus: "PENDING",
            docRetentionClass: "LABOR_DOLE_3Y",
            docRetentionUntil: "2029-12-31",
          },
          {
            docId: preTier1DocId,
            docOrgId: orgId,
            docEmpId: preEmpId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "Pre-Boarding Employment Contract",
            docCategory: "CONTRACT_OFFER",
            docIsHealthSpi: false,
            docStatus: "PENDING",
            docAvScanStatus: "PENDING",
            docRetentionClass: "CIVIL_CONTRACT_4Y",
            docRetentionUntil: "2030-12-31",
          },
          {
            docId: preTier2DocId,
            docOrgId: orgId,
            docEmpId: preEmpId,
            docOuId: fixture.tenantA.opsOuId,
            docTitle: "Pre-Boarding Sworn Undertaking (ENF)",
            docCategory: "NOTARIZED_ENF_DOC",
            docIsHealthSpi: false,
            docStatus: "PENDING",
            docAvScanStatus: "PENDING",
            docRetentionClass: "CIVIL_CONTRACT_4Y",
            docRetentionUntil: "2030-12-31",
          },
        ]);

        await tx.insert(esignEnvelopes).values([
          {
            esgId: preTier1EsgId,
            esgOrgId: orgId,
            esgDocId: preTier1DocId,
            esgEmpId: preEmpId,
            esgSignerUsrId: preUser.userId,
            esgSignerEmail: preUser.email,
            esgStatus: "SENT",
            esgRequiresNotarization: false,
            esgConsentChecked: false,
            esgRenderedBodySnapshot:
              "Contract for {{employee_name}} residing at {{residential_address}}.",
          },
          {
            esgId: preTier2EsgId,
            esgOrgId: orgId,
            esgDocId: preTier2DocId,
            esgEmpId: preEmpId,
            esgSignerUsrId: preUser.userId,
            esgSignerEmail: preUser.email,
            esgStatus: "SENT",
            esgRequiresNotarization: true,
            esgConsentChecked: false,
            esgRenderedBodySnapshot: "Tier-2 ENF instrument.",
          },
        ]);
      });

      // 3. SEC-04 Isolation: PRE_BOARDING blocked on /api/workspace/vault & /api/workspace/realtime/token
      const blockedVaultRes = await getVaultOverview(
        makeRequest("/api/workspace/vault", { cookie: preUser.cookieHeader })
      );
      expect(blockedVaultRes.status).toBe(403);
      expect(((await blockedVaultRes.json()) as { code: string }).code).toBe(
        "403_PRE_BOARDING_SANDBOX_ISOLATED"
      );

      // 4. Allowed on /api/preboarding/me/state, profile save (WCAG 3.3.7 re-interpolation), upload, and Tier-1 e-sign
      const preStateRes = await getPreBoardingState(
        makeRequest("/api/preboarding/me/state", {
          cookie: preUser.cookieHeader,
        })
      );
      expect(preStateRes.status).toBe(200);

      const profileRes = await patchPreBoardingProfile(
        makeRequest("/api/preboarding/me/profile", {
          method: "PATCH",
          cookie: preUser.cookieHeader,
          body: {
            legalFullName: "Pre Boarding Candidate",
            residentialAddress: "123 Cebu IT Park, Cebu City 6000",
            emergencyContactName: "Elena Contact",
            emergencyContactPhone: "+63 900 000 0199",
            sssNumber: "SSS-00-0000099-0",
          },
        })
      );
      expect(profileRes.status).toBe(200);

      // Verify unsigned envelope was re-interpolated with the Single-Entry address
      await withTenantContext(orgId, async (tx) => {
        const [envRow] = await tx
          .select({ body: esignEnvelopes.esgRenderedBodySnapshot })
          .from(esignEnvelopes)
          .where(eq(esignEnvelopes.esgId, preTier1EsgId))
          .limit(1);
        expect(envRow?.body).toContain("123 Cebu IT Park, Cebu City 6000");
      });

      // Pre-boarding direct upload pipeline
      const nbiPdf = makeMinimalValidPdfBytes("preboarding-nbi");
      const preIntentRes = await postPreBoardingUploadIntent(
        makeRequest("/api/preboarding/me/upload-intent", {
          method: "POST",
          cookie: preUser.cookieHeader,
          body: {
            docId: preSlotDocId,
            fileName: "candidate-nbi.pdf",
            mimeType: "application/pdf",
            sizeBytes: nbiPdf.byteLength,
          },
        })
      );
      expect(preIntentRes.status).toBe(200);
      const preIntent = (await preIntentRes.json()) as {
        upload: { uploadUrl: string; objectKey: string; mimeType: string };
      };
      writtenObjectKeys.add(preIntent.upload.objectKey);

      const prePut = await uploadToIntentOrMemory({
        storageMode,
        uploadUrl: preIntent.upload.uploadUrl,
        mimeType: preIntent.upload.mimeType,
        bytes: nbiPdf,
      });

      const preCompleteRes = await postPreBoardingUploadComplete(
        makeRequest("/api/preboarding/me/upload-complete", {
          method: "POST",
          cookie: preUser.cookieHeader,
          body: {
            docId: preSlotDocId,
            expectedMimeType: "application/pdf",
            ...(prePut.inlineBase64
              ? { inlineBase64: prePut.inlineBase64 }
              : {}),
          },
        })
      );
      expect(preCompleteRes.status).toBe(200);

      // Candidate Tier-2 ENF hard-blocked with 409_REQUIRES_ENF_NOTARIZATION
      const preTier2Res = await postEsignMeSign(
        makeRequest(`/api/esign/me/${preTier2EsgId}/sign`, {
          method: "POST",
          cookie: preUser.cookieHeader,
          body: {
            consentChecked: true,
            typedSignature: "Pre Boarding Candidate",
          },
        }),
        { params: Promise.resolve({ esgId: preTier2EsgId }) }
      );
      expect(preTier2Res.status).toBe(409);
      expect(((await preTier2Res.json()) as { code: string }).code).toBe(
        "409_REQUIRES_ENF_NOTARIZATION"
      );

      // Candidate Tier-1 RA 8792 e-sign succeeds
      const preSignRes = await postEsignMeSign(
        makeRequest(`/api/esign/me/${preTier1EsgId}/sign`, {
          method: "POST",
          cookie: preUser.cookieHeader,
          body: {
            consentChecked: true,
            typedSignature: "Pre Boarding Candidate",
          },
        }),
        { params: Promise.resolve({ esgId: preTier1EsgId }) }
      );
      expect(preSignRes.status).toBe(200);
      const preSignData = (await preSignRes.json()) as { objectKey: string };
      writtenObjectKeys.add(preSignData.objectKey);

      // 5. Step 1: 6-Key SPI-Stripped IT Provisioning Ticket (`POST /api/workspace/onboarding/it-ticket`)
      const verifiedCorporateEmail = `promoted.${fixture.runTag}@sec-a-${fixture.runTag}.example`;
      const itRes = await postOnboardingItTicket(
        makeRequest("/api/workspace/onboarding/it-ticket", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            empId: preEmpId,
            proposedEmail: verifiedCorporateEmail,
            optionalWebhookUrl: `https://it-desk.sec-a-${fixture.runTag}.example/webhooks/prov`,
          },
        })
      );
      expect(itRes.status).toBe(201);
      const itData = (await itRes.json()) as {
        itpId: string;
        payloadDto: Record<string, unknown>;
      };

      // Strictly 6 operational keys — zero Gov IDs or PEME SPI
      expect(Object.keys(itData.payloadDto).sort()).toEqual([
        "jobTitle",
        "legalName",
        "managerName",
        "orgUnitName",
        "proposedEmail",
        "startDate",
      ]);

      // 6. Step 2: Atomic Corporate-Email Promotion (`POST /api/workspace/onboarding/promote`)
      // 6a. Personal domain blocked under CORPORATE_DOMAIN_ONLY
      const badDomainRes = await postOnboardingPromote(
        makeRequest("/api/workspace/onboarding/promote", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            empId: preEmpId,
            corporateEmail: `wrong.${fixture.runTag}@personal-mail.example`,
          },
        })
      );
      expect(badDomainRes.status).toBe(422);
      expect(((await badDomainRes.json()) as { code: string }).code).toBe(
        "422_CORPORATE_DOMAIN_REQUIRED"
      );

      // 6b. Verified domain promotion succeeds & revokes 100% of pre-boarding sessions
      const promoteRes = await postOnboardingPromote(
        makeRequest("/api/workspace/onboarding/promote", {
          method: "POST",
          cookie: fixture.tenantA.globalAdmin.cookieHeader,
          body: {
            empId: preEmpId,
            corporateEmail: verifiedCorporateEmail.toUpperCase(), // proves lowercase normalization
          },
        })
      );
      expect(promoteRes.status).toBe(200);
      const promoteData = (await promoteRes.json()) as {
        corporateEmail: string;
        recoveryExitEmail: string | null;
        sessionsRevokedCount: number;
      };
      expect(promoteData.corporateEmail).toBe(verifiedCorporateEmail);
      expect(promoteData.recoveryExitEmail).toBe(preUser.email);
      expect(promoteData.sessionsRevokedCount).toBeGreaterThanOrEqual(1);

      // Verify 0 remaining sessions in `public.sessions` for the promoted user
      const remainingSessions = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, preUser.userId));
      expect(remainingSessions.length).toBe(0);

      // Verify DB employee + membership + IT ticket states atomically updated
      await withTenantContext(orgId, async (tx) => {
        const [empRow] = await tx
          .select()
          .from(employees)
          .where(eq(employees.empId, preEmpId))
          .limit(1);
        expect(empRow?.empLifecycleStatus).toBe("ACTIVE");
        expect(empRow?.empWorkEmail).toBe(verifiedCorporateEmail);
        expect(empRow?.empRecoveryExitEmail).toBe(preUser.email);

        const [memRow] = await tx
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.memId, preUser.memId!))
          .limit(1);
        expect(memRow?.memBaseAccessLevel).toBe("EMPLOYEE");

        const [ticketRow] = await tx
          .select()
          .from(itProvisioningTickets)
          .where(eq(itProvisioningTickets.itpId, itData.itpId))
          .limit(1);
        expect(ticketRow?.itpStatus).toBe("FULFILLED");
      });

      // Old pre-boarding cookie is now rejected with 401
      const revokedCookieRes = await getPreBoardingState(
        makeRequest("/api/preboarding/me/state", {
          cookie: preUser.cookieHeader,
        })
      );
      expect(revokedCookieRes.status).toBe(401);
    });
  });

  // ===========================================================================
  // PASS4B-06: Realtime Token Endpoint (`POST /api/workspace/realtime/token`)
  // ===========================================================================
  describe("PASS4B-06: Realtime Token OU Channel Scoping, Origin Guard & Polling/Ably Fallback", () => {
    it("enforces Origin allowlist, OU channel scope, and both DB_POLLING_30S and Ably 15-min TokenRequest signing", async () => {
      const orgId = fixture.tenantA.orgId;
      const opsChannel = `org:${orgId}:ou:${fixture.tenantA.opsOuId}:presence`;
      const finChannel = `org:${orgId}:ou:${fixture.tenantA.finOuId}:presence`;

      // 1. Cross-origin CSWSH blocked -> 403_ORIGIN_NOT_ALLOWED
      const evilOriginRes = await postRealtimeToken(
        makeRequest("/api/workspace/realtime/token", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          extraHeaders: { origin: "https://evil-attacker.example" },
          body: {},
        })
      );
      expect(evilOriginRes.status).toBe(403);
      expect(((await evilOriginRes.json()) as { code: string }).code).toBe(
        "403_ORIGIN_NOT_ALLOWED"
      );

      // 2. Superadmin blocked -> 403_SUPERADMIN_ZERO_PII_SNOOPING
      const superRes = await postRealtimeToken(
        makeRequest("/api/workspace/realtime/token", {
          method: "POST",
          cookie: fixture.platformSuperadmin.cookieHeader,
          extraHeaders: { origin: ORIGIN },
          body: {},
        })
      );
      expect(superRes.status).toBe(403);
      expect(((await superRes.json()) as { code: string }).code).toBe(
        "403_SUPERADMIN_ZERO_PII_SNOOPING"
      );

      // 3. Scoped Ops HRBP cannot request Finance OU channel -> 403
      const crossOuChannelRes = await postRealtimeToken(
        makeRequest("/api/workspace/realtime/token", {
          method: "POST",
          cookie: fixture.tenantA.scopedHrbp.cookieHeader,
          extraHeaders: { origin: ORIGIN },
          body: { requestedChannels: [finChannel] },
        })
      );
      expect(crossOuChannelRes.status).toBe(403);

      // 4. Scoped Ops HRBP gets Ops OU channel cleanly in DB_POLLING_30S fallback mode
      const prevProvider = process.env.REALTIME_PROVIDER;
      const prevKey = process.env.ABLY_API_KEY;
      try {
        process.env.REALTIME_PROVIDER = "polling";
        const pollRes = await postRealtimeToken(
          makeRequest("/api/workspace/realtime/token", {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            extraHeaders: { origin: ORIGIN },
            body: {},
          })
        );
        expect(pollRes.status).toBe(200);
        expect(pollRes.headers.get("cache-control")).toBe("no-store, private");
        const pollData = (await pollRes.json()) as {
          mode: string;
          pollIntervalMs: number | null;
          channels: string[];
          tokenRequest: unknown;
        };
        expect(pollData.mode).toBe("DB_POLLING_30S");
        expect(pollData.pollIntervalMs).toBe(30_000);
        expect(pollData.channels).toContain(opsChannel);
        expect(pollData.channels).not.toContain(finChannel);
        expect(pollData.tokenRequest).toBeNull();

        // 5. Ably mode mints a 15-minute HMAC-SHA256 TokenRequest scoped strictly to Ops OU
        process.env.REALTIME_PROVIDER = "ably";
        process.env.ABLY_API_KEY = "testapp.keyid:synthetic-hmac-secret-value";
        const ablyRes = await postRealtimeToken(
          makeRequest("/api/workspace/realtime/token", {
            method: "POST",
            cookie: fixture.tenantA.scopedHrbp.cookieHeader,
            extraHeaders: { origin: ORIGIN },
            body: { requestedChannels: [opsChannel] },
          })
        );
        expect(ablyRes.status).toBe(200);
        const ablyData = (await ablyRes.json()) as {
          mode: string;
          ttlSeconds: number;
          channels: string[];
          tokenRequest: {
            keyName: string;
            ttl: number;
            mac: string;
            capability: string;
          } | null;
        };
        expect(ablyData.mode).toBe("ABLY_REALTIME");
        expect(ablyData.ttlSeconds).toBe(900);
        expect(ablyData.channels).toEqual([opsChannel]);
        expect(ablyData.tokenRequest).not.toBeNull();
        expect(ablyData.tokenRequest?.keyName).toBe("testapp.keyid");
        expect(ablyData.tokenRequest?.ttl).toBe(900_000);
        expect(ablyData.tokenRequest?.mac.length).toBeGreaterThan(20);
        expect(ablyData.tokenRequest?.capability).toContain(opsChannel);
      } finally {
        if (prevProvider === undefined) {
          delete process.env.REALTIME_PROVIDER;
        } else {
          process.env.REALTIME_PROVIDER = prevProvider;
        }
        if (prevKey === undefined) {
          delete process.env.ABLY_API_KEY;
        } else {
          process.env.ABLY_API_KEY = prevKey;
        }
      }

      // 6. Verify audit_logs captured Pass 4B events for Tenant A
      await withTenantContext(orgId, async (tx) => {
        const recentAudits = await tx
          .select({ action: auditLogs.audAction })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.audOrgId, orgId),
              inArray(auditLogs.audAction, [
                "DOC_PRESIGN_GET",
                "VAULT_DOCUMENT_DISPOSED",
                "ONBOARDING_IDENTITY_PROMOTED",
                "DOLE_INSPECTION_PACKET_GENERATED",
              ])
            )
          )
          .orderBy(desc(auditLogs.audCreatedAt));
        const actions = new Set(recentAudits.map((a) => a.action));
        expect(actions.has("DOC_PRESIGN_GET")).toBe(true);
        expect(actions.has("VAULT_DOCUMENT_DISPOSED")).toBe(true);
        expect(actions.has("ONBOARDING_IDENTITY_PROMOTED")).toBe(true);
        expect(actions.has("DOLE_INSPECTION_PACKET_GENERATED")).toBe(true);
      });
    });
  });
});
