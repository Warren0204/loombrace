CREATE TYPE "public"."enum_pcy_kind" AS ENUM('ANNUAL', 'SEMI_ANNUAL', 'QUARTERLY', 'CUSTOM');--> statement-breakpoint
CREATE TYPE "public"."enum_pcy_status" AS ENUM('DRAFT', 'GOAL_SETTING', 'SELF_REVIEW', 'MANAGER_REVIEW', 'CALIBRATION', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."enum_pgl_kind" AS ENUM('OKR', 'KPI', 'COMPETENCY');--> statement-breakpoint
CREATE TYPE "public"."enum_pgl_status" AS ENUM('DRAFT', 'ACTIVE', 'LOCKED', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."enum_prv_rating_band" AS ENUM('EXCEEDS_EXPECTATIONS', 'MEETS_EXPECTATIONS', 'PARTIALLY_MEETS', 'NEEDS_IMPROVEMENT');--> statement-breakpoint
CREATE TYPE "public"."enum_prv_status" AS ENUM('NOT_STARTED', 'SELF_SUBMITTED', 'MANAGER_SUBMITTED', 'CALIBRATED', 'ACKNOWLEDGED');--> statement-breakpoint
ALTER TYPE "public"."enum_doc_category" ADD VALUE 'PERFORMANCE_REVIEW' BEFORE 'OTHER';--> statement-breakpoint
CREATE TABLE "performance_cycles" (
	"pcy_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pcy_org_id" uuid NOT NULL,
	"pcy_code" varchar(32) NOT NULL,
	"pcy_title" varchar(120) NOT NULL,
	"pcy_kind" "enum_pcy_kind" DEFAULT 'ANNUAL' NOT NULL,
	"pcy_period_start_date" date NOT NULL,
	"pcy_period_end_date" date NOT NULL,
	"pcy_self_review_due_date" date NOT NULL,
	"pcy_manager_review_due_date" date NOT NULL,
	"pcy_calibration_due_date" date NOT NULL,
	"pcy_status" "enum_pcy_status" DEFAULT 'DRAFT' NOT NULL,
	"pcy_rating_scale_max" integer DEFAULT 5 NOT NULL,
	"pcy_require_weight_sum_100" boolean DEFAULT true NOT NULL,
	"pcy_created_by_usr_id" uuid,
	"pcy_closed_by_usr_id" uuid,
	"pcy_closed_at" timestamp (3) with time zone,
	"pcy_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"pcy_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pcy_dates" CHECK ("performance_cycles"."pcy_period_end_date" >= "performance_cycles"."pcy_period_start_date" AND "performance_cycles"."pcy_manager_review_due_date" >= "performance_cycles"."pcy_self_review_due_date" AND "performance_cycles"."pcy_calibration_due_date" >= "performance_cycles"."pcy_manager_review_due_date"),
	CONSTRAINT "chk_pcy_rating_scale" CHECK ("performance_cycles"."pcy_rating_scale_max" BETWEEN 3 AND 5)
);
--> statement-breakpoint
ALTER TABLE "performance_cycles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "performance_goals" (
	"pgl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pgl_org_id" uuid NOT NULL,
	"pgl_pcy_id" uuid NOT NULL,
	"pgl_emp_id" uuid NOT NULL,
	"pgl_ou_id" uuid NOT NULL,
	"pgl_kind" "enum_pgl_kind" DEFAULT 'OKR' NOT NULL,
	"pgl_title" varchar(160) NOT NULL,
	"pgl_description" text DEFAULT '' NOT NULL,
	"pgl_key_results_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pgl_weight_pct" integer NOT NULL,
	"pgl_progress_pct" integer DEFAULT 0 NOT NULL,
	"pgl_self_score_x100" integer,
	"pgl_manager_score_x100" integer,
	"pgl_status" "enum_pgl_status" DEFAULT 'ACTIVE' NOT NULL,
	"pgl_created_by_usr_id" uuid,
	"pgl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"pgl_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pgl_weight_bounds" CHECK ("performance_goals"."pgl_weight_pct" BETWEEN 1 AND 100),
	CONSTRAINT "chk_pgl_progress_bounds" CHECK ("performance_goals"."pgl_progress_pct" BETWEEN 0 AND 100),
	CONSTRAINT "chk_pgl_score_bounds" CHECK (("performance_goals"."pgl_self_score_x100" IS NULL OR "performance_goals"."pgl_self_score_x100" BETWEEN 100 AND 500) AND ("performance_goals"."pgl_manager_score_x100" IS NULL OR "performance_goals"."pgl_manager_score_x100" BETWEEN 100 AND 500))
);
--> statement-breakpoint
ALTER TABLE "performance_goals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "performance_reviews" (
	"prv_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prv_org_id" uuid NOT NULL,
	"prv_pcy_id" uuid NOT NULL,
	"prv_emp_id" uuid NOT NULL,
	"prv_ou_id" uuid NOT NULL,
	"prv_manager_emp_id" uuid,
	"prv_status" "enum_prv_status" DEFAULT 'NOT_STARTED' NOT NULL,
	"prv_self_summary" text,
	"prv_self_weighted_score_x100" integer,
	"prv_self_submitted_at" timestamp (3) with time zone,
	"prv_manager_summary" text,
	"prv_manager_strengths" text,
	"prv_manager_growth_areas" text,
	"prv_manager_weighted_score_x100" integer,
	"prv_manager_rating_band" "enum_prv_rating_band",
	"prv_manager_submitted_by_usr_id" uuid,
	"prv_manager_submitted_at" timestamp (3) with time zone,
	"prv_calibrated_score_x100" integer,
	"prv_calibrated_rating_band" "enum_prv_rating_band",
	"prv_calibration_notes" text,
	"prv_calibrated_by_usr_id" uuid,
	"prv_calibrated_at" timestamp (3) with time zone,
	"prv_is_calibration_locked" boolean DEFAULT false NOT NULL,
	"prv_ack_consent_checked" boolean DEFAULT false NOT NULL,
	"prv_ack_typed_name" varchar(160),
	"prv_ack_employee_comment" text,
	"prv_ack_ip" varchar(64),
	"prv_ack_user_agent" varchar(256),
	"prv_acknowledged_at" timestamp (3) with time zone,
	"prv_archived_doc_id" uuid,
	"prv_archived_pdf_sha256" varchar(64),
	"prv_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"prv_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_prv_score_bounds" CHECK (("performance_reviews"."prv_self_weighted_score_x100" IS NULL OR "performance_reviews"."prv_self_weighted_score_x100" BETWEEN 100 AND 500) AND ("performance_reviews"."prv_manager_weighted_score_x100" IS NULL OR "performance_reviews"."prv_manager_weighted_score_x100" BETWEEN 100 AND 500) AND ("performance_reviews"."prv_calibrated_score_x100" IS NULL OR "performance_reviews"."prv_calibrated_score_x100" BETWEEN 100 AND 500)),
	CONSTRAINT "chk_prv_ack_requires_consent_and_hash" CHECK ("performance_reviews"."prv_status" <> 'ACKNOWLEDGED' OR ("performance_reviews"."prv_is_calibration_locked" = true AND "performance_reviews"."prv_ack_consent_checked" = true AND "performance_reviews"."prv_ack_typed_name" IS NOT NULL AND length(trim("performance_reviews"."prv_ack_typed_name")) >= 2 AND "performance_reviews"."prv_acknowledged_at" IS NOT NULL AND "performance_reviews"."prv_archived_doc_id" IS NOT NULL AND "performance_reviews"."prv_archived_pdf_sha256" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "performance_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "performance_cycles" ADD CONSTRAINT "performance_cycles_pcy_org_id_organizations_org_id_fk" FOREIGN KEY ("pcy_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_cycles" ADD CONSTRAINT "performance_cycles_pcy_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pcy_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_cycles" ADD CONSTRAINT "performance_cycles_pcy_closed_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pcy_closed_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_pgl_org_id_organizations_org_id_fk" FOREIGN KEY ("pgl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_pgl_pcy_id_performance_cycles_pcy_id_fk" FOREIGN KEY ("pgl_pcy_id") REFERENCES "public"."performance_cycles"("pcy_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_pgl_emp_id_employees_emp_id_fk" FOREIGN KEY ("pgl_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_pgl_ou_id_org_units_ou_id_fk" FOREIGN KEY ("pgl_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_goals" ADD CONSTRAINT "performance_goals_pgl_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pgl_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_org_id_organizations_org_id_fk" FOREIGN KEY ("prv_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_pcy_id_performance_cycles_pcy_id_fk" FOREIGN KEY ("prv_pcy_id") REFERENCES "public"."performance_cycles"("pcy_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_emp_id_employees_emp_id_fk" FOREIGN KEY ("prv_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_ou_id_org_units_ou_id_fk" FOREIGN KEY ("prv_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_manager_emp_id_employees_emp_id_fk" FOREIGN KEY ("prv_manager_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_manager_submitted_by_usr_id_users_usr_id_fk" FOREIGN KEY ("prv_manager_submitted_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_calibrated_by_usr_id_users_usr_id_fk" FOREIGN KEY ("prv_calibrated_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_reviews" ADD CONSTRAINT "performance_reviews_prv_archived_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("prv_archived_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pcy_org_code" ON "performance_cycles" USING btree ("pcy_org_id","pcy_code");--> statement-breakpoint
CREATE INDEX "idx_pcy_org_status" ON "performance_cycles" USING btree ("pcy_org_id","pcy_status");--> statement-breakpoint
CREATE INDEX "idx_pgl_org_pcy_emp" ON "performance_goals" USING btree ("pgl_org_id","pgl_pcy_id","pgl_emp_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_prv_org_pcy_emp" ON "performance_reviews" USING btree ("prv_org_id","prv_pcy_id","prv_emp_id");--> statement-breakpoint
CREATE INDEX "idx_prv_org_pcy_status" ON "performance_reviews" USING btree ("prv_org_id","prv_pcy_id","prv_status");--> statement-breakpoint
CREATE INDEX "idx_prv_org_emp" ON "performance_reviews" USING btree ("prv_org_id","prv_emp_id");--> statement-breakpoint
CREATE POLICY "rls_performance_cycles_tenant_isolation" ON "performance_cycles" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "performance_cycles"."pcy_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "performance_cycles"."pcy_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_performance_goals_tenant_isolation" ON "performance_goals" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "performance_goals"."pgl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "performance_goals"."pgl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_performance_reviews_tenant_isolation" ON "performance_reviews" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "performance_reviews"."prv_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "performance_reviews"."prv_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);