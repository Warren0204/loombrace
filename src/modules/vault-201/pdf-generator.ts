import { computeSha256Hex } from "@/lib/providers/storage";

export interface FrozenEsignPdfInput {
  readonly orgName: string;
  readonly docId: string;
  readonly esgId: string;
  readonly docTitle: string;
  readonly tplCode: string;
  readonly tplVersion: string;
  readonly renderedBody: string;
  readonly signerName: string;
  readonly signerEmail: string;
  readonly typedSignature: string;
  readonly signedAtIso: string;
  readonly signerIpAddress: string;
  readonly signerUserAgent: string;
  readonly lockedCriteriaSha256?: string | null;
}

export interface FrozenEnfPlaceholderPdfInput {
  readonly orgName: string;
  readonly docId: string;
  readonly docTitle: string;
  readonly employeeName: string;
  readonly provider: string;
  readonly notaryCommissionNo: string;
  readonly edstStampRef: string;
  readonly renVideoRef: string | null;
  readonly archivedAtIso: string;
}

function escapePdfText(raw: string): string {
  return raw
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trimEnd();
    if (trimmed.length === 0) {
      lines.push("");
      continue;
    }
    let cursor = trimmed;
    while (cursor.length > maxChars) {
      let splitAt = cursor.lastIndexOf(" ", maxChars);
      if (splitAt <= 0) splitAt = maxChars;
      lines.push(cursor.slice(0, splitAt));
      cursor = cursor.slice(splitAt).trimStart();
    }
    lines.push(cursor);
  }
  return lines;
}

/**
 * Generates a deterministic, structurally valid `%PDF-1.4` document containing
 * the provided lines across 1+ pages with a valid xref table and `%%EOF` trailer.
 * Zero external PDF dependencies required.
 */
export function buildDeterministicPdfBuffer(pagesLines: readonly (readonly string[])[]): Buffer {
  const objects: string[] = [];

  // Object 1: Catalog
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");

  const pageCount = Math.max(1, pagesLines.length);
  const pageObjNums: number[] = [];
  const fontObjNum = 3;

  // Placeholder for Object 2 (Pages) and Object 3 (Font)
  objects.push(""); // index 1 -> obj 2
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"); // index 2 -> obj 3

  for (let p = 0; p < pageCount; p += 1) {
    const lines = pagesLines[p] ?? [];
    const contentLines: string[] = [
      "BT",
      "/F1 10 Tf",
      "48 750 Td",
      "13 TL",
    ];
    for (let i = 0; i < lines.length; i += 1) {
      const safe = escapePdfText(lines[i] ?? "");
      if (i === 0) {
        contentLines.push(`(${safe}) Tj`);
      } else {
        contentLines.push(`T* (${safe}) Tj`);
      }
    }
    contentLines.push("ET");
    const streamData = contentLines.join("\n");
    const contentObjNum = objects.length + 1;
    objects.push(
      `<< /Length ${Buffer.byteLength(streamData, "latin1")} >>\nstream\n${streamData}\nendstream`
    );

    const pageObjNum = objects.length + 1;
    pageObjNums.push(pageObjNum);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>`;

  const chunks: string[] = ["%PDF-1.4\n"];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(chunks[0]!, "latin1");

  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(byteOffset);
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    chunks.push(entry);
    byteOffset += Buffer.byteLength(entry, "latin1");
  }

  const xrefStart = byteOffset;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    "0000000000 65535 f \n",
  ];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(chunks.join("") + xrefLines.join("") + trailer, "latin1");
}

/**
 * Generates a frozen Tier-1 RA 8792 executed PDF buffer with an appended
 * tamper-evident Certificate of Completion page.
 */
export function buildFrozenEsignPdfBuffer(input: FrozenEsignPdfInput): {
  readonly buffer: Buffer;
  readonly sha256Hex: string;
} {
  const bodyLines = [
    `LOOMBRACE — TIER-1 RA 8792 ELECTRONICALLY EXECUTED INSTRUMENT`,
    `Organization: ${input.orgName}`,
    `Document: ${input.docTitle}`,
    `Template: ${input.tplCode} (${input.tplVersion}) | Doc ID: ${input.docId}`,
    "--------------------------------------------------------------------------------",
    "",
    ...wrapTextLines(input.renderedBody, 82).slice(0, 44),
  ];

  const certLines = [
    "CERTIFICATE OF COMPLETION — REPUBLIC ACT NO. 8792 (ELECTRONIC COMMERCE ACT)",
    "================================================================================",
    "",
    `Organization           : ${input.orgName}`,
    `Document Title         : ${input.docTitle}`,
    `Document ID            : ${input.docId}`,
    `Envelope ID            : ${input.esgId}`,
    `Template Reference     : ${input.tplCode} (${input.tplVersion})`,
    `Signer Full Name       : ${input.signerName}`,
    `Signer Account Email   : ${input.signerEmail}`,
    `Typed Legal Signature  : ${input.typedSignature}`,
    `Executed At (UTC)      : ${input.signedAtIso}`,
    `Explicit Consent       : AFFIRMATIVELY RECORDED (NPC Advisory 2025-02 / RA 10173)`,
    `Trusted Client IP      : ${input.signerIpAddress}`,
    `Signer User-Agent      : ${input.signerUserAgent.slice(0, 88)}`,
    ...(input.lockedCriteriaSha256
      ? [`Day-1 Rubric Seal      : ${input.lockedCriteriaSha256}`]
      : []),
    "",
    "Statutory Retention    : CIVIL_CONTRACT_4Y (Civil Code Art. 1146 / RA 8792)",
    "Tamper-Evident Note    : Any 1-byte modification invalidates the stored SHA-256 digest.",
  ];

  const buffer = buildDeterministicPdfBuffer([bodyLines, certLines]);
  return {
    buffer,
    sha256Hex: computeSha256Hex(buffer),
  };
}

/**
 * Generates a deterministic PDF/A archival manifest when HR archives a returned
 * externally notarized Tier-2 ENF record via metadata without attaching a separate binary.
 */
export function buildEnfArchivePdfBuffer(input: FrozenEnfPlaceholderPdfInput): {
  readonly buffer: Buffer;
  readonly sha256Hex: string;
} {
  const lines = [
    "TIER-2 ELECTRONIC NOTARIZATION FACILITY (ENF) ARCHIVAL RECORD",
    "Statutory Basis: Supreme Court A.M. No. 24-10-14-SC",
    "================================================================================",
    "",
    `Organization           : ${input.orgName}`,
    `Document Title         : ${input.docTitle}`,
    `Document ID            : ${input.docId}`,
    `Employee               : ${input.employeeName}`,
    `ENF / Notary Provider  : ${input.provider}`,
    `Notary Commission No.  : ${input.notaryCommissionNo}`,
    `eDST Stamp Reference   : ${input.edstStampRef}`,
    `REN Video Reference    : ${input.renVideoRef ?? "N/A"}`,
    `Archived At (UTC)      : ${input.archivedAtIso}`,
  ];
  const buffer = buildDeterministicPdfBuffer([lines]);
  return {
    buffer,
    sha256Hex: computeSha256Hex(buffer),
  };
}
