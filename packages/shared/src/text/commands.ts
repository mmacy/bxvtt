/**
 * Labels, button text, and descriptions for every bxapi command, plus a label and help text for each command
 * field, so that a form generated from a command's JSON schema reads well.
 *
 * Use `commandInfo(type)` for the command itself and `commandFieldText(type, field)` for one of its fields.
 * `commandFieldOptionLabel` names the allowed values of an enumerated field, such as the lengths of a rest.
 */

import {
  battleActionLabel,
  battleMoveLabel,
  conditionLabel,
  directionLabel,
  encounterOutcomeLabel,
  healingServiceLabel,
  restKindLabel,
  searchKindLabel,
  SESSION_MODE_ORDER,
  sessionModeWhen,
  stanceLabel,
  timeUnitLabel,
} from './labels';
import { capitalizeFirst, joinList, prettifyId } from './format';

export interface CommandInfo {
  /** A name for menus and headings: `Open a door`. */
  label: string;
  /** Short imperative text for a button: `Open`. */
  button: string;
  /** One sentence that says what the command does. */
  description: string;
  /** The command as an infinitive phrase for sentences: `open a door`. */
  phrase: string;
  /** Who may send it: any caller (`play`) or only a referee. */
  kind: 'play' | 'referee';
}

function play(label: string, button: string, phrase: string, description: string): CommandInfo {
  return { label, button, phrase, description, kind: 'play' };
}

function referee(label: string, button: string, phrase: string, description: string): CommandInfo {
  return { label, button, phrase, description, kind: 'referee' };
}

