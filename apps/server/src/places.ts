import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { LIMITS } from '@bxvtt/shared/protocol';
import type { EarlierProfile, MovedPlace, User } from '@bxvtt/shared/protocol';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import { notFound } from './errors';
import type { PlayedCharacter } from './game/seats';
import { clearOwnerFromSaves, givePlayedCharacters, moveOwnerInSaves, playedBy } from './game/seats';
import { newId, now } from './ids';

/**
 * The person that a row `m` of `members` stands for when the starter's powers pass on: the first person who could still take
 * the member's place back, or the member. Without it, whoever has a moved place could get the powers when the starter leaves,
 * and delete the game before its owner returns.
 */
export const HEIR = `coalesce(
  (SELECT p.user_id FROM moved_places p
    WHERE p.table_id = m.table_id AND p.holder_user_id = m.user_id AND p.accepted_at IS NULL ORDER BY p.id LIMIT 1),
  m.user_id)`;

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
 * - Until the person answers, nobody can destroy what they made: the saves from before the move can't be renamed or deleted
 *   (see {@link Places.keeperOf}), and a ready-made character that they played isn't deleted.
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
      this.keepName(tableId, memberId, visitorId);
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
    const keeper = this.keeper(tableId, claim.placeId);
    if (keeper === null) clearOwnerFromSaves(this.db, userId, tableId);
    else this.moveSaves(tableId, userId, keeper);
    this.ctx.tables.passStarterOn(tableId);
    this.ctx.tables.broadcastTable(tableId);
  }

  /**
   * Notes that a member left a game or was removed from it. A person who had the member's place before and hasn't answered
   * can still take it back, and gets the place's saves now, because leaving clears the member's seats from them. Call it in
   * the transaction that removes the member, before the member's seats are cleared.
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
    const placeId = str(row, 'place_id');
    this.dropAccepted(tableId, placeId);
    const keeper = this.keeper(tableId, placeId);
    if (keeper !== null) this.moveSaves(tableId, userId, keeper);
    this.db.run(
      'UPDATE moved_places SET holder_user_id = NULL WHERE table_id = ? AND holder_user_id = ?',
      tableId,
      userId,
    );
  }

  /**
   * The person whose save nobody may rename or delete for now, because its maker's place moved after the save was made and the
   * maker hasn't answered. bxapi can't bring a deleted save back, so taking the place back couldn't undo it.
   *
   * @param tableId - The game's table ID.
   * @param makerId - Who the save names as its maker.
   * @param savedAt - When the save was made.
   * @returns The person who made the save, or `null` when the usual rule applies.
   */
  keeperOf(tableId: string, makerId: string, savedAt: string): string | null {
    const claim = this.openClaims(tableId).find(
      (each) => (each.holderId === makerId || each.userId === makerId) && savedAt <= each.movedAt,
    );
    return claim?.userId ?? null;
  }

  /**
   * Whether someone could still get a ready-made character back that they played when their place moved.
   *
   * @param characterId - The character ID.
   */
  keepsCharacter(characterId: string): boolean {
    return (
      this.db.get(
        `SELECT 1 FROM characters c JOIN moved_places p ON p.table_id = c.table_id, json_each(p.characters_json) played
          WHERE c.id = ? AND json_extract(played.value, '$.character_id') = c.id LIMIT 1`,
        characterId,
      ) !== undefined
    );
  }

  /**
   * Gives everyone whose place in a finished game moved the same claim in the game that someone made by starting again.
   * The new game has the people of the old one, so it has the visitor in place of the person. Call it in the turn of the event
   * loop that creates the game.
   *
   * @param fromId - The finished game's table ID.
   * @param toId - The new game's table ID.
   */
  carryOver(fromId: string, toId: string): void {
    this.db.run(
      `INSERT INTO moved_places (place_id, table_id, user_id, holder_user_id, joined_at, characters_json, moved_at, accepted_at)
        SELECT p.place_id, t.id, p.user_id, p.holder_user_id, t.created_at, '[]', ?, p.accepted_at
          FROM moved_places p, tables t
         WHERE p.table_id = ? AND t.id = ?
           AND ((p.holder_user_id IS NULL AND p.accepted_at IS NULL)
             OR EXISTS (SELECT 1 FROM members m WHERE m.table_id = t.id AND m.user_id = p.holder_user_id))
         ORDER BY p.id`,
      now(),
      fromId,
      toId,
    );
  }

  /** The first person who could still take a place back, who keeps its saves while nobody has the place. */
  private keeper(tableId: string, placeId: string): string | null {
    return this.openClaims(tableId).find((claim) => claim.placeId === placeId)?.userId ?? null;
  }

  /** Gives the saves that a person made in a game, and their seats in every save, to someone else. */
  private moveSaves(tableId: string, fromId: string, toId: string): void {
    this.db.run(
      'UPDATE saves SET created_by = ? WHERE table_id = ? AND created_by = ?',
      toId,
      tableId,
      fromId,
    );
    moveOwnerInSaves(this.db, tableId, fromId, toId);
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
      const keeper = this.keeper(tableId, claim.placeId);
      if (keeper !== null && keeper !== userId) this.moveSaves(tableId, keeper, userId);
    } else {
      this.transfer(tableId, holderId, userId);
    }
    // A move in between can have added characters, and those come back with the rest.
    for (const each of ended) {
      // Without the `Z`, so that a save of the same second counts, whatever fraction of it the time states.
      const since = each.movedAt.replace('Z', '');
      givePlayedCharacters(db, tableId, this.sessionOf(tableId), each.characters, userId, since);
      this.listAgain(tableId, each.characters, userId);
    }
    this.nameAgain(tableId, userId, [holderId, ...ended.map((each) => each.userId)]);
    // Whoever had the place in between may have started this game, and they are gone from it now.
    for (const startedBy of [holderId, ...ended.map((each) => each.userId)])
      db.run('UPDATE tables SET created_by = ? WHERE id = ? AND created_by = ?', userId, tableId, startedBy);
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
   * Gives what a profile wrote in a game the name of the profile that has its place now, along with what it had from
   * profiles before it.
   */
  private keepName(tableId: string, fromId: string, toId: string): void {
    const { db } = this;
    db.run(
      'UPDATE earlier_profiles SET member_user_id = ? WHERE table_id = ? AND member_user_id = ?',
      toId,
      tableId,
      fromId,
    );
    db.run(
      `INSERT INTO earlier_profiles (table_id, user_id, member_user_id) VALUES (?, ?, ?)
        ON CONFLICT (table_id, user_id) DO UPDATE SET member_user_id = excluded.member_user_id`,
      tableId,
      fromId,
      toId,
    );
    db.run('DELETE FROM earlier_profiles WHERE table_id = ? AND user_id = ?', tableId, toId);
  }

  /**
   * Names the entries of a person who took a place back. What the person wrote is under their own profile again. What a
   * profile wrote that had the place in between is theirs only when it had the same name, as their own second browser does.
   * Someone else's entries never get the person's name.
   */
  private nameAgain(tableId: string, userId: string, had: readonly (string | null)[]): void {
    const { db } = this;
    const left = db.get(
      'SELECT member_user_id FROM earlier_profiles WHERE table_id = ? AND user_id = ?',
      tableId,
      userId,
    );
    const between = new Set([...had, left === undefined ? null : str(left, 'member_user_id')]);
    for (const profileId of between) {
      if (profileId === null || profileId === userId) continue;
      this.keepName(tableId, profileId, userId);
      db.run(
        `DELETE FROM earlier_profiles WHERE table_id = ? AND user_id = ?
           AND (SELECT trim(name) FROM users WHERE id = ?) <> (SELECT trim(name) FROM users WHERE id = ?)`,
        tableId,
        profileId,
        profileId,
        userId,
      );
    }
    db.run('DELETE FROM earlier_profiles WHERE table_id = ? AND user_id = ?', tableId, userId);
  }

  /**
   * The earlier profiles of the people in a game, so that what they wrote shows their name.
   *
   * @param tableId - The game's table ID.
   */
  earlierProfiles(tableId: string): EarlierProfile[] {
    return this.db
      .all(
        'SELECT user_id, member_user_id FROM earlier_profiles WHERE table_id = ? ORDER BY user_id',
        tableId,
      )
      .map((row) => ({ user_id: str(row, 'user_id'), member_user_id: str(row, 'member_user_id') }));
  }

  /** Puts characters back on the roster of a game that hasn't started, when someone took them off while the place was away. */
  private listAgain(tableId: string, characters: readonly PlayedCharacter[], userId: string): void {
    const { db, ctx } = this;
    if (this.sessionOf(tableId) !== null) return;
    for (const { character_id } of characters) {
      const missing = db.get(
        `SELECT 1 FROM characters c WHERE c.id = ? AND (c.owner_user_id = ? OR c.table_id = ?)
            AND NOT EXISTS (SELECT 1 FROM roster r WHERE r.table_id = ? AND r.character_id = c.id)`,
        character_id,
        userId,
        tableId,
        tableId,
      );
      if (
        character_id !== null &&
        missing !== undefined &&
        ctx.tables.roster(tableId).length < LIMITS.rosterPlaces
      )
        ctx.tables.addRosterEntry(tableId, character_id, userId);
    }
  }

  /**
   * Gives everything that a member has in a game to someone who isn't a member. `tables.created_by` stays, because the
   * starter's powers don't move. So does the author of what the member wrote: a whisper is still for the profile it was sent
   * to. {@link keepName} gives it the person's name.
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
      ['declarations', 'user_id'],
      ['declarations', 'for_user_id'],
      ['tactical_declarations', 'user_id'],
      ['tactical_declarations', 'for_user_id'],
    ] as const) {
      db.run(`UPDATE ${table} SET ${column} = ? WHERE table_id = ? AND ${column} = ?`, toId, tableId, fromId);
    }
    this.moveSaves(tableId, fromId, toId);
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
