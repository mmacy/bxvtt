import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { PageReport, Presence, Seat } from '@bxvtt/shared/protocol';
import {
  asPhase,
  membersDue,
  membersOrderedBy,
  orderedBy,
  partySeesUndead,
  SetAwayRequest,
  work,
} from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import type { Context } from './context';
import { str } from './db';
import { notFound, parseBody } from './errors';
import { readSeats } from './game/seats';
import type { LiveGame } from './game/service';
import { newId } from './ids';

/** How long a person may have no connection before they are away. */
export const GONE_MS = 30_000;
/** How long a person may do nothing, while the game waits for them, before they are away. */
export const IDLE_MS = 2 * 60_000;
/**
 * The same, when a battle on a grid with individual initiative waits for the person's own turn, when
 * everyone else waits with nothing to do.
 */
export const IDLE_TURN_MS = 60_000;
/** The longest that a person with no input stays present after the server began to ask their pages. */
export const CHECK_MAX_MS = 30_000;
/** How long a page that has been silent for the whole limit has to answer the server's question. */
export const ANSWER_MS = 10_000;
/** How long a round waits for a member whose player is here before anyone here may give the member's orders. */
export const LONG_WAIT_MS = 5 * 60_000;
/** The feed gets at most one line that a person is away, and one that they are back, in this time. */
export const LINE_GAP_MS = 2 * 60_000;
/** How often the server looks for people who have become away. */
const SWEEP_MS = 1000;
/** How many of a person's inputs the server knows again. A page only ever repeats its last one. */
const INPUTS_KEPT = 100;
/** What the server knows of one page that a person has open or had open a moment ago. */
interface KnownPage {
  /** The ID that the page gave itself, or `null` before its first report and for a client that has none. */
  page: string | null;
  /** When the page last reported the person's input, or when it connected, while it hasn't. */
  at: number;
  /** When the server last heard from the page. */
  heardAt: number;
  /** Whether the page has its connection still. */
  connected: boolean;
  /** The pages that had lost their connection when this one connected, so this one may replace one of them. */
  lostBefore: KnownPage[];
  /** Whether another page had the same ID at the same time, so nobody can tell which of them a later page replaces. */
  shared: boolean;
}

/** The question to a person's pages whether they did something, for one wait of the game for them. */
interface IdleCheck {
  id: string;
  /** When the check began, or when the limit passed for an older input that the server first heard of during the check. */
  at: number;
  /** How long the person may do nothing in this wait. */
  limit: number;
  asked: Set<KnownPage>;
  answered: Set<KnownPage>;
  /** The last pass of `compute` in which the game still waited. */
  pass: number;
}

/** What the server knows of one member of a game, in memory. */
interface Person {
  /** When the server last heard from any of the person's browsers. */
  heardAt: number;
  /** When the person last did something, as far as their browsers reported. */
  inputAt: number;
  /** The IDs of the last inputs that the server counted, so it doesn't count and date one again after a reload. */
  counted: Set<string>;
  /** The person's pages, by connection. One that lost its connection stays while the person may have used it unheard. */
  pages: Map<WebSocket, KnownPage>;
  /** When the person chose to step away, or `null`. */
  steppedAt: number | null;
  /**
   * The absence that began because the game waited and the person did nothing, or `null`. Their pages learn its `name` from
   * the presence, and a page that names it says that the person did something after that. The server never works that out
   * from times, because a report can arrive long after the input.
   */
  idle: { at: number; name: string } | null;
  /** The open checks, by the start and the limit of the wait. Each wait has its own, so none makes another longer. */
  checks: Map<string, IdleCheck>;
  /** When the person became away, for any reason, or `null` while they are here. */
  awaySince: number | null;
  /** Whether the feed last said that the person is away. */
  toldAway: boolean;
  /** When the feed last said that the person is away, and that they are back. */
  lineAt: { member_away: number; member_back: number };
}

/** An absence that begins now. The name is random, so a page never names one from before the server started. */
const idleSince = (at: number): Person['idle'] => ({ at, name: newId('abs') });

/** A member whom the round waits for, and whose player is here. */
interface Wait {
  since: number;
  /** Whether the round has waited so long that anyone here may give the member's orders until it ends. */
  long: boolean;
}

/** What the server knows of the people in one game. */
interface GamePeople {
  people: Map<string, Person>;
  /** The round that `waits` is about. */
  round: string | null;
  waits: Map<string, Wait>;
  /**
   * By member, the person whom that round waits for now and since when: the player, or whoever has the member's orders in
   * their place. It is apart from `waits`, whose long waits last for the whole round: a person's idle time starts again
   * when the member passes to them or acts again.
   */
  turns: Map<string, { giver: string; since: number }>;
  /** The wait outside a round on a grid for the people who can act for the party, or `null` while nobody waits for them. */
  partyWait: { key: string; since: number } | null;
  /** What the members were last sent. */
  sent: string;
  /** Stops the timer for the moment at which the next check ends. */
  stopTimer: () => void;
}