export const COMMAND_INFO: Record<string, CommandInfo> = {
  move_party: play(
    'Move the party',
    'Move',
    'move the party',
    'Move the party one square in the chosen direction and face that way.',
  ),
  turn_party: play(
    'Turn the party',
    'Turn',
    'turn the party',
    'Turn the party in place to face a new direction.',
  ),
  reorder_party: play(
    'Set the marching order',
    'Reorder',
    'change the marching order',
    "Set the party's marching order, front rank first.",
  ),
  open_door: play('Open a door', 'Open', 'open a door', 'Open an unlocked, unstuck door beside the party.'),
  close_door: play('Close a door', 'Close', 'close a door', 'Close an open door beside the party.'),
  force_door: play(
    'Force a door',
    'Force',
    'force a door',
    'Have a party member try to force open a stuck door.',
  ),
  wedge_door: play(
    'Wedge a door',
    'Wedge',
    'wedge a door',
    'Drive an iron spike under a door to hold it open or shut.',
  ),
  listen_at_door: play(
    'Listen at a door',
    'Listen',
    'listen at a door',
    'Have a party member listen at a door for sounds beyond it.',
  ),
  pick_lock: play('Pick a lock', 'Pick lock', 'pick a lock', 'Have a thief try to pick a locked door.'),
  search: play(
    'Search',
    'Search',
    'search',
    'Search the current area for secret doors, room traps, or construction tricks.',
  ),
  inspect_treasure: play(
    'Check treasure for traps',
    'Inspect',
    'check treasure for traps',
    'Have a thief check a treasure for traps.',
  ),
  remove_treasure_trap: play(
    'Disarm a treasure trap',
    'Disarm',
    'disarm a treasure trap',
    'Have a thief disarm a trap the party found on a treasure.',
  ),
  take_treasure: play(
    'Take treasure',
    'Take',
    'take treasure',
    'Collect coins and items from a treasure or from dropped goods.',
  ),
  use_feature: play(
    'Use something here',
    'Use',
    'use that',
    'Pull a lever, ring a bell, or use anything else here.',
  ),
  drop_items: play(
    'Drop items',
    'Drop',
    'drop items',
    'Drop items or coins on the floor, or scatter them behind a fleeing party.',
  ),
  give_items: play(
    'Give items',
    'Give',
    'give items',
    'Pass items or coins from one party member to another.',
  ),
  take_items: play(
    'Take items from a member',
    'Take',
    "take a member's items",
    'Take items or coins from a member who is dead, paralysed, or asleep.',
  ),
  set_party_columns: play(
    'Set the marching width',
    'Set width',
    'set the marching width',
    'Choose how many members stand side by side, or let the space decide.',
  ),
  light_source: play(
    'Light a torch or lantern',
    'Light',
    'light a torch or lantern',
    'Light a torch, lantern, or flask of oil.',
  ),
  extinguish_source: play(
    'Put out a light',
    'Put out',
    'put out a light',
    "Extinguish a party member's burning torches and lanterns.",
  ),
  equip_item: play(
    'Equip an item',
    'Equip',
    'equip an item',
    "Equip armour, a shield, a weapon, or a ring from a party member's pack.",
  ),
  unequip_item: play(
    'Unequip an item',
    'Unequip',
    'take off an item',
    'Unequip a worn or wielded item and return it to the pack.',
  ),
  rest: play('Rest', 'Rest', 'rest the party', 'Rest the party for one turn, a night, or a full day.'),
  prepare_spells: play(
    'Prepare spells',
    'Prepare',
    'prepare spells',
    'Choose which spells a caster memorizes, replacing their current memorized spells.',
  ),
  learn_spell: play(
    'Learn a spell',
    'Learn',
    'learn a spell',
    "Add a spell to an arcane caster's spell book.",
  ),
  cast_spell: play('Cast a spell', 'Cast', 'cast a spell', 'Cast a memorized spell outside battle.'),
  use_item: play(
    'Use a magic item',
    'Use',
    'use a magic item',
    'Drink a potion, read a scroll, or use a wand, staff, or rod.',
  ),
  ready_item: play(
    'Ready an item',
    'Ready',
    'ready an item',
    'Take a weapon or shield from the pack into hand, putting away what it replaces.',
  ),
  use_stairs: play(
    'Use the stairs',
    'Take stairs',
    'use the stairs',
    'Take the stairs, trapdoor, chute, or passage here to another level.',
  ),
  enter_dungeon: play(
    'Enter the dungeon',
    'Enter',
    'enter a dungeon',
    "Travel from town to a dungeon's entrance and start exploring.",
  ),
  travel_to_town: play(
    'Return to town',
    'Return',
    'return to town',
    "Travel from the dungeon's entrance back to town.",
  ),
  set_out: play('Set out', 'Set out', 'set out', 'Leave town by road.'),
  travel: play('Travel', 'March', 'travel', 'March toward a neighbouring hex of the map.'),
  enter_town: play(
    'Enter the town',
    'Enter town',
    'enter a town',
    'Go into the town here, and end the trip.',
  ),
  leave_dungeon: play(
    'Leave the dungeon',
    'Leave',
    'leave the dungeon',
    "Go out by the dungeon's entrance, onto the road.",
  ),
  end_expedition: play(
    'End the trip',
    'End trip',
    'end the trip',
    'End the trip in town, and settle its experience and its shares.',
  ),
  leave_adventure: play(
    'Leave the adventure',
    'Leave adventure',
    'leave the adventure',
    'End the game in town or on the road, or give up on the fallen.',
  ),
  resume_adventure: play(
    'Return to the adventure',
    'Return',
    'return to the adventure',
    'Go back to an adventure the party left.',
  ),
  rejoin: play(
    'Rejoin the party',
    'Rejoin',
    'bring a member back',
    'Bring back a character who waits in town.',
  ),
  carry_on: play(
    'Carry on',
    'Carry on',
    'carry on',
    'Go on with characters who waited in town after the party falls.',
  ),
  purchase_equipment: play(
    'Buy equipment',
    'Buy',
    'buy equipment',
    'Buy weapons, armour, and gear in town for a party member.',
  ),
  exchange_coins: play(
    'Exchange coins',
    'Exchange',
    'exchange coins',
    "Change a party member's coins into other coins of the same value in town.",
  ),
  sell_treasure: play(
    'Sell treasure',
    'Sell',
    'sell treasure',
    'Sell gems and jewellery in town at their full value.',
  ),
  purchase_healing: play(
    'Buy temple healing',
    'Buy healing',
    'buy healing',
    'Pay the temple to heal or cure a party member.',
  ),
  roll_recruit: play(
    'Roll a new character',
    'Roll',
    'roll a new character',
    'Spend a day in town finding a new character, and roll their ability scores.',
  ),
  enrol_recruit: play(
    'Add a character',
    'Add',
    'add a character',
    'Name the character who waits in town, choose their class and alignment, and add them to the party.',
  ),
  leave_behind: play(
    'Leave in town',
    'Leave in town',
    'leave a member in town',
    'Leave behind a member who is dead or turned to stone, or retire a player character.',
  ),
  parley: play(
    'Talk',
    'Talk',
    'talk',
    "Talk to them and see how they react. The speaker's Charisma affects their reaction.",
  ),
  evade: play('Run away', 'Run', 'run away', 'Run from the encounter before a battle starts.'),
  part_ways: play('Part ways', 'Part ways', 'part ways', 'Leave calm creatures be, and end the encounter.'),
  approach: play(
    'Approach',
    'Approach',
    'approach a calm group',
    'Go up to a calm group in the room, and open the encounter again.',
  ),
  engage_battle: play('Start a battle', 'Fight', 'start a battle', 'Attack them and start a battle.'),
  wait: play('Wait', 'Wait', 'wait', 'Wait one round and see what they do.'),
  wake_member: play(
    'Wake a sleeper',
    'Wake',
    'wake a sleeping party member',
    'Shake a party member awake from a magical sleep.',
  ),
  turn_undead: play(
    'Turn undead',
    'Turn undead',
    'turn undead',
    'Present a holy symbol to drive off undead monsters before a battle starts.',
  ),
  resolve_battle_round: play(
    'Resolve the round',
    'Resolve',
    'resolve a battle round',
    "Resolve the current battle round using each party member's declared action.",
  ),
  declare_tactical_round: play(
    'Start the round',
    'Start round',
    'start a round',
    'Roll initiative and start the round with what each party member declared.',
  ),
  move_combatant: play(
    'Move a party member',
    'Move',
    'move a party member',
    'Move a party member along a path of squares. A path that ends at an exit can leave the battle.',
  ),
  take_tactical_action: play(
    'Take an action',
    'Act',
    'take an action',
    'Have a party member attack, cast a spell, use an item, open or close a door, or take another action. The action ends their turn.',
  ),
  end_tactical_turn: play(
    'End a turn',
    'End turn',
    'end a turn',
    "End a party member's turn, or the turn of every member who can act now. A member can act last instead, after everyone else in the order.",
  ),
  set_battlefield: referee(
    'Set the battlefield',
    'Set battlefield',
    'set the battlefield',
    'Fight on a battlefield you supply instead of the one built from the dungeon map. Set it during the encounter or before the first round.',
  ),
  grant_item: referee(
    'Grant an item',
    'Grant item',
    'grant an item',
    "Add an item directly to a party member's pack.",
  ),
  grant_coins: referee(
    'Grant coins',
    'Grant coins',
    'grant coins',
    "Add coins directly to a party member's purse.",
  ),
  award_xp: referee(
    'Award experience',
    'Award XP',
    'award experience',
    'Award bonus experience points to a party member.',
  ),
  set_flag: referee(
    'Set a flag',
    'Set flag',
    'set a flag',
    'Set an adventure flag, such as recording that a lever was pulled.',
  ),
  spawn_monsters: referee(
    'Spawn monsters',
    'Spawn',
    'spawn monsters',
    'Spawn monsters at a chosen distance to start or join an encounter.',
  ),
  spawn_npc_party: referee(
    'Spawn an NPC party',
    'Spawn party',
    'spawn an NPC party',
    'Generate a party of NPC adventurers and start an encounter with them.',
  ),
  set_door_state: referee(
    'Change a door',
    'Set door',
    'change a door',
    'Change the state of a door on any level of any dungeon.',
  ),
  set_trap_state: referee(
    'Change a trap',
    'Set trap',
    'change a trap',
    'Arm, disarm, or mark as sprung a room trap or a treasure trap on any level.',
  ),
  place_party: referee(
    'Place the party',
    'Place party',
    'place the party',
    'Move the party directly to a dungeon square, to town, or to a hex of the map.',
  ),
  advance_time: referee('Advance time', 'Advance', 'advance time', 'Move the game clock forward.'),
  identify_item: referee(
    'Identify an item',
    'Identify',
    'identify an item',
    "Reveal a magic item's true name and properties.",
  ),
  roll_dice: referee('Roll dice', 'Roll', 'roll dice', 'Roll dice in the game log.'),
  mark_trigger_fired: referee(
    'Mark a trigger fired',
    'Mark fired',
    'mark a trigger fired',
    'Record that an adventure trigger has fired.',
  ),
  add_journal_entry: referee(
    'Add a journal entry',
    'Add entry',
    'add a journal entry',
    "Add a line of story text to the party's journal.",
  ),
  record_note: referee(
    'Record a note',
    'Record',
    'record a note',
    'Record a private referee note in the game log.',
  ),
  activate_quest: referee(
    'Activate a quest',
    'Activate',
    'activate a quest',
    "Start one of the adventure's quests.",
  ),
  reveal_objective: referee(
    'Reveal an objective',
    'Reveal',
    'reveal an objective',
    'Show the players a hidden objective of an active quest.',
  ),
  complete_objective: referee(
    'Complete an objective',
    'Complete',
    'complete an objective',
    'Mark an objective of an active quest complete.',
  ),
  complete_quest: referee(
    'Complete a quest',
    'Complete quest',
    'complete a quest',
    'Mark an active quest complete. If it concludes the adventure, the party wins.',
  ),
  fail_quest: referee(
    'Fail a quest',
    'Fail quest',
    'fail a quest',
    "Mark an active quest failed. It pays nothing, and the party can't complete it.",
  ),
  end_encounter: referee(
    'End the encounter',
    'End',
    'end the encounter',
    'End the encounter peacefully after parley or when the party departs.',
  ),
  remove_item: referee(
    'Remove an item',
    'Remove item',
    'remove an item',
    "Remove an item from a party member's inventory.",
  ),
  remove_coins: referee(
    'Remove coins',
    'Remove coins',
    'remove coins',
    "Remove coins from a party member's purse.",
  ),
  set_carrying_treasure: referee(
    'Set carrying treasure',
    'Set',
    'set carrying treasure',
    'Record whether a party member is carrying a significant amount of treasure.',
  ),
  add_member: referee(
    'Add a party member',
    'Add member',
    'add a party member',
    'Add a character to the party during play.',
  ),
  remove_member: referee(
    'Remove a party member',
    'Remove member',
    'remove a party member',
    'Remove a character from the party permanently.',
  ),
  damage_member: referee(
    'Damage a party member',
    'Deal damage',
    'damage a party member',
    "Deal damage to a party member for a ruling the rules don't cover, such as a fall.",
  ),
  heal_member: referee(
    'Heal a party member',
    'Heal',
    'heal a party member',
    "Restore a party member's hit points, up to their maximum.",
  ),
  set_member_condition: referee(
    'Set a condition',
    'Set condition',
    'set a condition',
    'Put a condition on a party member, for a number of rounds or until you clear it.',
  ),
  clear_member_condition: referee(
    'Clear a condition',
    'Clear condition',
    'clear a condition',
    'End a condition that you set on a party member.',
  ),
  resolve_area: referee(
    'Clear a room of monsters',
    'Clear room',
    'clear a room of monsters',
    "Send a room's monsters away for good, whether or not the party has met them.",
  ),
  set_hidden_state: referee(
    'Reveal or hide a treasure or way',
    'Reveal or hide',
    'reveal or hide a treasure or way',
    'Mark a hidden treasure or a hidden way as found, or hide it again.',
  ),
  roll_flag: referee(
    'Roll a flag',
    'Roll flag',
    'roll a flag',
    'Roll dice and store the total in an adventure flag.',
  ),
  conclude_rest: referee(
    'Record the end of a rest',
    'Record',
    'record the end of a rest',
    'Record how a rest of several days ended.',
  ),
  apply_hazard: referee(
    'Apply a hazard',
    'Apply hazard',
    'apply a hazard',
    "Strike party members with a trap's effect, without a trap.",
  ),
  lift_modifier: referee(
    'Lift a lasting effect',
    'Lift effect',
    'lift a lasting effect',
    'Take a lasting effect, such as a curse, off party members.',
  ),
  increment_flag: referee(
    'Add to a count',
    'Add to count',
    'add to a count',
    'Add to an adventure flag that holds a count, such as the skeletons the party has destroyed.',
  ),
  grant_valuable: referee(
    'Give a gem or jewellery',
    'Give',
    'give a gem or jewellery',
    "Put a gem or a piece of jewellery in a party member's pack.",
  ),
  set_group_morale: referee(
    "Set a group's morale",
    'Set morale',
    "set a group's morale",
    'Set the morale score a monster group checks against, or clear your ruling.',
  ),
  seek_retainers: play(
    'Look for retainers',
    'Look for retainers',
    'look for retainers',
    'Spend a day in town looking for people to hire.',
  ),
  offer_retainer: play(
    'Make an offer',
    'Make offer',
    'make an offer',
    'Offer a person for hire a daily wage and a share of treasure.',
  ),
  settle_retainers: play(
    'Settle up with retainers',
    'Settle up',
    'settle up with retainers',
    "Pay the retainers what they're owed.",
  ),
  dismiss_retainer: play(
    'Dismiss a retainer',
    'Dismiss',
    'dismiss a retainer',
    "Pay a retainer what they're owed and send them away.",
  ),
  promote_retainer: play(
    'Promote a retainer',
    'Promote',
    'promote a retainer',
    'Make the retainer of a dead employer a player character, or any standing retainer or companion while no player character stands.',
  ),
  take_control: play(
    'Hand over a companion',
    'Hand over',
    'hand over a companion',
    'Choose which player character a companion takes orders from.',
  ),
  choose_class: play(
    'Choose a class',
    'Choose class',
    'choose a class',
    'Give a normal human who has earned experience an adventuring class.',
  ),
  set_retainer: referee(
    "Set a retainer's terms",
    'Set terms',
    "set a retainer's terms",
    "Make a member a retainer, or change a retainer's employer, pay, or loyalty.",
  ),
  make_player_character: referee(
    'Make a member a player character',
    'Make player character',
    'make a member a player character',
    'Turn a retainer or a companion into a player character.',
  ),
  grant_control: referee(
    'Give control of a member',
    'Give control',
    'give control of a member',
    'Let a player give a companion or a retainer their orders.',
  ),
  revoke_control: referee(
    'Take control of a member',
    'Take control',
    'take control of a member',
    "Give a companion's or a retainer's orders yourself.",
  ),
  check_loyalty: referee(
    "Check a retainer's loyalty",
    'Check loyalty',
    "check a retainer's loyalty",
    'Roll a loyalty check. A retainer who fails deserts.',
  ),
  set_reputation: referee(
    "Set an employer's reputation",
    'Set reputation',
    "set an employer's reputation",
    "Change how a character's reputation affects their offers to people for hire.",
  ),
  set_hiring_ill_will: referee(
    "Set the town's ill will",
    'Set ill will',
    "set the town's ill will",
    'Decide whether people in town are less willing to work for the party.',
  ),
  join_party: referee(
    'Add a companion',
    'Add companion',
    'add a companion',
    "Add one of the adventure's characters to the party.",
  ),
  leave_party: referee(
    'Remove a companion',
    'Remove companion',
    'remove a companion',
    "Take one of the adventure's characters out of the party.",
  ),
  hold_until_encounter_ends: referee(
    'Wait for the encounter to end',
    'Schedule',
    'schedule a change for the end of the encounter',
    'Add or remove a companion, or move the party to town, as soon as the encounter ends.',
  ),
};

