import type { GameResult, TableSummary } from '@bxvtt/shared/protocol';
import { sessionModeLabel } from '@bxvtt/shared/text';
import type { BadgeTone } from '@/ui';

/** A table with its game's card, which every game with no referee has. */
export type Game = TableSummary & { card: NonNullable<TableSummary['card']> };

/** A person's tables, sorted into the places where home shows them. */
export interface SortedTables {
  /** The games with no referee that go on, or that nobody has started, the last played first. */
  games: Game[];
  /** The games with no referee that finished, the last finished first. */
  finished: Game[];
  /** The tables with a referee where the person plays. */
  playing: TableSummary[];
  /** The tables where the person is a referee. */
  refereed: TableSummary[];
}

function isGame(table: TableSummary): table is Game {
  return table.kind === 'no_referee' && table.card !== undefined;
}

/** When the person last played a game, or when it was made if they never have. */
function lastSeen(game: Game): string {
  return game.card.last_played_at ?? game.created_at;
}

export function isFinished(game: Game) {
  return (
    game.phase === 'finished' &&
    (!game.lasting || (game.game?.result === 'lost' && game.carry_on !== 'ready'))
  );
}

/** When a game finished. */
function finishedAt(game: Game): string {
  return game.game?.finished_at ?? lastSeen(game);
}

/**
 * Sorts a person's tables for home.
 *
 * @param tables - The tables, as `GET /api/tables` lists them.
 */
export function sortTables(tables: readonly TableSummary[]): SortedTables {
  const byTime = (time: (game: Game) => string) => (a: Game, b: Game) =>
    Date.parse(time(b)) - Date.parse(time(a));
  const games = tables.filter(isGame);
  const rest = tables.filter((table) => !isGame(table));
  return {
    games: games.filter((game) => !isFinished(game)).sort(byTime(lastSeen)),
    finished: games.filter((game) => isFinished(game)).sort(byTime(finishedAt)),
    playing: rest.filter((table) => table.role === 'player'),
    refereed: rest.filter((table) => table.role === 'referee'),
  };
}

/**
 * The badge for what the party of a game is doing, or that the game hasn't begun.
 *
 * @param mode - The game's mode, or `null` before the start.
 */
export function modeBadge(mode: string | null): { label: string; tone: BadgeTone } {
  return mode === null
    ? { label: 'Not started', tone: 'neutral' }
    : { label: sessionModeLabel(mode), tone: 'accent' };
}

/** How a finished game ended. */
const RESULTS: Record<GameResult, string> = { won: 'Won', lost: 'Lost', left: 'Left adventure' };

/** The badge that says where a game stands: what the party is doing, how it ended, or that it hasn't begun. */
export function gameBadge(game: Game): { label: string; tone: BadgeTone } {
  const { game: state, phase } = game;
  // The game service lost the game, or has it and can't read it.
  if (game.unavailable || state?.missing === true || state?.unreadable === true)
    return { label: "Can't load", tone: 'danger' };
  if (phase === 'between') return { label: 'Between adventures', tone: 'neutral' };
  if (game.carry_on === 'ready') return { label: 'Fallen', tone: 'neutral' };
  if (phase === 'finished') return { label: RESULTS[state?.result ?? 'lost'], tone: 'neutral' };
  return modeBadge(phase === 'lobby' || state === null ? null : state.mode);
}

/**
 * The other people in a game, such as "With Ben and Cy".
 *
 * @param people - Everyone in the game.
 * @param userId - The person who reads the line.
 * @returns The line, or `null` for a person who plays alone.
 */
export function withPeople(people: Game['card']['people'], userId: string | undefined): string | null {
  return withNames(friendsIn(people, userId).map((person) => person.name));
}

/**
 * People by name, such as "With Ben and Cy" or "With Ben, Cy, and 2 more". Three names fit, and past that the line names
 * two.
 *
 * @param names - Their names.
 * @returns The line, or `null` for no names.
 */
export function withNames(names: readonly string[]): string | null {
  const [first, second, third] = names;
  if (first === undefined) return null;
  if (second === undefined) return `With ${first}`;
  if (third === undefined) return `With ${first} and ${second}`;
  if (names.length === 3) return `With ${first}, ${second}, and ${third}`;
  return `With ${first}, ${second}, and ${names.length - 2} more`;
}

/** The people in a game who have a name, without the person who reads the page. */
export function friendsIn(
  people: Game['card']['people'],
  userId: string | undefined,
): Game['card']['people'] {
  return people.filter((person) => person.user_id !== userId && person.name !== '');
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** The start of a day in the browser's time zone. */
function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** A date in a sentence, such as "14 December", with the year when it's another one. */
export function dateText(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/**
 * When a person last played, such as "Played 5 minutes ago", "Played yesterday", or "Played on 14 December" once a week
 * has passed.
 *
 * @param iso - The time.
 * @param now - The time now.
 */
export function playedText(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const elapsed = now.getTime() - then.getTime();
  const days = Math.round((startOfDay(now) - startOfDay(then)) / (24 * HOUR));
  if (days >= 7) return `Played on ${dateText(iso, now)}`;
  if (days >= 1) return `Played ${relative.format(-days, 'day')}`;
  if (elapsed >= HOUR) return `Played ${relative.format(-Math.floor(elapsed / HOUR), 'hour')}`;
  return `Played ${relative.format(-Math.max(1, Math.floor(elapsed / MINUTE)), 'minute')}`;
}
