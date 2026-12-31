import { isDeepStrictEqual } from 'node:util';
import type { Command, DoorMark, GameEvent, PlayerView, Rejection } from '@bxvtt/shared/protocol';

/**
 * Earlier saves can have door marks from refusals that predate bxapi's player view observations.
 * The server adds the observations when it sends the game to a player.
 */

/** The refusals that mark a door. */
const REFUSED: Readonly<Record<string, DoorMark['mark']>> = {
  'exploration.door.stuck': 'stuck',
  'exploration.door.locked': 'locked',
};

/** The events of a door that opened. */
const OPENED: readonly string[] = [
  'exploration.door.opened',
  'exploration.door.forced',
  'exploration.door.knocked',
  'exploration.door.hold_broken',
];

/**
 * The events that end what a `locked` mark says. A door can have a lock besides the wizard lock that was dispelled, and
 * it then has no mark until somebody tries it again.
 */
const NOT_LOCKED: readonly string[] = [
  'exploration.door.unlocked',
  'exploration.door.not_locked',
  'exploration.door.wizard_lock_dispelled',
];

/** The key of a cell's side in `PlayerView.explored[].edges`, where two cells share the edge between them. */
function edgeKey(x: number, y: number, direction: unknown): string | null {
  switch (direction) {
    case 'north':
      return `${x},${y}:north`;
    case 'west':
      return `${x},${y}:west`;
    case 'south':
      return `${x},${y + 1}:north`;
    case 'east':
      return `${x + 1},${y}:west`;
    default:
      return null;
  }
}

/** The edge that a mark is on, as the players' view shows it. */
function edgeOf(view: PlayerView, door: Omit<DoorMark, 'mark'>) {
  const level = view.explored.find(
    (each) => each.dungeon_id === door.dungeon_id && each.level_number === door.level_number,
  );
  return level?.edges[door.edge];
}

const sameDoor = (one: DoorMark, other: DoorMark): boolean =>
  isDeepStrictEqual({ ...one, mark: null }, { ...other, mark: null });

/**
 * Marks the door that bxapi refused to open. A new refusal of the same door replaces its mark, and a refusal to force a
 * door because it isn't stuck takes a `stuck` mark away.
 *
 * @param marks - The marks so far.
 * @param view - The player view that the command acted on, which has to show the door.
 * @param command - The refused command. Its `direction` is the side of the party's cell that the door is on.
 * @param rejections - bxapi's reasons.
 * @returns The marks after the refusal.
 */
export function markRefusedDoor(
  marks: readonly DoorMark[],
  view: PlayerView,
  command: Command,
  rejections: readonly Rejection[],
): readonly DoorMark[] {
  const mark = rejections.map(({ code }) => REFUSED[code]).find((each) => each !== undefined);
  const notStuck = rejections.some(({ code }) => code === 'exploration.door.not_stuck');
  const { dungeon_id, level_number, position } = view.location;
  if (dungeon_id == null || level_number == null || position == null) return marks;
  const edge = edgeKey(position[0], position[1], (command as Record<string, unknown>).direction);
  if (edge === null) return marks;
  if (mark === undefined) {
    const stuck: DoorMark = { dungeon_id, level_number, edge, mark: 'stuck' };
    return notStuck ? marks.filter((each) => !isDeepStrictEqual(each, stuck)) : marks;
  }
  const door: DoorMark = { dungeon_id, level_number, edge, mark };
  const shown = edgeOf(view, door);
  if (shown?.kind !== 'door' || shown.door_open === true) return marks;
  if (mark === 'locked' ? shown.door_locked : shown.door_stuck) return marks;
  if (marks.some((each) => isDeepStrictEqual(each, door))) return marks;
  return [...marks.filter((each) => !sameDoor(each, door)), door];
}

/**
 * Takes the marks off the doors that the players' view shows open.
 *
 * @param marks - The marks so far.
 * @param view - The player view.
 */
export function withoutOpenDoors(marks: readonly DoorMark[], view: PlayerView): readonly DoorMark[] {
  return marks.filter((each) => edgeOf(view, each)?.door_open !== true);
}

/**
 * Takes the marks off the doors that a command opened, also when a door is shut again by the end of it, and a `locked`
 * mark off a door that somebody unlocked or found to have no lock.
 *
 * @param marks - The marks so far.
 * @param before - The player view before the command. A door event names no level, so it is the party's level then.
 * @param events - The players' copy of the command's events.
 */
export function afterDoorEvents(
  marks: readonly DoorMark[],
  before: PlayerView,
  events: readonly GameEvent[],
): readonly DoorMark[] {
  const { dungeon_id, level_number } = before.location;
  return events.reduce<readonly DoorMark[]>((left, event) => {
    const { x, y, direction } = event as Record<string, unknown>;
    if (event.event_type !== 'door' || typeof x !== 'number' || typeof y !== 'number') return left;
    const unlocked = NOT_LOCKED.includes(event.code);
    if (!unlocked && !OPENED.includes(event.code)) return left;
    const edge = edgeKey(x, y, direction);
    return left.filter(
      (each) =>
        each.dungeon_id !== dungeon_id ||
        each.level_number !== level_number ||
        each.edge !== edge ||
        (unlocked && each.mark !== 'locked'),
    );
  }, marks);
}
