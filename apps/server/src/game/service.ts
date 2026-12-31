import { createHash, randomUUID } from 'node:crypto';
import { requireIdle } from '../campaigns/record';
import { mapHash } from '../campaigns/maps';
import { isDeepStrictEqual } from 'node:util';
import type {
  CommandOutcome,
  PaymentPreview,
  RefereeView,
  SessionCommands,
  SessionInfo,
} from '@bxvtt/shared/bxapi';
import type {
  AddMemberRequest,
  Arrival,
  CatalogOrder,
  Command,
  CommandClass,
  CommandRequest,
  CommandResult,
  EntryNames,
  GameEvent,
  DoorMark,
  GameState,
  LegalCommand,
  PaymentPreviewRequest,
  PlayerView,
  RefereeState,
  Rejection,
  RemoveMemberRequest,
  Role,
  Ruleset,
  Seat,
  StoodIn,
  User,
  StartGameRequest,
} from '@bxvtt/shared/protocol';
import {
  Arrival as ArrivalSchema,
  actsForParty,
  commandOrders,
  completeRuleset,
  discoveredDoors,
  END_TACTICAL_TURN,
  memberOf,
  OPEN_TACTICAL_ROUND,
  PaymentCommandType,
  PURCHASE_HEALING,
  memberTest,
  REFEREE_VIEW_OMITTED_FIELDS,
  hooksInJournal,
  isOffered,
  orderedBy,
  redactForPlayers,
  REJOIN,
  type IsMember,
  orderSeat,
  pendingVictory,
  turnsEndedTogether,
  WALK_COMMANDS,
} from '@bxvtt/shared/protocol';
import { sessionModeWhen } from '@bxvtt/shared/text';
import {
  BxapiProblem,
  BxapiUnreachable,
  REFUSED_DOCUMENT,
  callBxapi,
  callBxapiWithDocument,
  isMissingSession,
  isUnreadableSession,
  pointsAtParty,
  toApiError,
  toDocumentError,
} from '../bxapi';
import { invalidWalk } from '../activities';
import type { Context } from '../context';
import { num, str, strOrNull } from '../db';
import { ApiError, notFound } from '../errors';
import { BUSY, CHANGED_BEFORE, NOT_OFFERED } from '../game-words';
import { checkHealth } from '../health';
import { now } from '../ids';
import type { GameRecord } from '../tables';
import { KeyedMutex, sleep } from '../util';
import { BattleService } from './battle';
import { confusedTurnsPlayed, TacticalService } from './tactical';
import { CommandCatalog } from './classify';
import {
  checkMayActForParty,
  checkMayHandOver,
  checkMayOrder,
  checkMayRemoveMember,
  checkMaySend,
  checkOffered,
  personName,
  waitsInTown,
} from './authority';
import { checkHelper, onlyRefereeOrders, unseenGoods } from './orders';
import { CrossedActs } from './crossed';
import { OrderQuestions, type OpenQuestion } from './order-questions';
import { RestoreQuestions } from './restores';
import { SaveService, type TakenSave } from './saves';
import { firstToAct, SharedRefusals } from './shared-refusals';
import {
  appendSeat,
  clearLeftGame,
  readSeats,
  readWaiting,
  reconcileSeats,
  seatsFromRoster,
  whereabouts,
  writeSeats,
} from './seats';
import { firstArrival, nextArrival, startsStretch, stillArriving } from './arrivals';
import type { LabelBook } from './labels';
import {
  dungeonNames,
  entryNames,
  itemNames,
  learnLabels,
  levelNames,
  newLabelBook,
  townNames,
} from './labels';
import { afterDoorEvents, markRefusedDoor, withoutOpenDoors } from './door-marks';
import { gameProgress, lastStanding } from './progress';

/**
 * How many members of a game with no referee march side by side at the start. With no width set, an open space puts the
 * whole party in the front rank, whatever the marching order says.
 */
const STARTING_COLUMNS = 2;

/** What the server holds in memory about a table's game, at one revision. */
export interface LiveGame {
  tableId: string;
  sessionId: string;
  /** The number of the game at the table, for `GameState.game_number`. */
  number: number;
  revision: number;
  mode: string;
  ended: boolean;
  view: PlayerView;
  /** The adventure and map that bxapi loaded for the game. */
  source?: Pick<SessionInfo, 'adventure_id' | 'campaign'> & {
    map: string | null;
    towns: { key: string; name: string }[];
  };
  /** The legal commands for a referee, which include the play commands, at `legalRevision`. */
  legal: SessionCommands['commands'];
  /**
   * The revision that `legal` describes. It trails `revision` when the server couldn't read the commands after a
   * change, and the server reads them again before it sends or answers with a game state.
   */
  legalRevision: number;
  /** The revision whose legal commands the server last failed to read, or `-1`. */
  legalFailedRevision: number;
  /** The dynamic referee state at `refereeRevision`, or `null` before the server read it. */
  referee: RefereeState | null;
  refereeRevision: number;
  /** What the players of the session have called each member, group, and monster, for feed entries. */
  labels: LabelBook;
  /** The arrival whose texts the players are being shown, for `GameState.arrival`. */
  arrival: Arrival | null;
  /** The ruleset the session plays by, for `GameState.ruleset`. It never changes. */
  ruleset: Ruleset;
}

/** Who sent an accepted command, for the feed. */
export interface CommandMeta {
  userId: string | null;
  commandType: string;
  class: CommandClass;
  /** The party member who acted, when the command names one. */
  actorId?: string | null;
  /** The member's player, when the sender stood in for them. */
  forUserId?: string | null;
  /** The declarations of a round that someone made for another player's member. */
  stoodIn?: StoodIn[];
  /** The walk that the command was a step of. */
  walkId?: string;
  /** The save from before the command, which the table keeps when the command opened a battle. */
  taken?: TakenSave | null;
}

/** What the server reads of a session to hold it in memory. */
export interface SessionParts {
  info: SessionInfo;
  view: PlayerView;
  commands: SessionCommands;
  refereeView: RefereeView;
}

/** The most attempts the server makes at one command when bxapi is busy or the connection drops. */
const MAX_ATTEMPTS = 4;

/** The bxapi codes that ask the server to read again in a moment: the session, the database, or the rate was busy. */
const BUSY_READ_CODES: ReadonlySet<string> = new Set(['session_busy', 'database_busy', 'rate_limited']);

/**
 * Strips the static and growing parts from a referee view.
 *
 * @param view - bxapi's referee view.
 * @returns The dynamic referee state.
 */
export function refereeState(view: RefereeView): RefereeState {
  const copy: Partial<RefereeView> = { ...view };
  for (const field of REFEREE_VIEW_OMITTED_FIELDS) delete copy[field];
  const dynamic = copy as Omit<RefereeView, (typeof REFEREE_VIEW_OMITTED_FIELDS)[number]>;
  return { ...dynamic, hooks_in_journal: hooksInJournal(view.command_log) };
}

/**
 * Splits a command outcome's events and messages into the player projection: the events with player visibility,
 * with the numbers behind each monster's attack, saving throw, and damage left out (see {@link redactForPlayers}). This
 * is the one place the player's copy of a command's events is made.
 *
 * @param events - Every event, in order.
 * @param messages - One message per event, in the same order.
 * @param isMember - Whether an ID is a party member's.
 * @param isHidden - Whether an ID is a companion's whom the referee controls.
 */
export function playerEvents(
  events: GameEvent[],
  messages: string[],
  isMember: IsMember,
  isHidden: IsMember,
): { events: GameEvent[]; messages: string[] } {
  const keep: GameEvent[] = [];
  const lines: string[] = [];
  events.forEach((event, index) => {
    if (event.visibility === 'player') {
      keep.push(event);
      lines.push(messages[index] ?? '');
    }
  });
  return redactForPlayers(keep, lines, isMember, isHidden);
}

/**
 * Whether an ID is a member of the party, and whether it's a companion's whose sheet the players don't see, by the
 * player views before and after a command.
 */
export function partyTests(
  ...views: Array<PlayerView | undefined>
): [isMember: IsMember, isHidden: IsMember] {
  const hidden = new Set(views.flatMap((view) => (view?.companions ?? []).map((companion) => companion.id)));
  return [
    memberTest([...views.flatMap((view) => (view?.party ?? []).map((member) => member.id)), ...hidden]),
    (id) => hidden.has(id),
  ];
}

/** The command that makes a party member of the recruit who waits in town. */
const ENROL_RECRUIT = 'enrol_recruit';

/**
 * The refusal of a command because of one of bxapi's limits on people: the most members of a party, or the most characters
 * who wait in town.
 *
 * @param commandType - The refused command.
 */
function tooManyPeople(commandType: string): ApiError {
  return new ApiError(
    'party_invalid',
    commandType === 'leave_behind' ? 'No one else can stay in town.' : 'The party is full.',
  );
}

/** Whether a party member has `dead` in `conditions`. */
function isDead(live: LiveGame, memberId: string): boolean {
  const member = [...live.view.party, ...live.view.companions].find((candidate) => candidate.id === memberId);
  return member?.conditions.includes('dead') ?? false;
}

/**
 * Why a player can't take a member in their own seat out of the party in the game's mode, or `null` when they can: a
 * living member in `town`, and a dead one in `town` or `exploring`.
 *
 * @param live - The game.
 * @param memberId - The member who would leave.
 */
function playerRemovalUnavailable(live: LiveGame, memberId: string): string | null {
  if (live.mode === 'town') return null;
  if (!isDead(live, memberId)) return 'You can retire a character only in town.';
  if (live.mode !== 'exploring') return `You can't remove a party member ${sessionModeWhen(live.mode)}.`;
  return null;
}

/** The commands that name a treasure cache in `feature_id`, or `pile` for dropped goods. */
const TREASURE_COMMANDS: ReadonlySet<string> = new Set([
  'take_treasure',
  'inspect_treasure',
  'remove_treasure_trap',
]);

/**
 * Refuses a player's feature command whose `feature_id` isn't a `feature:` handle from the player view, or `pile`
 * for a treasure command. osrlib resolves a handle only against the features where the party stands, and refuses a
 * hidden or emptied cache by handle or by raw ID. A player has no use for a raw ID, so the server answers it with
 * osrlib's own rejection for an unknown feature and doesn't send it to bxapi. `use_feature` takes the handle of a
 * feature the party can work, and never `pile`. Its `use_id` is a `use:` handle for the same reason, or missing for a
 * feature with one use.
 *
 * @param command - The command.
 * @returns The rejection, or `null` to send the command to bxapi.
 */
function rawFeatureId(command: Command): Rejection | null {
  const treasure = TREASURE_COMMANDS.has(command.command_type);
  if (!treasure && command.command_type !== 'use_feature') return null;
  const featureId = command.feature_id;
  if (typeof featureId !== 'string') return null;
  if (!featureId.startsWith('feature:'))
    return treasure && featureId === 'pile'
      ? null
      : { code: 'exploration.feature.unknown', params: { feature: featureId } };
  const useId = treasure ? undefined : command.use_id;
  return typeof useId !== 'string' || useId.startsWith('use:')
    ? null
    : { code: 'exploration.feature.use_unknown', params: { use: useId } };
}

/**
 * Runs the table's games: the bxapi session behind each table, the command pipeline, the projections each role
 * receives, seats, and the battle and save services.
 */
export class GameService {
  private readonly live = new Map<string, LiveGame>();
  private readonly mutex = new KeyedMutex();
  private readonly adventureCache = new Map<string, { etag: string; body: string }>();
  /** What bxapi's catalog says of each command. */
  readonly catalog: CommandCatalog;
  /** The battle declarations. */
  readonly battle: BattleService;
  /** The tactical battle. */
  readonly tactical: TacticalService;
  /** What everyone hears when the game refuses a decision of the party. */
  private readonly refusals: SharedRefusals;
  /** The last commands of each game, for an act that was made before them. */
  private readonly crossed = new CrossedActs();
  /** The saves. */
  readonly saves: SaveService;
  /** The questions about restoring a save in games with no referee. */
  readonly restores: RestoreQuestions;
  /** The questions to a friend about an order in games with no referee. */
  readonly orderQuestions: OrderQuestions;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {
    this.catalog = new CommandCatalog(ctx.rules);
    this.battle = new BattleService(ctx, this);
    this.tactical = new TacticalService(ctx, this);
    this.refusals = new SharedRefusals(ctx, this.catalog);
    this.saves = new SaveService(ctx, this);
    this.restores = new RestoreQuestions(ctx, this.saves);
    this.orderQuestions = new OrderQuestions(ctx);
  }

  /**
   * Runs work on a table while no other game work on the table runs.
   *
   * @param tableId - The table ID.
   * @param fn - The work.
   */
  locked<T>(tableId: string, fn: () => Promise<T>): Promise<T> {
    return this.mutex.run(tableId, fn);
  }

