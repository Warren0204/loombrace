CREATE TYPE "public"."enum_aie_feedback" AS ENUM('UNREVIEWED', 'HELPFUL', 'FLAGGED_FOR_LEGAL_REVIEW');--> statement-breakpoint
CREATE TYPE "public"."enum_aig_domain" AS ENUM('ATTENDANCE_BREAK', 'PROBATION', 'VAULT_RETENTION', 'ESIGN_NOTARIZATION', 'PRIVACY_BREACH', 'OFFBOARDING_PAYROLL', 'ACCESS_RBAC');--> statement-breakpoint
CREATE TABLE "ai_guardrail_explanations" (
	"aie_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aie_org_id" uuid NOT NULL,
	"aie_pia_id" uuid NOT NULL,
	"aie_requested_by_usr_id" uuid NOT NULL,
	"aie_requested_by_grp_code" varchar(64) NOT NULL,
	"aie_domain" "enum_aig_domain" NOT NULL,
	"aie_guardrail_code" varchar(96) NOT NULL,
	"aie_context_fingerprint" varchar(64) NOT NULL,
	"aie_provider_mode" varchar(32) NOT NULL,
	"aie_model_identifier" varchar(100) NOT NULL,
	"aie_explanation_json" jsonb NOT NULL,
	"aie_feedback_status" "enum_aie_feedback" DEFAULT 'UNREVIEWED' NOT NULL,
	"aie_feedback_by_usr_id" uuid,
	"aie_feedback_at" timestamp (3) with time zone,
	"aie_feedback_note" text,
	"aie_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_aie_fingerprint_hex" CHECK (char_length("ai_guardrail_explanations"."aie_context_fingerprint") = 64),
	CONSTRAINT "chk_aie_feedback_audit" CHECK ("ai_guardrail_explanations"."aie_feedback_status" = 'UNREVIEWED' OR ("ai_guardrail_explanations"."aie_feedback_by_usr_id" IS NOT NULL AND "ai_guardrail_explanations"."aie_feedback_at" IS NOT NULL)),
	CONSTRAINT "chk_aie_flagged_note_required" CHECK ("ai_guardrail_explanations"."aie_feedback_status" <> 'FLAGGED_FOR_LEGAL_REVIEW' OR ("ai_guardrail_explanations"."aie_feedback_note" IS NOT NULL AND length(btrim("ai_guardrail_explanations"."aie_feedback_note")) >= 8))
);
--> statement-breakpoint
ALTER TABLE "ai_guardrail_explanations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_guardrail_explanations" ADD CONSTRAINT "ai_guardrail_explanations_aie_org_id_organizations_org_id_fk" FOREIGN KEY ("aie_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_guardrail_explanations" ADD CONSTRAINT "ai_guardrail_explanations_aie_pia_id_ai_pia_attestations_pia_id_fk" FOREIGN KEY ("aie_pia_id") REFERENCES "public"."ai_pia_attestations"("pia_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_guardrail_explanations" ADD CONSTRAINT "ai_guardrail_explanations_aie_requested_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aie_requested_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_guardrail_explanations" ADD CONSTRAINT "ai_guardrail_explanations_aie_feedback_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aie_feedback_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_aie_org_created" ON "ai_guardrail_explanations" USING btree ("aie_org_id","aie_created_at");--> statement-breakpoint
CREATE INDEX "ix_aie_org_domain_code" ON "ai_guardrail_explanations" USING btree ("aie_org_id","aie_domain","aie_guardrail_code");--> statement-breakpoint
CREATE POLICY "rls_ai_guardrail_explanations_tenant_isolation" ON "ai_guardrail_explanations" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_guardrail_explanations"."aie_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_guardrail_explanations"."aie_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);