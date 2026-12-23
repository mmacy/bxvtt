import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MovedPlace, User } from '@bxvtt/shared/protocol';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import { notFound } from './errors';
import type { PlayedCharacter } from './game/seats';
import { givePlayedCharacters, moveOwnerInSaves, playedBy } from './game/seats';
import { newId, now } from './ids';

/** A place that moved to another profile, as the person who had it sees it. */
interface Claim {
  id: number;
  tableId: string;
  /** The person who may take the place back. */
  userId: string;
  /** Ties together the claims of everyone who had the place, one after another. */
  placeId: string;
  /** Who has the place now, or `null` once they left the game. */
  holderId: string | null;
  joinedAt: string;
  characters: PlayedCharacter[];
  movedAt: string;
}

/**
 * The places in games with no referee that a friend moved to another profile, so that a person who lost their browser can
 * play on.
 *
 * In such a game any member may let a visitor in, and the server can't tell whether the visitor is who they say. One
 * person can also ask from a second browser and approve it in the first. So an approval moves one place in one game and
 * nothing else, and it can be undone:
 *
 * - The place is the member row, the seats, the roster entries, the saves the person made, their open declarations, and
 *   their seats in every save. The old profile keeps its sign-ins, return links, other games, characters, and adventures.
 * - The old profile keeps a claim, a row of `moved_places`. With it the person takes the place back in one request that
 *   nobody approves, whoever has the place then and even after they left. The claim lists the characters that the person
 *   played when the place moved, and those come back too, even if someone else plays them by then.
 * - The starter of a game stays its starter. Nobody has the starter's powers until the starter takes the place back,
 *   because otherwise two friends could take them from a third.
 *
 * A place can move more than once, and then everyone who had it has a claim. The person who had it first wins: taking a
 * place back ends every later claim to it.
 *
 * A member of a game never has a claim in it. So joining a game with the invite link takes the place back, and a person
 * with a claim can't come back as someone else.
 */
export class Places {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  private get db() {
    return this.ctx.db;
  }

  /**
   * Finds a person's claim in a game.
   *
   * @param tableId - The game's table ID.
   * @param userId - The person.
   */
  claim(tableId: string, userId: string): Claim | null {
    const row = this.db.get('SELECT * FROM moved_places WHERE table_id = ? AND user_id = ?', tableId, userId);
    return row === undefined ? null : toClaim(row);
  }

  /**
   * Whether a person has the place in a game of the profile that owns a character, so that they may bring the character into
   * the party while it's on the roster.
   *
   * @param tableId - The game's table ID.
   * @param holderId - The person.
   * @param characterId - The character.
   */
  hasPlaceOfOwner(tableId: string, holderId: string, characterId: string): boolean {
    return (
      this.db.get(
        `SELECT 1 FROM moved_places p JOIN characters c ON c.owner_user_id = p.user_id
          WHERE p.table_id = ? AND p.holder_user_id = ? AND c.id = ?`,
        tableId,
        holderId,
        characterId,
      ) !== undefined
    );
  }

  /**
   * The places that a person hasn't said anything about since they moved, newest first.
   *
   * @param userId - The person.
   */
  movedFrom(userId: string): MovedPlace[] {
    return this.db
      .all(
        `SELECT p.table_id, p.moved_at, t.name FROM moved_places p JOIN tables t ON t.id = p.table_id
          WHERE p.user_id = ? AND p.accepted_at IS NULL ORDER BY p.id DESC`,
        userId,
      )
      .map((row) => ({
        table_id: str(row, 'table_id'),
        name: str(row, 'name'),
        moved_at: str(row, 'moved_at'),
      }));
  }

  /**
   * Whether someone hasn't said yet that a move in a game was right. Such a game isn't deleted when its last member leaves.
   *
   * @param tableId - The game's table ID.
   */
  isDisputable(tableId: string): boolean {
    return this.openClaims(tableId).length > 0;
  }

  /**
   * The claims of a game that nobody has answered, with the first holder of each place first. A profile that is being deleted
   * gets nothing back.
   */
  private openClaims(tableId: string): Claim[] {
    return this.db
      .all('SELECT * FROM moved_places WHERE table_id = ? AND accepted_at IS NULL ORDER BY id', tableId)
      .map(toClaim)
      .filter((claim) => !this.ctx.signIns.isPaused(claim.userId));
  }

