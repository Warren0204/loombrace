"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Fingerprint,
  Info,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useAuthFlow } from "@/components/auth/auth-flow-provider";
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
import { Separator } from "@/components/ui/separator";
import {
  isValidEmailSyntax,
  validatePassword,
} from "@/lib/auth/password-policy";
import {
  SAMPLE_PENDING_OWNER,
  SAMPLE_RETURNING_OWNER_USER,
} from "@/lib/fixtures/auth";
import { cn } from "@/lib/utils";

const INVALID_CREDENTIALS_MESSAGE =
  "Invalid email or password. Please check your details and try again.";

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

export function LoginForm() {
  const router = useRouter();
  const { pendingUser, startReturningVerification } = useAuthFlow();

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [helperAnnouncement, setHelperAnnouncement] = React.useState("");

  // Collapsible Forgot Password recovery panel
  const [forgotOpen, setForgotOpen] = React.useState(false);
  const [recoveryEmail, setRecoveryEmail] = React.useState("");
  const [recoveryError, setRecoveryError] = React.useState<string | null>(null);
  const [recoverySubmitted, setRecoverySubmitted] = React.useState(false);

  const passwordInputRef = React.useRef<HTMLInputElement>(null);

  const handlePrefillSampleOwner = () => {
    setEmail(SAMPLE_RETURNING_OWNER_USER.usr_email);
    setAuthError(null);
    setHelperAnnouncement(
      `Filled sample owner email ${SAMPLE_RETURNING_OWNER_USER.usr_email}. Enter any 8+ character passphrase or sign in with Passkey.`
    );
    passwordInputRef.current?.focus();
  };

  const handlePasswordSignIn = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const normalizedEmail = email.trim().toLowerCase();
    const recognizedEmails = new Set<string>([
      SAMPLE_RETURNING_OWNER_USER.usr_email.toLowerCase(),
    ]);

    if (pendingUser?.email) {
      recognizedEmails.add(pendingUser.email.toLowerCase());
    }

    const passwordCheck = validatePassword(password, { requiresMfa: true });
    const emailRecognized =
      isValidEmailSyntax(normalizedEmail) &&
      recognizedEmails.has(normalizedEmail);

    if (!emailRecognized || !passwordCheck.valid) {
      setAuthError(INVALID_CREDENTIALS_MESSAGE);
      return;
    }

    setAuthError(null);

    const matchedUser =
      pendingUser && pendingUser.email.toLowerCase() === normalizedEmail
        ? pendingUser
        : SAMPLE_PENDING_OWNER;

    startReturningVerification(matchedUser, "TOTP");
    router.push("/mfa-verify");
  };

  const handlePasskeySignIn = () => {
    setAuthError(null);
    startReturningVerification(SAMPLE_PENDING_OWNER, "PASSKEY");
    router.push("/mfa-verify");
  };

  const handleToggleForgot = () => {
    setForgotOpen((prev) => {
      const next = !prev;
      if (next && !recoveryEmail && email.trim()) {
        setRecoveryEmail(email.trim());
      }
      return next;
    });
    setRecoveryError(null);
  };

  const handleRecoverySubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!isValidEmailSyntax(recoveryEmail)) {
      setRecoveryError("Enter a valid work email address.");
      setRecoverySubmitted(false);
      return;
    }

    setRecoveryError(null);
    setRecoverySubmitted(true);
  };

  return (
    <div className="w-full max-w-lg">
      <Card className="border border-border/80 bg-card shadow-sm ring-0 [--card-spacing:--spacing(6)]">
        <CardHeader className="space-y-3 border-b border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-brand-teal-subtle px-2.5 py-1 text-xs font-semibold text-accent-foreground"
            >
              <Lock className="size-3.5" aria-hidden="true" />
              <span>AAL2 Two-Factor Sign-In</span>
            </Badge>
            <span className="text-xs font-medium text-muted-foreground">
              Password or Passkey
            </span>
          </div>

          <div className="space-y-1.5">
            <CardTitle>
              <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
                Sign in to Loombrace
              </h1>
            </CardTitle>
            <CardDescription className="text-sm leading-relaxed text-muted-foreground">
              Use your work email and passphrase or sign in directly with an
              enrolled Passkey.
            </CardDescription>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-2">
          {/* Quick synthetic owner prefill helper for evaluators */}
          <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-surface-subtle/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-foreground">
                <Sparkles
                  className="size-3.5 shrink-0 text-brand-indigo"
                  aria-hidden="true"
                />
                <span>Evaluation sample owner</span>
              </p>
              <p className="text-muted-foreground">
                <span className="font-mono text-foreground">
                  {SAMPLE_RETURNING_OWNER_USER.usr_email}
                </span>{" "}
                · enter any 8+ char passphrase or use Passkey
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={handlePrefillSampleOwner}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 rounded-lg border-border-strong bg-card px-3.5 text-xs font-semibold text-foreground"
            >
              Fill sample email
            </Button>
          </div>

          <div className="sr-only" aria-live="polite" role="status">
            {helperAnnouncement}
          </div>

          {/* Non-enumerating authentication error announcement */}
          <div aria-live="polite" role="status">
            {authError && (
              <div className="flex items-start gap-2.5 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-sm text-status-overbreak-fg">
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{authError}</span>
              </div>
            )}
          </div>

          <form onSubmit={handlePasswordSignIn} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-foreground"
              >
                Work email
              </label>
              <input
                id="login-email"
                name="username"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (authError) {
                    setAuthError(null);
                  }
                }}
                placeholder="name@company.example"
                aria-invalid={Boolean(authError)}
                className={INPUT_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-foreground"
                >
                  Password
                </label>
                <Button
                  type="button"
                  variant="link"
                  onClick={handleToggleForgot}
                  aria-expanded={forgotOpen}
                  aria-controls="forgot-password-panel"
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1 px-1.5 text-xs font-semibold text-brand-indigo"
                >
                  <span>Forgot password?</span>
                  {forgotOpen ? (
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>

              <div className="relative flex items-center">
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (authError) {
                      setAuthError(null);
                    }
                  }}
                  placeholder="Enter or paste your password"
                  aria-invalid={Boolean(authError)}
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
            </div>

            <Button
              type="submit"
              className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-sm font-semibold"
            >
              <span>Continue to Two-Factor Verification</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </form>

          {/* Collapsible Forgot Password panel (ASVS V6.4.3) */}
          {forgotOpen && (
            <section
              id="forgot-password-panel"
              aria-labelledby="forgot-password-heading"
              className="space-y-3.5 rounded-xl border border-border bg-surface-subtle/60 p-4"
            >
              <div className="space-y-1">
                <h2
                  id="forgot-password-heading"
                  className="flex items-center gap-2 text-sm font-semibold text-foreground"
                >
                  <KeyRound
                    className="size-4 text-brand-indigo"
                    aria-hidden="true"
                  />
                  <span>Request a password recovery link</span>
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Enter your individual work email to receive a single-use
                  recovery link.
                </p>
              </div>

              {/* Explicit ASVS V6.4.3 MFA persistence notice */}
              <div className="flex items-start gap-2 rounded-lg border border-brand-teal/30 bg-brand-teal-subtle/70 p-3 text-xs leading-relaxed text-accent-foreground">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <p>
                  <strong className="font-semibold">Security policy:</strong>{" "}
                  Resetting a password never disables or bypasses enrolled MFA.
                  Your authenticator app or passkey remains required to sign in.
                </p>
              </div>

              <form
                onSubmit={handleRecoverySubmit}
                noValidate
                className="space-y-3"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="recovery-email"
                    className="block text-xs font-medium text-foreground"
                  >
                    Work email for recovery
                  </label>
                  <input
                    id="recovery-email"
                    name="recoveryEmail"
                    type="email"
                    autoComplete="email"
                    value={recoveryEmail}
                    onChange={(event) => {
                      setRecoveryEmail(event.target.value);
                      setRecoveryError(null);
                    }}
                    placeholder="elena.reyes@cebuwave.example"
                    aria-invalid={Boolean(recoveryError)}
                    aria-describedby={
                      recoveryError ? "recovery-email-error" : undefined
                    }
                    className={INPUT_CLASS}
                  />
                  {recoveryError && (
                    <p
                      id="recovery-email-error"
                      role="alert"
                      className="flex items-start gap-1.5 text-xs font-medium text-destructive"
                    >
                      <AlertTriangle
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{recoveryError}</span>
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  variant="outline"
                  className="min-h-11 min-w-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-card px-4 text-sm font-medium text-foreground"
                >
                  Send Recovery Link
                </Button>
              </form>

              <div aria-live="polite" role="status">
                {recoverySubmitted && (
                  <div className="flex items-start gap-2 rounded-lg border border-status-working-border bg-status-working-bg p-3 text-xs leading-relaxed text-status-working-fg">
                    <Info
                      className="mt-0.5 size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p>
                      If an active Loombrace account matches that work email, a
                      recovery link has been sent. Enrolled two-factor
                      authentication remains required after resetting your
                      password.
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Accessible Dual-Option Divider + One-Tap Passkey Sign-In (WCAG 3.3.8) */}
          <div className="relative flex items-center gap-3">
            <Separator className="flex-1 bg-border/80" />
            <span className="text-xs font-medium text-muted-foreground">
              or use passwordless authentication
            </span>
            <Separator className="flex-1 bg-border/80" />
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={handlePasskeySignIn}
            className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted/60"
          >
            <Fingerprint
              className="size-4 text-brand-teal"
              aria-hidden="true"
            />
            <span>Sign in with Passkey</span>
          </Button>
        </CardContent>

        <CardFooter className="flex-col items-stretch gap-3 bg-muted/40">
          <div className="flex flex-col items-center justify-between gap-2 text-sm sm:flex-row">
            <span className="text-muted-foreground">
              New to Loombrace?{" "}
              <Link
                href="/signup"
                className="inline-flex min-h-11 items-center font-semibold text-brand-indigo underline-offset-4 hover:underline"
              >
                Create owner account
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
