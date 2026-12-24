/**
 * The two sample adventures, as a server has them on disk: nothing in either needs a referee, and a game that began
 * before a sample changed goes on with the text it began with.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkHealth } from '../src/health';
import type { TestServer, TestUser } from './helpers';
import { createUser, startServer } from './helpers';

const read = (name: string) =>
  readFile(fileURLToPath(new URL(`../../../adventures/${name}.json`, import.meta.url)), 'utf8');

const BELL = 'sample:the-drowned-bell';

/** The town of The Drowned Bell from before its places had cards and Wat Tarrow had a use. */
const OLD_TOWN = { services: ["Ostler's store: weapons and armour"], offered_services: [], features: [] };

describe('the sample adventures', () => {
  let server: TestServer;
  let wren: TestUser;
  let bell: string;

  beforeAll(async () => {
    bell = await read('the-drowned-bell');
    server = await startServer(
      {},
      { 'the-drowned-bell.json': bell, 'the-toll-bridge.json': await read('the-toll-bridge') },
    );
    await checkHealth(server.server.ctx);
    wren = await createUser(server, 'Wren');
  });

  afterAll(async () => {
    await server.close();
  });

  it('have no badge on the home page and none on their own page', async () => {
    const { ctx } = server.server;
    const samples = async () =>
      (await wren.client.listPlayableAdventures()).items.filter(({ id }) => id.startsWith('sample:'));
    await samples();
    await ctx.adventureChecks.settled();
    expect((await samples()).map(({ id, check }) => [id, check])).toEqual([
      [BELL, null],
      ['sample:the-toll-bridge', null],
    ]);
    for (const { id } of await samples())
      expect((await wren.client.getPlayableAdventure(id)).check).toBeNull();
    // Both have been checked, so an adventure with no badge isn't one that the server hasn't come to.
    const checked = ctx.db.all('SELECT unfinishable, not_checked, needs_referee FROM adventure_checks');
    expect(checked).toEqual(
      expect.arrayContaining([
        { unfinishable: 0, not_checked: 0, needs_referee: 0 },
        { unfinishable: 0, not_checked: 0, needs_referee: 0 },
      ]),
    );
  });

  it('keep their text in a game that began before they changed, and a new game has the new text', async () => {
    const file = join(server.server.ctx.config.adventuresDir, 'the-drowned-bell.json');
    const document = JSON.parse(bell) as { payload: { town: object } };
    const old = {
      ...document,
      payload: { ...document.payload, town: { ...document.payload.town, ...OLD_TOWN } },
    };
    const begin = async () => {
      const { id } = await wren.client.createTable({ kind: 'no_referee', adventure_id: BELL });
      await wren.client.rollParty(id, { seed: 41 });
      await wren.client.startGame(id, { adventure_id: BELL, seed: 7 });
      return id;
    };
    const town = async (id: string) => {
      const { view } = await wren.client.getGame(id);
      return [view.town_services, view.town_offered_services.length, view.town_features.length];
    };
    await writeFile(file, JSON.stringify(old));
    const before = await begin();
    expect(await town(before)).toEqual([OLD_TOWN.services, 0, 0]);
    await writeFile(file, bell);
    const after = await begin();
    expect(await town(after)).toEqual([[], 5, 1]);
    const { revision } = await wren.client.getGame(before);
    const rested = await wren.client.sendCommand(before, { command_type: 'rest', kind: 'turn' }, revision);
    expect(rested.accepted).toBe(true);
    expect(await town(before)).toEqual([OLD_TOWN.services, 0, 0]);
  });
});
