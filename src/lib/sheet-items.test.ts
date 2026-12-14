import { describe, expect, it } from "vitest";
import { withoutId } from "./sheet-items";

const martial = [
  { id: "martial-1", name: "Martial Arts" },
  { id: "martial-2", name: "Martial Arts" },
  { id: "staff", name: "Judge's Edge — Staff" },
];

describe("withoutId", () => {
  it("drops one of two identical names and leaves the other id", () => {
    expect(withoutId(martial, "martial-1")).toEqual([
      { id: "martial-2", name: "Martial Arts" },
      { id: "staff", name: "Judge's Edge — Staff" },
    ]);
    expect(withoutId(martial, "martial-2").map((item) => item.id)).toEqual(["martial-1", "staff"]);
  });

  it("drops only the row you point at when two entries share an id", () => {
    const doubled = [
      { id: "same", name: "Martial Arts" },
      { id: "same", name: "Martial Arts" },
    ];
    expect(withoutId(doubled, "same")[0]).toBe(doubled[1]);
    expect(withoutId(doubled, "same", 0)[0]).toBe(doubled[1]);
    expect(withoutId(doubled, "same", 1)[0]).toBe(doubled[0]);
    expect(withoutId(martial, "martial-2", 0).map((item) => item.id)).toEqual(["martial-1", "staff"]);
  });

  it("returns the same list when the id is not there", () => {
    expect(withoutId(martial, "missing")).toBe(martial);
  });
});
