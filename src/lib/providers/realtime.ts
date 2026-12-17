import { createHmac, randomBytes } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { employees, orgUnits } from "@/db/schema/03-identity-org";
import { withTenantContext } from "@/db/tenant-context";
import {
  assertOuScope,
  AuthzError,
  type VerifiedSessionContext,
} from "@/lib/authz";
import type { RealtimeConnectionMode } from "@/lib/fixtures/workspace-operations";
import {
  buildAblyTokenCapabilityMap,
  buildScopedPresenceChannel,
  resolveRealtimeTransportMode,
  validateScopedPresenceChannel,
  type RealtimeTransportMode,
} from "@/lib/realtime/channel-scope";
import { ModuleError } from "@/modules/shared/http";

export const REALTIME_TOKEN_TTL_SECONDS = 900; // 15 minutes
export const REALTIME_TOKEN_TTL_MS = REALTIME_TOKEN_TTL_SECONDS * 1000;

export interface SignedAblyTokenRequest {
  readonly keyName: string;
  readonly ttl: number;
  readonly timestamp: number;
  readonly capability: string;
  readonly clientId: string;
  readonly nonce: string;
  readonly mac: string;
}

export interface RealtimeTokenResponseDto {
  readonly ok: true;
  readonly mode: RealtimeTransportMode;
  readonly transportUiMode: RealtimeConnectionMode;
  readonly pollIntervalMs: number | null;
  readonly ttlSeconds: number;
  readonly expiresAtUtc: string;
  readonly channels: readonly string[];
  readonly capability: Record<string, readonly ["subscribe", "presence"]>;
  readonly tokenRequest: SignedAblyTokenRequest | null;
}

export interface ZeroPiiPresencePublishEvent {
  readonly eventType: "PRESENCE_UPDATED";
  readonly empId: string;
  readonly empCode: string;
  readonly displayName: string;
  readonly ouId: string;
  readonly presenceStatus:
    | "OFF_SHIFT"
    | "WORKING"
    | "ON_SHORT_BREAK"
    | "ON_MEAL_BREAK"
    | "OVERBREAK";
  readonly expectedReturnLocal: string | null;
  readonly overbreakMins: number;
  readonly updatedAtUtc: string;
}

function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Strict CSWSH Origin allowlist validator for `POST /api/workspace/realtime/token`.
 */
export function assertAllowedRealtimeOrigin(request: Request): void {
  const originHeader = request.headers.get("origin");
  if (!originHeader) {
    // Allow non-browser server-to-server / same-origin fetch calls without Origin
    // unless a cross-origin Referer is supplied.
    const refererHeader = request.headers.get("referer");
    if (!refererHeader) return;
    const refOrigin = normalizeOrigin(refererHeader);
    if (!refOrigin) {
      throw new ModuleError(
        403,
        "403_ORIGIN_NOT_ALLOWED",
        "403 Forbidden (403_ORIGIN_NOT_ALLOWED): Malformed Referer header on realtime token request."
      );
    }
    if (!getAllowedOrigins(request).has(refOrigin)) {
      throw new ModuleError(
        403,
        "403_ORIGIN_NOT_ALLOWED",
        `403 Forbidden (403_ORIGIN_NOT_ALLOWED): Cross-origin realtime token request from "${refOrigin}" rejected.`
      );
    }
    return;
  }

  const normalizedOrigin = normalizeOrigin(originHeader);
  if (!normalizedOrigin || !getAllowedOrigins(request).has(normalizedOrigin)) {
    throw new ModuleError(
      403,
      "403_ORIGIN_NOT_ALLOWED",
      `403 Forbidden (403_ORIGIN_NOT_ALLOWED): Origin "${originHeader}" is not authorized for Loombrace realtime presence tokens.`
    );
  }
}

function getAllowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();
  const candidates = [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    request.url,
  ];
  for (const candidate of candidates) {
    const origin = normalizeOrigin(candidate);
    if (origin) allowed.add(origin);
  }
  if (process.env.NODE_ENV !== "production") {
    allowed.add("http://localhost:3000");
    allowed.add("http://127.0.0.1:3000");
  }
  return allowed;
}

