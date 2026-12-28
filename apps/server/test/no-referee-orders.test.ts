import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, Command, GazeGuard, TacticalState } from '@bxvtt/shared/protocol';
import { PROTOCOL_VERSION } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  startServer,
  commandFor,
} from './helpers';
import { ACTIVITY_MS } from '../src/activities';
import { ANSWER_MS } from '../src/away';
import { markedAdventure, toBattle } from './no-referee-adventure';
import { clock, pass, run, Tab, tabs } from './tabs';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighters. */
const ODO = 'character-0002';
const PIP = 'character-0003';
const MINUTE = 60_000;

let server: TestServer;
let alice: TestUser;
let bob: TestUser;
/** Is in the game with no character. */
let cass: TestUser;
let id: string;
let open: { alice: Tab; bob: Tab; cass: Tab };

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  server = await startServer({ clock }, { 'mill.json': markedAdventure(goblin) });
}, 60_000);

afterEach(() => {
  for (const tab of tabs) tab.drop();
});

afterAll(async () => {
  await server.close();
}, 60_000);

const RULES = { ruleset: { combat_mode: 'tactical', individual_initiative: true } } as const;

beforeEach(async () => {
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
  id = table.id;
  await bob.client.joinTable(table.invite_code);
  await cass.client.joinTable(table.invite_code);
  for (const [user, name, seed] of [
    [alice, 'Wren', 21],
    [bob, 'Odo', 24],
    [bob, 'Pip', 27],
  ] as const) {
    const character = await createCharacter(user, name, 'fighter', seed, id);
    await user.client.addToRoster(id, character.id);
  }
  await alice.client.updateTable(id, { settings: RULES });
  await alice.client.startGame(id, { adventure_id: ADVENTURE_ID, seed: SEED });
  open = {
    alice: await Tab.open(server, alice, id),
    bob: await Tab.open(server, bob, id),
    cass: await Tab.open(server, cass, id),
  };
  await toBattle(alice, id);
}, 60_000);

/** The game that a tab shows, as a request for orders names it. */
const madeFor = (tab: Tab) => {
  const { game_number = -1, revision = -1 } = tab.game ?? {};
  return { game_number, revision };
};

/** Asks for orders from a tab, for the battle that the tab shows or for another. */
const ask = (tab: Tab, character_ids: string[], take_over_from?: string, made = madeFor(tab)): void =>
  tab.say({
    type: 'activity',
    activity: { kind: 'orders', character_ids, ...made },
    protocol: PROTOCOL_VERSION,
    ...(take_over_from === undefined ? {} : { take_over_from }),
  });

/** Who has whose orders in every open tab, which all say the same. */
const orders = async (): Promise<Record<string, string[]>> => {
  for (const tab of tabs) await tab.beat();
  // Every answer of the first round came after what the server sent for the messages before it.
  for (const tab of tabs) await tab.beat();
  const [first, ...others] = [...tabs].map((tab) =>
    Object.fromEntries(
      tab.activities.map(({ user_id, activity }) => [
        user_id,
        activity.kind === 'orders' ? activity.character_ids : [],
      ]),
    ),
  );
  for (const other of others) expect(other).toEqual(first);
  return first ?? {};
};

/** Ends turns until one of some members acts, and returns that member. */
const toTurnOf = async (memberIds: string[]): Promise<string> => {
  const acting = async () => (await alice.client.getGame(id)).view.encounter?.tactical?.acting[0] ?? '';
  for (let turn = 0; turn < 4 && !memberIds.includes(await acting()); turn += 1)
    await alice.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: WREN });
  const member = await acting();
  expect(memberIds).toContain(member);
  return member;
};

/** Moves time on while a tab renews the orders of Bob's members, as a browser does. */
const renew = async (tab: Tab, ms: number): Promise<void> => {
  for (let left = ms; left > 0; left -= 5000) {
    clock.move(5000);
    ask(tab, [ODO, PIP]);
    for (const each of tabs) await each.beat();
    clock.run();
  }
};

