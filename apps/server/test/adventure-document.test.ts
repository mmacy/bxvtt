import { request as httpRequest } from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { AdventureInfo } from '@bxvtt/shared/protocol';
import type { BxapiRequestOptions } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createTable, createUser, startServer } from './helpers';

/** builtin-barrow's adventure document from bxapi, renamed. */
async function barrowDocument(name: string): Promise<{ payload: Record<string, unknown> }> {
  const response = await fetch(`${BXAPI_URL}/v1/adventures/builtin-barrow/document`);
  const document = (await response.json()) as { payload: Record<string, unknown> };
  return { ...document, payload: { ...document.payload, name } };
}

/**
 * builtin-barrow with text for the referee: two sections, two NPCs (one by the default kind), one faction, and notes
 * on two of its three rooms.
 */
async function countedDocument(name: string): Promise<{ kind: string; payload: Record<string, unknown> }> {
  const base = await barrowDocument(name);
  const dungeons = base.payload.dungeons as {
    levels: { areas: { id: string; referee_notes?: string }[] }[];
  }[];
  for (const area of dungeons.flatMap((dungeon) => dungeon.levels.flatMap((level) => level.areas))) {
    if (area.id !== 'shrine') area.referee_notes = `The ${area.id} hides a secret.`;
  }
  const document = {
    kind: 'adventure',
    ...base,
    // The version whose fields the payload uses.
    engine_version: '2.22.0',
    payload: {
      ...base.payload,
      dungeons,
      referee_sections: [
        { kind: 'background', title: 'Who lies here', text: 'A chieftain and his hounds.' },
        { text: 'Run the barrow slowly.' },
      ],
      roster: [
        { id: 'warden', name: 'The warden', referee_notes: 'Guards the door.' },
        { id: 'mourner', name: 'A mourner', kind: 'npc' },
        { id: 'cult', name: 'The barrow cult', kind: 'faction' },
      ],
    },
  };
  return document;
}

/** Reads bxapi's parsed adventure. */
async function parsedFromBxapi(adventureId: string): Promise<unknown> {
  const response = await fetch(`${BXAPI_URL}/v1/adventures/${encodeURIComponent(adventureId)}/parsed`);
  expect(response.status).toBe(200);
  return response.json();
}

/** A response read without decoding its body. */
interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** Sends a GET and returns the body as sent, compressed or not. `fetch` would decompress it. */
function rawGet(url: string, headers: Record<string, string>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }),
      );
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