export const COMMAND_TYPES: readonly string[] = Object.keys(COMMAND_INFO);

/** Text for a command that this module doesn't know, built from the words of its type. */
function fallbackInfo(type: string): CommandInfo {
  const words = prettifyId(type);
  return {
    label: capitalizeFirst(words),
    button: capitalizeFirst(words),
    phrase: words,
    description: `${capitalizeFirst(words)}.`,
    kind: 'play',
  };
}

/** Label, button text, description, and sentence phrase for a command type such as `open_door`. */
export function commandInfo(type: string): CommandInfo {
  return Object.hasOwn(COMMAND_INFO, type) ? (COMMAND_INFO[type] ?? fallbackInfo(type)) : fallbackInfo(type);
}

/**
 * When a command works, as a sentence for a disabled control or a note beside it. The modes come from bxapi's
 * command catalog (`allowed_modes` on a `CommandSummary`), which is the only source for them.
 *
 * ```ts
 * commandModesSentence('search', ['exploring']);
 * // "You can search only while exploring."
 * ```
 *
 * @param commandType - The command, such as `search`.
 * @param allowedModes - The command's `allowed_modes` from the catalog.
 */
export function commandModesSentence(commandType: string, allowedModes: readonly string[]): string {
  const phrase = commandInfo(commandType).phrase;
  if (allowedModes.length === 0) return `You can't ${phrase} at any point in the game.`;
  const ordered = [...allowedModes].sort((a, b) => modeRank(a) - modeRank(b));
  return `You can ${phrase} only ${joinList(ordered.map(sessionModeWhen), 'or')}.`;
}

function modeRank(mode: string): number {
  const index = SESSION_MODE_ORDER.indexOf(mode);
  return index === -1 ? SESSION_MODE_ORDER.length : index;
}

// Field text ------------------------------------------------------------------------------------------------

export interface FieldText {
  /** A label for a form control, in sentence case. */
  label: string;
  /** One or two sentences of help text. */
  help: string;
}

function field(label: string, help: string): FieldText {
  return { label, help };
}

