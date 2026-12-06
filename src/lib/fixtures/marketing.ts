/**
 * Typed Sprint 0 static fixtures for the Loombrace public marketing experience.
 * All personas, company references, and identifiers are synthetic (zero real PII).
 * All pricing and feature visibility models rely on structured entitlement keys
 * and region configs rather than hardcoded plan-name checks.
 */

export type PresenceStatus = "working" | "on_break" | "overbreak";

export type WorkflowStageId =
  | "preboard-upload"
  | "hr-201-verify"
  | "auto-it-ticket"
  | "shift-live-presence";

export type RetentionTierCode = "3y" | "4y" | "5y" | "20y";

export interface PreboardDocumentItem {
  readonly id: string;
  readonly label: string;
  readonly category: "identity" | "statutory" | "clearance" | "medical_isolated" | "esign";
  readonly maskedRef: string;
  readonly statusLabel: string;
  readonly policyNote: string;
  readonly isolatedVault?: boolean;
}

export interface VerificationAuditItem {
  readonly id: string;
  readonly label: string;
  readonly retentionTier: RetentionTierCode;
  readonly retentionSummary: string;
  readonly executionTrack: "ra_8792_esign" | "sc_enf_handoff" | "peme_isolated" | "statutory_record";
  readonly executionBadge: string;
  readonly statusLabel: string;
}

export interface ItProvisioningTask {
  readonly id: string;
  readonly taskLabel: string;
  readonly assetTag: string;
  readonly ownerGroup: string;
  readonly statusLabel: string;
  readonly slaTarget: string;
}

export interface LivePresenceRecord {
  readonly id: string;
  readonly employeeCode: string;
  readonly name: string;
  readonly roleTitle: string;
  readonly pod: string;
  readonly shiftWindow: string;
  readonly status: PresenceStatus;
  readonly elapsedLabel: string;
  readonly policyNote: string;
  readonly alertCode?: string;
}

export interface WorkflowStageSummary {
  readonly id: WorkflowStageId;
  readonly stepNumber: number;
  readonly shortLabel: string;
  readonly title: string;
  readonly elapsedWindow: string;
  readonly ownerRole: string;
  readonly summary: string;
  readonly announcementText: string;
  readonly auditEvent: string;
}

export interface WorkflowWalkthroughFixture {
  readonly tenantLabel: string;
  readonly waveLabel: string;
  readonly candidate: {
    readonly name: string;
    readonly employeeCode: string;
    readonly email: string;
    readonly roleTitle: string;
    readonly siteLabel: string;
    readonly startDate: string;
  };
  readonly stages: readonly WorkflowStageSummary[];
  readonly preboardDocuments: readonly PreboardDocumentItem[];
  readonly hrVerifier: {
    readonly name: string;
    readonly title: string;
    readonly dossierId: string;
    readonly legalHoldDefault: boolean;
  };
  readonly verificationChecks: readonly VerificationAuditItem[];
  readonly itTicket: {
    readonly ticketId: string;
    readonly triggerEvent: string;
    readonly assigneeName: string;
    readonly assigneeRole: string;
    readonly slaBadge: string;
    readonly tasks: readonly ItProvisioningTask[];
  };
  readonly liveShift: {
    readonly shiftName: string;
    readonly windowLabel: string;
    readonly breakAllowanceSummary: string;
    readonly records: readonly LivePresenceRecord[];
  };
}

