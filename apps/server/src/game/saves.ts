import { countedGroups, joinList, nameInSentence } from '@bxvtt/shared/text';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SaveInfo, SessionInfo } from '@bxvtt/shared/bxapi';
import type { DoorMark, GameState, PlayerView, SaveEntry, User } from '@bxvtt/shared/protocol';
import {
  CreateSaveRequest,
  LIMITS,
  OrderQuery,
  partyMovesAbout,
  RenameSaveRequest,
} from '@bxvtt/shared/protocol';
import { BxapiProblem, REFUSED_DOCUMENT, callBxapi, callBxapiWithDocument } from '../bxapi';
import type { CampaignInfo } from '@bxvtt/shared/bxapi';
import { Act, type Consent } from '../campaigns/act';
import { call, changed, membership, requireIdle } from '../campaigns/record';
import { verify, refusal } from '../campaigns/go-on';
import { exists, lost } from '../campaigns/party';
import { resume } from '../campaigns/visits';
import { BUSY } from '../game-words';
import type { Context } from '../context';
import type { Row } from '../db';
import { json, num, str, strOrNull } from '../db';
import { ApiError, notFound, parseBody, parseQuery } from '../errors';
import type { GameRecord } from '../tables';
import { personName } from './authority';
import { dungeonNames } from './labels';
import { type SeatSnapshot, clearLeftGame, copySeats, rosterFollowsSeats, snapshotSeats } from './seats';
import type { GameService, LiveGame, SessionParts } from './service';

/** The path parameters of a save route. */
const SaveParams = z.object({ tableId: z.string(), saveId: z.string() });
/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/** A save that bxapi took, with what the server records beside it, all from the same moment. */
export interface TakenSave {
  info: SaveInfo;
  tableId: string;
  sessionId: string;
  seats: string;
  startHour: number | null;
  startedOn: string | null;
  startedUnread: boolean;
  doorMarks: string | null;
  /** The `seq` of the newest feed entry when bxapi took the save. */
  afterSeq: number;
}

function partyNames(view: PlayerView) {
  const names = new Map([...view.party, ...view.companions].map((member) => [member.id, member.name]));
  return view.marching_order.flatMap((id) => names.get(id) ?? []);
}

/** Converts a `saves` row. */
function toEntry(row: Row): SaveEntry {
  return {
    id: str(row, 'id'),
    session_id: str(row, 'session_id'),
    label: strOrNull(row, 'label'),
    autosave: num(row, 'autosave') === 1,
    mode: str(row, 'mode'),
    clock: json<SaveEntry['clock']>(row, 'clock_json'),
    start_hour: row.start_hour === null || row.start_hour === undefined ? null : num(row, 'start_hour'),
    adventure_name: str(row, 'adventure_name'),
    created_by: strOrNull(row, 'created_by'),
    created_at: str(row, 'created_at'),
  };
}

/** The modes of a battle. */
const BATTLE_MODES: ReadonlySet<string> = new Set(['battle', 'tactical']);

/**
 * Whether a command took the party from town, a dungeon, or the wilderness straight into a battle, as when monsters that
 * surprise the party attack, or some that attack come upon a march, a rest, or the party as it leaves a dungeon. The battle
 * can be over by the end of the command, when the monsters' free round leaves nobody standing, so the command's events
 * count too.
 *
 * @param before - The view before the command.
 * @param after - The view after it.
 * @param events - The command's events.
 */
export function openedBattle(
  before: PlayerView,
  after: PlayerView,
  events: ReadonlyArray<{ event_type: string }> = [],
): boolean {
  return (
    partyMovesAbout(before.mode) &&
    (BATTLE_MODES.has(after.mode) || events.some((event) => event.event_type === 'battle_started'))
  );
}

/**
 * Decides whether a command reached a moment worth an autosave, and labels it: a battle that opens
 * ("Before the battle in …", or "Before the battle" in the wilderness, because no save names a hex), entering a dungeon,
 * reaching another level, meeting monsters ("Met 4 bandits in Crookback Bridge, level 1"), and arriving in a town.
 *
 * The label is true of the moment that the save restores. A save "Before the battle" has the state before the command
 * (see {@link SaveService.captureLocked}), and every other autosave has the state after it. A command that opens a
 * battle gets only the save from before it, wherever else it took the party.
 *
 * @param before - The view before the command.
 * @param after - The view after it, which names each dungeon that the party has entered.
 * @param events - The command's events.
 * @returns The autosave's label, or `null` for no autosave.
 */
