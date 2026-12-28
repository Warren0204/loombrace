"use client";

import * as React from "react";
import {
  BookOpen,
  BookOpenCheck,
  CheckCircle2,
  Cpu,
  FileBarChart2,
  FileSearch,
  Flag,
  Lock,
  Plus,
  Printer,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  ThumbsUp,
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
import { Checkbox } from "@/components/ui/checkbox";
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
import { AnomalyDigestSheet } from "@/components/workspace/ai/anomaly-digest-sheet";
import { GuardrailExplainerSheet } from "@/components/workspace/ai/guardrail-explainer-sheet";
import { HandbookRagSheet } from "@/components/workspace/ai/handbook-rag-sheet";
import type { ComplianceNoticePayload } from "@/components/workspace/compliance-register-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { WorkspaceDbnmsAsirPacket } from "@/lib/fixtures/workspace-probation-compliance";
import { cn } from "@/lib/utils";
import { AI_GUARDRAIL_DOMAIN_LABELS } from "@/lib/workspace/ai-compliance-explainer";
import { callWorkspaceApi } from "@/lib/workspace/live-api-client";
import {
  HANDBOOK_AUDIENCE_LABELS,
  HANDBOOK_CATEGORY_LABELS,
  type HandbookAudienceScope,
  type HandbookDocumentCategory,
} from "@/lib/workspace/ai-handbook-rag";
import type {
  AiAnomalyDigestDto,
  AiGovernanceStateDto,
  AiGuardrailExplanationDto,
  AiHandbookDocumentDto,
  AiHandbookQueryDto,
  AiPiaAttestationDto,
} from "@/modules/ai-governance/service";

export interface ComplianceAsirAiTabProps {
  readonly onNotify: (notice: ComplianceNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const REPORTING_YEAR_ITEMS: Record<string, string> = {
  "2026": "2026 (Current Year · Populated Register)",
  "2025": "2025 (Prior Year · Zero-Incident ASIR Declaration)",
};

const EXPLAINER_FILTER_ITEMS: Record<string, string> = {
  ALL: "All Review States",
  FLAGGED_FOR_LEGAL_REVIEW: "Flagged for Legal Review",
  UNREVIEWED: "Unreviewed",
  HELPFUL: "Helpful",
};

const DIGEST_STATUS_FILTER_ITEMS: Record<string, string> = {
  ALL: "All Digest States",
  DRAFT: "Draft (Pending Review)",
  APPROVED_DISPATCHED: "Approved",
  DISMISSED: "Dismissed",
  SUPERSEDED: "Superseded",
};

const FALLBACK_SCOPE_CATALOG = [
  {
    scope: "DOC_OCR_BLUR",
    label: "201 Document OCR & Blur Pre-Check",
    description:
      "Advisory legibility, sharpness, and non-SPI category pre-check on CLEAN 201 uploads. HEALTH_PEME clinical files are permanently excluded.",
    availability: "AVAILABLE" as const,
  },
  {
    scope: "COMPLIANCE_EXPLAINER",
    label: "Compliance Guardrail Explainer",
    description:
      "Plain-language statutory and policy explanations across attendance, probation, retention, notarization, privacy, offboarding, and access guardrails with human legal-review escalation.",
    availability: "AVAILABLE" as const,
  },
  {
    scope: "ANOMALY_DIGEST",
    label: "Probation & Attendance Anomaly Digests",
    description:
      "Advisory, zero-SPI HR triage digests summarizing active probation deadlines, unsigned Day-1 criteria, break overbreak clusters, unclosed shifts, DTR backlogs, and NSD fatigue windows.",
    availability: "AVAILABLE" as const,
  },
  {
    scope: "HANDBOOK_RAG",
    label: "Employee Handbook Knowledge Assistant",
    description:
      "Citation-grounded Q&A over published organization handbooks and policies with role/OU filtering, strict abstention, and HR feedback review.",
    availability: "AVAILABLE" as const,
  },
] as const;

function defaultNextYearIsoDate(): string {
  const next = new Date();
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next.toISOString().slice(0, 10);
}

export function ComplianceAsirAiTab({ onNotify }: ComplianceAsirAiTabProps) {
  const {
    isLiveMode,
    activeMember,
    organization,
    aiEnabledScopes,
    securityIncidents,
    asirPackets,
    generateDbnmsAsirPacket,
    toggleAiGovernanceFeature,
    refreshWorkspaceState,
  } = useWorkspaceState();

  const [selectedYear, setSelectedYear] = React.useState<string>("2026");
  const [inspectedPacket, setInspectedPacket] =
    React.useState<WorkspaceDbnmsAsirPacket | null>(null);

  // Live AI Governance & NPC Circular No. 2026-01 PIA ledger state
  const [aiGovernance, setAiGovernance] =
    React.useState<AiGovernanceStateDto | null>(null);
  const [aiLoading, setAiLoading] = React.useState(false);
  const [aiSubmitting, setAiSubmitting] = React.useState(false);

  // PIA form fields + 2 strictly pre-unchecked scope checkboxes + 3 strictly pre-unchecked attestation checkboxes
  const [piaReferenceCode, setPiaReferenceCode] =
    React.useState("PIA-2026-001");
  const [piaDpoName, setPiaDpoName] = React.useState("Camille Soriano");
  const [piaNextReviewDate, setPiaNextReviewDate] = React.useState(
    defaultNextYearIsoDate
  );
  const [scopeOcrChecked, setScopeOcrChecked] = React.useState(false);
  const [scopeExplainerChecked, setScopeExplainerChecked] =
    React.useState(false);
  const [scopeDigestChecked, setScopeDigestChecked] = React.useState(false);
  const [scopeHandbookChecked, setScopeHandbookChecked] = React.useState(false);
  const [zeroTrainingAttested, setZeroTrainingAttested] = React.useState(false);
  const [healthSpiExcludedAttested, setHealthSpiExcludedAttested] =
    React.useState(false);
  const [humanGateAttested, setHumanGateAttested] = React.useState(false);

  // Atomic Update Active PIA Scopes dialog state (`supersedeActivePia: true`)
  const [updateDialogOpen, setUpdateDialogOpen] = React.useState(false);
  const [updateRefCode, setUpdateRefCode] = React.useState("PIA-2026-002");
  const [updateDpoName, setUpdateDpoName] = React.useState("Camille Soriano");
  const [updateReviewDate, setUpdateReviewDate] = React.useState(
    defaultNextYearIsoDate
  );
  const [updateScopeOcr, setUpdateScopeOcr] = React.useState(false);
  const [updateScopeExplainer, setUpdateScopeExplainer] = React.useState(false);
  const [updateScopeDigest, setUpdateScopeDigest] = React.useState(false);
  const [updateScopeHandbook, setUpdateScopeHandbook] = React.useState(false);
  const [updateZeroTraining, setUpdateZeroTraining] = React.useState(false);
  const [updateHealthSpi, setUpdateHealthSpi] = React.useState(false);
  const [updateHumanGate, setUpdateHumanGate] = React.useState(false);

  // Revoke PIA dialog state
  const [revokeDialogOpen, setRevokeDialogOpen] = React.useState(false);
  const [revokeReason, setRevokeReason] = React.useState("");

  // Compliance Guardrail Explainer Sheet & Review Log state
  const [explainerSheetOpen, setExplainerSheetOpen] = React.useState(false);
  const [explainerFilter, setExplainerFilter] = React.useState<string>("ALL");
  const [explanations, setExplanations] = React.useState<
    readonly AiGuardrailExplanationDto[]
  >([]);
  const [flaggingAieId, setFlaggingAieId] = React.useState<string | null>(null);
  const [flagNoteDraft, setFlagNoteDraft] = React.useState("");
  const [reviewSubmittingId, setReviewSubmittingId] = React.useState<
    string | null
  >(null);

  // Probation & Attendance Anomaly Digest Sheet & History state
  const [digestSheetOpen, setDigestSheetOpen] = React.useState(false);
  const [selectedDigestForSheet, setSelectedDigestForSheet] =
    React.useState<AiAnomalyDigestDto | null>(null);
  const [digestStatusFilter, setDigestStatusFilter] =
    React.useState<string>("ALL");
  const [digests, setDigests] = React.useState<readonly AiAnomalyDigestDto[]>(
    []
  );

  // Policy Handbook Corpus & RAG Assistant state
  const [handbookSheetOpen, setHandbookSheetOpen] = React.useState(false);
  const [handbookDocs, setHandbookDocs] = React.useState<
    readonly AiHandbookDocumentDto[]
  >([]);
  const [handbookQueries, setHandbookQueries] = React.useState<
    readonly AiHandbookQueryDto[]
  >([]);
  const [handbookDraftOpen, setHandbookDraftOpen] = React.useState(false);
  const [editingDraftId, setEditingDraftId] = React.useState<string | null>(
    null
  );
  const [draftSlug, setDraftSlug] = React.useState("");
  const [draftTitle, setDraftTitle] = React.useState("");
  const [draftCategory, setDraftCategory] =
    React.useState<HandbookDocumentCategory>("EMPLOYEE_HANDBOOK");
  const [draftVersion, setDraftVersion] = React.useState("v1.0");
  const [draftAudience, setDraftAudience] =
    React.useState<HandbookAudienceScope>("ALL_ACTIVE_STAFF");
  const [draftEffectiveDate, setDraftEffectiveDate] =
    React.useState("2026-01-01");
  const [draftMarkdown, setDraftMarkdown] = React.useState("");
  const [handbookSubmitting, setHandbookSubmitting] = React.useState(false);
  const [publishTargetDoc, setPublishTargetDoc] =
    React.useState<AiHandbookDocumentDto | null>(null);
  const [publishConfirmNoSpi, setPublishConfirmNoSpi] = React.useState(false);

  const [aiGuardAlert, setAiGuardAlert] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const loadAiGovernance = React.useCallback(async () => {
    if (!isLiveMode) return;
    setAiLoading(true);
    try {
      const response = await fetch("/api/workspace/ai/governance", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (response.ok) {
        const data = (await response.json()) as AiGovernanceStateDto;
        setAiGovernance(data);
      }
    } finally {
      setAiLoading(false);
    }
  }, [isLiveMode]);

  const loadExplanations = React.useCallback(
    async (filterValue: string) => {
      if (!isLiveMode) return;
      const params = new URLSearchParams({ limit: "50" });
      if (filterValue !== "ALL") {
        params.set("feedbackStatus", filterValue);
      }
      const response = await fetch(
        `/api/workspace/ai/explanations?${params.toString()}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
        }
      );
      if (response.ok) {
        const data = (await response.json()) as {
          readonly explanations?: readonly AiGuardrailExplanationDto[];
        };
        setExplanations(data.explanations ?? []);
      }
    },
    [isLiveMode]
  );

  const loadDigests = React.useCallback(
    async (filterValue: string) => {
      if (!isLiveMode) return;
      const params = new URLSearchParams({ limit: "50" });
      if (filterValue !== "ALL") {
        params.set("status", filterValue);
      }
      const response = await fetch(
        `/api/workspace/ai/digests?${params.toString()}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { Accept: "application/json" },
        }
      );
      if (response.ok) {
        const data = (await response.json()) as {
          readonly digests?: readonly AiAnomalyDigestDto[];
        };
        setDigests(data.digests ?? []);
      }
    },
    [isLiveMode]
  );

  const loadHandbookDocs = React.useCallback(async () => {
    if (!isLiveMode) return;
    const response = await fetch(
      "/api/workspace/ai/handbook/documents?limit=50",
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }
    );
    if (response.ok) {
      const data = (await response.json()) as {
        readonly documents?: readonly AiHandbookDocumentDto[];
      };
      setHandbookDocs(data.documents ?? []);
    }
  }, [isLiveMode]);

  const loadHandbookQueries = React.useCallback(async () => {
    if (!isLiveMode) return;
    const response = await fetch(
      "/api/workspace/ai/handbook/queries?flaggedOnly=true&limit=25",
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }
    );
    if (response.ok) {
      const data = (await response.json()) as {
        readonly queries?: readonly AiHandbookQueryDto[];
      };
      setHandbookQueries(data.queries ?? []);
    }
  }, [isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode) return;
    let cancelled = false;
    void fetch("/api/workspace/ai/governance", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as AiGovernanceStateDto;
          if (!cancelled) {
            setAiGovernance(data);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLiveMode]);

  const aiEnabled =
    aiGovernance?.orgAiFeaturesEnabled ?? organization.org_ai_features_enabled;
  const activeScopes = aiGovernance?.activeScopes ?? aiEnabledScopes;
  const explainerEnabled =
    aiEnabled && activeScopes.includes("COMPLIANCE_EXPLAINER");
  const digestEnabled =
    aiEnabled && activeScopes.includes("ANOMALY_DIGEST");
  const handbookEnabled =
    aiEnabled && activeScopes.includes("HANDBOOK_RAG");

  React.useEffect(() => {
    if (!isLiveMode) return;
    let cancelled = false;
    void fetch("/api/workspace/ai/handbook/documents?limit=50", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as {
            readonly documents?: readonly AiHandbookDocumentDto[];
          };
          if (!cancelled) {
            setHandbookDocs(data.documents ?? []);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode || !handbookEnabled) return;
    let cancelled = false;
    void fetch(
      "/api/workspace/ai/handbook/queries?flaggedOnly=true&limit=25",
      {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }
    )
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as {
            readonly queries?: readonly AiHandbookQueryDto[];
          };
          if (!cancelled) {
            setHandbookQueries(data.queries ?? []);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [handbookEnabled, isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode || !explainerEnabled) return;
    let cancelled = false;
    const params = new URLSearchParams({ limit: "50" });
    if (explainerFilter !== "ALL") {
      params.set("feedbackStatus", explainerFilter);
    }
    void fetch(`/api/workspace/ai/explanations?${params.toString()}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as {
            readonly explanations?: readonly AiGuardrailExplanationDto[];
          };
          if (!cancelled) {
            setExplanations(data.explanations ?? []);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [explainerEnabled, explainerFilter, isLiveMode]);

  React.useEffect(() => {
    if (!isLiveMode || !digestEnabled) return;
    let cancelled = false;
    const params = new URLSearchParams({ limit: "50" });
    if (digestStatusFilter !== "ALL") {
      params.set("status", digestStatusFilter);
    }
    void fetch(`/api/workspace/ai/digests?${params.toString()}`, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!cancelled && response.ok) {
          const data = (await response.json()) as {
            readonly digests?: readonly AiAnomalyDigestDto[];
          };
          if (!cancelled) {
            setDigests(data.digests ?? []);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [digestEnabled, digestStatusFilter, isLiveMode]);

  const parsedYear = Number.parseInt(selectedYear, 10) || 2026;
  const yearIncidentCount = React.useMemo(
    () =>
      securityIncidents.filter(
        (inc) =>
          inc.inc_reporting_year === parsedYear ||
          inc.inc_discovered_at.startsWith(`${parsedYear}-`)
      ).length,
    [parsedYear, securityIncidents]
  );

  const activePia: AiPiaAttestationDto | null = aiGovernance?.activePia ?? null;
  const piaHistory: readonly AiPiaAttestationDto[] =
    aiGovernance?.piaHistory ?? [];
  const scopeCatalog = aiGovernance?.scopeCatalog ?? FALLBACK_SCOPE_CATALOG;
  const providerMode = aiGovernance?.providerMode ?? "deterministic";
  const telemetry = aiGovernance?.telemetry ?? {
    totalPrechecks: 0,
    pendingReviewCount: 0,
    humanAcceptedCount: 0,
    humanDismissedCount: 0,
    supersededCount: 0,
    clearCount: 0,
    borderlineCount: 0,
    blurryOrUnreadableCount: 0,
  };
  const explainerStats = aiGovernance?.explainerStats ?? {
    total: 0,
    helpful: 0,
    flaggedForLegalReview: 0,
    unreviewed: 0,
  };
  const digestStats = aiGovernance?.digestStats ?? {
    total: 0,
    draft: 0,
    approvedDispatched: 0,
    dismissed: 0,
  };
  const handbookStats = aiGovernance?.handbookStats ?? {
    totalDocuments: handbookDocs.length,
    publishedDocuments: handbookDocs.filter((d) => d.status === "PUBLISHED")
      .length,
    draftDocuments: handbookDocs.filter((d) => d.status === "DRAFT").length,
    archivedDocuments: handbookDocs.filter((d) => d.status === "ARCHIVED")
      .length,
    totalQueries: 0,
    abstainedQueries: 0,
    flaggedForHrReview: handbookQueries.length,
  };

  const canManageAiGovernance =
    (aiGovernance?.canManagePia ??
      (activeMember.isOwner &&
        activeMember.capabilities.has("compliance.ai_governance.manage"))) &&
    activeMember.isOwner;

  const handleGeneratePacket = async () => {
    const result = await generateDbnmsAsirPacket(parsedYear);
    if (!result.ok) {
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    if (result.packet) {
      setInspectedPacket(result.packet);
    }
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  const resetActivationCheckboxes = () => {
    setScopeOcrChecked(false);
    setScopeExplainerChecked(false);
    setScopeDigestChecked(false);
    setScopeHandbookChecked(false);
    setZeroTrainingAttested(false);
    setHealthSpiExcludedAttested(false);
    setHumanGateAttested(false);
  };

  const handleOpenUpdateScopesDialog = () => {
    setUpdateRefCode(
      activePia ? `${activePia.piaReferenceCode}-V2`.slice(0, 64) : "PIA-2026-002"
    );
    setUpdateDpoName(activePia?.piaDpoName ?? "Camille Soriano");
    setUpdateReviewDate(defaultNextYearIsoDate());
    // Strictly pre-unchecked defaults on every dialog open
    setUpdateScopeOcr(false);
    setUpdateScopeExplainer(false);
    setUpdateScopeDigest(false);
    setUpdateScopeHandbook(false);
    setUpdateZeroTraining(false);
    setUpdateHealthSpi(false);
    setUpdateHumanGate(false);
    setAiGuardAlert(null);
    setUpdateDialogOpen(true);
  };

  const handleActivatePia = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const selectedScopes: string[] = [];
    if (scopeOcrChecked) selectedScopes.push("DOC_OCR_BLUR");
    if (scopeExplainerChecked) selectedScopes.push("COMPLIANCE_EXPLAINER");
    if (scopeDigestChecked) selectedScopes.push("ANOMALY_DIGEST");
    if (scopeHandbookChecked) selectedScopes.push("HANDBOOK_RAG");

    if (selectedScopes.length === 0) {
      const msg =
        "Select at least one AI feature scope (Document OCR Pre-Check, Compliance Guardrail Explainer, Anomaly Digests, or Employee Handbook Assistant).";
      setAiGuardAlert({ code: "422_INVALID_REQUEST_BODY", message: msg });
      onNotify({ tone: "error", code: "422_INVALID_REQUEST_BODY", message: msg });
      return;
    }

    if (
      !zeroTrainingAttested ||
      !healthSpiExcludedAttested ||
      !humanGateAttested
    ) {
      const msg =
        "Check all three NPC Circular No. 2026-01 PIA attestations before enabling optional AI features.";
      setAiGuardAlert({ code: "422_PIA_ATTESTATION_REQUIRED", message: msg });
      onNotify({
        tone: "error",
        code: "422_PIA_ATTESTATION_REQUIRED",
        message: msg,
      });
      return;
    }

    if (!isLiveMode) {
      const localRes = await toggleAiGovernanceFeature({
        nextEnabled: true,
        piaAttested: true,
      });
      if (!localRes.ok) {
        setAiGuardAlert({ code: localRes.code, message: localRes.message });
        onNotify({
          tone: "error",
          code: localRes.code,
          message: localRes.message,
        });
        return;
      }
      setAiGuardAlert(null);
      onNotify({ tone: "success", message: localRes.message });
      return;
    }

    setAiSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>("/api/workspace/ai/pia", "POST", {
        piaReferenceCode: piaReferenceCode.trim(),
        piaDpoName: piaDpoName.trim(),
        piaNextReviewDueAt: piaNextReviewDate,
        enabledScopes: selectedScopes,
        zeroTrainingAttested,
        healthSpiExcludedAttested,
        humanGateAttested,
      });

      if (!res.ok) {
        const msg =
          res.data.message ?? "Unable to activate NPC Circular No. 2026-01 PIA.";
        setAiGuardAlert({ code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      setAiGuardAlert(null);
      await Promise.all([loadAiGovernance(), refreshWorkspaceState()]);
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          "Recorded PIA attestation and enabled selected AI scopes.",
      });
    } finally {
      setAiSubmitting(false);
    }
  };

  const handleConfirmUpdateScopes = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    const selectedScopes: string[] = [];
    if (updateScopeOcr) selectedScopes.push("DOC_OCR_BLUR");
    if (updateScopeExplainer) selectedScopes.push("COMPLIANCE_EXPLAINER");
    if (updateScopeDigest) selectedScopes.push("ANOMALY_DIGEST");
    if (updateScopeHandbook) selectedScopes.push("HANDBOOK_RAG");

    if (selectedScopes.length === 0) {
      setAiGuardAlert({
        code: "422_INVALID_REQUEST_BODY",
        message: "Select at least one AI feature scope for the updated PIA.",
      });
      return;
    }

    if (!updateZeroTraining || !updateHealthSpi || !updateHumanGate) {
      setAiGuardAlert({
        code: "422_PIA_ATTESTATION_REQUIRED",
        message:
          "Check all three NPC Circular No. 2026-01 attestations to supersede the active PIA scopes.",
      });
      return;
    }

    setAiSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>("/api/workspace/ai/pia", "POST", {
        piaReferenceCode: updateRefCode.trim(),
        piaDpoName: updateDpoName.trim(),
        piaNextReviewDueAt: updateReviewDate,
        enabledScopes: selectedScopes,
        supersedeActivePia: true,
        zeroTrainingAttested: updateZeroTraining,
        healthSpiExcludedAttested: updateHealthSpi,
        humanGateAttested: updateHumanGate,
      });

      if (!res.ok) {
        const msg =
          res.data.message ?? "Unable to update active PIA scopes.";
        setAiGuardAlert({ code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      setAiGuardAlert(null);
      setUpdateDialogOpen(false);
      await Promise.all([loadAiGovernance(), refreshWorkspaceState()]);
      if (selectedScopes.includes("COMPLIANCE_EXPLAINER")) {
        await loadExplanations(explainerFilter);
      } else {
        setExplanations([]);
      }
      if (selectedScopes.includes("ANOMALY_DIGEST")) {
        await loadDigests(digestStatusFilter);
      } else {
        setDigests([]);
      }
      if (selectedScopes.includes("HANDBOOK_RAG")) {
        await loadHandbookQueries();
      } else {
        setHandbookQueries([]);
      }
      onNotify({
        tone: "success",
        message:
          res.data.message ?? "Updated active PIA scopes atomically.",
      });
    } finally {
      setAiSubmitting(false);
    }
  };

  const handleConfirmRevokePia = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const cleaned = revokeReason.trim();
    if (cleaned.length < 8) {
      setAiGuardAlert({
        code: "422_INVALID_REQUEST_BODY",
        message: "Provide a revocation reason of at least 8 characters.",
      });
      return;
    }

    if (!isLiveMode) {
      const localRes = await toggleAiGovernanceFeature({
        nextEnabled: false,
        piaAttested: false,
      });
      setRevokeDialogOpen(false);
      setRevokeReason("");
      resetActivationCheckboxes();
      onNotify({
        tone: localRes.ok ? "success" : "error",
        code: localRes.code,
        message: localRes.message,
      });
      return;
    }

    setAiSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>("/api/workspace/ai/pia/revoke", "POST", {
        revokeReason: cleaned,
      });

      if (!res.ok) {
        const msg = res.data.message ?? "Unable to revoke active PIA.";
        setAiGuardAlert({ code: res.data.code, message: msg });
        onNotify({ tone: "error", code: res.data.code, message: msg });
        return;
      }

      setAiGuardAlert(null);
      setRevokeDialogOpen(false);
      setRevokeReason("");
      setExplanations([]);
      setDigests([]);
      setHandbookQueries([]);
      resetActivationCheckboxes();
      await Promise.all([loadAiGovernance(), refreshWorkspaceState()]);
      onNotify({
        tone: "success",
        message:
          res.data.message ??
          "Revoked active PIA and returned workspace to Deterministic Mode.",
      });
    } finally {
      setAiSubmitting(false);
    }
  };

  const handleReviewExplanation = async (
    aieId: string,
    feedbackStatus: "HELPFUL" | "FLAGGED_FOR_LEGAL_REVIEW"
  ) => {
    const cleanedNote = flagNoteDraft.trim();
    if (feedbackStatus === "FLAGGED_FOR_LEGAL_REVIEW" && cleanedNote.length < 8) {
      onNotify({
        tone: "error",
        code: "422_FEEDBACK_NOTE_REQUIRED",
        message:
          "Provide a sanitized legal review note of at least 8 characters.",
      });
      return;
    }

    setReviewSubmittingId(aieId);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly explanation?: AiGuardrailExplanationDto;
        readonly message?: string;
      }>(`/api/workspace/ai/explanations/${aieId}/feedback`, "POST", {
        feedbackStatus,
        ...(cleanedNote.length > 0 ? { feedbackNote: cleanedNote } : {}),
      });

      if (!res.ok) {
        onNotify({
          tone: "error",
          code: res.data.code,
          message:
            res.data.message ?? "Unable to save explanation review decision.",
        });
        return;
      }

      setFlaggingAieId(null);
      setFlagNoteDraft("");
      await Promise.all([loadAiGovernance(), loadExplanations(explainerFilter)]);
      onNotify({
        tone: "success",
        message: res.data.message ?? "Recorded explanation review decision.",
      });
    } finally {
      setReviewSubmittingId(null);
    }
  };

  const openNewDraftDialog = () => {
    setEditingDraftId(null);
    setDraftSlug("");
    setDraftTitle("");
    setDraftCategory("EMPLOYEE_HANDBOOK");
    setDraftVersion("v1.0");
    setDraftAudience("ALL_ACTIVE_STAFF");
    setDraftEffectiveDate("2026-01-01");
    setDraftMarkdown("");
    setHandbookDraftOpen(true);
  };

  const openEditDraftDialog = (doc: AiHandbookDocumentDto) => {
    setEditingDraftId(doc.ahdId);
    setDraftSlug(doc.slug);
    setDraftTitle(doc.title);
    setDraftCategory(doc.category);
    setDraftVersion(doc.versionLabel);
    setDraftAudience(doc.audienceScope);
    setDraftEffectiveDate(doc.effectiveDate);
    setDraftMarkdown(doc.sourceMarkdown ?? "");
    setHandbookDraftOpen(true);
  };

  const handleSaveHandbookDraft = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setHandbookSubmitting(true);
    try {
      const payload = {
        slug: draftSlug.trim().toLowerCase(),
        title: draftTitle.trim(),
        category: draftCategory,
        versionLabel: draftVersion.trim(),
        audienceScope: draftAudience,
        effectiveDate: draftEffectiveDate,
        sourceMarkdown: draftMarkdown.trim(),
      };
      const res = editingDraftId
        ? await callWorkspaceApi<{
            readonly ok: boolean;
            readonly message?: string;
          }>(
            `/api/workspace/ai/handbook/documents/${editingDraftId}`,
            "PATCH",
            payload
          )
        : await callWorkspaceApi<{
            readonly ok: boolean;
            readonly message?: string;
          }>("/api/workspace/ai/handbook/documents", "POST", payload);

      if (!res.ok) {
        onNotify({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Unable to save handbook draft.",
        });
        return;
      }

      setHandbookDraftOpen(false);
      await Promise.all([loadHandbookDocs(), loadAiGovernance()]);
      onNotify({
        tone: "success",
        message: res.data.message ?? "Handbook draft saved.",
      });
    } finally {
      setHandbookSubmitting(false);
    }
  };

  const handleConfirmPublishHandbook = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!publishTargetDoc) return;
    if (!publishConfirmNoSpi) {
      onNotify({
        tone: "error",
        code: "422_HANDBOOK_ATTESTATION_REQUIRED",
        message:
          "Confirm that this handbook contains zero personal employee data or clinical health SPI before publishing.",
      });
      return;
    }

    setHandbookSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>(
        `/api/workspace/ai/handbook/documents/${publishTargetDoc.ahdId}/publish`,
        "POST",
        { confirmedNoPiiOrHealthSpi: true }
      );
      if (!res.ok) {
        onNotify({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Unable to publish handbook.",
        });
        return;
      }

      setPublishTargetDoc(null);
      setPublishConfirmNoSpi(false);
      await Promise.all([loadHandbookDocs(), loadAiGovernance()]);
      onNotify({
        tone: "success",
        message: res.data.message ?? "Handbook published and indexed.",
      });
    } finally {
      setHandbookSubmitting(false);
    }
  };

  const handleArchiveHandbook = async (doc: AiHandbookDocumentDto) => {
    setHandbookSubmitting(true);
    try {
      const res = await callWorkspaceApi<{
        readonly ok: boolean;
        readonly message?: string;
      }>(`/api/workspace/ai/handbook/documents/${doc.ahdId}/archive`, "POST", {});
      if (!res.ok) {
        onNotify({
          tone: "error",
          code: res.data.code,
          message: res.data.message ?? "Unable to archive handbook.",
        });
        return;
      }
      await Promise.all([loadHandbookDocs(), loadAiGovernance()]);
      onNotify({
        tone: "success",
        message: res.data.message ?? "Handbook archived.",
      });
    } finally {
      setHandbookSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. DBNMS / ASIR Annual Security Incident Report Export */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="gap-1.5 rounded-full border border-primary/30 bg-primary-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                >
                  <FileBarChart2 className="size-3.5" aria-hidden="true" />
                  <span>NPC Advisory No. 2026-03 · March 31 Filing</span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  DBNMS / Annual Security Incident Report (ASIR) Export
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Generates a Jan 1–Dec 31 DBNMS summary packet (CIA counts, SPI
                incidents, affected data subjects, remediation status, and
                deterministic SHA-256 manifest). Years with zero incidents
                produce a valid{" "}
                <strong className="text-foreground">
                  Zero-Incident ASIR Declaration Packet
                </strong>
                .
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 p-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="w-full space-y-1.5 sm:max-w-sm">
              <label
                htmlFor="asir-reporting-year"
                className="block text-xs font-semibold text-foreground"
              >
                Reporting Year (Jan 1 – Dec 31)
              </label>
              <Select
                items={REPORTING_YEAR_ITEMS}
                value={selectedYear}
                onValueChange={(value) => {
                  if (value) setSelectedYear(value);
                }}
              >
                <SelectTrigger
                  id="asir-reporting-year"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(REPORTING_YEAR_ITEMS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="font-mono text-[11px] text-muted-foreground">
                {yearIncidentCount === 0
                  ? `0 incidents in ${parsedYear} -> Zero-Incident ASIR Declaration Packet`
                  : `${yearIncidentCount} recorded incidents in ${parsedYear} · Filing deadline ${parsedYear + 1}-03-31`}
              </p>
            </div>

            <Button
              type="button"
              onClick={handleGeneratePacket}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
            >
              <FileBarChart2 className="size-4" aria-hidden="true" />
              <span>Generate DBNMS / ASIR Packet</span>
            </Button>
          </div>

          {asirPackets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Select <strong>2026</strong> (populated) or <strong>2025</strong>{" "}
              (zero-incident declaration) and click{" "}
              <strong>Generate DBNMS / ASIR Packet</strong> to compile an
              inspectable, printable packet and record it in the audit trail.
            </div>
          ) : (
            <ul
              aria-label="Generated DBNMS ASIR packets"
              className="space-y-3"
            >
              {asirPackets.map((pkt) => (
                <li
                  key={pkt.asir_id}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/40 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-card px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {pkt.asir_id}
                      </code>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          pkt.isZeroIncidentDeclaration
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-primary/30 bg-primary-subtle text-primary"
                        )}
                      >
                        {pkt.isZeroIncidentDeclaration
                          ? "Zero-Incident ASIR Declaration"
                          : `${pkt.year} Annual ASIR Summary`}
                      </Badge>
                      <span className="font-mono text-[11px] text-primary">
                        {pkt.manifestSha256}
                      </span>
                    </div>
                    <p className="text-muted-foreground">
                      Period {pkt.period_start_iso} to {pkt.period_end_iso} ·{" "}
                      {pkt.totalIncidents} incidents ({pkt.notifiableBreachCount}{" "}
                      notifiable · {pkt.spiInvolvedCount} SPI) · Due{" "}
                      <span className="font-mono text-foreground">
                        {pkt.filing_deadline_iso}
                      </span>
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setInspectedPacket(pkt)}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                  >
                    <Printer className="size-3.5" aria-hidden="true" />
                    <span>Inspect / Print</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Separator className="bg-border/70" />

      {/* 2. Optional AI Features & NPC Circular No. 2026-01 PIA Governance */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    aiEnabled
                      ? "border-status-break-border bg-status-break-bg text-status-break-fg"
                      : "border-status-working-border bg-status-working-bg text-status-working-fg"
                  )}
                >
                  {aiEnabled ? (
                    <Cpu className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {aiEnabled
                      ? "Opt-In Active"
                      : "Disabled by Default — Deterministic Mode Active"}
                  </span>
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-md border-border bg-surface-subtle px-2.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground"
                >
                  NPC Circular No. 2026-01 ·{" "}
                  {providerMode === "deterministic"
                    ? "Zero-Egress Engine"
                    : "External ZDR Provider"}
                </Badge>
              </div>

              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Optional AI Features &amp; NPC Circular No. 2026-01 PIA
                  Governance
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Governs organization-wide{" "}
                <code className="font-mono text-[11px] text-foreground">
                  org_ai_features_enabled
                </code>{" "}
                backed by an immutable Privacy Impact Assessment (PIA) ledger.
                By default, Loombrace runs in strict deterministic mode with
                zero automated decision-making, permanent exclusion of{" "}
                <code className="font-mono text-[11px] text-foreground">
                  HEALTH_PEME
                </code>{" "}
                clinical records, and mandatory human-in-the-loop review.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 p-5 sm:p-6">
          {/* Posture & Aggregate Telemetry Frame (Zero PII) */}
          <dl className="grid grid-cols-1 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-subtle/40 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Organization Posture
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                {aiEnabled ? "OPT_IN_ACTIVE" : "DETERMINISTIC_ONLY"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Active PIA Record
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">
                {activePia
                  ? `${activePia.piaReferenceCode} (DPO: ${activePia.piaDpoName})`
                  : aiLoading
                    ? "Checking ledger..."
                    : "None Recorded"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Next Annual PIA Review
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                {activePia
                  ? activePia.piaNextReviewDueAt.slice(0, 10)
                  : "Not Scheduled"}
              </dd>
            </div>
            <div className="p-4">
              <dt className="font-medium text-muted-foreground">
                Pre-Check Telemetry
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground tabular-nums">
                {telemetry.totalPrechecks} total ·{" "}
                {telemetry.pendingReviewCount} pending
              </dd>
            </div>
          </dl>

          {/* Governed AI Capability Scopes */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold tracking-tight text-foreground">
              Governed AI Feature Scopes
            </h3>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {scopeCatalog.map((entry) => {
                const isScopeEnabled =
                  aiEnabled && activeScopes.includes(entry.scope);
                const isAvailable = entry.availability === "AVAILABLE";
                return (
                  <li
                    key={entry.scope}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {entry.label}
                      </span>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                          isScopeEnabled
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : isAvailable
                              ? "border-primary/30 bg-primary-subtle text-primary"
                              : "border-border bg-muted text-muted-foreground"
                        )}
                      >
                        {isScopeEnabled
                          ? "Active"
                          : isAvailable
                            ? "Available on PIA Opt-In"
                            : "Unavailable"}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {entry.description}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Governance Action Section: ORG_OWNER vs Read-Only Global PEOPLE_ADMIN (DPO) */}
          {!canManageAiGovernance ? (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-border bg-surface-subtle/60 p-4 text-xs leading-relaxed text-muted-foreground"
            >
              <Lock
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-mono text-[11px] font-semibold text-foreground">
                  403_OWNER_ONLY_CONTROL · Read-Only DPO View (
                  {activeMember.grp_code})
                </p>
                <p>
                  Global People Admins and Data Protection Officers may audit
                  PIA status, review dates, and aggregate telemetry, but
                  activating, updating, or revoking optional AI features
                  requires an active{" "}
                  <code className="font-mono text-foreground">ORG_OWNER</code>{" "}
                  with fresh AAL2 MFA verification.
                </p>
              </div>
            </div>
          ) : !aiEnabled ? (
            <form
              onSubmit={handleActivatePia}
              className="space-y-4 rounded-xl border border-border bg-surface-subtle/30 p-5"
            >
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">
                  Record NPC Circular No. 2026-01 PIA Attestation
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Select which governed AI feature scopes to enable, record the
                  DPO PIA reference details, and explicitly attest all three
                  privacy safeguards (requires fresh AAL2 verification within 5
                  minutes).
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-ref-code"
                    className="block text-xs font-semibold text-foreground"
                  >
                    PIA Reference Code
                  </label>
                  <input
                    id="ai-pia-ref-code"
                    type="text"
                    required
                    minLength={3}
                    maxLength={64}
                    value={piaReferenceCode}
                    onChange={(e) => setPiaReferenceCode(e.target.value)}
                    placeholder="PIA-2026-001"
                    className={cn(INPUT_CLASS, "font-mono text-xs")}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-dpo-name"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Data Protection Officer (DPO) Name
                  </label>
                  <input
                    id="ai-pia-dpo-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={160}
                    value={piaDpoName}
                    onChange={(e) => setPiaDpoName(e.target.value)}
                    placeholder="Named DPO full name"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="ai-pia-review-date"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Next Annual Review Date
                  </label>
                  <input
                    id="ai-pia-review-date"
                    type="date"
                    required
                    value={piaNextReviewDate}
                    onChange={(e) => setPiaNextReviewDate(e.target.value)}
                    className={cn(INPUT_CLASS, "font-mono text-xs")}
                  />
                </div>
              </div>

              {/* 4 Strictly Pre-Unchecked Scope Checkboxes */}
              <fieldset className="space-y-2.5">
                <legend className="text-xs font-semibold text-foreground">
                  Select Enabled AI Feature Scopes
                </legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                    <Checkbox
                      id="ai-pia-scope-ocr"
                      checked={scopeOcrChecked}
                      onCheckedChange={(checked) => {
                        setScopeOcrChecked(checked);
                        setAiGuardAlert(null);
                      }}
                      className="mt-0.5"
                    />
                    <label
                      htmlFor="ai-pia-scope-ocr"
                      className="cursor-pointer text-xs leading-relaxed text-foreground"
                    >
                      <strong className="font-semibold">
                        201 Document OCR &amp; Blur Pre-Check
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Scope key:{" "}
                        <code className="font-mono">DOC_OCR_BLUR</code>
                      </span>
                    </label>
                  </div>

                  <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                    <Checkbox
                      id="ai-pia-scope-explainer"
                      checked={scopeExplainerChecked}
                      onCheckedChange={(checked) => {
                        setScopeExplainerChecked(checked);
                        setAiGuardAlert(null);
                      }}
                      className="mt-0.5"
                    />
                    <label
                      htmlFor="ai-pia-scope-explainer"
                      className="cursor-pointer text-xs leading-relaxed text-foreground"
                    >
                      <strong className="font-semibold">
                        Compliance Guardrail Explainer
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Scope key:{" "}
                        <code className="font-mono">COMPLIANCE_EXPLAINER</code>
                      </span>
                    </label>
                  </div>

                  <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                    <Checkbox
                      id="ai-pia-scope-digest"
                      checked={scopeDigestChecked}
                      onCheckedChange={(checked) => {
                        setScopeDigestChecked(checked);
                        setAiGuardAlert(null);
                      }}
                      className="mt-0.5"
                    />
                    <label
                      htmlFor="ai-pia-scope-digest"
                      className="cursor-pointer text-xs leading-relaxed text-foreground"
                    >
                      <strong className="font-semibold">
                        Probation &amp; Attendance Anomaly Digests
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Scope key:{" "}
                        <code className="font-mono">ANOMALY_DIGEST</code>
                      </span>
                    </label>
                  </div>

                  <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                    <Checkbox
                      id="ai-pia-scope-handbook"
                      checked={scopeHandbookChecked}
                      onCheckedChange={(checked) => {
                        setScopeHandbookChecked(checked);
                        setAiGuardAlert(null);
                      }}
                      className="mt-0.5"
                    />
                    <label
                      htmlFor="ai-pia-scope-handbook"
                      className="cursor-pointer text-xs leading-relaxed text-foreground"
                    >
                      <strong className="font-semibold">
                        Employee Handbook Knowledge Assistant
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        Scope key:{" "}
                        <code className="font-mono">HANDBOOK_RAG</code>
                      </span>
                    </label>
                  </div>
                </div>
              </fieldset>

              {/* 3 Pre-Unchecked NPC Circular No. 2026-01 Attestation Checkboxes */}
              <fieldset className="space-y-3">
                <legend className="text-xs font-semibold text-foreground">
                  Mandatory Privacy &amp; Human-in-the-Loop Attestations
                </legend>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-zero-training"
                    checked={zeroTrainingAttested}
                    onCheckedChange={(checked) => {
                      setZeroTrainingAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-zero-training"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      Zero Model Training &amp; Zero Retention:
                    </strong>{" "}
                    I attest that employee 201 documents and compliance policy
                    prompts will never be retained by third-party AI vendors or
                    used for model training.
                  </label>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-health-spi"
                    checked={healthSpiExcludedAttested}
                    onCheckedChange={(checked) => {
                      setHealthSpiExcludedAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-health-spi"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      HEALTH_PEME Clinical SPI Exclusion (RA 10173 Sec. 26(b)):
                    </strong>{" "}
                    I acknowledge that medical examination records (
                    <code className="font-mono text-[11px]">HEALTH_PEME</code>)
                    and clinical diagnostic data are permanently blocked from AI
                    processing at the application and database trigger layers.
                  </label>
                </div>

                <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                  <Checkbox
                    id="ai-pia-human-gate"
                    checked={humanGateAttested}
                    onCheckedChange={(checked) => {
                      setHumanGateAttested(checked);
                      setAiGuardAlert(null);
                    }}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor="ai-pia-human-gate"
                    className="cursor-pointer text-xs leading-relaxed text-foreground"
                  >
                    <strong className="font-semibold">
                      Mandatory Human-in-the-Loop Gate (NPC Circular No.
                      2026-01):
                    </strong>{" "}
                    I attest that employee transparency notices are in place, AI
                    outputs remain strictly advisory until explicitly reviewed
                    by a human operator, and every AI-assisted action is logged
                    as{" "}
                    <code className="font-mono text-[11px]">
                      aud_actor_type = AI_ASSISTED
                    </code>
                    .
                  </label>
                </div>
              </fieldset>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={aiSubmitting}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
                >
                  <Cpu className="size-4" aria-hidden="true" />
                  <span>
                    {aiSubmitting
                      ? "Recording PIA Attestation..."
                      : "Record PIA & Enable Selected AI Scopes"}
                  </span>
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-3 rounded-xl border border-status-break-border bg-status-break-bg/40 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-foreground">
                  Active PIA Governance ({activePia?.piaReferenceCode ?? "OPT-IN"})
                </p>
                <p className="leading-relaxed text-muted-foreground">
                  Active scopes:{" "}
                  <strong className="font-mono text-foreground">
                    {activeScopes.join(", ") || "None"}
                  </strong>
                  . Update scopes atomically via superseding PIA attestation or
                  revoke to return to Deterministic Mode.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={aiSubmitting}
                  onClick={handleOpenUpdateScopesDialog}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <SlidersHorizontal className="size-4" aria-hidden="true" />
                  <span>Update Active PIA Scopes</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={aiSubmitting}
                  onClick={() => {
                    setRevokeReason("");
                    setRevokeDialogOpen(true);
                  }}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-status-overbreak-border bg-card px-4 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                >
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>Revoke PIA &amp; Disable AI</span>
                </Button>
              </div>
            </div>
          )}

          {aiGuardAlert && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
            >
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                {aiGuardAlert.code && (
                  <p className="font-mono text-[11px] font-semibold">
                    {aiGuardAlert.code}
                  </p>
                )}
                <p className="leading-relaxed">{aiGuardAlert.message}</p>
              </div>
            </div>
          )}

          {piaHistory.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">
                PIA Attestation Ledger History ({piaHistory.length})
              </h3>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card text-xs">
                {piaHistory.map((item) => (
                  <li
                    key={item.piaId}
                    className="flex flex-col gap-1.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">
                          {item.piaReferenceCode}
                        </span>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2 py-0 text-[10px] font-semibold",
                            item.piaStatus === "ACTIVE"
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : "border-border bg-muted text-muted-foreground"
                          )}
                        >
                          {item.piaStatus}
                        </Badge>
                        <span className="text-muted-foreground">
                          DPO: {item.piaDpoName}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Approved by {item.piaApprovedByName} on{" "}
                        {item.piaApprovedAt.slice(0, 10)} · Scopes:{" "}
                        {item.piaEnabledScopes.join(", ")}
                        {item.piaRevokedAt
                          ? ` · Revoked ${item.piaRevokedAt.slice(0, 10)}`
                          : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Separator className="bg-border/70" />

      {/* 3. Compliance Guardrail Explainer & Human Legal-Review Log */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    explainerEnabled
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-border bg-surface-subtle text-muted-foreground"
                  )}
                >
                  <BookOpenCheck className="size-3.5" aria-hidden="true" />
                  <span>
                    {explainerEnabled
                      ? "Compliance Explainer Active"
                      : "Off by Organization Policy"}
                  </span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Compliance Guardrail Explainer &amp; Review Log
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Inspect plain-language statutory and policy explanations across
                all 7 compliance domains, audit review dispositions, and triage
                items flagged for legal counsel. Compliance enablement only —
                not legal advice.
              </CardDescription>
            </div>

            {explainerEnabled && (
              <Button
                type="button"
                onClick={() => setExplainerSheetOpen(true)}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <BookOpenCheck className="size-4" aria-hidden="true" />
                <span>Open Guardrail Explainer</span>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          {!explainerEnabled ? (
            <div
              role="note"
              className="rounded-xl border border-dashed border-border bg-surface-subtle/40 p-5 text-xs leading-relaxed text-muted-foreground"
            >
              <strong className="font-semibold text-foreground">
                Compliance Guardrail Explainer: Off by Organization Policy.
              </strong>{" "}
              To enable statutory guardrail explanations for HR, Operations,
              Probation, Vault, and People Manager views, an active Organization
              Owner must authorize the{" "}
              <code className="font-mono text-foreground">
                COMPLIANCE_EXPLAINER
              </code>{" "}
              scope under an NPC Circular No. 2026-01 PIA attestation above.
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-subtle/40 text-xs sm:grid-cols-4 sm:divide-y-0">
                <div className="p-4">
                  <dt className="text-muted-foreground">Total Explained</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                    {explainerStats.total}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">Unreviewed</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                    {explainerStats.unreviewed}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">Helpful</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-status-working-fg tabular-nums">
                    {explainerStats.helpful}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">
                    Flagged for Legal Review
                  </dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-status-overbreak-fg tabular-nums">
                    {explainerStats.flaggedForLegalReview}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="w-full space-y-1.5 sm:max-w-xs">
                  <label
                    htmlFor="explainer-log-filter"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Filter Review Disposition
                  </label>
                  <Select
                    items={EXPLAINER_FILTER_ITEMS}
                    value={explainerFilter}
                    onValueChange={(value) => {
                      if (value) setExplainerFilter(value);
                    }}
                  >
                    <SelectTrigger
                      id="explainer-log-filter"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(EXPLAINER_FILTER_ITEMS).map(
                        ([val, label]) => (
                          <SelectItem key={val} value={val}>
                            {label}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {explanations.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  No guardrail explanations match this filter yet. Click{" "}
                  <strong>Open Guardrail Explainer</strong> to generate a
                  grounded statutory reference.
                </div>
              ) : (
                <ul className="space-y-3">
                  {explanations.map((item) => (
                    <li
                      key={item.aieId}
                      className="space-y-3 rounded-xl border border-border bg-card p-4 text-xs"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant="outline"
                              className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                            >
                              {item.guardrailCode}
                            </Badge>
                            <span className="text-muted-foreground">
                              {AI_GUARDRAIL_DOMAIN_LABELS[item.domain]}
                            </span>
                            <Badge
                              variant="secondary"
                              className={cn(
                                "rounded-full border px-2 py-0 text-[10px] font-semibold",
                                item.feedbackStatus === "HELPFUL"
                                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                  : item.feedbackStatus ===
                                      "FLAGGED_FOR_LEGAL_REVIEW"
                                    ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                                    : "border-border bg-muted text-muted-foreground"
                              )}
                            >
                              {item.feedbackStatus.replaceAll("_", " ")}
                            </Badge>
                          </div>
                          <p className="font-semibold text-foreground">
                            {item.explanation.guardrailTitle}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            Requested by {item.requestedByName} (
                            {item.requestedByGrpCode}) on{" "}
                            {item.createdAt.slice(0, 10)}
                          </p>
                        </div>

                        {item.feedbackStatus === "UNREVIEWED" && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={reviewSubmittingId === item.aieId}
                              onClick={() =>
                                void handleReviewExplanation(
                                  item.aieId,
                                  "HELPFUL"
                                )
                              }
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              <ThumbsUp
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>Mark Helpful</span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={reviewSubmittingId === item.aieId}
                              onClick={() => {
                                setFlaggingAieId(
                                  flaggingAieId === item.aieId
                                    ? null
                                    : item.aieId
                                );
                                setFlagNoteDraft("");
                              }}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                            >
                              <Flag className="size-3.5" aria-hidden="true" />
                              <span>Flag for Legal Review</span>
                            </Button>
                          </div>
                        )}
                      </div>

                      <p className="leading-relaxed text-muted-foreground">
                        {item.explanation.plainLanguageSummary}
                      </p>

                      {item.feedbackNote && (
                        <p className="rounded-lg border border-border bg-surface-subtle/50 px-3 py-2 text-[11px] text-foreground">
                          <strong className="font-semibold">
                            Review Note ({item.feedbackByName ?? "Reviewer"}):
                          </strong>{" "}
                          {item.feedbackNote}
                        </p>
                      )}

                      {flaggingAieId === item.aieId && (
                        <div className="space-y-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/25 p-3">
                          <label
                            htmlFor={`flag-note-${item.aieId}`}
                            className="block text-xs font-semibold text-foreground"
                          >
                            Legal Review Note (Minimum 8 Characters, No PII)
                          </label>
                          <textarea
                            id={`flag-note-${item.aieId}`}
                            rows={2}
                            maxLength={1000}
                            value={flagNoteDraft}
                            onChange={(e) => setFlagNoteDraft(e.target.value)}
                            placeholder="Summarize the legal or policy question for counsel..."
                            className={cn(INPUT_CLASS, "min-h-16 text-xs")}
                          />
                          <Button
                            type="button"
                            disabled={reviewSubmittingId === item.aieId}
                            onClick={() =>
                              void handleReviewExplanation(
                                item.aieId,
                                "FLAGGED_FOR_LEGAL_REVIEW"
                              )
                            }
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
                          >
                            Submit Legal Review Flag
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Separator className="bg-border/70" />

      {/* 4. Probation & Attendance Anomaly Digests (ANOMALY_DIGEST) */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    digestEnabled
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-border bg-surface-subtle text-muted-foreground"
                  )}
                >
                  <FileSearch className="size-3.5" aria-hidden="true" />
                  <span>
                    {digestEnabled
                      ? "Anomaly Digests Active"
                      : "Off by Organization Policy"}
                  </span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Probation &amp; Attendance Anomaly Digests
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Advisory, zero-SPI HR triage summaries over active probationary
                deadlines, break overbreak clusters, unclosed shifts, DTR
                backlogs, and NSD fatigue windows. Human review is mandatory
                before approval or notice dispatch.
              </CardDescription>
            </div>

            {digestEnabled && (
              <Button
                type="button"
                onClick={() => {
                  setSelectedDigestForSheet(null);
                  setDigestSheetOpen(true);
                }}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
              >
                <FileSearch className="size-4" aria-hidden="true" />
                <span>Generate Anomaly Digest</span>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          {!digestEnabled ? (
            <div
              role="note"
              className="rounded-xl border border-dashed border-border bg-surface-subtle/40 p-5 text-xs leading-relaxed text-muted-foreground"
            >
              <strong className="font-semibold text-foreground">
                Probation &amp; Attendance Anomaly Digests: Off by Organization
                Policy.
              </strong>{" "}
              To enable advisory, zero-SPI triage digests for HR Administrators
              and Organization Owners, an active Organization Owner must
              authorize the{" "}
              <code className="font-mono text-foreground">ANOMALY_DIGEST</code>{" "}
              scope under an NPC Circular No. 2026-01 PIA attestation above.
            </div>
          ) : (
            <>
              <dl className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-subtle/40 text-xs sm:grid-cols-4 sm:divide-y-0">
                <div className="p-4">
                  <dt className="text-muted-foreground">Total Digests</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                    {digestStats.total}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">Draft (Pending)</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-status-break-fg tabular-nums">
                    {digestStats.draft}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">Approved</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-status-working-fg tabular-nums">
                    {digestStats.approvedDispatched}
                  </dd>
                </div>
                <div className="p-4">
                  <dt className="text-muted-foreground">Dismissed</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-status-overbreak-fg tabular-nums">
                    {digestStats.dismissed}
                  </dd>
                </div>
              </dl>

              <div className="w-full space-y-1.5 sm:max-w-xs">
                <label
                  htmlFor="digest-log-filter"
                  className="block text-xs font-semibold text-foreground"
                >
                  Filter Digest Status
                </label>
                <Select
                  items={DIGEST_STATUS_FILTER_ITEMS}
                  value={digestStatusFilter}
                  onValueChange={(value) => {
                    if (value) setDigestStatusFilter(value);
                  }}
                >
                  <SelectTrigger
                    id="digest-log-filter"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(DIGEST_STATUS_FILTER_ITEMS).map(
                      ([val, label]) => (
                        <SelectItem key={val} value={val}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>

              {digests.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                  No anomaly digests match this filter yet. Click{" "}
                  <strong>Generate Anomaly Digest</strong> to inspect active
                  probation and attendance signals.
                </div>
              ) : (
                <ul className="space-y-3">
                  {digests.map((item) => (
                    <li
                      key={item.aidId}
                      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                          >
                            {item.scope}
                          </Badge>
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-full border px-2 py-0 text-[10px] font-semibold",
                              item.status === "APPROVED_DISPATCHED"
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : item.status === "DISMISSED"
                                  ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                                  : item.status === "SUPERSEDED"
                                    ? "border-border bg-muted text-muted-foreground"
                                    : "border-status-break-border bg-status-break-bg text-status-break-fg"
                            )}
                          >
                            {item.status.replaceAll("_", " ")}
                          </Badge>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {item.windowStartDate} to {item.windowEndDate}
                          </span>
                        </div>
                        <p className="font-semibold text-foreground">
                          {item.ouName} · {item.totalAnomalies} finding(s) (
                          {item.highSeverityCount} high severity)
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          Requested by {item.requestedByName} on{" "}
                          {item.createdAt.slice(0, 10)}
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setSelectedDigestForSheet(item);
                          setDigestSheetOpen(true);
                        }}
                        className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                      >
                        <FileSearch className="size-3.5" aria-hidden="true" />
                        <span>Inspect &amp; Review</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Separator className="bg-border/70" />

      {/* 5. Policy Handbook Corpus & Knowledge Assistant (HANDBOOK_RAG) */}
      <Card className="overflow-hidden border border-border bg-card">
        <CardHeader className="border-b border-border p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className={cn(
                    "gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                    handbookEnabled
                      ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                      : "border-border bg-surface-subtle text-muted-foreground"
                  )}
                >
                  <BookOpen className="size-3.5" aria-hidden="true" />
                  <span>
                    {handbookEnabled
                      ? "Handbook Assistant Active"
                      : "Off by Organization Policy"}
                  </span>
                </Badge>
              </div>
              <CardTitle>
                <h2 className="font-heading text-lg font-semibold text-foreground">
                  Policy Handbook Corpus &amp; Knowledge Assistant
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Curate published organization handbooks isolated strictly from
                personal 201 files and medical records. Employees ask policy
                questions grounded exclusively in published sections authorized
                for their role and unit.
              </CardDescription>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setHandbookSheetOpen(true)}
                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
              >
                <BookOpen className="size-4" aria-hidden="true" />
                <span>Ask Handbook</span>
              </Button>
              {isLiveMode && (
                <Button
                  type="button"
                  onClick={openNewDraftDialog}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  <span>New Draft Handbook</span>
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <dl className="grid grid-cols-2 divide-x divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-subtle/40 text-xs sm:grid-cols-4 sm:divide-y-0">
            <div className="p-4">
              <dt className="text-muted-foreground">Published</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-status-working-fg tabular-nums">
                {handbookStats.publishedDocuments}
              </dd>
            </div>
            <div className="p-4">
              <dt className="text-muted-foreground">Drafts</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                {handbookStats.draftDocuments}
              </dd>
            </div>
            <div className="p-4">
              <dt className="text-muted-foreground">Queries Logged</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                {handbookStats.totalQueries}
              </dd>
            </div>
            <div className="p-4">
              <dt className="text-muted-foreground">Flagged for HR</dt>
              <dd className="mt-1 font-mono text-sm font-semibold text-status-overbreak-fg tabular-nums">
                {handbookStats.flaggedForHrReview}
              </dd>
            </div>
          </dl>

          {!handbookEnabled && (
            <div
              role="note"
              className="rounded-xl border border-dashed border-border bg-surface-subtle/40 p-4 text-xs leading-relaxed text-muted-foreground"
            >
              <strong className="font-semibold text-foreground">
                Employee Handbook Assistant: Off by Organization Policy.
              </strong>{" "}
              You can draft, review, and publish organization handbooks now. To
              enable citation-grounded employee Q&amp;A, an Organization Owner
              must authorize{" "}
              <code className="font-mono text-foreground">HANDBOOK_RAG</code>{" "}
              under an active NPC Circular No. 2026-01 PIA attestation above.
            </div>
          )}

          {handbookDocs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No policy handbooks recorded yet. Click{" "}
              <strong>New Draft Handbook</strong> to author a policy document.
            </div>
          ) : (
            <ul className="space-y-3">
              {handbookDocs.map((doc) => (
                <li
                  key={doc.ahdId}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {doc.title}
                      </span>
                      <Badge
                        variant="outline"
                        className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                      >
                        {doc.versionLabel}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0 text-[10px] font-semibold",
                          doc.status === "PUBLISHED"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : doc.status === "ARCHIVED"
                              ? "border-border bg-muted text-muted-foreground"
                              : "border-status-break-border bg-status-break-bg text-status-break-fg"
                        )}
                      >
                        {doc.status}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {HANDBOOK_CATEGORY_LABELS[doc.category] ?? doc.category} ·{" "}
                      {HANDBOOK_AUDIENCE_LABELS[doc.audienceScope]} ·{" "}
                      {doc.ouName} ·{" "}
                      <span className="font-mono text-foreground">
                        {doc.chunkCount} chunk{doc.chunkCount === 1 ? "" : "s"}
                      </span>{" "}
                      · Effective {doc.effectiveDate}
                    </p>
                  </div>

                  {isLiveMode && doc.status !== "ARCHIVED" && (
                    <div className="flex flex-wrap gap-2">
                      {doc.status === "DRAFT" && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={handbookSubmitting}
                            onClick={() => openEditDraftDialog(doc)}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            Edit Draft
                          </Button>
                          <Button
                            type="button"
                            disabled={handbookSubmitting}
                            onClick={() => {
                              setPublishConfirmNoSpi(false);
                              setPublishTargetDoc(doc);
                            }}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-3.5 text-xs font-semibold"
                          >
                            Publish
                          </Button>
                        </>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        disabled={handbookSubmitting}
                        onClick={() => void handleArchiveHandbook(doc)}
                        className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                      >
                        Archive
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {handbookEnabled && handbookQueries.length > 0 && (
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Flagged Answers for HR Review ({handbookQueries.length})
              </h3>
              <ul className="space-y-2">
                {handbookQueries.map((q) => (
                  <li
                    key={q.ahqId}
                    className="space-y-1 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg/25 p-3 text-xs"
                  >
                    <p className="font-semibold text-foreground">
                      {q.questionText}
                    </p>
                    <p className="text-muted-foreground">
                      Flagged by {q.requestedByName} ({q.requesterRoleSnapshot}
                      ) · Note: {q.feedbackNote}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* =====================================================================
       * UPDATE ACTIVE PIA SCOPES DIALOG (Atomic `supersedeActivePia: true`)
       * =================================================================== */}
      <Dialog open={updateDialogOpen} onOpenChange={setUpdateDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <form onSubmit={handleConfirmUpdateScopes} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="font-heading text-base font-semibold text-foreground">
                Update Active PIA Scopes
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                Atomically marks the current active PIA as{" "}
                <code className="font-mono text-foreground">REVOKED</code> (
                <code className="font-mono text-foreground">
                  SUPERSEDED_BY_UPDATED_PIA_SCOPES
                </code>
                ) and records a replacement active PIA in the same transaction.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="update-pia-ref-code"
                  className="block text-xs font-semibold text-foreground"
                >
                  New PIA Reference Code
                </label>
                <input
                  id="update-pia-ref-code"
                  type="text"
                  required
                  minLength={3}
                  maxLength={64}
                  value={updateRefCode}
                  onChange={(e) => setUpdateRefCode(e.target.value)}
                  className={cn(INPUT_CLASS, "font-mono text-xs")}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="update-pia-dpo-name"
                  className="block text-xs font-semibold text-foreground"
                >
                  Data Protection Officer (DPO) Name
                </label>
                <input
                  id="update-pia-dpo-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={160}
                  value={updateDpoName}
                  onChange={(e) => setUpdateDpoName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="update-pia-review-date"
                className="block text-xs font-semibold text-foreground"
              >
                Next Annual Review Date
              </label>
              <input
                id="update-pia-review-date"
                type="date"
                required
                value={updateReviewDate}
                onChange={(e) => setUpdateReviewDate(e.target.value)}
                className={cn(INPUT_CLASS, "font-mono text-xs")}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-foreground">
                Enabled AI Feature Scopes
              </legend>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-scope-ocr"
                  checked={updateScopeOcr}
                  onCheckedChange={setUpdateScopeOcr}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-scope-ocr"
                  className="cursor-pointer text-xs text-foreground"
                >
                  201 Document OCR &amp; Blur Pre-Check (
                  <code className="font-mono">DOC_OCR_BLUR</code>)
                </label>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-scope-explainer"
                  checked={updateScopeExplainer}
                  onCheckedChange={setUpdateScopeExplainer}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-scope-explainer"
                  className="cursor-pointer text-xs text-foreground"
                >
                  Compliance Guardrail Explainer (
                  <code className="font-mono">COMPLIANCE_EXPLAINER</code>)
                </label>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-scope-digest"
                  checked={updateScopeDigest}
                  onCheckedChange={setUpdateScopeDigest}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-scope-digest"
                  className="cursor-pointer text-xs text-foreground"
                >
                  Probation &amp; Attendance Anomaly Digests (
                  <code className="font-mono">ANOMALY_DIGEST</code>)
                </label>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-scope-handbook"
                  checked={updateScopeHandbook}
                  onCheckedChange={setUpdateScopeHandbook}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-scope-handbook"
                  className="cursor-pointer text-xs text-foreground"
                >
                  Employee Handbook Knowledge Assistant (
                  <code className="font-mono">HANDBOOK_RAG</code>)
                </label>
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-foreground">
                Mandatory Privacy Attestations
              </legend>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-zero-training"
                  checked={updateZeroTraining}
                  onCheckedChange={setUpdateZeroTraining}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-zero-training"
                  className="cursor-pointer text-xs text-foreground"
                >
                  Zero model training and zero retention by AI vendors.
                </label>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-health-spi"
                  checked={updateHealthSpi}
                  onCheckedChange={setUpdateHealthSpi}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-health-spi"
                  className="cursor-pointer text-xs text-foreground"
                >
                  HEALTH_PEME and clinical SPI remain permanently excluded.
                </label>
              </div>
              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                <Checkbox
                  id="update-pia-human-gate"
                  checked={updateHumanGate}
                  onCheckedChange={setUpdateHumanGate}
                  className="mt-0.5"
                />
                <label
                  htmlFor="update-pia-human-gate"
                  className="cursor-pointer text-xs text-foreground"
                >
                  Mandatory human-in-the-loop review and AI_ASSISTED audit logs.
                </label>
              </div>
            </fieldset>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setUpdateDialogOpen(false)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={aiSubmitting}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                {aiSubmitting
                  ? "Updating PIA..."
                  : "Supersede & Update Active PIA"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* =====================================================================
       * REVOKE PIA & DISABLE AI DIALOG
       * =================================================================== */}
      <Dialog open={revokeDialogOpen} onOpenChange={setRevokeDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleConfirmRevokePia} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="font-heading text-base font-semibold text-foreground">
                Revoke Active PIA &amp; Return to Deterministic Mode
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                This immediately transitions the active PIA record to{" "}
                <code className="font-mono text-foreground">REVOKED</code>, sets{" "}
                <code className="font-mono text-foreground">
                  org_ai_features_enabled = false
                </code>
                , and blocks all subsequent AI pre-checks and guardrail
                explanations.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-1.5">
              <label
                htmlFor="ai-pia-revoke-reason"
                className="block text-xs font-semibold text-foreground"
              >
                Revocation Reason (minimum 8 characters)
              </label>
              <textarea
                id="ai-pia-revoke-reason"
                rows={3}
                required
                minLength={8}
                maxLength={500}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="Document the DPO or Owner reason for pausing optional AI features..."
                className={cn(INPUT_CLASS, "min-h-24")}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRevokeDialogOpen(false)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={aiSubmitting}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive px-4 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
              >
                {aiSubmitting ? "Revoking..." : "Confirm Revoke & Disable AI"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* =====================================================================
       * DBNMS / ASIR PACKET INSPECTOR & PRINTABLE DIALOG
       * =================================================================== */}
      <Dialog
        open={inspectedPacket !== null}
        onOpenChange={(open) => {
          if (!open) setInspectedPacket(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6 sm:max-w-xl">
          {inspectedPacket && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant="secondary"
                    className={cn(
                      "gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                      inspectedPacket.isZeroIncidentDeclaration
                        ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                        : "border-primary/30 bg-primary-subtle text-primary"
                    )}
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>
                      {inspectedPacket.isZeroIncidentDeclaration
                        ? "Zero-Incident ASIR Declaration Packet"
                        : "DBNMS / ASIR Summary Packet"}
                    </span>
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {inspectedPacket.asir_id}
                  </Badge>
                </div>
                <DialogTitle className="pt-1 font-heading text-base font-semibold text-foreground">
                  {inspectedPacket.year} Annual Security Incident Report (DBNMS)
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  {inspectedPacket.org_name} · DPO: {inspectedPacket.dpo_name} ·{" "}
                  {inspectedPacket.statutoryBasis}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <p className="rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs leading-relaxed text-foreground">
                  {inspectedPacket.declarationStatement}
                </p>

                <dl className="divide-y divide-border rounded-xl border border-border bg-card px-4 text-xs">
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">Reporting Period</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.period_start_iso} to{" "}
                      {inspectedPacket.period_end_iso}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Statutory Filing Deadline
                    </dt>
                    <dd className="font-mono font-semibold text-primary">
                      {inspectedPacket.filing_deadline_iso} (March 31)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Total Recorded Incidents
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.totalIncidents} (
                      {inspectedPacket.notifiableBreachCount} notifiable ·{" "}
                      {inspectedPacket.nonNotifiableCount} non-notifiable)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      CIA Triad Breakdown
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      C: {inspectedPacket.ciaCounts.confidentiality} · I:{" "}
                      {inspectedPacket.ciaCounts.integrity} · A:{" "}
                      {inspectedPacket.ciaCounts.availability}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      SPI Incidents &amp; Affected Subjects
                    </dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {inspectedPacket.spiInvolvedCount} SPI ·{" "}
                      {inspectedPacket.totalAffectedSubjects} data subjects
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Remediation Status
                    </dt>
                    <dd className="text-right font-mono text-foreground">
                      {inspectedPacket.remediationStatus.triage} triage ·{" "}
                      {inspectedPacket.remediationStatus.investigating}{" "}
                      investigating ·{" "}
                      {inspectedPacket.remediationStatus.npcNotified} notified ·{" "}
                      {inspectedPacket.remediationStatus.contained} contained ·{" "}
                      {inspectedPacket.remediationStatus.closed} closed
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 py-2.5">
                    <dt className="text-muted-foreground">
                      Manifest SHA-256 Digest
                    </dt>
                    <dd className="font-mono font-semibold text-brand-teal">
                      {inspectedPacket.manifestSha256}
                    </dd>
                  </div>
                </dl>
              </div>

              <DialogFooter className="-mx-6 -mb-6 mt-2 border-t border-border bg-muted/40 px-6 py-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (typeof window !== "undefined") {
                      window.print();
                    }
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                >
                  <Printer className="size-4" aria-hidden="true" />
                  <span>Print Packet</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => setInspectedPacket(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-5 text-xs font-semibold"
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <GuardrailExplainerSheet
        open={explainerSheetOpen}
        onOpenChange={setExplainerSheetOpen}
        initialDomain="PRIVACY_BREACH"
        initialGuardrailCode="NPC_CIRC_2026_01_AI_PIA"
        onExplained={() => {
          void Promise.all([
            loadAiGovernance(),
            loadExplanations(explainerFilter),
          ]);
        }}
        onFeedbackRecorded={() => {
          void Promise.all([
            loadAiGovernance(),
            loadExplanations(explainerFilter),
          ]);
        }}
      />

      <AnomalyDigestSheet
        open={digestSheetOpen}
        onOpenChange={setDigestSheetOpen}
        initialScope="ALL"
        initialDigest={selectedDigestForSheet}
        onDigestChanged={() => {
          void Promise.all([
            loadAiGovernance(),
            loadDigests(digestStatusFilter),
          ]);
        }}
      />

      <HandbookRagSheet
        open={handbookSheetOpen}
        onOpenChange={setHandbookSheetOpen}
        onQueryRecorded={() => {
          void Promise.all([loadAiGovernance(), loadHandbookQueries()]);
        }}
        onFeedbackRecorded={() => {
          void Promise.all([loadAiGovernance(), loadHandbookQueries()]);
        }}
      />

      {/* CREATE / EDIT HANDBOOK DRAFT DIALOG */}
      <Dialog open={handbookDraftOpen} onOpenChange={setHandbookDraftOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <form onSubmit={handleSaveHandbookDraft} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="font-heading text-base font-semibold text-foreground">
                {editingDraftId
                  ? "Edit Policy Handbook Draft"
                  : "Create Policy Handbook Draft"}
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                Drafts stay excluded from employee answers until published
                through the zero-PII human review gate.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="handbook-draft-title"
                  className="block text-xs font-semibold text-foreground"
                >
                  Handbook Title
                </label>
                <input
                  id="handbook-draft-title"
                  type="text"
                  required
                  minLength={3}
                  maxLength={180}
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="handbook-draft-slug"
                  className="block text-xs font-semibold text-foreground"
                >
                  Slug (lowercase-hyphenated)
                </label>
                <input
                  id="handbook-draft-slug"
                  type="text"
                  required
                  minLength={3}
                  maxLength={80}
                  value={draftSlug}
                  onChange={(e) => setDraftSlug(e.target.value)}
                  placeholder="remote-work-policy"
                  className={cn(INPUT_CLASS, "font-mono text-xs")}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="handbook-draft-category"
                  className="block text-xs font-semibold text-foreground"
                >
                  Category
                </label>
                <Select
                  items={HANDBOOK_CATEGORY_LABELS}
                  value={draftCategory}
                  onValueChange={(value) => {
                    if (value) {
                      setDraftCategory(value as HandbookDocumentCategory);
                    }
                  }}
                >
                  <SelectTrigger
                    id="handbook-draft-category"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(HANDBOOK_CATEGORY_LABELS).map(
                      ([val, label]) => (
                        <SelectItem key={val} value={val}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="handbook-draft-audience"
                  className="block text-xs font-semibold text-foreground"
                >
                  Audience
                </label>
                <Select
                  items={HANDBOOK_AUDIENCE_LABELS}
                  value={draftAudience}
                  onValueChange={(value) => {
                    if (value) {
                      setDraftAudience(value as HandbookAudienceScope);
                    }
                  }}
                >
                  <SelectTrigger
                    id="handbook-draft-audience"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(HANDBOOK_AUDIENCE_LABELS).map(
                      ([val, label]) => (
                        <SelectItem key={val} value={val}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="handbook-draft-version"
                  className="block text-xs font-semibold text-foreground"
                >
                  Version
                </label>
                <input
                  id="handbook-draft-version"
                  type="text"
                  required
                  value={draftVersion}
                  onChange={(e) => setDraftVersion(e.target.value)}
                  className={cn(INPUT_CLASS, "font-mono text-xs")}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="handbook-draft-effective-date"
                className="block text-xs font-semibold text-foreground"
              >
                Effective Date
              </label>
              <input
                id="handbook-draft-effective-date"
                type="date"
                required
                value={draftEffectiveDate}
                onChange={(e) => setDraftEffectiveDate(e.target.value)}
                className={cn(INPUT_CLASS, "font-mono text-xs")}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="handbook-draft-markdown"
                className="block text-xs font-semibold text-foreground"
              >
                Policy Content (Markdown, No Personal Data or Clinical Health
                SPI)
              </label>
              <textarea
                id="handbook-draft-markdown"
                rows={7}
                required
                minLength={20}
                maxLength={60000}
                value={draftMarkdown}
                onChange={(e) => setDraftMarkdown(e.target.value)}
                placeholder="## Policy Section Heading&#10;&#10;Write clear, general company policy text..."
                className={cn(INPUT_CLASS, "min-h-36 font-mono text-xs")}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setHandbookDraftOpen(false)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={handbookSubmitting}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
              >
                {handbookSubmitting ? "Saving..." : "Save Draft"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* HUMAN-GATE PUBLISH HANDBOOK DIALOG */}
      <Dialog
        open={publishTargetDoc !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPublishTargetDoc(null);
            setPublishConfirmNoSpi(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          {publishTargetDoc && (
            <form onSubmit={handleConfirmPublishHandbook} className="space-y-4">
              <DialogHeader>
                <DialogTitle className="font-heading text-base font-semibold text-foreground">
                  Publish Handbook &amp; Freeze Sections
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  Publishing{" "}
                  <strong className="text-foreground">
                    {publishTargetDoc.title} ({publishTargetDoc.versionLabel})
                  </strong>{" "}
                  locks its text, generates immutable indexed chunks, and
                  supersedes any prior published version on the same slug and OU
                  scope.
                </DialogDescription>
              </DialogHeader>

              <div className="flex items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                <Checkbox
                  id="handbook-publish-confirm-no-spi"
                  checked={publishConfirmNoSpi}
                  onCheckedChange={setPublishConfirmNoSpi}
                  className="mt-0.5"
                />
                <label
                  htmlFor="handbook-publish-confirm-no-spi"
                  className="cursor-pointer text-xs leading-relaxed text-foreground"
                >
                  I confirm this handbook contains zero personal employee
                  records, zero statutory IDs, and zero clinical medical or
                  HEALTH_PEME information.
                </label>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setPublishTargetDoc(null);
                    setPublishConfirmNoSpi(false);
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={handbookSubmitting}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  {handbookSubmitting ? "Publishing..." : "Confirm & Publish"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
