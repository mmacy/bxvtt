import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { classLabel } from '@bxvtt/shared/text';
import type { Ruleset } from '@bxvtt/shared/bxapi';
import type {
  CreationRules,
  DoorMark,
  GameCard,
  GameSummary,
  Member,
  PartyMemberSummary,
  ProblemAct,
  Role,
  RosterEntry,
  TableDetail,
  CarryLookup,
  CampaignTableList,
  TableKind,
  TablePhase,
  TableSettings,
  CampaignTableSummary,
  User,
  UserColor,
} from '@bxvtt/shared/protocol';
import {
  AddRosterEntryRequest,
  CreationRules as CreationRulesSchema,
  completeRuleset,
  CreateTableRequest,
  JoinTableRequest,
  LIMITS,
  RenameRosterEntryRequest,
  ReorderRosterRequest,
  SetRosterPlayerRequest,
  StartAgainRequest,
  TableQuery,
  UpdateMemberRequest,
  UpdateTableRequest,
} from '@bxvtt/shared/protocol';
import type { Context } from './context';
import { CHANGED_BEFORE, NOT_OFFERED } from './game-words';
import { checkMayHandOver, checkMayManage, personName, playedBy, waitsInTown } from './game/authority';
import type { GameProgress } from './game/progress';
import { clearOwnerFromSaves, readSeatRecords, whereabouts } from './game/seats';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import type { NewTableSettings } from './rulesets';
import { newTableSettings } from './rulesets';
import { ApiError, missingGameNumber, notFound, parseBody, parseQuery } from './errors';
import { requireHostKey } from './host-key';
import { newId, newInviteCode, normalizeInviteCode, now } from './ids';
import { cached, between } from './campaigns/party';
import { changeRules } from './campaigns/referee';
import { checkProtocol } from './protocol-version';
import { GameFromSave, PROTOCOL_HEADER } from '@bxvtt/shared/protocol';
import { changed, requireIdle } from './campaigns/record';
import { readyMadeSize } from './ready-made';
import { tooFast } from './auth';
import { HEIR } from './places';
import { addressKey, countOf } from './util';

/** What the server remembers about a table's current game, in the `game_json` column. */
export interface GameRecord {
  carry_on?: { session: string; answer: CarryLookup };
  conversion?: { session: string; map?: string | null; refusal?: string };
  adventure_id: string | null;
  adventure_name: string;
  started_at: string;
  mode: string;
  ended: boolean;
  /** Whether bxapi answered that it no longer has the session. Absent in records from before the server noted it. */
  missing?: boolean;
  /**
   * The hour of the day at which the game's clock read zero, which the server records when it reads the game. Absent
   * when the view states no hour, and in records from before the server recorded it.
   */
  start_hour?: number;
  /**
   * The bxapi sessions of this game: the current one and those it was restored from, linked by the saves that
   * restored them. They share one adventure, so they share its start hour. Absent in records from before the server
   * recorded it, and the server then fills it from the restores it has stored.
   */
  sessions?: string[];
  /**
   * The ID from the table's adventure list that the game was started on, carried through a save and a restore. It
   * picks the stocking the game shows. Absent for a restored game whose save didn't record it, which then shows no
   * stocking, and in records from before the server recorded it.
   */
  started_on?: string;
  /**
   * Whether the game started on a rolled dungeon that no referee had read, carried through a save and a restore.
   * Absent when it didn't.
   */
  started_unread?: boolean;
  /**
   * What a list shows of a game with no referee, which the server writes with each state of the game. A restore starts
   * without it, which takes a finished game back into play. Absent at a refereed table.
   */
  progress?: GameProgress;
  /**
   * The doors that wouldn't open, carried through a save and a restore. Absent while there are none, and at a refereed
   * table.
   */
  door_marks?: readonly DoorMark[];
}

/** What {@link TableStore.create} stores of a game with no referee besides what every table has. */
interface NewGame {
  fromSave?: { source: string; request: string };
  /** The adventure, as an ID from the adventure list. */
  adventureId: string;
  /** How many characters a ready-made party of the game has by default. */
  readyMadeSize: number;
  /** The people in the game besides its creator, in the order they joined. */
  others?: readonly string[];
}

/**
 * Reads a character's recorded creation rules, or `null` for a character from before the server recorded them or
 * whose record no longer parses.
 *
 * @param row - The character row, with `creation_rules_json`.
 */
function creationRulesOf(row: Row): CreationRules | null {
  const text = strOrNull(row, 'creation_rules_json');
  if (text === null) return null;
  const parsed = CreationRulesSchema.safeParse(JSON.parse(text));
  return parsed.success ? parsed.data : null;
}

/**
 * The kind of a table.
 *
 * @param row - The table's row, with `refereed`.
 */
function kindOf(row: Row): TableKind {
  return num(row, 'refereed') === 1 ? 'refereed' : 'no_referee';
}

/**
 * How and when a game with no referee finished, or `undefined` while it goes on. A record from before bxapi 0.25 can say
 * that a game was lost while only deserting retainers stood, although bxapi hasn't ended it, and such a game goes on.
 *
 * @param record - The game's record.
 */
function finishedOf(record: GameRecord): GameProgress['finished'] {
  return record.ended ? record.progress?.finished : undefined;
}

/**
 * Where a table is. Only a game with no referee is ever finished.
 *
 * @param row - The table's row.
 */
function phaseOf(row: Row): TablePhase {
  if (strOrNull(row, 'session_id') === null) return row.campaign_id ? 'between' : 'lobby';
  if (kindOf(row) === 'refereed') return 'playing';
  return finishedOf(json<GameRecord>(row, 'game_json')) === undefined ? 'playing' : 'finished';
}

/**
 * The settings of a game with no referee. The settings that give someone else the referee's work, or that only a
 * referee can stand in for, have one value: anyone who gives a member's orders sends the party's commands, a battle
 * round resolves when everyone has declared, the server saves the game, and the players order each companion.
 *
 * `ruleset.referee` is `absent`, whatever the row says, so the game begins with it. bxapi refuses that together with a
 * `companion_control` of `referee`. A game that began before the server set it plays on under the ruleset of its session,
 * which `GameState.ruleset` has.
 *
 * @param settings - The settings, such as the creator's default.
 */
function withNoReferee(settings: NewTableSettings): NewTableSettings {
  return {
    ...settings,
    party_control: 'anyone',
    auto_resolve: true,
    autosave: true,
    ruleset: { ...settings.ruleset, companion_control: 'player', referee: 'absent' },
  };
}

/**
 * The refusal of someone who would take away a character that another person plays, in a game with no referee.
 *
 * @param ctx - The server's services.
 * @param playerId - The person who plays the character.
 * @param character - The character's name.
 */
export function onlyPlayerRemoves(ctx: Context, playerId: string, character: string): ApiError {
  const name = personName(ctx, playerId);
  if (name === null) return playedBy(ctx, playerId, character);
  return new ApiError(
    'forbidden',
    `${name} plays ${character}, so only ${name} can take them out of the party.`,
  );
}

/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });
/** The path parameters of a member route. */
const MemberParams = z.object({ tableId: z.string(), userId: z.string() });
/** The path parameters of a roster route. */
const RosterParams = z.object({ tableId: z.string(), entryId: z.string() });

/** How long nobody may have been connected to a game that nobody used, before the server deletes it. */
const UNUSED_GAME_MS = 24 * 60 * 60_000;

/**
 * Refuses a person with no name what would show them to someone else.
 *
 * @param ctx - The server's services.
 * @param user - The person.
 * @param extras - What the refusal says about the act.
 * @throws ApiError `name_required` for a person with no name.
 */
function requireName(
  ctx: Context,
  user: User,
  extras: { act?: ProblemAct; no_referee?: boolean } = {},
): void {
  if (personName(ctx, user.id) === null)
    throw new ApiError('name_required', 'Choose your name first.', extras);
}

/**
 * A ruleset with `referee` as `present`, whatever a person's default or a settings file says. With `absent`, bxapi shows
 * the players every companion's sheet, and it refuses a ruleset whose `companion_control` is `referee`. A game with no
 * referee sets it back in {@link withNoReferee}.
 */
function withRefereePresent(ruleset: Ruleset): Ruleset {
  return ruleset.referee === 'present' ? ruleset : { ...ruleset, referee: 'present' };
}

