/**
 * Two people in a game with no referee who press at the same moment: the second press is judged by the game as the first
 * one left it, unless it was for something that is no longer so. Against a real bxapi.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { Command, GameState, Rejection } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  createFromRoll,
  createTable,
  createUser,
  startGamesAsBefore,
  startServer,
  commandFor,
} from './helpers';

const BARROW = 'builtin-barrow';
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';

const buy = (character_id: string, ...item_ids: string[]): Command => ({
  command_type: 'purchase_equipment',
  character_id,
  item_ids,
});
const step = (direction: string): Command => ({ command_type: 'move_party', direction });
const talk = (character_id: string): Command => ({ command_type: 'parley', character_id });
const WAIT: Command = { command_type: 'wait' };
const GIVE_TORCH: Command = {
  command_type: 'give_items',
  character_id: ODO,
  recipient_id: WREN,
  item_ids: ['torch'],
};

let server: TestServer;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  server = await startServer({ quotas: { tablesPerUser: 10_000 } });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/** A game in town with a fighter for each of the two. */
const begin = async (seed = 1): Promise<GameState> => {
  const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
  await bob.client.joinTable(invite_code);
  for (const [user, name, seed] of [
    [alice, 'Wren', 21],
    [bob, 'Odo', 24],
  ] as const) {
    const character = await createFromRoll(
      user,
      {
        name,
        class_id: 'fighter',
        alignment: 'lawful',
        purchases: [{ item_id: 'torch' }, { item_id: 'tinder_box' }],
        equip_item_ids: [],
      },
      seed,
    );
    await user.client.addToRoster(id, character.id);
  }
  return alice.client.startGame(id, { adventure_id: BARROW, seed });
};

/** Does what only the engine's referee commands do, which no person in the game can. */
const force = async (id: string, command: Command): Promise<GameState> => {
  const user = await alice.client.me();
  const result = await server.server.ctx.game.command(
    id,
    user,
    'referee',
    commandFor(server, id, command),
    'req_force',
  );
  expect(result.rejections).toEqual([]);
  return alice.client.getGame(id);
};

/** The game in the barrow with goblins that don't know what to make of the party. */
const meet = async (seed = 1): Promise<GameState> => {
  const { table_id: id } = await begin(seed);
  await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
  const game = await force(id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 3,
    distance_feet: 60,
    aware: true,
    party_aware: true,
    stance: 'uncertain',
  });
  expect(game.mode).toBe('encounter');
  return game;
};

type Outcome = 'done' | Rejection['code'] | { code: string; first?: string };

/** What came of a press: done, the game's reason, or the server's refusal and whose act came first. */
const outcome = async (request: ReturnType<TestUser['client']['sendCommand']>): Promise<Outcome> => {
  try {
    const { accepted, rejections } = await request;
    return accepted ? 'done' : (rejections[0]?.code ?? 'refused');
  } catch (error) {
    if (!isProblem(error)) throw error;
    const { code, acted_first } = error.problem;
    return { code, ...(acted_first === undefined ? {} : { first: acted_first.user_id }) };
  }
};

/** Bob's press reaches the server first, and Alice's was made for the same state of the game. */
const crossed = async ({ table_id, revision }: GameState, bobs: Command, alices: Command) => {
  expect(await outcome(bob.client.sendCommand(table_id, bobs, revision))).toBe('done');
  return outcome(alice.client.sendCommand(table_id, alices, revision));
};
const tooLate = () => ({ code: 'revision_conflict', first: bob.id });

