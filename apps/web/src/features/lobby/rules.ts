/**
 * The table's rules as the lobby shows them: which starting ruleset the table's ruleset matches, the names of
 * the rules, and how a character's creation rules differ from the table's. bxapi decides what every rule does.
 * This file only compares stored values and names them.
 */
import type {
  CreationRules,
  RosterEntry,
  Ruleset,
  StartingRuleset,
  StartingRulesetId,
  TableSettings,
} from '@bxvtt/shared/protocol';
import { RULESET_FIELDS, rulesetRange, rulesetValues } from '@bxvtt/shared/protocol';

/** The `Ruleset` fields that change character creation. Each starting ruleset differs from the other only in these. */
export const CREATION_RULE_FIELDS: ReadonlyArray<keyof Ruleset> = [
  'hp_reroll_at_first_level',
  'ability_score_method',
  'max_hp_at_first_level',
];

/**
 * The `Ruleset` fields that apply once a game starts: every field that doesn't change character creation, except
 * `referee`. Whether a table has a referee is settled when it's created, so nobody chooses it among the rules.
 */
export const PLAY_RULE_FIELDS: ReadonlyArray<keyof Ruleset> = RULESET_FIELDS.filter(
  (field) => field !== 'referee' && !CREATION_RULE_FIELDS.includes(field),
);

/**
 * The rules of play that a game with no referee lets its people change: all of them except who controls companions,
 * because the players always do there.
 */
export const GAME_PLAY_FIELDS: ReadonlyArray<keyof Ruleset> = PLAY_RULE_FIELDS.filter(
  (field) => field !== 'companion_control',
);

export const CHANGEABLE_RULES = PLAY_RULE_FIELDS.filter(
  (field) => field !== 'xp_award_timing' && field !== 'deprivation_penalties',
);

/** The name of each starting ruleset as a preset for creating characters. */
export const CREATION_PRESET_NAMES: Record<StartingRulesetId, string> = {
  standard: 'Standard B/X',
  creation_house_rules: '4d6 and maximum hit points',
};

/**
 * The starting ruleset whose creation rules the table has, or `null` when none matches. Only the `Ruleset`
 * fields that change character creation count, so a change to a rule of play never changes the match.
 *
 * @param ruleset - The table's ruleset.
 * @param startingRulesets - The starting rulesets from `GET /api/rulesets`.
 */
export function matchCreationPreset(
  ruleset: Ruleset,
  startingRulesets: readonly StartingRuleset[],
): StartingRulesetId | null {
  const match = startingRulesets.find((starting) =>
    CREATION_RULE_FIELDS.every((field) => starting.ruleset[field] === ruleset[field]),
  );
  return match?.id ?? null;
}

/**
 * Whether a ruleset has the rules of play of the `standard` starting ruleset. The creation rules don't count.
 *
 * @param ruleset - The ruleset, such as the table's.
 * @param startingRulesets - The starting rulesets from `GET /api/rulesets`.
 * @param fields - The rules of play that count, such as `GAME_PLAY_FIELDS` in a game with no referee.
 */
export function hasStandardPlayRules(
  ruleset: Ruleset,
  startingRulesets: readonly StartingRuleset[],
  fields: ReadonlyArray<keyof Ruleset> = PLAY_RULE_FIELDS,
): boolean {
  const standard = startingRulesets.find((starting) => starting.id === 'standard');
  return standard !== undefined && fields.every((field) => standard.ruleset[field] === ruleset[field]);
}

/**
 * The ruleset change that gives a table the rules of play of a starting ruleset, and keeps its creation rules.
 *
 * @param starting - The starting ruleset.
 * @param fields - The rules of play to set, such as `GAME_PLAY_FIELDS` in a game with no referee.
 */
export function playRulesOf(
  starting: StartingRuleset,
  fields: ReadonlyArray<keyof Ruleset> = PLAY_RULE_FIELDS,
): Partial<Ruleset> {
  return pickRules(starting.ruleset, fields);
}

/**
 * The ruleset change that gives a table the creation rules of a starting ruleset, and keeps its rules of play.
 *
 * @param starting - The starting ruleset.
 */
