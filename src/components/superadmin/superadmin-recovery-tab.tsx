"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  FileCheck2,
  Globe,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  useSuperadminState,
  type SuperadminControlNotice,
} from "@/components/superadmin/superadmin-state-provider";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  SAMPLE_RECOVERY_LEGAL_PROOF,
  type PlatformTenantRecord,
} from "@/lib/fixtures/superadmin";
import type { HostileRecoveryAtomicReceipt } from "@/lib/superadmin/control-plane";
import { computeDeterministicSha256Preview } from "@/lib/workspace/self-service";

export interface SuperadminRecoveryTabProps {
  readonly onNotice: (notice: SuperadminControlNotice) => void;
}

function defaultSuccessorForTenant(tenant: PlatformTenantRecord | undefined): string {
  if (!tenant?.domain.dmn_hostname) return "";
  return `board.chair@${tenant.domain.dmn_hostname}`;
}

export function SuperadminRecoveryTab({ onNotice }: SuperadminRecoveryTabProps) {
  const {
    tenants,
    referenceNowIsoUtc,
    issueTenantRecoveryToken,
    verifyTenantRecoveryDns,
    executeDualProofRecovery,
  } = useSuperadminState();

  // Pre-select Mactan Peak Support Corp. (works for both fixture IDs and live Postgres UUIDs)
  const [selectedOrgId, setSelectedOrgId] = React.useState<string>("org-mactanbpo");

  const selectedTenant =
    tenants.find((t) => t.org_id === selectedOrgId) ??
    tenants.find((t) => t.org_slug === "mactanpeak") ??
    tenants.find(
      (t) => t.domain.dmn_status === "VERIFIED" && !t.org_is_sandbox
    ) ??
    tenants[0];

  // Step 1: Legal Proof inputs
  const [boardResolutionRef, setBoardResolutionRef] = React.useState<string>(
    SAMPLE_RECOVERY_LEGAL_PROOF.boardResolutionRef
  );
  const [legalProofSha256, setLegalProofSha256] = React.useState<string>(
    SAMPLE_RECOVERY_LEGAL_PROOF.legalProofSha256
  );
  const [notaryCommissionNo, setNotaryCommissionNo] = React.useState<string>(
    SAMPLE_RECOVERY_LEGAL_PROOF.notaryCommissionNo
  );
  const [edstReference, setEdstReference] = React.useState<string>(
    SAMPLE_RECOVERY_LEGAL_PROOF.edstReference
  );

  // Step 2: Technical Proof (_recovery.<dmn_hostname> DNS TXT)
  const [observedTxtValue, setObservedTxtValue] = React.useState<string>("");
  const [copiedToken, setCopiedToken] = React.useState(false);

  // Step 3: Board Successor & Attestation (confirmationChecked ALWAYS initializes false)
  const [successorEmail, setSuccessorEmail] = React.useState<string>(
    "board.chair@mactanpeak.example"
  );
  const [recoveryReason, setRecoveryReason] = React.useState<string>(
    "Sole ORG_OWNER departed hostily; notarized Board Resolution and live _recovery DNS TXT verified."
  );
  const [confirmationChecked, setConfirmationChecked] = React.useState(false);
  const [latestReceipt, setLatestReceipt] =
    React.useState<HostileRecoveryAtomicReceipt | null>(null);

  const tenantSelectItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const tenant of tenants) {
      const domainLabel = tenant.domain.dmn_hostname
        ? `${tenant.domain.dmn_hostname} (${tenant.domain.dmn_status})`
        : "No Verified Domain";
      map[tenant.org_id] = `${tenant.org_name} · ${domainLabel}`;
    }
    return map;
  }, [tenants]);

  const handleTenantSelect = (nextOrgId: string) => {
    if (!nextOrgId) return;
    setSelectedOrgId(nextOrgId);
    const nextTenant = tenants.find((t) => t.org_id === nextOrgId);
    setObservedTxtValue(nextTenant?.domain.dmn_recovery_token ?? "");
    setSuccessorEmail(defaultSuccessorForTenant(nextTenant));
    setConfirmationChecked(false);
    setCopiedToken(false);
    setLatestReceipt(null);
  };

  if (!selectedTenant) {
    return null;
  }

  const activeToken = selectedTenant.domain.dmn_recovery_token;
  const activeTxtHost =
    selectedTenant.domain.dmn_recovery_txt_host ??
    (selectedTenant.domain.dmn_hostname
      ? `_recovery.${selectedTenant.domain.dmn_hostname}`
      : "Unavailable (no verified corporate domain)");
  const dnsVerifiedAt = selectedTenant.domain.dmn_recovery_dns_verified_at_utc;

  const handleComputeDigestPreview = () => {
    const digest = computeDeterministicSha256Preview(
      `${boardResolutionRef.trim() || "BOARD-RES"}|${selectedTenant.domain.dmn_hostname ?? selectedTenant.org_slug}|${notaryCommissionNo.trim() || "NOTARY"}|${edstReference.trim() || "EDST"}`
    );
    setLegalProofSha256(digest);
    onNotice({
      tone: "neutral",
      message: `Computed deterministic SHA-256 preview (${digest}) from notarized instrument metadata with zero R2 file upload.`,
    });
  };

  const handleIssueToken = async () => {
    const result = await issueTenantRecoveryToken(selectedTenant.org_id);
    if (!result.ok) {
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    if (result.token) {
      setObservedTxtValue(result.token);
    }
    setCopiedToken(false);
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditId,
      message: result.message,
    });
  };

  const handleCopyDnsRecord = () => {
    if (!activeToken) return;
    const recordLine = `${activeTxtHost} IN TXT "${activeToken}"`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(recordLine);
    }
    setCopiedToken(true);
    onNotice({
      tone: "neutral",
      message: `Copied DNS TXT record (${recordLine}) to clipboard.`,
    });
  };

  const handleVerifyLiveDns = async () => {
    const result = await verifyTenantRecoveryDns({
      orgId: selectedTenant.org_id,
      observedTxtValue,
    });
    if (!result.ok) {
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditId,
      message: result.message,
    });
  };

  const handleProbeMissingLegalProof = async () => {
    const result = await executeDualProofRecovery({
      orgId: selectedTenant.org_id,
      legalProof: {
        boardResolutionRef: "",
        legalProofSha256: "",
        notaryCommissionNo: "",
        edstReference: "",
      },
      dnsProof: {
        dnsTxtVerified: Boolean(dnsVerifiedAt),
        observedTxtValue: activeToken ?? "",
        dnsVerifiedAtUtc: dnsVerifiedAt,
      },
      successor: { email: successorEmail },
      reason: recoveryReason,
      confirmationChecked: true,
    });
    onNotice({
      tone: result.ok ? "success" : "error",
      httpStatus: result.httpStatus,
      code: result.code,
      message: result.message,
    });
  };

  const handleProbeMissingDnsProof = async () => {
    const result = await executeDualProofRecovery({
      orgId: selectedTenant.org_id,
      legalProof: {
        boardResolutionRef,
        legalProofSha256,
        notaryCommissionNo,
        edstReference,
      },
      dnsProof: {
        dnsTxtVerified: false,
        observedTxtValue: "",
        dnsVerifiedAtUtc: null,
      },
      successor: { email: successorEmail },
      reason: recoveryReason,
      confirmationChecked: true,
    });
    onNotice({
      tone: result.ok ? "success" : "error",
      httpStatus: result.httpStatus,
      code: result.code,
      message: result.message,
    });
  };

  const handleProbeExpired15mToken = async () => {
    const baseExpiryMs = selectedTenant.domain.dmn_recovery_expires_at
      ? Date.parse(selectedTenant.domain.dmn_recovery_expires_at)
      : Date.parse(referenceNowIsoUtc) + 15 * 60 * 1000;
    const simulatedExpiredNowUtc = new Date(baseExpiryMs + 60 * 1000)
      .toISOString()
      .replace(".000Z", "Z");

    const result = await executeDualProofRecovery({
      orgId: selectedTenant.org_id,
      legalProof: {
        boardResolutionRef,
        legalProofSha256,
        notaryCommissionNo,
        edstReference,
      },
      dnsProof: {
        dnsTxtVerified: true,
        observedTxtValue: activeToken ?? observedTxtValue,
        dnsVerifiedAtUtc: dnsVerifiedAt ?? referenceNowIsoUtc,
      },
      successor: { email: successorEmail },
      reason: recoveryReason,
      confirmationChecked: true,
      referenceNowIsoUtc: simulatedExpiredNowUtc,
    });

    onNotice({
      tone: result.ok ? "success" : "error",
      httpStatus: result.httpStatus,
      code: result.code,
      message: result.message,
    });
  };

  const handleExecuteTransfer = async (event: React.FormEvent) => {
    event.preventDefault();
    const result = await executeDualProofRecovery({
      orgId: selectedTenant.org_id,
      legalProof: {
        boardResolutionRef,
        legalProofSha256,
        notaryCommissionNo,
        edstReference,
      },
      dnsProof: {
        dnsTxtVerified: Boolean(dnsVerifiedAt),
        observedTxtValue,
        dnsVerifiedAtUtc: dnsVerifiedAt,
      },
      successor: { email: successorEmail },
      reason: recoveryReason,
      confirmationChecked,
    });

    if (!result.ok) {
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    if (result.receipt) {
      setLatestReceipt(result.receipt);
    }
    setConfirmationChecked(false);
    setObservedTxtValue("");
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditId,
      message: result.message,
    });
  };

  const handleReplayProbe = async () => {
    const result = await executeDualProofRecovery({
      orgId: selectedTenant.org_id,
      legalProof: {
        boardResolutionRef,
        legalProofSha256,
        notaryCommissionNo,
        edstReference,
      },
      dnsProof: {
        dnsTxtVerified: true,
        observedTxtValue: "loombrace-recovery-demo-replayed-01",
        dnsVerifiedAtUtc: referenceNowIsoUtc,
      },
      successor: {
        email: `backup.director@${selectedTenant.domain.dmn_hostname ?? "mactanpeak.example"}`,
      },
      reason: "Verification replay probe against cleared single-use DNS token.",
      confirmationChecked: true,
    });

    onNotice({
      tone: result.ok ? "success" : "error",
      httpStatus: result.httpStatus,
      code: result.code,
      message: result.message,
    });
  };

  return (
    <div className="space-y-5">
      {/* Runbook Header & Tenant Selector */}
      <Card className="border border-border bg-card">
        <CardHeader className="gap-4 border-b border-border pb-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="secondary"
                  className="rounded-full border border-primary/35 bg-primary-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-primary"
                >
                  E-03 / SEC-06 Runbook
                </Badge>
                <Badge
                  variant="outline"
                  className="rounded-full border-status-working-border bg-status-working-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-working-fg"
                >
                  Dual-Proof Mandatory · Zero R2 Binary Access
                </Badge>
              </div>
              <CardTitle className="text-base font-semibold text-foreground">
                Dual-Proof Hostile Sole-Owner Recovery
              </CardTitle>
              <CardDescription className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
                Transfers sole{" "}
                <code className="font-mono text-foreground">ORG_OWNER</code>{" "}
                authority only when both notarized Legal Proof and live 15-minute{" "}
                <code className="font-mono text-foreground">
                  _recovery.&lt;dmn_hostname&gt;
                </code>{" "}
                DNS TXT Technical Proof pass. Fails closed on unverified domains
                (412) and sandbox organizations (409).
              </CardDescription>
            </div>

            <div className="w-full space-y-1.5 lg:w-96">
              <label
                htmlFor="recovery-target-tenant"
                className="text-xs font-semibold text-foreground"
              >
                Target Organization
              </label>
              <Select
                items={tenantSelectItems}
                value={selectedTenant.org_id}
                onValueChange={(value) => {
                  if (value) handleTenantSelect(value);
                }}
              >
                <SelectTrigger
                  id="recovery-target-tenant"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map((tenant) => (
                    <SelectItem key={tenant.org_id} value={tenant.org_id}>
                      {tenantSelectItems[tenant.org_id]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Target Org Metadata Summary */}
          <dl className="grid gap-3 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-[11px] text-muted-foreground">
                Current Primary Owner
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                {selectedTenant.org_primary_owner_email}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">
                Corporate Domain Status
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                {selectedTenant.domain.dmn_hostname ?? "UNCONFIGURED"} (
                {selectedTenant.domain.dmn_status})
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">
                Owner Direct Reports / DPO Contact
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground">
                {selectedTenant.org_owner_direct_report_count} reports ·{" "}
                {selectedTenant.org_dpo_contact_email}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">
                Prior Session Revocations
              </dt>
              <dd className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">
                {selectedTenant.org_owner_session_revocation_count}
              </dd>
            </div>
          </dl>

          {/* Tier-2 ENF Notarization Handoff Banner (Law 5 Compliance UX Lock) */}
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-xl border border-brand-teal/40 bg-brand-teal-subtle/70 p-3.5 text-xs leading-relaxed text-accent-foreground"
          >
            <FileCheck2
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            <p>
              <strong>Tier-2 ENF Notarization Handoff (SC A.M. No. 24-10-14-SC):</strong>{" "}
              Board Resolutions and Secretary&apos;s Certificates cannot be
              self-signed via Tier-1 RA 8792 e-sign. Verify the physical or
              SC-accredited ENF notarized QR PDF/A offline and record only its
              deterministic SHA-256 digest and commission metadata below — zero
              tenant R2 binaries are accessed.
            </p>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 pt-5">
          {/* Step 1: Legal Proof */}
          <section
            aria-labelledby="recovery-step1-heading"
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-primary font-mono text-xs font-bold text-primary-foreground">
                  1
                </span>
                <h2
                  id="recovery-step1-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Legal Proof — Notarized Secretary&apos;s Certificate / Board
                  Resolution
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleComputeDigestPreview}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong px-3 text-xs font-medium"
                >
                  Compute SHA-256 Digest
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleProbeMissingLegalProof}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/40 px-3 text-xs font-semibold text-status-overbreak-fg"
                >
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  <span>Test Missing Legal Proof (412)</span>
                </Button>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-board-ref"
                  className="text-xs font-semibold text-foreground"
                >
                  Secretary&apos;s Certificate / Board Resolution Ref
                </label>
                <input
                  id="recovery-board-ref"
                  type="text"
                  value={boardResolutionRef}
                  onChange={(e) => setBoardResolutionRef(e.target.value)}
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-legal-sha256"
                  className="text-xs font-semibold text-foreground"
                >
                  legal_proof_sha256 Digest
                </label>
                <input
                  id="recovery-legal-sha256"
                  type="text"
                  value={legalProofSha256}
                  onChange={(e) => setLegalProofSha256(e.target.value)}
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-notary-no"
                  className="text-xs font-semibold text-foreground"
                >
                  Notary Commission Number
                </label>
                <input
                  id="recovery-notary-no"
                  type="text"
                  value={notaryCommissionNo}
                  onChange={(e) => setNotaryCommissionNo(e.target.value)}
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-edst-ref"
                  className="text-xs font-semibold text-foreground"
                >
                  eDST Documentary Stamp Ref
                </label>
                <input
                  id="recovery-edst-ref"
                  type="text"
                  value={edstReference}
                  onChange={(e) => setEdstReference(e.target.value)}
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                />
              </div>
            </div>
          </section>

          <Separator className="bg-border/60" />

          {/* Step 2: Technical Proof (_recovery.<dmn_hostname> DNS TXT) */}
          <section
            aria-labelledby="recovery-step2-heading"
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-primary font-mono text-xs font-bold text-primary-foreground">
                  2
                </span>
                <h2
                  id="recovery-step2-heading"
                  className="text-sm font-semibold text-foreground"
                >
                  Technical Proof — Single-Use 15-Minute DNS TXT Challenge
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  onClick={handleIssueToken}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-4 text-xs font-semibold"
                >
                  <KeyRound className="size-3.5" aria-hidden="true" />
                  <span>Issue 15m Recovery Token</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleProbeMissingDnsProof}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/40 px-3 text-xs font-semibold text-status-overbreak-fg"
                >
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  <span>Test Missing DNS Proof (412)</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleProbeExpired15mToken}
                  className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-break-border bg-status-break-bg/60 px-3 text-xs font-semibold text-status-break-fg"
                >
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  <span>Test Expired 15m Token (412)</span>
                </Button>
              </div>
            </div>

            <div className="grid gap-4 rounded-xl border border-border bg-surface-subtle/50 p-4 lg:grid-cols-2">
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    DNS TXT Host
                  </span>
                  <Badge
                    variant="outline"
                    className="rounded-full border-border font-mono text-[10px]"
                  >
                    TTL: 15 min
                  </Badge>
                </div>
                <p className="rounded-lg border border-border bg-card px-3 py-2 font-mono text-xs text-foreground">
                  {activeTxtHost}
                </p>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-semibold text-foreground">
                    Active dmn_recovery_token
                  </span>
                  {selectedTenant.domain.dmn_recovery_expires_at && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Expires: {selectedTenant.domain.dmn_recovery_expires_at}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 overflow-x-auto rounded-lg border border-border bg-card px-3 py-2 font-mono text-xs text-foreground">
                    {activeToken ?? "null (not issued or consumed)"}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!activeToken}
                    onClick={handleCopyDnsRecord}
                    className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-1.5 rounded-lg border-border-strong px-3 text-xs font-medium"
                  >
                    <ClipboardCopy className="size-3.5" aria-hidden="true" />
                    <span>{copiedToken ? "Copied" : "Copy"}</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <label
                    htmlFor="recovery-observed-txt"
                    className="font-semibold text-foreground"
                  >
                    Observed Live DNS TXT Lookup Value
                  </label>
                  <input
                    id="recovery-observed-txt"
                    type="text"
                    value={observedTxtValue}
                    onChange={(e) => setObservedTxtValue(e.target.value)}
                    placeholder="Issue token above, publish TXT record, then verify…"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-card px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleVerifyLiveDns}
                    className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground"
                  >
                    <Globe className="size-3.5 text-brand-teal" aria-hidden="true" />
                    <span>Verify Live _recovery DNS TXT</span>
                  </Button>

                  {dnsVerifiedAt ? (
                    <Badge
                      variant="secondary"
                      className="gap-1 rounded-full border border-status-working-border bg-status-working-bg px-2.5 py-1 font-mono text-[11px] font-semibold text-status-working-fg"
                    >
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      <span>Verified {dnsVerifiedAt}</span>
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="rounded-full border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground"
                    >
                      DNS Unverified
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </section>

          <Separator className="bg-border/60" />

          {/* Step 3: Board Successor & Atomic Transfer Execution */}
          <form
            onSubmit={handleExecuteTransfer}
            aria-labelledby="recovery-step3-heading"
            className="space-y-4"
          >
            <div className="flex items-center gap-2">
              <span className="inline-flex size-6 items-center justify-center rounded-full bg-primary font-mono text-xs font-bold text-primary-foreground">
                3
              </span>
              <h2
                id="recovery-step3-heading"
                className="text-sm font-semibold text-foreground"
              >
                Board Successor &amp; Atomic EMERGENCY_OWNERSHIP_TRANSFER
              </h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-successor-email"
                  className="text-xs font-semibold text-foreground"
                >
                  Board-Designated Successor Email (Individual Mailbox)
                </label>
                <input
                  id="recovery-successor-email"
                  type="email"
                  required
                  value={successorEmail}
                  onChange={(e) => setSuccessorEmail(e.target.value)}
                  placeholder="board.chair@mactanpeak.example"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="recovery-reason"
                  className="text-xs font-semibold text-foreground"
                >
                  Control-Plane Case Justification
                </label>
                <input
                  id="recovery-reason"
                  type="text"
                  required
                  value={recoveryReason}
                  onChange={(e) => setRecoveryReason(e.target.value)}
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 text-xs text-foreground"
                />
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-subtle/50 p-4">
              <Checkbox
                id="recovery-legal-attestation"
                checked={confirmationChecked}
                onCheckedChange={(checked) =>
                  setConfirmationChecked(checked === true)
                }
                className="mt-0.5 scroll-mt-24"
              />
              <label
                htmlFor="recovery-legal-attestation"
                className="cursor-pointer text-xs leading-relaxed text-foreground"
              >
                I attest that both Legal Proof (notarized Secretary&apos;s
                Certificate / Board Resolution) and Technical Proof (live
                15-minute{" "}
                <code className="font-mono">{activeTxtHost}</code> DNS TXT
                match) have been independently verified, and authorize atomic{" "}
                <code className="font-mono">EMERGENCY_OWNERSHIP_TRANSFER</code>{" "}
                with zero tenant R2 binary access.
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Atomically grants successor ORG_OWNER (fresh AAL2), terminates
                ousted owner (100% session revocation), re-parents direct
                reports, queues non-PII notice, wipes single-use token, and
                seals audit log.
              </p>
              <Button
                type="submit"
                className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-5 text-xs font-semibold"
              >
                <UserCheck className="size-4" aria-hidden="true" />
                <span>Execute EMERGENCY_OWNERSHIP_TRANSFER</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Immutable 4-Step Atomic Transfer Receipt */}
      {latestReceipt && (
        <Card className="border border-status-working-border bg-status-working-bg/35">
          <CardHeader className="border-b border-status-working-border/60 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className="size-5 text-status-working-fg"
                  aria-hidden="true"
                />
                <CardTitle className="text-base font-semibold text-status-working-fg">
                  Atomic 4-Step Transfer Receipt (
                  {latestReceipt.step4ImmutableAudit.aud_id})
                </CardTitle>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleReplayProbe}
                className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Test Single-Use Replay Blocked (412)</span>
              </Button>
            </div>
          </CardHeader>

          <CardContent className="grid gap-3 pt-4 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-card p-3.5">
              <p className="font-semibold text-foreground">
                Step 1 · Board Successor Promoted First
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                {latestReceipt.step1GrantSuccessor.successorEmail} ·{" "}
                {latestReceipt.step1GrantSuccessor.grantedGroupCode} ·{" "}
                {latestReceipt.step1GrantSuccessor.membershipStatus} ·
                forceFreshAal2 = true
              </p>
            </div>

            <div className="rounded-lg border border-border bg-card p-3.5">
              <p className="font-semibold text-foreground">
                Step 2 · Ousted Owner Terminated &amp; Reparented
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                {latestReceipt.step2StripOustedAndReparent.oustedOwnerEmail} -&gt;
                TERMINATED (100% sessions revoked) ·{" "}
                {latestReceipt.step2StripOustedAndReparent.outboxJobId} queued
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {latestReceipt.step2StripOustedAndReparent.reparentingSummary}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-card p-3.5">
              <p className="font-semibold text-foreground">
                Step 3 · Single-Use DNS Token Cleared
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                dmn_recovery_token = null · dmn_recovery_expires_at = null ·
                replayBlocked = true
              </p>
            </div>

            <div className="rounded-lg border border-border bg-card p-3.5">
              <p className="font-semibold text-foreground">
                Step 4 · Immutable Superadmin Audit Sealed
              </p>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                aud_is_superadmin = true · aud_r2_binary_accessed = false
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                legal_proof_sha256:{" "}
                {latestReceipt.step4ImmutableAudit.aud_legal_proof_sha256} · DNS:{" "}
                {latestReceipt.step4ImmutableAudit.aud_dns_verified_at_utc}
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