/** Checks that a route answers brotli, gzip, and no coding with one document, `Vary`, and a weak ETag. */
async function expectCompressed(url: string, token: string, expected: unknown): Promise<void> {
  const auth = { Authorization: `Bearer ${token}` };
  const br = await rawGet(url, { ...auth, 'Accept-Encoding': 'gzip, deflate, br' });
  const gzip = await rawGet(url, { ...auth, 'Accept-Encoding': 'gzip' });
  const plain = await rawGet(url, auth);
  expect([br.status, gzip.status, plain.status]).toEqual([200, 200, 200]);
  expect(br.headers['content-encoding']).toBe('br');
  expect(gzip.headers['content-encoding']).toBe('gzip');
  expect(plain.headers['content-encoding']).toBeUndefined();
  expect(JSON.parse(brotliDecompressSync(br.body).toString('utf8'))).toEqual(expected);
  expect(JSON.parse(gunzipSync(gzip.body).toString('utf8'))).toEqual(expected);
  expect(JSON.parse(plain.body.toString('utf8'))).toEqual(expected);
  for (const response of [br, gzip, plain]) {
    expect(response.headers.vary).toContain('Accept-Encoding');
    expect(response.headers['cache-control']).toBe('private, no-cache');
    expect(response.headers['content-type']).toMatch(/^application\/json/);
  }
  const etag = String(br.headers.etag);
  expect(etag).toMatch(/^W\/"[0-9a-f]{32}"$/);
  expect([gzip.headers.etag, plain.headers.etag]).toEqual([etag, etag]);
  const again = await rawGet(url, { ...auth, 'Accept-Encoding': 'gzip', 'If-None-Match': etag });
  expect(again.status).toBe(304);
  expect(again.body.length).toBe(0);
  expect(again.headers.etag).toBe(etag);
  expect(again.headers.vary).toContain('Accept-Encoding');
  // A cache can send the strong form of the tag, or `*`.
  const strong = await rawGet(url, { ...auth, 'If-None-Match': etag.replace(/^W\//, '') });
  expect(strong.status).toBe(304);
  const any = await rawGet(url, { ...auth, 'If-None-Match': '*' });
  expect(any.status).toBe(304);
  const changed = await rawGet(url, { ...auth, 'If-None-Match': 'W/"0000"' });
  expect(changed.status).toBe(200);
}

/** The smallest adventure that bxapi accepts: a town and one dungeon of one room. */
const TINY = {
  kind: 'adventure',
  schema_version: 4,
  engine_version: '2.22.0',
  payload: {
    name: 'Tiny',
    town: { name: 'Ham' },
    dungeons: [
      {
        id: 'd',
        levels: [{ number: 1, width: 2, height: 1, areas: [{ id: 'a', cells: [[0, 0]] }], entrance: [0, 0] }],
      },
    ],
  },
};

describe('the adventure document before a game', () => {
  let server: TestServer;
  let referee: TestUser;
  let player: TestUser;
  let outsider: TestUser;
  let tableId: string;
  let otherTableId: string;
  let counted: { kind: string; payload: Record<string, unknown> };
  let plainSample: { payload: Record<string, unknown> };

  beforeAll(async () => {
    counted = await countedDocument('The Counted Barrow');
    plainSample = await barrowDocument('The Plain Crypt');
    server = await startServer(
      {},
      {
        'counted.json': JSON.stringify(await countedDocument('The Counted Sample')),
        'plain.json': JSON.stringify(plainSample),
        'tiny.json': JSON.stringify(TINY),
      },
    );
    referee = await createUser(server, 'Ref');
    player = await createUser(server, 'Pat');
    outsider = await createUser(server, 'Olive');
    tableId = (await createTable(referee, [player])).id;
    otherTableId = (await createTable(outsider, [], 'Elsewhere')).id;
  });

  afterAll(async () => {
    await server.close();
  });

  it('reads a built-in adventure from bxapi, parsed', async () => {
    const document = await referee.client.getAdventureBook(tableId, 'builtin-barrow');
    expect(document).toEqual(await parsedFromBxapi('builtin-barrow'));
    expect(document.referee_sections).toEqual([]);
    expect(document).not.toHaveProperty('payload');
  });

  it("reads a sample that no table has played from its file, without the envelope, then bxapi's parsed copy once a table plays it", async () => {
    const unplayed = await referee.client.getAdventureBook(tableId, 'sample:plain');
    expect(unplayed).toEqual(plainSample.payload);
    // The file leaves out the fields with defaults, as a sample written before bxapi 0.12.0 does.
    expect(unplayed).not.toHaveProperty('referee_sections');
    expect(unplayed).not.toHaveProperty('kind');

    const character = await createCharacter(player, 'Sampler');
    await player.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:plain' });
    await referee.client.endGame(tableId);
    const [stored] = server.server.ctx.db.all(
      "SELECT adventure_id FROM samples WHERE file_name = 'plain.json'",
    );
    const bxapiId = String(stored?.adventure_id);
    const played = await referee.client.getAdventureBook(tableId, 'sample:plain');
    expect(played).toEqual(await parsedFromBxapi(bxapiId));
    expect(played.referee_sections).toEqual([]);
  });

  it('reads an uploaded adventure from bxapi, parsed, and only at the table it was uploaded to', async () => {
    const listing = await referee.client.uploadAdventure(tableId, counted);
    const document = await referee.client.getAdventureBook(tableId, listing.id);
    expect(document).toEqual(await parsedFromBxapi(listing.id));
    expect(document.roster?.map((entry) => entry.kind)).toEqual(['npc', 'npc', 'faction']);
    // Another table's referee, through either table's URL, and a non-member get 404.
    await expect(outsider.client.getAdventureBook(otherTableId, listing.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    await expect(outsider.client.getAdventureBook(tableId, listing.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    const theirs = await outsider.client.uploadAdventure(otherTableId, counted);
    await expect(referee.client.getAdventureBook(tableId, theirs.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    await outsider.client.deleteAdventure(otherTableId, theirs.id);
    // A deleted upload is gone.
    await referee.client.deleteAdventure(tableId, listing.id);
    await expect(referee.client.getAdventureBook(tableId, listing.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
  });

  it('answers 404, not a game service error, for an upload that bxapi no longer has', async () => {
    server.server.ctx.db.run(
      `INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at, source, unread, stocking_json)
       VALUES ('adv_lost_by_bxapi', ?, ?, ?, ?, 'uploaded', 0, NULL)`,
      tableId,
      JSON.stringify({ name: 'Lost', dungeons: [] }),
      referee.id,
      new Date().toISOString(),
    );
    await expect(referee.client.getAdventureBook(tableId, 'adv_lost_by_bxapi')).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    const listed = (await referee.client.listAdventures(tableId)).items.find(
      (item) => item.id === 'adv_lost_by_bxapi',
    );
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty('referee_text');
    server.server.ctx.db.run("DELETE FROM adventures WHERE id = 'adv_lost_by_bxapi'");
  });

  it('refuses a caller who is signed out', async () => {
    const response = await fetch(`${server.url}/api/tables/${tableId}/adventures/builtin-barrow/document`);
    expect(response.status).toBe(401);
    expect(((await response.json()) as { code: string }).code).toBe('unauthorized');
  });

  it('refuses a player and a non-member, as the document route of a game does', async () => {
    for (const id of ['builtin-barrow', 'sample:counted']) {
      await expect(player.client.getAdventureBook(tableId, id)).rejects.toSatisfy((error) =>
        isProblem(error, 'referee_required'),
      );
      await expect(outsider.client.getAdventureBook(tableId, id)).rejects.toSatisfy((error) =>
        isProblem(error, 'not_found'),
      );
    }
    await expect(referee.client.getAdventureBook(tableId, 'sample:missing')).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
  });

  it('refuses a rolled dungeon, unread or read, so its stocking stays behind the confirmation', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { town: 'Hollowmere', unread: true });
    await expect(referee.client.getAdventureBook(tableId, rolled.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    const listing = (await referee.client.listAdventures(tableId)).items.find(
      (item) => item.id === rolled.id,
    );
    expect(listing?.unread).toBe(true);
    expect(listing).not.toHaveProperty('referee_text');
    await referee.client.readStocking(tableId, rolled.id);
    await expect(referee.client.getAdventureBook(tableId, rolled.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    await referee.client.deleteAdventure(tableId, rolled.id);
  });

  it('answers compressed, with Vary and a weak ETag, and 304 on a match', async () => {
    const url = `${server.url}/api/tables/${tableId}/adventures/builtin-barrow/document`;
    await expectCompressed(url, referee.token, await parsedFromBxapi('builtin-barrow'));
    const sampleUrl = `${server.url}/api/tables/${tableId}/adventures/sample%3Acounted/document`;
    await expectCompressed(
      sampleUrl,
      referee.token,
      (await referee.client.getAdventureBook(tableId, 'sample:counted')) as unknown,
    );
  });

  it('sends a document under 1 KB uncompressed', async () => {
    const url = `${server.url}/api/tables/${tableId}/adventures/sample%3Atiny/document`;
    const response = await rawGet(url, {
      Authorization: `Bearer ${referee.token}`,
      'Accept-Encoding': 'gzip, br',
    });
    expect(response.status).toBe(200);
    expect(response.body.length).toBeLessThan(1024);
    expect(response.headers['content-encoding']).toBeUndefined();
    expect(response.headers.vary).toContain('Accept-Encoding');
    expect(JSON.parse(response.body.toString('utf8'))).toEqual(TINY.payload);
  });

  it("answers the game's document route compressed, with Vary and a weak ETag, and 304 on a match", async () => {
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow' });
    const document = await referee.client.getAdventureDocument(tableId);
    await expectCompressed(`${server.url}/api/tables/${tableId}/game/adventure`, referee.token, document);
    await referee.client.endGame(tableId);
  });

  it("counts each adventure's referee text in the referee's listing, and never in a player's", async () => {
    const before = await player.client.listAdventures(tableId);
    expect(before.items).toEqual([]);
    expect(JSON.stringify(before)).not.toContain('referee_text');
    const upload = await referee.client.uploadAdventure(tableId, counted);
    const counts = { sections: 2, npcs: 2, factions: 1, rooms: 3, rooms_with_notes: 2 };
    expect(upload.referee_text).toEqual(counts);
    const list = await referee.client.listAdventures(tableId);
    const byId = new Map(list.items.map((item) => [item.id, item.referee_text]));
    expect(byId.get(upload.id)).toEqual(counts);
    expect(byId.get('sample:counted')).toEqual(counts);
    const none = { sections: 0, npcs: 0, factions: 0, rooms: 3, rooms_with_notes: 0 };
    expect(byId.get('builtin-barrow')).toEqual(none);
    expect(byId.get('sample:plain')).toEqual(none);

    await referee.client.startGame(tableId, { adventure_id: upload.id });
    const forPlayer = await player.client.listAdventures(tableId);
    expect(forPlayer.items.map((item) => item.id)).toEqual([upload.id]);
    expect(JSON.stringify(forPlayer)).not.toContain('referee_text');
    expect(JSON.stringify(forPlayer)).not.toContain('rooms_with_notes');
    await referee.client.endGame(tableId);
    await referee.client.deleteAdventure(tableId, upload.id);
  });
});

describe('the adventure counts when bxapi is slow, fails, or changes', () => {
  let server: TestServer;
  let referee: TestUser;
  let tableId: string;
  let counted: { kind: string; payload: Record<string, unknown> };
  let barrowParsed: Record<string, unknown>;
  /** How the stubbed bxapi answers `/parsed` for an upload. */
  let uploads: 'pass' | 'fail' | 'slow' = 'pass';
  /** Releases the slow `/parsed` answers. */
  let release: () => void = () => undefined;
  let released = Promise.resolve();
  /** What the stubbed bxapi answers for builtin-barrow's `/parsed`, or `null` for bxapi's answer. */
  let barrowOverride: Record<string, unknown> | null = null;
  /** The number of extra built-ins that the stubbed bxapi lists after builtin-barrow. */
  const EXTRA_BUILTINS = 230;

  beforeAll(async () => {
    counted = await countedDocument('The Stubbed Barrow');
    barrowParsed = (await parsedFromBxapi('builtin-barrow')) as Record<string, unknown>;
    // bxapi validated this file, as far as the server knows, but it has no payload.
    server = await startServer({}, { 'hollow.json': JSON.stringify({ kind: 'adventure' }) });
    const { bxapi } = server.server.ctx;
    const get = bxapi.get.bind(bxapi);
    const post = bxapi.post.bind(bxapi);
    vi.spyOn(bxapi, 'post').mockImplementation(
      async <T>(path: string, body: unknown, options?: BxapiRequestOptions): Promise<T> => {
        if (path === '/v1/adventures/validate' && JSON.stringify(body) === '{"kind":"adventure"}') {
          return {
            valid: true,
            adventure: {
              ...((await get<AdventureInfo>('/v1/adventures/builtin-barrow')) as object),
              id: null,
            },
          } as T;
        }
        return post<T>(path, body, options);
      },
    );
    vi.spyOn(bxapi, 'get').mockImplementation(
      async <T>(path: string, query?: BxapiRequestOptions['query']): Promise<T> => {
        if (path === '/v1/adventures') {
          // bxapi lists built-ins first. This one has more than one page of them.
          const real = await get<{ items: AdventureInfo[] }>('/v1/adventures', { limit: 200 });
          const [barrow] = real.items;
          const extras = Array.from({ length: EXTRA_BUILTINS }, (_, i) => ({
            ...barrow,
            id: `builtin-extra-${String(i).padStart(3, '0')}`,
          }));
          const all = [barrow, ...extras, ...real.items.slice(1)];
          const offset = Number(query?.offset ?? 0);
          const limit = Number(query?.limit ?? 50);
          return { items: all.slice(offset, offset + limit), total: all.length, limit, offset } as T;
        }
        if (/^\/v1\/adventures\/builtin-extra-\d+\/parsed$/.test(path)) return barrowParsed as T;
        if (path === '/v1/adventures/builtin-barrow/parsed' && barrowOverride !== null) {
          return barrowOverride as T;
        }
        if (/^\/v1\/adventures\/adv_[^/]+\/parsed$/.test(path)) {
          if (uploads === 'fail') throw new Error('bxapi is down');
          if (uploads === 'slow') await released;
        }
        return get<T>(path, query);
      },
    );
    referee = await createUser(server, 'Ref');
    tableId = (await createTable(referee, [])).id;
  });

  afterAll(async () => {
    release();
    vi.restoreAllMocks();
    await server.close();
  });

  it('lists every built-in when bxapi has more than one page of them', async () => {
    const list = await referee.client.listAdventures(tableId);
    const builtins = list.items.filter((item) => item.source === 'builtin');
    expect(builtins).toHaveLength(EXTRA_BUILTINS + 1);
    expect(builtins.at(-1)?.id).toBe(`builtin-extra-${EXTRA_BUILTINS - 1}`);
  });

  it("answers the server's own error for a sample file that has no payload", async () => {
    const response = await fetch(`${server.url}/api/tables/${tableId}/adventures/sample%3Ahollow/document`, {
      headers: { Authorization: `Bearer ${referee.token}` },
    });
    expect(response.status).toBe(500);
    expect(((await response.json()) as { code: string }).code).toBe('internal_error');
    const listed = (await referee.client.listAdventures(tableId)).items.find(
      (item) => item.id === 'sample:hollow',
    );
    expect(listed).toBeDefined();
    expect(listed).not.toHaveProperty('referee_text');
  });

  it('counts an upload from its document, and lists without counts when bxapi fails, logging it once', async () => {
    const counts = { sections: 2, npcs: 2, factions: 1, rooms: 3, rooms_with_notes: 2 };
    const catalog = server.server.ctx.adventures;
    const warn = vi.spyOn(server.server.ctx.log, 'warn');
    uploads = 'fail';
    const upload = await referee.client.uploadAdventure(tableId, counted);
    expect(upload.source).toBe('uploaded');
    expect(upload.referee_text).toEqual(counts);
    // A server that restarts has no counts, and reads them from bxapi's parsed copy.
    catalog['counts'].delete(upload.id);
    catalog['documents'].delete(upload.id);
    for (let i = 0; i < 2; i += 1) {
      const listed = (await referee.client.listAdventures(tableId)).items.find(
        (item) => item.id === upload.id,
      );
      expect(listed).not.toHaveProperty('referee_text');
    }
    const logged = warn.mock.calls.filter((call) => call[1] === "couldn't count an adventure's referee text");
    expect(logged).toHaveLength(1);
    warn.mockRestore();
    uploads = 'pass';
    await referee.client.deleteAdventure(tableId, upload.id);
  });

  it('stops waiting for a slow count, and fills it in for the next listing', async () => {
    const counts = { sections: 2, npcs: 2, factions: 1, rooms: 3, rooms_with_notes: 2 };
    const catalog = server.server.ctx.adventures;
    uploads = 'slow';
    released = new Promise((resolve) => {
      release = resolve;
    });
    const upload = await referee.client.uploadAdventure(tableId, counted);
    expect(upload.referee_text).toEqual(counts);
    catalog['counts'].delete(upload.id);
    catalog['documents'].delete(upload.id);
    const started = Date.now();
    const slow = (await referee.client.listAdventures(tableId)).items.find((item) => item.id === upload.id);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(slow).not.toHaveProperty('referee_text');
    release();
    uploads = 'pass';
    await expect
      .poll(
        async () =>
          (await referee.client.listAdventures(tableId)).items.find((item) => item.id === upload.id)
            ?.referee_text,
      )
      .toEqual(counts);
    // Deleting the table forgets its uploads' documents and counts.
    expect(catalog['counts'].has(upload.id)).toBe(true);
    const other = await createTable(referee, [], 'Short-lived');
    const theirs = await referee.client.uploadAdventure(other.id, counted);
    expect(theirs.referee_text).toEqual(counts);
    await referee.client.deleteTable(other.id);
    expect(catalog['counts'].has(theirs.id)).toBe(false);
    expect(catalog['documents'].has(theirs.id)).toBe(false);
    await referee.client.deleteAdventure(tableId, upload.id);
  });

  it("refreshes a built-in's counts when its document refreshes", async () => {
    const barrow = async () =>
      (await referee.client.listAdventures(tableId)).items.find((item) => item.id === 'builtin-barrow')
        ?.referee_text;
    expect((await barrow())?.sections).toBe(0);
    barrowOverride = {
      ...barrowParsed,
      referee_sections: [{ kind: 'other', title: '', text: 'A section added by an update.' }],
    };
    // The cached counts stand until the document would be read again.
    expect((await barrow())?.sections).toBe(0);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
    expect((await barrow())?.sections).toBe(1);
    const document = await referee.client.getAdventureBook(tableId, 'builtin-barrow');
    expect(document.referee_sections).toHaveLength(1);
    clock.mockRestore();
    barrowOverride = null;
  });
});
