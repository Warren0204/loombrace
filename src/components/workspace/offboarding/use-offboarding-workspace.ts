"use client";

import * as React from "react";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  AssetCategory,
  AssetStatus,
  ClearanceDepartment,
  ClearanceItemStatus,
  OffboardingReason,
} from "@/lib/workspace/offboarding-engine";
import type {
  OffboardingWorkspaceStateDto,
  OffboardingWorkspaceView,
} from "@/modules/offboarding/service";

export interface OffboardingActionOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
}

export function useOffboardingWorkspace(view: OffboardingWorkspaceView) {
  const [state, setState] = React.useState<OffboardingWorkspaceStateDto | null>(
    null
  );
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadState = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await callWorkspaceApi<
      OffboardingWorkspaceStateDto & Record<string, unknown>
    >(`/api/workspace/offboarding/state?view=${encodeURIComponent(view)}`, "GET");
    setLoading(false);

    if (res.ok) {
      setState(res.data);
    } else {
      setError(
        res.data.message ?? "Unable to load offboarding and IT asset records."
      );
    }
  }, [view]);

  React.useEffect(() => {
    let active = true;
    void (async () => {
      await Promise.resolve();
      if (!active) return;
      await loadState();
    })();
    return () => {
      active = false;
    };
  }, [loadState]);

  const runMutation = React.useCallback(
    async (
      url: string,
      method: "POST" | "PATCH",
      body: unknown
    ): Promise<OffboardingActionOutcome> => {
      setBusy(true);
      const res = await callWorkspaceApi<{
        message?: string;
      }>(url, method, body);
      setBusy(false);

      if (res.ok) {
        await loadState();
        return {
          ok: true,
          message: res.data.message ?? "Saved changes.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Action could not be completed.",
      };
    },
    [loadState]
  );

  const createAsset = React.useCallback(
    (payload: {
      assetTag: string;
      category: AssetCategory;
      modelName: string;
      serialNumber?: string | null;
      status: AssetStatus;
      assignedEmpId?: string | null;
      assignedOuId?: string | null;
      replacementValueCentavos: number;
      notes?: string;
    }) => runMutation("/api/workspace/offboarding/assets", "POST", payload),
    [runMutation]
  );

  const updateAsset = React.useCallback(
    (
      astId: string,
      payload: {
        status?: AssetStatus;
        assignedEmpId?: string | null;
        assignedOuId?: string | null;
        returnCondition?: string | null;
        replacementValueCentavos?: number;
        notes?: string;
      }
    ) =>
      runMutation(
        `/api/workspace/offboarding/assets/${encodeURIComponent(astId)}`,
        "PATCH",
        payload
      ),
    [runMutation]
  );

  const createCase = React.useCallback(
    (payload: {
      empId: string;
      reason: OffboardingReason;
      noticeDate: string;
      lastWorkingDate: string;
      successorEmpId?: string | null;
      exitNotes?: string | null;
    }) => runMutation("/api/workspace/offboarding/cases", "POST", payload),
    [runMutation]
  );

  const updateClearance = React.useCallback(
    (
      ofbId: string,
      department: ClearanceDepartment,
      payload: { status: ClearanceItemStatus; signoffNotes: string }
    ) =>
      runMutation(
        `/api/workspace/offboarding/cases/${encodeURIComponent(ofbId)}/clearances/${encodeURIComponent(department)}`,
        "PATCH",
        payload
      ),
    [runMutation]
  );

  const executeKillSwitch = React.useCallback(
    (ofbId: string, successorEmpId?: string | null) =>
      runMutation(
        `/api/workspace/offboarding/cases/${encodeURIComponent(ofbId)}/execute-kill-switch`,
        "POST",
        successorEmpId !== undefined ? { successorEmpId } : {}
      ),
    [runMutation]
  );

  const clearFinalPay = React.useCallback(
    (
      ofbId: string,
      payload: {
        finalPayPayrollPeriodId?: string | null;
        postAssetDeductionToPayroll: boolean;
      }
    ) =>
      runMutation(
        `/api/workspace/offboarding/cases/${encodeURIComponent(ofbId)}/clear-final-pay`,
        "POST",
        payload
      ),
    [runMutation]
  );

  const completeCase = React.useCallback(
    (ofbId: string) =>
      runMutation(
        `/api/workspace/offboarding/cases/${encodeURIComponent(ofbId)}/complete`,
        "POST",
        {}
      ),
    [runMutation]
  );

  const issueCoe = React.useCallback(
    (ofbId: string, includeCompensation: boolean) =>
      runMutation(
        `/api/workspace/offboarding/cases/${encodeURIComponent(ofbId)}/issue-coe`,
        "POST",
        { includeCompensation }
      ),
    [runMutation]
  );

  return {
    state,
    loading,
    busy,
    error,
    refresh: loadState,
    createAsset,
    updateAsset,
    createCase,
    updateClearance,
    executeKillSwitch,
    clearFinalPay,
    completeCase,
    issueCoe,
  };
}
