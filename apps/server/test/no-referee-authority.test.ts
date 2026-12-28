import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { Command, GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  addNewCharacter,
  BXAPI_URL,
  connect,
  createCharacter,
  createGame,
  createTable,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
  waitFor,
  viewHere,
  commandFor,
} from './helpers';
import { markedAdventure, MARKER } from './no-referee-adventure';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';

/** What a person is told: `ok`, or the refusal's sentence, or its code when the sentence is another test's subject. */
async function outcome(request: Promise<unknown>): Promise<{ code: string; detail: string }> {
  try {
    await request;
    return { code: 'ok', detail: 'ok' };
  } catch (error) {
    if (error instanceof BxvttProblemError) {
      return { code: error.problem.code, detail: error.problem.detail ?? '' };
    }
    throw error;
  }
}

/** Runs a request that the server must refuse, and returns the sentence. */
const refusal = async (request: Promise<unknown>): Promise<string> => (await outcome(request)).detail;

let server: TestServer;
/** The adventure that every game here plays, as a file. */
let adventureFile: string;
/** Starts the game, and plays Wren. */
let alice: TestUser;
/** Plays Odo. */
let bob: TestUser;
/** Is in the game with no character. */
let cass: TestUser;
/** Isn't in the game. */
let dan: TestUser;
let wren: StoredCharacter;
let odo: StoredCharacter;

/** A game before its start, with Wren and Odo on the roster. */
interface Game {
  id: string;
  invite: string;
  /** The roster entries. */
  wren: string;
  odo: string;
}

const gather = async (): Promise<Game> => {
  const table = await createGame(alice, ADVENTURE_ID);
  await bob.client.joinTable(table.invite_code);
  await cass.client.joinTable(table.invite_code);
  await alice.client.addToRoster(table.id, wren.id);
  const { roster } = await bob.client.addToRoster(table.id, odo.id);
  return { id: table.id, invite: table.invite_code, wren: roster[0]?.id ?? '', odo: roster[1]?.id ?? '' };
};

/** Reads a path under the table's routes that the client has no method for. */
const ask = async (user: TestUser, path: string): Promise<void> => {
  const response = await fetch(`${server.url}/api/tables/${path}`, {
    headers: { authorization: `Bearer ${user.token}` },
  });
  if (!response.ok) throw new BxvttProblemError((await response.json()) as never);
};

const start = (user: TestUser, id: string, seed = SEED) =>
  user.client.startGame(id, { adventure_id: ADVENTURE_ID, seed });

const begin = async (seed = SEED): Promise<Game> => {
  const game = await gather();
  await start(alice, game.id, seed);
  return game;
};

const send = (user: TestUser, id: string, command: Record<string, unknown>) =>
  user.client.sendCommand(id, command as never);

/** The command that leaves a member in town. */
const leave = (character_id: string) => ({ command_type: 'leave_behind', character_id });

/** Sends a command that has to be accepted. */
const must = async (user: TestUser, id: string, command: Record<string, unknown>): Promise<GameState> => {
  const result = await send(user, id, command);
  expect(result.rejections, JSON.stringify(command)).toEqual([]);
  return result.game;
};

/** Does what only the engine's referee commands do, such as killing a character, which no person in the game can. */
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

