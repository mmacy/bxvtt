import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import { ClientMessage, PROTOCOL_HEADER, PROTOCOL_VERSION, ReportedActivity } from '@bxvtt/shared/protocol';
import { FRAMES, WRITES } from '../src/protocol-version';
import type { TestServer, TestUser } from './helpers';
import {
  ORDER_HEADERS,
  connect,
  createCharacter,
  createTable,
  createUser,
  startServer,
  waitFor,
} from './helpers';

// Register the campaign routes so the checks cover every write.
vi.mock('../src/campaigns/switch', () => ({ CAMPAIGNS_ENABLED: true }));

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

describe('what is an order', () => {
  const HOW =
    "declare it in apps/server/src/protocol-version.ts as 'order', when a restore just before it arrives would make it act in a game that its person didn't see, or else with the reason that it isn't one";

  it('is declared for every route that writes, and for no other route', () => {
    const writes = server.server.routes.filter((route) => !/^(GET|HEAD|OPTIONS) /.test(route));
    expect(writes.length).toBeGreaterThan(0);
    const undeclared = writes.filter((route) => !Object.hasOwn(WRITES, route));
    expect(undeclared, `WRITES has no entry for ${undeclared.join(', ')}: ${HOW}`).toEqual([]);
    const gone = Object.keys(WRITES).filter((route) => !writes.includes(route));
    expect(gone, `No route is registered for ${gone.join(', ')}: remove it from WRITES`).toEqual([]);
  });

  it('is declared for every kind of frame that a client can send, and for no other', () => {
    const activities = ReportedActivity.options.map((option) => `activity ${option.shape.kind.value}`);
    const kinds = ClientMessage.options.flatMap(({ shape }) =>
      shape.type.value === 'activity' ? ['activity null', ...activities] : [shape.type.value],
    );
    const undeclared = kinds.filter((kind) => !Object.hasOwn(FRAMES, kind));
    expect(undeclared, `FRAMES has no entry for ${undeclared.join(', ')}: ${HOW}`).toEqual([]);
    const gone = Object.keys(FRAMES).filter((kind) => !kinds.includes(kind));
    expect(gone, `No client can send ${gone.join(', ')}: remove it from FRAMES`).toEqual([]);
  });
});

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
    return { id, started, save, restore, send };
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

  it.each([
    ['no version', {}],
    ['an earlier version', { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION - 1) }],
  ])(
    'is refused on every route from a page with %s, which names the game that is on',
    async (_page, version) => {
      const { id, save, restore } = await begin();
      const restored = await restore();
      const orders = Object.keys(WRITES).filter((route) => WRITES[route] === 'order');
      const send = (route: string, body: object, headers: Record<string, string>) => {
        const [method = '', url = ''] = route.split(' ');
        const path = url.replace(':tableId', id).replace(':memberId', WREN).replace(':saveId', save.id);
        return fetch(`${server.url}${path}?game_number=${restored.game_number}`, {
          method,
          headers: { authorization: `Bearer ${alice.token}`, 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ ...body, game_number: restored.game_number }),
        });
      };
      const bodies: Record<string, object> = {
        'POST /api/tables/:tableId/game/commands': { command: ENTER },
        'PATCH /api/tables/:tableId': { name: 'Bell night', settings: { auto_resolve: true } },
        'PUT /api/tables/:tableId/game/seats/:memberId': { user_id: null },
      };
      const before = await alice.client.getTable(id);
      for (const route of [...orders, 'PATCH /api/tables/:tableId']) {
        const refused = await send(route, bodies[route] ?? {}, version);
        expect([refused.status, await refused.json()], route).toMatchObject([400, { code: 'bad_request' }]);
      }
      expect(await alice.client.getGame(id)).toEqual(restored);
      expect(await alice.client.getTable(id)).toEqual(before);
      const [commands] = orders.filter((route) => route.endsWith('/commands'));
      expect((await send(commands ?? '', { command: ENTER }, ORDER_HEADERS)).status).toBe(200);
    },
  );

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

  it('restores nothing when another restore came first', async () => {
    const { id, started, save, restore } = await begin();
    const later = await alice.client.createSave(id, 'Later');
    const restored = await restore();
    // The person chose the save in the first game, and the request arrives now.
    const late = (saveId: string): Promise<unknown> =>
      alice.client.orderIn(started.game_number, () =>
        refereed ? alice.client.restoreSave(id, saveId) : alice.client.askToRestore(id, saveId),
      );
    expect(await outcome(late(later.id))).toBe('revision_conflict');
    expect(await outcome(late(save.id))).toBe('revision_conflict');
    expect(await alice.client.getGame(id)).toEqual(restored);
    expect(await outcome(restore())).toBe('ok');
  });

  it('is refused on every route without a number', async () => {
    const { id, save, restore, send } = await begin();
    const restored = await restore();
    for (const order of ORDERS) {
      if (order[3] === (refereed ? 'games' : 'refereed')) continue;
      expect(await outcome(send(order)), order.join(' ')).toBe('bad_request');
    }
    const plain = (method: string, path: string, body?: unknown) =>
      outcome(alice.client.request(method, `/api/tables/${id}${path}`, { body }));
    expect(await plain('POST', `/saves/${save.id}/restore`)).toBe('bad_request');
    expect(await plain('POST', '/game', { adventure_id: BARROW })).toBe('bad_request');
    if (refereed) expect(await plain('DELETE', '/game')).toBe('bad_request');
    else {
      const command = { command_type: 'search', character_id: WREN };
      expect(await plain('POST', '/order-questions', { command })).toBe('bad_request');
    }
    expect(await alice.client.getGame(id)).toEqual(restored);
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

describe('turning automatic rounds on', () => {
  /** A battle where every member holds and the round waits, in a game that a restore put in the place of another. */
  const waiting = async () => {
    const { id } = await createTable(alice, []);
    for (const [name, seed] of [
      ['Brenna', 11],
      ['Tomas', 12],
      ['Wren', 13],
    ] as const)
      await alice.client.addToRoster(id, (await createCharacter(alice, name, 'fighter', seed, id)).id);
    await alice.client.updateTable(id, { settings: { auto_resolve: false } });
    const started = await alice.client.startGame(id, { adventure_id: BARROW, seed: 7 });
    const east = { command_type: 'move_party', direction: 'east' };
    for (const command of [ENTER, east, east, { command_type: 'engage_battle' }])
      expect((await alice.client.sendCommand(id, command)).accepted).toBe(true);
    const save = await alice.client.createSave(id, 'At the guard room');
    const restored = await alice.client.restoreSave(id, save.id);
    expect(restored.mode).toBe('battle');
    for (const member of restored.view.encounter?.declarers ?? [])
      await alice.client.declare(id, member, { action: 'hold' });
    const turnOn = (game_number?: number): Promise<string> =>
      outcome(
        alice.client.request('PATCH', `/api/tables/${id}`, {
          body: { name: 'Bell night', settings: { auto_resolve: true }, game_number },
        }),
      );
    return { id, started, restored, turnOn };
  };

  it('resolves no round of a game that the referee never saw', async () => {
    const { id, started, restored, turnOn } = await waiting();
    const { name } = await alice.client.getTable(id);
    expect(await turnOn(started.game_number)).toBe('revision_conflict');
    expect(await turnOn()).toBe('bad_request');
    const table = await alice.client.getTable(id);
    expect([table.name, table.settings.auto_resolve]).toEqual([name, false]);
    expect((await alice.client.getGame(id)).revision).toBe(restored.revision);
    // Other changes are about the table, so they need no number.
    await alice.client.request('PATCH', `/api/tables/${id}`, { body: { settings: { autosave: false } } });
    // And the referee who sees this game has the round resolved.
    expect(await turnOn(restored.game_number)).toBe('ok');
    expect((await alice.client.getGame(id)).revision).toBe(restored.revision + 1);
  });
});

describe('the number of a game', () => {
  /** A table with a referee, in its lobby, and its number there. */
  const lobby = async () => {
    const { id } = await createTable(alice, []);
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    await alice.client.addToRoster(id, wren.id);
    const number = async (): Promise<number> => (await alice.client.getTable(id)).game_number ?? -1;
    const start = () => alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    return { id, number, start };
  };

  it('never comes back, in a game or in the lobby', async () => {
    const { id, number, start } = await lobby();
    const seen = [await number()];
    for (let round = 0; round < 2; round += 1) {
      const { game_number } = await start();
      expect(await number()).toBe(game_number);
      seen.push(await number());
      const save = await alice.client.createSave(id, 'In town');
      for (const restoreIn of ['the game', 'the lobby']) {
        if (restoreIn === 'the lobby') {
          await alice.client.endGame(id);
          seen.push(await number());
        }
        const restored = await alice.client.restoreSave(id, save.id);
        expect(await number()).toBe(restored.game_number);
        seen.push(await number());
      }
      await alice.client.endGame(id);
      seen.push(await number());
    }
    expect(seen).toEqual([...new Set(seen)].sort((a, b) => a - b));
  });

  it('refuses to end the game that a restore put in its place', async () => {
    const { id, start } = await lobby();
    const { game_number } = await start();
    const save = await alice.client.createSave(id, 'In town');
    const { game } = server.server.ctx;
    let release = (): void => undefined;
    const held = game.locked(id, () => new Promise<void>((resolve) => (release = resolve)));
    const restoring = alice.client.restoreSave(id, save.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const end = () => alice.client.orderIn(game_number, () => alice.client.endGame(id));
    const waiting = outcome(end());
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    const [, restored] = await Promise.all([held, restoring]);
    expect(await waiting).toBe('revision_conflict');
    // And when the restore is long over as the request arrives.
    expect(await outcome(end())).toBe('revision_conflict');
    expect(await alice.client.getGame(id)).toEqual(restored);
  });

  it('keeps an award for one game out of the next at the same table', async () => {
    const { id, start } = await lobby();
    const first = await start();
    await alice.client.endGame(id);
    const next = await start();
    expect(next.revision).toBe(first.revision);
    const award = { command_type: 'award_xp', character_id: WREN, amount: 100 };
    const late = alice.client.orderIn(first.game_number, () =>
      alice.client.sendCommand(id, award, first.revision),
    );
    expect(await outcome(late)).toBe('revision_conflict');
    expect((await alice.client.getGame(id)).view.party[0]?.xp).toBe(0);
  });

  it('refuses a restore and a start that someone chose before the table moved on', async () => {
    const { id, number, start } = await lobby();
    const firstLobby = await number();
    const { game_number } = await start();
    const save = await alice.client.createSave(id, 'In town');
    await alice.client.endGame(id);
    const secondLobby = await number();
    const restoreIn = (chosen: number | undefined) =>
      outcome(alice.client.orderIn(chosen, () => alice.client.restoreSave(id, save.id)));
    // Chosen in the game, or in the lobby before it, and the table is in its next lobby.
    expect(await restoreIn(game_number)).toBe('revision_conflict');
    expect(await restoreIn(firstLobby)).toBe('revision_conflict');
    expect(await outcome(alice.client.orderIn(firstLobby, start))).toBe('revision_conflict');
    expect((await alice.client.getTable(id)).phase).toBe('lobby');
    // Chosen in the lobby, and someone started a game first.
    const playing = await alice.client.orderIn(secondLobby, start);
    expect(await restoreIn(secondLobby)).toBe('revision_conflict');
    expect(await alice.client.getGame(id)).toEqual(playing);
    await alice.client.endGame(id);
    expect(await restoreIn(await number())).toBe('ok');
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
