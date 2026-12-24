/**
 * Groups that the party meets and leaves calm, in The Toll Road (see `fixtures/README.md`): parting from one, the view of
 * the room while it stands there, going up to it again, and a trap that carries the party off during a calm meeting.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
  viewHere,
} from './helpers';

const FIXTURE = new URL('fixtures/toll-road.adventure.json', import.meta.url);
const ADVENTURE_ID = 'sample:toll';

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('a calm group in %s', (_name, kind) => {
  let server: TestServer;
  let ruth: TestUser;
  /** Plays Wren, and is the caller at a table with a referee. */
  let alice: TestUser;
  /** Plays Odo. */
  let bob: TestUser;
  let tableId: string;

  /** Sends a command that has to be accepted. */
  const must = async (user: TestUser, command: Record<string, unknown>) => {
    const result = await user.client.sendCommand(tableId, command as Command);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result;
  };
  const step = (user: TestUser, direction: string) => must(user, { command_type: 'move_party', direction });

  /** The room where the party stands. */
  const room = (game: GameState) => {
    const { position, level_number } = game.view.location;
    return game.view.explored
      .find((level) => level.level_number === level_number)
      ?.areas.find((area) => area.cells.some(([x, y]) => x === position?.[0] && y === position[1]));
  };

  const use = async (words: string): Promise<Command> => {
    const feature = viewHere(await alice.client.getGame(tableId))?.features.find((each) =>
      each.description.includes(words),
    );
    return {
      command_type: 'use_feature',
      feature_id: feature?.id ?? '',
      use_id: feature?.uses[0]?.id ?? '',
    } as Command;
  };

  const newestSave = async () => (await alice.client.listSaves(tableId)).items[0];

  beforeAll(async () => {
    server = await startServer({}, { 'toll.json': await readFile(FIXTURE, 'utf8') });
    ruth = await createUser(server, 'Ruth');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    if (kind === 'present') startGamesAsBefore(server);
    const refereed = kind === 'refereed';
    if (refereed) {
      tableId = (await createTable(ruth, [alice, bob])).id;
    } else {
      const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
      await bob.client.joinTable(table.invite_code);
      tableId = table.id;
    }
    for (const [user, name, seed] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const) {
      const character = await createCharacter(user, name, 'fighter', seed, tableId);
      await user.client.addToRoster(tableId, character.id);
    }
    if (refereed)
      await ruth.client.updateTable(tableId, {
        settings: { party_control: 'caller', caller_user_id: alice.id },
      });
    await (refereed ? ruth : alice).client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: 5 });
    await must(alice, { command_type: 'enter_dungeon', dungeon_id: 'toll' });
  });

  afterAll(async () => {
    await server.close();
  });

  it('opens an encounter with the author’s line the first time, and stays in the room after the party parts', async () => {
    const met = (await step(alice, 'east')).game;
    expect(met.mode).toBe('encounter');
    expect(met.view.encounter).toMatchObject({
      description: 'Two keepers play dice on a barrel.',
      stance: 'indifferent',
      pursuit_gap_feet: null,
      groups: [{ label: 'toll-keeper', count: 2, intro: 'A keeper in a wet coat.' }],
    });
    expect(room(met)).toMatchObject({ groups: [], groups_description: '' });
    // Parting is the party's decision, so at a table with a referee only the caller may do it.
    const apart = (await must(kind === 'refereed' ? alice : bob, { command_type: 'part_ways' })).game;
    expect(apart.mode).toBe('exploring');
    expect(room(apart)).toMatchObject({
      name: 'Gatehouse',
      groups: [{ label: 'toll-keeper', count: 2, stance: 'indifferent' }],
      groups_description: 'Two keepers play dice on a barrel.',
    });
  });

  it('opens it again at the same mood when the party approaches, with the autosave of any meeting', async () => {
    const before = await newestSave();
    const met = await must(alice, { command_type: 'approach' });
    expect(met.game.mode).toBe('encounter');
    expect(met.game.view.encounter).toMatchObject({ stance: 'indifferent', evade_returns_to: null });
    expect(met.events.map((event) => event.event_type)).not.toContain('reaction_rolled');
    const save = await newestSave();
    expect(save?.id).not.toBe(before?.id);
    expect(save).toMatchObject({
      autosave: true,
      mode: 'encounter',
      label: 'Autosave: Met 2 toll-keepers in the toll road, level 1',
    });
    await must(alice, { command_type: 'part_ways' });
  });

  it('lets the party walk past, with no event, and gives the line that holds now', async () => {
    await step(alice, 'east');
    const stable = (await step(alice, 'east')).game;
    expect(stable.view.encounter?.groups.map((group) => group.label)).toEqual(['groom', 'toll-keeper']);
    await must(alice, await use('rope'));
    const { game } = await must(alice, { command_type: 'part_ways' });
    expect(room(game)?.groups.map(({ label, count, stance }) => [label, count, stance])).toEqual([
      ['groom', 1, 'friendly'],
      ['toll-keeper', 3, 'friendly'],
    ]);
    await step(alice, 'west');
    const back = await step(alice, 'west');
    expect(back.game.mode).toBe('exploring');
    // Nothing in the answer says that the room reads differently, so a client compares the texts.
    expect(back.events.map((event) => event.event_type)).toEqual(['party_moved', 'location_entered']);
    expect(room(back.game)?.groups_description).toBe('The keepers stand at the window and listen.');
  });

  it('ends the encounter before a trap carries the party off', async () => {
    await must(alice, { command_type: 'approach' });
    const { events, game } = await must(alice, await use('iron ring'));
    const types = events.map((event) => event.event_type);
    expect(types.indexOf('encounter_ended')).toBeGreaterThan(-1);
    expect(types.indexOf('encounter_ended')).toBeLessThan(types.indexOf('location_entered'));
    expect(events.find((event) => event.event_type === 'encounter_ended')).toMatchObject({
      outcome: 'departed',
    });
    expect([game.mode, room(game)?.name]).toEqual(['exploring', 'Cellar']);
    expect(room(game)?.groups).toEqual([]);
  });

  it('sends no player a group that the party hasn’t met, or the author’s notes', () => {
    const secrets = [
      'REFEREE-ONLY',
      'SECRET-LINE',
      'SECRET-GROUP',
      'SECRET-INTRO',
      'bell-secret',
      'rope-secret',
    ];
    expect(findRefereeData([...alice.received, ...bob.received], secrets)).toEqual([]);
  });
});
