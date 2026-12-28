/**
 * An adventure with a map of the wilderness, which the browser has no screens for. The server still runs the game, says
 * where it stands, and keeps the party's true position from the players.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command, FeedEntry, GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { AdventureDocument } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvent, extendContextWithEvents } from '@bxvtt/shared/text';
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
    expect(alice.received.join()).not.toMatch(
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
    await personalAdventures.refreshInfo({ again: true });
    expect(await own()).toBe(NAME);
    expect(await listing()).toMatchObject({ map_name: NAME });
    // An adventure with no map isn't read again and again.
    const asked = vi.spyOn(server.server.ctx.bxapi, 'get');
    await personalAdventures.refreshInfo({ again: true });
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});

describe('a party that lost its way, at a table with a referee', () => {
  let server: TestServer;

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
    await send(alice, { command_type: 'travel', direction: 'north', forced: false });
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
