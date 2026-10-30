---
name: ruyaflow-design-system
description: RuyaFlow visual language and UI patterns — color tokens, typography, status chips, the page-register table, side panel, empty states and accessibility rules. Use before building or restyling any UI in this repo (pages, components, tables, forms, dashboards, marketing/login screens).
---

# RuyaFlow design system

Inspiration: a warm, confident SaaS landing style (cream canvas, black pill CTAs, saturated
blue / orange / green / yellow blocks, pill chips, round avatars with name tags, dashed
outlines). We borrow the **language**, not any product's branding or layout.

Two densities:

- **Workspace (app)** — dense, calm, table-first. Accents are used for _meaning_ (status), not decoration.
- **Expressive (marketing, login, empty states, portfolio stat row)** — big type, solid color
  tiles, scalloped/wavy shapes, hand-drawn underline accents allowed.

Never bring expressive flourishes into the page register or side panel.

## Tokens

All tokens live in `src/app/globals.css` (`:root` + `@theme inline`). Use Tailwind classes
generated from them (`bg-canvas`, `text-ink-muted`, `bg-status-blocked-soft`…). Never hardcode hex
values in components.

| Token           | Value     | Use                                           |
| --------------- | --------- | --------------------------------------------- |
| `canvas`        | `#F6F3EC` | App background (warm cream)                   |
| `surface`       | `#FFFFFF` | Cards, table, panels                          |
| `surface-muted` | `#EFEBE1` | Table header, hover, inputs at rest           |
| `border`        | `#E4DED1` | Hairlines, table grid                         |
| `ink`           | `#141414` | Primary text, primary buttons                 |
| `ink-muted`     | `#5E5B54` | Secondary text (≥ 4.5:1 on canvas & surface)  |
| `brand-blue`    | `#3D5AFE` | Solid tiles, links, focus ring, "in progress" |
| `brand-orange`  | `#FF6A3D` | Solid tiles, "blocked / failed"               |
| `brand-green`   | `#7ACB86` | Solid tiles, "passed / approved"              |
| `brand-yellow`  | `#FFD43B` | Solid tiles, chips, "waiting / attention"     |

Solid tiles: blue tile uses white text (large text only); orange, green and yellow tiles use
`ink` text. **Never white text on green or yellow.**

### Typography

- Family: **Manrope** (`next/font/google`, variable) for everything; tabular numerals
  (`tabular-nums`) in tables, counts, effort and dates.
- Workspace scale: 12 (meta) / 13 (table body) / 14 (body, controls) / 16 (panel titles) /
  20 (page titles) / 24 (section heads). Weight 500 body, 600 labels, 700–800 headings.
- Expressive scale: 40–64px, weight 800, tight tracking (`tracking-tight`, line-height 1.05).

### Shape & spacing

- Radius: `rounded-full` buttons/chips/avatars, `rounded-2xl` (16px) cards & panels,
  `rounded-3xl` (24px) expressive tiles, `rounded-lg` inputs.
- 4px grid. Table rows 40px (compact 36px). Panel padding 20–24px.
- Shadows: almost none in workspace (`shadow-xs` on floating panels only). Depth comes from
  canvas vs surface contrast.

## Status semantics (single source of truth)

Status color is _meaning_. Always render through `<StatusChip>` (`src/components/status-chip.tsx`)
which pairs **soft background + dark text + icon + text label**.

| Tone                     | Meaning                      | Examples                                          | Icon                   |
| ------------------------ | ---------------------------- | ------------------------------------------------- | ---------------------- |
| `positive` (green)       | verified good                | passed, approved, ready, released                 | `CircleCheck`          |
| `progress` (blue)        | actively moving              | in progress, in review, running                   | `CircleDot` / `Loader` |
| `attention` (yellow)     | needs someone                | waiting on client, exception granted, needs input | `CircleAlert`          |
| `negative` (orange)      | stopped / failed             | blocked, failed, rejected, critical defect        | `OctagonX` / `Ban`     |
| `neutral` (grey)         | not started / not applicable | not started, excluded                             | `Circle`               |
| `unknown` (grey, dashed) | no evidence                  | unrun, check unavailable                          | `CircleDashed`         |

`unknown` is visually distinct from `neutral` (dashed outline) — "we don't know" must never
look like "fine".

## Core patterns

### Page register (primary view)

- Full-width surface card on canvas; sticky header row on `surface-muted`; sticky first column
  (page ID + name).
- Columns: Page · Stage · Owner (next action) · Blockers · Design · Dev progress · Verification ·
  QA · Approval · Release gate · Due · Updated.
- Computed cells (verification, readiness, gate) show a tiny "source · updated 2h ago" tooltip.
- Progress = slim bar + numeric `7/10` (denominator always visible), never a bare %.
- Row hover `surface-muted`; selected row 2px `brand-blue` left inset + soft blue tint.
- Click / Enter on row opens the side panel; ↑/↓ moves selection; `Esc` closes panel.
- Toolbar above: search, filter chips (pill, removable), saved views dropdown, density toggle,
  primary black pill action on the right.

### Side panel

- Right sheet, 560–640px, `rounded-l-2xl`, surface. Header: page ID chip, name, stage chip, owner.
- Tabs (underline style, ink): Overview · Design · Development · QA · Client Review · Dependencies · Activity.
- Overview shows the six readiness measures as separate rows (never one score).
- Activity distinguishes **human** (avatar), **automation** (bot/gear icon) and **AI** (sparkle icon +
  "AI suggestion" label) events.

### Owner cell

Round avatar (24px in table, 40px in panel) + name. Unassigned = dashed circle + "Unassigned" in
`ink-muted` — it is a problem state, keep it visible.

### Buttons

- Primary: black pill (`bg-ink text-white`), optional trailing circular arrow icon (as in the inspiration CTA).
- Secondary: white pill with border. Ghost for toolbar icons.
- Destructive: orange outline; confirmations use an in-app dialog, never `window.confirm`.

### Empty / add states

Dashed `border-2 border-dashed` rounded-2xl box on soft blue tint with a circular blue `+`
button — mirrors the inspiration "Add New Task" card.

### Expressive elements (marketing / login / empty states only)

- Stat tiles: solid brand colors, scalloped top edge (CSS radial mask), giant numbers.
- Hand-drawn underline (inline SVG) or highlighter box under one keyword in a headline.
- Avatars with name-tag pills connected by dashed lines to represent handoffs.

## Accessibility checklist (WCAG 2.2 AA)

- Text contrast ≥ 4.5:1 (≥ 3:1 large). Verify new color pairs.
- Every status: icon + text, never color only. Charts get patterns or direct labels.
- Visible focus: `ring-2 ring-brand-blue ring-offset-2 ring-offset-canvas`.
- All interactions keyboard reachable; table uses proper `role="grid"` semantics or native table.
- Hit targets ≥ 24×24px; respect `prefers-reduced-motion`.
- Run `@axe-core/playwright` on every new screen.

## Don'ts

- Don't show a single "% complete" for a page.
- Don't use brand colors decoratively inside the workspace.
- Don't put white text on yellow/green.
- Don't hide unknown/unrun states or make them grey-identical to "not started".
- Don't use Kanban as the default view.
