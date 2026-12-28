---
name: loombrace-qa-devsecops
description: >-
  QA verification gates, CI/CD parity on Node 26 LTS and pnpm 12, Gitleaks .example fixture hygiene, Semgrep SAST, SCA/SBOM, and 2-4 word Title Case Git commit discipline for Loombrace. Use when running build/lint/typecheck gates, configuring CI or secret allowlists, auditing dependencies, or preparing commits. Do not use for domain architecture (use loombrace-architect), OWASP/RA 10173 runtime controls (use loombrace-appsec-owasp), or Tailwind/WCAG UI work (use loombrace-ui-ux-wcag).
---

# Loombrace QA, Verification & DevSecOps

Own CI/CD pipelines, reproducible builds on Node.js 26 LTS + pnpm 12, staged verification gates, Gitleaks secret hygiene, Semgrep SAST, SCA/SBOM, and Git commit discipline.

## Phase A Rules (Active Now — UI-First)
- **Toolchain parity**:
  - Enforce Node `26.x` (`.nvmrc` + `package.json` `engines.node`) and `pnpm@12.26.0` (`packageManager`), using `pnpm install --frozen-lockfile` in CI.
  - Never invoke `corepack` (removed in Node.js 26).
  - On Windows where PowerShell ExecutionPolicy blocks `pnpm.ps1`, run pnpm via `cmd.exe /d /c pnpm ...` (and use `shell: false` in Node `spawnSync` to prevent Node 26 `DEP0190` deprecation warnings).
- **Staged Phase A verification order** (all 4 must exit `0`):
  1. `pnpm exec next typegen`
  2. `pnpm typecheck`
  3. `pnpm lint`
  4. `pnpm build`
- **Phase A Gitleaks & fixture hygiene**:
  - Keep fixtures Gitleaks-clean using low-entropy synthetic IDs and `.example` placeholder URLs (e.g., `https://hooks.example/...`).
  - **Zero realistic Slack, MS Teams, or Azure Logic Apps webhook URLs** anywhere in source, fixtures, docs, or hooks.
  - Keep `.gitleaks.toml` extending `useDefault = true` with **strictly scoped `condition = "AND"` allowlists** pairing anchored `paths` with narrow `regexes`. Never disable rules globally or allowlist entire directories.
- **CI gates & zero DB/Docker in Phase A**:
  - `quality`: `next typegen`, `typecheck`, `lint`, `build`.
  - `secrets-and-sast`: `gitleaks/gitleaks-action@v3` (`GITLEAKS_CONFIG: .gitleaks.toml`) and Semgrep OSS (`p/owasp-top-ten`, `p/typescript`, `p/nextjs`) on `src/`.
  - `sca-and-sbom`: `pnpm audit --audit-level=high` and CycloneDX SBOM artifact upload.
  - Maintain least-privilege workflow `permissions: { contents: read }` and cancel superseded runs via `concurrency`.
  - Keep `security-rls-tests` documented and commented out in `.github/workflows/ci.yml` until Phase B+ provisions PostgreSQL and `rls_*` policies.

## Phase B+ Rules (Deferred Until Backend Activation)
- **Activate `security-rls-tests`**: Uncomment the PostgreSQL service job in `.github/workflows/ci.yml`, run Drizzle migrations with `DATABASE_MIGRATION_URL`, and execute cross-tenant RLS isolation tests under the least-privileged `loombrace_app` role.
- **Testing pyramid**: Add unit tests for `src/lib/authz/` and deterministic legal engines, integration tests for Server Actions/Route Handlers + `rls_*` isolation, and automated Playwright + axe-core WCAG 2.2 AA assertions.
- **Remote-Neon WAN latency during `pnpm test:security`**: Keep the default 60s Vitest timeout globally; if an individual live Neon security suite hits a transient WAN latency `TestTimeoutError`, re-run only the affected suite(s) via `pnpm exec vitest run --testTimeout=180000 <test-files>` rather than raising global timeouts.
- **Windows `/browser` Chrome DevTools prerequisite**: Before launching live Chrome DevTools visual QA via `/browser` on Windows, verify Google Chrome is running with remote debugging enabled at `chrome://inspect/#remote-debugging` so `DevToolsActivePort` exists in the Chrome User Data directory (and ensure zero competing dev/build/Playwright servers are running on 8 GB RAM hosts).
- **Release hygiene**: Keep `.env.example` synchronized with runtime env vars (never commit `.env` or `.env.local`) and retain CycloneDX SBOM artifacts per release.

## Git & Commit Discipline
- Every commit message must be **2–4 words**, **Title Case**, concise, with **no trailing punctuation** (`Add Operations Floor Controls`, `Upgrade Agent Harness`).
- Forbid conventional prefixes (`feat:`, `fix:`, `chore:`), `Co-Authored-By` trailers, and internal delivery jargon (`sprint`, `phase`, `wave`, `slice`).
- Never stage `.env` or `.env.local` (only `.env.example`), and never commit failing builds or skipped lint checks.
