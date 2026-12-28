/**
 * Friends on the map of the wilderness whose choices are older than a day of flight. A party that keeps running must not be
 * stopped by what one of them chose before it ran.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { AskedOrder, Command } from '@bxvtt/shared/protocol';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { commandFor, createCharacter, createGame, createTable, createUser, startServer } from './helpers';

const ODO = 'character-0002';
const TALK: AskedOrder = { command_type: 'parley', character_id: ODO };
const RUN: Command = { command_type: 'evade', drop: 'none' };
/** With this seed the wolf still follows after the first day, and the party is on another hex. */
const PURSUED = 8;

let server: TestServer;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  const marsh = JSON.parse(
    await readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8'),
  ) as { payload: { triggers: unknown[] } };
  // Nothing but the test's wolf meets the party on the dike, whose own chance of monsters is zero.
  marsh.payload.triggers = [];
  server = await startServer({}, { 'marsh.json': JSON.stringify(marsh) });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

const refusalOf = async (request: Promise<unknown>): Promise<string> => {
  try {
    await request;
    return 'accepted';
  } catch (error) {
    if (!isProblem(error)) throw error;
    return error.problem.code;
  }
};

it('refuses a wait and ends a question from before the flight, and the party still runs', async () => {
  for (const user of [alice, bob]) await createTable(user, []);
  const wren = await createCharacter(alice, 'Wren', 'fighter', 21);
  const odo = await createCharacter(bob, 'Odo', 'fighter', 24);
  const { id, invite_code } = await createGame(alice, 'sample:marsh');
  await bob.client.joinTable(invite_code);
  await alice.client.addToRoster(id, wren.id);
  await bob.client.addToRoster(id, odo.id);
  await alice.client.startGame(id, { adventure_id: 'sample:marsh', seed: PURSUED });
  await alice.client.sendCommand(id, { command_type: 'set_out' });
  await alice.client.sendCommand(id, { command_type: 'travel', direction: 'south' });
  await server.server.ctx.game.command(
    id,
    await alice.client.me(),
    'referee',
    commandFor(server, id, {
      command_type: 'spawn_monsters',
      template_id: 'dire_wolf',
      count_fixed: 1,
      distance_feet: 240,
      stance: 'hostile',
    }),
    'req_wolf',
  );
  const before = await bob.client.getGame(id);
  expect(before.mode).toBe('encounter');
  const { question } = await alice.client.askOrder(id, TALK);
  const fled = await alice.client.sendCommand(id, RUN);
  expect(fled.game.view.encounter).toMatchObject({ flight_days: 1, groups: [{ pursuing: true }] });

  expect(await refusalOf(bob.client.sendCommand(id, { command_type: 'wait' }, before.revision))).toBe(
    'revision_conflict',
  );
  expect(await refusalOf(bob.client.answerOrder(id, question.id, 'agree'))).toBe('not_found');
  const after = await bob.client.getGame(id);
  expect(after.revision).toBe(fled.game.revision);
  expect(after.view.encounter?.groups[0]?.pursuing).toBe(true);
});
