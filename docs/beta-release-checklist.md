# 444 ARENA / Penalty444 — Beta Release Checklist (RC-1)

**Scope:** Penalty444 Free Play web beta only. Wallet/economy off. No new games, no cosmetic expansion.

**Audit base:** `feat/b6d3d-staging-preview` @ `13304130a87dc247d3bdd2467bdb0f59e24047bc`

Companion to `docs/beta-release-backlog.md`, which holds the audit evidence and reasoning.
This file tracks **state**: what is done, what is proven, and what is still open.

---

## 1. Blocker status

| ID | Blocker | Sev | Issue | PR | Status |
|---|---|---|---|---|---|
| B-1 | CI does not run on Staging PRs; auth-recovery tests run nowhere | S1 | #233 | #239 | **Fixed, CI-verified** |
| B-2 | Rematch vote state event-only — desyncs on reconnect | S1 | #234 | #241 | **Fixed, locally verified** (one self-review defect found and corrected — see §6) |
| B-3 | Public offers leak into lobby after room ends/destroyed | S1 | #235 | #240 | **Fixed, locally verified** |
| B-4 | Arena Chat can hang on "Loading chat…" forever | S2 | #236 | #242 | **Fixed, locally verified** |
| B-5 | Rematch finalization events had no client listener | S2 | #237 | #241 | **Fixed, locally verified** |
| B-6 | Lane controls may fall below fold on short viewports | S2 | #238 | — | **Open — needs viewport measurement** |

All PRs are **draft** and target **only** `feat/b6d3d-staging-preview`. None merged. No production
deployment, no configuration change, no wallet/economy activation.

---

## 2. Merge order

The PRs are a stack, each merging into the next, matching the dependency order in the backlog:

```
#239  ci/staging-pr-coverage              (B-1)  ← merge first
 └── #240  fix/public-offer-stale-cleanup (B-3)
      └── #241 fix/rematch-vote-state-sync (B-2 + B-5)
           └── #242 fix/lobby-chat-error-resilience (B-4)
```

Each PR's own commit is independently reviewable; the parent's commits drop out of the diff as
the parent lands.

**B-1 must merge first** — it is the gate that makes the others CI-verifiable on Staging.

> **After merging #239:** #240/#241/#242 were branched before the trigger fix existed, so their
> merge commits still carry the old `branches: [master]` workflow and GitHub Actions does not
> run on them. Once #239 is in Staging, use **Update branch** on each remaining PR to pick up
> the new trigger; CI then runs. Until then, the only verification for those PRs is the local
> run recorded in §3.

---

## 3. Verification evidence

### 3.1 Baseline at the audit base (before any change)

Run with the CI workflow's own commands and its documented placeholder env
(`NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-placeholder-anon-key`).

| Gate | Result |
|---|---|
| `npm run test:unity-presentation` | 467 pass / 0 fail |
| B6D3B streaming harness (4 files) | 67 pass / 0 fail |
| `npm run test:unity-security-delivery` | 172 pass / 0 fail |
| `npm run test:auth-recovery` | 21 pass / 0 fail |
| `npx tsc --noEmit -p tsconfig.json` | clean |
| `npm run build` (web) | success |
| `npm run build` (realtime-server) | success |

**727 tests passing at the base**, of which only **706 were CI-gated** — the 21 auth-recovery
tests were invoked by no CI step on any branch.

This matters for the release decision: **Staging was never broken.** B-1 is a regression-risk
gap, not an outage.

### 3.2 At the stack tip (all five fixes applied)

| Gate | Result |
|---|---|
| realtime `npm test` *(new suite)* | 22 pass / 0 fail |
| web `test:unity-presentation` (15 files) | 491 pass / 0 fail |
| web `test:unity-security-delivery` | 172 pass / 0 fail |
| web `test:auth-recovery` | 21 pass / 0 fail |
| web streaming harness | 67 pass / 0 fail |
| `npx tsc --noEmit` | clean |
| web + realtime builds | success |

**773 tests passing**, up from 727 — **46 added** by this work (22 realtime, 12 rematch
wiring guards, 12 chat) with **0 regressions**. All 773 are CI-gated once B-1 lands.

### 3.3 CI gate proven live

PR #239 targets Staging and carries its own fix, so it self-proves. Its head commit
`1ed8933d` check-runs:

```
Web — typecheck & build:            completed/success
Realtime server — typecheck & build: completed/success
```

Before the fix, Staging HEAD `13304130` and PR #232's head `b1010eb5` carried **only**
`Vercel Preview Comments` — zero GitHub Actions — while master HEAD `aa301ddb` carried both
jobs. That contrast is the evidence the gap was real.

---

## 4. Test-infrastructure change worth knowing about

The realtime server — the authoritative gameplay process — previously had **no test runner and
no tests**; its CI job ran `tsc` alone. It now has a suite, added with **no new dependency**:
the existing TypeScript emits tests to `dist-test/` and Node's built-in runner executes them. A
separate `tsconfig.test.json` keeps tests out of the production `dist/` that `npm start` serves
(verified: 0 test files emitted by `npm run build`).

