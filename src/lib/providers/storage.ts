import { createHash, randomBytes } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ModuleError } from "@/modules/shared/http";

export const PRESIGN_TTL_SECONDS = 60;

export const ALLOWED_VAULT_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export type AllowedVaultMimeType = (typeof ALLOWED_VAULT_MIME_TYPES)[number];
export type StorageMode = "s3" | "memory";

const ALLOWED_EXTENSIONS_BY_MIME: Record<AllowedVaultMimeType, readonly string[]> = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
};

const DANGEROUS_EXTENSIONS = new Set([
  ".svg",
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
  ".zip",
  ".rar",
  ".7z",
  ".gz",
  ".tar",
  ".tgz",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".ps1",
  ".js",
  ".mjs",
  ".cjs",
  ".php",
  ".py",
  ".msi",
  ".jar",
]);

// Known SHA-256 of the standard 68-byte EICAR antivirus test file
const EICAR_CANONICAL_SHA256 =
  "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f";

// Dynamically constructed byte signature for EICAR substring scanning (kept as numeric
// codes so local endpoint antivirus never quarantines this TypeScript source file).
const EICAR_MARKER_BYTES = Buffer.from([
  0x45, 0x49, 0x43, 0x41, 0x52, 0x2d, 0x53, 0x54, 0x41, 0x4e, 0x44, 0x41, 0x52,
  0x44, 0x2d, 0x41, 0x4e, 0x54, 0x49, 0x56, 0x49, 0x52, 0x55, 0x53, 0x2d, 0x54,
  0x45, 0x53, 0x54, 0x2d, 0x46, 0x49, 0x4c, 0x45,
]);

export interface PresignedUploadUrlInput {
  readonly orgId: string;
  readonly empId: string;
  readonly docId: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly maxFileBytes: number;
}

export interface PresignedUploadUrlResult {
  readonly storageMode: StorageMode;
  readonly objectKey: string;
  readonly safeFileName: string;
  readonly mimeType: AllowedVaultMimeType;
  readonly uploadUrl: string;
  readonly method: "PUT";
  readonly ttlSeconds: 60;
  readonly expiresAtUtc: string;
  readonly requiredHeaders: {
    readonly "Content-Type": AllowedVaultMimeType;
  };
}

export interface InspectUploadedObjectInput {
  readonly objectKey: string;
  readonly expectedMimeType: string;
  readonly maxFileBytes: number;
}

export interface InspectUploadedObjectResult {
  readonly objectKey: string;
  readonly detectedMimeType: AllowedVaultMimeType;
  readonly byteLength: number;
  readonly sha256Hex: string;
  readonly avScanStatus: "CLEAN" | "INFECTED";
  readonly scanNotes: string;
}

export interface PresignedDownloadUrlInput {
  readonly objectKey: string;
  readonly downloadFileName: string;
  readonly mimeType: string;
}

export interface PresignedDownloadUrlResult {
  readonly storageMode: StorageMode;
  readonly presignedUrl: string;
  readonly ttlSeconds: 60;
  readonly expiresAtUtc: string;
  readonly responseHeaders: {
    readonly "Cache-Control": "no-store, private";
    readonly "Content-Disposition": string;
    readonly "Content-Type": string;
    readonly "X-Content-Type-Options": "nosniff";
  };
}

export interface PutFrozenDocumentInput {
  readonly objectKey: string;
  readonly buffer: Buffer;
  readonly mimeType: string;
}

export interface PutFrozenDocumentResult {
  readonly storageMode: StorageMode;
  readonly objectKey: string;
  readonly byteLength: number;
  readonly sha256Hex: string;
}

