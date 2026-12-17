import "server-only";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { type Brief, type EvidenceItem, briefPrompt, validateBrief } from "@/lib/ai-brief";
import { CRITERIA, evaluateGate, nextStage } from "@/lib/gates";
import { CHECK_DEFS, type CheckCode } from "@/lib/site-checks";
import { STAGE_LABEL } from "@/lib/display";
import { type BriefGenerator, aiConfigured, generateBriefWithClaude } from "@/server/ai/claude";
import { type Ctx, ForbiddenError, isInternal } from "@/server/auth/permissions";
import { db } from "@/server/db";
import {
  aiRecommendation,
  approval,
  blocker,
  changeRequest,
  changeRequestPage,
  checkResult,
  checkRun,
  checklistItem,
  clientReview,
  comment,
  defect,
  page,
  projectMember,
  user,
  workItem,
} from "@/server/db/schema";
import type { AI_DISPOSITIONS } from "@/server/db/schema/enums";

type AiDisposition = (typeof AI_DISPOSITIONS)[number];
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { listPageDocuments } from "./documents";
import { NotFoundError, ValidationError } from "./errors";
import { loadEvidence } from "./evidence";

const KIND = "page_brief";
/** One brief per page per minute: protects the AI bill from double clicks. */
const COOLDOWN_MS = 60_000;
const MAX_COMMENT = 400;

const short = (s: string | null | undefined, n = MAX_COMMENT) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const day = (d: Date) => d.toISOString().slice(0, 10);

async function internalPage(ctx: Ctx, pageId: string) {
  const pg = await db.query.page.findFirst({
    columns: { id: true, projectId: true, key: true, name: true, stage: true, dueDate: true },
    where: and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)),
  });
  if (!pg) throw new NotFoundError("Page");
  const scoped = await projectCtx(ctx, pg.projectId);
  if (!isInternal(scoped))
    throw new ForbiddenError("comment:internal", "AI briefs are for the internal team");
  return { pg, scoped };
}

/**
 * Everything recorded about a page, as citable lines. IDs are the ones people already use
 * (BUG-012, CR-003) or short stable codes (gate:qa_signed_off, auto:img_alt).
 */
