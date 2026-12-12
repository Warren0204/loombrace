/**
 * Typed synthetic fixtures and initial state factory for HR 201 Vault (`/vault`)
 * and HR Onboarding Oversight Desk (`/onboarding` — Path A).
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `chk_`, `pre_`, `itp_`, `obx_`, `aud_`, `cert_`, `pkt_`.
 * - Aligned directly with `workspace-org.ts`, `workspace-self-service.ts`, and
 *   `workspace-team.ts` (`emp-pre-001`..`emp-pre-004`).
 * - Gitleaks CI safe: synthetic `.example` endpoints/emails and low-entropy
 *   identifiers (`itp-001`, `obx-it-001`, `aud-hr-001`).
 */

import {
  WORKSPACE_ORG_ID,
  WORKSPACE_SYNTHETIC_DOMAIN,
} from "@/lib/fixtures/workspace-org";
import type {
  SelfEsignTier,
  VaultDocumentType,
  WorkspaceRetentionClass,
} from "@/lib/fixtures/workspace-self-service";

export const WORKSPACE_REFERENCE_DATE_ISO = "2026-12-12";
export const SYNTHETIC_IT_WEBHOOK_URL = `https://it-desk.${WORKSPACE_SYNTHETIC_DOMAIN}/webhooks/provisioning`;
export const SYNTHETIC_IT_WEBHOOK_HOST = `it-desk.${WORKSPACE_SYNTHETIC_DOMAIN}`;

export interface ChecklistTemplateSlot {
  readonly tpl_code: string;
  readonly tpl_version: string;
  readonly title: string;
  readonly doc_type: VaultDocumentType;
  readonly is_health_spi: boolean;
  readonly retention_class: WorkspaceRetentionClass;
  readonly requires_esign: boolean;
  readonly requires_notarization: boolean;
  readonly esg_tier: SelfEsignTier | null;
}

export interface WorkspaceChecklistTemplate {
  readonly chk_id: string;
  readonly chk_code: string;
  readonly chk_name: string;
  readonly chk_jurisdiction: "PH_DOLE" | "GLOBAL_REMOTE";
  readonly chk_description: string;
  readonly slots: readonly ChecklistTemplateSlot[];
}

export type PreBoardingStatus = "PRE_BOARDING" | "ACTIVE";
export type Day1PacketStatus = "SIGNED_RA8792" | "PENDING_SIGNATURE";
export type ItProvisioningTicketStatus = "REQUESTED" | "FULFILLED";

export interface SpiStrippedItProvisioningDto {
  readonly legalName: string;
  readonly jobTitle: string;
  readonly orgUnitName: string;
  readonly managerName: string;
  readonly startDate: string;
  readonly proposedEmail: string;
}

export interface WorkspacePreBoardingHire {
  readonly pre_emp_id: string;
  readonly pre_org_id: string;
  readonly emp_legal_full_name: string;
  /** Strictly display-only metadata — never inspected in AuthZ checks. */
  readonly emp_job_title: string;
  readonly emp_personal_email: string;
  readonly emp_corporate_email: string | null;
  readonly emp_recovery_exit_email: string | null;
  readonly emp_ou_id: string;
  readonly emp_reports_to_emp_id: string;
  readonly emp_checklist_tpl_id: string;
  readonly emp_target_start_date: string;
  readonly emp_lifecycle_status: PreBoardingStatus;
  readonly pre_day1_packet_status: Day1PacketStatus;
  readonly pre_checklist_completed: number;
  readonly pre_checklist_total: number;
  readonly pre_it_ticket_id: string | null;
  readonly pre_promoted_emp_id: string | null;
  readonly pre_promoted_at_utc: string | null;
  readonly pre_sessions_revoked_count: number;
  readonly pre_created_at_utc: string;
}

