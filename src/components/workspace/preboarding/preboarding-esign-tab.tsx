"use client";

import * as React from "react";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  FileSignature,
  Lock,
  Printer,
  Scale,
  ShieldAlert,
  ShieldCheck,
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
import { Separator } from "@/components/ui/separator";
import type { PreBoardingPortalNotice } from "@/components/workspace/preboarding/preboarding-portal-shell";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import type { WorkspacePreBoardingHire } from "@/lib/fixtures/workspace-hr-ops";
import type {
  PreBoardingCandidateRecord,
  PreBoardingEsignEnvelope,
} from "@/lib/fixtures/workspace-preboarding";
import { cn } from "@/lib/utils";
import {
  interpolateDay1Template,
  isCandidateProfileComplete,
  validatePreBoardingEsign,
} from "@/lib/workspace/preboarding";

export interface PreBoardingEsignTabProps {
  readonly hire: WorkspacePreBoardingHire;
  readonly candidate: PreBoardingCandidateRecord;
  readonly onGoToProfile: () => void;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

interface SignEnvelopeDialogBodyProps {
  readonly hire: WorkspacePreBoardingHire;
  readonly candidate: PreBoardingCandidateRecord;
  readonly envelope: PreBoardingEsignEnvelope;
  readonly renderedDocument: string;
  readonly onClose: () => void;
  readonly onNotify: (notice: PreBoardingPortalNotice) => void;
}

/**
 * Tier-1 RA 8792 Signing Dialog Body.
 * Compliance UX Lock: Consent checkbox ALWAYS initializes `checked={false}`
 * (NPC Advisory 2025-02 / RA 10173).
 */
function SignEnvelopeDialogBody({
  hire,
  candidate,
  envelope,
  renderedDocument,
  onClose,
  onNotify,
}: SignEnvelopeDialogBodyProps) {
  const { signPreBoardingEnvelope } = useWorkspaceState();

  // Compliance UX lock: strictly pre-unchecked (checked={false})
  const [consentChecked, setConsentChecked] = React.useState(false);
  const [typedSignature, setTypedSignature] = React.useState(
    () => candidate.profile.legalFullName || hire.emp_legal_full_name
  );
  const [dialogError, setDialogError] = React.useState<{
    readonly code?: string;
    readonly message: string;
  } | null>(null);

  const handleConfirmSign = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = signPreBoardingEnvelope(hire.pre_emp_id, envelope.env_id, {
      consentChecked,
      typedSignature,
    });

    if (!result.ok) {
      setDialogError({ code: result.code, message: result.message });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setDialogError(null);
    onNotify({
      tone: "success",
      message: result.message,
    });
    onClose();
  };

  return (
    <form onSubmit={handleConfirmSign} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{envelope.title}</DialogTitle>
        <DialogDescription className="text-xs leading-relaxed">
          Tier-1 RA 8792 Electronic Signature · Template{" "}
          <code className="font-mono">{envelope.tpl_code}</code> (
          {envelope.tpl_version}) · 4-Year Civil Code Retention
        </DialogDescription>
      </DialogHeader>

      {dialogError && (
        <div
          role="alert"
          className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs leading-relaxed font-medium text-status-overbreak-fg"
        >
          {dialogError.code && (
            <span className="mb-1 inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              {dialogError.code}
            </span>
          )}
          <p>{dialogError.message}</p>
        </div>
      )}

      {/* Auto-filled Document Body Preview */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-foreground">
          Auto-Filled Agreement Preview
        </p>
        <div
          tabIndex={0}
          aria-label={`${envelope.title} document preview`}
          className="max-h-56 overflow-y-auto rounded-xl border border-border/80 bg-surface-subtle/60 p-3.5 font-sans text-xs leading-relaxed whitespace-pre-wrap text-foreground"
        >
          {renderedDocument}
        </div>
      </div>

      {/* Explicit Pre-Unchecked NPC Advisory 2025-02 Consent Checkbox */}
      <div className="rounded-xl border border-border/80 bg-card p-3.5">
        <div className="flex items-start gap-3">
          <Checkbox
            id="pre-esign-consent-checkbox"
            checked={consentChecked}
            onCheckedChange={(checked) => setConsentChecked(checked === true)}
            className="mt-0.5 size-5"
          />
          <label
            htmlFor="pre-esign-consent-checkbox"
            className="cursor-pointer text-xs leading-relaxed text-foreground"
          >
            I have read this auto-filled document and affirmatively consent to
            execute it electronically under{" "}
            <strong>RA 8792 (Electronic Commerce Act)</strong> and{" "}
            <strong>RA 10173 / NPC Advisory 2025-02</strong>, locking a
            tamper-evident SHA-256 receipt in my 201 dossier.
          </label>
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="pre-esign-typed-signature"
          className="block text-xs font-semibold text-foreground"
        >
          Typed Full Legal Signature{" "}
          <span className="text-destructive" aria-hidden="true">
            *
          </span>
        </label>
        <input
          id="pre-esign-typed-signature"
          type="text"
          value={typedSignature}
          onChange={(e) => setTypedSignature(e.target.value)}
          placeholder="Type your legal full name"
          className={cn(INPUT_CLASS, "font-medium")}
        />
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
        >
          <FileSignature className="size-4" aria-hidden="true" />
          <span>Sign &amp; Seal Document</span>
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Tab 3 — Day-1 Packet & RA 8792 Electronic Signature
 * + Tier-2 SC A.M. No. 24-10-14-SC Notarization Hard-Block Guardrail (409).
 */
export function PreBoardingEsignTab({
  hire,
  candidate,
  onGoToProfile,
  onNotify,
}: PreBoardingEsignTabProps) {
  const { organization } = useWorkspaceState();

  const [signingEnvelopeId, setSigningEnvelopeId] = React.useState<
    string | null
  >(null);
  const [certEnvelopeId, setCertEnvelopeId] = React.useState<string | null>(
    null
  );
  const [enfProbeResult, setEnfProbeResult] = React.useState<{
    readonly code: string;
    readonly message: string;
  } | null>(null);

  const profileComplete = isCandidateProfileComplete(candidate.profile);

  const tier1Envelopes = React.useMemo(
    () =>
      candidate.envelopes.filter(
        (env) => env.tpl_requires_esign && !env.tpl_requires_notarization
      ),
    [candidate.envelopes]
  );

  const tier2Envelopes = React.useMemo(
    () => candidate.envelopes.filter((env) => env.tpl_requires_notarization),
    [candidate.envelopes]
  );

  const resolveEnvelopeBody = React.useCallback(
    (env: PreBoardingEsignEnvelope): string => {
      if (env.esg_certificate !== null && env.renderedBody) {
        return env.renderedBody;
      }
      if (env.renderedBody) {
        return env.renderedBody;
      }
      return interpolateDay1Template({
        templateBody: env.templateBody,
        profile: candidate.profile,
        hire,
        orgName: organization.org_name,
        lockedCriteria: env.lockedCriteriaSnapshot,
        lockedCriteriaSha256: env.ppl_locked_criteria_sha256,
      });
    },
    [candidate.profile, hire, organization.org_name]
  );

  const signingEnvelope = signingEnvelopeId
    ? (candidate.envelopes.find((env) => env.env_id === signingEnvelopeId) ??
      null)
    : null;

  const certEnvelope = certEnvelopeId
    ? (candidate.envelopes.find((env) => env.env_id === certEnvelopeId) ?? null)
    : null;

  const handleTestTier2EnfBlock409 = (envelope: PreBoardingEsignEnvelope) => {
    const result = validatePreBoardingEsign({
      envelope,
      profileComplete: true,
      consentChecked: true,
      typedSignature: candidate.profile.legalFullName || hire.emp_legal_full_name,
      signedAtIso: "2026-12-12T08:00:00Z",
      signerEmail: hire.emp_personal_email,
      hireId: hire.pre_emp_id,
      preStatus: candidate.pre_status,
    });

    if (!result.ok) {
      setEnfProbeResult({ code: result.code, message: result.message });
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Incomplete Profile Banner */}
      {!profileComplete && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-status-break-border bg-status-break-bg p-4 text-status-break-fg sm:flex-row sm:items-center sm:justify-between sm:p-5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-5 shrink-0"
              aria-hidden="true"
            />
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-semibold">
                Complete Your Single-Entry Profile Before Signing
                (422_PROFILE_INCOMPLETE)
              </p>
              <p>
                Legal name, residential address, and emergency contact details
                are required so every Day-1 agreement auto-fills accurately.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onGoToProfile}
            className="min-h-11 min-w-11 shrink-0 scroll-mt-24 rounded-lg border-status-break-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-surface-subtle"
          >
            Complete Profile
          </Button>
        </div>
      )}

      {/* Tier-1 RA 8792 Day-1 Envelopes */}
      <section aria-labelledby="tier1-packet-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id="tier1-packet-heading"
              className="font-heading text-lg font-semibold text-foreground"
            >
              Tier-1 RA 8792 Day-1 Signing Packet
            </h2>
            <p className="text-xs text-muted-foreground">
              Auto-filled from your Single-Entry Profile. Signed agreements are
              cryptographically sealed and archived under 4-year Civil Code
              retention.
            </p>
          </div>
          <Badge
            variant="secondary"
            className="w-fit rounded-full border border-brand-indigo/30 bg-brand-indigo-subtle px-3 py-1 font-mono text-xs font-semibold text-brand-indigo"
          >
            {tier1Envelopes.filter((e) => e.esg_certificate !== null).length} /{" "}
            {tier1Envelopes.length} Signed
          </Badge>
        </div>

        <div className="space-y-4">
          {tier1Envelopes.map((env) => {
            const isSigned = env.esg_certificate !== null;
            const renderedPreview = resolveEnvelopeBody(env);

            return (
              <Card
                key={env.env_id}
                className={cn(
                  "border bg-card shadow-xs ring-0",
                  isSigned
                    ? "border-status-working-border/80"
                    : "border-border/80"
                )}
              >
                <CardHeader className="border-b border-border/60 p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                            isSigned
                              ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                              : "border-brand-indigo/30 bg-primary-subtle text-brand-indigo"
                          )}
                        >
                          {isSigned ? (
                            <CheckCircle2
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileSignature
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          )}
                          <span>
                            {isSigned
                              ? "Signed · Frozen SHA-256"
                              : "Ready for RA 8792 E-Sign"}
                          </span>
                        </Badge>
                        <Badge
                          variant="outline"
                          className="rounded-full font-mono text-[10px]"
                        >
                          {env.tpl_code} · {env.tpl_version}
                        </Badge>
                      </div>

                      <CardTitle>
                        <h3 className="text-base font-semibold text-foreground">
                          {env.title}
                        </h3>
                      </CardTitle>
                      <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                        {env.summary}
                      </CardDescription>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {isSigned ? (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setCertEnvelopeId(env.env_id)}
                          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg border-status-working-border bg-card px-4 text-xs font-semibold text-status-working-fg hover:bg-status-working-bg sm:w-auto"
                        >
                          <Award className="size-4" aria-hidden="true" />
                          <span>Certificate of Completion</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          onClick={() => setSigningEnvelopeId(env.env_id)}
                          className="min-h-11 min-w-11 w-full scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:w-auto"
                        >
                          <FileSignature className="size-4" aria-hidden="true" />
                          <span>Review &amp; Sign</span>
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 p-4 sm:p-5">
                  {/* Immutable Day-1 Regularization Criteria Preview */}
                  {env.lockedCriteriaSnapshot && (
                    <div className="space-y-2 rounded-xl border border-brand-indigo/25 bg-brand-indigo-subtle/40 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-indigo">
                          <Lock className="size-3.5" aria-hidden="true" />
                          <span>
                            Immutable Day-1 Regularization Rubric (
                            {env.lockedCriteriaSnapshot.rubricVersion})
                          </span>
                        </span>
                        {env.ppl_locked_criteria_sha256 && (
                          <code className="rounded bg-card px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground">
                            ppl_locked_criteria_sha256:{" "}
                            {env.ppl_locked_criteria_sha256}
                          </code>
                        )}
                      </div>
                      <ul className="space-y-1.5 text-xs text-foreground">
                        {env.lockedCriteriaSnapshot.items.map((item) => (
                          <li
                            key={item.criterionCode}
                            className="flex flex-col gap-0.5 rounded-lg bg-card/80 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <span className="font-medium">
                              <span className="font-mono text-[11px] text-brand-teal">
                                [{item.criterionCode}]
                              </span>{" "}
                              {item.domain} — {item.targetMetric}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
                              {item.weightPercent}%
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Auto-Filled Excerpt */}
                  <div className="rounded-xl border border-border/70 bg-surface-subtle/50 p-3.5 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {renderedPreview}
                  </div>

                  {env.esg_certificate && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium text-status-working-fg">
                        <ShieldCheck className="size-3.5" aria-hidden="true" />
                        Signed by {env.esg_certificate.esg_typed_signature}
                      </span>
                      <span className="font-mono">
                        {env.esg_certificate.esg_signed_at}
                      </span>
                      <span className="font-mono text-foreground">
                        {env.esg_certificate.esg_pdf_sha256_hash}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <Separator className="bg-border/80" />

      {/* Tier-2 Notarization Reference Item (SC A.M. No. 24-10-14-SC) */}
      <section aria-labelledby="tier2-enf-heading" className="space-y-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="size-4 text-status-break-fg" aria-hidden="true" />
            <h2
              id="tier2-enf-heading"
              className="font-heading text-lg font-semibold text-foreground"
            >
              Tier-2 Notarization-Bound Instruments (SC A.M. No. 24-10-14-SC)
            </h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Instruments requiring public notarization cannot be executed through
            native RA 8792 electronic signature.
          </p>
        </div>

        {tier2Envelopes.map((env) => (
          <Card
            key={env.env_id}
            className="border border-status-break-border bg-card shadow-xs ring-0"
          >
            <CardHeader className="space-y-3 p-4 sm:p-5">
              {/* Unremovable SC A.M. No. 24-10-14-SC Statutory Banner */}
              <div
                role="note"
                className="flex items-start gap-2.5 rounded-xl border border-status-break-border bg-status-break-bg p-3.5 text-xs leading-relaxed text-status-break-fg"
              >
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold">
                    SC A.M. No. 24-10-14-SC Statutory Notarization Handoff
                    Required
                  </p>
                  <p>
                    Because{" "}
                    <code className="rounded bg-card/80 px-1 py-0.5 font-mono text-[11px] font-semibold">
                      tpl_requires_notarization = true
                    </code>
                    , native Tier-1 RA 8792 e-sign is permanently disabled.
                    Complete notarization physically before a Notary Public or
                    through a Supreme Court-accredited Electronic Notarization
                    Facility (ENF:{" "}
                    <strong>
                      {env.esg_enf_accredited_providers.join(", ")}
                    </strong>
                    ), then provide the sealed QR PDF/A copy to HR for verified
                    201 archival.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant="secondary"
                      className="rounded-full border border-status-break-border bg-status-break-bg px-2.5 py-0.5 font-mono text-[10px] font-semibold text-status-break-fg"
                    >
                      TIER_2_SC_ENF · Notarization Required
                    </Badge>
                    <Badge
                      variant="outline"
                      className="rounded-full font-mono text-[10px]"
                    >
                      {env.tpl_code}
                    </Badge>
                  </div>
                  <CardTitle>
                    <h3 className="text-base font-semibold text-foreground">
                      {env.title}
                    </h3>
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                    {env.summary}
                  </CardDescription>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Button
                    type="button"
                    disabled
                    className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
                  >
                    <Lock className="mr-1.5 size-3.5" aria-hidden="true" />
                    <span>Native E-Sign Disabled</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => handleTestTier2EnfBlock409(env)}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3.5 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    <span>Test Native E-Sign Block (409)</span>
                  </Button>
                </div>
              </div>

              {enfProbeResult && (
                <div
                  role="alert"
                  className="rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs leading-relaxed font-medium text-status-overbreak-fg"
                >
                  <span className="mr-2 inline-block rounded bg-card/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                    {enfProbeResult.code}
                  </span>
                  <span>{enfProbeResult.message}</span>
                </div>
              )}
            </CardHeader>
          </Card>
        ))}
      </section>

      {/* Tier-1 Signing Dialog */}
      <Dialog
        open={signingEnvelope !== null}
        onOpenChange={(open) => {
          if (!open) setSigningEnvelopeId(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          {signingEnvelope && (
            <SignEnvelopeDialogBody
              key={signingEnvelope.env_id}
              hire={hire}
              candidate={candidate}
              envelope={signingEnvelope}
              renderedDocument={resolveEnvelopeBody(signingEnvelope)}
              onClose={() => setSigningEnvelopeId(null)}
              onNotify={onNotify}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Printable Certificate of Completion Dialog */}
      <Dialog
        open={certEnvelope !== null && certEnvelope.esg_certificate !== null}
        onOpenChange={(open) => {
          if (!open) setCertEnvelopeId(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {certEnvelope && certEnvelope.esg_certificate && (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Award
                    className="size-5 text-status-working-fg"
                    aria-hidden="true"
                  />
                  <span>RA 8792 Certificate of Completion</span>
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed">
                  Tamper-evident electronic execution receipt sealed for{" "}
                  <strong className="text-foreground">
                    {certEnvelope.title}
                  </strong>
                  .
                </DialogDescription>
              </DialogHeader>

              <dl className="divide-y divide-border/60 rounded-xl border border-border/70 bg-surface-subtle/50 px-4 text-xs">
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Envelope Reference
                  </dt>
                  <dd className="font-mono font-semibold text-foreground">
                    {certEnvelope.esg_certificate.esg_id}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Typed Legal Signature
                  </dt>
                  <dd className="font-semibold text-foreground">
                    {certEnvelope.esg_certificate.esg_typed_signature}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Signer Email (esg_signer_email)
                  </dt>
                  <dd className="font-mono text-foreground">
                    {certEnvelope.esg_certificate.esg_signer_email}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Executed At (UTC)
                  </dt>
                  <dd className="font-mono text-foreground">
                    {certEnvelope.esg_certificate.esg_signed_at}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Template &amp; Version
                  </dt>
                  <dd className="font-mono text-foreground">
                    {certEnvelope.esg_certificate.esg_tpl_code} ·{" "}
                    {certEnvelope.esg_certificate.esg_tpl_version}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    SHA-256 Digest (esg_pdf_sha256_hash)
                  </dt>
                  <dd className="font-mono font-semibold text-brand-indigo">
                    {certEnvelope.esg_certificate.esg_pdf_sha256_hash}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Client Network &amp; Agent
                  </dt>
                  <dd className="font-mono text-[11px] text-foreground sm:text-right">
                    {certEnvelope.esg_certificate.esg_signer_ip_address} ·{" "}
                    {certEnvelope.esg_certificate.esg_signer_user_agent}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
                  <dt className="font-medium text-muted-foreground">
                    Statutory Basis
                  </dt>
                  <dd className="text-foreground sm:text-right">
                    {certEnvelope.esg_certificate.esg_statutory_basis}
                  </dd>
                </div>
              </dl>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.print()}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
                >
                  <Printer className="size-4" aria-hidden="true" />
                  <span>Print Certificate</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => setCertEnvelopeId(null)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg px-4 text-xs font-semibold"
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
