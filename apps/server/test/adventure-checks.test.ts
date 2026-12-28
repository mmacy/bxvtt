/**
 * The check of an adventure for a game with no referee: which verdict each count gives, who receives it, and when the
 * server asks the game service for it. No test sends a large file. The counts of one come from the test itself.
 */
import { inspect } from 'node:util';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import type { AdventureCheck } from '@bxvtt/shared/protocol';
import { ListedAdventure, PlayableAdventure } from '@bxvtt/shared/protocol';
import { AdventureChecks } from '../src/adventure-checks';
import { BxapiProblem, BxapiUnreachable } from '../src/bxapi';
import { checkHealth } from '../src/health';
import type { TestServer, TestUser } from './helpers';
import { createTable, createUser, startServer } from './helpers';

const BARROW = 'builtin-barrow';

/** The words that a finding could name. */
const VAULT = 'The Glazed Vault';
const FLAG = 'kiln.secret_door';

/** A small adventure whose last quest ends when the party enters the vault. */
function adventureFile(name: string, area: Record<string, unknown> = {}, pattern?: Record<string, unknown>) {
  const vault = {
    id: 'vault',
    name: VAULT,
    description: 'Glass covers the walls.',
    cells: [[1, 0]],
    ...area,
  };
  const entered = { pattern_type: 'area_entered', dungeon_id: 'kiln', level_number: 1, area_id: 'vault' };
  return {
    kind: 'adventure',
    schema_version: 5,
    engine_version: '2.38.0',
    payload: {
      name,
      description: 'Smoke rises from a kiln that nobody lit.',
      town: { name: 'Ashby', description: 'A village of potters.' },
      dungeons: [
        {
          id: 'kiln',
          name: 'The Hollow Kiln',
          levels: [
            {
              number: 1,
              width: 2,
              height: 1,
              entrance: [0, 0],
              edges: { '1,0:west': { kind: 'open' } },
              areas: [vault],
            },
          ],
        },
      ],
      quests: [
        {
          id: 'glass',
          name: 'Find the glass',
          objectives: [{ id: 'vault', name: 'Find the vault', when: { pattern: pattern ?? entered } }],
          concludes_adventure: true,
        },
      ],
    },
  };
}

function onMap(name: string, row: string, dungeons: Record<string, { at: string }>) {
  const file = adventureFile(name);
  return {
    ...file,
    schema_version: 7,
    engine_version: '4.0.0',
    payload: {
      ...file.payload,
      setting: {
        id: 'coast',
        name: 'The White Coast',
        region: {
          rows: [row],
          legend: { S: 'settled', W: 'water' },
          places: [{ at: '0101', name: 'Beacon', referee_notes: '' }],
        },
        towns: [{ id: 'port', at: '0101', town: { name: 'Westport', description: 'White cliffs.' } }],
      },
      placement: { town: 'port', dungeons },
    },
  };
}

const manual = (text: string) => ({
  trap: { kind: 'room', trigger: 'enter', effect: { manual: text }, affects: 'triggerer' },
});
const plain = (name: string) => adventureFile(name);
const gaps = (name: string) => adventureFile(name, manual('The floor of the vault gives way.'));
/** Nothing sets the flag that the quest waits for, and the trap needs a referee too. */
const unfinishable = (name: string) =>
  adventureFile(name, manual('The floor gives way.'), {
    pattern_type: 'flag_set',
    key: FLAG,
    value: 'open',
  });

const NO_COUNTS = { unfinishable: 0, not_checked: 0, never_happens: 0, needs_referee: 0 };

