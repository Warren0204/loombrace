"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  ShieldCheck,
} from "lucide-react";
import {
  extractManualSecretFromTotpUri,
  useAuthFlow,
  type LiveTotpEnrollment,
} from "@/components/auth/auth-flow-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  isSharedMailboxEmail,
  isValidEmailSyntax,
  validatePassword,
} from "@/lib/auth/password-policy";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";

interface FormErrors {
  fullName?: string;
  email?: string;
  orgName?: string;
  password?: string;
  consent?: string;
  submit?: string;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

export function SignupForm() {
  const router = useRouter();
  const { startOwnerEnrollment } = useAuthFlow();

  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [orgName, setOrgName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  // NPC Advisory 2025-02: all consent checkboxes default to unchecked
  const [consentAccepted, setConsentAccepted] = React.useState(false);
  const [errors, setErrors] = React.useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [liveStatus, setLiveStatus] = React.useState("");

  const fullNameRef = React.useRef<HTMLInputElement>(null);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const orgNameRef = React.useRef<HTMLInputElement>(null);
  const passwordRef = React.useRef<HTMLInputElement>(null);

  const sharedMailboxDetected = React.useMemo(
    () => isSharedMailboxEmail(email),
    [email]
  );

  const passwordEvaluation = React.useMemo(
    () => validatePassword(password, { requiresMfa: true }),
    [password]
  );

  const clearFieldError = React.useCallback((field: keyof FormErrors) => {
    setErrors((prev) => {
      if (!prev[field] && !prev.submit) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      delete next.submit;
      return next;
    });
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const nextErrors: FormErrors = {};

    if (fullName.trim().length < 2) {
      nextErrors.fullName =
        "Enter your full name to establish an accountable owner record.";
    }

    if (!isValidEmailSyntax(email)) {
      nextErrors.email = "Enter a valid individual work email address.";
    } else if (sharedMailboxDetected) {
      nextErrors.email =
        "Shared or role-based inboxes cannot be used for owner accounts. Use your individual work email.";
    }

    if (orgName.trim().length < 2) {
      nextErrors.orgName = "Enter your organization or business name.";
    }

    if (!passwordEvaluation.valid) {
      nextErrors.password =
        passwordEvaluation.errors[0] ??
        "Enter a password that meets the NIST SP 800-63B-4 guidelines below.";
    }

    if (!consentAccepted) {
      nextErrors.consent =
        "Please acknowledge the Data Privacy Notice and Terms of Service to continue.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setLiveStatus(
        "Please resolve the highlighted fields before continuing to MFA setup."
      );

      if (nextErrors.fullName) {
        fullNameRef.current?.focus();
      } else if (nextErrors.email) {
        emailRef.current?.focus();
      } else if (nextErrors.orgName) {
        orgNameRef.current?.focus();
      } else if (nextErrors.password) {
        passwordRef.current?.focus();
      }
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    const cleanedName = fullName.trim();
    const cleanedOrgName = orgName.trim();

    setErrors({});
    setIsSubmitting(true);
    setLiveStatus("Creating your owner account and preparing two-factor setup.");

    try {
      const signUpResult = await authClient.signUp.email({
        name: cleanedName,
        email: normalizedEmail,
        password,
      });

      if (signUpResult.error) {
        const message =
          signUpResult.error.message ||
          "Unable to create owner account. Verify your details and try again.";
        setErrors({ submit: message });
        setLiveStatus(message);
        return;
      }

      // Initiate live Better Auth TOTP enrollment while the fresh session is active
      let enrollment: LiveTotpEnrollment | null = null;
      const enableResult = await authClient.twoFactor.enable({
        password,
        issuer: "Loombrace",
      });

      if (
        !enableResult.error &&
        enableResult.data &&
        "totpURI" in enableResult.data &&
        typeof enableResult.data.totpURI === "string"
      ) {
        const totpUri = enableResult.data.totpURI;
        const backupCodes = Array.isArray(enableResult.data.backupCodes)
          ? enableResult.data.backupCodes
          : [];
        enrollment = {
          totpUri,
          manualSecret: extractManualSecretFromTotpUri(totpUri),
          backupCodes,
        };
      }

      // Immediately clear plaintext password from client state before navigating
      setPassword("");
      setLiveStatus(
        "Owner account created. Proceeding to mandatory AAL2 two-factor setup."
      );

      startOwnerEnrollment({
        fullName: cleanedName,
        email: normalizedEmail,
        orgName: cleanedOrgName,
        enrollment,
      });

      router.push("/mfa-verify");
    } catch {
      const fallbackMessage =
        "Unable to reach the authentication service. Confirm your connection and try again.";
      setErrors({ submit: fallbackMessage });
      setLiveStatus(fallbackMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  const emailDescribedBy = [
    "signup-email-hint",
    sharedMailboxDetected ? "signup-shared-mailbox-alert" : null,
    errors.email ? "signup-email-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const passwordDescribedBy = [
    "signup-password-checklist",
    errors.password ? "signup-password-error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="w-full max-w-lg">
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-3 border-b border-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 text-xs font-semibold text-primary"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>Organization Owner · AAL2 Protected</span>
            </Badge>
            <span className="text-xs font-medium text-muted-foreground">
              Step 1 of 2
            </span>
          </div>

          <div className="space-y-1.5">
            <CardTitle>
              <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                Create your owner account
              </h1>
            </CardTitle>
            <CardDescription className="text-sm leading-relaxed text-muted-foreground">
              Start your 7+7 free trial with named individual accountability and
              mandatory two-factor protection from day one.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="pt-2">
          <div className="sr-only" aria-live="polite" role="status">
            {liveStatus}
          </div>

          {errors.submit && (
            <div
              role="alert"
              aria-live="polite"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-sm text-status-overbreak-fg"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <span>{errors.submit}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            {/* Full Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="signup-full-name"
                className="block text-sm font-medium text-foreground"
              >
                Full name
              </label>
              <input
                ref={fullNameRef}
                id="signup-full-name"
                name="fullName"
                type="text"
                autoComplete="name"
                required
                disabled={isSubmitting}
                value={fullName}
                onChange={(event) => {
                  setFullName(event.target.value);
                  clearFieldError("fullName");
                }}
                placeholder="e.g., Marco Villanueva"
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={
                  errors.fullName ? "signup-full-name-error" : undefined
                }
                className={INPUT_CLASS}
              />
              {errors.fullName && (
                <p
                  id="signup-full-name-error"
                  role="alert"
                  className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.fullName}</span>
                </p>
              )}
            </div>

            {/* Individual Work Email */}
            <div className="space-y-1.5">
              <label
                htmlFor="signup-email"
                className="block text-sm font-medium text-foreground"
              >
                Individual work email
              </label>
              <input
                ref={emailRef}
                id="signup-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                disabled={isSubmitting}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  clearFieldError("email");
                }}
                placeholder="e.g., marco.villanueva@cebuwave.example"
                aria-invalid={Boolean(errors.email) || sharedMailboxDetected}
                aria-describedby={emailDescribedBy}
                className={INPUT_CLASS}
              />
              <p
                id="signup-email-hint"
                className="text-xs leading-relaxed text-muted-foreground"
              >
                Use your personal work address rather than a shared group inbox.
              </p>

              {sharedMailboxDetected && (
                <div
                  id="signup-shared-mailbox-alert"
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs leading-relaxed text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Shared or role-based inbox blocked
                    </p>
                    <p>
                      Addresses like <code className="font-mono">hr@</code>,{" "}
                      <code className="font-mono">admin@</code>, or{" "}
                      <code className="font-mono">office@</code> cannot own a
                      workspace. Individual accountability is required for RA
                      10173 data access records and ISO 27001 A.5.16 audit
                      trails.
                    </p>
                  </div>
                </div>
              )}

              {errors.email && !sharedMailboxDetected && (
                <p
                  id="signup-email-error"
                  role="alert"
                  className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.email}</span>
                </p>
              )}
            </div>

            {/* Organization Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="signup-org-name"
                className="block text-sm font-medium text-foreground"
              >
                Organization name
              </label>
              <input
                ref={orgNameRef}
                id="signup-org-name"
                name="orgName"
                type="text"
                autoComplete="organization"
                required
                disabled={isSubmitting}
                value={orgName}
                onChange={(event) => {
                  setOrgName(event.target.value);
                  clearFieldError("orgName");
                }}
                placeholder="e.g., CebuWave Operations Inc."
                aria-invalid={Boolean(errors.orgName)}
                aria-describedby={
                  errors.orgName ? "signup-org-name-error" : undefined
                }
                className={INPUT_CLASS}
              />
              {errors.orgName && (
                <p
                  id="signup-org-name-error"
                  role="alert"
                  className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.orgName}</span>
                </p>
              )}
            </div>

            {/* Paste-Enabled Password */}
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="signup-password"
                  className="block text-sm font-medium text-foreground"
                >
                  Password or passphrase
                </label>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {passwordEvaluation.characterCount} /{" "}
                  {passwordEvaluation.maxLength} chars
                </span>
              </div>

              <div className="relative flex items-center">
                <input
                  ref={passwordRef}
                  id="signup-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  disabled={isSubmitting}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    clearFieldError("password");
                  }}
                  placeholder="Paste from a password manager or type a passphrase"
                  aria-invalid={
                    Boolean(errors.password) || passwordEvaluation.isBreached
                  }
                  aria-describedby={passwordDescribedBy}
                  className={cn(INPUT_CLASS, "pr-13")}
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-0.5 min-h-11 min-w-11 scroll-mt-24 rounded-lg text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </Button>
              </div>

              {/* Live NIST SP 800-63B-4 Password Checklist */}
              <div
                id="signup-password-checklist"
                aria-live="polite"
                className="space-y-2 rounded-lg border border-border bg-surface-subtle/60 p-3.5"
              >
                <p className="text-xs font-semibold text-foreground">
                  Password guidance (NIST SP 800-63B-4)
                </p>
                <ul className="space-y-1.5 text-xs">
                  {passwordEvaluation.rules.map((rule) => {
                    const isBreachFailure =
                      rule.id === "not_breached" &&
                      passwordEvaluation.isBreached;
                    const isLengthOverflow =
                      rule.id === "max_length" &&
                      !passwordEvaluation.withinMaxLength;
                    const isFailed = isBreachFailure || isLengthOverflow;

                    return (
                      <li
                        key={rule.id}
                        className={cn(
                          "flex items-start gap-2",
                          rule.passed
                            ? "text-status-working-fg"
                            : isFailed
                              ? "font-medium text-status-overbreak-fg"
                              : "text-muted-foreground"
                        )}
                      >
                        {rule.passed ? (
                          <CheckCircle2
                            className="mt-0.5 size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : isFailed ? (
                          <AlertTriangle
                            className="mt-0.5 size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Circle
                            className="mt-0.5 size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>{rule.label}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  No arbitrary uppercase, number, or special-symbol rules.
                  Password manager paste is always enabled.
                </p>
              </div>

              {errors.password && (
                <p
                  id="signup-password-error"
                  role="alert"
                  className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.password}</span>
                </p>
              )}
            </div>

            {/* Consent Checkbox (pre-unchecked per NPC Adv. 2025-02) */}
            <div className="space-y-1.5">
              <div
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-lg border p-3.5 transition-colors",
                  errors.consent
                    ? "border-destructive bg-status-overbreak-bg/40"
                    : "border-border bg-background"
                )}
              >
                <Checkbox
                  id="signup-consent"
                  checked={consentAccepted}
                  disabled={isSubmitting}
                  onCheckedChange={(checked) => {
                    setConsentAccepted(checked === true);
                    clearFieldError("consent");
                  }}
                  aria-invalid={Boolean(errors.consent)}
                  aria-describedby={
                    errors.consent
                      ? "signup-consent-error"
                      : "signup-consent-note"
                  }
                  className="mt-0.5 size-5 scroll-mt-24 rounded-[5px]"
                />
                <div className="space-y-1">
                  <label
                    htmlFor="signup-consent"
                    className="block cursor-pointer text-sm leading-snug font-medium text-foreground"
                  >
                    I acknowledge the RA 10173 Data Privacy Notice and agree to
                    the Loombrace Terms of Service.
                  </label>
                  <p
                    id="signup-consent-note"
                    className="text-xs leading-relaxed text-muted-foreground"
                  >
                    Affirmative opt-in required. You can manage privacy and
                    retention preferences inside workspace settings.
                  </p>
                </div>
              </div>

              {errors.consent && (
                <p
                  id="signup-consent-error"
                  role="alert"
                  className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                >
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errors.consent}</span>
                </p>
              )}
            </div>

            <Button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
            >
              <span>
                {isSubmitting
                  ? "Creating Account & Preparing MFA..."
                  : "Create Owner Account & Set Up MFA"}
              </span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </form>
        </CardContent>

        <CardFooter className="flex-col items-stretch gap-3 bg-muted/40">
          <div className="flex flex-col items-center justify-between gap-2 text-sm sm:flex-row">
            <span className="text-muted-foreground">
              Already have an account?{" "}
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </span>

            <Separator
              orientation="vertical"
              className="hidden h-4 bg-border sm:block"
            />

            <Link
              href="/sandbox"
              className="inline-flex min-h-11 items-center text-sm font-medium text-brand-teal underline-offset-4 hover:underline"
            >
              Explore interactive demo
            </Link>
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}