export interface StorageProvider {
  readonly mode: StorageMode;
  createPresignedUploadUrl(
    input: PresignedUploadUrlInput
  ): Promise<PresignedUploadUrlResult>;
  inspectAndScanUploadedObject(
    input: InspectUploadedObjectInput
  ): Promise<InspectUploadedObjectResult>;
  createPresignedDownloadUrl(
    input: PresignedDownloadUrlInput
  ): Promise<PresignedDownloadUrlResult>;
  putFrozenDocumentBuffer(
    input: PutFrozenDocumentInput
  ): Promise<PutFrozenDocumentResult>;
  getStoredObjectBuffer(objectKey: string): Promise<{
    readonly buffer: Buffer;
    readonly mimeType: string | null;
  }>;
  rehashStoredObject(objectKey: string): Promise<{
    readonly sha256Hex: string;
    readonly byteLength: number;
  }>;
  deleteStoredObject(objectKey: string): Promise<void>;
  headStoredObject(objectKey: string): Promise<{
    readonly exists: boolean;
    readonly byteLength: number | null;
  }>;
}

interface MemoryStoredObject {
  readonly buffer: Buffer;
  readonly mimeType: string;
  readonly updatedAtIso: string;
}

interface GlobalStorageCache {
  __loombraceS3Client?: S3Client;
  __loombraceS3ConfigKey?: string;
  __loombraceMemoryObjects?: Map<string, MemoryStoredObject>;
}

const globalStorage = globalThis as unknown as GlobalStorageCache;

function getMemoryBucketMap(): Map<string, MemoryStoredObject> {
  if (!globalStorage.__loombraceMemoryObjects) {
    globalStorage.__loombraceMemoryObjects = new Map<string, MemoryStoredObject>();
  }
  return globalStorage.__loombraceMemoryObjects;
}

interface ResolvedS3Config {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
}

function resolveS3Config(): ResolvedS3Config | null {
  const endpoint = process.env.S3_ENDPOINT?.trim() ?? "";
  const bucket = process.env.S3_BUCKET?.trim() ?? "";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() ?? "";

  if (
    !endpoint ||
    !bucket ||
    !accessKeyId ||
    !secretAccessKey ||
    secretAccessKey.startsWith("change_me_")
  ) {
    return null;
  }

  return {
    endpoint,
    region: process.env.S3_REGION?.trim() || "auto",
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle:
      (process.env.S3_FORCE_PATH_STYLE ?? "false").trim().toLowerCase() === "true",
  };
}

export function getStorageMode(): StorageMode {
  return resolveS3Config() ? "s3" : "memory";
}

function getOrCreateS3Client(cfg: ResolvedS3Config): S3Client {
  const cacheKey = `${cfg.endpoint}|${cfg.bucket}|${cfg.region}|${cfg.forcePathStyle}`;
  if (
    globalStorage.__loombraceS3Client &&
    globalStorage.__loombraceS3ConfigKey === cacheKey
  ) {
    return globalStorage.__loombraceS3Client;
  }

  const client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });

  globalStorage.__loombraceS3Client = client;
  globalStorage.__loombraceS3ConfigKey = cacheKey;
  return client;
}

export function sanitizeVaultFileName(rawName: string): string {
  const baseName = rawName
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/[\x00-\x1f\x7f"';]/g, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9._-]/g, "_") ?? "";

  return baseName.slice(0, 128);
}

export function sanitizeRfc6266Filename(rawName: string): string {
  const cleaned = sanitizeVaultFileName(rawName);
  return cleaned.length > 0 ? cleaned : "document.bin";
}

function assertValidMimeAndFileName(
  fileName: string,
  mimeType: string
): { readonly safeName: string; readonly normalizedMime: AllowedVaultMimeType } {
  const safeName = sanitizeVaultFileName(fileName);
  const lowerName = safeName.toLowerCase();
  const normalizedMime = mimeType.trim().toLowerCase();

  if (!safeName || safeName.startsWith(".") || safeName.includes("..")) {
    throw new ModuleError(
      422,
      "422_INVALID_FILE_TYPE",
      "Filename is missing or contains forbidden path traversal characters."
    );
  }

  const dotSegments = lowerName.split(".");
  if (dotSegments.length < 2) {
    throw new ModuleError(
      422,
      "422_INVALID_FILE_TYPE",
      "Uploaded file must include a valid .pdf, .png, .jpg, or .jpeg extension."
    );
  }

  const hasDangerousSegment = dotSegments
    .slice(1)
    .some((seg) => DANGEROUS_EXTENSIONS.has(`.${seg}`));

  if (
    hasDangerousSegment ||
    !(ALLOWED_VAULT_MIME_TYPES as readonly string[]).includes(normalizedMime)
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_FILE_TYPE",
      `422 Unprocessable Entity (422_INVALID_FILE_TYPE): "${safeName}" (${normalizedMime || "unknown MIME"}) rejected. Only PDF, PNG, and JPEG are allowed — SVG, HTML, archives, and executables are blocked.`
    );
  }

  const typedMime = normalizedMime as AllowedVaultMimeType;
  const ext = `.${dotSegments[dotSegments.length - 1]}`;
  if (!ALLOWED_EXTENSIONS_BY_MIME[typedMime].includes(ext)) {
    throw new ModuleError(
      422,
      "422_MAGIC_BYTE_MISMATCH",
      `422 Unprocessable Entity (422_MAGIC_BYTE_MISMATCH): Extension "${ext}" does not match declared MIME type "${typedMime}".`
    );
  }

  return { safeName, normalizedMime: typedMime };
}

