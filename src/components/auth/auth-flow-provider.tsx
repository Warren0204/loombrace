"use client";

import * as React from "react";
import type { SessionContextDto } from "@/lib/authz";
import type { AuthFlowMode, MfaMethod } from "@/lib/fixtures/auth";

export interface LivePendingAccount {
  readonly fullName: string;
  readonly email: string;
  readonly orgName: string;
  readonly roleLabel: string;
}

export interface LiveTotpEnrollment {
  readonly totpUri: string;
  readonly manualSecret: string;
  readonly backupCodes: readonly string[];
}

export interface StartOwnerEnrollmentInput {
  readonly fullName: string;
  readonly email: string;
  readonly orgName: string;
  readonly enrollment?: LiveTotpEnrollment | null;
}

export interface StartReturningVerificationInput {
  readonly email: string;
  readonly fullName?: string;
  readonly orgName?: string;
  readonly roleLabel?: string;
  readonly twoFactorMethods?: readonly string[];
}

export interface AuthFlowContextValue {
  readonly flowMode: AuthFlowMode | null;
  readonly pendingAccount: LivePendingAccount | null;
  readonly mfaMethod: MfaMethod;
  readonly totpEnrollment: LiveTotpEnrollment | null;
  readonly twoFactorMethods: readonly string[];
  readonly sessionContext: SessionContextDto | null;
  readonly verifiedFactor: MfaMethod | null;
  readonly startOwnerEnrollment: (input: StartOwnerEnrollmentInput) => void;
  readonly setTotpEnrollment: (enrollment: LiveTotpEnrollment | null) => void;
  readonly startReturningVerification: (
    input: StartReturningVerificationInput,
    preferredMethod?: MfaMethod
  ) => void;
  readonly selectFlowMode: (mode: AuthFlowMode) => void;
  readonly setMfaMethod: (method: MfaMethod) => void;
  readonly completeLiveVerification: (
    context: SessionContextDto,
    factor: MfaMethod
  ) => void;
  readonly refreshSessionContext: () => Promise<SessionContextDto | null>;
  readonly clearVerifiedStateForRechallenge: () => void;
  readonly resetAuthFlow: () => void;
}

const AuthFlowContext = React.createContext<AuthFlowContextValue | null>(null);

/**
 * Extracts the Base32 `secret` query parameter from an `otpauth://totp/...` URI
 * for manual authenticator entry.
 */
export function extractManualSecretFromTotpUri(totpUri: string): string {
  try {
    const parsed = new URL(totpUri);
    const secret = parsed.searchParams.get("secret")?.trim();
    return secret || "";
  } catch {
    const match = /[?&]secret=([^&]+)/i.exec(totpUri);
    return match ? decodeURIComponent(match[1]) : "";
  }
}

/**
 * Queries `GET /api/auth/session-context` without browser caching to resolve
 * the authenticated user's verified role, AAL level, active organization, and
 * authorized home route.
 */
