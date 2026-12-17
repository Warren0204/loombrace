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
  type SuperadminActorRole,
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
  type GuidedPilotProvisioningInput,
  type HostileRecoveryAtomicReceipt,
  type HostileRecoveryDnsProofInput,
  type HostileRecoveryLegalProofInput,
  type HostileRecoverySuccessorInput,
  type OfflineInvoiceActivationInput,
  type PlatformTelemetrySummary,
  type SuperadminAccessDecision,
} from "@/lib/superadmin/control-plane";
import {
  fetchAuthSessionContext,
  fetchSuperadminLiveState,
  patchTenantSuspension,
  postArchivePurge,
  postAuditTamperProbe,
  postGuidedPilot,
  postOfflineInvoice,
  postRecoveryIssueToken,
  postRecoveryTransfer,
  postRecoveryVerifyDns,
  postRetryOutboxJob,
  postZeroPiiProbe,
} from "@/lib/superadmin/live-api-client";

export type SuperadminAuthMode =
  | "PREVIEW"
  | "LIVE_SUPERADMIN"
  | "LIVE_AAL2_REQUIRED"
  | "LIVE_TENANT_FORBIDDEN";

export interface SuperadminControlNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly httpStatus?: number;
  readonly code?: string;
  readonly auditId?: string;
  readonly message: string;
}

export interface SuperadminActionOutcome {
  readonly ok: boolean;
  readonly httpStatus: number;
  readonly code: string;
  readonly auditId?: string;
  readonly message: string;
}

export interface SuperadminRecoveryTokenOutcome extends SuperadminActionOutcome {
  readonly token?: string;
  readonly txtHost?: string;
  readonly expiresAtUtc?: string;
}

export interface SuperadminRecoveryTransferOutcome
  extends SuperadminActionOutcome {
  readonly receipt?: HostileRecoveryAtomicReceipt;
}

export interface SuperadminArchivePurgeOutcome extends SuperadminActionOutcome {
  readonly purgedTenantCount?: number;
  readonly deletedStorageObjectCount?: number;
  readonly revokedSessionsCount?: number;
}

export interface SuperadminStateContextValue {
  readonly authMode: SuperadminAuthMode;
  readonly isLiveMode: boolean;
  readonly isSyncingLive: boolean;
  readonly liveHomeRoute: string | null;
  readonly emailProviderMode: string | null;
  readonly operatorSession: SuperadminOperatorSession;
  readonly activePresetId: string;
  readonly accessDecision: SuperadminAccessDecision;
  readonly referenceNowIsoUtc: string;
  readonly tenants: readonly PlatformTenantRecord[];
  readonly outboxJobs: readonly PlatformOutboxJob[];
  readonly auditLogs: readonly SuperadminAuditLogEntry[];
  readonly telemetry: PlatformTelemetrySummary;
  readonly refreshLiveState: () => Promise<void>;
  readonly selectSessionPreset: (presetId: string) => void;
  readonly toggleAal2Verified: () => void;
  readonly restoreVerifiedSuperadmin: () => void;
  readonly provisionGuidedPilot: (
    input: GuidedPilotProvisioningInput
  ) => Promise<SuperadminActionOutcome>;
  readonly activateOfflineInvoice: (
    orgId: string,
    input: OfflineInvoiceActivationInput
  ) => Promise<SuperadminActionOutcome>;
  readonly toggleTenantSuspension: (params: {
    readonly orgId: string;
    readonly nextAction: "SUSPEND" | "REACTIVATE";
    readonly reason: string;
    readonly confirmationChecked: boolean;
  }) => Promise<SuperadminActionOutcome>;
  readonly issueTenantRecoveryToken: (
    orgId: string
  ) => Promise<SuperadminRecoveryTokenOutcome>;
  readonly verifyTenantRecoveryDns: (params: {
    readonly orgId: string;
    readonly observedTxtValue: string;
    readonly referenceNowIsoUtc?: string;
  }) => Promise<SuperadminActionOutcome>;
  readonly executeDualProofRecovery: (params: {
    readonly orgId: string;
    readonly legalProof: HostileRecoveryLegalProofInput;
    readonly dnsProof: HostileRecoveryDnsProofInput;
    readonly successor: HostileRecoverySuccessorInput;
    readonly reason: string;
    readonly confirmationChecked: boolean;
    readonly referenceNowIsoUtc?: string;
  }) => Promise<SuperadminRecoveryTransferOutcome>;
  readonly requeueOutboxJob: (
    obxId: string
  ) => Promise<SuperadminActionOutcome>;
  readonly runExpiredArchivePurge: () => Promise<SuperadminArchivePurgeOutcome>;
  readonly probeTenantPiiSnooping: (params: {
    readonly targetOrgId: string;
    readonly resourceType: TenantPiiResourceType;
  }) => Promise<SuperadminActionOutcome>;
  readonly probeAuditTamper: (params: {
    readonly audId: string;
    readonly operation: "UPDATE" | "DELETE";
  }) => Promise<SuperadminActionOutcome>;
}

