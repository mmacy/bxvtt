import { describe, expect, it } from 'vitest';
import {
  LevelBuilder,
  candidate,
  character,
  faction,
  featureUse,
  flagEquals,
  npc,
  prose,
  retainers,
  section,
  trap,
  wanderingTable,
} from './lib.mjs';

const rats = (from, to) => [from, to, 'Rats', 'giant_rat', '1d4'];

function smallLevel() {
  return new LevelBuilder({
    dungeonId: 'crypt',
    number: 1,
    mask: `
#####
#EEH#
#####
`,
  });
}

describe('a level built with LevelBuilder', () => {
  it('carries its name, its text for the players, its referee notes, and its guidance', () => {
    const level = smallLevel()
      .area('E', { id: 'entry', name: 'Entry' })
      .build({
        entrance: [1, 1],
        wandering: { chance_in_six: 1, interval_turns: 2, table: null },
        name: 'The Old Crypt',
        description: 'Cold air rises from below.',
        referee_notes: 'Every door here is stuck.',
        guidance: 'Speak softly.',
      });
    expect(level).toMatchObject({
      name: 'The Old Crypt',
      description: 'Cold air rises from below.',
      referee_notes: 'Every door here is stuck.',
      guidance: 'Speak softly.',
    });
  });

  it('writes empty text for a level whose author wrote none', () => {
    const level = smallLevel().build({ entrance: [1, 1], wandering: null });
    expect(level).toMatchObject({ name: '', description: '', referee_notes: '', guidance: '' });
  });

  it("keeps an area's referee notes apart from its description", () => {
    const level = smallLevel()
      .area('E', { id: 'entry', name: 'Entry', description: 'Damp steps.', referee_notes: 'A rat nest.' })
      .area('H', { id: 'hall', name: 'Hall' })
      .build({ entrance: [1, 1], wandering: null });
    expect(level.areas[0]).toMatchObject({ description: 'Damp steps.', referee_notes: 'A rat nest.' });
    expect(level.areas[1].referee_notes).toBe('');
  });

  it("keeps a feature's use, the texts that change with the adventure, and the text of an emptied cache", () => {
    const afterDark = [
      { condition: { condition_type: 'flag_equals', key: 'night', value: true }, text: 'Dark.' },
    ];
    const use = { label: 'Pull the lever', turns: 1, requires: null };
    const level = smallLevel()
      .area('E', {
        id: 'entry',
        name: 'Entry',
        description_when: afterDark,
        features: [
          { id: 'lever', kind: 'custom', use, description_when: afterDark },
          { id: 'chest', kind: 'treasure_cache', description_emptied: 'An empty chest.' },
        ],
      })
      .area('H', { id: 'hall', name: 'Hall', features: [{ id: 'statue', kind: 'custom' }] })
      .build({ entrance: [1, 1], wandering: null });
    const [entry, hall] = level.areas;
    expect(entry.description_when).toEqual(afterDark);
    expect(entry.features[0]).toMatchObject({ use, description_when: afterDark });
    expect(entry.features[1].description_emptied).toBe('An empty chest.');
    // An area or a feature that sets none of them has none of the fields, so an older bxapi still reads it.
    expect(hall).not.toHaveProperty('description_when');
    expect(hall.features[0]).not.toHaveProperty('use');
    expect(hall.features[0]).not.toHaveProperty('description_emptied');
  });
});

describe('trap and featureUse', () => {
  it('keeps the words of a trap on the trap, and the rest in its effect', () => {
    const words = { sprung_text: 'The slab drops.', found_text: 'The slab hangs loose.' };
    const slab = trap({ kind: 'room', trigger: 'enter', damage_dice: '1d6', ...words });
    expect(slab).toMatchObject({ ...words, effect: { damage_dice: '1d6' } });
    expect(slab.effect).not.toHaveProperty('sprung_text');
    expect(trap({ kind: 'room', trigger: 'enter' })).not.toHaveProperty('sprung_text');
  });

  it('writes several uses, each with its price and the conditions that show it', () => {
    const shown_when = [flagEquals('gate', 'open', { negate: true })];
    const uses = [
      featureUse({ id: 'ask', label: 'Ask', narrative: { success: 'He nods.' } }),
      featureUse({ id: 'pay', label: 'Pay', price: { value_cp: 50 }, shown_when }),
    ];
    const level = smallLevel()
      .area('E', { id: 'entry', features: [{ id: 'keeper', kind: 'custom', uses, shown_when }] })
      .area('H', { id: 'hall' })
      .build({ entrance: [1, 1], wandering: null });
    expect(level.areas[0].features[0]).toMatchObject({ uses, shown_when });
    expect(uses[0]).toMatchObject({ turns: 0, narrative: { success: 'He nods.', refusal: '' } });
    expect(uses[0]).not.toHaveProperty('price');
    expect(uses[1].shown_when).toEqual([
      { condition_type: 'flag_equals', key: 'gate', value: 'open', negate: true },
    ]);
    expect(flagEquals('gate', 'open')).not.toHaveProperty('negate');
  });
});

