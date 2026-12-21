/* eslint-disable @typescript-eslint/no-explicit-any -- inspecting mocked SDK params */
import { beforeEach, describe, expect, it, vi } from "vitest";

// A fake SDK: each call to beta.messages.stream returns the next scripted stream.
type Ev = Record<string, unknown>;
const scripts: { events: Ev[]; final: Ev }[] = [];
const calls: Record<string, unknown>[] = [];

vi.mock("@anthropic-ai/sdk", () => {
  class APIUserAbortError extends Error {}
  class Anthropic {
    static APIUserAbortError = APIUserAbortError;
    beta = {
      messages: {
        stream: (params: Record<string, unknown>) => {
          calls.push(structuredClone(params));
          const script = scripts.shift()!;
          return {
            async *[Symbol.asyncIterator]() {
              for (const e of script.events) yield e;
            },
            finalMessage: async () => script.final,
          };
        },
      },
    };
  }
  return { default: Anthropic };
});

const { extractFromImages, extractFromWebsite } = await import("./extract");

const text = (t: string): Ev => ({ type: "content_block_delta", delta: { type: "text_delta", text: t } });
const start = (type: string): Ev => ({ type: "content_block_start", content_block: { type } });
const stop: Ev = { type: "content_block_stop" };
const final = (stop_reason: string, content: unknown[] = []): Ev => ({
  stop_reason,
  content,
  usage: { input_tokens: 100, output_tokens: 20 },
});

async function collect(gen: AsyncIterable<unknown>) {
  const out: unknown[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

beforeEach(() => {
  scripts.length = 0;
  calls.length = 0;
});

describe("extractFromImages", () => {
  it("sends every photo in one request with structured output, low effort and fallbacks", async () => {
    scripts.push({ events: [start("text"), text('{"documents":[]'), text(',"items":[]}'), stop], final: final("end_turn") });
    const out = await collect(
      extractFromImages(
        [
          { data: "AAA", mediaType: "image/jpeg" },
          { data: "BBB", mediaType: "image/jpeg" },
        ],
        ["Pad Thai"]
      )
    );
    expect(out).toEqual([
      { type: "text", text: '{"documents":[]' },
      { type: "text", text: ',"items":[]}' },
      { type: "end", stopReason: "end_turn", usage: { input: 100, output: 20 } },
    ]);
    expect(calls).toHaveLength(1);
    const p = calls[0] as Record<string, any>;
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.fallbacks).toBe("default");
    expect(p.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(p.output_config.effort).toBe("low");
    expect(p.output_config.format.type).toBe("json_schema");
    expect(p.tools).toBeUndefined();
    const content = p.messages[0].content;
    expect(content.filter((b: any) => b.type === "image")).toHaveLength(2);
    expect(content.at(-1).text).toContain("- Pad Thai");
  });

  it("restarts parsing when a fallback model starts the JSON again", async () => {
    scripts.push({
      events: [start("text"), text('{"documents":[],"items":[{"na'), stop, start("fallback"), stop, start("text"), text('{"documents":[]'), stop],
      final: final("end_turn"),
    });
    const out = await collect(extractFromImages([{ data: "A", mediaType: "image/jpeg" }], []));
    expect(out.map((e: any) => e.type)).toEqual(["text", "restart", "text", "end"]);
  });

  it("keeps going (no restart) when the fallback continues the text", async () => {
    scripts.push({
      events: [start("text"), text('{"documents":[],"items":['), stop, start("fallback"), stop, start("text"), text("]}"), stop],
      final: final("end_turn"),
    });
    const out = await collect(extractFromImages([{ data: "A", mediaType: "image/jpeg" }], []));
    expect(out.map((e: any) => e.type)).toEqual(["text", "text", "end"]);
  });
});

describe("extractFromWebsite", () => {
  it("uses web fetch, reports what it opens, and continues after pause_turn", async () => {
    scripts.push({
      events: [
        start("text"),
        text("I'll open the site."),
        stop,
        start("server_tool_use"),
        { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"url":"https://www.thaibasil.com/menu"}' } },
        stop,
        start("web_fetch_tool_result"),
        stop,
      ],
      final: final("pause_turn", [{ type: "text", text: "I'll open the site." }]),
    });
    scripts.push({ events: [start("text"), text('{"documents":[],"items":[]}'), stop], final: final("end_turn") });

    const out = await collect(extractFromWebsite("https://www.thaibasil.com", "Thai Basil", []));
    expect(out).toEqual([
      { type: "text", text: "I'll open the site." },
      { type: "restart" },
      { type: "status", message: "opening thaibasil.com…" },
      { type: "status", message: "found the menu…" },
      { type: "text", text: '{"documents":[],"items":[]}' },
      { type: "end", stopReason: "end_turn", usage: { input: 200, output: 40 } },
    ]);
    expect(calls).toHaveLength(2);
    const p = calls[0] as Record<string, any>;
    expect(p.tools).toEqual([{ type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 }]);
    expect((calls[1] as any).messages.at(-1).role).toBe("assistant");
  });
});
