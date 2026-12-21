import { describe, expect, it } from "vitest";
import {
  cleanDishName,
  groupByCategory,
  indexKnownItems,
  merchantMismatch,
  overallKind,
  postprocessItems,
} from "./postprocess";
import type { ScanItem } from "./scanSchema";

const known = indexKnownItems([
  { id: "mi-1", name: "Chicken Pad Thai", normalizedKey: "chicken pad thai" },
  { id: "mi-2", name: "Spring Rolls", normalizedKey: "spring rolls" },
]);

const item = (name: string, extra: Partial<ScanItem> = {}): ScanItem => ({
  name,
  category: "main",
  sourceKind: "receipt",
  matchedKnownName: null,
  ...extra,
});

describe("postprocessItems", () => {
  it("handles the spec's worked example", () => {
    const out = postprocessItems(
      [
        item("Chicken Pad Thai", { matchedKnownName: "Chicken Pad Thai" }),
        item("Thai Iced Tea", { category: "drink" }),
        item("Spring Rolls", { category: "appetizer", matchedKnownName: "Spring Rolls" }),
      ],
      known
    );
    expect(out.map((i) => [i.name, i.menuItemId, i.preselected])).toEqual([
      ["Chicken Pad Thai", "mi-1", true],
      ["Thai Iced Tea", null, true],
      ["Spring Rolls", "mi-2", true],
    ]);
  });

  it("links by key when Claude doesn't name the match, using the known name", () => {
    const [out] = postprocessItems([item("chicken pad-thai")], known);
    expect(out.menuItemId).toBe("mi-1");
    expect(out.name).toBe("Chicken Pad Thai");
  });

  it("ignores a matchedKnownName that isn't in the list", () => {
    const [out] = postprocessItems([item("Larb", { matchedKnownName: "Made Up" })], known);
    expect(out.menuItemId).toBeNull();
  });

  it("merges a dish printed on two pages of one upload", () => {
    const out = postprocessItems(
      [item("Green Curry", { sourceKind: "menu" }), item("Green Curry", { sourceKind: "menu" })],
      known
    );
    expect(out).toHaveLength(1);
  });

  it("menu + receipt: the receipt wins so the dish stays preselected", () => {
    const out = postprocessItems(
      [item("Green Curry", { sourceKind: "menu" }), item("GREEN CURRY", { sourceKind: "receipt" })],
      known
    );
    expect(out).toHaveLength(1);
    expect(out[0].preselected).toBe(true);
    expect(out[0].name).toBe("Green Curry");
  });

  it("menu items start unchecked", () => {
    expect(postprocessItems([item("Larb", { sourceKind: "menu" })], known)[0].preselected).toBe(false);
  });

  it("drops empty names and names with URLs", () => {
    expect(postprocessItems([item("   "), item("Visit www.evil.com"), item("Larb")], known)).toHaveLength(1);
  });
});

describe("cleanDishName", () => {
  it("cuts names over 150 characters at a word boundary", () => {
    const long = ("word ".repeat(40)).trim(); // 199 chars
    const out = cleanDishName(long)!;
    expect(out.length).toBeLessThanOrEqual(150);
    expect(out.endsWith("word")).toBe(true);
  });
  it("collapses whitespace", () => expect(cleanDishName("  Pad   Thai ")).toBe("Pad Thai"));
});

describe("overallKind", () => {
  it("none with no items", () => expect(overallKind([{ kind: "receipt", merchantName: null }], 0)).toBe("none"));
  it("receipt", () => expect(overallKind([{ kind: "receipt", merchantName: null }], 2)).toBe("receipt"));
  it("menu", () => expect(overallKind([{ kind: "menu", merchantName: null }], 2)).toBe("menu"));
  it("mixed", () =>
    expect(
      overallKind(
        [
          { kind: "menu", merchantName: null },
          { kind: "receipt", merchantName: null },
        ],
        2
      )
    ).toBe("mixed"));
});

describe("merchantMismatch", () => {
  it("THAI BASIL LLC vs Thai Basil → no mismatch", () => {
    expect(merchantMismatch([{ kind: "receipt", merchantName: "THAI BASIL LLC" }], "Thai Basil")).toBe(false);
  });
  it("JOE'S PIZZA vs Thai Basil → mismatch", () => {
    expect(merchantMismatch([{ kind: "receipt", merchantName: "JOE'S PIZZA" }], "Thai Basil")).toBe(true);
  });
  it("ignores generic words like grill", () => {
    expect(merchantMismatch([{ kind: "receipt", merchantName: "The Grill" }], "Thai Grill")).toBe(false);
  });
  it("no merchant name → no mismatch", () => {
    expect(merchantMismatch([{ kind: "menu", merchantName: null }], "Thai Basil")).toBe(false);
  });
});

describe("groupByCategory", () => {
  it("uses the fixed category order and keeps arrival order within a group", () => {
    const groups = groupByCategory([
      { name: "a", category: "drink" as const },
      { name: "b", category: "main" as const },
      { name: "c", category: "appetizer" as const },
      { name: "d", category: "main" as const },
    ]);
    expect(groups.map((g) => [g.category, g.items.map((i) => i.name)])).toEqual([
      ["appetizer", ["c"]],
      ["main", ["b", "d"]],
      ["drink", ["a"]],
    ]);
  });
});
