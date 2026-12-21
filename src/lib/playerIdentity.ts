// Remembers which player this browser is in each game, across tabs.
//
// sessionStorage is per-tab, so tapping the invite link in a text again opens a
// new tab with no memory of the earlier join. We keep a copy of the player's
// identity in localStorage, keyed by join code, and send it with the join
// request so the server can hand back the existing player instead of adding a
// duplicate.

export type StoredPlayer = {
  sessionId: string;
  playerId: string;
  guestToken: string;
};

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function playerStorageKey(joinCode: string): string {
  return `playte_player_${joinCode.trim().toUpperCase()}`;
}

export function loadStoredPlayer(storage: KeyValueStorage, joinCode: string): StoredPlayer | null {
  const raw = storage.getItem(playerStorageKey(joinCode));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.sessionId === "string" &&
      typeof parsed?.playerId === "string" &&
      typeof parsed?.guestToken === "string"
    ) {
      return { sessionId: parsed.sessionId, playerId: parsed.playerId, guestToken: parsed.guestToken };
    }
  } catch {
    // fall through: corrupt entry
  }
  storage.removeItem(playerStorageKey(joinCode));
  return null;
}

export function saveStoredPlayer(storage: KeyValueStorage, joinCode: string, player: StoredPlayer): void {
  storage.setItem(playerStorageKey(joinCode), JSON.stringify(player));
}

export function clearStoredPlayer(storage: KeyValueStorage, joinCode: string): void {
  storage.removeItem(playerStorageKey(joinCode));
}

export type SessionStatus = "lobby" | "ranking" | "results" | "archived";

// Where a (new or returning) player should land after joining.
export function nextRouteForPlayer(args: {
  sessionId: string;
  status: SessionStatus;
  isHost: boolean;
  submitted: boolean;
  joinCode: string;
}): string {
  const { sessionId, status, isHost, submitted, joinCode } = args;
  if (status === "lobby") {
    return isHost
      ? `/session/${sessionId}/lobby?code=${encodeURIComponent(joinCode)}`
      : `/session/${sessionId}/waiting`;
  }
  if (status === "ranking" && !submitted) return `/session/${sessionId}/rank`;
  // Already submitted, or results are out: the loading page forwards to results.
  return `/session/${sessionId}/loading`;
}
