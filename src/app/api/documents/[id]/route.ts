import type { NextRequest } from "next/server";
import { opensInline } from "@/lib/uploads";
import { ForbiddenError } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { readProjectDocument } from "@/server/services/documents";
import { NotFoundError } from "@/server/services/errors";

/** Streams a project document to the internal team. Office files always download, never render. */
export async function GET(_req: NextRequest, { params }: RouteContext<"/api/documents/[id]">) {
  const { id } = await params;
  const { ctx } = await getCtx();
  try {
    const file = await readProjectDocument(ctx, id);
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_");
    const disposition = opensInline(file.contentType) ? "inline" : "attachment";
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Length": String(file.bytes.byteLength),
        "Content-Disposition": `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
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
