/**
 * Typed synthetic fixtures and initial state factory for the Isolated
 * Pre-Boarding Portal (`/preboarding`).
 *
 * Conventions:
 * - Binds directly to the 4 seeded Path A hires in `workspace-hr-ops.ts`
 *   (`emp-pre-001`..`emp-pre-004`) and `organization_entitlements` in
 *   `workspace-org.ts`.
 * - Mirrors Loombrace's prefix conventions (`pre_`, `doc_`, `tpl_`, `esg_`, `ppl_`).
 * - Strictly low-entropy `.example` Gitleaks-safe placeholders only
 *   (`katrina.morales@personal-mail.example`, `SSS-00-0000000-0`,
 *   `TIN-000-000-000-000`, RFC 5737 IP `198.51.100.24`).
 */

import type {
  WorkspaceChecklistTemplate,
  WorkspacePreBoardingHire,
} from "@/lib/fixtures/workspace-hr-ops";
import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";
import {
  SC_ACCREDITED_ENF_PROVIDERS,
  SYNTHETIC_CLIENT_IP_PLACEHOLDER,
  SYNTHETIC_USER_AGENT_SUMMARY,
  type SelfDocumentStatus,
  type SelfEsignTier,
  type VaultAvScanStatus,
  type VaultDocumentType,
  type WorkspaceEsignCertificate,
  type WorkspaceRetentionClass,
} from "@/lib/fixtures/workspace-self-service";
import type { LockedDay1CriteriaSnapshot } from "@/lib/fixtures/workspace-team";

export type PreBoardingPortalSessionStatus =
  | "ACTIVE_PREBOARDING"
  | "PROMOTED_ACTIVE";

export interface PreBoardingCandidateProfile {
  readonly legalFullName: string;
  readonly residentialAddress: string;
  readonly emergencyContactName: string;
  readonly emergencyContactPhone: string;
  readonly sssNumber: string;
  readonly philHealthNumber: string;
  readonly pagIbigNumber: string;
  readonly tinNumber: string;
  readonly globalTaxId: string;
}

export interface PreBoardingChecklistSlot {
  readonly slot_id: string;
  readonly doc_id: string;
  readonly doc_ou_id: string;
  readonly tpl_code: string;
  readonly tpl_version: string;
  readonly title: string;
  readonly description: string;
  readonly doc_type: VaultDocumentType;
  readonly doc_is_health_spi: boolean;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly status: SelfDocumentStatus;
  readonly av_scan_status: VaultAvScanStatus;
  readonly required: boolean;
  readonly tpl_requires_notarization: boolean;
  readonly file_name: string | null;
  readonly mime_type: string | null;
  readonly file_bytes: number | null;
  readonly sha256_preview: string;
  readonly submitted_at_utc: string | null;
  readonly rejection_reason: string | null;
  readonly waiver_days_remaining: number | null;
  readonly waiver_window_days: number | null;
  readonly waiver_due_at: string | null;
}

export interface PreBoardingEsignEnvelope {
  readonly env_id: string;
  readonly doc_id: string;
  readonly doc_ou_id: string;
  readonly esg_id: string;
  readonly tpl_code: string;
  readonly tpl_version: string;
  readonly title: string;
  readonly summary: string;
  readonly doc_type: VaultDocumentType;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly tpl_requires_esign: boolean;
  readonly tpl_requires_notarization: boolean;
  readonly esg_tier: SelfEsignTier;
  readonly templateBody: string;
  /**
   * Populated dynamically when profile updates occur for unsigned envelopes,
   * and permanently frozen alongside `esg_certificate.esg_pdf_sha256_hash`
   * once executed so post-signature profile edits never mutate signed artifacts.
   */
  readonly renderedBody: string | null;
  readonly ppl_locked_criteria_sha256: string | null;
  readonly lockedCriteriaSnapshot: LockedDay1CriteriaSnapshot | null;
  readonly esg_certificate: WorkspaceEsignCertificate | null;
  readonly esg_enf_accredited_providers: readonly string[];
}

export interface PreBoardingCandidateRecord {
  readonly pre_emp_id: string;
  readonly pre_org_id: string;
  readonly pre_ou_id: string;
  readonly pre_status: PreBoardingPortalSessionStatus;
  readonly profile: PreBoardingCandidateProfile;
  readonly profileUpdatedAtUtc: string | null;
  readonly checklistSlots: readonly PreBoardingChecklistSlot[];
  readonly envelopes: readonly PreBoardingEsignEnvelope[];
}

export interface WorkspacePreBoardingPortalState {
  readonly candidates: readonly PreBoardingCandidateRecord[];
  readonly selectedHireId: string;
}

export const DEFAULT_PREBOARDING_HIRE_ID = "emp-pre-001";

export const PREBOARDING_ORG_NAME_DEFAULT = "CebuWave Solutions Inc.";

const OPS_DAY1_LOCKED_CRITERIA: LockedDay1CriteriaSnapshot = {
  rubricVersion: "CW-RUBRIC-2026.1",
  passingScorePercent: 85,
  statutoryBasis:
    "Philippine Labor Code Art. 296 — Reasonable regularization standards communicated and acknowledged on Day 1.",
  standardsCommunicatedOnDay1: true,
  items: [
    {
      criterionCode: "QA-ACC",
      domain: "Support Quality & Resolution Accuracy",
      targetMetric:
        "Maintain >= 90% audited ticket accuracy across rolling 30-day samples.",
      weightPercent: 40,
    },
    {
      criterionCode: "SCH-ADH",
      domain: "Shift Adherence & Break Discipline",
      targetMetric:
        "Achieve >= 95% schedule adherence with zero unexcused absences.",
      weightPercent: 30,
    },
    {
      criterionCode: "ESC-COM",
      domain: "Escalation Hygiene & RA 10173 Privacy",
      targetMetric:
        "Zero data handling violations and timely shift handoff notes.",
      weightPercent: 30,
    },
  ],
};

