/**
 * Turns what bxapi reports about a character into one shape the sheet draws from: a party member's sheet in the
 * player view (`MemberView`), or a stored character with its derived values (`StoredCharacter`). Every number
 * here is bxapi's. The functions only rename fields and read the inventory's JSON.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import type { PlayerView, RefereeState, StoredCharacter } from '@bxvtt/shared/protocol';
import {
  capitalizeFirst,
  emptyContext,
  itemLabel,
  joinList,
  magicItemTemplateName,
  classCatalogName,
  classInLabel,
  classLabel,
  pluralize,
  resolveItemNoun,
  saveVersus,
  signed,
  type TextContext,
} from '@bxvtt/shared/text';
import { memberClassName, type ClassDetail } from '@/app';

/** Coins by denomination. */
export interface Purse {
  pp: number;
  gp: number;
  ep: number;
  sp: number;
  cp: number;
}

/** Where an item sits. */
export type ItemSlot = 'pack' | 'armour' | 'shield' | 'wielded' | 'ring';

/** One thing a character carries, named for the player and with the ID that commands take. */
export interface InventoryEntry {
  /** A key for React lists, unique within the inventory. */
  key: string;
  /** The ID that `equip_item`, `give_items`, `drop_items`, and `use_item` take. */
  commandId: string;
  kind: 'item' | 'magic' | 'valuable';
  /** The item label to show, without a leading article (such as `Chainmail` or `Potion`). */
  name: string;
  /** What one unit is called in the plural, for a count control: "torches". */
  units: string;
  quantity: number;
  slot: ItemSlot;
  /** `weapon`, `armour`, `gear`, or `ammunition` for a mundane item. */
  itemType: string | null;
  /** The catalog ID to look details up with: an equipment ID, or an identified magic item's template. */
  catalogId: string | null;
  /** The mundane item's template as the view serializes it, for damage, armour class, and weight. */
  template: Record<string, unknown> | null;
  identified: boolean;
  /** Whether the view reports a cursed item, which stays true after *remove curse* frees its bearer. */
  cursed: boolean;
  /** Whether the curse holds the bearer now, so the member can't put the item down or away (`stuck`). */
  stuck: boolean;
  /** The catalog IDs of the weapons that shoot an ammunition stack, from the view's `fired_by`. Empty otherwise. */
  firedBy: string[];
  /** Weapon qualities, such as `melee` or `missile`, when the view gives them. */
  qualities: string[];
  /** A gem's or jewel's value in gold pieces. */
  valueGp: number | null;
  /**
   * The spell IDs left on an identified spell scroll, in the order a read takes them, with a spell once for each
   * time it's on the scroll. `null` for anything else, an unidentified scroll and a scroll with no spells included.
   */
  spells: string[] | null;
}

/** A character's inventory, sorted by where each thing sits. */
export interface InventoryModel {
  armour: InventoryEntry | null;
  shield: InventoryEntry | null;
  wielded: InventoryEntry[];
  rings: InventoryEntry[];
  pack: InventoryEntry[];
  valuables: InventoryEntry[];
  purse: Purse;
}