/** Whether a request changes something that no game with no referee lets anyone change. */
function changesFixedSettings({ name, settings }: UpdateTableRequest): boolean {
  const { companion_control: companions, referee } = settings?.ruleset ?? {};
  return (
    name !== undefined ||
    settings?.party_control !== undefined ||
    settings?.caller_user_id !== undefined ||
    settings?.auto_resolve !== undefined ||
    settings?.autosave !== undefined ||
    (companions !== undefined && companions !== 'player') ||
    (referee !== undefined && referee !== 'absent')
  );
}

/**
 * Stores tables, memberships, settings, and lobby rosters, and answers permission questions about them.
 */
export class TableStore {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  private get db() {
    return this.ctx.db;
  }

  /**
   * Reads a table's row.
   *
   * @param tableId - The table ID.
   * @returns The row, or `undefined`.
   */
  row(tableId: string): Row | undefined {
    return this.db.get('SELECT * FROM tables WHERE id = ?', tableId);
  }

  /**
   * Whether a table has a referee. A game that was created with no referee never gets one. An ID that matches no table
   * counts as refereed.
   *
   * @param tableId - The table ID.
   */
  isRefereed(tableId: string): boolean {
    const row = this.db.get('SELECT refereed FROM tables WHERE id = ?', tableId);
    return row === undefined || num(row, 'refereed') === 1;
  }

  /**
   * Picks the words for a sentence that a person reads. A game with no referee has no table, referee, caller, or lobby
   * to name.
   *
   * @param tableId - The table ID.
   * @param atTable - The sentence at a refereed table.
   * @param inGame - The sentence in a game with no referee.
   */
  words(tableId: string, atTable: string, inGame: string): string {
    return this.isRefereed(tableId) ? atTable : inGame;
  }

  /**
   * The refusal of a request that needs a game in progress.
   *
   * @param tableId - The table ID.
   */
  noGame(tableId: string): ApiError {
    return new ApiError(
      'no_game',
      this.words(tableId, 'No game is in progress at this table.', "The adventure hasn't begun."),
    );
  }

  /**
   * Looks up a user's role at a table. Every member of a game with no referee is a player, whatever their row says.
   *
   * @param tableId - The table ID.
   * @param userId - The user ID.
   * @returns The role, or `null` when the user isn't a member.
   */
  roleOf(tableId: string, userId: string): Role | null {
    const row = this.db.get(
      `SELECT m.role, t.refereed FROM members m JOIN tables t ON t.id = m.table_id
        WHERE m.table_id = ? AND m.user_id = ?`,
      tableId,
      userId,
    );
    if (row === undefined) return null;
    return num(row, 'refereed') === 1 ? (str(row, 'role') as Role) : 'player';
  }

  /**
   * Checks that a user is a member of a table. A table the user isn't a member of looks like one that doesn't
   * exist.
   *
   * @param tableId - The table ID.
   * @param user - The user.
   * @returns The user's role.
   * @throws ApiError `not_found` when the user isn't a member.
   */
  requireMember(tableId: string, user: User): Role {
    const role = this.roleOf(tableId, user.id);
    if (role === null) notFound('table', tableId);
    return role;
  }

  /**
   * Checks that a user is a referee of a table.
   *
   * @param tableId - The table ID.
   * @param user - The user.
   * @throws ApiError `not_found` for a non-member, and `referee_required` for a player.
   */
  requireReferee(tableId: string, user: User): void {
    if (this.requireMember(tableId, user) !== 'referee') {
      throw new ApiError('referee_required', 'Only a referee of this table can do that.');
    }
  }

  /**
   * Reads a table's settings. A game with no referee has {@link withNoReferee}'s, whatever its row says.
   *
   * @param tableId - The table ID.
   */
  settings(tableId: string): TableSettings {
    const row = this.row(tableId);
    if (row === undefined) notFound('table', tableId);
    const stored: TableSettings = {
      party_control: str(row, 'party_control') as TableSettings['party_control'],
      caller_user_id: strOrNull(row, 'caller_user_id'),
      auto_resolve: num(row, 'auto_resolve') === 1,
      autosave: num(row, 'autosave') === 1,
      ruleset: withRefereePresent(
        completeRuleset(row.ruleset_json === null ? null : json<unknown>(row, 'ruleset_json')),
      ),
      ability_score_rerolls: row.ability_score_rerolls === null ? null : num(row, 'ability_score_rerolls'),
      sub_par_restart: num(row, 'sub_par_restart') === 1,
    };
    return num(row, 'refereed') === 1 ? stored : { ...withNoReferee(stored), caller_user_id: null };
  }

  /**
   * Lists a table's members, referees first, then by when they joined.
   *
   * @param tableId - The table ID.
   */
  members(tableId: string): Member[] {
    return this.db
      .all(
        `SELECT m.user_id, m.role, m.joined_at, u.name, u.color FROM members m JOIN users u ON u.id = m.user_id
         WHERE m.table_id = ? ORDER BY m.role = 'referee' DESC, m.joined_at, m.user_id`,
        tableId,
      )
      .map((row) => ({
        user_id: str(row, 'user_id'),
        name: str(row, 'name'),
        color: str(row, 'color') as UserColor,
        role: str(row, 'role') as Role,
        joined_at: str(row, 'joined_at'),
      }));
  }

  /**
   * Lists a table's lobby roster in marching order. A character who waits in town, and whose record names no stored
   * character, counts as the character on the roster with the same name, so that nobody offers or adds them twice. It
   * says nothing of who plays them.
   *
   * @param tableId - The table ID.
   */
  roster(tableId: string): RosterEntry[] {
    return this.db
      .all(
        `SELECT r.id, r.character_id, r.owner_user_id, r.added_at, c.name, c.class_id, c.level, c.creation_rules_json, r.left_game,
           c.table_id IS NOT NULL AS ready_made,
           (SELECT a.table_id FROM ability_rolls a WHERE a.character_id = c.id LIMIT 1) AS rolled_at_table_id,
           s.member_id AS record_id, s.waits
         FROM roster r JOIN characters c ON c.id = r.character_id
           LEFT JOIN seats s ON s.rowid = (SELECT seat.rowid FROM seats seat
             WHERE seat.table_id = r.table_id
               AND (seat.character_id = r.character_id
                 OR (seat.character_id IS NULL AND seat.waits = 1 AND seat.name = c.name))
               AND seat.session_id = (SELECT t.session_id FROM tables t WHERE t.id = r.table_id)
             ORDER BY seat.character_id IS NULL
             LIMIT 1)
         WHERE r.table_id = ? ORDER BY r.position, r.added_at`,
        tableId,
      )
      .map((row) => {
        const recordId = strOrNull(row, 'record_id');
        const waits = recordId !== null && num(row, 'waits') === 1;
        return {
          id: str(row, 'id'),
          character_id: str(row, 'character_id'),
          owner_user_id: str(row, 'owner_user_id'),
          name: str(row, 'name'),
          class_id: str(row, 'class_id'),
          level: num(row, 'level'),
          added_at: str(row, 'added_at'),
          creation_rules: creationRulesOf(row),
          rolled_at_other_table: (strOrNull(row, 'rolled_at_table_id') ?? tableId) !== tableId,
          member_id: waits ? null : recordId,
          // A character in the party or in town hasn't left, and a mark can only mean something while a game runs.
          left_game: num(row, 'left_game') === 1 && recordId === null,
          away_member_id: waits ? recordId : null,
          ready_made: num(row, 'ready_made') === 1,
        };
      });
  }

  /**
   * Who plays a character on the roster of a game with no referee. The seat says it for a character in the party, the
   * server's record says it for one who waits in town, and the roster entry says it for any other. The two can differ,
   * because a person who leaves a running game and joins it again is still in the roster entry and no longer in the seat.
   *
   * @param tableId - The game's table ID.
   * @param ownerId - The roster entry's `owner_user_id`.
   * @param memberId - The ID that the character has in the party or in town, or `null` while it's in neither.
   * @returns The member of the game who plays it, or `null` when nobody does.
   */
  playerOf(tableId: string, ownerId: string, memberId: string | null): string | null {
    const game = memberId === null ? null : this.game(tableId);
    const playerId =
      game === null
        ? ownerId
        : (readSeatRecords(this.db, tableId, game.sessionId).find((seat) => seat.member_id === memberId)
            ?.user_id ?? null);
    return playerId === null || this.roleOf(tableId, playerId) === null ? null : playerId;
  }

