import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakePrisma, jsonRequest } from "@/test/fakePrisma";
import type { ExtractEvent } from "@/lib/menu/extract";
import type { ImportEvent } from "@/lib/menu/scanSchema";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));

const extractFromWebsite = vi.fn();
vi.mock("@/lib/menu/extract", () => ({
  importEnabled: () => true,
  extractFromWebsite: (...args: unknown[]) => extractFromWebsite(...args),
}));
const getWebsiteUri = vi.fn();
vi.mock("@/lib/places", () => ({ getWebsiteUri: (id: string) => getWebsiteUri(id) }));

const { POST } = await import("./route");
const { runWebsiteImport } = await import("@/lib/menu/websiteImport");

const DAY = 24 * 60 * 60 * 1000;

async function* claudeSays(json: object, stopReason = "end_turn"): AsyncGenerator<ExtractEvent> {
  const text = JSON.stringify(json);
  yield { type: "text", text: text.slice(0, 20) };
  yield { type: "text", text: text.slice(20) };
  yield { type: "end", stopReason, usage: { input: 100, output: 50 } };
}

const MENU = {
  documents: [{ kind: "menu", merchantName: "Thai Basil" }],
  items: [
    { name: "Pad Thai", category: "main", sourceKind: "menu", matchedKnownName: null },
    { name: "Mango Sticky Rice", category: "dessert", sourceKind: "menu", matchedKnownName: null },
  ],
};

