import { describe, expect, it } from "vitest";
import { describeSpot, fractionWithin, pinNumbers } from "./review-pins";

describe("review pins", () => {
  it("numbers pins per screenshot in posting order", () => {
    const n = pinNumbers([
      { id: "a", pin: { screenshotId: "s1" } },
      { id: "b", pin: null },
      { id: "c", pin: { screenshotId: "s2" } },
      { id: "d", pin: { screenshotId: "s1" } },
    ]);
    expect([...n.entries()]).toEqual([
      ["a", 1],
      ["c", 1],
      ["d", 2],
    ]);
  });

  it("turns a click into a clamped fraction of the image", () => {
    const rect = { left: 100, top: 50, width: 200, height: 100 };
    expect(fractionWithin(rect, 150, 75)).toEqual({ x: 0.25, y: 0.25 });
    expect(fractionWithin(rect, 999, 0)).toEqual({ x: 1, y: 0 });
    expect(fractionWithin({ ...rect, width: 0 }, 150, 75).x).toBe(0.5);
  });

  it("describes a spot in words", () => {
    expect(describeSpot(0.1, 0.1)).toBe("top left");
    expect(describeSpot(0.5, 0.5)).toBe("centre");
    expect(describeSpot(0.9, 0.5)).toBe("middle right");
  });
});
