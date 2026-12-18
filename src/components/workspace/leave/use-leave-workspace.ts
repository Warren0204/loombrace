"use client";

import * as React from "react";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  LeaveAccrualMethod,
  LeaveCategory,
  LeaveHalfDaySlot,
  LeaveJurisdiction,
} from "@/lib/workspace/leave-engine";
import type { LeaveWorkspaceStateDto } from "@/modules/leave/service";

export interface LeaveMutationResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
}

export interface CreateLeavePolicyPayload {
  readonly lvpCode: string;
  readonly lvpName: string;
  readonly lvpCategory: LeaveCategory;
  readonly lvpJurisdiction: LeaveJurisdiction;
  readonly lvpIsPaid: boolean;
  readonly lvpIsStatutory: boolean;
  readonly lvpAnnualEntitlementDays: number;
  readonly lvpAccrualMethod: LeaveAccrualMethod;
  readonly lvpMaxCarryOverDays: number;
  readonly lvpIsConvertibleToCash: boolean;
  readonly lvpMinTenureMonths: number;
  readonly lvpRequiresAttachment: boolean;
  readonly lvpAttachmentIsMedicalSpi: boolean;
  readonly lvpAllowHalfDay: boolean;
  readonly lvpIsActive: boolean;
}

export interface UpdateLeavePolicyPayload {
  readonly lvpName?: string;
  readonly lvpIsPaid?: boolean;
  readonly lvpIsStatutory?: boolean;
  readonly lvpAnnualEntitlementDays?: number;
  readonly lvpAccrualMethod?: LeaveAccrualMethod;
  readonly lvpMaxCarryOverDays?: number;
  readonly lvpIsConvertibleToCash?: boolean;
  readonly lvpMinTenureMonths?: number;
  readonly lvpRequiresAttachment?: boolean;
  readonly lvpAttachmentIsMedicalSpi?: boolean;
  readonly lvpAllowHalfDay?: boolean;
  readonly lvpIsActive?: boolean;
}

export interface SubmitLeaveRequestPayload {
  readonly lvpId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly isHalfDay: boolean;
  readonly halfDaySlot?: LeaveHalfDaySlot | null;
  readonly reason: string;
  readonly lvrAttachmentDocId?: string | null;
}

export type AdjustLeaveBalancePayload =
  | {
      readonly action: "MANUAL_ADJUSTMENT";
      readonly empId: string;
      readonly lvpId: string;
      readonly cycleYear: number;
      readonly deltaDays: number;
      readonly reasonCode: string;
    }
  | {
      readonly action: "RUN_MONTHLY_ACCRUAL";
      readonly cycleYear: number;
      readonly empId?: string;
      readonly lvpId?: string;
    }
  | {
      readonly action: "RUN_ANNUAL_GRANT";
      readonly cycleYear: number;
      readonly empId?: string;
      readonly lvpId?: string;
    }
  | {
      readonly action: "RUN_YEAR_END_CLOSE";
      readonly cycleYear: number;
      readonly empId: string;
      readonly lvpId: string;
    };

/**
 * React-memory-only client hook fetching live RLS-scoped Leave & Time-Off state
 * from `/api/workspace/leave/state` and dispatching mutations cleanly.
 */
export function useLeaveWorkspace(options?: { readonly enabled?: boolean }) {
  const enabled = options?.enabled !== false;
  const [state, setState] = React.useState<LeaveWorkspaceStateDto | null>(null);
  const [loading, setLoading] = React.useState<boolean>(enabled);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<boolean>(false);

  const refresh = React.useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError(null);
    const res = await callWorkspaceApi<
      LeaveWorkspaceStateDto & Record<string, unknown>
    >("/api/workspace/leave/state", "GET");
    if (res.ok && res.data && Array.isArray(res.data.policies)) {
      setState(res.data);
    } else {
      setError(
        res.data?.message ??
          "Unable to load Leave & Time-Off records from the server."
      );
    }
    setLoading(false);
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled) return;
    let active = true;

    void callWorkspaceApi<LeaveWorkspaceStateDto & Record<string, unknown>>(
      "/api/workspace/leave/state",
      "GET"
    ).then((res) => {
      if (!active) return;
      if (res.ok && res.data && Array.isArray(res.data.policies)) {
        setState(res.data);
        setError(null);
      } else {
        setError(
          res.data?.message ??
            "Unable to load Leave & Time-Off records from the server."
        );
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [enabled]);

  const runMutation = React.useCallback(
    async (
      url: string,
      method: "POST" | "PATCH",
      body: unknown
    ): Promise<LeaveMutationResult> => {
      setBusy(true);
      try {
        const res = await callWorkspaceApi<{
          readonly ok?: boolean;
          readonly code?: string;
          readonly message?: string;
        }>(url, method, body);

        if (res.ok) {
          await refresh();
          return {
            ok: true,
            message: res.data.message ?? "Leave action completed.",
          };
        }

        return {
          ok: false,
          code: res.data.code ?? `HTTP_${res.httpStatus}`,
          message:
            res.data.message ??
            "The leave request could not be processed by the server.",
        };
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const createPolicy = React.useCallback(
    (payload: CreateLeavePolicyPayload) =>
      runMutation("/api/workspace/leave/policies", "POST", payload),
    [runMutation]
  );

  const updatePolicy = React.useCallback(
    (lvpId: string, payload: UpdateLeavePolicyPayload) =>
      runMutation(`/api/workspace/leave/policies/${lvpId}`, "PATCH", payload),
    [runMutation]
  );

  const submitRequest = React.useCallback(
    (payload: SubmitLeaveRequestPayload) =>
      runMutation("/api/workspace/leave/requests", "POST", payload),
    [runMutation]
  );

  const decideRequest = React.useCallback(
    (
      lvrId: string,
      payload: {
        readonly decision: "APPROVED" | "REJECTED";
        readonly decisionNotes: string;
      }
    ) =>
      runMutation(
        `/api/workspace/leave/requests/${lvrId}/decision`,
        "PATCH",
        payload
      ),
    [runMutation]
  );

  const cancelRequest = React.useCallback(
    (lvrId: string, reason: string = "") =>
      runMutation(`/api/workspace/leave/requests/${lvrId}/cancel`, "POST", {
        reason,
      }),
    [runMutation]
  );

  const adjustBalances = React.useCallback(
    (payload: AdjustLeaveBalancePayload) =>
      runMutation("/api/workspace/leave/balances/adjust", "POST", payload),
    [runMutation]
  );

  return {
    state,
    loading,
    error,
    busy,
    refresh,
    createPolicy,
    updatePolicy,
    submitRequest,
    decideRequest,
    cancelRequest,
    adjustBalances,
  };
}
