import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakePrisma } from "@/test/fakePrisma";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));
let enabled = true;
vi.mock("@/lib/menu/extract", () => ({ importEnabled: () => enabled }));

const { GET } = await import("./route");

const DAY = 24 * 60 * 60 * 1000;

async function get(sessionId: string) {
  const res = await GET(new NextRequest(`http://localhost/api/session/${sessionId}/menu`), {
    params: Promise.resolve({ id: sessionId }),
  });
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  fake.reset();
  enabled = true;
});

describe("GET /api/session/[id]/menu", () => {
  it("lists known items, most used first, marking those on the current menu", async () => {
    const importedAt = new Date(Date.now() - 10 * DAY);
    const r = fake.addRestaurant({ menuImportedAt: importedAt, menuImportStatus: "ok" });
    const s = fake.addSession({ restaurantId: r.id });
    fake.addMenuItem(r.id, { name: "Pad Thai", normalizedKey: "pad thai", timesUsed: 5, lastSeenOnMenuAt: importedAt });
    fake.addMenuItem(r.id, { name: "Old Special", normalizedKey: "old special", timesUsed: 9 });

    const { status, body } = await get(s.id);
    expect(status).toBe(200);
    expect(body.items.map((i: { name: string; onCurrentMenu: boolean }) => [i.name, i.onCurrentMenu])).toEqual([
      ["Old Special", false],
      ["Pad Thai", true],
    ]);
    expect(body.menuSource).toBe("saved");
  });

  it("offers the website when there's no saved menu", async () => {
    const s = fake.addSession();
    expect((await get(s.id)).body.menuSource).toBe("website");
  });

  it("falls back to past dishes when import is off", async () => {
    enabled = false;
    const r = fake.addRestaurant();
    const s = fake.addSession({ restaurantId: r.id });
    fake.addMenuItem(r.id, { name: "Pad Thai", normalizedKey: "pad thai", timesUsed: 1 });
    const { body } = await get(s.id);
    expect(body).toMatchObject({ menuSource: "past_dishes", importEnabled: false });
  });

  it("is unavailable with no website, no saved menu and no past dishes", async () => {
    const r = fake.addRestaurant({ externalPlaceId: null });
    const s = fake.addSession({ restaurantId: r.id });
    expect((await get(s.id)).body.menuSource).toBe("unavailable");
  });

  it("404s an unknown or malformed session", async () => {
    expect((await get("nope")).status).toBe(404);
    expect((await get("00000000-0000-4000-8000-999999999999")).status).toBe(404);
  });
});
