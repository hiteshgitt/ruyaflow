import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { type Tx, db } from "@/server/db";
import { pageAssignee } from "@/server/db/schema";
import type { PageRoleSlot } from "@/lib/team";

/**
 * Extra people per page and slot (beside the slot's main holder on the page row). Always
 * read through these helpers so the org filter is never forgotten.
 */

type Reader = Tx | typeof db;

/** userIds of the extra people on one page's slot. */
export async function extraHolders(
  reader: Reader,
  organizationId: string,
  pageId: string,
  slot: PageRoleSlot,
): Promise<string[]> {
  const rows = await reader
    .select({ userId: pageAssignee.userId })
    .from(pageAssignee)
    .where(
      and(
        eq(pageAssignee.organizationId, organizationId),
        eq(pageAssignee.pageId, pageId),
        eq(pageAssignee.slot, slot),
      ),
    );
  return rows.map((r) => r.userId);
}

/** Everyone carrying a slot on a page: the main holder first, then the extras. */
export async function slotHolders(
  reader: Reader,
  organizationId: string,
  pageId: string,
  slot: PageRoleSlot,
  main: string | null,
): Promise<string[]> {
  const extra = await extraHolders(reader, organizationId, pageId, slot);
  return [...new Set([...(main ? [main] : []), ...extra])];
}

/** Extras for many pages: pageId → slot → userIds. */
export async function extrasByPage(
  reader: Reader,
  organizationId: string,
  pageIds: string[],
): Promise<Map<string, Partial<Record<PageRoleSlot, string[]>>>> {
  const out = new Map<string, Partial<Record<PageRoleSlot, string[]>>>();
  if (pageIds.length === 0) return out;
  const rows = await reader
    .select({ pageId: pageAssignee.pageId, slot: pageAssignee.slot, userId: pageAssignee.userId })
    .from(pageAssignee)
    .where(
      and(eq(pageAssignee.organizationId, organizationId), inArray(pageAssignee.pageId, pageIds)),
    );
  for (const r of rows) {
    const bySlot = out.get(r.pageId) ?? {};
    bySlot[r.slot] = [...(bySlot[r.slot] ?? []), r.userId];
    out.set(r.pageId, bySlot);
  }
  return out;
}

/** Pages where this person is an extra, by slot. */
export async function myExtraPages(organizationId: string, userId: string) {
  return db
    .select({ pageId: pageAssignee.pageId, slot: pageAssignee.slot })
    .from(pageAssignee)
    .where(and(eq(pageAssignee.organizationId, organizationId), eq(pageAssignee.userId, userId)));
}
