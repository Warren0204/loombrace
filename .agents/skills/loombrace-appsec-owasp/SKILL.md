---
name: loombrace-appsec-owasp
description: >-
  Application security and data privacy controls for Loombrace aligned with OWASP ASVS 5.0.0 Level 2, NIST SP 800-63B-4 AAL2, RA 10173 PEME/SPI isolation, BOLA/BOPLA defense, Privilege Ceiling, Anti-Self-Approval, Cloudflare R2/Ably security, and append-only audit logs. Use when implementing auth, authorization, validation, storage/realtime boundaries, or security headers. Do not use for Tailwind/WCAG styling (use loombrace-ui-ux-wcag), Drizzle schema modeling (use loombrace-architect), or CI/Gitleaks/commit checks (use loombrace-qa-devsecops).
---

# Loombrace Application Security & OWASP

Enforce secure-by-default engineering across UI boundaries, authentication, decoupled authorization, RA 10173 data minimization, secret hygiene, and multi-tenant isolation aligned with **OWASP ASVS 5.0.0 Level 2** and **NIST SP 800-63B-4 AAL2**.

## Phase A Rules (Active Now — UI-First)
- **Zero secrets or browser persistence**:
  - Never create or commit `.env`, `.env.local`, API tokens, or real credentials. Only low-entropy placeholders belong in `.env.example` and fixtures.
  - Never expose sensitive values in `NEXT_PUBLIC_*` variables.
  - Keep Phase A state in React memory only (zero `localStorage` or `sessionStorage`).
- **Authentication & identity accountability (NIST SP 800-63B-4 AAL2 & ISO 27001 A.5.16)**:
  - Enforce password length `>= 8` chars with mandatory MFA (`>= 15` chars single-factor), max `128` chars, full Unicode/spaces support, zero arbitrary composition rules, and breached-password blocklist screening (`src/lib/auth/password-policy.ts`).
  - Block generic/shared role mailboxes (`hr@`, `admin@`, `payroll@`, etc.) on accountable user enrollment so every audit event maps to a named individual.
- **RA 10173 PEME & SPI isolation**:
  - Isolate Pre-Employment Medical Examination (PEME) and health-sensitive Sensitive Personal Information (SPI) behind strict capability checks; never leak SPI into directory views, CSV exports, or outbound chat webhooks (`buildSpiStrippedPresenceDto`).
  - Keep NPC Advisory 2025-02 privacy/consent checkboxes unchecked by default (`checked={false}`).
- **XSS, SSRF, & injection defense (ASVS 5.0.0 L2)**:
  - Forbid `dangerouslySetInnerHTML`, `eval`, `new Function`, and unvalidated `javascript:` URLs.
  - Validate outbound webhook endpoints to require HTTPS, reject embedded credentials, and block private/loopback/link-local SSRF targets (`operations-engine.ts`).
  - Neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR prefixes) in RFC 4180 CSV exports.
- **Decoupled AuthZ, BOLA/BOPLA & privilege boundaries**:
  - Never inspect display titles (`emp_job_title`) or plan names for access checks. Treat UI capability checks strictly as presentation hints.
  - Enforce **Privilege Ceiling** (`403_PRIVILEGE_CEILING`), **Anti-Self-Approval** (`403_SELF_SCOPE_MUTATION`, `403_SELF_APPROVAL_BLOCKED`), and **Multi-Owner Continuity** (`409_LAST_ORG_OWNER`).
- **Headers & dependency hygiene**:
  - Maintain Node `26` LTS + `pnpm 12` (`--frozen-lockfile`), avoid unnecessary client scripts, and prepare strict CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` in `next.config.ts`.

## Phase B+ Rules (Deferred Until Backend Activation)
- **Server-side AuthZ, BOLA & BOPLA enforcement**:
  - Every Route Handler, Server Action, and loader must authenticate the session (AAL2 where required), validate inputs with strict schemas (preventing mass assignment / BOPLA), and evaluate `src/lib/authz/` capabilities + OU/reporting-tree ownership (preventing BOLA) before data access.
  - **Deadlock-free slug supersession & cross-OU hijack defense**: When publishing or superseding versioned tenant records sharing a unique slug (e.g., handbooks or templates), lock the target draft and any prior published row via `ORDER BY <id> ASC FOR UPDATE` and explicitly verify both actor OU scope (`403_OUT_OF_OU_SCOPE`) and matching `ou_id` (`409_*_SLUG_CONFLICT`) before auto-archiving the prior published row.
- **PostgreSQL RLS & least privilege**:
  - Execute app queries under the non-superuser `loombrace_app` role with `FORCE ROW LEVEL SECURITY` (`rls_*`) across `iam_`, `org_`, `authz_`, `bil_`, `app_`, and `aud_` tables, verified by automated `security-rls-tests`.
- **Cloudflare R2 & Ably realtime security**:
  - Store 201 and PEME objects in private R2 buckets accessed only via short-lived, capability-scoped presigned URLs after server-side MIME/size validation; never serve public bucket URLs for employee records.
  - Authenticate Ably realtime connections strictly via server-issued scoped token requests bound to `org_id` and OU capabilities (with `DB_POLLING_30S` fallback); never embed Ably API keys in client code.
- **Append-only audit logs & webhooks**:
  - Record all security, AuthZ, e-sign, Legal Hold, and DTR resolution events in append-only `aud_` tables (no `UPDATE`/`DELETE` grants for `loombrace_app`) and verify inbound webhook signatures in constant time with rate limiting.

## Verification & Commits
- Ensure `pnpm exec next typegen`, `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass without warnings.
- Use **2–4 word Title Case** commit messages; never bundle secret cleanups with unrelated refactors.
