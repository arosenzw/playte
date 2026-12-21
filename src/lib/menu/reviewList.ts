// The review sheet's rows (phone side, pure): items stream in, the host checks,
// renames and adds their own, then the checked rows become dishes.
import { MAX_DISHES, MIN_DISHES } from "@/lib/dishLimits";
import { cleanTypedName, dishKey, type DishEntry, type DishSource, type NewDish } from "./dishList";
import type { Category, ImportItem } from "./scanSchema";

export type ImportOrigin = "website" | "photo";

export interface ReviewRow {
  id: string;
  key: string;
  name: string;
  category: Category;
  menuItemId: string | null;
  checked: boolean;
  sourceKind: "receipt" | "menu" | "typed";
}

let nextId = 0;
const newId = () => `r${++nextId}`;

/** Adds a streamed item, or upgrades the row with the same key (a receipt line preselects it). */
export function applyItem(rows: ReviewRow[], item: ImportItem): ReviewRow[] {
  const key = dishKey(item.name);
  if (!key) return rows;
  const i = rows.findIndex((r) => r.key === key);
  if (i >= 0) {
    if (!item.preselected) return rows;
    const copy = [...rows];
    copy[i] = { ...copy[i], checked: true, sourceKind: copy[i].sourceKind === "typed" ? "typed" : item.sourceKind };
    return copy;
  }
  return [
    ...rows,
    {
      id: newId(),
      key,
      name: item.name,
      category: item.category,
      menuItemId: item.menuItemId,
      checked: item.preselected,
      sourceKind: item.sourceKind,
    },
  ];
}

/** A `reset` event: the stream starts over. Rows the host typed stay. */
export function resetRows(rows: ReviewRow[]): ReviewRow[] {
  return rows.filter((r) => r.sourceKind === "typed");
}

/**
 * "not on the list? add it". A row with the same key is checked instead of duplicated.
 * Returns the id of the row to scroll to, or null when the name is empty.
 */
export function addTypedRow(rows: ReviewRow[], raw: string): { rows: ReviewRow[]; rowId: string } | null {
  const name = cleanTypedName(raw);
  if (!name) return null;
  const key = dishKey(name);
  const existing = rows.find((r) => r.key === key);
  if (existing) {
    return { rows: rows.map((r) => (r.id === existing.id ? { ...r, checked: true } : r)), rowId: existing.id };
  }
  const row: ReviewRow = { id: newId(), key, name, category: "other", menuItemId: null, checked: true, sourceKind: "typed" };
  return { rows: [...rows, row], rowId: row.id };
}

export function toggleRow(rows: ReviewRow[], id: string): ReviewRow[] {
  return rows.map((r) => (r.id === id ? { ...r, checked: !r.checked } : r));
}

/** Renames a row; it keeps its place. A new name clears menuItemId (rule 13). Null if invalid. */
export function renameRow(rows: ReviewRow[], id: string, raw: string): ReviewRow[] | null {
  const name = cleanTypedName(raw);
  if (!name) return null;
  const row = rows.find((r) => r.id === id);
  if (!row) return null;
  if (row.name === name) return rows;
  const key = dishKey(name);
  if (rows.some((r) => r.id !== id && r.key === key)) return null;
  return rows.map((r) => (r.id === id ? { ...r, name, key, menuItemId: null } : r));
}

/** Rows whose name or key contains the search text. */
export function filterRows(rows: ReviewRow[], search: string): ReviewRow[] {
  const q = dishKey(search);
  if (!q) return rows;
  return rows.filter((r) => r.key.includes(q));
}

function sourceOf(row: ReviewRow, origin: ImportOrigin): DishSource {
  if (row.sourceKind === "typed") return "manual";
  if (origin === "website") return "website";
  return row.sourceKind === "receipt" ? "photo_receipt" : "photo_menu";
}

/** The checked rows as dishes, leaving out any already on the page's list. */
export function checkedAsDishes(rows: ReviewRow[], origin: ImportOrigin, current: DishEntry[]): NewDish[] {
  const have = new Set(current.map((d) => dishKey(d.name)));
  return rows
    .filter((r) => r.checked && !have.has(r.key))
    .map((r) => ({ name: r.name, menuItemId: r.menuItemId, category: r.category, source: sourceOf(r, origin) }));
}

/**
 * The footer button: how many would be added, how many to uncheck to stay within MAX_DISHES,
 * and how many more are needed to reach MIN_DISHES (counting dishes already on the list).
 */
export function addButtonState(rows: ReviewRow[], origin: ImportOrigin, current: DishEntry[]) {
  const n = checkedAsDishes(rows, origin, current).length;
  const over = Math.max(0, current.length + n - MAX_DISHES);
  const short = Math.max(0, MIN_DISHES - (current.length + n));
  return { n, over, short, enabled: n > 0 && over === 0 && short === 0 };
}
