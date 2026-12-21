// The dish page's list (phone side, pure). Every dish carries what's needed to link it
// to a menu item on save (§4); the list never holds two dishes with the same key.
import { MAX_DISH_NAME_LENGTH, MAX_DISHES } from "@/lib/dishLimits";
import { normalizeDishKey } from "./normalize";
import type { Category } from "./scanSchema";

export type DishSource = "photo_menu" | "photo_receipt" | "website" | "manual";

export interface DishEntry {
  id: string;
  name: string;
  menuItemId: string | null;
  category: Category | null;
  source: DishSource;
}

export type NewDish = Omit<DishEntry, "id">;

let nextId = 0;
const newId = () => `d${++nextId}`;

/** Trims, collapses spaces and caps a typed name. Null when empty. */
export function cleanTypedName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim().slice(0, MAX_DISH_NAME_LENGTH).trim();
  return name && normalizeDishKey(name) ? name : null;
}

export function dishKey(name: string): string {
  return normalizeDishKey(name);
}

/** Adds dishes in order, skipping duplicates (by key) and anything past MAX_DISHES. */
export function addDishes(list: DishEntry[], incoming: NewDish[]): { list: DishEntry[]; added: number; skipped: number } {
  const keys = new Set(list.map((d) => dishKey(d.name)));
  const out = [...list];
  let skipped = 0;
  for (const dish of incoming) {
    const key = dishKey(dish.name);
    if (!key || keys.has(key) || out.length >= MAX_DISHES) {
      skipped++;
      continue;
    }
    keys.add(key);
    out.push({ ...dish, id: newId() });
  }
  return { list: out, added: out.length - list.length, skipped };
}

/**
 * Renames a dish. A new name clears menuItemId, so it's matched again on save (rule 13).
 * Returns null when the name is empty or would duplicate another dish.
 */
export function renameDish(list: DishEntry[], id: string, raw: string): DishEntry[] | null {
  const name = cleanTypedName(raw);
  if (!name) return null;
  const dish = list.find((d) => d.id === id);
  if (!dish) return null;
  if (name === dish.name) return list;
  const key = dishKey(name);
  if (list.some((d) => d.id !== id && dishKey(d.name) === key)) return null;
  return list.map((d) => (d.id === id ? { ...d, name, menuItemId: null, source: "manual" } : d));
}

export function removeDish(list: DishEntry[], id: string): DishEntry[] {
  return list.filter((d) => d.id !== id);
}

/** The POST /dishes body entries. */
export function toDishPayload(list: DishEntry[]) {
  return list.map((d) => ({
    name: d.name,
    menuItemId: d.menuItemId,
    ...(d.category ? { category: d.category } : {}),
    source: d.source,
  }));
}
