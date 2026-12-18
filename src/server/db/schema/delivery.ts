import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { id, organizationId, timestamps } from "./_columns";
import { user } from "./auth";
import {
  activitySourceEnum,
  budgetKindEnum,
  approvalDecisionEnum,
  approvalScopeEnum,
  artifactKindEnum,
  changeRequestSourceEnum,
  changeRequestStatusEnum,
  changeRequestTypeEnum,
  checklistKindEnum,
  checkRunStatusEnum,
  clientReviewStatusEnum,
  checkRunTriggerEnum,
  checkStatusEnum,
  defectSeverityEnum,
  defectStatusEnum,
  dependencyTypeEnum,
  designStatusEnum,
  documentCategoryEnum,
  exceptionStatusEnum,
  pagePriorityEnum,
  projectCategoryEnum,
  projectStatusEnum,
  seoOwnerEnum,
  sessionEndReasonEnum,
  sessionKindEnum,
  stageEnum,
  visibilityEnum,
  workItemTypeEnum,
  pageSlotEnum,
} from "./enums";

const userRef = () => text().references(() => user.id, { onDelete: "set null" });

export const project = pgTable(
  "project",
  {
    id: id(),
    organizationId: organizationId(),
    name: text().notNull(),
    clientName: text(),
    status: projectStatusEnum().notNull().default("active"),
    /** Website / LP / daily changes — used to group the projects home list. */
    category: projectCategoryEnum().notNull().default("website"),
    ownerId: userRef(),
    startDate: date(),
    targetLaunchDate: date(),
    /** Prefix + counter for human page keys (PG-001). */
    pageKeyPrefix: text().notNull().default("PG"),
    nextPageNumber: integer().notNull().default(1),
    /** Counter for change request keys (CR-001). */
    nextChangeNumber: integer().notNull().default(1),
    /** Baseline scope/criteria approved — the intake gate. */
    baselineApprovedAt: timestamp({ withTimezone: true }),
    /** The BA who recorded the client's sign-off on the plan & sitemap, and how it was given. */
    baselineApprovedById: userRef(),
    baselineNote: text(),
    /** Who handles SEO; when in scope, pages need SEO details and sign-off before done. */
    seoOwner: seoOwnerEnum().notNull().default("not_in_scope"),
    /** Where a past project came from (csv, json, manual, proofhub); null = made in RuyaFlow. */
    importSource: text(),
    /** When the project went live or finished (past projects). */
    finishedOn: date(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.organizationId, t.category)],
);

export const projectMember = pgTable(
  "project_member",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** One of ROLES; overrides the org role inside this project. */
    role: text().notNull(),
    /** Team lead for their discipline (Design TL, Dev TL, QA lead): assigns that discipline's pages. */
    isLead: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), uniqueIndex().on(t.projectId, t.userId)],
);

export const page = pgTable(
  "page",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    key: text().notNull(),
    name: text().notNull(),
    path: text(),
    template: text(),
    section: text(),
    priority: pagePriorityEnum().notNull().default("medium"),
    stage: stageEnum().notNull().default("design"),
    designStatus: designStatusEnum().notNull().default("not_started"),
    ownerId: userRef(),
    /** Who does each discipline's work on this page; see PAGE_ROLE_SLOTS. */
    designerId: userRef(),
    developerId: userRef(),
    qaId: userRef(),
    seoId: userRef(),
    nextAction: text(),
    dueDate: date(),
    acceptanceCriteria: text(),
    /** Set for pages brought in from past records: their stage is history, not gate evidence. */
    importedAt: timestamp({ withTimezone: true }),
    startedOn: date(),
    finishedOn: date(),
    /** Developer has submitted implementation for QA (development → qa gate). */
    implementationSubmittedAt: timestamp({ withTimezone: true }),
    /** Test scope defined for this page (development → qa gate). */
    testScopeDefinedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.projectId, t.stage),
    uniqueIndex().on(t.projectId, t.key),
  ],
);

export const workItem = pgTable(
  "work_item",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    type: workItemTypeEnum().notNull(),
    title: text().notNull(),
    assigneeId: userRef(),
    done: boolean().notNull().default(false),
    /** Out of scope — removed from denominators and listed, never counted as done. */
    excluded: boolean().notNull().default(false),
    /** Set when the task was created by authorizing a change request. */
    changeRequestId: text().references((): AnyPgColumn => changeRequest.id, {
      onDelete: "set null",
    }),
    /** First time someone pressed Start — not used for duration (sessions are). */
    startedAt: timestamp({ withTimezone: true }),
    startedById: userRef(),
    /** Set when ticked done, cleared if reopened. */
    completedAt: timestamp({ withTimezone: true }),
    /** Commit label in minutes; required before Start. Overtime still counts. */
    estimateMinutes: integer(),
    estimateSetAt: timestamp({ withTimezone: true }),
    estimateSetById: userRef(),
    /** Set when the estimate-minus-10m warning was sent for the current estimate. */
    estimateWarningSentAt: timestamp({ withTimezone: true }),
    /** pg-boss job id for the pending estimate warning, cancelled on pause/switch/done. */
    estimateWarningJobId: text(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId), index().on(t.assigneeId)],
);