export function creationRulesOfPreset(starting: StartingRuleset): Partial<Ruleset> {
  return pickRules(starting.ruleset, CREATION_RULE_FIELDS);
}

/** Some fields of a ruleset. */
export function pickRules(ruleset: Ruleset, fields: ReadonlyArray<keyof Ruleset>): Partial<Ruleset> {
  const patch: Partial<Ruleset> = {};
  const copy = <K extends keyof Ruleset>(field: K) => {
    patch[field] = ruleset[field];
  };
  for (const field of fields) copy(field);
  return patch;
}

/** The creation rules a new character at the table gets now, from the table's settings. */
export function tableCreationRules(settings: TableSettings): CreationRules {
  return {
    ability_score_method: settings.ruleset.ability_score_method,
    hp_reroll_at_first_level: settings.ruleset.hp_reroll_at_first_level,
    max_hp_at_first_level: settings.ruleset.max_hp_at_first_level,
    ability_score_rerolls: settings.ability_score_rerolls,
    sub_par_restart: settings.sub_par_restart,
  };
}

/** The creation rules in the order the settings list them, with the settings' label for each. */
const CREATION_RULE_LABELS: Array<{ key: keyof CreationRules; label: string }> = [
  { key: 'sub_par_restart', label: 'Sub-par characters' },
  { key: 'hp_reroll_at_first_level', label: 'Hit die reroll' },
  { key: 'ability_score_method', label: '4d6 drop lowest' },
  { key: 'ability_score_rerolls', label: 'Ability score rerolls' },
  { key: 'max_hp_at_first_level', label: 'Maximum hit points' },
];

/** A creation rule's value as the roster names it. */
function creationRuleValue(key: keyof CreationRules, rules: CreationRules): string {
  if (key === 'ability_score_rerolls') {
    const rerolls = rules.ability_score_rerolls;
    return rerolls === null ? 'Unlimited' : rerolls === 0 ? 'None' : String(rerolls);
  }
  if (key === 'ability_score_method') return rules.ability_score_method === '4d6_drop_lowest' ? 'On' : 'Off';
  return rules[key] ? 'On' : 'Off';
}

/**
 * The creation rules a character was built under that differ from the table's, each as "{Rule}: {value}" with
 * the character's value. Only the fields the character recorded count, so a character from before a rule
 * existed doesn't differ on it.
 *
 * @param character - The character's recorded creation rules.
 * @param table - The table's creation rules now.
 */
export function creationRuleDifferences(character: CreationRules, table: CreationRules): string[] {
  return CREATION_RULE_LABELS.filter(({ key }) => key in character && character[key] !== table[key]).map(
    ({ key, label }) => `${label}: ${creationRuleValue(key, character)}`,
  );
}

type BooleanRule = {
  [K in keyof Ruleset]: Ruleset[K] extends boolean ? K : never;
}[keyof Ruleset];

/**
 * Where the SRD stands on a rule of play: `optional` for one of its optional rules, `retainers` for a rule about the
 * party members who aren't player characters, which the SRD partly leaves to the referee, and `house` for a rule that
 * isn't in the SRD.
 */
export type PlayRuleGroup = 'optional' | 'retainers' | 'house';

/** A rule of play that is on or off. */
export interface BooleanPlayRule {
  kind: 'boolean';
  group: PlayRuleGroup;
  key: BooleanRule;
  label: string;
  description: string;
}

type SelectRule =
  'encumbrance' | 'xp_award_timing' | 'combat_mode' | 'tactical_side_turns' | 'companion_control';

/** A rule of play that is a percentage, within the limits that bxapi's `Ruleset` gives it. */
export interface NumberPlayRule {
  kind: 'number';
  group: PlayRuleGroup;
  key: 'retainer_xp_pct';
  label: string;
  description: string;
  minimum: number;
  maximum: number;
}

/** A rule for play with named values, each value one that bxapi's `Ruleset` allows for the rule. */
export type SelectPlayRule = {
  [K in SelectRule]: {
    kind: 'select';
    group: PlayRuleGroup;
    key: K;
    label: string;
    /** What the choices are about, when the label and the choice's own description don't say it. */
    description?: string;
    options: { value: Ruleset[K]; label: string; description: string }[];
  };
}[SelectRule];

