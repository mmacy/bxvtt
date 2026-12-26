import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { Command, GameEvent } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeGameEntry, describeRoll } from '@bxvtt/shared/text';
import type { TestServer, TestUser } from './helpers';
import {
  comparePlayerCopies,
  connect,
  createFromRoll,
  createTable,
  createUser,
  findRefereeData,
  startServer,
} from './helpers';

/** The referee events osrlib 2.18.0 adds. */
const REFEREE_EVENTS = ['hit_effect_due', 'area_resolved', 'hidden_state_set'] as const;

/**
 * The vault: a daylit level six cells wide and two deep. The west hall hides a purse on each of its four cells, a
 * locked door leads east, and two goblins keyed to the east vault guard its chest.
 */
async function vault(): Promise<string> {
  const base = JSON.parse(
    await readFile(new URL('fixtures/bundled-rules.adventure.json', import.meta.url), 'utf8'),
  ) as { payload: Record<string, unknown> };
  const open = { kind: 'open', door: null };
  const edges: Record<string, unknown> = {};
  for (let y = 0; y < 2; y += 1) for (let x = 1; x < 6; x += 1) if (x !== 3) edges[`${x},${y}:west`] = open;
  for (let x = 0; x < 6; x += 1) edges[`${x},1:north`] = open;
  edges['3,0:west'] = { kind: 'door', door: { kind: 'normal', locked: true } };
  const hall: Array<[number, number]> = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ];
  const level = {
    number: 1,
    width: 6,
    height: 2,
    light: 'daylight',
    edges,
    areas: [
      {
        id: 'west_hall',
        name: 'West hall',
        description: 'A bare hall.',
        cells: hall,
        encounter: null,
        features: [],
        trap: null,
        treasure: null,
      },
      {
        id: 'east_vault',
        name: 'East vault',
        description: 'A vault.',
        cells: [
          [4, 0],
          [5, 0],
          [4, 1],
          [5, 1],
        ],
        encounter: { monsters: [{ template_id: 'goblin', count_fixed: 2 }] },
        features: [
          {
            id: 'vault_chest',
            kind: 'treasure_cache',
            description: 'An iron chest.',
            cell: [5, 0],
            coins: { pp: 0, gp: 20, ep: 0, sp: 0, cp: 0 },
          },
        ],
        trap: null,
        treasure: null,
      },
    ],
    features: hall.map(([x, y]) => ({
      id: `hidden_purse_${x}_${y}`,
      kind: 'treasure_cache',
      description: 'A purse behind a loose stone.',
      cell: [x, y],
      coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 },
      hidden: true,
    })),
    transitions: [],
    entrance: [0, 0],
    guidance: '',
  };
  return JSON.stringify({
    ...base,
    payload: {
      ...base.payload,
      name: 'Vault',
      town: { ...(base.payload.town as Record<string, unknown>), travel_turns: { vault: 1 } },
      dungeons: [{ id: 'vault', name: 'Vault', levels: [level] }],
      triggers: [],
      quests: [],
    },
  });
}

/**
 * What bxapi 0.10.0 (osrlib 2.18.0) adds that a player must or must not receive, played through bxvtt's routes. A
 * referee event never reaches a player through the feed, the events route, or the WebSocket, and a player's copy of
 * each new or changed player event holds nothing the engine's own player copy blanks.
 */
