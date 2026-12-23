"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileImage,
  FileText,
  FileUp,
  HeartPulse,
  Layers,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { HrVaultNoticePayload } from "@/components/workspace/hr-vault-panel";
import {
  AiPrecheckSummary,
  AiQualityGradePill,
} from "@/components/workspace/ai/ai-precheck-summary";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import {
  getVaultFileTypeBadge,
  toVaultPresignedPreviewInput,
  useVaultDocumentPreview,
  VaultDocumentPreview,
} from "@/components/workspace/vault/vault-document-preview";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import type { AiDocumentPrecheckDto } from "@/modules/ai-governance/service";
import {
  VAULT_DOCUMENT_TYPE_LABELS,
  type SelfDocumentStatus,
  type VaultAvScanStatus,
  type WorkspaceSelfDocument,
} from "@/lib/fixtures/workspace-self-service";
import { cn } from "@/lib/utils";
import {
  evaluateOutOfOuScopeProbe,
  evaluatePresignAnomalyCounter,
  isOuWithinActorScope,
  PRESIGN_ANOMALY_THRESHOLD,
  previewChecklistTemplateSwap,
  resolvePresignAnomalyReferenceMs,
  type PresignAnomalySummary,
  type PresignedGetDescriptor,
} from "@/lib/workspace/hr-ops";
import { formatBytesReadable } from "@/lib/workspace/self-service";

export interface VaultVerificationTabProps {
  readonly onNotify: (notice: HrVaultNoticePayload) => void;
}

type QueueStatusFilter =
  | "ALL"
  | "SUBMITTED"
  | "NEEDS_RESUBMISSION"
  | "WAIVED"
  | "VERIFIED"
  | "PENDING";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const STATUS_BADGE_META: Record<
  SelfDocumentStatus,
  {
    readonly label: string;
    readonly className: string;
    readonly Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  PENDING: {
    label: "Pending",
    className: "border-border bg-surface-subtle text-foreground",
    Icon: Clock,
  },
  SUBMITTED: {
    label: "Submitted",
    className: "border-primary/30 bg-primary-subtle text-primary",
    Icon: FileUp,
  },
  NEEDS_RESUBMISSION: {
    label: "Needs Resubmission",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
    Icon: XCircle,
  },
  WAIVED: {
    label: "Waived",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
    Icon: AlertTriangle,
  },
  VERIFIED: {
    label: "Verified",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
    Icon: CheckCircle2,
  },
  ARCHIVED_UNFULFILLED: {
    label: "Archived Slot",
    className: "border-border bg-muted text-muted-foreground",
    Icon: Clock,
  },
  DISPOSED: {
    label: "Disposed",
    className: "border-border bg-muted text-muted-foreground",
    Icon: Lock,
  },
};

const AV_BADGE_META: Record<
  VaultAvScanStatus,
  { readonly label: string; readonly className: string }
> = {
  CLEAN: {
    label: "AV CLEAN",
    className:
      "border-status-working-border bg-status-working-bg text-status-working-fg",
  },
  PENDING: {
    label: "AV PENDING",
    className:
      "border-status-break-border bg-status-break-bg text-status-break-fg",
  },
  INFECTED: {
    label: "AV INFECTED",
    className:
      "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg",
  },
  NOT_APPLICABLE: {
    label: "No File",
    className: "border-border bg-surface-subtle text-muted-foreground",
  },
};