describe('the check of an adventure', () => {
  let server: TestServer;
  let alice: TestUser;

  beforeAll(async () => {
    server = await startServer(
      {},
      { 'gaps.json': JSON.stringify(gaps('A Sample')), 'lost.json': JSON.stringify(unfinishable('Lost')) },
    );
    // The server learns the engine's version at its start, as `main.ts` has it do.
    await checkHealth(server.server.ctx);
    alice = await createUser(server, 'Alice');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await server.server.ctx.adventureChecks.settled();
  });

  afterAll(async () => {
    await server.close();
  });

  const checks = () => server.server.ctx.adventureChecks;
  const add = async (file: unknown) => (await alice.client.addPlayableAdventure(file as never)).adventure;
  const read = async (id: string) => (await alice.client.getPlayableAdventure(id)).check;
  const onCard = async (id: string, client = alice.client) =>
    (await client.listPlayableAdventures()).items.find((each) => each.id === id)?.check;
  const forget = (key: string) =>
    server.server.ctx.db.run('DELETE FROM adventure_checks WHERE adventure_key = ?', key);
  const stored = (key: string) =>
    server.server.ctx.db.get(
      'SELECT unfinishable, not_checked, never_happens, needs_referee FROM adventure_checks WHERE adventure_key = ?',
      key,
    );
  /** Watches the requests for a review of a stored adventure, and answers each with `answer` when there is one. */
  const reviews = (answer?: (path: string) => Promise<unknown>) => {
    const { bxapi } = server.server.ctx;
    const get = bxapi.get.bind(bxapi);
    const asked: { path: string; query: unknown }[] = [];
    vi.spyOn(bxapi, 'get').mockImplementation(((path: string, query?: Parameters<typeof get>[1]) => {
      if (!path.endsWith('/review')) return get(path, query);
      asked.push({ path, query });
      return answer === undefined ? get(path, query) : answer(path);
    }) as typeof bxapi.get);
    return asked;
  };

  it('counts a place with only referee notes as a gap and leaves the notes out', async () => {
    const file = onMap('Beacon', 'SS', { kiln: { at: '0201' } });
    for (const place of file.payload.setting.region.places) place.referee_notes = 'Secret lantern';
    const adventure = PlayableAdventure.parse(await add(file));
    expect(adventure.town).toEqual({ name: 'Westport', description: 'White cliffs.' });
    expect(await read(adventure.id)).toEqual({ verdict: 'some_gaps', needs_referee: 1 });
    expect(JSON.stringify(adventure)).not.toMatch(/Secret lantern|The Hollow Kiln|findings/);
  });

  it('checks the length of the home town description on the map', async () => {
    const file = onMap('Long', 'SS', { kiln: { at: '0201' } });
    for (const { town } of file.payload.setting.towns) town.description = 'x'.repeat(10_001);
    await expect(add(file)).rejects.toMatchObject({ problem: { reason: 'town_too_long' } });
  });

  // Until mmacy/osrlib-python#1080 the review counts both as never_happens, even for the last quest.
  it.each([onMap('Unplaced', 'SS', {}), onMap('Cut off', 'SSWS', { kiln: { at: '0401' } })])(
    'gives no verdict for $payload.name',
    async (file) => {
      const { id, check } = await add(file);
      expect(stored(id)).toEqual({ ...NO_COUNTS, never_happens: 1 });
      expect(check).toBeNull();
      expect(await read(id)).toBeNull();
    },
  );

  it('refuses a site on water and gives the referee the reason with the author’s dungeon ID', async () => {
    const file = onMap('Drowned', 'SSW', { kiln: { at: '0301' } });
    await expect(add(file)).rejects.toMatchObject({ problem: { code: 'content_invalid' } });
    const table = await createTable(alice, []);
    expect(await alice.client.validateAdventure(table.id, file)).toMatchObject({
      valid: false,
      engine_detail: expect.stringContaining("site of dungeon 'kiln': on water: 0301"),
    });
  });

  it('comes with the answer to an upload, with no request of its own', async () => {
    const asked = reviews();
    alice.received.length = 0;
    for (const [file, check, card, counts] of [
      [plain('Whole'), null, null, NO_COUNTS],
      [gaps('Gaps'), { verdict: 'some_gaps', needs_referee: 1 }, null, { ...NO_COUNTS, needs_referee: 1 }],
      [
        unfinishable('Never'),
        { verdict: 'unfinishable' },
        'unfinishable',
        { ...NO_COUNTS, unfinishable: 1, never_happens: 1, needs_referee: 1 },
      ],
    ] as const) {
      const adventure = PlayableAdventure.parse(await add(file));
      expect(adventure.check).toEqual(check);
      expect(await read(adventure.id)).toEqual(check);
      expect(await onCard(adventure.id)).toBe(card);
      expect(stored(adventure.id)).toEqual(counts);
      // The same file again has it too.
      expect((await add(file)).check).toEqual(check);
      // Play stays on.
      const game = await alice.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
      // Someone with the invite link reads nothing about it.
      const lookup = await new BxvttClient({ baseUrl: server.url }).lookupRejoin(game.invite_code);
      expect(lookup.game?.adventure).toBeTruthy();
      expect(JSON.stringify(lookup)).not.toMatch(/check|verdict|needs_referee|unfinishable/);
    }
    expect((await alice.client.rollPlayableAdventure({ town: 'Hollin' })).check).toBeNull();
    expect(asked.filter(({ path }) => path.includes('/adv_'))).toEqual([]);
    expect(alice.received.join()).not.toMatch(
      /findings|summary|never_happens|Glazed Vault|gives way|kiln\.secret/,
    );
  });

  it.each<[object, AdventureCheck | null, string | null]>([
    [{ not_checked: 1 }, { verdict: 'not_checked', needs_referee: 0 }, 'not_checked'],
    [{ not_checked: 1, needs_referee: 4 }, { verdict: 'not_checked', needs_referee: 4 }, 'not_checked'],
    [{ unfinishable: 2, not_checked: 1, needs_referee: 4 }, { verdict: 'unfinishable' }, 'unfinishable'],
    [{ needs_referee: 4, never_happens: 9 }, { verdict: 'some_gaps', needs_referee: 4 }, null],
    [{ never_happens: 9 }, null, null],
  ])('gives the worst case of the counts %o', async (counts, check, card) => {
    const { id } = await add(plain(`Counted ${JSON.stringify(counts)}`));
    checks().keep(id, 'tactical', { ...NO_COUNTS, ...counts });
    const adventure = await alice.client.getPlayableAdventure(id);
    expect(PlayableAdventure.parse(adventure).check).toEqual(check);
    const item = (await alice.client.listPlayableAdventures()).items.find((each) => each.id === id);
    expect(ListedAdventure.parse(item).check).toBe(card);
    await alice.client.removePlayableAdventure(id);
    expect(stored(id)).toBeUndefined();
  });

  it('answers the list before the result is there, and checks one adventure at a time', async () => {
    const ids = [];
    for (const name of ['Slow one', 'Slow two']) {
      const { id } = await add(unfinishable(name));
      forget(id);
      ids.push(id);
    }
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const summary = { ...NO_COUNTS, unfinishable: 1 };
    const asked = reviews(() => held.then(() => ({ summary, findings: [{ message: VAULT }] })));
    for (const id of ids) expect(await onCard(id)).toBeNull();
    expect(await read(ids[0] ?? '')).toBeNull();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    release();
    await checks().settled();
    expect(asked).toHaveLength(2);
    expect(asked[0]?.query).toEqual({ referee: 'absent', combat_mode: 'tactical' });
    for (const id of ids) expect(await onCard(id)).toBe('unfinishable');
    expect(asked).toHaveLength(2);
  });

  it('checks the adventures that come with the server, for a visitor too', async () => {
    const visitor = new BxvttClient({ baseUrl: server.url });
    await visitor.listPlayableAdventures();
    await checks().settled();
    expect(await onCard('sample:lost', visitor)).toBe('unfinishable');
    expect(await onCard('sample:gaps', visitor)).toBeNull();
    expect((await visitor.getPlayableAdventure('sample:gaps')).check).toEqual({
      verdict: 'some_gaps',
      needs_referee: 1,
    });
    expect((await visitor.getPlayableAdventure(BARROW)).check).toBeNull();
    expect(stored(BARROW)).toEqual(NO_COUNTS);
  });

  it('asks again after the engine changes, and shows the old result until then', async () => {
    const { id } = await add(unfinishable('Older engine'));
    const asked = reviews(() => Promise.resolve({ summary: NO_COUNTS }));
    const { engine } = server.server.ctx;
    const { version } = engine;
    engine.version = '99.0.0';
    try {
      expect(await read(id)).toEqual({ verdict: 'unfinishable' });
      await checks().settled();
      expect(await read(id)).toBeNull();
      await checks().settled();
      expect(asked).toHaveLength(1);
    } finally {
      engine.version = version;
    }
  });

  it('checks for the battles that the person’s own games have', async () => {
    const { id } = await add(plain('Without a map'));
    const asked = reviews(() => Promise.resolve({ summary: { ...NO_COUNTS, unfinishable: 1 } }));
    const { ctx } = server.server;
    const settings = ctx.tables.newGameSettings(alice.id);
    vi.spyOn(ctx.tableDefaults, 'get').mockReturnValue({
      ...settings,
      ruleset: { ...settings.ruleset, combat_mode: 'abstract' },
    });
    expect(await read(id)).toBeNull();
    await checks().settled();
    expect(await read(id)).toEqual({ verdict: 'unfinishable' });
    expect(asked.map((each) => each.query)).toEqual([{ referee: 'absent', combat_mode: 'abstract' }]);
    vi.mocked(ctx.tableDefaults.get).mockRestore();
    expect(await read(id)).toBeNull();
  });

  it('asks no more about an adventure that the game service no longer has, until bxvtt restarts', async () => {
    const { id } = await add(unfinishable('Gone'));
    forget(id);
    const problem = { code: 'not_found', detail: 'No such adventure.', status: 404 };
    const asked = reviews(() => Promise.reject(new BxapiProblem(404, problem, null)));
    const { engine } = server.server.ctx;
    const { version } = engine;
    try {
      for (const next of [version, version, '99.0.0']) {
        engine.version = next;
        expect(await read(id)).toBeNull();
        await checks().settled();
      }
    } finally {
      engine.version = version;
    }
    expect(asked).toHaveLength(1);
    expect(stored(id)).toBeUndefined();
    // The host has put back a copy of the game service's database that has the adventure.
    vi.mocked(server.server.ctx.bxapi.get).mockRestore();
    const restarted = new AdventureChecks(server.server.ctx);
    expect(restarted.read(id, 'tactical')).toBeNull();
    await restarted.settled();
    expect(restarted.read(id, 'tactical')).toEqual({ verdict: 'unfinishable' });
  });

  it('keeps nothing of an adventure that its owner removes during the check, and checks the same file again', async () => {
    const { ctx } = server.server;
    const file = unfinishable('Removed early');
    const { id } = await add(file);
    forget(id);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const asked = reviews(() => held.then(() => ({ summary: { ...NO_COUNTS, needs_referee: 7 } })));
    expect(await read(id)).toBeNull();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await alice.client.removePlayableAdventure(id);
    release();
    await checks().settled();
    // The janitor calls this too.
    await ctx.personalAdventures.purge();
    expect(stored(id)).toBeUndefined();
    const again = await add(file);
    expect(again.id).not.toBe(id);
    expect(again.check).toEqual({ verdict: 'unfinishable' });
  });

  it('goes on after the database refuses a write', async () => {
    const { ctx } = server.server;
    const { id } = await add(unfinishable('Full disk'));
    forget(id);
    const run = vi.spyOn(ctx.db, 'run').mockImplementation(() => {
      throw new Error('database or disk is full');
    });
    checks().read(id, 'tactical');
    await checks().settled();
    run.mockRestore();
    const later = ctx.config.clock.now() + 11 * 60_000;
    vi.spyOn(ctx.config.clock, 'now').mockReturnValue(later);
    expect(await read(id)).toBeNull();
    await checks().settled();
    expect(await read(id)).toEqual({ verdict: 'unfinishable' });
  });

  it('stores nothing after a failure, tries again later, and logs it once at most', async () => {
    const { ctx } = server.server;
    const { id } = await add(unfinishable('Failing'));
    const now = ctx.config.clock.now.bind(ctx.config.clock);
    const warn = vi.spyOn(ctx.log, 'warn');
    const detail = { code: 'content_invalid', detail: `${VAULT} has no floor.`, status: 422 };
    let later = 0;
    for (const [error, lines] of [
      [new BxapiUnreachable('bxapi refused the connection.', false), 0],
      [new BxapiProblem(422, detail, null), 1],
    ] as const) {
      forget(id);
      warn.mockClear();
      const asked = reviews(() => Promise.reject(error));
      const clock = vi.spyOn(ctx.config.clock, 'now');
      for (const tries of [1, 1, 2]) {
        if (tries === 2) later += 11 * 60_000;
        clock.mockImplementation(() => now() + later);
        expect(await read(id)).toBeNull();
        await checks().settled();
        expect(asked).toHaveLength(tries);
      }
      expect(stored(id)).toBeUndefined();
      expect(warn.mock.calls.filter(([, text]) => String(text).includes('check'))).toHaveLength(lines);
      expect(warn.mock.calls.map(([about]) => inspect(about)).join()).not.toContain(VAULT);
      vi.mocked(ctx.bxapi.get).mockRestore();
      later += 11 * 60_000;
    }
    await read(id);
    await checks().settled();
    expect(await read(id)).toEqual({ verdict: 'unfinishable' });
  });

  it('says nothing at a table with a referee', async () => {
    const table = await createTable(alice, []);
    alice.received.length = 0;
    await alice.client.uploadAdventure(table.id, unfinishable('For a referee') as never);
    await alice.client.listAdventures(table.id);
    expect(alice.received.join()).not.toMatch(/"check"|"verdict"|"unfinishable"|"findings"/);
  });
});
