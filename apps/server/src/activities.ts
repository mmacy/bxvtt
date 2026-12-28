import type { WebSocket } from 'ws';
import type {
  ActedFirst,
  Activity,
  OrdersActivity,
  OrdersRequest,
  PersonActivity,
  PlayerView,
  ReportedActivity,
  User,
  WalkActivity,
  WalkStep,
} from '@bxvtt/shared/protocol';
import { membersOrderedBy, membersTakenWith } from '@bxvtt/shared/protocol';
import type { Context } from './context';
import { rateLimited } from './auth';
import { ApiError } from './errors';
import { CHANGED_BEFORE } from './game-words';
import { checkHere, ordersQuestion, personName } from './game/authority';
import type { LiveGame } from './game/service';
import type { Connection } from './hub';
import { RateLimiter, waitFor } from './util';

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
  return `You're acting too quickly. ${waitFor(seconds)}`;
}

/** What one person is in the middle of. */
interface Notice {
  activity: Activity;
  /** The session it is about. */
  sessionId: string;
  /** When it ends by itself. */
  until: number;
  /** The walk's ID, or `null` for a place in town and for orders. */
  walkId: string | null;
  /**
   * The connection that has the place open, or `null` for a walk, whose steps come over HTTP, and for orders, which every
   * tab of the person renews.
   */
  socket: WebSocket | null;
  /** The sign-in of the browser that it comes from, or `null` when the server doesn't know it. */
  signInId: string | null;
}

/** Why a walk is over, when another person ended it. */
interface WalkEnd {
  stoppedBy?: string;
  actedFirst?: ActedFirst;
}

/** Where the battle on a grid began that a game is in: the number of the game, and its first revision with the battle. */
interface BattleStart {
  number: number;
  revision: number;
}

/** The notices of one game. */
interface GameNotices {
  /** The battle whose orders people give, or `null` outside one. */
  battle: BattleStart | null;
  now: Map<string, Notice>;
  /** The walks that are over, by person and then by ID. */
  over: Map<string, Map<string, WalkEnd>>;
}

/** Whether a battle on a grid is open. */
function onGrid(view: PlayerView): boolean {
  return view.mode === 'tactical' && view.encounter?.tactical != null;
}

/**
 * Whether the players' view shows the place that a notice names, so that relaying it tells nobody anything. For orders it's
 * whether a battle on a grid is open, and {@link ActivityService} checks the members.
 */
