# 444 ARENA — Free Play Reliability Backlog (RC-1 workstream)

**Programme context:** The contractual delivery target (12 January 2027) is the **complete
444 Arena platform** — player-facing Penalty444 Unity 3D animations, Chess444 multiplayer,
Draught444 multiplayer, real-money matches / wallet / mobile money, chat, accounts, security
and administration. See epics **#243–#248** (tracks **6Q–6V**).

**This document’s scope:** ONE reliability workstream under that programme — the evidence-backed
**Penalty444 Free Play** defect backlog (blockers B-1…B-6, issues #233–#238) plus the CI foundation
that gates Staging PRs. It does **not** redefine the whole release as Free Play-only.

**Explicit non-claims:** Wallet/economy remain **off** and incomplete for live money; Chess444 and
Draught444 remain Coming Soon (catalog/icons only); Unity player-facing real-match activation is
**not** Production-ready. Those gaps are tracked on #243–#246, not closed by this backlog.

**Audit base:** `feat/b6d3d-staging-preview` @ `13304130a87dc247d3bdd2467bdb0f59e24047bc`
(merge of PR #232; 17 commits ahead of `master` @ `aa301ddb`, 0 behind — clean fast-forward relationship)

**Audit date:** 2026-12-08 · **Mode:** read-only audit, no source changes

---

## 0. Baseline health — VERIFIED GREEN

The CI workflow never ran on any staging commit (see B-1), so the first question was whether
staging is actually sound. It is. Full CI-equivalent executed locally at the audit base:

| Gate | Command | Result |
|---|---|---|
| Unity presentation contract | `npm run test:unity-presentation` | **467 pass / 0 fail** |
| B6D3B streaming harness | `npx tsx --test src/lib/unity-stream-proof/*.test.ts` (4 files) | **67 pass / 0 fail** |
| B6D3B PR-1 security & delivery | `npm run test:unity-security-delivery` | **172 pass / 0 fail** |
| Web typecheck | `npx tsc --noEmit -p tsconfig.json` | **clean (no diagnostics)** |
| Web production build | `npm run build` | **success** (full route manifest emitted) |
| Realtime server build | `npm run build` (tsc) | **success** |

**Total: 706 tests passing, 0 failures, both builds green.**

Consequence for **this workstream**: the CI gap (B-1) is a **process/regression risk**, not a
current breakage. Staging is build-green at the audit base; the blockers below are behavioural
defects in the Penalty444 Free Play loop. Closing them improves multiplayer reliability but does
**not** by itself complete the contractual multi-game, Unity, or real-money programme.

---

## 1. Prioritized blocker list

Severity key — **S1** blocks Free Play reliability sign-off, **S2** should-fix before that
sign-off, **S3** deferrable past this workstream (still may matter for full-platform 6V).

### B-1 · CI does not run on Staging PRs — S1 (process)

**Status:** CONFIRMED (empirical)

`.github/workflows/ci.yml` triggers only on `master`:

```yaml
on:
  pull_request:
    branches: [master]
  push:
    branches: [master]
```

Every staging integration PR therefore merged with **zero** GitHub Actions verification.

**Evidence** — check-runs by commit:

| Commit | Check-runs |
|---|---|
| `aa301ddb` (master HEAD) | `Web — typecheck & build` ✅, `Realtime server — typecheck & build` ✅, + Dependabot |
| `b1010eb5` (PR #232 head) | **only** `Vercel Preview Comments` |
| `13304130` (staging HEAD) | **only** `Vercel Preview Comments` |

**Secondary gap:** `test:auth-recovery` is a registered npm script but is invoked by **no**
CI step, on any branch. Password-recovery logic is unguarded by CI everywhere.

**Suggested fix (smallest safe):** add `feat/b6d3d-staging-preview` to both trigger lists;
add an `Auth recovery tests` step running `npm run test:auth-recovery`. No job logic changes.

**Dependencies:** none. **Must land first** — it is the gate that verifies every other fix.

**Acceptance tests:** a PR targeting `feat/b6d3d-staging-preview` shows both CI jobs;
`check-runs` for its head commit lists `Web — typecheck & build` and
`Realtime server — typecheck & build`; the auth-recovery step appears and passes.

---

### B-2 · Rematch vote state is event-only — desyncs on reconnect/refresh — S1

**Status:** CONFIRMED (static analysis, server + client)

Rematch vote state lives in `room.rematchVotes` and is delivered to clients **only** through
the transient `match:rematch:update` event (`apps/realtime-server/src/socket/rematch.ts:175`).
It appears in **no** authoritative state snapshot:

- `emitMatchState` → `match:update` payload (`src/index.ts:720-739`) — no vote field.
- `buildRoomUpdatePayload` → `room:update` payload (`src/index.ts:654-665`) — no vote field.

The codebase already recognises exactly this class of bug and fixed it for picks, in the same
payload (`src/index.ts:710-718`):

```ts
// Reconnect/refresh safety: broadcast which roles have already locked a
// pick this round (booleans only — no lane data). This lets a rejoining
// client know an opponent has already locked ...
const picksLocked = { KICKER: ..., KEEPER: ... };
```

The identical treatment was never applied to `rematchVotes`.

**Reproduction:**
1. A and B complete a Free Play match.
2. A clicks Rematch. Server records `votes=[A]`, broadcasts `{votes:1, required:2}`.
3. B refreshes the tab (or suffers a brief network drop and reconnects).
4. B's client remounts; `rematchVotes` state re-initialises to `0`
   (`MatchRoomPanel.tsx` `onRematchUpdate` is the only writer, at line 2363).
5. **B's UI shows no pending rematch request.** A's UI shows "1/2, waiting for opponent".
6. If B waits for A rather than clicking, both wait indefinitely — the post-match loop deadlocks.

**Impact:** the post-match rematch is the primary Free Play retention loop. A refresh or a
mobile network blip on the results screen silently strands it.

**Suggested fix (smallest safe):** add vote state to the `match:update` payload, mirroring
`picksLocked` — e.g. `rematchVotes: room.rematchVotes.length`, `rematchRequired:
room.players.length`, and a self-flag `rematchVotedByMe` derived per-recipient (or ship the
voter-id list, which is already visible to both players via `lastRequesterId`). Client hydrates
its rematch state from `match:update` in addition to the existing event.

**Dependencies:** B-1 (so the fix is CI-verified).

**Acceptance tests:**
- Server unit: after one vote, the `match:update` payload reports `rematchVotes: 1`,
  `rematchRequired: 2`.
- Server unit: after `resetRoomForRematch`, the payload reports `rematchVotes: 0`.
- Server unit: after a decline, the payload reports `rematchVotes: 0`.
- Client: a remount that receives only `match:update` (no `match:rematch:update`) renders the
  pending-rematch state.
- Regression: existing `match:rematch:update` behaviour unchanged.

---

### B-3 · Public offers leak into the lobby after their room ends or is swept — S1

**Status:** CONFIRMED (static analysis)

The lobby offer broadcast applies **no** filter on the backing room's state
(`apps/realtime-server/src/socket/publicOffers.ts:102`):

```ts
offers: Array.from(publicOffers.values()).sort((a, b) => b.createdAt - a.createdAt),
```

Offer removal is **lazy only** — it happens when a player tries to join
(`publicOffers.ts:600`: `if (room.matchEnded) { publicOffers.delete(offerId); ... }`).
Nothing removes an offer when the match ends or the room is destroyed:

- `endMatch` (`src/index.ts:1300-1439`) never touches `publicOffers`. The only references to
  the map in `index.ts` are `.size` for diagnostics (line 633) and the host-grace loop (2223).
- `removeRoomNow` (`src/room/cleanup.ts:120`) is documented as the single point that prevents
  store leaks, and its own header enumerates the stores it guarantees: `rooms`,
  `tournamentMatchRooms`, `resolveRoundSeqByRoom`, spectator memberships, `playerActiveRooms`.
  **`publicOffers` is absent from that list, and `cleanup.ts` never imports it.**
- `sweepStaleRooms` (`cleanup.ts:189`) iterates `rooms` only.

**Result:** after a public-offer match finishes — or after the 60s sweeper deletes the room
outright — the offer stays in `publicOffers` and keeps being broadcast to every lobby viewer as
a joinable challenge. In the swept case it points at a room code that no longer exists. Lobby
viewers accumulate ghost challenges that fail only on click.

**Impact:** the public-offer lobby is the main matchmaking surface for Free Play beta. Ghost
entries make it look broken and waste every tester's click.

**Suggested fix (smallest safe):** have `removeRoomNow` and `endMatch` drop the offer for that
room code (add offer cleanup to the single-point helper, honouring its documented contract),
**and** filter the broadcast payload defensively so an orphan can never be advertised.
Both halves are small; the filter alone fixes the symptom, the cleanup fixes the leak.

**Dependencies:** B-1.

**Acceptance tests:**
- Server unit: offer is absent from the payload once its room has `matchEnded = true`.
- Server unit: `removeRoomNow` on an offer-backed room removes the offer from `publicOffers`.
- Server unit: payload never contains an offer whose `roomCode` is not in `rooms`.
- Regression: a live, waiting offer is still listed; host-disconnect grace revival still works.

---

### B-4 · Arena Chat can hang on "Loading chat…" forever — S2

**Status:** CONFIRMED (static analysis)

`fetchLobbyMessages` (`apps/web/src/lib/chat/lobbyChat.ts:64`) documents a contract it does
not keep — "Never throws — returns a friendly error result for the panel to render" — but has
**no `try`/`catch`** around its awaits.

In `@supabase/auth-js` 2.x, `getSession()` has no `try`/`catch` of its own: it awaits
`initializePromise` and `_acquireLock`, and `_acquireLock` wraps its body only in `finally`.
`LockAcquireTimeoutError` extends `Error`, **not** `AuthError`, so the library's `isAuthError`
conversion does not apply to it — it propagates and **rejects** `getSession()`. Lock
contention across browser tabs makes that reachable in normal use.

> **Correction (recorded deliberately).** An earlier revision of this entry claimed the inline
> `const { data: { session } } = ...` destructure threw a `TypeError` on null `data`. That is
> not supported: the declared return type of `getSession()` always has an object `data`
> (`{ session: Session }` or `{ session: null }`), so null `data` is not an observed path. The
> rejection above is the real mechanism, and a rejection throws at the `await` before any
> destructuring runs — so the **unguarded await** is the defect, not the destructure. The fix
> (try/catch at both boundaries) is unchanged and still correct.

The panel does not compensate — `loadMessages` (`LobbyChatPanel.tsx:52-64`) has no
`try`/`catch`/`finally`, so a rejection skips `setLoading(false)` at line 63:

```ts
const result = await fetchLobbyMessages();   // throws → nothing below runs
if (cancelledRef.current) return;
...
setLoading(false);                           // never reached
```

**Result:** permanent "Loading chat…" spinner, **no error message**, and no recovery — the
12s poller re-enters the same throwing path. This is the "Arena Chat initialization failure"
signature.

**Note on correctness of the rest of the feature:** the RLS migration
(`supabase/migrations/20260613120000_lobby_chat_v1.sql`) is sound — RLS on, SELECT limited to
`status='visible'` for `authenticated`, INSERT forced to `user_id = auth.uid()`, no
UPDATE/DELETE policy, grants match. No schema change is needed.

**Suggested fix (smallest safe):** wrap both lib functions in `try`/`catch` returning the
documented friendly-error result (honouring the existing contract), and use `try`/`finally`
in the panel so `setLoading(false)` always runs. Error-state UI already exists (`loadError`).

**Systemic note:** the same unguarded `getSession()` await pattern appears in **30 places**
across `apps/web/src`, including `src/lib/auth/playerIdentity.ts:14` (the match-join identity
path), `src/components/auth/RequireAuth.tsx:17` and `src/app/auth/login/page.tsx:40`. B-4
fixes only the two chat call sites — the surface this blocker was raised for. The rest is
recorded as a follow-up rather than fixed here, because a 30-site sweep is exactly the kind of
wide-ranging change this audit was told not to make unreviewed. See §6.

**Dependencies:** B-1.

**Acceptance tests:**
- Lib unit: a rejecting auth client yields `{ ok: false, error: … }`, does not throw.
- Lib unit: `getSession()` resolving with `data: null` yields `{ ok: false }`, does not throw.
- Lib unit: a rejecting PostgREST query yields `{ ok: false }`, does not throw.
- Component: after a failed load the panel renders the error and leaves loading state.
- Regression: happy path still renders messages oldest→newest with `mine` flagged.

---

### B-5 · Server emits rematch finalization events with no client listener — S2

**Status:** CONFIRMED (static analysis)

The server emits two UX signals during a slow post-match finalization
(`socket/rematch.ts:206` and `:217`):

- `match:rematch:finalizing` — emitted immediately when both players accept while
  `finalizationInFlight` is true.
- `match:rematch:still-finalizing` — emitted after `REMATCH_FINALIZATION_TIMEOUT_MS` (8000ms).

A repository-wide search of `apps/web/src` finds **no listener for either event**. The client
registers only `match:rematch:update`, `:accepted`, `:declined`
(`MatchRoomPanel.tsx:2363-2365`).

**Result:** when finalization is slow, both players sit on an unexplained frozen "waiting"
state for 8s+ with no feedback — the exact condition these events were added to communicate.
The server-side deferral machinery itself is correct (verified: `endMatch`'s `finally` clears
`pendingRematchReset` and the timeout handle before calling `resetRoomForRematch`, and cleanup
is correctly skipped afterwards via `matchEnded`).

**Suggested fix (smallest safe):** client-only — add the two listeners and surface a
"Finalizing previous match…" state on the existing rematch UI. No server change.

**Dependencies:** B-1; share a PR with B-2 (same client region, same feature).

**Acceptance tests:** component test asserting each event sets the finalizing state, and that
`match:rematch:accepted` clears it.

---

### B-6 · Lane controls can fall below the fold on short viewports — S2

**Status:** NOT YET REPRODUCED — requires browser QA at real viewport sizes

Static finding: `MatchRoomPanel.tsx` contains **no** `scrollIntoView` call and no sticky
positioning on the lane-control region, so there is no mechanism that brings the controls into
view when the round timer starts. Whether they actually fall below the fold is viewport- and
content-dependent and cannot be settled by reading source.

**Why this is not yet classified:** a prior review in this programme found a visual-QA artifact
had been captured on a fixed 584×863 canvas, which invalidated its desktop conclusions. I will
not assert a layout defect without measuring at genuine device viewports.

**Planned reproduction:** authorized browser QA against Staging Free Play — measure the lane
controls' bounding box against the visual viewport at 360×640, 390×844, 414×896 and
768×1024, during an active round with the timer running.

**Suggested fix (deferred until measured):** if confirmed, the minimal change is to scroll the
control region into view on round start, or make it sticky within the match column — chosen
only once the measurement shows which.

**Dependencies:** B-1; browser QA access to Staging.

---

## 2. Items explicitly investigated and found SOUND

Recording these so they are not re-opened. Each was a hypothesis I formed and then disproved
by reading the code:

| Hypothesis | Verdict |
|---|---|
| `resetRoomForRematch` never clears `pendingRematchReset` / its timeout → decline permanently broken, leaked timer | **FALSE.** `endMatch`'s `finally` (`index.ts:1417-1428`) clears both *before* calling the reset. |
| Deferred reset then schedules cleanup that tears down the new match | **FALSE.** `index.ts:1434` guard holds — `resetRoomForRematch` sets `matchEnded = false`, so cleanup is skipped. |
| A player leaving drops `room.players.length` to 1 → `votes===2` unreachable, deadlock | **FALSE.** `room.players` is never spliced or filtered anywhere; players carry a `present` flag, so vote math is stable across disconnects. |
| Lobby chat RLS/grants misconfigured | **FALSE.** Migration is correct and needs no change (see B-4). |
| Staging is broken because CI never ran | **FALSE.** 706 tests pass, both builds green (see §0). |

---

## 3. Safe implementation order

Each step is its own isolated worktree, branch and draft PR targeting **only**
`feat/b6d3d-staging-preview`.

| # | Item | Branch | Why this position |
|---|---|---|---|
| 1 | **B-1** CI coverage | `ci/staging-pr-coverage` | Infrastructure-only, zero runtime risk. Must land first so every later PR is actually verified. |
| 2 | **B-3** offer leak | `fix/public-offer-stale-cleanup` | Server-only, self-contained, no client coupling. Highest tester-visible win. |
| 3 | **B-2** + **B-5** rematch sync | `fix/rematch-vote-state-sync` | Server payload + client hydration + the two missing listeners — one coherent feature area, reviewed together. |
| 4 | **B-4** chat resilience | `fix/lobby-chat-error-resilience` | Client/lib-only, fully isolated from gameplay. |
| 5 | **B-6** lane controls | `fix/lane-controls-viewport` | Blocked on browser-QA measurement; scope decided by data. |

Rationale for not batching: B-1 must be independently verifiable; B-2/B-3 touch the realtime
server's authoritative state and deserve separate review; B-4 cannot regress gameplay and so
can land in parallel once B-1 is in.

---

## 4. Priority within this Free Play reliability workstream

**Block Free Play reliability sign-off:** B-1, B-2, B-3.
**Should-fix before Free Play reliability sign-off:** B-4, B-5, B-6.
**Deferrable past this workstream’s sign-off:** nothing in B-1…B-6 — this backlog was held to
the Free Play loop on purpose.

**Tracked elsewhere in the contractual programme (not complete; not claimed done here):**

| Area | Status at audit base | Epic |
| --- | --- | --- |
| Chess444 multiplayer | Coming Soon / icons only — no playable modules | #243 (6Q) |
| Draught444 multiplayer | Coming Soon / icons only — no playable modules | #244 (6R) |
| Unity player-facing real-match 3D | Code gated default-off; prototype visuals; B6D3D not authorized | #245 (6S) |
| Wallet / real-money / mobile money | Server ledger exists fail-closed; UI Coming Soon; no payment provider | #246 (6T) |
| Rematch / chat / offers / mobile controls | Child issues #234–#238 under this workstream | #247 (6U) |
| CI / security / full-contract release acceptance | B-1 / #233 starts the gate; Production cutover separate | #248 (6V) |

Lint debt remains intentionally non-blocking for CI.

---

## 5. Evidence & reproducibility

Every §0 figure is reproducible from the audit base with the CI workflow's own commands and
its documented placeholder env (`NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-placeholder-anon-key`). Each blocker above cites exact
file:line at `13304130`. No production system was contacted during this audit; no source file
was modified.

**Still outstanding for Free Play reliability sign-off** (not yet executed): reconnect/completion/
persistence runs and mobile QA against Staging Free Play via authorized browser QA — these
need a live Staging session and are the remaining gap between this backlog and a Free Play
reliability RC. Full-platform contractual acceptance remains under #248 (6V) after 6Q–6T land.

---

## 6. Follow-up recorded, deliberately not fixed here

### F-1 · Unguarded `getSession()` awaits across the web app

`supabase.auth.getSession()` can reject (see B-4 for the mechanism). The same unguarded await
pattern appears in **30 locations** in `apps/web/src`, found by sweeping for the inline
destructure form:

```
src/lib/auth/playerIdentity.ts:14            ← match-join identity path
src/components/auth/RequireAuth.tsx:17       ← auth gate
src/app/auth/login/page.tsx:40               ← login
src/components/layout/Navbar.tsx:128
src/lib/admin/useIsAdmin.ts:33
src/lib/feedback/betaFeedback.ts:80
src/lib/economy/tournamentEntryClient.ts:28
src/lib/tournament/useTournamentRealtime.ts:178
src/components/matches/MatchHistoryList.tsx:77
… and 21 more (admin, tournament, social, account, leaderboard surfaces)
```

`playerIdentity.ts` is the one worth attention for the Free Play beta: `MatchRoomPanel` gates
its room join on `if (!identity) return;`, and identity comes from `getCurrentPlayerIdentity()`.
A rejection there leaves `identity` null, so the player never joins the match room.

**Why not fixed in this audit:** B-4's scope was the Arena Chat blocker. A 30-site sweep
touching auth, admin, tournament and economy surfaces is a wide-ranging change that needs its
own review and its own tests, and several of those call sites sit outside this Free Play
reliability workstream. Raising it as a separate, properly scoped piece of work is the right
call rather than widening a blocker fix.

**Suggested shape:** a single shared helper (the `readSessionUserId` + try/catch pattern B-4
introduces) adopted call site by call site, highest-traffic first — `playerIdentity.ts`,
`RequireAuth.tsx`, `Navbar.tsx` — each with its own test.

**Severity:** S2 for `playerIdentity.ts` (Free Play match join); S3 for the rest (admin,
tournament and economy surfaces — track under broader programme QA / #248, not as Free Play
blockers in this document).
