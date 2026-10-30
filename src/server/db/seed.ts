/**
 * Demo data for local development. Idempotent: wipes and recreates the demo org.
 * Run with `pnpm db:seed`. Refuses to run in production.
 */
import { eq, inArray } from "drizzle-orm";
import { DEFAULT_QA_CHECKS } from "@/lib/checklists";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import {
  approval,
  artifact,
  artifactVersion,
  auditEvent,
  blocker,
  checklistItem,
  comment,
  defect,
  gateException,
  member,
  organization,
  page,
  project,
  projectMember,
  user,
  workItem,
} from "@/server/db/schema";
import type {
  CheckStatus,
  DefectSeverity,
  DefectStatus,
  Role,
  Stage,
} from "@/server/db/schema/enums";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed in production");

const ORG_SLUG = "ruyalab-demo";
const PASSWORD = "ruyaflow-demo-2026";

const SEED_CHECK_NOTE: Partial<Record<CheckStatus, string>> = {
  failed: "Fails on staging — see the bug sheet",
  skipped: "Skipped for this build, retest next round",
  unavailable: "Browserstack quota exhausted — check not run",
};

const PEOPLE: { key: string; name: string; email: string; role: Role }[] = [
  { key: "admin", name: "Ruya Lendi", email: "admin@ruyaflow.local", role: "org_admin" },
  { key: "pm", name: "Hitesh Lendi", email: "pm@ruyaflow.local", role: "project_manager" },
  { key: "ba", name: "Bhakti", email: "ba@ruyaflow.local", role: "business_analyst" },
  { key: "designer", name: "Ambika Panday", email: "designer@ruyaflow.local", role: "designer" },
  { key: "dev", name: "Nikhil Raghuwanshi", email: "dev@ruyaflow.local", role: "developer" },
  { key: "qa", name: "Swapnil Khomane", email: "qa@ruyaflow.local", role: "qa" },
  { key: "seo", name: "SEO Team", email: "seo@ruyaflow.local", role: "seo" },
  { key: "client", name: "Jordan Ellis", email: "client@ruyaflow.local", role: "client_reviewer" },
];

type PageSpec = {
  name: string;
  path: string;
  template: string;
  section: string;
  stage: Stage;
  owner: string | null;
  priority?: "low" | "medium" | "high" | "critical";
  due: number; // days from today
  next?: string;
  work: [done: number, total: number, excluded?: number];
  handoff?: CheckStatus[];
  qa?: CheckStatus[];
  design?: number; // design versions
  build?: number; // build versions
  defects?: [DefectSeverity, DefectStatus, string][];
  internalApproved?: "current" | "stale" | "changes";
  blocker?: string;
  exception?: boolean;
};