export interface WorkspaceItProvisioningTicket {
  readonly itp_id: string;
  readonly itp_org_id: string;
  readonly itp_pre_emp_id: string;
  readonly itp_ticket_ref: string;
  readonly itp_status: ItProvisioningTicketStatus;
  readonly itp_proposed_email: string;
  readonly itp_requested_by_mem_id: string;
  readonly itp_requested_at_utc: string;
  readonly itp_fulfilled_at_utc: string | null;
  readonly itp_webhook_host: string | null;
  readonly itp_payload_dto: SpiStrippedItProvisioningDto;
}

export interface WorkspaceOnboardingOutboxJob {
  readonly obx_id: string;
  readonly obx_org_id: string;
  readonly obx_ticket_id: string;
  readonly obx_channel: "EMAIL_AND_WEBHOOK" | "EMAIL_ONLY";
  readonly obx_endpoint_host: string;
  readonly obx_event_type: "IT_PROVISIONING_REQUESTED";
  readonly obx_status: "DELIVERED";
  readonly obx_payload_json: string;
  readonly obx_created_at: string;
}

export interface VaultPresignGetEvent {
  readonly evt_id: string;
  readonly actor_mem_id: string;
  readonly doc_id: string;
  readonly timestamp_ms: number;
  readonly created_at_utc: string;
}

export interface WorkspaceDisposalCertificate {
  readonly cert_id: string;
  readonly doc_id: string;
  readonly doc_emp_id: string;
  readonly emp_legal_full_name: string;
  readonly emp_code: string;
  readonly doc_ou_id: string;
  readonly doc_title: string;
  readonly doc_tpl_code: string;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly doc_retention_until: string;
  readonly disposed_by_mem_id: string;
  readonly disposed_by_name: string;
  readonly disposed_at_utc: string;
  readonly storage_key_zeroed: true;
  readonly statutory_basis: "RA 10173 Sec. 27(b) & NPC Circular 2023-04";
  readonly cert_sha256_digest: string;
}

export interface WorkspaceDolePacketSummary {
  readonly pkt_id: string;
  readonly org_name: string;
  readonly scope_label: string;
  readonly generated_by_mem_id: string;
  readonly generated_by_name: string;
  readonly generated_at_utc: string;
  readonly scoped_ou_paths: readonly string[];
  readonly excluded_out_of_ou_count: number;
  readonly employee_count: number;
  readonly contract_count: number;
  readonly dtr_row_count: number;
  readonly total_payable_nsd_mins: number;
  readonly pending_dtr_exceptions: number;
  readonly verification_matrix: {
    readonly verified: number;
    readonly submitted: number;
    readonly waived: number;
    readonly needs_resubmission: number;
    readonly pending: number;
    readonly peme_isolated_excluded_count: number;
  };
  readonly acknowledged_osh_policy_count: number;
  readonly manifest_sha256_digest: string;
}

export type AuditActorType = "HUMAN" | "SYSTEM" | "AI_ASSISTED";

export interface WorkspaceHrAuditEvent {
  readonly aud_id: string;
  readonly aud_org_id: string;
  readonly aud_actor_mem_id: string;
  readonly aud_actor_name: string;
  readonly aud_actor_type?: AuditActorType;
  readonly aud_entity_table?: string;
  readonly aud_action: string;
  readonly aud_target_id: string;
  readonly aud_ou_id: string | null;
  readonly aud_outcome: "ALLOWED" | "BLOCKED" | "ALERT";
  readonly aud_retention_months?: number;
  readonly aud_summary: string;
  readonly aud_created_at_utc: string;
}

export interface WorkspaceHrOpsState {
  readonly checklistTemplates: readonly WorkspaceChecklistTemplate[];
  readonly preBoardingHires: readonly WorkspacePreBoardingHire[];
  readonly itProvisioningTickets: readonly WorkspaceItProvisioningTicket[];
  readonly onboardingOutboxJobs: readonly WorkspaceOnboardingOutboxJob[];
  readonly presignGetEvents: readonly VaultPresignGetEvent[];
  readonly disposalCertificates: readonly WorkspaceDisposalCertificate[];
  readonly dolePackets: readonly WorkspaceDolePacketSummary[];
  readonly auditEvents: readonly WorkspaceHrAuditEvent[];
}

