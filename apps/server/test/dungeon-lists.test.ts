/**
 * The dungeons that the party can set out for, after bxapi is upgraded and after bxapi loses the adventure. The
 * players' list never names a dungeon that they have to find.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createTable, createUser, startServer } from './helpers';

const ALL = ['The Long Hall', 'The Sunken Vault', 'The Crypt of Names'];
const CHARTED = ['The Long Hall'];

const marshText = () => readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8');

/** The names of the dungeons in a member's listing of an adventure. */
async function dungeonNames(client: BxvttClient, tableId: string, adventureId: string): Promise<string[]> {
  const { items } = await client.listAdventures(tableId);
  const listing = items.find(({ id }) => id === adventureId);
  return listing?.info.dungeons.map(({ name }) => name) ?? [];
}

/**
 * A bxapi that answers as 0.25.1 while `old` is set: it says that it's older, and its info about an adventure names every
 * dungeon.
 */
class UpgradedBxapi {
  old = false;
  url = '';
  private readonly server: Server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const answer = await fetch(BXAPI_URL + (request.url ?? ''), {
        method: request.method,
        headers: { 'Content-Type': 'application/json' },
        body: chunks.length === 0 ? undefined : Buffer.concat(chunks),
      });
      let text = await answer.text();
      if (this.old && answer.ok && text !== '') text = JSON.stringify(this.asOlder(JSON.parse(text)));
      response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(text);
    })().catch(() => response.destroy());
  });

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private asOlder(body: Record<string, unknown>): Record<string, unknown> {
    if ('engine_version' in body && 'api_version' in body)
      return { ...body, engine_version: '2.38.0', api_version: '0.25.1' };
    if (body.name === 'Across the Marsh' && Array.isArray(body.dungeons))
      return { ...body, dungeons: ALL.map((name) => ({ id: name, name })) };
    return body;
  }
}

describe('a server that starts before bxapi is upgraded', () => {
  const bxapi = new UpgradedBxapi();
  let dataDir: string;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-test-'));
    await bxapi.start();
  });

  afterAll(async () => {
    await bxapi.stop();
    await rm(dataDir, { recursive: true, force: true });
  });

  it('reads each list again once bxapi is new enough, and names no dungeon that the party has to find', async () => {
    const marsh = await marshText();
    const start = () => startServer({ dataDir, bxapiUrl: bxapi.url }, { 'marsh.json': marsh });
    const clientOf = ({ url }: TestServer, { token }: TestUser) => new BxvttClient({ baseUrl: url, token });

    const before = await start();
    const referee = await createUser(before, 'Rhea');
    const alice = await createUser(before, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    // The row as bxvtt stored it with bxapi 0.25.1.
    before.server.ctx.db.run(
      `UPDATE samples SET info_json = json_set(json_remove(info_json, '$.info_version'), '$.dungeons', json(?))`,
      JSON.stringify(ALL.map((name) => ({ id: name, name }))),
    );
    await before.close({ keepInBxapi: true });

    bxapi.old = true;
    const early = await start();
    await early.server.ctx.janitor.sweep();
    const uploaded = await clientOf(early, referee).uploadAdventure(
      tableId,
      AdventureDocument.parse(JSON.parse(marsh)),
    );
    expect(uploaded.info.dungeons).toEqual([]);
    expect(await dungeonNames(clientOf(early, alice), tableId, 'sample:marsh')).toEqual([]);
    await early.close({ keepInBxapi: true });

    bxapi.old = false;
    const after = await start();
    await after.server.ctx.janitor.sweep();
    expect(await dungeonNames(clientOf(after, alice), tableId, 'sample:marsh')).toEqual(CHARTED);
    expect(await dungeonNames(clientOf(after, referee), tableId, uploaded.id)).toEqual(CHARTED);
    await after.close();
  });
});

describe('a restored game whose adventure is gone', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  /** Plays an uploaded adventure, saves in town, loses the adventure, and restores the save. */
  const restoreWithout = async (document: string, lose: (tableId: string, id: string) => Promise<void>) => {
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const { id } = await referee.client.uploadAdventure(
      tableId,
      AdventureDocument.parse(JSON.parse(document)),
    );
    await referee.client.startGame(tableId, { adventure_id: id, seed: 11 });
    const save = await referee.client.createSave(tableId);
    await referee.client.endGame(tableId);
    await lose(tableId, id);
    const game = await referee.client.restoreSave(tableId, save.id);
    expect(game.adventure_id).toBe(id);
    return { tableId, id };
  };

  const loseInBxapi = async (_tableId: string, id: string) => {
    // The copy of the info comes from an older bxapi, and bxapi can't give it again.
    server.server.ctx.db.run(
      "UPDATE adventures SET info_json = json_remove(info_json, '$.info_version') WHERE id = ?",
      id,
    );
    const response = await fetch(`${BXAPI_URL}/v1/adventures/${id}`, { method: 'DELETE' });
    expect(response.status).toBe(204);
  };
  const removeFromTable = async (tableId: string, id: string) => {
    await referee.client.deleteAdventure(tableId, id);
  };

  it.each([
    ['bxapi lost it', loseInBxapi],
    ['a referee deleted it', removeFromTable],
  ])('still says where the party can go, after %s', async (_name, lose) => {
    const document = JSON.parse(await marshText()) as { payload: Record<string, unknown> };
    delete document.payload.setting;
    delete document.payload.placement;
    const { tableId, id } = await restoreWithout(JSON.stringify(document), lose);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(ALL);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(ALL);
    const entered = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'hall',
    });
    expect(entered.rejections).toEqual([]);
  });

  it('names only the dungeons on the chart of an adventure with a map', async () => {
    const { tableId, id } = await restoreWithout(await marshText(), loseInBxapi);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(CHARTED);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(CHARTED);
  });
});
