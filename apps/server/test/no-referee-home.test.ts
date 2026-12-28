import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { Command, GameState, StoredCharacter, TableSummary } from '@bxvtt/shared/protocol';
import { InvitedAdventure, RejoinLookup, TableDetail, TableList } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createGame,
  createTable,
  createUser,
  received,
  recordBxapi,
  startGamesAsBefore,
  startServer,
  waitFor,
  commandFor,
} from './helpers';
import { markedAdventure } from './no-referee-adventure';

const MILL = 'sample:mill';
const TOLL = 'sample:toll';
const WREN = 'character-0001';
const ODO = 'character-0002';

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError['problem']> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

let server: TestServer;
/** The marked adventure, as a file. */
let millFile: string;
/** Starts each game, and plays Wren. */
let alice: TestUser;
/** Plays Odo. */
let bob: TestUser;
let wren: StoredCharacter;
let odo: StoredCharacter;

/** A game of Alice's and Bob's before its start, with a character each. */
const gather = async (adventure_id = MILL): Promise<string> => {
  const table = await createGame(alice, adventure_id);
  await bob.client.joinTable(table.invite_code);
  await alice.client.addToRoster(table.id, wren.id);
  await bob.client.addToRoster(table.id, odo.id);
  return table.id;
};

const begin = async (seed = 5, adventure_id = MILL): Promise<string> => {
  const id = await gather(adventure_id);
  await alice.client.startGame(id, { adventure_id, seed });
  return id;
};

const must = async (id: string, command: Record<string, unknown>): Promise<GameState> => {
  const result = await alice.client.sendCommand(id, command as never);
  expect(result.rejections, JSON.stringify(command)).toEqual([]);
  return result.game;
};

/** Does what only the engine's referee commands do, which no person in the game can. */
const force = async (id: string, command: Command): Promise<void> => {
  const user = await alice.client.me();
  const result = await server.server.ctx.game.command(
    id,
    user,
    'referee',
    commandFor(server, id, command),
    'req_force',
  );
  expect(result.rejections).toEqual([]);
};

const kill = (id: string, character_id: string) =>
  force(id, { command_type: 'damage_member', character_id, amount: 1000 });

const hire = async (id: string) => {
  const { view } = await must(id, { command_type: 'seek_retainers' });
  for (const applicant of view.town_applicants) {
    const offer = await alice.client.sendCommand(id, {
      command_type: 'offer_retainer',
      character_id: WREN,
      applicant_id: applicant.id,
      wage_cp_per_day: 100,
      treasure_share_pct: 50,
    });
    const hired = offer.game.view.party.find((member) => member.kind === 'retainer');
    if (hired !== undefined) return hired;
  }
  throw new Error('Nobody took the offer.');
};

/** The game in a person's list, as home reads it. */
const listed = async (user: TestUser, id: string): Promise<TableSummary> => {
  const list = TableList.parse(await user.client.listTables());
  const found = list.items.find((table) => table.id === id);
  if (found === undefined) throw new Error('The game is missing from the list.');
  return found;
};

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  millFile = markedAdventure(goblin);
  const toll = await readFile(new URL('../../../adventures/the-toll-bridge.json', import.meta.url), 'utf8');
  server = await startServer(
    { quotas: { tablesPerUser: 10_000 } },
    { 'mill.json': millFile, 'toll.json': toll },
  );
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  for (const user of [alice, bob]) await createTable(user, []);
  wren = await createCharacter(alice, 'Wren', 'fighter', 21);
  odo = await createCharacter(bob, 'Odo', 'fighter', 24);
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

