/**
 * Beta audit B-3 (#235) — public-offer visibility and room-scoped removal.
 *
 * Also the realtime server's first test suite. The authoritative gameplay
 * process previously had no runner and no tests; CI ran `tsc` alone. These
 * run through `npm test` (tsc -> `dist-test/` -> `node --test`), with no
 * new dependency.
 *
 * Two layers are covered:
 *
 *   1. The pure helpers in `publicOfferVisibility.ts` — the broadcast
 *      filter and the room-scoped id lookup.
 *   2. `removeRoomNow` itself, driven with a stub `io`, proving the store
 *      leak is actually closed rather than merely hidden by the filter.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  collectPublicOfferIdsForRoom,
  isPublicOfferVisible,
  selectVisiblePublicOffers,
} from "./publicOfferVisibility";
import { removeRoomNow } from "../room/cleanup";
import { publicOffers, rooms } from "../state/stores";
import type { PublicMatchOffer, Room } from "../types/room";

function makeOffer(
  overrides: Partial<PublicMatchOffer> = {}
): PublicMatchOffer {
  return {
    offerId: "offer-1",
    roomCode: "AAAA",
    hostPlayerId: "host-1",
    hostUsername: "Host",
    stakeLabel: "Free",
    stakeAmount: 0,
    rounds: 5,
    createdAt: 1000,
    ...overrides,
  } as PublicMatchOffer;
}

function makeRoom(overrides: Partial<Room> = {}): Room {
  return {
    code: "AAAA",
    players: [],
    roles: {},
    scores: {},
    picks: {},
    round: 1,
    maxRounds: 5,
    phase: "NORMAL",
    suddenDeathRound: 0,
    matchEnded: false,
    rematchVotes: [],
    stakeAmount: 0,
    stakeSettled: true,
    spectatorSocketIds: new Set<string>(),
    lastActivityAt: Date.now(),
    ...overrides,
  } as unknown as Room;
}

/** `removeRoomNow` only reaches into `io` when spectators are present. */
function makeStubIo() {
  return {
    sockets: { sockets: new Map() },
  } as never;
}

// ---------------------------------------------------------------------------
// isPublicOfferVisible
// ---------------------------------------------------------------------------

test("isPublicOfferVisible: a live waiting offer stays visible", () => {
  const roomLookup = new Map<string, Room>([["AAAA", makeRoom()]]);

  assert.equal(isPublicOfferVisible(makeOffer(), roomLookup), true);
});

test("isPublicOfferVisible: hidden once the room's match has ended", () => {
  const roomLookup = new Map<string, Room>([
    ["AAAA", makeRoom({ matchEnded: true })],
  ]);

  assert.equal(
    isPublicOfferVisible(makeOffer(), roomLookup),
    false,
    "a finished match must not keep advertising a joinable challenge"
  );
});

test("isPublicOfferVisible: hidden when the room no longer exists", () => {
  // The sweeper / removeRoomNow destroyed the room out from under the
  // offer. The advertised room code cannot be joined at all.
  const roomLookup = new Map<string, Room>();

  assert.equal(
    isPublicOfferVisible(makeOffer(), roomLookup),
    false,
    "an orphaned offer must never be advertised"
  );
});

test("isPublicOfferVisible: a host-disconnected offer is still visible", () => {
  // Host-disconnect grace is a separate, existing mechanism — the lobby
  // renders a "host reconnecting" affordance and the join handler gates
  // the join. This filter must not pre-empt that revival window.
  const roomLookup = new Map<string, Room>([["AAAA", makeRoom()]]);
  const offer = makeOffer({
    hostDisconnectedAt: Date.now(),
    hostExpiresAt: Date.now() + 15_000,
  });

  assert.equal(isPublicOfferVisible(offer, roomLookup), true);
});

// ---------------------------------------------------------------------------
// selectVisiblePublicOffers
// ---------------------------------------------------------------------------

test("selectVisiblePublicOffers: drops ended and orphaned, keeps live", () => {
  const offers = new Map<string, PublicMatchOffer>([
    ["live", makeOffer({ offerId: "live", roomCode: "LIVE", createdAt: 1 })],
    ["ended", makeOffer({ offerId: "ended", roomCode: "ENDD", createdAt: 2 })],
    ["orphan", makeOffer({ offerId: "orphan", roomCode: "GONE", createdAt: 3 })],
  ]);
  const roomLookup = new Map<string, Room>([
    ["LIVE", makeRoom({ code: "LIVE" })],
    ["ENDD", makeRoom({ code: "ENDD", matchEnded: true })],
    // "GONE" deliberately absent.
  ]);

  const visible = selectVisiblePublicOffers(offers, roomLookup);

  assert.deepEqual(
    visible.map((o) => o.offerId),
    ["live"]
  );
});

