import type { GameEntry } from '@bxvtt/shared/protocol';

/**
 * The person an event moved into or out of the party, when the party card at the top of the stage shows it, or `null`:
 * a companion who joins, someone who deserts or quits, and someone who becomes a player character. The card reads these
 * out, so the feed leaves them to it outside a fight.
 */
export function changedPerson(event: GameEntry['events'][number]): string | null {
  switch (event.event_type) {
    case 'member_added':
      return event.kind === 'companion' ? event.character_id : null;
    case 'member_removed':
      return event.reason === 'deserted' || event.reason === 'quit' ? event.character_id : null;
    case 'member_kind_changed':
      return event.kind === 'player_character' ? event.character_id : null;
    default:
      return null;
  }
}
