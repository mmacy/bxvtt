/**
 * The lookup data that lets text name things.
 *
 * bxapi events and rejections identify party members, monsters, items, and places by ID. A
 * [`TextContext`][TextContext] holds the names for those IDs. Build one from the player view with
 * `contextFromPlayerView`, then extend it with referee data, catalog lookups, or the events you have just
 * received. A lookup that misses degrades to a readable phrase such as `a party member`, never to a raw ID.
 *
 * A context is plain data (records of strings), so it can be cloned, stored, or sent over a WebSocket.
 */

import type { components } from '../bxapi';
import {
  classCatalogName,
  equipmentLotSize,
  equipmentNoun,
  itemNounFromName,
  itemPhrase,
  magicItemTemplateName,
  magicItemTemplateNoun,
  monsterTemplateLabels,
  spellCatalogName,
  UNNAMED_ITEM,
  type ItemNoun,
} from './catalog';
import { creatureNames } from './creatures';
import { adventureGates, gateConditions, triggerTitle, triggerTitles, type GateSource } from './story';
import {
  capitalizeFirst,
  classInSentence,
  copperParts,
  formatInteger,
  joinList,
  lowerFirst,
  pluralize,
  prettifyId,
  roomName,
  withArticle,
} from './format';

export interface MemberInfo {
  name: string;
  classId?: string;
  /** The class's name as the player view states it, such as `Fighter`, which is right for a custom class too. */
  className?: string;
  level?: number;
}

export interface GroupInfo {
  /** What to call one creature of the group: `goblin`. */
  label: string;
  /** What to call several: `goblins`. */
  labelPlural: string;
  /** How many are alive, when known. */
  count?: number;
  /**
   * The most the group has had alive, so a group whose last member fell still reads as one creature or several:
   * `the ink-stained clerk`, not `the ink-stained clerks`.
   */
  size?: number;
  /** Whether the group chases the party now, as the player view's encounter states it. */
  pursuing?: boolean;
  /**
   * Whether the group has run away and left the encounter, as the player view's encounter states it. Its creatures
   * are alive, so `count` still counts them. A feed entry's own groups never carry it, because the entry records
   * the counts of its own moment.
   */
  fled?: boolean;
}

export interface MonsterInfo {
  /** What to call this creature: `goblin`. */
  label: string;
  labelPlural?: string;
  templateId?: string;
  /** A name for a creature that has one, such as an NPC adventurer. */
  name?: string;
  /**
   * What the table calls the creature in its encounter, such as `Goblin 2` or `Ogre`, from
   * [`creatureNames`][creatureNames]. The text names a creature by `name` first, then by this, and then by its
   * label: `a goblin`.
   */
  tableName?: string;
  /** The group the creature belongs to in the player view's encounter, such as `group-0001`. */
  groupId?: string;
  /** Whether the creature is down at the event the text describes. Missing when nothing says. */
  down?: boolean;
}

export interface TextContext {
  /** Party members by ID (`character-0001`). */
  members: Record<string, MemberInfo>;
  /**
   * The names of the people for hire in town, by applicant ID (`applicant-0001`). An applicant who is hired joins the
   * party under a new ID.
   */
  applicants?: Record<string, string>;
  /**
   * The names of the adventure's characters who can join the party, by the ID the adventure gives each. A command and
   * an event name one by `character_ref`. `extendContextWithReferee` fills it from the adventure. Referee clients only.
   */
  cast?: Record<string, string>;
  /** The members whom a feed entry records as turned to stone before its command. `describeGameEntry` sets it. */
  petrified?: readonly string[];
  /** Monster groups by ID (`group-0001`). */
  groups: Record<string, GroupInfo>;
  /** Individual monsters and NPC adventurers by ID (`monster-0003`, `npc-0001`), where a referee knows them. */
  monsters: Record<string, MonsterInfo>;
  /**
   * Item names by ID: `jade idol`, `potion`, `Hand of Saint Corvane`. Instance IDs and adventure item IDs go
   * here. The text layer reads every value through [`itemNounFromName`][itemNounFromName], so a value may also
   * be a printed name such as `Torches (6)` or a display name such as `a potion`. A built-in equipment ID always
   * reads with the noun osrlib states for it, whatever this record says.
   */
  items: Record<string, string>;
  /**
   * What to call two or more of an item in `items`, by the same ID, as bxapi states it: `vials of holy water`,
   * `potions`. An item with no entry here takes the plural the text layer forms from its name.
   */
  itemsPlural?: Record<string, string>;
  /**
   * What to call each named gem and piece of jewellery in the middle of a sentence, by instance ID, as bxapi's
   * `valuable_phrases` states it: `the abbot's seal ring`, `a silver altar candlestick`, `Ossor's Eye`. The text
   * uses it as written, with `items` holding the name as written. A valuable with no entry here reads as `items`
   * names it, as any item: an unnamed gem reads `a gem`, and a named valuable from an entry stored before osrlib
   * 2.10.0 reads by the fallback in `legacyValuableNoun`.
   */
  valuablePhrases?: Record<string, string>;
  /** Spell names by ID, as the rules write them: `Magic Missile`. */
  spells: Record<string, string>;
  /**
   * The name of each spell's reversed form by spell ID, such as `Darkness` for `light_mu`, from the player view's
   * `reversed_spell_names`. A spell the context doesn't list here reads as `the reversed form of Light`.
   */
  reversedSpells?: Record<string, string>;
  /** Area names by area ID, or by `dungeon:level:area`. */
  areas: Record<string, string>;
  /** Dungeon names by dungeon ID. */
  dungeons: Record<string, string>;
  /**
   * Level names by `"{dungeon_id}:{level_number}"`, with `""` for a level whose author gave it no name, from a
   * feed entry's recorded names only. `extendContextWithEntryNames` fills it from `names.levels`, and nothing fills
   * it from a view or the adventure, so a feed line names a level as its entry recorded it, and an entry that
   * recorded no level names reads as it always did. A level with no key here has no known name.
   */
  levels?: Record<string, string>;
  /**
   * The IDs of the living members whose movement rate in the latest player view is 0, in marching order, which is
   * how osrlib states a load over the maximum (`MemberView.movement_rate_feet`). `contextFromPlayerView` replaces
   * it with each view, so it never names a member who left or one who now carries less. The text names these
   * members when a move is refused for the load, because the refusal names nobody.
   */
  overloaded?: string[];
  /**
   * The IDs of the members in the latest player view who are dead or turned to stone, who don't eat.
   * `contextFromPlayerView` replaces it with each view, so it never names a member who left. A line for a day's
   * rations names the people who ate while the party has such a member.
   */
  notEating?: string[];
  /**
   * Each act that the party can do with a feature, by the `use:` handle of the act, and by the `feature:` handle of a
   * feature with only one: the author's label with a lower-case first letter, such as `pull the lever`.
   * `contextFromPlayerView` replaces it with each view. A refused `use_feature` has the handles, so its sentence can
   * name the act.
   */
  featureActs?: Record<string, string>;
  /**
   * What each use of a feature costs, by the feature's handle and then the use's: `150 gp and a torch`. A use with no
   * price has no entry.
   */
  featurePrices?: Record<string, Record<string, string>>;
  /**
   * The game clock in rounds when the feed entry being described was written, which `describeGameEntry` sets from
   * the entry's `clock_rounds`. An event that happened earlier in the same command, such as a count of turns that a
   * long rest passed, can say when it happened.
   */
  entryRounds?: number | null;
  /**
   * The names of the towns where the party stood before and after a feed entry's command, by the address of the hex:
   * `{ '0302': 'Wethercote' }`. `extendContextWithEntryNames` fills it from the entry's `names.towns`, and nothing else
   * does. An event states only the hex that the party reached, so its line takes the town's name from here.
   */
  hexTowns?: Record<string, string>;
  /**
   * The names of the towns on the party's map, by town ID, from the latest player view. A refusal names a town only by
   * its ID.
   */
  townNames?: Record<string, string>;
  /**
   * The game's mode before and after a feed entry's command, when it changed. `describeGameEntry` sets it from the
   * entry's `mode_change`. A `battlefield_set` event doesn't say whether the fight has moved to the battlefield.
   */
  modeChange?: ModeChangeLike;
  /**
   * The members who were dead when the party changed its marching order, whom the line about the new order leaves out.
   * `describeGameEntry` sets it from the entry's `dead_members`.
   */
  deadMembers?: readonly string[];
  /**
   * Whether the character whom the party left behind waits in town and can come back. `describeGameEntry` sets it from the
   * entry's `waits_in_town`, and it's absent when the entry doesn't say.
   */
  waitsInTown?: boolean;
  /**
   * What a character who comes back was when they left, such as `retainer`. `describeGameEntry` sets it from the entry's
   * `returned_from_kind`.
   */
  returnedFromKind?: string;
  /**
   * The `command_type` of the command whose events are being described, for an event that doesn't say who caused it, such
   * as the end of an encounter. `describeGameEntry` sets it from the entry.
   */
  command?: string | null;
  /**
   * The session mode of the latest player view, such as `tactical`, which `contextFromPlayerView` replaces with each
   * view. A refusal reads differently in a battle on the grid, where a few codes mean something other than the usual.
   */
  mode?: string;
  /**
   * Whether the game has no referee, from the table's kind. A few sentences say what the referee does, and they read
   * differently in such a game. Absent at a refereed table.
   */
  noReferee?: boolean;
  /**
   * The name of the town where the party is, or the last one where it was, from the latest player view. For a feed entry,
   * `extendContextWithEntryNames` replaces it with the one that the entry recorded.
   */
  townName?: string;
  /**
   * Each adventure trigger's title, such as `Gashnak falls`, by trigger ID, from `triggerTitle`.
   * `extendContextWithReferee` fills it from the adventure. Referee clients only.
   */
  triggers?: Record<string, string>;
  /**
   * What sets and reads each adventure flag, by key such as `priory.sluice`. `extendContextWithReferee` fills it
   * from the adventure's triggers, quests, and gates. Referee clients only.
   */
  flags?: Record<string, FlagInfo>;
  /**
   * Each hidden treasure cache and hidden transition of the adventure (osrlib 2.18.0), by the reference a
   * `hidden_state_set` event names it by: `dungeon:level:feature` for a cache, and `cell:dungeon:level:x,y` with
   * `:side` for a passage, for a transition. `extendContextWithReferee` fills it from the adventure. Referee clients
   * only.
   */
  hidden?: Record<string, HiddenPlace>;
  /**
   * The hour of the day at which the game clock read zero, so a clock in the text reads the
   * time of day as the top bar does. `null` or absent reads the elapsed time. `contextFromPlayerView` fills it from
   * the view, and `describeGameEntry` replaces it with the entry's own `start_hour`.
   */
  startHour?: number | null;
  /**
   * The groups the text is about, by group ID, when a feed entry recorded them: the groups of the encounter open
   * when its command ran. `describeGameEntry` sets it from the entry's `names.groups`, so an entry names the groups
   * it recorded and never those of a later encounter that the context also knows. When it's missing, every group
   * the context knows counts. See {@link encounterAudience}.
   */
  audienceGroups?: readonly string[];
  /**
   * The stance of the encounter open when a feed entry's command ran, such as `hostile`, from the entry's
   * `names.stance`. `describeGameEntry` sets it. An entry stored before the server recorded it has none.
   */
  stance?: string;
}

