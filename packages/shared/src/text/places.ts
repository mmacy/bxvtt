/**
 * Levels as the feed's location lines name them. A line names a level only from the names its own feed entry
 * recorded (`TextContext.levels`), so a line keeps its words after the party learns more.
 */

import type { TextContext } from './context';
import { levelInSentence, levelIsDungeon, placeInSentence } from './format';

/**
 * The name that a feed entry recorded for a level, or `undefined` when the entry recorded none, or recorded that
 * the level has no name.
 *
 * @param dungeonId - The level's dungeon. Without one, no name can be found.
 * @param level - The level's 1-based number.
 * @param ctx - The context of the entry, with its recorded `levels`.
 */
export function recordedLevelName(
  dungeonId: string | null | undefined,
  level: number | null | undefined,
  ctx: TextContext,
): string | undefined {
  if (!dungeonId || level === null || level === undefined) return undefined;
  const name = ctx.levels?.[`${dungeonId}:${level}`]?.trim() ?? '';
  return name === '' ? undefined : name;
}

/**
 * A named level and its dungeon after a preposition: `the Pan Halls in the Old Saltworks`, or `Catacombs in the
 * temple`. The level's name lowers only a leading "The", and the dungeon's name reads as
 * {@link placeInSentence} has it. A level named the same as its dungeon is named once (see {@link levelIsDungeon}):
 * `the Old Saltworks`. Returns `undefined` for a level whose entry recorded no name, so the
 * caller keeps its wording for an unnamed level.
 *
 * @param dungeonId - The level's dungeon.
 * @param level - The level's 1-based number.
 * @param dungeon - The dungeon's name as written, such as `The Old Saltworks`.
 * @param ctx - The context of the entry, with its recorded `levels`.
 */
export function namedLevelInDungeon(
  dungeonId: string | null | undefined,
  level: number | null | undefined,
  dungeon: string,
  ctx: TextContext,
): string | undefined {
  const name = recordedLevelName(dungeonId, level, ctx);
  if (name === undefined || level === null || level === undefined) return undefined;
  const inSentence = levelInSentence(name, level);
  return levelIsDungeon(name, dungeon) ? inSentence : `${inSentence} in ${placeInSentence(dungeon)}`;
}
