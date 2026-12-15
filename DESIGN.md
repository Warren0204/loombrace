---
name: "Loombrace — People Operations System of Record"
description: "Calm, architectural, WCAG 2.2 AA enterprise B2B SaaS design system for Loombrace, unifying Pre-Boarding, Government 201 Vaults, Shift & Break Presence, and Probation Reviews."
---

# Loombrace Design System

Canonical visual specification for Loombrace. Pair this document with [.agents/skills/loombrace-ui-ux-wcag/SKILL.md](.agents/skills/loombrace-ui-ux-wcag/SKILL.md) for WCAG 2.2 Level AA engineering mechanics, `@base-ui/react` composition locks, and RA 10173 / RA 8792 / ENF compliance UX rules.

## Overview

Loombrace replaces fragmented spreadsheets, messaging threads, and ad-hoc folders with one calm, verifiable People Operations backbone for growing SMEs, agencies, and BPOs (15–300+ staff). Inspired by the engineering-grade clarity of Stripe, Linear, and Rippling, the interface prioritizes structural precision, high legibility, and zero visual noise. Every surface is anchored in cool slate neutrality, hairline borders, and strict typographic hierarchy so HR leaders, line managers, and compliance officers can verify records and monitor live operations without fatigue.

## Colors

The palette enforces WCAG 2.2 AA contrast (`>= 4.5:1` for normal text, `>= 3:1` for large text, interactive borders, and focus rings) using **Nordic Deep-Teal & Ice Slate**: a soft **Mist Slate (`#F1F5F9`)** sidebar and outer canvas paired with **Pure White (`#FFFFFF`)** workspace and card surfaces, **Ice Slate (`#F8FAFC`)** tonal hover and table headers, `1px` structural hairline dividers (`#E2E8F0`), and **`#64748B`** interactive control boundaries (`>= 4.34:1` on `#F1F5F9`, `4.76:1` on `#FFFFFF`).

- **Primary Structural Accent (`--primary`):** Deep Petroleum-Teal (`#0F4C5C`, hover `#0B3A47`, subtle container `#E0F2F5`) for primary actions, active navigation seams, and focus rings.
- **Secondary Operational Accent (`--brand-teal`):** Oceanic Teal (`#0F766E`, container `#CCFBF1`, on-container `#00201D`) for verified, compliant, and connected operational states.
- **Semantic Operational Status:** Always paired with an icon and text label—never color alone—for Working (Emerald), On Break (Amber), On Meal (Sky), and Overbreak Alert (Crimson).

```yaml
colors:
  # Surfaces & Canvas
  background: "#F1F5F9"            # Mist Slate (--background, sidebar & single-focus outer canvas)
  on-background: "#0F172A"         # Deep Slate Ink (--foreground)
  surface: "#FFFFFF"               # Pure White (--card, workspace main canvas & flat cards)
  on-surface: "#0F172A"            # (--card-foreground)
  on-surface-variant: "#475569"    # (--muted-foreground; >= 6.92:1 on #F1F5F9)
  surface-container-low: "#F8FAFC" # Ice Slate (--surface-subtle, table headers & tonal hover)
  surface-container: "#F1F5F9"     # Mist Slate (--muted, --secondary)
  surface-container-high: "#E2E8F0"

  # Borders & Interactive Boundaries (WCAG 1.4.11 Verified)
  outline: "#64748B"               # (--input, --border-strong; 4.34:1 on #F1F5F9, 4.76:1 on #FFFFFF)
  outline-variant: "#E2E8F0"       # (--border; decorative/structural 1px hairlines only)

  # Primary & Secondary Accents
  primary: "#0F4C5C"               # Deep Petroleum-Teal (9.51:1 on #FFFFFF)
  primary-hover: "#0B3A47"         # (12.28:1 on #FFFFFF)
  on-primary: "#FFFFFF"
  primary-container: "#E0F2F5"     # (--primary-subtle)
  on-primary-container: "#0F4C5C"  # (8.24:1 on #E0F2F5)
  secondary: "#0F766E"             # Oceanic Teal (--brand-teal; 5.47:1 on #FFFFFF)
  on-secondary: "#FFFFFF"
  secondary-container: "#CCFBF1"   # (--accent, --brand-teal-subtle)
  on-secondary-container: "#00201D"# (--accent-foreground; 15.22:1 on #CCFBF1)

  # Destructive & Semantic Operational Status (All text/bg pairs >= 6.84:1)
  error: "#B91C1C"                 # (--destructive; 6.47:1 on #FFFFFF)
  on-error: "#FFFFFF"
  error-container: "#FEF2F2"
  on-error-container: "#991B1B"

  status-working: "#047857"        # Emerald dot/icon
  status-working-bg: "#ECFDF5"
  status-working-border: "#6EE7B7"
  on-status-working-bg: "#065F46"  # 7.29:1

  status-break: "#B45309"          # Amber dot/icon
  status-break-bg: "#FFFBEB"
  status-break-border: "#FCD34D"
  on-status-break-bg: "#92400E"    # 6.84:1

  status-meal: "#0369A1"           # Sky dot/icon (5.57:1 on #F0F9FF)
  status-meal-bg: "#F0F9FF"
  status-meal-border: "#7DD3FC"
  on-status-meal-bg: "#075985"     # 7.09:1

  status-overbreak: "#B91C1C"      # Crimson dot/icon
  status-overbreak-bg: "#FEF2F2"
  status-overbreak-border: "#FCA5A5"
  on-status-overbreak-bg: "#991B1B"# 7.60:1
```