/** The members whom the open round waits for. */
interface OpenRound {
  /** Tells this round from every other one. */
  key: string;
  /** Whether the battle is on a grid. */
  grid: boolean;
  /** How long a person whom the round waits for may do nothing before they are away. */
  idleMs: number;
  /** Whether the server holds what bxapi says of the round as it stands, so `waitsFor` and `due` are right. */
  settled: boolean;
  /** Everyone who has yet to declare or, on a grid, to finish their turn. */
  waitsFor: string[];
  /** Those of `waitsFor` whom the round waits for now. The others wait for them. */
  due: string[];
  /** Who saved each stored declaration, by member. */
  declaredBy: Record<string, string>;
}

/** The open round of a game, or `null` when no round is open. */
function openRound(ctx: Context, live: LiveGame): OpenRound | null {
  const encounter = live.view.encounter;
  const tactical = live.mode === 'tactical' ? encounter?.tactical : null;
  if (tactical != null) {
    if (!tactical.round_open) return null;
    const key = `${live.sessionId}#grid#${tactical.round}`;
    const turns = ctx.game.tactical.heldTurns(live);
    const undead = partySeesUndead(tactical, encounter?.groups);
    const due = membersDue({
      acting: tactical.acting,
      phase: tactical.side_acting === 'party' ? asPhase(tactical.phase) : null,
      workOf: (id) => work(turns?.[id], { undead }),
    });
    const idleMs = live.ruleset.individual_initiative ? IDLE_TURN_MS : IDLE_MS;
    return {
      key,
      grid: true,
      idleMs,
      settled: turns !== null,
      waitsFor: tactical.acting,
      due,
      declaredBy: {},
    };
  }
  const waiting = ctx.game.battle.waiting(live);
  if (waiting === null) return null;
  const key = `${live.sessionId}#${encounter?.battle_round ?? 0}`;
  return { key, grid: false, idleMs: IDLE_MS, due: waiting.waitsFor, ...waiting };
}

/**
 * Decides who is away from each game with no referee, so that nobody's absence stops it. A person is away when they
 * chose to step away, when the server has heard nothing from their browsers for {@link GONE_MS}, or when the game waits
 * for them and they have done nothing for {@link IDLE_MS}, or for {@link IDLE_TURN_MS} when it waits for their own turn in
 * a battle on a grid with individual initiative. In a round, and for a question, that time starts no earlier
 * than the wait. On a grid, the wait for a person hasn't started while someone else has something to do in an earlier
 * phase. When someone has the orders of a member whom nobody here plays, the round waits for that person. The game waits
 * for the people whom a round needs, for the people who can act for the party while someone here
 * can't, and for the people who haven't answered an open question about restoring a save or a friend's question about an
 * order. A person who is alone in a game is never away.
 *
 * It also times how long a round has waited for a member whose player is here. After {@link LONG_WAIT_MS}, anyone here
 * may give that member's orders until the round ends, or until the player takes them back from someone who has them.
 *
 * The server holds all of this in memory. After a restart it has heard from nobody, and the times count from its start.
 * A refereed table has no part in it.
 */
export class AwayService {
  private readonly games = new Map<string, GamePeople>();
  /** The number of the current pass of {@link compute}. */
  private pass = 0;
  private readonly startedAt: number;
  private readonly stopSweep: () => void;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {
    this.startedAt = this.now();
    this.stopSweep = ctx.config.clock.every(SWEEP_MS, () => this.sweep());
  }

  /** Stops looking for people who have become away. */
  close(): void {
    this.stopSweep();
    for (const game of this.games.values()) game.stopTimer();
  }

  /**
   * Notes that a person opened a connection. Their browser's return ends an absence that began when it went. It doesn't end
   * one that began because they did nothing, since a browser connects again by itself. Call {@link update} when the server
   * can send to the connection.
   *
   * @param tableId - The table.
   * @param userId - The person.
   * @param socket - The connection.
   * @param report - What the page knows of its person's input, or `undefined` when it hasn't said.
   */
  connected(tableId: string, userId: string, socket: WebSocket, report?: PageReport): void {
    const person = this.person(tableId, userId);
    if (person === null) return;
    this.endChecks(tableId, person);
    const now = this.now();
    if (this.gone(person) && person.idle === null) person.inputAt = now;
    person.heardAt = now;
    const page: KnownPage = {
      page: null,
      at: now,
      heardAt: now,
      connected: true,
      lostBefore: [...person.pages.values()].filter((each) => !each.connected),
      shared: false,
    };
    person.pages.set(socket, page);
    if (report !== undefined) this.read(person, page, report);
  }

