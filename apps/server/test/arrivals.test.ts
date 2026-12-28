import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import type { Arrival, FeedEntry, GameEntry, GameState, SystemEntry } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startServer,
  hearing,
} from './helpers';

/**
 * A small adventure with a dungeon and two levels that have names and texts for the players, one room on each, and
 * a third level that no way leads to. The referee text in it, and the third level's text, start with
 * `REFEREE-ONLY`.
 */
const FIXTURE = new URL('fixtures/arrivals.adventure.json', import.meta.url);

/** The texts the fixture gives the players, as its author wrote them. */
const KILN = {
  id: 'kiln',
  name: 'The Kiln Steps',
  description: "Brick steps lead down from the kiln's cold mouth into the hill.",
};
const ASH_GALLERY = {
  dungeon_id: 'kiln',
  level_number: 1,
  name: 'The Ash Gallery',
  description: 'Grey ash lies ankle deep along a low gallery.',
};
const CINDER_VAULT = {
  dungeon_id: 'kiln',
  level_number: 2,
  name: 'The Cinder Vault',
  description: 'The air is hot, and cinders crunch underfoot.',
};

/** The arrival when the party walks in from town. */
const DUNGEON_ARRIVAL: Arrival = { dungeon: KILN, level: ASH_GALLERY, area_id: null };
/** The arrival when the party first takes the stairs down. */
const LEVEL_ARRIVAL: Arrival = { dungeon: null, level: CINDER_VAULT, area_id: null };

/** Text that only a referee may read, and the name of the level that the party never reaches. */
const SECRET_MARKERS = ['REFEREE-ONLY', 'The Sealed Deep'];

/** The game entries of a user's feed, oldest first. */
async function gameEntries(user: TestUser, tableId: string): Promise<GameEntry[]> {
  const page = await user.client.getFeed(tableId, { limit: 200 });
  return page.entries.filter((entry): entry is GameEntry => entry.kind === 'game');
}

/** The newest game entry of a user's feed. */
async function newest(user: TestUser, tableId: string): Promise<GameEntry> {
  const entry = (await gameEntries(user, tableId)).at(-1);
  if (entry === undefined) throw new Error('The feed has no game entry.');
  return entry;
}

/** Points a user's client at a new server, still recording each response body in `received`. */
function reconnectClient(user: TestUser, server: TestServer): void {
  const recordingFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    user.received.push(await response.clone().text());
    return response;
  };
  user.client = hearing(
    server,
    new BxvttClient({ baseUrl: server.url, token: user.token, fetch: recordingFetch }),
  );
}

/** Checks that the arrival the server holds is the one it would read back from the feed on a reload. */
function expectLoadMatchesLive(server: TestServer, tableId: string, step: string): void {
  const arrivals = server.server.ctx.game.arrivals(tableId);
  expect(arrivals, step).toBeDefined();
  expect(arrivals?.stored, step).toEqual(arrivals?.live);
}

/** Whether an entry's player events include a move to a place (`location_entered`). */
function entersPlace(entry: GameEntry): boolean {
  return entry.events.some((event) => event.event_type === 'location_entered');
}