async function events(res: Response): Promise<ImportEvent[]> {
  const text = await res.text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function post(sessionId: string, body: unknown) {
  const req = new NextRequest(jsonRequest(`/api/session/${sessionId}/menu/website`, "POST", body));
  return POST(req, { params: Promise.resolve({ id: sessionId }) }) as Promise<Response>;
}

function setup(restaurant: Parameters<typeof fake.addRestaurant>[0] = {}) {
  const r = fake.addRestaurant(restaurant);
  const session = fake.addSession({ restaurantId: r.id });
  const host = fake.addPlayer(session.id, { isHost: true });
  return { r, session, host, auth: { playerId: host.id, guestToken: host.guestToken! } };
}

beforeEach(() => {
  fake.reset();
  extractFromWebsite.mockReset();
  getWebsiteUri.mockReset();
});

describe("POST /api/session/[id]/menu/website", () => {
  it("is host-only", async () => {
    const { session } = setup();
    const guest = fake.addPlayer(session.id, { isHost: false });
    const res = await post(session.id, { playerId: guest.id, guestToken: guest.guestToken! });
    expect(res.status).toBe(403);
  });

  it("is lobby-only", async () => {
    const { session, auth } = setup();
    session.status = "ranking";
    expect((await post(session.id, auth)).status).toBe(400);
  });

  it("reads the website, streams items and saves the menu for the restaurant", async () => {
    const { r, session, auth } = setup();
    getWebsiteUri.mockResolvedValue("https://www.thaibasil.example/");
    extractFromWebsite.mockReturnValue(claudeSays(MENU));

    const evs = await events(await post(session.id, auth));
    expect(evs.filter((e) => e.type === "item").map((e) => e.type === "item" && e.item.name)).toEqual([
      "Pad Thai",
      "Mango Sticky Rice",
    ]);
    expect(evs.at(-1)).toEqual({ type: "done", status: "ok", kind: "menu", cached: false });
    expect(extractFromWebsite.mock.calls[0][0]).toBe("https://www.thaibasil.example/");

    expect(r.websiteUrl).toBe("https://www.thaibasil.example/");
    expect(r.menuImportStatus).toBe("ok");
    expect(r.menuImportedAt).toBeInstanceOf(Date);
    expect(fake.db.menuItems.map((m) => [m.name, m.category, m.source, m.timesUsed])).toEqual([
      ["Pad Thai", "main", "website", 0],
      ["Mango Sticky Rice", "dessert", "website", 0],
    ]);
    expect(fake.db.menuItems.every((m) => m.lastSeenOnMenuAt?.getTime() === r.menuImportedAt!.getTime())).toBe(true);
    expect(session.menuWebsiteCount).toBe(1);
  });

  it("serves a fresh saved menu without calling Claude, only items still on it", async () => {
    const importedAt = new Date(Date.now() - 10 * DAY);
    const { r, session, auth } = setup({ websiteUrl: "https://x.example", menuImportedAt: importedAt, menuImportStatus: "ok" });
    fake.addMenuItem(r.id, { name: "Pad Thai", normalizedKey: "pad thai", category: "main", lastSeenOnMenuAt: importedAt });
    fake.addMenuItem(r.id, { name: "Old Special", normalizedKey: "old special", lastSeenOnMenuAt: new Date(importedAt.getTime() - DAY) });

    const evs = await events(await post(session.id, auth));
    expect(extractFromWebsite).not.toHaveBeenCalled();
    expect(evs.filter((e) => e.type === "item").map((e) => e.type === "item" && e.item.name)).toEqual(["Pad Thai"]);
    expect(evs.at(-1)).toEqual({ type: "done", status: "ok", kind: "menu", cached: true });
    expect(session.menuWebsiteCount).toBe(0);
  });

  it("reads the website again once the saved menu is over 6 months old", async () => {
    const { r, session, auth } = setup({
      websiteUrl: "https://x.example",
      menuImportedAt: new Date(Date.now() - 200 * DAY),
      menuImportStatus: "ok",
    });
    extractFromWebsite.mockReturnValue(claudeSays(MENU));
    await events(await post(session.id, auth));
    expect(extractFromWebsite).toHaveBeenCalledOnce();
    expect(getWebsiteUri).not.toHaveBeenCalled();
    expect(Date.now() - r.menuImportedAt!.getTime()).toBeLessThan(60_000);
  });

  it("a failed refresh keeps the old menu date, so the menu stays expired", async () => {
    const old = new Date(Date.now() - 200 * DAY);
    const { r, session, auth } = setup({ websiteUrl: "https://x.example", menuImportedAt: old, menuImportStatus: "ok" });
    extractFromWebsite.mockReturnValue(claudeSays({ documents: [] }, "max_tokens"));
    const evs = await events(await post(session.id, auth));
    expect(evs.at(-1)).toEqual({ type: "error", code: "failed" });
    expect(r.menuImportedAt).toEqual(old);
    expect(r.menuImportStatus).toBe("failed");
  });

  it("marks a website with no menu as not_found", async () => {
    const { r, session, auth } = setup({ websiteUrl: "https://x.example" });
    extractFromWebsite.mockReturnValue(claudeSays({ documents: [{ kind: "other", merchantName: null }], items: [] }));
    const evs = await events(await post(session.id, auth));
    expect(evs.at(-1)).toEqual({ type: "done", status: "not_found", kind: "none", cached: false });
    expect(r.menuImportStatus).toBe("not_found");
    expect(r.menuImportedAt).toBeNull();
  });

  it("handles a restaurant with no website without calling Claude or counting a call", async () => {
    const { r, session, auth } = setup();
    getWebsiteUri.mockResolvedValue(null);
    const evs = await events(await post(session.id, auth));
    expect(evs).toEqual([{ type: "done", status: "no_website", kind: "none", cached: false }]);
    expect(r).toMatchObject({ websiteUrl: "", menuImportStatus: "no_website" });
    expect(extractFromWebsite).not.toHaveBeenCalled();
    expect(session.menuWebsiteCount).toBe(0);

    // Asked again: nothing to look up, nothing to pay for.
    await events(await post(session.id, auth));
    expect(getWebsiteUri).toHaveBeenCalledOnce();
  });

  it("doesn't look again at a website found to have no menu in the last 30 days", async () => {
    const { session, auth } = setup({
      websiteUrl: "https://x.example",
      menuImportStatus: "not_found",
      menuImportStartedAt: new Date(Date.now() - 5 * DAY),
    });
    const evs = await events(await post(session.id, auth));
    expect(extractFromWebsite).not.toHaveBeenCalled();
    expect(evs.at(-1)).toMatchObject({ type: "done", status: "not_found" });
  });

  it("stops at 2 website reads per game", async () => {
    const { session, auth } = setup({ websiteUrl: "https://x.example" });
    session.menuWebsiteCount = 2;
    const evs = await events(await post(session.id, auth));
    expect(evs).toEqual([{ type: "error", code: "limit" }]);
    expect(extractFromWebsite).not.toHaveBeenCalled();
  });

  it("a second game importing the same restaurant waits for the first instead of paying again", async () => {
    const { r, session } = setup({
      websiteUrl: "https://x.example",
      menuImportStatus: "in_progress",
      menuImportStartedAt: new Date(),
    });
    const emitted: ImportEvent[] = [];
    const done = runWebsiteImport({ sessionId: session.id, restaurant: { ...r } as never }, (e) => emitted.push(e), {
      pollMs: 5,
      maxWaitMs: 2000,
    });
    // The other game finishes and saves its menu.
    setTimeout(() => {
      const now = new Date();
      fake.addMenuItem(r.id, { name: "Pad Thai", normalizedKey: "pad thai", lastSeenOnMenuAt: now });
      Object.assign(r, { menuImportStatus: "ok", menuImportedAt: now });
    }, 20);
    await done;
    expect(extractFromWebsite).not.toHaveBeenCalled();
    expect(emitted.filter((e) => e.type === "item")).toHaveLength(1);
    expect(emitted.at(-1)).toEqual({ type: "done", status: "ok", kind: "menu", cached: true });
  });

  it("takes over an import lock that has gone stale", async () => {
    const { r, session, auth } = setup({
      websiteUrl: "https://x.example",
      menuImportStatus: "in_progress",
      menuImportStartedAt: new Date(Date.now() - 10 * 60_000),
    });
    extractFromWebsite.mockReturnValue(claudeSays(MENU));
    const evs = await events(await post(session.id, auth));
    expect(extractFromWebsite).toHaveBeenCalledOnce();
    expect(evs.at(-1)).toMatchObject({ type: "done", status: "ok" });
    expect(r.menuImportStatus).toBe("ok");
  });
});