  /**
   * Lists the people in a game, by when they joined. A person with no name is one whom nobody else has seen.
   *
   * @param tableId - The table ID.
   */
  people(tableId: string): GameCard['people'] {
    // `joined_at` has whole seconds, and the row ID keeps the order within one.
    return this.db
      .all(
        `SELECT m.user_id, u.name, u.color FROM members m JOIN users u ON u.id = m.user_id
          WHERE m.table_id = ? ORDER BY m.joined_at, m.rowid`,
        tableId,
      )
      .map((row) => ({
        user_id: str(row, 'user_id'),
        name: str(row, 'name'),
        color: str(row, 'color') as UserColor,
      }));
  }

  /**
   * The party of a game with no referee, as the server last sent it, or the characters on the roster before the start.
   *
   * @param tableId - The table ID.
   */
  party(tableId: string): PartyMemberSummary[] {
    const game = this.game(tableId);
    if (game !== null) return game.record.progress?.party ?? [];
    const campaign = this.ctx.campaigns && this.row(tableId)?.campaign_id;
    if (typeof campaign === 'string')
      return (
        cached(this.ctx, campaign)?.view.party.members.map((m) => ({
          name: m.name,
          class_id: m.class_id,
          class_name: m.class_name,
          dead: m.conditions.includes('dead'),
        })) ?? []
      );
    return this.roster(tableId).map(({ name, class_id }) => ({
      name,
      class_id,
      class_name: classLabel(class_id),
      dead: false,
    }));
  }

  /**
   * Where a table is: gathering its party in the lobby, playing, or finished.
   *
   * @param tableId - The table ID.
   */
  phase(tableId: string): TablePhase {
    const row = this.row(tableId);
    return row === undefined ? 'lobby' : phaseOf(row);
  }

  /**
   * Notes that people played a game with no referee now: whoever acted, and everyone connected to it who isn't away.
   *
   * @param tableId - The table ID.
   * @param actorId - The person who acted, or `null` when nobody did.
   */
  notePlayed(tableId: string, actorId: string | null): void {
    if (this.isRefereed(tableId)) return;
    const { online } = this.ctx.hub.presence(tableId);
    const people = new Set(online.filter((userId) => !this.ctx.away.isAway(tableId, userId)));
    if (actorId !== null) people.add(actorId);
    this.db.run(
      `UPDATE members SET last_played_at = ?
        WHERE table_id = ? AND user_id IN (SELECT value FROM json_each(?))`,
      now(),
      tableId,
      JSON.stringify([...people]),
    );
  }

  /**
   * Notes that somebody is connected to a table, or was until now.
   *
   * @param tableId - The table ID.
   */
  noteConnected(tableId: string): void {
    this.db.run('UPDATE tables SET last_connected_at = ? WHERE id = ?', now(), tableId);
  }

  /**
   * Whether a game with no referee was left unused: it hasn't started, it has no character on its roster, and nobody has
   * been connected to it for a while.
   *
   * @param tableId - The table ID.
   * @param since - The time since which nobody has been connected.
   */
  isUnused(tableId: string, since: string): boolean {
    return (
      this.ctx.hub.presence(tableId).online.length === 0 &&
      this.db.get(
        `SELECT 1 FROM tables t WHERE t.id = ? AND t.refereed = 0 AND t.session_id IS NULL AND t.game_json IS NULL
           AND coalesce(t.last_connected_at, t.created_at) < ?
           AND NOT EXISTS (SELECT 1 FROM roster r WHERE r.table_id = t.id)`,
        tableId,
        since,
      ) !== undefined
    );
  }

  /**
   * Deletes the games with no referee that nobody used for a day (see {@link TableStore.isUnused}).
   *
   * @returns How many it deleted.
   */
  async removeUnused(): Promise<number> {
    const ids = this.db
      .all('SELECT id FROM tables WHERE refereed = 0 AND session_id IS NULL')
      .map((row) => str(row, 'id'));
    const since = now(Date.now() - UNUSED_GAME_MS);
    let removed = 0;
    for (const id of ids) {
      // A connection that is still open counts up to now, even if the server stops before it closes.
      if (this.ctx.hub.presence(id).online.length > 0) this.noteConnected(id);
      if (!this.isUnused(id, since)) continue;
      // Somebody may add a character while the deletion waits for the lock.
      await this.ctx.game.deleteTable(id, () => !this.isUnused(id, since));
      if (this.row(id) !== undefined) continue;
      this.ctx.log.info({ table: id }, 'unused game deleted');
      removed += 1;
    }
    return removed;
  }

  /**
   * Checks that a table's roster has room for more characters.
   *
   * @param tableId - The table ID.
   * @param places - How many.
   * @throws ApiError `forbidden` when the roster would hold more than `LIMITS.rosterPlaces`.
   */
  checkRosterRoom(tableId: string, places = 1): void {
    const count = num(
      this.db.get('SELECT count(*) AS n FROM roster WHERE table_id = ?', tableId) ?? { n: 0 },
      'n',
    );
    if (count + places <= LIMITS.rosterPlaces) return;
    if (this.isRefereed(tableId)) throw new ApiError('forbidden', 'The roster is full.');
    const left = Math.max(0, LIMITS.rosterPlaces - count);
    throw new ApiError(
      'forbidden',
      left === 0
        ? 'The party is full.'
        : `The party has room for ${left} more ${left === 1 ? 'character' : 'characters'}.`,
      { reason: 'party_room', places: left },
    );
  }

  /**
   * Puts a stored character at the end of a table's roster. The caller has checked that the owner owns it and that
   * it isn't on the roster yet.
   *
   * @param tableId - The table ID.
   * @param characterId - The stored character's ID.
   * @param ownerUserId - The character's owner.
   * @throws ApiError `forbidden` when the roster already holds 20 characters.
   */
  addRosterEntry(tableId: string, characterId: string, ownerUserId: string): void {
    this.checkRosterRoom(tableId);
    const position = num(
      this.db.get('SELECT coalesce(max(position), -1) + 1 AS p FROM roster WHERE table_id = ?', tableId) ?? {
        p: 0,
      },
      'p',
    );
    this.db.run(
      'INSERT INTO roster (id, table_id, character_id, owner_user_id, position, added_at) VALUES (?, ?, ?, ?, ?, ?)',
      newId('ros'),
      tableId,
      characterId,
      ownerUserId,
      position,
      now(),
    );
  }

  /**
   * Reads the table's current bxapi session ID and game record.
   *
   * @param tableId - The table ID.
   * @returns The session ID and record, or `null` in the lobby.
   */
  game(tableId: string): { sessionId: string; record: GameRecord } | null {
    const row = this.row(tableId);
    if (row === undefined) return null;
    const sessionId = strOrNull(row, 'session_id');
    if (sessionId === null) return null;
    return { sessionId, record: json<GameRecord>(row, 'game_json') };
  }

  /**
   * The number of the game that a table plays, as `GameState.game_number` has it, or of its lobby. It goes up each time a
   * game starts, ends, or gives way to a restored save, and never comes back, so it names one game or one stay in the lobby.
   *
   * @param tableId - The table ID.
   */
  gameNumber(tableId: string): number {
    return num(this.row(tableId) ?? { game_number: 0 }, 'game_number');
  }

  /**
   * Moves a table to a session, or back to its lobby, and gives it the next number when that is another one than before.
   *
   * @param tableId - The table ID.
   * @param game - The session ID and record, or `null` for the lobby.
   */
  setGame(tableId: string, game: { sessionId: string; record: GameRecord } | null): void {
    this.db.run(
      'UPDATE tables SET game_number = game_number + 1 WHERE id = ? AND session_id IS NOT ?',
      tableId,
      game?.sessionId ?? null,
    );
    if (game === null) {
      // The record stays, so a restore from the lobby knows the adventure's dungeon names.
      this.db.run('UPDATE tables SET session_id = NULL WHERE id = ?', tableId);
      return;
    }
    this.db.run(
      'UPDATE tables SET session_id = ?, game_json = ? WHERE id = ?',
      game.sessionId,
      JSON.stringify(game.record),
      tableId,
    );
  }

