@AGENTS.md

# RuyaFlow

Evidence-driven website delivery OS for web agencies. A table-first workspace where each
row is a website page (delivery unit) moving through gated stages, with verified evidence
kept separate from self-reported progress.

- Product spec: `docs/PRD.txt` (source: `docs/RuyaFlow_Product_Requirements_Document_v1.0.docx`)
- Domain rules & patterns: skill `ruyaflow-domain` (`.claude/skills/ruyaflow-domain/`)
- Visual language & UI patterns: skill `ruyaflow-design-system` (`.claude/skills/ruyaflow-design-system/`)
- Marketing site rules (fluid tokens, >1920 scaling, QA widths): skill `ruyaflow-marketing-site`

Load the matching skill before touching domain logic or UI.

## Stack (self-hosted)

| Concern   | Choice                                                                                 |
| --------- | -------------------------------------------------------------------------------------- |
| App       | Next.js 16 App Router, React 19, Cache Components on (`cacheComponents: true`)         |
| Language  | TypeScript strict                                                                      |
| Styling   | Tailwind CSS v4 + shadcn/ui (Radix) — tokens in `src/app/globals.css`                  |
| Tables    | TanStack Table + TanStack Virtual                                                      |
| Forms     | React Hook Form + Zod (schemas shared client/server)                                   |
| URL state | nuqs (filters, sort, saved views live in the URL)                                      |
| DB        | PostgreSQL 18 + Drizzle ORM (`postgres` driver), migrations via drizzle-kit            |
| Auth      | Better Auth (organizations, roles, invitations)                                        |
| Jobs      | pg-boss (Postgres-backed queue)                                                        |
| Tests     | Vitest (unit/service/tenant isolation), Playwright + axe-core (e2e/a11y)               |
| Runtime   | Node 24 LTS, pnpm 10                                                                   |
| Deploy    | Self-hosted: `next build` → `next start` (standalone) behind Apache reverse proxy, PM2 |

## Commands

```bash
pnpm dev            # dev server
pnpm build          # production build
pnpm lint           # eslint
pnpm typecheck      # tsc --noEmit
pnpm test           # vitest
pnpm db:generate    # drizzle-kit generate (after editing src/server/db/schema)
pnpm db:migrate     # apply migrations
pnpm db:seed        # load demo data
pnpm audit:prod     # security audit of production deps
```

## Layout

```
src/
  app/                      routes (App Router). (app)/ = authenticated workspace
  components/ui/            shadcn primitives (owned code, restyled to tokens)
  components/               shared product components (StatusChip, OwnerCell, …)
  features/<area>/          UI + client logic per product area (register, qa, review…)
  server/db/                drizzle client + schema/
  server/services/          domain services — the ONLY place that mutates data
  server/auth/              Better Auth config + session/permission helpers
  lib/                      pure, framework-free helpers (readiness calc, formatting)
```

## Non-negotiable product rules

These come from the PRD and override convenience. Violating one is a bug.

1. **Evidence over assertion.** Never collapse status into one unexplained "% complete".
   Implementation progress, verification coverage, test result, QA status, approval status
   and release readiness are separate fields. Mandatory blockers override any score.
2. **No silent failures.** Missing content, placeholders, failed/skipped/unrun checks and
   open blockers stay visible. Unfinished scope is `excluded`/`blocked`, never `passed`.
   "Check unavailable" ≠ "check failed".
3. **Gates are explicit.** Stage transitions go through `server/services/gates` only. A failed
   mandatory gate can proceed only via an authorized exception (reason, scope, approver,
   expiry/condition) — recorded in the audit log.
4. **Approvals are version-bound.** Approvals reference the artifact/build version reviewed.
   Meaningful design/code change invalidates affected approvals back to review.
5. **Everything material is audited.** Gate transitions, approvals, exceptions, access changes,
   release decisions: actor, timestamp, old/new value, reason. Write the audit event in the
   same DB transaction as the change.
6. **Tenant isolation.** Every query and job is scoped by `organizationId` (and project
   permission). Use the scoped helpers in `server/services`; never query a tenant table without
   the org filter. Authorization is server-side. Clients never see internal comments or notes.
7. **AI recommends, humans decide.** AI output is labeled, cites evidence references, says
   "unknown" when evidence is missing, and can never approve gates, waive defects, change
   scope or authorize release.
8. **Accessible, table-first UI.** WCAG 2.2 AA, keyboard operable, every status has a text
   label (color is never the only signal). The page register is the primary view.

## Code conventions

- Server Components by default; `"use client"` only for interactivity (tables, forms, panels).
- Mutations = Server Actions that call a service; validate input with Zod at the boundary.
  Services take an explicit `ctx` (`{ userId, organizationId, role }`) — never read the session
  inside a service.
- Files that touch the DB or secrets start with `import "server-only"`.
- With Cache Components, anything reading `cookies()`/session sits inside `<Suspense>`.
  Check `node_modules/next/dist/docs/` before using a Next API you're unsure about.
- Enums as Postgres enums / `as const` unions shared from `src/server/db/schema/enums.ts`.
- IDs: `text` primary keys generated with `crypto.randomUUID()`; human page IDs (`PG-012`) are
  a separate per-project sequence.
- Tests: domain logic in `src/lib` and services must have Vitest coverage; any new tenant table
  needs an isolation test.
- No `any`, no non-null `!` on external data, no secrets in client bundles (`NEXT_PUBLIC_*` only
  for non-sensitive values).

## Dependency & security policy

- Exact versions only (`.npmrc save-exact`). `pnpm-workspace.yaml` enforces a 3-day
  `minimumReleaseAge` against freshly published (possibly hijacked) packages.
- Before adding a dependency: check it is maintained, check `pnpm audit`, prefer fewer deps.
- Run `pnpm audit` after every install; patch highs/criticals immediately (bump, or
  `overrides` in `pnpm-workspace.yaml` with a comment naming the advisory).
- Keep Node on the latest Node 24 LTS security release.
- Known accepted risk: `deepmerge` (low, GHSA-gcqx-w48m-w2h4) via `@react-email/render`,
  no patched version exists; only used server-side on trusted templates.