  /**
   * Notes that a connection closed. The person may have done something on the page since its last report, so the server
   * waits a while for the page to come back before it counts them as idle.
   *
   * @param tableId - The table.
   * @param userId - The person.
   * @param socket - The connection.
   * @param answered - Whether the browser closed the connection itself, so it was there until now.
   */
  disconnected(tableId: string, userId: string, socket: WebSocket, answered: boolean): void {
    const person = this.games.get(tableId)?.people.get(userId);
    if (person === undefined) return;
    const now = this.now();
    if (answered) person.heardAt = now;
    const page = person.pages.get(socket);
    if (page !== undefined) {
      page.connected = false;
      page.lostBefore = [];
      if (answered) page.heardAt = now;
    }
    this.forgetGonePages(person);
    this.setTimer(tableId);
  }

  /**
   * Notes that a person's browser answered.
   *
   * @param tableId - The table.
   * @param userId - The person.
   * @param socket - The connection of the page that answered.
   */
  heard(tableId: string, userId: string, socket: WebSocket): void {
    const person = this.person(tableId, userId);
    if (person === null) return;
    person.heardAt = this.now();
    const page = person.pages.get(socket);
    if (page !== undefined) page.heardAt = person.heardAt;
  }

  /**
   * Notes how long ago a person last did something in one tab, and tells the game when that ends their absence.
   *
   * @param tableId - The table.
   * @param userId - The person.
   * @param socket - The tab's connection.
   * @param report - What the page says, such as in a heartbeat.
   */
  reported(tableId: string, userId: string, socket: WebSocket, report: Partial<PageReport>): void {
    const person = this.person(tableId, userId);
    if (person === null) return;
    this.endChecks(tableId, person);
    this.read(person, person.pages.get(socket), report);
    this.update(tableId);
  }

  /**
   * Takes in what a page reports. A page that leaves `idle_ms` out counts as one in use. An idle person is back only when
   * the report names the absence they have now.
   */
  private read(
    person: Person,
    page: KnownPage | undefined,
    { idle_ms: idleMs = 0, input, ends_absence: endsAbsence, page: pageId, check }: Partial<PageReport>,
  ): void {
    const now = this.now();
    person.heardAt = now;
    if (page !== undefined) {
      page.at = page.heardAt = now;
      for (const each of person.checks.values()) if (each.id === check) each.answered.add(page);
      if (pageId !== undefined && page.page !== pageId) this.identify(person, page, pageId);
    }
    if (person.idle !== null && person.idle.name === endsAbsence) {
      person.idle = null;
      person.inputAt = now;
    }
    // The time of an input includes the time that its report took. A second report can take longer than the first.
    if (idleMs === null || (input !== undefined && person.counted.has(input))) return;
    if (input !== undefined) person.counted.add(input);
    for (const old of [...person.counted].slice(0, -INPUTS_KEPT)) person.counted.delete(old);
    // A page can report an input after another page reported a later one.
    person.inputAt = Math.max(person.inputAt, now - idleMs);
  }

  /**
   * Notes that a person sent an order, so the time in which they do nothing starts again. It runs before the order waits
   * for the table's lock, so a person whose browser returns wins over an order that someone else sent for their character
   * and that still waits. It doesn't end the absence of an idle person, because the order can be from before it. The click
   * or the key that sends an order after it has ended it already, as {@link reported} says.
   *
   * @param tableId - The table.
   * @param userId - The person.
   */
  ordered(tableId: string, userId: string): void {
    const person = this.person(tableId, userId);
    if (person === null) return;
    this.endChecks(tableId, person);
    person.heardAt = person.inputAt = this.now();
  }

  /**
   * Notes that a member carried out an order in a round on a grid, so the round's wait for them starts again, and so does
   * their player's idle time. A wait that has already opened the member's orders to everyone stays open until the round
   * ends. Without a grid only a declaration moves the round on, so nothing else starts the wait again.
   *
   * @param tableId - The table.
   * @param memberId - The party member.
   */
  memberActed(tableId: string, memberId: string): void {
    if (this.ctx.game.held(tableId)?.mode !== 'tactical') return;
    const game = this.games.get(tableId);
    game?.turns.delete(memberId);
    if (game?.waits.get(memberId)?.long === false) game.waits.delete(memberId);
  }

  /**
   * Marks a person as having stepped away, or as back, as they asked. Either ends the absence of an idle person.
   *
   * @param tableId - The game.
   * @param userId - The person.
   * @param away - Whether they step away.
   */
  step(tableId: string, userId: string, away: boolean): void {
    this.ordered(tableId, userId);
    const person = this.person(tableId, userId);
    if (person === null) return;
    person.steppedAt = away ? (person.steppedAt ?? this.now()) : null;
    person.idle = null;
    this.update(tableId);
  }

