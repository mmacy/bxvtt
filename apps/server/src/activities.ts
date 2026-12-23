import type { WebSocket } from 'ws';
import type {
  ActedFirst,
  Activity,
  PersonActivity,
  PlayerView,
  TownPlaceActivity,
  User,
  WalkActivity,
  WalkStep,
} from '@bxvtt/shared/protocol';
import type { Context } from './context';
import { rateLimited } from './auth';
import { ApiError } from './errors';
import { CHANGED_BEFORE } from './game-words';
import { checkHere, personName } from './game/authority';
import type { LiveGame } from './game/service';
import type { Connection } from './hub';
import { RateLimiter } from './util';

/** How long a notice stays when the person's browser doesn't renew it. Each step of a walk renews the walk's notice. */
export const ACTIVITY_MS = 10_000;
/** How often the server looks for notices that nobody renewed and for people who have become away. */
const SWEEP_MS = 1000;
/** How many notices and stops one person may send, over all their tabs. */
const MESSAGES_PER_PERSON = { capacity: 20, windowMs: 10_000 };
/** The most finished walks that the server remembers for one person, to refuse their late steps. */
const WALKS_REMEMBERED = 20;

/** The refusal of a walk to a place that the party doesn't know, or of another command than a step. */
export function invalidWalk(): ApiError {
  return new ApiError('validation_error', 'The request body contains invalid values.', {
    errors: [{ path: ['walk'], message: 'Invalid input' }],
  });
}

/**
 * What a person hears who starts walks or stops them faster than the server allows.
 *
 * @param seconds - The wait.
 */
export function actingTooFast(seconds: number): string {
  return `You're acting too quickly. Wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'}, then try again.`;
}

/** What one person is in the middle of. */
interface Notice {
  activity: Activity;
  /** The session it is about. */
  sessionId: string;
  /** When it ends by itself. */
  until: number;
  /** The walk's ID, or `null` for a place in town. */
  walkId: string | null;
  /** The connection that has the place open, or `null` for a walk, whose steps come over HTTP. */
  socket: WebSocket | null;
  /** The sign-in of the browser that it comes from, or `null` when the server doesn't know it. */
  signInId: string | null;
}

/** Why a walk is over, when another person ended it. */
interface WalkEnd {
  stoppedBy?: string;
  actedFirst?: ActedFirst;
}

/** The notices of one game. */
interface GameNotices {
  now: Map<string, Notice>;
  /** The walks that are over, by person and then by ID. */
  over: Map<string, Map<string, WalkEnd>>;
}

/** Whether the players' view shows the place that a notice names, so that relaying it tells nobody anything. */
function shows(view: PlayerView, activity: Activity): boolean {
  if (activity.kind === 'town_place') {
    return (
      view.mode === 'town' && (activity.service === null || activity.service < view.town_services.length)
    );
  }
  const { location } = view;
  if (view.mode !== 'exploring' || location.kind !== 'dungeon') return false;
  if (location.dungeon_id !== activity.dungeon_id || location.level_number !== activity.level_number)
    return false;
  const level = view.explored.find(
    (each) => each.dungeon_id === activity.dungeon_id && each.level_number === activity.level_number,
  );
  const { to } = activity;
  switch (to.kind) {
    case 'room':
      return level?.areas.some((area) => area.id === to.area_id) === true;
    case 'transition':
      return level?.transitions.some(({ position: [x, y] }) => x === to.x && y === to.y) === true;
    case 'way_out':
      return level?.entrance != null;
    case 'square':
      return level?.cells.some(([x, y]) => x === to.x && y === to.y) === true;
  }
}

/**
 * Tells the people in each game with no referee what the others are in the middle of: a walk, or a place in town. The
 * notices are in memory only. One ends when the person's browser says so, when the person disconnects or goes away, when
 * the game moves on so that it is no longer true, and after {@link ACTIVITY_MS} with no renewal.
 *
 * A walk is a series of ordinary commands that each contain the walk's ID and where it goes. The first one begins the
 * notice. When a walk is over, {@link step} refuses every later command with its ID, so a stopped walk ends even in a
 * browser that ignores the stop. A refereed table has no part in any of this.
 */
export class ActivityService {
  private readonly games = new Map<string, GameNotices>();
  private readonly limiter = new RateLimiter(MESSAGES_PER_PERSON);
  private readonly stopSweep: () => void;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {
    this.stopSweep = ctx.config.clock.every(SWEEP_MS, () => this.sweep());
  }

  /** Stops looking for notices that are over. */
  close(): void {
    this.stopSweep();
  }

