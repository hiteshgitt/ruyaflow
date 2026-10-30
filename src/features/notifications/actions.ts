"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import {
  type MyNotifications,
  listMyNotifications,
  markNotificationsRead,
} from "@/server/services/notifications";

export async function loadNotifications(): Promise<ActionResult<MyNotifications>> {
  return run(async () => {
    const { ctx } = await getCtx();
    return listMyNotifications(ctx);
  });
}

const ids = z.array(z.string().min(1).max(64)).max(100).optional();

/** Omit ids to mark everything read. */
export async function markRead(input?: string[]): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await markNotificationsRead(ctx, parse(ids, input));
    return null;
  });
}
