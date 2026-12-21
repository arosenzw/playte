import { describe, it, expect, beforeEach, vi, type Mock } from "vitest";
import { resolveJoin, singleFlight, type JoinDeps, type JoinResponse } from "./joinFlow";
import { loadStoredPlayer, saveStoredPlayer } from "./playerIdentity";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const success = (overrides: Record<string, unknown> = {}): JoinResponse => ({
  ok: true,
  status: 200,
  data: {
    sessionId: "s1",
    playerId: "p-new",
    guestToken: "t-new",
    status: "lobby",
    rejoined: false,
    next: "/session/s1/waiting",
    ...overrides,
  },
});

const failure = (status: number, error: string): JoinResponse => ({ ok: false, status, data: { error } });

let storage: ReturnType<typeof memoryStorage>;
let deps: JoinDeps & { postJoin: Mock<JoinDeps["postJoin"]> };

beforeEach(() => {
  storage = memoryStorage();
  deps = {
    storage,
    getPlayerName: () => "Sam",
    postJoin: vi.fn<JoinDeps["postJoin"]>(),
  };
});

describe("resolveJoin", () => {
  it("rejoins with the saved identity, without asking for a name", async () => {
    saveStoredPlayer(storage, "ABC123", { sessionId: "s1", playerId: "p1", guestToken: "t1" });
    deps.getPlayerName = () => null;
    deps.postJoin.mockResolvedValue(success({ playerId: "p1", guestToken: "t1", rejoined: true }));

    const outcome = await resolveJoin("abc123", deps);

    expect(deps.postJoin).toHaveBeenCalledTimes(1);
    expect(deps.postJoin).toHaveBeenCalledWith({ code: "ABC123", playerId: "p1", guestToken: "t1" });
    expect(outcome).toMatchObject({ kind: "enter", joinCode: "ABC123", player: { playerId: "p1" } });
  });

  it("joins as a new player and saves the identity for next time", async () => {
    deps.postJoin.mockResolvedValue(success());

    const outcome = await resolveJoin(" abc123 ", deps);

    expect(deps.postJoin).toHaveBeenCalledWith({ code: "ABC123", playerName: "Sam" });
    expect(outcome).toMatchObject({ kind: "enter", player: { playerId: "p-new" } });
    expect(loadStoredPlayer(storage, "ABC123")).toEqual({ sessionId: "s1", playerId: "p-new", guestToken: "t-new" });
  });

  it("a second open of the link reuses the identity saved by the first", async () => {
    deps.postJoin.mockResolvedValueOnce(success());
    await resolveJoin("ABC123", deps);

    deps.postJoin.mockResolvedValueOnce(success({ rejoined: true }));
    await resolveJoin("ABC123", deps);

    expect(deps.postJoin).toHaveBeenNthCalledWith(2, { code: "ABC123", playerId: "p-new", guestToken: "t-new" });
  });

  it("asks for a name when there's no saved identity and no name yet", async () => {
    deps.getPlayerName = () => null;
    const outcome = await resolveJoin("ABC123", deps);
    expect(outcome).toEqual({ kind: "needName", joinCode: "ABC123" });
    expect(deps.postJoin).not.toHaveBeenCalled();
  });

  it("forgets a rejected identity (e.g. removed by host) and asks for a name", async () => {
    saveStoredPlayer(storage, "ABC123", { sessionId: "s1", playerId: "gone", guestToken: "t1" });
    deps.getPlayerName = () => null;
    deps.postJoin.mockResolvedValue(failure(400, "Missing name"));

    const outcome = await resolveJoin("ABC123", deps);

    expect(outcome).toEqual({ kind: "needName", joinCode: "ABC123" });
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
  });

  it("forgets a rejected identity and joins fresh when a name is known", async () => {
    saveStoredPlayer(storage, "ABC123", { sessionId: "s1", playerId: "gone", guestToken: "t1" });
    deps.postJoin.mockResolvedValueOnce(failure(400, "Missing name")).mockResolvedValueOnce(success());

    const outcome = await resolveJoin("ABC123", deps);

    expect(deps.postJoin).toHaveBeenNthCalledWith(2, { code: "ABC123", playerName: "Sam" });
    expect(outcome).toMatchObject({ kind: "enter", player: { playerId: "p-new" } });
    expect(loadStoredPlayer(storage, "ABC123")?.playerId).toBe("p-new");
  });

  it("shows the error when the game doesn't exist", async () => {
    saveStoredPlayer(storage, "ABC123", { sessionId: "s1", playerId: "p1", guestToken: "t1" });
    deps.postJoin.mockResolvedValue(failure(404, "Session not found"));

    const outcome = await resolveJoin("ABC123", deps);

    expect(outcome).toEqual({ kind: "error", message: "Session not found" });
    expect(deps.postJoin).toHaveBeenCalledTimes(1);
  });

  it("shows the server's error for a refused new join", async () => {
    deps.postJoin.mockResolvedValue(failure(400, "Session is full"));
    expect(await resolveJoin("ABC123", deps)).toEqual({ kind: "error", message: "Session is full" });
    expect(loadStoredPlayer(storage, "ABC123")).toBeNull();
  });

  it("does nothing for an empty code", async () => {
    expect((await resolveJoin("   ", deps)).kind).toBe("error");
    expect(deps.postJoin).not.toHaveBeenCalled();
  });
});

describe("singleFlight", () => {
  it("drops calls made while one is running", async () => {
    let release!: () => void;
    const fn = vi.fn(() => new Promise<string>((r) => { release = () => r("done"); }));
    const run = singleFlight(fn);

    const first = run();
    const second = run(); // e.g. auto-join on load + a button tap

    release();
    expect(await first).toBe("done");
    expect(await second).toBeUndefined();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("allows a new call after the previous one finishes, even if it failed", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce("ok");
    const run = singleFlight(fn);

    await expect(run()).rejects.toThrow("network");
    expect(await run()).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