/** The game's mode before and after a command. */
export interface ModeChangeLike {
  from: string;
  to: string;
}

/** A hidden cache or transition of the adventure, for the referee's text. */
export interface HiddenPlace {
  /** `treasure_cache`, or the transition's kind, such as `stairs_down` or `passage`. */
  kind: string;
  /** The name of the area it is in, when it is in one. */
  area?: string;
  /** Its cell, when the adventure states one. */
  cell?: [number, number];
}

/** What sets and reads an adventure flag, for text. */
export interface FlagInfo {
  /** What sets it, as phrases such as `the trigger Sluice runs` or `the quest Silence the drowned bell`. */
  setBy: string[];
  /** What reads it, as phrases such as `the trigger Gate surrenders` or `the gate Stairs down in the flooded stair`. */
  readBy: string[];
}

/**
 * Name an adventure flag in a sentence: its key, exactly as the adventure writes it, such as `priory.sluice`. The
 * key is the only name a flag has, and the referee types it back, so no text rewords it. Only a referee reads flags.
 */
export function flagName(key: string): string {
  return key;
}

/**
 * A flag's value as the Story tab writes it in plain text: `true` and `false` for a boolean, `cleared` for no value,
 * a number as digits, and any other value as written, in straight double quotes: `"open"`.
 */
export function flagValueText(value: unknown): string {
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (value === null || value === undefined) return 'cleared';
  if (typeof value === 'number') return String(value);
  return `"${String(value)}"`;
}

/** A context that knows nothing. Built-in catalog names still resolve. */
export function emptyContext(): TextContext {
  return { members: {}, groups: {}, monsters: {}, items: {}, spells: {}, areas: {}, dungeons: {} };
}

// Reading unknown JSON ---------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

/** A JSON object whose values are all strings, such as an event's `item_names`, or `{}` for anything else. */
function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/**
 * The fields of an event that name its items, each with the field of their plurals. An `equipment_destroyed` event's
 * `item_names` is a list of the destroyed items' names, not a map, so it reads as `{}`.
 */
const EVENT_ITEM_NAME_FIELDS = [
  ['item_names', 'item_names_plural'],
  ['saved_item_names', 'saved_item_names_plural'],
] as const;

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Strip a leading article from a display string: `a potion` becomes `potion`. */
export function stripArticle(text: string): string {
  return text.replace(/^(?:a|an|the|some)\s+/i, '').trim();
}

/** Loose shape of the parts of a player view that the context reads. A `PlayerView` from bxapi fits it. */
export interface PlayerViewLike {
  /** The session mode. */
  mode?: string;
  party?: ReadonlyArray<{
    id: string;
    name: string;
    class_id?: string;
    class_name?: string;
    level?: number;
    inventory?: unknown;
    movement_rate_feet?: number;
    conditions?: readonly string[];
  }>;
  /** The characters who wait in town, who aren't in `party`. */
  away?: ReadonlyArray<{ id: string; name: string }>;
  /** The companions whom the referee controls, who aren't in `party`. */
  companions?: ReadonlyArray<{
    id: string;
    name: string;
    class_id?: string;
    class_name?: string;
    conditions?: readonly string[];
  }>;
  /** The people for hire in town. */
  town_applicants?: ReadonlyArray<{ id: string; name: string }>;
  encounter?: {
    groups?: ReadonlyArray<{
      id: string;
      label: string;
      label_plural?: string;
      count?: number;
      pursuing?: boolean | null;
      fled?: boolean | null;
      members?: ReadonlyArray<{ id: string; status: 'alive' | 'defeated' | 'fled' }>;
    }>;
  } | null;
  town_name?: string;
  /** The party's map of the wilderness, with the town on each hex that has one. */
  travel?: {
    chart: { hexes: ReadonlyArray<{ town_id?: string | null; town_name?: string }> };
  } | null;
  /** What to call one of each item whose ID the view shows, by item ID. */
  item_names?: Readonly<Record<string, string>>;
  /** What to call two or more of each item in `item_names`, by item ID. */
  item_names_plural?: Readonly<Record<string, string>>;
  /** Spell names by spell ID, for every spell the view shows. */
  spell_names?: Readonly<Record<string, string>>;
  /** The names of the reversed forms of the spells in `spell_names` that have one. */
  reversed_spell_names?: Readonly<Record<string, string>>;
  /** The dungeons the party has entered, with their names. */
  dungeons?: ReadonlyArray<{ id?: string; name?: string }>;
  /**
   * The own name of each gem and piece of jewellery that has one, by instance ID, such as
   * `{ 'valuable-0007': "Prior's chain of office" }`. A valuable that isn't a key reads by its kind in `item_names`.
   */
  valuable_names?: Readonly<Record<string, string>>;
  /**
   * What to call each valuable in `valuable_names` in the middle of a sentence, by instance ID, such as
   * `{ 'valuable-0007': "the prior's chain of office" }`. A view from before osrlib 2.10.0 has none.
   */
  valuable_phrases?: Readonly<Record<string, string>>;
  /** The hour of the day when play started (0 to 23), or `null` on a view that states none. */
  start_hour?: number | null;
  /** The game clock in rounds. */
  clock_rounds?: number;
  /** The party's map, with the areas it has entered on each level. */
  explored?: ReadonlyArray<{
    dungeon_id: string;
    level_number: number;
    areas?: ReadonlyArray<{ id?: string; name?: string; handle?: string }>;
    features?: ReadonlyArray<{
      id: string;
      use_label?: string;
      uses?: ReadonlyArray<UseLike>;
    }>;
  }>;
  town_features?: ReadonlyArray<{ id: string; use_label?: string; uses?: ReadonlyArray<UseLike> }>;
}

/** A use of a feature, as far as the text reads one. */
interface UseLike {
  id: string;
  label?: string;
  price?: components['schemas']['PriceView'] | null;
}

/**
 * The form of a noun to store in `TextContext.items`, so that reading it again with `itemNounFromName` gives the
 * same noun. A proper name of one word keeps its `the`, because nothing else marks it as proper.
 */
function storedNoun(noun: ItemNoun): string {
  if (noun.proper && itemNounFromName(noun.one).proper !== true) return `the ${noun.one}`;
  return noun.one;
}

/** Read a name for an item ID the way its source writes it. A magic item's name is a catalog name. */
function nounForId(id: string, name: string): ItemNoun {
  return itemNounFromName(name, { catalog: idKind(id) === 'magic-item' });
}

function registerItemEntry(items: Record<string, string>, entry: unknown): void {
  if (!isRecord(entry)) return;
  const instanceId = asString(entry.instance_id);
  const display = asString(entry.display) ?? asString(entry.name);
  if (instanceId && display) items[instanceId] = storedNoun(nounForId(instanceId, display));
  const template = entry.template;
  if (isRecord(template)) {
    const id = asString(template.id);
    const name = asString(template.name);
    // Catalog items already have the nouns osrlib states. An item from a custom adventure doesn't, so record its name.
    if (id && name && !equipmentNoun(id)) items[id] = storedNoun(itemNounFromName(name));
  }
}

function registerInventory(items: Record<string, string>, inventory: unknown): void {
  if (!isRecord(inventory)) return;
  // A valuable reads by the view's `item_names` and `valuable_names`, not by its inventory entry.
  for (const key of ['items', 'wielded', 'rings'] as const) {
    for (const entry of asArray(inventory[key])) registerItemEntry(items, entry);
  }
  registerItemEntry(items, inventory.worn_armour);
  registerItemEntry(items, inventory.shield);
}

/**
 * The own name of each gem and piece of jewellery that a player view shows, by instance ID, from the view's
 * `valuable_names`, such as `{ 'valuable-0007': "Prior's chain of office" }`. Show a name as written in a list.
 * The view's `item_names` names a valuable by its kind alone. A piece rolled on the treasure tables has no name of
 * its own, so it isn't listed and keeps the kind. To put a piece in a sentence, use its phrase from
 * [`valuablePhrases`][valuablePhrases].
 *
 * @param view - The player view.
 */
export function valuableNames(view: PlayerViewLike): Record<string, string> {
  const names: Record<string, string> = {};
  for (const [id, name] of Object.entries(view.valuable_names ?? {})) {
    if (idKind(id) === 'valuable') names[id] = name;
  }
  return names;
}

/**
 * What to call each named valuable of a player view in the middle of a sentence, by instance ID, from the view's
 * `valuable_phrases`, such as `{ 'valuable-0007': "the prior's chain of office" }`. The text uses the phrase
 * as written. The keys are the ones of [`valuableNames`][valuableNames], and a view from before osrlib 2.10.0
 * has none.
 *
 * @param view - The player view.
 */
export function valuablePhrases(view: PlayerViewLike): Record<string, string> {
  const phrases: Record<string, string> = {};
  for (const [id, phrase] of Object.entries(view.valuable_phrases ?? {})) {
    if (idKind(id) === 'valuable') phrases[id] = phrase;
  }
  return phrases;
}

/**
 * The context's item entry for a valuable whose phrase bxapi didn't state, which is only a name recorded by an
 * entry or a view from before osrlib 2.10.0. It reads the name as any item an author names: a common noun with an
 * article, and `the` for a possessive. This stands in for the phrase bxapi has stated since 2.10.0, and it gets a
 * name wrong that is a proper name or a plural. Nothing reaches it for a valuable of a current view or entry.
 */
function legacyValuableNoun(id: string, name: string): string {
  return storedNoun(nounForId(id, name));
}

/**
 * Record a named valuable. With bxapi's phrase, the context keeps the name as written and the phrase as written.
 * Without one, which only a name from before osrlib 2.10.0 is, the context falls back to
 * [`legacyValuableNoun`][legacyValuableNoun]. A valuable is one thing, so it has no plural.
 */
function registerValuable(ctx: TextContext, id: string, name: string, phrase: string | undefined): void {
  if (phrase === undefined) {
    // Fallback for names stored before osrlib 2.10.0, with no phrase.
    if (name.trim() === '') return;
    ctx.items[id] = legacyValuableNoun(id, name);
    delete ctx.valuablePhrases?.[id];
  } else {
    ctx.items[id] = name;
    (ctx.valuablePhrases ??= {})[id] = phrase;
  }
  delete ctx.itemsPlural?.[id];
}

