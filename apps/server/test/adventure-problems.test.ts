import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { AdventureValidation } from '@bxvtt/shared/protocol';
import { problemPlace } from '../src/adventures';
import { REFUSED_DOCUMENT } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import { createTable, createUser, startServer } from './helpers';

/** The document the tests break, in the shape osr-editor writes. */
type Document = {
  kind: string;
  schema_version: number;
  engine_version: string;
  payload: Record<string, unknown> & {
    referee_sections: Record<string, unknown>[];
    roster: Record<string, unknown>[];
    hooks: unknown[];
    town: Record<string, unknown>;
    dungeons: (Record<string, unknown> & {
      levels: (Record<string, unknown> & {
        areas: Record<string, unknown>[];
        wandering: Record<string, unknown>;
      })[];
    })[];
  };
};

/**
 * A small valid adventure: one section, one NPC, one faction, and one level of two rooms, one of them with notes.
 */
function cellar(): Document {
  return {
    kind: 'adventure',
    schema_version: 4,
    engine_version: '2.22.0',
    payload: {
      name: 'The Lamplighter’s Cellar',
      description: 'The lamplighter of Wickmoor has not come home.',
      hooks: ['The widow pays 20 gp for news of her husband.'],
      referee_sections: [{ kind: 'background', title: 'Who he was', text: 'He kept the lamps of Wickmoor.' }],
      roster: [
        { id: 'oda', name: 'Oda the widow', kind: 'npc', referee_notes: 'She knows where he went.' },
        { id: 'guild', name: 'The Lamp Guild', kind: 'faction', referee_notes: 'They want the oil.' },
      ],
      town: {
        name: 'Wickmoor',
        description: 'A wet town.',
        services: ['equipment'],
        travel_turns: { cellar: 1 },
      },
      dungeons: [
        {
          id: 'cellar',
          name: 'The Cellar',
          levels: [
            {
              number: 1,
              name: 'The Oil Store',
              width: 2,
              height: 1,
              edges: { '1,0:west': { kind: 'open', door: null } },
              features: [],
              transitions: [],
              wandering: { chance_in_six: 1, interval_turns: 2, table: null },
              entrance: [0, 0],
              areas: [
                {
                  id: 'stair',
                  name: 'Foot of the stair',
                  description: 'Wet steps.',
                  referee_notes: 'The steps are slick.',
                  cells: [[0, 0]],
                  features: [],
                },
                { id: 'store', name: 'Oil store', description: 'Barrels.', cells: [[1, 0]], features: [] },
              ],
            },
          ],
        },
      ],
    },
  };
}

/** The level that the tests break. */
function level(document: Document) {
  const found = document.payload.dungeons[0]?.levels[0];
  if (found === undefined) throw new Error('The cellar has no level.');
  return found;
}

/** A wandering table whose dice and rows the test sets. */
function wanderingTable(rows: unknown[]) {
  return { id: 'cellar-wandering', label: 'Cellar', min_level: 1, max_level: 1, dice: '1d6', rows };
}

