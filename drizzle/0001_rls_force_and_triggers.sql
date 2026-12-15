-- =============================================================================
-- Loombrace Post-Migration Security Enforcement:
-- 1. Least-privilege runtime grants for `loombrace_app` (append-only `audit_logs`)
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 23 tenant-scoped tables
-- 3. Immutable & continuity triggers (`trg_audit_logs_immutable`,
--    `trg_probation_criteria_lock`, `trg_protect_last_org_owner`)
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it can be applied safely right after `drizzle-kit migrate` locally and in CI.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
GRANT USAGE ON SCHEMA public TO loombrace_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO loombrace_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO loombrace_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO loombrace_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO loombrace_app;

-- Enforce append-only audit logs at the PostgreSQL privilege layer
REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM loombrace_app;

-- 2. Enable & Force Row Level Security on all 23 tenant-scoped tables
--    (Global Better Auth tables: users, sessions, accounts, verifications,
--     two_factors, passkeys intentionally remain outside tenant RLS.)

-- 02-tenant-billing (4)
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_domains FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_entitlements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions FORCE ROW LEVEL SECURITY;

-- 03-identity-org (6)
ALTER TABLE public.org_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_units FORCE ROW LEVEL SECURITY;
ALTER TABLE public.permission_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE public.membership_group_scopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_group_scopes FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees FORCE ROW LEVEL SECURITY;
ALTER TABLE public.it_provisioning_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.it_provisioning_tickets FORCE ROW LEVEL SECURITY;

-- 04-vault-esign (3)
ALTER TABLE public.document_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE public.esign_envelopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.esign_envelopes FORCE ROW LEVEL SECURITY;

-- 05-attendance (4)
ALTER TABLE public.shift_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shift_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.break_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.break_logs FORCE ROW LEVEL SECURITY;

-- 06-probation-compliance (6)
ALTER TABLE public.probation_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.probation_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.probation_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.probation_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.employee_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_evaluations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.security_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_incidents FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbox_jobs FORCE ROW LEVEL SECURITY;

-- 3. Immutability & Continuity Triggers

-- 3a. Append-Only Audit Log Immutability
CREATE OR REPLACE FUNCTION public.fn_prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'audit_logs is append-only; % operations are prohibited (405_AUDIT_LOG_IMMUTABLE)',
    TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_prevent_audit_log_mutation();

-- 3b. Day-1 Probation Standards Immutability (Labor Code Art. 296 / Abbott / Sameer)
CREATE OR REPLACE FUNCTION public.fn_lock_day1_probation_criteria()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.ppl_signed_esg_id IS NOT NULL THEN
    IF NEW.ppl_locked_criteria_json IS DISTINCT FROM OLD.ppl_locked_criteria_json
       OR NEW.ppl_locked_criteria_sha256 IS DISTINCT FROM OLD.ppl_locked_criteria_sha256
       OR NEW.ppl_signed_esg_id IS DISTINCT FROM OLD.ppl_signed_esg_id
       OR NEW.ppl_locked_at IS DISTINCT FROM OLD.ppl_locked_at THEN
      RAISE EXCEPTION
        'Day-1 probation standards are immutable after RA 8792 signing (409_DAY1_STANDARDS_IMMUTABLE)'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_probation_criteria_lock ON public.probation_plans;
CREATE TRIGGER trg_probation_criteria_lock
  BEFORE UPDATE ON public.probation_plans
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_lock_day1_probation_criteria();

-- 3c. Multi-Owner Continuity Guard (prevents removing or demoting last active ORG_OWNER)
CREATE OR REPLACE FUNCTION public.fn_protect_last_org_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  remaining_owners integer;
BEGIN
  IF OLD.mem_base_access_level = 'ORG_OWNER' AND OLD.mem_status = 'ACTIVE' THEN
    IF TG_OP = 'DELETE' THEN
      -- Allow clean cascade teardown when the parent organization itself is being deleted
      IF NOT EXISTS (
        SELECT 1 FROM public.organizations WHERE org_id = OLD.mem_org_id
      ) THEN
        RETURN OLD;
      END IF;
    END IF;

    IF TG_OP = 'DELETE'
       OR NEW.mem_base_access_level <> 'ORG_OWNER'
       OR NEW.mem_status <> 'ACTIVE' THEN
      SELECT count(*)::integer
        INTO remaining_owners
        FROM public.organization_memberships
       WHERE mem_org_id = OLD.mem_org_id
         AND mem_id <> OLD.mem_id
         AND mem_base_access_level = 'ORG_OWNER'
         AND mem_status = 'ACTIVE';

      IF remaining_owners < 1 THEN
        RAISE EXCEPTION
          'Cannot remove, demote, or deactivate the last active ORG_OWNER (409_LAST_ORG_OWNER)'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_org_owner ON public.organization_memberships;
CREATE TRIGGER trg_protect_last_org_owner
  BEFORE UPDATE OR DELETE ON public.organization_memberships
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_protect_last_org_owner();
