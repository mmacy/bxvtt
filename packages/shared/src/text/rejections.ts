/**
 * Plain-English wording for every rejection code that osrlib can return.
 *
 * A rejection is a refusal: bxapi returns `accepted: false` with a list of `{ code, params }`. Each template
 * here is written for the player who made the choice, and gives only the cause, in the game's terms.
 * `{name|format}` marks a param; see `template.ts` for the formats.
 *
 * The coverage test reads `data/codes.json`, which `tools/extract-codes.py` extracts from osrlib, and fails when
 * a code has no template here, or when a template uses a param that osrlib never passes with its code. A refusal
 * of a battle declaration also names the declaring member in `character`, which the extractor can't see, so
 * [`DECLARATION_CODES`][DECLARATION_CODES] lists the codes that can carry it.
 */

import type { components } from '../bxapi';
import type { Audience, TextContext } from './context';
import { emptyContext, encounterAudience, groupInPlay, groupsAudience } from './context';
import { capitalizeFirst, prettifyId } from './format';
import { removeDashes } from './humanize';
import {
  renderTemplate,
  templatePlaceholders,
  templateVariants,
  type ParamMap,
  type Template,
} from './template';

export type Rejection = components['schemas']['Rejection'];

/** A rejection as a feed entry stores it: its code, and the params that its wording uses. */
export interface RecordedRejection {
  code: string;
  params: Record<string, number | string | (number | string)[]>;
}

/**
 * The param that `describeRejection` adds, with the value `yes`, while the text context's mode is `tactical`. A
 * template variant with `is: { grid: 'yes' }` words a code for a battle on the grid.
 */
export const GRID_PARAM = 'grid';

/**
 * The param that `describeRejection` adds with the type of the command that was refused, when the caller passes it. A
 * template variant with `is: { for_command: 'seek_retainers' }` words a code for one command.
 */
export const COMMAND_PARAM = 'for_command';

/**
 * The param that `describeRejection` adds, with the value `yes`, when the refused command chose a hex of the party's map.
 * The square of a dungeon and the hex have the same codes.
 */
export const HEX_PARAM = 'for_hex';

/**
 * The param that `describeRejection` adds, with the value `yes`, when the text context says that the game has no
 * referee. A template variant with `is: { no_referee: 'yes' }` words a code for such a game.
 */
export const NO_REFEREE_PARAM = 'no_referee';

/** The refusal of an act that only calm creatures allow. `audience` names them, from the text context. */
const NOT_CALM: Template = [
  { is: { audience_one: 'yes' }, text: "{audience} isn't calm." },
  { text: "{audience} aren't calm." },
];

const progressRefused = {
  when: ['adventure'],
  text: 'The party would lose its progress in {adventure|raw}.',
};
const unexpected = { text: "That didn't work." };

