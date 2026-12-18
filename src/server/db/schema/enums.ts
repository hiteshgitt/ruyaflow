import { pgEnum } from "drizzle-orm/pg-core";

// Shared `as const` unions are the single source of truth; pg enums are derived from them.

export const ROLES = [
  "org_admin",
  "project_manager",
  "business_analyst",
  "designer",
  "developer",
  "qa",
  "seo",
  "client_reviewer",
  "viewer",
] as const;
export type Role = (typeof ROLES)[number];

/** Design (BA approves) → development → QA → internal review → done. */
export const STAGES = ["design", "development", "qa", "internal_review", "done"] as const;
export type Stage = (typeof STAGES)[number];

export const PROJECT_STATUSES = ["active", "on_hold", "completed", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
/** How the delivery work is shaped — same gates, different day-to-day rhythm. */
export const PROJECT_CATEGORIES = ["website", "landing_page", "daily_changes"] as const;
export type ProjectCategory = (typeof PROJECT_CATEGORIES)[number];
export const PAGE_PRIORITIES = ["low", "medium", "high", "critical"] as const;
export type PagePriority = (typeof PAGE_PRIORITIES)[number];
export const DESIGN_STATUSES = [
  "not_started",
  "in_progress",
  "in_review",
  "approved",
  "changes_requested",
] as const;
export const WORK_ITEM_TYPES = [
  "design",
  "content",
  "frontend",
  "backend",
  "integration",
  "qa",
] as const;
export const DEPENDENCY_TYPES = ["content", "design", "api", "page", "asset", "approval"] as const;
export const ARTIFACT_KINDS = [
  "design",
  "asset",
  "content",
  "build",
  "pull_request",
  "screenshot",
] as const;
export const CHECKLIST_KINDS = ["handoff", "implementation", "qa", "release", "seo"] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];
/** "unavailable" (check could not run) is NOT "failed"; "excluded" is NOT "passed". */
export const CHECK_STATUSES = [
  "passed",
  "failed",
  "skipped",
  "unrun",
  "unavailable",
  "excluded",
] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export const EXCEPTION_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "expired",
  "revoked",
] as const;
export const DEFECT_SEVERITIES = ["critical", "major", "minor", "trivial"] as const;
export type DefectSeverity = (typeof DEFECT_SEVERITIES)[number];
export const DEFECT_STATUSES = [
  "open",
  "in_progress",
  "fixed",
  "retest",
  "closed",
  "reopened",
  "wont_fix",
] as const;
export type DefectStatus = (typeof DEFECT_STATUSES)[number];
export const APPROVAL_DECISIONS = ["approved", "rejected", "changes_requested"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export const APPROVAL_SCOPES = ["design", "qa", "client", "release", "internal", "seo"] as const;
export type ApprovalScope = (typeof APPROVAL_SCOPES)[number];
/** Who does SEO for a project: some clients have their own team, some ask us, some skip it. */
export const SEO_OWNERS = ["not_in_scope", "client_team", "our_team"] as const;
export type SeoOwner = (typeof SEO_OWNERS)[number];
export const CHANGE_REQUEST_TYPES = [
  "design",
  "development",
  "content",
  "defect",
  "scope",
] as const;
export type ChangeRequestType = (typeof CHANGE_REQUEST_TYPES)[number];
/** open → authorized | rejected; authorized → done. Authorizing needs an impact estimate. */
export const CHANGE_REQUEST_STATUSES = ["open", "authorized", "rejected", "done"] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];
/** Who asked: the client (usually billable) or our own team. */
export const CHANGE_REQUEST_SOURCES = ["client", "internal"] as const;
export type ChangeRequestSource = (typeof CHANGE_REQUEST_SOURCES)[number];
/** What a project document is. Meeting minutes (`mom`) always carry the meeting date. */
export const DOCUMENT_CATEGORIES = [
  "prd",
  "scope_of_work",
  "mom",
  "sitemap",
  "design_brief",
  "content",
  "contract",
  "other",
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
/** Lifecycle of one automated check run against a staging build. */
export const CHECK_RUN_STATUSES = ["queued", "running", "completed", "error"] as const;
export type CheckRunStatus = (typeof CHECK_RUN_STATUSES)[number];
/** Why a run started: a new staging link, or someone pressed "Run checks". */
export const CHECK_RUN_TRIGGERS = ["new_build", "manual"] as const;
export type CheckRunTrigger = (typeof CHECK_RUN_TRIGGERS)[number];
/** A page build shared with the client: open until they decide, or a newer build supersedes it. */
export const CLIENT_REVIEW_STATUSES = [
  "open",
  "approved",
  "changes_requested",
  "superseded",
  "withdrawn",
] as const;
export type ClientReviewStatus = (typeof CLIENT_REVIEW_STATUSES)[number];
export const VISIBILITIES = ["internal", "client"] as const;
export const ACTOR_TYPES = ["user", "automation", "ai"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];
export const AI_DISPOSITIONS = ["pending", "accepted", "rejected", "ignored"] as const;
/** Agency size asked on the public book-a-demo form. */
export const LEAD_TEAM_SIZES = ["1-5", "6-15", "16-50", "51+"] as const;
export type LeadTeamSize = (typeof LEAD_TEAM_SIZES)[number];
/** Why an active work session was closed. */
export const SESSION_END_REASONS = ["pause", "switch", "done", "reassign", "idle"] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];
/**
 * Where a session's activity heartbeats came from: `system` = the browser's Idle Detection API
 * (keyboard/mouse anywhere on the machine), `tab` = input inside a RuyaFlow tab only.
 */
