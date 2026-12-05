import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { clockStartHour, formatGameClock } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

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

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-time-'));
    server = await startServer({ dataDir }, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it('records a start hour that recovers the view hour through rounds, turns, and days', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    const character = await createCharacter(alice, 'Brenna', 'fighter', 61);
    await alice.client.addToRoster(tableId, character.id);
    const started = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: 7,
    });
    const check = (game: GameState) => {
      const { hour, clock_rounds: rounds } = game.view;
      expect(hour).not.toBeNull();
      expect(game.start_hour).toBe(clockStartHour(hour, rounds));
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

    // A save and a feed entry stored before the server recorded the start hour read as the elapsed time, as before.
    const raw = new DatabaseSync(join(dataDir, 'bxvtt.db'));
    raw.prepare('UPDATE saves SET start_hour = NULL WHERE id = ?').run(save.id);
    raw.exec(
      `UPDATE feed SET data_json = json_remove(data_json, '$.start_hour'),
       referee_json = CASE WHEN referee_json IS NULL THEN NULL ELSE json_remove(referee_json, '$.start_hour') END
       WHERE kind = 'game'`,
    );
    raw.close();
    const saves = await alice.client.listSaves(tableId);
    expect(saves.items.find((item) => item.id === save.id)?.start_hour).toBeNull();
    const older = (await referee.client.getFeed(tableId)).entries.filter(
      (entry): entry is GameEntry => entry.kind === 'game',
    );
    for (const entry of older) expect(entry.start_hour).toBeUndefined();
  });
});
