/**
 * Beta audit B-2 (#234) — rematch vote snapshot for `match:update`.
 *
 * Covers the pure derivation, plus an integration check that drives the
 * real `resetRoomForRematch` and asserts the snapshot follows it — so the
 * reset-clears-votes contract is pinned, not just the arithmetic.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildRematchSnapshot,
  isFreePlayRematchWindowOpen,
} from "./rematchSnapshot";
import type { Room } from "../types/room";

function makeRoom(overrides: Partial<Room> = {}): Room {
  return {
    code: "AAAA",
    players: [
      { playerId: "p1", socketId: "s1", username: "One", present: true },
      { playerId: "p2", socketId: "s2", username: "Two", present: true },
    ],
    roles: {},
    scores: {},
    picks: {},
    round: 1,
    maxRounds: 5,
    phase: "NORMAL",
    suddenDeathRound: 0,
    matchEnded: true,
    rematchVotes: [],
    stakeAmount: 0,
    stakeSettled: true,
    matchInstance: 1,
    spectatorSocketIds: new Set<string>(),
    lastActivityAt: Date.now(),
    ...overrides,
  } as unknown as Room;
}

// ---------------------------------------------------------------------------
// The core reconnect contract
// ---------------------------------------------------------------------------

test("rematch window: ended free-play room stays open for rejoin", () => {
  assert.equal(isFreePlayRematchWindowOpen(makeRoom()), true);
});

test("rematch window: live match is not a rematch rejoin case", () => {
  assert.equal(
    isFreePlayRematchWindowOpen(makeRoom({ matchEnded: false })),
    false
  );
});

test("rematch window: tournament ended rooms stay closed", () => {
  assert.equal(
    isFreePlayRematchWindowOpen(
      makeRoom({ matchType: "tournament", matchEnded: true })
    ),
    false
  );
});

test("rematch window: staked ended rooms stay closed", () => {
  assert.equal(
    isFreePlayRematchWindowOpen(makeRoom({ stakeAmount: 10, matchEnded: true })),
    false
  );
});

test("rematch window: aborted/cancelled rooms stay closed", () => {
  assert.equal(
    isFreePlayRematchWindowOpen(
      makeRoom({ matchEnded: true, matchEndReason: "aborted" })
    ),
    false
  );
});

test("rematch window: completed free-play rooms stay open", () => {
  assert.equal(
    isFreePlayRematchWindowOpen(
      makeRoom({ matchEnded: true, matchEndReason: "completed" })
    ),
    true
  );
});

test("no votes yet: snapshot reports 0 of 2", () => {
  assert.deepEqual(buildRematchSnapshot(makeRoom()), {
    rematchVotes: 0,
    rematchRequired: 2,
    rematchVoterIds: [],
  });
});

test("one vote: snapshot reports 1 of 2 and names the voter", () => {
  // This is the case the bug lost entirely. A player refreshing here used
  // to come back seeing 0/2 with no sign the opponent was waiting.
  assert.deepEqual(buildRematchSnapshot(makeRoom({ rematchVotes: ["p1"] })), {
    rematchVotes: 1,
    rematchRequired: 2,
    rematchVoterIds: ["p1"],
  });
});

test("both votes: snapshot reports 2 of 2", () => {
  assert.deepEqual(
    buildRematchSnapshot(makeRoom({ rematchVotes: ["p1", "p2"] })),
    {
      rematchVotes: 2,
      rematchRequired: 2,
      rematchVoterIds: ["p1", "p2"],
    }
  );
});

test("a reconnecting player can tell whether the vote was its own", () => {
  // The client derives its own button state from this, so a refresh does
  // not invite a duplicate click.
  const snap = buildRematchSnapshot(makeRoom({ rematchVotes: ["p1"] }));

  assert.equal(snap.rematchVoterIds.includes("p1"), true, "p1 voted");
  assert.equal(snap.rematchVoterIds.includes("p2"), false, "p2 has not");
});

test("cleared votes (reset or decline) report 0", () => {
  // Both `resetRoomForRematch` and the decline handler set
  // `rematchVotes = []`; the snapshot must follow them to zero.
  assert.equal(
    buildRematchSnapshot(makeRoom({ rematchVotes: [] })).rematchVotes,
    0
  );
});

test("required reflects the room's player count, not a constant", () => {
  const solo = makeRoom({
    players: [
      { playerId: "p1", socketId: "s1", username: "One", present: true },
    ],
  } as unknown as Partial<Room>);

  assert.equal(buildRematchSnapshot(solo).rematchRequired, 1);
});

// ---------------------------------------------------------------------------
// Isolation and robustness — this runs on the hot emit path
// ---------------------------------------------------------------------------

test("voter ids are copied, so a later mutation cannot alter a sent payload", () => {
  // socket.io serializes asynchronously; sharing the array would let a
  // subsequent vote retroactively change an already-emitted payload.
  const room = makeRoom({ rematchVotes: ["p1"] });
  const snap = buildRematchSnapshot(room);

  room.rematchVotes.push("p2");

  assert.deepEqual(snap.rematchVoterIds, ["p1"], "snapshot must be frozen");
  assert.equal(snap.rematchVotes, 1);
});

test("a malformed room does not throw and takes no emit down", () => {
  // Defensive: this sits on every match state emit.
  assert.deepEqual(
    buildRematchSnapshot({ rematchVotes: undefined, players: undefined } as never),
    { rematchVotes: 0, rematchRequired: 0, rematchVoterIds: [] }
  );
});

// ---------------------------------------------------------------------------
// Integration: the real reset must zero the snapshot
// ---------------------------------------------------------------------------

test("resetRoomForRematch clears the votes the snapshot reports", async () => {
  // Driving the real handler rather than asserting on a hand-set field,
  // so the reset-clears-votes contract is genuinely pinned.
  const { bindRematchHandlers, resetRoomForRematch } = await import(
    "../socket/rematch"
  );

  const emitted: string[] = [];
  bindRematchHandlers({
    io: {
      to: () => ({
        emit: (event: string) => {
          emitted.push(event);
        },
      }),
    } as never,
    startRoundTimer: () => {},
    emitMatchState: () => {},
    emitRoomUpdate: () => {},
    isTournamentRoom: () => false,
  });

  const room = makeRoom({ rematchVotes: ["p1", "p2"] });
  assert.equal(buildRematchSnapshot(room).rematchVotes, 2, "precondition");

  resetRoomForRematch("AAAA", room);

  assert.equal(
    buildRematchSnapshot(room).rematchVotes,
    0,
    "after the reset the snapshot must report no pending votes"
  );
  assert.deepEqual(buildRematchSnapshot(room).rematchVoterIds, []);
  assert.equal(
    emitted.includes("match:rematch:accepted"),
    true,
    "the reset still announces acceptance"
  );
});
