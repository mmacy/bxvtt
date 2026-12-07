/**
 * Words and keys for the places the party stands in. Import this module directly (`@/app/places`) from the map,
 * which doesn't depend on the rest of the app layer.
 */

/**
 * What the referee panel calls a place the adventure keys no area for, inside a sentence: "Level 1, on the way".
 * The scene panel and the map's keyboard cursor name such a place by its level instead (`levelLabel`).
 */
export const UNKEYED_PLACE_PHRASE = 'on the way';

/**
 * The key of a place: a dungeon, a level, and the room the party stands in, or no room outside every room. Two
 * squares outside every room of one level are one place, and a level change between two such squares is a new
 * place. The scene panel opens and folds by it, and the feed can compare places with the same key.
 *
 * @param dungeonId - The dungeon's ID.
 * @param levelNumber - The level's number.
 * @param areaId - The room's ID, or `null` outside every room.
 * @returns A key such as `saltworks:2:B5`, or `saltworks:2:` outside every room.
 */
export function placeKey(dungeonId: string, levelNumber: number, areaId: string | null): string {
  return `${dungeonId}:${levelNumber}:${areaId ?? ''}`;
}
