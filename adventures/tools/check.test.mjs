import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkDocuments,
  levelNameWarnings,
  namesItsNumber,
  playerIntroWarnings,
  refereeTextLine,
} from './check.mjs';
import * as fixtures from './fixtures.mjs';
import {
  envelope,
  faction,
  flagEquals,
  fetchEngineVersion,
  gate,
  hasItem,
  npc,
  section,
  setEngineVersion,
} from './lib.mjs';

const baseUrl = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

/** Check one document and return how many checks failed and the report's lines. */
async function check(name, document, options = {}) {
  const lines = [];
  const failures = await checkDocuments([{ name, document }], {
    baseUrl,
    showMaps: false,
    log: (line) => lines.push(line),
    ...options,
  });
  return { failures, report: lines.join('\n') };
}

/** A monster template from bxapi's catalog. */
async function template(id) {
  const response = await fetch(`${baseUrl}/v1/rules/monsters/${id}`);
  if (!response.ok) throw new Error(`GET /v1/rules/monsters/${id} returned ${response.status}`);
  return response.json();
}

beforeEach(async () => {
  setEngineVersion(await fetchEngineVersion(baseUrl));
});

describe('the engine version in an envelope', () => {
  it('is the one that was set', () => {
    setEngineVersion('9.8.7');
    expect(envelope({}).engine_version).toBe('9.8.7');
  });

  it('is the version that GET /v1/meta reports', async () => {
    const meta = await (await fetch(new URL('/v1/meta', baseUrl))).json();
    expect(await fetchEngineVersion(baseUrl)).toBe(meta.engine_version);
  });
});

describe('check.mjs on a valid adventure', () => {
  it('sets a flag that only the referee sets, and says so', async () => {
    const { failures, report } = await check('referee-flag', fixtures.refereeFlag());
    expect(failures).toBe(0);
    expect(report).toContain('flag nightfall is "yes" by the referee');
  });

  it('follows a ring of flags once', async () => {
    const { failures, report } = await check('flag-ring', fixtures.flagRing());
    expect(failures).toBe(0);
    expect(report).toContain('c_to_a: fires');
  });

  it('writes a flag again for a trigger that waits for a write', async () => {
    const { failures, report } = await check('flag-written-early', fixtures.flagWrittenEarly());
    expect(failures).toBe(0);
    expect(report).toContain('welcome: fires');
    expect(report).toContain('flag arrival already holds its value');
  });

  it('finds an item that a trigger grants', async () => {
    const { failures, report } = await check('trigger-grants-item', fixtures.triggerGrantsItem());
    expect(failures).toBe(0);
    expect(report).toContain('find_light: all 1 objectives complete');
  });

  it('defeats a monster that only magic harms', async () => {
    const { failures, report } = await check('magic-only-monster', fixtures.magicOnlyMonster());
    expect(failures).toBe(0);
    expect(report).toContain('statue_falls: fires');
  });

  it('defeats a monster that only fire harms, with thrown oil', async () => {
    const { failures, report } = await check(
      'fire-only-monster',
      fixtures.guardedMonster(await template('black_pudding')),
    );
    expect(failures).toBe(0);
    expect(report).toContain('guardian_falls: fires');
  });

  it('defeats a monster that only cold harms, with a wand of cold', async () => {
    const document = fixtures.guardedMonster(await template('ochre_jelly'), ['cold']);
    const { failures, report } = await check('cold-only-monster', document);
    expect(failures).toBe(0);
    expect(report).toContain('guardian_falls: fires');
  });

  it('defeats a monster that only silver harms, with silver tipped arrows', async () => {
    const { failures, report } = await check(
      'silver-only-monster',
      fixtures.guardedMonster(await template('werewolf'), ['silver']),
    );
    expect(failures).toBe(0);
    expect(report).toContain('guardian_falls: fires');
  });

  it('defeats an undead monster that only holy water harms', async () => {
    const { failures, report } = await check(
      'holy-only-undead',
      fixtures.guardedMonster(await template('wight'), ['holy']),
    );
    expect(failures).toBe(0);
    expect(report).toContain('guardian_falls: fires');
  });

  it('says so when nothing the party carries harms a monster', async () => {
    const { failures, report } = await check(
      'unharmable-monster',
      fixtures.guardedMonster(await template('ogre'), ['holy']),
    );
    expect(failures).toBe(0);
    expect(report).toContain('Not checked  guardian_falls');
    expect(report).toContain('nothing the test party carries harms warded_ogre, which only holy harms');
  });

  it('closes an encounter that putting the party beside an area opens', async () => {
    const { failures, report } = await check('prowler-beside', fixtures.prowlerBeside());
    expect(failures).toBe(0);
    expect(report).toContain('hall_reached: fires');
  });

  it('sets back a flag that putting the party beside an area changed, and says so', async () => {
    const { failures, report } = await check('flag-changed-beside', fixtures.flagChangedBeside());
    expect(failures).toBe(0);
    expect(report).toContain('flag noise changed when the party was placed beside hall');
    expect(report).toContain('slip_past: fires');
  });

  it('brings the party back from a dungeon for a trigger on entering town', async () => {
    const { failures, report } = await check('return-to-town', fixtures.returnToTown());
    expect(failures).toBe(0);
    expect(report).toContain('market_day: fires');
  });

  it('spawns a monster for a defeat when the party is in town', async () => {
    const { failures, report } = await check('spawn-from-town', fixtures.spawnFromTown());
    expect(failures).toBe(0);
    expect(report).toContain('rat_catcher: fires');
  });

  it('reveals a hidden cache to take its item, and counts a flag up for a trigger', async () => {
    const { failures, report } = await check('hidden-and-counted', fixtures.hiddenAndCounted());
    expect(failures).toBe(0);
    expect(report).toContain('cache loose_stone is hidden, so the referee reveals it');
    expect(report).toContain('find_the_water: all 1 objectives complete');
    expect(report).toContain('flag rats reaches 3 by the referee');
    expect(report).toContain('rat_tally: fires');
  });

  it('takes a valuable from its cache for a trigger that names it', async () => {
    const { failures, report } = await check('valuable-taken', fixtures.valuableTaken());
    expect(failures).toBe(0);
    expect(report).toContain('cup_taken: fires');
    expect(report).not.toContain('the referee grants it');
  });

  it('uses a feature for a trigger that waits for the act, and meets the gate of its use', async () => {
    const { failures, report } = await check('used-features', fixtures.usedFeatures());
    expect(failures).toBe(0);
    expect(report).toContain('winch_turns: fires');
    expect(report).toContain('lever_drops: fires');
    // The trigger that needs the lever down gets it from the party's own use of the lever.
    expect(report).toContain('hall_after: fires');
    expect(report).not.toContain('flag lever is "down" by the referee');
  });

  it('reports the objective that completed a quest that completes on any objective', async () => {
    const { failures, report } = await check('any-objective', fixtures.anyObjective());
    expect(failures).toBe(0);
    expect(report).toContain('either_room: complete after objective reach_hall (1 of 2)');
    expect(report).not.toContain('all 2 objectives complete');
  });

  it('plays a quest with a failure clause twice, once to complete it and once to fail it', async () => {
    const { failures, report } = await check('quest-that-fails', fixtures.questThatFails());
    expect(failures).toBe(0);
    expect(report).toContain('before_the_bell: all 1 objectives complete');
    expect(report).toContain('before_the_bell: fails when its failure clause comes true');
  });

  it('warns about a bundled monster whose only description is for the referee', () => {
    const monster = (id, texts) => ({ id, ...texts });
    expect(
      playerIntroWarnings({
        monsters: [
          monster('masked_rat', { intro: 'The miller, in a mask.', player_intro: '' }),
          monster('old_rat', { intro: 'The miller, in a mask.' }),
          monster('big_rat', { intro: 'A big rat.', player_intro: 'A big rat.' }),
          monster('plain_rat', { intro: '', player_intro: '' }),
        ],
      }).map((warning) => warning.split(' has ')[0]),
    ).toEqual(['The monster masked_rat', 'The monster old_rat']);
  });
});

