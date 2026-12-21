import { describe, expect, it } from "vitest";
import { suggestItems, type KnownMenuItem } from "./suggest";

const item = (name: string, timesUsed = 0): KnownMenuItem => ({ id: name, name, category: "main", timesUsed, onCurrentMenu: true });
const known = [item("Pad Thai", 2), item("Thai Iced Tea", 9), item("Green Curry", 5), item("Thai Basil Fried Rice", 1)];

describe("suggestItems", () => {
  it("puts names starting with the typed text first, then the most used", () => {
    expect(suggestItems(known, "thai").map((i) => i.name)).toEqual(["Thai Iced Tea", "Thai Basil Fried Rice", "Pad Thai"]);
  });
  it("ignores case and punctuation, leaves out dishes already listed, and caps the count", () => {
    expect(suggestItems(known, "PAD-th").map((i) => i.name)).toEqual(["Pad Thai"]);
    expect(suggestItems(known, "thai", { exclude: new Set(["pad thai"]) })).toHaveLength(2);
    expect(suggestItems(known, "a", { limit: 2 })).toHaveLength(2);
    expect(suggestItems(known, "  ")).toEqual([]);
  });
});
