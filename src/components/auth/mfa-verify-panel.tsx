"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Fingerprint,
  KeyRound,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  extractManualSecretFromTotpUri,
  fetchSessionContext,
  useAuthFlow,
} from "@/components/auth/auth-flow-provider";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { TotpQrPreview } from "@/components/auth/totp-qr-preview";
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
import { Separator } from "@/components/ui/separator";
import { authClient } from "@/lib/auth-client";
import {
  SESSION_GOVERNANCE_POLICY,
  type AuthFlowMode,
} from "@/lib/fixtures/auth";
import { cn } from "@/lib/utils";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const SIX_DIGIT_PATTERN = /^\d{6}$/;

function sanitizeOtpInput(value: string): string {
  return value.replace(/\D/g, "").slice(0, 6);
}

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

function resolveHomeDestinationLabel(homeRoute: string): string {
  if (homeRoute === "/setup") return "Continue to Organization Setup";
  if (homeRoute === "/dashboard") return "Continue to Owner Overview";
  if (homeRoute === "/vault") return "Continue to HR 201 Vault";
  if (homeRoute === "/team") return "Continue to Team Floor";
  if (homeRoute === "/me") return "Continue to My Workspace";
  if (homeRoute === "/preboarding") return "Continue to Pre-Boarding Portal";
  if (homeRoute === "/superadmin") return "Continue to Platform Control Plane";
  return "Continue to Workspace";
}