describe('check.mjs on an adventure with characters who can join', () => {
  it('joins each one once, makes the triggers about them happen, and says whom only the referee adds', async () => {
    const { failures, report } = await check('companions', fixtures.companions());
    expect(failures).toBe(0);
    expect(report).toContain('Tam joins, and the players see a normal_human');
    // The players see the disguise, and never the true class.
    expect(report).toContain('Odile joins, and the players see a fighter');
    expect(report).toContain('nothing in the adventure adds Odile, so the referee does');
    expect(report).not.toContain('nothing in the adventure adds Tam');
    for (const id of ['tam_joins', 'tam_leaves', 'odile_dies']) expect(report).toContain(`${id}: fires`);
  });
});

describe('check.mjs on triggers about members', () => {
  it('has members of the test party join, leave, and die, and notes the event that is a roll', async () => {
    const { failures, report } = await check('comings', fixtures.comingsAndGoings());
    for (const id of [
      'someone_joins',
      'someone_is_hired',
      'someone_leaves',
      'someone_is_dismissed',
      'someone_deserts',
      'someone_dies',
    ])
      expect(report).toContain(`${id}: fires`);
    expect(report).toContain('Not checked  someone_quits: a retainer quits only when a loyalty check fails');
    expect(failures).toBe(0);
  });

  it('has a character leave for each reason, and fails a trigger that nothing can fire', async () => {
    const { failures, report } = await check('goes', fixtures.companionWhoGoes());
    for (const id of ['tam_is_removed', 'tam_is_dismissed', 'tam_deserts', 'a_player_joins'])
      expect(report).toContain(`${id}: fires`);
    expect(report).toContain('FAIL  tam_is_hired: tam joins as a companion');
    expect(failures).toBe(1);
  });
});

describe('check.mjs on a document with unknown fields', () => {
  it('prints where each unknown field is, with the count, and fails', async () => {
    const { failures, report } = await check('misspelled', fixtures.misspelledFields());
    expect(failures).toBe(1);
    expect(report).toContain('2 unknown fields, which bxapi ignores in play:');
    expect(report).toContain('start_hours (Adventure)');
    expect(report).toContain('dungeons[0].levels[0].light_level (LevelSpec)');
  });

  it('reports a document with none', async () => {
    const { report } = await check('clean', fixtures.anyObjective());
    expect(report).toContain('ok    no unknown fields');
  });
});

