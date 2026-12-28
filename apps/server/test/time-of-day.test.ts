import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { BxvttClient } from '@bxvtt/shared/client';
import { formatGameClock } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer, hearing } from './helpers';

/** The hour a formatted clock such as `Day 2, 14:20` reads. */
function clockHour(text: string): number {
  const match = /(\d{2}):\d{2}$/.exec(text);
  if (match?.[1] === undefined) throw new Error(`not a clock: ${text}`);
  return Number(match[1]);
}

describe('the clock reads the time of day the engine states', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let dataDir: string;
  let bell: string;
  /** The table the test plays at. */
  let currentTable = '';

  beforeAll(async () => {
    bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-time-'));
    server = await startServer({ dataDir }, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  /** Changes the database directly. */
  const raw = (change: (db: DatabaseSync) => void) => rawWith(dataDir, change);

  /** Removes the start hour from every stored save and game feed entry, as the server stored them before. */
  const stripStartHours = () =>
    raw((db) => {
      db.exec('UPDATE saves SET start_hour = NULL');
      db.exec(
        `UPDATE feed SET data_json = json_remove(data_json, '$.start_hour'),
         referee_json = CASE WHEN referee_json IS NULL THEN NULL ELSE json_remove(referee_json, '$.start_hour') END
         WHERE kind = 'game'`,
      );
    });

  /** The start hour a save is listed with. */
  const saveHour = async (saveId: string) =>
    (await alice.client.listSaves(currentTable)).items.find((item) => item.id === saveId)?.start_hour;

  /** The start hours of one session's game entries in a member's feed. */
  const entryHours = async (user: TestUser, sessionId: string) => {
    const entries = (await user.client.getFeed(currentTable)).entries.filter(
      (entry): entry is GameEntry => entry.kind === 'game' && entry.session_id === sessionId,
    );
    expect(entries.length).toBeGreaterThan(0);
    return new Set(entries.map((entry) => entry.start_hour));
  };

  it('records a start hour that recovers the view hour through rounds, turns, and days', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    currentTable = tableId;
    const character = await createCharacter(alice, 'Brenna', 'fighter', 61);
    await alice.client.addToRoster(tableId, character.id);
    const started = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: 7,
    });
    const check = (game: GameState) => {
      const { hour, clock_rounds: rounds } = game.view;
      expect(hour).not.toBeNull();
      expect(game.start_hour).toBe(game.view.start_hour);
      const text = formatGameClock(rounds, { startHour: game.start_hour });
      expect(clockHour(text), `${text} at round ${rounds}`).toBe(hour);
    };
    // The bell sets no start hour, so the game starts at osrlib's 8.
    expect(started.view.hour).toBe(8);
    expect(started.start_hour).toBe(8);
    expect(formatGameClock(started.view.clock_rounds, { startHour: started.start_hour })).toBe(
      'Day 1, 08:00',
    );
    check(started);

    const spans: Array<[number, 'round' | 'turn' | 'day']> = [
      [7, 'round'],
      [359, 'round'],
      [5, 'turn'],
      [48, 'turn'],
      [1, 'day'],
      [53, 'turn'],
      [3, 'day'],
      [1, 'round'],
    ];
    for (const [n, unit] of spans) {
      const result = await referee.client.sendCommand(tableId, {
        command_type: 'advance_time',
        n,
        unit,
      } as unknown as Command);
      expect(result.accepted, `${n} ${unit}`).toBe(true);
      check(await referee.client.getGame(tableId));
      check(await alice.client.getGame(tableId));
    }

    // Each feed entry and each save carries the same start hour, so it reads the same moment the same way.
    // The referee's feed has every entry, and a player's copy of an entry carries the same hour.
    const feed = await referee.client.getFeed(tableId);
    const games = feed.entries.filter((entry): entry is GameEntry => entry.kind === 'game');
    expect(games.length).toBeGreaterThanOrEqual(spans.length);
    for (const entry of games) expect(entry.start_hour).toBe(8);
    const seen = (await alice.client.getFeed(tableId)).entries.filter(
      (entry): entry is GameEntry => entry.kind === 'game',
    );
    for (const entry of seen) expect(entry.start_hour).toBe(8);
    const save = await alice.client.createSave(tableId, 'Midway');
    expect(save.start_hour).toBe(8);
    const game = await alice.client.getGame(tableId);
    expect(formatGameClock(save.clock.rounds, { startHour: save.start_hour })).toBe(
      formatGameClock(game.view.clock_rounds, { startHour: game.start_hour }),
    );

    // The host upgrades the server during the game. The saves and feed entries stored before then lack a start hour,
    // and so does the table's game record.
    const firstSession = game.session_id;
    await server.close({ keepInBxapi: true });
    stripStartHours();
    raw((db) =>
      db.exec(`UPDATE tables SET game_json = json_remove(game_json, '$.start_hour', '$.sessions')`),
    );
    server = await startServer({ dataDir }, { 'the-drowned-bell.json': bell });
    referee = {
      ...referee,
      client: hearing(server, new BxvttClient({ baseUrl: server.url, token: referee.token })),
    };
    alice = {
      ...alice,
      client: hearing(server, new BxvttClient({ baseUrl: server.url, token: alice.token })),
    };

    // The game's start hour never changes, so its older records take it and read the same moment as the clock.
    expect((await referee.client.getGame(tableId)).start_hour).toBe(8);
    expect(await saveHour(save.id)).toBe(8);
    expect(await entryHours(referee, firstSession)).toEqual(new Set([8]));
    expect(await entryHours(alice, firstSession)).toEqual(new Set([8]));

    // Another game at the table: the first game's records have no start hour the server knows, so they read the
    // elapsed clock, and the new game's records take its start hour.
    await referee.client.endGame(tableId);
    const second = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: 8,
    });
    await referee.client.sendCommand(tableId, {
      command_type: 'advance_time',
      n: 1,
      unit: 'turn',
    } as unknown as Command);
    stripStartHours();
    expect(await saveHour(save.id)).toBeNull();
    expect(await entryHours(referee, firstSession)).toEqual(new Set([undefined]));
    expect(await entryHours(referee, second.session_id)).toEqual(new Set([8]));

    // A restored save continues the game it was made from, so that game's records take the start hour again.
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.start_hour).toBe(8);
    expect(await saveHour(save.id)).toBe(8);
    expect(await entryHours(referee, firstSession)).toEqual(new Set([8]));
    expect(await entryHours(alice, firstSession)).toEqual(new Set([8]));
    expect(await entryHours(referee, second.session_id)).toEqual(new Set([undefined]));
  });
});

/** Opens the server's database for a direct change, as a release before this one would have left it. */
function rawWith(dataDir: string, change: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(join(dataDir, 'bxvtt.db'));
  try {
    change(db);
  } finally {
    db.close();
  }
}