/** Record item names and their plurals by ID. A built-in equipment ID keeps the noun osrlib states for it. */
function registerItemNames(
  ctx: TextContext,
  names: Readonly<Record<string, string>>,
  plurals: Readonly<Record<string, string>>,
): void {
  for (const [id, name] of Object.entries(names)) {
    if (equipmentNoun(id) || name.trim() === '') continue;
    ctx.items[id] = storedNoun(nounForId(id, name));
    const plural = plurals[id];
    if (plural !== undefined && plural.trim() !== '') (ctx.itemsPlural ??= {})[id] = plural;
  }
}

/** What a use costs, as one list: `150 gp`, `10 gp and 2 torches`, or `2 gp, 5 sp, and a torch`. */
function priceText(price: components['schemas']['PriceView']): string {
  return joinList([
    ...copperParts(price.value_cp ?? 0),
    ...(price.items ?? []).map(({ name = '', name_plural = '', quantity = 1 }) =>
      quantity === 1
        ? itemPhrase(itemNounFromName(name))
        : `${formatInteger(quantity)} ${name_plural || name}`,
    ),
  ]);
}

/**
 * What to call a use of a feature on its button: the author's label, and what the use costs, such as `Ring the bell`,
 * `Buy a rumour, 10 gp`, `Light the lamp, a torch`, or `Leave an offering, 5 gp and 2 torches`.
 *
 * @param use The use, from the player view.
 */
export function featureUseLabel(use: {
  label: string;
  price?: components['schemas']['PriceView'] | null;
}): string {
  const cost = use.price == null ? '' : priceText(use.price);
  return cost === '' ? use.label : `${use.label}, ${cost}`;
}

/**
 * Build a context from a player view: the party members (name and class), the current monster groups and the
 * monsters in them, the names of the items the view shows (`item_names` and `item_names_plural`, the own names
 * of valuables in `valuable_names`, and the inventory of a view from before bxapi stated them), the names of the
 * spells, dungeons, and areas the view
 * shows, and the town name. Pass `base` to add the view's data to a context you
 * already have, so groups from earlier encounters stay known.
 *
 * The view's own names win over the built-in catalog, so a custom class, a spell the adventure bundles, and an
 * area or a dungeon of the adventure read by the names their author gave them, without the referee view. With a
 * view from an older bxapi that lacks these names, the catalog names them.
 *
 * It doesn't read level names. A feed line takes a level's name from its entry (`levels`, through
 * `extendContextWithEntryNames`), so the view a reader holds now never changes what an older line says.
 */
export function contextFromPlayerView(view: PlayerViewLike, base?: TextContext): TextContext {
  const ctx = cloneContext(base ?? emptyContext());
  if (view.mode !== undefined) ctx.mode = view.mode;
  if (view.start_hour !== undefined) ctx.startHour = view.start_hour;
  if (view.party !== undefined) {
    ctx.overloaded = view.party
      .filter((member) => member.movement_rate_feet === 0 && !(member.conditions ?? []).includes('dead'))
      .map((member) => member.id);
    ctx.notEating = [...view.party, ...(view.companions ?? [])]
      .filter((member) =>
        (member.conditions ?? []).some((condition) => condition === 'dead' || condition === 'petrified'),
      )
      .map((member) => member.id);
  }
  for (const member of view.party ?? []) {
    const info: MemberInfo = { name: member.name };
    if (member.class_id !== undefined) info.classId = member.class_id;
    if (member.class_name) info.className = member.class_name;
    if (member.level !== undefined) info.level = member.level;
    ctx.members[member.id] = info;
    registerInventory(ctx.items, member.inventory);
  }
  // The players see no level of a companion whom the referee controls, and the class is the one they appear to have.
  for (const companion of view.companions ?? []) {
    const info: MemberInfo = { name: companion.name };
    if (companion.class_id !== undefined) info.classId = companion.class_id;
    if (companion.class_name) info.className = companion.class_name;
    ctx.members[companion.id] = info;
  }
  // A character who waits in town isn't in the party, but a refusal to bring them back names them.
  for (const waiting of view.away ?? []) ctx.members[waiting.id] ??= { name: waiting.name };
  for (const applicant of view.town_applicants ?? []) {
    (ctx.applicants ??= {})[applicant.id] = applicant.name;
  }
  registerItemNames(ctx, view.item_names ?? {}, view.item_names_plural ?? {});
  // `item_names` names a valuable by its kind, so its own name and its phrase go on top.
  const phrases = valuablePhrases(view);
  for (const [id, name] of Object.entries(valuableNames(view))) registerValuable(ctx, id, name, phrases[id]);
  for (const [id, name] of Object.entries(view.spell_names ?? {})) {
    if (name.trim() !== '') ctx.spells[id] = name;
  }
  for (const [id, name] of Object.entries(view.reversed_spell_names ?? {})) {
    if (name.trim() !== '') (ctx.reversedSpells ??= {})[id] = name;
  }
  for (const dungeon of view.dungeons ?? []) {
    if (dungeon.id && dungeon.name) ctx.dungeons[dungeon.id] = dungeon.name;
  }
  if (view.explored !== undefined) {
    ctx.featureActs = {};
    ctx.featurePrices = {};
    const features = [
      ...view.explored.flatMap((level) => level.features ?? []),
      ...(view.town_features ?? []),
    ];
    for (const feature of features) {
      const label = feature.use_label?.trim() ?? '';
      if (label !== '') ctx.featureActs[feature.id] = lowerFirst(label);
      for (const use of feature.uses ?? []) {
        const act = use.label?.trim() ?? '';
        if (act !== '') ctx.featureActs[use.id] = lowerFirst(act);
        if (use.price != null) (ctx.featurePrices[feature.id] ??= {})[use.id] = priceText(use.price);
      }
    }
  }
  for (const level of view.explored ?? []) {
    for (const area of level.areas ?? []) {
      if (!area.id || !area.name) continue;
      // A rolled room named only by its key reads `Room 4` in every sentence (165).
      const name = roomName(area.name);
      ctx.areas[`${level.dungeon_id}:${level.level_number}:${area.id}`] = name;
      if (!(area.id in ctx.areas)) ctx.areas[area.id] = name;
      // An event names a room trap's area by its handle (osrlib 2.16.0), which only the view connects to the name.
      if (area.handle) ctx.areas[area.handle] = name;
    }
  }
  // While an encounter is open, its groups replace the groups of earlier encounters, so that a monster ID
  // with no known template can take the label of the one kind of monster in the fight. When no encounter is
  // open, the previous groups stay known, because the events of the command that ended the fight name them.
  const earlier = ctx.groups;
  if (view.encounter?.groups) ctx.groups = {};
  for (const group of view.encounter?.groups ?? []) {
    const info: GroupInfo = { label: group.label, labelPlural: group.label_plural || pluralize(group.label) };
    if (group.count !== undefined) info.count = group.count;
    if (group.pursuing !== undefined && group.pursuing !== null) info.pursuing = group.pursuing;
    if (group.fled === true) info.fled = true;
    const size = Math.max(group.count ?? 0, earlier[group.id]?.size ?? 0, earlier[group.id]?.count ?? 0);
    if (size > 0) info.size = size;
    ctx.groups[group.id] = info;
  }
  // Each creature reads by what the table calls it, such as `Goblin 2`, and otherwise by its group's label, which
  // is what the players see. A label or a real name the context already has, such as a referee's NPC name, stays.
  for (const creature of creatureNames(view.encounter?.groups)) {
    const group = ctx.groups[creature.group_id];
    const known: MonsterInfo = ctx.monsters[creature.id] ?? {
      label: group?.label ?? 'monster',
      ...(group === undefined ? {} : { labelPlural: group.labelPlural }),
    };
    ctx.monsters[creature.id] = { ...known, tableName: creature.name, groupId: creature.group_id };
  }
  if (view.town_name) ctx.townName = view.town_name;
  if (view.travel !== undefined)
    ctx.townNames = Object.fromEntries(
      (view.travel?.chart.hexes ?? []).flatMap(({ town_id, town_name }) =>
        town_id && town_name ? [[town_id, town_name]] : [],
      ),
    );
  return ctx;
}

/** Loose shape of the parts of a referee view that the context reads. A `RefereeView` from bxapi fits it. */
export interface RefereeViewLike {
  monsters?: ReadonlyArray<{
    id: string;
    template: { id: string; name?: string; display_name?: string; display_name_plural?: string };
  }>;
  npcs?: ReadonlyArray<{ id: string; name: string; class_id?: string; level?: number }>;
  encounter?: {
    groups?: ReadonlyArray<{
      id: string;
      label: string;
      label_plural?: string;
      monster_ids?: readonly string[];
    }>;
  } | null;
  adventure?: unknown;
}

/**
 * Add what only a referee can resolve: the template of each monster ID, the names of NPC adventurers, the
 * encounter groups with their members, and the adventure's area, dungeon, town, and item names.
 */
export function extendContextWithReferee(ctx: TextContext, view: RefereeViewLike): TextContext {
  const next = cloneContext(ctx);
  for (const monster of view.monsters ?? []) {
    const labels = monsterTemplateLabels(monster.template.id);
    const label =
      monster.template.display_name ??
      labels?.label ??
      monster.template.name?.toLowerCase() ??
      prettifyId(monster.template.id);
    const labelPlural = monster.template.display_name_plural ?? labels?.labelPlural ?? pluralize(label);
    // What the table calls the monster stays, so the referee reads `Goblin 2` as the players do.
    const { tableName, groupId } = next.monsters[monster.id] ?? {};
    next.monsters[monster.id] = {
      label,
      labelPlural,
      templateId: monster.template.id,
      ...(tableName === undefined ? {} : { tableName }),
      ...(groupId === undefined ? {} : { groupId }),
    };
  }
  for (const npc of view.npcs ?? []) {
    const info: MonsterInfo = { label: 'adventurer', labelPlural: 'adventurers', name: npc.name };
    if (npc.class_id) info.templateId = `npc:${npc.class_id}`;
    const { tableName, groupId } = next.monsters[npc.id] ?? {};
    if (tableName !== undefined) info.tableName = tableName;
    if (groupId !== undefined) info.groupId = groupId;
    next.monsters[npc.id] = info;
  }
  for (const group of view.encounter?.groups ?? []) {
    // What the player view states about the group's numbers and movement stays; the referee view adds its labels.
    const { count, size, pursuing, fled } = next.groups[group.id] ?? {};
    next.groups[group.id] = {
      label: group.label,
      labelPlural: group.label_plural || pluralize(group.label),
      ...(count === undefined ? {} : { count }),
      ...(size === undefined ? {} : { size }),
      ...(pursuing === undefined ? {} : { pursuing }),
      ...(fled === undefined ? {} : { fled }),
    };
    for (const monsterId of group.monster_ids ?? []) {
      const known = next.monsters[monsterId] ?? {
        label: group.label,
        labelPlural: group.label_plural || pluralize(group.label),
      };
      next.monsters[monsterId] = { ...known, groupId: group.id };
    }
  }
  readAdventure(next, view.adventure);
  return next;
}