describe("a game's card", () => {
  it('shows the party that gathers, and then the last state of the game, without reading the game', async () => {
    const id = await gather();
    const people = [
      { user_id: alice.id, name: 'Alice' },
      { user_id: bob.id, name: 'Bob' },
    ];
    expect(await listed(alice, id)).toMatchObject({
      name: 'The Mill on the Weir',
      phase: 'lobby',
      game: null,
      card: {
        adventure_id: MILL,
        people,
        party: [
          { name: 'Wren', class_id: 'fighter', class_name: 'Fighter', dead: false },
          { name: 'Odo', class_id: 'fighter', class_name: 'Fighter', dead: false },
        ],
        place: null,
        clock_rounds: null,
        start_hour: null,
        last_played_at: null,
      },
    });

    await alice.client.startGame(id, { adventure_id: MILL, seed: 5 });
    const started = await listed(alice, id);
    expect(started).toMatchObject({
      phase: 'playing',
      game: { mode: 'town', result: null, finished_at: null },
      card: { place: 'Weirford', clock_rounds: 0 },
    });
    expect(started.card?.last_played_at).not.toBeNull();
    // Bob wasn't there.
    expect((await listed(bob, id)).card?.last_played_at).toBeNull();

    const ws = await connect(server, bob, id);
    await kill(id, ODO);
    const { view } = await must(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const get = vi.spyOn(server.server.ctx.bxapi, 'get');
    const asked = vi.spyOn(server.server.ctx.bxapi, 'request');
    const inside = await listed(bob, id);
    expect(get).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    ws.close();
    expect(inside).toMatchObject({
      game: { mode: 'exploring' },
      card: { place: 'The mill', clock_rounds: view.clock_rounds },
    });
    expect(inside.card?.party.map(({ name, dead }) => [name, dead])).toEqual([
      ['Wren', false],
      ['Odo', true],
    ]);
    expect(inside.card?.last_played_at).not.toBeNull();
    expect(JSON.stringify(inside)).not.toContain('SECRET');
  });

  it('counts nobody who is away as playing, even when a friend stands in for them', async () => {
    const id = await begin();
    const [here, there] = [await connect(server, alice, id), await connect(server, bob, id)];
    const longAgo = '2026-01-01T00:00:00Z';
    server.server.ctx.db.run('UPDATE members SET last_played_at = ? WHERE table_id = ?', longAgo, id);
    await bob.client.setAway(id, true);
    await must(id, { command_type: 'unequip_item', character_id: ODO, item_id: 'sword' });
    const card = (await listed(bob, id)).card;
    expect(card?.last_played_at).toBe(longAgo);
    expect(card?.party).toEqual((await listed(alice, id)).card?.party);
    expect((await listed(alice, id)).card?.last_played_at).not.toBe(longAgo);
    await bob.client.setAway(id, false);
    await must(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    expect((await listed(bob, id)).card?.last_played_at).not.toBe(longAgo);
    here.close();
    there.close();
  });

  it('is only on a game with no referee', async () => {
    const table = await createTable(alice, []);
    expect(await listed(alice, table.id)).not.toHaveProperty('card');
    expect(await alice.client.getTable(table.id)).not.toHaveProperty('next_game');
  });
});

describe('the end of a game', () => {
  it('is won on victory', async () => {
    const id = await begin(5, TOLL);
    const ws = await connect(server, bob, id);
    await force(id, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' });
    expect(await listed(bob, id)).toMatchObject({
      phase: 'finished',
      game: { mode: 'victory', result: 'won' },
    });
    const { table } = await received(ws, 'table', (message) => message.table.phase === 'finished');
    expect(table.game?.finished_at).toMatch(/Z$/);
    ws.close();
  });

  it('is lost when the whole party is dead, and a restore takes it back into play', async () => {
    const id = await begin();
    const save = await alice.client.createSave(id, 'In town');
    for (const member of [WREN, ODO]) await kill(id, member);
    const finished = await alice.client.getTable(id);
    expect(finished).toMatchObject({ phase: 'finished', game: { mode: 'game_over', result: 'lost' } });
    expect((await alice.client.getGame(id)).last_standing).toBeNull();

    // The date stays when the server reads the game again.
    const { ctx } = server.server;
    ctx.db.run(
      `UPDATE tables SET game_json = json_set(game_json, '$.progress.finished.at', '2026-01-02T03:04:05Z') WHERE id = ?`,
      id,
    );
    await ctx.game.load(id, finished.game?.session_id ?? '');
    expect((await listed(alice, id)).game?.finished_at).toBe('2026-01-02T03:04:05Z');

    await ctx.game.saves.restore(id, await alice.client.me(), save.id, ctx.tables.gameNumber(id));
    expect(await listed(alice, id)).toMatchObject({
      phase: 'playing',
      game: { mode: 'town', result: null, finished_at: null },
    });
  });
});

describe.each([
  ['a new game', 'absent'],
  ['a game that began on an older release', 'present'],
] as const)('with no player character left, %s', (_name, referee) => {
  let restore = () => {};
  beforeAll(() => {
    if (referee === 'present') restore = startGamesAsBefore(server);
  });
  afterAll(() => restore());

  it('goes on with a loyal retainer, who can take over outside a fight', async () => {
    // With this seed the retainer stays loyal.
    const id = await begin(5);
    const { id: retainer } = await hire(id);
    await kill(id, ODO);
    expect((await alice.client.getGame(id)).last_standing).toBeNull();
    await kill(id, WREN);
    expect(await alice.client.getGame(id)).toMatchObject({
      ended: false,
      last_standing: [retainer],
    });
    expect((await alice.client.getTable(id)).phase).toBe('playing');
    const promoted = await must(id, { command_type: 'promote_retainer', member_id: retainer });
    expect(promoted.last_standing).toBeNull();
  });

  it('counts a member turned to stone as the game service does', async () => {
    const id = await begin(5);
    const { id: retainer } = await hire(id);
    const petrify = (character_id: string) =>
      force(id, { command_type: 'set_member_condition', character_id, condition: 'petrified' });
    await petrify(ODO);
    await petrify(WREN);
    // The game service promotes a retainer whose employer is dead or turned to stone.
    expect((await alice.client.getGame(id)).last_standing).toEqual([retainer]);
    expect((await alice.client.getTable(id)).phase).toBe('playing');
    await petrify(retainer);
    expect(await listed(alice, id)).toMatchObject({
      phase: 'finished',
      game: { mode: 'game_over', result: 'lost' },
    });
  });

  /** Hires a retainer, takes the party to a fight, and leaves the retainer alone in it. */
  const aloneInFight = async (seed: number, mode: 'encounter' | 'battle') => {
    const id = await begin(seed);
    const { id: retainer } = await hire(id);
    await must(id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await force(id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 40,
    });
    if (mode === 'battle') await must(id, { command_type: 'engage_battle' });
    for (const member of [WREN, ODO]) await kill(id, member);
    return { id, retainer };
  };

  it.each(['encounter', 'battle'] as const)('offers no retainer in a fight (%s)', async (mode) => {
    const { id, retainer } = await aloneInFight(5, mode);
    const game = await alice.client.getGame(id);
    expect(game).toMatchObject({
      mode,
      last_standing: [retainer],
    });
    // The game service says nothing about any member in a fight, so nobody knows yet whether the retainer can take over.
    expect(game.view.promote_rejections).toEqual({});
    expect((await alice.client.getTable(id)).phase).toBe('playing');
  });

  it.each(['encounter', 'battle'] as const)('goes on in a fight with only a deserter (%s)', async (mode) => {
    const { id, retainer } = await aloneInFight(2, mode);
    expect(await alice.client.getGame(id)).toMatchObject({ mode, ended: false, last_standing: [retainer] });
    expect(await listed(alice, id)).toMatchObject({ phase: 'playing', game: { mode, result: null } });
    // Nobody is left to leave, so the deserter fights as anyone does.
    if (mode === 'battle') {
      // Nobody else declares, so the round resolves with the deserter's order.
      const { round, refusals } = await alice.client.declare(id, retainer, { action: 'hold' });
      expect({ round, refusals }).toEqual({ round: 1, refusals: [] });
    }
  });

  it('goes on with a companion', async () => {
    const id = await begin();
    const { payload } = JSON.parse(millFile) as { payload: { characters: { id: string }[] } };
    await force(id, { command_type: 'join_party', character_ref: payload.characters[0]?.id });
    for (const member of [WREN, ODO]) await kill(id, member);
    const game = await alice.client.getGame(id);
    const companion = game.view.party.find((member) => member.kind === 'companion');
    expect(game).toMatchObject({
      ended: false,
      last_standing: [companion?.id],
    });
    expect((await alice.client.getTable(id)).phase).toBe('playing');
    const promoted = await must(id, { command_type: 'promote_retainer', member_id: companion?.id });
    expect(promoted.last_standing).toBeNull();
    expect(promoted.view.party.find((member) => member.id === companion?.id)?.kind).toBe('player_character');
    // Alice plays Wren, who had the companion's orders.
    expect(promoted.seats.find((seat) => seat.member_id === companion?.id)?.user_id).toBe(alice.id);
  });

  // With `referee: "absent"` a companion always takes orders from a player character.
  it.runIf(referee === 'present')(
    'leaves someone whom nobody ordered to anyone here, until a person takes them',
    async () => {
      const id = await begin();
      const { payload } = JSON.parse(millFile) as { payload: { characters: { id: string }[] } };
      await force(id, { command_type: 'join_party', character_ref: payload.characters[0]?.id });
      const joined = (await alice.client.getGame(id)).view.party.find(
        (member) => member.kind === 'companion',
      );
      const companion = joined?.id ?? '';
      await force(id, { command_type: 'revoke_control', member_id: companion });
      for (const member of [WREN, ODO]) await kill(id, member);
      const promoted = await must(id, { command_type: 'promote_retainer', member_id: companion });
      const player = (state: GameState) => state.seats.find((seat) => seat.member_id === companion)?.user_id;
      expect(player(promoted)).toBeNull();
      for (const { client } of [alice, bob]) {
        const { rejections } = await client.sendCommand(id, { command_type: 'rest', kind: 'night' });
        expect(rejections).toEqual([]);
      }
      await bob.client.setSeat(id, companion, bob.id);
      expect(player(await bob.client.getGame(id))).toBe(bob.id);
    },
  );

  it('goes on with a deserter, who can take over and stay', async () => {
    // With this seed the retainer fails the loyalty check that follows the employer's death.
    const id = await begin(2);
    const { id: retainer } = await hire(id);
    for (const member of [ODO, WREN]) await kill(id, member);
    const game = await alice.client.getGame(id);
    expect(game).toMatchObject({ ended: false, last_standing: [retainer] });
    expect(game.view.party.find((member) => member.id === retainer)?.retainer?.deserting).toBe(true);
    expect(game.view.promote_rejections[retainer]).toEqual([]);
    expect(await listed(alice, id)).toMatchObject({ phase: 'playing', game: { result: null } });

    // Before bxapi 0.25 the server recorded such a game as lost.
    const lost = JSON.stringify({ result: 'lost', at: '2026-01-02T03:04:05Z' });
    server.server.ctx.db.run(
      `UPDATE tables SET game_json = json_set(game_json, '$.progress.finished', json(?)) WHERE id = ?`,
      lost,
      id,
    );
    expect(await listed(alice, id)).toMatchObject({
      phase: 'playing',
      game: { result: null, finished_at: null },
    });

    const promoted = await must(id, { command_type: 'promote_retainer', member_id: retainer });
    expect(promoted.last_standing).toBeNull();
    expect(promoted.seats.find((seat) => seat.member_id === retainer)?.user_id).toBe(alice.id);
    expect((await listed(alice, id)).game?.result).toBeNull();
  });
});

describe('the invite page', () => {
  const look = async (inviteCode: string) =>
    new BxvttClient({ baseUrl: server.url }).lookupRejoin(inviteCode);

  it('shows a visitor the adventure, the people, and the party, and nothing else', async () => {
    const id = await gather();
    const { invite_code = '' } = await alice.client.getTable(id);
    const expected = {
      table_name: 'The Mill on the Weir',
      // Neither has the game open, so the visitor may ask to come back as either.
      members: [alice, bob].map(({ id: user_id, name }) => ({
        user_id,
        name,
        color: expect.any(String) as string,
      })),
      game: {
        adventure: {
          name: 'The Mill on the Weir',
          description: 'The mill has stood silent since the spring.',
          hooks: ['The miller owes the town a year of flour.'],
          party: null,
          size: 'small',
          author: '',
          based_on: '',
          license_notice: '',
          document_version: '',
          town: { name: 'Weirford', description: 'A village beside a millpond.' },
        },
        people: [alice, bob].map(({ name }) => ({ name, color: expect.any(String) as string })),
        party: [
          { name: 'Wren', class_id: 'fighter', class_name: 'Fighter' },
          { name: 'Odo', class_id: 'fighter', class_name: 'Fighter' },
        ],
        phase: 'lobby',
        mode: null,
      },
    };
    const answer = await look(invite_code);
    expect(RejoinLookup.parse(answer)).toEqual(answer);
    expect({
      ...answer,
      members: answer.members.toSorted((a, b) => a.name.localeCompare(b.name)),
      game: { ...answer.game, adventure: { ...answer.game?.adventure, party: null } },
    }).toEqual(expected);
    await alice.client.startGame(id, { adventure_id: MILL, seed: 5 });
    await kill(id, ODO);
    expect((await look(invite_code)).game).toMatchObject({
      party: [{ name: 'Wren' }],
      phase: 'playing',
      mode: 'town',
    });
    expect((await look(invite_code)).game?.party).toHaveLength(1);
    await kill(id, WREN);
    // The page doesn't say how a game ended, so its answer doesn't either.
    expect((await look(invite_code)).game).toMatchObject({ party: [], phase: 'finished', mode: null });
    await expect(look('AAAAA-AAAAA-AAAAA-AAAAA')).rejects.toSatisfy((error) =>
      isProblem(error, 'invite_invalid'),
    );
  });

  it('shows an adventure that its owner removed, and leaves a refereed table as it was', async () => {
    const { adventure } = await alice.client.addPlayableAdventure(JSON.parse(millFile));
    const game = await alice.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
    await alice.client.removePlayableAdventure(adventure.id);
    const shown = (await look(game.invite_code)).game?.adventure;
    expect(shown?.town.name).toBe('Weirford');
    expect(Object.keys(shown ?? {}).sort()).toEqual(Object.keys(InvitedAdventure.shape).sort());

    const table = await createTable(alice, [bob], 'Thursday');
    expect(await look(table.invite_code)).toEqual({
      table_name: 'Thursday',
      members: [expect.objectContaining({ user_id: bob.id })],
    });
  });
});

describe('a person with no name', () => {
  /** A person who hasn't chosen a name. */
  const nameless = async () => {
    const client = new BxvttClient({ baseUrl: server.url });
    const { user } = await client.createUser();
    expect(user.name).toBe('');
    return client;
  };

  it('plays alone, and gets the invite code with the name', async () => {
    const client = await nameless();
    const game = await client.createTable({ kind: 'no_referee', adventure_id: MILL });
    expect(game).not.toHaveProperty('invite_code');
    expect(TableDetail.parse(await client.getTable(game.id))).not.toHaveProperty('invite_code');
    expect(await refused(client.regenerateInviteCode(game.id))).toMatchObject({
      code: 'name_required',
      detail: 'Choose your name first.',
    });
    await client.updateMe({ name: 'Eve' });
    expect((await client.getTable(game.id)).invite_code).toMatch(/^[0-9A-Z-]{23}$/);
  });

  it('is asked for one before anyone else sees them', async () => {
    const client = await nameless();
    const { invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: MILL });
    expect((await refused(client.joinTable(invite_code))).code).toBe('name_required');
    expect((await refused(client.createTable({ name: 'Mine' }))).code).toBe('name_required');
    await client.updateMe({ name: 'Eve' });
    expect((await client.joinTable(invite_code)).members).toHaveLength(2);
    // Nobody goes back to having no name.
    for (const name of ['', '  '])
      expect((await refused(client.updateMe({ name }))).code).toBe('validation_error');
  });
});

describe('starting again', () => {
  it('makes one new game with the same people, whoever presses first', async () => {
    const id = await gather();
    await alice.client.updateTable(id, { settings: { ability_score_rerolls: 2 } });
    expect((await refused(bob.client.startAgain(id))).detail).toBe("The adventure hasn't begun.");
    await alice.client.startGame(id, { adventure_id: MILL, seed: 5 });
    expect((await refused(bob.client.startAgain(id))).detail).toBe("The adventure isn't over.");
    for (const member of [WREN, ODO]) await kill(id, member);
    const outsider = await createUser(server, 'Dan');
    expect((await refused(outsider.client.startAgain(id))).code).toBe('not_found');

    const ws = await connect(server, alice, id);
    const [first, second] = await Promise.all([bob.client.startAgain(id), bob.client.startAgain(id)]);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      kind: 'no_referee',
      name: 'The Mill on the Weir',
      adventure_id: MILL,
      phase: 'lobby',
      created_by: bob.id,
      roster: [],
      settings: { ability_score_rerolls: 2 },
      next_game: null,
    });
    expect(first.invite_code).not.toBe((await bob.client.getTable(id)).invite_code);
    expect((await listed(alice, first.id)).card?.people.map(({ name }) => name)).toEqual(['Bob', 'Alice']);

    // Alice, who still looks at the end of the old game, hears of the new one.
    const { table } = await received(ws, 'table', (message) => message.table.next_game != null);
    expect(table.next_game).toEqual({ table_id: first.id, user_id: bob.id });
    ws.close();
    expect((await alice.client.startAgain(id)).id).toBe(first.id);

    await bob.client.deleteTable(first.id);
    expect((await alice.client.getTable(id)).next_game).toBeNull();
    // Two people press at once.
    const [third, fourth] = await Promise.all([alice.client.startAgain(id), bob.client.startAgain(id)]);
    expect(third.id).not.toBe(first.id);
    expect(fourth.id).toBe(third.id);
  });

  it('takes along a friend who is away', async () => {
    const id = await begin();
    const [here, there] = [await connect(server, alice, id), await connect(server, bob, id)];
    await bob.client.setAway(id, true);
    for (const member of [WREN, ODO]) await kill(id, member);
    const again = await alice.client.startAgain(id);
    expect(again.members.map((member) => member.user_id)).toEqual(expect.arrayContaining([alice.id, bob.id]));
    expect((await bob.client.getTable(id)).next_game?.table_id).toBe(again.id);
    // Being away from the old game says nothing about the new one.
    expect((await bob.client.startAgain(id)).id).toBe(again.id);
    expect((await bob.client.setAway(again.id, false)).away).toEqual([]);
    here.close();
    there.close();
  });

  it('puts nobody into another game for someone who is no longer in the next one', async () => {
    const id = await begin();
    for (const member of [WREN, ODO]) await kill(id, member);
    const next = await bob.client.startAgain(id);
    await bob.client.removeMember(next.id, alice.id);
    expect((await alice.client.getTable(id)).next_game).toBeNull();
    const before = (await bob.client.listTables()).items.length;
    const own = await alice.client.startAgain(id);
    expect(own.id).not.toBe(next.id);
    expect(own.members.map((member) => member.user_id)).toEqual([alice.id]);
    await alice.client.leaveTable(own.id);
    await alice.client.startAgain(id);
    expect((await bob.client.listTables()).items).toHaveLength(before);
    expect((await bob.client.getTable(id)).next_game?.table_id).toBe(next.id);
  });

  it("keeps the size of a ready-made party, and leaves the old game's ready-made characters with it", async () => {
    const file = JSON.parse(millFile) as { payload: Record<string, unknown> };
    file.payload.party = { min_level: 1, max_level: 1, min_size: 2, max_size: 3 };
    const { adventure } = await alice.client.addPlayableAdventure(file);
    const { id } = await alice.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
    const old = await alice.client.rollParty(id, { seed: 31 });
    expect(old.ready_made_party?.size).toBe(2);
    await alice.client.startGame(id, { adventure_id: adventure.id, seed: 5 });
    for (const member of [WREN, ODO]) await kill(id, member);

    const again = await alice.client.startAgain(id);
    expect(again).toMatchObject({ roster: [], ready_made_party: old.ready_made_party });
    const { roster } = await alice.client.rollParty(again.id, { seed: 47 });
    expect(roster).toHaveLength(2);
    // Each game takes its own characters with it.
    const stored = () => server.server.ctx.db.all('SELECT id FROM characters WHERE table_id IS NOT NULL');
    expect(stored()).toHaveLength(4);
    await alice.client.deleteTable(id);
    expect(stored().map((row) => row.id)).toEqual(
      expect.arrayContaining(roster.map((entry) => entry.character_id)),
    );
    expect(stored()).toHaveLength(2);
    for (const { character_id } of roster) await alice.client.getCharacter(character_id);
    await alice.client.deleteTable(again.id);
    expect(stored()).toEqual([]);
  });

  it('plays an adventure that its owner removed, after the old game is deleted', async () => {
    const { adventure } = await bob.client.addPlayableAdventure(JSON.parse(millFile));
    const game = await bob.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
    await alice.client.joinTable(game.invite_code);
    await bob.client.addToRoster(game.id, odo.id);
    await bob.client.startGame(game.id, { adventure_id: adventure.id, seed: 5 });
    await bob.client.removePlayableAdventure(adventure.id);
    await kill(game.id, WREN);
    // Alice doesn't own the adventure.
    const again = await alice.client.startAgain(game.id);
    await bob.client.deleteTable(game.id);
    await server.server.ctx.janitor.sweep();
    await alice.client.addToRoster(again.id, wren.id);
    const started = await alice.client.startGame(again.id, { adventure_id: adventure.id, seed: 5 });
    expect(started.mode).toBe('town');
  });
});

