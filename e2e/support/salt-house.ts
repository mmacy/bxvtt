/**
 * An invented adventure for the specs about moving: one lit level with no wandering monsters, so every walk goes the same
 * way each time.
 *
 * ```
 *      x: 0 1 2 3 4 5 6 7 8
 * y 0:            L          the loft, behind a stuck door
 * y 1:  H H H . . . . d B B  the hall, a corridor, a door, and the brine room
 * y 2:        D     O        the stairs down, and the office behind a locked door
 * ```
 */
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Actor } from './fixtures';
import { startGameWithNoReferee, type GameSetup, type StartedGame } from './game';
import { enterDungeon, setupTable } from './table';

const open = { kind: 'open' };
const door = (fields: object = {}) => ({ kind: 'door', door: { kind: 'normal', ...fields } });
const room = (id: string, name: string, description: string, cells: Array<[number, number]>) => ({
  id,
  name,
  description,
  cells,
});

/** The adventure as a document. */
function saltHouse(name: string): Record<string, unknown> {
  return {
    kind: 'adventure',
    schema_version: 5,
    engine_version: '2.36.0',
    payload: {
      name,
      description: 'The salt house at Garrow Sands has stood empty since the pans dried.',
      town: { name: 'Garrow Sands', description: 'A row of cottages behind a dune.' },
      dungeons: [
        {
          id: 'salt_house',
          name: 'The salt house',
          levels: [
            {
              number: 1,
              name: 'The ground floor',
              width: 9,
              height: 3,
              entrance: [0, 1],
              light: 'daylight',
              wandering: { chance_in_six: 0 },
              edges: {
                '1,1:west': open,
                '2,1:west': open,
                '3,1:west': open,
                '4,1:west': open,
                '5,1:west': open,
                '6,1:west': open,
                '7,1:west': door(),
                '8,1:west': open,
                '2,2:north': open,
                '4,1:north': door({ stuck: true }),
                '5,2:north': door({ locked: true }),
              },
              areas: [
                room('hall', '1. Long hall', 'Rakes hang on the wall.', [
                  [0, 1],
                  [1, 1],
                  [2, 1],
                  [2, 2],
                ]),
                room('brine_room', '2. Brine room', 'White crusts cover the vats.', [
                  [7, 1],
                  [8, 1],
                ]),
                room('loft', '3. Loft', 'Sacks lie here.', [[4, 0]]),
                room('office', '4. Office', 'A ledger lies open on a desk.', [[5, 2]]),
              ],
              transitions: [
                {
                  kind: 'stairs_down',
                  position: [2, 2],
                  to_dungeon_id: 'salt_house',
                  to_level_number: 2,
                  to_position: [0, 0],
                  to_facing: 'north',
                },
              ],
            },
            {
              number: 2,
              name: 'The cellar',
              width: 1,
              height: 1,
              light: 'daylight',
              wandering: { chance_in_six: 0 },
              edges: {},
              areas: [room('cellar', '5. Cellar', 'The floor is damp.', [[0, 0]])],
            },
          ],
        },
      ],
    },
  };
}

let copies = 0;

/** Starts a game with no referee in the salt house, with the party on its first square. */
export async function gameInTheSaltHouse(setup: { starter: Actor; friends?: Actor[] }): Promise<StartedGame> {
  copies += 1;
  const { adventure } = await setup.starter.client.addPlayableAdventure(
    saltHouse(`The salt house ${process.pid}-${copies}`),
  );
  const options: GameSetup = { ...setup, adventure: adventure.id };
  const started = await startGameWithNoReferee(options);
  const game = await enterDungeon(setup.starter.client, started.tableId, 'salt_house');
  return { ...started, game };
}

/** Starts the salt house at a table with a referee, where the first player is the caller. */
export async function tableInTheSaltHouse(setup: {
  referee: Actor;
  caller: Actor;
  player: Actor;
}): Promise<{ tableId: string; path: string }> {
  copies += 1;
  const { referee, caller, player } = setup;
  const { table, path } = await setupTable({
    referee,
    players: [caller, player],
    party: [
      { owner: caller, name: 'Flarg', classId: 'fighter' },
      { owner: player, name: 'Clarence', classId: 'cleric' },
    ],
    start: false,
  });
  const document = saltHouse(`The salt house ${process.pid}-${copies}`) as unknown as AdventureDocument;
  const { id: adventure_id } = await referee.client.uploadAdventure(table.id, document);
  await referee.client.startGame(table.id, { adventure_id, seed: 7 });
  await enterDungeon(caller.client, table.id, 'salt_house');
  return { tableId: table.id, path };
}