export const ACTIVITY_SOURCES = ["tab", "system"] as const;
export type ActivitySource = (typeof ACTIVITY_SOURCES)[number];
/** What one heartbeat reports: input seen, idle/locked, or tab open with no input signal. */
export const ACTIVITY_SIGNALS = ["active", "idle", "unknown"] as const;
export type ActivitySignal = (typeof ACTIVITY_SIGNALS)[number];
/**
 * What a work session times: a task, a bug fix/retest, or the stage work on a page (design,
 * build, testing, review) for whoever holds that stage's slot.
 */
export const SESSION_KINDS = ["task", "bug", "stage"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** Mirrors BUDGET_KINDS in src/lib/budget.ts (pure, client-safe). */
export const BUDGET_KINDS = ["fixed", "retainer"] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

export const stageEnum = pgEnum("stage", STAGES);
export const budgetKindEnum = pgEnum("budget_kind", BUDGET_KINDS);
export const projectStatusEnum = pgEnum("project_status", PROJECT_STATUSES);
export const projectCategoryEnum = pgEnum("project_category", PROJECT_CATEGORIES);
export const pagePriorityEnum = pgEnum("page_priority", PAGE_PRIORITIES);
export const designStatusEnum = pgEnum("design_status", DESIGN_STATUSES);
export const workItemTypeEnum = pgEnum("work_item_type", WORK_ITEM_TYPES);
export const dependencyTypeEnum = pgEnum("dependency_type", DEPENDENCY_TYPES);
export const artifactKindEnum = pgEnum("artifact_kind", ARTIFACT_KINDS);
export const checklistKindEnum = pgEnum("checklist_kind", CHECKLIST_KINDS);
export const checkStatusEnum = pgEnum("check_status", CHECK_STATUSES);
export const exceptionStatusEnum = pgEnum("exception_status", EXCEPTION_STATUSES);
export const defectSeverityEnum = pgEnum("defect_severity", DEFECT_SEVERITIES);
export const defectStatusEnum = pgEnum("defect_status", DEFECT_STATUSES);
export const approvalDecisionEnum = pgEnum("approval_decision", APPROVAL_DECISIONS);
export const approvalScopeEnum = pgEnum("approval_scope", APPROVAL_SCOPES);
export const seoOwnerEnum = pgEnum("seo_owner", SEO_OWNERS);
export const changeRequestTypeEnum = pgEnum("change_request_type", CHANGE_REQUEST_TYPES);
export const changeRequestSourceEnum = pgEnum("change_request_source", CHANGE_REQUEST_SOURCES);
export const changeRequestStatusEnum = pgEnum("change_request_status", CHANGE_REQUEST_STATUSES);
export const documentCategoryEnum = pgEnum("document_category", DOCUMENT_CATEGORIES);
export const checkRunStatusEnum = pgEnum("check_run_status", CHECK_RUN_STATUSES);
export const checkRunTriggerEnum = pgEnum("check_run_trigger", CHECK_RUN_TRIGGERS);
export const clientReviewStatusEnum = pgEnum("client_review_status", CLIENT_REVIEW_STATUSES);
export const visibilityEnum = pgEnum("visibility", VISIBILITIES);
export const actorTypeEnum = pgEnum("actor_type", ACTOR_TYPES);
export const aiDispositionEnum = pgEnum("ai_disposition", AI_DISPOSITIONS);
export const leadTeamSizeEnum = pgEnum("lead_team_size", LEAD_TEAM_SIZES);
export const sessionEndReasonEnum = pgEnum("session_end_reason", SESSION_END_REASONS);
export const activitySourceEnum = pgEnum("activity_source", ACTIVITY_SOURCES);
export const sessionKindEnum = pgEnum("session_kind", SESSION_KINDS);
/** Per-page roles (mirrors PAGE_ROLE_SLOTS in lib/team). */
export const PAGE_SLOTS = ["designer", "developer", "qa", "seo"] as const;
export const pageSlotEnum = pgEnum("page_slot", PAGE_SLOTS);
export type WorkItemType = (typeof WORK_ITEM_TYPES)[number];
