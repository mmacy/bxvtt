/**
 * What the turn panel and the board offer from a member's turn preview besides moves and weapon attacks: magic and
 * items, doors, exits, bodies, handing an item over, and hiding. Nothing here decides what a member may do. An action
 * exists only when the preview lists it, and the area preview says what an aimed action covers and catches.
 */
import type {
  PlayerView,
  SpellModeView,
  TacticalBodyAttackOption,
  TacticalMagicOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import type { TacticalActionBody } from '@bxvtt/shared/protocol';
import {
  capitalizeFirst,
  describeRejection,
  entityName,
  itemNoun,
  spellFormName,
  stripArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { toParamMap } from '@/app/params';
import { spellUsages } from '@/app/spellUsages';
import { memberGear, type ActingMember, type ItemKind } from '../model';
import { ammunitionName, type Naming } from './model';
import { wantsTargets, usable, type Phase } from './tactics';

/** The text of a rejection, in the game's terms. */
export function why(
  rejection: { code: string; params?: Record<string, unknown> | undefined },
  ctx: TextContext,
): string {
  return describeRejection({ code: rejection.code, params: toParamMap(rejection.params) }, ctx);
}

/** The compass side as a word: `north`. */
export function sideWord(side: string): string {
  return side.toLowerCase();
}

// Magic -----------------------------------------------------------------------------------------------------

/** What a magic option is for the person, which is the verb of its button. */
export type MagicKind =
  'cast' | 'read' | 'use' | 'drink' | 'give_drink' | 'throw' | 'turn_undead' | 'wake' | 'give' | 'ready';

/** The kind of an item a member carries, or `null` for one the member's sheet doesn't list. */
export function itemKindOf(
  member: ActingMember | null | undefined,
  itemId: string | null | undefined,
  ctx: TextContext,
): ItemKind | null {
  if (!member || !itemId) return null;
  return memberGear(member, ctx).items.find((item) => item.id === itemId)?.kind ?? null;
}

/**
 * Reads what one magic option is. A potion that names other members is handed to one of them to drink, and a potion
 * with no target is drunk by the member.
 */
export function magicKind(option: TacticalMagicOption, kind: ItemKind | null): MagicKind {
  switch (option.action) {
    case 'cast':
      return 'cast';
    case 'turn_undead':
      return 'turn_undead';
    case 'wake':
      return 'wake';
    case 'give_item':
      return 'give';
    case 'ready_item':
      return 'ready';
    case 'use_item':
      if (option.spell_id || kind === 'scroll') return 'read';
      if (kind === 'potion') return option.targets.length > 0 ? 'give_drink' : 'drink';
      if (kind === 'splash') return 'throw';
      return 'use';
  }
}

/** The name of an item for a button: `torch`, `potion of healing`. */
export function itemLabel(itemId: string, ctx: TextContext): string {
  return itemNoun(itemId, ctx);
}

/** One button's worth of magic: an action that has one option, or several modes of one spell or scroll. */
export interface MagicGroup {
  kind: MagicKind;
  /** The first option, which names the spell or the item. */
  option: TacticalMagicOption;
  /** Every option of the group, in the order the preview lists them. A group with several is a menu of modes. */
  options: TacticalMagicOption[];
}

/**
 * Groups the preview's magic options into buttons: a cast of a spell with several usages is one menu, and so is the
 * read of a scroll. Handing an item over, waking a sleeper, and readying an item are left to the other actions.
 *
 * @param kinds - The kind of each option's item, from the member's pack.
 */
export function magicGroups(
  magic: readonly TacticalMagicOption[],
  kindOf: (option: TacticalMagicOption) => ItemKind | null,
): MagicGroup[] {
  const groups: MagicGroup[] = [];
  const index = new Map<string, MagicGroup>();
  for (const option of magic) {
    const kind = magicKind(option, kindOf(option));
    if (kind === 'give' || kind === 'wake' || kind === 'ready') continue;
    const key = [kind, option.item_id ?? '', option.spell_id ?? '', option.reversed ? 'r' : ''].join(':');
    const group = index.get(key);
    if (group) {
      group.options.push(option);
      continue;
    }
    const created: MagicGroup = { kind, option, options: [option] };
    index.set(key, created);
    groups.push(created);
  }
  return groups;
}

/** The options that hand an item over, each with the members it can go to. */
export function giveOptions(preview: TacticalTurnPreview): TacticalMagicOption[] {
  return preview.magic.filter((option) => option.action === 'give_item' && option.targets.length > 0);
}

/** The options that ready an item from the pack, one for each item, in the order the preview lists them. */
export function readyItemOptions(preview: TacticalTurnPreview): TacticalMagicOption[] {
  return preview.magic.filter((option) => option.action === 'ready_item');
}

/** The options that wake a sleeper, one for each sleeper. */
export function wakeTargets(preview: TacticalTurnPreview): { option: TacticalMagicOption; target: string }[] {
  return preview.magic
    .filter((option) => option.action === 'wake')
    .flatMap((option) => option.targets.map((target) => ({ option, target })));
}

/** What heads the choices that end a member's turn, in the turn panel and in a square's menu. */
export const ENDS_THE_TURN = 'Ends the turn';

/**
 * Whether the member can use a button of the turn panel that ends their turn: an attack or an action. bxapi ends the turn
 * after every accepted `take_tactical_action`. An exit doesn't count, because a monster that the member can't see can stop
 * them short of it with their turn still open. An action that the session refuses has a button with the reason, and it
 * doesn't count either.
 *
 * @param free - Whether readying is free, so the member's card offers it and it isn't an action.
 */
export function endsTurn(preview: TacticalTurnPreview, free: boolean): boolean {
  return (
    preview.can_hide ||
    [preview.attacks, preview.body_attacks, preview.doors].some((options) => options.length > 0) ||
    preview.magic.some((option) => {
      if (option.action === 'give_item' || option.action === 'wake') return option.targets.length > 0;
      if (option.rejection !== null && !startable(option)) return false;
      return option.action !== 'ready_item' || !free;
    })
  );
}

/** The spell or item a group names, as a button reads it: `Sleep`, `scroll of light`. */
export function magicName(group: MagicGroup, ctx: TextContext): string {
  if (group.kind === 'cast') return spellFormName(group.option.spell_id, group.option.reversed, ctx);
  if (group.kind === 'turn_undead') return '';
  return group.option.item_id ? itemLabel(group.option.item_id, ctx) : '';
}

/** The button's label for a group of options. */
export function groupLabel(group: MagicGroup, ctx: TextContext): string {
  const name = magicName(group, ctx);
  switch (group.kind) {
    case 'cast':
      return `Cast ${name}`;
    case 'read':
      return `Read ${name}`;
    case 'use':
      return `Use ${name}`;
    case 'drink':
      return `Drink ${name}`;
    case 'give_drink':
      return `Give ${name} to drink`;
    case 'throw':
      return `Throw ${name}`;
    case 'turn_undead':
      return 'Turn undead';
    case 'wake':
    case 'give':
    case 'ready':
      return name;
  }
}

/** The menu entry that names one mode of a spell: the usage's own name, such as "Blind a creature". */
export function modeLabel(
  option: TacticalMagicOption,
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
  ctx: TextContext,
): string {
  const usage = usageOf(option, view);
  if (usage) return usage.display_name;
  return option.spell_mode
    ? capitalizeFirst(option.spell_mode.replaceAll('_', ' '))
    : spellFormName(option.spell_id, option.reversed, ctx);
}

/** The usage of a spell that an option names, from the player view. */
export function usageOf(
  option: TacticalMagicOption,
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
): SpellModeView | undefined {
  if (!option.spell_id) return undefined;
  return spellUsages(view, option.spell_id, option.reversed).find((usage) => usage.key === option.spell_mode);
}

/** How an option takes its targets and its aim. */
export type PickPlan =
  | { kind: 'now' }
  | { kind: 'target' }
  | { kind: 'multi'; want: number | null; repeat: boolean }
  | { kind: 'aim'; rule: NonNullable<TacticalMagicOption['aim']> };

/**
 * Says what choosing a magic option starts: an aim for an area, a pick of several targets for a spell that takes
 * more than one, a pick of one target, or nothing, so the option acts at once.
 */
export function pickPlan(
  option: TacticalMagicOption,
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
): PickPlan {
  if (option.aim) return { kind: 'aim', rule: option.aim };
  const want = wantsTargets(option);
  const usage = usageOf(option, view);
  // A spell that wants one target is a single-target pick, whatever the option says.
  if (want === 1) return { kind: 'target' };
  if (want !== null || (usage?.targeting === 'up_to_n' && option.targets.length > 1)) {
    return { kind: 'multi', want, repeat: want !== null && usage?.one_target_per_missile !== false };
  }
  if (option.targets.length > 0) return { kind: 'target' };
  return { kind: 'now' };
}

/** The action of a magic option, as `take_tactical_action` and the area preview take it. */
export function magicAction(memberId: string, option: TacticalMagicOption): TacticalActionBody {
  return {
    character_id: memberId,
    action: option.action,
    ...(option.spell_id ? { spell_id: option.spell_id } : {}),
    ...(option.spell_mode ? { spell_mode: option.spell_mode } : {}),
    ...(option.reversed ? { reversed: true } : {}),
    ...(option.item_id ? { item_id: option.item_id } : {}),
  };
}

/** The phase an option of magic belongs to, and the verb that a confirmation names. */
export function magicVerb(kind: MagicKind): string {
  switch (kind) {
    case 'cast':
    case 'read':
      return 'Cast';
    case 'throw':
      return 'Throw';
    case 'turn_undead':
      return 'Turn';
    case 'ready':
      return 'Ready';
    case 'give':
      return 'Give';
    case 'wake':
      return 'Wake';
    default:
      return 'Use';
  }
}

/** The phase of a magic option: spells, which the party's turn reaches after movement and missile fire. */
export const MAGIC_PHASE: Phase = 'spells';

/** Whether a magic option is one the member can start now. */
export function startable(option: TacticalMagicOption): boolean {
  return usable(option);
}

/**
 * Whether a magic item the member carries is one the party hasn't identified, which a confirmation asks about before
 * the member uses it.
 */
export function isUnidentified(
  member: ActingMember | null | undefined,
  itemId: string | null | undefined,
): boolean {
  if (!member || !itemId) return false;
  const search = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false;
    const record = value as Record<string, unknown>;
    if (record['instance_id'] === itemId) return record['identified'] === false;
    return Object.values(record).some(search);
  };
  return search(member.inventory);
}

// Bodies, doors, exits --------------------------------------------------------------------------------------

/**
 * The label of a blow at a body in the turn panel's menu: `Torch on the troll's body`, or `Short bow on the troll's body,
 * arrows` for a weapon that fires several kinds of ammunition.
 *
 * @param naming - How the menu tells the blow from the others.
 */
export function bodyAttackLabel(
  attack: Pick<TacticalBodyAttackOption, 'target_id' | 'weapon_id' | 'ammunition_id'>,
  ctx: TextContext,
  naming: Naming = {},
): string {
  const noun = attack.weapon_id ? itemNoun(attack.weapon_id, ctx) : 'unarmed';
  const weapon = capitalizeFirst(naming.weaponNth ? `${naming.weaponNth} ${noun}` : noun);
  const blow = `${weapon} on ${possessiveBody(attack.target_id, ctx)}`;
  const stack = ammunitionName(attack, ctx, naming);
  return stack ? `${blow}, ${stack}` : blow;
}

/** `the troll's body`, or `Goblin 2's body` for a numbered monster. */
export function possessiveBody(targetId: string, ctx: TextContext): string {
  const named = entityName(targetId, ctx);
  const name = /^an? /i.test(named) ? `the ${stripArticle(named)}` : named;
  return `${name}${name.endsWith('s') ? "'" : "'s"} body`;
}

/** The label of a door button: `Open the north door`. */
export function doorLabel(door: { action: string; door_side: string }): string {
  return `${door.action === 'open_door' ? 'Open' : 'Close'} the ${sideWord(door.door_side)} door`;
}

/**
 * The label of an exit button: `Leave by the west exit`. A side with two or three doorways says which end each is
 * nearer: `Leave by the west exit (north)`.
 */
export function exitLabel(side: string, end: string | null = null): string {
  return `Leave by the ${sideWord(side)} exit${end === null ? '' : ` (${end})`}`;
}
