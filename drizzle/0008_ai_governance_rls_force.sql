-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (AI Governance & 201 Pre-Check):
-- 1. Least-privilege runtime grants for `loombrace_app` (SELECT/INSERT/UPDATE;
--    explicit REVOKE DELETE overriding default privileges)
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on both AI governance tenant tables
-- 3. PIA Ledger Immutability Trigger (`trg_ai_pia_attestations_immutable`)
-- 4. 201 Pre-Check Defense-in-Depth Guard Trigger (`trg_ai_document_prechecks_guard`)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants (Explicitly no DELETE)
REVOKE DELETE ON TABLE public.ai_pia_attestations FROM loombrace_app;
REVOKE DELETE ON TABLE public.ai_document_prechecks FROM loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_pia_attestations TO loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_document_prechecks TO loombrace_app;

-- 2. Enable & Force Row Level Security on both AI governance tenant-scoped tables
ALTER TABLE public.ai_pia_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_pia_attestations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.ai_document_prechecks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_document_prechecks FORCE ROW LEVEL SECURITY;

-- 3. NPC Circular No. 2026-01 PIA Attestation Ledger Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_enforce_ai_pia_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_pia_attestations records are immutable; DELETE is prohibited (405_AI_PIA_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- Permit strictly the single forward state transition ACTIVE -> REVOKED
  -- (supporting both human pia_revoked_by_usr_id UUIDs and NULL for system
  -- archive purge), locking all 12 historical attestation columns.
  IF OLD.pia_status = 'ACTIVE'
     AND NEW.pia_status = 'REVOKED'
     AND NEW.pia_revoked_at IS NOT NULL
     AND NEW.pia_revoke_reason IS NOT NULL
     AND length(btrim(NEW.pia_revoke_reason)) >= 5
     AND NEW.pia_id IS NOT DISTINCT FROM OLD.pia_id
     AND NEW.pia_org_id IS NOT DISTINCT FROM OLD.pia_org_id
     AND NEW.pia_reference_code IS NOT DISTINCT FROM OLD.pia_reference_code
     AND NEW.pia_dpo_name IS NOT DISTINCT FROM OLD.pia_dpo_name
     AND NEW.pia_approved_by_usr_id IS NOT DISTINCT FROM OLD.pia_approved_by_usr_id
     AND NEW.pia_approved_at IS NOT DISTINCT FROM OLD.pia_approved_at
     AND NEW.pia_next_review_due_at IS NOT DISTINCT FROM OLD.pia_next_review_due_at
     AND NEW.pia_enabled_scopes_json IS NOT DISTINCT FROM OLD.pia_enabled_scopes_json
     AND NEW.pia_zero_training_attested IS NOT DISTINCT FROM OLD.pia_zero_training_attested
     AND NEW.pia_health_spi_excluded_attested IS NOT DISTINCT FROM OLD.pia_health_spi_excluded_attested
     AND NEW.pia_human_gate_attested IS NOT DISTINCT FROM OLD.pia_human_gate_attested
     AND NEW.pia_created_at IS NOT DISTINCT FROM OLD.pia_created_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'ai_pia_attestations only permits ACTIVE -> REVOKED without mutating historical PIA columns (405_AI_PIA_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_pia_attestations_immutable ON public.ai_pia_attestations;
CREATE TRIGGER trg_ai_pia_attestations_immutable
  BEFORE UPDATE OR DELETE ON public.ai_pia_attestations
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_enforce_ai_pia_immutability();

-- 4. AI 201 Document Pre-Check Defense-in-Depth Guard & Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_document_prechecks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_doc_org_id uuid;
  v_doc_emp_id uuid;
  v_doc_is_health_spi boolean;
  v_doc_category public.enum_doc_category;
  v_ai_enabled boolean;
  v_has_active_pia boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT doc_org_id, doc_emp_id, doc_is_health_spi, doc_category
      INTO v_doc_org_id, v_doc_emp_id, v_doc_is_health_spi, v_doc_category
      FROM public.employee_documents
     WHERE doc_id = NEW.aip_doc_id;

    IF NOT FOUND
       OR v_doc_org_id IS DISTINCT FROM NEW.aip_org_id
       OR v_doc_emp_id IS DISTINCT FROM NEW.aip_emp_id THEN
      RAISE EXCEPTION
        'Target employee_documents record does not match organization or employee scope (403_CROSS_TENANT_DOCUMENT_FORBIDDEN)'
        USING ERRCODE = '42501';
    END IF;

    IF v_doc_is_health_spi IS TRUE OR v_doc_category = 'HEALTH_PEME' THEN
      RAISE EXCEPTION
        'HEALTH_PEME and doc_is_health_spi documents are permanently excluded from AI processing (403_AI_HEALTH_SPI_FORBIDDEN)'
        USING ERRCODE = '42501';
    END IF;

    SELECT org_ai_features_enabled
      INTO v_ai_enabled
      FROM public.organizations
     WHERE org_id = NEW.aip_org_id;

    IF NOT FOUND OR v_ai_enabled IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Optional AI features are disabled for this organization (403_AI_FEATURES_DISABLED)'
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.ai_pia_attestations
       WHERE pia_org_id = NEW.aip_org_id
         AND pia_status = 'ACTIVE'
    ) INTO v_has_active_pia;

    IF v_has_active_pia IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Active NPC Circular No. 2026-01 PIA attestation is required before AI pre-checks (403_AI_PIA_REQUIRED)'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_document_prechecks records are immutable; DELETE is prohibited (405_AI_PRECHECK_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- TG_OP = 'UPDATE': block mutation once decided/superseded, enforce strict
  -- forward-only transition out of PENDING_REVIEW, and lock all 16 analysis columns.
  IF OLD.aip_decision IN ('HUMAN_ACCEPTED', 'HUMAN_DISMISSED', 'SUPERSEDED')
     OR NEW.aip_decision = 'PENDING_REVIEW'
     OR NEW.aip_id IS DISTINCT FROM OLD.aip_id
     OR NEW.aip_org_id IS DISTINCT FROM OLD.aip_org_id
     OR NEW.aip_doc_id IS DISTINCT FROM OLD.aip_doc_id
     OR NEW.aip_emp_id IS DISTINCT FROM OLD.aip_emp_id
     OR NEW.aip_doc_sha256_hash IS DISTINCT FROM OLD.aip_doc_sha256_hash
     OR NEW.aip_provider_mode IS DISTINCT FROM OLD.aip_provider_mode
     OR NEW.aip_model_identifier IS DISTINCT FROM OLD.aip_model_identifier
     OR NEW.aip_blur_score_bps IS DISTINCT FROM OLD.aip_blur_score_bps
     OR NEW.aip_quality_grade IS DISTINCT FROM OLD.aip_quality_grade
     OR NEW.aip_detected_category IS DISTINCT FROM OLD.aip_detected_category
     OR NEW.aip_category_match IS DISTINCT FROM OLD.aip_category_match
     OR NEW.aip_confidence_bps IS DISTINCT FROM OLD.aip_confidence_bps
     OR NEW.aip_findings_json IS DISTINCT FROM OLD.aip_findings_json
     OR NEW.aip_suggested_doc_status IS DISTINCT FROM OLD.aip_suggested_doc_status
     OR NEW.aip_requested_by_usr_id IS DISTINCT FROM OLD.aip_requested_by_usr_id
     OR NEW.aip_created_at IS DISTINCT FROM OLD.aip_created_at THEN
    RAISE EXCEPTION
      'ai_document_prechecks analysis columns and finalized decisions are immutable (405_AI_PRECHECK_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_document_prechecks_guard ON public.ai_document_prechecks;
CREATE TRIGGER trg_ai_document_prechecks_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_document_prechecks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_document_prechecks();
