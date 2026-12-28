/** The words and the measures of the next march against the day's: the line over the actions, and what each button does. */
import type { MoveView, TravelView } from '@bxvtt/shared/bxapi';
import type { FeedEntry, GameEvent } from '@bxvtt/shared/protocol';
import { HEX_DIRECTIONS, marchTime, type HexDirection } from '@/hexmap';

type Day = TravelView['day'];

/** The parts of the day's bar, each as a share of its width from 0 to 1. */
export interface DayBar {
  marched: number;
  left: number;
  /** The further hours of a forced march, while the party can force one. */
  forced: number;
  /** Where the chosen order ends, or `null` for no order and for one that takes no time. */
  order: number | null;
  /** Whether the order is longer than what is left of the bar. */
  past: boolean;
}

/** The rounds that a forced march adds to what is left of the day, or 0 while the party can't force one. */
function forcedRounds(day: Day): number {
  return day.can_force ? Math.max(0, day.forced_rounds_left - day.rounds_left) : 0;
}

/** Lays out the day's bar. */
export function dayBar(day: Day, move: Pick<MoveView, 'rounds'> | null): DayBar {
  const forced = forcedRounds(day);
  const whole = Math.max(1, day.marched_rounds + day.rounds_left + forced);
  const rounds = move?.rounds ?? 0;
  const end = day.marched_rounds + rounds;
  return {
    marched: day.marched_rounds / whole,
    left: day.rounds_left / whole,
    forced: forced / whole,
    order: rounds > 0 ? Math.min(1, end / whole) : null,
    past: rounds > 0 && end > whole,
  };
}

/** The bar in words: "Day's march. 4 hours marched, 4 hours left. 4 hours more by forced march. 6 hours at this pace." */
export function dayText(day: Day, move: Pick<MoveView, 'rounds'> | null): string {
  const forced = forcedRounds(day);
  const parts = [
    "Day's march.",
    `${marchTime(day.marched_rounds)} marched, ${marchTime(day.rounds_left)} left.`,
  ];
  if (forced > 0) parts.push(`${marchTime(forced)} more by forced march.`);
  if (move?.rounds != null) parts.push(paceText(move.rounds));
  return parts.join(' ');
}

function paceText(rounds: number): string {
  return rounds === 0 ? 'The crossing takes no time.' : `${marchTime(rounds)} at this pace.`;
}

/** What an order of the chosen move comes to in the day, for the button that gives it, or `null` with no estimate. */
export function orderText(move: MoveView, forced: boolean): string | null {
  if (move.rounds == null) return null;
  const pace = paceText(move.rounds);
  if (move.rounds === 0) return pace;
  const fits = forced ? move.arrives_today_forced : move.arrives_today;
  return `${pace} The crossing ${fits ? 'fits' : "won't fit"} in ${forced ? 'a forced march' : "today's march"}.`;
}

/** The direction that the players chose for the party's last march in this game, or `null`. */
export function lastHeading(feed: readonly FeedEntry[], session: string | null): HexDirection | null {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (entry?.kind !== 'game' || entry.session_id !== session) continue;
    const march = (entry.events as GameEvent[]).findLast((event) => event.event_type === 'march_ended');
    if (march?.event_type === 'march_ended')
      return HEX_DIRECTIONS.find((direction) => direction === march.direction) ?? null;
  }
  return null;
}
