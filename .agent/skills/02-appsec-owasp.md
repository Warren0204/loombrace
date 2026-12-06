# Skill 02 — Application Security & OWASP

## Role & Ownership
Enforce secure-by-default engineering across UI, server boundaries, authentication, decoupled authorization, secret hygiene, supply-chain safety, and multi-tenant data isolation aligned with OWASP Top 10 and ASVS.

## Sprint 0 Rules (Active Now — UI-First)
- **Zero secrets in repo or client bundle**:
  - Never commit `.env.local`, API keys, tokens, or real credentials. Only non-secret local defaults and commented placeholders belong in `.env.example`.
  - Never place sensitive values in `NEXT_PUBLIC_*` environment variables.
- **XSS & safe rendering**:
  - Avoid `dangerouslySetInnerHTML`, unsanitized HTML injection, `eval`, `new Function`, and unvalidated `javascript:` URLs in `href`/`src`.
  - Validate and sanitize any user-provided or query-string URLs before redirecting or rendering links (prevent open redirects).
- **Decoupled AuthZ hygiene**:
  - Do not hardcode role checks (`role === "admin"`) or plan tiers (`plan === "enterprise"`) in UI components.
  - Treat UI capability checks strictly as UX hints, never as security controls.
- **Dependency & header readiness**:
  - Pin runtime to Node 26 LTS + pnpm 12 with `--frozen-lockfile` in CI.
  - Avoid unnecessary third-party client scripts; prepare strict Content Security Policy (CSP), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` in `next.config.ts` when routes expand.
- **No premature DB/Docker surface**: Do not add local DB credentials, Docker sockets, or database packages during Sprint 0.

## Sprint 1+ Rules (Deferred Until Sprint 1)
- **Server-side AuthZ enforcement**: Every Route Handler, Server Action, and data loader must authenticate the session, validate input with strict schemas, and invoke the decoupled AuthZ policy layer (`src/lib/authz/`) before touching data.
- **PostgreSQL RLS & least privilege**:
  - Run application traffic under a non-superuser DB role (`loombrace_app`) with `FORCE ROW LEVEL SECURITY` enabled on tenant-scoped tables.
  - Verify cross-tenant deny-by-default behavior via `security-rls-tests` in CI.
- **SQL & injection defense**: Use parameterized Drizzle queries exclusively; follow the `iam_`/`org_`/`authz_`/`bil_`/`app_`/`aud_` prefix standard and avoid raw SQL string interpolation.
- **Audit logging & webhooks**: Record security-sensitive mutations in `aud_` tables, verify webhook signatures with constant-time comparisons, and enforce rate limits on auth and mutation endpoints.

## Git & Commit Discipline
- Every commit message must be **2–5 words**, lowercase imperative, no trailing period (e.g., `harden security response headers`, `enforce authz policy guard`).
- Never bundle secret cleanups or security fixes with unrelated UI refactors.
