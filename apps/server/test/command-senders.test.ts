/**
 * Who may send every command in bxapi's catalog, in both kinds of game with no referee and at a table with a referee.
 * The table below has one row for each play command. A command that bxapi adds, or whose order it changes, fails the
 * first test until someone decides who may send it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CatalogOrder, Command } from '@bxvtt/shared/protocol';
import { BxapiUnreachable } from '../src/bxapi';
import { CommandCatalog, type CatalogEntry } from '../src/game/classify';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  createCharacter,
  createTable,
  createUser,
  startGamesAsBefore,
  startServer,
  commandFor,
} from './helpers';

const BARROW = 'builtin-barrow';
const SEED = 715_202_612_239;
/** Alice's fighter. */
const WREN = 'character-0001';

/**
 * Who may send a command:
 *
 * - `party`: whoever acts for the party. With no referee that is Alice and Bob, who each play a living character. At the
 *   table with a referee it is Bob, the caller.
 * - `Wren`: Alice, who plays Wren.
 * - `either`: both of those.
 * - `anyone`: Alice, Bob, and Cass, who plays nobody.
 * - `referee`: the referee alone. The server refuses the command from everyone else as a referee command.
 * - `refused`: nobody, a referee included. The server has no use for the command, or none while the party stands.
 * - `declared`: nobody. The command goes through the routes for a round's declarations.
 */
type Sender = 'party' | 'Wren' | 'either' | 'anyone' | 'referee' | 'refused' | 'declared';

/** How a command names Wren, or `null` for a command that names nobody. */
type Names = Record<string, unknown> | null;

type Row = [
  command: string,
  /** What the catalog says: the order, and the fields that name members. */
  order: string,
  names: Names,
  noReferee: Sender,
  refereed: Sender,
];

const party = (command: string): Row => [command, 'party', null, 'party', 'party'];
const member = (command: string): Row => [
  command,
  'member character_id',
  { character_id: WREN },
  'Wren',
  'Wren',
];

const GEM = 'the gem that Wren carries';

const ROWS: Row[] = [
  ...['move_party', 'turn_party', 'reorder_party', 'open_door', 'close_door', 'wedge_door', 'rest'].map(
    party,
  ),
  ...['use_stairs', 'enter_dungeon', 'travel_to_town', 'engage_battle', 'wait', 'set_party_columns'].map(
    party,
  ),
  // The wait that runs a whole pursuit is the party's too, as the wait for one round is.
  ['wait', 'party', { until_pursuit_ends: true }, 'party', 'party'],
  ...['seek_retainers', 'settle_retainers', 'part_ways', 'approach'].map(party),
  ...['set_out', 'travel', 'enter_town', 'leave_dungeon', 'end_expedition'].map(party),
  // These parties are in town. Only a returning party can resume.
  ['resume_adventure', 'party', null, 'refused', 'refused'],
  ['leave_adventure', 'party', null, 'refused', 'refused'],
  ['carry_on', 'party', null, 'refused', 'refused'],
  // At a table with a referee, the referee adds and removes members with commands of their own (mmacy/bxvtt#335, item 5).
  ['roll_recruit', 'party', null, 'anyone', 'referee'],
  ['enrol_recruit', 'party', null, 'anyone', 'referee'],
  ['leave_behind', 'member character_id', { character_id: WREN }, 'Wren', 'referee'],
  // Nobody waits in town, so no player has the first say.
  ['rejoin', 'party', { character_id: WREN }, 'anyone', 'referee'],
  ...['force_door', 'listen_at_door', 'pick_lock', 'inspect_treasure', 'remove_treasure_trap'].map(member),
  ...['drop_items', 'give_items', 'take_items', 'light_source', 'extinguish_source', 'equip_item'].map(
    member,
  ),
  ...['unequip_item', 'ready_item', 'use_item', 'prepare_spells', 'learn_spell', 'cast_spell'].map(member),
  ...['purchase_equipment', 'exchange_coins', 'turn_undead', 'wake_member', 'move_combatant'].map(member),
  ...['offer_retainer', 'choose_class'].map(member),
  // At a table with a referee, whoever acts for the party chooses who does these two.
  ['search', 'member character_id', { character_id: WREN }, 'Wren', 'party'],
  ['parley', 'member character_id', { character_id: WREN }, 'Wren', 'party'],
  // The person who orders the companion now decides, and `member_id` names the companion.
  [
    'take_control',
    'member character_id',
    { member_id: WREN, character_id: 'character-0002' },
    'Wren',
    'Wren',
  ],
  // `character_id` is the patient.
  ['purchase_healing', 'party', { character_id: WREN }, 'either', 'either'],
  ['take_treasure', 'varies recipient_id', { recipient_id: WREN }, 'Wren', 'party'],
  ['take_treasure', 'varies recipient_id', null, 'party', 'party'],
  ['sell_treasure', 'varies item_ids[]', { item_ids: [GEM] }, 'Wren', 'party'],
  ['sell_treasure', 'varies item_ids[]', null, 'party', 'party'],
  ['evade', 'varies caster_id', { caster_id: WREN }, 'Wren', 'party'],
  ['evade', 'varies caster_id', null, 'party', 'party'],
  ['use_feature', 'varies character_id', { character_id: WREN }, 'Wren', 'party'],
  ['use_feature', 'varies character_id', null, 'party', 'party'],
  ['end_tactical_turn', 'varies character_id', { character_id: WREN }, 'Wren', 'Wren'],
  ['end_tactical_turn', 'varies character_id', null, 'party', 'party'],
  [
    'take_tactical_action',
    'varies action.character_id',
    { action: { character_id: WREN, action: 'hold' } },
    'Wren',
    'Wren',
  ],
  ['dismiss_retainer', 'varies member_id', { member_id: WREN }, 'Wren', 'Wren'],
  ['promote_retainer', 'varies member_id', { member_id: WREN }, 'Wren', 'Wren'],
  [
    'resolve_battle_round',
    'varies declarations[].character_id declarations[].replacement_id',
    { declarations: [{ character_id: WREN }] },
    'declared',
    'declared',
  ],
  [
    'declare_tactical_round',
    'varies declarations[].character_id',
    { declarations: [{ character_id: WREN }] },
    'declared',
    'declared',
  ],
];