export type PlayRule = BooleanPlayRule | SelectPlayRule | NumberPlayRule;

/**
 * The ruleset change that gives a rule for play one of its named values, or `null` for a value the rule doesn't
 * list.
 *
 * @param rule - The rule.
 * @param value - The value the referee chose.
 */
export function selectRulePatch(rule: SelectPlayRule, value: string): Partial<Ruleset> | null {
  switch (rule.key) {
    case 'encumbrance': {
      const option = rule.options.find((o) => o.value === value);
      return option === undefined ? null : { encumbrance: option.value };
    }
    case 'xp_award_timing': {
      const option = rule.options.find((o) => o.value === value);
      return option === undefined ? null : { xp_award_timing: option.value };
    }
    case 'combat_mode': {
      const option = rule.options.find((o) => o.value === value);
      return option === undefined ? null : { combat_mode: option.value };
    }
    case 'tactical_side_turns': {
      const option = rule.options.find((o) => o.value === value);
      return option === undefined ? null : { tactical_side_turns: option.value };
    }
    case 'companion_control': {
      const option = rule.options.find((o) => o.value === value);
      return option === undefined ? null : { companion_control: option.value };
    }
  }
}

/**
 * The ruleset change that switches a rule for play on or off.
 *
 * @param rule - The rule.
 * @param checked - Whether it's on.
 */
export function booleanRulePatch(rule: BooleanPlayRule, checked: boolean): Partial<Ruleset> {
  const patch: Partial<Ruleset> = {};
  patch[rule.key] = checked;
  return patch;
}

/**
 * The options of a rule with named values: one for each value that bxapi's `Ruleset` schema allows, in the
 * schema's order. The text is keyed by value, so a value that bxapi adds fails the type check until it has text.
 */
function optionsOf<K extends SelectRule>(
  key: K,
  text: Record<Ruleset[K], { label: string; description: string }>,
): Array<{ value: Ruleset[K]; label: string; description: string }> {
  return rulesetValues(key).map((value) => ({ value, ...text[value] }));
}

/**
 * What a rule changes. A percentage also says the SRD's number, which comes from the `standard` starting ruleset, so
 * the text leaves it out until that loads.
 *
 * @param rule - The rule.
 * @param standard - The `standard` starting ruleset, or `undefined` before it loads.
 */
export function playRuleDescription(rule: PlayRule, standard: StartingRuleset | undefined): string {
  if (rule.kind !== 'number' || standard === undefined) return rule.description ?? '';
  return `${rule.description} The SRD's rule is ${standard.ruleset[rule.key]}%.`;
}

/** The rules that matter only in a battle on a grid. The summary lists them apart from the house rules. */
export const GRID_RULE_KEYS: ReadonlyArray<keyof Ruleset> = [
  'combat_mode',
  'tactical_side_turns',
  'back_stab_engaged_foe',
];

/** The hints that say why a rule doesn't apply. */
const NOT_ON_GRID = 'Applies only to battles on a grid.';
const NOT_WITH_INDIVIDUAL =
  "Doesn't apply with individual initiative, where each combatant takes a whole turn.";

/**
 * Why a rule for play doesn't apply to the table's ruleset, or `null` when it does. The referee still sees the
 * rule and keeps its stored value. bxapi decides what each rule does. This only says which rules the grid uses.
 *
 * @param key - The rule's key.
 * @param ruleset - The table's ruleset.
 */
export function playRuleHint(key: keyof Ruleset, ruleset: Ruleset): string | null {
  if (key === 'tactical_side_turns') {
    if (ruleset.combat_mode !== 'tactical') return NOT_ON_GRID;
    return ruleset.individual_initiative ? NOT_WITH_INDIVIDUAL : null;
  }
  if (key === 'back_stab_engaged_foe') return ruleset.combat_mode === 'tactical' ? null : NOT_ON_GRID;
  return null;
}

/**
 * Whether the row above a rule already shows the hint that {@link playRuleHint} gives it, so the settings show the
 * sentence once. The two rules that only a grid uses follow each other.
 *
 * @param key - The rule's key.
 * @param ruleset - The table's ruleset.
 */
