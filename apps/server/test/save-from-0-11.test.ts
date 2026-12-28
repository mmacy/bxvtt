import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createTable, createUser, importSave, startServer } from './helpers';

/**
 * A save that bxapi 0.11.0 (osrlib 2.21.0) wrote: one fighter, Brenna, on the built-in barrow, standing at the
 * dungeon's entrance. It predates the adventure text that osrlib 2.22.0 added.
 */
const FIXTURE = new URL('fixtures/barrow-0.11.save.json', import.meta.url);

/** The parts of the referee's adventure document that the test reads. */
interface AdventureText {
  referee_sections?: unknown;
  roster?: unknown;
  dungeons?: { description?: unknown; referee_notes?: unknown; levels?: { name?: unknown }[] }[];
}

describe('a save made on bxapi 0.11.0', () => {
  let server: TestServer;
  let referee: TestUser;
  let tableId: string;
  let saveId: string;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    tableId = (await createTable(referee, [])).id;
    saveId = await importSave(server, referee, tableId, await readFile(FIXTURE, 'utf8'));
  });

  afterAll(async () => {
    await fetch(`${BXAPI_URL}/v1/saves/${encodeURIComponent(saveId)}`, { method: 'DELETE' });
    await server.close();
  });

  it('restores with the text that osrlib 2.22.0 added left empty', async () => {
    const restored = await referee.client.restoreSave(tableId, saveId);
    expect(restored.view.mode).toBe('exploring');
    expect(restored.view.party.map((member) => member.name)).toEqual(['Brenna']);
    expect(restored.view.explored.length).toBeGreaterThan(0);
    for (const level of restored.view.explored) {
      expect(level).toMatchObject({ name: '', description: '' });
    }
    expect(restored.view.dungeons).toEqual([{ id: 'barrow', name: 'The Barrow', description: '' }]);

    const adventure = await referee.client.getAdventureDocument<AdventureText>(tableId);
    expect(adventure.referee_sections).toEqual([]);
    expect(adventure.roster).toEqual([]);
    expect(adventure.dungeons).toHaveLength(1);
    for (const dungeon of adventure.dungeons ?? []) {
      expect(dungeon).toMatchObject({ description: '', referee_notes: '' });
      for (const level of dungeon.levels ?? []) expect(level.name).toBe('');
    }
  });
});
