import type { RealtimeConnectionMode } from "@/lib/fixtures/workspace-operations";
import type { RealtimeTokenResponseDto } from "@/lib/providers/realtime";
import type { OperationalPresenceRowDto } from "@/modules/attendance/service";
import type { PreBoardingPortalLiveStateDto } from "@/modules/vault-201/preboarding-service";
import type { WorkspaceBootstrapDto } from "@/modules/workspace/bootstrap";

export interface LiveApiResponse<T> {
  readonly httpStatus: number;
  readonly ok: boolean;
  readonly data: T;
}

export interface LiveErrorPayload {
  readonly ok?: false;
  readonly authenticated?: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly [key: string]: unknown;
}

export async function fetchWorkspaceBootstrap(): Promise<
  | { readonly status: 200; readonly data: WorkspaceBootstrapDto }
  | { readonly status: number; readonly error: LiveErrorPayload }
> {
  try {
    const response = await fetch("/api/workspace/state", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    const parsed = (await response.json().catch(() => ({}))) as
      | WorkspaceBootstrapDto
      | LiveErrorPayload;

    if (response.ok) {
      return {
        status: 200,
        data: parsed as WorkspaceBootstrapDto,
      };
    }

    return {
      status: response.status,
      error: parsed as LiveErrorPayload,
    };
  } catch {
    return {
      status: 503,
      error: {
        ok: false,
        code: "503_NETWORK_ERROR",
        message: "Unable to connect to workspace bootstrap API.",
      },
    };
  }
}

export async function fetchPreBoardingState(): Promise<
  | { readonly status: 200; readonly data: PreBoardingPortalLiveStateDto }
  | { readonly status: number; readonly error: LiveErrorPayload }
> {
  try {
    const response = await fetch("/api/preboarding/me/state", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    const parsed = (await response.json().catch(() => ({}))) as
      | PreBoardingPortalLiveStateDto
      | LiveErrorPayload;

    if (response.ok) {
      return {
        status: 200,
        data: parsed as PreBoardingPortalLiveStateDto,
      };
    }

    return {
      status: response.status,
      error: parsed as LiveErrorPayload,
    };
  } catch {
    return {
      status: 503,
      error: {
        ok: false,
        code: "503_NETWORK_ERROR",
        message: "Unable to connect to pre-boarding portal API.",
      },
    };
  }
}

export async function fetchOperationalPresence(): Promise<{
  readonly realtimeMode: RealtimeConnectionMode;
  readonly pollIntervalSeconds: 30;
  readonly serverTimeUtc: string;
  readonly records: readonly OperationalPresenceRowDto[];
} | null> {
  try {
    const response = await fetch("/api/workspace/presence", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;
    return (await response.json()) as {
      readonly realtimeMode: RealtimeConnectionMode;
      readonly pollIntervalSeconds: 30;
      readonly serverTimeUtc: string;
      readonly records: readonly OperationalPresenceRowDto[];
    };
  } catch {
    return null;
  }
}

export async function requestRealtimeToken(
  requestedChannels?: readonly string[]
): Promise<RealtimeTokenResponseDto | null> {
  try {
    const response = await fetch("/api/workspace/realtime/token", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(
        requestedChannels && requestedChannels.length > 0
          ? { requestedChannels }
          : {}
      ),
    });
    if (!response.ok) return null;
    return (await response.json()) as RealtimeTokenResponseDto;
  } catch {
    return null;
  }
}

export async function callWorkspaceApi<T extends Record<string, unknown>>(
  url: string,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown
): Promise<LiveApiResponse<T & LiveErrorPayload>> {
  try {
    const response = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers:
        body !== undefined
          ? {
              "Content-Type": "application/json",
              Accept: "application/json",
            }
          : { Accept: "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const parsed = (await response.json().catch(() => ({
      ok: false,
      code: `HTTP_${response.status}`,
      message: "Unexpected response from server.",
    }))) as T & LiveErrorPayload;

    return {
      httpStatus: response.status,
      ok: response.ok && parsed.ok !== false,
      data: parsed,
    };
  } catch {
    return {
      httpStatus: 503,
      ok: false,
      data: {
        ok: false,
        code: "503_NETWORK_ERROR",
        message: "Unable to reach server. Check your connection and retry.",
      } as unknown as T & LiveErrorPayload,
    };
  }
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Produces valid binary header bytes when the user triggers a metadata-only
 * upload action without attaching a local file object from disk.
 */
export function buildSampleBinaryForMime(
  mimeType: string,
  magicHeaderSignature?: string
): Uint8Array {
  const sig = (magicHeaderSignature ?? "").trim();
  if (sig.startsWith("<svg") || sig.includes("<html")) {
    return new TextEncoder().encode(sig);
  }
  const lower = mimeType.trim().toLowerCase();
  if (lower === "image/png") {
    return new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
      0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
  }
  if (lower === "image/jpeg") {
    return new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
    ]);
  }
  return new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n"
  );
}

