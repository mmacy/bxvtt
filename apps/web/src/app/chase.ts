/** The feed entries that hold a chase, which the encounter's panel plays round by round as the board plays a battle's. */
import type { GameEntry } from '@bxvtt/shared/protocol';

/** A battle's round, on the range track or on the grid. The battle's board plays a chase that starts in one. */
const BATTLE_ROUNDS: ReadonlySet<string> = new Set(['battle_round', 'tactical_round']);

/** Whether a game entry has at least one round of a chase, outside a battle's round. */
export function isChaseEntry(entry: Pick<GameEntry, 'events'>): boolean {
  return (
    entry.events.some((event) => event.event_type === 'pursuit') &&
    !entry.events.some((event) => BATTLE_ROUNDS.has(event.event_type))
  );
}

/** Whether a game entry is the party running on in a chase, which belongs to the flight that began it. */
export function isRunningOn(entry: Pick<GameEntry, 'command_type' | 'events'>): boolean {
  return entry.command_type === 'wait' && isChaseEntry(entry);
}
