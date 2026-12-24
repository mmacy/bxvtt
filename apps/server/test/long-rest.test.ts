/** A rest of 28 days, which is one command, one entry, and a few lines, in town and in the priory of The Drowned Bell. */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvents } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
} from './helpers';

const ADVENTURE_ID = 'sample:the-drowned-bell';
const LONG = { command_type: 'rest', kind: 'day', days: 28 } as const;

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('a rest of 28 days, in %s', (_name, kind) => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    const ruth = await createUser(server, 'Ruth');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    if (kind === 'present') startGamesAsBefore(server);
    if (kind === 'refereed') {
      tableId = (await createTable(ruth, [alice, bob])).id;
      const wren = await createCharacter(alice, 'Wren', 'fighter', 21, tableId);
      await alice.client.addToRoster(tableId, wren.id);
      const odo = await createCharacter(bob, 'Odo', 'fighter', 24, tableId);
      await bob.client.addToRoster(tableId, odo.id);
      await ruth.client.updateTable(tableId, {
        settings: { party_control: 'caller', caller_user_id: alice.id },
      });
    } else {
      const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
      await bob.client.joinTable(table.invite_code);
      tableId = table.id;
      await alice.client.rollParty(tableId, { seed: 41 });
    }
    const starter = kind === 'refereed' ? ruth : alice;
    await starter.client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: 22 });
  }, 60_000);

  afterAll(async () => {
    await server.close();
  });

  /** The entries of the feed that a person reads, with a rest in them. */
  const rests = async (user: TestUser): Promise<GameEntry[]> =>
    (await user.client.getFeed(tableId, { limit: 50 })).entries.filter(
      (entry): entry is GameEntry =>
        entry.kind === 'game' && entry.events.some((event) => event.event_type === 'rest_ended'),
    );
  const lines = (entry: GameEntry, game: GameState): string[] =>
    describeEvents(
      entry.events,
      {
        ...contextFromPlayerView(game.view),
        entryRounds: game.view.clock_rounds,
        startHour: game.start_hour ?? null,
      },
      { only: 'player' },
    ).map((line) => line.text);

  it('is one entry of a few lines in town, and ends when the view said', async () => {
    const before = await alice.client.getGame(tableId);
    const day = before.view.rests.find((rest) => rest.kind === 'day');
    if (day === undefined) throw new Error('The view has no rest of a day.');
    expect(day.can_be_interrupted).toBe(false);
    const { game, accepted } = await alice.client.sendCommand(tableId, LONG);
    expect(accepted).toBe(true);
    // The one sum the rest card makes.
    expect(game.view.clock_rounds).toBe(day.ends_clock_rounds + 27 * 8640);
    for (const user of [alice, bob]) {
      const [entry, ...others] = await rests(user);
      if (entry === undefined) throw new Error('No entry.');
      expect(others).toEqual([]);
      expect(findRefereeData([JSON.stringify(entry)])).toEqual([]);
      const text = lines(entry, game);
      expect(text.length).toBeLessThanOrEqual(5);
      expect(text.at(-1)).toMatch(/^The party rests until Day 29, \d\d:\d\d\.$/);
    }
  });

  it('says what stopped it in the dungeon', async () => {
    const { game } = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'priory',
    });
    expect(game.view.rests.every((rest) => rest.can_be_interrupted)).toBe(true);
    const after = await alice.client.sendCommand(tableId, LONG);
    expect(after.accepted).toBe(true);
    const entry = (await rests(bob)).at(-1);
    if (entry === undefined) throw new Error('No entry.');
    expect(findRefereeData([JSON.stringify(entry)])).toEqual([]);
    const ended = entry.events.find((event) => event.event_type === 'rest_ended');
    expect(ended).toMatchObject({ days_asked: 28 });
    expect(ended).not.toMatchObject({ reason: 'completed' });
    const text = lines(entry, after.game);
    expect(text.filter((line) => / rest (is interrupted|ends)/.test(line))).toHaveLength(1);
  });
});
