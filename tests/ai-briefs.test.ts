import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { RawBrief } from "@/lib/ai-brief";
import type { BriefGenerator } from "@/server/ai/claude";
import { ForbiddenError, type Ctx } from "@/server/auth/permissions";
import { db } from "@/server/db";
import { auditEvent, page, projectMember } from "@/server/db/schema";
import {
  collectPageEvidence,
  decidePageBrief,
  generatePageBrief,
  getPageBrief,
} from "@/server/services/ai-briefs";
import { reportDefect } from "@/server/services/defects";
import { NotFoundError, ValidationError } from "@/server/services/errors";
import { makeOrg, makePage, makeProject, makeUser } from "./fixtures";

let orgId: string;
let pm: Ctx;
let qa: Ctx;
let client: Ctx;

async function setup() {
  const p = await makeProject(orgId);
  for (const c of [pm, qa, client])
    await db
      .insert(projectMember)
      .values({ organizationId: orgId, projectId: p.id, userId: c.userId, role: c.role });
  const pg = await makePage(orgId, p.id, { stage: "qa", name: "Pricing" });
  return { projectId: p.id, pageId: pg.id };
}

/** A stand-in for Claude that records the prompt and returns a fixed answer. */
function fake(raw: (prompt: string) => RawBrief) {
  const prompts: string[] = [];
  const gen: BriefGenerator = async (prompt) => {
    prompts.push(prompt);
    return { raw: raw(prompt), model: "claude-opus-5-5" };
  };
  return { gen, prompts };
}

beforeAll(async () => {
  orgId = await makeOrg("ai-briefs");
  pm = await makeUser(orgId, "project_manager");
  qa = await makeUser(orgId, "qa");
  client = await makeUser(orgId, "client_reviewer");
});

describe("AI readiness briefs", () => {
  it("builds an evidence pack with citable IDs from recorded data", async () => {
    const { pageId } = await setup();
    const bug = await reportDefect(qa, pageId, {
      title: "Checkout button overlaps footer",
      severity: "critical",
      section: "Footer",
    });
    const items = await collectPageEvidence(pm, pageId);
    const ids = items.map((i) => i.id);
    expect(ids).toContain("page");
    expect(ids).toContain(bug.key);
    expect(ids).toContain("gate:no_blocking_defects");
    expect(ids).toContain("gate:qa_signed_off");
    expect(items.find((i) => i.id === bug.key)?.text).toContain("critical");
  });

  it("keeps only cited points, stores the brief with its evidence and audits it as AI", async () => {
    const { pageId } = await setup();
    const bug = await reportDefect(qa, pageId, { title: "Form 500s", severity: "critical" });
    const { gen, prompts } = fake(() => ({
      headline: "QA is blocked by a critical bug.",
      risks: [
        { text: "Critical bug open", evidence: [bug.key] },
        { text: "Invented risk", evidence: ["BUG-999"] },
      ],
      next_actions: [{ text: "Fix the form", owner: "Developer", evidence: [bug.key, "nope"] }],
      unknowns: ["No automated check results yet"],
    }));
    const now = new Date();
    const b = await generatePageBrief(pm, pageId, gen, now);
    expect(prompts[0]).toContain(`[${bug.key}]`);
    expect(b.brief.risks).toEqual([{ text: "Critical bug open", evidence: [bug.key] }]);
    expect(b.brief.nextActions[0]?.evidence).toEqual([bug.key]);
    expect(b.brief.droppedUncited).toBe(1);
    expect(b.evidence.map((e) => e.id)).toEqual([bug.key]);
    expect(b.disposition).toBe("pending");

    const [audit] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.organizationId, orgId), eq(auditEvent.entityId, b.id)));
    expect(audit?.actorType).toBe("ai");
    expect(audit?.after).toMatchObject({ requestedById: pm.userId, droppedUncited: 1 });

    // Within the cooldown a second request is refused instead of paying for another call.
    await expect(generatePageBrief(pm, pageId, gen, now)).rejects.toBeInstanceOf(ValidationError);
    const later = new Date(now.getTime() + 61_000);
    await generatePageBrief(pm, pageId, gen, later);
    expect(prompts).toHaveLength(2);

    const latest = await getPageBrief(qa, pageId);
    expect(latest.latest?.brief.headline).toBe("QA is blocked by a critical bug.");
  });

  it("records a person's verdict without changing the page", async () => {
    const { pageId } = await setup();
    const { gen } = fake(() => ({
      headline: "Ready for review.",
      risks: [],
      next_actions: [{ text: "Sign off", owner: "PM", evidence: ["page"] }],
      unknowns: [],
    }));
    const b = await generatePageBrief(pm, pageId, gen);
    await decidePageBrief(qa, b.id, "rejected");
    const latest = await getPageBrief(pm, pageId);
    expect(latest.latest?.disposition).toBe("rejected");
    const pg = await db.query.page.findFirst({ where: eq(page.id, pageId) });
    expect(pg?.stage).toBe("qa");
  });

  it("is internal only and tenant scoped", async () => {
    const { pageId } = await setup();
    const { gen, prompts } = fake(() => ({
      headline: "x",
      risks: [],
      next_actions: [],
      unknowns: [],
    }));
    await expect(generatePageBrief(client, pageId, gen)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getPageBrief(client, pageId)).rejects.toBeInstanceOf(ForbiddenError);
    const otherOrg = await makeOrg("ai-briefs-other");
    const outsider = await makeUser(otherOrg, "org_admin");
    await expect(generatePageBrief(outsider, pageId, gen)).rejects.toBeInstanceOf(NotFoundError);
    await expect(collectPageEvidence(outsider, pageId)).rejects.toBeInstanceOf(NotFoundError);
    const b = await generatePageBrief(pm, pageId, gen);
    await expect(decidePageBrief(outsider, b.id, "accepted")).rejects.toBeInstanceOf(NotFoundError);
    expect(prompts).toHaveLength(1);
  });
});
