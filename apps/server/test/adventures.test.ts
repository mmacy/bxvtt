import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { WanderingEncounterResponse, WildernessRules } from '@bxvtt/shared/bxapi';
import { isProblem } from '@bxvtt/shared/client';
import { LIMITS } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createTable, createUser, recordBxapi, startServer } from './helpers';

/** builtin-barrow's adventure document, renamed so a test can tell it from the built-in copy. */
async function sampleDocument(name: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${BXAPI_URL}/v1/adventures/builtin-barrow/document`);
  const document = (await response.json()) as { payload: Record<string, unknown> };
  return { ...document, payload: { ...document.payload, name } };
}

describe('adventures, rules, and generators', () => {
  let server: TestServer;
  let referee: TestUser;
  let player: TestUser;
  let tableId: string;
  let upload: Record<string, unknown>;

  beforeAll(async () => {
    const sample = await sampleDocument('The Sample Crypt');
    upload = await sampleDocument('An Uploaded Crypt');
    server = await startServer(
      {},
      { 'crypt.json': JSON.stringify(sample), 'broken.json': '{"kind": "adventure"' },
    );
    referee = await createUser(server, 'Ref');
    player = await createUser(server, 'Pat');
    tableId = (await createTable(referee, [player])).id;
  });

  afterAll(async () => {
    await server.close();
  });

  it('lists built-in adventures and valid samples, and skips an invalid sample', async () => {
    const list = await referee.client.listAdventures(tableId);
    expect(list.items.map((item) => [item.id, item.source])).toEqual([
      ['builtin-barrow', 'builtin'],
      ['sample:crypt', 'sample'],
    ]);
    expect(list.items[1]?.info.name).toBe('The Sample Crypt');
    expect(JSON.stringify(list)).not.toContain('"monsters"');
  });

  it('uploads a sample to bxapi on first use and remembers it', async () => {
    const character = await createCharacter(player, 'Sampler');
    await player.client.addToRoster(tableId, character.id);
    const game = await referee.client.startGame(tableId, { adventure_id: 'sample:crypt' });
    expect(game.adventure_name).toBe('The Sample Crypt');
    expect(game.adventure_id).toBe('sample:crypt');
    await referee.client.endGame(tableId);
    expect((await referee.client.getTable(tableId)).phase).toBe('lobby');
    const again = await referee.client.startGame(tableId, { adventure_id: 'sample:crypt' });
    expect(again.session_id).not.toBe(game.session_id);
    const rows = server.server.ctx.db.all('SELECT * FROM samples');
    expect(rows).toHaveLength(1);
    await referee.client.endGame(tableId);
  });

  it('tells a referee that a file is too large, on every route that takes one', async () => {
    const send = (route: string, bytes: number): Promise<Response> =>
      fetch(`${server.url}/api/tables/${tableId}/${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${referee.token}`, 'content-type': 'application/json' },
        // The quotation marks are two of the bytes.
        body: JSON.stringify('x'.repeat(bytes - 2)),
      });
    for (const route of ['adventures', 'adventures/validate', 'adventures/rolled']) {
      const largest = await send(route, LIMITS.adventureBodyBytes);
      expect(await largest.json(), route).toMatchObject({ status: 422, code: 'validation_error' });
      const response = await send(route, LIMITS.adventureBodyBytes + 1);
      expect(await response.json(), route).toMatchObject({
        status: 413,
        code: 'content_too_large',
        detail: 'The request body is too large.',
      });
    }
  });

  it("refuses a body that isn't an adventure without sending it to bxapi", async () => {
    const recorded = recordBxapi(server);
    const post = async (route: string, body: unknown) => {
      const response = await fetch(`${server.url}/api/tables/${tableId}/adventures${route}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${referee.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return ((await response.json()) as { code: string }).code;
    };
    try {
      for (const body of [[], 'adventure', null, {}, { kind: 4 }, { payload: {} }])
        for (const route of ['', '/validate', '/rolled'])
          expect(await post(route, body), `${route} ${JSON.stringify(body)}`).toBe('validation_error');
      expect(recorded.calls.filter((call) => call.path.startsWith('/v1/adventures'))).toEqual([]);
    } finally {
      recorded.stop();
    }
  });

  it('validates, uploads, lists, and deletes an adventure that a referee uploaded', async () => {
    await expect(player.client.uploadAdventure(tableId, upload as { kind: string })).rejects.toSatisfy(
      (error) => isProblem(error, 'referee_required'),
    );
    const verdict = await referee.client.validateAdventure(tableId, upload as { kind: string });
    expect(verdict.valid).toBe(true);
    const invalid = await referee.client.validateAdventure(tableId, { kind: 'adventure' });
    expect(invalid).toMatchObject({ valid: false, code: 'content_invalid' });
    await expect(referee.client.uploadAdventure(tableId, { kind: 'adventure' })).rejects.toSatisfy((error) =>
      isProblem(error, 'content_invalid'),
    );
    const listing = await referee.client.uploadAdventure(tableId, upload as { kind: string });
    expect(listing).toMatchObject({ source: 'uploaded', uploaded_by: referee.id });
    expect(listing.id).toMatch(/^adv_/);
    const list = await referee.client.listAdventures(tableId);
    expect(list.items.at(-1)?.id).toBe(listing.id);
    // Another table can't see or play it.
    const otherTable = await referee.client.createTable({ name: 'Elsewhere' });
    expect((await referee.client.listAdventures(otherTable.id)).items.map((item) => item.id)).not.toContain(
      listing.id,
    );
    await expect(referee.client.deleteAdventure(tableId, 'builtin-barrow')).rejects.toSatisfy((error) =>
      isProblem(error, 'adventure_read_only'),
    );
    await referee.client.deleteAdventure(tableId, listing.id);
    expect((await referee.client.listAdventures(tableId)).items.map((item) => item.id)).not.toContain(
      listing.id,
    );
  });

  it("keeps the name of an uploaded adventure out of every player's feed", async () => {
    const secret = await sampleDocument('The Secret Vault');
    const listing = await referee.client.uploadAdventure(tableId, secret as { kind: string });
    const mentions = (entries: Array<Record<string, unknown>>) =>
      JSON.stringify(entries).includes('The Secret Vault') || JSON.stringify(entries).includes(listing.id);
    // The referee reads the notice. A player doesn't, whether the entry is new or was stored before.
    expect(mentions((await referee.client.getFeed(tableId)).entries)).toBe(true);
    expect(mentions((await player.client.getFeed(tableId)).entries)).toBe(false);
    server.server.ctx.db.run(
      `INSERT INTO feed (table_id, kind, user_id, visibility, to_json, created_at, data_json)
       VALUES (?, 'system', ?, 'everyone', '[]', ?, ?)`,
      tableId,
      referee.id,
      new Date().toISOString(),
      JSON.stringify({
        kind: 'system',
        code: 'adventure_uploaded',
        params: { adventure_id: 'adv_stored_before', name: 'The Old Secret' },
      }),
    );
    expect(mentions((await player.client.getFeed(tableId)).entries)).toBe(false);
    expect(JSON.stringify((await referee.client.getFeed(tableId)).entries)).toContain('The Old Secret');
    expect(JSON.stringify((await player.client.getFeed(tableId, { after: 0 })).entries)).not.toContain(
      'Old Secret',
    );
    await referee.client.deleteAdventure(tableId, listing.id);
  });

  it('sends a player none of the adventures before a game starts, and a referee all of them', async () => {
    const forPlayer = await player.client.listAdventures(tableId);
    expect(forPlayer.items).toEqual([]);
    const forReferee = await referee.client.listAdventures(tableId);
    const barrow = forReferee.items.find((item) => item.id === 'builtin-barrow');
    expect(barrow?.info).toMatchObject({
      description: 'A plundered barrow outside town, and the idol the temple wants back.',
      hooks: ["The temple pays 200 gp for the Jade Idol's return."],
      town: { name: 'Startingdale' },
      dungeons: [{ id: 'barrow', name: 'The Barrow' }],
    });
    expect(forReferee.items.map((item) => item.id)).toEqual(['builtin-barrow', 'sample:crypt']);
  });

  it('sends a player only what play reads from the adventure being played', async () => {
    const character = await createCharacter(player, 'Reader');
    await player.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow' });
    const forPlayer = await player.client.listAdventures(tableId);
    expect(forPlayer.items.map((item) => item.id)).toEqual(['builtin-barrow']);
    const [listing] = forPlayer.items;
    expect(listing?.info.name).toBe(
      (await referee.client.listAdventures(tableId)).items.find((item) => item.id === 'builtin-barrow')?.info
        .name,
    );
    // The town's list of destinations and the level switcher read each dungeon's ID and name.
    expect(listing?.info).toMatchObject({
      description: '',
      hooks: [],
      party: null,
      town: { name: '', description: '' },
      dungeons: [{ id: 'barrow', name: 'The Barrow' }],
    });
    expect(listing?.uploaded_by).toBeNull();
    const text = JSON.stringify(forPlayer);
    for (const secret of ['plundered barrow', 'temple pays', 'Startingdale'])
      expect(text).not.toContain(secret);
    // The referee's answer is the whole list, whatever the game.
    const forReferee = await referee.client.listAdventures(tableId);
    expect(forReferee.items.map((item) => item.id)).toEqual(['builtin-barrow', 'sample:crypt']);
    expect(forReferee.items[0]?.info.description).toContain('plundered barrow');
    expect(forReferee.items[0]?.info.hooks).toHaveLength(1);
    await referee.client.endGame(tableId);
    expect((await player.client.listAdventures(tableId)).items).toEqual([]);
  });

  it('proxies the rules with caching headers and revalidation', async () => {
    const first = await fetch(`${server.url}/api/rules/classes`, {
      headers: { Authorization: `Bearer ${player.token}` },
    });
    expect(first.status).toBe(200);
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^W\/"/);
    expect(first.headers.get('cache-control')).toBe('private, no-cache');
    const body = (await first.json()) as { items: { id: string }[] };
    expect(body.items.map((item) => item.id)).toContain('fighter');
    const second = await fetch(`${server.url}/api/rules/classes`, {
      headers: { Authorization: `Bearer ${player.token}`, 'If-None-Match': etag ?? '' },
    });
    expect(second.status).toBe(304);
    const spells = await player.client.rules<{ items: { id: string }[] }>('spells', {
      class_id: 'magic_user',
      level: 1,
    });
    expect(spells.items.map((item) => item.id)).toContain('sleep');
    const command = await player.client.rules<{ json_schema: object }>('commands/move_party');
    expect(command.json_schema).toBeTypeOf('object');
    await expect(player.client.rules('spells/no_such_spell')).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
    await expect(player.client.rules('../meta')).rejects.toSatisfy((error) => isProblem(error, 'not_found'));
  });

  it("proxies the standard wandering table for a level, as bxapi's rules choose it", async () => {
    const table = await player.client.getEncounterTable(3);
    expect(table.id).toBe('level_3');
    expect(table.dice).toBe('1d20');
    expect(table.rows).toHaveLength(20);
    // The table is one of the tables of the catalog, with the same id and rows.
    const catalog = await player.client.rules<{ tables: { id: string; rows: unknown[] }[] }>(
      'tables/encounters',
    );
    expect(catalog.tables.find((candidate) => candidate.id === table.id)?.rows).toEqual(table.rows);
    // A deeper level takes the open-ended table, and bxapi names the table, not the client.
    expect((await player.client.getEncounterTable(12)).id).toBe('level_8_plus');
    // The response is cached and revalidated like the other rules.
    const response = await fetch(`${server.url}/api/rules/encounter-table?level_number=3`, {
      headers: { Authorization: `Bearer ${player.token}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toMatch(/^W\//);
    const again = await fetch(`${server.url}/api/rules/encounter-table?level_number=3`, {
      headers: {
        Authorization: `Bearer ${player.token}`,
        'If-None-Match': response.headers.get('etag') ?? '',
      },
    });
    expect(again.status).toBe(304);
    // Anything but a level number is bxapi's refusal, and the route takes no sub-path and no token-free reads.
    await expect(player.client.getEncounterTable(0)).rejects.toSatisfy((error) =>
      isProblem(error, 'validation_error'),
    );
    for (const query of ['', '?level_number=', '?level_number=abc', '?level_number=2.5']) {
      const refused = await fetch(`${server.url}/api/rules/encounter-table${query}`, {
        headers: { Authorization: `Bearer ${player.token}` },
      });
      expect(refused.status, query).toBe(422);
    }
    await expect(player.client.rules('encounter-table/level_3')).rejects.toSatisfy((error) =>
      isProblem(error, 'not_found'),
    );
  });

  it('passes each rules path only the query parameters that it takes', async () => {
    const fetchRules = vi.spyOn(server.server.ctx.rules, 'fetch');
    const get = (path: string) =>
      fetch(`${server.url}/api/rules/${path}`, { headers: { Authorization: `Bearer ${player.token}` } });
    try {
      // The standard wandering table takes a level and nothing of a list's page.
      expect((await get('encounter-table?level_number=3&q=x&limit=1&offset=2&class_id=fighter')).status).toBe(
        200,
      );
      expect(fetchRules).toHaveBeenLastCalledWith('encounter-table?level_number=3');
      // A catalog never passes a level number to bxapi, and still passes its page.
      expect((await get('classes?level_number=3&limit=2')).status).toBe(200);
      expect(fetchRules).toHaveBeenLastCalledWith('classes?limit=2');
      expect((await get('wilderness?terrain=forest&limit=2')).status).toBe(200);
      expect(fetchRules).toHaveBeenLastCalledWith('wilderness');
      const march = 'crossed=0&rate=60&road=true&rounds=100&terrain=forest';
      expect((await get(`wilderness/march?${march}&fleeing=4&q=x`)).status).toBe(200);
      expect(fetchRules).toHaveBeenLastCalledWith(`wilderness/march?${march}`);
      const chase =
        'fleeing=4&fleeing_rate=60&fleeing_surprised=true&pursuers=2&pursuers_surprised=false&pursuit_rate=90&terrain=forest';
      expect((await get(`wilderness/evasion?${chase}&road=true&limit=1`)).status).toBe(200);
      expect(fetchRules).toHaveBeenLastCalledWith(`wilderness/evasion?${chase}`);
    } finally {
      fetchRules.mockRestore();
    }
  });

  it('proxies the rules of the wilderness, the time of a march, and the chance to escape', async () => {
    const wilderness = await player.client.rules<WildernessRules>('wilderness');
    expect(wilderness.hex_parts).toBeGreaterThan(0);
    expect(Object.keys(wilderness.terrains)).toContain('forest');
    // Each answer is bxapi's own, with every parameter.
    for (const path of [
      'wilderness/march?terrain=forest&rate=60&road=true&crossed=1000&rounds=100',
      'wilderness/evasion?terrain=forest&fleeing=4&pursuers=2&fleeing_rate=60&pursuit_rate=90&fleeing_surprised=true',
    ]) {
      const direct = await fetch(`${BXAPI_URL}/v1/rules/${path}`);
      expect(direct.status, path).toBe(200);
      expect(await player.client.rules(path), path).toEqual(await direct.json());
    }
    // A march that bxapi refuses gets bxapi's own message.
    const refused = await fetch(`${server.url}/api/rules/wilderness/march?terrain=water&rate=60`);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ detail: expect.stringContaining('water') });
    for (const path of ['wilderness/tables', 'wilderness/march/forest', 'wilderness/'])
      expect((await fetch(`${server.url}/api/rules/${path}`)).status, path).toBe(404);
  });

  it('serves the license without a token, and it matches LICENSE-OGL.md', async () => {
    const response = await fetch(`${server.url}/api/rules/license?limit=1`);
    expect(response.status).toBe(200);
    const license = (await response.json()) as { name: string; text: string };
    expect(license.name).toBe('Open Game License 1.0a');
    const etag = response.headers.get('etag');
    const again = await fetch(`${server.url}/api/rules/license`, {
      headers: { 'If-None-Match': etag ?? '' },
    });
    expect(again.status).toBe(304);
    // The repository's copy reproduces the served license from its designations to its end.
    const body = (text: string) => text.slice(text.indexOf('\nDESIGNATION OF PRODUCT IDENTITY\n'));
    const file = await readFile(new URL('../../../LICENSE-OGL.md', import.meta.url), 'utf8');
    expect(body(file).trimEnd()).toBe(body(license.text).trimEnd());
  });

  it('serves the settings of a rolled dungeon without a token', async () => {
    const response = await fetch(`${server.url}/api/rules/tables/dungeon-design?limit=1`);
    expect(response.status).toBe(200);
    const { settings } = (await response.json()) as { settings: { id: string; name: string }[] };
    expect(settings.length).toBeGreaterThan(1);
  });

  it('opens the rules reference to a visitor, with what a signed-in user reads', async () => {
    const paths = [
      ...['classes', 'monsters', 'spells', 'equipment', 'magic-items', 'languages', 'tables', 'commands'].map(
        (name) => `rules/${name}?limit=2`,
      ),
      'rules/spells/confusion',
      'rules/tables/combat',
      'rules/encounter-table?level_number=3',
      'rules/adventure-sizes',
      ...['classes', 'equipment', 'monsters', 'spells', 'magic-items'].map((name) => `catalogs/${name}`),
    ];
    for (const path of paths) {
      const visitor = await fetch(`${server.url}/api/${path}`);
      const signedIn = await fetch(`${server.url}/api/${path}`, {
        headers: { Authorization: `Bearer ${player.token}` },
      });
      expect(visitor.status, path).toBe(200);
      expect(await visitor.text(), path).toBe(await signedIn.text());
    }
    // A path outside the rulebook is refused as it is for a signed-in user, and nothing reaches the game service.
    const fetchRules = vi.spyOn(server.server.ctx.rules, 'fetch');
    try {
      for (const path of [
        'rules/sessions',
        'rules/encounter-table/x',
        'rules/classes/..%2Fmeta',
        'catalogs/users',
      ])
        expect((await fetch(`${server.url}/api/${path}`)).status, path).toBe(404);
      expect(fetchRules).not.toHaveBeenCalled();
    } finally {
      fetchRules.mockRestore();
    }
  });

  it('still refuses a token it does not know, and a visitor on a route outside the reference', async () => {
    for (const path of ['rules/classes', 'catalogs/spells'])
      expect(
        (await fetch(`${server.url}/api/${path}`, { headers: { Authorization: 'Bearer bxt_wrong' } })).status,
        path,
      ).toBe(401);
    for (const path of ['users/me', 'tables', 'characters', 'rulesets'])
      expect((await fetch(`${server.url}/api/${path}`)).status, path).toBe(401);
    const roll = await fetch(`${server.url}/api/dice/roll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expression: '1d6' }),
    });
    expect(roll.status).toBe(401);
  });

  it('limits how much of the reference one address reads without a token', async () => {
    const strict = await startServer({ rateLimits: { visitorReads: { capacity: 2, windowMs: 60_000 } } });
    try {
      const read = (path: string, address: string, token?: string) =>
        fetch(`${strict.url}/api/${path}`, {
          headers: {
            'CF-Connecting-IP': address,
            ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
          },
        });
      expect((await read('rules/classes', '203.0.113.7')).status).toBe(200);
      expect((await read('catalogs/classes', '203.0.113.7')).status).toBe(200);
      const refused = await read('rules/classes', '203.0.113.7');
      expect(refused.status).toBe(429);
      expect(await refused.json()).toMatchObject({ code: 'rate_limited', retry_after: expect.any(Number) });
      expect((await read('rules/classes', '203.0.113.8')).status).toBe(200);
      const user = await createUser(strict, 'Reader');
      expect((await read('rules/classes', '203.0.113.7', user.token)).status).toBe(200);
    } finally {
      await strict.close();
    }
  });

  it('runs the generators for referees only', async () => {
    const treasure = await referee.client.generate<{ seed: number }>(tableId, 'treasure', {
      treasure_type: 'C',
      tier: 'basic',
      seed: 8,
    });
    expect(treasure.seed).toBe(8);
    const monsters = await referee.client.generate<{ monsters: unknown[] }>(tableId, 'monsters', {
      monster_id: 'goblin',
      count: 3,
    });
    expect(monsters.monsters).toHaveLength(3);
    await expect(player.client.generate(tableId, 'room', { level_number: 1 })).rejects.toSatisfy((error) =>
      isProblem(error, 'referee_required'),
    );
    await expect(
      referee.client.generate(tableId, 'treasure', { treasure_type: 'C', tier: 'basic', extra: 1 }),
    ).rejects.toSatisfy((error) => isProblem(error, 'validation_error'));
  });

  it('runs each roll of a journey, and finds who appears, for a referee', async () => {
    const roll = (body: Record<string, unknown>) =>
      referee.client.generate<{ kind: string; seed: number }>(tableId, 'wilderness-roll', body);
    for (const body of [
      { kind: 'losing_direction', terrain: 'forest' },
      { kind: 'foraging' },
      { kind: 'encounter_hour' },
      { kind: 'encounter_check', chance_in_six: 2 },
      { kind: 'encounter_distance', surprised: true },
      { kind: 'evasion', chance: 50 },
      { kind: 'catch_up', fleeing_rate: 60, pursuit_rate: 90 },
      { kind: 'flight_direction' },
    ])
      expect(await roll({ ...body, seed: 4 })).toMatchObject({ kind: body.kind, seed: 4 });
    for (const body of [
      { kind: 'foraging', terrain: 'forest' },
      { kind: 'weather' },
      { kind: 'evasion', chance: 101 },
    ])
      await expect(roll(body), JSON.stringify(body)).rejects.toMatchObject({ problem: { status: 422 } });

    const appears = (body: Record<string, unknown>) =>
      referee.client.generate<WanderingEncounterResponse>(tableId, 'wandering-encounter', body);
    const leader = await appears({ terrain: 'clear', seed: 102 });
    expect(leader.row).toMatchObject({ role_counts: [1, 3] });
    const followers = await referee.client.generate<{ party: { members: unknown[] } }>(
      tableId,
      'high-level-party',
      { row: leader.row, seed: 1 },
    );
    expect(followers.party.members).toHaveLength(4);
    const table = await player.client.getEncounterTable(3);
    const names = table.rows.map(({ name }) => name);
    expect(names).toContain((await appears({ encounter_table: table })).row.name);
    expect(names).toContain((await appears({ level_number: 3 })).row.name);
    await expect(appears({ terrain: 'clear', level_number: 3 })).rejects.toMatchObject({
      problem: { status: 422 },
    });
    for (const [kind, body] of [
      ['wilderness-roll', { kind: 'foraging' }],
      ['wandering-encounter', { terrain: 'clear' }],
      ['high-level-party', { row: leader.row }],
    ] as const)
      await expect(player.client.generate(tableId, kind, body)).rejects.toMatchObject({
        problem: { code: 'referee_required' },
      });
  });
});
