/**
 * Typed synthetic fixtures and initial state factory for HR Probation Oversight
 * (`/probation`) and Compliance, Audit & Security Incident Register (`/compliance`).
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `prb_`, `inc_`, `asir_`, `obx_`, `aud_`.
 * - Aligned directly with `workspace-org.ts`, `workspace-team.ts`,
 *   `workspace-self-service.ts`, and `workspace-hr-ops.ts`.
 * - Gitleaks CI safe: synthetic RFC 2606 `.example` hosts and low-entropy
 *   identifiers (`prb-ph-156`, `inc-2026-001`, `asir-2026-001`).
 */

import {
  WORKSPACE_ORG_ID,
  WORKSPACE_SYNTHETIC_DOMAIN,
} from "@/lib/fixtures/workspace-org";
import type {
  ProbationCriteriaItem,
  ProbationMilestoneKind,
} from "@/lib/fixtures/workspace-team";

export const WORKSPACE_REFERENCE_NOW_ISO_UTC = "2026-12-12T06:00:00Z";
export const SYNTHETIC_DPO_ALERT_HOST = `dpo-alerts.${WORKSPACE_SYNTHETIC_DOMAIN}`;

export type ProbationTemplateJurisdiction = "PH" | "GLOBAL";

export interface ProbationTemplateMilestone {
  readonly dayOffset: number;
  readonly kind: ProbationMilestoneKind;
  readonly title: string;
}

export interface WorkspaceProbationTemplate {
  readonly prb_id: string;
  readonly prb_org_id: string;
  readonly prb_code: string;
  readonly prb_name: string;
  readonly prb_jurisdiction: ProbationTemplateJurisdiction;
  readonly prb_max_duration_days: number;
  readonly prb_is_system: boolean;
  readonly prb_description: string;
  readonly prb_milestones: readonly ProbationTemplateMilestone[];
  readonly prb_rubric_criteria: readonly ProbationCriteriaItem[];
  readonly prb_updated_at_utc: string;
}

export type SecurityIncidentStatus =
  | "TRIAGE"
  | "INVESTIGATING"
  | "NPC_NOTIFIED"
  | "CONTAINED"
  | "CLOSED";

export type SecurityIncidentSource = "MANUAL_LOG" | "VAULT_ANOMALY_DETECTOR";

export interface WorkspaceSecurityIncident {
  readonly inc_id: string;
  readonly inc_org_id: string;
  readonly inc_ref_code: string;
  readonly inc_title: string;
  readonly inc_description: string;
  readonly inc_status: SecurityIncidentStatus;
  readonly inc_impact_confidentiality: boolean;
  readonly inc_impact_integrity: boolean;
  readonly inc_impact_availability: boolean;
  readonly inc_involves_spi: boolean;
  readonly inc_affected_subjects_count: number;
  readonly inc_is_notifiable_breach: boolean;
  readonly inc_discovered_at: string;
  readonly inc_npc_72h_due_at: string;
  readonly inc_npc_5d_full_due_at: string;
  readonly inc_npc_notified_at: string | null;
  readonly inc_dbnms_ticket_ref: string | null;
  readonly inc_remediation_summary: string;
  readonly inc_reporting_year: number;
  readonly inc_source: SecurityIncidentSource;
  readonly inc_anomaly_actor_mem_id?: string | null;
  readonly inc_anomaly_window_start_ms?: number | null;
  readonly inc_created_by_mem_id: string;
  readonly inc_updated_at_utc: string;
}

export interface WorkspaceComplianceOutboxAlert {
  readonly obx_id: string;
  readonly obx_org_id: string;
  readonly obx_inc_id: string;
  readonly obx_event_type: "SECURITY_INCIDENT_DPO_ALERT";
  readonly obx_recipient_roles: readonly ("ORG_OWNER" | "DPO")[];
  readonly obx_sla_minutes: 15;
  readonly obx_endpoint_host: string;
  readonly obx_status: "QUEUED" | "DELIVERED";
  readonly obx_payload_json: string;
  readonly obx_created_at: string;
}