const FINANCE_DAY1_LOCKED_CRITERIA: LockedDay1CriteriaSnapshot = {
  rubricVersion: "CW-FIN-RUBRIC-2026.1",
  passingScorePercent: 85,
  statutoryBasis:
    "Philippine Labor Code Art. 296 — Reasonable regularization standards communicated and acknowledged on Day 1.",
  standardsCommunicatedOnDay1: true,
  items: [
    {
      criterionCode: "FIN-REC",
      domain: "Close Accuracy & Reconciliation Integrity",
      targetMetric:
        "Complete monthly GL and billing reconciliations with >= 99% variance accuracy.",
      weightPercent: 45,
    },
    {
      criterionCode: "BIR-TIM",
      domain: "Statutory Remittance Timeliness",
      targetMetric:
        "100% on-time preparation of BIR/SSS statutory remittance workpapers.",
      weightPercent: 35,
    },
    {
      criterionCode: "AUD-DOC",
      domain: "Audit Trail & Data Confidentiality",
      targetMetric:
        "Zero RA 10173 data exposure incidents and complete voucher sign-offs.",
      weightPercent: 20,
    },
  ],
};

const TEMPLATE_EMPLOYMENT_CONTRACT = [
  "EMPLOYMENT AGREEMENT — {{org_name}}",
  "",
  "This Employment Agreement is executed between {{org_name}} (\"Employer\") and {{employee_name}}, residing at {{residential_address}} (\"Employee\"), for the role of {{job_title}}, effective {{start_date}}.",
  "",
  "1. Engagement & Statutory Alignment: Employment is governed by the Labor Code of the Philippines (including Art. 85 duty-free 60-minute meal periods, Art. 86 night shift differential, and IRR Book III Rule I Sec. 7 paid rest periods).",
  "2. Emergency Contact on Record: {{emergency_contact}}.",
  "3. Electronic Validity: Executed pursuant to Republic Act No. 8792 (Electronic Commerce Act of 2000) with tamper-evident SHA-256 archival.",
].join("\n");

const TEMPLATE_DAY1_REGULARIZATION = [
  "DAY-1 REGULARIZATION STANDARDS ACKNOWLEDGMENT (LABOR CODE ART. 296)",
  "",
  "Candidate: {{employee_name}} · Role: {{job_title}} · Start Date: {{start_date}} · Organization: {{org_name}}",
  "",
  "Pursuant to Article 296 of the Philippine Labor Code, the following reasonable standards for regularization are communicated prior to engagement and cryptographically sealed upon execution:",
  "",
  "{{regularization_criteria}}",
  "",
  "The Employee acknowledges receipt of these objective Day-1 standards prior to commencing probationary employment (maximum 180 calendar days).",
].join("\n");

const TEMPLATE_PRIVACY_CONSENT = [
  "RA 10173 PRIVACY & DATA PROCESSING CONSENT (NPC ADVISORY 2025-02)",
  "",
  "Data Subject: {{employee_name}} · Address: {{residential_address}} · Emergency Contact: {{emergency_contact}}",
  "Personal Information Controller: {{org_name}}",
  "",
  "1. Lawful Purpose & Minimization: Statutory 201 records are processed solely for employment administration, DOLE/BIR/SSS/PhilHealth/Pag-IBIG compliance, and emergency notification.",
  "2. Health & PEME SPI Isolation (RA 10173 Sec. 26(b)): Pre-Employment Medical Examination (PEME) documents are isolated inside a dedicated AAL2-protected health vault; line managers are permanently blocked (403) from viewing medical records.",
  "3. Statutory Retention Schedule: Records follow 3Y DOLE, 4Y Civil/Contract, 5Y BIR, and 20Y SSS retention timelines before certified disposal.",
].join("\n");

const TEMPLATE_NDA_IP = [
  "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT",
  "",
  "Executed by {{employee_name}} (residing at {{residential_address}}) upon engagement as {{job_title}} with {{org_name}}, effective {{start_date}}.",
  "",
  "1. Confidentiality: Employee agrees to protect proprietary client operational workflows, credentials, and personal data processed under RA 10173.",
  "2. Intellectual Property: Work product created within the scope of employment for {{org_name}} is assigned to the Employer in accordance with the Intellectual Property Code of the Philippines.",
  "3. Post-Engagement Survival: Confidentiality obligations survive separation and are archived under 4-year Civil Code Art. 1146 retention.",
].join("\n");

const TEMPLATE_TIER2_NOTARIZED_SPA = [
  "SPECIAL POWER OF ATTORNEY & SWORN UNDERTAKING (TIER-2 NOTARIZATION REQUIRED)",
  "",
  "Principal: {{employee_name}} · Residence: {{residential_address}} · Organization: {{org_name}}",
  "",
  "Notice under SC A.M. No. 24-10-14-SC (2025 Rules on Electronic Notarization): This instrument is notarization-bound and CANNOT be executed via native Tier-1 RA 8792 electronic signature.",
  "Execute physically before a commissioned Notary Public or through a Supreme Court-accredited Electronic Notarization Facility (Twala, QLegal, NotarizeIT), then return the sealed QR PDF/A copy to HR for verified archival.",
].join("\n");