export const REJECTION_TEMPLATES: Record<string, Template> = {
  // Battle declarations ----------------------------------------------------------------------------------------
  'battle.declaration.ammunition_not_attack': 'Only a shot uses ammunition.',
  'battle.declaration.ammunition_not_carried': "{character|member} isn't carrying {item|itemplural}.",
  'battle.declaration.area_around_caster': [
    { when: ['character'], text: '{character|member} can centre this spell only on themself.' },
    { text: 'This spell can be centred only on its caster.' },
  ],
  'battle.declaration.area_for_allies': 'That spell helps only allies.',
  'battle.declaration.back_stab_no_ability': "{character|member} can't back-stab.",
  'battle.declaration.back_stab_not_attack': "{character|member} isn't attacking.",
  'battle.declaration.back_stab_not_melee': "{character|member} can't back-stab with a missile weapon.",
  // `audience` names the groups the party faces, from the text context.
  'battle.declaration.back_stab_target_aware': [
    {
      is: { audience_one: 'yes' },
      text: '{audience} has noticed {character|member}.',
    },
    { text: '{audience} have noticed {character|member}.' },
  ],
  'battle.declaration.cannot_move': "{character|member} can't move this round.",
  'battle.declaration.cast_cannot_move': "{character|member} can't move and cast a spell in the same round.",
  'battle.declaration.hide_in_front_rank': [
    { is: { grid: 'yes' }, text: '{character|member} is next to an enemy.' },
    { text: '{character|member} will be in the front rank this round.' },
  ],
  'battle.declaration.hide_not_a_thief': '{character|member} has no thief skills.',
  'battle.declaration.invisible_target': [
    { when: ['target'], text: '{target|entity} is invisible.' },
    { text: 'That target is invisible.' },
  ],
  'battle.declaration.item_unusable': [
    {
      when: ['character'],
      text: "{character|member} can't use {item|item} that way in battle.",
    },
    {
      text: "{item|itemcap} can't be used that way in battle.",
    },
  ],
  'battle.declaration.item_needs_group': '{item|itemcap} needs an enemy group as its target.',
  'battle.declaration.member_deserting': '{character|member} is deserting.',
  'battle.declaration.member_afraid': [
    { when: ['character'], text: '{character|member} is afraid.' },
    { text: 'That member is afraid.' },
  ],
  'battle.declaration.member_out_of_reach': '{character|member} is too far from {target|entity}.',
  'battle.declaration.missing_move': 'Choose how {character|member} moves.',
  'battle.declaration.missing_spell': 'Choose a spell and a spell mode for {character|member}.',
  'battle.declaration.move_not_combinable': "{character|member} can't combine movement with that action.",
  'battle.declaration.no_ammunition': [
    { when: ['weapon'], text: '{character|member} has nothing to shoot from the {weapon|itemnoun}.' },
    { text: '{character|member} has nothing to shoot.' },
  ],
  'battle.declaration.no_mirror': "{character|member} isn't carrying a mirror.",
  'battle.declaration.no_target': [
    // An attack or a staff's strike names the group. A turning names the declaring member alone.
    { when: ['group'], text: 'No targets remain in {group|group}.' },
    {
      when: ['character'],
      text: 'There are no undead in this battle.',
    },
    { text: 'No enemies are left to target.' },
  ],
  'battle.declaration.not_ammunition': "{item|itemcap} isn't ammunition.",
  'battle.declaration.not_in_front_rank': "{character|member} isn't in the front rank.",
  'battle.declaration.replacement_unavailable':
    "{character|member} can't trade places with {replacement|member}. Choose a party member who can act and isn't falling back this round.",
  'battle.declaration.roster_mismatch': [
    {
      when: ['expected', 'declared'],
      text: 'Declare an action for {expected|members} this round. You declared for {declared|members}.',
    },
    { text: 'Declare an action for each party member who can act this round.' },
  ],
  'battle.declaration.target_count': [
    {
      when: ['character', 'expected'],
      text: '{character|possessive} action needs {expected|count:target}, but you chose {supplied|number}.',
    },
    { text: 'Choose one target for that action.' },
  ],
  'battle.declaration.unknown_action': [
    {
      when: ['character'],
      text: "{action|action} isn't a battle action {character|member} can take.",
    },
    { text: "{action|action} isn't a valid battle action." },
  ],
  'battle.declaration.unknown_group': '{character|possessive} target is no longer in the fight.',
  'battle.declaration.unknown_target': [
    // An attack, a shot, or a thrown flask can name one creature of the declared group, and no one else.
    {
      when: ['character'],
      is: { reason: 'count' },
      text: '{character|member} can single out only one creature.',
    },
    {
      when: ['character'],
      is: { reason: 'back_stab' },
      text: "{character|member} can't back-stab a fallen creature.",
    },
    // osrlib 2.18.0: a melee blow at a monster behind the front rank, and a staff's strike at a fallen creature.
    {
      when: ['character', 'target'],
      is: { reason: 'out_of_reach' },
      text: "{target|entity} isn't in the front rank.",
    },
    {
      when: ['character'],
      is: { reason: 'out_of_reach' },
      text: "That creature isn't in the front rank.",
    },
    {
      when: ['character'],
      is: { reason: 'fallen' },
      text: "{character|member} can't use the staff's strike on a fallen creature.",
    },
    {
      when: ['character'],
      is: { reason: 'not_in_group' },
      text: "That creature isn't with the group {character|member} is attacking.",
    },
    { text: "That creature can't be struck." },
  ],
  'battle.declaration.weapon_not_wielded': [
    { when: ['character'], text: "{character|member} isn't wielding {item|item}." },
    { text: "{item|itemcap} isn't wielded." },
  ],
  'battle.none_active': "The party isn't in a battle.",

  // Attacks ----------------------------------------------------------------------------------------------------
  'combat.attack.ammunition_spent': '{attacker|entity} has no {item|itemplural} left.',
  'combat.attack.attacker_blind': '{attacker|entity} is blind.',
  'combat.attack.attacker_incapacitated': "{attacker|entity} can't attack while {condition|condition}.",
  'combat.attack.no_launcher': '{attacker|entity} has no weapon that shoots {item|itemplural}.',
  // The distance is the one after the move that the member declared, so the text never says that the member is there.
  'combat.attack.out_of_range': [
    ...['attacker', 'character'].flatMap((member) => [
      {
        when: [member, 'target', 'distance_feet'],
        text: `{${member}|entity} would be {distance_feet|feet} from {target|entity}, beyond the weapon's range.`,
      },
      {
        when: [member, 'distance_feet'],
        text: `{${member}|entity} would be {distance_feet|feet} from the target, beyond the weapon's range.`,
      },
    ]),
    { when: ['target'], text: "{target|entity} would be beyond the weapon's range." },
    { text: "The target is beyond the weapon's range." },
  ],
  'combat.attack.out_of_reach': [
    ...['attacker', 'character'].flatMap((member) => [
      {
        when: [member, 'target', 'distance_feet'],
        text: `{${member}|entity} would be {distance_feet|feet} from {target|entity}, too far to attack in melee.`,
      },
      {
        when: [member, 'distance_feet'],
        text: `{${member}|entity} would be {distance_feet|feet} from the target, too far to attack in melee.`,
      },
    ]),
    {
      when: ['target', 'distance_feet'],
      text: '{target|entity} would be {distance_feet|feet} away, beyond reach.',
    },
    { when: ['distance_feet'], text: 'The target would be {distance_feet|feet} away, beyond reach.' },
    { when: ['target'], text: '{target|entity} would be out of reach.' },
    { text: 'The target is out of reach.' },
  ],
  'combat.attack.wrong_ammunition': "The {weapon|itemnoun} can't shoot that.",
  'combat.attack.reload': '{attacker|entity} fired last round and must reload this round.',
  'combat.breath.exhausted': '{monster|entity} has used its breath weapon as often as it can today.',
  'combat.breath.no_breath_weapon': '{monster|entity} has no breath weapon.',

  // Character creation -----------------------------------------------------------------------------------------
  // Each adjustment template reads as a refusal, with the params of a 422, and as the disabled reason of a trade
  // control, with the params of `adjustment_limits` and the values in `ADJUSTMENT_MERGED_PARAMS`.
  'creation.adjustment.above_cap': [
    { when: ['highest'], text: "{ability|ability} can't go above {highest|number} in a trade." },
    {
      when: ['amount'],
      text: 'Raising {ability|ability} by {amount|number} takes it above the highest score a trade allows.',
    },
    { text: 'Raising {ability|ability} takes it above the highest score a trade allows.' },
  ],
  'creation.adjustment.below_floor': [
    { when: ['lowest'], text: "{ability|ability} can't go below {lowest|number} in a trade." },
    {
      when: ['amount'],
      text: 'Lowering {ability|ability} by {amount|number} takes it below the lowest score a trade allows.',
    },
    { text: 'Lowering {ability|ability} takes it below the lowest score a trade allows.' },
  ],
  'creation.adjustment.class_restriction': [
    { when: ['class'], text: "{class|classcap} can't lower {ability|ability}." },
    { text: "Your class can't lower {ability|ability}." },
  ],
  'creation.adjustment.no_room_to_lower.none': 'None of your scores can go lower in a trade.',
  'creation.adjustment.no_room_to_lower.some': [
    { when: ['max_points'], text: 'Lowering your other scores buys only {max_points|count:point}.' },
    { text: "Lowering your other scores can't buy any more points." },
  ],
  'creation.adjustment.no_room_to_raise.none': [
    { when: ['prime'], text: '{prime|ability} is already as high as a trade can take it.' },
    { text: 'Your prime requisites are already as high as a trade can take them.' },
  ],
  'creation.adjustment.no_room_to_raise.some': [
    {
      when: ['prime', 'max_points'],
      text: '{prime|ability} can rise only {max_points|count:point} in a trade.',
    },
    {
      when: ['max_points'],
      text: 'Your prime requisites can rise only {max_points|count:point} between them in a trade.',
    },
    { when: ['prime'], text: "{prime|ability} can't rise any further in a trade." },
    { text: "Your prime requisites can't rise any further in a trade." },
  ],
  'creation.adjustment.not_lowerable': "{ability|ability} can't be lowered.",
  'creation.adjustment.points_mismatch':
    'You gained {points_available|count:point} from lowering scores, but spent {points_spent|number}.',
  'creation.adjustment.prime_requisite_lowered': '{ability|ability} is a prime requisite.',
  'creation.adjustment.raise_not_prime_requisite': "{ability|ability} isn't a prime requisite.",
  'creation.adjustment.reduction_not_even': 'Lower {ability|ability} by an even amount.',
  'creation.class.level_zero_class': 'Choose an adventuring class for {character|member}.',
  'creation.class.no_experience': '{character|member} has no experience points.',
  'creation.class.not_level_zero': '{character|member} already has a class.',
  'creation.class.race_mismatch': "{character|member} isn't {class_race|a}.",
  'creation.class.unknown': "That class isn't available.",
  'creation.class.requirements_not_met':
    '{class|classcap} require {ability|ability} {minimum|number} or higher, but this character has {score|number}.',
  'creation.languages.duplicate_choice': 'You chose {language|raw} more than once.',
  'creation.languages.duplicates_native': 'This character already speaks {language|raw}.',
  'creation.languages.not_available': "{language|raw} isn't available to this character.",
  'creation.languages.too_many':
    'This character can learn {allowed|count:extra language}, but you chose {chosen|number}.',

  // Encounters and chases --------------------------------------------------------------------------------------
  'encounter.approach.no_calm_group': "There's no calm group here.",
  'encounter.approach.nobody_able_to_act': 'No one in the party can act.',
  'encounter.engage.nobody_able_to_act': 'No one in the party can act.',
  'encounter.evade.already_evading': 'The party is already fleeing.',
  'encounter.evade.cannot_move': [
    // osrlib names the overloaded member from mmacy/osrlib-python#411 on. Before that, only the reason comes.
    {
      when: ['character'],
      is: { reason: 'overloaded' },
      text: '{character|member} is carrying too much to run.',
    },
    { when: ['character'], text: '{character|member} is held.' },
    { is: { reason: 'overloaded' }, text: 'A party member is carrying too much to run.' },
    { text: "The party can't run." },
  ],
  'encounter.evade.caught': 'The pursuers have caught up.',
  'encounter.evade.surprised': 'The party is surprised.',
  'encounter.evade.door_shut': 'The door to the {direction|direction} is shut.',
  'encounter.evade.nobody_able_to_act': 'No one in the party can act.',
  'encounter.evade.not_a_door_spell': "{spell|spellcap} can't hold a door shut.",
  'encounter.evade.nothing_to_drop': [
    { is: { drop: 'treasure' }, text: 'No coins to scatter.' },
    { is: { drop: 'food' }, text: 'No rations to drop.' },
    { text: 'The party has nothing to drop.' },
  ],
  'encounter.group.unknown': 'That group is gone.',
  'encounter.none_active': "The party isn't in an encounter.",
  // `audience` names the groups still chasing the party, from the text context.
  'encounter.parley.mid_pursuit': [
    { is: { audience_one: 'yes' }, text: '{audience} is chasing the party.' },
    { text: '{audience} are chasing the party.' },
  ],
  // The same two sentences as a parley's: `audience` names the groups still chasing the party.
  'encounter.part_ways.mid_pursuit': [
    { is: { audience_one: 'yes' }, text: '{audience} is chasing the party.' },
    { text: '{audience} are chasing the party.' },
  ],
  'encounter.part_ways.not_calm': NOT_CALM,
  'encounter.spawn.mid_pursuit': "You can't spawn monsters during a chase.",
  'encounter.turning.mid_pursuit': "You can't turn undead during a chase.",
  'encounter.wait.no_pursuit': 'No one is chasing the party.',

  // Exploration ------------------------------------------------------------------------------------------------
  'exploration.action.requires_light': "It's too dark for {character|member}.",
  'exploration.door.already_closed': 'The door is already closed.',
  'exploration.door.already_open': 'The door is already open.',
  'exploration.door.gate_refused': [
    { when: ['refusal'], text: '{refusal|raw}' },
    {
      when: ['direction'],
      text: "The door to the {direction|direction} won't open.",
    },
    { text: "The door won't open." },
  ],
  'exploration.door.locked': 'The door is locked.',
  'exploration.door.held': 'Magic holds the door shut.',
  'exploration.door.no_door': [
    {
      when: ['direction'],
      text: "There's no door to the {direction|direction}.",
    },
    { text: "There's no door on that side." },
  ],
  'exploration.door.no_spike': 'No one in the party has an iron spike.',
  'exploration.door.not_stuck': "The door isn't stuck.",
  'exploration.door.stuck': 'The door is stuck.',
  'exploration.door.wedged': 'The door is wedged with an iron spike.',
  // The author's refusal for a use with a price. Without one, the sentence names the price, which `describeRejection` adds
  // from the text context. A use the context doesn't list falls back to the last sentence.
  'exploration.feature.cannot_pay': [
    { when: ['refusal'], text: '{refusal|sentence}' },
    { when: ['price'], text: "The party doesn't have {price|raw}." },
    { text: "The party can't pay for that." },
  ],
  'exploration.feature.emptied': 'The party has already taken that treasure.',
  'exploration.feature.guarded': 'That treasure is guarded.',
  // Taking, inspecting, and disarming treasure all get this code, so it never says whether a trap exists.
  // The author's refusal for a feature's gate, with a final period when the author left it off. Without one, the
  // sentence names the act: `describeRejection` adds `act` from the text context, the use's label with a lower-case
  // first letter. A refusal for a feature the context doesn't list falls back to the command's phrase.
  'exploration.feature.gate_refused': [
    { when: ['refusal'], text: '{refusal|sentence}' },
    { when: ['act'], text: "The party can't {act|raw}." },
    { text: "The party can't use that." },
  ],
  'exploration.feature.nobody_able_to_act': 'No one in the party can act.',
  // The cause that a thing's button has while creatures that aren't calm are in the room.
  'exploration.feature.not_calm': [
    { is: { audience_one: 'yes' }, text: '{audience} is here.' },
    { text: '{audience} are here.' },
  ],
  'exploration.feature.not_usable': "There's nothing the party can do with that.",
  'exploration.feature.unknown': "The party can't do that here.",
  // A command that names a feature with several uses and no use.
  'exploration.feature.use_required': "That didn't work.",
  'exploration.feature.use_unknown': "That can't be done here any more.",
  'exploration.give.same_member': "{character|member} can't give items to themselves.",
  'exploration.item.nothing_named': "You haven't chosen any items or coins.",
  'exploration.item.not_carried': [
    { when: ['character'], text: "{character|member} doesn't have {item|carried}." },
    { text: "That character doesn't have {item|carried}." },
  ],
  'exploration.item.not_equipped': "{item|itemcap} isn't equipped right now.",
  'exploration.light.already_burning': '{character|member} has no unlit lantern.',
  'exploration.light.no_flame':
    '{character|member} has no tinder box, and no one in the party has an open flame to light from.',
  'exploration.light.not_a_source': "You can't light {item|item}.",
  'exploration.light.not_burning': '{character|member} has no torch or lantern burning.',
  'exploration.listen.already_tried': '{character|member} has already listened at that door.',
  'exploration.lock.locked_out':
    "{character|member} failed to pick that lock and can't try again until they gain a level.",
  'exploration.lock.no_tools': "{character|member} needs thieves' tools to pick a lock.",
  'exploration.lock.not_a_thief': "{character|member} isn't a thief.",
  'exploration.lock.not_locked': "That door isn't locked.",
  'exploration.lock.wizard_locked': 'That door is wizard locked.',
  'exploration.move.blocked': [
    {
      when: ['direction'],
      text: 'No way {direction|direction}.',
    },
    { text: 'No way on.' },
  ],
  'exploration.move.cannot_move': [
    // The refusal names nobody, so `describeRejection` adds `overloaded`, the living members that the text context
    // knows have a movement rate of 0, and `overloaded_many` when there are two or more.
    {
      when: ['overloaded', 'overloaded_many'],
      is: { reason: 'overloaded' },
      text: '{overloaded|members} are carrying too much to move.',
    },
    {
      when: ['overloaded'],
      is: { reason: 'overloaded' },
      text: '{overloaded|members} is carrying too much to move.',
    },
    { is: { reason: 'overloaded' }, text: 'A party member is carrying too much to move.' },
    { is: { reason: 'confused' }, text: 'Everyone in the party is confused.' },
    { is: { reason: 'no_living_member' }, text: 'No one in the party is alive.' },
    { when: ['character'], text: '{character|member} is held.' },
    { text: "The party can't move." },
  ],
  'exploration.party.bad_order':
    'Include every party member in the marching order exactly once, including fallen members.',
  'exploration.party.bad_columns': [
    { when: ['max_columns'], text: 'The party can march at most {max_columns|number} abreast.' },
    { text: "The party can't march that wide." },
  ],
  'exploration.search.already_tried': '{character|member} has already searched for that here.',
  'exploration.stairs.none': "There's no way to another level here.",
  'exploration.transition.gate_refused': [
    { when: ['refusal'], text: '{refusal|raw}' },
    { text: 'The way is barred.' },
  ],
  'exploration.trap.already_resolved': 'That trap has already sprung or been disarmed.',
  'exploration.trap.not_a_thief': "{character|member} isn't a thief.",
  'exploration.take.source_able': '{character|member} can still act, so they can hand their own items over.',
  'exploration.take.source_petrified': '{character|member} is turned to stone, and their gear with them.',
  'exploration.travel.not_at_entrance': "The party isn't at the dungeon entrance.",

  // A battle's wake declaration names the waker in `character` and the sleeper in `target`. The exploration command
  // names the sleeper in `character`.
  'exploration.wake.not_asleep': [
    { when: ['target'], text: "{target|member} isn't asleep." },
    { text: "{character|member} isn't asleep." },
  ],
  'exploration.wake.not_enchanted': [
    { when: ['target'], text: "Shaking won't wake {target|member}." },
    { text: "Shaking won't wake {character|member}." },
  ],
  'exploration.wake.target_petrified': [
    { when: ['target'], text: '{target|member} is turned to stone.' },
    { text: '{character|member} is turned to stone.' },
  ],
  'exploration.treasure.no_carrier': [
    { is: { no_referee: 'yes' }, text: 'No one in the party can pick up the treasure.' },
    { text: 'No one the players control can pick up the treasure.' },
  ],
  // Items ------------------------------------------------------------------------------------------------------
  'items.coins.nothing_named': "You haven't entered any coins.",
  'items.coins.insufficient': "{character|member} doesn't have enough {coin|coin}.",
  'items.coins.insufficient_value':
    '{character|possessive} coins are worth less than {value_cp|count:copper piece}.',
  'items.curse.stuck': 'Until the curse is lifted, no one can remove the {item|itemnoun}.',
  'items.device.inert': '{item|itemcap} has no charges left.',
  'items.equip.armour_forbidden': "{class|classcap} can't wear armour.",
  'items.equip.armour_not_allowed': "{class|classcap} can't wear {item|item}.",
  'items.equip.not_equippable': "You can't equip {item|item}.",
  'items.equip.not_usable': "That character's class can't equip {item|item}.",
  'items.equip.shield_forbidden': "{class|classcap} can't use shields.",
  'items.equip.two_handed_with_shield': [
    {
      when: ['item'],
      text: "{item|itemcap} is a two-handed weapon, so you can't wield it with a shield.",
    },
    { text: "You can't use a shield while wielding a two-handed weapon." },
  ],
  'items.equip.weapon_forbidden': "{class|classcap} can't use {item|item}.",
  'items.equip.weapon_not_allowed': "{class|classcap} can't wield {item|item}.",
  // The party pays for a search for retainers, a purchase in town, and the temple. A new character pays for their gear.
  'items.purchase.insufficient_funds': [
    ...['seek_retainers', 'purchase_equipment', 'purchase_healing'].map((command) => ({
      is: { for_command: command },
      text: "The party doesn't have {cost_gp|gp}.",
    })),
    { text: "You don't have {cost_gp|gp}." },
  ],
  'items.purchase.not_stocked': "Merchants in town don't sell {item|item}.",
  'items.ready.not_weapon_or_shield': "{item|itemcap} can't be readied in a fight.",
  'items.remove.not_carried': "{character|member} isn't carrying {item|item}.",
  'items.ring.hands_full': 'This character already wears a ring on each hand.',
  'items.scroll.no_such_spell': "That scroll doesn't contain {spell|spell}.",
  'items.scroll.reader_blind': '{character|member} is blind.',
  'items.scroll.spent': '{item|itemcap} has no spells left.',
  // The scroll's spell is one the game doesn't have, or one no class can cast, such as a spell for a custom class.
  'items.scroll.unknown_spell': [
    {
      when: ['character'],
      text: "No one can cast the spell on {item|item}, so {character|member} can't read it.",
    },
    { text: "No one can cast the spell on {item|item}, so it can't be read." },
  ],
  'items.scroll.wrong_caster': [
    {
      when: ['character'],
      text: "{character|member} can't read {item|item}.",
    },
    { text: "That character can't read {item|item}." },
  ],
  'items.use.battle_only': 'You can use {item|item} only during a battle.',
  'items.use.invisible_target': '{target|entity} is invisible.',
  'items.use.not_usable': [
    { when: ['character'], text: "{character|possessive} class can't use {item|item}." },
    { text: "That character's class can't use {item|item}." },
  ],
  'items.use.target_cannot_be_healed': "{target|entity} can't be healed by {item|item} right now.",
  'items.use.target_cannot_drink': "{target|member} can't act right now.",
  'items.use.target_healed_today': [
    {
      when: ['target'],
      text: '{item|itemcap} has already healed {target|entity} today.',
    },
    { text: '{item|itemcap} has already healed them today.' },
  ],
  'items.use.target_not_allowed': "{target|entity} isn't in the party.",
  'items.use.target_required': 'Choose a target for {item|item}.',
  'items.use.unknown_target': [
    {
      when: ['character'],
      text: "{character|possessive} target isn't here.",
    },
    { text: "That target isn't here." },
  ],

  // Magic ------------------------------------------------------------------------------------------------------
  'magic.book.already_chosen': '{character|member} already has starting spells in their spell book.',
  'magic.book.capacity_exceeded':
    'The spell book fits at most {capacity|count:spell} of level {spell_level|number}.',
  'magic.book.capacity_mismatch':
    'Choose {capacity|count:spell} of level {spell_level|number} for the spell book. You chose {chosen|number}.',
  'magic.book.duplicate': '{spell|spellcap} is already in the spell book.',
  'magic.book.not_arcane': "{class|classcap} don't keep spell books.",
  'magic.book.unknown_spell': "{spell|spellcap} isn't available in this adventure.",
  'magic.book.wrong_list': "{spell|spellcap} is a {list|spelllist} spell, which this class can't learn.",
  'magic.cast.anti_magic_shell': 'An anti-magic shell blocks {caster|member} from casting spells.',
  'magic.cast.caster_incapacitated': "{caster|member} can't cast while {condition|condition}.",
  'magic.cast.caster_restrained': "{caster|member} can't cast while {restraint|restraint}.",
  'magic.cast.not_memorized': [
    {
      when: ['character'],
      text: "{character|member} doesn't have {spell|spell} memorized{reversed|inreverse}.",
    },
    {
      text: "That caster doesn't have {spell|spell} memorized{reversed|inreverse}.",
    },
  ],
  'magic.cast.not_reversible': '{spell|spellcap} has no reversed form.',
  'magic.cast.out_of_range': [
    {
      when: ['character'],
      text: 'The target is {distance_feet|feet} from {character|member}, but {spell|spell} reaches only {range_feet|feet}.',
    },
    { text: 'The target is {distance_feet|feet} away, but {spell|spell} reaches only {range_feet|feet}.' },
  ],
  'magic.cast.invisible_target': '{target|entity} is invisible.',
  'magic.cast.silenced_area': '{caster|member} is standing in magical silence.',
  'magic.cast.target_count': [
    {
      when: ['character'],
      text: '{character|possessive} spell takes {expected|count:target} in this mode, but you chose {supplied|number}.',
    },
    { text: 'This spell mode takes {expected|count:target}, but you chose {supplied|number}.' },
  ],
  'magic.cast.target_must_be_creature': 'Choose a creature to target with {spell|spell}.',
  'magic.cast.target_must_be_door': '{spell|spellcap} can be cast only at a door.',
  'magic.cast.unknown_mode': [
    {
      when: ['spell', 'mode'],
      text: '{spell|spellcap} has no {mode|mode} mode.',
    },
    { text: "That spell doesn't support that mode." },
  ],
  'magic.cast.unknown_spell': "{spell|spellcap} isn't available in this adventure.",
  'magic.cast.unknown_target': [
    {
      when: ['character'],
      text: "{character|possessive} target has fallen or isn't here.",
    },
    {
      text: "That target has fallen or isn't here.",
    },
  ],
  'magic.memorize.divine_reverses_at_cast': "{spell|spellcap} is reversed only when it's cast.",
  'magic.memorize.needs_sleep': "{character|member} needs a night's rest before preparing spells.",
  'magic.memorize.not_a_caster': "{class|classcap} can't memorize spells.",
  'magic.memorize.not_in_book': "{spell|spellcap} isn't in this caster's spell book.",
  'magic.memorize.not_reversible': '{spell|spellcap} has no reversed form to memorize.',
  'magic.memorize.slots_exceeded':
    'This caster has {slots|count:slot} for level {spell_level|number} spells, but you chose {selected|number}.',
  'magic.memorize.unknown_spell': "{spell|spellcap} isn't available in this adventure.",
  'magic.memorize.wrong_list':
    "{spell|spellcap} is a {list|spelllist} spell, which this class can't memorize.",
  'magic.turning.caster_incapacitated': "{caster|member} can't turn undead while {condition|condition}.",
  'magic.turning.not_a_turner': "{class|classcap} can't turn undead.",

  // Party changes ----------------------------------------------------------------------------------------------
  'party.add.carries_instances': '{name|raw} is carrying {item|item} from another game.',
  'party.add.id_assigned': 'That character is already in another game.',
  'party.add.item_over_limit': '{name|raw} is carrying an item with too much text.',
  'party.add.under_effects':
    "{name|raw} is under an active spell or condition and can't join the party until it ends.",
  'party.condition.already_set': '{character|member} is already {condition|condition} by your ruling.',
  'party.condition.not_set': [
    {
      is: { reason: 'other_cause' },
      text: 'Something other than your ruling keeps {character|member} {condition|condition}.',
    },
    { text: "{character|member} isn't {condition|condition}." },
  ],
  'party.full': 'The party is full.',
  'party.heal.blocked': [
    {
      is: { reason: 'diseased' },
      text: '{character|member} is diseased, so magical healing has no effect.',
    },
    { text: "{character|member} is weakened, so healing can't restore their hit points." },
  ],
  // A battle's wake declaration names the waker in `character` and the sleeper, who is the dead member, in `target`.
  'party.member.dead': [
    { when: ['target'], text: '{target|member} is dead.' },
    { text: '{character|member} is dead.' },
  ],
  'party.member.petrified': '{character|member} is turned to stone.',
  'party.modifier.not_carried': "{character|member} isn't under that effect.",
  'party.remove.carries_quest_item':
    '{character|member} is carrying {item|item}, which is needed for a quest.',
  'party.remove.last_standing': '{character|member} is the last party member standing.',
  'party.remove.same_member': "{character|member} can't leave their belongings to themselves.",

  'party.fallen': 'No one who fell with the party is standing.',
  'party.carry_on.apart': 'Those characters are in different towns.',
  'party.carry_on.nobody_stands': 'No player character in your new party is standing.',
  'party.carry_on.not_fallen': "The party hasn't fallen.",
  'party.rejoin.employer_away': '{character|possessive} employer, {employer|member}, is still in town.',
  'party.rejoin.not_away': "{character|character} isn't waiting in town.",
  // The refusal has the town's ID, so `describeRejection` adds the name from the party's map as `town_name`.
  'party.rejoin.other_town': [
    { when: ['town_name'], text: '{character|member} is in {town_name|raw}.' },
    { text: '{character|member} is in another town.' },
  ],

  'party.control.controller_not_player_character': "{character|member} isn't a player character.",
  'party.control.deserting': '{character|member} is deserting.',
  'party.control.not_employer':
    '{character|member} takes orders only from their employer, {employer|member}.',
  'party.control.player_character': '{character|member} is a player character.',
  'party.control.referee_controls': 'The referee controls {character|member}.',
  'party.control.retainer': '{character|member} takes orders only from their employer, {employer|member}.',
  'party.control.unchanged': "That wouldn't change who controls {character|member}.",
  'party.join.already_joined': '{character_ref|castname} has already joined the party once.',
  'party.join.unknown_character': 'The adventure has no such character.',
  'party.kind.unchanged': '{character|member} is already a player character.',
  'party.leave_behind.employs_retainers': '{character|member} employs {retainers|members}.',
  // The member can be dead, so the sentence is about the others.
  'party.leave_behind.last_player_character': 'The party has no other player character standing.',
  // A player character who stands can be left in town, so standing alone isn't the cause.
  'party.leave_behind.still_standing': [
    { is: { kind: 'retainer' }, text: '{character|member} is a retainer and still stands.' },
    { text: '{character|member} is a companion and still stands.' },
  ],
  'party.leave.not_companion': [
    { is: { kind: 'retainer' }, text: '{character|member} is a retainer now, not a companion.' },
    { text: '{character|member} is a player character now, not a companion.' },
  ],
  'party.leave.not_in_party': "{character_ref|castname} isn't in the party.",
  'party.leave.unknown_character': 'The adventure has no such character.',
  'party.loyalty.already_deserting': '{character|member} is already deserting.',
  'party.loyalty.not_a_retainer': "{character|member} isn't a retainer.",
  'party.promote.deserting': '{character|member} is deserting.',
  'party.promote.employer_living': "{character|possessive} employer, {employer|member}, isn't dead.",
  'party.promote.not_retainer': "{character|member} isn't a retainer.",
  'party.remove.recipient_leaves':
    '{character|member} is leaving with {employer|member}, so choose someone else to take {employer|possessive} belongings.',
  'party.reputation.unchanged': '{character|member} already has that reputation.',
  'party.retainer.employer_not_player_character': "{character|member} isn't a player character.",
  'party.retainer.employs_retainers': '{character|member} has retainers of their own.',
  'party.retainer.no_employer': 'Choose an employer for {character|member}.',
  'party.retainer.own_employer': "{character|member} can't be their own employer.",
  'party.retainer.unchanged': 'Nothing would change for {character|member}.',
  // Campaigns, and the start and the end of an adventure -------------------------------------------------------
  'campaign.adventure.unknown': unexpected.text,
  'campaign.adventure.unplaced': "This adventure has no place on the party's map.",
  'campaign.game.earlier_runs': [progressRefused, unexpected],
  'campaign.game.in_campaign': [progressRefused, unexpected],
  'campaign.game.inconsistent': [progressRefused, unexpected],
  'campaign.over': "This party's adventures are over.",
  'campaign.party.can_carry_on': unexpected.text,
  'campaign.ruleset.field_fixed': unexpected.text,
  'campaign.run.limit': 'The party has reached its limit of {limit|count:visit}.',
  'campaign.run.mismatch': unexpected.text,
  'campaign.run.open': unexpected.text,
  'session.hand_off.key_fixed': unexpected.text,
  'session.hand_off.key_in_use': unexpected.text,
  'session.hand_off.reserved_id': [
    { when: ['adventure'], text: "The party can't go on from this older game of {adventure|raw}." },
    unexpected,
  ],
  'session.hand_off.still_playing': unexpected.text,
  'session.start.adventure_invalid': 'The adventure contains errors.',
  'session.start.adventure_state_invalid': "The game can't read this adventure's saved progress.",
  'session.start.expedition_open': "The expedition isn't over.",
  'session.start.key_in_use': unexpected.text,
  'session.start.party_fallen': 'The party has fallen.',
  'session.start.party_invalid':
    'The party or town records contain errors. Ask the server host to check the game service.',
  'session.start.placement_invalid': "The adventure's locations don't fit the map.",
  'session.start.setting_invalid': [progressRefused, { text: 'The wilderness map contains errors.' }],
  'session.start.wrong_adventure': "The saved progress doesn't match this adventure.",
  'session.start.wrong_party': "The saved progress doesn't match this party.",
  'session.start.wrong_setting': "The saved locations don't match this wilderness map.",
  // Travel -----------------------------------------------------------------------------------------------------
  'travel.day.rest_owed': 'The party needs rest before a forced march.',
  'travel.day.spent': "The party has reached today's limit for this march.",
  'travel.direction.off_map': 'The map ends there.',
  'travel.direction.water': 'Water bars the way.',
  'travel.map.none': 'This adventure has no wilderness map.',
  'travel.map.use_road': 'The route goes through the wilderness.',
  'travel.site.none_here': 'The party sees no such entrance here.',
  'travel.town.none_here': "There's no town here.",
  // Session ----------------------------------------------------------------------------------------------------
  'session.grant.no_floor': 'The party is in town and the gift has no recipient.',
  'session.area.encounter_open': "The party is facing {area|room}'s monsters now.",
  'session.area.no_encounter': '{area|room} has no monsters to clear.',
  // A flag's key reads exactly as the adventure writes it, so it never starts the sentence, where it would be capitalized.
  'session.command.flag_count_limit': "The flag {key|raw} can't count higher than {limit|number}.",
  'session.command.flag_not_a_count': "The flag {key|raw} holds a value that isn't a count.",
  'session.command.member_afraid': '{character|member} is afraid.',
  'session.command.member_confused': '{character|member} is confused.',
  'session.command.member_deserting': '{character|member} is deserting.',
  'session.command.member_incapacitated': [
    // A hand-over in battle names the giver as `character` and the recipient as `target`.
    {
      when: ['character', 'target'],
      text: "{target|member} can't act right now.",
    },
    { text: "{character|member} can't act right now." },
  ],
  'session.command.member_weakened': '{character|member} is too weak for that.',
  'session.command.no_door': [
    { when: ['x', 'y'], text: 'The cell at ({x|number}, {y|number}) has no door on that side.' },
    { text: 'That cell has no door on that side.' },
  ],
  'session.command.no_living_members': 'No living party members remain to do that.',
  'session.command.no_transition': [
    {
      when: ['x', 'y'],
      text: "There's no stair, trapdoor, chute, or passage at cell {x|number}, {y|number}.",
    },
    { text: "There's no stair, trapdoor, chute, or passage there." },
  ],
  'session.command.no_trap': 'That has no trap to change.',
  'session.command.not_hidden': [
    { when: ['feature'], text: "That treasure isn't hidden." },
    { text: "That way isn't hidden." },
  ],
  // The refusal names no place. `for_hex` says that the command chose a hex.
  'session.command.out_of_bounds': [
    { is: { for_hex: 'yes' }, text: "The party can't stand on that hex." },
    { text: 'That square is outside the level map.' },
  ],
  'session.command.quest_state': [
    { when: ['objective', 'state'], text: 'That objective is already {state|raw}.' },
    { is: { state: 'failed' }, text: 'That quest has already failed.' },
    { when: ['state'], text: 'That quest is {state|questStatus}.' },
    { text: "The quest isn't in the right state for that." },
  ],
  'session.command.referee_only': 'Only the referee can {command_type|command}.',
  'session.command.scroll_spells': [
    { is: { reason: 'not_a_scroll' }, text: "{item|itemcap} isn't a spell scroll." },
    { is: { reason: 'spell_count' }, text: 'Choose as many spells as {item|item} holds.' },
    { is: { reason: 'unknown_spell' }, text: "One of those spells isn't available in this adventure." },
    { is: { reason: 'spell_list' }, text: 'A scroll holds only magic-user spells or cleric spells.' },
    { text: 'The spells on a scroll must all be magic-user spells or all cleric spells.' },
  ],
  'session.command.unknown_area': 'That level has no such room.',
  'session.command.unknown_feature': 'That level has no such treasure.',
  'session.command.unknown_item': "That item isn't available in this adventure.",
  'session.command.unknown_location': [
    { when: ['dungeon'], text: "That dungeon or level doesn't exist." },
    { when: ['hex'], text: 'This adventure has no wilderness map.' },
    { text: 'This adventure has no such town.' },
  ],
  'session.command.unknown_member': [
    // A hand-over in battle names the giver as `character` and the recipient as `target`.
    {
      when: ['character', 'target'],
      text: "{character|member} can't hand items to someone outside the party.",
    },
    { text: "That character isn't in the party." },
  ],
  'session.command.unknown_monster': "That monster type isn't available in this adventure.",
  'session.command.unknown_objective': 'That quest has no such objective.',
  'session.command.unknown_quest': 'This adventure has no such quest.',
  // The ID is one that the game or a catalog already uses.
  'session.command.valuable_id': 'The ID {id|raw} is already taken.',
  'session.command.wrong_mode': "You can't {command|command} {mode|modephrase}.",

  // Tactical battles -------------------------------------------------------------------------------------------
  // A refusal names no square and no movement points, because the board shows both.
  'tactical.action.casting': '{character|member} is casting a spell this round.',
  'tactical.action.missile_adjacent': [
    {
      when: ['character'],
      text: '{target|entity} is too close for {character|member} to shoot or throw at.',
    },
    { text: '{target|entity} is too close to shoot or throw at.' },
  ],
  'tactical.action.no_target': 'Choose a target for {character|member}.',
  'tactical.action.not_adjacent': [
    {
      when: ['character'],
      text: "{character|member} isn't next to {target|entity}.",
    },
    { text: "{target|entity} isn't close enough to strike." },
  ],
  'tactical.action.out_of_sight': [
    { when: ['character'], text: '{character|possessive} view of {target|entity} is blocked.' },
    { text: 'The view of {target|entity} is blocked.' },
  ],
  'tactical.action.retreating': '{character|member} is retreating this round.',
  'tactical.action.slow_weapon_undeclared': [
    {
      when: ['character', 'item'],
      text: "{character|member} didn't declare {item|item} at the start of the round.",
    },
    {
      when: ['character'],
      text: "{character|member} didn't declare a slow weapon at the start of the round.",
    },
    { text: "{item|itemcap} wasn't declared at the start of the round." },
  ],
  'tactical.action.too_many_targets': '{character|member} can aim that at only one target.',
  'tactical.actor.cannot_act': "{character|member} can't act.",
  'tactical.actor.left_field': '{character|member} has left the battle.',
  'tactical.actor.monster': "{character|entity} isn't a party member.",
  'tactical.actor.not_on_field': "{character|member} isn't on the battlefield.",
  'tactical.actor.unknown': "That character isn't in this battle.",
  'tactical.actor.waiting': '{character|member} is waiting for room to join the battle.',
  'tactical.aim.blocked': "{character|member} can't aim into solid rock.",
  'tactical.aim.missing': 'Choose a square for {character|member} to aim at.',
  'tactical.aim.no_direction': 'Choose which way {character|member} points it.',
  'tactical.aim.off_field': "{character|member} can't aim off the battlefield.",
  'tactical.aim.out_of_range':
    'That square is {distance_feet|feet} from {character|member}. The item reaches {range_feet|feet}.',
  'tactical.aim.out_of_sight': "{character|member} can't see that square.",
  'tactical.cast.disrupted': '{character|possessive} spell was disrupted this round.',
  'tactical.cast.undeclared': [
    {
      when: ['character', 'spell'],
      text: "{character|member} didn't declare {spell|spell} at the start of the round.",
    },
    {
      when: ['character', 'item'],
      text: "{character|member} didn't declare {item|item} at the start of the round.",
    },
    { when: ['character'], text: "{character|member} didn't declare that spell at the start of the round." },
    { when: ['spell'], text: "{spell|spellcap} wasn't declared at the start of the round." },
    { text: "That wasn't declared at the start of the round." },
  ],
  'tactical.declaration.cannot_move': "{character|member} can't move this round.",
  'tactical.declaration.cast_with_weapon': 'Choose a spell or a weapon for {character|member}, not both.',
  'tactical.declaration.duplicate': 'You declared for {character|member} twice.',
  'tactical.declaration.not_a_scroll': "{item|itemcap} isn't a scroll.",
  'tactical.declaration.not_in_melee': "{character|member} isn't in melee.",
  'tactical.declaration.unknown_member': "{character|member} isn't on the battlefield.",
  'tactical.door.no_side': 'Choose which door {character|member} uses.',
  'tactical.door.supplied_field': 'This battlefield has no doors.',
  'tactical.field.abstract': 'This table fights by range.',
  'tactical.field.bad_anchor': [
    { is: { anchor: 'party' }, text: "The party's square is outside the field or blocked." },
    { is: { anchor: 'monsters' }, text: "The monsters' square is outside the field or blocked." },
    { text: 'That square is outside the field or blocked.' },
  ],
  'tactical.field.round_declared': 'A round on the grid has begun.',
  'tactical.field.same_anchors': "The party and the monsters can't start on the same square.",
  'tactical.move.cannot_move': "{character|member} can't move.",
  'tactical.move.casting': '{character|member} is casting a spell this round.',
  'tactical.move.illegal_step': [
    { is: { problem: 'not_a_step' }, text: 'That path skips a square.' },
    { is: { problem: 'out_of_bounds' }, text: 'That path leaves the battlefield.' },
    { is: { problem: 'blocked' }, text: 'That path goes through solid rock.' },
    { is: { problem: 'wall' }, text: 'That path goes through a wall.' },
    { is: { problem: 'cut_corner' }, text: 'That path cuts a corner.' },
    { is: { problem: 'occupied' }, text: 'An enemy blocks that path.' },
    {
      is: { problem: 'stopped' },
      text: '{character|member} would stop next to an enemy before the end of that path.',
    },
    { is: { problem: 'cannot_stop' }, text: "That path ends on an ally's square." },
    { text: "{character|member} can't move along that path." },
  ],
  'tactical.move.in_melee': '{character|member} is in melee with {enemy|entity}.',
  'tactical.move.nearer_enemy': '{character|member} is moving away from {enemy|entity} this round.',
  'tactical.move.no_clear_path': 'That move would leave {character|member} still next to {enemy|entity}.',
  'tactical.move.no_exit': "{character|member} can't leave the battle from that square.",
  'tactical.move.no_steps': 'Choose a square for {character|member} to move to.',
  'tactical.move.over_budget': [
    { is: { left: '0' }, text: '{character|member} has no movement left this round.' },
    { text: "{character|member} can't move that far this round." },
  ],
  'tactical.move.wrong_start': "That path doesn't start on {character|possessive} square.",
  'tactical.phase.passed': [
    {
      is: { phase: 'missiles' },
      text: "The party's turn has reached missile fire.",
    },
    {
      is: { phase: 'spells' },
      text: "The party's turn has reached spell casting.",
    },
    {
      is: { phase: 'melee' },
      text: "The party's turn has reached melee.",
    },
    { text: "The party's turn has moved past that." },
  ],
  'tactical.round.already_open': "The round isn't over.",
  'tactical.round.not_open': "The round hasn't started.",
  'tactical.target.unknown': [
    { when: ['character'], text: "{character|member} can't see that target on the battlefield." },
    { text: "That target isn't on the battlefield." },
  ],
  'tactical.turn.already_acting': '{character|member} has spent movement this turn.',
  'tactical.turn.already_delayed': '{character|member} has already delayed this round.',
  'tactical.turn.delay_needs_actor': 'Choose who delays.',
  'tactical.turn.delay_side_initiative': 'With side initiative, nobody can delay.',
  'tactical.turn.finished': '{character|member} has finished their turn this round.',
  'tactical.turn.nobody_acting': 'No party member can act right now.',
  'tactical.turn.not_yours': "It isn't {character|possessive} turn.",

  // Town -------------------------------------------------------------------------------------------------------
  'town.expedition.none_open': 'No expedition is under way.',
  'town.expedition.open': "The expedition isn't over.",
  // `coin` and `exact_amount` come with the code only when the coins to hand over are of one denomination.
  'town.exchange.inexact': [
    {
      when: ['exact_amount', 'coin', 'into'],
      is: { exact_amount: '0' },
      text: "{character|member} can't exchange those {coin|coin} into {into|coin} exactly.",
    },
    {
      when: ['exact_amount', 'coin', 'into', 'character'],
      text: "{character|member} can't exchange that into {into|coin} exactly. {character|member} can exchange {exact_amount|number} {coin|coin}.",
    },
    {
      when: ['remainder_cp', 'into'],
      text: "Those coins don't exchange into {into|coin} exactly. {remainder_cp|number} cp would be left over.",
    },
    { text: "Those coins don't exchange into that coin exactly." },
  ],
  'town.healing.caster_level_out_of_range':
    "A level {caster_level|number} cleric can't cast {item|service}. Choose a level from {minimum|number} to {maximum|number}.",
  'town.healing.mode_not_offered': "The temple doesn't offer that use of {item|service}.",
  // The `reason` param says why the service would do nothing. Each reason has its own wording.
  'town.healing.no_effect': [
    { is: { reason: 'dead' }, text: '{character|member} is dead.' },
    { is: { reason: 'weakened' }, text: "{character|member} is weakened, so magic can't heal them." },
    { is: { reason: 'diseased' }, text: "{character|member} is diseased, so magic can't heal them." },
    { is: { reason: 'full_hit_points' }, text: '{character|member} already has all their hit points.' },
    { is: { reason: 'not_diseased' }, text: "{character|member} isn't diseased." },
    {
      is: { reason: 'not_poisoned' },
      text: "{character|member} isn't poisoned and didn't die of poison recently.",
    },
    { is: { reason: 'not_cursed' }, text: '{character|member} has no curse that {item|service} can lift.' },
    { is: { reason: 'not_paralysed' }, text: "{character|member} isn't paralysed." },
    { is: { reason: 'not_dead' }, text: "{character|member} isn't dead." },
    {
      is: { reason: 'no_death_record' },
      text: 'No one knows how long {character|member} has been dead.',
    },
    {
      is: { reason: 'caster_level_too_low' },
      text: '{character|member} has been dead too long for a cleric of that level to raise.',
    },
    {
      is: { reason: 'dead_too_long' },
      text: '{character|member} has been dead too long for any temple cleric to raise.',
    },
    { text: "{character|member} doesn't need {item|service} right now." },
  ],
  'town.hiring.applicant_level_too_high':
    "{applicant|applicant} is level {applicant_level|number} and won't work for {character|member}, who is level {level|number}.",
  'town.hiring.employer_not_player_character': "{character|member} isn't a player character.",
  'town.hiring.ill_will_unchanged': 'Nothing would change in town.',
  'town.hiring.offer_already_refused': '{applicant|applicant} already turned {character|member} down.',
  'town.hiring.retainer_limit_reached':
    '{character|possessive} Charisma allows {limit|count:retainer} at most.',
  'town.hiring.unknown_applicant': '{applicant|applicant} is no longer for hire.',
  'town.retainers.bonus_unaffordable': 'That comes to {cost_cp|cp}. The party has {funds_cp|cp}.',
  'town.retainers.duplicate_bonus': '{character|member} already has a bonus.',
  'town.retainers.not_retainer': "{character|member} isn't a retainer.",
  'town.retainers.nothing_to_settle': "The party doesn't owe its retainers anything.",
  'town.retainers.retainer_dead': '{character|member} is dead.',
  'town.retainers.retainer_deserting': '{character|member} is deserting.',
  'town.retainers.retainer_petrified': '{character|member} is turned to stone.',
  'town.retainers.unsettled': "The party hasn't settled up with {retainers|members}.",
  'town.recruit.none_held': 'No recruit is waiting.',
  'town.recruit.party_full': [
    { is: { limit: '1' }, text: 'This adventure allows only one living player character.' },
    { text: 'This adventure allows at most {limit} living player characters.' },
  ],
  'town.sell.no_fixed_value': 'Merchants in town buy only gems and jewellery.',
  'town.sell.still_needed': 'The party still needs {item|item}.',
  'town.service.not_offered': [
    { is: { kind: 'outfitter' }, text: 'No one in town sells equipment.' },
    { is: { kind: 'treasure_buyer' }, text: 'No one in town buys treasure.' },
    { is: { kind: 'money_changer' }, text: 'No one in town exchanges coins.' },
    { is: { kind: 'temple' }, text: 'The town has no temple.' },
    { is: { kind: 'hiring_hall' }, text: 'The town has no one for hire.' },
    { text: "The town doesn't offer that." },
  ],
};