export function buildCanonicalVaultObjectKey(params: {
  readonly orgId: string;
  readonly empId: string;
  readonly docId: string;
  readonly fileName: string;
}): string {
  const safeName = sanitizeRfc6266Filename(params.fileName);
  return `tenants/${params.orgId}/employees/${params.empId}/docs/${params.docId}/${safeName}`;
}

export function buildDisposalCertificateObjectKey(params: {
  readonly orgId: string;
  readonly empId: string;
  readonly docId: string;
}): string {
  return `tenants/${params.orgId}/employees/${params.empId}/disposal-certs/${params.docId}.json`;
}

export function computeSha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function hasPdfMagic(buf: Buffer): boolean {
  return (
    buf.byteLength >= 5 &&
    buf[0] === 0x25 && // %
    buf[1] === 0x50 && // P
    buf[2] === 0x44 && // D
    buf[3] === 0x46 && // F
    buf[4] === 0x2d // -
  );
}

function hasPngMagic(buf: Buffer): boolean {
  return (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function hasJpegMagic(buf: Buffer): boolean {
  return (
    buf.byteLength >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  );
}

function isArchiveOrExecutableMagic(buf: Buffer): boolean {
  if (buf.byteLength < 2) return false;
  // ZIP / OOXML / Archive bombs (PK\x03\x04 or PK\x05\x06)
  if (
    buf.byteLength >= 4 &&
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06))
  ) {
    return true;
  }
  // GZIP (1F 8B)
  if (buf[0] === 0x1f && buf[1] === 0x8b) return true;
  // 7-Zip (37 7A BC AF 27 1C)
  if (
    buf.byteLength >= 6 &&
    buf[0] === 0x37 &&
    buf[1] === 0x7a &&
    buf[2] === 0xbc &&
    buf[3] === 0xaf &&
    buf[4] === 0x27 &&
    buf[5] === 0x1c
  ) {
    return true;
  }
  // Windows PE / DOS executable (MZ)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF executable (\x7fELF)
  if (
    buf.byteLength >= 4 &&
    buf[0] === 0x7f &&
    buf[1] === 0x45 &&
    buf[2] === 0x4c &&
    buf[3] === 0x46
  ) {
    return true;
  }
  return false;
}

