/**
 * Typed synthetic Single-Source 201 Vault, Tier-1 RA 8792 E-Sign, Tier-2
 * SC A.M. No. 24-10-14-SC ENF, PEME Health SPI, and 4-Tier Retention fixtures
 * shared live between `/me` (Self-Service) and `/vault` (HR 201 Vault).
 *
 * Conventions:
 * - Mirrors Loombrace's Drizzle prefix naming standard:
 *   `doc_`, `tpl_`, `esg_`, `ent_`.
 * - Aligned directly with seeded employees (`emp-001`..`emp-011`) and
 *   `org_units` in `src/lib/fixtures/workspace-org.ts`.
 * - Gitleaks CI safe: uses RFC 2606 `.example` domains, RFC 5737 TEST-NET-2
 *   placeholder IPs (`198.51.100.24`), synthetic `r2://` keys, and low-entropy
 *   `sha256:xxxx…xxxx` digest previews.
 */

import { WORKSPACE_ORG_ID } from "@/lib/fixtures/workspace-org";

export type SelfDocumentStatus =
  | "PENDING"
  | "SUBMITTED"
  | "NEEDS_RESUBMISSION"
  | "WAIVED"
  | "VERIFIED"
  | "ARCHIVED_UNFULFILLED"
  | "DISPOSED";

export type WorkspaceRetentionClass =
  | "LABOR_DOLE_3Y"
  | "CIVIL_CONTRACT_4Y"
  | "TAX_BIR_5Y"
  | "SSS_CONTRIBUTION_20Y";

export type SelfEsignTier = "TIER_1_RA8792" | "TIER_2_SC_ENF";

export type VaultDocumentType =
  | "CONTRACT"
  | "GOV_ID"
  | "TAX_BIR"
  | "CLEARANCE"
  | "POLICY_ACK"
  | "HEALTH_PEME"
  | "NOTARIZED_ENF"
  | "GLOBAL_COMPLIANCE"
  | "PROBATION_EXTENSION"
  | "PERFORMANCE_REVIEW"
  | "CERTIFICATE_OF_EMPLOYMENT";

export const VAULT_DOCUMENT_TYPE_LABELS: Record<VaultDocumentType, string> = {
  CONTRACT: "Employment Contract",
  GOV_ID: "Government ID / Statutory Record",
  TAX_BIR: "BIR Tax Filing",
  CLEARANCE: "Clearance",
  POLICY_ACK: "Policy Acknowledgment",
  HEALTH_PEME: "HEALTH_PEME · SPI",
  NOTARIZED_ENF: "Tier-2 Notarized ENF",
  GLOBAL_COMPLIANCE: "Global Compliance",
  PROBATION_EXTENSION: "Probation Extension (Bilateral)",
  PERFORMANCE_REVIEW: "Performance Review (RA 8792)",
  CERTIFICATE_OF_EMPLOYMENT: "Certificate of Employment (COE)",
};

export type VaultAvScanStatus =
  | "CLEAN"
  | "PENDING"
  | "INFECTED"
  | "NOT_APPLICABLE";