function shows(view: PlayerView, activity: Activity): boolean {
  if (activity.kind === 'orders') return onGrid(view);
  if (activity.kind === 'town_place') {
    return (
      view.mode === 'town' &&
      (activity.service === null || activity.service < view.town_offered_services.length)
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
 * Tells the people in each game with no referee what the others are in the middle of: a walk, a place in town, or the
 * orders of a friend who is away. The notices are in memory only. One ends when the person's browser says so, when the
 * person disconnects or goes away, when the game moves on so that it is no longer true, and after {@link ACTIVITY_MS} with
 * no renewal.
 *
 * A walk is a series of ordinary commands that each contain the walk's ID and where it goes. The first one begins the
 * notice. When a walk is over, {@link step} refuses every later command with its ID, so a stopped walk ends even in a
 * browser that ignores the stop.
 *
 * In a battle on a grid, one person at a time has the orders of a member whom nobody here plays. The first to ask gets
 * them, and everyone hears who that is, that person too. The game then waits for that person, so `AwayService` counts their
 * time. This says who has the choices on their screen and decides nothing about an order, which `checkMayOrder` allows to
 * anyone who may stand in.
 *
 * A refereed table has no part in any of this.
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
   * What the others in a game are in the middle of, and whose orders the person who asks has.
   *
   * @param tableId - The game.
   * @param userId - The person who asks. Their own walk or place isn't in the answer.
   */
  seenBy(tableId: string, userId: string): PersonActivity[] {
    return [...(this.games.get(tableId)?.now ?? [])].flatMap(([id, { activity }]) =>
      id === userId && activity.kind !== 'orders' ? [] : [{ user_id: id, activity }],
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
   * Notes the place in town that a person has open, or the orders that they give for others. The server ignores one that
   * isn't true, such as a place that the browser still had open as the party left town.
   *
   * @param connection - The connection that reports it.
   * @param activity - The place or the orders, or `null` when the person closed the place or their walk is over. It ends
   *   only a place that the same connection opened, or the walk that `walkId` names.
   * @param takeOverFrom - The person whom the orders come from, when someone else has them. A player who names someone has
   *   the orders of all their own members back.
   * @param walkId - The walk that is over, with an `activity` of `null`. A report that arrives late never ends the
   *   person's next walk.
   */
  report(
    connection: Connection,
    activity: ReportedActivity | null,
    takeOverFrom?: string,
    walkId?: string,
  ): void {
    const { tableId, userId, socket, signInId } = connection;
    if (this.ctx.tables.isRefereed(tableId)) return;
    if (activity === null) {
      const notice = this.games.get(tableId)?.now.get(userId);
      if (notice === undefined || notice.activity.kind === 'orders') return;
      if (notice.walkId === null ? notice.socket === socket : notice.walkId === walkId)
        this.end(tableId, userId);
      return;
    }
    this.ctx.away.update(tableId);
    const live = this.ctx.game.held(tableId);
    if (live === null) return;
    if (activity.kind === 'orders' && takeOverFrom !== undefined && this.isForBattle(live, activity))
      this.takeBack(live, userId, activity.character_ids);
    if (this.ctx.away.isAway(tableId, userId)) return;
    if (activity.kind === 'orders') {
      if (this.isForBattle(live, activity))
        this.takeOrders(live, connection, activity.character_ids, takeOverFrom);
    } else if (shows(live.view, activity))
      this.set(live, userId, { activity, walkId: null, socket, signInId });
  }

  /**
   * Gives a person the orders that they ask for, except those that someone else has, and renews the ones they had. Each
   * request runs to its end before the next, so of two people who ask together the first has them.
   */
  private takeOrders(
    live: LiveGame,
    { tableId, userId, signInId }: Connection,
    memberIds: readonly string[],
    takeOverFrom: string | undefined,
  ): void {
    const question = ordersQuestion(this.ctx, live, { id: userId });
    const asked = memberIds.flatMap((id) => membersTakenWith(question, id));
    const had = this.ordersOf(tableId, userId);
    const others = [...this.game(tableId).now.keys()].filter((id) => id !== userId);
    const taken = new Set(
      others.filter((id) => id !== takeOverFrom).flatMap((id) => this.ordersOf(tableId, id)),
    );
    const mine = [...new Set([...had, ...asked])].filter((id) => !taken.has(id));
    if (mine.length === 0) return;
    if (takeOverFrom !== undefined && takeOverFrom !== userId)
      this.keepOrders(tableId, takeOverFrom, (id) => !mine.includes(id));
    const activity: OrdersActivity = { kind: 'orders', character_ids: mine };
    this.set(live, userId, { activity, walkId: null, socket: null, signInId });
  }

  /**
   * Gives a player the orders of their own members back, from whoever has them, when they ask for one of those members.
   * Input alone doesn't, once the round has waited long for the member or after the player stepped away.
   */
  private takeBack(live: LiveGame, userId: string, memberIds: readonly string[]): void {
    const { view, seats } = ordersQuestion(this.ctx, live, { id: userId });
    const own = membersOrderedBy(view, seats, userId);
    if (!memberIds.some((id) => own.includes(id))) return;
    this.ctx.away.tookBack(live.tableId, userId, own);
  }

  /**
   * The battle on a grid that a game is in, or `null`. The server notes where it began when it first sees it, so after a
   * restart the battle counts from the revision that the server found.
   */
  private battleOf({ tableId, view, number, revision }: LiveGame): BattleStart | null {
    const game = this.game(tableId);
    if (!onGrid(view)) game.battle = null;
    else if (game.battle?.number !== number) game.battle = { number, revision };
    return game.battle;
  }

  /** Whether a browser made a request for the battle that is on, and not for one before it. */
  private isForBattle(live: LiveGame, { game_number, revision }: OrdersRequest): boolean {
    return game_number === live.number && this.sawBattle(live, revision);
  }

  /**
   * Whether a screen of this game shows the battle that is on, and not one before it.
   *
   * @param live - The game.
   * @param revision - The revision that the screen shows.
   */
  sawBattle(live: LiveGame, revision: number): boolean {
    const battle = this.battleOf(live);
    return battle !== null && revision >= battle.revision;
  }

  /**
   * Who gives a member's orders for someone else.
   *
   * @param tableId - The game.
   * @param memberId - The party member.
   * @returns Their user ID, or `null` while nobody has the orders.
   */
  holderOf(tableId: string, memberId: string): string | null {
    const holders = [...(this.games.get(tableId)?.now.keys() ?? [])];
    return holders.find((userId) => this.ordersOf(tableId, userId).includes(memberId)) ?? null;
  }

  /** The members whose orders a person gives for someone else. */
  private ordersOf(tableId: string, userId: string): string[] {
    const activity = this.games.get(tableId)?.now.get(userId)?.activity;
    return activity?.kind === 'orders' ? activity.character_ids : [];
  }

  /** Leaves a person only some of the orders that they have, and tells nobody. Returns whether that changed anything. */
  private keepOrders(tableId: string, userId: string, keeps: (memberId: string) => boolean): boolean {
    const notice = this.games.get(tableId)?.now.get(userId);
    if (notice?.activity.kind !== 'orders') return false;
    const { character_ids: had } = notice.activity;
    const kept = had.filter(keeps);
    if (kept.length === had.length) return false;
    if (kept.length === 0) this.drop(tableId, userId);
    else notice.activity = { kind: 'orders', character_ids: kept };
    return true;
  }

  /** Takes from each person the orders that aren't theirs to give any more, because the friend is back. */
  private reviewOrders(live: LiveGame): boolean {
    const { tableId } = live;
    let changed = false;
    for (const userId of [...(this.games.get(tableId)?.now.keys() ?? [])]) {
      if (this.ordersOf(tableId, userId).length === 0) continue;
      const question = ordersQuestion(this.ctx, live, { id: userId });
      const keeps = (id: string) => membersTakenWith(question, id).length > 0;
      changed = this.keepOrders(tableId, userId, keeps) || changed;
    }
    return changed;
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
      walk_id: walk.id,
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
   * Stops a person's walk and tells their browsers who did. Nothing happens when that walk is over, even when they have
   * begun another.
   *
   * @param tableId - The game.
   * @param byUserId - Who stops it.
   * @param walkerId - The walker.
   * @param walkId - The walk that they saw.
   */
  stop(tableId: string, byUserId: string, walkerId: string, walkId: string): void {
    if (this.games.get(tableId)?.now.get(walkerId)?.walkId !== walkId) return;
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
   * plays another session or none. Orders end when the battle does, and when the friend is back.
   *
   * @param tableId - The table.
   * @param live - The game now, or `null` when none runs.
   */
  review(tableId: string, live: LiveGame | null): void {
    this.dropWhere(
      tableId,
      (_userId, notice) => notice.sessionId !== live?.sessionId || !shows(live.view, notice.activity),
    );
    if (live === null || this.ctx.tables.isRefereed(tableId)) return;
    this.battleOf(live);
    if (this.reviewOrders(live)) this.send(tableId, null);
  }

  /**
   * Ends what a person was doing in a connection that closed: the place it had open, or a walk when it was the last
   * connection of the browser that the steps come from. The person may still be here in another browser. Orders stay until
   * nobody renews them, so a connection that comes back at once keeps them.
   *
   * @param connection - The connection, which the hub has removed.
   */
  disconnected({ tableId, userId, socket, signInId }: Connection): void {
    const notice = this.games.get(tableId)?.now.get(userId);
    if (notice === undefined || notice.activity.kind === 'orders') return;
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
        ? CHANGED_BEFORE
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
    if (JSON.stringify(before?.activity) === JSON.stringify(next.activity)) return;
    this.send(tableId, next.activity.kind === 'orders' ? null : userId);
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
      game = { battle: null, now: new Map(), over: new Map() };
      this.games.set(tableId, game);
    }
    return game;
  }

  private sweep(): void {
    const now = this.ctx.config.clock.now();
    for (const tableId of this.games.keys()) {
      this.dropWhere(
        tableId,
        (userId, notice) => notice.until <= now || this.ctx.away.isAway(tableId, userId),
      );
      const live = this.ctx.game.held(tableId);
      if (live !== null && this.reviewOrders(live)) this.send(tableId, null);
    }
  }

  /**
   * Sends each person what the others are doing. `about` is the one person whose walk or place changed, who sees no change.
   */
  private send(tableId: string, about: string | null): void {
    this.ctx.hub.send(tableId, ({ userId }) =>
      userId === about ? null : { type: 'activities', activities: this.seenBy(tableId, userId) },
    );
  }
}
