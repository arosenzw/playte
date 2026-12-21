import { describe, expect, it } from "vitest";
import { normalizeDishKey, stripQuantity } from "./normalize";

describe("normalizeDishKey", () => {
  it.each([
    ["Crème Brûlée", "creme brulee"],
    ["2x Pad Thai", "pad thai"],
    ["2 × Pad Thai", "pad thai"],
    ["2 x Pad Thai", "pad thai"],
    ["Mac & Cheese", "mac and cheese"],
    ["Mac+Cheese", "mac and cheese"],
    ["General Tso's Chicken", "general tso s chicken"],
    ["  PAD   THAI ", "pad thai"],
    ["7 Layer Dip", "7 layer dip"],
    ["3 Cheese Pizza", "3 cheese pizza"],
    ["Jalapeño Poppers", "jalapeno poppers"],
  ])("%s → %s", (input, key) => {
    expect(normalizeDishKey(input)).toBe(key);
  });

  it("treats a bare leading number as a quantity only on receipt lines", () => {
    expect(normalizeDishKey("2 PAD THAI", { isReceiptLine: true })).toBe("pad thai");
    expect(normalizeDishKey("2 PAD THAI")).toBe("2 pad thai");
  });

  it("does not strip an x that starts a word", () => {
    expect(normalizeDishKey("Xiao Long Bao")).toBe("xiao long bao");
  });
});

describe("normalizeDishKey quantity edge cases", () => {
  it("does not treat a size like 2XL as a quantity", () => {
    expect(normalizeDishKey("2XL Burrito")).toBe("2xl burrito");
  });
  it("strips 2×Pad Thai with no space", () => {
    expect(normalizeDishKey("2×Pad Thai")).toBe("pad thai");
  });
});

describe("stripQuantity", () => {
  it("drops a quantity from the shown name, keeping its case", () => {
    expect(stripQuantity("2x Pad Thai")).toBe("Pad Thai");
    expect(stripQuantity("2 PAD THAI", { isReceiptLine: true })).toBe("PAD THAI");
    expect(stripQuantity("7 Layer Dip")).toBe("7 Layer Dip");
    expect(stripQuantity("2XL Burrito")).toBe("2XL Burrito");
  });
});