function readAdventure(ctx: TextContext, adventure: unknown): void {
  if (!isRecord(adventure)) return;
  for (const character of asArray(adventure.characters)) {
    if (!isRecord(character)) continue;
    const id = asString(character.id);
    const name = asString(character.name);
    if (id && name) (ctx.cast ??= {})[id] = name;
  }
  // On a map, the party's town is one of the map's, which only the player view names.
  const town = adventure.town;
  if (ctx.townName === undefined && isRecord(town) && asString(town.name)) ctx.townName = asString(town.name);
  for (const dungeon of asArray(adventure.dungeons)) {
    if (!isRecord(dungeon)) continue;
    const dungeonId = asString(dungeon.id);
    if (!dungeonId) continue;
    const dungeonName = asString(dungeon.name);
    if (dungeonName) ctx.dungeons[dungeonId] = dungeonName;
    for (const level of asArray(dungeon.levels)) {
      if (!isRecord(level)) continue;
      const levelNumber = asNumber(level.number);
      for (const area of asArray(level.areas)) {
        if (!isRecord(area)) continue;
        const areaId = asString(area.id);
        const rawName = asString(area.name);
        if (!areaId || !rawName) continue;
        const areaName = roomName(rawName);
        if (levelNumber !== undefined) ctx.areas[`${dungeonId}:${levelNumber}:${areaId}`] = areaName;
        if (!(areaId in ctx.areas)) ctx.areas[areaId] = areaName;
      }
      if (levelNumber !== undefined) readHiddenPlaces(ctx, dungeonId, levelNumber, level);
    }
  }
  for (const item of asArray(adventure.items)) {
    if (!isRecord(item)) continue;
    const id = asString(item.id);
    const name = asString(item.name);
    if (id && name && !equipmentNoun(id)) ctx.items[id] = storedNoun(itemNounFromName(name));
  }
  for (const spell of asArray(adventure.spells)) {
    if (!isRecord(spell)) continue;
    const id = asString(spell.id);
    const name = asString(spell.name);
    if (id && name) ctx.spells[id] = name;
  }
  const references = adventureReferences(adventure);
  if (Object.keys(references.triggers).length > 0) ctx.triggers = { ...ctx.triggers, ...references.triggers };
  for (const [key, uses] of Object.entries(references.flags)) {
    const known = ctx.flags?.[key];
    (ctx.flags ??= {})[key] = {
      setBy: [...(known?.setBy ?? []), ...uses.setBy],
      readBy: [...(known?.readBy ?? []), ...uses.readBy],
    };
  }
}

/** A cell as an adventure document states it, `[x, y]`. */
function asCell(value: unknown): [number, number] | undefined {
  const [x, y] = asArray(value);
  return typeof x === 'number' && typeof y === 'number' ? [x, y] : undefined;
}

/**
 * The reference `DungeonState.found_transitions` and `hidden_state_set` record a way out by: its cell as osrlib's
 * `cell_ref` writes it, with `:` and the side added for a passage, such as `cell:crypt:1:2,3:east`.
 *
 * @param dungeonId - The dungeon's ID.
 * @param levelNumber - The level's number.
 * @param cell - The transition's `position`.
 * @param side - The passage's side, or nothing for a transition with no side.
 */
export function hiddenWayRef(
  dungeonId: string,
  levelNumber: number,
  cell: readonly [number, number],
  side?: string | null,
): string {
  const at = `cell:${dungeonId}:${levelNumber}:${cell[0]},${cell[1]}`;
  return side ? `${at}:${side}` : at;
}

/** Records each hidden cache and transition of one level in `ctx.hidden`, with the area it is in. */
function readHiddenPlaces(
  ctx: TextContext,
  dungeonId: string,
  levelNumber: number,
  level: Record<string, unknown>,
): void {
  const areaAt = new Map<string, string>();
  const features: Array<{ feature: Record<string, unknown>; area?: string }> = [];
  for (const area of asArray(level.areas)) {
    if (!isRecord(area)) continue;
    const rawName = asString(area.name);
    const name = rawName === undefined ? undefined : roomName(rawName);
    for (const cell of asArray(area.cells)) {
      const at = asCell(cell);
      if (at && name) areaAt.set(`${at[0]},${at[1]}`, name);
    }
    for (const feature of asArray(area.features))
      if (isRecord(feature)) features.push({ feature, ...(name ? { area: name } : {}) });
  }
  for (const feature of asArray(level.features)) if (isRecord(feature)) features.push({ feature });
  const place = (cell: [number, number] | undefined, area: string | undefined, kind: string): HiddenPlace => {
    const named = area ?? (cell ? areaAt.get(`${cell[0]},${cell[1]}`) : undefined);
    return { kind, ...(named ? { area: named } : {}), ...(cell ? { cell } : {}) };
  };
  for (const { feature, area } of features) {
    const id = asString(feature.id);
    if (!id || feature.hidden !== true) continue;
    (ctx.hidden ??= {})[`${dungeonId}:${levelNumber}:${id}`] = place(
      asCell(feature.cell),
      area,
      'treasure_cache',
    );
  }
  for (const transition of asArray(level.transitions)) {
    if (!isRecord(transition) || transition.hidden !== true) continue;
    const cell = asCell(transition.position);
    const kind = asString(transition.kind);
    if (!cell || !kind) continue;
    const ref = hiddenWayRef(dungeonId, levelNumber, cell, asString(transition.side));
    (ctx.hidden ??= {})[ref] = place(cell, undefined, kind);
  }
}

/** The trigger titles and flag uses that one adventure document states. */
interface AdventureReferences {
  triggers: Record<string, string>;
  flags: Record<string, FlagInfo>;
}

/**
 * The references of each adventure document the text layer has read. The referee panel builds a context for each
 * change to the game, and a document doesn't change once loaded, so reading its triggers, quests, and gates once
 * keeps a large adventure's update cheap.
 */
const referencesByDocument = new WeakMap<object, AdventureReferences>();

function adventureReferences(adventure: Record<string, unknown>): AdventureReferences {
  let references = referencesByDocument.get(adventure);
  if (!references) {
    const named: Array<{ id: string; name?: string }> = [];
    for (const trigger of asArray(adventure.triggers)) {
      if (!isRecord(trigger)) continue;
      const id = asString(trigger.id);
      const name = asString(trigger.name);
      if (id) named.push(name === undefined ? { id } : { id, name });
    }
    const triggers = Object.fromEntries(triggerTitles(named));
    references = { triggers, flags: readFlags(adventure, triggers) };
    referencesByDocument.set(adventure, references);
  }
  return references;
}

/** The flag keys that a JSON value sets with `set_flag`, and those it reads with a flag pattern or condition. */
function flagUses(value: unknown, sets: Set<string>, reads: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) flagUses(entry, sets, reads);
    return;
  }
  if (!isRecord(value)) return;
  const key = asString(value.key);
  if (key && value.command_type === 'set_flag') sets.add(key);
  if (key && (value.pattern_type === 'flag_set' || value.condition_type === 'flag_equals')) reads.add(key);
  for (const entry of Object.values(value)) flagUses(entry, sets, reads);
}

/** Learn what sets and reads each flag from the adventure's triggers, quests, and gates. */
function readFlags(
  adventure: Record<string, unknown>,
  triggerTitles: Readonly<Record<string, string>>,
): Record<string, FlagInfo> {
  const flags: Record<string, FlagInfo> = {};
  const info = (key: string): FlagInfo => (flags[key] ??= { setBy: [], readBy: [] });
  for (const trigger of asArray(adventure.triggers)) {
    if (!isRecord(trigger)) continue;
    const id = asString(trigger.id);
    const title = id ? `the trigger ${triggerTitles[id] ?? triggerTitle({ id })}` : 'an adventure trigger';
    const sets = new Set<string>();
    const reads = new Set<string>();
    flagUses(trigger.consequences, sets, reads);
    flagUses({ when: trigger.when, conditions: trigger.conditions }, new Set(), reads);
    for (const key of sets) info(key).setBy.push(title);
    for (const key of reads) info(key).readBy.push(title);
  }
  for (const quest of asArray(adventure.quests)) {
    if (!isRecord(quest)) continue;
    const name = asString(quest.name) ?? 'a quest';
    const sets = new Set<string>();
    const reads = new Set<string>();
    flagUses(quest, sets, reads);
    for (const key of sets) info(key).setBy.push(`the quest ${name}`);
    for (const key of reads) info(key).readBy.push(`the quest ${name}`);
  }
  if (!Array.isArray(adventure.dungeons)) return flags;
  for (const gate of adventureGates(adventure as unknown as GateSource)) {
    const reads = new Set<string>();
    for (const condition of gateConditions(gate.requires)) flagUses(condition, new Set(), reads);
    for (const key of reads) info(key).readBy.push(`the gate ${gate.title}`);
  }
  return flags;
}

/** Entries from the rules catalogs (`/v1/rules/equipment`, `/magic-items`, `/spells`, `/monsters`). */
export interface CatalogEntries {
  equipment?: ReadonlyArray<{ id: string; name: string }>;
  magicItems?: ReadonlyArray<{ id: string; name: string }>;
  spells?: ReadonlyArray<{ id: string; name: string }>;
  monsters?: ReadonlyArray<{ id: string; name: string; label?: string; label_plural?: string }>;
  areas?: ReadonlyArray<{ id: string; name: string }>;
}

/**
 * Add names from catalog listings, such as the pages that `GET /v1/rules/spells` returns. Pass the entries as
 * the catalog prints them: an equipment lot name such as `Torches (6)` and a title-case magic item name such as
 * `Ring of Fire Resistance` both become nouns that read well in a sentence (`torch`, `ring of fire resistance`).
 * A built-in ID keeps the noun osrlib states for it.
 */
export function extendContextWithCatalog(ctx: TextContext, entries: CatalogEntries): TextContext {
  const next = cloneContext(ctx);
  for (const entry of entries.equipment ?? []) {
    if (!equipmentNoun(entry.id)) next.items[entry.id] = itemNounFromName(entry.name, { catalog: true }).one;
  }
  for (const entry of entries.magicItems ?? []) {
    if (!magicItemTemplateName(entry.id))
      next.items[entry.id] = itemNounFromName(entry.name, { catalog: true }).one;
  }
  for (const entry of entries.spells ?? []) {
    if (!spellCatalogName(entry.id)) next.spells[entry.id] = entry.name;
  }
  for (const entry of entries.areas ?? []) next.areas[entry.id] = roomName(entry.name);
  return next;
}

/**
 * Add display names by item ID, with their plurals when you have them, such as a player view's `item_names` and
 * `item_names_plural`: `{ 'magic-item-0001': 'potion', hand_of_saint_corvane: 'Hand of Saint Corvane' }`. Each
 * name becomes a noun that reads well in a sentence. A built-in equipment ID keeps the noun osrlib states for it, an
 * unidentified magic item keeps its masked name, and an adventure's proper name keeps its capitals.
 *
 * ```ts
 * ctx = extendContextWithNames(ctx, view.item_names, view.item_names_plural);
 * itemName('hand_of_saint_corvane', ctx); // 'the Hand of Saint Corvane'
 * ```
 */
