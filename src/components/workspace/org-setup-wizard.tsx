"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Copy,
  Edit3,
  FolderTree,
  Globe,
  Lock,
  Mail,
  Moon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UtensilsCrossed,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  computeNsdOverlap,
  SEC7_EXCEPTION_OPTIONS,
  validateShiftBreakPolicy,
  type Sec7ExceptionCode,
} from "@/lib/attendance/break-validator";
import {
  COMPLIANCE_PROFILE_OPTIONS,
  computeShiftDurationMins,
  formatDurationHoursMinutes,
  getOrgScalePreset,
  IDLE_TIMEOUT_OPTIONS_MINS,
  ORG_SCALE_PRESETS,
  ORG_SETUP_DEFAULTS,
  SETUP_SHIFT_PRESETS,
  SETUP_TIMEZONE_SELECT_ITEMS,
  type ComplianceProfileCode,
  type DnsVerificationStatus,
  type OrgEmailPolicyMode,
  type OrgScalePresetCode,
  type SetupShiftPreset,
  type SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  addChildOrgUnit,
  MAX_ORG_UNIT_DEPTH,
  removeLeafOrgUnit,
  renameOrgUnit,
  validateCorporateDomain,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";
import { cn } from "@/lib/utils";

type WizardStep = 1 | 2 | 3 | 4;

interface StepDescriptor {
  readonly step: WizardStep;
  readonly shortTitle: string;
  readonly heading: string;
  readonly description: string;
}

const WIZARD_STEPS: readonly StepDescriptor[] = [
  {
    step: 1,
    shortTitle: "Organization Profile",
    heading: "Organization profile & structure scale",
    description:
      "Set your display name, operating timezone, compliance baseline, and initial organization scale.",
  },
  {
    step: 2,
    shortTitle: "Org Units",
    heading: "Organization structure (org_units)",
    description:
      "Refine your branch hierarchy with keyboard-friendly controls. Materialized paths update automatically.",
  },
  {
    step: 3,
    shortTitle: "Email Security",
    heading: "Dual organization email security policy",
    description:
      "Choose between Flexible SME Mode with mandatory MFA or strict Corporate Domain Mode with DNS TXT verification.",
  },
  {
    step: 4,
    shortTitle: "Shift & Breaks",
    heading: "Default shift & legal break guardrails",
    description:
      "Configure your default shift schedule with real-time Labor Code Art. 85/86 break and Night Shift Differential checks.",
  },
] as const;

type Sec7SelectableCode = Exclude<Sec7ExceptionCode, "NONE">;

const SEC7_REASON_ITEMS: Record<Sec7SelectableCode, string> = {
  NON_MANUAL_WORK: SEC7_EXCEPTION_OPTIONS.NON_MANUAL_WORK.label,
  CONTINUOUS_16H_OPS: SEC7_EXCEPTION_OPTIONS.CONTINUOUS_16H_OPS.label,
  URGENT_EMERGENCY_WORK: SEC7_EXCEPTION_OPTIONS.URGENT_EMERGENCY_WORK.label,
  PERISHABLE_GOODS: SEC7_EXCEPTION_OPTIONS.PERISHABLE_GOODS.label,
};

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const DEPTH_INDENT_CLASSES: readonly string[] = [
  "ml-0",
  "ml-3 sm:ml-6",
  "ml-6 sm:ml-12",
  "ml-9 sm:ml-16",
  "ml-10 sm:ml-20",
  "ml-12 sm:ml-24",
];

type TreeInlineEditor =
  | { readonly mode: "add_child"; readonly unitId: string }
  | { readonly mode: "rename"; readonly unitId: string }
  | null;

async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 4-Step Progressive Organization Setup Wizard.
 * Strictly keeps all tenant setup state in React memory (ASVS V14.2.1):
 * zero localStorage, sessionStorage, cookies, or URL query parameters.
 */
export function OrgSetupWizard() {
  const router = useRouter();
  const { authStatus, isLiveMode, organization } = useWorkspaceState();

  React.useEffect(() => {
    if (authStatus === "unauthenticated") {
      router.replace("/login");
    } else if (authStatus === "mfa_required") {
      router.replace("/mfa-verify");
    } else if (authStatus === "superadmin") {
      router.replace("/superadmin");
    } else if (authStatus === "preboarding") {
      router.replace("/preboarding");
    }
  }, [authStatus, router]);

  if (
    authStatus !== "authenticated" &&
    authStatus !== "onboarding_owner"
  ) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy={authStatus === "loading"}
        className="mx-auto w-full max-w-2xl rounded-xl border border-border bg-card p-8 text-center"
      >
        <h1 className="font-heading text-lg font-semibold text-foreground">
          {authStatus === "loading"
            ? "Loading organization setup"
            : "Redirecting to sign in"}
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          Verifying your authenticated session before loading organization setup
          controls.
        </p>
      </div>
    );
  }

  return (
    <OrgSetupWizardForm
      key={isLiveMode ? `${authStatus}:${organization.org_id}` : authStatus}
    />
  );
}

