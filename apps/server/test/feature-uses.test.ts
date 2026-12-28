/**
 * What the party does with the things in a room, in The Reed Landing (see `fixtures/README.md`): one use or several, a
 * price in coins, in items, or in both, a use that one member does, and uses beside calm creatures and hostile ones.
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
  recordBxapi,
  startGamesAsBefore,
  startServer,
  viewHere,
  commandFor,
} from './helpers';

const FIXTURE = new URL('fixtures/reed-landing.adventure.json', import.meta.url);
const ADVENTURE_ID = 'sample:landing';
const WREN = 'character-0001';
const ODO = 'character-0002';

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('the uses of a thing in %s', (_name, kind) => {
  let server: TestServer;
  let ruth: TestUser;
  /** Plays Wren, and is the caller at a table with a referee. */
  let alice: TestUser;
  /** Plays Odo. */
  let bob: TestUser;
  let tableId: string;

  /** Sends a referee's command with the server's key. */
  const force = async (command: Record<string, unknown>) => {
    const { rejections } = await server.server.ctx.game.command(
      tableId,
      await alice.client.me(),
      'referee',
      commandFor(server, tableId, command as Command),
      'req_force',
    );
    expect(rejections).toEqual([]);
  };

  /** The thing whose description contains some words, where the party stands. */
  const thing = async (words: string) => {
    const found = viewHere(await alice.client.getGame(tableId))?.features.find((feature) =>
      feature.description.includes(words),
    );
    if (found === undefined) throw new Error(`Nothing here reads "${words}".`);
    return found;
  };

  const labels = async (words: string) => (await thing(words)).uses.map((use) => use.label);

  /** The command for one use of a thing. */
  const useOf = async (words: string, label: string, more: Record<string, unknown> = {}) => {
    const feature = await thing(words);
    const use = feature.uses.find((each) => each.label === label);
    if (use === undefined) throw new Error(`${words} has no "${label}".`);
    return { command_type: 'use_feature', feature_id: feature.id, use_id: use.id, ...more } as Command;
  };

  /** Sends a command that has to be accepted. */
  const must = async (user: TestUser, command: Record<string, unknown>) => {
    const result = await user.client.sendCommand(tableId, command as Command);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result;
  };

  const torches = (game: GameState, id: string) =>
    JSON.stringify(game.view.party.find((member) => member.id === id)?.inventory).split('"torch"').length - 1;

  beforeAll(async () => {
    const text = await readFile(FIXTURE, 'utf8');
    server = await startServer({}, { 'landing.json': text });
    ruth = await createUser(server, 'Ruth');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    if (kind === 'present') startGamesAsBefore(server);
    const refereed = kind === 'refereed';
    if (refereed) {
      tableId = (await createTable(ruth, [alice, bob])).id;
    } else {
      const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
      await bob.client.joinTable(table.invite_code);
      tableId = table.id;
    }
    for (const [user, name, seed] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const) {
      const character = await createCharacter(user, name, 'fighter', seed, tableId);
      await user.client.addToRoster(tableId, character.id);
    }
    if (refereed)
      await ruth.client.updateTable(tableId, {
        settings: { party_control: 'caller', caller_user_id: alice.id },
      });
    await (refereed ? ruth : alice).client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: 5 });
    await force({ command_type: 'grant_coins', character_id: WREN, coins: { gp: 40 } });
    await force({ command_type: 'grant_item', character_id: WREN, item_id: 'torch', quantity: 4 });
    await must(alice, { command_type: 'enter_dungeon', dungeon_id: 'landing' });
    await must(alice, { command_type: 'move_party', direction: 'east' });
  });

  afterAll(async () => {
    await server.close();
  });

  it('lists each use on offer with its price and its reasons, and never a hidden one', async () => {
    expect(await labels('green bell')).toEqual(['Ring the bell']);
    const { uses } = await thing('ferryman');
    expect(uses).toMatchObject([
      { label: 'Ask about the river', price: null, rejections: [] },
      { label: 'Pay the toll', price: { value_cp: 250, items: [] }, rejections: [] },
      {
        label: 'Buy the ferry',
        price: { value_cp: 90_000_000 },
        rejections: [
          { code: 'exploration.feature.cannot_pay', params: { refusal: 'He laughs at the purse.' } },
        ],
      },
    ]);
    for (const use of uses) expect(use.id).toMatch(/^use:/);
  });

  it("refuses a player's authored use ID without asking bxapi, for a hidden use and for one on offer", async () => {
    const calls = recordBxapi(server);
    const feature_id = (await thing('ferryman')).id;
    try {
      for (const use_id of ['ask-secret', 'name-secret', 'no-such-use']) {
        const command = { command_type: 'use_feature', feature_id, use_id } as const;
        const refused = await alice.client.sendCommand(tableId, command);
        expect(refused).toMatchObject({
          accepted: false,
          rejections: [{ code: 'exploration.feature.use_unknown', params: { use: use_id } }],
        });
      }
      expect(calls.posts('/commands')).toEqual([]);
    } finally {
      calls.stop();
    }
  });

  it('takes a price in items, in coins and items, and nothing for a use the party can’t pay for', async () => {
    const before = await alice.client.getGame(tableId);
    const refused = await alice.client.sendCommand(tableId, await useOf('heron', 'Gild the heron'));
    expect(refused.rejections.map(({ code }) => code)).toEqual(['exploration.feature.cannot_pay']);
    expect(torches(refused.game, WREN)).toBe(torches(before, WREN));
    const lamp = await must(alice, await useOf('heron', 'Light the lamp'));
    expect(lamp.events).toContainEqual(
      expect.objectContaining({ event_type: 'items_removed', item_ids: ['torch'] }),
    );
    const gift = await must(alice, await useOf('heron', 'Leave an offering'));
    expect(gift.events).toContainEqual(
      expect.objectContaining({
        event_type: 'items_removed',
        item_ids: ['torch', 'torch'],
        coins_gp_value: 5,
      }),
    );
  });

  it("is the order of the member it names, and the party's when it names nobody", async () => {
    const sleeping = { command_type: 'set_member_condition', character_id: WREN, condition: 'asleep' };
    await force(sleeping);
    const [ask] = (await thing('ferryman')).uses;
    expect(ask?.member_rejections).toMatchObject({
      [WREN]: [{ code: 'session.command.member_incapacitated' }],
      [ODO]: [],
    });
    const forOdo = await useOf('ferryman', 'Ask about the river', { character_id: ODO });
    if (kind === 'refereed') {
      // The caller names any member, as before.
      await must(alice, forOdo);
    } else {
      await expect(alice.client.sendCommand(tableId, forOdo)).rejects.toMatchObject({
        problem: { code: 'forbidden' },
      });
      // While Bob is away, whoever is here stands in for him.
      await bob.client.setAway(tableId, true);
      await must(alice, forOdo);
      await bob.client.setAway(tableId, false);
      await must(bob, forOdo);
    }
    const { events } = await must(alice, await useOf('ferryman', 'Ask about the river'));
    expect(events.find((event) => event.event_type === 'feature_used')).toMatchObject({
      character_id: ODO,
      narrative: 'He says the water is low.',
    });
    await force({ ...sleeping, command_type: 'clear_member_condition' });
  });

  it('does a use once when two people choose it together, and refuses the other', async () => {
    const pay = await useOf('ferryman', 'Pay the toll');
    const { revision } = await alice.client.getGame(tableId);
    const other = kind === 'refereed' ? ruth : bob;
    const [first, second] = await Promise.allSettled([
      alice.client.sendCommand(tableId, pay, revision),
      other.client.sendCommand(tableId, pay, revision),
    ]);
    const done = [first, second].filter(({ status }) => status === 'fulfilled');
    expect(done).toHaveLength(1);
    // Someone whose screen is up to date and who still sends the handle gets the game's own answer.
    const late = await alice.client.sendCommand(tableId, pay);
    expect(late.rejections.map(({ code }) => code)).toEqual(['exploration.feature.use_unknown']);
    expect(await labels('ferryman')).toEqual(['Ask about the river', 'Board the ferry', 'Buy the ferry']);
  });

  it('offers a use beside calm creatures, and refuses each one while creatures that aren’t calm are here', async () => {
    const bell = await useOf('green bell', 'Ring the bell');
    const met = await must(alice, { command_type: 'move_party', direction: 'east' });
    expect(met.game.mode).toBe('encounter');
    // The bell is in the room the party left.
    const left = await alice.client.sendCommand(tableId, bell);
    expect(left.rejections.map(({ code }) => code)).toEqual(['exploration.feature.unknown']);
    await must(alice, await useOf('winch', 'Turn the winch'));
    await must(alice, { command_type: 'part_ways' });
    const { game } = await must(alice, { command_type: 'move_party', direction: 'east' });
    expect(game.mode).toBe('encounter');
    const { uses } = await thing('eel tank');
    expect(uses.map((use) => use.rejections.map(({ code }) => code))).toEqual([
      ['exploration.feature.not_calm'],
      ['exploration.feature.not_calm'],
    ]);
  });

  it('sends no player the hidden use, a note, or an ID of the author’s', () => {
    const secrets = ['REFEREE-ONLY', 'drowned', 'toll-secret', 'buy-secret', 'toll-paid-secret'];
    expect(findRefereeData([...alice.received, ...bob.received], secrets)).toEqual([]);
  });
});
