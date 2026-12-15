/**
 * Typed synthetic defaults and company-size presets for the Progressive
 * Organization Setup Wizard.
 *
 * Conventions:
 * - Property prefixes mirror Loombrace's Drizzle schema naming standard
 *   (`org_`, `ou_`, `dmn_`, `pol_`, `shf_`).
 * - Zero hardcoded plan names, tier checks, production hostnames, or high-entropy
 *   credentials. Uses RFC 2606 `.example` synthetic domains and low-entropy
 *   demonstration DNS TXT values.
 */

import {
  rebuildMaterializedPaths,
  type SetupOrgUnit,
} from "@/lib/org-setup/org-unit-tree";

export type OrgScalePresetCode =
  | "FLAT_SME"
  | "DEPARTMENTAL_SME"
  | "MULTI_SITE_BPO";

export type ComplianceProfileCode = "PH_DOLE_RA10173" | "GLOBAL_REMOTE";

export type OrgEmailPolicyMode =
  | "PERSONAL_EMAIL_MFA_REQUIRED"
  | "CORPORATE_DOMAIN_ONLY";

export type DnsVerificationStatus = "PENDING_VERIFICATION" | "VERIFIED";

export type SetupTimezoneId =
  | "Asia/Manila"
  | "Asia/Singapore"
  | "America/New_York"
  | "UTC";

export interface SetupTimezoneOption {
  readonly iana: SetupTimezoneId;
  readonly label: string;
  readonly regionNote: string;
}

export interface ComplianceProfileOption {
  readonly pol_profile_code: ComplianceProfileCode;
  readonly pol_profile_label: string;
  readonly pol_profile_summary: string;
  readonly pol_statutory_badge: string;
}

export interface OrgScalePreset {
  readonly org_scale_code: OrgScalePresetCode;
  readonly org_scale_title: string;
  readonly org_headcount_band: string;
  readonly org_scale_summary: string;
  readonly org_scale_growth_note: string;
  readonly ou_seed_units: readonly SetupOrgUnit[];
}

export interface SetupShiftPreset {
  readonly shf_preset_id: string;
  readonly shf_label: string;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
  readonly shf_window_hint: string;
}

export interface OrgSetupInitialDefaults {
  readonly org_id: string;
  readonly org_name: string;
  readonly org_default_timezone: SetupTimezoneId;
  readonly org_compliance_profile: ComplianceProfileCode;
  readonly org_scale_preset: OrgScalePresetCode;
  readonly pol_email_mode: OrgEmailPolicyMode;
  readonly pol_idle_timeout_minutes: number;
  readonly pol_max_session_hours: number;
  readonly pol_offboarding_kill_switch_enabled: true;
  readonly dmn_hostname: string;
  readonly dmn_txt_host_prefix: "_verification";
  readonly dmn_verification_record_value: string;
  readonly dmn_verification_expiry_hours: 72;
  readonly shf_name: string;
  readonly shf_start_local: string;
  readonly shf_end_local: string;
  readonly shf_meal_duration_mins: number;
  readonly shf_meal_start_offset_mins: number;
  readonly shf_short_break_duration_mins: number;
}

export const SETUP_DRAFT_ORG_ID = "org_setup_draft_001";

export const SYNTHETIC_DNS_VERIFICATION_VALUE =
  "loombrace-verify-demo-cebuwave";

export const SETUP_TIMEZONE_OPTIONS: readonly SetupTimezoneOption[] = [
  {
    iana: "Asia/Manila",
    label: "Asia/Manila (PHT · UTC+8)",
    regionNote: "Philippines standard time (default)",
  },
  {
    iana: "Asia/Singapore",
    label: "Asia/Singapore (SGT · UTC+8)",
    regionNote: "APAC regional operations",
  },
  {
    iana: "America/New_York",
    label: "America/New_York (ET · US East)",
    regionNote: "North America client alignment",
  },
  {
    iana: "UTC",
    label: "UTC (Coordinated Universal Time)",
    regionNote: "Distributed global baseline",
  },
] as const;

