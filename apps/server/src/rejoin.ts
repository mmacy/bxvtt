import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type {
  InvitedGame,
  RejoinCancelReason,
  RejoinLookup,
  RejoinRequestList,
  RejoinRequestSummary,
  RejoinState,
  RejoinStatus,
  RejoinTicket,
  Role,
  User,
} from '@bxvtt/shared/protocol';
import { CreateRejoinRequest, RejoinLookupRequest, RejoinStatusRequest } from '@bxvtt/shared/protocol';
import { rateLimited } from './auth';
import type { Context } from './context';
import { str, strOrNull } from './db';
import { ApiError, missing, notFound, parseBody } from './errors';
import { inGame, NOT_OFFERED } from './game-words';
import { hashToken, normalizeInviteCode } from './ids';
import { addressKey } from './util';

/** One rejoin request, held in memory: it lasts minutes, so a restart may drop it. */
interface PendingRejoin {
  id: string;
  tableId: string;
  userId: string;
  secretHash: string;
  address: string;
  createdAt: number;
  expiresAt: number;
  state: RejoinState;
  /** When the visitor's browser last asked about the request. A request nobody asks about is abandoned. */
  polledAt: number;
  /** Why the request was cancelled, once it is. */
  cancelReason: RejoinCancelReason | null;
  /** When a referee approved it, and who. The visitor must claim the approval soon after. */
  approvedAt: number | null;
  approvedBy: string | null;
  /**
   * The visitor's own profile, which gets the member's place in a game with no referee. `null` at a table with a referee,
   * where the visitor becomes the member.
   */
  visitorId: string | null;
}

/**
 * Whether a request still waits for someone: for an answer, or for the visitor's browser to claim an approval. An approval
 * in a game with no referee moved the place already, so nothing waits after it.
 */
function isWaiting(pending: PendingRejoin): boolean {
  return pending.state === 'pending' || (pending.state === 'approved' && pending.visitorId === null);
}

/** The most requests one address may have waiting at once, so a household can ask for several members. */
const MAX_PENDING_PER_ADDRESS = 3;

/** How long the server keeps an ended request, so the visitor's next poll can learn how it ended. */
const ENDED_KEEP_MS = 10 * 60_000;