describe('check.mjs settings', () => {
  it('uses the hit points it is given for the test party', async () => {
    const { failures, report } = await check('ogre-hall', fixtures.ogreHall(), { partyHp: 1 });
    expect(failures).toBe(0);
    expect(report).toMatch(/Not checked .*the party died/);
  });

  it('notes a document stamped with another osrlib version', async () => {
    setEngineVersion('1.0.0');
    const { report } = await check('old-stamp', fixtures.anyObjective());
    expect(report).toContain('is stamped osrlib 1.0.0');
  });
});

/** An adventure with the counts of referee text given, for the count line. */
function counted({ sections = 0, npcs = 0, factions = 0, rooms = 0, withNotes = 0 }) {
  const areas = Array.from({ length: rooms }, (_, index) => ({
    id: `room_${index}`,
    referee_notes: index < withNotes ? 'A note.' : '',
  }));
  return {
    referee_sections: Array.from({ length: sections }, () => section('other', '', 'Text.')),
    roster: [
      ...Array.from({ length: npcs }, (_, index) => npc(`npc-${index}`, 'Someone', '')),
      ...Array.from({ length: factions }, (_, index) => faction(`faction-${index}`, 'Some band', '')),
    ],
    dungeons: [{ name: 'The Old Crypt', levels: [{ number: 1, name: '', areas }] }],
  };
}

describe('the count of referee text', () => {
  it.each([
    [
      { sections: 7, npcs: 12, factions: 3, rooms: 23, withNotes: 21 },
      'Referee text: 7 sections, 12 NPCs, 3 factions, notes on 21 of 23 rooms.',
    ],
    [
      { sections: 7, npcs: 12, factions: 3, rooms: 23, withNotes: 23 },
      'Referee text: 7 sections, 12 NPCs, 3 factions, notes on all 23 rooms.',
    ],
    [
      { sections: 7, npcs: 12, factions: 3, rooms: 23, withNotes: 0 },
      'Referee text: 7 sections, 12 NPCs, 3 factions, notes on 0 of 23 rooms.',
    ],
    [
      { sections: 1, npcs: 1, factions: 1, rooms: 1, withNotes: 1 },
      'Referee text: 1 section, 1 NPC, 1 faction, notes on 1 room.',
    ],
    [{ sections: 1, rooms: 1 }, 'Referee text: 1 section, notes on 0 of 1 room.'],
    [
      { npcs: 12, factions: 3, rooms: 23, withNotes: 21 },
      'Referee text: 12 NPCs, 3 factions, notes on 21 of 23 rooms.',
    ],
    [{ factions: 3, rooms: 23 }, 'Referee text: 3 factions, notes on 0 of 23 rooms.'],
    [{ rooms: 23, withNotes: 21 }, 'Referee text: notes on 21 of 23 rooms.'],
    [{ sections: 2 }, 'Referee text: 2 sections.'],
  ])('reads %o as "%s"', (counts, line) => {
    expect(refereeTextLine(counted(counts))).toBe(line);
  });

  it('is left out when the adventure has no sections, no roster, and no room notes', () => {
    expect(refereeTextLine(counted({ rooms: 23 }))).toBeNull();
    expect(refereeTextLine(counted({}))).toBeNull();
  });
});

describe('the warning about a level name', () => {
  it('names a level whose name starts with "Level" and a number', () => {
    const adventure = counted({});
    adventure.dungeons[0].levels.push({ number: 2, name: 'Level 2: The Crypts', areas: [] });
    expect(levelNameWarnings(adventure)).toEqual([
      'Level 2 of the Old Crypt is named “Level 2: The Crypts”. Leave the number out of the name. bxvtt adds it where a reader needs it.',
    ]);
  });

  it('passes a name without a number, and a name that only starts with the word', () => {
    const adventure = counted({});
    adventure.dungeons[0].levels.push({ number: 2, name: 'The Crypts', areas: [] });
    adventure.dungeons[0].levels.push({ number: 3, name: 'Levelled Halls', areas: [] });
    expect(levelNameWarnings(adventure)).toEqual([]);
  });

  it.each(['Level 2: The Crypts', 'level2', 'Level IV: The Catacombs', 'Level II', 'Level Two', 'level ten'])(
    'catches the number in “%s”',
    (name) => {
      expect(namesItsNumber(name)).toBe(true);
    },
  );

  it.each(['Level Civic', 'Levelled Halls', 'Level iv', 'Level Tenements', 'The Crypts', ''])(
    'passes “%s”',
    (name) => {
      expect(namesItsNumber(name)).toBe(false);
    },
  );
});

describe('check.mjs on an adventure with text for the referee', () => {
  it('prints the count line and the level warning, and the warning fails nothing', async () => {
    const document = fixtures.anyObjective();
    const [level] = document.payload.dungeons[0].levels;
    level.name = 'Level 1 - The Old Crypt';
    level.areas[0].referee_notes = 'A rat nest under the steps.';
    document.payload.referee_sections = [section('background', '', 'The crypt is old.')];
    document.payload.roster = [npc('warden-pell', 'Warden Pell', 'Keeps the keys.')];
    const { failures, report } = await check('named-with-number', document);
    expect(failures).toBe(0);
    expect(report).toContain('Referee text: 1 section, 1 NPC, notes on 1 of 2 rooms.');
    expect(report).toContain(
      'warn  Level 1 of the Old Crypt is named “Level 1 - The Old Crypt”. Leave the number out of the name.',
    );
  });
});

