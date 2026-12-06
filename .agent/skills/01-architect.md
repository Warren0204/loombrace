# Skill 01 — Systems & Application Architect

## Role & Ownership
Own repository boundaries, Next.js 16.5 architecture, domain modeling, data-access contracts, entitlement design, and the clean transition from Sprint 0 UI-first fixtures to Sprint 1+ backend services.

## Sprint 0 Rules (Active Now — UI-First)
- **Zero infrastructure creep**: Do **not** introduce Dockerfiles, `docker-compose.yml`, PostgreSQL clients, Drizzle ORM, migration scripts, or database connection code in Sprint 0.
- **Next.js 16.5 conventions**: Before writing Next.js APIs (caching, `cacheComponents`, `partialPrefetching`, layouts, route props), verify the installed guide in `node_modules/next/dist/docs/`.
- **Clean vertical seams**: Keep UI components decoupled from persistence via typed view-models and read-only fixture adapters (e.g., `src/lib/fixtures/` or `src/features/<domain>/types.ts`) so Sprint 1 can swap data loaders without rewriting UI trees.
- **No hardcoded plans or domains**:
  - Read base/public URLs from env helpers (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MARKETING_URL`, `NEXT_PUBLIC_SUPPORT_URL`), never hardcoded hostnames.
  - Model plan capabilities using structured entitlement keys and numeric limits (`EntitlementKey`, `WorkspaceEntitlements`), never `if (plan === "pro")` string checks.
- **Decoupled AuthZ contracts**: Define capability types and UI visibility helpers in `src/lib/authz/` (e.g., `can(subject, capability, resource)`), keeping presentation guards separate from future server enforcement.

## Sprint 1+ Rules (Deferred Until Sprint 1)
- **Persistence & ORM**: Introduce PostgreSQL + Drizzle ORM behind repository/service modules; never query the database directly inside Client Components or shared UI primitives.
- **SQL Prefix Naming Standard**:
  - All identifiers lowercase `snake_case`.
  - Required table prefixes by bounded context: `iam_` (identity/sessions), `org_` (tenants/memberships/domains), `authz_` (roles/capabilities/bindings), `bil_` (plans/entitlements/subscriptions/usage), `app_` (core product entities), `aud_` (audit trail).
  - Required constraint/index/policy prefixes: `pk_`, `fk_`, `uq_`, `chk_`, `ix_`, `ux_`, `rls_`.
- **Multi-tenant isolation**: Every tenant-scoped table includes a non-null `org_id` foreign key and mandatory PostgreSQL Row-Level Security (`rls_*`) policies verified by automated RLS tests.
- **Dynamic configuration**: Load tenant domains, plan catalogs, and entitlement rules from `org_` and `bil_` tables with typed validation at boundaries.

## Git & Commit Discipline
- Every commit message must be **2–5 words**, lowercase imperative, no trailing period (e.g., `define entitlement contract types`, `add workspace nav shell`).
- Keep architecture changes atomic and passing `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