/**
 * The codes that can refuse a battle declaration with the declaring member in their `character` param, which
 * osrlib adds to every refusal of a declaration, including the kernel's checks that a declaration passes
 * through. `data/codes.json` lists the params that osrlib's code passes directly, so the coverage test also
 * allows `character` for these codes. A code that a declaration can return but that's missing here still reads
 * well, just without the member's name.
 *
 * Two codes also name the recipient of a hand-over in `target`: `session.command.unknown_member` and
 * `session.command.member_incapacitated`.
 */
export const DECLARATION_CODES: ReadonlySet<string> = new Set([
  'battle.declaration.area_around_caster',
  'battle.declaration.invisible_target',
  'battle.declaration.item_unusable',
  'battle.declaration.target_count',
  'battle.declaration.unknown_action',
  'battle.declaration.weapon_not_wielded',
  'combat.attack.out_of_range',
  'combat.attack.out_of_reach',
  'exploration.item.not_carried',
  'items.scroll.unknown_spell',
  'items.scroll.wrong_caster',
  'items.use.not_usable',
  'items.use.target_not_allowed',
  'items.use.unknown_target',
  'magic.cast.not_memorized',
  'magic.cast.out_of_range',
  'magic.cast.target_count',
  'magic.cast.unknown_target',
  'session.command.member_incapacitated',
  'session.command.unknown_member',
]);