export const WORKFLOW_WALKTHROUGH: WorkflowWalkthroughFixture = {
  tenantLabel: "Northstar Support Ops (Mock PH BPO)",
  waveLabel: "Wave 14 · Ortigas & BGC Hybrid Pod",
  candidate: {
    name: "Camille Reyes",
    employeeCode: "EMP-2026-0412",
    email: "c.reyes@northstar-bpo.example",
    roleTitle: "Tier-2 Customer Support Specialist",
    siteLabel: "Ortigas Center · Night Shift Hybrid",
    startDate: "Mon, Jan 12 · 22:00 PHT",
  },
  stages: [
    {
      id: "preboard-upload",
      stepNumber: 1,
      shortLabel: "Pre-Board Upload",
      title: "Candidate submits 201 packet via guided portal",
      elapsedWindow: "00–15s",
      ownerRole: "Candidate + Automated Intake",
      summary:
        "Zero email attachments or messy shared folders. Statutory forms, clearances, RA 8792 offers, and clinic-sealed PEME results route into typed buckets automatically.",
      announcementText:
        "Stage 1 of 4: Pre-Board Upload. Inspect candidate packet with automatic PEME health-vault isolation.",
      auditEvent: "evt.preboard.packet_received · SHA-256 checksum recorded",
    },
    {
      id: "hr-201-verify",
      stepNumber: 2,
      shortLabel: "HR 201 Verify",
      title: "HR audits 201 completeness with retention & ENF rules",
      elapsedWindow: "15–30s",
      ownerRole: "HR Operations Lead",
      summary:
        "Verify statutory completeness in one checklist. Every artifact inherits its 3y/4y/5y/20y retention clock, Legal Hold switch, PEME isolation lock, and RA 8792 vs. ENF routing.",
      announcementText:
        "Stage 2 of 4: HR 201 Verify. Reviewing 4-tier retention tags, PEME isolation, and ENF handoff boundary.",
      auditEvent: "evt.hr201.dossier_verified · 4-tier retention clocks armed",
    },
    {
      id: "auto-it-ticket",
      stepNumber: 3,
      shortLabel: "Auto IT Ticket",
      title: "Verified 201 auto-dispatches IT provisioning & shift sync",
      elapsedWindow: "30–45s",
      ownerRole: "IT Workplace Engineering",
      summary:
        "No spreadsheet copy-paste or missed Day-1 logins. Marking the 201 dossier ready opens a structured IT ticket with laptop specs, YubiKey/MFA, SSO policy bindings, and shift roster sync.",
      announcementText:
        "Stage 3 of 4: Auto IT Ticket. Reviewing auto-created provisioning ticket IT-2026-0891.",
      auditEvent: "evt.it.ticket_dispatched · IT-2026-0891 linked to EMP-2026-0412",
    },
    {
      id: "shift-live-presence",
      stepNumber: 4,
      shortLabel: "Shift & Break Presence",
      title: "Day-1 shift goes live with semantic break governance",
      elapsedWindow: "45–60s",
      ownerRole: "Operations Team Lead",
      summary:
        "Every agent clocks in onto a single DOLE DO 238-23 ready board showing Working, On Break, and Overbreak states with real-time policy thresholds and immutable exception logs.",
      announcementText:
        "Stage 4 of 4: Shift and Live Break Presence. Inspect Working, On Break, and Overbreak floor telemetry.",
      auditEvent: "evt.presence.overbreak_logged · Supervisor notified (+4m 45s)",
    },
  ],
  preboardDocuments: [
    {
      id: "doc-gov-id",
      label: "Government ID Verification (PhilSys / UMID)",
      category: "identity",
      maskedRef: "ID-MASK-0148",
      statusLabel: "Format Validated",
      policyNote: "5-Year 201 retention · Masked preview in standard views",
    },
    {
      id: "doc-statutory",
      label: "Statutory Numbers Sheet (SSS / PhilHealth / Pag-IBIG / TIN)",
      category: "statutory",
      maskedRef: "STAT-MASK-2026-14",
      statusLabel: "Ready for HR Audit",
      policyNote: "4-Year BIR & statutory remittance verification",
    },
    {
      id: "doc-nbi",
      label: "NBI Clearance Certificate",
      category: "clearance",
      maskedRef: "NBI-MOCK-8821",
      statusLabel: "Valid thru Oct 2026",
      policyNote: "5-Year pre-employment dossier record",
    },
    {
      id: "doc-peme",
      label: "Pre-Employment Medical Exam (PEME)",
      category: "medical_isolated",
      maskedRef: "MED-VAULT-0412",
      statusLabel: "Cleared by Clinic (Raw Files Sealed)",
      policyNote:
        "RA 10173 sensitive health isolation · HR sees Fit-to-Work attestation only; clinical scans restricted to Medical Officer role",
      isolatedVault: true,
    },
    {
      id: "doc-offer",
      label: "Employment Offer & RA 10173 Privacy Notice",
      category: "esign",
      maskedRef: "ESIGN-SHA256-9F2A",
      statusLabel: "Signed via RA 8792",
      policyNote: "Tamper-evident electronic execution timestamp & IP/hash log",
    },
  ],
  hrVerifier: {
    name: "Marisol Tan, RPsy",
    title: "HR Operations Lead · Capability: hr.dossier.verify",
    dossierId: "EMP-2026-0412",
    legalHoldDefault: false,
  },
  verificationChecks: [
    {
      id: "chk-timekeeping",
      label: "Shift Schedule & Rest-Day Consent",
      retentionTier: "3y",
      retentionSummary: "3-Year Payroll & Timekeeping",
      executionTrack: "ra_8792_esign",
      executionBadge: "RA 8792 E-Sign",
      statusLabel: "Verified",
    },
    {
      id: "chk-tax",
      label: "BIR Form 2316 / Statutory Enrollment",
      retentionTier: "4y",
      retentionSummary: "4-Year Tax & Remittance",
      executionTrack: "statutory_record",
      executionBadge: "Statutory Ledger",
      statusLabel: "Verified",
    },
    {
      id: "chk-contract",
      label: "Probationary Employment Contract & NDA",
      retentionTier: "5y",
      retentionSummary: "5-Year Contract & 201",
      executionTrack: "ra_8792_esign",
      executionBadge: "RA 8792 E-Sign",
      statusLabel: "Verified",
    },
    {
      id: "chk-enf",
      label: "Notarized Equipment Bond / Special Undertaking",
      retentionTier: "5y",
      retentionSummary: "5-Year Contract & 201",
      executionTrack: "sc_enf_handoff",
      executionBadge: "SC A.M. No. 24-10-14-SC ENF Handoff",
      statusLabel: "Routed to ENF Packet",
    },
    {
      id: "chk-osh",
      label: "PEME Fit-to-Work Certificate & OSH Health Index",
      retentionTier: "20y",
      retentionSummary: "20-Year OSH & Medical",
      executionTrack: "peme_isolated",
      executionBadge: "RA 10173 Sealed Vault",
      statusLabel: "Clinic Attested · HR Masked",
    },
  ],
  itTicket: {
    ticketId: "IT-2026-0891",
    triggerEvent: "Auto-triggered when HR verified dossier EMP-2026-0412",
    assigneeName: "Paolo Mendoza",
    assigneeRole: "IT Workplace Engineering",
    slaBadge: "Day-1 Ready · 18h ahead of shift",
    tasks: [
      {
        id: "it-laptop",
        taskLabel: "Provision encrypted work laptop (16GB RAM, MDM enrolled)",
        assetTag: "NB-PH-0412",
        ownerGroup: "Endpoint Desk",
        statusLabel: "Staged for Pickup",
        slaTarget: "T-24h",
      },
      {
        id: "it-mfa",
        taskLabel: "Assign noise-cancelling headset & FIDO2 hardware key",
        assetTag: "ACC-PH-0921",
        ownerGroup: "Endpoint Desk",
        statusLabel: "Assigned",
        slaTarget: "T-24h",
      },
      {
        id: "it-sso",
        taskLabel: "Create SSO identity & bind Tier-2 Support capability group",
        assetTag: "SSO-WAVE14-0412",
        ownerGroup: "IAM Automation",
        statusLabel: "Provisioned",
        slaTarget: "T-12h",
      },
      {
        id: "it-roster",
        taskLabel: "Bind Night Shift schedule & break policy (22:00–07:00 PHT)",
        assetTag: "SHIFT-ORT-N14",
        ownerGroup: "WFM Sync",
        statusLabel: "Synced",
        slaTarget: "T-4h",
      },
    ],
  },
  liveShift: {
    shiftName: "Night Shift · Ortigas & BGC Support Pod",
    windowLabel: "22:00–07:00 PHT · Live Presence Board",
    breakAllowanceSummary: "2 × 15m Paid Breaks + 60m Unpaid Meal · Auto Overbreak Alert > 15m",
    records: [
      {
        id: "emp-0412",
        employeeCode: "EMP-2026-0412",
        name: "Camille Reyes",
        roleTitle: "Tier-2 Support · Wave 14 (Day 1)",
        pod: "Ortigas Pod A",
        shiftWindow: "22:00–07:00 PHT",
        status: "working",
        elapsedLabel: "03h 18m active",
        policyNote: "Break 1 completed (14m 10s) · Next break available 03:00 PHT",
      },
      {
        id: "emp-0389",
        employeeCode: "EMP-2025-0389",
        name: "Jeric Villanueva",
        roleTitle: "Senior Support Specialist",
        pod: "Ortigas Pod A",
        shiftWindow: "22:00–07:00 PHT",
        status: "working",
        elapsedLabel: "03h 18m active",
        policyNote: "Zero break exceptions this cut-off",
      },
      {
        id: "emp-0404",
        employeeCode: "EMP-2026-0404",
        name: "Tricia Aquino",
        roleTitle: "Billing Escalations Analyst",
        pod: "BGC Pod B",
        shiftWindow: "22:00–07:00 PHT",
        status: "on_break",
        elapsedLabel: "11m 20s / 15m 00s",
        policyNote: "15m Paid Coffee Break · 3m 40s remaining",
      },
      {
        id: "emp-0371",
        employeeCode: "EMP-2025-0371",
        name: "Rafael Domingo",
        roleTitle: "Technical Support Agent",
        pod: "BGC Pod B",
        shiftWindow: "22:00–07:00 PHT",
        status: "overbreak",
        elapsedLabel: "19m 45s (+4m 45s over)",
        policyNote: "Exceeded 15m Paid Coffee Break · Supervisor alert & audit note created",
        alertCode: "BRK-EXC-019",
      },
      {
        id: "emp-0395",
        employeeCode: "EMP-2025-0395",
        name: "Bianca Lim",
        roleTitle: "QA Floor Coach",
        pod: "Ortigas Pod A",
        shiftWindow: "22:00–07:00 PHT",
        status: "working",
        elapsedLabel: "03h 18m active",
        policyNote: "Meal break completed (58m 05s)",
      },
    ],
  },
};