let server: TestServer;
let ruth: TestUser;
/** Plays Wren. */
let alice: TestUser;
/** Plays Odo, and is the caller at the table with a referee. */
let bob: TestUser;
/** Plays nobody. */
let cass: TestUser;
let catalog: CatalogOrder[];

/** A game in town, and the ID of the gem that Wren carries. */
interface Game {
  id: string;
  gem: string;
}
/** The commands that the server sent to bxapi for the last request. */
const sent: string[] = [];
const games = {} as Record<'absent' | 'present' | 'refereed', Game>;
/** The two kinds of game with no referee again, with Wren dead. */
const fallen = {} as Record<'absent' | 'present', Game>;
/** Was in each game with no referee until Alice removed them. */
let dan: TestUser;
/** Never joined a game. */
let eve: TestUser;

/** Sends a referee command with the server's key, as no person in a game with no referee can. */
const force = async (id: string, command: Record<string, unknown>) => {
  const user = await alice.client.me();
  const { game, rejections } = await server.server.ctx.game.command(
    id,
    user,
    'referee',
    commandFor(server, id, command as Command),
    'req_force',
  );
  expect(rejections).toEqual([]);
  return game;
};

/** Gives Wren a gem. */
const withGem = async (id: string): Promise<Game> => {
  const game = await force(id, {
    command_type: 'grant_valuable',
    character_id: WREN,
    kind: 'gem',
    value_gp: 50,
  });
  const wren = game.view.party.find((each) => each.id === WREN);
  const { valuables } = wren?.inventory as unknown as { valuables: Array<{ instance_id: string }> };
  return { id, gem: valuables[0]?.instance_id ?? '' };
};

/** Gives Wren a gem, and kills her. */
const withDeadWren = async (id: string): Promise<Game> => {
  const game = await withGem(id);
  await force(id, { command_type: 'damage_member', character_id: WREN, amount: 1000 });
  return game;
};