describe('a refused adventure file lists each problem in its place', () => {
  let server: TestServer;
  let referee: TestUser;
  let player: TestUser;
  let tableId: string;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Ref');
    player = await createUser(server, 'Pat');
    tableId = (await createTable(referee, [player])).id;
  });

  afterAll(async () => {
    await server.close();
  });

  /** The referee's check of a document, which must be a refusal. */
  async function refused(document: unknown): Promise<Extract<AdventureValidation, { valid: false }>> {
    const verdict = await referee.client.validateAdventure(tableId, document as { kind: string });
    if (verdict.valid) throw new Error('bxapi accepted the document.');
    return verdict;
  }

  it('counts the referee text of a valid file on its check and its upload', async () => {
    const counts = { sections: 1, npcs: 1, factions: 1, rooms: 2, rooms_with_notes: 1 };
    const verdict = await referee.client.validateAdventure(tableId, cellar());
    expect(verdict).toMatchObject({ valid: true, referee_text: counts });
    const listing = await referee.client.uploadAdventure(tableId, cellar());
    expect(listing.referee_text).toEqual(counts);
    const listed = (await referee.client.listAdventures(tableId)).items.find(
      (item) => item.id === listing.id,
    );
    expect(listed?.referee_text).toEqual(counts);
    await referee.client.deleteAdventure(tableId, listing.id);
  });

  it('refuses a player a check, so a player never reads a file or its problems', async () => {
    const broken = cellar();
    level(broken).name = 7;
    await expect(player.client.validateAdventure(tableId, broken)).rejects.toSatisfy((error) =>
      isProblem(error, 'referee_required'),
    );
    await expect(player.client.validateAdventure(tableId, cellar())).rejects.toSatisfy((error) =>
      isProblem(error, 'referee_required'),
    );
  });

  it('names the place of one problem, and keeps the engine’s whole message', async () => {
    const broken = cellar();
    level(broken).name = 7;
    const verdict = await refused(broken);
    expect(verdict).toMatchObject({
      code: 'content_invalid',
      detail: REFUSED_DOCUMENT.adventureFile,
      problems: [{ place: 'The Cellar, level 1, name', message: 'Input should be a valid string' }],
      problems_more: 0,
    });
    expect(verdict.engine_detail).toBe(
      "The document isn't a valid adventure. dungeons.0.levels.0.name: Input should be a valid string",
    );
  });

  it('lists several problems in the order bxapi sends them', async () => {
    const broken = cellar();
    broken.payload.hooks[0] = 3;
    broken.payload.referee_sections[0] = { kind: 'legend', title: 'Who he was', text: 'He kept the lamps.' };
    broken.payload.roster[0] = { id: 'oda', name: '', kind: 'npc' };
    broken.payload.town.name = 9;
    const store = level(broken).areas[1];
    if (store !== undefined) store.referee_notes = 5;
    const verdict = await refused(broken);
    expect(verdict.problems).toEqual([
      { place: 'Hook 1', message: 'Input should be a valid string' },
      {
        place: 'Section 1 “Who he was”, kind',
        message: "Input should be 'background', 'synopsis', 'running', 'approach', 'aftermath' or 'other'",
      },
      { place: 'NPCs and factions, entry 1, name', message: 'String should have at least 1 character' },
      { place: 'Town, name', message: 'Input should be a valid string' },
      {
        place: 'The Cellar, level 1 “The Oil Store”, room “Oil store”, referee notes',
        message: 'Input should be a valid string',
      },
    ]);
    expect(verdict.problems_more).toBe(0);
  });

  it.each([
    {
      where: 'a wandering table, without osrlib’s "Value error" prefix',
      breaks: (document: Document) => {
        level(document).wandering.table = wanderingTable([
          {
            roll: 2,
            roll_max: 6,
            name: 'Rats',
            entry: { kind: 'monster', monster_ids: ['rat'] },
            count_dice: '1d6',
          },
        ]);
      },
      place: 'The Cellar, level 1 “The Oil Store”, wandering table',
      message: "table 'cellar-wandering' rows must cover 1d6 totals 1-6 in order, but no row covers 1",
    },
    {
      where: 'a row of a wandering table',
      breaks: (document: Document) => {
        level(document).wandering.table = wanderingTable([
          {
            roll: 1,
            roll_max: 6,
            name: 'Rats',
            entry: { kind: 'monster', monster_ids: [5] },
            count_dice: '1d6',
          },
        ]);
      },
      place:
        'The Cellar, level 1 “The Oil Store”, wandering table, row 1, entry, monster, monster ids, item 1',
      message: 'Input should be a valid string',
    },
    {
      where: 'a feature of a level',
      breaks: (document: Document) => {
        level(document).features = [{ id: 'cask', kind: 'barrel' }];
      },
      place: 'The Cellar, level 1 “The Oil Store”, feature 1, kind',
      message: "Input should be 'treasure_cache', 'construction_trick' or 'custom'",
    },
    {
      where: 'a level whose number is wrong, by its position',
      breaks: (document: Document) => {
        level(document).number = 'one';
      },
      place: 'The Cellar, level 1 “The Oil Store”, number',
      message: 'Input should be a valid integer, unable to parse string as an integer',
    },
    {
      where: 'a dungeon with no name',
      breaks: (document: Document) => {
        const [dungeon] = document.payload.dungeons;
        if (dungeon !== undefined) dungeon.name = 3;
      },
      place: 'Dungeon 1, name',
      message: 'Input should be a valid string',
    },
    {
      where: 'an objective of a quest',
      breaks: (document: Document) => {
        document.payload.quests = [{ id: 'find-him', name: 'Find him', objectives: [{ id: 'o', name: 5 }] }];
      },
      place: 'Quest 1 “Find him”, objective 1, name',
      message: 'Input should be a valid string',
    },
    {
      where: 'a trigger',
      breaks: (document: Document) => {
        document.payload.triggers = [{ id: 'bell', name: 'The bell rings', when: 7 }];
      },
      place: 'Trigger 1 “The bell rings”, when',
      message: 'Input should be a valid dictionary or object to extract fields from',
    },
    {
      where: 'a level’s guidance as narration notes',
      breaks: (document: Document) => {
        level(document).guidance = 5;
      },
      place: 'The Cellar, level 1 “The Oil Store”, narration notes',
      message: 'Input should be a valid string',
    },
    {
      where: 'a key the author wrote in a mapping, in quotes',
      breaks: (document: Document) => {
        level(document).edges = { '1,0:west': { kind: 'tunnel', door: null } };
      },
      place: 'The Cellar, level 1 “The Oil Store”, edges “1,0:west”, kind',
      message: "Input should be 'open', 'wall' or 'door'",
    },
    {
      where: 'the dungeon a travel time leads to',
      breaks: (document: Document) => {
        document.payload.town.travel_turns = { cellar: 'many' };
      },
      place: 'Wickmoor, travel turns to the Cellar',
      message: 'Input should be a valid integer, unable to parse string as an integer',
    },
    {
      where: 'a mapping key named like a member of every JavaScript object, as the author wrote it',
      breaks: (document: Document) => {
        document.payload.town.travel_turns = { constructor: 'x' };
      },
      place: 'Wickmoor, travel turns “constructor”',
      message: 'Input should be a valid integer, unable to parse string as an integer',
    },
    {
      where: 'a field that part 5.2 has no row for, in plain words',
      breaks: (document: Document) => {
        document.payload.party = { min_level: 1 };
      },
      place: 'Party, max level',
      message: 'Field required',
    },
  ])('names $where', async ({ breaks, place, message }) => {
    const broken = cellar();
    breaks(broken);
    const verdict = await refused(broken);
    expect(verdict.problems).toContainEqual({ place, message });
  });

  it('prints a problem with the adventure as a whole without a place', async () => {
    const broken = cellar();
    broken.payload.roster.push({ ...broken.payload.roster[0] });
    const verdict = await refused(broken);
    expect(verdict.problems).toEqual([{ place: null, message: 'roster ids must be unique' }]);
  });

  it('lists the 20 problems bxapi lists, and counts the rest', async () => {
    const broken = cellar();
    broken.payload.town.travel_turns = Object.fromEntries(
      Array.from({ length: 25 }, (_, index) => [`d${index}`, 'many']),
    );
    const verdict = await refused(broken);
    expect(verdict.problems).toHaveLength(20);
    expect(verdict.problems?.[0]).toEqual({
      place: 'Wickmoor, travel turns “d0”',
      message: 'Input should be a valid integer, unable to parse string as an integer',
    });
    expect(verdict.problems_more).toBe(5);
    // bxapi's message is at most 1,000 characters, and the banner shows it as sent.
    expect(verdict.engine_detail?.length).toBeLessThanOrEqual(1000);
    expect(verdict.engine_detail?.endsWith('and 15 more')).toBe(true);
  });

  it('bounds a name from the file in a place, and prints its line breaks as spaces', async () => {
    const broken = cellar();
    const stair = level(broken).areas[0];
    if (stair === undefined) throw new Error('The cellar has no stair.');
    stair.name = `<b>Foot</b> of the\nstair ${'and further down '.repeat(20)}`;
    stair.referee_notes = 5;
    const verdict = await refused(broken);
    const place = verdict.problems?.[0]?.place ?? '';
    const room = /room “(.*)”, referee notes$/.exec(place)?.[1] ?? '';
    expect(Array.from(room)).toHaveLength(80);
    expect(room.startsWith('<b>Foot</b> of the stair and further down')).toBe(true);
    expect(room.endsWith('…')).toBe(true);
  });

  it('removes format characters, such as a right-to-left override, from a name', async () => {
    const broken = cellar();
    const store = level(broken).areas[1];
    if (store === undefined) throw new Error('The cellar has no store.');
    store.name = 'Oil\u202E store\u200B\uFEFF';
    store.referee_notes = 5;
    const verdict = await refused(broken);
    expect(verdict.problems?.[0]?.place).toBe(
      'The Cellar, level 1 “The Oil Store”, room “Oil store”, referee notes',
    );
  });

  it('opens with no list for a refusal that bxapi lists no problems for', async () => {
    const unknownMonster = cellar();
    const stair = level(unknownMonster).areas[0];
    if (stair !== undefined)
      stair.encounter = { monsters: [{ template_id: 'no_such_monster', count_fixed: 1 }] };
    const verdict = await refused(unknownMonster);
    expect(verdict).toMatchObject({ code: 'content_invalid', detail: REFUSED_DOCUMENT.adventureFile });
    expect(verdict.problems).toBeUndefined();
    expect(verdict.problems_more).toBeUndefined();
    expect(verdict.engine_detail).toContain("references unknown monster 'no_such_monster'");

    const save = await refused({ ...cellar(), kind: 'save' });
    expect(save.problems).toBeUndefined();
    expect(save.engine_detail).toBe("expected a 'adventure' document, got kind 'save'");
  });

  it('says that the server host updates the game service for a file made for a newer one', async () => {
    const verdict = await refused({ ...cellar(), schema_version: 99 });
    expect(verdict).toEqual({
      valid: false,
      code: 'version_unsupported',
      detail: REFUSED_DOCUMENT.newerAdventureFile,
      engine_detail: 'document schema_version 99 is newer than the supported 5',
      unknown_fields: [],
      unknown_field_count: 0,
    });
  });

  it('says that a rolled dungeon the game service refuses is no one’s file to fix', async () => {
    const rolled = await referee.client.rollDungeon(tableId, { town: 'Hollin' });
    const payload = (rolled.document as unknown as { payload: { town: Record<string, unknown> } }).payload;
    payload.town.name = 9;
    const problem = await referee.client.addRolledDungeon(tableId, rolled).then(
      () => null,
      (error: unknown) => (error instanceof BxvttProblemError ? error.problem : null),
    );
    expect(problem).toMatchObject({ code: 'content_invalid', detail: REFUSED_DOCUMENT.rolledDungeon });
  });
});

describe('problemPlace', () => {
  it('never reads a member that every JavaScript object inherits', () => {
    const adventure = { town: { name: 'Wickmoor' }, dungeons: [] };
    expect(problemPlace(['constructor'], adventure)).toBe('Constructor');
    expect(problemPlace(['toString', 'x'], adventure)).toBe('ToString, x');
    expect(problemPlace(['__proto__'], adventure)).toBe('Proto');
    expect(problemPlace(['town', 'travel_turns', 'constructor'], adventure)).toBe(
      'Wickmoor, travel turns “constructor”',
    );
    expect(problemPlace(['dungeons', 0, 'name'], { dungeons: [{ name: 'hasOwnProperty' }] })).toBe(
      'hasOwnProperty, name',
    );
  });

  it('gives no place, never an empty one, for a location that names nothing', () => {
    expect(problemPlace([], {})).toBeNull();
    expect(problemPlace(['__'], {})).toBeNull();
    expect(problemPlace(['[key]'], {})).toBeNull();
  });
});
