CREATE TYPE "public"."enum_scl_resource_type" AS ENUM('USER', 'GROUP');--> statement-breakpoint
CREATE TYPE "public"."enum_scm_status" AS ENUM('ACTIVE', 'REVOKED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."enum_idp_protocol" AS ENUM('OIDC', 'SAML_2_0');--> statement-breakpoint
CREATE TYPE "public"."enum_idp_status" AS ENUM('DRAFT', 'ACTIVE', 'DISABLED');--> statement-breakpoint
CREATE TABLE "identity_providers" (
	"idp_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idp_org_id" uuid NOT NULL,
	"idp_dmn_id" uuid NOT NULL,
	"idp_protocol" "enum_idp_protocol" NOT NULL,
	"idp_display_name" varchar(120) NOT NULL,
	"idp_status" "enum_idp_status" DEFAULT 'DRAFT' NOT NULL,
	"idp_enforce_sso_only" boolean DEFAULT false NOT NULL,
	"idp_jit_provisioning_enabled" boolean DEFAULT false NOT NULL,
	"idp_oidc_issuer_url" varchar(512),
	"idp_oidc_client_id" varchar(256),
	"idp_oidc_client_secret_enc" text,
	"idp_oidc_authorization_endpoint" varchar(512),
	"idp_oidc_token_endpoint" varchar(512),
	"idp_oidc_jwks_uri" varchar(512),
	"idp_oidc_scopes" varchar(256) DEFAULT 'openid email profile' NOT NULL,
	"idp_saml_entity_id" varchar(512),
	"idp_saml_sso_url" varchar(512),
	"idp_saml_x509_cert_pem" text,
	"idp_saml_cert_sha256" varchar(64),
	"idp_saml_name_id_format" varchar(256) DEFAULT 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress' NOT NULL,
	"idp_created_by_usr_id" uuid,
	"idp_updated_by_usr_id" uuid,
	"idp_last_verified_at" timestamp (3) with time zone,
	"idp_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"idp_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_idp_oidc_required" CHECK ("identity_providers"."idp_protocol" <> 'OIDC' OR ("identity_providers"."idp_oidc_issuer_url" IS NOT NULL AND "identity_providers"."idp_oidc_client_id" IS NOT NULL)),
	CONSTRAINT "chk_idp_saml_required" CHECK ("identity_providers"."idp_protocol" <> 'SAML_2_0' OR ("identity_providers"."idp_saml_entity_id" IS NOT NULL AND "identity_providers"."idp_saml_sso_url" IS NOT NULL AND "identity_providers"."idp_saml_x509_cert_pem" IS NOT NULL AND "identity_providers"."idp_saml_cert_sha256" IS NOT NULL)),
	CONSTRAINT "chk_idp_enforce_requires_active" CHECK (NOT "identity_providers"."idp_enforce_sso_only" OR "identity_providers"."idp_status" = 'ACTIVE')
);
--> statement-breakpoint
ALTER TABLE "identity_providers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scim_directory_links" (
	"scl_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scl_org_id" uuid NOT NULL,
	"scl_resource_type" "enum_scl_resource_type" NOT NULL,
	"scl_external_id" varchar(256) NOT NULL,
	"scl_emp_id" uuid,
	"scl_ou_id" uuid,
	"scl_last_synced_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"scl_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"scl_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_scl_target_match" CHECK (("scim_directory_links"."scl_resource_type" = 'USER' AND "scim_directory_links"."scl_emp_id" IS NOT NULL AND "scim_directory_links"."scl_ou_id" IS NULL) OR ("scim_directory_links"."scl_resource_type" = 'GROUP' AND "scim_directory_links"."scl_ou_id" IS NOT NULL AND "scim_directory_links"."scl_emp_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "scim_directory_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "scim_tokens" (
	"scm_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scm_org_id" uuid NOT NULL,
	"scm_name" varchar(120) NOT NULL,
	"scm_token_prefix" varchar(24) NOT NULL,
	"scm_token_hash" varchar(64) NOT NULL,
	"scm_status" "enum_scm_status" DEFAULT 'ACTIVE' NOT NULL,
	"scm_expires_at" timestamp (3) with time zone,
	"scm_last_used_at" timestamp (3) with time zone,
	"scm_last_used_ip" varchar(64),
	"scm_created_by_usr_id" uuid,
	"scm_revoked_by_usr_id" uuid,
	"scm_revoked_at" timestamp (3) with time zone,
	"scm_created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"scm_updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_scm_hash_hex" CHECK (char_length("scim_tokens"."scm_token_hash") = 64),
	CONSTRAINT "chk_scm_revoked_consistency" CHECK ("scim_tokens"."scm_status" <> 'REVOKED' OR "scim_tokens"."scm_revoked_at" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "scim_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "identity_providers" ADD CONSTRAINT "identity_providers_idp_org_id_organizations_org_id_fk" FOREIGN KEY ("idp_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_providers" ADD CONSTRAINT "identity_providers_idp_dmn_id_organization_domains_dmn_id_fk" FOREIGN KEY ("idp_dmn_id") REFERENCES "public"."organization_domains"("dmn_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_providers" ADD CONSTRAINT "identity_providers_idp_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("idp_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_providers" ADD CONSTRAINT "identity_providers_idp_updated_by_usr_id_users_usr_id_fk" FOREIGN KEY ("idp_updated_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_directory_links" ADD CONSTRAINT "scim_directory_links_scl_org_id_organizations_org_id_fk" FOREIGN KEY ("scl_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_directory_links" ADD CONSTRAINT "scim_directory_links_scl_emp_id_employees_emp_id_fk" FOREIGN KEY ("scl_emp_id") REFERENCES "public"."employees"("emp_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_directory_links" ADD CONSTRAINT "scim_directory_links_scl_ou_id_org_units_ou_id_fk" FOREIGN KEY ("scl_ou_id") REFERENCES "public"."org_units"("ou_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_tokens" ADD CONSTRAINT "scim_tokens_scm_org_id_organizations_org_id_fk" FOREIGN KEY ("scm_org_id") REFERENCES "public"."organizations"("org_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_tokens" ADD CONSTRAINT "scim_tokens_scm_created_by_usr_id_users_usr_id_fk" FOREIGN KEY ("scm_created_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scim_tokens" ADD CONSTRAINT "scim_tokens_scm_revoked_by_usr_id_users_usr_id_fk" FOREIGN KEY ("scm_revoked_by_usr_id") REFERENCES "public"."users"("usr_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_idp_org_dmn_protocol" ON "identity_providers" USING btree ("idp_org_id","idp_dmn_id","idp_protocol");--> statement-breakpoint
CREATE INDEX "idx_idp_org_status" ON "identity_providers" USING btree ("idp_org_id","idp_status");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scl_org_type_ext" ON "scim_directory_links" USING btree ("scl_org_id","scl_resource_type","scl_external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scl_org_emp" ON "scim_directory_links" USING btree ("scl_org_id","scl_emp_id") WHERE "scim_directory_links"."scl_emp_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scl_org_ou" ON "scim_directory_links" USING btree ("scl_org_id","scl_ou_id") WHERE "scim_directory_links"."scl_ou_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_scm_token_hash" ON "scim_tokens" USING btree ("scm_token_hash");--> statement-breakpoint
CREATE INDEX "idx_scm_org_status" ON "scim_tokens" USING btree ("scm_org_id","scm_status");--> statement-breakpoint
CREATE POLICY "rls_identity_providers_tenant_isolation" ON "identity_providers" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "identity_providers"."idp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "identity_providers"."idp_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_scim_directory_links_tenant_isolation" ON "scim_directory_links" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "scim_directory_links"."scl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "scim_directory_links"."scl_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "rls_scim_tokens_tenant_isolation" ON "scim_tokens" AS PERMISSIVE FOR ALL TO "loombrace_app" USING (current_setting('app.bypass_rls', true) = 'on' OR "scim_tokens"."scm_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid) WITH CHECK (current_setting('app.bypass_rls', true) = 'on' OR "scim_tokens"."scm_org_id" = nullif(current_setting('app.organization_id', true), '')::uuid);