/**
 * Who may send every command in bxapi's catalog, in both kinds of game with no referee and at a table with a referee.
 * The table below has one row for each play command. A command that bxapi adds, or whose order it changes, fails the
 * first test until someone decides who may send it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CatalogOrder, Command } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  createCharacter,
  createTable,
  createUser,
  startGamesAsBefore,
  startServer,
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
 * - `declared`: nobody. The command goes through the routes for a round's declarations.
 */
type Sender = 'party' | 'Wren' | 'either' | 'declared';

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
  ...['seek_retainers', 'settle_retainers', 'part_ways', 'approach', 'roll_recruit', 'enrol_recruit'].map(
    party,
  ),
  ...['force_door', 'listen_at_door', 'pick_lock', 'inspect_treasure', 'remove_treasure_trap'].map(member),
  ...['drop_items', 'give_items', 'take_items', 'light_source', 'extinguish_source', 'equip_item'].map(
    member,
  ),
  ...['unequip_item', 'ready_item', 'use_item', 'prepare_spells', 'learn_spell', 'cast_spell'].map(member),
  ...['purchase_equipment', 'exchange_coins', 'turn_undead', 'wake_member', 'move_combatant'].map(member),
  ...['offer_retainer', 'choose_class', 'leave_behind'].map(member),
  // Item 3 of mmacy/bxvtt#335 makes these two the named member's in a game with no referee.
  ['search', 'member character_id', { character_id: WREN }, 'party', 'party'],
  ['parley', 'member character_id', { character_id: WREN }, 'party', 'party'],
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

/** Sends a referee command with the server's key, as no person in a game with no referee can. */
const withGem = async (id: string): Promise<Game> => {
  const user = await alice.client.me();
  const command = {
    command_type: 'grant_valuable',
    character_id: WREN,
    kind: 'gem',
    value_gp: 50,
  } as Command;
  const { game, rejections } = await server.server.ctx.game.command(
    id,
    user,
    'referee',
    { command },
    'req_gem',
  );
  expect(rejections).toEqual([]);
  const wren = game.view.party.find((each) => each.id === WREN);
  const { valuables } = wren?.inventory as unknown as { valuables: Array<{ instance_id: string }> };
  return { id, gem: valuables[0]?.instance_id ?? '' };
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
  const table = await createTable(ruth, [alice, bob, cass]);
  const wren = await createCharacter(alice, 'Wren', 'fighter', 21, table.id);
  const odo = await createCharacter(bob, 'Odo', 'fighter', 24, table.id);
  const withNoReferee = async () => {
    const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await bob.client.joinTable(invite_code);
    await cass.client.joinTable(invite_code);
    await alice.client.addToRoster(id, wren.id);
    await bob.client.addToRoster(id, odo.id);
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: SEED });
    return { game, id };
  };
  const recent = await withNoReferee();
  expect(recent.game.ruleset).toMatchObject({ referee: 'absent', companion_control: 'player' });
  games.absent = await withGem(recent.id);
  const restore = startGamesAsBefore(server);
  const older = await withNoReferee();
  restore();
  expect(older.game.ruleset).toMatchObject({ referee: 'present', companion_control: 'player' });
  games.present = await withGem(older.id);
  await alice.client.addToRoster(table.id, wren.id);
  await bob.client.addToRoster(table.id, odo.id);
  await ruth.client.updateTable(table.id, {
    settings: { party_control: 'caller', caller_user_id: bob.id },
  });
  await ruth.client.startGame(table.id, { adventure_id: BARROW, seed: SEED });
  games.refereed = await withGem(table.id);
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
  sent.length = 0;
  try {
    await user.client.sendCommand(game.id, { command_type: type, ...fields } as never);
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
    declared: { Alice: 'use_declarations', Bob: 'use_declarations', Cass: 'use_declarations' },
  },
  refereed: {
    party: { Alice: 'forbidden', Bob: 'sent', Cass: 'forbidden' },
    Wren: { Alice: 'sent', Bob: 'forbidden', Cass: 'forbidden' },
    either: { Alice: 'sent', Bob: 'sent', Cass: 'forbidden' },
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
