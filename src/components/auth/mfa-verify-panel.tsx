"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Fingerprint,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useAuthFlow } from "@/components/auth/auth-flow-provider";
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
import {
  buildDemoOtpAuthUri,
  DEMO_TOTP_BACKUP_CODES,
  DEMO_TOTP_MANUAL_CODE,
  SAMPLE_ENROLLED_PASSKEY,
  SAMPLE_PENDING_OWNER,
  SESSION_GOVERNANCE_POLICY,
  type AuthFlowMode,
} from "@/lib/fixtures/auth";
import { cn } from "@/lib/utils";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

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

export function MfaVerifyPanel() {
  const {
    flowMode,
    pendingUser,
    mfaMethod,
    usedTotpCodes,
    enrolledPasskey,
    verifiedSession,
    selectFlowMode,
    setMfaMethod,
    verifyTotpCode,
    verifyWithPasskey,
    rechallengeMfa,
    resetAuthFlow,
  } = useAuthFlow();

  // Default direct-visit preview mode when arriving on a cold refresh
  const [coldPreviewMode, setColdPreviewMode] =
    React.useState<AuthFlowMode>("ENROLL_OWNER");

  const isColdVisit = flowMode === null;
  const activeMode: AuthFlowMode = flowMode ?? coldPreviewMode;
  const activeUser = pendingUser ?? SAMPLE_PENDING_OWNER;
  const activePasskey = enrolledPasskey ?? SAMPLE_ENROLLED_PASSKEY;

  // Enrollment TOTP form state
  const [enrollTotpCode, setEnrollTotpCode] = React.useState("");
  const [enrollTotpError, setEnrollTotpError] = React.useState<string | null>(
    null
  );
  // NPC Advisory 2025-02: pre-unchecked acknowledgment checkbox
  const [backupCodesConfirmed, setBackupCodesConfirmed] = React.useState(false);

  // Returning challenge TOTP form state
  const [verifyTotpInput, setVerifyTotpInput] = React.useState("");
  const [verifyTotpError, setVerifyTotpError] = React.useState<string | null>(
    null
  );

  // Copy feedback states
  const [copiedKey, setCopiedKey] = React.useState(false);
  const [copiedBackupCodes, setCopiedBackupCodes] = React.useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState("");

  const copyKeyTimerRef = React.useRef<number | null>(null);
  const copyBackupTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyKeyTimerRef.current !== null) {
        window.clearTimeout(copyKeyTimerRef.current);
      }
      if (copyBackupTimerRef.current !== null) {
        window.clearTimeout(copyBackupTimerRef.current);
      }
    };
  }, []);

  const otpAuthUri = React.useMemo(
    () => buildDemoOtpAuthUri(activeUser.email),
    [activeUser.email]
  );

  const handleModeSwitch = (nextMode: AuthFlowMode) => {
    setColdPreviewMode(nextMode);
    selectFlowMode(nextMode);
    setEnrollTotpCode("");
    setEnrollTotpError(null);
    setVerifyTotpInput("");
    setVerifyTotpError(null);
    setBackupCodesConfirmed(false);
    setLiveAnnouncement(
      nextMode === "ENROLL_OWNER"
        ? "Switched to first-time owner MFA setup preview."
        : "Switched to returning user AAL2 verification preview."
    );
  };

  const handleCopyManualKey = async () => {
    const copied = await copyTextSafely(DEMO_TOTP_MANUAL_CODE);
    setCopiedKey(true);
    setLiveAnnouncement(
      copied
        ? "Manual setup key copied to clipboard."
        : `Manual setup key selected: ${DEMO_TOTP_MANUAL_CODE}`
    );
    if (copyKeyTimerRef.current !== null) {
      window.clearTimeout(copyKeyTimerRef.current);
    }
    copyKeyTimerRef.current = window.setTimeout(() => setCopiedKey(false), 2500);
  };

  const handleCopyBackupCodes = async () => {
    const copied = await copyTextSafely(DEMO_TOTP_BACKUP_CODES.join("\n"));
    setCopiedBackupCodes(true);
    setLiveAnnouncement(
      copied
        ? "All 6 backup recovery codes copied to clipboard."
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

  const handleEnrollTotpSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!backupCodesConfirmed) {
      setEnrollTotpError(
        "Confirm that you have saved your backup recovery codes before completing enrollment."
      );
      return;
    }

    const result = verifyTotpCode(enrollTotpCode, "ENROLL_OWNER");
    if (!result.ok) {
      setEnrollTotpError(result.message);
      setLiveAnnouncement(result.message);
      return;
    }

    setEnrollTotpError(null);
    setEnrollTotpCode("");
    setLiveAnnouncement(
      "Two-factor enrollment verified. Ready to continue to workspace setup."
    );
  };

  const handleReturningTotpSubmit = (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    const result = verifyTotpCode(verifyTotpInput, "VERIFY_RETURNING");
    if (!result.ok) {
      setVerifyTotpError(result.message);
      setLiveAnnouncement(result.message);
      return;
    }

    setVerifyTotpError(null);
    setVerifyTotpInput("");
    setLiveAnnouncement(
      "AAL2 verification complete. Session ready for workspace dashboard."
    );
  };

  const handlePasskeyAction = (mode: AuthFlowMode) => {
    setEnrollTotpError(null);
    setVerifyTotpError(null);
    verifyWithPasskey(mode);
    setLiveAnnouncement(
      mode === "ENROLL_OWNER"
        ? "Device passkey registered and verified at AAL2."
        : "Enrolled passkey verified at AAL2."
    );
  };

  const handleRechallenge = () => {
    setVerifyTotpInput("");
    setVerifyTotpError(null);
    rechallengeMfa();
    setLiveAnnouncement(
      "Returned to AAL2 verification challenge. Previously submitted codes remain blocked."
    );
  };

  const handleReset = () => {
    setEnrollTotpCode("");
    setEnrollTotpError(null);
    setVerifyTotpInput("");
    setVerifyTotpError(null);
    setBackupCodesConfirmed(false);
    setColdPreviewMode("ENROLL_OWNER");
    resetAuthFlow();
    setLiveAnnouncement("Authentication flow reset.");
  };

  // Verified AAL2 Handoff State (Mode A hands off directly to /setup; Mode B stays safely non-404)
  if (verifiedSession) {
    const isNewOwner = verifiedSession.ses_flow_origin === "ENROLL_OWNER";
    const factorLabel =
      verifiedSession.ses_mfa_method === "PASSKEY"
        ? `Passkey (WebAuthn · ${verifiedSession.pky_device_type ?? "multiDevice"})`
        : "Authenticator App (TOTP · 6-digit)";

    return (
      <div className="w-full max-w-xl">
        <Card className="border border-status-working-border bg-card shadow-sm ring-0 [--card-spacing:--spacing(6)]">
          <CardHeader className="space-y-3 border-b border-border/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-1 text-xs font-semibold text-status-working-fg"
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>AAL2 Verified · Session Ready</span>
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">
                {verifiedSession.ses_id}
              </span>
            </div>

            <div className="space-y-1.5">
              <CardTitle>
                <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                  {isNewOwner
                    ? "Owner two-factor setup complete"
                    : "Identity verified at AAL2"}
                </h1>
              </CardTitle>
              <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                Your session is authenticated under strict two-factor governance
                and ready for workspace handoff.
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-5 pt-2">
            <div className="sr-only" aria-live="polite" role="status">
              {liveAnnouncement}
            </div>

            <dl className="divide-y divide-border/60 rounded-xl border border-border/80 bg-surface-subtle/50 px-4 py-1 text-sm">
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Account
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  {verifiedSession.usr_full_name}{" "}
                  <span className="font-mono text-xs text-muted-foreground">
                    ({verifiedSession.usr_email})
                  </span>
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Organization
                </dt>
                <dd className="font-medium text-foreground sm:text-right">
                  {verifiedSession.org_name}
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Authenticated role
                </dt>
                <dd className="sm:text-right">
                  <Badge
                    variant="secondary"
                    className="rounded-md bg-brand-indigo-subtle px-2 py-0.5 font-mono text-xs font-semibold text-brand-indigo"
                  >
                    {verifiedSession.mem_role}
                  </Badge>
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
                  {verifiedSession.ses_max_duration_hours}-hour maximum ·{" "}
                  {verifiedSession.ses_idle_timeout_minutes}-minute idle timeout
                </dd>
              </div>

              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium text-muted-foreground">
                  Next destination
                </dt>
                <dd className="flex items-center gap-2 sm:justify-end">
                  <code className="rounded-md bg-brand-teal-subtle px-2 py-0.5 font-mono text-xs font-semibold text-accent-foreground">
                    {verifiedSession.ses_next_destination}
                  </code>
                  <span className="text-xs text-muted-foreground">
                    {isNewOwner ? "Workspace setup wizard" : "Owner dashboard"}
                  </span>
                </dd>
              </div>
            </dl>

            <div className="rounded-lg border border-border/70 bg-brand-teal-subtle/60 p-3.5 text-xs leading-relaxed text-accent-foreground">
              {isNewOwner ? (
                <p>
                  <strong className="font-semibold">Next step ready:</strong>{" "}
                  Continue directly to Organization Setup (
                  <code className="font-mono font-semibold">/setup</code>) to
                  configure your organization structure, email security policy,
                  and default shift break guardrails, or run another AAL2
                  challenge to verify single-use code replay protection.
                </p>
              ) : (
                <p>
                  <strong className="font-semibold">Handoff preview:</strong> In
                  production, verified returning sessions redirect automatically
                  to{" "}
                  <code className="font-mono font-semibold">
                    {verifiedSession.ses_next_destination}
                  </code>
                  . Explore the interactive workspace sandbox now or run another
                  AAL2 challenge to verify single-use code replay protection.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              {isNewOwner ? (
                <Link
                  href="/setup"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 flex-1 scroll-mt-24 justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
                  )}
                >
                  <span>Continue to Organization Setup</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  href="/sandbox"
                  className={cn(
                    buttonVariants({ variant: "default" }),
                    "min-h-11 min-w-11 flex-1 scroll-mt-24 justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
                  )}
                >
                  <span>Open Interactive Sandbox</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={handleRechallenge}
                className="min-h-11 min-w-11 flex-1 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-sm font-medium text-foreground"
              >
                <ShieldCheck className="size-4 text-brand-teal" aria-hidden="true" />
                <span>Test AAL2 Re-Verify</span>
              </Button>
            </div>
          </CardContent>

          <CardFooter className="flex flex-wrap items-center justify-between gap-2 bg-muted/40">
            <Button
              type="button"
              variant="ghost"
              onClick={handleReset}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>Reset auth flow</span>
            </Button>

            <div className="flex items-center gap-3 text-xs">
              <Link
                href="/signup"
                className="inline-flex min-h-11 items-center font-medium text-brand-indigo underline-offset-4 hover:underline"
              >
                Sign Up
              </Link>
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center font-medium text-brand-indigo underline-offset-4 hover:underline"
              >
                Sign In
              </Link>
            </div>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="w-full max-w-xl space-y-4">
      {/* Mode toggle for direct visits / cold refresh or switching flows */}
      <div
        className="rounded-xl border border-border/80 bg-card p-3.5 shadow-xs"
        role="region"
        aria-label="Two-factor flow mode selector"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-foreground">
              {isColdVisit
                ? "Direct preview · Choose an AAL2 flow"
                : "Active authentication flow"}
            </p>
            <p className="text-xs text-muted-foreground">
              {isColdVisit
                ? "Loaded with synthetic owner data so you can test either flow."
                : "Switch modes anytime to inspect enrollment or returning verification."}
            </p>
          </div>

          <div
            className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted p-1"
            role="group"
            aria-label="Select MFA verification mode"
          >
            <Button
              type="button"
              variant={activeMode === "ENROLL_OWNER" ? "default" : "ghost"}
              onClick={() => handleModeSwitch("ENROLL_OWNER")}
              aria-pressed={activeMode === "ENROLL_OWNER"}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-md px-3 text-xs font-semibold"
            >
              First-Time Setup
            </Button>
            <Button
              type="button"
              variant={activeMode === "VERIFY_RETURNING" ? "default" : "ghost"}
              onClick={() => handleModeSwitch("VERIFY_RETURNING")}
              aria-pressed={activeMode === "VERIFY_RETURNING"}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-md px-3 text-xs font-semibold"
            >
              Returning Sign-In
            </Button>
          </div>
        </div>
      </div>

      <Card className="border border-border/80 bg-card shadow-sm ring-0 [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-3 border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-brand-indigo-subtle px-2.5 py-1 text-xs font-semibold text-brand-indigo"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>
                {activeMode === "ENROLL_OWNER"
                  ? "Mandatory Owner AAL2 Enrollment"
                  : "Returning AAL2 Challenge"}
              </span>
            </Badge>

            <Badge
              variant="outline"
              className="rounded-md border-border-strong font-mono text-[11px] font-semibold text-foreground"
            >
              {activeUser.role}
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
                ? `Protect ${activeUser.orgName} by enrolling an authenticator app or Passkey for ${activeUser.email}.`
                : `Verify ${activeUser.email} with a single-use 6-digit authenticator code or your enrolled Passkey.`}
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 pt-2">
          <div className="sr-only" aria-live="polite" role="status">
            {liveAnnouncement}
          </div>

          {/* ============================================================== */}
          {/* MODE A: FIRST-TIME OWNER ENROLLMENT                            */}
          {/* ============================================================== */}
          {activeMode === "ENROLL_OWNER" ? (
            <div className="space-y-6">
              {/* Method selector: Authenticator App (TOTP) vs Passkey (WebAuthn) */}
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
                        ? "border-brand-indigo bg-brand-indigo-subtle/60 text-foreground ring-1 ring-brand-indigo"
                        : "border-border-strong bg-card text-foreground hover:bg-muted/50"
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                      <span className="flex items-center gap-2">
                        <Smartphone
                          className="size-4 text-brand-indigo"
                          aria-hidden="true"
                        />
                        <span>Authenticator App (TOTP)</span>
                      </span>
                      {mfaMethod === "TOTP" && (
                        <CheckCircle2
                          className="size-4 shrink-0 text-brand-indigo"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      30-second rotating 6-digit codes plus 6 backup recovery
                      codes.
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
                <form
                  onSubmit={handleEnrollTotpSubmit}
                  noValidate
                  className="space-y-6"
                >
                  {/* Step 1: Inline SVG QR + Manual Setup Key */}
                  <div className="space-y-4 rounded-xl border border-border/80 bg-surface-subtle/50 p-4">
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-foreground">
                        1. Scan QR code or enter manual key
                      </h2>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        Open your authenticator app (Google Authenticator, 1Password,
                        Microsoft Authenticator, or Authy) and add this account.
                      </p>
                    </div>

                    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                      <TotpQrPreview accountLabel={activeUser.email} />

                      <div className="w-full min-w-0 flex-1 space-y-3">
                        <div className="space-y-1">
                          <span className="block text-xs font-medium text-muted-foreground">
                            Manual setup key (preview placeholder)
                          </span>
                          <div className="flex items-center gap-2">
                            <code className="flex-1 truncate rounded-lg border border-border bg-card px-3 py-2.5 font-mono text-sm font-semibold tracking-wider text-foreground">
                              {DEMO_TOTP_MANUAL_CODE}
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
                                  <Copy className="size-4" aria-hidden="true" />
                                  <span>Copy</span>
                                </>
                              )}
                            </Button>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <span className="block text-xs font-medium text-muted-foreground">
                            Authenticator URI preview
                          </span>
                          <code className="block break-all rounded-lg border border-border/60 bg-card px-3 py-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                            {otpAuthUri}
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
                      value={enrollTotpCode}
                      onChange={(event) => {
                        setEnrollTotpCode(sanitizeOtpInput(event.target.value));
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
                      Enter any 6-digit numeric code in this preview (paste is
                      supported).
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

                  {/* Step 3: Backup Recovery Codes + Pre-Unchecked Acknowledgment */}
                  <div className="space-y-3 rounded-xl border border-border/80 bg-surface-subtle/50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                          <KeyRound
                            className="size-4 text-brand-indigo"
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
                      aria-label="Synthetic backup recovery codes"
                      className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                    >
                      {DEMO_TOTP_BACKUP_CODES.map((code) => (
                        <li
                          key={code}
                          className="rounded-lg border border-border/70 bg-card px-3 py-2 text-center font-mono text-xs font-semibold tracking-wider text-foreground"
                        >
                          {code}
                        </li>
                      ))}
                    </ul>

                    <div className="flex min-h-11 items-start gap-3 rounded-lg border border-border bg-card p-3.5">
                      <Checkbox
                        id="backup-codes-confirm"
                        checked={backupCodesConfirmed}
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
                          I have saved these 6 backup recovery codes in a secure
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
                      disabled={!backupCodesConfirmed}
                      aria-describedby={
                        !backupCodesConfirmed
                          ? "enroll-disabled-hint"
                          : undefined
                      }
                      className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      <span>Complete Two-Factor Enrollment</span>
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
              ) : (
                /* Passkey Enrollment Path */
                <div className="space-y-4 rounded-xl border border-border/80 bg-surface-subtle/50 p-5">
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
                        a phishing-resistant credential (
                        <code className="font-mono text-foreground">
                          pky_device_type: multiDevice
                        </code>
                        ) directly to{" "}
                        <span className="font-mono text-foreground">
                          {activeUser.email}
                        </span>
                        .
                      </p>
                    </div>
                  </div>

                  <Button
                    type="button"
                    onClick={() => handlePasskeyAction("ENROLL_OWNER")}
                    className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                  >
                    <Fingerprint className="size-4" aria-hidden="true" />
                    <span>Register Device Passkey &amp; Verify AAL2</span>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            /* ============================================================== */
            /* MODE B: RETURNING AAL2 CHALLENGE                               */
            /* ============================================================== */
            <div className="space-y-6">
              <form
                onSubmit={handleReturningTotpSubmit}
                noValidate
                className="space-y-4"
              >
                <div className="space-y-2">
                  <label
                    htmlFor="verify-totp-code"
                    className="block text-sm font-semibold text-foreground"
                  >
                    6-digit authenticator code
                  </label>
                  <input
                    id="verify-totp-code"
                    name="verifyTotpCode"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={verifyTotpInput}
                    onChange={(event) => {
                      setVerifyTotpInput(sanitizeOtpInput(event.target.value));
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
                    Enter any 6-digit code to verify. Submitting a previously
                    used code triggers single-use replay protection.
                  </p>

                  {usedTotpCodes.length > 0 && (
                    <p className="flex items-center gap-1.5 text-xs font-medium text-brand-teal">
                      <ShieldCheck
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Single-use replay guard active · {usedTotpCodes.length}{" "}
                        {usedTotpCodes.length === 1 ? "code" : "codes"} already
                        consumed in this session
                      </span>
                    </p>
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
                </div>

                <Button
                  type="submit"
                  className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
                >
                  <ShieldCheck className="size-4" aria-hidden="true" />
                  <span>Verify 6-Digit Code</span>
                </Button>
              </form>

              <div className="relative flex items-center gap-3">
                <Separator className="flex-1 bg-border/80" />
                <span className="text-xs font-medium text-muted-foreground">
                  or verify with enrolled Passkey
                </span>
                <Separator className="flex-1 bg-border/80" />
              </div>

              <div
                className={cn(
                  "space-y-3 rounded-xl border p-4 transition-colors",
                  mfaMethod === "PASSKEY"
                    ? "border-brand-teal bg-brand-teal-subtle/50 ring-1 ring-brand-teal"
                    : "border-border/80 bg-surface-subtle/50"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {activePasskey.pky_credential_label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {mfaMethod === "PASSKEY" && (
                      <Badge
                        variant="secondary"
                        className="rounded-md bg-brand-teal text-[11px] font-semibold text-brand-teal-foreground"
                      >
                        Selected
                      </Badge>
                    )}
                    <Badge
                      variant="outline"
                      className="rounded-md font-mono text-[11px]"
                    >
                      {activePasskey.pky_device_type}
                    </Badge>
                  </div>
                </div>

                <Button
                  type="button"
                  variant={mfaMethod === "PASSKEY" ? "default" : "outline"}
                  onClick={() => handlePasskeyAction("VERIFY_RETURNING")}
                  className={cn(
                    "min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold",
                    mfaMethod !== "PASSKEY" &&
                      "border-border-strong bg-card text-foreground hover:bg-muted/60"
                  )}
                >
                  <Fingerprint
                    className={cn(
                      "size-4",
                      mfaMethod !== "PASSKEY" && "text-brand-teal"
                    )}
                    aria-hidden="true"
                  />
                  <span>Verify with Passkey</span>
                </Button>
              </div>
            </div>
          )}

          {/* Crisp Session-Governance Notice */}
          <div className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
            <Clock
              className="size-4 shrink-0 text-brand-indigo"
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
          <Link
            href={activeMode === "ENROLL_OWNER" ? "/signup" : "/login"}
            className="inline-flex min-h-11 items-center font-semibold text-brand-indigo underline-offset-4 hover:underline"
          >
            {activeMode === "ENROLL_OWNER"
              ? "Back to owner sign-up"
              : "Back to sign-in"}
          </Link>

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