const PAGES: PageSpec[] = [
  {
    name: "Home",
    path: "/",
    template: "Landing",
    section: "Core",
    stage: "internal_review",
    owner: "pm",
    priority: "critical",
    due: 3,
    next: "Internal sign-off on build v3",
    work: [9, 9],
    handoff: ["passed", "passed", "passed"],
    qa: ["passed", "passed", "passed", "passed"],
    design: 2,
    build: 3,
    defects: [["minor", "open", "Hero image shifts on Safari"]],
    internalApproved: "stale",
  },
  {
    name: "About us",
    path: "/about",
    template: "Content",
    section: "Core",
    stage: "done",
    owner: "dev",
    due: 1,
    next: "Live",
    work: [5, 5],
    handoff: ["passed", "passed"],
    qa: ["passed", "passed", "passed"],
    design: 1,
    build: 2,
    internalApproved: "current",
  },
  {
    name: "Menu",
    path: "/menu",
    template: "Listing",
    section: "Shop",
    stage: "qa",
    owner: "qa",
    priority: "high",
    due: 5,
    next: "Retest bug fixes",
    work: [7, 8],
    handoff: ["passed", "passed", "passed"],
    qa: ["passed", "failed", "unrun", "unavailable"],
    design: 2,
    build: 2,
    defects: [
      ["major", "retest", "Price filter returns empty list"],
      ["minor", "open", "Allergen icons lack labels"],
    ],
  },
  {
    name: "Product detail",
    path: "/menu/[slug]",
    template: "Detail",
    section: "Shop",
    stage: "development",
    owner: "dev",
    priority: "high",
    due: 8,
    next: "Finish add-to-cart state",
    work: [4, 9, 1],
    handoff: ["passed", "passed", "excluded"],
    design: 3,
    build: 1,
  },
  {
    name: "Locations",
    path: "/locations",
    template: "Map",
    section: "Core",
    stage: "development",
    owner: "dev",
    due: 6,
    next: "Waiting on store API keys",
    work: [2, 6],
    handoff: ["passed", "passed"],
    design: 1,
    blocker: "Store locator API credentials not provided by client",
  },
  {
    name: "Wholesale",
    path: "/wholesale",
    template: "Content",
    section: "B2B",
    stage: "design",
    owner: "designer",
    due: 12,
    next: "BA to approve the design",
    work: [0, 4],
    handoff: ["passed", "unrun", "failed"],
    design: 1,
  },
  {
    name: "Careers",
    path: "/careers",
    template: "Listing",
    section: "Company",
    stage: "design",
    owner: null,
    priority: "low",
    due: 20,
    next: "Assign designer",
    work: [0, 3],
    handoff: ["unrun", "unrun"],
  },
  {
    name: "Contact",
    path: "/contact",
    template: "Form",
    section: "Core",
    stage: "qa",
    owner: "qa",
    due: 4,
    next: "Run form submission checks",
    work: [6, 6],
    handoff: ["passed", "passed"],
    qa: ["passed", "unrun", "unrun"],
    design: 1,
    build: 1,
    exception: true,
  },
  {
    name: "Gift cards",
    path: "/gift-cards",
    template: "Detail",
    section: "Shop",
    stage: "design",
    owner: null,
    priority: "medium",
    due: 25,
    work: [0, 0],
  },
  {
    name: "Journal",
    path: "/journal",
    template: "Listing",
    section: "Content",
    stage: "design",
    owner: "ba",
    due: 18,
    next: "Define acceptance criteria",
    work: [0, 2],
  },
  {
    name: "Privacy policy",
    path: "/privacy",
    template: "Legal",
    section: "Legal",
    stage: "done",
    owner: "pm",
    priority: "low",
    due: -10,
    work: [2, 2],
    handoff: ["passed"],
    qa: ["passed", "passed"],
    design: 1,
    build: 1,
    internalApproved: "current",
  },
  {
    name: "Checkout",
    path: "/checkout",
    template: "Flow",
    section: "Shop",
    stage: "internal_review",
    owner: "dev",
    priority: "critical",
    due: 2,
    next: "PM requested copy changes",
    work: [11, 12],
    handoff: ["passed", "passed", "passed"],
    qa: ["passed", "passed", "passed", "skipped"],
    design: 2,
    build: 2,
    defects: [["critical", "in_progress", "Payment step times out under load"]],
    internalApproved: "changes",
  },
];