  /**
   * Notes that a player took the orders of their own members back from a friend. A player who had stepped away is back,
   * and the round's long wait for each of the members starts again. An idle player stays away, as after {@link ordered}.
   *
   * @param tableId - The game.
   * @param userId - The player.
   * @param memberIds - The player's members.
   */
  tookBack(tableId: string, userId: string, memberIds: readonly string[]): void {
    const waits = this.games.get(tableId)?.waits;
    for (const id of memberIds) waits?.delete(id);
    this.ordered(tableId, userId);
    const person = this.person(tableId, userId);
    if (person !== null) person.steppedAt = null;
    this.update(tableId);
  }

  /**
   * Whether a person is away. Call {@link update} first.
   *
   * @param tableId - The table.
   * @param userId - The person.
   */
  isAway(tableId: string, userId: string): boolean {
    return this.games.get(tableId)?.people.get(userId)?.awaySince != null;
  }

  /**
   * Whether a person chose to step away and hasn't come back. They give no orders for anyone else until they do. Call
   * {@link update} first.
   *
   * @param tableId - The table.
   * @param userId - The person.
   */
  steppedAway(tableId: string, userId: string): boolean {
    return this.games.get(tableId)?.people.get(userId)?.steppedAt != null;
  }

  /**
   * Whether the round has waited so long for a member that anyone here may give their orders. Call {@link update} first.
   *
   * @param tableId - The table.
   * @param memberId - The party member.
   */
  waitedLong(tableId: string, memberId: string): boolean {
    return this.longWaits(tableId).includes(memberId);
  }

  /**
   * The people who are here, and so count toward an agreement: every member of the game who isn't away.
   *
   * @param tableId - The game.
   * @returns Their user IDs, in the order they joined.
   */
  here(tableId: string): string[] {
    this.update(tableId);
    return this.present(tableId);
  }

  /** Reads the last presence without starting an idle check or writing to the feed. */
  present(tableId: string): string[] {
    return this.members(tableId)
      .map((member) => member.id)
      .filter((id) => !this.isAway(tableId, id));
  }

  /**
   * The people who have a say in a question that opened at some moment: everyone who is here, and until
   * {@link IDLE_MS} after that moment, everyone who is away only because they did nothing while the game waited for them.
   * Without the second part, a round that already waited for an idle person would take their say from them early.
   *
   * @param tableId - The game.
   * @param since - When the question opened.
   * @returns Their user IDs, in the order they joined.
   */
  withSay(tableId: string, since: number): string[] {
    const here = new Set(this.here(tableId));
    const early = this.now() - since < IDLE_MS;
    return [...(this.games.get(tableId)?.people ?? [])].flatMap(([id, person]) =>
      here.has(id) || (early && person.steppedAt === null && !this.gone(person)) ? [id] : [],
    );
  }

  /**
   * Who is connected to a table and, in a game with no referee, who is away.
   *
   * @param tableId - The table.
   */
  presence(tableId: string): Presence {
    const online = this.ctx.hub.presence(tableId);
    if (this.ctx.tables.isRefereed(tableId)) return online;
    this.compute(tableId);
    return { ...online, ...this.absences(tableId) };
  }

  /**
   * Sends the presence to everyone at a table after a person connected or left.
   *
   * @param tableId - The table.
   */
  announce(tableId: string): void {
    this.ctx.campaigns?.changed(tableId);
    this.ctx.hub.broadcast(tableId, { type: 'presence', presence: this.presence(tableId) });
    const game = this.games.get(tableId);
    if (game === undefined) return;
    game.sent = JSON.stringify(this.absences(tableId));
    this.tell(tableId, game);
  }

  /**
   * Works out who is away now, and tells the members of the game when that changed. Someone who is back has their orders
   * back in the same moment.
   *
   * @param tableId - The table. Nothing happens at a refereed one.
   */
  update(tableId: string): void {
    if (this.ctx.tables.isRefereed(tableId)) return;
    const game = this.compute(tableId);
    if (JSON.stringify(this.absences(tableId)) === game.sent) {
      this.tell(tableId, game);
      return;
    }
    this.announce(tableId);
    const live = this.ctx.game.held(tableId);
    if (live !== null) this.ctx.activities.review(tableId, live);
  }

  /**
   * Forgets a person who left a game, so they start afresh if they join it again.
   *
   * @param tableId - The table.
   * @param userId - The person.
   */
  forgetMember(tableId: string, userId: string): void {
    this.games.get(tableId)?.people.delete(userId);
  }

  /**
   * Forgets a table that was deleted.
   *
   * @param tableId - The table.
   */
  forgetTable(tableId: string): void {
    this.games.get(tableId)?.stopTimer();
    this.games.delete(tableId);
  }