/**
 * The params that osrlib passes with a code on some refusals only, beyond those `data/codes.json` lists, which
 * records one set of params for each code. `town.exchange.inexact` adds `coin` and `exact_amount` when the coins
 * to hand over are of one denomination.
 */
export const OPTIONAL_PARAMS: Readonly<Record<string, readonly string[]>> = {
  'town.exchange.inexact': ['coin', 'exact_amount'],
  // Only the server supplies the title of the game that the party leaves.
  'campaign.game.earlier_runs': ['adventure'],
  'campaign.game.in_campaign': ['adventure'],
  'campaign.game.inconsistent': ['adventure'],
  'session.hand_off.reserved_id': ['adventure'],
  'session.start.setting_invalid': ['adventure'],
  // Text-layer params that `describeRejection` adds from the text context.
  'exploration.move.cannot_move': ['overloaded', 'overloaded_many'],
  'exploration.feature.gate_refused': ['act'],
  'battle.declaration.back_stab_target_aware': ['audience', 'audience_one'],
  'encounter.parley.mid_pursuit': ['audience', 'audience_one'],
  'encounter.part_ways.mid_pursuit': ['audience', 'audience_one'],
  'encounter.part_ways.not_calm': ['audience', 'audience_one'],
  'exploration.feature.not_calm': ['audience', 'audience_one'],
  'exploration.feature.cannot_pay': ['price'],
  'party.rejoin.other_town': ['town_name'],
  // The attack that was refused names its target, and the refusal often doesn't.
  'combat.attack.out_of_range': ['target'],
  // A battle's wake declaration names the sleeper in `target`, and the waker in `character` (bxapi 0.11.0).
  'exploration.wake.not_asleep': ['target'],
  'exploration.wake.not_enchanted': ['target'],
  'exploration.wake.target_petrified': ['target'],
  'party.member.dead': ['target'],
  // osrlib passes `character` with these three through a params dict that `codes.json` doesn't record.
  'tactical.action.slow_weapon_undeclared': ['character'],
  'tactical.action.too_many_targets': ['character'],
  'tactical.cast.undeclared': ['character'],
  'tactical.declaration.not_a_scroll': ['character'],
  'party.loyalty.not_a_retainer': ['character'],
};

