// Small adventures that show what the checker handles. Each one is a valid document that an earlier checker failed
// or misreported, and each is invented for the test: none comes from a published module.
import { LevelBuilder, envelope, flagEquals, monsters, narrative, wanderingTable } from './lib.mjs';

const DUNGEON = 'crypt';

// The checker never rolls for wandering monsters, so the table is a formality that the document needs.
const WANDERING = {
  chance_in_six: 1,
  interval_turns: 6,
  table: wanderingTable('crypt', 'The Old Crypt', 1, [[1, 20, 'Rats', 'giant_rat', '1d4']]),
};

const clause = (pattern, conditions = []) => ({ pattern, conditions });
const areaEntered = (area_id) => ({
  pattern_type: 'area_entered',
  dungeon_id: DUNGEON,
  level_number: 1,
  area_id,
});
const setFlag = (key, value) => ({ command_type: 'set_flag', source: null, key, value });

function trigger(id, when, { conditions = [], consequences = [], repeatable = false } = {}) {
  return {
    id,
    when,
    conditions,
    repeatable,
    consequences,
    narrative: narrative({ journal: `The ${id} trigger fires.` }),
  };
}

function objective(id, when) {
  return {
    id,
    name: id,
    when: clause(when),
    hidden: false,
    reveal_when: null,
    narrative: narrative({ progress: `Objective ${id} is done.` }),
  };
}

function quest(id, objectives, completion = 'all') {
  return {
    id,
    name: id,
    activation: null,
    objectives,
    rewards: [],
    completion,
    concludes_adventure: false,
    narrative: narrative({ offer: `Take on ${id}.`, completion: `${id} is done.`, speaker: 'Warden Pell' }),
  };
}

// An entry and a hall, side by side. The hall has the encounter, when the adventure keys one.
function adventure(name, { encounter = null, triggers = [], quests = [], hallFeatures = [] }) {
  const level = new LevelBuilder({
    dungeonId: DUNGEON,
    number: 1,
    mask: `
#######
#EEHHH#
#EEHHH#
#######
`,
  });
  level
    .area('E', { id: 'entry', name: 'Entry', description: 'Damp steps lead down out of the wind.' })
    .area('H', {
      id: 'hall',
      name: 'Hall',
      description: 'A bare hall of fitted stone.',
      encounter,
      features: hallFeatures,
    })
    .join('E', 'H');
  return envelope({
    name,
    description: `${name}, a test adventure.`,
    hooks: [],
    party: { min_level: 1, max_level: 1, min_size: 1, max_size: 6 },
    town: { name: 'Oakhaven', description: 'A quiet village.', travel_turns: { [DUNGEON]: 1 } },
    dungeons: [
      {
        id: DUNGEON,
        name: 'The Old Crypt',
        levels: [level.build({ entrance: [1, 1], wandering: WANDERING })],
      },
    ],
    monsters: [],
    items: [],
    spells: [],
    triggers,
    quests,
  });
}

// A trigger that waits for a flag no trigger sets, as one does when the referee marks nightfall on the Story tab.
export const refereeFlag = () =>
  adventure('Referee flag', {
    triggers: [trigger('night_hall', areaEntered('hall'), { conditions: [flagEquals('nightfall', 'yes')] })],
  });

// A visit counter that wraps from its last value to its first: each trigger needs the flag at one value and sets
// it to the next, so the only setter of `a` needs `c`, whose setter needs `b`, whose setter needs `a`.
export const flagRing = () =>
  adventure('Flag ring', {
    triggers: [
      trigger('a_to_b', areaEntered('hall'), {
        conditions: [flagEquals('visits', 'a')],
        consequences: [setFlag('visits', 'b')],
        repeatable: true,
      }),
      trigger('b_to_c', areaEntered('hall'), {
        conditions: [flagEquals('visits', 'b')],
        consequences: [setFlag('visits', 'c')],
        repeatable: true,
      }),
      trigger('c_to_a', areaEntered('hall'), {
        conditions: [flagEquals('visits', 'c')],
        consequences: [setFlag('visits', 'a')],
        repeatable: true,
      }),
    ],
  });

