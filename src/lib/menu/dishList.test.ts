import { describe, expect, it } from "vitest";
import { addDishes, cleanTypedName, removeDish, renameDish, toDishPayload, type NewDish } from "./dishList";

const typed = (name: string): NewDish => ({ name, menuItemId: null, category: null, source: "manual" });

describe("dish list", () => {
  it("adds in order and skips duplicates by key", () => {
    const { list, added, skipped } = addDishes([], [typed("Pad Thai"), typed("pad-thai"), typed("Green Curry")]);
    expect(list.map((d) => d.name)).toEqual(["Pad Thai", "Green Curry"]);
    expect([added, skipped]).toEqual([2, 1]);
    expect(addDishes(list, [typed("PAD THAI")]).added).toBe(0);
  });

  it("stops at 20 dishes", () => {
    const many = Array.from({ length: 25 }, (_, i) => typed(`Dish ${i}`));
    const { list, skipped } = addDishes([], many);
    expect(list).toHaveLength(20);
    expect(skipped).toBe(5);
  });

  it("renaming clears the menu item link; empty or duplicate names are refused", () => {
    const { list } = addDishes([], [
      { name: "Pad Thai", menuItemId: "m1", category: "main", source: "website" },
      typed("Green Curry"),
    ]);
    const renamed = renameDish(list, list[0].id, "  Chicken  Pad Thai ")!;
    expect(renamed[0]).toMatchObject({ name: "Chicken Pad Thai", menuItemId: null, source: "manual" });
    expect(renameDish(list, list[0].id, "Pad Thai")).toBe(list);
    expect(renameDish(list, list[0].id, "   ")).toBeNull();
    expect(renameDish(list, list[0].id, "green curry")).toBeNull();
  });

  it("removes and builds the POST body", () => {
    const { list } = addDishes([], [{ name: "Tea", menuItemId: "m2", category: "drink", source: "photo_receipt" }, typed("Bread")]);
    expect(toDishPayload(removeDish(list, list[1].id))).toEqual([
      { name: "Tea", menuItemId: "m2", category: "drink", source: "photo_receipt" },
    ]);
    expect(toDishPayload([list[1]])).toEqual([{ name: "Bread", menuItemId: null, source: "manual" }]);
  });

  it("cleans typed names", () => {
    expect(cleanTypedName("  a   b ")).toBe("a b");
    expect(cleanTypedName("!!!")).toBeNull();
    expect(cleanTypedName("x".repeat(200))).toHaveLength(150);
  });
});