  /**
   * What the others in a game are in the middle of.
   *
   * @param tableId - The game.
   * @param userId - The person who asks. Their own notice isn't in the answer.
   */
  others(tableId: string, userId: string): PersonActivity[] {
    return [...(this.games.get(tableId)?.now ?? [])].flatMap(([id, { activity }]) =>
      id === userId ? [] : [{ user_id: id, activity }],
    );
  }

  /**
   * Counts a notice, a new walk, or a stop against its sender's limit.
   *
   * @param tableId - The table.
   * @param userId - The sender.
   * @returns 0 when the message may proceed, or the seconds to wait.
   */
  limit(tableId: string, userId: string): number {
    return this.limiter.take(`${tableId} ${userId}`);
  }

  /**
   * Notes the place in town that a person has open. The server ignores one that isn't true, such as a place that the
   * browser still had open as the party left town.
   *
   * @param connection - The connection that has it open.
   * @param activity - The place, or `null` when the person closed it or their walk is over. It ends only what the same
   *   connection opened, or a walk from the same browser.
   */
  report(connection: Connection, activity: TownPlaceActivity | null): void {
    const { tableId, userId, socket, signInId } = connection;
    if (this.ctx.tables.isRefereed(tableId)) return;
    if (activity === null) {
      const notice = this.games.get(tableId)?.now.get(userId);
      if (notice === undefined) return;
      if (notice.socket === null ? notice.signInId === signInId : notice.socket === socket)
        this.end(tableId, userId);
      return;
    }
    this.ctx.away.update(tableId);
    const live = this.ctx.game.held(tableId);
    if (live === null || !shows(live.view, activity) || this.ctx.away.isAway(tableId, userId)) return;
    this.set(live, userId, { activity, walkId: null, socket, signInId });
  }

  /**
   * Checks a step of a walk before the server sends it to bxapi, and begins or renews the walk's notice. The caller holds
   * the table's lock and has checked that the person may act for the party.
   *
   * @param live - The game.
   * @param user - The walker.
   * @param walk - The walk that the step belongs to.
   * @param signInId - The sign-in of the browser that sent the step.
   * @throws ApiError `walk_stopped` when the walk is over, `forbidden` when the person stepped away,
   *   `validation_error` when the party doesn't know the place, and `rate_limited` after too many new walks.
   */
  step(live: LiveGame, user: User, walk: WalkStep, signInId: string | null): void {
    const { tableId } = live;
    const over = this.games.get(tableId)?.over.get(user.id)?.get(walk.id);
    if (over !== undefined) throw this.refusal(tableId, over);
    this.ctx.away.update(tableId);
    checkHere(this.ctx, tableId, user);
    const activity: WalkActivity = {
      kind: 'walk',
      dungeon_id: walk.dungeon_id,
      level_number: walk.level_number,
      to: walk.to,
    };
    if (!shows(live.view, activity)) {
      this.end(tableId, user.id);
      throw invalidWalk();
    }
    if (this.games.get(tableId)?.now.get(user.id)?.walkId !== walk.id) {
      const wait = this.limit(tableId, user.id);
      if (wait > 0) throw rateLimited(actingTooFast(wait), wait, 'acting_fast');
    }
    this.set(live, user.id, { activity, walkId: walk.id, socket: null, signInId });
  }

  /**
   * Stops a person's walk and tells their browsers who did. Nothing happens when they aren't walking the party.
   *
   * @param tableId - The game.
   * @param byUserId - Who stops it.
   * @param walkerId - The walker.
   */
  stop(tableId: string, byUserId: string, walkerId: string): void {
    const walkId = this.games.get(tableId)?.now.get(walkerId)?.walkId;
    if (walkId == null) return;
    this.end(tableId, walkerId, { stoppedBy: byUserId });
    this.ctx.hub.send(
      tableId,
      () => ({ type: 'walk_stopped', walk_id: walkId, user_id: byUserId }),
      walkerId,
    );
  }

  /**
   * Ends every walk but the one that a command was a step of, after someone acted for the party.
   *
   * @param tableId - The table.
   * @param first - Who acted, and the feed entry of what they did.
   * @param stepOf - The walk that the command was a step of, or `null`.
   */
  acted(tableId: string, first: ActedFirst, stepOf: string | null): void {
    for (const [userId, { walkId }] of [...(this.games.get(tableId)?.now ?? [])])
      if (walkId !== null && walkId !== stepOf)
        this.end(tableId, userId, userId === first.user_id ? {} : { actedFirst: first });
  }

