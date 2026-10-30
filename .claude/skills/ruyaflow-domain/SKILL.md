---
name: ruyaflow-domain
description: RuyaFlow domain model and business rules — delivery stages, gates, exceptions, readiness measures, defects, version-bound approvals, change requests, audit logging, tenant isolation and permissions. Use before writing schema, services, server actions, permission checks, or anything that changes page/gate/approval state.
---

# RuyaFlow domain

Full spec: `docs/PRD.txt` (§7 workflow, §8 requirements, §9.3 readiness, §10 roles, §11 data model).

## Entities (Postgres via Drizzle, `src/server/db/schema/`)

Every tenant table has `organization_id` (FK, indexed). Project-scoped tables also have `project_id`.

| Entity                  | Notes                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- |
| organization, member    | tenant + membership with org role (Better Auth tables)                                                          |
| project, project_member | project role per user; `project.seo_owner` = `not_in_scope · client_team · our_team`                            |
| page                    | delivery unit: `key` (PG-001), name, slug/url, stage, owner_id, due_date, acceptance criteria                   |
| work_item               | implementation/content/design/backend/qa task on a page; `done` boolean feeds implementation progress           |
| dependency              | directed edge (page→page / page→work_item); `blocking` flag                                                     |
| blocker                 | reason, owner, affected page, opened/resolved                                                                   |
| artifact (+ version)    | design link, asset, build, PR, screenshot; versions are immutable                                               |
| checklist_item          | handoff / implementation / QA / SEO check; status: `passed · failed · skipped · unrun · unavailable · excluded` |
| gate_exception          | gate, scope, reason, requested_by, approved_by, expires_at / condition, status                                  |
| defect                  | severity `critical · major · minor · trivial`, steps, expected/actual, build version, status lifecycle          |
| approval                | decision `approved · rejected · changes_requested`, reviewer, **artifact_version_id**, `invalidated_at`         |
| change_request          | type `design · development · content · defect · scope`, impact, authorization                                   |
| comment, mention        | `visibility: internal                                                                                           | client` |
| audit_event             | actor_type `user · automation · ai`, entity, action, before/after JSON, reason                                  |
| ai_recommendation       | output, evidence refs[], disposition (accepted/rejected/ignored)                                                |

## Stages and gates

```
design → development → qa → internal_review → done
```

| Transition             | Gate (mandatory unless excepted)                                                                                                                          | Criteria codes                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| design → development   | designer added the Figma link; BA approved **that** design version                                                                                        | `figma_link`, `design_approved`                                 |
| development → qa       | developer added the staging link                                                                                                                          | `staging_link`                                                  |
| qa → internal_review   | no open critical/major bug; every mandatory QA check passed or excluded; QA signed off the current build                                                  | `no_blocking_defects`, `qa_checklist_complete`, `qa_signed_off` |
| internal_review → done | PM signed off the current build (approval scope `internal`); when SEO is in scope, SEO details complete and signed off (scope `seo`) on the current build | `internal_approved`, `seo_ready`                                |
| any forward move       | no open mandatory blocker                                                                                                                                 | `no_mandatory_blockers`                                         |

Links are set via `services/links.ts → setPageLink(ctx, pageId, "design" | "build", url)`: http(s) only,
each new URL = new artifact version, which invalidates approvals on the old one.
Bugs (keys `BUG-NNN`) live on the bug sheet `/projects/[id]/bugs` (`services/defects.ts`), internal only.
QA and SEO checklists (`src/lib/checklists.ts`, `services/checklists.ts → updateChecklistItem`):

- Every new page gets the 9 default QA checks (bug fixes, frontend, responsive, browsers, performance,
  backend, accessibility, content/links, security). SEO details (9 items, the note holds the value)
  are added to every page when the PM brings SEO into scope (`setProjectSeoOwner`); taking SEO out
  keeps the rows.
- failed / excluded / skipped / unavailable need a note. Done = passed or excluded. An empty checklist
  is never complete; optional checks are ignored.
- QA and SEO approvals (`recordApproval`) refuse to approve an incomplete checklist; SEO updates and
  sign-off are refused while SEO is `not_in_scope`. A new build resets QA checks to unrun.
- When the client's own team does SEO, the `seo_ready` step goes to the PM ("Get SEO details from
  the client's team"); otherwise to the SEO role.
  Clients see pages only once `done` (`CLIENT_VISIBLE_FROM`). Source of truth: `src/lib/gates.ts`.

Rules:

- All transitions go through `server/services/gates.ts` → `transitionPage(ctx, pageId, to, { reason? })`.
  It evaluates the gate, checks permission, writes page + `audit_event` in one transaction.
- A failed gate returns the list of failing criteria (never a bare boolean) so UI can explain.
- Backward moves are allowed with a reason (rework) and are audited.
- An exception is valid only if `status = approved`, not expired, and its scope covers the failing criterion.
  Only roles with `exception:approve` (PM, org admin) can approve. Requester ≠ approver.

