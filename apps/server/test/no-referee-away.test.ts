import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, BxvttProblemError } from '@bxvtt/shared/client';
import type { Command, GameEntry, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  addNewCharacter,
  BXAPI_URL,
  createCharacter,
  createGame,
  createTable,
  createUser,
  startServer,
  viewHere,
  waitFor,
  commandFor,
  hearing,
} from './helpers';
import { markedAdventure } from './no-referee-adventure';
import { clock, pass, Tab, tabs } from './tabs';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';
const SECOND = 1000;
const MINUTE = 60 * SECOND;

async function refusal(request: Promise<unknown>): Promise<string> {
  try {
    await request;
    return 'ok';
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem.detail ?? error.problem.code;
    throw error;
  }
}

let server: TestServer;
let alice: TestUser;
let bob: TestUser;
/** Is in the game with no character. */
let cass: TestUser;
let wrenId: string;
let odoId: string;

/** A running game, with a tab for each person. */
interface Game {
  id: string;
  invite: string;
  tabs: { alice: Tab; bob: Tab; cass: Tab };
}

type Mode = 'battle' | 'tactical';

/** Moves the time that people joined to the test's clock, which runs ahead of the computer's. */
const joinedNow = (id: string) =>
  server.server.ctx.db.run(
    'UPDATE members SET joined_at = ? WHERE table_id = ?',
    new Date(clock.now()).toISOString(),
    id,
  );

const begin = async (mode: Mode = 'battle', seed = SEED, individual = false): Promise<Game> => {
  const table = await createGame(alice, ADVENTURE_ID);
  const { id, invite_code: invite } = table;
  await bob.client.joinTable(invite);
  await cass.client.joinTable(invite);
  joinedNow(id);
  await alice.client.addToRoster(id, wrenId);
  await bob.client.addToRoster(id, odoId);
  if (mode === 'tactical')
    await alice.client.updateTable(id, {
      settings: { ruleset: { combat_mode: 'tactical', individual_initiative: individual } },
    });
  await alice.client.startGame(id, { adventure_id: ADVENTURE_ID, seed });
  const opened = {
    alice: await Tab.open(server, alice, id),
    bob: await Tab.open(server, bob, id),
    cass: await Tab.open(server, cass, id),
  };
  return { id, invite, tabs: opened };
};

const send = (user: TestUser, id: string, command: Record<string, unknown>) =>
  user.client.sendCommand(id, command as never);

const must = async (user: TestUser, id: string, command: Record<string, unknown>): Promise<GameState> => {
  const result = await send(user, id, command);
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

/** Takes the party into the dungeon, and on to the goblin for an encounter. */
const walk = async (
  to: 'exploring' | 'encounter',
  mode: Mode = 'battle',
  individual = false,
): Promise<Game> => {
  const game = await begin(mode, SEED, individual);
  await must(alice, game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
  if (to === 'exploring') return game;
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  const beside = await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  await must(alice, game.id, { command_type: 'use_feature', feature_id: viewHere(beside)?.features[0]?.id });
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  return game;
};

/** Takes the party to the goblin and opens the battle. */
const fight = async (mode: Mode = 'battle', individual = false): Promise<Game> => {
  const game = await walk('encounter', mode, individual);
  expect((await must(alice, game.id, { command_type: 'engage_battle' })).mode).toBe(mode);
  return game;
};

/** Plays one member's turn on a grid: a blow at the goblin, or a walk toward it. */
const takeTurn = async (
  user: TestUser,
  id: string,
  game: GameState,
  memberId: string,
): Promise<GameState> => {
  const view = game.view.encounter?.tactical;
  const turn = (await user.client.getTactical(id))?.turns[memberId];
  const attack = turn?.attacks[0];
  const from = view?.combatants.find((combatant) => combatant.id === memberId)?.square ?? [0, 0];
  const foe = view?.combatants.find((combatant) => combatant.side === 'monsters')?.square ?? [0, 0];
  const step = [...(turn?.moves ?? [])]
    .filter((move) => move.via[0] === from[0] && move.via[1] === from[1])
    .sort((a, b) => far(a.square, foe) - far(b.square, foe))[0];
  if (attack !== undefined) {
    const { target_id, weapon_id, ammunition_id } = attack;
    const action = {
      character_id: memberId,
      action: 'attack',
      targets: [target_id],
      weapon_id,
      ammunition_id,
    };
    await must(user, id, { command_type: 'take_tactical_action', action });
  } else if (step !== undefined) {
    await must(user, id, {
      command_type: 'move_combatant',
      character_id: memberId,
      path: [from, step.square],
    });
  }
  const now = await user.client.getGame(id);
  if (now.view.encounter?.tactical?.acting.includes(memberId) !== true) return now;
  return must(user, id, { command_type: 'end_tactical_turn', character_id: memberId });
};
const far = (a: readonly number[], b: readonly number[]) =>
  Math.max(Math.abs((a[0] ?? 0) - (b[0] ?? 0)), Math.abs((a[1] ?? 0) - (b[1] ?? 0)));

/**
 * Plays the battle to its end, with every order from one person.
 *
 * @param user - Who gives the orders.
 * @param beforeOrder - Runs before each order that needs someone to stand in, with the member.
 */
const playOut = async (
  user: TestUser,
  id: string,
  own: string | null,
  beforeOrder: (memberId: string) => Promise<void> = async () => undefined,
): Promise<GameState> => {
  let game = await user.client.getGame(id);
  for (let step = 0; step < 80; step += 1) {
    const encounter = game.view.encounter;
    if (game.mode === 'tactical') {
      const acting = encounter?.tactical?.acting ?? [];
      // Their own member first, so the round waits only for the other.
      const member = acting.find((each) => each === own) ?? acting[0];
      if (encounter?.tactical?.round_open !== true || member === undefined) {
        game = (await user.client.openTacticalRound(id)).game;
        continue;
      }
      if (member !== own) await beforeOrder(member);
      game = await takeTurn(user, id, game, member);
    } else if (game.mode === 'battle') {
      const goblin = encounter?.groups[0];
      const target_group_id = goblin?.id ?? '';
      const inOrder = [...(encounter?.declarers ?? [])].sort((a, b) => Number(b === own) - Number(a === own));
      for (const member of inOrder) {
        if (member !== own) await beforeOrder(member);
        await user.client.declare(
          id,
          member,
          goblin?.front_rank.includes(member) === true
            ? { action: 'attack', target_group_id, weapon_id: 'sword' }
            : { action: 'move', move: 'close', target_group_id },
        );
      }
      game = await user.client.getGame(id);
    } else return game;
  }
  return game;
};

const awayIds = (tab: Tab): string[] => (tab.presence?.away ?? []).map((person) => person.user_id);
const entries = async (user: TestUser, id: string) => (await user.client.getFeed(id, { limit: 200 })).entries;
/** The lines about who is away and back, in order. */
const lines = async (id: string) =>
  (await entries(alice, id)).flatMap((entry) =>
    entry.kind === 'system' && (entry.code === 'member_away' || entry.code === 'member_back')
      ? [{ code: entry.code, ...entry.params }]
      : [],
  );
const lastGameEntry = async (user: TestUser, id: string): Promise<GameEntry | undefined> =>
  (await entries(user, id)).findLast((entry): entry is GameEntry => entry.kind === 'game');

const unequip = (character_id: string) => ({ command_type: 'unequip_item', character_id, item_id: 'sword' });
const equip = (character_id: string) => ({ command_type: 'equip_item', character_id, item_id: 'sword' });
const hold = { action: 'hold' } as const;
const REST = { command_type: 'rest', kind: 'night' };
const STEPPED = 'You stepped away, so you can give orders only for your own characters.';
const NO_MEMBER = 'You have no character in the party.';

/** Runs something while the table's lock is held, and lets the lock go afterwards. */
const underLock = async (id: string, work: () => Promise<void>): Promise<void> => {
  let release = (): void => undefined;
  const held = server.server.ctx.game.locked(id, () => new Promise<void>((resolve) => (release = resolve)));
  await work();
  release();
  await held;
};

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  server = await startServer(
    { clock, quotas: { tablesPerUser: 10_000 } },
    { 'mill.json': markedAdventure(goblin) },
  );
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  for (const user of [alice, bob]) await createTable(user, []);
  wrenId = (await createCharacter(alice, 'Wren', 'fighter', 21)).id;
  odoId = (await createCharacter(bob, 'Odo', 'fighter', 24)).id;
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  for (const tab of tabs) tab.drop();
});

