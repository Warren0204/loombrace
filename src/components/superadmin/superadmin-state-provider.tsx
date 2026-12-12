"use client";

import * as React from "react";
import {
  DEFAULT_SUPERADMIN_SESSION,
  SUPERADMIN_REFERENCE_NOW_ISO_UTC,
  SUPERADMIN_SESSION_PRESETS,
  createInitialPlatformOutboxJobs,
  createInitialPlatformTenants,
  createInitialSuperadminAuditLogs,
  type PlatformOutboxJob,
  type PlatformTenantRecord,
  type SuperadminAuditLogEntry,
  type SuperadminOperatorSession,
  type TenantPiiResourceType,
} from "@/lib/fixtures/superadmin";
import {
  attemptSuperadminAuditTamper,
  attemptSuperadminTenantPiiAccess,
  computePlatformTelemetry,
  evaluateSuperadminAccess,
  issueRecoveryDnsToken,
  validateDualProofHostileRecovery,
  validateGuidedPilotProvisioning,
  validateOfflineInvoiceActivation,
  validateOutboxDeadLetterRetry,
  validateTenantSuspensionToggle,
  verifyRecoveryDnsTxt,
  type DualProofHostileRecoveryResult,
  type GuidedPilotProvisioningInput,
  type GuidedPilotProvisioningResult,
  type HostileRecoveryDnsProofInput,
  type HostileRecoveryLegalProofInput,
  type HostileRecoverySuccessorInput,
  type OfflineInvoiceActivationInput,
  type OfflineInvoiceActivationResult,
  type OutboxRetryValidationResult,
  type PlatformTelemetrySummary,
  type RecoveryDnsTokenIssuanceResult,
  type RecoveryDnsVerificationResult,
  type SuperadminAccessDecision,
  type SuperadminAuditTamperResult,
  type SuperadminTenantPiiGuardResult,
  type TenantSuspensionToggleResult,
} from "@/lib/superadmin/control-plane";

export interface SuperadminControlNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly httpStatus?: number;
  readonly code?: string;
  readonly auditId?: string;
  readonly message: string;
}

export type SuperadminPiiProbeOutcome =
  | SuperadminTenantPiiGuardResult
  | Extract<SuperadminAccessDecision, { readonly allowed: false }>;

export type SuperadminTamperProbeOutcome =
  | ({ readonly allowed: true } & SuperadminAuditTamperResult)
  | Extract<SuperadminAccessDecision, { readonly allowed: false }>;

export interface SuperadminStateContextValue {
  readonly operatorSession: SuperadminOperatorSession;
  readonly activePresetId: string;
  readonly accessDecision: SuperadminAccessDecision;
  readonly referenceNowIsoUtc: string;
  readonly tenants: readonly PlatformTenantRecord[];
  readonly outboxJobs: readonly PlatformOutboxJob[];
  readonly auditLogs: readonly SuperadminAuditLogEntry[];
  readonly telemetry: PlatformTelemetrySummary;
  readonly selectSessionPreset: (presetId: string) => void;
  readonly toggleAal2Verified: () => void;
  readonly restoreVerifiedSuperadmin: () => void;
  readonly provisionGuidedPilot: (
    input: GuidedPilotProvisioningInput
  ) => GuidedPilotProvisioningResult;
  readonly activateOfflineInvoice: (
    orgId: string,
    input: OfflineInvoiceActivationInput
  ) => OfflineInvoiceActivationResult;
  readonly toggleTenantSuspension: (params: {
    readonly orgId: string;
    readonly nextAction: "SUSPEND" | "REACTIVATE";
    readonly reason: string;
    readonly confirmationChecked: boolean;
  }) => TenantSuspensionToggleResult;
  readonly issueTenantRecoveryToken: (
    orgId: string
  ) => RecoveryDnsTokenIssuanceResult;
  readonly verifyTenantRecoveryDns: (params: {
    readonly orgId: string;
    readonly observedTxtValue: string;
    readonly referenceNowIsoUtc?: string;
  }) => RecoveryDnsVerificationResult;
  readonly executeDualProofRecovery: (params: {
    readonly orgId: string;
    readonly legalProof: HostileRecoveryLegalProofInput;
    readonly dnsProof: HostileRecoveryDnsProofInput;
    readonly successor: HostileRecoverySuccessorInput;
    readonly reason: string;
    readonly confirmationChecked: boolean;
    readonly referenceNowIsoUtc?: string;
  }) => DualProofHostileRecoveryResult;
  readonly requeueOutboxJob: (obxId: string) => OutboxRetryValidationResult;
  readonly probeTenantPiiSnooping: (params: {
    readonly targetOrgId: string;
    readonly resourceType: TenantPiiResourceType;
  }) => SuperadminPiiProbeOutcome;
  readonly probeAuditTamper: (params: {
    readonly audId: string;
    readonly operation: "UPDATE" | "DELETE";
  }) => SuperadminTamperProbeOutcome;
}