/** Field text that applies to a field name in every command, unless the command overrides it. */
export const DEFAULT_FIELD_TEXT: Record<string, FieldText> = {
  direction: field('Direction', "Which side of the party's cell to use."),
  facing: field('Facing', 'The direction the party ends up facing.'),
  order: field(
    'Marching order',
    'List every party member once from front rank to back, including fallen members.',
  ),
  character_id: field('Character', 'The party member who performs this action.'),
  recipient_id: field('Recipient', 'The party member who receives the goods.'),
  feature_id: field('Treasure', 'Which treasure to use, or dropped goods on this square.'),
  item_id: field('Item', 'Choose which item to use.'),
  item_ids: field('Items', 'The items to use. Repeat an item once for each unit.'),
  coins: field('Coins', 'How many coins of each kind.'),
  kind: field('Kind', 'Which kind to use.'),
  hidden: field(
    'Rest quietly',
    'Rest in an out-of-the-way place, which lowers the chance of wandering monsters.',
  ),
  selections: field('Spells', 'The spells to memorize. They replace what the caster had memorized.'),
  spell_id: field('Spell', 'Which spell to use.'),
  mode: field('Spell mode', 'Choose how to cast a spell that has multiple effects.'),
  reversed: field(
    'Reversed form',
    'Cast the reversed form of the spell, such as cause light wounds for cure light wounds.',
  ),
  targets: field('Targets', 'Who or what the spell is aimed at: party members, monsters, or a place.'),
  target_id: field('Target', 'Who the item is used on.'),
  dungeon_id: field('Dungeon', 'Which dungeon.'),
  level_number: field('Level', 'Which level of the dungeon, counting from 1.'),
  x: field('Column', "The cell's column on the level's grid, counting from 0 at the west edge."),
  y: field('Row', "The cell's row on the level's grid, counting from 0 at the north edge."),
  quest_id: field('Quest', 'Which quest.'),
  objective_id: field('Objective', 'Which objective of the quest.'),
  quantity: field('Quantity', 'How many.'),
  amount: field('Amount', 'How many.'),
  text: field('Text', 'The words to record.'),
  key: field('Name', 'The name of the flag.'),
  value: field('Value', 'The value to set.'),
  distance_feet: field('Distance in feet', 'How far from the party, in feet.'),
  count_dice: field(
    'Number (dice)',
    'How many, as a dice expression such as 2d6. Set this or a fixed number, not both.',
  ),
  count_fixed: field(
    'Number (fixed)',
    'How many, as an exact number. Set this or a dice expression, not both.',
  ),
  template_id: field('Monster', 'Which kind of monster.'),
  party_kind: field('Party kind', 'Which table to build the party from.'),
  unit: field('Unit', 'The unit of time.'),
  n: field('Amount', 'How many units of time.'),
  expression: field('Dice', 'The roll in dice notation, such as 1d20, 3d6+2, or 2d6+1x10.'),
  narrative: field('Text for the log', 'What the referee wants to record about this. Players do not see it.'),
  trigger_id: field('Trigger', 'Which adventure trigger fired.'),
  location: field('Location', 'Where the party ends up.'),
  character: field('Character', 'The character joining the party.'),
  give_to: field(
    'Give belongings to',
    'Choose a party member to receive their gear and coins, or leave blank to discard them.',
  ),
  source: field('Source', 'A note about who or what issued the command.'),
  open: field('Open', 'Whether the door is open. Leave unchanged to keep the current state.'),
  wedged: field(
    'Wedged',
    'Whether the door is wedged with an iron spike. Leave unchanged to keep the current state.',
  ),
  discovered: field(
    'Found',
    'Whether the party has discovered a secret door. Leave unchanged to keep the current state.',
  ),
  unlocked: field('Unlocked', 'Whether the door is unlocked. Leave unchanged to keep the current state.'),
  outcome: field('Outcome', 'How the encounter ended.'),
  resolve_area: field(
    'Mark the area resolved',
    "Mark the encounter's area as resolved, so its monsters don't appear when the party walks in again.",
  ),
  drop: field('Drop behind the party', 'Drop food or treasure while fleeing to distract pursuing monsters.'),
  service: field('Service', 'Which temple service to buy.'),
  caster_level: field(
    'Temple cleric level',
    'Cleric level for the temple spell. Leave blank to use the minimum level required.',
  ),
  declarations: field('Actions', 'One action for each party member who can act this round.'),
};