/**
 * Active work segments on a task. Duration = sum of closed segments + open segment to now.
 * At most one open session per user (and per task) — starting another auto-pauses the open one.
 *
 * Proof of work: while a session runs, the browser sends a heartbeat about once a minute.
 * `verifiedMs` only grows by short gaps that end in an "active" heartbeat, so clocked time
 * (start → end) and verified time stay separate. A session with no heartbeat for
 * IDLE_STOP_MS is closed at `lastAliveAt` (end reason `idle`). A person may correct their
 * own end time with a reason: the original is kept and the session is shown as adjusted.
 */
export const workItemSession = pgTable(
  "work_item_session",
  {
    id: id(),
    organizationId: organizationId(),
    /** Every session belongs to a page, whatever it times. */
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    kind: sessionKindEnum().notNull().default("task"),
    /** Set when kind = task. */
    workItemId: text().references(() => workItem.id, { onDelete: "cascade" }),
    /** Set when kind = bug. */
    defectId: text().references((): AnyPgColumn => defect.id, { onDelete: "cascade" }),
    /** Set when kind = stage: the stage being worked (design, development, qa, review). */
    stage: stageEnum(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Added after the fact with a reason ("forgot to start"). Never counts as verified. */
    manual: boolean().notNull().default(false),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
    endReason: sessionEndReasonEnum(),
    /** Last heartbeat of any kind (active, idle or unknown). */
    lastHeartbeatAt: timestamp({ withTimezone: true }),
    /** Last heartbeat that was not "idle" — the latest moment the person was there. */
    lastAliveAt: timestamp({ withTimezone: true }),
    heartbeatCount: integer().notNull().default(0),
    /** Milliseconds backed by "active" heartbeats; never more than clocked time. */
    verifiedMs: bigint({ mode: "number" }).notNull().default(0),
    /** Best activity source seen: system idle detection beats tab-only. Null = no heartbeat. */
    activitySource: activitySourceEnum(),
    /** Set on the first correction; the clock's own end time before anyone edited it. */
    originalEndedAt: timestamp({ withTimezone: true }),
    adjustedAt: timestamp({ withTimezone: true }),
    adjustedById: userRef(),
    adjustReason: text(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.workItemId),
    index().on(t.defectId),
    index().on(t.pageId),
    index().on(t.userId),
    check(
      "work_item_session_target",
      sql`(${t.kind} = 'task' and ${t.workItemId} is not null) or (${t.kind} = 'bug' and ${t.defectId} is not null) or (${t.kind} = 'stage' and ${t.stage} is not null)`,
    ),
    uniqueIndex("work_item_session_one_open_per_user")
      .on(t.organizationId, t.userId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex("work_item_session_one_open_per_item")
      .on(t.workItemId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const dependency = pgTable(
  "dependency",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    type: dependencyTypeEnum().notNull(),
    description: text().notNull(),
    dependsOnPageId: text().references(() => page.id, { onDelete: "cascade" }),
    ownerId: userRef(),
    blocking: boolean().notNull().default(true),
    resolvedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
);

export const blocker = pgTable(
  "blocker",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    reason: text().notNull(),
    ownerId: userRef(),
    /** Mandatory blockers override every readiness score. */
    mandatory: boolean().notNull().default(true),
    openedById: userRef(),
    resolvedAt: timestamp({ withTimezone: true }),
    resolution: text(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
);

export const artifact = pgTable(
  "artifact",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    kind: artifactKindEnum().notNull(),
    title: text().notNull(),
    currentVersionId: text(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
);

/** Immutable. A new version invalidates approvals bound to older ones. */
export const artifactVersion = pgTable(
  "artifact_version",
  {
    id: id(),
    organizationId: organizationId(),
    artifactId: text()
      .notNull()
      .references(() => artifact.id, { onDelete: "cascade" }),
    version: integer().notNull(),
    label: text(),
    url: text(),
    commitSha: text(),
    notes: text(),
    createdById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), uniqueIndex().on(t.artifactId, t.version)],
);

export const checklistItem = pgTable(
  "checklist_item",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    kind: checklistKindEnum().notNull(),
    label: text().notNull(),
    mandatory: boolean().notNull().default(true),
    status: checkStatusEnum().notNull().default("unrun"),
    /** Build/design version the result applies to. */
    artifactVersionId: text().references(() => artifactVersion.id, { onDelete: "set null" }),
    evidenceUrl: text(),
    note: text(),
    checkedById: userRef(),
    checkedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId, t.kind)],
);

/**
 * One automated check of a page's staging build. Bound to the build version it ran on, so a new
 * build makes older runs stale instead of silently carrying their results forward.
 */
export const checkRun = pgTable(
  "check_run",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    artifactVersionId: text().references(() => artifactVersion.id, { onDelete: "set null" }),
    url: text().notNull(),
    status: checkRunStatusEnum().notNull().default("queued"),
    trigger: checkRunTriggerEnum().notNull(),
    /** Null when automation started it (a new staging link). */
    requestedById: userRef(),
    /** Why the whole run could not complete (e.g. worker crash); per-check reasons live on results. */
    error: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId, t.createdAt)],
);

/** One check's outcome in a run. `unavailable` = could not be evaluated, never "failed". */
export const checkResult = pgTable(
  "check_result",
  {
    id: id(),
    organizationId: organizationId(),
    runId: text()
      .notNull()
      .references(() => checkRun.id, { onDelete: "cascade" }),
    code: text().notNull(),
    status: checkStatusEnum().notNull(),
    summary: text().notNull(),
    /** Specific findings (offending URLs, missing headers…), capped in size by the runner. */
    details: jsonb().$type<string[]>().notNull().default([]),
  },
  (t) => [index().on(t.organizationId), index().on(t.runId)],
);

export const gateException = pgTable(
  "gate_exception",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    /** Target stage of the gate being excepted. */
    gate: stageEnum().notNull(),
    /** Criterion codes this exception covers (see lib/gates). */
    scope: jsonb().$type<string[]>().notNull(),
    reason: text().notNull(),
    condition: text(),
    status: exceptionStatusEnum().notNull().default("requested"),
    requestedById: text()
      .notNull()
      .references(() => user.id),
    approvedById: userRef(),
    decidedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId, t.gate)],
);