**Trap recorded in `tsconfig.test.json`:** `npm test` lists compiled test files explicitly.
Pointing the runner at the directory (`node --test dist-test`) executes the compiled server
entry, which calls `server.listen(4000)` at import time and never exits — the run hangs forever
with no output.

---

## 5. Still open before RC sign-off

### 5.1 B-6 — lane controls viewport measurement

Not yet classified. `MatchRoomPanel.tsx` has no `scrollIntoView` and no sticky positioning on
the lane-control region, so nothing brings the controls into view when the round timer starts —
but whether they actually fall below the fold is viewport- and content-dependent and cannot be
settled by reading source.

Deliberately unclassified rather than guessed: an earlier review in this programme found a
visual-QA artifact captured on a fixed 584×863 canvas, which invalidated its desktop
conclusions.

**Needs:** measurement of the lane controls' bounding box against the visual viewport at
360×640, 390×844, 414×896 and 768×1024, during an active round with the timer running.

**Why not done here:** reaching `MatchRoomPanel` requires a real socket match — the realtime
server plus two identified players in a room. `/guest` is a self-contained local AI practice
mode and does not exercise the real match UI, so it cannot stand in.

### 5.2 Gameplay QA not yet executed

These need a live Staging session and are the remaining gap between this checklist and an RC
sign-off:

- [ ] Reconnect mid-match (both roles), including during an active round timer
- [ ] Full match completion including sudden death
- [ ] Rematch loop across a refresh — **the B-2 fix's real-world acceptance test**
- [ ] Rematch loop with a slow finalization — **the B-5 notice appearing**
- [ ] Public offer lifecycle: create → match → finish → confirm it leaves the lobby (**B-3**)
- [ ] Arena Chat load, send, and recovery from a forced network failure (**B-4**)
- [ ] Mobile QA on real devices (portrait and landscape)
- [ ] Persistence: match history / leaderboard rows written correctly

### 5.3 Owner decisions required

- [ ] Review and merge #239 (then Update branch on the rest — see §2)
- [ ] Review and merge #240, #241, #242 in order
- [ ] Authorize Staging browser QA access for §5.1 and §5.2
- [ ] Release/deploy approval — not sought here and not implied by any of the above

---

## 6. Explicitly out of scope and untouched

Wallet/economy (stays off), tournaments, Unity cohort delivery, the other four games
(Chess444, Draught444, Crush444, Card444 remain Coming Soon and non-interactive), and the
documented lint debt.

No production system was contacted during this work. No credentials were read, written or
rotated. No database migration was added or run.

---

## 6. Review pass and correction

An independent review pass was run over the cumulative stack diff (#242, which carries
#240 and #241). It found one real defect **in this work's own B-2 hydration**, corrected in
`52f4c829` before any merge:

The hydration derived `rematchRequested` straight from `rematchVoterIds`, so a snapshot
predating the server recording *this* player's vote downgraded their optimistic request to
false — and nothing restored it, because `onRematchUpdate` only ever sets that flag false
(when `votes === 0`) and never back to true.

Failure path: match ends, A clicks Rematch (optimistically `requested = true`, emits
`match:rematch`); before the vote is recorded B reconnects, and its `room:join` calls
`emitMatchState`, broadcasting `match:update` with zero votes; A's hydration clears the flag;
A's vote then lands, setting `votes = 1` but leaving `requested = false`. A ends with
`votes=1, requested=false`, which suppresses "Waiting for opponent…" and instead shows A the
"opponent wants a rematch" prompt for A's own request. Recoverable by clicking again (the
server dedupes via `includes`), but the state shown is wrong.

Fixed by making the hydration **upgrade-only**. The downgrade stays owned by
`onRematchUpdate` and the two rematch reset blocks, which already cover decline, match end and
post-reset. A guard pins it, and the vacuity meta-test confirms the updated guards still
discriminate.

Other items checked during the pass and found sound, recorded so they are not re-opened:

| Checked | Verdict |
|---|---|
| Does the offer filter leak player data to spectators? | No. `match:update` already carried both player ids via `roles`/`kickerPlayerId`/`keeperPlayerId`, and `match:rematch:update` already broadcast `lastRequesterId` to the room. |
| Could the offer filter resurrect a consumed offer after a rematch? | No. The join handler deletes the offer before `evaluateMatchStart`, so a started match has no offer to resurrect. |
| Could deleting an offer outside `publicOffers.ts` break an armed host-grace timer? | No. The timer callback re-reads `publicOffers`, no-ops when the offer is gone, and clears its own map entry. |
| Does the production `dist/` now ship test files? | No — verified 0 test files emitted by `npm run build`. |
| Does hiding ended-room offers hide a legitimate host-reconnecting offer? | No. Its room still exists with `matchEnded: false`, so it stays visible; a test pins this. |
