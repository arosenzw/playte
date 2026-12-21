// §1 of docs/specs/dish-import.md: the key used to match dish names.
// Deterministic only; meaning-level matching ("Chkn" → "Chicken") is Claude's job.

const QUANTITY_WITH_X = /^\s*\d+\s*(?:x(?![a-z])|×)\s*/i;
const BARE_QUANTITY = /^\s*\d+\s+/;

export function normalizeDishKey(
  name: string,
  opts: { isReceiptLine?: boolean } = {}
): string {
  let s = name.normalize("NFKD").replace(/\p{M}/gu, "");
  s = s.toLowerCase();
  s = s.replace(/[&+]/g, " and ");
  // "2x Pad Thai" is always a quantity. A bare "7 Layer Dip" is a dish name,
  // except on a receipt line, where a leading number is a quantity.
  s = stripQuantity(s, opts);
  s = s.replace(/[^\p{L}\p{N} ]/gu, " ");
  return s.replace(/\s+/g, " ").trim();
}

/** "2x Pad Thai" → "Pad Thai"; "2 Pad Thai" too on a receipt line. Keeps the rest of the name as written. */
export function stripQuantity(name: string, opts: { isReceiptLine?: boolean } = {}): string {
  if (QUANTITY_WITH_X.test(name)) return name.replace(QUANTITY_WITH_X, "");
  if (opts.isReceiptLine) return name.replace(BARE_QUANTITY, "");
  return name;
}