All CSS variables are declared in `src/app/globals.css` (`:root`, `.dark`, and `@theme inline`). Never hardcode raw hex values in components; consume semantic Tailwind tokens (`bg-primary`, `hover:bg-primary-hover`, `bg-surface-subtle`, `border-border`, `border-input`, `bg-status-meal-bg`, etc.).

## Typography

Loombrace loads three Google Fonts in `src/app/layout.tsx` via `next/font/google`:

- **Headings (`--font-heading`):** **Plus Jakarta Sans** (`600` SemiBold / `700` Bold, tight `-0.03em` tracking) for display titles, page headings, and section headers.
- **Body & UI (`--font-sans`):** **IBM Plex Sans** (`400` Regular / `500` Medium / `600` SemiBold, `14px`–`15px`, `1.5` line-height) for zero-fatigue 8-hour day and night-shift readability.
- **Telemetry (`--font-mono`):** **IBM Plex Mono** (`400` / `500`, `tabular-nums`, `12px`–`13px`) reserved strictly for operational telemetry: live shift timestamps, break countdowns (`Back 10:15 PM`), seat ratios (`42 / 50`), audit IDs, and SHA-256 verification digests.

Each screen maintains a strict 3-level visual hierarchy without italic accents or decorative numbered eyebrows.

```yaml
typography:
  display-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 44px
    fontWeight: 700
    lineHeight: 50px
    letterSpacing: -1.32px
  display-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.9px
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.84px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.72px
  title-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.36px
  title-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.24px
  body-lg:
    fontFamily: "IBM Plex Sans"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "IBM Plex Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "IBM Plex Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  label-lg:
    fontFamily: "IBM Plex Sans"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "IBM Plex Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  label-sm:
    fontFamily: "IBM Plex Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "IBM Plex Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

All spacing adheres to a strict `8px` grid (`4px` half-step for compact badge padding):

- **Workspace Shells (`(shell)` routes & `/sandbox`):** Pair a quiet **Mist Slate (`#F1F5F9`)** `240px` (`w-60`) left sidebar with a **Pure White (`#FFFFFF`)** fluid main canvas (`max-w-7xl`), `24px` (`p-6`) outer padding, `1px solid #E2E8F0` seams, and `52px` (`h-[52px]`) scannable table row heights.
- **Single-Focus Routes (`/login`, `/signup`, `/mfa-verify`, `/setup`, `/preboarding`, `/superadmin`):** Keep **Mist Slate (`#F1F5F9`)** as the outer page canvas so flat **Pure White (`#FFFFFF`)** architectural frames and cards have clean visual anchoring without drop shadows.
- **Marketing (`/`):** Center within a `1200px` (`max-w-[1200px]`) container with alternating Pure White (`#FFFFFF`) and Mist Slate (`#F1F5F9`) bands divided by crisp `1px solid #E2E8F0` seams.
- **Ergonomic Targets (WCAG 2.5.8):** Primary operational/CTA buttons and mobile primary targets maintain `min-h-11` (`>= 44px`). Secondary inline table actions may use compact `size="sm"` (`h-9`, `36px`) so `52px` table rows remain crisp while comfortably exceeding WCAG's `24px` minimum target size. Zero mandatory drag-and-drop interactions.
- **Consistent Help Slot (WCAG 3.2.6):** Every route places `<HelpSheet />` in the exact top-right header position.
- **Progressive Disclosure:** Tables display at most 1–2 high-signal badges per row; secondary hashes, legal citations, and audit details live in slide-over detail drawers (`Sheet`) or dialogs (`Dialog`).
- **Visible Form Labels:** Every input field renders a visible `<label htmlFor>` directly above the control—never placeholder-only inputs.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-12: 12px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth ("Woven Structural Seam")

Loombrace uses the **"Woven Structural Seam"** architectural motif rather than floating puffy cards or fuzzy drop shadows:

- **Unified Architectural Frames:** Organize KPI strips, tables, and compliance matrices inside flat frames divided by crisp `1px solid #E2E8F0` (`border-border`) hairline seams and subtle tonal shifts (`#FFFFFF` workspace vs. `#F8FAFC` Ice Slate table headers vs. `#F1F5F9` Mist Slate sidebar/canvas).
- **2px Woven Active Seam:** Active navigation items, active workflow stages, and connected timeline spines are anchored by a razor-sharp `2px` Deep Petroleum-Teal (`#0F4C5C`, `bg-primary`) seam bar.
- **Floating Overlays Only:** Diffused shadows belong strictly on floating overlays (`Dialog`, `Sheet`, `SelectContent`, popovers)—**never** on flat cards, KPI tiles, tabs, or dashboard panels. Sticky headers use solid opaque surfaces (`bg-card`) with a crisp `1px` bottom seam rather than glassmorphic blur.