export const SETUP_TIMEZONE_SELECT_ITEMS: Record<SetupTimezoneId, string> = {
  "Asia/Manila": "Asia/Manila (PHT · UTC+8)",
  "Asia/Singapore": "Asia/Singapore (SGT · UTC+8)",
  "America/New_York": "America/New_York (ET · US East)",
  UTC: "UTC (Coordinated Universal Time)",
};

export const COMPLIANCE_PROFILE_OPTIONS: readonly ComplianceProfileOption[] = [
  {
    pol_profile_code: "PH_DOLE_RA10173",
    pol_profile_label: "Philippines (DOLE / RA 10173)",
    pol_profile_summary:
      "Enforces Labor Code Art. 85/86 meal & NSD rules, IRR Sec. 7 shortened meal locks, and RA 10173 privacy isolation.",
    pol_statutory_badge: "DOLE + NPC Ready",
  },
  {
    pol_profile_code: "GLOBAL_REMOTE",
    pol_profile_label: "Global Remote",
    pol_profile_summary:
      "Multi-timezone IANA shift scheduling with statutory break floor guardrails and strict per-OU record scoping.",
    pol_statutory_badge: "Multi-Timezone",
  },
] as const;

export const ORG_SCALE_PRESETS: readonly OrgScalePreset[] = [
  {
    org_scale_code: "FLAT_SME",
    org_scale_title: "Flat SME",
    org_headcount_band: "5–25 staff",
    org_scale_summary:
      "Single Headquarters unit for agile founder-led teams with zero extra hierarchy overhead.",
    org_scale_growth_note:
      "Add departments or sites anytime as headcount grows.",
    ou_seed_units: rebuildMaterializedPaths([
      {
        ou_id: "ou_root_hq",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: null,
        ou_name: "Headquarters",
        ou_slug: "hq",
        ou_is_root: true,
      },
    ]),
  },
  {
    org_scale_code: "DEPARTMENTAL_SME",
    org_scale_title: "Departmental SME",
    org_headcount_band: "25–60 staff",
    org_scale_summary:
      "Headquarters paired with Operations, Finance & Admin, and People & HR branches for clean manager and HRBP scoping.",
    org_scale_growth_note:
      "Expand any department into sub-teams or sites later without migrating records.",
    ou_seed_units: rebuildMaterializedPaths([
      {
        ou_id: "ou_root_hq",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: null,
        ou_name: "Headquarters",
        ou_slug: "hq",
        ou_is_root: true,
      },
      {
        ou_id: "ou_operations",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_root_hq",
        ou_name: "Operations",
        ou_slug: "operations",
      },
      {
        ou_id: "ou_finance_admin",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_root_hq",
        ou_name: "Finance & Admin",
        ou_slug: "finance-admin",
      },
      {
        ou_id: "ou_people_hr",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_root_hq",
        ou_name: "People & HR",
        ou_slug: "people-hr",
      },
    ]),
  },
  {
    org_scale_code: "MULTI_SITE_BPO",
    org_scale_title: "Multi-Site / Account BPO",
    org_headcount_band: "60–300+ staff",
    org_scale_summary:
      "Deep site, client account, and training pod hierarchy built for BPO delivery floors alongside corporate finance.",
    org_scale_growth_note:
      "Uses the exact same unified org_units path model as Flat and Departmental SMEs.",
    ou_seed_units: rebuildMaterializedPaths([
      {
        ou_id: "ou_root_hq",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: null,
        ou_name: "Headquarters",
        ou_slug: "hq",
        ou_is_root: true,
      },
      {
        ou_id: "ou_cebu_it_park_site",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_root_hq",
        ou_name: "Cebu IT Park Site",
        ou_slug: "cebu-it-park-site",
      },
      {
        ou_id: "ou_northstar_support_account",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_cebu_it_park_site",
        ou_name: "Northstar Support Account",
        ou_slug: "northstar-support-account",
      },
      {
        ou_id: "ou_wave_14_pod",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_northstar_support_account",
        ou_name: "Cohort 14 Pod",
        ou_slug: "cohort-14-pod",
      },
      {
        ou_id: "ou_finance_executive",
        ou_org_id: SETUP_DRAFT_ORG_ID,
        ou_parent_id: "ou_root_hq",
        ou_name: "Finance & Executive",
        ou_slug: "finance-executive",
      },
    ]),
  },
] as const;

