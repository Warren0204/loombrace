/**
 * Typed synthetic Self-Service 201 Vault, Tier-1 RA 8792 E-Sign, and Tier-2
 * SC A.M. No. 24-10-14-SC ENF fixtures for the `/me` Employee Daily Workspace.
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `doc_`, `tpl_`, `esg_`, `ent_`.
 * - Aligned directly with seeded employees (`emp-001`, `emp-004`, `emp-006`,
 *   `emp-007`) and `org_units` in `src/lib/fixtures/workspace-org.ts`.
 * - Gitleaks CI safe: uses RFC 2606 `.example` domains, RFC 5737 TEST-NET-2
 *   placeholder IPs (`198.51.100.24`), and low-entropy `sha256:xxxx…xxxx`
 *   digest previews.
 */

import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";

export type SelfDocumentStatus =
  | "PENDING"
  | "SUBMITTED"
  | "NEEDS_RESUBMISSION"
  | "WAIVED"
  | "VERIFIED";

export type WorkspaceRetentionClass =
  | "LABOR_DOLE_3Y"
  | "CIVIL_CONTRACT_4Y"
  | "TAX_BIR_5Y"
  | "SSS_CONTRIBUTION_20Y";

export type SelfEsignTier = "TIER_1_RA8792" | "TIER_2_SC_ENF";

export interface SelfRetentionMeta {
  readonly code: WorkspaceRetentionClass;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly statutoryCitation: string;
}

export const SELF_RETENTION_META: Record<
  WorkspaceRetentionClass,
  SelfRetentionMeta
> = {
  LABOR_DOLE_3Y: {
    code: "LABOR_DOLE_3Y",
    shortLabel: "3Y DOLE",
    fullLabel: "3-Year DOLE Labor Baseline",
    statutoryCitation: "Labor Code Art. 306 / DOLE DO 238-23",
  },
  CIVIL_CONTRACT_4Y: {
    code: "CIVIL_CONTRACT_4Y",
    shortLabel: "4Y Civil",
    fullLabel: "4-Year Civil & Contract Retention",
    statutoryCitation: "Civil Code Art. 1146 Injury & Contract Claims",
  },
  TAX_BIR_5Y: {
    code: "TAX_BIR_5Y",
    shortLabel: "5Y BIR",
    fullLabel: "5-Year BIR Tax Retention",
    statutoryCitation: "BIR RR 5-2014 / NIRC Sec. 235",
  },
  SSS_CONTRIBUTION_20Y: {
    code: "SSS_CONTRIBUTION_20Y",
    shortLabel: "20Y SSS",
    fullLabel: "20-Year SSS Contribution Ledger",
    statutoryCitation: "RA 11199 Social Security Prescription Period",
  },
};

export const SYNTHETIC_CLIENT_IP_PLACEHOLDER = "198.51.100.24";
export const SYNTHETIC_USER_AGENT_SUMMARY =
  "Loombrace Web Client / Modern Browser (TLS 1.3)";
export const SC_ACCREDITED_ENF_PROVIDERS = [
  "Twala",
  "QLegal",
  "NotarizeIT",
] as const;

export interface WorkspaceEsignCertificate {
  readonly esg_id: string;
  readonly esg_signer_usr_id: string;
  readonly esg_signer_email: string;
  readonly esg_typed_signature: string;
  readonly esg_signed_at: string;
  readonly esg_signer_ip_address: string;
  readonly esg_signer_user_agent: string;
  readonly esg_tpl_code: string;
  readonly esg_tpl_version: string;
  readonly esg_pdf_sha256_hash: string;
  readonly esg_consent_recorded: true;
  readonly esg_statutory_basis: string;
}

export interface WorkspaceSelfDocument {
  readonly doc_id: string;
  readonly doc_org_id: string;
  readonly doc_emp_id: string;
  readonly doc_ou_id: string;
  readonly doc_tpl_code: string;
  readonly doc_tpl_version: string;
  readonly doc_title: string;
  readonly doc_status: SelfDocumentStatus;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly doc_retention_until: string;
  readonly doc_waiver_days_remaining: number | null;
  readonly doc_waiver_window_days: number | null;
  readonly doc_rejection_reason: string | null;
  readonly doc_file_name: string | null;
  readonly doc_mime_type: string | null;
  readonly doc_file_bytes: number | null;
  readonly doc_submitted_at_utc: string | null;
  readonly doc_verified_by_name: string | null;
  readonly doc_verified_at_utc: string | null;
  readonly doc_sha256_preview: string;
  readonly tpl_requires_esign: boolean;
  readonly tpl_requires_notarization: boolean;
  readonly esg_id: string | null;
  readonly esg_tier: SelfEsignTier | null;
  readonly esg_body_clauses: readonly string[];
  readonly esg_certificate: WorkspaceEsignCertificate | null;
  readonly esg_enf_accredited_providers: readonly string[];
}

