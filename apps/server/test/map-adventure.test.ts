/**
 * An adventure with a map of the wilderness, which the browser has no screens for. The server still runs the game, says
 * where it stands, and keeps the party's true position from the players.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command, FeedEntry, GameEntry, GameEvent, GameState } from '@bxvtt/shared/protocol';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import {
  contextFromPlayerView,
  describeEvent,
  describeGameEntry,
  extendContextWithEvents,
  extendContextWithReferee,
} from '@bxvtt/shared/text';
import { BxapiUnreachable } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  received,
  startServer,
} from './helpers';

const marshText = () => readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8');

describe('the name of the map in a list of adventures', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let marsh: AdventureDocument;

  beforeAll(async () => {
    const text = await marshText();
    server = await startServer({}, { 'marsh.json': text });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    marsh = AdventureDocument.parse(JSON.parse(text));
  });

  afterAll(async () => {
    await server.close();
  });

  const NAME = 'The Grey Marsh';
  /** The name in each adventure of a referee's list, by ID. */
  const namesFor = async (user: TestUser, tableId: string) =>
    Object.fromEntries(
      (await user.client.listAdventures(tableId)).items.map((item) => [item.id, item.map_name]),
    );

  it("is in a referee's list, for a sample and an uploaded file, and null for an adventure with no map", async () => {
    const tableId = (await createTable(referee, [])).id;
    const uploaded = await referee.client.uploadAdventure(tableId, marsh);
    expect(uploaded.map_name).toBe(NAME);
    expect(await namesFor(referee, tableId)).toEqual({
      'builtin-barrow': null,
      'sample:marsh': NAME,
      [uploaded.id]: NAME,
    });
    const rolled = await referee.client.rollDungeon(tableId, { town: 'Hollin', unread: true });
    expect(rolled).toMatchObject({ source: 'rolled', map_name: null });
  });

  it("is in the list of a game, from the game's own copy of the adventure", async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const { id } = await referee.client.uploadAdventure(tableId, marsh);
    const { view } = await referee.client.startGame(tableId, { adventure_id: id, seed: 11 });
    // The player view names the map too, before the party sets out.
    expect(view.travel?.chart.name).toBe(NAME);
    expect(await namesFor(alice, tableId)).toEqual({ [id]: NAME });
    await referee.client.deleteAdventure(tableId, id);
    expect(await namesFor(alice, tableId)).toEqual({ [id]: NAME });
    expect(await namesFor(referee, tableId)).toMatchObject({ [id]: NAME });
  });

  it('is in the list and the page of an adventure for a game with no referee, with nothing else of the map', async () => {
    alice.received.length = 0;
    const { adventure } = await alice.client.addPlayableAdventure(marsh);
    expect(adventure.map_name).toBe(NAME);
    const { items } = await alice.client.listPlayableAdventures();
    expect(Object.fromEntries(items.map((item) => [item.id, item.map_name]))).toEqual({
      [adventure.id]: NAME,
      'builtin-barrow': null,
      'sample:marsh': NAME,
    });
    for (const id of [adventure.id, 'sample:marsh'])
      expect(await alice.client.getPlayableAdventure(id)).toMatchObject({ map_name: NAME });
    // An ID and a time can have any digits, so only the other fields have to be free of the map.
    const said = (value: unknown): unknown[] =>
      Array.isArray(value)
        ? value.flatMap(said)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, field]) =>
              key === 'id' || key.endsWith('_at') ? [key] : [key, ...said(field)],
            )
          : [value];
    const listed = said(alice.received.map((text) => JSON.parse(text) as unknown));
    expect(listed).toContain(NAME);
    expect(listed.join('\n')).not.toMatch(
      /dungeon|Long Hall|Sunken Vault|Crypt of Names|Heron Stone|region|placement|swamp|0\d0\d/,
    );
  });

  it('comes to a copy that an earlier bxvtt stored once the server reads the adventure again', async () => {
    const { db, personalAdventures } = server.server.ctx;
    const tableId = (await createTable(referee, [])).id;
    const { id } = await referee.client.uploadAdventure(tableId, marsh);
    // The same person's same file is the adventure from before.
    const { adventure } = await alice.client.addPlayableAdventure(marsh);
    const own = async () => (await alice.client.getPlayableAdventure(adventure.id)).map_name;
    const listing = async () =>
      (await referee.client.listAdventures(tableId)).items.find((item) => item.id === id);
    const forget = (table: string, key: string) =>
      db.run(`UPDATE ${table} SET info_json = json_remove(info_json, '$.map_name') WHERE id = ?`, key);
    forget('personal_adventures', adventure.id);
    expect(await own()).toBeNull();
    // The copy still lists the dungeons, because its other fields are current.
    forget('adventures', id);
    const refresh = vi.spyOn(personalAdventures, 'refreshInfo').mockResolvedValue();
    try {
      expect(await listing()).toMatchObject({
        map_name: null,
        info: { dungeons: [{ name: 'The Long Hall' }] },
      });
    } finally {
      refresh.mockRestore();
    }
    // The server stores a sample's info once a game plays it.
    const { id: playedId } = await createTable(referee, [alice]);
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, playedId);
    await alice.client.addToRoster(playedId, wren.id);
    await referee.client.startGame(playedId, { adventure_id: 'sample:marsh', seed: 11 });
    // A page of a sample keeps the list of the server's own adventures in memory for a few seconds.
    const { client } = alice;
    const sample = async () => (await client.getPlayableAdventure('sample:marsh')).map_name;
    db.run(
      "UPDATE samples SET info_json = json_remove(info_json, '$.map_name') WHERE file_name = 'marsh.json'",
    );
    personalAdventures['includedList'] = null;
    expect(await sample()).toBeNull();
    await personalAdventures.refreshInfo({ again: true });
    expect(await own()).toBe(NAME);
    expect(await sample()).toBe(NAME);
    expect(await listing()).toMatchObject({ map_name: NAME });
    // An adventure with no map isn't read again and again.
    const asked = vi.spyOn(server.server.ctx.bxapi, 'get');
    await personalAdventures.refreshInfo({ again: true });
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});

