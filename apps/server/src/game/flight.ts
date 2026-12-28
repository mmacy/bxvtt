import type { PlayerView } from '@bxvtt/shared/protocol';
import { clockDays, ROUNDS_PER_TURN } from '@bxvtt/shared/text';

/** Rounds in an hour of game time. */
const ROUNDS_PER_HOUR = ROUNDS_PER_TURN * 6;

/**
 * What a day of flight changes on the map of the wilderness, even when the party ends the day on the hex where it began:
 * the days that the party has fled, the groups that follow it, and the day of the calendar. An act or a question from
 * before a change in any of them is about a party that has since run for a day or slept.
 *
 * @param view - The player view.
 * @returns The three, or `null` when the party isn't on the map.
 */
export function flightOf({
  location,
  encounter,
  clock_rounds: clock,
  start_hour: startHour,
}: Pick<PlayerView, 'location' | 'encounter' | 'clock_rounds' | 'start_hour'>): readonly unknown[] | null {
  if (location.kind !== 'wilderness') return null;
  return [
    encounter?.flight_days ?? null,
    encounter?.groups.filter((group) => group.pursuing).map((group) => group.id) ?? [],
    clockDays(clock + (startHour ?? 0) * ROUNDS_PER_HOUR),
  ];
}
