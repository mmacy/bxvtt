import type { Arrival, PlayerView } from '@bxvtt/shared/protocol';

/** Where the party stands in a player view: the dungeon, the level, and the room, or `null` in town. */
export interface PartyPlace {
  dungeonId: string;
  levelNumber: number;
  /** The entered room whose cells include the party's cell, or `null` outside every room. */
  areaId: string | null;
}

/**
 * Where the party stands in a player view. The room is the one of the level's entered areas that covers the
 * party's cell, as the player view lists it.
 *
 * @param view - The player view.
 * @returns The place, or `null` in town.
 */
export function partyPlace(view: PlayerView): PartyPlace | null {
  const { location } = view;
  if (location.kind !== 'dungeon' || location.dungeon_id == null || location.level_number == null)
    return null;
  const { dungeon_id: dungeonId, level_number: levelNumber } = location;
  const level = view.explored.find(
    (entry) => entry.dungeon_id === dungeonId && entry.level_number === levelNumber,
  );
  const position = location.position;
  const area =
    position == null
      ? undefined
      : level?.areas.find((entry) => entry.cells.some(([x, y]) => x === position[0] && y === position[1]));
  return { dungeonId, levelNumber, areaId: area?.id ?? null };
}

/**
 * The places that a command put on the party's map for the first time: a dungeon new to the player view's
 * `dungeons`, a level new to `explored`, and a room new to that level's `areas`, each only where the party stands
 * after the command. Every name and text comes from the player view after the command.
 *
 * @param before - The player view before the command.
 * @param after - The player view after it.
 * @returns The arrival, or `null` when the command reached no new place.
 */
export function firstArrival(before: PlayerView, after: PlayerView): Arrival | null {
  const place = partyPlace(after);
  if (place === null) return null;
  const { dungeonId, levelNumber, areaId } = place;
  const sameLevel = (entry: { dungeon_id: string; level_number: number }) =>
    entry.dungeon_id === dungeonId && entry.level_number === levelNumber;
  const dungeonNew = !before.dungeons.some((entry) => entry.id === dungeonId);
  const levelBefore = before.explored.find(sameLevel);
  const levelAfter = after.explored.find(sameLevel);
  const areaNew =
    areaId !== null && (levelBefore === undefined || !levelBefore.areas.some((entry) => entry.id === areaId));
  const dungeon = dungeonNew ? after.dungeons.find((entry) => entry.id === dungeonId) : undefined;
  const level = levelBefore === undefined ? levelAfter : undefined;
  if (dungeon === undefined && level === undefined && !areaNew) return null;
  return {
    dungeon:
      dungeon === undefined ? null : { id: dungeon.id, name: dungeon.name, description: dungeon.description },
    level:
      level === undefined
        ? null
        : {
            dungeon_id: level.dungeon_id,
            level_number: level.level_number,
            name: level.name,
            description: level.description,
          },
    area_id: areaNew ? areaId : null,
  };
}

/**
 * Whether an arrival starts an arrival stretch: it put a dungeon or a level on the party's map. A first visit to
 * a room alone doesn't.
 *
 * @param arrival - An entry's arrival.
 */
export function startsStretch(arrival: Arrival | null): arrival is Arrival {
  return arrival !== null && (arrival.dungeon !== null || arrival.level !== null);
}

/**
 * Whether the party still stands where an arrival stretch began: on the same level, and in the room it landed in,
 * or outside every room when it landed outside every room.
 *
 * @param arrival - The current arrival.
 * @param view - The player view now.
 */
export function stillArriving(arrival: Arrival, view: PlayerView): boolean {
  const place = partyPlace(view);
  const dungeonId = arrival.level?.dungeon_id ?? arrival.dungeon?.id;
  return (
    place !== null &&
    arrival.level !== null &&
    place.dungeonId === dungeonId &&
    place.levelNumber === arrival.level.level_number &&
    place.areaId === arrival.area_id
  );
}

/**
 * The arrival whose texts the players are shown after a command: the command's own arrival when it put a dungeon
 * or a level on the map, the current one while the party stays where it began, and otherwise `null`.
 *
 * @param current - The arrival before the command.
 * @param entry - The command's arrival, from {@link firstArrival}.
 * @param view - The player view after the command.
 */
export function nextArrival(
  current: Arrival | null,
  entry: Arrival | null,
  view: PlayerView,
): Arrival | null {
  if (startsStretch(entry)) return entry;
  if (current !== null && stillArriving(current, view)) return current;
  return null;
}