/** The path parameters of a visitor's status route. */
const RequestParams = z.object({ requestId: z.string().max(64) });
/** The path parameters of a referee's rejoin route. */
const TableRequestParams = z.object({ tableId: z.string(), requestId: z.string().max(64) });
/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/** Formats a time in milliseconds as an RFC 3339 timestamp with whole seconds. */
function stamp(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

/**
 * Rejoin requests: a returning visitor with an invite code asks to be one of a table's offline members again, and a
 * referee approves. See the protocol's `rejoin.ts` for the flow. On approval the server gives the existing user a
 * new token and ends the sign-in of every other browser, so the visitor gets the member's seats, characters, and roles.
 *
 * In a game with no referee, any other member approves, and the visitor gets the member's place in that game on a profile
 * of their own. See {@link Places} for what moves and how the member takes it back.
 */
export class RejoinService {
  private readonly requests = new Map<string, PendingRejoin>();

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /** Finds the table an invite code belongs to, or throws `invite_invalid`. */
  private tableFor(inviteCode: string): { id: string; name: string } {
    const row = this.ctx.db.get(
      'SELECT id, name FROM tables WHERE invite_code = ?',
      normalizeInviteCode(inviteCode),
    );
    if (row === undefined) {
      throw new ApiError(
        'invite_invalid',
        "That invite link doesn't work. Check it with the person who invited you.",
      );
    }
    return { id: str(row, 'id'), name: str(row, 'name') };
  }

  /** Counts one invite code attempt for the address. */
  private takeInviteAttempt(request: FastifyRequest): void {
    const retry = this.ctx.limits.join.take(addressKey(request.clientIp));
    if (retry > 0)
      throw rateLimited('Too many invite code attempts from this IP address. Try again later.', retry);
  }

  /**
   * Ends what time has ended: expired and abandoned requests, and approvals nobody claimed. The server calls it
   * every few seconds, so the referees' list drops a closed tab soon after the tab stops asking.
   */
  sweep(): void {
    const nowMs = Date.now();
    const changed = new Set<string>();
    for (const [id, pending] of this.requests) {
      if (pending.state === 'pending' && nowMs >= pending.expiresAt) {
        pending.state = 'expired';
        changed.add(pending.tableId);
      } else if (isWaiting(pending) && nowMs - pending.polledAt > this.ctx.config.rejoinAbandonMs) {
        // The visitor stopped asking: the page closed or reloaded without cancelling.
        this.endAsCancelled(pending, 'visitor');
        changed.add(pending.tableId);
      } else if (
        isWaiting(pending) &&
        pending.approvedAt !== null &&
        nowMs - pending.approvedAt > this.ctx.config.rejoinClaimMs
      ) {
        // Nobody claimed the approval in time, so it lapses and the member's token keeps working.
        pending.state = 'expired';
        changed.add(pending.tableId);
      }
      if (pending.state !== 'pending' && nowMs >= pending.expiresAt + ENDED_KEEP_MS) this.requests.delete(id);
    }
    for (const tableId of changed) this.broadcast(tableId);
  }

  /**
   * The people who could approve a request for a member: every referee of the table but the member, and in a game with no
   * referee every other member.
   *
   * @param tableId - The table.
   * @param userId - The member.
   * @param onlineOnly - Count only those who are online now.
   */
  private approvers(tableId: string, userId: string, onlineOnly: boolean): string[] {
    const online = new Set(this.ctx.hub.presence(tableId).online);
    const refereed = this.ctx.tables.isRefereed(tableId);
    return this.ctx.tables
      .members(tableId)
      .filter((member) => (!refereed || member.role === 'referee') && member.user_id !== userId)
      .filter((member) => !onlineOnly || online.has(member.user_id))
      .map((member) => member.user_id);
  }

  /**
   * What the invite page shows of a game with no referee. It names each field, so nothing else about the game goes to a
   * visitor.
   *
   * @param tableId - The game's table ID.
   */
  private async invitedGame(tableId: string): Promise<InvitedGame> {
    const { tables, personalAdventures } = this.ctx;
    const adventureId = strOrNull(tables.row(tableId) ?? { adventure_id: null }, 'adventure_id');
    const phase = tables.phase(tableId);
    const game = tables.game(tableId);
    // How a game ended is for the people in it.
    const shown =
      phase === 'playing' &&
      game !== null &&
      game.record.missing !== true &&
      !tables.isUnreadable(tableId, game.sessionId);
    return {
      adventure: adventureId === null ? null : await personalAdventures.invited(tableId, adventureId),
      people: tables.people(tableId).flatMap(({ name }) => (name.trim() === '' ? [] : [name])),
      party: tables
        .party(tableId)
        .filter((member) => !member.dead)
        .map(({ name, class_id, class_name }) => ({ name, class_id, class_name })),
      phase,
      mode: shown ? game.record.mode : null,
    };
  }

  /**
   * The table's name and its offline members, for a visitor with the invite code, and what the invite page shows of a game
   * with no referee.
   *
   * @param request - The request, for its address.
   */
  async lookup(request: FastifyRequest): Promise<RejoinLookup> {
    this.takeInviteAttempt(request);
    const body = parseBody(RejoinLookupRequest, request);
    const table = this.tableFor(body.invite_code);
    const game = this.ctx.tables.isRefereed(table.id) ? null : await this.invitedGame(table.id);
    // The code may have stopped working while the server read the adventure.
    if (game !== null) this.tableFor(body.invite_code);
    const online = new Set(this.ctx.hub.presence(table.id).online);
    return {
      table_name: table.name,
      // A member nobody could approve, such as the table's only referee, would end in a certain refusal.
      members: this.ctx.tables
        .members(table.id)
        .filter((member) => !online.has(member.user_id))
        // Nobody sees a person with no name.
        .filter((member) => game === null || member.name.trim() !== '')
        .filter((member) => this.approvers(table.id, member.user_id, false).length > 0)
        .map((member) => ({ user_id: member.user_id, name: member.name, color: member.color })),
      ...(game === null ? {} : { game }),
    };
  }

  /**
   * Starts a request to rejoin as an offline member. In a game with no referee, a visitor with no profile gets one, and the
   * ticket has its token.
   *
   * @param request - The request, for its body, address, and, in a game with no referee, token.
   */
  create(request: FastifyRequest): RejoinTicket {
    const address = addressKey(request.clientIp);
    const retry = this.ctx.limits.rejoin.take(address);
    if (retry > 0)
      throw rateLimited('Too many rejoin requests from this IP address. Try again later.', retry);
    this.takeInviteAttempt(request);
    const body = parseBody(CreateRejoinRequest, request);
    const table = this.tableFor(body.invite_code);
    const role = this.ctx.tables.roleOf(table.id, body.user_id);
    const refereed = this.ctx.tables.isRefereed(table.id);
    if (role === null) {
      const gone = missing('member', body.user_id);
      // The visitor holds the invite, so a refusal may say which kind of game it is.
      throw refereed ? gone : inGame(gone);
    }
    const name = this.ctx.users.get(body.user_id)?.name ?? '';
    const about = refereed ? {} : { no_referee: true, name: name.trim() === '' ? null : name };
    // At a table with a referee, the visitor becomes the member, so who the visitor was doesn't count.
    const visitor = refereed ? null : this.ctx.auth.visitor(request);
    if (visitor !== null && !this.mayComeInAs(table.id, body.user_id, visitor.id))
      throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered', no_referee: true });
    if (this.ctx.hub.presence(table.id).online.includes(body.user_id)) {
      throw new ApiError(
        'rejoin_member_online',
        refereed
          ? 'That member is already online at the table, so you cannot rejoin as them right now.'
          : `${name} is in the game right now, so you can't come back as them.`,
        about,
      );
    }
    if (this.approvers(table.id, body.user_id, false).length === 0) {
      throw new ApiError(
        'rejoin_no_approver',
        refereed
          ? "Only another referee can approve a referee's rejoin request, but this table has no other referee. The server host can still sign in from http://127.0.0.1 on the host machine."
          : 'Nobody is here to let you in. Ask again when a friend is playing.',
        about,
      );
    }
    this.sweep();
    for (const pending of this.requests.values()) {
      if (!isWaiting(pending) || pending.tableId !== table.id || pending.userId !== body.user_id) continue;
      // Asking again replaces the earlier request, and anyone else waits for it to end. At a table with a referee the
      // address tells who asks. In a game the profile does, so someone at the same address can't put a request of their
      // own in the place of one that a friend is about to approve.
      const same = refereed ? pending.address === address : pending.visitorId === visitor?.id;
      if (!same) {
        throw new ApiError(
          'rejoin_pending',
          refereed
            ? 'A rejoin request for that member is already pending. Wait for that request to finish.'
            : `Someone already asked to come back as ${name}. Try again after a friend answers.`,
          about,
        );
      }
      this.endAsCancelled(pending, 'visitor');
    }
    const fromAddress = [...this.requests.values()].filter(
      (pending) => isWaiting(pending) && pending.address === address,
    );
    if (fromAddress.length >= MAX_PENDING_PER_ADDRESS) {
      throw new ApiError(
        'rejoin_pending',
        'Too many rejoin requests are already pending from this IP address. Wait for one to finish.',
        refereed ? {} : { no_referee: true },
      );
    }
    const made = refereed || visitor !== null ? null : this.makeProfile(address);
    const secret = `rjs_${randomBytes(32).toString('base64url')}`;
    const nowMs = Date.now();
    const pending: PendingRejoin = {
      id: `rjn_${randomBytes(16).toString('base64url')}`,
      tableId: table.id,
      userId: body.user_id,
      secretHash: hashToken(secret),
      address,
      createdAt: nowMs,
      expiresAt: nowMs + this.ctx.config.rejoinTtlMs,
      state: 'pending',
      polledAt: nowMs,
      cancelReason: null,
      approvedAt: null,
      approvedBy: null,
      visitorId: made?.user.id ?? visitor?.id ?? null,
    };
    this.requests.set(pending.id, pending);
    request.log.info({ table: table.id, member: body.user_id, rejoin: pending.id }, 'rejoin requested');
    this.broadcast(table.id);
    return {
      request_id: pending.id,
      secret,
      expires_at: stamp(pending.expiresAt),
      approvers_online: this.approvers(table.id, body.user_id, true).length,
      ...(made === null ? {} : made),
    };
  }

  /** Makes a profile with no name for a visitor who has none. */
  private makeProfile(address: string): { user: User; token: string } {
    const retry = this.ctx.limits.createUser.take(address);
    if (retry > 0)
      throw rateLimited('Too many accounts created from this IP address. Try again later.', retry);
    return this.ctx.users.create('');
  }

  /**
   * Whether a visitor's profile can get a member's place in a game: it isn't in the game, and no other place in the game is
   * one that the visitor could take back.
   */
  private mayComeInAs(tableId: string, memberId: string, visitorId: string): boolean {
    if (this.ctx.tables.roleOf(tableId, visitorId) !== null) return false;
    const claim = this.ctx.places.claim(tableId, visitorId);
    return claim === null || claim.holderId === memberId;
  }

  /**
   * Answers a visitor's poll. The `approved` answer carries the new token once, and later polls read `claimed`. In a game
   * with no referee the visitor has their token already, and every poll after the approval reads `approved`.
   *
   * @param request - The request, for its path, body, and address.
   * @throws ApiError `not_found` for an unknown request or a wrong secret.
   */
  status(request: FastifyRequest): RejoinStatus {
    const retry = this.ctx.limits.rejoinPolls.take(addressKey(request.clientIp));
    if (retry > 0)
      throw rateLimited(
        'You are checking that rejoin request too often. Wait a moment and try again.',
        retry,
      );
    const { requestId } = RequestParams.parse(request.params);
    const body = parseBody(RejoinStatusRequest, request);
    this.sweep();
    const pending = this.owned(requestId, body.secret);
    pending.polledAt = Date.now();
    if (isWaiting(pending)) this.cancelIfOnline(pending);
    const answer: RejoinStatus = {
      status: pending.state,
      expires_at: stamp(pending.expiresAt),
      table_id: pending.tableId,
      token: null,
      user: null,
      cancel_reason: pending.state === 'cancelled' ? pending.cancelReason : null,
    };
    if (pending.state === 'approved' && pending.visitorId !== null) {
      answer.user = this.ctx.users.get(pending.visitorId);
    } else if (pending.state === 'approved') {
      // The claim: only now does the member get a new token and lose the old one, because only now is a browser
      // there to take it.
      answer.token = this.ctx.signIns.replaceAll(pending.userId);
      answer.user = this.ctx.users.get(pending.userId);
      pending.state = 'claimed';
      this.ctx.hub.closeUserEverywhere(pending.userId);
      this.ctx.feed.system(pending.tableId, pending.approvedBy, 'member_rejoined', {
        user_id: pending.userId,
        approved_by: pending.approvedBy,
      });
      this.ctx.log.info({ table: pending.tableId, member: pending.userId }, 'rejoin claimed');
    }
    return answer;
  }

  /**
   * Ends a request at the visitor's word: it pressed "Stop waiting" or left the page. An ended request stays
   * ended, so a repeat is harmless.
   *
   * @param request - The request, for its path, body, and address.
   * @throws ApiError `not_found` for an unknown request or a wrong secret.
   */
  cancel(request: FastifyRequest): void {
    const retry = this.ctx.limits.rejoinPolls.take(addressKey(request.clientIp));
    if (retry > 0)
      throw rateLimited(
        'You are checking that rejoin request too often. Wait a moment and try again.',
        retry,
      );
    const { requestId } = RequestParams.parse(request.params);
    const body = parseBody(RejoinStatusRequest, request);
    const pending = this.owned(requestId, body.secret);
    if (!isWaiting(pending)) return;
    this.endAsCancelled(pending, 'visitor');
    this.broadcast(pending.tableId);
  }

  /**
   * Ends a request as `cancelled` and records why, for the visitor's next poll.
   *
   * @param pending - The request.
   * @param reason - Why it ended.
   */
  private endAsCancelled(pending: PendingRejoin, reason: RejoinCancelReason): void {
    pending.state = 'cancelled';
    pending.cancelReason = reason;
  }

  /** Finds a request by its ID and the visitor's secret. A wrong secret reads as an unknown request. */
  private owned(requestId: string, secret: string): PendingRejoin {
    const pending = this.requests.get(requestId);
    if (pending === undefined || pending.secretHash !== hashToken(secret))
      notFound('rejoin request', requestId);
    return pending;
  }

  /** Cancels a pending request when its member is online or no longer a member. */
  private cancelIfOnline(pending: PendingRejoin): boolean {
    const gone = this.ctx.tables.roleOf(pending.tableId, pending.userId) === null;
    const online = this.ctx.hub.presence(pending.tableId).online.includes(pending.userId);
    if (!gone && !online) return false;
    this.endAsCancelled(pending, gone ? 'member_left' : 'member_returned');
    this.broadcast(pending.tableId);
    return true;
  }

  /**
   * Ends a member's pending requests for a table because the member came online. The WebSocket calls it after a
   * connection authenticates.
   *
   * @param tableId - The table.
   * @param userId - The member.
   */
  memberOnline(tableId: string, userId: string): void {
    let changed = false;
    for (const pending of this.requests.values()) {
      if (isWaiting(pending) && pending.tableId === tableId && pending.userId === userId) {
        this.endAsCancelled(pending, 'member_returned');
        changed = true;
      }
    }
    if (changed) this.broadcast(tableId);
  }

  /**
   * Forgets a user who was deleted: requests to rejoin as them end as `cancelled`, and an unclaimed approval they gave
   * stays good but no longer names them. A request that the user made ends too. The server calls it after the user's rows are gone.
   *
   * @param userId - The deleted user.
   */
  forgetUser(userId: string): void {
    const changed = new Set<string>();
    for (const pending of this.requests.values()) {
      if (pending.approvedBy === userId) pending.approvedBy = null;
      if (pending.userId !== userId && pending.visitorId !== userId) continue;
      if (isWaiting(pending)) {
        this.endAsCancelled(pending, pending.userId === userId ? 'member_left' : 'visitor');
        changed.add(pending.tableId);
      }
    }
    for (const tableId of changed) this.broadcast(tableId);
  }

  /**
   * Ends the requests of a table that its members can no longer decide or use, after a member left, was removed,
   * or changed role: a request whose member is no longer a member, and a pending request that no remaining
   * referee could approve. An approval stays good while its member is still a member, because a referee already
   * gave it. The referees' list updates over the WebSocket.
   *
   * @param tableId - The table.
   */
  membersChanged(tableId: string): void {
    let changed = false;
    for (const pending of this.requests.values()) {
      if (pending.tableId !== tableId) continue;
      if (!isWaiting(pending)) continue;
      const gone = this.ctx.tables.roleOf(tableId, pending.userId) === null;
      const undecidable =
        pending.state === 'pending' && this.approvers(tableId, pending.userId, false).length === 0;
      if (!gone && !undecidable) continue;
      this.endAsCancelled(pending, gone ? 'member_left' : 'no_referee');
      changed = true;
    }
    if (changed) this.broadcast(tableId);
  }

  /**
   * Ends every request of a table that was deleted. Nobody is left to tell, so nothing is broadcast.
   *
   * @param tableId - The deleted table.
   */
  forgetTable(tableId: string): void {
    for (const pending of this.requests.values()) {
      if (pending.tableId !== tableId) continue;
      if (isWaiting(pending)) this.endAsCancelled(pending, 'member_left');
    }
  }

  /**
   * The pending requests of a table, for the people who may approve them.
   *
   * @param tableId - The table.
   */
  pending(tableId: string): RejoinRequestSummary[] {
    const members = new Map(this.ctx.tables.members(tableId).map((member) => [member.user_id, member]));
    const items: RejoinRequestSummary[] = [];
    for (const pending of this.requests.values()) {
      if (pending.tableId !== tableId || pending.state !== 'pending' || Date.now() >= pending.expiresAt)
        continue;
      const member = members.get(pending.userId);
      if (member === undefined) continue;
      items.push({
        id: pending.id,
        table_id: tableId,
        user_id: pending.userId,
        name: member.name,
        color: member.color,
        role: member.role as Role,
        created_at: stamp(pending.createdAt),
        expires_at: stamp(pending.expiresAt),
      });
    }
    return items;
  }

  /** Sends the pending requests to the table's referees, or to everyone in a game with no referee. */
  private broadcast(tableId: string): void {
    const requests = this.pending(tableId);
    const refereed = this.ctx.tables.isRefereed(tableId);
    this.ctx.hub.send(tableId, ({ role }) =>
      role === 'referee' || !refereed ? { type: 'rejoin_requests', requests } : null,
    );
  }

  /** Finds a pending request of a table for the decision of someone who may answer it. */
  private decidable(tableId: string, requestId: string, userId: string): PendingRejoin {
    this.sweep();
    const pending = this.requests.get(requestId);
    if (pending === undefined || pending.tableId !== tableId) notFound('rejoin request', requestId);
    if (pending.userId === userId) {
      throw new ApiError(
        'forbidden',
        this.ctx.tables.words(
          tableId,
          "You can't approve or decline your own rejoin request.",
          'Someone else has to answer, because the request is to come back as you.',
        ),
      );
    }
    if (pending.state !== 'pending') {
      throw this.alreadyEnded(tableId);
    }
    return pending;
  }

  private alreadyEnded(tableId: string): ApiError {
    return new ApiError(
      'rejoin_not_pending',
      this.ctx.tables.words(tableId, 'That rejoin request has already ended.', 'That request has ended.'),
    );
  }

  /**
   * Lets a visitor in to a game with no referee: the member's place moves to the visitor's profile at once. Nothing
   * happens to the member's sign-ins or to their other games.
   *
   * Nothing here stops a person from approving, in one browser, what they asked for in another. They gain one place in one
   * game until its owner takes it back, and never the owner's profile.
   *
   * @param tableId - The game's table ID.
   * @param requestId - The request.
   * @param user - The member who approves.
   */
  async letIn(tableId: string, requestId: string, user: User): Promise<RejoinRequestList> {
    // Under the table's lock, so no order of the member's is halfway through when their seats move.
    return this.ctx.game.locked(tableId, async () => {
      this.ctx.tables.requireMember(tableId, user);
      const pending = this.decidable(tableId, requestId, user.id);
      const name = this.ctx.users.get(pending.userId)?.name ?? '';
      if (this.cancelIfOnline(pending)) {
        throw pending.cancelReason === 'member_returned'
          ? new ApiError('rejoin_member_online', `${name} is back in the game, so the request ended.`)
          : this.alreadyEnded(tableId);
      }
      const { signIns, places, users, log } = this.ctx;
      const { userId, visitorId } = pending;
      // The visitor may have joined the game, or deleted their profile, since they asked. A profile that is being deleted
      // would take the place with it.
      if (
        visitorId === null ||
        users.get(visitorId) === null ||
        signIns.isPaused(visitorId) ||
        signIns.isPaused(userId) ||
        !this.mayComeInAs(tableId, userId, visitorId)
      ) {
        this.endAsCancelled(pending, 'visitor');
        this.broadcast(tableId);
        throw this.alreadyEnded(tableId);
      }
      pending.state = 'approved';
      pending.approvedAt = Date.now();
      pending.approvedBy = user.id;
      try {
        places.move(tableId, userId, visitorId, user.id);
      } catch (error) {
        pending.state = 'pending';
        throw error;
      }
      log.info({ table: tableId, member: userId, visitor: visitorId, approver: user.id }, 'place moved');
      this.broadcast(tableId);
      return { items: this.pending(tableId) };
    });
  }

  /**
   * Approves a request: the member gets a new token, which the visitor's next poll returns, and the
   * member's other tokens stop working. The member's connections close with `auth_failed`.
   *
   * @param tableId - The table.
   * @param requestId - The request.
   * @param refereeId - The referee who approves.
   */
  approve(tableId: string, requestId: string, refereeId: string): RejoinRequestList {
    const pending = this.decidable(tableId, requestId, refereeId);
    if (this.cancelIfOnline(pending)) {
      throw new ApiError(
        'rejoin_member_online',
        'That member is back online, so the rejoin request was cancelled.',
      );
    }
    // The member keeps their token until the visitor's browser claims the approval with its next poll.
    pending.state = 'approved';
    pending.approvedAt = Date.now();
    pending.approvedBy = refereeId;
    this.ctx.log.info({ table: tableId, member: pending.userId, referee: refereeId }, 'rejoin approved');
    this.broadcast(tableId);
    return { items: this.pending(tableId) };
  }

  /**
   * Declines a request.
   *
   * @param tableId - The table.
   * @param requestId - The request.
   * @param refereeId - The referee who declines.
   */
  decline(tableId: string, requestId: string, refereeId: string): RejoinRequestList {
    const pending = this.decidable(tableId, requestId, refereeId);
    pending.state = 'declined';
    this.broadcast(tableId);
    return { items: this.pending(tableId) };
  }
}

/**
 * Registers the rejoin routes: the visitor's `POST /api/rejoin/lookup`, `POST /api/rejoin`, and
 * `POST /api/rejoin/{request_id}/status`, which need no token, and under `/api/tables/{table_id}/rejoin-requests` the routes
 * of whoever answers: a referee, or any member of a game with no referee.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerRejoinRoutes(app: FastifyInstance, ctx: Context): void {
  const rejoin = ctx.rejoin;
  app.post('/api/rejoin/lookup', async (request) => rejoin.lookup(request));
  app.post('/api/rejoin', async (request, reply) => reply.status(201).send(rejoin.create(request)));
  app.post('/api/rejoin/:requestId/status', async (request) => rejoin.status(request));

  // A page that is closing cancels with `navigator.sendBeacon`, which sends a string body as `text/plain`. Only
  // this route reads that type, as the same small JSON object the JSON parser would accept.
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      'text/plain',
      { parseAs: 'string', bodyLimit: 1024 },
      (_request, body, done) => {
        try {
          const parsed: unknown = JSON.parse(typeof body === 'string' ? body : body.toString('utf8'));
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
            throw new Error('not an object');
          done(null, parsed);
        } catch {
          done(new ApiError('bad_request', "The request body isn't a JSON object."), undefined);
        }
      },
    );
    scope.post('/api/rejoin/:requestId/cancel', { bodyLimit: 1024 }, async (request, reply) => {
      rejoin.cancel(request);
      return reply.status(204).send();
    });
  });

  const sweeper = setInterval(() => rejoin.sweep(), 5000);
  sweeper.unref();
  app.addHook('onClose', async () => clearInterval(sweeper));

  /** Refuses someone who may not answer the requests: a player at a table with a referee, and a non-member of a game. */
  const requireApprover = (tableId: string, user: User): void => {
    if (ctx.tables.isRefereed(tableId)) ctx.tables.requireReferee(tableId, user);
    else ctx.tables.requireMember(tableId, user);
  };

  app.get('/api/tables/:tableId/rejoin-requests', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    requireApprover(tableId, ctx.auth.user(request));
    rejoin.sweep();
    return { items: rejoin.pending(tableId) } satisfies RejoinRequestList;
  });
  app.post('/api/tables/:tableId/rejoin-requests/:requestId/approve', async (request) => {
    const { tableId, requestId } = TableRequestParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireApprover(tableId, user);
    return ctx.tables.isRefereed(tableId)
      ? rejoin.approve(tableId, requestId, user.id)
      : rejoin.letIn(tableId, requestId, user);
  });
  app.post('/api/tables/:tableId/rejoin-requests/:requestId/decline', async (request) => {
    const { tableId, requestId } = TableRequestParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireApprover(tableId, user);
    return rejoin.decline(tableId, requestId, user.id);
  });
}