export function VaultVerificationTab({ onNotify }: VaultVerificationTabProps) {
  const {
    isLiveMode,
    organization,
    aiEnabledScopes,
    activeMember,
    orgUnits,
    employees,
    preBoardingHires,
    selfServiceDocuments,
    checklistTemplates,
    presignGetEvents,
    recordPresignedGetAccess,
    verifyVaultDocument,
    verifyDocumentIntegrity,
    applyEmployeeChecklistSwap,
    refreshWorkspaceState,
  } = useWorkspaceState();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<QueueStatusFilter>("ALL");
  const [pemeOnly, setPemeOnly] = React.useState(false);

  // Governed AI Document Pre-Check state (loaded strictly when org_ai_features_enabled = true)
  const [prechecksByDocId, setPrechecksByDocId] = React.useState<
    Record<string, AiDocumentPrecheckDto>
  >({});
  const [runningPrecheckDocId, setRunningPrecheckDocId] = React.useState<
    string | null
  >(null);
  const [aiDecisionSubmitting, setAiDecisionSubmitting] = React.useState(false);
  const [aiReviewNote, setAiReviewNote] = React.useState("");
  const [explainerOpen, setExplainerOpen] = React.useState(false);

  const aiEnabled =
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("DOC_OCR_BLUR");
  const explainerEnabled =
    isLiveMode &&
    organization.org_ai_features_enabled &&
    aiEnabledScopes.includes("COMPLIANCE_EXPLAINER");

  const loadAiPrechecks = React.useCallback(async () => {
    if (!isLiveMode || !aiEnabled) {
      setPrechecksByDocId({});
      return;
    }
    const response = await fetch("/api/workspace/ai/prechecks?limit=100", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return;
    const data = (await response.json()) as {
      readonly prechecks?: readonly AiDocumentPrecheckDto[];
    };
    const nextMap: Record<string, AiDocumentPrecheckDto> = {};
    for (const item of data.prechecks ?? []) {
      if (!nextMap[item.docId]) {
        nextMap[item.docId] = item;
      }
    }
    setPrechecksByDocId(nextMap);
  }, [aiEnabled, isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode || !aiEnabled) return;
    let cancelled = false;
    void fetch("/api/workspace/ai/prechecks?limit=100", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (cancelled || !response.ok) return;
        const data = (await response.json()) as {
          readonly prechecks?: readonly AiDocumentPrecheckDto[];
        };
        if (cancelled) return;
        const nextMap: Record<string, AiDocumentPrecheckDto> = {};
        for (const item of data.prechecks ?? []) {
          if (!nextMap[item.docId]) {
            nextMap[item.docId] = item;
          }
        }
        setPrechecksByDocId(nextMap);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [aiEnabled, isLiveMode]);

  // Security probe alerts (initialized/updated solely in event handlers)
  const [ouWallAlert, setOuWallAlert] = React.useState<{
    readonly tone: "error" | "neutral";
    readonly code: string;
    readonly message: string;
  } | null>(null);
  const [aal2ProbeAlert, setAal2ProbeAlert] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);

  // Document inspector Sheet & secure preview state
  const [inspectedDocId, setInspectedDocId] = React.useState<string | null>(
    null
  );
  const [presignedPreview, setPresignedPreview] =
    React.useState<PresignedGetDescriptor | null>(null);
  const [fullscreenPreviewOpen, setFullscreenPreviewOpen] =
    React.useState(false);
  const [sheetAlert, setSheetAlert] = React.useState<{
    readonly tone: "success" | "error";
    readonly code?: string;
    readonly message: string;
  } | null>(null);
  const [resubmitReason, setResubmitReason] = React.useState("");
  const resubmitTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const preview = useVaultDocumentPreview();

  // Non-Destructive Checklist Template Swap Dialog state
  const [swapDialogOpen, setSwapDialogOpen] = React.useState(false);
  const [swapEmpId, setSwapEmpId] = React.useState<string>("emp-007");
  const [swapTemplateId, setSwapTemplateId] =
    React.useState<string>("chk-ph-bpo-night");

  const unitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((emp) => [emp.emp_id, emp])),
    [employees]
  );
  const preHireById = React.useMemo(
    () => new Map(preBoardingHires.map((hire) => [hire.pre_emp_id, hire])),
    [preBoardingHires]
  );

  // Strictly OU-scoped active verification documents (excludes DISPOSED & ARCHIVED_UNFULFILLED from main queue)
  const scopedQueueDocs = React.useMemo(() => {
    return selfServiceDocuments.filter(
      (doc) =>
        doc.doc_status !== "DISPOSED" &&
        doc.doc_status !== "ARCHIVED_UNFULFILLED" &&
        !doc.tpl_requires_notarization &&
        isOuWithinActorScope(activeMember, doc.doc_ou_id, orgUnits)
    );
  }, [activeMember, orgUnits, selfServiceDocuments]);

  const hiddenOutOfOuDocsCount = React.useMemo(() => {
    return selfServiceDocuments.filter(
      (doc) =>
        doc.doc_status !== "DISPOSED" &&
        doc.doc_status !== "ARCHIVED_UNFULFILLED" &&
        !isOuWithinActorScope(activeMember, doc.doc_ou_id, orgUnits)
    ).length;
  }, [activeMember, orgUnits, selfServiceDocuments]);

  const filteredDocs = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedQueueDocs.filter((doc) => {
      if (statusFilter !== "ALL" && doc.doc_status !== statusFilter) {
        return false;
      }
      if (pemeOnly && !doc.doc_is_health_spi) {
        return false;
      }
      if (q.length > 0) {
        const emp = employeeById.get(doc.doc_emp_id);
        const preHire = preHireById.get(doc.doc_emp_id);
        const haystack = [
          doc.doc_id,
          doc.doc_title,
          doc.doc_tpl_code,
          emp?.emp_legal_full_name ?? preHire?.emp_legal_full_name ?? "",
          emp?.emp_code ?? (preHire ? "PRE-BOARDING" : ""),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [employeeById, pemeOnly, preHireById, scopedQueueDocs, searchQuery, statusFilter]);

  const inspectedDoc: WorkspaceSelfDocument | null = React.useMemo(() => {
    if (!inspectedDocId) return null;
    return (
      scopedQueueDocs.find((doc) => doc.doc_id === inspectedDocId) ?? null
    );
  }, [inspectedDocId, scopedQueueDocs]);

  // Shared deterministic rolling 10-minute anomaly summary without calling Date.now() in render
  const presignAnomalySummary: PresignAnomalySummary = React.useMemo(() => {
    const latestTimestampMs = resolvePresignAnomalyReferenceMs(
      presignGetEvents,
      activeMember.mem_id
    );
    return evaluatePresignAnomalyCounter({
      events: presignGetEvents,
      actorMemId: activeMember.mem_id,
      referenceNowMs: latestTimestampMs,
    });
  }, [activeMember.mem_id, presignGetEvents]);

  // Active in-scope employees for Checklist Template Swap
  const scopedActiveEmployees = React.useMemo(
    () =>
      employees.filter(
        (emp) =>
          emp.emp_lifecycle_status === "ACTIVE" &&
          isOuWithinActorScope(activeMember, emp.emp_ou_id, orgUnits)
      ),
    [activeMember, employees, orgUnits]
  );

  const resolvedSwapEmpId = scopedActiveEmployees.some(
    (emp) => emp.emp_id === swapEmpId
  )
    ? swapEmpId
    : (scopedActiveEmployees[0]?.emp_id ?? "");

  const swapEmployeeItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of scopedActiveEmployees) {
      map[emp.emp_id] = `${emp.emp_legal_full_name} (${emp.emp_code})`;
    }
    return map;
  }, [scopedActiveEmployees]);

  const swapTemplateItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const tpl of checklistTemplates) {
      map[tpl.chk_id] = tpl.chk_name;
    }
    return map;
  }, [checklistTemplates]);

  const activeSwapTemplate = React.useMemo(
    () =>
      checklistTemplates.find((tpl) => tpl.chk_id === swapTemplateId) ??
      checklistTemplates[0],
    [checklistTemplates, swapTemplateId]
  );

  const swapPreview = React.useMemo(() => {
    if (!resolvedSwapEmpId || !activeSwapTemplate) return null;
    const empDocs = selfServiceDocuments.filter(
      (doc) => doc.doc_emp_id === resolvedSwapEmpId
    );
    return previewChecklistTemplateSwap(empDocs, activeSwapTemplate);
  }, [activeSwapTemplate, resolvedSwapEmpId, selfServiceDocuments]);

  // Handlers
  const isAutoPreviewEligible = (doc: WorkspaceSelfDocument): boolean =>
    isLiveMode &&
    doc.doc_status !== "PENDING" &&
    doc.doc_status !== "DISPOSED" &&
    Boolean(doc.doc_storage_object_key) &&
    Boolean(doc.doc_file_name) &&
    doc.doc_av_scan_status === "CLEAN";

  const handleIssuePresignedGet = async (
    doc: WorkspaceSelfDocument,
    simulateBurstCount = 1,
    options?: {
      readonly loadBinaryPreview?: boolean;
      readonly silentSuccessBanner?: boolean;
    }
  ) => {
    const loadBinary = options?.loadBinaryPreview ?? true;
    const ticket = loadBinary ? preview.beginLoading(doc.doc_id) : undefined;

    const result = await recordPresignedGetAccess({
      docId: doc.doc_id,
      simulateBurstCount,
    });

    if (!result.ok) {
      setPresignedPreview(null);
      if (ticket) {
        preview.failPreview(ticket, doc.doc_id, {
          status: "error",
          code: result.code ?? null,
          message: result.message,
        });
      }
      setSheetAlert({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setPresignedPreview(result.descriptor ?? null);

    if (loadBinary && result.descriptor) {
      void preview.loadFromPresigned(
        doc.doc_id,
        toVaultPresignedPreviewInput(result.descriptor, doc),
        ticket
      );
    }

    if (result.anomaly?.isAnomaly || !options?.silentSuccessBanner) {
      setSheetAlert({
        tone: result.anomaly?.isAnomaly ? "error" : "success",
        code: result.anomaly?.alertCode ?? undefined,
        message: result.message,
      });
      onNotify({
        tone: result.anomaly?.isAnomaly ? "error" : "success",
        code: result.anomaly?.alertCode ?? undefined,
        message: result.message,
      });
    }
  };

  const handleOpenInspector = (doc: WorkspaceSelfDocument) => {
    preview.resetPreview();
    setFullscreenPreviewOpen(false);
    setInspectedDocId(doc.doc_id);
    setPresignedPreview(null);
    setSheetAlert(null);
    setResubmitReason(doc.doc_rejection_reason ?? "");
    setAiReviewNote("");

    if (isAutoPreviewEligible(doc)) {
      void handleIssuePresignedGet(doc, 1, {
        loadBinaryPreview: true,
        silentSuccessBanner: true,
      });
    }
  };

  const handleCloseInspector = (open: boolean) => {
    if (!open) {
      preview.resetPreview();
      setFullscreenPreviewOpen(false);
      setInspectedDocId(null);
      setPresignedPreview(null);
      setSheetAlert(null);
      setResubmitReason("");
      setAiReviewNote("");
    }
  };

  const isAiPrecheckEligible = (doc: WorkspaceSelfDocument): boolean =>
    aiEnabled &&
    !doc.doc_is_health_spi &&
    doc.doc_type !== "HEALTH_PEME" &&
    doc.doc_status !== "DISPOSED" &&
    Boolean(doc.doc_file_name) &&
    (doc.doc_av_scan_status ?? "NOT_APPLICABLE") === "CLEAN";

  const handleRunAiPrecheck = async (
    doc: WorkspaceSelfDocument,
    openInspectorAfter = false
  ) => {
    if (!isLiveMode) return;
    setRunningPrecheckDocId(doc.doc_id);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly precheck?: AiDocumentPrecheckDto;
        readonly message?: string;
      }>(`/api/workspace/ai/documents/${doc.doc_id}/precheck`, "POST", {});

      if (!res.ok || !res.data.precheck) {
        const msg = res.data.message ?? "Document quality pre-check failed.";
        setSheetAlert({ tone: "error", code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      const precheck = res.data.precheck;
      setPrechecksByDocId((prev) => ({
        ...prev,
        [doc.doc_id]: precheck,
      }));
      if (openInspectorAfter) {
        handleOpenInspector(doc);
      }
      const msg =
        res.data.message ??
        `Quality pre-check completed (${precheck.qualityGrade}).`;
      setSheetAlert({ tone: "success", message: msg });
      onNotify({ tone: "success", message: msg });
    } finally {
      setRunningPrecheckDocId(null);
    }
  };

  const handleDecideAiPrecheck = async (
    precheck: AiDocumentPrecheckDto,
    decision: "HUMAN_ACCEPTED" | "HUMAN_DISMISSED",
    applySuggestedStatus: boolean
  ) => {
    if (!isLiveMode) return;
    setAiDecisionSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly precheck?: AiDocumentPrecheckDto;
        readonly appliedToDocument?: boolean;
        readonly message?: string;
      }>(`/api/workspace/ai/prechecks/${precheck.aipId}/decision`, "POST", {
        decision,
        applySuggestedStatus,
        ...(aiReviewNote.trim().length > 0
          ? { reviewNote: aiReviewNote.trim() }
          : {}),
      });

      if (!res.ok) {
        const msg =
          res.data.message ?? "Unable to record human pre-check decision.";
        setSheetAlert({ tone: "error", code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      if (res.data.precheck) {
        const updated = res.data.precheck;
        setPrechecksByDocId((prev) => ({
          ...prev,
          [updated.docId]: updated,
        }));
      }
      setAiReviewNote("");
      await Promise.all([loadAiPrechecks(), refreshWorkspaceState()]);
      const msg = res.data.message ?? "Recorded human pre-check decision.";
      setSheetAlert({ tone: "success", message: msg });
      onNotify({ tone: "success", message: msg });
    } finally {
      setAiDecisionSubmitting(false);
    }
  };

  const handleFlagResubmissionFromOverlay = () => {
    setFullscreenPreviewOpen(false);
    window.setTimeout(() => {
      resubmitTextareaRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      resubmitTextareaRef.current?.focus();
    }, 120);
  };

  const handleTestOutOfOuFetch403 = () => {
    const result = evaluateOutOfOuScopeProbe({
      actor: activeMember,
      targetOuId: "ou-finance",
      requestedRecordId: "doc-hr-fin-peme",
      orgUnits,
    });

    if (!result.allowed) {
      setOuWallAlert({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setOuWallAlert({
      tone: "neutral",
      code: "200_GLOBAL_SCOPE_ACTIVE",
      message:
        "Active session holds mgs_scope_type = ALL (/). Switch to Marco Villanueva (PEOPLE_ADMIN · Scoped Ops) in the topbar to verify the 403_OUT_OF_OU_SCOPE wall against Finance & Executive records.",
    });
    onNotify({
      tone: "neutral",
      message:
        "Global scope active (All OUs). Switch to Marco Villanueva (Scoped Ops) to test the 403_OUT_OF_OU_SCOPE boundary.",
    });
  };

  const handleTestAal2Gate403 = async () => {
    const cleanDoc =
      scopedQueueDocs.find(
        (doc) =>
          doc.doc_file_name !== null &&
          (doc.doc_av_scan_status ?? "CLEAN") === "CLEAN"
      ) ?? scopedQueueDocs[0];

    if (!cleanDoc) return;

    const result = await recordPresignedGetAccess({
      docId: cleanDoc.doc_id,
      overrideAal2Verified: false,
    });

    if (!result.ok) {
      setAal2ProbeAlert({
        code: result.code ?? "403_AAL2_MFA_REQUIRED",
        message: result.message,
      });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
    }
  };

  const handleSimulatePresignBurst = async () => {
    const cleanDoc =
      scopedQueueDocs.find(
        (doc) =>
          doc.doc_file_name !== null &&
          (doc.doc_av_scan_status ?? "CLEAN") === "CLEAN"
      ) ?? scopedQueueDocs[0];
    if (!cleanDoc) return;

    const remainingToTrigger = Math.max(
      1,
      PRESIGN_ANOMALY_THRESHOLD + 1 - presignAnomalySummary.rolling10MinCount
    );
    const result = await recordPresignedGetAccess({
      docId: cleanDoc.doc_id,
      simulateBurstCount: remainingToTrigger,
    });

    onNotify({
      tone: result.anomaly?.isAnomaly ? "error" : "success",
      code: result.anomaly?.alertCode ?? result.code,
      message: result.message,
    });
  };

  const handleVerifyDecision = async (
    doc: WorkspaceSelfDocument,
    decision: "VERIFIED" | "NEEDS_RESUBMISSION" | "WAIVED",
    options?: { readonly closeFullscreenOnSuccess?: boolean }
  ) => {
    const result = await verifyVaultDocument({
      docId: doc.doc_id,
      decision,
      rejectionReason: resubmitReason,
    });

    if (result.ok && options?.closeFullscreenOnSuccess) {
      setFullscreenPreviewOpen(false);
    }

    setSheetAlert({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  const handleVerifyIntegrity = async (doc: WorkspaceSelfDocument) => {
    const result = await verifyDocumentIntegrity(doc.doc_id);
    setSheetAlert({
      tone: result.ok && result.verified !== false ? "success" : "error",
      code: result.tamperDetected ? "TAMPER_DETECTED" : result.code,
      message: result.message,
    });
    onNotify({
      tone: result.ok && result.verified !== false ? "success" : "error",
      code: result.tamperDetected ? "TAMPER_DETECTED" : result.code,
      message: result.message,
    });
  };

  const handleConfirmChecklistSwap = async () => {
    if (!resolvedSwapEmpId || !activeSwapTemplate) return;
    const result = await applyEmployeeChecklistSwap({
      empId: resolvedSwapEmpId,
      targetTemplateId: activeSwapTemplate.chk_id,
    });

    if (result.ok) {
      setSwapDialogOpen(false);
    }
    onNotify({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* 1. Security Boundary, AAL2 & Presign Velocity Controls */}
      <div className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        {/* OU Scope Wall */}
        <div className="flex flex-col justify-between gap-3 p-5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-brand-teal">
                OU Isolation Wall
              </span>
              <Badge
                variant="outline"
                className="rounded-full font-mono text-[10px]"
              >
                {activeMember.isGlobalScope
                  ? "ALL OUs"
                  : `${hiddenOutOfOuDocsCount} out-of-OU hidden`}
              </Badge>
            </div>
            <h2 className="text-sm font-semibold text-foreground">
              {activeMember.isGlobalScope
                ? "Global OU Visibility (/)"
                : `Scoped to ${activeMember.primaryOuPath}`}
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {activeMember.isGlobalScope
                ? "Viewing both Operations and Finance & Executive 201 queues. Switch to Marco Villanueva (Scoped Ops) to confirm Finance & Executive rows are excluded."
                : "Finance & Executive and People & Culture 201 records are strictly excluded. Probe an out-of-OU fetch below to verify 403_OUT_OF_OU_SCOPE."}
            </p>
          </div>

          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleTestOutOfOuFetch403}
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
            >
              <Lock className="size-3.5" aria-hidden="true" />
              <span>Test Out-of-OU Fetch (403)</span>
            </Button>
            {ouWallAlert && (
              <div
                role="alert"
                className={cn(
                  "rounded-lg border p-2.5 text-[11px] leading-relaxed",
                  ouWallAlert.tone === "error"
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-border bg-surface-subtle text-foreground"
                )}
              >
                <p className="font-mono font-semibold">{ouWallAlert.code}</p>
                <p>{ouWallAlert.message}</p>
              </div>
            )}
          </div>
        </div>

        {/* AAL2 MFA & AV Scan Gate */}
        <div className="flex flex-col justify-between gap-3 p-5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-primary">
                NIST SP 800-63B-4 AAL2
              </span>
              <Badge
                variant="secondary"
                className="rounded-full border border-status-working-border bg-status-working-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
              >
                AAL2 Active
              </Badge>
            </div>
            <h2 className="text-sm font-semibold text-foreground">
              PEME SPI &amp; 60s Pre-Signed GET Gate
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Inspecting any binary requires active AAL2 MFA and{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px]">
                doc_av_scan_status = CLEAN
              </code>
              . Pending or infected uploads block with 422.
            </p>
          </div>

          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleTestAal2Gate403}
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
            >
              <ShieldAlert className="size-3.5 text-primary" aria-hidden="true" />
              <span>Test Unverified AAL2 Probe (403)</span>
            </Button>
            {aal2ProbeAlert && (
              <div
                role="alert"
                className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-2.5 text-[11px] leading-relaxed text-status-overbreak-fg"
              >
                <p className="font-mono font-semibold">{aal2ProbeAlert.code}</p>
                <p>{aal2ProbeAlert.message}</p>
              </div>
            )}
          </div>
        </div>

        {/* Rolling 10-Min DOC_PRESIGN_GET Anomaly Counter */}
        <div className="flex flex-col justify-between gap-3 p-5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-semibold text-foreground">
                DOC_PRESIGN_GET Velocity
              </span>
              <Badge
                variant="secondary"
                className={cn(
                  "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                  presignAnomalySummary.isAnomaly
                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                    : "border-border bg-surface-subtle text-foreground"
                )}
              >
                {presignAnomalySummary.rolling10MinCount} /{" "}
                {presignAnomalySummary.threshold} (10m)
              </Badge>
            </div>
            <h2 className="text-sm font-semibold text-foreground">
              Bulk Download Anomaly Preview
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Exceeding {PRESIGN_ANOMALY_THRESHOLD} single-object pre-signed
              downloads in 10 minutes raises a{" "}
              <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px]">
                VAULT_PRESIGN_BURST_ANOMALY
              </code>{" "}
              alert for DPO review.
            </p>
          </div>

          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleSimulatePresignBurst}
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
            >
              <Activity className="size-3.5 text-brand-teal" aria-hidden="true" />
              <span>Simulate Bulk Download Burst (&gt;25)</span>
            </Button>
            {presignAnomalySummary.isAnomaly && (
              <div
                role="alert"
                className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-2.5 text-[11px] leading-relaxed text-status-overbreak-fg"
              >
                <p className="font-mono font-semibold">
                  {presignAnomalySummary.alertCode}
                </p>
                <p>{presignAnomalySummary.summary}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. Queue Filter Bar & Non-Destructive Template Swap Action */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(4)]">
        <CardContent className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
          <div className="space-y-1.5 lg:col-span-4">
            <label
              htmlFor="vault-queue-search"
              className="block text-xs font-semibold text-foreground"
            >
              Search 201 queue
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="vault-queue-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Employee name, code, doc ID, or template..."
                className={cn(INPUT_CLASS, "pl-10")}
              />
            </div>
          </div>

          <div className="space-y-1.5 lg:col-span-5">
            <span className="block text-xs font-semibold text-foreground">
              Queue status &amp; PEME filter
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "ALL", label: "All" },
                  { id: "SUBMITTED", label: "Submitted" },
                  { id: "NEEDS_RESUBMISSION", label: "Resubmit" },
                  { id: "WAIVED", label: "Waived" },
                  { id: "VERIFIED", label: "Verified" },
                ] as const
              ).map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  variant={statusFilter === opt.id ? "default" : "outline"}
                  aria-pressed={statusFilter === opt.id}
                  onClick={() => setStatusFilter(opt.id)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3 text-xs font-semibold"
                >
                  {opt.label}
                </Button>
              ))}
              <Button
                type="button"
                variant={pemeOnly ? "default" : "outline"}
                aria-pressed={pemeOnly}
                onClick={() => setPemeOnly((prev) => !prev)}
                className={cn(
                  "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold",
                  !pemeOnly &&
                    "border-status-overbreak-border text-status-overbreak-fg hover:bg-status-overbreak-bg"
                )}
              >
                <HeartPulse className="size-3.5" aria-hidden="true" />
                <span>PEME SPI</span>
              </Button>
            </div>
          </div>

          <div className="lg:col-span-3 lg:flex lg:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setSwapDialogOpen(true)}
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground lg:w-auto"
            >
              <Layers className="size-4 text-primary" aria-hidden="true" />
              <span>Swap Checklist Template</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 3. OU-Scoped Employee 201 Verification Queue Table */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  201 Verification Queue ({filteredDocs.length}{" "}
                  {filteredDocs.length === 1 ? "document" : "documents"})
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Live-synced with employee self-service (/me). Uploads and
                e-signatures appear immediately; verification, waiver, and
                resubmission decisions sync back in real time.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!aiEnabled ? (
                <Badge
                  variant="outline"
                  className="gap-1.5 rounded-md border-border bg-surface-subtle px-2.5 py-1 font-mono text-[11px] font-medium text-muted-foreground"
                >
                  <ShieldCheck
                    className="size-3.5 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>Document Pre-Check: Off by Organization Policy</span>
                </Badge>
              ) : (
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-md border border-primary/30 bg-primary-subtle px-2.5 py-1 font-mono text-[11px] font-semibold text-primary"
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>Document Pre-Check Active (Advisory · Human Gate)</span>
                </Badge>
              )}
              {explainerEnabled && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setExplainerOpen(true)}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                >
                  <BookOpenCheck
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>Explain Guardrail</span>
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-border bg-muted/30 hover:bg-muted/30">
                <TableHead className="px-5 py-3 text-xs font-semibold text-muted-foreground">
                  Employee &amp; Unit
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Document &amp; Classification
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  AV Scan &amp; Security
                </TableHead>
                <TableHead className="py-3 text-xs font-semibold text-muted-foreground">
                  Status
                </TableHead>
                <TableHead className="px-5 py-3 text-right text-xs font-semibold text-muted-foreground">
                  Action
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDocs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    No authorized 201 documents match your current filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredDocs.map((doc) => {
                  const emp = employeeById.get(doc.doc_emp_id);
                  const preHire = preHireById.get(doc.doc_emp_id);
                  const unit = unitById.get(doc.doc_ou_id);
                  const statusMeta = STATUS_BADGE_META[doc.doc_status];
                  const StatusIcon = statusMeta.Icon;
                  const avStatus = doc.doc_av_scan_status ?? "NOT_APPLICABLE";
                  const avMeta = AV_BADGE_META[avStatus];
                  const isOwnDoc = doc.doc_emp_id === activeMember.emp_id;
                  const fileTypeBadge = getVaultFileTypeBadge(
                    doc.doc_mime_type,
                    doc.doc_file_name
                  );
                  const formattedFileSize =
                    doc.doc_file_bytes !== null && doc.doc_file_bytes > 0
                      ? formatBytesReadable(doc.doc_file_bytes)
                      : null;

                  return (
                    <TableRow
                      key={doc.doc_id}
                      className="border-border hover:bg-muted/30"
                    >
                      <TableCell className="px-5 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-foreground">
                              {emp?.emp_legal_full_name ??
                                preHire?.emp_legal_full_name ??
                                doc.doc_emp_id}
                            </span>
                            <Badge
                              variant="outline"
                              className="rounded px-1.5 py-0 font-mono text-[10px]"
                            >
                              {emp?.emp_code ??
                                (preHire ? "PRE-BOARDING" : doc.doc_emp_id)}
                            </Badge>
                            {isOwnDoc && (
                              <Badge
                                variant="secondary"
                                className="rounded border border-status-break-border bg-status-break-bg px-1.5 py-0 text-[10px] font-semibold text-status-break-fg"
                              >
                                Self-Owned (403 Verify Lock)
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {unit?.ou_name ?? doc.doc_ou_id} ·{" "}
                            <code className="font-mono text-[10px] text-brand-teal">
                              {unit?.ou_materialized_path ?? "—"}
                            </code>
                          </p>
                        </div>
                      </TableCell>

                      <TableCell className="max-w-sm py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <p className="text-sm font-medium text-foreground">
                            {doc.doc_title}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {doc.doc_id} · {doc.doc_tpl_code} (
                            {doc.doc_tpl_version})
                          </p>
                          {(doc.doc_file_name || fileTypeBadge) && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {fileTypeBadge && (
                                <Badge
                                  variant="outline"
                                  className="gap-1 rounded-md border-border bg-surface-subtle px-1.5 py-0 font-mono text-[10px] font-semibold text-foreground"
                                >
                                  {fileTypeBadge === "PDF" ? (
                                    <FileText
                                      className="size-3 text-primary"
                                      aria-hidden="true"
                                    />
                                  ) : (
                                    <FileImage
                                      className="size-3 text-brand-teal"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span>{fileTypeBadge}</span>
                                  {formattedFileSize && (
                                    <span>· {formattedFileSize}</span>
                                  )}
                                </Badge>
                              )}
                              {doc.doc_file_name && (
                                <span className="max-w-[220px] truncate font-mono text-[11px] text-foreground">
                                  {doc.doc_file_name}
                                </span>
                              )}
                              {!fileTypeBadge && formattedFileSize && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  ({formattedFileSize})
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {doc.doc_is_health_spi ? (
                            <Badge
                              variant="secondary"
                              className="gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-overbreak-fg"
                            >
                              <HeartPulse
                                className="size-3"
                                aria-hidden="true"
                              />
                              <span>HEALTH_PEME · SPI</span>
                            </Badge>
                          ) : doc.doc_type ? (
                            <Badge
                              variant="outline"
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                doc.doc_type === "PROBATION_EXTENSION"
                                  ? "border-primary/30 bg-primary-subtle text-primary"
                                  : "border-border bg-surface-subtle text-muted-foreground"
                              )}
                            >
                              {VAULT_DOCUMENT_TYPE_LABELS[doc.doc_type]}
                            </Badge>
                          ) : null}
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                              avMeta.className
                            )}
                          >
                            {avMeta.label}
                          </Badge>
                          {aiEnabled && doc.doc_is_health_spi && (
                            <Badge
                              variant="outline"
                              className="gap-1 rounded-full border-border bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground"
                            >
                              <Lock className="size-3" aria-hidden="true" />
                              <span>Health SPI Excluded</span>
                            </Badge>
                          )}
                          {aiEnabled &&
                            !doc.doc_is_health_spi &&
                            prechecksByDocId[doc.doc_id] && (
                              <AiQualityGradePill
                                grade={prechecksByDocId[doc.doc_id].qualityGrade}
                                blurScoreBps={
                                  prechecksByDocId[doc.doc_id].blurScoreBps
                                }
                              />
                            )}
                        </div>
                      </TableCell>

                      <TableCell className="py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                              statusMeta.className
                            )}
                          >
                            <StatusIcon className="size-3.5" aria-hidden="true" />
                            <span>{statusMeta.label}</span>
                          </span>
                          {doc.doc_status === "WAIVED" &&
                            doc.doc_waiver_due_at && (
                              <span className="rounded-full border border-status-break-border bg-status-break-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-break-fg">
                                Due {doc.doc_waiver_due_at} (
                                {doc.doc_waiver_days_remaining ?? 15}d)
                              </span>
                            )}
                        </div>
                      </TableCell>

                      <TableCell className="px-5 py-3.5 text-right align-top">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {isAiPrecheckEligible(doc) && (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={runningPrecheckDocId === doc.doc_id}
                              aria-label={`Run Quality Pre-Check for ${doc.doc_title}`}
                              onClick={() => void handleRunAiPrecheck(doc, true)}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-primary/40 bg-card px-3 text-xs font-semibold text-primary hover:bg-primary-subtle"
                            >
                              <Sparkles
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>
                                {runningPrecheckDocId === doc.doc_id
                                  ? "Checking..."
                                  : "Run Quality Pre-Check"}
                              </span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant={
                              doc.doc_status === "SUBMITTED"
                                ? "default"
                                : "outline"
                            }
                            onClick={() => handleOpenInspector(doc)}
                            className={cn(
                              "min-h-11 min-w-28 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold",
                              doc.doc_status !== "SUBMITTED" &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            Inspect &amp; Review
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ===================================================================== */}
      {/* INSPECTOR & VERIFICATION SHEET (60s Pre-Signed GET + Anti-Self-Approval) */}
      {/* ===================================================================== */}
      <Sheet open={inspectedDoc !== null} onOpenChange={handleCloseInspector}>
        <SheetContent
          side="right"
          className="w-full overflow-y-auto scroll-smooth bg-card p-0 text-card-foreground sm:max-w-2xl data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        >
          {inspectedDoc && (() => {
            const inspectedOwnerName =
              employeeById.get(inspectedDoc.doc_emp_id)?.emp_legal_full_name ??
              preHireById.get(inspectedDoc.doc_emp_id)?.emp_legal_full_name ??
              inspectedDoc.doc_emp_id;
            const isInspectedOwnDoc =
              inspectedDoc.doc_emp_id === activeMember.emp_id;

            return (
              <>
                <SheetHeader className="border-b border-border px-6 py-5 pr-12">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className="font-mono text-[11px] font-semibold"
                    >
                      {inspectedDoc.doc_id}
                    </Badge>
                    <Badge
                      variant="secondary"
                      className={cn(
                        "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                        AV_BADGE_META[
                          inspectedDoc.doc_av_scan_status ?? "NOT_APPLICABLE"
                        ].className
                      )}
                    >
                      {
                        AV_BADGE_META[
                          inspectedDoc.doc_av_scan_status ?? "NOT_APPLICABLE"
                        ].label
                      }
                    </Badge>
                    {inspectedDoc.doc_is_health_spi && (
                      <Badge
                        variant="secondary"
                        className="gap-1 rounded-full border border-status-overbreak-border bg-status-overbreak-bg px-2 py-0.5 font-mono text-[10px] font-semibold text-status-overbreak-fg"
                      >
                        <HeartPulse className="size-3" aria-hidden="true" />
                        <span>
                          doc_is_health_spi = true (RA 10173 Sec. 26(b))
                        </span>
                      </Badge>
                    )}
                  </div>
                  <SheetTitle className="mt-1 text-lg font-semibold text-foreground">
                    {inspectedDoc.doc_title}
                  </SheetTitle>
                  <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
                    Owner:{" "}
                    <strong className="text-foreground">
                      {inspectedOwnerName}
                    </strong>{" "}
                    ·{" "}
                    {unitById.get(inspectedDoc.doc_ou_id)?.ou_name ??
                      inspectedDoc.doc_ou_id}{" "}
                    · Retention: {inspectedDoc.doc_retention_class} (until{" "}
                    {inspectedDoc.doc_retention_until})
                  </SheetDescription>
                </SheetHeader>

                <div className="space-y-5 px-6 py-5">
                  {sheetAlert && (
                    <div
                      role="alert"
                      className={cn(
                        "rounded-xl border p-3.5 text-xs leading-relaxed font-medium",
                        sheetAlert.tone === "error"
                          ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                          : "border-status-working-border bg-status-working-bg text-status-working-fg"
                      )}
                    >
                      {sheetAlert.code && (
                        <p className="mb-1 font-mono text-[11px] font-semibold">
                          {sheetAlert.code}
                        </p>
                      )}
                      <p>{sheetAlert.message}</p>
                    </div>
                  )}

                  {/* Visual Inline & Full-Screen Document Preview Stage */}
                  <VaultDocumentPreview
                    document={inspectedDoc}
                    ownerName={inspectedOwnerName}
                    isLiveMode={isLiveMode}
                    previewState={preview.state}
                    onReloadPreview={() =>
                      void handleIssuePresignedGet(inspectedDoc, 1, {
                        loadBinaryPreview: true,
                        silentSuccessBanner: true,
                      })
                    }
                    onDownloadBlob={() =>
                      preview.downloadCachedBlob(inspectedDoc.doc_file_name)
                    }
                    fullscreenOpen={fullscreenPreviewOpen}
                    onFullscreenOpenChange={setFullscreenPreviewOpen}
                    fullscreenAlert={sheetAlert}
                    fullscreenFooterActions={
                      <div className="flex flex-wrap items-center gap-2">
                        {isInspectedOwnDoc && (
                          <Badge
                            variant="secondary"
                            className="gap-1 rounded-md border border-status-break-border bg-status-break-bg px-2.5 py-1 font-mono text-[11px] font-semibold text-status-break-fg"
                          >
                            <ShieldAlert
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>403 Self-Approval Lock</span>
                          </Badge>
                        )}
                        <Button
                          type="button"
                          onClick={() =>
                            void handleVerifyDecision(
                              inspectedDoc,
                              "VERIFIED",
                              { closeFullscreenOnSuccess: true }
                            )
                          }
                          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
                        >
                          <FileCheck2 className="size-4" aria-hidden="true" />
                          <span>Mark Verified</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleFlagResubmissionFromOverlay}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                        >
                          <XCircle className="size-4" aria-hidden="true" />
                          <span>Flag for Resubmission</span>
                        </Button>
                      </div>
                    }
                  />

                  <Separator className="bg-border/60" />

                  {/* Governed AI Pre-Check Suggestion & Human-in-the-Loop Gate */}
                  {aiEnabled && (
                    <>
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <h3 className="text-sm font-semibold text-foreground">
                              AI Pre-Check Suggestion (Advisory Only)
                            </h3>
                            <p className="text-xs text-muted-foreground">
                              Never auto-applies. Every suggestion requires
                              explicit human acceptance or dismissal.
                            </p>
                          </div>

                          {inspectedDoc.doc_is_health_spi ? (
                            <Badge
                              variant="outline"
                              className="gap-1 rounded-full border-border bg-muted px-2.5 py-1 font-mono text-[10px] font-semibold text-muted-foreground"
                            >
                              <Lock className="size-3" aria-hidden="true" />
                              <span>Health SPI Excluded</span>
                            </Badge>
                          ) : (
                            isAiPrecheckEligible(inspectedDoc) && (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={
                                  runningPrecheckDocId === inspectedDoc.doc_id
                                }
                                onClick={() =>
                                  void handleRunAiPrecheck(inspectedDoc, false)
                                }
                                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-primary/40 bg-card px-3.5 text-xs font-semibold text-primary hover:bg-primary-subtle"
                              >
                                <Sparkles
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {runningPrecheckDocId === inspectedDoc.doc_id
                                    ? "Running Pre-Check..."
                                    : "Run Quality Pre-Check"}
                                </span>
                              </Button>
                            )
                          )}
                        </div>

                        {inspectedDoc.doc_is_health_spi ? (
                          <div
                            role="note"
                            className="flex items-start gap-2 rounded-xl border border-border bg-surface-subtle/60 p-3 text-xs text-muted-foreground"
                          >
                            <Lock
                              className="mt-0.5 size-4 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                            <p className="leading-relaxed">
                              <strong>RA 10173 Sec. 26(b) Guardrail:</strong>{" "}
                              HEALTH_PEME clinical documents are permanently
                              excluded from AI processing.
                            </p>
                          </div>
                        ) : prechecksByDocId[inspectedDoc.doc_id] ? (
                          (() => {
                            const activePrecheck =
                              prechecksByDocId[inspectedDoc.doc_id];
                            const canApplySuggested =
                              activePrecheck.decision === "PENDING_REVIEW" &&
                              activePrecheck.suggestedDocStatus !== null &&
                              !activePrecheck.isStale;

                            return (
                              <div className="space-y-3">
                                <AiPrecheckSummary
                                  precheck={activePrecheck}
                                  showReviewerMeta={true}
                                />

                                {activePrecheck.decision ===
                                  "PENDING_REVIEW" && (
                                  <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                                    <div className="space-y-1.5">
                                      <label
                                        htmlFor="vault-ai-review-note"
                                        className="block text-xs font-semibold text-foreground"
                                      >
                                        Human Reviewer Note (required, at least
                                        8 characters, when applying Needs
                                        Resubmission)
                                      </label>
                                      <textarea
                                        id="vault-ai-review-note"
                                        rows={2}
                                        value={aiReviewNote}
                                        onChange={(e) =>
                                          setAiReviewNote(e.target.value)
                                        }
                                        placeholder="Record verification remarks or exact resubmission guidance..."
                                        className={cn(INPUT_CLASS, "min-h-16")}
                                      />
                                    </div>

                                    <div className="flex flex-wrap gap-2">
                                      {canApplySuggested && (
                                        <Button
                                          type="button"
                                          disabled={aiDecisionSubmitting}
                                          onClick={() =>
                                            void handleDecideAiPrecheck(
                                              activePrecheck,
                                              "HUMAN_ACCEPTED",
                                              true
                                            )
                                          }
                                          className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3.5 text-xs font-semibold"
                                        >
                                          <FileCheck2
                                            className="size-3.5"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            Accept &amp; Apply (
                                            {activePrecheck.suggestedDocStatus})
                                          </span>
                                        </Button>
                                      )}

                                      <Button
                                        type="button"
                                        variant="outline"
                                        disabled={aiDecisionSubmitting}
                                        onClick={() =>
                                          void handleDecideAiPrecheck(
                                            activePrecheck,
                                            "HUMAN_ACCEPTED",
                                            false
                                          )
                                        }
                                        className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                                      >
                                        Accept Note Only
                                      </Button>

                                      <Button
                                        type="button"
                                        variant="outline"
                                        disabled={aiDecisionSubmitting}
                                        onClick={() =>
                                          void handleDecideAiPrecheck(
                                            activePrecheck,
                                            "HUMAN_DISMISSED",
                                            false
                                          )
                                        }
                                        className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                                      >
                                        Dismiss
                                      </Button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()
                        ) : (
                          <p className="rounded-xl border border-dashed border-border p-3.5 text-xs text-muted-foreground">
                            No quality pre-check has been run for this document
                            yet. Click <strong>Run Quality Pre-Check</strong>{" "}
                            for an advisory blur and category report.
                          </p>
                        )}
                      </div>

                      <Separator className="bg-border/60" />
                    </>
                  )}

                  {/* HR Verification Decision Section */}
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-foreground">
                        HR Verification Actions
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Decisions sync live to the employee&apos;s /me 201
                        dossier and append an immutable audit event.
                      </p>
                    </div>

                    {isInspectedOwnDoc && (
                      <div
                        role="note"
                        className="flex items-start gap-2 rounded-xl border border-status-break-border bg-status-break-bg/70 p-3 text-xs text-status-break-fg"
                      >
                        <ShieldAlert
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <p className="leading-relaxed">
                          <strong>Anti-Self-Approval Active:</strong> This 201
                          record belongs to your own employee account (
                          <code className="font-mono">
                            {activeMember.emp_id}
                          </code>
                          ). Attempting any verification action returns{" "}
                          <code className="font-mono font-semibold">
                            403_SELF_VERIFICATION_BLOCKED
                          </code>
                          .
                        </p>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <Button
                        type="button"
                        onClick={() =>
                          void handleVerifyDecision(inspectedDoc, "VERIFIED")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg text-xs font-semibold"
                      >
                        <FileCheck2 className="size-4" aria-hidden="true" />
                        <span>Mark Verified</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          void handleVerifyDecision(inspectedDoc, "WAIVED")
                        }
                        className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-status-break-border bg-card text-xs font-semibold text-status-break-fg hover:bg-status-break-bg"
                      >
                        <Clock className="size-4" aria-hidden="true" />
                        <span>Grant 15-Day Waiver</span>
                      </Button>
                    </div>

                    {inspectedDoc.doc_file_name && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void handleVerifyIntegrity(inspectedDoc)}
                        className="min-h-11 w-full scroll-mt-24 gap-2 rounded-lg border-border bg-card text-xs font-semibold text-foreground"
                      >
                        <ShieldCheck
                          className="size-4 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>Verify Stored SHA-256 Integrity</span>
                      </Button>
                    )}

                    <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/40 p-4">
                      <label
                        htmlFor="vault-resubmission-reason"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Resubmission reason (required for Needs Resubmission)
                      </label>
                      <textarea
                        ref={resubmitTextareaRef}
                        id="vault-resubmission-reason"
                        rows={3}
                        value={resubmitReason}
                        onChange={(event) =>
                          setResubmitReason(event.target.value)
                        }
                        placeholder="Specify exact correction needed (e.g., full-page BIR stamp cropped or AV quarantine re-scan required)..."
                        className={cn(INPUT_CLASS, "min-h-20")}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          void handleVerifyDecision(
                            inspectedDoc,
                            "NEEDS_RESUBMISSION"
                          )
                        }
                        className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                      >
                        <XCircle className="size-4" aria-hidden="true" />
                        <span>Request Resubmission</span>
                      </Button>
                    </div>
                  </div>

                  <Separator className="bg-border/60" />

                  {/* Binary Metadata & 60s Pre-Signed Audit Details */}
                  <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-foreground">
                        Private Storage Metadata &amp; 60s Pre-Signed GET Audit
                      </h3>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                          AV_BADGE_META[
                            inspectedDoc.doc_av_scan_status ?? "NOT_APPLICABLE"
                          ].className
                        )}
                      >
                        {
                          AV_BADGE_META[
                            inspectedDoc.doc_av_scan_status ?? "NOT_APPLICABLE"
                          ].label
                        }
                      </Badge>
                    </div>

                    <dl className="space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Filename</dt>
                        <dd className="font-mono text-foreground">
                          {inspectedDoc.doc_file_name ?? "No binary uploaded"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">
                          MIME &amp; Size
                        </dt>
                        <dd className="font-mono text-foreground">
                          {inspectedDoc.doc_mime_type ?? "—"}
                          {inspectedDoc.doc_file_bytes
                            ? ` · ${formatBytesReadable(inspectedDoc.doc_file_bytes)}`
                            : ""}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">
                          SHA-256 Digest
                        </dt>
                        <dd className="max-w-xs truncate font-mono text-foreground">
                          {inspectedDoc.doc_sha256_preview}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Storage Key</dt>
                        <dd className="max-w-xs truncate font-mono text-[11px] text-brand-teal">
                          {inspectedDoc.doc_storage_object_key ?? "null"}
                        </dd>
                      </div>
                    </dl>

                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void handleIssuePresignedGet(inspectedDoc, 1, {
                          loadBinaryPreview: true,
                          silentSuccessBanner: false,
                        })
                      }
                      className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
                    >
                      <ShieldCheck
                        className="size-4 text-brand-teal"
                        aria-hidden="true"
                      />
                      <span>
                        Verify AAL2 &amp; Re-Issue 60s Pre-Signed GET Preview
                      </span>
                    </Button>

                    {presignedPreview && (
                      <div className="space-y-2 rounded-lg border border-status-working-border bg-card p-3 font-mono text-[11px]">
                        <p className="font-semibold text-status-working-fg">
                          200 OK · TTL {presignedPreview.ttlSeconds}s (Expires{" "}
                          {presignedPreview.expiresAtUtc})
                        </p>
                        <div className="space-y-0.5 border-t border-border pt-2 text-[10px] text-muted-foreground">
                          <p>
                            Cache-Control:{" "}
                            {presignedPreview.responseHeaders["Cache-Control"]}
                          </p>
                          <p>
                            Content-Disposition:{" "}
                            {
                              presignedPreview.responseHeaders[
                                "Content-Disposition"
                              ]
                            }
                          </p>
                          <p>
                            X-Content-Type-Options:{" "}
                            {
                              presignedPreview.responseHeaders[
                                "X-Content-Type-Options"
                              ]
                            }
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* ===================================================================== */}
      {/* NON-DESTRUCTIVE CHECKLIST TEMPLATE SWAP DIALOG (US-3.1)               */}
      {/* ===================================================================== */}
      <Dialog open={swapDialogOpen} onOpenChange={setSwapDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <Layers className="size-4 text-primary" aria-hidden="true" />
              <span>Non-Destructive 201 Checklist Template Swap</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              Reassign an employee&apos;s compliance checklist (for example, PH
              Standard to PH BPO Night-Shift or Global Remote). Previously
              uploaded and signed 201 files are strictly preserved (zero files
              deleted).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="swap-emp-select"
                  className="block text-xs font-semibold text-foreground"
                >
                  In-scope employee
                </label>
                <Select
                  items={swapEmployeeItems}
                  value={resolvedSwapEmpId}
                  onValueChange={(value) => {
                    if (value) setSwapEmpId(value);
                  }}
                >
                  <SelectTrigger
                    id="swap-emp-select"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(swapEmployeeItems).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="swap-template-select"
                  className="block text-xs font-semibold text-foreground"
                >
                  Target checklist template
                </label>
                <Select
                  items={swapTemplateItems}
                  value={swapTemplateId}
                  onValueChange={(value) => {
                    if (value) setSwapTemplateId(value);
                  }}
                >
                  <SelectTrigger
                    id="swap-template-select"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(swapTemplateItems).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {swapPreview && (
              <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    Non-Destructive Diff Preview
                  </span>
                  <Badge
                    variant="secondary"
                    className="rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg"
                  >
                    {swapPreview.deletedFilesCount} Uploaded Files Deleted ·{" "}
                    {swapPreview.preservedUploadedCount} Preserved
                  </Badge>
                </div>

                <div className="space-y-1.5">
                  <p className="font-semibold text-primary">
                    + {swapPreview.addedSlots.length} New Missing{" "}
                    {swapPreview.addedSlots.length === 1 ? "Slot" : "Slots"}
                  </p>
                  {swapPreview.addedSlots.length === 0 ? (
                    <p className="text-muted-foreground">
                      All target template slots already exist for this employee.
                    </p>
                  ) : (
                    <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                      {swapPreview.addedSlots.map((slot) => (
                        <li key={slot.tpl_code}>
                          <span className="font-medium text-foreground">
                            {slot.title}
                          </span>{" "}
                          (<code className="font-mono">{slot.tpl_code}</code>)
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-1.5 border-t border-border pt-2.5">
                  <p className="font-semibold text-foreground">
                    Archived Unfulfilled Pending Slots (
                    {swapPreview.archivedUnfulfilledDocs.length})
                  </p>
                  {swapPreview.archivedUnfulfilledDocs.length === 0 ? (
                    <p className="text-muted-foreground">
                      Zero unfulfilled pending slots require archiving.
                    </p>
                  ) : (
                    <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                      {swapPreview.archivedUnfulfilledDocs.map((doc) => (
                        <li key={doc.doc_id}>
                          {doc.doc_title} (<code>{doc.doc_id}</code>) →{" "}
                          <code>ARCHIVED_UNFULFILLED</code>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSwapDialogOpen(false)}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmChecklistSwap}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
            >
              Apply Non-Destructive Swap
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {explainerEnabled && (
        <GuardrailExplainerSheet
          open={explainerOpen}
          onOpenChange={setExplainerOpen}
          initialDomain="VAULT_RETENTION"
          initialGuardrailCode="403_PEME_HEALTH_SPI_WALL"
        />
      )}
    </div>
  );
}