/** Takes the party to the goblin and opens the battle. */
const fight = async (
  mode: 'battle' | 'tactical' = 'battle',
  prepare: (game: Game) => Promise<unknown> = ({ id }) => start(alice, id),
): Promise<Game> => {
  const game = await gather();
  if (mode === 'tactical')
    await alice.client.updateTable(game.id, { settings: { ruleset: { combat_mode: 'tactical' } } });
  await prepare(game);
  await must(alice, game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  const beside = await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  const feature_id = viewHere(beside)?.features[0]?.id;
  await must(alice, game.id, { command_type: 'use_feature', feature_id });
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  expect((await must(alice, game.id, { command_type: 'engage_battle' })).mode).toBe(mode);
  return game;
};

const unequip = (character_id: string) => ({ command_type: 'unequip_item', character_id, item_id: 'sword' });

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  adventureFile = markedAdventure(goblin);
  server = await startServer(
    { quotas: { tablesPerUser: 10_000, savesPerTable: 2 } },
    { 'mill.json': adventureFile },
  );
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  dan = await createUser(server, 'Dan');
  for (const user of [alice, bob]) await createTable(user, []);
  wren = await createCharacter(alice, 'Wren', 'fighter', 21);
  odo = await createCharacter(bob, 'Odo', 'fighter', 24);
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/**
 * Every action, and what the server answers to Alice (who started the game and plays Wren), Bob (who plays Odo), Cass
 * (who is in the game with no character), and Dan (who isn't in it). An answer with a space in it is the refusal's
 * sentence, and any other is its code. Each person acts in a game of their own.
 */
type Row = [
  action: string,
  request: (user: TestUser, game: Game) => Promise<unknown>,
  alice: string,
  bob: string,
  cass: string,
  dan: string,
];

const REMOVES = 'Only Alice can remove someone from this game.';
const DELETES = 'Only Alice can delete this game.';
const NO_LIVING = 'You have no living character in the party.';
const NO_MEMBER = 'You have no character in the party.';
const ALICE = 'Alice plays Wren.';
const none = 'not_found';

const BEFORE: Row[] = [
  ['reads the game', (user, { id }) => user.client.getTable(id), 'ok', 'ok', 'ok', none],
  ["reads Wren's sheet", (user) => user.client.getCharacter(wren.id), 'ok', 'ok', 'ok', none],
  [
    'changes the rules',
    (user, { id }) =>
      user.client.updateTable(id, {
        settings: { ruleset: { combat_mode: 'tactical' }, ability_score_rerolls: 1, sub_par_restart: true },
      }),
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    'gives the companions to a referee',
    (user, { id }) =>
      user.client.updateTable(id, { settings: { ruleset: { companion_control: 'referee' } } }),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'brings a referee in',
    (user, { id }) => user.client.updateTable(id, { settings: { ruleset: { referee: 'present' } } }),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'renames the game',
    (user, { id }) => user.client.updateTable(id, { name: 'Ours' }),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'orders the roster',
    (user, game) => user.client.reorderRoster(game.id, [game.odo, game.wren]),
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    'replaces the invite code',
    (user, { id }) => user.client.regenerateInviteCode(id),
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    'gives Wren to Cass',
    (user, game) => user.client.setRosterPlayer(game.id, game.wren, cass.id),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  [
    'gives Wren to someone outside the game',
    (user, game) => user.client.setRosterPlayer(game.id, game.wren, dan.id),
    'validation_error',
    ALICE,
    ALICE,
    none,
  ],
  [
    'renames Wren',
    (user, game) => user.client.renameRosterEntry(game.id, game.wren, 'Wren'),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  [
    'takes Wren off the roster',
    (user, game) => user.client.removeFromRoster(game.id, game.wren),
    'ok',
    'Alice plays Wren, so only Alice can take them out of the party.',
    'Alice plays Wren, so only Alice can take them out of the party.',
    none,
  ],
  [
    'starts the game',
    (user, { id }) => start(user, id),
    'ok',
    'ok',
    'You have no character in the party.',
    none,
  ],
  [
    'acts before the start',
    (user, { id }) => send(user, id, { command_type: 'seek_retainers' }),
    "The adventure hasn't begun.",
    "The adventure hasn't begun.",
    "The adventure hasn't begun.",
    none,
  ],
  [
    'makes Bob a referee',
    (user, { id }) => user.client.setMemberRole(id, bob.id, 'referee'),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'rolls a character for the party',
    (user, { id }) => user.client.rollParty(id, { count: 1 }),
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    'rolls their part of the party again',
    (user, { id }) => user.client.rollPartyAgain(id),
    'ok',
    'ok',
    'ok',
    none,
  ],
  ['leaves', (user, { id }) => user.client.leaveTable(id), 'ok', 'ok', 'ok', none],
];

const DURING: Row[] = [
  ['adds a new character', (user, { id }) => addNewCharacter(user, id, 'Una'), 'ok', 'ok', 'ok', none],
  [
    'rolls a party as before the start',
    (user, { id }) => user.client.rollParty(id),
    'game_active',
    'game_active',
    'game_active',
    none,
  ],
  [
    'rolls the party again as before the start',
    (user, { id }) => user.client.rollPartyAgain(id),
    'game_active',
    'game_active',
    'game_active',
    none,
  ],
  ['reads the game', (user, { id }) => user.client.getGame(id), 'ok', 'ok', 'ok', none],
  ["reads Wren's sheet", (user) => user.client.getCharacter(wren.id), 'ok', 'ok', 'ok', none],
  [
    'acts for the party',
    (user, { id }) => send(user, id, { command_type: 'seek_retainers' }),
    'ok',
    'ok',
    NO_MEMBER,
    none,
  ],
  ['orders Wren', (user, { id }) => send(user, id, unequip(WREN)), 'ok', ALICE, ALICE, none],
  [
    'orders nobody in the party',
    (user, { id }) => send(user, id, unequip('character-0099')),
    none,
    none,
    none,
    none,
  ],
  [
    'sends a referee command',
    (user, { id }) => send(user, id, { command_type: 'grant_coins', character_id: WREN, coins: { gp: 1 } }),
    'referee_command',
    'referee_command',
    'referee_command',
    none,
  ],
  ['gives Wren to Cass', (user, { id }) => user.client.setSeat(id, WREN, cass.id), 'ok', ALICE, ALICE, none],
  [
    'gives Wren to someone outside the game',
    (user, { id }) => user.client.setSeat(id, WREN, dan.id),
    'validation_error',
    ALICE,
    ALICE,
    none,
  ],
  [
    'leaves Wren with no player',
    (user, { id }) => user.client.setSeat(id, WREN, null),
    'validation_error',
    ALICE,
    ALICE,
    none,
  ],
  ['leaves Wren in town', (user, { id }) => must(user, id, leave(WREN)), 'ok', ALICE, ALICE, none],
  [
    'takes Wren out of the party as a referee does',
    (user, { id }) => user.client.removeGameMember(id, WREN, null),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'puts a stored character on the roster',
    (user, { id }) => user.client.addToRoster(id, wren.id),
    'The adventure has begun.',
    'The adventure has begun.',
    'The adventure has begun.',
    none,
  ],
  [
    'gives Wren away as before the start',
    (user, game) => user.client.setRosterPlayer(game.id, game.wren, cass.id),
    'game_active',
    'game_active',
    'game_active',
    none,
  ],
  [
    'takes Wren off the roster',
    (user, game) => user.client.removeFromRoster(game.id, game.wren),
    'The adventure has begun.',
    'Alice plays Wren, so only Alice can take them out of the party.',
    'Alice plays Wren, so only Alice can take them out of the party.',
    none,
  ],
  [
    'changes the rules',
    (user, { id }) => user.client.updateTable(id, { settings: { ability_score_rerolls: 1 } }),
    'This game plays by the rules it began with.',
    'This game plays by the rules it began with.',
    'This game plays by the rules it began with.',
    none,
  ],
  [
    'orders the roster',
    (user, game) => user.client.reorderRoster(game.id, [game.odo, game.wren]),
    'game_active',
    'game_active',
    'game_active',
    none,
  ],
  [
    'replaces the invite code',
    (user, { id }) => user.client.regenerateInviteCode(id),
    'ok',
    'ok',
    'ok',
    none,
  ],
  ['starts it again', (user, { id }) => start(user, id), 'game_active', 'game_active', 'game_active', none],
  ['saves', (user, { id }) => user.client.createSave(id, 'In town'), 'ok', 'ok', 'ok', none],
  [
    "renames Alice's save",
    async (user, { id }) => {
      const save = await alice.client.createSave(id, 'In town');
      return user.client.renameSave(id, save.id, 'Rested');
    },
    'ok',
    'Only Alice can rename or delete this save.',
    'Only Alice can rename or delete this save.',
    none,
  ],
  [
    "deletes Alice's save",
    async (user, { id }) => {
      const save = await alice.client.createSave(id, 'In town');
      return user.client.deleteSave(id, save.id);
    },
    'ok',
    'Only Alice can rename or delete this save.',
    'Only Alice can rename or delete this save.',
    none,
  ],
  [
    'asks to restore a save',
    async (user, { id }) => {
      const save = await alice.client.createSave(id, 'In town');
      return user.client.askToRestore(id, save.id);
    },
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    'writes to the feed',
    (user, { id }) => user.client.postFeed(id, { text: 'Onward.' }),
    'ok',
    'ok',
    'ok',
    none,
  ],
  [
    "downloads a save's document",
    async (user, { id }) => {
      const save = await alice.client.createSave(id, 'In town');
      return ask(user, `${id}/saves/${save.id}/document`);
    },
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    "reads the referee's view",
    (user, { id }) => user.client.getRefereeState(id),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    "reads the referee's events",
    (user, { id }) => user.client.listEvents(id, { visibility: 'referee' }),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    "reads the adventure's document from the list",
    (user, { id }) => user.client.getAdventureBook(id, ADVENTURE_ID),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'brings a stored character as a referee does',
    (user, { id }) => user.client.addGameMember(id, wren.id),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    "reads the adventure's key",
    (user, { id }) => user.client.getAdventureDocument(id),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  [
    'ends the game and keeps the table',
    (user, { id }) => user.client.endGame(id),
    'referee_required',
    'referee_required',
    'referee_required',
    none,
  ],
  ['removes Cass', (user, { id }) => user.client.removeMember(id, cass.id), 'ok', REMOVES, REMOVES, none],
  ['deletes the game', (user, { id }) => user.client.deleteTable(id), 'ok', DELETES, DELETES, none],
  ['leaves', (user, { id }) => user.client.leaveTable(id), 'ok', 'ok', 'ok', none],
];

const hold = { action: 'hold' } as const;
const IN_BATTLE: Row[] = [
  ["declares Wren's action", (user, { id }) => user.client.declare(id, WREN, hold), 'ok', ALICE, ALICE, none],
  [
    "clears Wren's action",
    (user, { id }) => user.client.clearDeclaration(id, WREN),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  [
    'checks an action for Wren',
    (user, { id }) => user.client.checkDeclaration(id, WREN, hold),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  [
    'resolves the round too soon',
    (user, { id }) => user.client.resolveRound(id),
    'declarations_incomplete',
    'declarations_incomplete',
    NO_MEMBER,
    none,
  ],
  [
    'holds for everyone else',
    (user, { id }) => user.client.resolveRound(id, true),
    'Not everyone has declared.',
    'Not everyone has declared.',
    'Not everyone has declared.',
    none,
  ],
];

const ON_A_GRID: Row[] = [
  [
    'declares for Wren',
    (user, { id }) => user.client.declareTactical(id, WREN, {}),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  [
    'clears what Wren declared',
    (user, { id }) => user.client.clearTacticalDeclaration(id, WREN),
    'ok',
    ALICE,
    ALICE,
    none,
  ],
  ['opens the round', (user, { id }) => user.client.openTacticalRound(id), 'ok', 'ok', NO_MEMBER, none],
];

/** Both kinds of game with no referee: the engine knows that a new one has none, and thinks that an older one has. */
const KINDS = [
  ['a game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
] as const;

/** Has the games of a block of tests start as the given kind, and checks that they do. */
function playAs(referee: 'absent' | 'present'): void {
  let restore = () => {};
  beforeAll(async () => {
    if (referee === 'present') restore = startGamesAsBefore(server);
    const { id } = await begin();
    expect((await alice.client.getGame(id)).ruleset?.referee).toBe(referee);
  });
  afterAll(() => restore());
}

describe.each(KINDS)('who may do what in %s', (_kind, referee) => {
  playAs(referee);
  const people = () => [alice, bob, cass, dan];

  for (const [when, rows, open] of [
    // The two kinds differ once they begin.
    ['before the start', referee === 'absent' ? BEFORE : [], gather],
    ['during the game', DURING, begin],
    ['in a battle', IN_BATTLE, () => fight()],
    ['in a battle on a grid', ON_A_GRID, () => fight('tactical')],
  ] as const) {
    it.each(rows)(
      `${when}: a person %s`,
      async (_action, request, ...answers) => {
        for (const [index, user] of people().entries()) {
          const game = await open();
          const answer = await outcome(request(user, game));
          const expected = answers[index] ?? '';
          expect(expected.includes(' ') ? answer.detail : answer.code, user.name).toBe(expected);
        }
      },
      60_000,
    );
  }
});

describe.each(KINDS)('a character with no player in %s', (_kind, referee) => {
  playAs(referee);

  it('waits for whoever takes it before the start, and starts with nobody in its seat', async () => {
    const game = await gather();
    await bob.client.leaveTable(game.id);
    // Odo stays in the party.
    expect((await cass.client.getTable(game.id)).roster.map((entry) => entry.name)).toEqual(['Wren', 'Odo']);
    const give = (user: TestUser, to: TestUser) => user.client.setRosterPlayer(game.id, game.odo, to.id);
    expect((await outcome(give(cass, alice))).code).toBe('validation_error');
    await give(cass, cass);
    expect(await refusal(give(alice, alice))).toBe('Cass plays Odo.');
    // Cass has a character now, so Cass may start the game.
    expect((await start(cass, game.id)).seats.map((seat) => seat.user_id)).toEqual([alice.id, cass.id]);

    const second = await gather();
    await bob.client.leaveTable(second.id);
    expect((await start(alice, second.id)).seats.map((seat) => seat.user_id)).toEqual([alice.id, null]);
    const third = await gather();
    await bob.client.leaveTable(third.id);
    expect((await cass.client.removeFromRoster(third.id, third.odo)).roster).toHaveLength(1);
  });

  it('takes orders from anyone in the game, until someone takes it', async () => {
    const { id } = await begin();
    await bob.client.leaveTable(id);
    expect((await cass.client.getGame(id)).seats.map((seat) => seat.user_id)).toEqual([alice.id, null]);
    await must(alice, id, unequip(ODO));
    await must(cass, id, { command_type: 'equip_item', character_id: ODO, item_id: 'sword' });
    // Whoever gives a living member's orders acts for the party.
    await must(cass, id, { command_type: 'rest', kind: 'night' });
    expect((await outcome(cass.client.setSeat(id, ODO, alice.id))).code).toBe('validation_error');
    await cass.client.setSeat(id, ODO, cass.id);
    expect(await refusal(send(alice, id, unequip(ODO)))).toBe('Cass plays Odo.');
    const entry = (await alice.client.getFeed(id)).entries.at(-1);
    expect(entry).toMatchObject({
      user_id: cass.id,
      code: 'seat_changed',
      params: { member_id: ODO, user_id: cass.id },
    });
  });

  it('can leave the party in town, whoever sends it', async () => {
    const { id } = await begin();
    await bob.client.leaveTable(id);
    await must(cass, id, leave(ODO));
  });
});

/** A magic-user of the 7th level who knows *confusion*, and whom Alice plays. */
async function confuser(): Promise<string> {
  const file = new URL('./fixtures/hedge-mage.character.json', import.meta.url);
  const document = JSON.parse(await readFile(file, 'utf8')) as { payload: object };
  const response = await fetch(`${BXAPI_URL}/v1/characters/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...document,
      payload: {
        ...document.payload,
        name: 'Osk',
        class_id: 'magic_user',
        custom_class: null,
        level: 7,
        xp: 80_000,
        max_hp: 60,
        current_hp: 60,
        spell_book: ['confusion'],
      },
    }),
  });
  const mage = (await response.json()) as StoredCharacter;
  expect(response.ok, JSON.stringify(mage)).toBe(true);
  server.server.ctx.db.run(
    'INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    mage.id,
    alice.id,
    mage.name,
    mage.class_id,
    mage.level,
    mage.character.max_hp,
    mage.created_at,
  );
  return mage.id;
}

describe.each(KINDS)('members who take no orders on the grid in %s', (_kind, referee) => {
  playAs(referee);
  const OSK = 'character-0003';

  it('never hold up a round, and a round with nobody else in it ends by itself', async () => {
    const { id } = await fight('tactical', async (game) => {
      await alice.client.addToRoster(game.id, await confuser());
      await start(alice, game.id, 25);
      await must(alice, game.id, { command_type: 'rest', kind: 'night' });
      await must(alice, game.id, {
        command_type: 'prepare_spells',
        character_id: OSK,
        selections: [{ spell_id: 'confusion' }],
      });
    });
    const grid = (game: GameState) => game.view.encounter?.tactical;
    await alice.client.declareTactical(id, OSK, { spell_id: 'confusion' });
    let { game } = await alice.client.openTacticalRound(id);
    expect(grid(game)?.session_played).toEqual([]);
    const aim = grid(game)?.combatants.find((combatant) => combatant.id === WREN)?.square;
    const cast = { character_id: OSK, action: 'cast', spell_id: 'confusion', spell_mode: 'confuse', aim };
    game = await must(alice, id, { command_type: 'take_tactical_action', action: cast });
    if (grid(game)?.round_open) game = await must(alice, id, { command_type: 'end_tactical_turn' });

    let closed = 0;
    let waited = 0;
    for (let round = 0; round < 8 && game.view.mode === 'tactical'; round += 1) {
      ({ game } = await alice.client.openTacticalRound(id));
      const opened = grid(game);
      if (!opened) break;
      if (!opened.round_open) {
        // Everyone was confused, so the round that opened has ended.
        closed += 1;
        continue;
      }
      if (opened.session_played.length > 0) waited += 1;
      for (const member of opened.session_played) expect(opened.acting).not.toContain(member);
      // Each turn that is left ends by name, and nobody ends one for the members in the list. In the second such round Bob
      // is away, so Alice ends Odo's.
      const away = waited === 2;
      if (away) await bob.client.setAway(id, true);
      for (let acting = opened.acting; acting.length > 0; acting = grid(game)?.acting ?? []) {
        const [member = ''] = acting;
        const user = member === ODO && !away ? bob : alice;
        game = await must(user, id, { command_type: 'end_tactical_turn', character_id: member });
      }
      expect(grid(game)?.round_open ?? false).toBe(false);
    }
    // The battle has rounds of both sorts.
    expect({ closed, waited }).toEqual({ closed: 4, waited: 2 });
  }, 60_000);
});

/** Hires a retainer for Wren, and returns the retainer's member ID and name. */
const hire = async (id: string) => {
  const { view } = await must(alice, id, { command_type: 'seek_retainers' });
  for (const applicant of view.town_applicants) {
    const offer = await send(alice, id, {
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

describe.each(KINDS)('a retainer in %s', (_kind, referee) => {
  playAs(referee);

  it('goes with the character it follows', async () => {
    const { id } = await begin();
    const { id: retainer, name } = await hire(id);
    expect(await refusal(send(bob, id, unequip(retainer)))).toBe(
      `${name} takes orders from Wren, and Alice plays Wren.`,
    );
    // The game service lets only a dead retainer stay in town. A living one is dismissed.
    const { game } = await send(alice, id, leave(retainer));
    expect(game.view.town_leave_behind_rejections[retainer]).toMatchObject([
      { code: 'party.leave_behind.still_standing', params: { kind: 'retainer' } },
    ]);
    // A retainer has no seat to give.
    expect((await outcome(alice.client.setSeat(id, retainer, bob.id))).code).toBe('not_found');
    await alice.client.setSeat(id, WREN, cass.id);
    await must(cass, id, unequip(retainer));
    expect(await refusal(send(alice, id, unequip(retainer)))).toBe(
      `${name} takes orders from Wren, and Cass plays Wren.`,
    );
  });

  it('is played by the person who gave its orders when its employer dies', async () => {
    // With this seed the retainer stays loyal.
    const { id } = await begin(5);
    const { id: retainer } = await hire(id);
    await force(id, { command_type: 'damage_member', character_id: ODO, amount: 1000 });
    expect(await refusal(send(bob, id, { command_type: 'rest', kind: 'night' }))).toBe(NO_LIVING);
    await force(id, { command_type: 'damage_member', character_id: WREN, amount: 1000 });
    // Alice still gives the living retainer's orders, so Alice acts for the party.
    await must(alice, id, { command_type: 'rest', kind: 'night' });
    const promoted = await must(alice, id, { command_type: 'promote_retainer', member_id: retainer });
    expect(promoted.seats.find((seat) => seat.member_id === retainer)?.user_id).toBe(alice.id);
  });

  it("takes orders from its employer's player while it deserts in an encounter", async () => {
    const { id } = await begin();
    const { id: retainer } = await hire(id);
    await must(alice, id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await force(id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 30,
    });
    await force(id, { command_type: 'check_loyalty', member_id: retainer, modifier: -12 });
    const member = (await alice.client.getGame(id)).view.party.find((each) => each.id === retainer);
    expect(member).toMatchObject({
      ordered_by: referee === 'absent' ? WREN : null,
      retainer: { deserting: true },
    });
    for (const user of [bob, cass])
      expect(await refusal(send(user, id, unequip(retainer)))).toMatch(/Alice plays Wren\.$/);
    // bxapi decides what the deserter does, and the server lets Alice ask.
    expect((await outcome(send(alice, id, unequip(retainer)))).code).toBe('ok');
  });

  const whose =
    referee === 'absent' ? 'the person who plays its employer, until it leaves,' : 'anyone in the game';
  it(`takes orders from ${whose} once it deserts`, async () => {
    // With this seed the retainer fails the loyalty check that follows the employer's death.
    const { id } = await begin(2);
    const { id: retainer } = await hire(id);
    for (const character_id of [ODO, WREN])
      await force(id, { command_type: 'damage_member', character_id, amount: 1000 });
    const { view } = await cass.client.getGame(id);
    expect(view.party.find((member) => member.id === retainer)?.retainer?.deserting).toBe(true);
    if (referee === 'absent')
      expect(await refusal(send(cass, id, unequip(retainer)))).toMatch(/Alice plays Wren\.$/);
    await must(referee === 'absent' ? alice : cass, id, { command_type: 'rest', kind: 'night' });
  });
});

describe.each(KINDS)('a companion in %s', (_kind, referee) => {
  playAs(referee);

  it(`takes orders from a player, and from ${referee === 'absent' ? 'anyone' : 'nobody'} once the party has no player character`, async () => {
    const { id } = await begin();
    const [spec] = (JSON.parse(adventureFile) as { payload: { characters: Array<{ id: string }> } }).payload
      .characters;
    await force(id, { command_type: 'join_party', character_ref: spec?.id ?? '' });
    const companion = async () =>
      (await cass.client.getGame(id)).view.party.find((member) => member.kind === 'companion');
    const joined = await companion();
    expect(joined?.ordered_by).toBe(WREN);
    const memberId = joined?.id ?? '';
    expect(await refusal(send(cass, id, unequip(memberId)))).toMatch(/Alice plays Wren\.$/);
    for (const character_id of [ODO, WREN]) await force(id, { command_type: 'remove_member', character_id });
    if (referee === 'present') {
      // The companion goes to the engine's referee, and is no longer in `party`, as before.
      expect((await cass.client.getGame(id)).view).toMatchObject({
        party: [],
        companions: [{ id: memberId }],
      });
      return;
    }
    expect((await companion())?.ordered_by).toBeNull();
    expect((await outcome(send(cass, id, unequip(memberId)))).code).toBe('ok');
    expect((await outcome(send(cass, id, { command_type: 'rest', kind: 'night' }))).code).toBe('ok');
    // Everyone reads the companion's sheet, and nothing that the adventure wrote for a referee.
    expect(findRefereeData(cass.received, [MARKER])).toEqual([]);
  });
});

describe('leaving a game with no referee', () => {
  it('passes the place of the person who started it to whoever has been in it longest', async () => {
    const game = await begin();
    const ws = await connect(server, bob, game.id);
    await alice.client.leaveTable(game.id);
    await waitFor(() =>
      ws.messages.some((message) => message.type === 'table' && message.table.created_by === bob.id),
    );
    ws.close();
    expect(await refusal(cass.client.deleteTable(game.id))).toBe('Only Bob can delete this game.');
    await bob.client.removeMember(game.id, cass.id);
    // The code that Cass knew stops working.
    expect((await outcome(cass.client.joinTable(game.invite))).code).toBe('invite_invalid');
    const { db } = server.server.ctx;
    const saves = () => db.all('SELECT id FROM saves WHERE table_id = ?', game.id).length;
    await bob.client.createSave(game.id, 'Alone');
    expect(saves()).toBeGreaterThan(0);
    await bob.client.leaveTable(game.id);
    expect(db.get('SELECT id FROM tables WHERE id = ?', game.id)).toBeUndefined();
    expect(saves()).toBe(0);
  });

  it('keeps the seats of a person whom the starter removes, with no player', async () => {
    const { id } = await begin();
    await alice.client.removeMember(id, bob.id);
    const { seats } = await alice.client.getGame(id);
    expect(seats.map((seat) => [seat.name, seat.user_id])).toEqual([
      ['Wren', alice.id],
      ['Odo', null],
    ]);
  });

  it('returns a given character when its player deletes their profile, and drops the characters they made', async () => {
    const game = await gather();
    const eve = await createUser(server, 'Eve');
    const { invite_code } = await alice.client.getTable(game.id);
    await eve.client.joinTable(invite_code ?? '');
    const ines = await createCharacter(eve, 'Ines', 'fighter', 33, game.id);
    const { roster } = await eve.client.addToRoster(game.id, ines.id);
    await eve.client.setRosterPlayer(game.id, roster.at(-1)?.id ?? '', cass.id);
    await alice.client.setRosterPlayer(game.id, game.wren, eve.id);
    await eve.client.deleteMe();
    const after = (await alice.client.getTable(game.id)).roster;
    expect(after.map((entry) => [entry.name, entry.owner_user_id])).toEqual([
      ['Wren', alice.id],
      ['Odo', bob.id],
    ]);
  });
});

describe('the saves of a game with no referee', () => {
  it('belong to everyone once their maker has left, as the automatic ones do', async () => {
    const { id } = await begin();
    const save = await bob.client.createSave(id, 'In town');
    await alice.client.createSave(id, 'Later');
    expect(await refusal(cass.client.createSave(id, 'Too many'))).toBe(
      'This game can keep 2 saves besides autosaves. Delete one first.',
    );
    await bob.client.leaveTable(id);
    await cass.client.renameSave(id, save.id, "Bob's");
    await cass.client.deleteSave(id, save.id);
    await must(alice, id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const automatic = (await cass.client.listSaves(id)).items.find((each) => each.created_by === null);
    await cass.client.deleteSave(id, automatic?.id ?? '');
  });
});

/** The codes that requests sent at the same time get, in alphabetical order. */
const together = async (requests: Promise<unknown>[]): Promise<string[]> =>
  (await Promise.all(requests.map(outcome))).map(({ code }) => code).sort();

/** Runs something once, after the game service has made the next session and before the game has started. */
const duringStart = (work: () => Promise<unknown> | undefined): void => {
  const { bxapi } = server.server.ctx;
  const post = bxapi.post.bind(bxapi);
  const spy = vi.spyOn(bxapi, 'post').mockImplementation(async (path, ...rest) => {
    const answer = await post(path, ...rest);
    if (path === '/v1/sessions') {
      spy.mockRestore();
      await work();
    }
    return answer as never;
  });
};

const starterOf = async (user: TestUser, id: string) => (await user.client.getTable(id)).created_by;

describe('two people at once', () => {
  it('start one game, take a character once, and act for the party once', async () => {
    const game = await gather();
    expect(await together([start(alice, game.id), start(bob, game.id)])).toEqual(['game_active', 'ok']);
    const { db } = server.server.ctx;
    expect(db.all('SELECT session_id FROM table_sessions WHERE table_id = ?', game.id)).toHaveLength(1);

    const { revision } = await alice.client.getGame(game.id);
    const rest = { command_type: 'rest', kind: 'night' } as never;
    expect(
      await together([alice, bob].map((user) => user.client.sendCommand(game.id, rest, revision))),
    ).toEqual(['ok', 'revision_conflict']);

    await bob.client.leaveTable(game.id);
    expect(await together([alice, cass].map((user) => user.client.setSeat(game.id, ODO, user.id)))).toEqual([
      'forbidden',
      'ok',
    ]);
  });

  it('order the party while the other takes a character out of it', async () => {
    const game = await gather();
    const both = [game.odo, game.wren];
    expect(
      await together([
        bob.client.removeFromRoster(game.id, game.odo),
        alice.client.reorderRoster(game.id, both),
      ]),
    ).toContain('ok');
    // Whichever came first, an order with a character who has left the party is refused as one that came too late.
    expect(await outcome(alice.client.reorderRoster(game.id, both))).toMatchObject({
      code: 'revision_conflict',
      detail: 'The game changed before you acted.',
    });
    expect((await alice.client.getTable(game.id)).roster.map((entry) => entry.id)).toEqual([game.wren]);
  });

  it('start a game while a person leaves it or deletes their profile', async () => {
    const game = await gather();
    duringStart(() => bob.client.leaveTable(game.id));
    expect((await start(alice, game.id)).seats.map((seat) => seat.user_id)).toEqual([alice.id, null]);

    const second = await gather();
    const eve = await createUser(server, 'Eve');
    await eve.client.joinTable(second.invite);
    const ines = await createCharacter(eve, 'Ines', 'fighter', 33, second.id);
    await eve.client.addToRoster(second.id, ines.id);
    duringStart(() => eve.client.deleteMe());
    const { seats } = await start(alice, second.id);
    expect(seats.map((seat) => [seat.name, seat.user_id])).toEqual([
      ['Wren', alice.id],
      ['Odo', bob.id],
      ['Ines', null],
    ]);
    await must(cass, second.id, unequip('character-0003'));

    // The person who starts it leaves while the start waits its turn.
    const third = await gather();
    const { game: service } = server.server.ctx;
    let release = (): void => undefined;
    const held = service.locked(third.id, () => new Promise<void>((resolve) => (release = resolve)));
    const waiting = vi.spyOn(service, 'start');
    const starting = outcome(start(bob, third.id));
    await waitFor(() => waiting.mock.calls.length > 0);
    await bob.client.leaveTable(third.id);
    release();
    await held;
    expect((await starting).code).toBe('not_found');
    waiting.mockRestore();
    expect((await alice.client.getTable(third.id)).phase).toBe('lobby');
  });

  it('start a game while a person deletes a character in it, which then stays', async () => {
    const game = await gather();
    const nell = await createCharacter(bob, 'Nell', 'fighter', 27);
    await bob.client.addToRoster(game.id, nell.id);
    let deletion: Promise<{ code: string }> | undefined;
    duringStart(async () => {
      deletion = outcome(bob.client.deleteCharacter(nell.id));
      // Long enough for the deletion to finish if nothing holds it back.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await start(alice, game.id);
    expect((await deletion)?.code).toBe('game_active');
    expect((await cass.client.getCharacter(nell.id)).name).toBe('Nell');
  });

  it('leave a game, and the last one takes it with them', async () => {
    const game = await gather();
    await cass.client.leaveTable(game.id);
    expect(await together([alice, bob].map((user) => user.client.leaveTable(game.id)))).toEqual(['ok', 'ok']);
    expect(server.server.ctx.db.get('SELECT id FROM tables WHERE id = ?', game.id)).toBeUndefined();
  });
});

describe('the place of the person who started the game', () => {
  it('goes to the longest-standing member, and a person who joins again is the newest', async () => {
    const { id, invite } = await gather();
    await alice.client.leaveTable(id);
    expect(await starterOf(cass, id)).toBe(bob.id);
    await alice.client.joinTable(invite);
    expect(await starterOf(cass, id)).toBe(bob.id);
    expect(await refusal(alice.client.removeMember(id, cass.id))).toBe(
      'Only Bob can remove someone from this game.',
    );
    await bob.client.leaveTable(id);
    expect(await starterOf(alice, id)).toBe(cass.id);
    await cass.client.leaveTable(id);
    // Alice still plays Wren, whom nobody took before the start.
    await alice.client.removeFromRoster(id, (await alice.client.getTable(id)).roster[1]?.id ?? '');
    expect((await start(alice, id)).seats.map((seat) => seat.user_id)).toEqual([alice.id]);
    await alice.client.deleteTable(id);
  });

  it('passes on when the starter deletes their profile, and stays when another person goes', async () => {
    const eve = await createUser(server, 'Eve');
    const table = await eve.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    const alone = await eve.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    for (const user of [bob, cass]) await user.client.joinTable(table.invite_code);
    await cass.client.leaveTable(table.id);
    expect(await starterOf(bob, table.id)).toBe(eve.id);
    await cass.client.joinTable(table.invite_code);
    await eve.client.deleteMe();
    expect(await starterOf(cass, table.id)).toBe(bob.id);
    expect(server.server.ctx.db.get('SELECT id FROM tables WHERE id = ?', alone.id)).toBeUndefined();
    await bob.client.removeMember(table.id, cass.id);
    await bob.client.deleteTable(table.id);
  });
});

describe('the sheets that a member may read', () => {
  it('are those on the roster of a game they are in, for as long as they are there', async () => {
    const game = await gather();
    const spare = await createCharacter(alice, 'Spare', 'fighter', 29);
    const reads = async (user: TestUser, character: StoredCharacter) =>
      (await outcome(user.client.getCharacter(character.id))).code;
    expect(await reads(bob, spare)).toBe('not_found');
    // A character in another game of Alice's.
    const other = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    const { roster } = await alice.client.addToRoster(other.id, spare.id);
    expect(await reads(bob, spare)).toBe('not_found');
    await bob.client.joinTable(other.invite_code);
    expect(await reads(bob, spare)).toBe('ok');
    // Reading a sheet doesn't let Bob use the character.
    expect((await outcome(bob.client.addToRoster(game.id, spare.id))).code).toBe('not_found');
    expect((await outcome(bob.client.deleteCharacter(spare.id))).code).toBe('not_found');
    await alice.client.removeFromRoster(other.id, roster[0]?.id ?? '');
    expect(await reads(bob, spare)).toBe('not_found');
    await alice.client.addToRoster(other.id, spare.id);
    await bob.client.leaveTable(other.id);
    expect(await reads(bob, spare)).toBe('not_found');
  });
});

describe('a character that changes hands', () => {
  it('has no player when its player leaves the game and joins it again', async () => {
    const { id, invite, odo: entry } = await begin();
    await bob.client.leaveTable(id);
    await bob.client.joinTable(invite);
    expect((await cass.client.getGame(id)).seats.map((seat) => seat.user_id)).toEqual([alice.id, null]);
    // The roster entry still names Bob, and the refusal doesn't say that Bob plays Odo.
    expect(await refusal(cass.client.removeFromRoster(id, entry))).toBe('The adventure has begun.');
    await cass.client.setSeat(id, ODO, cass.id);
    expect(await refusal(bob.client.setSeat(id, ODO, bob.id))).toBe('Cass plays Odo.');
  });
});

describe("a game of the creator's own adventure", () => {
  it('starts and plays for the others after its creator deletes their profile', async () => {
    const eve = await createUser(server, 'Eve');
    const { adventure } = await eve.client.addPlayableAdventure(JSON.parse(adventureFile));
    const table = await eve.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
    for (const user of [bob, cass]) await user.client.joinTable(table.invite_code);
    const { roster } = await bob.client.addToRoster(table.id, odo.id);
    await bob.client.setRosterPlayer(table.id, roster[0]?.id ?? '', cass.id);
    await eve.client.deleteMe();
    const { seats } = await cass.client.startGame(table.id, { adventure_id: adventure.id, seed: SEED });
    expect(seats.map((seat) => seat.user_id)).toEqual([cass.id]);
    expect((await outcome(cass.client.getAdventureBook(table.id, adventure.id))).code).toBe(
      'referee_required',
    );
    await cass.client.setSeat(table.id, WREN, bob.id);
    await must(bob, table.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await bob.client.deleteTable(table.id);
  });
});

describe('a table with a referee', () => {
  it('has no way to give away a character on the roster', async () => {
    const table = await createTable(alice, [bob]);
    const { roster } = await bob.client.addToRoster(table.id, odo.id);
    const give = bob.client.setRosterPlayer(table.id, roster[0]?.id ?? '', alice.id);
    expect((await outcome(give)).code).toBe('not_found');
    // A player reads no sheet but their own. Dan shares this table with Alice, and no game.
    await dan.client.joinTable(table.invite_code);
    await alice.client.addToRoster(table.id, wren.id);
    expect((await outcome(dan.client.getCharacter(wren.id))).code).toBe('not_found');
  });
});