describe("a list of adventures while bxapi can't give one built-in's document", () => {
  const BARROW = 'builtin-barrow';
  /** A server that has read nothing, whose requests for the barrow's document go through `answer`. */
  const start = async (answer: (read: () => Promise<unknown>) => Promise<unknown>) => {
    const server = await startServer({}, { 'marsh.json': await marshText() });
    const { bxapi } = server.server.ctx;
    const get = bxapi.get.bind(bxapi);
    let reads = 0;
    vi.spyOn(bxapi, 'get').mockImplementation(((path: string, ...rest: []) => {
      if (path !== `/v1/adventures/${BARROW}/parsed`) return get(path, ...rest);
      reads += 1;
      return answer(() => get(path, ...rest));
    }) as typeof bxapi.get);
    const referee = await createUser(server, 'Rhea');
    const tableId = (await createTable(referee, [])).id;
    const lists = async () => ({
      table: (await referee.client.listAdventures(tableId)).items,
      own: (await referee.client.listPlayableAdventures()).items,
    });
    return { server, referee, tableId, lists, reads: () => reads };
  };
  const names = (items: ReadonlyArray<{ id: string; map_name: string | null }>) =>
    Object.fromEntries(items.map((item) => [item.id, item.map_name]));
  const ALL = { [BARROW]: null, 'sample:marsh': 'The Grey Marsh' };

  it('has every adventure when the document fails, and asks once a minute', async () => {
    const { server, lists, reads } = await start(() =>
      Promise.reject(new BxapiUnreachable('No answer.', false)),
    );
    try {
      const { table, own } = await lists();
      expect(names(table)).toEqual(ALL);
      expect(names(own)).toEqual(ALL);
      expect(table.find(({ id }) => id === BARROW)).not.toHaveProperty('referee_text');
      expect(table.find(({ id }) => id === 'sample:marsh')).toHaveProperty('referee_text');
      expect(reads()).toBe(1);
    } finally {
      await server.close();
    }
  });

  it('has every adventure when the document is slow, with the counts of the others, and reads it once', async () => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { server, referee, tableId, lists, reads } = await start((read) => released.then(read));
    try {
      // An upload whose document the server has to read again, as after a restart.
      const { id } = await referee.client.uploadAdventure(
        tableId,
        JSON.parse(await marshText()) as AdventureDocument,
      );
      const { adventures } = server.server.ctx;
      adventures['facts'].delete(id);
      adventures['documents'].delete(id);
      const all = { ...ALL, [id]: 'The Grey Marsh' };
      const started = Date.now();
      const { table } = await lists();
      // Each list waits for the document for two seconds.
      expect(Date.now() - started).toBeLessThan(6_000);
      expect(names(table)).toEqual(all);
      const counted = (key: string) => table.find((item) => item.id === key)?.referee_text;
      expect(counted(id)).toBeDefined();
      expect(counted('sample:marsh')).toBeDefined();
      expect(counted(BARROW)).toBeUndefined();
      release();
      await expect
        .poll(async () => (await lists()).table.find(({ id }) => id === BARROW))
        .toHaveProperty('referee_text');
      expect(reads()).toBe(1);
    } finally {
      release();
      await server.close();
    }
  });
});

