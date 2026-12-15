-- =============================================================================
-- Loombrace Portable PostgreSQL Role Initialization
-- Idempotently provisions the least-privileged runtime role `loombrace_app`
-- (NOLOGIN, NOBYPASSRLS, NOSUPERUSER, NOCREATEDB, NOCREATEROLE) and grants
-- role membership to the currently connected owner role (`neondb_owner` on
-- Neon, `loombrace_owner` / `loombrace_migrator` on Docker / CI).
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loombrace_app') THEN
    BEGIN
      CREATE ROLE loombrace_app NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
    EXCEPTION
      WHEN insufficient_privilege THEN
        -- Managed PostgreSQL owners without SUPERUSER (e.g., Neon) create roles
        -- with NOSUPERUSER and NOBYPASSRLS by default.
        CREATE ROLE loombrace_app NOLOGIN NOCREATEDB NOCREATEROLE;
    END;
  END IF;

  EXECUTE format('GRANT loombrace_app TO %I', current_user);
END
$$;
