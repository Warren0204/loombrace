-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Offboarding & IT Assets):
-- 1. Least-privilege runtime grants for `loombrace_app`
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 3 Offboarding / Asset tables
-- 3. Completed Offboarding Case Immutability Trigger
--    (`trg_offboarding_cases_completed_immutable` -> 405_OFFBOARDING_COMPLETED_IMMUTABLE)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.it_assets TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.offboarding_cases TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.offboarding_clearances TO loombrace_app;

-- 2. Enable & Force Row Level Security on all 3 Offboarding tenant-scoped tables
ALTER TABLE public.it_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.it_assets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.offboarding_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offboarding_cases FORCE ROW LEVEL SECURITY;

ALTER TABLE public.offboarding_clearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offboarding_clearances FORCE ROW LEVEL SECURITY;

-- 3. Completed Offboarding Case Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_prevent_completed_offboarding_case_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.ofb_status = 'COMPLETED' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION
        'Completed offboarding_cases are immutable (405_OFFBOARDING_COMPLETED_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    -- Permit strictly the single statutory first-time post-completion COE issuance
    -- with all 21 non-COE columns strictly unchanged.
    IF OLD.ofb_coe_doc_id IS NULL
       AND NEW.ofb_coe_doc_id IS NOT NULL
       AND NEW.ofb_coe_pdf_sha256 IS NOT NULL
       AND NEW.ofb_coe_issued_at IS NOT NULL
       AND NEW.ofb_id IS NOT DISTINCT FROM OLD.ofb_id
       AND NEW.ofb_org_id IS NOT DISTINCT FROM OLD.ofb_org_id
       AND NEW.ofb_emp_id IS NOT DISTINCT FROM OLD.ofb_emp_id
       AND NEW.ofb_ou_id IS NOT DISTINCT FROM OLD.ofb_ou_id
       AND NEW.ofb_manager_emp_id IS NOT DISTINCT FROM OLD.ofb_manager_emp_id
       AND NEW.ofb_successor_emp_id IS NOT DISTINCT FROM OLD.ofb_successor_emp_id
       AND NEW.ofb_reason IS NOT DISTINCT FROM OLD.ofb_reason
       AND NEW.ofb_notice_date IS NOT DISTINCT FROM OLD.ofb_notice_date
       AND NEW.ofb_last_working_date IS NOT DISTINCT FROM OLD.ofb_last_working_date
       AND NEW.ofb_final_pay_due_date IS NOT DISTINCT FROM OLD.ofb_final_pay_due_date
       AND NEW.ofb_status IS NOT DISTINCT FROM OLD.ofb_status
       AND NEW.ofb_kill_switch_executed_at IS NOT DISTINCT FROM OLD.ofb_kill_switch_executed_at
       AND NEW.ofb_kill_switch_by_usr_id IS NOT DISTINCT FROM OLD.ofb_kill_switch_by_usr_id
       AND NEW.ofb_final_pay_cleared_at IS NOT DISTINCT FROM OLD.ofb_final_pay_cleared_at
       AND NEW.ofb_final_pay_cleared_by_usr_id IS NOT DISTINCT FROM OLD.ofb_final_pay_cleared_by_usr_id
       AND NEW.ofb_final_pay_prp_id IS NOT DISTINCT FROM OLD.ofb_final_pay_prp_id
       AND NEW.ofb_unreturned_asset_deduction_centavos IS NOT DISTINCT FROM OLD.ofb_unreturned_asset_deduction_centavos
       AND NEW.ofb_exit_notes IS NOT DISTINCT FROM OLD.ofb_exit_notes
       AND NEW.ofb_created_by_usr_id IS NOT DISTINCT FROM OLD.ofb_created_by_usr_id
       AND NEW.ofb_completed_at IS NOT DISTINCT FROM OLD.ofb_completed_at
       AND NEW.ofb_created_at IS NOT DISTINCT FROM OLD.ofb_created_at THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION
      'Completed offboarding_cases are immutable (405_OFFBOARDING_COMPLETED_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_offboarding_cases_completed_immutable ON public.offboarding_cases;
CREATE TRIGGER trg_offboarding_cases_completed_immutable
  BEFORE UPDATE OR DELETE ON public.offboarding_cases
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_completed_offboarding_case_mutation();
