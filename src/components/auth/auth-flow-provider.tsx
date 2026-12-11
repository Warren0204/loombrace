"use client";

import * as React from "react";
import {
  createMockRegisteredPasskey,
  SAMPLE_ENROLLED_PASSKEY,
  SAMPLE_PENDING_OWNER,
  SESSION_GOVERNANCE_POLICY,
  type AuthFlowMode,
  type MfaMethod,
  type PendingAuthUser,
  type SyntheticPasskeyRecord,
  type VerifiedSessionRecord,
} from "@/lib/fixtures/auth";

export interface StartOwnerEnrollmentInput {
  readonly fullName: string;
  readonly email: string;
  readonly orgName: string;
}

export type TotpVerificationResult =
  | { readonly ok: true; readonly session: VerifiedSessionRecord }
  | {
      readonly ok: false;
      readonly reason: "INVALID_FORMAT" | "REPLAYED_CODE";
      readonly message: string;
    };

export interface AuthFlowContextValue {
  readonly flowMode: AuthFlowMode | null;
  readonly pendingUser: PendingAuthUser | null;
  readonly mfaMethod: MfaMethod;
  readonly usedTotpCodes: readonly string[];
  readonly enrolledPasskey: SyntheticPasskeyRecord | null;
  readonly verifiedSession: VerifiedSessionRecord | null;
  readonly startOwnerEnrollment: (input: StartOwnerEnrollmentInput) => void;
  readonly startReturningVerification: (
    user?: Partial<PendingAuthUser>,
    preferredMethod?: MfaMethod
  ) => void;
  readonly selectFlowMode: (mode: AuthFlowMode) => void;
  readonly setMfaMethod: (method: MfaMethod) => void;
  readonly verifyTotpCode: (
    rawCode: string,
    activeMode: AuthFlowMode
  ) => TotpVerificationResult;
  readonly verifyWithPasskey: (activeMode: AuthFlowMode) => VerifiedSessionRecord;
  readonly rechallengeMfa: () => void;
  readonly resetAuthFlow: () => void;
}

const AuthFlowContext = React.createContext<AuthFlowContextValue | null>(null);

const SIX_DIGIT_CODE_PATTERN = /^\d{6}$/;

/**
 * Strictly in-memory authentication and AAL2 MFA flow provider.
 * Never persists credentials, PII, MFA codes, or session data to
 * localStorage, sessionStorage, cookies, or URL query parameters (ASVS V14.2.1).
 */