  /**
   * Carries what the server knows of a member over to the profile that has their place in the game now, so the feed says
   * once that they are back. The person at that profile has just asked for the place, so they are here, and they lose no say
   * in the moment before their browser connects.
   *
   * @param tableId - The table ID.
   * @param fromId - The profile that had the place.
   * @param toId - The profile that has it now.
   */
  memberMoved(tableId: string, fromId: string, toId: string): void {
    const { people } = this.game(tableId);
    const known = people.get(fromId);
    people.delete(fromId);
    const now = this.now();
    const person = known ?? this.add(tableId, { id: toId, joinedAt: now });
    people.set(toId, {
      ...person,
      heardAt: now,
      inputAt: now,
      pages: new Map(),
      steppedAt: null,
      idle: null,
      checks: new Map(),
    });
  }

  private now(): number {
    return this.ctx.config.clock.now();
  }

  /** Looks at every game that has someone to tell. */
  private sweep(): void {
    for (const tableId of this.ctx.hub.tables()) this.look(tableId);
  }

  private look(tableId: string): void {
    try {
      this.update(tableId);
    } catch (error) {
      this.ctx.log.error({ err: error, table: tableId }, 'could not work out who is away');
    }
  }

  /**
   * When a check ends without another word from the person's pages: when the last page settles, and at the deadline if that
   * is earlier.
   */
  private endOf(person: Person, { at, limit, answered }: IdleCheck): number {
    const settles = [...person.pages.values()].map((page) => {
      if (!page.connected) return page.heardAt + GONE_MS;
      return answered.has(page) ? at : Math.max(page.at + limit, at + ANSWER_MS);
    });
    const deadline = at + CHECK_MAX_MS;
    return settles.length === 0 ? deadline : Math.min(deadline, Math.max(...settles));
  }

  /**
   * Ends the person's checks whose time is over, before the server reads anything that would change them. A timer can be
   * late, and an input that arrives after the end doesn't count.
   */
  private endChecks(tableId: string, person: Person): void {
    if ([...person.checks.values()].some((check) => this.endOf(person, check) <= this.now()))
      this.update(tableId);
  }

  /** Looks at the game again at the moment that its next check ends. */
  private setTimer(tableId: string): void {
    const game = this.games.get(tableId);
    if (game === undefined) return;
    game.stopTimer();
    game.stopTimer = () => undefined;
    const now = this.now();
    const ends = [...game.people.values()]
      .flatMap((person) => [...person.checks.values()].map((check) => this.endOf(person, check)))
      .filter((end) => end > now);
    // A timer can run a moment early. The game then sets the next one.
    if (ends.length > 0)
      game.stopTimer = this.ctx.config.clock.after(Math.min(...ends) - now, () => this.look(tableId));
  }

  private members(tableId: string): { id: string; joinedAt: number }[] {
    return this.ctx.db
      .all('SELECT user_id, joined_at FROM members WHERE table_id = ? ORDER BY joined_at, rowid', tableId)
      .map((row) => ({ id: str(row, 'user_id'), joinedAt: Date.parse(str(row, 'joined_at')) }));
  }

  private game(tableId: string): GamePeople {
    let game = this.games.get(tableId);
    if (game === undefined) {
      game = {
        people: new Map(),
        round: null,
        waits: new Map(),
        turns: new Map(),
        partyWait: null,
        sent: '',
        stopTimer: () => undefined,
      };
      this.games.set(tableId, game);
    }
    return game;
  }

  /** What the server knows of a member of a game, or `null` for anyone else and at a refereed table. */
  private person(tableId: string, userId: string): Person | null {
    if (this.ctx.tables.isRefereed(tableId)) return null;
    const known = this.games.get(tableId)?.people.get(userId);
    if (known !== undefined) return known;
    const member = this.members(tableId).find((each) => each.id === userId);
    return member === undefined ? null : this.add(tableId, member);
  }

  private add(tableId: string, member: { id: string; joinedAt: number }): Person {
    // The server has no word of the person since it started, or since they joined, so their time starts there.
    const from = Math.max(this.startedAt, member.joinedAt);
    const person: Person = {
      heardAt: from,
      inputAt: from,
      counted: new Set(),
      pages: new Map(),
      steppedAt: null,
      idle: null,
      checks: new Map(),
      awaySince: null,
      toldAway: false,
      lineAt: { member_away: -Infinity, member_back: -Infinity },
    };
    this.game(tableId).people.set(member.id, person);
    return person;
  }

  private gone(person: Person): boolean {
    return this.now() - person.heardAt >= GONE_MS;
  }

