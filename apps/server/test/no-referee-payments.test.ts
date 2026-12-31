import { readFile } from 'node:fs/promises';
import { beforeAll, afterEach, afterAll, it, expect } from 'vitest';
import type { Command, ServerMessageOf } from '@bxvtt/shared/protocol';
import {
  commandFor,
  createCharacter,
  createTable,
  createUser,
  startServer,
  viewHere,
  waitFor,
  type TestServer,
  type TestUser,
} from './helpers';
import { clock, pass, Tab, tabs } from './tabs';

const WREN = 'character-0001';
const ODO = 'character-0002';
const KIT = 'character-0003';
const mace = { command_type: 'purchase_equipment', character_id: WREN, item_ids: ['mace'] };
const search = { command_type: 'seek_retainers' };
let server: TestServer;
let alice: TestUser;
let bob: TestUser;
let cass: TestUser;

beforeAll(async () => {
  const landing = await readFile(new URL('fixtures/reed-landing.adventure.json', import.meta.url), 'utf8');
  const toll = await readFile(new URL('fixtures/toll-without-map.adventure.json', import.meta.url), 'utf8');
  server = await startServer(
    { clock, quotas: { tablesPerUser: 100 } },
    { 'landing.json': landing, 'toll.json': toll },
  );
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
});
afterEach(() => {
  for (const tab of tabs) tab.drop();
});
afterAll(async () => {
  await server.close();
});

async function force(id: string, command: Command) {
  const result = await server.server.ctx.game.command(
    id,
    await alice.client.me(),
    'referee',
    commandFor(server, id, command),
    'req_force',
  );
  expect(result.accepted).toBe(true);
}

/** Wren has no money. Odo and Kit have their starting gold. */
async function begin(refereed = false, adventure_id = 'sample:landing') {
  const table = refereed
    ? await createTable(cass, [alice, bob])
    : await alice.client.createTable({ kind: 'no_referee', adventure_id });
  const { id } = table;
  if (!refereed) {
    await bob.client.joinTable(table.invite_code);
    await cass.client.joinTable(table.invite_code);
    // Joining uses wall time. Start the idle timer after the last join, even in a slow suite.
    clock.move(Math.max(0, Date.now() - clock.now()));
  }
  for (const [user, name, seed] of [
    [alice, 'Wren', 21],
    [bob, 'Odo', 24],
    [cass, 'Kit', 21],
  ] as const) {
    if (refereed && user === cass) continue;
    const character = await createCharacter(user, name, 'fighter', seed, id);
    await user.client.addToRoster(id, character.id);
  }
  const game = await (refereed ? cass : alice).client.startGame(id, { adventure_id, seed: 1 });
  const coins = game.view.party[0]?.inventory.purse;
  await force(id, { command_type: 'remove_coins', character_id: WREN, coins });
  return {
    id,
    buyer: await Tab.open(server, alice, id),
    friend: await Tab.open(server, bob, id),
    other: await Tab.open(server, cass, id),
  };
}

const questions = (tab: Tab): ServerMessageOf<'order_questions'>[] =>
  tab.messages.filter((message) => message.type === 'order_questions');
const last = (tab: Tab) => questions(tab).at(-1);
async function ask(id: string, command: Command = mace) {
  const response = await alice.client.sendCommand(id, command);
  expect(response).toMatchObject({
    accepted: false,
    rejections: [],
    events: [],
    pending_payment: expect.any(String),
  });
  return response.pending_payment ?? '';
}

it('asks only the friend who pays, then issues the order once as the buyer', async () => {
  const { id, buyer, friend, other } = await begin();
  const before = await alice.client.getGame(id);
  const price = await alice.client.previewPayment(id, mace, before.revision);
  expect(price).toMatchObject({ payers: [ODO], payments_cp: [500], item_ids: [[]] });
  expect(questions(friend)).toEqual([]);
  const question = await ask(id);
  await waitFor(() => last(friend) !== undefined);
  expect(last(friend)?.questions).toMatchObject([
    { id: question, player_id: bob.id, user_id: alice.id, command: mace, payment: price },
  ]);
  expect(questions(other)).toEqual([]);
  expect(await ask(id)).toBe(question);
  expect((await alice.client.getGame(id)).revision).toBe(before.revision);
  await expect(alice.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'forbidden' },
  });
  await expect(cass.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
  await expect(bob.client.answerOrder(id, question, 'agree')).rejects.toMatchObject({
    problem: { code: 'forbidden' },
  });
  expect(await bob.client.answerOrder(id, question, 'pay')).toEqual({ result: null });
  await waitFor(() => last(buyer)?.ended != null && last(friend)?.ended != null);
  expect(last(friend)?.ended).not.toHaveProperty('payment_result');
  expect(last(buyer)?.ended).toMatchObject({
    id: question,
    reason: 'answered',
    payment_result: { accepted: true, game: { referee: null } },
  });
  await expect(bob.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
  const feed = await alice.client.getFeed(id);
  expect(
    feed.entries.filter((entry) => entry.kind === 'game' && entry.command_type === 'purchase_equipment'),
  ).toMatchObject([{ user_id: alice.id }]);
});