function days(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

async function main() {
  // Reset
  const old = await db.query.organization.findFirst({ where: eq(organization.slug, ORG_SLUG) });
  if (old) await db.delete(organization).where(eq(organization.id, old.id));
  await db.delete(user).where(
    inArray(
      user.email,
      PEOPLE.map((p) => p.email),
    ),
  );

  // Users via Better Auth so passwords are hashed exactly as at sign-in.
  const ids: Record<string, string> = {};
  for (const p of PEOPLE) {
    const res = await auth.api.signUpEmail({
      body: { name: p.name, email: p.email, password: PASSWORD },
    });
    ids[p.key] = res.user.id;
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, res.user.id));
  }
  const uid = (k: string | null) => (k ? (ids[k] ?? null) : null);
  const must = (k: string) => {
    const v = ids[k];
    if (!v) throw new Error(`Unknown person ${k}`);
    return v;
  };

  const orgId = crypto.randomUUID();
  await db.insert(organization).values({ id: orgId, name: "RuyaLab", slug: ORG_SLUG });
  await db
    .insert(member)
    .values(
      PEOPLE.map((p) => ({
        id: crypto.randomUUID(),
        organizationId: orgId,
        userId: must(p.key),
        role: p.role,
      })),
    );

  const [proj] = await db
    .insert(project)
    .values({
      organizationId: orgId,
      name: "Northwind Coffee — website relaunch",
      clientName: "Northwind Coffee Co.",
      ownerId: must("pm"),
      startDate: days(-30),
      targetLaunchDate: days(21),
      pageKeyPrefix: "PG",
      nextPageNumber: PAGES.length + 1,
      baselineApprovedAt: new Date(Date.now() - 25 * 86_400_000),
    })
    .returning();
  if (!proj) throw new Error("project insert failed");

  await db.insert(projectMember).values(
    ["ba", "designer", "dev", "qa", "seo", "client"].map((k) => ({
      organizationId: orgId,
      projectId: proj.id,
      userId: must(k),
      role: PEOPLE.find((p) => p.key === k)?.role ?? "viewer",
    })),
  );

  let defectSeq = 0;
  for (const [i, spec] of PAGES.entries()) {
    const [pg] = await db
      .insert(page)
      .values({
        organizationId: orgId,
        projectId: proj.id,
        key: `PG-${String(i + 1).padStart(3, "0")}`,
        name: spec.name,
        path: spec.path,
        template: spec.template,
        section: spec.section,
        priority: spec.priority ?? "medium",
        stage: spec.stage,
        designStatus: spec.design ? "approved" : "not_started",
        ownerId: uid(spec.owner),
        nextAction: spec.next ?? null,
        dueDate: days(spec.due),
        acceptanceCriteria:
          !spec.design && !spec.handoff
            ? null
            : `${spec.name} matches approved design, passes WCAG 2.2 AA, loads under 2.5s LCP.`,
        implementationSubmittedAt: ["qa", "internal_review", "done"].includes(spec.stage)
          ? new Date()
          : null,
        testScopeDefinedAt: ["qa", "internal_review", "done"].includes(spec.stage)
          ? new Date()
          : null,
      })
      .returning();
    if (!pg) throw new Error("page insert failed");
    const base = { organizationId: orgId, pageId: pg.id };

    const [done, total, excluded = 0] = spec.work;
    if (total + excluded > 0)
      await db.insert(workItem).values(
        Array.from({ length: total + excluded }, (_, n) => ({
          ...base,
          type: (["design", "frontend", "content", "backend", "qa"] as const)[n % 5] ?? "frontend",
          title: `${spec.name}: task ${n + 1}`,
          assigneeId: uid(spec.owner),
          done: n < done,
          excluded: n >= total,
        })),
      );

    if (spec.handoff?.length)
      await db.insert(checklistItem).values(
        spec.handoff.map((status, n) => ({
          ...base,
          kind: "handoff" as const,
          label:
            ["Responsive specs attached", "Content final", "Assets exported", "Interaction notes"][
              n
            ] ?? `Handoff ${n + 1}`,
          status,
          checkedById: status === "unrun" ? null : must("designer"),
          checkedAt: status === "unrun" ? null : new Date(),
        })),
      );

    const versions = async (kind: "design" | "build", count: number, by: string) => {
      const [a] = await db
        .insert(artifact)
        .values({ ...base, kind, title: kind === "design" ? "Figma frame" : "Staging build" })
        .returning();
      if (!a) throw new Error("artifact insert failed");
      let last: string | null = null;
      for (let v = 1; v <= count; v++) {
        const [row] = await db
          .insert(artifactVersion)
          .values({
            organizationId: orgId,
            artifactId: a.id,
            version: v,
            label: `v${v}`,
            url:
              kind === "design"
                ? `https://figma.example/northwind/${pg.key}?v=${v}`
                : `https://staging.northwind.example${spec.path}?build=${v}`,
            commitSha:
              kind === "build" ? crypto.randomUUID().replaceAll("-", "").slice(0, 7) : null,
            createdById: must(by),
          })
          .returning();
        last = row?.id ?? last;
      }
      await db.update(artifact).set({ currentVersionId: last }).where(eq(artifact.id, a.id));
      return last;
    };
    const designVersion = spec.design ? await versions("design", spec.design, "designer") : null;
    // Anything past design has the client's approval (recorded by the BA) on the current Figma version.
    if (designVersion && spec.stage !== "design")
      await db.insert(approval).values({
        ...base,
        scope: "design",
        decision: "approved",
        comment: "Client approved over email",
        artifactVersionId: designVersion,
        reviewerId: must("ba"),
      });
    const buildVersion = spec.build ? await versions("build", spec.build, "dev") : null;

    // Every page gets the full QA sign-off checklist; `spec.qa` sets the first results, the rest
    // are passed on pages past QA and unrun elsewhere.
    const pastQa = spec.stage === "internal_review" || spec.stage === "done";
    await db.insert(checklistItem).values(
      DEFAULT_QA_CHECKS.map((label, n) => {
        const status: CheckStatus = spec.qa?.[n] ?? (pastQa ? "passed" : "unrun");
        return {
          ...base,
          kind: "qa" as const,
          label,
          mandatory: true,
          status,
          artifactVersionId: buildVersion,
          checkedById: status === "unrun" ? null : must("qa"),
          checkedAt: status === "unrun" ? null : new Date(),
          note: SEED_CHECK_NOTE[status] ?? null,
        };
      }),
    );

    for (const [severity, status, title] of spec.defects ?? [])
      await db.insert(defect).values({
        ...base,
        key: `BUG-${String(++defectSeq).padStart(3, "0")}`,
        title,
        severity,
        status,
        steps: "1. Open page on staging\n2. Follow the flow",
        expected: "Works as designed",
        actual: title,
        environment: "Staging · Chrome 142 / Safari 26",
        artifactVersionId: buildVersion,
        assigneeId: must("dev"),
        reportedById: must("qa"),
      });

    if (spec.internalApproved && buildVersion) {
      const versionsOfBuild = await db
        .select({ id: artifactVersion.id })
        .from(artifactVersion)
        .innerJoin(artifact, eq(artifact.id, artifactVersion.artifactId))
        .where(eq(artifact.pageId, pg.id))
        .orderBy(artifactVersion.version);
      const prior = versionsOfBuild.at(-2)?.id;
      if (spec.internalApproved === "stale" && prior) {
        await db.insert(approval).values({
          ...base,
          scope: "internal",
          decision: "approved",
          artifactVersionId: prior,
          reviewerId: must("pm"),
          invalidatedAt: new Date(),
          invalidatedReason: "New build version recorded",
        });
      } else {
        await db.insert(approval).values({
          ...base,
          scope: "internal",
          decision: spec.internalApproved === "changes" ? "changes_requested" : "approved",
          artifactVersionId: buildVersion,
          reviewerId: must("pm"),
          comment:
            spec.internalApproved === "changes"
              ? "Shipping copy needs the new returns wording."
              : null,
        });
      }
    }

    if (spec.blocker)
      await db
        .insert(blocker)
        .values({ ...base, reason: spec.blocker, ownerId: must("pm"), openedById: must("dev") });

    if (spec.exception)
      await db.insert(gateException).values({
        ...base,
        gate: "internal_review",
        scope: ["qa_signed_off"],
        reason: "SMTP sandbox unavailable; form delivery verified manually",
        condition: "Re-run automated form checks before release",
        status: "requested",
        requestedById: must("qa"),
      });

    await db
      .insert(comment)
      .values([
        { ...base, authorId: must("pm"), body: `Kickoff notes for ${spec.name} — internal only.` },
        ...(spec.stage === "done"
          ? [
              {
                ...base,
                authorId: must("pm"),
                body: "Ready for your review on staging.",
                visibility: "client" as const,
              },
            ]
          : []),
      ]);

    await db.insert(auditEvent).values({
      organizationId: orgId,
      projectId: proj.id,
      pageId: pg.id,
      actorType: "automation",
      actorId: null,
      entity: "page",
      entityId: pg.id,
      action: "seed.create",
      after: { stage: spec.stage },
      reason: "Demo data",
    });
  }

  console.log(`Seeded org "RuyaLab" with ${PAGES.length} pages.`);
  console.log(`Sign in with any of: ${PEOPLE.map((p) => p.email).join(", ")}`);
  console.log(`Password: ${PASSWORD}`);
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