/** Field text that differs from the default for one command. */
export const COMMAND_FIELD_TEXT: Record<string, Record<string, FieldText>> = {
  move_party: { direction: field('Direction', 'Which way to step. The party turns to face that way.') },
  turn_party: { facing: field('Facing', 'The direction to face. The party stays in its cell.') },
  open_door: {
    direction: field(
      'Door',
      "Which side of the party's cell the door is on. Choose a door the party has found.",
    ),
  },
  close_door: {
    direction: field(
      'Door',
      "Which side of the party's cell the door is on. Choose a door the party has found.",
    ),
  },
  force_door: {
    direction: field('Door', 'Which side of the cell the stuck door is on.'),
    character_id: field('Who forces the door', 'The member who tries.'),
  },
  wedge_door: {
    direction: field(
      'Door',
      'Which side of the cell the door is on. A wedged door stays as it is, open or shut.',
    ),
  },
  listen_at_door: {
    direction: field('Door', 'Which side of the cell the door is on.'),
    character_id: field('Who listens', 'The member who listens.'),
  },
  pick_lock: {
    direction: field('Door', 'Which side of the cell the locked door is on.'),
    character_id: field('Who picks the lock', "A thief with thieves' tools."),
  },
  search: {
    character_id: field(
      'Who searches',
      'The member who searches. Each member gets one attempt per cell for each kind of search.',
    ),
    kind: field(
      'Look for',
      'Secret doors, room traps, or construction tricks. Some classes are better at one kind than another.',
    ),
  },
  inspect_treasure: {
    character_id: field('Who inspects', 'A thief. Each thief gets one attempt per treasure.'),
    feature_id: field('Treasure', 'The treasure to check for a trap.'),
  },
  remove_treasure_trap: {
    character_id: field('Who disarms the trap', 'A thief. A failed attempt can set the trap off.'),
    feature_id: field('Treasure', 'The trapped treasure to disarm. The party has to find the trap first.'),
  },
  take_treasure: {
    feature_id: field(
      'Treasure or dropped goods',
      'The treasure to empty, or the goods dropped on this square.',
    ),
    recipient_id: field(
      'Who takes it',
      'One member to take everything, up to what they can carry. Leave it empty to share it among the living members.',
    ),
  },
  use_feature: {
    feature_id: field('What to use', 'Something the party can reach and use.'),
    use_id: field('Use', 'What to do with it. Leave it empty when there is only one use.'),
    character_id: field('Who acts', 'Leave it empty for the first member who can act.'),
  },
  drop_items: {
    character_id: field('Who drops it', 'The party member dropping the items or coins.'),
    item_ids: field('Items', 'What to drop, one unit per entry. Repeat an item to drop more than one.'),
    coins: field('Coins', 'Coins to drop with the items.'),
  },
  give_items: {
    character_id: field('From', 'The member handing the goods over.'),
    recipient_id: field('To', 'The party member receiving the items. Both members must be able to act.'),
    item_ids: field('Items', 'What changes hands, one unit per entry.'),
    coins: field('Coins', 'Coins to hand over.'),
  },
  take_items: {
    character_id: field('Who takes it', 'The member who takes the goods. They have to be able to act.'),
    from_id: field('Taken from', 'The member whose goods are taken. They are dead, paralysed, or asleep.'),
    item_ids: field('Items', 'What changes hands, one unit per entry.'),
    coins: field('Coins', 'Coins to take.'),
  },
  set_party_columns: {
    columns: field(
      'Width',
      'The most members who march side by side. Leave it empty to let the space decide.',
    ),
  },
  light_source: {
    character_id: field(
      'Who lights it',
      'The member who strikes the light and carries it. The party loses the light if this member dies.',
    ),
    item_id: field('Light', 'A torch, a lantern, or a flask of oil.'),
    until_lit: field(
      'Keep trying',
      'Strike again each round until the light catches. Leave it off for one try.',
    ),
  },
  extinguish_source: { character_id: field('Whose light', 'The member whose torches and lanterns go out.') },
  equip_item: {
    character_id: field('Who equips it', 'The party member equipping the item. Class restrictions apply.'),
    item_id: field('Item', "What to equip. It must be in this member's pack."),
  },
  unequip_item: {
    character_id: field('Who takes it off', 'The party member unequipping the item.'),
    item_id: field('Item', 'Choose which equipped item to return to the pack.'),
  },
  rest: {
    kind: field(
      'How long',
      'One turn, a night, or a full day. Casters need a night of rest before preparing spells.',
    ),
    days: field('Days', 'How many full days to rest.'),
  },
  prepare_spells: {
    character_id: field('Caster', "The caster preparing spells after a night's rest."),
    selections: field(
      'Spells to memorize',
      'The spells to memorize. They replace what the caster had memorized.',
    ),
  },
  learn_spell: {
    character_id: field('Caster', 'The arcane caster adding the spell to their spell book.'),
    spell_id: field('Spell', 'The spell to write into the book.'),
  },
  cast_spell: {
    character_id: field(
      'Caster',
      'The caster. They need a memorized copy of the spell, and casting uses it up.',
    ),
    spell_id: field('Spell', 'The spell to cast.'),
  },
  use_item: {
    character_id: field('Who uses it', 'The member using the item. They have to carry it.'),
    item_id: field('Magic item', 'The magic item to use.'),
    target_id: field(
      'Target',
      'For a potion, the member who drinks it. For a wand, staff, or rod, the target of the effect.',
    ),
    spell_id: field('Spell on the scroll', 'Which spell to read, for a scroll with more than one.'),
    mode: field('Spell mode', "Which of the spell's uses to cast. Leave it empty for the first."),
    targets: field(
      'Spell targets',
      'Who or what the scroll spell is aimed at. Leave it empty to use the target above.',
    ),
    reversed: field('Reversed', "Read the scroll's spell in its reversed form."),
  },
  ready_item: {
    character_id: field('Who readies it', 'The member who takes the item into hand.'),
    item_id: field('Item', "The weapon or shield to ready. It must be in this member's pack."),
  },
  enter_dungeon: { dungeon_id: field('Dungeon', 'Which dungeon to set out for.') },
  travel: {
    direction: field('Direction', 'Which way to march.'),
    forced: field('Forced march', 'March past the usual day, and owe a day of rest.'),
  },
  rejoin: { character_id: field('Character', 'Who comes back to the party.') },
  carry_on: { character_ids: field('Characters', 'Who carries on. At least one is a player character.') },
  purchase_equipment: {
    character_id: field('Buyer', 'The member whose purse pays and whose pack receives the goods.'),
    item_ids: field('Items to buy', 'What to buy. Repeat an item to buy more than one lot.'),
  },
  exchange_coins: {
    character_id: field('Member', 'The member whose coins change.'),
    coins: field('Coins to exchange', 'The coins to hand over.'),
    into: field('Into', 'The coin to receive, or the fewest coins of the same value.'),
  },
  sell_treasure: {
    item_ids: field(
      'Treasure to sell',
      'The gems and jewellery to sell. The coins go to the member who carries each one.',
    ),
  },
  purchase_healing: {
    character_id: field(
      'Who is treated',
      'The party member receiving treatment, including a fallen member. Their gold pays first, and the party covers the rest.',
    ),
    service: field('Service', 'Which temple service to buy.'),
    spell_mode: field(
      'How to cast',
      "Leave it empty to cast the spell's usual use. Choose cure paralysis to end paralysis.",
    ),
  },
  parley: {
    character_id: field('Speaker', 'The member who talks.'),
  },
  wait: {
    until_pursuit_ends: field('Until the chase ends', 'Keep running until the chase ends or changes.'),
  },
  roll_flag: {
    key: field('Flag name', 'The flag that takes the total.'),
  },
  conclude_rest: {
    reason: field('Reason', 'Why the rest ended.'),
    days: field('Days rested', 'How many full days the party rested.'),
    days_asked: field('Days planned', 'How many days the party meant to rest.'),
    rounds_total: field('Clock', 'The game clock when the rest ended, in rounds since the game began.'),
  },
  apply_hazard: {
    character_ids: field('Who it strikes', 'The members, in the order they roll.'),
    effect: field('Effect', 'What it does to each of them.'),
    text: field('Text', 'What the players read, before the saving throws.'),
  },
  lift_modifier: {
    character_ids: field('Members', 'Who loses the effect.'),
    modifier_id: field('Effect', 'The ID that the adventure gives the effect.'),
  },
  leave_behind: {
    character_id: field('Member', 'Who stays in town.'),
  },
  enrol_recruit: {
    name: field('Name', "The new character's name."),
    class_id: field('Class', 'A class that the ability scores allow.'),
    alignment: field('Alignment', 'Lawful, neutral, or chaotic.'),
    adjustment: field('Ability trade', 'Leave it empty to keep the scores as rolled.'),
    starting_spell_ids: field('First spell', 'What a new magic-user or elf has in their spell book.'),
    extra_languages: field('Extra languages', 'Languages that a high Intelligence allows.'),
  },
  evade: {
    drop: field(
      'Drop behind the party',
      'Treasure tempts intelligent monsters, while food tempts animals. Dropped coins are lost.',
    ),
    through: field('Through the door', 'The open door the party flees through.'),
    spike: field('Wedge it shut', 'Wedge the door shut behind the party with an iron spike.'),
    door_spell: field('Spell on the door', 'A spell that holds or locks the door behind the party.'),
    caster_id: field('Caster', 'The member who casts the spell on the door.'),
  },
  wake_member: {
    character_id: field('Who wakes them', 'The member who shakes the sleeper awake.'),
    target_id: field('Sleeper', 'The member to wake.'),
  },
  turn_undead: { character_id: field('Who presents the symbol', 'Usually a cleric.') },
  resolve_battle_round: {
    declarations: field('Actions', 'One action for each party member who can act this round.'),
  },
  declare_tactical_round: {
    declarations: field(
      'Declared actions',
      'One entry for each member who declares something this round. Leave out a member with nothing to declare.',
    ),
  },
  move_combatant: {
    character_id: field('Who moves', 'The party member who moves.'),
    path: field('Path', "The squares to move through, starting with the member's own square."),
    exit: field('Exit', 'An exit beside the last square, to leave the battle by. Leave it blank to stay.'),
  },
  take_tactical_action: {
    action: field('Action', 'What the member does.'),
  },
  end_tactical_turn: {
    character_id: field(
      'Member',
      'Whose turn ends. Leave it blank to end the turn of every member who can act now.',
    ),
    delay: field(
      'Act last',
      "Move this member to the end of the round's order instead of ending their turn.",
    ),
  },
  set_battlefield: {
    battlefield: field('Battlefield', 'The map to fight on.'),
    party_anchor: field("Party's square", 'The square the party forms up around, facing the monsters.'),
    monster_anchor: field("Monsters' square", 'The square the monsters gather around.'),
  },
  grant_item: {
    character_id: field('Receiver', 'The member who receives the item.'),
    item_id: field('Item', 'Which item to create, from the equipment or magic item catalog.'),
    quantity: field('Quantity', 'How many to place, counted as single items.'),
    spell_ids: field('Spells on the scroll', 'Leave it empty to roll the spells.'),
  },
  grant_coins: {
    character_id: field('Receiver', 'The member whose purse receives the coins.'),
    coins: field('Coins', 'The coins to add.'),
    coins_dice: field('Dice', 'The coins to roll, such as 1d6x100.'),
    denomination: field('Coin', 'The kind of coin rolled.'),
  },
  award_xp: {
    character_id: field('Receiver', 'The character who receives the experience.'),
    amount: field('Experience points', "The award before the class's adjustment for its prime requisite."),
  },
  set_flag: {
    key: field('Flag name', 'Any name you choose. Adventure triggers and gates can depend on this flag.'),
    value: field('Value', 'A word, a number, or true or false.'),
  },
  spawn_monsters: {
    template_id: field('Monster', 'Which monster to spawn.'),
    count_dice: field(
      'Number (dice)',
      'How many, as a dice expression such as 2d6. Set this or a fixed number.',
    ),
    count_fixed: field('Number (fixed)', 'How many, as an exact number. Set this or a dice expression.'),
    distance_feet: field(
      'Distance in feet',
      'How far away the monsters appear. A new encounter opens at this distance.',
    ),
    hit_points: field('Hit points', 'One number for each monster. Leave it empty to roll them.'),
    stance: field('Reaction', 'How the monsters react to the party. Leave it empty to roll their reaction.'),
    aware: field('Monsters expect the party', "The monsters can't be surprised."),
    party_aware: field('Party expects the monsters', "The party can't be surprised."),
    stance_fixed: field(
      'Keep the reaction',
      'The reaction holds for the whole encounter, and talking changes nothing. Choose a reaction too.',
    ),
  },
  spawn_npc_party: {
    party_kind: field(
      'Party kind',
      'Basic parties are low-level adventurers, while expert parties are higher-level.',
    ),
    count_dice: field(
      'Number (dice)',
      'How many adventurers, as a dice expression. Set this or a fixed number.',
    ),
    count_fixed: field(
      'Number (fixed)',
      'How many adventurers, as an exact number. Set this or a dice expression.',
    ),
    distance_feet: field('Distance in feet', 'How far away the party appears.'),
  },
  set_door_state: {
    dungeon_id: field('Dungeon', 'The dungeon the door is in. It need not be the one the party is in.'),
    level_number: field('Level', 'The level of the dungeon, counting from 1.'),
    x: field('Column', "The cell's column on the level's grid."),
    y: field('Row', "The cell's row on the level's grid."),
    direction: field('Side of the cell', "Which of the cell's four sides the door is on."),
    unstuck: field(
      'Unstuck',
      'Whether a stuck door opens freely from now on. Leave unchanged to keep the current state.',
    ),
    held_turns: field(
      'Hold shut for turns',
      'Hold the door shut by magic for this many turns, or 0 to end a hold. Leave it empty to keep the current state.',
    ),
    hold_caster_level: field('Hold caster level', 'The caster level of the hold. Set it only with a hold.'),
    wizard_lock_level: field(
      'Wizard lock level',
      'Lock the door by magic at this caster level, or 0 to lift a wizard lock. Leave it empty to keep the current state.',
    ),
  },
  set_trap_state: {
    dungeon_id: field('Dungeon', 'The dungeon the trap is in. It need not be the one the party is in.'),
    level_number: field('Level', 'The level of the dungeon, counting from 1.'),
    area_id: field('Room', 'The room whose trap to change. Leave it empty to choose a treasure trap.'),
    feature_id: field('Treasure', 'The treasure whose trap to change. Leave it empty to choose a room trap.'),
    state: field('State', 'Armed, disarmed, or sprung.'),
    witnessed: field('The party sees it', 'Clear it to change the trap without the party knowing.'),
  },
  place_party: {
    location: field('Where to', 'Town, the wilderness, or a dungeon cell with a level and a facing.'),
    hex: field('Hex', 'The hex of the map, for the wilderness.'),
    ends_expedition: field('End the trip', 'In town, settle the trip and its experience.'),
  },
  advance_time: {
    n: field('How many', 'How many units to advance. Zero is allowed.'),
    n_dice: field('Dice', 'The span to roll, such as 1d4.'),
    unit: field('Unit', 'Rounds are 10 seconds, turns are 10 minutes, and days are 24 hours.'),
  },
  identify_item: {
    character_id: field(
      'Carrier',
      "The member who carries the item. A dead member's items can be identified too.",
    ),
    item_id: field('Magic item', 'The magic item to identify.'),
  },
  roll_dice: { expression: field('Dice', 'The roll in dice notation, such as 1d20, 3d6+2, or 2d6+1x10.') },
  mark_trigger_fired: {
    trigger_id: field('Trigger', 'Which adventure trigger fired.'),
    narrative: field('Note', 'What to record about this firing. Players do not see it.'),
    speaker: field(
      'Speaker',
      'Who the text is attributed to, such as the bronze sentinel. Leave it empty for no one.',
    ),
    name: field('Trigger name', "Your label for the trigger. Players don't see it."),
  },
  add_journal_entry: {
    text: field('Entry', 'The line to add, as the players will read it.'),
    speaker: field('Speaker', 'Who speaks the line, as the players will read it. Leave it empty for no one.'),
  },
  record_note: {
    text: field('Note', 'The note to record. Players do not see it, and it changes nothing in the game.'),
  },
  activate_quest: { quest_id: field('Quest', 'Which quest to put into play.') },
  reveal_objective: {
    quest_id: field('Quest', 'The quest the objective belongs to. It has to be active.'),
    objective_id: field('Objective', 'Which hidden objective to show the players.'),
  },
  complete_objective: {
    quest_id: field('Quest', 'The quest the objective belongs to. It has to be active.'),
    objective_id: field(
      'Objective',
      'Which objective is done. A hidden objective is revealed as it completes.',
    ),
  },
  complete_quest: {
    quest_id: field('Quest', 'Which active quest to complete. You decide whether the objectives are done.'),
    grant_rewards: field('Pay the rewards', "Also give the party the quest's rewards from the adventure."),
  },
  fail_quest: { quest_id: field('Quest', 'Which active quest to fail.') },
  end_encounter: {
    outcome: field(
      'How it ended',
      'Parley if the party and monsters came to terms. Departed if the party walked away.',
    ),
  },
  remove_item: {
    character_id: field('Carrier', 'The member who loses the item.'),
    item_id: field('Item', 'Which item to take.'),
    quantity: field('Quantity', 'How many units of an ordinary item. It has to be 1 for a magic item.'),
  },
  remove_coins: {
    character_id: field('Payer', 'The member whose purse pays.'),
    coins: field(
      'Coins',
      'The coins to take, by kind. The purse needs at least this many of each. Set this or a value, not both.',
    ),
    value_cp: field(
      'Value in copper pieces',
      'A price the member pays from any coins they carry, with change. Set this or coins, not both.',
    ),
  },
  set_carrying_treasure: {
    character_id: field('Member', 'The member the judgment is about.'),
    carrying: field(
      'Carrying treasure',
      'Whether the member carries a significant amount of treasure, which slows them only under basic encumbrance.',
    ),
  },
  add_member: {
    character: field(
      'Character',
      'The character joining the party, with no active conditions or items from another game.',
    ),
  },
  remove_member: {
    character_id: field(
      'Member',
      'The member who leaves. They can be alive, dead, asleep, or turned to stone.',
    ),
    give_to: field(
      'Give belongings to',
      'Choose a party member to receive their gear and coins, or leave blank to discard them.',
    ),
  },
  damage_member: {
    character_id: field('Member', 'The member who takes the damage.'),
    amount: field('Damage', 'The hit points of damage to deal.'),
    amount_dice: field('Dice', 'The damage to roll, such as 2d6.'),
    element: field(
      'Element',
      'The kind of damage, such as fire or acid. Leave it empty for a blow or a fall.',
    ),
    destructive: field(
      'Destroys belongings',
      "A kill destroys what the member carried, as a dragon's breath does.",
    ),
  },
  heal_member: {
    character_id: field('Member', 'The member who heals.'),
    amount: field('Hit points', 'The hit points to restore.'),
    amount_dice: field('Dice', 'The hit points to roll, such as 1d6+1.'),
    healing_source: field(
      'Kind of healing',
      'Magical healing, such as a potion or a spell, or natural healing from rest.',
    ),
  },
  grant_valuable: {
    character_id: field('Member', 'The member who receives the valuable.'),
    kind: field('Kind', 'A gem or a piece of jewellery.'),
    name: field('Name', 'Leave it empty to name it by its kind.'),
    phrase: field('Phrase', 'How it reads in a sentence, such as a black pearl.'),
    value_gp: field('Value in gold pieces', 'Leave it empty to roll the value.'),
    weight_coins: field('Weight in coins', 'Leave it empty for the usual weight.'),
    id: field('ID', 'The ID that triggers and conditions name it by. Leave it empty for none.'),
  },
  set_group_morale: {
    group_id: field('Group', 'The monster group to rule on.'),
    score: field('Morale', 'The score the group checks morale against. Leave it empty to clear your ruling.'),
  },
  set_member_condition: {
    character_id: field('Member', 'The member who gains the condition.'),
    condition: field('Condition', 'The condition to put on the member.'),
    rounds: field(
      'Rounds',
      'How many rounds the condition lasts. Leave it empty to keep it until you clear it.',
    ),
  },
  clear_member_condition: {
    character_id: field('Member', 'The member whose condition ends.'),
    condition: field('Condition', 'The condition you set, which ends now.'),
  },
  resolve_area: {
    dungeon_id: field('Dungeon', 'The dungeon the room is in. It need not be the one the party is in.'),
    level_number: field('Level', 'The level of the dungeon, counting from 1.'),
    area_id: field('Room', 'The room whose monsters leave.'),
  },
  set_hidden_state: {
    dungeon_id: field(
      'Dungeon',
      'The dungeon the hidden thing is in. It need not be the one the party is in.',
    ),
    level_number: field('Level', 'The level of the dungeon, counting from 1.'),
    feature_id: field('Treasure', 'The hidden treasure. Leave it empty to choose a way by its cell.'),
    x: field('Column', "The column of the hidden way's cell."),
    y: field('Row', "The row of the hidden way's cell."),
    side: field('Side of the cell', 'For a hidden passage, which side of the cell it is on.'),
    found: field('Found', 'Found shows it to the party. Not found hides it again.'),
  },
  increment_flag: {
    key: field('Flag name', 'The flag that holds the count. A flag that was never set counts from 0.'),
    by: field('Add', 'How much to add to the count.'),
  },
  offer_retainer: {
    character_id: field('Employer', 'The player character who makes the offer.'),
    applicant_id: field('Person for hire', 'Who gets the offer.'),
    wage_cp_per_day: field('Wage', 'Copper pieces a day.'),
    treasure_share_pct: field('Share of treasure', "A percentage of a player character's share."),
  },
  settle_retainers: {
    bonuses: field('Bonuses', 'Extra pay for any of the retainers.'),
  },
  dismiss_retainer: {
    member_id: field('Retainer', 'Who leaves the party.'),
  },
  promote_retainer: {
    member_id: field('Retainer', 'Who becomes a player character.'),
  },
  take_control: {
    member_id: field('Companion', 'Who you hand over.'),
    character_id: field('Takes orders from', 'The player character who gives the orders from now on.'),
  },
  choose_class: {
    character_id: field('Member', 'The normal human who takes a class.'),
    class_id: field('Class', 'The class they take.'),
    spell_ids: field('First spell', 'What a new magic-user has in their spell book.'),
  },
  set_retainer: {
    member_id: field('Member', 'Who the terms are for.'),
    employer_id: field(
      'Employer',
      'The player character they work for. Leave it empty to keep the employer they have.',
    ),
    loyalty: field('Loyalty', 'The score they check against. Leave it empty to keep it.'),
    wage_cp_per_day: field('Wage', 'Copper pieces a day. Leave it empty to keep it.'),
    treasure_share_pct: field(
      'Share of treasure',
      "A percentage of a player character's share. Leave it empty to keep it.",
    ),
    xp_share_pct: field(
      'Share of experience',
      'The percentage of each award they keep. Leave it empty to keep it.',
    ),
    owed_cp: field('Owed', 'Copper pieces the party owes them now. Leave it empty to keep it.'),
    deserting: field('Deserting', "Whether they're running away from the party."),
  },
  make_player_character: {
    member_id: field('Member', 'Who becomes a player character. The party no longer owes them anything.'),
  },
  grant_control: {
    member_id: field('Member', 'The companion or retainer to give control of.'),
    character_id: field(
      'Takes orders from',
      'The player character who gives the orders. For a retainer, choose their employer.',
    ),
  },
  revoke_control: {
    member_id: field('Member', 'The companion or retainer to take control of.'),
  },
  check_loyalty: {
    member_id: field('Retainer', 'Who makes the check.'),
    modifier: field(
      'Modifier',
      'Added to their loyalty for this check. A positive number makes it easier to pass.',
    ),
  },
  set_reputation: {
    character_id: field('Employer', 'The character whose reputation changes.'),
    reputation: field('Reputation', 'The modifier to their hiring rolls.'),
  },
  set_hiring_ill_will: {
    ill_will: field('Ill will', 'Whether every hiring roll in town takes a penalty.'),
  },
  join_party: {
    character_ref: field('Character', "The adventure's character who joins. Each can join only once."),
  },
  leave_party: {
    character_ref: field('Character', 'The companion who leaves. They keep their own gear.'),
  },
  hold_until_encounter_ends: {
    command: field('Change', 'What happens when the encounter ends.'),
  },
};

