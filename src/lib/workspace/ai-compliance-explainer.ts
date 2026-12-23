/**
 * Pure deterministic Governed Compliance Guardrail Explainer Engine.
 *
 * Architectural & AppSec Guarantees:
 * - Pure TypeScript + Node.js 26 built-in `node:crypto` only (zero npm deps,
 *   zero DB, zero network, zero DOM, zero module-top-level env reads).
 * - Enforces NPC Circular No. 2026-01 opt-in + active PIA covering
 *   `COMPLIANCE_EXPLAINER`, plus unconditional RA 10173 Sec. 26(b) exclusion
 *   of clinical PEME / health diagnostic payloads (while permitting rule
 *   explanations of `403_PEME_HEALTH_SPI_WALL` and `403_AI_HEALTH_SPI_FORBIDDEN`
 *   with zero clinical data).
 * - Deep PII & statutory ID scrubbing (SSS, TIN, PhilHealth, Pag-IBIG, 9–16
 *   digit runs, personal/work email addresses, PH/international phone numbers)
 *   across questions, feedback notes, and every string in output payloads.
 * - Preserves verbatim statutory citations and the mandatory non-legal-advice
 *   disclaimer on every explanation.
 */

import { createHash } from "node:crypto";
import type { AiGuardrailExplanationJson } from "@/db/schema/12-ai-governance";
import { scrubRawStatutoryIdsFromText } from "@/lib/workspace/ai-ocr-engine";

export const AI_GUARDRAIL_DOMAINS = [
  "ATTENDANCE_BREAK",
  "PROBATION",
  "VAULT_RETENTION",
  "ESIGN_NOTARIZATION",
  "PRIVACY_BREACH",
  "OFFBOARDING_PAYROLL",
  "ACCESS_RBAC",
] as const;

export type AiGuardrailDomain = (typeof AI_GUARDRAIL_DOMAINS)[number];

export const AI_EXPLAINER_FEEDBACK_STATUSES = [
  "UNREVIEWED",
  "HELPFUL",
  "FLAGGED_FOR_LEGAL_REVIEW",
] as const;

export type AiExplainerFeedbackStatus =
  (typeof AI_EXPLAINER_FEEDBACK_STATUSES)[number];

export const COMPLIANCE_LEGAL_DISCLAIMER =
  "Compliance Enablement Software — Not Legal Advice. Consult qualified Philippine labor or data privacy counsel for formal legal opinions.";

export const AI_GUARDRAIL_DOMAIN_LABELS: Readonly<
  Record<AiGuardrailDomain, string>
> = {
  ATTENDANCE_BREAK: "Attendance, Shifts & Breaks",
  PROBATION: "Probation & Regularization",
  VAULT_RETENTION: "201 Vault, Retention & Health SPI",
  ESIGN_NOTARIZATION: "E-Sign & Notarization (ENF)",
  PRIVACY_BREACH: "Privacy, Breach & Audit",
  OFFBOARDING_PAYROLL: "Offboarding, Clearance & Payroll",
  ACCESS_RBAC: "Access Control & Roles",
};

export const PEOPLE_MANAGER_ALLOWED_DOMAINS: readonly AiGuardrailDomain[] = [
  "ATTENDANCE_BREAK",
  "PROBATION",
  "OFFBOARDING_PAYROLL",
  "ACCESS_RBAC",
];

export const PEOPLE_MANAGER_ALLOWED_VAULT_CODES = [
  "403_PEME_HEALTH_SPI_WALL",
  "403_AI_HEALTH_SPI_FORBIDDEN",
] as const;

export function isGuardrailAllowedForPeopleManager(
  domain: AiGuardrailDomain,
  guardrailCode: string
): boolean {
  const normalizedCode = guardrailCode.trim().toUpperCase();
  if (PEOPLE_MANAGER_ALLOWED_DOMAINS.includes(domain)) {
    return true;
  }
  if (
    domain === "VAULT_RETENTION" &&
    (PEOPLE_MANAGER_ALLOWED_VAULT_CODES as readonly string[]).includes(
      normalizedCode
    )
  ) {
    return true;
  }
  return false;
}

export type ComplianceExplainerErrorCode =
  | "403_AI_FEATURES_DISABLED"
  | "403_AI_PIA_REQUIRED"
  | "403_AI_PIA_SCOPE_REQUIRED"
  | "403_AI_HEALTH_SPI_FORBIDDEN"
  | "422_INVALID_GUARDRAIL_CODE";

export class ComplianceExplainerError extends Error {
  readonly httpStatus: 403 | 422;
  readonly code: ComplianceExplainerErrorCode;