describe('check.mjs on a map', () => {
  it.each(['completion', 'return'])('wins on %s after finding the hall', async (ending) => {
    const { failures, report } = await check('moor', fixtures.mappedCrypt(ending));
    expect(failures, report).toBe(0);
    expect(report).toContain('crypt at 0501: the party marched out and home');
    expect(report).toContain('pass_mill: fires');
    expect(report).toContain(`victory at ${ending === 'completion' ? 'crypt' : 'oak'}`);
    expect(report).toContain('find_crypt: all 1 objectives complete, and the adventure ends in victory');
    expect(report).not.toContain('by the referee');
  });

  it('brings word to the home town after both flags change', async () => {
    const { failures, report } = await check('moor', fixtures.mappedCrypt('completion', true));
    expect(failures, report).toBe(0);
    expect(report).toContain('find_crypt: all 2 objectives complete, and the adventure ends in victory');
    expect(report).not.toContain('by the referee');
  });

  it('leaves the homecoming open when a flag never changes', async () => {
    const file = fixtures.mappedCrypt('completion', true);
    file.payload.triggers.pop();
    const { failures, report } = await check('missing flag', file);
    expect(failures, report).toBe(2);
    expect(report).toContain('FAIL  review.quest.objective_never_completes');
    expect(report).toContain('objective report_home did not complete');
  });

  it('reports the refused directions when the party runs out of road', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.setting.region.rows = ['SSWSS'];
    file.payload.setting.region.legend.W = 'water';
    file.payload.quests = [];
    file.payload.triggers = [];
    const { failures, report } = await check('island', file);
    expect(failures, report).toBe(1);
    expect(report).toContain('review.dungeon.cut_off');
    expect(report).toContain('travel.direction.water');
  });

  it('reports an unplaced dungeon without inventing a way in', async () => {
    const file = fixtures.mappedCrypt('return');
    delete file.payload.placement.dungeons;
    const { failures, report } = await check('unplaced', file);
    expect(failures, report).toBeGreaterThan(0);
    expect(report).toContain('review.dungeon.not_placed');
    expect(report).toContain('FAIL  find_crypt');
    expect(report).toContain('no overland entrance or passage leads to crypt');
    expect(report).not.toContain('victory');
  });

  it('can finish on a hex with no dungeon in the adventure', async () => {
    const file = fixtures.mappedCrypt('return');
    delete file.payload.dungeons;
    delete file.payload.town.travel_turns;
    delete file.payload.placement.dungeons;
    file.payload.triggers.pop();
    file.payload.quests[0].objectives[0].when.pattern = { pattern_type: 'hex_entered', at: '0201' };
    const { failures, report } = await check('mill', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('the adventure ends in victory');
  });
});

function terrainMap(terrain, size, quiet = false) {
  const file = fixtures.mappedCrypt('completion');
  const { setting, placement } = file.payload;
  const rows = Array(size).fill('T'.repeat(size));
  setting.region = { rows, legend: { T: terrain }, charted: [] };
  if (quiet) {
    const hexes = rows.flatMap((r, y) => [...r].map((_, x) => `0${x + 1}0${y + 1}`));
    setting.region.zones = [{ id: 'quiet', hexes, chance_in_six: 0 }];
  }
  setting.towns = [{ id: 'oak', at: '0103', town: { name: 'Oakhaven' } }];
  placement.dungeons.crypt.at = `0${size}03`;
  file.payload.triggers = [];
  return file;
}

const hexTrigger = (id, at, consequences = []) => ({
  id,
  when: { pattern_type: 'hex_entered', at },
  conditions: [],
  repeatable: false,
  consequences,
  narrative: { journal: `The party reaches ${id}.` },
});

function withWitness() {
  const file = fixtures.mappedCrypt('completion', true);
  file.payload.setting.region.rows.push('SSSSS');
  file.payload.triggers.push(
    hexTrigger('witness', '0302', [{ command_type: 'set_flag', key: 'witness', value: 'met' }]),
  );
  return file;
}

const idol = { id: 'idol', item_type: 'gear', name: 'Idol', cost_gp: 0 };

function shoppingQuest(...items) {
  const file = fixtures.mappedCrypt('completion');
  file.payload.triggers = [];
  const [quest] = file.payload.quests;
  const [objective] = quest.objectives;
  quest.objectives = items.map((item_id) => ({
    ...objective,
    id: item_id,
    when: { pattern: { pattern_type: 'item_acquired', item_id }, conditions: [] },
  }));
  return file;
}

