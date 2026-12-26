import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Command } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createTable, createUser, startServer, viewHere } from './helpers';
import { ACTIVITY_MS } from '../src/activities';
import { markedAdventure } from './no-referee-adventure';
import { clock, pass, Tab, tabs } from './tabs';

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

/** Takes the party to the goblin and opens the battle on a grid. */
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
  await alice.client.updateTable(id, {
    settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true } },
  });
  await alice.client.startGame(id, { adventure_id: ADVENTURE_ID, seed: SEED });
  open = {
    alice: await Tab.open(server, alice, id),
    bob: await Tab.open(server, bob, id),
    cass: await Tab.open(server, cass, id),
  };
  const send = async (command: Record<string, unknown>) => {
    const { game, rejections } = await alice.client.sendCommand(id, command as never);
    expect(rejections, JSON.stringify(command)).toEqual([]);
    return game;
  };
  await send({ command_type: 'enter_dungeon', dungeon_id: 'mill' });
  await send({ command_type: 'move_party', direction: 'east' });
  const beside = await send({ command_type: 'move_party', direction: 'east' });
  await send({ command_type: 'use_feature', feature_id: viewHere(beside)?.features[0]?.id });
  await send({ command_type: 'move_party', direction: 'east' });
  expect((await send({ command_type: 'engage_battle' })).mode).toBe('tactical');
}, 60_000);

/** Asks for orders from a tab. */
const ask = (tab: Tab, character_ids: string[], take_over_from?: string): void =>
  tab.say({
    type: 'activity',
    activity: { kind: 'orders', character_ids },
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

describe('the orders of a friend who is away, in a battle on a grid', () => {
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
      const hurt = await server.server.ctx.game.command(id, me, 'referee', { command }, 'req_force');
      expect(hurt.rejections).toEqual([]);
    }
    expect((await alice.client.getGame(id)).mode).not.toBe('tactical');
    expect(await orders()).toEqual({});
    ask(open.alice, [ODO]);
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
    const acting = async () => (await alice.client.getGame(id)).view.encounter?.tactical?.acting ?? [];
    // Everyone moves the pointer, and Bob's member does nothing.
    for (let turn = 0; turn < 4 && ![ODO, PIP].includes((await acting())[0] ?? ''); turn += 1)
      await alice.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: WREN });
    const [waited = ''] = await acting();
    expect([ODO, PIP]).toContain(waited);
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
});

it('ignores orders at a table with a referee', async () => {
  const table = await createTable(alice, []);
  await cass.client.joinTable(table.invite_code);
  const theirs = await Tab.open(server, cass, table.id);
  ask(theirs, [WREN]);
  await theirs.beat();
  expect(theirs.messages.some((message) => message.type === 'activities')).toBe(false);
});