describe('the orders of a friend who is away, in a battle on a grid', () => {
  it('go to nobody whose page is from another version, and nobody stops a walk from one', async () => {
    await bob.client.setAway(id, true);
    const activity = { kind: 'orders', character_ids: [ODO], ...madeFor(open.alice) } as const;
    const stop = { type: 'stop_walk', user_id: bob.id } as const;
    // A page from before orders had a version, whose stop had no walk either, and one from an earlier version.
    const old: [unversioned: boolean, message: object][] = [
      [true, { type: 'activity', activity }],
      [true, stop],
      [false, { type: 'activity', activity, protocol: PROTOCOL_VERSION - 1 }],
      [false, { ...stop, walk_id: randomUUID(), protocol: PROTOCOL_VERSION - 1 }],
    ];
    for (const [unversioned, message] of old) {
      const from = open.alice.messages.length;
      open.alice.say(message as ClientMessage);
      expect(await orders()).toEqual({});
      const heard = open.alice.messages.slice(from);
      expect(heard.filter(({ type }) => type === 'error')).toMatchObject([{ code: 'bad_request' }]);
      // The only words that a page of 0.28.0 has for a frame.
      const words = unversioned ? [{ code: 'game_restored', detail: 'Reload the page.' }] : [];
      expect(heard.filter(({ type }) => type === 'notice')).toMatchObject(words);
    }
    // A visit in town isn't an order.
    const from = open.alice.messages.length;
    open.alice.say({ type: 'activity', activity: null });
    await open.alice.beat();
    expect(open.alice.messages.slice(from).some(({ type }) => type === 'error')).toBe(false);
  });

  it('go to one person, for each of the friend’s members, and everyone hears who that is', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // Someone who opens the game later hears it too, as does another tab of the person who has them.
    await Tab.open(server, alice, id);
    await Tab.open(server, cass, id);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
  });

  it('go to the first of two who ask together, and to the first of two who take them over', async () => {
    await bob.client.setAway(id, true);
    ask(open.cass, [ODO]);
    await open.cass.beat();
    ask(open.alice, [PIP]);
    expect(await orders()).toEqual({ [cass.id]: [ODO, PIP] });

    const dora = await createUser(server, 'Dora');
    await dora.client.joinTable((await alice.client.getTable(id)).invite_code ?? '');
    const doras = await Tab.open(server, dora, id);
    ask(open.alice, [PIP], cass.id);
    await open.alice.beat();
    ask(doras, [PIP], cass.id);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // The browser of the person who had them may renew them before it hears that they're gone.
    ask(open.cass, [ODO, PIP]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
  });

  it('stay while a tab renews them, and through a connection that comes back', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    await open.alice.beat();
    clock.move(ACTIVITY_MS - 1000);
    ask(open.alice, [ODO, PIP]);
    await open.alice.close(server, alice, id);
    clock.move(ACTIVITY_MS - 1000);
    clock.run();
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    open.alice = await Tab.open(server, alice, id);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('can be taken over while the person who has them reloads the page', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    await open.alice.beat();
    await open.alice.close(server, alice, id);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    ask(open.cass, [ODO], alice.id);
    expect(await orders()).toEqual({ [cass.id]: [ODO, PIP] });
    open.alice = await Tab.open(server, alice, id);
    expect(await orders()).toEqual({ [cass.id]: [ODO, PIP] });
  });

  it('end when the friend is back, when the person goes away, and when they leave the game', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await bob.client.setAway(id, false);
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});

    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await alice.client.setAway(id, true);
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({});

    ask(open.cass, [ODO]);
    expect(await orders()).toEqual({ [cass.id]: [ODO, PIP] });
    await cass.client.leaveTable(id);
    tabs.delete(open.cass);
    expect(await orders()).toEqual({});
  });

  it('end with the battle', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    const me = await alice.client.me();
    for (const character_id of [WREN, ODO, PIP]) {
      const command: Command = { command_type: 'damage_member', character_id, amount: 1000 };
      const hurt = await server.server.ctx.game.command(
        id,
        me,
        'referee',
        commandFor(server, id, command),
        'req_force',
      );
      expect(hurt.rejections).toEqual([]);
    }
    expect((await alice.client.getGame(id)).mode).not.toBe('tactical');
    expect(await orders()).toEqual({});
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({});
  });

  it('stay with their battle when the game goes back to a save', async () => {
    const save = await alice.client.createSave(id, 'In the battle');
    await bob.client.setAway(id, true);
    const before = madeFor(open.alice);
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    const { question } = await alice.client.askToRestore(id, save.id);
    await cass.client.answerRestore(id, question?.id ?? '', 'agree');
    expect((await alice.client.getGame(id)).mode).toBe('tactical');
    expect(await orders()).toEqual({});
    // A renewal that the browser sent before it heard of the restore.
    ask(open.alice, [ODO, PIP], undefined, before);
    expect(await orders()).toEqual({});
    ask(open.alice, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
  });

  it('are nobody’s when the request is from before the battle', async () => {
    await bob.client.setAway(id, true);
    const { game_number, revision } = madeFor(open.alice);
    ask(open.alice, [ODO], undefined, { game_number, revision: revision - 1 });
    expect(await orders()).toEqual({});
    ask(open.alice, [ODO], undefined, { game_number, revision });
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
  });

  it('end when the person who has them does nothing on the friend’s turn, and the time starts again with another', async () => {
    await alice.client.openTacticalRound(id);
    await toTurnOf([ODO, PIP]);
    await bob.client.setAway(id, true);
    open.alice.busy = false;
    ask(open.alice, [ODO]);
    await renew(open.alice, 50_000);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    open.alice.busy = true;
    open.cass.busy = false;
    ask(open.cass, [ODO], alice.id);
    await renew(open.cass, 50_000);
    expect(await orders()).toEqual({ [cass.id]: [ODO, PIP] });
    expect(open.alice.presence?.away?.map((person) => person.user_id)).toEqual([bob.id]);
    await renew(open.cass, 20_000);
    expect(open.alice.presence?.away?.map((person) => person.user_id).sort()).toEqual(
      [bob.id, cass.id].sort(),
    );
    expect(await orders()).toEqual({});
  });

  it('are nobody’s to take while the friend is here, and no member of one’s own or of nobody', async () => {
    ask(open.alice, [ODO, WREN, 'character-0099']);
    expect(await orders()).toEqual({});
    await bob.client.setAway(id, true);
    ask(open.alice, [WREN, PIP, 'character-0099']);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // Closing a place in town ends no orders.
    open.alice.say({ type: 'activity', activity: null });
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
  });
});

