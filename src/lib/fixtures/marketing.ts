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
  readonly outcomes: readonly string[];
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
  tenantLabel: "Northstar Support Ops · Sample PH BPO",
  waveLabel: "Cohort 14 · Ortigas & BGC Hybrid Pod",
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
      title: "Candidate submits 201 documents through one guided portal",
      elapsedWindow: "00–15s",
      ownerRole: "Candidate + Automated Intake",
      summary:
        "Replace email attachments and shared folders with a structured intake checklist that routes medical exams straight into an isolated vault.",
      outcomes: [
        "Masks government IDs and statutory numbers automatically on intake.",
        "Seals clinic PEME files away from managers and general HR views.",
        "Captures RA 8792 offer acceptance with a SHA-256 tamper checksum.",
      ],
      announcementText:
        "Stage 1 of 4: Pre-Board Upload. Inspect candidate packet with automatic PEME health-vault isolation.",
      auditEvent: "preboard.packet_received · SHA-256 verified",
    },
    {
      id: "hr-201-verify",
      stepNumber: 2,
      shortLabel: "HR 201 Verify",
      title: "HR verifies 201 completeness with built-in retention clocks",
      elapsedWindow: "15–30s",
      ownerRole: "HR Operations Lead",
      summary:
        "Audit every required record from one calm checklist. Retention schedules, Legal Holds, and notarization rules apply automatically.",
      outcomes: [
        "Assigns 3Y DOLE, 4Y Civil, 5Y BIR, and 20Y SSS clocks automatically.",
        "Freezes disposal timers across every tier with one Legal Hold switch.",
        "Separates routine RA 8792 e-sign from SC ENF notarization handoffs.",
      ],
      announcementText:
        "Stage 2 of 4: HR 201 Verify. Reviewing 4-tier retention tags, PEME isolation, and ENF handoff boundary.",
      auditEvent: "hr201.dossier_verified · 4-tier retention clocks armed",
    },
    {
      id: "auto-it-ticket",
      stepNumber: 3,
      shortLabel: "Auto IT Ticket",
      title: "Verified 201 dossiers automatically dispatch Day-1 IT tickets",
      elapsedWindow: "30–45s",
      ownerRole: "IT Workplace Engineering",
      summary:
        "Eliminate Day-1 login delays and spreadsheet copy-paste. Clearing a 201 packet triggers an IT provisioning ticket synced to the shift roster.",
      outcomes: [
        "Stages encrypted laptop, headset, and hardware MFA key ahead of Day 1.",
        "Provisions SSO identity with role-scoped capabilities — never job titles.",
        "Syncs the employee's assigned shift schedule and break rules automatically.",
      ],
      announcementText:
        "Stage 3 of 4: Auto IT Ticket. Reviewing auto-created provisioning ticket IT-2026-0891.",
      auditEvent: "it.ticket_dispatched · IT-2026-0891 linked to EMP-2026-0412",
    },
    {
      id: "shift-live-presence",
      stepNumber: 4,
      shortLabel: "Shift & Live Break Presence",
      title: "Day-1 shifts go live with compliant break and overbreak governance",
      elapsedWindow: "45–60s",
      ownerRole: "Operations Team Lead",
      summary:
        "Monitor floor status in real time with zero PII exposed. One-tap break controls enforce Labor Code Art. 85/86 rules and log non-deductible overbreak alerts.",
      outcomes: [
        "Displays live Working, On Break, and Overbreak status with clear icons.",
        "Enforces 15m paid rest breaks and 60m duty-free meal windows automatically.",
        "Flags overbreaks for coaching without illegal wage deductions.",
      ],
      announcementText:
        "Stage 4 of 4: Shift and Live Break Presence. Inspect Working, On Break, and Overbreak floor telemetry.",
      auditEvent: "presence.overbreak_logged · Supervisor alerted (+4m 45s)",
    },
  ],
  preboardDocuments: [
    {
      id: "doc-gov-id",
      label: "Government ID Verification (PhilSys / UMID)",
      category: "identity",
      maskedRef: "ID-MASK-0148",
      statusLabel: "Format Validated",
      policyNote: "3Y DOLE baseline · Masked preview in standard views",
    },
    {
      id: "doc-statutory",
      label: "Statutory Numbers Sheet (SSS / PhilHealth / Pag-IBIG / TIN)",
      category: "statutory",
      maskedRef: "STAT-MASK-2026-14",
      statusLabel: "Ready for HR Audit",
      policyNote: "5Y BIR tax & 20Y SSS remittance verification",
    },
    {
      id: "doc-nbi",
      label: "NBI Clearance Certificate",
      category: "clearance",
      maskedRef: "NBI-REF-8821",
      statusLabel: "Valid thru Oct 2026",
      policyNote: "3Y DOLE pre-employment screening record",
    },
    {
      id: "doc-peme",
      label: "Pre-Employment Medical Exam (PEME)",
      category: "medical_isolated",
      maskedRef: "MED-VAULT-0412",
      statusLabel: "Clinic Cleared · Raw Files Sealed",
      policyNote:
        "RA 10173 health isolation · Fit-to-Work attestation only; clinical scans restricted by AAL2 MFA",
      isolatedVault: true,
    },
    {
      id: "doc-offer",
      label: "Employment Offer & RA 10173 Privacy Notice",
      category: "esign",
      maskedRef: "ESIGN-SHA256-9F2A",
      statusLabel: "Signed via RA 8792",
      policyNote: "4Y Civil retention · Tamper-evident SHA-256 execution log",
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
      retentionSummary: "3Y DOLE · Labor & Timekeeping",
      executionTrack: "ra_8792_esign",
      executionBadge: "RA 8792 E-Sign",
      statusLabel: "Verified",
    },
    {
      id: "chk-contract",
      label: "Probationary Employment Contract & NDA",
      retentionTier: "4y",
      retentionSummary: "4Y Civil · Employment Contract",
      executionTrack: "ra_8792_esign",
      executionBadge: "RA 8792 E-Sign",
      statusLabel: "Verified",
    },
    {
      id: "chk-enf",
      label: "Notarized Equipment Bond / Special Undertaking",
      retentionTier: "4y",
      retentionSummary: "4Y Civil · Notarized Instrument",
      executionTrack: "sc_enf_handoff",
      executionBadge: "SC ENF Handoff",
      statusLabel: "Routed to ENF",
    },
    {
      id: "chk-tax",
      label: "BIR Form 2316 & Statutory TIN Certificate",
      retentionTier: "5y",
      retentionSummary: "5Y BIR · Tax & Remittance",
      executionTrack: "statutory_record",
      executionBadge: "Statutory Ledger",
      statusLabel: "Verified",
    },
    {
      id: "chk-sss",
      label: "SSS / PhilHealth / Pag-IBIG Contribution Ledger",
      retentionTier: "20y",
      retentionSummary: "20Y SSS · Contribution Ledger",
      executionTrack: "statutory_record",
      executionBadge: "20Y Prescription",
      statusLabel: "Verified",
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
        assetTag: "SSO-COHORT14-0412",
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
        roleTitle: "Tier-2 Support · Cohort 14 (Day 1)",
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
    label: "4-Tier Retention (3Y / 4Y / 5Y / 20Y) + Legal Hold",
    detail: "Automated DOLE, Civil, BIR, and SSS clocks with instant disposal freezes.",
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
      badgeLabel: "1-Click Sandbox",
      title: "Interactive Live Demo",
      tagline: "Test realistic PH SME and BPO workflows in memory before creating an account.",
      pricingModel: "zero_cost_sandbox",
      emphasized: false,
      trialWindowLabel: "Instant access · Synthetic dataset only",
      ctaLabel: "Try Live Demo",
      ctaHref: "/sandbox",
      limitsSummary: "Pre-loaded cohort · Zero real PII · Reset anytime",
      includedEntitlements: [
        "preboard_201_vault",
        "peme_health_isolation",
        "auto_it_provisioning",
        "shift_live_break_presence",
      ],
    },
    {
      id: "door-trial",
      badgeLabel: "Most Popular",
      title: "7+7 Free Trial",
      tagline:
        "7 days instant workspace access, plus 7 bonus days once your first 201 checklist and shift template are live.",
      pricingModel: "regional_per_seat",
      emphasized: true,
      trialWindowLabel: "14 total trial days · No credit card required",
      ctaLabel: "Start 7+7 Free Trial",
      ctaHref: "/sandbox#trial",
      limitsSummary: "10-employee minimum · Every compliance control included per seat",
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
      badgeLabel: "30-Day Guided Pilot",
      title: "Guided Rollout & DPO Review",
      tagline:
        "Hands-on onboarding for 100+ seat operations, legacy spreadsheet cleanup, and Data Privacy Officer review.",
      pricingModel: "assisted_rollout",
      emphasized: false,
      trialWindowLabel: "Includes DPO security packet & retention blueprint",
      ctaLabel: "Open Rollout Checklist",
      ctaHref: "/sandbox#guided",
      limitsSummary: "Same transparent per-seat rate · Guided cut-over schedule",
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
    title: "Labor Inspection Readiness",
    summary:
      "Export structured 201 dossiers, shift rosters, and timestamped break registers ready for labor inspections.",
    operationalProof: "One-click structured audit bundle",
    icon: "clipboard_check",
  },
  {
    id: "retention-4tier",
    code: "Labor Code · Civil Code · BIR · RA 11199",
    title: "4-Tier Retention & Legal Hold",
    summary:
      "Automate 3Y DOLE, 4Y Civil, 5Y BIR, and 20Y SSS retention clocks, with instant Legal Hold freezes for disputes.",
    operationalProof: "Instant purge freeze across any tier",
    icon: "archive_lock",
  },
  {
    id: "esign-vs-enf",
    code: "RA 8792 & SC A.M. No. 24-10-14-SC",
    title: "Honest E-Sign vs. Notarization",
    summary:
      "Execute routine offers via RA 8792 with SHA-256 hashes, and route notarized bonds strictly to SC-accredited ENF handoffs.",
    operationalProof: "Hard-blocks native e-sign on notarized deeds",
    icon: "file_signature",
  },
  {
    id: "ra-10173-peme",
    code: "RA 10173 Sec. 26(b) · NPC DBNMS/ASIR",
    title: "Sealed PEME Health Isolation",
    summary:
      "Keep medical records hidden from managers (403 Forbidden) and gated by AAL2 MFA, backed by NPC breach-log readiness.",
    operationalProof: "Zero clinical payload exposure to managers",
    icon: "heart_shield",
  },
  {
    id: "owasp-asvs",
    code: "OWASP ASVS 5.0 Level 2",
    title: "Decoupled Capability Security",
    summary:
      "Evaluate fine-grained capabilities and OU paths independently from job titles, with append-only audit logs and RLS readiness.",
    operationalProof: "Anti-self-approval & strict OU boundaries",
    icon: "shield_check",
  },
  {
    id: "wcag-22-aa",
    code: "WCAG 2.2 Level AA",
    title: "Keyboard-First Accessible UI",
    summary:
      "Full keyboard operability with zero drag-and-drop bottlenecks, >=44px touch targets, consistent help, and verified contrast.",
    operationalProof: "Tested for screen readers and 320px reflow",
    icon: "accessibility",
  },
];