/** The params that a declaration adds to a code, beyond those `data/codes.json` lists. */
export function declarationParams(code: string): readonly string[] {
  if (code === 'session.command.member_incapacitated' || code === 'session.command.unknown_member')
    return ['character', 'target'];
  return DECLARATION_CODES.has(code) ? ['character'] : [];
}

/**
 * The codes whose template key has a suffix, with the suffixes. `adjustment_limits` reports these two codes to
 * explain where a trade stops, and their wording depends on whether the trade can buy any points: the key ends in
 * `.none` when `max_points` is 0 and in `.some` otherwise.
 */
export const REJECTION_KEY_SUFFIXES: Readonly<Record<string, readonly string[]>> = {
  'creation.adjustment.no_room_to_lower': ['none', 'some'],
  'creation.adjustment.no_room_to_raise': ['none', 'some'],
};

/**
 * The key in [`REJECTION_TEMPLATES`][REJECTION_TEMPLATES] for a rejection: its code, plus a suffix for a code in
 * [`REJECTION_KEY_SUFFIXES`][REJECTION_KEY_SUFFIXES].
 *
 * @param rejection A rejection, with `code` and `params`.
 */
export function rejectionTemplateKey(rejection: { code: string; params?: ParamMap | undefined }): string {
  if (!Object.hasOwn(REJECTION_KEY_SUFFIXES, rejection.code)) return rejection.code;
  const points = Number(rejection.params?.max_points);
  return `${rejection.code}.${points === 0 ? 'none' : 'some'}`;
}

