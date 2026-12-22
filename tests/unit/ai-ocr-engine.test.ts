import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  createExternalZdrAiProviderForConfig,
  getAiProvider,
  resolveAiProviderMode,
} from "@/lib/providers/ai";
import {
  AiEngineError,
  analyzeDocumentBufferDeterministic,
  assertDocumentEligibleForAiPrecheck,
  classifyAndMaskExtractedText,
  sanitizeAiFindings,
  validateAiApiEndpoint,
} from "@/lib/workspace/ai-ocr-engine";

// =============================================================================
// Deterministic Pure-Node Test Binary Generators (PNG, JPEG, PDF)
// =============================================================================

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

function buildGrayscalePng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => number,
  textMetadata?: string
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width));
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * (1 + width);
    raw[rowOffset] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      raw[rowOffset + 1 + x] = Math.max(0, Math.min(255, pixelFn(x, y)));
    }
  }
  const compressed = deflateSync(raw);

  const chunks: Buffer[] = [sig, pngChunk("IHDR", ihdr)];
  if (textMetadata) {
    chunks.push(
      pngChunk("tEXt", Buffer.from(`Comment\0${textMetadata}`, "latin1"))
    );
  }
  chunks.push(pngChunk("IDAT", compressed), pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function buildMinimalJpeg(
  width: number,
  height: number,
  scanBytes: Buffer
): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
  ]);
  const sof0 = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ]);
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  ]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app0, sof0, sos, scanBytes, eoi]);
}

function buildTextPdf(
  lines: readonly string[],
  options?: { readonly flate?: boolean }
): Buffer {
  const escaped = lines.map((l) =>
    l.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
  );
  const content = [
    "BT",
    "/F1 12 Tf",
    "48 720 Td",
    ...escaped.map((l, idx) => (idx === 0 ? `(${l}) Tj` : `T* (${l}) Tj`)),
    "ET",
  ].join("\n");

  const streamBody = options?.flate
    ? deflateSync(Buffer.from(content, "latin1"))
    : Buffer.from(content, "latin1");
  const filterDict = options?.flate ? " /Filter /FlateDecode" : "";

  const header = Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n",
    "latin1"
  );
  const obj4Start = Buffer.from(
    `4 0 obj << /Length ${streamBody.byteLength}${filterDict} >>\nstream\n`,
    "latin1"
  );
  const obj4End = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");

  return Buffer.concat([header, obj4Start, streamBody, obj4End]);
}

function buildImageOnlyScannedPdf(): Buffer {
  return Buffer.from(
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> >> endobj\n4 0 obj << /Type /XObject /Subtype /Image /Width 800 /Height 1000 /Length 8 >>\nstream\n12345678\nendstream\nendobj\n%%EOF\n",
    "latin1"
  );
}