function inspectPdfStructuralSafety(buf: Buffer): {
  readonly validStructure: boolean;
  readonly hasActiveScript: boolean;
  readonly reason: string | null;
} {
  const latin1 = buf.toString("latin1");

  if (!latin1.includes("%%EOF")) {
    return {
      validStructure: false,
      hasActiveScript: false,
      reason: "Malformed PDF missing %%EOF trailer.",
    };
  }

  // Detect excessively nested PDF dictionary structures (parser bomb guard)
  let depth = 0;
  let maxDepth = 0;
  for (let i = 0; i < latin1.length - 1; i += 1) {
    const ch = latin1.charCodeAt(i);
    const next = latin1.charCodeAt(i + 1);
    if (ch === 0x3c && next === 0x3c) {
      depth += 1;
      if (depth > maxDepth) maxDepth = depth;
      if (maxDepth > 64) {
        return {
          validStructure: false,
          hasActiveScript: false,
          reason: "Excessively nested PDF object dictionary (> 64 levels) rejected.",
        };
      }
      i += 1;
    } else if (ch === 0x3e && next === 0x3e) {
      depth = Math.max(0, depth - 1);
      i += 1;
    }
  }

  const objStmMatches = latin1.match(/\/ObjStm\b/g);
  if (objStmMatches && objStmMatches.length > 64) {
    return {
      validStructure: false,
      hasActiveScript: false,
      reason: "Excessive compressed PDF object streams (> 64 /ObjStm) rejected.",
    };
  }

  const activeScriptPattern =
    /\/JavaScript\b|\/JS\b|\/Launch\b|\/OpenAction\b|\/RichMedia\b/i;
  if (activeScriptPattern.test(latin1)) {
    return {
      validStructure: true,
      hasActiveScript: true,
      reason: "Active PDF script or launch action detected.",
    };
  }

  return {
    validStructure: true,
    hasActiveScript: false,
    reason: null,
  };
}

/**
 * Pure binary magic-byte sniffer, size-cap enforcer, SHA-256 hasher, and
 * deterministic AV/script scanner shared verbatim by S3 and Memory providers.
 */
export function inspectRawFileBytes(params: {
  readonly objectKey: string;
  readonly buffer: Buffer;
  readonly expectedMimeType: string;
  readonly maxFileBytes: number;
}): InspectUploadedObjectResult {
  const { objectKey, buffer, expectedMimeType, maxFileBytes } = params;
  const normalizedExpected = expectedMimeType.trim().toLowerCase();

  if (
    !(ALLOWED_VAULT_MIME_TYPES as readonly string[]).includes(normalizedExpected)
  ) {
    throw new ModuleError(
      422,
      "422_INVALID_FILE_TYPE",
      `Unsupported target MIME type "${expectedMimeType}".`
    );
  }

  if (buffer.byteLength <= 0) {
    throw new ModuleError(
      422,
      "422_EMPTY_FILE",
      "Uploaded file contains 0 bytes and was rejected."
    );
  }

  if (buffer.byteLength > maxFileBytes) {
    throw new ModuleError(
      413,
      "413_FILE_TOO_LARGE",
      `413 Payload Too Large (413_FILE_TOO_LARGE): Uploaded binary (${buffer.byteLength} bytes) exceeds active ent_max_file_bytes limit (${maxFileBytes} bytes).`
    );
  }

  const sha256Hex = computeSha256Hex(buffer);

  // 1. Deterministic EICAR antivirus test signature detection (quarantine as INFECTED)
  if (
    sha256Hex === EICAR_CANONICAL_SHA256 ||
    buffer.includes(EICAR_MARKER_BYTES)
  ) {
    return {
      objectKey,
      detectedMimeType: normalizedExpected as AllowedVaultMimeType,
      byteLength: buffer.byteLength,
      sha256Hex,
      avScanStatus: "INFECTED",
      scanNotes:
        "Quarantined: EICAR standard antivirus test signature detected in uploaded payload.",
    };
  }

  // 2. Reject binary archive bombs and executables immediately
  if (isArchiveOrExecutableMagic(buffer)) {
    throw new ModuleError(
      422,
      "422_INVALID_FILE_TYPE",
      "422 Unprocessable Entity (422_INVALID_FILE_TYPE): Archive or executable binary signature detected and blocked."
    );
  }

  // 3. Detect actual magic-byte format strictly from binary headers
  let detectedMime: AllowedVaultMimeType | null = null;
  if (hasPdfMagic(buffer)) {
    detectedMime = "application/pdf";
  } else if (hasPngMagic(buffer)) {
    detectedMime = "image/png";
  } else if (hasJpegMagic(buffer)) {
    detectedMime = "image/jpeg";
  }

  if (!detectedMime || detectedMime !== normalizedExpected) {
    const headAscii = buffer
      .subarray(0, 64)
      .toString("utf8")
      .replace(/[\r\n\t\x00-\x1f]/g, " ")
      .trim()
      .toLowerCase();
    const spoofHint =
      headAscii.includes("<svg") ||
      headAscii.includes("<!doctype html") ||
      headAscii.includes("<html") ||
      headAscii.includes("<script") ||
      headAscii.includes("<?xml")
        ? " (SVG/HTML/XML markup payload detected)"
        : "";

    throw new ModuleError(
      422,
      "422_MAGIC_BYTE_MISMATCH",
      `422 Unprocessable Entity (422_MAGIC_BYTE_MISMATCH): Binary magic bytes do not match declared ${normalizedExpected}${spoofHint}. Spoofed or polyglot uploads are blocked.`
    );
  }

  // 4. PDF structural & embedded script inspection
  if (detectedMime === "application/pdf") {
    const pdfCheck = inspectPdfStructuralSafety(buffer);
    if (!pdfCheck.validStructure) {
      throw new ModuleError(
        422,
        "422_INVALID_FILE_TYPE",
        `422 Unprocessable Entity (422_INVALID_FILE_TYPE): ${pdfCheck.reason ?? "Malformed PDF structure rejected."}`
      );
    }
    if (pdfCheck.hasActiveScript) {
      return {
        objectKey,
        detectedMimeType: detectedMime,
        byteLength: buffer.byteLength,
        sha256Hex,
        avScanStatus: "INFECTED",
        scanNotes: `Quarantined: ${pdfCheck.reason ?? "Disallowed active script inside PDF."}`,
      };
    }
  } else {
    // Disallow embedded <script> tags appended to PNG/JPEG polyglots
    const tailCheck = buffer.toString("latin1").toLowerCase();
    if (tailCheck.includes("<script") || tailCheck.includes("<svg")) {
      return {
        objectKey,
        detectedMimeType: detectedMime,
        byteLength: buffer.byteLength,
        sha256Hex,
        avScanStatus: "INFECTED",
        scanNotes:
          "Quarantined: Embedded script or SVG polyglot payload detected inside image file.",
      };
    }
  }

  return {
    objectKey,
    detectedMimeType: detectedMime,
    byteLength: buffer.byteLength,
    sha256Hex,
    avScanStatus: "CLEAN",
    scanNotes: `Verified ${detectedMime} magic bytes (${buffer.byteLength} bytes, AV CLEAN).`,
  };
}

