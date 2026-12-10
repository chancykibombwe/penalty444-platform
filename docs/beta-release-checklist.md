# 444 ARENA — Release Checklist (contractual programme + Free Play RC)

**Contractual delivery deadline:** 12 January 2027.

**Full contractual product (NOT Free Play alone):** Penalty444 3D, Chess444,
Draught444, real-money wallet, mobile money, Arena Chat, and admin tooling.
Free Play / wallet-off Staging work is an intermediate reliability slice toward
that programme — it must never be described as the final contractual product.

**This document's RC slice:** Penalty444 Free Play web reliability on Staging
(`feat/b6d3d-staging-preview`), with economy flags remaining off until a later
authorized activation. Companion evidence: `docs/beta-release-backlog.md`.

**Staging HEAD at PR #242 readiness:** `49528906ecf135303aa26ea9e4a1f8c65038a1c1`

---

## 0. Contractual programme map (12 Jan 2027)

| Workstream | Contractual role | Staging status (this RC) |
|---|---|---|
| Penalty444 3D | Core 1v1 product + Unity presentation path | Free Play reliability in progress; Unity cohort still gated |
| Chess444 | Required game | Not shipped as playable product in this RC |
| Draught444 | Required game | Not shipped as playable product in this RC |
| Real-money wallet | Required economy | Present in codebase; **must stay off** until authorized |
| Mobile money | Required payments | Code/docs exist under economy/payments paths; **flags stay off** until authorized |
| Arena Chat | Required social surface | Client resilience in #242; **Staging DB table may be missing** (see §7) |
| Admin | Required ops / moderation | Routes exist; depends on Chat/feedback tables + service role |

Crush444 / Card444 “Coming Soon” placeholders are **not** substitutes for the
contractual Chess444 / Draught444 deliveries.

---

## 1. Free Play reliability blockers (RC slice)

| ID | Blocker | Sev | Issue | PR | Status |
|---|---|---|---|---|---|
| B-1 | CI does not run on Staging PRs; auth-recovery tests run nowhere | S1 | #233 | #239 | **MERGED** to Staging |
| B-2 | Rematch vote state event-only — desyncs on reconnect | S1 | #234 | #241 | **MERGED** to Staging (incl. rematch-window rejoin + abort gate) |
| B-3 | Public offers leak into lobby after room ends/destroyed | S1 | #235 | #240 | **MERGED** to Staging |
| B-4 | Arena Chat can hang on "Loading chat…" forever | S2 | #236 | #242 | **Code fixed in this PR — Staging E2E blocked on DB** (see §7) |
| B-5 | Rematch finalization events had no client listener | S2 | #237 | #241 | **MERGED** to Staging |
| B-6 | Lane controls may fall below fold on short viewports | S2 | #238 | — | **Open — needs viewport measurement** |

Stack merge order completed through #241. **#242 is the remaining reliability PR.**

---

## 2. Merge order

```
#239  ci/staging-pr-coverage              (B-1)  ← MERGED
 └── #240  fix/public-offer-stale-cleanup (B-3)  ← MERGED
      └── #241 fix/rematch-vote-state-sync (B-2 + B-5)  ← MERGED
           └── #242 fix/lobby-chat-error-resilience (B-4)  ← THIS PR
```

---

## 3. Verification evidence (code / CI)

Local gates expected at #242 tip (after Staging merge):

| Gate | Expectation |
|---|---|
| realtime `npm test` | includes public-offer + rematch suites from Staging |
| web `test:unity-presentation` (incl. rematch + lobbyChat) | pass |
| web `test:auth-recovery` | pass |
| `npx tsc --noEmit` (web) + realtime `tsc` | clean |
| GitHub Actions Web + Realtime jobs on PR head | SUCCESS |

**Important:** lobbyChat tests are mostly static wiring guards plus
`readSessionUserId` unit checks — they pin that try/catch / `finally` exist.
They do **not** simulate a rejecting Supabase client, and they are **not**
proof that Staging Chat works end-to-end against a live
`lobby_chat_messages` table (§7).

---

## 4. Test-infrastructure note

Realtime tests use `tsc -p tsconfig.test.json` + explicit `node --test` file
list (directory mode hangs on `server.listen`). Web chat tests are registered
on `test:unity-presentation` via `src/lib/chat/lobbyChat.test.ts`.

