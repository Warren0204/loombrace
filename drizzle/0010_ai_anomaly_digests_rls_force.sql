-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Governed Probation & Attendance
-- Anomaly Digests — `ANOMALY_DIGEST` PIA Scope):
-- 1. Least-privilege runtime grants for `loombrace_app` on
--    `public.ai_anomaly_digests` (explicit REVOKE DELETE before GRANT)
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on `public.ai_anomaly_digests`
-- 3. Defense-in-depth guard & immutability trigger (`trg_ai_anomaly_digests_guard`):
--    - BEFORE INSERT: org_ai_features_enabled = true, active PIA covering
--      `ANOMALY_DIGEST` matching (aid_pia_id, aid_org_id), same-tenant aid_ou_id
--      when non-null, aid_status = 'DRAFT', and aid_dispatched_outbox_job_id IS NULL.
--    - BEFORE DELETE: unconditionally prohibited (405_AI_DIGEST_IMMUTABLE).
--    - BEFORE UPDATE: strictly permits DRAFT -> APPROVED_DISPATCHED | DISMISSED |
--      SUPERSEDED while locking all 15 immutable digest and metadata columns.
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants (Explicitly no DELETE)
REVOKE DELETE ON TABLE public.ai_anomaly_digests FROM loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_anomaly_digests TO loombrace_app;

-- 2. Enable & Force Row Level Security on ai_anomaly_digests
ALTER TABLE public.ai_anomaly_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_anomaly_digests FORCE ROW LEVEL SECURITY;

-- 3. Defense-in-Depth Guard & Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_anomaly_digests()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled boolean;
  v_has_digest_pia boolean;
  v_ou_in_org boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT org_ai_features_enabled
      INTO v_ai_enabled
      FROM public.organizations
     WHERE org_id = NEW.aid_org_id;

    IF NOT FOUND OR v_ai_enabled IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Optional AI features are disabled for this organization (403_AI_FEATURES_DISABLED)'
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.ai_pia_attestations
       WHERE pia_id = NEW.aid_pia_id
         AND pia_org_id = NEW.aid_org_id
         AND pia_status = 'ACTIVE'
         AND pia_enabled_scopes_json @> '["ANOMALY_DIGEST"]'::jsonb
    ) INTO v_has_digest_pia;

    IF v_has_digest_pia IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Active NPC Circular No. 2026-01 PIA attestation covering ANOMALY_DIGEST is required (403_AI_PIA_SCOPE_REQUIRED)'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.aid_ou_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.org_units
         WHERE ou_id = NEW.aid_ou_id
           AND ou_org_id = NEW.aid_org_id
      ) INTO v_ou_in_org;

      IF v_ou_in_org IS DISTINCT FROM true THEN
        RAISE EXCEPTION
          'Target organization unit does not belong to this organization (403_OUT_OF_OU_SCOPE)'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.aid_status IS DISTINCT FROM 'DRAFT'
       OR NEW.aid_dispatched_outbox_job_id IS NOT NULL THEN
      RAISE EXCEPTION
        'ai_anomaly_digests must be inserted in DRAFT status with NULL outbox job (405_AI_DIGEST_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_anomaly_digests records are immutable; DELETE is prohibited (405_AI_DIGEST_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- TG_OP = 'UPDATE': permit strictly the single forward transition
  -- DRAFT -> APPROVED_DISPATCHED | DISMISSED | SUPERSEDED while locking all 15
  -- immutable digest and metadata columns.
  IF OLD.aid_status = 'DRAFT'
     AND NEW.aid_status IN ('APPROVED_DISPATCHED', 'DISMISSED', 'SUPERSEDED')
     AND NOT (NEW.aid_id IS DISTINCT FROM OLD.aid_id)
     AND NOT (NEW.aid_org_id IS DISTINCT FROM OLD.aid_org_id)
     AND NOT (NEW.aid_pia_id IS DISTINCT FROM OLD.aid_pia_id)
     AND NOT (NEW.aid_ou_id IS DISTINCT FROM OLD.aid_ou_id)
     AND NOT (NEW.aid_scope IS DISTINCT FROM OLD.aid_scope)
     AND NOT (NEW.aid_window_start_date IS DISTINCT FROM OLD.aid_window_start_date)
     AND NOT (NEW.aid_window_end_date IS DISTINCT FROM OLD.aid_window_end_date)
     AND NOT (NEW.aid_provider_mode IS DISTINCT FROM OLD.aid_provider_mode)
     AND NOT (NEW.aid_model_identifier IS DISTINCT FROM OLD.aid_model_identifier)
     AND NOT (NEW.aid_input_fingerprint IS DISTINCT FROM OLD.aid_input_fingerprint)
     AND NOT (NEW.aid_total_anomalies IS DISTINCT FROM OLD.aid_total_anomalies)
     AND NOT (NEW.aid_high_severity_count IS DISTINCT FROM OLD.aid_high_severity_count)
     AND NOT (NEW.aid_digest_json IS DISTINCT FROM OLD.aid_digest_json)
     AND NOT (NEW.aid_requested_by_usr_id IS DISTINCT FROM OLD.aid_requested_by_usr_id)
     AND NOT (NEW.aid_created_at IS DISTINCT FROM OLD.aid_created_at) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'ai_anomaly_digests only permits DRAFT -> APPROVED_DISPATCHED | DISMISSED | SUPERSEDED without mutating digest columns (405_AI_DIGEST_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_anomaly_digests_guard ON public.ai_anomaly_digests;
CREATE TRIGGER trg_ai_anomaly_digests_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_anomaly_digests
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_anomaly_digests();
