// Decision logic for the join page (/join/code), kept free of React and
// browser globals so it can be unit tested.

import { loadStoredPlayer, saveStoredPlayer, clearStoredPlayer } from "./playerIdentity";

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type JoinSuccess = {
  sessionId: string;
  playerId: string;
  guestToken: string;
  status: string;
  rejoined: boolean;
  next: string;
};

export type JoinResponse = { ok: boolean; status: number; data: Record<string, unknown> };

export type JoinDeps = {
  /** POST /api/session/join with the given body. */
  postJoin: (body: Record<string, unknown>) => Promise<JoinResponse>;
  /** Shared across tabs (localStorage in the browser). */
  storage: KeyValueStorage;
  /** The name the player already entered, if any. */
  getPlayerName: () => string | null;
};

export type JoinOutcome =
  | { kind: "enter"; joinCode: string; player: JoinSuccess }
  | { kind: "needName"; joinCode: string }
  | { kind: "error"; message: string };

function errorMessage(data: Record<string, unknown>): string {
  return typeof data.error === "string" ? data.error : "Something went wrong";
}

export async function resolveJoin(rawCode: string, deps: JoinDeps): Promise<JoinOutcome> {
  const joinCode = rawCode.trim().toUpperCase();
  if (!joinCode) return { kind: "error", message: "Enter a pin" };

  // Already in this game from this browser (e.g. tapped the text link again)?
  // Rejoin as the same player instead of adding a new one.
  const stored = loadStoredPlayer(deps.storage, joinCode);
  if (stored) {
    const res = await deps.postJoin({
      code: joinCode,
      playerId: stored.playerId,
      guestToken: stored.guestToken,
    });
    if (res.ok && res.data.rejoined) {
      return { kind: "enter", joinCode, player: res.data as unknown as JoinSuccess };
    }
    // Not recognised any more (e.g. removed by the host): forget it and join fresh.
    clearStoredPlayer(deps.storage, joinCode);
    if (res.status === 404) return { kind: "error", message: errorMessage(res.data) };
  }

  const playerName = deps.getPlayerName();
  if (!playerName) return { kind: "needName", joinCode };

  const res = await deps.postJoin({ code: joinCode, playerName });
  if (!res.ok) return { kind: "error", message: errorMessage(res.data) };

  const player = res.data as unknown as JoinSuccess;
  saveStoredPlayer(deps.storage, joinCode, {
    sessionId: player.sessionId,
    playerId: player.playerId,
    guestToken: player.guestToken,
  });
  return { kind: "enter", joinCode, player };
}

/**
 * Wraps an async function so that calls made while one is already running are
 * dropped (return undefined) instead of starting a second run. Used so the
 * auto-join on page load and a button tap can't both create a player.
 */
export function singleFlight<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  let running = false;
  return async (...args: A): Promise<R | undefined> => {
    if (running) return undefined;
    running = true;
    try {
      return await fn(...args);
    } finally {
      running = false;
    }
  };
}