function OrgSetupWizardForm() {
  const {
    authStatus,
    isLiveMode,
    organization,
    emailPolicy,
    domainRecord,
    shiftPolicy,
    orgUnits: workspaceOrgUnits,
    applySetupConfiguration,
    verifyDomainTxt,
  } = useWorkspaceState();

  const [currentStep, setCurrentStep] = React.useState<WizardStep>(1);
  const [maxReachedStep, setMaxReachedStep] = React.useState<WizardStep>(1);
  const [setupCompleted, setSetupCompleted] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [liveTxtToken, setLiveTxtToken] = React.useState<string | null>(null);

  // Step 1 — Organization Profile & Structure Scale
  const [orgName, setOrgName] = React.useState<string>(
    organization.org_name || ORG_SETUP_DEFAULTS.org_name
  );
  const [orgTimezone, setOrgTimezone] = React.useState<SetupTimezoneId>(
    organization.org_default_timezone
  );
  const [complianceProfile, setComplianceProfile] =
    React.useState<ComplianceProfileCode>(organization.org_compliance_profile);
  const [scalePresetCode, setScalePresetCode] =
    React.useState<OrgScalePresetCode>(organization.org_scale_preset);

  // Step 2 — Organization Structure (`org_units`)
  const [orgUnits, setOrgUnits] = React.useState<readonly SetupOrgUnit[]>(() =>
    workspaceOrgUnits.length > 0
      ? workspaceOrgUnits
      : getOrgScalePreset(ORG_SETUP_DEFAULTS.org_scale_preset).ou_seed_units
  );
  const [treeEditor, setTreeEditor] = React.useState<TreeInlineEditor>(null);
  const [treeDraftName, setTreeDraftName] = React.useState<string>("");
  const [treeFeedback, setTreeFeedback] = React.useState<{
    readonly tone: "neutral" | "success" | "error";
    readonly message: string;
  } | null>(null);

  // Step 3 — Dual Org Email Security Policy
  const [emailPolicyMode, setEmailPolicyMode] =
    React.useState<OrgEmailPolicyMode>(emailPolicy.pol_email_mode);
  const [idleTimeoutMins, setIdleTimeoutMins] = React.useState<number>(
    emailPolicy.pol_idle_timeout_minutes
  );
  const [corporateHostname, setCorporateHostname] = React.useState<string>(
    domainRecord.dmn_hostname
  );
  const [dnsStatus, setDnsStatus] = React.useState<DnsVerificationStatus>(
    domainRecord.dmn_status
  );
  const [dnsFeedback, setDnsFeedback] = React.useState<string>("");
  const [copiedField, setCopiedField] = React.useState<
    "host" | "value" | null
  >(null);

  // Step 4 — Default Shift & Legal Break Guardrails
  const [shiftName, setShiftName] = React.useState<string>(
    shiftPolicy.shf_name
  );
  const [shiftStartLocal, setShiftStartLocal] = React.useState<string>(
    shiftPolicy.shf_start_local
  );
  const [shiftEndLocal, setShiftEndLocal] = React.useState<string>(
    shiftPolicy.shf_end_local
  );
  const [mealDurationMins, setMealDurationMins] = React.useState<number>(
    shiftPolicy.shf_meal_duration_mins
  );
  const [mealStartOffsetMins, setMealStartOffsetMins] = React.useState<number>(
    shiftPolicy.shf_meal_start_offset_mins
  );
  const [shortBreakDurationMins, setShortBreakDurationMins] =
    React.useState<number>(shiftPolicy.shf_short_break_duration_mins);
  // Pre-unchecked statutory toggles (checked={false} by default)
  const [sec7Authorized, setSec7Authorized] = React.useState<boolean>(false);
  const [sec7ExceptionReason, setSec7ExceptionReason] =
    React.useState<Sec7SelectableCode>(
      shiftPolicy.shf_sec7_exception_reason !== "NONE"
        ? shiftPolicy.shf_sec7_exception_reason
        : "CONTINUOUS_16H_OPS"
    );
  const [ownerAttestationChecked, setOwnerAttestationChecked] =
    React.useState<boolean>(false);

  // Global validation & screen-reader announcements
  const [stepError, setStepError] = React.useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState<string>("");

  const stepHeadingRef = React.useRef<HTMLHeadingElement>(null);
  const summaryHeadingRef = React.useRef<HTMLHeadingElement>(null);
  const treeInputRef = React.useRef<HTMLInputElement>(null);
  const copyTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    if (treeEditor) {
      treeInputRef.current?.focus();
    }
  }, [treeEditor]);

  const activeScalePreset = React.useMemo(
    () => getOrgScalePreset(scalePresetCode),
    [scalePresetCode]
  );

  const orgUnitById = React.useMemo(
    () => new Map(orgUnits.map((unit) => [unit.ou_id, unit])),
    [orgUnits]
  );

  const childCountByUnitId = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const unit of orgUnits) {
      if (unit.ou_parent_id) {
        counts.set(
          unit.ou_parent_id,
          (counts.get(unit.ou_parent_id) ?? 0) + 1
        );
      }
    }
    return counts;
  }, [orgUnits]);

  const maxTreeDepth = React.useMemo(
    () => orgUnits.reduce((max, unit) => Math.max(max, unit.ou_depth), 0),
    [orgUnits]
  );

  // Step 3 domain validation (pure helper)
  const domainValidation = React.useMemo(
    () => validateCorporateDomain(corporateHostname),
    [corporateHostname]
  );

  // Step 4 shift duration + direct reuse of validateShiftBreakPolicy & computeNsdOverlap
  const shiftDurationMins = React.useMemo(
    () => computeShiftDurationMins(shiftStartLocal, shiftEndLocal),
    [shiftStartLocal, shiftEndLocal]
  );

  const isShortenedMealWindow = mealDurationMins >= 20 && mealDurationMins <= 59;

  const mealValidation = React.useMemo(
    () =>
      validateShiftBreakPolicy({
        shiftStartLocal,
        shiftDurationMins,
        ianaTimezone: orgTimezone,
        breakCategory: "MEAL",
        mealDurationMins,
        mealStartOffsetMins,
        requestedIsPaid: false,
        actorGroup: "ORG_OWNER",
        sec7ExceptionReason: sec7Authorized ? sec7ExceptionReason : "NONE",
      }),
    [
      mealDurationMins,
      mealStartOffsetMins,
      orgTimezone,
      sec7Authorized,
      sec7ExceptionReason,
      shiftDurationMins,
      shiftStartLocal,
    ]
  );

  const shortBreakValidation = React.useMemo(
    () =>
      validateShiftBreakPolicy({
        shiftStartLocal,
        shiftDurationMins,
        ianaTimezone: orgTimezone,
        breakCategory: "SHORT_BREAK",
        shortBreakDurationMins,
        requestedIsPaid: false,
        actorGroup: "ORG_OWNER",
      }),
    [orgTimezone, shiftDurationMins, shiftStartLocal, shortBreakDurationMins]
  );

  const nsdSummary = React.useMemo(
    () =>
      computeNsdOverlap(
        shiftStartLocal,
        shiftDurationMins,
        orgTimezone,
        mealValidation.allowed && mealValidation.isPaid === false
          ? { offsetMins: mealStartOffsetMins, durationMins: mealDurationMins }
          : undefined
      ),
    [
      mealDurationMins,
      mealStartOffsetMins,
      mealValidation.allowed,
      mealValidation.isPaid,
      orgTimezone,
      shiftDurationMins,
      shiftStartLocal,
    ]
  );

  const netCompensableMins = React.useMemo(() => {
    if (mealValidation.allowed && mealValidation.isPaid === false) {
      return Math.max(0, shiftDurationMins - mealDurationMins);
    }
    return shiftDurationMins;
  }, [
    mealDurationMins,
    mealValidation.allowed,
    mealValidation.isPaid,
    shiftDurationMins,
  ]);

  const allBreakGuardrailsPass =
    mealValidation.allowed && shortBreakValidation.allowed;

  const focusStepHeading = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      stepHeadingRef.current?.focus();
    });
  }, []);

  const handleSelectScalePreset = (nextCode: OrgScalePresetCode) => {
    const preset = getOrgScalePreset(nextCode);
    setScalePresetCode(nextCode);
    setOrgUnits(preset.ou_seed_units);
    setTreeEditor(null);
    setTreeDraftName("");
    setTreeFeedback({
      tone: "neutral",
      message: `Seeded ${preset.ou_seed_units.length} organization ${preset.ou_seed_units.length === 1 ? "unit" : "units"} for ${preset.org_scale_title}.`,
    });
    setStepError(null);
    setLiveAnnouncement(
      `Selected ${preset.org_scale_title} (${preset.org_headcount_band}) with ${preset.ou_seed_units.length} initial organization units.`
    );
  };

  const handleResetToScalePreset = () => {
    const preset = getOrgScalePreset(scalePresetCode);
    setOrgUnits(preset.ou_seed_units);
    setTreeEditor(null);
    setTreeDraftName("");
    const msg = `Reset organization structure to the ${preset.org_scale_title} preset (${preset.ou_seed_units.length} ${preset.ou_seed_units.length === 1 ? "unit" : "units"}).`;
    setTreeFeedback({ tone: "neutral", message: msg });
    setLiveAnnouncement(msg);
  };

  const handleStartTreeEditor = (
    mode: "add_child" | "rename",
    unit: SetupOrgUnit
  ) => {
    setTreeEditor({ mode, unitId: unit.ou_id });
    setTreeDraftName(mode === "rename" ? unit.ou_name : "");
    setTreeFeedback(null);
  };

  const handleCommitTreeEditor = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!treeEditor) return;

    const result =
      treeEditor.mode === "add_child"
        ? addChildOrgUnit(orgUnits, treeEditor.unitId, treeDraftName)
        : renameOrgUnit(orgUnits, treeEditor.unitId, treeDraftName);

    if (!result.ok) {
      setTreeFeedback({ tone: "error", message: result.message });
      setLiveAnnouncement(result.message);
      treeInputRef.current?.focus();
      return;
    }

    setOrgUnits(result.units);
    setTreeEditor(null);
    setTreeDraftName("");
    setTreeFeedback({ tone: "success", message: result.message });
    setLiveAnnouncement(result.message);
  };

  const handleRemoveLeafUnit = (unit: SetupOrgUnit) => {
    const result = removeLeafOrgUnit(orgUnits, unit.ou_id);
    if (!result.ok) {
      setTreeFeedback({ tone: "error", message: result.message });
      setLiveAnnouncement(result.message);
      return;
    }

    if (treeEditor?.unitId === unit.ou_id) {
      setTreeEditor(null);
      setTreeDraftName("");
    }
    setOrgUnits(result.units);
    setTreeFeedback({ tone: "success", message: result.message });
    setLiveAnnouncement(result.message);
  };

  const handleCopyDnsField = async (kind: "host" | "value", text: string) => {
    const copied = await copyTextSafely(text);
    setCopiedField(kind);
    const label =
      kind === "host" ? "DNS TXT record host" : "DNS TXT verification value";
    const msg = copied
      ? `${label} copied to clipboard.`
      : `${label} ready: ${text}`;
    setDnsFeedback(msg);
    setLiveAnnouncement(msg);

    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedField(null), 2500);
  };

  const handleRunDnsVerification = async () => {
    if (!domainValidation.valid || !domainValidation.dnsTxtHost) {
      setDnsFeedback(domainValidation.message);
      setLiveAnnouncement(domainValidation.message);
      return;
    }

    if (isLiveMode || authStatus === "authenticated") {
      const result = await verifyDomainTxt(domainValidation.normalizedHostname);
      if (result.verificationToken) {
        setLiveTxtToken(result.verificationToken);
      }
      setDnsStatus(result.verified ? "VERIFIED" : "PENDING_VERIFICATION");
      setDnsFeedback(result.message);
      setLiveAnnouncement(result.message);
      setStepError(null);
      return;
    }

    setDnsStatus("VERIFIED");
    const msg = `DNS TXT record verified at ${domainValidation.dnsTxtHost}. Corporate Domain Mode is active for ${domainValidation.normalizedHostname}.`;
    setDnsFeedback(msg);
    setLiveAnnouncement(msg);
    setStepError(null);
  };

  const handleApplyShiftPreset = (preset: SetupShiftPreset) => {
    setShiftName(preset.shf_name);
    setShiftStartLocal(preset.shf_start_local);
    setShiftEndLocal(preset.shf_end_local);
    setMealDurationMins(preset.shf_meal_duration_mins);
    setMealStartOffsetMins(preset.shf_meal_start_offset_mins);
    setShortBreakDurationMins(preset.shf_short_break_duration_mins);
    setStepError(null);
    setLiveAnnouncement(
      `Loaded ${preset.shf_label}. Live break guardrails and NSD overlap updated.`
    );
  };

  const validateCurrentStep = (step: WizardStep): string | null => {
    if (step === 1) {
      if (orgName.trim().length < 2) {
        return "Enter an organization legal or display name (at least 2 characters) before continuing.";
      }
      return null;
    }

    if (step === 2) {
      if (orgUnits.length === 0) {
        return "At least one root Headquarters organization unit is required.";
      }
      return null;
    }

    if (step === 3) {
      if (
        emailPolicyMode === "CORPORATE_DOMAIN_ONLY" &&
        !domainValidation.valid
      ) {
        return domainValidation.message;
      }
      return null;
    }

    // Step 4
    if (shiftName.trim().length < 2) {
      return "Enter a default shift name (at least 2 characters).";
    }
    if (!mealValidation.allowed) {
      return mealValidation.summary;
    }
    if (!shortBreakValidation.allowed) {
      return shortBreakValidation.summary;
    }
    if (!ownerAttestationChecked) {
      return "Confirm the owner compliance and privacy accountability attestation before completing setup.";
    }
    return null;
  };

  const handleGoToStep = (targetStep: WizardStep) => {
    if (targetStep === currentStep) return;

    // Allow jumping backward unconditionally without losing state
    if (targetStep < currentStep) {
      setStepError(null);
      setCurrentStep(targetStep);
      setLiveAnnouncement(
        `Returned to Step ${targetStep} of 4: ${WIZARD_STEPS[targetStep - 1].shortTitle}.`
      );
      focusStepHeading();
      return;
    }

    // Moving forward via stepper only permitted up to maxReachedStep after current step passes
    if (targetStep <= maxReachedStep) {
      const error = validateCurrentStep(currentStep);
      if (error) {
        setStepError(error);
        setLiveAnnouncement(error);
        return;
      }
      setStepError(null);
      setCurrentStep(targetStep);
      setLiveAnnouncement(
        `Moved to Step ${targetStep} of 4: ${WIZARD_STEPS[targetStep - 1].shortTitle}.`
      );
      focusStepHeading();
    }
  };

  const handleNextStep = async () => {
    if (isSubmitting) return;
    const error = validateCurrentStep(currentStep);
    if (error) {
      setStepError(error);
      setLiveAnnouncement(error);
      return;
    }

    setStepError(null);

    if (currentStep < 4) {
      const nextStep = (currentStep + 1) as WizardStep;
      setCurrentStep(nextStep);
      setMaxReachedStep((prev) => (nextStep > prev ? nextStep : prev));
      setLiveAnnouncement(
        `Step ${currentStep} saved. Now on Step ${nextStep} of 4: ${WIZARD_STEPS[nextStep - 1].shortTitle}.`
      );
      focusStepHeading();
      return;
    }

    // Step 4 complete — persist validated setup configuration
    setIsSubmitting(true);
    const result = await applySetupConfiguration({
      org_name: orgName.trim(),
      org_default_timezone: orgTimezone,
      org_compliance_profile: complianceProfile,
      org_scale_preset: scalePresetCode,
      org_units: orgUnits,
      pol_email_mode: emailPolicyMode,
      pol_idle_timeout_minutes: idleTimeoutMins,
      dmn_hostname: domainValidation.valid
        ? domainValidation.normalizedHostname
        : corporateHostname,
      dmn_status: dnsStatus,
      shf_name: shiftName.trim(),
      shf_start_local: shiftStartLocal,
      shf_end_local: shiftEndLocal,
      shf_meal_duration_mins: mealDurationMins,
      shf_meal_start_offset_mins: mealStartOffsetMins,
      shf_short_break_duration_mins: shortBreakDurationMins,
      shf_meal_is_paid: mealValidation.isPaid === true,
      shf_sec7_exception_reason:
        isShortenedMealWindow && sec7Authorized ? sec7ExceptionReason : "NONE",
    });
    setIsSubmitting(false);

    if (!result.ok) {
      setStepError(result.message);
      setLiveAnnouncement(result.message);
      return;
    }

    setSetupCompleted(true);
    setLiveAnnouncement(
      `Organization setup completed for ${orgName.trim()}. Configuration persisted to your Owner Workspace.`
    );
    window.requestAnimationFrame(() => {
      summaryHeadingRef.current?.focus();
    });
  };

  const handleEditSetup = (targetStep: WizardStep = 1) => {
    setSetupCompleted(false);
    setStepError(null);
    setCurrentStep(targetStep);
    setLiveAnnouncement(
      `Returned to setup wizard on Step ${targetStep} of 4 with all settings preserved.`
    );
    focusStepHeading();
  };

  const activeComplianceOption =
    COMPLIANCE_PROFILE_OPTIONS.find(
      (opt) => opt.pol_profile_code === complianceProfile
    ) ?? COMPLIANCE_PROFILE_OPTIONS[0];

  const activeStepDescriptor = WIZARD_STEPS[currentStep - 1];

  // =========================================================================
  // INITIALIZATION COMPLETE SUMMARY CARD (ZERO 404s)
  // =========================================================================
  if (setupCompleted) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <div className="sr-only" aria-live="polite" role="status">
          {liveAnnouncement}
        </div>

        <Card className="border border-status-working-border bg-card [--card-spacing:--spacing(6)]">
          <CardHeader className="space-y-3 border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-3 py-1 text-xs font-semibold text-status-working-fg"
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>Organization Initialized · Ready</span>
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">
                {organization.org_id}
              </span>
            </div>

            <div className="space-y-1.5">
              <CardTitle>
                <h1
                  ref={summaryHeadingRef}
                  tabIndex={-1}
                  className="scroll-mt-24 font-heading text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
                >
                  {orgName.trim()} is configured
                </h1>
              </CardTitle>
              <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                Your organization hierarchy, email security policy, and default
                shift break guardrails are validated and saved to your
                workspace.
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-6 pt-2">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* 1. Organization Profile */}
              <section
                aria-labelledby="summary-org-profile"
                className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4"
              >
                <h2
                  id="summary-org-profile"
                  className="flex items-center gap-2 text-sm font-semibold text-foreground"
                >
                  <Building2
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>Organization Profile</span>
                </h2>
                <dl className="space-y-2 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Display name</dt>
                    <dd className="text-right font-semibold text-foreground">
                      {orgName.trim()}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Primary timezone</dt>
                    <dd className="text-right font-mono font-semibold text-foreground">
                      {orgTimezone}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">
                      Compliance profile
                    </dt>
                    <dd className="text-right font-medium text-foreground">
                      {activeComplianceOption.pol_profile_label}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Structure scale</dt>
                    <dd className="text-right font-medium text-foreground">
                      {activeScalePreset.org_scale_title} (
                      {activeScalePreset.org_headcount_band})
                    </dd>
                  </div>
                </dl>
              </section>

              {/* 2. Email Security Policy */}
              <section
                aria-labelledby="summary-email-policy"
                className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4"
              >
                <h2
                  id="summary-email-policy"
                  className="flex items-center gap-2 text-sm font-semibold text-foreground"
                >
                  <Mail
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>Email Security Policy</span>
                </h2>
                <dl className="space-y-2 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Active mode</dt>
                    <dd className="text-right font-semibold text-foreground">
                      {emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED"
                        ? "Flexible SME Mode"
                        : "Corporate Domain Mode"}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Policy key</dt>
                    <dd className="text-right font-mono text-[11px] font-semibold text-primary">
                      {emailPolicyMode}
                    </dd>
                  </div>
                  {emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED" ? (
                    <>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">Idle timeout</dt>
                        <dd className="text-right font-medium text-foreground">
                          {idleTimeoutMins} minutes · AAL2 MFA enforced
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">
                          Offboarding kill switch
                        </dt>
                        <dd className="text-right font-semibold text-status-working-fg">
                          Enabled (1-click revoke)
                        </dd>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-muted-foreground">
                          Corporate domain
                        </dt>
                        <dd className="text-right font-mono font-semibold text-foreground">
                          {domainValidation.normalizedHostname}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-muted-foreground">
                          DNS TXT status
                        </dt>
                        <dd>
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                              dnsStatus === "VERIFIED"
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : "border-status-break-border bg-status-break-bg text-status-break-fg"
                            )}
                          >
                            {dnsStatus === "VERIFIED"
                              ? "Verified"
                              : "Pending Verification (72h window)"}
                          </Badge>
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </section>

              {/* 3. Org Units & Paths */}
              <section
                aria-labelledby="summary-org-units"
                className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2
                    id="summary-org-units"
                    className="flex items-center gap-2 text-sm font-semibold text-foreground"
                  >
                    <FolderTree
                      className="size-4 text-primary"
                      aria-hidden="true"
                    />
                    <span>Organization Units</span>
                  </h2>
                  <Badge
                    variant="secondary"
                    className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-xs font-semibold text-primary"
                  >
                    {orgUnits.length}{" "}
                    {orgUnits.length === 1 ? "unit" : "units"}
                  </Badge>
                </div>

                <ul className="space-y-1.5 text-xs">
                  {orgUnits.map((unit) => (
                    <li
                      key={unit.ou_id}
                      className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                    >
                      <span className="font-medium text-foreground">
                        {unit.ou_name}
                      </span>
                      <code className="break-all font-mono text-[11px] text-brand-teal">
                        {unit.ou_materialized_path}
                      </code>
                    </li>
                  ))}
                </ul>
              </section>

              {/* 4. Default Shift & Break Guardrails */}
              <section
                aria-labelledby="summary-shift-guardrails"
                className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4"
              >
                <h2
                  id="summary-shift-guardrails"
                  className="flex items-center gap-2 text-sm font-semibold text-foreground"
                >
                  <Clock
                    className="size-4 text-brand-teal"
                    aria-hidden="true"
                  />
                  <span>Default Shift &amp; Break Guardrails</span>
                </h2>
                <dl className="space-y-2 text-xs">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Default shift</dt>
                    <dd className="text-right font-semibold text-foreground">
                      {shiftName.trim()}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Schedule window</dt>
                    <dd className="text-right font-mono font-semibold text-foreground">
                      {nsdSummary.shiftWindowLocal} (
                      {formatDurationHoursMinutes(shiftDurationMins)})
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Meal policy</dt>
                    <dd className="text-right font-medium text-foreground">
                      {mealDurationMins}m at +{mealStartOffsetMins}m ·{" "}
                      {mealValidation.isPaid
                        ? "Paid (Sec. 7)"
                        : "Unpaid duty-free"}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Short rest break</dt>
                    <dd className="text-right font-medium text-foreground">
                      {shortBreakDurationMins}m · Paid (locked)
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">
                      Art. 86 NSD (22:00–06:00)
                    </dt>
                    <dd className="text-right font-mono font-semibold text-primary">
                      {nsdSummary.netPayableNsdMins}m payable (
                      {nsdSummary.grossNsdOverlapMins}m gross)
                    </dd>
                  </div>
                </dl>
              </section>
            </div>

            <div className="rounded-xl border border-border bg-brand-teal-subtle/60 p-4 text-xs leading-relaxed text-accent-foreground">
              <p>
                <strong className="font-semibold">Workspace ready:</strong> Your
                organization profile, unit hierarchy, email security policy, and
                default shift break guardrails are now live in{" "}
                <code className="rounded bg-card px-1.5 py-0.5 font-mono font-semibold text-foreground">
                  /dashboard
                </code>
                . Continue to the Owner Workspace to manage governance, security
                groups, and your active staff roster, or adjust any setup step
                below.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <Link
                href="/dashboard"
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 flex-1 scroll-mt-24 justify-center gap-2 rounded-lg px-5 text-sm font-semibold"
                )}
              >
                <span>Open Owner Workspace</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>

              <Button
                type="button"
                variant="outline"
                onClick={() => handleEditSetup(1)}
                className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-5 text-sm font-medium text-foreground"
              >
                <Edit3 className="size-4 text-primary" aria-hidden="true" />
                <span>Edit Setup Steps</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // 4-STEP PROGRESSIVE WIZARD
  // =========================================================================
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="sr-only" aria-live="polite" role="status">
        {liveAnnouncement}
      </div>

      {/* Page Title & Step Progress Summary */}
      <div className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>Organization Setup</span>
            </Badge>
            <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Configure your Loombrace workspace
            </h1>
          </div>

          <p className="font-mono text-xs font-semibold text-muted-foreground tabular-nums">
            Step {currentStep} of 4
          </p>
        </div>

        <Progress
          value={(currentStep / 4) * 100}
          aria-label={`Organization setup progress: Step ${currentStep} of 4`}
          className="gap-0"
        />

        {/* Accessible Stepper Header */}
        <nav aria-label="Organization setup steps">
          <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {WIZARD_STEPS.map((item) => {
              const isCurrent = item.step === currentStep;
              const isCompleted = item.step < currentStep;
              const isReachable = item.step <= maxReachedStep;

              return (
                <li key={item.step}>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!isReachable}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={() => handleGoToStep(item.step)}
                    className={cn(
                      "min-h-11 min-w-11 h-auto w-full scroll-mt-24 justify-start gap-2.5 rounded-xl px-3.5 py-2.5 text-left whitespace-normal transition-colors",
                      isCurrent
                        ? "border-primary bg-primary-subtle/70 text-foreground ring-1 ring-primary hover:bg-primary-subtle/80"
                        : isCompleted
                          ? "border-status-working-border bg-status-working-bg/50 text-foreground hover:bg-status-working-bg"
                          : isReachable
                            ? "border-border-strong bg-card text-foreground hover:bg-muted/60"
                            : "border-border bg-muted/40 text-muted-foreground"
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold",
                        isCurrent
                          ? "bg-primary text-primary-foreground"
                          : isCompleted
                            ? "bg-status-working-dot text-white"
                            : "bg-muted text-muted-foreground"
                      )}
                    >
                      {isCompleted ? (
                        <Check className="size-3.5" />
                      ) : (
                        item.step
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold">
                        {item.shortTitle}
                      </span>
                      <span className="block text-[11px] font-normal text-muted-foreground">
                        {isCurrent
                          ? "In progress"
                          : isCompleted
                            ? "Completed"
                            : isReachable
                              ? "Visited"
                              : "Up next"}
                      </span>
                    </span>
                  </Button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>

      {/* Active Step Card */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-1.5 border-b border-border">
          <CardTitle>
            <h2
              ref={stepHeadingRef}
              tabIndex={-1}
              className="scroll-mt-24 font-heading text-xl font-semibold tracking-tight text-foreground"
            >
              {currentStep}. {activeStepDescriptor.heading}
            </h2>
          </CardTitle>
          <CardDescription className="text-sm leading-relaxed text-muted-foreground">
            {activeStepDescriptor.description}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6 pt-2">
          {/* =============================================================== */}
          {/* STEP 1: ORGANIZATION PROFILE & STRUCTURE SCALE                  */}
          {/* =============================================================== */}
          {currentStep === 1 && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="setup-org-name"
                    className="block text-sm font-medium text-foreground"
                  >
                    Organization legal or display name
                  </label>
                  <input
                    id="setup-org-name"
                    name="orgName"
                    type="text"
                    autoComplete="organization"
                    required
                    value={orgName}
                    onChange={(event) => {
                      setOrgName(event.target.value);
                      if (stepError) setStepError(null);
                    }}
                    placeholder="e.g., CebuWave Operations Inc."
                    aria-invalid={orgName.trim().length < 2 && Boolean(stepError)}
                    aria-describedby="setup-org-name-hint"
                    className={INPUT_CLASS}
                  />
                  <p
                    id="setup-org-name-hint"
                    className="text-xs text-muted-foreground"
                  >
                    Appears on onboarding checklists, shift schedules, and 201
                    compliance records.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="setup-timezone"
                    className="block text-sm font-medium text-foreground"
                  >
                    Primary IANA timezone
                  </label>
                  <Select
                    items={SETUP_TIMEZONE_SELECT_ITEMS}
                    value={orgTimezone}
                    onValueChange={(value) => {
                      if (value) {
                        setOrgTimezone(value as SetupTimezoneId);
                        setLiveAnnouncement(
                          `Primary organization timezone updated to ${value}.`
                        );
                      }
                    }}
                  >
                    <SelectTrigger
                      id="setup-timezone"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3.5 text-sm font-medium text-foreground data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(
                        Object.entries(SETUP_TIMEZONE_SELECT_ITEMS) as [
                          SetupTimezoneId,
                          string,
                        ][]
                      ).map(([tzId, label]) => (
                        <SelectItem key={tzId} value={tzId}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Used to evaluate shift windows and 22:00–06:00 Night Shift
                    Differential rules.
                  </p>
                </div>
              </div>

              {/* Operating Compliance Profile */}
              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold text-foreground">
                  Operating compliance profile
                </legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {COMPLIANCE_PROFILE_OPTIONS.map((option) => {
                    const selected =
                      complianceProfile === option.pol_profile_code;
                    return (
                      <Button
                        key={option.pol_profile_code}
                        type="button"
                        variant="outline"
                        aria-pressed={selected}
                        onClick={() => {
                          setComplianceProfile(option.pol_profile_code);
                          setLiveAnnouncement(
                            `Operating compliance profile set to ${option.pol_profile_label}.`
                          );
                        }}
                        className={cn(
                          "min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-start gap-2 rounded-xl p-4 text-left whitespace-normal transition-colors",
                          selected
                            ? "border-brand-teal bg-brand-teal-subtle/60 text-foreground ring-1 ring-brand-teal"
                            : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm font-semibold">
                            <Globe
                              className="size-4 shrink-0 text-brand-teal"
                              aria-hidden="true"
                            />
                            <span>{option.pol_profile_label}</span>
                          </span>
                          <Badge
                            variant="secondary"
                            className="rounded-md bg-card px-2 py-0.5 text-[11px] font-semibold text-accent-foreground"
                          >
                            {option.pol_statutory_badge}
                          </Badge>
                        </div>
                        <p className="text-xs leading-relaxed font-normal text-muted-foreground">
                          {option.pol_profile_summary}
                        </p>
                      </Button>
                    );
                  })}
                </div>
              </fieldset>

              <Separator className="bg-border/60" />

              {/* Company-Size Scale Picker */}
              <fieldset className="space-y-3">
                <div className="space-y-1">
                  <legend className="text-sm font-semibold text-foreground">
                    Starting organization scale
                  </legend>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Same structure scales as you grow—no migration required.
                    Choosing a preset pre-seeds your Step 2 organization units
                    using one unified path model.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                  {ORG_SCALE_PRESETS.map((preset) => {
                    const selected = scalePresetCode === preset.org_scale_code;
                    return (
                      <Button
                        key={preset.org_scale_code}
                        type="button"
                        variant="outline"
                        aria-pressed={selected}
                        onClick={() =>
                          handleSelectScalePreset(preset.org_scale_code)
                        }
                        className={cn(
                          "min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-between gap-3 rounded-xl p-4 text-left whitespace-normal transition-colors",
                          selected
                            ? "border-primary bg-primary-subtle/60 text-foreground ring-1 ring-primary"
                            : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                        )}
                      >
                        <div className="w-full space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {preset.org_scale_title}
                            </span>
                            {selected && (
                              <CheckCircle2
                                className="size-4 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                            )}
                          </div>

                          <Badge
                            variant="secondary"
                            className="rounded-md bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-primary"
                          >
                            {preset.org_headcount_band} ·{" "}
                            {preset.ou_seed_units.length}{" "}
                            {preset.ou_seed_units.length === 1
                              ? "unit"
                              : "units"}
                          </Badge>

                          <p className="text-xs leading-relaxed font-normal text-muted-foreground">
                            {preset.org_scale_summary}
                          </p>
                        </div>

                        <div className="w-full space-y-1 border-t border-border pt-2.5">
                          <span className="block text-[11px] font-semibold text-foreground">
                            Seeded paths
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {preset.ou_seed_units.map((unit) => (
                              <code
                                key={unit.ou_id}
                                className="break-all rounded bg-card/90 px-1.5 py-0.5 font-mono text-[10px] text-brand-teal"
                              >
                                {unit.ou_materialized_path}
                              </code>
                            ))}
                          </div>
                        </div>
                      </Button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 2: ORGANIZATION STRUCTURE (org_units BUILDER)              */}
          {/* =============================================================== */}
          {currentStep === 2 && (
            <div className="space-y-5">
              {/* Top Controls & Governance Note */}
              <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-subtle/50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      Seeded from {activeScalePreset.org_scale_title} (
                      {activeScalePreset.org_headcount_band})
                    </span>
                    <Badge
                      variant="secondary"
                      className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-primary"
                    >
                      {orgUnits.length}{" "}
                      {orgUnits.length === 1 ? "unit" : "units"} · Max depth{" "}
                      {maxTreeDepth}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Use keyboard-accessible actions on each row to add branches,
                    rename units, or remove leaf units.
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={handleResetToScalePreset}
                  className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Reset to Scale Preset</span>
                </Button>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-border bg-brand-teal-subtle/60 p-3.5 text-xs leading-relaxed text-accent-foreground">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-brand-teal"
                  aria-hidden="true"
                />
                <p>
                  <strong className="font-semibold">
                    Governance scoping rule:
                  </strong>{" "}
                  Org Units scope manager and HRBP visibility across attendance,
                  onboarding, and 201 records. Employee job titles remain
                  display-only and never grant permissions.
                </p>
              </div>

              {/* Live Tree Feedback Region */}
              <div aria-live="polite" role="status">
                {treeFeedback && (
                  <div
                    className={cn(
                      "flex items-start gap-2.5 rounded-lg border p-3.5 text-xs font-medium",
                      treeFeedback.tone === "error"
                        ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                        : treeFeedback.tone === "success"
                          ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                          : "border-border bg-surface-subtle text-foreground"
                    )}
                  >
                    {treeFeedback.tone === "error" ? (
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{treeFeedback.message}</span>
                  </div>
                )}
              </div>

              {/* Indented Tree List (100% Keyboard/Button, Zero Drag-and-Drop) */}
              <ul
                aria-label="Organization units hierarchy"
                className="space-y-3"
              >
                {orgUnits.map((unit) => {
                  const parentUnit = unit.ou_parent_id
                    ? orgUnitById.get(unit.ou_parent_id)
                    : null;
                  const directChildCount =
                    childCountByUnitId.get(unit.ou_id) ?? 0;
                  const indentClass =
                    DEPTH_INDENT_CLASSES[
                      Math.min(unit.ou_depth, DEPTH_INDENT_CLASSES.length - 1)
                    ];
                  const isEditingThisUnit = treeEditor?.unitId === unit.ou_id;

                  return (
                    <li
                      key={unit.ou_id}
                      className={cn(
                        "rounded-xl border border-border bg-card p-4 transition-colors",
                        indentClass,
                        unit.ou_depth > 0 &&
                          "border-l-4 border-l-primary/40"
                      )}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {unit.ou_name}
                            </span>
                            {unit.ou_is_root && (
                              <Badge
                                variant="secondary"
                                className="gap-1 rounded-md bg-primary-subtle px-2 py-0.5 text-[11px] font-semibold text-primary"
                              >
                                <Lock className="size-3" aria-hidden="true" />
                                <span>Root HQ</span>
                              </Badge>
                            )}
                            <Badge
                              variant="outline"
                              className="rounded-md border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                            >
                              Depth {unit.ou_depth}
                            </Badge>
                            {directChildCount > 0 && (
                              <Badge
                                variant="secondary"
                                className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                              >
                                {directChildCount}{" "}
                                {directChildCount === 1 ? "child" : "children"}
                              </Badge>
                            )}
                          </div>

                          <p className="text-xs text-muted-foreground">
                            {parentUnit
                              ? `Parent: ${parentUnit.ou_name}`
                              : "Top-level root unit (protected from deletion)"}
                          </p>

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              Path:
                            </span>
                            <code className="break-all rounded-md bg-surface-subtle px-2 py-0.5 font-mono text-xs font-semibold text-brand-teal">
                              {unit.ou_materialized_path}
                            </code>
                          </div>
                        </div>

                        <div
                          role="group"
                          aria-label={`Actions for ${unit.ou_name}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <Button
                            type="button"
                            variant="outline"
                            disabled={unit.ou_depth >= MAX_ORG_UNIT_DEPTH}
                            onClick={() =>
                              handleStartTreeEditor("add_child", unit)
                            }
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>Add Child Unit</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              handleStartTreeEditor("rename", unit)
                            }
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                          >
                            <Edit3 className="size-3.5" aria-hidden="true" />
                            <span>Rename</span>
                          </Button>

                          {unit.ou_is_root ? (
                            <Button
                              type="button"
                              variant="ghost"
                              disabled
                              aria-label="Remove Leaf unavailable because root unit is protected"
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-medium text-muted-foreground"
                            >
                              <Lock className="size-3.5" aria-hidden="true" />
                              <span>Root Protected</span>
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleRemoveLeafUnit(unit)}
                              className={cn(
                                "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold",
                                directChildCount > 0
                                  ? "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                                  : "border-status-overbreak-border bg-status-overbreak-bg/40 text-status-overbreak-fg hover:bg-status-overbreak-bg"
                              )}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>Remove Leaf</span>
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Inline Keyboard Editor for Add Child / Rename */}
                      {isEditingThisUnit && treeEditor && (
                        <form
                          onSubmit={handleCommitTreeEditor}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") {
                              setTreeEditor(null);
                              setTreeDraftName("");
                            }
                          }}
                          className="mt-4 space-y-3 rounded-lg border border-primary/40 bg-primary-subtle/30 p-3.5"
                        >
                          <div className="space-y-1.5">
                            <label
                              htmlFor={`tree-edit-${unit.ou_id}`}
                              className="block text-xs font-semibold text-foreground"
                            >
                              {treeEditor.mode === "add_child"
                                ? `New child unit under "${unit.ou_name}"`
                                : `Rename "${unit.ou_name}"`}
                            </label>
                            <input
                              ref={treeInputRef}
                              id={`tree-edit-${unit.ou_id}`}
                              type="text"
                              value={treeDraftName}
                              onChange={(event) =>
                                setTreeDraftName(event.target.value)
                              }
                              placeholder={
                                treeEditor.mode === "add_child"
                                  ? "e.g., Night Operations Pod"
                                  : "Enter updated unit name"
                              }
                              className={INPUT_CLASS}
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="submit"
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
                            >
                              <Check className="size-3.5" aria-hidden="true" />
                              <span>
                                {treeEditor.mode === "add_child"
                                  ? "Save Child Unit"
                                  : "Save Name"}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setTreeEditor(null);
                                setTreeDraftName("");
                              }}
                              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-xs font-medium text-foreground"
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 3: DUAL ORG EMAIL SECURITY POLICY                          */}
          {/* =============================================================== */}
          {currentStep === 3 && (
            <div className="space-y-6">
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-foreground">
                  Choose member email identity mode
                </legend>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* Flexible SME Mode */}
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={
                      emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED"
                    }
                    onClick={() => {
                      setEmailPolicyMode("PERSONAL_EMAIL_MFA_REQUIRED");
                      setStepError(null);
                      setLiveAnnouncement(
                        "Selected Flexible SME Mode: individual emails allowed with mandatory MFA and 1-click offboarding kill switch."
                      );
                    }}
                    className={cn(
                      "min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-start gap-2.5 rounded-xl p-4 text-left whitespace-normal transition-colors",
                      emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED"
                        ? "border-primary bg-primary-subtle/60 text-foreground ring-1 ring-primary"
                        : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <div className="space-y-1">
                        <span className="block text-sm font-semibold text-foreground">
                          Flexible SME Mode
                        </span>
                        <code className="block font-mono text-[11px] font-semibold text-primary">
                          PERSONAL_EMAIL_MFA_REQUIRED
                        </code>
                      </div>
                      {emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED" && (
                        <CheckCircle2
                          className="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <p className="text-xs leading-relaxed font-normal text-muted-foreground">
                      Allows individual personal or work emails while blocking
                      shared inboxes (<code>hr@</code>, <code>admin@</code>).
                      Requires mandatory TOTP or Passkey AAL2 MFA plus instant
                      offboarding revocation.
                    </p>
                  </Button>

                  {/* Corporate Domain Mode */}
                  <Button
                    type="button"
                    variant="outline"
                    aria-pressed={emailPolicyMode === "CORPORATE_DOMAIN_ONLY"}
                    onClick={() => {
                      setEmailPolicyMode("CORPORATE_DOMAIN_ONLY");
                      setStepError(null);
                      setLiveAnnouncement(
                        "Selected Corporate Domain Mode: requires a verified corporate hostname via DNS TXT record."
                      );
                    }}
                    className={cn(
                      "min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-start gap-2.5 rounded-xl p-4 text-left whitespace-normal transition-colors",
                      emailPolicyMode === "CORPORATE_DOMAIN_ONLY"
                        ? "border-brand-teal bg-brand-teal-subtle/60 text-foreground ring-1 ring-brand-teal"
                        : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <div className="space-y-1">
                        <span className="block text-sm font-semibold text-foreground">
                          Corporate Domain Mode
                        </span>
                        <code className="block font-mono text-[11px] font-semibold text-brand-teal">
                          CORPORATE_DOMAIN_ONLY
                        </code>
                      </div>
                      {emailPolicyMode === "CORPORATE_DOMAIN_ONLY" && (
                        <CheckCircle2
                          className="size-4 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <p className="text-xs leading-relaxed font-normal text-muted-foreground">
                      Locks workspace accounts exclusively to your verified
                      company domain via DNS TXT proof. Rejects wildcards, URL
                      schemes, and personal webmail domains.
                    </p>
                  </Button>
                </div>
              </fieldset>

              {/* Mode-Specific Policy Configuration Panel */}
              {emailPolicyMode === "PERSONAL_EMAIL_MFA_REQUIRED" ? (
                <div className="space-y-5 rounded-xl border border-border bg-surface-subtle/50 p-5">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-foreground">
                      Flexible SME Mode guardrails
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Designed for teams that onboard staff before issuing
                      corporate mailboxes without weakening AAL2 accountability.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-border bg-card p-3.5">
                      <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <ShieldCheck
                          className="size-4 text-status-working-dot"
                          aria-hidden="true"
                        />
                        <span>Shared inboxes remain blocked</span>
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Role mailboxes like{" "}
                        <code className="font-mono">hr@</code>,{" "}
                        <code className="font-mono">admin@</code>, and{" "}
                        <code className="font-mono">office@</code> are rejected
                        automatically to preserve named RA 10173 audit trails.
                      </p>
                    </div>

                    <div className="rounded-lg border border-border bg-card p-3.5">
                      <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
                        <Lock
                          className="size-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>1-click offboarding kill switch</span>
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Immediately revokes active sessions, authenticator
                        trust, and vault downloads across every device when an
                        employee exits.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-4">
                    <span
                      id="setup-idle-timeout-label"
                      className="block text-xs font-semibold text-foreground"
                    >
                      Idle session timeout (paired with 24-hour maximum session
                      &amp; mandatory TOTP/Passkey MFA)
                    </span>
                    <div
                      role="group"
                      aria-labelledby="setup-idle-timeout-label"
                      className="flex flex-wrap gap-2"
                    >
                      {IDLE_TIMEOUT_OPTIONS_MINS.map((mins) => (
                        <Button
                          key={mins}
                          type="button"
                          variant={
                            idleTimeoutMins === mins ? "default" : "outline"
                          }
                          aria-pressed={idleTimeoutMins === mins}
                          onClick={() => {
                            setIdleTimeoutMins(mins);
                            setLiveAnnouncement(
                              `Idle session timeout set to ${mins} minutes.`
                            );
                          }}
                          className={cn(
                            "min-h-11 min-w-24 scroll-mt-24 rounded-lg font-mono text-xs font-semibold",
                            idleTimeoutMins !== mins &&
                              "border-border-strong bg-card text-foreground"
                          )}
                        >
                          {mins} minutes
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-5 rounded-xl border border-border bg-surface-subtle/50 p-5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="setup-corporate-domain"
                      className="block text-sm font-semibold text-foreground"
                    >
                      Corporate domain hostname
                    </label>
                    <input
                      id="setup-corporate-domain"
                      name="corporateHostname"
                      type="text"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={corporateHostname}
                      onChange={(event) => {
                        setCorporateHostname(event.target.value);
                        setDnsStatus("PENDING_VERIFICATION");
                        setDnsFeedback("");
                        if (stepError) setStepError(null);
                      }}
                      placeholder="e.g., cebuwave.example"
                      aria-invalid={!domainValidation.valid}
                      aria-describedby="setup-domain-hint setup-domain-status"
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                    <p
                      id="setup-domain-hint"
                      className="text-xs leading-relaxed text-muted-foreground"
                    >
                      Enter a bare corporate domain without schemes, wildcards,
                      or paths (test blocking with{" "}
                      <code className="font-mono">gmail.com</code>,{" "}
                      <code className="font-mono">*.cebuwave.example</code>, or{" "}
                      <code className="font-mono">
                        https://cebuwave.example
                      </code>
                      ).
                    </p>
                  </div>

                  {/* Live Domain Validation & DNS Status Announcement */}
                  <div
                    id="setup-domain-status"
                    aria-live="polite"
                    role="status"
                  >
                    {!domainValidation.valid ? (
                      <div className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs leading-relaxed font-medium text-status-overbreak-fg">
                        <AlertTriangle
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{domainValidation.message}</span>
                      </div>
                    ) : dnsFeedback ? (
                      <div
                        className={cn(
                          "flex items-start gap-2.5 rounded-lg border p-3.5 text-xs leading-relaxed font-medium",
                          dnsStatus === "VERIFIED"
                            ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                            : "border-border bg-card text-foreground"
                        )}
                      >
                        <CheckCircle2
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{dnsFeedback}</span>
                      </div>
                    ) : null}
                  </div>

                  {/* DNS TXT Verification Record Instructions */}
                  {domainValidation.valid && domainValidation.dnsTxtHost && (
                    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-foreground">
                          DNS TXT ownership verification
                        </h3>
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold",
                            dnsStatus === "VERIFIED"
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : "border-status-break-border bg-status-break-bg text-status-break-fg"
                          )}
                        >
                          {dnsStatus === "VERIFIED" ? (
                            <CheckCircle2
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <Clock className="size-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {dnsStatus === "VERIFIED"
                              ? "Verified"
                              : "Pending Verification"}
                          </span>
                        </Badge>
                      </div>

                      <dl className="space-y-3 text-xs">
                        <div className="space-y-1">
                          <dt className="font-medium text-muted-foreground">
                            Record Type &amp; Host
                          </dt>
                          <dd className="flex flex-wrap items-center gap-2">
                            <Badge
                              variant="outline"
                              className="rounded-md font-mono text-[11px] font-semibold"
                            >
                              TXT
                            </Badge>
                            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-surface-subtle px-3 py-2 font-mono text-xs font-semibold text-foreground">
                              {domainValidation.dnsTxtHost}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() =>
                                handleCopyDnsField(
                                  "host",
                                  domainValidation.dnsTxtHost ?? ""
                                )
                              }
                              aria-label="Copy DNS TXT host"
                              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              {copiedField === "host" ? (
                                <>
                                  <Check
                                    className="size-3.5 text-status-working-fg"
                                    aria-hidden="true"
                                  />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Copy</span>
                                </>
                              )}
                            </Button>
                          </dd>
                        </div>

                        <div className="space-y-1">
                          <dt className="font-medium text-muted-foreground">
                            TXT Record Value
                          </dt>
                          <dd className="flex flex-wrap items-center gap-2">
                            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-surface-subtle px-3 py-2 font-mono text-xs font-semibold text-brand-teal">
                              {liveTxtToken ??
                                ORG_SETUP_DEFAULTS.dmn_verification_record_value}
                            </code>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() =>
                                handleCopyDnsField(
                                  "value",
                                  liveTxtToken ??
                                    ORG_SETUP_DEFAULTS.dmn_verification_record_value
                                )
                              }
                              aria-label="Copy DNS TXT verification value"
                              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              {copiedField === "value" ? (
                                <>
                                  <Check
                                    className="size-3.5 text-status-working-fg"
                                    aria-hidden="true"
                                  />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>Copy</span>
                                </>
                              )}
                            </Button>
                          </dd>
                        </div>
                      </dl>

                      <p className="flex items-start gap-2 rounded-lg bg-surface-subtle/80 px-3 py-2.5 text-xs text-muted-foreground">
                        <Clock
                          className="mt-0.5 size-3.5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span>
                          <strong className="font-semibold text-foreground">
                            {ORG_SETUP_DEFAULTS.dmn_verification_expiry_hours}
                            -hour expiry notice:
                          </strong>{" "}
                          Pending DNS TXT verification challenges automatically
                          expire after 72 hours and require generating a fresh
                          record.
                        </span>
                      </p>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <Button
                          type="button"
                          variant={
                            dnsStatus === "VERIFIED" ? "secondary" : "default"
                          }
                          onClick={handleRunDnsVerification}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
                        >
                          <ShieldCheck className="size-4" aria-hidden="true" />
                          <span>
                            {dnsStatus === "VERIFIED"
                              ? "Re-Verify DNS TXT Record"
                              : "Run DNS TXT Verification"}
                          </span>
                        </Button>

                        {dnsStatus === "VERIFIED" && (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              setDnsStatus("PENDING_VERIFICATION");
                              const msg =
                                "DNS TXT verification status reset to Pending Verification.";
                              setDnsFeedback(msg);
                              setLiveAnnouncement(msg);
                            }}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3.5 text-xs font-medium text-foreground"
                          >
                            Reset to Pending
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* STEP 4: DEFAULT SHIFT & LEGAL BREAK GUARDRAILS                  */}
          {/* =============================================================== */}
          {currentStep === 4 && (
            <div className="space-y-6">
              {/* Quick Shift Schedule Presets */}
              <div className="space-y-2">
                <span
                  id="setup-shift-presets-label"
                  className="block text-xs font-semibold text-muted-foreground"
                >
                  Quick shift schedule presets (test daytime vs. 22:00–06:00
                  Night Shift Differential)
                </span>
                <div
                  role="group"
                  aria-labelledby="setup-shift-presets-label"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                >
                  {SETUP_SHIFT_PRESETS.map((preset) => {
                    const isActive =
                      shiftStartLocal === preset.shf_start_local &&
                      shiftEndLocal === preset.shf_end_local;
                    return (
                      <Button
                        key={preset.shf_preset_id}
                        type="button"
                        variant="outline"
                        aria-pressed={isActive}
                        onClick={() => handleApplyShiftPreset(preset)}
                        className={cn(
                          "min-h-11 min-w-11 h-auto scroll-mt-24 flex-col items-start gap-0.5 rounded-lg px-3.5 py-2.5 text-left whitespace-normal",
                          isActive
                            ? "border-primary bg-primary-subtle/60 text-foreground ring-1 ring-primary"
                            : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                        )}
                      >
                        <span className="text-xs font-semibold">
                          {preset.shf_label}
                        </span>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          {preset.shf_window_hint}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
                {/* Left Column: Shift & Break Controls */}
                <div className="space-y-5 rounded-xl border border-border bg-surface-subtle/40 p-5 lg:col-span-7">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="setup-shift-name"
                      className="block text-sm font-medium text-foreground"
                    >
                      Default shift name
                    </label>
                    <input
                      id="setup-shift-name"
                      name="shiftName"
                      type="text"
                      value={shiftName}
                      onChange={(event) => {
                        setShiftName(event.target.value);
                        if (stepError) setStepError(null);
                      }}
                      placeholder="e.g., Day Operations Shift"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="setup-shift-start"
                        className="block text-sm font-medium text-foreground"
                      >
                        Shift start ({orgTimezone})
                      </label>
                      <input
                        id="setup-shift-start"
                        name="shiftStartLocal"
                        type="time"
                        value={shiftStartLocal}
                        onChange={(event) => {
                          if (event.target.value) {
                            setShiftStartLocal(event.target.value);
                          }
                        }}
                        className={cn(INPUT_CLASS, "font-mono")}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="setup-shift-end"
                        className="block text-sm font-medium text-foreground"
                      >
                        Shift end ({orgTimezone})
                      </label>
                      <input
                        id="setup-shift-end"
                        name="shiftEndLocal"
                        type="time"
                        value={shiftEndLocal}
                        onChange={(event) => {
                          if (event.target.value) {
                            setShiftEndLocal(event.target.value);
                          }
                        }}
                        className={cn(INPUT_CLASS, "font-mono")}
                      />
                    </div>
                  </div>

                  <Separator className="bg-border/60" />

                  {/* Meal Period Controls */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <UtensilsCrossed
                          className="size-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>Meal period guardrails</span>
                      </h3>
                      <span className="font-mono text-xs text-muted-foreground">
                        Art. 85 · Sec. 7
                      </span>
                    </div>

                    {/* Meal Duration */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <label
                          htmlFor="setup-meal-duration"
                          className="text-xs font-semibold text-foreground"
                        >
                          Meal duration (minutes)
                        </label>
                        <span className="text-[11px] text-muted-foreground">
                          &lt;20m blocked · 20–59m paid Sec. 7 · 60m+ unpaid
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {[15, 20, 30, 45, 60].map((mins) => (
                          <Button
                            key={mins}
                            type="button"
                            variant={
                              mealDurationMins === mins ? "default" : "outline"
                            }
                            aria-pressed={mealDurationMins === mins}
                            onClick={() => {
                              setMealDurationMins(mins);
                              if (stepError) setStepError(null);
                            }}
                            className={cn(
                              "min-h-11 min-w-14 scroll-mt-24 rounded-lg font-mono text-xs font-semibold",
                              mealDurationMins !== mins &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {mins}m
                          </Button>
                        ))}
                        <input
                          id="setup-meal-duration"
                          type="number"
                          min={0}
                          max={180}
                          value={mealDurationMins}
                          onChange={(event) => {
                            const parsed = Number.parseInt(
                              event.target.value,
                              10
                            );
                            setMealDurationMins(
                              Number.isNaN(parsed) ? 0 : parsed
                            );
                            if (stepError) setStepError(null);
                          }}
                          aria-label="Custom meal duration in minutes"
                          className={cn(
                            INPUT_CLASS,
                            "w-24 font-mono tabular-nums"
                          )}
                        />
                      </div>
                    </div>

                    {/* Meal Start Offset */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <label
                          htmlFor="setup-meal-offset"
                          className="text-xs font-semibold text-foreground"
                        >
                          Meal start offset (minutes from shift start)
                        </label>
                        <span className="text-[11px] text-muted-foreground">
                          Must be &lt;= 300m (5th-hour rule)
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {[180, 240, 300, 315].map((offset) => (
                          <Button
                            key={offset}
                            type="button"
                            variant={
                              mealStartOffsetMins === offset
                                ? "default"
                                : "outline"
                            }
                            aria-pressed={mealStartOffsetMins === offset}
                            onClick={() => {
                              setMealStartOffsetMins(offset);
                              if (stepError) setStepError(null);
                            }}
                            className={cn(
                              "min-h-11 min-w-16 scroll-mt-24 rounded-lg font-mono text-xs font-semibold",
                              mealStartOffsetMins !== offset &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {offset}m
                          </Button>
                        ))}
                        <input
                          id="setup-meal-offset"
                          type="number"
                          min={0}
                          max={480}
                          value={mealStartOffsetMins}
                          onChange={(event) => {
                            const parsed = Number.parseInt(
                              event.target.value,
                              10
                            );
                            setMealStartOffsetMins(
                              Number.isNaN(parsed) ? 0 : parsed
                            );
                            if (stepError) setStepError(null);
                          }}
                          aria-label="Custom meal start offset in minutes"
                          className={cn(
                            INPUT_CLASS,
                            "w-24 font-mono tabular-nums"
                          )}
                        />
                      </div>
                    </div>

                    {/* HR Sec. 7 Authorization Toggle for Shortened Meals (20–59m) */}
                    <div
                      className={cn(
                        "space-y-3 rounded-xl border p-3.5 transition-colors",
                        isShortenedMealWindow
                          ? "border-primary/60 bg-primary-subtle/40"
                          : "border-border bg-card"
                      )}
                    >
                      <div className="flex min-h-11 items-start gap-3">
                        <Checkbox
                          id="setup-sec7-toggle"
                          checked={sec7Authorized}
                          onCheckedChange={(checked) => {
                            const next = checked === true;
                            setSec7Authorized(next);
                            if (stepError) setStepError(null);
                          }}
                          aria-describedby="setup-sec7-hint"
                          className="mt-0.5 size-5 scroll-mt-24 rounded-[5px]"
                        />
                        <div className="space-y-0.5">
                          <label
                            htmlFor="setup-sec7-toggle"
                            className="block cursor-pointer text-xs leading-snug font-semibold text-foreground"
                          >
                            HR Sec. 7 authorization for shortened meals (20–59m,
                            forced paid)
                          </label>
                          <p
                            id="setup-sec7-hint"
                            className="text-[11px] leading-relaxed text-muted-foreground"
                          >
                            {isShortenedMealWindow
                              ? "Required for the current 20–59m meal duration. Shortened meals are unconditionally credited as paid working hours."
                              : "Enable when configuring a 20–59m shortened meal under Labor Code IRR Book III Rule I Sec. 7."}
                          </p>
                        </div>
                      </div>

                      {sec7Authorized && (
                        <div className="space-y-1.5 border-t border-border pt-3">
                          <label
                            htmlFor="setup-sec7-reason"
                            className="block text-xs font-semibold text-foreground"
                          >
                            Documented Sec. 7 statutory ground
                          </label>
                          <Select
                            items={SEC7_REASON_ITEMS}
                            value={sec7ExceptionReason}
                            onValueChange={(value) => {
                              if (value) {
                                setSec7ExceptionReason(
                                  value as Sec7SelectableCode
                                );
                              }
                            }}
                          >
                            <SelectTrigger
                              id="setup-sec7-reason"
                              className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {(
                                Object.entries(SEC7_REASON_ITEMS) as [
                                  Sec7SelectableCode,
                                  string,
                                ][]
                              ).map(([code, label]) => (
                                <SelectItem key={code} value={code}>
                                  {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                  </div>

                  <Separator className="bg-border/60" />

                  {/* Short Paid Break Controls */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <Coffee
                          className="size-4 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>Short paid rest break</span>
                      </h3>
                      <Badge
                        variant="secondary"
                        className="gap-1 rounded-md bg-brand-teal-subtle px-2 py-0.5 font-mono text-[11px] font-semibold text-accent-foreground"
                      >
                        <Lock className="size-3" aria-hidden="true" />
                        <span>isPaid = true (5–20m)</span>
                      </Badge>
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="setup-short-break-duration"
                        className="block text-xs font-semibold text-foreground"
                      >
                        Short rest break duration (minutes)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        {[5, 10, 15, 20, 25].map((mins) => (
                          <Button
                            key={mins}
                            type="button"
                            variant={
                              shortBreakDurationMins === mins
                                ? "default"
                                : "outline"
                            }
                            aria-pressed={shortBreakDurationMins === mins}
                            onClick={() => {
                              setShortBreakDurationMins(mins);
                              if (stepError) setStepError(null);
                            }}
                            className={cn(
                              "min-h-11 min-w-14 scroll-mt-24 rounded-lg font-mono text-xs font-semibold",
                              shortBreakDurationMins !== mins &&
                                "border-border-strong bg-card text-foreground"
                            )}
                          >
                            {mins}m
                          </Button>
                        ))}
                        <input
                          id="setup-short-break-duration"
                          type="number"
                          min={1}
                          max={45}
                          value={shortBreakDurationMins}
                          onChange={(event) => {
                            const parsed = Number.parseInt(
                              event.target.value,
                              10
                            );
                            setShortBreakDurationMins(
                              Number.isNaN(parsed) ? 0 : parsed
                            );
                            if (stepError) setStepError(null);
                          }}
                          aria-label="Custom short break duration in minutes"
                          className={cn(
                            INPUT_CLASS,
                            "w-24 font-mono tabular-nums"
                          )}
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Rest periods of 5–20 minutes are locked as compensable
                        working hours (<code>isPaid = true</code>).
                      </p>
                    </div>
                  </div>
                </div>

                {/* Right Column: Live Compliance Readout (aria-live="polite") */}
                <div
                  aria-live="polite"
                  role="status"
                  className="space-y-4 lg:col-span-5"
                >
                  {/* Overall Pass / Block Card */}
                  <div
                    className={cn(
                      "space-y-3 rounded-xl border p-4",
                      allBreakGuardrailsPass
                        ? "border-status-working-border bg-status-working-bg/50"
                        : "border-status-overbreak-border bg-status-overbreak-bg/60"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 text-xs font-semibold",
                          allBreakGuardrailsPass
                            ? "text-status-working-fg"
                            : "text-status-overbreak-fg"
                        )}
                      >
                        {allBreakGuardrailsPass ? (
                          <CheckCircle2
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertTriangle
                            className="size-4 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {allBreakGuardrailsPass
                            ? "Break guardrails passed"
                            : "Policy blocked — action required"}
                        </span>
                      </span>
                      <Badge
                        variant="outline"
                        className="rounded-md bg-card font-mono text-[11px] font-semibold"
                      >
                        Meal {mealValidation.httpStatus} · Break{" "}
                        {shortBreakValidation.httpStatus}
                      </Badge>
                    </div>

                    {/* Meal Evaluation Detail */}
                    <div className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          Meal evaluation
                        </span>
                        <code className="font-mono text-[11px] font-semibold text-primary">
                          {mealValidation.resolvedBreakType ??
                            mealValidation.code}
                        </code>
                      </div>
                      <p className="leading-relaxed text-foreground">
                        {mealValidation.summary}
                      </p>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {mealValidation.statutoryCitation}
                      </p>
                    </div>

                    {/* Short Break Evaluation Detail */}
                    <div className="space-y-1.5 rounded-lg border border-border bg-card p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          Short break evaluation
                        </span>
                        <code className="font-mono text-[11px] font-semibold text-brand-teal">
                          {shortBreakValidation.resolvedBreakType ??
                            shortBreakValidation.code}
                        </code>
                      </div>
                      <p className="leading-relaxed text-foreground">
                        {shortBreakValidation.summary}
                      </p>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {shortBreakValidation.statutoryCitation}
                      </p>
                    </div>
                  </div>

                  {/* Paid / Unpaid Breakdown */}
                  <div className="space-y-3 rounded-xl border border-border bg-card p-4">
                    <h3 className="text-xs font-semibold text-foreground">
                      Paid vs. unpaid shift breakdown
                    </h3>
                    <dl className="divide-y divide-border text-xs">
                      <div className="flex items-baseline justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">
                          Gross shift window
                        </dt>
                        <dd className="font-mono font-semibold text-foreground tabular-nums">
                          {shiftDurationMins}m (
                          {formatDurationHoursMinutes(shiftDurationMins)})
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">Meal period</dt>
                        <dd className="font-mono font-semibold text-foreground tabular-nums">
                          {mealValidation.allowed
                            ? `${mealDurationMins}m · ${mealValidation.isPaid ? "Paid" : "Unpaid"}`
                            : "Blocked"}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 py-2">
                        <dt className="text-muted-foreground">
                          Short rest break
                        </dt>
                        <dd className="font-mono font-semibold text-status-working-fg tabular-nums">
                          {shortBreakValidation.allowed
                            ? `${shortBreakDurationMins}m · Paid (locked)`
                            : "Blocked"}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 pt-2">
                        <dt className="font-semibold text-foreground">
                          Net compensable work
                        </dt>
                        <dd className="font-mono font-semibold text-primary tabular-nums">
                          {netCompensableMins}m (
                          {formatDurationHoursMinutes(netCompensableMins)})
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* Night Shift Differential (NSD) Live Card */}
                  <div className="space-y-3 rounded-xl border border-border bg-primary-subtle/35 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Moon
                          className="size-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>Night Shift Differential (10 PM–6 AM)</span>
                      </h3>
                      <Badge
                        variant="secondary"
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                          nsdSummary.qualifiesForNsdPremium
                            ? "border-primary/30 bg-card text-primary"
                            : "border-border bg-card text-muted-foreground"
                        )}
                      >
                        {nsdSummary.qualifiesForNsdPremium
                          ? "Art. 86 NSD Eligible"
                          : "No NSD Overlap"}
                      </Badge>
                    </div>

                    <dl className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="rounded-lg border border-border bg-card p-2.5">
                        <dt className="text-[11px] text-muted-foreground">
                          Gross 22:00–06:00
                        </dt>
                        <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                          {nsdSummary.grossNsdOverlapMins}m
                        </dd>
                      </div>
                      <div className="rounded-lg border border-border bg-card p-2.5">
                        <dt className="text-[11px] text-muted-foreground">
                          Net payable NSD
                        </dt>
                        <dd className="mt-0.5 font-mono text-sm font-semibold text-primary tabular-nums">
                          {nsdSummary.netPayableNsdMins}m
                        </dd>
                      </div>
                    </dl>

                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Window{" "}
                      <code className="font-mono font-semibold text-foreground">
                        {nsdSummary.shiftWindowLocal}
                      </code>{" "}
                      in{" "}
                      <code className="font-mono font-semibold text-foreground">
                        {nsdSummary.ianaTimezone}
                      </code>
                      . Unpaid 60m+ meals overlapping 22:00–06:00 are deducted
                      automatically; paid Sec. 7 shortened meals remain
                      NSD-compensable.
                    </p>
                  </div>
                </div>
              </div>

              {/* Pre-Unchecked Owner Compliance & Privacy Attestation */}
              <div
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-xl border p-4 transition-colors",
                  !ownerAttestationChecked && stepError
                    ? "border-destructive bg-status-overbreak-bg/40"
                    : "border-border bg-background"
                )}
              >
                <Checkbox
                  id="setup-owner-attestation"
                  checked={ownerAttestationChecked}
                  onCheckedChange={(checked) => {
                    setOwnerAttestationChecked(checked === true);
                    if (stepError) setStepError(null);
                  }}
                  aria-describedby="setup-owner-attestation-note"
                  className="mt-0.5 size-5 scroll-mt-24 rounded-[5px]"
                />
                <div className="space-y-1">
                  <label
                    htmlFor="setup-owner-attestation"
                    className="block cursor-pointer text-sm leading-snug font-medium text-foreground"
                  >
                    I confirm these statutory break guardrails and accept owner
                    accountability for Labor Code Art. 85/86 compliance and RA
                    10173 data privacy protections.
                  </label>
                  <p
                    id="setup-owner-attestation-note"
                    className="text-xs leading-relaxed text-muted-foreground"
                  >
                    Affirmative confirmation required before initializing your
                    organization workspace.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Step Validation Error Banner */}
          <div aria-live="polite" role="status">
            {stepError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs leading-relaxed font-medium text-status-overbreak-fg"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{stepError}</span>
              </div>
            )}
          </div>
        </CardContent>

        <CardFooter className="flex flex-col-reverse gap-3 bg-muted/40 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {currentStep > 1 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  handleGoToStep((currentStep - 1) as WizardStep)
                }
                className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-sm font-medium text-foreground sm:w-auto"
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
                <span>Previous Step</span>
              </Button>
            ) : (
              <Link
                href="/mfa-verify"
                className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                <span>Back to two-factor verification</span>
              </Link>
            )}
          </div>

          <Button
            type="button"
            onClick={handleNextStep}
            className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-5 text-sm font-semibold sm:w-auto"
          >
            {currentStep < 4 ? (
              <>
                <span>
                  Continue to {WIZARD_STEPS[currentStep].shortTitle}
                </span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" aria-hidden="true" />
                <span>Complete Organization Setup</span>
              </>
            )}
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