function buildDefaultEnvelopesForHire(params: {
  readonly preEmpId: string;
  readonly ouId: string;
  readonly criteriaSha256: string;
  readonly lockedCriteria: LockedDay1CriteriaSnapshot;
  readonly signedMode: "NONE" | "ALL" | "FIRST_ONLY";
  readonly signerEmail: string;
  readonly signerName: string;
  readonly signedAtUtc: string;
  readonly frozenSnapshots?: {
    readonly contract?: string;
    readonly regularization?: string;
    readonly privacy?: string;
    readonly nda?: string;
  };
}): PreBoardingEsignEnvelope[] {
  const {
    preEmpId,
    ouId,
    criteriaSha256,
    lockedCriteria,
    signedMode,
    signerEmail,
    signerName,
    signedAtUtc,
    frozenSnapshots,
  } = params;

  const makeCert = (
    esgId: string,
    tplCode: string,
    tplVersion: string,
    hashPreview: string
  ): WorkspaceEsignCertificate => ({
    esg_id: esgId,
    esg_signer_usr_id: `usr-${preEmpId}`,
    esg_signer_email: signerEmail,
    esg_typed_signature: signerName,
    esg_signed_at: signedAtUtc,
    esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
    esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
    esg_tpl_code: tplCode,
    esg_tpl_version: tplVersion,
    esg_pdf_sha256_hash: hashPreview,
    esg_consent_recorded: true,
    esg_statutory_basis:
      "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
  });

  const contractSigned = signedMode === "ALL" || signedMode === "FIRST_ONLY";
  const allSigned = signedMode === "ALL";
  const suffix = preEmpId.replace(/^emp-pre-/, "");

  return [
    {
      env_id: `env-pre-${suffix}-contract`,
      doc_id: `doc-pre-${suffix}-contract`,
      doc_ou_id: ouId,
      esg_id: `esg-pre-${suffix}-001`,
      tpl_code: "TPL-PRE-EMP-CONTRACT",
      tpl_version: "v2026.1",
      title: "Employment Contract",
      summary:
        "Core terms of employment, statutory shift/break protections, and emergency contact declaration.",
      doc_type: "CONTRACT",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_tier: "TIER_1_RA8792",
      templateBody: TEMPLATE_EMPLOYMENT_CONTRACT,
      renderedBody: contractSigned
        ? (frozenSnapshots?.contract ?? null)
        : null,
      ppl_locked_criteria_sha256: null,
      lockedCriteriaSnapshot: null,
      esg_certificate: contractSigned
        ? makeCert(
            `esg-pre-${suffix}-001`,
            "TPL-PRE-EMP-CONTRACT",
            "v2026.1",
            `sha256:4a91e0${suffix.padStart(2, "0")}…c102`
          )
        : null,
      esg_enf_accredited_providers: [],
    },
    {
      env_id: `env-pre-${suffix}-regularization`,
      doc_id: `doc-pre-${suffix}-regularization`,
      doc_ou_id: ouId,
      esg_id: `esg-pre-${suffix}-002`,
      tpl_code: "TPL-EMP-PROB-DAY1",
      tpl_version: "v2026.1",
      title: "Day-1 Regularization Standards",
      summary:
        "Immutable Labor Code Art. 296 probationary rubric sealed with cryptographic SHA-256 proof on Day 1.",
      doc_type: "CONTRACT",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_tier: "TIER_1_RA8792",
      templateBody: TEMPLATE_DAY1_REGULARIZATION,
      renderedBody: allSigned
        ? (frozenSnapshots?.regularization ?? null)
        : null,
      ppl_locked_criteria_sha256: criteriaSha256,
      lockedCriteriaSnapshot: lockedCriteria,
      esg_certificate: allSigned
        ? makeCert(
            `esg-pre-${suffix}-002`,
            "TPL-EMP-PROB-DAY1",
            "v2026.1",
            criteriaSha256
          )
        : null,
      esg_enf_accredited_providers: [],
    },
    {
      env_id: `env-pre-${suffix}-privacy`,
      doc_id: `doc-pre-${suffix}-privacy`,
      doc_ou_id: ouId,
      esg_id: `esg-pre-${suffix}-003`,
      tpl_code: "TPL-PRE-PRIVACY-CONSENT",
      tpl_version: "v2026.2",
      title: "RA 10173 Privacy & Data Processing Consent",
      summary:
        "Affirmative NPC Advisory 2025-02 privacy notice detailing 4-tier retention and PEME health SPI isolation.",
      doc_type: "POLICY_ACK",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_tier: "TIER_1_RA8792",
      templateBody: TEMPLATE_PRIVACY_CONSENT,
      renderedBody: allSigned ? (frozenSnapshots?.privacy ?? null) : null,
      ppl_locked_criteria_sha256: null,
      lockedCriteriaSnapshot: null,
      esg_certificate: allSigned
        ? makeCert(
            `esg-pre-${suffix}-003`,
            "TPL-PRE-PRIVACY-CONSENT",
            "v2026.2",
            `sha256:7c24b8${suffix.padStart(2, "0")}…d309`
          )
        : null,
      esg_enf_accredited_providers: [],
    },
    {
      env_id: `env-pre-${suffix}-nda-ip`,
      doc_id: `doc-pre-${suffix}-nda-ip`,
      doc_ou_id: ouId,
      esg_id: `esg-pre-${suffix}-004`,
      tpl_code: "TPL-PRE-NDA-IP",
      tpl_version: "v2026.1",
      title: "Confidentiality & IP Assignment",
      summary:
        "Protects client operational records, security controls, and intellectual property under 4-year civil retention.",
      doc_type: "CONTRACT",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_tier: "TIER_1_RA8792",
      templateBody: TEMPLATE_NDA_IP,
      renderedBody: allSigned ? (frozenSnapshots?.nda ?? null) : null,
      ppl_locked_criteria_sha256: null,
      lockedCriteriaSnapshot: null,
      esg_certificate: allSigned
        ? makeCert(
            `esg-pre-${suffix}-004`,
            "TPL-PRE-NDA-IP",
            "v2026.1",
            `sha256:9e51a2${suffix.padStart(2, "0")}…f418`
          )
        : null,
      esg_enf_accredited_providers: [],
    },
    {
      env_id: `env-pre-${suffix}-enf-spa`,
      doc_id: `doc-pre-${suffix}-enf-spa`,
      doc_ou_id: ouId,
      esg_id: `esg-pre-${suffix}-enf`,
      tpl_code: "TPL-NOTARIZED-SPA-UNDERTAKING",
      tpl_version: "v2026.1",
      title: "Special Power of Attorney / Sworn Undertaking",
      summary:
        "Notarization-bound instrument governed by SC A.M. No. 24-10-14-SC. Native RA 8792 e-sign is permanently disabled.",
      doc_type: "NOTARIZED_ENF",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_tier: "TIER_2_SC_ENF",
      templateBody: TEMPLATE_TIER2_NOTARIZED_SPA,
      renderedBody: null,
      ppl_locked_criteria_sha256: null,
      lockedCriteriaSnapshot: null,
      esg_certificate: null,
      esg_enf_accredited_providers: [...SC_ACCREDITED_ENF_PROVIDERS],
    },
  ];
}

