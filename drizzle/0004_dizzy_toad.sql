CREATE TYPE "public"."enum_ast_category" AS ENUM('LAPTOP', 'MONITOR', 'ACCESS_BADGE', 'HARDWARE_SECURITY_KEY', 'MOBILE_DEVICE', 'PERIPHERAL', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."enum_ast_status" AS ENUM('AVAILABLE', 'ASSIGNED', 'RETURN_PENDING', 'RETURNED', 'LOST_OR_DAMAGED', 'RETIRED');--> statement-breakpoint
CREATE TYPE "public"."enum_clr_department" AS ENUM('IT_ASSETS', 'FINANCE', 'MANAGER_HANDOVER', 'HR_DOCUMENTS');--> statement-breakpoint
CREATE TYPE "public"."enum_clr_status" AS ENUM('PENDING', 'CLEARED', 'WAIVED', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."enum_ofb_status" AS ENUM('INITIATED', 'IN_CLEARANCE', 'CLEARED_FOR_FINAL_PAY', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."enum_ofb_reason" AS ENUM('VOLUNTARY_RESIGNATION', 'INVOLUNTARY_TERMINATION', 'END_OF_CONTRACT', 'PROBATION_NON_REGULARIZATION', 'RETIREMENT', 'MUTUAL_SEPARATION');--> statement-breakpoint
ALTER TYPE "public"."enum_doc_category" ADD VALUE 'CERTIFICATE_OF_EMPLOYMENT' BEFORE 'OTHER';--> statement-breakpoint
CREATE TABLE "it_assets" (
	"ast_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ast_org_id" uuid NOT NULL,
	"ast_asset_tag" varchar(64) NOT NULL,
	"ast_category" "enum_ast_category" NOT NULL,
	"ast_model_name" varchar(160) NOT NULL,
	"ast_serial_number" varchar(120),
	"ast_status" "enum_ast_status" DEFAULT 'AVAILABLE' NOT NULL,
	"ast_assigned_emp_id" uuid,
	"ast_assigned_ou_id" uuid,
	"ast_assigned_at" timestamp (3) with time zone,
	"ast_returned_at" timestamp (3) with time zone,
	"ast_return_condition" varchar(256),
	"ast_replacement_value_centavos" bigint DEFAULT 0 NOT NULL,
	"ast_notes" text DEFAULT '' NOT NULL,
	"ast_created_by_usr_id" uuid,
	"ast_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ast_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ast_value_non_negative" CHECK ("it_assets"."ast_replacement_value_centavos" >= 0),
	CONSTRAINT "chk_ast_assigned_consistency" CHECK (("it_assets"."ast_status" IN ('ASSIGNED', 'RETURN_PENDING') AND "it_assets"."ast_assigned_emp_id" IS NOT NULL) OR ("it_assets"."ast_status" IN ('AVAILABLE', 'RETURNED', 'RETIRED') AND "it_assets"."ast_assigned_emp_id" IS NULL) OR "it_assets"."ast_status" = 'LOST_OR_DAMAGED')
);
--> statement-breakpoint
ALTER TABLE "it_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "offboarding_cases" (
	"ofb_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ofb_org_id" uuid NOT NULL,
	"ofb_emp_id" uuid NOT NULL,
	"ofb_ou_id" uuid NOT NULL,
	"ofb_manager_emp_id" uuid,
	"ofb_successor_emp_id" uuid,
	"ofb_reason" "enum_ofb_reason" NOT NULL,
	"ofb_notice_date" date NOT NULL,
	"ofb_last_working_date" date NOT NULL,
	"ofb_final_pay_due_date" date NOT NULL,
	"ofb_status" "enum_ofb_status" DEFAULT 'INITIATED' NOT NULL,
	"ofb_kill_switch_executed_at" timestamp (3) with time zone,
	"ofb_kill_switch_by_usr_id" uuid,
	"ofb_final_pay_cleared_at" timestamp (3) with time zone,
	"ofb_final_pay_cleared_by_usr_id" uuid,
	"ofb_final_pay_prp_id" uuid,
	"ofb_unreturned_asset_deduction_centavos" bigint DEFAULT 0 NOT NULL,
	"ofb_coe_doc_id" uuid,
	"ofb_coe_pdf_sha256" varchar(64),
	"ofb_coe_issued_at" timestamp (3) with time zone,
	"ofb_exit_notes" text,
	"ofb_created_by_usr_id" uuid,
	"ofb_completed_at" timestamp (3) with time zone,
	"ofb_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ofb_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_ofb_dates" CHECK ("offboarding_cases"."ofb_last_working_date" >= "offboarding_cases"."ofb_notice_date" AND "offboarding_cases"."ofb_final_pay_due_date" >= "offboarding_cases"."ofb_last_working_date"),
	CONSTRAINT "chk_ofb_deduction_non_negative" CHECK ("offboarding_cases"."ofb_unreturned_asset_deduction_centavos" >= 0),
	CONSTRAINT "chk_ofb_coe_consistency" CHECK ("offboarding_cases"."ofb_coe_doc_id" IS NULL OR ("offboarding_cases"."ofb_coe_pdf_sha256" IS NOT NULL AND "offboarding_cases"."ofb_coe_issued_at" IS NOT NULL)),
	CONSTRAINT "chk_ofb_completed_requires_kill_switch_and_clearance" CHECK ("offboarding_cases"."ofb_status" <> 'COMPLETED' OR ("offboarding_cases"."ofb_kill_switch_executed_at" IS NOT NULL AND "offboarding_cases"."ofb_final_pay_cleared_at" IS NOT NULL AND "offboarding_cases"."ofb_completed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "offboarding_cases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "offboarding_clearances" (
	"clr_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clr_org_id" uuid NOT NULL,
	"clr_ofb_id" uuid NOT NULL,
	"clr_emp_id" uuid NOT NULL,
	"clr_ou_id" uuid NOT NULL,
	"clr_department" "enum_clr_department" NOT NULL,
	"clr_status" "enum_clr_status" DEFAULT 'PENDING' NOT NULL,
	"clr_signoff_notes" text DEFAULT '' NOT NULL,
	"clr_signed_off_by_usr_id" uuid,
	"clr_signed_off_at" timestamp (3) with time zone,
	"clr_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"clr_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "it_assets" ADD CONSTRAINT "it_assets_ast_org_id_organizations_org_id_fk" FOREIGN KEY ("ast_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_assets" ADD CONSTRAINT "it_assets_ast_assigned_emp_id_employees_emp_id_fk" FOREIGN KEY ("ast_assigned_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_assets" ADD CONSTRAINT "it_assets_ast_assigned_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ast_assigned_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "it_assets" ADD CONSTRAINT "it_assets_ast_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ast_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_org_id_organizations_org_id_fk" FOREIGN KEY ("ofb_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_emp_id_employees_emp_id_fk" FOREIGN KEY ("ofb_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_ou_id_org_units_ou_id_fk" FOREIGN KEY ("ofb_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_manager_emp_id_employees_emp_id_fk" FOREIGN KEY ("ofb_manager_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_successor_emp_id_employees_emp_id_fk" FOREIGN KEY ("ofb_successor_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_kill_switch_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ofb_kill_switch_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_final_pay_cleared_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ofb_final_pay_cleared_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_final_pay_prp_id_payroll_periods_prp_id_fk" FOREIGN KEY ("ofb_final_pay_prp_id") REFERENCES "public"."payroll_periods"("prp_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_coe_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("ofb_coe_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_cases" ADD CONSTRAINT "offboarding_cases_ofb_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("ofb_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ADD CONSTRAINT "offboarding_clearances_clr_org_id_organizations_org_id_fk" FOREIGN KEY ("clr_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ADD CONSTRAINT "offboarding_clearances_clr_ofb_id_offboarding_cases_ofb_id_fk" FOREIGN KEY ("clr_ofb_id") REFERENCES "public"."offboarding_cases"("ofb_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ADD CONSTRAINT "offboarding_clearances_clr_emp_id_employees_emp_id_fk" FOREIGN KEY ("clr_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ADD CONSTRAINT "offboarding_clearances_clr_ou_id_org_units_ou_id_fk" FOREIGN KEY ("clr_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offboarding_clearances" ADD CONSTRAINT "offboarding_clearances_clr_signed_off_by_usr_id_users_usr_id_fk" FOREIGN KEY ("clr_signed_off_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ast_org_tag" ON "it_assets" USING btree ("ast_org_id","ast_asset_tag");--> statement-breakpoint
CREATE INDEX "idx_ast_org_emp" ON "it_assets" USING btree ("ast_org_id","ast_assigned_emp_id");--> statement-breakpoint
CREATE INDEX "idx_ast_org_status" ON "it_assets" USING btree ("ast_org_id","ast_status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_ofb_org_emp_active" ON "offboarding_cases" USING btree ("ofb_org_id","ofb_emp_id") WHERE "offboarding_cases"."ofb_status" <> 'CANCELLED';--> statement-breakpoint
CREATE INDEX "idx_ofb_org_status" ON "offboarding_cases" USING btree ("ofb_org_id","ofb_status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clr_org_ofb_dept" ON "offboarding_clearances" USING btree ("clr_org_id","clr_ofb_id","clr_department");--> statement-breakpoint
CREATE INDEX "idx_clr_org_ofb" ON "offboarding_clearances" USING btree ("clr_org_id","clr_ofb_id");--> statement-breakpoint
CREATE POLICY "rls_it_assets_tenant_isolation" ON "it_assets" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "it_assets"."ast_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "it_assets"."ast_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_offboarding_cases_tenant_isolation" ON "offboarding_cases" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "offboarding_cases"."ofb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "offboarding_cases"."ofb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_offboarding_clearances_tenant_isolation" ON "offboarding_clearances" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "offboarding_clearances"."clr_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "offboarding_clearances"."clr_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);