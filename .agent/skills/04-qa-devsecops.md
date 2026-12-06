# Skill 04 — QA, Verification & DevSecOps

## Role & Ownership
Own CI/CD pipelines, reproducible builds on Node.js 26 LTS + pnpm 12, static/security quality gates (lint, typecheck, SAST, secret scanning, SCA, SBOM), test strategy, and release hygiene.

## Sprint 0 Rules (Active Now — UI-First)
- **Toolchain parity**: Enforce Node `26.x` (`.nvmrc` + `package.json` `engines.node`) and `pnpm@12.x` (`packageManager`), installing dependencies with `pnpm install --frozen-lockfile`.
- **Zero DB/Docker in CI**: Sprint 0 CI must run cleanly with zero Postgres containers, Docker Compose stacks, or database secrets.
- **Required local & CI quality gates**:
  1. `quality`: `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
  2. `secrets-and-sast`: automated secret scanning (Gitleaks) and static application security analysis (Semgrep OSS) on every push and pull request.
  3. `sca-and-sbom`: dependency vulnerability audit (`pnpm audit`) and CycloneDX SBOM generation uploaded as a CI artifact.
- **Deferred RLS gate**: Keep `security-rls-tests` documented and commented out in `.github/workflows/ci.yml` until Sprint 1 provisions PostgreSQL and RLS policies.
- **Least-privilege CI**: Default workflow permissions to `contents: read`, cancel superseded PR runs with `concurrency`, and never echo secrets in logs.

## Sprint 1+ Rules (Deferred Until Sprint 1)
- **Activate `security-rls-tests`**: Uncomment the PostgreSQL service job in `.github/workflows/ci.yml`, apply Drizzle migrations using `DATABASE_MIGRATION_URL`, and run cross-tenant RLS isolation tests under the least-privileged `loombrace_app` role.
- **Automated testing pyramid**:
  - Unit tests for decoupled AuthZ policies (`src/lib/authz/`) and entitlement evaluators.
  - Integration tests for API/Server Actions and `rls_*` database isolation.
  - Automated accessibility checks (e.g., axe-core + Playwright keyboard/contrast assertions) for critical user journeys.
- **Deployment & rollback hygiene**: Keep migrations backwards-compatible, verify `.env.example` stays synchronized with required runtime variables, and retain SBOM artifacts per release.

## Git & Commit Discipline
- Every commit message must be **2–5 words**, lowercase imperative, no trailing period (e.g., `add sprint0 ci workflow`, `enable rls ci job`).
- Do not commit broken builds, skipped lint checks, or untracked temporary artifacts.
