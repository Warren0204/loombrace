CREATE TYPE "public"."enum_pra_kind" AS ENUM('TAXABLE_EARNING', 'NON_TAXABLE_ALLOWANCE', 'SIL_CASH_CONVERSION', 'THIRTEENTH_MONTH_PAYOUT', 'LOAN_DEDUCTION', 'OTHER_DEDUCTION');--> statement-breakpoint
CREATE TYPE "public"."enum_prp_pay_frequency" AS ENUM('SEMI_MONTHLY', 'MONTHLY');--> statement-breakpoint
CREATE TYPE "public"."enum_prp_status" AS ENUM('DRAFT', 'COMPUTED', 'APPROVED', 'FINALIZED');--> statement-breakpoint
CREATE TYPE "public"."enum_prp_statutory_half" AS ENUM('FIRST_HALF', 'SECOND_HALF', 'FULL_MONTH');--> statement-breakpoint
ALTER TYPE "public"."enum_doc_category" ADD VALUE 'PAYSLIP' BEFORE 'OTHER';--> statement-breakpoint
CREATE TABLE "employee_compensation" (
	"cmp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cmp_org_id" uuid NOT NULL,
	"cmp_emp_id" uuid NOT NULL,
	"cmp_currency" varchar(8) DEFAULT 'PHP' NOT NULL,
	"cmp_pay_frequency" "enum_prp_pay_frequency" DEFAULT 'SEMI_MONTHLY' NOT NULL,
	"cmp_monthly_basic_centavos" bigint NOT NULL,
	"cmp_de_minimis_monthly_centavos" bigint DEFAULT 0 NOT NULL,
	"cmp_taxable_allowance_monthly_centavos" bigint DEFAULT 0 NOT NULL,
	"cmp_work_days_per_year" integer DEFAULT 261 NOT NULL,
	"cmp_is_mwe" boolean DEFAULT false NOT NULL,
	"cmp_sss_exempt" boolean DEFAULT false NOT NULL,
	"cmp_philhealth_exempt" boolean DEFAULT false NOT NULL,
	"cmp_pagibig_exempt" boolean DEFAULT false NOT NULL,
	"cmp_bank_name" varchar(80),
	"cmp_bank_account_masked" varchar(32),
	"cmp_bank_account_number" varchar(64),
	"cmp_effective_from" date NOT NULL,
	"cmp_effective_to" date,
	"cmp_is_current" boolean DEFAULT true NOT NULL,
	"cmp_created_by_usr_id" uuid,
	"cmp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"cmp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_cmp_non_negative_amounts" CHECK ("employee_compensation"."cmp_monthly_basic_centavos" >= 0 AND "employee_compensation"."cmp_de_minimis_monthly_centavos" >= 0 AND "employee_compensation"."cmp_taxable_allowance_monthly_centavos" >= 0 AND "employee_compensation"."cmp_work_days_per_year" IN (261, 313))
);
--> statement-breakpoint
ALTER TABLE "employee_compensation" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payroll_adjustments" (
	"pra_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pra_org_id" uuid NOT NULL,
	"pra_prp_id" uuid NOT NULL,
	"pra_emp_id" uuid NOT NULL,
	"pra_kind" "enum_pra_kind" NOT NULL,
	"pra_label" varchar(120) NOT NULL,
	"pra_amount_centavos" bigint NOT NULL,
	"pra_source_ref" varchar(120),
	"pra_created_by_usr_id" uuid,
	"pra_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pra_positive_amount" CHECK ("payroll_adjustments"."pra_amount_centavos" > 0)
);
--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payroll_items" (
	"pri_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pri_org_id" uuid NOT NULL,
	"pri_prp_id" uuid NOT NULL,
	"pri_emp_id" uuid NOT NULL,
	"pri_ou_id" uuid NOT NULL,
	"pri_cmp_id" uuid NOT NULL,
	"pri_currency" varchar(8) DEFAULT 'PHP' NOT NULL,
	"pri_monthly_basic_snapshot_centavos" bigint NOT NULL,
	"pri_period_basic_centavos" bigint NOT NULL,
	"pri_paid_leave_days_x100" integer DEFAULT 0 NOT NULL,
	"pri_unpaid_lwop_days_x100" integer DEFAULT 0 NOT NULL,
	"pri_lwop_deduction_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_late_mins" integer DEFAULT 0 NOT NULL,
	"pri_late_deduction_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_nsd_mins" integer DEFAULT 0 NOT NULL,
	"pri_nsd_pay_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_de_minimis_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_taxable_allowance_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_adjustments_taxable_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_adjustments_nontaxable_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_adjustments_deduction_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_gross_pay_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_sss_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_sss_er_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_sss_wisp_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_sss_wisp_er_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_sss_ec_er_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_philhealth_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_philhealth_er_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_pagibig_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_pagibig_er_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_taxable_income_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_withholding_tax_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_thirteenth_month_accrual_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_total_deductions_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_net_pay_centavos" bigint DEFAULT 0 NOT NULL,
	"pri_payslip_doc_id" uuid,
	"pri_payslip_sha256" varchar(64),
	"pri_is_finalized" boolean DEFAULT false NOT NULL,
	"pri_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"pri_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_pri_non_negative_statutory" CHECK ("payroll_items"."pri_monthly_basic_snapshot_centavos" >= 0 AND "payroll_items"."pri_period_basic_centavos" >= 0 AND "payroll_items"."pri_paid_leave_days_x100" >= 0 AND "payroll_items"."pri_unpaid_lwop_days_x100" >= 0 AND "payroll_items"."pri_lwop_deduction_centavos" >= 0 AND "payroll_items"."pri_late_mins" >= 0 AND "payroll_items"."pri_late_deduction_centavos" >= 0 AND "payroll_items"."pri_nsd_mins" >= 0 AND "payroll_items"."pri_nsd_pay_centavos" >= 0 AND "payroll_items"."pri_de_minimis_centavos" >= 0 AND "payroll_items"."pri_taxable_allowance_centavos" >= 0 AND "payroll_items"."pri_adjustments_taxable_centavos" >= 0 AND "payroll_items"."pri_adjustments_nontaxable_centavos" >= 0 AND "payroll_items"."pri_adjustments_deduction_centavos" >= 0 AND "payroll_items"."pri_gross_pay_centavos" >= 0 AND "payroll_items"."pri_sss_ee_centavos" >= 0 AND "payroll_items"."pri_sss_er_centavos" >= 0 AND "payroll_items"."pri_sss_wisp_ee_centavos" >= 0 AND "payroll_items"."pri_sss_wisp_er_centavos" >= 0 AND "payroll_items"."pri_sss_ec_er_centavos" >= 0 AND "payroll_items"."pri_philhealth_ee_centavos" >= 0 AND "payroll_items"."pri_philhealth_er_centavos" >= 0 AND "payroll_items"."pri_pagibig_ee_centavos" >= 0 AND "payroll_items"."pri_pagibig_er_centavos" >= 0 AND "payroll_items"."pri_taxable_income_centavos" >= 0 AND "payroll_items"."pri_withholding_tax_centavos" >= 0 AND "payroll_items"."pri_thirteenth_month_accrual_centavos" >= 0 AND "payroll_items"."pri_total_deductions_centavos" >= 0 AND "payroll_items"."pri_net_pay_centavos" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payroll_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "payroll_periods" (
	"prp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"prp_org_id" uuid NOT NULL,
	"prp_code" varchar(32) NOT NULL,
	"prp_label" varchar(120) NOT NULL,
	"prp_jurisdiction" "enum_org_jurisdiction" DEFAULT 'PH' NOT NULL,
	"prp_pay_frequency" "enum_prp_pay_frequency" DEFAULT 'SEMI_MONTHLY' NOT NULL,
	"prp_statutory_half" "enum_prp_statutory_half" DEFAULT 'FIRST_HALF' NOT NULL,
	"prp_cutoff_start_date" date NOT NULL,
	"prp_cutoff_end_date" date NOT NULL,
	"prp_pay_date" date NOT NULL,
	"prp_status" "enum_prp_status" DEFAULT 'DRAFT' NOT NULL,
	"prp_employee_count" integer DEFAULT 0 NOT NULL,
	"prp_total_gross_centavos" bigint DEFAULT 0 NOT NULL,
	"prp_total_deductions_centavos" bigint DEFAULT 0 NOT NULL,
	"prp_total_net_centavos" bigint DEFAULT 0 NOT NULL,
	"prp_computed_at" timestamp (3) with time zone,
	"prp_approved_by_usr_id" uuid,
	"prp_approved_at" timestamp (3) with time zone,
	"prp_finalized_by_usr_id" uuid,
	"prp_finalized_at" timestamp (3) with time zone,
	"prp_created_by_usr_id" uuid,
	"prp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"prp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_prp_dates" CHECK ("payroll_periods"."prp_cutoff_end_date" >= "payroll_periods"."prp_cutoff_start_date" AND "payroll_periods"."prp_pay_date" >= "payroll_periods"."prp_cutoff_end_date"),
	CONSTRAINT "chk_prp_non_negative_totals" CHECK ("payroll_periods"."prp_employee_count" >= 0 AND "payroll_periods"."prp_total_gross_centavos" >= 0 AND "payroll_periods"."prp_total_deductions_centavos" >= 0 AND "payroll_periods"."prp_total_net_centavos" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payroll_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "employee_compensation" ADD CONSTRAINT "employee_compensation_cmp_org_id_organizations_org_id_fk" FOREIGN KEY ("cmp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_compensation" ADD CONSTRAINT "employee_compensation_cmp_emp_id_employees_emp_id_fk" FOREIGN KEY ("cmp_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_compensation" ADD CONSTRAINT "employee_compensation_cmp_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("cmp_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_pra_org_id_organizations_org_id_fk" FOREIGN KEY ("pra_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_pra_prp_id_payroll_periods_prp_id_fk" FOREIGN KEY ("pra_prp_id") REFERENCES "public"."payroll_periods"("prp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_pra_emp_id_employees_emp_id_fk" FOREIGN KEY ("pra_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_pra_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("pra_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_org_id_organizations_org_id_fk" FOREIGN KEY ("pri_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_prp_id_payroll_periods_prp_id_fk" FOREIGN KEY ("pri_prp_id") REFERENCES "public"."payroll_periods"("prp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_emp_id_employees_emp_id_fk" FOREIGN KEY ("pri_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_ou_id_org_units_ou_id_fk" FOREIGN KEY ("pri_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_cmp_id_employee_compensation_cmp_id_fk" FOREIGN KEY ("pri_cmp_id") REFERENCES "public"."employee_compensation"("cmp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_pri_payslip_doc_id_employee_documents_doc_id_fk" FOREIGN KEY ("pri_payslip_doc_id") REFERENCES "public"."employee_documents"("doc_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_prp_org_id_organizations_org_id_fk" FOREIGN KEY ("prp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_prp_approved_by_usr_id_users_usr_id_fk" FOREIGN KEY ("prp_approved_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_prp_finalized_by_usr_id_users_usr_id_fk" FOREIGN KEY ("prp_finalized_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_periods" ADD CONSTRAINT "payroll_periods_prp_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("prp_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cmp_org_emp_current" ON "employee_compensation" USING btree ("cmp_org_id","cmp_emp_id") WHERE "employee_compensation"."cmp_is_current" = true;--> statement-breakpoint
CREATE INDEX "ix_cmp_org_emp" ON "employee_compensation" USING btree ("cmp_org_id","cmp_emp_id");--> statement-breakpoint
CREATE INDEX "ix_pra_org_prp_emp" ON "payroll_adjustments" USING btree ("pra_org_id","pra_prp_id","pra_emp_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_pri_org_prp_emp" ON "payroll_items" USING btree ("pri_org_id","pri_prp_id","pri_emp_id");--> statement-breakpoint
CREATE INDEX "ix_pri_org_emp_finalized" ON "payroll_items" USING btree ("pri_org_id","pri_emp_id","pri_is_finalized");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_prp_org_code" ON "payroll_periods" USING btree ("prp_org_id","prp_code");--> statement-breakpoint
CREATE INDEX "ix_prp_org_status_dates" ON "payroll_periods" USING btree ("prp_org_id","prp_status","prp_cutoff_start_date");--> statement-breakpoint
CREATE POLICY "rls_employee_compensation_tenant_isolation" ON "employee_compensation" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "employee_compensation"."cmp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "employee_compensation"."cmp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_payroll_adjustments_tenant_isolation" ON "payroll_adjustments" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "payroll_adjustments"."pra_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "payroll_adjustments"."pra_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_payroll_items_tenant_isolation" ON "payroll_items" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "payroll_items"."pri_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "payroll_items"."pri_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_payroll_periods_tenant_isolation" ON "payroll_periods" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "payroll_periods"."prp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "payroll_periods"."prp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);