export function autosaveLabel(
  before: PlayerView,
  after: PlayerView,
  events: ReadonlyArray<{ event_type: string }> = [],
): string | null {
  const from = before.location;
  const to = after.location;
  const dungeon = dungeonNames(after)[to.dungeon_id ?? ''] ?? 'the dungeon';
  const where =
    to.kind === 'dungeon' ? ` in ${nameInSentence(dungeon)}, level ${to.level_number ?? '?'}` : '';
  let label: string | null = null;
  if (openedBattle(before, after, events)) {
    label = `Before the battle${where}`;
  } else if (from.kind !== 'dungeon' && to.kind === 'dungeon') {
    label = `Entered ${nameInSentence(dungeon)}`;
  } else if (from.kind !== 'town' && to.kind === 'town') {
    label = `Arrived in ${nameInSentence(after.town_name)}`;
  } else if (
    from.kind === 'dungeon' &&
    to.kind === 'dungeon' &&
    (from.dungeon_id !== to.dungeon_id || from.level_number !== to.level_number)
  ) {
    label = `${dungeon}, level ${to.level_number ?? '?'}`;
  } else if (partyMovesAbout(before.mode) && after.mode === 'encounter') {
    // An encounter isn't a battle yet: the party may talk, wait, or slip away.
    const groups = (after.encounter?.groups ?? []).filter((group) => group.count > 0);
    const met = joinList(
      countedGroups(
        groups.map((group) => ({
          label: group.label,
          labelPlural: group.label_plural,
          count: group.count,
        })),
      ),
    );
    label = `Met ${met === '' ? 'monsters' : met}${where}`;
  }
  return label === null ? null : `Autosave: ${label}`.slice(0, LIMITS.saveLabel);
}

/**
 * A save's name for people: its label without the server's `Autosave:` prefix.
 *
 * @param save - The save.
 * @returns The name, or `null` for a save that nobody named.
 */
export function saveTitle(save: { label: string | null; autosave: boolean }): string | null {
  return (save.autosave ? save.label?.replace(/^Autosave:\s*/, '') : save.label) || null;
}

/**
 * The table's saves. Any member can save. A referee restores a save, or the people in a game with no referee do
 * (see `RestoreQuestions`), which creates a new bxapi session and moves the table to it. The server applies
 * {@link LIMITS.autosaves} separately to each open visit.
 */
export class SaveService {
  /**
   * @param ctx - The server's services.
   * @param game - The game service.
   */
  constructor(
    private readonly ctx: Context,
    private readonly game: GameService,
  ) {}

  /**
   * Lists a table's saves, newest first.
   *
   * @param tableId - The table ID.
   */
  list(tableId: string): SaveEntry[] {
    return this.ctx.db.all('SELECT * FROM saves WHERE table_id = ? ORDER BY seq DESC', tableId).map((row) => {
      const entry = toEntry(row);
      if (this.ctx.campaigns) {
        const t = this.ctx.tables.row(tableId);
        const link = this.link(row);
        entry.current = t?.campaign_id
          ? !!t.run && row.campaign_id === t.campaign_id && row.run === t.run
          : !!this.ctx.tables.game(tableId)?.record.sessions?.includes(entry.session_id);
        entry.restore = t?.campaign_id && !entry.current ? 'new_game' : link;
        entry.lobby_return = row.lobby_return === 1;
        const setAside = link === 'visit' && row.campaign_id !== t?.campaign_id;
        if (setAside && row.seats_json) {
          const snapshot = json<SeatSnapshot>(row, 'seats_json');
          entry.party =
            snapshot.party ?? snapshot.seats.filter((seat) => !seat.waits).map((seat) => seat.name);
        }
        entry.last_for_visit =
          setAside &&
          !this.ctx.db.get(
            'SELECT 1 FROM saves WHERE campaign_id=? AND run=? AND id<>?',
            row.campaign_id ?? null,
            row.run ?? null,
            entry.id,
          );
      }
      // A save from before the server recorded start hours takes the start hour of the game it belongs to.
      if (entry.start_hour !== null) return entry;
      return { ...entry, start_hour: this.game.startHourFor(tableId, entry.session_id) };
    });
  }

  /**
   * Saves the table's game. The caller holds the table's lock.
   *
   * @param live - The game.
   * @param userId - Who saved, or `null` for an autosave.
   * @param label - The label.
   * @param autosave - Whether the server saved by itself.
   * @param keepSaveId - An older autosave that this one doesn't push out, such as the one being restored.
   */
  async createLocked(
    live: LiveGame,
    userId: string | null,
    label: string | null,
    autosave: boolean,
    keepSaveId: string | null = null,
  ): Promise<SaveEntry> {
    if (!autosave) {
      const count = num(
        this.ctx.db.get(
          'SELECT count(*) AS n FROM saves s WHERE table_id = ? AND autosave = 0 AND lobby_return=0 AND NOT EXISTS(SELECT 1 FROM tables t WHERE t.id=s.table_id AND t.campaign_id IS NOT NULL AND (s.campaign_id IS NOT t.campaign_id OR s.run IS NOT t.run))',
          live.tableId,
        ) ?? {
          n: 0,
        },
        'n',
      );
      const most = this.ctx.config.quotas.savesPerTable;
      if (count >= most) {
        throw new ApiError(
          'forbidden',
          this.ctx.tables.words(
            live.tableId,
            `This table can keep ${most} saves besides autosaves. Delete one first.`,
            `This game can keep ${most} saves besides autosaves. Delete one first.`,
          ),
        );
      }
    }
    return this.storeLocked(await this.takeLocked(live, label), userId, autosave, keepSaveId);
  }

