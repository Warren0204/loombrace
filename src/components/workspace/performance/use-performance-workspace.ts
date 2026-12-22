"use client";

import * as React from "react";
import type {
  PerfCycleKind,
  PerfCycleStatus,
  PerfGoalKind,
  PerfRatingBand,
  PerformanceKeyResultDto,
} from "@/lib/workspace/performance-engine";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type {
  PerformanceWorkspaceStateDto,
  PerformanceWorkspaceView,
} from "@/modules/performance/service";

export interface PerformanceActionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
}

export function usePerformanceWorkspace(view: PerformanceWorkspaceView) {
  const [state, setState] = React.useState<PerformanceWorkspaceStateDto | null>(
    null
  );
  const [selectedCycleId, setSelectedCycleId] = React.useState<string | null>(
    null
  );
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const loadState = React.useCallback(
    async (cycleIdOverride?: string | null) => {
      const qs = new URLSearchParams({ view });
      if (cycleIdOverride) {
        qs.set("cycleId", cycleIdOverride);
      }
      const res = await callWorkspaceApi<
        PerformanceWorkspaceStateDto & Record<string, unknown>
      >(`/api/workspace/performance/state?${qs.toString()}`, "GET");

      if (res.ok && res.data && Array.isArray(res.data.cycles)) {
        setState(res.data);
        setSelectedCycleId(res.data.selectedCycleId);
        setError(null);
      } else {
        setError(
          res.data?.message ?? "Unable to load performance workspace state."
        );
      }
      setLoading(false);
    },
    [view]
  );

  React.useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ view });
    void callWorkspaceApi<
      PerformanceWorkspaceStateDto & Record<string, unknown>
    >(`/api/workspace/performance/state?${qs.toString()}`, "GET").then((res) => {
      if (!active) return;
      if (res.ok && res.data && Array.isArray(res.data.cycles)) {
        setState(res.data);
        setSelectedCycleId(res.data.selectedCycleId);
        setError(null);
      } else {
        setError(
          res.data?.message ?? "Unable to load performance workspace state."
        );
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [view]);

  const selectCycle = React.useCallback(
    async (cycleId: string) => {
      setSelectedCycleId(cycleId);
      setLoading(true);
      await loadState(cycleId);
    },
    [loadState]
  );

  const refresh = React.useCallback(async () => {
    setLoading(true);
    await loadState(selectedCycleId);
  }, [loadState, selectedCycleId]);

  const createCycle = React.useCallback(
    async (payload: {
      code: string;
      title: string;
      kind: PerfCycleKind;
      periodStartDate: string;
      periodEndDate: string;
      selfReviewDueDate: string;
      managerReviewDueDate: string;
      calibrationDueDate: string;
      initialStatus: "DRAFT" | "GOAL_SETTING";
      ratingScaleMax: number;
      requireWeightSum100: boolean;
    }): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<
        { message?: string; cycle?: { pcyId?: string } } & Record<string, unknown>
      >("/api/workspace/performance/cycles", "POST", payload);
      setBusy(false);
      if (res.ok) {
        const nextId = res.data.cycle?.pcyId ?? selectedCycleId;
        await loadState(nextId);
        return {
          ok: true,
          message: res.data.message ?? "Created performance cycle.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to create performance cycle.",
      };
    },
    [loadState, selectedCycleId]
  );

  const advanceCycleStatus = React.useCallback(
    async (
      pcyId: string,
      status: PerfCycleStatus
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/cycles/${encodeURIComponent(pcyId)}/status`,
        "PATCH",
        { status }
      );
      setBusy(false);
      if (res.ok) {
        await loadState(pcyId);
        return {
          ok: true,
          message: res.data.message ?? `Cycle updated to ${status}.`,
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to advance cycle status.",
      };
    },
    [loadState]
  );

  const createGoal = React.useCallback(
    async (payload: {
      pcyId: string;
      empId?: string;
      kind: PerfGoalKind;
      title: string;
      description: string;
      keyResults: PerformanceKeyResultDto[];
      weightPct: number;
      progressPct: number;
      status?: "DRAFT" | "ACTIVE";
    }): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        "/api/workspace/performance/goals",
        "POST",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId ?? payload.pcyId);
        return {
          ok: true,
          message: res.data.message ?? "Added goal.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to add goal.",
      };
    },
    [loadState, selectedCycleId]
  );

  const updateGoal = React.useCallback(
    async (
      pglId: string,
      payload: {
        kind?: PerfGoalKind;
        title?: string;
        description?: string;
        weightPct?: number;
        progressPct?: number;
        status?: "DRAFT" | "ACTIVE" | "CANCELLED";
      }
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/goals/${encodeURIComponent(pglId)}`,
        "PATCH",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Updated goal.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to update goal.",
      };
    },
    [loadState, selectedCycleId]
  );

  const deleteGoal = React.useCallback(
    async (pglId: string): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/goals/${encodeURIComponent(pglId)}`,
        "DELETE"
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Removed goal.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to remove goal.",
      };
    },
    [loadState, selectedCycleId]
  );

  const submitSelfReview = React.useCallback(
    async (
      prvId: string,
      payload: {
        selfSummary: string;
        scores: Array<{ pglId: string; scoreX100: number; progressPct?: number }>;
      }
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/reviews/${encodeURIComponent(prvId)}/self-review`,
        "POST",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Self-review submitted.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to submit self-review.",
      };
    },
    [loadState, selectedCycleId]
  );

  const submitManagerReview = React.useCallback(
    async (
      prvId: string,
      payload: {
        managerSummary: string;
        managerStrengths: string;
        managerGrowthAreas: string;
        scores: Array<{ pglId: string; scoreX100: number }>;
      }
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/reviews/${encodeURIComponent(prvId)}/manager-review`,
        "POST",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Manager review submitted.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to submit manager review.",
      };
    },
    [loadState, selectedCycleId]
  );

  const calibrateReview = React.useCallback(
    async (
      prvId: string,
      payload: {
        calibratedScoreX100: number;
        calibratedRatingBand?: PerfRatingBand;
        calibrationNotes: string;
      }
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/reviews/${encodeURIComponent(prvId)}/calibrate`,
        "POST",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Calibration locked.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to lock calibration.",
      };
    },
    [loadState, selectedCycleId]
  );

  const acknowledgeReview = React.useCallback(
    async (
      prvId: string,
      payload: {
        consentChecked: boolean;
        typedLegalName: string;
        employeeComment?: string;
      }
    ): Promise<PerformanceActionResult> => {
      setBusy(true);
      const res = await callWorkspaceApi<{ message?: string } & Record<string, unknown>>(
        `/api/workspace/performance/reviews/${encodeURIComponent(prvId)}/acknowledge`,
        "POST",
        payload
      );
      setBusy(false);
      if (res.ok) {
        await loadState(selectedCycleId);
        return {
          ok: true,
          message: res.data.message ?? "Review acknowledged and archived.",
        };
      }
      return {
        ok: false,
        code: res.data.code,
        message: res.data.message ?? "Unable to acknowledge review.",
      };
    },
    [loadState, selectedCycleId]
  );

  return {
    state,
    selectedCycleId,
    loading,
    error,
    busy,
    selectCycle,
    refresh,
    createCycle,
    advanceCycleStatus,
    createGoal,
    updateGoal,
    deleteGoal,
    submitSelfReview,
    submitManagerReview,
    calibrateReview,
    acknowledgeReview,
  };
}