  /**
   * Builds the description of a table for a role. At a refereed table only a referee's copy holds the invite code. In a
   * game with no referee, {@link TableStore.detailFor} adds what depends on the member.
   *
   * @param tableId - The table ID.
   * @param role - The role of the member who receives it.
   */
  detail(tableId: string, role: Role): TableDetail {
    const row = this.row(tableId);
    if (row === undefined) notFound('table', tableId);
    const settings = this.settings(tableId);
    // The referee can change the roster's rules while this party is in a save.
    if (this.ctx.campaigns && row.campaign_id && !row.session_id && kindOf(row) === 'refereed') {
      const party = cached(this.ctx, str(row, 'campaign_id'));
      if (party) settings.ruleset = completeRuleset(party.info.ruleset);
    }
    return {
      id: str(row, 'id'),
      name: str(row, 'name'),
      kind: kindOf(row),
      adventure_id: strOrNull(row, 'adventure_id'),
      ready_made_party: row.ready_made_size === null ? null : { size: num(row, 'ready_made_size') },
      ...(role === 'referee' ? { invite_code: str(row, 'invite_code') } : {}),
      phase: phaseOf(row),
      game_number: num(row, 'game_number'),
      settings,
      members: this.members(tableId),
      roster: this.roster(tableId),
      game: this.gameSummary(row),
      created_by: str(row, 'created_by'),
      created_at: str(row, 'created_at'),
    };
  }

  /**
   * Builds the description of a table for a member in their current role. In a game with no referee, every member with a
   * name receives the invite code, and a member of the game that someone made by starting again learns of it.
   *
   * @param tableId - The table ID.
   * @param userId - The member who receives it.
   */
  detailFor(tableId: string, userId: string): TableDetail {
    const role = this.roleOf(tableId, userId);
    if (role === null) notFound('table', tableId);
    const table = this.detail(tableId, role);
    if (this.ctx.campaigns) table.campaign = this.ctx.campaigns.state(tableId, userId);
    if (table.kind === 'refereed') return table;
    const next = this.nextGame(tableId, userId);
    const earlier = this.ctx.places.earlierProfiles(tableId);
    return {
      ...table,
      ...(earlier.length === 0 ? {} : { earlier_profiles: earlier }),
      ...(personName(this.ctx, userId) === null
        ? {}
        : { invite_code: str(this.row(tableId) ?? {}, 'invite_code') }),
      next_game: next === null ? null : { table_id: next, user_id: str(this.row(next) ?? {}, 'created_by') },
    };
  }

  /**
   * The game that someone made by starting again after this one.
   *
   * @param tableId - The finished game's table ID.
   * @param userId - The person who asks.
   * @returns Its table ID, or `null` when there is none or the person isn't in it.
   */
  nextGame(tableId: string, userId: string): string | null {
    const next = strOrNull(this.row(tableId) ?? { next_table_id: null }, 'next_table_id');
    return next === null || this.roleOf(next, userId) === null ? null : next;
  }

  /**
   * Lists the tables a user is a member of, newest first.
   *
   * @param userId - The user ID.
   */
  summaries(userId: string): CampaignTableSummary[] {
    return this.db
      .all(
        `SELECT t.*, m.role AS my_role, m.last_played_at AS my_last_played_at, (SELECT count(*) FROM members x WHERE x.table_id = t.id) AS member_count
         FROM tables t JOIN members m ON m.table_id = t.id WHERE m.user_id = ? ORDER BY t.created_at DESC, t.id`,
        userId,
      )
      .map((row) => ({
        id: str(row, 'id'),
        name: str(row, 'name'),
        kind: kindOf(row),
        role: kindOf(row) === 'no_referee' ? 'player' : (str(row, 'my_role') as Role),
        phase: phaseOf(row),
        ...(this.ctx.campaigns
          ? {
              lasting: !!row.campaign_id,
              ...(row.campaign_id && !row.session_id && !cached(this.ctx, str(row, 'campaign_id'))
                ? { unavailable: true }
                : {}),
              adventure_name: row.run ? (this.gameSummary(row)?.adventure_name ?? null) : null,
              carry_on: row.session_id
                ? json<GameRecord>(row, 'game_json').carry_on?.answer.status
                : undefined,
            }
          : {}),
        member_count: num(row, 'member_count'),
        online_count: this.ctx.hub.presence(str(row, 'id')).online.length,
        game: this.gameSummary(row),
        ...(kindOf(row) === 'no_referee' ? { card: this.card(row) } : {}),
        created_at: str(row, 'created_at'),
      }));
  }

  /** What the card of a game with no referee shows, from what the server stored when it last sent the game. */
  private card(row: Row): GameCard {
    const tableId = str(row, 'id');
    const record = strOrNull(row, 'session_id') === null ? null : json<GameRecord>(row, 'game_json');
    const party = !record && row.campaign_id ? between(this.ctx, str(row, 'campaign_id')) : null;
    return {
      adventure_id: strOrNull(row, 'adventure_id'),
      people: this.people(tableId),
      party: this.party(tableId),
      place: record?.progress?.place ?? party?.map?.town_name ?? party?.map?.chart.name ?? null,
      clock_rounds: record?.progress?.clock_rounds ?? party?.clock_rounds ?? null,
      start_hour: record?.start_hour ?? party?.start_hour ?? null,
      last_played_at: strOrNull(row, 'my_last_played_at'),
    };
  }

  /**
   * Lists the IDs of the tables a user is a member of.
   *
   * @param userId - The user ID.
   */
  tableIdsOf(userId: string): string[] {
    return this.db
      .all('SELECT table_id FROM members WHERE user_id = ?', userId)
      .map((row) => str(row, 'table_id'));
  }

  /**
   * Lists the user IDs of a table's referees.
   *
   * @param tableId - The table ID.
   */
  refereeIds(tableId: string): string[] {
    return this.db
      .all("SELECT user_id FROM members WHERE table_id = ? AND role = 'referee'", tableId)
      .map((row) => str(row, 'user_id'));
  }

  /**
   * Sends the table's description to every connection of the table, built for each recipient's current role.
   *
   * @param tableId - The table ID.
   */
  broadcastTable(tableId: string): void {
    this.ctx.campaigns?.changed(tableId);
    if (this.row(tableId) === undefined) return;
    if (!this.isRefereed(tableId)) {
      this.ctx.hub.send(tableId, ({ userId }) => ({ type: 'table', table: this.detailFor(tableId, userId) }));
      return;
    }
    if (this.ctx.campaigns) {
      this.ctx.hub.send(tableId, ({ userId }) => ({ type: 'table', table: this.detailFor(tableId, userId) }));
      return;
    }
    const byRole = new Map<Role, TableDetail>();
    this.ctx.hub.send(tableId, ({ role }) => {
      let table = byRole.get(role);
      if (table === undefined) {
        table = this.detail(tableId, role);
        byRole.set(role, table);
      }
      return { type: 'table', table };
    });
  }

  /**
   * Whether bxapi has a table's session but couldn't read it the last time the server asked.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session ID.
   */
  isUnreadable(tableId: string, sessionId: string): boolean {
    return (
      this.db.get(
        'SELECT 1 FROM table_sessions WHERE table_id = ? AND session_id = ? AND unreadable = 1',
        tableId,
        sessionId,
      ) !== undefined
    );
  }

  /**
   * Records whether bxapi can read a table's session.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session ID.
   * @param unreadable - Whether bxapi failed to read it.
   * @returns Whether that changed.
   */
  markUnreadable(tableId: string, sessionId: string, unreadable: boolean): boolean {
    const mark = unreadable ? 1 : 0;
    return (
      this.db.run(
        'UPDATE table_sessions SET unreadable = ? WHERE table_id = ? AND session_id = ? AND unreadable <> ?',
        mark,
        tableId,
        sessionId,
        mark,
      ) > 0
    );
  }

  private gameSummary(row: Row): GameSummary | null {
    const sessionId = strOrNull(row, 'session_id');
    if (sessionId === null) return null;
    const record = json<GameRecord>(row, 'game_json');
    return {
      session_id: sessionId,
      adventure_id: record.adventure_id,
      adventure_name: record.adventure_name,
      mode: record.mode,
      ended: record.ended,
      started_at: record.started_at,
      missing: record.missing === true,
      ...(row.campaign_id ? { unreadable: this.isUnreadable(str(row, 'id'), sessionId) } : {}),
      ...(kindOf(row) === 'no_referee'
        ? {
            result: finishedOf(record)?.result ?? null,
            finished_at: finishedOf(record)?.at ?? null,
            unreadable: this.isUnreadable(str(row, 'id'), sessionId),
          }
        : {}),
    };
  }

