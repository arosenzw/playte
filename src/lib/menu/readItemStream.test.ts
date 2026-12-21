import { describe, expect, it } from "vitest";
import { createNdjsonReader, readItemStream } from "./readItemStream";
import type { ImportEvent } from "./scanSchema";

describe("NDJSON reader", () => {
  it("handles lines split across chunks and skips broken lines", () => {
    const got: ImportEvent[] = [];
    const r = createNdjsonReader((e) => got.push(e));
    r.push('{"type":"status","mess');
    r.push('age":"hi"}\nnot json\n{"type":"res');
    expect(got).toEqual([{ type: "status", message: "hi" }]);
    r.push('et"}');
    r.end();
    expect(got.at(-1)).toEqual({ type: "reset" });
  });

  it("reads a streamed fetch response", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode('{"type":"reset"}\n{"type":"done","status":"ok",'));
        c.enqueue(enc.encode('"kind":"menu","cached":true}\n'));
        c.close();
      },
    });
    const got: ImportEvent[] = [];
    await readItemStream(new Response(body), (e) => got.push(e));
    expect(got.map((e) => e.type)).toEqual(["reset", "done"]);
  });
});
