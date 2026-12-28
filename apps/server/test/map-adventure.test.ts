/**
 * An adventure with a map of the wilderness, which the browser has no screens for. The server still runs the game, says
 * where it stands, and keeps the party's true position from the players.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command, GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvent, extendContextWithEvents } from '@bxvtt/shared/text';
import { BxapiUnreachable } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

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
    const adventure = await readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8');
    server = await startServer({}, { 'marsh.json': adventure });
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