/* ============================================================================
 * Structured Entitlements & Dual-Region Pricing Catalog
 * Strictly data-driven (zero hardcoded plan-name checks in UI components).
 * ========================================================================== */

export type PricingRegionId = "ph" | "global";
export type BillingCadence = "monthly" | "annual";

export type EntitlementKey =
  | "preboard_201_vault"
  | "peme_health_isolation"
  | "retention_4tier_legal_hold"
  | "esign_ra8792_enf_handoff"
  | "auto_it_provisioning"
  | "shift_live_break_presence"
  | "dole_do238_audit_exports"
  | "dbnms_asir_incident_ready"
  | "dedicated_dpo_migration";

export interface EntitlementDefinition {
  readonly key: EntitlementKey;
  readonly label: string;
  readonly detail: string;
}

export const ENTITLEMENT_CATALOG: Record<EntitlementKey, EntitlementDefinition> = {
  preboard_201_vault: {
    key: "preboard_201_vault",
    label: "Pre-Boarding Portal & Digital 201 Vault",
    detail: "Candidate upload checklists, masked statutory fields, and HR verification sign-off.",
  },
  peme_health_isolation: {
    key: "peme_health_isolation",
    label: "RA 10173 PEME Medical Isolation",
    detail: "Clinic-to-Medical-Officer vaulting separated from standard HR 201 permissions.",
  },
  retention_4tier_legal_hold: {
    key: "retention_4tier_legal_hold",
    label: "4-Tier Retention (3y/4y/5y/20y) + Legal Hold",
    detail: "Automated statutory clocks with instant immutable hold overrides.",
  },
  esign_ra8792_enf_handoff: {
    key: "esign_ra8792_enf_handoff",
    label: "RA 8792 E-Sign + SC ENF Handoff Packets",
    detail: "Routine HR e-signatures separated cleanly from notarized ENF handoff documents.",
  },
  auto_it_provisioning: {
    key: "auto_it_provisioning",
    label: "Automated IT Provisioning Tickets",
    detail: "Zero-spreadsheet ticket creation with asset, MFA, and SSO checklists.",
  },
  shift_live_break_presence: {
    key: "shift_live_break_presence",
    label: "Shift Roster & Live Break Presence",
    detail: "Real-time Working, On Break, and Overbreak telemetry with supervisor alerts.",
  },
  dole_do238_audit_exports: {
    key: "dole_do238_audit_exports",
    label: "DOLE DO 238-23 Inspection Exports",
    detail: "Structured timekeeping, break compliance, and 201 audit packs.",
  },
  dbnms_asir_incident_ready: {
    key: "dbnms_asir_incident_ready",
    label: "NPC DBNMS & ASIR Incident Readiness",
    detail: "72-hour breach tracking dossier and annual incident summary ledger.",
  },
  dedicated_dpo_migration: {
    key: "dedicated_dpo_migration",
    label: "Guided Multi-Site Rollout & DPO Review",
    detail: "Assisted 201 data mapping, shift rule migration, and compliance architecture review.",
  },
};