  /** An older route carries no number. Remember the game when the request joins the queue. */
  forCurrentGame<T>(tableId: string, work: () => Promise<T>): Promise<T> {
    const number = this.ctx.campaigns ? this.ctx.tables.gameNumber(tableId) : null;
    return this.locked(tableId, async () => {
      if (number !== null) {
        this.checkNumber(tableId, number);
        requireIdle(this.ctx, tableId);
      }
      return work();
    });
  }

  /**
   * Runs a person's order as {@link GameService.locked} does, and refuses one that was made for another game than the
   * table's. A restore of a save starts the revision at 0 again, so the revision alone can't tell the two games apart.
   *
   * In the lobby, `fn` runs whatever number the order has. An order that can act there, such as a restore, checks it with
   * {@link GameService.checkNumber}, and any other finds no game.
   *
   * @param tableId - The table ID.
   * @param userId - The person, who hears about the conflict.
   * @param madeFor - The number of the game that the order was made for.
   * @param fn - The work.
   * @param tell - Whether the person hears about the conflict on every screen of theirs.
   * @throws ApiError `revision_conflict` when the table has another game, and `not_found` when the person is no longer in
   *   the game with no referee.
   */
  lockedOrder<T>(
    tableId: string,
    userId: string,
    madeFor: number,
    fn: () => Promise<T>,
    tell = true,
  ): Promise<T> {
    const { tables } = this.ctx;
    return this.locked(tableId, async () => {
      // The person may have left while the order waited, or their place may have moved to someone else.
      if (!tables.isRefereed(tableId) && tables.roleOf(tableId, userId) === null) notFound('table', tableId);
      if (this.ctx.campaigns) {
        requireIdle(this.ctx, tableId);
        if (tables.row(tableId)?.campaign_id) this.checkNumber(tableId, madeFor);
      }
      if (tables.game(tableId) !== null && madeFor !== tables.gameNumber(tableId)) {
        const live = await this.require(tableId);
        if (tell) this.notifyConflict(tableId, userId);
        throw new ApiError('revision_conflict', this.changedFirst(tableId), { revision: live.revision });
      }
      return fn();
    });
  }

  /**
   * Refuses an order that was made for another game, or another stay in the lobby, than the table's. The caller holds the
   * table's lock. {@link GameService.lockedOrder} does this for an order in a game.
   *
   * @param tableId - The table ID.
   * @param madeFor - The number that the order was made for.
   * @throws ApiError `revision_conflict` when the table's number is another one.
   */
  checkNumber(tableId: string, madeFor: number): void {
    if (madeFor === this.ctx.tables.gameNumber(tableId)) return;
    throw new ApiError('revision_conflict', this.changedFirst(tableId));
  }

  /**
   * Returns the table's game, reading it from bxapi when the server hasn't yet.
   *
   * @param tableId - The table ID.
   * @returns The game, or `null` in the lobby.
   */
  async current(tableId: string): Promise<LiveGame | null> {
    const game = this.ctx.tables.game(tableId);
    if (game === null) {
      this.live.delete(tableId);
      return null;
    }
    await this.requireEngine();
    const cached = this.live.get(tableId);
    if (cached !== undefined && cached.sessionId === game.sessionId) return cached;
    return this.load(tableId, game.sessionId);
  }

  /**
   * The table's game as the server holds it in memory, without asking bxapi.
   *
   * @param tableId - The table ID.
   * @returns The game, or `null` in the lobby and before the server has read the game.
   */
  release(tableId: string) {
    this.live.delete(tableId);
    this.battle.forgetTable(tableId);
    this.tactical.forgetTable(tableId);
  }
  held(tableId: string): LiveGame | null {
    const live = this.live.get(tableId);
    return live !== undefined && this.ctx.tables.game(tableId)?.sessionId === live.sessionId ? live : null;
  }

  /**
   * Refuses game work while bxapi is older than `MIN_BXAPI_VERSION` or its engine is older than
   * `MIN_ENGINE_VERSION`, with `bxapi_outdated`, so no command, declaration, or game state goes through. The server
   * reads the versions at startup and whenever it checks its health. Until a check succeeds, this asks bxapi once, so
   * a command doesn't cost a call of its own after that.
   *
   * @throws ApiError `bxapi_outdated` (503) when bxapi or its engine is too old.
   */
  async requireEngine(): Promise<void> {
    if (!this.ctx.engine.checked) await checkHealth(this.ctx);
    if (this.ctx.engine.tooOld) {
      throw new ApiError(
        'bxapi_outdated',
        "The game service is out of date. Games can't run until the server host updates it.",
      );
    }
  }

  /**
   * Returns the table's game.
   *
   * @param tableId - The table ID.
   * @throws ApiError `no_game` in the lobby.
   */
  async require(tableId: string): Promise<LiveGame> {
    const live = await this.current(tableId);
    if (live === null) throw this.ctx.tables.noGame(tableId);
    return live;
  }

  /**
   * Reads a session from bxapi into memory.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session ID.
   */
  async load(tableId: string, sessionId: string): Promise<LiveGame> {
    // Before the read, so a table that moves to another game meanwhile never gives this one its number.
    const number = this.ctx.tables.gameNumber(tableId);
    let parts: SessionParts;
    try {
      parts = await this.readParts(sessionId);
    } catch (error) {
      if (isMissingSession(error)) throw this.sessionLost(tableId, sessionId);
      if (isUnreadableSession(error)) throw this.sessionUnreadable(tableId, sessionId, error);
      throw toApiError(error);
    }
    const live = this.hold(tableId, sessionId, number, parts);
    await this.tactical.adoptGuardsLocked(live);
    return live;
  }

  /**
   * Reads everything that the server holds of a session, and changes nothing.
   *
   * @param sessionId - The session ID.
   */
  async readParts(sessionId: string): Promise<SessionParts> {
    const [info, view, commands, refereeView] = await Promise.all([
      this.readSession<SessionInfo>(sessionId, ''),
      this.readSession<PlayerView>(sessionId, '/view'),
      this.readSession<SessionCommands>(sessionId, '/commands'),
      this.readSession<RefereeView>(sessionId, '/referee-view'),
    ]);
    return { info, view, commands, refereeView };
  }

  /** Takes a session that the server just read into memory. */
  hold(tableId: string, sessionId: string, number: number, parts: SessionParts): LiveGame {
    const { info, view, commands, refereeView } = parts;
    this.noteSessionFound(tableId, sessionId);
    const previous = this.live.get(tableId);
    const labels = previous?.sessionId === sessionId ? previous.labels : newLabelBook();
    const live: LiveGame = {
      tableId,
      sessionId,
      number,
      ...(this.ctx.campaigns
        ? {
            source: {
              adventure_id: info.adventure_id,
              campaign: info.campaign,
              map: mapHash(refereeView.adventure),
              towns:
                refereeView.adventure.setting?.towns.map(({ id, town }) => ({
                  key: refereeView.adventure.setting?.id + ':' + id,
                  name: town.name,
                })) ?? [],
            },
          }
        : {}),
      revision: Math.max(info.revision, commands.revision),
      mode: view.mode,
      ended: info.ended,
      view,
      legal: commands.commands,
      legalRevision: commands.revision,
      legalFailedRevision: -1,
      referee: null,
      refereeRevision: -1,
      labels,
      arrival: this.arrivalFromFeed(tableId, sessionId, view),
      // bxapi leaves out a rule at its default when the rule is newer than the ruleset's other fields.
      ruleset: completeRuleset(info.ruleset),
    };
    if (info.revision === commands.revision) {
      live.referee = refereeState(refereeView);
      live.refereeRevision = live.revision;
    }
    learnLabels(live.labels, live.view);
    this.live.set(tableId, live);
    this.recordStartHour(tableId, sessionId, view);
    const progressed = !this.ctx.tables.isRefereed(tableId) && this.recordState(live);
    if (this.reconcileRoster(tableId, sessionId, view) || progressed) this.ctx.tables.broadcastTable(tableId);
    return live;
  }