/**
 * Executes direct-to-R2 pre-signed PUT upload when `storageMode === "s3"`,
 * or encodes inline base64 strictly when `storageMode === "memory"`.
 */
export async function uploadBytesToPresignedUrl(params: {
  readonly storageMode: "s3" | "memory";
  readonly uploadUrl: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}): Promise<
  | { readonly ok: true; readonly inlineBase64?: string }
  | { readonly ok: false; readonly code: string; readonly message: string }
> {
  if (params.storageMode === "memory") {
    return {
      ok: true,
      inlineBase64: uint8ArrayToBase64(params.bytes),
    };
  }

  try {
    const arrayBuf = params.bytes.buffer.slice(
      params.bytes.byteOffset,
      params.bytes.byteOffset + params.bytes.byteLength
    ) as ArrayBuffer;
    const response = await fetch(params.uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": params.mimeType,
      },
      body: new Blob([arrayBuf], { type: params.mimeType }),
    });

    if (!response.ok) {
      return {
        ok: false,
        code: `R2_PUT_HTTP_${response.status}`,
        message: `Direct object storage upload failed (HTTP ${response.status}). Check bucket CORS policy or retry.`,
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      code: "R2_PUT_NETWORK_ERROR",
      message:
        "Unable to complete direct pre-signed PUT upload to object storage. Check network connectivity and CORS configuration.",
    };
  }
}

export async function downloadLivePayrollCsv(params: {
  readonly periodStart?: string;
  readonly periodEnd?: string;
}): Promise<
  | { readonly ok: true; readonly filename: string; readonly message: string }
  | { readonly ok: false; readonly code?: string; readonly message: string }
> {
  const search = new URLSearchParams();
  if (params.periodStart) search.set("periodStart", params.periodStart);
  if (params.periodEnd) search.set("periodEnd", params.periodEnd);
  const qs = search.toString();
  const url = qs
    ? `/api/workspace/attendance/payroll-csv?${qs}`
    : "/api/workspace/attendance/payroll-csv";

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as LiveErrorPayload;
      return {
        ok: false,
        code: err.code ?? `HTTP_${response.status}`,
        message:
          err.message ?? "Unable to export payroll DTR CSV from the server.",
      };
    }

    const csvText = await response.text();
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match?.[1] ?? "loombrace-payroll-dtr.csv";

    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);

    return {
      ok: true,
      filename,
      message: `Downloaded authenticated payroll-ready CSV (${filename}) and recorded audit entry.`,
    };
  } catch {
    return {
      ok: false,
      code: "503_NETWORK_ERROR",
      message: "Unable to download payroll DTR CSV from server.",
    };
  }
}

export const PREVIEW_ALLOWED_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export type AllowedPreviewMimeType =
  (typeof PREVIEW_ALLOWED_MIME_TYPES)[number];

export function normalizeAllowedPreviewMime(
  rawMime: string | null | undefined
): AllowedPreviewMimeType | null {
  if (!rawMime) return null;
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    base === "application/pdf" ||
    base === "image/png" ||
    base === "image/jpeg"
  ) {
    return base;
  }
  return null;
}

