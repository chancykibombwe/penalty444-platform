/**
 * Rematch vote snapshot for `match:update` (beta audit B-2, issue #234).
 *
 * Background
 * ----------
 * Rematch vote state lives in `room.rematchVotes` and used to reach
 * clients ONLY through the transient `match:rematch:update` event. It
 * appeared in no authoritative snapshot: neither the `match:update`
 * payload built by `emitMatchState` nor the `room:update` payload built by
 * `buildRoomUpdatePayload` carried it.
 *
 * So a player who refreshed — or whose mobile connection blipped — on the
 * results screen came back with rematch state reset to zero and no way to
 * learn the opponent was already waiting. If they then waited instead of
 * clicking, the post-match loop deadlocked. That loop is the primary Free
 * Play retention path.
 *
 * `emitMatchState` already solved exactly this problem for picks via
 * `picksLocked`, described there as "Reconnect/refresh safety". This module
 * is the same idea for votes, kept pure so it can be unit tested without
 * importing `index.ts` — which calls `server.listen(4000)` at module load
 * and would hang a test run.
 *
 * Privacy note: voter ids are safe to broadcast here. The `match:update`
 * payload already carries both player ids via `roles`, `kickerPlayerId`
 * and `keeperPlayerId`, and `match:rematch:update` already broadcasts
 * `lastRequesterId` to the whole room. No lane or pick data is involved.
 */

import type { Room } from "../types/room";

export type RematchSnapshot = {
  /** How many players have voted for a rematch. */
  rematchVotes: number;
  /** How many votes a reset needs — the room's player count. */
  rematchRequired: number;
  /**
   * Which players have voted. Lets a rejoining client restore its own
   * button state instead of inviting a duplicate click, and show that the
   * opponent is waiting.
   */
  rematchVoterIds: string[];
};

/** Only the fields this derivation reads, so tests can pass a fixture. */
type RematchSource = Pick<Room, "rematchVotes" | "players">;

/** Fields that decide whether an ended free-play room still accepts rematch rejoin. */
type RematchWindowSource = Pick<
  Room,
  "matchEnded" | "matchEndReason" | "stakeAmount" | "matchType"
>;

/**
 * True when an ended room should still let an existing player rejoin the
 * results/rematch UI (beta audit B-2, #234).
 *
 * Mirrors the rematch vote guards in `socket/rematch.ts`: tournament,
 * staked, and aborted/cancelled rooms reject rematch. Without this gate,
 * `room:join` for an ended match returns a terminal `match:rejoinState`
 * and never emits `match:update`, so the rematch snapshot added to
 * `emitMatchState` never reaches a refreshing or reconnecting player on
 * the results screen.
 */
export function isFreePlayRematchWindowOpen(
  room: RematchWindowSource
): boolean {
  if (!room.matchEnded) return false;
  if (room.matchEndReason === "aborted") return false;
  if (room.matchType === "tournament") return false;
  if (typeof room.stakeAmount === "number" && room.stakeAmount > 0) {
    return false;
  }
  return true;
}

/**
 * Derive the rematch vote snapshot for a room.
 *
 * `rematchVotes` is copied rather than referenced so a later mutation of
 * `room.rematchVotes` cannot retroactively alter an already-emitted
 * payload (socket.io serializes asynchronously).
 *
 * Defensive on both fields: `rematchVotes` is non-optional in the `Room`
 * type and always initialised at room creation, but this is on the hot
 * emit path for every match state change, so a malformed room must not
 * throw and take the emit down with it.
 */
export function buildRematchSnapshot(room: RematchSource): RematchSnapshot {
  const voterIds = Array.isArray(room.rematchVotes)
    ? [...room.rematchVotes]
    : [];
  const playerCount = Array.isArray(room.players) ? room.players.length : 0;

  return {
    rematchVotes: voterIds.length,
    rematchRequired: playerCount,
    rematchVoterIds: voterIds,
  };
}