describe('first arrivals and level names', () => {
  let dataDir: string;
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let inviteCode: string;
  let adventureId: string;
  let saveId: string;
  /** The entries' arrivals and level names as each role first read them, by `seq`, for the old-entry test. */
  const seen = new Map<number, { player: GameEntry; referee: GameEntry }>();
  const sockets: TestConnection[] = [];

  /** Sends a command as Alice and returns the newest entry in both copies, checking that they agree. */
  async function act(command: Record<string, unknown>, by: TestUser = alice) {
    const result = await by.client.sendCommand(tableId, { command_type: 'move_party', ...command });
    expect(result.accepted, JSON.stringify(result.rejections)).toBe(true);
    const player = await newest(alice, tableId);
    const forReferee = await newest(referee, tableId);
    expect(forReferee.seq).toBe(player.seq);
    // Both copies carry the same arrival, and the same name for each level both name.
    expect(forReferee.arrival).toEqual(player.arrival);
    for (const [key, name] of Object.entries(player.names?.levels ?? {})) {
      expect(forReferee.names?.levels?.[key]).toBe(name);
    }
    seen.set(player.seq, { player, referee: forReferee });
    const playerGame = await alice.client.getGame(tableId);
    const refereeGame = await referee.client.getGame(tableId);
    expect(refereeGame.arrival).toEqual(playerGame.arrival);
    expectLoadMatchesLive(server, tableId, JSON.stringify(command));
    return { player, referee: forReferee, game: playerGame };
  }

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-arrivals-'));
    server = await startServer({ dataDir });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    const table = await createTable(referee, [alice], 'Kiln');
    tableId = table.id;
    inviteCode = table.invite_code;
    const character = await createCharacter(alice, 'Wren', 'fighter', 41, tableId);
    await alice.client.addToRoster(tableId, character.id);
    const document = JSON.parse(await readFile(FIXTURE, 'utf8')) as { kind: string };
    adventureId = (await referee.client.uploadAdventure(tableId, document)).id;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("puts the adventure's text for the players on the start line", async () => {
    const game = await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 5 });
    expect(game.arrival).toBeNull();
    const page = await alice.client.getFeed(tableId);
    const started = page.entries.find(
      (entry: FeedEntry): entry is SystemEntry => entry.kind === 'system' && entry.code === 'game_started',
    );
    expect(started?.params.adventure_description).toBe(game.view.adventure_description);
    expect(started?.params.adventure_description).toBe(
      'Smoke still rises from the old brick kiln on the hill, though nobody has fired it in years.',
    );
  });

  it('records a first arrival at a dungeon and its level, and states it in the game state', async () => {
    const { player, game } = await act({ command_type: 'enter_dungeon', dungeon_id: 'kiln' });
    expect(player.arrival).toEqual(DUNGEON_ARRIVAL);
    expect(player.names?.levels).toEqual({ 'kiln:1': 'The Ash Gallery' });
    expect(game.arrival).toEqual(DUNGEON_ARRIVAL);
    // The level below has a name, and nobody reads it before the party gets there.
    for (const user of [alice, referee]) {
      const texts = [
        JSON.stringify(await user.client.getFeed(tableId, { limit: 200 })),
        JSON.stringify((await user.client.getGame(tableId)).arrival),
      ];
      for (const text of texts) expect(text).not.toContain('The Cinder Vault');
    }
  });

  it('keeps the arrival while the party walks outside every room of the level', async () => {
    const { player, game } = await act({ direction: 'east' });
    expect(player.arrival).toBeUndefined();
    expect(game.arrival).toEqual(DUNGEON_ARRIVAL);
    saveId = (await referee.client.createSave(tableId, 'In the ash gallery')).id;
  });

  it('gives a late joiner and a reload the same arrival', async () => {
    const bob = await createUser(server, 'Bob');
    await bob.client.joinTable(inviteCode);
    const ws = await connect(server, bob, tableId);
    sockets.push(ws);
    const snapshot = ws.messages.find((message) => message.type === 'snapshot');
    expect(snapshot?.type === 'snapshot' ? snapshot.game?.arrival : undefined).toEqual(DUNGEON_ARRIVAL);

    // A fresh server on the same data reads the arrival back from the feed.
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    for (const user of [referee, alice]) reconnectClient(user, server);
    expect((await alice.client.getGame(tableId)).arrival).toEqual(DUNGEON_ARRIVAL);
    expect((await referee.client.getGame(tableId)).arrival).toEqual(DUNGEON_ARRIVAL);
  });

  it('records a first visit to a room, which ends the arrival', async () => {
    const { player, game } = await act({ direction: 'east' });
    expect(player.arrival).toEqual({ dungeon: null, level: null, area_id: 'ash_room' });
    expect(player.names?.levels).toEqual({ 'kiln:1': 'The Ash Gallery' });
    expect(game.arrival).toBeNull();
  });

  it('records a first arrival at a level', async () => {
    await act({ direction: 'east' });
    const { player, game } = await act({ command_type: 'use_stairs' });
    expect(player.arrival).toEqual(LEVEL_ARRIVAL);
    expect(player.names?.levels?.['kiln:2']).toBe('The Cinder Vault');
    expect(game.arrival).toEqual(LEVEL_ARRIVAL);
  });

  it('records no arrival for a return, and a return ends the arrival', async () => {
    const back = await act({ command_type: 'use_stairs' });
    expect(entersPlace(back.player)).toBe(true);
    expect(back.player.arrival).toBeUndefined();
    expect(back.player.names?.levels).toEqual({ 'kiln:1': 'The Ash Gallery' });
    expect(back.game.arrival).toBeNull();

    const room = await act({ direction: 'west' });
    expect(entersPlace(room.player)).toBe(true);
    expect(room.player.arrival).toBeUndefined();

    await act({ direction: 'west' });
    await act({ direction: 'west' });
    await act({ command_type: 'travel_to_town' });
    const again = await act({ command_type: 'enter_dungeon', dungeon_id: 'kiln' });
    expect(again.player.arrival).toBeUndefined();
    expect(again.game.arrival).toBeNull();
    // The reload finds no arrival either: the newest move is a return.
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    for (const user of [referee, alice]) reconnectClient(user, server);
    expect((await alice.client.getGame(tableId)).arrival).toBeNull();
  });

  it("names no level that the party hasn't reached, in either copy", async () => {
    // A referee's change to a door on the third level, which no way leads to. bxapi's door event names no level, so
    // this checks only that the entry and the feeds hold no trace of the level. `src/game/arrivals.test.ts` is the
    // evidence that an event naming a level the party hasn't reached gives it no name in either copy.
    const result = await referee.client.sendCommand(tableId, {
      command_type: 'set_door_state',
      dungeon_id: 'kiln',
      level_number: 3,
      x: 1,
      y: 0,
      direction: 'west',
      open: true,
    });
    expect(result.accepted, JSON.stringify(result.rejections)).toBe(true);
    const entry = await newest(referee, tableId);
    expect(entry.visibility).toBe('referees');
    expect(entry.names?.levels).toEqual({});
    expect(entry.arrival).toBeUndefined();

    for (const user of [alice, referee]) {
      const feed = JSON.stringify(await user.client.getFeed(tableId, { limit: 200 }));
      for (const marker of SECRET_MARKERS) expect(feed).not.toContain(marker);
      expect(feed).not.toContain('"kiln:3"');
    }
    const game = await alice.client.getGame(tableId);
    expect(game.view.explored.some((level) => level.level_number === 3)).toBe(false);
    expect(findRefereeData(alice.received, SECRET_MARKERS)).toEqual([]);
  });

  it('fills in level names for an older entry of the current game, but no arrival', async () => {
    for (const column of ['data_json', 'referee_json']) {
      server.server.ctx.db.run(
        `UPDATE feed SET ${column} = json_remove(${column}, '$.names.levels')
         WHERE table_id = ? AND kind = 'game'`,
        tableId,
      );
    }
    const player = await gameEntries(alice, tableId);
    const forReferee = await gameEntries(referee, tableId);
    // The first trip into the dungeon names its level again, from the view the server holds (ruling 73).
    const firstEntry = player.find((entry) => entry.command_type === 'enter_dungeon');
    expect(firstEntry?.names?.levels).toEqual({ 'kiln:1': 'The Ash Gallery' });
    for (const [seq, recorded] of seen) {
      const filled = player.find((entry) => entry.seq === seq);
      expect(filled?.names?.levels).toEqual(recorded.player.names?.levels);
      expect(filled?.arrival).toEqual(recorded.player.arrival);
      expect(forReferee.find((entry) => entry.seq === seq)?.names?.levels).toEqual(
        recorded.referee.names?.levels,
      );
    }
    // An entry stored before the server recorded arrivals has none, and the server doesn't make one up.
    const first = [...seen.keys()][0] ?? 0;
    const stored = server.server.ctx.db.get('SELECT data_json, referee_json FROM feed WHERE seq = ?', first);
    server.server.ctx.db.run(
      `UPDATE feed SET data_json = json_remove(data_json, '$.arrival'),
         referee_json = json_remove(referee_json, '$.arrival') WHERE seq = ?`,
      first,
    );
    expect((await gameEntries(alice, tableId)).find((entry) => entry.seq === first)?.arrival).toBeUndefined();
    // The restore below reads this entry's arrival, so it goes back as the server wrote it.
    server.server.ctx.db.run(
      'UPDATE feed SET data_json = ?, referee_json = ? WHERE seq = ?',
      String(stored?.data_json),
      String(stored?.referee_json),
      first,
    );
  });

  it('keeps the arrival of a save made during it, and counts the places the save lacks as first arrivals', async () => {
    const restored: GameState = await referee.client.restoreSave(tableId, saveId);
    expect(restored.view.location.position).toEqual([1, 0]);
    // The save was made on the gallery's unkeyed square while the players read the dungeon's text.
    expect(restored.arrival).toEqual(DUNGEON_ARRIVAL);
    expect((await alice.client.getGame(tableId)).arrival).toEqual(DUNGEON_ARRIVAL);
    expectLoadMatchesLive(server, tableId, 'restore');
    // A rest doesn't move the party, so the arrival stays, and a fresh server reads it back.
    await act({ command_type: 'rest', kind: 'turn' });
    expect((await alice.client.getGame(tableId)).arrival).toEqual(DUNGEON_ARRIVAL);
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    for (const user of [referee, alice]) reconnectClient(user, server);
    expect((await alice.client.getGame(tableId)).arrival).toEqual(DUNGEON_ARRIVAL);
    // The save had the gallery, so walking it is a return. The room and the level below are new again.
    const room = await act({ direction: 'east' });
    expect(room.player.arrival).toEqual({ dungeon: null, level: null, area_id: 'ash_room' });
    expect(room.game.arrival).toBeNull();
    await act({ direction: 'east' });
    const level = await act({ command_type: 'use_stairs' });
    expect(level.player.arrival).toEqual(LEVEL_ARRIVAL);
    expect(level.game.arrival).toEqual(LEVEL_ARRIVAL);

    // An older entry of the session the restore replaced is still the same game, so it gets its level names.
    const before = [...seen.entries()].find(
      ([, recorded]) => recorded.player.session_id !== restored.session_id,
    );
    expect(before).toBeDefined();
    const old = (await gameEntries(alice, tableId)).find((entry) => entry.seq === before?.[0]);
    expect(old?.names?.levels).toEqual(before?.[1].player.names?.levels);
    // An entry stored with no names at all gets its level names too.
    server.server.ctx.db.run(
      `UPDATE feed SET data_json = json_remove(data_json, '$.names'),
         referee_json = json_remove(referee_json, '$.names') WHERE seq = ?`,
      before?.[0] ?? 0,
    );
    const bare = (await gameEntries(alice, tableId)).find((entry) => entry.seq === before?.[0]);
    expect(bare?.names?.levels).toEqual(before?.[1].player.names?.levels);
    expect(bare?.names?.levels).toEqual({ 'kiln:1': 'The Ash Gallery' });
  });

  it("starts with no arrival when a restore can't place the save among its game's entries", async () => {
    expect((await alice.client.getGame(tableId)).arrival).toEqual(LEVEL_ARRIVAL);
    const save = await referee.client.createSave(tableId, 'On the stair');
    // Without the notice the server wrote when it made the save, nothing says which entries the save contains.
    server.server.ctx.db.run(
      `DELETE FROM feed WHERE table_id = ? AND kind = 'system'
         AND json_extract(data_json, '$.params.save_id') = ? AND json_extract(data_json, '$.code') = 'save_created'`,
      tableId,
      save.id,
    );
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.arrival).toBeNull();
    expectLoadMatchesLive(server, tableId, 'restore without the notice');
  });

  it('gives an entry of an earlier game no level names, and a new game no arrival', async () => {
    const earlier = await newest(alice, tableId);
    await referee.client.endGame(tableId);
    const game = await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 6 });
    expect(game.arrival).toBeNull();
    server.server.ctx.db.run(
      `UPDATE feed SET data_json = json_remove(data_json, '$.names.levels'),
         referee_json = json_remove(referee_json, '$.names.levels') WHERE seq = ?`,
      earlier.seq,
    );
    const served = (await gameEntries(alice, tableId)).find((entry) => entry.seq === earlier.seq);
    expect(served?.names).toBeDefined();
    expect(served?.names?.levels).toBeUndefined();

    // Alice has no WebSocket, so her client hears of the game after the restore only when it reads it.
    await alice.client.getGame(tableId);
    // The new game's first trip into the dungeon is a first arrival again.
    const entered = await act({ command_type: 'enter_dungeon', dungeon_id: 'kiln' });
    expect(entered.player.arrival).toEqual(DUNGEON_ARRIVAL);
    expect(entered.game.arrival).toEqual(DUNGEON_ARRIVAL);
  });
});

