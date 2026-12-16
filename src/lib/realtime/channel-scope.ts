/**
 * Pure deterministic Realtime Presence Channel Scoping & Transport Fallback
 * Guard (`SEC-12` / OWASP ASVS 5.0.0 L2).
 *
 * Security invariants:
 * - Enforces strict tenant + OU scoped channel naming:
 *   `org:<orgId>:ou:<ouId>:presence`
 * - Rejects wildcards (`*`), cross-tenant channels (`403_CROSS_TENANT_CHANNEL`),
 *   out-of-OU channels (`403_OUT_OF_OU_CHANNEL`), and malformed identifiers.
 * - Grants least-privilege Ably capabilities (`["subscribe", "presence"]` only;
 *   never `*` or arbitrary `publish`) and selects `DB_POLLING_30S` fallback
 *   when `REALTIME_PROVIDER !== "ably"` or no API key is configured.
 * - Zero Node-only, DOM, storage, or network dependencies.
 */

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SCOPED_PRESENCE_CHANNEL_REGEX =
  /^org:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):ou:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):presence$/i;

export type RealtimeTransportMode = "DB_POLLING_30S" | "ABLY_REALTIME";

export type PresenceChannelValidationResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly channel: string;
      readonly orgId: string;
      readonly ouId: string;
      readonly capabilities: readonly ["subscribe", "presence"];
    }
  | {
      readonly ok: false;
      readonly httpStatus: 403 | 422;
      readonly code:
        | "422_INVALID_CHANNEL_FORMAT"
        | "403_CROSS_TENANT_CHANNEL"
        | "403_OUT_OF_OU_CHANNEL";
      readonly message: string;
    };

/**
 * Builds the canonical Ably presence channel string for an organization unit:
 * `org:<orgId>:ou:<ouId>:presence`.
 */
export function buildScopedPresenceChannel(
  orgId: string,
  ouId: string
): string {
  const cleanOrgId = orgId.trim().toLowerCase();
  const cleanOuId = ouId.trim().toLowerCase();

  if (!UUID_REGEX.test(cleanOrgId)) {
    throw new Error("Invalid organization UUID for presence channel.");
  }
  if (!UUID_REGEX.test(cleanOuId)) {
    throw new Error("Invalid organization unit UUID for presence channel.");
  }

  return `org:${cleanOrgId}:ou:${cleanOuId}:presence`;
}

/**
 * Validates that a requested realtime presence channel strictly adheres to
 * `org:<orgId>:ou:<ouId>:presence` and falls within the caller's tenant and
 * authorized OU scope.
 */
export function validateScopedPresenceChannel(params: {
  readonly channel: string;
  readonly expectedOrgId: string;
  readonly allowedOuIds: readonly string[];
}): PresenceChannelValidationResult {
  const trimmed = params.channel.trim();
  const match = SCOPED_PRESENCE_CHANNEL_REGEX.exec(trimmed);

  if (!match || trimmed.includes("*")) {
    return {
      ok: false,
      httpStatus: 422,
      code: "422_INVALID_CHANNEL_FORMAT",
      message:
        "Realtime presence channels must strictly match org:<orgId>:ou:<ouId>:presence with valid UUIDs and zero wildcards.",
    };
  }

  const channelOrgId = match[1].toLowerCase();
  const channelOuId = match[2].toLowerCase();
  const expectedOrgId = params.expectedOrgId.trim().toLowerCase();

  if (channelOrgId !== expectedOrgId) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_CROSS_TENANT_CHANNEL",
      message:
        "403 Forbidden (403_CROSS_TENANT_CHANNEL): Requested presence channel targets another organization.",
    };
  }

  const allowedSet = new Set(
    params.allowedOuIds.map((id) => id.trim().toLowerCase())
  );
  if (!allowedSet.has(channelOuId)) {
    return {
      ok: false,
      httpStatus: 403,
      code: "403_OUT_OF_OU_CHANNEL",
      message:
        "403 Forbidden (403_OUT_OF_OU_CHANNEL): Requested presence channel falls outside authorized organization units.",
    };
  }

  return {
    ok: true,
    httpStatus: 200,
    channel: `org:${channelOrgId}:ou:${channelOuId}:presence`,
    orgId: channelOrgId,
    ouId: channelOuId,
    capabilities: ["subscribe", "presence"],
  };
}

/**
 * Builds a least-privilege Ably token capability map bound strictly to the
 * caller's tenant and authorized OU presence channels (zero wildcards).
 */
export function buildAblyTokenCapabilityMap(
  orgId: string,
  allowedOuIds: readonly string[]
): Record<string, readonly ["subscribe", "presence"]> {
  const capabilityMap: Record<string, readonly ["subscribe", "presence"]> = {};
  for (const ouId of allowedOuIds) {
    const channel = buildScopedPresenceChannel(orgId, ouId);
    capabilityMap[channel] = ["subscribe", "presence"];
  }
  return capabilityMap;
}

/**
 * Selects the runtime presence transport cleanly, defaulting to
 * `DB_POLLING_30S` unless `REALTIME_PROVIDER === "ably"` AND a non-placeholder
 * server-side `ABLY_API_KEY` is configured.
 */
export function resolveRealtimeTransportMode(config: {
  readonly realtimeProvider?: string;
  readonly ablyApiKey?: string;
}): {
  readonly mode: RealtimeTransportMode;
  readonly pollIntervalMs: number | null;
} {
  const provider = (config.realtimeProvider ?? "polling").trim().toLowerCase();
  const key = (config.ablyApiKey ?? "").trim();
  const hasRealKey = key.length > 0 && !key.startsWith("change_me_");

  if (provider === "ably" && hasRealKey) {
    return {
      mode: "ABLY_REALTIME",
      pollIntervalMs: null,
    };
  }

  return {
    mode: "DB_POLLING_30S",
    pollIntervalMs: 30_000,
  };
}
