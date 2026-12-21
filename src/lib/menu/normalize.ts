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
  if (QUANTITY_WITH_X.test(s)) s = s.replace(QUANTITY_WITH_X, "");
  else if (opts.isReceiptLine) s = s.replace(BARE_QUANTITY, "");
  s = s.replace(/[^\p{L}\p{N} ]/gu, " ");
  return s.replace(/\s+/g, " ").trim();
}
