import { readFile } from 'node:fs/promises';
import { isProblem } from '@bxvtt/shared/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import {
  comparePlayerCopies,
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  startServer,
} from './helpers';

/**
 * A player's copy of an event, as bxvtt makes it, against the copy the engine makes of the same event
 * (osrlib's `player_copy`, which bxapi sends for `visibility=player`). The engine blanks the authored IDs and the
 * numbers that name a creature's kind: a trap's `trap_ref`, a search's `found`, a defeat's `template_id` and `xp`, a
 * turning's `template_id`, `column`, and `threshold`, and a drain's `spawn_consequence`. bxvtt asks for referee
 * events and makes each player's copy itself, so its copy must hold none of what the engine's blanks. It may omit
 * more, because it also removes the numbers behind a monster's attack, saving throw, and damage, which the engine keeps.
 */
describe("a player's copy of an event against the engine's", () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    const root = findRepoRoot();
    const bell = await readFile(`${root}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  it('leaves out what the engine blanks from a room trap, a search, and a treasure trap', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const kit = [
      { item_id: 'leather' },
      { item_id: 'dagger' },
      { item_id: 'thieves_tools' },
      { item_id: 'torch' },
      { item_id: 'torch' },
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
      52,
    );
    await alice.client.addToRoster(tableId, thief.id);
    await alice.client.addToRoster(tableId, (await createCharacter(alice, 'Brenna', 'fighter', 51)).id);
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    const started = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: Number(process.env.PC_SEED ?? 8),
    });
    const send = (command: Record<string, unknown>) => referee.client.sendCommand(tableId, command as never);
    const place = (x: number, y: number) =>
      send({
        command_type: 'place_party',
        location: {
          kind: 'dungeon',
          dungeon_id: 'priory',
          level_number: 1,
          position: [x, y],
          facing: 'north',
        },
      });
    await send({ command_type: 'enter_dungeon', dungeon_id: 'priory' });
    // The scriptorium's room trap: the thief searches for it from cells of the room until she finds it.
    let found = false;
    const cells = Array.from({ length: 22 }, (_, k) => [9 + Math.floor(k / 4), 2 + (k % 4)] as const);
    for (const [x, y] of cells) {
      await place(x, y);
      for (const member of ['character-0001', 'character-0002']) {
        const search = () => send({ command_type: 'search', character_id: member, kind: 'room_traps' });
        let searched = await search();
        if (searched.rejections.some((r) => r.code === 'exploration.action.requires_light')) {
          await send({
            command_type: 'light_source',
            character_id: member,
            item_id: 'torch',
            until_lit: true,
          });
          searched = await search();
        }
        // A wandering monster can interrupt. The referee sends it away.
        if (searched.game.mode !== 'exploring')
          await send({ command_type: 'end_encounter', outcome: 'departed' });
        if (
          searched.events.some(
            (event) => event.event_type === 'search_completed' && (event.found ?? []).length > 0,
          )
        )
          found = true;
      }
      if (found) break;
    }
    expect(found).toBe(true);
    // A room trap that springs when the party walks in through the door.
    await place(8, 3);
    await send({
      command_type: 'set_door_state',
      dungeon_id: 'priory',
      level_number: 1,
      x: 9,
      y: 3,
      direction: 'west',
      open: true,
    });
    await send({ command_type: 'move_party', direction: 'east' });
    // The warden's chest has a treasure trap. The party settles the guards, and the thief takes the chest.
    await place(26, 15);
    await send({
      command_type: 'set_door_state',
      dungeon_id: 'priory',
      level_number: 1,
      x: 26,
      y: 16,
      direction: 'north',
      open: true,
    });
    await send({ command_type: 'move_party', direction: 'south' });
    await send({ command_type: 'end_encounter', outcome: 'departed', resolve_area: true });
    const here = await place(26, 17);
    const chest = here.game.view.explored[0]?.features.find((feature) => feature.kind === 'treasure_cache');
    await send({ command_type: 'inspect_treasure', character_id: 'character-0001', feature_id: chest?.id });
    await send({ command_type: 'take_treasure', feature_id: chest?.id });
    const report = await comparePlayerCopies(server, started.session_id, [
      'character-0001',
      'character-0002',
    ]);
    expect(report.types).toEqual(expect.arrayContaining(['search_completed', 'trap']));
    expect(report.problems).toEqual([]);

    // The referee's ruling on the trap is a referee event: no player receives it or the trap's authored ID. The
    // player view shows the party the trap's new state, which is `removed` after a disarm, because the party knows it.
    const ruled = await send({
      command_type: 'set_trap_state',
      dungeon_id: 'priory',
      level_number: 1,
      area_id: 'scriptorium',
      state: 'disarmed',
    });
    expect(ruled.accepted).toBe(true);
    expect(ruled.events.map((event) => [event.event_type, event.visibility])).toEqual([
      ['trap_state_set', 'referee'],
    ]);
    expect(JSON.stringify(await referee.client.getFeed(tableId, { limit: 200 }))).toContain('trap_state_set');
    const playerFeed = JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 }));
    expect(playerFeed).not.toContain('trap_state_set');
    // The area's authored ID reaches a player only as the room the party entered, never as a trap's reference.
    expect(playerFeed).not.toContain('priory:1:scriptorium');
    expect(playerFeed).not.toContain('room_trap:scriptorium');
    expect(JSON.stringify(await alice.client.listEvents(tableId))).not.toContain('trap_state_set');
    expect(alice.received.join('')).not.toContain('trap_state_set');
    const view = (await alice.client.getGame(tableId)).view;
    expect(view.explored.flatMap((level) => level.areas.map((area) => area.trap_state))).toContain('removed');
    // The command is the referee's: a player who sends it anyway is refused before bxapi sees it, and a player is
    // not offered it.
    await expect(
      alice.client.sendCommand(tableId, {
        command_type: 'set_trap_state',
        dungeon_id: 'priory',
        level_number: 1,
        area_id: 'scriptorium',
        state: 'armed',
      }),
    ).rejects.toSatisfy((error) => isProblem(error, 'referee_command') && error.status === 403);
    const offered = (await alice.client.getGame(tableId)).commands.map((command) => command.command_type);
    expect(offered).not.toContain('set_trap_state');
    expect(offered).toContain('set_party_columns');
  });
});
