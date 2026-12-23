import { z } from 'zod';
import { InvitedAdventure } from './adventures';
import { Role, TableId, Timestamp, UserColor, UserId } from './common';
import { PartyMemberSummary, TablePhase } from './tables';
import { User } from './users';

/**
 * Rejoining a table as an existing member, approved by a referee.
 *
 * A browser keeps a user's token for one address. When the server's public address changes, as a quick tunnel's
 * does each run, a returning player arrives with no token and would become a new user. Instead, the player asks
 * to rejoin as the member they were, and a referee who knows who is at the table approves:
 *
 * 1. With the invite code and no token, the visitor calls `POST /api/rejoin/lookup` and reads the table's name
 *    and the members who are offline ({@link RejoinLookup}).
 * 2. The visitor picks one and calls `POST /api/rejoin` ({@link CreateRejoinRequest}). The server makes a pending
 *    request that lasts a few minutes, and tells the table's referees with a `rejoin_requests` message. The
 *    visitor keeps the {@link RejoinTicket}, whose `secret` only it has.
 * 3. The visitor polls `POST /api/rejoin/{request_id}/status` with the secret ({@link RejoinStatus}) every few
 *    seconds. A request with no poll for 20 seconds is abandoned. `POST /api/rejoin/{request_id}/cancel` ends it at
 *    once, also from `navigator.sendBeacon` on a closing page.
 * 4. A referee approves with `POST /api/tables/{table_id}/rejoin-requests/{request_id}/approve`, or declines.
 * 5. The visitor's next poll claims the approval: only then does the server give the existing user a new token,
 *    which that answer has once, and retire the token of every other browser where the user was signed in. An
 *    approval nobody claims soon lapses, and the old tokens keep working. The member's seats, characters, and roles stay theirs. A browser that still
 *    presents the retired token gets 401 `token_retired`.
 *
 * A referee can't approve a request for themselves, so reclaiming a referee needs another referee. A request ends
 * when it's declined, when it expires, or when the member comes online. The host of a table keeps their own
 * sign-in by opening the server at its stable local address, `http://127.0.0.1:<port>`, so the last referee is
 * never the one who needs this.
 *
 * A `no_referee` game has the same steps with these differences, because any member may approve and nobody can check who the
 * visitor is:
 *
 * - The visitor has a profile of their own. A visitor who sends a token with `POST /api/rejoin` uses theirs. Anyone else gets a
 *   new one, and its `token` and `user` are in the {@link RejoinTicket}.
 * - Every member receives the `rejoin_requests` message, and any of them but the member asked for approves or declines.
 * - The approval moves the member's place in this one game to the visitor's profile at once: their seats, roster entries,
 *   saves, and declarations. The member's profile keeps its sign-ins, return links, other games, characters, and adventures.
 *   The visitor's next poll answers `approved` with no token.
 * - The member can undo it with nobody's approval. `GET /api/tables` lists the place in `moved`, and
 *   `POST /api/tables/{table_id}/moved-place/take-back` takes it back.
 * - The powers of the person who started the game don't move. Nobody has them until that person takes the place back.
 */

/** Body of `POST /api/rejoin/lookup`. Needs no token. Counts as an invite code attempt. */
export const RejoinLookupRequest = z.strictObject({
  invite_code: z.string().min(1).max(64),
});
/** Body of `POST /api/rejoin/lookup`. */
export type RejoinLookupRequest = z.infer<typeof RejoinLookupRequest>;

/** A member a visitor may ask to rejoin as: one who is offline now. */
export const RejoinCandidate = z.object({
  user_id: UserId,
  name: z.string(),
  color: UserColor,
});
/** A member a visitor may ask to rejoin as. */
export type RejoinCandidate = z.infer<typeof RejoinCandidate>;

/** What anyone with the invite code of a `no_referee` game may know about it, and nothing else about the game. */
export const InvitedGame = z.strictObject({
  /** The adventure, or `null` when the server can't read it now. `table_name` is its name either way. */
  adventure: InvitedAdventure.nullable(),
  /** The people in the game, by when they joined, with the name and the color that each has there. */
  people: z.array(z.strictObject({ name: z.string(), color: UserColor })),
  /** The living members of the party, in marching order. Before the start, the characters on the roster. */
  party: z.array(PartyMemberSummary.omit({ dead: true })),
  phase: TablePhase,
  /** What the party is doing, as `GameSummary` has it. `null` before the start, after the end, and for a game that can't be loaded. */
  mode: z.string().nullable(),
});
/** What anyone with the invite code of a `no_referee` game may know about it. */
export type InvitedGame = z.infer<typeof InvitedGame>;

/**
 * Response of `POST /api/rejoin/lookup`: the table's name and its offline members, and for a `no_referee` game what its
 * invite page shows. A member who is online can't be reclaimed, and nobody could approve a request for the table's
 * only referee, so the list leaves both out.
 */
export const RejoinLookup = z.object({
  table_name: z.string(),
  members: z.array(RejoinCandidate),
  /** What the invite page shows of a `no_referee` game. A `refereed` table has none. */
  game: InvitedGame.optional(),
});
/** Response of `POST /api/rejoin/lookup`. */
export type RejoinLookup = z.infer<typeof RejoinLookup>;