export interface WorkspaceDbnmsAsirPacket {
  readonly asir_id: string;
  readonly year: number;
  readonly period_start_iso: string;
  readonly period_end_iso: string;
  readonly filing_deadline_iso: string;
  readonly org_name: string;
  readonly dpo_name: string;
  readonly generated_at_iso: string;
  readonly isZeroIncidentDeclaration: boolean;
  readonly totalIncidents: number;
  readonly notifiableBreachCount: number;
  readonly nonNotifiableCount: number;
  readonly ciaCounts: {
    readonly confidentiality: number;
    readonly integrity: number;
    readonly availability: number;
  };
  readonly spiInvolvedCount: number;
  readonly totalAffectedSubjects: number;
  readonly remediationStatus: {
    readonly triage: number;
    readonly investigating: number;
    readonly npcNotified: number;
    readonly contained: number;
    readonly closed: number;
  };
  readonly statutoryBasis: string;
  readonly declarationStatement: string;
  readonly manifestSha256: string;
}

export interface WorkspaceProbationComplianceState {
  readonly probationTemplates: readonly WorkspaceProbationTemplate[];
  readonly securityIncidents: readonly WorkspaceSecurityIncident[];
  readonly complianceOutboxAlerts: readonly WorkspaceComplianceOutboxAlert[];
  readonly asirPackets: readonly WorkspaceDbnmsAsirPacket[];
}