const SuperadminStateContext =
  React.createContext<SuperadminStateContextValue | null>(null);

/**
 * Strictly isolated React-memory state provider mounted exclusively inside
 * `/superadmin` (zero `WorkspaceStateProvider`, zero employee 201/PEME data,
 * zero `localStorage`/`sessionStorage`, zero URL query state).
 *
 * Every mutation enforces `evaluateSuperadminAccess(operatorSession)` before
 * updating control-plane state.
 */
export function SuperadminStateProvider({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const [operatorSession, setOperatorSession] =
    React.useState<SuperadminOperatorSession>(DEFAULT_SUPERADMIN_SESSION);
  const [activePresetId, setActivePresetId] =
    React.useState<string>("superadmin-aal2");
  const [tenants, setTenants] = React.useState<PlatformTenantRecord[]>(() =>
    createInitialPlatformTenants()
  );
  const [outboxJobs, setOutboxJobs] = React.useState<PlatformOutboxJob[]>(() =>
    createInitialPlatformOutboxJobs()
  );
  const [auditLogs, setAuditLogs] = React.useState<SuperadminAuditLogEntry[]>(
    () => createInitialSuperadminAuditLogs()
  );
  const [nextAudSeq, setNextAudSeq] = React.useState<number>(6);
  const [nextOutboxSeq, setNextOutboxSeq] = React.useState<number>(5);

  const referenceNowIsoUtc = SUPERADMIN_REFERENCE_NOW_ISO_UTC;

  const accessDecision = React.useMemo(
    () => evaluateSuperadminAccess(operatorSession),
    [operatorSession]
  );

  const telemetry = React.useMemo(
    () => computePlatformTelemetry(tenants, outboxJobs, referenceNowIsoUtc),
    [tenants, outboxJobs, referenceNowIsoUtc]
  );

  const selectSessionPreset = React.useCallback((presetId: string) => {
    const matched = SUPERADMIN_SESSION_PRESETS.find(
      (preset) => preset.presetId === presetId
    );
    if (!matched) return;
    setActivePresetId(matched.presetId);
    setOperatorSession(matched.session);
  }, []);

  const toggleAal2Verified = React.useCallback(() => {
    setOperatorSession((prev) => {
      if (prev.actorRole !== "PLATFORM_SUPERADMIN" || prev.isSandboxSession) {
        return prev;
      }
      const nextVerified = !prev.aal2Verified;
      setActivePresetId(
        nextVerified ? "superadmin-aal2" : "superadmin-no-aal2"
      );
      return {
        ...prev,
        aal2Verified: nextVerified,
        actorLabel: nextVerified
          ? "Platform Superadmin (AAL2 Verified)"
          : "Platform Superadmin (AAL2 Unverified)",
      };
    });
  }, []);

  const restoreVerifiedSuperadmin = React.useCallback(() => {
    setActivePresetId("superadmin-aal2");
    setOperatorSession(DEFAULT_SUPERADMIN_SESSION);
  }, []);

  const provisionGuidedPilot = React.useCallback(
    (input: GuidedPilotProvisioningInput): GuidedPilotProvisioningResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const result = validateGuidedPilotProvisioning({
        actor: operatorSession,
        input,
        existingTenants: tenants,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      if (result.ok) {
        setTenants((prev) => [result.tenant, ...prev]);
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq]
  );

  const activateOfflineInvoice = React.useCallback(
    (
      orgId: string,
      input: OfflineInvoiceActivationInput
    ): OfflineInvoiceActivationResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetTenant = tenants.find((t) => t.org_id === orgId);
      if (!targetTenant) {
        return {
          ok: false,
          httpStatus: 422,
          code: "422_INVALID_INVOICE_REF",
          message: `Organization ${orgId} could not be found.`,
        };
      }

      const result = validateOfflineInvoiceActivation({
        actor: operatorSession,
        tenant: targetTenant,
        input,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      if (result.ok) {
        setTenants((prev) =>
          prev.map((item) =>
            item.org_id === orgId ? result.updatedTenant : item
          )
        );
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq]
  );

  const toggleTenantSuspension = React.useCallback(
    (params: {
      readonly orgId: string;
      readonly nextAction: "SUSPEND" | "REACTIVATE";
      readonly reason: string;
      readonly confirmationChecked: boolean;
    }): TenantSuspensionToggleResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetTenant = tenants.find((t) => t.org_id === params.orgId);
      if (!targetTenant) {
        return {
          ok: false,
          httpStatus: 422,
          code: "422_REASON_REQUIRED",
          message: `Organization ${params.orgId} could not be found.`,
        };
      }

      const result = validateTenantSuspensionToggle({
        actor: operatorSession,
        tenant: targetTenant,
        nextAction: params.nextAction,
        reason: params.reason,
        confirmationChecked: params.confirmationChecked,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      if (result.ok) {
        setTenants((prev) =>
          prev.map((item) =>
            item.org_id === params.orgId ? result.updatedTenant : item
          )
        );
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq]
  );

  const issueTenantRecoveryToken = React.useCallback(
    (orgId: string): RecoveryDnsTokenIssuanceResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetTenant = tenants.find((t) => t.org_id === orgId);
      if (!targetTenant) {
        return {
          ok: false,
          httpStatus: 412,
          code: "412_VERIFIED_DOMAIN_REQUIRED",
          message: `Organization ${orgId} could not be found.`,
        };
      }

      const result = issueRecoveryDnsToken({
        actor: operatorSession,
        tenant: targetTenant,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      if (result.ok) {
        setTenants((prev) =>
          prev.map((item) =>
            item.org_id === orgId ? result.updatedTenant : item
          )
        );
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq]
  );

  const verifyTenantRecoveryDns = React.useCallback(
    (params: {
      readonly orgId: string;
      readonly observedTxtValue: string;
      readonly referenceNowIsoUtc?: string;
    }): RecoveryDnsVerificationResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetTenant = tenants.find((t) => t.org_id === params.orgId);
      if (!targetTenant) {
        return {
          ok: false,
          httpStatus: 412,
          code: "412_VERIFIED_DOMAIN_REQUIRED",
          message: `Organization ${params.orgId} could not be found.`,
        };
      }

      const result = verifyRecoveryDnsTxt({
        actor: operatorSession,
        tenant: targetTenant,
        observedTxtValue: params.observedTxtValue,
        referenceNowIsoUtc: params.referenceNowIsoUtc ?? referenceNowIsoUtc,
      });

      if (result.ok) {
        setTenants((prev) =>
          prev.map((item) =>
            item.org_id === params.orgId ? result.updatedTenant : item
          )
        );
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc]
  );

  const executeDualProofRecovery = React.useCallback(
    (params: {
      readonly orgId: string;
      readonly legalProof: HostileRecoveryLegalProofInput;
      readonly dnsProof: HostileRecoveryDnsProofInput;
      readonly successor: HostileRecoverySuccessorInput;
      readonly reason: string;
      readonly confirmationChecked: boolean;
      readonly referenceNowIsoUtc?: string;
    }): DualProofHostileRecoveryResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetTenant = tenants.find((t) => t.org_id === params.orgId);
      if (!targetTenant) {
        return {
          ok: false,
          httpStatus: 412,
          code: "412_VERIFIED_DOMAIN_REQUIRED",
          message: `Organization ${params.orgId} could not be found.`,
        };
      }

      const result = validateDualProofHostileRecovery({
        actor: operatorSession,
        tenant: targetTenant,
        legalProof: params.legalProof,
        dnsProof: params.dnsProof,
        successor: params.successor,
        reason: params.reason,
        confirmationChecked: params.confirmationChecked,
        referenceNowIsoUtc: params.referenceNowIsoUtc ?? referenceNowIsoUtc,
        nextAudSeq,
        nextOutboxSeq,
      });

      if (result.ok) {
        setTenants((prev) =>
          prev.map((item) =>
            item.org_id === params.orgId ? result.updatedTenant : item
          )
        );
        setOutboxJobs((prev) => [result.outboxJob, ...prev]);
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
        setNextOutboxSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq, nextOutboxSeq]
  );

  const requeueOutboxJob = React.useCallback(
    (obxId: string): OutboxRetryValidationResult => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      const targetJob = outboxJobs.find((job) => job.obx_id === obxId);
      if (!targetJob) {
        return {
          ok: false,
          httpStatus: 409,
          code: "409_JOB_NOT_RETRYABLE",
          message: `Outbox job ${obxId} could not be found.`,
        };
      }

      const result = validateOutboxDeadLetterRetry({
        actor: operatorSession,
        job: targetJob,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      if (result.ok) {
        setOutboxJobs((prev) =>
          prev.map((item) =>
            item.obx_id === obxId ? result.updatedJob : item
          )
        );
        setAuditLogs((prev) => [result.auditRecord, ...prev]);
        setNextAudSeq((prev) => prev + 1);
      }

      return result;
    },
    [operatorSession, outboxJobs, referenceNowIsoUtc, nextAudSeq]
  );

  const probeTenantPiiSnooping = React.useCallback(
    (params: {
      readonly targetOrgId: string;
      readonly resourceType: TenantPiiResourceType;
    }): SuperadminPiiProbeOutcome => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return guard;
      }

      const targetTenant = tenants.find(
        (tenant) => tenant.org_id === params.targetOrgId
      );
      const result = attemptSuperadminTenantPiiAccess({
        targetOrgId: params.targetOrgId,
        targetOrgName: targetTenant?.org_name ?? params.targetOrgId,
        resourceType: params.resourceType,
        actorEmail: operatorSession.actorEmail,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      setAuditLogs((prev) => [result.auditRecord, ...prev]);
      setNextAudSeq((prev) => prev + 1);
      return result;
    },
    [operatorSession, tenants, referenceNowIsoUtc, nextAudSeq]
  );

  const probeAuditTamper = React.useCallback(
    (params: {
      readonly audId: string;
      readonly operation: "UPDATE" | "DELETE";
    }): SuperadminTamperProbeOutcome => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return guard;
      }

      const result = attemptSuperadminAuditTamper({
        actor: operatorSession,
        audId: params.audId,
        operation: params.operation,
        referenceNowIsoUtc,
        nextAudSeq,
      });

      setAuditLogs((prev) => [result.auditRecord, ...prev]);
      setNextAudSeq((prev) => prev + 1);
      return {
        allowed: true,
        ...result,
      };
    },
    [operatorSession, referenceNowIsoUtc, nextAudSeq]
  );

  const value = React.useMemo<SuperadminStateContextValue>(
    () => ({
      operatorSession,
      activePresetId,
      accessDecision,
      referenceNowIsoUtc,
      tenants,
      outboxJobs,
      auditLogs,
      telemetry,
      selectSessionPreset,
      toggleAal2Verified,
      restoreVerifiedSuperadmin,
      provisionGuidedPilot,
      activateOfflineInvoice,
      toggleTenantSuspension,
      issueTenantRecoveryToken,
      verifyTenantRecoveryDns,
      executeDualProofRecovery,
      requeueOutboxJob,
      probeTenantPiiSnooping,
      probeAuditTamper,
    }),
    [
      operatorSession,
      activePresetId,
      accessDecision,
      referenceNowIsoUtc,
      tenants,
      outboxJobs,
      auditLogs,
      telemetry,
      selectSessionPreset,
      toggleAal2Verified,
      restoreVerifiedSuperadmin,
      provisionGuidedPilot,
      activateOfflineInvoice,
      toggleTenantSuspension,
      issueTenantRecoveryToken,
      verifyTenantRecoveryDns,
      executeDualProofRecovery,
      requeueOutboxJob,
      probeTenantPiiSnooping,
      probeAuditTamper,
    ]
  );

  return (
    <SuperadminStateContext.Provider value={value}>
      {children}
    </SuperadminStateContext.Provider>
  );
}

export function useSuperadminState(): SuperadminStateContextValue {
  const ctx = React.useContext(SuperadminStateContext);
  if (!ctx) {
    throw new Error(
      "useSuperadminState must be used within a SuperadminStateProvider."
    );
  }
  return ctx;
}