export function detectPreviewMimeFromMagicBytes(
  bytes: Uint8Array
): AllowedPreviewMimeType | null {
  if (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  return null;
}

export type VaultPreviewFetchResult =
  | {
      readonly ok: true;
      readonly mimeType: AllowedPreviewMimeType;
      readonly blob: Blob;
      readonly blobUrl: string;
      readonly byteLength: number;
    }
  | {
      readonly ok: false;
      readonly kind:
        | "memory_mode"
        | "not_found_seeded"
        | "expired"
        | "unsupported_mime"
        | "aborted"
        | "error";
      readonly code: string;
      readonly message: string;
    };

/**
 * Fetches a 60-second presigned GET binary into a RAM-only `Blob` strictly
 * enforcing the `application/pdf`, `image/png`, and `image/jpeg` allowlist
 * plus client-side magic-byte verification before calling `URL.createObjectURL`.
 */
export async function fetchVaultPreviewBlob(params: {
  readonly url: string;
  readonly mimeType: string;
  readonly storageMode: "s3" | "memory";
  readonly signal?: AbortSignal;
}): Promise<VaultPreviewFetchResult> {
  const declaredMime = normalizeAllowedPreviewMime(params.mimeType);
  if (!declaredMime) {
    return {
      ok: false,
      kind: "unsupported_mime",
      code: "415_UNSUPPORTED_PREVIEW_MIME",
      message:
        "Inline preview only permits verified PDF, PNG, and JPEG files. SVG, HTML, and unknown media types are blocked.",
    };
  }

  if (params.storageMode === "memory") {
    return {
      ok: false,
      kind: "memory_mode",
      code: "STORAGE_MEMORY_MODE",
      message:
        "This record currently has metadata only (object storage preview is unavailable in memory/offline mode). Upload a real PDF, PNG, or JPEG via /preboarding or /me when live R2 storage is connected.",
    };
  }

  try {
    const response = await fetch(params.url, {
      method: "GET",
      cache: "no-store",
      mode: "cors",
      credentials: "omit",
      signal: params.signal,
    });

    if (response.status === 404) {
      return {
        ok: false,
        kind: "not_found_seeded",
        code: "404_SEEDED_METADATA_ONLY",
        message:
          "This seeded record has metadata only — no binary file has been uploaded to private storage yet. Upload a real PDF, PNG, or JPEG via /preboarding or /me to inspect it inline.",
      };
    }

    if (response.status === 403) {
      return {
        ok: false,
        kind: "expired",
        code: "403_PRESIGN_EXPIRED",
        message:
          "The 60-second pre-signed preview window expired or was denied by storage. Reload to mint a fresh 60-second link.",
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        kind: "error",
        code: `R2_GET_HTTP_${response.status}`,
        message: `Unable to load document preview from private storage (HTTP ${response.status}).`,
      };
    }

    const responseContentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    if (
      responseContentType &&
      (responseContentType.includes("svg") ||
        responseContentType.includes("html") ||
        responseContentType.includes("xml") ||
        responseContentType.includes("javascript"))
    ) {
      return {
        ok: false,
        kind: "unsupported_mime",
        code: "415_UNSUPPORTED_PREVIEW_MIME",
        message:
          "Preview blocked: storage returned a disallowed markup or script content type.",
      };
    }

    const arrayBuffer = await response.arrayBuffer();
    if (params.signal?.aborted) {
      return {
        ok: false,
        kind: "aborted",
        code: "ABORTED",
        message: "Preview request cancelled.",
      };
    }

    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.byteLength === 0) {
      return {
        ok: false,
        kind: "error",
        code: "422_EMPTY_PREVIEW_BINARY",
        message: "Retrieved storage object contains 0 bytes.",
      };
    }

    const headProbe = new TextDecoder("latin1")
      .decode(bytes.subarray(0, Math.min(128, bytes.byteLength)))
      .toLowerCase();
    if (
      headProbe.includes("<svg") ||
      headProbe.includes("<html") ||
      headProbe.includes("<!doctype") ||
      headProbe.includes("<script")
    ) {
      return {
        ok: false,
        kind: "unsupported_mime",
        code: "422_MAGIC_BYTE_MISMATCH",
        message:
          "Preview blocked: markup or script signature detected in file header.",
      };
    }

    const verifiedMime = detectPreviewMimeFromMagicBytes(bytes);
    if (!verifiedMime || verifiedMime !== declaredMime) {
      return {
        ok: false,
        kind: "unsupported_mime",
        code: "422_MAGIC_BYTE_MISMATCH",
        message:
          "Preview blocked: binary file header does not match an allowed verified PDF, PNG, or JPEG signature.",
      };
    }

    // Construct RAM-only Blob strictly using the magic-byte-verified allowlisted MIME type
    const blob = new Blob([arrayBuffer], { type: verifiedMime });
    const blobUrl = URL.createObjectURL(blob);

    return {
      ok: true,
      mimeType: verifiedMime,
      blob,
      blobUrl,
      byteLength: bytes.byteLength,
    };
  } catch (error) {
    if (
      params.signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      return {
        ok: false,
        kind: "aborted",
        code: "ABORTED",
        message: "Preview request cancelled.",
      };
    }

    return {
      ok: false,
      kind: "error",
      code: "R2_GET_NETWORK_ERROR",
      message:
        "Unable to fetch document preview from private storage. Check bucket CORS GET configuration or network connectivity and retry.",
    };
  }
}

export async function downloadPayrollExportCsv(
  prpId: string,
  exportType: "register" | "bank" | "sss" | "philhealth" | "pagibig" | "bir"
): Promise<
  | { readonly ok: true; readonly filename: string; readonly message: string }
  | { readonly ok: false; readonly code?: string; readonly message: string }
