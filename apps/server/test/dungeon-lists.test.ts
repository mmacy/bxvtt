/**
 * Every way a player gets the name of a dungeon. In a game, the list of dungeons comes from the game's own copy of the
 * adventure, whatever happened to the table's, and bxapi leaves out each dungeon that the party has to find.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import { BxapiUnreachable } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createGame,
  createTable,
  createUser,
  importSave,
  received,
  startServer,
  hearing,
} from './helpers';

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
    const clientOf = (at: TestServer, { token }: TestUser) =>
      hearing(at, new BxvttClient({ baseUrl: at.url, token }));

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

describe("the dungeon list of a table's game", () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let marsh: string;

  beforeAll(async () => {
    marsh = await marshText();
    server = await startServer({}, { 'marsh.json': marsh });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  /** The marsh with no map, so the party walks to every dungeon from town, with other fields of its own. */
  const withoutMap = (more: Record<string, unknown> = {}): string => {
    const document = JSON.parse(marsh) as { payload: Record<string, unknown> };
    delete document.payload.setting;
    delete document.payload.placement;
    // Its one trigger fires on a hex.
    delete document.payload.triggers;
    Object.assign(document.payload, more);
    return JSON.stringify(document);
  };
  /** Another adventure, with one dungeon. */
  const otherAdventure = (): string => {
    const { payload } = JSON.parse(marsh) as { payload: { dungeons: Record<string, unknown>[] } };
    return withoutMap({
      name: 'The High Tower',
      dungeons: [{ ...payload.dungeons[0], id: 'keep', name: 'The High Tower' }],
    });
  };
  const upload = async (tableId: string, document: string) =>
    (await referee.client.uploadAdventure(tableId, AdventureDocument.parse(JSON.parse(document)))).id;

  /** A table that has played an uploaded adventure, with a save in town. The game is over. */
  const playedTable = async (document: string) => {
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const id = await upload(tableId, document);
    await referee.client.startGame(tableId, { adventure_id: id, seed: 11 });
    const save = (await referee.client.createSave(tableId)).id;
    await referee.client.endGame(tableId);
    return { tableId, id, save };
  };
  /** Plays another adventure at the table and ends it. */
  const playAnother = async (tableId: string) => {
    await referee.client.startGame(tableId, { adventure_id: await upload(tableId, otherAdventure()) });
    await referee.client.endGame(tableId);
  };
  const setOutForTheHall = async (tableId: string) => {
    await alice.client.getGame(tableId);
    const entered = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'hall',
    });
    expect(entered.rejections).toEqual([]);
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
    ['bxapi lost its adventure', loseInBxapi],
    ['a referee deleted its adventure', removeFromTable],
  ])('says where a restored party can go after %s', async (_name, lose) => {
    const { tableId, id, save } = await playedTable(withoutMap());
    await lose(tableId, id);
    expect((await referee.client.restoreSave(tableId, save)).adventure_id).toBe(id);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(ALL);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(ALL);
    await setOutForTheHall(tableId);
  });

  it('fails while bxapi is away, and not with an empty list, and answers once bxapi is back', async () => {
    const { tableId, id, save } = await playedTable(withoutMap());
    await referee.client.restoreSave(tableId, save);
    const away = vi
      .spyOn(server.server.ctx.bxapi, 'request')
      .mockRejectedValue(new BxapiUnreachable('No answer.', false));
    try {
      await expect(alice.client.listAdventures(tableId)).rejects.toMatchObject({
        problem: { code: 'bxapi_unavailable' },
      });
    } finally {
      away.mockRestore();
    }
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(ALL);
  });

  it('names only the dungeons on the chart when the adventure with the map is gone', async () => {
    const { tableId, id, save } = await playedTable(marsh);
    await loseInBxapi(tableId, id);
    await referee.client.restoreSave(tableId, save);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(CHARTED);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(CHARTED);
  });

  it('refuses a guess at a dungeon that the party has to find as one that no adventure has', async () => {
    const { tableId, save } = await playedTable(marsh);
    await referee.client.restoreSave(tableId, save);
    await alice.client.getGame(tableId);
    const guess = async (dungeon_id: string) => {
      const command = { command_type: 'enter_dungeon', dungeon_id } as const;
      const { rejections } = await alice.client.sendCommand(tableId, command);
      expect(rejections).not.toEqual([]);
      return JSON.stringify(rejections).replaceAll(dungeon_id, '');
    };
    const inTown = await guess('nowhere');
    expect(await guess('vault')).toBe(inTown);
    await alice.client.sendCommand(tableId, { command_type: 'set_out' });
    const onTheRoad = await guess('nowhere');
    expect(await guess('vault')).toBe(onTheRoad);
  });

  it('never takes the dungeons of another adventure with the same title', async () => {
    const { tableId, id, save } = await playedTable(marsh);
    await removeFromTable(tableId, id);
    const replacement = await upload(tableId, withoutMap());
    await referee.client.restoreSave(tableId, save);
    const { items } = await alice.client.listAdventures(tableId);
    expect(items.map((item) => item.id)).toEqual([id]);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(CHARTED);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(CHARTED);
    // The referee still has the other one, to start a game with.
    expect(await dungeonNames(referee.client, tableId, replacement)).toEqual(ALL);
  });

  it('keeps to the game when the file of a sample changes under it', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    const file = join(server.config.adventuresDir, 'marsh.json');
    await writeFile(file, withoutMap());
    try {
      expect(await dungeonNames(alice.client, tableId, 'sample:marsh')).toEqual(CHARTED);
      expect(await dungeonNames(referee.client, tableId, 'sample:marsh')).toEqual(CHARTED);
    } finally {
      await writeFile(file, marsh);
    }
  });

  it.each([
    ['still at the table', async () => {}],
    ['gone', removeFromTable],
  ])('is the restored game’s after the table played another, with its adventure %s', async (_name, lose) => {
    const { tableId, id, save } = await playedTable(withoutMap());
    await playAnother(tableId);
    await lose(tableId, id);
    expect(await referee.client.restoreSave(tableId, save)).toMatchObject({
      adventure_id: id,
      adventure_name: 'Across the Marsh',
    });
    expect((await alice.client.listAdventures(tableId)).items.map((item) => item.info.name)).toEqual([
      'Across the Marsh',
    ]);
    expect(await dungeonNames(alice.client, tableId, id)).toEqual(ALL);
    expect(await dungeonNames(referee.client, tableId, id)).toEqual(ALL);
    await setOutForTheHall(tableId);
    const labels = (await alice.client.listSaves(tableId)).items.map(({ label }) => label);
    expect(labels).toContain('Autosave: Entered the Long Hall');
  });

  it("is the restored game's when an older save doesn't say which adventure it started on", async () => {
    const { tableId, id, save } = await playedTable(withoutMap());
    server.server.ctx.db.run('UPDATE saves SET started_on = NULL WHERE id = ?', save);
    // The game the table played last is the one that was saved.
    expect((await referee.client.restoreSave(tableId, save)).adventure_id).toBe(id);
    await referee.client.endGame(tableId);
    await playAnother(tableId);
    expect((await referee.client.restoreSave(tableId, save)).adventure_id).toBeNull();
    expect(await dungeonNames(alice.client, tableId, '')).toEqual(ALL);
    expect(await dungeonNames(referee.client, tableId, '')).toEqual(ALL);
    await setOutForTheHall(tableId);
  });

  it("is the imported game's when a save comes from another server", async () => {
    const { tableId } = await playedTable(marsh);
    const document = await readFile(new URL('./fixtures/barrow-0.11.save.json', import.meta.url), 'utf8');
    const { adventure_id } = await referee.client.restoreSave(
      tableId,
      await importSave(server, referee, tableId, document),
    );
    expect(adventure_id).toBeNull();
    expect((await alice.client.listAdventures(tableId)).items).toHaveLength(1);
    expect(await dungeonNames(alice.client, tableId, '')).toEqual(['The Barrow']);
  });

  describe('in an older save with an ID that bxapi now reserves for another adventure', () => {
    /** Imports a save, restores it after another game, and returns the table. */
    const restoreImported = async (document: string) => {
      const { tableId } = await playedTable(otherAdventure());
      await referee.client.restoreSave(tableId, await importSave(server, referee, tableId, document));
      return tableId;
    };

    it('says where the party can go', async () => {
      const old = await readFile(new URL('./fixtures/barrow-0.11.save.json', import.meta.url), 'utf8');
      const document = old.replaceAll('"shrine"', '"@mines/shrine"');
      expect(document).not.toBe(old);
      const tableId = await restoreImported(document);
      const { revision } = await referee.client.getGame(tableId);
      await referee.client.sendCommand(
        tableId,
        { command_type: 'place_party', location: { kind: 'town' }, ends_expedition: true },
        revision,
      );
      const save = await referee.client.createSave(tableId);
      await referee.client.endGame(tableId);
      await playAnother(tableId);
      await referee.client.restoreSave(tableId, save.id);
      expect(await dungeonNames(alice.client, tableId, '')).toEqual(['The Barrow']);
      expect(await dungeonNames(referee.client, tableId, '')).toEqual(['The Barrow']);
      const command = { command_type: 'enter_dungeon', dungeon_id: 'barrow' } as const;
      expect((await referee.client.sendCommand(tableId, command)).rejections).toEqual([]);
    });

    it('still names only the dungeons on the chart when the adventure has a map', async () => {
      const { save } = await playedTable(marsh);
      const saved = await fetch(`${BXAPI_URL}/v1/saves/${save}/document`);
      const document = (await saved.text()).replaceAll('"vault"', '"@mines/vault"');
      expect(document).toContain('"@mines/vault"');
      const tableId = await restoreImported(document);
      expect(await dungeonNames(alice.client, tableId, '')).toEqual(CHARTED);
      expect(await dungeonNames(referee.client, tableId, '')).toEqual(CHARTED);
    });
  });

  it("names only the dungeons on the chart in a game with no referee, of the person's own adventure", async () => {
    const { adventure } = await alice.client.addPlayableAdventure(JSON.parse(marsh));
    const { id: tableId } = await createGame(alice, adventure.id);
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await alice.client.startGame(tableId, { adventure_id: adventure.id });
    await alice.client.removePlayableAdventure(adventure.id);
    expect(await dungeonNames(alice.client, tableId, adventure.id)).toEqual(CHARTED);
  });

  it('names no dungeon that the party has to find in anything else a player receives', async () => {
    const bob = await createUser(server, 'Bob');
    const tableId = (await createTable(referee, [bob])).id;
    const wren = await createCharacter(bob, 'Wren', 'fighter', 11, tableId);
    await bob.client.addToRoster(tableId, wren.id);
    const socket = await connect(server, bob, tableId);
    await referee.client.startGame(tableId, { adventure_id: await upload(tableId, marsh), seed: 11 });
    // The referee plans a level that the party hasn't found.
    const vault = { dungeon_id: 'vault', level_number: 1 };
    const pin = { ...vault, kind: 'pin', x: 0, y: 0, text: 'Here', visibility: 'everyone' } as const;
    const { id: pinId } = await referee.client.createAnnotation(tableId, pin);
    await referee.client.deleteAnnotation(tableId, pinId);
    await referee.client.clearAnnotations(tableId, vault);
    const refereeSocket = await connect(server, referee, tableId);
    refereeSocket.connection.sendPing({ ...vault, x: 0.5, y: 0.5 });
    await received(refereeSocket, 'ping');
    refereeSocket.close();
    await bob.client.sendCommand(tableId, { command_type: 'set_out' });
    await bob.client.sendCommand(tableId, { command_type: 'travel', direction: 'north', forced: false });
    await referee.client.createSave(tableId);
    await bob.client.getGame(tableId);
    await bob.client.getTable(tableId);
    await bob.client.listTables();
    await bob.client.listSaves(tableId);
    await bob.client.getFeed(tableId, { limit: 100 });
    await bob.client.listAdventures(tableId);
    await bob.client.listPlayableAdventures();
    const headers = { Authorization: `Bearer ${bob.token}` };
    const events = await fetch(`${server.url}/api/tables/${tableId}/game/events`, { headers });
    expect(events.status).toBe(200);
    await received(socket, 'feed', ({ entry }) => entry.kind === 'game' && entry.command_type === 'travel');
    const again = await connect(server, bob, tableId);
    await received(again, 'snapshot');
    const texts = [
      ...bob.received,
      await events.text(),
      ...[...socket.messages, ...again.messages].map((message) => JSON.stringify(message)),
    ];
    expect(texts.filter((text) => /Sunken Vault|Crypt of Names|"vault"|"crypt"/.test(text))).toEqual([]);
    socket.close();
    again.close();
  });
});