/** Everything the sheet draws. */
export interface SheetModel {
  name: string;
  classId: string;
  /** The class as the table reads it, such as `Fighter`. */
  className: string;
  race: string;
  level: number;
  title: string | null;
  alignment: string;
  xp: number;
  /** The experience the next level needs, `null` at the class's last level, `undefined` when unknown. */
  xpNextLevel: number | null | undefined;
  /** The experience bonus or penalty, as a percentage, when bxapi reports it. */
  xpModifierPct: number | null;
  scores: Record<string, number>;
  /** The STR the rules use, when an item sets it. */
  effectiveStrength: number | null;
  /** What the scores do, or `null` when bxapi doesn't report it. */
  modifiers: {
    melee: number;
    openDoors: number;
    missile: number;
    initiative: number;
    hitPoints: number;
    magicSave: number;
    reactions: number;
  } | null;
  saves: Record<string, number>;
  /** `null`, as the armour class can be, when bxapi doesn't report it. */
  thac0: number | null;
  attackBonus: number | null;
  armourClass: number | null;
  armourClassAscending: number | null;
  currentHp: number;
  maxHp: number;
  conditions: string[];
  /** Feet per exploration turn, when the session reports it. */
  movementFeet: number | null;
  /** Feet per round in an encounter or battle, when the session reports it. */
  encounterFeet: number | null;
  languages: string[];
  thiefSkills: Record<string, number>;
  spellBook: string[];
  memorized: Array<{ spellId: string; reversed: boolean }>;
  inventory: InventoryModel;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

function readPurse(value: unknown): Purse {
  const purse = isRecord(value) ? value : {};
  return { pp: num(purse.pp), gp: num(purse.gp), ep: num(purse.ep), sp: num(purse.sp), cp: num(purse.cp) };
}

function qualitiesOf(record: Record<string, unknown>, template: Record<string, unknown> | null): string[] {
  const direct = record.qualities;
  if (Array.isArray(direct)) return direct.filter((q): q is string => typeof q === 'string');
  const own = template?.qualities;
  if (Array.isArray(own)) return own.filter((q): q is string => typeof q === 'string');
  const combat = template?.combat;
  if (isRecord(combat) && Array.isArray(combat.qualities)) {
    return combat.qualities.filter((q): q is string => typeof q === 'string');
  }
  return [];
}

function stripIndefinite(text: string): string {
  return text.replace(/^(a|an|some)\s+/i, '');
}

/**
 * Reads one serialized inventory entry.
 *
 * @param value - The entry from the view or the stored character.
 * @param slot - Where it sits.
 * @param index - Its position, for a unique key.
 * @param ctx - Names for IDs.
 */
export function readEntry(
  value: unknown,
  slot: ItemSlot,
  index: number,
  ctx: TextContext = emptyContext(),
): InventoryEntry | null {
  if (!isRecord(value)) return null;
  const quantity = Math.max(1, num(value.quantity, 1));
  if (value.instance_type === 'magic_item') {
    const instanceId = str(value.instance_id) ?? `magic-${slot}-${index}`;
    const templateId = str(value.template_id);
    const identified = value.identified !== false && str(value.display) === null;
    const masked = str(value.display);
    const shown = stripIndefinite(
      str(value.name) ??
        (identified && templateId ? magicItemTemplateName(templateId) : undefined) ??
        masked ??
        'magic item',
    );
    return {
      key: `${slot}:${instanceId}`,
      commandId: instanceId,
      kind: 'magic',
      name: capitalizeFirst(shown),
      units: quantity > 1 ? pluralize(shown) : shown,
      quantity,
      slot,
      itemType: null,
      catalogId: identified ? templateId : null,
      template: null,
      identified,
      cursed: value.cursed === true,
      // A view from before osrlib 2.19.0 has no `stuck`, and its `cursed` meant a curse the party had revealed.
      stuck: typeof value.stuck === 'boolean' ? value.stuck : value.cursed === true,
      firedBy: strings(value.fired_by),
      qualities: qualitiesOf(value, null),
      valueGp: null,
      spells: Array.isArray(value.spells)
        ? value.spells.filter((id): id is string => typeof id === 'string')
        : null,
    };
  }
  if (value.instance_type === 'valuable') {
    const instanceId = str(value.instance_id) ?? `valuable-${index}`;
    const kind = str(value.kind);
    // A name shows as `valuable_names` writes it. A piece with no name shows its kind.
    const rawName = str(value.name) ?? (kind === 'jewellery' ? 'Jewellery' : 'Gem');
    return {
      key: `${slot}:${instanceId}`,
      commandId: instanceId,
      kind: 'valuable',
      name: rawName,
      units: rawName.toLowerCase(),
      quantity: 1,
      slot,
      itemType: kind,
      catalogId: null,
      template: null,
      identified: true,
      cursed: false,
      stuck: false,
      firedBy: [],
      qualities: [],
      valueGp: typeof value.value_gp === 'number' ? value.value_gp : null,
      spells: null,
    };
  }
  const template = isRecord(value.template) ? value.template : null;
  const id = str(template?.id) ?? str(value.template_id) ?? str(value.id);
  if (id === null) return null;
  const noun = resolveItemNoun(id, ctx, { name: str(template?.name) ?? undefined });
  return {
    units: noun.many,
    key: `${slot}:${id}:${index}`,
    commandId: id,
    kind: 'item',
    name: itemLabel(noun, quantity),
    quantity,
    slot,
    itemType: str(template?.item_type),
    catalogId: id,
    template,
    identified: true,
    cursed: false,
    stuck: false,
    firedBy: strings(template?.fired_by),
    qualities: qualitiesOf(value, template),
    valueGp: null,
    spells: null,
  };
}

/** A JSON text of a value with its object keys sorted, so two equal values give the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Merges the stacks of one mundane item into one entry with the total quantity, in the place of the first stack.
 * Only stacks that the view shows as equal in every field but `quantity` merge, so two stacks the engine could
 * tell apart keep their own rows. A magic item, a gem, or a piece of jewellery has its own instance ID and never
 * merges.
 *
 * @param values - The serialized entries of one slot, such as `inventory.items`.
 */
export function mergeStacks(values: readonly unknown[]): unknown[] {
  const merged: unknown[] = [];
  const byShape = new Map<string, number>();
  for (const value of values) {
    if (!isRecord(value) || value.instance_type !== 'item') {
      merged.push(value);
      continue;
    }
    const { quantity, ...rest } = value;
    const shape = canonical(rest);
    const at = byShape.get(shape);
    const existing = at === undefined ? undefined : merged[at];
    if (at === undefined || !isRecord(existing)) {
      byShape.set(shape, merged.length);
      merged.push({ ...value, quantity: Math.max(1, num(quantity, 1)) });
    } else {
      merged[at] = { ...existing, quantity: num(existing.quantity, 1) + Math.max(1, num(quantity, 1)) };
    }
  }
  return merged;
}

/**
 * Reads a serialized inventory, from the player view or a stored character.
 *
 * @param raw - The inventory.
 * @param ctx - Names for IDs.
 */
export function readInventory(raw: unknown, ctx: TextContext = emptyContext()): InventoryModel {
  const inv = isRecord(raw) ? raw : {};
  const list = (value: unknown, slot: ItemSlot) => {
    const keys = new Set<string>();
    return mergeStacks(Array.isArray(value) ? value : [])
      .map((entry, index) => readEntry(entry, slot, index, ctx))
      .filter((entry): entry is InventoryEntry => entry !== null)
      .map((entry) => {
        // A merged mundane item is keyed by its catalog ID. Two stacks of one item that didn't merge keep the
        // positional key for the second.
        if (entry.kind !== 'item') return entry;
        const key = `${slot}:${entry.commandId}`;
        if (keys.has(key)) return entry;
        keys.add(key);
        return { ...entry, key };
      });
  };
  return {
    armour: readEntry(inv.worn_armour, 'armour', 0, ctx),
    shield: readEntry(inv.shield, 'shield', 0, ctx),
    wielded: list(inv.wielded, 'wielded'),
    rings: list(inv.rings, 'ring'),
    pack: list(inv.items, 'pack'),
    valuables: list(inv.valuables, 'pack'),
    purse: readPurse(inv.purse),
  };
}

/** Every equipped entry: armour, shield, weapons, and rings. */
export function equippedEntries(inventory: InventoryModel): InventoryEntry[] {
  return [
    ...(inventory.armour ? [inventory.armour] : []),
    ...(inventory.shield ? [inventory.shield] : []),
    ...inventory.wielded,
    ...inventory.rings,
  ];
}

function memorizedList(value: unknown): Array<{ spellId: string; reversed: boolean }> {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const spellId = str(entry.spell_id);
    return spellId ? [{ spellId, reversed: entry.reversed === true }] : [];
  });
}

