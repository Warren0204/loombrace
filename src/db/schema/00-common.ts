import { sql } from "drizzle-orm";
import {
  pgEnum,
  pgPolicy,
  pgRole,
  timestamp,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Least-privileged runtime PostgreSQL role (NOLOGIN, NOBYPASSRLS, NOSUPERUSER).
 * Provisioned idempotently by `docker/postgres/init-roles.sql`.
 */
export const loombraceAppRole = pgRole("loombrace_app").existing();

/**
 * Standard UTC timestamp column builder (`timestamptz(3)`).
 */
export const utcTimestamp = (columnName: string) =>
  timestamp(columnName, { withTimezone: true, precision: 3 });

/**
 * Standard tenant-isolation RLS policy applied to all 27 tenant-scoped tables.
 * Enforces strict default-deny unless `app.bypass_rls = 'on'` (superadmin context)
 * or `app.organization_id` matches the row's organization UUID column.
 */
export function tenantIsolationPolicy(
  tableName: string,
  orgIdCol: AnyPgColumn
) {
  const predicate = sql`current_setting('app.bypass_rls', true) = 'on' OR ${orgIdCol} = nullif(current_setting('app.organization_id', true), '')::uuid`;

  return pgPolicy(`rls_${tableName}_tenant_isolation`, {
    as: "permissive",
    for: "all",
    to: loombraceAppRole,
    using: predicate,
    withCheck: predicate,
  });
}

// =============================================================================
// 24 Canonical PostgreSQL Enums
// =============================================================================

export const jurisdictionEnum = pgEnum("enum_org_jurisdiction", [
  "PH",
  "GLOBAL",
]);

export const emailPolicyEnum = pgEnum("enum_org_email_policy", [
  "CORPORATE_DOMAIN_ONLY",
  "PERSONAL_EMAIL_MFA_REQUIRED",
]);

export const entitlementStatusEnum = pgEnum("enum_ent_status", [
  "SANDBOX",
  "TRIAL_ACTIVE",
  "GUIDED_PILOT",
  "SUBSCRIBED_ACTIVE",
  "PAST_DUE_GRACE",
  "READ_ONLY_ARCHIVE",
  "SUSPENDED",
]);

export const billingProviderEnum = pgEnum("enum_sub_provider", [
  "HITPAY",
  "PADDLE",
  "OFFLINE_INVOICE",
]);

export const accessLevelEnum = pgEnum("enum_mem_access_level", [
  "ORG_OWNER",
  "PEOPLE_ADMIN",
  "PEOPLE_MANAGER",
  "EMPLOYEE",
  "PRE_BOARDING",
]);

export const membershipStatusEnum = pgEnum("enum_mem_status", [
  "INVITED",
  "ACTIVE",
  "SUSPENDED",
  "TERMINATED",
]);

export const scopeTypeEnum = pgEnum("enum_mgs_scope_type", [
  "ALL",
  "ASSIGNED_OU",
  "DIRECT_AND_INDIRECT",
  "DIRECT_ONLY",
  "SELF",
]);

export const employmentTypeEnum = pgEnum("enum_emp_type", [
  "PROBATIONARY",
  "REGULAR",
  "PROJECT_FIXED",
  "CONTRACTOR",
]);

export const employeeLifecycleEnum = pgEnum("enum_emp_lifecycle", [
  "PRE_BOARDING",
  "READY_FOR_DAY1",
  "ACTIVE",
  "TERMINATED",
]);

export const itTicketStatusEnum = pgEnum("enum_itp_status", [
  "QUEUED",
  "SENT",
  "FULFILLED",
  "CANCELLED",
]);

export const docCategoryEnum = pgEnum("enum_doc_category", [
  "GOV_SSS",
  "GOV_PHILHEALTH",
  "GOV_PAGIBIG",
  "GOV_TIN_BIR1902",
  "GOV_BIR2316",
  "GOV_PSA",
  "GOV_NBI",
  "HEALTH_PEME",
  "CONTRACT_OFFER",
  "DAY1_STANDARDS",
  "NDA_IP",
  "PRIVACY_CONSENT",
  "HANDBOOK_POLICY",
  "PROBATION_EVAL",
  "PROBATION_EXTENSION",
  "NOTARIZED_ENF_DOC",
  "GLOBAL_TAX_ID",
  "GLOBAL_RTW_ID",
  "PAYSLIP",
  "PERFORMANCE_REVIEW",
  "CERTIFICATE_OF_EMPLOYMENT",
  "OTHER",
]);

export const docStatusEnum = pgEnum("enum_doc_status", [
  "PENDING",
  "SUBMITTED",
  "NEEDS_RESUBMISSION",
  "WAIVED",
  "VERIFIED",
  "DISPOSED",
]);

export const retentionClassEnum = pgEnum("enum_doc_retention_class", [
  "LABOR_DOLE_3Y",
  "CIVIL_CONTRACT_4Y",
  "TAX_BIR_5Y",
  "SSS_CONTRIBUTION_20Y",
]);

export const avScanStatusEnum = pgEnum("enum_doc_av_status", [
  "PENDING",
  "CLEAN",
  "INFECTED",
  "QUARANTINED",
]);

export const esignStatusEnum = pgEnum("enum_esg_status", [
  "SENT",
  "VIEWED",
  "SIGNED",
  "VOIDED",
]);

export const breakTypeEnum = pgEnum("enum_brk_type", [
  "MEAL_REGULAR_UNPAID",
  "MEAL_SHORTENED_PAID",
  "SHORT_BREAK_PAID",
]);

export const presenceStatusEnum = pgEnum("enum_att_presence", [
  "OFF_SHIFT",
  "WORKING",
  "ON_SHORT_BREAK",
  "ON_MEAL_BREAK",
  "OVERBREAK",
]);

export const promptModeEnum = pgEnum("enum_pol_prompt_mode", [
  "GUIDED",
  "STRICT",
]);

export const milestoneTypeEnum = pgEnum("enum_evl_milestone_type", [
  "CHECK_IN",
  "FORMAL_EVALUATION",
]);

export const evalRecommendationEnum = pgEnum("enum_evl_recommendation", [
  "PASS",
  "COACHING_NEEDED",
  "RECOMMEND_REGULARIZATION",
  "RECOMMEND_NON_REGULARIZATION",
]);

export const probationOutcomeEnum = pgEnum("enum_evl_outcome", [
  "REGULARIZE",
  "CONTINUE_PROBATION",
  "EXTEND_PROBATION",
  "NON_REGULARIZE",
]);

export const incidentStatusEnum = pgEnum("enum_inc_status", [
  "TRIAGE",
  "INVESTIGATING",
  "NPC_NOTIFIED",
  "CONTAINED",
  "CLOSED",
]);

export const auditActorTypeEnum = pgEnum("enum_aud_actor_type", [
  "HUMAN",
  "SYSTEM",
  "AI_ASSISTED",
]);

export const outboxStatusEnum = pgEnum("enum_obx_status", [
  "PENDING",
  "PROCESSING",
  "COMPLETED",
  "FAILED_RETRY",
  "DEAD_LETTER",
  "QUOTA_EXCEEDED",
]);

export const leaveCategoryEnum = pgEnum("enum_lvp_category", [
  "PH_SIL",
  "VACATION",
  "SICK",
  "PH_MATERNITY",
  "PH_PATERNITY",
  "PH_SOLO_PARENT",
  "PH_VAWC",
  "PH_MAGNA_CARTA",
  "UNPAID_LWOP",
  "GLOBAL_PTO",
  "OTHER",
]);

export const leaveAccrualMethodEnum = pgEnum("enum_lvp_accrual_method", [
  "ANNUAL_GRANT",
  "MONTHLY_ACCRUAL",
  "STATUTORY_EVENT",
]);

export const leaveRequestStatusEnum = pgEnum("enum_lvr_status", [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
]);

export const leaveLedgerTypeEnum = pgEnum("enum_lvl_entry_type", [
  "ANNUAL_GRANT",
  "MONTHLY_ACCRUAL",
  "CARRY_OVER",
  "REQUEST_HOLD",
  "REQUEST_RELEASE",
  "REQUEST_DEDUCT",
  "SIL_MONETIZATION",
  "HR_ADJUSTMENT",
]);

export const payrollPayFrequencyEnum = pgEnum("enum_prp_pay_frequency", [
  "SEMI_MONTHLY",
  "MONTHLY",
]);

export const payrollStatutoryHalfEnum = pgEnum("enum_prp_statutory_half", [
  "FIRST_HALF",
  "SECOND_HALF",
  "FULL_MONTH",
]);

export const payrollPeriodStatusEnum = pgEnum("enum_prp_status", [
  "DRAFT",
  "COMPUTED",
  "APPROVED",
  "FINALIZED",
]);

export const payrollAdjustmentKindEnum = pgEnum("enum_pra_kind", [
  "TAXABLE_EARNING",
  "NON_TAXABLE_ALLOWANCE",
  "SIL_CASH_CONVERSION",
  "THIRTEENTH_MONTH_PAYOUT",
  "LOAN_DEDUCTION",
  "OTHER_DEDUCTION",
]);

export const perfCycleKindEnum = pgEnum("enum_pcy_kind", [
  "ANNUAL",
  "SEMI_ANNUAL",
  "QUARTERLY",
  "CUSTOM",
]);

export const perfCycleStatusEnum = pgEnum("enum_pcy_status", [
  "DRAFT",
  "GOAL_SETTING",
  "SELF_REVIEW",
  "MANAGER_REVIEW",
  "CALIBRATION",
  "CLOSED",
]);

export const perfGoalKindEnum = pgEnum("enum_pgl_kind", [
  "OKR",
  "KPI",
  "COMPETENCY",
]);

export const perfGoalStatusEnum = pgEnum("enum_pgl_status", [
  "DRAFT",
  "ACTIVE",
  "LOCKED",
  "COMPLETED",
  "CANCELLED",
]);

export const perfReviewStatusEnum = pgEnum("enum_prv_status", [
  "NOT_STARTED",
  "SELF_SUBMITTED",
  "MANAGER_SUBMITTED",
  "CALIBRATED",
  "ACKNOWLEDGED",
]);

export const perfRatingBandEnum = pgEnum("enum_prv_rating_band", [
  "EXCEEDS_EXPECTATIONS",
  "MEETS_EXPECTATIONS",
  "PARTIALLY_MEETS",
  "NEEDS_IMPROVEMENT",
]);

export const assetCategoryEnum = pgEnum("enum_ast_category", [
  "LAPTOP",
  "MONITOR",
  "ACCESS_BADGE",
  "HARDWARE_SECURITY_KEY",
  "MOBILE_DEVICE",
  "PERIPHERAL",
  "OTHER",
]);

export const assetStatusEnum = pgEnum("enum_ast_status", [
  "AVAILABLE",
  "ASSIGNED",
  "RETURN_PENDING",
  "RETURNED",
  "LOST_OR_DAMAGED",
  "RETIRED",
]);

export const offboardingReasonEnum = pgEnum("enum_ofb_reason", [
  "VOLUNTARY_RESIGNATION",
  "INVOLUNTARY_TERMINATION",
  "END_OF_CONTRACT",
  "PROBATION_NON_REGULARIZATION",
  "RETIREMENT",
  "MUTUAL_SEPARATION",
]);

export const offboardingCaseStatusEnum = pgEnum("enum_ofb_status", [
  "INITIATED",
  "IN_CLEARANCE",
  "CLEARED_FOR_FINAL_PAY",
  "COMPLETED",
  "CANCELLED",
]);

export const clearanceDepartmentEnum = pgEnum("enum_clr_department", [
  "IT_ASSETS",
  "FINANCE",
  "MANAGER_HANDOVER",
  "HR_DOCUMENTS",
]);

export const clearanceItemStatusEnum = pgEnum("enum_clr_status", [
  "PENDING",
  "CLEARED",
  "WAIVED",
  "BLOCKED",
]);

export const ssoProtocolEnum = pgEnum("enum_idp_protocol", [
  "OIDC",
  "SAML_2_0",
]);

export const ssoProviderStatusEnum = pgEnum("enum_idp_status", [
  "DRAFT",
  "ACTIVE",
  "DISABLED",
]);

export const scimTokenStatusEnum = pgEnum("enum_scm_status", [
  "ACTIVE",
  "REVOKED",
  "EXPIRED",
]);

export const scimResourceTypeEnum = pgEnum("enum_scl_resource_type", [
  "USER",
  "GROUP",
]);

export const aiPiaStatusEnum = pgEnum("enum_pia_status", [
  "ACTIVE",
  "REVOKED",
]);

export const aiFeatureScopeEnum = pgEnum("enum_aig_feature_scope", [
  "DOC_OCR_BLUR",
  "COMPLIANCE_EXPLAINER",
  "ANOMALY_DIGEST",
  "HANDBOOK_RAG",
]);

export const aiQualityGradeEnum = pgEnum("enum_aip_quality_grade", [
  "CLEAR",
  "BORDERLINE",
  "BLURRY",
  "UNREADABLE",
]);

export const aiPrecheckDecisionEnum = pgEnum("enum_aip_decision", [
  "PENDING_REVIEW",
  "HUMAN_ACCEPTED",
  "HUMAN_DISMISSED",
  "SUPERSEDED",
]);

export const aiGuardrailDomainEnum = pgEnum("enum_aig_domain", [
  "ATTENDANCE_BREAK",
  "PROBATION",
  "VAULT_RETENTION",
  "ESIGN_NOTARIZATION",
  "PRIVACY_BREACH",
  "OFFBOARDING_PAYROLL",
  "ACCESS_RBAC",
]);

export const aiExplainerFeedbackEnum = pgEnum("enum_aie_feedback", [
  "UNREVIEWED",
  "HELPFUL",
  "FLAGGED_FOR_LEGAL_REVIEW",
]);

export const aiAnomalyDigestScopeEnum = pgEnum("enum_aid_scope", [
  "ALL",
  "PROBATION",
  "ATTENDANCE",
]);

export const aiAnomalyDigestStatusEnum = pgEnum("enum_aid_status", [
  "DRAFT",
  "APPROVED_DISPATCHED",
  "DISMISSED",
  "SUPERSEDED",
]);

export const aiHandbookDocStatusEnum = pgEnum("enum_ahd_status", [
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
]);

export const aiHandbookAudienceEnum = pgEnum("enum_ahd_audience", [
  "ALL_ACTIVE_STAFF",
  "MANAGERS_AND_HR",
  "HR_ONLY",
]);

export const aiHandbookFeedbackEnum = pgEnum("enum_ahq_feedback", [
  "UNREVIEWED",
  "HELPFUL",
  "FLAGGED_FOR_HR_REVIEW",
]);