/** Text for the fields of a battle declaration, the entries of `resolve_battle_round.declarations`. */
export const DECLARATION_FIELD_TEXT: Record<string, FieldText> = {
  character_id: field('Member', 'Whose action this is.'),
  action: field('Action', 'What this member does this round.'),
  target_group_id: field('Target group', 'Which monster group the action is aimed at.'),
  weapon_id: field('Weapon', 'Choose which wielded weapon to use, or leave blank for your primary weapon.'),
  spell_id: field('Spell', 'Which spell to cast.'),
  spell_mode: field('Spell mode', "Which of the spell's uses to cast."),
  reversed: field('Reversed form', 'Cast the reversed form of the spell.'),
  targets: field(
    'Targets',
    'Who the spell, potion, item, or staff is for. Leave it empty for a spell aimed at a whole group.',
  ),
  move: field('Move', 'How this member moves this round.'),
  replacement_id: field(
    'Trade places with',
    'A member to trade marching-order places with, for a fighting withdrawal or retreat made alone.',
  ),
  item_id: field(
    'Item',
    'The magic item to use, the splash weapon to throw, the item to hand over, or the weapon or shield to ready.',
  ),
  gaze_defense: field(
    'Guard against a gaze',
    "Avert your eyes or use a mirror to avoid a monster's gaze, with an attack penalty.",
  ),
  ammunition_id: field(
    'Ammunition',
    'The arrows, bolts, or stones to shoot. Leave it empty to shoot plain ammunition.',
  ),
  back_stab: field(
    'Back-stab',
    "Strike a monster that hasn't noticed the thief, after the party surprises the monsters or from hiding.",
  ),
};