export async function fetchSessionContext(): Promise<SessionContextDto | null> {
  try {
    const response = await fetch("/api/auth/session-context", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      return null;
    }
    const data: unknown = await response.json();
    if (
      data &&
      typeof data === "object" &&
      "authenticated" in data &&
      (data as { authenticated?: unknown }).authenticated === true
    ) {
      return data as SessionContextDto;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Strictly in-memory authentication and AAL2 MFA flow provider.
 * Never persists credentials, PII, MFA codes, or session data to
 * `localStorage`, `sessionStorage`, or URL query parameters (ASVS V14.2.1).
 */
export function AuthFlowProvider({ children }: { children: React.ReactNode }) {
  const [flowMode, setFlowModeState] = React.useState<AuthFlowMode | null>(null);
  const [pendingAccount, setPendingAccount] =
    React.useState<LivePendingAccount | null>(null);
  const [mfaMethod, setMfaMethodState] = React.useState<MfaMethod>("TOTP");
  const [totpEnrollment, setTotpEnrollmentState] =
    React.useState<LiveTotpEnrollment | null>(null);
  const [twoFactorMethods, setTwoFactorMethods] = React.useState<
    readonly string[]
  >(["totp"]);
  const [sessionContext, setSessionContext] =
    React.useState<SessionContextDto | null>(null);
  const [verifiedFactor, setVerifiedFactor] = React.useState<MfaMethod | null>(
    null
  );

  const startOwnerEnrollment = React.useCallback(
    (input: StartOwnerEnrollmentInput) => {
      setPendingAccount({
        fullName: input.fullName.trim(),
        email: input.email.trim().toLowerCase(),
        orgName: input.orgName.trim(),
        roleLabel: "ORG_OWNER",
      });
      setFlowModeState("ENROLL_OWNER");
      setMfaMethodState("TOTP");
      setTotpEnrollmentState(input.enrollment ?? null);
      setVerifiedFactor(null);
    },
    []
  );

  const setTotpEnrollment = React.useCallback(
    (enrollment: LiveTotpEnrollment | null) => {
      setTotpEnrollmentState(enrollment);
    },
    []
  );

  const startReturningVerification = React.useCallback(
    (
      input: StartReturningVerificationInput,
      preferredMethod: MfaMethod = "TOTP"
    ) => {
      setPendingAccount({
        fullName: input.fullName?.trim() || input.email.trim().toLowerCase(),
        email: input.email.trim().toLowerCase(),
        orgName: input.orgName?.trim() || "Loombrace Workspace",
        roleLabel: input.roleLabel || "AAL2 Account",
      });
      setFlowModeState("VERIFY_RETURNING");
      setMfaMethodState(preferredMethod);
      setTwoFactorMethods(
        input.twoFactorMethods && input.twoFactorMethods.length > 0
          ? input.twoFactorMethods
          : ["totp"]
      );
      setTotpEnrollmentState(null);
      setSessionContext(null);
      setVerifiedFactor(null);
    },
    []
  );

  const selectFlowMode = React.useCallback((mode: AuthFlowMode) => {
    setFlowModeState(mode);
    setVerifiedFactor(null);
  }, []);

  const setMfaMethod = React.useCallback((method: MfaMethod) => {
    setMfaMethodState(method);
  }, []);

  const completeLiveVerification = React.useCallback(
    (context: SessionContextDto, factor: MfaMethod) => {
      setSessionContext(context);
      setVerifiedFactor(factor);
      setPendingAccount({
        fullName: context.user.name,
        email: context.user.email,
        orgName: context.organization?.name ?? "Platform Control Plane",
        roleLabel: context.role.groupCode,
      });
    },
    []
  );

  const refreshSessionContext =
    React.useCallback(async (): Promise<SessionContextDto | null> => {
      const ctx = await fetchSessionContext();
      setSessionContext(ctx);
      if (ctx) {
        setPendingAccount((current) => ({
          fullName: ctx.user.name,
          email: ctx.user.email,
          orgName:
            ctx.organization?.name ??
            current?.orgName ??
            (ctx.role.kind === "PLATFORM_SUPERADMIN"
              ? "Platform Control Plane"
              : "Loombrace Workspace"),
          roleLabel: ctx.role.groupCode,
        }));
      }
      return ctx;
    }, []);

  const clearVerifiedStateForRechallenge = React.useCallback(() => {
    setVerifiedFactor(null);
    setFlowModeState("VERIFY_RETURNING");
  }, []);

  const resetAuthFlow = React.useCallback(() => {
    setFlowModeState(null);
    setPendingAccount(null);
    setMfaMethodState("TOTP");
    setTotpEnrollmentState(null);
    setTwoFactorMethods(["totp"]);
    setSessionContext(null);
    setVerifiedFactor(null);
  }, []);

  const value = React.useMemo<AuthFlowContextValue>(
    () => ({
      flowMode,
      pendingAccount,
      mfaMethod,
      totpEnrollment,
      twoFactorMethods,
      sessionContext,
      verifiedFactor,
      startOwnerEnrollment,
      setTotpEnrollment,
      startReturningVerification,
      selectFlowMode,
      setMfaMethod,
      completeLiveVerification,
      refreshSessionContext,
      clearVerifiedStateForRechallenge,
      resetAuthFlow,
    }),
    [
      flowMode,
      pendingAccount,
      mfaMethod,
      totpEnrollment,
      twoFactorMethods,
      sessionContext,
      verifiedFactor,
      startOwnerEnrollment,
      setTotpEnrollment,
      startReturningVerification,
      selectFlowMode,
      setMfaMethod,
      completeLiveVerification,
      refreshSessionContext,
      clearVerifiedStateForRechallenge,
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
