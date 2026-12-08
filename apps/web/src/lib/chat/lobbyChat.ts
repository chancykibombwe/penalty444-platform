"use client";

/**
 * Lobby Chat client helper.
 *
 * Thin, safe wrapper over the `public.lobby_chat_messages` table.
 * - No money, gameplay, auth, or realtime-server logic here.
 * - RLS allows authenticated users to SELECT visible rows and INSERT their
 *   own visible row only; there is no update/delete path.
 * - Usernames are resolved from the publicly-readable `profiles` table. We
 *   NEVER expose user ids or emails to the UI.
 * - Message text is returned raw and must be rendered as plain text by the
 *   UI (React escapes by default — no dangerouslySetInnerHTML anywhere).
 */

import { supabase } from "../supabase/client";

export const CHAT_MESSAGE_MAX_LENGTH = 280;
/** Client-side cooldown between sends (ms). Light anti-spam for v1. */
export const CHAT_SEND_COOLDOWN_MS = 8000;
/** How many newest visible messages to fetch. */
export const CHAT_FETCH_LIMIT = 40;

type LobbyChatRow = {
  id: string;
  created_at: string;
  user_id: string;
  message: string;
};

export type LobbyChatMessage = {
  id: string;
  createdAt: string;
  /** Resolved display name; never the raw user id or email. */
  username: string;
  message: string;
  /** True when this message belongs to the current viewer. */
  mine: boolean;
};

export type FetchLobbyMessagesResult =
  | { ok: true; messages: LobbyChatMessage[] }
  | { ok: false; error: string };

export type SendLobbyMessageResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Read the signed-in user id out of a `supabase.auth.getSession()` result
 * without trusting its shape (beta audit B-4, issue #236).
 *
 * The real defect was the *unguarded await*, not the destructure. In
 * @supabase/auth-js 2.x, `getSession()` has no try/catch of its own: it
 * awaits `initializePromise` and `_acquireLock`, and `_acquireLock` wraps
 * its body only in `finally`. A `LockAcquireTimeoutError` — which extends
 * `Error`, not `AuthError`, so the library's `isAuthError` conversion does
 * not apply to it — therefore propagates and **rejects** `getSession()`.
 * Lock contention across tabs makes that reachable in normal use.
 *
 * A rejection throws at the `await`, before any destructuring runs. It
 * escaped `fetchLobbyMessages`, whose documented contract is that it never
 * throws, and stranded the chat panel on its loading spinner forever. The
 * try/catch in both exported functions is the fix for that.
 *
 * This helper is the smaller, complementary half: it keeps session reading
 * total, so a shape the declared type does not promise cannot produce a
 * second failure mode. Note the declared return type of `getSession()`
 * always has an object `data` (`{ session: Session }` or
 * `{ session: null }`), so `data` being null is defensive, not an observed
 * path — an earlier revision of this comment claimed otherwise.
 *
 * Returns null for anonymous or unreadable sessions. Never throws.
 */
export function readSessionUserId(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;

  const data = (raw as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return null;

  const session = (data as { session?: unknown }).session;
  if (typeof session !== "object" || session === null) return null;

  const user = (session as { user?: unknown }).user;
  if (typeof user !== "object" || user === null) return null;

  const id = (user as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function resolveDisplayName(
  userId: string,
  byId: Map<string, string | null>
): string {
  const name = byId.get(userId);
  const trimmed = (name ?? "").trim();
  return trimmed.length > 0 ? trimmed : "Player";
}

/**
 * Fetch the latest visible lobby messages, returned oldest → newest so the
 * UI can render them top-to-bottom with the newest at the bottom.
 *
 * Never throws — returns a friendly error result for the panel to render.
 */
export async function fetchLobbyMessages(): Promise<FetchLobbyMessagesResult> {
  // Beta audit B-4 (#236): this function documents "never throws", but had
  // no try/catch. Three awaits below can reject on a genuine network, DNS
  // or CORS failure (as opposed to an HTTP error, which resolves with
  // `{ error }`), and the old inline destructure of `getSession()` threw
  // outright when `data` was null. The chat panel had no try/catch either,
  // so any of those left it stuck on "Loading chat…" with no error shown
  // and no recovery — the 12s poller just re-entered the same throw.
  //
  // The contract is now actually enforced here, at the boundary.
  try {
    const viewerId = readSessionUserId(await supabase.auth.getSession());

    // RLS already restricts this to status = 'visible'; the explicit filter
    // keeps the query intention obvious and lets the composite index help.
    const { data, error } = await supabase
      .from("lobby_chat_messages")
      .select("id, created_at, user_id, message")
      .eq("status", "visible")
      .eq("room", "global")
      .order("created_at", { ascending: false })
      .limit(CHAT_FETCH_LIMIT);

    if (error) {
      return { ok: false, error: "Could not load chat. Please try again." };
    }

    const rows = (data ?? []) as LobbyChatRow[];

    // Resolve usernames in a single batched query against the public-read
    // `profiles` table. We never surface user_id in the UI.
    const userIds = Array.from(new Set(rows.map((row) => row.user_id)));
    const byId = new Map<string, string | null>();

    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, username")
        .in("id", userIds);

      for (const profile of (profiles ?? []) as {
        id: string;
        username: string | null;
      }[]) {
        byId.set(profile.id, profile.username);
      }
    }

    const messages: LobbyChatMessage[] = rows
      .map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        username: resolveDisplayName(row.user_id, byId),
        message: row.message,
        mine: viewerId !== null && row.user_id === viewerId,
      }))
      // Newest last for natural chat reading order.
      .reverse();

    return { ok: true, messages };
  } catch (error) {
    // Chat is a non-critical beta surface — log for diagnosis, show the
    // same friendly message the error path already uses, and let the
    // panel render its retry affordance.
    console.error("[lobbyChat] fetch failed", error);
    return { ok: false, error: "Could not load chat. Please try again." };
  }
}

/**
 * Insert one chat message for the currently logged-in user.
 *
 * Validates and trims client-side; the DB CHECK + RLS are the real guard.
 * Returns a friendly error result (never throws).
 */
export async function sendLobbyMessage(
  rawMessage: string
): Promise<SendLobbyMessageResult> {
  const message = rawMessage.trim();

  if (message.length === 0) {
    return { ok: false, error: "Type a message first." };
  }
  if (message.length > CHAT_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Messages are limited to ${CHAT_MESSAGE_MAX_LENGTH} characters.`,
    };
  }

  // Beta audit B-4 (#236): same unguarded-throw problem as
  // `fetchLobbyMessages` — the documented "never throws" contract was not
  // enforced, and the old inline destructure of `getSession()` threw when
  // `data` was null. A throw here would escape the panel's send handler
  // and could leave the composer stuck in its sending state.
  try {
    const userId = readSessionUserId(await supabase.auth.getSession());

    if (!userId) {
      return { ok: false, error: "Please sign in to chat." };
    }

    const { error } = await supabase.from("lobby_chat_messages").insert({
      user_id: userId,
      message,
      // status + room fall back to their 'visible' / 'global' defaults.
    });

    if (error) {
      return {
        ok: false,
        error: "Could not send your message. Please try again.",
      };
    }

    return { ok: true };
  } catch (error) {
    console.error("[lobbyChat] send failed", error);
    return {
      ok: false,
      error: "Could not send your message. Please try again.",
    };
  }
}