export function extendContextWithNames(
  ctx: TextContext,
  names: Readonly<Record<string, string>>,
  plurals: Readonly<Record<string, string>> = {},
): TextContext {
  const next = cloneContext(ctx);
  registerItemNames(next, names, plurals);
  return next;
}

/** What players called one monster group or monster, as a feed entry's `names` records it. */
export interface EntryLabelLike {
  label: string;
  label_plural?: string;
  /** For a group, how many of it were alive when the entry was written. */
  count?: number;
  /** For a group, the most it has had alive. */
  size?: number;
  /** For a group, how many of it were alive before the command ran. */
  count_before?: number;
  /** For a monster, the group it was in before the command ran. */
  group_id?: string;
  /** For a monster with `group_id`, `true` when it was down before the command ran. */
  defeated_before?: boolean;
  /** For a monster that the command moved to a new group, the group it was in after the command. */
  group_after?: string;
  /** For a monster, what the table called it in its encounter, such as `Goblin 2`. */
  name?: string;
}

/** Loose shape of a game feed entry's `names` from the bxvtt server. A protocol `EntryNames` fits it. */
export interface EntryNamesLike {
  members?: Readonly<Record<string, string>>;
  /** The members the events name who were turned to stone before the command. */
  petrified?: readonly string[];
  /** The names of the people for hire, by applicant ID. An entry stored before osrlib 2.35.0 has none. */
  applicants?: Readonly<Record<string, string>>;
  groups?: Readonly<Record<string, EntryLabelLike>>;
  monsters?: Readonly<Record<string, EntryLabelLike>>;
  items?: Readonly<Record<string, string>>;
  /** What to call two or more of each item in `items`, by item ID. */
  items_plural?: Readonly<Record<string, string>>;
  /**
   * What to call each named valuable of `items` in the middle of a sentence, by item ID, as the player view's
   * `valuable_phrases` states it. An entry stored before osrlib 2.10.0 has none.
   */
  valuable_phrases?: Readonly<Record<string, string>>;
  /** Dungeon names by dungeon ID, for the dungeons the party has entered. */
  dungeons?: Readonly<Record<string, string>>;
  /**
   * Level names by `"{dungeon_id}:{level_number}"`, for the levels the events name that the party has reached,
   * with `""` for a level with no name. An entry stored before the server recorded them has none.
   */
  levels?: Readonly<Record<string, string>>;
  /** The names of the towns where the party stood before and after the command, by the address of the hex. */
  towns?: Readonly<Record<string, string>>;
  /** The town where the party was after the command, or the last one where it was. An older entry has none. */
  town?: string;
  /** The stance of the encounter open after the command, such as `hostile`. An older entry has none. */
  stance?: string;
}

/**
 * Add the names a game feed entry recorded for the IDs in its events (`entry.names` from the bxvtt server), so
 * the entry reads later as it read live. Without them, a battle loaded from the feed history reads "A monster
 * hits Osric", because the encounter that named the goblins is gone from the player view.
 *
 * The entry's member, group, and monster labels replace what the context had for those IDs, because they are
 * what the players saw when the command ran. Its item names fill in the items the context doesn't know, read as
 * in [`extendContextWithNames`][extendContextWithNames].
 *
 * ```ts
 * for (const entry of feed.entries) {
 *   if (entry.kind !== 'game') continue;
 *   const lines = describeEvents(entry.events, extendContextWithEntryNames(ctx, entry.names));
 * }
 * ```
 *
 * @param ctx - The context, which isn't changed.
 * @param names - The entry's `names`, or `undefined` for an entry that has none.
 * @returns A new context.
 */
export function extendContextWithEntryNames(
  ctx: TextContext,
  names: EntryNamesLike | undefined,
): TextContext {
  if (names === undefined) return ctx;
  const next = cloneContext(ctx);
  const label = (entry: EntryLabelLike) => ({
    label: entry.label,
    labelPlural:
      entry.label_plural && entry.label_plural !== '' ? entry.label_plural : pluralize(entry.label),
  });
  for (const [id, name] of Object.entries(names.members ?? {})) {
    if (name.trim() !== '') next.members[id] = { ...next.members[id], name };
  }
  for (const [id, name] of Object.entries(names.applicants ?? {})) {
    if (name.trim() !== '') (next.applicants ??= {})[id] = name;
  }
  for (const [id, entry] of Object.entries(names.groups ?? {})) {
    if (entry.label.trim() === '') continue;
    // The entry describes its own moment, so a group that fled later still counts in it.
    const known: Partial<GroupInfo> = { ...next.groups[id] };
    delete known.fled;
    next.groups[id] = {
      ...known,
      ...label(entry),
      ...(entry.count === undefined ? {} : { count: entry.count }),
      ...(entry.size === undefined ? {} : { size: entry.size }),
    };
  }
  for (const [id, name] of Object.entries(names.dungeons ?? {})) {
    if (name.trim() !== '') next.dungeons[id] = name;
  }
  // A level's name comes from the entry alone, never from a view, so an entry reads as it was recorded. An empty
  // name is kept: it records that the level has none.
  if (names.levels !== undefined) next.levels = { ...next.levels, ...names.levels };
  if (names.towns !== undefined) next.hexTowns = { ...names.towns };
  // The party can be in another town by now, or in another game.
  if (names.town !== undefined && names.town.trim() !== '') next.townName = names.town;
  for (const [id, entry] of Object.entries(names.monsters ?? {})) {
    if (entry.label.trim() === '') continue;
    // The entry's label and table name replace the context's, and a real name the context has, such as a
    // referee's NPC name, stays.
    const tableName = entry.name !== undefined && entry.name.trim() !== '' ? entry.name : undefined;
    next.monsters[id] = {
      ...next.monsters[id],
      ...label(entry),
      ...(tableName === undefined ? {} : { tableName }),
      // The group it was in before the command. `withGroupCounts` moves it when the command splits the group.
      ...(entry.group_id === undefined ? {} : { groupId: entry.group_id }),
    };
  }
  const unknownItems = Object.fromEntries(
    Object.entries(names.items ?? {}).filter(([id]) => next.items[id] === undefined),
  );
  // A named valuable reads by the phrase the entry recorded. One with none, from an entry stored before osrlib
  // 2.10.0, stays in `unknownItems` and reads by the fallback in `legacyValuableNoun`.
  for (const [id, phrase] of Object.entries(names.valuable_phrases ?? {})) {
    const name = unknownItems[id];
    if (idKind(id) !== 'valuable' || name === undefined) continue;
    registerValuable(next, id, name, phrase);
    delete unknownItems[id];
  }
  return extendContextWithNames(next, unknownItems, names.items_plural ?? {});
}

/** Shape of any event that the context can learn from. */
export interface LearnableEvent {
  event_type: string;
  code: string;
  [key: string]: unknown;
}

/**
 * Learn names from events a player may see:
 *
 * - A defeated monster reveals what that monster ID was, when the context doesn't name it yet. A monster the
 *   context already names, such as one that `extendContextWithEntryNames` labelled as the players saw it, keeps
 *   that label, so a disguised monster isn't unmasked by its defeat.
 * - An identified item reveals what an item instance ID was.
 * - A new party member and a new encounter group reveal their names.
 * - Since osrlib 2.12, an item event names the items it lists in `item_names` and `item_names_plural` (and an
 *   `equipment_destroyed` event names its saved items in `saved_item_names`), with the names the party knew when it
 *   happened. Those names fill in only the items the context doesn't name, so an item a command used up, sold, or
 *   left behind still has a name. An event stored before 2.12 has none.
 * - Since osrlib 2.17.0, an item event also states the own name and the phrase of each named valuable it lists
 *   (`valuable_names` and `valuable_phrases`), so a gem or a piece of jewellery that left the view reads by its name.
 *
 * Call it with the events of a command outcome before you describe them, so that a line like `monster-0003 is
 * slain` can say which kind of monster it was.
 */
export function extendContextWithEvents(ctx: TextContext, events: readonly LearnableEvent[]): TextContext {
  let next: TextContext | undefined;
  const edit = (): TextContext => (next ??= cloneContext(ctx));
  for (const event of events) {
    for (const [namesKey, pluralsKey] of EVENT_ITEM_NAME_FIELDS) {
      const names = stringRecord(event[namesKey]);
      const unknown = Object.fromEntries(
        Object.entries(names).filter(([id]) => (next ?? ctx).items[id] === undefined),
      );
      if (Object.keys(unknown).length > 0)
        registerItemNames(edit(), unknown, stringRecord(event[pluralsKey]));
    }
    // Since osrlib 2.17.0, an item event states the own name and the phrase of each named valuable it lists, by instance
    // ID, as the party knew it then. The name goes on top of the kind that `item_names` gives, as the view's does.
    const valuablePhrasesOf = stringRecord(event.valuable_phrases);
    for (const [id, name] of Object.entries(stringRecord(event.valuable_names))) {
      if (idKind(id) === 'valuable' && name.trim() !== '')
        registerValuable(edit(), id, name, valuablePhrasesOf[id]);
    }
    switch (event.event_type) {
      case 'monster_defeated': {
        const monsterId = asString(event.monster_id);
        const templateId = asString(event.template_id);
        // Only a built-in template names what the players saw. An adventure's own template, such as the
        // disguised `drowned_prior`, can show the players another name, so its ID teaches nothing.
        const labels = templateId ? monsterTemplateLabels(templateId) : undefined;
        if (monsterId && templateId && labels && ctx.monsters[monsterId] === undefined) {
          edit().monsters[monsterId] = { label: labels.label, labelPlural: labels.labelPlural, templateId };
        }
        break;
      }
      case 'item_identified':
      case 'curse_revealed': {
        const instanceId = asString(event.instance_id);
        const templateId = asString(event.template_id);
        if (instanceId && templateId) {
          // Since osrlib 2.8, an identified item's event states its display names. An older event reads by the
          // built-in catalog, or by the words of its template ID.
          const noun = magicItemTemplateNoun(templateId);
          const name = asString(event.display_name) ?? noun?.one;
          const plural = asString(event.display_name_plural) ?? noun?.many;
          const next = edit();
          if (name !== undefined) next.items[instanceId] = name;
          if (name !== undefined && plural !== undefined) (next.itemsPlural ??= {})[instanceId] = plural;
          else if (name !== undefined) delete next.itemsPlural?.[instanceId];
        }
        break;
      }
      case 'member_added': {
        const characterId = asString(event.character_id);
        const name = asString(event.name);
        if (characterId && name) {
          const info: MemberInfo = { name };
          // A companion whose sheet the players don't see goes by the class they seem to have, for the referee too, as in
          // the player view. The level in a player's copy is 0.
          const classId = asString(event.shown_class_id) ?? asString(event.class_id);
          const level = asNumber(event.level);
          if (classId) info.classId = classId;
          if (level !== undefined && asString(event.shown_class_id) === undefined) info.level = level;
          edit().members[characterId] = info;
        }
        break;
      }
      case 'group_approached':
      case 'encounter_group_joined': {
        const groupId = asString(event.group_id);
        const label = asString(event.label);
        if (groupId && label) {
          edit().groups[groupId] = {
            label,
            labelPlural: asString(event.label_plural) ?? pluralize(label),
            ...(asNumber(event.count) !== undefined ? { count: asNumber(event.count) } : {}),
          };
        }
        break;
      }
      case 'npc_party_spawned': {
        const ids = asArray(event.npc_ids).filter((id): id is string => typeof id === 'string');
        const classes = asArray(event.class_ids);
        ids.forEach((id, index) => {
          const classId = asString(classes[index]);
          edit().monsters[id] = {
            label: classId ? `${prettifyId(classId)} adventurer` : 'adventurer',
            labelPlural: classId ? `${prettifyId(classId)} adventurers` : 'adventurers',
            ...(classId ? { templateId: `npc:${classId}` } : {}),
          };
        });
        break;
      }
      default:
        break;
    }
  }
  return next ?? ctx;
}