  /**
   * Notes the ID of a page, and forgets the page that it replaces, whose last input it has reported. A page replaces one
   * with the same ID that had lost its connection before this one connected. When both were open at once, nobody can tell
   * which of them a later page with the ID is, so both count as unknown.
   */
  private identify(person: Person, page: KnownPage, pageId: string): void {
    page.page = pageId;
    const same = [...person.pages].filter(([, each]) => each !== page && each.page === pageId);
    for (const [, each] of same) if (!page.lostBefore.includes(each)) page.shared = each.shared = true;
    if (page.shared) return;
    for (const [socket, each] of same) if (!each.shared) person.pages.delete(socket);
  }

  /** Whether the limit has passed, by what the server knows. That alone never makes a person away: see {@link confirmed}. */
  private quiet(person: Person, since = -Infinity, limit = IDLE_MS): boolean {
    return this.now() - Math.max(person.inputAt, since) >= limit;
  }

  /**
   * Whether a person did nothing for `limit` on any page. The server asks each page before it decides, because its last
   * reports can be as old as a heartbeat, and nobody can undo an order that a friend gives. The rule is in
   * `docs/architecture.md`, under "How the server decides that a player is idle".
   *
   * Call it for as long as the game waits for the person. A pass of {@link compute} without a call drops the check.
   *
   * @param since - When the time starts to count, if that is later than the person's last input.
   * @param limit - How long the person may do nothing.
   */
  private confirmed(tableId: string, person: Person, since: number, limit = IDLE_MS): boolean {
    if (!this.quiet(person, since, limit)) return false;
    const now = this.now();
    const wait = `${since}/${limit}`;
    let check = person.checks.get(wait);
    const passed = Math.max(person.inputAt, since) + limit;
    // Answers from before the limit passed say nothing of what came after them. The time that the server has already waited
    // since then counts, so news of old inputs doesn't put the end off again and again.
    if (check === undefined || check.at < passed) {
      const at = check === undefined ? now : passed;
      check = { id: newId('chk'), at, limit, asked: new Set(), answered: new Set(), pass: this.pass };
    }
    check.pass = this.pass;
    person.checks.set(wait, check);
    this.forgetGonePages(person);
    const { id, asked, answered } = check;
    for (const [socket, page] of person.pages)
      if (
        page.connected &&
        !asked.has(page) &&
        !answered.has(page) &&
        this.ctx.hub.sendTo(socket, tableId, { type: 'idle_check', id })
      )
        asked.add(page);
    return this.endOf(person, check) <= now;
  }

  /** Forgets the pages that lost their connection so long ago that the server waits for them no more. */
  private forgetGonePages(person: Person): void {
    for (const [socket, page] of person.pages)
      if (!page.connected && this.now() - page.heardAt >= GONE_MS) person.pages.delete(socket);
  }

  /** Works out who is away and how long the round has waited, and tells nobody. */
  private compute(tableId: string): GamePeople {
    const game = this.game(tableId);
    const now = this.now();
    const members = this.members(tableId);
    const people = new Map(
      members.map((member) => [member.id, game.people.get(member.id) ?? this.add(tableId, member)]),
    );
    game.people = people;
    this.pass += 1;
    if (people.size < 2) {
      for (const person of people.values()) person.steppedAt = person.idle = null;
      game.waits.clear();
      game.turns.clear();
      game.partyWait = null;
    } else {
      const here = new Set<string>();
      for (const [id, person] of people)
        if (person.steppedAt === null && person.idle === null && !this.gone(person)) here.add(id);
      this.computeWaits(tableId, game, here, now);
    }
    for (const person of people.values()) {
      for (const [wait, { pass }] of person.checks)
        if (person.idle !== null || pass !== this.pass) person.checks.delete(wait);
      const since = [
        ...(person.steppedAt === null ? [] : [person.steppedAt]),
        ...(person.idle === null ? [] : [person.idle.at]),
        ...(people.size > 1 && this.gone(person) ? [person.heardAt + GONE_MS] : []),
      ];
      person.awaySince = since.length === 0 ? null : (person.awaySince ?? Math.min(...since));
    }
    this.setTimer(tableId);
    return game;
  }

