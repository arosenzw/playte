// §4 of docs/specs/dish-import.md: link each saved dish to a canonical menu item.
import type { Prisma } from "@prisma/client";
import { MAX_DISH_NAME_LENGTH } from "@/lib/dishLimits";
import { normalizeDishKey } from "./normalize";
import { CATEGORIES, type Category } from "./scanSchema";

export const DISH_SOURCES = ["photo_menu", "photo_receipt", "website", "manual"] as const;
export type DishSource = (typeof DISH_SOURCES)[number];

export interface DishInput {
  name: string;
  menuItemId?: string | null;
  category?: Category;
  source?: DishSource;
}

/** Accepts the route body's `dishes` entries: a plain string or an object. Returns null if invalid. */
export function parseDishInput(raw: unknown): DishInput | null {
  if (typeof raw === "string") {
    const name = raw.trim();
    return name ? { name: name.slice(0, MAX_DISH_NAME_LENGTH), source: "manual" } : null;
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.name !== "string" || !o.name.trim()) return null;
  return {
    name: o.name.trim().slice(0, MAX_DISH_NAME_LENGTH),
    menuItemId: typeof o.menuItemId === "string" ? o.menuItemId : null,
    category: CATEGORIES.includes(o.category as Category) ? (o.category as Category) : undefined,
    source: DISH_SOURCES.includes(o.source as DishSource) ? (o.source as DishSource) : "manual",
  };
}

type Tx = Pick<Prisma.TransactionClient, "menuItem">;

/** Finds or creates the menu item for one dish and counts the use. Returns its id and canonical name. */
export async function linkMenuItem(
  tx: Tx,
  restaurantId: string,
  dish: DishInput
): Promise<{ menuItemId: string; name: string }> {
  // 1. A given id that belongs to this restaurant wins.
  if (dish.menuItemId) {
    const byId = await tx.menuItem.findFirst({ where: { id: dish.menuItemId, restaurantId } });
    if (byId) {
      await tx.menuItem.update({ where: { id: byId.id }, data: { timesUsed: { increment: 1 } } });
      return { menuItemId: byId.id, name: byId.name };
    }
  }
  // 2–3. Match by key, or create. upsert keeps two games saving the same new dish safe.
  const key = normalizeDishKey(dish.name, { isReceiptLine: dish.source === "photo_receipt" }) || dish.name.toLowerCase();
  const item = await tx.menuItem.upsert({
    where: { uq_menu_items_restaurant_key: { restaurantId, normalizedKey: key } },
    create: {
      restaurantId,
      name: dish.name,
      normalizedKey: key,
      category: dish.category ?? "other",
      source: dish.source ?? "manual",
      timesUsed: 1,
    },
    update: { timesUsed: { increment: 1 } },
  });
  // 4. The dish shows the canonical name.
  return { menuItemId: item.id, name: item.name };
}