// An item that only a trigger gives, and a quest that asks for it.
export const triggerGrantsItem = () =>
  adventure('Trigger grants item', {
    triggers: [
      trigger('torch_on_the_floor', areaEntered('hall'), {
        consequences: [
          { command_type: 'grant_item', source: null, character_id: '@first', item_id: 'torch', quantity: 1 },
        ],
      }),
    ],
    quests: [
      quest('find_light', [objective('get_torch', { pattern_type: 'item_acquired', item_id: 'torch' })]),
    ],
  });

// A monster that only magic harms, and a trigger that waits for its defeat.
export const magicOnlyMonster = () =>
  adventure('Magic only monster', {
    encounter: monsters([['gargoyle', 1]]),
    triggers: [
      trigger(
        'statue_falls',
        { pattern_type: 'monster_defeated', template_id: 'gargoyle' },
        {
          consequences: [setFlag('gargoyle', 'broken')],
        },
      ),
    ],
  });

// A trigger that waits for a monster no area keys, after a step that leaves the party in town.
export const spawnFromTown = () =>
  adventure('Spawn from town', {
    triggers: [
      trigger('homecoming', { pattern_type: 'town_entered' }, { consequences: [setFlag('home', 'yes')] }),
      trigger(
        'rat_catcher',
        { pattern_type: 'monster_defeated', template_id: 'goblin' },
        {
          conditions: [flagEquals('home', 'yes')],
        },
      ),
    ],
  });

// A quest with two objectives that completes on the first.
export const anyObjective = () =>
  adventure('Any objective', {
    quests: [
      quest(
        'either_room',
        [
          objective('reach_hall', areaEntered('hall')),
          objective('open_vault', { pattern_type: 'flag_set', key: 'vault', value: 'open' }),
        ],
        'any',
      ),
    ],
  });

// A trigger that waits for the defeat of a keyed encounter that a party of one hit point each can't survive.
export const ogreHall = () =>
  adventure('Ogre hall', {
    encounter: monsters([['ogre', 8]]),
    triggers: [trigger('ogres_fall', { pattern_type: 'monster_defeated', template_id: 'ogre' })],
  });

// A trigger on a write of a flag whose conditions hold only after that flag was written: the trigger that sets the
// condition's flag writes `arrival` first, so the checker has to write `arrival` again for `welcome` to fire.
export const flagWrittenEarly = () =>
  adventure('Flag written early', {
    triggers: [
      trigger('arrive', areaEntered('hall'), {
        consequences: [setFlag('arrival', 'home'), setFlag('returns', '1')],
      }),
      trigger(
        'welcome',
        { pattern_type: 'flag_set', key: 'arrival', value: 'home' },
        {
          conditions: [flagEquals('returns', '1')],
        },
      ),
    ],
  });

// A quest item in a cache that a search has to find, and a trigger that waits for a count (osrlib 2.18.0).
export const hiddenAndCounted = () =>
  adventure('Hidden and counted', {
    hallFeatures: [
      {
        id: 'loose_stone',
        kind: 'treasure_cache',
        description: 'A loose stone in the wall.',
        cell: [4, 1],
        item_ids: ['holy_water'],
        hidden: true,
      },
    ],
    triggers: [
      trigger('rat_tally', areaEntered('hall'), {
        conditions: [{ condition_type: 'flag_at_least', key: 'rats', value: 3, negate: false }],
      }),
    ],
    quests: [
      quest('find_the_water', [
        objective('take_water', { pattern_type: 'item_acquired', item_id: 'holy_water' }),
      ]),
    ],
  });

// A valid adventure with two misspelled fields, which bxapi ignores: `start_hours` for `start_hour`, and a level's
// `light_level` for `light`.
export const misspelledFields = () => {
  const document = adventure('Misspelled fields', {});
  document.payload.start_hours = 6;
  document.payload.dungeons[0].levels[0].light_level = 'open_sky';
  return document;
};
