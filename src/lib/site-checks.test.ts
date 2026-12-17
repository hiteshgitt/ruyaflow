import { describe, expect, it } from "vitest";
import {
  CHECK_CODES,
  type CheckOutcome,
  type PageResponse,
  analyzePage,
  extractInternalLinks,
  findTags,
} from "./site-checks";

const GOOD = `<!doctype html><html lang="en"><head>
<title>Pricing plans for growing agencies</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Compare RuyaFlow plans and pick the one that fits how your agency delivers websites.">
<link rel="canonical" href="https://example.com/pricing">
<meta property="og:image" content="https://example.com/og.png">
<link rel="stylesheet" href="/app.css">
</head><body><h1>Pricing</h1><img src="/a.png" alt=""><a href="/about">About</a>
<script>var s = "lorem ipsum"; // not visible</script></body></html>`;

const SECURE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
};

function res(p: Partial<PageResponse> = {}): PageResponse {
  return {
    finalUrl: "https://example.com/pricing",
    status: 200,
    headers: SECURE_HEADERS,
    html: GOOD,
    elapsedMs: 120,
    bytes: GOOD.length,
    truncated: false,
    ...p,
  };
}
const links = { checked: 1, skipped: 0, broken: [] };
const byCode = (out: CheckOutcome[]) => Object.fromEntries(out.map((o) => [o.code, o]));

describe("analyzePage", () => {
  it("passes every check on a well-formed secure page and reports each code once", () => {
    const out = analyzePage(res(), links);
    expect(out.map((o) => o.code).sort()).toEqual([...CHECK_CODES].sort());
    expect(out.filter((o) => o.status !== "passed")).toEqual([]);
  });

  it("marks everything unavailable, not failed, when staging is login-protected", () => {
    const out = analyzePage(res({ status: 401 }), links);
    expect(out).toHaveLength(CHECK_CODES.length);
    expect(out.every((o) => o.status === "unavailable")).toBe(true);
    expect(out[0]?.summary).toMatch(/login-protected/);
  });

  it("fails 'page loads' on a 404 and leaves the rest unavailable", () => {
    const c = byCode(analyzePage(res({ status: 404 }), links));
    expect(c.reachable?.status).toBe("failed");
    expect(c.seo_title?.status).toBe("unavailable");
  });

  it("reports what is missing on a bare page", () => {
    const html = `<html><body><h1>A</h1><h1>B</h1><img src="/x.png"><p>Lorem ipsum dolor sit amet {{ name }}</p></body></html>`;
    const c = byCode(
      analyzePage(res({ html, headers: {}, finalUrl: "http://example.com/" }), null),
    );
    expect(c.https?.status).toBe("failed");
    expect(c.mixed_content?.status).toBe("unavailable");
    expect(c.broken_links?.status).toBe("unavailable");
    expect(c.lang?.status).toBe("failed");
    expect(c.page_title?.status).toBe("failed");
    expect(c.img_alt?.details).toEqual(["/x.png"]);
    expect(c.viewport?.status).toBe("failed");
    expect(c.seo_h1?.summary).toBe("2 H1 headings");
    expect(c.placeholders?.details).toEqual(["“Lorem ipsum”", "“dolor sit amet”", "“{{ name }}”"]);
    expect(c.security_headers?.details).toHaveLength(2);
  });

  it("ignores placeholder words in scripts and comments", () => {
    const c = byCode(analyzePage(res({ html: GOOD + "<!-- TODO -->" }), links));
    expect(c.placeholders?.status).toBe("passed");
  });

  it("flags http:// resources on an https page, but not plain links", () => {
    const html = GOOD.replace(
      "</body>",
      `<img src="http://cdn.example.com/a.png" alt="a"><a href="http://other.com">x</a></body>`,
    );
    const c = byCode(analyzePage(res({ html }), links));
    expect(c.mixed_content?.details).toEqual(["http://cdn.example.com/a.png"]);
  });

  it("flags noindex from the meta tag or the X-Robots-Tag header", () => {
    const meta = GOOD.replace("<title>", `<meta name="robots" content="noindex,nofollow"><title>`);
    expect(byCode(analyzePage(res({ html: meta }), links)).seo_indexing?.status).toBe("failed");
    const header = res({ headers: { ...SECURE_HEADERS, "x-robots-tag": "noindex" } });
    expect(byCode(analyzePage(header, links)).seo_indexing?.status).toBe("failed");
  });

  it("reports slow responses and broken links with specifics", () => {
    const c = byCode(
      analyzePage(res({ elapsedMs: 2500 }), {
        checked: 3,
        skipped: 4,
        broken: [{ url: "https://example.com/old", problem: "HTTP 404" }],
      }),
    );
    expect(c.response?.status).toBe("failed");
    expect(c.response?.summary).toMatch(/not Core Web Vitals/);
    expect(c.broken_links?.summary).toBe("1 of 3 internal links broken");
    expect(c.broken_links?.details).toEqual(["https://example.com/old — HTTP 404"]);
  });

  it("caps long detail lists", () => {
    const imgs = Array.from({ length: 30 }, (_, i) => `<img src="/${i}.png">`).join("");
    const c = byCode(analyzePage(res({ html: GOOD.replace("</body>", `${imgs}</body>`) }), links));
    expect(c.img_alt?.details).toHaveLength(16);
    expect(c.img_alt?.details.at(-1)).toBe("…and 15 more");
  });
});

describe("html helpers", () => {
  it("parses quoted, unquoted and valueless attributes", () => {
    expect(findTags(`<img src=/a.png alt data-x='1 &amp; 2'>`, "img")).toEqual([
      { src: "/a.png", alt: "", "data-x": "1 & 2" },
    ]);
  });

  it("extracts same-origin links only, without hashes or duplicates", () => {
    const html = `<a href="/a#top">1</a><a href="/a">2</a><a href="https://other.com/">3</a>
      <a href="mailto:x@y.z">4</a><a href="#s">5</a><a href="b?x=1">6</a><a href="/pricing">self</a>`;
    expect(extractInternalLinks(html, "https://example.com/pricing")).toEqual([
      "https://example.com/a",
      "https://example.com/b?x=1",
    ]);
  });
});