async function readStreamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) {
    return Buffer.alloc(0);
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  const maybeSdkBody = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
  };
  if (typeof maybeSdkBody.transformToByteArray === "function") {
    const arr = await maybeSdkBody.transformToByteArray();
    return Buffer.from(arr);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
    chunks.push(
      typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk)
    );
  }
  return Buffer.concat(chunks);
}

class S3StorageProvider implements StorageProvider {
  readonly mode: StorageMode = "s3";
  private readonly cfg: ResolvedS3Config;

  constructor(cfg: ResolvedS3Config) {
    this.cfg = cfg;
  }

  private client(): S3Client {
    return getOrCreateS3Client(this.cfg);
  }

  async createPresignedUploadUrl(
    input: PresignedUploadUrlInput
  ): Promise<PresignedUploadUrlResult> {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new ModuleError(
        422,
        "422_EMPTY_FILE",
        "Upload file size must be greater than 0 bytes."
      );
    }
    if (input.sizeBytes > input.maxFileBytes) {
      throw new ModuleError(
        413,
        "413_FILE_TOO_LARGE",
        `413 Payload Too Large (413_FILE_TOO_LARGE): File size (${input.sizeBytes} bytes) exceeds active ent_max_file_bytes limit (${input.maxFileBytes} bytes).`
      );
    }

    const { safeName, normalizedMime } = assertValidMimeAndFileName(
      input.fileName,
      input.mimeType
    );

    const objectKey = buildCanonicalVaultObjectKey({
      orgId: input.orgId,
      empId: input.empId,
      docId: input.docId,
      fileName: safeName,
    });