  /**
   * Marks the people whom the game waits for and who have done nothing, and times how long the round waits for the others.
   *
   * @param here - The people who aren't away. A person who becomes away leaves it.
   */
  private computeWaits(tableId: string, game: GamePeople, here: Set<string>, now: number): void {
    const live = this.ctx.game.held(tableId);
    const round = live === null ? null : openRound(this.ctx, live);
    if (round === null || game.round !== round.key) {
      game.waits.clear();
      game.turns.clear();
    }
    game.round = round?.key ?? null;
    this.computeQuestions(tableId, game, here, now);
    if (live === null || live.ended) {
      game.partyWait = null;
      return;
    }
    const seats = readSeats(this.ctx.db, tableId, live.sessionId);
    // The longest idle first, so that of two people who wait for each other, one stays.
    const idle = [...here]
      .flatMap((id) => {
        const person = game.people.get(id);
        const isIdle = person !== undefined && this.quiet(person, -Infinity, round?.idleMs);
        return isIdle ? [{ id, person }] : [];
      })
      .sort((a, b) => a.person.inputAt - b.person.inputAt);
    if (round?.settled === true) this.computeRound(tableId, game, live, seats, round, here, idle, now);
    // A round on a grid has its own wait for each person it needs, so nobody becomes away here for waiting their turn.
    if (round?.grid === true) game.partyWait = null;
    else this.computeParty(tableId, game, live, seats, here, idle, now);
  }

  /**
   * Marks the people who haven't answered an open question and have done nothing: the one about restoring a save, and a
   * friend's about an order. The time counts from the moment the question opened, so someone who was already idle doesn't
   * lose their say at once.
   */
  private computeQuestions(tableId: string, game: GamePeople, here: Set<string>, now: number): void {
    const restore = this.ctx.game.restores.unanswered(tableId);
    const waits: [string, number][] = [
      ...(restore?.userIds ?? []).map((id): [string, number] => [id, restore?.since ?? now]),
      ...this.ctx.game.orderQuestions.unanswered(tableId),
      ...(this.ctx.campaigns?.unanswered(tableId) ?? []),
    ];
    for (const [id, since] of waits) {
      const person = game.people.get(id);
      if (person === undefined || !here.has(id) || !this.confirmed(tableId, person, since)) continue;
      person.idle = idleSince(now);
      here.delete(id);
    }
  }

  /**
   * Marks the longest idle of the people who can act for the party, when they have all done nothing and someone else who
   * is here can't act for it. Otherwise a person whose character died would wait for good for a friend who left a tab
   * open. With one of them away, everyone here can act. The time counts from the moment this wait began, and
   * starts again when the people who can act change, or when the game goes back to a save.
   */
  private computeParty(
    tableId: string,
    game: GamePeople,
    live: LiveGame,
    seats: readonly Seat[],
    here: Set<string>,
    idle: readonly { id: string; person: Person }[],
    now: number,
  ): void {
    const actors = new Set(
      live.view.party
        .filter((member) => !member.conditions.includes('dead'))
        .map((member) => orderedBy(live.view, seats, member.id)),
    );
    // A living member whom nobody here plays lets everyone here act.
    const anyoneActs = [...actors].some((id) => id === null || !here.has(id));
    if (anyoneActs || [...here].every((id) => actors.has(id))) {
      game.partyWait = null;
      return;
    }
    const key = JSON.stringify([live.sessionId, ...[...actors].sort()]);
    if (game.partyWait?.key !== key) game.partyWait = { key, since: now };
    const { since } = game.partyWait;
    const idleActors = idle.filter(({ id, person }) => actors.has(id) && this.quiet(person, since));
    const [first] = idleActors;
    if (first === undefined || idleActors.length < actors.size) return;
    // The server asks all of them, because one who did something acts for the party.
    const answers = idleActors.map(({ person }) => this.confirmed(tableId, person, since));
    if (!answers.every(Boolean)) return;
    first.person.idle = idleSince(now);
    here.delete(first.id);
  }

