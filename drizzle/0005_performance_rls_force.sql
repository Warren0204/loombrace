-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Performance & OKR Cycles):
-- 1. Least-privilege runtime grants for `loombrace_app`
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 3 Performance tables
-- 3. Calibration & RA 8792 Acknowledgment Immutability Trigger
--    (`trg_performance_reviews_locked_immutable` -> 405_PERFORMANCE_REVIEW_IMMUTABLE)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.performance_cycles TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.performance_goals TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.performance_reviews TO loombrace_app;

-- 2. Enable & Force Row Level Security on all 3 Performance tenant-scoped tables
ALTER TABLE public.performance_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_cycles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.performance_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_goals FORCE ROW LEVEL SECURITY;

ALTER TABLE public.performance_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.performance_reviews FORCE ROW LEVEL SECURITY;

-- 3. Calibration & Acknowledgment Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_prevent_locked_performance_review_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.prv_status = 'ACKNOWLEDGED' THEN
    RAISE EXCEPTION
      'Locked performance_reviews are immutable (405_PERFORMANCE_REVIEW_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.prv_is_calibration_locked = true THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION
        'Locked performance_reviews are immutable (405_PERFORMANCE_REVIEW_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    -- Permit strictly the single RA 8792 acknowledgment transition (CALIBRATED -> ACKNOWLEDGED)
    -- with every identity, review, calibration, and created_at field unchanged.
    IF OLD.prv_status = 'CALIBRATED'
       AND NEW.prv_status = 'ACKNOWLEDGED'
       AND NEW.prv_id IS NOT DISTINCT FROM OLD.prv_id
       AND NEW.prv_org_id IS NOT DISTINCT FROM OLD.prv_org_id
       AND NEW.prv_pcy_id IS NOT DISTINCT FROM OLD.prv_pcy_id
       AND NEW.prv_emp_id IS NOT DISTINCT FROM OLD.prv_emp_id
       AND NEW.prv_ou_id IS NOT DISTINCT FROM OLD.prv_ou_id
       AND NEW.prv_manager_emp_id IS NOT DISTINCT FROM OLD.prv_manager_emp_id
       AND NEW.prv_self_summary IS NOT DISTINCT FROM OLD.prv_self_summary
       AND NEW.prv_self_weighted_score_x100 IS NOT DISTINCT FROM OLD.prv_self_weighted_score_x100
       AND NEW.prv_self_submitted_at IS NOT DISTINCT FROM OLD.prv_self_submitted_at
       AND NEW.prv_manager_summary IS NOT DISTINCT FROM OLD.prv_manager_summary
       AND NEW.prv_manager_strengths IS NOT DISTINCT FROM OLD.prv_manager_strengths
       AND NEW.prv_manager_growth_areas IS NOT DISTINCT FROM OLD.prv_manager_growth_areas
       AND NEW.prv_manager_weighted_score_x100 IS NOT DISTINCT FROM OLD.prv_manager_weighted_score_x100
       AND NEW.prv_manager_rating_band IS NOT DISTINCT FROM OLD.prv_manager_rating_band
       AND NEW.prv_manager_submitted_by_usr_id IS NOT DISTINCT FROM OLD.prv_manager_submitted_by_usr_id
       AND NEW.prv_manager_submitted_at IS NOT DISTINCT FROM OLD.prv_manager_submitted_at
       AND NEW.prv_calibrated_score_x100 IS NOT DISTINCT FROM OLD.prv_calibrated_score_x100
       AND NEW.prv_calibrated_rating_band IS NOT DISTINCT FROM OLD.prv_calibrated_rating_band
       AND NEW.prv_calibration_notes IS NOT DISTINCT FROM OLD.prv_calibration_notes
       AND NEW.prv_calibrated_by_usr_id IS NOT DISTINCT FROM OLD.prv_calibrated_by_usr_id
       AND NEW.prv_calibrated_at IS NOT DISTINCT FROM OLD.prv_calibrated_at
       AND NEW.prv_is_calibration_locked IS NOT DISTINCT FROM OLD.prv_is_calibration_locked
       AND NEW.prv_created_at IS NOT DISTINCT FROM OLD.prv_created_at THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION
      'Locked performance_reviews are immutable (405_PERFORMANCE_REVIEW_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_performance_reviews_locked_immutable ON public.performance_reviews;
CREATE TRIGGER trg_performance_reviews_locked_immutable
  BEFORE UPDATE OR DELETE ON public.performance_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_locked_performance_review_mutation();