export function AuthFlowProvider({ children }: { children: React.ReactNode }) {
  const [flowMode, setFlowModeState] = React.useState<AuthFlowMode | null>(null);
  const [pendingUser, setPendingUser] = React.useState<PendingAuthUser | null>(
    null
  );
  const [mfaMethod, setMfaMethodState] = React.useState<MfaMethod>("TOTP");
  const [usedTotpCodes, setUsedTotpCodes] = React.useState<string[]>([]);
  const [enrolledPasskey, setEnrolledPasskey] =
    React.useState<SyntheticPasskeyRecord | null>(null);
  const [verifiedSession, setVerifiedSession] =
    React.useState<VerifiedSessionRecord | null>(null);

  const startOwnerEnrollment = React.useCallback(
    (input: StartOwnerEnrollmentInput) => {
      const nextUser: PendingAuthUser = {
        usr_id: "usr_demo_owner_002",
        org_id: "org_demo_workspace_002",
        mem_id: "mem_demo_owner_002",
        fullName: input.fullName.trim(),
        email: input.email.trim().toLowerCase(),
        orgName: input.orgName.trim(),
        role: "ORG_OWNER",
      };

      setPendingUser(nextUser);
      setFlowModeState("ENROLL_OWNER");
      setMfaMethodState("TOTP");
      setEnrolledPasskey(null);
      setVerifiedSession(null);
    },
    []
  );

  const startReturningVerification = React.useCallback(
    (user?: Partial<PendingAuthUser>, preferredMethod: MfaMethod = "TOTP") => {
      const nextUser: PendingAuthUser = {
        ...SAMPLE_PENDING_OWNER,
        ...user,
        email: (user?.email ?? SAMPLE_PENDING_OWNER.email).trim().toLowerCase(),
        role: "ORG_OWNER",
      };

      setPendingUser(nextUser);
      setFlowModeState("VERIFY_RETURNING");
      setMfaMethodState(preferredMethod);
      setEnrolledPasskey(SAMPLE_ENROLLED_PASSKEY);
      setVerifiedSession(null);
    },
    []
  );

  const selectFlowMode = React.useCallback((mode: AuthFlowMode) => {
    setFlowModeState(mode);
    setPendingUser((current) => current ?? SAMPLE_PENDING_OWNER);
    setVerifiedSession(null);
    if (mode === "VERIFY_RETURNING") {
      setEnrolledPasskey((current) => current ?? SAMPLE_ENROLLED_PASSKEY);
    } else {
      setEnrolledPasskey(null);
    }
  }, []);

  const setMfaMethod = React.useCallback((method: MfaMethod) => {
    setMfaMethodState(method);
  }, []);

  const verifyTotpCode = React.useCallback(
    (rawCode: string, activeMode: AuthFlowMode): TotpVerificationResult => {
      const normalized = rawCode.replace(/\s+/g, "");

      if (!SIX_DIGIT_CODE_PATTERN.test(normalized)) {
        return {
          ok: false,
          reason: "INVALID_FORMAT",
          message:
            "Enter the 6-digit numeric code from your authenticator app.",
        };
      }

      if (usedTotpCodes.includes(normalized)) {
        return {
          ok: false,
          reason: "REPLAYED_CODE",
          message:
            "This verification code has already been used. Each 30-second authenticator code is single-use — wait for the next code and try again.",
        };
      }

      const activeUser = pendingUser ?? SAMPLE_PENDING_OWNER;
      const session: VerifiedSessionRecord = {
        ses_id:
          activeMode === "ENROLL_OWNER"
            ? "ses_demo_enroll_001"
            : "ses_demo_return_001",
        usr_id: activeUser.usr_id,
        org_id: activeUser.org_id,
        mem_id: activeUser.mem_id,
        mem_role: activeUser.role,
        usr_full_name: activeUser.fullName,
        usr_email: activeUser.email,
        org_name: activeUser.orgName,
        ses_aal_level: SESSION_GOVERNANCE_POLICY.ses_aal_requirement,
        ses_mfa_method: "TOTP",
        ses_flow_origin: activeMode,
        ses_max_duration_hours: SESSION_GOVERNANCE_POLICY.ses_max_duration_hours,
        ses_idle_timeout_minutes:
          SESSION_GOVERNANCE_POLICY.ses_idle_timeout_minutes,
        ses_next_destination:
          activeMode === "ENROLL_OWNER" ? "/setup" : "/dashboard",
      };

      setUsedTotpCodes((prev) => [...prev, normalized]);
      setPendingUser(activeUser);
      setFlowModeState(activeMode);
      setMfaMethodState("TOTP");
      setVerifiedSession(session);

      return { ok: true, session };
    },
    [pendingUser, usedTotpCodes]
  );

  const verifyWithPasskey = React.useCallback(
    (activeMode: AuthFlowMode): VerifiedSessionRecord => {
      const activeUser = pendingUser ?? SAMPLE_PENDING_OWNER;
      const passkey =
        activeMode === "ENROLL_OWNER"
          ? createMockRegisteredPasskey(activeUser.usr_id)
          : enrolledPasskey ?? SAMPLE_ENROLLED_PASSKEY;

      const session: VerifiedSessionRecord = {
        ses_id:
          activeMode === "ENROLL_OWNER"
            ? "ses_demo_passkey_enroll_001"
            : "ses_demo_passkey_return_001",
        usr_id: activeUser.usr_id,
        org_id: activeUser.org_id,
        mem_id: activeUser.mem_id,
        mem_role: activeUser.role,
        usr_full_name: activeUser.fullName,
        usr_email: activeUser.email,
        org_name: activeUser.orgName,
        ses_aal_level: SESSION_GOVERNANCE_POLICY.ses_aal_requirement,
        ses_mfa_method: "PASSKEY",
        ses_flow_origin: activeMode,
        ses_max_duration_hours: SESSION_GOVERNANCE_POLICY.ses_max_duration_hours,
        ses_idle_timeout_minutes:
          SESSION_GOVERNANCE_POLICY.ses_idle_timeout_minutes,
        ses_next_destination:
          activeMode === "ENROLL_OWNER" ? "/setup" : "/dashboard",
        pky_device_type: passkey.pky_device_type,
      };

      setPendingUser(activeUser);
      setFlowModeState(activeMode);
      setMfaMethodState("PASSKEY");
      setEnrolledPasskey(passkey);
      setVerifiedSession(session);

      return session;
    },
    [enrolledPasskey, pendingUser]
  );

  const rechallengeMfa = React.useCallback(() => {
    setVerifiedSession(null);
    setFlowModeState("VERIFY_RETURNING");
    setPendingUser((current) => current ?? SAMPLE_PENDING_OWNER);
    setEnrolledPasskey((current) => current ?? SAMPLE_ENROLLED_PASSKEY);
  }, []);

  const resetAuthFlow = React.useCallback(() => {
    setFlowModeState(null);
    setPendingUser(null);
    setMfaMethodState("TOTP");
    setUsedTotpCodes([]);
    setEnrolledPasskey(null);
    setVerifiedSession(null);
  }, []);

  const value = React.useMemo<AuthFlowContextValue>(
    () => ({
      flowMode,
      pendingUser,
      mfaMethod,
      usedTotpCodes,
      enrolledPasskey,
      verifiedSession,
      startOwnerEnrollment,
      startReturningVerification,
      selectFlowMode,
      setMfaMethod,
      verifyTotpCode,
      verifyWithPasskey,
      rechallengeMfa,
      resetAuthFlow,
    }),
    [
      flowMode,
      pendingUser,
      mfaMethod,
      usedTotpCodes,
      enrolledPasskey,
      verifiedSession,
      startOwnerEnrollment,
      startReturningVerification,
      selectFlowMode,
      setMfaMethod,
      verifyTotpCode,
      verifyWithPasskey,
      rechallengeMfa,
      resetAuthFlow,
    ]
  );

  return (
    <AuthFlowContext.Provider value={value}>
      {children}
    </AuthFlowContext.Provider>
  );
}

export function useAuthFlow(): AuthFlowContextValue {
  const context = React.useContext(AuthFlowContext);
  if (!context) {
    throw new Error("useAuthFlow must be used within an AuthFlowProvider.");
  }
  return context;
}
