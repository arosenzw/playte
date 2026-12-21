// Connects Claude's extraction events to the item streamer and the phone's NDJSON events.
// No SDK or DB access here, so it's tested with a fake event source.
import type { ExtractEvent } from "./extract";
import type { ImportEvent, ImportKind } from "./scanSchema";
import type { ItemStreamer } from "./streamItems";
import type { ProcessedItem } from "./postprocess";

export interface PipelineResult {
  outcome: "ok" | "refusal" | "failed";
  items: ProcessedItem[];
  kind: ImportKind;
  /** Whole output matched ScanResult. */
  valid: boolean;
  firstItemMs: number | null;
  totalMs: number;
  usage: { input: number; output: number };
}

export async function runPipeline(opts: {
  events: AsyncIterable<ExtractEvent>;
  streamer: ItemStreamer;
  emit: (e: ImportEvent) => void;
  /** Website import: send "reading dishes…" when the answer starts. */
  announceReading?: boolean;
  now?: () => number;
}): Promise<PipelineResult> {
  const now = opts.now ?? Date.now;
  const start = now();
  let firstItemMs: number | null = null;
  let announced = false;
  let stopReason: string | null = null;
  let usage = { input: 0, output: 0 };

  const forward = (events: ImportEvent[]) => {
    for (const e of events) {
      if (e.type === "item" && firstItemMs === null) firstItemMs = now() - start;
      opts.emit(e);
    }
  };

  for await (const ev of opts.events) {
    switch (ev.type) {
      case "text":
        if (opts.announceReading && !announced && ev.text.trim()) {
          announced = true;
          opts.emit({ type: "status", message: "reading dishes…" });
        }
        forward(opts.streamer.push(ev.text));
        break;
      case "restart":
        forward(opts.streamer.reset());
        announced = false;
        break;
      case "status":
        opts.emit({ type: "status", message: ev.message });
        break;
      case "end":
        stopReason = ev.stopReason;
        usage = ev.usage;
        break;
    }
  }

  const { events, valid } = opts.streamer.end();
  forward(events);
  const items = opts.streamer.items();
  // §6: the whole output must match ScanResult. Items already sent stay on the phone either way.
  const outcome: PipelineResult["outcome"] = stopReason === "refusal" ? "refusal" : valid ? "ok" : "failed";

  return { outcome, items, kind: opts.streamer.kind(), valid, firstItemMs, totalMs: now() - start, usage };
}

/** Encodes one event as an NDJSON line. */
export function ndjson(e: ImportEvent): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(e) + "\n");
}
