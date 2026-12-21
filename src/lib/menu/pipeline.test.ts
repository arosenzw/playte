import { describe, expect, it } from "vitest";
import type { ExtractEvent } from "./extract";
import { indexKnownItems } from "./postprocess";
import { runPipeline } from "./pipeline";
import type { ImportEvent } from "./scanSchema";
import { createItemStreamer } from "./streamItems";

const DOC = '{"documents":[{"kind":"menu","merchantName":null}],"items":[';
const LARB = '{"name":"Larb","category":"main","sourceKind":"menu","matchedKnownName":null}';
const SOM = '{"name":"Som Tum","category":"appetizer","sourceKind":"menu","matchedKnownName":null}';

async function* events(list: ExtractEvent[]) {
  for (const e of list) yield e;
}

async function run(list: ExtractEvent[], announceReading = false) {
  const emitted: ImportEvent[] = [];
  const streamer = createItemStreamer({ known: indexKnownItems([]), restaurantName: "Thai Basil" });
  const result = await runPipeline({ events: events(list), streamer, emit: (e) => emitted.push(e), announceReading });
  return { emitted, result };
}

const end = (stopReason = "end_turn"): ExtractEvent => ({ type: "end", stopReason, usage: { input: 10, output: 5 } });

describe("runPipeline", () => {
  it("streams items and reports ok", async () => {
    const { emitted, result } = await run([
      { type: "text", text: DOC + LARB + "," },
      { type: "text", text: SOM + "]}" },
      end(),
    ]);
    expect(emitted.map((e) => e.type)).toEqual(["documents", "item", "item"]);
    expect(result.outcome).toBe("ok");
    expect(result.items.map((i) => i.name)).toEqual(["Larb", "Som Tum"]);
    expect(result.usage).toEqual({ input: 10, output: 5 });
  });

  it("throws away preamble text before a tool call", async () => {
    const { emitted, result } = await run([
      { type: "text", text: "Let me open the site." },
      { type: "restart" },
      { type: "status", message: "opening thaibasil.com…" },
      { type: "text", text: DOC + LARB + "]}" },
      end(),
    ]);
    expect(emitted.map((e) => e.type)).toEqual(["status", "documents", "item"]);
    expect(result.outcome).toBe("ok");
  });

  it("sends reset when a fallback model starts the JSON again", async () => {
    const { emitted, result } = await run([
      { type: "text", text: DOC + LARB + ",{" },
      { type: "restart" },
      { type: "text", text: DOC + SOM + "]}" },
      end(),
    ]);
    expect(emitted.map((e) => e.type)).toEqual(["documents", "item", "reset", "documents", "item"]);
    expect(result.items.map((i) => i.name)).toEqual(["Som Tum"]);
  });

  it("reports a refusal", async () => {
    const { result } = await run([end("refusal")]);
    expect(result.outcome).toBe("refusal");
  });

  it("reports failed when the output is cut off, keeping what was sent", async () => {
    const { emitted, result } = await run([{ type: "text", text: DOC + LARB + "," + SOM }, end("max_tokens")]);
    expect(emitted.filter((e) => e.type === "item")).toHaveLength(2);
    expect(result.outcome).toBe("failed");
  });

  it("announces 'reading dishes…' once for the website", async () => {
    const { emitted } = await run([{ type: "text", text: DOC }, { type: "text", text: LARB + "]}" }, end()], true);
    expect(emitted.filter((e) => e.type === "status")).toEqual([{ type: "status", message: "reading dishes…" }]);
  });
});
