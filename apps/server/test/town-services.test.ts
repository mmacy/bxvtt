/**
 * What a town offers, in The Heron Market (see `fixtures/README.md`): the author's places, the commands of the kinds that
 * the town lacks, the people with uses, and a valuable that the party has to keep.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
} from './helpers';

const FIXTURE = new URL('fixtures/heron-market.adventure.json', import.meta.url);
const ADVENTURE_ID = 'sample:market';
const WREN = 'character-0001';

/** The commands that a town needs a place for. */
const AT_A_PLACE = [
  'exchange_coins',
  'offer_retainer',
  'purchase_equipment',
  'purchase_healing',
  'seek_retainers',
  'sell_treasure',
];

const placed = (game: GameState) =>
  game.commands.map((command) => command.command_type).filter((type) => AT_A_PLACE.includes(type));

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('the town in %s', (_name, kind) => {
  let server: TestServer;
  let ruth: TestUser;
  /** Plays Wren, and is the caller at a table with a referee. */
  let alice: TestUser;
  let tableId: string;

  const game = () => alice.client.getGame(tableId);
  const must = async (command: Record<string, unknown>) => {
    const result = await alice.client.sendCommand(tableId, command as Command);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result;
  };
  const codes = async (command: Record<string, unknown>) => {
    const { rejections } = await alice.client.sendCommand(tableId, command as Command);
    return rejections.map((rejection) => rejection.code);
  };

  beforeAll(async () => {
    server = await startServer({}, { 'market.json': await readFile(FIXTURE, 'utf8') });
    ruth = await createUser(server, 'Ruth');
    alice = await createUser(server, 'Alice');
    if (kind === 'present') startGamesAsBefore(server);
    const refereed = kind === 'refereed';
    tableId = refereed
      ? (await createTable(ruth, [alice])).id
      : (await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID })).id;
    const character = await createCharacter(alice, 'Wren', 'fighter', 21, tableId);
    await alice.client.addToRoster(tableId, character.id);
    if (refereed)
      await ruth.client.updateTable(tableId, {
        settings: { party_control: 'caller', caller_user_id: alice.id },
      });
    await (refereed ? ruth : alice).client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: 5 });
  });

  afterAll(async () => {
    await server.close();
  });

  it('offers only the commands that the town has a place for, and paying retainers', async () => {
    const now = await game();
    expect(placed(now).sort()).toEqual(['purchase_equipment', 'sell_treasure']);
    expect(now.commands.map((command) => command.command_type)).toEqual(
      expect.arrayContaining(['settle_retainers', 'dismiss_retainer', 'rest', 'enter_dungeon']),
    );
    expect(now.view.town_offered_services.map((place) => place.name)).toEqual([
      "Pell's counter",
      'Ada Marl, gem buyer',
    ]);
    const exchange = { command_type: 'exchange_coins', character_id: WREN, coins: { gp: 1 }, into: 'fewest' };
    expect(await codes(exchange)).toEqual(['town.service.not_offered']);
  });

  it('shows the people of the town and their uses, and nothing that is hidden', async () => {
    const people = (await game()).view.town_features;
    expect(people.map((person) => person.description)).toEqual([
      'The harbourmaster counts boats from a stool.',
      'A notice board leans in the wind.',
      'Gulls stand on the harbour wall.',
    ]);
    const [harbourmaster] = people;
    const use = (id: string | undefined) => ({
      command_type: 'use_feature',
      feature_id: harbourmaster?.id,
      use_id: id,
    });
    // The author's own ID of the hidden use reads as one that doesn't exist.
    expect(await codes(use('accuse-secret'))).toEqual(['exploration.feature.use_unknown']);
    const after = await must(use(harbourmaster?.uses[0]?.id));
    expect(after.game.view.town_features.map((person) => person.description)).toContain(
      'A tide pole stands in the mud.',
    );
    expect(after.game.view.town_features[0]?.uses.map((each) => each.label)).toEqual([
      'Ask about the customs house',
      'Pay for the key',
      'Buy the harbour',
      'Return the seal',
    ]);
    expect(JSON.stringify(after)).not.toMatch(/REFEREE-ONLY|-secret/);
    expect(findRefereeData([JSON.stringify(after)])).toEqual([]);
  });

  it('refuses a sale that has a piece the party has to keep', async () => {
    await must({ command_type: 'enter_dungeon', dungeon_id: 'customs' });
    const cache = (await game()).view.features_here[0];
    await must({ command_type: 'take_treasure', feature_id: cache });
    const { game: home } = await must({ command_type: 'travel_to_town' });
    const { valuables } = home.view.party[0]?.inventory as {
      valuables: { instance_id: string; name: string }[];
    };
    const idOf = (name: string) => valuables.find((piece) => piece.name === name)?.instance_id ?? '';
    const [seal, pearl] = [idOf('The harbour seal'), idOf('Grey pearl')];
    expect(home.view.town_sell_rejections[seal]?.map(({ code }) => code)).toEqual(['town.sell.still_needed']);
    expect(home.view.town_sell_rejections[pearl]).toEqual([]);
    expect(await codes({ command_type: 'sell_treasure', item_ids: [pearl, seal] })).toEqual([
      'town.sell.still_needed',
    ]);
    await must({ command_type: 'sell_treasure', item_ids: [pearl] });
  });
});
