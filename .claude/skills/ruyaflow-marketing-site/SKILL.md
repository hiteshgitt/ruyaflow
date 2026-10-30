---
name: ruyaflow-marketing-site
description: Rules for building or editing RuyaFlow's public marketing pages (src/app/(marketing)/ — home, /demo, future pages) — discovery pass, fluid clamp tokens, the >1920px proportional-scaling file, rem-only sizing, grid track rules, component reuse, assets, and the responsive QA widths. Use before creating a new marketing page or changing marketing layout/CSS. Workspace (app) screens do NOT follow these rules.
---

# RuyaFlow marketing site

Applies only to routes under `src/app/(marketing)/` (wrapper carries `data-site="marketing"`).
Visual language comes from the `ruyaflow-design-system` skill (expressive density). Load both.

## 1. Discovery pass first

Before writing a new page/section, read and list what you will reuse:

- `src/app/(marketing)/layout.tsx` — header, footer, skip link, NAV
- `src/app/(marketing)/page.tsx` — existing section patterns (hero, handoff chain, stat tiles, features, roles, CTA band)
- Components: `CtaLink` (`src/features/marketing/cta-link.tsx`), `Eyebrow` (numbered section label "01 — …"),
  `Scribble`, `StatusChip`, `Logo`/`LogoMark`, `DemoForm`
- Tokens/utilities in `src/app/globals.css`: `text-hero`, `text-display`, `py-section`, `p-panel`, `px-gutter`,
  `scalloped`, `hero-glow`, `bg-grid`, `grain`, `shadow-lift`, `animate-rise` (stagger with `style={{"--i": n}}`),
  `reveal` (scroll-in), `animate-travel` (looping dot on the handoff chain)
- Colors: `bg-night` / `text-night-ink` / `text-night-muted` for dark inset panels; `text-on-brand` (never `text-ink`)
  for text on yellow/green/orange fills — `ink` flips in dark mode, `on-brand` stays dark.
- Dark inset panel pattern: `p-3` outer + `rounded-[2.5rem] bg-night p-panel` inner.

Do not create a new component when one of these fits. New shared marketing pieces go in `src/features/marketing/`.

## 2. Containers and fluid tokens (1920 is the reference design)

- **No max-width containers.** Every section/header/footer is full width: `w-full px-gutter`.
  Never add `max-w-6xl`/`mx-auto` wrappers; cap only text measure (`max-w-xl`, `max-w-3xl` on copy).
- Expressive sizes are `clamp()` tokens in the `@theme` block of `globals.css` — never inline clamps.

```
clamp(MIN_rem, MAX_px / 1920 * 100vw, MAX_rem)     /* preferred value = the 1920 size in vw */
```

| Token                              | 1920 value       | Min  | Proportional from |
| ---------------------------------- | ---------------- | ---- | ----------------- |
| `px-gutter` (`--spacing-gutter`)   | 100px (5.2083vw) | 20px | 384px             |
| `text-hero`                        | 60px (3.125vw)   | 36px | 1152px            |
| `text-display`                     | 48px (2.5vw)     | 30px | 1200px            |
| `py-section` (`--spacing-section`) | 80px (4.1667vw)  | 48px | 1152px            |

**Rule:** from 1200px up the whole page is an exact scaled copy of 1920 (root font scaling, §3);
1024–1199 holds the 1200 scale. So a new token's MIN must be ≤ MAX × 1200/1920 (0.625), and desktop
composition (multi-column grids) must switch on at `lg:` (1024) — never `xl:` (1280); browser zoom
of 125–150% on a laptop lands at ~1000–1250px CSS width. Values must be rem so root scaling carries them.

## 3. Desktop root scaling — `src/app/(marketing)/above-1920.css`

- The 1920 rendering is the source of truth; other desktop widths are proportional copies.
- `@media (min-width: 75rem)`: root `html:has([data-site="marketing"]) { font-size: calc(16 / 1920 * 100vw) }`
  scales every rem value (type, line-height, spacing, gutter, radius): 1280 = 1280/1920, 2560 = 2560/1920.
- `@media (64rem ≤ w < 75rem)`: root held at 10px (the 1200 value). Below 1024: normal 16px, stacked layout.
- Only px-based things need an override: `calc(<1920 px value> / 1920 * 100vw)` in the ≥1200 block and
  its 1200 value in the 1024–1199 block, grouped under `/* --- Page / Section */` headings (see `.scalloped`).
- Trade-off: in the scaled range browser zoom changes layout width, not text size relative to the page,
  and small UI text shrinks (text-xs ≈ 7.5px at 1200). Don't use sizes below text-xs in marketing.
- Do not scale unitless line-heights or aspect ratios. Px hairlines (borders/rings) stay px.

**Consequence: rem only.** In marketing markup use rem arbitrary values (`text-[0.8125rem]`,
`min-w-[28rem]`), never `text-[13px]`/`min-w-[520px]` — px values don't scale with the root.

## 4. Layout rules learned the hard way

- Grids: mobile `grid-cols-1` (= `minmax(0,1fr)`), desktop `minmax(0,Xfr)` tracks.
  Bare `fr` tracks have a min-content floor — a wide table silently squeezes the other column.
- Tables inside a card: wrap in `overflow-x-auto`; on desktop **all columns must fit** (measure
  `table.scrollWidth <= wrapper.clientWidth`). Mobile may scroll inside the wrapper, never the page.
- Merge classNames with `cn()` so a caller's `hidden` / `sm:inline-flex` overrides defaults.
- Keep IDs/keys `whitespace-nowrap`; every status uses `StatusChip` (icon + text).
- Fluid tokens are marketing only — never in the workspace. The auth pages (`(auth)/layout.tsx`) keep their
  own simple layout by user decision; don't restyle them with marketing rules unless asked.
- Motion: every animation sits behind `prefers-reduced-motion: no-preference`; looping motion longer than 5s
  needs a pause path (WCAG 2.2.2) — keep loops decorative, short, and `aria-hidden`.

## 5. Assets

`public/images/<page>/` as `.webp` (SVG for logos/icons), rendered with `next/image` with explicit
width/height and meaningful `alt` (empty `alt=""` only when decorative). Favicon = `src/app/icon.svg`.

## 6. QA before calling it done

Widths: **360, 480, 768, 1024, 1199, 1200, 1280, 1440, 1920** and above-1920 **1921, 2200, 2560, 3840**.
At each: no page horizontal overflow, no clipped text/controls, header CTA rules hold
(header "Book a demo" hidden < 640px), h1 follows the token, gutter = 100/1920 of the viewport (20px floor), hero is two columns from 1024, hero height / viewport width constant from 1200 up. Playwright (playwright-core + chrome-headless-shell from `~/.cache/ms-playwright`)
scripts measuring `scrollWidth` vs `clientWidth` and element overflow are the fastest check;
screenshot 1280 / 1920 / 2560 to eyeball balance (use `reducedMotion: "reduce"` so `reveal` content is visible). Then `pnpm typecheck && pnpm lint && pnpm test`.
Dev server runs on **port 3010**.

## 7. Gotchas

- Turbopack serving stale CSS after `@theme` edits (utility not generated): stop dev, `rm -rf .next`, restart.
- Keep CSS rules at file scope / inside the intended media query — check braces after editing.
- Don't export components from `layout.tsx` files.
