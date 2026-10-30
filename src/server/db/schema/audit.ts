import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { id, organizationId } from "./_columns";
import { user } from "./auth";
import { actorTypeEnum, aiDispositionEnum } from "./enums";
import { page } from "./delivery";

/** Append-only. Written in the same transaction as the change it records. */
export const auditEvent = pgTable(
  "audit_event",
  {
    id: id(),
    organizationId: organizationId(),
    projectId: text(),
    pageId: text(),
    actorType: actorTypeEnum().notNull(),
    actorId: text().references(() => user.id, { onDelete: "set null" }),
    entity: text().notNull(),
    entityId: text().notNull(),
    action: text().notNull(),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index().on(t.organizationId, t.createdAt),
    index().on(t.pageId, t.createdAt),
    index().on(t.entity, t.entityId),
  ],
);

/** AI output is advisory only; humans set the disposition. */
export const aiRecommendation = pgTable(
  "ai_recommendation",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: text().references(() => page.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    output: text().notNull(),
    evidenceRefs: jsonb().$type<string[]>().notNull().default([]),
    model: text().notNull(),
    disposition: aiDispositionEnum().notNull().default("pending"),
    decidedById: text().references(() => user.id, { onDelete: "set null" }),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.organizationId), index().on(t.pageId)],
);