    const uploadUrl = await getSignedUrl(
      this.client(),
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: objectKey,
        ContentType: normalizedMime,
      }),
      { expiresIn: PRESIGN_TTL_SECONDS }
    );

    const expiresAtUtc = new Date(
      Date.now() + PRESIGN_TTL_SECONDS * 1000
    ).toISOString();

    return {
      storageMode: "s3",
      objectKey,
      safeFileName: safeName,
      mimeType: normalizedMime,
      uploadUrl,
      method: "PUT",
      ttlSeconds: PRESIGN_TTL_SECONDS,
      expiresAtUtc,
      requiredHeaders: {
        "Content-Type": normalizedMime,
      },
    };
  }

  async inspectAndScanUploadedObject(
    input: InspectUploadedObjectInput
  ): Promise<InspectUploadedObjectResult> {
    let buffer: Buffer;
    try {
      const response = await this.client().send(
        new GetObjectCommand({
          Bucket: this.cfg.bucket,
          Key: input.objectKey,
        })
      );
      buffer = await readStreamToBuffer(response.Body);
    } catch {
      throw new ModuleError(
        404,
        "404_UPLOADED_OBJECT_NOT_FOUND",
        "Uploaded binary was not found in private object storage. Complete the direct PUT upload before finalizing."
      );
    }

    return inspectRawFileBytes({
      objectKey: input.objectKey,
      buffer,
      expectedMimeType: input.expectedMimeType,
      maxFileBytes: input.maxFileBytes,
    });
  }

  async createPresignedDownloadUrl(
    input: PresignedDownloadUrlInput
  ): Promise<PresignedDownloadUrlResult> {
    const safeDownloadName = sanitizeRfc6266Filename(input.downloadFileName);
    const contentDisposition = `attachment; filename="${safeDownloadName}"`;

    const presignedUrl = await getSignedUrl(
      this.client(),
      new GetObjectCommand({
        Bucket: this.cfg.bucket,
        Key: input.objectKey,
        ResponseContentDisposition: contentDisposition,
        ResponseContentType: input.mimeType || "application/octet-stream",
        ResponseCacheControl: "no-store",
      }),
      { expiresIn: PRESIGN_TTL_SECONDS }
    );

    const expiresAtUtc = new Date(
      Date.now() + PRESIGN_TTL_SECONDS * 1000
    ).toISOString();

    return {
      storageMode: "s3",
      presignedUrl,
      ttlSeconds: PRESIGN_TTL_SECONDS,
      expiresAtUtc,
      responseHeaders: {
        "Cache-Control": "no-store, private",
        "Content-Disposition": contentDisposition,
        "Content-Type": input.mimeType || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      },
    };
  }

  async putFrozenDocumentBuffer(
    input: PutFrozenDocumentInput
  ): Promise<PutFrozenDocumentResult> {
    const sha256Hex = computeSha256Hex(input.buffer);
    await this.client().send(
      new PutObjectCommand({
        Bucket: this.cfg.bucket,
        Key: input.objectKey,
        Body: input.buffer,
        ContentType: input.mimeType,
        CacheControl: "no-store",
      })
    );

    return {
      storageMode: "s3",
      objectKey: input.objectKey,
      byteLength: input.buffer.byteLength,
      sha256Hex,
    };
  }

  async getStoredObjectBuffer(objectKey: string): Promise<{
    readonly buffer: Buffer;
    readonly mimeType: string | null;
  }> {
    try {
      const response = await this.client().send(
        new GetObjectCommand({
          Bucket: this.cfg.bucket,
          Key: objectKey,
        })
      );
      const buffer = await readStreamToBuffer(response.Body);
      return {
        buffer,
        mimeType:
          typeof response.ContentType === "string"
            ? response.ContentType
            : null,
      };
    } catch {
      throw new ModuleError(
        404,
        "404_STORAGE_OBJECT_MISSING",
        "Stored document binary could not be retrieved from private object storage."
      );
    }
  }

  async rehashStoredObject(objectKey: string): Promise<{
    readonly sha256Hex: string;
    readonly byteLength: number;
  }> {
    try {
      const response = await this.client().send(
        new GetObjectCommand({
          Bucket: this.cfg.bucket,
          Key: objectKey,
        })
      );
      const buffer = await readStreamToBuffer(response.Body);
      return {
        sha256Hex: computeSha256Hex(buffer),
        byteLength: buffer.byteLength,
      };
    } catch {
      throw new ModuleError(
        404,
        "404_STORAGE_OBJECT_MISSING",
        "Stored 201 document binary could not be retrieved from private object storage."
      );
    }
  }

  async deleteStoredObject(objectKey: string): Promise<void> {
    try {
      await this.client().send(
        new DeleteObjectCommand({
          Bucket: this.cfg.bucket,
          Key: objectKey,
        })
      );
    } catch (error) {
      const rec = error as {
        name?: unknown;
        Code?: unknown;
        $metadata?: { httpStatusCode?: unknown };
      };
      const code =
        typeof rec?.name === "string"
          ? rec.name
          : typeof rec?.Code === "string"
            ? rec.Code
            : "";
      const status = Number(rec?.$metadata?.httpStatusCode ?? 0);
      if (code === "NoSuchKey" || code === "NotFound" || status === 404) {
        return;
      }
      throw error;
    }
  }

  async headStoredObject(objectKey: string): Promise<{
    readonly exists: boolean;
    readonly byteLength: number | null;
  }> {
    try {
      const res = await this.client().send(
        new HeadObjectCommand({
          Bucket: this.cfg.bucket,
          Key: objectKey,
        })
      );
      return {
        exists: true,
        byteLength:
          typeof res.ContentLength === "number" ? res.ContentLength : null,
      };
    } catch {
      return { exists: false, byteLength: null };
    }
  }
}