  /**
   * Has bxapi save the game as it is, and notes what the server records with a save. The table doesn't have the save
   * until {@link SaveService.storeLocked}.
   */
  private async takeLocked(live: LiveGame, label: string | null): Promise<TakenSave> {
    const info = await callBxapi(() =>
      this.ctx.bxapi.post<SaveInfo>(
        `/v1/sessions/${encodeURIComponent(live.sessionId)}/saves`,
        label === null ? {} : { label },
      ),
    );
    return this.describe(live, info);
  }
  private describe(live: LiveGame, info: SaveInfo): TakenSave {
    // A restore needs the adventure the game started on, to show its stocking and no other, and whether it started
    // unread, to start the referees' lens off again.
    const current = this.ctx.tables.game(live.tableId);
    const record = current?.sessionId === live.sessionId ? current.record : null;
    return {
      info,
      tableId: live.tableId,
      sessionId: live.sessionId,
      seats: snapshotSeats(
        this.ctx.db,
        live.tableId,
        live.sessionId,
        info.campaign ? partyNames(live.view) : undefined,
      ),
      startHour: live.view.start_hour ?? null,
      startedOn: record?.started_on ?? null,
      startedUnread: record?.started_unread === true,
      doorMarks: record?.door_marks === undefined ? null : JSON.stringify(record.door_marks),
      afterSeq: this.ctx.feed.newest(live.tableId),
    };
  }