  constructor(
    httpStatus: 403 | 422,
    code: ComplianceExplainerErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ComplianceExplainerError";
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export interface TenantExplainerPolicyContext {
  readonly orgJurisdiction: "PH" | "GLOBAL";
  readonly orgDefaultTimezone: string;
  readonly orgEmailPolicy:
    | "CORPORATE_DOMAIN_ONLY"
    | "PERSONAL_EMAIL_MFA_REQUIRED";
  readonly shiftPolicyName: string;
  readonly mealMinMins: number;
  readonly mealMaxOffsetMins: number;
  readonly shortBreakMins: number;
  readonly shortBreakCount: number;
  readonly shiftPromptMode: "GUIDED" | "STRICT";
}

export interface ComplianceExplainerEligibilityInput {
  readonly orgAiFeaturesEnabled: boolean;
  readonly hasActivePia: boolean;
  readonly piaEnabledScopes: readonly string[];
  readonly domain: AiGuardrailDomain;
  readonly guardrailCode: string;
  readonly questionNote?: string | null;
  readonly referencesHealthSpiClinicalData?: boolean;
}

export interface GuardrailCatalogEntry {
  readonly domain: AiGuardrailDomain;
  readonly code: string;
  readonly title: string;
  readonly shortDescription: string;
}

export interface GuardrailCitation {
  readonly reference: string;
  readonly summary: string;
}

export interface DeterministicExplainerInput {
  readonly domain: AiGuardrailDomain;
  readonly guardrailCode: string;
  readonly questionNote?: string | null;
  readonly tenantPolicyContext: TenantExplainerPolicyContext;
}

export interface DeterministicExplainerResult {
  readonly explanation: AiGuardrailExplanationJson;
  readonly contextFingerprint: string;
  readonly sanitizedQuestionNote: string | null;
}

// =============================================================================
// 1. Canonical Guardrail Catalog (Shared Across Server & UI)
// =============================================================================

interface GuardrailKnowledgeEntry extends GuardrailCatalogEntry {
  readonly plainLanguageSummary: string;
  readonly whyBlockedOrFlagged: string;
  readonly statutoryCitations: readonly GuardrailCitation[];
  readonly compliantNextSteps: readonly string[];
  readonly escalationNote: string;
}

export const GUARDRAIL_KNOWLEDGE_MATRIX: readonly GuardrailKnowledgeEntry[] = [
  // ---- ATTENDANCE_BREAK ----
  {
    domain: "ATTENDANCE_BREAK",
    code: "ART85_MEAL_FLOOR_60M",
    title: "60-Minute Duty-Free Meal Break Floor",
    shortDescription:
      "Labor Code Art. 85 baseline requiring at least 60 minutes free of work duties.",
    plainLanguageSummary:
      "Regular employees in the Philippines are entitled to at least 60 consecutive minutes of completely duty-free meal time each shift. Unpaid meal time is only valid when the employee is fully relieved of work duties.",
    whyBlockedOrFlagged:
      "This guardrail prevents shift templates or daily logs from scheduling an unpaid meal break below 60 minutes or counting interrupted on-duty meals as unpaid time.",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 85 (P.D. No. 442)",
        summary:
          "Mandates not less than 60 minutes time-off for regular meals, excluding compensable work hours only when fully duty-free.",
      },
      {
        reference: "Pan American World Airways v. Pan Am Employees Association",
        summary:
          "On-duty or interrupted meal periods where staff remain subject to work calls are compensable working time.",
      },
      {
        reference: "Sime Darby Pilipinas v. NLRC",
        summary:
          "Confirms management prerogative to organize duty-free meal schedules provided statutory time-off and pay protections are respected.",
      },
    ],
    compliantNextSteps: [
      "Keep regular unpaid meal breaks at 60 minutes or longer with complete relief from calls, tickets, or floor coverage.",
      "If operational reality requires a 20–59 minute meal break, route the request to authorized HR under Omnibus Rules Book III Rule I Sec. 7 as a paid meal period.",
      "Record interrupted meals accurately via DTR correction so the time is compensated.",
    ],
    escalationNote:
      "Escalate recurring shift-length or collective bargaining meal-period disputes to HR leadership and Philippine labor counsel.",
  },
  {
    domain: "ATTENDANCE_BREAK",
    code: "ART85_FIFTH_HOUR_CEILING",
    title: "5th-Hour Meal Start Ceiling (300 Minutes)",
    shortDescription:
      "Schedules regular meal breaks before exceeding 5 continuous hours (300m) of work.",
    plainLanguageSummary:
      "Meal periods must begin within the first 5 continuous hours (300 minutes) from shift start so staff do not work extended stretches without a statutory meal break.",
    whyBlockedOrFlagged:
      "The shift policy or schedule offset exceeds the configured 5th-hour ceiling (maximum 300 minutes from clock-in).",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 85 & DOLE Interpretive Bulletins",
        summary:
          "Requires regular meal time-off to be scheduled at reasonable intervals rather than pushed to the end of an 8-hour shift.",
      },
      {
        reference: "Sime Darby Pilipinas v. NLRC",
        summary:
          "Recognizes lawful scheduling flexibility within statutory meal-period protections.",
      },
    ],
    compliantNextSteps: [
      "Adjust meal start offset to 300 minutes or earlier (commonly 240 minutes / hour 4).",
      "Stagger team meal slots inside the 5-hour window to preserve floor coverage.",
      "Use shift reminders so employees start meals on time.",
    ],
    escalationNote:
      "For continuous emergency operations where meals are delayed, document the reason and confirm pay treatment with HR.",
  },
  {
    domain: "ATTENDANCE_BREAK",
    code: "403_SEC7_HR_ONLY",
    title: "Shortened Meal Exception Restricted to HR",
    shortDescription:
      "Only authorized HR / Owner roles may approve 20–59m paid Sec. 7 meal exceptions.",
    plainLanguageSummary:
      "Shortening a meal break to between 20 and 59 minutes is an exceptional statutory carve-out that converts the meal break into compensable paid time. Only authorized HR administrators or Organization Owners may enable it with a documented statutory ground.",
    whyBlockedOrFlagged:
      "A non-HR role (such as a People Manager or Employee) attempted to apply a shortened meal break below 60 minutes without HR authorization.",
    statutoryCitations: [
      {
        reference:
          "Omnibus Rules Implementing the Labor Code, Book III, Rule I, Sec. 7",
        summary:
          "Permits shortened meal breaks of not less than 20 minutes only in qualifying work settings (e.g., non-manual work, 16-hour continuous ops, urgent emergency, perishable goods) and mandates that such breaks be compensable working time.",
      },
    ],
    compliantNextSteps: [
      "Keep the employee scheduled on a standard 60-minute unpaid duty-free meal break.",
      "If a qualifying Sec. 7 business exception applies, submit a written request to your assigned HRBP or Global People Admin citing the qualifying statutory ground.",
      "Verify that approved 20–59 minute meals remain marked as paid (never unpaid).",
    ],
    escalationNote:
      "Consult labor counsel before applying Sec. 7 shortened meal exceptions across entire departments or repeating shift patterns.",
  },
  {
    domain: "ATTENDANCE_BREAK",
    code: "422_MEAL_DURATION_BELOW_FLOOR",
    title: "20-Minute Statutory Hard Meal Floor",
    shortDescription:
      "Blocks any meal break shorter than 20 minutes even with a Sec. 7 exception.",
    plainLanguageSummary:
      "Under Philippine labor rules, 20 minutes is the absolute minimum duration for a shortened compensable meal break. Loombrace rejects any meal duration below 20 minutes with no override.",
    whyBlockedOrFlagged:
      "The submitted policy or shift schedule attempted to configure a meal break under 20 minutes, which violates the hard statutory floor.",
    statutoryCitations: [
      {
        reference:
          "Omnibus Rules Implementing the Labor Code, Book III, Rule I, Sec. 7",
        summary:
          "Establishes 20 minutes as the irreducible floor for authorized, compensable shortened meal breaks.",
      },
      {
        reference: "Labor Code Art. 85 (P.D. No. 442)",
        summary:
          "Guarantees regular meal time-off as a baseline labor standard that cannot be waived below statutory floors.",
      },
    ],
    compliantNextSteps: [
      "Restore meal duration to 60 minutes unpaid for standard operations.",
      "For qualifying HR-approved exceptions, set meal duration between 20 and 59 minutes marked as paid.",
    ],
    escalationNote:
      "If operations cannot accommodate even a 20-minute meal pause, escalate staffing coverage to Operations Leadership and HR immediately.",
  },
  {
    domain: "ATTENDANCE_BREAK",
    code: "SEC7_SHORT_BREAK_PAID_LOCK",
    title: "Short Breaks (5–20 Minutes) Locked as Paid",
    shortDescription:
      "Rest periods of 5–20 minutes are non-deductible compensable work time.",
    plainLanguageSummary:
      "Brief rest breaks lasting between 5 and 20 minutes count as hours worked and cannot be deducted from employee pay. Loombrace permanently locks short breaks as paid.",
    whyBlockedOrFlagged:
      "An attempt was made to configure short rest breaks as unpaid or outside the 5–20 minute rest-period band.",
    statutoryCitations: [
      {
        reference:
          "Omnibus Rules Implementing the Labor Code, Book III, Rule I, Sec. 7",
        summary:
          "Rest periods of short duration (5 to 20 minutes) during working hours shall be counted as hours worked.",
      },
    ],
    compliantNextSteps: [
      "Keep all short rest breaks within 5–20 minutes and non-deductible (paid).",
      "Track overbreak variance separately for coaching without deducting statutory short-break allowances.",
    ],
    escalationNote:
      "Confirm any payroll deduction policy related to excessive unexcused break overruns with Philippine labor counsel.",
  },
  {
    domain: "ATTENDANCE_BREAK",
    code: "ART86_NSD_WINDOW_22_06",
    title: "Night Shift Differential (22:00–06:00 Local)",
    shortDescription:
      "Computes compensable NSD minutes for work overlapping 22:00–06:00 local time.",
    plainLanguageSummary:
      "Employees performing work between 10:00 PM (22:00) and 6:00 AM (06:00) local shift time are entitled to Night Shift Differential (NSD) pay of at least 10% on top of the regular hourly rate.",
    whyBlockedOrFlagged:
      "This rule ensures overnight shifts and split shifts accurately separate payable 22:00–06:00 overlap minutes while respecting each employee's configured IANA timezone.",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 86 (P.D. No. 442)",
        summary:
          "Grants not less than 10% additional compensation for every hour of work performed between 10:00 PM and 6:00 AM.",
      },
    ],
    compliantNextSteps: [
      "Verify the shift's IANA timezone matches the employee's statutory working location.",
      "Review NSD minutes in the payroll-ready DTR CSV export prior to finalizing payroll runs.",
      "Reconcile missed clock-outs or overnight split punches via DTR exceptions.",
    ],
    escalationNote:
      "Consult payroll specialists or labor counsel when applying premium-stacking rules for night work on rest days or holidays.",
  },

  // ---- PROBATION ----
  {
    domain: "PROBATION",
    code: "ART296_PROBATION_180D_CEILING",
    title: "180-Day Probationary Employment Ceiling",
    shortDescription:
      "Enforces the 6-month (180-day) Philippine probationary cap under Art. 296.",
    plainLanguageSummary:
      "Probationary employment in the Philippines generally cannot exceed 6 months (180 calendar days) from actual start date unless a valid statutory exception or qualifying bilateral extension applies.",
    whyBlockedOrFlagged:
      "A probation template or plan attempted to set a duration exceeding 180 calendar days for a Philippine jurisdiction employee.",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 296 (formerly Art. 281)",
        summary:
          "Caps probationary employment at 6 months from the date the employee started working, unless covered by an apprenticeship agreement stipulating a longer period.",
      },
      {
        reference: "ICMC v. NLRC",
        summary:
          "Allowing a probationary employee to work beyond the statutory ceiling without timely valid notice converts status to regular employment by operation of law.",
      },
    ],
    compliantNextSteps: [
      "Keep Philippine probationary templates at 180 days or fewer with milestone check-ins before Day 150.",
      "Decide and issue written regularization or non-regularization notices before the ceiling date expires.",
      "Review urgent Day-150 and T-14 escalations on the Probation Oversight workspace.",
    ],
    escalationNote:
      "Escalate any employee approaching or past Day 150 immediately to HR leadership and labor counsel.",
  },
  {
    domain: "PROBATION",
    code: "409_DAY1_STANDARDS_IMMUTABLE",
    title: "Sealed Day-1 Regularization Standards",
    shortDescription:
      "Prevents modifying evaluation criteria once signed on Day 1.",
    plainLanguageSummary:
      "Reasonable standards for regularization must be communicated at the time of engagement (Day 1) and signed before evaluation. Once sealed, Loombrace locks the criteria JSON and SHA-256 hash permanently.",
    whyBlockedOrFlagged:
      "An edit attempted to alter probationary evaluation standards or weights after the employee's Day-1 standards envelope was already signed.",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 296",
        summary:
          "Requires employers to make reasonable regularization standards known to the employee at the time of engagement.",
      },
      {
        reference: "Sameer Overseas Placement Agency v. Cabiles",
        summary:
          "Reinforces strict due process and immutable notice standards before adverse employment decisions.",
      },
    ],
    compliantNextSteps: [
      "Evaluate the employee strictly against the sealed Day-1 rubric and SHA-256 snapshot.",
      "For future hires, clone and update the cadence template rather than mutating an active sealed plan.",
      "Document coaching checkpoints inside milestone supervisor notes without changing target criteria.",
    ],
    escalationNote:
      "If business priorities shifted mid-probation, consult Philippine labor counsel before taking any non-regularization action.",
  },
  {
    domain: "PROBATION",
    code: "ABBOTT_SOP_FIDELITY",
    title: "Written Evaluation & SOP Fidelity",
    shortDescription:
      "Grounds probation outcomes in documented Day-1 SOPs and milestone reviews.",
    plainLanguageSummary:
      "Valid probationary evaluations require clear documentation showing the employer followed its own communicated milestones, coaching steps, and objective scoring standards.",
    whyBlockedOrFlagged:
      "This guardrail highlights missing milestone documentation or procedural gaps before finalizing an adverse probation outcome.",
    statutoryCitations: [
      {
        reference: "Abbott Laboratories Philippines v. Alcaraz",
        summary:
          "Holds that employers must observe their own communicated evaluation procedures and standards in good faith alongside substantial evidence.",
      },
    ],
    compliantNextSteps: [
      "Verify all scheduled check-ins and formal evaluations have recorded dates, scores, and supervisor notes.",
      "Confirm the employee received written feedback and opportunity to acknowledge evaluations.",
      "Align the final recommendation clearly to the sealed Day-1 criteria.",
    ],
    escalationNote:
      "Have HR leadership and labor counsel review all non-regularization notices for procedural and evidentiary completeness.",
  },
  {
    domain: "PROBATION",
    code: "AUTO_REGULARIZED_RISK",
    title: "Post-Ceiling Auto-Regularization Risk",
    shortDescription:
      "Flags probationary plans nearing or past Day 180 without a committed outcome.",
    plainLanguageSummary:
      "If a probationary employee continues working past the 6-month (180-day) ceiling without a timely written decision or valid pre-expiry extension, they are deemed a regular employee by operation of law.",
    whyBlockedOrFlagged:
      "The employee's ceiling end date is imminent or has already passed while no final outcome has been committed.",
    statutoryCitations: [
      {
        reference: "Labor Code Art. 296",
        summary:
          "Employees allowed to work after a probationary period automatically become regular employees.",
      },
      {
        reference: "ICMC v. NLRC",
        summary:
          "Confirms strict enforcement of the probationary expiry date against late termination notices.",
      },
    ],
    compliantNextSteps: [
      "Immediately assess whether the employee should be transitioned to REGULAR status.",
      "If the ceiling has not yet expired and a valid ground exists, act before midnight on the ceiling date.",
      "Audit notification queues so upcoming Day-150 escalations are resolved early.",
    ],
    escalationNote:
      "Do not backdate notices. Consult Philippine labor counsel immediately if the 180-day ceiling has already passed.",
  },
  {
    domain: "PROBATION",
    code: "422_MARIWASA_BILATERAL_REQUIRED",
    title: "Mariwasa Bilateral Extension Requirement",
    shortDescription:
      "Extending probation requires a pre-expiry, bilaterally signed 201 document.",
    plainLanguageSummary:
      "A probationary period may only be extended on exceptional grounds (such as giving the employee a documented second chance to meet standards) when executed BEFORE the original 180-day ceiling expires and signed by both parties.",
    whyBlockedOrFlagged:
      "An extension outcome was submitted without a new end date past the original ceiling or without linking a verified, bilaterally signed extension document in the 201 vault.",
    statutoryCitations: [
      {
        reference: "Mariwasa Manufacturing v. Leogardo",
        summary:
          "Recognizes exceptional probationary extensions executed before expiry and agreed voluntarily by both employer and employee to give the employee another opportunity to qualify.",
      },
      {
        reference: "Labor Code Art. 296",
        summary:
          "Prevents unilateral extensions that evade security of tenure after the 6-month ceiling.",
      },
    ],
    compliantNextSteps: [
      "Confirm the employee's original 180-day ceiling date has not yet expired.",
      "Prepare and upload the bilaterally signed written extension agreement into the employee's 201 vault.",
      "Link that extension document ID and set the extended end date after the original ceiling when committing EXTEND_PROBATION.",
    ],
    escalationNote:
      "Obtain legal counsel review before executing any probationary extension to confirm valid mutual consent and reasonable duration.",
  },

  // ---- VAULT_RETENTION ----
  {
    domain: "VAULT_RETENTION",
    code: "LABOR_DOLE_3Y",
    title: "DOLE 3-Year Employment Recordkeeping",
    shortDescription:
      "Retains core employment, DTR, and payroll inspection records for 3 years.",
    plainLanguageSummary:
      "Employment, attendance, and baseline labor compliance records must be preserved in verifiable, printable form for at least 3 years to support DOLE labor standards inspections.",
    whyBlockedOrFlagged:
      "This retention tier blocks premature disposal before the 3-year DOLE statutory recordkeeping clock has elapsed.",
    statutoryCitations: [
      {
        reference: "DOLE Department Order No. 238-23, Sec. 4",
        summary:
          "Requires employers to maintain and produce employment, timekeeping, and payroll records covering at least the last 3 years during labor inspections.",
      },
    ],
    compliantNextSteps: [
      "Preserve active and separated employee records inside the 201 vault until the retention clock expires.",
      "Use the one-click DOLE Inspection Packet export to produce printable summaries during inspections.",
      "Check for any active Legal Hold before scheduling disposal after expiry.",
    ],
    escalationNote:
      "Verify whether pending money-claims disputes require a Legal Hold extending retention beyond 3 years.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "CIVIL_CONTRACT_4Y",
    title: "4-Year Civil Contract Retention Class",
    shortDescription:
      "Preserves employment contracts and NDAs for 4 years post-separation.",
    plainLanguageSummary:
      "Contracts, NDAs, IP assignments, and written acknowledgments carry a 4-year retention period aligned with civil-law prescriptive clocks for injury-to-rights or written-agreement review.",
    whyBlockedOrFlagged:
      "Certified disposal is blocked until 4 years after separation or document trigger date unless archived under a longer statutory hold.",
    statutoryCitations: [
      {
        reference: "Civil Code of the Philippines (R.A. No. 386) Prescriptive Rules",
        summary:
          "Supports retaining core signed instruments beyond baseline labor inspection periods where civil claims may arise.",
      },
    ],
    compliantNextSteps: [
      "Allow the automated retention clock to run from the verified separation date.",
      "Apply a Legal Hold if litigation, arbitration, or regulatory inquiry is anticipated.",
    ],
    escalationNote:
      "Consult counsel if a specific contract category carries longer IP or non-compete survival obligations.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "TAX_BIR_5Y",
    title: "BIR 5-Year Tax Record Retention (EOPT Act)",
    shortDescription:
      "Preserves BIR Form 1902, 2316, and tax records for 5 years.",
    plainLanguageSummary:
      "Tax registration forms, compensation certificates (BIR Form 2316), and withholding records must be retained for 5 years under the Ease of Paying Taxes (EOPT) Act.",
    whyBlockedOrFlagged:
      "This retention class prevents deleting tax documents prior to expiry of the 5-year BIR preservation window.",
    statutoryCitations: [
      {
        reference: "Ease of Paying Taxes Act (R.A. No. 11976) & BIR RR No. 7-2024",
        summary:
          "Harmonizes the statutory books-of-accounts and tax-record retention period at 5 years from the day following the filing deadline.",
      },
    ],
    compliantNextSteps: [
      "Retain all BIR 1902/2316 records for the full 5-year retention clock.",
      "Reconcile separation recalculations once an employee exits so final clock dates remain accurate.",
    ],
    escalationNote:
      "Extend retention via Legal Hold for any open BIR Letter of Authority (LOA) or tax assessment.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "SSS_CONTRIBUTION_20Y",
    title: "SSS 20-Year Contribution Record Retention",
    shortDescription:
      "Preserves SSS statutory evidence and contribution histories for 20 years.",
    plainLanguageSummary:
      "Social Security contribution evidence and statutory identifiers carry a 20-year retention window to protect employees' long-term benefit, sickness, maternity, and retirement claims.",
    whyBlockedOrFlagged:
      "Disposal of SSS-tier records is locked for 20 years to safeguard statutory benefit verification obligations.",
    statutoryCitations: [
      {
        reference: "Social Security Act of 2018 (R.A. No. 11199)",
        summary:
          "Provides a 20-year prescriptive period for collection and verification of unpaid or disputed SSS contributions.",
      },
    ],
    compliantNextSteps: [
      "Keep SSS contribution records archived securely under private, encrypted object storage.",
      "Avoid mixing disposable routine records into the SSS 20-year retention tier.",
    ],
    escalationNote:
      "Consult payroll and legal counsel before disposing of any SSS remittance or membership proof.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "409_LEGAL_HOLD_ACTIVE",
    title: "Active Legal Hold Blocks Disposal",
    shortDescription:
      "Freezes certified disposal when a document is under legal, DOLE, or NPC hold.",
    plainLanguageSummary:
      "A Legal Hold suspends scheduled document disposal to prevent spoliation of evidence while a labor claim, DOLE inspection, BIR audit, or privacy investigation is pending.",
    whyBlockedOrFlagged:
      "Certified disposal was attempted on a 201 record that currently has `doc_legal_hold = true`.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 11(e) & Preservation of Evidence Duties",
        summary:
          "Permits retaining personal data beyond ordinary schedules strictly when necessary for the establishment, exercise, or defense of legal claims.",
      },
      {
        reference: "DOLE DO 238-23 Sec. 4",
        summary:
          "Requires intact record preservation during active inspections or disputes.",
      },
    ],
    compliantNextSteps: [
      "Keep the document intact with its recorded Legal Hold reason until the matter is formally closed.",
      "Only authorized HR leadership may release the Legal Hold with an audited justification note.",
      "Re-run certified disposal only after both the Legal Hold is cleared and the statutory retention date has elapsed.",
    ],
    escalationNote:
      "Always obtain written clearance from legal counsel before lifting a Legal Hold tied to litigation or regulatory inquiries.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "403_PEME_HEALTH_SPI_WALL",
    title: "PEME & Health SPI Isolation Boundary",
    shortDescription:
      "Blocks People Managers and general endpoints from reading medical SPI files.",
    plainLanguageSummary:
      "Pre-Employment Medical Examination (PEME) documents are classified as Sensitive Personal Information (SPI) under Philippine data privacy law. People Managers and non-SPI operational endpoints can view only readiness status, never medical contents.",
    whyBlockedOrFlagged:
      "A role without `vault.health_peme.read` or AAL2 verification attempted to access a `HEALTH_PEME` / `doc_is_health_spi = true` record.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 3(l), Sec. 13 & Sec. 26(b)",
        summary:
          "Classifies health records as Sensitive Personal Information requiring heightened protection, lawful basis, and strict role-based access minimization.",
      },
      {
        reference: "NPC Advisory Opinion 2019-010 & 2026-008",
        summary:
          "Reinforces limiting access to employee health data strictly to authorized personnel with a demonstrable need to know.",
      },
    ],
    compliantNextSteps: [
      "For scheduling and onboarding readiness, rely exclusively on non-SPI cleared/pending status indicators.",
      "Route medical-clearance verification strictly to AAL2-verified HR personnel holding `vault.health_peme.read` inside `/vault`.",
      "Never share diagnoses, laboratory results, or PEME attachments in chat threads, emails, or manager dashboards.",
    ],
    escalationNote:
      "Report any accidental disclosure of medical files immediately to your Data Protection Officer (DPO) for NPC breach assessment.",
  },
  {
    domain: "VAULT_RETENTION",
    code: "403_AI_HEALTH_SPI_FORBIDDEN",
    title: "Permanent AI Exclusion for Health SPI",
    shortDescription:
      "Blocks HEALTH_PEME and clinical data from any AI OCR or explainer workflow.",
    plainLanguageSummary:
      "Medical records (`HEALTH_PEME`) and clinical/diagnostic values are permanently excluded from all optional AI workflows — both OCR quality pre-checks and compliance explainer prompts — at the application, provider, and database trigger layers.",
    whyBlockedOrFlagged:
      "An AI request referenced a `HEALTH_PEME` document or included clinical/diagnostic findings in prompt text.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 13 & Sec. 26(b)",
        summary:
          "Heightened safeguards govern processing of Sensitive Personal Information concerning health.",
      },
      {
        reference: "NPC Circular No. 2026-01",
        summary:
          "Mandates purpose limitation, strict minimization, and Privacy Impact Assessment scoping before AI-assisted processing.",
      },
    ],
    compliantNextSteps: [
      "Verify `HEALTH_PEME` files manually inside `/vault` with an AAL2-verified HR account holding `vault.health_peme.read`.",
      "Remove any clinical terms, lab results, or medical findings before asking the Compliance Guardrail Explainer a general policy question.",
    ],
    escalationNote:
      "Contact your Data Protection Officer (DPO) if you believe clinical SPI was entered into an unapproved tool.",
  },

  // ---- ESIGN_NOTARIZATION ----
  {
    domain: "ESIGN_NOTARIZATION",
    code: "RA8792_TIER1_NATIVE_ESIGN",
    title: "Tier-1 Native Electronic Signatures (RA 8792)",
    shortDescription:
      "Validates non-notarized HR consents, handbooks, and Day-1 acknowledgments.",
    plainLanguageSummary:
      "Routine internal HR instruments that do not require notarization — such as privacy notices, handbook acknowledgments, and Day-1 standards receipts — may be signed electronically with explicit unchecked consent, typed signature, IP/User-Agent capture, and SHA-256 sealing.",
    whyBlockedOrFlagged:
      "Explains why Tier-1 e-sign requires an explicit unchecked consent checkbox (`checked={false}` default) and produces an immutable completion hash.",
    statutoryCitations: [
      {
        reference: "Electronic Commerce Act (R.A. No. 8792)",
        summary:
          "Recognizes the legal validity and admissibility of electronic documents and signatures for commercial and non-notarized instruments.",
      },
      {
        reference: "NPC Advisory 2025-02",
        summary:
          "Prohibits pre-checked consent checkboxes; consent must be freely given and affirmatively signaled.",
      },
    ],
    compliantNextSteps: [
      "Have the employee review the full rendered instrument before ticking consent and typing their legal name.",
      "Verify integrity anytime using the SHA-256 digest stored on the sealed envelope.",
      "For documents requiring notarization, switch to the Tier-2 ENF handoff flow.",
    ],
    escalationNote:
      "Ask legal counsel before classifying any settlement, release, or quitclaim as Tier-1 rather than notarized Tier-2.",
  },
  {
    domain: "ESIGN_NOTARIZATION",
    code: "409_REQUIRES_ENF_NOTARIZATION",
    title: "Tier-2 SC-Accredited ENF Notarization Handoff",
    shortDescription:
      "Disables native e-sign for instruments requiring public notarization.",
    plainLanguageSummary:
      "Documents legally requiring notarization (e.g., sworn affidavits, quitclaims, or notarized special powers) cannot use Loombrace's native Tier-1 e-sign. They must be notarized through a Supreme Court-accredited Electronic Notarization Facility (ENF) or physical notary public and re-archived as PDF/A.",
    whyBlockedOrFlagged:
      "Native Tier-1 e-sign was attempted on a document flagged `tpl_requires_notarization = true`.",
    statutoryCitations: [
      {
        reference: "Supreme Court A.M. No. 24-10-14-SC (Rules on Electronic Notarization)",
        summary:
          "Governs electronic notarization exclusively through Supreme Court-accredited Electronic Notarization Facilities (ENF) with commission details and eDST verification.",
      },
      {
        reference: "R.A. No. 8792",
        summary:
          "Distinguishes private electronic signatures from public notarized instruments.",
      },
    ],
    compliantNextSteps: [
      "Export the unsigned instrument and route parties to a Supreme Court-accredited ENF provider or commissioned Notary Public.",
      "Record the Notary Commission Number, eDST stamp reference, and optional REN video reference upon return.",
      "Archive the finalized PDF/A copy inside the `/vault` ENF Archive tab to lock its SHA-256 digest.",
    ],
    escalationNote:
      "Consult Philippine legal counsel to verify current SC-accredited ENF provider eligibility and jurisdictional execution requirements.",
  },

  // ---- PRIVACY_BREACH ----
  {
    domain: "PRIVACY_BREACH",
    code: "NPC_CIRC_16_03_72H_BREACH",
    title: "72-Hour Breach Notification & 5-Day Full Report",
    shortDescription:
      "Tracks mandatory NPC and data-subject breach deadlines upon discovery.",
    plainLanguageSummary:
      "When a personal data breach involves sensitive personal information or poses real risk of serious harm, the organization must notify the National Privacy Commission (NPC) and affected data subjects within 72 hours of knowledge or reasonable belief, followed by a Full Report within 5 days.",
    whyBlockedOrFlagged:
      "An incident affecting confidentiality, integrity, or availability (especially SPI) triggered statutory NPC Circular No. 16-03 countdown timers.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 20(f) & Sec. 25–32",
        summary:
          "Requires prompt breach notification and outlines penalties for unauthorized disclosure, concealment, or negligent security failures.",
      },
      {
        reference: "NPC Circular No. 16-03",
        summary:
          "Establishes the 72-hour notification deadline (to NPC and affected data subjects) and the 5-day supplemental Full Report deadline.",
      },
    ],
    compliantNextSteps: [
      "Triage CIA impact, SPI involvement, and affected data-subject count immediately with the DPO.",
      "Preserve immutable audit logs and contain the affected credential, device, or access path.",
      "File initial DBNMS notification within 72 hours and submit the Full Report within 5 days.",
    ],
    escalationNote:
      "Engage your Data Protection Officer (DPO) and privacy counsel immediately; never delay notification to wait for complete forensics.",
  },
  {
    domain: "PRIVACY_BREACH",
    code: "405_AUDIT_LOG_IMMUTABLE",
    title: "Append-Only Immutable Audit Trail",
    shortDescription:
      "Blocks UPDATE and DELETE on `audit_logs` via grants and DB trigger.",
    plainLanguageSummary:
      "Security and compliance audit logs are strictly append-only. Neither application users nor runtime database roles may alter or erase historical audit entries.",
    whyBlockedOrFlagged:
      "An `UPDATE` or `DELETE` attempt targeted `public.audit_logs`, violating least-privilege revokes and `trg_audit_logs_immutable`.",
    statutoryCitations: [
      {
        reference: "NPC Circular No. 2023-06, Sec. 29",
        summary:
          "Requires verifiable, tamper-resistant security event logs supporting accountability and breach investigations.",
      },
      {
        reference: "RA 10173 Sec. 20(c)",
        summary:
          "Mandates organizational, physical, and technical safeguards protecting integrity of processing records.",
      },
    ],
    compliantNextSteps: [
      "Record corrections or clarifying context as a new append-only audit event rather than modifying history.",
      "Export signed audit extracts from `/compliance` for external regulators or auditors.",
    ],
    escalationNote:
      "Treat unexpected audit-tamper attempts as high-priority security incidents escalated to the DPO and Security Lead.",
  },
  {
    domain: "PRIVACY_BREACH",
    code: "NPC_ADV_2026_ASIR_DBNMS",
    title: "Annual DBNMS / ASIR Reporting & Zero-Incident Filing",
    shortDescription:
      "Annual Jan 1–Dec 31 summary packet due March 31 (including zero-incident declarations).",
    plainLanguageSummary:
      "Personal Information Controllers must file an Annual Security Incident Report (ASIR) via the NPC Data Breach Notification Management System (DBNMS) covering Jan 1–Dec 31 — even when zero security incidents occurred during the calendar year.",
    whyBlockedOrFlagged:
      "Clarifies the March 31 annual filing cadence and why zero-incident years still generate a signed Zero-Incident ASIR Declaration Packet.",
    statutoryCitations: [
      {
        reference: "NPC Advisories No. 2026-02 & 2026-03",
        summary:
          "Mandate DBNMS portal submission of annual security incident summaries, including formal zero-incident declarations, by March 31.",
      },
    ],
    compliantNextSteps: [
      "Generate the Jan 1–Dec 31 DBNMS / ASIR packet inside `/compliance` prior to March 31.",
      "Reconcile incident CIA counts, SPI indicators, and remediation status with DPO records.",
      "Archive the generated manifest SHA-256 hash and filing confirmation reference.",
    ],
    escalationNote:
      "Confirm current NPC DBNMS submission templates and DPO registration status with privacy counsel prior to filing.",
  },
  {
    domain: "PRIVACY_BREACH",
    code: "NPC_CIRC_2026_01_AI_PIA",
    title: "NPC Circular No. 2026-01 AI PIA Governance",
    shortDescription:
      "Requires explicit Owner opt-in, scoped PIA attestation, zero training, and human review.",
    plainLanguageSummary:
      "Optional AI-assisted workflows stay disabled by default. Enabling them requires an Organization Owner (fresh AAL2 MFA) to record an immutable Privacy Impact Assessment (PIA) attesting zero training, permanent `HEALTH_PEME` exclusion, and mandatory human-in-the-loop review.",
    whyBlockedOrFlagged:
      "An AI-assisted endpoint was invoked without `org_ai_features_enabled = true`, without an `ACTIVE` PIA, or for a scope not authorized by the active PIA.",
    statutoryCitations: [
      {
        reference: "NPC Circular No. 2026-01",
        summary:
          "Requires PIA accountability, transparency notices, strict purpose scoping, non-training/data-minimization safeguards, and human oversight for AI-assisted processing.",
      },
      {
        reference: "RA 10173 Sec. 16 & Sec. 20",
        summary:
          "Guarantees data-subject transparency and accountability over automated or assisted processing.",
      },
    ],
    compliantNextSteps: [
      "Ask an active Organization Owner with fresh AAL2 verification to record or update the PIA under `/compliance`.",
      "Enable only the specific scopes covered by your DPO's signed PIA (`DOC_OCR_BLUR` and/or `COMPLIANCE_EXPLAINER`).",
      "Revoke the PIA immediately if vendor posture, scope, or DPO approval changes.",
    ],
    escalationNote:
      "Review annual PIA renewals at least 30 days before `pia_next_review_due_at` with your DPO.",
  },
  {
    domain: "PRIVACY_BREACH",
    code: "VAULT_PRESIGN_BURST_ANOMALY",
    title: "201 Vault Presigned Download Velocity Alert",
    shortDescription:
      "Detects more than 25 presigned GET downloads by one actor within 10 minutes.",
    plainLanguageSummary:
      "To mitigate bulk exfiltration or compromised HR accounts, Loombrace counts every capability-scoped presigned 201 download per actor over a rolling 10-minute window. Exceeding 25 downloads raises a security anomaly alert.",
    whyBlockedOrFlagged:
      "A single operator requested more than 25 presigned GET URLs for 201 documents within 10 minutes.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 20(c) & Sec. 25",
        summary:
          "Requires reasonable technical controls to detect unauthorized bulk access or exfiltration of personal data.",
      },
      {
        reference: "NPC Circular No. 16-03",
        summary:
          "Triggers immediate triage to determine whether anomalous access constitutes a notifiable breach.",
      },
    ],
    compliantNextSteps: [
      "Verify with the operator whether the burst reflects legitimate authorized audit activity (e.g., preparing a DOLE inspection).",
      "If unauthorized or unexplained, revoke active sessions, rotate credentials/MFA, and open a Security Incident for 72-hour breach assessment.",
    ],
    escalationNote:
      "Escalate unexplained bulk vault downloads to the DPO immediately to preserve NPC Circular No. 16-03 timelines.",
  },

  // ---- OFFBOARDING_PAYROLL ----
  {
    domain: "OFFBOARDING_PAYROLL",
    code: "DOLE_LA_06_20_FINAL_PAY_COE",
    title: "30-Day Final Pay & 3-Working-Day COE SLA",
    shortDescription:
      "Tracks DOLE Labor Advisory No. 06-20 deadlines after employee separation.",
    plainLanguageSummary:
      "Separated employees must generally receive their final pay within 30 calendar days from separation date (unless a shorter CBA/company policy applies) and a neutral Certificate of Employment (COE) within 3 working days from request.",
    whyBlockedOrFlagged:
      "Guides HR and managers on statutory post-separation payout and document issuance timelines.",
    statutoryCitations: [
      {
        reference: "DOLE Labor Advisory No. 06-20",
        summary:
          "Sets a 30-day ceiling for releasing final pay and a 3-working-day deadline for issuing a requested Certificate of Employment.",
      },
    ],
    compliantNextSteps: [
      "Complete IT asset, finance, manager handover, and HR clearances early inside the 30-day window.",
      "Issue neutral COEs stating employment dates and position within 3 working days without derogatory commentary.",
      "Document itemized deductions and final-pay computation clearly for employee receipt.",
    ],
    escalationNote:
      "Consult Philippine labor counsel before withholding any portion of final pay past 30 days for disputed accountabilities.",
  },
  {
    domain: "OFFBOARDING_PAYROLL",
    code: "409_UNRETURNED_ASSETS_BLOCKING_CLEARANCE",
    title: "Unreturned Company Assets Block Clearance",
    shortDescription:
      "Prevents clearing IT asset offboarding items while devices remain assigned.",
    plainLanguageSummary:
      "Offboarding IT asset clearance cannot transition to cleared while laptops, security keys, badges, or tracked equipment remain assigned or return-pending under the departing employee.",
    whyBlockedOrFlagged:
      "An attempt was made to clear an `IT_ASSETS` clearance step or finalize clearance while tracked custody rows remain unreturned.",
    statutoryCitations: [
      {
        reference: "DOLE Labor Advisory No. 06-20 & RA 10173 Sec. 20",
        summary:
          "Supports orderly accountability verification and device recovery protecting company and personal data before finalizing clearance.",
      },
    ],
    compliantNextSteps: [
      "Inspect and transition each device to `RETURNED` or documented `LOST_OR_DAMAGED` status inside Asset Custody.",
      "Obtain authorized waiver documentation if a recovery agreement applies.",
      "Complete the clearance item without delaying the statutory 30-day final pay assessment unreasonably.",
    ],
    escalationNote:
      "Obtain labor counsel review before offsetting unreturned asset valuations directly against final pay.",
  },
  {
    domain: "OFFBOARDING_PAYROLL",
    code: "409_KILL_SWITCH_REQUIRED_BEFORE_COMPLETE",
    title: "Access Kill-Switch Required Before Completion",
    shortDescription:
      "Requires revoking active sessions and memberships before closing offboarding.",
    plainLanguageSummary:
      "Closing an offboarding case requires first executing the access kill-switch so the departing employee's sessions, memberships, and privileged capabilities are formally terminated.",
    whyBlockedOrFlagged:
      "An attempt was made to mark an offboarding case `COMPLETED` while active access or sessions were not yet revoked.",
    statutoryCitations: [
      {
        reference: "ISO/IEC 27001 A.6.5 & A.5.18 / RA 10173 Sec. 20",
        summary:
          "Mandates timely revocation of access rights upon termination or separation to prevent post-employment unauthorized data access.",
      },
    ],
    compliantNextSteps: [
      "Run the Offboarding Kill-Switch from the case detail view to revoke sessions and deactivate memberships.",
      "Verify downstream SCIM/IdP deprovisioning and reassign any direct reports.",
      "Re-run completion only after revocation and final-pay clearance checks pass.",
    ],
    escalationNote:
      "For involuntary separations, coordinate IT kill-switch timing synchronously with written notice delivery.",
  },
  {
    domain: "OFFBOARDING_PAYROLL",
    code: "405_PAYROLL_FINALIZED_IMMUTABLE",
    title: "Finalized Payroll Items Immutable",
    shortDescription:
      "Locks finalized `payroll_items` permanently against silent edits or deletion.",
    plainLanguageSummary:
      "Once a payroll run is finalized, computed earnings, statutory contributions, withholding tax, and net pay lines are permanently locked to preserve accounting integrity and statutory auditability.",
    whyBlockedOrFlagged:
      "An `UPDATE` or `DELETE` attempted to mutate a finalized `payroll_items` record protected by `trg_payroll_items_finalized_immutable`.",
    statutoryCitations: [
      {
        reference: "DOLE DO 238-23 & EOPT Act (R.A. No. 11976)",
        summary:
          "Require accurate, unaltered payroll ledgers reconciling employee payslips, BIR withholding filings, and statutory remittances.",
      },
    ],
    compliantNextSteps: [
      "Record any retroactive adjustment or variance in the next open payroll period using an audited `payroll_adjustments` line.",
      "Export corrected reconciliation reports with clear cross-references to the finalized period ID.",
    ],
    escalationNote:
      "Coordinate post-finalization corrections affecting SSS, PhilHealth, Pag-IBIG, or BIR 2316 filings with your payroll accountant.",
  },
  {
    domain: "OFFBOARDING_PAYROLL",
    code: "PD851_THIRTEENTH_MONTH_PAY",
    title: "13th-Month Pay Obligation (P.D. No. 851)",
    shortDescription:
      "Tracks pro-rated basic-salary 13th-month accrual and Dec 24 payout deadline.",
    plainLanguageSummary:
      "Rank-and-file employees who worked at least 1 month during the calendar year are entitled to 13th-month pay equal to at least 1/12 of total basic salary earned, payable no later than December 24 (or pro-rated in final pay upon separation).",
    whyBlockedOrFlagged:
      "Provides statutory grounding for year-to-date 13th-month accrual and pro-rated separation payout calculations.",
    statutoryCitations: [
      {
        reference: "Presidential Decree No. 851 & DOLE Implementing Rules",
        summary:
          "Mandates 13th-month pay computed as total basic salary earned divided by 12, released on or before December 24 each year.",
      },
    ],
    compliantNextSteps: [
      "Verify basic salary vs. excluded allowances when auditing YTD 13th-month accruals.",
      "Include pro-rated 13th-month pay in separated employees' final pay within the 30-day SLA.",
      "Submit required DOLE annual compliance report by January 15 where applicable.",
    ],
    escalationNote:
      "Confirm whether specific commissions or allowances qualify as part of basic salary with Philippine labor counsel.",
  },

  // ---- ACCESS_RBAC ----
  {
    domain: "ACCESS_RBAC",
    code: "403_AAL2_MFA_REQUIRED",
    title: "AAL2 Multi-Factor Authentication Required",
    shortDescription:
      "Requires verified TOTP or Passkey MFA for privileged HR, vault, and compliance actions.",
    plainLanguageSummary:
      "Privileged accounts (`ORG_OWNER`, `PEOPLE_ADMIN`, `PLATFORM_SUPERADMIN`) and sensitive operations (201 vault inspection, PEME reads, AI governance, audit exports) require NIST SP 800-63B-4 AAL2 phishing-resistant or TOTP multi-factor verification.",
    whyBlockedOrFlagged:
      "The active session is authenticated at single-factor AAL1 rather than AAL2 MFA.",
    statutoryCitations: [
      {
        reference: "NIST SP 800-63B-4 AAL2",
        summary:
          "Specifies two-factor cryptographic or TOTP authentication with short idle timeouts for privileged access to sensitive records.",
      },
      {
        reference: "RA 10173 Sec. 20(c)",
        summary:
          "Requires strong technical authentication safeguards proportional to the sensitivity of 201 and health records.",
      },
    ],
    compliantNextSteps: [
      "Enroll a TOTP authenticator app or WebAuthn Passkey in your security settings.",
      "Complete `/mfa-verify` to upgrade the active session to AAL2 before retrying.",
    ],
    escalationNote:
      "Never disable MFA to bypass a deadline; contact an active Organization Owner for sanctioned account recovery.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "403_FRESH_REAUTH_REQUIRED",
    title: "Fresh Re-Authentication (<= 5 Minutes) Required",
    shortDescription:
      "High-impact owner actions require signing in or reverifying MFA within 5 minutes.",
    plainLanguageSummary:
      "High-consequence governance actions — including activating or revoking AI PIA attestations, changing owner continuity, or modifying SSO/SCIM — require fresh authentication completed within the last 5 minutes.",
    whyBlockedOrFlagged:
      "The current AAL2 session's authentication timestamp is older than 5 minutes.",
    statutoryCitations: [
      {
        reference: "OWASP ASVS 5.0.0 Level 2 & NIST SP 800-63B-4 AAL2",
        summary:
          "Recommends step-up re-authentication immediately prior to sensitive administrative or privacy-governance mutations.",
      },
    ],
    compliantNextSteps: [
      "Re-verify your password/TOTP or sign out and sign back in, then retry the governance action within 5 minutes.",
    ],
    escalationNote:
      "Ensure shared terminals are locked immediately after completing owner-level governance actions.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "403_PRIVILEGE_CEILING",
    title: "Privilege Ceiling Prevents Self-Escalation",
    shortDescription:
      "Actors cannot grant security groups ranked higher than their own rank.",
    plainLanguageSummary:
      "No administrator may delegate a permission group or capability ranked above their own authority level, nor elevate privileges beyond what their own membership holds.",
    whyBlockedOrFlagged:
      "An actor attempted to assign a target member to a group whose privilege rank exceeds the actor's rank.",
    statutoryCitations: [
      {
        reference: "OWASP ASVS 5.0.0 Level 2 (Least Privilege & Access Control)",
        summary:
          "Prevents vertical privilege escalation across delegated administration boundaries.",
      },
      {
        reference: "ISO/IEC 27001 A.5.15 & A.8.2",
        summary:
          "Requires strict containment of privileged access grants and delegated role assignments.",
      },
    ],
    compliantNextSteps: [
      "Assign only permission groups equal to or lower than your own authorized rank.",
      "Escalate owner or global-admin role promotions to an active Organization Owner.",
    ],
    escalationNote:
      "Report unexpected attempts to bypass rank ceilings to your Organization Owner and DPO.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "403_SELF_APPROVAL_BLOCKED",
    title: "Anti-Self-Approval Separation of Duties",
    shortDescription:
      "Blocks users from approving their own DTR exceptions, leave, or 201 documents.",
    plainLanguageSummary:
      "Separation of duties prevents any employee, manager, or HR administrator from approving, rejecting, or verifying their own DTR corrections, leave requests, 201 documents, or AI pre-check decisions.",
    whyBlockedOrFlagged:
      "The acting membership ID matched the target record's owner/employee membership ID.",
    statutoryCitations: [
      {
        reference: "OWASP ASVS 5.0.0 Level 2 & ISO/IEC 27001 A.5.3",
        summary:
          "Segregation of duties prevents single-actor fraud or unreviewed changes to sensitive timekeeping, payroll, and identity records.",
      },
    ],
    compliantNextSteps: [
      "Route the DTR exception, document verification, or approval to a peer HR administrator, your direct manager, or another Organization Owner.",
      "Record any supporting evidence neutrally on the request before handing it off.",
    ],
    escalationNote:
      "If only one reviewer exists in your organization unit, escalate to Global People Admin or promote a backup co-owner.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "403_OUT_OF_OU_SCOPE",
    title: "Organization Unit (OU) Subtree Isolation",
    shortDescription:
      "Restricts scoped HRBPs strictly to their assigned org unit materialized path.",
    plainLanguageSummary:
      "Scoped HR Business Partners (`ASSIGNED_OU`) may only inspect and administer employees, shifts, 201 documents, and probation plans located inside their assigned organization unit subtree (e.g., `/hq/operations/`).",
    whyBlockedOrFlagged:
      "The requested record belongs to an organization unit outside the acting member's authorized materialized path prefix.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 20(c) (Need-to-Know Minimization)",
        summary:
          "Limits HR access strictly to organizational units covered by operational responsibility.",
      },
      {
        reference: "OWASP ASVS 5.0.0 Level 2 (BOLA Defense)",
        summary:
          "Enforces server-side object-level authorization checks independently of UI filters.",
      },
    ],
    compliantNextSteps: [
      "Restrict queries and verifications to staff within your assigned organization unit.",
      "Route cross-department actions (such as Finance or Executive records) to a Global People Admin or Organization Owner.",
    ],
    escalationNote:
      "Request temporary cross-OU delegation only through an Organization Owner with an audited justification.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "403_OUT_OF_REPORTING_TREE",
    title: "Reporting-Tree Isolation for People Managers",
    shortDescription:
      "Limits People Managers to direct and indirect reports via `emp_reports_to_emp_id`.",
    plainLanguageSummary:
      "People Managers supervise only employees inside their direct and indirect reporting chain. Peer teams and unrelated departments remain inaccessible on team management endpoints.",
    whyBlockedOrFlagged:
      "The target employee does not descend from the acting manager in the organization's `emp_reports_to_emp_id` reporting hierarchy.",
    statutoryCitations: [
      {
        reference: "RA 10173 Sec. 20(c) & Least-Privilege Access",
        summary:
          "Protects employee personal data from horizontal browsing across unrelated reporting lines.",
      },
    ],
    compliantNextSteps: [
      "Manage shifts, DTR exceptions, and probation recommendations strictly for your direct and indirect reports.",
      "If a recent transfer has not updated reporting lines, ask HR to update `emp_reports_to_emp_id` in `/roster`.",
    ],
    escalationNote:
      "Cross-team shift coverage requires HR coordination rather than expanding manager access beyond reporting lines.",
  },
  {
    domain: "ACCESS_RBAC",
    code: "409_LAST_ORG_OWNER",
    title: "Multi-Owner Continuity Protection",
    shortDescription:
      "Prevents deleting, demoting, or deactivating the last active Organization Owner.",
    plainLanguageSummary:
      "Every tenant organization must retain at least one active Organization Owner to prevent permanent administrative lockout over billing, PIA governance, domain locks, and audit exports.",
    whyBlockedOrFlagged:
      "A mutation attempted to remove, demote, or deactivate the sole remaining active `ORG_OWNER` membership, blocked by `trg_protect_last_org_owner`.",
    statutoryCitations: [
      {
        reference: "ISO/IEC 27001 Business Continuity & Accountable Ownership",
        summary:
          "Guarantees uninterrupted accountable governance over tenant security and privacy controls.",
      },
    ],
    compliantNextSteps: [
      "Promote a trusted backup co-owner with verified AAL2 MFA to `ORG_OWNER` first.",
      "Verify at least two active owners remain before demoting or terminating the outgoing owner account.",
    ],
    escalationNote:
      "Maintain at least two active named Organization Owners (never shared role mailboxes) at all times.",
  },
];