beforeAll(async () => {
  const page = (await (await fetch(`${BXAPI_URL}/v1/rules/commands?limit=200`)).json()) as {
    items: CatalogOrder[];
  };
  catalog = page.items;
  server = await startServer();
  ruth = await createUser(server, 'Ruth');
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  dan = await createUser(server, 'Dan');
  eve = await createUser(server, 'Eve');
  const table = await createTable(ruth, [alice, bob, cass]);
  const wren = await createCharacter(alice, 'Wren', 'fighter', 21, table.id);
  const odo = await createCharacter(bob, 'Odo', 'fighter', 24, table.id);
  const withNoReferee = async () => {
    const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await bob.client.joinTable(invite_code);
    await cass.client.joinTable(invite_code);
    await dan.client.joinTable(invite_code);
    await alice.client.removeMember(id, dan.id);
    await alice.client.addToRoster(id, wren.id);
    await bob.client.addToRoster(id, odo.id);
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: SEED });
    return { game, id };
  };
  const recent = await withNoReferee();
  expect(recent.game.ruleset).toMatchObject({ referee: 'absent', companion_control: 'player' });
  games.absent = await withGem(recent.id);
  fallen.absent = await withDeadWren((await withNoReferee()).id);
  const restore = startGamesAsBefore(server);
  const older = await withNoReferee();
  const olderFallen = await withNoReferee();
  restore();
  expect(older.game.ruleset).toMatchObject({ referee: 'present', companion_control: 'player' });
  games.present = await withGem(older.id);
  fallen.present = await withDeadWren(olderFallen.id);
  await alice.client.addToRoster(table.id, wren.id);
  await bob.client.addToRoster(table.id, odo.id);
  await ruth.client.updateTable(table.id, {
    settings: { party_control: 'caller', caller_user_id: bob.id },
  });
  await ruth.client.startGame(table.id, { adventure_id: BARROW, seed: SEED });
  games.refereed = await withGem(table.id);
  // These orders name the actors but omit the goods or service. Let every authorized order reach
  // the same stop below without asking bxapi to price an incomplete command.
  const { bxapi } = server.server.ctx;
  const post = bxapi.post.bind(bxapi);
  vi.spyOn(bxapi, 'post').mockImplementation((path, body, options) =>
    path.endsWith('/payment/preview')
      ? Promise.resolve({ payers: [], payments_cp: [], item_ids: [], rejections: [] })
      : post(path, body, options),
  );
  vi.spyOn(server.server.ctx.game, 'executeLocked').mockImplementation((_live, command) => {
    sent.push(command.command_type);
    return Promise.reject(new Error('The test stops every command here.'));
  });
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/**
 * Asks whether the server lets a person send a command: `sent` when it goes on to bxapi, or the code of the server's own
 * refusal. No command reaches bxapi, so the game never changes.
 */
const answer = async (user: TestUser, game: Game, type: string, names: Names): Promise<string> => {
  const fields = JSON.parse(JSON.stringify(names ?? {}).replace(GEM, game.gem)) as object;
  // The end of an expedition has to say which state of the game it is for, which someone outside the game can't read.
  const read = async () => (await user.client.getGame(game.id).catch(() => null))?.revision ?? 0;
  const seen = type === 'end_expedition' ? await read() : undefined;
  sent.length = 0;
  try {
    await user.client.sendCommand(game.id, { command_type: type, ...fields } as never, seen);
  } catch (error) {
    if (!(error instanceof BxvttProblemError)) throw error;
    if (sent.length === 0) return error.problem.code;
  }
  expect(sent).toEqual([type]);
  return 'sent';
};

const EXPECTED: Record<'none' | 'refereed', Record<Sender, Record<'Alice' | 'Bob' | 'Cass', string>>> = {
  none: {
    party: { Alice: 'sent', Bob: 'sent', Cass: 'forbidden' },
    Wren: { Alice: 'sent', Bob: 'forbidden', Cass: 'forbidden' },
    either: { Alice: 'sent', Bob: 'sent', Cass: 'forbidden' },
    anyone: { Alice: 'sent', Bob: 'sent', Cass: 'sent' },
    referee: { Alice: 'referee_command', Bob: 'referee_command', Cass: 'referee_command' },
    refused: { Alice: 'forbidden', Bob: 'forbidden', Cass: 'forbidden' },
    declared: { Alice: 'use_declarations', Bob: 'use_declarations', Cass: 'use_declarations' },
  },
  refereed: {
    party: { Alice: 'forbidden', Bob: 'sent', Cass: 'forbidden' },
    Wren: { Alice: 'sent', Bob: 'forbidden', Cass: 'forbidden' },
    either: { Alice: 'sent', Bob: 'sent', Cass: 'forbidden' },
    anyone: { Alice: 'sent', Bob: 'sent', Cass: 'sent' },
    referee: { Alice: 'referee_command', Bob: 'referee_command', Cass: 'referee_command' },
    refused: { Alice: 'forbidden', Bob: 'forbidden', Cass: 'forbidden' },
    declared: { Alice: 'use_declarations', Bob: 'use_declarations', Cass: 'use_declarations' },
  },
};