  /** Puts a save that bxapi took on the table's list, tells the feed, and prunes the older autosaves. */
  private async storeLocked(
    taken: TakenSave,
    userId: string | null,
    autosave: boolean,
    keepSaveId: string | null = null,
  ): Promise<SaveEntry> {
    this.insert(taken, userId, autosave);
    const { info, tableId } = taken;
    this.ctx.campaigns?.changed(tableId);
    if (autosave) await this.pruneAutosaves(tableId, keepSaveId);
    return toEntry(this.row(tableId, info.id));
  }
  private insert(taken: TakenSave, userId: string | null, autosave: boolean, notices?: Array<() => void>) {
    const { info, tableId } = taken;
    const seq = num(this.ctx.db.get('SELECT coalesce(max(seq), 0) + 1 AS s FROM saves') ?? { s: 1 }, 's');
    this.ctx.db.run(
      `INSERT INTO saves (id, table_id, session_id, label, autosave, mode, clock_json, adventure_name, created_by,
       created_at, seq, seats_json, start_hour, started_on, started_unread, door_marks_json, campaign_id, run)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      info.id,
      tableId,
      taken.sessionId,
      info.label,
      autosave ? 1 : 0,
      info.mode,
      JSON.stringify(info.clock),
      info.adventure_name,
      userId,
      info.created_at,
      seq,
      taken.seats,
      taken.startHour,
      taken.startedOn,
      taken.startedUnread ? 1 : 0,
      taken.doorMarks,
      info.campaign?.id ?? null,
      info.campaign?.run ?? null,
    );
    if (this.ctx.campaigns)
      this.ctx.db.run(
        'UPDATE saves SET apart_from=(SELECT apart_from FROM tables WHERE id=?) WHERE id=?',
        tableId,
        info.id,
      );
    this.ctx.feed.append(
      tableId,
      {
        userId,
        visibility: 'everyone',
        body: {
          kind: 'system',
          code: 'save_created',
          params: {
            save_id: info.id,
            label: info.label,
            autosave,
            after_seq: taken.afterSeq,
          },
        },
      },
      notices,
    );
  }

  /**
   * Saves the moment before a command that could open a battle, when the table's `autosave` setting is on. Nothing says
   * beforehand that monsters will surprise the party, so the server saves before every command while the party is in a
   * dungeon or the wilderness, where a march or a rest can meet them, and before it enters a dungeon. {@link SaveService.autosaveAfterLocked} keeps the save when a battle opened, and the caller
   * always calls {@link SaveService.releaseLocked} afterwards. The caller holds the table's lock.
   *
   * It costs two calls to bxapi for each such command: the save, and its deletion.
   *
   * @param live - The game before the command.
   * @param commandType - The command.
   * @returns The save, or `null` when none was needed or bxapi couldn't take it, which doesn't fail the command.
   */
  async captureLocked(live: LiveGame, commandType: string): Promise<TakenSave | null> {
    if (live.mode !== 'exploring' && live.mode !== 'traveling' && commandType !== 'enter_dungeon')
      return null;
    if (!this.ctx.tables.settings(live.tableId).autosave) return null;
    try {
      const taken = await this.takeLocked(live, null);
      this.ctx.janitor.hold('save', taken.info.id);
      return taken;
    } catch (error) {
      this.ctx.log.warn({ err: error, table: live.tableId }, 'could not save before a command');
      return null;
    }
  }

  /**
   * Deletes a save from {@link SaveService.captureLocked} that the table didn't keep.
   *
   * @param taken - The save, or `null` for none.
   */
  async releaseLocked(taken: TakenSave | null): Promise<void> {
    if (taken !== null) await this.ctx.janitor.release('save', taken.info.id);
  }

  /**
   * Saves automatically when the table's `autosave` setting is on and a command reached a meaningful moment. When a
   * battle opened, the autosave is the one from before the command. A failed autosave is logged and doesn't fail the
   * command. The caller holds the table's lock.
   *
   * @param live - The game after the command.
   * @param before - The player view before the command.
   * @param events - The command's events.
   * @param taken - The save from before the command, if there is one.
   */
  async autosaveAfterLocked(
    live: LiveGame,
    before: PlayerView,
    events: ReadonlyArray<{ event_type: string }>,
    taken: TakenSave | null,
  ): Promise<void> {
    if (!this.ctx.tables.settings(live.tableId).autosave) return;
    const label = autosaveLabel(before, live.view, events);
    if (label === null) return;
    try {
      if (!openedBattle(before, live.view, events)) {
        await this.createLocked(live, null, label, true);
      } else if (taken !== null) {
        const info = await callBxapi(() =>
          this.ctx.bxapi.request<SaveInfo>('PATCH', `/v1/saves/${encodeURIComponent(taken.info.id)}`, {
            body: { label },
          }),
        );
        await this.storeLocked({ ...taken, info }, null, true);
      }
    } catch (error) {
      this.ctx.log.warn({ err: error, table: live.tableId }, 'autosave failed');
    }
  }

  private async pruneAutosaves(tableId: string, keepSaveId: string | null): Promise<void> {
    // The people are deciding about this one.
    const askedFor = this.game.restores.savedFor(tableId);
    // An autosave can be the only way back to a visit while another party plays at the table.
    const old = this.ctx.db.all(
      `SELECT s.id FROM saves s JOIN tables t ON t.id=s.table_id
       WHERE s.table_id=? AND s.autosave=1 AND (
         (s.campaign_id, s.run) = (t.campaign_id, t.run)
         OR (t.campaign_id IS NULL AND NOT EXISTS (
           SELECT 1 FROM campaign_visits v
           WHERE v.campaign_id=s.campaign_id AND v.run=s.run AND v.outcome IS NULL
         ))
       ) ORDER BY s.seq DESC LIMIT -1 OFFSET ?`,
      tableId,
      LIMITS.autosaves,
    );
    for (const row of old) {
      const id = str(row, 'id');
      if (id === keepSaveId || id === askedFor) continue;
      try {
        await this.ctx.bxapi.request('DELETE', `/v1/saves/${encodeURIComponent(id)}`);
      } catch (error) {
        if (!(error instanceof BxapiProblem && error.code === 'not_found')) {
          this.ctx.log.warn({ err: error, save: id }, 'could not delete an old autosave');
          continue;
        }
      }
      await this.forget(tableId, id);
    }
  }

  /**
   * Forgets a save that bxapi deleted, and the ready-made characters that only this save kept.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   */
  async forget(tableId: string, saveId: string): Promise<void> {
    const row = this.ctx.db.get(
      'SELECT seats_json FROM saves WHERE id = ? AND table_id = ?',
      saveId,
      tableId,
    );
    this.ctx.db.run('DELETE FROM saves WHERE id = ?', saveId);
    if (row !== undefined) await this.ctx.characters.discardUnsaved(tableId, strOrNull(row, 'seats_json'));
  }

  /**
   * Reads one of a table's saves.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   * @throws ApiError `not_found` for a save of another table.
   */
  row(tableId: string, saveId: string): Row {
    const row = this.ctx.db.get('SELECT * FROM saves WHERE id = ? AND table_id = ?', saveId, tableId);
    if (row === undefined) notFound('save', saveId);
    return row;
  }

  /**
   * Describes one of a table's saves.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   * @throws ApiError `not_found` for a save of another table.
   */
  entry(tableId: string, saveId: string): SaveEntry {
    const entry = toEntry(this.row(tableId, saveId));
    return { ...entry, start_hour: entry.start_hour ?? this.game.startHourFor(tableId, entry.session_id) };
  }

  /**
   * Checks that a user may change a save: its creator or a referee. In a game with no referee, any member may once the
   * creator has left, and any member may change an autosave, which nobody made. Nobody changes a save from before its
   * creator's place moved to another profile, until the creator answers.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   * @param user - The user.
   */
  checkOwner(tableId: string, saveId: string, user: User): Row {
    const role = this.ctx.tables.requireMember(tableId, user);
    const row = this.row(tableId, saveId);
    const maker = strOrNull(row, 'created_by');
    const { tables, places } = this.ctx;
    const keeper = maker === null ? null : places.keeperOf(tableId, maker, str(row, 'created_at'));
    if (role === 'referee' || (maker === user.id && keeper === null)) return row;
    if (
      !tables.isRefereed(tableId) &&
      keeper === null &&
      (maker === null || tables.roleOf(tableId, maker) === null)
    )
      return row;
    const name = maker === null ? null : personName(this.ctx, keeper ?? maker);
    throw new ApiError(
      'forbidden',
      tables.words(
        tableId,
        'Only the member who made this save or a referee can rename or delete it.',
        name === null ? 'Someone else made this save.' : `Only ${name} can rename or delete this save.`,
      ),
    );
  }

  /**
   * Restores a save into a new bxapi session and moves the table to it. Seats come back as the save recorded them, by
   * member ID.
   *
   * @param tableId - The table ID.
   * @param user - The person who restores it. The answer is the game state for their role.
   * @param saveId - The save ID.
   * @param madeFor - The number of the game, or of the lobby, that the person chose the save in.
   * @throws ApiError `revision_conflict` when the table has moved on since.
   */
  async restore(tableId: string, user: User, saveId: string, madeFor: number): Promise<GameState> {
    return this.game.lockedOrder(tableId, user.id, madeFor, () => {
      this.game.checkNumber(tableId, madeFor);
      return this.restoreLocked(tableId, user, saveId);
    });
  }

  /**
   * Restores a save, as {@link SaveService.restore} does. The caller holds the table's lock.
   *
   * In a game with no referee, the server first saves the current moment as an autosave, so the people can undo the
   * restore, and restores nothing when that fails. The roster then follows the seats of the restored game.
   *
   * @param tableId - The table ID.
   * @param user - The person who restores it.
   * @param saveId - The save ID.
   * @param signInId - The sign-in of the browser that asked. It gets no notice of the restore when the person plays alone.
   * @throws ApiError `restore_not_saved` when the server couldn't save the current moment.
   */
  private link(save: Row) {
    const id = save.campaign_id ?? save.apart_from;
    if (typeof id !== 'string') return 'game';
    const row = this.ctx.db.get('SELECT state,lost FROM campaigns WHERE id=?', id);
    if (row?.state === 'deleting') return 'busy';
    if (!row || row.lost) return 'game';
    return save.campaign_id &&
      this.ctx.db.get(
        'SELECT 1 FROM campaign_visits WHERE campaign_id=? AND run=? AND outcome IS NULL',
        id,
        save.run ?? null,
      )
      ? 'visit'
      : 'apart';
  }
  checkVisit(table: string, id: string) {
    if (!this.ctx.campaigns) return;
    requireIdle(this.ctx, table);
    const save = this.row(table, id);
    const row = this.ctx.tables.row(table);
    if (row?.campaign_id && (!row.run || row.campaign_id !== save.campaign_id || row.run !== save.run))
      throw changed();
    if (this.link(save) === 'busy') throw new ApiError('campaign_busy', BUSY.campaign);
  }
  private consent(table: string, user: User) {
    const membershipId = membership(this.ctx, table, user.id);
    if (!membershipId) throw changed();
    return {
      user: user.id,
      membershipId,
      authority: this.ctx.tables.isRefereed(table)
        ? { kind: 'referee' as const }
        : { kind: 'member' as const },
    };
  }
  async returnToLobby(table: string, user: User) {
    const ctx = this.ctx;
    ctx.tables.requireReferee(table, user);
    const live = await ctx.game.require(table);
    const save = call('save', '/v1/sessions/' + live.sessionId + '/saves', {
      label: 'Before returning to the lobby',
    });
    const act = Act.start(ctx, table, this.consent(table, user), 'return', {}, [save]);
    try {
      const info = await act.run<SaveInfo>(save);
      act.made.save = info.id;
      act.write(2, save, { id: info.id });
      ctx.db.transaction(() => {
        act.guard();
        if (
          !info.campaign ||
          info.campaign.id !== act.campaign ||
          info.campaign.run !== ctx.tables.row(table)?.run
        )
          throw changed();
        this.insert(this.describe(live, info), null, false, act.notices);
        ctx.db.run('UPDATE saves SET lobby_return=1 WHERE id=?', info.id);
        ctx.db.run('UPDATE tables SET campaign_id=NULL,run=NULL WHERE id=?', table);
        ctx.tables.setGame(table, null);
        ctx.db.run('DELETE FROM declarations WHERE table_id=?', table);
        ctx.db.run('DELETE FROM tactical_declarations WHERE table_id=?', table);
        clearLeftGame(ctx.db, table);
        ctx.feed.append(
          table,
          {
            userId: user.id,
            visibility: 'everyone',
            body: { kind: 'system', code: 'game_ended', params: { session_id: live.sessionId, visit: true } },
          },
          act.notices,
        );
        ctx.db.run("UPDATE acts SET made_json='{}' WHERE id=?", act.id);
        act.end();
      });
      act.announce();
    } catch (e) {
      if (ctx.db.get("SELECT 1 FROM acts WHERE id=? AND status='pending'", act.id))
        ctx.db.transaction(() => act.end('refused'));
      throw refusal(e, '');
    }
  }
  private async restoreVisit(
    table: string,
    user: User,
    save: Row,
    signInId: string | null,
    source?: string,
    authority?: Consent['authority'],
  ) {
    const ctx = this.ctx;
    const saveId = str(save, 'id');
    const row = ctx.tables.row(table);
    const previous = ctx.tables.game(table);
    const referee = ctx.tables.isRefereed(table);
    const live =
      !referee && !source && ctx.tables.phase(table) !== 'finished'
        ? await ctx.game.current(table).catch((e: unknown) => {
            if (e instanceof ApiError && ['game_missing', 'game_unreadable'].includes(e.code)) return null;
            throw e;
          })
        : null;
    const restore = call('restore', '/v1/saves/' + saveId + '/restore', {});
    const moment = live
      ? call('save', '/v1/sessions/' + live.sessionId + '/saves', { label: 'Autosave: Before a restore' })
      : null;
    const act = Act.start(
      ctx,
      table,
      { ...this.consent(table, user), ...(authority ? { authority } : {}) },
      source ? 'new_game' : 'restore',
      { save: saveId, source },
      moment ? [restore, moment] : [restore],
    );
    let gone: string[] = [];
    try {
      const session = await act.run<SessionInfo>(restore);
      act.made.copy = session.id;
      act.write(2, restore, { id: session.id });
      const parts = await verify(ctx.game.readParts(session.id));
      const link = parts.info.campaign;
      if (row?.campaign_id && (!link || link.id !== row.campaign_id || link.run !== row.run))
        throw new ApiError('campaign_busy', BUSY.campaign);
      let campaign: string | null = null;
      let apartFrom: string | null = null;
      if (!row?.campaign_id) {
        const id = link?.id ?? strOrNull(save, 'apart_from');
        if (id && exists(ctx, id)) {
          try {
            const info = await ctx.bxapi.get<CampaignInfo>('/v1/campaigns/' + id);
            if (!source && link && info.open_run?.number === link.run) campaign = id;
            else apartFrom = id;
          } catch (e) {
            if (e instanceof BxapiProblem && e.status === 404) lost(ctx, id);
            else throw new ApiError('campaign_busy', BUSY.campaign);
          }
        }
      }
      let taken: TakenSave | undefined;
      if (moment && live) {
        const info = await act.run<SaveInfo>(moment);
        act.made.save = info.id;
        act.write(4, moment, { id: info.id });
        taken = this.describe(live, info);
      }
      const started = strOrNull(save, 'started_on');
      const prev = previous?.record ?? this.lastRecordFor(table);
      const continued = prev?.sessions?.includes(str(save, 'session_id')) ? prev : null;
      const record = {
        adventure_id: started ?? continued?.adventure_id ?? null,
        adventure_name: session.adventure_name,
        ...(continued ? { sessions: [...(continued.sessions ?? []), session.id] } : {}),
        ...(started ? { started_on: started } : {}),
        ...(save.started_unread ? { started_unread: true } : {}),
        ...(!referee && save.door_marks_json
          ? { door_marks: json<DoorMark[]>(save, 'door_marks_json') }
          : {}),
      };
      const commit = () => {
        act.guard();
        if (taken) this.insert(taken, null, true, act.notices);
        let seatsJson = strOrNull(save, 'seats_json');
        if (source) {
          const old = seatsJson ? json<SeatSnapshot>(save, 'seats_json') : null;
          seatsJson = JSON.stringify({
            seats: old?.seats.map((s) => ({ ...s, character_id: null })) ?? [],
            left: [],
          });
        }
        const records = copySeats(
          ctx.db,
          table,
          { sessionId: str(save, 'session_id'), seatsJson },
          session.id,
          parts.view,
          true,
        );
        if (!referee && !source) gone = rosterFollowsSeats(ctx.db, table, records, true);
        if (!row?.campaign_id)
          ctx.db.run(
            'UPDATE tables SET campaign_id=?,run=?,apart_from=? WHERE id=?',
            campaign,
            campaign ? (link?.run ?? null) : null,
            apartFrom && exists(ctx, apartFrom) ? apartFrom : null,
            table,
          );
        ctx.feed.append(
          table,
          {
            userId: user.id,
            visibility: 'everyone',
            body: {
              kind: 'system',
              code: 'save_restored',
              params: {
                save_id: saveId,
                label: strOrNull(save, 'label'),
                session_id: session.id,
                ...(campaign ? { visit: true } : {}),
              },
            },
          },
          act.notices,
        );
        ctx.db.run("UPDATE acts SET made_json='{}' WHERE id=?", act.id);
        act.end();
      };
      const after = async () => {
        act.announce();
        if (session.mode === 'returning') {
          delete act.made.copy;
          delete act.made.save;
          await resume(act, session);
          return ctx.game.readParts(session.id).catch(() => parts);
        }
        return parts;
      };
      const game = await this.game.moveToRestoredLocked(
        table,
        session,
        source ? null : saveId,
        user,
        record,
        parts,
        signInId,
        commit,
        after,
      );
      if (taken) await this.pruneAutosaves(table, saveId);
      for (const id of gone) await ctx.characters.discardReadyMade(id);
      return this.game.project(game, ctx.tables.roleOf(table, user.id) ?? 'player');
    } catch (e) {
      if (ctx.db.get("SELECT 1 FROM acts WHERE id=? AND status='pending'", act.id))
        ctx.db.transaction(() => act.end('refused'));
      throw refusal(e, '');
    } finally {
      void ctx.campaigns?.cleanup.sweep();
    }
  }
  async fromSave(table: string, user: User, save: Row, source: string) {
    return this.restoreVisit(table, user, save, null, source);
  }
  async restoreLocked(
    tableId: string,
    user: User,
    saveId: string,
    signInId: string | null = null,
    authority?: Consent['authority'],
  ): Promise<GameState> {
    const refereed = this.ctx.tables.isRefereed(tableId);
    this.checkVisit(tableId, saveId);
    await this.game.requireEngine();
    const save = this.row(tableId, saveId);
    if (
      this.ctx.campaigns &&
      (this.ctx.tables.row(tableId)?.campaign_id ||
        save.campaign_id ||
        save.apart_from ||
        this.ctx.tables.row(tableId)?.apart_from)
    )
      return this.restoreVisit(tableId, user, save, signInId, undefined, authority);
    const previous = this.ctx.tables.game(tableId);
    const session = await callBxapiWithDocument(async () => {
      try {
        return await this.ctx.bxapi.post<SessionInfo>(`/v1/saves/${encodeURIComponent(saveId)}/restore`, {});
      } catch (error) {
        // bxapi can't load a save that an older release wrote when the newer rules engine refuses its adventure,
        // and trying again doesn't help.
        if (error instanceof BxapiProblem && error.code === 'session_unreadable') {
          throw new ApiError(
            'save_unreadable',
            "This save can't be restored. The game was updated after it was made.",
          );
        }
        throw error;
      }
    }, REFUSED_DOCUMENT.save);
    let parts: SessionParts;
    try {
      parts = await callBxapi(() => this.game.readParts(session.id));
      if (!refereed) await this.saveMomentLocked(tableId, save);
    } catch (error) {
      await this.game.discardSession(session.id);
      throw error;
    }
    // After the save above, which records who has left the game now.
    const seats = copySeats(
      this.ctx.db,
      tableId,
      { sessionId: str(save, 'session_id'), seatsJson: strOrNull(save, 'seats_json') },
      session.id,
      parts.view,
    );
    const gone = refereed ? [] : rosterFollowsSeats(this.ctx.db, tableId, seats);
    const lastRecord = previous?.record ?? this.lastRecordFor(tableId);
    // A save of the game the table last played continues that game, so the restored session joins its sessions.
    // For a save of another game, the server lists the sessions from the restores it has stored when it reads the
    // restored game.
    const savedFrom = str(save, 'session_id');
    const continued = lastRecord?.sessions?.includes(savedFrom) === true ? lastRecord : null;
    // The save records the adventure its game started on. A save from before the server recorded it has none, and
    // the restored game then shows no stocking.
    const startedOn = strOrNull(save, 'started_on');
    const record = {
      // Never the adventure of another game that the table played last.
      adventure_id: startedOn ?? continued?.adventure_id ?? null,
      adventure_name: session.adventure_name,
      ...(continued === null ? {} : { sessions: [...(continued.sessions ?? []), session.id] }),
      ...(startedOn === null ? {} : { started_on: startedOn }),
      ...(num(save, 'started_unread') === 1 ? { started_unread: true } : {}),
      // The doors go back to how they were when the save was made, so their marks do too. A mark from later could be on a
      // door that the restored party never tried.
      ...(refereed || strOrNull(save, 'door_marks_json') === null
        ? {}
        : { door_marks: json<DoorMark[]>(save, 'door_marks_json') }),
    };
    const live = await this.game.moveToRestoredLocked(
      tableId,
      session,
      saveId,
      user,
      record,
      parts,
      signInId,
    );
    for (const characterId of gone) await this.ctx.characters.discardReadyMade(characterId);
    this.ctx.feed.system(tableId, user.id, 'save_restored', {
      save_id: saveId,
      label: strOrNull(save, 'label'),
      session_id: session.id,
    });
    this.ctx.log.info({ table: tableId, save: saveId, session: session.id }, 'save restored');
    return this.game.project(live, this.ctx.tables.roleOf(tableId, user.id) ?? 'player');
  }

  /**
   * Saves the current moment of a game with no referee before a restore. A finished game has nothing to protect, and
   * neither has one that bxapi lost or can't read.
   */
  private async saveMomentLocked(tableId: string, save: Row): Promise<void> {
    if (this.ctx.tables.phase(tableId) === 'finished') return;
    try {
      const live = await this.game.current(tableId);
      if (live === null) return;
      try {
        await this.createLocked(live, null, 'Autosave: Before a restore', true, str(save, 'id'));
      } catch (error) {
        // A game that bxapi lost or can't read any more fails the same way, and reading it again tells them apart.
        await this.game.load(tableId, live.sessionId);
        throw error;
      }
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'game_missing' || error.code === 'game_unreadable'))
        return;
      this.ctx.log.warn({ err: error, table: tableId }, 'could not save before a restore');
      throw new ApiError(
        'restore_not_saved',
        "The game couldn't save this moment first, so nothing changed.",
      );
    }
  }

  /** The adventure facts the table last recorded, from any session, for a restore from the lobby. */
  private lastRecordFor(tableId: string): Pick<GameRecord, 'adventure_id' | 'sessions'> | null {
    const row = this.ctx.db.get(
      'SELECT game_json FROM tables WHERE id = ? AND game_json IS NOT NULL',
      tableId,
    );
    return row === undefined ? null : json(row, 'game_json');
  }
}

/**
 * The name of a save that someone made without one: where the party is, or `null` when the view doesn't say.
 *
 * @param view - The player view.
 */
function placeLabel(view: PlayerView): string | null {
  const { location, town_name: town } = view;
  const dungeon = dungeonNames(view)[location.dungeon_id ?? ''];
  if (location.kind === 'town')
    return town === '' ? null : `In ${nameInSentence(town)}`.slice(0, LIMITS.saveLabel);
  if (location.kind !== 'dungeon' || dungeon === undefined) return null;
  return `In ${nameInSentence(dungeon)}, level ${location.level_number ?? '?'}`.slice(0, LIMITS.saveLabel);
}

/**
 * Registers the save routes under `/api/tables/{table_id}/saves`.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerSaveRoutes(app: FastifyInstance, ctx: Context): void {
  const saves = ctx.game.saves;

  app.get('/api/tables/:tableId/saves', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    ctx.tables.requireMember(tableId, ctx.auth.user(request));
    return { items: saves.list(tableId) };
  });

  app.post('/api/tables/:tableId/saves', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    const body = parseBody(CreateSaveRequest, request);
    const entry = await ctx.game.forCurrentGame(tableId, async () => {
      ctx.tables.requireMember(tableId, user);
      const live = await ctx.game.require(tableId);
      return saves.createLocked(live, user.id, body.label ?? placeLabel(live.view), false);
    });
    return reply.status(201).send(entry);
  });

  app.patch('/api/tables/:tableId/saves/:saveId', async (request) => {
    const { tableId, saveId } = SaveParams.parse(request.params);
    const user = ctx.auth.user(request);
    saves.checkOwner(tableId, saveId, user);
    const body = parseBody(RenameSaveRequest, request);
    await callBxapi(() =>
      ctx.bxapi.request<SaveInfo>('PATCH', `/v1/saves/${encodeURIComponent(saveId)}`, {
        body: { label: body.label },
      }),
    );
    ctx.db.run('UPDATE saves SET label = ? WHERE id = ?', body.label, saveId);
    return toEntry(saves.row(tableId, saveId));
  });

  app.delete('/api/tables/:tableId/saves/:saveId', async (request, reply) => {
    const { tableId, saveId } = SaveParams.parse(request.params);
    const user = ctx.auth.user(request);
    saves.checkOwner(tableId, saveId, user);
    const remove = async (): Promise<void> => {
      saves.checkOwner(tableId, saveId, user);
      try {
        await ctx.bxapi.request('DELETE', `/v1/saves/${encodeURIComponent(saveId)}`);
      } catch (error) {
        if (!(error instanceof BxapiProblem && error.code === 'not_found'))
          await callBxapi(() => Promise.reject(error));
      }
      await saves.forget(tableId, saveId);
      ctx.campaigns?.changed(tableId);
      ctx.game.restores.saveDeleted(tableId, saveId, user);
    };
    // In a game with no referee, a restore of this save may be bringing back a character that only the save keeps.
    await (!ctx.campaigns && ctx.tables.isRefereed(tableId)
      ? remove()
      : ctx.game.forCurrentGame(tableId, remove));
    return reply.status(204).send();
  });

  app.post('/api/tables/:tableId/saves/:saveId/restore', async (request, reply) => {
    const { tableId, saveId } = SaveParams.parse(request.params);
    const user = ctx.auth.user(request);
    if (ctx.tables.isRefereed(tableId)) {
      ctx.tables.requireReferee(tableId, user);
      const { game_number } = parseQuery(OrderQuery, request);
      return reply.status(201).send(await saves.restore(tableId, user, saveId, game_number));
    }
    ctx.tables.requireMember(tableId, user);
    const { game_number } = parseQuery(OrderQuery, request);
    const answer = await ctx.game.restores.ask(tableId, user, saveId, request.signInId, game_number);
    return reply.status(answer.game === null ? 202 : 201).send(answer);
  });

  app.get('/api/tables/:tableId/saves/:saveId/document', async (request, reply) => {
    const { tableId, saveId } = SaveParams.parse(request.params);
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    saves.row(tableId, saveId);
    const document = await callBxapi(() => ctx.bxapi.get(`/v1/saves/${encodeURIComponent(saveId)}/document`));
    return reply
      .header('Content-Disposition', `attachment; filename="${saveId}.json"`)
      .header('Cache-Control', 'private, no-store')
      .send(document);
  });
}
