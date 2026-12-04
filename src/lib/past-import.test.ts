import { describe, expect, it } from "vitest";
import {
  fieldFor,
  parseCsv,
  parseDay,
  parseHours,
  parseStage,
  rowsFromJson,
  rowsFromTable,
} from "./past-import";

describe("CSV", () => {
  it("reads quotes, commas, newlines and Excel's semicolons", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
    ]);
    expect(parseCsv("﻿Project;Page\nAcme;Home")).toEqual([
      ["Project", "Page"],
      ["Acme", "Home"],
    ]);
    expect(parseCsv("Project\tPage\nAcme\tHome")[1]).toEqual(["Acme", "Home"]);
  });

  it("matches headers loosely and reports the rest", () => {
    expect(fieldFor("Page name")).toBe("page");
    expect(fieldFor("Developer email")).toBe("developer");
    expect(fieldFor("Dev hours")).toBe("devHours");
    const r = rowsFromTable([
      ["Project", "Page", "Mood"],
      ["Acme", "Home", "happy"],
      ["", "Orphan", ""],
    ]);
    expect(r.rows).toEqual([{ project: "Acme", page: "Home" }]);
    expect(r.unknownColumns).toEqual(["Mood"]);
    expect(rowsFromTable([["Page"], ["Home"]]).problems[0]).toMatch(/Project/);
  });
});

describe("JSON", () => {
  it("takes flat rows or projects with pages", () => {
    expect(rowsFromJson('[{"project":"Acme","page":"Home"}]').rows).toEqual([
      { project: "Acme", page: "Home" },
    ]);
    const nested = rowsFromJson(
      '{"projects":[{"name":"Acme","client":"A Co","pages":[{"name":"Home","url":"/"},{"name":"About"}]},{"name":"Empty","pages":[]}]}',
    );
    expect(nested.rows).toEqual([
      { project: "Acme", client: "A Co", page: "Home", url: "/" },
      { project: "Acme", client: "A Co", page: "About" },
      { project: "Empty" },
    ]);
    expect(rowsFromJson("{oops").problems[0]).toMatch(/valid JSON/);
  });
});

describe("values", () => {
  it("hours in the shapes people write", () => {
    expect(parseHours("2.5")).toBe(150);
    expect(parseHours("2,5")).toBe(150);
    expect(parseHours("2h 30m")).toBe(150);
    expect(parseHours("90m")).toBe(90);
    expect(parseHours("1:15")).toBe(75);
    expect(parseHours("lots")).toBeNull();
  });

  it("dates are day-first or ISO, and must exist", () => {
    expect(parseDay("31/12/2025")).toBe("2025-12-31");
    expect(parseDay("2025-03-01")).toBe("2025-03-01");
    expect(parseDay("5 Mar 2025")).toBe("2025-03-05");
    expect(parseDay("31/02/2025")).toBeNull();
    expect(parseDay("soon")).toBeNull();
  });

  it("stages default to done for past work", () => {
    expect(parseStage("")).toBe("done");
    expect(parseStage("Live")).toBe("done");
    expect(parseStage("in progress")).toBe("development");
    expect(parseStage("whenever")).toBeNull();
  });
});