describe('a party that lost its way, at a table with a referee', () => {
  let server: TestServer;

  it('moves to the grid while its second group is still on the way', async () => {
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true } },
    });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    await alice.client.sendCommand(tableId, { command_type: 'set_out' });
    let { game } = await alice.client.sendCommand(tableId, { command_type: 'travel', direction: 'south' });
    // The party waits, so the groups come to it.
    for (let round = 0; round < 5 && game.mode === 'battle'; round += 1)
      ({ game } = await referee.client.resolveRound(tableId, true));
    expect(game).toMatchObject({
      mode: 'tactical',
      view: {
        encounter: {
          groups: [
            { label: 'bandit', count: 2, approaching: false },
            { label: 'wolf', count: 2, approaching: true },
          ],
        },
      },
    });
  });

  beforeAll(async () => {
    server = await startServer({}, { 'marsh.json': await marshText() });
  });

  afterAll(async () => {
    await server.close();
  });

  it('is lost to the referee alone, from the first march to the correction', async () => {
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const players = await connect(server, alice, tableId);
    const referees = await connect(server, referee, tableId);
    await referee.client.startGame(tableId, {
      adventure_id: 'sample:marsh',
      seed: 13,
    });
    const send = async (user: TestUser, command: Command) => {
      await user.client.getGame(tableId);
      const result = await user.client.sendCommand(tableId, command);
      expect(result.rejections, JSON.stringify(command)).toEqual([]);
      return result;
    };
    await send(alice, { command_type: 'set_out' });
    const marched = await send(alice, { command_type: 'travel', direction: 'north', forced: false });
    const lost = (await referee.client.getGame(tableId)).referee?.journey;
    expect(lost?.reckoned).toBe('0403');
    expect(lost?.at).not.toBe('0403');
    const { view } = await alice.client.getGame(tableId);
    expect(view.travel?.at).toBe('0403');
    await alice.client.getFeed(tableId, { limit: 100 });
    await alice.client.listAdventures(tableId);
    await expect(alice.client.getAdventureDocument(tableId)).rejects.toMatchObject({
      problem: { code: 'referee_required' },
    });
    const again = await connect(server, alice, tableId);
    const corrected = await send(referee, {
      command_type: 'place_party',
      location: { kind: 'wilderness' },
      hex: '0503',
    });
    expect(corrected.events.map(({ event_type }) => event_type)).toContain('bearings_found');
    const isCorrection = ({ entry }: { entry: FeedEntry }) =>
      entry.kind === 'game' && entry.events.some(({ event_type }) => event_type === 'bearings_found');
    for (const socket of [players, referees, again]) await received(socket, 'feed', isCorrection);
    // The server sends the game after the entry, and its revision is the last thing that each socket hears of.
    const { revision } = corrected.game;
    for (const socket of [players, referees, again])
      await received(socket, 'game', ({ game }) => game?.revision === revision);

    // Each role heard of the march with the position that it may know.
    const onMarch = ({ game }: { game: GameState | null }) => game?.revision === marched.game.revision;
    const seen = {
      players: await received(players, 'game', onMarch),
      referees: await received(referees, 'game', onMarch),
      again: await received(again, 'snapshot', onMarch),
    };
    expect(seen.referees.game?.referee?.journey).toMatchObject({ at: lost?.at, reckoned: '0403' });
    expect(seen.referees.game?.view.travel?.at).toBe('0403');
    for (const game of [seen.players.game, seen.again.game]) {
      expect(game?.view.travel?.at).toBe('0403');
      expect(game?.referee).toBeNull();
    }

    // The referee's own messages have what the players' never do, so the check below looks for the right words.
    const secret = findRefereeData(referees.messages.map((message) => JSON.stringify(message))).join();
    expect(secret).toContain('"visibility":"referee');
    expect(secret).toContain('"journey":{');
    expect(
      findRefereeData([JSON.stringify(await referee.client.getAdventureDocument(tableId))]).join(),
    ).toMatch(/"region":\{[^]*"placement":\{/);
    const texts = [...players.messages, ...again.messages].map((message) => JSON.stringify(message));
    expect(findRefereeData([...alice.received, ...texts])).toEqual([]);
    for (const socket of [players, referees, again]) socket.close();
  });
});

