CREATE TYPE "public"."enum_mem_access_level" AS ENUM('ORG_OWNER', 'PEOPLE_ADMIN', 'PEOPLE_MANAGER', 'EMPLOYEE', 'PRE_BOARDING');--> statement-breakpoint
CREATE TYPE "public"."enum_aud_actor_type" AS ENUM('HUMAN', 'SYSTEM', 'AI_ASSISTED');--> statement-breakpoint
CREATE TYPE "public"."enum_doc_av_status" AS ENUM('PENDING', 'CLEAN', 'INFECTED', 'QUARANTINED');--> statement-breakpoint
CREATE TYPE "public"."enum_sub_provider" AS ENUM('HITPAY', 'PADDLE', 'OFFLINE_INVOICE');--> statement-breakpoint
CREATE TYPE "public"."enum_brk_type" AS ENUM('MEAL_REGULAR_UNPAID', 'MEAL_SHORTENED_PAID', 'SHORT_BREAK_PAID');--> statement-breakpoint
CREATE TYPE "public"."enum_doc_category" AS ENUM('GOV_SSS', 'GOV_PHILHEALTH', 'GOV_PAGIBIG', 'GOV_TIN_BIR1902', 'GOV_BIR2316', 'GOV_PSA', 'GOV_NBI', 'HEALTH_PEME', 'CONTRACT_OFFER', 'DAY1_STANDARDS', 'NDA_IP', 'PRIVACY_CONSENT', 'HANDBOOK_POLICY', 'PROBATION_EVAL', 'PROBATION_EXTENSION', 'NOTARIZED_ENF_DOC', 'GLOBAL_TAX_ID', 'GLOBAL_RTW_ID', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."enum_doc_status" AS ENUM('PENDING', 'SUBMITTED', 'NEEDS_RESUBMISSION', 'WAIVED', 'VERIFIED', 'DISPOSED');--> statement-breakpoint
CREATE TYPE "public"."enum_org_email_policy" AS ENUM('CORPORATE_DOMAIN_ONLY', 'PERSONAL_EMAIL_MFA_REQUIRED');--> statement-breakpoint
CREATE TYPE "public"."enum_emp_lifecycle" AS ENUM('PRE_BOARDING', 'READY_FOR_DAY1', 'ACTIVE', 'TERMINATED');--> statement-breakpoint
CREATE TYPE "public"."enum_emp_type" AS ENUM('PROBATIONARY', 'REGULAR', 'PROJECT_FIXED', 'CONTRACTOR');--> statement-breakpoint
CREATE TYPE "public"."enum_ent_status" AS ENUM('SANDBOX', 'TRIAL_ACTIVE', 'GUIDED_PILOT', 'SUBSCRIBED_ACTIVE', 'PAST_DUE_GRACE', 'READ_ONLY_ARCHIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."enum_esg_status" AS ENUM('SENT', 'VIEWED', 'SIGNED', 'VOIDED');--> statement-breakpoint
CREATE TYPE "public"."enum_evl_recommendation" AS ENUM('PASS', 'COACHING_NEEDED', 'RECOMMEND_REGULARIZATION', 'RECOMMEND_NON_REGULARIZATION');--> statement-breakpoint
CREATE TYPE "public"."enum_inc_status" AS ENUM('TRIAGE', 'INVESTIGATING', 'NPC_NOTIFIED', 'CONTAINED', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."enum_itp_status" AS ENUM('QUEUED', 'SENT', 'FULFILLED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."enum_org_jurisdiction" AS ENUM('PH', 'GLOBAL');--> statement-breakpoint
CREATE TYPE "public"."enum_mem_status" AS ENUM('INVITED', 'ACTIVE', 'SUSPENDED', 'TERMINATED');--> statement-breakpoint
CREATE TYPE "public"."enum_evl_milestone_type" AS ENUM('CHECK_IN', 'FORMAL_EVALUATION');--> statement-breakpoint
CREATE TYPE "public"."enum_obx_status" AS ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED_RETRY', 'DEAD_LETTER', 'QUOTA_EXCEEDED');--> statement-breakpoint
CREATE TYPE "public"."enum_att_presence" AS ENUM('OFF_SHIFT', 'WORKING', 'ON_SHORT_BREAK', 'ON_MEAL_BREAK', 'OVERBREAK');--> statement-breakpoint
CREATE TYPE "public"."enum_evl_outcome" AS ENUM('REGULARIZE', 'CONTINUE_PROBATION', 'EXTEND_PROBATION', 'NON_REGULARIZE');--> statement-breakpoint
CREATE TYPE "public"."enum_pol_prompt_mode" AS ENUM('GUIDED', 'STRICT');--> statement-breakpoint
CREATE TYPE "public"."enum_doc_retention_class" AS ENUM('LABOR_DOLE_3Y', 'CIVIL_CONTRACT_4Y', 'TAX_BIR_5Y', 'SSS_CONTRIBUTION_20Y');--> statement-breakpoint
CREATE TYPE "public"."enum_mgs_scope_type" AS ENUM('ALL', 'ASSIGNED_OU', 'DIRECT_AND_INDIRECT', 'DIRECT_ONLY', 'SELF');--> statement-breakpoint
CREATE TABLE "accounts" (
	"acc_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"acc_usr_id" uuid NOT NULL,
	"acc_account_id" text NOT NULL,
	"acc_provider_id" text NOT NULL,
	"acc_access_token" text,
	"acc_refresh_token" text,
	"acc_id_token" text,
	"acc_access_token_expires_at" timestamp (3) with time zone,
	"acc_refresh_token_expires_at" timestamp (3) with time zone,
	"acc_scope" text,
	"acc_password" text,
	"acc_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"acc_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passkeys" (
	"pky_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pky_name" text,
	"pky_public_key" text NOT NULL,
	"pky_usr_id" uuid NOT NULL,
	"pky_credential_id" text NOT NULL,
	"pky_counter" integer DEFAULT 0 NOT NULL,
	"pky_device_type" text NOT NULL,
	"pky_backed_up" boolean DEFAULT false NOT NULL,
	"pky_transports" text,
	"pky_aaguid" text,
	"pky_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"ses_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ses_usr_id" uuid NOT NULL,
	"ses_token" text NOT NULL,
	"ses_expires_at" timestamp (3) with time zone NOT NULL,
	"ses_ip_address" text,
	"ses_user_agent" text,
	"ses_active_org_id" uuid,
	"ses_last_active_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ses_aal_level" varchar(8) DEFAULT 'AAL1' NOT NULL,
	"ses_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ses_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ses_aal_level" CHECK ("sessions"."ses_aal_level" IN ('AAL1', 'AAL2', 'AAL3'))
);
--> statement-breakpoint
CREATE TABLE "two_factors" (
	"tfa_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tfa_usr_id" uuid NOT NULL,
	"tfa_secret" text NOT NULL,
	"tfa_backup_codes" text NOT NULL,
	"tfa_verified" boolean DEFAULT true NOT NULL,
	"tfa_failed_verification_count" integer DEFAULT 0 NOT NULL,
	"tfa_locked_until" timestamp (3) with time zone,
	"tfa_last_used_step" integer,
	"tfa_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"tfa_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"usr_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"usr_email" text NOT NULL,
	"usr_email_verified" boolean DEFAULT false NOT NULL,
	"usr_name" text NOT NULL,
	"usr_image" text,
	"usr_two_factor_enabled" boolean DEFAULT false NOT NULL,
	"usr_is_platform_superadmin" boolean DEFAULT false NOT NULL,
	"usr_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"usr_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"ver_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ver_identifier" text NOT NULL,
	"ver_value" text NOT NULL,
	"ver_expires_at" timestamp (3) with time zone NOT NULL,
	"ver_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ver_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_domains" (
	"dmn_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dmn_org_id" uuid NOT NULL,
	"dmn_hostname" varchar(253) NOT NULL,
	"dmn_is_verified" boolean DEFAULT false NOT NULL,
	"dmn_verification_token" text NOT NULL,
	"dmn_verification_expires_at" timestamp (3) with time zone NOT NULL,
	"dmn_verified_at" timestamp (3) with time zone,
	"dmn_recovery_token" text,
	"dmn_recovery_expires_at" timestamp (3) with time zone,
	"dmn_recovery_verified_at" timestamp (3) with time zone,
	"dmn_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"dmn_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organization_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_entitlements" (
	"ent_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ent_org_id" uuid NOT NULL,
	"ent_status" "enum_ent_status" DEFAULT 'TRIAL_ACTIVE' NOT NULL,
	"ent_previous_status" "enum_ent_status",
	"ent_max_active_employees" integer DEFAULT 15 NOT NULL,
	"ent_max_org_units" integer DEFAULT 10 NOT NULL,
	"ent_max_storage_bytes" bigint DEFAULT 5368709120 NOT NULL,
	"ent_max_file_bytes" bigint DEFAULT 5242880 NOT NULL,
	"ent_max_outbound_emails" integer DEFAULT 500 NOT NULL,
	"ent_can_use_webhooks" boolean DEFAULT false NOT NULL,
	"ent_can_use_custom_groups" boolean DEFAULT false NOT NULL,
	"ent_can_use_corporate_domain_lock" boolean DEFAULT false NOT NULL,
	"ent_can_use_bulk_csv" boolean DEFAULT true NOT NULL,
	"ent_trial_extended" boolean DEFAULT false NOT NULL,
	"ent_expires_at" timestamp (3) with time zone,
	"ent_archive_purge_at" timestamp (3) with time zone,
	"ent_overrides_json" jsonb,
	"ent_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ent_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ent_positive_caps" CHECK ("organization_entitlements"."ent_max_active_employees" > 0 AND "organization_entitlements"."ent_max_org_units" > 0 AND "organization_entitlements"."ent_max_storage_bytes" > 0 AND "organization_entitlements"."ent_max_file_bytes" > 0 AND "organization_entitlements"."ent_max_outbound_emails" >= 0)
);
--> statement-breakpoint
ALTER TABLE "organization_entitlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organizations" (
	"org_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_slug" varchar(64) NOT NULL,
	"org_name" text NOT NULL,
	"org_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"org_default_timezone" varchar(64) DEFAULT 'Asia/Manila' NOT NULL,
	"org_email_policy" "enum_org_email_policy" DEFAULT 'PERSONAL_EMAIL_MFA_REQUIRED' NOT NULL,
	"org_is_sandbox" boolean DEFAULT false NOT NULL,
	"org_ai_features_enabled" boolean DEFAULT false NOT NULL,
	"org_setup_completed_at" timestamp (3) with time zone,
	"org_dpo_contact_email" text,
	"org_suspended_reason" text,
	"org_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"org_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"sub_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sub_org_id" uuid NOT NULL,
	"sub_provider" "enum_sub_provider" NOT NULL,
	"sub_status" varchar(32) DEFAULT 'TRIAL' NOT NULL,
	"sub_billing_interval" varchar(16) DEFAULT 'MONTHLY' NOT NULL,
	"sub_currency" varchar(8) DEFAULT 'PHP' NOT NULL,
	"sub_seat_quantity" integer DEFAULT 15 NOT NULL,
	"sub_provider_customer_id" text,
	"sub_provider_subscription_id" text,
	"sub_last_provider_event_id" varchar(160),
	"sub_invoice_ref" text,
	"sub_current_period_start" timestamp (3) with time zone,
	"sub_current_period_end" timestamp (3) with time zone,
	"sub_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"sub_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_sub_positive_seats" CHECK ("subscriptions"."sub_seat_quantity" > 0),
	CONSTRAINT "chk_sub_billing_interval" CHECK ("subscriptions"."sub_billing_interval" IN ('MONTHLY', 'ANNUAL'))
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employees" (
	"emp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"emp_org_id" uuid NOT NULL,
	"emp_mem_id" uuid,
	"emp_ou_id" uuid NOT NULL,
	"emp_reports_to_emp_id" uuid,
	"emp_code" varchar(64) NOT NULL,
	"emp_legal_full_name" text NOT NULL,
	"emp_job_title" text NOT NULL,
	"emp_work_email" text,
	"emp_personal_email" text,
	"emp_recovery_exit_email" text,
	"emp_residential_address" text,
	"emp_emergency_contact_name" text,
	"emp_emergency_contact_phone" text,
	"emp_statutory_ids_json" jsonb,
	"emp_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"emp_work_timezone" varchar(64) DEFAULT 'Asia/Manila' NOT NULL,
	"emp_employment_type" "enum_emp_type" DEFAULT 'PROBATIONARY' NOT NULL,
	"emp_lifecycle_status" "enum_emp_lifecycle" DEFAULT 'PRE_BOARDING' NOT NULL,
	"emp_is_attendance_tracked" boolean DEFAULT true NOT NULL,
	"emp_target_start_date" date,
	"emp_actual_start_date" date,
	"emp_separated_at" timestamp (3) with time zone,
	"emp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"emp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_emp_no_self_report" CHECK ("employees"."emp_reports_to_emp_id" IS NULL OR "employees"."emp_reports_to_emp_id" <> "employees"."emp_id")
);
--> statement-breakpoint
ALTER TABLE "employees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "it_provisioning_tickets" (
	"itp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"itp_org_id" uuid NOT NULL,
	"itp_emp_id" uuid NOT NULL,
	"itp_ticket_ref" varchar(64) NOT NULL,
	"itp_status" "enum_itp_status" DEFAULT 'QUEUED' NOT NULL,
	"itp_proposed_email" text NOT NULL,
	"itp_requested_by_mem_id" uuid,
	"itp_webhook_host" text,
	"itp_payload_dto_json" jsonb NOT NULL,
	"itp_requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"itp_fulfilled_at" timestamp (3) with time zone,
	"itp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "it_provisioning_tickets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "membership_group_scopes" (
	"mgs_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mgs_org_id" uuid NOT NULL,
	"mgs_mem_id" uuid NOT NULL,
	"mgs_grp_id" uuid NOT NULL,
	"mgs_scope_type" "enum_mgs_scope_type" DEFAULT 'ASSIGNED_OU' NOT NULL,
	"mgs_ou_id" uuid,
	"mgs_include_children" boolean DEFAULT true NOT NULL,
	"mgs_granted_by_mem_id" uuid,
	"mgs_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_mgs_assigned_ou_required" CHECK ("membership_group_scopes"."mgs_scope_type" <> 'ASSIGNED_OU' OR "membership_group_scopes"."mgs_ou_id" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "org_units" (
	"ou_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ou_org_id" uuid NOT NULL,
	"ou_parent_ou_id" uuid,
	"ou_name" text NOT NULL,
	"ou_slug" varchar(64) NOT NULL,
	"ou_materialized_path" text NOT NULL,
	"ou_depth" integer DEFAULT 0 NOT NULL,
	"ou_is_root" boolean DEFAULT false NOT NULL,
	"ou_default_timezone" varchar(64),
	"ou_archived_at" timestamp (3) with time zone,
	"ou_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ou_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ou_depth_bounds" CHECK ("org_units"."ou_depth" >= 0 AND "org_units"."ou_depth" <= 5),
	CONSTRAINT "chk_ou_no_self_parent" CHECK ("org_units"."ou_parent_ou_id" IS NULL OR "org_units"."ou_parent_ou_id" <> "org_units"."ou_id")
);
--> statement-breakpoint
ALTER TABLE "org_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_memberships" (
	"mem_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mem_org_id" uuid NOT NULL,
	"mem_usr_id" uuid NOT NULL,
	"mem_base_access_level" "enum_mem_access_level" NOT NULL,
	"mem_status" "enum_mem_status" DEFAULT 'INVITED' NOT NULL,
	"mem_primary_grp_id" uuid,
	"mem_is_dpo" boolean DEFAULT false NOT NULL,
	"mem_is_break_glass" boolean DEFAULT false NOT NULL,
	"mem_idle_timeout_mins" integer DEFAULT 60 NOT NULL,
	"mem_terminated_at" timestamp (3) with time zone,
	"mem_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"mem_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_mem_idle_bounds" CHECK ("organization_memberships"."mem_idle_timeout_mins" >= 15 AND "organization_memberships"."mem_idle_timeout_mins" <= 60)
);
--> statement-breakpoint
ALTER TABLE "organization_memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "permission_groups" (
	"grp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grp_org_id" uuid NOT NULL,
	"grp_code" varchar(64) NOT NULL,
	"grp_name" text NOT NULL,
	"grp_description" text DEFAULT '' NOT NULL,
	"grp_privilege_rank" integer NOT NULL,
	"grp_is_system" boolean DEFAULT false NOT NULL,
	"grp_capabilities_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"grp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"grp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_grp_rank_bounds" CHECK ("permission_groups"."grp_privilege_rank" >= 1 AND "permission_groups"."grp_privilege_rank" <= 100)
);
--> statement-breakpoint
ALTER TABLE "permission_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_templates" (
	"tpl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tpl_org_id" uuid NOT NULL,
	"tpl_code" varchar(64) NOT NULL,
	"tpl_version" varchar(32) DEFAULT 'v1' NOT NULL,
	"tpl_title" text NOT NULL,
	"tpl_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"tpl_doc_category" "enum_doc_category" NOT NULL,
	"tpl_retention_class" "enum_doc_retention_class" NOT NULL,
	"tpl_is_health_spi" boolean DEFAULT false NOT NULL,
	"tpl_requires_esign" boolean DEFAULT false NOT NULL,
	"tpl_requires_notarization" boolean DEFAULT false NOT NULL,
	"tpl_body_markdown" text,
	"tpl_is_system" boolean DEFAULT false NOT NULL,
	"tpl_is_active" boolean DEFAULT true NOT NULL,
	"tpl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"tpl_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_tpl_peme_flag_sync" CHECK (("document_templates"."tpl_doc_category" = 'HEALTH_PEME') = "document_templates"."tpl_is_health_spi"),
	CONSTRAINT "chk_tpl_notarized_disables_tier1" CHECK (NOT ("document_templates"."tpl_requires_notarization" = true AND "document_templates"."tpl_requires_esign" = true))
);
--> statement-breakpoint
ALTER TABLE "document_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employee_documents" (
	"doc_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"doc_org_id" uuid NOT NULL,
	"doc_emp_id" uuid NOT NULL,
	"doc_ou_id" uuid NOT NULL,
	"doc_tpl_id" uuid,
	"doc_title" text NOT NULL,
	"doc_category" "enum_doc_category" NOT NULL,
	"doc_is_health_spi" boolean DEFAULT false NOT NULL,
	"doc_status" "enum_doc_status" DEFAULT 'PENDING' NOT NULL,
	"doc_av_scan_status" "enum_doc_av_status" DEFAULT 'PENDING' NOT NULL,
	"doc_retention_class" "enum_doc_retention_class" NOT NULL,
	"doc_retention_until" date,
	"doc_storage_object_key" text,
	"doc_file_name" text,
	"doc_mime_type" varchar(128),
	"doc_file_bytes" bigint,
	"doc_sha256_hash" varchar(128),
	"doc_waiver_due_at" date,
	"doc_rejection_reason" text,
	"doc_legal_hold" boolean DEFAULT false NOT NULL,
	"doc_legal_hold_reason" text,
	"doc_legal_hold_set_by_mem_id" uuid,
	"doc_legal_hold_set_at" timestamp (3) with time zone,
	"doc_verified_by_mem_id" uuid,
	"doc_verified_at" timestamp (3) with time zone,
	"doc_disposed_by_mem_id" uuid,
	"doc_disposed_at" timestamp (3) with time zone,
	"doc_disposal_cert_sha256" varchar(128),
	"doc_notary_commission_no" text,
	"doc_edst_stamp_ref" text,
	"doc_ren_video_ref" text,
	"doc_enf_provider" text,
	"doc_submitted_at" timestamp (3) with time zone,
	"doc_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"doc_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_doc_legal_hold_reason" CHECK ("employee_documents"."doc_legal_hold" = false OR ("employee_documents"."doc_legal_hold_reason" IS NOT NULL AND length(btrim("employee_documents"."doc_legal_hold_reason")) >= 5)),
	CONSTRAINT "chk_doc_peme_flag_sync" CHECK (("employee_documents"."doc_category" = 'HEALTH_PEME') = "employee_documents"."doc_is_health_spi")
);
--> statement-breakpoint
ALTER TABLE "employee_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "esign_envelopes" (
	"esg_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"esg_org_id" uuid NOT NULL,
	"esg_doc_id" uuid NOT NULL,
	"esg_emp_id" uuid NOT NULL,
	"esg_signer_usr_id" uuid,
	"esg_signer_email" text NOT NULL,
	"esg_status" "enum_esg_status" DEFAULT 'SENT' NOT NULL,
	"esg_requires_notarization" boolean DEFAULT false NOT NULL,
	"esg_consent_checked" boolean DEFAULT false NOT NULL,
	"esg_typed_signature" text,
	"esg_rendered_body_snapshot" text,
	"esg_pdf_sha256_hash" varchar(128),
	"esg_signer_ip_address" text,
	"esg_signer_user_agent" text,
	"esg_signed_at" timestamp (3) with time zone,
	"esg_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"esg_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_esg_signed_requires_consent_and_hash" CHECK ("esign_envelopes"."esg_status" <> 'SIGNED' OR ("esign_envelopes"."esg_consent_checked" = true AND "esign_envelopes"."esg_pdf_sha256_hash" IS NOT NULL AND "esign_envelopes"."esg_signed_at" IS NOT NULL AND "esign_envelopes"."esg_requires_notarization" = false))
);
--> statement-breakpoint
ALTER TABLE "esign_envelopes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "attendance_logs" (
	"att_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"att_org_id" uuid NOT NULL,
	"att_emp_id" uuid NOT NULL,
	"att_ou_id" uuid NOT NULL,
	"att_shf_id" uuid,
	"att_shift_date" date NOT NULL,
	"att_iana_timezone" varchar(64) DEFAULT 'Asia/Manila' NOT NULL,
	"att_presence_status" "enum_att_presence" DEFAULT 'OFF_SHIFT' NOT NULL,
	"att_clock_in_at" timestamp (3) with time zone,
	"att_clock_out_at" timestamp (3) with time zone,
	"att_expected_return_at" timestamp (3) with time zone,
	"att_nsd_payable_mins" integer DEFAULT 0 NOT NULL,
	"att_overbreak_mins" integer DEFAULT 0 NOT NULL,
	"att_idempotency_key" varchar(128) NOT NULL,
	"att_exception_flag" boolean DEFAULT false NOT NULL,
	"att_exception_type" varchar(64),
	"att_exception_status" varchar(32),
	"att_exception_notes" text,
	"att_resolved_by_mem_id" uuid,
	"att_resolved_at" timestamp (3) with time zone,
	"att_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"att_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_att_valid_clock_window" CHECK ("attendance_logs"."att_clock_out_at" IS NULL OR "attendance_logs"."att_clock_in_at" IS NULL OR "attendance_logs"."att_clock_out_at" >= "attendance_logs"."att_clock_in_at")
);
--> statement-breakpoint
ALTER TABLE "attendance_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "break_logs" (
	"brk_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brk_org_id" uuid NOT NULL,
	"brk_att_id" uuid NOT NULL,
	"brk_emp_id" uuid NOT NULL,
	"brk_type" "enum_brk_type" NOT NULL,
	"brk_is_paid" boolean NOT NULL,
	"brk_is_duty_free" boolean DEFAULT true NOT NULL,
	"brk_planned_duration_mins" integer NOT NULL,
	"brk_started_at" timestamp (3) with time zone NOT NULL,
	"brk_ended_at" timestamp (3) with time zone,
	"brk_overbreak_mins" integer DEFAULT 0 NOT NULL,
	"brk_sec7_exception_reason" text,
	"brk_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_brk_paid_statutory_lock" CHECK (("break_logs"."brk_type" IN ('SHORT_BREAK_PAID', 'MEAL_SHORTENED_PAID') AND "break_logs"."brk_is_paid" = true) OR ("break_logs"."brk_type" = 'MEAL_REGULAR_UNPAID' AND ("break_logs"."brk_is_duty_free" = true OR "break_logs"."brk_is_paid" = true))),
	CONSTRAINT "chk_brk_valid_window" CHECK ("break_logs"."brk_ended_at" IS NULL OR "break_logs"."brk_ended_at" >= "break_logs"."brk_started_at")
);
--> statement-breakpoint
ALTER TABLE "break_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shift_policies" (
	"pol_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pol_org_id" uuid NOT NULL,
	"pol_name" text NOT NULL,
	"pol_is_default" boolean DEFAULT false NOT NULL,
	"pol_iana_timezone" varchar(64) DEFAULT 'Asia/Manila' NOT NULL,
	"pol_prompt_mode" "enum_pol_prompt_mode" DEFAULT 'GUIDED' NOT NULL,
	"pol_meal_min_mins" integer DEFAULT 60 NOT NULL,
	"pol_meal_max_offset_mins" integer DEFAULT 300 NOT NULL,
	"pol_short_break_mins" integer DEFAULT 15 NOT NULL,
	"pol_short_break_count" integer DEFAULT 2 NOT NULL,
	"pol_webhook_provider" varchar(32),
	"pol_webhook_url" text,
	"pol_webhook_enabled" boolean DEFAULT false NOT NULL,
	"pol_webhook_events_json" jsonb,
	"pol_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"pol_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pol_meal_floor" CHECK ("shift_policies"."pol_meal_min_mins" >= 20 AND "shift_policies"."pol_meal_max_offset_mins" > 0 AND "shift_policies"."pol_meal_max_offset_mins" <= 300),
	CONSTRAINT "chk_pol_short_break_bounds" CHECK ("shift_policies"."pol_short_break_mins" >= 5 AND "shift_policies"."pol_short_break_mins" <= 20 AND "shift_policies"."pol_short_break_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "shift_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shift_schedules" (
	"shf_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shf_org_id" uuid NOT NULL,
	"shf_emp_id" uuid NOT NULL,
	"shf_pol_id" uuid,
	"shf_shift_date" date NOT NULL,
	"shf_name" text NOT NULL,
	"shf_iana_timezone" varchar(64) DEFAULT 'Asia/Manila' NOT NULL,
	"shf_start_at_utc" timestamp (3) with time zone NOT NULL,
	"shf_end_at_utc" timestamp (3) with time zone NOT NULL,
	"shf_meal_start_offset_mins" integer DEFAULT 240 NOT NULL,
	"shf_meal_duration_mins" integer DEFAULT 60 NOT NULL,
	"shf_meal_is_paid" boolean DEFAULT false NOT NULL,
	"shf_sec7_exception_reason" text,
	"shf_short_break1_offset_mins" integer,
	"shf_short_break1_duration_mins" integer DEFAULT 15 NOT NULL,
	"shf_short_break2_offset_mins" integer,
	"shf_short_break2_duration_mins" integer DEFAULT 15 NOT NULL,
	"shf_updated_by_mem_id" uuid,
	"shf_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"shf_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shf_meal_min_20" CHECK ("shift_schedules"."shf_meal_duration_mins" >= 20 AND "shift_schedules"."shf_meal_start_offset_mins" >= 0 AND "shift_schedules"."shf_meal_start_offset_mins" <= 300),
	CONSTRAINT "chk_shf_short_meal_must_be_paid" CHECK ("shift_schedules"."shf_meal_duration_mins" >= 60 OR ("shift_schedules"."shf_meal_is_paid" = true AND "shift_schedules"."shf_sec7_exception_reason" IS NOT NULL AND length(btrim("shift_schedules"."shf_sec7_exception_reason")) > 0)),
	CONSTRAINT "chk_shf_valid_window" CHECK ("shift_schedules"."shf_end_at_utc" > "shift_schedules"."shf_start_at_utc")
);
--> statement-breakpoint
ALTER TABLE "shift_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"aud_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aud_org_id" uuid,
	"aud_actor_usr_id" uuid,
	"aud_actor_mem_id" uuid,
	"aud_actor_type" "enum_aud_actor_type" DEFAULT 'HUMAN' NOT NULL,
	"aud_is_superadmin" boolean DEFAULT false NOT NULL,
	"aud_action" varchar(128) NOT NULL,
	"aud_entity_table" varchar(64) NOT NULL,
	"aud_entity_id" text NOT NULL,
	"aud_ou_id" uuid,
	"aud_outcome" varchar(24) DEFAULT 'ALLOWED' NOT NULL,
	"aud_ip_address" text,
	"aud_user_agent" text,
	"aud_before_json" jsonb,
	"aud_after_json" jsonb,
	"aud_payload_sha256" varchar(128),
	"aud_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "employee_evaluations" (
	"evl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"evl_org_id" uuid NOT NULL,
	"evl_ppl_id" uuid NOT NULL,
	"evl_emp_id" uuid NOT NULL,
	"evl_day_offset" integer NOT NULL,
	"evl_due_date" date NOT NULL,
	"evl_milestone_type" "enum_evl_milestone_type" NOT NULL,
	"evl_title" text NOT NULL,
	"evl_reviewer_mem_id" uuid,
	"evl_manager_recommendation" "enum_evl_recommendation",
	"evl_final_outcome" "enum_evl_outcome",
	"evl_score_percent" integer,
	"evl_supervisor_notes" text,
	"evl_submitted_at" timestamp (3) with time zone,
	"evl_finalized_by_mem_id" uuid,
	"evl_finalized_at" timestamp (3) with time zone,
	"evl_acknowledged_at" timestamp (3) with time zone,
	"evl_acknowledgment_esg_id" uuid,
	"evl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"evl_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_evl_score_bounds" CHECK ("employee_evaluations"."evl_score_percent" IS NULL OR ("employee_evaluations"."evl_score_percent" >= 0 AND "employee_evaluations"."evl_score_percent" <= 100))
);
--> statement-breakpoint
ALTER TABLE "employee_evaluations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "outbox_jobs" (
	"obx_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"obx_org_id" uuid,
	"obx_job_type" varchar(96) NOT NULL,
	"obx_idempotency_key" varchar(160) NOT NULL,
	"obx_status" "enum_obx_status" DEFAULT 'PENDING' NOT NULL,
	"obx_payload_json" jsonb NOT NULL,
	"obx_attempt_count" integer DEFAULT 0 NOT NULL,
	"obx_max_attempts" integer DEFAULT 5 NOT NULL,
	"obx_next_retry_at" timestamp (3) with time zone,
	"obx_locked_at" timestamp (3) with time zone,
	"obx_completed_at" timestamp (3) with time zone,
	"obx_last_error_code" varchar(96),
	"obx_last_error_summary" text,
	"obx_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"obx_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_obx_attempt_bounds" CHECK ("outbox_jobs"."obx_attempt_count" >= 0 AND "outbox_jobs"."obx_max_attempts" > 0)
);
--> statement-breakpoint
ALTER TABLE "outbox_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "probation_plans" (
	"ppl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ppl_org_id" uuid NOT NULL,
	"ppl_emp_id" uuid NOT NULL,
	"ppl_ou_id" uuid NOT NULL,
	"ppl_prb_id" uuid,
	"ppl_actual_start_date" date NOT NULL,
	"ppl_ceiling_days" integer DEFAULT 180 NOT NULL,
	"ppl_ceiling_end_date" date NOT NULL,
	"ppl_locked_criteria_json" jsonb NOT NULL,
	"ppl_locked_criteria_sha256" varchar(128) NOT NULL,
	"ppl_signed_esg_id" uuid,
	"ppl_locked_at" timestamp (3) with time zone,
	"ppl_extended_end_date" date,
	"ppl_extension_doc_id" uuid,
	"ppl_final_outcome" "enum_evl_outcome",
	"ppl_outcome_notes" text,
	"ppl_finalized_by_mem_id" uuid,
	"ppl_finalized_at" timestamp (3) with time zone,
	"ppl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ppl_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ppl_extension_requires_doc" CHECK (("probation_plans"."ppl_extended_end_date" IS NULL AND "probation_plans"."ppl_final_outcome" IS DISTINCT FROM 'EXTEND_PROBATION') OR ("probation_plans"."ppl_extended_end_date" IS NOT NULL AND "probation_plans"."ppl_extended_end_date" > "probation_plans"."ppl_ceiling_end_date" AND "probation_plans"."ppl_extension_doc_id" IS NOT NULL)),
	CONSTRAINT "chk_ppl_valid_ceiling" CHECK ("probation_plans"."ppl_ceiling_days" > 0 AND "probation_plans"."ppl_ceiling_end_date" >= "probation_plans"."ppl_actual_start_date")
);
--> statement-breakpoint
ALTER TABLE "probation_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "probation_templates" (
	"prb_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prb_org_id" uuid NOT NULL,
	"prb_code" varchar(64) NOT NULL,
	"prb_name" text NOT NULL,
	"prb_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"prb_max_duration_days" integer DEFAULT 180 NOT NULL,
	"prb_is_system" boolean DEFAULT false NOT NULL,
	"prb_description" text DEFAULT '' NOT NULL,
	"prb_milestones_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prb_rubric_criteria_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prb_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"prb_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_prb_ph_180_cap" CHECK ("probation_templates"."prb_max_duration_days" > 0 AND ("probation_templates"."prb_jurisdiction" <> 'PH' OR "probation_templates"."prb_max_duration_days" <= 180))
);
--> statement-breakpoint
ALTER TABLE "probation_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_incidents" (
	"inc_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inc_org_id" uuid NOT NULL,
	"inc_ref_code" varchar(64) NOT NULL,
	"inc_title" text NOT NULL,
	"inc_description" text NOT NULL,
	"inc_status" "enum_inc_status" DEFAULT 'TRIAGE' NOT NULL,
	"inc_impact_confidentiality" boolean DEFAULT false NOT NULL,
	"inc_impact_integrity" boolean DEFAULT false NOT NULL,
	"inc_impact_availability" boolean DEFAULT false NOT NULL,
	"inc_involves_spi" boolean DEFAULT false NOT NULL,
	"inc_affected_subjects_count" integer DEFAULT 0 NOT NULL,
	"inc_is_notifiable_breach" boolean DEFAULT false NOT NULL,
	"inc_discovered_at" timestamp (3) with time zone NOT NULL,
	"inc_npc_72h_due_at" timestamp (3) with time zone NOT NULL,
	"inc_npc_5d_full_due_at" timestamp (3) with time zone NOT NULL,
	"inc_npc_notified_at" timestamp (3) with time zone,
	"inc_dbnms_ticket_ref" text,
	"inc_remediation_summary" text DEFAULT '' NOT NULL,
	"inc_reporting_year" integer NOT NULL,
	"inc_created_by_mem_id" uuid,
	"inc_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"inc_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_inc_non_negative_subjects" CHECK ("security_incidents"."inc_affected_subjects_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "security_incidents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_acc_usr_id_users_usr_id_fk" FOREIGN KEY ("acc_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_pky_usr_id_users_usr_id_fk" FOREIGN KEY ("pky_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_ses_usr_id_users_usr_id_fk" FOREIGN KEY ("ses_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_tfa_usr_id_users_usr_id_fk" FOREIGN KEY ("tfa_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_domains" ADD CONSTRAINT "organization_domains_dmn_org_id_organizations_org_id_fk" FOREIGN KEY ("dmn_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_entitlements" ADD CONSTRAINT "organization_entitlements_ent_org_id_organizations_org_id_fk" FOREIGN KEY ("ent_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_sub_org_id_organizations_org_id_fk" FOREIGN KEY ("sub_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_emp_org_id_organizations_org_id_fk" FOREIGN KEY ("emp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_emp_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("emp_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_emp_ou_id_org_units_ou_id_fk" FOREIGN KEY ("emp_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_emp_reports_to_emp_id_employees_emp_id_fk" FOREIGN KEY ("emp_reports_to_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_provisioning_tickets" ADD CONSTRAINT "it_provisioning_tickets_itp_org_id_organizations_org_id_fk" FOREIGN KEY ("itp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_provisioning_tickets" ADD CONSTRAINT "it_provisioning_tickets_itp_emp_id_employees_emp_id_fk" FOREIGN KEY ("itp_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_provisioning_tickets" ADD CONSTRAINT "it_provisioning_tickets_itp_requested_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("itp_requested_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ADD CONSTRAINT "membership_group_scopes_mgs_org_id_organizations_org_id_fk" FOREIGN KEY ("mgs_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ADD CONSTRAINT "membership_group_scopes_mgs_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("mgs_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ADD CONSTRAINT "membership_group_scopes_mgs_grp_id_permission_groups_grp_id_fk" FOREIGN KEY ("mgs_grp_id") REFERENCES "public"."permission_groups"("grp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ADD CONSTRAINT "membership_group_scopes_mgs_ou_id_org_units_ou_id_fk" FOREIGN KEY ("mgs_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_group_scopes" ADD CONSTRAINT "membership_group_scopes_mgs_granted_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("mgs_granted_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_ou_org_id_organizations_org_id_fk" FOREIGN KEY ("ou_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_units" ADD CONSTRAINT "org_units_ou_parent_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ou_parent_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_mem_org_id_organizations_org_id_fk" FOREIGN KEY ("mem_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_mem_usr_id_users_usr_id_fk" FOREIGN KEY ("mem_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_memberships" ADD CONSTRAINT "organization_memberships_mem_primary_grp_id_permission_groups_grp_id_fk" FOREIGN KEY ("mem_primary_grp_id") REFERENCES "public"."permission_groups"("grp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_groups" ADD CONSTRAINT "permission_groups_grp_org_id_organizations_org_id_fk" FOREIGN KEY ("grp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_templates" ADD CONSTRAINT "document_templates_tpl_org_id_organizations_org_id_fk" FOREIGN KEY ("tpl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_org_id_organizations_org_id_fk" FOREIGN KEY ("doc_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_emp_id_employees_emp_id_fk" FOREIGN KEY ("doc_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_ou_id_org_units_ou_id_fk" FOREIGN KEY ("doc_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_tpl_id_document_templates_tpl_id_fk" FOREIGN KEY ("doc_tpl_id") REFERENCES "public"."document_templates"("tpl_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_legal_hold_set_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("doc_legal_hold_set_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_verified_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("doc_verified_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_doc_disposed_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("doc_disposed_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_esg_org_id_organizations_org_id_fk" FOREIGN KEY ("esg_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_esg_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("esg_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_esg_emp_id_employees_emp_id_fk" FOREIGN KEY ("esg_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esign_envelopes" ADD CONSTRAINT "esign_envelopes_esg_signer_usr_id_users_usr_id_fk" FOREIGN KEY ("esg_signer_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_att_org_id_organizations_org_id_fk" FOREIGN KEY ("att_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_att_emp_id_employees_emp_id_fk" FOREIGN KEY ("att_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_att_ou_id_org_units_ou_id_fk" FOREIGN KEY ("att_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_att_shf_id_shift_schedules_shf_id_fk" FOREIGN KEY ("att_shf_id") REFERENCES "public"."shift_schedules"("shf_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_att_resolved_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("att_resolved_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_logs" ADD CONSTRAINT "break_logs_brk_org_id_organizations_org_id_fk" FOREIGN KEY ("brk_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_logs" ADD CONSTRAINT "break_logs_brk_att_id_attendance_logs_att_id_fk" FOREIGN KEY ("brk_att_id") REFERENCES "public"."attendance_logs"("att_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "break_logs" ADD CONSTRAINT "break_logs_brk_emp_id_employees_emp_id_fk" FOREIGN KEY ("brk_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_policies" ADD CONSTRAINT "shift_policies_pol_org_id_organizations_org_id_fk" FOREIGN KEY ("pol_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_shf_org_id_organizations_org_id_fk" FOREIGN KEY ("shf_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_shf_emp_id_employees_emp_id_fk" FOREIGN KEY ("shf_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_shf_pol_id_shift_policies_pol_id_fk" FOREIGN KEY ("shf_pol_id") REFERENCES "public"."shift_policies"("pol_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_shf_updated_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("shf_updated_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_aud_org_id_organizations_org_id_fk" FOREIGN KEY ("aud_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_aud_actor_usr_id_users_usr_id_fk" FOREIGN KEY ("aud_actor_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_aud_actor_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("aud_actor_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_aud_ou_id_org_units_ou_id_fk" FOREIGN KEY ("aud_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_org_id_organizations_org_id_fk" FOREIGN KEY ("evl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_ppl_id_probation_plans_ppl_id_fk" FOREIGN KEY ("evl_ppl_id") REFERENCES "public"."probation_plans"("ppl_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_emp_id_employees_emp_id_fk" FOREIGN KEY ("evl_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_reviewer_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("evl_reviewer_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_finalized_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("evl_finalized_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_evaluations" ADD CONSTRAINT "employee_evaluations_evl_acknowledgment_esg_id_esign_envelopes_esg_id_fk" FOREIGN KEY ("evl_acknowledgment_esg_id") REFERENCES "public"."esign_envelopes"("esg_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_obx_org_id_organizations_org_id_fk" FOREIGN KEY ("obx_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_org_id_organizations_org_id_fk" FOREIGN KEY ("ppl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_emp_id_employees_emp_id_fk" FOREIGN KEY ("ppl_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ppl_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_prb_id_probation_templates_prb_id_fk" FOREIGN KEY ("ppl_prb_id") REFERENCES "public"."probation_templates"("prb_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_signed_esg_id_esign_envelopes_esg_id_fk" FOREIGN KEY ("ppl_signed_esg_id") REFERENCES "public"."esign_envelopes"("esg_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_extension_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("ppl_extension_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_plans" ADD CONSTRAINT "probation_plans_ppl_finalized_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("ppl_finalized_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probation_templates" ADD CONSTRAINT "probation_templates_prb_org_id_organizations_org_id_fk" FOREIGN KEY ("prb_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_incidents" ADD CONSTRAINT "security_incidents_inc_org_id_organizations_org_id_fk" FOREIGN KEY ("inc_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_incidents" ADD CONSTRAINT "security_incidents_inc_created_by_mem_id_organization_memberships_mem_id_fk" FOREIGN KEY ("inc_created_by_mem_id") REFERENCES "public"."organization_memberships"("mem_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_accounts_provider_account" ON "accounts" USING btree ("acc_provider_id","acc_account_id");--> statement-breakpoint
CREATE INDEX "ix_accounts_usr_id" ON "accounts" USING btree ("acc_usr_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_passkeys_credential_id" ON "passkeys" USING btree ("pky_credential_id");--> statement-breakpoint
CREATE INDEX "ix_passkeys_usr_id" ON "passkeys" USING btree ("pky_usr_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sessions_token" ON "sessions" USING btree ("ses_token");--> statement-breakpoint
CREATE INDEX "ix_sessions_usr_id" ON "sessions" USING btree ("ses_usr_id");--> statement-breakpoint
CREATE INDEX "ix_sessions_expires_at" ON "sessions" USING btree ("ses_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_two_factors_usr_id" ON "two_factors" USING btree ("tfa_usr_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_users_email" ON "users" USING btree ("usr_email");--> statement-breakpoint
CREATE INDEX "ix_verifications_identifier" ON "verifications" USING btree ("ver_identifier");--> statement-breakpoint
CREATE INDEX "ix_verifications_expires_at" ON "verifications" USING btree ("ver_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organization_domains_hostname" ON "organization_domains" USING btree ("dmn_hostname");--> statement-breakpoint
CREATE INDEX "ix_organization_domains_org_id" ON "organization_domains" USING btree ("dmn_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organization_entitlements_org_id" ON "organization_entitlements" USING btree ("ent_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organizations_slug" ON "organizations" USING btree ("org_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sub_provider_event" ON "subscriptions" USING btree ("sub_provider","sub_last_provider_event_id") WHERE "subscriptions"."sub_last_provider_event_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_subscriptions_org_id" ON "subscriptions" USING btree ("sub_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_employees_org_code" ON "employees" USING btree ("emp_org_id","emp_code");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_employees_org_mem" ON "employees" USING btree ("emp_org_id","emp_mem_id") WHERE "employees"."emp_mem_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_employees_org_ou" ON "employees" USING btree ("emp_org_id","emp_ou_id");--> statement-breakpoint
CREATE INDEX "ix_employees_org_manager" ON "employees" USING btree ("emp_org_id","emp_reports_to_emp_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_it_provisioning_tickets_org_ref" ON "it_provisioning_tickets" USING btree ("itp_org_id","itp_ticket_ref");--> statement-breakpoint
CREATE INDEX "ix_it_provisioning_tickets_org_emp" ON "it_provisioning_tickets" USING btree ("itp_org_id","itp_emp_id");--> statement-breakpoint
CREATE INDEX "ix_membership_group_scopes_org_mem" ON "membership_group_scopes" USING btree ("mgs_org_id","mgs_mem_id");--> statement-breakpoint
CREATE INDEX "ix_membership_group_scopes_org_ou" ON "membership_group_scopes" USING btree ("mgs_org_id","mgs_ou_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_org_units_org_path" ON "org_units" USING btree ("ou_org_id","ou_materialized_path");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_org_units_single_root" ON "org_units" USING btree ("ou_org_id") WHERE "org_units"."ou_is_root" = true;--> statement-breakpoint
CREATE INDEX "ix_org_units_org_parent" ON "org_units" USING btree ("ou_org_id","ou_parent_ou_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organization_memberships_org_usr" ON "organization_memberships" USING btree ("mem_org_id","mem_usr_id");--> statement-breakpoint
CREATE INDEX "ix_organization_memberships_org_level_status" ON "organization_memberships" USING btree ("mem_org_id","mem_base_access_level","mem_status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_permission_groups_org_code" ON "permission_groups" USING btree ("grp_org_id","grp_code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_document_templates_org_code_ver" ON "document_templates" USING btree ("tpl_org_id","tpl_code","tpl_version");--> statement-breakpoint
CREATE INDEX "ix_employee_documents_org_emp" ON "employee_documents" USING btree ("doc_org_id","doc_emp_id");--> statement-breakpoint
CREATE INDEX "ix_employee_documents_org_ou_status" ON "employee_documents" USING btree ("doc_org_id","doc_ou_id","doc_status");--> statement-breakpoint
CREATE INDEX "ix_employee_documents_org_retention" ON "employee_documents" USING btree ("doc_org_id","doc_retention_until");--> statement-breakpoint
CREATE INDEX "ix_esign_envelopes_org_doc" ON "esign_envelopes" USING btree ("esg_org_id","esg_doc_id");--> statement-breakpoint
CREATE INDEX "ix_esign_envelopes_org_emp" ON "esign_envelopes" USING btree ("esg_org_id","esg_emp_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_att_idempotency" ON "attendance_logs" USING btree ("att_org_id","att_idempotency_key");--> statement-breakpoint
CREATE INDEX "ix_attendance_logs_org_emp_date" ON "attendance_logs" USING btree ("att_org_id","att_emp_id","att_shift_date");--> statement-breakpoint
CREATE INDEX "ix_attendance_logs_org_ou_presence" ON "attendance_logs" USING btree ("att_org_id","att_ou_id","att_presence_status");--> statement-breakpoint
CREATE INDEX "ix_break_logs_org_att" ON "break_logs" USING btree ("brk_org_id","brk_att_id");--> statement-breakpoint
CREATE INDEX "ix_break_logs_org_emp_started" ON "break_logs" USING btree ("brk_org_id","brk_emp_id","brk_started_at");--> statement-breakpoint
CREATE INDEX "ix_shift_policies_org_id" ON "shift_policies" USING btree ("pol_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_shift_policies_single_default" ON "shift_policies" USING btree ("pol_org_id") WHERE "shift_policies"."pol_is_default" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_shift_schedules_org_emp_date" ON "shift_schedules" USING btree ("shf_org_id","shf_emp_id","shf_shift_date");--> statement-breakpoint
CREATE INDEX "ix_shift_schedules_org_window" ON "shift_schedules" USING btree ("shf_org_id","shf_start_at_utc","shf_end_at_utc");--> statement-breakpoint
CREATE INDEX "ix_audit_logs_org_created" ON "audit_logs" USING btree ("aud_org_id","aud_created_at");--> statement-breakpoint
CREATE INDEX "ix_audit_logs_org_entity" ON "audit_logs" USING btree ("aud_org_id","aud_entity_table","aud_entity_id");--> statement-breakpoint
CREATE INDEX "ix_audit_logs_org_action" ON "audit_logs" USING btree ("aud_org_id","aud_action");--> statement-breakpoint
CREATE INDEX "ix_employee_evaluations_org_ppl" ON "employee_evaluations" USING btree ("evl_org_id","evl_ppl_id");--> statement-breakpoint
CREATE INDEX "ix_employee_evaluations_org_emp_due" ON "employee_evaluations" USING btree ("evl_org_id","evl_emp_id","evl_due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_outbox_jobs_idempotency_key" ON "outbox_jobs" USING btree ("obx_idempotency_key");--> statement-breakpoint
CREATE INDEX "ix_outbox_jobs_status_retry" ON "outbox_jobs" USING btree ("obx_status","obx_next_retry_at");--> statement-breakpoint
CREATE INDEX "ix_outbox_jobs_org_id" ON "outbox_jobs" USING btree ("obx_org_id");--> statement-breakpoint
CREATE INDEX "ix_probation_plans_org_emp" ON "probation_plans" USING btree ("ppl_org_id","ppl_emp_id");--> statement-breakpoint
CREATE INDEX "ix_probation_plans_org_ou_ceiling" ON "probation_plans" USING btree ("ppl_org_id","ppl_ou_id","ppl_ceiling_end_date");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_probation_templates_org_code" ON "probation_templates" USING btree ("prb_org_id","prb_code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_security_incidents_org_ref" ON "security_incidents" USING btree ("inc_org_id","inc_ref_code");--> statement-breakpoint
CREATE INDEX "ix_security_incidents_org_year" ON "security_incidents" USING btree ("inc_org_id","inc_reporting_year");--> statement-breakpoint
CREATE POLICY "rls_organization_domains_tenant_isolation" ON "organization_domains" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "organization_domains"."dmn_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "organization_domains"."dmn_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_organization_entitlements_tenant_isolation" ON "organization_entitlements" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "organization_entitlements"."ent_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "organization_entitlements"."ent_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_organizations_tenant_isolation" ON "organizations" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "organizations"."org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "organizations"."org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_subscriptions_tenant_isolation" ON "subscriptions" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "subscriptions"."sub_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "subscriptions"."sub_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_employees_tenant_isolation" ON "employees" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "employees"."emp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "employees"."emp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_it_provisioning_tickets_tenant_isolation" ON "it_provisioning_tickets" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "it_provisioning_tickets"."itp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "it_provisioning_tickets"."itp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_membership_group_scopes_tenant_isolation" ON "membership_group_scopes" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "membership_group_scopes"."mgs_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "membership_group_scopes"."mgs_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_org_units_tenant_isolation" ON "org_units" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "org_units"."ou_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "org_units"."ou_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_organization_memberships_tenant_isolation" ON "organization_memberships" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "organization_memberships"."mem_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "organization_memberships"."mem_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_permission_groups_tenant_isolation" ON "permission_groups" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "permission_groups"."grp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "permission_groups"."grp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_document_templates_tenant_isolation" ON "document_templates" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "document_templates"."tpl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "document_templates"."tpl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_employee_documents_tenant_isolation" ON "employee_documents" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "employee_documents"."doc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "employee_documents"."doc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_esign_envelopes_tenant_isolation" ON "esign_envelopes" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "esign_envelopes"."esg_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "esign_envelopes"."esg_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_attendance_logs_tenant_isolation" ON "attendance_logs" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "attendance_logs"."att_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "attendance_logs"."att_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_break_logs_tenant_isolation" ON "break_logs" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "break_logs"."brk_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "break_logs"."brk_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_shift_policies_tenant_isolation" ON "shift_policies" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "shift_policies"."pol_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "shift_policies"."pol_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_shift_schedules_tenant_isolation" ON "shift_schedules" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "shift_schedules"."shf_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "shift_schedules"."shf_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_audit_logs_tenant_isolation" ON "audit_logs" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "audit_logs"."aud_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "audit_logs"."aud_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_employee_evaluations_tenant_isolation" ON "employee_evaluations" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "employee_evaluations"."evl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "employee_evaluations"."evl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_outbox_jobs_tenant_isolation" ON "outbox_jobs" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "outbox_jobs"."obx_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "outbox_jobs"."obx_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_probation_plans_tenant_isolation" ON "probation_plans" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "probation_plans"."ppl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "probation_plans"."ppl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_probation_templates_tenant_isolation" ON "probation_templates" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "probation_templates"."prb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "probation_templates"."prb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_security_incidents_tenant_isolation" ON "security_incidents" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "security_incidents"."inc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "security_incidents"."inc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);