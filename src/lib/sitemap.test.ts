import { describe, expect, it } from "vitest";
import { findDuplicatePages, parseSitemap } from "./sitemap";

describe("parseSitemap", () => {
  it("reads name, path and section, skipping blank lines", () => {
    expect(parseSitemap("Home | / | Core\n\n  About us |/about\nPricing")).toEqual([
      { name: "Home", path: "/", section: "Core" },
      { name: "About us", path: "/about" },
      { name: "Pricing" },
    ]);
  });

  it("drops lines without a name", () => {
    expect(parseSitemap(" | /orphan\n   ")).toEqual([]);
  });

  it("caps field lengths", () => {
    const [row] = parseSitemap(`${"x".repeat(300)} | /${"p".repeat(600)}`);
    expect(row?.name).toHaveLength(200);
    expect(row?.path).toHaveLength(500);
  });
});

describe("findDuplicatePages", () => {
  const existing = [
    { key: "PG-001", name: "Careers", path: "/careers" },
    { key: "PG-002", name: "About us", path: null },
  ];

  it("matches existing names regardless of case and spacing", () => {
    const [dup] = findDuplicatePages(existing, [{ name: "  careers " }]);
    expect(dup).toMatchObject({ on: "name", existing: { key: "PG-001" } });
    expect(findDuplicatePages(existing, [{ name: "about   US" }])[0]?.existing?.key).toBe("PG-002");
  });

  it("matches existing paths ignoring trailing slash and case", () => {
    const [dup] = findDuplicatePages(existing, [{ name: "Jobs", path: "/Careers/" }]);
    expect(dup).toMatchObject({ on: "path", existing: { key: "PG-001" } });
  });

  it("flags repeats inside the pasted list", () => {
    const dups = findDuplicatePages(
      [],
      [
        { name: "Blog" },
        { name: "Team", path: "/team" },
        { name: "blog" },
        { name: "Crew", path: "team" },
      ],
    );
    expect(dups.map((d) => [d.name, d.on, d.existing])).toEqual([
      ["blog", "name", null],
      ["Crew", "path", null],
    ]);
  });

  it("lets genuinely different pages through", () => {
    expect(
      findDuplicatePages(existing, [{ name: "Careers detail", path: "/careers/engineer" }]),
    ).toEqual([]);
  });
});
