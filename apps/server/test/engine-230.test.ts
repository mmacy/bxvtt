import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { describeEvents, emptyContext, extendContextWithEntryNames } from '@bxvtt/shared/text';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

/** The provisions events of a game entry, as the player's copy holds them. */
function provisions(entry: GameEntry) {
  return entry.events.filter(
    (event): event is Extract<GameEntry['events'][number], { event_type: 'provisions' }> =>
      event.event_type === 'provisions',
  );
}

describe('osrlib 2.30.0: the party eats from what it carries together', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let ids: Record<string, string>;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { deprivation_penalties: true } },
    });
    for (const [name, seed] of [
      ['Wren', 21],
      ['Osric', 22],
      ['Tamsin', 23],
    ] as const) {
      const character = await createCharacter(alice, name, 'fighter', seed);
      await alice.client.addToRoster(tableId, character.id);
    }
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    const game = await alice.client.getGame(tableId);
    ids = Object.fromEntries(game.view.party.map((member) => [member.name, member.id]));
  });

  afterAll(async () => {
    await server.close();
  });

  it("feeds the members with no rations from Wren's pack, and the feed names her as the one who shared", async () => {
    const wren = ids.Wren ?? '';
    // A grant puts one ration in the pack, so six feed the party of three for two days.
    for (let i = 0; i < 6; i += 1) {
      await referee.client.sendCommand(tableId, {
        command_type: 'grant_item',
        character_id: wren,
        item_id: 'rations_standard',
      });
    }
    await referee.client.sendCommand(tableId, {
      command_type: 'grant_item',
      character_id: wren,
      item_id: 'waterskin',
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    const before: GameState = await alice.client.getGame(tableId);
    const supplies = before.view.supplies;
    // Three members share Wren's rations, and her one waterskin waters them all.
    expect(supplies?.rations).toBe(6);
    expect(supplies?.food_days).toBe(2);
    expect(supplies?.food_days_shared).toBe(supplies?.food_days);
    expect(supplies?.water_short_ids).toEqual([]);

    await referee.client.sendCommand(tableId, { command_type: 'advance_time', unit: 'day', n: 1 });
    const page = await alice.client.getFeed(tableId, { limit: 50 });
    const entry = page.entries.find(
      (candidate): candidate is GameEntry =>
        candidate.kind === 'game' && candidate.events.some((event) => event.event_type === 'provisions'),
    );
    if (entry === undefined) throw new Error('The feed has no entry for the day that passed.');
    const meals = provisions(entry);
    const shared = meals.filter((event) => event.kind === 'food' && event.from_id === wren);
    expect(shared.map((event) => event.character_id).sort()).toEqual([ids.Osric, ids.Tamsin].sort());
    expect(meals.filter((event) => event.code === 'exploration.provisions.short')).toEqual([]);

    const lines = describeEvents(entry.events, extendContextWithEntryNames(emptyContext(), entry.names), {
      only: 'player',
    }).map((line) => line.text);
    expect(lines).toContain("The party eats and drinks the day's rations.");
    expect(lines).toContain("Wren shares the day's food with Osric and Tamsin.");
    expect(lines.some((line) => line.includes('shared by'))).toBe(false);
    expect(lines.join('\n')).not.toMatch(/has no (food|water)/);
  });

  it("reads each of several days on its own, in the players' feed and the referee's alike", async () => {
    // Three rations are left, so the party eats on the first of the two days and goes hungry on the second.
    await referee.client.sendCommand(tableId, { command_type: 'advance_time', unit: 'day', n: 2 });
    const read = async (user: TestUser) => {
      const page = await user.client.getFeed(tableId, { limit: 5 });
      const entry = page.entries.findLast(
        (candidate): candidate is GameEntry =>
          candidate.kind === 'game' && candidate.events.some((event) => event.event_type === 'provisions'),
      );
      if (entry === undefined) throw new Error('The feed has no entry for the days that passed.');
      return describeEvents(entry.events, extendContextWithEntryNames(emptyContext(), entry.names)).map(
        (line) => line.text,
      );
    };
    const days = [
      "The party eats and drinks the day's rations.",
      "Wren shares the day's food with Osric and Tamsin.",
      'The party has no food for the day.',
      "The party drinks the day's water.",
    ];
    const meals = (lines: string[]) => lines.filter((line) => /the day|for the day/.test(line));
    expect(meals(await read(alice))).toEqual(days);
    expect(meals(await read(referee))).toEqual(days);
  });
});