/**
 * Each condition once. bxapi lists a condition once for every cause, such as a sleep spell and a referee's ruling
 * on the same member, and the member has the condition either way.
 */
export function uniqueConditions(conditions: readonly string[]): string[] {
  return [...new Set(conditions)];
}

/**
 * The condition that an effect's kind is named for, or `null` for any other effect. A trap's effect on a member is
 * `trap_` and the condition it gives, such as `trap_diseased`, and a monster's disease is `disease`.
 *
 * @param kind - The effect's kind, from the player view.
 */
export function effectCondition(kind: string): string | null {
  if (kind.startsWith('trap_')) return kind.slice('trap_'.length);
  return kind === 'disease' ? 'diseased' : null;
}

/**
 * The effects that say something beyond a condition the member already shows. bxapi lists an effect named for the
 * condition with a referee's ruling. A ruling with no end leaves a bare `asleep` effect that says nothing the
 * condition's chip doesn't, so it is left out. A ruling with `rounds` leaves `remaining_rounds`, and that effect
 * stays, because it is the only place the view says how long the condition lasts. An effect that a trap or a
 * monster's disease left counts as named for its condition too (`effectCondition`).
 */
export function effectsBesideConditions<E extends { kind: string; remaining_rounds?: number | null }>(
  effects: readonly E[],
  conditions: readonly string[],
): E[] {
  return effects.filter(
    (effect) =>
      !conditions.includes(effectCondition(effect.kind) ?? effect.kind) ||
      (effect.remaining_rounds ?? null) !== null,
  );
}