/** Return a copy of a context that you can change without touching the original. */
export function cloneContext(ctx: TextContext): TextContext {
  const copy: TextContext = {
    members: { ...ctx.members },
    groups: { ...ctx.groups },
    monsters: { ...ctx.monsters },
    items: { ...ctx.items },
    spells: { ...ctx.spells },
    areas: { ...ctx.areas },
    dungeons: { ...ctx.dungeons },
  };
  if (ctx.applicants !== undefined) copy.applicants = { ...ctx.applicants };
  if (ctx.cast !== undefined) copy.cast = { ...ctx.cast };
  if (ctx.levels !== undefined) copy.levels = { ...ctx.levels };
  if (ctx.itemsPlural !== undefined) copy.itemsPlural = { ...ctx.itemsPlural };
  if (ctx.valuablePhrases !== undefined) copy.valuablePhrases = { ...ctx.valuablePhrases };
  if (ctx.reversedSpells !== undefined) copy.reversedSpells = { ...ctx.reversedSpells };
  if (ctx.overloaded !== undefined) copy.overloaded = [...ctx.overloaded];
  if (ctx.notEating !== undefined) copy.notEating = [...ctx.notEating];
  if (ctx.featureActs !== undefined) copy.featureActs = { ...ctx.featureActs };
  if (ctx.featurePrices !== undefined) copy.featurePrices = { ...ctx.featurePrices };
  if (ctx.mode !== undefined) copy.mode = ctx.mode;
  if (ctx.noReferee !== undefined) copy.noReferee = ctx.noReferee;
  if (ctx.townName !== undefined) copy.townName = ctx.townName;
  if (ctx.triggers !== undefined) copy.triggers = { ...ctx.triggers };
  if (ctx.flags !== undefined) copy.flags = { ...ctx.flags };
  if (ctx.hidden !== undefined) copy.hidden = { ...ctx.hidden };
  if (ctx.startHour !== undefined) copy.startHour = ctx.startHour;
  if (ctx.audienceGroups !== undefined) copy.audienceGroups = [...ctx.audienceGroups];
  if (ctx.stance !== undefined) copy.stance = ctx.stance;
  if (ctx.entryRounds !== undefined) copy.entryRounds = ctx.entryRounds;
  if (ctx.hexTowns !== undefined) copy.hexTowns = { ...ctx.hexTowns };
  if (ctx.townNames !== undefined) copy.townNames = { ...ctx.townNames };
  if (ctx.modeChange !== undefined) copy.modeChange = ctx.modeChange;
  if (ctx.deadMembers !== undefined) copy.deadMembers = [...ctx.deadMembers];
  if (ctx.command !== undefined) copy.command = ctx.command;
  return copy;
}

/** Merge several contexts. Later contexts win on a conflict. */
export function mergeContexts(...contexts: readonly TextContext[]): TextContext {
  const merged = emptyContext();
  for (const ctx of contexts) {
    Object.assign(merged.members, ctx.members);
    Object.assign(merged.groups, ctx.groups);
    Object.assign(merged.monsters, ctx.monsters);
    Object.assign(merged.items, ctx.items);
    if (ctx.itemsPlural !== undefined) merged.itemsPlural = { ...merged.itemsPlural, ...ctx.itemsPlural };
    if (ctx.valuablePhrases !== undefined)
      merged.valuablePhrases = { ...merged.valuablePhrases, ...ctx.valuablePhrases };
    Object.assign(merged.spells, ctx.spells);
    Object.assign(merged.areas, ctx.areas);
    Object.assign(merged.dungeons, ctx.dungeons);
    if (ctx.applicants !== undefined) merged.applicants = { ...merged.applicants, ...ctx.applicants };
    if (ctx.cast !== undefined) merged.cast = { ...merged.cast, ...ctx.cast };
    if (ctx.levels !== undefined) merged.levels = { ...merged.levels, ...ctx.levels };
    if (ctx.reversedSpells !== undefined)
      merged.reversedSpells = { ...merged.reversedSpells, ...ctx.reversedSpells };
    if (ctx.overloaded !== undefined) merged.overloaded = [...ctx.overloaded];
    if (ctx.notEating !== undefined) merged.notEating = [...ctx.notEating];
    if (ctx.featureActs !== undefined) merged.featureActs = { ...ctx.featureActs };
    if (ctx.featurePrices !== undefined) merged.featurePrices = { ...ctx.featurePrices };
    if (ctx.mode !== undefined) merged.mode = ctx.mode;
    if (ctx.townName !== undefined) merged.townName = ctx.townName;
    if (ctx.triggers !== undefined) merged.triggers = { ...merged.triggers, ...ctx.triggers };
    if (ctx.flags !== undefined) merged.flags = { ...merged.flags, ...ctx.flags };
    if (ctx.hidden !== undefined) merged.hidden = { ...merged.hidden, ...ctx.hidden };
  }
  return merged;
}

// ID patterns ------------------------------------------------------------------------------------------------

export type IdKind =
  | 'character'
  | 'monster'
  | 'group'
  | 'npc'
  | 'effect'
  | 'magic-item'
  | 'valuable'
  | 'cache'
  | 'temple'
  | 'side'
  | 'other';

/** Matches the entity IDs that osrlib allocates and that appear in messages and events. */
export const ENTITY_ID_PATTERN =
  /\b(?:character|monster|group|npc|effect|magic-item|valuable|cache)-\d{4,}\b|\btown-cleric\b/g;

/** Classify an ID by its prefix. */
export function idKind(id: string): IdKind {
  const match = /^(character|monster|group|npc|effect|magic-item|valuable|cache)-\d+$/.exec(id);
  if (match) return match[1] as IdKind;
  if (id === 'town-cleric') return 'temple';
  if (id === 'party' || id === 'monsters') return 'side';
  return 'other';
}

/** Who won an initiative roll. See {@link initiativeWin}. */
export interface InitiativeWin {
  side: 'party' | 'monsters';
  /** The groups or creatures of the monsters' side that rolled, by ID in the order they act. */
  monsters: string[];
}

/** An initiative event's `order`, or an empty list for an entry that was stored without one. */
export function initiativeOrder(event: object): string[] {
  const order: unknown[] = 'order' in event && Array.isArray(event.order) ? event.order : [];
  return order.filter((key): key is string => typeof key === 'string');
}

/** Whether an initiative event has dice and doesn't say who goes first, as an entry stored without its order. */
export function rolledWithoutOrder(event: object): boolean {
  const entries: unknown[] = 'entries' in event && Array.isArray(event.entries) ? event.entries : [];
  return (
    initiativeOrder(event).length === 0 &&
    entries.some(
      (entry) => typeof entry === 'object' && entry !== null && 'total' in entry && entry.total !== undefined,
    )
  );
}

/** The keys of an initiative event's `order` that rolled, which leaves out the ones with a fixed place. */
export function initiativeRollers(event: object): string[] {
  const listed: unknown[] = 'fixed' in event && Array.isArray(event.fixed) ? event.fixed : [];
  const fixed = new Set(
    listed.map((entry) =>
      typeof entry === 'object' && entry !== null && 'key' in entry ? entry.key : undefined,
    ),
  );
  return initiativeOrder(event).filter((key) => !fixed.has(key));
}

/** The last total of a side under side initiative, or `undefined` when the reader's copy has none. */
function sideTotal(event: object, side: 'party' | 'monsters'): number | undefined {
  const entries: unknown[] = 'entries' in event && Array.isArray(event.entries) ? event.entries : [];
  for (const entry of entries)
    if (typeof entry === 'object' && entry !== null && 'key' in entry && entry.key === side)
      return 'total' in entry && typeof entry.total === 'number' ? entry.total : undefined;
  return undefined;
}

/**
 * Who won an `initiative_rolled` or `tactical_initiative_rolled` event's roll, or `null` when a side has nobody who
 * rolled, or when the reader's copy doesn't say.
 *
 * Under side initiative, the totals of the two sides say it. A player's copy that was stored without the monsters' total
 * can state the `winner` instead. `order` can't say it, because a slow weapon puts the monsters first whoever won, so a
 * copy with neither names no winner. Under individual initiative, the first combatant in `order` that rolled decides.
 *
 * A player's copy of a roll on a grid leaves out the monsters the party couldn't see, so `monsters` can be empty when the
 * monsters' side rolled.
 *
 * Winning isn't acting first: a group with a fixed place can act before the winners, and surprised monsters that win
 * don't act.
 *
 * @param event - The event.
 * @param isMember - Whether an ID is a party member's.
 */
export function initiativeWin(
  event: object,
  isMember: (id: string) => boolean = (id) => idKind(id) === 'character',
): InitiativeWin | null {
  const rolled = initiativeRollers(event);
  const party = (key: string) => key === 'party' || isMember(key);
  const monsters = rolled.filter((key) => !party(key));
  const ours = sideTotal(event, 'party');
  const theirs = sideTotal(event, 'monsters');
  if (ours !== undefined && theirs !== undefined)
    return ours === theirs ? null : { side: ours > theirs ? 'party' : 'monsters', monsters };
  const [first] = rolled;
  if (first === undefined || monsters.length === 0 || monsters.length === rolled.length) return null;
  if ('winner' in event && (event.winner === 'party' || event.winner === 'monsters'))
    return { side: event.winner, monsters };
  if ('mode' in event && event.mode === 'side') return null;
  return { side: party(first) ? 'party' : 'monsters', monsters };
}

/** True when a string has the form of an ID that osrlib allocates, such as `character-0003`. */
export function isEntityId(value: string): boolean {
  return idKind(value) !== 'other' && idKind(value) !== 'side';
}

/**
 * What a name function returns for a reference that no words name, when its caller has no way to leave the target
 * out. Lists and sentences that can drop a target use {@link namedTargets} or {@link isUnnamedReference} first.
 */
const UNNAMED_TARGET = 'a target';

// Name resolution -------------------------------------------------------------------------------------------

