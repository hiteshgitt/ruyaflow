# RuyaFlow roadmap

Phases follow PRD §17. Phase 1 maps to the PRD §20 MVP acceptance checklist. The public
website was added on request: it tells agencies what RuyaFlow is and captures demo bookings.

Status key: ✅ done · 🟡 partial · ⬜ not started

| Phase | Goal / exit condition | Status |
|---|---|---|
| 0. Foundation | Stack, DB, auth, design system, CI checks pass locally | ✅ |
| 1. MVP core | A real project can be tracked end-to-end (PRD §20) | 🟡 **current** |
| 2. Public website + demo booking | Agencies can learn about RuyaFlow and book a demo, and leads reach us | ⬜ |
| 3. Pilot launch | Self-hosted production running with backups and monitoring, first pilot agency onboarded | ⬜ |
| 4. Quality automation | Figma metadata, browser tests and readiness evidence are reliable enough for pilots and report their limits | ⬜ |
| 5. Delivery intelligence | AI recommendations are evaluated against outcomes and trusted by users | ⬜ |
| 6. Scale | Git and deploy integrations, portfolio analytics, more templates | ⬜ |

---

## Phase 0 — Foundation ✅

- Next.js 16 / React 19 / Tailwind 4 / shadcn, TypeScript strict, exact pinned deps, 3-day release-age guard
- PostgreSQL 18 + Drizzle schema for all PRD §11 entities, migrations, demo seed
- Better Auth with organizations; email/password login; Mailpit for local mail
- Design tokens and the RuyaFlow design system skill; domain rules skill
- Vitest with a dedicated test DB; `pnpm audit` clean except the accepted deepmerge low

## Phase 1 — MVP core 🟡 (current)

**Done: 11 of 21 stories** (1.11 partly done).

Workflow (simplified on 2026-10-29): **Design** (designer adds Figma link, BA approves) → **Development** (developer adds staging link) → **QA** (bugs on the bug sheet, QA completes the sign-off checklist and signs off) → **Internal review** (PM signs off, plus SEO details and sign-off when SEO is in scope) → **Done**. A client review step can be added back later.

| # | Story | PRD §20 item | Status |
|---|---|---|---|
| 1.1 | Org admin invites people by email and assigns a role (admin, PM, BA, designer, developer, QA, SEO, client reviewer, viewer); accept-invitation signup | Admin can create org, invite users, assign roles | ✅ |
| 1.2 | Team page: change role, remove member (with audit), last-admin protection, PMs can't grant admin or PM | — | ✅ |
| 1.3 | PM creates a project and adds pages or pastes a sitemap; keys are sequential (`PG-001`) | Create project, build/import sitemap | ✅ |
| 1.4 | Project members screen; audited page-owner assignment (owner must be on the project) | Pages record owners | ✅ |
| 1.5 | Page register: search, stage and blocked filters, sorting, URL-shareable state | Filtering, sorting | ✅ |
| 1.6 | Side panel with six separate readiness measures, evidence tabs and activity history | Expandable details; separate measures | ✅ |
| 1.7 | Stage gates with explained failing criteria; backward moves need a reason | Critical transitions permission-checked | ✅ |
| 1.8 | Gate exceptions: request → approve/reject by PM (requester ≠ approver), scope, expiry | Handoff can request an auditable exception | ✅ |
| 1.9 | Version-bound client approvals; a new version invalidates approvals (automation audit) | Approval tied to version; change triggers review | ✅ |
| 1.10 | Audit log in the same transaction for every material change; tenant-isolation and permission tests | Audit-logged; isolation tests | ✅ |
| 1.11 | Checklists: mark items passed / failed / skipped / excluded / unavailable with a note and evidence link | Handoff can pass or fail | 🟡 QA sign-off and SEO details checklists done; design handoff checklist not started |
| 1.12 | Missing content and placeholders: track, show, explicitly accept or replace | Missing content stays visible | ⬜ |
| 1.13 | Developer work items: add, complete, remaining effort; submit a build/version from the panel | Developer submits build, records status and effort | ⬜ |
| 1.14 | Defects: report (steps, expected/actual, severity, build), assign, retest, reopen with reason, close, won't-fix via exception | QA defect lifecycle | ✅ (bug sheet `/projects/[id]/bugs`, register bug chip links to it; section field, screenshot/PDF attachments, per-bug history from the audit log, QA and developer reliability report at `/projects/[id]/bugs/report`) |
| 1.15 | Dependencies and blockers: add/resolve, blocking flag, owner | Pages record dependencies | ⬜ |
| 1.16 | Comments with internal/client visibility and @mentions, plus email notifications | — | 🟡 in-app bug notifications (header bell) done; comments, @mentions and email not started |
| 1.17 | Saved views on the register (named filter + sort sets per user/project) | Saved views | ⬜ |
| 1.18 | Project templates (standard page sets and checklists) when creating a project | Create project from template | ⬜ |
| 1.19 | Project export (CSV and printable report) with status, blockers, defects, approvals | Project can be exported | ⬜ |
| 1.20 | Client reviewer experience: review queue, approve or request changes on the assigned version | Client approval | 🟡 service done, needs dedicated UI |
| 1.21 | Playwright end-to-end flow (design → done) and axe-core accessibility checks on every screen | Core workflow tests | ⬜ |

