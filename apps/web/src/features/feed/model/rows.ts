/**
 * Builds the rows of the feed list from the entries: which entries the reader sees, the filter and search, the
 * groups (messages from one author, one block per command, runs of party movement), and the day, session, and
 * unread dividers. Everything here is pure, so the list can rebuild it on every change.
 */
import type { ChatEntry, FeedEntry, GameEntry, RollEntry, SystemEntry } from '@bxvtt/shared/protocol';
import {
  commandInfo,
  extendContextWithEntryNames,
  memberName,
  possessive,
  type TextContext,
} from '@bxvtt/shared/text';
import { isRunningOn } from '@/app';
import { proseHeight, roomDetailHeight, sheetHeight, startDescription } from './arrival';
import { movementSteps, visibleEvents, type PartyStep } from './narrate';
import type { EngineRoll, RollsWhose } from './rolls';

/** Which entries the feed shows. `hidden` is for a referee with the lens on. */
export type FeedFilter = 'all' | 'chat' | 'rolls' | 'hidden';

/** A message entry: chat, a whisper, or a dice roll. */
export type MessageEntry = ChatEntry | RollEntry;

/**
 * One part of a command group: a run of plain party movement folded into one line, or one entry's events.
 */
export type CommandPart =
  | { kind: 'steps'; key: string; entries: GameEntry[]; steps: PartyStep[]; checks: number }
  | { kind: 'entry'; key: string; entry: GameEntry };

/** One row of the feed list. */
export type FeedRow =
  | { type: 'day'; key: string; label: string }
  | { type: 'session'; key: string; entry: SystemEntry | null; sessionId: string | null; adventure?: string }
  | { type: 'unread'; key: string }
  | { type: 'messages'; key: string; userId: string | null; entries: MessageEntry[] }
  | {
      type: 'command';
      key: string;
      userId: string | null;
      group: string;
      entries: GameEntry[];
      parts: CommandPart[];
    }
  | { type: 'system'; key: string; entry: SystemEntry };

export interface RowOptions {
  /** The reader's user ID. */
  selfId: string | null;
  /** Whether the reader is a referee with the lens on. */
  lens: boolean;
  filter: FeedFilter;
  /** Text to search for, or an empty string. */
  query: string;
  /** The searchable text of an entry. Only called while searching. */
  textOf: (entry: FeedEntry) => string;
  /** The `seq` the reader had read up to, or `null` for no unread divider. */
  unreadAfter: number | null;
  /** The current time, for "Today" and "Yesterday". */
  now: Date;
  /** The time zone to show days in. Tests set it. */
  timeZone?: string;
  /** Whether the story is of a game with no referee. */
  noReferee?: boolean;
  /** Whose rolls the Rolls filter lists. Defaults to everyone's. */
  whose?: RollsWhose;
  /**
   * The engine rolls of a game entry that the Rolls filter lists, already narrowed to the reader's when `whose`
   * is `yours`. Without it, the Rolls filter lists hand rolls alone.
   */
  rollsOf?: (entry: GameEntry) => readonly EngineRoll[];
}

/** The engine rolls of an entry that match a search, by their label and detail. */
export function matchingRolls(rolls: readonly EngineRoll[], query: string): readonly EngineRoll[] {
  const folded = foldText(query.trim());
  if (folded === '') return rolls;
  return rolls.filter((roll) => foldText(`${roll.label} ${roll.detail ?? ''}`).includes(folded));
}

/** Whether the Rolls filter lists an entry: a hand roll, or a game entry with an engine roll it lists. */
function inRolls(entry: FeedEntry, options: RowOptions, query: string): boolean {
  if (entry.kind === 'roll') {
    if (options.whose === 'yours' && entry.user_id !== options.selfId) return false;
    return query === '' || foldText(options.textOf(entry)).includes(query);
  }
  if (entry.kind !== 'game' || options.rollsOf === undefined) return false;
  return matchingRolls(options.rollsOf(entry), query).length > 0;
}