export interface WorkspaceSelfServiceState {
  readonly documents: readonly WorkspaceSelfDocument[];
}

export function createInitialSelfServiceDocuments(): WorkspaceSelfDocument[] {
  return [
    // =========================================================================
    // emp-007 (Bea Navarro · EMPLOYEE · PROBATIONARY · ou-northstar)
    // =========================================================================
    {
      doc_id: "doc-me-001",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-EMP-PROB-DAY1",
      doc_tpl_version: "v2026.1",
      doc_title: "Employment Agreement & Day-1 Probation Standards",
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-07-09",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-007-day1-probation-standards.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 1_248_600,
      doc_submitted_at_utc: "2026-07-09T00:15:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2026-07-09T02:40:00Z",
      doc_sha256_preview: "sha256:c109a4e2…07b8",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-me-000",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "Confirms probationary engagement under Philippine Labor Code Art. 296 with reasonable regularization standards communicated on Day 1.",
      ],
      esg_certificate: {
        esg_id: "esg-me-000",
        esg_signer_usr_id: "usr-007",
        esg_signer_email: "bea.navarro@cebuwave.example",
        esg_typed_signature: "Bea Navarro",
        esg_signed_at: "2026-07-09T00:15:00Z",
        esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
        esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
        esg_tpl_code: "TPL-EMP-PROB-DAY1",
        esg_tpl_version: "v2026.1",
        esg_pdf_sha256_hash: "sha256:c109a4e2…07b8",
        esg_consent_recorded: true,
        esg_statutory_basis:
          "RA 8792 Electronic Commerce Act & RA 10173 / NPC Advisory 2025-02",
      },
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-002",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-GOV-SSS-E1",
      doc_tpl_version: "v2026.1",
      doc_title: "SSS E-1 & Contribution Registration Copy",
      doc_status: "SUBMITTED",
      doc_retention_class: "SSS_CONTRIBUTION_20Y",
      doc_retention_until: "2046-07-09",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-007-sss-e1-copy.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 842_120,
      doc_submitted_at_utc: "2026-12-10T03:20:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:6b82d110…39d2",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-003",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-TAX-BIR-2316",
      doc_tpl_version: "v2026.1",
      doc_title: "BIR Form 2316 / TIN Registration Copy",
      doc_status: "NEEDS_RESUBMISSION",
      doc_retention_class: "TAX_BIR_5Y",
      doc_retention_until: "2031-12-31",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason:
        "Bottom-right BIR RDO date stamp is partially cropped. Please re-upload a clear full-page PDF, PNG, or JPEG copy.",
      doc_file_name: "CW-007-bir-2316-scan.jpg",
      doc_mime_type: "image/jpeg",
      doc_file_bytes: 1_940_400,
      doc_submitted_at_utc: "2026-12-08T04:10:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:41f0c82e…77ab",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-004",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-CLR-NBI",
      doc_tpl_version: "v2026.1",
      doc_title: "NBI Clearance Renewal (15-Day Waiver Active)",
      doc_status: "WAIVED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: 9,
      doc_waiver_window_days: 15,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:waiver-active",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-005",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-POL-HANDBOOK-2026",
      doc_tpl_version: "v2026.2",
      doc_title: "Employee Handbook & RA 10173 Privacy Policy Acknowledgment",
      doc_status: "PENDING",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-esign",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-me-001",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "1. Code of Conduct & Break Policy: Confirms understanding of paid 15-minute short rest breaks (Labor Code IRR Book III Rule I Sec. 7), duty-free 60-minute meal periods (Labor Code Art. 85), and non-deductible overbreak coaching guidelines.",
        "2. Data Privacy Notice (RA 10173 / NPC Advisory 2025-02): Confirms informed consent regarding 201 dossier retention timelines (3Y DOLE, 4Y Civil, 5Y BIR, 20Y SSS) and strict isolation of Sensitive Personal Information.",
        "3. Electronic Execution (RA 8792): Executing this document electronically produces a tamper-evident SHA-256 receipt and printable Certificate of Completion stored in your personal 201 folder.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-006",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-GOV-PHILHEALTH-MDR",
      doc_tpl_version: "v2026.1",
      doc_title: "PhilHealth & Pag-IBIG Member Data Record (MDR)",
      doc_status: "PENDING",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:pending-upload",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-007",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-NOTARIZED-SPA-UNDERTAKING",
      doc_tpl_version: "v2026.1",
      doc_title: "Special Power of Attorney & Sworn Undertaking",
      doc_status: "PENDING",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-enf-seal",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_id: "esg-me-002",
      esg_tier: "TIER_2_SC_ENF",
      esg_body_clauses: [
        "This notarization-bound instrument requires execution before a Notary Public or Supreme Court-accredited Electronic Notarization Facility (ENF) pursuant to SC A.M. No. 24-10-14-SC.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [...SC_ACCREDITED_ENF_PROVIDERS],
    },

    // =========================================================================
    // emp-001 (Elena Reyes · ORG_OWNER · REGULAR · ou-finance)
    // =========================================================================
    {
      doc_id: "doc-me-101",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-001",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-EXEC-APPT-2024",
      doc_tpl_version: "v2024.1",
      doc_title: "Executive Appointment & Governance Mandate",
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2028-02-01",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-001-governance-mandate.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 1_512_000,
      doc_submitted_at_utc: "2024-02-01T01:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2024-02-01T03:30:00Z",
      doc_sha256_preview: "sha256:9c21b4f8…0e4a",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-102",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-001",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-POL-HANDBOOK-2026",
      doc_tpl_version: "v2026.2",
      doc_title: "Annual RA 10173 Data Privacy Policy Renewal",
      doc_status: "PENDING",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-esign",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-me-102",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "1. Annual Data Protection Attestation under RA 10173 and NPC Advisory 2025-02.",
        "2. Electronic execution under RA 8792 generates an immutable SHA-256 digest and Certificate of Completion.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-103",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-001",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-NOTARIZED-BOARD-CERT",
      doc_tpl_version: "v2026.1",
      doc_title: "Sworn Corporate Signatory Undertaking",
      doc_status: "PENDING",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-enf-seal",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_id: "esg-me-103",
      esg_tier: "TIER_2_SC_ENF",
      esg_body_clauses: [
        "Requires physical notarization or SC-accredited Electronic Notarization Facility (ENF) execution under SC A.M. No. 24-10-14-SC.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [...SC_ACCREDITED_ENF_PROVIDERS],
    },

    // =========================================================================
    // emp-004 (Rafael Mendoza · PEOPLE_MANAGER · REGULAR · ou-ops)
    // =========================================================================
    {
      doc_id: "doc-me-201",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-004",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-EMP-REG-CONTRACT",
      doc_tpl_version: "v2025.2",
      doc_title: "Regular Employment Contract & Operations Addendum",
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2029-05-05",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-004-regular-contract.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 1_120_500,
      doc_submitted_at_utc: "2025-05-05T01:30:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2025-05-05T04:10:00Z",
      doc_sha256_preview: "sha256:14e7aa09…8c51",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-202",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-004",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-POL-HANDBOOK-2026",
      doc_tpl_version: "v2026.2",
      doc_title: "Employee Handbook & Shift Supervision Policy Acknowledgment",
      doc_status: "PENDING",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-esign",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-me-202",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "1. Confirms compliance with Philippine Labor Code Art. 85/86 break policies and RA 10173 data minimization.",
        "2. Electronic execution under RA 8792 generates an immutable SHA-256 digest and Certificate of Completion.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-me-203",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-004",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-NOTARIZED-SPA-UNDERTAKING",
      doc_tpl_version: "v2026.1",
      doc_title: "Special Power of Attorney & Sworn Undertaking",
      doc_status: "PENDING",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: null,
      doc_mime_type: null,
      doc_file_bytes: null,
      doc_submitted_at_utc: null,
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:awaiting-enf-seal",
      tpl_requires_esign: false,
      tpl_requires_notarization: true,
      esg_id: "esg-me-203",
      esg_tier: "TIER_2_SC_ENF",
      esg_body_clauses: [
        "Requires physical notarization or SC-accredited Electronic Notarization Facility (ENF) execution under SC A.M. No. 24-10-14-SC.",
      ],
      esg_certificate: null,
      esg_enf_accredited_providers: [...SC_ACCREDITED_ENF_PROVIDERS],
    },

    // =========================================================================
    // emp-006 (Jeric Bautista · Teammate in ou-northstar)
    // Strictly hidden from other employees on `/me`; seeded solely to back
    // live Cross-Employee BOLA Wall (`403_CROSS_EMPLOYEE_VAULT_DENIED`) tests.
    // =========================================================================
    {
      doc_id: "doc-me-301",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-006",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-TAX-BIR-2316",
      doc_tpl_version: "v2026.1",
      doc_title: "Teammate BIR Form 2316 Copy",
      doc_status: "VERIFIED",
      doc_retention_class: "TAX_BIR_5Y",
      doc_retention_until: "2031-12-31",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-006-bir-2316.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 910_000,
      doc_submitted_at_utc: "2026-10-02T03:00:00Z",
      doc_verified_by_name: "Marco Villanueva",
      doc_verified_at_utc: "2026-10-02T06:15:00Z",
      doc_sha256_preview: "sha256:7d90fe31…a10c",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
  ];
}

export function createInitialWorkspaceSelfServiceState(): WorkspaceSelfServiceState {
  return {
    documents: createInitialSelfServiceDocuments(),
  };
}
