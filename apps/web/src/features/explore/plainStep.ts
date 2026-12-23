/**
 * Whether a step did nothing but move the party or open a door, so a walk can go on after it. It is the rule that
 * `movementSteps` in the feed uses to join plain moves, with two more kinds of step: one that opens a door, and one into a
 * room that the party knows.
 */
import type { GameEvent } from '@bxvtt/shared/protocol';
import { isPlayerVisible } from '@bxvtt/shared/text';

/**
 * @param events - The events of the accepted command.
 * @param known - Whether the party had entered a room before the step, by the room's ID.
 */
export function isPlainStep(events: readonly GameEvent[], known: (areaId: string) => boolean): boolean {
  return events
    .filter((event) => isPlayerVisible(event))
    .every((raw) => {
      const event = raw as {
        event_type: string;
        code: string;
        narrative?: unknown;
        encounter?: unknown;
        location_kind?: unknown;
        location_id?: unknown;
      };
      if (typeof event.narrative === 'string' && event.narrative !== '') return false;
      switch (event.event_type) {
        case 'party_moved':
          return event.code === 'exploration.party.moved';
        case 'door':
          // A door that nothing holds open swings shut behind the party, so it does so after every door of a walk.
          return event.code === 'exploration.door.opened' || event.code === 'exploration.door.swung_shut';
        case 'wandering_check':
          return event.encounter !== true;
        case 'location_entered':
          return (
            event.location_kind === 'area' &&
            typeof event.location_id === 'string' &&
            known(event.location_id)
          );
        default:
          return false;
      }
    });
}