export interface PricingRegionConfig {
  readonly id: PricingRegionId;
  readonly label: string;
  readonly shortLabel: string;
  readonly currencyCode: "PHP" | "USD";
  readonly currencySymbol: "₱" | "$";
  readonly processorName: string;
  readonly processorSummary: string;
  readonly setupFeeSummary: string;
  readonly taxHandlingNote: string;
  readonly minSeats: number;
  readonly annualDiscountPercent: number;
  readonly standardMonthlyPerSeat: number;
  readonly introductoryRate?: {
    readonly label: string;
    readonly durationLabel: string;
    readonly monthlyPerSeat: number;
    readonly footnote: string;
  };
}

export type EvaluationDoorPricingModel =
  | "zero_cost_sandbox"
  | "regional_per_seat"
  | "assisted_rollout";

export interface EvaluationDoorConfig {
  readonly id: string;
  readonly badgeLabel: string;
  readonly title: string;
  readonly tagline: string;
  readonly pricingModel: EvaluationDoorPricingModel;
  readonly emphasized: boolean;
  readonly trialWindowLabel: string;
  readonly ctaLabel: string;
  readonly ctaHref: string;
  readonly limitsSummary: string;
  readonly includedEntitlements: readonly EntitlementKey[];
}

export interface PricingCatalogFixture {
  readonly seatPresets: readonly number[];
  readonly maxEstimatorSeats: number;
  readonly regions: Record<PricingRegionId, PricingRegionConfig>;
  readonly doors: readonly EvaluationDoorConfig[];
}

