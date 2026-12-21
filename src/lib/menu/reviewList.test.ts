import { describe, expect, it } from "vitest";
import { addDishes, type NewDish } from "./dishList";
import {
  addButtonState,
  addTypedRow,
  applyItem,
  checkedAsDishes,
  filterRows,
  renameRow,
  resetRows,
  toggleRow,
  type ReviewRow,
} from "./reviewList";
import type { ImportItem } from "./scanSchema";

const menu = (name: string, extra: Partial<ImportItem> = {}): ImportItem => ({
  name,
  category: "main",
  menuItemId: null,
  preselected: false,
  sourceKind: "menu",
  ...extra,
});

function rowsOf(...items: ImportItem[]): ReviewRow[] {
  return items.reduce(applyItem, [] as ReviewRow[]);
}

describe("review list", () => {
  it("adds streamed items; a receipt line for the same dish checks the menu row", () => {
    const rows = rowsOf(menu("Pad Thai"), menu("Green Curry"), menu("pad thai", { preselected: true, sourceKind: "receipt" }));
    expect(rows.map((r) => [r.name, r.checked, r.sourceKind])).toEqual([
      ["Pad Thai", true, "receipt"],
      ["Green Curry", false, "menu"],
    ]);
  });

  it("reset drops streamed rows but keeps what the host typed", () => {
    const rows = addTypedRow(rowsOf(menu("Pad Thai")), "Bread")!.rows;
    expect(resetRows(rows).map((r) => r.name)).toEqual(["Bread"]);
  });

  it("typing a dish already listed checks it instead of adding it again", () => {
    const rows = rowsOf(menu("Pad Thai"));
    const res = addTypedRow(rows, "PAD THAI")!;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].checked).toBe(true);
    expect(res.rowId).toBe(rows[0].id);
    expect(addTypedRow(rows, "  ")).toBeNull();
  });

  it("renames, toggles and filters", () => {
    let rows = rowsOf(menu("Pad Thai", { menuItemId: "m1" }), menu("Green Curry"));
    rows = renameRow(rows, rows[0].id, "Pad See Ew")!;
    expect(rows[0]).toMatchObject({ name: "Pad See Ew", key: "pad see ew", menuItemId: null });
    expect(renameRow(rows, rows[0].id, "green curry")).toBeNull();
    rows = toggleRow(rows, rows[1].id);
    expect(rows[1].checked).toBe(true);
    expect(filterRows(rows, "curr").map((r) => r.name)).toEqual(["Green Curry"]);
  });

  it("turns checked rows into dishes with the right source, skipping ones already added", () => {
    let rows = rowsOf(
      menu("Pad Thai", { preselected: true, sourceKind: "receipt", menuItemId: "m1" }),
      menu("Spring Rolls", { preselected: true, category: "appetizer" })
    );
    rows = addTypedRow(rows, "Bread")!.rows;
    const current = addDishes([], [{ name: "Spring Rolls", menuItemId: null, category: null, source: "manual" }]).list;
    expect(checkedAsDishes(rows, "photo", current)).toEqual([
      { name: "Pad Thai", menuItemId: "m1", category: "main", source: "photo_receipt" },
      { name: "Bread", menuItemId: null, category: "other", source: "manual" },
    ]);
    expect(checkedAsDishes(rows, "website", [])[1].source).toBe("website");
  });

  it("the add button says how many to uncheck past 20 dishes", () => {
    const current = addDishes(
      [],
      Array.from({ length: 18 }, (_, i): NewDish => ({ name: `Dish ${i}`, menuItemId: null, category: null, source: "manual" }))
    ).list;
    const rows = rowsOf(...["A", "B", "C", "D"].map((n) => menu(n, { preselected: true })));
    expect(addButtonState(rows, "photo", current)).toEqual({ n: 4, over: 2, short: 0, enabled: false });
    expect(addButtonState([], "photo", current)).toEqual({ n: 0, over: 0, short: 0, enabled: false });
    expect(addButtonState(rows.slice(0, 2), "photo", current).enabled).toBe(true);
  });

  it("the add button stays off until the list would have the minimum 3 dishes", () => {
    const two = rowsOf(menu("A", { preselected: true }), menu("B", { preselected: true }));
    expect(addButtonState(two, "photo", [])).toMatchObject({ n: 2, short: 1, enabled: false });
    const current = addDishes([], [{ name: "Bread", menuItemId: null, category: null, source: "manual" }]).list;
    expect(addButtonState(two, "photo", current)).toMatchObject({ n: 2, short: 0, enabled: true });
  });
});