export function resolveRuntimeRealtimeMode(): {
  readonly mode: RealtimeTransportMode;
  readonly uiMode: RealtimeConnectionMode;
  readonly pollIntervalMs: number | null;
} {
  const resolved = resolveRealtimeTransportMode({
    realtimeProvider: process.env.REALTIME_PROVIDER,
    ablyApiKey: process.env.ABLY_API_KEY,
  });

  return {
    mode: resolved.mode,
    uiMode: resolved.mode === "ABLY_REALTIME" ? "ABLY_WSS" : "DB_POLLING_30S",
    pollIntervalMs: resolved.pollIntervalMs,
  };
}

function parseAblyKey(rawKey: string | undefined): {
  readonly keyName: string;
  readonly keySecret: string;
} | null {
  const trimmed = (rawKey ?? "").trim();
  if (!trimmed || trimmed.startsWith("change_me_")) return null;
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0 || colonIdx >= trimmed.length - 1) return null;
  const keyName = trimmed.slice(0, colonIdx).trim();
  const keySecret = trimmed.slice(colonIdx + 1).trim();
  if (!keyName || !keySecret) return null;
  return { keyName, keySecret };
}

/**
 * Signs an official Ably `TokenRequest` with HMAC-SHA256 using pure `node:crypto`
 * (zero external realtime SDK dependencies) and a 15-minute TTL.
 */
export function signAblyTokenRequest(params: {
  readonly keyName: string;
  readonly keySecret: string;
  readonly clientId: string;
  readonly capability: Record<string, readonly ["subscribe", "presence"]>;
  readonly ttlMs?: number;
  readonly nowMs?: number;
}): SignedAblyTokenRequest {
  const ttl = params.ttlMs ?? REALTIME_TOKEN_TTL_MS;
  const timestamp = params.nowMs ?? Date.now();
  const nonce = randomBytes(16).toString("hex");
  const capabilityJson = JSON.stringify(params.capability);

  // Ably TokenRequest canonical signing string:
  // keyName\nttl\ncapability\nclientId\ntimestamp\nnonce\n
  const signingText = [
    params.keyName,
    String(ttl),
    capabilityJson,
    params.clientId,
    String(timestamp),
    nonce,
    "",
  ].join("\n");

  const mac = createHmac("sha256", params.keySecret)
    .update(signingText, "utf8")
    .digest("base64");

  return {
    keyName: params.keyName,
    ttl,
    timestamp,
    capability: capabilityJson,
    clientId: params.clientId,
    nonce,
    mac,
  };
}

/**
 * Issues a 15-minute OU-scoped realtime presence token (or clean `DB_POLLING_30S`
 * fallback descriptor) bound strictly to the authenticated caller's authorized OUs.
 */