export const PRICING_CATALOG: PricingCatalogFixture = {
  seatPresets: [10, 25, 50, 100],
  maxEstimatorSeats: 500,
  regions: {
    ph: {
      id: "ph",
      label: "Philippines (PHP)",
      shortLabel: "Philippines · PHP",
      currencyCode: "PHP",
      currencySymbol: "₱",
      processorName: "HitPay",
      processorSummary: "GCash, Maya, QRPh / InstaPay, local cards & bank transfer via HitPay",
      setupFeeSummary: "₱0 setup & ₱0 admin tax via HitPay",
      taxHandlingNote: "Zero setup fees and zero hidden admin surcharges on local HitPay billing.",
      minSeats: 10,
      annualDiscountPercent: 20,
      standardMonthlyPerSeat: 149,
      introductoryRate: {
        label: "12-Month Founding Partner Rate",
        durationLabel: "Locked for your first 12 months",
        monthlyPerSeat: 99,
        footnote: "Standard rate ₱149/emp/mo after 12 months · 10-employee minimum",
      },
    },
    global: {
      id: "global",
      label: "Global (USD)",
      shortLabel: "Global · USD",
      currencyCode: "USD",
      currencySymbol: "$",
      processorName: "Paddle MoR",
      processorSummary: "Global cards, Apple Pay, wire & automated tax invoicing via Paddle MoR",
      setupFeeSummary: "$0 setup fee · Paddle Merchant of Record",
      taxHandlingNote: "Paddle handles VAT, GST, and international sales tax remittance automatically.",
      minSeats: 10,
      annualDiscountPercent: 20,
      standardMonthlyPerSeat: 4,
    },
  },
  doors: [
    {
      id: "door-sandbox",
      badgeLabel: "Door 1 · Zero-Friction Eval",
      title: "Live Interactive Sandbox",
      tagline: "Inspect realistic PH SME & BPO workflows before creating an account.",
      pricingModel: "zero_cost_sandbox",
      emphasized: false,
      trialWindowLabel: "Instant access · Synthetic dataset only",
      ctaLabel: "Try Live Demo",
      ctaHref: "/sandbox",
      limitsSummary: "Pre-loaded Wave 14 cohort · Zero real PII · Reset anytime",
      includedEntitlements: [
        "preboard_201_vault",
        "peme_health_isolation",
        "auto_it_provisioning",
        "shift_live_break_presence",
      ],
    },
    {
      id: "door-trial",
      badgeLabel: "Door 2 · Most Teams Start Here",
      title: "Start 7+7 Free Trial",
      tagline:
        "7 days instant workspace access, plus 7 bonus days once your 201 checklist and first shift template are live.",
      pricingModel: "regional_per_seat",
      emphasized: true,
      trialWindowLabel: "14 total trial days · No credit card required to start",
      ctaLabel: "Start 7+7 Free Trial",
      ctaHref: "/sandbox#trial",
      limitsSummary: "10-employee minimum · All core compliance capabilities included per seat",
      includedEntitlements: [
        "preboard_201_vault",
        "peme_health_isolation",
        "retention_4tier_legal_hold",
        "esign_ra8792_enf_handoff",
        "auto_it_provisioning",
        "shift_live_break_presence",
        "dole_do238_audit_exports",
        "dbnms_asir_incident_ready",
      ],
    },
    {
      id: "door-assisted",
      badgeLabel: "Door 3 · Multi-Site & DPO Review",
      title: "Guided Rollout & Audit Prep",
      tagline:
        "Hands-on onboarding for 100+ seat BPO operations, legacy spreadsheet cleanup, and Data Privacy Officer review.",
      pricingModel: "assisted_rollout",
      emphasized: false,
      trialWindowLabel: "Includes DPO security packet & retention blueprint",
      ctaLabel: "Open Rollout Checklist",
      ctaHref: "/sandbox#guided",
      limitsSummary: "Same transparent per-seat pricing · Guided cut-over schedule",
      includedEntitlements: [
        "retention_4tier_legal_hold",
        "esign_ra8792_enf_handoff",
        "dole_do238_audit_exports",
        "dbnms_asir_incident_ready",
        "dedicated_dpo_migration",
      ],
    },
  ],
};