export function MfaVerifyPanel() {
  const router = useRouter();
  const {
    flowMode,
    pendingAccount,
    mfaMethod,
    totpEnrollment,
    sessionContext,
    verifiedFactor,
    setTotpEnrollment,
    selectFlowMode,
    setMfaMethod,
    completeLiveVerification,
    refreshSessionContext,
    clearVerifiedStateForRechallenge,
    resetAuthFlow,
  } = useAuthFlow();

  const [hydrating, setHydrating] = React.useState(true);
  const [coldFallbackMode, setColdFallbackMode] =
    React.useState<AuthFlowMode>("VERIFY_RETURNING");

  // Re-initialize enrollment after a browser refresh (requires password confirmation)
  const [enablePassword, setEnablePassword] = React.useState("");
  const [enableError, setEnableError] = React.useState<string | null>(null);
  const [isEnablingTotp, setIsEnablingTotp] = React.useState(false);

  // Enrollment TOTP form state
  const [enrollTotpCode, setEnrollTotpCode] = React.useState("");
  const [enrollTotpError, setEnrollTotpError] = React.useState<string | null>(
    null
  );
  // NPC Advisory 2025-02: pre-unchecked acknowledgment checkbox
  const [backupCodesConfirmed, setBackupCodesConfirmed] = React.useState(false);

  // Returning challenge TOTP & Backup Code state
  const [verifyTotpInput, setVerifyTotpInput] = React.useState("");
  const [verifyTotpError, setVerifyTotpError] = React.useState<string | null>(
    null
  );
  const [useBackupCode, setUseBackupCode] = React.useState(false);
  const [backupCodeInput, setBackupCodeInput] = React.useState("");

  // Step-up re-verify mode (live POST /api/auth/totp-reverify)
  const [isStepUpChallenge, setIsStepUpChallenge] = React.useState(false);

  // Busy & clipboard states
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState(false);
  const [copiedBackupCodes, setCopiedBackupCodes] = React.useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState("");

  const copyKeyTimerRef = React.useRef<number | null>(null);
  const copyBackupTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    let active = true;
    void refreshSessionContext().then((ctx) => {
      if (!active) return;
      if (ctx) {
        if (ctx.session.isAal2) {
          completeLiveVerification(ctx, verifiedFactor ?? "TOTP");
        } else if (!ctx.user.twoFactorEnabled) {
          setColdFallbackMode("ENROLL_OWNER");
        } else {
          setColdFallbackMode("VERIFY_RETURNING");
        }
      }
      setHydrating(false);
    });

    return () => {
      active = false;
      if (copyKeyTimerRef.current !== null) {
        window.clearTimeout(copyKeyTimerRef.current);
      }
      if (copyBackupTimerRef.current !== null) {
        window.clearTimeout(copyBackupTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeMode: AuthFlowMode = flowMode ?? coldFallbackMode;
  const displayEmail =
    pendingAccount?.email ?? sessionContext?.user.email ?? "your account";
  const displayOrg =
    pendingAccount?.orgName ??
    sessionContext?.organization?.name ??
    "Loombrace Workspace";
  const displayRole =
    pendingAccount?.roleLabel ??
    sessionContext?.role.groupCode ??
    "AAL2 Account";

  const handleCopyManualKey = async () => {
    if (!totpEnrollment?.manualSecret) return;
    const copied = await copyTextSafely(totpEnrollment.manualSecret);
    setCopiedKey(true);
    setLiveAnnouncement(
      copied
        ? "Manual authenticator setup key copied to clipboard."
        : "Manual authenticator setup key ready to copy."
    );
    if (copyKeyTimerRef.current !== null) {
      window.clearTimeout(copyKeyTimerRef.current);
    }
    copyKeyTimerRef.current = window.setTimeout(() => setCopiedKey(false), 2500);
  };

  const handleCopyBackupCodes = async () => {
    if (!totpEnrollment || totpEnrollment.backupCodes.length === 0) return;
    const copied = await copyTextSafely(totpEnrollment.backupCodes.join("\n"));
    setCopiedBackupCodes(true);
    setLiveAnnouncement(
      copied
        ? "All backup recovery codes copied to clipboard."
        : "Backup recovery codes ready to save."
    );
    if (copyBackupTimerRef.current !== null) {
      window.clearTimeout(copyBackupTimerRef.current);
    }
    copyBackupTimerRef.current = window.setTimeout(
      () => setCopiedBackupCodes(false),
      2500
    );
  };

  const handleGenerateTotpEnrollment = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (isEnablingTotp) return;
    if (!enablePassword) {
      setEnableError(
        "Confirm your current password to generate a TOTP setup key."
      );
      return;
    }

    setEnableError(null);
    setIsEnablingTotp(true);
    try {
      const result = await authClient.twoFactor.enable({
        password: enablePassword,
        issuer: "Loombrace",
      });
      setEnablePassword("");

      if (result.error) {
        const message =
          result.error.message ||
          "Unable to start two-factor enrollment. Verify your password and try again.";
        setEnableError(message);
        setLiveAnnouncement(message);
        return;
      }

      if (
        result.data &&
        "totpURI" in result.data &&
        typeof result.data.totpURI === "string"
      ) {
        const totpUri = result.data.totpURI;
        const backupCodes = Array.isArray(result.data.backupCodes)
          ? result.data.backupCodes
          : [];
        setTotpEnrollment({
          totpUri,
          manualSecret: extractManualSecretFromTotpUri(totpUri),
          backupCodes,
        });
        setLiveAnnouncement(
          "Authenticator setup key and backup recovery codes generated."
        );
      }
    } catch {
      setEnableError(
        "Unable to contact the authentication server. Please try again."
      );
    } finally {
      setIsEnablingTotp(false);
    }
  };

  const handleEnrollTotpSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (isSubmitting) return;

    if (!backupCodesConfirmed) {
      setEnrollTotpError(
        "Confirm that you have saved your backup recovery codes before completing enrollment."
      );
      return;
    }

    if (!SIX_DIGIT_PATTERN.test(enrollTotpCode)) {
      setEnrollTotpError(
        "Enter the 6-digit numeric code from your authenticator app."
      );
      return;
    }

    setEnrollTotpError(null);
    setIsSubmitting(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({
        code: enrollTotpCode,
      });

      if (result.error) {
        const isReplay =
          result.error.status === 409 ||
          result.error.code === "409_TOTP_CODE_ALREADY_USED";
        const message = isReplay
          ? "This 30-second authenticator code has already been used. Wait for the next code and try again."
          : result.error.message ||
            "Invalid authenticator code. Check your authenticator app and try again.";
        setEnrollTotpError(message);
        setLiveAnnouncement(message);
        return;
      }

      const freshContext = await fetchSessionContext();
      setEnrollTotpCode("");
      if (freshContext) {
        completeLiveVerification(freshContext, "TOTP");
        setLiveAnnouncement(
          `Two-factor enrollment verified at AAL2. Ready to continue to ${freshContext.homeRoute}.`
        );
        router.refresh();
      } else {
        setEnrollTotpError(
          "Two-factor enrollment succeeded, but session verification could not be loaded. Please sign in again."
        );
      }
    } catch {
      setEnrollTotpError(
        "Unable to verify authenticator code. Check your connection and try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReturningTotpSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (isSubmitting) return;

    setVerifyTotpError(null);

    if (useBackupCode) {
      const cleanedBackup = backupCodeInput.trim();
      if (cleanedBackup.length < 6) {
        setVerifyTotpError("Enter one of your unused backup recovery codes.");
        return;
      }

      setIsSubmitting(true);
      try {
        const result = await authClient.twoFactor.verifyBackupCode({
          code: cleanedBackup,
        });
        if (result.error) {
          const message =
            result.error.message ||
            "Invalid or already-used backup recovery code.";
          setVerifyTotpError(message);
          setLiveAnnouncement(message);
          return;
        }

        const freshContext = await fetchSessionContext();
        setBackupCodeInput("");
        if (freshContext) {
          completeLiveVerification(freshContext, "TOTP");
          setIsStepUpChallenge(false);
          setLiveAnnouncement(
            `Backup recovery code accepted. Navigating to ${freshContext.homeRoute}.`
          );
          router.push(freshContext.homeRoute);
          router.refresh();
        }
      } catch {
        setVerifyTotpError(
          "Unable to verify backup code. Check your connection and try again."
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!SIX_DIGIT_PATTERN.test(verifyTotpInput)) {
      setVerifyTotpError(
        "Enter the 6-digit numeric code from your authenticator app."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      if (isStepUpChallenge) {
        const response = await fetch("/api/auth/totp-reverify", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: verifyTotpInput }),
        });
        const data = (await response.json()) as {
          ok?: boolean;
          code?: string;
          message?: string;
        };

        if (!response.ok || !data.ok) {
          const message =
            data.message ||
            (response.status === 409
              ? "This 30-second authenticator code has already been used. Wait for the next code and try again."
              : "Invalid authenticator code. Please try again.");
          setVerifyTotpError(message);
          setLiveAnnouncement(message);
          return;
        }

        const freshContext = await fetchSessionContext();
        setVerifyTotpInput("");
        setIsStepUpChallenge(false);
        if (freshContext) {
          completeLiveVerification(freshContext, "TOTP");
          setLiveAnnouncement(
            "Step-up AAL2 re-verification succeeded. Single-use TOTP replay guard updated."
          );
        }
        return;
      }

      const result = await authClient.twoFactor.verifyTotp({
        code: verifyTotpInput,
      });

      if (result.error) {
        const isReplay =
          result.error.status === 409 ||
          result.error.code === "409_TOTP_CODE_ALREADY_USED";
        const message = isReplay
          ? "This 30-second authenticator code has already been used. Wait for the next code and try again."
          : result.error.status === 429
            ? "Too many failed attempts. Wait before trying another code."
            : result.error.message ||
              "Invalid authenticator code. Please check your device clock and try again.";
        setVerifyTotpError(message);
        setLiveAnnouncement(message);
        return;
      }

      const freshContext = await fetchSessionContext();
      setVerifyTotpInput("");
      if (freshContext) {
        completeLiveVerification(freshContext, "TOTP");
        setLiveAnnouncement(
          `AAL2 verification complete for ${freshContext.user.name}. Ready for ${freshContext.homeRoute}.`
        );
        router.refresh();
      } else {
        setVerifyTotpError(
          "Verification succeeded, but your active membership context could not be loaded. Please sign in again."
        );
      }
    } catch {
      setVerifyTotpError(
        "Unable to verify authenticator code. Check your connection and try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasskeyAction = async (mode: AuthFlowMode) => {
    if (isSubmitting) return;
    setEnrollTotpError(null);
    setVerifyTotpError(null);
    setIsSubmitting(true);

    try {
      if (mode === "ENROLL_OWNER") {
        const result = await authClient.passkey.addPasskey({
          name: "Loombrace Device Passkey",
        });
        if (result.error) {
          const message =
            result.error.message ||
            "Device Passkey registration was cancelled or is unavailable on this browser.";
          setEnrollTotpError(message);
          setLiveAnnouncement(message);
          return;
        }
      } else {
        const result = await authClient.signIn.passkey();
        if (result.error) {
          const message =
            result.error.message ||
            "Passkey verification was cancelled or no enrolled passkey matched.";
          setVerifyTotpError(message);
          setLiveAnnouncement(message);
          return;
        }
      }

      const freshContext = await fetchSessionContext();
      if (freshContext) {
        completeLiveVerification(freshContext, "PASSKEY");
        setIsStepUpChallenge(false);
        setLiveAnnouncement(
          `Passkey verified at AAL2. Ready to continue to ${freshContext.homeRoute}.`
        );
        router.refresh();
      }
    } catch {
      const message =
        "WebAuthn Passkey ceremony could not complete in this browser.";
      if (mode === "ENROLL_OWNER") {
        setEnrollTotpError(message);
      } else {
        setVerifyTotpError(message);
      }
      setLiveAnnouncement(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRechallenge = () => {
    setVerifyTotpInput("");
    setVerifyTotpError(null);
    setUseBackupCode(false);
    setIsStepUpChallenge(true);
    clearVerifiedStateForRechallenge();
    setLiveAnnouncement(
      "Step-up AAL2 challenge opened. Reusing the previous 30-second code will be blocked."
    );
  };

  // Verified AAL2 Handoff State
  if (!isStepUpChallenge && sessionContext && sessionContext.session.isAal2) {
    const destination = sessionContext.homeRoute;
    const factorLabel =
      verifiedFactor === "PASSKEY"
        ? "Passkey (WebAuthn · Phishing-Resistant)"
        : "Authenticator App (TOTP · Single-Use 30s Guard)";

    return (
      <div className="w-full max-w-xl">
        <Card className="border border-status-working-border bg-card [--card-spacing:--spacing(6)]">
          <CardHeader className="space-y-3 border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-1 text-xs font-semibold text-status-working-fg"
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>{sessionContext.session.aalLevel} Verified · Session Ready</span>
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">
                {sessionContext.role.groupCode}
              </span>
            </div>

            <div className="space-y-1.5">
              <CardTitle>
                <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                  Identity verified at {sessionContext.session.aalLevel}
                </h1>
              </CardTitle>
              <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                Your session is authenticated under strict two-factor governance
                and authorized for your role home route.
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-5 pt-2">
            <div className="sr-only" aria-live="polite" role="status">
              {liveAnnouncement}
            </div>

            <dl className="divide-y divide-border rounded-xl border border-border bg-surface-subtle/50 px-4 py-1 text-sm">
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Account
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  {sessionContext.user.name}{" "}
                  <span className="font-mono text-xs text-muted-foreground">
                    ({sessionContext.user.email})
                  </span>
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Organization
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  {sessionContext.organization?.name ??
                    (sessionContext.role.kind === "PLATFORM_SUPERADMIN"
                      ? "Platform Control Plane (Zero-PII Isolated)"
                      : "Pending Setup")}
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Authenticated role
                </dt>
                <dd className="flex items-center gap-1.5 sm:justify-end">
                  <Badge
                    variant="secondary"
                    className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-xs font-semibold text-primary"
                  >
                    {sessionContext.role.groupCode}
                  </Badge>
                  {sessionContext.role.isDpo && (
                    <Badge
                      variant="outline"
                      className="rounded-md font-mono text-[11px]"
                    >
                      DPO
                    </Badge>
                  )}
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  AAL2 factor used
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  {factorLabel}
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Session timeout policy
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  24-hour maximum · {sessionContext.session.idleTimeoutMins}
                  -minute idle timeout
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Authorized home route
                </dt>
                <dd className="flex items-center gap-2 sm:justify-end">
                  <code className="rounded-md bg-brand-teal-subtle px-2 py-0.5 font-mono text-xs font-semibold text-accent-foreground">
                    {destination}
                  </code>
                </dd>
              </div>
            </dl>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Link
                href={destination}
                className={cn(
                  buttonVariants({ variant: "default" }),
                  "min-h-11 min-w-11 flex-1 scroll-mt-24 justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
                )}
              >
                <span>{resolveHomeDestinationLabel(destination)}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>

              <Button
                type="button"
                variant="outline"
                onClick={handleRechallenge}
                className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-sm font-medium text-foreground"
              >
                <ShieldCheck
                  className="size-4 text-brand-teal"
                  aria-hidden="true"
                />
                <span>Test AAL2 Re-Verify</span>
              </Button>
            </div>
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-2 bg-muted/40">
            <SignOutButton
              label="Sign Out"
              variant="ghost"
              onBeforeSignOut={resetAuthFlow}
              className="px-3 text-muted-foreground hover:text-foreground"
            />

            <Link
              href="/sandbox"
              className="inline-flex min-h-11 items-center text-xs font-medium text-brand-teal underline-offset-4 hover:underline"
            >
              Interactive Sandbox
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="w-full max-w-xl space-y-4">
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-3 border-b border-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>
                {activeMode === "ENROLL_OWNER"
                  ? "Mandatory AAL2 Enrollment"
                  : isStepUpChallenge
                    ? "Step-Up AAL2 Re-Verification"
                    : "Returning AAL2 Challenge"}
              </span>
            </Badge>

            <Badge
              variant="outline"
              className="rounded-md border-border-strong font-mono text-[11px] font-semibold text-foreground"
            >
              {displayRole}
            </Badge>
          </div>

          <div className="space-y-1.5">
            <CardTitle>
              <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                {activeMode === "ENROLL_OWNER"
                  ? "Set up two-factor protection"
                  : "Complete two-factor verification"}
              </h1>
            </CardTitle>
            <CardDescription className="text-sm leading-relaxed text-muted-foreground">
              {activeMode === "ENROLL_OWNER"
                ? `Protect ${displayOrg} by enrolling an authenticator app or Passkey for ${displayEmail}.`
                : `Verify ${displayEmail} with a single-use 6-digit authenticator code, backup code, or enrolled Passkey.`}
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 pt-2">
          <div className="sr-only" aria-live="polite" role="status">
            {liveAnnouncement}
          </div>

          {hydrating && !pendingAccount ? (
            <div
              aria-busy="true"
              className="rounded-xl border border-border bg-surface-subtle/50 p-5 text-center text-sm text-muted-foreground"
            >
              Checking active verification status...
            </div>
          ) : activeMode === "ENROLL_OWNER" ? (
            /* ============================================================== */
            /* MODE A: LIVE FIRST-TIME AAL2 ENROLLMENT                        */
            /* ============================================================== */
            <div className="space-y-6">
              <fieldset className="space-y-2.5">
                <legend className="text-sm font-semibold text-foreground">
                  Choose your AAL2 method
                </legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setMfaMethod("TOTP");
                      setEnrollTotpError(null);
                    }}
                    aria-pressed={mfaMethod === "TOTP"}
                    className={cn(
                      "min-h-14 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-start gap-1 rounded-xl p-3.5 text-left whitespace-normal transition-colors",
                      mfaMethod === "TOTP"
                        ? "border-primary bg-primary-subtle/60 text-foreground ring-1 ring-primary"
                        : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                      <span className="flex items-center gap-2">
                        <Smartphone
                          className="size-4 text-primary"
                          aria-hidden="true"
                        />
                        <span>Authenticator App (TOTP)</span>
                      </span>
                      {mfaMethod === "TOTP" && (
                        <CheckCircle2
                          className="size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      30-second rotating 6-digit codes plus single-use backup
                      recovery codes.
                    </span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setMfaMethod("PASSKEY");
                      setEnrollTotpError(null);
                    }}
                    aria-pressed={mfaMethod === "PASSKEY"}
                    className={cn(
                      "min-h-14 min-w-11 h-auto scroll-mt-24 flex-col items-start justify-start gap-1 rounded-xl p-3.5 text-left whitespace-normal transition-colors",
                      mfaMethod === "PASSKEY"
                        ? "border-brand-teal bg-brand-teal-subtle/70 text-foreground ring-1 ring-brand-teal"
                        : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                      <span className="flex items-center gap-2">
                        <Fingerprint
                          className="size-4 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>Passkey (WebAuthn)</span>
                      </span>
                      {mfaMethod === "PASSKEY" && (
                        <CheckCircle2
                          className="size-4 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      Phishing-resistant device biometrics or hardware security
                      key.
                    </span>
                  </Button>
                </div>
              </fieldset>

              {mfaMethod === "TOTP" ? (
                !totpEnrollment ? (
                  <form
                    onSubmit={handleGenerateTotpEnrollment}
                    noValidate
                    className="space-y-4 rounded-xl border border-border bg-surface-subtle/50 p-4"
                  >
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-foreground">
                        Confirm password to generate authenticator key
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Enter your account password to create a fresh encrypted
                        TOTP secret and single-use backup recovery codes.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="enable-totp-password"
                        className="block text-xs font-medium text-foreground"
                      >
                        Account password
                      </label>
                      <input
                        id="enable-totp-password"
                        name="enableTotpPassword"
                        type="password"
                        autoComplete="current-password"
                        required
                        disabled={isEnablingTotp}
                        value={enablePassword}
                        onChange={(event) => {
                          setEnablePassword(event.target.value);
                          setEnableError(null);
                        }}
                        placeholder="Confirm your password"
                        aria-invalid={Boolean(enableError)}
                        className={INPUT_CLASS}
                      />
                    </div>

                    {enableError && (
                      <div
                        role="alert"
                        aria-live="polite"
                        className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                      >
                        <AlertTriangle
                          className="mt-0.5 size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{enableError}</span>
                      </div>
                    )}

                    <Button
                      type="submit"
                      disabled={isEnablingTotp}
                      aria-busy={isEnablingTotp}
                      className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                    >
                      <KeyRound className="size-4" aria-hidden="true" />
                      <span>
                        {isEnablingTotp
                          ? "Generating Setup Key..."
                          : "Generate Authenticator Key"}
                      </span>
                    </Button>
                  </form>
                ) : (
                  <form
                    onSubmit={handleEnrollTotpSubmit}
                    noValidate
                    className="space-y-6"
                  >
                    {/* Step 1: Inline SVG Preview + Live Manual Setup Key */}
                    <div className="space-y-4 rounded-xl border border-border bg-surface-subtle/50 p-4">
                      <div className="space-y-1">
                        <h2 className="text-sm font-semibold text-foreground">
                          1. Add setup key to your authenticator app
                        </h2>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Open Google Authenticator, 1Password, Microsoft
                          Authenticator, or Authy and enter this Base32 setup
                          key or URI.
                        </p>
                      </div>

                      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                        <TotpQrPreview accountLabel={displayEmail} />

                        <div className="w-full min-w-0 flex-1 space-y-3">
                          <div className="space-y-1">
                            <span className="block text-xs font-medium text-muted-foreground">
                              Manual Base32 setup key
                            </span>
                            <div className="flex items-center gap-2">
                              <code className="flex-1 truncate rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-xs font-semibold tracking-wider text-foreground">
                                {totpEnrollment.manualSecret}
                              </code>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={handleCopyManualKey}
                                aria-label="Copy manual setup key"
                                className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                              >
                                {copiedKey ? (
                                  <>
                                    <Check
                                      className="size-4 text-status-working-fg"
                                      aria-hidden="true"
                                    />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy
                                      className="size-4"
                                      aria-hidden="true"
                                    />
                                    <span>Copy</span>
                                  </>
                                )}
                              </Button>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <span className="block text-xs font-medium text-muted-foreground">
                              Authenticator URI
                            </span>
                            <code className="block break-all rounded-lg border border-border bg-card px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                              {totpEnrollment.totpUri}
                            </code>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Step 2: 6-Digit Verification Input */}
                    <div className="space-y-2">
                      <label
                        htmlFor="enroll-totp-code"
                        className="block text-sm font-semibold text-foreground"
                      >
                        2. Enter 6-digit verification code
                      </label>
                      <input
                        id="enroll-totp-code"
                        name="enrollTotpCode"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        disabled={isSubmitting}
                        value={enrollTotpCode}
                        onChange={(event) => {
                          setEnrollTotpCode(
                            sanitizeOtpInput(event.target.value)
                          );
                          if (enrollTotpError) {
                            setEnrollTotpError(null);
                          }
                        }}
                        placeholder="000000"
                        aria-invalid={Boolean(enrollTotpError)}
                        aria-describedby={
                          enrollTotpError
                            ? "enroll-totp-error enroll-totp-hint"
                            : "enroll-totp-hint"
                        }
                        className={cn(
                          INPUT_CLASS,
                          "font-mono text-base tracking-[0.35em]"
                        )}
                      />
                      <p
                        id="enroll-totp-hint"
                        className="text-xs text-muted-foreground"
                      >
                        Enter the current 6-digit code shown in your
                        authenticator app (paste is supported).
                      </p>

                      <div aria-live="polite" role="status">
                        {enrollTotpError && (
                          <div
                            id="enroll-totp-error"
                            className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                          >
                            <AlertTriangle
                              className="mt-0.5 size-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{enrollTotpError}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Step 3: Live Backup Recovery Codes + Pre-Unchecked Acknowledgment */}
                    <div className="space-y-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                            <KeyRound
                              className="size-4 text-primary"
                              aria-hidden="true"
                            />
                            <span>3. Save your backup recovery codes</span>
                          </h2>
                          <p className="text-xs text-muted-foreground">
                            Each code works once if you lose access to your
                            authenticator device.
                          </p>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleCopyBackupCodes}
                          className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                        >
                          {copiedBackupCodes ? (
                            <>
                              <Check
                                className="size-4 text-status-working-fg"
                                aria-hidden="true"
                              />
                              <span>Copied all</span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-4" aria-hidden="true" />
                              <span>Copy codes</span>
                            </>
                          )}
                        </Button>
                      </div>

                      <ul
                        aria-label="Backup recovery codes"
                        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                      >
                        {totpEnrollment.backupCodes.map((code) => (
                          <li
                            key={code}
                            className="rounded-lg border border-border bg-card px-3 py-2 text-center font-mono text-xs font-semibold tracking-wider text-foreground"
                          >
                            {code}
                          </li>
                        ))}
                      </ul>

                      <div className="flex min-h-11 items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                        <Checkbox
                          id="backup-codes-confirm"
                          checked={backupCodesConfirmed}
                          disabled={isSubmitting}
                          onCheckedChange={(checked) => {
                            setBackupCodesConfirmed(checked === true);
                            if (enrollTotpError) {
                              setEnrollTotpError(null);
                            }
                          }}
                          aria-describedby="backup-codes-confirm-hint"
                          className="mt-0.5 size-5 scroll-mt-24 rounded-[5px]"
                        />
                        <div className="space-y-0.5">
                          <label
                            htmlFor="backup-codes-confirm"
                            className="block cursor-pointer text-sm leading-snug font-medium text-foreground"
                          >
                            I have saved these backup recovery codes in a secure
                            location.
                          </label>
                          <p
                            id="backup-codes-confirm-hint"
                            className="text-xs text-muted-foreground"
                          >
                            Required before completing two-factor enrollment.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Button
                        type="submit"
                        disabled={!backupCodesConfirmed || isSubmitting}
                        aria-busy={isSubmitting}
                        aria-describedby={
                          !backupCodesConfirmed
                            ? "enroll-disabled-hint"
                            : undefined
                        }
                        className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                      >
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        <span>
                          {isSubmitting
                            ? "Verifying Enrollment..."
                            : "Complete Two-Factor Enrollment"}
                        </span>
                      </Button>
                      {!backupCodesConfirmed && (
                        <p
                          id="enroll-disabled-hint"
                          className="text-center text-xs text-muted-foreground"
                        >
                          Check the backup recovery code acknowledgment above to
                          enable submission.
                        </p>
                      )}
                    </div>
                  </form>
                )
              ) : (
                /* Passkey Enrollment Path */
                <div className="space-y-4 rounded-xl border border-border bg-surface-subtle/50 p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-teal-subtle text-brand-teal">
                      <Fingerprint className="size-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-foreground">
                        Register a synced platform Passkey
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Uses WebAuthn with your device biometrics or PIN to bind
                        a phishing-resistant credential directly to{" "}
                        <span className="font-mono text-foreground">
                          {displayEmail}
                        </span>
                        .
                      </p>
                    </div>
                  </div>

                  {enrollTotpError && (
                    <div
                      role="alert"
                      aria-live="polite"
                      className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{enrollTotpError}</span>
                    </div>
                  )}

                  <Button
                    type="button"
                    disabled={isSubmitting}
                    aria-busy={isSubmitting}
                    onClick={() => handlePasskeyAction("ENROLL_OWNER")}
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                  >
                    <Fingerprint className="size-4" aria-hidden="true" />
                    <span>
                      {isSubmitting
                        ? "Registering Device Passkey..."
                        : "Register Device Passkey & Verify AAL2"}
                    </span>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            /* ============================================================== */
            /* MODE B: LIVE RETURNING / STEP-UP AAL2 CHALLENGE                */
            /* ============================================================== */
            <div className="space-y-6">
              <form
                onSubmit={handleReturningTotpSubmit}
                noValidate
                className="space-y-4"
              >
                {!useBackupCode ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="verify-totp-code"
                        className="block text-sm font-semibold text-foreground"
                      >
                        6-digit authenticator code
                      </label>
                      {!isStepUpChallenge && (
                        <Button
                          type="button"
                          variant="link"
                          onClick={() => {
                            setUseBackupCode(true);
                            setVerifyTotpError(null);
                          }}
                          className="min-h-11 min-w-11 scroll-mt-24 px-1.5 text-xs font-semibold text-primary"
                        >
                          Use backup code
                        </Button>
                      )}
                    </div>
                    <input
                      id="verify-totp-code"
                      name="verifyTotpCode"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      disabled={isSubmitting}
                      value={verifyTotpInput}
                      onChange={(event) => {
                        setVerifyTotpInput(
                          sanitizeOtpInput(event.target.value)
                        );
                        if (verifyTotpError) {
                          setVerifyTotpError(null);
                        }
                      }}
                      placeholder="000000"
                      aria-invalid={Boolean(verifyTotpError)}
                      aria-describedby={
                        verifyTotpError
                          ? "verify-totp-error verify-totp-hint"
                          : "verify-totp-hint"
                      }
                      className={cn(
                        INPUT_CLASS,
                        "font-mono text-base tracking-[0.35em]"
                      )}
                    />
                    <p
                      id="verify-totp-hint"
                      className="text-xs leading-relaxed text-muted-foreground"
                    >
                      Each 30-second authenticator code is strictly single-use
                      and validated on the server against replay attacks.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="verify-backup-code"
                        className="block text-sm font-semibold text-foreground"
                      >
                        Single-use backup recovery code
                      </label>
                      <Button
                        type="button"
                        variant="link"
                        onClick={() => {
                          setUseBackupCode(false);
                          setVerifyTotpError(null);
                        }}
                        className="min-h-11 min-w-11 scroll-mt-24 px-1.5 text-xs font-semibold text-primary"
                      >
                        Use authenticator code
                      </Button>
                    </div>
                    <input
                      id="verify-backup-code"
                      name="verifyBackupCode"
                      type="text"
                      autoComplete="one-time-code"
                      disabled={isSubmitting}
                      value={backupCodeInput}
                      onChange={(event) => {
                        setBackupCodeInput(event.target.value);
                        if (verifyTotpError) {
                          setVerifyTotpError(null);
                        }
                      }}
                      placeholder="e.g., DEV01-AAA01"
                      aria-invalid={Boolean(verifyTotpError)}
                      aria-describedby={
                        verifyTotpError ? "verify-totp-error" : undefined
                      }
                      className={cn(INPUT_CLASS, "font-mono text-sm")}
                    />
                  </div>
                )}

                <div aria-live="polite" role="status">
                  {verifyTotpError && (
                    <div
                      id="verify-totp-error"
                      className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs leading-relaxed font-medium text-status-overbreak-fg"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{verifyTotpError}</span>
                    </div>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                  className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                >
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>
                    {isSubmitting
                      ? "Verifying..."
                      : useBackupCode
                        ? "Verify Backup Code"
                        : "Verify 6-Digit Code"}
                  </span>
                </Button>
              </form>

              {!isStepUpChallenge && (
                <>
                  <div className="relative flex items-center gap-3">
                    <Separator className="flex-1 bg-border/80" />
                    <span className="text-xs font-medium text-muted-foreground">
                      or verify with enrolled Passkey
                    </span>
                    <Separator className="flex-1 bg-border/80" />
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                    aria-busy={isSubmitting}
                    onClick={() => handlePasskeyAction("VERIFY_RETURNING")}
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted/60"
                  >
                    <Fingerprint
                      className="size-4 text-brand-teal"
                      aria-hidden="true"
                    />
                    <span>Verify with Passkey</span>
                  </Button>
                </>
              )}

              {isStepUpChallenge && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setIsStepUpChallenge(false);
                    setVerifyTotpError(null);
                  }}
                  className="min-h-11 min-w-11 w-full scroll-mt-24 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  Return to verified session summary
                </Button>
              )}
            </div>
          )}

          {/* Crisp Session-Governance Notice */}
          <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Clock
              className="size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p>
              <strong className="font-semibold text-foreground">
                Session governance:
              </strong>{" "}
              {SESSION_GOVERNANCE_POLICY.ses_policy_label}
            </p>
          </div>
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 text-xs">
          <div className="flex items-center gap-3">
            <Link
              href={activeMode === "ENROLL_OWNER" ? "/signup" : "/login"}
              className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
            >
              {activeMode === "ENROLL_OWNER"
                ? "Back to owner sign-up"
                : "Back to sign-in"}
            </Link>

            {sessionContext && (
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  selectFlowMode(
                    activeMode === "ENROLL_OWNER"
                      ? "VERIFY_RETURNING"
                      : "ENROLL_OWNER"
                  )
                }
                className="min-h-11 min-w-11 scroll-mt-24 px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                {activeMode === "ENROLL_OWNER"
                  ? "Already enrolled?"
                  : "Set up authenticator"}
              </Button>
            )}
          </div>

          <Link
            href="/sandbox"
            className="inline-flex min-h-11 items-center font-medium text-brand-teal underline-offset-4 hover:underline"
          >
            Explore interactive demo
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