export function createInitialPreBoardingCandidates(): PreBoardingCandidateRecord[] {
  return [
    // =========================================================================
    // emp-pre-001 — Katrina Morales (Default Active Candidate · ou-northstar)
    // 9/12 checklist (75%): BIR 1902 NEEDS_RESUBMISSION, NBI PENDING, PEME PENDING,
    // 1 WAIVED with 15-day countdown, 8 VERIFIED/SUBMITTED; Day-1 Packet PENDING.
    // =========================================================================
    {
      pre_emp_id: "emp-pre-001",
      pre_org_id: WORKSPACE_ORG_ID,
      pre_ou_id: "ou-northstar",
      pre_status: "ACTIVE_PREBOARDING",
      profile: {
        legalFullName: "Katrina Morales",
        residentialAddress:
          "Unit 14B, Mango Grove Residences, Cebu City 6000, Philippines",
        emergencyContactName: "Ramon Morales",
        emergencyContactPhone: "+63 900 000 0101",
        sssNumber: "SSS-00-0000000-0",
        philHealthNumber: "PHIC-00-000000000-0",
        pagIbigNumber: "HDMF-0000-0000-0000",
        tinNumber: "TIN-000-000-000-000",
        globalTaxId: "",
      },
      profileUpdatedAtUtc: "2026-12-10T02:15:00Z",
      checklistSlots: [
        {
          slot_id: "slot-pre-001-bir1902",
          doc_id: "doc-pre-001-bir1902",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-TAX-BIR-1902",
          tpl_version: "v2026.1",
          title: "BIR Form 1902 / TIN Registration Copy",
          description:
            "Full-page copy showing taxpayer signature and BIR Revenue District Office receiving stamp.",
          doc_type: "TAX_BIR",
          doc_is_health_spi: false,
          doc_retention_class: "TAX_BIR_5Y",
          status: "NEEDS_RESUBMISSION",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-bir-1902-scan.jpg",
          mime_type: "image/jpeg",
          file_bytes: 1_120_400,
          sha256_preview: "sha256:6a14b092…11f0",
          submitted_at_utc: "2026-12-09T04:20:00Z",
          rejection_reason:
            "HR Reviewer Note: Taxpayer signature and BIR RDO receiving stamp are cropped along the bottom edge. Please re-upload a clear full-page PDF, PNG, or JPEG.",
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-nbi",
          doc_id: "doc-pre-001-nbi",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-CLR-NBI",
          tpl_version: "v2026.1",
          title: "NBI Clearance Copy",
          description:
            "Valid employee copy of National Bureau of Investigation clearance (PDF, PNG, or JPEG).",
          doc_type: "CLEARANCE",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "PENDING",
          av_scan_status: "NOT_APPLICABLE",
          required: true,
          tpl_requires_notarization: false,
          file_name: null,
          mime_type: null,
          file_bytes: null,
          sha256_preview: "sha256:pending-upload",
          submitted_at_utc: null,
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-peme",
          doc_id: "doc-pre-001-peme",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-HEALTH-PEME-NIGHT",
          tpl_version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          description:
            "Accredited clinic fit-to-work medical clearance for night-shift support operations.",
          doc_type: "HEALTH_PEME",
          doc_is_health_spi: true,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "PENDING",
          av_scan_status: "NOT_APPLICABLE",
          required: true,
          tpl_requires_notarization: false,
          file_name: null,
          mime_type: null,
          file_bytes: null,
          sha256_preview: "sha256:pending-upload",
          submitted_at_utc: null,
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-coe",
          doc_id: "doc-pre-001-coe",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-CLR-PREV-COE",
          tpl_version: "v2026.1",
          title: "Previous Employer Certificate of Employment (COE)",
          description:
            "Conditional 15-day Day-1 waiver granted by HR while awaiting former employer release.",
          doc_type: "CLEARANCE",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "WAIVED",
          av_scan_status: "NOT_APPLICABLE",
          required: true,
          tpl_requires_notarization: false,
          file_name: null,
          mime_type: null,
          file_bytes: null,
          sha256_preview: "sha256:waiver-active",
          submitted_at_utc: null,
          rejection_reason: null,
          waiver_days_remaining: 11,
          waiver_window_days: 15,
          waiver_due_at: "2026-12-23",
        },
        {
          slot_id: "slot-pre-001-sss",
          doc_id: "doc-pre-001-sss",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          description:
            "Verified Social Security System registration retained under 20-year RA 11199 rules.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "SSS_CONTRIBUTION_20Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-sss-e1.pdf",
          mime_type: "application/pdf",
          file_bytes: 540_200,
          sha256_preview: "sha256:2f18c441…8a21",
          submitted_at_utc: "2026-12-06T03:00:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-phic",
          doc_id: "doc-pre-001-phic",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-PHILHEALTH-MDR",
          tpl_version: "v2026.1",
          title: "PhilHealth Member Data Record (MDR)",
          description: "Verified PhilHealth member data record.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-philhealth-mdr.pdf",
          mime_type: "application/pdf",
          file_bytes: 412_900,
          sha256_preview: "sha256:3c90d712…4e19",
          submitted_at_utc: "2026-12-06T03:15:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-hdmf",
          doc_id: "doc-pre-001-hdmf",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-PAGIBIG-MDF",
          tpl_version: "v2026.1",
          title: "Pag-IBIG Member Data Form (MDF)",
          description: "Verified HDMF member registration record.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-pagibig-mdf.pdf",
          mime_type: "application/pdf",
          file_bytes: 389_000,
          sha256_preview: "sha256:5b72a190…2f8c",
          submitted_at_utc: "2026-12-06T03:20:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-govid",
          doc_id: "doc-pre-001-govid",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-PHOTO-ID",
          tpl_version: "v2026.1",
          title: "Government-Issued Photo ID (PhilID / Passport)",
          description: "Primary government identification verified by HR.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-philid-front.png",
          mime_type: "image/png",
          file_bytes: 942_000,
          sha256_preview: "sha256:7e31c804…9a05",
          submitted_at_utc: "2026-12-06T03:30:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-psa",
          doc_id: "doc-pre-001-psa",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-PSA-BIRTH",
          tpl_version: "v2026.1",
          title: "PSA Birth Certificate Copy",
          description: "Verified civil registry copy for legal name match.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-psa-birth.pdf",
          mime_type: "application/pdf",
          file_bytes: 621_500,
          sha256_preview: "sha256:8d14f209…6b3a",
          submitted_at_utc: "2026-12-07T01:10:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-tor",
          doc_id: "doc-pre-001-tor",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-CLR-DIPLOMA",
          tpl_version: "v2026.1",
          title: "Diploma / Transcript of Records",
          description: "Uploaded and awaiting final HR verification.",
          doc_type: "CLEARANCE",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "SUBMITTED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-diploma-copy.pdf",
          mime_type: "application/pdf",
          file_bytes: 1_210_000,
          sha256_preview: "sha256:9f28b610…3d7e",
          submitted_at_utc: "2026-12-08T05:00:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-addr",
          doc_id: "doc-pre-001-addr",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-ADDRESS-PROOF",
          tpl_version: "v2026.1",
          title: "Proof of Current Residential Address",
          description: "Verified billing/barangay residence record.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-address-proof.pdf",
          mime_type: "application/pdf",
          file_bytes: 478_100,
          sha256_preview: "sha256:1b47e932…0c4d",
          submitted_at_utc: "2026-12-07T02:00:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-001-bank",
          doc_id: "doc-pre-001-bank",
          doc_ou_id: "ou-northstar",
          tpl_code: "TPL-GOV-PAYROLL-ACCT",
          tpl_version: "v2026.1",
          title: "Payroll Bank Account Enrollment Slip",
          description: "Uploaded and queued for payroll setup review.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "SUBMITTED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "katrina-payroll-enrollment.pdf",
          mime_type: "application/pdf",
          file_bytes: 332_800,
          sha256_preview: "sha256:4d60a715…5e12",
          submitted_at_utc: "2026-12-09T01:45:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
      ],
      envelopes: buildDefaultEnvelopesForHire({
        preEmpId: "emp-pre-001",
        ouId: "ou-northstar",
        criteriaSha256: "sha256:c109a4e2…07b8",
        lockedCriteria: OPS_DAY1_LOCKED_CRITERIA,
        signedMode: "NONE",
        signerEmail: "katrina.morales@personal-mail.example",
        signerName: "Katrina Morales",
        signedAtUtc: "2026-12-10T02:30:00Z",
      }),
    },

    // =========================================================================
    // emp-pre-004 — Miguel Santos (ou-ops · 100% Signed & Ready for IT Handoff)
    // =========================================================================
    {
      pre_emp_id: "emp-pre-004",
      pre_org_id: WORKSPACE_ORG_ID,
      pre_ou_id: "ou-ops",
      pre_status: "ACTIVE_PREBOARDING",
      profile: {
        legalFullName: "Miguel Santos",
        residentialAddress:
          "Block 8 Lot 12, Banilad Heights, Cebu City 6000, Philippines",
        emergencyContactName: "Teresa Santos",
        emergencyContactPhone: "+63 900 000 0104",
        sssNumber: "SSS-00-0000004-0",
        philHealthNumber: "PHIC-00-000000004-0",
        pagIbigNumber: "HDMF-0000-0000-0004",
        tinNumber: "TIN-000-000-000-004",
        globalTaxId: "",
      },
      profileUpdatedAtUtc: "2026-12-09T06:00:00Z",
      checklistSlots: [
        {
          slot_id: "slot-pre-004-sss",
          doc_id: "doc-pre-004-sss",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          description: "Verified SSS E-1 registration copy.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "SSS_CONTRIBUTION_20Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "miguel-sss-e1.pdf",
          mime_type: "application/pdf",
          file_bytes: 512_000,
          sha256_preview: "sha256:6b21a004…1c44",
          submitted_at_utc: "2026-12-09T06:10:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-004-bir",
          doc_id: "doc-pre-004-bir",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-TAX-BIR-1902",
          tpl_version: "v2026.1",
          title: "BIR Form 1902 / TIN Registration Copy",
          description: "Verified BIR tax registration form.",
          doc_type: "TAX_BIR",
          doc_is_health_spi: false,
          doc_retention_class: "TAX_BIR_5Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "miguel-bir-1902.pdf",
          mime_type: "application/pdf",
          file_bytes: 634_200,
          sha256_preview: "sha256:8e12d004…2a51",
          submitted_at_utc: "2026-12-09T06:15:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-004-nbi",
          doc_id: "doc-pre-004-nbi",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-CLR-NBI",
          tpl_version: "v2026.1",
          title: "NBI Clearance Copy",
          description: "Verified NBI clearance record.",
          doc_type: "CLEARANCE",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "miguel-nbi-clearance.pdf",
          mime_type: "application/pdf",
          file_bytes: 498_000,
          sha256_preview: "sha256:5c44e004…3d82",
          submitted_at_utc: "2026-12-09T06:20:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-004-peme",
          doc_id: "doc-pre-004-peme",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-HEALTH-PEME",
          tpl_version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          description: "Isolated health SPI medical fitness clearance.",
          doc_type: "HEALTH_PEME",
          doc_is_health_spi: true,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "miguel-peme-certificate.pdf",
          mime_type: "application/pdf",
          file_bytes: 602_400,
          sha256_preview: "sha256:9a31f004…4e77",
          submitted_at_utc: "2026-12-09T06:25:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
      ],
      envelopes: buildDefaultEnvelopesForHire({
        preEmpId: "emp-pre-004",
        ouId: "ou-ops",
        criteriaSha256: "sha256:4e82b104…92f4",
        lockedCriteria: OPS_DAY1_LOCKED_CRITERIA,
        signedMode: "ALL",
        signerEmail: "miguel.santos@personal-mail.example",
        signerName: "Miguel Santos",
        signedAtUtc: "2026-12-09T06:40:00Z",
        frozenSnapshots: {
          contract:
            "EMPLOYMENT AGREEMENT — CebuWave Solutions Inc.\n\nExecuted by Miguel Santos (Block 8 Lot 12, Banilad Heights, Cebu City 6000, Philippines) as Quality Assurance Specialist effective 2026-12-28. Emergency contact: Teresa Santos (+63 900 000 0104). Sealed under RA 8792.",
          regularization:
            "DAY-1 REGULARIZATION STANDARDS ACKNOWLEDGMENT — Miguel Santos · Quality Assurance Specialist · Start 2026-12-28 · Rubric CW-RUBRIC-2026.1 (sha256:4e82b104…92f4). Sealed under Labor Code Art. 296.",
          privacy:
            "RA 10173 PRIVACY & DATA PROCESSING CONSENT — Miguel Santos acknowledged 4-tier statutory retention and PEME Sec. 26(b) isolation under NPC Advisory 2025-02.",
          nda: "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT — Miguel Santos · Quality Assurance Specialist · Effective 2026-12-28. Archived under Civil Code Art. 1146 (4Y).",
        },
      }),
    },

    // =========================================================================
    // emp-pre-002 — Derrick Tan (ou-ops · IT Ticket Requested & Ready to Promote)
    // =========================================================================
    {
      pre_emp_id: "emp-pre-002",
      pre_org_id: WORKSPACE_ORG_ID,
      pre_ou_id: "ou-ops",
      pre_status: "ACTIVE_PREBOARDING",
      profile: {
        legalFullName: "Derrick Tan",
        residentialAddress:
          "22 Acacia Park Lane, Lahug, Cebu City 6000, Philippines",
        emergencyContactName: "Melissa Tan",
        emergencyContactPhone: "+63 900 000 0102",
        sssNumber: "SSS-00-0000002-0",
        philHealthNumber: "PHIC-00-000000002-0",
        pagIbigNumber: "HDMF-0000-0000-0002",
        tinNumber: "TIN-000-000-000-002",
        globalTaxId: "",
      },
      profileUpdatedAtUtc: "2026-12-08T02:00:00Z",
      checklistSlots: [
        {
          slot_id: "slot-pre-002-sss",
          doc_id: "doc-pre-002-sss",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          description: "Verified SSS E-1 registration.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "SSS_CONTRIBUTION_20Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "derrick-sss-e1.pdf",
          mime_type: "application/pdf",
          file_bytes: 492_000,
          sha256_preview: "sha256:1c90a002…7b11",
          submitted_at_utc: "2026-12-07T02:10:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-002-bir",
          doc_id: "doc-pre-002-bir",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-TAX-BIR-1902",
          tpl_version: "v2026.1",
          title: "BIR Form 1902 / TIN Registration Copy",
          description: "Verified BIR tax registration form.",
          doc_type: "TAX_BIR",
          doc_is_health_spi: false,
          doc_retention_class: "TAX_BIR_5Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "derrick-bir-1902.pdf",
          mime_type: "application/pdf",
          file_bytes: 580_100,
          sha256_preview: "sha256:2d81b002…8c22",
          submitted_at_utc: "2026-12-07T02:15:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-002-nbi",
          doc_id: "doc-pre-002-nbi",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-CLR-NBI",
          tpl_version: "v2026.1",
          title: "NBI Clearance Copy",
          description: "Verified NBI clearance copy.",
          doc_type: "CLEARANCE",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "derrick-nbi-clearance.pdf",
          mime_type: "application/pdf",
          file_bytes: 472_600,
          sha256_preview: "sha256:3e72c002…9d33",
          submitted_at_utc: "2026-12-07T02:20:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-002-peme",
          doc_id: "doc-pre-002-peme",
          doc_ou_id: "ou-ops",
          tpl_code: "TPL-HEALTH-PEME",
          tpl_version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          description: "Isolated health SPI medical fitness clearance.",
          doc_type: "HEALTH_PEME",
          doc_is_health_spi: true,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "derrick-peme-certificate.pdf",
          mime_type: "application/pdf",
          file_bytes: 618_900,
          sha256_preview: "sha256:4f63d002…ae44",
          submitted_at_utc: "2026-12-07T02:25:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
      ],
      envelopes: buildDefaultEnvelopesForHire({
        preEmpId: "emp-pre-002",
        ouId: "ou-ops",
        criteriaSha256: "sha256:3b71e002…71c2",
        lockedCriteria: OPS_DAY1_LOCKED_CRITERIA,
        signedMode: "ALL",
        signerEmail: "derrick.tan@personal-mail.example",
        signerName: "Derrick Tan",
        signedAtUtc: "2026-12-08T03:10:00Z",
        frozenSnapshots: {
          contract:
            "EMPLOYMENT AGREEMENT — CebuWave Solutions Inc.\n\nExecuted by Derrick Tan (22 Acacia Park Lane, Lahug, Cebu City 6000, Philippines) as Shift Coverage Analyst effective 2026-12-16. Emergency contact: Melissa Tan (+63 900 000 0102). Sealed under RA 8792.",
          regularization:
            "DAY-1 REGULARIZATION STANDARDS ACKNOWLEDGMENT — Derrick Tan · Shift Coverage Analyst · Start 2026-12-16 · Rubric CW-RUBRIC-2026.1 (sha256:3b71e002…71c2). Sealed under Labor Code Art. 296.",
          privacy:
            "RA 10173 PRIVACY & DATA PROCESSING CONSENT — Derrick Tan acknowledged 4-tier statutory retention and PEME Sec. 26(b) isolation under NPC Advisory 2025-02.",
          nda: "CONFIDENTIALITY, DATA SECURITY & IP ASSIGNMENT AGREEMENT — Derrick Tan · Shift Coverage Analyst · Effective 2026-12-16. Archived under Civil Code Art. 1146 (4Y).",
        },
      }),
    },

    // =========================================================================
    // emp-pre-003 — Patricia Go (ou-finance · 50% Checklist · Incomplete Profile)
    // Finance OU isolation test candidate + 422_PROFILE_INCOMPLETE demonstration.
    // =========================================================================
    {
      pre_emp_id: "emp-pre-003",
      pre_org_id: WORKSPACE_ORG_ID,
      pre_ou_id: "ou-finance",
      pre_status: "ACTIVE_PREBOARDING",
      profile: {
        legalFullName: "Patricia Go",
        residentialAddress: "",
        emergencyContactName: "Victor Go",
        emergencyContactPhone: "",
        sssNumber: "SSS-00-0000003-0",
        philHealthNumber: "",
        pagIbigNumber: "",
        tinNumber: "TIN-000-000-000-003",
        globalTaxId: "",
      },
      profileUpdatedAtUtc: null,
      checklistSlots: [
        {
          slot_id: "slot-pre-003-bir",
          doc_id: "doc-pre-003-bir",
          doc_ou_id: "ou-finance",
          tpl_code: "TPL-TAX-BIR-1902",
          tpl_version: "v2026.1",
          title: "BIR Form 1902 / TIN Registration Copy",
          description: "Upload signed BIR 1902 or TIN verification copy.",
          doc_type: "TAX_BIR",
          doc_is_health_spi: false,
          doc_retention_class: "TAX_BIR_5Y",
          status: "PENDING",
          av_scan_status: "NOT_APPLICABLE",
          required: true,
          tpl_requires_notarization: false,
          file_name: null,
          mime_type: null,
          file_bytes: null,
          sha256_preview: "sha256:pending-upload",
          submitted_at_utc: null,
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-003-peme",
          doc_id: "doc-pre-003-peme",
          doc_ou_id: "ou-finance",
          tpl_code: "TPL-HEALTH-PEME",
          tpl_version: "v2026.1",
          title: "Pre-Employment Medical Examination (PEME) Certificate",
          description:
            "Isolated health SPI medical fitness certificate (Finance & Executive OU).",
          doc_type: "HEALTH_PEME",
          doc_is_health_spi: true,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "PENDING",
          av_scan_status: "NOT_APPLICABLE",
          required: true,
          tpl_requires_notarization: false,
          file_name: null,
          mime_type: null,
          file_bytes: null,
          sha256_preview: "sha256:pending-upload",
          submitted_at_utc: null,
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-003-sss",
          doc_id: "doc-pre-003-sss",
          doc_ou_id: "ou-finance",
          tpl_code: "TPL-GOV-SSS-E1",
          tpl_version: "v2026.1",
          title: "SSS E-1 & Contribution Registration Copy",
          description: "Verified SSS registration record.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "SSS_CONTRIBUTION_20Y",
          status: "VERIFIED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "patricia-sss-e1.pdf",
          mime_type: "application/pdf",
          file_bytes: 504_000,
          sha256_preview: "sha256:7a18c003…1b20",
          submitted_at_utc: "2026-12-08T06:00:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
        {
          slot_id: "slot-pre-003-govid",
          doc_id: "doc-pre-003-govid",
          doc_ou_id: "ou-finance",
          tpl_code: "TPL-GOV-PHOTO-ID",
          tpl_version: "v2026.1",
          title: "Government-Issued Photo ID (PhilID / Passport)",
          description: "Submitted government identification awaiting HR check.",
          doc_type: "GOV_ID",
          doc_is_health_spi: false,
          doc_retention_class: "LABOR_DOLE_3Y",
          status: "SUBMITTED",
          av_scan_status: "CLEAN",
          required: true,
          tpl_requires_notarization: false,
          file_name: "patricia-passport-id.jpg",
          mime_type: "image/jpeg",
          file_bytes: 825_000,
          sha256_preview: "sha256:8b29d003…2c31",
          submitted_at_utc: "2026-12-08T06:15:00Z",
          rejection_reason: null,
          waiver_days_remaining: null,
          waiver_window_days: null,
          waiver_due_at: null,
        },
      ],
      envelopes: buildDefaultEnvelopesForHire({
        preEmpId: "emp-pre-003",
        ouId: "ou-finance",
        criteriaSha256: "sha256:9b34f703…e203",
        lockedCriteria: FINANCE_DAY1_LOCKED_CRITERIA,
        signedMode: "FIRST_ONLY",
        signerEmail: "patricia.go@personal-mail.example",
        signerName: "Patricia Go",
        signedAtUtc: "2026-12-08T06:30:00Z",
        frozenSnapshots: {
          contract:
            "EMPLOYMENT AGREEMENT — CebuWave Solutions Inc.\n\nExecuted by Patricia Go as Treasury & Billing Associate effective 2026-12-22. Sealed under RA 8792.",
        },
      }),
    },
  ];
}

/**
 * Dynamically initializes a Pre-Boarding Portal candidate record whenever HR
 * invites a new Path A hire on `/onboarding` during the active session.
 */
export function createPreBoardingCandidateFromHire(params: {
  readonly hire: WorkspacePreBoardingHire;
  readonly template?: WorkspaceChecklistTemplate;
}): PreBoardingCandidateRecord {
  const { hire, template } = params;
  const suffix = hire.pre_emp_id.replace(/^emp-pre-/, "") || "new";
  const uploadSlots = (template?.slots ?? [])
    .filter((slot) => !slot.requires_esign && !slot.requires_notarization)
    .map<PreBoardingChecklistSlot>((slot, idx) => ({
      slot_id: `slot-pre-${suffix}-${idx + 1}`,
      doc_id: `doc-pre-${suffix}-${idx + 1}`,
      doc_ou_id: hire.emp_ou_id,
      tpl_code: slot.tpl_code,
      tpl_version: slot.tpl_version,
      title: slot.title,
      description: `Required onboarding item from ${template?.chk_name ?? "Standard 201 Pack"}.`,
      doc_type: slot.doc_type,
      doc_is_health_spi: slot.is_health_spi,
      doc_retention_class: slot.retention_class,
      status: "PENDING",
      av_scan_status: "NOT_APPLICABLE",
      required: true,
      tpl_requires_notarization: false,
      file_name: null,
      mime_type: null,
      file_bytes: null,
      sha256_preview: "sha256:pending-upload",
      submitted_at_utc: null,
      rejection_reason: null,
      waiver_days_remaining: null,
      waiver_window_days: null,
      waiver_due_at: null,
    }));

  const resolvedSlots: PreBoardingChecklistSlot[] =
    uploadSlots.length > 0
      ? uploadSlots
      : [
          {
            slot_id: `slot-pre-${suffix}-govid`,
            doc_id: `doc-pre-${suffix}-govid`,
            doc_ou_id: hire.emp_ou_id,
            tpl_code: "TPL-GOV-PHOTO-ID",
            tpl_version: "v2026.1",
            title: "Government-Issued Photo ID",
            description: "Primary government identification copy.",
            doc_type: "GOV_ID",
            doc_is_health_spi: false,
            doc_retention_class: "LABOR_DOLE_3Y",
            status: "PENDING",
            av_scan_status: "NOT_APPLICABLE",
            required: true,
            tpl_requires_notarization: false,
            file_name: null,
            mime_type: null,
            file_bytes: null,
            sha256_preview: "sha256:pending-upload",
            submitted_at_utc: null,
            rejection_reason: null,
            waiver_days_remaining: null,
            waiver_window_days: null,
            waiver_due_at: null,
          },
          {
            slot_id: `slot-pre-${suffix}-peme`,
            doc_id: `doc-pre-${suffix}-peme`,
            doc_ou_id: hire.emp_ou_id,
            tpl_code: "TPL-HEALTH-PEME",
            tpl_version: "v2026.1",
            title: "Pre-Employment Medical Examination (PEME) Certificate",
            description: "Isolated health SPI medical fitness clearance.",
            doc_type: "HEALTH_PEME",
            doc_is_health_spi: true,
            doc_retention_class: "LABOR_DOLE_3Y",
            status: "PENDING",
            av_scan_status: "NOT_APPLICABLE",
            required: true,
            tpl_requires_notarization: false,
            file_name: null,
            mime_type: null,
            file_bytes: null,
            sha256_preview: "sha256:pending-upload",
            submitted_at_utc: null,
            rejection_reason: null,
            waiver_days_remaining: null,
            waiver_window_days: null,
            waiver_due_at: null,
          },
        ];

  const isFinance = hire.emp_ou_id === "ou-finance";

  return {
    pre_emp_id: hire.pre_emp_id,
    pre_org_id: hire.pre_org_id,
    pre_ou_id: hire.emp_ou_id,
    pre_status:
      hire.emp_lifecycle_status === "ACTIVE"
        ? "PROMOTED_ACTIVE"
        : "ACTIVE_PREBOARDING",
    profile: {
      legalFullName: hire.emp_legal_full_name,
      residentialAddress: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      sssNumber: "",
      philHealthNumber: "",
      pagIbigNumber: "",
      tinNumber: "",
      globalTaxId: "",
    },
    profileUpdatedAtUtc: null,
    checklistSlots: resolvedSlots,
    envelopes: buildDefaultEnvelopesForHire({
      preEmpId: hire.pre_emp_id,
      ouId: hire.emp_ou_id,
      criteriaSha256: isFinance
        ? "sha256:9b34f710…e210"
        : "sha256:c109a410…0710",
      lockedCriteria: isFinance
        ? FINANCE_DAY1_LOCKED_CRITERIA
        : OPS_DAY1_LOCKED_CRITERIA,
      signedMode: "NONE",
      signerEmail: hire.emp_personal_email,
      signerName: hire.emp_legal_full_name,
      signedAtUtc: hire.pre_created_at_utc,
    }),
  };
}

export function createInitialWorkspacePreBoardingPortalState(): WorkspacePreBoardingPortalState {
  return {
    candidates: createInitialPreBoardingCandidates(),
    selectedHireId: DEFAULT_PREBOARDING_HIRE_ID,
  };
}
