import { sql } from "drizzle-orm";
import {
  boolean,
  date,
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
  approvalDecisionEnum,
  approvalScopeEnum,
  artifactKindEnum,
  changeRequestStatusEnum,
  changeRequestTypeEnum,
  checklistKindEnum,
  checkStatusEnum,
  defectSeverityEnum,
  defectStatusEnum,
  dependencyTypeEnum,
  designStatusEnum,
  exceptionStatusEnum,
  pagePriorityEnum,
  projectCategoryEnum,
  projectStatusEnum,
  seoOwnerEnum,
  sessionEndReasonEnum,
  stageEnum,
  visibilityEnum,
  workItemTypeEnum,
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
    /** Baseline scope/criteria approved — the intake gate. */
    baselineApprovedAt: timestamp({ withTimezone: true }),
    /** The BA who recorded the client's sign-off on the plan & sitemap, and how it was given. */
    baselineApprovedById: userRef(),
    baselineNote: text(),
    /** Who handles SEO; when in scope, pages need SEO details and sign-off before done. */
    seoOwner: seoOwnerEnum().notNull().default("not_in_scope"),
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
 */
export const workItemSession = pgTable(
  "work_item_session",
  {
    id: id(),
    organizationId: organizationId(),
    workItemId: text()
      .notNull()
      .references(() => workItem.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
    endReason: sessionEndReasonEnum(),
    ...timestamps,
  },
  (t) => [
    index().on(t.organizationId),
    index().on(t.workItemId),
    index().on(t.userId),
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

/** Kickoff material the BA shares with the team: plans, requirements, sitemaps. Bytes on disk. */
export const projectDocument = pgTable(
  "project_document",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text()
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    fileName: text().notNull(),
    contentType: text().notNull(),
    size: integer().notNull(),
    storagePath: text().notNull(),
    uploadedById: userRef(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.projectId)],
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
    readAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId, t.userId, t.readAt)],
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

export const changeRequest = pgTable(
  "change_request",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text()
      .notNull()
      .references(() => page.id, { onDelete: "cascade" }),
    type: changeRequestTypeEnum().notNull(),
    title: text().notNull(),
    description: text(),
    impact: text(),
    status: changeRequestStatusEnum().notNull().default("open"),
    requestedById: userRef(),
    authorizedById: userRef(),
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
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
    ...timestamps,
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
);
