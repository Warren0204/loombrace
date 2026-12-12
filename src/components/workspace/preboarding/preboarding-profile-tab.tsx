"use client";

import * as React from "react";
import {
  CheckCircle2,
  KeyRound,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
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
import { Separator } from "@/components/ui/separator";
import type { PreBoardingPortalNotice } from "@/components/workspace/preboarding/preboarding-portal-shell";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingCandidateProfile,
  PreBoardingCandidateRecord,
} from "@/lib/fixtures/workspace-preboarding";
import { cn } from "@/lib/utils";
import {
  isCandidateProfileComplete,
  validatePreBoardingPassphrase,
  type CandidateProfileFieldKey,
} from "@/lib/workspace/preboarding";

export interface PreBoardingProfileTabProps {
  readonly hire: WorkspacePreBoardingHire;
  readonly candidate: PreBoardingCandidateRecord;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const PASSPHRASE_TEST_PRESETS = [
  {
    id: "too-short-14",
    label: "Test 14-Char Reject",
    value: "CebuWave123456",
  },
  {
    id: "valid-15-unicode",
    label: "Test 15-Char Unicode Passphrase",
    value: "mangga sa cebu ☀️",
  },
  {
    id: "breached",
    label: "Test Breached Blocklist",
    value: "welcome12345678",
  },
] as const;

/**
 * Tab 1 — Single-Entry Candidate Profile (WCAG 3.3.7 Redundant Entry)
 * + Inline NIST SP 800-63B-4 >=15-Character Single-Factor Passphrase Verifier.
 *
 * Mount with `key={candidate.pre_emp_id}` so draft fields reset cleanly on
 * candidate switch without calling `setState` inside `useEffect`.
 */
export function PreBoardingProfileTab({
  hire,
  candidate,
  onNotify,
}: PreBoardingProfileTabProps) {
  const { updatePreBoardingProfile } = useWorkspaceState();

  const [draft, setDraft] = React.useState<PreBoardingCandidateProfile>(
    () => candidate.profile
  );
  const [fieldErrors, setFieldErrors] = React.useState<
    Partial<Record<CandidateProfileFieldKey, string>>
  >({});
  const [passphraseInput, setPassphraseInput] = React.useState("");

  const passphraseResult = React.useMemo(
    () => validatePreBoardingPassphrase(passphraseInput),
    [passphraseInput]
  );

  const profileComplete = isCandidateProfileComplete(draft);
  const unsignedTier1Count = candidate.envelopes.filter(
    (env) =>
      env.tpl_requires_esign &&
      !env.tpl_requires_notarization &&
      env.esg_certificate === null
  ).length;
  const signedTier1Count = candidate.envelopes.filter(
    (env) =>
      env.tpl_requires_esign &&
      !env.tpl_requires_notarization &&
      env.esg_certificate !== null
  ).length;

  const updateField = (key: CandidateProfileFieldKey, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleSubmitProfile = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = updatePreBoardingProfile(hire.pre_emp_id, draft);

    if (!result.ok) {
      setFieldErrors(result.fieldErrors ?? {});
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setFieldErrors({});
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <div className="space-y-6">
      {/* Live Single-Entry Propagation Banner (WCAG 3.3.7) */}
      <div
        role="note"
        className="flex flex-col gap-3 rounded-2xl border border-brand-teal/30 bg-brand-teal-subtle/70 p-4 sm:flex-row sm:items-start sm:p-5"
      >
        <Sparkles
          className="mt-0.5 size-5 shrink-0 text-brand-teal"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Enter Your Details Once — Auto-Filled Across Day-1 Contracts
            </h2>
            <Badge
              variant="secondary"
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                profileComplete
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : "border-status-break-border bg-status-break-bg text-status-break-fg"
              )}
            >
              {profileComplete ? "Profile Ready for E-Sign" : "Profile Incomplete"}
            </Badge>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Your legal name, residential address, and emergency contact propagate
            automatically into{" "}
            <strong className="font-semibold text-foreground">
              {unsignedTier1Count} unsigned Day-1{" "}
              {unsignedTier1Count === 1 ? "document" : "documents"}
            </strong>{" "}
            (Employment Contract, Day-1 Regularization Standards, RA 10173
            Privacy Consent, and Confidentiality &amp; IP Assignment) with zero
            re-typing.
            {signedTier1Count > 0 && (
              <>
                {" "}
                Already-signed instruments ({signedTier1Count}) stay
                cryptographically frozen with their original SHA-256 digest.
              </>
            )}
          </p>

          <dl className="grid grid-cols-1 gap-2 rounded-xl border border-border/70 bg-card/90 p-3 text-xs sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-semibold text-muted-foreground uppercase">
                {"{{employee_name}}"}
              </dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {draft.legalFullName.trim() || "—"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-semibold text-muted-foreground uppercase">
                {"{{residential_address}}"}
              </dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {draft.residentialAddress.trim() || "Pending address"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="font-mono text-[10px] font-semibold text-muted-foreground uppercase">
                {"{{emergency_contact}}"}
              </dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                {draft.emergencyContactName.trim() &&
                draft.emergencyContactPhone.trim()
                  ? `${draft.emergencyContactName.trim()} (${draft.emergencyContactPhone.trim()})`
                  : "Pending emergency contact"}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Main Single-Entry Profile Form */}
      <Card className="border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <User className="size-4 text-brand-indigo" aria-hidden="true" />
            <CardTitle>
              <h2 className="font-heading text-lg font-semibold text-foreground">
                Single-Entry Personal &amp; Statutory Details
              </h2>
            </CardTitle>
          </div>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Required fields unlock your Tier-1 RA 8792 Day-1 signing packet.
            Statutory government ID numbers are optional and stay confined to
            your HR 201 dossier.
          </CardDescription>
        </CardHeader>

        <CardContent className="p-5 sm:p-6">
          <form onSubmit={handleSubmitProfile} noValidate className="space-y-6">
            {/* Required Identity & Emergency Contact Fields */}
            <fieldset className="space-y-4">
              <legend className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Required Day-1 Information
              </legend>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pre-legal-full-name"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Legal Full Name{" "}
                    <span className="text-destructive" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="pre-legal-full-name"
                    type="text"
                    autoComplete="name"
                    required
                    value={draft.legalFullName}
                    onChange={(e) =>
                      updateField("legalFullName", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.legalFullName)}
                    aria-describedby={
                      fieldErrors.legalFullName
                        ? "pre-legal-full-name-error"
                        : "pre-legal-full-name-hint"
                    }
                    placeholder="e.g., Katrina Morales"
                    className={INPUT_CLASS}
                  />
                  {fieldErrors.legalFullName ? (
                    <p
                      id="pre-legal-full-name-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.legalFullName}
                    </p>
                  ) : (
                    <p
                      id="pre-legal-full-name-hint"
                      className="text-[11px] text-muted-foreground"
                    >
                      Matches your government-issued ID and auto-fills every
                      Day-1 agreement.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pre-residential-address"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Current Residential Address{" "}
                    <span className="text-destructive" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="pre-residential-address"
                    type="text"
                    autoComplete="street-address"
                    required
                    value={draft.residentialAddress}
                    onChange={(e) =>
                      updateField("residentialAddress", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.residentialAddress)}
                    aria-describedby={
                      fieldErrors.residentialAddress
                        ? "pre-residential-address-error"
                        : undefined
                    }
                    placeholder="Unit / Street, Barangay, City, Postal Code"
                    className={INPUT_CLASS}
                  />
                  {fieldErrors.residentialAddress && (
                    <p
                      id="pre-residential-address-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.residentialAddress}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-emergency-name"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Emergency Contact Name{" "}
                    <span className="text-destructive" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="pre-emergency-name"
                    type="text"
                    required
                    value={draft.emergencyContactName}
                    onChange={(e) =>
                      updateField("emergencyContactName", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.emergencyContactName)}
                    aria-describedby={
                      fieldErrors.emergencyContactName
                        ? "pre-emergency-name-error"
                        : undefined
                    }
                    placeholder="Full name of next of kin"
                    className={INPUT_CLASS}
                  />
                  {fieldErrors.emergencyContactName && (
                    <p
                      id="pre-emergency-name-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.emergencyContactName}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-emergency-phone"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Emergency Contact Phone{" "}
                    <span className="text-destructive" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <input
                    id="pre-emergency-phone"
                    type="tel"
                    autoComplete="tel"
                    required
                    value={draft.emergencyContactPhone}
                    onChange={(e) =>
                      updateField("emergencyContactPhone", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.emergencyContactPhone)}
                    aria-describedby={
                      fieldErrors.emergencyContactPhone
                        ? "pre-emergency-phone-error"
                        : undefined
                    }
                    placeholder="+63 900 000 0101"
                    className={INPUT_CLASS}
                  />
                  {fieldErrors.emergencyContactPhone && (
                    <p
                      id="pre-emergency-phone-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.emergencyContactPhone}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            <Separator className="bg-border/60" />

            {/* Optional Statutory Reference Numbers */}
            <fieldset className="space-y-4">
              <legend className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Optional Statutory Reference Numbers (PH or Global Remote)
              </legend>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-sss-number"
                    className="block text-xs font-semibold text-foreground"
                  >
                    SSS Number (Optional)
                  </label>
                  <input
                    id="pre-sss-number"
                    type="text"
                    value={draft.sssNumber}
                    onChange={(e) => updateField("sssNumber", e.target.value)}
                    aria-invalid={Boolean(fieldErrors.sssNumber)}
                    aria-describedby={
                      fieldErrors.sssNumber ? "pre-sss-error" : "pre-sss-hint"
                    }
                    placeholder="SSS-00-0000000-0"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                  {fieldErrors.sssNumber ? (
                    <p
                      id="pre-sss-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.sssNumber}
                    </p>
                  ) : (
                    <p
                      id="pre-sss-hint"
                      className="text-[11px] text-muted-foreground"
                    >
                      Format: SSS-00-0000000-0
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-philhealth-number"
                    className="block text-xs font-semibold text-foreground"
                  >
                    PhilHealth Number (Optional)
                  </label>
                  <input
                    id="pre-philhealth-number"
                    type="text"
                    value={draft.philHealthNumber}
                    onChange={(e) =>
                      updateField("philHealthNumber", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.philHealthNumber)}
                    aria-describedby={
                      fieldErrors.philHealthNumber
                        ? "pre-philhealth-error"
                        : "pre-philhealth-hint"
                    }
                    placeholder="PHIC-00-000000000-0"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                  {fieldErrors.philHealthNumber ? (
                    <p
                      id="pre-philhealth-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.philHealthNumber}
                    </p>
                  ) : (
                    <p
                      id="pre-philhealth-hint"
                      className="text-[11px] text-muted-foreground"
                    >
                      Format: PHIC-00-000000000-0
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-pagibig-number"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Pag-IBIG / HDMF MID (Optional)
                  </label>
                  <input
                    id="pre-pagibig-number"
                    type="text"
                    value={draft.pagIbigNumber}
                    onChange={(e) =>
                      updateField("pagIbigNumber", e.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.pagIbigNumber)}
                    aria-describedby={
                      fieldErrors.pagIbigNumber
                        ? "pre-pagibig-error"
                        : "pre-pagibig-hint"
                    }
                    placeholder="HDMF-0000-0000-0000"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                  {fieldErrors.pagIbigNumber ? (
                    <p
                      id="pre-pagibig-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.pagIbigNumber}
                    </p>
                  ) : (
                    <p
                      id="pre-pagibig-hint"
                      className="text-[11px] text-muted-foreground"
                    >
                      Format: HDMF-0000-0000-0000
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pre-tin-number"
                    className="block text-xs font-semibold text-foreground"
                  >
                    BIR TIN (Optional)
                  </label>
                  <input
                    id="pre-tin-number"
                    type="text"
                    value={draft.tinNumber}
                    onChange={(e) => updateField("tinNumber", e.target.value)}
                    aria-invalid={Boolean(fieldErrors.tinNumber)}
                    aria-describedby={
                      fieldErrors.tinNumber ? "pre-tin-error" : "pre-tin-hint"
                    }
                    placeholder="TIN-000-000-000-000"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                  {fieldErrors.tinNumber ? (
                    <p
                      id="pre-tin-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.tinNumber}
                    </p>
                  ) : (
                    <p
                      id="pre-tin-hint"
                      className="text-[11px] text-muted-foreground"
                    >
                      Format: TIN-000-000-000-000
                    </p>
                  )}
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pre-global-tax-id"
                    className="block text-xs font-semibold text-foreground"
                  >
                    Global Tax Identifier (Optional — International Remote Hires)
                  </label>
                  <input
                    id="pre-global-tax-id"
                    type="text"
                    value={draft.globalTaxId}
                    onChange={(e) => updateField("globalTaxId", e.target.value)}
                    aria-invalid={Boolean(fieldErrors.globalTaxId)}
                    aria-describedby={
                      fieldErrors.globalTaxId
                        ? "pre-global-tax-error"
                        : undefined
                    }
                    placeholder="e.g., TAX-REMOTE-0001"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                  {fieldErrors.globalTaxId && (
                    <p
                      id="pre-global-tax-error"
                      role="alert"
                      className="text-xs font-medium text-destructive"
                    >
                      {fieldErrors.globalTaxId}
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            <div className="flex flex-col gap-3 border-t border-border/60 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-muted-foreground">
                {candidate.profileUpdatedAtUtc
                  ? `Last saved: ${candidate.profileUpdatedAtUtc}`
                  : "Not yet saved in this session."}
              </p>
              <Button
                type="submit"
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-sm font-semibold"
              >
                <Save className="size-4" aria-hidden="true" />
                <span>Save Single-Entry Profile</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Inline NIST SP 800-63B-4 >= 15-Char Single-Factor Passphrase Rule Verifier */}
      <Card className="border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="border-b border-border/60 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound
                className="size-4 text-brand-teal"
                aria-hidden="true"
              />
              <CardTitle>
                <h2 className="font-heading text-base font-semibold text-foreground">
                  Test NIST SP 800-63B-4 Passphrase Rule (&gt;= 15 Characters)
                </h2>
              </CardTitle>
            </div>
            <Badge
              variant="outline"
              className="rounded-full font-mono text-[11px]"
            >
              Single-Factor Candidate Policy
            </Badge>
          </div>
          <CardDescription className="text-xs leading-relaxed text-muted-foreground">
            Pre-boarding accounts use single-factor passphrases with a strict
            15-character minimum, up to 128 characters, full spaces and Unicode
            support, breached-password screening, and zero arbitrary symbol or
            uppercase composition rules.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 p-5 sm:p-6">
          <div className="space-y-2">
            <label
              htmlFor="pre-passphrase-tester"
              className="block text-xs font-semibold text-foreground"
            >
              Candidate Passphrase Preview Input
            </label>
            <input
              id="pre-passphrase-tester"
              type="text"
              value={passphraseInput}
              onChange={(e) => setPassphraseInput(e.target.value)}
              aria-describedby="pre-passphrase-status"
              placeholder="Type a 15+ character phrase with spaces or Unicode..."
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {PASSPHRASE_TEST_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant="outline"
                onClick={() => setPassphraseInput(preset.value)}
                className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground hover:bg-surface-subtle"
              >
                {preset.label}
              </Button>
            ))}
          </div>

          <div
            id="pre-passphrase-status"
            aria-live="polite"
            className="space-y-2.5 rounded-xl border border-border/70 bg-surface-subtle/60 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                {passphraseInput.length === 0 ? (
                  <ShieldAlert
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : passphraseResult.valid ? (
                  <ShieldCheck
                    className="size-4 text-status-working-fg"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="size-4 text-status-overbreak-fg"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {passphraseInput.length === 0
                    ? "Enter or select a sample passphrase to verify policy rules"
                    : passphraseResult.valid
                      ? "Accepted — Meets NIST SP 800-63B-4 Single-Factor Policy"
                      : "Rejected — Does Not Meet Single-Factor Policy"}
                </span>
              </span>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {passphraseResult.characterCount} / {passphraseResult.minLength}
                + chars
              </span>
            </div>

            <ul className="space-y-1.5 text-xs">
              {passphraseResult.rules.map((rule) => (
                <li
                  key={rule.id}
                  className={cn(
                    "flex items-center gap-2",
                    rule.passed
                      ? "font-medium text-status-working-fg"
                      : "text-muted-foreground"
                  )}
                >
                  {rule.passed ? (
                    <CheckCircle2
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="size-3.5 shrink-0 text-status-overbreak-fg"
                      aria-hidden="true"
                    />
                  )}
                  <span>{rule.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
