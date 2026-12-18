CREATE TYPE "public"."enum_lvp_accrual_method" AS ENUM('ANNUAL_GRANT', 'MONTHLY_ACCRUAL', 'STATUTORY_EVENT');--> statement-breakpoint
CREATE TYPE "public"."enum_lvp_category" AS ENUM('PH_SIL', 'VACATION', 'SICK', 'PH_MATERNITY', 'PH_PATERNITY', 'PH_SOLO_PARENT', 'PH_VAWC', 'PH_MAGNA_CARTA', 'UNPAID_LWOP', 'GLOBAL_PTO', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."enum_lvl_entry_type" AS ENUM('ANNUAL_GRANT', 'MONTHLY_ACCRUAL', 'CARRY_OVER', 'REQUEST_HOLD', 'REQUEST_RELEASE', 'REQUEST_DEDUCT', 'SIL_MONETIZATION', 'HR_ADJUSTMENT');--> statement-breakpoint
CREATE TYPE "public"."enum_lvr_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "leave_balances" (
	"lvb_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lvb_org_id" uuid NOT NULL,
	"lvb_emp_id" uuid NOT NULL,
	"lvb_lvp_id" uuid NOT NULL,
	"lvb_cycle_year" integer NOT NULL,
	"lvb_entitled_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_accrued_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_carried_over_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_used_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_pending_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_monetized_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvb_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_lvb_non_negative" CHECK ("leave_balances"."lvb_entitled_days" >= 0 AND "leave_balances"."lvb_accrued_days" >= 0 AND "leave_balances"."lvb_carried_over_days" >= 0 AND "leave_balances"."lvb_used_days" >= 0 AND "leave_balances"."lvb_pending_days" >= 0 AND "leave_balances"."lvb_monetized_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "leave_balances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "leave_ledger_entries" (
	"lvl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lvl_org_id" uuid NOT NULL,
	"lvl_lvb_id" uuid NOT NULL,
	"lvl_lvr_id" uuid,
	"lvl_entry_type" "enum_lvl_entry_type" NOT NULL,
	"lvl_delta_days" numeric(6, 2) NOT NULL,
	"lvl_actor_usr_id" uuid,
	"lvl_notes" text DEFAULT '' NOT NULL,
	"lvl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leave_ledger_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "leave_policies" (
	"lvp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lvp_org_id" uuid NOT NULL,
	"lvp_code" varchar(64) NOT NULL,
	"lvp_name" text NOT NULL,
	"lvp_category" "enum_lvp_category" NOT NULL,
	"lvp_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"lvp_is_paid" boolean DEFAULT true NOT NULL,
	"lvp_is_statutory" boolean DEFAULT false NOT NULL,
	"lvp_annual_entitlement_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvp_accrual_method" "enum_lvp_accrual_method" DEFAULT 'ANNUAL_GRANT' NOT NULL,
	"lvp_max_carry_over_days" numeric(6, 2) DEFAULT '0.00' NOT NULL,
	"lvp_is_convertible_to_cash" boolean DEFAULT false NOT NULL,
	"lvp_min_tenure_months" integer DEFAULT 0 NOT NULL,
	"lvp_requires_attachment" boolean DEFAULT false NOT NULL,
	"lvp_attachment_is_medical_spi" boolean DEFAULT false NOT NULL,
	"lvp_allow_half_day" boolean DEFAULT true NOT NULL,
	"lvp_is_active" boolean DEFAULT true NOT NULL,
	"lvp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"lvp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_lvp_non_negative_days" CHECK ("leave_policies"."lvp_annual_entitlement_days" >= 0 AND "leave_policies"."lvp_max_carry_over_days" >= 0 AND "leave_policies"."lvp_min_tenure_months" >= 0)
);
--> statement-breakpoint
ALTER TABLE "leave_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"lvr_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lvr_org_id" uuid NOT NULL,
	"lvr_emp_id" uuid NOT NULL,
	"lvr_lvp_id" uuid NOT NULL,
	"lvr_cycle_year" integer NOT NULL,
	"lvr_start_date" date NOT NULL,
	"lvr_end_date" date NOT NULL,
	"lvr_is_half_day" boolean DEFAULT false NOT NULL,
	"lvr_half_day_slot" varchar(16),
	"lvr_requested_days" numeric(6, 2) NOT NULL,
	"lvr_is_paid_snapshot" boolean DEFAULT true NOT NULL,
	"lvr_reason" text DEFAULT '' NOT NULL,
	"lvr_attachment_doc_id" uuid,
	"lvr_status" "enum_lvr_status" DEFAULT 'PENDING' NOT NULL,
	"lvr_reviewed_by_usr_id" uuid,
	"lvr_reviewed_at" timestamp (3) with time zone,
	"lvr_decision_notes" text,
	"lvr_cancelled_at" timestamp (3) with time zone,
	"lvr_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"lvr_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_lvr_date_range" CHECK ("leave_requests"."lvr_end_date" >= "leave_requests"."lvr_start_date"),
	CONSTRAINT "chk_lvr_positive_days" CHECK ("leave_requests"."lvr_requested_days" > 0),
	CONSTRAINT "chk_lvr_half_day_single_date" CHECK (NOT "leave_requests"."lvr_is_half_day" OR "leave_requests"."lvr_start_date" = "leave_requests"."lvr_end_date"),
	CONSTRAINT "chk_lvr_half_day_slot" CHECK ((NOT "leave_requests"."lvr_is_half_day" AND "leave_requests"."lvr_half_day_slot" IS NULL) OR ("leave_requests"."lvr_is_half_day" AND "leave_requests"."lvr_half_day_slot" IN ('FIRST_HALF', 'SECOND_HALF')))
);
--> statement-breakpoint
ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_lvb_org_id_organizations_org_id_fk" FOREIGN KEY ("lvb_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_lvb_emp_id_employees_emp_id_fk" FOREIGN KEY ("lvb_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_balances" ADD CONSTRAINT "leave_balances_lvb_lvp_id_leave_policies_lvp_id_fk" FOREIGN KEY ("lvb_lvp_id") REFERENCES "public"."leave_policies"("lvp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "leave_ledger_entries_lvl_org_id_organizations_org_id_fk" FOREIGN KEY ("lvl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "leave_ledger_entries_lvl_lvb_id_leave_balances_lvb_id_fk" FOREIGN KEY ("lvl_lvb_id") REFERENCES "public"."leave_balances"("lvb_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "leave_ledger_entries_lvl_lvr_id_leave_requests_lvr_id_fk" FOREIGN KEY ("lvl_lvr_id") REFERENCES "public"."leave_requests"("lvr_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_ledger_entries" ADD CONSTRAINT "leave_ledger_entries_lvl_actor_usr_id_users_usr_id_fk" FOREIGN KEY ("lvl_actor_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_lvp_org_id_organizations_org_id_fk" FOREIGN KEY ("lvp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_lvr_org_id_organizations_org_id_fk" FOREIGN KEY ("lvr_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_lvr_emp_id_employees_emp_id_fk" FOREIGN KEY ("lvr_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_lvr_lvp_id_leave_policies_lvp_id_fk" FOREIGN KEY ("lvr_lvp_id") REFERENCES "public"."leave_policies"("lvp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_lvr_attachment_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("lvr_attachment_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_lvr_reviewed_by_usr_id_users_usr_id_fk" FOREIGN KEY ("lvr_reviewed_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_lvb_org_emp_lvp_year" ON "leave_balances" USING btree ("lvb_org_id","lvb_emp_id","lvb_lvp_id","lvb_cycle_year");--> statement-breakpoint
CREATE INDEX "idx_lvb_org_emp_year" ON "leave_balances" USING btree ("lvb_org_id","lvb_emp_id","lvb_cycle_year");--> statement-breakpoint
CREATE INDEX "idx_lvl_org_lvb_created" ON "leave_ledger_entries" USING btree ("lvl_org_id","lvl_lvb_id","lvl_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_lvp_org_code" ON "leave_policies" USING btree ("lvp_org_id","lvp_code");--> statement-breakpoint
CREATE INDEX "idx_lvp_org_active" ON "leave_policies" USING btree ("lvp_org_id","lvp_is_active");--> statement-breakpoint
CREATE INDEX "idx_lvr_org_emp_dates" ON "leave_requests" USING btree ("lvr_org_id","lvr_emp_id","lvr_start_date","lvr_end_date");--> statement-breakpoint
CREATE INDEX "idx_lvr_org_status" ON "leave_requests" USING btree ("lvr_org_id","lvr_status");--> statement-breakpoint
CREATE POLICY "rls_leave_balances_tenant_isolation" ON "leave_balances" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "leave_balances"."lvb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "leave_balances"."lvb_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_leave_ledger_entries_tenant_isolation" ON "leave_ledger_entries" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "leave_ledger_entries"."lvl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "leave_ledger_entries"."lvl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_leave_policies_tenant_isolation" ON "leave_policies" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "leave_policies"."lvp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "leave_policies"."lvp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_leave_requests_tenant_isolation" ON "leave_requests" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "leave_requests"."lvr_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "leave_requests"."lvr_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);