/**
 * Typed synthetic multi-tenant fixtures and initial state factories for the
 * Isolated Platform Superadmin Control Plane (`/superadmin`).
 *
 * Conventions:
 * - Mirrors Loombrace's schema-aligned prefix naming standard:
 *   `org_`, `dmn_`, `ent_`, `sub_`, `obx_`, `aud_`.
 * - Zero hardcoded plan names: all numeric seat/storage/file/email limits,
 *   capability flags, and contract grandfathering overrides live strictly in
 *   `organization_entitlements` (`ent_*`, `ent_overrides_json`).
 * - Zero employee 201 files, zero PEME clinical data, and zero employee SPI.
 * - Gitleaks CI safe: RFC 2606 `.example` domains, low-entropy synthetic IDs,
 *   and digests derived via `computeDeterministicSha256Preview()`.
 */

import type {
  OrgEmailPolicyMode,
  SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import { computeDeterministicSha256Preview } from "@/lib/workspace/self-service";

export const SUPERADMIN_REFERENCE_NOW_ISO_UTC = "2026-12-12T06:00:00Z";
export const RECOVERY_TOKEN_TTL_MINUTES = 15;
export const DEFAULT_GUIDED_PILOT_DAYS = 30;
export const MIN_GUIDED_PILOT_DAYS = 7;
export const MAX_GUIDED_PILOT_DAYS = 90;

export const MB_BYTES = 1024 * 1024;
export const GB_BYTES = 1024 * 1024 * 1024;

export type PlatformJurisdiction = "PH" | "GLOBAL";

export type PlatformEntitlementStatus =
  | "SANDBOX"
  | "TRIAL_ACTIVE"
  | "GUIDED_PILOT"
  | "SUBSCRIBED_ACTIVE"
  | "PAST_DUE_GRACE"
  | "READ_ONLY_ARCHIVE"
  | "SUSPENDED";

export type SubscriptionProvider = "HITPAY" | "PADDLE" | "OFFLINE_INVOICE";

export type SubscriptionBillingInterval = "MONTHLY" | "ANNUAL";

export type SubscriptionCurrency = "PHP" | "USD";

export type OutboxJobStatus =
  | "PENDING"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED_RETRY"
  | "DEAD_LETTER"
  | "QUOTA_EXCEEDED";

export type PlatformDomainStatus =
  | "UNCONFIGURED"
  | "PENDING_VERIFICATION"
  | "VERIFIED";

export type SuperadminActorRole =
  | "PLATFORM_SUPERADMIN"
  | "ORG_OWNER"
  | "PEOPLE_ADMIN"
  | "PEOPLE_ADMIN_SCOPED"
  | "PEOPLE_MANAGER"
  | "EMPLOYEE"
  | "PRE_BOARDING";

export type TenantPiiResourceType =
  | "VAULT_201_BINARY"
  | "HEALTH_PEME"
  | "EMPLOYEE_SPI";

export type SuperadminAuditAction =
  | "TENANT_GUIDED_PILOT_PROVISIONED"
  | "TENANT_OFFLINE_INVOICE_ACTIVATED"
  | "TENANT_SUSPENDED"
  | "TENANT_REACTIVATED"
  | "RECOVERY_DNS_TOKEN_ISSUED"
  | "RECOVERY_DNS_VERIFIED"
  | "EMERGENCY_OWNERSHIP_TRANSFER"
  | "OUTBOX_DEAD_LETTER_REQUEUED"
  | "EXPIRED_TRIAL_ARCHIVE_PURGED"
  | "SUPERADMIN_PII_SNOOPING_BLOCKED"
  | "AUDIT_TAMPER_BLOCKED";

export interface SuperadminOperatorSession {
  readonly actorRole: SuperadminActorRole;
  readonly actorEmail: string;
  readonly actorLabel: string;
  readonly aal2Verified: boolean;
  readonly isSandboxSession: boolean;
}

export interface SuperadminSessionPreset {
  readonly presetId: string;
  readonly label: string;
  readonly session: SuperadminOperatorSession;
}

export interface EntitlementOverridesJson {
  readonly grandfathered_unit_rate?: number;
  readonly currency?: SubscriptionCurrency;
  readonly locked_months?: number;
  readonly contract_ref?: string;
  readonly notes?: string;
}

export interface PlatformTenantEntitlements {
  readonly ent_id: string;
  readonly ent_org_id: string;
  readonly ent_status: PlatformEntitlementStatus;
  readonly ent_previous_status: PlatformEntitlementStatus | null;
  readonly ent_max_active_employees: number;
  readonly ent_max_storage_bytes: number;
  readonly ent_max_file_bytes: number;
  readonly ent_max_outbound_emails: number;
  readonly ent_can_use_webhooks: boolean;
  readonly ent_can_use_custom_groups: boolean;
  readonly ent_can_use_corporate_domain_lock: boolean;
  readonly ent_can_use_bulk_csv: boolean;
  readonly ent_trial_extended: boolean;
  readonly ent_expires_at_utc: string | null;
  readonly ent_archive_purge_at_utc: string | null;
  readonly ent_overrides_json: EntitlementOverridesJson | null;
}

export interface PlatformTenantDomain {
  readonly dmn_id: string;
  readonly dmn_org_id: string;
  readonly dmn_hostname: string | null;
  readonly dmn_status: PlatformDomainStatus;
  readonly dmn_verified_at_utc: string | null;
  readonly dmn_recovery_txt_host: string | null;
  readonly dmn_recovery_token: string | null;
  readonly dmn_recovery_issued_at_utc: string | null;
  readonly dmn_recovery_expires_at: string | null;
  readonly dmn_recovery_dns_verified_at_utc: string | null;
  readonly dmn_recovery_sequence: number;
}

export interface PlatformSubscriptionRecord {
  readonly sub_id: string;
  readonly sub_org_id: string;
  readonly sub_provider: SubscriptionProvider;
  readonly sub_status:
    | "ACTIVE"
    | "PILOT"
    | "TRIAL"
    | "PAST_DUE"
    | "ARCHIVED"
    | "SUSPENDED"
    | "SANDBOX";
  readonly sub_billing_interval: SubscriptionBillingInterval;
  readonly sub_currency: SubscriptionCurrency;
  readonly sub_seat_quantity: number;
  readonly sub_invoice_ref: string | null;
  readonly sub_last_provider_event_id: string | null;
  readonly sub_current_period_end_utc: string | null;
  readonly sub_updated_at_utc: string;
}

/**
 * Control-plane tenant projection containing strictly organizational billing,
 * entitlement, domain, and owner-continuity metadata — zero employee 201 files,
 * zero PEME records, and zero employee SPI.
 */
export interface PlatformTenantRecord {
  readonly org_id: string;
  readonly org_slug: string;
  readonly org_name: string;
  readonly org_jurisdiction: PlatformJurisdiction;
  readonly org_default_timezone: SetupTimezoneId;
  readonly org_is_sandbox: boolean;
  readonly org_email_policy_mode: OrgEmailPolicyMode;
  readonly org_active_employee_count: number;
  readonly org_storage_used_bytes: number;
  readonly org_primary_owner_email: string;
  readonly org_dpo_contact_email: string;
  readonly org_active_owner_count: number;
  readonly org_owner_direct_report_count: number;
  readonly org_owner_session_revocation_count: number;
  readonly org_created_at_utc: string;
  readonly org_suspended_reason: string | null;
  readonly domain: PlatformTenantDomain;
  readonly entitlements: PlatformTenantEntitlements;
  readonly subscription: PlatformSubscriptionRecord;
}

export type PlatformOutboxJobType =
  | "BILLING_WEBHOOK_RECONCILE"
  | "PILOT_EXPIRY_REMINDER_EMAIL"
  | "GUIDED_PILOT_INVITE_EMAIL"
  | "OUTBOUND_EMAIL_DISPATCH"
  | "EMERGENCY_OWNERSHIP_TRANSFER_NOTICE";

export interface PlatformOutboxJob {
  readonly obx_id: string;
  readonly obx_org_id: string;
  readonly obx_org_name: string;
  readonly obx_job_type: PlatformOutboxJobType;
  readonly obx_provider: SubscriptionProvider;
  readonly obx_status: OutboxJobStatus;
  readonly obx_attempt_count: number;
  readonly obx_max_attempts: number;
  readonly obx_idempotency_key: string;
  readonly obx_last_error_code: string | null;
  readonly obx_last_error_summary: string | null;
  readonly obx_payload_summary_json: string;
  readonly obx_next_retry_at_utc: string | null;
  readonly obx_updated_at_utc: string;
}

export interface SuperadminAuditLogEntry {
  readonly aud_id: string;
  readonly aud_org_id: string | null;
  readonly aud_org_name: string;
  readonly aud_actor_email: string;
  readonly aud_actor_role: SuperadminActorRole;
  readonly aud_is_superadmin: true;
  readonly aud_action: SuperadminAuditAction;
  readonly aud_http_status: number;
  readonly aud_summary: string;
  readonly aud_reason: string;
  readonly aud_legal_proof_sha256: string | null;
  readonly aud_dns_verified_at_utc: string | null;
  readonly aud_r2_binary_accessed: false;
  readonly aud_payload_sha256: string;
  readonly aud_created_at_utc: string;
}

export const DEFAULT_SUPERADMIN_SESSION: SuperadminOperatorSession = {
  actorRole: "PLATFORM_SUPERADMIN",
  actorEmail: "ops.superadmin@loombrace.example",
  actorLabel: "Platform Superadmin (AAL2 Verified)",
  aal2Verified: true,
  isSandboxSession: false,
};

export const SUPERADMIN_SESSION_PRESETS: readonly SuperadminSessionPreset[] = [
  {
    presetId: "superadmin-aal2",
    label: "Platform Superadmin · AAL2 Verified (200)",
    session: DEFAULT_SUPERADMIN_SESSION,
  },
  {
    presetId: "superadmin-no-aal2",
    label: "Platform Superadmin · AAL2 Unverified (403)",
    session: {
      actorRole: "PLATFORM_SUPERADMIN",
      actorEmail: "ops.superadmin@loombrace.example",
      actorLabel: "Platform Superadmin (AAL2 Unverified)",
      aal2Verified: false,
      isSandboxSession: false,
    },
  },
  {
    presetId: "sandbox-session",
    label: "Interactive Sandbox Session (403)",
    session: {
      actorRole: "PLATFORM_SUPERADMIN",
      actorEmail: "demo.evaluator@loombrace.example",
      actorLabel: "Sandbox Evaluator Session",
      aal2Verified: true,
      isSandboxSession: true,
    },
  },
  {
    presetId: "tenant-org-owner",
    label: "Tenant Actor: ORG_OWNER (403)",
    session: {
      actorRole: "ORG_OWNER",
      actorEmail: "elena.reyes@cebuwave.example",
      actorLabel: "Elena Reyes (ORG_OWNER)",
      aal2Verified: true,
      isSandboxSession: false,
    },
  },
  {
    presetId: "tenant-people-admin",
    label: "Tenant Actor: PEOPLE_ADMIN (403)",
    session: {
      actorRole: "PEOPLE_ADMIN",
      actorEmail: "camille.soriano@cebuwave.example",
      actorLabel: "Camille Soriano (PEOPLE_ADMIN)",
      aal2Verified: true,
      isSandboxSession: false,
    },
  },
  {
    presetId: "tenant-people-admin-scoped",
    label: "Tenant Actor: PEOPLE_ADMIN_SCOPED (403)",
    session: {
      actorRole: "PEOPLE_ADMIN_SCOPED",
      actorEmail: "marco.villanueva@cebuwave.example",
      actorLabel: "Marco Villanueva (PEOPLE_ADMIN_SCOPED)",
      aal2Verified: true,
      isSandboxSession: false,
    },
  },
  {
    presetId: "tenant-people-manager",
    label: "Tenant Actor: PEOPLE_MANAGER (403)",
    session: {
      actorRole: "PEOPLE_MANAGER",
      actorEmail: "rafael.mendoza@cebuwave.example",
      actorLabel: "Rafael Mendoza (PEOPLE_MANAGER)",
      aal2Verified: false,
      isSandboxSession: false,
    },
  },
  {
    presetId: "tenant-employee",
    label: "Tenant Actor: EMPLOYEE (403)",
    session: {
      actorRole: "EMPLOYEE",
      actorEmail: "bea.navarro@cebuwave.example",
      actorLabel: "Bea Navarro (EMPLOYEE)",
      aal2Verified: false,
      isSandboxSession: false,
    },
  },
  {
    presetId: "tenant-preboarding",
    label: "Tenant Actor: PRE_BOARDING (403)",
    session: {
      actorRole: "PRE_BOARDING",
      actorEmail: "andrea.lim@personal.example",
      actorLabel: "Andrea Lim (PRE_BOARDING)",
      aal2Verified: false,
      isSandboxSession: false,
    },
  },
] as const;

export const SAMPLE_RECOVERY_LEGAL_PROOF = {
  boardResolutionRef: "SEC-CERT-2026-MACTAN-014",
  legalProofSha256: computeDeterministicSha256Preview(
    "SEC-CERT-2026-MACTAN-014|mactanpeak.example|NOTARIZED-ENF-PDFA"
  ),
  notaryCommissionNo: "NC-CEBU-2026-0418",
  edstReference: "EDST-PH-2026-008492",
} as const;

export function createInitialPlatformTenants(): PlatformTenantRecord[] {
  return [
    {
      org_id: "org-cebuwave",
      org_slug: "cebuwave",
      org_name: "CebuWave Operations Inc.",
      org_jurisdiction: "PH",
      org_default_timezone: "Asia/Manila",
      org_is_sandbox: false,
      org_email_policy_mode: "CORPORATE_DOMAIN_ONLY",
      org_active_employee_count: 10,
      org_storage_used_bytes: Math.round(1.2 * GB_BYTES),
      org_primary_owner_email: "elena.reyes@cebuwave.example",
      org_dpo_contact_email: "camille.soriano@cebuwave.example",
      org_active_owner_count: 2,
      org_owner_direct_report_count: 2,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-06-01T02:00:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-cebuwave",
        dmn_org_id: "org-cebuwave",
        dmn_hostname: "cebuwave.example",
        dmn_status: "VERIFIED",
        dmn_verified_at_utc: "2026-06-01T04:15:00Z",
        dmn_recovery_txt_host: "_recovery.cebuwave.example",
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-cebuwave",
        ent_org_id: "org-cebuwave",
        ent_status: "SUBSCRIBED_ACTIVE",
        ent_previous_status: null,
        ent_max_active_employees: 50,
        ent_max_storage_bytes: 25 * GB_BYTES,
        ent_max_file_bytes: 10 * MB_BYTES,
        ent_max_outbound_emails: 5000,
        ent_can_use_webhooks: true,
        ent_can_use_custom_groups: true,
        ent_can_use_corporate_domain_lock: true,
        ent_can_use_bulk_csv: true,
        ent_trial_extended: false,
        ent_expires_at_utc: "2027-06-01T00:00:00Z",
        ent_archive_purge_at_utc: null,
        ent_overrides_json: {
          grandfathered_unit_rate: 99,
          currency: "PHP",
          locked_months: 24,
          contract_ref: "FP-2026-001",
          notes: "Founding Partner PHP 99 per active seat locked for 24 months.",
        },
      },
      subscription: {
        sub_id: "sub-cebuwave",
        sub_org_id: "org-cebuwave",
        sub_provider: "HITPAY",
        sub_status: "ACTIVE",
        sub_billing_interval: "ANNUAL",
        sub_currency: "PHP",
        sub_seat_quantity: 50,
        sub_invoice_ref: "HP-INV-2026-0601",
        sub_last_provider_event_id: "evt-hitpay-demo-8820",
        sub_current_period_end_utc: "2027-06-01T00:00:00Z",
        sub_updated_at_utc: "2026-12-01T01:00:00Z",
      },
    },
    {
      org_id: "org-mactanbpo",
      org_slug: "mactanpeak",
      org_name: "Mactan Peak Support Corp.",
      org_jurisdiction: "PH",
      org_default_timezone: "Asia/Manila",
      org_is_sandbox: false,
      org_email_policy_mode: "CORPORATE_DOMAIN_ONLY",
      org_active_employee_count: 68,
      org_storage_used_bytes: Math.round(8.4 * GB_BYTES),
      org_primary_owner_email: "carlos.dy@mactanpeak.example",
      org_dpo_contact_email: "marisol.tan@mactanpeak.example",
      org_active_owner_count: 1,
      org_owner_direct_report_count: 3,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-11-26T03:00:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-mactanbpo",
        dmn_org_id: "org-mactanbpo",
        dmn_hostname: "mactanpeak.example",
        dmn_status: "VERIFIED",
        dmn_verified_at_utc: "2026-11-26T05:30:00Z",
        dmn_recovery_txt_host: "_recovery.mactanpeak.example",
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-mactanbpo",
        ent_org_id: "org-mactanbpo",
        ent_status: "GUIDED_PILOT",
        ent_previous_status: null,
        ent_max_active_employees: 100,
        ent_max_storage_bytes: 50 * GB_BYTES,
        ent_max_file_bytes: 10 * MB_BYTES,
        ent_max_outbound_emails: 10000,
        ent_can_use_webhooks: true,
        ent_can_use_custom_groups: true,
        ent_can_use_corporate_domain_lock: true,
        ent_can_use_bulk_csv: true,
        ent_trial_extended: false,
        ent_expires_at_utc: "2026-12-26T23:59:59Z",
        ent_archive_purge_at_utc: null,
        ent_overrides_json: null,
      },
      subscription: {
        sub_id: "sub-mactanbpo",
        sub_org_id: "org-mactanbpo",
        sub_provider: "OFFLINE_INVOICE",
        sub_status: "PILOT",
        sub_billing_interval: "ANNUAL",
        sub_currency: "PHP",
        sub_seat_quantity: 100,
        sub_invoice_ref: "PILOT-2026-1126",
        sub_last_provider_event_id: "evt-offline-pilot-1126",
        sub_current_period_end_utc: "2026-12-26T23:59:59Z",
        sub_updated_at_utc: "2026-11-26T03:00:00Z",
      },
    },
    {
      org_id: "org-kestrel",
      org_slug: "kestrelstudio",
      org_name: "Kestrel Studio Remote LLC",
      org_jurisdiction: "GLOBAL",
      org_default_timezone: "America/New_York",
      org_is_sandbox: false,
      org_email_policy_mode: "CORPORATE_DOMAIN_ONLY",
      org_active_employee_count: 24,
      org_storage_used_bytes: Math.round(3.1 * GB_BYTES),
      org_primary_owner_email: "claire.bennett@kestrelstudio.example",
      org_dpo_contact_email: "daniel.cho@kestrelstudio.example",
      org_active_owner_count: 2,
      org_owner_direct_report_count: 0,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-08-14T14:00:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-kestrel",
        dmn_org_id: "org-kestrel",
        dmn_hostname: "kestrelstudio.example",
        dmn_status: "VERIFIED",
        dmn_verified_at_utc: "2026-08-14T15:10:00Z",
        dmn_recovery_txt_host: "_recovery.kestrelstudio.example",
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-kestrel",
        ent_org_id: "org-kestrel",
        ent_status: "SUBSCRIBED_ACTIVE",
        ent_previous_status: null,
        ent_max_active_employees: 40,
        ent_max_storage_bytes: 20 * GB_BYTES,
        ent_max_file_bytes: 10 * MB_BYTES,
        ent_max_outbound_emails: 4000,
        ent_can_use_webhooks: true,
        ent_can_use_custom_groups: true,
        ent_can_use_corporate_domain_lock: true,
        ent_can_use_bulk_csv: true,
        ent_trial_extended: false,
        ent_expires_at_utc: "2027-08-14T00:00:00Z",
        ent_archive_purge_at_utc: null,
        ent_overrides_json: null,
      },
      subscription: {
        sub_id: "sub-kestrel",
        sub_org_id: "org-kestrel",
        sub_provider: "PADDLE",
        sub_status: "ACTIVE",
        sub_billing_interval: "MONTHLY",
        sub_currency: "USD",
        sub_seat_quantity: 40,
        sub_invoice_ref: "PDL-INV-2026-1201",
        sub_last_provider_event_id: "evt-paddle-demo-4412",
        sub_current_period_end_utc: "2027-01-14T00:00:00Z",
        sub_updated_at_utc: "2026-12-05T12:00:00Z",
      },
    },
    {
      org_id: "org-sugbo",
      org_slug: "sugbofreight",
      org_name: "Sugbo Freight Logistics Inc.",
      org_jurisdiction: "PH",
      org_default_timezone: "Asia/Manila",
      org_is_sandbox: false,
      org_email_policy_mode: "PERSONAL_EMAIL_MFA_REQUIRED",
      org_active_employee_count: 12,
      org_storage_used_bytes: Math.round(0.4 * GB_BYTES),
      org_primary_owner_email: "ramon.cabrera@personal.example",
      org_dpo_contact_email: "grace.cabrera@personal.example",
      org_active_owner_count: 1,
      org_owner_direct_report_count: 4,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-11-28T01:30:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-sugbo",
        dmn_org_id: "org-sugbo",
        dmn_hostname: null,
        dmn_status: "UNCONFIGURED",
        dmn_verified_at_utc: null,
        dmn_recovery_txt_host: null,
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-sugbo",
        ent_org_id: "org-sugbo",
        ent_status: "TRIAL_ACTIVE",
        ent_previous_status: null,
        ent_max_active_employees: 15,
        ent_max_storage_bytes: 5 * GB_BYTES,
        ent_max_file_bytes: 5 * MB_BYTES,
        ent_max_outbound_emails: 500,
        ent_can_use_webhooks: false,
        ent_can_use_custom_groups: false,
        ent_can_use_corporate_domain_lock: false,
        ent_can_use_bulk_csv: true,
        ent_trial_extended: true,
        ent_expires_at_utc: "2026-12-19T23:59:59Z",
        ent_archive_purge_at_utc: null,
        ent_overrides_json: null,
      },
      subscription: {
        sub_id: "sub-sugbo",
        sub_org_id: "org-sugbo",
        sub_provider: "HITPAY",
        sub_status: "TRIAL",
        sub_billing_interval: "MONTHLY",
        sub_currency: "PHP",
        sub_seat_quantity: 15,
        sub_invoice_ref: null,
        sub_last_provider_event_id: "evt-hitpay-demo-7310",
        sub_current_period_end_utc: "2026-12-19T23:59:59Z",
        sub_updated_at_utc: "2026-12-08T04:00:00Z",
      },
    },
    {
      org_id: "org-harborline",
      org_slug: "harborline",
      org_name: "Harborline Advisory Co.",
      org_jurisdiction: "PH",
      org_default_timezone: "Asia/Manila",
      org_is_sandbox: false,
      org_email_policy_mode: "CORPORATE_DOMAIN_ONLY",
      org_active_employee_count: 18,
      org_storage_used_bytes: Math.round(2.6 * GB_BYTES),
      org_primary_owner_email: "victor.salazar@harborline.example",
      org_dpo_contact_email: "nina.velasco@harborline.example",
      org_active_owner_count: 1,
      org_owner_direct_report_count: 2,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-04-10T02:00:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-harborline",
        dmn_org_id: "org-harborline",
        dmn_hostname: "harborline.example",
        dmn_status: "VERIFIED",
        dmn_verified_at_utc: "2026-04-10T03:00:00Z",
        dmn_recovery_txt_host: "_recovery.harborline.example",
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-harborline",
        ent_org_id: "org-harborline",
        ent_status: "READ_ONLY_ARCHIVE",
        ent_previous_status: "PAST_DUE_GRACE",
        ent_max_active_employees: 25,
        ent_max_storage_bytes: 10 * GB_BYTES,
        ent_max_file_bytes: 5 * MB_BYTES,
        ent_max_outbound_emails: 1000,
        ent_can_use_webhooks: false,
        ent_can_use_custom_groups: false,
        ent_can_use_corporate_domain_lock: true,
        ent_can_use_bulk_csv: false,
        ent_trial_extended: false,
        ent_expires_at_utc: "2026-12-06T00:00:00Z",
        ent_archive_purge_at_utc: "2027-01-05T00:00:00Z",
        ent_overrides_json: null,
      },
      subscription: {
        sub_id: "sub-harborline",
        sub_org_id: "org-harborline",
        sub_provider: "HITPAY",
        sub_status: "ARCHIVED",
        sub_billing_interval: "MONTHLY",
        sub_currency: "PHP",
        sub_seat_quantity: 25,
        sub_invoice_ref: "HP-INV-2026-1106",
        sub_last_provider_event_id: "evt-hitpay-demo-9041",
        sub_current_period_end_utc: "2026-12-06T00:00:00Z",
        sub_updated_at_utc: "2026-12-06T00:05:00Z",
      },
    },
    {
      org_id: "org-sandbox",
      org_slug: "loombrace-sandbox",
      org_name: "Loombrace Interactive Sandbox",
      org_jurisdiction: "PH",
      org_default_timezone: "Asia/Manila",
      org_is_sandbox: true,
      org_email_policy_mode: "PERSONAL_EMAIL_MFA_REQUIRED",
      org_active_employee_count: 12,
      org_storage_used_bytes: Math.round(0.2 * GB_BYTES),
      org_primary_owner_email: "sandbox.owner@loombrace.example",
      org_dpo_contact_email: "sandbox.dpo@loombrace.example",
      org_active_owner_count: 1,
      org_owner_direct_report_count: 0,
      org_owner_session_revocation_count: 0,
      org_created_at_utc: "2026-01-01T00:00:00Z",
      org_suspended_reason: null,
      domain: {
        dmn_id: "dmn-sandbox",
        dmn_org_id: "org-sandbox",
        dmn_hostname: null,
        dmn_status: "UNCONFIGURED",
        dmn_verified_at_utc: null,
        dmn_recovery_txt_host: null,
        dmn_recovery_token: null,
        dmn_recovery_issued_at_utc: null,
        dmn_recovery_expires_at: null,
        dmn_recovery_dns_verified_at_utc: null,
        dmn_recovery_sequence: 0,
      },
      entitlements: {
        ent_id: "ent-sandbox",
        ent_org_id: "org-sandbox",
        ent_status: "SANDBOX",
        ent_previous_status: null,
        ent_max_active_employees: 25,
        ent_max_storage_bytes: 2 * GB_BYTES,
        ent_max_file_bytes: 5 * MB_BYTES,
        ent_max_outbound_emails: 200,
        ent_can_use_webhooks: true,
        ent_can_use_custom_groups: true,
        ent_can_use_corporate_domain_lock: false,
        ent_can_use_bulk_csv: true,
        ent_trial_extended: false,
        ent_expires_at_utc: null,
        ent_archive_purge_at_utc: null,
        ent_overrides_json: null,
      },
      subscription: {
        sub_id: "sub-sandbox",
        sub_org_id: "org-sandbox",
        sub_provider: "OFFLINE_INVOICE",
        sub_status: "SANDBOX",
        sub_billing_interval: "MONTHLY",
        sub_currency: "PHP",
        sub_seat_quantity: 25,
        sub_invoice_ref: null,
        sub_last_provider_event_id: null,
        sub_current_period_end_utc: null,
        sub_updated_at_utc: "2026-01-01T00:00:00Z",
      },
    },
  ];
}