const GROUP_WINDOW_MS = 5 * 60 * 1000;
const COMMAND_WINDOW_MS = 3 * 60 * 1000;
const MOVEMENT_COMMANDS = new Set(['move_party', 'turn_party']);

/** Whether a command opens a battle round: the one that resolves a round, or the one that starts a round on a grid. */
function isRound(entry: GameEntry): boolean {
  return entry.command_type === 'resolve_battle_round' || entry.command_type === 'declare_tactical_round';
}

/** Whether an end of a turn on a grid put the member's turn off to the end of the round instead of ending it. */
function isDelay(entry: GameEntry): boolean {
  return entry.events.some(
    (event) =>
      event.event_type === 'tactical_turn' &&
      event.code === 'tactical.turn.delayed' &&
      event.combatant_id === entry.actor_id,
  );
}

/**
 * Which commands share a heading: party movement together, each battle round alone, the end of one member's turn (or
 * the party's) together, and otherwise one command type. With no referee, adding a member and removing one have a heading each.
 */
function commandGroup(entry: GameEntry, noReferee: boolean): string {
  if (isRound(entry)) return 'round';
  if (entry.command_type === 'end_tactical_turn') {
    return `end_tactical_turn:${entry.actor_id ?? 'party'}:${isDelay(entry) ? 'delay' : 'end'}`;
  }
  if (entry.command_type !== null && MOVEMENT_COMMANDS.has(entry.command_type)) return 'movement';
  // The flight, and the running that goes on from it, are one act.
  if (isRunningOn(entry)) return 'evade';
  return entry.command_type ?? (noReferee ? partyChangeLabel(entry) : null) ?? 'referee';
}

/** The member whose order an entry is, when someone gave it in place of the member's player, or `null`. */
export function standsInFor(entry: GameEntry): string | null {
  return entry.for_user_id === undefined ? null : (entry.actor_id ?? null);
}

const SESSION_CODES = new Set(['game_started', 'save_restored', 'game_ended']);

/**
 * Whether the reader should see an entry. The server sends a referee everything. With the lens off, a referee
 * sees what a player sees, except for their own secret rolls.
 * A save says nothing about the adventure, so nobody reads a line for one.
 */
export function isEntryVisible(entry: FeedEntry, selfId: string | null, lens: boolean): boolean {
  if (entry.kind === 'system' && entry.code === 'save_created') return false;
  if (lens) return true;
  if (entry.kind === 'roll' && (entry.secret || entry.visibility === 'referees'))
    return entry.user_id === selfId;
  if (entry.kind === 'game') {
    if (entry.visibility === 'referees') return false;
    // The text layer gives a talk and a wait a line of their own when their events are hidden or there are none,
    // so the reader still sees who spoke and that the party waited.
    if (entry.command_type === 'parley' && entry.actor_id) return true;
    if (entry.command_type === 'wait') return true;
    return visibleEvents(entry, false).length > 0;
  }
  return entry.visibility !== 'referees' || entry.user_id === selfId;
}

/** Whether an entry has anything players can't see: a secret roll, a referee command, or a referee-only event. */
export function hasHiddenContent(entry: FeedEntry): boolean {
  if (entry.visibility === 'referees') return true;
  if (entry.kind === 'roll') return entry.secret;
  if (entry.kind === 'game') {
    return entry.events.some((event) => (event as { visibility?: string }).visibility === 'referee');
  }
  return false;
}

function matchesFilter(entry: FeedEntry, filter: FeedFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'chat':
      return entry.kind === 'chat';
    case 'rolls':
      // The Rolls filter reads `inRolls`, which also lists a game entry's engine rolls.
      return entry.kind === 'roll';
    case 'hidden':
      return hasHiddenContent(entry);
  }
}

/** Normalizes text for search: lower case, without accents. */
export function foldText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** A formatter for the day of a date, made once per time zone: building one for every entry is slow. */
function dayFormat(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let format = dayFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormats.set(key, format);
  }
  return format;
}

const dayKeys = new Map<string, string>();

