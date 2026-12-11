/**
 * Typed in-memory authentication and AAL2 MFA fixtures.
 *
 * Conventions:
 * - Column/property prefixes mirror Loombrace's Drizzle schema naming standard
 *   (`usr_`, `ses_`, `tfa_`, `pky_`, `org_`, `mem_`).
 * - All personas, organization names, domains (`cebuwave.example`), TOTP keys,
 *   and backup codes are strictly synthetic, Gitleaks-safe, and contain zero PII.
 */

export type AuthRole = "ORG_OWNER";
export type AuthFlowMode = "ENROLL_OWNER" | "VERIFY_RETURNING";
export type MfaMethod = "TOTP" | "PASSKEY";
export type PasskeyDeviceType = "multiDevice" | "singleDevice";
export type AuthHandoffDestination = "/setup" | "/dashboard";

export interface SyntheticUserRecord {
  readonly usr_id: string;
  readonly usr_full_name: string;
  readonly usr_email: string;
  readonly usr_email_verified: boolean;
  readonly usr_aal_level: "AAL2";
  readonly usr_mfa_enrolled: boolean;
}

export interface SyntheticOrgRecord {
  readonly org_id: string;
  readonly org_name: string;
  readonly org_slug: string;
  readonly org_region: string;
  readonly org_domain_example: string;
}

export interface SyntheticMembershipRecord {
  readonly mem_id: string;
  readonly org_id: string;
  readonly usr_id: string;
  readonly mem_role: AuthRole;
  readonly mem_status: "ACTIVE";
}

export interface SyntheticTotpRecord {
  readonly tfa_id: string;
  readonly usr_id: string;
  readonly tfa_issuer: string;
  readonly tfa_account_label: string;
  readonly tfa_manual_code: string;
  readonly tfa_period_seconds: 30;
  readonly tfa_digits: 6;
  readonly tfa_algorithm: "SHA-1";
  readonly tfa_backup_codes: readonly string[];
}

export interface SyntheticPasskeyRecord {
  readonly pky_id: string;
  readonly usr_id: string;
  readonly pky_credential_label: string;
  readonly pky_device_type: PasskeyDeviceType;
  readonly pky_backed_up: boolean;
  readonly pky_transports: readonly string[];
  readonly pky_registered_at_label: string;
}

export interface SessionGovernancePolicy {
  readonly ses_max_duration_hours: 24;
  readonly ses_idle_timeout_minutes: 60;
  readonly ses_aal_requirement: "AAL2";
  readonly ses_policy_label: string;
}

export interface PendingAuthUser {
  readonly usr_id: string;
  readonly org_id: string;
  readonly mem_id: string;
  readonly fullName: string;
  readonly email: string;
  readonly orgName: string;
  readonly role: AuthRole;
}

export interface VerifiedSessionRecord {
  readonly ses_id: string;
  readonly usr_id: string;
  readonly org_id: string;
  readonly mem_id: string;
  readonly mem_role: AuthRole;
  readonly usr_full_name: string;
  readonly usr_email: string;
  readonly org_name: string;
  readonly ses_aal_level: "AAL2";
  readonly ses_mfa_method: MfaMethod;
  readonly ses_flow_origin: AuthFlowMode;
  readonly ses_max_duration_hours: 24;
  readonly ses_idle_timeout_minutes: 60;
  readonly ses_next_destination: AuthHandoffDestination;
  readonly pky_device_type?: PasskeyDeviceType;
}

export const DEMO_TOTP_MANUAL_CODE = "DEMO-TOTP-LOOM-2026";

export const DEMO_TOTP_BACKUP_CODES: readonly string[] = [
  "DEMO-0001-AAAA",
  "DEMO-0002-BBBB",
  "DEMO-0003-CCCC",
  "DEMO-0004-DDDD",
  "DEMO-0005-EEEE",
  "DEMO-0006-FFFF",
] as const;

export const SYNTHETIC_ORG_DOMAIN = "cebuwave.example";

export const SAMPLE_RETURNING_OWNER_USER: SyntheticUserRecord = {
  usr_id: "usr_demo_001",
  usr_full_name: "Elena Reyes",
  usr_email: `elena.reyes@${SYNTHETIC_ORG_DOMAIN}`,
  usr_email_verified: true,
  usr_aal_level: "AAL2",
  usr_mfa_enrolled: true,
};