export function createInitialPlatformOutboxJobs(): PlatformOutboxJob[] {
  return [
    {
      obx_id: "obx-001",
      obx_org_id: "org-harborline",
      obx_org_name: "Harborline Advisory Co.",
      obx_job_type: "BILLING_WEBHOOK_RECONCILE",
      obx_provider: "HITPAY",
      obx_status: "DEAD_LETTER",
      obx_attempt_count: 5,
      obx_max_attempts: 5,
      obx_idempotency_key: "obx-demo-001",
      obx_last_error_code: "ERR_WEBHOOK_RECONCILE_TIMEOUT",
      obx_last_error_summary:
        "Upstream HitPay reconciliation endpoint timed out after 5 exponential backoff attempts.",
      obx_payload_summary_json: JSON.stringify(
        {
          org_id: "org-harborline",
          sub_provider: "HITPAY",
          sub_last_provider_event_id: "evt-hitpay-demo-9041",
          ent_status: "READ_ONLY_ARCHIVE",
          pii_redacted: true,
        },
        null,
        2
      ),
      obx_next_retry_at_utc: null,
      obx_updated_at_utc: "2026-12-12T04:15:00Z",
    },
    {
      obx_id: "obx-002",
      obx_org_id: "org-mactanbpo",
      obx_org_name: "Mactan Peak Support Corp.",
      obx_job_type: "PILOT_EXPIRY_REMINDER_EMAIL",
      obx_provider: "OFFLINE_INVOICE",
      obx_status: "FAILED_RETRY",
      obx_attempt_count: 2,
      obx_max_attempts: 5,
      obx_idempotency_key: "obx-demo-002",
      obx_last_error_code: "ERR_SMTP_DEFERRED_421",
      obx_last_error_summary:
        "Mail relay temporarily deferred billing contact notice; eligible for manual requeue.",
      obx_payload_summary_json: JSON.stringify(
        {
          org_id: "org-mactanbpo",
          ent_status: "GUIDED_PILOT",
          days_until_expiry: 14,
          recipient_role: "ORG_OWNER_BILLING_CONTACT",
          pii_redacted: true,
        },
        null,
        2
      ),
      obx_next_retry_at_utc: "2026-12-12T06:30:00Z",
      obx_updated_at_utc: "2026-12-12T05:10:00Z",
    },
    {
      obx_id: "obx-003",
      obx_org_id: "org-sugbo",
      obx_org_name: "Sugbo Freight Logistics Inc.",
      obx_job_type: "OUTBOUND_EMAIL_DISPATCH",
      obx_provider: "HITPAY",
      obx_status: "QUOTA_EXCEEDED",
      obx_attempt_count: 1,
      obx_max_attempts: 5,
      obx_idempotency_key: "obx-demo-003",
      obx_last_error_code: "ERR_ENT_MAX_OUTBOUND_EMAILS",
      obx_last_error_summary:
        "Tenant reached monthly ent_max_outbound_emails ceiling (500/500); increase entitlement cap or requeue after reset.",
      obx_payload_summary_json: JSON.stringify(
        {
          org_id: "org-sugbo",
          ent_max_outbound_emails: 500,
          ent_status: "TRIAL_ACTIVE",
          pii_redacted: true,
        },
        null,
        2
      ),
      obx_next_retry_at_utc: null,
      obx_updated_at_utc: "2026-12-12T03:40:00Z",
    },
    {
      obx_id: "obx-004",
      obx_org_id: "org-cebuwave",
      obx_org_name: "CebuWave Operations Inc.",
      obx_job_type: "BILLING_WEBHOOK_RECONCILE",
      obx_provider: "HITPAY",
      obx_status: "COMPLETED",
      obx_attempt_count: 1,
      obx_max_attempts: 5,
      obx_idempotency_key: "obx-demo-004",
      obx_last_error_code: null,
      obx_last_error_summary: null,
      obx_payload_summary_json: JSON.stringify(
        {
          org_id: "org-cebuwave",
          sub_provider: "HITPAY",
          sub_last_provider_event_id: "evt-hitpay-demo-8820",
          ent_status: "SUBSCRIBED_ACTIVE",
          pii_redacted: true,
        },
        null,
        2
      ),
      obx_next_retry_at_utc: null,
      obx_updated_at_utc: "2026-12-01T01:02:00Z",
    },
  ];
}