## Readiness model (PRD §9.3) — `src/lib/readiness.ts`

Pure functions, fully unit-tested. Return separate measures — never a single percentage:

| Measure                | Computation                                                                                | Must NOT imply         |
| ---------------------- | ------------------------------------------------------------------------------------------ | ---------------------- |
| implementationProgress | `{done, total}` of work items                                                              | correctness            |
| verificationCoverage   | `{withResult, required}` — passed+failed count as having a result; unrun/unavailable don't | that checks passed     |
| testResult             | counts `{passed, failed, skipped, unrun}` for a build                                      | visual quality         |
| qaStatus               | open defects by severity + retest state                                                    | no unknown defects     |
| approvalStatus         | latest non-invalidated decision **matching current version**                               | later changes approved |
| releaseReadiness       | `{ state: 'ready'                                                                          | 'blocked'              | 'not_evaluated', failing: Criterion[] }` | zero risk |

Each measure carries `source` and `evaluatedAt` for "evidence + last updated" UI.
Excluded items are removed from the denominator **and** listed; they are never counted as passed.
A mandatory blocker forces `releaseReadiness.state = 'blocked'` regardless of any score.

## Version-bound approvals & invalidation

- Approval rows reference `artifact_version_id`. When a new version of a design/build artifact is
  recorded for a page, mark affected approvals `invalidated_at = now()` and QA sign-off back to review
  (`services/approvals.ts → invalidateForNewVersion`). Audit it with actor `automation`.

## Defect lifecycle

`open → in_progress → fixed → retest → closed`, plus `reopened` (requires reason) and `wont_fix`
(requires PM exception for critical/major). Closed defects keep history.

- Each bug can record the `section` of the page it is in (hero, footer…). Attachments
  (`defect_attachment`) are screenshots or PDFs, at most 10 MB. The file type is checked from its
  bytes, not the name (`src/lib/uploads.ts`). Attachments are internal only and served through
  `/api/attachments/[id]` after a permission check.
- Bug history is read from `audit_event`; there is no separate history table.
- The reliability report (`/projects/[id]/bugs/report`) comes from defect rows and the audit log.
  For developers it shows fixes, reopened-after-fix % and time to fix. For QA it shows reported,
  verified, sent back and time to retest.

## Notifications

`notify(tx, ctx, recipients, { kind, title, body?, href? })` from `services/notifications.ts`. Call it
in the same transaction as the change. The actor is never notified, and recipients are deduplicated.
Current triggers:

- A new bug notifies the assignee.
- A status change notifies the reporter and the assignee.
- A reassignment notifies the new assignee.

The header bell lists the user's own notices, scoped by both org and user.

## Role-based "next steps"

`src/lib/workflow.ts` has a `STEP_ROLE` map: org_admin/PM→"PM", business_analyst→"BA", and so on.
`myNextSteps(steps, role, isOwner)` keeps the steps for that role, plus "Owner" steps when the user
owns the page. The project "Your work" strip is built on it. The user-facing capability lists per
role live in `src/lib/roles.ts`. They are text only: permissions are still enforced in
`server/auth/permissions.ts`.

## Permissions (PRD §10)

Define capabilities, not role checks scattered in code (`src/server/auth/permissions.ts`):

| Role            | Key capabilities                                                             |
| --------------- | ---------------------------------------------------------------------------- |
| org_admin       | everything incl. members, integrations, templates                            |
| project_manager | scope, assignments, workflow, `exception:approve`, release approve           |
| designer        | design artifacts, handoff checklist, exception request                       |
| developer       | implementation status, build evidence, blockers                              |
| qa              | test plans, defects, QA checklist, QA sign-off                               |
| seo (optional)  | SEO details checklist and SEO sign-off; nothing else                         |
| client_reviewer | shared review scope only: client-visible comments, approve assigned versions |
| viewer          | read permitted data                                                          |

`can(ctx, capability, resource)` is checked inside every service function. Client reviewers only ever
receive `visibility = 'client'` data — filter in the query, not in the UI.

## Tenant isolation pattern

```ts
// every service receives ctx; every query filters by it
export async function listPages(ctx: Ctx, projectId: string) {
  await assertProjectAccess(ctx, projectId);
  return db.query.page.findMany({
    where: and(eq(page.organizationId, ctx.organizationId), eq(page.projectId, projectId)),
  });
}
```

- Never accept `organizationId` from client input; take it from the session-derived ctx.
- Background jobs carry `organizationId` in the payload and re-check it.
- Each new tenant table → add a case to `tests/tenant-isolation.test.ts`.

## Audit

`recordAudit(tx, ctx, { entity, entityId, action, before, after, reason })` inside the same transaction.
Required for: stage transitions, exceptions (request/approve/reject/expire), approvals, invalidations,
defect status, role/access changes, release decisions.

## AI (later phases)

AI outputs are stored as `ai_recommendation` with evidence refs; UI labels them "AI suggestion".
AI code paths may never call gate/approval/exception services directly — only create recommendations.