test("selectVisiblePublicOffers: preserves newest-first ordering", () => {
  // The payload builder has always sorted by createdAt descending; the
  // filter must not change the contract lobby clients render against.
  const offers = new Map<string, PublicMatchOffer>([
    ["a", makeOffer({ offerId: "a", roomCode: "AAAA", createdAt: 100 })],
    ["b", makeOffer({ offerId: "b", roomCode: "BBBB", createdAt: 300 })],
    ["c", makeOffer({ offerId: "c", roomCode: "CCCC", createdAt: 200 })],
  ]);
  const roomLookup = new Map<string, Room>([
    ["AAAA", makeRoom({ code: "AAAA" })],
    ["BBBB", makeRoom({ code: "BBBB" })],
    ["CCCC", makeRoom({ code: "CCCC" })],
  ]);

  assert.deepEqual(
    selectVisiblePublicOffers(offers, roomLookup).map((o) => o.offerId),
    ["b", "c", "a"]
  );
});

test("selectVisiblePublicOffers: empty store yields an empty list", () => {
  assert.deepEqual(
    selectVisiblePublicOffers(
      new Map<string, PublicMatchOffer>(),
      new Map<string, Room>()
    ),
    []
  );
});

// ---------------------------------------------------------------------------
// collectPublicOfferIdsForRoom
// ---------------------------------------------------------------------------

test("collectPublicOfferIdsForRoom: finds the offer for that room only", () => {
  const offers = new Map<string, PublicMatchOffer>([
    ["x", makeOffer({ offerId: "x", roomCode: "AAAA" })],
    ["y", makeOffer({ offerId: "y", roomCode: "BBBB" })],
  ]);

  assert.deepEqual(collectPublicOfferIdsForRoom("AAAA", offers), ["x"]);
  assert.deepEqual(collectPublicOfferIdsForRoom("BBBB", offers), ["y"]);
});

test("collectPublicOfferIdsForRoom: returns every duplicate for a room", () => {
  // Normally at most one offer maps to a room, but a duplicate must not
  // be left behind to become a ghost entry.
  const offers = new Map<string, PublicMatchOffer>([
    ["x", makeOffer({ offerId: "x", roomCode: "AAAA" })],
    ["x2", makeOffer({ offerId: "x2", roomCode: "AAAA" })],
  ]);

  assert.deepEqual(collectPublicOfferIdsForRoom("AAAA", offers).sort(), [
    "x",
    "x2",
  ]);
});

test("collectPublicOfferIdsForRoom: unknown room yields no ids", () => {
  const offers = new Map<string, PublicMatchOffer>([
    ["x", makeOffer({ offerId: "x", roomCode: "AAAA" })],
  ]);

  assert.deepEqual(collectPublicOfferIdsForRoom("ZZZZ", offers), []);
});

// ---------------------------------------------------------------------------
// removeRoomNow — the leak itself
// ---------------------------------------------------------------------------

test("removeRoomNow: destroying a room removes the offer advertising it", (t) => {
  t.after(() => {
    rooms.clear();
    publicOffers.clear();
  });
  rooms.clear();
  publicOffers.clear();

  const room = makeRoom({ code: "AAAA" });
  rooms.set("AAAA", room);
  publicOffers.set("offer-1", makeOffer({ roomCode: "AAAA" }));

  removeRoomNow(makeStubIo(), room, "test:leak-check");

  assert.equal(rooms.has("AAAA"), false, "room should be gone");
  assert.equal(
    publicOffers.has("offer-1"),
    false,
    "B-3: the offer must not survive its room — it would be broadcast " +
      "as a joinable challenge pointing at a destroyed room code"
  );
});

test("removeRoomNow: leaves offers for other rooms untouched", (t) => {
  t.after(() => {
    rooms.clear();
    publicOffers.clear();
  });
  rooms.clear();
  publicOffers.clear();

  const doomed = makeRoom({ code: "AAAA" });
  rooms.set("AAAA", doomed);
  rooms.set("BBBB", makeRoom({ code: "BBBB" }));
  publicOffers.set("offer-a", makeOffer({ offerId: "offer-a", roomCode: "AAAA" }));
  publicOffers.set("offer-b", makeOffer({ offerId: "offer-b", roomCode: "BBBB" }));

  removeRoomNow(makeStubIo(), doomed, "test:scoped-removal");

  assert.equal(publicOffers.has("offer-a"), false, "own offer removed");
  assert.equal(
    publicOffers.has("offer-b"),
    true,
    "another room's live offer must be untouched"
  );
  assert.equal(rooms.has("BBBB"), true, "another room must be untouched");
});

test("removeRoomNow: a room with no offer is unaffected", (t) => {
  t.after(() => {
    rooms.clear();
    publicOffers.clear();
  });
  rooms.clear();
  publicOffers.clear();

  const room = makeRoom({ code: "AAAA" });
  rooms.set("AAAA", room);

  // Private/ranked rooms have no public offer — must not throw.
  removeRoomNow(makeStubIo(), room, "test:no-offer");

  assert.equal(rooms.has("AAAA"), false);
  assert.equal(publicOffers.size, 0);
});
