import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, startServer, waitFor } from './helpers';

const BARROW = 'builtin-barrow';
const WREN = 'character-0001';
const ENTER = { command_type: 'enter_dungeon', dungeon_id: 'barrow' };

let server: TestServer;
let alice: TestUser;

/** A request's problem code, or `ok`. */
const outcome = async (request: Promise<unknown>): Promise<string> => {
  try {
    await request;
    return 'ok';
  } catch (error) {
    if (!isProblem(error)) throw error;
    return error.code;
  }
};

/** Each order as a method, a path under `/game`, and a body. A route of one kind alone says which. */
const ORDERS: [method: string, path: string, body?: Record<string, unknown>, only?: 'games' | 'refereed'][] =
  [
    ['POST', 'commands', { command: ENTER, expected_revision: 0 }],
    ['POST', 'members', { character_id: 'chr_0000000000000000000000', expected_revision: 0 }, 'refereed'],
    ['POST', `members/${WREN}/remove`, { expected_revision: 0 }, 'refereed'],
    ['PUT', `seats/${WREN}`, { user_id: null }],
    ['PUT', `declarations/${WREN}`, { declaration: { action: 'hold' } }],
    ['DELETE', `declarations/${WREN}`],
    ['POST', 'declarations/resolve', {}],
    ['POST', 'declarations/hold-for-away', {}, 'games'],
    ['PUT', `tactical/declarations/${WREN}`, { declaration: {} }],
    ['DELETE', `tactical/declarations/${WREN}`],
    ['PUT', `tactical/guards/${WREN}`, { guard: null, revision: 1, round: 0 }, 'games'],
    ['POST', 'tactical/round', { expected_revision: 0 }],
  ];

beforeAll(async () => {
  server = await startServer();
  alice = await createUser(server, 'Alice');
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

describe.each([
  ['a game with no referee', false],
  ['a table with a referee', true],
])('an order at %s', (_where, refereed) => {
  /** Starts a game that nobody has moved on, saves it, and returns its state and the way to restore it. */
  const begin = async () => {
    const { id } = refereed
      ? await createTable(alice, [])
      : await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    await alice.client.addToRoster(id, wren.id);
    const started = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    const save = await alice.client.createSave(id, 'In town');
    const restore = async (): Promise<GameState> => {
      if (refereed) return alice.client.restoreSave(id, save.id);
      const { game } = await alice.client.askToRestore(id, save.id);
      if (game === null) throw new Error('Nothing was restored.');
      return game;
    };
    const send = ([method, path, body]: (typeof ORDERS)[number], game_number?: number): Promise<unknown> => {
      const named = game_number === undefined ? {} : { game_number };
      return alice.client.request(method, `/api/tables/${id}/game/${path}`, {
        ...(body === undefined ? { query: named } : { body: { ...body, ...named } }),
      });
    };
    return { id, started, restore, send };
  };

  it('is refused on every route when a restore replaced its game before it arrived', async () => {
    const { id, started, restore, send } = await begin();
    const restored = await restore();
    // Both games are at the same revision, so only the number tells them apart.
    expect([started.revision, restored.revision]).toEqual([0, 0]);
    expect(restored.game_number).toBeGreaterThan(started.game_number ?? Infinity);
    for (const order of ORDERS) {
      if (order[3] === (refereed ? 'games' : 'refereed')) continue;
      const code = await outcome(send(order, started.game_number));
      expect(code, order.join(' ')).toBe('revision_conflict');
    }
    expect(await alice.client.getGame(id)).toEqual(restored);
    expect(await outcome(send(['POST', 'commands', { command: ENTER }], restored.game_number))).toBe('ok');
    expect((await alice.client.getGame(id)).mode).toBe('exploring');
  });

  it('is refused when it waits for the restore', async () => {
    const { id, started, restore, send } = await begin();
    const { game } = server.server.ctx;
    let release = (): void => undefined;
    const held = game.locked(id, () => new Promise<void>((resolve) => (release = resolve)));
    const restoring = restore();
    // The restore is in the queue before the order.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const order = outcome(send(['POST', 'commands', { command: ENTER }], started.game_number));
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await Promise.all([held, restoring]);
    expect(await order).toBe('revision_conflict');
    expect((await alice.client.getGame(id)).mode).toBe('town');
  });

  it('runs without a number, as it did before games had numbers', async () => {
    const { started, restore, send } = await begin();
    await restore();
    expect(
      await outcome(send(['POST', 'commands', { command: ENTER, expected_revision: started.revision }])),
    ).toBe('ok');
  });

  it('has the number from the client, which learns it from each game state', async () => {
    const { id, restore } = await begin();
    const other = new BxvttClient({ baseUrl: server.url, token: alice.token });
    const { revision } = await other.getGame(id);
    await restore();
    expect(await outcome(other.sendCommand(id, ENTER, revision))).toBe('revision_conflict');
    await other.getGame(id);
    expect(await outcome(other.sendCommand(id, ENTER, revision))).toBe('ok');
  });

  it('has the number from the WebSocket alone, after a restore and after a reconnect', async () => {
    const { id, started, restore } = await begin();
    const other = new BxvttClient({ baseUrl: server.url, token: alice.token });
    const sent: unknown[] = [];
    const request = other.request.bind(other);
    other.request = (method, path, options) => {
      sent.push(options?.body);
      return request(method, path, options);
    };
    const tab = await connect(server, { ...alice, client: other }, id);
    const { game_number } = await restore();
    await waitFor(() => tab.messages.some((message) => message.type === 'game' && message.game !== null));
    expect(await outcome(other.sendCommand(id, ENTER, started.revision))).toBe('ok');
    tab.close();
    const { game_number: next } = await restore();
    const again = await connect(server, { ...alice, client: other }, id);
    expect(await outcome(other.sendCommand(id, ENTER, 0))).toBe('ok');
    again.close();
    expect(sent).toMatchObject([{ game_number }, { game_number: next }]);
    expect(next).toBeGreaterThan(game_number ?? Infinity);
  });
});

it('is refused from a person who is no longer in the game, with the right number too', async () => {
  const bob = await createUser(server, 'Bob');
  const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
  await bob.client.joinTable(invite_code);
  const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
  await alice.client.addToRoster(id, wren.id);
  const { game_number } = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
  const { game, tables } = server.server.ctx;
  let release = (): void => undefined;
  const held = game.locked(id, () => new Promise<void>((resolve) => (release = resolve)));
  const body = { command: ENTER, game_number };
  const order = outcome(bob.client.request('POST', `/api/tables/${id}/game/commands`, { body }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  // His place goes while the order waits, as when it moves to another profile.
  tables.removeMember(id, bob.id);
  release();
  await held;
  expect(await order).toBe('not_found');
  expect((await alice.client.getGame(id)).mode).toBe('town');
});