describe('a game on a map', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;

  const send = async (command: Command) => {
    const result = await alice.client.sendCommand(tableId, command);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result;
  };

  beforeAll(async () => {
    server = await startServer({}, { 'marsh.json': await marshText() });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
  });

  afterAll(async () => {
    await server.close();
  });

  it('names no dungeon that the party has to find, from a list that an older bxapi made', async () => {
    const { db, bxapi, personalAdventures } = server.server.ctx;
    // The lobby of another table lists the adventure from the stored copy, and a game never does.
    const { id: lobbyId } = await createTable(referee, []);
    const names = async (user: TestUser, id: string) => {
      const { items } = await user.client.listAdventures(id);
      const listing = items.find((item) => item.id === 'sample:marsh');
      return listing?.info.dungeons.map((dungeon) => dungeon.name);
    };
    expect(await names(referee, lobbyId)).toEqual(['The Long Hall']);
    const all = ['The Long Hall', 'The Sunken Vault', 'The Crypt of Names'];
    const listed = JSON.stringify(all.map((name, index) => ({ id: `dungeon-${index}`, name })));
    // bxapi 0.25.1 listed every dungeon of an adventure with a map.
    db.run(
      `UPDATE samples SET info_json =
         json_set(json_remove(info_json, '$.info_version'), '$.dungeons', json(?)) WHERE file_name = 'marsh.json'`,
      listed,
    );
    const away = vi.spyOn(bxapi, 'request').mockRejectedValue(new BxapiUnreachable('No answer.', false));
    try {
      expect(await names(referee, lobbyId)).toEqual([]);
      // The game's own chart is in the view that the server holds.
      expect(await names(alice, tableId)).toEqual(['The Long Hall']);
    } finally {
      away.mockRestore();
    }
    expect(await names(alice, tableId)).toEqual(['The Long Hall']);
    await personalAdventures.refreshInfo({ again: true });
    expect(await names(referee, lobbyId)).toEqual(['The Long Hall']);
  });

  it('goes by road from town, and says so to everyone', async () => {
    const refused = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'hall',
    });
    expect(refused.rejections.map(({ code }) => code)).toEqual(['travel.map.use_road']);
    const { game } = await send({ command_type: 'set_out' });
    expect(game).toMatchObject({
      mode: 'traveling',
      ended: false,
      view: { location: { kind: 'wilderness' } },
    });
    expect(game.view.travel?.chart.name).toBe('The Grey Marsh');
    expect(await alice.client.getTable(tableId)).toMatchObject({ game: { mode: 'traveling' } });
    // The entry keeps the town's name, because the view that follows a later visit names another town.
    for (const { client } of [alice, referee]) {
      const { entries } = await client.getFeed(tableId, { limit: 100 });
      const departure = entries.findLast(
        (entry) => entry.kind === 'game' && entry.command_type === 'set_out',
      );
      expect(departure).toMatchObject({ names: { towns: { '0404': 'Alder' } } });
    }
  });

  it("tells a player where the party believes it is, and the referee where it's gone", async () => {
    await send({ command_type: 'travel', direction: 'north', forced: false });
    const mine = await alice.client.getGame(tableId);
    expect(mine.referee).toBeNull();
    expect(mine.view).not.toHaveProperty('journey');
    const theirs = await referee.client.getGame(tableId);
    expect(theirs.referee?.journey?.setting).toBe('marsh');
  });

  it('has a sentence for each thing that happened on the way', async () => {
    const { entries } = await referee.client.getFeed(tableId, { limit: 100 });
    const { view } = await referee.client.getGame(tableId);
    const events = entries
      .filter((entry): entry is GameEntry => entry.kind === 'game')
      .flatMap((entry) => entry.events as GameEvent[]);
    expect(events.map((event) => event.event_type)).toEqual(
      expect.arrayContaining(['location_entered', 'march_ended']),
    );
    const context = extendContextWithEvents(contextFromPlayerView(view), events);
    for (const event of events)
      expect(describeEvent(event, context)?.text, event.code).not.toMatch(/undefined|_/);
  });

  it('labels the saves in a dungeon that the party found with its name', async () => {
    const inVault = {
      kind: 'dungeon',
      dungeon_id: 'vault',
      level_number: 1,
      position: [0, 0],
      facing: 'north',
    } as const;
    await referee.client.sendCommand(tableId, { command_type: 'place_party', location: inVault });
    const { id } = await referee.client.createSave(tableId);
    const labels = async () => (await referee.client.listSaves(tableId)).items.map(({ label }) => label);
    expect(await labels()).toEqual(
      expect.arrayContaining(['Autosave: Entered the Sunken Vault', 'In the Sunken Vault, level 1']),
    );
    await referee.client.restoreSave(tableId, id);
    expect((await referee.client.createSave(tableId)).label).toBe('In the Sunken Vault, level 1');
    // Alice's client has to know of the restored game before it sends a command to it.
    await alice.client.getGame(tableId);
  });

  it('keeps a party that stands in the adventure, back in town and with its expedition over', async () => {
    const town = { kind: 'town', town_id: 'alder' } as const;
    const place = { command_type: 'place_party', location: town, ends_expedition: true } as const;
    const { revision } = await referee.client.getGame(tableId);
    await expect(referee.client.sendCommand(tableId, place)).rejects.toMatchObject({
      problem: { code: 'validation_error' },
    });
    await referee.client.sendCommand(tableId, place, revision);
    for (const { client } of [alice, referee])
      await expect(client.sendCommand(tableId, { command_type: 'leave_adventure' })).rejects.toMatchObject({
        problem: { code: 'forbidden' },
      });
    const game = await alice.client.getGame(tableId);
    expect(game).toMatchObject({ mode: 'town', ended: false, view: { expedition_open: false } });
  });
});