/**
 * What a lasting effect changes, one part for each thing, as the adventure's author set it. The sheet shows the parts
 * beside the member's numbers and adds nothing up, because bxapi counts them when it rolls.
 *
 * @param modifiers - The effect's `modifiers`, from the player view.
 */
export function effectParts(modifiers: PlayerView['effects'][number]['modifiers']): string[] {
  return modifiers.flatMap(({ kind, value, save_categories, element }) => {
    switch (kind) {
      case 'attack_bonus':
        return [`${signed(value)} to hit`];
      case 'damage_bonus':
        return [`${signed(value)} to damage`];
      case 'save_bonus': {
        const saves = [...save_categories.map(saveVersus), ...(element ? [element] : [])];
        return [`${signed(value)} to saving throws${saves.length > 0 ? ` against ${joinList(saves)}` : ''}`];
      }
      case 'ac_bonus':
        // A lower armour class is the better one.
        return [`Armour class ${value > 0 ? 'better' : 'worse'} by ${Math.abs(value)}`];
      case 'strength_set':
        return [`Strength ${value}`];
      default:
        // An author can lay no other kind.
        return [];
    }
  });
}

function conditionList(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).flatMap((entry) => {
    if (typeof entry === 'string') return [entry];
    if (isRecord(entry)) {
      const name = str(entry.condition) ?? str(entry.kind) ?? str(entry.name);
      return name ? [name] : [];
    }
    return [];
  });
}

/**
 * The sheet of a party member, from the player view.
 *
 * @param member - The member's sheet.
 * @param ctx - Names for IDs, such as the player view's `item_names`.
 */
export function sheetFromMember(member: MemberView, ctx?: TextContext): SheetModel {
  return {
    name: member.name,
    classId: member.class_id,
    className: memberClassName(member),
    race: member.race,
    level: member.level,
    title: member.title ?? null,
    alignment: member.alignment,
    xp: member.xp,
    xpNextLevel: member.xp_next_level ?? null,
    xpModifierPct: null,
    scores: member.scores,
    effectiveStrength:
      member.effective_strength !== 0 && member.effective_strength !== member.scores.str
        ? member.effective_strength
        : null,
    modifiers: {
      melee: member.melee_modifier,
      openDoors: member.open_doors_chance,
      missile: member.missile_modifier,
      initiative: member.initiative_modifier,
      hitPoints: member.hit_point_modifier,
      magicSave: member.magic_save_modifier,
      reactions: member.npc_reaction_modifier,
    },
    saves: member.saves,
    thac0: member.thac0,
    attackBonus: member.attack_bonus,
    armourClass: member.armour_class,
    armourClassAscending: member.armour_class_ascending,
    currentHp: member.current_hp,
    maxHp: member.max_hp,
    conditions: uniqueConditions(member.conditions),
    movementFeet: member.movement_rate_feet,
    encounterFeet: member.encounter_rate_feet,
    languages: member.languages,
    thiefSkills: member.thief_skills,
    spellBook: member.spell_book,
    memorized: memorizedList(member.memorized_spells),
    inventory: readInventory(member.inventory, ctx),
  };
}

