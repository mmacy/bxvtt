/**
 * The turns that the session plays for confused members of a battle on a grid. The feed, the battle's playback, and a
 * screen reader read one line for each of them.
 */
import type { LooseEvent } from './types';

/** One turn that the session played for a confused member, within the events of one command. */
export interface ConfusedTurn {
  /** The member's ID. */
  id: string;
  /** The index of the event the turn begins at, in the list that {@link confusedTurns} read. */
  at: number;
  /** Whether the member moved or attacked before the turn ended. */
  acts: boolean;
}

/** The events that show a confused member doing something, with the field that names who did it. */
const DEEDS: Readonly<Record<string, string>> = {
  combatant_moved: 'combatant_id',
  combatant_faced: 'combatant_id',
  attack_rolled: 'attacker_id',
};

/**
 * Finds where each confused member's turn begins and whether they do anything in it.
 *
 * A turn begins at the member's `tactical.turn.started`. A member who had already started when the confusion caught
 * them has only the turn's end in these events, so their turn begins at the first thing they do, or at its end when
 * they do nothing.
 *
 * @param events - The events of one command, or some of them in order.
 * @param ids - The members whose turns the session played, from the feed entry's `confused_turns`.
 * @returns The turns in the order they begin.
 */
export function confusedTurns(
  events: ReadonlyArray<LooseEvent>,
  ids: readonly string[] | undefined,
): ConfusedTurn[] {
  if (ids === undefined || ids.length === 0) return [];
  return ids
    .flatMap((id): ConfusedTurn[] => {
      const turn = (code: string) =>
        events.findIndex((event) => event.code === code && event.combatant_id === id);
      const end = turn('tactical.turn.ended');
      if (end === -1) return [];
      const start = turn('tactical.turn.started');
      const from = start !== -1 && start < end ? start : 0;
      const deed = events.findIndex((event, index) => {
        const field = DEEDS[event.event_type];
        return index >= from && index < end && field !== undefined && event[field] === id;
      });
      return [{ id, at: from === start ? start : deed === -1 ? end : deed, acts: deed !== -1 }];
    })
    .sort((one, other) => one.at - other.at);
}