export interface RetentionTierSpec {
  readonly code: RetentionTierCode;
  readonly shortBadge: string;
  readonly durationLabel: string;
  readonly scopeTitle: string;
  readonly statutoryBasis: string;
  readonly examples: string;
}

export const RETENTION_TIERS: readonly RetentionTierSpec[] = [
  {
    code: "3y",
    shortBadge: "3Y DOLE",
    durationLabel: "3 Years",
    scopeTitle: "Labor & Timekeeping",
    statutoryBasis: "Labor Code Art. 306 · DOLE DO 238-23",
    examples: "Shift schedules, break/overbreak logs, attendance registers, pre-employment clearances",
  },
  {
    code: "4y",
    shortBadge: "4Y Civil",
    durationLabel: "4 Years",
    scopeTitle: "Contracts & Deeds",
    statutoryBasis: "Civil Code Art. 1146",
    examples: "Employment contracts, RA 8792 offers, confidentiality addenda, ENF notarized bonds",
  },
  {
    code: "5y",
    shortBadge: "5Y BIR",
    durationLabel: "5 Years",
    scopeTitle: "BIR Tax Records",
    statutoryBasis: "BIR RR 5-2014 · NIRC Sec. 235",
    examples: "BIR Form 2316, TIN certificates, withholding & cross-border tax declarations",
  },
  {
    code: "20y",
    shortBadge: "20Y SSS",
    durationLabel: "20 Years",
    scopeTitle: "SSS Contribution Ledger",
    statutoryBasis: "RA 11199 Social Security Act",
    examples: "SSS, PhilHealth, and Pag-IBIG statutory remittance & contribution records",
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