/**
 * The sheet of a stored character, from its document and bxapi's derived values.
 *
 * @param stored - The stored character.
 * @param xpNextLevel - The experience the next level needs, from the class's progression, when known.
 */
export function sheetFromStored(stored: StoredCharacter, xpNextLevel?: number | null): SheetModel {
  const { character, derived } = stored;
  const saves: Record<string, number> = {};
  for (const [key, value] of Object.entries(derived.saves)) if (typeof value === 'number') saves[key] = value;
  return {
    name: character.name,
    classId: character.class_id,
    className: classLabel(character.class_id),
    race: character.race,
    level: character.level,
    title: derived.level_title,
    alignment: character.alignment,
    xp: character.xp,
    xpNextLevel,
    xpModifierPct: derived.xp_modifier_pct,
    scores: character.scores,
    effectiveStrength: null,
    modifiers: {
      melee: derived.melee_modifier,
      openDoors: derived.open_doors_chance,
      missile: derived.missile_modifier,
      initiative: derived.initiative_modifier,
      hitPoints: derived.hit_point_modifier,
      magicSave: derived.magic_save_modifier,
      reactions: derived.npc_reaction_modifier,
    },
    saves,
    thac0: derived.thac0,
    attackBonus: derived.attack_bonus,
    armourClass: derived.armour_class,
    armourClassAscending: derived.armour_class_ascending,
    currentHp: character.current_hp,
    maxHp: character.max_hp,
    conditions: uniqueConditions(conditionList(character.conditions)),
    movementFeet: null,
    encounterFeet: null,
    languages: derived.languages,
    thiefSkills: {},
    spellBook: character.spell_book,
    memorized: memorizedList(character.memorized_spells),
    inventory: readInventory(character.inventory),
  };
}

/**
 * The true sheet of a companion the referee controls, from the referee state. Show it only to a referee with the lens
 * on. The referee state has the character as the game keeps it, without the values bxapi works out from the armour and
 * the scores, so those are `null`. THAC0 and the saving throws come from the row of the class's printed table.
 *
 * @param member - The companion in `party.members` of the referee state.
 * @param progression - The class's level table, when it has loaded.
 * @param ctx - Names for IDs.
 */
export function sheetFromTruth(
  member: RefereeState['party']['members'][number],
  progression?: ClassDetail['progression'],
  ctx?: TextContext,
): SheetModel {
  const row = progression?.find((entry) => entry.level === member.level);
  const next = progression?.find((entry) => entry.level === member.level + 1);
  return {
    name: member.name,
    classId: member.class_id,
    className: classInLabel(
      member.custom_class?.name ?? classCatalogName(member.class_id) ?? classLabel(member.class_id),
    ),
    race: member.race,
    level: member.level,
    title: null,
    alignment: member.alignment,
    xp: member.xp,
    xpNextLevel: progression ? (next?.xp ?? null) : undefined,
    xpModifierPct: null,
    scores: member.scores,
    effectiveStrength: null,
    modifiers: null,
    saves: row ? { ...row.saves } : {},
    thac0: row?.thac0 ?? null,
    attackBonus: row?.attack_bonus ?? null,
    armourClass: null,
    armourClassAscending: null,
    currentHp: member.current_hp,
    maxHp: member.max_hp,
    conditions: uniqueConditions(conditionList(member.conditions)),
    movementFeet: null,
    encounterFeet: null,
    languages: [],
    thiefSkills: {},
    spellBook: member.spell_book,
    memorized: memorizedList(member.memorized_spells),
    inventory: readInventory(member.inventory, ctx),
  };
}