export async function collectPageEvidence(ctx: Ctx, pageId: string): Promise<EvidenceItem[]> {
  const { pg } = await internalPage(ctx, pageId);
  const org = ctx.organizationId;
  const evidenceMap = await loadEvidence(db, org, [pageId]);
  const e = evidenceMap.get(pageId);
  if (!e) throw new NotFoundError("Page");

  const [bugs, checks, blockers, approvals, tasks, runs, reviews, clientComments, crs, docs] =
    await Promise.all([
      db
        .select({
          key: defect.key,
          title: defect.title,
          severity: defect.severity,
          status: defect.status,
          section: defect.section,
        })
        .from(defect)
        .where(
          and(
            eq(defect.organizationId, org),
            eq(defect.pageId, pageId),
            ne(defect.status, "closed"),
          ),
        )
        .limit(40),
      db
        .select({
          id: checklistItem.id,
          kind: checklistItem.kind,
          label: checklistItem.label,
          mandatory: checklistItem.mandatory,
          status: checklistItem.status,
          note: checklistItem.note,
        })
        .from(checklistItem)
        .where(and(eq(checklistItem.organizationId, org), eq(checklistItem.pageId, pageId))),
      db
        .select({ reason: blocker.reason, mandatory: blocker.mandatory })
        .from(blocker)
        .where(
          and(
            eq(blocker.organizationId, org),
            eq(blocker.pageId, pageId),
            isNull(blocker.resolvedAt),
          ),
        ),
      db
        .select({
          scope: approval.scope,
          decision: approval.decision,
          artifactVersionId: approval.artifactVersionId,
          invalidatedAt: approval.invalidatedAt,
          createdAt: approval.createdAt,
        })
        .from(approval)
        .where(and(eq(approval.organizationId, org), eq(approval.pageId, pageId)))
        .orderBy(desc(approval.createdAt)),
      db
        .select({ title: workItem.title, done: workItem.done, excluded: workItem.excluded })
        .from(workItem)
        .where(and(eq(workItem.organizationId, org), eq(workItem.pageId, pageId))),
      db
        .select({ id: checkRun.id, status: checkRun.status, finishedAt: checkRun.finishedAt })
        .from(checkRun)
        .where(
          and(
            eq(checkRun.organizationId, org),
            eq(checkRun.pageId, pageId),
            eq(checkRun.status, "completed"),
          ),
        )
        .orderBy(desc(checkRun.createdAt))
        .limit(1),
      db
        .select({
          status: clientReview.status,
          buildVersion: clientReview.buildVersion,
          createdAt: clientReview.createdAt,
        })
        .from(clientReview)
        .where(and(eq(clientReview.organizationId, org), eq(clientReview.pageId, pageId)))
        .orderBy(desc(clientReview.createdAt))
        .limit(1),
      db
        .select({ body: comment.body, createdAt: comment.createdAt, role: projectMember.role })
        .from(comment)
        .leftJoin(
          projectMember,
          and(
            eq(projectMember.organizationId, org),
            eq(projectMember.projectId, pg.projectId),
            eq(projectMember.userId, comment.authorId),
          ),
        )
        .where(
          and(
            eq(comment.organizationId, org),
            eq(comment.pageId, pageId),
            eq(comment.visibility, "client"),
          ),
        )
        .orderBy(desc(comment.createdAt))
        .limit(8),
      db
        .select({
          key: changeRequest.key,
          title: changeRequest.title,
          status: changeRequest.status,
        })
        .from(changeRequestPage)
        .innerJoin(changeRequest, eq(changeRequest.id, changeRequestPage.changeRequestId))
        .where(
          and(
            eq(changeRequestPage.organizationId, org),
            eq(changeRequestPage.pageId, pageId),
            inArray(changeRequest.status, ["open", "authorized"]),
          ),
        ),
      listPageDocuments(ctx, pageId),
    ]);

  const items: EvidenceItem[] = [];
  const add = (id: string, kind: EvidenceItem["kind"], text: string) =>
    items.push({ id, kind, text });

  add(
    "page",
    "page",
    `Stage ${STAGE_LABEL[pg.stage]}. Due ${pg.dueDate ?? "not set"}. Today is ${day(new Date())}. Figma link ${e.designUrl ? "added" : "missing"}. Staging link ${e.buildUrl ? "added" : "missing"}. SEO ${e.seoOwner.replace(/_/g, " ")}.`,
  );

  const to = nextStage(pg.stage);
  if (to) {
    const failing = evaluateGate(to, e);
    if (failing.length === 0)
      add("gate", "gate", `Gate into ${STAGE_LABEL[to]}: all criteria currently met.`);
    for (const c of failing)
      add(
        `gate:${c.code}`,
        "gate",
        `Gate into ${STAGE_LABEL[to]} not met: ${c.label}${c.detail ? ` (${c.detail})` : ""}.`,
      );
  }

  for (const b of bugs)
    add(
      b.key,
      "bug",
      `Bug, ${b.severity}, status ${b.status.replace(/_/g, " ")}: ${short(b.title, 200)}${b.section ? ` (section: ${short(b.section, 60)})` : ""}.`,
    );

  checks.forEach((c, i) => {
    if (c.kind !== "qa" && c.kind !== "seo") return;
    add(
      `${c.kind}-check:${i + 1}`,
      "check",
      `${c.kind.toUpperCase()} check "${short(c.label, 120)}"${c.mandatory ? " (mandatory)" : " (optional)"}: ${c.status}${c.note ? ` — note: ${short(c.note, 200)}` : ""}.`,
    );
  });

  blockers.forEach((b, i) =>
    add(
      `blocker:${i + 1}`,
      "blocker",
      `Open ${b.mandatory ? "mandatory" : "non-mandatory"} blocker: ${short(b.reason, 200)}.`,
    ),
  );

  const current: Record<string, string | null> = {
    design: e.designVersionId,
    qa: e.buildVersionId,
    internal: e.buildVersionId,
    seo: e.buildVersionId,
    client: e.buildVersionId,
    release: e.buildVersionId,
  };
  const seen = new Set<string>();
  for (const a of approvals) {
    if (seen.has(a.scope)) continue;
    seen.add(a.scope);
    const onCurrent = a.artifactVersionId === current[a.scope];
    const state = a.invalidatedAt
      ? "invalidated by a newer version"
      : onCurrent
        ? "on the current version"
        : "on an older version";
    add(
      `approval:${a.scope}`,
      "approval",
      `Latest ${a.scope} sign-off: ${a.decision.replace(/_/g, " ")} on ${day(a.createdAt)}, ${state}.`,
    );
  }

  const openTasks = tasks.filter((t) => !t.done && !t.excluded);
  if (tasks.length > 0)
    add(
      "tasks",
      "task",
      `Tasks: ${tasks.filter((t) => t.done).length} done of ${tasks.filter((t) => !t.excluded).length}${
        openTasks.length
          ? `; open: ${openTasks
              .slice(0, 8)
              .map((t) => short(t.title, 80))
              .join("; ")}`
          : ""
      }.`,
    );

  const run = runs[0];
  if (run) {
    const results = await db
      .select({ code: checkResult.code, status: checkResult.status, summary: checkResult.summary })
      .from(checkResult)
      .where(and(eq(checkResult.organizationId, org), eq(checkResult.runId, run.id)));
    const passed = results.filter((r) => r.status === "passed").length;
    add(
      "auto",
      "auto",
      `Latest automated checks on staging${run.finishedAt ? ` (${day(run.finishedAt)})` : ""}: ${passed} of ${results.length} passed.`,
    );
    for (const r of results) {
      if (r.status === "passed") continue;
      const label = CHECK_DEFS[r.code as CheckCode]?.label ?? r.code;
      add(
        `auto:${r.code}`,
        "auto",
        `Automated check "${label}": ${r.status}${r.summary ? ` — ${short(r.summary, 200)}` : ""}.`,
      );
    }
  }

  const review = reviews[0];
  if (review)
    add(
      "client-review",
      "client",
      `Client review of build v${review.buildVersion}, shared ${day(review.createdAt)}: ${review.status.replace(/_/g, " ")}.`,
    );
  [...clientComments]
    .reverse()
    .forEach((c, i) =>
      add(
        `client-comment:${i + 1}`,
        "client",
        `${c.role === "client_reviewer" ? "Client" : "Team"} comment on ${day(c.createdAt)}: "${short(c.body)}"`,
      ),
    );

  for (const cr of crs)
    add(
      cr.key,
      "change",
      `Change request ${cr.status === "open" ? "awaiting a decision" : "authorized, not finished"}: ${short(cr.title, 200)}.`,
    );

  const docs2 = [...docs.linked, ...docs.projectWide];
  docs2.forEach((d, i) =>
    add(
      `doc:${i + 1}`,
      "document",
      `Document available (contents not read): "${short(d.fileName, 120)}", ${d.category.replace(/_/g, " ")}${"note" in d && d.note ? `, look at ${short(d.note as string, 120)}` : ""}.`,
    ),
  );

  for (const x of e.exceptions)
    add(
      `exception:${x.gate}`,
      "exception",
      `Gate exception into ${STAGE_LABEL[x.gate]}: ${x.status}, covers ${x.scope.map((s) => CRITERIA[s as keyof typeof CRITERIA] ?? s).join(", ")}${x.expiresAt ? `, expires ${day(x.expiresAt)}` : ""}.`,
    );

  return items;
}