/** Text for the fields of a declared action, the entries of `declare_tactical_round.declarations`. */
export const TACTICAL_DECLARATION_FIELD_TEXT: Record<string, FieldText> = {
  character_id: field('Member', 'Who declares.'),
  move: field('Movement in melee', 'A fighting withdrawal or a retreat from an enemy beside this member.'),
  weapon_id: field(
    'Weapon',
    'A slow weapon, such as a two-handed sword, that this member attacks with this round.',
  ),
  spell_id: field('Spell', 'The spell this member casts this round, from memory or from the scroll.'),
  reversed: field('Reversed form', "Cast the spell's reversed form."),
  item_id: field('Scroll', 'The scroll this member reads this round.'),
  gaze_defense: field(
    'Guard against a gaze',
    "Avert your eyes or use a mirror against a monster's gaze this round.",
  ),
};

/** Text for the fields of an action, the `action` of `take_tactical_action`. */
export const TACTICAL_ACTION_FIELD_TEXT: Record<string, FieldText> = {
  character_id: field('Who acts', 'The party member who acts.'),
  action: field('Action', 'What the member does. Taking it ends their turn.'),
  targets: field('Targets', 'Who the action is aimed at.'),
  weapon_id: field('Weapon', 'Leave it blank to use the first wielded weapon that reaches the target.'),
  ammunition_id: field(
    'Ammunition',
    'The arrows, bolts, or stones to shoot. Leave it empty to shoot plain ammunition.',
  ),
  back_stab: field('Back-stab', "Strike a monster that hasn't noticed the thief."),
  door_side: field('Door', "Which side of the member's square the door is on."),
  spell_id: field('Spell', 'The spell the member declared for this round.'),
  spell_mode: field('Spell mode', "Which of the spell's uses to cast."),
  reversed: field('Reversed form', 'Cast the reversed form of the spell.'),
  item_id: field('Item', 'The item to use, hand over, or ready.'),
  aim: field('Aim', 'The square the area is centred on, or the square a cone points toward.'),
  toward: field('Toward', 'For a line, a second square it runs toward.'),
};