describe('a game that nobody uses', () => {
  it('goes after a day, unless somebody is there, it has a character, or it has begun', async () => {
    const { ctx } = server.server;
    const create = () => alice.client.createTable({ kind: 'no_referee', adventure_id: MILL });
    const [unused, recent, watched, withCharacter] = [
      await create(),
      await create(),
      await create(),
      await create(),
    ];
    await alice.client.rollParty(withCharacter.id, { count: 1, seed: 31 });
    const begun = await begin();
    const refereed = await createTable(alice, []);
    // Alice looks at two of them, and leaves one.
    const gone = await connect(server, alice, recent.id);
    const there = await connect(server, alice, watched.id);
    const longAgo = '2026-01-01T00:00:00Z';
    ctx.db.run('UPDATE tables SET last_connected_at = ?, created_at = ?', longAgo, longAgo);
    gone.close();
    await waitFor(() => ctx.hub.presence(recent.id).online.length === 0);

    await ctx.janitor.sweep();
    const left = (await alice.client.listTables()).items.map((table) => table.id);
    expect(left).not.toContain(unused.id);
    for (const { id } of [recent, watched, withCharacter, refereed, { id: begun }])
      expect(left).toContain(id);
    const kept = (await alice.client.getTable(withCharacter.id)).roster[0];
    expect((await alice.client.getCharacter(kept?.character_id ?? '')).id).toBe(kept?.character_id);

    // Without its one character, the game goes too, and nothing of the character stays.
    await alice.client.removeFromRoster(withCharacter.id, kept?.id ?? '');
    await ctx.janitor.sweep();
    expect((await refused(alice.client.getTable(withCharacter.id))).code).toBe('not_found');
    expect(ctx.db.get('SELECT 1 FROM characters WHERE table_id IS NOT NULL')).toBeUndefined();
    there.close();
  });
});

