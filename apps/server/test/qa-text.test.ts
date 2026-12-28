import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEntry } from '@bxvtt/shared/protocol';
import { describeGameEntry, emptyContext } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, findRefereeData, startServer } from './helpers';

/** The player's game entries, newest last. */
async function gameEntries(user: TestUser, tableId: string): Promise<GameEntry[]> {
  const page = await user.client.getFeed(tableId, { limit: 200 });
  return page.entries.filter((entry): entry is GameEntry => entry.kind === 'game');
}

/** The text of an entry for a player who has only the entry and the names it recorded. */
function narrate(entry: GameEntry) {
  return describeGameEntry(entry, emptyContext(), { only: 'player' }).map((line) => line.text);
}

describe('text from the QA pass', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  const characterIds: string[] = [];

  beforeAll(async () => {
    const root = findRepoRoot();
    server = await startServer(
      {},
      {
        'the-drowned-bell.json': await readFile(`${root}/adventures/the-drowned-bell.json`, 'utf8'),
        'toll-without-map.json': await readFile(
          `${root}/apps/server/test/fixtures/toll-without-map.adventure.json`,
          'utf8',
        ),
      },
    );
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    // Alice rolls her characters at a table of their own, before the tables the tests play at.
    await createTable(referee, [alice], 'Characters');
    for (const [name, seed] of [
      ['Brenna', 60],
      ['Mira', 61],
      ['Osric', 62],
    ] as const) {
      characterIds.push((await createCharacter(alice, name, 'fighter', seed)).id);
    }
  });

  afterAll(async () => {
    await server.close();
  });

  async function table(adventureId: string): Promise<string> {
    const tableId = (await createTable(referee, [alice], adventureId)).id;
    for (const id of characterIds) await alice.client.addToRoster(tableId, id);
    await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 7 });
    return tableId;
  }

  it("names the dungeon for players once the party enters it, and reads a leading 'The' as 'the' (D-210, D-404, D-208)", async () => {
    const tableId = await table('sample:the-drowned-bell');
    const entered = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'priory',
    });
    // The player view gains the dungeon's description once the party enters it.
    expect(entered.game.view.dungeons).toEqual([
      {
        id: 'priory',
        name: "The priory on Corvane's Holm",
        description:
          "Corvane's Holm is a low island of reeds and fallen walls, a long pull across the Grey Mere from Hollin Ferry. The priory's cloister stands roofless, and at its west end the stump of the bell tower ends in a ragged crown of stone. Grey water fills every hollow in the ground. A path of old flagstones runs up from the shore to the gatehouse.",
      },
    ]);
    const [entry] = (await gameEntries(alice, tableId)).slice(-1);
    if (entry === undefined) throw new Error('no game entry');
    expect(entry.names?.dungeons).toEqual({ priory: "The priory on Corvane's Holm" });
    expect(entry.names?.levels).toEqual({ 'priory:1': 'The Undercroft' });
    // A new browser that has only the entry names the dungeon and the level too.
    expect(narrate(entry)[0]).toBe("The party enters the Undercroft in the priory on Corvane's Holm.");
    const saves = await alice.client.listSaves(tableId);
    expect(saves.items.map((save) => save.label)).toContain("Autosave: Entered the priory on Corvane's Holm");
  });

  it('names the level the party goes down and back up to, in the same words for a player and the referee (F-28, F-29)', async () => {
    const tableId = await table('sample:the-drowned-bell');
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'priory', level_number: 1, position: [3, 3], facing: 'east' },
    });
    const down = await alice.client.sendCommand(tableId, { command_type: 'use_stairs' });
    expect(down.accepted).toBe(true);
    const up = await alice.client.sendCommand(tableId, { command_type: 'use_stairs' });
    expect(up.accepted).toBe(true);
    for (const user of [alice, referee]) {
      const entries = await gameEntries(user, tableId);
      const stairs = (revision: number) => {
        const entry = entries.find((candidate) => candidate.revision === revision);
        if (entry === undefined) throw new Error('no stairs entry');
        return narrate(entry);
      };
      expect(stairs(down.revision)).toContain(
        "The party descends to the Crypts in the priory on Corvane's Holm.",
      );
      expect(stairs(up.revision)).toContain(
        "The party climbs to the Undercroft in the priory on Corvane's Holm.",
      );
    }
  });

  it('names the speaker of a talk and states one bearing (D-304)', async () => {
    const tableId = await table('sample:the-drowned-bell');
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [14, 21],
        facing: 'north',
      },
    });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'north' });
    expect(met.game.mode).toBe('encounter');
    const talked = await alice.client.sendCommand(tableId, {
      command_type: 'parley',
      character_id: 'character-0003',
    });
    expect(talked.accepted).toBe(true);
    const entries = await gameEntries(alice, tableId);
    const talk = entries.find((entry) => entry.command_type === 'parley');
    expect(talk?.actor_id).toBe('character-0003');
    expect(talk?.names?.groups).toEqual({
      'group-0001': { label: 'goblin', label_plural: 'goblins', count: 2, size: 2, count_before: 2 },
    });
    if (talk === undefined) throw new Error('no talk entry');
    expect(narrate(talk)[0]).toMatch(/^Osric talks to the goblins, who [a-z ]+\.$/);
    const meeting = entries.find(
      (entry) => entry.command_type === 'move_party' && entry.revision === met.revision,
    );
    if (meeting === undefined) throw new Error('no meeting entry');
    const opening = narrate(meeting);
    // osrlib 2.18.0 caps a keyed encounter's distance at the room's extent, so the goblins open at 20 feet, not 30.
    expect(opening).toContain('The party meets 2 goblins, 20 feet away.');
    // The opening stance names the goblins.
    expect(opening.filter((line) => line.startsWith('The goblins '))).toHaveLength(1);
  });

  it('lists Mag Corrie and her bodyguard by name when the party meets them', async () => {
    const tableId = await table('sample:toll-without-map');
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'bridge' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'bridge', level_number: 1, position: [21, 1], facing: 'east' },
    });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
    expect(met.game.mode).toBe('encounter');
    const entries = await gameEntries(alice, tableId);
    const meeting = entries.find((entry) => entry.revision === met.revision);
    if (meeting === undefined) throw new Error('no meeting entry');
    // osrlib's event names only Mag Corrie and counts both: "Encounter: 2 Mag Corries".
    expect(narrate(meeting)).toContain("The party meets Mag Corrie and Mag's bodyguard, 20 feet away.");
    expect(findRefereeData(alice.received)).toEqual([]);
  });

  it('labels an autosave for meeting monsters by what the party met, not as a battle (R-513)', async () => {
    const tableId = await table('sample:toll-without-map');
    let game = (
      await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'bridge' })
    ).game;
    // Walk east along the Kingsway until the bandits at the toll gate appear.
    for (let step = 0; step < 6 && game.mode === 'exploring'; step += 1) {
      game = (await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' }))
        .game;
    }
    expect(game.mode).toBe('encounter');
    const bandits = game.view.encounter?.groups.reduce((sum, group) => sum + group.count, 0) ?? 0;
    const labels = (await alice.client.listSaves(tableId)).items.map((save) => save.label);
    expect(labels).toContain(`Autosave: Met ${bandits} bandits in Crookback Bridge, level 1`);
    expect(labels.some((label) => label?.startsWith('Autosave: Before the battle'))).toBe(false);
  });

  it('records the experience a member really gained, so a capped award reads right (F-204)', async () => {
    const tableId = await table('sample:the-drowned-bell');
    const awarded = await referee.client.sendCommand(tableId, {
      command_type: 'award_xp',
      character_id: 'character-0001',
      amount: 5000,
    });
    expect(awarded.accepted).toBe(true);
    const entry = (await gameEntries(referee, tableId)).find(
      (candidate) => candidate.revision === awarded.revision,
    );
    const gained = entry?.xp_gained?.['character-0001'];
    expect(gained).toBeDefined();
    // A fighter needs 4,000 for level 3, so one award stops at 3,999.
    expect(gained).toBeLessThan(5000);
    if (entry === undefined) throw new Error('no entry');
    const text = narrate(entry).join(' ');
    expect(text).toContain(`gains ${(gained ?? 0).toLocaleString('en-US')} of the 5,000 XP awarded.`);
  });

  it('gives a quiet wait a line in the feed (F-103)', async () => {
    const tableId = await table('sample:the-drowned-bell');
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [14, 21],
        facing: 'north',
      },
    });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'north' });
    expect(met.game.mode).toBe('encounter');
    const waited = await alice.client.sendCommand(tableId, { command_type: 'wait' });
    expect(waited.accepted).toBe(true);
    const entry = (await gameEntries(alice, tableId)).find(
      (candidate) => candidate.revision === waited.revision,
    );
    if (entry === undefined) throw new Error('no wait entry');
    const lines = narrate(entry);
    expect(lines.length).toBeGreaterThan(0);
    if (entry.events.length === 0) expect(lines[0]).toMatch(/^The party waits\. The goblins hold back\.$/);
  });
});
