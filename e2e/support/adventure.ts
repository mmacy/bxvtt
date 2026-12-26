/**
 * A small adventure that the suite adds from a file: one dungeon with a porch and a chapel. The party wins when it
 * enters the chapel.
 */

/** What a test changes in the adventure. Any other field goes into the file's payload as it is. */
export interface AdventureOptions {
  name?: string;
  [field: string]: unknown;
}

/** The dungeon's ID, which `enter_dungeon` takes. */
export const REEDS_DUNGEON = 'reeds';

/**
 * The adventure as a file's text.
 *
 * @param options - What differs from the adventure as it is, such as a field that the game ignores.
 */
export function adventureFile({ name = 'The Lantern in the Reeds', ...rest }: AdventureOptions = {}): string {
  const payload = {
    name,
    description:
      'A lantern burns every night in the drowned chapel past Sallow End, and nobody in the village admits to lighting it.',
    hooks: ['The eel catchers pay for a quiet marsh.', 'Your aunt was married in that chapel.'],
    party: { min_level: 1, max_level: 1, min_size: 1, max_size: 4 },
    town: { name: 'Sallow End', description: 'Nine houses on stilts, and one of them is an inn.' },
    dungeons: [
      {
        id: REEDS_DUNGEON,
        name: 'The drowned chapel',
        levels: [
          {
            number: 1,
            width: 2,
            height: 1,
            entrance: [0, 0],
            edges: { '1,0:west': { kind: 'open' } },
            areas: [
              { id: 'porch', name: 'Porch', description: 'Reeds grow through the floor.', cells: [[0, 0]] },
              { id: 'chapel', name: 'Chapel', description: 'The lantern hangs here.', cells: [[1, 0]] },
            ],
          },
        ],
      },
    ],
    quests: [
      {
        id: 'find_the_lantern',
        name: 'Find the lantern',
        objectives: [
          {
            id: 'reach_the_chapel',
            name: 'Reach the chapel',
            when: {
              pattern: {
                pattern_type: 'area_entered',
                dungeon_id: REEDS_DUNGEON,
                level_number: 1,
                area_id: 'chapel',
              },
            },
          },
        ],
        concludes_adventure: true,
      },
    ],
    ...rest,
  };
  return JSON.stringify({ kind: 'adventure', schema_version: 5, engine_version: '2.36.0', payload });
}

/**
 * A copy of a dungeon under another ID, to add to the same adventure. The IDs of its valuables are left out, because
 * an adventure's valuables can't share one.
 */
export function copyOfDungeon<T extends { id: string; name: string }>(
  dungeon: T,
  id: string,
  name: string,
): T {
  const copy = JSON.parse(
    JSON.stringify(dungeon, (key, value: unknown) =>
      key === 'valuables' && Array.isArray(value)
        ? value.map((valuable: Record<string, unknown>) => ({ ...valuable, id: '' }))
        : value,
    ),
  ) as T;
  return { ...copy, id, name };
}
