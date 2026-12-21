import { describe, it, expect, beforeEach } from "vitest";
import {
  playerStorageKey,
  loadStoredPlayer,
  saveStoredPlayer,
  clearStoredPlayer,
  nextRouteForPlayer,
} from "./playerIdentity";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

const player = { sessionId: "s1", playerId: "p1", guestToken: "t1" };

describe("stored player identity", () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => { storage = memoryStorage(); });

  it("returns null when nothing is stored", () => {
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
  });

  it("round-trips a saved player", () => {
    saveStoredPlayer(storage, "ABC123", player);
    expect(loadStoredPlayer(storage, "ABC123")).toEqual(player);
  });

  it("treats join codes case- and whitespace-insensitively", () => {
    saveStoredPlayer(storage, " abc123 ", player);
    expect(loadStoredPlayer(storage, "ABC123")).toEqual(player);
    expect(playerStorageKey("abc123")).toBe(playerStorageKey("ABC123"));
  });

  it("keeps different games separate", () => {
    saveStoredPlayer(storage, "AAA111", player);
    expect(loadStoredPlayer(storage, "BBB222")).toBeNull();
  });

  it("clears a stored player", () => {
    saveStoredPlayer(storage, "ABC123", player);
    clearStoredPlayer(storage, "ABC123");
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
  });

  it("discards corrupt or incomplete entries", () => {
    storage.setItem(playerStorageKey("ABC123"), "not json");
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
    expect(storage.map.size).toBe(0);

    storage.setItem(playerStorageKey("ABC123"), JSON.stringify({ playerId: "p1" }));
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
    expect(storage.map.size).toBe(0);
  });
});

describe("nextRouteForPlayer", () => {
  const base = { sessionId: "s1", joinCode: "ABC123", isHost: false, submitted: false };

  it("sends a guest in the lobby to the waiting page", () => {
    expect(nextRouteForPlayer({ ...base, status: "lobby" })).toBe("/session/s1/waiting");
  });

  it("sends the host in the lobby back to the lobby", () => {
    expect(nextRouteForPlayer({ ...base, isHost: true, status: "lobby" }))
      .toBe("/session/s1/lobby?code=ABC123");
  });

  it("sends a player who hasn't submitted to the rank page", () => {
    expect(nextRouteForPlayer({ ...base, status: "ranking" })).toBe("/session/s1/rank");
  });

  it("sends a player who already submitted to the loading page", () => {
    expect(nextRouteForPlayer({ ...base, status: "ranking", submitted: true }))
      .toBe("/session/s1/loading");
  });

  it("sends a returning player to the loading page once results are out", () => {
    expect(nextRouteForPlayer({ ...base, status: "results", submitted: true }))
      .toBe("/session/s1/loading");
  });
});
