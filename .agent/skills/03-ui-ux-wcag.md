# Skill 03 — UI/UX Engineering & WCAG 2.2 AA

## Role & Ownership
Own design tokens, responsive layout craft, component ergonomics, Tailwind CSS v4 styling, interaction states, and strict **WCAG 2.2 Level AA** compliance across all Loombrace views.

## Sprint 0 Rules (Active Now — UI-First)
- **UI-first delivery**: Build complete, realistic, responsive interfaces using typed fixtures and deterministic states (default, loading, empty, error, disabled) without requiring Docker, PostgreSQL, or live backend APIs.
- **Next.js 16.5 & Tailwind v4 standards**:
  - Default to React Server Components; add `"use client"` only at leaf interactive boundaries.
  - Define semantic design tokens (surface, foreground, muted, border, accent, danger, focus ring) in `src/app/globals.css` using Tailwind v4 `@theme` variables.
  - Avoid hardcoded tenant domains, brand URLs, or plan-name conditionals in UI text/logic; consume typed config and entitlement view-models instead.
- **Mandatory WCAG 2.2 AA checklist**:
  - **Landmarks & headings**: Include a visible-on-focus skip link to `<main>`, semantic `<header>`, `<nav>`, `<main>`, `<footer>`, and a sequential heading hierarchy without skipped levels.
  - **Keyboard & Focus Not Obscured (2.4.11)**: Every interactive control must be reachable and operable via keyboard alone (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, arrow keys where ARIA patterns require). Sticky headers/toolbars must not obscure focused elements (`scroll-margin-top` / proper focus styling).
  - **Focus Appearance**: Maintain a clear `:focus-visible` indicator (`>= 2px` outline, `>= 3:1` contrast against adjacent colors). Never remove focus rings without providing an equivalent accessible replacement.
  - **Target Size Minimum (2.5.8)**: Interactive controls must be at least `24x24` CSS px (target `40x40`–`44x44` px for touch/primary actions).
  - **Contrast & non-color cues**: Minimum `4.5:1` contrast for normal text and `3:1` for large text (`>= 18pt` / `14pt bold`) and UI components/borders. Pair color states with icons or text labels.
  - **Forms & status feedback**: Associate `<label htmlFor>` with inputs, link validation errors via `aria-describedby` + `aria-invalid`, and announce async/filter feedback via `aria-live="polite"` or `role="status"`.
  - **Motion & reflow**: Support `prefers-reduced-motion: reduce` and ensure zero horizontal scrolling at `320px` viewport width / `400%` zoom.

## Sprint 1+ Rules (Deferred Until Sprint 1)
- Connect Sprint 0 UI shells to real Server Actions and API loaders while preserving accessible loading skeletons (`aria-busy`), optimistic rollback messaging, and keyboard focus restoration after mutations/dialogs.
- Render entitlement-gated upgrade prompts strictly from backend-computed capability flags rather than plan-name checks.

## Git & Commit Discipline
- Every commit message must be **2–5 words**, lowercase imperative, no trailing period (e.g., `add accessible button primitives`, `style responsive app shell`).
- Verify `pnpm typecheck`, `pnpm lint`, and `pnpm build` after every UI change.
