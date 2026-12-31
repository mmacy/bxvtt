/**
 * The doors that wouldn't open. In a game with no referee the server keeps a mark on each one for everyone, and the marks
 * take the place of what this browser alone remembers of a stuck or a locked door.
 */
import { discoveredDoors, type PlayerView, type DoorMark } from '@bxvtt/shared/protocol';
import { levelKey } from '@/map';
import type { DoorLore } from './lore';

/**
 * What is known of the doors, by `{dungeon}:{level}:{edge key}`.
 *
 * @param lore - What this browser remembers.
 * @param marks - The server's marks in a game with no referee.
 * @param explored - The party's map at a table with a referee.
 */
export function knownDoors(
  lore: Readonly<Record<string, DoorLore>>,
  marks: readonly DoorMark[] | undefined,
  explored: PlayerView['explored'] = [],
): Readonly<Record<string, DoorLore>> {
  const observations = marks ?? discoveredDoors(explored);
  if (marks === undefined && observations.length === 0) return lore;
  const doors: Record<string, DoorLore> = {};
  if (marks === undefined) Object.assign(doors, lore);
  else
    for (const [key, { locked: _locked, stuck: _stuck, ...rest }] of Object.entries(lore)) doors[key] = rest;
  for (const { dungeon_id, level_number, edge, mark } of observations) {
    const key = `${levelKey(dungeon_id, level_number)}:${edge}`;
    const { unlocked, ...door } = doors[key] ?? {};
    doors[key] = {
      ...door,
      ...(mark === 'locked' ? { locked: true } : { stuck: true, ...(unlocked ? { unlocked } : {}) }),
    };
  }
  return doors;
}
