import "server-only";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Ctx } from "@/server/auth/permissions";
import { type Tx, db } from "@/server/db";
import { type TimerTargetJson, notification, workItemSession } from "@/server/db/schema";
import { queueEmail, queuePush } from "@/server/jobs/boss";

export type NotifyInput = {
  kind: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Work this notice hands over: the bell and the desktop alert offer "Start timer". */
  startTarget?: TimerTargetJson | null;
};

/**
 * Queue in-app notifications inside the caller's transaction, so a notice only exists if the
 * change it describes was committed. The actor never notifies themselves.
 */
/**
 * Notices that hand work to someone are also emailed: assignments, and anything the person can
 * start a timer from (stage ready / sent back, bug fixed / reopened), reports published to
 * clients, and budget alerts. Status chatter stays in-app.
 */
export function emailWorthy(n: Pick<NotifyInput, "kind" | "startTarget">) {
  return (
    !!n.startTarget ||
    n.kind.endsWith(".assigned") ||
    n.kind.endsWith(".published") ||
    n.kind === "budget.alert"
  );
}

export async function notify(
  tx: Tx,
  ctx: Pick<Ctx, "organizationId" | "userId">,
  recipients: (string | null | undefined)[],
  n: NotifyInput,
) {
  const ids = [...new Set(recipients.filter((r): r is string => !!r && r !== ctx.userId))];
  if (ids.length === 0) return;
  const rows = await tx
    .insert(notification)
    .values(
      ids.map((userId) => ({
        organizationId: ctx.organizationId,
        userId,
        kind: n.kind,
        title: n.title,
        body: n.body ?? null,
        href: n.href ?? null,
        startTarget: n.startTarget ?? null,
      })),
    )
    .returning({ id: notification.id });
  // Desktop push goes out after commit; the job skips notices whose transaction rolled back.
  await queuePush(rows.map((r) => r.id));
  if (emailWorthy(n)) await queueEmail(rows.map((r) => r.id));
}

const mine = (ctx: Ctx) =>
  and(eq(notification.organizationId, ctx.organizationId), eq(notification.userId, ctx.userId));

export async function listMyNotifications(ctx: Ctx, limit = 30) {
  const [rows, [unread]] = await Promise.all([
    db
      .select({
        id: notification.id,
        kind: notification.kind,
        title: notification.title,
        body: notification.body,
        href: notification.href,
        startTarget: notification.startTarget,
        readAt: notification.readAt,
        createdAt: notification.createdAt,
      })
      .from(notification)
      .where(mine(ctx))
      .orderBy(desc(notification.createdAt))
      .limit(limit),
    db
      .select({ n: count() })
      .from(notification)
      .where(and(mine(ctx), isNull(notification.readAt))),
  ]);
  // Which "Start timer" notices point at a timer the caller already has running, so the bell
  // offers Pause instead of a second start.
  const open = rows.some((r) => r.startTarget)
    ? await db
        .select({
          kind: workItemSession.kind,
          workItemId: workItemSession.workItemId,
          defectId: workItemSession.defectId,
          pageId: workItemSession.pageId,
        })
        .from(workItemSession)
        .where(
          and(
            eq(workItemSession.organizationId, ctx.organizationId),
            eq(workItemSession.userId, ctx.userId),
            isNull(workItemSession.endedAt),
          ),
        )
    : [];
  const isRunning = (t: TimerTargetJson | null) =>
    !!t &&
    open.some((o) =>
      t.kind === "task"
        ? o.workItemId === t.workItemId
        : t.kind === "bug"
          ? o.defectId === t.defectId
          : o.kind === "stage" && o.pageId === t.pageId,
    );
  return {
    rows: rows.map((r) => ({ ...r, running: isRunning(r.startTarget) })),
    unread: unread?.n ?? 0,
  };
}

export type MyNotifications = Awaited<ReturnType<typeof listMyNotifications>>;

/** Marks the given notices (or all, when ids is omitted) read — only the caller's own. */
export async function markNotificationsRead(ctx: Ctx, ids?: string[]) {
  const where = ids ? and(mine(ctx), inArray(notification.id, ids)) : mine(ctx);
  await db
    .update(notification)
    .set({ readAt: new Date() })
    .where(and(where, isNull(notification.readAt)));
}