> {
  const url = `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/export?type=${encodeURIComponent(exportType)}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as LiveErrorPayload;
      return {
        ok: false,
        code: err.code ?? `HTTP_${response.status}`,
        message:
          err.message ?? `Unable to export ${exportType.toUpperCase()} CSV.`,
      };
    }

    const csvText = await response.text();
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match?.[1] ?? `loombrace-payroll-${exportType}.csv`;

    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);

    return {
      ok: true,
      filename,
      message: `Downloaded ${filename} and recorded audit entry.`,
    };
  } catch {
    return {
      ok: false,
      code: "503_NETWORK_ERROR",
      message: "Unable to download payroll CSV from server.",
    };
  }
}

export async function downloadPerformanceExportCsv(
  pcyId: string
): Promise<
  | { readonly ok: true; readonly filename: string; readonly message: string }
  | { readonly ok: false; readonly code?: string; readonly message: string }
> {
  const url = `/api/workspace/performance/cycles/${encodeURIComponent(pcyId)}/export`;

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as LiveErrorPayload;
      return {
        ok: false,
        code: err.code ?? `HTTP_${response.status}`,
        message:
          err.message ?? "Unable to export performance calibration summary CSV.",
      };
    }

    const csvText = await response.text();
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match?.[1] ?? "loombrace-performance-calibration.csv";

    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);

    return {
      ok: true,
      filename,
      message: `Downloaded ${filename} and recorded audit entry.`,
    };
  } catch {
    return {
      ok: false,
      code: "503_NETWORK_ERROR",
      message: "Unable to download calibration summary CSV from server.",
    };
  }
}

/**
 * Fetches a same-origin authenticated `%PDF-1.4` preview stream (e.g., frozen
 * payslip) into a RAM-only `Blob`, verifies `application/pdf` and `%PDF-` magic
 * bytes, and creates an ephemeral object URL with zero browser disk caching.
 */
export async function fetchSameOriginPdfPreviewBlob(
  url: string,
  signal?: AbortSignal
): Promise<
  | {
      readonly ok: true;
      readonly blob: Blob;
      readonly blobUrl: string;
      readonly byteLength: number;
      readonly fileName: string;
      readonly sha256Hex: string | null;
    }
  | {
      readonly ok: false;
      readonly aborted?: boolean;
      readonly code: string;
      readonly message: string;
    }
> {
  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });

    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as LiveErrorPayload;
      return {
        ok: false,
        code: err.code ?? `HTTP_${response.status}`,
        message: err.message ?? "Unable to load payslip PDF preview.",
      };
    }

    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== "application/pdf") {
      return {
        ok: false,
        code: "415_UNSUPPORTED_PREVIEW_MIME",
        message: "Server returned a non-PDF response for payslip preview.",
      };
    }

    const arrayBuffer = await response.arrayBuffer();
    if (signal?.aborted) {
      return {
        ok: false,
        aborted: true,
        code: "ABORTED",
        message: "Preview request cancelled.",
      };
    }

    const bytes = new Uint8Array(arrayBuffer);
    const verifiedMime = detectPreviewMimeFromMagicBytes(bytes);
    if (verifiedMime !== "application/pdf") {
      return {
        ok: false,
        code: "422_MAGIC_BYTE_MISMATCH",
        message: "Payslip binary failed PDF magic-byte verification.",
      };
    }

    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const fileName = match?.[1] ?? "payslip.pdf";
    const sha256Hex =
      response.headers.get("x-coe-sha256") ??
      response.headers.get("x-review-sha256") ??
      response.headers.get("x-payslip-sha256");

    const blob = new Blob([arrayBuffer], { type: "application/pdf" });
    const blobUrl = URL.createObjectURL(blob);

    return {
      ok: true,
      blob,
      blobUrl,
      byteLength: bytes.byteLength,
      fileName,
      sha256Hex,
    };
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      return {
        ok: false,
        aborted: true,
        code: "ABORTED",
        message: "Preview request cancelled.",
      };
    }
    return {
      ok: false,
      code: "503_NETWORK_ERROR",
      message: "Unable to load payslip PDF preview from server.",
    };
  }
}

export async function downloadOffboardingExportCsv(
  exportType: "clearances" | "assets"
): Promise<
  | { readonly ok: true; readonly filename: string; readonly message: string }
  | { readonly ok: false; readonly code?: string; readonly message: string }
> {
  const url = `/api/workspace/offboarding/export?type=${encodeURIComponent(exportType)}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      const err = (await response.json().catch(() => ({}))) as LiveErrorPayload;
      return {
        ok: false,
        code: err.code ?? `HTTP_${response.status}`,
        message:
          err.message ?? `Unable to export ${exportType} CSV from server.`,
      };
    }

    const csvText = await response.text();
    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename =
      match?.[1] ??
      (exportType === "assets"
        ? "loombrace-it-asset-register.csv"
        : "loombrace-offboarding-clearances.csv");

    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 0);

    return {
      ok: true,
      filename,
      message: `Downloaded ${filename} and recorded audit entry.`,
    };
  } catch {
    return {
      ok: false,
      code: "503_NETWORK_ERROR",
      message: "Unable to download offboarding CSV from server.",
    };
  }
}