  /**
   * The settings that a person's new game with no referee starts with.
   *
   * @param userId - The person, whose default settings count, or `null` for a visitor.
   */
  newGameSettings(userId: string | null): NewTableSettings {
    return withNoReferee(this.newSettings(userId));
  }

  /**
   * The settings that a person's new table starts from: their default settings, or the built-in values without one.
   *
   * @param userId - The person, or `null` for a visitor.
   */
  newSettings(userId: string | null): NewTableSettings {
    return (userId === null ? null : this.ctx.tableDefaults.get(userId)) ?? newTableSettings();
  }

  /**
   * Creates a table with no caller. The creator is its referee, or a player in a game with no referee.
   *
   * @param name - The table's name.
   * @param user - The creator.
   * @param start - The settings the table starts with, such as the creator's default. A game with no referee takes
   *   {@link withNoReferee}'s.
   * @param game - What a game with no referee has besides, or `null` for a refereed table.
   * @returns The table ID.
   */
  create(name: string, user: User, start: NewTableSettings, game: NewGame | null): string {
    const settings = game === null ? start : withNoReferee(start);
    const id = newId('tbl');
    const created = now();
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, caller_user_id,
         auto_resolve, autosave, ruleset_json, ability_score_rerolls, sub_par_restart, refereed, adventure_id,
         ready_made_size)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        name,
        newInviteCode(),
        user.id,
        created,
        settings.party_control,
        settings.auto_resolve ? 1 : 0,
        settings.autosave ? 1 : 0,
        JSON.stringify(settings.ruleset),
        settings.ability_score_rerolls,
        settings.sub_par_restart ? 1 : 0,
        game === null ? 1 : 0,
        game?.adventureId ?? null,
        game?.readyMadeSize ?? null,
      );
      if (game?.fromSave)
        this.db.run(
          'INSERT INTO games_from_saves(source,user_id,request_id,destination) VALUES(?,?,?,?)',
          game.fromSave.source,
          user.id,
          game.fromSave.request,
          id,
        );
      for (const userId of [user.id, ...(game?.others ?? [])]) {
        this.db.run(
          'INSERT INTO members (table_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
          id,
          userId,
          game === null ? 'referee' : 'player',
          created,
        );
      }
    });
    return id;
  }

  /**
   * Removes a member: clears their seats, takes their characters off the roster, stops them being the caller, and
   * ends the rejoin requests that named them or that only they could approve. The caller checks that the table
   * keeps a referee.
   *
   * In a game with no referee, the member's characters stay in the party with no player. When the member started the
   * game, the member who has been in it longest takes the starter's place.
   *
   * @param tableId - The table ID.
   * @param userId - The member's user ID.
   */
  removeMember(tableId: string, userId: string): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM members WHERE table_id = ? AND user_id = ?', tableId, userId);
      if (this.isRefereed(tableId)) {
        this.db.run('DELETE FROM roster WHERE table_id = ? AND owner_user_id = ?', tableId, userId);
      } else {
        this.ctx.places.memberGone(tableId, userId);
        this.passStarterOn(tableId);
      }
      this.db.run('UPDATE seats SET user_id = NULL WHERE table_id = ? AND user_id = ?', tableId, userId);
      clearOwnerFromSaves(this.db, userId, tableId);
      this.db.run(
        'UPDATE tables SET caller_user_id = NULL WHERE id = ? AND caller_user_id = ?',
        tableId,
        userId,
      );
    });
    this.ctx.away.forgetMember(tableId, userId);
    this.ctx.activities.end(tableId, userId);
    // A request to come back as the member, or one only the member could have approved, has nobody to use it.
    this.ctx.rejoin.membersChanged(tableId);
  }

  /**
   * Makes the member who has been in a game longest its starter, when the starter is gone for good. A starter whose place
   * moved to another profile can take it back, so they stay the starter. When that member has someone else's place, the powers
   * go to the person who can take the place back (see {@link HEIR}).
   *
   * @param tableId - The game's table ID.
   */
  passStarterOn(tableId: string): void {
    // `joined_at` has whole seconds, and the row ID keeps the order within one.
    this.db.run(
      `UPDATE tables SET created_by = (SELECT ${HEIR} FROM members m WHERE m.table_id = tables.id
         ORDER BY m.joined_at, m.rowid LIMIT 1)
       WHERE id = ? AND EXISTS (SELECT 1 FROM members WHERE table_id = tables.id)
         AND NOT EXISTS (SELECT 1 FROM members WHERE table_id = tables.id AND user_id = tables.created_by)
         AND NOT EXISTS (SELECT 1 FROM moved_places WHERE table_id = tables.id AND user_id = tables.created_by)`,
      tableId,
    );
  }

  /**
   * What a member's leaving would do to a table.
   *
   * - `delete_table`: the member is the last one, so leaving deletes the table, unless it's a game that someone could still
   *   take their place in back.
   * - `last_referee`: the member is the only referee and others remain, so the member can't leave.
   * - `leave`: the member leaves and the table goes on.
   *
   * @param tableId - The table ID.
   * @param userId - The member's user ID.
   */
  leaveOutcome(tableId: string, userId: string): 'leave' | 'delete_table' | 'last_referee' {
    if (this.members(tableId).length === 1)
      return this.ctx.places.isDisputable(tableId) ? 'leave' : 'delete_table';
    if (this.roleOf(tableId, userId) === 'referee' && this.refereeCount(tableId) === 1) return 'last_referee';
    return 'leave';
  }

  /**
   * Takes a member out of a table, as `POST /api/tables/{table_id}/leave` does. The last member's leaving deletes
   * the table. Otherwise the member's seats become empty, their characters leave the roster, they stop being the
   * caller, the feed says they left, and their connections to the table close with `removed`. Unless it deletes
   * the table, it does all of this before it returns its promise.
   *
   * @param tableId - The table ID.
   * @param userId - The member's user ID.
   * @throws ApiError `last_referee` when the member is the only referee and others remain.
   */
  async leave(tableId: string, userId: string): Promise<void> {
    const outcome = this.leaveOutcome(tableId, userId);
    if (outcome === 'delete_table') {
      // In a game, someone may join or take a place back while the deletion waits for the lock.
      const isGame = !this.isRefereed(tableId);
      const left = () => this.roleOf(tableId, userId) === null;
      await this.ctx.game.deleteTable(tableId, () => isGame && (left() || this.members(tableId).length > 1));
      if (isGame && !left()) await this.leave(tableId, userId);
      return;
    }
    if (outcome === 'last_referee') {
      throw new ApiError('last_referee', "You're the table's only referee.");
    }
    if (this.members(tableId).length === 1) this.ctx.places.returnAll(tableId);
    this.removeMember(tableId, userId);
    this.ctx.feed.system(tableId, userId, 'member_left', { user_id: userId });
    this.ctx.hub.removeUser(tableId, userId, 'left');
    this.broadcastTable(tableId);
    this.ctx.game.broadcastState(tableId);
  }

  /**
   * Counts a table's referees.
   *
   * @param tableId - The table ID.
   */
  refereeCount(tableId: string): number {
    return this.refereeIds(tableId).length;
  }

  /**
   * Checks that the table is in its lobby.
   *
   * @param tableId - The table ID.
   * @throws ApiError `game_active` while a game is in progress.
   */
  requireLobby(tableId: string): void {
    if (this.phase(tableId) !== 'lobby') {
      throw new ApiError(
        'game_active',
        this.words(tableId, 'A game is in progress.', 'The adventure has begun.'),
      );
    }
  }
}