export const SAMPLE_RETURNING_ORG: SyntheticOrgRecord = {
  org_id: "org_demo_cebuwave",
  org_name: "CebuWave Logistics & BPO Inc.",
  org_slug: "cebuwave-logistics",
  org_region: "Metro Cebu, Philippines",
  org_domain_example: SYNTHETIC_ORG_DOMAIN,
};

export const SAMPLE_RETURNING_MEMBERSHIP: SyntheticMembershipRecord = {
  mem_id: "mem_demo_001",
  org_id: SAMPLE_RETURNING_ORG.org_id,
  usr_id: SAMPLE_RETURNING_OWNER_USER.usr_id,
  mem_role: "ORG_OWNER",
  mem_status: "ACTIVE",
};

export const SAMPLE_PENDING_OWNER: PendingAuthUser = {
  usr_id: SAMPLE_RETURNING_OWNER_USER.usr_id,
  org_id: SAMPLE_RETURNING_ORG.org_id,
  mem_id: SAMPLE_RETURNING_MEMBERSHIP.mem_id,
  fullName: SAMPLE_RETURNING_OWNER_USER.usr_full_name,
  email: SAMPLE_RETURNING_OWNER_USER.usr_email,
  orgName: SAMPLE_RETURNING_ORG.org_name,
  role: SAMPLE_RETURNING_MEMBERSHIP.mem_role,
};

export const SAMPLE_TOTP_ENROLLMENT: SyntheticTotpRecord = {
  tfa_id: "tfa_demo_001",
  usr_id: SAMPLE_RETURNING_OWNER_USER.usr_id,
  tfa_issuer: "Loombrace",
  tfa_account_label: SAMPLE_RETURNING_OWNER_USER.usr_email,
  tfa_manual_code: DEMO_TOTP_MANUAL_CODE,
  tfa_period_seconds: 30,
  tfa_digits: 6,
  tfa_algorithm: "SHA-1",
  tfa_backup_codes: DEMO_TOTP_BACKUP_CODES,
};

export const SAMPLE_ENROLLED_PASSKEY: SyntheticPasskeyRecord = {
  pky_id: "pky_demo_001",
  usr_id: SAMPLE_RETURNING_OWNER_USER.usr_id,
  pky_credential_label: "Workstation Platform Passkey",
  pky_device_type: "multiDevice",
  pky_backed_up: true,
  pky_transports: ["internal", "hybrid"],
  pky_registered_at_label: "Registered · Metro Cebu HQ",
};

export const SESSION_GOVERNANCE_POLICY: SessionGovernancePolicy = {
  ses_max_duration_hours: 24,
  ses_idle_timeout_minutes: 60,
  ses_aal_requirement: "AAL2",
  ses_policy_label: "24-hour maximum session · 60-minute idle timeout",
};

/**
 * Builds a synthetic otpauth:// display URI for the authenticator preview.
 * Uses only low-entropy demo placeholders and the synthetic `.example` domain.
 */
export function buildDemoOtpAuthUri(accountEmail?: string): string {
  const account =
    accountEmail?.trim() || SAMPLE_RETURNING_OWNER_USER.usr_email;
  const issuer = SAMPLE_TOTP_ENROLLMENT.tfa_issuer;
  const label = `${issuer}:${account}`;
  const params = new URLSearchParams({
    issuer,
    digits: String(SAMPLE_TOTP_ENROLLMENT.tfa_digits),
    period: String(SAMPLE_TOTP_ENROLLMENT.tfa_period_seconds),
  });
  params.set("secret", DEMO_TOTP_MANUAL_CODE);
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

export function createMockRegisteredPasskey(
  usrId: string
): SyntheticPasskeyRecord {
  return {
    pky_id: "pky_demo_enrolled_002",
    usr_id: usrId,
    pky_credential_label: "This Device · Synced Platform Passkey",
    pky_device_type: "multiDevice",
    pky_backed_up: true,
    pky_transports: ["internal", "hybrid"],
    pky_registered_at_label: "Just registered in this session",
  };
}