describe('wanderingTable', () => {
  it('writes one row for each range, on a d20 by default', () => {
    const table = wanderingTable('crypt', 'The Old Crypt', 1, [
      rats(1, 12),
      [13, 13, 'Ghoul', 'ghoul', 1],
      [14, 20, 'Rivals', 'npc:basic', 3],
    ]);
    expect(table.dice).toBe('1d20');
    expect(table.rows.map((row) => [row.roll, row.roll_max])).toEqual([
      [1, 12],
      [13, null],
      [14, 20],
    ]);
    expect(table.rows[2].entry).toEqual({ kind: 'npc_party', party_kind: 'basic' });
    expect(table.rows[1]).toMatchObject({ count_fixed: 1, count_dice: null });
  });

  it('writes the condition of a row that has one', () => {
    const alive = { condition_type: 'flag_equals', key: 'king', value: 'dead', negate: true };
    const table = wanderingTable('crypt', 'The Old Crypt', 1, [[...rats(1, 10), alive], rats(11, 20)]);
    expect(table.rows[0].requires).toEqual(alive);
    expect(table.rows[1]).not.toHaveProperty('requires');
  });

  it('covers 2 to 12 on 2d6', () => {
    const table = wanderingTable('gorge', 'Gorge', 1, [rats(2, 2), rats(3, 8), rats(9, 12)], { dice: '2d6' });
    expect(table.dice).toBe('2d6');
    expect(table.rows.map((row) => [row.roll, row.roll_max])).toEqual([
      [2, null],
      [3, 8],
      [9, 12],
    ]);
  });

  it('reads the dice in either case, as bxapi does', () => {
    const table = wanderingTable('t', 'T', 1, [rats(1, 6)], { dice: '1D6' });
    expect(table.rows).toHaveLength(1);
  });

  it('covers 1 to 100 on 1d100', () => {
    const table = wanderingTable('deep', 'Deep', 3, [rats(1, 55), rats(56, 100)], { dice: '1d100' });
    expect(table.rows.at(-1)).toMatchObject({ roll: 56, roll_max: 100 });
  });

  it('refuses rows that leave a gap, overlap, or stop short of the highest total', () => {
    expect(() => wanderingTable('t', 'T', 1, [rats(2, 5), rats(7, 12)], { dice: '2d6' })).toThrow(
      /start at 6/,
    );
    expect(() => wanderingTable('t', 'T', 1, [rats(1, 10), rats(10, 20)])).toThrow(/start at 11/);
    expect(() => wanderingTable('t', 'T', 1, [rats(1, 6)], { dice: '2d6' })).toThrow(/start at 2/);
    expect(() => wanderingTable('t', 'T', 1, [rats(1, 19)])).toThrow(/from 1 to 20/);
    expect(() => wanderingTable('t', 'T', 1, [rats(1, 20)], { dice: '1d6+1' })).toThrow(/like 1d20/);
    expect(() => wanderingTable('t', 'T', 1, [rats(2, 1), rats(2, 20)])).toThrow(
      /2 to 1 ends before it starts/,
    );
  });
});

describe('the people of an adventure', () => {
  it('leaves what bxapi rolls to bxapi, and keeps a normal human at level 0', () => {
    expect(
      character({ id: 'tam', name: 'Tam', class_id: 'normal_human', xp_share_pct: 0, item_ids: [] }),
    ).toEqual({
      id: 'tam',
      name: 'Tam',
      class_id: 'normal_human',
      level: 0,
      scores: null,
      hit_points: null,
      alignment: null,
      item_ids: [],
      xp_share_pct: 0,
      appears_as: null,
    });
    expect(candidate({ id: 'ysolde', name: 'Ysolde', class_id: 'fighter', wage_cp_per_day: 0 })).toEqual({
      id: 'ysolde',
      name: 'Ysolde',
      class_id: 'fighter',
      level: 1,
      item_ids: null,
      wage_cp_per_day: 0,
      treasure_share_pct: null,
    });
  });

  it('gives a town its people for hire', () => {
    const town = retainers({ candidates: [{ id: 'ysolde', name: 'Ysolde', class_id: 'fighter' }] });
    expect(town).toMatchObject({ applicants_dice: '1d4-1', search_fee_gp: 0 });
    expect(town.candidates[0]).toMatchObject({ id: 'ysolde', level: 1 });
  });
});

describe('text for the referee', () => {
  it('builds a section and the two kinds of roster entry', () => {
    expect(section('background', '', 'Long ago.')).toEqual({
      kind: 'background',
      title: '',
      text: 'Long ago.',
    });
    expect(npc('ilsa', 'Ilsa', 'A guide.')).toEqual({
      id: 'ilsa',
      name: 'Ilsa',
      kind: 'npc',
      referee_notes: 'A guide.',
    });
    expect(faction('rats', 'The rats', 'Hungry.').kind).toBe('faction');
  });

  it('joins paragraphs with a blank line, and writes a list as lines that start with "- "', () => {
    expect(prose('First.', ['They know:', 'one thing', 'another'], 'Last.')).toBe(
      'First.\n\nThey know:\n- one thing\n- another\n\nLast.',
    );
  });
});
