"use client";

import type { SessionContextDto } from "@/lib/authz";
import type {
  PlatformOutboxJob,
  PlatformTenantRecord,
  SuperadminAuditLogEntry,
  TenantPiiResourceType,
} from "@/lib/fixtures/superadmin";
import type {
  GuidedPilotProvisioningInput,
  HostileRecoveryAtomicReceipt,
  HostileRecoveryLegalProofInput,
  OfflineInvoiceActivationInput,
  PlatformTelemetrySummary,
} from "@/lib/superadmin/control-plane";

export interface SuperadminApiResult<T> {
  readonly ok: boolean;
  readonly status: number;
  readonly data: T;
}

export interface SuperadminApiErrorPayload {
  readonly ok?: false;
  readonly code?: string;
  readonly message?: string;
  readonly auditId?: string;
}

export interface SuperadminStateResponsePayload {
  readonly ok: true;
  readonly serverNowIsoUtc: string;
  readonly emailProviderMode: string;
  readonly operatorEmail: string;
  readonly tenants: readonly PlatformTenantRecord[];
  readonly outboxJobs: readonly PlatformOutboxJob[];
  readonly auditLogs: readonly SuperadminAuditLogEntry[];
  readonly telemetry: PlatformTelemetrySummary;
}

async function requestJson<T>(
  url: string,
  init?: RequestInit
): Promise<SuperadminApiResult<T>> {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  let parsed: unknown = {};
  try {
    parsed = await response.json();
  } catch {
    parsed = {
      ok: false,
      code: `HTTP_${response.status}`,
      message: response.statusText || "Request failed.",
    };
  }

  return {
    ok: response.ok,
    status: response.status,
    data: parsed as T,
  };
}

export async function fetchAuthSessionContext(): Promise<SessionContextDto | null> {
  try {
    const response = await fetch("/api/auth/session-context", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as Partial<SessionContextDto>;
    if (payload.authenticated !== true || !payload.user || !payload.role) {
      return null;
    }
    return payload as SessionContextDto;
  } catch {
    return null;
  }
}

export async function fetchSuperadminLiveState(): Promise<
  SuperadminApiResult<SuperadminStateResponsePayload | SuperadminApiErrorPayload>
> {
  return requestJson("/api/superadmin/state", { method: "GET" });
}

export async function postGuidedPilot(
  input: GuidedPilotProvisioningInput
): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly orgId?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/guided-pilots", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function postOfflineInvoice(
  orgId: string,
  input: OfflineInvoiceActivationInput
): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly subId?: string;
      readonly idempotentReplay?: boolean;
      readonly auditId?: string | null;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/offline-invoices", {
    method: "POST",
    body: JSON.stringify({ orgId, ...input }),
  });
}

export async function patchTenantSuspension(
  orgId: string,
  input: {
    readonly action: "SUSPEND" | "REACTIVATE";
    readonly reason: string;
    readonly confirmed: boolean;
  }
): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly revokedSessionsCount?: number;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson(`/api/superadmin/tenants/${encodeURIComponent(orgId)}/suspension`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function postRecoveryIssueToken(orgId: string): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly txtHost?: string;
      readonly token?: string;
      readonly expiresAtUtc?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/recovery/issue-token", {
    method: "POST",
    body: JSON.stringify({ orgId }),
  });
}

export async function postRecoveryVerifyDns(input: {
  readonly orgId: string;
  readonly observedTxtValue?: string;
}): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly verifiedAtUtc?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/recovery/verify-dns", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function postRecoveryTransfer(input: {
  readonly orgId: string;
  readonly legalProof?: HostileRecoveryLegalProofInput;
  readonly observedTxtValue?: string;
  readonly successorEmail: string;
  readonly successorFullName?: string;
  readonly reason: string;
  readonly confirmed: boolean;
}): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly auditId?: string;
      readonly receipt?: HostileRecoveryAtomicReceipt;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/recovery/transfer", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function postRetryOutboxJob(
  obxId: string,
  dispatchNow = true
): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly code?: string;
      readonly finalStatus?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson(`/api/superadmin/outbox/${encodeURIComponent(obxId)}/retry`, {
    method: "POST",
    body: JSON.stringify({ dispatchNow }),
  });
}

export async function postArchivePurge(): Promise<
  SuperadminApiResult<
    {
      readonly ok?: boolean;
      readonly purgedTenantCount?: number;
      readonly deletedStorageObjectCount?: number;
      readonly revokedSessionsCount?: number;
      readonly anonymizedEmployeeCount?: number;
      readonly executedAtUtc?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/archive-purge", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function postAuditTamperProbe(input: {
  readonly operation: "UPDATE" | "DELETE";
  readonly targetAudId?: string;
}): Promise<
  SuperadminApiResult<
    {
      readonly ok?: false;
      readonly blocked?: boolean;
      readonly httpStatus?: number;
      readonly code?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/audit-tamper-probe", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function postZeroPiiProbe(input: {
  readonly orgId?: string | null;
  readonly resourceType: TenantPiiResourceType;
}): Promise<
  SuperadminApiResult<
    {
      readonly ok?: false;
      readonly allowed?: false;
      readonly httpStatus?: number;
      readonly code?: string;
      readonly auditId?: string;
      readonly message?: string;
    } & SuperadminApiErrorPayload
  >
> {
  return requestJson("/api/superadmin/zero-pii-probe", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