const answers = async (game: Game, type: string, names: Names) => ({
  Alice: await answer(alice, game, type, names),
  Bob: await answer(bob, game, type, names),
  Cass: await answer(cass, game, type, names),
});

it('has a row for each play command in the catalog, with the order that the catalog gives it', () => {
  const listed = catalog
    .filter((entry) => entry.kind !== 'referee')
    .map((entry) => [entry.command_type, [entry.order, ...entry.order_fields].join(' ')]);
  expect(Object.fromEntries(ROWS.map(([command, order]) => [command, order]))).toEqual(
    Object.fromEntries(listed),
  );
});

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('in %s', (_name, kind) => {
  it.each(ROWS)('the right people send %s (%s, %j)', async (type, _order, names, noReferee, refereed) => {
    const expected = kind === 'refereed' ? EXPECTED.refereed[refereed] : EXPECTED.none[noReferee];
    expect(await answers(games[kind], type, names)).toEqual(expected);
  });

  it('nobody but a referee sends a referee command, whoever it names', async () => {
    const game = games[kind];
    const types = catalog.filter((entry) => entry.kind === 'referee').map((entry) => entry.command_type);
    expect(types.length).toBeGreaterThan(40);
    const refused = { Alice: 'referee_command', Bob: 'referee_command', Cass: 'referee_command' };
    for (const type of types)
      for (const names of [null, { character_id: WREN, member_id: WREN }])
        expect({ type, ...(await answers(game, type, names)) }).toEqual({ type, ...refused });
  });
});

/** What the server answers to one person for every row, by what the row says of who sends the command. */
const allAnswers = async (user: TestUser, game: Game, expected: (row: Row) => string) => {
  const got: string[] = [];
  const wanted: string[] = [];
  for (const row of ROWS) {
    const [type, , names] = row;
    const line = `${type} ${JSON.stringify(names)}: `;
    got.push(line + (await answer(user, game, type, names)));
    wanted.push(line + expected(row));
  }
  expect(got).toEqual(wanted);
};

/** What the server answers to someone who may send what each kind of row in the list names. */
const mayBe =
  (...senders: Sender[]) =>
  ([, , , sender]: Row): string =>
    sender === 'declared' ? 'use_declarations' : senders.includes(sender) ? 'sent' : 'forbidden';

/** The commands that nobody sends in place of a player who is away. */
const LASTS = ['take_control', 'dismiss_retainer', 'leave_behind'];

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
] as const)('in %s', (_name, kind) => {
  it('a person whose only character is dead orders that character, and adds a new one', async () => {
    await allAnswers(alice, fallen[kind], mayBe('Wren', 'either', 'anyone'));
    await allAnswers(bob, fallen[kind], mayBe('party', 'either', 'anyone'));
    await allAnswers(cass, fallen[kind], mayBe('anyone'));
  });

  it('anyone who is here sends all but what lasts for a person who stepped away', async () => {
    const game = games[kind];
    const standsIn = (row: Row) =>
      LASTS.includes(row[0]) ? 'forbidden' : mayBe('party', 'Wren', 'either', 'anyone')(row);
    await alice.client.setAway(game.id, true);
    try {
      await allAnswers(bob, game, standsIn);
      await allAnswers(cass, game, standsIn);
      // The person who stepped away still orders their own, and leaves a character nobody plays to those who are here.
      await allAnswers(alice, game, (row) =>
        row[0] === 'rejoin' ? 'forbidden' : mayBe('party', 'Wren', 'either', 'anyone')(row),
      );
      await cass.client.setAway(game.id, true);
      await allAnswers(cass, game, mayBe());
    } finally {
      await cass.client.setAway(game.id, false);
      await alice.client.setAway(game.id, false);
    }
    await allAnswers(cass, game, mayBe('anyone'));
  });

  it('a person who was removed and a person who never joined send nothing', async () => {
    for (const user of [dan, eve]) await allAnswers(user, games[kind], () => 'not_found');
  });

  it('nobody sends goods of several people, or a member hidden in a value of another type', async () => {
    const game = games[kind];
    const both = { item_ids: ['valuable-9999', GEM] };
    expect(await answer(bob, game, 'sell_treasure', both)).toBe('forbidden');
    for (const character_id of [[WREN], { id: WREN }, null])
      expect(await answer(bob, game, 'drop_items', { character_id })).toBe('validation_error');
    expect(await answer(bob, game, 'take_tactical_action', { action: [{ character_id: WREN }] })).toBe(
      'validation_error',
    );
  });
});