export function createInitialSuperadminAuditLogs(): SuperadminAuditLogEntry[] {
  return [
    {
      aud_id: "aud-sa-005",
      aud_org_id: "org-harborline",
      aud_org_name: "Harborline Advisory Co.",
      aud_actor_email: DEFAULT_SUPERADMIN_SESSION.actorEmail,
      aud_actor_role: "PLATFORM_SUPERADMIN",
      aud_is_superadmin: true,
      aud_action: "TENANT_SUSPENDED",
      aud_http_status: 200,
      aud_summary:
        "Recorded automated 30-day READ_ONLY_ARCHIVE countdown (purge due 2027-01-05T00:00:00Z) after past-due grace expiry.",
      aud_reason: "Automated billing archive grace window verification.",
      aud_legal_proof_sha256: null,
      aud_dns_verified_at_utc: null,
      aud_r2_binary_accessed: false,
      aud_payload_sha256: computeDeterministicSha256Preview(
        "aud-sa-005|org-harborline|READ_ONLY_ARCHIVE|2026-12-06T00:05:00Z"
      ),
      aud_created_at_utc: "2026-12-06T00:05:00Z",
    },
    {
      aud_id: "aud-sa-004",
      aud_org_id: "org-mactanbpo",
      aud_org_name: "Mactan Peak Support Corp.",
      aud_actor_email: DEFAULT_SUPERADMIN_SESSION.actorEmail,
      aud_actor_role: "PLATFORM_SUPERADMIN",
      aud_is_superadmin: true,
      aud_action: "TENANT_GUIDED_PILOT_PROVISIONED",
      aud_http_status: 200,
      aud_summary:
        "Provisioned 30-day GUIDED_PILOT (100 seats, 50 GB storage, 10 MB max file) with verified domain mactanpeak.example.",
      aud_reason: "Cebu BPO guided evaluation agreement signed.",
      aud_legal_proof_sha256: null,
      aud_dns_verified_at_utc: null,
      aud_r2_binary_accessed: false,
      aud_payload_sha256: computeDeterministicSha256Preview(
        "aud-sa-004|org-mactanbpo|GUIDED_PILOT|2026-11-26T03:00:00Z"
      ),
      aud_created_at_utc: "2026-11-26T03:00:00Z",
    },
    {
      aud_id: "aud-sa-003",
      aud_org_id: "org-sugbo",
      aud_org_name: "Sugbo Freight Logistics Inc.",
      aud_actor_email: DEFAULT_SUPERADMIN_SESSION.actorEmail,
      aud_actor_role: "PLATFORM_SUPERADMIN",
      aud_is_superadmin: true,
      aud_action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
      aud_http_status: 200,
      aud_summary:
        "Extended SME trial window by 7 days (ent_trial_extended = true; 15 seats, 5 GB cap).",
      aud_reason: "Approved single 7-day SME onboarding evaluation extension.",
      aud_legal_proof_sha256: null,
      aud_dns_verified_at_utc: null,
      aud_r2_binary_accessed: false,
      aud_payload_sha256: computeDeterministicSha256Preview(
        "aud-sa-003|org-sugbo|TRIAL_EXTENDED|2026-12-08T04:00:00Z"
      ),
      aud_created_at_utc: "2026-12-08T04:00:00Z",
    },
    {
      aud_id: "aud-sa-002",
      aud_org_id: "org-kestrel",
      aud_org_name: "Kestrel Studio Remote LLC",
      aud_actor_email: DEFAULT_SUPERADMIN_SESSION.actorEmail,
      aud_actor_role: "PLATFORM_SUPERADMIN",
      aud_is_superadmin: true,
      aud_action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
      aud_http_status: 200,
      aud_summary:
        "Verified Paddle subscription synchronization (40 seats, 20 GB storage, event evt-paddle-demo-4412).",
      aud_reason: "Initial global billing webhook reconciliation check.",
      aud_legal_proof_sha256: null,
      aud_dns_verified_at_utc: null,
      aud_r2_binary_accessed: false,
      aud_payload_sha256: computeDeterministicSha256Preview(
        "aud-sa-002|org-kestrel|PADDLE_SYNC|2026-08-14T15:10:00Z"
      ),
      aud_created_at_utc: "2026-08-14T15:10:00Z",
    },
    {
      aud_id: "aud-sa-001",
      aud_org_id: "org-cebuwave",
      aud_org_name: "CebuWave Operations Inc.",
      aud_actor_email: DEFAULT_SUPERADMIN_SESSION.actorEmail,
      aud_actor_role: "PLATFORM_SUPERADMIN",
      aud_is_superadmin: true,
      aud_action: "TENANT_OFFLINE_INVOICE_ACTIVATED",
      aud_http_status: 200,
      aud_summary:
        "Activated SUBSCRIBED_ACTIVE with Founding Partner PHP 99/seat ent_overrides_json (contract FP-2026-001, 24 months).",
      aud_reason: "Founding Partner contract rate lock recorded in ent_overrides_json.",
      aud_legal_proof_sha256: null,
      aud_dns_verified_at_utc: null,
      aud_r2_binary_accessed: false,
      aud_payload_sha256: computeDeterministicSha256Preview(
        "aud-sa-001|org-cebuwave|FP-2026-001|2026-06-01T04:15:00Z"
      ),
      aud_created_at_utc: "2026-06-01T04:15:00Z",
    },
  ];
}
