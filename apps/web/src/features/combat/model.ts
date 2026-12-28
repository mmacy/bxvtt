/**
 * Pure helpers that read the encounter view and the party's sheets to offer combat choices.
 *
 * Nothing here decides what the rules allow. The helpers read facts the view states (the wielded weapons'
 * qualities, and the encounter's `immobile` list) and turn them into the choices to offer a member. They never
 * judge whether an attack, a spell, or a touch reaches its target: bxapi's round preview judges each candidate at
 * each target, and each declaration once it's declared.
 */
import type {
  BattleDeclaration,
  EncounterGroupView,
  EncounterView,
  PlayerView,
  ReadyItemOption,
  SpellModeView,
} from '@bxvtt/shared/bxapi';
import type {
  DeclarationBody,
  DeclarationRefusal,
  DeclarationsState,
  RoundProjection,
} from '@bxvtt/shared/protocol';
import {
  battleActionLabel,
  capitalizeFirst,
  definiteItemList,
  describeRejection,
  encounterAudience,
  groupName,
  itemNoun,
  itemPhrase,
  joinList,
  memberName,
  monsterName,
  resolveItemNoun,
  spellName,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { spellUsages, toParamMap } from '@/app';
import type { ActingMember } from './companionSheet';

export { companionSheet, sheetOfCompanion, withClass, type ActingMember } from './companionSheet';

// Inventory ----------------------------------------------------------------------------------------------------

/** A weapon the member wields, as the inventory reports it. */
export interface WeaponInfo {
  /** The ID a declaration's `weapon_id` takes: a catalog ID, or a magic item's instance ID. */
  id: string;
  name: string;
  melee: boolean;
  missile: boolean;
  /** Whether the weapon has the `reload` quality. */
  reload: boolean;
  /**
   * Whether a missile attack throws the weapon rather than shooting from it: a weapon that is also a melee
   * weapon, such as a dagger or a spear, or a one-handed missile weapon that isn't a sling, such as a javelin.
   */
  thrown: boolean;
  /** Whether it's a gear item that works as a weapon, such as a torch, rather than a weapon. */
  improvised: boolean;
  /**
   * The catalog ID of the plain weapon: the weapon's own ID, or an enchanted weapon's `base_item_id`, which an
   * ammunition entry's `fired_by` names. `null` or absent when the inventory states none.
   */
  baseId?: string | null;
}

/** What an ammunition stack states about itself in the inventory. */
export interface AmmunitionFacts {
  /** The catalog IDs of the weapons that fire it, from `fired_by`. */
  firedBy: string[];
  /** What it's made of, from a plain stack's `template.material`, or `null` for an enchanted stack. */
  material: string | null;
  /** The name of two or more, such as "silver tipped arrows". */
  plural: string;
}

/** What kind of thing a carried item is, for offering it in a fight. */
export type ItemKind = 'potion' | 'scroll' | 'wand' | 'staff' | 'rod' | 'splash' | 'magic' | 'gear';

/** An item in a member's pack. */
export interface CarriedItem {
  /** The ID a declaration's `item_id` takes: a catalog ID, or a magic item's instance ID. */
  id: string;
  /** The display name: the masked name of an unidentified magic item, such as "a potion". */
  name: string;
  kind: ItemKind;
  quantity: number;
  magic: boolean;
  /** What the stack states as ammunition, for a stack whose `item_type` is `ammunition` or that has `fired_by`. */
  ammunition?: AmmunitionFacts;
  /** The spells left on an identified scroll, in the order a read takes them, from the entry's `spells`. */
  spells?: string[];
}

export interface MemberGear {
  wielded: WeaponInfo[];
  items: CarriedItem[];
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strings(value: unknown): string[] {
  return asArray(value).filter((v): v is string => typeof v === 'string');
}

function qualitiesOf(record: Json | null): string[] {
  return asArray(record?.qualities).filter((q): q is string => typeof q === 'string');
}

function isThrown(qualities: readonly string[]): boolean {
  if (!qualities.includes('missile')) return false;
  if (qualities.includes('melee')) return true;
  return !qualities.some((q) => q === 'two_handed' || q === 'reload' || q === 'blunt');
}

/** The kind of a magic item from its catalog ID or its masked display name. */
export function magicItemKind(templateId: string | null, display: string): ItemKind {
  const text = `${templateId ?? ''} ${display}`.toLowerCase();
  if (/potion/.test(text)) return 'potion';
  if (/scroll/.test(text)) return 'scroll';
  if (/wand/.test(text)) return 'wand';
  if (/staff/.test(text)) return 'staff';
  if (/\brod\b|rod_of/.test(text)) return 'rod';
  return 'magic';
}

/**
 * Reads the member's wielded weapons and carried items from the inventory that the player view reports.
 *
 * @param member - The member's sheet.
 * @param ctx - The text context, which names catalog items.
 */
export function memberGear(member: Pick<ActingMember, 'inventory'>, ctx: TextContext): MemberGear {
  const inventory = asRecord(member.inventory);
  const wielded: WeaponInfo[] = [];
  for (const entry of asArray(inventory?.wielded)) {
    const record = asRecord(entry);
    if (record === null) continue;
    if (record.instance_type === 'magic_item') {
      const id = asString(record.instance_id);
      if (id === null) continue;
      const qualities = qualitiesOf(record);
      wielded.push({
        id,
        name: asString(record.name) ?? asString(record.display) ?? 'a magic weapon',
        melee: qualities.includes('melee'),
        missile: qualities.includes('missile'),
        reload: qualities.includes('reload'),
        thrown: isThrown(qualities),
        improvised: false,
        baseId: asString(record.base_item_id),
      });
      continue;
    }
    const template = asRecord(record.template);
    const id = asString(template?.id);
    if (template === null || id === null) continue;
    // A weapon lists its qualities on the template. A gear item that works as a weapon, such as a torch,
    // lists them under `combat`.
    const combat = asRecord(template.combat);
    const qualities = qualitiesOf(template).length > 0 ? qualitiesOf(template) : qualitiesOf(combat);
    if (qualities.length === 0) continue;
    wielded.push({
      id,
      name: itemPhrase(resolveItemNoun(id, ctx, { name: asString(template.name) ?? undefined })),
      melee: qualities.includes('melee'),
      missile: qualities.includes('missile') && !qualities.includes('splash'),
      reload: qualities.includes('reload'),
      thrown: isThrown(qualities),
      improvised: asString(template.item_type) !== 'weapon',
      baseId: id,
    });
  }

  const items: CarriedItem[] = [];
  for (const entry of asArray(inventory?.items)) {
    const record = asRecord(entry);
    if (record === null) continue;
    const quantity = asNumber(record.quantity) ?? 1;
    if (record.instance_type === 'magic_item') {
      const id = asString(record.instance_id);
      if (id === null || quantity < 1) continue;
      const display = asString(record.name) ?? asString(record.display) ?? 'a magic item';
      const firedBy = strings(record.fired_by);
      const spells = strings(record.spells);
      items.push({
        id,
        name: display,
        kind: magicItemKind(asString(record.template_id), display),
        quantity,
        magic: true,
        ...(firedBy.length > 0
          ? {
              ammunition: {
                firedBy,
                material: null,
                plural: resolveItemNoun(id, ctx, { name: bareItem(display) }).many,
              },
            }
          : {}),
        ...(Array.isArray(record.spells) ? { spells } : {}),
      });
      continue;
    }
    const template = asRecord(record.template);
    const id = asString(template?.id);
    if (template === null || id === null) continue;
    // Two stacks of one catalog item, such as flasks of oil bought twice, are one choice: a declaration names the
    // item by its catalog ID.
    const stack = items.find((item) => !item.magic && item.id === id);
    if (stack) {
      stack.quantity += quantity;
      continue;
    }
    const splash = qualitiesOf(asRecord(template.combat)).includes('splash');
    const noun = resolveItemNoun(id, ctx, { name: asString(template.name) ?? undefined });
    items.push({
      id,
      name: noun.one,
      kind: splash ? 'splash' : 'gear',
      quantity,
      magic: false,
      ...(asString(template.item_type) === 'ammunition'
        ? {
            ammunition: {
              firedBy: strings(template.fired_by),
              material: asString(template.material),
              plural: asString(template.display_name_plural) ?? noun.many,
            },
          }
        : {}),
    });
  }
  return { wielded, items };
}

/** Whether the member carries an item with this catalog ID. */
export function carries(gear: MemberGear, itemId: string): boolean {
  return gear.items.some((item) => item.id === itemId);
}

/** The items a member can use in a fight with a `use_item` declaration. */
export function usableItems(gear: MemberGear): CarriedItem[] {
  return gear.items.filter((item) => item.kind !== 'gear' && item.kind !== 'magic');
}

// The encounter ------------------------------------------------------------------------------------------------

/**
 * The groups still in the fight: not fled, with someone alive, and not on the way to a grid outdoors, where nobody can
 * target them.
 */
export function liveGroups(encounter: EncounterView | null): EncounterGroupView[] {
  return (encounter?.groups ?? []).filter((group) => !group.fled && !group.approaching && group.count > 0);
}

/**
 * The member's distance to a group: the battle's per-member distance, or the group's distance outside battle. It runs
 * only for an abstract battle's declarations. A tactical battle has no per-member distance, and its group distance is
 * `null` while the party sees none of the group's monsters, such as when they're all invisible, so the fallback to 0
 * never shows there.
 */
export function memberDistance(group: EncounterGroupView, memberId: string): number {
  return group.member_distance_feet[memberId] ?? group.distance_feet ?? 0;
}

/** The nearest live group to a member, the first in the view's order on a tie. */
export function nearestGroup(encounter: EncounterView | null, memberId: string): EncounterGroupView | null {
  let best: EncounterGroupView | null = null;
  for (const group of liveGroups(encounter)) {
    if (best === null || memberDistance(group, memberId) < memberDistance(best, memberId)) best = group;
  }
  return best;
}

/** Whether the member is alive and able to act this round. */
export function isDeclarer(encounter: EncounterView | null, memberId: string): boolean {
  return encounter?.declarers.includes(memberId) ?? false;
}

/** How far apart two members stand on the range track, or `null` when either has no place. */
export function memberGap(encounter: EncounterView | null, a: string, b: string): number | null {
  const advances = encounter?.advance_feet ?? {};
  const first = advances[a];
  const second = advances[b];
  return first === undefined || second === undefined ? null : Math.abs(first - second);
}

// Ammunition ---------------------------------------------------------------------------------------------------

/** One kind of ammunition a shot can fire, as the Attack tab offers it. */
export interface AmmunitionKind {
  /**
   * The declaration's `ammunition_id`: `null` for the plain kind, which a shot fires when it names none, a plain
   * stack's catalog ID, or an enchanted stack's instance ID.
   */
  id: string | null;
  /** The ID of the stack or catalog entry, the plain kind's included. */
  itemId: string;
  /** The name of two or more, such as "silver tipped arrows". */
  plural: string;
  /** How many the member carries. */
  count: number;
}

/** A catalog entry for ammunition, as {@link ammunitionCatalog} reads it. */
export interface CatalogAmmunition {
  id: string;
  firedBy: string[];
  material: string | null;
  plural: string;
}

/**
 * The ammunition entries of the full equipment catalog: each entry whose `item_type` is `ammunition`, with its
 * `fired_by`, `material`, and plural name.
 *
 * @param entries - The full equipment catalog's entries.
 */
export function ammunitionCatalog(entries: readonly unknown[]): CatalogAmmunition[] {
  return entries.flatMap((entry) => {
    const record = asRecord(entry);
    const id = asString(record?.id);
    if (record === null || id === null || asString(record.item_type) !== 'ammunition') return [];
    return [
      {
        id,
        firedBy: strings(record.fired_by),
        material: asString(record.material),
        plural: asString(record.display_name_plural) ?? asString(record.name) ?? id,
      },
    ];
  });
}

/**
 * The wielded weapon whose ammunition the Attack tab offers: the weapon the player chose, or with no choice the
 * first wielded weapon that some ammunition's `fired_by` names, in the member's stacks or the catalog. `null` when
 * the weapon fires none.
 *
 * @param gear - The member's gear.
 * @param weaponId - The weapon the player chose, or `null`.
 * @param catalog - The catalog's ammunition entries.
 */
export function launcherOf(
  gear: MemberGear,
  weaponId: string | null,
  catalog: readonly CatalogAmmunition[],
): WeaponInfo | null {
  const fires = (weapon: WeaponInfo) =>
    typeof weapon.baseId === 'string' &&
    [...catalog.map((c) => c.firedBy), ...gear.items.map((i) => i.ammunition?.firedBy ?? [])].some((ids) =>
      ids.includes(weapon.baseId ?? ''),
    );
  if (weaponId !== null) {
    const chosen = gear.wielded.find((w) => w.id === weaponId);
    return chosen && fires(chosen) ? chosen : null;
  }
  return gear.wielded.find(fires) ?? null;
}

/**
 * The kinds of ammunition a weapon fires, as the Attack tab offers them (spec B-1): first the plain kind, the stack
 * of `standard` material that a shot naming no ammunition fires, with the count the member carries, or the
 * catalog's entry with a count of 0 when they carry none; then each other plain stack the weapon fires, such as
 * silver tipped arrows; then each enchanted stack it fires. A stack fires from the weapon when its `fired_by` names
 * the weapon's plain catalog ID. Empty when the weapon fires nothing.
 *
 * @param gear - The member's gear.
 * @param weapon - The launcher, from {@link launcherOf}.
 * @param catalog - The catalog's ammunition entries.
 */
export function ammunitionKinds(
  gear: MemberGear,
  weapon: WeaponInfo | null,
  catalog: readonly CatalogAmmunition[],
): AmmunitionKind[] {
  const base = weapon?.baseId ?? null;
  if (base === null) return [];
  const fired = gear.items.filter((item) => item.ammunition?.firedBy.includes(base) === true);
  const plain = fired.filter((item) => !item.magic);
  const enchanted = fired.filter((item) => item.magic);
  const carriedStandard = plain.find((item) => item.ammunition?.material === 'standard');
  const listed = catalog.find((entry) => entry.material === 'standard' && entry.firedBy.includes(base));
  const standard: { id: string; plural: string } | null = carriedStandard
    ? { id: carriedStandard.id, plural: carriedStandard.ammunition?.plural ?? carriedStandard.name }
    : (listed ?? null);
  const kinds: AmmunitionKind[] = [];
  if (standard !== null) {
    kinds.push({
      id: null,
      itemId: standard.id,
      plural: standard.plural,
      count: plain
        .filter((item) => item.id === standard.id)
        .reduce((total, item) => total + item.quantity, 0),
    });
  }
  for (const item of plain) {
    if (item.id === standard?.id || kinds.some((kind) => kind.itemId === item.id)) continue;
    kinds.push({
      id: item.id,
      itemId: item.id,
      plural: item.ammunition?.plural ?? item.name,
      count: item.quantity,
    });
  }
  for (const item of enchanted)
    kinds.push({
      id: item.id,
      itemId: item.id,
      plural: item.ammunition?.plural ?? item.name,
      count: item.quantity,
    });
  return kinds;
}

/**
 * The first launcher in a member's hands that they carry nothing to shoot from, or `null`.
 *
 * @param gear - The member's gear.
 * @param catalog - The catalog's ammunition entries.
 */
export function emptyLauncher(gear: MemberGear, catalog: readonly CatalogAmmunition[]): WeaponInfo | null {
  return (
    gear.wielded.find((weapon) => {
      const kinds = ammunitionKinds(gear, launcherOf(gear, weapon.id, catalog), catalog);
      return kinds.length > 0 && kinds.every((kind) => kind.count === 0);
    }) ?? null
  );
}

/**
 * The attacks with the chosen ammunition set on each shot from the launcher (spec B-3). The plain kind leaves
 * `ammunition_id` out.
 *
 * @param options - The attacks, from {@link attackOptions}.
 * @param launcher - The weapon the ammunition fires from.
 * @param ammunitionId - The chosen kind's `ammunition_id`, or `null` for the plain kind.
 */
export function withAmmunition(
  options: readonly AttackOption[],
  launcher: WeaponInfo | null,
  ammunitionId: string | null,
): AttackOption[] {
  if (ammunitionId === null || launcher === null) return [...options];
  return options.map((option) =>
    option.weapon?.id === launcher.id
      ? { ...option, body: { ...option.body, ammunition_id: ammunitionId } }
      : option,
  );
}

/** Whether the member still carries the ammunition a declaration names: a stack with that catalog or instance ID. */
export function carriesAmmunition(gear: MemberGear, ammunitionId: string): boolean {
  return gear.items.some(
    (item) => item.id === ammunitionId && item.quantity > 0 && item.ammunition !== undefined,
  );
}

// Attacks ------------------------------------------------------------------------------------------------------

/**
 * One way a member could attack, for bxapi's round preview to judge at each group: from where the member stands, or
 * closing in first, with one weapon. The client never judges whether it reaches. The preview says whether the
 * session would accept it at each group, and whether it would be a melee or a missile attack there.
 */
export interface AttackOption {
  /** Whether the member closes in on the group before attacking. */
  close: boolean;
  /** The wielded weapon the attack names, or `null` for an unarmed attack. */
  weapon: WeaponInfo | null;
  /** The declaration without its target, as the preview judges it. */
  body: DeclarationBody;
}

/** The wielded weapon a melee attack takes: the one the player chose, or a real melee weapon before a gear item. */
export function meleeWeapon(gear: MemberGear, weaponId: string | null = null): WeaponInfo | null {
  const chosen = weaponId === null ? null : (gear.wielded.find((w) => w.id === weaponId) ?? null);
  return (
    chosen ?? gear.wielded.find((w) => w.melee && !w.improvised) ?? gear.wielded.find((w) => w.melee) ?? null
  );
}

/** The declaration of an attack with a weapon, without its target. */
export function attackBody(
  weapon: WeaponInfo | null,
  options: { close?: boolean; backStab?: boolean } = {},
): DeclarationBody {
  const body: DeclarationBody = { action: 'attack' };
  if (weapon) body.weapon_id = weapon.id;
  if (options.close) body.move = 'close';
  if (options.backStab) body.back_stab = true;
  return body;
}

/**
 * The attacks a member could make on any group, in the order a row takes the first one the preview accepts: from
 * where the member stands with the chosen weapon (or the wielded melee weapon), from where they stand with each
 * other wielded missile weapon, then closing in with the melee weapon. A member with no melee weapon tries each
 * missile weapon before the attack without a weapon. A member bxapi lists as `immobile` gets no
 * close.
 *
 * @param member - The attacking member.
 * @param encounter - The encounter view.
 * @param gear - The member's gear.
 * @param weaponId - A wielded weapon the player chose, or `null` to try each.
 * @param backStab - Whether every attack is a back-stab.
 */
export function attackOptions(
  member: ActingMember,
  encounter: EncounterView,
  gear: MemberGear,
  weaponId: string | null = null,
  backStab = false,
): AttackOption[] {
  const melee = meleeWeapon(gear, weaponId);
  const standing: AttackOption = { close: false, weapon: melee, body: attackBody(melee, { backStab }) };
  const missiles: AttackOption[] =
    weaponId === null
      ? gear.wielded
          .filter((weapon) => weapon.missile && weapon.id !== melee?.id)
          .map((weapon) => ({ close: false, weapon, body: attackBody(weapon, { backStab }) }))
      : [];
  // A member with no melee weapon tries each wielded missile weapon before striking unarmed (spec 218, N-5).
  const options: AttackOption[] = melee === null ? [...missiles, standing] : [standing, ...missiles];
  if (!encounter.immobile.includes(member.id)) {
    options.push({ close: true, weapon: melee, body: attackBody(melee, { close: true, backStab }) });
  }
  return options;
}

/**
 * The attacks of the Attack tab. A member with two or more weapons in hand attacks with the one its **Weapon** list
 * names. A member with fewer has no list, and each attack that {@link attackOptions} lists is open to them. A member with no
 * melee weapon can always strike unarmed instead, as with one weapon.
 *
 * @param member - The attacking member.
 * @param encounter - The encounter view.
 * @param gear - The member's gear.
 * @param weaponId - The weapon the list names, or `null` for a member with no list.
 * @param backStab - Whether every attack is a back-stab.
 */
export function weaponAttacks(
  member: ActingMember,
  encounter: EncounterView,
  gear: MemberGear,
  weaponId: string | null,
  backStab = false,
): AttackOption[] {
  const named = attackOptions(member, encounter, gear, weaponId, backStab);
  if (weaponId === null || meleeWeapon(gear) !== null) return named;
  const unarmed = attackOptions(member, encounter, gear, null, backStab).filter(
    (option) => option.weapon === null,
  );
  return [...named, ...unarmed];
}

/**
 * The attacks a tile tries while the player hasn't picked a weapon: those with the weapon the list names, then those with
 * the other weapons in hand, from where the member stands before after closing in, and an unarmed attack last.
 *
 * @param listed - The attacks with the listed weapon, from {@link weaponAttacks}.
 * @param others - The attacks with each other weapon in hand.
 */
export function withOtherWeapons(
  listed: readonly AttackOption[],
  others: readonly AttackOption[],
): AttackOption[] {
  const armed = others.filter((option) => option.weapon !== null);
  return [
    ...listed.filter((option) => option.weapon !== null),
    ...armed.filter((option) => !option.close),
    ...armed.filter((option) => option.close),
    ...listed.filter((option) => option.weapon === null),
  ];
}

/**
 * The weapon the Attack tab's list starts on: the first one with an attack that bxapi accepts at any group. The weapon of
 * the saved attack comes first. After it come an attack from where the member stands, with the melee weapon and then with
 * each missile weapon, and an attack after closing in. When bxapi accepts none, or hasn't answered, it's the saved weapon
 * or the first in that order.
 *
 * @param gear - The member's gear.
 * @param saved - The weapon the member's saved attack names, or `null`.
 * @param attacksWith - The attacks with a weapon.
 * @param accepted - Whether bxapi accepts an attack at any group.
 * @returns The weapon's ID, or `null` for a member with fewer than two weapons in hand, who has no list.
 */
export function startingWeapon(
  gear: MemberGear,
  saved: string | null,
  attacksWith: (weaponId: string) => readonly AttackOption[],
  accepted: (option: AttackOption) => boolean,
): string | null {
  if (gear.wielded.length < 2) return null;
  const melee = meleeWeapon(gear);
  const ids = [
    ...(melee === null ? [] : [melee]),
    ...gear.wielded.filter((weapon) => weapon.missile),
    ...gear.wielded,
  ].map((weapon) => weapon.id);
  const kept = saved !== null && ids.includes(saved) ? saved : null;
  const works = (id: string, close?: boolean) =>
    attacksWith(id).some(
      (option) =>
        option.weapon?.id === id && (close === undefined || option.close === close) && accepted(option),
    );
  if (kept !== null && works(kept)) return kept;
  return ids.find((id) => works(id, false)) ?? ids.find((id) => works(id, true)) ?? kept ?? ids[0] ?? null;
}

/** How an attack would go, from the option and the preview's `attack_kinds`. */
export type AttackManner = 'strike' | 'throw' | 'shoot';

/**
 * Whether an attack strikes, throws, or shoots, from the preview's answer. A missile attack with a weapon that is
 * thrown, such as a dagger, throws it.
 *
 * @param option - The attack.
 * @param kind - The preview's `attack_kinds` entry for the target, or `null` when it has none.
 */
export function attackManner(
  option: Pick<AttackOption, 'weapon'>,
  kind: 'melee' | 'missile' | null,
): AttackManner {
  const missile = kind === 'missile' || (kind === null && option.weapon !== null && !option.weapon.melee);
  if (!missile) return 'strike';
  return option.weapon?.thrown ? 'throw' : 'shoot';
}

/** The note of an attack row, such as "Closes in, then throws a dagger.". It describes the plan. */
export function attackNote(option: AttackOption, manner: AttackManner): string {
  const weapon = option.weapon?.name;
  const act =
    manner === 'throw'
      ? `throws ${weapon ?? 'it'}`
      : manner === 'shoot'
        ? `shoots with ${weapon ?? 'it'}`
        : weapon
          ? `strikes with ${weapon}`
          : 'strikes unarmed';
  return option.close ? `Closes in, then ${act}.` : `${capitalize(act)}.`;
}

/** The verb of an attack row's accessible name, such as "Close in and throw". */
export function attackVerb(option: AttackOption, manner: AttackManner): string {
  const verb = manner === 'throw' ? 'throw' : manner === 'shoot' ? 'shoot' : 'attack';
  return option.close ? `Close in and ${verb}` : capitalize(verb);
}

/**
 * The verb of an attack tile's creature menu, which names the weapon a shot or a throw uses (spec 218, N-5): "shoot
 * at with a sling", "throw a dagger at", "close in and attack", or "attack".
 */
export function attackMenuVerb(option: AttackOption, manner: AttackManner): string {
  const weapon = option.weapon?.name;
  const close = option.close ? 'Close in and ' : '';
  if (manner === 'shoot' && weapon) return `${close ? 'Close in and shoot' : 'Shoot'} at with ${weapon}`;
  if (manner === 'throw' && weapon) return `${close ? 'Close in and throw' : 'Throw'} ${weapon} at`;
  return attackVerb(option, manner);
}

export interface SuggestionFacts {
  /** Whether the member's class casts spells (a magic ability in the class catalog), at any level. */
  casts: boolean;
}

/** Whether the member wears armour or carries a shield, from the inventory. */
export function hasArmour(member: Pick<ActingMember, 'inventory'>): boolean {
  const inventory = asRecord(member.inventory);
  return asRecord(inventory?.worn_armour) !== null || asRecord(inventory?.shield) !== null;
}

// Hide and back-stab -------------------------------------------------------------------------------------------

/** The members bxapi lets declare a hide or a back-stab this round. */
export interface StealthLists {
  canHide: readonly string[];
  canBackStab: readonly string[];
}

/**
 * The preview's projection when it was judged at the game's current revision, and otherwise `null`. The store
 * applies the game and the declarations as separate frames, so just after a round resolves the new game can arrive
 * beside the last round's projection. Until the declarations catch up, readers fall back to the encounter.
 *
 * @param declarations - The table's declarations state, or `null` when there is none.
 * @param revision - The revision of the game the store holds, or `null` when there is no game.
 */
export function currentProjection(
  declarations: DeclarationsState | null | undefined,
  revision: number | null,
): RoundProjection | null {
  if (!declarations?.projection || declarations.revision !== revision) return null;
  return declarations.projection;
}

/**
 * Who can hide and who can back-stab this round: the preview's lists, judged beside the planned declarations, when
 * the server has a projection, and otherwise the encounter's lists.
 *
 * @param encounter - The open encounter.
 * @param projection - The projection `currentProjection` returns, or `null` when there is none.
 */
export function stealthLists(
  encounter: EncounterView,
  projection: RoundProjection | null | undefined,
): StealthLists {
  return projection
    ? { canHide: projection.can_hide, canBackStab: projection.can_back_stab }
    : { canHide: encounter.can_hide, canBackStab: encounter.can_back_stab };
}

/** The facts of an encounter that say what makes a back-stab legal. */
type StabFacts = Pick<EncounterView, 'hiding' | 'party_free_round'>;

/**
 * What makes a member's back-stab legal this round: the party's free round, or a hide, whose roll the players don't see.
 * It's `null` when neither does, as for a saved back-stab that no longer works.
 */
export function backStabCause(encounter: StabFacts, memberId: string): 'surprise' | 'hiding' | null {
  if (encounter.party_free_round) return 'surprise';
  return encounter.hiding.includes(memberId) ? 'hiding' : null;
}

// Words for declarations ---------------------------------------------------------------------------------------

function targetPhrase(ids: readonly string[], ctx: TextContext): string {
  const members = ids.filter((id) => id.startsWith('character-')).map((id) => memberName(id, ctx));
  // Monsters a player can't tell apart read as a count, such as "2 goblins", not "a goblin and a goblin".
  const counts = new Map<string, { n: number; plural: string }>();
  for (const id of ids.filter((i) => !i.startsWith('character-'))) {
    const name = monsterName(id, ctx);
    const known = ctx.monsters[id];
    const sole = Object.values(ctx.groups).find((g) => withArticle(g.label) === name);
    const plural = known?.labelPlural ?? sole?.labelPlural ?? 'monsters';
    const entry = counts.get(name) ?? { n: 0, plural };
    entry.n += 1;
    counts.set(name, entry);
  }
  const monsters = [...counts.entries()].map(([name, { n, plural }]) => (n === 1 ? name : `${n} ${plural}`));
  return joinList([...members, ...monsters]);
}

/** An item a declaration names, as a row reads it, such as "a flask of oil", or a magic item's own name. */
export function declaredItem(
  itemId: string | null | undefined,
  gear: MemberGear | null,
  ctx: TextContext,
): string {
  if (!itemId) return 'an item';
  const carried = gear?.items.find((item) => item.id === itemId);
  if (carried?.magic) return carried.name;
  return itemPhrase(resolveItemNoun(itemId, ctx, carried ? { name: carried.name } : {}));
}

/** The name of two or more of a declaration's ammunition, such as "silver tipped arrows" or "arrows +1". */
function ammunitionPlural(ammunitionId: string, gear: MemberGear | null, ctx: TextContext): string {
  const carried = gear?.items.find((item) => item.id === ammunitionId);
  return carried?.ammunition?.plural ?? resolveItemNoun(ammunitionId, ctx).many;
}

/** An item's name without its article, in lower case, such as "staff of striking" for "Staff of Striking". */
function bareItem(name: string): string {
  return name.replace(/^(a|an|the) /i, '').toLowerCase();
}

/** An item's name with "a" or "an", such as "a staff of striking", for a staff's charged strike. */
export function indefiniteItem(name: string): string {
  return withArticle(bareItem(name));
}

/**
 * Describes an attack in the board's words, such as "Close in and throw a dagger at the goblins". A label that starts
 * "Close in and" moves and attacks, and "Close in on" (a move) only moves.
 *
 * @param option - Whether the member closes in, and the weapon.
 * @param manner - Whether the attack strikes, throws, or shoots.
 * @param group - How the target group reads, such as "the goblins".
 * @param backStab - Whether the attack is a back-stab.
 * @param ifHidden - Whether the back-stab depends on a hide, whose roll the players don't see.
 */
export function attackLabel(
  option: Pick<AttackOption, 'close' | 'weapon'>,
  manner: AttackManner,
  group: string,
  backStab = false,
  ifHidden = false,
): string {
  const weapon = option.weapon?.name;
  const close = option.close ? 'Close in and ' : '';
  if (backStab)
    return `${close ? 'Close in and back-stab' : 'Back-stab'} ${group}${ifHidden ? ' if hidden' : ''}`;
  if (manner === 'throw' && weapon) return `${close ? 'Close in and throw' : 'Throw'} ${weapon} at ${group}`;
  if (manner === 'shoot' && weapon)
    return `${close ? 'Close in and shoot' : 'Shoot'} at ${group} with ${weapon}`;
  return `${close ? 'Close in and attack' : 'Attack'} ${group}${weapon ? ` with ${weapon}` : ''}`;
}

/**
 * bxapi's refusals of a turning by a member, from `EncounterView.turn_undead_rejections`: an empty list when the
 * session accepts it, the refusals otherwise, and `null` for a member who never turns undead, whose refusal is
 * `magic.turning.not_a_turner`, or who has no entry (spec 217, C-22).
 */
export function turningRejections(
  encounter: EncounterView | null,
  memberId: string,
): ReadonlyArray<{ code: string; params?: Record<string, unknown> | null }> | null {
  const entry = encounter?.turn_undead_rejections?.[memberId];
  if (entry === undefined || entry[0]?.code === 'magic.turning.not_a_turner') return null;
  return entry;
}

// Readying -----------------------------------------------------------------------------------------------------

/**
 * The items a member can ready from the pack, in pack order, from `EncounterView.ready_items`, with bxapi's answer
 * for each. It's empty for a member with nothing to ready, in a tactical battle, and in an encounter view stored
 * before osrlib 2.31.0, which has no `ready_items`.
 */
export function readyOptions(encounter: EncounterView | null, memberId: string): ReadyItemOption[] {
  return encounter?.ready_items?.[memberId] ?? [];
}

/** A row's title for an item in a member's pack, as the Item and Give tabs name it: "Short bow". */
export function readyTitle(itemId: string, gear: MemberGear, ctx: TextContext): string {
  const carried = gear.items.find((item) => item.id === itemId);
  return capitalizeFirst(carried?.name ?? itemNoun(itemId, ctx));
}

/**
 * What readying an item puts back in the pack, from bxapi's `puts_away`, such as "Puts away the shield.", or `null`
 * when it puts nothing away. It's `null` too when the row shows `items.curse.stuck`, whose reason already names the
 * item in hand.
 *
 * @param reasonCode - The code of the reason the row shows, if any.
 */
export function putAwayNote(
  itemIds: readonly string[],
  ctx: TextContext,
  reasonCode: string | null = null,
): string | null {
  if (itemIds.length === 0 || reasonCode === 'items.curse.stuck') return null;
  return `Puts away ${joinList(definiteItemList(itemIds, ctx))}.`;
}

/** The creatures the encounter lists as defeated, the ones a blow can name as fallen. */
export function fallenCreatures(encounter: EncounterView | null): Set<string> {
  return new Set(
    (encounter?.groups ?? []).flatMap((g) =>
      (g.members ?? []).filter((m) => m.status === 'defeated').map((m) => m.id),
    ),
  );
}

/**
 * Last round's declaration as the board offers it again (spec 218, N-14). A blow that named one creature of a group
 * names it again while the view lists it in that group as `alive`. Once it is defeated, has fled, or is no longer in
 * the group, the offer is the same blow at the group, so a repeat never turns an attack on a living creature into a
 * strike at its body. A shot that named ammunition names it again while the member carries the stack, and fires the
 * plain kind once the stack is gone (spec B-6).
 *
 * @param previous - Last round's declaration.
 * @param encounter - The encounter view now.
 * @param gear - The member's gear now, for the ammunition a shot names.
 */
export function repeatableDeclaration<T extends DeclarationBody>(
  previous: T,
  encounter: EncounterView | null,
  gear: MemberGear | null = null,
): T {
  if (previous.ammunition_id && gear !== null && !carriesAmmunition(gear, previous.ammunition_id)) {
    const { ammunition_id: _spent, ...plain } = previous;
    return repeatableDeclaration(plain as T, encounter, gear);
  }
  const groupId = previous.target_group_id;
  const targets = previous.targets ?? [];
  const [named] = targets;
  if (!groupId || targets.length !== 1 || named === undefined || named.startsWith('character-'))
    return previous;
  const group = encounter?.groups.find((g) => g.id === groupId);
  const status = group?.members?.find((m) => m.id === named)?.status;
  if (status === 'alive') return previous;
  const { targets: _targets, ...atGroup } = previous;
  return atGroup as T;
}

/** What a declaration's words depend on besides the declaration itself. */
export interface DeclarationScene {
  /** The creatures that are down, from {@link fallenCreatures}, so a blow at one reads as a blow at the fallen. */
  fallen?: ReadonlySet<string>;
  /** The player view, for whether a cast's usage is an area that centres on someone, and how far the monsters are. */
  view?:
    | (Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> & Partial<Pick<PlayerView, 'encounter'>>)
    | null;
  /** The encounter in the round of the declaration, for what a back-stab depends on. */
  encounter?: StabFacts | null;
  /** The declaring member, the centre of an area cast that names no one. */
  memberId?: string;
  /** Whether the declaring member is a retainer who deserts, whose retreat reads as the **Flee** that declared it. */
  deserting?: boolean;
  /**
   * What kind of item a catalog ID is, from the equipment catalog, for an item the member no longer carries, such
   * as the flask they threw last round. See {@link catalogItemKinds}.
   */
  itemKinds?: ReadonlyMap<string, ItemKind>;
}

/**
 * The kind of each equipment catalog entry that a declaration words by its kind: `splash` for an item whose combat
 * qualities include `splash`, such as a flask of oil. Other entries are left out.
 *
 * @param entries - The full equipment catalog's entries.
 */
export function catalogItemKinds(entries: readonly unknown[]): Map<string, ItemKind> {
  const kinds = new Map<string, ItemKind>();
  for (const entry of entries) {
    const record = asRecord(entry);
    const id = asString(record?.id);
    if (id !== null && qualitiesOf(asRecord(record?.combat)).includes('splash')) kinds.set(id, 'splash');
  }
  return kinds;
}

/** Describes an attack at one creature (spec 217, C-7), such as "Strike the fallen Goblin 1 with a sword". */
function creatureAttackLabel(
  option: Pick<AttackOption, 'close' | 'weapon'>,
  manner: AttackManner,
  creature: string,
  fallen: boolean,
  backStab: boolean,
  ifHidden: boolean,
): string {
  if (!fallen) return attackLabel(option, manner, creature, backStab, ifHidden);
  const weapon = option.weapon?.name;
  const close = option.close ? 'Close in and ' : '';
  if (manner === 'throw' && weapon)
    return `${close ? 'Close in and throw' : 'Throw'} ${weapon} at the fallen ${creature}`;
  if (manner === 'shoot' && weapon)
    return `${close ? 'Close in and shoot' : 'Shoot'} at the fallen ${creature} with ${weapon}`;
  return `${close ? 'Close in and strike' : 'Strike'} the fallen ${creature}${weapon ? ` with ${weapon}` : ''}`;
}

/**
 * Describes a declaration in a short phrase for the round's list, such as "Close in and attack the goblins".
 *
 * @param declaration - The declaration.
 * @param ctx - The text context.
 * @param gear - The declaring member's gear, to name items and weapons.
 * @param kind - For an attack, whether bxapi's preview judged it a melee or a missile attack, or `null` when no
 *   answer says. Without one, a weapon that is only a missile weapon shoots, and any other strikes.
 * @param scene - Which creatures are down, and the view and the member for an area cast.
 */
export function describeDeclaration(
  declaration: Partial<BattleDeclaration> | DeclarationBody,
  ctx: TextContext,
  gear: MemberGear | null = null,
  kind: 'melee' | 'missile' | null = null,
  scene: DeclarationScene = {},
): string {
  const d = declaration as Partial<BattleDeclaration>;
  const group = d.target_group_id ? groupName(d.target_group_id, ctx) : null;
  // With no target group, an action aims at the company the party faces.
  const anyGroup = group ?? encounterAudience(ctx).text;
  const targets = d.targets ?? [];
  const [creature] = targets;
  const fallen = creature !== undefined && (scene.fallen?.has(creature) ?? false);
  let text: string;
  switch (d.action) {
    case 'attack': {
      const weapon = (d.weapon_id ? gear?.wielded.find((w) => w.id === d.weapon_id) : undefined) ?? null;
      const option = { close: d.move === 'close', weapon };
      const manner = attackManner(option, kind);
      const ifHidden =
        scene.encounter != null &&
        scene.memberId !== undefined &&
        backStabCause(scene.encounter, scene.memberId) === 'hiding';
      text =
        creature !== undefined && targets.length === 1
          ? creatureAttackLabel(
              option,
              manner,
              monsterName(creature, ctx),
              fallen,
              d.back_stab === true,
              ifHidden,
            )
          : attackLabel(option, manner, anyGroup, d.back_stab === true, ifHidden);
      // A shot that names ammunition says which (spec B-5). The plain kind names none.
      if (d.ammunition_id) text += ` and ${ammunitionPlural(d.ammunition_id, gear, ctx)}`;
      break;
    }
    case 'cast': {
      const spell = spellName(d.spell_id, ctx);
      const name = d.reversed ? `reversed ${spell}` : spell;
      const usage = d.spell_id
        ? spellUsages(scene.view, d.spell_id, d.reversed === true).find((u) => u.key === d.spell_mode)
        : undefined;
      // An area cast with no group is centred on the member it names, or on the caster (spec 217, C-19).
      const caster = d.character_id ?? scene.memberId;
      const centre =
        usage?.targeting === 'area' && !group
          ? targets.length === 1 && creature?.startsWith('character-')
            ? creature
            : targets.length === 0
              ? caster
              : undefined
          : undefined;
      if (centre !== undefined) {
        text = `Cast ${name} centred on ${memberName(centre, ctx)}`;
        break;
      }
      const at = targets.length > 0 ? targetPhrase(targets, ctx) : group;
      text = `Cast ${name}${at ? ` at ${at}` : ''}`;
      break;
    }
    case 'move':
      if (d.move === 'close') text = `Close in on ${anyGroup}`;
      else if (d.move === 'fighting_withdrawal') text = 'Fighting withdrawal';
      else if (d.move === 'retreat') text = scene.deserting ? 'Flee' : 'Retreat';
      else text = 'Move';
      if (d.replacement_id) text += `, trading places with ${memberName(d.replacement_id, ctx)}`;
      break;
    case 'use_item': {
      const carried = d.item_id ? gear?.items.find((item) => item.id === d.item_id) : undefined;
      const item = declaredItem(d.item_id, gear, ctx);
      const kind = carried?.kind ?? (d.item_id ? scene.itemKinds?.get(d.item_id) : undefined);
      if (carried?.kind === 'potion') {
        text = targets[0] ? `Give ${memberName(targets[0], ctx)} ${item} to drink` : `Drink ${item}`;
      } else if (kind === 'splash') {
        const at =
          creature !== undefined && targets.length === 1
            ? `${fallen ? 'the fallen ' : ''}${monsterName(creature, ctx)}`
            : anyGroup;
        text = `Throw ${item} at ${at}`;
      } else if (carried?.kind === 'scroll') {
        text = `Read ${item}`;
      } else if (carried?.kind === 'staff' && group && creature !== undefined && targets.length === 1) {
        // A staff's charged strike at one creature of the group (spec 218, N-12).
        text = `Strike ${monsterName(creature, ctx)} with the ${bareItem(carried.name)}`;
      } else if (group) {
        text = `Use ${item} on ${group}`;
      } else if (targets[0]) {
        text = `Use ${item} on ${targetPhrase(targets, ctx)}`;
      } else {
        text = `Use ${item}`;
      }
      break;
    }
    case 'ready_item':
      text = `Ready ${declaredItem(d.item_id, gear, ctx)}`;
      break;
    case 'give_item':
      text = `Give ${declaredItem(d.item_id, gear, ctx)} to ${targets[0] ? memberName(targets[0], ctx) : 'a party member'}`;
      break;
    case 'turn_undead':
      text = 'Turn undead';
      break;
    case 'hold':
      text = 'Hold';
      break;
    case 'hide':
      text = 'Hide in shadows';
      break;
    default:
      text = d.action ? battleActionLabel(d.action) : 'An action';
  }
  if (d.gaze_defense === 'avert_eyes') text += ', averting eyes';
  if (d.gaze_defense === 'mirror') text += ', using a mirror';
  return text;
}

/** A declaration as the server stores it, without `character_id`, so it can be sent again. */
export function declarationBody(declaration: Partial<BattleDeclaration> | DeclarationBody): DeclarationBody {
  const { character_id: _id, ...rest } = declaration as Record<string, unknown>;
  return rest as DeclarationBody;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Refusals -----------------------------------------------------------------------------------------------------

/** The refusals of an attack that state how far the member is from the target. */
const DISTANCE_REFUSALS: ReadonlySet<string> = new Set([
  'combat.attack.out_of_reach',
  'combat.attack.out_of_range',
]);

/**
 * bxapi judges a member who closes in from where the move ends, so the distance in its refusal is what is left, not the
 * distance on the board. This adds that to the refusal's text. A member whom a heavy load or another group holds in place
 * closes no distance, and then the two are the same and the text stays as it is. The text also stays when the view has no
 * distance to compare. This covers a blow out of reach and a throw or a shot out of range.
 *
 * @param refusal - The refusal.
 * @param text - The refusal, in words.
 * @param body - The declaration that bxapi judged.
 * @param now - How far the member stands from the target, as the view states it.
 */
export function afterTheMove(
  refusal: { code: string; params: Record<string, unknown> },
  text: string,
  body: Pick<DeclarationBody, 'move'> | null | undefined,
  now: number | null,
): string {
  if (body?.move !== 'close' || !DISTANCE_REFUSALS.has(refusal.code)) return text;
  const left = refusal.params.distance_feet;
  if (typeof left !== 'number' || now === null || left === now) return text;
  return `After closing in, ${text.replace(/^The /, 'the ')}`;
}

/** How far a member stands from a declaration's target, or `null` when the view doesn't have the target. */
export function distanceNow(
  encounter: EncounterView | null | undefined,
  memberId: string,
  body: Pick<DeclarationBody, 'target_group_id'> | null | undefined,
): number | null {
  const group = encounter?.groups.find((each) => each.id === body?.target_group_id);
  return group === undefined ? null : memberDistance(group, memberId);
}

/**
 * The text of the refusals of the stored declarations, by member, and the refusals that name no member under
 * `general`. The server previews the declarations as members declare, so these say what the session would
 * refuse before anyone resolves the round. `declarations` are the stored ones, by member.
 */
export function refusalTexts(
  refusals: readonly DeclarationRefusal[],
  ctx: TextContext,
  declarations: Readonly<Record<string, Pick<DeclarationBody, 'move' | 'target_group_id'>>> = {},
  encounter: EncounterView | null = null,
): { byMember: Record<string, string[]>; general: string[] } {
  const byMember: Record<string, string[]> = {};
  const general: string[] = [];
  for (const refusal of refusals) {
    const params = toParamMap(refusal.params);
    const body = refusal.member_id === null ? null : declarations[refusal.member_id];
    const text = afterTheMove(
      { code: refusal.code, params },
      describeRejection({ code: refusal.code, params }, ctx),
      body,
      distanceNow(encounter, refusal.member_id ?? '', body),
    );
    if (refusal.member_id === null) {
      if (!general.includes(text)) general.push(text);
      continue;
    }
    const list = byMember[refusal.member_id] ?? [];
    if (!list.includes(text)) list.push(text);
    byMember[refusal.member_id] = list;
  }
  return { byMember, general };
}

/**
 * The members whose stored declarations hold up the round, in the order of `declarers`: each current declarer
 * that a refusal names. A refusal that names a member who can no longer act blocks nothing, because that member
 * has no action left to change. The board's Resolve buttons and the action bar's read the same list.
 */
export function blockingMembers(
  refusals: readonly DeclarationRefusal[],
  declarers: readonly string[],
): string[] {
  return declarers.filter((id) => refusals.some((refusal) => refusal.member_id === id));
}

/** Why Resolve round is unavailable while the named members' actions won't work, or `null` for no names. */
export function blockedReason(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return names.length === 1
    ? `${joinList(names)} needs a different action first.`
    : `${joinList(names)} need different actions first.`;
}

/** Why Resolve round is unavailable after bxapi refused the round as a whole and no action has changed since. */
export const ROUND_REFUSED_REASON = "The round can't resolve until an action changes.";

/** That the round waits for the named members to change their actions, or `null` for no names. */
export function blockedNote(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return names.length === 1
    ? `${joinList(names)} needs a different action before the round can resolve.`
    : `${joinList(names)} need different actions before the round can resolve.`;
}

// Spells -------------------------------------------------------------------------------------------------------

/** The member's memorized spells, one entry per spell with a count of copies, in memorization order. */
export function memorizedSpells(
  member: ActingMember,
): Array<{ spellId: string; reversed: boolean; copies: number }> {
  const list: Array<{ spellId: string; reversed: boolean; copies: number }> = [];
  for (const entry of member.memorized_spells) {
    const record = asRecord(entry);
    const spellId = asString(record?.spell_id);
    if (spellId === null) continue;
    const reversed = record?.reversed === true;
    const existing = list.find((s) => s.spellId === spellId && s.reversed === reversed);
    if (existing) existing.copies += 1;
    else list.push({ spellId, reversed, copies: 1 });
  }
  return list;
}

/**
 * The usages of a spell form that a battle declaration can take: every usage but one aimed at a door, such as
 * *hold portal*'s, because a declaration can't name a door (spec 218, D-6).
 */
export function battleUsages(
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
  spellId: string,
  reversed: boolean,
): SpellModeView[] {
  return spellUsages(view, spellId, reversed).filter((usage) => usage.accepts_doors !== true);
}

/**
 * The member's memorized spells that a battle declaration can cast: each one with a usage that isn't aimed at a door,
 * or that the view lists no usages for, which bxapi then judges.
 */
export function battleSpells(
  member: ActingMember,
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
): Array<{ spellId: string; reversed: boolean; copies: number }> {
  return memorizedSpells(member).filter(
    (spell) =>
      spellUsages(view, spell.spellId, spell.reversed).length === 0 ||
      battleUsages(view, spell.spellId, spell.reversed).length > 0,
  );
}

/** The declaration of a cast in one usage, without its target. */
export function castBody(spellId: string, modeKey: string, reversed: boolean): DeclarationBody {
  return { action: 'cast', spell_id: spellId, spell_mode: modeKey, ...(reversed ? { reversed: true } : {}) };
}

/**
 * A spell's range as the rules catalog writes it, such as "120’", from the structured `range_spec` when it's a
 * distance in feet. An adventure's own spell can write the same range as "120 feet", so the catalog and the game's
 * spells read alike. Any other range keeps its own text, such as "The caster".
 */
export function spellRangeText(spell: {
  range: string;
  range_spec?: { kind: string; feet?: number | null } | null;
}): string {
  const spec = spell.range_spec;
  return spec?.kind === 'feet' && typeof spec.feet === 'number' ? `${spec.feet}’` : spell.range;
}
