import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakePrisma } from "@/test/fakePrisma";
import type { ExtractEvent } from "@/lib/menu/extract";
import type { ImportEvent } from "@/lib/menu/scanSchema";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));

const extractFromImages = vi.fn();
vi.mock("@/lib/menu/extract", () => ({
  importEnabled: () => true,
  isAbortError: () => false,
  extractFromImages: (...args: unknown[]) => extractFromImages(...args),
}));

const { POST } = await import("./route");

async function* claudeSays(json: object, stopReason = "end_turn"): AsyncGenerator<ExtractEvent> {
  yield { type: "text", text: JSON.stringify(json) };
  yield { type: "end", stopReason, usage: { input: 1, output: 1 } };
}

const RECEIPT = {
  documents: [{ kind: "receipt", merchantName: "Thai Basil" }],
  items: [
    { name: "2 Pad Thai", category: "main", sourceKind: "receipt", matchedKnownName: null },
    { name: "Thai Iced Tea", category: "drink", sourceKind: "receipt", matchedKnownName: null },
  ],
};

function photo(type = "image/jpeg", bytes = 1000) {
  return new File([new Uint8Array(bytes)], "p.jpg", { type });
}

function post(sessionId: string, auth: { playerId: string; guestToken: string }, files: File[]) {
  const form = new FormData();
  form.set("playerId", auth.playerId);
  form.set("guestToken", auth.guestToken);
  files.forEach((f) => form.append("images", f));
  const req = new NextRequest(`http://localhost/api/session/${sessionId}/menu/scan`, { method: "POST", body: form });
  return POST(req, { params: Promise.resolve({ id: sessionId }) }) as Promise<Response>;
}

async function events(res: Response): Promise<ImportEvent[]> {
  return (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function setup() {
  const session = fake.addSession();
  const host = fake.addPlayer(session.id, { isHost: true });
  return { session, host, auth: { playerId: host.id, guestToken: host.guestToken! } };
}

beforeEach(() => {
  fake.reset();
  extractFromImages.mockReset();
});

describe("POST /api/session/[id]/menu/scan", () => {
  it("reads all photos in one call and streams the items", async () => {
    const { session, auth } = setup();
    extractFromImages.mockReturnValue(claudeSays(RECEIPT));
    const res = await post(session.id, auth, [photo(), photo("image/png")]);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const evs = await events(res);

    expect(extractFromImages).toHaveBeenCalledOnce();
    expect(extractFromImages.mock.calls[0][0]).toHaveLength(2);
    const items = evs.flatMap((e) => (e.type === "item" ? [e.item] : []));
    expect(items.map((i) => [i.name, i.preselected])).toEqual([
      ["Pad Thai", true],
      ["Thai Iced Tea", true],
    ]);
    expect(evs.at(-1)).toEqual({ type: "done", status: "ok", kind: "receipt", cached: false });
    expect(session.menuScanCount).toBe(1);
    // Photos are never saved: nothing is written to the menu until dishes are added.
    expect(fake.db.menuItems).toHaveLength(0);
  });

  it("reports a refusal as an error", async () => {
    const { session, auth } = setup();
    extractFromImages.mockReturnValue(claudeSays({}, "refusal"));
    const evs = await events(await post(session.id, auth, [photo()]));
    expect(evs.at(-1)).toEqual({ type: "error", code: "refusal" });
  });

  it("is host-only", async () => {
    const { session } = setup();
    const guest = fake.addPlayer(session.id);
    const res = await post(session.id, { playerId: guest.id, guestToken: guest.guestToken! }, [photo()]);
    expect(res.status).toBe(403);
  });

  it("rejects no photos, other file types and too many photos", async () => {
    const { session, auth } = setup();
    expect((await post(session.id, auth, [])).status).toBe(400);
    expect((await post(session.id, auth, [photo("application/pdf")])).status).toBe(400);
    expect((await post(session.id, auth, Array.from({ length: 11 }, () => photo()))).status).toBe(413);
    expect((await post(session.id, auth, [photo("image/jpeg", 6 * 1024 * 1024)])).status).toBe(413);
    expect(extractFromImages).not.toHaveBeenCalled();
    expect(session.menuScanCount).toBe(0);
  });

  it("stops at 3 scans per game", async () => {
    const { session, auth } = setup();
    session.menuScanCount = 3;
    const res = await post(session.id, auth, [photo()]);
    expect(res.status).toBe(429);
    expect(extractFromImages).not.toHaveBeenCalled();
  });
});