## Shapes

Loombrace uses crisp architectural corners (`--radius: 0.5rem`):

- **`8px` (`rounded-lg`):** Primary buttons, inputs, select triggers, and compact architectural frames.
- **`12px` (`rounded-xl`):** Larger section containers, cards, dialogs, and drawers.
- **`6px` (`rounded-md`) / `4px` (`rounded-sm`):** Non-status metadata tags, org identifiers, and keyboard hints.
- **`9999px` (`rounded-full`):** Strictly reserved for compact operational status pills (Working, On Break, On Meal, Overbreak)—never for primary CTA buttons.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 8px
  xl: 12px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are crisp and immediate. Hover, focus, and state transitions resolve in `100ms`, while slide-over drawers and modals enter over `200ms` and exit over `150ms`. No decorative loops or pulsing indicators. All animations and transitions honor `@media (prefers-reduced-motion: reduce)` in `src/app/globals.css` (WCAG 2.3.3).

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Calm, verifiable, operational, and plain-spoken. Zero HR buzzwords or marketing fluff.
- **Capitalisation:** Title Case for navigation items, page titles, and primary button labels; Sentence case for descriptions, alerts, and table cells.
- **Explicit "NEVER DO" Anti-Slop Guardrails:**
  - **NEVER** use purple/blue neon gradients, glowing buttons, glassmorphism blur cards, or warm beige/cream backgrounds.
  - **NEVER** stack boxes inside boxes inside boxes or put fuzzy drop shadows on flat cards (shadows belong only on floating overlays: dialogs, drawers, popovers).
  - **NEVER** use generic pastel icon-in-a-circle feature grids or repetitive 3-column symmetrical marketing card walls.
  - **NEVER** use pill-shaped (`rounded-full`) primary CTA buttons (use crisp `8px` corners; reserve pills strictly for compact status indicators).
  - **NEVER** use italic headline accents, decorative `01 / 02 / 03` eyebrows, emojis, fake round placeholder metrics (`99.99%`), AI buzzwords (`Elevate`, `Seamless`, `Unleash`, `Next-Gen`), or internal delivery jargon (`sprint`, `phase`, `wave`, `slice`).
  - **NEVER** hide labels inside input placeholders or rely on color alone for operational states.

## Canonical `@base-ui/react` Component Map

All shared UI primitives live under `src/components/ui/` using the `base-nova` shadcn/ui preset backed exclusively by `@base-ui/react` (**zero Radix `asChild` prop**; compose via `@base-ui/react`'s `render` prop or native elements):

| Primitive | File | Design System Rules |
| :--- | :--- | :--- |
| **Badge** | `src/components/ui/badge.tsx` | `rounded-full` strictly for operational status pills (`status-working-*`, `status-break-*`, `status-meal-*`, `status-overbreak-*`); `rounded-md` for architectural metadata tags. |
| **Button** | `src/components/ui/button.tsx` | `rounded-lg` (`8px`), `100ms` transitions, solid `hover:bg-primary-hover` (`#0B3A47`); `min-h-11` (`44px`) for primary CTAs & operational buttons, `size="sm"` (`h-9`) for inline table actions. |
| **Card** | `src/components/ui/card.tsx` | Flat `border border-border` (`#E2E8F0`), `rounded-xl` (`12px`), `bg-card`, **zero drop shadow**; `Plus Jakarta Sans` (`font-heading font-semibold`) titles. |
| **Input** | `src/components/ui/input.tsx` | `min-h-11`, `rounded-lg` (`8px`), `border-input` (`#64748B`, `>= 4.34:1` contrast), `bg-card`, visible `<label htmlFor>` always above control. |
| **Table** | `src/components/ui/table.tsx` | Ice Slate (`bg-surface-subtle`) `TableHeader`, `h-[52px]` scannable `TableRow`, `1px` `#E2E8F0` seams, tonal `hover:bg-surface-subtle`. |
| **Tabs** | `src/components/ui/tabs.tsx` | Flat active state (zero `shadow-sm`); `line` variant anchors active tabs with a `2px` `bg-primary` seam. |
| **Select** | `src/components/ui/select.tsx` | `rounded-lg`, `border-input` (`#64748B`); floating `SelectContent` carries crisp elevation (`shadow-md`). |
| **Dialog** | `src/components/ui/dialog.tsx` | Floating modal surface (`rounded-xl`, `shadow-lg`, `border-border`), `200ms` enter / `150ms` exit. |
| **Sheet** | `src/components/ui/sheet.tsx` | Floating slide-over drawer (`shadow-lg`, `border-border`) for detail inspection, outbound logs, and `<HelpSheet />`. |
| **Checkbox / Progress / Separator** | `src/components/ui/{checkbox,progress,separator}.tsx` | `#64748B` checkbox border, unchecked-by-default compliance lock (`checked={false}`), `#E2E8F0` `1px` hairlines, Deep-Teal progress fill. |
