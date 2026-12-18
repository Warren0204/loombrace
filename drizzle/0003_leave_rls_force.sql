-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Leave & Time-Off):
-- 1. Least-privilege runtime grants for `loombrace_app`
--    (append-only `leave_ledger_entries`)
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 4 Leave tables
-- 3. Immutable ledger trigger (`trg_leave_ledger_immutable` -> 405_LEAVE_LEDGER_IMMUTABLE)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and
-- `0001_rls_force_and_triggers.sql` locally, on Neon `dev`, and in CI.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.leave_policies TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.leave_balances TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.leave_requests TO loombrace_app;
GRANT SELECT, INSERT ON TABLE public.leave_ledger_entries TO loombrace_app;

-- Enforce append-only leave ledger at the PostgreSQL privilege layer
REVOKE UPDATE, DELETE ON TABLE public.leave_ledger_entries FROM loombrace_app;

-- 2. Enable & Force Row Level Security on all 4 Leave tenant-scoped tables
ALTER TABLE public.leave_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_policies FORCE ROW LEVEL SECURITY;

ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_balances FORCE ROW LEVEL SECURITY;

ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.leave_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_ledger_entries FORCE ROW LEVEL SECURITY;

-- 3. Append-Only Leave Ledger Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_prevent_leave_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'leave_ledger_entries is append-only; % operations are prohibited (405_LEAVE_LEDGER_IMMUTABLE)',
    TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_ledger_immutable ON public.leave_ledger_entries;
CREATE TRIGGER trg_leave_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.leave_ledger_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_leave_ledger_mutation();
