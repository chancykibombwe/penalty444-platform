/**
 * Beta audit B-2 (#234) + B-5 (#237) — client rematch wiring guards.
 *
 * `MatchRoomPanel` is a very large client component wired to socket.io and
 * Supabase auth; rendering it in a unit test is not practical. These are
 * static source guards over its wiring, the same approach
 * `LaneGlyph.test.tsx` uses for the match summary glyphs.
 *
 * Each guard is written to FAIL if the wiring it protects is removed — the
 * patterns are checked against deliberately mutated source at the bottom of
 * this file, so a guard cannot silently become vacuous (a regex that can
 * never fail protects nothing).
 *
 * What they protect:
 *
 *   B-2 — rematch vote state must be rehydrated from the authoritative
 *   `match:update` snapshot. It previously arrived only via the transient
 *   `match:rematch:update` event, so a refresh or reconnect on the results
 *   screen lost it and the post-match loop could deadlock.
 *
 *   B-5 — the server has always emitted `match:rematch:finalizing` and
 *   `match:rematch:still-finalizing`; the client had no listener for
 *   either, so a slow finalization froze the screen with no explanation.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const PANEL_PATH = path.join(__dirname, "MatchRoomPanel.tsx");
const panelSource = readFileSync(PANEL_PATH, "utf8");

// ---------------------------------------------------------------------------
// The patterns under test, named so the vacuity check below can reuse them.
// ---------------------------------------------------------------------------

const PATTERNS = {
  payloadDeclaresVotes: /rematchVotes\?:\s*number/,
  payloadDeclaresRequired: /rematchRequired\?:\s*number/,
  payloadDeclaresVoterIds: /rematchVoterIds\?:\s*string\[\]/,
  hydratesVotes: /setRematchVotes\(data\.rematchVotes\)/,
  hydratesRequired: /setRematchRequired\(data\.rematchRequired\)/,
  hydratesOwnVote:
    /voterIds\.includes\(identity\.playerId\)\)\s*\{[\s\S]{0,60}?setRematchRequested\(true\)/,
  guardsOlderServer: /data\.rematchVotes\s*!==\s*undefined/,
  onFinalizing: /socket\.on\("match:rematch:finalizing",/,
  onStillFinalizing: /socket\.on\("match:rematch:still-finalizing",/,
  offFinalizing: /socket\.off\("match:rematch:finalizing",/,
  offStillFinalizing: /socket\.off\("match:rematch:still-finalizing",/,
  rejoinDeclaresRematchOpen: /rematchOpen\?:\s*boolean/,
  rejoinStaysWhenRematchOpen: /if\s*\(\s*data\.rematchOpen\s*\)\s*\{/,
  rejoinHydratesVotes:
    /if \(data\.rematchOpen\) \{[\s\S]*?setRematchVotes\(data\.rematchVotes\);/,
} as const;

// ---------------------------------------------------------------------------
// B-2 — vote state reaches the client in an authoritative snapshot
// ---------------------------------------------------------------------------

test("B-2: MatchUpdatePayload declares the rematch vote fields", () => {
  assert.match(panelSource, PATTERNS.payloadDeclaresVotes);
  assert.match(panelSource, PATTERNS.payloadDeclaresRequired);
  assert.match(panelSource, PATTERNS.payloadDeclaresVoterIds);
});

test("B-2: match:update rehydrates the vote count and required count", () => {
  assert.match(
    panelSource,
    PATTERNS.hydratesVotes,
    "onMatchUpdate must apply the authoritative vote count, or a refresh " +
      "on the results screen shows 0/2 while the opponent is waiting"
  );
  assert.match(panelSource, PATTERNS.hydratesRequired);
});

test("B-2: a reconnecting player's own vote is restored from voter ids", () => {
  assert.match(
    panelSource,
    PATTERNS.hydratesOwnVote,
    "without this a refresh invites a duplicate rematch click"
  );
});

test("B-2: match:update hydration never downgrades this player's pending request", () => {
  // A broadcast snapshot can predate the server recording a vote this
  // player just cast. Downgrading from it would clear the optimistic
  // request with nothing to restore it. Found by review of this change.
  //
  // Scope: onMatchUpdate only. The rematchOpen rejoin path intentionally
  // syncs both ways because it answers THIS socket's own room:join.
  const onMatchUpdateStart = panelSource.indexOf("function onMatchUpdate");
  const onMatchRejoinStart = panelSource.indexOf("function onMatchRejoinState");
  assert.ok(onMatchUpdateStart >= 0 && onMatchRejoinStart > onMatchUpdateStart);
  const onMatchUpdateSource = panelSource.slice(
    onMatchUpdateStart,
    onMatchRejoinStart
  );
  assert.doesNotMatch(
    onMatchUpdateSource,
    /setRematchRequested\(\s*voterIds\.includes\(/,
    "onMatchUpdate hydration must only ever set rematchRequested true"
  );
});

test("B-2: rematchOpen rejoin syncs rematchRequested from voter ids both ways", () => {
  assert.match(
    panelSource,
    /if \(data\.rematchOpen\) \{[\s\S]*?setRematchRequested\(voterIds\.includes\(identity\.playerId\)\)/,
    "own-socket rejoin must clear a stale optimistic rematchRequested"
  );
});

test("B-2: hydration is guarded so an older server is tolerated", () => {
  // An older realtime server omits these fields. The client must then
  // leave its event-driven state alone rather than zeroing it.
  assert.match(panelSource, PATTERNS.guardsOlderServer);
});

test("B-2: the pre-existing transient event handler is still wired", () => {
  // The snapshot is additive — it must not have replaced live updates.
  assert.match(panelSource, /socket\.on\("match:rematch:update",/);
  assert.match(panelSource, /socket\.off\("match:rematch:update",/);
});

test("B-2: ended rejoin stays on results when rematchOpen", () => {
  // Without this, match:rejoinState_ended redirects to /lobby and the
  // rematch snapshot never helps a refresh/reconnect on results.
  assert.match(panelSource, PATTERNS.rejoinDeclaresRematchOpen);
  assert.match(
    panelSource,
    PATTERNS.rejoinStaysWhenRematchOpen,
    "onMatchRejoinState must keep the results screen when rematchOpen"
  );
  assert.match(panelSource, PATTERNS.rejoinHydratesVotes);
});

// ---------------------------------------------------------------------------
// B-5 — the finalization events finally have listeners
// ---------------------------------------------------------------------------

test("B-5: both finalization events are subscribed", () => {
  assert.match(
    panelSource,
    PATTERNS.onFinalizing,
    "the server emits match:rematch:finalizing; without a listener the " +
      "screen freezes with no explanation"
  );
  assert.match(panelSource, PATTERNS.onStillFinalizing);
});

test("B-5: both finalization listeners are removed on cleanup", () => {
  // A listener added without a matching `off` leaks across remounts.
  assert.match(panelSource, PATTERNS.offFinalizing);
  assert.match(panelSource, PATTERNS.offStillFinalizing);
});

test("B-5: every socket.on in the rematch family has a matching socket.off", () => {
  const on = [...panelSource.matchAll(/socket\.on\("(match:rematch[^"]*)"/g)].map(
    (m) => m[1]
  );
  const off = [
    ...panelSource.matchAll(/socket\.off\("(match:rematch[^"]*)"/g),
  ].map((m) => m[1]);

  assert.ok(on.length >= 5, `expected >=5 rematch listeners, saw ${on.length}`);
  assert.deepEqual(
    [...on].sort(),
    [...off].sort(),
    "each rematch listener must be torn down"
  );
});

test("B-5: the finalizing notice is rendered and clearable", () => {
  // State that is set but never shown would leave the bug user-visible.
  assert.match(
    panelSource,
    /rematchFinalizing\s*\?\s*\(/,
    "the finalizing state must drive rendered output"
  );
  assert.match(
    panelSource,
    /setRematchFinalizing\(null\)/,
    "the notice must be cleared when the rematch lands or is declined"
  );
});

test("B-5: 'Waiting for opponent' is suppressed while finalizing", () => {
  // Both players have already accepted at that point, so the old copy
  // would be actively misleading.
  assert.match(panelSource, /!rematchFinalizing\s*\?\s*\(/);
});

// ---------------------------------------------------------------------------
// Vacuity check — prove each guard can actually fail.
//
// A guard that matches no matter what the source says is worthless. For
// every pattern above, delete the thing it looks for and assert the
// pattern then fails to match.
// ---------------------------------------------------------------------------

test("meta: every guard pattern fails on source with its target removed", () => {
  const removals: Record<keyof typeof PATTERNS, RegExp> = {
    payloadDeclaresVotes: /rematchVotes\?: number;/g,
    payloadDeclaresRequired: /rematchRequired\?: number;/g,
    payloadDeclaresVoterIds: /rematchVoterIds\?: string\[\];/g,
    hydratesVotes: /setRematchVotes\(data\.rematchVotes\);/g,
    hydratesRequired: /setRematchRequired\(data\.rematchRequired\);/g,
    hydratesOwnVote:
      /if \(voterIds\.includes\(identity\.playerId\)\) \{[\s\S]*?\n\s*\}/g,
    guardsOlderServer: /data\.rematchVotes !== undefined/g,
    onFinalizing: /socket\.on\("match:rematch:finalizing", [^)]*\);/g,
    onStillFinalizing: /socket\.on\("match:rematch:still-finalizing", [^)]*\);/g,
    offFinalizing: /socket\.off\("match:rematch:finalizing", [^)]*\);/g,
    offStillFinalizing: /socket\.off\("match:rematch:still-finalizing", [^)]*\);/g,
    rejoinDeclaresRematchOpen: /rematchOpen\?: boolean;/g,
    rejoinStaysWhenRematchOpen: /if \(data\.rematchOpen\) \{/g,
    // Unique to the rematchOpen rejoin path (onMatchUpdate has no rematchOpen).
    rejoinHydratesVotes:
      /if \(data\.rematchOpen\) \{[\s\S]*?setRematchVotes\(data\.rematchVotes\);/g,
  };

  for (const key of Object.keys(PATTERNS) as (keyof typeof PATTERNS)[]) {
    const removal = removals[key];

    // The removal pattern must itself match the real source, otherwise
    // this check is testing nothing.
    assert.match(
      panelSource,
      removal,
      `vacuity check for "${key}" is broken: its removal pattern does not ` +
        `match the real source, so nothing was actually removed`
    );

    const mutated = panelSource.replace(removal, "");

    assert.doesNotMatch(
      mutated,
      PATTERNS[key],
      `guard "${key}" is VACUOUS: it still matches after its target was ` +
        `removed, so it would never catch a regression`
    );
  }
});