/**
 * The params that the wizard adds to a reason from `adjustment_limits`, beyond those osrlib passes with the code.
 * `lowest` and `highest` come from the same ability's entry, `class` is the class the player chose, and `prime` is
 * the class's prime requisite when it has only one. A refusal from a 422 has none of them, so each template's
 * fallback reads without them.
 */
export const ADJUSTMENT_MERGED_PARAMS: Readonly<Record<string, readonly string[]>> = {
  'creation.adjustment.above_cap': ['highest'],
  'creation.adjustment.below_floor': ['lowest'],
  'creation.adjustment.class_restriction': ['class'],
  'creation.adjustment.no_room_to_raise': ['prime'],
};

/** Build a sentence from the words of a code that has no template: `items.equip.too_heavy` gives `Equip too heavy`. */
export function fallbackRejectionText(code: string): string {
  const words = code.split('.').slice(1).map(prettifyId);
  const reason = words.length > 0 ? words.join(' ') : prettifyId(code);
  return `You can't do that: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`;
}

/**
 * The codes whose text names the groups the party faces, with who they are: the whole company, or for a talk
 * refused during a chase, the groups still chasing the party.
 */
const AUDIENCE_CODES: Readonly<Record<string, (ctx: TextContext) => Audience>> = {
  'battle.declaration.back_stab_target_aware': encounterAudience,
  'encounter.parley.mid_pursuit': pursuingAudience,
  'encounter.part_ways.mid_pursuit': pursuingAudience,
  'encounter.part_ways.not_calm': encounterAudience,
  'exploration.feature.not_calm': encounterAudience,
};