describe('the route without a referee', () => {
  it('evades a wereboar on the forest table and reports the seed, mode and party', async () => {
    const { failures, report } = await check('forest', terrainMap('forest', 5));
    expect(failures, report).toBe(0);
    expect(report).toContain('at chart hex 0303 the party met wereboar');
    expect(report).toContain('Play by range (abstract), seed 7');
    expect(report).toContain('Level 8, 600 hit points each: fighter, cleric, thief, dwarf, magic-user');
    expect(report).toContain('victory at crypt');
  });

  it('tries the next seed after a wandering group kills the party', async () => {
    const { failures, report } = await check('forest', terrainMap('forest', 5), { seed: 9, partyHp: 1 });
    expect(failures, report).toBe(0);
    expect(report).toContain('seed 9 at chart hex 0102');
    expect(report).toContain('1 of 3 seeds got through (seed 11)');
    expect(report).toContain('1 of 2 seeds got through (seed 10)');
  });

  it('reports the last chart position when the party falls on every seed', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.triggers = [
      hexTrigger('dragons', '0301', [
        {
          command_type: 'spawn_monsters',
          template_id: 'red_dragon',
          count_fixed: 6,
          distance_feet: 60,
          stance: 'attacks',
        },
      ]),
    ];
    const { failures, report } = await check('dragons', file, { partyHp: 1 });
    expect(failures, report).toBe(0);
    expect(report).toContain('Not checked  find_crypt: 0 of 4 seeds got through, seed 10 at chart hex 0301');
    expect(report).toMatch(/\d+ passed, 0 failed, 3 not checked\.$/);
    expect(report).not.toContain('Every check passed');
  });

  it.each(['area_entered', 'town_entered'])(
    'fails the only objective on %s when nobody sets its flag',
    async (pattern) => {
      const file = fixtures.mappedCrypt('completion');
      const { when } = file.payload.quests[0].objectives[0];
      if (pattern === 'town_entered') when.pattern = { pattern_type: pattern };
      when.conditions = [flagEquals('never', 'set')];
      const { failures, report } = await check('no flag', file);
      expect(failures, report).toBeGreaterThan(0);
      expect(report).toContain('unfinishable: 1');
      expect(report).toContain('FAIL  review.quest.objective_never_completes');
      expect(report).toContain('no trigger set flag never');
      expect(report).not.toContain('victory');
    },
  );

  it('wins in town by buying the rope', async () => {
    const { failures, report } = await check('rope', shoppingQuest('rope'));
    expect(failures, report).toBe(0);
    expect(report).toContain('the party bought rope in oak');
    expect(report).toContain('find_crypt: victory at oak');
    expect(report).not.toContain('the referee grants');
  });

  it('buys rope in town even when a hidden cache also holds some', async () => {
    const file = shoppingQuest('rope');
    const hall = file.payload.dungeons[0].levels[0].areas.find((a) => a.id === 'hall');
    hall.features = [
      { id: 'box', kind: 'treasure_cache', description: 'A box.', item_ids: ['rope'], hidden: true },
    ];
    const { failures, report } = await check('rope', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('the party bought rope in oak');
    expect(report).toContain('find_crypt: victory at oak');
  });

  it('walks to the outfitter in another town when home has only a temple', async () => {
    const file = shoppingQuest('rope');
    file.payload.setting.towns.find((t) => t.id === 'oak').town.offered_services = [
      { kind: 'temple', name: 'The shrine' },
    ];
    const { failures, report } = await check('rope', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('the party bought rope in mill');
    expect(report).toContain('find_crypt: victory at mill');
  });

  it('leaves the quest unchecked when the party runs out of coins', async () => {
    const file = shoppingQuest(
      'plate_mail',
      'chainmail',
      'long_bow',
      'crossbow',
      'silver_dagger',
      'holy_water',
      'thieves_tools',
      'short_bow',
    );
    const { failures, report } = await check('equipment', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('the party bought plate_mail in oak');
    expect(report).toMatch(/Not checked {2}find_crypt: .*the party can't afford/);
    expect(report).not.toContain('find_crypt: victory');
  });

  it('still fails a quest for a bundled idol that nobody gives', async () => {
    const file = shoppingQuest('idol');
    file.payload.items = [idol];
    const { failures, report } = await check('idol', file);
    expect(failures, report).toBeGreaterThan(0);
    expect(report).toContain('FAIL  review.quest.objective_never_completes');
    expect(report).not.toContain('bought idol');
  });

  it('goes off the road for the witness before returning to town', async () => {
    const file = withWitness();
    file.payload.quests[0].objectives[1].when.conditions.push(flagEquals('witness', 'met'));
    const { failures, report } = await check('witness', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('victory at oak');
    expect(report).not.toContain('completes on an early trip home');
  });

  it.each([2, 4, 11])('finds the entrance after losing the way in the mountains on seed %i', async (seed) => {
    const file = terrainMap('mountains', 6, true);
    const { failures, report } = await check('mountains', file, { seed });
    expect(failures, report).toBe(0);
    expect(report).toContain(`1 of 1 seed got through (seed ${seed})`);
    expect(report).toContain('victory at crypt');
  });

  it('continues from the crypt when the road trigger takes the party there', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.triggers.push(
      hexTrigger('captured', '0301', [
        {
          command_type: 'place_party',
          location: {
            kind: 'dungeon',
            dungeon_id: 'crypt',
            level_number: 1,
            position: [1, 1],
            facing: 'east',
          },
        },
      ]),
    );
    const { failures, report } = await check('captured', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('captured: fires');
    expect(report).toContain('victory at crypt');
  });

  it('crosses the home hex again for a messenger', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.quests = [];
    file.payload.triggers = [hexTrigger('messenger', '0101')];
    const { failures, report } = await check('messenger', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('messenger: fires');
  });

  it('plays the concluding quest through an entrance revealed off the road', async () => {
    const file = withWitness();
    file.payload.placement.dungeons.crypt.shown_when = flagEquals('witness', 'met');
    const { failures, report } = await check('hidden', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('crypt at 0501: the party sees no entrance');
    expect(report).toContain('victory at oak');
  });

  it('fails when nothing reveals the only entrance to the concluding quest', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.placement.dungeons.crypt.shown_when = flagEquals('never', 'x');
    const { failures, report } = await check('hidden', file);
    expect(failures, report).toBeGreaterThan(0);
    expect(report).toContain('FAIL  find_crypt');
    expect(report).toContain('no trigger set flag never');
  });

  it('takes the stairs into an unplaced dungeon and returns home', async () => {
    const file = fixtures.mappedCrypt('return');
    const [crypt] = file.payload.dungeons;
    const deep = structuredClone(crypt);
    deep.id = 'deep';
    deep.name = 'The Deep';
    const stairs = {
      kind: 'stairs_down',
      position: [4, 1],
      side: null,
      to_dungeon_id: 'deep',
      to_level_number: 1,
      to_position: [1, 1],
      to_facing: 'east',
    };
    crypt.levels[0].transitions = [stairs];
    deep.levels[0].transitions = [
      { ...stairs, kind: 'stairs_up', to_dungeon_id: 'crypt', position: [1, 1], to_position: [4, 1] },
    ];
    file.payload.dungeons.push(deep);
    file.payload.quests[0].objectives[0].when.pattern.dungeon_id = 'deep';
    const { failures, report } = await check('deep', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('reached deep through crypt');
    expect(report).toContain('victory at oak');
  });

  it('warns when going home before the crypt completes the homecoming', async () => {
    const file = fixtures.mappedCrypt('completion', true);
    file.payload.quests[0].objectives[1].when.conditions = [];
    const { failures, report } = await check('early', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('warn  find_crypt: objective report_home completes on an early trip home');
  });

  it('plays the wilderness example in the author guide', async () => {
    const guide = readFileSync(
      new URL('../../docs/adventures/authoring-and-checking.md', import.meta.url),
      'utf8',
    );
    const example = JSON.parse(
      guide.split('### Put an adventure on a wilderness map')[1].split('```json')[1].split('```')[0],
    );
    const file = fixtures.mappedCrypt('completion');
    Object.assign(file.payload, { setting: example.setting, placement: example.placement, triggers: [] });
    const { failures, report } = await check('example', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('marched out and home');
    expect(report).toContain('victory at crypt');
  });

  it('fights both groups at the Gibbet, crosses again and brings the journal home', async () => {
    const file = fixtures.mappedCrypt('return');
    file.payload.triggers.push(
      hexTrigger('gibbet_watch', '0401', [
        {
          command_type: 'spawn_monsters',
          template_id: 'bandit',
          count_fixed: 3,
          distance_feet: 300,
          stance: 'attacks',
        },
        {
          command_type: 'spawn_monsters',
          template_id: 'normal_wolf',
          count_fixed: 2,
          distance_feet: 520,
          stance: 'attacks',
        },
      ]),
    );
    const { failures, report } = await check('gibbet', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('at chart hex 0401 the party met bandit, wolf');
    expect(report).toContain('gibbet_watch: 1 firing, 1 battle, journal checked, walked home');
    expect(report).toContain('victory at oak');
  });
});

function mappedBell() {
  const file = JSON.parse(readFileSync(new URL('../the-drowned-bell.json', import.meta.url), 'utf8'));
  file.schema_version = 7;
  const { payload } = file;
  delete payload.town.travel_turns;
  const town = structuredClone(payload.town);
  delete town.features;
  if (town.retainers) delete town.retainers.candidates;
  payload.setting = {
    id: 'moor',
    name: 'Moor',
    dawn_hour: payload.dawn_hour ?? 6,
    dusk_hour: payload.dusk_hour ?? 18,
    region: {
      rows: ['SSSS'],
      legend: { S: 'settled' },
      routes: [{ kind: 'road', name: 'Road', path: ['0101', '0201', '0301', '0401'] }],
    },
    towns: [{ id: 'home', at: '0101', town }],
  };
  payload.placement = { town: 'home', dungeons: { priory: { at: '0401' } } };
  return file;
}

describe('the party on a mapped quest', () => {
  it('plays the Drowned Bell on a four-hex road', { timeout: 300_000 }, async () => {
    const { failures, report } = await check('Bell', mappedBell());
    expect(failures, report).toBe(0);
    expect(report).toContain('Not checked  pilgrim_freed');
    expect(report).toContain('Not checked  pilgrim_dies');
    expect(report).toContain('Not checked  pilgrim_home');
    expect(report).not.toContain('join_party needs a referee');
    expect(report).toMatch(/\d+ passed, 0 failed, 3 not checked\.$/);
    expect(report).toContain('red_thumbs: all 2 objectives complete');
    expect(report).toContain('saints_hand: all 3 objectives complete');
    expect(report).toContain('silence_the_bell: all 4 objectives complete');
  });
});

function lowerCrypt(position = [1, 2]) {
  const file = fixtures.mappedCrypt('completion');
  const { levels } = file.payload.dungeons[0];
  const [upper] = levels;
  const lower = structuredClone(upper);
  lower.number = 2;
  lower.name = 'Below';
  lower.entrance = null;
  for (const area of lower.areas) area.id += '_below';
  levels.push(lower);
  const down = {
    kind: 'stairs_down',
    position,
    side: null,
    to_dungeon_id: 'crypt',
    to_level_number: 2,
    to_position: [1, 1],
    to_facing: 'east',
  };
  upper.transitions = [down];
  lower.transitions = [
    {
      ...down,
      kind: 'stairs_up',
      position: [1, 1],
      to_level_number: 1,
      to_position: position,
      to_facing: 'west',
    },
  ];
  const { pattern } = file.payload.quests[0].objectives[0].when;
  pattern.level_number = 2;
  pattern.area_id = 'hall_below';
  return { file, upper, down, hall: upper.areas.find((a) => a.id === 'hall') };
}

describe('the route to a lower level', () => {
  it.each(['area_entered', 'level_entered'])(
    'leaves %s unchecked when the only way down is a trap',
    async (event) => {
      const { file, upper, down, hall } = lowerCrypt([4, 1]);
      if (event === 'level_entered') {
        file.payload.quests[0].objectives[0].when.pattern = {
          pattern_type: event,
          dungeon_id: 'crypt',
          level_number: 2,
        };
      }
      upper.transitions = [];
      hall.trap = {
        kind: 'room',
        trigger: 'enter',
        effect: { transition: { ...down, kind: 'trapdoor' } },
        affects: 'party',
      };
      const { failures, report } = await check('chute', file);
      expect(failures, report).toBe(0);
      expect(report).toContain('crypt level 2: all 2 areas are reachable');
      if (event === 'area_entered')
        expect(report).toMatch(/Not checked {2}crypt level 2: stairs_up .*a trap moved the party/);
      expect(report).toMatch(/Not checked {2}find_crypt: .*trap/);
      expect(report).not.toContain('find_crypt: victory');
    },
  );

  it('fails a quest on a level with no way down', async () => {
    const { file, upper } = lowerCrypt();
    upper.transitions = [];
    const { failures, report } = await check('cut off', file);
    expect(failures, report).toBeGreaterThan(0);
    expect(report).toContain('FAIL  crypt level 2: unreachable areas');
    expect(report).toMatch(/FAIL {2}find_crypt: .*no passage/);
  });

  it('goes back to town for the rope the stairs require', async () => {
    const { file, down } = lowerCrypt();
    down.requires = gate(hasItem('rope', true));
    const { failures, report } = await check('rope', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('the party bought rope in oak');
    expect(report).toContain('find_crypt: victory at crypt');
  });

  it('stops when the stairs need an idol from the far side', async () => {
    const { file, down } = lowerCrypt();
    down.requires = gate(hasItem('idol'));
    file.payload.items = [idol];
    const hall = file.payload.dungeons[0].levels[1].areas.find((a) => a.id === 'hall_below');
    hall.features = [{ id: 'box', kind: 'treasure_cache', description: 'A box.', item_ids: ['idol'] }];
    const { report } = await check('loop', file);
    expect(report).toMatch(/Not checked {2}find_crypt: .*gate_refused/);
    expect(report).not.toContain('find_crypt: victory');
  });

  it('fetches the idol from the hall and returns to the stairs', async () => {
    const { file, down, hall } = lowerCrypt();
    down.requires = gate(hasItem('idol'));
    file.payload.items = [idol];
    hall.features = [{ id: 'box', kind: 'treasure_cache', description: 'A box.', item_ids: ['idol'] }];
    const { failures, report } = await check('idol', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('find_crypt: victory at crypt');
  });

  it.each(['stairs_down', 'passage'])('visits the hall for the flag that opens the %s', async (kind) => {
    const { file, down } = lowerCrypt();
    down.kind = kind;
    if (kind === 'passage') down.side = 'south';
    down.requires = gate(flagEquals('found', true));
    const { failures, report } = await check(kind, file);
    expect(failures, report).toBe(0);
    expect(report).toContain('find_crypt: victory at crypt');
  });
});

function doorCrypt(door) {
  const file = fixtures.mappedCrypt('completion');
  const { edges } = file.payload.dungeons[0].levels[0];
  delete edges['3,2:west'];
  edges['3,1:west'] = { kind: 'door', door: { kind: 'normal', ...door } };
  return file;
}

describe('obstacles on the way to the hall', () => {
  it.each([{ stuck: true }, { locked: true }, { kind: 'secret' }])(
    'gets through %o without a referee',
    async (door) => {
      const { failures, report } = await check('door', doorCrypt(door));
      expect(failures, report).toBe(0);
      expect(report).toContain('find_crypt: victory at crypt');
      if (door.kind === 'secret') {
        expect(report).toMatch(/seed 7 .*secret door .*crypt level 1 at \(2,1\) facing east .*search/);
        expect(report).toContain('1 of 2 seeds got through (seed 8)');
      }
    },
  );

  it.each(['normal', 'secret'])('picks the lock when a stuck %s door resists force', async (kind) => {
    const file = doorCrypt({ kind, stuck: true, locked: true });
    file.payload.triggers = [];
    const { failures, report } = await check('door', file, { seed: 1 });
    expect(failures, report).toBe(0);
    expect(report).toContain('find_crypt: victory at crypt');
    expect(report).not.toContain('force_door (12)');
  });

  it('names the wizard lock when the party cannot open the door', async () => {
    const { failures, report } = await check('wizard lock', doorCrypt({ wizard_lock_level: 10 }));
    expect(failures, report).toBe(0);
    expect(report).toMatch(/Not checked {2}find_crypt: .*wizard-locked door/);
  });

  it('reports where the party stopped after four tries at a gated door', async () => {
    const file = doorCrypt({ requires: { condition: { condition_type: 'party_coin', value_cp: 500000 } } });
    const { failures, report } = await check('gate', file);
    expect(failures, report).toBe(0);
    expect(report).toMatch(
      /Not checked {2}find_crypt: 0 of 4 seeds got through.*gated door in crypt level 1 at \(2,1\) facing east after open_door/,
    );
    expect(report).not.toContain('find_crypt: victory');
  });

  it.each(['attacks', 'hostile', 'uncertain', undefined])(
    'fights the ogre at 0301 with stance %s',
    async (stance) => {
      const file = fixtures.mappedCrypt('completion');
      const template_id = 'ogre';
      file.payload.triggers = [
        hexTrigger('ogre', '0301', [
          { command_type: 'spawn_monsters', template_id, count_fixed: 1, distance_feet: 120, stance },
        ]),
      ];
      file.payload.quests[0].objectives[0].when.pattern = { pattern_type: 'monster_defeated', template_id };
      const { failures, report } = await check('ogre', file);
      expect(failures, report).toBe(0);
      expect(report).toContain('find_crypt: victory at 0301');
      if (stance !== 'attacks') expect(report).toContain('ogre: 1 firing, 0 battles');
    },
  );

  it.each([
    ['wight', null],
    ['werewolf', 'silver'],
    ['wight', 'magic'],
  ])('defeats a %s in the hall with %s', async (template_id, only) => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.triggers = [];
    if (only) {
      const monster = await template(template_id);
      monster.defenses.harmed_only_by = [only];
      template_id = monster.id = 'guardian';
      file.payload.monsters = [monster];
    }
    const hall = file.payload.dungeons[0].levels[0].areas.find((a) => a.id === 'hall');
    hall.encounter = { monsters: [{ template_id, count_fixed: 1 }] };
    file.payload.quests[0].objectives[0].when.pattern = { pattern_type: 'monster_defeated', template_id };
    const { failures, report } = await check('guardian', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('sword +1');
    expect(report).toContain('silver dagger');
    expect(report).toContain('find_crypt: victory at crypt');
  });
});

describe('checks the party cannot finish', () => {
  it('keeps unsupported events separate from an unfinishable quest', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.triggers = [
      { ...hexTrigger('dusk', '0201'), when: { pattern_type: 'dawn_dusk', moment: 'dusk' } },
      { ...hexTrigger('leave', '0201'), when: { pattern_type: 'member_left' } },
    ];
    file.payload.quests[0].objectives[0].when.conditions = [flagEquals('never', true)];
    const { failures, report } = await check('mixed', file);
    expect(failures, report).toBe(2);
    expect(report).toContain('Not checked  dusk');
    expect(report).toContain('Not checked  leave');
    expect(report).toContain('FAIL  find_crypt');
    expect(report).toMatch(/\d+ passed, 2 failed, 2 not checked\.$/);
  });

  it('reports a condition the checker cannot arrange when play never meets it', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.triggers[0].conditions = [{ condition_type: 'party_coin', value_cp: 500000 }];
    const { failures, report } = await check('coins', file);
    expect(failures, report).toBe(0);
    expect(report).toMatch(/Not checked {2}pass_mill: .*party_coin/);
    expect(report).toContain('find_crypt: victory at crypt');
  });

  it('counts a concluding quest once when the checker cannot arrange a death', async () => {
    const file = fixtures.mappedCrypt('completion');
    file.payload.quests[0].objectives[0].when.pattern = { pattern_type: 'member_died' };
    const { failures, report } = await check('death', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('Not checked  find_crypt');
    expect(report).not.toContain('find_crypt: 1 of');
    expect(report).not.toContain('ok    find_crypt');
    expect(report).toMatch(/\d+ passed, 0 failed, 1 not checked\.$/);
  });

  it('reports a victory that ends the game before the hall encounter can start', async () => {
    const file = fixtures.mappedCrypt('completion');
    const hall = file.payload.dungeons[0].levels[0].areas.find((a) => a.id === 'hall');
    hall.encounter = { monsters: [{ template_id: 'goblin', count_fixed: 2 }] };
    const { failures, report } = await check('goblins', file);
    expect(failures, report).toBe(0);
    expect(report).toContain('Not checked  crypt level 1: hall');
    expect(report).toContain('find_crypt: victory at crypt');
  });
});
