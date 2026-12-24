/** A rest of 28 days, which is one command, one entry, and a few lines, in town and in the priory of The Drowned Bell. */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdventureDocument, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvents, describeGameEntry } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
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
    describeGameEntry(entry, contextFromPlayerView(game.view), { only: 'player' }).map((line) => line.text);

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
      expect(entry.rest_in_town).toBe(true);
      expect(text).toContain('The party eats and drinks for 28 days.');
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
    expect(entry).not.toHaveProperty('rest_in_town');
    const ended = entry.events.find((event) => event.event_type === 'rest_ended');
    expect(ended).toMatchObject({ days_asked: 28 });
    expect(ended).not.toMatchObject({ reason: 'completed' });
    const text = lines(entry, after.game);
    expect(text.filter((line) => / rest (is interrupted|ends)/.test(line))).toHaveLength(1);
  });
});

describe.each(['absent', 'present'] as const)('long rests in a cave, with `referee: %s`', (kind) => {
  let server: TestServer;
  let alice: TestUser;
  let tableId: string;
  let game: GameState;

  /** Has the game service do what only a referee can, and reads the game again. */
  const force = async (commands: Array<Record<string, unknown>>) => {
    for (const command of commands) {
      const response = await fetch(`${BXAPI_URL}/v1/sessions/${game.session_id}/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      });
      expect(await response.json()).toMatchObject({ accepted: true });
    }
    // The server finds out from the next command, which it refuses because the game changed first.
    await alice.client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).catch(() => undefined);
    game = await alice.client.getGame(tableId);
  };
  /** Rests, and returns the lines of the player's story with what each member's hit points did. */
  const rest = async (days: number) => {
    const before = game;
    const result = await alice.client.sendCommand(tableId, { command_type: 'rest', kind: 'day', days });
    expect(result.accepted).toBe(true);
    game = result.game;
    const ctx = {
      ...contextFromPlayerView(game.view),
      entryRounds: game.view.clock_rounds,
      startHour: game.start_hour ?? null,
    };
    const change = (index: number) =>
      (game.view.party[index]?.current_hp ?? 0) - (before.view.party[index]?.current_hp ?? 0);
    return { lines: describeEvents(result.events, ctx, { only: 'player' }).map((line) => line.text), change };
  };

  beforeAll(async () => {
    const text = await readFile(new URL('./fixtures/long-watch.adventure.json', import.meta.url), 'utf8');
    server = await startServer();
    if (kind === 'present') startGamesAsBefore(server);
    alice = await createUser(server, 'Alice');
    const { adventure } = await alice.client.addPlayableAdventure(JSON.parse(text) as AdventureDocument);
    tableId = (await alice.client.createTable({ kind: 'no_referee', adventure_id: adventure.id })).id;
    await alice.client.rollParty(tableId, { seed: 41 });
    await alice.client.startGame(tableId, { adventure_id: adventure.id, seed: 7 });
    game = (await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'cave' }))
      .game;
  }, 60_000);

  afterAll(async () => {
    await server.close();
  });

  it('tells what each member healed, which stops at their most hit points, and one line for shared food', async () => {
    const [first, second, , , , last] = game.view.party;
    if (first === undefined || second === undefined || last === undefined)
      throw new Error('No party of six.');
    await force([
      { command_type: 'damage_member', character_id: first.id, amount: 1 },
      { command_type: 'damage_member', character_id: second.id, amount: second.max_hp - 1 },
      // The others run out of their own rations and eat from this pack.
      { command_type: 'grant_item', character_id: last.id, item_id: 'rations_standard', quantity: 600 },
    ]);
    const { lines, change } = await rest(10);
    expect(change(0)).toBe(1);
    expect(change(1)).toBe(second.max_hp - 1);
    expect(lines).toEqual([
      "The party eats and drinks 10 days' rations.",
      `${first.name} regains 1 hit point.`,
      `${second.name} regains ${second.max_hp - 1} hit points.`,
      expect.stringMatching(/^The party rests until Day 11, /),
    ]);
  });

  it('keeps what happens on a day in the middle', async () => {
    const [first] = game.view.party;
    const { lines, change } = await rest(10);
    // The rock does 2 damage, and the days after it heal them.
    expect(change(0)).toBe(0);
    expect(lines).toContain(`${first?.name} takes 2 damage.`);
    expect(lines).toContain(`${first?.name} regains 2 hit points.`);
    expect(lines.filter((line) => line.includes('A rock falls from the roof.'))).toHaveLength(1);
    expect(lines.filter((line) => /rations/.test(line))).toHaveLength(2);
    expect(lines.at(-1)).toMatch(/^The party rests until Day 21, /);
  });

  it('is a few lines when the game ends during it', async () => {
    const { lines } = await rest(28);
    expect(game.mode).toBe('game_over');
    expect(lines.filter((line) => /rations/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => /^The party rests/.test(line))).toHaveLength(1);
    expect(lines.filter((line) => line.includes('The sea fills the cave.'))).toHaveLength(1);
  });
});
