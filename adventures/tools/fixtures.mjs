// Small adventures that show what the checker handles. Each one is a valid document that an earlier checker failed
// or misreported, and each is invented for the test: none comes from a published module.
import {
  LevelBuilder,
  character,
  envelope,
  flagEquals,
  gate,
  hasItem,
  monsters,
  narrative,
  valuable,
  wanderingTable,
} from './lib.mjs';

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

// An entry and a hall, side by side. The hall has the encounter, when the adventure keys one. The party comes into
// the dungeon at `entrance`, in the entry unless the adventure says otherwise.
function adventure(
  name,
  { encounter = null, triggers = [], quests = [], hallFeatures = [], entrance = [1, 1], characters = [] },
) {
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
        levels: [level.build({ entrance, wandering: WANDERING })],
      },
    ],
    monsters: [],
    items: [],
    spells: [],
    triggers,
    quests,
    characters,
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

// A quest that fails when the referee's flag says that the bell rang, and pays when the party reaches the vault first.
export const questThatFails = () =>
  adventure('A quest that fails', {
    quests: [
      {
        ...quest('before_the_bell', [
          objective('open_vault', { pattern_type: 'flag_set', key: 'vault', value: 'open' }),
        ]),
        failure: clause({ pattern_type: 'flag_set', key: 'bell', value: 'rung' }),
      },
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

// A valuable with an id of its own, in a cache, and a trigger that waits for the party to take it.
export const valuableTaken = () =>
  adventure('Valuable taken', {
    hallFeatures: [
      {
        id: 'shelf',
        kind: 'treasure_cache',
        description: 'A stone shelf.',
        valuables: [valuable('jewellery', 'Brass cup', 10, 0, undefined, 'brass_cup')],
      },
    ],
    triggers: [trigger('cup_taken', { pattern_type: 'item_acquired', item_id: 'brass_cup' })],
  });

const featureUsed = (feature_id) => ({
  pattern_type: 'feature_used',
  dungeon_id: DUNGEON,
  level_number: 1,
  feature_id,
});

// Two things the party works (osrlib 2.29.0), each with a trigger that waits for the act. The winch needs an item
// the party doesn't start with. The lever works once: its gate shuts on the flag that its trigger sets.
export const usedFeatures = () =>
  adventure('Used features', {
    hallFeatures: [
      {
        id: 'winch',
        kind: 'custom',
        description: 'A winch with a seized drum.',
        cell: [5, 2],
        use: {
          label: 'Turn the winch',
          turns: 1,
          requires: gate(hasItem('crowbar'), { refusal: 'The drum is seized. It wants a bar.' }),
        },
      },
      {
        id: 'lever',
        kind: 'custom',
        description: 'A lever in a slot in the wall.',
        use: {
          label: 'Pull the lever',
          turns: 0,
          requires: gate(
            { ...flagEquals('lever', 'down'), negate: true },
            { refusal: 'The lever is already down.' },
          ),
        },
      },
    ],
    triggers: [
      trigger('winch_turns', featureUsed('winch'), { consequences: [setFlag('winch', 'turned')] }),
      trigger('lever_drops', featureUsed('lever'), { consequences: [setFlag('lever', 'down')] }),
      trigger('hall_after', areaEntered('hall'), { conditions: [flagEquals('lever', 'down')] }),
    ],
  });

// A monster that only some kinds of damage harm, and a trigger that waits for its defeat. `template` is a monster
// from bxapi's catalog: one from the catalog fights as it is, and with `harmedOnlyBy` the adventure bundles a copy
// of it, renamed, that only those kinds of damage harm.
export const guardedMonster = (template, harmedOnlyBy = null) => {
  const monster = harmedOnlyBy
    ? {
        ...template,
        id: `warded_${template.id}`,
        name: `Warded ${template.name}`,
        family_id: `warded_${template.id}`,
        defenses: { ...template.defenses, harmed_only_by: harmedOnlyBy },
      }
    : template;
  const document = adventure(`Guarded ${monster.id}`, {
    encounter: monsters([[monster.id, 1]]),
    triggers: [trigger('guardian_falls', { pattern_type: 'monster_defeated', template_id: monster.id })],
  });
  if (harmedOnlyBy) document.payload.monsters = [monster];
  return document;
};

// A goblin that waits in the entry each time the party comes in, and a trigger on the hall beside it. The party comes
// into the dungeon in the hall. To walk into the hall, the checker puts the party in the entry, where the goblin's
// trigger opens an encounter.
export const prowlerBeside = () =>
  adventure('Prowler beside', {
    entrance: [4, 1],
    triggers: [
      trigger('goblin_waits', areaEntered('entry'), {
        repeatable: true,
        consequences: [
          {
            command_type: 'spawn_monsters',
            source: null,
            template_id: 'goblin',
            count_dice: null,
            count_fixed: 1,
            distance_feet: 10,
          },
        ],
      }),
      trigger('hall_reached', areaEntered('hall')),
    ],
  });

// A sentry in the entry who hears a quiet party, and a trigger on the hall that needs the party to stay quiet. The
// referee keeps the party quiet, and the party comes into the dungeon in the hall. To walk into the hall, the checker
// puts the party in the entry, which changes the flag that the hall's trigger needs.
export const flagChangedBeside = () =>
  adventure('Flag changed beside', {
    entrance: [4, 1],
    triggers: [
      trigger('sentry_hears', areaEntered('entry'), {
        conditions: [flagEquals('noise', 'quiet')],
        consequences: [setFlag('noise', 'heard')],
      }),
      trigger('slip_past', areaEntered('hall'), { conditions: [flagEquals('noise', 'quiet')] }),
    ],
  });

// A market that opens when the party comes back to town after the harvest, and the harvest, which comes in on a
// return to town. To make the market's condition hold, the checker brings the party back to town once, and then it
// has to bring the party back again from a dungeon.
export const returnToTown = () =>
  adventure('Return to town', {
    triggers: [
      trigger(
        'market_day',
        { pattern_type: 'town_entered' },
        { conditions: [flagEquals('season', 'harvest')] },
      ),
      trigger(
        'harvest_in',
        { pattern_type: 'town_entered' },
        { consequences: [setFlag('season', 'harvest')] },
      ),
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

// Two people who can join: Tam, whom a trigger adds, and Odile, whom only the referee adds. Odile hides her class. Two
// triggers wait for Tam to leave and for Odile to die.
export const companions = () =>
  adventure('Companions', {
    characters: [
      character({ id: 'tam', name: 'Tam', class_id: 'normal_human', item_ids: [], xp_share_pct: 0 }),
      character({ id: 'odile', name: 'Odile', class_id: 'thief', level: 2, appears_as: 'fighter' }),
    ],
    triggers: [
      trigger('tam_joins', areaEntered('hall'), {
        consequences: [{ command_type: 'join_party', source: null, character_ref: 'tam' }],
      }),
      trigger('tam_leaves', { pattern_type: 'member_left', character_ref: 'tam', reason: null }),
      trigger('odile_dies', { pattern_type: 'member_died', character_ref: 'odile' }),
    ],
  });

// A valid adventure with no characters, whose triggers wait for a member to join or leave in every way that a member of
// the test party can, and for anyone to die. One waits for a retainer to quit, which is a roll.
export const comingsAndGoings = () =>
  adventure('Comings and goings', {
    triggers: [
      trigger('someone_joins', { pattern_type: 'member_joined', character_ref: null, kind: null }),
      trigger('someone_is_hired', { pattern_type: 'member_joined', character_ref: null, kind: 'retainer' }),
      trigger('someone_leaves', { pattern_type: 'member_left', character_ref: null, reason: null }),
      trigger('someone_is_dismissed', {
        pattern_type: 'member_left',
        character_ref: null,
        reason: 'dismissed',
      }),
      trigger('someone_deserts', { pattern_type: 'member_left', character_ref: null, reason: 'deserted' }),
      trigger('someone_quits', { pattern_type: 'member_left', character_ref: null, reason: 'quit' }),
      trigger('someone_dies', { pattern_type: 'member_died', character_ref: null }),
    ],
  });

// The same events for Tam, who is a character of the adventure. Nothing can make the last one happen, because a
// character always joins as a companion.
export const companionWhoGoes = () =>
  adventure('A companion who goes', {
    characters: [character({ id: 'tam', name: 'Tam', class_id: 'fighter', item_ids: [] })],
    triggers: [
      trigger('tam_is_removed', { pattern_type: 'member_left', character_ref: 'tam', reason: 'removed' }),
      trigger('tam_is_dismissed', { pattern_type: 'member_left', character_ref: 'tam', reason: 'dismissed' }),
      trigger('tam_deserts', { pattern_type: 'member_left', character_ref: 'tam', reason: 'deserted' }),
      trigger('a_player_joins', {
        pattern_type: 'member_joined',
        character_ref: null,
        kind: 'player_character',
      }),
      trigger('tam_is_hired', { pattern_type: 'member_joined', character_ref: 'tam', kind: 'retainer' }),
    ],
  });

// The party passes one town on the way to the crypt. Only the other town is home.
export function mappedCrypt(winsOn, reportHome = false) {
  const trip = quest('find_crypt', [objective('reach_hall', areaEntered('hall'))]);
  trip.concludes_adventure = true;
  trip.wins_on = winsOn;
  const triggers = [
    trigger(
      'pass_mill',
      { pattern_type: 'hex_entered', at: '0201' },
      { consequences: [setFlag('passed', true)] },
    ),
    trigger('in_hall', areaEntered('hall'), { consequences: [setFlag('found', true)] }),
  ];
  if (reportHome) {
    const last = objective('report_home', { pattern_type: 'town_entered' });
    last.when.conditions = [flagEquals('passed', true), flagEquals('found', true)];
    trip.objectives.push(last);
  }
  const file = adventure('The mill road', { triggers, quests: [trip] });
  file.payload.setting = {
    id: 'moor',
    name: 'The Moor',
    region: { rows: ['SSSSS'], legend: { S: 'settled' }, charted: ['0101', '0201'] },
    towns: [
      { id: 'mill', at: '0201', town: { name: 'Mill' } },
      { id: 'oak', at: '0101', town: { name: 'Oakhaven' } },
    ],
  };
  file.payload.placement = { town: 'oak', dungeons: { crypt: { at: '0501', charted: false } } };
  return file;
}
