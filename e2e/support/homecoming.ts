/**
 * An invented adventure for the town: a short barrow that wounds, sickens, and pays, and a village whose one line about a
 * shop says that it both sells gear and buys gems.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import { adventureFile } from './adventure';
import type { Actor } from './fixtures';
import { startGameWithNoReferee, type StartedGame } from './game';
import { send } from './table';

/** The dungeon's ID, which `enter_dungeon` takes. */
export const BARROW = 'thornbarrow';

/** The village's places, as the adventure names them. */
export const PLACES = {
  shop: "Pell's counter",
  temple: 'Shrine of the Shepherd',
} as const;

/** Falling stones. Like every room trap, it springs by chance as the party enters. */
const STONES = { kind: 'room', trigger: 'enter', affects: 'triggerer', effect: { damage_dice: '1d2' } };

/** A mould that sickens whoever breathes it. */
const MOULD = { kind: 'room', trigger: 'enter', affects: 'party', effect: { condition: 'diseased' } };

/** The adventure's file, as the document that the server takes. */
export function thornbarrow(): unknown {
  const room = (x: number, id: string, name: string, description: string, rest: object = {}) => ({
    id,
    name,
    description,
    cells: [[x, 0]],
    ...rest,
  });
  return JSON.parse(
    adventureFile({
      name: 'The Thorn Barrow',
      description: 'Someone has dug into the barrow above Marl End, and nobody has come out.',
      party: { min_level: 1, max_level: 1, min_size: 4, max_size: 6 },
      town: {
        name: 'Marl End',
        description: 'Six houses and a shrine stand round a duck pond.',
        offered_services: [
          { kind: 'outfitter', name: PLACES.shop, description: 'Rope and lamp oil hang from the beams.' },
          { kind: 'treasure_buyer', name: PLACES.shop, description: 'The owner has a scale for gems.' },
          { kind: 'temple', name: PLACES.temple, description: '' },
        ],
        healing_prices: { cure_light_wounds: 5, cure_disease: 5000 },
      },
      dungeons: [
        {
          id: BARROW,
          name: 'The thorn barrow',
          levels: [
            {
              number: 1,
              width: 6,
              height: 1,
              entrance: [0, 0],
              lit: true,
              edges: Object.fromEntries([1, 2, 3, 4, 5].map((x) => [`${x},0:west`, { kind: 'open' }])),
              areas: [
                room(0, 'mouth', 'Barrow mouth', 'Thorns hang over the broken stones.'),
                room(1, 'passage', 'Low passage', 'The roof sags on rotten props.', { trap: STONES }),
                room(2, 'steps', 'Broken steps', 'Stones lie where they fell.', { trap: STONES }),
                room(3, 'burial', 'Burial chamber', 'Bones lie in rows, and a jar stands among them.', {
                  features: [
                    {
                      id: 'jar',
                      kind: 'treasure_cache',
                      description: 'The jar rattles.',
                      coins: { sp: 40 },
                      valuables: [{ kind: 'gem', name: 'Moss agate', value_gp: 50 }],
                    },
                  ],
                }),
                room(4, 'pit', 'Bone pit', 'The air is grey with mould.', { trap: MOULD }),
                room(5, 'cell', 'Last cell', 'Mould covers the walls.', { trap: MOULD }),
              ],
            },
          ],
        },
      ],
      quests: [],
    }),
  );
}

/**
 * How the party comes home, by the seed of the game's dice.
 *
 * - `hurt`: Yorick has 6 of his 7 hit points, and everyone else has all of theirs.
 * - `sick`: Yorick has 3 of his 7 hit points, and all four are diseased.
 */
const HOMECOMINGS = { hurt: 2, sick: 4 } as const;

/**
 * Starts a game with no referee whose party has been to the barrow and back with the jar's gem. The four are Yorick, a
 * fighter; Runa, a cleric; Nessa, a thief; and Edda, a magic-user with one spell in the book.
 *
 * @param how - How the party comes home.
 * @param starter - The person who makes the game.
 * @param friends - Friends who join before it starts.
 */
export async function homeFromTheBarrow(
  how: keyof typeof HOMECOMINGS,
  starter: Actor,
  friends: Actor[] = [],
): Promise<StartedGame> {
  const added = await starter.client.addPlayableAdventure(thornbarrow());
  const started = await startGameWithNoReferee({
    starter,
    friends,
    adventure: added.adventure.id,
    partySeed: 31,
    seed: HOMECOMINGS[how],
  });
  const go = (command: Parameters<typeof send>[2]) => send(starter.client, started.tableId, command);
  const step = async (direction: 'east' | 'west', times: number) => {
    let game: GameState | null = null;
    for (let i = 0; i < times; i += 1) game = await go({ command_type: 'move_party', direction });
    return game;
  };
  await go({ command_type: 'enter_dungeon', dungeon_id: BARROW });
  const burial = await step('east', 3);
  const jar = burial?.view.explored
    .flatMap((level) => level.features)
    .find((feature) => feature.kind === 'treasure_cache');
  if (!jar) throw new Error('The burial chamber has no jar.');
  // Edda starts with the spell ready, so casting it leaves something to prepare in town.
  const edda = burial?.view.party.find((member) => member.name === 'Edda')?.id ?? '';
  await go({
    command_type: 'cast_spell',
    character_id: edda,
    spell_id: 'light_mu',
    mode: 'illuminate',
    targets: [edda],
  });
  await go({ command_type: 'take_treasure', feature_id: jar.id });
  await step('east', 2);
  await step('west', 5);
  return { ...started, game: await go({ command_type: 'travel_to_town' }) };
}