export const GUARDRAIL_EXPLAINER_CATALOG: readonly GuardrailCatalogEntry[] =
  GUARDRAIL_KNOWLEDGE_MATRIX.map(
    ({ domain, code, title, shortDescription }) => ({
      domain,
      code,
      title,
      shortDescription,
    })
  );

// =============================================================================
// 2. Deep PII, Statutory ID, Email & Phone Scrubber
// =============================================================================

const EMAIL_ADDRESS_REGEX =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

// Carefully targets PH mobile (+63 9XX XXX XXXX / 09XX-XXX-XXXX),
// PH landline ((02) 8XXX-XXXX), and explicit international numbers with 10+ digits
// while leaving statutory references like "RA 10173", "DO 238-23", "22:00-06:00",
// and "A.M. No. 24-10-14-SC" completely untouched.
const PH_MOBILE_REGEX =
  /(?:\+?63[\s.-]?|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const PH_LANDLINE_REGEX =
  /\(\s*0\d{1,2}\s*\)[\s.-]?\d{3,4}[\s.-]?\d{4}\b/g;
const INTL_PHONE_REGEX =
  /\+\d{1,3}[\s.-]?(?:\(\d{2,4}\)[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}(?:[\s.-]?\d{2,4})?\b/g;

export function scrubPiiAndStatutoryIds(raw: string): string {
  return scrubRawStatutoryIdsFromText(raw)
    .replace(EMAIL_ADDRESS_REGEX, "[REDACTED_EMAIL]")
    .replace(PH_MOBILE_REGEX, "[REDACTED_PHONE]")
    .replace(PH_LANDLINE_REGEX, "[REDACTED_PHONE]")
    .replace(INTL_PHONE_REGEX, "[REDACTED_PHONE]");
}

/**
 * Recursively scrubs every string field inside `AiGuardrailExplanationJson`,
 * guarantees verbatim legal disclaimer preservation, and enforces
 * `zeroRawPiiGuarantee: true`.
 */
export function sanitizeGuardrailExplanationPayload(
  payload: AiGuardrailExplanationJson
): AiGuardrailExplanationJson {
  return {
    domain: scrubPiiAndStatutoryIds(String(payload.domain ?? "")).slice(0, 64),
    guardrailCode: scrubPiiAndStatutoryIds(
      String(payload.guardrailCode ?? "")
    ).slice(0, 96),
    guardrailTitle: scrubPiiAndStatutoryIds(
      String(payload.guardrailTitle ?? "")
    ).slice(0, 180),
    plainLanguageSummary: scrubPiiAndStatutoryIds(
      String(payload.plainLanguageSummary ?? "")
    ).slice(0, 1200),
    whyBlockedOrFlagged: scrubPiiAndStatutoryIds(
      String(payload.whyBlockedOrFlagged ?? "")
    ).slice(0, 1000),
    statutoryCitations: payload.statutoryCitations
      .map((entry) => ({
        reference: scrubPiiAndStatutoryIds(String(entry.reference ?? "")).slice(
          0,
          180
        ),
        summary: scrubPiiAndStatutoryIds(String(entry.summary ?? "")).slice(
          0,
          480
        ),
      }))
      .filter((entry) => entry.reference.length > 0 && entry.summary.length > 0)
      .slice(0, 10),
    tenantPolicyGrounding: payload.tenantPolicyGrounding
      .map((entry) => ({
        label: scrubPiiAndStatutoryIds(String(entry.label ?? "")).slice(0, 120),
        value: scrubPiiAndStatutoryIds(String(entry.value ?? "")).slice(0, 240),
      }))
      .filter((entry) => entry.label.length > 0 && entry.value.length > 0)
      .slice(0, 12),
    compliantNextSteps: payload.compliantNextSteps
      .map((step) => scrubPiiAndStatutoryIds(String(step ?? "")).slice(0, 360))
      .filter((step) => step.length > 0)
      .slice(0, 10),
    sanitizedQuestionNote:
      payload.sanitizedQuestionNote &&
      payload.sanitizedQuestionNote.trim().length > 0
        ? scrubPiiAndStatutoryIds(payload.sanitizedQuestionNote.trim()).slice(
            0,
            600
          )
        : null,
    legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
    escalationNote: scrubPiiAndStatutoryIds(
      String(payload.escalationNote ?? "")
    ).slice(0, 480),
    zeroRawPiiGuarantee: true,
  };
}

// =============================================================================
// 3. Clinical Health-SPI Detector (RA 10173 Sec. 26(b) Hard Wall)
// =============================================================================

const HEALTH_SPI_CLINICAL_PATTERNS: readonly RegExp[] = [
  /\bchest\s*x[\s-]?ray\b/i,
  /\burinalysis\b/i,
  /\bcbc\b/i,
  /\bcomplete\s+blood\s+count\b/i,
  /\bhbsag\b/i,
  /\bhepatitis\s*[abc]?\b/i,
  /\bhiv\b/i,
  /\btuberculosis\b/i,
  /\bptb\b/i,
  /\becg\b/i,
  /\bdrug\s+test\b/i,
  /\bpregnancy\s+test\b/i,
  /\blab(?:oratory)?\s+results?\b/i,
  /\bmedical\s+results?\b/i,
  /\bclinical\s+(?:findings?|results?|notes?|report|diagnosis)\b/i,
  /\bdiagnosis\b/i,
  /\bicd[\s-]?10\b/i,
  /\bprescription\b/i,
  /\bblood\s+(?:pressure|sugar|glucose)\b/i,
  /\bhemoglobin\b/i,
  /\bsputum\b/i,
  /\bpathology\b/i,
  /\bunfit\s+to\s+work\b/i,
  /\bfit\s+to\s+work\s+with\s+restrictions\b/i,
  /\bpositive\s+for\s+(?:tb|hiv|drugs?|hepatitis|pregnancy)\b/i,
  /\bmedical\s+certificate\s+result\b/i,
];

export function containsHealthSpiClinicalPayload(text: string): boolean {
  if (!text || text.trim().length === 0) return false;
  return HEALTH_SPI_CLINICAL_PATTERNS.some((pattern) => pattern.test(text));
}

// =============================================================================
// 4. Eligibility Guard (`assertComplianceExplainerEligible`)
// =============================================================================

export function assertComplianceExplainerEligible(
  input: ComplianceExplainerEligibilityInput
): void {
  if (input.orgAiFeaturesEnabled !== true) {
    throw new ComplianceExplainerError(
      403,
      "403_AI_FEATURES_DISABLED",
      "403 Forbidden (403_AI_FEATURES_DISABLED): Optional AI features are disabled for this organization. An Organization Owner must record an NPC Circular No. 2026-01 PIA attestation first."
    );
  }

  if (!input.hasActivePia) {
    throw new ComplianceExplainerError(
      403,
      "403_AI_PIA_REQUIRED",
      "403 Forbidden (403_AI_PIA_REQUIRED): An active NPC Circular No. 2026-01 PIA attestation is required before using the Compliance Guardrail Explainer."
    );
  }

  if (!input.piaEnabledScopes.includes("COMPLIANCE_EXPLAINER")) {
    throw new ComplianceExplainerError(
      403,
      "403_AI_PIA_SCOPE_REQUIRED",
      "403 Forbidden (403_AI_PIA_SCOPE_REQUIRED): The active NPC Circular No. 2026-01 PIA attestation does not authorize scope COMPLIANCE_EXPLAINER. Update active PIA scopes as ORG_OWNER first."
    );
  }

  const normalizedCode = input.guardrailCode.trim().toUpperCase();
  if (!/^[A-Z0-9_]{3,96}$/.test(normalizedCode)) {
    throw new ComplianceExplainerError(
      422,
      "422_INVALID_GUARDRAIL_CODE",
      "422 Unprocessable Entity (422_INVALID_GUARDRAIL_CODE): Guardrail code must contain 3–96 uppercase alphanumeric or underscore characters."
    );
  }

  // Explaining the privacy boundary rule (`403_PEME_HEALTH_SPI_WALL` or
  // `403_AI_HEALTH_SPI_FORBIDDEN`) is explicitly allowed when zero clinical data
  // is present. Clinical/diagnostic content is always blocked.
  if (
    input.referencesHealthSpiClinicalData === true ||
    normalizedCode === "HEALTH_PEME" ||
    containsHealthSpiClinicalPayload(input.questionNote ?? "")
  ) {
    throw new ComplianceExplainerError(
      403,
      "403_AI_HEALTH_SPI_FORBIDDEN",
      "403 Forbidden (403_AI_HEALTH_SPI_FORBIDDEN): Clinical PEME results, medical diagnoses, and health-sensitive SPI payloads are permanently excluded from AI processing under RA 10173 Sec. 26(b). Only general privacy access rules (e.g., 403_PEME_HEALTH_SPI_WALL) may be explained without clinical data."
    );
  }
}

// =============================================================================
// 5. Context Fingerprint & Tenant Policy Grounding Builder
// =============================================================================

export function computeExplainerContextFingerprint(params: {
  readonly domain: AiGuardrailDomain;
  readonly guardrailCode: string;
  readonly sanitizedQuestionNote: string | null;
  readonly tenantPolicyContext: TenantExplainerPolicyContext;
}): string {
  const canonical = JSON.stringify({
    domain: params.domain,
    guardrailCode: params.guardrailCode.trim().toUpperCase(),
    sanitizedQuestionNote: params.sanitizedQuestionNote ?? "",
    orgJurisdiction: params.tenantPolicyContext.orgJurisdiction,
    orgDefaultTimezone: params.tenantPolicyContext.orgDefaultTimezone,
    orgEmailPolicy: params.tenantPolicyContext.orgEmailPolicy,
    shiftPolicyName: params.tenantPolicyContext.shiftPolicyName,
    mealMinMins: params.tenantPolicyContext.mealMinMins,
    mealMaxOffsetMins: params.tenantPolicyContext.mealMaxOffsetMins,
    shortBreakMins: params.tenantPolicyContext.shortBreakMins,
    shortBreakCount: params.tenantPolicyContext.shortBreakCount,
    shiftPromptMode: params.tenantPolicyContext.shiftPromptMode,
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function buildTenantPolicyGrounding(
  domain: AiGuardrailDomain,
  ctx: TenantExplainerPolicyContext
): readonly { readonly label: string; readonly value: string }[] {
  const mealTypeNote =
    ctx.mealMinMins < 60
      ? `${ctx.mealMinMins} min (shortened — must be paid under Sec. 7)`
      : `${ctx.mealMinMins} min (duty-free meal floor)`;

  const baseGrounding: { readonly label: string; readonly value: string }[] = [
    {
      label: "Organization Jurisdiction",
      value:
        ctx.orgJurisdiction === "PH"
          ? "Philippines (Labor Code & RA 10173)"
          : "Global Remote Policy",
    },
    {
      label: "Default Timezone",
      value: ctx.orgDefaultTimezone,
    },
  ];

  if (domain === "ATTENDANCE_BREAK") {
    baseGrounding.push(
      { label: "Active Default Shift Policy", value: ctx.shiftPolicyName },
      { label: "Configured Meal Break Floor", value: mealTypeNote },
      {
        label: "5th-Hour Meal Start Ceiling",
        value: `${ctx.mealMaxOffsetMins} min from shift start (max 300 min)`,
      },
      {
        label: "Short Paid Breaks",
        value: `${ctx.shortBreakCount} × ${ctx.shortBreakMins} min (locked paid, 5–20 min band)`,
      },
      {
        label: "NSD Window",
        value: `22:00–06:00 local (${ctx.orgDefaultTimezone})`,
      },
      { label: "Prompt Mode", value: ctx.shiftPromptMode }
    );
  } else if (domain === "ACCESS_RBAC") {
    baseGrounding.push({
      label: "Accountable Email Policy",
      value: ctx.orgEmailPolicy,
    });
    baseGrounding.push({
      label: "Privileged Auth Baseline",
      value: "NIST SP 800-63B-4 AAL2 (fresh <= 5 min for owner controls)",
    });
  } else if (domain === "PROBATION") {
    baseGrounding.push({
      label: "Statutory Ceiling",
      value:
        ctx.orgJurisdiction === "PH"
          ? "180 calendar days (Labor Code Art. 296)"
          : "Configured template ceiling",
    });
  } else if (domain === "VAULT_RETENTION") {
    baseGrounding.push({
      label: "Retention Tiers Active",
      value: "3y DOLE · 4y Civil · 5y BIR (EOPT) · 20y SSS",
    });
    baseGrounding.push({
      label: "Health SPI Isolation",
      value: "HEALTH_PEME locked to AAL2 vault.health_peme.read (zero AI)",
    });
  } else if (domain === "ESIGN_NOTARIZATION") {
    baseGrounding.push({
      label: "Signature Routing",
      value: "Tier-1 native RA 8792 vs. Tier-2 SC-Accredited ENF handoff",
    });
  } else if (domain === "PRIVACY_BREACH") {
    baseGrounding.push({
      label: "Breach & Filing Clocks",
      value: "72h NPC notice · 5d Full Report · Annual ASIR due March 31",
    });
    baseGrounding.push({
      label: "AI Governance Posture",
      value: "Opt-in only · NPC Circular No. 2026-01 PIA enforced",
    });
  } else if (domain === "OFFBOARDING_PAYROLL") {
    baseGrounding.push({
      label: "Separation SLAs",
      value: "30-day Final Pay · 3-working-day neutral COE (DOLE LA 06-20)",
    });
    baseGrounding.push({
      label: "Active Shift Timezone",
      value: ctx.orgDefaultTimezone,
    });
  }

  return baseGrounding;
}

const DOMAIN_FALLBACK_SUMMARIES: Readonly<
  Record<
    AiGuardrailDomain,
    {
      readonly title: string;
      readonly summary: string;
      readonly citations: readonly GuardrailCitation[];
      readonly nextSteps: readonly string[];
      readonly escalationNote: string;
    }
  >
> = {
  ATTENDANCE_BREAK: {
    title: "Attendance & Statutory Break Guardrail",
    summary:
      "Enforces Philippine Labor Code Art. 85/86 and Omnibus Rules Book III Rule I Sec. 7 break, meal, and Night Shift Differential rules using your organization's active shift policy.",
    citations: [
      {
        reference: "Labor Code Art. 85 & Art. 86",
        summary:
          "Establishes 60-minute duty-free meal floors and 22:00–06:00 local NSD pay rules.",
      },
      {
        reference: "Omnibus Rules Book III Rule I Sec. 7",
        summary:
          "Locks 5–20 minute short breaks as paid and governs HR-only 20–59 minute paid shortened meals.",
      },
    ],
    nextSteps: [
      "Review your organization's active default shift policy in /operations.",
      "Route shortened-meal exceptions to authorized HR leadership with a documented statutory ground.",
    ],
    escalationNote:
      "Consult Philippine labor counsel for non-standard continuous shift designs.",
  },
  PROBATION: {
    title: "Probationary Employment Guardrail",
    summary:
      "Protects security of tenure and due process under Labor Code Art. 296 by enforcing Day-1 standards immutability, 180-day ceilings, and bilateral extension proof.",
    citations: [
      {
        reference: "Labor Code Art. 296 & Sameer Overseas v. Cabiles",
        summary:
          "Requires known Day-1 criteria and timely written decisions within the 180-day cap.",
      },
    ],
    nextSteps: [
      "Verify sealed Day-1 criteria and milestone evaluations inside /probation.",
      "Obtain signed bilateral documentation before expiry for any qualifying extension.",
    ],
    escalationNote:
      "Escalate approaching or past-ceiling plans to HR leadership and labor counsel.",
  },
  VAULT_RETENTION: {
    title: "201 Vault Retention & Health SPI Guardrail",
    summary:
      "Protects employee 201 recordkeeping under DOLE DO 238-23, EOPT Act RA 11976, RA 11199, and RA 10173 health SPI minimization.",
    citations: [
      {
        reference: "DOLE DO 238-23 Sec. 4 & RA 10173 Sec. 26(b)",
        summary:
          "Establishes 3-year minimum recordkeeping and strict Sensitive Personal Information isolation.",
      },
    ],
    nextSteps: [
      "Check retention expiry dates and Legal Hold status in /vault before any disposal.",
      "Restrict HEALTH_PEME verification strictly to AAL2-verified HR accounts.",
    ],
    escalationNote:
      "Engage your DPO before altering retention holds or responding to regulatory requests.",
  },
  ESIGN_NOTARIZATION: {
    title: "Electronic Signature & ENF Guardrail",
    summary:
      "Separates native RA 8792 Tier-1 electronic signatures from notarized Tier-2 instruments governed by Supreme Court A.M. No. 24-10-14-SC.",
    citations: [
      {
        reference: "RA 8792 & SC A.M. No. 24-10-14-SC",
        summary:
          "Distinguishes internal e-signed records from notarized instruments requiring SC-accredited ENF execution.",
      },
    ],
    nextSteps: [
      "Check whether the template sets `tpl_requires_notarization = true`.",
      "Archive returned notarized PDF/A files with commission and eDST references.",
    ],
    escalationNote:
      "Confirm notarization requirements with Philippine legal counsel prior to execution.",
  },
  PRIVACY_BREACH: {
    title: "Data Privacy & Audit Governance Guardrail",
    summary:
      "Enforces RA 10173 breach readiness, append-only audit logs, annual DBNMS/ASIR reporting, and NPC Circular No. 2026-01 AI governance.",
    citations: [
      {
        reference: "RA 10173 & NPC Circular No. 16-03 / 2023-06 / 2026-01",
        summary:
          "Governs 72-hour breach reporting, immutable audit trails, and scoped AI PIA oversight.",
      },
    ],
    nextSteps: [
      "Review incident timelines and PIA scope controls under /compliance.",
      "Coordinate any notifiable breach triage immediately with your DPO.",
    ],
    escalationNote:
      "Consult your DPO and privacy counsel for formal regulatory notifications.",
  },
  OFFBOARDING_PAYROLL: {
    title: "Offboarding, Final Pay & Payroll Guardrail",
    summary:
      "Enforces DOLE LA 06-20 timelines, asset accountability, session kill-switch sequencing, finalized payroll immutability, and PD 851 13th-month rules.",
    citations: [
      {
        reference: "DOLE Labor Advisory No. 06-20 & P.D. No. 851",
        summary:
          "Establishes 30-day final pay, 3-working-day COE issuance, and 13th-month pay obligations.",
      },
    ],
    nextSteps: [
      "Complete asset recovery and kill-switch revocation before closing offboarding cases.",
      "Use audited adjustment lines rather than editing finalized payroll items.",
    ],
    escalationNote:
      "Consult labor counsel before withholding final pay past the 30-day statutory window.",
  },
  ACCESS_RBAC: {
    title: "Access Control & Separation-of-Duties Guardrail",
    summary:
      "Enforces NIST SP 800-63B-4 AAL2 MFA, Privilege Ceiling, Anti-Self-Approval, OU/reporting-tree isolation, and Multi-Owner Continuity.",
    citations: [
      {
        reference: "OWASP ASVS 5.0.0 Level 2 & NIST SP 800-63B-4 AAL2",
        summary:
          "Protects sensitive employee records via least-privilege server-side authorization and strong MFA.",
      },
    ],
    nextSteps: [
      "Confirm your active session holds AAL2 MFA and required capability/OU scope.",
      "Route self-owned requests or out-of-scope records to an independent authorized reviewer.",
    ],
    escalationNote:
      "Escalate access exceptions to an active Organization Owner with an audited business justification.",
  },
};

export function buildDeterministicGuardrailExplanation(
  input: DeterministicExplainerInput
): DeterministicExplainerResult {
  const normalizedCode = input.guardrailCode.trim().toUpperCase();
  const sanitizedQuestionNote =
    input.questionNote && input.questionNote.trim().length > 0
      ? scrubPiiAndStatutoryIds(input.questionNote.trim()).slice(0, 600)
      : null;

  const entry = GUARDRAIL_KNOWLEDGE_MATRIX.find(
    (item) =>
      item.domain === input.domain && item.code.toUpperCase() === normalizedCode
  );
  const tenantPolicyGrounding = buildTenantPolicyGrounding(
    input.domain,
    input.tenantPolicyContext
  );

  let rawExplanation: AiGuardrailExplanationJson;

  if (entry) {
    const contextTail =
      input.domain === "ATTENDANCE_BREAK"
        ? ` Your organization's current default policy ("${input.tenantPolicyContext.shiftPolicyName}") enforces a ${input.tenantPolicyContext.mealMinMins}-minute meal floor, a ${input.tenantPolicyContext.mealMaxOffsetMins}-minute 5th-hour offset ceiling, and ${input.tenantPolicyContext.shortBreakCount} × ${input.tenantPolicyContext.shortBreakMins}-minute paid short breaks in ${input.tenantPolicyContext.orgDefaultTimezone}.`
        : input.domain === "ACCESS_RBAC"
          ? ` Your organization's accountable email policy is currently ${input.tenantPolicyContext.orgEmailPolicy}.`
          : "";

    rawExplanation = {
      domain: entry.domain,
      guardrailCode: entry.code,
      guardrailTitle: entry.title,
      plainLanguageSummary: `${entry.plainLanguageSummary}${contextTail}`,
      whyBlockedOrFlagged: entry.whyBlockedOrFlagged,
      statutoryCitations: entry.statutoryCitations,
      tenantPolicyGrounding,
      compliantNextSteps: entry.compliantNextSteps,
      sanitizedQuestionNote,
      legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
      escalationNote: entry.escalationNote,
      zeroRawPiiGuarantee: true,
    };
  } else {
    const fallback = DOMAIN_FALLBACK_SUMMARIES[input.domain];
    rawExplanation = {
      domain: input.domain,
      guardrailCode: normalizedCode,
      guardrailTitle: `${fallback.title} (${normalizedCode})`,
      plainLanguageSummary: fallback.summary,
      whyBlockedOrFlagged: `Loombrace applied domain guardrail ${normalizedCode} under ${AI_GUARDRAIL_DOMAIN_LABELS[input.domain]} to preserve statutory compliance and tenant isolation.`,
      statutoryCitations: fallback.citations,
      tenantPolicyGrounding,
      compliantNextSteps: fallback.nextSteps,
      sanitizedQuestionNote,
      legalDisclaimer: COMPLIANCE_LEGAL_DISCLAIMER,
      escalationNote: fallback.escalationNote,
      zeroRawPiiGuarantee: true,
    };
  }

  const sanitized = sanitizeGuardrailExplanationPayload(rawExplanation);
  const contextFingerprint = computeExplainerContextFingerprint({
    domain: input.domain,
    guardrailCode: normalizedCode,
    sanitizedQuestionNote: sanitized.sanitizedQuestionNote,
    tenantPolicyContext: input.tenantPolicyContext,
  });

  return {
    explanation: sanitized,
    contextFingerprint,
    sanitizedQuestionNote: sanitized.sanitizedQuestionNote,
  };
}