/** The groups still chasing the party. */
function pursuingAudience(ctx: TextContext): Audience {
  return groupsAudience(
    Object.entries(ctx.groups)
      .filter(([, group]) => group.pursuing === true && groupInPlay(group))
      .map(([groupId]) => groupId),
    ctx,
  );
}

/**
 * The rejection's params, with the ones that only the text context knows. A move refused for the load names nobody,
 * so the text names the living members whose movement rate in the player view is 0.
 */
function withContextParams(
  rejection: { code: string; params?: ParamMap | undefined },
  ctx: TextContext,
  { command, hex }: DescribeRejectionOptions,
): ParamMap {
  // A battle on the grid has its own wording for a few codes whose usual sentence describes the range track.
  const params: ParamMap = {
    ...rejection.params,
    ...(ctx.mode === 'tactical' ? { [GRID_PARAM]: 'yes' } : {}),
    ...(ctx.noReferee === true ? { [NO_REFEREE_PARAM]: 'yes' } : {}),
    ...(command === undefined ? {} : { [COMMAND_PARAM]: command }),
    ...(hex === true ? { [HEX_PARAM]: 'yes' } : {}),
  };
  const audience = AUDIENCE_CODES[rejection.code]?.(ctx);
  if (audience !== undefined) {
    return {
      ...params,
      audience: capitalizeFirst(audience.text),
      ...(audience.plural ? {} : { audience_one: 'yes' }),
    };
  }
  if (rejection.code === 'party.rejoin.other_town') {
    const town = typeof params.town === 'string' ? ctx.townNames?.[params.town] : undefined;
    return town === undefined ? params : { ...params, town_name: town };
  }
  if (rejection.code === 'exploration.feature.gate_refused') {
    const act = [params.use, params.feature]
      .map((id) => (typeof id === 'string' ? ctx.featureActs?.[id] : undefined))
      .find((known) => known !== undefined);
    return act === undefined ? params : { ...params, act };
  }
  if (rejection.code === 'exploration.feature.cannot_pay') {
    const { feature, use } = params;
    const prices = typeof feature === 'string' ? ctx.featurePrices?.[feature] : undefined;
    // A command that names no use is for the only one, or bxapi refuses it with another code.
    const price =
      typeof use === 'string' ? prices?.[use] : prices === undefined ? undefined : Object.values(prices)[0];
    return price === undefined ? params : { ...params, price };
  }
  if (rejection.code !== 'exploration.move.cannot_move' || params.reason !== 'overloaded') return params;
  const ids = (ctx.overloaded ?? []).filter((id) => ctx.members[id] !== undefined);
  if (ids.length === 0) return params;
  return { ...params, overloaded: ids, ...(ids.length > 1 ? { overloaded_many: 'yes' } : {}) };
}

