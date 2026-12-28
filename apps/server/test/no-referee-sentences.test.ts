import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { Command, GameState, Problem, ServerMessageOf, TownPlaceActivity } from '@bxvtt/shared/protocol';
import { BxapiProblem, BxapiUnreachable } from '../src/bxapi';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createTable,
  createUser,
  startServer,
  TABLE_WORDS,
  viewHere,
  waitFor,
  WITHOUT_A_MAP,
  commandFor,
  ORDER_HEADERS,
} from './helpers';
import { markedAdventure } from './no-referee-adventure';

const MILL = 'sample:mill';
const BARROW = 'builtin-barrow';
const SEED = 715_202_612_239;
/** The ID of nobody. */
const NOBODY = `usr_${'x'.repeat(22)}`;
const EAST = { command_type: 'move_party', direction: 'east' } as const;

/** The problem that a request ends with. */
async function problemOf(request: Promise<unknown>): Promise<Problem> {
  const error = await request.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (isProblem(error)) return error.problem;
  throw error ?? new Error('The server refused nothing.');
}

/** Every text of a problem that a person could read. */
const textsOf = ({ detail, errors = [] }: Problem): string[] => [
  detail,
  ...errors.map((error) => error.message),
];

let server: TestServer;
/** Starts each game. */
let alice: TestUser;
let bob: TestUser;
/** Is in each game with no character. */
let cass: TestUser;
let millFile: string;
const open: TestConnection[] = [];

interface Game {
  id: string;
  invite: string;
  wren: string;
}

/** A new game of three with Alice's fighter and Bob's. */
const gather = async (adventure_id = MILL): Promise<Game> => {
  const { id, invite_code: invite } = await alice.client.createTable({ kind: 'no_referee', adventure_id });
  await bob.client.joinTable(invite);
  await cass.client.joinTable(invite);
  for (const [user, name, seed] of [
    [alice, 'Wren', 21],
    [bob, 'Odo', 24],
  ] as const)
    await user.client.addToRoster(id, (await createCharacter(user, name, 'fighter', seed, id)).id);
  const { roster } = await alice.client.getTable(id);
  return { id, invite, wren: roster[0]?.id ?? '' };
};

/** Starts a game in town. */
const begin = async (adventure_id = MILL): Promise<Game> => {
  const game = await gather(adventure_id);
  await alice.client.startGame(game.id, { adventure_id, seed: SEED });
  return game;
};

const tab = async (user: TestUser, id: string): Promise<TestConnection> => {
  const connection = await connect(server, user, id);
  open.push(connection);
  return connection;
};

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  millFile = markedAdventure(goblin);
  server = await startServer({ quotas: { tablesPerUser: 10_000 } }, { 'mill.json': millFile });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  for (const connection of open.splice(0)) connection.close();
});

afterAll(() => server.close(), 60_000);

/** Every route about one table. */
const tableRoutes = (): string[] =>
  server.server.routes.filter((route) => route.includes('/api/tables/:tableId'));

/** A route as a request about a table, where every other ID matches nothing. */
const requestFor = (route: string, id: string, memberId = 'character-0009') => {
  const [method = '', url = ''] = route.split(' ');
  const path = url
    .replace(':tableId', id)
    .replace(':kind', url.includes('/notes/') ? 'referee' : 'monsters')
    .replace(':memberId', memberId)
    .replace(':userId', alice.id)
    .replace(/:\w+/g, 'missing');
  return { method, path };
};

const must = async (user: TestUser, id: string, command: Record<string, unknown>): Promise<GameState> => {
  const result = await user.client.sendCommand(id, command as never);
  expect(result.rejections, JSON.stringify(command)).toEqual([]);
  return result.game;
};

/** Does what only the engine's referee commands do, which no person in the game can. */
const force = async (id: string, command: Command, by = alice): Promise<void> => {
  const user = await by.client.me();
  const result = await server.server.ctx.game.command(
    id,
    user,
    'referee',
    commandFor(server, id, command),
    'req_force',
  );
  expect(result.rejections).toEqual([]);
};