export const defect = pgTable(
  "defect",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    key: text().notNull(),
    title: text().notNull(),
    severity: defectSeverityEnum().notNull(),
    status: defectStatusEnum().notNull().default("open"),
    steps: text(),
    expected: text(),
    actual: text(),
    environment: text(),
    /** Where on the page: "Header", "Hero", "Contact form"… free text with suggestions. */
    section: text(),
    artifactVersionId: text().references(() => artifactVersion.id, { onDelete: "set null" }),
    assigneeId: userRef(),
    reportedById: userRef(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.pageId, t.status),
    uniqueIndex().on(t.organizationId, t.key),
  ],
);

/** Screenshots / PDFs attached to a bug. Bytes live on local disk under storage/, never in the DB. */
export const defectAttachment = pgTable(
  "defect_attachment",
  {
    id: id(),
    organizationId: organizationId(),
    defectId: text()
      .notNull()
      .references(() => defect.id, { onDelete: "cascade" }),
    fileName: text().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    storagePath: text().notNull(),
    uploadedById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.defectId)],
);

/**
 * Project documents the BA/PM share with the internal team: PRD, scope of work, meeting minutes,
 * sitemaps, briefs. Bytes on disk. Every file belongs to a series (`seriesId` = id of its first
 * version); uploading a new version supersedes the previous one. Deletes are soft and audited.
 */
export const projectDocument = pgTable(
  "project_document",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    category: documentCategoryEnum().notNull().default("other"),
    /** Meeting date for minutes (required there); the document's own date otherwise. */
    documentDate: date(),
    note: text(),
    seriesId: text().notNull(),
    version: integer().notNull().default(1),
    supersededAt: timestamp({ withTimezone: true }),
    fileName: text().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    storagePath: text().notNull(),
    uploadedById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
    deletedById: userRef(),
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.projectId),
    index().on(t.seriesId),
    check(
      "project_document_mom_dated",
      sql`${t.category} <> 'mom' OR ${t.documentDate} IS NOT NULL`,
    ),
  ],
);

/** In-app notifications. Always read/written scoped by organization + recipient. */
export const notification = pgTable(
  "notification",
  {
    id: id(),
    organizationId: organizationId(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    title: text().notNull(),
    body: text(),
    href: text(),
    /** Work this notice hands over, so the bell and the desktop alert can offer "Start timer". */
    startTarget: jsonb().$type<TimerTargetJson>(),
    readAt: timestamp({ withTimezone: true }),
    /** When the desktop push was attempted (null = not yet / no subscription). */
    pushedAt: timestamp({ withTimezone: true }),
    /** Set once the hand-over email was sent (or claimed for sending). */
    emailedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId, t.userId, t.readAt)],
);

