import "server-only";
import type { z } from "zod";
import { ForbiddenError } from "@/server/auth/permissions";
import { NotFoundError, ValidationError } from "@/server/services/errors";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Known domain errors become messages for the user; anything else is a real failure and rethrows. */
export async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    if (e instanceof ForbiddenError)
      return { ok: false, error: "You don't have permission to do that." };
    if (e instanceof NotFoundError || e instanceof ValidationError)
      return { ok: false, error: e.message };
    throw e;
  }
}

/** Like `run`, but turns unexpected failures into `{ ok: false }` so a polling UI cannot crash the tree. */
export async function runSafe<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return await run(fn);
  } catch {
    return { ok: false, error: "Something went wrong. Refresh the page and try again." };
  }
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const r = schema.safeParse(input);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}