export function createInitialProbationTemplates(): WorkspaceProbationTemplate[] {
  return [
    {
      prb_id: "prb-ph-156",
      prb_org_id: WORKSPACE_ORG_ID,
      prb_code: "PH_1_5_6",
      prb_name: "Philippines 1-5-6 Statutory Track",
      prb_jurisdiction: "PH",
      prb_max_duration_days: 180,
      prb_is_system: true,
      prb_description:
        "Standard Philippine Labor Code Art. 296 probationary track with Month-1 check-in, Day-150 formal regularization review, and Day-180 statutory ceiling.",
      prb_milestones: [
        {
          dayOffset: 30,
          kind: "CHECK_IN",
          title: "Month-1 Onboarding & Rubric Alignment Check-In",
        },
        {
          dayOffset: 150,
          kind: "FORMAL_EVALUATION",
          title: "Month-5 Formal Regularization Evaluation",
        },
        {
          dayOffset: 180,
          kind: "FORMAL_EVALUATION",
          title: "Statutory 180-Day Regularization Cutoff",
        },
      ],
      prb_rubric_criteria: [
        {
          criterionCode: "QA-ACC",
          domain: "Role Output Quality & Accuracy",
          targetMetric: "Achieve >= 90% audited quality score on recurring deliverables.",
          weightPercent: 40,
        },
        {
          criterionCode: "SCH-ADH",
          domain: "Shift Adherence & Attendance Reliability",
          targetMetric: "Maintain >= 95% schedule adherence with zero unexcused absences.",
          weightPercent: 30,
        },
        {
          criterionCode: "ESC-COM",
          domain: "Privacy Hygiene & Escalation Discipline",
          targetMetric: "Zero RA 10173 data handling violations and timely handoffs.",
          weightPercent: 30,
        },
      ],
      prb_updated_at_utc: "2026-01-15T01:00:00Z",
    },
    {
      prb_id: "prb-ph-35",
      prb_org_id: WORKSPACE_ORG_ID,
      prb_code: "PH_3_5",
      prb_name: "Philippines 3-5 Statutory Track",
      prb_jurisdiction: "PH",
      prb_max_duration_days: 180,
      prb_is_system: true,
      prb_description:
        "Mid-probation coaching at Day 90 followed by Month-5 formal evaluation to support timely written statutory notices before Day 180.",
      prb_milestones: [
        {
          dayOffset: 90,
          kind: "CHECK_IN",
          title: "Month-3 Mid-Probation Coaching Check-In",
        },
        {
          dayOffset: 150,
          kind: "FORMAL_EVALUATION",
          title: "Month-5 Formal Regularization Evaluation",
        },
      ],
      prb_rubric_criteria: [
        {
          criterionCode: "OPS-SLA",
          domain: "Operational Throughput & SLA Compliance",
          targetMetric: "Resolve >= 92% of assigned queue work within account SLA.",
          weightPercent: 45,
        },
        {
          criterionCode: "ATT-REL",
          domain: "Attendance & Shift Punctuality",
          targetMetric: "Maintain >= 95% on-time clock-ins and complete DTR logs.",
          weightPercent: 30,
        },
        {
          criterionCode: "DOC-AUD",
          domain: "Handoff & Incident Documentation",
          targetMetric: "100% completion of daily operational handoff notes.",
          weightPercent: 25,
        },
      ],
      prb_updated_at_utc: "2026-01-15T01:00:00Z",
    },
    {
      prb_id: "prb-global-306090",
      prb_org_id: WORKSPACE_ORG_ID,
      prb_code: "GLOBAL_30_60_90",
      prb_name: "Global 30-60-90 Onboarding Track",
      prb_jurisdiction: "GLOBAL",
      prb_max_duration_days: 90,
      prb_is_system: true,
      prb_description:
        "90-day global remote onboarding cadence with Day-30 and Day-60 coaching check-ins and a Day-90 formal review.",
      prb_milestones: [
        {
          dayOffset: 30,
          kind: "CHECK_IN",
          title: "Day-30 Onboarding Ramp Check-In",
        },
        {
          dayOffset: 60,
          kind: "CHECK_IN",
          title: "Day-60 Independence & Delivery Check-In",
        },
        {
          dayOffset: 90,
          kind: "FORMAL_EVALUATION",
          title: "Day-90 Formal Confirmation Review",
        },
      ],
      prb_rubric_criteria: [
        {
          criterionCode: "DEL-QUAL",
          domain: "Deliverable Execution & Craft",
          targetMetric: "Deliver scheduled project milestones on time with minimal rework.",
          weightPercent: 40,
        },
        {
          criterionCode: "COL-COM",
          domain: "Async Collaboration & Documentation",
          targetMetric: "Maintain crisp written updates across distributed shifts.",
          weightPercent: 35,
        },
        {
          criterionCode: "SEC-COM",
          domain: "Security & Privacy Posture",
          targetMetric: "Complete infosec onboarding and adhere to zero-trust access rules.",
          weightPercent: 25,
        },
      ],
      prb_updated_at_utc: "2026-01-15T01:00:00Z",
    },
    {
      prb_id: "prb-custom-bpo",
      prb_org_id: WORKSPACE_ORG_ID,
      prb_code: "CUSTOM",
      prb_name: "PH BPO Quality Gate (Custom)",
      prb_jurisdiction: "PH",
      prb_max_duration_days: 180,
      prb_is_system: false,
      prb_description:
        "Custom Cebu BPO operations track layering Day-30 nesting, Day-90 QA calibration, Day-150 formal review, and Day-175 written notice verification within the PH 180-day ceiling.",
      prb_milestones: [
        {
          dayOffset: 30,
          kind: "CHECK_IN",
          title: "Day-30 Nesting Calibration Check-In",
        },
        {
          dayOffset: 90,
          kind: "CHECK_IN",
          title: "Day-90 Quality Assurance Midpoint Check-In",
        },
        {
          dayOffset: 150,
          kind: "FORMAL_EVALUATION",
          title: "Day-150 Formal Regularization Evaluation",
        },
        {
          dayOffset: 175,
          kind: "FORMAL_EVALUATION",
          title: "Day-175 Pre-Ceiling Statutory Notice Audit",
        },
      ],
      prb_rubric_criteria: [
        {
          criterionCode: "BPO-QA",
          domain: "Call & Ticket QA Calibration",
          targetMetric: "Score >= 92% on bi-weekly QA audits across 2 consecutive months.",
          weightPercent: 35,
        },
        {
          criterionCode: "BPO-ADH",
          domain: "Schedule Adherence & Break Compliance",
          targetMetric: "Maintain >= 96% adherence with zero unapproved extended breaks.",
          weightPercent: 35,
        },
        {
          criterionCode: "BPO-SEC",
          domain: "Client Data Privacy & Clean-Desk Controls",
          targetMetric: "100% adherence to RA 10173 and client account confidentiality rules.",
          weightPercent: 30,
        },
      ],
      prb_updated_at_utc: "2026-06-01T02:00:00Z",
    },
  ];
}

