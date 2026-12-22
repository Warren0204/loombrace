-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Enterprise SSO & SCIM 2.0):
-- 1. Least-privilege runtime grants for `loombrace_app`
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 3 SSO / SCIM tables
-- 3. Verified Domain Guard Trigger (`trg_idp_verified_domain_guard`)
-- 4. SCIM Token Hash Immutability Trigger (`trg_scim_tokens_hash_immutable`)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.identity_providers TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scim_tokens TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scim_directory_links TO loombrace_app;

-- 2. Enable & Force Row Level Security on all 3 SSO/SCIM tenant-scoped tables
ALTER TABLE public.identity_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_providers FORCE ROW LEVEL SECURITY;

ALTER TABLE public.scim_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scim_tokens FORCE ROW LEVEL SECURITY;

ALTER TABLE public.scim_directory_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scim_directory_links FORCE ROW LEVEL SECURITY;

-- 3. Identity Provider Verified Domain & Tenant Ownership Guard Trigger
CREATE OR REPLACE FUNCTION public.fn_enforce_idp_verified_domain()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_dmn_org_id uuid;
  v_dmn_verified boolean;
BEGIN
  SELECT dmn_org_id, dmn_is_verified
    INTO v_dmn_org_id, v_dmn_verified
    FROM public.organization_domains
   WHERE dmn_id = NEW.idp_dmn_id;

  IF NOT FOUND OR v_dmn_org_id IS DISTINCT FROM NEW.idp_org_id THEN
    RAISE EXCEPTION
      'Domain does not belong to this organization (403_CROSS_TENANT_DOMAIN_FORBIDDEN)'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.idp_status = 'ACTIVE' AND v_dmn_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION
      'Active identity_providers require a verified domain (412_VERIFIED_DOMAIN_REQUIRED)'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_idp_verified_domain_guard ON public.identity_providers;
CREATE TRIGGER trg_idp_verified_domain_guard
  BEFORE INSERT OR UPDATE ON public.identity_providers
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_enforce_idp_verified_domain();

-- 4. SCIM Token Hash & Identity Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_prevent_scim_token_hash_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.scm_id IS DISTINCT FROM OLD.scm_id
     OR NEW.scm_org_id IS DISTINCT FROM OLD.scm_org_id
     OR NEW.scm_token_hash IS DISTINCT FROM OLD.scm_token_hash
     OR NEW.scm_token_prefix IS DISTINCT FROM OLD.scm_token_prefix
     OR NEW.scm_created_at IS DISTINCT FROM OLD.scm_created_at THEN
    RAISE EXCEPTION
      'SCIM token hash and identity fields are immutable (405_SCIM_TOKEN_HASH_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scim_tokens_hash_immutable ON public.scim_tokens;
CREATE TRIGGER trg_scim_tokens_hash_immutable
  BEFORE UPDATE ON public.scim_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_scim_token_hash_mutation();
