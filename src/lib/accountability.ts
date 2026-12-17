import type { NextStep } from "./workflow";

/**
 * "Who owes what": every open next step, bug and task on a project, resolved to the person
 * accountable for it from recorded assignments. A step whose role nobody holds is listed as
 * unassigned — a problem to fix, never silently dropped.
 */

export type AccPage = {
  id: string;
  key: string;
  name: string;
  stage: string;
  dueDate: string | null;
  ownerId: string | null;
  designerId: string | null;
  developerId: string | null;
  qaId: string | null;
  seoId: string | null;
  nextSteps: NextStep[];
};
export type AccMember = { userId: string; name: string; role: string; isLead: boolean };
export type AccBug = {
  key: string;
  title: string;
  severity: string;
  status: string;
  assigneeId: string | null;
  pageId: string;
};
export type AccTask = { title: string; assigneeId: string | null; pageId: string };
export type AccWorking = { userId: string; pageId: string; item: string; state: string };

export type AccItem = {
  kind: "step" | "bug" | "retest" | "task";
  pageId: string;
  pageKey: string;
  pageName: string;
  label: string;
  overdue: boolean;
  /** For bugs: critical / major / minor / trivial. */
  severity?: string;
};

export type AccPerson = {
  userId: string;
  name: string;
  role: string;
  items: AccItem[];
  counts: { steps: number; bugs: number; tasks: number; overdue: number; severeBugs: number };
  workingOn: { pageKey: string; item: string; state: string } | null;
};

export type Accountability = {
  people: AccPerson[];
  unassigned: (AccItem & { role: string })[];
};

const OPEN_BUG = new Set(["open", "in_progress", "reopened"]);
const AWAITING_RETEST = new Set(["fixed", "retest"]);
const SEVERE = new Set(["critical", "major"]);

export function buildAccountability(input: {
  pages: AccPage[];
  members: AccMember[];
  bugs: AccBug[];
  tasks: AccTask[];
  working: AccWorking[];
  today: string;
}): Accountability {
  const { pages, members, bugs, tasks, working, today } = input;
  const byPage = new Map(pages.map((p) => [p.id, p]));
  const people = new Map<string, AccPerson>();
  const nameOf = new Map(members.map((m) => [m.userId, m]));
  const person = (userId: string): AccPerson => {
    let p = people.get(userId);
    if (!p) {
      const m = nameOf.get(userId);
      p = {
        userId,
        name: m?.name ?? "Former member",
        role: m?.role ?? "not on this project",
        items: [],
        counts: { steps: 0, bugs: 0, tasks: 0, overdue: 0, severeBugs: 0 },
        workingOn: null,
      };
      people.set(userId, p);
    }
    return p;
  };
  // Everyone on the project appears, even with nothing waiting on them.
  for (const m of members)
    if (m.role !== "client_reviewer" && m.role !== "viewer") person(m.userId);

  const byRole = (role: string) => members.filter((m) => m.role === role).map((m) => m.userId);
  const pms =
    byRole("project_manager").length > 0 ? byRole("project_manager") : byRole("org_admin");
  const bas = byRole("business_analyst");

  const unassigned: Accountability["unassigned"] = [];
  const isOverdue = (p: AccPage) => !!p.dueDate && p.dueDate < today && p.stage !== "done";
  const base = (p: AccPage) => ({
    pageId: p.id,
    pageKey: p.key,
    pageName: p.name,
    overdue: isOverdue(p),
  });
  const give = (userIds: (string | null)[], item: AccItem) => {
    for (const id of new Set(userIds.filter((u): u is string => !!u))) {
      const p = person(id);
      p.items.push(item);
      if (item.kind === "step") p.counts.steps += 1;
      if (item.kind === "bug" || item.kind === "retest") p.counts.bugs += 1;
      if (item.kind === "task") p.counts.tasks += 1;
      if (item.overdue) p.counts.overdue += 1;
      if (item.kind === "bug" && item.severity && SEVERE.has(item.severity))
        p.counts.severeBugs += 1;
    }
  };

  for (const p of pages) {
    for (const s of p.nextSteps) {
      const who =
        s.role === "Designer"
          ? [p.designerId]
          : s.role === "Developer"
            ? [p.developerId]
            : s.role === "QA"
              ? [p.qaId]
              : s.role === "SEO"
                ? [p.seoId]
                : s.role === "Owner"
                  ? [p.ownerId]
                  : s.role === "BA"
                    ? bas
                    : s.role === "PM"
                      ? pms
                      : [];
      const item: AccItem = { kind: "step", label: s.label, ...base(p) };
      if (who.some(Boolean)) give(who, item);
      else unassigned.push({ ...item, role: s.role });
    }
  }

  for (const b of bugs) {
    const p = byPage.get(b.pageId);
    if (!p) continue;
    if (OPEN_BUG.has(b.status)) {
      const item: AccItem = {
        kind: "bug",
        label: `${b.key} ${b.title}`,
        severity: b.severity,
        ...base(p),
      };
      if (b.assigneeId) give([b.assigneeId], item);
      else unassigned.push({ ...item, role: "Developer" });
    } else if (AWAITING_RETEST.has(b.status)) {
      const item: AccItem = { kind: "retest", label: `Retest ${b.key} ${b.title}`, ...base(p) };
      if (p.qaId) give([p.qaId], item);
      else unassigned.push({ ...item, role: "QA" });
    }
  }

  for (const t of tasks) {
    const p = byPage.get(t.pageId);
    if (!p || !t.assigneeId) continue;
    give([t.assigneeId], { kind: "task", label: t.title, ...base(p) });
  }

  for (const w of working) {
    const p = byPage.get(w.pageId);
    const who = people.get(w.userId) ?? person(w.userId);
    who.workingOn = { pageKey: p?.key ?? "?", item: w.item, state: w.state };
  }

  const order = (i: AccItem) => (i.overdue ? 0 : 1) * 10 + (i.kind === "bug" ? 0 : 1);
  const list = [...people.values()].map((p) => ({
    ...p,
    items: [...p.items].sort((a, b) => order(a) - order(b) || a.pageKey.localeCompare(b.pageKey)),
  }));
  list.sort(
    (a, b) =>
      b.counts.overdue - a.counts.overdue ||
      b.items.length - a.items.length ||
      a.name.localeCompare(b.name),
  );
  return { people: list, unassigned };
}
