import "server-only";
import { and, eq } from "drizzle-orm";
import { STAGE_LABEL, lowerLabel } from "@/lib/display";
import { type Criterion, evaluateGate, stageIndex, uncoveredCriteria } from "@/lib/gates";
import { STAGE_SLOT, type TimedStage } from "@/lib/time";
import { type Ctx, assertCan } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { page } from "@/server/db/schema";
import type { Stage } from "@/server/db/schema/enums";
import { projectCtx } from "./access";
import { recordAudit } from "./audit";
import { NotFoundError, ValidationError } from "./errors";
import { loadEvidence } from "./evidence";
import { notify } from "./notifications";
import { slotHolders } from "./page-team";
import { closeOpenSessions, stageWorkLabel } from "./timers";

const SLOT_FIELD = {
  designer: "designerId",
  developer: "developerId",
  qa: "qaId",
  owner: "ownerId",
} as const;

function isTimed(s: Stage): s is TimedStage {
  return s in STAGE_SLOT;
}

export type TransitionResult =
  | { ok: true; from: Stage; to: Stage; excepted: Criterion[] }
  | { ok: false; from: Stage; to: Stage; failing: Criterion[] };

/**
 * The only way a page changes stage. Forward moves go one stage at a time and must pass the
 * gate (or have every failing criterion covered by an approved, unexpired exception).
 * Backward moves are rework and need a reason. Page update + audit share one transaction.
 */
export async function transitionPage(
  ctx: Ctx,
  pageId: string,
  to: Stage,
  opts: { reason?: string } = {},
): Promise<TransitionResult> {
  const reason = opts.reason?.trim() || null;

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: page.id,
        projectId: page.projectId,
        stage: page.stage,
        key: page.key,
        name: page.name,
        designerId: page.designerId,
        developerId: page.developerId,
        qaId: page.qaId,
        ownerId: page.ownerId,
      })
      .from(page)
      .where(and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)))
      .for("update");
    if (!current) throw new NotFoundError("Page");

    const scoped = await projectCtx(ctx, current.projectId);
    assertCan(scoped, "page:transition");

    const from = current.stage;
    if (from === to) throw new ValidationError(`Page is already in ${to}`);

    const forward = stageIndex(to) > stageIndex(from);
    let excepted: Criterion[] = [];
    if (forward) {
      if (stageIndex(to) !== stageIndex(from) + 1)
        throw new ValidationError("Stages cannot be skipped");
      const evidence = (await loadEvidence(tx, ctx.organizationId, [pageId])).get(pageId);
      if (!evidence) throw new NotFoundError("Page");
      const failing = evaluateGate(to, evidence);
      const uncovered = uncoveredCriteria(failing, to, evidence.exceptions);
      if (uncovered.length > 0) return { ok: false as const, from, to, failing: uncovered };
      excepted = failing;
    } else if (!reason) {
      throw new ValidationError("A reason is required to move a page back");
    }

    await tx
      .update(page)
      .set({ stage: to })
      .where(and(eq(page.id, pageId), eq(page.organizationId, ctx.organizationId)));
    await recordAudit(tx, scoped, {
      entity: "page",
      entityId: pageId,
      action: forward ? "stage.advance" : "stage.rework",
      projectId: current.projectId,
      pageId,
      before: { stage: from },
      after: { stage: to, exceptedCriteria: excepted.map((c) => c.code) },
      reason,
    });

    // The old stage's work is over: running stage timers on it stop.
    const now = new Date();
    if (isTimed(from)) await closeOpenSessions(tx, ctx, { pageId, stage: from }, "done", now);

    // Tell whoever now carries the page, with a one-click "Start timer".
    const href = `/projects/${current.projectId}?page=${pageId}`;
    const label = `${current.key} ${current.name}`;
    if (isTimed(to)) {
      const slot = STAGE_SLOT[to];
      const holder = current[SLOT_FIELD[slot]];
      // The main holder and anyone added beside them (e.g. a second developer).
      const holders =
        slot === "owner"
          ? [holder]
          : await slotHolders(tx, ctx.organizationId, pageId, slot, holder);
      await notify(tx, ctx, holders, {
        kind: forward ? "page.stage_ready" : "page.sent_back",
        title: forward
          ? `${label} is ready for ${lowerLabel(stageWorkLabel(to))}`
          : `${label} was sent back to ${lowerLabel(STAGE_LABEL[to])}`,
        body: forward
          ? `Start your timer when you begin.${excepted.length ? ` Moved on with ${excepted.length} excepted gate ${excepted.length === 1 ? "check" : "checks"}.` : ""}`
          : `Reason: ${reason ?? "—"}`,
        href,
        startTarget: { kind: "stage", pageId },
      });
    } else {
      await notify(tx, ctx, [current.ownerId], {
        kind: "page.done",
        title: `${label} is done`,
        href,
      });
    }
    return { ok: true as const, from, to, excepted };
  });
}
