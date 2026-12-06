<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

---

# Loombrace Engineering Constitution (Sprint 0 UI-First)

All contributors and coding agents working in this repository must follow these rules alongside the domain skill specs in `.agent/skills/`.

## 1. Sprint 0 Scope & Runtime Baseline
- **Stack**: Next.js `16.5` (App Router, Turbopack), React `19`, Tailwind CSS `4`, TypeScript (strict), Node.js `26` LTS (`.nvmrc`), and `pnpm` `12`.
- **UI-First Boundary (Sprint 0)**: Do **not** add Docker, `docker-compose`, PostgreSQL, Drizzle ORM, database migrations, or backend persistence code during Sprint 0. All Sprint 0 screens use typed UI fixtures/view-models and run purely via `pnpm dev`.
- **Sprint 1+ Activation**: Database schemas, Drizzle, auth persistence, and RLS tests unlock in Sprint 1 and must adhere to the architecture rules below from day one.

## 2. SQL Prefix Naming Standard (Sprint 1+)
When SQL tables, columns, constraints, indexes, and policies are introduced in Sprint 1+, use lowercase `snake_case` with explicit domain and object prefixes:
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
- Avoid unprefixed ambiguous table names (e.g., never `users`, `plans`, or `logs` without domain prefix).

## 3. Decoupled Authorization (AuthZ)
- **Separation of concerns**: Keep Authentication (who the actor is) strictly separate from Authorization (what the actor can do on a resource).
- **Centralized policy layer**: Express permissions as fine-grained capabilities (e.g., `workspace.members.invite`, `billing.subscription.manage`) evaluated in a dedicated authorization module (`src/lib/authz/`), never via ad-hoc role string checks (`user.role === "admin"`) scattered across UI components or route handlers.
- **UI vs. Enforcement**: UI checks only control presentation (hiding/disabling controls). Every Sprint 1+ server boundary (Server Actions, Route Handlers, queries) must enforce AuthZ independently and pair with PostgreSQL Row-Level Security (RLS) as defense-in-depth.

## 4. No Hardcoded Plans or Domains
- **No hardcoded domains or origins**: Never embed production hostnames, tenant subdomains, or fixed origins in components, config logic, or tests. Derive URLs from environment configuration (`NEXT_PUBLIC_APP_URL`, etc.) or tenant domain records.
- **No hardcoded plans or tier checks**: Never branch product behavior on plan names (e.g., `if (plan === "pro")`). Gate features strictly through structured entitlement keys and quota limits (e.g., `entitlements.has("custom_domains")`, `limits.maxSeats`) loaded from configuration/fixtures in Sprint 0 and from `bil_` tables in Sprint 1+.

## 5. Accessibility — WCAG 2.2 AA Baseline
Every UI component, layout, and flow must meet **WCAG 2.2 Level AA**:
- **Semantics & landmarks**: Proper document outline (`header`, `nav`, `main`, `footer`, single logical `h1` per view, native `<button>`/`<a>`/`<label>` elements).
- **Keyboard & focus**: Full keyboard operability with logical tab order, no keyboard traps, visible focus indicators (`>= 2px` outline with `>= 3:1` contrast), and **Focus Not Obscured** (sticky headers/drawers must not hide focused elements).
- **Target size & spacing**: Interactive targets must be at least `24x24` CSS pixels (prefer `40x40`–`44x44` px for primary controls).
- **Color & contrast**: Minimum `4.5:1` contrast for normal text, `3:1` for large text and UI components/borders; never convey status or errors by color alone.
- **Forms, motion & announcements**: Programmatic labels, clear inline error messages bound via `aria-describedby`, `aria-live` regions for async status updates, and respect `prefers-reduced-motion`.

## 6. Git & Commit Discipline
- **Commit message format**: Every commit message must be **2–5 words**, lowercase imperative, concise, and without a trailing period (e.g., `init nextjs ui shell`, `add sprint0 config files`, `build dashboard layout shell`).
- **Small, focused commits**: Keep unrelated concerns in separate commits and ensure `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass before committing.

## 7. Skill Specifications
Consult the relevant role guide in `.agent/skills/` before making changes in that area:
- `.agent/skills/01-architect.md` — architecture, boundaries, SQL prefixing, entitlements, Sprint 0 vs. Sprint 1+
- `.agent/skills/02-appsec-owasp.md` — OWASP ASVS/Top 10, decoupled AuthZ, secrets, CSP/headers, RLS
- `.agent/skills/03-ui-ux-wcag.md` — design system, Tailwind v4 tokens, Next.js 16.5 UI patterns, WCAG 2.2 AA
- `.agent/skills/04-qa-devsecops.md` — verification gates, CI/CD, SAST/SCA/SBOM, commit discipline

