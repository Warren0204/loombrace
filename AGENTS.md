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

# Loombrace Engineering Constitution

All contributors and coding agents working in this repository must follow these laws alongside the domain skills under `.agents/skills/` and lifecycle guards in `.agents/hooks.json`.

## Runtime & Stack Baseline
- **Stack**: Next.js 16.5 App Router, React 19.3, Node.js 26 LTS, pnpm 12, TypeScript strict mode, Tailwind CSS v4, shadcn/ui built on @base-ui/react (zero Radix asChild).
- **Toolchain & Docs**: Pin Node `26` (`.nvmrc`) and `pnpm@12.26.0` (`package.json`, never `corepack`). Style preset is `base-nova` (`components.json`). Visual tokens, typography, layout polarity, and anti-slop rules live in `DESIGN.md`. Verify Next.js 16.5 APIs (`cacheComponents`, `partialPrefetching`, layouts, route props) in `node_modules/next/dist/docs/` before writing code.

## Law 1 — Phase A UI-First Boundary vs. Phase B+ Persistence
- **Phase A (Active — UI-First)**: Do **not** add Docker, `docker-compose`, PostgreSQL, Drizzle ORM, database migrations, `.env.local`, or backend persistence code. Run purely via `pnpm dev` with typed DTO-aligned fixtures (`src/lib/fixtures/`) and React-memory-only client state.
- **Phase B+ (Deferred)**: PostgreSQL schemas, Drizzle ORM, auth persistence, and native RLS tests unlock in Phase B+ and must follow Laws 2–4 from day one.

## Law 2 — SQL Prefix Naming Standard (Phase B+)
When SQL tables, columns, constraints, indexes, and policies are introduced in Phase B+, use lowercase `snake_case` with explicit domain and object prefixes:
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
- Avoid unprefixed ambiguous table names (never `users`, `plans`, or `logs`).

## Law 3 — Decoupled Authorization (AuthZ) & Security Baseline
- **Separation of concerns**: Keep Authentication strictly separate from Authorization. Never inspect display titles (`emp_job_title`) or scatter ad-hoc role checks (`user.role === "admin"`) across UI components or route handlers.
- **Centralized policy layer**: Express permissions as fine-grained capabilities evaluated in `src/lib/authz/`. UI checks govern presentation only; every Phase B+ server boundary must enforce AuthZ independently and pair with PostgreSQL `FORCE ROW LEVEL SECURITY` (`rls_*`).
- **AppSec & privacy baseline**: Align with OWASP ASVS 5.0.0 L2, NIST SP 800-63B-4 AAL2, RA 10173 PEME/health SPI isolation, BOLA/BOPLA defense, Privilege Ceiling, Anti-Self-Approval, Multi-Owner Continuity, R2/Ably scoped access, and append-only `aud_` audit logs.

## Law 4 — No Hardcoded Plans or Domains
- **No hardcoded domains or origins**: Never embed production hostnames, tenant subdomains, or fixed origins. Derive URLs from environment config (`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MARKETING_URL`, `NEXT_PUBLIC_SUPPORT_URL`) or tenant domain records.
- **No hardcoded plans or tier checks**: Never branch behavior on plan names (`if (plan === "pro")`). Gate features strictly through structured entitlement keys and quota limits (`entitlements.has("...")`, `limits.maxSeats`) from fixtures in Phase A and `bil_` tables in Phase B+.

## Law 5 — Accessibility (WCAG 2.2 Level AA) & Compliance UX
- **WCAG 2.2 AA**: Maintain semantic landmarks (`header`, `nav`, `main`, `footer`, skip link, single logical `h1`), native interactive elements, full keyboard operability, Focus Not Obscured (SC 2.4.11), visible `:focus-visible` outlines (`>= 2px`, `>= 3:1` contrast), target size `>= 24x24` CSS px (prefer `40x40`–`44x44` px), `4.5:1` normal / `3:1` large text and UI contrast, non-color status cues, `<label htmlFor>` + `aria-describedby` + `aria-live`, and `prefers-reduced-motion`.
- **Compliance UX locks**: Initialize all consent checkboxes unchecked (`checked={false}`), surface explicit Tier-2 ENF notarization handoff banners for Tier-1 RA 8792 flows, and block shared role mailboxes for accountable user accounts.

## Law 6 — Git, Commit & Secret Hygiene
- **Commit format**: Every commit message must be **2–4 words**, **Title Case**, concise, with no trailing punctuation, no conventional prefixes (`feat:`, `fix:`, `chore:`), no `Co-Authored-By`, and zero internal delivery jargon (`sprint`, `phase`, `wave`, `slice`).
- **Secret & toolchain hygiene**: Never stage or commit `.env` or `.env.local` (only `.env.example`), never invoke `corepack`, and never embed realistic Slack, MS Teams, or Azure webhook URLs. Keep commits small and atomic.

## Law 7 — Staged Definition of Done
- **Phase A Verification Gate** (run in exact order before completing changes):
  1. `pnpm exec next typegen`
  2. `pnpm typecheck`
  3. `pnpm lint`
  4. `pnpm build`
- **Mandatory Phase A Invariants**:
  - Use `@base-ui/react` only for shadcn/ui primitives (zero Radix `asChild` prop).
  - Keep client state in React memory only (zero `localStorage` or `sessionStorage`).
  - Use low-entropy `.example` Gitleaks-safe fixture placeholders (zero realistic Slack/Teams webhook URLs; strictly scoped `condition = "AND"` `.gitleaks.toml` allowlists only when verified necessary).
  - Use clean public terminology only (zero internal `sprint`, `phase`, `wave`, or `slice` jargon in visible UI copy or Git commits).
- **Phase B+ Gate**: Activate Drizzle migrations, server AuthZ enforcement, `security-rls-tests` in CI, and automated accessibility/integration checks.

## Mandatory Skill Routing
Load the relevant native skill before working in its domain:
- `.agents/skills/loombrace-architect/SKILL.md` — modular monolith, Drizzle prefix schema, native RLS, `org_units`/reporting trees, deterministic legal engines, Phase A DTO-aligned fixtures
- `.agents/skills/loombrace-appsec-owasp/SKILL.md` — OWASP ASVS 5.0.0 L2, NIST SP 800-63B-4 AAL2, RA 10173 PEME isolation, BOLA/BOPLA, Privilege Ceiling, Anti-Self-Approval, R2/Ably security, append-only audit logs
- `.agents/skills/loombrace-ui-ux-wcag/SKILL.md` — W3C WCAG 2.2 Level AA, Tailwind CSS v4 + shadcn/ui (`@base-ui/react`), compliance UX locks, clean public copy (paired with root `DESIGN.md`)
- `.agents/skills/loombrace-qa-devsecops/SKILL.md` — staged verification, Gitleaks `.example` fixture hygiene, Node 26 + pnpm 12 CI gates, 2–4 word Title Case Git commits


