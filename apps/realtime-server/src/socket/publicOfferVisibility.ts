/**
 * Public-offer visibility and room-scoped removal (beta audit B-3, issue #235).
 *
 * Background
 * ----------
 * `publicOffers` is advertised to every lobby viewer by
 * `getPublicOffersPayload`, which previously emitted the raw map with no
 * regard for whether the offer's room still existed or was still playable.
 * Offer removal was lazy — it happened only when a player actually tried
 * to join (`publicOffers.ts`, the `publicOffer:join` handler). Nothing
 * removed an offer when the match ended or the room was destroyed:
 *
 *   - `endMatch` never touched `publicOffers`.
 *   - `removeRoomNow` — documented as the single point that prevents
 *     in-memory store leaks — did not list `publicOffers` among the stores
 *     it cleans, and `room/cleanup.ts` did not even import it.
 *   - `sweepStaleRooms` iterates `rooms` only.
 *
 * So a finished or swept room left its offer in the map, still broadcast as
 * a joinable challenge. In the swept case it pointed at a room code that no
 * longer existed. Lobby viewers accumulated ghost challenges that failed
 * only on click.
 *
 * This module holds the two pure pieces of the fix so they can be unit
 * tested without standing up socket.io, the economy layer, or a server:
 *
 *   - `isPublicOfferVisible` / `selectVisiblePublicOffers` — the defensive
 *     broadcast filter, so an orphan can never be advertised even if some
 *     future path forgets to clean up.
 *   - `collectPublicOfferIdsForRoom` — the room-scoped lookup that
 *     `removeRoomNow` uses to actually drop the offers it owns.
 *
 * Deliberately imports types only. No socket.io, no economy, no stores —
 * callers pass the maps in.
 */

import type { PublicMatchOffer, Room } from "../types/room";

/** Read-only view of the room store, so callers can pass a test fixture. */
type RoomLookup = Pick<Map<string, Room>, "get">;

/** Read-only view of the offer store. */
type OfferCollection = Pick<Map<string, PublicMatchOffer>, "values">;

/**
 * Is this offer still worth advertising to the lobby?
 *
 * An offer is visible only while its backing room exists and is still
 * playable. Two rejection cases, both of which produced ghost entries:
 *
 *   - the room is gone — `removeRoomNow` / `sweepStaleRooms` destroyed it,
 *     so the advertised room code cannot be joined at all;
 *   - the room's match has ended — the offer was consumed by a match that
 *     has already finished.
 *
 * Note on a live, waiting offer: its room exists with the host in it and
 * `matchEnded === false`, so it stays visible. The offer is created from
 * `createRoomWithPlayers`, which inserts the room before the offer, so
 * there is no window in which a brand-new offer is filtered out.
 */
export function isPublicOfferVisible(
  offer: PublicMatchOffer,
  roomLookup: RoomLookup
): boolean {
  const room = roomLookup.get(offer.roomCode);

  // Orphaned: the room was swept or deleted out from under the offer.
  if (!room) return false;

  // Consumed: the match this offer produced has already finished.
  if (room.matchEnded) return false;

  return true;
}

/**
 * The lobby-visible offers, newest first — the same ordering the payload
 * builder has always used, with unjoinable entries filtered out.
 */
export function selectVisiblePublicOffers(
  offers: OfferCollection,
  roomLookup: RoomLookup
): PublicMatchOffer[] {
  return Array.from(offers.values())
    .filter((offer) => isPublicOfferVisible(offer, roomLookup))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Offer ids belonging to `roomCode`.
 *
 * Used by `removeRoomNow` so destroying a room also drops the offers that
 * advertise it, closing the store leak rather than only hiding it. Returns
 * ids (not offers) so the caller does the deleting and keeps ownership of
 * the map — this module stays pure.
 *
 * Normally at most one offer maps to a room, but this returns every match
 * so a duplicate can never be left behind.
 */
export function collectPublicOfferIdsForRoom(
  roomCode: string,
  offers: OfferCollection
): string[] {
  const ids: string[] = [];

  for (const offer of offers.values()) {
    if (offer.roomCode === roomCode) {
      ids.push(offer.offerId);
    }
  }

  return ids;
}
