/** The groups of exploring commands that the action bar, the map, and the scene panel handle themselves. */

/**
 * The commands that this bar, the map, the scene panel, the party panel, and the character sheet give their own
 * controls, so the bar's "Other" menu leaves them out. `choose_class`, `promote_retainer`, and `take_control` belong to one
 * person of the party, and the panel and the sheet offer each only for someone bxapi accepts it for.
 */
export const CUSTOM_COMMANDS: ReadonlySet<string> = new Set([
  'move_party',
  'turn_party',
  'open_door',
  'close_door',
  'force_door',
  'wedge_door',
  'listen_at_door',
  'pick_lock',
  'search',
  'inspect_treasure',
  'remove_treasure_trap',
  'take_treasure',
  'use_feature',
  'light_source',
  'extinguish_source',
  'rest',
  'use_stairs',
  'travel_to_town',
  'leave_dungeon',
  // On the map of the country, the bar and the hex have these.
  'travel',
  'set_out',
  'enter_town',
  'enter_dungeon',
  // The rescue of a fallen party has it, and the server refuses it anywhere else.
  'leave_adventure',
  'choose_class',
  'promote_retainer',
  'take_control',
  // The party column sets the order and the width.
  'reorder_party',
  'set_party_columns',
  // Each calm group's row has its button, so a room with no group offers none.
  'approach',
]);

/** Commands the character sheet handles, which the bar's "Other" menu opens the sheet for. */
export const SHEET_COMMANDS: ReadonlySet<string> = new Set([
  'drop_items',
  'give_items',
  'equip_item',
  'unequip_item',
]);