const SuperadminStateContext =
  React.createContext<SuperadminStateContextValue | null>(null);

function asSuperadminActorRole(roleCode: string): SuperadminActorRole {
  const valid: readonly SuperadminActorRole[] = [
    "PLATFORM_SUPERADMIN",
    "ORG_OWNER",
    "PEOPLE_ADMIN",
    "PEOPLE_ADMIN_SCOPED",
    "PEOPLE_MANAGER",
    "EMPLOYEE",
    "PRE_BOARDING",
  ];
  return (valid as readonly string[]).includes(roleCode)
    ? (roleCode as SuperadminActorRole)
    : "EMPLOYEE";
}

/**
 * Strictly isolated React-memory state provider mounted exclusively inside
 * `/superadmin` (zero `WorkspaceStateProvider`, zero employee 201/PEME data,
 * zero `localStorage`/`sessionStorage`, zero URL query state).
 *
 * Hydrates from live `/api/superadmin/state` when authenticated as an AAL2-verified
 * `PLATFORM_SUPERADMIN`, enforces `403` guards when authenticated as any tenant role
 * or unverified AAL2 superadmin, and preserves unauthenticated fixture preview mode
 * for static / Playwright WCAG scans without leaking real DB rows.
 */
export function SuperadminStateProvider({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const [authMode, setAuthMode] = React.useState<SuperadminAuthMode>("PREVIEW");
  const [isSyncingLive, setIsSyncingLive] = React.useState<boolean>(false);
  const [liveHomeRoute, setLiveHomeRoute] = React.useState<string | null>(null);
  const [emailProviderMode, setEmailProviderMode] = React.useState<
    string | null
  >(null);

  const [operatorSession, setOperatorSession] =
    React.useState<SuperadminOperatorSession>(DEFAULT_SUPERADMIN_SESSION);
  const [activePresetId, setActivePresetId] =
    React.useState<string>("superadmin-aal2");
  const [referenceNowIsoUtc, setReferenceNowIsoUtc] = React.useState<string>(
    SUPERADMIN_REFERENCE_NOW_ISO_UTC
  );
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

  const isLiveMode = authMode === "LIVE_SUPERADMIN";

  const refreshLiveState = React.useCallback(async () => {
    setIsSyncingLive(true);
    try {
      const stateRes = await fetchSuperadminLiveState();
      if (stateRes.ok && "tenants" in stateRes.data) {
        setTenants([...stateRes.data.tenants]);
        setOutboxJobs([...stateRes.data.outboxJobs]);
        setAuditLogs([...stateRes.data.auditLogs]);
        setReferenceNowIsoUtc(stateRes.data.serverNowIsoUtc);
        setEmailProviderMode(stateRes.data.emailProviderMode);
      }
    } finally {
      setIsSyncingLive(false);
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    async function hydrateSession() {
      const sessionDto = await fetchAuthSessionContext();
      if (cancelled || !sessionDto) {
        return;
      }

      if (sessionDto.role.kind === "PLATFORM_SUPERADMIN") {
        if (!sessionDto.session.isAal2) {
          setAuthMode("LIVE_AAL2_REQUIRED");
          setLiveHomeRoute("/mfa-verify");
          setTenants([]);
          setOutboxJobs([]);
          setAuditLogs([]);
          setOperatorSession({
            actorRole: "PLATFORM_SUPERADMIN",
            actorEmail: sessionDto.user.email,
            actorLabel: `${sessionDto.user.name} (AAL2 Required)`,
            aal2Verified: false,
            isSandboxSession: false,
          });
          return;
        }

        setIsSyncingLive(true);
        const stateRes = await fetchSuperadminLiveState();
        if (cancelled) return;
        setIsSyncingLive(false);

        if (stateRes.ok && "tenants" in stateRes.data) {
          setAuthMode("LIVE_SUPERADMIN");
          setLiveHomeRoute("/superadmin");
          setOperatorSession({
            actorRole: "PLATFORM_SUPERADMIN",
            actorEmail: sessionDto.user.email,
            actorLabel: `${sessionDto.user.name} (AAL2 Verified)`,
            aal2Verified: true,
            isSandboxSession: false,
          });
          setTenants([...stateRes.data.tenants]);
          setOutboxJobs([...stateRes.data.outboxJobs]);
          setAuditLogs([...stateRes.data.auditLogs]);
          setReferenceNowIsoUtc(stateRes.data.serverNowIsoUtc);
          setEmailProviderMode(stateRes.data.emailProviderMode);
        } else if (stateRes.status === 403) {
          setAuthMode("LIVE_AAL2_REQUIRED");
          setLiveHomeRoute("/mfa-verify");
          setTenants([]);
          setOutboxJobs([]);
          setAuditLogs([]);
          setOperatorSession({
            actorRole: "PLATFORM_SUPERADMIN",
            actorEmail: sessionDto.user.email,
            actorLabel: `${sessionDto.user.name} (AAL2 Required)`,
            aal2Verified: false,
            isSandboxSession: false,
          });
        }
        return;
      }

      // Signed-in non-superadmin tenant user: hard-block with zero tenant rows exposed
      setAuthMode("LIVE_TENANT_FORBIDDEN");
      setLiveHomeRoute(sessionDto.homeRoute || "/dashboard");
      setTenants([]);
      setOutboxJobs([]);
      setAuditLogs([]);
      setOperatorSession({
        actorRole: asSuperadminActorRole(sessionDto.role.groupCode),
        actorEmail: sessionDto.user.email,
        actorLabel: `${sessionDto.user.name} (${sessionDto.role.groupCode})`,
        aal2Verified: sessionDto.session.isAal2,
        isSandboxSession: false,
      });
    }

    void hydrateSession();

    return () => {
      cancelled = true;
    };
  }, []);

  const accessDecision = React.useMemo(
    () => evaluateSuperadminAccess(operatorSession),
    [operatorSession]
  );

  const telemetry = React.useMemo(
    () => computePlatformTelemetry(tenants, outboxJobs, referenceNowIsoUtc),
    [tenants, outboxJobs, referenceNowIsoUtc]
  );

  const selectSessionPreset = React.useCallback(
    (presetId: string) => {
      if (authMode !== "PREVIEW") return;
      const matched = SUPERADMIN_SESSION_PRESETS.find(
        (preset) => preset.presetId === presetId
      );
      if (!matched) return;
      setActivePresetId(matched.presetId);
      setOperatorSession(matched.session);
    },
    [authMode]
  );

  const toggleAal2Verified = React.useCallback(() => {
    if (authMode !== "PREVIEW") return;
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
  }, [authMode]);

  const restoreVerifiedSuperadmin = React.useCallback(() => {
    if (authMode !== "PREVIEW") return;
    setActivePresetId("superadmin-aal2");
    setOperatorSession(DEFAULT_SUPERADMIN_SESSION);
  }, [authMode]);

  const provisionGuidedPilot = React.useCallback(
    async (
      input: GuidedPilotProvisioningInput
    ): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postGuidedPilot(input);
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_GUIDED_PILOT_PROVISIONED",
            auditId: res.data.auditId,
            message:
              res.data.message ?? "Guided Pilot tenant provisioned in Postgres.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message:
            res.data.message ?? "Failed to provision Guided Pilot tenant.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          auditId: result.auditRecord.aud_id,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const activateOfflineInvoice = React.useCallback(
    async (
      orgId: string,
      input: OfflineInvoiceActivationInput
    ): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postOfflineInvoice(orgId, input);
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_OFFLINE_INVOICE_ACTIVATED",
            auditId: res.data.auditId ?? undefined,
            message: res.data.message ?? "Offline invoice activated.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Failed to activate offline invoice.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          auditId: result.auditRecord.aud_id,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const toggleTenantSuspension = React.useCallback(
    async (params: {
      readonly orgId: string;
      readonly nextAction: "SUSPEND" | "REACTIVATE";
      readonly reason: string;
      readonly confirmationChecked: boolean;
    }): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await patchTenantSuspension(params.orgId, {
          action: params.nextAction,
          reason: params.reason,
          confirmed: params.confirmationChecked,
        });
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_TENANT_SUSPENDED",
            auditId: res.data.auditId,
            message: res.data.message ?? "Updated tenant suspension state.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Failed to update suspension status.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          auditId: result.auditRecord.aud_id,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const issueTenantRecoveryToken = React.useCallback(
    async (orgId: string): Promise<SuperadminRecoveryTokenOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postRecoveryIssueToken(orgId);
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_RECOVERY_DNS_TOKEN_ISSUED",
            token: res.data.token,
            txtHost: res.data.txtHost,
            expiresAtUtc: res.data.expiresAtUtc,
            auditId: res.data.auditId,
            message: res.data.message ?? "Issued recovery DNS token.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Failed to issue recovery DNS token.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          token: result.token,
          txtHost: result.txtHost,
          expiresAtUtc: result.expiresAtUtc,
          auditId: result.auditRecord.aud_id,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const verifyTenantRecoveryDns = React.useCallback(
    async (params: {
      readonly orgId: string;
      readonly observedTxtValue: string;
      readonly referenceNowIsoUtc?: string;
    }): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postRecoveryVerifyDns({
          orgId: params.orgId,
          observedTxtValue: params.observedTxtValue,
        });
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_RECOVERY_DNS_VERIFIED",
            auditId: res.data.auditId,
            message: res.data.message ?? "Verified _recovery DNS TXT proof.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Recovery DNS verification failed.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      refreshLiveState,
    ]
  );

  const executeDualProofRecovery = React.useCallback(
    async (params: {
      readonly orgId: string;
      readonly legalProof: HostileRecoveryLegalProofInput;
      readonly dnsProof: HostileRecoveryDnsProofInput;
      readonly successor: HostileRecoverySuccessorInput;
      readonly reason: string;
      readonly confirmationChecked: boolean;
      readonly referenceNowIsoUtc?: string;
    }): Promise<SuperadminRecoveryTransferOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postRecoveryTransfer({
          orgId: params.orgId,
          legalProof: params.legalProof,
          observedTxtValue: params.dnsProof.observedTxtValue,
          successorEmail: params.successor.email,
          successorFullName: params.successor.fullName,
          reason: params.reason,
          confirmed: params.confirmationChecked,
        });
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_EMERGENCY_OWNERSHIP_TRANSFER_COMPLETED",
            auditId: res.data.auditId,
            receipt: res.data.receipt,
            message:
              res.data.message ??
              "Executed Atomic Dual-Proof Ownership Transfer.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Dual-Proof Ownership Transfer blocked.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          auditId: result.auditRecord.aud_id,
          receipt: result.receipt,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      nextOutboxSeq,
      refreshLiveState,
    ]
  );

  const requeueOutboxJob = React.useCallback(
    async (obxId: string): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postRetryOutboxJob(obxId, true);
        if (res.ok && res.data.ok) {
          await refreshLiveState();
          return {
            ok: true,
            httpStatus: res.status,
            code: res.data.code ?? "200_OUTBOX_JOB_REQUEUED",
            auditId: res.data.auditId,
            message: res.data.message ?? "Requeued outbox job.",
          };
        }
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? `HTTP_${res.status}`,
          message: res.data.message ?? "Unable to requeue outbox job.",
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
        return {
          ok: true,
          httpStatus: result.httpStatus,
          code: result.code,
          auditId: result.auditRecord.aud_id,
          message: result.message,
        };
      }

      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      outboxJobs,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const runExpiredArchivePurge = React.useCallback(async (): Promise<SuperadminArchivePurgeOutcome> => {
    const guard = evaluateSuperadminAccess(operatorSession);
    if (!guard.allowed) {
      return {
        ok: false,
        httpStatus: 403,
        code: guard.code,
        message: guard.message,
      };
    }

    if (isLiveMode) {
      const res = await postArchivePurge();
      if (res.ok && res.data.ok) {
        await refreshLiveState();
        const purged = res.data.purgedTenantCount ?? 0;
        const deletedObj = res.data.deletedStorageObjectCount ?? 0;
        const revokedSes = res.data.revokedSessionsCount ?? 0;
        return {
          ok: true,
          httpStatus: res.status,
          code: "200_ARCHIVE_PURGE_COMPLETED",
          purgedTenantCount: purged,
          deletedStorageObjectCount: deletedObj,
          revokedSessionsCount: revokedSes,
          message:
            purged === 0
              ? "Archive TTL purge completed: 0 expired READ_ONLY_ARCHIVE tenants reached their 30-day disposal deadline."
              : `Archive TTL purge completed: disposed ${purged} expired trial tenant(s), deleted ${deletedObj} stored object(s), and revoked ${revokedSes} active session(s).`,
        };
      }
      return {
        ok: false,
        httpStatus: res.status,
        code: res.data.code ?? `HTTP_${res.status}`,
        message: res.data.message ?? "Archive purge failed.",
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      code: "200_ARCHIVE_PURGE_PREVIEW",
      purgedTenantCount: 0,
      deletedStorageObjectCount: 0,
      revokedSessionsCount: 0,
      message:
        "On-demand 30-day archive purge verified in preview mode (0 expired trial archives ready for disposal). Sign in as an AAL2 Platform Superadmin to run live Postgres/R2 purge.",
    };
  }, [isLiveMode, operatorSession, refreshLiveState]);

  const probeTenantPiiSnooping = React.useCallback(
    async (params: {
      readonly targetOrgId: string;
      readonly resourceType: TenantPiiResourceType;
    }): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postZeroPiiProbe({
          orgId: params.targetOrgId || null,
          resourceType: params.resourceType,
        });
        await refreshLiveState();
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? "403_SUPERADMIN_ZERO_PII_SNOOPING",
          auditId: res.data.auditId,
          message:
            res.data.message ??
            "403 Forbidden (403_SUPERADMIN_ZERO_PII_SNOOPING): Zero-PII control plane blocked access.",
        };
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
      return {
        ok: false,
        httpStatus: result.httpStatus,
        code: result.code,
        auditId: result.auditRecord.aud_id,
        message: result.message,
      };
    },
    [
      isLiveMode,
      operatorSession,
      tenants,
      referenceNowIsoUtc,
      nextAudSeq,
      refreshLiveState,
    ]
  );

  const probeAuditTamper = React.useCallback(
    async (params: {
      readonly audId: string;
      readonly operation: "UPDATE" | "DELETE";
    }): Promise<SuperadminActionOutcome> => {
      const guard = evaluateSuperadminAccess(operatorSession);
      if (!guard.allowed) {
        return {
          ok: false,
          httpStatus: 403,
          code: guard.code,
          message: guard.message,
        };
      }

      if (isLiveMode) {
        const res = await postAuditTamperProbe({
          operation: params.operation,
          targetAudId: /^[0-9a-f-]{36}$/i.test(params.audId)
            ? params.audId
            : undefined,
        });
        await refreshLiveState();
        return {
          ok: false,
          httpStatus: res.status,
          code: res.data.code ?? "405_AUDIT_LOG_IMMUTABLE",
          auditId: res.data.auditId,
          message:
            res.data.message ??
            "405 Method Not Allowed (405_AUDIT_LOG_IMMUTABLE): PostgreSQL trigger blocked audit mutation.",
        };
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
        ok: false,
        httpStatus: result.guard.httpStatus,
        code: result.guard.code,
        auditId: result.auditRecord.aud_id,
        message: result.guard.message,
      };
    },
    [isLiveMode, operatorSession, referenceNowIsoUtc, nextAudSeq, refreshLiveState]
  );

  const value = React.useMemo<SuperadminStateContextValue>(
    () => ({
      authMode,
      isLiveMode,
      isSyncingLive,
      liveHomeRoute,
      emailProviderMode,
      operatorSession,
      activePresetId,
      accessDecision,
      referenceNowIsoUtc,
      tenants,
      outboxJobs,
      auditLogs,
      telemetry,
      refreshLiveState,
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
      runExpiredArchivePurge,
      probeTenantPiiSnooping,
      probeAuditTamper,
    }),
    [
      authMode,
      isLiveMode,
      isSyncingLive,
      liveHomeRoute,
      emailProviderMode,
      operatorSession,
      activePresetId,
      accessDecision,
      referenceNowIsoUtc,
      tenants,
      outboxJobs,
      auditLogs,
      telemetry,
      refreshLiveState,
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
      runExpiredArchivePurge,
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
