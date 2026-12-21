// §3 of docs/specs/dish-import.md: clean, link and merge extracted items. Pure.
import { MAX_DISH_NAME_LENGTH } from "@/lib/dishLimits";
import { normalizeDishKey, stripQuantity } from "./normalize";
import { CATEGORIES, type Category, type ImportItem, type ImportKind, type ScanDocument, type ScanItem } from "./scanSchema";

export interface KnownItem {
  id: string;
  name: string;
  normalizedKey: string;
}

export interface KnownIndex {
  byName: Map<string, KnownItem>;
  byKey: Map<string, KnownItem>;
}

export function indexKnownItems(items: KnownItem[]): KnownIndex {
  const byName = new Map<string, KnownItem>();
  const byKey = new Map<string, KnownItem>();
  for (const it of items) {
    byName.set(it.name, it);
    if (!byKey.has(it.normalizedKey)) byKey.set(it.normalizedKey, it);
  }
  return { byName, byKey };
}

const URL_LIKE = /(https?:\/\/|www\.|\.(com|net|org|io)\b)/i;

/** Trims, truncates at a word boundary; empty or URL-bearing names become null (rule 10). */
export function cleanDishName(raw: string): string | null {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name || URL_LIKE.test(name)) return null;
  if (name.length <= MAX_DISH_NAME_LENGTH) return name;
  const cut = name.slice(0, MAX_DISH_NAME_LENGTH + 1);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : name.slice(0, MAX_DISH_NAME_LENGTH)).trim();
}

export interface ProcessedItem extends ImportItem {
  key: string;
}

/** Steps 1, 2 and 4 for one item. */
export function processItem(raw: ScanItem, known: KnownIndex): ProcessedItem | null {
  const isReceiptLine = raw.sourceKind === "receipt";
  const name = cleanDishName(stripQuantity(raw.name, { isReceiptLine }));
  if (!name) return null;
  const key = normalizeDishKey(name, { isReceiptLine });
  if (!key) return null;
  const match =
    (raw.matchedKnownName ? known.byName.get(raw.matchedKnownName) : undefined) ?? known.byKey.get(key);
  return {
    name: match ? match.name : name,
    key: match ? match.normalizedKey : key,
    category: raw.category,
    menuItemId: match ? match.id : null,
    preselected: isReceiptLine,
    sourceKind: raw.sourceKind,
  };
}

/**
 * Step 3, incrementally: merges one item into the list already sent.
 * "add" = new row; "upgrade" = an earlier menu row is now on the receipt (preselect it);
 * "skip" = duplicate.
 */
export function mergeItem(
  seen: Map<string, ProcessedItem>,
  item: ProcessedItem
): { action: "add" | "upgrade" | "skip"; item: ProcessedItem } {
  const prev = seen.get(item.key);
  if (!prev) {
    seen.set(item.key, item);
    return { action: "add", item };
  }
  if (item.sourceKind === "receipt" && prev.sourceKind === "menu") {
    const upgraded: ProcessedItem = { ...prev, sourceKind: "receipt", preselected: true };
    seen.set(item.key, upgraded);
    return { action: "upgrade", item: upgraded };
  }
  return { action: "skip", item: prev };
}

/** Whole-result version of steps 1–4 (used for saving website imports and in tests). */
export function postprocessItems(items: ScanItem[], known: KnownIndex): ProcessedItem[] {
  const seen = new Map<string, ProcessedItem>();
  const order: string[] = [];
  for (const raw of items) {
    const p = processItem(raw, known);
    if (!p) continue;
    const { action } = mergeItem(seen, p);
    if (action === "add") order.push(p.key);
  }
  return order.map((k) => seen.get(k)!);
}

/** Step 5. */
export function overallKind(documents: ScanDocument[], itemCount: number): ImportKind {
  if (itemCount === 0) return "none";
  const hasReceipt = documents.some((d) => d.kind === "receipt");
  const hasMenu = documents.some((d) => d.kind === "menu");
  if (hasReceipt && hasMenu) return "mixed";
  if (hasReceipt) return "receipt";
  return "menu";
}

const GENERIC_WORDS = new Set(["the", "restaurant", "cafe", "grill", "kitchen", "bar"]);

function significantWords(name: string): Set<string> {
  return new Set(
    normalizeDishKey(name)
      .split(" ")
      .filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w))
  );
}

/** Step 6: does the receipt look like it's from another restaurant? */
export function merchantMismatch(documents: ScanDocument[], restaurantName: string): boolean {
  const ours = significantWords(restaurantName);
  return documents.some((d) => {
    if (!d.merchantName) return false;
    const theirs = significantWords(d.merchantName);
    if (theirs.size === 0 || ours.size === 0) return false;
    for (const w of theirs) if (ours.has(w)) return false;
    return true;
  });
}

/** The merchant name to show in the warning banner. */
export function firstMerchantName(documents: ScanDocument[]): string | null {
  return documents.find((d) => d.merchantName)?.merchantName ?? null;
}

/** Step 7: groups by category in a fixed order, keeping arrival order inside a group. */
export function groupByCategory<T extends { category: Category }>(items: T[]): { category: Category; items: T[] }[] {
  return CATEGORIES.map((category) => ({ category, items: items.filter((i) => i.category === category) })).filter(
    (g) => g.items.length > 0
  );
}
