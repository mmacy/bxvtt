import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, BxvttProblemError } from '@bxvtt/shared/client';
import { ListedAdventure, PlayableAdventure } from '@bxvtt/shared/protocol';
import type { GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import { BxapiProblem } from '../src/bxapi';
import { authoredIdsAdventure } from './authored-ids-adventure';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createTable,
  createUser,
  startServer,
  viewHere,
  waitFor,
} from './helpers';

const BARROW = 'builtin-barrow';

/** A small adventure of the test's own. */
function adventureFile(name: string, more: Record<string, unknown> = {}) {
  return {
    kind: 'adventure',
    schema_version: 5,
    engine_version: '2.36.0',
    payload: {
      name,
      description: 'Smoke rises from a kiln that nobody lit.',
      hooks: ['The potter pays for an answer.', 'The clay is worth more than it was.'],
      party: { min_level: 1, max_level: 2, min_size: 3, max_size: 6 },
      town: { name: 'Ashby', description: 'A village of potters.', referee_notes: 'The potter lies.' },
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
              areas: [{ id: 'vault', name: 'The Glazed Vault', cells: [[1, 0]] }],
            },
          ],
        },
      ],
      ...more,
    },
  };
}

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError['problem']> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

/** The rules of a client that has no more members than these. */
const PROBLEM_MEMBERS = ['code', 'detail', 'no_referee', 'reason', 'request_id', 'status', 'title', 'type'];

