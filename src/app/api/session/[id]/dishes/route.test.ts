import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakePrisma, jsonRequest } from "@/test/fakePrisma";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));
const { POST } = await import("./route");

function post(sessionId: string, body: unknown) {
  const req = new NextRequest(jsonRequest(`/api/session/${sessionId}/dishes`, "POST", body));
  return POST(req, { params: Promise.resolve({ id: sessionId }) });
}

function setup() {
  const restaurant = fake.addRestaurant();
  const session = fake.addSession({ restaurantId: restaurant.id });
  const host = fake.addPlayer(session.id, { isHost: true });
  const auth = { playerId: host.id, guestToken: host.guestToken };
  return { restaurant, session, host, auth };
}

beforeEach(() => fake.reset());

describe("POST /api/session/[id]/dishes (bulk, lobby)", () => {
  it("still accepts plain strings and creates a menu item for each", async () => {
    const { session, restaurant, auth } = setup();
    const res = await post(session.id, { ...auth, dishes: ["Pad Thai", "Green Curry"] });
    expect(res.status).toBe(200);
    expect(fake.db.dishes.map((d) => d.name)).toEqual(["Pad Thai", "Green Curry"]);
    expect(fake.db.menuItems.map((m) => [m.name, m.normalizedKey, m.source, m.timesUsed])).toEqual([
      ["Pad Thai", "pad thai", "manual", 1],
      ["Green Curry", "green curry", "manual", 1],
    ]);
    expect(fake.db.dishes.every((d) => d.menuItemId && d.restaurantId === restaurant.id)).toBe(true);
  });

  it("links to an existing menu item by key and uses its canonical name", async () => {
    const { session, restaurant, auth } = setup();
    const existing = fake.addMenuItem(restaurant.id, { name: "Chicken Pad Thai", normalizedKey: "chicken pad thai", timesUsed: 4 });
    await post(session.id, { ...auth, dishes: ["chicken  PAD-thai"] });
    expect(fake.db.dishes[0]).toMatchObject({ name: "Chicken Pad Thai", menuItemId: existing.id });
    expect(fake.db.menuItems).toHaveLength(1);
    expect(fake.db.menuItems[0].timesUsed).toBe(5);
  });

  it("uses a given menuItemId when it belongs to this restaurant", async () => {
    const { session, restaurant, auth } = setup();
    const item = fake.addMenuItem(restaurant.id, { name: "Spring Rolls", normalizedKey: "spring rolls" });
    await post(session.id, { ...auth, dishes: [{ name: "Spring Rolls", menuItemId: item.id, source: "website" }] });
    expect(fake.db.dishes[0].menuItemId).toBe(item.id);
    expect(fake.db.menuItems[0].timesUsed).toBe(1);
  });

  it("ignores a menuItemId from another restaurant", async () => {
    const { session, auth } = setup();
    const other = fake.addRestaurant({ name: "Other" });
    const foreign = fake.addMenuItem(other.id, { name: "Larb", normalizedKey: "larb" });
    await post(session.id, { ...auth, dishes: [{ name: "Larb", menuItemId: foreign.id }] });
    expect(fake.db.dishes[0].menuItemId).not.toBe(foreign.id);
    expect(fake.db.menuItems.filter((m) => m.normalizedKey === "larb")).toHaveLength(2);
  });

  it("saves category and source from an import", async () => {
    const { session, auth } = setup();
    await post(session.id, {
      ...auth,
      dishes: [{ name: "Thai Iced Tea", category: "drink", source: "photo_receipt" }],
    });
    expect(fake.db.menuItems[0]).toMatchObject({ category: "drink", source: "photo_receipt" });
  });

  it("treats a receipt's bare leading number as a quantity", async () => {
    const { session, auth } = setup();
    await post(session.id, { ...auth, dishes: [{ name: "2 Pad Thai", source: "photo_receipt" }] });
    expect(fake.db.menuItems[0].normalizedKey).toBe("pad thai");
  });

  it("rejects empty names", async () => {
    const { session, auth } = setup();
    const res = await post(session.id, { ...auth, dishes: ["Pad Thai", { name: "  " }] });
    expect(res.status).toBe(400);
    expect(fake.db.dishes).toHaveLength(0);
  });

  it("only the host can add, and only in the lobby", async () => {
    const { session } = setup();
    const guest = fake.addPlayer(session.id);
    expect((await post(session.id, { playerId: guest.id, guestToken: guest.guestToken, dishes: ["A"] })).status).toBe(403);
    const { session: s2, auth: a2 } = setup();
    fake.db.sessions.find((s) => s.id === s2.id)!.status = "ranking";
    expect((await post(s2.id, { ...a2, dishes: ["A"] })).status).toBe(400);
  });
});

describe("POST /api/session/[id]/dishes (single, ranking)", () => {
  it("links the new dish to a menu item", async () => {
    const { session, restaurant } = setup();
    fake.db.sessions.find((s) => s.id === session.id)!.status = "ranking";
    const guest = fake.addPlayer(session.id);
    fake.addMenuItem(restaurant.id, { name: "Mango Sticky Rice", normalizedKey: "mango sticky rice" });
    const res = await post(session.id, { playerId: guest.id, guestToken: guest.guestToken, name: "mango sticky rice" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "Mango Sticky Rice" });
    expect(fake.db.menuItems[0].timesUsed).toBe(1);
  });
});