/** Stored shape of a timer target on a notification. */
export type TimerTargetJson =
  | { kind: "task"; workItemId: string }
  | { kind: "bug"; defectId: string }
  | { kind: "stage"; pageId: string };

/**
 * A browser's Web Push subscription, so notices reach the desktop with RuyaFlow closed.
 * One row per browser endpoint; dead endpoints (404/410) are deleted on send.
 */
/**
 * Extra people on a page beside the slot's main holder (page.developerId etc.), e.g. two
 * developers on one page. They get the same hand-over notices and can time the stage.
 */
export const pageAssignee = pgTable(
  "page_assignee",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    slot: pageSlotEnum().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    addedById: text().references(() => user.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex().on(t.pageId, t.slot, t.userId), index().on(t.organizationId, t.userId)],
);

export const pushSubscription = pgTable(
  "push_subscription",
  {
    id: id(),
    organizationId: organizationId(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userAgent: text(),
    lastSuccessAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId, t.userId), uniqueIndex().on(t.endpoint)],
);

export const approval = pgTable(
  "approval",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    scope: approvalScopeEnum().notNull(),
    decision: approvalDecisionEnum().notNull(),
    /** The exact version reviewed — approvals are version-bound. */
    artifactVersionId: text()
      .notNull()
      .references(() => artifactVersion.id),
    reviewerId: text()
      .notNull()
      .references(() => user.id),
    comment: text(),
    invalidatedAt: timestamp({ withTimezone: true }),
    invalidatedReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId, t.scope)],
);

/**
 * A change asked for after the plan was agreed. Logged → estimated → authorized/rejected by the
 * PM → done. Authorizing creates a task on each affected page (`work_item.changeRequestId`), so
 * real tracked time accrues against the request for estimate-vs-actual and billing.
 */
export const changeRequest = pgTable(
  "change_request",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    key: text().notNull(),
    type: changeRequestTypeEnum().notNull(),
    source: changeRequestSourceEnum().notNull().default("client"),
    title: text().notNull(),
    description: text(),
    /** Who asked and how, e.g. "Priya (client) on the 12 Dec call". */
    requestedByName: text(),
    requestedById: userRef(),
    /** Impact estimate, required before authorizing. */
    estimateMinutes: integer(),
    scheduleImpactDays: integer(),
    billable: boolean().notNull().default(true),
    impact: text(),
    estimatedById: userRef(),
    estimatedAt: timestamp({ withTimezone: true }),
    status: changeRequestStatusEnum().notNull().default("open"),
    decidedById: userRef(),
    decidedAt: timestamp({ withTimezone: true }),
    decisionReason: text(),
    completedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    uniqueIndex().on(t.projectId, t.key),
    check(
      "change_request_estimate_non_negative",
      sql`${t.estimateMinutes} IS NULL OR ${t.estimateMinutes} >= 0`,
    ),
  ],
);

/** Pages a change request affects. */
export const changeRequestPage = pgTable(
  "change_request_page",
  {
    id: id(),
    organizationId: organizationId(),
    changeRequestId: text()
      .notNull()
      .references(() => changeRequest.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.pageId),
    uniqueIndex().on(t.changeRequestId, t.pageId),
  ],
);

/**
 * Which pages and change requests a document applies to. Linked by series, so a new version of
 * the document keeps its links. Exactly one target per row.
 */
export const documentLink = pgTable(
  "document_link",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    seriesId: text().notNull(),
    pageId: text().references(() => page.id, { onDelete: "cascade" }),
    changeRequestId: text().references(() => changeRequest.id, { onDelete: "cascade" }),
    /** Where in the document, e.g. "§3.2 pricing table". */
    note: text(),
    createdById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.seriesId),
    index().on(t.pageId),
    index().on(t.changeRequestId),
    uniqueIndex().on(t.seriesId, t.pageId),
    uniqueIndex().on(t.seriesId, t.changeRequestId),
    check("document_link_one_target", sql`(${t.pageId} IS NULL) <> (${t.changeRequestId} IS NULL)`),
  ],
);

