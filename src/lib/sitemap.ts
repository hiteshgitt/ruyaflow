/** "Name | /path | Section" per line; path and section are optional. */
export function parseSitemap(text: string) {
  return text
    .split("\n")
    .map((line) => line.split("|").map((s) => s.trim()))
    .filter(([name]) => name)
    .map(([name = "", path, section]) => ({
      name: name.slice(0, 200),
      ...(path ? { path: path.slice(0, 500) } : {}),
      ...(section ? { section: section.slice(0, 200) } : {}),
    }));
}

export type ExistingPage = { key: string; name: string; path: string | null };
export type DuplicatePage = {
  name: string;
  path: string | null;
  on: "name" | "path";
  /** The page already in the project, or null when the line repeats earlier in the same list. */
  existing: ExistingPage | null;
};

const normName = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const normPath = (s: string | null | undefined) => {
  const p = s?.trim().toLowerCase();
  if (!p) return null;
  const withSlash = p.startsWith("/") ? p : `/${p}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
};

/** Incoming pages whose name or path already exists in the project, or repeats within the list. */
export function findDuplicatePages(
  existing: ExistingPage[],
  incoming: { name: string; path?: string | null }[],
): DuplicatePage[] {
  const byName = new Map<string, ExistingPage | null>();
  const byPath = new Map<string, ExistingPage | null>();
  for (const p of existing) {
    byName.set(normName(p.name), p);
    const path = normPath(p.path);
    if (path) byPath.set(path, p);
  }
  const out: DuplicatePage[] = [];
  for (const p of incoming) {
    const name = normName(p.name);
    if (!name) continue;
    const path = normPath(p.path);
    const row = { name: p.name.trim(), path: p.path?.trim() || null };
    if (byName.has(name)) out.push({ ...row, on: "name", existing: byName.get(name) ?? null });
    else if (path && byPath.has(path))
      out.push({ ...row, on: "path", existing: byPath.get(path) ?? null });
    if (!byName.has(name)) byName.set(name, null);
    if (path && !byPath.has(path)) byPath.set(path, null);
  }
  return out;
}
