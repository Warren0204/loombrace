---
name: loombrace-architect
description: >-
  Architectural standards for Loombrace modular monolith boundaries, Next.js 16.5 App Router conventions, Drizzle SQL prefix schemas, PostgreSQL native RLS, AD-style org_units and reporting trees, deterministic legal/domain engines, and Phase A DTO-aligned fixtures. Use when designing domain modules, data contracts, schemas, authorization boundaries, or fixture adapters. Do not use for Tailwind/shadcn/WCAG UI work (use loombrace-ui-ux-wcag), OWASP/RA 10173 security hardening (use loombrace-appsec-owasp), or CI/Gitleaks/commit verification (use loombrace-qa-devsecops).
---

# Loombrace Systems & Application Architect

Own repository boundaries, Next.js 16.5 modular monolith architecture, domain modeling, entitlement contracts, deterministic engines, and the clean transition from Phase A UI-first fixtures to Phase B+ persistence.

## Phase A Rules (Active Now — UI-First)
- **Zero infrastructure creep**: Do **not** add Dockerfiles, `docker-compose.yml`, PostgreSQL clients, Drizzle ORM, migration scripts, `.env.local`, or backend persistence code in Phase A.
- **Next.js 16.5 verification**: Before using Next.js APIs (`cacheComponents`, `partialPrefetching`, layouts, route props, Turbopack rules), read the installed guide in `node_modules/next/dist/docs/`.
- **Clean vertical seams**: Keep Server/Client UI decoupled from persistence behind typed DTO-aligned fixtures (`src/lib/fixtures/`) and pure domain engines (`src/lib/`) so Phase B+ swaps data loaders without rewriting UI trees. Keep Phase A client state in React memory only (zero `localStorage` or `sessionStorage`).
- **Deterministic legal & domain engines**: Keep pure calculators and guards side-effect-free (zero DOM, storage, or network dependencies) so Phase B+ server handlers reuse them verbatim:
  - `src/lib/attendance/break-validator.ts` — Philippine Labor Code Art. 85/86 & IRR Book III Rule I Sec. 7 shift/break policy and NSD (`22:00`–`06:00`) overlap calculator.
  - `src/lib/org-setup/org-unit-tree.ts` — AD-style `org_units` materialized-path tree (`ou_materialized_path`, depth cap `MAX_ORG_UNIT_DEPTH = 5`, root protection) and corporate domain validator.
  - `src/lib/workspace/org-governance.ts` — multi-owner continuity, privilege ceiling, anti-self-approval, OU active-employee referential integrity, and acyclic `emp_reports_to_emp_id` validation.
  - `src/lib/workspace/operations-engine.ts` — presence validation, SSRF-safe webhook validation, SPI-stripped presence DTOs, DTR anti-self-approval, and payroll CSV generation.
- **No hardcoded plans or domains**:
  - Derive URLs from `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MARKETING_URL`, and `NEXT_PUBLIC_SUPPORT_URL` via `src/lib/config/public-urls.ts` or tenant domain records.
  - Gate features through structured entitlement keys and numeric quota limits (`WorkspaceEntitlementKey`, `entitlements.has(...)`), never `if (plan === "pro")` string checks.
- **Decoupled AuthZ contracts**: Define capability evaluation and OU/reporting-tree scoping in `src/lib/authz/` (`can` / `hasCapability` / `isWithinOuScope` / `isInReportingTree`), never inspecting display job titles for access decisions.

## Phase B+ Rules (Deferred Until Backend Activation)
- **Modular monolith & Drizzle ORM**: Place PostgreSQL + Drizzle ORM queries inside server repository/service boundaries; never query the database inside Client Components or shared UI primitives.
- **SQL Prefix Naming Standard (Verbatim)**:
  - All identifiers must be lowercase `snake_case`.
  - **Table domain prefixes**:
    - `iam_` — identity, accounts, sessions, credentials, MFA
    - `org_` — tenants/workspaces, memberships, invitations, custom domains
    - `authz_` — roles, permissions, capability grants, policy bindings
    - `bil_` — plans, entitlements, subscriptions, invoices, usage meters
    - `app_` — core Loombrace product domain entities
    - `aud_` — append-only audit logs and security events
  - **Object & constraint prefixes**:
    - Primary keys: `pk_<table>`
    - Foreign keys: `fk_<table>_<ref_table>_<col>`
    - Unique constraints: `uq_<table>_<cols>`
    - Check constraints: `chk_<table>_<rule>`
    - Indexes: `ix_<table>_<cols>` (or `ux_<table>_<cols>` for partial unique indexes)
    - RLS policies: `rls_<table>_<action>_<scope>` (e.g., `rls_app_projects_select_tenant`)
  - Never create unprefixed ambiguous tables (`users`, `plans`, `logs`).
- **Native PostgreSQL RLS**: Every tenant-scoped table requires a non-null `org_id` foreign key and `FORCE ROW LEVEL SECURITY` (`rls_*`) enforced under the non-superuser `loombrace_app` role (separate from `loombrace_migrator`).
- **AD-style `org_units` & reporting trees**: Persist materialized paths for O(1) subtree scoping and enforce DAG/cycle checks on manager chains (`emp_reports_to_emp_id`). Always normalize leading/trailing slashes in `ou_materialized_path` ancestor and subtree checks (`path === prefix || path.startsWith(prefix + "/")`, or canonical trailing-`/` segments) so sibling OUs sharing a prefix (e.g., `/hq/ops/` vs. `/hq/ops-2/`) never leak records across units.

## Verification & Commits
- Run `pnpm exec next typegen`, `pnpm typecheck`, `pnpm lint`, and `pnpm build` after changes.
- Use **2–4 word Title Case** commit messages with no trailing punctuation or internal delivery jargon (`sprint`, `phase`, `wave`, `slice`).