export type StoredBrief = {
  id: string;
  brief: Brief;
  /** The cited evidence as it read when the brief was written. */
  evidence: EvidenceItem[];
  model: string;
  disposition: AiDisposition;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
};

function parseStored(
  r: typeof aiRecommendation.$inferSelect,
  decidedBy: string | null,
): StoredBrief | null {
  try {
    const out = JSON.parse(r.output) as { brief: Brief; evidence: EvidenceItem[] };
    return {
      id: r.id,
      brief: out.brief,
      evidence: out.evidence,
      model: r.model,
      disposition: r.disposition,
      decidedBy,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
    };
  } catch {
    return null;
  }
}

/** The page's latest brief and whether a new one can be asked for. Internal team only. */
export async function getPageBrief(ctx: Ctx, pageId: string) {
  await internalPage(ctx, pageId);
  const [row] = await db
    .select({ r: aiRecommendation, decidedBy: user.name })
    .from(aiRecommendation)
    .leftJoin(user, eq(user.id, aiRecommendation.decidedById))
    .where(
      and(
        eq(aiRecommendation.organizationId, ctx.organizationId),
        eq(aiRecommendation.pageId, pageId),
        eq(aiRecommendation.kind, KIND),
      ),
    )
    .orderBy(desc(aiRecommendation.createdAt))
    .limit(1);
  return {
    available: aiConfigured(),
    latest: row ? parseStored(row.r, row.decidedBy) : null,
  };
}
export type PageBrief = Awaited<ReturnType<typeof getPageBrief>>;

