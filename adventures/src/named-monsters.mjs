// Copies of built-in osrlib monster templates (copied from engine 2.5.0, and equal to GET /v1/rules/monsters/{id} on
// engine 2.15.0) that the adventures bundle under new ids, so a named individual shows players its own name instead
// of the template's. `named` returns a copy with the new id and labels and the same statistics, unless the caller
// changes some.

const BASE = {
  veteran_2: {
    id: 'veteran_2',
    name: 'Veteran (2)',
    display_name: 'veteran',
    display_name_plural: 'veterans',
    family_id: 'veteran',
    page: 'Veteran.md',
    intro: 'Low level fighters, often on their way to or from war.',
    ac: 2,
    ac_ascending: 17,
    ac_alternates: [],
    attack_roll_required: true,
    hit_dice: { count: 2, die: 8, modifier: 0, asterisks: 0, average_hp: 9, fixed_hp: null },
    attacks: [
      {
        attacks: [
          {
            count: 1,
            name: 'weapon',
            damage: '1d8',
            fixed_damage: null,
            fixed_damage_options: [],
            by_weapon: true,
            by_weapon_modifier: 0,
            effects: [],
          },
        ],
        use: 'primary',
      },
    ],
    thac0: 19,
    attack_bonus: 0,
    movement: [{ rate_feet: 60, encounter_rate_feet: 20, descriptor: null }],
    saves: { values: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 }, save_as: 'F1 to F3' },
    morale: 9,
    morale_alternates: [],
    alignment: { options: ['lawful', 'neutral', 'chaotic'], usual: null },
    xp: 20,
    xp_notes: [],
    number_appearing: {
      dungeon: { dice: '2d4', fixed: null, see_below: false },
      lair: { dice: '2d6', fixed: null, see_below: false },
    },
    treasure: {
      letters: ['V'],
      parenthetical: [],
      extra_gp: 0,
      multiplier: 1,
      special: [],
      see_below: false,
    },
    abilities: [
      {
        tag: 'level_and_alignment',
        name: 'Level and alignment',
        prose:
          'A group may all be of the same level and alignment, or these may be determined randomly, per individual.',
        manual: true,
        params: {},
      },
    ],
    defenses: { harmed_only_by: [], reductions: [], energy: {}, condition_immunities: [] },
    categories: ['person'],
    overrides_applied: [],
  },
  berserker: {
    id: 'berserker',
    name: 'Berserker',
    display_name: 'berserker',
    display_name_plural: 'berserkers',
    family_id: 'berserker',
    page: 'Berserker.md',
    intro: 'Fighters who enter a rage in battle. They never take prisoners.',
    ac: 7,
    ac_ascending: 12,
    ac_alternates: [],
    attack_roll_required: true,
    hit_dice: { count: 1, die: 8, modifier: 1, asterisks: 1, average_hp: 5, fixed_hp: null },
    attacks: [
      {
        attacks: [
          {
            count: 1,
            name: 'weapon',
            damage: '1d8',
            fixed_damage: null,
            fixed_damage_options: [],
            by_weapon: true,
            by_weapon_modifier: 0,
            effects: [],
          },
        ],
        use: 'primary',
      },
    ],
    thac0: 18,
    attack_bonus: 1,
    movement: [{ rate_feet: 120, encounter_rate_feet: 40, descriptor: null }],
    saves: { values: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 }, save_as: '1' },
    morale: 12,
    morale_alternates: [],
    alignment: { options: ['neutral'], usual: null },
    xp: 19,
    xp_notes: [],
    number_appearing: {
      dungeon: { dice: '1d6', fixed: null, see_below: false },
      lair: { dice: '3d10', fixed: null, see_below: false },
    },
    treasure: {
      letters: ['P'],
      parenthetical: ['B'],
      extra_gp: 0,
      multiplier: 1,
      special: [],
      see_below: false,
    },
    abilities: [
      {
        tag: 'battle_rage',
        name: 'Battle rage',
        prose:
          '+2 to hit humans and similar humanoids (e.g. orcs, goblins). Rage sometimes makes them attack their allies.',
        manual: true,
        params: {},
      },
      {
        tag: 'hoard',
        name: 'Hoard',
        prose: 'Only have treasure type B when encountered in the wilderness.',
        manual: true,
        params: {},
      },
    ],
    defenses: { harmed_only_by: [], reductions: [], energy: {}, condition_immunities: [] },
    categories: ['person'],
    overrides_applied: [],
  },
  hobgoblin: {
    id: 'hobgoblin',
    name: 'Hobgoblin',
    display_name: 'hobgoblin',
    display_name_plural: 'hobgoblins',
    family_id: 'hobgoblin',
    page: 'Hobgoblin.md',
    intro: 'Larger and nastier relatives of goblins. Dwell underground, but commonly seek prey above ground.',
    ac: 6,
    ac_ascending: 13,
    ac_alternates: [],
    attack_roll_required: true,
    hit_dice: { count: 1, die: 8, modifier: 1, asterisks: 0, average_hp: 5, fixed_hp: null },
    attacks: [
      {
        attacks: [
          {
            count: 1,
            name: 'weapon',
            damage: '1d8',
            fixed_damage: null,
            fixed_damage_options: [],
            by_weapon: true,
            by_weapon_modifier: 0,
            effects: [],
          },
        ],
        use: 'primary',
      },
    ],
    thac0: 18,
    attack_bonus: 1,
    movement: [{ rate_feet: 90, encounter_rate_feet: 30, descriptor: null }],
    saves: { values: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 }, save_as: '1' },
    morale: 8,
    morale_alternates: [{ score: 10, condition: 'with king' }],
    alignment: { options: ['chaotic'], usual: null },
    xp: 15,
    xp_notes: [
      { role: 'bodyguard', xp: 75 },
      { role: 'king', xp: 175 },
    ],
    number_appearing: {
      dungeon: { dice: '1d6', fixed: null, see_below: false },
      lair: { dice: '4d6', fixed: null, see_below: false },
    },
    treasure: {
      letters: ['D'],
      parenthetical: [],
      extra_gp: 0,
      multiplier: 1,
      special: [],
      see_below: false,
    },
    abilities: [
      {
        tag: 'hobgoblin_king_and_bodyguards',
        name: 'Hobgoblin king and bodyguards',
        prose:
          'A 5HD (22hp) king and 1d4 4HD (3d6hp) bodyguards live in the hobgoblin lair. The king gains a +2 bonus to damage rolls. A thoul may sometimes be found among the king\u2019s bodyguards.',
        manual: true,
        params: {},
      },
    ],
    defenses: { harmed_only_by: [], reductions: [], energy: {}, condition_immunities: [] },
    categories: ['person'],
    overrides_applied: [],
  },
  medium: {
    id: 'medium',
    name: 'Medium',
    display_name: 'medium',
    display_name_plural: 'mediums',
    family_id: 'medium',
    page: 'Medium.md',
    intro: '1st level NPC magic-users.',
    ac: 9,
    ac_ascending: 10,
    ac_alternates: [],
    attack_roll_required: true,
    hit_dice: { count: 1, die: 8, modifier: 0, asterisks: 2, average_hp: 4, fixed_hp: null },
    attacks: [
      {
        attacks: [
          {
            count: 1,
            name: 'dagger',
            damage: '1d4',
            fixed_damage: null,
            fixed_damage_options: [],
            by_weapon: false,
            by_weapon_modifier: 0,
            effects: [],
          },
        ],
        use: 'primary',
      },
      {
        attacks: [
          {
            count: 1,
            name: 'spell',
            damage: null,
            fixed_damage: null,
            fixed_damage_options: [],
            by_weapon: false,
            by_weapon_modifier: 0,
            effects: [],
          },
        ],
        use: 'special',
      },
    ],
    thac0: 19,
    attack_bonus: 0,
    movement: [{ rate_feet: 120, encounter_rate_feet: 40, descriptor: null }],
    saves: {
      values: { death: 13, wands: 14, paralysis: 13, breath: 16, spells: 15 },
      save_as: 'Magic-user 1',
    },
    morale: 7,
    morale_alternates: [],
    alignment: { options: ['lawful', 'neutral', 'chaotic'], usual: null },
    xp: 16,
    xp_notes: [],
    number_appearing: {
      dungeon: { dice: '1d4', fixed: null, see_below: false },
      lair: { dice: '1d12', fixed: null, see_below: false },
    },
    treasure: {
      letters: ['V'],
      parenthetical: [],
      extra_gp: 0,
      multiplier: 1,
      special: [],
      see_below: false,
    },
    abilities: [
      {
        tag: 'spells',
        name: 'Spells',
        prose: 'Each individual has one 1st level arcane spell memorized. (Choose or select at random.)',
        manual: true,
        params: {},
      },
      {
        tag: 'master',
        name: 'Master',
        prose:
          '50% of groups are led by a magic-user of 3rd level. The master has two 1st level spells and one 2nd level spell. (Choose or select at random.)',
        manual: true,
        params: {},
      },
    ],
    defenses: { harmed_only_by: [], reductions: [], energy: {}, condition_immunities: [] },
    categories: ['person'],
    overrides_applied: [],
  },
};

// `changes` overrides statistics of the copy, such as a lighter armour class. `appears_as` is the id of the template
// that the players see the monster as until it dies. `player_intro` is what the players read when they meet it. `intro`
// is the referee's text, which no player reads, and it repeats `player_intro` unless the caller gives another.
export function named(
  baseId,
  {
    id,
    name,
    display_name,
    display_name_plural,
    family_id,
    appears_as,
    player_intro = '',
    intro = player_intro,
    changes = {},
  },
) {
  const base = structuredClone(BASE[baseId]);
  return {
    ...base,
    ...changes,
    id,
    name,
    display_name,
    display_name_plural,
    family_id,
    ...(appears_as === undefined ? {} : { appears_as }),
    // Neither text falls back to the built-in template's, which describes the kind, such as "Low level fighters, often
    // on their way to or from war.", and not the person.
    intro,
    player_intro,
    page: '',
  };
}