describe('a character who waits in one of two towns', () => {
  let server: TestServer;

  beforeAll(async () => {
    const marsh = AdventureDocument.parse(JSON.parse(await marshText()));
    const { setting } = marsh.payload as {
      setting: { towns: { id: string; at: string; town: { name: string } }[] };
    };
    const [alder] = setting.towns;
    if (alder === undefined) throw new Error('The marsh has no town.');
    setting.towns = [
      { ...alder, id: 'alder', town: { ...alder.town, name: 'Alder' } },
      { ...alder, id: 'tarn', at: '0202', town: { ...alder.town, name: 'Tarn' } },
    ];
    server = await startServer({}, { 'marsh.json': JSON.stringify(marsh) });
  });

  afterAll(async () => {
    await server.close();
  });

  it('waits there in the story of both roles after the party moves, a save is restored, and the page reloads', async () => {
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    for (const [name, seed] of [
      ['Wren', 21],
      ['Osric', 24],
    ] as const) {
      const { id } = await createCharacter(alice, name, 'fighter', seed, tableId);
      await alice.client.addToRoster(tableId, id);
    }
    const { view } = await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    const osric = view.party.find(({ name }) => name === 'Osric')?.id ?? '';
    const send = async (command: Command) => {
      const { rejections } = await referee.client.sendCommand(tableId, command);
      expect(rejections).toEqual([]);
    };
    const goTo = (town_id: string) =>
      send({ command_type: 'place_party', location: { kind: 'town', town_id } });
    /** Every line of the story that names a town, as each role reads it now with nothing kept from before. */
    const story = () =>
      Promise.all(
        [alice, referee].map(async ({ client }) => {
          const game = await client.getGame(tableId);
          const base = contextFromPlayerView(game.view);
          const adventure = game.referee ? await client.getAdventureDocument(tableId) : undefined;
          const ctx = adventure === undefined ? base : extendContextWithReferee(base, { adventure });
          const { entries } = await client.getFeed(tableId, { limit: 100 });
          const lines = entries
            .filter((entry): entry is GameEntry => entry.kind === 'game')
            .flatMap((entry) => describeGameEntry(entry, ctx, { only: 'player' }))
            .map(({ text }) => text);
          return { town: ctx.townName, lines: lines.filter((text) => /Alder|Tarn|Anytown/.test(text)) };
        }),
      );
    const both = (town: string, ...lines: string[]) => [
      { town, lines },
      { town, lines },
    ];

    await send({ command_type: 'leave_behind', character_id: osric });
    const waits = 'Osric waits in Alder.';
    expect(await story()).toEqual(both('Alder', waits));
    const { id: save } = await referee.client.createSave(tableId);
    await goTo('tarn');
    const arrives = 'The party arrives in Tarn.';
    expect(await story()).toEqual(both('Tarn', waits, arrives));
    await referee.client.restoreSave(tableId, save);
    expect(await story()).toEqual(both('Alder', waits, arrives));
  });
});

