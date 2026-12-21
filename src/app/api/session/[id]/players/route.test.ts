import { describe, it, expect, beforeEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createFakePrisma, fakeUuid, jsonRequest } from "@/test/fakePrisma";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));

const { GET } = await import("./route");
const { DELETE } = await import("./[playerId]/route");

async function list(sessionId: string) {
  const res = await GET(
    jsonRequest(`/api/session/${sessionId}/players`, "GET") as unknown as NextRequest,
    { params: Promise.resolve({ id: sessionId }) }
  );
  return { status: res.status, data: await res.json() };
}

async function remove(sessionId: string, targetId: string, body: unknown) {
  const res = await DELETE(
    jsonRequest(`/api/session/${sessionId}/players/${targetId}`, "DELETE", body) as unknown as NextRequest,
    { params: Promise.resolve({ id: sessionId, playerId: targetId }) }
  );
  return { status: res.status, data: await res.json() };
}

function setup(status: "lobby" | "ranking" | "results" = "lobby") {
  const session = fake.addSession({ status });
  const host = fake.addPlayer(session.id, { displayName: "Host", isHost: true, guestToken: "host-token" });
  const sam = fake.addPlayer(session.id, { displayName: "Sam", guestToken: "sam-token" });
  const alex = fake.addPlayer(session.id, { displayName: "Alex", guestToken: "alex-token" });
  const hostAuth = { playerId: host.id, guestToken: "host-token" };
  return { session, host, sam, alex, hostAuth };
}

const names = (sessionId: string) =>
  fake.db.players.filter((p) => p.sessionId === sessionId).map((p) => p.displayName);

beforeEach(() => fake.reset());

describe("GET /api/session/[id]/players", () => {
  it("lists players in join order without their tokens", async () => {
    const { session } = setup();
    const { status, data } = await list(session.id);
    expect(status).toBe(200);
    expect(data.players.map((p: { displayName: string }) => p.displayName)).toEqual(["Host", "Sam", "Alex"]);
    expect(data.players[0].isHost).toBe(true);
    expect(JSON.stringify(data)).not.toContain("token");
  });
});

describe("DELETE /api/session/[id]/players/[playerId]", () => {
  it("lets the host remove a player", async () => {
    const { session, sam, hostAuth } = setup();
    const { status } = await remove(session.id, sam.id, hostAuth);
    expect(status).toBe(200);
    expect(names(session.id)).toEqual(["Host", "Alex"]);
  });

  it("also deletes the player's rankings and account link, and nobody else's", async () => {
    const { session, sam, alex, hostAuth } = setup();
    fake.db.rankings.push({ sessionPlayerId: sam.id }, { sessionPlayerId: alex.id });
    fake.db.userSessionLinks.push({ sessionPlayerId: sam.id }, { sessionPlayerId: alex.id });

    await remove(session.id, sam.id, hostAuth);

    expect(fake.db.rankings).toEqual([{ sessionPlayerId: alex.id }]);
    expect(fake.db.userSessionLinks).toEqual([{ sessionPlayerId: alex.id }]);
  });

  it("refuses a player who isn't the host", async () => {
    const { session, alex } = setup();
    const sam = fake.db.players.find((p) => p.displayName === "Sam")!;
    const { status } = await remove(session.id, alex.id, { playerId: sam.id, guestToken: "sam-token" });
    expect(status).toBe(403);
    expect(names(session.id)).toHaveLength(3);
  });

  it("refuses the host's id with the wrong token", async () => {
    const { session, sam, host } = setup();
    const { status } = await remove(session.id, sam.id, { playerId: host.id, guestToken: "guess" });
    expect(status).toBe(403);
    expect(names(session.id)).toHaveLength(3);
  });

  it("refuses the host of a different game", async () => {
    const { session, sam } = setup();
    const other = fake.addSession({ joinCode: "ZZZ999" });
    const otherHost = fake.addPlayer(other.id, { isHost: true, guestToken: "other-host" });
    const { status } = await remove(session.id, sam.id, { playerId: otherHost.id, guestToken: "other-host" });
    expect(status).toBe(403);
  });

  it("returns 403, not a server error, for malformed credentials", async () => {
    const { session, sam } = setup();
    expect((await remove(session.id, sam.id, { playerId: "x", guestToken: "y" })).status).toBe(403);
    expect((await remove(session.id, sam.id, {})).status).toBe(403);
    expect((await remove(session.id, sam.id, undefined)).status).toBe(403);
  });

  it("won't let the host remove themselves", async () => {
    const { session, host, hostAuth } = setup();
    const { status } = await remove(session.id, host.id, hostAuth);
    expect(status).toBe(400);
    expect(names(session.id)).toContain("Host");
  });

  it.each(["ranking", "results"] as const)("refuses removal once the game is in %s", async (status) => {
    const { session, sam, hostAuth } = setup(status);
    const res = await remove(session.id, sam.id, hostAuth);
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/before the game starts/);
    expect(names(session.id)).toHaveLength(3);
  });

  it("returns 404 for a player who isn't in the game", async () => {
    const { session, hostAuth } = setup();
    expect((await remove(session.id, fakeUuid(), hostAuth)).status).toBe(404);
    expect((await remove(session.id, "not-a-uuid", hostAuth)).status).toBe(404);
  });

  it("won't remove a player from another game", async () => {
    const { session, hostAuth } = setup();
    const other = fake.addSession({ joinCode: "ZZZ999" });
    const stranger = fake.addPlayer(other.id);
    expect((await remove(session.id, stranger.id, hostAuth)).status).toBe(404);
    expect(fake.db.players).toContainEqual(stranger);
  });
});