describe("Governed 201 AI OCR & Blur Pre-Check Engine (Pure Unit Tests)", () => {
  describe("Document Eligibility Gates", () => {
    const validBase = {
      orgAiFeaturesEnabled: true,
      hasActivePia: true,
      piaEnabledScopes: ["DOC_OCR_BLUR"],
      docIsHealthSpi: false,
      docCategory: "GOV_SSS",
      docAvScanStatus: "CLEAN",
      docStatus: "SUBMITTED",
      docMimeType: "application/pdf",
    };

    it("allows eligible CLEAN non-PEME PDF/PNG/JPEG when org AI & PIA DOC_OCR_BLUR are active", () => {
      const res = assertDocumentEligibleForAiPrecheck(validBase);
      expect(res.eligible).toBe(true);
      expect(res.normalizedMimeType).toBe("application/pdf");
    });

    it("rejects org_ai_features_enabled = false with 403_AI_FEATURES_DISABLED", () => {
      expect(() =>
        assertDocumentEligibleForAiPrecheck({
          ...validBase,
          orgAiFeaturesEnabled: false,
        })
      ).toThrowError(AiEngineError);

      try {
        assertDocumentEligibleForAiPrecheck({
          ...validBase,
          orgAiFeaturesEnabled: false,
        });
      } catch (err) {
        expect((err as AiEngineError).httpStatus).toBe(403);
        expect((err as AiEngineError).code).toBe("403_AI_FEATURES_DISABLED");
      }
    });

    it("rejects missing active PIA or missing DOC_OCR_BLUR scope with 403_AI_PIA_REQUIRED", () => {
      for (const patch of [
        { hasActivePia: false },
        { piaEnabledScopes: ["COMPLIANCE_EXPLAINER"] },
      ]) {
        try {
          assertDocumentEligibleForAiPrecheck({ ...validBase, ...patch });
          expect.unreachable("Should have thrown 403_AI_PIA_REQUIRED");
        } catch (err) {
          expect((err as AiEngineError).httpStatus).toBe(403);
          expect((err as AiEngineError).code).toBe("403_AI_PIA_REQUIRED");
        }
      }
    });

    it("hard-blocks docIsHealthSpi=true and docCategory=HEALTH_PEME with 403_AI_HEALTH_SPI_FORBIDDEN", () => {
      for (const patch of [
        { docIsHealthSpi: true },
        { docCategory: "HEALTH_PEME" },
      ]) {
        try {
          assertDocumentEligibleForAiPrecheck({ ...validBase, ...patch });
          expect.unreachable("Should have thrown 403_AI_HEALTH_SPI_FORBIDDEN");
        } catch (err) {
          expect((err as AiEngineError).httpStatus).toBe(403);
          expect((err as AiEngineError).code).toBe(
            "403_AI_HEALTH_SPI_FORBIDDEN"
          );
        }
      }
    });

    it("rejects DISPOSED docs (410), non-CLEAN AV status (422), and unsupported MIME types (422)", () => {
      const cases: Array<{
        patch: Partial<typeof validBase>;
        status: number;
        code: string;
      }> = [
        {
          patch: { docStatus: "DISPOSED" },
          status: 410,
          code: "410_DOCUMENT_DISPOSED",
        },
        {
          patch: { docAvScanStatus: "PENDING" },
          status: 422,
          code: "422_AV_SCAN_NOT_CLEAN",
        },
        {
          patch: { docAvScanStatus: "INFECTED" },
          status: 422,
          code: "422_AV_SCAN_NOT_CLEAN",
        },
        {
          patch: { docMimeType: "image/svg+xml" },
          status: 422,
          code: "422_UNSUPPORTED_AI_MEDIA_TYPE",
        },
      ];

      for (const tc of cases) {
        try {
          assertDocumentEligibleForAiPrecheck({ ...validBase, ...tc.patch });
          expect.unreachable(`Expected ${tc.code}`);
        } catch (err) {
          expect((err as AiEngineError).httpStatus).toBe(tc.status);
          expect((err as AiEngineError).code).toBe(tc.code);
        }
      }
    });
  });

  describe("PNG Laplacian Sharpness, Blur & Decompression-Bomb Inspector", () => {
    it("grades a sharp high-contrast 600x400 document PNG as CLEAR", () => {
      const sharpPng = buildGrayscalePng(
        600,
        400,
        (x, y) => {
          // Crisp high-contrast synthetic printed text lines
          const inTextLine = y % 20 >= 4 && y % 20 <= 11;
          const inGlyph = x >= 40 && x <= 560 && x % 14 >= 2 && x % 14 <= 7;
          return inTextLine && inGlyph ? 15 : 248;
        },
        "SOCIAL SECURITY SYSTEM SSS FORM E-1 34-1234567-8"
      );

      const res = analyzeDocumentBufferDeterministic({
        buffer: sharpPng,
        mimeType: "image/png",
        expectedCategory: "GOV_SSS",
      });

      expect(res.qualityGrade).toBe("CLEAR");
      expect(res.blurScoreBps).toBeGreaterThanOrEqual(6500);
      expect(res.findings.dimensions).toEqual({ width: 600, height: 400 });
      expect(res.detectedCategory).toBe("GOV_SSS");
      expect(res.categoryMatch).toBe(true);
      expect(res.suggestedDocStatus).toBe("VERIFIED");
      expect(JSON.stringify(res.findings)).not.toContain("34-1234567-8");
    });

    it("grades a flat/blank 600x400 PNG as UNREADABLE with NEEDS_RESUBMISSION", () => {
      const blankPng = buildGrayscalePng(600, 400, () => 242);
      const res = analyzeDocumentBufferDeterministic({
        buffer: blankPng,
        mimeType: "image/png",
        expectedCategory: "GOV_SSS",
      });
      expect(res.qualityGrade).toBe("UNREADABLE");
      expect(res.blurScoreBps).toBeLessThan(2000);
      expect(res.suggestedDocStatus).toBe("NEEDS_RESUBMISSION");
    });

    it("grades a soft smooth-gradient blurry 600x400 PNG as BLURRY", () => {
      const blurryPng = buildGrayscalePng(600, 400, (x, y) =>
        Math.round(128 + 60 * Math.sin(x / 80) * Math.cos(y / 80))
      );
      const res = analyzeDocumentBufferDeterministic({
        buffer: blurryPng,
        mimeType: "image/png",
        expectedCategory: "GOV_SSS",
      });
      expect(["BLURRY", "UNREADABLE"]).toContain(res.qualityGrade);
      expect(res.suggestedDocStatus).toBe("NEEDS_RESUBMISSION");
    });

    it("grades tiny 80x60 PNG and oversized dimension-bomb PNG as UNREADABLE safely", () => {
      const tinyPng = buildGrayscalePng(80, 60, (x, y) =>
        (x + y) % 2 === 0 ? 10 : 240
      );
      const tinyRes = analyzeDocumentBufferDeterministic({
        buffer: tinyPng,
        mimeType: "image/png",
        expectedCategory: "GOV_SSS",
      });
      expect(tinyRes.qualityGrade).toBe("UNREADABLE");

      // Craft a bogus IHDR claiming 20000x20000 pixels (400 MP bomb)
      const bombIhdr = Buffer.alloc(13);
      bombIhdr.writeUInt32BE(20_000, 0);
      bombIhdr.writeUInt32BE(20_000, 4);
      bombIhdr[8] = 8;
      bombIhdr[9] = 0;
      const bombPng = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk("IHDR", bombIhdr),
        pngChunk("IEND", Buffer.alloc(0)),
      ]);
      const bombRes = analyzeDocumentBufferDeterministic({
        buffer: bombPng,
        mimeType: "image/png",
        expectedCategory: "GOV_SSS",
      });
      expect(bombRes.qualityGrade).toBe("UNREADABLE");
      expect(bombRes.blurScoreBps).toBe(0);
    });
  });

  describe("JPEG SOF Parsing & Structural Density Inspector", () => {
    it("distinguishes tiny (<120x120 UNREADABLE), low-res (<400x300 BLURRY), and high-res structured CLEAR JPEGs", () => {
      const tinyJpeg = buildMinimalJpeg(96, 80, Buffer.alloc(400, 0x42));
      expect(
        analyzeDocumentBufferDeterministic({
          buffer: tinyJpeg,
          mimeType: "image/jpeg",
          expectedCategory: "GOV_TIN_BIR1902",
        }).qualityGrade
      ).toBe("UNREADABLE");

      const lowResJpeg = buildMinimalJpeg(160, 120, Buffer.alloc(2_500, 0x5a));
      const lowResResult = analyzeDocumentBufferDeterministic({
        buffer: lowResJpeg,
        mimeType: "image/jpeg",
        expectedCategory: "GOV_TIN_BIR1902",
      });
      expect(lowResResult.qualityGrade).toBe("BLURRY");
      expect(lowResResult.findings.dimensions).toEqual({
        width: 160,
        height: 120,
      });
      expect(lowResResult.suggestedDocStatus).toBe("NEEDS_RESUBMISSION");

      // Deterministic pseudo-random high-entropy scan payload (~0.09 B/px on 800x600)
      const scanBuf = Buffer.alloc(44_000);
      let state = 0x12345678;
      for (let i = 0; i < scanBuf.length; i += 1) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        scanBuf[i] = (state >>> 24) & 0xff;
      }
      const clearJpeg = buildMinimalJpeg(800, 600, scanBuf);
      const clearResult = analyzeDocumentBufferDeterministic({
        buffer: clearJpeg,
        mimeType: "image/jpeg",
        expectedCategory: "GOV_TIN_BIR1902",
      });
      expect(clearResult.qualityGrade).toBe("CLEAR");
      expect(clearResult.findings.dimensions).toEqual({
        width: 800,
        height: 600,
      });
    });
  });

  describe("PDF Text Extraction, PH Statutory Pattern Classification & Deep PII Masking", () => {
    it("extracts uncompressed & FlateDecode PDF text, classifies PH 201 categories, and strictly masks raw gov ID digits", () => {
      const sssPdf = buildTextPdf([
        "REPUBLIC OF THE PHILIPPINES",
        "SOCIAL SECURITY SYSTEM — SSS FORM E-1",
        "Member Reference: 34-9876543-2",
        "PhilHealth Reference: 12-345678901-2",
        "Pag-IBIG MID: 1234-5678-9012",
      ]);

      const sssResult = analyzeDocumentBufferDeterministic({
        buffer: sssPdf,
        mimeType: "application/pdf",
        expectedCategory: "GOV_SSS",
      });

      expect(sssResult.qualityGrade).toBe("CLEAR");
      expect(sssResult.detectedCategory).toBe("GOV_SSS");
      expect(sssResult.categoryMatch).toBe(true);
      expect(sssResult.suggestedDocStatus).toBe("VERIFIED");
      expect(sssResult.findings.maskedIndicators).toContain(
        "SSS number format detected (**-*******-*)"
      );
      expect(sssResult.findings.maskedIndicators).toContain(
        "PhilHealth number format detected (**-*********-*)"
      );
      expect(sssResult.findings.maskedIndicators).toContain(
        "Pag-IBIG MID format detected (****-****-****)"
      );

      const serialized = JSON.stringify(sssResult.findings);
      expect(serialized).not.toContain("34-9876543-2");
      expect(serialized).not.toContain("12-345678901-2");
      expect(serialized).not.toContain("1234-5678-9012");

      // FlateDecode compressed BIR Form 1902 / TIN PDF
      const tinPdf = buildTextPdf(
        [
          "BUREAU OF INTERNAL REVENUE",
          "BIR FORM 1902 — TAXPAYER IDENTIFICATION NUMBER REGISTRATION",
          "Assigned TIN: 456-789-012-000",
        ],
        { flate: true }
      );
      const tinResult = analyzeDocumentBufferDeterministic({
        buffer: tinPdf,
        mimeType: "application/pdf",
        expectedCategory: "GOV_TIN_BIR1902",
      });
      expect(tinResult.qualityGrade).toBe("CLEAR");
      expect(tinResult.detectedCategory).toBe("GOV_TIN_BIR1902");
      expect(tinResult.categoryMatch).toBe(true);
      expect(tinResult.suggestedDocStatus).toBe("VERIFIED");
      expect(tinResult.findings.maskedIndicators).toContain(
        "TIN format detected (***-***-***-000)"
      );
      expect(JSON.stringify(tinResult.findings)).not.toContain("456-789-012");
    });

    it("flags category mismatch, scanned image-only PDFs (BORDERLINE / null), and NBI 1-year expiry warnings", () => {
      const sssPdf = buildTextPdf([
        "SOCIAL SECURITY SYSTEM",
        "SSS FORM E-1 MEMBER RECORD 34-1112223-4",
      ]);
      const mismatch = analyzeDocumentBufferDeterministic({
        buffer: sssPdf,
        mimeType: "application/pdf",
        expectedCategory: "GOV_NBI",
      });
      expect(mismatch.detectedCategory).toBe("GOV_SSS");
      expect(mismatch.categoryMatch).toBe(false);
      expect(mismatch.findings.categoryMismatch).toBe(true);
      expect(mismatch.suggestedDocStatus).toBe("NEEDS_RESUBMISSION");

      const scannedPdf = buildImageOnlyScannedPdf();
      const scannedRes = analyzeDocumentBufferDeterministic({
        buffer: scannedPdf,
        mimeType: "application/pdf",
        expectedCategory: "GOV_PSA",
      });
      expect(scannedRes.qualityGrade).toBe("BORDERLINE");
      expect(scannedRes.suggestedDocStatus).toBeNull();

      const expiredNbiPdf = buildTextPdf([
        "NATIONAL BUREAU OF INVESTIGATION",
        "NBI CLEARANCE — NO RECORD ON FILE",
        "VALID UNTIL: 2025-02-01",
      ]);
      const nbiRes = analyzeDocumentBufferDeterministic({
        buffer: expiredNbiPdf,
        mimeType: "application/pdf",
        expectedCategory: "GOV_NBI",
        referenceNow: new Date("2026-06-01T00:00:00Z"),
      });
      expect(nbiRes.detectedCategory).toBe("GOV_NBI");
      expect(nbiRes.findings.expiryWarning).toContain("expired on 2025-02-01");
      expect(nbiRes.suggestedDocStatus).toBe("NEEDS_RESUBMISSION");
    });

    it("deeply scrubs raw SSS, TIN, PhilHealth, and Pag-IBIG digits across every findings string field", () => {
      const dirty = sanitizeAiFindings({
        mediaFormat: "PDF",
        dimensions: { width: 612, height: 792 },
        pageCount: 1,
        readableTextDetected: true,
        extractedTextLength: 100,
        categoryMismatch: false,
        expectedCategory: "GOV_SSS",
        detectedCategory: "GOV_SSS",
        expiryWarning: "Expired ref 34-5556667-8 and 123-456-789-000",
        maskedIndicators: ["Raw leak 12-345678901-2"],
        reuploadGuidance: ["Check HDMF 4321-8765-1098 and 987654321012"],
        advisoryReason: "Echoed TIN 999-888-777-000",
        zeroRawSpiGuarantee: true,
      });

      const json = JSON.stringify(dirty);
      expect(json).not.toContain("34-5556667-8");
      expect(json).not.toContain("123-456-789-000");
      expect(json).not.toContain("12-345678901-2");
      expect(json).not.toContain("4321-8765-1098");
      expect(json).not.toContain("987654321012");
      expect(json).not.toContain("999-888-777-000");
      expect(dirty.zeroRawSpiGuarantee).toBe(true);

      const classified = classifyAndMaskExtractedText({
        extractedText: "BIR 2316 CERTIFICATE OF COMPENSATION PAYMENT 111-222-333-000",
        expectedCategory: "GOV_BIR2316",
      });
      expect(classified.detectedCategory).toBe("GOV_BIR2316");
      expect(classified.categoryMatch).toBe(true);
    });
  });

  describe("Swappable AI Provider & External ZDR SSRF Guards", () => {
    it("defaults lazily to deterministic provider and blocks SSRF/HTTP/credentialed endpoints on external_zdr", async () => {
      expect(resolveAiProviderMode()).toBe("deterministic");
      expect(getAiProvider("deterministic").mode).toBe("deterministic");

      for (const badUrl of [
        "http://ocr.vendor.example/v1/analyze",
        "https://127.0.0.1/v1/analyze",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost:8443/analyze",
        "https://[::1]/analyze",
        "https://user:secret@ocr.vendor.example/v1/analyze",
      ]) {
        expect(() => validateAiApiEndpoint(badUrl)).toThrowError(AiEngineError);
      }

      const okEndpoint = validateAiApiEndpoint(
        "https://ocr.vendor.example/v1/analyze"
      );
      expect(okEndpoint.hostname).toBe("ocr.vendor.example");

      // External ZDR provider must hard-refuse HEALTH_PEME prior to any network call
      const external = createExternalZdrAiProviderForConfig({
        endpoint: "https://ocr.vendor.example/v1/analyze",
        apiKey: "synthetic-test-key",
        model: "vision-zdr-test",
      });
      await expect(
        external.analyzeDocument({
          buffer: buildTextPdf(["MEDICAL CLEARANCE"]),
          mimeType: "application/pdf",
          expectedCategory: "HEALTH_PEME",
          docIsHealthSpi: true,
        })
      ).rejects.toMatchObject({
        httpStatus: 403,
        code: "403_AI_HEALTH_SPI_FORBIDDEN",
      });
    });
  });
});