export async function issueRealtimeTokenForSession(
  ctx: VerifiedSessionContext,
  options?: { readonly requestedChannels?: readonly string[] }
): Promise<RealtimeTokenResponseDto> {
  if (ctx.kind === "PLATFORM_SUPERADMIN") {
    throw new AuthzError(
      403,
      "403_SUPERADMIN_ZERO_PII_SNOOPING",
      "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Platform Superadmin cannot subscribe to tenant presence channels."
    );
  }

  if (ctx.baseAccessLevel === "PRE_BOARDING") {
    throw new AuthzError(
      403,
      "403_PRE_BOARDING_SANDBOX_ISOLATED",
      "403 Forbidden (403_PRE_BOARDING_SANDBOX_ISOLATED): Pre-Boarding sessions have zero realtime presence channel access."
    );
  }

  if (!ctx.activeOrg || !ctx.membership) {
    throw new AuthzError(
      403,
      "403_ROUTE_FORBIDDEN",
      "Active organization membership is required for realtime presence access."
    );
  }

  const orgId = ctx.activeOrg.orgId;

  const allowedOuIds = await withTenantContext(orgId, async (tx) => {
    const activeUnits = await tx
      .select({
        ouId: orgUnits.ouId,
        ouMaterializedPath: orgUnits.ouMaterializedPath,
      })
      .from(orgUnits)
      .where(and(eq(orgUnits.ouOrgId, orgId), isNull(orgUnits.ouArchivedAt)))
      .orderBy(asc(orgUnits.ouMaterializedPath));

    if (ctx.isGlobalScope) {
      return activeUnits.map((u) => u.ouId);
    }

    if (ctx.isOuScopedHr) {
      return activeUnits
        .filter((u) => {
          try {
            assertOuScope(ctx, u.ouMaterializedPath);
            return true;
          } catch {
            return false;
          }
        })
        .map((u) => u.ouId);
    }

    const ouSet = new Set<string>();
    if (ctx.employee?.empOuId) {
      ouSet.add(ctx.employee.empOuId);
    }

    const reportIds = ctx.memberContext?.reportingTreeEmpIds ?? [];
    if (reportIds.length > 0) {
      const empRows = await tx
        .select({ empId: employees.empId, empOuId: employees.empOuId })
        .from(employees)
        .where(eq(employees.empOrgId, orgId));
      const reportSet = new Set(reportIds);
      for (const emp of empRows) {
        if (reportSet.has(emp.empId)) {
          ouSet.add(emp.empOuId);
        }
      }
    }

    return Array.from(ouSet);
  });

  let targetOuIds = allowedOuIds;

  if (options?.requestedChannels && options.requestedChannels.length > 0) {
    const validatedOuIds: string[] = [];
    for (const rawChannel of options.requestedChannels) {
      const check = validateScopedPresenceChannel({
        channel: rawChannel,
        expectedOrgId: orgId,
        allowedOuIds,
      });
      if (!check.ok) {
        throw new ModuleError(check.httpStatus, check.code, check.message);
      }
      if (!validatedOuIds.includes(check.ouId)) {
        validatedOuIds.push(check.ouId);
      }
    }
    targetOuIds = validatedOuIds;
  }

  const capability = buildAblyTokenCapabilityMap(orgId, targetOuIds);
  const channels = Object.keys(capability);
  const runtimeMode = resolveRuntimeRealtimeMode();
  const parsedKey = parseAblyKey(process.env.ABLY_API_KEY);
  const expiresAtUtc = new Date(
    Date.now() + REALTIME_TOKEN_TTL_MS
  ).toISOString();

  if (runtimeMode.mode === "ABLY_REALTIME" && parsedKey) {
    const tokenRequest = signAblyTokenRequest({
      keyName: parsedKey.keyName,
      keySecret: parsedKey.keySecret,
      clientId: ctx.membership.memId,
      capability,
      ttlMs: REALTIME_TOKEN_TTL_MS,
    });

    return {
      ok: true,
      mode: "ABLY_REALTIME",
      transportUiMode: "ABLY_WSS",
      pollIntervalMs: null,
      ttlSeconds: REALTIME_TOKEN_TTL_SECONDS,
      expiresAtUtc,
      channels,
      capability,
      tokenRequest,
    };
  }

  return {
    ok: true,
    mode: "DB_POLLING_30S",
    transportUiMode: "DB_POLLING_30S",
    pollIntervalMs: 30_000,
    ttlSeconds: REALTIME_TOKEN_TTL_SECONDS,
    expiresAtUtc,
    channels,
    capability,
    tokenRequest: null,
  };
}

/**
 * Best-effort server-side Ably REST publish on break/presence mutations.
 * Strictly strips payloads to zero-PII operational presence fields only and
 * never throws into caller DB transactions if Ably is unconfigured/unreachable.
 */
export async function publishPresenceEvent(params: {
  readonly orgId: string;
  readonly ouId: string;
  readonly event: ZeroPiiPresencePublishEvent;
}): Promise<{ readonly published: boolean; readonly channel: string }> {
  const channel = buildScopedPresenceChannel(params.orgId, params.ouId);
  const runtimeMode = resolveRuntimeRealtimeMode();
  const parsedKey = parseAblyKey(process.env.ABLY_API_KEY);

  if (runtimeMode.mode !== "ABLY_REALTIME" || !parsedKey) {
    return { published: false, channel };
  }

  // Re-construct strictly zero-PII operational payload
  const sanitizedPayload: ZeroPiiPresencePublishEvent = {
    eventType: "PRESENCE_UPDATED",
    empId: params.event.empId,
    empCode: params.event.empCode,
    displayName: params.event.displayName,
    ouId: params.event.ouId,
    presenceStatus: params.event.presenceStatus,
    expectedReturnLocal: params.event.expectedReturnLocal,
    overbreakMins: params.event.overbreakMins,
    updatedAtUtc: params.event.updatedAtUtc,
  };

  try {
    const authHeader = Buffer.from(
      `${parsedKey.keyName}:${parsedKey.keySecret}`,
      "utf8"
    ).toString("base64");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const response = await fetch(
        `https://rest.ably.io/channels/${encodeURIComponent(channel)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${authHeader}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: "presence.update",
            data: sanitizedPayload,
          }),
          signal: controller.signal,
        }
      );
      return { published: response.ok, channel };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { published: false, channel };
  }
}
