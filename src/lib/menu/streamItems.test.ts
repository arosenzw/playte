import { describe, expect, it } from "vitest";
import { indexKnownItems } from "./postprocess";
import { createItemStreamer } from "./streamItems";
import type { ImportEvent } from "./scanSchema";

const known = indexKnownItems([{ id: "mi-1", name: "Chicken Pad Thai", normalizedKey: "chicken pad thai" }]);
const make = () => createItemStreamer({ known, restaurantName: "Thai Basil" });
const names = (events: ImportEvent[]) => events.flatMap((e) => (e.type === "item" ? [e.item.name] : []));

const FULL = JSON.stringify({
  documents: [{ kind: "receipt", merchantName: "THAI BASIL" }],
  items: [
    { name: "Chicken Pad Thai", category: "main", sourceKind: "receipt", matchedKnownName: "Chicken Pad Thai" },
    { name: "Thai Iced Tea", category: "drink", sourceKind: "receipt", matchedKnownName: null },
  ],
});

describe("createItemStreamer", () => {
  it("follows the spec's example: documents, then each item once the next one begins", () => {
    const s = make();
    const c1 = s.push('{"documents":[{"kind":"receipt","merchantName":"THAI BASIL"}],"items":[{"name":"Chicken Pad Th');
    expect(c1).toEqual([{ type: "documents", kind: "receipt", merchantName: "THAI BASIL", merchantMismatch: false }]);

    const c2 = s.push('ai","category":"main","sourceKind":"receipt","matchedKnownName":"Chicken Pad Thai"},{"na');
    expect(names(c2)).toEqual(["Chicken Pad Thai"]);
    const item = c2.find((e) => e.type === "item");
    expect(item).toMatchObject({ item: { menuItemId: "mi-1", preselected: true } });

    const c3 = s.push('me":"Thai Iced Tea","category":"drink","sourceKind":"receipt","matchedKnownName":null}]}');
    expect(names(c3)).toEqual([]);

    const end = s.end();
    expect(names(end.events)).toEqual(["Thai Iced Tea"]);
    expect(end.valid).toBe(true);
    expect(s.kind()).toBe("receipt");
  });

  it("never sends a half-written name, whatever the chunk size", () => {
    for (const size of [1, 3, 7, 50]) {
      const s = make();
      const sent: string[] = [];
      for (let i = 0; i < FULL.length; i += size) sent.push(...names(s.push(FULL.slice(i, i + size))));
      sent.push(...names(s.end().events));
      expect(sent).toEqual(["Chicken Pad Thai", "Thai Iced Tea"]);
    }
  });

  it("skips an item that fails the schema without stopping", () => {
    const s = make();
    s.push(
      '{"documents":[],"items":[{"name":"Larb","category":"weird","sourceKind":"menu","matchedKnownName":null},' +
        '{"name":"Som Tum","category":"appetizer","sourceKind":"menu","matchedKnownName":null}]}'
    );
    const { events, valid } = s.end();
    expect(names(events)).toEqual(["Som Tum"]);
    expect(valid).toBe(false);
  });

  it("skips a duplicate key", () => {
    const s = make();
    const ev = s.push(
      '{"documents":[],"items":[{"name":"Larb","category":"main","sourceKind":"menu","matchedKnownName":null},' +
        '{"name":"LARB","category":"main","sourceKind":"menu","matchedKnownName":null},{"'
    );
    expect(names(ev)).toEqual(["Larb"]);
    expect(names(s.end().events)).toEqual([]);
    expect(s.items()).toHaveLength(1);
  });

  it("resends a menu row as preselected when the receipt has it too", () => {
    const s = make();
    const first = s.push(
      '{"documents":[{"kind":"menu","merchantName":null},{"kind":"receipt","merchantName":null}],"items":[' +
        '{"name":"Larb","category":"main","sourceKind":"menu","matchedKnownName":null},' +
        '{"name":"Larb","category":"main","sourceKind":"receipt","matchedKnownName":null}]}'
    );
    const events = [...first, ...s.end().events];
    const items = events.flatMap((e) => (e.type === "item" ? [e.item] : []));
    expect(items.map((i) => i.preselected)).toEqual([false, true]);
    expect(s.items()).toHaveLength(1);
    expect(s.kind()).toBe("mixed");
  });

  it("reports invalid final output (cut off)", () => {
    const s = make();
    s.push('{"documents":[],"items":[{"name":"Larb","category":"main","sourceKind":"menu","matchedKnownName":null}');
    const { events, valid } = s.end();
    expect(names(events)).toEqual(["Larb"]);
    expect(valid).toBe(false);
  });

  it("sends documents at the end if items never started", () => {
    const s = make();
    const first = s.push('{"documents":[{"kind":"other","merchantName":null}]');
    expect(first).toEqual([]);
    const { events } = s.end();
    expect(events[0]).toMatchObject({ type: "documents" });
    expect(s.kind()).toBe("none");
  });

  it("reset clears everything and tells the phone", () => {
    const s = make();
    s.push(FULL);
    s.end();
    expect(s.reset()).toEqual([{ type: "reset" }]);
    expect(s.items()).toEqual([]);
    const again = s.push(FULL);
    expect(names(again)).toEqual(["Chicken Pad Thai"]);
  });

  it("flags a receipt from another restaurant", () => {
    const s = make();
    const ev = s.push('{"documents":[{"kind":"receipt","merchantName":"JOE\'S PIZZA"}],"items":[');
    expect(ev[0]).toMatchObject({ type: "documents", merchantMismatch: true, merchantName: "JOE'S PIZZA" });
  });
});