it('spends nothing after a refusal, a withdrawal or a change of player', async () => {
  const { id } = await begin();
  const before = await alice.client.getGame(id);
  await bob.client.answerOrder(id, await ask(id), 'refuse');
  await alice.client.answerOrder(id, await ask(id), 'withdraw');
  const question = await ask(id);
  await bob.client.setSeat(id, ODO, cass.id);
  await expect(bob.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
  expect((await alice.client.getGame(id)).revision).toBe(before.revision);
});

it("spends from another of the buyer's characters without a question", async () => {
  const { id, buyer } = await begin();
  await bob.client.setSeat(id, ODO, alice.id);
  expect((await alice.client.previewPayment(id, mace)).payers).toEqual([ODO]);
  expect((await alice.client.sendCommand(id, mace)).accepted).toBe(true);
  expect(questions(buyer)).toEqual([]);
});

it('asks a payer who comes back while the next friend decides', async () => {
  const { id, friend, other } = await begin();
  const before = await alice.client.getGame(id);
  const cart = {
    ...mace,
    item_ids: Array.from({ length: before.view.town_healing_funds_gp ?? 0 }, () => 'torch'),
  };
  await bob.client.setAway(id, true);
  const question = await ask(id, cart);
  await waitFor(() => last(other) != null);
  expect(last(other)?.questions[0]?.payment?.payers).toEqual([KIT]);
  await bob.client.setAway(id, false);
  await cass.client.answerOrder(id, question, 'pay');
  await waitFor(() => last(friend) != null);
  expect(last(friend)?.questions[0]?.payment?.payers).toEqual([ODO]);
  await expect(cass.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
  expect((await alice.client.getGame(id)).revision).toBe(before.revision);
  await bob.client.answerOrder(id, question, 'pay');
  expect((await alice.client.getGame(id)).view.town_healing_funds_gp).toBe(0);
});

it('charges the friend who goes idle for two minutes and marks them away', async () => {
  const { id, buyer, friend } = await begin();
  friend.busy = false;
  const question = await ask(id);
  await pass(60_000);
  expect(last(friend)?.questions[0]?.id).toBe(question);
  await pass(70_000);
  expect(buyer.presence?.away?.map((person) => person.user_id)).toEqual([bob.id]);
  await waitFor(() => last(buyer)?.ended != null);
  expect(last(buyer)?.ended).toMatchObject({ id: question, payment_result: { accepted: true } });
});

it('checks permissions and drops the question if the game changes before the answer', async () => {
  const { id } = await begin();
  await expect(bob.client.previewPayment(id, mace)).rejects.toMatchObject({ problem: { code: 'forbidden' } });
  const question = await ask(id);
  expect((await bob.client.sendCommand(id, { ...mace, character_id: ODO })).accepted).toBe(true);
  await expect(bob.client.answerOrder(id, question, 'pay')).rejects.toMatchObject({
    problem: { code: 'not_found' },
  });
});

it('asks for the goods a use takes and leaves a free use alone', async () => {
  const { id, friend } = await begin();
  await force(id, { command_type: 'grant_item', character_id: ODO, item_id: 'torch', quantity: 1 });
  await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'landing' });
  const { game } = await alice.client.sendCommand(id, { command_type: 'move_party', direction: 'east' });
  const here = viewHere(game);
  const use = (label: string) => {
    const feature = here?.features.find((each) => each.uses.some((choice) => choice.label === label));
    return {
      command_type: 'use_feature',
      feature_id: feature?.id,
      use_id: feature?.uses.find((choice) => choice.label === label)?.id,
    };
  };
  const lamp = use('Light the lamp');
  expect((await alice.client.previewPayment(id, { ...lamp, feature_id: 'raw' })).rejections).toMatchObject([
    { code: 'exploration.feature.unknown' },
  ]);
  await expect(alice.client.previewPayment(id, { ...lamp, character_id: ODO })).rejects.toMatchObject({
    problem: { code: 'forbidden' },
  });
  expect((await alice.client.sendCommand(id, use('Ask about the river'))).accepted).toBe(true);
  const question = await ask(id, lamp);
  await waitFor(() => last(friend) != null);
  expect(last(friend)?.questions[0]?.payment).toMatchObject({
    payers: [ODO],
    item_ids: [['torch']],
    payments_cp: [0],
  });
  await bob.client.answerOrder(id, question, 'pay');
  expect((await alice.client.previewPayment(id, lamp)).rejections).not.toEqual([]);
});

it('asks a friend to fund a retainer search and temple healing', async () => {
  const { id } = await begin(false, 'sample:toll');
  await bob.client.answerOrder(id, await ask(id, search), 'refuse');
  await force(id, { command_type: 'damage_member', character_id: WREN, amount: 1 });
  const healing = { command_type: 'purchase_healing', character_id: WREN, service: 'cure_light_wounds' };
  await bob.client.answerOrder(id, await ask(id, healing), 'refuse');
});

it('leaves a purchase at a refereed table with the caller and referee', async () => {
  const { id, friend } = await begin(true);
  expect((await alice.client.sendCommand(id, mace)).accepted).toBe(true);
  expect(questions(friend)).toEqual([]);
});