export function getOrgScalePreset(code: OrgScalePresetCode): OrgScalePreset {
  const found = ORG_SCALE_PRESETS.find(
    (preset) => preset.org_scale_code === code
  );
  return found ?? ORG_SCALE_PRESETS[0];
}

export const IDLE_TIMEOUT_OPTIONS_MINS: readonly number[] = [15, 30, 60] as const;

export const SETUP_SHIFT_PRESETS: readonly SetupShiftPreset[] = [
  {
    shf_preset_id: "day_standard",
    shf_label: "Day Shift (09:00–18:00)",
    shf_name: "Day Operations Shift",
    shf_start_local: "09:00",
    shf_end_local: "18:00",
    shf_meal_duration_mins: 60,
    shf_meal_start_offset_mins: 240,
    shf_short_break_duration_mins: 15,
    shf_window_hint: "Standard 9h window · 0m NSD overlap",
  },
  {
    shf_preset_id: "mid_overlap",
    shf_label: "Mid Shift (14:00–23:00)",
    shf_name: "Midday Overlap Shift",
    shf_start_local: "14:00",
    shf_end_local: "23:00",
    shf_meal_duration_mins: 60,
    shf_meal_start_offset_mins: 240,
    shf_short_break_duration_mins: 15,
    shf_window_hint: "Partial overnight · 60m NSD overlap",
  },
  {
    shf_preset_id: "night_bpo",
    shf_label: "Night Shift (21:00–06:00)",
    shf_name: "Night Support Shift",
    shf_start_local: "21:00",
    shf_end_local: "06:00",
    shf_meal_duration_mins: 60,
    shf_meal_start_offset_mins: 240,
    shf_short_break_duration_mins: 15,
    shf_window_hint: "Full 22:00–06:00 NSD overlap demo",
  },
] as const;

export const ORG_SETUP_DEFAULTS: OrgSetupInitialDefaults = {
  org_id: SETUP_DRAFT_ORG_ID,
  org_name: "CebuWave Operations Inc.",
  org_default_timezone: "Asia/Manila",
  org_compliance_profile: "PH_DOLE_RA10173",
  org_scale_preset: "DEPARTMENTAL_SME",
  pol_email_mode: "PERSONAL_EMAIL_MFA_REQUIRED",
  pol_idle_timeout_minutes: 60,
  pol_max_session_hours: 24,
  pol_offboarding_kill_switch_enabled: true,
  dmn_hostname: "cebuwave.example",
  dmn_txt_host_prefix: "_verification",
  dmn_verification_record_value: SYNTHETIC_DNS_VERIFICATION_VALUE,
  dmn_verification_expiry_hours: 72,
  shf_name: "Day Operations Shift",
  shf_start_local: "09:00",
  shf_end_local: "18:00",
  shf_meal_duration_mins: 60,
  shf_meal_start_offset_mins: 240,
  shf_short_break_duration_mins: 15,
};

/**
 * Computes gross shift duration in minutes between two 24-hour "HH:MM" local
 * timestamps, automatically handling overnight wraps (e.g., 21:00–06:00 = 540m).
 */
export function computeShiftDurationMins(
  startLocal: string,
  endLocal: string
): number {
  const parse = (value: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const hours = Number.parseInt(match[1], 10);
    const mins = Number.parseInt(match[2], 10);
    if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null;
    return hours * 60 + mins;
  };

  const startMins = parse(startLocal);
  const endMins = parse(endLocal);
  if (startMins === null || endMins === null) {
    return 540;
  }

  const diff = endMins - startMins;
  if (diff <= 0) {
    return diff + 1440;
  }
  return diff;
}

/**
 * Formats a minute duration cleanly (e.g., 540 -> "9h 00m", 420 -> "7h 00m").
 */
export function formatDurationHoursMinutes(totalMins: number): string {
  const safe = Math.max(0, Math.round(totalMins));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) {
    return `${mins}m`;
  }
  if (mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${String(mins).padStart(2, "0")}m`;
}
