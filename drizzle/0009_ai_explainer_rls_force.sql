-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Compliance Guardrail Explainer
-- & Symmetrical Cross-Scope AI Trigger Hardening):
-- 1. Least-privilege runtime grants for `loombrace_app` on
--    `public.ai_guardrail_explanations` (explicit REVOKE DELETE before GRANT)
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on `public.ai_guardrail_explanations`
-- 3. Symmetrical cross-scope hardening of `fn_guard_ai_document_prechecks()`
--    requiring active PIA scope `DOC_OCR_BLUR` (`403_AI_PIA_SCOPE_REQUIRED`)
-- 4. Compliance Guardrail Explainer defense-in-depth guard & immutability
--    trigger (`trg_ai_guardrail_explanations_guard`)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants (Explicitly no DELETE)
REVOKE DELETE ON TABLE public.ai_guardrail_explanations FROM loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_guardrail_explanations TO loombrace_app;

-- 2. Enable & Force Row Level Security on ai_guardrail_explanations
ALTER TABLE public.ai_guardrail_explanations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_guardrail_explanations FORCE ROW LEVEL SECURITY;

-- 3. Symmetrical cross-scope hardening of `fn_guard_ai_document_prechecks()`
--    Closes SQL bypass where an active PIA covering only `COMPLIANCE_EXPLAINER`
--    could otherwise insert rows into `ai_document_prechecks`.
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
  v_pia_scopes jsonb;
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

    SELECT pia_enabled_scopes_json
      INTO v_pia_scopes
      FROM public.ai_pia_attestations
     WHERE pia_org_id = NEW.aip_org_id
       AND pia_status = 'ACTIVE'
     LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Active NPC Circular No. 2026-01 PIA attestation is required before AI pre-checks (403_AI_PIA_REQUIRED)'
        USING ERRCODE = '42501';
    END IF;

    IF v_pia_scopes IS NULL OR NOT (v_pia_scopes @> '["DOC_OCR_BLUR"]'::jsonb) THEN
      RAISE EXCEPTION
        'Active PIA attestation does not include scope DOC_OCR_BLUR (403_AI_PIA_SCOPE_REQUIRED)'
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

-- 4. Compliance Guardrail Explainer Defense-in-Depth Guard & Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_guardrail_explanations()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled boolean;
  v_has_explainer_pia boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT org_ai_features_enabled
      INTO v_ai_enabled
      FROM public.organizations
     WHERE org_id = NEW.aie_org_id;

    IF NOT FOUND OR v_ai_enabled IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Optional AI features are disabled for this organization (403_AI_FEATURES_DISABLED)'
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.ai_pia_attestations
       WHERE pia_id = NEW.aie_pia_id
         AND pia_org_id = NEW.aie_org_id
         AND pia_status = 'ACTIVE'
         AND pia_enabled_scopes_json @> '["COMPLIANCE_EXPLAINER"]'::jsonb
    ) INTO v_has_explainer_pia;

    IF v_has_explainer_pia IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Active NPC Circular No. 2026-01 PIA attestation covering COMPLIANCE_EXPLAINER is required (403_AI_PIA_SCOPE_REQUIRED)'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_guardrail_explanations records are immutable; DELETE is prohibited (405_AI_EXPLANATION_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- TG_OP = 'UPDATE': permit strictly the single forward human-review transition
  -- UNREVIEWED -> HELPFUL | FLAGGED_FOR_LEGAL_REVIEW while locking all 12 immutable
  -- explanation and metadata columns.
  IF OLD.aie_feedback_status = 'UNREVIEWED'
     AND NEW.aie_feedback_status IN ('HELPFUL', 'FLAGGED_FOR_LEGAL_REVIEW')
     AND NEW.aie_feedback_by_usr_id IS NOT NULL
     AND NEW.aie_feedback_at IS NOT NULL
     AND NOT (NEW.aie_id IS DISTINCT FROM OLD.aie_id)
     AND NOT (NEW.aie_org_id IS DISTINCT FROM OLD.aie_org_id)
     AND NOT (NEW.aie_pia_id IS DISTINCT FROM OLD.aie_pia_id)
     AND NOT (NEW.aie_requested_by_usr_id IS DISTINCT FROM OLD.aie_requested_by_usr_id)
     AND NOT (NEW.aie_requested_by_grp_code IS DISTINCT FROM OLD.aie_requested_by_grp_code)
     AND NOT (NEW.aie_domain IS DISTINCT FROM OLD.aie_domain)
     AND NOT (NEW.aie_guardrail_code IS DISTINCT FROM OLD.aie_guardrail_code)
     AND NOT (NEW.aie_context_fingerprint IS DISTINCT FROM OLD.aie_context_fingerprint)
     AND NOT (NEW.aie_provider_mode IS DISTINCT FROM OLD.aie_provider_mode)
     AND NOT (NEW.aie_model_identifier IS DISTINCT FROM OLD.aie_model_identifier)
     AND NOT (NEW.aie_explanation_json IS DISTINCT FROM OLD.aie_explanation_json)
     AND NOT (NEW.aie_created_at IS DISTINCT FROM OLD.aie_created_at) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'ai_guardrail_explanations only permits UNREVIEWED -> HELPFUL | FLAGGED_FOR_LEGAL_REVIEW without mutating explanation columns (405_AI_EXPLANATION_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_guardrail_explanations_guard ON public.ai_guardrail_explanations;
CREATE TRIGGER trg_ai_guardrail_explanations_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_guardrail_explanations
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_guardrail_explanations();