  /**
   * Reads one part of a running session from bxapi, and reads it again while bxapi answers that the session or its
   * database is busy. Since bxapi 0.22.0, `GET /v1/sessions/{session_id}/commands` reads under the session lock, as
   * the session's views do, so each can answer 409 `session_busy` while another request holds the session. Any other
   * failure, such as 500 `session_unreadable`, comes back at once.
   *
   * @param sessionId - The session.
   * @param part - The path under the session, such as `/commands`, or `''` for the session itself.
   * @param attempts - The most reads to make.
   * @throws The last failure, once `attempts` reads have failed or a failure isn't one to retry.
   */
  private async readSession<T>(sessionId: string, part: string, attempts = MAX_ATTEMPTS): Promise<T> {
    const path = `/v1/sessions/${encodeURIComponent(sessionId)}${part}`;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.ctx.bxapi.get<T>(path);
      } catch (error) {
        if (attempt >= attempts || !(error instanceof BxapiProblem) || !BUSY_READ_CODES.has(error.code)) {
          throw error;
        }
        await sleep(Math.min(2000, (error.retryAfter ?? 0.25 * attempt) * 1000));
      }
    }
  }

  /**
   * Reads the legal commands again when the ones the server holds describe an earlier revision. The first read of a
   * revision asks again while bxapi is busy. Once a read of the revision has failed, each later call reads once, so
   * a game service that stays busy doesn't hold the table's lock through more rounds of retries. A failure leaves
   * the commands as they are.
   *
   * @param live - The game, which this updates in place.
   */
  private async refreshLegal(live: LiveGame): Promise<void> {
    if (live.legalRevision === live.revision) return;
    const revision = live.revision;
    try {
      const commands = await this.readSession<SessionCommands>(
        live.sessionId,
        '/commands',
        live.legalFailedRevision === revision ? 1 : MAX_ATTEMPTS,
      );
      if (commands.revision === live.revision) {
        live.legal = commands.commands;
        live.legalRevision = commands.revision;
      }
    } catch (error) {
      live.legalFailedRevision = revision;
      this.ctx.log.warn({ err: error, table: live.tableId }, 'could not read the legal commands');
    }
  }

  /**
   * Reads a session's current arrival back from the feed, so a reload, a late join, and a server restart see what
   * the players saw live. The arrival is the one of the newest entry of the session whose events moved the party to
   * a place (`location_entered`), when that entry put a dungeon or a level on the map and the party still stands
   * where it landed. Any later move into a room, onto a level, into a dungeon, or to town has its own
   * `location_entered` event, so an older arrival never comes back.
   *
   * A session that a save restored and that has no such entry yet continues the session the save was made in, from
   * the point of the save: {@link arrivalBefore} reads the entries that the session had when the save was made.
   * A save that the server can't place among its session's entries, or one of another game, gives none. A new game
   * starts with none.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session.
   * @param view - The session's player view now.
   */
  private arrivalFromFeed(tableId: string, sessionId: string, view: PlayerView): Arrival | null {
    const game = this.ctx.tables.game(tableId);
    // Only sessions of the table's current game count, when the game lists its sessions.
    const sessions = game?.sessionId === sessionId ? game.record.sessions : undefined;
    const arrival = this.arrivalBefore(tableId, sessionId, Number.MAX_SAFE_INTEGER, sessions, new Set());
    return arrival !== null && stillArriving(arrival, view) ? arrival : null;
  }

  /**
   * The arrival that the server would read back from the feed if it loaded the table's game now, beside the one it
   * holds, so a test can check that a reload sees what the players saw live.
   *
   * @param tableId - The table ID.
   * @returns Both arrivals, or `undefined` when the server holds no game for the table.
   */
  arrivals(tableId: string): { live: Arrival | null; stored: Arrival | null } | undefined {
    const live = this.live.get(tableId);
    if (live === undefined) return undefined;
    return { live: live.arrival, stored: this.arrivalFromFeed(tableId, live.sessionId, live.view) };
  }

  /**
   * The arrival of the newest feed entry of a session, before a feed `seq`, that moved the party to a place, when
   * that entry started an arrival. When the session has no such entry and a save restored it, it reads the session
   * the save was made in, up to the `after_seq` of the save's `save_created` notice, which is the newest entry when the
   * server made the save. The save from before a battle has its notice after the command that opened the battle.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session.
   * @param before - The `seq` the entries come before.
   * @param sessions - The sessions of the current game, when its record lists them.
   * @param seen - The sessions read so far, which stops a loop in the stored restores.
   */
  private arrivalBefore(
    tableId: string,
    sessionId: string,
    before: number,
    sessions: readonly string[] | undefined,
    seen: Set<string>,
  ): Arrival | null {
    if (seen.has(sessionId) || (sessions !== undefined && !sessions.includes(sessionId))) return null;
    seen.add(sessionId);
    const row = this.ctx.db.get(
      `SELECT json_extract(f.data_json, '$.arrival') AS arrival FROM feed f
       WHERE f.table_id = ? AND f.kind = 'game' AND f.seq < ? AND json_extract(f.data_json, '$.session_id') = ?
         AND EXISTS (SELECT 1 FROM json_each(f.data_json, '$.events')
           WHERE json_extract(value, '$.event_type') = 'location_entered')
       ORDER BY f.seq DESC LIMIT 1`,
      tableId,
      before,
      sessionId,
    );
    if (row !== undefined) {
      const stored = strOrNull(row, 'arrival');
      if (stored === null) return null;
      const parsed = ArrivalSchema.safeParse(JSON.parse(stored));
      return parsed.success && startsStretch(parsed.data) ? parsed.data : null;
    }
    // No move in the session yet. A restored session continues its save, at the point the save was made.
    const save = this.ctx.db.get(
      `SELECT s.id, s.session_id FROM table_sessions ts JOIN saves s ON s.id = ts.restored_from AND s.table_id = ts.table_id
       WHERE ts.table_id = ? AND ts.session_id = ?`,
      tableId,
      sessionId,
    );
    if (save === undefined) return null;
    const notice = this.ctx.db.get(
      `SELECT seq, json_extract(data_json, '$.params.after_seq') AS after_seq FROM feed
       WHERE table_id = ? AND kind = 'system'
         AND json_extract(data_json, '$.code') = 'save_created' AND json_extract(data_json, '$.params.save_id') = ?
       ORDER BY seq LIMIT 1`,
      tableId,
      str(save, 'id'),
    );
    if (notice === undefined) return null;
    // An older server recorded no `after_seq`, and made each save after the command's entry.
    const until = notice.after_seq === null ? num(notice, 'seq') : num(notice, 'after_seq') + 1;
    return this.arrivalBefore(tableId, str(save, 'session_id'), until, sessions, seen);
  }

  /**
   * Records the game's start hour and its sessions in the table's game record, so the server can read the start hour
   * into stored records of the game that lack it, even before it reads the game from bxapi again.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session the server read.
   * @param view - Its player view.
   */
  private recordStartHour(tableId: string, sessionId: string, view: PlayerView): void {
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.sessionId !== sessionId) return;
    const startHour = view.start_hour ?? undefined;
    const stored = game.record.sessions ?? this.restoredLineage(tableId, sessionId);
    const sessions = stored.includes(sessionId) ? stored : [...stored, sessionId];
    if (
      game.record.start_hour === startHour &&
      game.record.sessions !== undefined &&
      sessions.length === game.record.sessions.length
    ) {
      return;
    }
    const { start_hour: _previous, ...rest } = game.record;
    this.ctx.tables.setGame(tableId, {
      sessionId,
      record: { ...rest, sessions, ...(startHour === undefined ? {} : { start_hour: startHour }) },
    });
  }

  /**
   * Records where the game stands in the table's game record: its mode, whether it ended, and in a game with no referee,
   * what a list of the person's games shows of it.
   *
   * @param live - The game.
   * @returns Whether that changed what the table's description says, so the caller sends it with `broadcastTable`.
   */
  private recordState(live: LiveGame): boolean {
    const { tableId, sessionId, mode, ended, view } = live;
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.sessionId !== sessionId) return false;
    const { record } = game;
    const progress = this.ctx.tables.isRefereed(tableId)
      ? undefined
      : gameProgress(mode, view, record.progress, now());
    const next = { ...record, mode, ended, ...(progress === undefined ? {} : { progress }) };
    if (next.door_marks !== undefined) next.door_marks = withoutOpenDoors(next.door_marks, view);
    if (!isDeepStrictEqual(next, record)) this.ctx.tables.setGame(tableId, { sessionId, record: next });
    return (
      record.mode !== mode ||
      record.ended !== ended ||
      record.progress?.finished?.at !== progress?.finished?.at
    );
  }

  /**
   * Changes the marks on the doors of a game with no referee. The caller holds the table's lock.
   *
   * @param live - The game.
   * @param change - Returns the new marks for the ones so far.
   * @returns Whether they changed.
   */
  private markDoors(live: LiveGame, change: (marks: readonly DoorMark[]) => readonly DoorMark[]): boolean {
    const { tableId, sessionId } = live;
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.sessionId !== sessionId || this.ctx.tables.isRefereed(tableId)) return false;
    const marks = game.record.door_marks ?? [];
    const door_marks = change(marks);
    if (isDeepStrictEqual(door_marks, marks)) return false;
    this.ctx.tables.setGame(tableId, { sessionId, record: { ...game.record, door_marks } });
    return true;
  }

  /**
   * Lists a session and the sessions it was restored from, as far as the stored restores link them: each
   * `table_sessions` row names the save it was restored from, and the save names the session it was made from.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session.
   */
  private restoredLineage(tableId: string, sessionId: string): string[] {
    const lineage = [sessionId];
    let current = sessionId;
    for (;;) {
      const row = this.ctx.db.get(
        `SELECT s.session_id FROM table_sessions ts JOIN saves s ON s.id = ts.restored_from AND s.table_id = ts.table_id
         WHERE ts.table_id = ? AND ts.session_id = ?`,
        tableId,
        current,
      );
      if (row === undefined) return lineage;
      const parent = str(row, 'session_id');
      if (lineage.includes(parent)) return lineage;
      lineage.push(parent);
      current = parent;
    }
  }

  /**
   * The start hour of the table's game for a record of one of its sessions, or `null` when the session isn't one of
   * the game's or the table is in the lobby. A record of the game that lacks a start hour takes this one, because a
   * game's start hour never changes.
   *
   * @param tableId - The table ID.
   * @param sessionId - The record's session.
   */
  startHourFor(tableId: string, sessionId: string): number | null {
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.record.start_hour === undefined) return null;
    const sessions = game.record.sessions ?? [game.sessionId];
    return sessions.includes(sessionId) ? game.record.start_hour : null;
  }

  /**
   * Makes the seats match the party in a player view, and reports whether that changed what the roster says: a
   * roster entry's `member_id` follows the seats, and `left_game` follows a member leaving them. The roster is part
   * of the table's description and not of the game state, so the caller sends the table with `broadcastTable`.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session ID.
   * @param view - The player view.
   * @param before - The player view before the command that led to `view`, if one did.
   * @returns Whether a roster entry's `member_id` or `left_game` changed.
   */
  private reconcileRoster(
    tableId: string,
    sessionId: string,
    view: PlayerView,
    before?: PlayerView,
  ): boolean {
    const rosterMarks = () =>
      JSON.stringify(
        this.ctx.tables.roster(tableId).map((entry) => [entry.id, entry.member_id, entry.left_game]),
      );
    const marks = rosterMarks();
    reconcileSeats(this.ctx.db, tableId, sessionId, view, before);
    return rosterMarks() !== marks;
  }

  /**
   * Notes that bxapi no longer has a table's session: the table's game record says so, which its members see as
   * `GameSummary.missing`, and the server forgets the game it held in memory. The table stays as it was
   * otherwise, so a referee can end the game or delete the table.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session bxapi doesn't have.
   * @returns The `game_missing` error to throw.
   */
  private sessionLost(tableId: string, sessionId: string): ApiError {
    this.live.delete(tableId);
    // bxapi had it once and couldn't read it, and now there is nothing left to recover.
    this.ctx.tables.markUnreadable(tableId, sessionId, false);
    const game = this.ctx.tables.game(tableId);
    if (game !== null && game.sessionId === sessionId && game.record.missing !== true) {
      this.ctx.log.warn(
        { table: tableId, session: sessionId },
        'bxapi no longer has the session of this table',
      );
      this.ctx.tables.setGame(tableId, { sessionId, record: { ...game.record, missing: true } });
      this.ctx.tables.broadcastTable(tableId);
      // The open screens show a game that is gone. Each reconnects and hears why it can't load.
      this.ctx.hub.reconnectTable(tableId, 'game missing');
    }
    return new ApiError(
      'game_missing',
      this.ctx.tables.words(
        tableId,
        "The game service no longer has this table's game.",
        'The game service no longer has this game. Ask the server host to check the game service.',
      ),
    );
  }

  /**
   * Notes that bxapi has a table's session but can't read it, so the server never deletes the session while the table
   * exists. The members of a game with no referee see it as `GameSummary.unreadable`, and stay together to restore a save, as
   * after {@link GameService.sessionLost}. A table with a referee sees the failure as any other of bxapi's.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session bxapi can't read.
   * @param error - bxapi's answer.
   * @returns The error to throw.
   */
  private sessionUnreadable(tableId: string, sessionId: string, error: unknown): unknown {
    this.ctx.log.error({ err: error, table: tableId, session: sessionId }, 'bxapi cannot read the session');
    const learned = this.ctx.tables.markUnreadable(tableId, sessionId, true);
    if (this.ctx.tables.isRefereed(tableId) && !this.ctx.tables.row(tableId)?.campaign_id)
      return toApiError(error);
    this.live.delete(tableId);
    const game = this.ctx.tables.game(tableId);
    if (learned && game?.sessionId === sessionId) {
      // bxapi has it, so it isn't lost, such as after the host brought back bxapi's database.
      const { missing: _missing, ...record } = game.record;
      this.ctx.tables.setGame(tableId, { sessionId, record });
      this.ctx.tables.broadcastTable(tableId);
      this.ctx.hub.reconnectTable(tableId, 'game unreadable');
    }
    return new ApiError(
      'game_unreadable',
      "The game service can't read this game. Ask the server host to recover it. The server's log says where it is.",
    );
  }

  /**
   * Clears the note that bxapi lost a table's session or couldn't read it, when bxapi answers for it again, for example
   * after the host restored bxapi's database from a backup.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session bxapi answered for.
   */
  private noteSessionFound(tableId: string, sessionId: string): void {
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.sessionId !== sessionId) return;
    const refereed = this.ctx.tables.isRefereed(tableId);
    const readAgain = this.ctx.tables.markUnreadable(tableId, sessionId, false) && !refereed;
    const { missing, ...record } = game.record;
    if (missing === true) this.ctx.tables.setGame(tableId, { sessionId, record });
    else if (!readAgain) return;
    this.ctx.tables.broadcastTable(tableId);
    // The people in a game with no referee stayed connected to it while it was gone.
    if (!refereed) this.broadcastState(tableId);
  }

  /**
   * Reads the dynamic referee state at the game's revision, from bxapi when the cached copy is older.
   *
   * @param live - The game.
   */
  async refereeFor(live: LiveGame): Promise<RefereeState> {
    if (live.referee !== null && live.refereeRevision === live.revision) return live.referee;
    const revision = live.revision;
    let view: RefereeView;
    try {
      view = await this.ctx.bxapi.get<RefereeView>(
        `/v1/sessions/${encodeURIComponent(live.sessionId)}/referee-view`,
      );
    } catch (error) {
      if (isMissingSession(error)) throw this.sessionLost(live.tableId, live.sessionId);
      if (isUnreadableSession(error)) throw this.sessionUnreadable(live.tableId, live.sessionId, error);
      throw toApiError(error);
    }
    if (live.revision === revision) {
      live.referee = refereeState(view);
      live.refereeRevision = revision;
    }
    return refereeState(view);
  }

  /**
   * Builds the game state for one role.
   *
   * @param live - The game.
   * @param role - The reader's role. A referee's copy includes the dynamic referee state.
   */
  async project(live: LiveGame, role: Role): Promise<GameState> {
    // When a read of this revision already failed, the caller reads again first, once, as `stateFor` and
    // `pushStateLocked` do, so each projection doesn't read on its own.
    if (live.legalFailedRevision !== live.revision) await this.refreshLegal(live);
    const catalog = await this.catalog.all();
    const refereed = this.ctx.tables.isRefereed(live.tableId);
    const commands: LegalCommand[] = [];
    for (const choice of live.legal) {
      if (role !== 'referee' && choice.kind !== 'play') continue;
      if (!isOffered(choice.command_type, live.view)) continue;
      const entry = catalog.get(choice.command_type);
      // bxapi refuses a command whose kind of service the town lacks, so no control offers it.
      const service = entry?.town_service ?? null;
      if (service !== null && !live.view.town_service_kinds.includes(service)) continue;
      const orders = entry === undefined ? null : commandOrders(entry, refereed);
      commands.push({
        command_type: choice.command_type,
        kind: choice.kind,
        // The server refuses a command that isn't in the catalog, so no control offers it to a player.
        class: orders?.class ?? 'referee',
        member_field: orders?.member_field ?? null,
      });
    }
    const game = this.ctx.tables.game(live.tableId);
    return {
      table_id: live.tableId,
      session_id: live.sessionId,
      adventure_id: game?.record.adventure_id ?? null,
      adventure_name: game?.record.adventure_name ?? live.view.adventure_name,
      mode: live.mode,
      ended: live.ended,
      revision: live.revision,
      game_number: live.number,
      view: live.view,
      commands,
      seats: readSeats(this.ctx.db, live.tableId, live.sessionId),
      waiting: readWaiting(this.ctx.db, live.tableId, live.sessionId),
      caller_user_id: this.ctx.tables.settings(live.tableId).caller_user_id,
      referee: role === 'referee' ? await this.refereeFor(live) : null,
      start_hour: live.view.start_hour ?? null,
      ...(role === 'referee' ? { started_unread: game?.record.started_unread === true } : {}),
      arrival: live.arrival,
      ruleset: live.ruleset,
      max_party_size: this.ctx.engine.maxPartySize,
      ...(refereed
        ? {}
        : {
            last_standing: lastStanding(live.view),
            door_marks: discoveredDoors(live.view.explored, game?.record.door_marks),
          }),
    };
  }

  /**
   * Builds the game state for one reader, or `null` in the lobby.
   *
   * @param tableId - The table ID.
   * @param role - The reader's role.
   */
  async stateFor(tableId: string, role: Role): Promise<GameState | null> {
    const live = await this.current(tableId);
    if (live === null) return null;
    await this.refreshLegal(live);
    return this.project(live, role);
  }

  /**
   * Sends the game state to every connection of the table, each with its role's projection. The caller holds the
   * table's lock, so the messages go out in the order of the changes.
   *
   * @param tableId - The table ID.
   */
  async pushStateLocked(tableId: string): Promise<void> {
    const live = await this.current(tableId);
    // Campaign choices and both projections use the same commands.
    if (live) await this.refreshLegal(live);
    if (this.ctx.campaigns) await this.ctx.campaigns.refresh(tableId, live, true);
    this.ctx.activities.review(tableId, live);
    this.orderQuestions.review(tableId, live);
    if (live === null) {
      this.ctx.hub.broadcast(tableId, { type: 'game', game: null });
      return;
    }
    const player = await this.project({ ...live, referee: null, refereeRevision: -1 }, 'player');
    let referee: GameState | null = null;
    if (this.ctx.hub.hasReferee(tableId)) {
      try {
        referee = await this.project(live, 'referee');
      } catch (error) {
        this.ctx.log.warn({ err: error, table: tableId }, 'could not read the referee view');
      }
    }
    this.ctx.hub.send(tableId, ({ role }) => {
      if (role === 'referee') return referee === null ? null : { type: 'game', game: referee };
      return { type: 'game', game: player };
    });
  }

  /**
   * Sends the game state to every connection of the table, after the work already queued for the table.
   *
   * @param tableId - The table ID.
   */
  broadcastState(tableId: string): void {
    void this.locked(tableId, async () => {
      await this.pushStateLocked(tableId);
      await this.battle.pushLocked(tableId);
      await this.tactical.pushLocked(tableId);
    }).catch((error: unknown) =>
      this.ctx.log.warn({ err: error, table: tableId }, 'could not send the game state'),
    );
  }

  /**
   * Makes a user's connections reconnect, so they receive a snapshot for their new role.
   *
   * @param tableId - The table ID.
   * @param userId - The user ID.
   */
  resyncUser(tableId: string, userId: string): void {
    this.ctx.hub.reconnectUser(tableId, userId);
  }

  /**
   * Starts a game from the roster.
   *
   * @param tableId - The table ID.
   * @param user - The person who starts it. The answer is the game state for their role.
   * @param request - The adventure and options.
   */
  async start(tableId: string, user: User, request: StartGameRequest): Promise<GameState> {
    return this.locked(tableId, async () => {
      this.ctx.tables.requireLobby(tableId);
      // The lobby that the person started from may have given way to a game, which has ended by now.
      this.checkNumber(tableId, request.game_number);
      const refereed = this.ctx.tables.isRefereed(tableId);
      if (!refereed) {
        // A person who chooses the seed can play the same game twice and know what comes.
        if (request.seed !== undefined && !this.ctx.config.allowGameSeeds) {
          throw new ApiError(
            'validation_error',
            "This server doesn't accept a seed when a game with no referee begins. To allow one for tests, the server host sets `BXVTT_ALLOW_GAME_SEEDS` to `true`.",
            {
              reason: 'seed_not_allowed',
              errors: [{ path: ['seed'], message: 'Not allowed on this server.' }],
            },
          );
        }
        // The game took its adventure and its name when it was created.
        const own = strOrNull(this.ctx.tables.row(tableId) ?? {}, 'adventure_id');
        if (request.adventure_id !== own) notFound('adventure', request.adventure_id);
      }
      await this.requireEngine();
      const roster = this.ctx.tables.roster(tableId);
      if (roster.length === 0) throw new ApiError('roster_empty', 'The party has no characters.');
      if (!refereed) {
        // The person may have left while the request waited for the lock, and a character they left has no player.
        this.ctx.tables.requireMember(tableId, user);
        if (!roster.some((entry) => entry.owner_user_id === user.id))
          throw new ApiError('forbidden', 'You have no character in the party.');
      }
      let adventure = await this.ctx.adventures.resolve(tableId, request.adventure_id);
      // The game plays by the table's stored ruleset, which bxapi fixes for the session.
      const { ruleset } = this.ctx.tables.settings(tableId);
      const body = (bxapiId: string) => ({
        adventure_id: bxapiId,
        character_ids: roster.map((entry) => entry.character_id),
        ...(request.name === undefined ? {} : { name: request.name }),
        ruleset,
        ...(request.seed === undefined ? {} : { seed: request.seed }),
      });
      // The game service can refuse an adventure it accepted before, such as after an update of its rules engine.
      // The server host fixes an adventure that came with the server, and the author fixes an uploaded one.
      const included =
        request.adventure_id.startsWith('sample:') || request.adventure_id.startsWith('builtin-');
      const refused = included ? REFUSED_DOCUMENT.serverAdventure : REFUSED_DOCUMENT.uploadedAdventure;
      // The people in a game with no referee can choose no other adventure for it.
      const gameSource = refereed
        ? null
        : included
          ? 'included'
          : (this.ctx.personalAdventures.sourceOf(tableId) ?? 'added');
      // A session start also fails for a character that the game service now refuses. That message passes through.
      // In a game with no referee it passes only when it starts with the character or the party, because a message
      // that only quotes one of the words can describe a room that the party hasn't found.
      const aboutAdventure = (detail: string) => !pointsAtParty(detail, refereed);
      let session: SessionInfo;
      try {
        session = await this.ctx.bxapi.post<SessionInfo>('/v1/sessions', body(adventure.bxapiId));
      } catch (error) {
        const lostSample =
          request.adventure_id.startsWith('sample:') &&
          error instanceof BxapiProblem &&
          error.code === 'not_found' &&
          error.body.resource === 'adventure';
        if (!lostSample)
          throw toDocumentError(error, refused, {
            passNotFound: true,
            appliesTo: aboutAdventure,
            gameSource,
          });
        adventure = await this.ctx.adventures.resolve(tableId, request.adventure_id, true);
        session = await callBxapiWithDocument(
          () => this.ctx.bxapi.post<SessionInfo>('/v1/sessions', body(adventure.bxapiId)),
          refused,
          { passNotFound: true, appliesTo: aboutAdventure, gameSource },
        );
      }
      if (!refereed) await this.setStartingWidth(tableId, session.id);
      let view: PlayerView;
      try {
        view = await callBxapi(() =>
          this.ctx.bxapi.get<PlayerView>(`/v1/sessions/${encodeURIComponent(session.id)}/view`),
        );
      } catch (error) {
        // The table never recorded the session, so nothing else would delete it.
        await this.discardSession(session.id);
        throw error;
      }
      const { seats: owned, matchedByOrder } = seatsFromRoster(roster, view);
      // In a game with no referee, a person who left before the start has left their characters with no player.
      const seats = refereed
        ? owned
        : owned.map((seat) =>
            seat.user_id !== null && this.ctx.tables.roleOf(tableId, seat.user_id) === null
              ? { ...seat, user_id: null }
              : seat,
          );
      if (!matchedByOrder) {
        this.ctx.log.warn(
          { table: tableId, session: session.id },
          'party order differs from the roster; seats matched by name',
        );
      }
      writeSeats(this.ctx.db, tableId, session.id, seats);
      clearLeftGame(this.ctx.db, tableId);
      const baseRecord: GameRecord = {
        adventure_id: request.adventure_id,
        adventure_name: session.adventure_name,
        started_at: now(),
        mode: session.mode,
        ended: session.ended,
        sessions: [session.id],
        started_on: request.adventure_id,
      };
      this.ctx.db.transaction(() => {
        // A game that starts on an unread dungeon ends its being unread, in the same transaction that records the
        // game, and the referees' browsers learn it started so.
        const startedUnread = this.ctx.adventures.markStarted(tableId, request.adventure_id);
        const record: GameRecord = { ...baseRecord, ...(startedUnread ? { started_unread: true } : {}) };
        this.ctx.tables.setGame(tableId, { sessionId: session.id, record });
        this.ctx.db.run(
          'INSERT INTO table_sessions (table_id, session_id, restored_from, created_at) VALUES (?, ?, NULL, ?)',
          tableId,
          session.id,
          now(),
        );
        const settings = this.ctx.tables.settings(tableId);
        const firstOwner = seats.find((seat) => seat.user_id !== null)?.user_id ?? null;
        if (refereed && settings.caller_user_id === null && firstOwner !== null) {
          this.ctx.db.run('UPDATE tables SET caller_user_id = ? WHERE id = ?', firstOwner, tableId);
        }
      });
      const live = await this.load(tableId, session.id);
      this.ctx.tables.notePlayed(tableId, user.id);
      this.ctx.log.info({ table: tableId, session: session.id }, 'game started');
      this.ctx.feed.system(tableId, user.id, 'game_started', {
        session_id: session.id,
        adventure_name: session.adventure_name,
        // The adventure's text for the players, from the player view, never from the adventure document.
        adventure_description: live.view.adventure_description,
      });
      this.announceStart(tableId, session.adventure_name);
      this.ctx.tables.broadcastTable(tableId);
      await this.pushStateLocked(tableId);
      await this.battle.pushLocked(tableId);
      await this.tactical.pushLocked(tableId);
      return this.project(live, this.ctx.tables.roleOf(tableId, user.id) ?? 'player');
    });
  }

  announceStart(tableId: string, name: string) {
    this.ctx.hub.broadcast(tableId, {
      type: 'notice',
      code: 'game_started',
      detail: `${name} has begun.`,
    });
  }

  /**
   * Sets the marching width that a game with no referee starts with, before anyone receives the game it applies to, so
   * nobody sees the game without it and the feed has no line for it. A width that isn't set never stops the start, or
   * the command that made a party of one grow.
   *
   * @param tableId - The table ID, for the log.
   * @param sessionId - The session.
   * @returns bxapi's outcome with the player view, or `null` when the width isn't set.
   */
  private async setStartingWidth(tableId: string, sessionId: string): Promise<CommandOutcome | null> {
    const command: Command = { command_type: 'set_party_columns', columns: STARTING_COLUMNS };
    const about = { table: tableId, session: sessionId };
    try {
      const outcome = await this.ctx.bxapi.request<CommandOutcome>(
        'POST',
        `/v1/sessions/${encodeURIComponent(sessionId)}/commands`,
        { rawBody: JSON.stringify(command), query: { include: 'view' }, idempotencyKey: randomUUID() },
      );
      if (outcome.accepted) return outcome;
      // bxapi accepts no width above the number of members, so it refuses this one for a party of one.
      const { rejections } = outcome;
      this.ctx.log.info({ ...about, rejections }, 'bxapi refused the starting marching width');
    } catch (error) {
      this.ctx.log.warn({ ...about, err: error }, 'could not set the starting marching width');
    }
    return null;
  }

  /**
   * Sets the starting width once a party of one has grown, as when a person alone hires a retainer, because bxapi
   * refuses it for one member. A width in numbers stays. **As the space allows** is `null` whether or not someone chose
   * it, so it changes. The caller holds the table's lock.
   *
   * @param live - The game, before the server applies the outcome.
   * @param outcome - bxapi's outcome of the command that may have added a member.
   * @returns The outcome, with the revision and the player view after the width when the server set it.
   */
  private async widenGrownParty(live: LiveGame, outcome: CommandOutcome): Promise<CommandOutcome> {
    const { view } = outcome;
    const grew = outcome.accepted && live.view.party.length === 1 && (view?.party.length ?? 0) > 1;
    if (!grew || view?.party_columns != null || this.ctx.tables.isRefereed(live.tableId)) return outcome;
    const widened = await this.setStartingWidth(live.tableId, live.sessionId);
    if (widened?.view === undefined) return outcome;
    return { ...outcome, revision: widened.revision, view: widened.view };
  }

  /**
   * Ends the game and returns the table to its lobby. The saves stay in bxapi, so a referee can restore one later.
   * The session goes, because nothing can play it again and bxapi stores a full copy of it.
   *
   * @param tableId - The table ID.
   * @param user - The referee.
   * @param madeFor - The number of the game that the referee ended.
   * @throws ApiError `revision_conflict` when the table has another game by now.
   */
  async end(tableId: string, user: User, madeFor: number): Promise<void> {
    await this.lockedOrder(tableId, user.id, madeFor, async () => {
      const game = this.ctx.tables.game(tableId);
      if (game === null) throw new ApiError('no_game', 'No game is in progress at this table.');
      const lasting = !!(this.ctx.campaigns && this.ctx.tables.row(tableId)?.campaign_id);
      if (lasting) await this.saves.returnToLobby(tableId, user);
      else {
        this.ctx.tables.setGame(tableId, null);
        if (this.ctx.campaigns) this.ctx.db.run('UPDATE tables SET apart_from=NULL WHERE id=?', tableId);
        this.ctx.db.run('DELETE FROM declarations WHERE table_id = ?', tableId);
        this.ctx.db.run('DELETE FROM tactical_declarations WHERE table_id = ?', tableId);
        clearLeftGame(this.ctx.db, tableId);
      }
      this.live.delete(tableId);
      // Nothing plays the ended session any more. Its saves stay, so a referee can still restore them.
      await this.ctx.janitor.retireSessionsLocked(tableId);
      if (!lasting) this.ctx.feed.system(tableId, user.id, 'game_ended', { session_id: game.sessionId });
      this.ctx.hub.broadcast(tableId, {
        type: 'notice',
        code: 'game_ended',
        detail: 'The referee ended the game.',
      });
      this.ctx.tables.broadcastTable(tableId);
      await this.pushStateLocked(tableId);
      this.ctx.hub.broadcast(tableId, { type: 'declarations', declarations: null });
      await this.tactical.pushLocked(tableId);
    });
  }

  /**
   * Moves the table to a session that a save restored, and tells everyone.
   *
   * @param tableId - The table ID.
   * @param session - The new session.
   * @param restoredFrom - The save ID.
   * @param user - The person who restored it.
   * @param record - The adventure facts to record for the new session.
   * @param parts - What the server read of the new session, so that nothing can fail between the old game and the new.
   * @param signInId - The sign-in of the browser that asked, or `null` when the server doesn't know it.
   */
  async moveToRestoredLocked(
    tableId: string,
    session: SessionInfo,
    restoredFrom: string | null,
    user: User,
    record: Omit<GameRecord, 'mode' | 'ended' | 'started_at'>,
    parts: SessionParts,
    signInId: string | null = null,
    commit?: () => void,
    after?: () => Promise<SessionParts>,
  ): Promise<LiveGame> {
    const replaced = this.ctx.tables.game(tableId)?.sessionId;
    this.ctx.db.transaction(() => {
      commit?.();
      this.ctx.tables.setGame(tableId, {
        sessionId: session.id,
        record: { ...record, mode: session.mode, ended: session.ended, started_at: now() },
      });
      this.ctx.db.run(
        'INSERT INTO table_sessions (table_id, session_id, restored_from, created_at, campaign_id, run) VALUES (?, ?, ?, ?, ?, ?)',
        tableId,
        session.id,
        restoredFrom,
        now(),
        session.campaign?.id ?? null,
        session.campaign?.run ?? null,
      );
      this.ctx.db.run('DELETE FROM declarations WHERE table_id = ?', tableId);
      this.ctx.db.run('DELETE FROM tactical_declarations WHERE table_id = ?', tableId);
    });
    if (after) parts = await after();
    const live = this.hold(tableId, session.id, this.ctx.tables.gameNumber(tableId), parts);
    this.ctx.tables.notePlayed(tableId, null);
    // The session the restore replaced is unreachable now. Its saves are documents of their own, so they stay.
    await this.ctx.janitor.retireSessionsLocked(tableId);
    if (replaced !== undefined && this.ctx.tables.isUnreadable(tableId, replaced)) {
      const { name } = this.ctx.tables.detail(tableId, 'player');
      this.ctx.log.warn(
        { table: tableId, session: replaced },
        `The game service can't read session ${replaced} of “${name}” (${tableId}). The server left it there and moved the game to a restored save.`,
      );
    }
    const refereed = this.ctx.tables.isRefereed(tableId);
    // Nobody else hears of what a person who plays alone did, so the sentence names nobody.
    const alone = !refereed && this.ctx.tables.members(tableId).length < 2;
    const name = alone ? null : personName(this.ctx, user.id);
    this.ctx.hub.broadcast(
      tableId,
      {
        type: 'notice',
        code: 'game_restored',
        detail: this.ctx.tables.words(
          tableId,
          'The referee restored a save.',
          name === null ? 'Save restored' : `${name} restored a save.`,
        ),
      },
      // A person who plays alone sees the restore happen in the browser that asked for it.
      alone ? signInId : null,
    );
    this.ctx.tables.broadcastTable(tableId);
    await this.pushStateLocked(tableId);
    await this.battle.pushLocked(tableId);
    await this.tactical.pushLocked(tableId);
    return live;
  }

  /** Checks the same order and player view as a purchase, without opening a question or spending anything. */
  async previewPayment(tableId: string, user: User, request: PaymentPreviewRequest): Promise<PaymentPreview> {
    const { command } = request;
    if ('source' in command)
      throw new ApiError('referee_required', "Only a referee can set a command's source.");
    const entry = await callBxapi(() => this.catalog.find(command.command_type));
    if (entry === null) throw new ApiError('unknown_command', 'Unknown action.');
    return this.lockedOrder(
      tableId,
      user.id,
      request.game_number,
      async () => {
        const live = await this.require(tableId);
        this.checkRevision(live, request.expected_revision, user.id, false);
        this.checkPermission(live, user, 'player', entry, command);
        const unseen = rawFeatureId(command) ?? unseenGoods(command, live.view);
        if (unseen !== null) return { rejections: [unseen], payers: [], payments_cp: [], item_ids: [] };
        return this.priceLocked(live, command);
      },
      false,
    );
  }

  /** bxapi tries the command on a copy of the game, including any price in goods. */
  private priceLocked(live: LiveGame, command: Command): Promise<PaymentPreview> {
    return callBxapi(() =>
      this.ctx.bxapi.post<PaymentPreview>(
        `/v1/sessions/${encodeURIComponent(live.sessionId)}/payment/preview`,
        command,
      ),
    );
  }

  /**
   * Sends a member's command through the permission check and the pipeline.
   *
   * @param tableId - The table ID.
   * @param user - The sender.
   * @param role - The sender's role.
   * @param request - The command and the expected revision.
   * @param requestId - The request ID, for bxapi's log.
   * @param signInId - The sign-in of the sender's browser, for the notice of a walk.
   * @param question - The question that the friend answers, if any.
   */
  async command(
    tableId: string,
    user: User,
    role: Role,
    request: CommandRequest,
    requestId: string,
    signInId: string | null = null,
    question: OpenQuestion | null = null,
  ): Promise<CommandResult> {
    if (!question?.payment) this.ctx.away.ordered(tableId, user.id);
    const command = request.command;
    const entry = await callBxapi(() => this.catalog.find(command.command_type));
    if (entry === null) {
      throw new ApiError('unknown_command', 'Unknown action.', {
        command_type: command.command_type,
      });
    }
    const { class: commandClass } = commandOrders(entry, this.ctx.tables.isRefereed(tableId));
    if (commandClass === 'battle') {
      throw new ApiError(
        'use_declarations',
        entry.command_type === OPEN_TACTICAL_ROUND
          ? 'Declare for each party member, then open the round.'
          : 'Declare actions for the round first.',
      );
    }
    // A referee command is refused below whatever it holds. Every command's `source` is the issuer note, and since
    // osrlib 2.19.0 `heal_member` states the kind of healing in `healing_source` instead.
    if (role !== 'referee' && commandClass !== 'referee' && 'source' in command) {
      throw new ApiError('referee_required', "Only a referee can set a command's source.");
    }
    return this.lockedOrder(tableId, user.id, request.game_number, async () => {
      const live = await this.require(tableId);
      const { expected_revision: expected } = request;
      const late = expected !== undefined && expected !== live.revision;
      // Two people pressed at once, and the other's act came first. The game hasn't judged this one, so it does now. A step
      // of a walk is for the square that the last step reached.
      const fits =
        late &&
        !question?.payment &&
        !this.ctx.tables.isRefereed(tableId) &&
        request.walk === undefined &&
        this.crossed.stillFits(live, expected, entry, command);
      if (!fits) this.checkRevision(live, expected, user.id);
      if (question !== null) this.orderQuestions.require(tableId, user.id, question.id);
      const forUserId = this.checkPermission(live, user, role, entry, command);
      const unseen = role === 'referee' ? null : (rawFeatureId(command) ?? unseenGoods(command, live.view));
      const walk = this.ctx.tables.isRefereed(tableId) ? undefined : request.walk;
      if (walk !== undefined) {
        if (!WALK_COMMANDS.includes(command.command_type)) throw invalidWalk();
        this.ctx.activities.step(live, user, walk, signInId);
      }
      let rejections = unseen === null ? [] : [unseen];
      let pending: string | null = null;
      if (
        unseen === null &&
        !this.ctx.tables.isRefereed(tableId) &&
        PaymentCommandType.safeParse(command.command_type).success
      ) {
        const price = await this.priceLocked(live, command);
        rejections = price.rejections;
        if (rejections.length > 0) await this.refusals.share(live, user.id, command, entry, rejections);
        else
          pending = this.orderQuestions.payment(
            live,
            user,
            command,
            price,
            question?.payment ? question : null,
          );
      }
      if (pending !== null || rejections.length > 0) {
        return {
          ...(pending === null ? {} : { pending_payment: pending }),
          accepted: false,
          rejections,
          events: [],
          messages: [],
          mode: live.mode,
          ended: live.ended,
          revision: live.revision,
          game: await this.project(live, role),
        };
      }
      const taken = await this.saves.captureLocked(live, command.command_type);
      try {
        const outcome = await this.widenGrownParty(
          live,
          await this.executeLocked(live, command, requestId, user.id),
        );
        if (outcome.accepted) {
          this.orderQuestions.given(tableId, command);
          if (!this.ctx.tables.isRefereed(tableId)) this.crossed.note(live, entry, command, outcome.revision);
        }
        const marked =
          !outcome.accepted &&
          this.markDoors(live, (marks) => markRefusedDoor(marks, live.view, command, outcome.rejections));
        if (!outcome.accepted) {
          if (walk !== undefined) this.ctx.activities.end(tableId, user.id);
          await this.refusals.share(live, user.id, command, entry, outcome.rejections);
        }
        if (
          outcome.accepted &&
          command.command_type === ENROL_RECRUIT &&
          !this.ctx.tables.isRefereed(tableId)
        )
          this.seatRecruit(live, user, outcome);
        const result = await this.settleLocked(live, role, outcome, {
          userId: user.id,
          commandType: command.command_type,
          class: commandClass,
          // The feed names the same member at every table: the one who acts, and not one who takes the treasure.
          actorId: memberOf(command, commandOrders(entry, true).member_field ?? 'character_id') ?? null,
          forUserId,
          ...(walk === undefined ? {} : { walkId: walk.id }),
          taken,
        });
        // A refusal changes nothing else, so nobody else hears of it by themselves.
        if (marked) await this.pushStateLocked(tableId);
        return result;
      } finally {
        await this.saves.releaseLocked(taken);
      }
    });
  }

  /**
   * Gives the character that `enrol_recruit` added to the person who sent it. The game service holds one recruit for the
   * whole party and doesn't know who asked. The seat is on record before the server applies the outcome, so nobody ever
   * receives a game or a feed entry in which the new character has no player. No stored character stands behind them.
   *
   * @param live - The game.
   * @param user - The person who sent the command.
   * @param outcome - The accepted outcome, with the new member's ID in its `member_added` event.
   */
  private seatRecruit(live: LiveGame, user: User, outcome: CommandOutcome): void {
    const added = outcome.events.find((event) => event.event_type === 'member_added');
    if (added === undefined) return;
    appendSeat(this.ctx.db, live.tableId, live.sessionId, {
      member_id: added.character_id,
      name: added.name,
      // A person can leave the game while bxapi answers, and then nobody plays the character.
      user_id: this.ctx.tables.roleOf(live.tableId, user.id) === null ? null : user.id,
      character_id: null,
      player_character: true,
    });
  }

  /**
   * Applies bxapi's outcome of a command and answers the sender in their role's terms. An accepted command reaches
   * the table as {@link afterAcceptedLocked} describes. The caller holds the table's lock.
   *
   * @param live - The game, which this updates in place.
   * @param role - The sender's role, which decides the copy of the events and the game they get.
   * @param outcome - bxapi's outcome.
   * @param meta - Who sent the command and its class.
   */
  private async settleLocked(
    live: LiveGame,
    role: Role,
    outcome: CommandOutcome,
    meta: CommandMeta,
  ): Promise<CommandResult> {
    // Read now, because an accepted command moves the game on, and a companion may have left with it.
    const previous = live.view;
    if (outcome.accepted) {
      await this.afterAcceptedLocked(live, outcome, meta);
    } else if (outcome.view !== undefined) {
      live.view = outcome.view;
    }
    const projected =
      role === 'referee'
        ? { events: outcome.events, messages: outcome.messages }
        : playerEvents(outcome.events, outcome.messages, ...partyTests(previous, live.view));
    return {
      accepted: outcome.accepted,
      // osrlib refuses a target that the player view doesn't list as it refuses an ID that doesn't exist, and
      // a rejection names only what the command named, so a player's copy is bxapi's.
      rejections: outcome.rejections,
      events: projected.events,
      messages: projected.messages,
      mode: outcome.mode,
      ended: outcome.ended,
      revision: outcome.revision,
      game: await this.project(live, role),
    };
  }

  /**
   * Refuses a request that acted on an older state of the game than the one the server holds.
   *
   * @param live - The game.
   * @param expected - The revision the sender acted on, if it said.
   * @param userId - The sender.
   * @param tell - Whether the sender hears about the conflict on every screen of theirs.
   * @throws ApiError `revision_conflict` when the game has moved on.
   */
  checkRevision(live: LiveGame, expected: number | undefined, userId: string, tell = true): void {
    if (expected === undefined || expected === live.revision) return;
    this.refuseLate(live, expected, userId, tell);
  }

  /**
   * Refuses a request that was made for an earlier state of the game.
   *
   * @param live - The game.
   * @param expected - The revision that the sender acted on.
   * @param userId - The sender.
   * @param tell - Whether the sender gets a notice too.
   * @throws ApiError `revision_conflict`.
   */
  refuseLate(live: LiveGame, expected: number, userId: string, tell = true): never {
    if (tell) this.notifyConflict(live.tableId, userId);
    const first = this.ctx.tables.isRefereed(live.tableId)
      ? null
      : firstToAct(this.ctx, live, expected, userId);
    throw new ApiError('revision_conflict', this.changedFirst(live.tableId), {
      revision: live.revision,
      ...(first === null ? {} : { acted_first: first }),
    });
  }

  /**
   * Adds a character to the game in progress at a table with a referee. bxapi adds a copy of the stored character, and the new member's seat
   * goes to the character's owner. The outcome is a command's: a refusal from bxapi comes back with
   * `accepted: false`, and nothing changes. An accepted add reaches the table as any accepted command does, with the
   * new member in each role's game state and a `member_added` entry in the feed.
   *
   * A referee may add a character from the table's roster, in any mode bxapi allows. Each sender may add one of
   * their own stored characters, which goes on the roster when bxapi accepts it, with no offer in the feed. A player
   * may add only their own character, and only in `town`. `add_member` is a referee command, so the server sends it
   * for the player after these checks.
   *
   * @param tableId - The table ID.
   * @param user - The sender.
   * @param role - The sender's role.
   * @param request - The character and the expected revision.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `not_found` when the character is neither the sender's own nor, for a referee, on the roster,
   *   `forbidden` when a player adds outside town or the roster is full, `duplicate_character` when the character is
   *   already in the game, and `party_invalid` when the party is full.
   */
  async addMember(
    tableId: string,
    user: User,
    role: Role,
    request: AddMemberRequest,
    requestId: string,
  ): Promise<CommandResult> {
    this.ctx.away.ordered(tableId, user.id);
    return this.lockedOrder(tableId, user.id, request.game_number, async () => {
      const live = await this.require(tableId);
      this.checkRevision(live, request.expected_revision, user.id);
      const owned = this.ctx.characters.owned(request.character_id, user.id, tableId);
      const listed = this.ctx.tables
        .roster(tableId)
        .find((item) => item.character_id === request.character_id);
      // A player names only their own character, so another's reads as one that doesn't exist.
      const entry = role === 'referee' || owned !== null ? listed : undefined;
      if (entry === undefined && owned === null) notFound('character', request.character_id);
      if (role !== 'referee' && live.mode !== 'town') {
        throw new ApiError('forbidden', `You can't add a party member ${sessionModeWhen(live.mode)}.`);
      }
      const name = entry?.name ?? (owned === null ? '' : str(owned, 'name'));
      if (entry === undefined) this.ctx.tables.checkRosterRoom(tableId);
      const where = whereabouts(this.ctx.db, tableId, live.sessionId, { id: request.character_id, name });
      if (where !== null) {
        throw new ApiError(
          'duplicate_character',
          where === 'waiting' ? waitsInTown(name) : `${name} is already in the party.`,
        );
      }
      let outcome: CommandOutcome;
      try {
        outcome = await this.postLocked(
          live,
          'members',
          JSON.stringify({ character_id: request.character_id }),
          requestId,
          user.id,
        );
      } catch (error) {
        if (error instanceof ApiError && error.code === 'party_invalid') {
          throw tooManyPeople('add_member');
        }
        throw error;
      }
      if (outcome.accepted) {
        const ownerId = entry?.owner_user_id ?? user.id;
        if (entry === undefined) this.ctx.tables.addRosterEntry(tableId, request.character_id, user.id);
        const added = outcome.events.find((event) => event.event_type === 'member_added');
        if (added !== undefined) {
          appendSeat(this.ctx.db, tableId, live.sessionId, {
            member_id: added.character_id,
            name: added.name,
            user_id: this.ctx.tables.roleOf(tableId, ownerId) === null ? null : ownerId,
            character_id: request.character_id,
            player_character: true,
          });
        }
      }
      const result = await this.settleLocked(live, role, outcome, {
        userId: user.id,
        commandType: 'add_member',
        class: 'referee',
        actorId: null,
      });
      // The roster says which entries are in the game now.
      if (outcome.accepted) this.ctx.tables.broadcastTable(tableId);
      return result;
    });
  }

  /**
   * Takes a member out of the party for good at a table with a referee, with bxapi's `remove_member`, and gives what they carry to `give_to`.
   * The seat goes with the member, and the member's roster entry is marked as having left the game. A referee may
   * remove any member, in any mode bxapi allows. A player may remove only a player character in their own seat, in
   * `town`, or in `exploring` when the member is dead, and the body of a retainer or a companion whose orders they
   * gave. A living retainer goes with `dismiss_retainer`, which settles what they're owed. `remove_member` is a referee
   * command, so the server sends it for the player after these checks. bxapi checks `give_to`, the mode, and the last
   * member standing.
   *
   * @param tableId - The table ID.
   * @param user - The sender.
   * @param role - The sender's role.
   * @param memberId - The member who leaves.
   * @param request - Who takes the belongings, and the expected revision.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `forbidden` when a player names a member who isn't theirs to remove, or removes one in a mode
   *   they may not.
   */
  async removeMember(
    tableId: string,
    user: User,
    role: Role,
    memberId: string,
    request: RemoveMemberRequest,
    requestId: string,
  ): Promise<CommandResult> {
    this.ctx.away.ordered(tableId, user.id);
    return this.lockedOrder(tableId, user.id, request.game_number, async () => {
      const live = await this.require(tableId);
      this.checkRevision(live, request.expected_revision, user.id);
      if (role !== 'referee') this.checkPlayerRemoval(live, user, memberId);
      const command: Command = {
        command_type: 'remove_member',
        character_id: memberId,
        give_to: request.give_to ?? null,
      };
      const outcome = await this.executeLocked(live, command, requestId, user.id);
      return this.settleLocked(live, role, outcome, {
        userId: user.id,
        commandType: 'remove_member',
        class: 'referee',
        actorId: null,
      });
    });
  }

  /**
   * Checks that a player may remove a member: the member is in the player's seat, or is dead and took orders from it,
   * and the party is in town, or exploring with the member dead.
   *
   * @param live - The game.
   * @param user - The player.
   * @param memberId - The member who would leave.
   * @throws ApiError `forbidden` when the player may not.
   */
  private checkPlayerRemoval(live: LiveGame, user: User, memberId: string): void {
    checkMayRemoveMember(this.ctx, live, user, memberId, isDead(live, memberId));
    const unavailable = playerRemovalUnavailable(live, memberId);
    if (unavailable !== null) throw new ApiError('forbidden', unavailable);
  }

  /**
   * Gives a character of a game with no referee to another person in the game, or takes one that nobody plays. A
   * retainer or a companion goes with the character whose orders they follow, because their orders come from its seat.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who gives or takes the character.
   * @param memberId - The party member, a player character.
   * @param toUserId - Who plays the character from now on.
   * @param madeFor - The number of the game that the person acted on, if they said.
   * @returns Every seat after the change.
   */
  async handOver(
    tableId: string,
    user: User,
    memberId: string,
    toUserId: string | null,
    madeFor: number,
  ): Promise<Seat[]> {
    this.ctx.away.ordered(tableId, user.id);
    return this.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.require(tableId);
      const seat = readSeats(this.ctx.db, tableId, live.sessionId).find(
        (each) => each.member_id === memberId,
      );
      if (seat === undefined) notFound('seat', memberId);
      checkMayHandOver(this.ctx, tableId, user, { name: seat.name, playerId: seat.user_id }, toUserId);
      if (seat.user_id !== toUserId) {
        this.ctx.db.run(
          'UPDATE seats SET user_id = ? WHERE table_id = ? AND session_id = ? AND member_id = ?',
          toUserId,
          tableId,
          live.sessionId,
          memberId,
        );
        // The roster names the character's player too, for the next game with the same party.
        this.ctx.db.run(
          `UPDATE roster SET owner_user_id = ? WHERE table_id = ? AND character_id =
             (SELECT character_id FROM seats WHERE table_id = ? AND session_id = ? AND member_id = ?)`,
          toUserId,
          tableId,
          tableId,
          live.sessionId,
          memberId,
        );
        this.ctx.feed.system(tableId, user.id, 'seat_changed', { member_id: memberId, user_id: toUserId });
        this.ctx.tables.broadcastTable(tableId);
        await this.pushStateLocked(tableId);
      }
      return readSeats(this.ctx.db, tableId, live.sessionId);
    });
  }

  /**
   * Words the refusal to delete a character, or take it off the roster, while it is in the party: who takes the
   * member out of the party first, and when. A referee or the member's player retires a living member and removes a
   * dead one. The caller holds the table's lock.
   *
   * @param tableId - The table ID.
   * @param user - The user who asked.
   * @param memberId - The party member the character became.
   * @param name - The character's name.
   * @param nameTable - Whether the request came from outside the table, as a deletion from the home page does, so
   *   the refusal names the table where the character is in the party.
   */
  async inPartyRefusal(
    tableId: string,
    user: User,
    memberId: string,
    name: string,
    nameTable = false,
  ): Promise<string> {
    if (!this.ctx.tables.isRefereed(tableId)) return `${name} is in a party.`;
    const live = await this.require(tableId);
    const tableName = nameTable ? (this.ctx.tables.row(tableId)?.name ?? null) : null;
    const at = typeof tableName === 'string' && tableName.trim() !== '' ? tableName : null;
    const inParty = at === null ? `${name} is in the party.` : `${name} is in the party at ${at}.`;
    const there = at === null ? '' : ' there';
    const referee = this.ctx.tables.roleOf(tableId, user.id) === 'referee';
    if (!referee) {
      const seat = readSeats(this.ctx.db, tableId, live.sessionId).find(
        (candidate) => candidate.member_id === memberId,
      );
      if (seat?.user_id !== user.id) return `${inParty} Ask the referee to remove them.`;
      const unavailable = playerRemovalUnavailable(live, memberId);
      if (unavailable !== null) return `${inParty} ${unavailable}`;
    }
    const dead = isDead(live, memberId);
    return dead
      ? `${inParty} Remove ${name} from the party${there} first.`
      : `${inParty} Retire ${name}${there} first.`;
  }

  /**
   * Checks that a user may send a command. The server calls bxapi as a referee, so bxapi carries out whatever this
   * lets through. Nobody sends a command that bxvtt has no use for (`isOffered`). In a game with no referee, `checkMaySend` decides about every play command, and nobody sends a
   * referee command. At a table with a referee:
   *
   * - A command that a member carries out, or that is about their service, comes from the person who gives the member's
   *   orders (see `orderSeat`).
   * - A party command comes from whoever acts for the party. One that names a member who helps, such as the searcher,
   *   can't name one whose orders only a referee gives.
   * - Ending every turn at once would end the turn of a member the referee orders, so a player can't while one is due.
   * - The temple's patient does nothing, so whoever acts for the party may pay for anyone's healing, and a player may
   *   pay for a member whose orders they give.
   *
   * @param live - The game.
   * @param user - The sender.
   * @param role - The sender's role.
   * @param entry - The command's entry in bxapi's catalog.
   * @param command - The command.
   * @returns The member's player, when the sender stands in for them, or `null`.
   * @throws ApiError when the user may not send it.
   */
  checkPermission(
    live: LiveGame,
    user: User,
    role: Role,
    entry: CatalogOrder,
    command: Command,
  ): string | null {
    if (this.ctx.campaigns && command.command_type === 'resume_adventure' && live.mode !== 'returning')
      throw new ApiError('forbidden', NOT_OFFERED);
    checkOffered(command.command_type, live.view);
    if (role === 'referee') return null;
    const refereed = this.ctx.tables.isRefereed(live.tableId);
    const orders = commandOrders(entry, refereed);
    if (orders.class === 'referee') {
      throw new ApiError('referee_command', 'Only a referee can use that action.', {
        command_type: command.command_type,
      });
    }
    const memberId = memberOf(command, orders.member_field);
    if (orders.class === 'member' && orders.member_field !== null && memberId === undefined) {
      throw new ApiError('validation_error', 'Choose which party member performs this action.', {
        errors: [{ path: ['command', ...orders.member_field.split('.')], message: 'Required.' }],
      });
    }
    if (!refereed) return checkMaySend(this.ctx, live, user, entry, command);
    if (memberId !== undefined) {
      const forParty = entry.command_type === PURCHASE_HEALING || this.endsForParty(live, command, memberId);
      if (forParty && this.controlsParty(live, user)) return null;
      return checkMayOrder(this.ctx, live, user, role, memberId, 'act');
    }
    checkMayActForParty(this.ctx, live, user, role);
    const helperId = memberOf(command, orders.helper_field);
    if (helperId !== undefined) checkHelper(live.view, helperId);
    if (entry.command_type === END_TACTICAL_TURN) {
      for (const endingId of turnsEndedTogether(live.view, live.ruleset)) checkHelper(live.view, endingId);
    }
    return null;
  }

  /**
   * Whether a named `end_tactical_turn` stands in for the one that ends the whole party's turn. A player can't send that
   * one while it would end the turn of a member whom only a referee orders, so whoever acts for the party ends the
   * others' turns by name instead. Delaying a turn stays the choice of the person who gives the member's orders.
   */
  private endsForParty(live: LiveGame, command: Command, memberId: string): boolean {
    if (command.command_type !== END_TACTICAL_TURN || !this.ctx.tables.isRefereed(live.tableId)) return false;
    // bxapi reads values such as `1` and `"true"` as true, so anything but a missing or `false` delay is a delay.
    if (command.delay !== undefined && command.delay !== false) return false;
    return (
      orderSeat(live.view, memberId) !== null &&
      turnsEndedTogether(live.view, live.ruleset).some((id) => orderSeat(live.view, id) === null)
    );
  }

  /** Whether a player acts for the party, as `checkMayActForParty` judges it. */
  private controlsParty(live: LiveGame, user: User): boolean {
    try {
      checkMayActForParty(this.ctx, live, user, 'player');
      return true;
    } catch (error) {
      if (error instanceof ApiError) return false;
      throw error;
    }
  }

  /**
   * Sends a command to bxapi, retrying what is safe to retry. The caller holds the table's lock.
   *
   * The request carries `expected_revision`, so a stale command never applies, and an `Idempotency-Key`, so a
   * retry after a dropped connection gets the first response instead of running twice. A busy session is retried
   * while its revision is unchanged. A revision conflict reloads the game, sends everyone the new state, and
   * fails with `revision_conflict`.
   *
   * @param live - The game.
   * @param command - The command.
   * @param requestId - The request ID, for bxapi's log.
   * @param userId - The sender, who hears about a conflict.
   */
  async executeLocked(
    live: LiveGame,
    command: Command,
    requestId: string,
    userId: string | null,
  ): Promise<CommandOutcome> {
    try {
      return await this.postLocked(live, 'commands', JSON.stringify(command), requestId, userId);
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'party_invalid') throw error;
      throw tooManyPeople(command.command_type);
    }
  }

  /**
   * Sends a body to one of bxapi's routes that take a command's query and answer with its outcome: `commands`, or
   * `members` for a stored character. The caller holds the table's lock. {@link executeLocked} describes the
   * retries.
   *
   * @param live - The game.
   * @param route - The route under the session: `commands` or `members`.
   * @param rawBody - The serialized body.
   * @param requestId - The request ID, for bxapi's log.
   * @param userId - The sender, who hears about a conflict.
   */
  private async postLocked(
    live: LiveGame,
    route: 'commands' | 'members',
    rawBody: string,
    requestId: string,
    userId: string | null,
  ): Promise<CommandOutcome> {
    let key = randomUUID();
    const expected = live.revision;
    const path = `/v1/sessions/${encodeURIComponent(live.sessionId)}/${route}`;
    for (let attempt = 1; ; attempt += 1) {
      const last = attempt >= MAX_ATTEMPTS;
      try {
        return await this.ctx.bxapi.request<CommandOutcome>('POST', path, {
          rawBody,
          query: { include: 'view', visibility: 'referee', expected_revision: expected },
          idempotencyKey: key,
          requestId,
        });
      } catch (error) {
        if (error instanceof BxapiUnreachable) {
          if (!error.maybeApplied || last) throw toApiError(error);
          await sleep(200 * attempt);
          continue;
        }
        if (!(error instanceof BxapiProblem)) throw error;
        if (isMissingSession(error)) throw this.sessionLost(live.tableId, live.sessionId);
        if (isUnreadableSession(error)) throw this.sessionUnreadable(live.tableId, live.sessionId, error);
        switch (error.code) {
          case 'revision_conflict':
            await this.conflictLocked(live, userId);
            throw new ApiError('revision_conflict', this.changedFirst(live.tableId), {
              revision: live.revision,
            });
          case 'session_busy': {
            const info = await callBxapi(() =>
              this.ctx.bxapi.get<SessionInfo>(`/v1/sessions/${encodeURIComponent(live.sessionId)}`),
            );
            if (info.revision !== expected) {
              await this.conflictLocked(live, userId);
              throw new ApiError('revision_conflict', this.changedFirst(live.tableId), {
                revision: live.revision,
              });
            }
            if (last) throw new ApiError('session_busy', this.busy(live.tableId));
            await sleep(250 * attempt);
            continue;
          }
          case 'idempotency_key_in_progress':
          case 'rate_limited':
          case 'database_busy':
          case 'request_timeout':
            if (last) throw new ApiError('session_busy', this.busy(live.tableId));
            await sleep(Math.min(2000, (error.retryAfter ?? 0.25 * attempt) * 1000));
            continue;
          case 'idempotency_key_interrupted': {
            const before = live.revision;
            await this.conflictLocked(live, userId);
            if (live.revision !== before || last) {
              throw new ApiError('session_busy', 'That action was interrupted before it finished.', {
                revision: live.revision,
              });
            }
            key = randomUUID();
            continue;
          }
          default:
            // A stored character that bxapi no longer has is the one `not_found` that can reach here.
            throw toApiError(error, { passNotFound: error.body.resource === 'character' });
        }
      }
    }
  }

  /**
   * Reloads the game after it changed behind the server's back, and sends everyone the new state.
   *
   * @param live - The game, which this updates in place.
   * @param userId - The user whose command lost the race.
   */
  private async conflictLocked(live: LiveGame, userId: string | null): Promise<void> {
    const fresh = await this.load(live.tableId, live.sessionId);
    Object.assign(live, fresh);
    this.live.set(live.tableId, live);
    await this.pushStateLocked(live.tableId);
    await this.battle.pushLocked(live.tableId);
    await this.tactical.pushLocked(live.tableId);
    if (userId !== null) this.notifyConflict(live.tableId, userId);
  }

  /**
   * Why an action that lost a race wasn't applied.
   *
   * @param tableId - The table ID.
   */
  private changedFirst(tableId: string): string {
    return this.ctx.tables.words(tableId, 'The table changed before you acted.', CHANGED_BEFORE);
  }

  /** Why an action has to wait for another one. */
  private busy(tableId: string): string {
    return this.ctx.tables.words(tableId, BUSY.table, BUSY.game);
  }

  private notifyConflict(tableId: string, userId: string): void {
    this.ctx.hub.send(
      tableId,
      () => ({
        type: 'notice',
        code: 'table_changed',
        detail: this.changedFirst(tableId),
      }),
      userId,
    );
  }

  /**
   * Hands the caller's role on when the caller is a player who gives no living member's orders, as the party sets out
   * from town (mmacy/bxvtt#265). A player whose own character died keeps the role while a retainer or a companion still
   * takes their orders. A referee who is the caller chose to run the party and keeps the role. The role goes to the
   * player who orders the first living member in marching order, passing over a member whose player is a referee, or to
   * nobody when no player orders a living member. The player view states the marching order and which
   * members are dead. The feed records the change with no actor, because nobody at the table made it, and everyone
   * receives the table's new settings. It runs under the table's lock, and the game state that follows the command
   * carries the new caller.
   *
   * @param live - The game, after the command that set out.
   */
  private handOffCaller(live: LiveGame): void {
    const { tableId } = live;
    const caller = this.ctx.tables.settings(tableId).caller_user_id;
    if (caller === null || this.ctx.tables.roleOf(tableId, caller) === 'referee') return;
    const seats = readSeats(this.ctx.db, tableId, live.sessionId);
    const living = live.view.party.filter((member) => !member.conditions.includes('dead'));
    const ownersOfLiving = living.flatMap((member) => orderedBy(live.view, seats, member.id) ?? []);
    if (ownersOfLiving.includes(caller)) return;
    const next =
      ownersOfLiving.find((userId) => this.ctx.tables.roleOf(tableId, userId) === 'player') ?? null;
    this.ctx.db.run('UPDATE tables SET caller_user_id = ? WHERE id = ?', next, tableId);
    this.ctx.feed.system(tableId, null, 'caller_changed', { user_id: next });
    this.ctx.tables.broadcastTable(tableId);
  }

  /**
   * Tells the feed who plays each retainer or companion who has just become a player character. The seat went to the
   * person who gave their orders (see `reconcileSeats`), with no actor, because nobody gave it by hand. A character who
   * has just joined isn't one of them, because `member_added` says that.
   *
   * @param live - The game, after the command.
   * @param before - The player view before the command.
   */
  private tellInheritedSeats(live: LiveGame, before: PlayerView): void {
    const known = new Map(
      [...before.party, ...before.companions].map((member) => [
        member.id,
        'kind' in member && member.kind === 'player_character',
      ]),
    );
    for (const seat of readSeats(this.ctx.db, live.tableId, live.sessionId)) {
      if (seat.user_id === null || known.get(seat.member_id) !== false) continue;
      this.ctx.feed.system(live.tableId, null, 'seat_changed', {
        member_id: seat.member_id,
        user_id: seat.user_id,
      });
    }
  }

  /**
   * Applies an accepted command: updates the cached game, the seats, the table summary, the feed, the battle
   * declarations, and the autosaves, and sends everyone the new state. The caller holds the table's lock.
   *
   * @param live - The game, which this updates in place.
   * @param outcome - bxapi's outcome, with the player view.
   * @param meta - Who sent the command and its class.
   */
  async afterAcceptedLocked(live: LiveGame, outcome: CommandOutcome, meta: CommandMeta): Promise<void> {
    const previous = live.view;
    const previousRevision = live.revision;
    const previousMode = live.mode;
    const previousReferee = live.refereeRevision === live.revision ? live.referee : null;
    live.revision = outcome.revision;
    live.mode = outcome.mode;
    live.ended = outcome.ended;
    if (outcome.view !== undefined) live.view = outcome.view;
    live.referee = null;
    learnLabels(live.labels, live.view);
    const forPlayers = playerEvents(outcome.events, outcome.messages, ...partyTests(previous, live.view));
    // The commands of the revision before stay until the server reads this revision's, and every game state that
    // goes out asks again until then.
    await this.refreshLegal(live);
    const rosterChanged = this.reconcileRoster(live.tableId, live.sessionId, live.view, previous);
    this.ctx.tables.notePlayed(live.tableId, meta.userId);
    this.markDoors(live, (marks) => afterDoorEvents(marks, previous, forPlayers.events));
    if (this.recordState(live)) this.ctx.tables.broadcastTable(live.tableId);
    // What the referee does with a member whom only the referee orders reaches the players as a referee command does:
    // through its events alone. The command's type can say what the players don't see, as `prepare_spells` does for a
    // companion who poses as a fighter. The temple's patient doesn't act, and the purchase is the party's.
    const actorId = meta.actorId ?? null;
    // A game with no referee has no such member.
    const refereeActs =
      meta.class === 'referee' ||
      (actorId !== null &&
        this.ctx.tables.isRefereed(live.tableId) &&
        meta.commandType !== PURCHASE_HEALING &&
        (onlyRefereeOrders(previous, actorId) || onlyRefereeOrders(live.view, actorId)));
    const hidden = refereeActs && forPlayers.events.length === 0;
    const xpGained: Record<string, number> = {};
    for (const member of live.view.party) {
      const before = previous.party.find((candidate) => candidate.id === member.id);
      if (before !== undefined && member.xp !== before.xp) xpGained[member.id] = member.xp - before.xp;
    }
    const startHour = live.view.start_hour ?? null;
    // The places the command put on the map for the first time. Both copies carry the same value, from the player
    // view, and the game state takes it before anyone hears of the command.
    const arrival = firstArrival(previous, live.view);
    live.arrival = nextArrival(live.arrival, arrival, live.view);
    const arrivalField = arrival === null ? {} : { arrival };
    // The party's hit points before a command that opened a battle or changed a member's hit points. A client plays
    // the battle's opening from them, as when the monsters' free round is in the same events, and the monsters'
    // account follows each member's reports from them to tell what the member lost. Both copies carry them, from the
    // player view.
    const hitPointsField = forPlayers.events.some(
      (event) => event.event_type === 'battle_started' || event.event_type === 'hit_points_reported',
    )
      ? {
          hit_points_before: Object.fromEntries(
            previous.party.map((member) => [
              member.id,
              { current_hp: member.current_hp, max_hp: member.max_hp },
            ]),
          ),
        }
      : {};
    const confusedTurns = confusedTurnsPlayed(
      { events: outcome.events, actorId },
      { view: previous, referee: previousReferee },
      live.view,
    );
    const confusedTurnsField = confusedTurns.length === 0 ? {} : { confused_turns: confusedTurns };
    // The lock has held the game since before the command, so these are the modes on each side of it alone.
    const modeField =
      previousMode === live.mode ? {} : { mode_change: { from: previousMode, to: live.mode } };
    const dead = [
      ...live.view.party.filter((member) => member.conditions.includes('dead')),
      ...live.view.companions.filter((companion) => companion.dead),
    ];
    const deadField =
      dead.length > 0 && forPlayers.events.some((event) => event.event_type === 'party_reordered')
        ? { dead_members: dead.map((member) => member.id) }
        : {};
    // The events don't say whether the character waits in town, or that a retainer comes back as a player character.
    const goneId = outcome.events.find((event) => event.event_type === 'member_removed')?.character_id;
    const leftField =
      meta.commandType === 'leave_behind' && goneId !== undefined
        ? { waits_in_town: live.view.away.some((character) => character.id === goneId) }
        : {};
    const backId = outcome.events.find((event) => event.event_type === 'member_added')?.character_id;
    const kindBefore =
      meta.commandType === REJOIN
        ? previous.away.find((character) => character.id === backId)?.kind
        : undefined;
    const returnField = kindBefore === undefined ? {} : { returned_from_kind: kindBefore };
    const pending = previous.victory_pending ? null : pendingVictory(live.view, live.ruleset);
    const victoryField = pending === null ? {} : { victory_pending: pending };
    const lastPlace = forPlayers.events.findLast((event) => event.event_type === 'location_entered');
    const homeField =
      lastPlace?.event_type === 'location_entered' && lastPlace.location_kind === 'town'
        ? { dead_on_arrival: dead.map(({ id, name }) => ({ id, name })) }
        : {};
    if (actorId !== null) this.ctx.away.memberActed(live.tableId, actorId);
    const standInField = {
      ...(meta.forUserId == null ? {} : { for_user_id: meta.forUserId }),
      ...(meta.stoodIn === undefined || meta.stoodIn.length === 0 ? {} : { stood_in: meta.stoodIn }),
    };
    const seq = this.ctx.feed.append(live.tableId, {
      userId: meta.userId,
      visibility: hidden ? 'referees' : 'everyone',
      body: {
        kind: 'game',
        command_type: refereeActs ? null : meta.commandType,
        revision: live.revision,
        session_id: live.sessionId,
        events: forPlayers.events,
        messages: forPlayers.messages,
        clock_rounds: live.view.clock_rounds,
        start_hour: startHour,
        names: {
          ...entryNames(forPlayers.events, live.labels, itemNames(live.view, forPlayers.events, previous), {
            view: live.view,
            before: previous,
            dungeons: dungeonNames(live.view),
            actorId: refereeActs ? null : actorId,
          }),
          levels: levelNames(live.view, forPlayers.events),
          towns: townNames(previous, live.view),
        },
        actor_id: refereeActs ? null : actorId,
        xp_gained: xpGained,
        ...arrivalField,
        ...hitPointsField,
        ...confusedTurnsField,
        ...modeField,
        ...deadField,
        ...leftField,
        ...returnField,
        ...victoryField,
        ...homeField,
        ...standInField,
      },
      referee: {
        kind: 'game',
        command_type: meta.commandType,
        revision: live.revision,
        session_id: live.sessionId,
        events: outcome.events,
        messages: outcome.messages,
        clock_rounds: live.view.clock_rounds,
        start_hour: startHour,
        names: {
          ...entryNames(outcome.events, live.labels, itemNames(live.view, outcome.events, previous), {
            view: live.view,
            before: previous,
            dungeons: dungeonNames(live.view),
            actorId,
          }),
          // The referee's copy names the levels from the player view too, so a level the party hasn't reached has
          // no name in either copy.
          levels: levelNames(live.view, outcome.events),
          towns: townNames(previous, live.view),
        },
        actor_id: actorId,
        xp_gained: xpGained,
        ...arrivalField,
        ...hitPointsField,
        ...confusedTurnsField,
        ...modeField,
        ...deadField,
        ...leftField,
        ...returnField,
        ...victoryField,
        ...homeField,
      },
    });
    if (actsForParty(meta.commandType, meta.class) && meta.userId !== null)
      this.ctx.activities.acted(live.tableId, { user_id: meta.userId, seq }, meta.walkId ?? null);
    this.tellInheritedSeats(live, previous);
    // In town the caller keeps the role, because they may be about to add a character. Once the party sets out, the
    // feed tells the hand-off after the command that set out.
    if (previousMode === 'town' && live.mode !== 'town' && !live.ended) this.handOffCaller(live);
    this.battle.afterAcceptedLocked(live, { view: previous, revision: previousRevision });
    await this.tactical.afterAcceptedLocked(live, previous, meta.userId);
    await this.saves.autosaveAfterLocked(live, previous, outcome.events, meta.taken ?? null);
    await this.pushStateLocked(live.tableId);
    await this.battle.pushLocked(live.tableId);
    await this.tactical.pushLocked(live.tableId);
    // The table hears which roster entries are in the game after the game says who is in the party.
    if (rosterChanged) this.ctx.tables.broadcastTable(live.tableId);
  }

  /**
   * Serves the full adventure of the table's game to a referee, with an `ETag`. The adventure doesn't change
   * during a session, so the server reads it from bxapi once per session.
   *
   * @param tableId - The table ID.
   */
  async adventureDocument(tableId: string): Promise<{ etag: string; body: string }> {
    const live = await this.require(tableId);
    const cached = this.adventureCache.get(live.sessionId);
    if (cached !== undefined) return cached;
    const view = await callBxapi(() =>
      this.ctx.bxapi.get<RefereeView>(`/v1/sessions/${encodeURIComponent(live.sessionId)}/referee-view`),
    );
    const body = JSON.stringify(view.adventure);
    const entry = { etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`, body };
    this.adventureCache.set(live.sessionId, entry);
    if (this.adventureCache.size > 100) {
      const oldest = this.adventureCache.keys().next().value;
      if (oldest !== undefined) this.adventureCache.delete(oldest);
    }
    return entry;
  }

  /**
   * Deletes a table: its bxapi saves, sessions, and uploaded adventures, then its rows, and tells its members.
   * It holds the table's lock throughout, so no command, start, or restore queued behind it can create a bxapi
   * session for a table that no longer exists. A failed bxapi deletion is logged, because the table goes either
   * way.
   *
   * @param tableId - The table ID.
   * @param stillWanted - Asked once the lock is held, and the table stays when it answers `true`.
   */
  async deleteTable(tableId: string, stillWanted: () => boolean = () => false): Promise<void> {
    await this.locked(tableId, async () => {
      if (stillWanted()) return;
      if (this.ctx.campaigns) requireIdle(this.ctx, tableId);
      this.live.delete(tableId);
      this.battle.forgetTable(tableId);
      this.tactical.forgetTable(tableId);
      this.ctx.away.forgetTable(tableId);
      this.ctx.activities.forgetTable(tableId);
      this.refusals.forgetTable(tableId);
      this.restores.forgetTable(tableId);
      this.orderQuestions.forgetTable(tableId);
      this.crossed.forgetTable(tableId);
      // A deletion that fails is remembered and tried again later (see BxapiJanitor).
      for (const row of this.ctx.db.all('SELECT id FROM saves WHERE table_id = ?', tableId)) {
        await this.ctx.janitor.remove('save', str(row, 'id'));
      }
      for (const row of this.ctx.db.all(
        'SELECT session_id FROM table_sessions WHERE table_id = ?',
        tableId,
      )) {
        await this.ctx.janitor.remove('session', str(row, 'session_id'));
      }
      await this.ctx.adventures.removeAll(tableId);
      await this.ctx.characters.discardAllReadyMade(tableId);
      if (this.ctx.campaigns) {
        this.ctx.campaigns.forget(tableId);
        this.ctx.db.transaction(() => {
          this.ctx.db.run("UPDATE campaigns SET state='deleting' WHERE table_id=?", tableId);
          this.ctx.db.run('DELETE FROM tables WHERE id = ?', tableId);
        });
        await this.ctx.campaigns.cleanup.sweep();
      } else this.ctx.db.run('DELETE FROM tables WHERE id = ?', tableId);
      this.ctx.rejoin.forgetTable(tableId);
      this.ctx.hub.removeUser(tableId, null, 'table_deleted');
    });
  }

  /**
   * Deletes a bxapi session that the server created but never recorded, after a start or restore failed
   * partway. A failure is logged.
   *
   * @param sessionId - The session ID.
   */
  async discardSession(sessionId: string): Promise<void> {
    await this.ctx.janitor.remove('session', sessionId);
  }

  /**
   * The game clock at one revision of a session, when the server knows it: the clock of the game it holds in
   * memory, at that game's current revision.
   *
   * @param tableId - The table ID.
   * @param sessionId - The session ID.
   * @param revision - The revision.
   * @returns The clock in rounds, or `null`.
   */
  clockAt(tableId: string, sessionId: string, revision: number): number | null {
    const live = this.live.get(tableId);
    if (live === undefined || live.sessionId !== sessionId || live.revision !== revision) return null;
    return live.view.clock_rounds;
  }

  /**
   * The names for the IDs in the events of an older feed entry, from what the server knows of the entry's session
   * now, or `undefined` when the server doesn't hold that session in memory.
   *
   * @param tableId - The table ID.
   * @param sessionId - The entry's session.
   * @param events - The events of the reader's copy.
   */
  namesFor(tableId: string, sessionId: string, events: GameEvent[]): EntryNames | undefined {
    const live = this.live.get(tableId);
    if (live === undefined || live.sessionId !== sessionId) return undefined;
    return {
      ...entryNames(events, live.labels, itemNames(live.view, events), {
        dungeons: dungeonNames(live.view),
      }),
      levels: levelNames(live.view, events),
    };
  }

  /**
   * The names of the levels that the events of an older feed entry name, for an entry of the table's current game,
   * from the player view the server holds: a level's name never changes during a game. `undefined` for an entry of
   * an earlier game, or when the server doesn't hold the game in memory.
   *
   * @param tableId - The table ID.
   * @param sessionId - The entry's session.
   * @param events - The events of the reader's copy.
   */
  levelNamesFor(tableId: string, sessionId: string, events: GameEvent[]): Record<string, string> | undefined {
    const live = this.live.get(tableId);
    const game = this.ctx.tables.game(tableId);
    if (live === undefined || game === null || game.sessionId !== live.sessionId) return undefined;
    const sessions = game.record.sessions ?? [game.sessionId];
    if (!sessions.includes(sessionId)) return undefined;
    return levelNames(live.view, events);
  }

  /**
   * Whether the party's map includes a level, from the game the server holds in memory. A player sees map
   * annotations and pings only on such a level, because anything on another level is the referee's plan.
   *
   * @param tableId - The table ID.
   * @param level - The level.
   * @returns `false` in the lobby or before the server has read the game.
   */
  levelKnown(tableId: string, level: { dungeon_id: string; level_number: number }): boolean {
    const live = this.live.get(tableId);
    if (live === undefined || this.ctx.tables.game(tableId)?.sessionId !== live.sessionId) return false;
    return live.view.explored.some(
      (known) => known.dungeon_id === level.dungeon_id && known.level_number === level.level_number,
    );
  }
}
