import type { OperationalPresenceRowDto } from "@/modules/attendance/service";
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

export async function fetchOperationalPresence(): Promise<{
  readonly realtimeMode: "DB_POLLING_30S";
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
      readonly realtimeMode: "DB_POLLING_30S";
      readonly pollIntervalSeconds: 30;
      readonly serverTimeUtc: string;
      readonly records: readonly OperationalPresenceRowDto[];
    };
  } catch {
    return null;
  }
}

export async function callWorkspaceApi<T extends Record<string, unknown>>(
  url: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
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
