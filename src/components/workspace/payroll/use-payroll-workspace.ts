"use client";

import * as React from "react";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  PayrollAdjustmentKind,
  PayrollJurisdiction,
  PayrollPayFrequency,
  PayrollStatutoryHalf,
} from "@/lib/workspace/payroll-engine";
import type { PayrollWorkspaceStateDto } from "@/modules/payroll/service";

export interface PayrollMutationResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
}

export interface UpsertCompensationPayload {
  readonly currency: "PHP" | "USD";
  readonly payFrequency: PayrollPayFrequency;
  readonly monthlyBasicCentavos: number;
  readonly deMinimisMonthlyCentavos: number;
  readonly taxableAllowanceMonthlyCentavos: number;
  readonly workDaysPerYear: 261 | 313;
  readonly isMwe: boolean;
  readonly sssExempt: boolean;
  readonly philhealthExempt: boolean;
  readonly pagibigExempt: boolean;
  readonly bankName?: string | null;
  readonly bankAccountNumber?: string | null;
  readonly effectiveFrom: string;
}

export interface CreatePayrollPeriodPayload {
  readonly prpCode: string;
  readonly prpLabel: string;
  readonly jurisdiction: PayrollJurisdiction;
  readonly payFrequency: PayrollPayFrequency;
  readonly statutoryHalf: PayrollStatutoryHalf;
  readonly cutoffStartDate: string;
  readonly cutoffEndDate: string;
  readonly payDate: string;
}

export interface CreatePayrollAdjustmentPayload {
  readonly empId: string;
  readonly kind: PayrollAdjustmentKind;
  readonly label: string;
  readonly amountCentavos: number;
  readonly sourceRef?: string | null;
}

/**
 * React-memory-only client hook fetching live RLS-scoped PH Statutory Payroll
 * state from `/api/workspace/payroll/state` and executing audited mutations.
 */
export function usePayrollWorkspace() {
  const [state, setState] = React.useState<PayrollWorkspaceStateDto | null>(
    null
  );
  const [selectedPeriodId, setSelectedPeriodId] = React.useState<string | null>(
    null
  );
  const [loading, setLoading] = React.useState<boolean>(true);
  const [error, setError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [busy, setBusy] = React.useState<boolean>(false);

  const loadState = React.useCallback(async (periodId?: string | null) => {
    setLoading(true);
    setError(null);
    const url = periodId
      ? `/api/workspace/payroll/state?periodId=${encodeURIComponent(periodId)}`
      : "/api/workspace/payroll/state";
    const res = await callWorkspaceApi<
      PayrollWorkspaceStateDto & Record<string, unknown>
    >(url, "GET");

    if (res.ok && res.data && Array.isArray(res.data.periods)) {
      setState(res.data);
      setSelectedPeriodId(res.data.selectedPeriodId ?? null);
    } else {
      setError({
        code: res.data?.code,
        message:
          res.data?.message ??
          "Unable to load payroll records from the server.",
      });
    }
    setLoading(false);
  }, []);

  React.useEffect(() => {
    let active = true;
    void callWorkspaceApi<PayrollWorkspaceStateDto & Record<string, unknown>>(
      "/api/workspace/payroll/state",
      "GET"
    ).then((res) => {
      if (!active) return;
      if (res.ok && res.data && Array.isArray(res.data.periods)) {
        setState(res.data);
        setSelectedPeriodId(res.data.selectedPeriodId ?? null);
        setError(null);
      } else {
        setError({
          code: res.data?.code,
          message:
            res.data?.message ??
            "Unable to load payroll records from the server.",
        });
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectPeriod = React.useCallback(
    async (prpId: string) => {
      setSelectedPeriodId(prpId);
      await loadState(prpId);
    },
    [loadState]
  );

  const refresh = React.useCallback(async () => {
    await loadState(selectedPeriodId);
  }, [loadState, selectedPeriodId]);

  const runMutation = React.useCallback(
    async (
      url: string,
      method: "POST" | "PUT" | "DELETE",
      body?: unknown,
      overridePeriodId?: string | null
    ): Promise<PayrollMutationResult> => {
      setBusy(true);
      try {
        const res = await callWorkspaceApi<{
          readonly ok?: boolean;
          readonly code?: string;
          readonly message?: string;
          readonly period?: { readonly prpId?: string };
        }>(url, method, body);

        if (res.ok) {
          const nextPeriodId =
            overridePeriodId !== undefined
              ? overridePeriodId
              : res.data.period?.prpId ?? selectedPeriodId;
          await loadState(nextPeriodId);
          return {
            ok: true,
            message: res.data.message ?? "Payroll action completed.",
          };
        }

        return {
          ok: false,
          code: res.data.code ?? `HTTP_${res.httpStatus}`,
          message:
            res.data.message ?? "Payroll action could not be completed.",
        };
      } finally {
        setBusy(false);
      }
    },
    [loadState, selectedPeriodId]
  );

  const upsertCompensation = React.useCallback(
    (empId: string, payload: UpsertCompensationPayload) =>
      runMutation(
        `/api/workspace/payroll/compensation/${encodeURIComponent(empId)}`,
        "PUT",
        payload
      ),
    [runMutation]
  );

  const createPeriod = React.useCallback(
    (payload: CreatePayrollPeriodPayload) =>
      runMutation("/api/workspace/payroll/periods", "POST", payload),
    [runMutation]
  );

  const addAdjustment = React.useCallback(
    (prpId: string, payload: CreatePayrollAdjustmentPayload) =>
      runMutation(
        `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/adjustments`,
        "POST",
        payload,
        prpId
      ),
    [runMutation]
  );

  const deleteAdjustment = React.useCallback(
    (prpId: string, praId: string) =>
      runMutation(
        `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/adjustments/${encodeURIComponent(praId)}`,
        "DELETE",
        undefined,
        prpId
      ),
    [runMutation]
  );

  const computePeriod = React.useCallback(
    (prpId: string) =>
      runMutation(
        `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/compute`,
        "POST",
        undefined,
        prpId
      ),
    [runMutation]
  );

  const approvePeriod = React.useCallback(
    (prpId: string) =>
      runMutation(
        `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/approve`,
        "POST",
        undefined,
        prpId
      ),
    [runMutation]
  );

  const finalizePeriod = React.useCallback(
    (prpId: string, confirmationChecked: boolean) =>
      runMutation(
        `/api/workspace/payroll/periods/${encodeURIComponent(prpId)}/finalize`,
        "POST",
        { confirmationChecked },
        prpId
      ),
    [runMutation]
  );

  return {
    state,
    selectedPeriodId,
    loading,
    error,
    busy,
    selectPeriod,
    refresh,
    upsertCompensation,
    createPeriod,
    addAdjustment,
    deleteAdjustment,
    computePeriod,
    approvePeriod,
    finalizePeriod,
  };
}