Also done alongside these stories:
- **Role capability lists:** what each role can do, shown when inviting, adding someone to a project and accepting an invitation (`src/lib/roles.ts`).
- **Optional SEO team:** on the project Members page the PM picks who does SEO: not in scope, the client's team, or our team. When in scope, every page gets an SEO tab (meta title, description, H1, canonical, indexing, OG image, redirects, structured data, analytics) that must be complete and signed off before Done. If the client's team owns it, the PM is asked to collect the details.
- **QA sign-off checklist:** every page has 9 QA checks (bug fixes retested, frontend vs design, responsive, browsers, performance, backend/forms/APIs, accessibility, content and links, security). Failed, skipped, excluded or unavailable checks need a note. QA can sign off, and the page can move to internal review, only when every check is passed or excluded. A new build resets the checks.
- **"Your work" strip:** on each project, every internal user sees the pages waiting on their role. Developers also see bugs assigned to them, and QA sees fixed bugs waiting for retest.

## Phase 2 — Public website + demo booking 🟡 (in progress)

Expressive design language from the design system (cream canvas, solid colour tiles, black pill
CTAs). Lives in a `(marketing)` route group, which is statically rendered with no session reads.

| # | Story |
|---|---|
| 2.1 ✅ | Home: the problem (status by assertion), how RuyaFlow works (register → gates → evidence → release), proof points, CTA |
| 2.2 | Features page: page register, gates and exceptions, QA and defects, version-bound approvals, client portal, audit |
| 2.3 ✅ | How it works / for agencies: roles (PM, BA, designer, developer, QA, client) and the delivery stages |
| 2.4 | Pricing or "pilot programme" page (content to be confirmed) |
| 2.5 | About and contact, privacy policy, terms |
| 2.6 ✅ | Book-a-demo / enquiry form (name, work email, agency, team size, message, preferred time): Zod-validated server action, stored in a `lead` table |
| 2.7 ✅ | Spam protection: honeypot field, time-to-submit check and per-IP rate limiting; no third-party captcha unless chosen later |
| 2.8 | Emails: confirmation to the visitor plus a notification to the sales inbox (via pg-boss job, retried, never silently dropped). Waits on the Phase 3 pg-boss workers |
| 2.9 | Internal leads inbox: status new → contacted → demo booked → pilot / closed. Leads belong to RuyaLab, not to any customer org, so this needs a platform-operator role rather than org admins (deferred for tenant isolation) |
| 2.10 🟡 | SEO and sharing (metadata, `sitemap.xml`, `robots.txt` done; OG image and Lighthouse/axe pending): metadata, Open Graph images, `sitemap.xml`, `robots.txt`; Lighthouse and axe checks |
| 2.11 | Optional: calendar booking link (e.g. self-hosted Cal.com) after the enquiry is submitted |

## Phase 3 — Pilot launch ⬜

- Git repository and CI (lint, typecheck, test, build, `pnpm audit`) on every push
- Production build behind Apache with PM2; `.env` secrets on the server only
- Nightly Postgres backups with a tested restore; uptime and error monitoring
- pg-boss workers for email and expiry jobs (exceptions, invitations)
- Security review: headers/CSP, rate limits on auth, session settings
- Onboard the first pilot agency and collect feedback

## Phase 4 — Quality automation ⬜

Figma metadata import, automated browser checks (Playwright/axe/visual) per build, a results UI that
shows passed / failed / unrun / unavailable without blurring them.

## Phase 5 — Delivery intelligence ⬜

Blocker summaries, a missing-input assistant, change-impact suggestions and ETA ranges. Every output
is labelled "AI suggestion", cites evidence and can never approve, waive or release.

## Phase 6 — Scale ⬜

Git and deployment integrations, portfolio analytics, finer permissions, more templates.
