-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (PH Statutory Payroll):
-- 1. Least-privilege runtime grants for `loombrace_app`
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 4 Payroll tables
-- 3. Immutable finalized payslip trigger
--    (`trg_payroll_items_finalized_immutable` -> 405_PAYROLL_FINALIZED_IMMUTABLE)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate`,
-- `0001_rls_force_and_triggers.sql`, and `0003_leave_rls_force.sql`.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employee_compensation TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payroll_periods TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payroll_items TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.payroll_adjustments TO loombrace_app;

-- 2. Enable & Force Row Level Security on all 4 Payroll tenant-scoped tables
ALTER TABLE public.employee_compensation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_compensation FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payroll_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_items FORCE ROW LEVEL SECURITY;

ALTER TABLE public.payroll_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_adjustments FORCE ROW LEVEL SECURITY;

-- 3. Finalized Payroll Item Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_prevent_finalized_payroll_item_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.pri_is_finalized = true THEN
    RAISE EXCEPTION
      'Finalized payroll_items are immutable (405_PAYROLL_FINALIZED_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payroll_items_finalized_immutable ON public.payroll_items;
CREATE TRIGGER trg_payroll_items_finalized_immutable
  BEFORE UPDATE OR DELETE ON public.payroll_items
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_finalized_payroll_item_mutation();
