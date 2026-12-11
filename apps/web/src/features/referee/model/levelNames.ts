/**
 * What the referee's screens call a level. The referee reads every level's name from the adventure document, so
 * two dungeons could be confused whenever the adventure has two or more (`final/content.md` part 2). The labels
 * come from the map's one rule, `qualifiedLevelLabel`.
 */
import { levelIsDungeon, roomName } from '@bxvtt/shared/text';
import { levelKey } from '@/map';
import {
  dungeonLabel,
  mapLevelLabel,
  qualifiedLevelLabel,
  refereeLevelNames,
  type LevelNames,
  type LevelPlace,
} from '@/features/explore/levelNames';
import type { Adventure } from './adventure';

export { dungeonLabel, qualifiedLevelLabel };
export type { LevelNames, LevelPlace };

/** What a place with no keyed area is called in the referee's labels: a corridor, a dead end, or open ground. */
export const UNKEYED_SQUARE = 'unkeyed square';

/** The names of every level and dungeon of the adventure, or none while it hasn't loaded. */
export function levelNamesOf(adventure: Adventure | null): LevelNames {
  return refereeLevelNames(adventure as unknown as Record<string, unknown> | null);
}

/** Whether the level has a name of its own. */
export function levelIsNamed(names: LevelNames, place: LevelPlace): boolean {
  return names.levels.has(levelKey(place.dungeonId, place.levelNumber));
}

/**
 * A level and a room as the Act tab names a picked place (N-26): `The Pan Halls, Warden's office`, or
 * `The Pan Halls, unkeyed square` where the cell is in no keyed area.
 */
export function levelAndRoom(names: LevelNames, place: LevelPlace, areaName: string | null): string {
  return `${qualifiedLevelLabel(names, place)}, ${areaName === null ? UNKEYED_SQUARE : roomName(areaName)}`;
}

/**
 * The secondary text of an area in a picker (N-27): the level's label, and a named level's number after it,
 * because the referee picks by number: `The Pan Halls, level 2`. An unnamed level reads `Level 1`.
 */
export function pickerPlace(names: LevelNames, place: LevelPlace): string {
  const label = qualifiedLevelLabel(names, place);
  return levelIsNamed(names, place) ? `${label}, level ${place.levelNumber}` : label;
}

/**
 * Where a way out leads, for the text after its kind (N-28): the level, then the room. A way to another dungeon
 * names that dungeon after the level, because the row's own dungeon doesn't say it: `The Pan Halls in the Old
 * Saltworks, Stair foot`. The row's kind (`Stairs down`) already says the party goes there, so no "to" leads.
 *
 * @param from - The dungeon the way out is in.
 * @param to - The level it leads to.
 * @param areaName - The room it leads to, or `null` for a square in no keyed area.
 */
export function wayOutPlace(
  names: LevelNames,
  from: string,
  to: LevelPlace,
  areaName: string | null,
): string {
  const label =
    to.dungeonId === from ? mapLevelLabel(names, to) : qualifiedLevelLabel({ ...names, qualify: true }, to);
  return `${label}, ${areaName === null ? UNKEYED_SQUARE : roomName(areaName)}`;
}

/**
 * The Key's heading for a level and the muted line under it (N-20). A named level's heading is its name, and the
 * line gives its place: `The Old Saltworks, level 2`, or `Level 2` when the adventure has one dungeon or the level
 * is named the same as its dungeon. An unnamed level's heading is `Level 1`, or `The Gull Tower, level 1` when the
 * adventure has two dungeons, and it has no line.
 */
export function keyLevelHeading(
  names: LevelNames,
  place: LevelPlace,
): { heading: string; muted: string | null } {
  const dungeon = names.dungeons[place.dungeonId]?.trim() ?? '';
  const withNumber = `${dungeonLabel(names, place.dungeonId)}, level ${place.levelNumber}`;
  const name = names.levels.get(levelKey(place.dungeonId, place.levelNumber));
  if (name === undefined) {
    return { heading: names.qualify ? withNumber : mapLevelLabel(names, place), muted: null };
  }
  const withDungeon = names.qualify && !levelIsDungeon(name, dungeon);
  return {
    heading: mapLevelLabel(names, place),
    muted: withDungeon ? withNumber : `Level ${place.levelNumber}`,
  };
}