export interface SelfRetentionMeta {
  readonly code: WorkspaceRetentionClass;
  readonly shortLabel: string;
  readonly fullLabel: string;
  readonly years: number;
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
    years: 3,
    statutoryCitation: "Labor Code Art. 306 / DOLE DO 238-23",
  },
  CIVIL_CONTRACT_4Y: {
    code: "CIVIL_CONTRACT_4Y",
    shortLabel: "4Y Civil",
    fullLabel: "4-Year Civil & Contract Retention",
    years: 4,
    statutoryCitation: "Civil Code Art. 1146 Injury & Contract Claims",
  },
  TAX_BIR_5Y: {
    code: "TAX_BIR_5Y",
    shortLabel: "5Y BIR",
    fullLabel: "5-Year BIR Tax Retention",
    years: 5,
    statutoryCitation: "BIR RR 5-2014 / NIRC Sec. 235",
  },
  SSS_CONTRIBUTION_20Y: {
    code: "SSS_CONTRIBUTION_20Y",
    shortLabel: "20Y SSS",
    fullLabel: "20-Year SSS Contribution Ledger",
    years: 20,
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
  readonly doc_type?: VaultDocumentType;
  readonly doc_is_health_spi?: boolean;
  readonly doc_av_scan_status?: VaultAvScanStatus;
  readonly doc_storage_object_key?: string | null;
  readonly doc_checklist_tpl_id?: string;
  readonly doc_status: SelfDocumentStatus;
  readonly doc_retention_class: WorkspaceRetentionClass;
  readonly doc_retention_until: string;
  readonly doc_waiver_days_remaining: number | null;
  readonly doc_waiver_window_days: number | null;
  readonly doc_waiver_due_at?: string | null;
  readonly doc_rejection_reason: string | null;
  readonly doc_legal_hold?: boolean;
  readonly doc_legal_hold_reason?: string | null;
  readonly doc_legal_hold_set_by_mem_id?: string | null;
  readonly doc_legal_hold_set_at_utc?: string | null;
  readonly doc_disposed_at_utc?: string | null;
  readonly doc_disposal_cert_id?: string | null;
  readonly doc_notary_commission_no?: string | null;
  readonly doc_edst_stamp_ref?: string | null;
  readonly doc_ren_video_ref?: string | null;
  readonly doc_enf_provider?: string | null;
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

function defaultVaultMeta(params: {
  readonly docId: string;
  readonly empId: string;
  readonly fileName: string | null;
  readonly docType: VaultDocumentType;
  readonly isHealthSpi?: boolean;
  readonly avStatus?: VaultAvScanStatus;
  readonly checklistTplId?: string;
  readonly waiverDueAt?: string | null;
  readonly legalHold?: boolean;
  readonly legalHoldReason?: string | null;
  readonly legalHoldSetBy?: string | null;
  readonly legalHoldSetAt?: string | null;
}): Pick<
  WorkspaceSelfDocument,
  | "doc_type"
  | "doc_is_health_spi"
  | "doc_av_scan_status"
  | "doc_storage_object_key"
  | "doc_checklist_tpl_id"
  | "doc_waiver_due_at"
  | "doc_legal_hold"
  | "doc_legal_hold_reason"
  | "doc_legal_hold_set_by_mem_id"
  | "doc_legal_hold_set_at_utc"
  | "doc_disposed_at_utc"
  | "doc_disposal_cert_id"
  | "doc_notary_commission_no"
  | "doc_edst_stamp_ref"
  | "doc_ren_video_ref"
  | "doc_enf_provider"
> {
  const hasFile = params.fileName !== null;
  return {
    doc_type: params.docType,
    doc_is_health_spi: params.isHealthSpi ?? false,
    doc_av_scan_status:
      params.avStatus ?? (hasFile ? "CLEAN" : "NOT_APPLICABLE"),
    doc_storage_object_key: hasFile
      ? `r2://${WORKSPACE_ORG_ID}/201/${params.empId}/${params.docId}/${params.fileName}`
      : null,
    doc_checklist_tpl_id: params.checklistTplId ?? "chk-ph-standard",
    doc_waiver_due_at: params.waiverDueAt ?? null,
    doc_legal_hold: params.legalHold ?? false,
    doc_legal_hold_reason: params.legalHoldReason ?? null,
    doc_legal_hold_set_by_mem_id: params.legalHoldSetBy ?? null,
    doc_legal_hold_set_at_utc: params.legalHoldSetAt ?? null,
    doc_disposed_at_utc: null,
    doc_disposal_cert_id: null,
    doc_notary_commission_no: null,
    doc_edst_stamp_ref: null,
    doc_ren_video_ref: null,
    doc_enf_provider: null,
  };
}

export function createInitialSelfServiceDocuments(): WorkspaceSelfDocument[] {
  return [
    // =========================================================================
    // emp-007 (Bea Navarro · EMPLOYEE · PROBATIONARY · ou-northstar)
    // Live-synced with `/me` and `/vault`
    // =========================================================================
    {
      doc_id: "doc-me-001",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-EMP-PROB-DAY1",
      doc_tpl_version: "v2026.1",
      doc_title: "Employment Agreement & Day-1 Probation Standards",
      ...defaultVaultMeta({
        docId: "doc-me-001",
        empId: "emp-007",
        fileName: "CW-007-day1-probation-standards.pdf",
        docType: "CONTRACT",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-002",
        empId: "emp-007",
        fileName: "CW-007-sss-e1-copy.pdf",
        docType: "GOV_ID",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-003",
        empId: "emp-007",
        fileName: "CW-007-bir-2316-scan.jpg",
        docType: "TAX_BIR",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-004",
        empId: "emp-007",
        fileName: null,
        docType: "CLEARANCE",
        waiverDueAt: "2026-12-21",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-005",
        empId: "emp-007",
        fileName: null,
        docType: "POLICY_ACK",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-006",
        empId: "emp-007",
        fileName: null,
        docType: "GOV_ID",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-007",
        empId: "emp-007",
        fileName: null,
        docType: "NOTARIZED_ENF",
      }),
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
    {
      doc_id: "doc-prob-ext-007",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-007",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-PROB-EXT-BILATERAL",
      doc_tpl_version: "v2026.1",
      doc_title: "Bilateral Probation Extension Agreement (Mariwasa Consent)",
      ...defaultVaultMeta({
        docId: "doc-prob-ext-007",
        empId: "emp-007",
        fileName: "CW-007-bilateral-probation-extension-signed.pdf",
        docType: "PROBATION_EXTENSION",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-12-10",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-007-bilateral-probation-extension-signed.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 412_800,
      doc_submitted_at_utc: "2026-12-10T05:20:00Z",
      doc_verified_by_name: "Camille Soriano (Employer Counter-Sign)",
      doc_verified_at_utc: "2026-12-10T06:05:00Z",
      doc_sha256_preview: "sha256:7f4c92a1…3d8e",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-prob-ext-007",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "1. Voluntary Bilateral Request (Mariwasa Manufacturing v. Leogardo): Employee and employer mutually agree to a limited 30-day probationary extension prior to the 180-day ceiling (2027-01-05) to complete coaching remediation against locked Day-1 standards.",
        "2. Immutable Day-1 Rubric Reference: Evaluates exclusively against CW-RUBRIC-2026.1 (sha256:c109a4e2…07b8) communicated on Day 1.",
      ],
      esg_certificate: {
        esg_id: "esg-prob-ext-007",
        esg_signer_usr_id: "usr-007",
        esg_signer_email: "bea.navarro@cebuwave.example",
        esg_typed_signature: "Bea Navarro",
        esg_signed_at: "2026-12-10T05:20:00Z",
        esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
        esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
        esg_tpl_code: "TPL-PROB-EXT-BILATERAL",
        esg_tpl_version: "v2026.1",
        esg_pdf_sha256_hash: "sha256:7f4c92a1…3d8e",
        esg_consent_recorded: true,
        esg_statutory_basis:
          "Mariwasa Manufacturing v. Leogardo & RA 8792 Bilateral Electronic Consent",
      },
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-001 (Elena Reyes · ORG_OWNER · REGULAR · ou-finance)
    // Finance & Executive OU — hidden from Scoped HRBP (`ou-ops`)
    // =========================================================================
    {
      doc_id: "doc-me-101",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-001",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-EXEC-APPT-2024",
      doc_tpl_version: "v2024.1",
      doc_title: "Executive Appointment & Governance Mandate",
      ...defaultVaultMeta({
        docId: "doc-me-101",
        empId: "emp-001",
        fileName: "CW-001-governance-mandate.pdf",
        docType: "CONTRACT",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-102",
        empId: "emp-001",
        fileName: null,
        docType: "POLICY_ACK",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-103",
        empId: "emp-001",
        fileName: null,
        docType: "NOTARIZED_ENF",
      }),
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
    {
      doc_id: "doc-hr-fin-peme",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-001",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-HEALTH-PEME",
      doc_tpl_version: "v2026.1",
      doc_title: "Annual Executive Health & PEME Fit-to-Work Certificate",
      ...defaultVaultMeta({
        docId: "doc-hr-fin-peme",
        empId: "emp-001",
        fileName: "CW-001-peme-certificate.pdf",
        docType: "HEALTH_PEME",
        isHealthSpi: true,
        avStatus: "CLEAN",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-10",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-001-peme-certificate.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 684_200,
      doc_submitted_at_utc: "2026-12-10T02:15:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:58a4d2c1…b903",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-002 (Camille Soriano · Global PEOPLE_ADMIN · DPO · ou-people)
    // Submitted own-record row for Anti-Self-Approval (`403_SELF_VERIFICATION_BLOCKED`)
    // =========================================================================
    {
      doc_id: "doc-hr-self-002",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-002",
      doc_ou_id: "ou-people",
      doc_tpl_code: "TPL-TAX-BIR-2316",
      doc_tpl_version: "v2026.1",
      doc_title: "BIR Form 2316 Annual Tax Filing Copy",
      ...defaultVaultMeta({
        docId: "doc-hr-self-002",
        empId: "emp-002",
        fileName: "CW-002-bir-2316-2026.pdf",
        docType: "TAX_BIR",
        avStatus: "CLEAN",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "TAX_BIR_5Y",
      doc_retention_until: "2031-12-31",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-002-bir-2316-2026.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 792_400,
      doc_submitted_at_utc: "2026-12-11T04:00:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:2d81e4f0…6c12",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-003 (Marco Villanueva · Scoped PEOPLE_ADMIN · Operations OU · ou-ops)
    // Submitted own-record row for Scoped HRBP Anti-Self-Approval verification
    // =========================================================================
    {
      doc_id: "doc-hr-self-003",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-003",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-CLR-NBI",
      doc_tpl_version: "v2026.1",
      doc_title: "NBI Clearance Annual Renewal Copy",
      ...defaultVaultMeta({
        docId: "doc-hr-self-003",
        empId: "emp-003",
        fileName: "CW-003-nbi-clearance-2026.pdf",
        docType: "CLEARANCE",
        avStatus: "CLEAN",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-11",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-003-nbi-clearance-2026.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 518_900,
      doc_submitted_at_utc: "2026-12-11T06:20:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:77b2a901…44e8",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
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
      ...defaultVaultMeta({
        docId: "doc-me-201",
        empId: "emp-004",
        fileName: "CW-004-regular-contract.pdf",
        docType: "CONTRACT",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-202",
        empId: "emp-004",
        fileName: null,
        docType: "POLICY_ACK",
      }),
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
      ...defaultVaultMeta({
        docId: "doc-me-203",
        empId: "emp-004",
        fileName: null,
        docType: "NOTARIZED_ENF",
      }),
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
    // emp-005 (Clarissa Dizon · Northstar OU) — AV Scan INFECTED Quarantine Row
    // =========================================================================
    {
      doc_id: "doc-hr-av-infected",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-005",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-GOV-PHILHEALTH-MDR",
      doc_tpl_version: "v2026.1",
      doc_title: "PhilHealth Member Data Record (Quarantined Upload)",
      ...defaultVaultMeta({
        docId: "doc-hr-av-infected",
        empId: "emp-005",
        fileName: "CW-005-mdr-archive.pdf",
        docType: "GOV_ID",
        avStatus: "INFECTED",
        checklistTplId: "chk-ph-bpo-night",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-11",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-005-mdr-archive.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 1_042_000,
      doc_submitted_at_utc: "2026-12-11T16:45:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:de91a014…f309",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-hr-osh-005",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-005",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-OSH-NIGHT-2026",
      doc_tpl_version: "v2026.1",
      doc_title: "DOLE OSH Night-Shift Safety & Health Policy Acknowledgment",
      ...defaultVaultMeta({
        docId: "doc-hr-osh-005",
        empId: "emp-005",
        fileName: "CW-005-osh-night-signed.pdf",
        docType: "POLICY_ACK",
        avStatus: "CLEAN",
        checklistTplId: "chk-ph-bpo-night",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-10-01",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-005-osh-night-signed.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 318_400,
      doc_submitted_at_utc: "2026-10-01T02:10:00Z",
      doc_verified_by_name: "RA 8792 Electronic Seal",
      doc_verified_at_utc: "2026-10-01T02:10:00Z",
      doc_sha256_preview: "sha256:9f20c318…b41a",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-hr-005",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "Confirms receipt of RA 11058 OSH Standards and DOLE DO 238-23 Night-Shift health and break protections.",
      ],
      esg_certificate: {
        esg_id: "esg-hr-005",
        esg_signer_usr_id: "usr-005",
        esg_signer_email: "clarissa.dizon@cebuwave.example",
        esg_typed_signature: "Clarissa Dizon",
        esg_signed_at: "2026-10-01T02:10:00Z",
        esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
        esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
        esg_tpl_code: "TPL-OSH-NIGHT-2026",
        esg_tpl_version: "v2026.1",
        esg_pdf_sha256_hash: "sha256:9f20c318…b41a",
        esg_consent_recorded: true,
        esg_statutory_basis:
          "RA 8792 Electronic Commerce Act & RA 11058 OSH Standards",
      },
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-006 (Jeric Bautista · Northstar OU) — BIR 2316 + PEME (AV PENDING)
    // =========================================================================
    {
      doc_id: "doc-me-301",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-006",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-TAX-BIR-2316",
      doc_tpl_version: "v2026.1",
      doc_title: "Teammate BIR Form 2316 Copy",
      ...defaultVaultMeta({
        docId: "doc-me-301",
        empId: "emp-006",
        fileName: "CW-006-bir-2316.pdf",
        docType: "TAX_BIR",
      }),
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
    {
      doc_id: "doc-hr-peme-pending",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-006",
      doc_ou_id: "ou-northstar",
      doc_tpl_code: "TPL-HEALTH-PEME-NIGHT",
      doc_tpl_version: "v2026.1",
      doc_title: "Night-Shift PEME Medical Fitness Clearance (AV Scan Pending)",
      ...defaultVaultMeta({
        docId: "doc-hr-peme-pending",
        empId: "emp-006",
        fileName: "CW-006-peme-night-clearance.pdf",
        docType: "HEALTH_PEME",
        isHealthSpi: true,
        avStatus: "PENDING",
        checklistTplId: "chk-ph-bpo-night",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-12-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-006-peme-night-clearance.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 734_500,
      doc_submitted_at_utc: "2026-12-12T01:40:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:4b12f9c0…882d",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-008 (Ramon Alcaraz · Operations OU) — PEME Health SPI (AV CLEAN)
    // =========================================================================
    {
      doc_id: "doc-hr-peme-ops",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-008",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-HEALTH-PEME",
      doc_tpl_version: "v2026.1",
      doc_title: "Pre-Employment Medical Examination (PEME) Fit-to-Work Certificate",
      ...defaultVaultMeta({
        docId: "doc-hr-peme-ops",
        empId: "emp-008",
        fileName: "CW-008-peme-fit-to-work.pdf",
        docType: "HEALTH_PEME",
        isHealthSpi: true,
        avStatus: "CLEAN",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "LABOR_DOLE_3Y",
      doc_retention_until: "2029-06-12",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-008-peme-fit-to-work.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 612_800,
      doc_submitted_at_utc: "2026-12-09T07:15:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:88c3b102…5e71",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-009 (Liza Evangelista · Operations OU) — Global Remote Compliance Row
    // =========================================================================
    {
      doc_id: "doc-hr-global-009",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-009",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-GLB-TAX-W8BEN",
      doc_tpl_version: "v2026.1",
      doc_title: "Global Remote Tax Residency Declaration (W-8BEN Equivalent)",
      ...defaultVaultMeta({
        docId: "doc-hr-global-009",
        empId: "emp-009",
        fileName: "CW-009-global-tax-residency.pdf",
        docType: "GLOBAL_COMPLIANCE",
        avStatus: "CLEAN",
        checklistTplId: "chk-global-remote",
      }),
      doc_status: "SUBMITTED",
      doc_retention_class: "TAX_BIR_5Y",
      doc_retention_until: "2031-12-31",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-009-global-tax-residency.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 496_200,
      doc_submitted_at_utc: "2026-12-10T09:30:00Z",
      doc_verified_by_name: null,
      doc_verified_at_utc: null,
      doc_sha256_preview: "sha256:3c94a110…d207",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-010 (Lourdes Pascual · SEPARATED 2022-05-15 · Operations OU)
    // Mixed Expired (CIVIL_CONTRACT_4Y eligible + CIVIL_CONTRACT_4Y Legal Hold)
    // vs. Retained (TAX_BIR_5Y, SSS_CONTRIBUTION_20Y)
    // =========================================================================
    {
      doc_id: "doc-ret-010-civil-eligible",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-010",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-EMP-REG-CONTRACT",
      doc_tpl_version: "v2020.1",
      doc_title: "Employment Contract & Job Offer (Separated 2022-05-15)",
      ...defaultVaultMeta({
        docId: "doc-ret-010-civil-eligible",
        empId: "emp-010",
        fileName: "CW-010-employment-contract.pdf",
        docType: "CONTRACT",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2026-05-15",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-010-employment-contract.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 985_400,
      doc_submitted_at_utc: "2020-03-01T01:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2020-03-01T04:00:00Z",
      doc_sha256_preview: "sha256:61d2e884…31a9",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-ret-010-civil-hold",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-010",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-SEP-QUITCLAIM",
      doc_tpl_version: "v2022.1",
      doc_title: "Final Clearance & Separation Quitclaim (Legal Hold Active)",
      ...defaultVaultMeta({
        docId: "doc-ret-010-civil-hold",
        empId: "emp-010",
        fileName: "CW-010-separation-quitclaim.pdf",
        docType: "CONTRACT",
        avStatus: "CLEAN",
        legalHold: true,
        legalHoldReason:
          "Preserved under NLRC RAB-VII Docket Ref 2025-CEB-014 pending final resolution.",
        legalHoldSetBy: "mem-002",
        legalHoldSetAt: "2026-04-20T08:00:00Z",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2026-05-15",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-010-separation-quitclaim.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 642_100,
      doc_submitted_at_utc: "2022-05-15T05:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2022-05-15T06:30:00Z",
      doc_sha256_preview: "sha256:94b0c72e…80f1",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-ret-010-bir",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-010",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-TAX-BIR-2316",
      doc_tpl_version: "v2022.1",
      doc_title: "Final BIR Form 2316 Certificate of Compensation Payment",
      ...defaultVaultMeta({
        docId: "doc-ret-010-bir",
        empId: "emp-010",
        fileName: "CW-010-bir-2316-final.pdf",
        docType: "TAX_BIR",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "TAX_BIR_5Y",
      doc_retention_until: "2027-12-31",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-010-bir-2316-final.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 512_800,
      doc_submitted_at_utc: "2022-05-20T02:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2022-05-20T03:15:00Z",
      doc_sha256_preview: "sha256:50e3d911…2c6b",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },
    {
      doc_id: "doc-ret-010-sss",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-010",
      doc_ou_id: "ou-ops",
      doc_tpl_code: "TPL-GOV-SSS-E1",
      doc_tpl_version: "v2020.1",
      doc_title: "SSS Contribution Remittance & E-1 Archive (20Y Statutory)",
      ...defaultVaultMeta({
        docId: "doc-ret-010-sss",
        empId: "emp-010",
        fileName: "CW-010-sss-contribution-ledger.pdf",
        docType: "GOV_ID",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "SSS_CONTRIBUTION_20Y",
      doc_retention_until: "2042-05-15",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-010-sss-contribution-ledger.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 728_400,
      doc_submitted_at_utc: "2022-05-20T02:30:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2022-05-20T03:30:00Z",
      doc_sha256_preview: "sha256:a417c208…9e14",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-011 (Gabriel Lim · SEPARATED 2022-04-01 · Finance & Executive OU)
    // Strictly hidden from Scoped HRBP (`ou-ops`)
    // =========================================================================
    {
      doc_id: "doc-ret-011-fin-civil",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-011",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-EMP-REG-CONTRACT",
      doc_tpl_version: "v2020.1",
      doc_title: "Treasury Analyst Employment Agreement (Finance OU · Separated)",
      ...defaultVaultMeta({
        docId: "doc-ret-011-fin-civil",
        empId: "emp-011",
        fileName: "CW-011-treasury-contract.pdf",
        docType: "CONTRACT",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2026-04-01",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-011-treasury-contract.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 894_000,
      doc_submitted_at_utc: "2020-02-10T01:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2020-02-10T03:15:00Z",
      doc_sha256_preview: "sha256:e204b19a…7c43",
      tpl_requires_esign: false,
      tpl_requires_notarization: false,
      esg_id: null,
      esg_tier: null,
      esg_body_clauses: [],
      esg_certificate: null,
      esg_enf_accredited_providers: [],
    },

    // =========================================================================
    // emp-012 (Hannah Ocampo · PROBATIONARY · Finance & Executive OU)
    // Strictly hidden from Scoped HRBP (`ou-ops`)
    // =========================================================================
    {
      doc_id: "doc-fin-prob-012",
      doc_org_id: WORKSPACE_ORG_ID,
      doc_emp_id: "emp-012",
      doc_ou_id: "ou-finance",
      doc_tpl_code: "TPL-EMP-PROB-DAY1",
      doc_tpl_version: "v2026.1",
      doc_title: "Finance Probationary Agreement & Day-1 Standards",
      ...defaultVaultMeta({
        docId: "doc-fin-prob-012",
        empId: "emp-012",
        fileName: "CW-012-day1-probation-standards.pdf",
        docType: "CONTRACT",
        avStatus: "CLEAN",
      }),
      doc_status: "VERIFIED",
      doc_retention_class: "CIVIL_CONTRACT_4Y",
      doc_retention_until: "2030-07-25",
      doc_waiver_days_remaining: null,
      doc_waiver_window_days: null,
      doc_rejection_reason: null,
      doc_file_name: "CW-012-day1-probation-standards.pdf",
      doc_mime_type: "application/pdf",
      doc_file_bytes: 1_104_200,
      doc_submitted_at_utc: "2026-07-25T01:00:00Z",
      doc_verified_by_name: "Camille Soriano",
      doc_verified_at_utc: "2026-07-25T02:30:00Z",
      doc_sha256_preview: "sha256:9b34f712…e20c",
      tpl_requires_esign: true,
      tpl_requires_notarization: false,
      esg_id: "esg-ppl-003",
      esg_tier: "TIER_1_RA8792",
      esg_body_clauses: [
        "Confirms probationary engagement under Philippine Labor Code Art. 296 with Finance & Executive regularization criteria communicated and sealed on Day 1.",
      ],
      esg_certificate: {
        esg_id: "esg-ppl-003",
        esg_signer_usr_id: "usr-012",
        esg_signer_email: "hannah.ocampo@cebuwave.example",
        esg_typed_signature: "Hannah Ocampo",
        esg_signed_at: "2026-07-25T01:00:00Z",
        esg_signer_ip_address: SYNTHETIC_CLIENT_IP_PLACEHOLDER,
        esg_signer_user_agent: SYNTHETIC_USER_AGENT_SUMMARY,
        esg_tpl_code: "TPL-EMP-PROB-DAY1",
        esg_tpl_version: "v2026.1",
        esg_pdf_sha256_hash: "sha256:9b34f712…e20c",
        esg_consent_recorded: true,
        esg_statutory_basis:
          "RA 8792 Electronic Commerce Act & Labor Code Art. 296",
      },
      esg_enf_accredited_providers: [],
    },
  ];
}

export function createInitialWorkspaceSelfServiceState(): WorkspaceSelfServiceState {
  return {
    documents: createInitialSelfServiceDocuments(),
  };
}