export const WORKSPACE_CHECKLIST_TEMPLATES: readonly WorkspaceChecklistTemplate[] =
  [
    {
      chk_id: "chk-ph-standard",
      chk_code: "PH_STANDARD_201",
      chk_name: "PH Standard Onboarding (DOLE / RA 10173)",
      chk_jurisdiction: "PH_DOLE",
      chk_description:
        "Standard Philippine statutory 201 dossier covering employment contract, SSS, BIR 2316, PhilHealth/Pag-IBIG MDR, NBI clearance, and PEME.",
      slots: [
        {
          tpl_code: "TPL-EMP-PROB-DAY1",
          tpl_version: "v2026.1",
          title: "Employment Agreement & Day-1 Probation Standards",
          doc_type: "CONTRACT",
          is_health_spi: false,
          retention_class: "CIVIL_CONTRACT_4Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
        {
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          doc_type: "GOV_ID",
          is_health_spi: false,
          retention_class: "SSS_CONTRIBUTION_20Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-TAX-BIR-2316",
          tpl_version: "v2026.1",
          title: "BIR Form 2316 / TIN Registration Copy",
          doc_type: "TAX_BIR",
          is_health_spi: false,
          retention_class: "TAX_BIR_5Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-GOV-PHILHEALTH-MDR",
          tpl_version: "v2026.1",
          title: "PhilHealth & Pag-IBIG Member Data Record (MDR)",
          doc_type: "GOV_ID",
          is_health_spi: false,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-CLR-NBI",
          tpl_version: "v2026.1",
          title: "NBI Clearance Copy",
          doc_type: "CLEARANCE",
          is_health_spi: false,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-HEALTH-PEME",
          tpl_version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          doc_type: "HEALTH_PEME",
          is_health_spi: true,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
      ],
    },
    {
      chk_id: "chk-ph-bpo-night",
      chk_code: "PH_BPO_NIGHT_201",
      chk_name: "PH BPO Night-Shift (DOLE DO 238-23 & OSH)",
      chk_jurisdiction: "PH_DOLE",
      chk_description:
        "Extends PH Standard 201 with night-shift PEME clearance, OSH night-work acknowledgment, and client confidentiality addendum.",
      slots: [
        {
          tpl_code: "TPL-EMP-PROB-DAY1",
          tpl_version: "v2026.1",
          title: "Employment Agreement & Day-1 Probation Standards",
          doc_type: "CONTRACT",
          is_health_spi: false,
          retention_class: "CIVIL_CONTRACT_4Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
        {
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          doc_type: "GOV_ID",
          is_health_spi: false,
          retention_class: "SSS_CONTRIBUTION_20Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-TAX-BIR-2316",
          tpl_version: "v2026.1",
          title: "BIR Form 2316 / TIN Registration Copy",
          doc_type: "TAX_BIR",
          is_health_spi: false,
          retention_class: "TAX_BIR_5Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-HEALTH-PEME-NIGHT",
          tpl_version: "v2026.1",
          title: "Night-Shift PEME Medical Fitness Clearance",
          doc_type: "HEALTH_PEME",
          is_health_spi: true,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-OSH-NIGHT-2026",
          tpl_version: "v2026.1",
          title: "DOLE OSH Night-Shift Safety & Health Policy Acknowledgment",
          doc_type: "POLICY_ACK",
          is_health_spi: false,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
        {
          tpl_code: "TPL-BPO-CLIENT-NDA",
          tpl_version: "v2026.1",
          title: "Account Data Protection & Client Confidentiality Addendum",
          doc_type: "POLICY_ACK",
          is_health_spi: false,
          retention_class: "CIVIL_CONTRACT_4Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
      ],
    },
    {
      chk_id: "chk-global-remote",
      chk_code: "GLOBAL_REMOTE_201",
      chk_name: "Global Remote Compliance Pack",
      chk_jurisdiction: "GLOBAL_REMOTE",
      chk_description:
        "Streamlined cross-border remote onboarding pack with services agreement, government ID, W-8BEN tax declaration, and infosec acknowledgment.",
      slots: [
        {
          tpl_code: "TPL-GLB-SERVICES-AGR",
          tpl_version: "v2026.1",
          title: "Global Remote Employment / EOR Agreement",
          doc_type: "GLOBAL_COMPLIANCE",
          is_health_spi: false,
          retention_class: "CIVIL_CONTRACT_4Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
        {
          tpl_code: "TPL-GLB-GOV-ID",
          tpl_version: "v2026.1",
          title: "Government-Issued Photo Identification",
          doc_type: "GOV_ID",
          is_health_spi: false,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-GLB-TAX-W8BEN",
          tpl_version: "v2026.1",
          title: "Global Remote Tax Residency Declaration (W-8BEN Equivalent)",
          doc_type: "GLOBAL_COMPLIANCE",
          is_health_spi: false,
          retention_class: "TAX_BIR_5Y",
          requires_esign: false,
          requires_notarization: false,
          esg_tier: null,
        },
        {
          tpl_code: "TPL-GLB-INFOSEC-ACK",
          tpl_version: "v2026.1",
          title: "Global Information Security & Device Policy Acknowledgment",
          doc_type: "POLICY_ACK",
          is_health_spi: false,
          retention_class: "LABOR_DOLE_3Y",
          requires_esign: true,
          requires_notarization: false,
          esg_tier: "TIER_1_RA8792",
        },
      ],
    },
  ] as const;

export function createInitialPreBoardingHires(): WorkspacePreBoardingHire[] {
  return [
    {
      pre_emp_id: "emp-pre-001",
      pre_org_id: WORKSPACE_ORG_ID,
      emp_legal_full_name: "Katrina Morales",
      emp_job_title: "Support Operations Associate",
      emp_personal_email: "katrina.morales@personal-mail.example",
      emp_corporate_email: null,
      emp_recovery_exit_email: null,
      emp_ou_id: "ou-northstar",
      emp_reports_to_emp_id: "emp-005",
      emp_checklist_tpl_id: "chk-ph-bpo-night",
      emp_target_start_date: "2026-12-21",
      emp_lifecycle_status: "PRE_BOARDING",
      pre_day1_packet_status: "PENDING_SIGNATURE",
      pre_checklist_completed: 9,
      pre_checklist_total: 12,
      pre_it_ticket_id: "itp-001",
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: "2026-12-05T02:00:00Z",
    },
    {
      pre_emp_id: "emp-pre-002",
      pre_org_id: WORKSPACE_ORG_ID,
      emp_legal_full_name: "Derrick Tan",
      emp_job_title: "Shift Coverage Analyst",
      emp_personal_email: "derrick.tan@personal-mail.example",
      emp_corporate_email: null,
      emp_recovery_exit_email: null,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-004",
      emp_checklist_tpl_id: "chk-ph-standard",
      emp_target_start_date: "2026-12-16",
      emp_lifecycle_status: "PRE_BOARDING",
      pre_day1_packet_status: "SIGNED_RA8792",
      pre_checklist_completed: 4,
      pre_checklist_total: 4,
      pre_it_ticket_id: "itp-002",
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: "2026-12-03T01:30:00Z",
    },
    {
      pre_emp_id: "emp-pre-004",
      pre_org_id: WORKSPACE_ORG_ID,
      emp_legal_full_name: "Miguel Santos",
      emp_job_title: "Quality Assurance Specialist",
      emp_personal_email: "miguel.santos@personal-mail.example",
      emp_corporate_email: null,
      emp_recovery_exit_email: null,
      emp_ou_id: "ou-ops",
      emp_reports_to_emp_id: "emp-004",
      emp_checklist_tpl_id: "chk-ph-standard",
      emp_target_start_date: "2026-12-28",
      emp_lifecycle_status: "PRE_BOARDING",
      pre_day1_packet_status: "SIGNED_RA8792",
      pre_checklist_completed: 4,
      pre_checklist_total: 4,
      pre_it_ticket_id: null,
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: "2026-12-09T04:15:00Z",
    },
    {
      pre_emp_id: "emp-pre-003",
      pre_org_id: WORKSPACE_ORG_ID,
      emp_legal_full_name: "Patricia Go",
      emp_job_title: "Treasury & Billing Associate",
      emp_personal_email: "patricia.go@personal-mail.example",
      emp_corporate_email: null,
      emp_recovery_exit_email: null,
      emp_ou_id: "ou-finance",
      emp_reports_to_emp_id: "emp-001",
      emp_checklist_tpl_id: "chk-ph-standard",
      emp_target_start_date: "2026-12-22",
      emp_lifecycle_status: "PRE_BOARDING",
      pre_day1_packet_status: "PENDING_SIGNATURE",
      pre_checklist_completed: 2,
      pre_checklist_total: 4,
      pre_it_ticket_id: null,
      pre_promoted_emp_id: null,
      pre_promoted_at_utc: null,
      pre_sessions_revoked_count: 0,
      pre_created_at_utc: "2026-12-08T05:00:00Z",
    },
  ];
}

export function createInitialItProvisioningTickets(): WorkspaceItProvisioningTicket[] {
  return [
    {
      itp_id: "itp-001",
      itp_org_id: WORKSPACE_ORG_ID,
      itp_pre_emp_id: "emp-pre-001",
      itp_ticket_ref: "IT-CW-412",
      itp_status: "REQUESTED",
      itp_proposed_email: `katrina.morales@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      itp_requested_by_mem_id: "mem-003",
      itp_requested_at_utc: "2026-12-10T03:00:00Z",
      itp_fulfilled_at_utc: null,
      itp_webhook_host: SYNTHETIC_IT_WEBHOOK_HOST,
      itp_payload_dto: {
        legalName: "Katrina Morales",
        jobTitle: "Support Operations Associate",
        orgUnitName: "Northstar Account",
        managerName: "Clarissa Dizon",
        startDate: "2026-12-21",
        proposedEmail: `katrina.morales@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      },
    },
    {
      itp_id: "itp-002",
      itp_org_id: WORKSPACE_ORG_ID,
      itp_pre_emp_id: "emp-pre-002",
      itp_ticket_ref: "IT-CW-408",
      itp_status: "REQUESTED",
      itp_proposed_email: `derrick.tan@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      itp_requested_by_mem_id: "mem-002",
      itp_requested_at_utc: "2026-12-09T01:45:00Z",
      itp_fulfilled_at_utc: null,
      itp_webhook_host: SYNTHETIC_IT_WEBHOOK_HOST,
      itp_payload_dto: {
        legalName: "Derrick Tan",
        jobTitle: "Shift Coverage Analyst",
        orgUnitName: "Operations Division",
        managerName: "Rafael Mendoza",
        startDate: "2026-12-16",
        proposedEmail: `derrick.tan@${WORKSPACE_SYNTHETIC_DOMAIN}`,
      },
    },
  ];
}

export function createInitialOnboardingOutboxJobs(): WorkspaceOnboardingOutboxJob[] {
  const tickets = createInitialItProvisioningTickets();
  return tickets.map((ticket, index) => ({
    obx_id: `obx-it-${String(index + 1).padStart(3, "0")}`,
    obx_org_id: WORKSPACE_ORG_ID,
    obx_ticket_id: ticket.itp_id,
    obx_channel: "EMAIL_AND_WEBHOOK",
    obx_endpoint_host: ticket.itp_webhook_host ?? SYNTHETIC_IT_WEBHOOK_HOST,
    obx_event_type: "IT_PROVISIONING_REQUESTED",
    obx_status: "DELIVERED",
    obx_payload_json: JSON.stringify(ticket.itp_payload_dto, null, 2),
    obx_created_at: ticket.itp_requested_at_utc,
  }));
}

export function createInitialHrAuditEvents(): WorkspaceHrAuditEvent[] {
  return [
    {
      aud_id: "aud-hr-005",
      aud_org_id: WORKSPACE_ORG_ID,
      aud_actor_mem_id: "system-scheduler",
      aud_actor_name: "Statutory Escalation Worker",
      aud_actor_type: "SYSTEM",
      aud_entity_table: "probation_plans",
      aud_action: "PROBATION_CEILING_BREACH_ALERT",
      aud_target_id: "ppl-002",
      aud_ou_id: "ou-ops",
      aud_outcome: "ALERT",
      aud_retention_months: 24,
      aud_summary:
        "Flagged ppl-002 (CW-008) as AUTO_REGULARIZED_RISK at Day 183 (+3d past 2026-12-09 statutory ceiling).",
      aud_created_at_utc: "2026-12-12T00:05:00Z",
    },
    {
      aud_id: "aud-hr-004",
      aud_org_id: WORKSPACE_ORG_ID,
      aud_actor_mem_id: "mem-002",
      aud_actor_name: "Camille Soriano",
      aud_actor_type: "HUMAN",
      aud_entity_table: "security_incidents",
      aud_action: "SECURITY_INCIDENT_LOGGED",
      aud_target_id: "inc-2026-001",
      aud_ou_id: null,
      aud_outcome: "ALERT",
      aud_retention_months: 24,
      aud_summary:
        "Opened notifiable breach INC-2026-001 (SPI involved, 14 data subjects). Armed 72h NPC initial and 5-day full report countdowns.",
      aud_created_at_utc: "2026-12-10T10:15:00Z",
    },
    {
      aud_id: "aud-hr-003",
      aud_org_id: WORKSPACE_ORG_ID,
      aud_actor_mem_id: "mem-002",
      aud_actor_name: "Camille Soriano",
      aud_actor_type: "HUMAN",
      aud_entity_table: "employee_documents",
      aud_action: "VAULT_DOC_VERIFIED",
      aud_target_id: "doc-prob-ext-007",
      aud_ou_id: "ou-northstar",
      aud_outcome: "ALLOWED",
      aud_retention_months: 24,
      aud_summary:
        "Counter-signed bilateral probation extension agreement doc-prob-ext-007 for CW-007 under CIVIL_CONTRACT_4Y retention.",
      aud_created_at_utc: "2026-12-10T06:05:00Z",
    },
    {
      aud_id: "aud-hr-002",
      aud_org_id: WORKSPACE_ORG_ID,
      aud_actor_mem_id: "mem-003",
      aud_actor_name: "Marco Villanueva",
      aud_actor_type: "HUMAN",
      aud_entity_table: "preboarding_hires",
      aud_action: "IT_PROVISIONING_REQUESTED",
      aud_target_id: "emp-pre-001",
      aud_ou_id: "ou-northstar",
      aud_outcome: "ALLOWED",
      aud_retention_months: 24,
      aud_summary:
        "Dispatched SPI-stripped IT seat request IT-CW-412 for Katrina Morales (6 operational fields only).",
      aud_created_at_utc: "2026-12-10T03:00:00Z",
    },
    {
      aud_id: "aud-hr-001",
      aud_org_id: WORKSPACE_ORG_ID,
      aud_actor_mem_id: "mem-002",
      aud_actor_name: "Camille Soriano",
      aud_actor_type: "HUMAN",
      aud_entity_table: "employee_documents",
      aud_action: "VAULT_LEGAL_HOLD_ENABLED",
      aud_target_id: "doc-ret-010-civil-hold",
      aud_ou_id: "ou-ops",
      aud_outcome: "ALLOWED",
      aud_retention_months: 24,
      aud_summary:
        "Enabled Legal Hold on CW-010 separation quitclaim under NLRC RAB-VII Docket Ref 2025-CEB-014.",
      aud_created_at_utc: "2026-04-20T08:00:00Z",
    },
  ];
}

export function createInitialWorkspaceHrOpsState(): WorkspaceHrOpsState {
  return {
    checklistTemplates: WORKSPACE_CHECKLIST_TEMPLATES,
    preBoardingHires: createInitialPreBoardingHires(),
    itProvisioningTickets: createInitialItProvisioningTickets(),
    onboardingOutboxJobs: createInitialOnboardingOutboxJobs(),
    presignGetEvents: [],
    disposalCertificates: [],
    dolePackets: [],
    auditEvents: createInitialHrAuditEvents(),
  };
}
