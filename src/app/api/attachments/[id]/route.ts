import type { NextRequest } from "next/server";
import { ForbiddenError } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { readDefectAttachment } from "@/server/services/defects";
import { NotFoundError } from "@/server/services/errors";

/** Streams a bug attachment to the internal team. Files never get a public URL. */
export async function GET(_req: NextRequest, { params }: RouteContext<"/api/attachments/[id]">) {
  const { id } = await params;
  const { ctx } = await getCtx();
  try {
    const file = await readDefectAttachment(ctx, id);
    // ASCII fallback + RFC 5987 name; the stored name is already stripped of quotes and control chars.
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_");
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.bytes.byteLength),
        "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError)
      return new Response("Not found", { status: 404 });
    throw e;
  }
}