---

## 5. Still open before Free Play RC sign-off

### 5.1 B-6 — lane controls viewport measurement

Needs live match UI measurement at 360×640, 390×844, 414×896, 768×1024.
`/guest` is insufficient (local AI practice, not `MatchRoomPanel`).

### 5.2 Live Staging gameplay / Chat QA

- [ ] Reconnect mid-match (both roles)
- [ ] Full match completion including sudden death
- [ ] Rematch loop across refresh (**B-2**) and slow finalization (**B-5**)
- [ ] Public offer lifecycle after finish (**B-3**)
- [ ] Arena Chat load/send/recovery **after** `lobby_chat_messages` exists on Staging (**B-4**, §7)
- [ ] Mobile QA; match history / leaderboard persistence

### 5.3 Contractual programme gaps (beyond this RC)

- [ ] Chess444 playable delivery plan
- [ ] Draught444 playable delivery plan
- [ ] Penalty444 3D Unity player-facing gate completion
- [ ] Authorized wallet + mobile-money activation plan (separate from Free Play RC)
- [ ] Admin moderation against live Chat/feedback tables
- [ ] Production cutover authorization (not implied by Staging merges)

### 5.4 Owner decisions

- [ ] Review and merge #242 to Staging
- [ ] Authorize Staging Supabase migration for Chat (§7) — **separate from this PR**
- [ ] Authorize Staging browser QA for §5.1–§5.2
- [ ] Release/deploy approval — not sought by this checklist alone

---

## 6. Explicitly untouched by #242

No Production contact. No env edits. No migrations applied. No wallet/economy
activation. No rematch / public-offer / Unity / realtime gameplay rule changes
in the incremental #242 diff (those landed via #239–#241 on Staging).

---

## 7. Arena Chat Staging database dependency (BLOCKING for live Chat)

### 7.1 Fact

Connected Staging Supabase currently exposes only a small public surface and
**does not expose `public.lobby_chat_messages`**. The web client reads/writes
that table (`apps/web/src/lib/chat/lobbyChat.ts`).

Therefore:

- The B-4 client fix (never-throw fetch/send + spinner `finally` + retry UI)
  prevents hung "Loading chat…" and surfaces a recoverable error.
- That is **not** proof that Arena Chat works on Staging.
- Until the table + RLS exist, load/send will fail at the Supabase query layer
  (typically a missing-relation / schema-cache error returned as
  `Could not load chat` / `Could not send`).

### 7.2 Migration already in repo (DO NOT apply from this PR)

Canonical SQL (already reviewed in-repo, **not applied by this work**):

- `supabase/migrations/20260613120000_lobby_chat_v1.sql`
  - creates `public.lobby_chat_messages`
  - enables RLS
  - SELECT visible rows for `authenticated`
  - INSERT own visible rows for `authenticated`
  - no UPDATE/DELETE for clients
- Related admin audit support (optional later):
  `supabase/migrations/20260627160000_admin_audit_log_v1.sql`

### 7.3 Proposed safe Staging migration plan (authorization required)

1. **Inventory:** confirm Staging public tables; confirm `profiles` exists
   (username resolution dependency).
2. **Dry-run:** apply `20260613120000_lobby_chat_v1.sql` on a Staging clone or
   via Supabase migration preview — not Production.
3. **Apply Staging only** with explicit owner authorization; record migration
   version in Supabase migration history.
4. **Verify:** authenticated SELECT/INSERT via RLS; unauthenticated denied;
   oversized/empty messages rejected by CHECK constraints.
5. **Smoke:** Lobby Chat load, send, refresh, cooldown (no duplicate sends),
   forced network failure recovery.
6. **Admin (later):** only after audit log migration + service-role secrets are
   present and authorized.
7. **Production:** separate change window; never piggy-back on Free Play RC.

**This PR must not run migrations or edit environment variables.**

---

## 8. Review history (stack)

Independent review of the earlier stack found B-2 upgrade-only hydration
defect (`52f4c829`); later #241 merge readiness added rematch-window rejoin,
abort exclusion, and both-ways `rematchOpen` sync. Those are on Staging via
#241 and are not re-litigated in #242's incremental Chat scope.
