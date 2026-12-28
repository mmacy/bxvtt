import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvents, describeRejection } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createFromRoll, createTable, createUser, startServer } from './helpers';

/**
 * What bxapi 0.9.0 (osrlib 2.17.0) does that bxvtt relies on, played through bxvtt's routes against the real engine,
 * with the words the text layer gives each answer.
 */
describe('osrlib 2.17.0 through the routes', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    const root = findRepoRoot();
    server = await startServer(
      {},
      {
        'the-toll-bridge.json': await readFile(
          `${root}/apps/server/test/fixtures/toll-without-map.adventure.json`,
          'utf8',
        ),
      },
    );
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  it('names the barrow’s town Startingdale, sets the marching width, and refuses a width that is too wide', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    for (const [name, seed] of [
      ['Brenna', 11],
      ['Cato', 61],
      ['Dunn', 62],
    ] as const)
      await alice.client.addToRoster(tableId, (await createCharacter(alice, name, 'fighter', seed)).id);
    const started = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    expect(started.view.town_name).toBe('Startingdale');
    // The commands: a width is the caller's, a take is the taker's, and the referee alone rules on a trap.
    const classesOf = (game: GameState) =>
      Object.fromEntries(game.commands.map((command) => [command.command_type, command.class]));
    expect(classesOf(await alice.client.getGame(tableId))).toMatchObject({
      set_party_columns: 'party',
      take_items: 'member',
    });
    expect(classesOf(await alice.client.getGame(tableId))).not.toHaveProperty('set_trap_state');
    expect(classesOf(started)).toMatchObject({ set_trap_state: 'referee' });
    // Every pair of living members is refused a take: nobody is down.
    const take = started.view.take_items_rejections;
    expect(Object.keys(take)).toEqual(['character-0001', 'character-0002', 'character-0003']);
    expect(take['character-0001']?.['character-0002']?.map((r) => r.code)).toEqual([
      'exploration.take.source_able',
    ]);
    expect(
      describeRejection(
        take['character-0001']?.['character-0002']?.[0] ?? { code: '', params: {} },
        contextFromPlayerView(started.view),
      ),
    ).toBe('Brenna can still act, so they can hand their own items over.');
    // A width.
    const set = await alice.client.sendCommand(tableId, { command_type: 'set_party_columns', columns: 2 });
    expect(set.accepted).toBe(true);
    expect(set.events.at(-1)).toMatchObject({ event_type: 'party_columns_set', columns: 2 });
    expect(set.game.view).toMatchObject({ party_columns: 2, rank_width: 2 });
    expect(describeEvents(set.events, contextFromPlayerView(set.game.view)).map((line) => line.text)).toEqual(
      ['The party now marches at most 2 abreast.'],
    );
    const wide = await alice.client.sendCommand(tableId, { command_type: 'set_party_columns', columns: 9 });
    expect(wide.accepted).toBe(false);
    expect(wide.rejections).toEqual([
      { code: 'exploration.party.bad_columns', params: { columns: 9, max_columns: 3 } },
    ]);
    expect(describeRejection(wide.rejections[0] ?? { code: '' }, contextFromPlayerView(set.game.view))).toBe(
      'The party can march at most 3 abreast.',
    );
    // A battle opens with every position stated, and the ranks follow at once. The marching width is closed now.
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
    expect(met.game.mode).toBe('encounter');
    const engaged = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
    expect(engaged.events.map((event) => event.event_type)).toEqual(
      expect.arrayContaining(['battle_started', 'party_ranks_changed']),
    );
    const opened = engaged.events.find((event) => event.event_type === 'battle_started');
    expect(opened).toMatchObject({
      advance_feet: { 'character-0001': 0, 'character-0002': 0, 'character-0003': 0 },
      group_member_ids: { 'group-0001': ['monster-0001', 'monster-0002'] },
    });
    const columns = await alice.client.sendCommand(tableId, {
      command_type: 'set_party_columns',
      columns: 1,
    });
    expect(columns.accepted).toBe(false);
    expect(describeRejection(columns.rejections[0] ?? { code: '' })).toBe(
      "You can't set the marching width during a battle.",
    );
    // A blow names no more than one creature, and none that is not in the group. Since osrlib 2.18.0 a blow can name
    // a living monster, so naming one at 10 feet is refused only for reach.
    const sessionId = engaged.game.session_id;
    const group = engaged.game.view.encounter?.groups[0]?.id ?? '';
    const living = engaged.game.view.encounter?.groups[0]?.members[0]?.id ?? '';
    const judge = async (targets: string[]) => {
      const declarers = engaged.game.view.encounter?.declarers ?? [];
      const preview = await server.server.ctx.bxapi.post<{
        rejections: Record<string, Array<{ code: string; params: Record<string, string | number> }>>;
      }>(`/v1/sessions/${sessionId}/battle-round/preview`, {
        declarations: declarers.map((id) =>
          id === 'character-0001'
            ? { character_id: id, action: 'attack', target_group_id: group, targets }
            : { character_id: id, action: 'hold' },
        ),
      });
      return preview.rejections['character-0001'] ?? [];
    };
    expect(await judge([living])).toEqual([
      { code: 'combat.attack.out_of_reach', params: { character: 'character-0001', distance_feet: 10 } },
    ]);
    expect((await judge(['monster-0001', 'monster-0002']))[0]?.params).toMatchObject({
      reason: 'count',
      supplied: 2,
    });
    expect((await judge(['character-0002']))[0]?.params).toMatchObject({ reason: 'not_in_group' });
    const ctx = contextFromPlayerView(engaged.game.view);
    expect(describeRejection((await judge(['monster-0001', 'monster-0002']))[0] ?? { code: '' }, ctx)).toBe(
      'Brenna can single out only one creature.',
    );
  });

  it('accepts a lock pick at a door with no lock once there is light, and keeps the thief from trying again', async () => {
    const tableId = (await createTable(referee, [alice], 'Doors')).id;
    const kit = [
      { item_id: 'leather' },
      { item_id: 'dagger' },
      { item_id: 'thieves_tools' },
      { item_id: 'torch' },
      { item_id: 'tinder_box' },
    ];
    const thief = await createFromRoll(
      alice,
      {
        name: 'Tess',
        class_id: 'thief',
        alignment: 'neutral',
        purchases: kit,
        equip_item_ids: ['leather', 'dagger'],
      },
      31,
    );
    await alice.client.addToRoster(tableId, thief.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-toll-bridge', seed: 5 });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'bridge' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'bridge', level_number: 1, position: [4, 5], facing: 'north' },
    });
    // In the dark the pick is refused for the light.
    const dark = await alice.client.sendCommand(tableId, {
      command_type: 'pick_lock',
      character_id: 'character-0001',
      direction: 'north',
    });
    expect(dark.rejections.map((r) => r.code)).toEqual(['exploration.action.requires_light']);
    // One command keeps striking the tinder box until the torch lights, and the event says how many strikes it took.
    const lit = await alice.client.sendCommand(tableId, {
      command_type: 'light_source',
      character_id: 'character-0001',
      item_id: 'torch',
      until_lit: true,
    });
    const light = lit.events.find((event) => event.event_type === 'light');
    expect(light).toMatchObject({ code: 'exploration.light.lit', stopped_by: null });
    expect(typeof (light as { tries?: unknown }).tries).toBe('number');
    const picked = await alice.client.sendCommand(tableId, {
      command_type: 'pick_lock',
      character_id: 'character-0001',
      direction: 'north',
    });
    expect(picked.accepted).toBe(true);
    expect(picked.events).toMatchObject([
      { event_type: 'door', code: 'exploration.door.not_locked', direction: 'north', x: 4, y: 5 },
    ]);
    expect(
      describeEvents(picked.events, contextFromPlayerView(picked.game.view)).map((line) => line.text),
    ).toEqual(["Tess finds that the door to the north isn't locked."]);
    // The map answers the same thief with a refusal, so the client offers no second pick.
    const edge = picked.game.view.explored[0]?.edges['4,5:north'];
    expect(edge?.pick_lock_rejections['character-0001']?.map((r) => r.code)).toEqual([
      'exploration.lock.not_locked',
    ]);
    const again = await alice.client.sendCommand(tableId, {
      command_type: 'pick_lock',
      character_id: 'character-0001',
      direction: 'north',
    });
    expect(again.rejections.map((r) => r.code)).toEqual(['exploration.lock.not_locked']);
  });
});
