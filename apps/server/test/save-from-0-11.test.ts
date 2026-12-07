import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SaveInfo } from '@bxvtt/shared/bxapi';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createTable, createUser, startServer } from './helpers';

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
    // bxvtt has no route that imports a save (mmacy/bxvtt#122), so the test gives it to bxapi and then records it
    // for the table as the server records a save it makes.
    const response = await fetch(`${BXAPI_URL}/v1/saves/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await readFile(FIXTURE, 'utf8'),
    });
    expect(response.status).toBe(201);
    const info = (await response.json()) as SaveInfo;
    saveId = info.id;
    server.server.ctx.db.run(
      `INSERT INTO saves (id, table_id, session_id, label, autosave, mode, clock_json, adventure_name, created_by,
       created_at, seq) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 1)`,
      info.id,
      tableId,
      'ses_made_on_0_11',
      'At the barrow',
      info.mode,
      JSON.stringify(info.clock),
      info.adventure_name,
      referee.id,
      info.created_at,
    );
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