describe('the orders of one member', () => {
  it('without a player go to one person at a time, each member apart', async () => {
    await bob.client.leaveTable(id);
    tabs.delete(open.bob);
    ask(open.alice, [ODO]);
    await open.alice.beat();
    ask(open.cass, [ODO, PIP]);
    expect(await orders()).toEqual({ [alice.id]: [ODO], [cass.id]: [PIP] });
    ask(open.cass, [ODO], alice.id);
    expect(await orders()).toEqual({ [cass.id]: [PIP, ODO] });
  });

  it('whom the round has waited long for are for that member', async () => {
    await alice.client.openTacticalRound(id);
    // Everyone moves the pointer, and Bob's member does nothing.
    const waited = await toTurnOf([ODO, PIP]);
    await pass(6 * MINUTE);
    expect(open.alice.presence?.long_waits).toEqual([waited]);
    ask(open.alice, [ODO, PIP]);
    expect(await orders()).toEqual({ [alice.id]: [waited] });
    // The friend is here, and does it at last.
    await bob.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: waited });
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('go back to the player who takes them over after the long wait, which starts again', async () => {
    await alice.client.openTacticalRound(id);
    const waited = await toTurnOf([ODO, PIP]);
    await pass(6 * MINUTE);
    ask(open.alice, [waited]);
    expect(await orders()).toEqual({ [alice.id]: [waited] });
    // Bob moves the pointer, and that isn't enough.
    await open.bob.touch();
    expect(await orders()).toEqual({ [alice.id]: [waited] });
    ask(open.bob, [waited], alice.id);
    expect(await orders()).toEqual({});
    expect(open.alice.presence?.long_waits).toEqual([]);
    // Alice's browser renews them before it hears that they're gone.
    ask(open.alice, [waited]);
    expect(await orders()).toEqual({});
    const end = { command_type: 'end_tactical_turn', character_id: waited } as const;
    await expect(alice.client.sendCommand(id, end)).rejects.toThrow('Bob plays');
    await pass(4 * MINUTE);
    expect(open.alice.presence?.long_waits).toEqual([]);
    await pass(2 * MINUTE);
    expect(open.alice.presence?.long_waits).toEqual([waited]);
  });
});

