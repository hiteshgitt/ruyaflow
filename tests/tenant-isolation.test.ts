import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  artifact,
  checklistItem,
  comment,
  defectAttachment,
  member,
  notification,
  projectMember,
  workItem,
} from "@/server/db/schema";
import { recordApproval, recordArtifactVersion } from "@/server/services/approvals";
import {
  addPageAssignee,
  assignPageRole,
  removePageAssignee,
  setProjectLead,
} from "@/server/services/assignments";
import {
  addDocumentVersion,
  addProjectDocuments,
  changeRequestDocuments,
  deleteProjectDocument,
  listDocumentLinks,
  listPageDocuments,
  listProjectDocuments,
  readProjectDocument,
  setDocumentLinks,
  updateProjectDocument,
} from "@/server/services/documents";
import {
  createChangeRequest,
  decideChangeRequest,
  listChangeRequests,
} from "@/server/services/change-requests";
import { executeCheckRun, listCheckRuns, requestCheckRun } from "@/server/services/site-checks";
import {
  addDefectAttachments,
  assignDefect,
  getBugReportData,
  getDefectHistory,
  listDefects,
  readDefectAttachment,
  reportDefect,
  updateDefectStatus,
} from "@/server/services/defects";
import { setProjectSeoOwner, updateChecklistItem } from "@/server/services/checklists";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { decideException, requestException } from "@/server/services/exceptions";
import { transitionPage } from "@/server/services/gates";
import { setPageLink } from "@/server/services/links";
import { listMyNotifications, markNotificationsRead } from "@/server/services/notifications";
import {
  getPageDetail,
  getProject,
  listPages,
  listProjectSummaries,
  listProjects,
} from "@/server/services/pages";
import { clearKickoff, getKickoff, recordKickoff } from "@/server/services/projects";
import { setTeamLead } from "@/server/services/team";
import { getPageTime, getProjectTime } from "@/server/services/time";
import {
  hasPushSubscription,
  removePushSubscription,
  savePushSubscription,
} from "@/server/services/push";
import {
  addMissedTime,
  listMyWork,
  startFromNotification,
  startTimer,
} from "@/server/services/timers";
import {
  addWorkItem,
  getMyRunningTask,
  pauseWorkItem,
  removeWorkItem,
  setWorkItemEstimate,
  setWorkItemState,
  startWorkItem,
} from "@/server/services/work-items";
import {
  addReviewComment,
  addReviewScreenshot,
  readReviewScreenshot,
  shareForClientReview,
} from "@/server/services/client-reviews";
import {
  getStatusReport,
  listMyStatusReports,
  listStatusReports,
  previewStatusReport,
  publishStatusReport,
} from "@/server/services/status-reports";
import { weekStartOf } from "@/lib/status-report";
import { getProjectBudget, setProjectBudget } from "@/server/services/budgets";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

/**
 * Every service must treat another org's ids as nonexistent. Each new tenant table or
 * service entry point gets a case here.
 */
let a: Ctx;
let b: Ctx;
let bProjectId: string;
let bPageId: string;
let bArtifactId: string;

beforeAll(async () => {
  const orgA = await makeOrg("alpha");
  const orgB = await makeOrg("beta");
  a = await makeUser(orgA, "org_admin");
  b = await makeUser(orgB, "org_admin");
  await makePage(orgA, (await makeProject(orgA)).id);

  const p = await makeProject(orgB);
  bProjectId = p.id;
  const pg = await makePage(orgB, p.id, { stage: "internal_review" });
  bPageId = pg.id;
  const [art] = await db
    .insert(artifact)
    .values({ organizationId: orgB, pageId: pg.id, kind: "build", title: "Build" })
    .returning();
  if (!art) throw new Error("artifact insert failed");
  bArtifactId = art.id;
  await db
    .insert(comment)
    .values({ organizationId: orgB, pageId: pg.id, authorId: b.userId, body: "secret" });
});

