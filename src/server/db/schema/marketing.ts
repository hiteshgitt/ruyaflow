import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { id } from "./_columns";
import { leadTeamSizeEnum } from "./enums";

/**
 * Book-a-demo requests from the public website. Deliberately NOT tenant-scoped: leads belong to
 * RuyaLab sales, not to any customer organization, so no org admin may ever list them.
 */
export const lead = pgTable(
  "lead",
  {
    id: id(),
    name: text().notNull(),
    email: text().notNull(),
    agency: text().notNull(),
    teamSize: leadTeamSizeEnum().notNull(),
    message: text(),
    preferredTime: text(),
    /** sha256(ip + server secret): enough to rate-limit, never the raw address. */
    ipHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.ipHash, t.createdAt)],
);
