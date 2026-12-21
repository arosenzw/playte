// The structured output Claude returns for photos and websites (ScanResult in
// docs/specs/dish-import.md). Shared by the server and the phone, so no SDK imports.
import { z } from "zod";

export const CATEGORIES = ["appetizer", "main", "side", "dessert", "drink", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const ScanDocumentSchema = z.object({
  kind: z.enum(["receipt", "menu", "other"]),
  merchantName: z.string().nullable(),
});

export const ScanItemSchema = z.object({
  name: z.string(),
  category: z.enum(CATEGORIES),
  sourceKind: z.enum(["receipt", "menu"]),
  matchedKnownName: z.string().nullable(),
});

export const ScanResultSchema = z.object({
  documents: z.array(ScanDocumentSchema),
  items: z.array(ScanItemSchema),
});

export type ScanDocument = z.infer<typeof ScanDocumentSchema>;
export type ScanItem = z.infer<typeof ScanItemSchema>;
export type ScanResult = z.infer<typeof ScanResultSchema>;

/** JSON Schema for output_config.format. Written by hand so key order (documents first) is fixed. */
export const SCAN_RESULT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["documents", "items"],
  properties: {
    documents: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "merchantName"],
        properties: {
          kind: { type: "string", enum: ["receipt", "menu", "other"] },
          merchantName: { type: ["string", "null"] },
        },
      },
    },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "category", "sourceKind", "matchedKnownName"],
        properties: {
          name: { type: "string" },
          category: { type: "string", enum: [...CATEGORIES] },
          sourceKind: { type: "string", enum: ["receipt", "menu"] },
          matchedKnownName: { type: ["string", "null"] },
        },
      },
    },
  },
} as const;

/** One dish as the phone receives it (an `item` event). */
export interface ImportItem {
  name: string;
  category: Category;
  menuItemId: string | null;
  preselected: boolean;
  sourceKind: "receipt" | "menu";
}

export type ImportKind = "receipt" | "menu" | "mixed" | "none";

/** Streamed NDJSON events, one per line (routes 2 and 3). */
export type ImportEvent =
  | { type: "status"; message: string }
  | { type: "documents"; kind: ImportKind; merchantName: string | null; merchantMismatch: boolean }
  | { type: "item"; item: ImportItem }
  | { type: "reset" }
  | { type: "done"; status: "ok" | "not_found" | "no_website"; kind: ImportKind; cached: boolean }
  | { type: "error"; code: "failed" | "refusal" | "timeout" | "limit" };