  /**
   * Ends a person's notice, and their walk with it.
   *
   * @param tableId - The table.
   * @param userId - The person.
   * @param why - Who ended the walk, when another person did.
   */
  end(tableId: string, userId: string, why: WalkEnd = {}): void {
    if (this.drop(tableId, userId, why)) this.send(tableId, userId);
  }

  /**
   * Ends the notices that the game has made untrue: the party left the town or the level, a fight began, or the table
   * plays another session or none.
   *
   * @param tableId - The table.
   * @param live - The game now, or `null` when none runs.
   */
  review(tableId: string, live: LiveGame | null): void {
    this.dropWhere(
      tableId,
      (_userId, notice) => notice.sessionId !== live?.sessionId || !shows(live.view, notice.activity),
    );
  }

  /**
   * Ends what a person was doing in a connection that closed: the place it had open, or a walk when it was the last
   * connection of the browser that the steps come from. The person may still be here in another browser.
   *
   * @param connection - The connection, which the hub has removed.
   */
  disconnected({ tableId, userId, socket, signInId }: Connection): void {
    const notice = this.games.get(tableId)?.now.get(userId);
    if (notice === undefined) return;
    const { hub } = this.ctx;
    const over =
      notice.socket === null
        ? (notice.signInId === signInId && !hub.isBrowserOnline(tableId, signInId)) ||
          hub.connectionsOf(tableId, userId) === 0
        : notice.socket === socket;
    if (over) this.end(tableId, userId);
  }

  /**
   * Forgets a table that was deleted.
   *
   * @param tableId - The table.
   */
  forgetTable(tableId: string): void {
    this.games.delete(tableId);
  }

  private refusal(tableId: string, { stoppedBy, actedFirst }: WalkEnd): ApiError {
    const name = stoppedBy === undefined ? null : personName(this.ctx, stoppedBy);
    return new ApiError(
      'walk_stopped',
      actedFirst !== undefined
        ? CHANGED_BEFORE.named
        : name === null
          ? 'The walk stopped.'
          : `${name} stopped the walk.`,
      {
        ...(stoppedBy === undefined ? {} : { stopped_by: stoppedBy }),
        ...(actedFirst === undefined ? {} : { acted_first: actedFirst }),
      },
    );
  }

  private set(live: LiveGame, userId: string, next: Omit<Notice, 'sessionId' | 'until'>): void {
    const { tableId, sessionId } = live;
    const before = this.games.get(tableId)?.now.get(userId);
    // A new walk takes the place of the person's last one, which may still run in another tab.
    if (before !== undefined && before.walkId !== next.walkId) this.drop(tableId, userId);
    const until = this.ctx.config.clock.now() + ACTIVITY_MS;
    this.game(tableId).now.set(userId, { ...next, sessionId, until });
    // The others hear of a renewal only when it says something new.
    if (JSON.stringify(before?.activity) !== JSON.stringify(next.activity)) this.send(tableId, userId);
  }

  /** Takes a notice away and tells nobody. Returns whether there was one. */
  private drop(tableId: string, userId: string, why: WalkEnd = {}): boolean {
    const game = this.games.get(tableId);
    const notice = game?.now.get(userId);
    if (game === undefined || notice === undefined) return false;
    game.now.delete(userId);
    if (notice.walkId !== null) {
      const over = game.over.get(userId) ?? new Map<string, WalkEnd>();
      game.over.set(userId, over.set(notice.walkId, why));
      const [oldest] = over.keys();
      if (over.size > WALKS_REMEMBERED && oldest !== undefined) over.delete(oldest);
    }
    return true;
  }

  private dropWhere(tableId: string, isOver: (userId: string, notice: Notice) => boolean): void {
    const ended = [...(this.games.get(tableId)?.now ?? [])].filter((each) => isOver(...each));
    for (const [userId] of ended) this.drop(tableId, userId);
    if (ended.length > 0) this.send(tableId, null);
  }

  private game(tableId: string): GameNotices {
    let game = this.games.get(tableId);
    if (game === undefined) {
      game = { now: new Map(), over: new Map() };
      this.games.set(tableId, game);
    }
    return game;
  }

  private sweep(): void {
    const now = this.ctx.config.clock.now();
    for (const tableId of this.games.keys())
      this.dropWhere(
        tableId,
        (userId, notice) => notice.until <= now || this.ctx.away.isAway(tableId, userId),
      );
  }

  /** Sends each person what the others are doing. `about` is the one person whose notice changed, who sees no change. */
  private send(tableId: string, about: string | null): void {
    this.ctx.hub.send(tableId, ({ userId }) =>
      userId === about ? null : { type: 'activities', activities: this.others(tableId, userId) },
    );
  }
}
