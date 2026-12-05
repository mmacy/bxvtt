import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { Command, GameEvent } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import {
  comparePlayerCopies,
  connect,
  createCharacter,
  createTable,
  findRefereeData,
  createUser,
  startServer,
} from './helpers';

/** The referee events osrlib 2.19.0 to 2.21.0 add. */
const REFEREE_EVENTS = ['dice_rolled', 'group_morale_set', 'dawn_dusk'] as const;

/**
 * Referee data that osrlib 2.19.0 to 2.21.0 add to the referee state and the adventure document: a disguise, a
 * keyed group's leader and lair, a referee's morale ruling, a trigger's chance, and what the party believes about a
 * trap the referee changed.
 */
const REFEREE_FIELDS = [
  '"appears_as"',
  '"leader_line"',
  '"in_lair"',
  '"morale_ruling"',
  '"morale_checks_held"',
  '"chance_in_six"',
  '"trap_beliefs"',
] as const;

describe('osrlib 2.19.0 to 2.21.0 and what a player receives', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  it('keeps the new referee events and fields from players, and states group labels and counts', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    for (const [name, seed] of [
      ['Brenna', 61],
      ['Clarence', 62],
    ] as const) {
      const character = await createCharacter(alice, name, 'fighter', seed);
      await alice.client.addToRoster(tableId, character.id);
    }
    const ws = await connect(server, alice, tableId);
    const started = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: 7,
    });
    const send = async (command: Record<string, unknown>) => {
      const result = await referee.client.sendCommand(tableId, command as unknown as Command);
      if (!result.accepted)
        throw new Error(`${String(command.command_type)}: ${JSON.stringify(result.rejections)}`);
      return result;
    };
    const types = new Set<string>();
    const log = (events: readonly GameEvent[]) => {
      for (const event of events) types.add(event.event_type);
    };

    // The referee blinds Clarence and lifts it, so the players' copies hold effect ids (osrlib 2.19.0, #612).
    log(
      (
        await send({
          command_type: 'set_member_condition',
          character_id: 'character-0002',
          condition: 'blind',
        })
      ).events,
    );
    log(
      (
        await send({
          command_type: 'clear_member_condition',
          character_id: 'character-0002',
          condition: 'blind',
        })
      ).events,
    );
    // A day passes, so the clock reaches dusk and dawn, and the referee rolls a span, a blow, and a heal.
    log((await send({ command_type: 'advance_time', n: 1, unit: 'day' })).events);
    log((await send({ command_type: 'advance_time', n_dice: '1d4', unit: 'turn' })).events);
    log(
      (await send({ command_type: 'damage_member', character_id: 'character-0001', amount_dice: '1d2' }))
        .events,
    );
    log(
      (
        await send({
          command_type: 'heal_member',
          character_id: 'character-0001',
          amount_dice: '1d2',
          healing_source: 'natural',
        })
      ).events,
    );
    log(
      (
        await send({
          command_type: 'grant_valuable',
          character_id: 'character-0002',
          kind: 'gem',
          value_gp: 50,
        })
      ).events,
    );

    // In the priory, the referee rules on the goblins' morale, and the party fights a round.
    log(
      (await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' }))
        .events,
    );
    log(
      (
        await send({
          command_type: 'spawn_monsters',
          template_id: 'goblin',
          count_fixed: 3,
          distance_feet: 30,
        })
      ).events,
    );
    let game = await alice.client.getGame(tableId);
    const groupId = game.view.encounter?.groups[0]?.id ?? '';
    log((await send({ command_type: 'set_group_morale', group_id: groupId, score: 7 })).events);
    const ruled = JSON.stringify(await referee.client.getRefereeState(tableId));
    expect(ruled).toContain('"morale_ruling"');
    if (game.mode === 'encounter')
      log((await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).events);
    for (let round = 0; round < 2; round += 1) {
      game = await alice.client.getGame(tableId);
      if (game.mode !== 'battle') break;
      for (const id of game.view.encounter?.declarers ?? [])
        await alice.client.declare(tableId, id, { action: 'move', move: 'close', target_group_id: groupId });
      await referee.client.resolveRound(tableId);
      const entry = (await referee.client.getFeed(tableId)).entries.filter((e) => e.kind === 'game').at(-1);
      if (entry?.kind === 'game') log(entry.events);
    }
    if ((await alice.client.getGame(tableId)).mode !== 'exploring')
      log((await send({ command_type: 'set_group_morale', group_id: groupId, score: null })).events);
    ws.close();

    for (const type of [...REFEREE_EVENTS, 'member_moved']) expect(types, type).toContain(type);

    // A player's copy of every player event holds nothing the engine's own copy blanks, and the group fields arrive.
    const report = await comparePlayerCopies(server, started.session_id, [
      'character-0001',
      'character-0002',
    ]);
    expect(report.problems).toEqual([]);
    expect(report.types).toEqual(expect.arrayContaining(['condition_gained', 'condition_removed']));
    const playerEvents = (await alice.client.listEvents(tableId, { limit: 500 })).events;
    // A player's feed and socket carry the players' effect ids, never the referee's.
    const playerTexts = [
      JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 })),
      JSON.stringify(ws.messages),
    ];
    for (const text of playerTexts) {
      expect(text).toContain('"effect_id":"player-effect-');
      expect(text).not.toMatch(/"effect_id":"effect-/);
      expect(text).not.toMatch(/"player_effect_id":"/);
    }
    const moved = playerEvents.find((e) => e.event_type === 'member_moved') as
      Record<string, unknown> | undefined;
    expect(moved).toMatchObject({ group_label: 'goblin', group_label_plural: 'goblins' });
    expect(typeof moved?.group_count).toBe('number');

    // The referee's own data has each field the checks below look for, so each check means something.
    const refereeTexts = JSON.stringify([
      await referee.client.getRefereeState(tableId),
      await referee.client.getFeed(tableId, { limit: 200 }),
    ]);
    for (const type of REFEREE_EVENTS) expect(refereeTexts, type).toContain(`"${type}"`);
    // The sample adventure keys no lair, leader, or disguise, so those three fields are checked for absence only.
    for (const field of ['"trap_beliefs"', '"morale_checks_held"'])
      expect(refereeTexts, field).toContain(field);
    const adventure = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    expect(adventure).toContain('"chance_in_six"');

    // None of it reaches a player through the feed, the events route, or the WebSocket.
    const channels = [
      ['feed', JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 }))],
      ['events', JSON.stringify(playerEvents)],
      ['socket', JSON.stringify(ws.messages)],
      ['game', JSON.stringify(await alice.client.getGame(tableId))],
    ] as const;
    for (const [channel, text] of channels) {
      if (channel !== 'game') expect(text, channel).toContain('"member_moved"');
      for (const type of REFEREE_EVENTS) expect(text, `${channel}: ${type}`).not.toContain(`"${type}"`);
      for (const field of REFEREE_FIELDS) expect(text, `${channel}: ${field}`).not.toContain(field);
      expect(text, channel).not.toContain('"visibility":"referee"');
    }
    expect(findRefereeData([...alice.received, JSON.stringify(ws.messages)])).toEqual([]);
  }, 300_000);

  it('refuses each new referee command from a player with referee_command', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const character = await createCharacter(alice, 'Brenna', 'fighter', 61);
    await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    const spawned = await referee.client.sendCommand(tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 30,
    } as unknown as Command);
    const groupId = spawned.game.view.encounter?.groups[0]?.id ?? 'group-0001';
    const commands = [
      { command_type: 'grant_valuable', character_id: 'character-0001', kind: 'gem', value_gp: 10 },
      { command_type: 'set_group_morale', group_id: groupId, score: 2 },
    ];
    for (const command of commands)
      await expect(
        alice.client.sendCommand(tableId, command as unknown as Command),
        command.command_type,
      ).rejects.toSatisfy((error) => isProblem(error, 'referee_command'));
    for (const command of commands) {
      const sent = await referee.client.sendCommand(tableId, command as unknown as Command);
      expect(sent.accepted, command.command_type).toBe(true);
    }
  });
});