/**
 * Ask Claude for a readiness brief. The answer is checked against the evidence pack, stored as an
 * AI recommendation (pending until someone marks it useful or not) and audited as an AI action.
 */
export async function generatePageBrief(
  ctx: Ctx,
  pageId: string,
  generate: BriefGenerator = generateBriefWithClaude,
  now = new Date(),
): Promise<StoredBrief> {
  const { pg, scoped } = await internalPage(ctx, pageId);
  const [recent] = await db
    .select({ createdAt: aiRecommendation.createdAt })
    .from(aiRecommendation)
    .where(
      and(
        eq(aiRecommendation.organizationId, ctx.organizationId),
        eq(aiRecommendation.pageId, pageId),
        eq(aiRecommendation.kind, KIND),
      ),
    )
    .orderBy(desc(aiRecommendation.createdAt))
    .limit(1);
  if (recent && now.getTime() - recent.createdAt.getTime() < COOLDOWN_MS)
    throw new ValidationError("A brief was just written for this page — wait a minute");

  const items = await collectPageEvidence(ctx, pageId);
  const { raw, model } = await generate(
    briefPrompt({ key: pg.key, name: pg.name, stage: STAGE_LABEL[pg.stage] }, items),
  );
  const brief = validateBrief(raw, new Set(items.map((i) => i.id)));
  const cited = new Set([...brief.risks, ...brief.nextActions].flatMap((p) => p.evidence));
  const evidence = items.filter((i) => cited.has(i.id));

  const row = await db.transaction(async (tx) => {
    const [rec] = await tx
      .insert(aiRecommendation)
      .values({
        organizationId: ctx.organizationId,
        pageId,
        kind: KIND,
        output: JSON.stringify({ brief, evidence }),
        evidenceRefs: [...cited],
        model,
      })
      .returning();
    if (!rec) throw new Error("insert failed");
    await recordAudit(
      tx,
      { organizationId: ctx.organizationId, userId: null },
      {
        entity: "ai_recommendation",
        entityId: rec.id,
        action: "ai.page_brief.create",
        projectId: pg.projectId,
        pageId,
        actorType: "ai",
        after: {
          model,
          requestedById: scoped.userId,
          risks: brief.risks.length,
          nextActions: brief.nextActions.length,
          droppedUncited: brief.droppedUncited,
          evidenceRefs: [...cited],
        },
      },
    );
    return rec;
  });
  const stored = parseStored(row, null);
  if (!stored) throw new Error("stored brief unreadable");
  return stored;
}

/** A person marks a brief useful or not. Changes nothing else; audited. */
export async function decidePageBrief(
  ctx: Ctx,
  briefId: string,
  disposition: Exclude<AiDisposition, "pending">,
) {
  const rec = await db.query.aiRecommendation.findFirst({
    where: and(
      eq(aiRecommendation.id, briefId),
      eq(aiRecommendation.organizationId, ctx.organizationId),
      eq(aiRecommendation.kind, KIND),
    ),
  });
  if (!rec?.pageId) throw new NotFoundError("Brief");
  const { pg, scoped } = await internalPage(ctx, rec.pageId);
  await db.transaction(async (tx) => {
    await tx
      .update(aiRecommendation)
      .set({ disposition, decidedById: ctx.userId, decidedAt: new Date() })
      .where(eq(aiRecommendation.id, rec.id));
    await recordAudit(tx, scoped, {
      entity: "ai_recommendation",
      entityId: rec.id,
      action: "ai.page_brief.decide",
      projectId: pg.projectId,
      pageId: pg.id,
      before: { disposition: rec.disposition },
      after: { disposition },
    });
  });
}