const WREN = 'character-0001';
const kill = (id: string, character_id: string, by = alice) =>
  force(id, { command_type: 'damage_member', character_id, amount: 1000 }, by);

/** Starts a game and takes the party to the goblin. */
const meet = async (combat_mode: 'abstract' | 'tactical' = 'abstract'): Promise<Game> => {
  const game = await gather();
  const { id } = game;
  await alice.client.updateTable(id, { settings: { ruleset: { ...WITHOUT_A_MAP, combat_mode } } });
  await alice.client.startGame(id, { adventure_id: MILL, seed: 5 });
  await must(alice, id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
  await must(alice, id, EAST);
  const beside = await must(alice, id, EAST);
  await must(alice, id, { command_type: 'use_feature', feature_id: viewHere(beside)?.features[0]?.id });
  expect((await must(alice, id, EAST)).mode).toBe('encounter');
  return game;
};

describe('every refusal in a game with no referee', () => {
  /**
   * Asks every route of a table for something it refuses, as each person, and returns the problems.
   *
   * @param memberId - The member that a route names, which nobody in the party is unless a test says so.
   * @param users - Who asks. Neither started the game, so nobody may delete it.
   */
  const refuseAll = async (
    id: string,
    bodies: object[],
    memberId = 'character-0009',
    users = [bob, cass],
  ): Promise<Problem[]> => {
    const problems: Problem[] = [];
    // Nothing refuses a member who leaves.
    const routes = tableRoutes().filter((route) => !route.endsWith('/leave'));
    for (const route of routes) {
      const { method, path: plain } = requestFor(route, id, memberId);
      const sent = method === 'GET' || method === 'DELETE' ? [undefined] : bodies;
      let requests = sent.map((body) => ({ path: plain, body }));
      // An order needs the game's number to get past that refusal. One goes without it.
      if (method !== 'GET' && /\/(game(\/.*)?|restore|order-questions)$/.test(plain)) {
        const game_number = server.server.ctx.tables.gameNumber(id);
        const path = `${plain}?game_number=${game_number}`;
        const numbered = sent.map((body) => ({ path, body: body && { ...body, game_number } }));
        requests = [...requests.slice(0, 1), ...numbered];
      }
      for (const user of users)
        for (const { path, body } of requests) {
          const response = await fetch(server.url + path, {
            method,
            headers: {
              ...ORDER_HEADERS,
              authorization: `Bearer ${user.token}`,
              ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          if (response.ok) continue;
          const problem = (await response.json()) as Problem;
          expect(response.status, `${route}: ${problem.detail}`).toBeLessThan(500);
          expect(problem.no_referee, `${route}: ${problem.detail}`).toBe(true);
          problems.push(problem);
        }
    }
    return problems;
  };

  /** Checks problems for the words of a table with a referee. */
  const checkWords = (problems: Problem[]): void => {
    for (const problem of problems)
      for (const text of textsOf(problem)) expect(text, problem.code).not.toMatch(TABLE_WORDS);
  };

  it('has no word of a table, on every route and in every state of a game', async () => {
    const bodies = [
      {},
      { adventure_id: 'sample:other' },
      { command: { command_type: 'move_party', direction: 'north' } },
      { command: { command_type: 'grant_treasure' } },
      { command: { command_type: 'no_such_command' } },
      { command: { command_type: 'rest' } },
      { user_id: NOBODY },
      { kind: 'chat', text: 'Hello', to: [NOBODY] },
      { kind: 'chat', text: 'Hello', to: [bob.id, cass.id] },
      { kind: 'roll', notation: '1d6', secret: true },
      { kind: 'pin', dungeon_id: 'mill', level_number: 1, x: 0, y: 0, text: 'Here', visibility: 'referees' },
      { fill_with_hold: true },
      { answer: 'agree' },
    ];
    const { id } = await gather();
    const before = await refuseAll(id, bodies);
    checkWords(before);
    await alice.client.startGame(id, { adventure_id: MILL, seed: SEED });
    const town = await refuseAll(id, bodies);
    checkWords(town);
    await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await bob.client.setAway(id, true);
    const away = await refuseAll(id, bodies);
    checkWords(away);
    const codes = new Set([...before, ...town, ...away].map((problem) => problem.code));
    // The states and the bodies reach these at least.
    for (const code of [
      'bad_request',
      'forbidden',
      'game_active',
      'no_game',
      'not_found',
      'referee_required',
      'unknown_command',
      'validation_error',
    ])
      expect([...codes], code).toContain(code);
    // The people can ask for a referee's command, and hear only that it did nothing.
    const { client } = alice;
    const spawn = client.sendCommand(id, { command_type: 'damage_member', character_id: 'character-0001' });
    expect(await problemOf(spawn)).toMatchObject({ code: 'referee_command', detail: "That didn't work." });
  }, 120_000);

  /** What the people ask for in a fight, most of which some moment of it refuses. */
  const FIGHT = [
    {},
    { command: { command_type: 'engage_battle' } },
    { command: { command_type: 'parley', character_id: WREN } },
    { command: { command_type: 'evade' } },
    { command: { command_type: 'turn_undead', character_id: WREN } },
    { command: { command_type: 'cast_spell', character_id: WREN, spell_id: 'sleep' } },
    { command: { command_type: 'resolve_battle_round', declarations: [] } },
    { command: { command_type: 'declare_tactical_round', declarations: [] } },
    { command: { command_type: 'end_tactical_turn', character_id: WREN } },
    { command: { command_type: 'end_encounter' } },
    { command: { command_type: 'travel_to_town' } },
    { declaration: { character_id: WREN, action: 'hold' } },
    { declaration: { action: 'attack', target_group_id: 'nobody', weapon_id: 'sword' } },
    { fill_with_hold: true },
    { round: 7 },
    { answer: 'agree' },
    { recipient_id: null },
    { character_id: 'missing' },
    { user_id: NOBODY },
  ];

  it.each(['abstract', 'tactical'] as const)(
    'has no word of a table in an encounter and a battle (%s)',
    async (mode) => {
      const { id } = await meet(mode);
      // These would end the encounter, and any member may do them.
      const ends = /engage_battle|parley|evade|end_encounter/;
      const inEncounter = await refuseAll(
        id,
        FIGHT.filter((body) => !ends.test(JSON.stringify(body))),
        WREN,
      );
      checkWords(inEncounter);
      expect(inEncounter.map(({ code }) => code)).toContain('not_in_battle');
      expect(inEncounter.map(({ detail }) => detail)).toContain('Alice plays Wren.');
      const { mode: fought } = await must(alice, id, { command_type: 'engage_battle' });
      expect(fought).toBe(mode === 'tactical' ? 'tactical' : 'battle');
      checkWords(await refuseAll(id, FIGHT, WREN));
      checkWords(await refuseAll(id, FIGHT));
      if (mode === 'tactical') {
        await alice.client.openTacticalRound(id);
        checkWords(await refuseAll(id, FIGHT, WREN));
      }
      const early = await problemOf(bob.client.resolveRound(id, { fill_with_hold: true } as never));
      expect(early.detail).not.toMatch(TABLE_WORDS);
    },
    120_000,
  );

  it('has no word of a table once the game is over, and when its player leaves', async () => {
    const { id } = await begin();
    // Outside town, nobody takes the character that Alice leaves out of the party.
    await must(alice, id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await alice.client.leaveTable(id);
    // Nobody plays Wren, and Bob has the game now.
    const inPlay = FIGHT.filter((body) => !JSON.stringify(body).includes('travel_to_town'));
    checkWords(await refuseAll(id, inPlay, WREN, [cass]));
    for (const member of [WREN, 'character-0002']) await kill(id, member, bob);
    expect((await bob.client.getTable(id)).phase).toBe('finished');
    // Cass has no character, and Bob's is dead.
    const over = await refuseAll(id, FIGHT, WREN, [cass]);
    checkWords(over);
    expect(over.map(({ detail }) => detail)).toContain('Only Bob can delete this game.');
    expect(
      await problemOf(bob.client.sendCommand(id, { command_type: 'rest', kind: 'night' })),
    ).toMatchObject({ no_referee: true });
  }, 60_000);

  it('has no word of a table for a person whose place moved to another browser', async () => {
    const { id, invite } = await begin();
    const visitor = await createUser(server, 'Visitor');
    const { request_id } = await visitor.client.requestRejoin(invite, bob.id);
    await alice.client.approveRejoin(id, request_id);
    const moved = tableRoutes().filter((route) => !/\/(leave|take-back|accept)$/.test(route));
    for (const route of moved) {
      const { method, path } = requestFor(route, id);
      const body = method === 'GET' || method === 'DELETE' ? {} : { body: '{}' };
      const headers = {
        ...ORDER_HEADERS,
        authorization: `Bearer ${bob.token}`,
        ...('body' in body ? { 'content-type': 'application/json' } : {}),
      };
      const response = await fetch(server.url + path, { method, headers, ...body });
      const problem = (await response.json()) as Problem;
      expect(response.status, route).toBe(404);
      checkWords([problem]);
    }
    // The visitor has Bob's place, so there is nothing for them to take back or accept.
    for (const route of ['take-back', 'accept']) {
      const response = await fetch(`${server.url}/api/tables/${id}/moved-place/${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${visitor.token}` },
      });
      if (!response.ok) checkWords([(await response.json()) as Problem]);
    }
    await bob.client.takePlaceBack(id);
  }, 60_000);

  it('has no word of a table for a visitor with the invite', async () => {
    const { id, invite } = await gather();
    const bobs = await tab(bob, id);
    const visitor = await createUser(server, 'Dan');
    const online = await problemOf(visitor.client.requestRejoin(invite, bob.id));
    expect(online).toMatchObject({ code: 'rejoin_member_online', no_referee: true, name: 'Bob' });
    bobs.close();
    const gone = await problemOf(visitor.client.requestRejoin(invite, NOBODY));
    expect(gone).toMatchObject({
      code: 'not_found',
      no_referee: true,
      detail: "That's no longer here. Reload the page.",
    });
    checkWords([online, gone]);
  });

  it('has no word of a table when the game service fails', async () => {
    const { id } = await begin();
    const { bxapi } = server.server.ctx;
    const failure = (status: number, code: string) =>
      new BxapiProblem(status, { code, detail: 'The table is full.', status }, null);
    const requests = [
      () => alice.client.createSave(id, 'Now'),
      () => alice.client.rollParty(id),
      () => alice.client.sendCommand(id, EAST),
      () => alice.client.rollAbilities(id),
      () => alice.client.addPlayableAdventure(JSON.parse(millFile)),
      () => alice.client.rollPlayableAdventure({ town: 'Hollin' }),
    ];
    const problems: Problem[] = [];
    for (const error of [
      failure(507, 'storage_full'),
      failure(409, 'session_busy'),
      failure(500, 'internal'),
      failure(429, 'rate_limited'),
      new BxapiUnreachable('No answer.', false),
    ])
      for (const request of requests) {
        vi.spyOn(bxapi, 'post').mockRejectedValue(error);
        vi.spyOn(bxapi, 'request').mockRejectedValue(error);
        const thrown = await request().then(
          () => null,
          (each: unknown) => each,
        );
        vi.restoreAllMocks();
        if (isProblem(thrown)) problems.push(thrown.problem);
      }
    checkWords(problems);
    const detailOf = (code: string) =>
      new Set(problems.filter((problem) => problem.code === code).map((problem) => problem.detail));
    expect([...detailOf('bxapi_storage_full')]).toEqual([
      "Server storage is full, so nobody can play or save. Delete games and saves you don't need, or ask the server host to raise the limit.",
    ]);
    expect(detailOf('session_busy')).toContain('The game is busy with another action. Wait a moment.');
  }, 60_000);

  it('keeps the words of a table with a referee for that table', async () => {
    const ruth = await createUser(server, 'Ruth');
    const table = await createTable(ruth, [bob]);
    expect(
      await problemOf(bob.client.clearAnnotations(table.id, { dungeon_id: 'mill', level_number: 1 })),
    ).toMatchObject({
      code: 'referee_required',
      detail: 'Only a referee of this table can do that.',
    });
    const { bxapi } = server.server.ctx;
    const full = new BxapiProblem(507, { code: 'storage_full', detail: 'Full.', status: 507 }, null);
    vi.spyOn(bxapi, 'post').mockRejectedValue(full);
    const problem = await problemOf(ruth.client.rollAbilities(table.id));
    expect(problem.detail).toContain('A referee can delete tables and saves');
    expect(problem).not.toHaveProperty('no_referee');
  });

  it("tells a stranger and a person who was removed nothing about a game, not even that it's one", async () => {
    const { id, invite } = await begin();
    const ruth = await createUser(server, 'Ruth');
    const dan = await createUser(server, 'Dan');
    const table = await createTable(ruth, [cass]);
    await alice.client.removeMember(id, cass.id);
    await ruth.client.removeMember(table.id, cass.id);
    /** What one person hears about a table, without the ID that they sent. */
    const heard = async (user: TestUser, route: string, tableId: string, body: unknown) => {
      const { method, path } = requestFor(route, tableId);
      const noBody = method === 'GET' || method === 'DELETE';
      const response = await fetch(server.url + path, {
        method,
        headers: {
          ...ORDER_HEADERS,
          authorization: `Bearer ${user.token}`,
          ...(noBody ? {} : { 'content-type': 'application/json' }),
        },
        ...(noBody ? {} : { body: JSON.stringify(body) }),
      });
      const { request_id: _id, ...problem } = (await response.json()) as Problem;
      return JSON.stringify([response.status, problem]).replaceAll(tableId, 'ID');
    };
    for (const route of tableRoutes())
      for (const user of [dan, cass])
        for (const body of [{}, { user_id: alice.id }, { command: EAST }]) {
          const about = await heard(user, route, id, body);
          expect(about, `${user.name}: ${route}`).toBe(await heard(user, route, table.id, body));
          expect(about).not.toMatch(/no_referee|Alice|Wren/);
        }
    // The code that Cass knew ended with the removal, so it's a wrong one now, as any other is.
    const { request_id: _old, ...old } = await problemOf(cass.client.joinTable(invite));
    const { request_id: _wrong, ...wrong } = await problemOf(cass.client.joinTable('WRNG-CODE-0000'));
    expect(old).toEqual(wrong);
    expect(old).not.toHaveProperty('no_referee');
  }, 60_000);

  it("doesn't tell a person who left who plays a character of theirs now", async () => {
    const { id } = await gather();
    const mira = await createCharacter(cass, 'Mira', 'fighter', 31, id);
    const { roster } = await cass.client.addToRoster(id, mira.id);
    const entry = roster.at(-1)?.id ?? '';
    await cass.client.setRosterPlayer(id, entry, bob.id);
    const game = (await alice.client.getTable(id)).name;
    expect((await problemOf(cass.client.deleteCharacter(mira.id))).name).toBe('Bob');
    await cass.client.leaveTable(id);
    expect(await problemOf(cass.client.deleteCharacter(mira.id))).toMatchObject({
      reason: 'played_in_game',
      name: null,
      detail: `You can't delete Mira while someone else plays them in ${game}.`,
    });
  });
});

describe('a refusal that names what it is about', () => {
  it('names who can remove someone or delete the game', async () => {
    const { id } = await gather();
    expect(await problemOf(bob.client.removeMember(id, cass.id))).toMatchObject({
      detail: 'Only Alice can remove someone from this game.',
      reason: 'starter_only',
      act: 'remove_person',
      name: 'Alice',
    });
    expect(await problemOf(bob.client.deleteTable(id))).toMatchObject({
      detail: 'Only Alice can delete this game.',
      reason: 'starter_only',
      act: 'delete_game',
      name: 'Alice',
    });
  });

  it('names a person who has left when someone gives them a character', async () => {
    const { id, wren } = await gather();
    await cass.client.leaveTable(id);
    const gone = {
      code: 'validation_error',
      detail: 'Cass is no longer in this game.',
      reason: 'person_gone',
      name: 'Cass',
    };
    expect(await problemOf(alice.client.setRosterPlayer(id, wren, cass.id))).toMatchObject(gone);
    await alice.client.startGame(id, { adventure_id: MILL, seed: SEED });
    expect(await problemOf(alice.client.setSeat(id, 'character-0001', cass.id))).toMatchObject(gone);
    expect(await problemOf(alice.client.setSeat(id, 'character-0001', NOBODY))).toMatchObject({
      detail: 'That person is no longer in this game.',
      name: null,
    });
  });

  it('says how many places the party has left', async () => {
    const { id } = await gather();
    const room = async (count: number) => {
      const { detail, reason, places } = await problemOf(alice.client.rollParty(id, { count, seed: SEED }));
      return [detail, reason, places];
    };
    expect(await room(19)).toEqual(['The party has room for 18 more characters.', 'party_room', 18]);
    await alice.client.rollParty(id, { count: 17, seed: SEED });
    expect(await room(2)).toEqual(['The party has room for 1 more character.', 'party_room', 1]);
    await alice.client.rollParty(id, { count: 1, seed: SEED });
    expect(await room(1)).toEqual(['The party is full.', 'party_room', 0]);
  });

  it('asks a person with no name for one, in the words for a game', async () => {
    const { invite } = await gather();
    const eve = await createUser(server, 'Eve');
    server.server.ctx.db.run("UPDATE users SET name = '' WHERE id = ?", eve.id);
    expect(await problemOf(eve.client.joinTable(invite))).toMatchObject({
      code: 'name_required',
      no_referee: true,
    });
    const problem = await problemOf(eve.client.createTable({ name: 'The Mill' }));
    expect(problem).toMatchObject({ code: 'name_required', act: 'create_table' });
    expect(problem).not.toHaveProperty('no_referee');
  });

  it('refuses a seed with the setting that allows one', async () => {
    const strict = await startServer({ allowGameSeeds: false });
    try {
      const eve = await createUser(strict, 'Eve');
      const { id } = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
      await eve.client.rollParty(id, { size: 1 });
      expect(await problemOf(eve.client.startGame(id, { adventure_id: BARROW, seed: 1 }))).toMatchObject({
        code: 'validation_error',
        reason: 'seed_not_allowed',
        detail:
          "This server doesn't accept a seed when a game with no referee begins. To allow one for tests, the server host sets `BXVTT_ALLOW_GAME_SEEDS` to `true`.",
      });
    } finally {
      await strict.close();
    }
  });

  it('says who fixes an adventure that the game service refuses, by where it comes from', async () => {
    const { bxapi } = server.server.ctx;
    const added = (await alice.client.addPlayableAdventure(JSON.parse(millFile))).adventure.id;
    const rolled = (await alice.client.rollPlayableAdventure({ town: 'Hollin' })).id;
    for (const [adventure_id, reason, detail] of [
      [added, 'adventure_added', "This adventure can't be played."],
      [rolled, 'adventure_rolled', "This dungeon can't be played. Roll a new one."],
      [
        MILL,
        'adventure_included',
        "The game service can't load this adventure. Ask the server host to update bxvtt.",
      ],
    ] as const) {
      const { id } = await gather(adventure_id);
      const refusal = {
        code: 'content_invalid',
        detail: 'The kiln has no floor.',
        status: 422,
        rejections: [{ code: 'session.start.placement_invalid', params: {} }],
      };
      vi.spyOn(bxapi, 'post').mockRejectedValue(new BxapiProblem(422, refusal, null));
      const problem = await problemOf(alice.client.startGame(id, { adventure_id, seed: SEED }));
      vi.restoreAllMocks();
      expect(problem).toMatchObject({ code: 'content_invalid', reason, detail });
      expect(problem).not.toHaveProperty('engine_detail');
      expect(problem).not.toHaveProperty('rejections');
    }
  }, 60_000);

  it('says that an adventure is not in the list, and that a question is over', async () => {
    const missing = await problemOf(alice.client.removePlayableAdventure('adventure-missing'));
    expect(missing).toMatchObject({
      code: 'not_found',
      resource: 'adventure',
      detail: 'Adventure not found.',
    });
    const { id } = await begin();
    expect(await problemOf(bob.client.answerRestore(id, 'missing', 'agree'))).toMatchObject({
      code: 'not_found',
      resource: 'question',
      detail: 'The question closes before you can answer.',
    });
  });

  it('says that the game changed, and names a friend who acted first apart from the sentence', async () => {
    const { id } = await begin();
    const { revision } = await alice.client.getGame(id);
    await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const own = await problemOf(alice.client.sendCommand(id, EAST, revision));
    expect(own).toMatchObject({ code: 'revision_conflict', detail: 'The game changed before you acted.' });
    expect(own).not.toHaveProperty('acted_first');
    const crossed = await problemOf(bob.client.sendCommand(id, EAST, revision));
    expect(crossed).toMatchObject({
      acted_first: { user_id: alice.id },
      detail: 'The game changed before you acted.',
    });
  });

  it('says that the map is full of marks', async () => {
    const { id } = await begin();
    const { ctx } = server.server;
    vi.spyOn(ctx.config.quotas, 'annotationsPerTable', 'get').mockReturnValue(0);
    await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const mark = { kind: 'pin', dungeon_id: 'mill', level_number: 1, x: 0, y: 0, text: 'Here' } as const;
    expect(await problemOf(alice.client.createAnnotation(id, mark as never))).toMatchObject({
      code: 'content_too_large',
      reason: 'marks_full',
      detail: 'The map has as many marks as it can take. Erase some first.',
    });
  });
});

describe('what a connection to a game with no referee hears', () => {
  const errorsOf = ({ messages }: TestConnection): ServerMessageOf<'error'>[] =>
    messages.flatMap((message) => (message.type === 'error' ? [message] : []));

  it('says which message came too fast, and how long to wait', async () => {
    const { id } = await begin();
    const bobs = await tab(bob, id);
    const temple: TownPlaceActivity = { kind: 'town_place', place: 'temple', service: null };
    for (let i = 0; i < 30; i += 1) bobs.connection.sendActivity(i % 2 === 0 ? temple : null);
    await waitFor(() => errorsOf(bobs).length > 0);
    const [notice] = errorsOf(bobs);
    const wait = notice?.retry_after ?? 0;
    expect(wait).toBeGreaterThan(0);
    expect(notice).toMatchObject({ code: 'rate_limited', refused: 'activity' });
    expect(notice?.detail).toBe(
      `You're acting too quickly. Wait ${wait} ${wait === 1 ? 'second' : 'seconds'}.`,
    );
    bobs.connection.stopWalk(alice.id, randomUUID());
    await waitFor(() => errorsOf(bobs).some((error) => error.refused === 'stop_walk'));
    // The limit is one for a person's walks too, over HTTP.
    await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const walk = {
      id: 'b5f7a7a0-6a5a-4a39-9d2c-0c1f8f1f7a10',
      dungeon_id: 'mill',
      level_number: 1,
      to: { kind: 'way_out' },
    } as const;
    expect(await problemOf(bob.client.sendCommand(id, EAST, undefined, walk))).toMatchObject({
      code: 'rate_limited',
      reason: 'acting_fast',
    });
  });

  it('says whose save was restored to everyone, with friends in the game', async () => {
    const { id } = await begin();
    const save = await alice.client.createSave(id, 'In town');
    const tabs = [await tab(alice, id), await tab(bob, id)];
    await cass.client.leaveTable(id);
    await bob.client.setAway(id, true);
    expect((await alice.client.askToRestore(id, save.id)).game).not.toBeNull();
    for (const { messages } of tabs) {
      const notice = () => messages.find((message) => message.type === 'notice');
      await waitFor(() => notice() !== undefined);
      expect(notice()).toMatchObject({ code: 'game_restored', detail: 'Alice restored a save.' });
    }
  });

  it('gives a sign-in that the server lacks a reason, past the limit on those', async () => {
    const strict = await startServer({ rateLimits: { failedAuth: { capacity: 1, windowMs: 60_000 } } });
    try {
      const signIn = async (): Promise<ServerMessageOf<'error'>> => {
        const socket = new WebSocket(strict.wsUrl);
        await new Promise((resolve) => socket.addEventListener('open', resolve));
        const answer = new Promise<ServerMessageOf<'error'>>((resolve) =>
          socket.addEventListener('message', (event) =>
            resolve(JSON.parse(String(event.data)) as ServerMessageOf<'error'>),
          ),
        );
        socket.send(JSON.stringify({ type: 'auth', token: 'bxt_guess', table_id: `tbl_${'A'.repeat(22)}` }));
        return answer;
      };
      expect(await signIn()).toMatchObject({ code: 'unauthorized' });
      const limited = await signIn();
      expect(limited).toMatchObject({
        code: 'rate_limited',
        reason: 'unauthorized',
        detail: 'This browser is signed out. Open your return link.',
      });
      expect(limited.retry_after).toBeGreaterThan(0);
    } finally {
      await strict.close();
    }
  });

  it('keeps the words of a table with a referee for that table', async () => {
    const ruth = await createUser(server, 'Ruth');
    const table = await createTable(ruth, []);
    const ruths = await tab(ruth, table.id);
    for (let i = 0; i < 30; i += 1) ruths.connection.sendActivity(null);
    await waitFor(() => errorsOf(ruths).length > 0);
    expect(errorsOf(ruths)[0]?.detail).toBe('Too many tries. Wait a moment.');
  });

  it('tells a person who plays alone of a restore in every browser but the one that asked', async () => {
    const { id } = await begin();
    await cass.client.leaveTable(id);
    await bob.client.leaveTable(id);
    const save = await alice.client.createSave(id, 'In town');
    const here = await tab(alice, id);
    const secret = (await alice.client.createReturnLink()).secret;
    const other = await createUser(server, 'Spare');
    const { token } = await other.client.signInWithReturnLink(secret);
    const there = await tab({ ...alice, token }, id);
    expect((await alice.client.askToRestore(id, save.id)).game).not.toBeNull();
    const notices = ({ messages }: TestConnection) =>
      messages.flatMap((message) => (message.type === 'notice' ? [message] : []));
    await waitFor(() => notices(there).length > 0);
    expect(notices(there)).toEqual([{ type: 'notice', code: 'game_restored', detail: 'Save restored' }]);
    expect(notices(here)).toEqual([]);
  });
});

it('Stage 2.30. a stale campaign request has the game’s refusal and no private detail', async () => {
  const flags = await import('../src/campaigns/switch');
  const flag = vi.spyOn(flags, 'CAMPAIGNS_ENABLED', 'get').mockReturnValue(true);
  const enabled = await startServer();
  try {
    const player = await createUser(enabled, 'Cy');
    const { id } = await player.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    const wren = await createCharacter(player, 'Wren');
    await player.client.addToRoster(id, wren.id);
    await player.client.startGame(id, { adventure_id: BARROW, seed: SEED });
    for (const [path, payload] of [
      ['campaign/visits', { game_number: 100, adventure: 'absent', version: 'old' }],
      ['campaign/carry-on', { game_number: 100, character_ids: ['absent'], revision: 0, version: 'old' }],
      ['campaign/carry-on/preview', { game_number: 100, character_ids: ['absent'], revision: 0 }],
      ['campaign/undo', { game_number: 100, version: 'old' }],
      ['saves/absent/new-game', { game_number: 100, request_id: 'test' }],
      ['campaign/go-on', { game_number: 100, adventure: 'absent', version: 'old' }],
      ['questions/absent/answers', { game_number: 0, version: 'old', answer: 'agree' }],
    ] as const) {
      const response = await enabled.server.app.inject({
        method: 'POST',
        url: '/api/tables/' + id + '/' + path,
        headers: { ...ORDER_HEADERS, authorization: 'Bearer ' + player.token },
        payload,
      });
      expect(response.json()).toMatchObject({
        code: 'revision_conflict',
        detail: 'The game changed before you acted.',
        no_referee: true,
      });
    }
  } finally {
    await enabled.close();
    flag.mockRestore();
  }
});