export function hintIsAbove(key: keyof Ruleset, ruleset: Ruleset): boolean {
  return key === 'back_stab_engaged_foe' && playRuleHint(key, ruleset) !== null;
}

/**
 * Why "Resolve rounds automatically" doesn't apply, or `null` when it does. A battle on a grid has no round to
 * resolve at once, because each member takes a turn.
 *
 * @param ruleset - The table's ruleset.
 */
export function autoResolveHint(ruleset: Ruleset): string | null {
  return ruleset.combat_mode === 'tactical' ? 'Applies only to battles fought by range.' : null;
}

/**
 * The rules of play: the `Ruleset` fields that apply once a game starts, each with a sentence that says what it
 * changes. The SRD's optional rules come first, then the rules for retainers and companions, then the house rules, in
 * the order the settings list them. The
 * meanings come from osrlib's `Ruleset` model, and the values from the table's stored ruleset.
 */
export const RULES_FOR_PLAY: PlayRule[] = [
  {
    kind: 'select',
    group: 'optional',
    key: 'encumbrance',
    label: 'Encumbrance',
    options: [
      { value: 'none', label: 'None', description: 'Carried weight never slows a character down.' },
      {
        value: 'basic',
        label: 'Basic',
        description: 'Worn armour and heavy treasure slow a character down.',
      },
      {
        value: 'detailed',
        label: 'Detailed',
        description: "The total weight of a character's armour, gear, and treasure sets their movement rate.",
      },
    ],
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'variable_weapon_damage',
    label: 'Variable weapon damage',
    description: 'Weapons roll their listed damage dice instead of 1d6 for every weapon.',
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'individual_initiative',
    label: 'Individual initiative',
    description:
      'On a grid, combatants act in initiative order. By range, initiative decides which side acts first.',
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'thac0_arithmetic',
    label: 'THAC0 arithmetic',
    description:
      "The roll to hit is THAC0 minus the target's armour class, instead of the number in the attack matrix.",
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'weapon_reload',
    label: 'Weapon reload',
    description: 'Crossbows and other slow-loading weapons must spend a round reloading between shots.',
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'hd5_counts_as_magical',
    label: 'Monsters bypassing immunity',
    description:
      'Monsters with at least 5 hit dice or immunity to mundane weapons can harm other immune monsters.',
  },
  {
    kind: 'boolean',
    group: 'optional',
    key: 'magic_item_death_save',
    label: 'Magic item saves',
    description:
      'When a breath weapon or another destructive effect kills a character, each of their magic items makes a saving throw to survive.',
  },
  {
    kind: 'select',
    group: 'retainers',
    key: 'companion_control',
    label: 'Who controls companions',
    options: optionsOf('companion_control', {
      referee: {
        label: 'The referee',
        description: 'Players see only what the party can see of the companion.',
      },
      player: {
        label: 'A player',
        description:
          "The first living player character in marching order gives the orders, and their player sees the companion's whole sheet.",
      },
    }),
  },
  {
    kind: 'number',
    group: 'retainers',
    key: 'retainer_xp_pct',
    label: 'Retainer experience',
    description: 'The percentage of each experience award a retainer keeps.',
    ...(rulesetRange('retainer_xp_pct') ?? { minimum: 0, maximum: 100 }),
  },
  {
    kind: 'boolean',
    group: 'retainers',
    key: 'retainer_peril_checks',
    label: 'Loyalty in danger',
    description:
      'A retainer checks loyalty when their employer is killed or turned to stone, and when at least half the party is out of the fight. One who fails deserts.',
  },
  {
    kind: 'boolean',
    group: 'retainers',
    key: 'retainer_adventure_checks',
    label: 'Loyalty after an adventure',
    description: 'Each retainer checks loyalty when the party settles up. One who fails quits.',
  },
  {
    kind: 'select',
    group: 'house',
    key: 'combat_mode',
    label: 'Battles',
    options: optionsOf('combat_mode', {
      abstract: {
        label: 'By range',
        description: 'The party fights in ranks at distances measured in feet.',
      },
      tactical: {
        label: 'On a grid',
        description: 'Combatants move on squares. In the wilderness, a fight can start by range.',
      },
    }),
  },
  {
    kind: 'select',
    group: 'house',
    key: 'tactical_side_turns',
    label: 'Turns on the grid',
    description: "How the party's members share the party's turn under side initiative.",
    options: optionsOf('tactical_side_turns', {
      phases: {
        label: 'In phases',
        description:
          'The party moves, then shoots, then casts spells, then fights in melee. Within each phase, members act in any order.',
      },
      combatants: {
        label: 'One member at a time',
        description: 'Each member takes a whole turn before the next one starts, in the order you choose.',
      },
    }),
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'back_stab_engaged_foe',
    label: 'Back-stab in melee',
    description: 'A thief can back-stab a monster that someone else is fighting in melee, from behind it.',
  },
  {
    kind: 'select',
    group: 'house',
    key: 'xp_award_timing',
    label: 'Experience awards',
    options: [
      {
        value: 'on_return',
        label: 'On return to town',
        description: 'Characters receive experience when the party returns to town alive, as B/X states.',
      },
      {
        value: 'immediate',
        label: 'Right away',
        description: 'Characters receive experience as soon as they earn it.',
      },
    ],
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'deprivation_penalties',
    label: 'Hunger and thirst',
    description:
      'A character without food or water takes penalties to attacks, movement, and rest, and eventually loses hit points.',
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'aoe_friendly_fire',
    label: 'Friendly fire',
    description: 'An area spell cast at monsters in melee also hits the party members fighting them.',
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'formation_width_limit',
    label: 'Passage width',
    description: 'The width of a passage limits how many combatants can fight side by side.',
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'readying_takes_action',
    label: 'Readying takes an action',
    description: "Readying a carried weapon or shield takes the character's action for the round.",
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'failed_trap_removal_springs',
    label: 'Failed trap removal',
    description: 'A thief who fails to remove a treasure trap springs it.',
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'back_stab_needs_both_skills',
    label: 'Strict back-stab',
    description: 'A back-stab from hiding needs both hide in shadows and move silently to succeed.',
  },
  {
    kind: 'boolean',
    group: 'house',
    key: 'forced_doors_stay_unstuck',
    label: 'Doors stay unstuck',
    description: "A stuck door that is forced open, or opened by a spell or a monster, doesn't stick again.",
  },
];

