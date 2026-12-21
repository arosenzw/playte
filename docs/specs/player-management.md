# Spec: Rejoining and Removing Players

## Overview

Two related behaviors keep the player list accurate:

1. **No duplicate joins.** Opening the invite link again (tapping it in a group text twice, reloading, opening it in a new tab) returns the same player instead of adding another one.
2. **Host can remove players from the lobby.** The lobby lists everyone who has joined, and the host can permanently remove any player except themselves. Removal is only possible while the session is in `lobby`; once ranking starts the player list is fixed.

---

## Rejoining

### Why it's needed

Player identity (`playerId`, `guestToken`) lives in `sessionStorage`, which is per tab. Tapping a link in Messages usually opens a new tab, so the join page had no memory of the earlier join and created a new player every time.

### Client: `localStorage` identity

`src/lib/playerIdentity.ts` stores `{ sessionId, playerId, guestToken }` in `localStorage` under `playte_player_<JOINCODE>` (join code upper-cased and trimmed). `localStorage` is shared by all tabs in the same browser.

It is written:
- by the host when the session is created (`create/restaurant/page.tsx`), so the host tapping their own link returns to the lobby;
- by a guest after any successful join or rejoin (`join/code/page.tsx`).

It is cleared:
- when a rejoin attempt is rejected (identity no longer valid);
- when the waiting page detects the player was removed.

### Join page flow (`/join/code?code=X`)

1. A ref guard ensures only one join request runs per page, even if the auto-join effect and the button both fire.
2. If `localStorage` has an identity for this code, `POST /api/session/join` with `{ code, playerId, guestToken }`.
   - Response `rejoined: true` → restore `sessionStorage` and go to `next`. **No name prompt.**
   - Otherwise → clear the stored identity and continue to a normal join (or show the error if the session wasn't found).
3. Normal join: needs `player_name` (else go to `/join/name` first), then `POST { code, playerName }`.
4. On success, set `sessionId`, `joinCode`, `playerId`, `guestToken` in `sessionStorage`, save the identity to `localStorage`, `router.replace(next)`.

### API: `POST /api/session/join`

Body: `{ code, playerName?, playerId?, guestToken? }`.

- If `playerId` + `guestToken` match a player in the session → return that player with `rejoined: true`. Works in any non-archived status, so a returning player can get back to ranking or results.
- Otherwise a new player is created (requires `playerName`, status `lobby` or `ranking`, and room under `maxPlayers`), `rejoined: false`.

Response: `{ sessionId, playerId, guestToken, status, rejoined, next }`.

`next` comes from `nextRouteForPlayer()`:

| Status | Player | `next` |
|---|---|---|
| lobby | host | `/session/[id]/lobby?code=X` |
| lobby | guest | `/session/[id]/waiting` |
| ranking | not submitted | `/session/[id]/rank` |
| ranking | submitted | `/session/[id]/loading` |
| results | any | `/session/[id]/loading` (forwards to results) |

### Known limit

Identity is per browser. Opening the link in two different browsers (e.g. Messages' in-app browser and Chrome) still creates two players; the host removes the extra one from the lobby.

---

## Removing players

### API

- `GET /api/session/[id]/players` → `{ players: [{ id, displayName, isHost, joinedAt, submitted }] }`, ordered by join time. No tokens.
- `DELETE /api/session/[id]/players/[playerId]`, body `{ playerId, guestToken }` (the host's credentials).
  - 403 unless the credentials belong to the session's host (non-UUID ids also → 403).
  - 400 if the target is the host, or the session is not in `lobby`.
  - 404 if the target isn't in the session.
  - Otherwise **permanently deletes** the player, their `rankings`, and their `user_session_links` row in one transaction.

### Lobby UI (`/session/[id]/lobby`)

- Below the player count: list of players (host marked "(host)"). Each non-host row has a × button.
- × opens a confirm dialog ("remove **Name** from the game?" — cancel / remove). Errors show in the dialog.
- The list refreshes every 3s and on any Supabase realtime change to `session_players`. The count is the list length.

### Removed player (`/session/[id]/waiting`)

Every 3s the waiting page checks `GET /players`. If the player's `playerId` is gone it clears the `localStorage` identity and the `sessionStorage` identity keys, then goes to `/` (home).

If they tap the link again afterwards, they join as a new player (with the name prompt).