describe('a player whose friend has the orders', () => {
  /** Alice has the orders of Bob's members, because Bob does nothing on their turn. */
  const idleBob = async (frozenPage = false): Promise<string> => {
    await alice.client.openTacticalRound(id);
    const waited = await toTurnOf([ODO, PIP]);
    open.bob.busy = false;
    await pass(MINUTE + 10_000);
    // A page that its browser froze gets a while to answer.
    if (frozenPage) await pass(ANSWER_MS);
    expect(open.alice.presence?.away?.map((person) => person.user_id)).toEqual([bob.id]);
    ask(open.alice, [waited]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    return waited;
  };

  it('has them again with the next input in any of their tabs, and every tab hears it', async () => {
    const phone = await Tab.open(server, bob, id, false);
    await idleBob();
    await phone.touch();
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
    expect(open.bob.presence?.away).toEqual([]);
  });

  it('doesn’t have them because their connection dropped for a moment and came back', async () => {
    await idleBob();
    await open.bob.close(server, bob, id);
    open.bob = await open.bob.reconnected(server, bob, id);
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await open.bob.touch();
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('doesn’t have them because a heartbeat came late, and has them with the next input', async () => {
    await idleBob();
    await open.bob.beat(3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // The same page on a new connection is still late.
    await open.bob.close(server, bob, id);
    open.bob = await open.bob.reconnected(server, bob, id);
    await open.bob.beat(3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await open.bob.touch();
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('doesn’t have them because a page opened in the background or loaded again, however late it reports', async () => {
    await idleBob();
    const background = await Tab.open(server, bob, id, false, undefined, 3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // A page that the server doesn't know may have had inputs, long ago or just before the server marked Bob away.
    for (const ago of [80_000, 1500])
      await Tab.open(server, bob, id, false, { inputAt: clock.now() - ago }, 3500);
    await open.bob.close(server, bob, id);
    open.bob = await Tab.open(server, bob, id, false, undefined, 3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // The first input on the page that nobody had used brings them back.
    await background.touch();
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('doesn’t have them because a key pressed before the absence is heard of after it', async () => {
    const other = await Tab.open(server, bob, id, false);
    // Bob presses a key in one tab and then in the other, and the browser holds back the timers of the first.
    tabs.delete(other);
    other.noteInput();
    clock.move(1100);
    await open.bob.touch();
    await idleBob(true);
    await other.beat(3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await other.touch();
    clock.move(1000);
    clock.run();
    expect(await orders()).toEqual({});
  });

  it('doesn’t have them because of a key pressed a moment before the absence, whose report takes seconds', async () => {
    const other = await Tab.open(server, bob, id, false);
    tabs.delete(other);
    await alice.client.openTacticalRound(id);
    const waited = await toTurnOf([ODO, PIP]);
    open.bob.busy = false;
    clock.move(1000);
    clock.run();
    await pass(59_000);
    expect(open.alice.presence?.away).toEqual([]);
    other.noteInput();
    clock.move(1500);
    // The browser froze that page, so it doesn't answer when the server asks.
    await run();
    expect(open.alice.presence?.away).toEqual([]);
    await pass(ANSWER_MS);
    expect(open.alice.presence?.away?.map((person) => person.user_id)).toEqual([bob.id]);
    ask(open.alice, [waited]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    const story = await alice.client.getFeed(id);
    await other.beat(3500);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // The story doesn't say that Bob is back.
    expect(await alice.client.getFeed(id)).toEqual(story);
    await other.touch();
    expect(await orders()).toEqual({});
  });

  it('doesn’t have them because an order or Take over was on its way when they became away', async () => {
    const waited = await idleBob();
    // It was for a member who has acted since.
    const order = { command_type: 'end_tactical_turn', character_id: WREN } as const;
    await expect(bob.client.sendCommand(id, order)).rejects.toThrow();
    ask(open.bob, [waited], alice.id);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    await open.bob.touch();
    expect(await orders()).toEqual({});
  });

  it('comes back with Take over after they stepped away', async () => {
    await bob.client.setAway(id, true);
    ask(open.alice, [ODO]);
    await open.bob.touch();
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    // A request that names nobody is one that a browser renews, and it brings nobody back.
    ask(open.bob, [ODO]);
    expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
    ask(open.bob, [ODO], alice.id);
    expect(await orders()).toEqual({});
    expect(open.alice.presence?.away).toEqual([]);
  });

  it('has them as soon as they are back, also when they step away again a moment later', async () => {
    await idleBob();
    await bob.client.setAway(id, false);
    await bob.client.setAway(id, true);
    expect(await orders()).toEqual({});
  });

  it('has them after the server restarts, and nobody else does', async () => {
    const waited = await idleBob();
    const made = madeFor(open.alice);
    for (const tab of tabs) tab.drop();
    const again = await startServer({ clock, dataDir: server.config.dataDir }, {});
    try {
      const alices = await Tab.open(again, alice, id);
      const bobs = await Tab.open(again, bob, id, false);
      // The page still shows the battle from before the restart.
      ask(alices, [ODO, PIP], undefined, made);
      expect(await orders()).toEqual({});
      expect(bobs.presence?.away).toEqual([]);
      await pass(MINUTE + 10_000);
      ask(alices, [waited]);
      expect(await orders()).toEqual({ [alice.id]: [ODO, PIP] });
      await bobs.touch();
      clock.move(1000);
      clock.run();
      expect(await orders()).toEqual({});
    } finally {
      for (const tab of tabs) tab.drop();
      await again.close({ keepInBxapi: true });
    }
  }, 60_000);
});

it('keep the guard of a friend who is away when their slow weapon carries into the next round', async () => {
  const { id: tableId } = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
  const sword = { purchases: [{ item_id: 'two_handed_sword' }], equip_item_ids: ['two_handed_sword'] };
  const brenna = { name: 'Brenna', class_id: 'fighter', alignment: 'lawful', ...sword } as const;
  await alice.client.addToRoster(tableId, (await createFromRoll(alice, brenna, 51, tableId)).id);
  await alice.client.updateTable(tableId, { settings: RULES });
  await alice.client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: SEED });
  await toBattle(alice, tableId);
  const declared = { weapon_id: 'two_handed_sword', gaze_defense: 'avert_eyes' } as const;
  await alice.client.declareTactical(tableId, WREN, declared);
  await alice.client.openTacticalRound(tableId);
  await alice.client.sendCommand(tableId, { command_type: 'end_tactical_turn' });
  const next = await alice.client.getTactical(tableId);
  expect(next).toMatchObject({ round: 1, round_open: false });
  expect(next?.declarations[WREN]).toMatchObject(declared);
});

describe('the guard that a member keeps against a gaze', () => {
  const AVERT = { gaze_defense: 'avert_eyes' } as const;
  const tactical = async () => {
    const state = await alice.client.getTactical(id);
    if (state === null) throw new Error('No battle is on.');
    return state;
  };
  /** Chooses a member's guard from a screen that shows the battle as it is, or as it was. */
  const choose = async (user: TestUser, memberId: string, guard: GazeGuard | null, seen?: TacticalState) =>
    user.client.chooseGuard(id, memberId, guard, seen ?? (await tactical()));
  /** Opens a round, and says which guard each member has in it. */
  const openRound = async () => {
    const { accepted, game } = await alice.client.openTacticalRound(id);
    expect(accepted).toBe(true);
    const declared = game.view.encounter?.tactical?.declarations ?? {};
    return Object.fromEntries(Object.entries(declared).map(([member, one]) => [member, one.gaze_defense]));
  };
  /** Ends the turns of everyone in the round, which ends it. A friend can give the orders for Bob's members. */
  const endRound = async (forBob = bob) => {
    for (let turn = 0; turn < 4 && (await tactical()).round_open; turn += 1) {
      const acting = (await alice.client.getGame(id)).view.encounter?.tactical?.acting[0] ?? '';
      const user = acting === WREN ? alice : forBob;
      await user.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: acting });
    }
    expect((await tactical()).round_open).toBe(false);
  };

  it('is stored when the player chooses it, and every later round has it with no browser asking', async () => {
    expect(await openRound()).toEqual({});
    const chosen = await choose(bob, ODO, 'avert_eyes');
    expect(chosen.guards).toEqual({ [ODO]: 'avert_eyes' });
    // Every tab hears of it, and nobody has it in the round that was open.
    await open.alice.beat();
    const last = open.alice.messages.findLast((message) => message.type === 'tactical');
    expect(last).toMatchObject({ tactical: { guards: { [ODO]: 'avert_eyes' } } });
    // Whoever chose it can close every tab.
    open.bob.drop();
    await endRound();
    const step = await tactical();
    expect(step.guards).toBeUndefined();
    expect(step.declarations).toEqual({ [ODO]: { character_id: ODO, ...AVERT } });
    expect(step.declared_by).toEqual({ [ODO]: bob.id });
    expect(await openRound()).toEqual({ [ODO]: 'avert_eyes' });
    expect((await tactical()).guards).toBeUndefined();
    await endRound();
    expect(await openRound()).toEqual({ [ODO]: 'avert_eyes' });
  });

  it('stays off after a clear and after a choice of no guard', async () => {
    await bob.client.declareTactical(id, ODO, AVERT);
    await bob.client.declareTactical(id, PIP, AVERT);
    expect(await openRound()).toEqual({ [ODO]: 'avert_eyes', [PIP]: 'avert_eyes' });
    expect((await choose(bob, PIP, null)).guards).toEqual({ [PIP]: null });
    await endRound();
    expect(Object.keys((await tactical()).declarations)).toEqual([ODO]);
    await bob.client.clearTacticalDeclaration(id, ODO);
    expect(await openRound()).toEqual({});
    await endRound();
    expect((await tactical()).declarations).toEqual({});
  });

  it('goes into what the member declares when it is chosen between rounds', async () => {
    expect((await choose(bob, ODO, 'avert_eyes')).declarations[ODO]).toMatchObject(AVERT);
    expect((await choose(bob, ODO, null)).declarations).toEqual({});
  });

  it('is dropped when the game refuses it, and the round starts', async () => {
    // Nobody carries a mirror.
    await bob.client.declareTactical(id, PIP, AVERT);
    for (const refused of [
      await bob.client.declareTactical(id, ODO, { gaze_defense: 'mirror' }),
      await choose(bob, ODO, 'mirror'),
    ]) {
      // Nobody hears of a refusal, so every browser can start the round.
      expect(refused).toMatchObject({ refusals: [], declared: [PIP] });
      await open.alice.beat();
      const last = open.alice.messages.findLast((message) => message.type === 'tactical');
      expect(last).toMatchObject({ tactical: { refusals: [], declared: [PIP] } });
    }
    expect(await openRound()).toEqual({ [PIP]: 'avert_eyes' });
    await choose(bob, ODO, 'mirror');
    await endRound();
    expect(Object.keys((await tactical()).declarations)).toEqual([PIP]);
    expect((await tactical()).refusals).toEqual([]);
  });

  it('reaches the declare step that began while the game service didn’t answer', async () => {
    await openRound();
    await choose(bob, ODO, 'avert_eyes');
    const { bxapi } = server.server.ctx;
    const original = bxapi.get;
    bxapi.get = (async (path: string, ...rest: unknown[]) => {
      if (path.endsWith('/tactical-round/preview')) throw new Error('bxapi is not answering.');
      return (original as (...args: unknown[]) => unknown).call(bxapi, path, ...rest);
    }) as typeof bxapi.get;
    try {
      await endRound();
      expect(await tactical()).toMatchObject({ unavailable: true, declarations: {} });
    } finally {
      bxapi.get = original;
    }
    await vi.waitFor(async () => expect((await tactical()).declarations[ODO]).toMatchObject(AVERT), {
      timeout: 9000,
      interval: 250,
    });
  }, 20_000);

  it('is only for whoever gives the member’s orders, and belongs to its battle', async () => {
    const save = await alice.client.createSave(id, 'Before the round');
    await openRound();
    await expect(choose(cass, ODO, 'avert_eyes')).rejects.toMatchObject({ code: 'forbidden' });
    await choose(bob, ODO, 'avert_eyes');
    const { question } = await alice.client.askToRestore(id, save.id);
    for (const user of [bob, cass]) await user.client.answerRestore(id, question?.id ?? '', 'agree');
    // The answer says which game this is now.
    await alice.client.getGame(id);
    expect(await openRound()).toEqual({});
    await endRound();
    expect((await tactical()).declarations).toEqual({});
  });

  it('counts only for the round and the battle that the player’s screen showed', async () => {
    const step = await tactical();
    await openRound();
    // A request that waited while a friend's browser opened the round.
    await expect(choose(bob, ODO, 'avert_eyes', step)).rejects.toMatchObject({ code: 'revision_conflict' });
    const round = await tactical();
    expect(round.guards).toBeUndefined();
    // One from before this battle, in a round with the same number.
    await expect(choose(bob, ODO, 'avert_eyes', { ...round, revision: 1 })).rejects.toMatchObject({
      code: 'revision_conflict',
    });
    expect((await tactical()).guards).toBeUndefined();
    // A choice for the next round still counts after this one ends.
    await endRound();
    expect((await choose(bob, ODO, 'avert_eyes', round)).declarations[ODO]).toMatchObject(AVERT);
  });

  describe('in a battle that began on an older release', () => {
    /** Leaves only what an older release kept, then reads the game as a server that starts again does. */
    const upgrade = async (...kinds: Array<'guard' | 'stored'>) => {
      const { db, game, tables } = server.server.ctx;
      for (const kind of kinds)
        db.run('DELETE FROM tactical_declarations WHERE table_id = ? AND kind = ?', id, kind);
      return () => game.locked(id, () => game.load(id, tables.game(id)?.sessionId ?? ''));
    };
    beforeEach(async () => {
      await bob.client.declareTactical(id, ODO, AVERT);
      await bob.client.declareTactical(id, PIP, AVERT);
      await openRound();
    });

    it('is the one of the round that was open', async () => {
      await (
        await upgrade('guard')
      )();
      expect((await tactical()).guards).toBeUndefined();
      await choose(bob, PIP, null);
      await endRound();
      expect((await tactical()).declarations).toEqual({ [ODO]: { character_id: ODO, ...AVERT } });
      expect(await openRound()).toEqual({ [ODO]: 'avert_eyes' });
    });

    it('is the one of the round just played, between rounds, except for a member whose guard someone cleared', async () => {
      await endRound();
      const start = await upgrade('guard', 'stored');
      await bob.client.clearTacticalDeclaration(id, PIP);
      await start();
      const step = await tactical();
      expect(step.declarations).toEqual({ [ODO]: { character_id: ODO, ...AVERT } });
      expect(step.declared_by).toEqual({ [ODO]: bob.id });
      expect(await openRound()).toEqual({ [ODO]: 'avert_eyes' });
      await endRound();
      expect(Object.keys((await tactical()).declarations)).toEqual([ODO]);
    });

    it('is what the member’s own declaration says, between rounds', async () => {
      await endRound();
      await bob.client.declareTactical(id, ODO, {});
      await (
        await upgrade('guard')
      )();
      expect(await openRound()).toEqual({ [PIP]: 'avert_eyes' });
      await endRound();
      expect(Object.keys((await tactical()).declarations)).toEqual([PIP]);
    });
  });

  it('survives a clear and a declaration that arrive after the round opened', async () => {
    const { revision } = await tactical();
    await openRound();
    await choose(bob, ODO, 'avert_eyes');
    for (const late of [
      bob.client.clearTacticalDeclaration(id, ODO, revision),
      bob.client.declareTactical(id, ODO, {}, revision),
    ])
      await expect(late).rejects.toMatchObject({ code: 'revision_conflict' });
    await endRound();
    const step = await tactical();
    expect(step.declarations[ODO]).toMatchObject(AVERT);
    expect((await bob.client.clearTacticalDeclaration(id, ODO, step.revision)).declarations).toEqual({});
  });

  it('names the friend who chose it for someone who is away, in every round, until that player chooses', async () => {
    await bob.client.setAway(id, true);
    await openRound();
    await choose(alice, ODO, 'avert_eyes');
    /** Who stood in for whom in the last round that opened. */
    const stoodIn = async () => {
      const { entries } = await alice.client.getFeed(id);
      const last = entries.findLast(
        (entry) => entry.kind === 'game' && entry.command_type === 'declare_tactical_round',
      );
      return last?.kind === 'game' ? last.stood_in : undefined;
    };
    const stand = { member_id: ODO, user_id: alice.id, for_user_id: bob.id };
    for (let round = 0; round < 2; round += 1) {
      await endRound(alice);
      expect(await tactical()).toMatchObject({
        declared_by: { [ODO]: alice.id },
        declared_for: { [ODO]: bob.id },
      });
      expect(await openRound()).toEqual({ [ODO]: 'avert_eyes' });
      expect(await stoodIn()).toEqual([stand]);
    }
    await bob.client.setAway(id, false);
    await endRound();
    await bob.client.declareTactical(id, ODO, AVERT);
    await openRound();
    await endRound();
    const step = await tactical();
    expect(step.declared_by).toEqual({ [ODO]: bob.id });
    expect(step.declared_for).toBeUndefined();
  });
});

it('ignores orders at a table with a referee', async () => {
  const table = await createTable(alice, [cass]);
  await alice.client.updateTable(table.id, { settings: RULES });
  // Nobody plays the member, so in a game with no referee anyone could take their orders.
  const wren = await createCharacter(alice, 'Wren', 'fighter', 21, table.id);
  await alice.client.addToRoster(table.id, wren.id);
  await alice.client.startGame(table.id, { adventure_id: ADVENTURE_ID, seed: SEED });
  await alice.client.setSeat(table.id, WREN, null);
  await toBattle(alice, table.id);
  // Nor does a member keep a guard from round to round there.
  await expect(
    alice.client.chooseGuard(table.id, WREN, 'avert_eyes', { revision: 1, round: 0 }),
  ).rejects.toMatchObject({
    code: 'not_found',
  });
  const theirs = await Tab.open(server, cass, table.id);
  ask(theirs, [WREN]);
  await theirs.beat();
  expect(theirs.messages.some((message) => message.type === 'activities')).toBe(false);
});