/**
 * Registers the table routes: tables, invites, membership, and the lobby roster.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerTableRoutes(app: FastifyInstance, ctx: Context): void {
  const { tables } = ctx;

  app.get('/api/tables', async (request) => {
    const { id } = ctx.auth.user(request);
    return { items: tables.summaries(id), moved: ctx.places.movedFrom(id) } satisfies CampaignTableList;
  });

  app.post('/api/tables', async (request, reply) => {
    const user = ctx.auth.user(request);
    const body = parseBody(CreateTableRequest, request);
    const noReferee = body.kind === 'no_referee';
    requireHostKey(ctx, request, body.host_key, noReferee ? 'start_game' : 'create_table');
    // Everyone who joins a table sees its referee.
    if (!noReferee) requireName(ctx, user, { act: 'create_table' });
    // The server looks the adventure up before it counts, so that no other request comes between the count and the
    // new table. Nothing waits after it finds a person's own adventure, so the person can't remove it in between.
    const adventure =
      body.kind === 'no_referee'
        ? (ctx.personalAdventures.owned(user.id, body.adventure_id) ??
          (await ctx.adventures.serverAdventure(body.adventure_id)))
        : null;
    const name = body.kind === 'no_referee' ? (adventure?.name ?? '') : body.name;
    const game =
      body.kind === 'no_referee'
        ? { adventureId: body.adventure_id, readyMadeSize: readyMadeSize(adventure?.party ?? null) }
        : null;
    requireRoom(user, noReferee);
    const id = tables.create(name, user, tables.newSettings(user.id), game);
    request.log.info({ table: id, user: user.id }, 'table created');
    return reply.status(201).send(tables.detailFor(id, user.id));
  });

  /** Refuses another table to a person who has created as many as the quota allows. */
  const requireRoom = (user: User, noReferee: boolean): void => {
    // A table counts while its creator is still one of its referees, so every table that counts is one the
    // creator can open and delete. A creator who hands a table to another referee and leaves gets the slot back. A
    // game with no referee counts while its creator is a member.
    const created = num(
      ctx.db.get(
        `SELECT count(*) AS n FROM tables t
           JOIN members m ON m.table_id = t.id AND m.user_id = t.created_by
             AND (m.role = 'referee' OR t.refereed = 0)
          WHERE t.created_by = ?`,
        user.id,
      ) ?? { n: 0 },
      'n',
    );
    if (created >= ctx.config.quotas.tablesPerUser) {
      throw new ApiError(
        'forbidden',
        noReferee
          ? `You can keep ${countOf(ctx.config.quotas.tablesPerUser, 'game')} that you started. Delete one first.`
          : `You can keep ${countOf(ctx.config.quotas.tablesPerUser, 'table')} that you created. Delete one first.`,
      );
    }
  };

  if (ctx.campaigns)
    app.post('/api/tables/:tableId/saves/:saveId/new-game', async (request, reply) => {
      const { tableId, saveId } = request.params as { tableId: string; saveId: string };
      const user = ctx.auth.user(request);
      return ctx.game.locked(tableId, async () => {
        tables.requireMember(tableId, user);
        const body = parseBody(GameFromSave, request);
        if (tables.isRefereed(tableId)) throw changed();
        const old = ctx.db.get(
          'SELECT destination FROM games_from_saves WHERE source=? AND user_id=? AND request_id=?',
          tableId,
          user.id,
          body.request_id,
        );
        if (old) {
          const target = str(old, 'destination');
          tables.requireMember(target, user);
          return tables.detailFor(target, user.id);
        }
        requireIdle(ctx, tableId);
        ctx.game.checkNumber(tableId, body.game_number);
        requireHostKey(ctx, request, body.host_key, 'start_game');
        const save = ctx.game.saves.row(tableId, saveId);
        const adventureId =
          strOrNull(save, 'started_on') ?? strOrNull(tables.row(tableId) ?? {}, 'adventure_id');
        if (!adventureId) throw changed();
        const others = tables
          .people(tableId)
          .map((p) => p.user_id)
          .filter((u) => u !== user.id);
        if (others.length) requireName(ctx, user);
        requireRoom(user, true);
        const id = tables.create(str(save, 'adventure_name'), user, tables.settings(tableId), {
          adventureId,
          readyMadeSize: Number(tables.row(tableId)?.ready_made_size),
          fromSave: { source: tableId, request: body.request_id },
          others,
        });
        try {
          await ctx.game.locked(id, () => ctx.game.saves.fromSave(id, user, save, tableId));
        } catch (e) {
          if (!tables.game(id)) ctx.db.run('DELETE FROM tables WHERE id=?', id);
          throw e;
        }
        return reply.status(201).send(tables.detailFor(id, user.id));
      });
    });
  app.post('/api/tables/:tableId/again', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    const body = parseBody(StartAgainRequest, request);
    // Under the old game's lock, so nobody deletes it, and with it the last use of its adventure, before the new game
    // refers to the adventure. The lock also gives two people who press at once the same new game.
    return ctx.game.forCurrentGame(tableId, async () => {
      tables.requireMember(tableId, user);
      const phase = tables.phase(tableId);
      if (phase === 'playing')
        throw new ApiError(
          'game_active',
          tables.words(tableId, 'A game is in progress.', "The adventure isn't over."),
        );
      if (phase !== 'finished') throw tables.noGame(tableId);
      if (ctx.campaigns) requireIdle(ctx, tableId);
      const next = strOrNull(tables.row(tableId) ?? { next_table_id: null }, 'next_table_id');
      const open = next !== null && tables.phase(next) !== 'finished';
      if (open && tables.roleOf(next, user.id) !== null)
        return reply.status(200).send(tables.detailFor(next, user.id));
      // The person's place moved before someone else started again, so the new game has it in the other browser.
      if (open && ctx.places.claim(next, user.id) !== null) {
        await ctx.places.takeBack(next, user);
        return reply.status(200).send(tables.detailFor(next, user.id));
      }
      requireHostKey(ctx, request, body.host_key, 'start_game');
      const old = tables.row(tableId) ?? {};
      const adventureId = str(old, 'adventure_id');
      // The adventure of a person's own stays while this game refers to it, even one the person removed.
      const adventure =
        ctx.personalAdventures.ofGame(tableId) ?? (await ctx.adventures.serverAdventure(adventureId));
      // Someone may have left during the wait. Nothing waits from here on.
      tables.requireMember(tableId, user);
      // Someone who left the next game, or was removed from it, starts one of their own. The people who play the next
      // game stay out of it, or anyone could put them into one game after another.
      const others = open
        ? []
        : tables
            .people(tableId)
            .map((person) => person.user_id)
            .filter((userId) => userId !== user.id);
      if (others.length > 0) requireName(ctx, user);
      requireRoom(user, true);
      const name = old.campaign_id ? json<GameRecord>(old, 'game_json').adventure_name : str(old, 'name');
      const id = tables.create(name, user, tables.settings(tableId), {
        adventureId,
        readyMadeSize: ctx.campaigns ? readyMadeSize(adventure.party ?? null) : num(old, 'ready_made_size'),
        others,
      });
      if (!open) {
        ctx.db.run('UPDATE tables SET next_table_id = ? WHERE id = ?', id, tableId);
        ctx.places.carryOver(tableId, id);
      }
      request.log.info({ table: id, after: tableId, user: user.id }, 'game started again');
      tables.broadcastTable(tableId);
      return reply.status(201).send(tables.detailFor(id, user.id));
    });
  });

  app.get('/api/tables/:tableId', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    const list = parseQuery(TableQuery, request).campaign === 'adventures';
    const game = tables.game(tableId)?.record;
    const checkSurvivors =
      game?.mode === 'game_over' && (!game.carry_on || game.carry_on.answer.status === 'unknown');
    if (ctx.campaigns && (tables.row(tableId)?.campaign_id || list || checkSurvivors))
      return ctx.game.locked(tableId, async () => {
        tables.requireMember(tableId, user);
        await ctx.campaigns?.load(tableId, list ? user.id : undefined);
        return tables.detailFor(tableId, user.id);
      });
    return tables.detailFor(tableId, user.id);
  });

  app.patch('/api/tables/:tableId', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'change_rules');
    const body = parseBody(UpdateTableRequest, request);
    if (tables.isRefereed(tableId)) {
      if (ctx.campaigns && tables.row(tableId)?.campaign_id && body.settings?.ruleset) {
        checkProtocol(request.headers[PROTOCOL_HEADER]);
        const number = body.game_number;
        if (number === undefined) throw missingGameNumber();
        const settings = body.settings;
        const patch = body.settings.ruleset;
        return ctx.game.locked(tableId, async () => {
          tables.requireReferee(tableId, user);
          const ruleset = await changeRules(ctx, tableId, number, patch);
          return updateTable(tableId, user, { ...body, settings: { ...settings, ruleset } });
        });
      }
      if (body.settings?.auto_resolve !== true) return updateTable(tableId, user, body);
      // This can resolve a round, so it's an order for the game that the referee saw.
      const { game_number: madeFor } = body;
      if (madeFor === undefined) throw missingGameNumber();
      return ctx.game.lockedOrder(tableId, user.id, madeFor, () => {
        ctx.game.checkNumber(tableId, madeFor);
        return updateTable(tableId, user, body);
      });
    }
    if (changesFixedSettings(body)) tables.requireReferee(tableId, user);
    // Under the table's lock, so the rules don't change while the game starts with them.
    return ctx.game.forCurrentGame(tableId, async () => {
      tables.requireMember(tableId, user);
      if (tables.phase(tableId) !== 'lobby')
        throw new ApiError('game_active', 'This game plays by the rules it began with.');
      return updateTable(tableId, user, body);
    });
  });

  /**
   * Applies a change of a table's name and settings, and answers with the table. For a change that turns `auto_resolve` on,
   * the caller holds the table's lock.
   */
  const updateTable = async (tableId: string, user: User, body: UpdateTableRequest): Promise<TableDetail> => {
    const before = tables.settings(tableId);
    if (body.name !== undefined) ctx.db.run('UPDATE tables SET name = ? WHERE id = ?', body.name, tableId);
    const settings = body.settings ?? {};
    if (settings.caller_user_id !== undefined && settings.caller_user_id !== null) {
      if (tables.roleOf(tableId, settings.caller_user_id) === null) {
        throw new ApiError('validation_error', 'The caller must be a member of this table.', {
          errors: [{ path: ['settings', 'caller_user_id'], message: 'Caller must be a table member.' }],
        });
      }
    }
    if (settings.party_control !== undefined) {
      ctx.db.run('UPDATE tables SET party_control = ? WHERE id = ?', settings.party_control, tableId);
    }
    if (settings.caller_user_id !== undefined) {
      ctx.db.run('UPDATE tables SET caller_user_id = ? WHERE id = ?', settings.caller_user_id, tableId);
    }
    if (settings.auto_resolve !== undefined) {
      ctx.db.run('UPDATE tables SET auto_resolve = ? WHERE id = ?', settings.auto_resolve ? 1 : 0, tableId);
    }
    if (settings.autosave !== undefined) {
      ctx.db.run('UPDATE tables SET autosave = ? WHERE id = ?', settings.autosave ? 1 : 0, tableId);
    }
    // The table's ruleset applies to the next ability roll and the next game. A roll keeps the rules it was made
    // under, and a game keeps the ruleset it started with.
    if (settings.ruleset !== undefined) {
      const ruleset = { ...before.ruleset, ...settings.ruleset };
      ctx.db.run('UPDATE tables SET ruleset_json = ? WHERE id = ?', JSON.stringify(ruleset), tableId);
    }
    if (settings.ability_score_rerolls !== undefined) {
      ctx.db.run(
        'UPDATE tables SET ability_score_rerolls = ? WHERE id = ?',
        settings.ability_score_rerolls,
        tableId,
      );
    }
    if (settings.sub_par_restart !== undefined) {
      ctx.db.run(
        'UPDATE tables SET sub_par_restart = ? WHERE id = ?',
        settings.sub_par_restart ? 1 : 0,
        tableId,
      );
    }
    const after = tables.settings(tableId);
    if (after.caller_user_id !== before.caller_user_id) {
      ctx.feed.system(tableId, user.id, 'caller_changed', { user_id: after.caller_user_id });
    }
    tables.broadcastTable(tableId);
    if (after.caller_user_id !== before.caller_user_id || after.party_control !== before.party_control) {
      ctx.game.broadcastState(tableId);
    }
    if (after.auto_resolve && !before.auto_resolve) await ctx.game.battle.resolveIfReadyLocked(tableId, user);
    return tables.detailFor(tableId, user.id);
  };

  app.delete('/api/tables/:tableId', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'delete');
    await ctx.game.deleteTable(tableId);
    request.log.info({ table: tableId, user: user.id }, 'table deleted');
    return reply.status(204).send();
  });

  app.post('/api/tables/:tableId/invite-code', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'replace_invite');
    requireName(ctx, user);
    ctx.db.run('UPDATE tables SET invite_code = ? WHERE id = ?', newInviteCode(), tableId);
    tables.broadcastTable(tableId);
    return tables.detailFor(tableId, user.id);
  });

  app.post('/api/join', async (request) => {
    const user = ctx.auth.user(request);
    const retry = ctx.limits.join.take(addressKey(request.clientIp));
    if (retry > 0) throw tooFast('Too many tries at an invite link.', retry);
    const body = parseBody(JoinTableRequest, request);
    const row = ctx.db.get(
      'SELECT id FROM tables WHERE invite_code = ?',
      normalizeInviteCode(body.invite_code),
    );
    if (row === undefined)
      throw new ApiError(
        'invite_invalid',
        "That invite link doesn't work. Ask whoever invited you for a new one.",
      );
    const tableId = str(row, 'id');
    // A person has one place in a game, and the one that moved to another browser is theirs.
    if (ctx.places.claim(tableId, user.id) !== null) await ctx.places.takeBack(tableId, user);
    if (tables.roleOf(tableId, user.id) === null) {
      requireName(ctx, user, tables.isRefereed(tableId) ? {} : { no_referee: true });
      ctx.db.run(
        "INSERT INTO members (table_id, user_id, role, joined_at) VALUES (?, ?, 'player', ?)",
        tableId,
        user.id,
        now(),
      );
      ctx.feed.system(tableId, user.id, 'member_joined', { user_id: user.id });
      tables.broadcastTable(tableId);
    }
    return tables.detailFor(tableId, user.id);
  });

  app.post('/api/tables/:tableId/leave', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    await tables.leave(tableId, user.id);
    return reply.status(204).send();
  });

  app.patch('/api/tables/:tableId/members/:userId', async (request) => {
    const { tableId, userId } = MemberParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireReferee(tableId, user);
    const body = parseBody(UpdateMemberRequest, request);
    const current = tables.roleOf(tableId, userId);
    if (current === null) notFound('member', userId);
    if (current === 'referee' && body.role === 'player' && tables.refereeCount(tableId) === 1) {
      throw new ApiError('last_referee', 'Every table needs a referee.');
    }
    if (current !== body.role) {
      ctx.db.run(
        'UPDATE members SET role = ? WHERE table_id = ? AND user_id = ?',
        body.role,
        tableId,
        userId,
      );
      ctx.feed.system(tableId, user.id, 'role_changed', { user_id: userId, role: body.role });
      // A demoted referee can't approve, so a request only they could approve ends.
      ctx.rejoin.membersChanged(tableId);
      tables.broadcastTable(tableId);
      // The member's projection changes with the role, so they get a new snapshot.
      ctx.game.resyncUser(tableId, userId);
    }
    return tables.detailFor(tableId, user.id);
  });

  app.delete('/api/tables/:tableId/members/:userId', async (request) => {
    const { tableId, userId } = MemberParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'remove_person');
    if (userId === user.id) {
      if (!tables.isRefereed(tableId))
        throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
      throw new ApiError('forbidden', 'Use Leave table to leave the table yourself.');
    }
    if (tables.roleOf(tableId, userId) === null) notFound('member', userId);
    tables.removeMember(tableId, userId);
    // The removed member saw the invite code, so a new one keeps them from joining again with it.
    ctx.db.run('UPDATE tables SET invite_code = ? WHERE id = ?', newInviteCode(), tableId);
    ctx.feed.system(tableId, user.id, 'member_removed', { user_id: userId });
    ctx.hub.removeUser(tableId, userId, 'kicked');
    tables.broadcastTable(tableId);
    ctx.game.broadcastState(tableId);
    return tables.detailFor(tableId, user.id);
  });

  /**
   * Runs work on a table's roster. While a game runs, the work takes the table's lock, because the game service
   * reads a roster entry, calls bxapi, and then writes the seat, and a change to the roster between those steps
   * would leave the roster and the party disagreeing. In a game with no referee it always takes the lock, because any
   * member may start the game while another changes the roster.
   */
  const rosterWork = async <T>(tableId: string, user: User, work: () => T | Promise<T>): Promise<T> => {
    const refereed = tables.isRefereed(tableId);
    if (refereed && tables.phase(tableId) === 'lobby') return work();
    return ctx.game.forCurrentGame(tableId, async () => {
      // The person may have left the game while the request waited.
      if (!refereed) tables.requireMember(tableId, user);
      if (tables.phase(tableId) === 'between') tables.requireLobby(tableId);
      return work();
    });
  };

  /** Takes one roster offer from a user's budget, which keeps an offer and a withdrawal from filling the feed. */
  const takeOffer = (userId: string): void => {
    const retry = ctx.limits.rosterOffers.take(userId);
    if (retry > 0) throw tooFast("You're offering and withdrawing characters too quickly.", retry);
  };

  app.post('/api/tables/:tableId/roster', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    const body = parseBody(AddRosterEntryRequest, request);
    return rosterWork(tableId, user, () => {
      // With no referee to add them, a stored character never joins a game in progress.
      if (!tables.isRefereed(tableId)) tables.requireLobby(tableId);
      const character = ctx.characters.owned(body.character_id, user.id, tableId);
      if (character === null) notFound('character', body.character_id);
      const existing = tables.roster(tableId).find((entry) => entry.character_id === body.character_id);
      if (existing !== undefined)
        throw new ApiError(
          'duplicate_character',
          existing.away_member_id == null
            ? 'That character is already in the party.'
            : waitsInTown(existing.name),
        );
      // The entry of a player who left the table went with them, and their character still waits.
      const running = tables.game(tableId);
      const name = str(character, 'name');
      if (
        running !== null &&
        whereabouts(ctx.db, tableId, running.sessionId, { id: body.character_id, name }) === 'waiting'
      )
        throw new ApiError('duplicate_character', waitsInTown(name));
      tables.checkRosterRoom(tableId);
      if (tables.game(tableId) !== null) takeOffer(user.id);
      tables.addRosterEntry(tableId, body.character_id, user.id);
      // During a game, the character waits on the roster for a referee to add it, and the feed says it was offered.
      if (tables.game(tableId) !== null) {
        ctx.feed.system(tableId, user.id, 'character_offered', {
          name: str(character, 'name'),
          class_id: str(character, 'class_id'),
          level: num(character, 'level'),
        });
      }
      tables.broadcastTable(tableId);
      return tables.detailFor(tableId, user.id);
    });
  });

  app.delete('/api/tables/:tableId/roster/:entryId', async (request) => {
    const { tableId, entryId } = RosterParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = tables.requireMember(tableId, user);
    return rosterWork(tableId, user, async () => {
      const entry = ctx.db.get('SELECT * FROM roster WHERE table_id = ? AND id = ?', tableId, entryId);
      if (entry === undefined) notFound('roster entry', entryId);
      const listed = tables.roster(tableId).find((candidate) => candidate.id === entryId);
      const ownerId = str(entry, 'owner_user_id');
      const playerId = tables.isRefereed(tableId)
        ? ownerId
        : tables.playerOf(tableId, ownerId, listed?.member_id ?? listed?.away_member_id ?? null);
      // In a game with no referee, anyone removes a character that nobody plays.
      if (role !== 'referee' && playerId !== user.id && playerId !== null) {
        if (!tables.isRefereed(tableId)) throw onlyPlayerRemoves(ctx, playerId, listed?.name ?? '');
        throw new ApiError(
          'forbidden',
          "Only that character's owner or a referee can remove them from the roster.",
        );
      }
      if (listed?.away_member_id != null) throw new ApiError('game_active', waitsInTown(listed.name));
      // During a game, only a character that waits for the referee leaves the roster. One in the party stays.
      if (listed?.member_id !== null && listed?.member_id !== undefined) {
        if (!tables.isRefereed(tableId)) tables.requireLobby(tableId);
        throw new ApiError(
          'game_active',
          await ctx.game.inPartyRefusal(tableId, user, listed.member_id, listed.name),
        );
      }
      // A character that left the game wasn't offered, so removing it is no offer to withdraw or decline.
      const writesFeed = tables.game(tableId) !== null && listed !== undefined && listed.left_game !== true;
      if (writesFeed) takeOffer(user.id);
      ctx.db.run('DELETE FROM roster WHERE id = ?', entryId);
      // A ready-made character is in nobody's list, so without its entry nothing would lead to it.
      await ctx.characters.discardReadyMade(str(entry, 'character_id'));
      // During a game, the owner withdraws the offer and a referee declines it. The feed says which.
      if (writesFeed) {
        ctx.feed.system(
          tableId,
          user.id,
          str(entry, 'owner_user_id') === user.id ? 'character_withdrawn' : 'character_declined',
          { name: listed.name, class_id: listed.class_id, level: listed.level },
        );
      }
      tables.broadcastTable(tableId);
      return tables.detailFor(tableId, user.id);
    });
  });

  app.put('/api/tables/:tableId/roster', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'order_roster');
    tables.requireLobby(tableId);
    const body = parseBody(ReorderRosterRequest, request);
    return rosterWork(tableId, user, () => {
      tables.requireLobby(tableId);
      const current = tables.roster(tableId).map((entry) => entry.id);
      const same =
        body.entry_ids.length === current.length &&
        new Set(body.entry_ids).size === current.length &&
        body.entry_ids.every((id) => current.includes(id));
      // Someone added or removed a character before this order of the old party arrived.
      if (!same && !tables.isRefereed(tableId)) throw new ApiError('revision_conflict', CHANGED_BEFORE);
      if (!same) {
        throw new ApiError('validation_error', 'List every roster entry exactly once.', {
          errors: [{ path: ['entry_ids'], message: 'must list every roster entry exactly once' }],
        });
      }
      ctx.db.transaction(() => {
        body.entry_ids.forEach((id, position) => {
          ctx.db.run('UPDATE roster SET position = ? WHERE id = ?', position, id);
        });
      });
      tables.broadcastTable(tableId);
      return tables.detailFor(tableId, user.id);
    });
  });

  app.put('/api/tables/:tableId/roster/:entryId/player', async (request) => {
    const { tableId, entryId } = RosterParams.parse(request.params);
    const user = ctx.auth.user(request);
    // At a refereed table a character on the roster belongs to the person who offered it, and nobody else plays it.
    tables.requireMember(tableId, user);
    if (tables.isRefereed(tableId)) notFound('roster entry', entryId);
    const body = parseBody(SetRosterPlayerRequest, request);
    return rosterWork(tableId, user, () => {
      tables.requireLobby(tableId);
      const entry = tables.roster(tableId).find((candidate) => candidate.id === entryId);
      if (entry === undefined) notFound('roster entry', entryId);
      const character = { name: entry.name, playerId: entry.owner_user_id };
      checkMayHandOver(ctx, tableId, user, character, body.user_id);
      ctx.db.run('UPDATE roster SET owner_user_id = ? WHERE id = ?', body.user_id, entryId);
      tables.broadcastTable(tableId);
      return tables.detailFor(tableId, user.id);
    });
  });

  app.put('/api/tables/:tableId/roster/:entryId/name', async (request) => {
    const { tableId, entryId } = RosterParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    if (tables.isRefereed(tableId)) notFound('roster entry', entryId);
    const { name } = parseBody(RenameRosterEntryRequest, request);
    return rosterWork(tableId, user, async () => {
      // The game copies its characters when it starts, so a later change would reach only the stored one.
      tables.requireLobby(tableId);
      const entry = tables.roster(tableId).find((candidate) => candidate.id === entryId);
      if (entry === undefined) notFound('roster entry', entryId);
      const playerId = tables.playerOf(tableId, entry.owner_user_id, null);
      // A stored character is its owner's, whoever plays it here. A character that the game made is nobody's.
      const owner = ctx.db.get(
        'SELECT owner_user_id FROM characters WHERE id = ? AND table_id IS NULL',
        entry.character_id,
      );
      const mayRename = owner === undefined ? playerId : str(owner, 'owner_user_id');
      if (mayRename !== user.id) {
        if (playerId === null) throw new ApiError('forbidden', `${entry.name} has no player.`);
        // Someone who plays a friend's character has no Rename in the menu, and who plays them isn't the reason.
        if (playerId === user.id) throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
        throw playedBy(ctx, playerId, entry.name);
      }
      await ctx.characters.rename(entry.character_id, name, request.id);
      // A character of a person's own can be on the roster of several tables.
      const listing = ctx.db.all(
        'SELECT DISTINCT table_id FROM roster WHERE character_id = ?',
        entry.character_id,
      );
      for (const row of listing) tables.broadcastTable(str(row, 'table_id'));
      return tables.detailFor(tableId, user.id);
    });
  });
}
