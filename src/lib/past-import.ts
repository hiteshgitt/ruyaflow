/**
 * Past projects from spreadsheets (CSV from Excel or Google Sheets) or JSON: parsing and
 * normalising only — pure, shared by the browser preview and the server import.
 *
 * One row = one page (or a project with no pages). Columns are matched by name, loosely:
 * "Page name", "page", "Page" all work. Dates are day-first (31/12/2025) or ISO (2025-12-31).
 */

export type PastRow = {
  project: string;
  client?: string;
  category?: string;
  status?: string;
  projectStart?: string;
  projectFinish?: string;
  page?: string;
  url?: string;
  stage?: string;
  pageStart?: string;
  pageFinish?: string;
  designer?: string;
  developer?: string;
  qa?: string;
  designHours?: string;
  devHours?: string;
  qaHours?: string;
  otherHours?: string;
  notes?: string;
};

type Field = keyof PastRow;

/** Column header (lowercased, letters and digits only) → field. */
const ALIASES: Record<string, Field> = {
  project: "project",
  projectname: "project",
  website: "project",
  site: "project",
  client: "client",
  clientname: "client",
  customer: "client",
  category: "category",
  type: "category",
  projecttype: "category",
  status: "status",
  projectstatus: "status",
  start: "projectStart",
  startdate: "projectStart",
  projectstart: "projectStart",
  projectstartdate: "projectStart",
  finish: "projectFinish",
  end: "projectFinish",
  enddate: "projectFinish",
  launch: "projectFinish",
  launchdate: "projectFinish",
  golive: "projectFinish",
  projectfinish: "projectFinish",
  projectend: "projectFinish",
  projectlaunch: "projectFinish",
  page: "page",
  pagename: "page",
  pagetitle: "page",
  title: "page",
  task: "page",
  taskname: "page",
  url: "url",
  link: "url",
  path: "url",
  pageurl: "url",
  liveurl: "url",
  stage: "stage",
  pagestage: "stage",
  pagestatus: "stage",
  pagestart: "pageStart",
  pagestartdate: "pageStart",
  pagefinish: "pageFinish",
  pageend: "pageFinish",
  pagedone: "pageFinish",
  completed: "pageFinish",
  completedon: "pageFinish",
  designer: "designer",
  design: "designer",
  developer: "developer",
  dev: "developer",
  qa: "qa",
  tester: "qa",
  qatester: "qa",
  designhours: "designHours",
  designerhours: "designHours",
  devhours: "devHours",
  developmenthours: "devHours",
  developerhours: "devHours",
  qahours: "qaHours",
  testinghours: "qaHours",
  hours: "otherHours",
  otherhours: "otherHours",
  timespent: "otherHours",
  loggedhours: "otherHours",
  notes: "notes",
  note: "notes",
  comments: "notes",
  description: "notes",
};

export function fieldFor(header: string): Field | null {
  const k = header
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/email|e-mail/g, "")
    .replace(/[^a-z0-9]/g, "");
  return ALIASES[k] ?? null;
}

/** RFC 4180 CSV (also ; or tab separated, as Excel writes in some locales). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

export type ParseResult = { rows: PastRow[]; unknownColumns: string[]; problems: string[] };

/** A table with a header row → rows. Unrecognised columns are reported, not guessed. */
export function rowsFromTable(table: string[][]): ParseResult {
  const [header, ...body] = table;
  if (!header) return { rows: [], unknownColumns: [], problems: ["The file is empty."] };
  const fields = header.map(fieldFor);
  const unknownColumns = header.filter((h, i) => h.trim() && fields[i] === null);
  if (!fields.includes("project"))
    return {
      rows: [],
      unknownColumns,
      problems: ['Add a "Project" column: each row needs the project it belongs to.'],
    };
  const rows: PastRow[] = [];
  for (const cells of body) {
    const r: Partial<PastRow> = {};
    fields.forEach((f, i) => {
      const v = (cells[i] ?? "").trim();
      if (f && v && !r[f]) r[f] = v;
    });
    if (r.project) rows.push(r as PastRow);
  }
  return { rows, unknownColumns, problems: [] };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) =>
  typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";

function flatFields(o: Obj): Partial<PastRow> {
  const out: Partial<PastRow> = {};
  for (const [k, v] of Object.entries(o)) {
    const f = fieldFor(k);
    const s = str(v);
    if (f && s && !out[f]) out[f] = s;
  }
  return out;
}

/**
 * JSON: an array of rows (same names as the spreadsheet columns), or projects with pages:
 * `[{ "name": "Acme", "client": "…", "pages": [{ "name": "Home", "url": "/" }] }]`
 * (optionally wrapped as `{ "projects": [...] }`).
 */