/**
 * Body of `POST /api/rejoin`: ask to rejoin a table as one of its offline members. Needs no token. For a `no_referee` game,
 * send the visitor's token when they have one.
 */
export const CreateRejoinRequest = z.strictObject({
  invite_code: z.string().min(1).max(64),
  user_id: UserId,
});
/** Body of `POST /api/rejoin`. */
export type CreateRejoinRequest = z.infer<typeof CreateRejoinRequest>;

/**
 * Response of `POST /api/rejoin`: the pending request. Keep `secret`, which only this browser has, and poll
 * `POST /api/rejoin/{request_id}/status` with it every few seconds until the status isn't `pending`.
 */
export const RejoinTicket = z.object({
  request_id: z.string(),
  secret: z.string(),
  expires_at: Timestamp,
  /** How many people who may approve the request are online now. With none, tell the visitor to wait. */
  approvers_online: z.number().int(),
  /**
   * The token of the profile that the server made for the visitor. Only for a `no_referee` game, and only when the request had
   * no token. Store it as the browser's sign-in now, because nothing returns it later.
   */
  token: z.string().optional(),
  /** The profile that `token` belongs to. It has no name until the visitor chooses one or a friend lets them in. */
  user: User.optional(),
});
/** Response of `POST /api/rejoin`. */
export type RejoinTicket = z.infer<typeof RejoinTicket>;

/** Body of `POST /api/rejoin/{request_id}/status`. Needs no token. */
export const RejoinStatusRequest = z.strictObject({
  secret: z.string().min(1).max(200),
});
/** Body of `POST /api/rejoin/{request_id}/status`. */
export type RejoinStatusRequest = z.infer<typeof RejoinStatusRequest>;

/**
 * Where a rejoin request stands:
 *
 * - `pending`: a referee hasn't decided yet.
 * - `approved`: a referee approved. This answer carries the new `token` and the `user`, once. In a `no_referee` game, a friend
 *   let the visitor in. Every later poll gives the same answer, with no `token`.
 * - `claimed`: approved, and the token was already handed out. A request is used once.
 * - `declined`: a referee declined.
 * - `expired`: nobody decided in time, or nobody claimed an approval in time.
 * - `cancelled`: the visitor cancelled or stopped polling, or the member came online or left the table first.
 */
export const RejoinState = z.enum(['pending', 'approved', 'claimed', 'declined', 'expired', 'cancelled']);
/** Where a rejoin request stands. */
export type RejoinState = z.infer<typeof RejoinState>;

/**
 * Why a rejoin request was cancelled. Each says only what a visitor with the invite code can already learn from
 * `POST /api/rejoin/lookup`, which lists the members who are offline and could be approved:
 *
 * - `member_returned`: the member came online at the table.
 * - `member_left`: the member is no longer at the table. It doesn't say whether they left or a referee removed
 *   them, or whether the table was deleted.
 * - `no_referee`: nobody who could approve is left: no other referee, or no other member of a `no_referee` game.
 * - `visitor`: the visitor's browser stopped waiting, stopped polling, or asked again.
 */
export const RejoinCancelReason = z.enum(['member_returned', 'member_left', 'no_referee', 'visitor']);
/** Why a rejoin request was cancelled. */
export type RejoinCancelReason = z.infer<typeof RejoinCancelReason>;

/** Response of `POST /api/rejoin/{request_id}/status`. */
export const RejoinStatus = z.object({
  status: RejoinState,
  expires_at: Timestamp,
  /** The table to open once approved. */
  table_id: TableId,
  /**
   * The new token of the member, on the `approved` answer alone. Store it as the browser's sign-in. `null` in a `no_referee`
   * game, where the visitor plays on with their own token.
   */
  token: z.string().nullable(),
  /** The member, on the `approved` answer alone. In a `no_referee` game, the visitor's own profile, which can have a new name. */
  user: User.nullable(),
  /**
   * Why the request was cancelled, on the `cancelled` answer, and `null` otherwise. Optional in the type so that
   * older fixtures still compile. This server always sends it.
   */
  cancel_reason: RejoinCancelReason.nullable().optional(),
});
/** Response of `POST /api/rejoin/{request_id}/status`. */
export type RejoinStatus = z.infer<typeof RejoinStatus>;

/** A pending rejoin request, as the people who may answer it see it. */
export const RejoinRequestSummary = z.object({
  id: z.string(),
  table_id: TableId,
  /** The member the visitor asks to be. */
  user_id: UserId,
  name: z.string(),
  color: UserColor,
  role: Role,
  created_at: Timestamp,
  expires_at: Timestamp,
});
/** A pending rejoin request, as the people who may answer it see it. */
export type RejoinRequestSummary = z.infer<typeof RejoinRequestSummary>;

/** Response of the routes under `/api/tables/{table_id}/rejoin-requests`: the pending requests. */
export const RejoinRequestList = z.object({ items: z.array(RejoinRequestSummary) });
/** The pending rejoin requests of a table. */
export type RejoinRequestList = z.infer<typeof RejoinRequestList>;