/** Text for the fields of a supplied battlefield, the `battlefield` of `set_battlefield`. */
export const BATTLEFIELD_FIELD_TEXT: Record<string, FieldText> = {
  width: field('Width', 'How many squares from west to east.'),
  height: field('Height', 'How many squares from north to south.'),
  origin: field('Northwest corner', "The column and row of the map's northwest square."),
  blocked: field('Solid squares', 'Squares nobody can enter or see through, such as pillars.'),
  walls: field('Walls', 'Edges between squares that block movement and sight. A closed door is a wall.'),
  exits: field('Exits', 'Edges a combatant crosses to leave the battle.'),
};

/** Text for the fields of a party location (`place_party.location`). */
export const LOCATION_FIELD_TEXT: Record<string, FieldText> = {
  kind: field('Place', 'Town, the wilderness, or a dungeon cell.'),
  town_id: field('Town', 'Which town on the map.'),
  dungeon_id: field('Dungeon', 'Which dungeon.'),
  level_number: field('Level', 'Which level, counting from 1.'),
  position: field('Cell', 'The column and row of the cell.'),
  facing: field('Facing', 'The direction the party faces.'),
};

/** Text for the fields of a memorized spell (`prepare_spells.selections`). */
export const SELECTION_FIELD_TEXT: Record<string, FieldText> = {
  spell_id: field('Spell', 'Which spell to memorize.'),
  reversed: field(
    'Reversed form',
    'Memorize the reversed form. Only arcane casters choose this when memorizing.',
  ),
};

/** Text for the coin fields (`coins.pp` and the rest). */
export const COIN_FIELD_TEXT: Record<string, FieldText> = {
  pp: field('Platinum pieces', 'Each is worth 5 gold pieces.'),
  gp: field('Gold pieces', 'The standard coin.'),
  ep: field('Electrum pieces', 'Each is worth half a gold piece.'),
  sp: field('Silver pieces', 'Ten make a gold piece.'),
  cp: field('Copper pieces', 'A hundred make a gold piece.'),
};

/** The text for the fields of an object field of a command, by command and then by the object field's name. */
const NESTED_FIELD_TEXT: Record<string, Record<string, Record<string, FieldText>>> = {
  take_tactical_action: { action: TACTICAL_ACTION_FIELD_TEXT },
  set_battlefield: { battlefield: BATTLEFIELD_FIELD_TEXT },
};

/**
 * Label and help text for one field of a command. Fields that no table lists read as their own words.
 *
 * @param command - The command's type.
 * @param fieldName - The field's name.
 * @param parent - The name of the object field that holds this field, such as `action` for the `character_id` of
 * `take_tactical_action`'s `action`. A field of an object takes the text the command keeps for that object first.
 */
export function commandFieldText(command: string, fieldName: string, parent?: string | null): FieldText {
  const nested = parent == null ? undefined : NESTED_FIELD_TEXT[command]?.[parent];
  if (nested && Object.hasOwn(nested, fieldName)) {
    const text = nested[fieldName];
    if (text) return text;
  }
  const specific = COMMAND_FIELD_TEXT[command];
  if (specific && Object.hasOwn(specific, fieldName))
    return specific[fieldName] ?? DEFAULT_FIELD_TEXT[fieldName] ?? fallbackField(fieldName);
  if (Object.hasOwn(DEFAULT_FIELD_TEXT, fieldName))
    return DEFAULT_FIELD_TEXT[fieldName] ?? fallbackField(fieldName);
  return fallbackField(fieldName);
}

/** Labels and help for the fields of one bonus in `settle_retainers`. */
export const BONUS_FIELD_TEXT: Record<string, FieldText> = {
  member_id: field('Retainer', 'Who gets the bonus.'),
  bonus_cp: field('Bonus', "Copper pieces, on top of what they're owed."),
};

/**
 * The labels of the two numbers of a square on a grid: how far across, then how far down. They are the labels of
 * the default `x` and `y` fields, so every form says the same words.
 */
export function squareAxisLabels(): [column: string, row: string] {
  return [commandFieldText('', 'x').label, commandFieldText('', 'y').label];
}

function fallbackField(name: string): FieldText {
  const words = capitalizeFirst(prettifyId(name));
  return { label: words, help: `${words}.` };
}

/** True when a command has text for a field, either its own or the default. */
export function hasCommandFieldText(command: string, fieldName: string): boolean {
  return (
    Boolean(COMMAND_FIELD_TEXT[command] && Object.hasOwn(COMMAND_FIELD_TEXT[command], fieldName)) ||
    Object.hasOwn(DEFAULT_FIELD_TEXT, fieldName)
  );
}

const PARTY_KINDS: Record<string, string> = { basic: 'Basic (low level)', expert: 'Expert (higher level)' };
const DROP_OPTIONS: Record<string, string> = { none: 'Nothing', treasure: 'Treasure', food: 'Food' };
const GAZE_OPTIONS: Record<string, string> = { avert_eyes: 'Avert eyes', mirror: 'Use a mirror' };
const EXCHANGE_TARGETS: Record<string, string> = {
  fewest: 'Fewest coins',
  pp: 'Platinum',
  gp: 'Gold',
  ep: 'Electrum',
  sp: 'Silver',
  cp: 'Copper',
};
const ON_SAVE: Record<string, string> = { negates: 'Negates the effect', half: 'Halves the effect' };

/** Label for one allowed value of an enumerated field, such as `night` for the `kind` of `rest`. */
export function commandFieldOptionLabel(command: string, fieldName: string, value: string): string {
  switch (fieldName) {
    case 'direction':
    case 'facing':
    case 'side':
    case 'door_side':
      return directionLabel(value);
    case 'condition':
      return conditionLabel(value);
    case 'stance':
      return stanceLabel(value);
    case 'kind':
      if (command === 'rest') return restKindLabel(value);
      if (command === 'search') return searchKindLabel(value);
      return capitalizeFirst(prettifyId(value));
    case 'into':
    case 'denomination':
      return EXCHANGE_TARGETS[value] ?? capitalizeFirst(prettifyId(value));
    case 'drop':
      return DROP_OPTIONS[value] ?? capitalizeFirst(prettifyId(value));
    case 'service':
      return healingServiceLabel(value);
    case 'outcome':
      return encounterOutcomeLabel(value);
    case 'party_kind':
      return PARTY_KINDS[value] ?? capitalizeFirst(prettifyId(value));
    case 'unit':
      return timeUnitLabel(value);
    case 'action':
      return battleActionLabel(value);
    case 'move':
      return battleMoveLabel(value);
    case 'gaze_defense':
      return GAZE_OPTIONS[value] ?? capitalizeFirst(prettifyId(value));
    case 'command':
      // The command that `hold_until_encounter_ends` holds, by its type.
      return commandInfo(value).label;
    case 'on_save':
      return ON_SAVE[value] ?? capitalizeFirst(prettifyId(value));
    default:
      return capitalizeFirst(prettifyId(value));
  }
}
