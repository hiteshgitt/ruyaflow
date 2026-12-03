import type { NextRequest } from "next/server";
import { z } from "zod";
import { ForbiddenError } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { startFromNotification } from "@/server/services/timers";

const body = z.object({ notificationId: z.string().min(1).max(64) });

/**
 * "Start timer" from a desktop notification. Called by the service worker (which can't use
 * Server Actions) with the session cookie; same-origin only.
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host || new URL(origin).host !== host)
    return Response.json({ ok: false, error: "Bad origin" }, { status: 403 });

  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ ok: false, error: "Bad request" }, { status: 400 });

  const { ctx } = await getCtx();
  try {
    const r = await startFromNotification(ctx, parsed.data.notificationId);
    return Response.json({ ok: true, href: r.href });
  } catch (e) {
    if (e instanceof ValidationError || e instanceof ForbiddenError)
      return Response.json({ ok: false, error: e.message }, { status: 422 });
    if (e instanceof NotFoundError)
      return Response.json({ ok: false, error: "Not found" }, { status: 404 });
    throw e;
  }
}