describe('osrlib 2.18.0 events and what a player receives', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    server = await startServer({}, { 'vault.json': await vault() });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  it('keeps the referee events from players and matches the engine’s player copy of the new events', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    const roster = [
      ['Tess', 'thief', 52, ['thieves_tools']],
      ['Ilse', 'elf', 31, []],
      ['Arn', 'elf', 34, []],
      ['Brenna', 'fighter', 51, []],
    ] as const;
    for (const [name, classId, seed, kit] of roster) {
      const character = await createFromRoll(
        alice,
        {
          name,
          class_id: classId,
          alignment: 'neutral',
          purchases: kit.map((item_id) => ({ item_id })),
          ...(classId === 'elf' ? { starting_spell_ids: ['sleep'] } : {}),
        },
        seed,
        tableId,
      );
      await alice.client.addToRoster(tableId, character.id);
    }
    const ws = await connect(server, alice, tableId);
    const started = await referee.client.startGame(tableId, { adventure_id: 'sample:vault', seed: 3 });
    const send = (command: Record<string, unknown>) =>
      referee.client.sendCommand(tableId, command as unknown as Command);
    const types: Array<[string, string, string]> = [];
    const log = (events: readonly GameEvent[]) => {
      for (const event of events) types.push([event.event_type, event.code, event.visibility]);
    };
    const place = (x: number, y: number) =>
      send({
        command_type: 'place_party',
        location: { kind: 'dungeon', dungeon_id: 'vault', level_number: 1, position: [x, y], facing: 'east' },
      });
    log((await send({ command_type: 'enter_dungeon', dungeon_id: 'vault' })).events);
    log((await place(1, 0)).events);
    log((await send({ command_type: 'remove_coins', character_id: 'character-0004', value_cp: 7 })).events);
    log(
      (
        await send({
          command_type: 'add_journal_entry',
          text: 'The vault is older than the town.',
          speaker: 'the warden',
        })
      ).events,
    );
    // The elves and the thief search the hall's cells for its hidden purses.
    let finds = 0;
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ] as const) {
      log((await place(x, y)).events);
      for (const member of ['character-0001', 'character-0002', 'character-0003']) {
        const searched = await send({ command_type: 'search', character_id: member, kind: 'secret_doors' });
        log(searched.events);
        if (searched.game.mode !== 'exploring')
          await send({ command_type: 'end_encounter', outcome: 'departed' });
        if (
          searched.events.some(
            (e) => e.event_type === 'search_completed' && e.code === 'exploration.search.found',
          )
        )
          finds += 1;
      }
    }
    // The thief tries the locked door, then the referee holds it, wizard-locks it, and lifts the lock.
    log((await place(2, 0)).events);
    log(
      (await send({ command_type: 'pick_lock', character_id: 'character-0001', direction: 'east' })).events,
    );
    const door = { dungeon_id: 'vault', level_number: 1, x: 3, y: 0, direction: 'west' };
    log((await send({ command_type: 'set_door_state', ...door, held_turns: 2 })).events);
    log((await send({ command_type: 'set_door_state', ...door, held_turns: 0 })).events);
    log((await send({ command_type: 'set_door_state', ...door, wizard_lock_level: 3 })).events);
    log((await send({ command_type: 'set_door_state', ...door, wizard_lock_level: 0 })).events);
    // The referee shows the party a purse it didn't find, and clears the vault of its goblins.
    log(
      (
        await send({
          command_type: 'set_hidden_state',
          dungeon_id: 'vault',
          level_number: 1,
          feature_id: 'hidden_purse_1_1',
          found: true,
        })
      ).events,
    );
    log(
      (
        await send({
          command_type: 'resolve_area',
          dungeon_id: 'vault',
          level_number: 1,
          area_id: 'east_vault',
        })
      ).events,
    );
    // A group with a fixed stance answers a parley with that stance (osrlib 2.37.0). The referee sends it away.
    log((await place(0, 0)).events);
    log(
      (
        await send({
          command_type: 'spawn_monsters',
          template_id: 'goblin',
          count_fixed: 2,
          distance_feet: 40,
          stance: 'indifferent',
          stance_fixed: true,
        })
      ).events,
    );
    log((await send({ command_type: 'parley', character_id: 'character-0004' })).events);
    log((await send({ command_type: 'end_encounter', outcome: 'departed' })).events);
    // A battle: zombies take their fixed place in the order, goblins join between rounds, and a rust monster's feeler
    // carries an effect the referee rules on.
    const round = async () => {
      const game = await alice.client.getGame(tableId);
      for (const id of game.view.encounter?.declarers ?? [])
        await alice.client.declare(tableId, id, { action: 'hold' });
      await referee.client.resolveRound(tableId);
      const entry = (await referee.client.getFeed(tableId)).entries.filter((e) => e.kind === 'game').at(-1);
      const events = entry?.kind === 'game' ? entry.events : [];
      log(events);
      return events;
    };
    const fight = async (template: string, distance: number, rounds: number, until?: string) => {
      log(
        (
          await send({
            command_type: 'spawn_monsters',
            template_id: template,
            count_fixed: 2,
            distance_feet: distance,
          })
        ).events,
      );
      if ((await alice.client.getGame(tableId)).mode === 'encounter')
        log((await send({ command_type: 'engage_battle' })).events);
      for (let n = 0; n < rounds && (await alice.client.getGame(tableId)).mode === 'battle'; n += 1) {
        const events = await round();
        if (until !== undefined && events.some((e) => e.event_type === until)) break;
        if (n === 0 && template === 'zombie')
          log(
            (
              await send({
                command_type: 'spawn_monsters',
                template_id: 'goblin',
                count_fixed: 1,
                distance_feet: 5,
              })
            ).events,
          );
      }
      if ((await alice.client.getGame(tableId)).mode !== 'exploring')
        log((await send({ command_type: 'end_encounter', outcome: 'departed' })).events);
    };
    await fight('rust_monster', 5, 8, 'hit_effect_due');
    await fight('zombie', 20, 2);
    ws.close();

    // The scenario produced each new event for the checks below.
    const seen = (type: string, code?: string) =>
      types.some(([t, c]) => t === type && (code === undefined || c === code));
    expect(finds).toBeGreaterThan(0);
    for (const [type, code] of [
      ['party_moved', 'exploration.party.placed'],
      ['items_removed', undefined],
      ['journal_entry_added', undefined],
      ['door', 'exploration.door.pick_failed'],
      ['parley_answered', undefined],
      ['initiative_rolled', undefined],
      ['encounter_group_joined', undefined],
      ['door', 'exploration.door.held'],
      ['door', 'exploration.door.wizard_locked'],
      ['door', 'exploration.door.wizard_lock_lifted'],
      ...REFEREE_EVENTS.map((type) => [type, undefined] as const),
    ] as const)
      expect(seen(type, code), `${type} ${code ?? ''}`).toBe(true);

    // A player's copy of every player event holds nothing the engine's own copy blanks.
    const report = await comparePlayerCopies(server, started.session_id, [
      'character-0001',
      'character-0002',
      'character-0003',
      'character-0004',
    ]);
    expect(report.types).toEqual(
      expect.arrayContaining([
        'attack_rolled',
        'door',
        'encounter_group_joined',
        'initiative_rolled',
        'items_removed',
        'journal_entry_added',
        'parley_answered',
        'party_moved',
        'search_completed',
      ]),
    );
    expect(report.problems).toEqual([]);

    // The new fields reach the player as the engine states them.
    const playerEvents = (await alice.client.listEvents(tableId, { limit: 500 })).events;
    const first = (type: string) =>
      playerEvents.find((e) => e.event_type === type) as Record<string, unknown> | undefined;
    expect(first('initiative_rolled')).toHaveProperty('fixed');
    expect(
      playerEvents.some(
        (e) => e.event_type === 'initiative_rolled' && Array.isArray(e.fixed) && e.fixed.length > 0,
      ),
    ).toBe(true);
    expect(first('attack_rolled')).toHaveProperty('missile', false);
    expect(first('encounter_group_joined')?.monster_ids).toHaveLength(1);
    expect(first('items_removed')).toHaveProperty('change');
    expect(first('journal_entry_added')).toHaveProperty('speaker', 'the warden');

    // No referee event, and no authored ID of the cleared room or the revealed purse, reaches a player through the
    // feed, the events route, or the WebSocket.
    const feed = JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 }));
    const events = JSON.stringify(playerEvents);
    const socket = JSON.stringify(ws.messages);
    for (const [channel, text] of [
      ['feed', feed],
      ['events', events],
      ['socket', socket],
    ] as const) {
      // The channel carried the round's player events, so its check means something.
      expect(text, channel).toContain('"parley_answered"');
      for (const type of REFEREE_EVENTS) expect(text, `${channel}: ${type}`).not.toContain(`"${type}"`);
      expect(text, channel).not.toContain('vault:1:east_vault');
      expect(text, channel).not.toContain('hidden_purse_1_1');
      expect(text, channel).not.toContain('"visibility":"referee"');
    }
    expect(findRefereeData([...alice.received, socket])).toEqual([]);
    // The referee's feed has all three.
    const refereeFeed = JSON.stringify(await referee.client.getFeed(tableId, { limit: 200 }));
    for (const type of REFEREE_EVENTS) expect(refereeFeed).toContain(`"${type}"`);
  }, 300_000);

  it('words a door spell, a door scroll, and the door each one takes, with no reference to the door', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const character = await createFromRoll(
      alice,
      { name: 'Mazpar', class_id: 'magic_user', alignment: 'neutral', starting_spell_ids: ['hold_portal'] },
      41,
      tableId,
    );
    await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:vault', seed: 4 });
    const send = async (command: Record<string, unknown>) => {
      const result = await referee.client.sendCommand(tableId, command as unknown as Command);
      expect(result.accepted, JSON.stringify({ command, rejections: result.rejections })).toBe(true);
      return result;
    };
    const mazpar = 'character-0001';
    await send({ command_type: 'rest', kind: 'night' });
    await send({
      command_type: 'prepare_spells',
      character_id: mazpar,
      selections: [{ spell_id: 'hold_portal' }],
    });
    await send({ command_type: 'enter_dungeon', dungeon_id: 'vault' });
    const placed = await send({
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'vault', level_number: 1, position: [2, 0], facing: 'east' },
    });
    const ref = placed.game.view.door_targets?.[0]?.ref;
    if (ref === undefined) throw new Error('The party has no door beside it.');
    /** The lines of the player's feed entry for the newest command. */
    const lines = async () => {
      const page = await alice.client.getFeed(tableId);
      const entry = page.entries.filter((e) => e.kind === 'game').at(-1);
      if (entry?.kind !== 'game') throw new Error('The feed has no game entry.');
      const game = await alice.client.getGame(tableId);
      return describeGameEntry(entry, contextFromPlayerView(game.view), { only: 'player' }).map(
        (l) => l.text,
      );
    };
    /** Grants and identifies a scroll of one spell, and returns its instance ID. */
    const scroll = async (spell: string) => {
      await send({
        command_type: 'grant_item',
        character_id: mazpar,
        item_id: 'spell_scroll_1',
        spell_ids: [spell],
      });
      const game = await alice.client.getGame(tableId);
      const items = (game.view.party[0]?.inventory as { items: Array<{ instance_id?: string }> }).items;
      const id = items.flatMap((item) => (item.instance_id ? [item.instance_id] : [])).at(-1);
      if (id === undefined) throw new Error('Mazpar has no scroll.');
      await send({ command_type: 'identify_item', character_id: mazpar, item_id: id });
      return id;
    };
    const read = async (spell: string) => {
      const id = await scroll(spell);
      const game = await alice.client.getGame(tableId);
      const mode = game.view.spell_modes?.[spell]?.[0]?.key;
      await send({
        command_type: 'use_item',
        character_id: mazpar,
        item_id: id,
        spell_id: spell,
        mode,
        targets: [ref],
      });
      return lines();
    };

    await send({
      command_type: 'cast_spell',
      character_id: mazpar,
      spell_id: 'hold_portal',
      mode: 'cast',
      targets: [ref],
    });
    const held = await lines();
    const locked = await read('wizard_lock');
    const knocked = await read('knock');
    const all = [...held, ...locked, ...knocked];
    // A door's reference is an authored ID. No line shows it.
    for (const line of all) expect(line).not.toMatch(/door:|vault/);
    // The cast line names the caster, and the door's own line says what happened to the door (spec 218 D-18, D-19).
    expect(held).toEqual(['Mazpar casts Hold Portal.', 'Magic holds the door to the east shut.']);
    // A scroll's line names the scroll, and the spell it holds takes the door as a cast does.
    expect(locked).toEqual([
      'Mazpar reads a spell scroll with 1 spell, and the words fade.',
      'Mazpar casts Wizard Lock.',
      'A wizard lock seals the door to the east.',
    ]);
    expect(knocked.slice(1)).toEqual(['Mazpar casts Knock.', 'The door to the east swings open.']);
  }, 120_000);

  it('names the side that won the roll when a pit viper takes the first place without one', async () => {
    /** Brenna meets a pit viper and two goblins, holds for a round, and returns the round's player feed. */
    const meet = async (seed: number) => {
      const tableId = (await createTable(referee, [alice])).id;
      await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
      const character = await createFromRoll(
        alice,
        { name: 'Brenna', class_id: 'fighter', alignment: 'lawful' },
        51,
        tableId,
      );
      await alice.client.addToRoster(tableId, character.id);
      await referee.client.startGame(tableId, { adventure_id: 'sample:vault', seed });
      const send = async (command: Record<string, unknown>) => {
        const result = await referee.client.sendCommand(tableId, command as unknown as Command);
        expect(result.accepted, JSON.stringify({ command, rejections: result.rejections })).toBe(true);
      };
      await send({ command_type: 'enter_dungeon', dungeon_id: 'vault' });
      await send({
        command_type: 'place_party',
        location: { kind: 'dungeon', dungeon_id: 'vault', level_number: 1, position: [0, 0], facing: 'east' },
      });
      await send({
        command_type: 'spawn_monsters',
        template_id: 'pit_viper',
        count_fixed: 1,
        distance_feet: 20,
      });
      await send({
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 2,
        distance_feet: 20,
      });
      // The goblins can start the battle themselves, depending on their reaction.
      if ((await alice.client.getGame(tableId)).mode === 'encounter')
        await send({ command_type: 'engage_battle' });
      const before = await alice.client.getGame(tableId);
      for (const id of before.view.encounter?.declarers ?? [])
        await alice.client.declare(tableId, id, { action: 'hold' });
      await referee.client.resolveRound(tableId);
      const entry = (await alice.client.getFeed(tableId)).entries.filter((e) => e.kind === 'game').at(-1);
      if (entry?.kind !== 'game') throw new Error('The feed has no game entry.');
      const ctx = contextFromPlayerView(before.view);
      const initiative = entry.events.find((e) => e.event_type === 'initiative_rolled');
      if (initiative === undefined) throw new Error('The round has no initiative roll.');
      return {
        order: (initiative as { order?: unknown }).order,
        line: describeGameEntry(entry, ctx, { only: 'player' }).find((l) => l.text.includes('initiative'))
          ?.text,
        badge: describeRoll(initiative, ctx)?.badge,
      };
    };
    // The viper (group-0001) leads the order without a roll. Brenna beats the goblins' roll under seed 3, so her
    // block comes before theirs, and the goblins win it under seed 1.
    const won = await meet(3);
    expect(won.order).toEqual(['group-0001', 'character-0001', 'group-0002']);
    // The party won the roll, but the viper acts before it (defect 11).
    expect(won.line).toBe(
      'The party wins initiative. The pit viper comes first in the order without rolling.',
    );
    expect(won.badge).toBe('Party won');
    // The designer's seed 7 gives the same outcome from its own roll: the party wins, and the viper acts first.
    const again = await meet(7);
    expect(again.order).toEqual(['group-0001', 'character-0001', 'group-0002']);
    expect(again.line).toBe(
      'The party wins initiative. The pit viper comes first in the order without rolling.',
    );
    expect(again.badge).toBe('Party won');
    const lost = await meet(1);
    expect(lost.order).toEqual(['group-0001', 'group-0002', 'character-0001']);
    expect(lost.line).toBe(
      'The goblins win initiative. The pit viper comes first in the order without rolling.',
    );
    expect(lost.badge).toBe('Enemy won');
  }, 120_000);

  it('refuses each new referee command from a player with referee_command', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const character = await createFromRoll(
      alice,
      { name: 'Brenna', class_id: 'fighter', alignment: 'lawful' },
      51,
      tableId,
    );
    await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:vault', seed: 3 });
    const commands = [
      { command_type: 'damage_member', character_id: 'character-0001', amount: 1 },
      { command_type: 'heal_member', character_id: 'character-0001', amount: 1, source: 'natural' },
      { command_type: 'set_member_condition', character_id: 'character-0001', condition: 'blind' },
      { command_type: 'clear_member_condition', character_id: 'character-0001', condition: 'blind' },
      { command_type: 'resolve_area', dungeon_id: 'vault', level_number: 1, area_id: 'east_vault' },
      {
        command_type: 'set_hidden_state',
        dungeon_id: 'vault',
        level_number: 1,
        feature_id: 'hidden_purse_0_0',
        found: true,
      },
      { command_type: 'increment_flag', key: 'count', by: 1 },
      { command_type: 'remove_coins', character_id: 'character-0001', value_cp: 1 },
    ];
    for (const command of commands)
      await expect(
        alice.client.sendCommand(tableId, command as unknown as Command),
        command.command_type,
      ).rejects.toSatisfy((error) => isProblem(error, 'referee_command'));
    // The referee's copies are accepted.
    for (const command of commands.slice(0, 2)) {
      const sent = await referee.client.sendCommand(tableId, command as unknown as Command);
      expect(sent.accepted, command.command_type).toBe(true);
    }
  });
});