function dayKey(date: Date, timeZone: string | undefined): string {
  // Entries keep their timestamps, so each one's day is formatted once.
  const cacheKey = `${timeZone ?? ''}|${date.getTime()}`;
  let key = dayKeys.get(cacheKey);
  if (key === undefined) {
    key = dayFormat(timeZone).format(date);
    if (dayKeys.size > 20_000) dayKeys.clear();
    dayKeys.set(cacheKey, key);
  }
  return key;
}

/**
 * A label for the day of an entry: "Today", "Yesterday", or "Saturday, November 21" (with the year when it isn't
 * this year).
 */
export function dayLabel(date: Date, now: Date, timeZone?: string): string {
  const key = dayKey(date, timeZone);
  if (key === dayKey(now, timeZone)) return 'Today';
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (key === dayKey(yesterday, timeZone)) return 'Yesterday';
  const sameYear =
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(date) ===
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(now);
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}

function visibilityKey(entry: FeedEntry): string {
  if (entry.visibility === 'users') return `users:${[...entry.to, entry.user_id ?? ''].sort().join(',')}`;
  if (entry.kind === 'roll' && entry.secret) return 'secret';
  return entry.visibility;
}

function time(entry: FeedEntry): number {
  const parsed = Date.parse(entry.created_at);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Builds the rows of the feed list.
 *
 * @param entries - The feed entries, oldest first.
 * @param options - The reader, the filter and search, the unread marker, and the clock.
 */
export function buildRows(entries: readonly FeedEntry[], options: RowOptions): FeedRow[] {
  const query = foldText(options.query.trim());
  const rows: FeedRow[] = [];
  let lastDay: string | null = null;
  let lastSession: string | null = null;
  let unreadPlaced = options.unreadAfter === null;

  for (const entry of entries) {
    if (!isEntryVisible(entry, options.selfId, options.lens)) continue;
    if (options.filter === 'rolls') {
      if (!inRolls(entry, options, query)) continue;
    } else {
      if (!matchesFilter(entry, options.filter)) continue;
      if (query !== '' && !foldText(options.textOf(entry)).includes(query)) continue;
    }

    const created = new Date(time(entry));
    const day = dayKey(created, options.timeZone);
    if (day !== lastDay) {
      rows.push({ type: 'day', key: `d${day}`, label: dayLabel(created, options.now, options.timeZone) });
      lastDay = day;
    }

    if (
      !unreadPlaced &&
      options.unreadAfter !== null &&
      entry.seq > options.unreadAfter &&
      entry.user_id !== options.selfId
    ) {
      rows.push({ type: 'unread', key: 'unread' });
      unreadPlaced = true;
    }

    const previous = rows.at(-1);

    if (entry.kind === 'system') {
      if (SESSION_CODES.has(entry.code)) {
        const sessionId = typeof entry.params.session_id === 'string' ? entry.params.session_id : null;
        rows.push({ type: 'session', key: `n${entry.seq}`, entry, sessionId });
        if (sessionId !== null) lastSession = sessionId;
      } else {
        rows.push({ type: 'system', key: `s${entry.seq}`, entry });
      }
      continue;
    }

    if (entry.kind === 'game') {
      if (lastSession !== null && entry.session_id !== lastSession && previous?.type !== 'session') {
        rows.push({
          type: 'session',
          key: `c${entry.seq}`,
          entry: null,
          sessionId: entry.session_id,
          adventure: entry.adventure_name,
        });
      }
      lastSession = entry.session_id;
      const movement =
        query === '' && options.filter !== 'hidden' && options.filter !== 'rolls'
          ? movementSteps(entry, options.lens)
          : null;
      const group = commandGroup(entry, options.noReferee === true);
      const before = rows.at(-1);
      const last = before?.type === 'command' ? before.entries.at(-1) : undefined;
      // One sender's commands of one kind, close together, share one heading. Each battle round has its own.
      const joins =
        before?.type === 'command' &&
        last !== undefined &&
        group !== 'round' &&
        before.group === group &&
        before.userId === entry.user_id &&
        standsInFor(last) === standsInFor(entry) &&
        last.session_id === entry.session_id &&
        time(entry) - time(last) < COMMAND_WINDOW_MS;
      const row: Extract<FeedRow, { type: 'command' }> = joins
        ? before
        : { type: 'command', key: `g${entry.seq}`, userId: entry.user_id, group, entries: [], parts: [] };
      if (!joins) rows.push(row);
      row.entries.push(entry);
      const tail = row.parts.at(-1);
      if (movement !== null && tail?.kind === 'steps') {
        tail.entries.push(entry);
        tail.steps.push(...movement.steps);
        tail.checks += movement.checks;
      } else if (movement !== null) {
        row.parts.push({
          kind: 'steps',
          key: `v${entry.seq}`,
          entries: [entry],
          steps: [...movement.steps],
          checks: movement.checks,
        });
      } else {
        row.parts.push({ kind: 'entry', key: `e${entry.seq}`, entry });
      }
      continue;
    }

    // Chat and dice rolls group by author and audience while they come close together.
    if (
      previous?.type === 'messages' &&
      previous.userId === entry.user_id &&
      visibilityKey(previous.entries[0] ?? entry) === visibilityKey(entry)
    ) {
      const last = previous.entries.at(-1);
      if (last !== undefined && time(entry) - time(last) < GROUP_WINDOW_MS) {
        previous.entries.push(entry);
        continue;
      }
    }
    rows.push({ type: 'messages', key: `m${entry.seq}`, userId: entry.user_id, entries: [entry] });
  }
  return rows;
}

/** What {@link estimateRowHeight} needs to know beyond the row. */
export interface EstimateOptions {
  /** The author's texts that show under an entry's lines: of a room, or about the creatures the party meets. */
  openTexts?: (entry: GameEntry) => readonly string[];
  /** Whether a command has a heading with who gave it. Defaults to `true`. */
  headed?: boolean;
}

/**
 * A guess at a row's height in pixels before the list measures it. An arrival sheet, the start divider's
 * description, and an opened room text are much taller than a line, so they count by the length of their text.
 */
export function estimateRowHeight(row: FeedRow, options: EstimateOptions = {}): number {
  switch (row.type) {
    case 'day':
      return 40;
    case 'session': {
      const description = row.entry === null ? null : startDescription(row.entry);
      return 64 + (description === null ? 0 : 44 + proseHeight(description));
    }
    case 'unread':
      return 32;
    case 'system':
      return 30;
    case 'messages':
      return 34 + row.entries.reduce((sum, entry) => sum + (entry.kind === 'roll' ? 76 : 22), 0);
    case 'command':
      return (
        (options.headed === false ? 12 : 34) +
        row.parts.reduce((sum, part) => {
          if (part.kind === 'steps') return sum + 26;
          const lines = Math.max(1, Math.ceil(part.entry.events.length * 0.7)) * 24;
          const rooms = (options.openTexts?.(part.entry) ?? []).reduce(
            (total, text) => total + roomDetailHeight(text),
            0,
          );
          return sum + lines + sheetHeight(part.entry) + rooms;
        }, 0)
      );
  }
}

/**
 * Whether the referee gave the entry's command for a companion whom only they order. A player's copy of the entry names
 * neither the command nor the companion, because the command can say what is on the companion's sheet. The temple's
 * patient doesn't act, so a healing that the party buys isn't one.
 */
function isCompanionCommand(entry: GameEntry): boolean {
  return (
    entry.actor_id != null &&
    entry.command_type !== 'purchase_healing' &&
    (entry.names?.companions ?? []).includes(entry.actor_id)
  );
}

/**
 * The command's label for a game entry's heading, such as "Open a door". The end of a turn on a grid names the member
 * whose turn ended or who delayed, or the party when the command ended every member's turn. A feature the party
 * worked names the act by the author's label, such as "Pull the lever".
 *
 * @param entry - The game entry.
 * @param ctx - The text context, which names the member from the entry's own recorded names first.
 * @param lens - Whether the reader is a referee with the lens on. Without it, a referee reads what a player reads.
 */
export function commandLabel(entry: GameEntry, ctx: TextContext, lens: boolean): string | null {
  if (ctx.noReferee === true && entry.command_type === null) return partyChangeLabel(entry);
  if (entry.command_type === null || (!lens && isCompanionCommand(entry))) return null;
  if (isRound(entry)) return 'Battle round';
  if (entry.command_type === 'end_tactical_turn') {
    if (!entry.actor_id) return "End the party's turn";
    const name = memberName(entry.actor_id, extendContextWithEntryNames(ctx, entry.names));
    return isDelay(entry) ? `Have ${name} act last` : `End ${possessive(name)} turn`;
  }
  if (MOVEMENT_COMMANDS.has(entry.command_type)) return commandInfo('move_party').label;
  if (entry.command_type === 'use_feature') {
    // The author's label names the act, such as "Pull the lever", and the line under it is the author's text alone.
    const used = entry.events.find((event) => event.event_type === 'feature_used');
    if (used?.event_type === 'feature_used' && used.label.trim() !== '') return used.label;
  }
  return commandInfo(isRunningOn(entry) ? 'evade' : entry.command_type).label;
}

/**
 * What a person did when they changed who is in the party of a game with no referee. bxapi counts adding and removing a
 * member as a referee's commands, so the entry names neither, and its events say which it was.
 */
function partyChangeLabel(entry: GameEntry): string | null {
  const is = (type: string) => entry.events.some((event) => event.event_type === type);
  if (is('member_added')) return 'Add a character';
  return is('member_removed') ? 'Remove from party' : null;
}

/** Whether a game entry came from a referee command, or from what the referee did with a companion they control. */
export function isRefereeCommand(entry: GameEntry): boolean {
  return (
    entry.command_type === null ||
    commandInfo(entry.command_type).kind === 'referee' ||
    isCompanionCommand(entry)
  );
}

/** The `seq` of the newest entry in a row. */
export function lastSeqOf(row: FeedRow): number | null {
  switch (row.type) {
    case 'messages':
    case 'command':
      return row.entries.at(-1)?.seq ?? null;
    case 'system':
      return row.entry.seq;
    case 'session':
      return row.entry?.seq ?? null;
    default:
      return null;
  }
}

function sameEntries(a: readonly FeedEntry[], b: readonly FeedEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

function sameRow(a: FeedRow, b: FeedRow): boolean {
  if (a.type !== b.type || a.key !== b.key) return false;
  switch (a.type) {
    case 'day':
      return b.type === 'day' && a.label === b.label;
    case 'unread':
      return true;
    case 'session':
      return (
        b.type === 'session' &&
        a.entry === b.entry &&
        a.sessionId === b.sessionId &&
        a.adventure === b.adventure
      );
    case 'system':
      return b.type === 'system' && a.entry === b.entry;
    case 'messages':
      return b.type === 'messages' && a.userId === b.userId && sameEntries(a.entries, b.entries);
    case 'command':
      return (
        b.type === 'command' &&
        a.userId === b.userId &&
        a.parts.length === b.parts.length &&
        sameEntries(a.entries, b.entries)
      );
  }
}

/**
 * Keeps the row objects that didn't change since the last build, so the list's memoized rows skip rendering when
 * one entry arrives at the bottom of a long feed.
 *
 * @param previous - The rows of the last build.
 * @param next - The rows just built.
 */
export function reuseRows(previous: readonly FeedRow[], next: FeedRow[]): FeedRow[] {
  if (previous.length === 0) return next;
  const byKey = new Map(previous.map((row) => [row.key, row]));
  return next.map((row) => {
    const old = byKey.get(row.key);
    return old !== undefined && sameRow(old, row) ? old : row;
  });
}

/** Remembers the last rows, so each build keeps the row objects that didn't change. */
export class RowCache {
  private last: FeedRow[] = [];

  reuse(next: FeedRow[]): FeedRow[] {
    this.last = reuseRows(this.last, next);
    return this.last;
  }
}