/* ============================================================================
 * Compliance Trust Grid & 4-Tier Retention Schedule
 * ========================================================================== */

export type ComplianceIconKey =
  | "clipboard_check"
  | "archive_lock"
  | "file_signature"
  | "heart_shield"
  | "shield_check"
  | "accessibility";

export interface CompliancePillar {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly summary: string;
  readonly operationalProof: string;
  readonly icon: ComplianceIconKey;
}

export const COMPLIANCE_PILLARS: readonly CompliancePillar[] = [
  {
    id: "dole-do-238",
    code: "DOLE DO 238-23",
    title: "Labor Inspection & Timekeeping Readiness",
    summary:
      "Structured shift schedules, paid/unpaid break telemetry, rest-day logs, and employee 201 dossiers formatted for clean inspection export.",
    operationalProof: "One-click structured audit bundle · Immutable timestamped break ledger",
    icon: "clipboard_check",
  },
  {
    id: "retention-4tier",
    code: "3y / 4y / 5y / 20y + Legal Hold",
    title: "4-Tier Statutory Record Retention",
    summary:
      "Automated retention clocks enforce 3-year payroll/timekeeping, 4-year BIR tax, 5-year contract/201, and 20-year OSH/medical schedules.",
    operationalProof: "Instant Legal Hold lock pauses purge timers during NLRC or DOLE proceedings",
    icon: "archive_lock",
  },
  {
    id: "esign-vs-enf",
    code: "RA 8792 vs. SC A.M. No. 24-10-14-SC",
    title: "Honest E-Sign vs. ENF Notarization Boundary",
    summary:
      "Routine offers, policies, and acknowledgments execute with tamper-evident RA 8792 audit trails. Instruments requiring notarization route cleanly to SC Electronic Notarization Facility (ENF) handoff packets.",
    operationalProof: "Explicit document-class routing · Never conflates e-sign with notarization",
    icon: "file_signature",
  },
  {
    id: "ra-10173-peme",
    code: "RA 10173 · PEME & DBNMS/ASIR",
    title: "Sensitive Health Isolation & NPC Readiness",
    summary:
      "Pre-Employment Medical Exam (PEME) files sit in an isolated medical vault inaccessible to standard HR views, paired with NPC 72-hour DBNMS and annual ASIR incident tracking workflows.",
    operationalProof: "HR sees Fit-to-Work status only · Clinical scans scoped to Medical Officer capability",
    icon: "heart_shield",
  },
  {
    id: "owasp-asvs",
    code: "OWASP ASVS 5.0 Level 2",
    title: "Decoupled Authorization & Multi-Tenant Defense",
    summary:
      "Fine-grained capability checks decoupled from identity, strict XSS/CSP/header discipline, and defense-in-depth multi-tenant isolation designed for PostgreSQL RLS enforcement.",
    operationalProof: "Capability-scoped policy layer · Append-only security & mutation audit logs",
    icon: "shield_check",
  },
  {
    id: "wcag-22-aa",
    code: "WCAG 2.2 Level AA",
    title: "Keyboard-First Accessible Workforce UI",
    summary:
      "Zero drag-and-drop bottlenecks (2.5.7), >=44×44px primary controls (2.5.8), Focus Not Obscured sticky offsets (2.4.11), Consistent Help (3.2.6), and verified >=4.5:1 text contrast.",
    operationalProof: "Full keyboard operability · Screen-reader status announcements · 320px reflow",
    icon: "accessibility",
  },
];