afterAll(async () => {
  await server.close();
}, 60_000);

describe('a person is away', () => {
  it('while they have stepped away, whatever they touch, until they come back', async () => {
    const { id, tabs: open } = await begin();
    const presence = await bob.client.setAway(id, true);
    expect(presence.away).toEqual([
      { user_id: bob.id, since: new Date(clock.now()).toISOString(), stepped_away: true },
    ]);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
    await pass(MINUTE);
    await open.bob.touch();
    expect(awayIds(open.alice)).toEqual([bob.id]);
    expect((await bob.client.setAway(id, false)).away).toEqual([]);
    await waitFor(() => awayIds(open.alice).length === 0);
    expect(await lines(id)).toEqual([
      { code: 'member_away', user_id: bob.id, characters: 'Odo' },
      { code: 'member_back', user_id: bob.id },
    ]);
  });

  it('once their browser has been gone for 30 seconds, until it returns', async () => {
    const { id, tabs: open } = await begin();
    await open.bob.close(server, bob, id);
    await pass(20 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    expect(open.alice.presence?.online).not.toContain(bob.id);
    await pass(10 * SECOND);
    expect(open.alice.presence?.away).toEqual([
      { user_id: bob.id, since: new Date(clock.now()).toISOString(), stepped_away: false },
    ]);
    await Tab.open(server, bob, id);
    await waitFor(() => awayIds(open.alice).length === 0);
  });

  it('when their network goes without a word, although the socket still seems open', async () => {
    const { id, tabs: open } = await begin();
    tabs.delete(open.bob);
    await pass(30 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    expect(open.alice.presence?.online).toContain(bob.id);
    await open.bob.beat();
    await waitFor(() => awayIds(open.alice).length === 0);
    open.bob.drop();
    expect(id).not.toBe('');
  });

  it('once a round waits for them and they have done nothing for 2 minutes, until they do something', async () => {
    const { id, tabs: open } = await fight();
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    open.bob.busy = false;
    // Alice still chooses too, so nobody here waits for Bob alone.
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    await alice.client.declare(id, WREN, hold);
    // The 2 minutes count from here, because the round didn't wait for Bob before.
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    // The absence goes on when the round no longer waits.
    await alice.client.declare(id, ODO, hold);
    await pass(MINUTE);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    await open.bob.touch();
    await waitFor(() => awayIds(open.alice).length === 0);
    expect((await lines(id)).map((line) => line.code)).toEqual(['member_away', 'member_back']);
  });

  describe.each([
    ['their only page', false],
    ['one of their two pages', true],
  ])('but not when they did something just before %s went', (_, quietPage) => {
    /** Bob does nothing on his turn for 50 seconds. */
    const quiet = async () => {
      const game = await fight('tactical', true);
      await alice.client.openTacticalRound(game.id);
      const acting = async () => (await alice.client.getGame(game.id)).view.encounter?.tactical?.acting ?? [];
      if ((await acting()).includes(WREN))
        await must(alice, game.id, { command_type: 'end_tactical_turn', character_id: WREN });
      expect(await acting()).toEqual([ODO]);
      game.tabs.bob.busy = false;
      // The server's next look at the game starts the wait for Bob.
      clock.move(SECOND);
      clock.run();
      await pass(5 * SECOND);
      if (quietPage) await Tab.open(server, bob, game.id, false);
      await pass(45 * SECOND);
      return game;
    };
    /** The same, and then something that no heartbeat has told. */
    const lastSecond = async () => {
      const game = await quiet();
      game.tabs.bob.noteInput();
      return game;
    };
    /** Nobody has read that Bob was away, not even for a moment, and nobody else may give his orders. */
    const isHere = async (id: string, { alice: page }: { alice: Tab }) => {
      expect(awayIds(page)).toEqual([]);
      expect(await lines(id)).toEqual([]);
      const order = { command_type: 'end_tactical_turn', character_id: ODO } as const;
      await expect(alice.client.sendCommand(id, order)).rejects.toMatchObject({ problem: { status: 403 } });
    };

    it('and loaded it again', async () => {
      const { id, tabs: open } = await lastSecond();
      const inputAt = clock.now();
      await open.bob.close(server, bob, id);
      clock.move(2 * SECOND);
      // The new page has the ID and the time of the last input from the old one.
      await Tab.open(server, bob, id, false, { page: open.bob.page, inputAt });
      await pass(50 * SECOND);
      await isHere(id, open);
      await pass(20 * SECOND);
      expect(awayIds(open.alice)).toEqual([bob.id]);
    });

    it('and connected again 15 seconds later', async () => {
      const { id, tabs: open } = await lastSecond();
      await open.bob.close(server, bob, id);
      await pass(15 * SECOND);
      await isHere(id, open);
      await open.bob.reconnected(server, bob, id);
      await pass(40 * SECOND);
      await isHere(id, open);
      // The time counts from the input.
      await pass(10 * SECOND);
      expect(awayIds(open.alice)).toEqual([bob.id]);
    });

    it('for 30 seconds at most, when the page doesn’t come back', async () => {
      const { id, tabs: open } = await lastSecond();
      await open.bob.close(server, bob, id);
      await pass(29 * SECOND);
      await isHere(id, open);
      await pass(SECOND);
      expect(awayIds(open.alice)).toEqual([bob.id]);
    });

    it('and no longer than usual when they had done nothing on the page that loads again', async () => {
      const { id, tabs: open } = await quiet();
      await open.bob.close(server, bob, id);
      await Tab.open(server, bob, id, false, { page: open.bob.page, inputAt: null });
      await pass(8 * SECOND);
      await isHere(id, open);
      await pass(4 * SECOND);
      expect(awayIds(open.alice)).toEqual([bob.id]);
    });
  });

  it('also after their connection was gone for a while and came back by itself', async () => {
    const { id, tabs: open } = await fight();
    open.bob.busy = false;
    await alice.client.declare(id, WREN, hold);
    await pass(130 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    await open.bob.close(server, bob, id);
    await pass(40 * SECOND);
    const back = await open.bob.reconnected(server, bob, id);
    await pass(10 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    await back.touch();
    await waitFor(() => awayIds(open.alice).length === 0);
  });

  it('not for the time they waited for a slow friend in the round before', async () => {
    const { id, tabs: open } = await fight();
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    // Alice declares and waits for Bob, who takes three minutes but is at his screen.
    const before = (await alice.client.getGame(id)).view.encounter?.battle_round ?? 0;
    await alice.client.declare(id, WREN, hold);
    open.alice.busy = false;
    await pass(3 * MINUTE);
    expect(awayIds(open.bob)).toEqual([]);
    await bob.client.declare(id, ODO, hold);
    // The next round begins, and Bob is the first to declare in it.
    expect((await bob.client.getGame(id)).view.encounter?.battle_round).toBe(before + 1);
    await bob.client.declare(id, ODO, hold);
    await pass(110 * SECOND);
    expect(awayIds(open.bob)).toEqual([]);
    await pass(20 * SECOND);
    expect(awayIds(open.bob)).toEqual([alice.id]);
  });

  it('counts the 2 minutes from the last input in any of their tabs', async () => {
    const { id, tabs: open } = await fight();
    open.bob.busy = false;
    await alice.client.declare(id, WREN, hold);
    const second = await Tab.open(server, bob, id);
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    second.busy = false;
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(10 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
    // An order can be from before the absence, so it counts, and Bob is back with an input after it.
    await bob.client.declare(id, ODO, hold);
    await open.alice.beat();
    expect(awayIds(open.alice)).toEqual([bob.id]);
    await second.touch();
    await waitFor(() => awayIds(open.alice).length === 0);
  });

  it('on a grid, when their member acts and they have done nothing for 2 minutes', async () => {
    const { id, tabs: open } = await fight('tactical');
    open.bob.busy = false;
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    const { game } = await alice.client.openTacticalRound(id);
    expect(game.view.encounter?.tactical?.acting).toContain(ODO);
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
  });

  it('on a grid with individual initiative, once 1 minute of their own turn has gone by', async () => {
    const { id, tabs: open } = await fight('tactical', true);
    open.bob.busy = false;
    await pass(3 * MINUTE);
    let { game } = await alice.client.openTacticalRound(id);
    const acting = () => game.view.encounter?.tactical?.acting;
    // The dice give Wren the first turn, and Odo's wait for her doesn't count.
    expect(acting()).toEqual([WREN]);
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    game = await must(alice, id, { command_type: 'end_tactical_turn', character_id: WREN });
    expect(acting()).toEqual([ODO]);
    await pass(50 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
    await open.bob.touch();
    await waitFor(() => awayIds(open.alice).length === 0);
  });

  it('on a grid with individual initiative, not for the time that someone else had the character', async () => {
    const { id, tabs: open } = await fight('tactical', true);
    open.bob.busy = false;
    const { game } = await alice.client.openTacticalRound(id);
    expect(game.view.encounter?.tactical?.acting).toEqual([WREN]);
    await pass(80 * SECOND);
    await alice.client.setSeat(id, WREN, bob.id);
    await pass(50 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
  });

  it.each([1, 6])(
    'on a grid with individual initiative, not for a turn of %i minutes that they delayed',
    async (minutes) => {
      const { id, tabs: open } = await fight('tactical', true);
      let { game } = await alice.client.openTacticalRound(id);
      const acting = () => game.view.encounter?.tactical?.acting;
      expect(acting()).toEqual([WREN]);
      await pass(minutes * MINUTE);
      game = await must(alice, id, { command_type: 'end_tactical_turn', character_id: WREN, delay: true });
      expect(acting()).toEqual([ODO]);
      open.alice.busy = false;
      await pass(80 * SECOND);
      game = await must(bob, id, { command_type: 'end_tactical_turn', character_id: ODO });
      expect(acting()).toEqual([WREN]);
      await pass(50 * SECOND);
      expect(awayIds(open.bob)).toEqual([]);
      // The limit for giving their orders counts for the whole round, so a delay doesn't end it.
      expect(open.bob.presence?.long_waits).toEqual(minutes > 5 ? [WREN] : []);
      await pass(20 * SECOND);
      await waitFor(() => String(awayIds(open.bob)) === alice.id);
    },
  );

  it('not for the time that someone else had the character whose action the round waits for', async () => {
    const { id, tabs: open } = await fight();
    await bob.client.declare(id, ODO, hold);
    open.bob.busy = false;
    await pass(3 * MINUTE);
    await alice.client.setSeat(id, WREN, bob.id);
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
  });

  it('not for an earlier wait in the round that lasted 5 minutes', async () => {
    const { id, tabs: open } = await fight();
    await alice.client.declare(id, WREN, hold);
    await pass(6 * MINUTE);
    expect(open.alice.presence?.long_waits).toEqual([ODO]);
    // With Cass gone, nobody has declared once Alice takes hers back, so the round waits for nobody.
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    await alice.client.clearDeclaration(id, WREN);
    open.bob.busy = false;
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    await alice.client.declare(id, WREN, hold);
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
  });

  it('outside a battle, not for the time before they had a character', async () => {
    const { id, tabs: open } = await walk('exploring');
    await bob.client.setSeat(id, ODO, alice.id);
    open.bob.busy = false;
    await pass(3 * MINUTE);
    for (const member of [WREN, ODO]) await alice.client.setSeat(id, member, bob.id);
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.alice)) === bob.id);
  });

  it('after a restore from a round on a grid, not for the time before it', async () => {
    const { id, tabs: open } = await walk('exploring', 'tactical');
    await bob.client.setSeat(id, ODO, alice.id);
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    const save = await alice.client.createSave(id, 'Before the goblin');
    await force(id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 60,
      aware: true,
      party_aware: true,
      stance: 'hostile',
    });
    await must(alice, id, { command_type: 'engage_battle' });
    await alice.client.openTacticalRound(id);
    const { question } = await alice.client.askToRestore(id, save.id);
    open.alice.busy = false;
    await pass(110 * SECOND);
    await bob.client.answerRestore(id, question?.id ?? '', 'agree');
    expect((await bob.client.getGame(id)).mode).toBe('exploring');
    await pass(110 * SECOND);
    expect(awayIds(open.bob)).toEqual([]);
    await pass(20 * SECOND);
    await waitFor(() => String(awayIds(open.bob)) === alice.id);
  });

  it('on a grid, not while someone else has something to do in an earlier phase', async () => {
    const { id, tabs: open } = await walk('exploring', 'tactical');
    await force(id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 60,
      aware: true,
      party_aware: true,
      stance: 'hostile',
    });
    await must(alice, id, { command_type: 'engage_battle' });
    const { game } = await alice.client.openTacticalRound(id);
    const from = game.view.encounter?.tactical?.combatants.find(({ id: each }) => each === ODO)?.square;
    // Odo walks until he can move no farther, and holds his blow while Wren can still move.
    const moves = (await bob.client.getTactical(id))?.turns[ODO]?.moves ?? [];
    const last = moves.reduce((best, move) => (move.movement_left < best.movement_left ? move : best));
    const path = [last.square];
    while (from !== undefined && String(path[0]) !== String(from)) {
      const step = moves.find((move) => String(move.square) === String(path[0]));
      path.unshift(step?.via ?? from);
    }
    await must(bob, id, { command_type: 'move_combatant', character_id: ODO, path });
    const turns = (await bob.client.getTactical(id))?.turns;
    expect(turns?.[ODO]?.moves).toEqual([]);
    expect(turns?.[WREN]?.moves).not.toEqual([]);
    open.bob.busy = false;
    await pass(6 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
    expect(open.alice.presence?.long_waits).not.toContain(ODO);

    // Once Odo is the only one left, the 2 minutes start.
    await must(alice, id, { command_type: 'end_tactical_turn', character_id: WREN });
    await pass(110 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    await pass(20 * SECOND);
    expect(awayIds(open.alice)).toEqual([bob.id]);
  });

  it('on a grid, not for waiting while everyone does nothing, although someone here has no character', async () => {
    const { id, tabs: open } = await fight('tactical');
    const blow = { target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' };
    const step = { square: [1, 1], via: [0, 0], cost: 1 };
    const turn = { moves: [], attacks: [], magic: [], rejection: null };
    vi.spyOn(server.server.ctx.game.tactical, 'heldTurns').mockReturnValue({
      [WREN]: { ...turn, moves: [step] },
      [ODO]: { ...turn, attacks: [blow] },
    } as never);
    open.bob.busy = false;
    await pass(10 * SECOND);
    open.alice.busy = false;
    await pass(100 * SECOND);
    // The round starts by itself, and waits for Wren to move. Odo holds a blow.
    await alice.client.openTacticalRound(id, undefined, true);
    await pass(110 * SECOND);
    expect(awayIds(open.cass)).toEqual([]);
    await pass(20 * SECOND);
    expect(awayIds(open.cass)).toEqual([alice.id]);
  });

  it('but never alone, and the last of two who both do nothing stays', async () => {
    const { id, tabs: open } = await fight('tactical');
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    await alice.client.openTacticalRound(id);
    open.alice.busy = open.bob.busy = false;
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toHaveLength(1);
    await bob.client.setAway(id, true);
    await bob.client.leaveTable(id);
    tabs.delete(open.bob);
    expect((await alice.client.setAway(id, true)).away).toEqual([]);
    await pass(3 * MINUTE);
    expect(awayIds(open.alice)).toEqual([]);
  });

  it.each(['town', 'exploring', 'encounter', 'tactical'] as const)(
    'when nobody else here can act for the party (%s), and they have done nothing for 2 minutes',
    async (where) => {
      const game =
        where === 'town' ? await begin() : where === 'tactical' ? await fight('tactical') : await walk(where);
      const { id, tabs: open } = game;
      const act: Record<typeof where, () => Promise<unknown>> = {
        town: () => must(cass, id, REST),
        exploring: () => must(cass, id, REST),
        encounter: () => must(cass, id, { command_type: 'engage_battle' }),
        tactical: () => cass.client.openTacticalRound(id),
      };
      open.bob.busy = false;
      await pass(3 * MINUTE);
      // Alice is active and can act for the party, so nobody waits for Bob.
      expect(awayIds(open.cass)).toEqual([]);
      expect(await refusal(act[where]())).toBe(NO_MEMBER);
      open.alice.busy = false;
      await pass(2 * MINUTE + 10 * SECOND);
      expect(awayIds(open.cass)).toEqual([bob.id]);
      await act[where]();
    },
  );

  it('when the browser froze their tab, which then reports nothing', async () => {
    const { id, tabs: open } = await fight();
    await alice.client.declare(id, WREN, hold);
    tabs.delete(open.bob);
    for (let left = 2 * MINUTE + 10 * SECOND; left > 0; left -= 10 * SECOND) {
      // The network still answers the server's pings.
      server.server.ctx.away.heard(id, bob.id, {} as never);
      await pass(10 * SECOND);
    }
    expect(awayIds(open.alice)).toEqual([bob.id]);
    open.bob.drop();
  });

  it('after a restart of the server, 30 seconds from its start', async () => {
    const { id, tabs: open } = await begin();
    await bob.client.setAway(id, true);
    for (const tab of tabs) tab.drop();
    // A second server on the same data knows only what the first one stored.
    const again = await startServer({ clock, dataDir: server.config.dataDir }, {});
    try {
      const tab = await Tab.open(again, alice, id);
      expect(awayIds(tab)).toEqual([]);
      await pass(20 * SECOND);
      expect(awayIds(tab)).toEqual([]);
      await pass(10 * SECOND);
      expect(awayIds(tab).sort()).toEqual([bob.id, cass.id].sort());
      expect(again.server.ctx.away.here(id)).toEqual([alice.id]);
      tab.drop();
    } finally {
      await again.close({ keepInBxapi: true });
    }
    expect(open.alice.messages.length).toBeGreaterThan(0);
  });

  it('and the feed says so at most once in 2 minutes, and ends with the truth', async () => {
    const { id } = await begin();
    for (const away of [true, false, true, false, true]) await bob.client.setAway(id, away);
    expect((await lines(id)).map((line) => line.code)).toEqual(['member_away', 'member_back']);
    await pass(2 * MINUTE);
    expect((await lines(id)).map((line) => line.code)).toEqual(['member_away', 'member_back', 'member_away']);
  });

  it('and starts afresh when they leave the game and join it again', async () => {
    const { id, invite, tabs: open } = await begin();
    await bob.client.setAway(id, true);
    tabs.delete(open.bob);
    await bob.client.leaveTable(id);
    await bob.client.joinTable(invite);
    joinedNow(id);
    expect(server.server.ctx.away.here(id)).toEqual([alice.id, cass.id, bob.id]);
  });
});

describe('standing in for a person who is away', () => {
  it('gives their characters orders in town and in the dungeon, and the feed names both', async () => {
    const { id } = await begin();
    expect(await refusal(send(cass, id, REST))).toBe(NO_MEMBER);
    await bob.client.setAway(id, true);
    await must(alice, id, unequip(ODO));
    expect(await lastGameEntry(cass, id)).toMatchObject({
      user_id: alice.id,
      actor_id: ODO,
      for_user_id: bob.id,
    });
    // An order for a member of one's own is for nobody else.
    await must(alice, id, unequip(WREN));
    expect(await lastGameEntry(cass, id)).not.toHaveProperty('for_user_id');
    // Someone with no character stands in too, and so acts for the party.
    await must(cass, id, equip(ODO));
    await must(cass, id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await must(cass, id, unequip(ODO));
    // An item may leave the pack of the person who is away, and the feed records it.
    await must(alice, id, {
      command_type: 'give_items',
      character_id: ODO,
      recipient_id: WREN,
      item_ids: ['sword'],
    });
    expect(await lastGameEntry(cass, id)).toMatchObject({ actor_id: ODO, for_user_id: bob.id });
    await bob.client.setAway(id, false);
    expect(await refusal(send(alice, id, unequip(ODO)))).toBe('Bob plays Odo.');
    expect(await refusal(send(cass, id, REST))).toBe(NO_MEMBER);
  });

  it('is only for someone who is here, and the person who stepped away still gives their own orders', async () => {
    const { id, tabs: open } = await begin();
    tabs.delete(open.bob);
    await bob.client.leaveTable(id);
    await cass.client.setAway(id, true);
    expect(await refusal(send(cass, id, unequip(ODO)))).toBe(STEPPED);
    expect(await refusal(send(cass, id, REST))).toBe('You stepped away.');
    await alice.client.setAway(id, true);
    expect(await refusal(send(alice, id, unequip(ODO)))).toBe(STEPPED);
    await must(alice, id, unequip(WREN));
    expect(awayIds(open.cass).sort()).toEqual([alice.id, cass.id].sort());
  });

  it("doesn't give the character away, take it, or take it out of the party", async () => {
    const { id } = await begin();
    await bob.client.setAway(id, true);
    for (const request of [
      alice.client.setSeat(id, ODO, cass.id),
      alice.client.setSeat(id, ODO, alice.id),
      send(alice, id, { command_type: 'leave_behind', character_id: ODO }),
    ])
      expect(await refusal(request)).toBe('Bob plays Odo.');
  });

  it('makes no ready-made character for them, and replaces none of theirs', async () => {
    const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    await bob.client.joinTable(table.invite_code);
    const { roster } = await bob.client.rollParty(table.id, { count: 1 });
    await bob.client.setAway(table.id, true);
    const [theirs] = roster;
    expect((await alice.client.rollPartyAgain(table.id)).roster).toEqual(roster);
    expect(await refusal(alice.client.rollPartyAgain(table.id, { entry_id: theirs?.id }))).toContain(
      `Bob plays ${theirs?.name}`,
    );
    await bob.client.startGame(table.id, { adventure_id: ADVENTURE_ID });
    const { game } = await addNewCharacter(alice, table.id, 'Una');
    expect(game.seats.map((seat) => seat.user_id)).toEqual([bob.id, alice.id]);
  });

  it("doesn't dismiss a retainer or take control of a companion, and orders them", async () => {
    const { id } = await begin();
    const { view } = await must(alice, id, { command_type: 'seek_retainers' });
    let hired: GameState['view']['party'][number] | undefined;
    for (const applicant of view.town_applicants) {
      const offer = await send(bob, id, {
        command_type: 'offer_retainer',
        character_id: ODO,
        applicant_id: applicant.id,
        wage_cp_per_day: 100,
        treasure_share_pct: 50,
      });
      hired = offer.game.view.party.find((member) => member.kind === 'retainer');
      if (hired !== undefined) break;
    }
    if (hired === undefined) throw new Error('Nobody took the offer.');
    await bob.client.setAway(id, true);
    const refused = `${hired.name} takes orders from Odo, and Bob plays Odo.`;
    const dismiss = { command_type: 'dismiss_retainer', member_id: hired.id };
    const control = { command_type: 'take_control', member_id: hired.id, character_id: WREN };
    expect(await refusal(send(alice, id, dismiss))).toBe(refused);
    expect(await refusal(send(alice, id, control))).toBe(refused);
    await must(alice, id, unequip(hired.id));
    expect(await lastGameEntry(cass, id)).toMatchObject({
      user_id: alice.id,
      actor_id: hired.id,
      for_user_id: bob.id,
    });
    expect((await lines(id))[0]).toMatchObject({ characters: `Odo and ${hired.name}` });
    // With no player, the retainer is anyone's to dismiss, but not for someone who stepped away.
    await bob.client.leaveTable(id);
    await cass.client.setAway(id, true);
    expect(await refusal(send(cass, id, dismiss))).toBe(STEPPED);
    expect(await refusal(cass.client.setSeat(id, ODO, cass.id))).toBe(STEPPED);
    await must(alice, id, dismiss);
  });

  it('starts while the member is in the middle of their turn on a grid', async () => {
    const { id } = await fight('tactical');
    const { game } = await alice.client.openTacticalRound(id);
    expect(game.view.encounter?.tactical?.acting).toContain(ODO);
    expect(await refusal(endTurn(id))).toBe('Bob plays Odo.');
    await bob.client.setAway(id, true);
    await must(alice, id, { command_type: 'end_tactical_turn', character_id: ODO });
  });

  it('loses to the person who returns while the order waits its turn', async () => {
    const { id, tabs: open } = await fight();
    await open.bob.close(server, bob, id);
    await pass(30 * SECOND);
    const saving = vi.spyOn(server.server.ctx.game.battle, 'save');
    let queued: Promise<string> = Promise.resolve('');
    await underLock(id, async () => {
      queued = refusal(alice.client.declare(id, ODO, hold));
      await waitFor(() => saving.mock.calls.length > 0);
      // The snapshot of the returning browser waits for the lock too, so the test doesn't wait for it.
      void Tab.open(server, bob, id);
      await waitFor(() => server.server.ctx.hub.connectionsOf(id, bob.id) > 0);
    });
    expect(await queued).toBe('Bob plays Odo.');

    // An order from the person who was away wins as well, although it came second.
    const second = await fight();
    await second.tabs.bob.close(server, bob, second.id);
    await pass(30 * SECOND);
    saving.mockClear();
    let own: Promise<string> = Promise.resolve('');
    await underLock(second.id, async () => {
      queued = refusal(alice.client.declare(second.id, ODO, hold));
      await waitFor(() => saving.mock.calls.length > 0);
      own = refusal(bob.client.declare(second.id, ODO, hold));
      await waitFor(() => saving.mock.calls.length > 1);
    });
    expect([await queued, await own]).toEqual(['Bob plays Odo.', 'ok']);
  });

  it('leaves the order in place on return, and the player may change it until the round resolves', async () => {
    const { id } = await fight();
    await bob.client.setAway(id, true);
    const declared = await cass.client.declare(id, ODO, hold);
    expect(declared.declared_by).toEqual({ [ODO]: cass.id });
    expect(declared.declared_for).toEqual({ [ODO]: bob.id });
    await bob.client.setAway(id, false);
    expect(await refusal(cass.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
    expect((await alice.client.getDeclarations(id))?.declared).toEqual([ODO]);
    const changed = await bob.client.declare(id, ODO, hold);
    expect(changed.declared_by).toEqual({ [ODO]: bob.id });
    expect(changed).not.toHaveProperty('declared_for');
  });

  it('declares on a grid, and the round says who stood in', async () => {
    const { id } = await fight('tactical');
    await bob.client.setAway(id, true);
    const state = await alice.client.declareTactical(id, ODO, { gaze_defense: 'avert_eyes' });
    expect(state.declared_by).toMatchObject({ [ODO]: alice.id });
    expect(state.declared_for).toEqual({ [ODO]: bob.id });
    // Alice's own declaration is in the round too, and nobody stood in for her.
    await alice.client.declareTactical(id, WREN, { gaze_defense: 'avert_eyes' });
    const opened = await alice.client.openTacticalRound(id);
    expect(opened.accepted).toBe(true);
    expect(await lastGameEntry(cass, id)).toMatchObject({
      command_type: 'declare_tactical_round',
      stood_in: [{ member_id: ODO, user_id: alice.id, for_user_id: bob.id }],
    });
  });
});

describe('holding for everyone away', () => {
  it('holds for members whose player is away, and never for one whose player is here', async () => {
    const { id } = await fight();
    // Nobody is away, so it holds for nobody.
    expect((await cass.client.holdForAway(id, 0)).declared).toEqual([]);
    await bob.client.setAway(id, true);
    const state = await cass.client.holdForAway(id, 0);
    expect(state.declarations[ODO]).toMatchObject({ action: 'hold' });
    expect(state.declared).toEqual([ODO]);
    expect(state.declared_by).toEqual({ [ODO]: cass.id });
    expect(state.declared_for).toEqual({ [ODO]: bob.id });
    await alice.client.declare(id, WREN, hold);
    expect((await alice.client.getDeclarations(id))?.round).toBe(1);
    const entry = (await entries(alice, id)).findLast(
      (each): each is GameEntry => each.kind === 'game' && each.command_type === 'resolve_battle_round',
    );
    expect(entry?.stood_in).toEqual([{ member_id: ODO, user_id: cass.id, for_user_id: bob.id }]);
    // A second click on the round that is over changes nothing.
    expect(await refusal(cass.client.holdForAway(id, 0))).toBe('The round resolved before you declared.');
  });

  it('holds for a member with no player, keeps what others declared, and resolves the round', async () => {
    const { id, tabs: open } = await fight();
    tabs.delete(open.bob);
    await bob.client.leaveTable(id);
    await alice.client.declare(id, WREN, hold);
    const state = await alice.client.holdForAway(id);
    expect(state.round).toBe(1);
    expect(state.previous).toMatchObject({ [WREN]: hold, [ODO]: hold });
  });

  it("replaces an absent friend's declaration that the engine refuses", async () => {
    const { id } = await fight();
    const goblin = (await alice.client.getGame(id)).view.encounter?.groups[0]?.id ?? '';
    // The goblin is too far away to strike.
    const { refusals } = await bob.client.declare(id, ODO, {
      action: 'attack',
      target_group_id: goblin,
      weapon_id: 'sword',
    });
    expect(refusals.map((each) => each.member_id)).toEqual([ODO]);
    expect((await alice.client.holdForAway(id)).declarations[ODO]).toMatchObject({ action: 'attack' });
    await bob.client.setAway(id, true);
    expect((await alice.client.holdForAway(id)).declarations[ODO]).toMatchObject({ action: 'hold' });
  });

  it('needs someone who is here, a battle, and a game with no referee', async () => {
    const { id } = await fight();
    await cass.client.setAway(id, true);
    expect(await refusal(cass.client.holdForAway(id))).toBe(STEPPED);
    const town = await begin();
    expect(await refusal(alice.client.holdForAway(town.id))).toBe("The party isn't in a battle.");
    const table = await createTable(alice, [bob]);
    for (const request of [bob.client.holdForAway(table.id), bob.client.setAway(table.id, true)])
      expect(await refusal(request)).toBe("That game wasn't found, or you don't have access to it.");
    // A refereed table hears nothing of who is away.
    const tab = await Tab.open(server, bob, table.id);
    expect(Object.keys(tab.presence ?? {})).toEqual(['online']);
  });
});

describe('a round that has waited five minutes for someone who is here', () => {
  it('lets anyone here declare for the member until it resolves, and marks nobody away', async () => {
    const { id, tabs: open } = await fight();
    await alice.client.declare(id, WREN, hold);
    await pass(5 * MINUTE - 10 * SECOND);
    expect(await refusal(alice.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
    await pass(10 * SECOND);
    expect(awayIds(open.alice)).toEqual([]);
    expect(open.alice.presence?.long_waits).toEqual([ODO]);
    // It opens the declaration and nothing else, and nobody holds for a person who is here.
    expect(await refusal(send(alice, id, unequip(ODO)))).toBe('Bob plays Odo.');
    expect((await alice.client.holdForAway(id)).declared).toEqual([WREN]);
    await cass.client.declare(id, ODO, hold);
    expect((await alice.client.getDeclarations(id))?.round).toBe(1);
    await pass(10 * SECOND);
    expect(open.alice.presence?.long_waits).toEqual([]);
    await alice.client.declare(id, WREN, hold);
    expect(await refusal(alice.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
  });

  it("lets the player change the order, and the player's own declaration ends the wait", async () => {
    const { id, tabs: open } = await fight();
    // Neither Alice nor Bob has declared, and Cass has nobody to declare for, so the round waits for both.
    await pass(5 * MINUTE + 10 * SECOND);
    expect([...(open.cass.presence?.long_waits ?? [])].sort()).toEqual([WREN, ODO]);
    const stoodIn = await cass.client.declare(id, ODO, hold);
    expect(stoodIn.declared_for).toEqual({ [ODO]: bob.id });
    await bob.client.declare(id, ODO, hold);
    expect(await refusal(cass.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
    await pass(10 * SECOND);
    expect(open.cass.presence?.long_waits).toEqual([WREN]);
  });

  it('counts only the time that the round waits, not the time that the others still choose', async () => {
    const { id, tabs: open } = await fight();
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    await alice.client.declare(id, WREN, hold);
    await pass(MINUTE);
    await alice.client.clearDeclaration(id, WREN);
    await pass(5 * MINUTE);
    await alice.client.declare(id, WREN, hold);
    await pass(10 * SECOND);
    expect(open.alice.presence?.long_waits).toEqual([]);
    expect(await refusal(alice.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
  });

  it("doesn't start again while the engine judges a declaration that it refused before", async () => {
    const { id, tabs: open } = await fight();
    const goblin = (await alice.client.getGame(id)).view.encounter?.groups[0]?.id ?? '';
    await bob.client.declare(id, ODO, { action: 'attack', target_group_id: goblin, weapon_id: 'sword' });
    await pass(4 * MINUTE);
    const { bxapi } = server.server.ctx;
    const ask = bxapi.request.bind(bxapi);
    let answer = (): void => undefined;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const asked = vi.spyOn(bxapi, 'request').mockImplementation(async (...args) => {
      await gate;
      return ask(...args);
    });
    const declared = alice.client.declare(id, WREN, hold);
    await waitFor(() => asked.mock.calls.length > 0);
    clock.move(SECOND);
    clock.run();
    answer();
    await declared;
    await pass(MINUTE);
    expect(open.alice.presence?.long_waits).toEqual([ODO]);
  });

  it('starts again after a restart of the wait, when the player was away in between', async () => {
    const { id, tabs: open } = await fight();
    await alice.client.declare(id, WREN, hold);
    await pass(4 * MINUTE);
    await bob.client.setAway(id, true);
    await pass(2 * MINUTE);
    await bob.client.setAway(id, false);
    await pass(10 * SECOND);
    expect(open.alice.presence?.long_waits).toEqual([]);
    expect(await refusal(alice.client.declare(id, ODO, hold))).toBe('Bob plays Odo.');
  });
});

/** Ways for a person to stop playing in the middle of a battle, and what the others then need before each order. */
const ABSENCES: Record<string, (user: TestUser, tab: Tab, id: string) => Promise<void>> = {
  'steps away': async (user, _tab, id) => {
    await user.client.setAway(id, true);
  },
  'closes the browser': async (user, tab, id) => {
    await tab.close(server, user, id);
    await pass(30 * SECOND);
  },
  'leaves the game': async (user, tab, id) => {
    tabs.delete(tab);
    await user.client.leaveTable(id);
  },
};

describe.each(['battle', 'tactical'] as const)('a battle (%s) ends', (mode) => {
  it.each(Object.keys(ABSENCES))(
    'when a player %s in the middle of it',
    async (how) => {
      const { id, tabs: open } = await fight(mode);
      await ABSENCES[how]?.(bob, open.bob, id);
      expect((await playOut(alice, id, WREN)).mode).toBe('exploring');
    },
    60_000,
  );

  it.each(Object.keys(ABSENCES))(
    'when the person who started the game and acted for the party %s',
    async (how) => {
      const { id, tabs: open } = await fight(mode);
      await ABSENCES[how]?.(alice, open.alice, id);
      expect((await playOut(bob, id, ODO)).mode).toBe('exploring');
      // The party goes on, whoever acted for it before.
      await must(bob, id, REST);
    },
    60_000,
  );

  it('when the server restarts in the middle of it and only one player comes back', async () => {
    const { id } = await fight(mode);
    if (mode === 'tactical') await alice.client.openTacticalRound(id);
    for (const tab of tabs) tab.drop();
    const again = await startServer({ clock, dataDir: server.config.dataDir }, {});
    const returned = {
      ...alice,
      client: hearing(again, new BxvttClient({ baseUrl: again.url, token: alice.token })),
    };
    try {
      const tab = await Tab.open(again, alice, id);
      await pass(30 * SECOND);
      expect(awayIds(tab).sort()).toEqual([bob.id, cass.id].sort());
      expect((await playOut(returned, id, WREN)).mode).toBe('exploring');
      tab.drop();
    } finally {
      await again.close({ keepInBxapi: true });
    }
  }, 60_000);

  it('when a player does nothing', async () => {
    const { id, tabs: open } = await fight(mode);
    open.bob.busy = false;
    let waited = false;
    const wait = async () => {
      if (!waited) await pass(2 * MINUTE + 10 * SECOND);
      waited = true;
    };
    expect((await playOut(alice, id, WREN, wait)).mode).toBe('exploring');
    expect(waited).toBe(true);
    expect(awayIds(open.alice)).toEqual([bob.id]);
  }, 60_000);

  it('when a player is here and never gives an order', async () => {
    const { id, tabs: open } = await fight(mode);
    // Each round waits once.
    const waitedFor = new Set<string>();
    const wait = async () => {
      const { encounter } = (await alice.client.getGame(id)).view;
      const round = String(encounter?.tactical?.round ?? encounter?.battle_round);
      if (waitedFor.has(round)) return;
      waitedFor.add(round);
      expect(await refusal(mode === 'battle' ? alice.client.declare(id, ODO, hold) : endTurn(id))).toBe(
        'Bob plays Odo.',
      );
      await pass(5 * MINUTE + 10 * SECOND);
    };
    expect((await playOut(alice, id, WREN, wait)).mode).toBe('exploring');
    expect(awayIds(open.alice)).toEqual([]);
  }, 120_000);

  it('when only people with no living character are here', async () => {
    const { id } = await fight(mode);
    await force(id, { command_type: 'damage_member', character_id: WREN, amount: 1000 });
    expect(await refusal(alice.client.declare(id, ODO, hold))).not.toBe('ok');
    await bob.client.setAway(id, true);
    const end = await playOut(cass, id, null);
    expect(['exploring', 'game_over']).toContain(end.mode);
  }, 60_000);
});

const endTurn = (id: string) => send(alice, id, { command_type: 'end_tactical_turn', character_id: ODO });

describe('a restore in the middle of a battle', () => {
  it.each(['battle', 'tactical'] as const)('starts the round afresh (%s)', async (mode) => {
    const game = await fight(mode);
    const { id, tabs: open } = game;
    const save = await alice.client.createSave(id, 'In the fight');
    if (mode === 'tactical') await alice.client.openTacticalRound(id);
    else await alice.client.declare(id, WREN, hold);
    // The round has waited so long for Bob that anyone may give his character's orders.
    await pass(5 * MINUTE + 20 * SECOND);
    expect(open.alice.presence?.long_waits).toContain(ODO);
    await bob.client.setAway(id, true);
    open.cass.drop();
    await cass.client.leaveTable(id);
    const { game: restored } = await alice.client.askToRestore(id, save.id);
    expect(restored).toMatchObject({ mode, revision: 0 });
    if (mode === 'tactical')
      expect(await alice.client.getTactical(id)).toMatchObject({ round_open: false, declarations: {} });
    else expect((await alice.client.getDeclarations(id))?.declarations).toEqual({});
    await pass(SECOND);
    expect(open.alice.presence?.long_waits).toEqual([]);
    // Bob is still away, so Alice stands in for him, and the battle goes to its end.
    expect(awayIds(open.alice)).toEqual([bob.id]);
    expect((await playOut(alice, id, WREN)).mode).toBe('exploring');
  });
});