/** The one mark a referee sees on a roster card, or `null` for a character rolled here under the table's rules. */
export interface RosterMark {
  label: 'Rules unknown' | 'Other table' | 'Other game' | 'Different rules';
  /** How the badge reads: a warning when the rules differ, info for another table, neutral for unknown rules. */
  tone: 'neutral' | 'info' | 'warning';
  /** The tooltip's lines. */
  lines: string[];
}

/**
 * The mark a referee sees on a roster card. A card has at most one: unknown rules first, then a character rolled
 * at another table, then rules that differ from the table's.
 *
 * @param entry - The roster entry.
 * @param table - The table's creation rules now.
 * @param inGame - Whether the table is a game with no referee, which has its own words.
 */
export function rosterMark(
  entry: Pick<RosterEntry, 'name' | 'creation_rules' | 'rolled_at_other_table'>,
  table: CreationRules,
  inGame = false,
): RosterMark | null {
  if (entry.creation_rules === null) {
    return {
      label: 'Rules unknown',
      tone: 'neutral',
      lines: [`No creation rules were recorded for ${entry.name}.`],
    };
  }
  const differences = creationRuleDifferences(entry.creation_rules, table);
  if (entry.rolled_at_other_table) {
    const label = inGame ? 'Other game' : 'Other table';
    const where = inGame ? 'in another game' : 'at another table';
    return differences.length === 0
      ? {
          label,
          tone: 'info',
          lines: [
            `${entry.name}'s ability scores were rolled ${where}, under the same creation rules as this one.`,
          ],
        }
      : {
          label,
          tone: 'warning',
          lines: [`${entry.name}'s ability scores were rolled ${where}, with:`, ...differences],
        };
  }
  if (differences.length === 0) return null;
  return {
    label: 'Different rules',
    tone: 'warning',
    lines: [`${entry.name} was created with:`, ...differences],
  };
}
