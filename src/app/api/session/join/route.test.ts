import { describe, it, expect, beforeEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createFakePrisma, jsonRequest } from "@/test/fakePrisma";

const fake = createFakePrisma();
vi.mock("@/lib/prisma/client", () => ({ prisma: fake.prisma }));

const { POST } = await import("./route");

async function join(body: Record<string, unknown>) {
  const res = await POST(jsonRequest("/api/session/join", "POST", body) as unknown as NextRequest);
  return { status: res.status, data: await res.json() };
}

function setup(status: "lobby" | "ranking" | "results" | "archived" = "lobby") {
  const session = fake.addSession({ joinCode: "ABC123", status });
  const host = fake.addPlayer(session.id, { displayName: "Host", isHost: true, guestToken: "host-token" });
  const guest = fake.addPlayer(session.id, { displayName: "Sam", guestToken: "sam-token" });
  return { session, host, guest };
}

const playersIn = (sessionId: string) => fake.db.players.filter((p) => p.sessionId === sessionId);

beforeEach(() => fake.reset());

describe("POST /api/session/join: returning player", () => {
  it("returns the same player instead of creating a new one", async () => {
    const { session, guest } = setup();
    const { status, data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "sam-token" });

    expect(status).toBe(200);
    expect(data.rejoined).toBe(true);
    expect(data.playerId).toBe(guest.id);
    expect(data.next).toBe(`/session/${session.id}/waiting`);
    expect(playersIn(session.id)).toHaveLength(2);
  });

  it("doesn't add anyone however many times the link is opened", async () => {
    const { session, guest } = setup();
    for (let i = 0; i < 5; i++) {
      await join({ code: "abc123", playerId: guest.id, guestToken: "sam-token", playerName: "Sam" });
    }
    expect(playersIn(session.id)).toHaveLength(2);
  });

  it("sends the host back to the lobby", async () => {
    const { session, host } = setup();
    const { data } = await join({ code: "ABC123", playerId: host.id, guestToken: "host-token" });
    expect(data.rejoined).toBe(true);
    expect(data.next).toBe(`/session/${session.id}/lobby?code=ABC123`);
    expect(playersIn(session.id)).toHaveLength(2);
  });

  it("lets a returning player back in during ranking", async () => {
    const { session, guest } = setup("ranking");
    const { data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "sam-token" });
    expect(data.rejoined).toBe(true);
    expect(data.next).toBe(`/session/${session.id}/rank`);
  });

  it("sends a returning player who already submitted to the loading page", async () => {
    const { session, guest } = setup("ranking");
    guest.submittedAt = new Date();
    const { data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "sam-token" });
    expect(data.next).toBe(`/session/${session.id}/loading`);
  });

  it("lets a returning player back in after results are out", async () => {
    const { session, guest } = setup("results");
    const { status, data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "sam-token" });
    expect(status).toBe(200);
    expect(data.rejoined).toBe(true);
    expect(data.next).toBe(`/session/${session.id}/loading`);
  });

  it("ignores a wrong token and joins as a new player", async () => {
    const { session, guest } = setup();
    const { data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "wrong", playerName: "Sam" });
    expect(data.rejoined).toBe(false);
    expect(data.playerId).not.toBe(guest.id);
    expect(playersIn(session.id)).toHaveLength(3);
  });

  it("doesn't accept a player from a different game", async () => {
    setup();
    const other = fake.addSession({ joinCode: "ZZZ999" });
    const outsider = fake.addPlayer(other.id, { guestToken: "outsider-token" });
    const { status, data } = await join({ code: "ABC123", playerId: outsider.id, guestToken: "outsider-token" });
    expect(status).toBe(400); // no name, so it can't fall through to a new join
    expect(data.error).toBe("Missing name");
  });

  it("asks for a name when a removed player's saved identity no longer works", async () => {
    const { session, guest } = setup();
    fake.db.players.splice(fake.db.players.indexOf(guest), 1);
    const { status, data } = await join({ code: "ABC123", playerId: guest.id, guestToken: "sam-token" });
    expect(status).toBe(400);
    expect(data.error).toBe("Missing name");
    expect(playersIn(session.id)).toHaveLength(1);
  });
});

describe("POST /api/session/join: new player", () => {
  it("creates a player and sends them to the waiting page", async () => {
    const { session } = setup();
    const { status, data } = await join({ code: "ABC123", playerName: "Alex" });
    expect(status).toBe(200);
    expect(data.rejoined).toBe(false);
    expect(data.guestToken).toMatch(/^[0-9a-f]{64}$/);
    expect(data.next).toBe(`/session/${session.id}/waiting`);
    expect(playersIn(session.id).map((p) => p.displayName)).toContain("Alex");
  });

  it("sends a new player straight to ranking if the game has started", async () => {
    const { session } = setup("ranking");
    const { data } = await join({ code: "ABC123", playerName: "Alex" });
    expect(data.next).toBe(`/session/${session.id}/rank`);
  });

  it("refuses new players once results are out", async () => {
    const { session } = setup("results");
    const { status } = await join({ code: "ABC123", playerName: "Alex" });
    expect(status).toBe(400);
    expect(playersIn(session.id)).toHaveLength(2);
  });

  it("refuses new players when the game is full", async () => {
    const session = fake.addSession({ joinCode: "ABC123", maxPlayers: 2 });
    fake.addPlayer(session.id, { isHost: true });
    fake.addPlayer(session.id);
    const { status, data } = await join({ code: "ABC123", playerName: "Alex" });
    expect(status).toBe(400);
    expect(data.error).toBe("Session is full");
  });

  it("returns 404 for an unknown or archived code", async () => {
    fake.addSession({ joinCode: "OLD111", status: "archived" });
    expect((await join({ code: "NOPE00", playerName: "Alex" })).status).toBe(404);
    expect((await join({ code: "OLD111", playerName: "Alex" })).status).toBe(404);
  });

  it("requires a code", async () => {
    expect((await join({ playerName: "Alex" })).status).toBe(400);
  });
});