describe('the host key', () => {
  it('guards what a person adds to the server, and not what a friend needs', async () => {
    const guarded = await startServer({ hostKey: 'schlüssel 1' }, { 'mill.json': millFile });
    try {
      const eve = await createUser(guarded, 'Eve');
      const file: unknown = JSON.parse(millFile);
      const wrong = "That host key isn't right. Check it with the server host.";
      const mill = { kind: 'no_referee', adventure_id: MILL } as const;
      for (const [request, act, reason, detail] of [
        [
          eve.client.addPlayableAdventure(file),
          'add_adventure',
          'key_missing',
          'Enter the host key from the server host.',
        ],
        [eve.client.addPlayableAdventure(file, 'wrong'), 'add_adventure', 'key_wrong', wrong],
        [
          eve.client.rollPlayableAdventure({ town: 'Hollin' }),
          'roll_dungeon',
          'key_missing',
          'Enter the host key from the server host.',
        ],
        [
          eve.client.createTable(mill),
          'start_game',
          'key_missing',
          'Enter the host key from the server host.',
        ],
        [eve.client.createTable({ ...mill, host_key: 'wrong' }), 'start_game', 'key_wrong', wrong],
        // A table with a referee has one sentence for both.
        [
          eve.client.createTable({ name: 'Mill', host_key: 'wrong' }),
          'create_table',
          'key_wrong',
          'Enter the host key from the server host.',
        ],
      ] as const) {
        expect(await refused(request)).toMatchObject({ code: 'host_key_required', act, reason, detail });
      }
      const { adventure } = await eve.client.addPlayableAdventure(file, 'schlüssel 1');
      expect((await eve.client.rollPlayableAdventure({ town: 'Hollin' }, 'schlüssel 1')).source).toBe(
        'rolled',
      );
      const game = await eve.client.createTable({
        kind: 'no_referee',
        adventure_id: adventure.id,
        host_key: 'schlüssel 1',
      });
      const fay = await createUser(guarded, 'Fay');
      await fay.client.joinTable(game.invite_code);
      const ada = await createCharacter(eve, 'Ada', 'fighter', 21, game.id);
      await eve.client.addToRoster(game.id, ada.id);
      await eve.client.startGame(game.id, { adventure_id: adventure.id, seed: 5 });
      await guarded.server.ctx.game.command(
        game.id,
        await eve.client.me(),
        'referee',
        commandFor(guarded, game.id, { command_type: 'damage_member', character_id: WREN, amount: 1000 }),
        'req_force',
      );
      expect((await refused(eve.client.startAgain(game.id))).code).toBe('host_key_required');
      const again = await eve.client.startAgain(game.id, { host_key: 'schlüssel 1' });
      // Somebody with the key did it already.
      expect((await fay.client.startAgain(game.id)).id).toBe(again.id);
    } finally {
      await guarded.close();
    }
  });

  it('guards an adventure file at a table, from a promoted referee too', async () => {
    const guarded = await startServer({ hostKey: 'right' });
    try {
      const host = await createUser(guarded, 'Hana');
      const friend = await createUser(guarded, 'Finn');
      const table = await host.client.createTable({ name: 'Keyed', host_key: 'right' });
      await friend.client.joinTable(table.invite_code ?? '');
      const file = JSON.parse(millFile) as { kind: string };
      expect((await refused(friend.client.validateAdventure(table.id, file, 'right'))).code).toBe(
        'referee_required',
      );
      await host.client.setMemberRole(table.id, friend.id, 'referee');

      const rolled = await friend.client.rollDungeon(table.id, { town: 'Hollin', unread: false });
      const { seal: _seal, ...unsealed } = rolled;
      const changed = { ...rolled, document: { ...rolled.document, extra: {} } };
      const recorded = recordBxapi(guarded);
      for (const [key, reason] of [
        [undefined, 'key_missing'],
        ['wrong', 'key_wrong'],
      ] as const)
        for (const request of [
          friend.client.validateAdventure(table.id, file, key),
          friend.client.uploadAdventure(table.id, file, key),
          friend.client.addRolledDungeon(table.id, unsealed, key),
          friend.client.addRolledDungeon(table.id, changed, key),
        ])
          expect(await refused(request)).toMatchObject({
            code: 'host_key_required',
            act: 'add_adventure',
            reason,
          });
      expect(recorded.calls.filter((call) => call.path.startsWith('/v1/adventures'))).toEqual([]);
      recorded.stop();

      expect((await friend.client.validateAdventure(table.id, file, 'right')).valid).toBe(true);
      expect((await friend.client.uploadAdventure(table.id, file, 'right')).source).toBe('uploaded');
      expect((await friend.client.addRolledDungeon(table.id, unsealed, 'right')).source).toBe('rolled');
      // bxapi wrote these documents, so they need no key.
      expect((await friend.client.addRolledDungeon(table.id, rolled)).source).toBe('rolled');
      const unread = await friend.client.rollDungeon(table.id, { town: 'Hollin', unread: true });
      expect(unread.unread).toBe(true);
    } finally {
      await guarded.close();
    }
  });

  it('counts a wrong key against every request that takes one', async () => {
    const guarded = await startServer(
      { hostKey: 'right', rateLimits: { failedHostKey: { capacity: 2, windowMs: 600_000 } } },
      { 'mill.json': millFile },
    );
    try {
      const { client } = await createUser(guarded, 'Eve');
      const millDocument = JSON.parse(millFile) as { kind: string };
      const file: unknown = millDocument;
      const table = await client.createTable({ name: 'Keyed', host_key: 'right' });
      expect((await refused(client.addPlayableAdventure(file, 'wrong'))).code).toBe('host_key_required');
      expect((await refused(client.validateAdventure(table.id, millDocument, 'wrong'))).code).toBe(
        'host_key_required',
      );
      for (const request of [
        client.validateAdventure(table.id, millDocument, 'right'),
        client.uploadAdventure(table.id, millDocument, 'right'),
        client.addPlayableAdventure(file, 'right'),
        client.rollPlayableAdventure({ town: 'Hollin' }, 'right'),
        client.createTable({ kind: 'no_referee', adventure_id: MILL, host_key: 'right' }),
      ])
        expect((await refused(request)).code).toBe('rate_limited');
    } finally {
      await guarded.close();
    }
  });
});
