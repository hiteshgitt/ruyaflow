import type { NextRequest } from "next/server";
import { ForbiddenError } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { readReviewScreenshot } from "@/server/services/client-reviews";
import { NotFoundError } from "@/server/services/errors";

/** Streams a client-review screenshot to anyone on its project. Files never get a public URL. */
export async function GET(
  _req: NextRequest,
  { params }: RouteContext<"/api/review-screenshots/[id]">,
) {
  const { id } = await params;
  const { ctx } = await getCtx();
  try {
    const file = await readReviewScreenshot(ctx, id);
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_");
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.bytes.byteLength),
        "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        // Immutable bytes behind a permission check: the browser may keep its own copy.
        "Cache-Control": "private, max-age=3600",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
      },
    });
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError)
      return new Response("Not found", { status: 404 });
    throw e;
  }
}
