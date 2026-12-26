/**
 * Who has moved in the open round of a battle on the grid. bxapi refuses to delay the turn of a member who has spent
 * movement (`tactical.turn.already_acting`), and neither the player view nor the turn preview says who has. So this reads
 * bxapi's own events, whose `cost` is the movement that osrlib counts.
 *
 * Remove it once bxapi states whether a member can delay, and the cause when they can't (mmacy/bxapi#125).
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';

const NOBODY: ReadonlySet<string> = new Set();

/**
 * The IDs of the members who are known to have spent movement in the open round. Every event since the round opened
 * counts. When the feed here doesn't go back that far, the events after its start still belong to the open round, as no
 * event of another round follows them, but a member who moved earlier in the round is missing. That happens when the page
 * of the feed starts later, and when the game was restored from a save made in the middle of the round. A restored game is
 * a session of its own, so the entries of the game before it never count.
 *
 * @param feed - The feed entries, oldest first.
 * @param sessionId - The session of the game on screen, or `null` when there is none.
 * @param round - The number of the open round, or `null` when no round is open.
 */
export function movedThisRound(
  feed: readonly FeedEntry[],
  sessionId: string | null,
  round: number | null,
): ReadonlySet<string> {
  if (sessionId === null || round === null) return NOBODY;
  const moved = new Set<string>();
  for (const entry of feed.toReversed()) {
    if (entry.kind !== 'game') continue;
    if (entry.session_id !== sessionId) return moved;
    for (const event of entry.events.toReversed()) {
      if (event.event_type === 'tactical_round')
        return event.code === 'tactical.round.opened' && event.round === round ? moved : NOBODY;
      if (
        (event.event_type === 'combatant_moved' || event.event_type === 'combatant_blocked') &&
        event.cost > 0 &&
        event.combatant_id.startsWith('character-')
      )
        moved.add(event.combatant_id);
    }
  }
  return moved;
}
