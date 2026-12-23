CREATE TYPE "public"."enum_aid_scope" AS ENUM('ALL', 'PROBATION', 'ATTENDANCE');--> statement-breakpoint
CREATE TYPE "public"."enum_aid_status" AS ENUM('DRAFT', 'APPROVED_DISPATCHED', 'DISMISSED', 'SUPERSEDED');--> statement-breakpoint
CREATE TABLE "ai_anomaly_digests" (
	"aid_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"aid_org_id" uuid NOT NULL,
	"aid_pia_id" uuid NOT NULL,
	"aid_ou_id" uuid,
	"aid_scope" "enum_aid_scope" DEFAULT 'ALL' NOT NULL,
	"aid_window_start_date" date NOT NULL,
	"aid_window_end_date" date NOT NULL,
	"aid_provider_mode" varchar(32) NOT NULL,
	"aid_model_identifier" varchar(100) NOT NULL,
	"aid_input_fingerprint" varchar(64) NOT NULL,
	"aid_total_anomalies" integer DEFAULT 0 NOT NULL,
	"aid_high_severity_count" integer DEFAULT 0 NOT NULL,
	"aid_digest_json" jsonb NOT NULL,
	"aid_status" "enum_aid_status" DEFAULT 'DRAFT' NOT NULL,
	"aid_requested_by_usr_id" uuid NOT NULL,
	"aid_reviewed_by_usr_id" uuid,
	"aid_reviewed_at" timestamp (3) with time zone,
	"aid_review_note" text,
	"aid_dispatched_outbox_job_id" uuid,
	"aid_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_aid_window_valid" CHECK ("ai_anomaly_digests"."aid_window_end_date" >= "ai_anomaly_digests"."aid_window_start_date"),
	CONSTRAINT "chk_aid_fingerprint_hex" CHECK (char_length("ai_anomaly_digests"."aid_input_fingerprint") = 64),
	CONSTRAINT "chk_aid_counts_nonneg" CHECK ("ai_anomaly_digests"."aid_total_anomalies" >= 0 AND "ai_anomaly_digests"."aid_high_severity_count" >= 0 AND "ai_anomaly_digests"."aid_high_severity_count" <= "ai_anomaly_digests"."aid_total_anomalies"),
	CONSTRAINT "chk_aid_decision_audit" CHECK ("ai_anomaly_digests"."aid_status" IN ('DRAFT', 'SUPERSEDED') OR ("ai_anomaly_digests"."aid_reviewed_by_usr_id" IS NOT NULL AND "ai_anomaly_digests"."aid_reviewed_at" IS NOT NULL)),
	CONSTRAINT "chk_aid_dismiss_note_required" CHECK ("ai_anomaly_digests"."aid_status" <> 'DISMISSED' OR ("ai_anomaly_digests"."aid_review_note" IS NOT NULL AND length(btrim("ai_anomaly_digests"."aid_review_note")) >= 8)),
	CONSTRAINT "chk_aid_outbox_requires_approved" CHECK ("ai_anomaly_digests"."aid_dispatched_outbox_job_id" IS NULL OR "ai_anomaly_digests"."aid_status" = 'APPROVED_DISPATCHED')
);
--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_org_id_organizations_org_id_fk" FOREIGN KEY ("aid_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_pia_id_ai_pia_attestations_pia_id_fk" FOREIGN KEY ("aid_pia_id") REFERENCES "public"."ai_pia_attestations"("pia_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_ou_id_org_units_ou_id_fk" FOREIGN KEY ("aid_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_requested_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aid_requested_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_reviewed_by_usr_id_users_usr_id_fk" FOREIGN KEY ("aid_reviewed_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_anomaly_digests" ADD CONSTRAINT "ai_anomaly_digests_aid_dispatched_outbox_job_id_outbox_jobs_obx_id_fk" FOREIGN KEY ("aid_dispatched_outbox_job_id") REFERENCES "public"."outbox_jobs"("obx_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_aid_org_created" ON "ai_anomaly_digests" USING btree ("aid_org_id","aid_created_at");--> statement-breakpoint
CREATE INDEX "ix_aid_org_status_ou" ON "ai_anomaly_digests" USING btree ("aid_org_id","aid_status","aid_ou_id");--> statement-breakpoint
CREATE POLICY "rls_ai_anomaly_digests_tenant_isolation" ON "ai_anomaly_digests" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_anomaly_digests"."aid_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_anomaly_digests"."aid_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);