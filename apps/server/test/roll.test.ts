import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { AdventureListing, RolledDungeon } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import { stockingLeaks } from './stocking-markers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createTable,
  createUser,
  received,
  startServer,
} from './helpers';

/** The payload of a rolled dungeon's document, with the fields these tests read. */
interface RolledPayload {
  name: string;
  town: { name: string };
  dungeons: Array<{
    id: string;
    name: string;
    levels: Array<{
      number: number;
      areas: Array<{
        id: string;
        name: string;
        treasure?: object | null;
        encounter?: { hoard?: boolean; monsters: Array<{ template_id: string }> } | null;
      }>;
    }>;
  }>;
}

/** Reads the payload of a rolled dungeon's document. */
function payloadOf(rolled: RolledDungeon): RolledPayload {
  return (rolled.document as unknown as { payload: RolledPayload }).payload;
}

describe('rolling a dungeon', () => {
  let server: TestServer;
  let referee: TestUser;
  let player: TestUser;
  let stranger: TestUser;
  let tableId: string;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Ruth');
    player = await createUser(server, 'Sam');
    stranger = await createUser(server, 'Stranger');
    tableId = (await createTable(referee, [player])).id;
  });

  afterAll(async () => {
    await server.close();
  });

  it('rolls a dungeon to read, named after its setting, and stores nothing', async () => {
    const before = (await referee.client.listAdventures(tableId)).items.length;
    const rolled = await referee.client.rollDungeon(tableId, {
      town: 'Hollin',
      size: 'medium',
      top_level: 2,
      setting: 'temple',
    });
    const payload = payloadOf(rolled);
    expect(payload.name).toBe('Temple');
    expect(payload.dungeons[0]?.name).toBe('Temple');
    expect(payload.town.name).toBe('Hollin');
    expect(JSON.stringify(rolled.document)).not.toContain('Random dungeon');
    expect(rolled.stocking.setting).toEqual({ id: 'temple', name: 'Temple' });
    expect(rolled.stocking.dungeon_id).toBe(payload.dungeons[0]?.id);
    expect(rolled.stocking.levels.map((level) => level.number)).toEqual([2, 3]);
    for (const [index, level] of rolled.stocking.levels.entries()) {
      const areas = payload.dungeons[0]?.levels[index]?.areas ?? [];
      // Every room, in the document's order, with the document's names.
      expect(level.rooms.map((room) => [room.area_id, room.name])).toEqual(
        areas.map((area) => [area.id, area.name]),
      );
      expect(level.rooms.filter((room) => room.contents === 'lair')).toHaveLength(1);
      expect(level.rooms.some((room) => room.hidden)).toBe(true);
      for (const room of level.rooms) {
        if (room.contents === 'trap') expect(room.trap_example?.name).toMatch(/^[A-Z][a-z ]+$/);
        else expect(room.trap_example).toBeNull();
        if (room.contents === 'lair') expect(room.monsters.length).toBeGreaterThan(0);
      }
    }
    // The edited document is still valid and has no field the game ignores.
    const verdict = await fetch(`${BXAPI_URL}/v1/adventures/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(rolled.document),
    }).then((response) => response.json() as Promise<{ valid: boolean; unknown_field_count: number }>);
    expect(verdict).toMatchObject({ valid: true, unknown_field_count: 0 });
    expect((await referee.client.listAdventures(tableId)).items).toHaveLength(before);
  });

  it('adds a dungeon the referee read, and keeps the stocking until the adventure goes', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { name: 'The Drowned Abbey', town: 'Hollin' });
    expect(payloadOf(rolled).name).toBe('The Drowned Abbey');
    const listing = await referee.client.addRolledDungeon(tableId, rolled);
    expect(listing).toMatchObject({
      source: 'rolled',
      unread: false,
      setting_name: rolled.stocking.setting.name,
      info: { name: 'The Drowned Abbey', town: { name: 'Hollin' } },
    });
    const read = await referee.client.getStocking(tableId, listing.id);
    expect(read.stocking).toEqual(rolled.stocking);
    expect(payloadOf(read).name).toBe('The Drowned Abbey');
    const feed = await referee.client.getFeed(tableId);
    expect(feed.entries.at(-1)).toMatchObject({
      code: 'adventure_uploaded',
      visibility: 'referees',
      params: { name: 'The Drowned Abbey', source: 'rolled' },
    });
    await referee.client.deleteAdventure(tableId, listing.id);
    expect(server.server.ctx.db.get('SELECT id FROM adventures WHERE id = ?', listing.id)).toBeUndefined();
  });

  it('refuses a stocking that names rooms the document lacks, or more rooms than a dungeon has', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { name: 'Crooked Halls', town: 'Hollin' });
    const before = (await referee.client.listAdventures(tableId)).items.length;
    const [level] = rolled.stocking.levels;
    const [room] = level?.rooms ?? [];
    if (level === undefined || room === undefined) throw new Error('The dungeon has no rooms.');
    const posts: RolledDungeon[] = [
      // A room the document doesn't have.
      {
        ...rolled,
        stocking: { ...rolled.stocking, levels: [{ ...level, rooms: [{ ...room, area_id: '99' }] }] },
      },
      // A dungeon the document doesn't have.
      { ...rolled, stocking: { ...rolled.stocking, dungeon_id: 'elsewhere' } },
      // The built-in barrow's document with this stocking.
      { document: { kind: 'adventure', payload: { dungeons: [] } }, stocking: rolled.stocking },
      // More rooms on one level than bxapi's generator rolls.
      {
        ...rolled,
        stocking: {
          ...rolled.stocking,
          levels: [{ ...level, rooms: Array.from({ length: 65 }, () => room) }],
        },
      },
    ];
    for (const post of posts) {
      await expect(referee.client.addRolledDungeon(tableId, post)).rejects.toSatisfy((error) =>
        isProblem(error, 'validation_error'),
      );
    }
    expect((await referee.client.listAdventures(tableId)).items).toHaveLength(before);
  });

  it('names a repeated setting after the town, and then with a number', async () => {
    const names: string[] = [];
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const listing = await referee.client.rollDungeon(tableId, {
        town: 'Hollin',
        setting: 'natural_caverns',
        unread: true,
      });
      names.push(listing.info.name);
      ids.push(listing.id);
    }
    expect(names).toEqual([
      'Natural caverns',
      'Natural caverns near Hollin',
      'Natural caverns near Hollin 2',
    ]);
    for (const id of ids) await referee.client.deleteAdventure(tableId, id);
  });

  it('marks treasure and monsters as the document places them, hidden rooms included', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { name: 'Deep', town: 'Hollin', size: 'large' });
    const dungeon = payloadOf(rolled).dungeons[0];
    let hiddenRooms = 0;
    for (const [index, level] of rolled.stocking.levels.entries()) {
      const areas = new Map((dungeon?.levels[index]?.areas ?? []).map((area) => [area.id, area]));
      for (const room of level.rooms) {
        const area = areas.get(room.area_id);
        if (room.hidden) hiddenRooms += 1;
        // A room the document gives treasure shows it. Only an NPC party carries treasure the document doesn't key.
        if ((area?.treasure ?? null) !== null || area?.encounter?.hoard === true)
          expect(room.treasure).toBe(true);
        else if (!room.npc_party) expect(room.treasure).toBe(false);
        expect(room.monsters.map((monster) => monster.template_id)).toEqual(
          (area?.encounter?.monsters ?? []).map((monster) => monster.template_id),
        );
      }
    }
    expect(hiddenRooms).toBeGreaterThan(0);
  });

  it('refuses a name longer than 200 characters', async () => {
    await expect(
      referee.client.rollDungeon(tableId, { name: 'x'.repeat(201), town: 'Hollin' }),
    ).rejects.toSatisfy((error) => isProblem(error, 'validation_error'));
    await expect(referee.client.rollDungeon(tableId, { town: '' })).rejects.toSatisfy((error) =>
      isProblem(error, 'validation_error'),
    );
  });

  it('refuses every new route to a player and to someone not at the table', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { town: 'Hollin' });
    const unread = await referee.client.rollDungeon(tableId, { town: 'Hollin', unread: true });
    const calls: Array<(user: TestUser) => Promise<unknown>> = [
      (user) => user.client.rollDungeon(tableId, { town: 'Hollin' }),
      (user) => user.client.rollDungeon(tableId, { town: 'Hollin', unread: true }),
      (user) => user.client.addRolledDungeon(tableId, rolled),
      (user) => user.client.getStocking(tableId, unread.id),
      (user) => user.client.readStocking(tableId, unread.id),
      (user) => user.client.getGameStocking(tableId),
    ];
    for (const call of calls) {
      await expect(call(player)).rejects.toSatisfy((error) => isProblem(error, 'referee_required'));
      await expect(call(stranger)).rejects.toSatisfy((error) => isProblem(error, 'not_found'));
    }
    expect((await player.client.listAdventures(tableId)).items).toEqual([]);
    expect(stockingLeaks(player.received, 'player')).toEqual([]);
    await referee.client.deleteAdventure(tableId, unread.id);
  });

  it('validates a document and passes the unknown fields through', async () => {
    const response = await fetch(`${BXAPI_URL}/v1/adventures/builtin-barrow/document`);
    const document = (await response.json()) as { kind: string; payload: Record<string, unknown> };
    const misspelt = { ...document, payload: { ...document.payload, hookz: [] } };
    const verdict = await referee.client.validateAdventure(tableId, misspelt);
    expect(verdict).toMatchObject({
      valid: true,
      unknown_field_count: 1,
      unknown_fields: [{ location: 'hookz' }],
    });
  });
});

describe('an unread dungeon', () => {
  let server: TestServer;
  let referee: TestUser;
  let second: TestUser;
  let player: TestUser;
  let tableId: string;
  let refereeWs: TestConnection;
  let playerWs: TestConnection;
  let unread: AdventureListing;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Ruth');
    second = await createUser(server, 'Rhea');
    player = await createUser(server, 'Sam');
    tableId = (await createTable(referee, [second, player])).id;
    await referee.client.setMemberRole(tableId, second.id, 'referee');
    const character = await createCharacter(player, 'Wren', 'thief', 3);
    await player.client.addToRoster(tableId, character.id);
    refereeWs = await connect(server, referee, tableId);
    playerWs = await connect(server, player, tableId);
  });

  afterAll(async () => {
    refereeWs.close();
    playerWs.close();
    await server.close();
  });

  it('adds it with no document or stocking for any browser', async () => {
    unread = await referee.client.rollDungeon(tableId, {
      name: 'The Sealed Halls',
      town: 'Hollin',
      size: 'medium',
      unread: true,
    });
    expect(unread).toMatchObject({ source: 'rolled', unread: true, setting_name: null });
    expect(Object.keys(unread)).not.toContain('document');
    const listed = (await second.client.listAdventures(tableId)).items.find((item) => item.id === unread.id);
    expect(listed).toMatchObject({ unread: true, setting_name: null });
    await expect(second.client.getStocking(tableId, unread.id)).rejects.toSatisfy((error) =>
      isProblem(error, 'adventure_unread'),
    );
    // Nothing the referees received over HTTP or the socket names a room or carries the stocking.
    const texts = [...referee.received, ...second.received].filter((text) => !text.includes('"valid"'));
    expect(stockingLeaks(texts, 'referee')).toEqual([]);
    const notice = await received(refereeWs, 'feed', (message) => message.entry.kind === 'system');
    // The referees learn that the dungeon was rolled. A player's feed has no notice of it.
    expect(notice.entry).toMatchObject({
      code: 'adventure_uploaded',
      visibility: 'referees',
      params: { adventure_id: unread.id, name: 'The Sealed Halls', source: 'rolled' },
    });
    const playerFeed = JSON.stringify((await player.client.getFeed(tableId)).entries);
    expect(playerFeed).not.toContain('Sealed Halls');
    expect(playerFeed).not.toContain('rolled');
    expect(
      stockingLeaks(
        refereeWs.messages.map((message) => JSON.stringify(message)),
        'referee',
      ),
    ).toEqual([]);
  });

  it('opens it to every referee once one confirms reading it, and tells only the referees', async () => {
    const read = await second.client.readStocking(tableId, unread.id);
    expect(read.stocking.levels).toHaveLength(2);
    expect(payloadOf(read).name).toBe('The Sealed Halls');
    const listed = (await referee.client.listAdventures(tableId)).items.find((item) => item.id === unread.id);
    expect(listed).toMatchObject({ unread: false, setting_name: read.stocking.setting.name });
    const notice = await received(
      refereeWs,
      'feed',
      (message) => message.entry.kind === 'system' && message.entry.code === 'stocking_read',
    );
    expect(notice.entry).toMatchObject({
      user_id: second.id,
      visibility: 'referees',
      params: { adventure_id: unread.id, name: 'The Sealed Halls' },
    });
    // Reading it again posts no second notice.
    await second.client.readStocking(tableId, unread.id);
    const notices = (await referee.client.getFeed(tableId)).entries.filter(
      (entry) => entry.kind === 'system' && entry.code === 'stocking_read',
    );
    expect(notices).toHaveLength(1);
    expect(JSON.stringify((await player.client.getFeed(tableId)).entries)).not.toContain('Sealed Halls');
  });

  it('starts a game unread, which the referees learn and the players never see', async () => {
    const fresh = await referee.client.rollDungeon(tableId, { town: 'Hollin', size: 'medium', unread: true });
    const game = await referee.client.startGame(tableId, { adventure_id: fresh.id, seed: 5 });
    expect(game.started_unread).toBe(true);
    const playerGame = await player.client.getGame(tableId);
    expect('started_unread' in playerGame).toBe(false);
    // The player's list names the dungeon, and doesn't say that it was rolled.
    const [played] = (await player.client.listAdventures(tableId)).items;
    expect(played).toMatchObject({ id: fresh.id, source: 'uploaded' });
    expect(JSON.stringify(played)).not.toContain('rolled');
    const listed = (await referee.client.listAdventures(tableId)).items.find((item) => item.id === fresh.id);
    expect(listed).toMatchObject({ unread: false });
    const { stocking } = await referee.client.getGameStocking(tableId);
    expect(stocking?.levels).toHaveLength(2);
    await received(playerWs, 'game');
    await received(refereeWs, 'game', (message) => message.game?.started_unread === true);
    // Every frame and response the player received, from the first roll to the game, is clean.
    expect(
      stockingLeaks(
        [...playerWs.messages.map((message) => JSON.stringify(message)), ...player.received],
        'player',
      ),
    ).toEqual([]);
    await referee.client.endGame(tableId);
    await expect(referee.client.getGameStocking(tableId)).rejects.toSatisfy((error) =>
      isProblem(error, 'no_game'),
    );
  });

  it('restores a game with the stocking of its own adventure, and starts it unread again', async () => {
    const first = await referee.client.rollDungeon(tableId, {
      name: 'Dungeon A',
      town: 'Hollin',
      unread: true,
    });
    await referee.client.startGame(tableId, { adventure_id: first.id, seed: 5 });
    const own = (await referee.client.getGameStocking(tableId)).stocking;
    const save = await referee.client.createSave(tableId, 'A save');
    await referee.client.endGame(tableId);
    // The table plays another rolled dungeon, so the table's last game is on B when A's save is restored.
    const other = await referee.client.addRolledDungeon(
      tableId,
      await referee.client.rollDungeon(tableId, { name: 'Dungeon B', town: 'Hollin' }),
    );
    await referee.client.startGame(tableId, { adventure_id: other.id, seed: 5 });
    await referee.client.endGame(tableId);
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.started_unread).toBe(true);
    expect((await referee.client.getGameStocking(tableId)).stocking).toEqual(own);
    expect('started_unread' in (await player.client.getGame(tableId))).toBe(false);
    await referee.client.endGame(tableId);
  });

  it('shows no stocking for a restored game whose save did not record its adventure', async () => {
    const rolled = await referee.client.rollDungeon(tableId, {
      name: 'Dungeon C',
      town: 'Hollin',
      unread: true,
    });
    await referee.client.startGame(tableId, { adventure_id: rolled.id, seed: 5 });
    const save = await referee.client.createSave(tableId, 'Old save');
    await referee.client.endGame(tableId);
    // A save from before the server recorded these has neither.
    server.server.ctx.db.run('UPDATE saves SET started_on = NULL, started_unread = 0 WHERE id = ?', save.id);
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.started_unread).toBe(false);
    expect(await referee.client.getGameStocking(tableId)).toEqual({ stocking: null });
    await referee.client.endGame(tableId);
  });

  it('keeps a dungeon unread when its game fails to start', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { town: 'Hollin', unread: true });
    const tables = server.server.ctx.tables;
    const setGame = tables.setGame.bind(tables);
    tables.setGame = () => {
      throw new Error('the game could not be recorded');
    };
    try {
      await expect(referee.client.startGame(tableId, { adventure_id: rolled.id, seed: 5 })).rejects.toThrow();
    } finally {
      tables.setGame = setGame;
    }
    const listed = (await referee.client.listAdventures(tableId)).items.find((item) => item.id === rolled.id);
    expect(listed).toMatchObject({ unread: true });
  });

  it('answers a null stocking for a game on an adventure that was not rolled', async () => {
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 5 });
    expect(await referee.client.getGameStocking(tableId)).toEqual({ stocking: null });
    expect((await referee.client.getGame(tableId)).started_unread).toBe(false);
    await referee.client.endGame(tableId);
  });

  it('deletes the stocking with the table', async () => {
    const other = await referee.client.createTable({ name: 'Elsewhere' });
    const listing = await referee.client.rollDungeon(other.id, { town: 'Hollin', unread: true });
    expect(
      server.server.ctx.db.get('SELECT stocking_json FROM adventures WHERE id = ?', listing.id),
    ).toBeDefined();
    await referee.client.deleteTable(other.id);
    expect(server.server.ctx.db.get('SELECT id FROM adventures WHERE id = ?', listing.id)).toBeUndefined();
  });
});