export function createInitialSecurityIncidents(): WorkspaceSecurityIncident[] {
  return [
    {
      inc_id: "inc-2026-001",
      inc_org_id: WORKSPACE_ORG_ID,
      inc_ref_code: "INC-2026-001",
      inc_title: "Unauthorized Pre-Signed Attachment Forwarding Attempt",
      inc_description:
        "An HR coordinator workstation flagged an outbound forwarding attempt involving 14 onboarding health fitness summaries containing Sensitive Personal Information (SPI). Access tokens were revoked immediately while forensic log review proceeds.",
      inc_status: "INVESTIGATING",
      inc_impact_confidentiality: true,
      inc_impact_integrity: false,
      inc_impact_availability: false,
      inc_involves_spi: true,
      inc_affected_subjects_count: 14,
      inc_is_notifiable_breach: true,
      inc_discovered_at: "2026-12-10T10:00:00Z",
      inc_npc_72h_due_at: "2026-12-13T10:00:00Z",
      inc_npc_5d_full_due_at: "2026-12-15T10:00:00Z",
      inc_npc_notified_at: null,
      inc_dbnms_ticket_ref: null,
      inc_remediation_summary:
        "Revoked active browser sessions, confirmed 60s pre-signed URL expiry, and initiated DPO breach impact triage for DBNMS initial notification.",
      inc_reporting_year: 2026,
      inc_source: "MANUAL_LOG",
      inc_anomaly_actor_mem_id: null,
      inc_anomaly_window_start_ms: null,
      inc_created_by_mem_id: "mem-002",
      inc_updated_at_utc: "2026-12-11T08:30:00Z",
    },
    {
      inc_id: "inc-2026-002",
      inc_org_id: WORKSPACE_ORG_ID,
      inc_ref_code: "INC-2026-002",
      inc_title: "Transient Realtime Presence Relay Degradation (18m)",
      inc_description:
        "Temporary upstream WebSocket latency affected live floor break badges for 18 Northstar shift staff. Clients automatically failed over to 30-second database polling with zero data loss or personal information disclosure.",
      inc_status: "CONTAINED",
      inc_impact_confidentiality: false,
      inc_impact_integrity: false,
      inc_impact_availability: true,
      inc_involves_spi: false,
      inc_affected_subjects_count: 18,
      inc_is_notifiable_breach: false,
      inc_discovered_at: "2026-09-18T03:30:00Z",
      inc_npc_72h_due_at: "2026-09-21T03:30:00Z",
      inc_npc_5d_full_due_at: "2026-09-23T03:30:00Z",
      inc_npc_notified_at: null,
      inc_dbnms_ticket_ref: null,
      inc_remediation_summary:
        "Confirmed automatic fallback to DB_POLLING_30S preserved every clock punch and break audit entry; closed root-cause tuning with zero confidentiality or integrity impact.",
      inc_reporting_year: 2026,
      inc_source: "MANUAL_LOG",
      inc_anomaly_actor_mem_id: null,
      inc_anomaly_window_start_ms: null,
      inc_created_by_mem_id: "mem-002",
      inc_updated_at_utc: "2026-09-18T06:10:00Z",
    },
  ];
}

export function createInitialComplianceOutboxAlerts(): WorkspaceComplianceOutboxAlert[] {
  return [
    {
      obx_id: "obx-sec-001",
      obx_org_id: WORKSPACE_ORG_ID,
      obx_inc_id: "inc-2026-001",
      obx_event_type: "SECURITY_INCIDENT_DPO_ALERT",
      obx_recipient_roles: ["ORG_OWNER", "DPO"],
      obx_sla_minutes: 15,
      obx_endpoint_host: SYNTHETIC_DPO_ALERT_HOST,
      obx_status: "DELIVERED",
      obx_payload_json: JSON.stringify(
        {
          event: "SECURITY_INCIDENT_DPO_ALERT",
          inc_ref_code: "INC-2026-001",
          notifiable_breach: true,
          npc_72h_due_at: "2026-12-13T10:00:00Z",
          sla_minutes: 15,
        },
        null,
        2
      ),
      obx_created_at: "2026-12-10T10:04:00Z",
    },
  ];
}

export function createInitialWorkspaceProbationComplianceState(): WorkspaceProbationComplianceState {
  return {
    probationTemplates: createInitialProbationTemplates(),
    securityIncidents: createInitialSecurityIncidents(),
    complianceOutboxAlerts: createInitialComplianceOutboxAlerts(),
    asirPackets: [],
  };
}