describe('the adventures that belong to a person', () => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;

  /** Whether bxapi still has an adventure. */
  const inBxapi = async (id: string): Promise<boolean> => {
    try {
      await server.server.ctx.bxapi.get(`/v1/adventures/${id}`);
      return true;
    } catch (error) {
      if (error instanceof BxapiProblem && error.status === 404) return false;
      throw error;
    }
  };
  const ownIds = async (user: TestUser) =>
    (await user.client.listPlayableAdventures()).items
      .filter((each) => each.source !== 'included')
      .map((each) => each.id);
  const createGame = (user: TestUser, adventure_id: string) =>
    user.client.createTable({ kind: 'no_referee', adventure_id });

  beforeAll(async () => {
    server = await startServer(
      {},
      { 'kiln.json': JSON.stringify(adventureFile('The Kiln That Comes With It')) },
    );
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await server.close();
  });

  it('shows the server’s adventures to a visitor, with only what a player may read', async () => {
    const visitor = new BxvttClient({ baseUrl: server.url });
    const { items } = await visitor.listPlayableAdventures();
    expect(items.map((each) => each.id)).toEqual(expect.arrayContaining([BARROW, 'sample:kiln']));
    for (const item of items) {
      // The schema is strict, so this fails for a field that it doesn't name.
      expect(ListedAdventure.parse(item)).toMatchObject({ source: 'included', added_at: null });
      expect(await visitor.getPlayableAdventure(item.id)).toEqual({ ...item, license_notice: '' });
    }
    expect(JSON.stringify(items)).not.toContain('Hollow Kiln');
    expect((await refused(visitor.getPlayableAdventure('sample:none'))).code).toBe('not_found');
    // A visitor can do nothing else, and a wrong token is refused.
    expect((await refused(visitor.addPlayableAdventure(adventureFile('No')))).code).toBe('unauthorized');
    const stranger = new BxvttClient({ baseUrl: server.url, token: 'wrong' });
    expect((await refused(stranger.listPlayableAdventures())).code).toBe('unauthorized');
  });

  it('adds a file once, keeps it from everyone else, and answers with named fields alone', async () => {
    const file = adventureFile('The Kiln under Ashby Row', { colour: 'red', size: 3 });
    alice.received.length = 0;
    // The same file twice at once makes one adventure.
    const [one, two] = await Promise.all([
      alice.client.addPlayableAdventure(file),
      alice.client.addPlayableAdventure(file),
    ]);
    expect([one.added, two.added].sort()).toEqual([false, true]);
    expect(two.adventure).toEqual(one.adventure);
    expect(one.adventure).toEqual({
      id: expect.stringMatching(/^adv_/),
      source: 'added',
      name: 'The Kiln under Ashby Row',
      description: 'Smoke rises from a kiln that nobody lit.',
      hooks: ['The potter pays for an answer.', 'The clay is worth more than it was.'],
      party: { min_level: 1, max_level: 2, min_size: 3, max_size: 6 },
      size: 'small',
      author: '',
      based_on: '',
      license_notice: '',
      document_version: '',
      town: { name: 'Ashby', description: 'A village of potters.' },
      map_name: null,
      added_at: expect.any(String),
      ignored_fields: 2,
      wins_on_return: false,
      check: null,
    });
    const { id } = one.adventure;
    expect(await alice.client.getPlayableAdventure(id)).toEqual(one.adventure);
    expect((await alice.client.listPlayableAdventures()).items[0]?.id).toBe(id);
    expect(alice.received.join()).not.toMatch(/Hollow Kiln|Glazed Vault|potter lies|dungeons|colour/);

    expect(await ownIds(bob)).toEqual([]);
    expect((await refused(bob.client.getPlayableAdventure(id))).code).toBe('not_found');
    expect((await refused(bob.client.removePlayableAdventure(id))).code).toBe('not_found');
    expect((await refused(createGame(bob, id))).code).toBe('not_found');
    // Bob's own copy of the file is another adventure.
    const bobs = await bob.client.addPlayableAdventure(file);
    expect(bobs.added).toBe(true);
    expect(bobs.adventure.id).not.toBe(id);
  });

  it('says that an adventure is won back in town, as the game reads the file and not as the file is written', async () => {
    const quests = (more: object = {}) => ({
      quests: [
        {
          id: 'kiln_out',
          name: 'Put out the kiln',
          concludes_adventure: true,
          objectives: [
            {
              id: 'vault',
              name: 'Reach the vault',
              when: {
                pattern: {
                  pattern_type: 'area_entered',
                  dungeon_id: 'kiln',
                  level_number: 1,
                  area_id: 'vault',
                },
              },
            },
          ],
          ...more,
        },
      ],
    });
    const add = async (name: string, schema_version: number, more: Record<string, unknown>) =>
      (await alice.client.addPlayableAdventure({ ...adventureFile(name, more), schema_version })).adventure;
    // A file of schema 6 or later that leaves `wins_on` out is won on the return, and an older one on the spot.
    const later = await add('Won at home', 6, quests());
    expect(later.wins_on_return).toBe(true);
    expect((await add('Won on the spot', 5, quests())).wins_on_return).toBe(false);
    expect((await add('Won below', 6, quests({ wins_on: 'completion' }))).wins_on_return).toBe(false);
    expect((await add('Won by nobody', 6, {})).wins_on_return).toBe(false);

    // A file from before the server kept the answer gets it from the hourly cleanup.
    const { bxapi, db, personalAdventures } = server.server.ctx;
    db.run('UPDATE personal_adventures SET wins_on_return = NULL WHERE id = ?', later.id);
    const listed = async () =>
      (await alice.client.listPlayableAdventures()).items.find((item) => item.id === later.id)
        ?.wins_on_return;
    expect(await listed()).toBeNull();
    // An older bxapi would say nothing of it, so the server doesn't ask one.
    const meta = await bxapi.get<object>('/v1/meta');
    const older = vi
      .spyOn(bxapi, 'get')
      .mockResolvedValueOnce({ ...meta, api_version: '0.25.1', engine_version: '2.38.0' });
    await personalAdventures.refreshInfo();
    expect(older).toHaveBeenCalledTimes(1);
    older.mockRestore();
    await personalAdventures.refreshInfo({ again: true });
    expect(await listed()).toBe(true);

    // The adventure's own page doesn't wait for the cleanup.
    db.run('UPDATE personal_adventures SET wins_on_return = NULL WHERE id = ?', later.id);
    expect((await alice.client.getPlayableAdventure(later.id)).wins_on_return).toBe(true);
  });

  it('shows the credit as the author wrote it, and no count of levels or rooms', async () => {
    const credit = {
      author: 'Produced by the Ashby Players',
      based_on: 'A winter tale told in Ashby',
      license_notice: 'You may copy this.\n\nKeep this notice with every copy.',
      document_version: '2026-12-01',
    };
    alice.received.length = 0;
    const { adventure } = await alice.client.addPlayableAdventure(
      adventureFile('A Credited Kiln', { ...credit, cover: 'kiln.png' }),
    );
    expect(adventure).toMatchObject({ ...credit, size: 'small' });
    expect(await alice.client.getPlayableAdventure(adventure.id)).toEqual(adventure);
    // A licence can be as long as the file, so a list leaves it out.
    const { license_notice: licence, ...listed } = adventure;
    const { items } = await alice.client.listPlayableAdventures();
    expect(items.find((each) => each.id === adventure.id)).toEqual(listed);
    const table = await createGame(alice, adventure.id);
    const lookup = await new BxvttClient({ baseUrl: server.url }).lookupRejoin(table.invite_code);
    expect(lookup.game?.adventure).toMatchObject({ ...credit, size: 'small' });

    // A referee's check and upload answer without the counts too.
    const refereed = await createTable(alice, []);
    const file = adventureFile('A Kiln for a Referee', credit);
    const checked = await alice.client.validateAdventure(refereed.id, file);
    expect(checked).toMatchObject({ valid: true, adventure: { size: 'small' } });
    expect((await alice.client.uploadAdventure(refereed.id, file)).info.license_notice).toBe(licence);
    const own = (await alice.client.listAdventures(refereed.id)).items.find(
      (each) => each.source === 'uploaded',
    );
    expect(own?.info).toMatchObject({ author: credit.author, license_notice: '' });
    expect(alice.received.join()).toContain('Ashby Players');
    expect(alice.received.join()).not.toMatch(/"length"|"levels"|"areas"|"keyed_encounters"|kiln\.png/);
  });

  it('refuses a credit that the game service refuses, with the reason of any other problem', async () => {
    for (const more of [{ author: 'Two\nlines' }, { document_version: 7 }, { based_on: 'x'.repeat(501) }]) {
      expect(
        await refused(alice.client.addPlayableAdventure(adventureFile('Bad credit', more))),
      ).toMatchObject({
        code: 'content_invalid',
        reason: 'problems',
        problem_count: 1,
      });
    }
  });

  it('stays out of a table with a referee', async () => {
    const { adventure } = await alice.client.addPlayableAdventure(adventureFile('Not at a table'));
    const table = await createTable(alice, []);
    const character = await createCharacter(alice, 'Wren', 'fighter', 21, table.id);
    await alice.client.addToRoster(table.id, character.id);
    const listed = (await alice.client.listAdventures(table.id)).items.map((each) => each.id);
    expect(listed).not.toContain(adventure.id);
    const start = alice.client.startGame(table.id, { adventure_id: adventure.id });
    expect((await refused(start)).code).toBe('not_found');
    expect((await refused(alice.client.getAdventureBook(table.id, adventure.id))).code).toBe('not_found');
  });

  it('refuses a file with a reason and a count, and names nothing in it', async () => {
    const before = await ownIds(alice);
    alice.received.length = 0;
    const add = (file: unknown) => refused(alice.client.addPlayableAdventure(file));
    for (const file of [
      [],
      'text',
      7,
      {},
      { kind: 'party', payload: {} },
      { kind: 'adventure', payload: 3 },
    ]) {
      const problem = await add(file);
      expect(problem).toMatchObject({
        code: 'content_invalid',
        detail: "This file isn't an adventure.",
        reason: 'not_adventure',
      });
      expect(Object.keys(problem).sort()).toEqual(PROBLEM_MEMBERS);
    }
    const members = [...PROBLEM_MEMBERS, 'problem_count'].sort();
    // Two values of the wrong type, which bxapi counts.
    const vault = { id: 'vault', name: 'The Glazed Vault', cells: [[1, 0]], trap: 'Glazed Vault' };
    const level = { number: 1, width: 2, height: 1, entrance: [0, 0], areas: [vault] };
    const dungeons = [{ id: 'kiln', name: 'The Hollow Kiln', levels: [level] }];
    const two = await add(adventureFile('Broken', { dungeons, hooks: [7] }));
    expect(two).toMatchObject({
      code: 'content_invalid',
      detail:
        "This adventure can't be played. It has 2 problems. To see them, add the file at a table you referee.",
      reason: 'problems',
      problem_count: 2,
    });
    expect(Object.keys(two).sort()).toEqual(members);
    // A creature that no catalog has, which bxapi doesn't count.
    const encounter = { monsters: [{ template_id: 'kiln_wight', count_fixed: 1 }] };
    const one = await add(
      adventureFile('Broken', {
        dungeons: [{ ...dungeons[0], levels: [{ ...level, areas: [{ ...vault, trap: null, encounter }] }] }],
      }),
    );
    expect(one).toMatchObject({
      detail:
        "This adventure can't be played. It has 1 problem. To see it, add the file at a table you referee.",
      problem_count: 1,
    });
    expect(Object.keys(one).sort()).toEqual(members);
    // Texts that the server doesn't store, and the longest that it does.
    const long = 'x'.repeat(10_001);
    const town = { name: 'Ashby', description: long };
    const many = Array.from({ length: 21 }, () => long);
    const cause = "This adventure can't be added.";
    for (const [file, reason, limit, detail] of [
      [adventureFile('  '), 'name_empty', undefined, 'It has no name.'],
      [adventureFile('x'.repeat(81)), 'name_too_long', 80, 'Its name is longer than 80 characters.'],
      [
        adventureFile('Long', { description: long }),
        'description_too_long',
        10_000,
        'Its description is longer than 10,000 characters.',
      ],
      [
        adventureFile('Long', { hooks: many.map(() => 'Short.') }),
        'too_many_hooks',
        20,
        'It has more than 20 lines under Why go.',
      ],
      [
        adventureFile('Long', { hooks: ['Short.', long] }),
        'hook_too_long',
        10_000,
        'A line under Why go is longer than 10,000 characters.',
      ],
      [
        adventureFile('Long', { town }),
        'town_too_long',
        10_000,
        "Its town's name or description is longer than 10,000 characters.",
      ],
      // The first of several causes.
      [adventureFile('', { description: long, town }), 'name_empty', undefined, 'It has no name.'],
      [
        adventureFile('Long', { hooks: many, town }),
        'too_many_hooks',
        20,
        'It has more than 20 lines under Why go.',
      ],
    ] as const) {
      const problem = await add(file);
      expect(problem).toMatchObject({ code: 'content_invalid', reason, detail: `${cause} ${detail}` });
      expect(problem.limit).toBe(limit);
    }
    const longest = adventureFile('x'.repeat(80), {
      description: long.slice(1),
      hooks: many.slice(1).map((line) => line.slice(1)),
    });
    const { adventure } = await alice.client.addPlayableAdventure(longest);
    await alice.client.removePlayableAdventure(adventure.id);
    const newer = await add({ ...adventureFile('Newer'), schema_version: 99 });
    expect(newer).toMatchObject({ code: 'version_unsupported' });
    expect(newer.detail).toContain('newer version of the game service');
    expect(alice.received.join()).not.toMatch(/Glazed Vault|Hollow Kiln|kiln_wight|engine_detail|errors/);
    expect(await ownIds(alice)).toEqual(before);
  });

  it('says what is wrong with a file that it cannot read', async () => {
    const post = async (body: string) => {
      const response = await fetch(`${server.url}/api/adventures`, {
        method: 'POST',
        headers: { authorization: `Bearer ${alice.token}`, 'content-type': 'application/json' },
        body,
      });
      return (await response.json()) as { code: string; detail: string };
    };
    const damaged = {
      code: 'bad_request',
      detail: 'This file is damaged.',
    };
    expect(await post('{"kind": "adventure", "payl')).toMatchObject(damaged);
    expect(await post('')).toMatchObject(damaged);
    expect(await post(`${'['.repeat(80)}${']'.repeat(80)}`)).toMatchObject({ code: 'content_invalid' });
    expect(await post(JSON.stringify('x'.repeat(8 * 1024 * 1024)))).toMatchObject({
      code: 'content_too_large',
      detail: 'This file is larger than 8 MB.',
    });
  });

  it('tells a person with no tables what to delete when the storage is full', async () => {
    const full = new BxapiProblem(507, { code: 'storage_full', detail: 'Full.', status: 507 }, null);
    vi.spyOn(server.server.ctx.bxapi, 'request').mockRejectedValueOnce(full);
    const problem = await refused(alice.client.addPlayableAdventure(adventureFile('One too many')));
    expect(problem.code).toBe('bxapi_storage_full');
    expect(problem.detail).toContain("Delete games and saves you don't need");
  });

  it('rolls a dungeon, and keeps and sends nothing of what the dice put in it', async () => {
    alice.received.length = 0;
    const rolled = await alice.client.rollPlayableAdventure({ town: 'Hollin', size: 'medium' });
    expect(PlayableAdventure.parse(rolled)).toMatchObject({
      source: 'rolled',
      size: 'medium',
      author: '',
      based_on: '',
      license_notice: '',
      document_version: '',
      town: { name: 'Hollin', description: '' },
      ignored_fields: 0,
      wins_on_return: false,
    });
    // The second dungeon of the same setting gets a name of its own.
    const setting = 'temple';
    const names = [];
    for (let count = 0; count < 2; count += 1)
      names.push((await alice.client.rollPlayableAdventure({ town: 'Hollin', setting })).name);
    expect(new Set(names).size).toBe(2);
    expect(alice.received.join()).not.toMatch(/stocking|hidden_room|lair_room|"levels"|"seed"|"document"/);
    const row = server.server.ctx.db.get('SELECT * FROM personal_adventures WHERE id = ?', rolled.id);
    expect(JSON.stringify(row)).not.toMatch(/stocked|stocking|hidden_room|lair/);
    // Nobody reads a stocking, so nobody asks for an unread dungeon.
    const unread = { town: 'Hollin', unread: true } as never;
    expect((await refused(alice.client.rollPlayableAdventure(unread))).code).toBe('validation_error');
    expect((await refused(alice.client.rollPlayableAdventure({ town: '' }))).code).toBe('validation_error');
  });

  it('says nothing of what the game service says when a roll fails', async () => {
    const { bxapi } = server.server.ctx;
    const detail = 'The Glazed Vault refers to kiln_wight.';
    const roll = () => refused(alice.client.rollPlayableAdventure({ town: 'Hollin' }));
    const before = await ownIds(alice);
    alice.received.length = 0;
    for (const [status, code] of [
      [422, 'content_invalid'],
      [409, 'version_unsupported'],
    ] as const) {
      const problem = new BxapiProblem(status, { code, detail, status, errors: [{ msg: detail }] }, null);
      // The generator fails, and then the dungeon's storage does.
      vi.spyOn(bxapi, 'post').mockRejectedValueOnce(problem);
      const request = bxapi.request.bind(bxapi);
      const failures = [await roll()];
      vi.spyOn(bxapi, 'request').mockImplementation((method, path, options) =>
        method === 'POST' && path === '/v1/adventures'
          ? Promise.reject(problem)
          : request(method, path, options),
      );
      failures.push(await roll());
      vi.restoreAllMocks();
      for (const failure of failures) {
        expect(failure).toMatchObject({ code: 'content_invalid', reason: 'roll_refused' });
        expect(Object.keys(failure).sort()).toEqual(PROBLEM_MEMBERS);
      }
    }
    // The service's own words for a setting it doesn't have stay out too.
    const unknown = await refused(alice.client.rollPlayableAdventure({ town: 'Hollin', setting: 'kiln' }));
    expect(unknown.reason).toBe('roll_refused');
    expect(Object.keys(unknown).sort()).toEqual(PROBLEM_MEMBERS);
    expect(alice.received.join()).not.toMatch(/Glazed Vault|kiln_wight|must be None/);
    expect(await ownIds(alice)).toEqual(before);
  });

  it('leaves no document behind when a profile goes while a file is being added', async () => {
    const { bxapi } = server.server.ctx;
    const eve = await createUser(server, 'Eve');
    const request = bxapi.request.bind(bxapi);
    let stored = '';
    vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
      const answer = await request<{ id: string }>(method, path, options);
      if (method === 'POST' && path === '/v1/adventures') {
        stored = answer.id;
        await eve.client.deleteMe();
      }
      return answer as never;
    });
    await refused(eve.client.addPlayableAdventure(adventureFile('The Kiln Nobody Kept')));
    vi.restoreAllMocks();
    expect(stored).toMatch(/^adv_/);
    expect(await inBxapi(stored)).toBe(false);
  });

  it('keeps a removed adventure for the game that plays it, and deletes it after', async () => {
    const { ctx } = server.server;
    const { adventure } = await alice.client.addPlayableAdventure(adventureFile('The Kiln Goes Cold'));
    const game = await createGame(alice, adventure.id);
    expect(game).toMatchObject({ name: 'The Kiln Goes Cold', adventure_id: adventure.id });
    await alice.client.removePlayableAdventure(adventure.id);
    expect(await ownIds(alice)).not.toContain(adventure.id);
    expect((await refused(alice.client.getPlayableAdventure(adventure.id))).code).toBe('not_found');
    expect((await refused(alice.client.removePlayableAdventure(adventure.id))).code).toBe('not_found');
    expect((await refused(createGame(alice, adventure.id))).code).toBe('not_found');
    // The hourly cleanup leaves it alone, even with a note to delete it.
    ctx.db.run("INSERT INTO bxapi_garbage (kind, id, added_at) VALUES ('adventure', ?, 'now')", adventure.id);
    await ctx.janitor.sweep();
    expect(await inBxapi(adventure.id)).toBe(true);

    // The game that hadn't started still starts, and its members read the names of its dungeons.
    const character = await createCharacter(alice, 'Wren', 'fighter', 21, game.id);
    await alice.client.addToRoster(game.id, character.id);
    await ctx.game.start(game.id, await alice.client.me(), { adventure_id: adventure.id, game_number: 0 });
    expect((await alice.client.listAdventures(game.id)).items).toMatchObject([
      { id: adventure.id, info: { dungeons: [{ id: 'kiln', name: 'The Hollow Kiln' }] } },
    ]);

    // The same file again is a new adventure.
    const again = await alice.client.addPlayableAdventure(adventureFile('The Kiln Goes Cold'));
    expect(again.added).toBe(true);
    expect(again.adventure.id).not.toBe(adventure.id);

    await alice.client.leaveTable(game.id);
    expect(await inBxapi(adventure.id)).toBe(false);
    expect(ctx.db.get('SELECT 1 FROM personal_adventures WHERE id = ?', adventure.id)).toBeUndefined();
    // With no game, it goes at once.
    await alice.client.removePlayableAdventure(again.adventure.id);
    expect(await inBxapi(again.adventure.id)).toBe(false);
  });

  it('never deletes an adventure that its owner keeps', async () => {
    const { ctx } = server.server;
    const { adventure } = await alice.client.addPlayableAdventure(adventureFile('The Kept Kiln'));
    const game = await createGame(alice, adventure.id);
    await alice.client.leaveTable(game.id);
    ctx.db.run("INSERT INTO bxapi_garbage (kind, id, added_at) VALUES ('adventure', ?, 'now')", adventure.id);
    await ctx.janitor.sweep();
    expect(await inBxapi(adventure.id)).toBe(true);
    expect(await ownIds(alice)).toContain(adventure.id);
  });

  it('tries a deletion again that failed', async () => {
    const { ctx } = server.server;
    const { adventure } = await alice.client.addPlayableAdventure(adventureFile('The Stubborn Kiln'));
    vi.spyOn(ctx.bxapi, 'request').mockRejectedValueOnce(new Error('No answer.'));
    await alice.client.removePlayableAdventure(adventure.id);
    expect(await inBxapi(adventure.id)).toBe(true);
    await ctx.janitor.sweep();
    expect(await inBxapi(adventure.id)).toBe(false);
  });

  it('refuses to remove one of the server’s adventures', async () => {
    const problem = await refused(alice.client.removePlayableAdventure('sample:kiln'));
    expect(problem).toMatchObject({
      code: 'adventure_read_only',
      detail: 'This adventure is included with bxvtt.',
    });
  });

  it('goes with its owner’s profile, except where a friend still plays it', async () => {
    const { ctx } = server.server;
    const cass = await createUser(server, 'Cass');
    const played = (await cass.client.addPlayableAdventure(adventureFile('Played by a friend'))).adventure;
    const alone = (await cass.client.addPlayableAdventure(adventureFile('Played by nobody'))).adventure;
    const game = await createGame(cass, played.id);
    await bob.client.joinTable(game.invite_code);
    await cass.client.deleteMe();
    expect(await inBxapi(alone.id)).toBe(false);
    expect(ctx.db.all('SELECT owner_user_id FROM personal_adventures WHERE id = ?', played.id)).toEqual([
      { owner_user_id: null },
    ]);
    const character = await createCharacter(bob, 'Odo', 'fighter', 24, game.id);
    await bob.client.addToRoster(game.id, character.id);
    const started = await ctx.game.start(game.id, await bob.client.me(), {
      adventure_id: played.id,
      game_number: 0,
    });
    expect(started.adventure_name).toBe('Played by a friend');
    await bob.client.leaveTable(game.id);
    expect(await inBxapi(played.id)).toBe(false);
  });

  it('has a limit for each person, which a file they already have does not count toward', async () => {
    const { quotas } = server.config;
    const dan = await createUser(server, 'Dan');
    const limit = quotas.adventuresPerUser;
    quotas.adventuresPerUser = 1;
    try {
      const first = await dan.client.addPlayableAdventure(adventureFile('The First Kiln'));
      for (const request of [
        dan.client.addPlayableAdventure(adventureFile('The Second Kiln')),
        dan.client.rollPlayableAdventure({ town: 'Hollin' }),
      ]) {
        expect(await refused(request)).toMatchObject({
          code: 'forbidden',
          detail: 'You can keep 1 adventure of your own. Remove one first.',
        });
      }
      expect((await dan.client.addPlayableAdventure(adventureFile('The First Kiln'))).added).toBe(false);
      await dan.client.removePlayableAdventure(first.adventure.id);
      expect((await dan.client.rollPlayableAdventure({ town: 'Hollin' })).source).toBe('rolled');
    } finally {
      quotas.adventuresPerUser = limit;
    }
  });
});