/** A project's time budget: fixed hours for the whole project, or hours per month (retainer). */
export const projectBudget = pgTable(
  "project_budget",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    kind: budgetKindEnum().notNull(),
    /** Budgeted time in minutes (per month for a retainer). */
    minutes: integer().notNull(),
    /** Warn when usage reaches this share of the budget. */
    alertPercent: integer().notNull().default(80),
    note: text(),
    /** Highest alert already sent for `alertedPeriod` ("near_limit" | "over"); re-armed on change. */
    alertedLevel: text(),
    /** The month (YYYY-MM) a retainer alert was for, or "all" for a fixed budget. */
    alertedPeriod: text(),
    updatedById: userRef(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    uniqueIndex("project_budget_one_per_project").on(t.projectId),
    check("project_budget_positive", sql`${t.minutes} > 0`),
    check("project_budget_alert_range", sql`${t.alertPercent} between 1 and 100`),
  ],
);

/**
 * A weekly status report published to the client. The snapshot is frozen at publish time, so the
 * client always sees exactly what was sent; republishing a week adds a newer row.
 */
export const statusReport = pgTable(
  "status_report",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    /** Monday of the reported week (UTC). */
    weekStart: date().notNull(),
    snapshot: jsonb().notNull(),
    /** The PM's note to the client, shown at the top. */
    note: text(),
    publishedById: userRef(),
    publishedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.projectId, t.weekStart)],
);

export const comment = pgTable(
  "comment",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    authorId: text()
      .notNull()
      .references(() => user.id),
    body: text().notNull(),
    /** Client reviewers only ever receive `client` comments (filtered in the query). */
    visibility: visibilityEnum().notNull().default("internal"),
    mentions: jsonb().$type<string[]>().notNull().default([]),
    /** The client review this was posted in (client feedback thread). */
    clientReviewId: text().references((): AnyPgColumn => clientReview.id, {
      onDelete: "set null",
    }),
    /** Where on the page, in the client's words ("hero", "pricing table"). */
    section: text(),
    /** Set when the team logged this feedback as a change request. */
    changeRequestId: text().references((): AnyPgColumn => changeRequest.id, {
      onDelete: "set null",
    }),
    /** A pin on a review screenshot: position as a fraction (0–1) of the image's width/height. */
    screenshotId: text().references((): AnyPgColumn => reviewScreenshot.id, {
      onDelete: "set null",
    }),
    pinX: doublePrecision(),
    pinY: doublePrecision(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.pageId),
    index().on(t.clientReviewId),
    check(
      "comment_pin_complete",
      sql`(${t.pinX} is null) = (${t.pinY} is null) and (${t.screenshotId} is null or ${t.pinX} is not null)`,
    ),
  ],
);

/**
 * A screenshot of the shared build, uploaded to a client review by the client or the team, so
 * feedback can be pinned to a spot on it. Client-visible; served via /api/review-screenshots.
 */
export const reviewScreenshot = pgTable(
  "review_screenshot",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    clientReviewId: text()
      .notNull()
      .references((): AnyPgColumn => clientReview.id, { onDelete: "cascade" }),
    /** What it shows ("Desktop, top of page"). */
    caption: text(),
    fileName: text().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    storagePath: text().notNull(),
    uploadedById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId), index().on(t.clientReviewId)],
);

/**
 * A page's staging build shared with the client. Bound to that build version: a newer build
 * supersedes an open review, so a client can never approve something other than what they saw.
 */
export const clientReview = pgTable(
  "client_review",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    artifactVersionId: text()
      .notNull()
      .references(() => artifactVersion.id, { onDelete: "cascade" }),
    url: text().notNull(),
    buildVersion: integer().notNull(),
    status: clientReviewStatusEnum().notNull().default("open"),
    /** Note to the client from whoever shared it. */
    message: text(),
    sharedById: userRef(),
    decidedById: userRef(),
    decidedAt: timestamp({ withTimezone: true }),
    approvalId: text().references(() => approval.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.projectId, t.status),
    index().on(t.pageId),
    // At most one open review per page.
    uniqueIndex("client_review_one_open_per_page")
      .on(t.pageId)
      .where(sql`${t.status} = 'open'`),
  ],
);

/**
 * Hours from past records (spreadsheets, ProofHub…). Kept apart from timer sessions: never
 * counted as clocked or verified time, always shown as "imported".
 */
export const importedTime = pgTable(
  "imported_time",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    pageId: text().references(() => page.id, { onDelete: "cascade" }),
    /** Matched RuyaFlow person, when the record names one. */
    userId: userRef(),
    /** Name or email as written in the record. */
    personName: text(),
    role: text(),
    minutes: integer().notNull(),
    startedOn: date(),
    finishedOn: date(),
    source: text().notNull(),
    note: text(),
    createdById: userRef(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId, t.projectId), index().on(t.organizationId, t.userId)],
);
