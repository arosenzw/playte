// §6 of docs/specs/dish-import.md: turn streamed JSON text into finished items.
// Pure: the caller feeds text chunks and forwards the events it gets back.
import { parse, ALL } from "partial-json";
import {
  firstMerchantName,
  merchantMismatch,
  mergeItem,
  overallKind,
  processItem,
  type KnownIndex,
  type ProcessedItem,
} from "./postprocess";
import { ScanDocumentSchema, ScanItemSchema, ScanResultSchema, type ImportEvent, type ImportKind, type ScanDocument } from "./scanSchema";

export interface ItemStreamer {
  /** Adds a chunk of model text; returns events for anything newly finished. */
  push(chunk: string): ImportEvent[];
  /** The stream ended: sends the last item and checks the whole output. */
  end(): { events: ImportEvent[]; valid: boolean };
  /** Throws away everything parsed so far (a fallback model started over). */
  reset(): ImportEvent[];
  /** Items sent so far, in arrival order (upgrades applied). */
  items(): ProcessedItem[];
  kind(): ImportKind;
  /** True once anything has been parsed from the buffer. */
  hasText(): boolean;
}

export function createItemStreamer(opts: { known: KnownIndex; restaurantName: string }): ItemStreamer {
  let buffer = "";
  let documentsSent = false;
  let documents: ScanDocument[] = [];
  let nextIndex = 0; // next items[] index to consider
  let seen = new Map<string, ProcessedItem>();
  let order: string[] = [];

  function parsePartial(): Record<string, unknown> | null {
    if (!buffer.trim()) return null;
    try {
      const v = parse(buffer, ALL);
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  function documentsEvent(): ImportEvent {
    documentsSent = true;
    return {
      type: "documents",
      kind: overallKind(documents, 1),
      merchantName: firstMerchantName(documents),
      merchantMismatch: merchantMismatch(documents, opts.restaurantName),
    };
  }

  function takeDocuments(parsed: Record<string, unknown>, final: boolean): ImportEvent[] {
    if (documentsSent) return [];
    if (!("items" in parsed) && !final) return [];
    const docs = Array.isArray(parsed.documents) ? parsed.documents : [];
    documents = docs.flatMap((d) => {
      const r = ScanDocumentSchema.safeParse(d);
      return r.success ? [r.data] : [];
    });
    return [documentsEvent()];
  }

  function takeItems(parsed: Record<string, unknown>, final: boolean): ImportEvent[] {
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const finishedCount = final ? items.length : items.length - 1;
    const events: ImportEvent[] = [];
    for (; nextIndex < finishedCount; nextIndex++) {
      const r = ScanItemSchema.safeParse(items[nextIndex]);
      if (!r.success) continue;
      const p = processItem(r.data, opts.known);
      if (!p) continue;
      const { action, item } = mergeItem(seen, p);
      if (action === "add") order.push(item.key);
      if (action === "skip") continue;
      events.push({
        type: "item",
        item: { name: item.name, category: item.category, menuItemId: item.menuItemId, preselected: item.preselected, sourceKind: item.sourceKind },
      });
    }
    return events;
  }

  function process(final: boolean): ImportEvent[] {
    const parsed = parsePartial();
    if (!parsed) return [];
    return [...takeDocuments(parsed, final), ...takeItems(parsed, final)];
  }

  return {
    push(chunk) {
      buffer += chunk;
      return process(false);
    },
    end() {
      const events = process(true);
      let valid = false;
      try {
        valid = ScanResultSchema.safeParse(JSON.parse(buffer)).success;
      } catch {
        valid = false;
      }
      return { events, valid };
    },
    reset() {
      const hadOutput = documentsSent || order.length > 0;
      buffer = "";
      documentsSent = false;
      documents = [];
      nextIndex = 0;
      seen = new Map();
      order = [];
      return hadOutput ? [{ type: "reset" }] : [];
    },
    items() {
      return order.map((k) => seen.get(k)!);
    },
    kind() {
      return overallKind(documents, order.length);
    },
    hasText() {
      return buffer.trim().length > 0;
    },
  };
}
