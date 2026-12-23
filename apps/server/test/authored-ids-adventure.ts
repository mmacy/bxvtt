/**
 * An adventure whose author chose IDs that are also the names of the referee's fields: a dungeon `referee_notes`, the
 * items `engine_detail` and `referee_notes`, and the clerics' spells `referee` and `ledger`.
 */

/** A rules entry as bxapi serves it. */
type Entry = Record<string, unknown>;

/**
 * Builds the adventure's document: a bell tower with a chest in its porch.
 *
 * @param rules - bxapi's rules entries that the adventure's own ones copy.
 */
export function authoredIdsAdventure(rules: { crowbar: Entry; protection: Entry }): Entry {
  const item = (id: string, name: string) => ({
    ...rules.crowbar,
    id,
    name,
    display_name: name.toLowerCase(),
    display_name_plural: `${name.toLowerCase()}s`,
  });
  const spell = (id: string, name: string) => ({ ...rules.protection, id, name });
  return {
    kind: 'adventure',
    schema_version: 5,
    engine_version: '2.36.0',
    payload: {
      name: 'The Bell Tower at Sallow End',
      description: 'The bell rings, and nobody pulls the rope.',
      hooks: ['The ferryman hears the bell each night.'],
      town: { name: 'Sallow End', travel_turns: { referee_notes: 1 } },
      items: [item('engine_detail', 'Brass bell pull'), item('referee_notes', 'Folded score')],
      spells: [spell('referee', 'Fair hearing'), spell('ledger', 'Even count')],
      dungeons: [
        {
          id: 'referee_notes',
          name: 'The bell tower',
          levels: [
            {
              number: 1,
              width: 3,
              height: 1,
              name: 'The porch',
              light: 'daylight',
              entrance: [0, 0],
              edges: { '1,0:west': { kind: 'open', door: null }, '2,0:west': { kind: 'open', door: null } },
              areas: [
                {
                  id: 'engine_detail',
                  name: 'Porch',
                  description: 'A chest stands under the rope.',
                  cells: [[1, 0]],
                  features: [
                    {
                      id: 'referee',
                      kind: 'treasure_cache',
                      description: 'An oak chest.',
                      item_ids: ['engine_detail', 'referee_notes'],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  };
}
