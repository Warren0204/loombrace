---
name: loombrace-ui-ux-wcag
description: >-
  UI/UX engineering and W3C WCAG 2.2 Level AA compliance for Loombrace using Tailwind CSS v4, Next.js 16.5 App Router, and shadcn/ui built exclusively on @base-ui/react (zero Radix asChild), plus compliance UX locks and clean public copy. Use when creating or updating pages, layouts, forms, design tokens, or interactive components. Do not use for Drizzle schemas or domain engines (use loombrace-architect), OWASP/RA 10173 backend enforcement (use loombrace-appsec-owasp), or CI/Gitleaks/commit checks (use loombrace-qa-devsecops).
---

# Loombrace UI/UX Engineering & WCAG 2.2 AA

Own design tokens, responsive layout craft, component ergonomics, Tailwind CSS v4 styling, `@base-ui/react` shadcn/ui composition, compliance UX locks, and strict **W3C WCAG 2.2 Level AA** conformance across all Loombrace views. Follow root `DESIGN.md` for canonical Nordic Deep-Teal & Ice Slate colors, typography (`Plus Jakarta Sans` + `IBM Plex Sans` + `IBM Plex Mono`), "Woven Structural Seam" flat elevation, and anti-slop guardrails.

## Phase A Rules (Active Now — UI-First)
- **Component primitive lock (`@base-ui/react` only)**:
  - Use the `base-nova` shadcn/ui preset (`components.json`) backed by `@base-ui/react`.
  - **Explicitly forbid Radix-only `asChild` JSX props** in `src/`. Use `@base-ui/react`'s `render` prop (e.g., `render={<Link href="..." />}`) or native `<button>` / `<a>` elements instead.
- **Next.js 16.5 & Tailwind CSS v4 standards**:
  - Default to React Server Components; add `"use client"` only at interactive leaf boundaries.
  - Keep Phase A interactive state in React memory only (zero `localStorage`, `sessionStorage`, or URL-query state leakage).
  - Use semantic tokens defined via `@theme inline` in `src/app/globals.css` (`--color-surface-subtle`, `--color-primary`, `--color-primary-hover`, `--color-brand-teal`, `--color-status-working-*`, `--color-status-meal-*`, etc.) rather than ad-hoc hex values; keep diffused shadows strictly on floating overlays (`Dialog`, `Sheet`, `SelectContent`) and never on flat cards.
- **Mandatory W3C WCAG 2.2 Level AA checklist**:
  - **Landmarks & headings**: Provide a visible-on-focus skip link to `<main>`, semantic `<header>`, `<nav>`, `<main>`, `<footer>`, a single logical `<h1>` per route, and sequential heading levels.
  - **Keyboard & Focus Not Obscured (SC 2.4.11)**: Guarantee full keyboard operability (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, ARIA arrow navigation) and apply scroll offsets (`scroll-mt-24`) so sticky headers/toolbars never obscure focused controls.
  - **Focus Appearance**: Preserve clear `:focus-visible` outlines (`>= 2px` ring/outline, `>= 3:1` contrast). Never suppress focus styles without an accessible equivalent.
  - **Target Size Minimum (SC 2.5.8)**: Ensure every interactive target is at least `24x24` CSS px; prefer `min-h-11` (`44px`) for primary buttons, inputs, tabs, and filter chips.
  - **Contrast & non-color cues**: Maintain `>= 4.5:1` contrast for normal text and `>= 3:1` for large text (`>= 18pt` / `14pt bold`) and UI borders/icons. Always pair color status badges with text labels or icons.
  - **Forms & status announcements**: Pair `<label htmlFor>` with controls, bind errors via `aria-describedby` and `aria-invalid`, and announce dynamic updates via `aria-live="polite"` or `role="status"`.
  - **Motion & reflow**: Respect `prefers-reduced-motion: reduce` and prevent horizontal overflow at `320px` viewport width / `400%` zoom.
- **Compliance UX locks**:
  - **Unchecked consent default**: All privacy/terms/data-processing consent checkboxes MUST initialize with `checked={false}` (NPC Advisory 2025-02 / RA 10173). Never pre-check consent boxes.
  - **Tier-2 ENF notarization handoff banner**: Clearly separate Tier-1 RA 8792 electronic signatures from instruments requiring Tier-2 Electronic Notarization Facility (ENF) physical/notarial handoff and QR PDF/A archival.
- **Clean public copy**:
  - Never expose internal delivery jargon (`sprint`, `phase`, `wave`, `slice`) in visible headings, labels, tooltips, badges, empty states, or `aria-live` messages.
  - Never hardcode plan-tier conditionals or production hostnames in UI text; consume typed config and entitlement view-models.

## Phase B+ Rules (Deferred Until Backend Activation)
- Connect UI shells to Server Actions and loaders while preserving `aria-busy` skeletons, accessible error summaries, optimistic rollback announcements, and focus restoration after dialogs/sheets close.

## Verification & Commits
- Run `pnpm exec next typegen`, `pnpm typecheck`, `pnpm lint`, and `pnpm build` after every UI change.
- Use **2–4 word Title Case** commit messages with no trailing punctuation or internal delivery jargon.
