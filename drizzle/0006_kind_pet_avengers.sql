CREATE TYPE "public"."enum_aig_feature_scope" AS ENUM('DOC_OCR_BLUR', 'COMPLIANCE_EXPLAINER', 'ANOMALY_DIGEST', 'HANDBOOK_RAG');--> statement-breakpoint
CREATE TYPE "public"."enum_pia_status" AS ENUM('ACTIVE', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."enum_aip_decision" AS ENUM('PENDING_REVIEW', 'HUMAN_ACCEPTED', 'HUMAN_DISMISSED', 'SUPERSEDED');--> statement-breakpoint
CREATE TYPE "public"."enum_aip_quality_grade" AS ENUM('CLEAR', 'BORDERLINE', 'BLURRY', 'UNREADABLE');--> statement-breakpoint
CREATE TABLE "ai_document_prechecks" (
	"aip_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aip_org_id" uuid NOT NULL,
	"aip_doc_id" uuid NOT NULL,
	"aip_emp_id" uuid NOT NULL,
	"aip_doc_sha256_hash" varchar(64) NOT NULL,
	"aip_provider_mode" varchar(32) NOT NULL,
	"aip_model_identifier" varchar(100) NOT NULL,
	"aip_blur_score_bps" integer NOT NULL,
	"aip_quality_grade" "enum_aip_quality_grade" NOT NULL,
	"aip_detected_category" "enum_doc_category",
	"aip_category_match" boolean NOT NULL,
	"aip_confidence_bps" integer NOT NULL,
	"aip_findings_json" jsonb NOT NULL,
	"aip_suggested_doc_status" "enum_doc_status",
	"aip_decision" "enum_aip_decision" DEFAULT 'PENDING_REVIEW' NOT NULL,
	"aip_reviewed_by_usr_id" uuid,
	"aip_reviewed_at" timestamp (3) with time zone,
	"aip_review_note" text,
	"aip_requested_by_usr_id" uuid NOT NULL,
	"aip_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_aip_scores_range" CHECK ("ai_document_prechecks"."aip_blur_score_bps" >= 0 AND "ai_document_prechecks"."aip_blur_score_bps" <= 10000 AND "ai_document_prechecks"."aip_confidence_bps" >= 0 AND "ai_document_prechecks"."aip_confidence_bps" <= 10000),
	CONSTRAINT "chk_aip_sha256_hex" CHECK (char_length("ai_document_prechecks"."aip_doc_sha256_hash") = 64),
	CONSTRAINT "chk_aip_suggested_status" CHECK ("ai_document_prechecks"."aip_suggested_doc_status" IS NULL OR "ai_document_prechecks"."aip_suggested_doc_status" IN ('VERIFIED', 'NEEDS_RESUBMISSION')),
	CONSTRAINT "chk_aip_decision_audit" CHECK ("ai_document_prechecks"."aip_decision" IN ('PENDING_REVIEW', 'SUPERSEDED') OR ("ai_document_prechecks"."aip_reviewed_by_usr_id" IS NOT NULL AND "ai_document_prechecks"."aip_reviewed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_pia_attestations" (
	"pia_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pia_org_id" uuid NOT NULL,
	"pia_reference_code" varchar(64) NOT NULL,
	"pia_dpo_name" varchar(160) NOT NULL,
	"pia_approved_by_usr_id" uuid NOT NULL,
	"pia_approved_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"pia_next_review_due_at" timestamp (3) with time zone NOT NULL,
	"pia_enabled_scopes_json" jsonb NOT NULL,
	"pia_zero_training_attested" boolean NOT NULL,
	"pia_health_spi_excluded_attested" boolean NOT NULL,
	"pia_human_gate_attested" boolean NOT NULL,
	"pia_status" "enum_pia_status" DEFAULT 'ACTIVE' NOT NULL,
	"pia_revoked_by_usr_id" uuid,
	"pia_revoked_at" timestamp (3) with time zone,
	"pia_revoke_reason" text,
	"pia_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pia_all_attestations_required" CHECK ("ai_pia_attestations"."pia_zero_training_attested" = true AND "ai_pia_attestations"."pia_health_spi_excluded_attested" = true AND "ai_pia_attestations"."pia_human_gate_attested" = true),
	CONSTRAINT "chk_pia_revoked_consistency" CHECK ("ai_pia_attestations"."pia_status" <> 'REVOKED' OR ("ai_pia_attestations"."pia_revoked_at" IS NOT NULL AND "ai_pia_attestations"."pia_revoke_reason" IS NOT NULL AND length(btrim("ai_pia_attestations"."pia_revoke_reason")) >= 5))
);
--> statement-breakpoint
ALTER TABLE "ai_pia_attestations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ADD CONSTRAINT "ai_document_prechecks_aip_org_id_organizations_org_id_fk" FOREIGN KEY ("aip_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ADD CONSTRAINT "ai_document_prechecks_aip_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("aip_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ADD CONSTRAINT "ai_document_prechecks_aip_emp_id_employees_emp_id_fk" FOREIGN KEY ("aip_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ADD CONSTRAINT "ai_document_prechecks_aip_reviewed_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aip_reviewed_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_document_prechecks" ADD CONSTRAINT "ai_document_prechecks_aip_requested_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aip_requested_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_pia_attestations" ADD CONSTRAINT "ai_pia_attestations_pia_org_id_organizations_org_id_fk" FOREIGN KEY ("pia_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_pia_attestations" ADD CONSTRAINT "ai_pia_attestations_pia_approved_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pia_approved_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_pia_attestations" ADD CONSTRAINT "ai_pia_attestations_pia_revoked_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pia_revoked_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_aip_org_doc_created" ON "ai_document_prechecks" USING btree ("aip_org_id","aip_doc_id","aip_created_at");--> statement-breakpoint
CREATE INDEX "ix_aip_org_decision" ON "ai_document_prechecks" USING btree ("aip_org_id","aip_decision");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pia_org_active" ON "ai_pia_attestations" USING btree ("pia_org_id") WHERE "ai_pia_attestations"."pia_status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "ix_pia_org_created" ON "ai_pia_attestations" USING btree ("pia_org_id","pia_created_at");--> statement-breakpoint
CREATE POLICY "rls_ai_document_prechecks_tenant_isolation" ON "ai_document_prechecks" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_document_prechecks"."aip_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_document_prechecks"."aip_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_ai_pia_attestations_tenant_isolation" ON "ai_pia_attestations" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_pia_attestations"."pia_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_pia_attestations"."pia_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);