export function rowsFromJson(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { rows: [], unknownColumns: [], problems: ["This isn't valid JSON."] };
  }
  const list = isObj(data) && Array.isArray(data.projects) ? data.projects : data;
  if (!Array.isArray(list))
    return { rows: [], unknownColumns: [], problems: ["Expected a list of projects or rows."] };
  const rows: PastRow[] = [];
  for (const item of list) {
    if (!isObj(item)) continue;
    if (Array.isArray(item.pages)) {
      const base = flatFields({ ...item, pages: undefined });
      delete base.page;
      const projectName = str(item.name) || base.project || "";
      const proj = { ...base, project: projectName };
      if (!proj.project) continue;
      if (item.pages.length === 0) rows.push(proj);
      for (const p of item.pages) {
        if (!isObj(p)) continue;
        const pf = flatFields(p);
        rows.push({ ...proj, ...pf, page: str(p.name) || pf.page, project: proj.project });
      }
    } else {
      const r = flatFields(item);
      if (r.project) rows.push(r as PastRow);
    }
  }
  return { rows, unknownColumns: [], problems: rows.length ? [] : ["No projects found."] };
}

/** "2.5", "2h 30m", "150m", "2:30", "2,5" → minutes; null when not a duration. */
export function parseHours(raw: string | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase().replace(",", ".");
  if (s === "") return null;
  let m = /^(\d+):(\d{1,2})$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?)?\s*(?:(\d+)\s*m(?:in(?:s|utes?)?)?)?$/.exec(s);
  if (m && (m[1] || m[2])) return Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** ISO, day-first (31/12/2025, 31-12-2025, 31.12.2025) or "31 Dec 2025" → "2025-12-31". */
export function parseDay(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s)))
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/i.exec(s)))
    [d, mo, y] = [Number(m[1]), MONTHS.indexOf((m[2] ?? "").toLowerCase()) + 1, Number(m[3])];
  else return null;
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    return null;
  return dt.toISOString().slice(0, 10);
}

const STAGE_WORDS: Record<string, string> = {
  design: "design",
  designing: "design",
  development: "development",
  dev: "development",
  developing: "development",
  "in progress": "development",
  qa: "qa",
  testing: "qa",
  review: "internal_review",
  "internal review": "internal_review",
  done: "done",
  complete: "done",
  completed: "done",
  live: "done",
  closed: "done",
  launched: "done",
};

/** Stage words people actually write → RuyaFlow stage. Empty = done (it's a past project). */
export function parseStage(raw: string | undefined): string | null {
  if (!raw?.trim()) return "done";
  return STAGE_WORDS[raw.trim().toLowerCase().replace(/[_-]/g, " ")] ?? null;
}

const STATUS_WORDS: Record<string, string> = {
  completed: "completed",
  complete: "completed",
  done: "completed",
  live: "completed",
  closed: "completed",
  active: "active",
  ongoing: "active",
  "in progress": "active",
  "on hold": "on_hold",
  paused: "on_hold",
  archived: "archived",
};

export function parseProjectStatus(raw: string | undefined): string | null {
  if (!raw?.trim()) return "completed";
  return STATUS_WORDS[raw.trim().toLowerCase().replace(/[_-]/g, " ")] ?? null;
}

const CATEGORY_WORDS: Record<string, string> = {
  website: "website",
  site: "website",
  "landing page": "landing_page",
  landing: "landing_page",
  lp: "landing_page",
  "daily changes": "daily_changes",
  maintenance: "daily_changes",
  retainer: "daily_changes",
};

export function parseCategory(raw: string | undefined): string | null {
  if (!raw?.trim()) return "website";
  return CATEGORY_WORDS[raw.trim().toLowerCase().replace(/[_-]/g, " ")] ?? null;
}

/** The template people download to fill in. */
export const TEMPLATE_HEADER = [
  "Project",
  "Client",
  "Category",
  "Status",
  "Project start",
  "Project finish",
  "Page",
  "URL",
  "Stage",
  "Page start",
  "Page finish",
  "Designer",
  "Developer",
  "QA",
  "Design hours",
  "Dev hours",
  "QA hours",
  "Notes",
];

export const TEMPLATE_EXAMPLE = [
  "Acme Corp website",
  "Acme Corp",
  "Website",
  "Completed",
  "01/03/2025",
  "30/05/2025",
  "Home",
  "https://acme.example/",
  "Done",
  "01/03/2025",
  "20/04/2025",
  "designer@yourcompany.com",
  "developer@yourcompany.com",
  "qa@yourcompany.com",
  "6",
  "12.5",
  "3",
  "Hero animation reused later",
];
