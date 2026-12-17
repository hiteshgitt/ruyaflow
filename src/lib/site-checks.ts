import type { CheckStatus } from "@/server/db/schema/enums";

/**
 * Automated checks of a staging page, from its HTML and response headers only (no browser).
 * Pure functions: the server fetches the page and probes links, then calls `analyzePage`.
 * Results are evidence for QA, never a sign-off: QA still marks the checklist.
 */

export const CHECK_GROUPS = [
  "content",
  "security",
  "accessibility",
  "responsive",
  "performance",
  "seo",
] as const;
export type CheckGroup = (typeof CHECK_GROUPS)[number];

export const CHECK_GROUP_LABEL: Record<CheckGroup, string> = {
  content: "Content and links",
  security: "Security basics",
  accessibility: "Accessibility basics",
  responsive: "Responsive",
  performance: "Server response",
  seo: "SEO",
};

export const CHECK_DEFS = {
  reachable: { group: "content", label: "Page loads" },
  broken_links: { group: "content", label: "Internal links work" },
  placeholders: { group: "content", label: "No placeholder text" },
  https: { group: "security", label: "Served over HTTPS" },
  mixed_content: { group: "security", label: "No insecure (http://) resources" },
  security_headers: { group: "security", label: "Security headers" },
  page_title: { group: "accessibility", label: "Page has a title" },
  lang: { group: "accessibility", label: "Page language set" },
  img_alt: { group: "accessibility", label: "Images have alt text" },
  viewport: { group: "responsive", label: "Mobile viewport set" },
  response: { group: "performance", label: "Server response time and size" },
  seo_title: { group: "seo", label: "Meta title length" },
  seo_description: { group: "seo", label: "Meta description" },
  seo_h1: { group: "seo", label: "One H1 heading" },
  seo_canonical: { group: "seo", label: "Canonical URL" },
  seo_indexing: { group: "seo", label: "Search engines allowed" },
  seo_og_image: { group: "seo", label: "Open Graph image" },
} as const satisfies Record<string, { group: CheckGroup; label: string }>;
export type CheckCode = keyof typeof CHECK_DEFS;
export const CHECK_CODES = Object.keys(CHECK_DEFS) as CheckCode[];

export type CheckOutcome = {
  code: CheckCode;
  status: Extract<CheckStatus, "passed" | "failed" | "unavailable">;
  summary: string;
  details: string[];
};

/** What the server got back for the staging URL. */
export type PageResponse = {
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  html: string;
  elapsedMs: number;
  bytes: number;
  /** The body was cut at the size cap; HTML-based checks may miss late content. */
  truncated: boolean;
};

/** Internal links the server probed. `broken` = 4xx/5xx or no response. */
export type LinkProbe = {
  checked: number;
  skipped: number;
  broken: { url: string; problem: string }[];
};

export const SLOW_RESPONSE_MS = 800;
export const LARGE_HTML_BYTES = 2 * 1024 * 1024;
const MAX_DETAILS = 15;

// ---------- tiny HTML helpers (regex-based; good enough for meta/attribute checks) ----------

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function withoutNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
}

