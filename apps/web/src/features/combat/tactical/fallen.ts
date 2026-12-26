/**
 * Where the party's dead lie on the grid. *Raise dead* names a dead member, and bxapi lists only the bodies of monsters
 * and NPCs in `TacticalView.bodies`. So this reads the last square of each dead member from bxapi's own events.
 *
 * Remove it once bxapi lists the members' bodies too (mmacy/bxapi#126).
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import type { BodyAt } from './choices';
import type { Square } from './board';

/** Whoever can lie dead on the field: a member of the party, or a companion whom the referee controls. */
interface Mortal {
  id: string;
  conditions: readonly string[];
}

/**
 * The bodies of the party's dead whose square this browser knows, in marching order. A member who died before the battle
 * has no body on the field. Neither does one whose last move is on an earlier page of the feed, or from before a save
 * was restored, because then nobody knows the square.
 *
 * @param feed - The feed entries, oldest first.
 * @param sessionId - The session of the game on screen, or `null` when there is none.
 * @param people - The members of the party and its companions.
 */
export function fallenMembers(
  feed: readonly FeedEntry[],
  sessionId: string | null,
  people: readonly Mortal[],
): BodyAt[] {
  const dead = new Set(people.filter((one) => one.conditions.includes('dead')).map((one) => one.id));
  if (sessionId === null || dead.size === 0) return [];
  const squares = lastSquares(feed, sessionId, dead);
  return people.flatMap(({ id }) => {
    const square = squares.get(id);
    return square ? [{ id, square }] : [];
  });
}

/** The last square of each of the wanted combatants in the battle that is going on. */
function lastSquares(
  feed: readonly FeedEntry[],
  sessionId: string,
  wanted: ReadonlySet<string>,
): ReadonlyMap<string, Square> {
  const squares = new Map<string, Square>();
  for (const entry of feed.toReversed()) {
    if (entry.kind !== 'game') continue;
    if (entry.session_id !== sessionId) return squares;
    for (const event of entry.events.toReversed()) {
      // The battlefield is set before anyone is placed on it, so nothing older is of this battle.
      if (event.event_type === 'battlefield_set') return squares;
      if (event.event_type !== 'combatant_moved' && event.event_type !== 'combatant_placed') continue;
      const id = event.combatant_id;
      if (!wanted.has(id) || squares.has(id)) continue;
      const at = event.event_type === 'combatant_placed' ? event.square : event.path.at(-1);
      if (at) squares.set(id, [at[0], at[1]]);
      if (squares.size === wanted.size) return squares;
    }
  }
  return squares;
}