class MemoryStorageProvider implements StorageProvider {
  readonly mode: StorageMode = "memory";

  async createPresignedUploadUrl(
    input: PresignedUploadUrlInput
  ): Promise<PresignedUploadUrlResult> {
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new ModuleError(
        422,
        "422_EMPTY_FILE",
        "Upload file size must be greater than 0 bytes."
      );
    }
    if (input.sizeBytes > input.maxFileBytes) {
      throw new ModuleError(
        413,
        "413_FILE_TOO_LARGE",
        `413 Payload Too Large (413_FILE_TOO_LARGE): File size (${input.sizeBytes} bytes) exceeds active ent_max_file_bytes limit (${input.maxFileBytes} bytes).`
      );
    }

    const { safeName, normalizedMime } = assertValidMimeAndFileName(
      input.fileName,
      input.mimeType
    );

    const objectKey = buildCanonicalVaultObjectKey({
      orgId: input.orgId,
      empId: input.empId,
      docId: input.docId,
      fileName: safeName,
    });

    const token = randomBytes(12).toString("hex");
    const expiresAtUtc = new Date(
      Date.now() + PRESIGN_TTL_SECONDS * 1000
    ).toISOString();

    return {
      storageMode: "memory",
      objectKey,
      safeFileName: safeName,
      mimeType: normalizedMime,
      uploadUrl: `https://memory-vault.loombrace.example/presigned-put/${encodeURIComponent(objectKey)}?expiresIn=60&sig=${token}`,
      method: "PUT",
      ttlSeconds: PRESIGN_TTL_SECONDS,
      expiresAtUtc,
      requiredHeaders: {
        "Content-Type": normalizedMime,
      },
    };
  }

  async inspectAndScanUploadedObject(
    input: InspectUploadedObjectInput
  ): Promise<InspectUploadedObjectResult> {
    const entry = getMemoryBucketMap().get(input.objectKey);
    if (!entry) {
      throw new ModuleError(
        404,
        "404_UPLOADED_OBJECT_NOT_FOUND",
        "Uploaded binary was not found in memory storage fallback. Upload object bytes before finalizing."
      );
    }

    return inspectRawFileBytes({
      objectKey: input.objectKey,
      buffer: entry.buffer,
      expectedMimeType: input.expectedMimeType,
      maxFileBytes: input.maxFileBytes,
    });
  }

  async createPresignedDownloadUrl(
    input: PresignedDownloadUrlInput
  ): Promise<PresignedDownloadUrlResult> {
    const safeDownloadName = sanitizeRfc6266Filename(input.downloadFileName);
    const contentDisposition = `attachment; filename="${safeDownloadName}"`;
    const token = randomBytes(12).toString("hex");
    const expiresAtUtc = new Date(
      Date.now() + PRESIGN_TTL_SECONDS * 1000
    ).toISOString();

    return {
      storageMode: "memory",
      presignedUrl: `https://memory-vault.loombrace.example/presigned-get/${encodeURIComponent(input.objectKey)}?expiresIn=60&disposition=attachment&sig=${token}`,
      ttlSeconds: PRESIGN_TTL_SECONDS,
      expiresAtUtc,
      responseHeaders: {
        "Cache-Control": "no-store, private",
        "Content-Disposition": contentDisposition,
        "Content-Type": input.mimeType || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      },
    };
  }

  async putFrozenDocumentBuffer(
    input: PutFrozenDocumentInput
  ): Promise<PutFrozenDocumentResult> {
    const copy = Buffer.from(input.buffer);
    getMemoryBucketMap().set(input.objectKey, {
      buffer: copy,
      mimeType: input.mimeType,
      updatedAtIso: new Date().toISOString(),
    });
    return {
      storageMode: "memory",
      objectKey: input.objectKey,
      byteLength: copy.byteLength,
      sha256Hex: computeSha256Hex(copy),
    };
  }

  async getStoredObjectBuffer(objectKey: string): Promise<{
    readonly buffer: Buffer;
    readonly mimeType: string | null;
  }> {
    const entry = getMemoryBucketMap().get(objectKey);
    if (!entry) {
      throw new ModuleError(
        404,
        "404_STORAGE_OBJECT_MISSING",
        "Stored document binary could not be retrieved from storage."
      );
    }
    return {
      buffer: Buffer.from(entry.buffer),
      mimeType: entry.mimeType,
    };
  }

  async rehashStoredObject(objectKey: string): Promise<{
    readonly sha256Hex: string;
    readonly byteLength: number;
  }> {
    const entry = getMemoryBucketMap().get(objectKey);
    if (!entry) {
      throw new ModuleError(
        404,
        "404_STORAGE_OBJECT_MISSING",
        "Stored 201 document binary could not be retrieved from storage."
      );
    }
    return {
      sha256Hex: computeSha256Hex(entry.buffer),
      byteLength: entry.buffer.byteLength,
    };
  }

  async deleteStoredObject(objectKey: string): Promise<void> {
    getMemoryBucketMap().delete(objectKey);
  }

  async headStoredObject(objectKey: string): Promise<{
    readonly exists: boolean;
    readonly byteLength: number | null;
  }> {
    const entry = getMemoryBucketMap().get(objectKey);
    return entry
      ? { exists: true, byteLength: entry.buffer.byteLength }
      : { exists: false, byteLength: null };
  }
}

export function getStorageProvider(): StorageProvider {
  const cfg = resolveS3Config();
  if (cfg) {
    return new S3StorageProvider(cfg);
  }
  return new MemoryStorageProvider();
}

/**
 * Helper strictly for memory-fallback uploads when `getStorageMode() === "memory"`
 * (never permitted when live S3/R2 is active).
 */
export function putMemoryFallbackUploadObject(
  objectKey: string,
  buffer: Buffer,
  mimeType: string
): void {
  if (getStorageMode() !== "memory") {
    throw new ModuleError(
      422,
      "422_INLINE_PAYLOAD_FORBIDDEN",
      "Direct S3/R2 storage is active; inline fallback payloads are forbidden."
    );
  }
  getMemoryBucketMap().set(objectKey, {
    buffer: Buffer.from(buffer),
    mimeType,
    updatedAtIso: new Date().toISOString(),
  });
}