/** A cleric of level 2 plays, because a new cleric has no spell to cast. */
describe('an adventure whose own IDs are the names of the referee’s fields', () => {
  it('plays with no referee, and the check keeps nothing back', async () => {
    const rule = async (path: string) =>
      (await (await fetch(`${BXAPI_URL}/v1/rules/${path}`)).json()) as Record<string, unknown>;
    const file = authoredIdsAdventure({
      crowbar: await rule('equipment/crowbar'),
      protection: await rule('spells/protection_from_evil_c'),
    });
    const document = await readFile(
      new URL('./fixtures/cleric-level-2.character.json', import.meta.url),
      'utf8',
    );
    // The hub throws here when it keeps a message back.
    const server = await startServer();
    try {
      const { ctx } = server.server;
      const alice = await createUser(server, 'Alice');
      const { adventure } = await alice.client.addPlayableAdventure(file);
      const { id } = await alice.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
      const cleric = await ctx.bxapi.request<StoredCharacter>('POST', '/v1/characters/import', {
        rawBody: document,
      });
      ctx.db.run(
        `INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        cleric.id,
        alice.id,
        cleric.name,
        cleric.class_id,
        cleric.level,
        cleric.character.max_hp,
        cleric.created_at,
      );
      await alice.client.addToRoster(id, cleric.id);
      await ctx.game.start(id, await alice.client.me(), {
        adventure_id: adventure.id,
        seed: 3,
        game_number: 0,
      });
      const connection = await connect(server, alice, id);
      const must = async (command: Record<string, unknown>): Promise<GameState> => {
        const result = await alice.client.sendCommand(id, command as never);
        expect(result.rejections, JSON.stringify(command)).toEqual([]);
        return result.game;
      };
      const character_id = 'character-0001';
      await must({ command_type: 'rest', kind: 'night' });
      const prepared = await must({
        command_type: 'prepare_spells',
        character_id,
        selections: [{ spell_id: 'referee' }],
      });
      expect(Object.keys(prepared.view.spell_names ?? {})).toEqual(
        expect.arrayContaining(['referee', 'ledger']),
      );
      expect((await alice.client.getSessionSpell(id, 'referee')).name).toBe('Fair hearing');
      await must({ command_type: 'enter_dungeon', dungeon_id: 'referee_notes' });
      const inside = await must({ command_type: 'move_party', direction: 'east' });
      const taken = await must({
        command_type: 'take_treasure',
        feature_id: viewHere(inside)?.features[0]?.id,
      });
      expect(taken.view.item_names).toMatchObject({ engine_detail: 'brass bell pull' });
      const cast = await must({
        command_type: 'cast_spell',
        character_id,
        spell_id: 'referee',
        mode: prepared.view.spell_modes?.referee?.[0]?.key,
      });
      expect(cast.view.effects.map((effect) => effect.kind)).toContain('referee');

      // Each kind of message that holds the IDs arrives, and so does a page of the feed and a new snapshot.
      const frames = () => connection.messages.map((message) => JSON.stringify(message));
      await waitFor(() => frames().some((text) => text.includes('"kind":"referee"')));
      const entries = frames().filter((text) => text.startsWith('{"type":"feed"'));
      expect(entries.some((text) => text.includes('"engine_detail":"brass bell pull"'))).toBe(true);
      expect(entries.some((text) => text.includes('"dungeons":{"referee_notes":'))).toBe(true);
      expect((await alice.client.getFeed(id, { limit: 100 })).entries.length).toBeGreaterThan(3);
      expect((await alice.client.listEvents(id, { limit: 100 })).events.length).toBeGreaterThan(3);
      const again = await connect(server, alice, id);
      expect(JSON.stringify(again.messages)).toContain('"kind":"referee"');
      again.close();
      connection.close();
    } finally {
      await server.close();
    }
  });
});