describe('a fight on a hex', () => {
  let server: TestServer;

  it('has a save from before the march that led to it, which puts the party back on the last hex', async () => {
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    const before = await alice.client.sendCommand(tableId, { command_type: 'set_out' });
    const { game } = await alice.client.sendCommand(tableId, { command_type: 'travel', direction: 'south' });
    expect(game).toMatchObject({ mode: 'battle', view: { travel: { at: '0405' } } });

    const saves = (await referee.client.listSaves(tableId)).items;
    const save = saves.find(({ label }) => label === 'Autosave: Before the battle');
    if (save === undefined) throw new Error(`The saves are ${saves.map(({ label }) => label).join(', ')}.`);
    expect(save).toMatchObject({ mode: 'traveling', clock: { rounds: before.game.view.clock_rounds } });
    await referee.client.restoreSave(tableId, save.id);
    expect(await alice.client.getGame(tableId)).toMatchObject({
      mode: 'traveling',
      view: { travel: { at: '0404' }, encounter: null },
    });
  });

  beforeAll(async () => {
    server = await startServer({}, { 'marsh.json': await marshText() });
  });

  afterAll(async () => {
    await server.close();
  });

  it("says in both copies of the feed when it moves to the grid, and gives each game's orders its session", async () => {
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const tableId = (await createTable(referee, [alice])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true } },
    });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const players = await connect(server, alice, tableId);
    await referee.client.startGame(tableId, { adventure_id: 'sample:marsh', seed: 11 });
    const send = async (command: Command) => {
      const result = await referee.client.sendCommand(tableId, command);
      expect(result.rejections, JSON.stringify(command)).toEqual([]);
      return result;
    };
    await send({ command_type: 'set_out' });
    let { game } = await send({
      command_type: 'spawn_monsters',
      template_id: 'skeleton',
      count_fixed: 2,
      distance_feet: 300,
      stance: 'attacks',
    });
    expect(game.mode).toBe('battle');
    for (let round = 1; round <= 12 && game.mode === 'battle'; round += 1) {
      const resolved = await referee.client.resolveRound(tableId, true);
      expect(resolved.accepted).toBe(true);
      ({ game } = resolved);
    }
    expect(game).toMatchObject({ mode: 'tactical', view: { encounter: { in_battle: true } } });

    const entryOf = async (user: TestUser, revision: number) => {
      const { entries } = await user.client.getFeed(tableId, { limit: 100 });
      return entries.find(
        (entry): entry is GameEntry => entry.kind === 'game' && entry.revision === revision,
      );
    };
    const kinds = (entry: GameEntry | undefined) => entry?.events.map(({ event_type }) => event_type) ?? [];
    for (const user of [alice, referee]) {
      const moved = await entryOf(user, game.revision);
      expect(moved?.mode_change).toEqual({ from: 'battle', to: 'tactical' });
      // The round by range comes before the battlefield, so a board can play it up to there.
      expect(kinds(moved)).toContain('battle_round');
      expect(kinds(moved).indexOf('battle_round')).toBeLessThan(kinds(moved).indexOf('battlefield_set'));
      expect(await entryOf(user, game.revision - 1)).not.toHaveProperty('mode_change');
    }

    // The entry comes first, then the game, then the orders for that game.
    const { revision } = game;
    await received(players, 'tactical', ({ tactical }) => tactical?.revision === revision);
    const place = (type: string, at: (message: (typeof players.messages)[number]) => boolean) =>
      players.messages.findIndex((message) => message.type === type && at(message));
    const order = [
      place('feed', (m) => m.type === 'feed' && m.entry.kind === 'game' && m.entry.revision === revision),
      place('game', (m) => m.type === 'game' && m.game?.revision === revision),
      place('tactical', (m) => m.type === 'tactical' && m.tactical?.revision === revision),
    ];
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(await alice.client.getTactical(tableId)).toMatchObject({
      active: true,
      session_id: game.session_id,
      revision,
    });
    const texts = players.messages.map((message) => JSON.stringify(message));
    expect(findRefereeData([...alice.received, ...texts])).toEqual([]);

    // A restored save of the same fight is another game, and its orders say so.
    const save = await referee.client.createSave(tableId);
    await referee.client.restoreSave(tableId, save.id);
    const restored = await alice.client.getGame(tableId);
    expect(restored).toMatchObject({ mode: 'tactical' });
    expect(restored.session_id).not.toBe(game.session_id);
    expect(await alice.client.getTactical(tableId)).toMatchObject({
      session_id: restored.session_id,
      revision: restored.revision,
    });
    players.close();
  });
});