describe('a command that the server knows nothing certain about', () => {
  afterEach(() => vi.restoreAllMocks());

  const everyone = async (type: string, names: Names) =>
    Promise.all(
      [games.absent, games.present, games.refereed].map((game) => answer(alice, game, type, names)),
    );
  // `restoreAllMocks` brings the real command back, so each test stops it again.
  beforeEach(() => {
    vi.spyOn(server.server.ctx.game, 'executeLocked').mockImplementation((_live, command) => {
      sent.push(command.command_type);
      return Promise.reject(new Error('The test stops every command here.'));
    });
  });

  it("isn't sent when the catalog can't be read, and is again once it can", async () => {
    const { catalog: held } = server.server.ctx.game;
    const find = vi.spyOn(held, 'find').mockRejectedValue(new BxapiUnreachable('down', false));
    expect(await everyone('move_party', null)).toEqual(Array(3).fill('bxapi_unavailable'));
    find.mockRestore();
    expect(await answer(alice, games.absent, 'move_party', null)).toBe('sent');
  });

  it('has no entry from a read that failed, and the next request reads the catalog again', async () => {
    const { rules } = server.server.ctx;
    vi.spyOn(rules, 'json').mockRejectedValueOnce(new BxapiUnreachable('down', false));
    const fresh = new CommandCatalog(rules);
    await expect(fresh.find('move_party')).rejects.toThrow('down');
    expect(await fresh.find('move_party')).toMatchObject({ order: 'party' });
  });

  it("isn't sent when the catalog doesn't have it", async () => {
    expect(await everyone('sing', { character_id: WREN })).toEqual(Array(3).fill('unknown_command'));
  });

  it("isn't sent when the server can't tell from its entry whom it orders", async () => {
    const { catalog: held } = server.server.ctx.game;
    const sing: CatalogEntry = {
      command_type: 'sing',
      kind: 'play',
      order: 'member',
      order_fields: ['singers[].character_id'],
      town_service: null,
    };
    vi.spyOn(held, 'find').mockResolvedValue(sing);
    expect(await everyone('sing', { singers: [{ character_id: WREN }] })).toEqual(
      Array(3).fill('referee_command'),
    );
  });
});

it('Stage 2.30. only a player of a living member may ask while one is here', async () => {
  const game = await startServer();
  try {
    const a = await createUser(game, 'Ana'),
      b = await createUser(game, 'Ben');
    const { id, invite_code } = await a.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await b.client.joinTable(invite_code);
    await a.client.addToRoster(id, (await createCharacter(a, 'Wren')).id);
    await a.client.startGame(id, { adventure_id: BARROW, seed: SEED });
    const state = (await b.client.getTable(id)).campaign;
    expect(state).toMatchObject({ may_ask: false, asker: 'Ana' });
    expect(state?.game_number).toBe((await a.client.getGame(id)).game_number);
    for (const command of [
      { command_type: 'carry_on', character_ids: [WREN] },
      { command_type: 'resume_adventure' },
      { command_type: 'leave_adventure' },
    ] as const) {
      await expect(a.client.sendCommand(id, { ...command } as Command)).rejects.toMatchObject({
        problem: { code: 'forbidden' },
      });
    }
    await a.client.setAway(id, true);
    expect((await b.client.getTable(id)).campaign?.may_ask).toBe(true);
    await expect(b.client.sendCommand(id, { command_type: 'leave_adventure' })).rejects.toMatchObject({
      problem: { code: 'forbidden' },
    });
  } finally {
    await game.close();
  }
});
