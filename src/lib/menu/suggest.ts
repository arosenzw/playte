// Autocomplete on the manual entry page (pure).
import { normalizeDishKey } from "./normalize";

export interface KnownMenuItem {
  id: string;
  name: string;
  category: string;
  timesUsed: number;
  onCurrentMenu: boolean;
}

/**
 * Up to `limit` known items whose key contains the typed key: those starting with it
 * first, then by times used. Items already on the list are left out.
 */
export function suggestItems(
  known: KnownMenuItem[],
  typed: string,
  opts: { exclude?: Set<string>; limit?: number } = {}
): KnownMenuItem[] {
  const q = normalizeDishKey(typed);
  if (!q) return [];
  const scored: { item: KnownMenuItem; starts: boolean }[] = [];
  for (const item of known) {
    const key = normalizeDishKey(item.name);
    if (opts.exclude?.has(key)) continue;
    const at = key.indexOf(q);
    if (at < 0) continue;
    scored.push({ item, starts: at === 0 });
  }
  scored.sort(
    (a, b) =>
      Number(b.starts) - Number(a.starts) || b.item.timesUsed - a.item.timesUsed || a.item.name.localeCompare(b.item.name)
  );
  return scored.slice(0, opts.limit ?? 5).map((s) => s.item);
}