export interface RetentionTierSpec {
  readonly code: RetentionTierCode;
  readonly durationLabel: string;
  readonly scopeTitle: string;
  readonly examples: string;
}

export const RETENTION_TIERS: readonly RetentionTierSpec[] = [
  {
    code: "3y",
    durationLabel: "3 Years",
    scopeTitle: "Payroll & Timekeeping",
    examples: "Shift logs, break/overbreak events, attendance registers, overtime approvals",
  },
  {
    code: "4y",
    durationLabel: "4 Years",
    scopeTitle: "Tax & Statutory Filings",
    examples: "BIR 2316 packets, SSS/PhilHealth/Pag-IBIG remittance references",
  },
  {
    code: "5y",
    durationLabel: "5 Years",
    scopeTitle: "Employment & 201 Dossiers",
    examples: "Contracts, RA 8792 offers, ENF handoff packets, NBI clearances, notices",
  },
  {
    code: "20y",
    durationLabel: "20 Years",
    scopeTitle: "OSH & Sealed Medical",
    examples: "Isolated PEME Fit-to-Work certificates, occupational health & incident logs",
  },
];

/* ============================================================================
 * Navigation, Consistent Help (WCAG 3.2.6), & Static Footer Metadata
 * ========================================================================== */

export interface NavLinkItem {
  readonly label: string;
  readonly href: string;
}

export const PRIMARY_NAV_LINKS: readonly NavLinkItem[] = [
  { label: "Workflow", href: "/#workflow" },
  { label: "Compliance", href: "/#compliance" },
  { label: "Pricing", href: "/#pricing" },
];

export interface HelpQuickAction {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly href: string;
  readonly actionLabel: string;
}

export const HELP_QUICK_ACTIONS: readonly HelpQuickAction[] = [
  {
    id: "help-sandbox",
    title: "Explore the Live Demo Sandbox",
    description:
      "Walk through synthetic PH SME/BPO onboarding, IT provisioning, and live break monitoring without creating an account.",
    href: "/sandbox",
    actionLabel: "Open Sandbox",
  },
  {
    id: "help-trial",
    title: "How the 7+7 Free Trial Works",
    description:
      "Start with 7 days immediately and unlock 7 bonus days as soon as you publish one 201 checklist and one shift template.",
    href: "/sandbox#trial",
    actionLabel: "View Trial Path",
  },
  {
    id: "help-compliance",
    title: "DPO & Legal Compliance Packet",
    description:
      "Review our DOLE DO 238-23, 4-tier retention, RA 8792 vs. SC ENF handoff, RA 10173 PEME isolation, and OWASP ASVS 5.0 L2 posture.",
    href: "/#compliance",
    actionLabel: "Jump to Compliance",
  },
];

export const HELP_KEYBOARD_SHORTCUTS: readonly {
  readonly keys: string;
  readonly action: string;
}[] = [
  { keys: "Tab / Shift + Tab", action: "Move focus across navigation, controls, and cards" },
  { keys: "Left / Right Arrow", action: "Switch stages inside the 60-Second Workflow tabs" },
  { keys: "Enter / Space", action: "Activate buttons, filters, and Legal Hold toggles" },
  { keys: "Escape", action: "Close the Help drawer or mobile navigation sheet" },
];

export const SITE_FOOTER_COPY = {
  tagline:
    "One unbreakable HR, 201 compliance, IT handoff, and live shift backbone engineered for Philippine SMEs, BPOs, and distributed teams.",
  copyrightNotice: "© 2026 Loombrace. Interactive Evaluation Preview.",
  postureBadges: ["WCAG 2.2 AA", "OWASP ASVS 5.0 L2", "RA 10173 Ready"] as const,
};