/** Both kinds of game with no referee: the engine knows that a new one has none, and thinks that an older one has. */
describe.each([
  ['a new game', false],
  ['a game that began before bxapi 0.25', true],
])('in %s', (_, older) => {
  let restore: (() => void) | undefined;
  beforeAll(() => {
    if (older) restore = startGamesAsBefore(server);
  });
  afterAll(() => restore?.());

  describe('two purchases at once', () => {
    it('are both made when the party can pay for both', async () => {
      const game = await begin();
      const both = await Promise.all([
        outcome(alice.client.sendCommand(game.table_id, buy(WREN, 'sword'), game.revision)),
        outcome(bob.client.sendCommand(game.table_id, buy(ODO, 'sword'), game.revision)),
      ]);
      expect(both).toEqual(['done', 'done']);
      const { view } = await alice.client.getGame(game.table_id);
      for (const { inventory } of view.party) expect(JSON.stringify(inventory)).toContain('sword');
    });

    it("end with the game's reason when the first one spent the coin", async () => {
      const game = await begin();
      // Each cart takes more than half of what the party can pay.
      const suits = Math.floor((game.view.town_healing_funds_gp ?? 0) / 20);
      const cart = Array.from({ length: suits }, () => 'leather');
      expect(suits).toBeGreaterThan(0);
      const { table_id: id, revision } = game;
      const purchase = await bob.client.sendCommand(id, buy(ODO, ...cart), revision);
      if (purchase.pending_payment) await alice.client.answerOrder(id, purchase.pending_payment, 'pay');
      expect(await outcome(alice.client.sendCommand(id, buy(WREN, ...cart), revision))).toBe(
        'items.purchase.insufficient_funds',
      );
    });
  });

  describe('two choices for the party at once', () => {
    it('waits after a talk', async () => {
      expect(await crossed(await meet(), talk(ODO), WAIT)).toBe('done');
    });

    it('does what both chose once', async () => {
      expect(await crossed(await meet(), WAIT, WAIT)).toEqual(tooLate());
      const town = await begin();
      const night = { command_type: 'rest', kind: 'night' };
      expect(await crossed(town, night, night)).toEqual(tooLate());
    });

    it('never starts a fight with monsters whose mood a talk just changed', async () => {
      const game = await meet(4);
      expect(await crossed(game, talk(ODO), { command_type: 'engage_battle' })).toEqual(tooLate());
      expect((await alice.client.getGame(game.table_id)).view.encounter?.stance).not.toBe('uncertain');
    });

    it('refuses a talk to monsters that a fight has begun with', async () => {
      expect(await crossed(await meet(), { command_type: 'engage_battle' }, talk(WREN))).toEqual(tooLate());
    });

    it('keeps the run after a flight tied to the flight', async () => {
      const run = { ...WAIT, until_pursuit_ends: true };
      expect(await crossed(await meet(), GIVE_TORCH, run)).toEqual(tooLate());
      // Without that tie the same wait goes on.
      expect(await crossed(await meet(), GIVE_TORCH, WAIT)).toBe('done');
    });
  });

  describe('an act while a friend moves the party', () => {
    it("goes on when it doesn't depend on where the party stands, and names the friend when it does", async () => {
      const { table_id: id } = await begin();
      const enter = { command_type: 'enter_dungeon', dungeon_id: 'barrow' };
      const { game } = await alice.client.sendCommand(id, enter);
      const light = { command_type: 'light_source', character_id: WREN, item_id: 'torch', until_lit: true };
      expect(await crossed(game, step('east'), light)).toBe('done');
      const search = { command_type: 'search', character_id: WREN, kind: 'secret_doors' };
      expect(await crossed(await alice.client.getGame(id), step('west'), search)).toEqual(tooLate());
      expect(await crossed(await alice.client.getGame(id), step('east'), step('east'))).toEqual(tooLate());
      // One light is enough for two people who press in the dark.
      const now = await alice.client.getGame(id);
      const douse = { command_type: 'extinguish_source', character_id: WREN };
      const { game: dark } = await alice.client.sendCommand(id, douse, now.revision);
      expect(await crossed(dark, { ...light, character_id: ODO }, light)).toEqual(tooLate());
    });
  });
});

describe('at a table with a referee', () => {
  it('refuses the second press, whatever it is', async () => {
    const { id } = await createTable(alice, [bob]);
    const wren = await createFromRoll(
      bob,
      { name: 'Wren', class_id: 'fighter', alignment: 'lawful', purchases: [], equip_item_ids: [] },
      21,
    );
    await bob.client.addToRoster(id, wren.id);
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    expect(await outcome(bob.client.sendCommand(id, buy(WREN, 'torch'), game.revision))).toBe('done');
    const second = alice.client.sendCommand(
      id,
      { command_type: 'exchange_coins', character_id: WREN, coins: { gp: 1 }, into: 'sp' },
      game.revision,
    );
    expect(await outcome(second)).toEqual({ code: 'revision_conflict' });
  });
});
