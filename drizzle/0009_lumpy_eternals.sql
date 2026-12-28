CREATE TYPE "public"."enum_ahd_audience" AS ENUM('ALL_ACTIVE_STAFF', 'MANAGERS_AND_HR', 'HR_ONLY');--> statement-breakpoint
CREATE TYPE "public"."enum_ahd_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');--> statement-breakpoint
CREATE TYPE "public"."enum_ahq_feedback" AS ENUM('UNREVIEWED', 'HELPFUL', 'FLAGGED_FOR_HR_REVIEW');--> statement-breakpoint
CREATE TABLE "ai_handbook_chunks" (
	"ahc_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ahc_org_id" uuid NOT NULL,
	"ahc_ahd_id" uuid NOT NULL,
	"ahc_chunk_index" integer NOT NULL,
	"ahc_section_heading" varchar(180) NOT NULL,
	"ahc_content_text" text NOT NULL,
	"ahc_content_sha256" varchar(64) NOT NULL,
	"ahc_token_count" integer NOT NULL,
	"ahc_keywords_json" jsonb NOT NULL,
	"ahc_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ahc_bounds" CHECK ("ai_handbook_chunks"."ahc_chunk_index" >= 0 AND "ai_handbook_chunks"."ahc_token_count" > 0),
	CONSTRAINT "chk_ahc_sha256_hex" CHECK (char_length("ai_handbook_chunks"."ahc_content_sha256") = 64)
);
--> statement-breakpoint
ALTER TABLE "ai_handbook_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_handbook_documents" (
	"ahd_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ahd_org_id" uuid NOT NULL,
	"ahd_ou_id" uuid,
	"ahd_slug" varchar(80) NOT NULL,
	"ahd_title" varchar(180) NOT NULL,
	"ahd_category" varchar(64) NOT NULL,
	"ahd_version_label" varchar(32) NOT NULL,
	"ahd_audience_scope" "enum_ahd_audience" DEFAULT 'ALL_ACTIVE_STAFF' NOT NULL,
	"ahd_effective_date" date NOT NULL,
	"ahd_source_markdown" text NOT NULL,
	"ahd_content_sha256" varchar(64) NOT NULL,
	"ahd_chunk_count" integer DEFAULT 0 NOT NULL,
	"ahd_status" "enum_ahd_status" DEFAULT 'DRAFT' NOT NULL,
	"ahd_authored_by_usr_id" uuid NOT NULL,
	"ahd_published_by_usr_id" uuid,
	"ahd_published_at" timestamp (3) with time zone,
	"ahd_archived_by_usr_id" uuid,
	"ahd_archived_at" timestamp (3) with time zone,
	"ahd_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ahd_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ahd_sha256_hex" CHECK (char_length("ai_handbook_documents"."ahd_content_sha256") = 64),
	CONSTRAINT "chk_ahd_chunk_count_nonneg" CHECK ("ai_handbook_documents"."ahd_chunk_count" >= 0),
	CONSTRAINT "chk_ahd_published_audit" CHECK ("ai_handbook_documents"."ahd_status" <> 'PUBLISHED' OR ("ai_handbook_documents"."ahd_published_by_usr_id" IS NOT NULL AND "ai_handbook_documents"."ahd_published_at" IS NOT NULL AND "ai_handbook_documents"."ahd_chunk_count" > 0)),
	CONSTRAINT "chk_ahd_archived_audit" CHECK ("ai_handbook_documents"."ahd_status" <> 'ARCHIVED' OR "ai_handbook_documents"."ahd_archived_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_handbook_queries" (
	"ahq_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ahq_org_id" uuid NOT NULL,
	"ahq_pia_id" uuid NOT NULL,
	"ahq_requested_by_usr_id" uuid NOT NULL,
	"ahq_requester_role_snapshot" varchar(32) NOT NULL,
	"ahq_requester_ou_id" uuid,
	"ahq_question_text" text NOT NULL,
	"ahq_question_fingerprint" varchar(64) NOT NULL,
	"ahq_provider_mode" varchar(32) NOT NULL,
	"ahq_model_identifier" varchar(100) NOT NULL,
	"ahq_grounded_citation_count" integer NOT NULL,
	"ahq_abstained" boolean NOT NULL,
	"ahq_response_json" jsonb NOT NULL,
	"ahq_feedback_status" "enum_ahq_feedback" DEFAULT 'UNREVIEWED' NOT NULL,
	"ahq_feedback_by_usr_id" uuid,
	"ahq_feedback_at" timestamp (3) with time zone,
	"ahq_feedback_note" text,
	"ahq_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ahq_fingerprint_hex" CHECK (char_length("ai_handbook_queries"."ahq_question_fingerprint") = 64),
	CONSTRAINT "chk_ahq_citation_count_nonneg" CHECK ("ai_handbook_queries"."ahq_grounded_citation_count" >= 0),
	CONSTRAINT "chk_ahq_abstain_citation_consistency" CHECK (("ai_handbook_queries"."ahq_abstained" = true AND "ai_handbook_queries"."ahq_grounded_citation_count" = 0) OR ("ai_handbook_queries"."ahq_abstained" = false AND "ai_handbook_queries"."ahq_grounded_citation_count" > 0)),
	CONSTRAINT "chk_ahq_feedback_audit" CHECK ("ai_handbook_queries"."ahq_feedback_status" = 'UNREVIEWED' OR ("ai_handbook_queries"."ahq_feedback_by_usr_id" IS NOT NULL AND "ai_handbook_queries"."ahq_feedback_at" IS NOT NULL)),
	CONSTRAINT "chk_ahq_flagged_note_required" CHECK ("ai_handbook_queries"."ahq_feedback_status" <> 'FLAGGED_FOR_HR_REVIEW' OR ("ai_handbook_queries"."ahq_feedback_note" IS NOT NULL AND length(btrim("ai_handbook_queries"."ahq_feedback_note")) >= 8))
);
--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_handbook_chunks" ADD CONSTRAINT "ai_handbook_chunks_ahc_org_id_organizations_org_id_fk" FOREIGN KEY ("ahc_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_chunks" ADD CONSTRAINT "ai_handbook_chunks_ahc_ahd_id_ai_handbook_documents_ahd_id_fk" FOREIGN KEY ("ahc_ahd_id") REFERENCES "public"."ai_handbook_documents"("ahd_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ADD CONSTRAINT "ai_handbook_documents_ahd_org_id_organizations_org_id_fk" FOREIGN KEY ("ahd_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ADD CONSTRAINT "ai_handbook_documents_ahd_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ahd_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ADD CONSTRAINT "ai_handbook_documents_ahd_authored_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ahd_authored_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ADD CONSTRAINT "ai_handbook_documents_ahd_published_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ahd_published_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_documents" ADD CONSTRAINT "ai_handbook_documents_ahd_archived_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ahd_archived_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ADD CONSTRAINT "ai_handbook_queries_ahq_org_id_organizations_org_id_fk" FOREIGN KEY ("ahq_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ADD CONSTRAINT "ai_handbook_queries_ahq_pia_id_ai_pia_attestations_pia_id_fk" FOREIGN KEY ("ahq_pia_id") REFERENCES "public"."ai_pia_attestations"("pia_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ADD CONSTRAINT "ai_handbook_queries_ahq_requested_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ahq_requested_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ADD CONSTRAINT "ai_handbook_queries_ahq_requester_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ahq_requester_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_handbook_queries" ADD CONSTRAINT "ai_handbook_queries_ahq_feedback_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ahq_feedback_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ahc_doc_chunk_index" ON "ai_handbook_chunks" USING btree ("ahc_ahd_id","ahc_chunk_index");--> statement-breakpoint
CREATE INDEX "ix_ahc_org_doc" ON "ai_handbook_chunks" USING btree ("ahc_org_id","ahc_ahd_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ahd_org_slug_published" ON "ai_handbook_documents" USING btree ("ahd_org_id","ahd_slug") WHERE "ai_handbook_documents"."ahd_status" = 'PUBLISHED';--> statement-breakpoint
CREATE INDEX "ix_ahd_org_status_audience" ON "ai_handbook_documents" USING btree ("ahd_org_id","ahd_status","ahd_audience_scope");--> statement-breakpoint
CREATE INDEX "ix_ahq_org_created" ON "ai_handbook_queries" USING btree ("ahq_org_id","ahq_created_at");--> statement-breakpoint
CREATE INDEX "ix_ahq_org_requester_created" ON "ai_handbook_queries" USING btree ("ahq_org_id","ahq_requested_by_usr_id","ahq_created_at");--> statement-breakpoint
CREATE POLICY "rls_ai_handbook_chunks_tenant_isolation" ON "ai_handbook_chunks" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_chunks"."ahc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_chunks"."ahc_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_ai_handbook_documents_tenant_isolation" ON "ai_handbook_documents" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_documents"."ahd_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_documents"."ahd_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_ai_handbook_queries_tenant_isolation" ON "ai_handbook_queries" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_queries"."ahq_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "ai_handbook_queries"."ahq_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);