  /**
   * Marks the people the open round waits for who have done nothing, and times the wait for the others.
   *
   * Without a grid, the round waits for a person when a member of theirs has no declaration that bxapi would accept, and
   * someone else who is here has declared for all of theirs. On a grid it waits for a person whose member is acting,
   * while someone else is here, but not while a member of someone else has something to do in an earlier phase of the
   * party's turn.
   */
  private computeRound(
    tableId: string,
    game: GamePeople,
    live: LiveGame,
    seats: readonly Seat[],
    round: OpenRound,
    here: Set<string>,
    idle: readonly { id: string; person: Person }[],
    now: number,
  ): void {
    const players = new Map(round.due.map((id) => [id, orderedBy(live.view, seats, id)]));
    const undecided = new Set(players.values());
    const someoneWaits = (userId: string) =>
      [...here].some((id) => id !== userId && (round.grid || !undecided.has(id)));
    const waitsForPerson = (userId: string) => undecided.has(userId) && someoneWaits(userId);
    // The person whose order the round needs next: whoever has the member's orders in place of a player who isn't here or
    // whom the round has waited long for, and otherwise the player.
    const givers = new Map(
      [...players].map(([memberId, player]) => {
        const played = player !== null && here.has(player) && game.waits.get(memberId)?.long !== true;
        const holder = played ? null : this.ctx.activities.holderOf(tableId, memberId);
        return [memberId, holder ?? player];
      }),
    );
    const needed = new Set(givers.values());
    // The time counts from the moment the round began to wait for the person, so the time they spent waiting for the
    // others, or for the player who had the member before them, isn't held against them.
    const waitedSince = (userId: string) =>
      Math.min(
        ...[...game.turns].flatMap(([memberId, { giver, since }]) =>
          giver === userId && givers.get(memberId) === userId ? [since] : [],
        ),
      );
    for (const { id, person } of idle) {
      if (!needed.has(id) || !someoneWaits(id)) continue;
      if (!this.confirmed(tableId, person, waitedSince(id), round.idleMs)) continue;
      person.idle = idleSince(now);
      here.delete(id);
    }
    game.turns = new Map(
      [...givers].flatMap(([memberId, giver]) => {
        if (giver === null || !here.has(giver) || !someoneWaits(giver)) return [];
        const turn = game.turns.get(memberId);
        return [[memberId, turn?.giver === giver ? turn : { giver, since: now }]];
      }),
    );
    for (const [memberId, wait] of game.waits) {
      const player = players.get(memberId) ?? null;
      // The time counts only while the round waits, so someone who takes their own declaration back stops it.
      if (!wait.long && (player === null || !here.has(player) || !waitsForPerson(player)))
        game.waits.delete(memberId);
    }
    for (const [memberId, player] of players) {
      if (player === null || !here.has(player)) continue;
      const wait = game.waits.get(memberId);
      if (wait !== undefined) wait.long ||= now - wait.since >= LONG_WAIT_MS;
      else if (waitsForPerson(player)) game.waits.set(memberId, { since: now, long: false });
    }
  }

  /** The members whose orders anyone here may give because the round has waited so long. */
  private longWaits(tableId: string): string[] {
    const long = [...(this.games.get(tableId)?.waits ?? [])].flatMap(([id, wait]) => (wait.long ? [id] : []));
    const live = this.ctx.game.held(tableId);
    const round = live === null || long.length === 0 ? null : openRound(this.ctx, live);
    if (live === null || round === null) return [];
    const seats = readSeats(this.ctx.db, tableId, live.sessionId);
    // A declaration that the member's own player made, and that bxapi would accept, ends the wait.
    return long.filter(
      (id) =>
        round.waitsFor.includes(id) ||
        (round.declaredBy[id] !== undefined && round.declaredBy[id] !== orderedBy(live.view, seats, id)),
    );
  }

  /** The parts of the presence that only a game with no referee has, as last worked out. */
  private absences(tableId: string): Required<Pick<Presence, 'away' | 'long_waits'>> {
    return {
      away: [...(this.games.get(tableId)?.people ?? [])].flatMap(([id, person]) =>
        person.awaySince === null
          ? []
          : [
              {
                user_id: id,
                since: new Date(person.awaySince).toISOString(),
                stepped_away: person.steppedAt !== null,
                ...(person.idle === null ? {} : { absence: person.idle.name }),
              },
            ],
      ),
      long_waits: this.longWaits(tableId),
    };
  }

  /**
   * Writes a line in the feed for each person who became away or came back since the last line about them. Someone whose
   * connection comes and goes gets one line of each kind in {@link LINE_GAP_MS}, and the last line is always true in the
   * end, because a line that came too soon is written later if it still holds.
   */
  private tell(tableId: string, game: GamePeople): void {
    const live = this.ctx.game.held(tableId);
    if (live === null || live.ended) return;
    const now = this.now();
    for (const [id, person] of game.people) {
      const away = person.awaySince !== null;
      const code = away ? 'member_away' : 'member_back';
      if (away === person.toldAway || now - person.lineAt[code] < LINE_GAP_MS) continue;
      person.toldAway = away;
      person.lineAt[code] = now;
      const params: Record<string, string> = { user_id: id };
      if (away) {
        const ordered = membersOrderedBy(live.view, readSeats(this.ctx.db, tableId, live.sessionId), id);
        const names = live.view.party
          .filter((member) => ordered.includes(member.id) && !member.conditions.includes('dead'))
          .map((member) => member.name);
        if (names.length > 0) params.characters = joinList(names);
      }
      this.ctx.feed.system(tableId, id, code, params);
    }
  }
}

/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/**
 * Registers `PUT /api/tables/{table_id}/away`, with which a member of a game with no referee steps away or comes back.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerAwayRoutes(app: FastifyInstance, ctx: Context): void {
  app.put('/api/tables/:tableId/away', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    // Nobody stands in for a person at a refereed table, because a referee gives any member's orders.
    if (ctx.tables.isRefereed(tableId)) notFound('game', tableId);
    const { away } = parseBody(SetAwayRequest, request);
    ctx.away.step(tableId, user.id, away);
    return ctx.away.presence(tableId);
  });
}