/** Name of a party member. A member that the context doesn't know reads as `a party member`. */
export function memberName(id: string | null | undefined, ctx: TextContext): string {
  if (!id) return 'a party member';
  const known = ctx.members[id];
  if (known) return known.name;
  const kind = idKind(id);
  if (kind === 'character') return 'a party member';
  if (kind === 'npc') return npcName(id, ctx);
  if (kind === 'monster' || kind === 'group') return entityName(id, ctx);
  if (isUnnamedReference(id)) return UNNAMED_TARGET;
  return isEntityId(id) ? entityName(id, ctx) : (referenceName(id) ?? prettifyId(id));
}

/** The name of a person for hire in town, by applicant ID, or `that person` when the context doesn't know them. */
export function applicantName(id: string, ctx: TextContext): string {
  return ctx.applicants?.[id] ?? 'that person';
}

/** The name of one of the adventure's characters, which only a referee's context knows. */
export function castName(ref: string, ctx: TextContext): string {
  return ctx.cast?.[ref] ?? 'that character';
}

/**
 * What a line calls a reference that osrlib builds from authored IDs. Only a door's `door:priory:1:2,19:north` has a
 * name in words: `the door`. The prefix of a cell reference or of a kind this layer doesn't know says nothing a
 * reader can use, so those have no name, and a line leaves the target out (see {@link isUnnamedReference}).
 * Returns `undefined` for a string that isn't a reference and for a reference with no name.
 */
export function referenceName(id: string): string | undefined {
  return id.startsWith('door:') ? 'the door' : undefined;
}

/**
 * True for a reference that no words name: a cell reference, or a reference of a kind this layer doesn't know. A
 * line that lists targets drops such an entry with {@link namedTargets}, and a line with one target leaves it out.
 */
export function isUnnamedReference(id: string): boolean {
  return id.includes(':') && referenceName(id) === undefined;
}

/** The ids that words can name, in order: the list without its cell references and references of unknown kinds. */
export function namedTargets(ids: readonly string[]): string[] {
  return ids.filter((id) => !isUnnamedReference(id));
}

/**
 * The class of a member as it reads in the middle of a sentence, when known: `thief`, or `warlock of Sarn`. The
 * player view's class name comes first, so a custom class reads by its own name. {@link classInSentence} decides
 * which letters read in lower case.
 */
export function memberClass(id: string, ctx: TextContext): string | undefined {
  const known = ctx.members[id];
  if (known?.className) return classInSentence(known.className);
  const classId = known?.classId;
  return classId ? classInSentence(classCatalogName(classId) ?? prettifyId(classId)) : undefined;
}

function npcName(id: string, ctx: TextContext): string {
  const known = ctx.monsters[id];
  if (known?.name) return known.name;
  if (known) return tabledName(known);
  return 'an adventurer';
}

/** The labels all current groups share, when exactly one label is known. */
function soleGroupLabel(ctx: TextContext): string | undefined {
  const labels = new Set(Object.values(ctx.groups).map((group) => group.label));
  return labels.size === 1 ? [...labels][0] : undefined;
}

/**
 * Name of a monster: its own name when it has one (an NPC adventurer's), what the table calls it in its encounter
 * (`Goblin 2`), or its label (`a goblin`). A monster the context can't resolve takes the label of the encounter's
 * only monster group when there is just one kind, and otherwise reads as `a monster`.
 */
export function monsterName(
  id: string | null | undefined,
  ctx: TextContext,
  groupId?: string | null,
): string {
  if (!id) return 'a monster';
  const known = ctx.monsters[id];
  if (known?.name) return known.name;
  if (known) return tabledName(known);
  // An event that states the creature's group (osrlib 2.16.0) names it by the label the players saw for the group.
  const group = groupId ? ctx.groups[groupId] : undefined;
  if (group) return creatureByLabel(group.label);
  const sole = soleGroupLabel(ctx);
  return sole ? creatureByLabel(sole) : 'a monster';
}

/**
 * Whether a group label is a proper name, such as `Mag Corrie`, `Gashnak One-Ear`, or `Mag's bodyguard`: the
 * adventure writes it with a capital letter. A proper name takes no article and no plural. A common noun, such
 * as `goblin` or `robed corpse`, is written in lower case. A label that starts with "the", such as `The warden`,
 * isn't a proper name: see {@link isDefiniteLabel}.
 */
export function isProperLabel(label: string): boolean {
  return !isDefiniteLabel(label) && /^\p{Lu}/u.test(label.trim());
}

/**
 * Whether a label starts with "the" in any case, such as `the warden` or `The warden`. The author gave it its own
 * article, so it names one creature, and the text adds no other article: `the warden`, `the warden's`, and with a
 * count above one, `the 3 wardens`.
 */
export function isDefiniteLabel(label: string): boolean {
  return /^the\s+\S/i.test(label.trim());
}

/** A label without the "the" that starts it: `warden` for `The warden`. Any other label is returned trimmed. */
function withoutThe(label: string): string {
  return label.trim().replace(/^the\s+/i, '');
}

/** A label that starts with "the", as it reads in the middle of a sentence: `the warden` for `The warden`. */
function definiteLabel(label: string): string {
  return `the ${withoutThe(label)}`;
}

/**
 * A creature the context knows, in a sentence: what the table calls it when that tells it apart from others of its
 * label (`Goblin 2`), and otherwise its label (`an ogre`, or `Mag Corrie` for a proper name).
 */
function tabledName(known: MonsterInfo): string {
  const table = known.tableName;
  if (table !== undefined && table !== capitalizeFirst(known.label.trim())) return table;
  return creatureByLabel(known.label);
}

/**
 * One creature by its label, as it reads in the middle of a sentence: `a goblin`, `Mag Corrie` for a proper name,
 * or `the warden` for a label that starts with "the".
 */
export function creatureByLabel(label: string): string {
  if (isDefiniteLabel(label)) return definiteLabel(label);
  return isProperLabel(label) ? label : withArticle(label);
}

/**
 * The plural noun of a label, without an article, for a phrase such as "One of the {noun}": `goblins`, or `wardens`
 * for `the warden`.
 *
 * @param label - What to call one of them.
 * @param labelPlural - What to call several, when known.
 */
export function pluralNoun(label: string, labelPlural: string | null | undefined): string {
  const plural = labelPlural && labelPlural.trim() !== '' ? labelPlural : pluralize(withoutThe(label));
  return withoutThe(plural);
}

/**
 * A group by its label and size, as it reads in a list: `2 goblins`, `a robed corpse`, or `Mag Corrie` for a
 * proper name, which takes no count. A label that starts with "the" keeps its article, with the count after it:
 * `the warden`, or `the 3 wardens`.
 *
 * @param label - What to call one of them.
 * @param labelPlural - What to call several.
 * @param count - How many there are.
 */
export function countedLabel(label: string, labelPlural: string | undefined, count: number): string {
  if (isDefiniteLabel(label))
    return count <= 1 ? definiteLabel(label) : `the ${count} ${pluralNoun(label, labelPlural)}`;
  if (isProperLabel(label) && count <= 1) return label;
  if (count === 1) return withArticle(label);
  return `${count} ${labelPlural && labelPlural !== '' ? labelPlural : pluralize(label)}`;
}

/** Name of a monster group: `the goblins`. Pass `count` to include a number: `3 goblins`. */
export function groupName(
  id: string | null | undefined,
  ctx: TextContext,
  options: { count?: number } = {},
): string {
  const known = id ? ctx.groups[id] : undefined;
  if (!known) {
    if (options.count !== undefined) return options.count === 1 ? 'a monster' : `${options.count} monsters`;
    return 'the monsters';
  }
  if (options.count !== undefined) return countedLabel(known.label, known.labelPlural, options.count);
  return groupInfoName(known);
}

/**
 * A group by its labels and size, as a sentence names it: `the goblins`, `the goblin` for one, `Mag Corrie`, or
 * `the warden`. Use it for a group an event describes, such as one that splits off and runs; for a group by its ID,
 * use {@link groupName}.
 */
export function groupInfoName(group: GroupInfo): string {
  const one = groupIsSingle(group);
  // A label with its own "the" keeps it: `the warden`, or `the wardens` for several.
  if (isDefiniteLabel(group.label))
    return one === false ? `the ${pluralNoun(group.label, group.labelPlural)}` : definiteLabel(group.label);
  // A proper name takes no article: `Mag Corrie`, or `Mag's bodyguards` for several.
  if (isProperLabel(group.label)) return one === false ? group.labelPlural : group.label;
  return one === true ? `the ${group.label}` : `the ${group.labelPlural}`;
}

/** The company the party faces, as a line names it, and whether a verb after it takes the plural. */
export interface Audience {
  /** Each group's name joined into a list: `the goblins`, `Mag Corrie and Mag's bodyguard`, or `the monsters`. */
  text: string;
  /** `false` only when the company is one creature. */
  plural: boolean;
}

/** Whether a group is still in the encounter: it has creatures alive, or its count is unknown, and it hasn't fled. */
export function groupInPlay(group: GroupInfo): boolean {
  return (group.count === undefined || group.count > 0) && group.fled !== true;
}

/**
 * Whom the party faces in the encounter: each group the context knows that is still in it (see
 * {@link groupInPlay}), joined into a list ("the goblins", "Mag Corrie and the 2 guards"), or "the monsters" when it
 * knows none. A context whose
 * `audienceGroups` is set counts only those groups. `plural` is false only for a single creature, for the verb that
 * follows.
 */
export function encounterAudience(ctx: TextContext): Audience {
  return audienceOf(groupsInPlay(ctx), ctx) ?? { text: 'the monsters', plural: true };
}

/** The groups that {@link encounterAudience} names, by ID. */
export function groupsInPlay(ctx: TextContext): Array<[string, GroupInfo]> {
  const only = ctx.audienceGroups === undefined ? undefined : new Set(ctx.audienceGroups);
  return Object.entries(ctx.groups)
    .filter(([groupId]) => only === undefined || only.has(groupId))
    .filter(([, group]) => groupInPlay(group));
}

/** Groups as one company, or `null` when there are none. */
function audienceOf(groups: ReadonlyArray<[string, GroupInfo]>, ctx: TextContext): Audience | null {
  const [first] = groups;
  if (first === undefined) return null;
  return {
    text: joinList(groups.map(([groupId]) => groupName(groupId, ctx))),
    plural: groups.length > 1 || groupNameIsPlural(first[1]),
  };
}

/**
 * Some of the groups the party faces, named as {@link encounterAudience} names the whole company: only the groups
 * of the creatures that did something, such as "the goblins" that attacked. A group counts even when its last
 * creature fell afterward, because what it did still happened. When the context knows none of the groups, it names
 * the whole company.
 *
 * @param groupIds - The groups, by ID. A repeat counts once.
 * @param ctx - The text context.
 */