describe("tenant isolation", () => {
  it("lists only the caller's projects", async () => {
    const ids = (await listProjects(a)).map((p) => p.id);
    expect(ids).not.toContain(bProjectId);
    const summaries = await listProjectSummaries(a);
    expect(summaries.map((p) => p.id)).not.toContain(bProjectId);
    // Org A's counts never include org B's pages or bugs.
    expect(summaries.reduce((n, p) => n + p.pageCount, 0)).toBe(1);
  });

  it("hides another org's project and pages", async () => {
    await expect(getProject(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listPages(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPageDetail(a, bPageId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot transition another org's page", async () => {
    await expect(transitionPage(a, bPageId, "done")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot request exceptions on another org's page", async () => {
    await expect(
      requestException(a, bPageId, {
        gate: "done",
        scope: ["internal_approved"],
        reason: "x",
        condition: "y",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot decide another org's exception", async () => {
    const requester = await makeUser(b.organizationId, "developer");
    await makeProjectMember(requester, bProjectId);
    const ex = await requestException(requester, bPageId, {
      gate: "done",
      scope: ["internal_approved"],
      reason: "Client away",
      condition: "Approve on return",
    });
    await expect(decideException(a, ex.id, "approved")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot version another org's artifact or approve its page", async () => {
    await expect(recordArtifactVersion(a, bArtifactId, { label: "v1" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      recordApproval(a, bPageId, { scope: "internal", decision: "approved" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot set links or file, move, assign or list bugs in another org", async () => {
    await expect(
      setPageLink(a, bPageId, "build", "https://staging.example.com"),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      reportDefect(a, bPageId, { title: "x", severity: "minor" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    const bug = await reportDefect(b, bPageId, { title: "Their bug", severity: "minor" });
    await expect(updateDefectStatus(a, bug.id, "in_progress")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(assignDefect(a, bug.id, a.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listDefects(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot attach, read attachments, see history or report on another org's bugs", async () => {
    const bug = await reportDefect(b, bPageId, {
      title: "Bug with a screenshot",
      severity: "minor",
    });
    const [file] = await db
      .insert(defectAttachment)
      .values({
        organizationId: b.organizationId,
        defectId: bug.id,
        fileName: "shot.png",
        contentType: "image/png",
        size: 1,
        storagePath: "nowhere/shot.png",
        uploadedById: b.userId,
      })
      .returning();
    if (!file) throw new Error("attachment insert failed");
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "x.png", {
      type: "image/png",
    });
    await expect(addDefectAttachments(a, bug.id, [png])).rejects.toBeInstanceOf(NotFoundError);
    await expect(readDefectAttachment(a, file.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getDefectHistory(a, bug.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getBugReportData(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("shows and marks only notifications from the caller's own org", async () => {
    // Same user id, wrong org: the org filter alone must hide it.
    const [n] = await db
      .insert(notification)
      .values({
        organizationId: b.organizationId,
        userId: a.userId,
        kind: "defect.assigned",
        title: "Not yours",
      })
      .returning();
    if (!n) throw new Error("notification insert failed");
    const mine = await listMyNotifications(a);
    expect(mine.rows.map((r) => r.id)).not.toContain(n.id);
    await markNotificationsRead(a, [n.id]);
    const after = await db.query.notification.findFirst({ where: (t, { eq }) => eq(t.id, n.id) });
    expect(after?.readAt).toBeNull();
  });

  it("cannot mark another org's checks or change its SEO scope", async () => {
    const [item] = await db
      .insert(checklistItem)
      .values({
        organizationId: b.organizationId,
        pageId: bPageId,
        kind: "qa",
        label: "Performance",
        mandatory: true,
      })
      .returning();
    if (!item) throw new Error("checklist insert failed");
    await expect(updateChecklistItem(a, item.id, { status: "passed" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(setProjectSeoOwner(a, bProjectId, "our_team")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const after = await db.query.checklistItem.findFirst({
      where: (t, { eq }) => eq(t.id, item.id),
    });
    expect(after?.status).toBe("unrun");
  });

  it("cannot staff, assign or read documents in another org's project", async () => {
    const [pm] = await db
      .insert(projectMember)
      .values({
        organizationId: b.organizationId,
        projectId: bProjectId,
        userId: b.userId,
        role: "developer",
      })
      .returning();
    if (!pm) throw new Error("project member insert failed");
    await expect(setProjectLead(a, pm.id, true)).rejects.toBeInstanceOf(NotFoundError);
    await expect(assignPageRole(a, bPageId, "developer", null)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "plan.pdf", {
      type: "application/pdf",
    });
    const meta = { category: "prd" } as const;
    await expect(addProjectDocuments(a, bProjectId, [file], meta)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(listProjectDocuments(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    const [doc] = await addProjectDocuments(b, bProjectId, [file], meta);
    if (!doc) throw new Error("document upload failed");
    await expect(readProjectDocument(a, doc.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(addDocumentVersion(a, doc.id, file)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateProjectDocument(a, doc.id, { category: "other" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteProjectDocument(a, doc.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await readProjectDocument(b, doc.id)).toMatchObject({ fileName: "plan.pdf" });
    const after = await db.query.projectMember.findFirst({ where: (t, { eq }) => eq(t.id, pm.id) });
    expect(after?.isLead).toBe(false);
  });

  it("cannot name another org's member as team lead", async () => {
    const bDev = await makeUser(b.organizationId, "developer");
    const row = await db.query.member.findFirst({ where: eq(member.userId, bDev.userId) });
    await expect(setTeamLead(a, row?.id ?? "", true)).rejects.toBeInstanceOf(NotFoundError);
    const after = await db.query.member.findFirst({ where: eq(member.userId, bDev.userId) });
    expect(after?.isLead).toBe(false);
  });

  it("cannot add, tick, estimate, start or pause another org's development tasks", async () => {
    await expect(addWorkItem(a, bPageId, { title: "x", type: "frontend" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const w = await addWorkItem(b, bPageId, { title: "Hero", type: "frontend" });
    await expect(setWorkItemState(a, w.id, "done")).rejects.toBeInstanceOf(NotFoundError);
    await expect(removeWorkItem(a, w.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setWorkItemEstimate(a, w.id, 30)).rejects.toBeInstanceOf(NotFoundError);
    await expect(startWorkItem(a, w.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(pauseWorkItem(a, w.id)).rejects.toBeInstanceOf(NotFoundError);
    const after = await db.query.workItem.findFirst({ where: eq(workItem.id, w.id) });
    expect(after?.done).toBe(false);
    expect(after?.startedAt).toBeNull();
    expect(after?.estimateMinutes).toBeNull();
    // Org A must not see org B's running task via the sticky-timer query.
    expect(await getMyRunningTask(a)).toBeNull();
  });

  it("cannot read time on another org's pages or project", async () => {
    await expect(getPageTime(a, bPageId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getProjectTime(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("cannot read, record or withdraw another org's kickoff", async () => {
    await expect(getKickoff(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(recordKickoff(a, bProjectId, "x")).rejects.toBeInstanceOf(NotFoundError);
    await expect(clearKickoff(a, bProjectId, "x")).rejects.toBeInstanceOf(NotFoundError);
    expect((await getKickoff(b, bProjectId)).approvedAt).toBeNull();
  });

  it("still works for the owning org", async () => {
    const detail = await getPageDetail(b, bPageId);
    expect(detail.page.id).toBe(bPageId);
  });
});

async function makeProjectMember(ctx: Ctx, projectId: string) {
  await db.insert(projectMember).values({
    organizationId: ctx.organizationId,
    projectId,
    userId: ctx.userId,
    role: ctx.role,
  });
}

describe("tenant isolation: work timers and desktop push", () => {
  it("can't time, add missed time, or start from notices in another org", async () => {
    const p = await makeProject(b.organizationId);
    const pg = await makePage(b.organizationId, p.id, {
      stage: "development",
      developerId: b.userId,
    });
    await expect(startTimer(a, { kind: "stage", pageId: pg.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      addMissedTime(
        a,
        { kind: "stage", pageId: pg.id },
        {
          startedAt: new Date(Date.now() - 3_600_000),
          endedAt: new Date(Date.now() - 1_800_000),
          reason: "x",
        },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    const [n] = await db
      .insert(notification)
      .values({
        organizationId: b.organizationId,
        userId: b.userId,
        kind: "page.assigned",
        title: "t",
        startTarget: { kind: "stage", pageId: pg.id },
      })
      .returning();
    await expect(startFromNotification(a, n?.id ?? "")).rejects.toBeInstanceOf(NotFoundError);
    expect((await listMyWork(a)).some((w) => w.pageId === pg.id)).toBe(false);
  });

  it("can't add or remove extra people on another org's page", async () => {
    await expect(addPageAssignee(a, bPageId, "developer", a.userId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(removePageAssignee(a, bPageId, "developer", b.userId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("push subscriptions are per org and user", async () => {
    const endpoint = `https://push.example/${b.userId}/iso`;
    await savePushSubscription(b, { endpoint, keys: { p256dh: "p", auth: "x" } });
    expect(await hasPushSubscription(a)).toBe(false);
    await removePushSubscription(a, endpoint);
    expect(await hasPushSubscription(b)).toBe(true);
  });

  it("can't run, read or execute automated checks for another org's page", async () => {
    await setPageLink(b, bPageId, "build", "https://staging.example.com/");
    await expect(requestCheckRun(a, bPageId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listCheckRuns(a, bPageId)).rejects.toBeInstanceOf(NotFoundError);
    const run = await db.query.checkRun.findFirst({
      where: (t, { eq }) => eq(t.pageId, bPageId),
    });
    if (!run) throw new Error("no run queued");
    // A job carrying the wrong org never claims the run.
    expect(await executeCheckRun(a.organizationId, run.id)).toBe(false);
    const after = await db.query.checkRun.findFirst({ where: (t, { eq }) => eq(t.id, run.id) });
    expect(after?.status).toBe("queued");
  });

  it("can't log, read or decide change requests in another org's project", async () => {
    const input = {
      title: "Extra section",
      type: "development" as const,
      source: "client" as const,
      pageIds: [bPageId],
    };
    await expect(createChangeRequest(a, bProjectId, input)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listChangeRequests(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    const cr = await createChangeRequest(b, bProjectId, input, {
      estimateMinutes: 60,
      billable: true,
    });
    await expect(decideChangeRequest(a, cr.id, "authorized")).rejects.toBeInstanceOf(NotFoundError);
    // Pages from another org can't be attached to your own request either.
    const own = await makeProject(a.organizationId);
    await expect(createChangeRequest(a, own.id, input)).rejects.toBeInstanceOf(ValidationError);
  });

  it("can't link, list or read document links in another org", async () => {
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], "brief.pdf", {
      type: "application/pdf",
    });
    const [doc] = await addProjectDocuments(b, bProjectId, [pdf], { category: "content" });
    if (!doc) throw new Error("upload failed");
    await setDocumentLinks(b, doc.id, { pages: [{ pageId: bPageId }], changeRequestIds: [] });
    await expect(
      setDocumentLinks(a, doc.id, { pages: [], changeRequestIds: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(listPageDocuments(a, bPageId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listDocumentLinks(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(changeRequestDocuments(a, bProjectId)).rejects.toBeInstanceOf(NotFoundError);
    // Your own document can't be linked to another org's page.
    const own = await makeProject(a.organizationId);
    const [mine] = await addProjectDocuments(a, own.id, [pdf], { category: "content" });
    if (!mine) throw new Error("upload failed");
    await expect(
      setDocumentLinks(a, mine.id, { pages: [{ pageId: bPageId }], changeRequestIds: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("tenant isolation: status reports and review screenshots", () => {
  it("can't preview, publish, list or read another org's reports or screenshots", async () => {
    const orgA = await makeOrg("iso-shots-a");
    const orgB = await makeOrg("iso-shots-b");
    const outsider = await makeUser(orgA, "org_admin");
    const owner = await makeUser(orgB, "org_admin");
    const p = await makeProject(orgB);
    const pg = await makePage(orgB, p.id, { stage: "internal_review" });
    await setPageLink(owner, pg.id, "build", "https://staging.example.com/iso");
    const bClient = await makeUser(orgB, "client_reviewer");
    await db.insert(projectMember).values({
      organizationId: orgB,
      projectId: p.id,
      userId: bClient.userId,
      role: "client_reviewer",
    });
    const review = await shareForClientReview(owner, pg.id);
    const shot = await addReviewScreenshot(
      owner,
      review.id,
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "s.png"),
    );
    const week = weekStartOf(new Date());
    const report = await publishStatusReport(owner, p.id, week, null);

    await expect(readReviewScreenshot(outsider, shot.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      addReviewScreenshot(
        outsider,
        review.id,
        new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "x.png"),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      addReviewComment(outsider, review.id, {
        body: "x",
        pin: { screenshotId: shot.id, x: 0.5, y: 0.5 },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(previewStatusReport(outsider, p.id, week)).rejects.toBeInstanceOf(NotFoundError);
    await expect(publishStatusReport(outsider, p.id, week, null)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(listStatusReports(outsider, p.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getStatusReport(outsider, report.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listMyStatusReports(outsider)).toEqual([]);
  });
});

describe("tenant isolation: project budgets", () => {
  it("can't read or set another org's budget", async () => {
    const orgA = await makeOrg("iso-budget-a");
    const orgB = await makeOrg("iso-budget-b");
    const outsider = await makeUser(orgA, "org_admin");
    const owner = await makeUser(orgB, "org_admin");
    const p = await makeProject(orgB);
    await setProjectBudget(owner, p.id, { kind: "retainer", hours: 20, alertPercent: 80 });
    await expect(getProjectBudget(outsider, p.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setProjectBudget(outsider, p.id, null)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getProjectBudget(owner, p.id)).summary.budget?.minutes).toBe(1200);
  });
});