export function parseAttributes(attrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'=<>/`]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of attrs.matchAll(re)) {
    const name = m[1]?.toLowerCase();
    if (!name || name in out) continue;
    out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Every opening tag of `name` with its attributes, outside comments and scripts. */
export function findTags(html: string, name: string): Record<string, string>[] {
  const re = new RegExp(`<${name}\\b([^>]*)>`, "gi");
  return [...withoutNoise(html).matchAll(re)].map((m) => parseAttributes(m[1] ?? ""));
}

function textOf(fragment: string) {
  return decodeEntities(fragment.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(html: string, key: "name" | "property", value: string): string | null {
  const tag = findTags(html, "meta").find((t) => t[key]?.toLowerCase() === value);
  return tag ? (tag.content ?? "").trim() : null;
}

/** Same-origin page links (no hash, no mailto/tel/javascript), deduplicated, in page order. */
export function extractInternalLinks(html: string, pageUrl: string): string[] {
  const base = new URL(pageUrl);
  const seen = new Set<string>();
  for (const a of findTags(html, "a")) {
    const href = a.href?.trim();
    if (!href || href.startsWith("#") || /^(mailto|tel|javascript|data):/i.test(href)) continue;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      continue;
    }
    if (u.origin !== base.origin) continue;
    u.hash = "";
    if (u.href === base.href.replace(/#.*$/, "")) continue;
    seen.add(u.href);
  }
  return [...seen];
}

const cap = (items: string[]) =>
  items.length > MAX_DETAILS
    ? [...items.slice(0, MAX_DETAILS), `…and ${items.length - MAX_DETAILS} more`]
    : items;

const PLACEHOLDER =
  /\b(lorem ipsum|dolor sit amet|placeholder text|dummy text|sample text|TODO|TBD|FIXME)\b|\{\{\s*[\w.]+\s*\}\}|\[(insert|add|your) [^\]]{1,40}\]/gi;

// ---------------------------------------- checks ----------------------------------------

const ok = (code: CheckCode, summary: string, details: string[] = []): CheckOutcome => ({
  code,
  status: "passed",
  summary,
  details,
});
const bad = (code: CheckCode, summary: string, details: string[] = []): CheckOutcome => ({
  code,
  status: "failed",
  summary,
  details: cap(details),
});
const unknown = (code: CheckCode, summary: string): CheckOutcome => ({
  code,
  status: "unavailable",
  summary,
  details: [],
});

/** Every check marked unavailable with one reason — used when the page could not be loaded. */
export function allUnavailable(reason: string, except: CheckOutcome[] = []): CheckOutcome[] {
  const done = new Set(except.map((o) => o.code));
  return [...except, ...CHECK_CODES.filter((c) => !done.has(c)).map((c) => unknown(c, reason))];
}

export function analyzePage(res: PageResponse, links: LinkProbe | null): CheckOutcome[] {
  if (res.status === 401 || res.status === 403)
    return allUnavailable(
      `Staging is login-protected (HTTP ${res.status}); automated checks can't sign in`,
    );
  if (res.status < 200 || res.status >= 300)
    return allUnavailable(`Page didn't load (HTTP ${res.status})`, [
      bad("reachable", `Returned HTTP ${res.status}`, [res.finalUrl]),
    ]);

  const html = res.html;
  const headers = Object.fromEntries(
    Object.entries(res.headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const secure = new URL(res.finalUrl).protocol === "https:";
  const out: CheckOutcome[] = [ok("reachable", `Loaded (HTTP ${res.status})`, [res.finalUrl])];
  const partial = res.truncated
    ? " (page was cut at the size limit; later content not checked)"
    : "";

  // Content and links
  if (!links) out.push(unknown("broken_links", "Links were not checked"));
  else if (links.checked === 0) out.push(ok("broken_links", "No internal links on the page"));
  else if (links.broken.length > 0)
    out.push(
      bad(
        "broken_links",
        `${links.broken.length} of ${links.checked} internal links broken`,
        links.broken.map((b) => `${b.url} — ${b.problem}`),
      ),
    );
  else
    out.push(
      ok(
        "broken_links",
        `All ${links.checked} internal links work` +
          (links.skipped > 0 ? ` (${links.skipped} more not checked)` : ""),
      ),
    );

  const text = textOf(withoutNoise(html).replace(/<head\b[\s\S]*?<\/head\s*>/i, " "));
  const placeholders = [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[0]))];
  out.push(
    placeholders.length > 0
      ? bad(
          "placeholders",
          `Placeholder text found${partial}`,
          placeholders.map((p) => `“${p}”`),
        )
      : ok("placeholders", `No placeholder text found${partial}`),
  );

  // Security
  out.push(
    secure
      ? ok("https", "Served over HTTPS")
      : bad("https", "Served over plain HTTP", [res.finalUrl]),
  );
  if (!secure) out.push(unknown("mixed_content", "Not applicable: the page itself is not HTTPS"));
  else {
    const insecure: string[] = [];
    for (const [tag, attr] of [
      ["script", "src"],
      ["img", "src"],
      ["iframe", "src"],
      ["source", "src"],
      ["video", "src"],
      ["audio", "src"],
      ["link", "href"],
    ] as const) {
      for (const t of findTags(html, tag)) {
        if (tag === "link" && !/stylesheet|icon|preload|manifest/i.test(t.rel ?? "")) continue;
        const v = t[attr]?.trim();
        if (v && /^http:\/\//i.test(v)) insecure.push(v);
      }
    }
    out.push(
      insecure.length > 0
        ? bad("mixed_content", `${insecure.length} resources load over http://`, [
            ...new Set(insecure),
          ])
        : ok("mixed_content", "All resources load securely"),
    );
  }
  const missing: string[] = [];
  if (headers["x-content-type-options"]?.toLowerCase() !== "nosniff")
    missing.push("X-Content-Type-Options: nosniff");
  const csp = headers["content-security-policy"] ?? "";
  if (!headers["x-frame-options"] && !/frame-ancestors/i.test(csp))
    missing.push("X-Frame-Options or CSP frame-ancestors (clickjacking protection)");
  if (secure && !headers["strict-transport-security"]) missing.push("Strict-Transport-Security");
  out.push(
    missing.length > 0
      ? bad("security_headers", `${missing.length} security headers missing`, missing)
      : ok("security_headers", "Key security headers present"),
  );

  // Accessibility basics
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutNoise(html));
  const title = titleMatch ? textOf(titleMatch[1] ?? "") : "";
  out.push(title ? ok("page_title", `“${title}”`) : bad("page_title", "No <title>"));
  const lang = findTags(html, "html")[0]?.lang?.trim();
  out.push(lang ? ok("lang", `lang="${lang}"`) : bad("lang", "<html> has no lang attribute"));
  const imgs = findTags(html, "img");
  const noAlt = imgs.filter((i) => !("alt" in i)).map((i) => i.src ?? "(no src)");
  out.push(
    imgs.length === 0
      ? ok("img_alt", "No images on the page")
      : noAlt.length > 0
        ? bad("img_alt", `${noAlt.length} of ${imgs.length} images have no alt attribute`, noAlt)
        : ok("img_alt", `All ${imgs.length} images have an alt attribute`),
  );

  // Responsive
  const viewport = metaContent(html, "name", "viewport");
  out.push(
    viewport && /width\s*=\s*device-width/i.test(viewport)
      ? ok("viewport", `viewport: ${viewport}`)
      : bad(
          "viewport",
          viewport ? `viewport lacks width=device-width (${viewport})` : "No viewport meta tag",
        ),
  );

  // Server response — deliberately not called Core Web Vitals
  const kb = Math.round(res.bytes / 1024);
  const timing = `Server answered in ${res.elapsedMs} ms · ${kb} KB HTML (not Core Web Vitals)`;
  const slow = res.elapsedMs > SLOW_RESPONSE_MS;
  const big = res.bytes > LARGE_HTML_BYTES;
  out.push(
    slow || big
      ? bad("response", timing, [
          ...(slow ? [`Slower than ${SLOW_RESPONSE_MS} ms`] : []),
          ...(big ? [`HTML larger than ${LARGE_HTML_BYTES / 1024 / 1024} MB`] : []),
        ])
      : ok("response", timing),
  );

  // SEO
  out.push(
    !title
      ? bad("seo_title", "No meta title")
      : title.length < 10 || title.length > 60
        ? bad("seo_title", `${title.length} characters (aim for 10–60)`, [title])
        : ok("seo_title", `${title.length} characters`, [title]),
  );
  const desc = metaContent(html, "name", "description");
  out.push(
    !desc
      ? bad("seo_description", "No meta description")
      : desc.length < 50 || desc.length > 160
        ? bad("seo_description", `${desc.length} characters (aim for 50–160)`, [desc])
        : ok("seo_description", `${desc.length} characters`, [desc]),
  );
  const h1s = [...withoutNoise(html).matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)].map((m) =>
    textOf(m[1] ?? ""),
  );
  out.push(
    h1s.length === 1
      ? ok("seo_h1", `“${h1s[0]}”`)
      : bad("seo_h1", h1s.length === 0 ? "No H1 heading" : `${h1s.length} H1 headings`, h1s),
  );
  const canonical = findTags(html, "link").find((l) =>
    (l.rel ?? "").toLowerCase().split(/\s+/).includes("canonical"),
  )?.href;
  out.push(canonical ? ok("seo_canonical", canonical) : bad("seo_canonical", "No canonical link"));
  const robots = [metaContent(html, "name", "robots"), headers["x-robots-tag"]]
    .filter(Boolean)
    .join(", ");
  out.push(
    /noindex/i.test(robots)
      ? bad(
          "seo_indexing",
          "Search engines blocked (noindex) — fine on staging, remove before launch",
          [robots],
        )
      : ok("seo_indexing", robots ? `robots: ${robots}` : "No noindex"),
  );
  const og = metaContent(html, "property", "og:image");
  out.push(og ? ok("seo_og_image", og) : bad("seo_og_image", "No og:image"));

  return out;
}