/** What a refusal was for, when its words depend on it. */
export interface DescribeRejectionOptions {
  /**
   * The type of the command that was refused, such as `seek_retainers`. bxapi refuses a search for retainers and a
   * purchase with the same code when the money runs short, and the party's purses pay for a search together.
   */
  command?: string | undefined;
  /** Whether the command chose a hex of the map. bxapi refuses a hex and a square of a dungeon with the same code. */
  hex?: boolean | undefined;
}

/**
 * Describe a rejection in one or two sentences for the player who made the choice. A code that this module
 * doesn't know gets a sentence built from the code's words, and in a game with no referee, "That didn't work."
 *
 * @param rejection A rejection from a command outcome, with `code` and `params`.
 * @param ctx Names for the IDs in the params. Defaults to an empty context.
 * @param options What the refusal was for.
 */
export function describeRejection(
  rejection: { code: string; params?: ParamMap | undefined },
  ctx: TextContext = emptyContext(),
  options: DescribeRejectionOptions = {},
): string {
  const key = rejectionTemplateKey(rejection);
  const template = Object.hasOwn(REJECTION_TEMPLATES, key) ? REJECTION_TEMPLATES[key] : undefined;
  if (template === undefined)
    return ctx.noReferee === true ? "That didn't work." : fallbackRejectionText(rejection.code);
  return removeDashes(renderTemplate(template, withContextParams(rejection, ctx, options), ctx));
}

/** What starts a sentence that tells the reader what to do. */
const INSTRUCTION =
  /(^|[.!?] )(Add|Choose|Clear|Declare|End|Have|Include|Light|Lower|Memorize|Remove|Settle|Take|Unequip|Wait|Wield)\b/;

/** Whether a sentence is only for the person who made the choice: it says *you*, or it tells the reader what to do. */
function isForTheSender(text: string): boolean {
  return /\byou/i.test(text) || INSTRUCTION.test(text);
}

/** The refusals that the story never has, by the key of the template. */
const NOT_IN_STORY: ReadonlySet<string> = new Set([
  // The map shows the wall or the door that a step meets, so the step isn't news to anyone.
  'exploration.move.blocked',
  'exploration.party.bad_order',
  'session.command.wrong_mode',
  'tactical.turn.delay_needs_actor',
]);

/**
 * The sentences that the story of a game with no referee has for a refusal of the party's decision, which everyone in the
 * game reads. Each one is in the third person, never says *you*, and never tells the reader what to do.
 *
 * @param key The key of the refusal's template, from {@link rejectionTemplateKey}.
 * @returns The template, or `null` for a refusal that the story never has. A variant that is only for the person who made
 *   the choice has an empty `text`.
 */
export function storyTemplate(key: string): Template | null {
  if (NOT_IN_STORY.has(key)) return null;
  const template = Object.hasOwn(REJECTION_TEMPLATES, key) ? REJECTION_TEMPLATES[key] : undefined;
  if (template === undefined) return null;
  return templateVariants(template).map((variant) =>
    isForTheSender(variant.text) ? { ...variant, text: '' } : variant,
  );
}

/** Words a refusal for the story, or returns an empty string for one that the story doesn't have. */
function storySentence({ code, params }: RecordedRejection, ctx: TextContext): string {
  // An author's refusal reads as the author wrote it.
  if (code.endsWith('.gate_refused') && typeof params.refusal === 'string' && params.refusal.trim() !== '')
    return params.refusal;
  const template = storyTemplate(rejectionTemplateKey({ code, params }));
  return template === null ? '' : capitalizeFirst(removeDashes(renderTemplate(template, params, ctx)));
}

/**
 * The rejections of an outcome that the story has a sentence for, as a feed entry stores them, so that
 * {@link describeRecordedRejections} words them later as they read now. Each keeps its code and only the params that its
 * wording uses, with the ones that the text context knows now, such as who carries too much to move. A refusal that only
 * the person who made the choice can use isn't in the list, and the list is empty when none has a sentence.
 *
 * @param rejections The rejections from a command outcome.
 * @param ctx The names and the state of the game when the command was refused.
 * @param options What the refusal was for.
 */
export function recordRejections(
  rejections: ReadonlyArray<{ code: string; params?: ParamMap | undefined }>,
  ctx: TextContext,
  options: DescribeRejectionOptions = {},
): RecordedRejection[] {
  return rejections.flatMap((rejection) => {
    const template = storyTemplate(rejectionTemplateKey(rejection));
    if (template === null) return [];
    const used = new Set(
      templateVariants(template).flatMap(({ when = [], is = {}, text }) => [
        ...when,
        ...Object.keys(is),
        ...templatePlaceholders(text).map(({ name }) => name),
      ]),
    );
    const params: RecordedRejection['params'] = {};
    for (const [name, value] of Object.entries(withContextParams(rejection, ctx, options)))
      if (used.has(name) && value != null) params[name] = typeof value === 'object' ? [...value] : value;
    const recorded = { code: rejection.code, params };
    return storySentence(recorded, ctx) === '' ? [] : [recorded];
  });
}

/**
 * Describe rejections that a feed entry recorded with {@link recordRejections}, in one paragraph, in the story's words.
 *
 * @param rejections The recorded rejections.
 * @param ctx Names for the IDs in the params, with the entry's own names. Nothing else in it changes the words.
 */
export function describeRecordedRejections(
  rejections: readonly RecordedRejection[],
  ctx: TextContext,
): string {
  const lines = rejections.map((each) => storySentence(each, ctx)).filter((line) => line !== '');
  return [...new Set(lines)].join(' ');
}

/** Describe every rejection of an outcome, dropping repeats and joining them into a list of sentences. */
export function describeRejections(
  rejections: ReadonlyArray<{ code: string; params?: ParamMap | undefined }>,
  ctx: TextContext = emptyContext(),
  options: DescribeRejectionOptions = {},
): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const rejection of rejections) {
    const line = describeRejection(rejection, ctx, options);
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  return lines;
}

/** Join the descriptions of several rejections into one paragraph. */
export function describeRejectionsText(
  rejections: ReadonlyArray<{ code: string; params?: ParamMap | undefined }>,
  ctx: TextContext = emptyContext(),
  options: DescribeRejectionOptions = {},
): string {
  return describeRejections(rejections, ctx, options).map(capitalizeFirst).join(' ');
}