export function groupsAudience(groupIds: Iterable<string>, ctx: TextContext): Audience {
  const groups = [...new Set(groupIds)].flatMap((groupId): Array<[string, GroupInfo]> => {
    const known = ctx.groups[groupId];
    return known === undefined ? [] : [[groupId, known]];
  });
  return audienceOf(groups, ctx) ?? encounterAudience(ctx);
}

/**
 * The company the party faces followed by the verb phrase that agrees with it: "the goblins give chase", or
 * "the warden gives chase" for one creature.
 *
 * @param ctx - The text context, whose groups name the company. See {@link encounterAudience}.
 * @param plural - The verb phrase for a company of several creatures.
 * @param singular - The verb phrase for one creature.
 */
export function audienceClause(ctx: TextContext, plural: string, singular: string): string {
  const audience = encounterAudience(ctx);
  return `${audience.text} ${audience.plural ? plural : singular}`;
}

/**
 * Whether a group's name is a plural: a proper name and a label that starts with "the" are one creature unless the
 * group is known to have several, and a common label is several unless it is known to be one.
 */
export function groupNameIsPlural(group: GroupInfo): boolean {
  const one = groupIsSingle(group);
  if (isProperLabel(group.label) || isDefiniteLabel(group.label)) return one === false;
  return one !== true;
}

/**
 * Whether an ID names a group of several creatures, so its name is a plural: a group the context knows with more
 * than one, or a group it doesn't know, which reads as "the monsters". A proper name or a label that starts with
 * "the" is one unless the group is known to have several. A party, a member, or a monster is one.
 */
export function isPluralGroup(id: string | null | undefined, ctx: TextContext): boolean {
  if (!id || idKind(id) !== 'group') return false;
  const known = ctx.groups[id];
  return known === undefined || groupNameIsPlural(known);
}

/**
 * Whether a group is one creature: `true` when it has one alive, or had one at most; `false` when it has or had
 * several; `undefined` when the context doesn't know its size.
 */
export function groupIsSingle(group: GroupInfo): boolean | undefined {
  if (group.count !== undefined && group.count > 0) return group.count === 1;
  if (group.size !== undefined && group.size > 0) return group.size === 1;
  return undefined;
}

/**
 * The noun for an item ID, with its singular, its plural, and whether it is a proper name. This is the one place
 * the text layer names items, so use it wherever the interface names an item in a sentence or a list.
 *
 * It tries, in order: the noun osrlib states for a built-in equipment ID (`torch`), the name in `ctx.items` (an
 * adventure item, a valuable, or a magic item's masked or identified name), `name` (a printed name you have,
 * such as an inventory entry's `template.name`), and a built-in magic item template. When nothing names the
 * item, the noun reads `something`, never the words of the ID, because an authored ID can say more than the
 * item's display name does.
 *
 * ```ts
 * const noun = resolveItemNoun('torch', ctx); // { one: 'torch', many: 'torches' }
 * itemPhrase(noun, 6); // '6 torches'
 * resolveItemNoun('moon_blade', ctx, { name: 'Moon blade' }).one; // 'moon blade'
 * itemName('moon_blade', emptyContext()); // 'something'
 * ```
 */
export function resolveItemNoun(id: string, ctx: TextContext, options: { name?: string } = {}): ItemNoun {
  const kind = idKind(id);
  const stated = kind === 'other' ? equipmentNoun(id) : undefined;
  if (stated) return stated;
  const fromContext = ctx.items[id];
  if (fromContext) {
    // A named valuable reads by bxapi's phrase, as written. `one` is the phrase without its article.
    const phrase = kind === 'valuable' ? ctx.valuablePhrases?.[id] : undefined;
    if (phrase !== undefined) {
      const one = stripArticle(phrase);
      return { one, many: pluralize(one), phrase };
    }
    const noun = nounForId(id, fromContext);
    // bxapi's plural, when the context has it, replaces the one the text layer would form.
    const plural = ctx.itemsPlural?.[id];
    return plural === undefined ? noun : { ...noun, many: plural };
  }
  if (options.name) return nounForId(id, options.name);
  if (kind === 'magic-item') return { one: 'magic item', many: 'magic items' };
  if (kind === 'valuable') return { one: 'gem or jewel', many: 'gems or jewels' };
  const magic = magicItemTemplateNoun(id);
  if (magic) return magic;
  // Nothing names the item. An authored ID can say more than the item's display name does, so the text never
  // reads the ID's words.
  return UNNAMED_ITEM;
}

/**
 * Name of an item as a noun phrase without an article, for example `torch`, `potion`, or `jade idol`. Pass
 * `count` to get the plural form for a count above one.
 */
export function itemNoun(id: string, ctx: TextContext, count = 1): string {
  const noun = resolveItemNoun(id, ctx);
  return count === 1 ? noun.one : noun.many;
}

/** Name of an item with an article: `a torch`, `an iron spike`, `thieves' tools`, `the Hand of Saint Corvane`. */
export function itemName(id: string, ctx: TextContext): string {
  return itemPhrase(resolveItemNoun(id, ctx));
}

/** Describe a stack of identical item IDs: `3 torches`, `a sword`. */
export function itemCount(id: string, quantity: number, ctx: TextContext): string {
  return itemPhrase(resolveItemNoun(id, ctx), quantity);
}

/** Options for [`itemList`][itemList]. */
export interface ItemListOptions {
  /**
   * Count each ID as one purchase lot rather than one unit, as the `item_ids` of a purchase do, so two `torch`
   * IDs read as `12 torches`.
   */
  lots?: boolean;
}

/**
 * Describe a list of item IDs, one per unit, grouping repeats: `2 torches, a sword, and a rope`. The IDs that
 * nothing names collapse into one entry at the end: `something`, or `something else` beside named items.
 */
export function itemList(ids: readonly string[], ctx: TextContext, options: ItemListOptions = {}): string[] {
  // Items count together by what they read as, so four unnamed valuables read `4 gems or jewels`.
  const order: string[] = [];
  const groups = new Map<string, { noun: ItemNoun; count: number }>();
  let unnamed = false;
  for (const id of ids) {
    const noun = resolveItemNoun(id, ctx);
    if (noun.unnamed === true) {
      unnamed = true;
      continue;
    }
    const key = JSON.stringify([noun.one, noun.many, noun.proper === true, noun.phrase ?? null]);
    const units = options.lots ? (equipmentLotSize(id) ?? 1) : 1;
    const known = groups.get(key);
    if (known === undefined) {
      order.push(key);
      groups.set(key, { noun, count: units });
    } else {
      known.count += units;
    }
  }
  const phrases = order.map((key) => {
    const group = groups.get(key);
    return group === undefined ? '' : itemPhrase(group.noun, group.count);
  });
  if (unnamed) phrases.push(phrases.length > 0 ? 'something else' : 'something');
  return phrases;
}

/**
 * Describe a list of item IDs, each with `the`, grouping repeats: `the shield`, `the 2 spears`. A name that is
 * already definite or proper, such as `the Hand of Saint Corvane`, reads as written. Join the phrases with
 * `joinList`: `the spear and the two-handed sword`.
 */
export function definiteItemList(ids: readonly string[], ctx: TextContext): string[] {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const id of ids) {
    if (!counts.has(id)) order.push(id);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return order.map((id) => {
    const noun = resolveItemNoun(id, ctx);
    const count = counts.get(id) ?? 1;
    if (noun.unnamed === true) return noun.one;
    if (count !== 1) return `the ${count} ${noun.many}`;
    if (noun.phrase !== undefined || noun.proper === true || noun.definite === true) return itemPhrase(noun);
    // A name with no article that keeps its capitals, such as `Morla's jewel box`, is a proper name already.
    if (noun.noArticle === true && noun.one !== noun.one.toLowerCase()) return noun.one;
    return `the ${noun.one}`;
  });
}

/** Name of a spell, as the rules write it, which is a proper name: `Magic Missile`. */
export function spellName(id: string | null | undefined, ctx: TextContext): string {
  if (!id) return 'a spell';
  return ctx.spells[id] ?? spellCatalogName(id) ?? prettifyId(id);
}

/**
 * Name of a spell in the form it was cast or memorized: its name, or for the reversed form, the reverse's own
 * name when the context knows it (`Darkness`), and otherwise `the reversed form of Light`.
 */
export function spellFormName(
  id: string | null | undefined,
  reversed: boolean | null | undefined,
  ctx: TextContext,
): string {
  if (reversed !== true) return spellName(id, ctx);
  const reverse = id ? ctx.reversedSpells?.[id] : undefined;
  return reverse ?? `the reversed form of ${spellName(id, ctx)}`;
}

/** Name of an area, when the context knows it, and otherwise a phrase built from the ID. */
export function areaName(
  id: string | null | undefined,
  ctx: TextContext,
  dungeonId?: string | null,
  level?: number | null,
): string {
  if (!id) return 'a new area';
  if (dungeonId && level !== undefined && level !== null) {
    const specific = ctx.areas[`${dungeonId}:${level}:${id}`];
    if (specific) return specific;
  }
  return ctx.areas[id] ?? capitalizeFirst(prettifyId(id));
}

/**
 * The name of an area when the context names it, and `undefined` otherwise. A player's context names only the areas
 * the party has entered, so this never turns the authored ID of an unentered area into words, as {@link areaName}
 * does.
 */
export function knownAreaName(
  id: string | null | undefined,
  ctx: TextContext,
  dungeonId?: string | null,
  level?: number | null,
): string | undefined {
  if (!id) return undefined;
  if (dungeonId && level !== undefined && level !== null) {
    const specific = ctx.areas[`${dungeonId}:${level}:${id}`];
    if (specific) return specific;
  }
  return ctx.areas[id];
}

/** Name of a dungeon: its name when known, and otherwise the words of its ID, in lower case. */
export function dungeonName(id: string | null | undefined, ctx: TextContext): string {
  if (!id) return 'the dungeon';
  return ctx.dungeons[id] ?? lowerFirst(prettifyId(id));
}

/**
 * Name any entity that bxapi identifies by ID: a party member, a monster, a group, an NPC, an effect, an item
 * instance, a cache, or the temple cleric. IDs that are none of these read as the words of the ID.
 */
export function entityName(id: string | null | undefined, ctx: TextContext): string {
  if (!id) return 'something';
  switch (idKind(id)) {
    case 'character':
      return memberName(id, ctx);
    case 'monster':
      return monsterName(id, ctx);
    case 'group':
      return groupName(id, ctx);
    case 'npc':
      return npcName(id, ctx);
    case 'effect':
      return 'an effect';
    case 'magic-item':
    case 'valuable':
      return itemName(id, ctx);
    case 'cache':
      return 'a treasure';
    case 'temple':
      return 'the temple cleric';
    case 'side':
      return id === 'party' ? 'the party' : encounterAudience(ctx).text;
    default:
      if (ctx.members[id]) return memberName(id, ctx);
      if (isUnnamedReference(id)) return UNNAMED_TARGET;
      return referenceName(id) ?? lowerFirst(prettifyId(id));
  }
}