describe("the arrival a referee's moves and other commands leave", () => {
  let server: TestServer;
  let dataDir: string;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let memberId: string;

  /** Sends a command and checks both copies of its entry, and that a reload would see the live arrival. */
  async function send(by: TestUser, command: Record<string, unknown>) {
    const result = await by.client.sendCommand(tableId, command as { command_type: string });
    expect(result.accepted, JSON.stringify(result.rejections)).toBe(true);
    const player = await newest(alice, tableId);
    const forReferee = await newest(referee, tableId);
    expect(forReferee.seq).toBe(player.seq);
    expect(forReferee.arrival).toEqual(player.arrival);
    expect(forReferee.names?.levels).toEqual(player.names?.levels);
    expectLoadMatchesLive(server, tableId, JSON.stringify(command));
    return { player, game: await alice.client.getGame(tableId) };
  }

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-arrivals-moves-'));
    server = await startServer({ dataDir });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice], 'Kiln moves')).id;
    const character = await createCharacter(alice, 'Wren', 'fighter', 41, tableId);
    await alice.client.addToRoster(tableId, character.id);
    const document = JSON.parse(await readFile(FIXTURE, 'utf8')) as { kind: string };
    const adventureId = (await referee.client.uploadAdventure(tableId, document)).id;
    const game = await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 7 });
    memberId = game.view.party[0]?.id ?? '';
  });

  afterAll(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("records a referee's move onto a level the party hasn't reached as a first arrival", async () => {
    await send(alice, { command_type: 'enter_dungeon', dungeon_id: 'kiln' });
    const placed = await send(referee, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'kiln', level_number: 2, position: [2, 0], facing: 'west' },
    });
    const landed: Arrival = { dungeon: null, level: CINDER_VAULT, area_id: 'vault' };
    expect(placed.player.visibility).toBe('everyone');
    expect(placed.player.arrival).toEqual(landed);
    expect(placed.player.names?.levels?.['kiln:2']).toBe('The Cinder Vault');
    expect(placed.game.arrival).toEqual(landed);
  });

  it('leaves the arrival as it is for a search and a rest', async () => {
    const landed = (await alice.client.getGame(tableId)).arrival;
    const searched = await send(alice, {
      command_type: 'search',
      character_id: memberId,
      kind: 'secret_doors',
    });
    expect(searched.player.arrival).toBeUndefined();
    expect(searched.game.arrival).toEqual(landed);
    const rested = await send(alice, { command_type: 'rest', kind: 'turn' });
    expect(rested.game.arrival).toEqual(landed);
  });

  it('reads the arrival back after more than 50 entries, with the party in the room it landed in', async () => {
    const landed = (await alice.client.getGame(tableId)).arrival;
    for (let i = 0; i < 55; i += 1) {
      await referee.client.sendCommand(tableId, { command_type: 'advance_time', n: 1, unit: 'round' });
    }
    expectLoadMatchesLive(server, tableId, 'after 55 entries');
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    for (const user of [referee, alice]) reconnectClient(user, server);
    expect((await alice.client.getGame(tableId)).arrival).toEqual(landed);
    const ws = await connect(server, alice, tableId);
    const snapshot = ws.messages.find((message) => message.type === 'snapshot');
    ws.close();
    expect(snapshot?.type === 'snapshot' ? snapshot.game?.arrival : undefined).toEqual(landed);
  });

  it('ends the arrival when the party leaves the room it landed in, and a return to the room keeps it ended', async () => {
    expect((await send(alice, { command_type: 'move_party', direction: 'west' })).game.arrival).toBeNull();
    const back = await send(alice, { command_type: 'move_party', direction: 'east' });
    expect(back.player.arrival).toBeUndefined();
    expect(back.game.arrival).toBeNull();
  });

  it('records a first arrival at a second dungeon, with its own level names', async () => {
    await send(referee, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'kiln', level_number: 1, position: [0, 0], facing: 'east' },
    });
    await send(alice, { command_type: 'travel_to_town' });
    const well = await send(alice, { command_type: 'enter_dungeon', dungeon_id: 'well' });
    const arrival: Arrival = {
      dungeon: {
        id: 'well',
        name: 'The Dry Well',
        description: 'A rope ladder hangs down the old well shaft.',
      },
      level: {
        dungeon_id: 'well',
        level_number: 1,
        name: 'The Well Bottom',
        description: 'Dry mud cracks under your boots.',
      },
      area_id: null,
    };
    expect(well.player.arrival).toEqual(arrival);
    expect(well.player.names?.levels).toEqual({ 'well:1': 'The Well Bottom' });
    expect(well.game.arrival).toEqual(arrival);
    const feed = JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 }));
    expect(feed).not.toContain('REFEREE-ONLY');
  });
});