  /**
   * Moves a member's place to a visitor's profile, after someone in the game approved it. A visitor with no name takes the
   * member's name and color. A visitor who had the place before gets it back as if they had taken it back.
   *
   * The caller holds the table's lock, and has checked that the visitor isn't a member and has no other claim in the game.
   *
   * @param tableId - The game's table ID.
   * @param memberId - The user ID of the member whose place it is.
   * @param visitorId - The user ID of the visitor.
   * @param approverId - The user ID of the member who approved.
   */
  move(tableId: string, memberId: string, visitorId: string, approverId: string): void {
    const { db } = this;
    db.transaction(() => {
      db.run(
        `UPDATE users SET (name, color) = (SELECT name, color FROM users WHERE id = ?)
          WHERE id = ? AND trim(name) = ''`,
        memberId,
        visitorId,
      );
      const own = this.claim(tableId, visitorId);
      if (own !== null) {
        this.giveBack(own);
        return;
      }
      const joinedAt = str(this.memberRow(tableId, memberId), 'joined_at');
      const earlier = db.get(
        'SELECT place_id FROM moved_places WHERE table_id = ? AND holder_user_id = ? LIMIT 1',
        tableId,
        memberId,
      );
      const characters = playedBy(db, tableId, this.sessionOf(tableId), memberId);
      this.transfer(tableId, memberId, visitorId);
      db.run(
        'UPDATE moved_places SET holder_user_id = ? WHERE table_id = ? AND holder_user_id = ?',
        visitorId,
        tableId,
        memberId,
      );
      db.run(
        `INSERT INTO moved_places (place_id, table_id, user_id, holder_user_id, joined_at, characters_json, moved_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
        earlier === undefined ? newId('plc') : str(earlier, 'place_id'),
        tableId,
        memberId,
        visitorId,
        joinedAt,
        JSON.stringify(characters),
        now(),
      );
    });
    this.moved(tableId, memberId, visitorId, 'moved', () =>
      this.ctx.feed.system(tableId, approverId, 'member_rejoined', {
        user_id: visitorId,
        approved_by: approverId,
      }),
    );
  }

  /**
   * Takes a person's place in a game back from the profile that has it now, with nobody's approval.
   *
   * @param tableId - The game's table ID.
   * @param user - The person.
   * @throws ApiError `not_found` for a person whose place in the game didn't move.
   */
  async takeBack(tableId: string, user: User): Promise<void> {
    await this.ctx.game.locked(tableId, async () => {
      const claim = this.claim(tableId, user.id);
      // A profile that is being deleted takes nothing back, or the place would go with it.
      if (claim === null || this.ctx.signIns.isPaused(user.id)) notFound('table', tableId);
      this.restore(claim, () =>
        this.ctx.feed.system(tableId, user.id, 'place_taken_back', { user_id: user.id }),
      );
      this.ctx.log.info({ table: tableId, member: user.id, from: claim.holderId }, 'place taken back');
    });
  }

  /**
   * Notes that a person said the other browser is theirs. The place stays where it is and the person isn't asked again. They
   * can still take it back while its holder is in the game, because the starter's powers come back no other way.
   *
   * @param tableId - The game's table ID.
   * @param userId - The person.
   * @throws ApiError `not_found` for a person whose place in the game didn't move.
   */
  accept(tableId: string, userId: string): void {
    const claim = this.claim(tableId, userId);
    if (claim === null) notFound('table', tableId);
    // What the holder gave away, the person gave away, so only the place itself could come back.
    this.db.run(
      `UPDATE moved_places SET accepted_at = coalesce(accepted_at, ?), characters_json = '[]' WHERE id = ?`,
      now(),
      claim.id,
    );
    if (claim.holderId !== null) return;
    this.dropAccepted(tableId, claim.placeId);
    this.ctx.tables.passStarterOn(tableId);
    this.ctx.tables.broadcastTable(tableId);
  }

  /**
   * Notes that a member left a game or was removed from it. A person who had the member's place before and hasn't answered
   * can still take it back. Call it in the transaction that removes the member.
   *
   * @param tableId - The game's table ID.
   * @param userId - The member.
   */
  memberGone(tableId: string, userId: string): void {
    const row = this.db.get(
      'SELECT place_id FROM moved_places WHERE table_id = ? AND holder_user_id = ? LIMIT 1',
      tableId,
      userId,
    );
    if (row === undefined) return;
    this.dropAccepted(tableId, str(row, 'place_id'));
    this.db.run(
      'UPDATE moved_places SET holder_user_id = NULL WHERE table_id = ? AND holder_user_id = ?',
      tableId,
      userId,
    );
  }

  /** Ends the claims to a place of the people who said that the move was right. */
  private dropAccepted(tableId: string, placeId: string): void {
    this.db.run(
      'DELETE FROM moved_places WHERE table_id = ? AND place_id = ? AND accepted_at IS NOT NULL',
      tableId,
      placeId,
    );
  }

  /**
   * Gives every place in a game that someone could still take back to that person, because the last member is leaving.
   * Without it, two people could delete a third one's game: let a second browser in as the third, and leave with both.
   *
   * @param tableId - The game's table ID.
   */
  returnAll(tableId: string): void {
    for (let claim = this.openClaims(tableId)[0]; claim !== undefined; claim = this.openClaims(tableId)[0])
      this.restore(claim);
  }

  /** Gives a place back, and tells the people in the game and the one who had it. */
  private restore(claim: Claim, writeLine?: () => void): void {
    this.db.transaction(() => this.giveBack(claim));
    this.moved(claim.tableId, claim.holderId, claim.userId, 'taken_back', writeLine);
  }

  /** Gives a place back to a person who had it, and ends the later claims to it. The caller holds a transaction. */
  private giveBack(claim: Claim): void {
    const { db } = this;
    const { tableId, userId, holderId } = claim;
    const ended = db
      .all(
        'SELECT * FROM moved_places WHERE table_id = ? AND place_id = ? AND id >= ?',
        tableId,
        claim.placeId,
        claim.id,
      )
      .map(toClaim);
    if (holderId === null) {
      db.run(
        "INSERT INTO members (table_id, user_id, role, joined_at) VALUES (?, ?, 'player', ?)",
        tableId,
        userId,
        claim.joinedAt,
      );
    } else {
      this.transfer(tableId, holderId, userId);
    }
    // A move in between can have added characters, and those come back with the rest.
    for (const each of ended) {
      // Without the `Z`, so that a save of the same second counts, whatever fraction of it the time states.
      const since = each.movedAt.replace('Z', '');
      givePlayedCharacters(db, tableId, this.sessionOf(tableId), each.characters, userId, since);
    }
    db.run(
      'DELETE FROM moved_places WHERE table_id = ? AND place_id = ? AND id >= ?',
      tableId,
      claim.placeId,
      claim.id,
    );
    db.run(
      'UPDATE moved_places SET holder_user_id = ? WHERE table_id = ? AND place_id = ?',
      userId,
      tableId,
      claim.placeId,
    );
  }

  /**
   * Gives everything that a member has in a game to someone who isn't a member. `tables.created_by` stays, because the
   * starter's powers don't move. So does what the member wrote: a whisper is still for the person it was sent to.
   */
  private transfer(tableId: string, fromId: string, toId: string): void {
    const { db } = this;
    // The row keeps its place in the order of joining.
    for (const [table, column] of [
      ['members', 'user_id'],
      ['seats', 'user_id'],
      ['roster', 'owner_user_id'],
      // A ready-made character belongs to the game, and its maker owns it only there.
      ['characters', 'owner_user_id'],
      ['saves', 'created_by'],
      ['declarations', 'user_id'],
      ['declarations', 'for_user_id'],
      ['tactical_declarations', 'user_id'],
      ['tactical_declarations', 'for_user_id'],
    ] as const) {
      db.run(`UPDATE ${table} SET ${column} = ? WHERE table_id = ? AND ${column} = ?`, toId, tableId, fromId);
    }
    moveOwnerInSaves(db, tableId, fromId, toId);
  }

  /** Tells the services and the people of a game that a place moved. */
  private moved(
    tableId: string,
    fromId: string | null,
    toId: string,
    reason: 'moved' | 'taken_back',
    writeLine?: () => void,
  ): void {
    const { activities, away, hub, rejoin, tables, users, game } = this.ctx;
    if (fromId !== null) {
      // These two before the line in the feed, because each looks at who is a member and who is here.
      away.memberMoved(tableId, fromId, toId);
      game.restores.memberMoved(tableId, fromId, toId);
      // A walk or an open place in town belongs to the browser that opened it, so nothing of it moves.
      activities.end(tableId, fromId);
    }
    // Before the presence that follows says that the person is back.
    writeLine?.();
    if (fromId !== null) hub.removeUser(tableId, fromId, reason, users.get(toId)?.name);
    rejoin.membersChanged(tableId);
    tables.broadcastTable(tableId);
    away.announce(tableId);
    game.broadcastState(tableId);
  }

  private memberRow(tableId: string, userId: string): Row {
    const row = this.db.get('SELECT * FROM members WHERE table_id = ? AND user_id = ?', tableId, userId);
    if (row === undefined) notFound('member', userId);
    return row;
  }

  private sessionOf(tableId: string): string | null {
    return this.ctx.tables.game(tableId)?.sessionId ?? null;
  }
}

/** Converts a `moved_places` row. */
function toClaim(row: Row): Claim {
  return {
    id: num(row, 'id'),
    tableId: str(row, 'table_id'),
    userId: str(row, 'user_id'),
    placeId: str(row, 'place_id'),
    holderId: strOrNull(row, 'holder_user_id'),
    joinedAt: str(row, 'joined_at'),
    characters: json<PlayedCharacter[]>(row, 'characters_json'),
    movedAt: str(row, 'moved_at'),
  };
}

/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/**
 * Registers `POST /api/tables/{table_id}/moved-place/take-back` and `POST /api/tables/{table_id}/moved-place/accept`, for a
 * person whose place in a game with no referee moved to another profile.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerPlaceRoutes(app: FastifyInstance, ctx: Context): void {
  app.post('/api/tables/:tableId/moved-place/take-back', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    await ctx.places.takeBack(tableId, user);
    return ctx.tables.detailFor(tableId, user.id);
  });

  app.post('/api/tables/:tableId/moved-place/accept', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    ctx.places.accept(tableId, ctx.auth.user(request).id);
    return reply.status(204).send();
  });
}
