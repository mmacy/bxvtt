/**
 * Describe bxapi events as lines of a game log.
 *
 * `describeEvent` turns one event into an `EventLine`: a terse sentence in the voice of a referee, plus the
 * category, tone, icon, and the IDs involved. Dice and target numbers go in a separate `detail` string so the
 * interface can show them on demand. `describeEvents` describes a whole command outcome, learns names from the
 * events first, and joins an attack with the damage it dealt.
 */

import type { PendingVictory } from '../protocol/feed';
import { victoryRequirement } from './expedition';
import {
  itemNounByName,
  magicItemCategory,
  magicItemTemplateName,
  monsterTemplateLabels,
  spellModeCatalogNames,
} from './catalog';
import {
  areaName,
  countedLabel,
  creatureByLabel,
  dungeonName,
  audienceClause,
  groupsAudience,
  encounterAudience,
  type Audience,
  entityName,
  extendContextWithEntryNames,
  extendContextWithEvents,
  flagName,
  flagValueText,
  groupIsSingle,
  groupName,
  groupNameIsPlural,
  groupsInPlay,
  isDefiniteLabel,
  isProperLabel,
  isUnnamedReference,
  idKind,
  initiativeOrder,
  initiativeRollers,
  initiativeWin,
  rolledWithoutOrder,
  isPluralGroup,
  definiteItemList,
  itemList,
  itemName,
  knownAreaName,
  memberName,
  monsterName,
  pluralNoun,
  namedTargets,
  spellFormName,
  spellName,
  type LearnableEvent,
  type GroupInfo,
  type ModeChangeLike,
  type TextContext,
} from './context';
import {
  capitalizeFirst,
  coinParts,
  coinsPhrase,
  count,
  formatDice,
  formatDiceTotal,
  formatFeet,
  formatClockReading,
  formatElapsed,
  formatElapsedIn,
  formatGameClock,
  formatCopper,
  formatGold,
  formatInteger,
  formatRealTime,
  joinList,
  levelIsDungeon,
  levelLabel,
  possessive,
  nameInSentence,
  placeInSentence,
  areaPlace,
  areaNameInSentence,
  roomName,
  lowerFirst,
  pluralize,
  prettifyId,
  SECONDS_PER_ROUND,
  signed,
  toRounds,
  withArticle,
  type Coins,
  type TimeUnitName,
  ordinal,
} from './format';
import { advanceGroupCounts, entryGroupCounts, withGroupCounts, type GroupCounts } from './group-counts';
import { byId } from './creatures';
import { removeDashes, humanizeMessage } from './humanize';
import { namedLevelInDungeon, recordedLevelName } from './places';
import {
  abilityLabel,
  battleMoveLabel,
  battleMoveVerb,
  classLabel,
  conditionGained,
  conditionLabel,
  conditionRemoved,
  encounterOutcomeSentence,
  healingServiceLabel,
  saveVersus,
  searchKindNoun,
  terrainPhrase,
  stanceClause,
  stanceSentence,
  restKindLabel,
  timeUnitNoun,
} from './labels';
import type { Parts } from './parts';
import {
  describePeople,
  giverIsRemoved,
  saidElsewhere,
  wageGroups,
  wageLine,
  type WageEvent,
} from './people';
import { describeRejection } from './rejections';
import { refereeAreaInSentence, triggerTitle } from './story';
import { confusedTurns, type ConfusedTurn } from './confusion';
import type { EventLine, EventTone, GameEvent, LooseEvent } from './types';

const KNOWN_EVENT_TYPES = new Set([
  'applicants_found',
  'class_chosen',
  'command_held',
  'control_changed',
  'declaration_dropped',
  'hiring_reaction_rolled',
  'ill_will_changed',
  'loyalty_changed',
  'loyalty_checked',
  'member_kind_changed',
  'offer_answered',
  'reputation_changed',
  'retainer_hired',
  'retainer_paid',
  'retainer_set',
  'retainers_settled',
  'treasure_share_due',
  'wage_paid',
  'adventure_completed',
  'adventure_xp_award',
  'attack_rolled',
  'battle_ended',
  'battle_round',
  'battle_started',
  'leveled_up',
  'carrying_treasure_set',
  'coins_exchanged',
  'condition_gained',
  'condition_removed',
  'curse_revealed',
  'damage_absorbed',
  'damage_dealt',
  'death',
  'declaration_fizzled',
  'detection_rolled',
  'dice_rolled',
  'door',
  'effect_attached',
  'effect_expired',
  'effect_released',
  'effect_ticked',
  'encounter_ended',
  'encounter_group_joined',
  'encounter_started',
  'equipment_destroyed',
  'evasion',
  'exhaustion',
  'fallen_struck',
  'fatigue',
  'flag_set',
  'game_over',
  'group_moved',
  'healing_applied',
  'healing_purchased',
  'hide_attempted',
  'hit_points_reported',
  'hoard_generated',
  'initiative_rolled',
  'item_acquired',
  'item_consumed',
  'item_identified',
  'item_readied',
  'item_used',
  'items_dropped',
  'items_given',
  'items_left_behind',
  'items_removed',
  'items_taken',
  'journal_entry_added',
  'level_drained',
  'light',
  'listened',
  'location_entered',
  'loot_dropped',
  'magic_dispelled',
  'member_added',
  'member_moved',
  'member_removed',
  'member_withdrew',
  'monster_defeated',
  'monster_escaped',
  'monster_fled',
  'monster_revived',
  'monsters_left_behind',
  'monsters_spawned',
  'morale_checked',
  'note_recorded',
  'npc_party_spawned',
  'objective_completed',
  'objective_revealed',
  'party_columns_set',
  'party_line_moved',
  'party_moved',
  'party_ranks_changed',
  'party_reordered',
  'provisions',
  'pursuit',
  'quest_activated',
  'quest_completed',
  'quest_failed',
  'reaction_rolled',
  'rested',
  'saving_throw_rolled',
  'search_completed',
  'spell_book_updated',
  'spell_cast',
  'spell_declared',
  'spell_disrupted',
  'spell_forgotten',
  'spells_memorized',
  'stance_changed',
  'surprise_rolled',
  'targets_selected',
  'time_advanced',
  'trap',
  'trap_state_set',
  'treasure_sold',
  'trigger_fired',
  'undead_turned',
  'wandering_check',
  'xp_awarded',
  // osrlib 2.18.0
  'area_resolved',
  'hidden_state_set',
  'hit_effect_due',
  'mirror_image_destroyed',
  'parley_unanswered',
  // osrlib 2.19.0 to 2.21.0
  'dawn_dusk',
  'group_morale_set',
  'joint_spell',
  'monster_disintegrated',
  'monster_revealed',
  'sleeper_woken',
  // osrlib 2.24.0
  'battlefield_set',
  'combatant_blocked',
  'combatant_faced',
  'combatant_left',
  'combatant_moved',
  'combatant_placed',
  'tactical_initiative_rolled',
  'tactical_round',
  'tactical_turn',
  // osrlib 2.29.0
  'feature_used',
  'parley_answered',
  'time_elapsed',
  // osrlib 2.37.0
  'encounter_round_passed',
  'hazard_applied',
  'lasting_modifier',
  'recruit_rolled',
  'rest_ended',
  // osrlib 3.0.0 to 4.0.0
  'adventure_left',
  'adventure_resumed',
  'bearings_found',
  'course_rolled',
  'encounter_check',
  'evasion_rolled',
  'flight',
  'flight_rolled',
  'foraging',
  'group_approached',
  'hex_entered',
  'hex_reached',
  'march_ended',
  'rest_owed',
]);

/**
 * Event types that the engine emits (osrlib 2.16.0, bxapi 0.8.0) and that the feed and the battle playback's text
 * deliberately leave out: the party's ranks changed after a battle starts or a member dies, and the party's line
 * moved. A line for either would print after every battle start and every round the line gives ground, and the
 * board shows what they state. `describeEvents` skips them, so they never read as a line made from bxapi's message.
 * An event type that is neither known nor listed here keeps that fallback. The coverage test requires every engine
 * event type to be either worded or listed here, so a silent type is a decision, not an oversight.
 */
export const SILENT_EVENT_TYPES: ReadonlySet<string> = new Set([
  'party_ranks_changed',
  'party_line_moved',
  // A tactical battle's board shows where each combatant stands, which way it faces, how it moved, and whose turn it is.
  // A turn that the session plays for a confused member still has a line, which `describeEvents` adds from
  // `DescribeEventsOptions.confusedTurns`. A battlefield that a fight moves to has one too.
  'battlefield_set',
  'combatant_placed',
  'combatant_moved',
  'combatant_faced',
  'tactical_turn',
]);

/**
 * Event codes of a type that also has worded codes, which the feed and the battle playback leave out for the same
 * reason: the board shows a round ending, and the next round's start marks the change. `describeEvents` skips these
 * codes, and a direct `describeEvent` reads them as the code's words.
 */
export const SILENT_EVENT_CODES: ReadonlySet<string> = new Set(['tactical.round.ended']);

/** Whether the feed leaves an event out: its type or its code is silent. */
export function isSilentEvent(event: { event_type: string; code: string }): boolean {
  return SILENT_EVENT_TYPES.has(event.event_type) || SILENT_EVENT_CODES.has(event.code);
}

/** True when `describeEvent` has wording for this event type. */
export function isKnownEventType(eventType: string): boolean {
  return KNOWN_EVENT_TYPES.has(eventType);
}

/** The game clock at a round, as the top bar reads it: the time of day when the context knows the start hour. */
function clockText(rounds: number, ctx: TextContext): string {
  return formatClockReading(rounds, { startHour: ctx.startHour ?? null });
}

/**
 * The game clock at a round in the middle of a sentence: `at Day 2, 10:40` when the context knows the start hour,
 * and otherwise the elapsed time, such as `8 hours in` or `at the start`.
 */
function atClockText(rounds: number, ctx: TextContext): string {
  const startHour = ctx.startHour ?? null;
  return startHour === null ? formatElapsedIn(rounds) : `at ${formatGameClock(rounds, { startHour })}`;
}

/** The detail of a clock moved forward: the reading and the round it reached. */
function clockNowText(rounds: number, ctx: TextContext): string {
  const round = formatInteger(rounds);
  const startHour = ctx.startHour ?? null;
  if (startHour !== null)
    return `The clock now reads ${formatGameClock(rounds, { startHour })}, round ${round}.`;
  const elapsed = formatElapsed(rounds);
  return `${elapsed ?? 'Under a minute'} since the start, round ${round}.`;
}

function isParty(id: string | null | undefined, ctx: TextContext): boolean {
  if (!id) return false;
  return Boolean(ctx.members[id]) || idKind(id) === 'character';
}

const ACTOR_KINDS = new Set(['character', 'monster', 'group', 'npc']);

function actorIdsFrom(ids: ReadonlyArray<string | null | undefined> | undefined): string[] {
  const result: string[] = [];
  for (const id of ids ?? []) {
    if (id && ACTOR_KINDS.has(idKind(id)) && !result.includes(id)) result.push(id);
  }
  return result;
}

/** A list of what the ids name, with a count for repeats. An id that no words name is left out of the list. */
function nameList(ids: readonly string[], ctx: TextContext): string {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const id of namedTargets(ids)) {
    const name = entityName(id, ctx);
    if (!counts.has(name)) order.push(name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const parts = order.map((name) => {
    const n = counts.get(name) ?? 1;
    if (n === 1) return name;
    const noun = name.replace(/^(?:a|an|the)\s+/i, '');
    return `${n} ${pluralize(noun)}`;
  });
  return joinList(parts);
}

function coinsText(gp: number): string {
  return `${formatGold(gp)} in coin`;
}

/**
 * The exact coins an event moved, as list items such as `39 copper pieces`, from the `coins` that osrlib 2.7
 * added. An older event has no `coins`, or has coins of no denomination when bxapi loads it from an older log, so
 * this gives `undefined` for coins of no denomination, and the event's text falls back to `coins_gp_value`.
 */
function exactCoins(coins: Coins | null | undefined): string[] | undefined {
  if (coins === null || coins === undefined || typeof coins !== 'object') return undefined;
  const parts = coinParts(coins);
  return parts.length === 0 ? undefined : parts;
}

/** An amount of game time with its real length, in a sentence: `3 turns, or 30 minutes`. */
function durationPhrase(amount: number, unit: TimeUnitName): string {
  const text = count(amount, timeUnitNoun(unit));
  return unit === 'day' ? text : `${text}, or ${formatRealTime(toRounds(amount, unit) * SECONDS_PER_ROUND)}`;
}

/** How experienced an NPC party is, by bxapi's `party_kind`. */
const NPC_PARTY_LEVELS: Record<string, string> = { basic: 'low-level', expert: 'higher-level' };

/**
 * Who paid for something the party bought, as a sentence after the purchase's own, when anyone but the buyer paid:
 * " Wren pays 5 gp and Odo pays 10 gp." It is part of the line and not its detail, so a friend whose character paid reads
 * it without opening anything. An event from before osrlib 2.37.0 has no payers for equipment, which the buyer paid for
 * alone.
 */
function paymentText(
  event: {
    character_id: string;
    payers?: readonly string[];
    payments_gp?: readonly number[];
    payments_cp?: readonly number[];
  },
  ctx: TextContext,
): string {
  const { payers = [] } = event;
  if (payers.every((payer) => payer === event.character_id)) return '';
  const shares = payers.map((payer, index) => {
    const cp = event.payments_cp?.[index];
    const gp = event.payments_gp?.[index];
    const amount = cp !== undefined ? formatCopper(cp) : gp !== undefined ? formatGold(gp) : null;
    const name = memberName(payer, ctx);
    return amount === null ? `${name} pays` : `${name} pays ${amount}`;
  });
  return ` ${joinList(shares)}.`;
}

/**
 * Whether a removal of items or coins is the price of a use. The event has no cause, and osrlib states the order: what
 * each member pays comes before the `feature_used` of the act they paid for. What a trap, a trigger, or a referee takes
 * comes after that event, or in an entry without one.
 */
function paysForUse(event: GameEvent | LooseEvent, entry: ReadonlyArray<GameEvent | LooseEvent>): boolean {
  const at = entry.indexOf(event);
  return at !== -1 && entry.slice(at + 1).some((later) => later.event_type === 'feature_used');
}

/**
 * The items and coins an event moved: `a rope, 3 gold pieces, and 4 silver pieces`. The coins come from the
 * event's exact `coins` when it has them, and otherwise from `coins_gp_value`, the worth in whole gold pieces.
 */
export function goodsText(
  itemIds: readonly string[],
  coins: Coins | null | undefined,
  gp: number,
  ctx: TextContext,
  options: { lots?: boolean; worth?: boolean; lit?: readonly string[] | null } = {},
): string {
  // A torch or a lantern that moves burning reads as one (osrlib 2.19.0): `a burning torch`, `a lit lantern`.
  const rest = [...itemIds];
  const burning: string[] = [];
  for (const id of options.lit ?? []) {
    const at = rest.indexOf(id);
    if (at < 0) continue;
    rest.splice(at, 1);
    burning.push(id);
  }
  const lit = (id: string, one: string, many: string) => {
    const n = burning.filter((b) => b === id).length;
    return n === 0 ? [] : [n === 1 ? one : `${n} ${many}`];
  };
  const parts = [
    ...lit('torch', 'a burning torch', 'burning torches'),
    ...lit('lantern', 'a lit lantern', 'lit lanterns'),
    ...itemList([...burning.filter((id) => id !== 'torch' && id !== 'lantern'), ...rest], ctx, options),
  ];
  const exact = exactCoins(coins);
  if (exact !== undefined) parts.push(...exact);
  else if (gp > 0) parts.push(options.worth === true ? `coins worth ${formatGold(gp)}` : coinsText(gp));
  // osrlib writes these events only when goods moved. An event from before osrlib 2.7 counts coins in whole gold
  // pieces, so goods with no items and no gold are a few coins worth less than 1 gp, such as a share of 48 cp.
  return parts.length === 0 ? 'a few coins' : joinList(parts);
}

/**
 * The IDs of the items that an `item_acquired` event reports, one for each unit. Since osrlib 4.0, a purchase lists each
 * unit, and before that it listed each lot, so one `torch` was six torches. The feed keeps events of both kinds, and
 * `item_quantities` counts units in both. A purchase from before osrlib 2.19 has no quantities, so its IDs are lots.
 *
 * @param event - The event.
 * @returns The IDs, and whether each one is a lot.
 */
export function acquiredUnits(event: {
  item_ids: readonly string[];
  item_quantities?: Readonly<Record<string, number>>;
  origin?: string | null;
}): { ids: readonly string[]; lots: boolean } {
  const { item_ids: ids, item_quantities: quantities = {} } = event;
  if (Object.keys(quantities).length === 0) return { ids, lots: event.origin === 'purchase' };
  const units = [...new Set(ids)].flatMap((id) => Array.from({ length: quantities[id] ?? 1 }, () => id));
  return { ids: units, lots: false };
}

/**
 * The label of the mode a spell was cast in, such as `Blind a creature` for the reverse of light. Since osrlib
 * 2.12, the event states it in `mode_display_name`. A form that the built-in catalog lists with a single mode has
 * nothing to tell apart, so it has no label. An event stored before 2.12 reads the label from the built-in catalog,
 * so a spell the catalog doesn't have, such as one an adventure bundles, has none, because the text never reads
 * the words of a mode's key.
 */
function spellModeName(
  spellId: string,
  reversed: boolean,
  mode: string,
  displayName: string | null | undefined,
): string | undefined {
  const modes = spellModeCatalogNames(spellId, reversed);
  if (modes !== undefined && Object.keys(modes).length < 2) return undefined;
  return nonEmpty(displayName) ?? modes?.[mode];
}

/**
 * Phrase for how a weapon is named in an attack: ` with a sword`, ` with its claw`, or nothing. A creature whose label
 * is a proper name, such as Mag Corrie, is a person, so the line names no attack rather than call it "its". A label
 * that starts with "the", such as the warden, names one particular creature the same way, so an attack named in lower
 * case is left out too.
 */
function attackWeapon(attackName: string, attackerId: string, ctx: TextContext): string {
  const name = attackName.trim();
  if (name === '' || name.toLowerCase() === 'weapon') return '';
  const attacker = ctx.monsters[attackerId];
  if (attacker !== undefined && isProperLabel(attacker.label)) return '';
  if (/^[A-Z]/.test(name)) {
    const noun = itemNounByName(name);
    return ` with ${noun.noArticle ? noun.one : withArticle(noun.one)}`;
  }
  if (attacker !== undefined && isDefiniteLabel(attacker.label)) return '';
  if (name === 'unarmed') return ' with bare hands';
  if (name === 'improvised') return ' with an improvised weapon';
  // A party member and an NPC adventurer are people too, so an attack named in lower case takes no "its".
  if (attacker?.name !== undefined || idKind(attackerId) === 'npc' || isParty(attackerId, ctx)) return '';
  return ` with its ${name}`;
}

function rollDetail(event: {
  code: string;
  roll?: number | null;
  modifier?: number | null;
  total?: number | null;
  required?: number | null;
  defender_ac?: number | null;
  natural?: number | null;
}): string | undefined {
  if (event.code === 'combat.attack.auto_hit' || event.roll === null) return 'No roll needed.';
  // A player's copy of a monster's attack has no roll: the server keeps only its outcome.
  if (event.roll === undefined) return undefined;
  // A `null` modifier is on the sheet of a companion the referee controls, which the players don't see.
  const parts = [
    event.modifier === null
      ? `Rolled ${event.roll}`
      : `Rolled ${event.roll} ${signed(event.modifier ?? 0)} = ${event.total ?? event.roll + (event.modifier ?? 0)}`,
  ];
  if (event.required !== null && event.required !== undefined) parts.push(`needed ${event.required}`);
  let text = parts.join(', ');
  if (event.defender_ac !== null && event.defender_ac !== undefined)
    text += ` against armour class ${event.defender_ac}`;
  if (event.natural === 20) text += ', a natural 20';
  else if (event.natural === 1) text += ', a natural 1';
  return `${text}.`;
}

const DOOR_WORDS: Record<string, string> = { north: 'north', east: 'east', south: 'south', west: 'west' };

function doorSide(direction: string): string {
  return DOOR_WORDS[direction] ?? prettifyId(direction);
}

/** What the party loses when a member leaves with a light: the light's own source, or the spell's. */
const LEFT_PARTY_NOUNS: Record<string, string> = {
  torch: 'torch',
  lantern: 'lantern',
  sword: 'sword',
  continual_light: 'continual light',
  light: 'spell',
};

function sourceNoun(source: string): string {
  switch (source) {
    case 'torch':
      return 'torch';
    case 'lantern':
      return 'lantern';
    case 'oil':
      return 'pool of burning oil';
    case 'sword':
      return "sword's glow";
    case 'light':
      return 'magical light';
    case 'continual_light':
      return 'continual light';
    case 'daylight':
      return 'daylight';
    default:
      return prettifyId(source);
  }
}

/**
 * One find of a search, from `finds`: what was found, and for a trap the area it is in and the door it is behind. The
 * area is named when the view does, by the `area_handle` that the view's entered area carries.
 */
type SearchEvent = Extract<GameEvent, { event_type: 'search_completed' }>;
type TrapEvent = Extract<GameEvent, { event_type: 'trap' }>;

/**
 * Whether a search names the room trap a `trap` event found: a find with the trap's `area:` handle, or, in a copy
 * stored before osrlib 2.16.0, a `found` entry with the area ID that ends the trap's reference, with or without the
 * door's direction after it.
 */
function searchNamesTrap(search: SearchEvent, trap: TrapEvent): boolean {
  if (search.code === 'exploration.search.nothing') return false;
  const handle = trap.area_handle;
  if (handle && (search.finds ?? []).some((find) => find.kind === 'room_trap' && find.area_handle === handle))
    return true;
  const place = trap.trap_ref?.split(':')[2];
  // A trap found through a door has the door's direction after the area ID, as `room_trap:<area id>:<direction>`.
  return (
    place !== undefined &&
    (search.found ?? []).some(
      (entry) => entry === `room_trap:${place}` || entry.startsWith(`room_trap:${place}:`),
    )
  );
}

function findText(
  find: {
    kind: string;
    direction?: string | null;
    area_handle?: string | null;
    transition_kind?: string | null;
  },
  ctx: TextContext,
): string {
  switch (find.kind) {
    case 'secret_door':
      return `a secret door to the ${doorSide(find.direction ?? '')}`;
    case 'room_trap': {
      // Since osrlib 2.18.0 the direction is a side of the searched cell, which can be an opening with no door.
      const name = find.area_handle ? knownAreaName(find.area_handle, ctx) : undefined;
      const area = name === undefined ? undefined : areaPlace(name);
      return `a trap${area ? ` in ${area}` : ''}${find.direction ? ` beyond the ${doorSide(find.direction)} side` : ''}`;
    }
    case 'construction':
      return 'a construction trick';
    case 'treasure_cache':
      return 'hidden treasure';
    case 'transition':
      return hiddenWay(find.transition_kind, find.direction);
    default:
      return prettifyId(find.kind);
  }
}

/** A hidden way that a search found (osrlib 2.18.0), by its kind, and for a passage the side it is on. */
function hiddenWay(kind: string | null | undefined, side: string | null | undefined): string {
  switch (kind) {
    case 'stairs_up':
      return 'hidden stairs up';
    case 'stairs_down':
      return 'hidden stairs down';
    case 'trapdoor':
      return 'a hidden trapdoor';
    case 'chute':
      return 'a hidden chute';
    case 'passage':
      return side ? `a hidden passage to the ${doorSide(side)}` : 'a hidden passage';
    default:
      return 'a hidden way';
  }
}

function foundReference(reference: string, ctx: TextContext): string {
  const [kind, first, second] = reference.split(':');
  switch (kind) {
    case 'secret_door':
      return `a secret door to the ${doorSide(first ?? '')}`;
    case 'room_trap': {
      // The name only when the view names the area. A player's context names the areas the party has entered.
      const area = first ? knownAreaName(first, ctx) : undefined;
      const place = first ? (area === undefined ? undefined : areaPlace(area)) : 'the room';
      return `a trap${place ? ` in ${place}` : ''}${second ? ` beyond the ${doorSide(second)} side` : ''}`;
    }
    case 'construction':
      return 'a construction trick';
    case 'treasure_cache':
      return 'hidden treasure';
    case 'transition':
      return hiddenWay(first, second);
    default:
      return prettifyId(reference);
  }
}

/**
 * Which trap sprang, for the detail line. Since osrlib 2.12, `feature_id` is the handle of the treasure cache whose
 * trap it is, and `null` for a room trap. A room trap reads by the name of its area, and only when the view names
 * the area, because a player's view names only the areas the party has entered. The detail never reads the words of
 * an authored ID. A treasure trap has no detail yet: the context has no name for a cache's handle, so its line waits
 * for one. A player's copy of the event has no `trap_ref`.
 */
function sprungTrapDetail(
  event: { trap_ref?: string; feature_id?: string | null; area_handle?: string | null },
  ctx: TextContext,
): Pick<Parts, 'detail' | 'refereeDetail'> {
  if (typeof event.feature_id === 'string') return {};
  // The handle comes first: a player's copy has only the handle, and the view names the area once the party has
  // entered it. An event from before osrlib 2.16.0 has only the reference, which names the area by its authored ID.
  const byHandle = event.area_handle ? knownAreaName(event.area_handle, ctx) : undefined;
  const [dungeonId, level, place] = event.trap_ref?.split(':') ?? [];
  const area = byHandle ?? knownAreaName(place, ctx, dungeonId, Number(level));
  return area ? { detail: `Trap: ${areaNameInSentence(area)}.` } : {};
}

/** The most parts that one clause of a flag line names before it counts the rest. */
const MOST_PARTS_NAMED = 3;

/** A list of the parts that use a flag: all of them for a few, and three then a count for many. */
function namedParts(parts: readonly string[]): string {
  if (parts.length <= MOST_PARTS_NAMED) return joinList(parts);
  return `${parts.slice(0, MOST_PARTS_NAMED).join(', ')}, and ${parts.length - MOST_PARTS_NAMED} more`;
}

/** A noun phrase without its article: `the goblin` and `a sword` read `goblin` and `sword`. */
function withoutArticle(phrase: string): string {
  return phrase.replace(/^(?:a|an|the)\s+/i, '');
}

/**
 * What the players saw a kind in a turning as, for a clause such as `Skeleton: turned`. The groups the turning reached
 * name it (osrlib 2.16.0 lists them in `group_ids`), by the label the player view shows for them, and when they show
 * different labels the kind's `family_id` names it, which is what the players saw too. An event from before that has
 * only the template, which names a built-in kind and never an adventure's own, because an adventure's template can
 * disguise the creature.
 */
function turnedKindLabel(
  entry: { template_id?: string; family_id?: string | null; group_ids?: readonly string[] },
  ctx: TextContext,
): string {
  const labels = new Set(
    (entry.group_ids ?? []).flatMap((id) => {
      const group = ctx.groups[id];
      return group ? [group.label] : [];
    }),
  );
  const [only] = labels;
  if (labels.size === 1 && only !== undefined) return only;
  const family = entry.family_id ? monsterTemplateLabels(entry.family_id)?.label : undefined;
  if (family !== undefined) return family;
  const template = entry.template_id ? monsterTemplateLabels(entry.template_id)?.label : undefined;
  return template ?? 'undead';
}

/** What an effect sits on, as a phrase that starts with `on `, or an empty string when no words name it. */
function effectTarget(targetRef: string, ctx: TextContext): string {
  if (targetRef.startsWith('cell:')) return ' on a cell';
  return isUnnamedReference(targetRef) ? '' : ` on ${entityName(targetRef, ctx)}`;
}

/** The thief skills, whose chances bxapi states as percentages rolled on d100. Every other chance is in 6. */
const PERCENTILE_KINDS = new Set(['open_locks', 'treasure_traps', 'hide_in_shadows', 'move_silently']);

function dieAgainst(kind: string, roll: number | null | undefined, chance: number): string {
  const percentile = PERCENTILE_KINDS.has(kind);
  if (roll === null || roll === undefined)
    return `No die rolled. The chance was ${percentile ? `${chance}%` : `${chance} in 6`}.`;
  return percentile
    ? `Rolled ${roll} on d100 against ${chance}%.`
    : `Rolled ${roll} on d6 against ${chance} in 6.`;
}

const DETECTION_ACTIONS: Record<string, { verb: string; pass: string; fail: string }> = {
  listening: { verb: 'listens at the door', pass: 'and the roll succeeds', fail: 'and the roll fails' },
  hide_in_shadows: {
    verb: 'tries to hide in shadows',
    pass: 'and the roll succeeds',
    fail: 'and the roll fails',
  },
  move_silently: {
    verb: 'tries to move silently',
    pass: 'and the roll succeeds',
    fail: 'and the roll fails',
  },
  secret_doors: {
    verb: 'searches for secret doors',
    pass: 'and the roll succeeds',
    fail: 'and the roll fails',
  },
  room_traps: { verb: 'searches for room traps', pass: 'and the roll succeeds', fail: 'and the roll fails' },
  construction: {
    verb: 'searches for construction tricks',
    pass: 'and the roll succeeds',
    fail: 'and the roll fails',
  },
  open_locks: { verb: 'tries to pick the lock', pass: 'and succeeds', fail: 'and fails' },
  treasure_traps: {
    verb: 'checks the treasure for traps',
    pass: 'and the roll succeeds',
    fail: 'and the roll fails',
  },
};

/** The outcomes of an encounter that can end with no battle, whose feed line is the outcome's sentence. */
const OUTCOMES_TOLD: ReadonlySet<string> = new Set(['parley', 'evaded', 'departed', 'turned']);

/**
 * Describe one event as a line of the game log. Unknown event types fall back to bxapi's wording. Pass every event the
 * reader sees of the same command in `entry`, because a retainer's line can take a fact from the events beside it, such
 * as why they desert.
 */
export function describeEvent(
  event: GameEvent | LooseEvent,
  ctx: TextContext,
  options: { message?: string; entry?: ReadonlyArray<GameEvent | LooseEvent> } = {},
): EventLine {
  const visibility: 'player' | 'referee' = event.visibility === 'referee' ? 'referee' : 'player';
  if (!KNOWN_EVENT_TYPES.has(event.event_type)) {
    // A player's copy of a type bxvtt doesn't know comes with an empty line, so it reads from its code.
    const fallback = options.message ? humanizeMessage(options.message, ctx) : fallbackEventText(event);
    return {
      text: removeDashes(fallback),
      category: 'system',
      tone: 'neutral',
      icon: 'info',
      actorIds: [],
      code: event.code,
      eventType: event.event_type,
      visibility,
    };
  }
  const known = describeKnown(event as GameEvent, withEventGroup(event, ctx), options.entry ?? [event]);
  // Only the game's own message says how a game ended whose ending states no cause.
  const parts =
    event.event_type === 'game_over' && event.cause == null && options.message
      ? { ...known, text: humanizeMessage(options.message, ctx) }
      : known;
  const line: EventLine = {
    text: removeDashes(capitalizeFirst(parts.text)),
    category: parts.category,
    tone: parts.tone,
    icon: parts.icon,
    actorIds: actorIdsFrom(parts.ids),
    code: event.code,
    eventType: event.event_type,
    visibility,
  };
  if (parts.detail) line.detail = removeDashes(parts.detail);
  if (parts.detailLines)
    line.detailLines = parts.detailLines.map(({ id, text }) => ({ id, text: removeDashes(text) }));
  if (parts.refereeDetail) line.refereeDetail = parts.refereeDetail;
  if (parts.importance !== undefined) line.importance = parts.importance;
  if (parts.amount !== undefined) line.amount = parts.amount;
  return line;
}

function unknownCode(event: { code: string }): Parts {
  return { text: fallbackEventText(event), category: 'system', tone: 'neutral', icon: 'info' };
}

/** The wording for an event code that has no template: the code's words as a sentence. */
export function fallbackEventText(event: { code: string }): string {
  return capitalizeFirst(`${event.code.split('.').map(prettifyId).join(' ')}.`);
}

function withNarrative(text: string, narrative: string | null | undefined): string {
  return narrative ? `${text} ${narrative}` : text;
}

/**
 * A line with an authored narrative attributed to its speaker (osrlib 2.18.0, mmacy/bxvtt#108), as the Chronicle
 * attributes a journal entry: `New quest: Silence the bell. From Sister Halda: The bell has rung for three nights.`
 * The narrative reads as the adventure wrote it, with no quotation marks added, and the speaker keeps the adventure's
 * capitalization. With no speaker, or no narrative to attribute, the line reads as `withNarrative` has it.
 */
function spoken(
  text: string,
  speaker: string | null | undefined,
  narrative: string | null | undefined,
): string {
  const who = speaker?.trim();
  if (!who || !narrative) return withNarrative(text, narrative);
  return `${text} From ${who}: ${narrative}`;
}

/** The same with the speaker on a line of their own, above the words. The screens that show it keep the line breaks. */
function spokenBelow(
  text: string,
  speaker: string | null | undefined,
  narrative: string | null | undefined,
): string {
  const who = speaker?.trim();
  return who && narrative ? `${text}\nFrom ${who}\n${narrative}` : withNarrative(text, narrative);
}

/**
 * A hidden cache or transition that a referee revealed or hid, for the referee's line: `the hidden treasure in the
 * crypt`, `the hidden stairs down at cell 4, 2`. The context's `hidden` names its kind and its area from the
 * adventure. A thing the context doesn't know reads by the event's kind alone.
 */
function hiddenThing(ref: string, kind: string, ctx: TextContext): string {
  const known = ctx.hidden?.[ref];
  const what =
    kind === 'treasure_cache'
      ? 'the hidden treasure'
      : `the hidden ${known && known.kind !== 'treasure_cache' ? prettifyId(known.kind).toLowerCase() : 'way'}`;
  if (known?.area) return `${what} in ${refereeAreaInSentence(known.area)}`;
  if (known?.cell) return `${what} at cell ${known.cell[0]}, ${known.cell[1]}`;
  return what;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The context with the group an event names as the event states it. Since osrlib 2.19.0 an event about a group
 * carries the group's label and how many of it are alive after the event (`label`, `label_plural`, and `count`, or
 * `group_label`, `group_label_plural`, and `group_count`), so its line reads as the view did at that moment and
 * counts nothing itself (mmacy/bxvtt#135). An older event keeps the context's labels.
 */
function withEventGroup(typed: GameEvent | LooseEvent, ctx: TextContext): TextContext {
  const event: Readonly<Record<string, unknown>> = typed;
  const groupId = text(event.group_id);
  if (groupId === null) return ctx;
  const own = text(event.label);
  const label = own ?? text(event.group_label);
  if (label === null) return ctx;
  const plural = own !== null ? text(event.label_plural) : text(event.group_label_plural);
  const counted = own !== null ? event.count : event.group_count;
  const known = ctx.groups[groupId];
  const group: GroupInfo = {
    label,
    labelPlural: plural ?? pluralize(label),
    ...(typeof counted === 'number'
      ? { count: counted }
      : known?.count !== undefined
        ? { count: known.count }
        : {}),
    ...(known?.size !== undefined ? { size: known.size } : {}),
  };
  if (typeof counted === 'number' && counted > (group.size ?? 0)) group.size = counted;
  return { ...ctx, groups: { ...ctx.groups, [groupId]: group } };
}

type InitiativeEvent = Extract<GameEvent, { event_type: 'initiative_rolled' | 'tactical_initiative_rolled' }>;

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];

/**
 * The one creature alive in a group, by its number, such as "Goblin 2", or `null` when the group has several or none,
 * or the context can't tell which one it is.
 */
function loneCreature(groupId: string, ctx: TextContext): string | null {
  const group = ctx.groups[groupId];
  if (group?.count !== 1) return null;
  const [creature, ...more] = Object.values(ctx.monsters).filter(
    (monster) => monster.groupId === groupId && monster.down !== true,
  );
  // In a group that has lost creatures, a creature that nothing says is up can be one of the dead.
  if (creature === undefined || more.length > 0 || (group.size !== 1 && creature.down !== false)) return null;
  return creature.name ?? creature.tableName ?? null;
}

/** What to call several of a group's creatures: `goblins`, or `monsters` for a group the context doesn't know. */
function groupKind(groupId: string, ctx: TextContext): string {
  const group = ctx.groups[groupId];
  return group === undefined ? 'monsters' : pluralNoun(group.label, group.labelPlural);
}

/**
 * Names each group of an initiative roll. Groups that would share a name go by their one living creature's number when
 * the context knows it for each of them, such as "Goblin 2". Otherwise each goes by its place among the encounter's groups
 * of its kind: "the first group of goblins". The encounter keeps its slain and fled groups, and a new one gets a higher ID,
 * so a group has the same number in every roll.
 */
function initiativeGroups(event: object, ctx: TextContext): Map<string, Audience> {
  const entries: unknown[] = 'entries' in event && Array.isArray(event.entries) ? event.entries : [];
  const order = initiativeOrder(event);
  const keys = entries.map((entry) =>
    typeof entry === 'object' && entry !== null && 'key' in entry ? entry.key : undefined,
  );
  const rolled = new Set([...keys, ...order].flatMap((key) => initiativeGroup(key, ctx) ?? []));
  const encounter = [...new Set([...(ctx.audienceGroups ?? Object.keys(ctx.groups)), ...rolled])].sort(byId);
  const numbered = (id: string) => {
    const kind = groupKind(id, ctx);
    const place = encounter.filter((other) => groupKind(other, ctx) === kind).indexOf(id);
    return `the ${ORDINALS[place] ?? ordinal(place + 1)} group of ${kind}`;
  };
  const alike = new Map<string, string[]>();
  for (const id of rolled) {
    const name = groupName(id, ctx);
    alike.set(name, [...(alike.get(name) ?? []), id]);
  }
  return new Map(
    [...alike].flatMap(([name, ids]) => {
      if (ids.length === 1)
        return ids.map((id): [string, Audience] => [id, { text: name, plural: groupIsPlural(id, ctx) }]);
      const creatures = ids.map((id) => loneCreature(id, ctx));
      const known = new Set(creatures).size === ids.length && !creatures.includes(null);
      return ids.map((id, index): [string, Audience] => [
        id,
        { text: (known ? creatures[index] : null) ?? numbered(id), plural: false },
      ]);
    }),
  );
}

/** The group of a combatant in an initiative roll. On a grid the event lists creatures, which count for their groups. */
function initiativeGroup(key: unknown, ctx: TextContext): string | null {
  if (typeof key !== 'string') return null;
  return idKind(key) === 'group' ? key : (ctx.monsters[key]?.groupId ?? null);
}

/**
 * The groups that rolled initiative for the monsters. With no roller the party can see, the name is "the monsters",
 * because a group in view may be one that didn't roll.
 *
 * @param event - The initiative event, whose other groups decide which names need a number.
 * @param rollers - The combatants that rolled for the monsters, by ID.
 * @param ctx - The text context.
 */
export function rollersAudience(event: object, rollers: readonly string[], ctx: TextContext): Audience {
  if (rollers.length === 0) return { text: 'the monsters', plural: true };
  const ids = [...new Set(rollers.flatMap((key) => initiativeGroup(key, ctx) ?? []))].filter(
    (id) => ctx.groups[id] !== undefined,
  );
  const named = initiativeGroups(event, ctx);
  const groups = ids.flatMap((id) => named.get(id) ?? []);
  const [only] = groups;
  if (only === undefined) return groupsAudience(ids, ctx);
  return groups.length === 1 ? only : { text: joinList(groups.map((group) => group.text)), plural: true };
}

/**
 * A sentence for each fixed place in the order, with the groups or, on a grid, the creatures that have it. It doesn't
 * say that they act, because surprised monsters lose their turns. For the place `last`, it says only that they
 * don't roll, because a member with a slow weapon comes after them.
 */
function fixedPlaces(event: InitiativeEvent, ctx: TextContext): string[] {
  const named = initiativeGroups(event, ctx);
  return (['first', 'last'] as const).flatMap((place) => {
    const keys = (event.fixed ?? []).flatMap((entry) => (entry.place === place ? [entry.key] : []));
    const [first] = keys;
    if (first === undefined) return [];
    const plural = keys.length > 1 || named.get(first)?.plural === true;
    const names = capitalizeFirst(joinList(keys.map((key) => named.get(key)?.text ?? entityName(key, ctx))));
    return place === 'first'
      ? `${names} ${plural ? 'come' : 'comes'} first in the order without rolling.`
      : `${names} ${plural ? "don't" : "doesn't"} roll for initiative.`;
  });
}

/**
 * The text of an initiative roll. It says who won, and never who acts first, because surprised monsters that win lose
 * their turns. When a side has nobody who rolled, there is nothing to win, and only the fixed places are left to say.
 * The text is empty when there are none of those either. A copy that doesn't say who won says only that the party rolled,
 * and an entry stored without its order says only that the combatants did.
 */
function initiativeText(event: InitiativeEvent, ctx: TextContext): string {
  const places = fixedPlaces(event, ctx);
  const order = initiativeOrder(event);
  if (event.event_type === 'tactical_initiative_rolled' && event.mode === 'individual' && order.length > 0)
    return [`Initiative order: ${joinList(order.map((id) => entityName(id, ctx)))}.`, ...places].join(' ');
  const win = initiativeWin(event, (id) => isParty(id, ctx));
  if (win?.side === 'party') return ['The party wins initiative.', ...places].join(' ');
  if (win?.side === 'monsters') {
    const { text, plural } = rollersAudience(event, win.monsters, ctx);
    return [`${capitalizeFirst(text)} ${plural ? 'win' : 'wins'} initiative.`, ...places].join(' ');
  }
  if (rolledWithoutOrder(event)) return ['The combatants roll for initiative.', ...places].join(' ');
  // A player's copy that was stored without the monsters' total doesn't say who won.
  const rollers = initiativeRollers(event);
  const rolled =
    rollers.some((id) => isParty(id, ctx)) &&
    (event.event_type === 'tactical_initiative_rolled'
      ? places.length === 0
      : rollers.some((id) => !isParty(id, ctx)));
  return [...(rolled ? ['The party rolls initiative.'] : []), ...places].join(' ');
}

/**
 * A combatant's place in the order that the roll gives, for a sort. One that the order leaves out comes after the others, so
 * an older entry with no order keeps its own.
 */
function initiativePlace(event: InitiativeEvent, key: string): number {
  const order = initiativeOrder(event);
  const place = order.indexOf(key);
  return place === -1 ? order.length : place;
}

function describeKnown(
  event: GameEvent,
  ctx: TextContext,
  entry: ReadonlyArray<GameEvent | LooseEvent>,
): Parts {
  switch (event.event_type) {
    // Combat ----------------------------------------------------------------------------------------------------
    case 'initiative_rolled':
    case 'tactical_initiative_rolled': {
      // A companion whose sheet the players don't see has no numbers, nor have the monsters in an older player's copy.
      const monsters = initiativeRollers(event).filter((id) => !isParty(id, ctx));
      const named = initiativeGroups(event, ctx);
      const individual = event.mode === 'individual';
      const rolls = event.entries
        .flatMap(({ rolls, modifier = 0, total, ...entry }) =>
          rolls === undefined || total === undefined ? [] : [{ ...entry, rolls, modifier, total }],
        )
        .sort((a, b) => (individual ? initiativePlace(event, a.key) - initiativePlace(event, b.key) : 0))
        .map((entry) => {
          const key =
            entry.key === 'party'
              ? 'Party'
              : entry.key === 'monsters'
                ? capitalizeFirst(rollersAudience(event, monsters, ctx).text)
                : capitalizeFirst(named.get(entry.key)?.text ?? entityName(entry.key, ctx));
          // Under side initiative, a tied side rolls again and its last roll counts. Under individual initiative the
          // first roll plus the modifier is the total, and any later rolls broke a tie with the combatants who had the
          // same total, which only `order` shows the result of (osrlib 2.17.0).
          const [first, ...later] = entry.rolls;
          if (individual) {
            const roll = `${first ?? entry.total}${entry.modifier !== 0 ? ` ${signed(entry.modifier)} = ${entry.total}` : ''}`;
            const rollOff = later.length > 0 ? `, then ${later.join(', then ')} in the roll-off` : '';
            return { id: entry.key, text: `${key} rolled ${roll}${rollOff}.` };
          }
          const modifier = entry.modifier !== 0 ? ` ${signed(entry.modifier)} = ${entry.total}` : '';
          return { id: entry.key, text: `${key} rolled ${entry.rolls.join(', then ')}${modifier}.` };
        });
      return {
        text: initiativeText(event, ctx),
        detail: rolls.length > 0 ? rolls.map(({ text }) => text).join(' ') : undefined,
        ...(individual && rolls.length > 0 ? { detailLines: rolls } : {}),
        // The referee's copy of a tactical roll lists the monsters the party couldn't see. A player's copy lists none.
        refereeDetail:
          'unseen' in event && event.unseen.length > 0
            ? `The party can't see ${joinList(
                event.unseen.map((id) => entityName(id, ctx)),
                'or',
              )}.`
            : undefined,
        category: 'battle',
        tone: 'neutral',
        icon: 'dice',
        ids: initiativeOrder(event),
      };
    }
    case 'attack_rolled': {
      const attacker = entityName(event.attacker_id, ctx);
      const defender = entityName(event.defender_id, ctx);
      const weapon = attackWeapon(event.attack_name, event.attacker_id, ctx);
      const byParty = isParty(event.attacker_id, ctx);
      const targetIsParty = isParty(event.defender_id, ctx);
      const detail = rollDetail(event);
      const ids = [event.attacker_id, event.defender_id];
      if (event.code === 'combat.attack.auto_hit') {
        const text = event.back_stab
          ? `${attacker} back-stabs the helpless ${defender.replace(/^(?:a|an|the)\s+/i, '')}${weapon}.`
          : `${attacker} strikes the helpless ${defender.replace(/^(?:a|an|the)\s+/i, '')}${weapon}.`;
        return { text, detail, category: 'battle', tone: byParty ? 'good' : 'bad', icon: 'sword', ids };
      }
      // osrlib 2.14 marks an attack on a defender that turned away, such as a monster group that broke and ran. The
      // blow comes "from behind", and needs no pronoun for the defender. An event stored before 2.14 has no field and
      // reads as before.
      const object = event.defender_retreating === true ? `${defender} from behind` : defender;
      // osrlib 2.18.0 marks a shot, a throw, and a monster's missile. An event stored before it reads as a blow.
      const range = event.missile === true ? ' at range' : '';
      if (event.code === 'combat.attack.hit') {
        const verb = event.back_stab ? 'back-stabs' : 'hits';
        return {
          text: `${attacker} ${verb} ${object}${weapon}${range}.`,
          detail,
          category: 'battle',
          tone: byParty ? 'good' : targetIsParty ? 'bad' : 'neutral',
          icon: 'sword',
          ids,
        };
      }
      const target = event.back_stab ? `a back-stab on ${object}` : object;
      return {
        text: `${attacker} misses ${target}${weapon}${range}.`,
        detail,
        category: 'battle',
        tone: 'neutral',
        icon: 'sword',
        ids,
      };
    }
    case 'damage_dealt': {
      const target = entityName(event.target_id, ctx);
      const by = event.attacker_id ? ` from ${entityName(event.attacker_id, ctx)}` : '';
      const rollSum = event.rolls.reduce((sum, die) => sum + die, 0);
      const rolled =
        event.rolls.length === 0
          ? undefined
          : rollSum === event.amount
            ? `Damage dice: ${event.rolls.join(' + ')}.`
            : `Damage dice: ${event.rolls.join(' + ')}, which becomes ${event.amount} after modifiers.`;
      const keys = event.keys.length > 0 ? `Damage type: ${event.keys.join(', ')}.` : undefined;
      const detail = [rolled, keys].filter(Boolean).join(' ') || undefined;
      return {
        text: `${target} takes ${event.amount} damage${by}.`,
        detail,
        category: 'damage',
        tone: isParty(event.target_id, ctx) ? 'bad' : 'good',
        icon: 'wound',
        ids: [event.attacker_id, event.target_id],
        amount: event.amount,
      };
    }
    case 'damage_absorbed': {
      const attacker = event.attacker_id
        ? `${possessive(entityName(event.attacker_id, ctx))} attack`
        : 'The attack';
      const keys =
        event.keys.length > 0
          ? `Absorbed: ${event.keys.join(', ')}.`
          : 'Ordinary attacks of that kind do nothing to this creature.';
      return {
        text: `${attacker} has no effect on ${entityName(event.target_id, ctx)}.`,
        detail: keys,
        category: 'damage',
        tone: isParty(event.target_id, ctx) ? 'good' : 'bad',
        icon: 'shield',
        ids: [event.attacker_id, event.target_id],
      };
    }
    case 'saving_throw_rolled': {
      const target = entityName(event.target_id, ctx);
      const versus = saveVersus(event.category);
      const party = isParty(event.target_id, ctx);
      // A player's copy of a monster's saving throw has no roll: the server keeps only its outcome.
      const detail =
        event.roll === null
          ? 'No roll needed.'
          : event.roll === undefined
            ? undefined
            : `Rolled ${event.roll}${event.modifier === null ? '' : ` ${signed(event.modifier ?? 0)}`}${event.required !== null && event.required !== undefined ? `, needed ${event.required} or more` : ''}.`;
      if (event.code === 'combat.save.auto') {
        return {
          text: `${target} automatically saves versus ${versus}.`,
          detail,
          category: 'battle',
          tone: party ? 'good' : 'neutral',
          icon: 'shield',
          ids: [event.target_id],
        };
      }
      const passed = event.code === 'combat.save.passed';
      return {
        text: `${target} ${passed ? 'passes' : 'fails'} a saving throw versus ${versus}.`,
        detail,
        category: 'battle',
        tone: party ? (passed ? 'good' : 'bad') : passed ? 'neutral' : 'good',
        icon: 'shield',
        ids: [event.target_id],
      };
    }
    case 'morale_checked': {
      const subject = event.subject === 'party' ? 'The party' : entityName(event.subject, ctx);
      const held =
        event.held ??
        (event.code === 'combat.morale.held' || (event.code === 'combat.morale.exempt' && event.score >= 12));
      const owner = possessive(subject, isPluralGroup(event.subject, ctx));
      const detail =
        event.roll === null || event.roll === undefined
          ? `Morale ${event.score}, so no roll.`
          : `Morale ${event.score}. Rolled ${event.roll} ${signed(event.modifier)} on 2d6.`;
      if (event.code === 'combat.morale.exempt') {
        return {
          text: held
            ? `Morale never applies to ${subject.toLowerCase().startsWith('the ') ? lowerFirst(subject) : subject}.`
            : `${subject} will not fight.`,
          detail,
          category: 'battle',
          tone: 'info',
          icon: 'flag',
          ids: [event.subject],
        };
      }
      return {
        text: `${capitalizeFirst(owner)} morale ${held ? 'holds' : 'breaks'}.`,
        detail,
        category: 'battle',
        tone: held ? 'neutral' : 'good',
        icon: 'flag',
        ids: [event.subject],
      };
    }
    case 'reaction_rolled': {
      return {
        text: `Reaction roll: ${stanceClause(event.result, encounterAudience(ctx))}.`,
        detail: `Rolled ${event.roll} ${signed(event.modifier)} = ${event.total} on 2d6.`,
        category: 'encounter',
        tone: 'info',
        icon: 'dice',
      };
    }
    case 'condition_gained': {
      const target = entityName(event.target_id, ctx);
      const party = isParty(event.target_id, ctx);
      if (event.condition === 'dead') {
        return {
          text: `${target} dies.`,
          category: 'death',
          tone: party ? 'danger' : 'good',
          icon: 'skull',
          ids: [event.target_id],
        };
      }
      const helpful = event.condition === 'invisible';
      return {
        text: `${target} ${conditionGained(event.condition)}.`,
        category: 'battle',
        tone: party ? (helpful ? 'good' : 'bad') : helpful ? 'bad' : 'good',
        icon: 'warning',
        ids: [event.target_id],
      };
    }
    case 'condition_removed': {
      const target = entityName(event.target_id, ctx);
      const party = isParty(event.target_id, ctx);
      // A condition from an effect ends on a creature that has died or turned to stone too, so the line words it
      // as the body's, never as the creature acting (osrlib 2.19.0, mmacy/bxvtt#107).
      const state = lowerFirst(conditionLabel(event.condition));
      const still = event.target_dead
        ? `${possessive(target)} body is no longer ${state}.`
        : event.target_petrified
          ? `${target}, turned to stone, is no longer ${state}.`
          : null;
      return {
        text: still ?? `${target} ${conditionRemoved(event.condition)}.`,
        category: event.condition === 'dead' ? 'death' : 'battle',
        tone: party ? 'good' : 'neutral',
        icon: 'heart',
        ids: [event.target_id],
      };
    }
    case 'effect_attached':
    case 'effect_ticked':
    case 'effect_expired':
    case 'effect_released': {
      const kind = prettifyId(event.kind);
      const target = effectTarget(event.target_ref, ctx);
      const verbs: Record<string, string> = {
        'effects.effect.attached': `A ${kind} effect begins${target}.`,
        'effects.effect.ticked': `The ${kind} effect${target} takes effect again.`,
        'effects.effect.expired': `The ${kind} effect${target} runs out.`,
        'effects.effect.released': `The ${kind} effect${target} ends early.`,
      };
      let detail: string | undefined;
      if (
        event.event_type === 'effect_attached' &&
        event.expires_round !== null &&
        event.expires_round !== undefined
      ) {
        detail = `Runs until round ${formatInteger(event.expires_round)}, ${atClockText(event.expires_round, ctx)}.`;
      } else if (event.event_type === 'effect_ticked' || event.event_type === 'effect_expired') {
        detail = `Round ${formatInteger(event.round)}, ${atClockText(event.round, ctx)}.`;
      }
      return {
        text: verbs[event.code] ?? `The ${kind} effect${target} changes.`,
        detail,
        category: 'referee',
        tone: 'info',
        icon: 'spell',
        ids: [event.target_ref],
      };
    }
    case 'healing_applied': {
      const target = entityName(event.target_id, ctx);
      const party = isParty(event.target_id, ctx);
      const source: Record<string, string> = {
        magical: 'Magical healing.',
        natural: 'Natural healing from rest.',
        regeneration: 'Regeneration.',
      };
      const detail = source[event.source] ?? `${capitalizeFirst(prettifyId(event.source))} healing.`;
      if (event.code === 'combat.healing.blocked') {
        return {
          text: `${target} can't be healed by ${prettifyId(event.source)} means.`,
          detail,
          category: 'healing',
          tone: party ? 'bad' : 'good',
          icon: 'heart',
          ids: [event.target_id],
        };
      }
      return {
        text:
          event.amount === 0
            ? `${target} regains no hit points.`
            : `${target} regains ${count(event.amount, 'hit point')}.`,
        detail,
        category: 'healing',
        tone: party ? 'good' : 'bad',
        icon: 'heart',
        ids: [event.target_id],
        amount: event.amount,
      };
    }
    case 'death': {
      const target = entityName(event.target_id, ctx);
      const party = isParty(event.target_id, ctx);
      if (event.code === 'combat.death.permanent') {
        return {
          text: `${target} is destroyed for good.`,
          category: 'death',
          tone: party ? 'danger' : 'good',
          icon: 'skull',
          ids: [event.target_id],
        };
      }
      // Since osrlib 2.12, the event says when poison killed the creature. An older event says nothing of it.
      const dies = event.poison === true ? 'dies of poison' : 'dies';
      return {
        text: `${target} ${dies}.`,
        category: 'death',
        tone: party ? 'danger' : 'good',
        icon: 'skull',
        ids: [event.target_id],
      };
    }
    case 'equipment_destroyed': {
      const target = entityName(event.target_id, ctx);
      const things = joinList(event.item_names.map((name) => itemNounByName(name).one));
      const saved =
        event.saved_items.length > 0
          ? `Saved from destruction: ${joinList(event.saved_items.map((id) => itemName(id, ctx)))}.`
          : undefined;
      return {
        text: `${possessive(target)} equipment is destroyed: ${things}.`,
        detail: saved,
        category: 'item',
        tone: isParty(event.target_id, ctx) ? 'bad' : 'good',
        icon: 'warning',
        ids: [event.target_id],
      };
    }
    case 'level_drained': {
      const target = entityName(event.target_id, ctx);
      const party = isParty(event.target_id, ctx);
      const unit = party ? 'level' : 'Hit Die';
      if (event.code === 'combat.drain.slain') {
        return {
          text: party
            ? `${target} is drained of every level and dies.`
            : `${target} is drained of every Hit Die and dies.`,
          detail: event.spawn_consequence ?? undefined,
          category: 'death',
          tone: party ? 'danger' : 'good',
          icon: 'skull',
          ids: [event.target_id],
          amount: event.levels_lost,
        };
      }
      const lost = event.levels_lost === 1 ? `a ${unit}` : `${event.levels_lost} ${pluralize(unit)}`;
      // A player's copy of a drained monster has no new Hit Dice or hit points: the server keeps only the loss.
      const detailParts =
        event.hp_lost === undefined ? [] : [`Maximum hit points lowered by ${event.hp_lost}.`];
      if (event.xp_after !== null && event.xp_after !== undefined)
        detailParts.push(`Experience is now ${formatInteger(event.xp_after)}.`);
      const now =
        event.new_level === undefined
          ? ''
          : ` and is now ${party ? `level ${event.new_level}` : count(event.new_level, 'Hit Die', 'Hit Dice')}`;
      return {
        text: `${target} loses ${lost}${now}.`,
        ...(detailParts.length === 0 ? {} : { detail: detailParts.join(' ') }),
        category: 'damage',
        tone: party ? 'danger' : 'good',
        icon: 'wound',
        ids: [event.target_id],
        amount: event.levels_lost,
      };
    }
    case 'monster_revived':
      return {
        text: `${entityName(event.target_id, ctx)} gets back up.`,
        category: 'death',
        tone: 'bad',
        icon: 'skull',
        ids: [event.target_id],
      };
    case 'hit_points_reported':
      return {
        text: `${entityName(event.target_id, ctx)} has ${event.current_hp} of ${event.max_hp} hit points.`,
        category: 'damage',
        tone: 'info',
        icon: 'heart',
        ids: [event.target_id],
        amount: event.current_hp,
      };
    case 'targets_selected':
      return {
        text:
          event.target_ids.length === 0
            ? 'The spell reaches no one.'
            : namedTargets(event.target_ids).length === 0
              ? `The spell reaches ${event.target_ids.length === 1 ? 'its target' : 'its targets'}.`
              : `The spell reaches ${nameList(event.target_ids, ctx)}.`,
        detail: `Targeting: ${prettifyId(event.mode)}.`,
        category: 'magic',
        tone: 'info',
        icon: 'spell',
        ids: event.target_ids,
      };

    // Magic -----------------------------------------------------------------------------------------------------
    case 'spells_memorized': {
      const caster = entityName(event.caster_id, ctx);
      const labels = event.prepared.map((spell) => spellFormName(spell.spell_id, spell.reversed, ctx));
      const grouped = new Map<string, number>();
      for (const label of labels) grouped.set(label, (grouped.get(label) ?? 0) + 1);
      const list = [...grouped.entries()].map(([label, n]) => (n === 1 ? label : `${n} copies of ${label}`));
      return {
        text: list.length === 0 ? `${caster} memorizes no spells.` : `${caster} memorizes ${joinList(list)}.`,
        category: 'magic',
        tone: 'info',
        icon: 'book',
        ids: [event.caster_id],
      };
    }
    case 'spell_cast': {
      const caster = entityName(event.caster_id, ctx);
      const spell = spellFormName(event.spell_id, event.reversed, ctx);
      const party = isParty(event.caster_id, ctx);
      if (event.code === 'magic.cast.no_effect') {
        return {
          text: `${caster} casts ${spell}, but it has no effect.`,
          category: 'magic',
          tone: party ? 'bad' : 'good',
          icon: 'spell',
          ids: [event.caster_id, ...event.target_ids],
        };
      }
      const at = namedTargets(event.target_ids).length > 0 ? ` at ${nameList(event.target_ids, ctx)}` : '';
      const manual = !event.manual
        ? ''
        : ctx.noReferee === true
          ? " The game doesn't play out this spell."
          : ' The referee adjudicates the effect.';
      // The temple heals the member it casts on, and "at" reads as an attack.
      if (event.caster_id === 'town-cleric' && at !== '')
        return {
          text: `${caster} casts ${spell.toLowerCase()} on ${nameList(event.target_ids, ctx)}.${manual}`,
          category: 'magic',
          tone: 'info',
          icon: 'spell',
          ids: [event.caster_id, ...event.target_ids],
        };
      const mode = spellModeName(
        event.spell_id,
        event.reversed === true,
        event.mode,
        event.mode_display_name,
      );
      return {
        text: `${caster} casts ${spell}${at}.${manual}`,
        detail: mode === undefined ? undefined : `Spell mode: ${mode}.`,
        category: 'magic',
        tone: 'info',
        icon: 'spell',
        ids: [event.caster_id, ...event.target_ids],
      };
    }
    case 'spell_disrupted': {
      const caster = entityName(event.caster_id, ctx);
      const spell = spellFormName(event.spell_id, event.reversed, ctx);
      const party = isParty(event.caster_id, ctx);
      const detail = event.reason ? describeRejection({ code: event.reason, params: {} }, ctx) : undefined;
      const text =
        event.code === 'magic.cast.disrupted'
          ? `${possessive(caster)} ${spell} is disrupted, and the spell is lost.`
          : `${possessive(caster)} ${spell} fizzles, and the spell is lost.`;
      return {
        text,
        detail,
        category: 'magic',
        tone: party ? 'bad' : 'good',
        icon: 'spell',
        ids: [event.caster_id],
      };
    }
    case 'declaration_fizzled': {
      const actor = entityName(event.actor_id, ctx);
      const party = isParty(event.actor_id, ctx);
      // The reason is the code of the check that failed. The event's own fields name who and what it was about, as
      // the params of a refusal of the same declaration would: the declaring member, the item, and the member the
      // item was for. A melee attack's reason reads without them, as the group is already in the text.
      const reasonParams: Record<string, string> = {};
      if (event.code !== 'battle.melee.fizzled') {
        reasonParams.character = event.actor_id;
        if (event.item_id) reasonParams.item = event.item_id;
        if (event.target_id) reasonParams.target = event.target_id;
      }
      const detail = describeRejection({ code: event.reason, params: reasonParams }, ctx);
      if (event.code === 'battle.melee.fizzled') {
        const group = event.group_id ? groupName(event.group_id, ctx) : 'the group';
        const known = event.group_id ? ctx.groups[event.group_id] : undefined;
        const named =
          known !== undefined &&
          (isProperLabel(known.label) || isDefiniteLabel(known.label)) &&
          groupIsSingle(known) !== false;
        const text =
          event.reason === 'battle.declaration.no_target'
            ? named
              ? `${capitalizeFirst(creatureByLabel(known.label))} is already down, so ${actor} makes no attack.`
              : `${actor} finds nothing left of ${group} to strike and makes no attack.`
            : event.reason === 'battle.declaration.not_in_front_rank'
              ? `${actor} can't get into the front rank against ${group} and makes no attack.`
              : `${actor} can't reach ${group} and makes no attack.`;
        return {
          text,
          detail,
          category: 'battle',
          tone: party ? 'bad' : 'good',
          icon: 'sword',
          ids: [event.actor_id, event.group_id],
        };
      }
      if (event.code === 'battle.missile.fizzled') {
        const group = event.group_id ? groupName(event.group_id, ctx) : 'the group';
        const plural = event.group_id ? groupIsPlural(event.group_id, ctx) : false;
        return {
          text:
            event.reason === 'combat.attack.out_of_range'
              ? `${capitalizeFirst(group)} ${plural ? 'are' : 'is'} out of range, so ${actor} holds fire.`
              : event.reason === 'battle.declaration.no_ammunition'
                ? `${actor} has nothing left to shoot and holds fire.`
                : `${actor} has nothing left to shoot at and holds fire.`,
          // The line already says the member has nothing to shoot, so the refusal would repeat it.
          detail: event.reason === 'battle.declaration.no_ammunition' ? undefined : detail,
          category: 'battle',
          tone: party ? 'bad' : 'good',
          icon: 'sword',
          ids: [event.actor_id, event.group_id],
        };
      }
      if (event.code === 'magic.device.fizzled') {
        const device = event.item_id ? itemName(event.item_id, ctx) : 'the device';
        return {
          text: `${possessive(actor)} use of ${device} fizzles without spending a charge.`,
          detail,
          category: 'magic',
          tone: party ? 'bad' : 'good',
          icon: 'wand',
          ids: [event.actor_id],
        };
      }
      if (event.code === 'magic.potion.fizzled') {
        const potion = event.item_id ? itemName(event.item_id, ctx) : 'the potion';
        const drinker = event.target_id ? memberName(event.target_id, ctx) : 'another party member';
        return {
          text: `${actor} can't get ${potion} to ${drinker} and keeps it.`,
          detail,
          category: 'item',
          tone: party ? 'bad' : 'good',
          icon: 'potion',
          ids: [event.actor_id, event.target_id],
        };
      }
      if (event.code === 'items.scroll.fizzled') {
        const scroll = event.item_id ? itemName(event.item_id, ctx) : 'the scroll';
        return {
          text: `${actor} can't read ${scroll} and keeps it.`,
          detail,
          category: 'item',
          tone: party ? 'bad' : 'good',
          icon: 'scroll',
          ids: [event.actor_id],
        };
      }
      if (event.code === 'battle.wake.fizzled') {
        const sleeper = event.target_id ? entityName(event.target_id, ctx) : 'the sleeper';
        return {
          text: `${actor} can't shake ${sleeper} awake.`,
          // With no sleeper named, the refusal would name the waker. A sleep that shaking can't end repeats the line.
          detail: !event.target_id || event.reason === 'exploration.wake.not_enchanted' ? undefined : detail,
          category: 'battle',
          tone: party ? 'bad' : 'good',
          icon: 'party',
          ids: [event.actor_id, event.target_id],
        };
      }
      if (event.code === 'battle.give.fizzled') {
        const item = event.item_id ? itemName(event.item_id, ctx) : 'the item';
        const recipient = event.target_id ? memberName(event.target_id, ctx) : 'another party member';
        return {
          text: `${actor} can't hand ${item} to ${recipient} and keeps it.`,
          detail,
          category: 'item',
          tone: party ? 'bad' : 'good',
          icon: 'chest',
          ids: [event.actor_id, event.target_id],
        };
      }
      if (event.code === 'battle.ready.fizzled') {
        const item = event.item_id ? itemName(event.item_id, ctx) : 'the item';
        // A revealed curse holds an item the readying would put away, which the event doesn't name, so the refusal
        // names the curse without the item.
        const stuck = event.reason === 'items.curse.stuck';
        return {
          text: `${actor} can't ready ${item}.`,
          detail: stuck ? `A curse keeps ${actor} from putting away what's in hand.` : detail,
          category: 'item',
          tone: party ? 'bad' : 'good',
          icon: 'dagger',
          ids: [event.actor_id],
        };
      }
      return {
        text: `${possessive(actor)} attempt to turn undead fizzles.`,
        detail,
        category: 'magic',
        tone: party ? 'bad' : 'good',
        icon: 'holy',
        ids: [event.actor_id],
      };
    }
    case 'spell_forgotten':
      return {
        text: `${entityName(event.caster_id, ctx)} forgets ${spellFormName(event.spell_id, event.reversed, ctx)}.`,
        category: 'magic',
        tone: 'bad',
        icon: 'book',
        ids: [event.caster_id],
      };
    case 'spell_book_updated':
      return {
        text: `${entityName(event.caster_id, ctx)} adds ${spellName(event.spell_id, ctx)} to their spell book.`,
        category: 'magic',
        tone: 'good',
        icon: 'book',
        ids: [event.caster_id],
      };
    case 'undead_turned': {
      const caster = entityName(event.caster_id, ctx);
      const text =
        event.code === 'magic.turning.turned'
          ? `${caster} presents the holy symbol, and the undead are turned.`
          : event.code === 'magic.turning.destroyed'
            ? `${caster} presents the holy symbol, and the undead are destroyed.`
            : `${caster} presents the holy symbol, but the turning fails.`;
      const pool =
        event.hd_pool !== null && event.hd_pool !== undefined
          ? ` Affected up to ${count(event.hd_pool, 'Hit Die', 'Hit Dice')}.`
          : '';
      const types = event.types
        .map((entry) => {
          // Only a built-in template names what the players saw. An adventure's own template can disguise the
          // creature, so its ID never reaches the text. Each entry starts a clause, so it starts with a capital.
          const label = capitalizeFirst(turnedKindLabel(entry, ctx));
          // A player's copy has no `threshold`, so only the referee's line states the roll needed.
          const needed =
            entry.threshold !== null && entry.threshold !== undefined ? `, needed ${entry.threshold}` : '';
          return `${label}: ${TURNING_OUTCOMES[entry.outcome] ?? prettifyId(entry.outcome)}${needed}`;
        })
        .join('; ');
      const detail = `Rolled ${event.roll} on 2d6.${pool}${types ? ` ${types}.` : ''}`;
      return {
        text,
        detail,
        category: 'magic',
        tone: event.code === 'magic.turning.failed' ? 'bad' : 'good',
        icon: 'holy',
        ids: [event.caster_id, ...event.affected_ids],
      };
    }
    case 'magic_dispelled': {
      // A player's line states no count: a dispel at a group nobody sees lists one player id for each effect it ends,
      // which is a known engine over-count (issue 147). The referee's copy lists the referee's own ids, one for each
      // effect the spell ended or failed to end, so the referee's log shows those counts.
      const caster = capitalizeFirst(entityName(event.caster_id, ctx));
      const released = event.released_effect_ids.length;
      const surviving = event.surviving_effect_ids.length;
      // A dispel that ends nothing fails, so its line says so, in a failed turning's tone.
      const failed = released === 0 && surviving > 0;
      return {
        text: failed
          ? `${caster} fails to dispel the magic.`
          : surviving > 0
            ? `${caster} dispels some of the magic.`
            : `${caster} dispels magic.`,
        // A count prints only where it tells the referee something: no "Ends 0 effects." and no "0 effects remain."
        refereeDetail:
          [
            released > 0 ? `Ends ${count(released, 'effect')}.` : '',
            surviving > 0 ? `${count(surviving, 'effect')} ${surviving === 1 ? 'remains' : 'remain'}.` : '',
          ]
            .filter((part) => part !== '')
            .join(' ') || undefined,
        category: 'magic',
        tone: failed ? 'bad' : 'info',
        icon: 'spell',
        ids: [event.caster_id],
      };
    }

    // Movement and exploration ---------------------------------------------------------------------------------
    case 'party_moved': {
      // After a step, the party faces the way it went, so the facing is the direction of the step.
      const base =
        event.code === 'exploration.party.turned'
          ? `The party turns to face ${doorSide(event.facing)}.`
          : event.code === 'exploration.party.placed'
            ? `${ctx.noReferee === true ? 'The party finds itself somewhere else' : 'The referee places the party'}, facing ${doorSide(event.facing)}.`
            : `The party moves ${doorSide(event.facing)}.`;
      return {
        text: withNarrative(base, event.narrative),
        refereeDetail: `Cell (${event.x}, ${event.y}).`,
        category: 'movement',
        tone: 'neutral',
        icon: event.code === 'exploration.party.turned' ? 'turn' : 'step',
      };
    }
    case 'party_columns_set':
      return {
        text:
          event.columns === null || event.columns === undefined
            ? 'The party now marches as wide as the space allows.'
            : `The party now marches at most ${event.columns} abreast.`,
        category: 'movement',
        tone: 'neutral',
        icon: 'party',
      };
    case 'party_reordered': {
      // The event states every member, and the dead have no place in the line.
      const marching = event.order.filter((id) => ctx.deadMembers?.includes(id) !== true);
      return {
        text: `The marching order is ${joinList(marching.map((id) => memberName(id, ctx)))}.`,
        category: 'movement',
        tone: 'neutral',
        icon: 'party',
        ids: marching,
      };
    }
    case 'location_entered':
      return describeLocation(event, ctx);
    case 'door': {
      const side = doorSide(event.direction);
      const who = event.character_id ? memberName(event.character_id, ctx) : undefined;
      const place = `The door is on the ${side} side of cell (${event.x}, ${event.y}).`;
      const ids = [event.character_id];
      switch (event.code) {
        case 'exploration.door.opened':
          return {
            text: withNarrative(`The door to the ${side} opens.`, event.narrative),
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'door',
            ids,
          };
        case 'exploration.door.closed':
          return {
            text: `The door to the ${side} closes.`,
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'door',
            ids,
          };
        case 'exploration.door.forced':
          return {
            text: withNarrative(
              `${who ?? 'A party member'} forces the door to the ${side} open.`,
              event.narrative,
            ),
            refereeDetail: place,
            category: 'door',
            tone: 'good',
            icon: 'door',
            ids,
          };
        case 'exploration.door.locked':
        case 'exploration.door.stuck':
          return {
            text:
              event.code === 'exploration.door.locked'
                ? 'The door is locked.'
                : who
                  ? `${who} can't force the door to the ${side} open.`
                  : 'The door is stuck.',
            refereeDetail: place,
            category: 'door',
            tone: 'bad',
            icon: 'door',
            ids,
          };
        case 'exploration.door.wedged':
          return {
            text: who
              ? `${who} wedges the door to the ${side} with an iron spike.`
              : `The door to the ${side} is wedged with an iron spike.`,
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'door',
            ids,
          };
        case 'exploration.door.swung_shut':
          return {
            text: 'A door swings shut behind the party.',
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'door',
            ids,
          };
        case 'exploration.door.unlocked':
          return {
            text: `${who ?? 'A party member'} unlocks the door to the ${side}.`,
            refereeDetail: place,
            category: 'door',
            tone: 'good',
            icon: 'lock',
            ids,
          };
        // A failed pick and the door spells (osrlib 2.18.0). The `spell_cast` line before a spell's line names the
        // caster. A referee's hold or wizard lock is a referee event. A hold that ends and a wizard lock that a dispel or
        // the referee ends can be on a door away from the party, so those lines name no side.
        case 'exploration.door.pick_failed':
          return {
            text: `${who ?? 'A thief'} fails to pick the lock on the door to the ${side}.`,
            refereeDetail: place,
            category: 'door',
            tone: 'bad',
            icon: 'lock',
            ids,
          };
        case 'exploration.door.knocked':
          return {
            text: `The door to the ${side} swings open.`,
            refereeDetail: place,
            category: 'door',
            tone: 'good',
            icon: 'spell',
            ids,
          };
        case 'exploration.door.held':
          return {
            text:
              event.visibility === 'referee'
                ? 'The referee holds a door shut by magic.'
                : `Magic holds the door to the ${side} shut.`,
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'spell',
            ids,
          };
        case 'exploration.door.hold_broken':
          return {
            // A monster can break a hold too (osrlib 2.19.0), in the referee's copy.
            text: `${event.character_id && idKind(event.character_id) !== 'character' ? capitalizeFirst(entityName(event.character_id, ctx)) : (who ?? 'A party member')} breaks the hold and forces the door to the ${side} open.`,
            refereeDetail: place,
            category: 'door',
            tone: 'good',
            icon: 'door',
            ids,
          };
        case 'exploration.door.hold_ended':
          return {
            text: 'The magic holding a door shut ends.',
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'spell',
            ids,
          };
        case 'exploration.door.wizard_locked':
          return {
            text:
              event.visibility === 'referee'
                ? 'The referee seals a door with a wizard lock.'
                : `A wizard lock seals the door to the ${side}.`,
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'lock',
            ids,
          };
        case 'exploration.door.wizard_lock_passed':
          return {
            text: `${who ?? 'A party member'} passes the wizard lock on the door to the ${side}.`,
            refereeDetail: place,
            category: 'door',
            tone: 'good',
            icon: 'lock',
            ids,
          };
        case 'exploration.door.wizard_lock_dispelled':
          return {
            text: 'Dispel magic ends the wizard lock on a door.',
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'spell',
            ids,
          };
        case 'exploration.door.wizard_lock_lifted':
          return {
            text: 'The referee lifts the wizard lock on a door.',
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'lock',
            ids,
          };
        case 'exploration.door.not_locked':
          return {
            text: `${who ?? 'A party member'} finds that the door to the ${side} isn't locked.`,
            refereeDetail: place,
            category: 'door',
            tone: 'neutral',
            icon: 'lock',
            ids,
          };
        default:
          return unknownCode(event);
      }
    }
    case 'listened': {
      const who = memberName(event.character_id, ctx);
      const side = doorSide(event.direction);
      const heard = event.code === 'exploration.listen.heard';
      return {
        text: heard
          ? `${who} hears something beyond the ${side} door.`
          : `${who} hears nothing beyond the ${side} door.`,
        category: 'exploration',
        tone: heard ? 'info' : 'neutral',
        icon: 'ear',
        ids: [event.character_id],
      };
    }
    case 'detection_rolled': {
      const action = DETECTION_ACTIONS[event.kind];
      const detail = dieAgainst(event.kind, event.roll, event.chance);
      if (event.kind === 'trap_spring' || !action) {
        return {
          text: event.passed ? 'The trap springs on the roll.' : 'The trap does not spring on the roll.',
          detail,
          category: 'exploration',
          tone: 'info',
          icon: 'trap',
          ids: [event.character_id],
        };
      }
      const who = event.character_id ? memberName(event.character_id, ctx) : 'Someone';
      return {
        text: `${who} ${action.verb} ${event.passed ? action.pass : action.fail}.`,
        detail,
        category: 'exploration',
        tone: 'info',
        icon:
          event.kind === 'listening'
            ? 'ear'
            : event.kind === 'open_locks'
              ? 'lock'
              : event.kind === 'hide_in_shadows' || event.kind === 'move_silently'
                ? 'step'
                : 'search',
        ids: [event.character_id],
      };
    }
    case 'search_completed': {
      const who = memberName(event.character_id, ctx);
      const noun = searchKindNoun(event.kind);
      // A player's copy has `finds` and no `found`, whose entries name authored IDs. An event stored before osrlib 2.16.0
      // has `found` and no `finds`.
      const found =
        event.finds !== undefined && event.finds.length > 0
          ? event.finds.map((find) => findText(find, ctx))
          : (event.found ?? []).map((reference) => foundReference(reference, ctx));
      const action =
        event.kind === 'treasure_traps' ? 'checks the treasure for traps' : `searches for ${noun}`;
      return {
        text:
          event.code === 'exploration.search.nothing'
            ? `${who} ${action} and finds nothing.`
            : found.length === 0
              ? `${who} ${action} and finds something.`
              : `${who} ${action} and finds ${joinList(found)}.`,
        category: 'exploration',
        tone: event.code === 'exploration.search.nothing' ? 'neutral' : 'good',
        icon: 'search',
        ids: [event.character_id],
        amount: found.length,
      };
    }
    case 'trap': {
      const who = event.character_id ? memberName(event.character_id, ctx) : undefined;
      const ids = [event.character_id];
      // What the author wrote for a trap that springs or is found. The events after this one say what the trap did to
      // whom, and the search's own line says who found it.
      const narrative = nonEmpty(event.narrative);
      switch (event.code) {
        case 'exploration.trap.sprung':
          return {
            text: narrative ?? (who ? `A trap springs on ${who}.` : 'A trap springs.'),
            ...sprungTrapDetail(event, ctx),
            category: 'exploration',
            tone: 'danger',
            icon: 'trap',
            ids,
          };
        case 'exploration.trap.safe':
          return {
            text: "The trap doesn't go off.",
            category: 'exploration',
            tone: 'good',
            icon: 'trap',
            ids,
          };
        case 'exploration.trap.found': {
          // The side can be an opening with no door (osrlib 2.18.0), so the line names the side (spec 218 T-12).
          const beyond = event.direction ? ` beyond the ${doorSide(event.direction)} side` : '';
          return {
            text: narrative ?? `${who ?? 'The party'} finds a trap${beyond}.`,
            category: 'exploration',
            tone: 'good',
            icon: 'trap',
            ids,
          };
        }
        case 'exploration.trap.removed':
          return {
            text: `${who ?? 'The party'} removes the trap.`,
            category: 'exploration',
            tone: 'good',
            icon: 'trap',
            ids,
          };
        case 'exploration.trap.removal_failed':
          return {
            text: `${who ?? 'The party'} fails to remove the trap.`,
            category: 'exploration',
            tone: 'bad',
            icon: 'trap',
            ids,
          };
        default:
          return unknownCode(event);
      }
    }
    case 'trap_state_set': {
      // The referee's line only. The reference names the area, and the context names it when the referee view does.
      // A treasure has no name in the context yet, so its line reads as the treasure trap.
      const [dungeonId, level, place] = event.trap_ref.split(':');
      const name = event.kind === 'room' ? knownAreaName(place, ctx, dungeonId, Number(level)) : undefined;
      const trap = name === undefined ? `the ${event.kind} trap` : `the trap in ${areaPlace(name)}`;
      return {
        text:
          event.state === 'sprung'
            ? `The referee marks ${trap} as sprung.`
            : `The referee ${event.state === 'armed' ? 'arms' : 'disarms'} ${trap}.`,
        category: 'referee',
        tone: 'info',
        icon: 'trap',
      };
    }
    case 'item_acquired': {
      const who = memberName(event.character_id, ctx);
      const verb =
        event.origin === 'purchase'
          ? 'buys'
          : event.origin === 'grant'
            ? 'receives'
            : event.origin === 'treasure'
              ? 'takes'
              : 'gets';
      // osrlib shares out every coin of each kind and gives the odd ones to the front of the marching order. An
      // event from before osrlib 2.7 counts a share's coins by their worth in whole gold pieces, rounded down, so
      // the rounded shares can add up to less than the haul.
      const exact = exactCoins(event.coins) !== undefined;
      const share = event.origin === 'treasure' && (exact || event.coins_gp_value > 0);
      const goods = acquiredUnits(event);
      return {
        text: `${who} ${verb} ${goodsText(goods.ids, event.coins, event.coins_gp_value, ctx, { lots: goods.lots, worth: share })}.${paymentText(event, ctx)}`,
        detail: share
          ? exact
            ? COIN_SHARES
            : `Coins count by their worth in whole gold pieces, rounded down. ${COIN_SHARES}`
          : undefined,
        category: event.origin === 'treasure' ? 'treasure' : 'item',
        tone: 'good',
        icon: event.item_ids.length === 0 ? 'coins' : 'chest',
        ids: [event.character_id],
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    }
    case 'item_consumed':
      return {
        // A toll or a gift isn't used up, so the line says the member parts with it, and the next line says what it
        // bought. A spike driven into a door is used up.
        text: `${memberName(event.character_id, ctx)} ${event.item_id === 'iron_spikes' ? 'uses up' : 'parts with'} ${itemName(event.item_id, ctx)}.`,
        category: 'item',
        tone: 'neutral',
        icon: 'chest',
        ids: [event.character_id],
      };
    case 'items_dropped':
      return {
        text: `${memberName(event.character_id, ctx)} drops ${goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx)}.`,
        category: 'item',
        tone: 'neutral',
        icon: 'chest',
        ids: [event.character_id],
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    case 'items_left_behind':
      return {
        text: `The party can't carry it all and leaves behind ${goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx)}.`,
        category: 'item',
        tone: 'info',
        icon: 'chest',
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    case 'items_taken':
      return {
        text: `${memberName(event.character_id, ctx)} takes ${event.item_ids.length === 0 && event.coins_gp_value === 0 && exactCoins(event.coins) === undefined ? 'nothing' : goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx, { lit: event.lit_item_ids })} from ${memberName(event.from_id, ctx)}.`,
        category: 'item',
        tone: 'neutral',
        icon: 'chest',
        ids: [event.character_id, event.from_id],
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    case 'items_given': {
      const goods = goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx, {
        lit: event.lit_item_ids,
      });
      const giver = memberName(event.character_id, ctx);
      const recipient = memberName(event.recipient_id, ctx);
      return {
        // A member whom the referee takes out of the party can be dead, so the recipient takes the goods.
        text: giverIsRemoved(event.character_id, entry)
          ? `${recipient} takes ${goods} from ${giver}.`
          : `${giver} gives ${goods} to ${recipient}.`,
        category: 'item',
        tone: 'neutral',
        icon: 'chest',
        ids: [event.character_id, event.recipient_id],
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    }
    case 'light': {
      const holder = event.character_id ? memberName(event.character_id, ctx) : undefined;
      const noun = sourceNoun(event.source);
      switch (event.code) {
        case 'exploration.light.lit': {
          // `tries` is the number of strikes of the tinder box (osrlib 2.17.0), and it is 1 for a single strike. An older
          // event has none.
          const tries = typeof event.tries === 'number' && event.tries >= 2 ? event.tries : undefined;
          return {
            text: `${holder ?? 'Someone'} lights ${withArticle(noun)}${tries === undefined ? '' : ` after ${tries} tries`}.`,
            category: 'light',
            tone: 'good',
            icon: 'torch',
            ids: [event.character_id],
          };
        }
        case 'exploration.light.extinguished':
          return {
            text: `${holder ?? 'Someone'} puts out the ${noun}.`,
            category: 'light',
            tone: 'neutral',
            icon: 'torch',
            ids: [event.character_id],
          };
        case 'exploration.light.failed':
          return {
            // However the run stopped (`stopped_by`), the line says how many strikes it took. The reason shows in the
            // line after it, such as the encounter that interrupted. An older event has no count.
            text:
              typeof event.tries === 'number' && event.tries >= 1
                ? `${holder ?? 'Someone'} strikes the tinder box ${event.tries === 1 ? 'once' : `${event.tries} times`}, but it doesn't catch.`
                : `${holder ?? 'Someone'} can't get a flame from the tinder box.`,
            category: 'light',
            tone: 'bad',
            icon: 'torch',
            ids: [event.character_id],
          };
        case 'exploration.light.expired':
          return {
            text: holder ? `The ${noun} that ${holder} carries burns out.` : `The ${noun} burns out.`,
            category: 'light',
            tone: 'bad',
            icon: 'torch',
            ids: [event.character_id],
          };
        case 'exploration.light.left_party':
          return {
            text: holder
              ? `The party loses the light of ${possessive(holder)} ${LEFT_PARTY_NOUNS[event.source] ?? noun}.`
              : `The ${noun} goes dark.`,
            category: 'light',
            tone: 'neutral',
            icon: 'torch',
            ids: [event.character_id],
          };
        case 'exploration.light.dawn':
          return {
            text: 'Dawn breaks.',
            category: 'light',
            tone: 'good',
            icon: 'sun',
          };
        case 'exploration.light.dusk':
          return {
            text: 'Dusk falls.',
            category: 'light',
            tone: 'bad',
            icon: 'moon',
          };
        default:
          return unknownCode(event);
      }
    }
    case 'rested': {
      const length =
        event.kind === 'turn'
          ? 'one turn'
          : event.kind === 'night'
            ? 'a night'
            : event.kind === 'day'
              ? 'a full day'
              : restKindLabel(event.kind).toLowerCase();
      if (event.code === 'exploration.rest.interrupted') {
        return {
          text: "The party's rest ends early.",
          category: 'exploration',
          tone: 'bad',
          icon: 'rest',
        };
      }
      // The button said how long, so the line says when the rest ended. A game without a time of day has no such moment.
      const until =
        ctx.entryRounds != null && ctx.startHour != null
          ? `until ${formatGameClock(ctx.entryRounds, { startHour: ctx.startHour })}`
          : `for ${length}`;
      return { text: `The party rests ${until}.`, category: 'exploration', tone: 'good', icon: 'rest' };
    }
    case 'fatigue':
      return event.code === 'exploration.fatigue.gained'
        ? {
            text: 'The party is fatigued until it rests.',
            category: 'exploration',
            tone: 'bad',
            icon: 'rest',
          }
        : { text: 'The party recovers from fatigue.', category: 'exploration', tone: 'good', icon: 'rest' };
    case 'provisions': {
      const who = memberName(event.character_id, ctx);
      const supply =
        event.kind === 'water' ? 'water' : event.kind === 'food' ? 'food' : prettifyId(event.kind);
      if (event.code === 'exploration.provisions.consumed') {
        // A member with no ration of their own eats from a companion's pack (`from_id`, osrlib 2.30.0).
        const giver = event.from_id ?? null;
        return {
          text:
            giver === null
              ? `${who} ${event.kind === 'water' ? 'drinks' : 'eats'}.`
              : `${memberName(giver, ctx)} shares food with ${who}.`,
          category: 'exploration',
          tone: 'neutral',
          icon: 'food',
          ids: giver === null ? [event.character_id] : [event.character_id, giver],
        };
      }
      return {
        text: `${who} has no ${supply} for the day.`,
        category: 'exploration',
        tone: 'bad',
        icon: 'food',
        ids: [event.character_id],
      };
    }
    case 'wandering_check': {
      const detail =
        event.roll === null || event.roll === undefined
          ? `No die rolled. The chance was ${event.chance} in 6.`
          : `Rolled ${event.roll} on d6 against ${event.chance} in 6.`;
      // A check that hit a row whose condition doesn't hold found nothing (osrlib 2.29.0).
      const absent = nonEmpty(event.absent_row);
      return {
        text: event.encounter ? 'Wandering monsters appear.' : 'No wandering monsters come.',
        detail:
          absent === undefined
            ? detail
            : `${detail} The table gave "${absent}", but that row's condition doesn't hold.`,
        category: 'encounter',
        tone: event.encounter ? 'danger' : 'info',
        icon: 'dice',
      };
    }

    // Encounters --------------------------------------------------------------------------------------------------
    case 'encounter_started': {
      let text = `The party meets ${encounterCompany(event, ctx)}, ${formatFeet(event.distance_feet)} away.`;
      if (event.party_surprised && event.monsters_surprised) text += ' Both sides are surprised.';
      else if (event.party_surprised) text += ' The party is surprised.';
      else if (event.monsters_surprised)
        text +=
          event.count === 1
            ? ` ${capitalizeFirst(soleCreature(event))} is surprised.`
            : ' They are surprised.';
      return {
        text,
        category: 'encounter',
        tone: event.party_surprised && !event.monsters_surprised ? 'danger' : 'info',
        icon: 'monsters',
        amount: event.count,
      };
    }
    case 'encounter_group_joined': {
      const what = countedLabel(event.label, event.label_plural, event.count);
      return {
        text: `${capitalizeFirst(what)} ${event.count === 1 ? 'joins' : 'join'} the encounter, ${formatFeet(event.distance_feet)} away.`,
        category: 'encounter',
        tone: 'danger',
        icon: 'monsters',
        ids: [event.group_id],
        amount: event.count,
      };
    }
    case 'surprise_rolled': {
      const them = encounterAudience(ctx);
      const side = event.side === 'party' ? 'The party' : capitalizeFirst(them.text);
      const verb = event.side === 'party' || !them.plural ? 'is' : 'are';
      const detail =
        event.roll === null || event.roll === undefined
          ? 'No roll.'
          : `Surprise roll · ${event.roll}${surpriseRange(event.threshold)}`;
      return {
        text: `${side} ${verb}${event.surprised ? '' : ' not'} surprised.`,
        detail,
        category: 'encounter',
        tone: 'info',
        icon: 'dice',
      };
    }
    case 'stance_changed': {
      const tone: EventTone =
        event.stance === 'attacks' || event.stance === 'hostile'
          ? 'danger'
          : event.stance === 'friendly'
            ? 'good'
            : 'info';
      // A new stance after a reroll, a failed turning (osrlib 2.29.0), or an attack outside a battle (osrlib 2.37.0) says
      // the group changed. The opening stance,
      // and a stance from an older engine, state the stance.
      const audience = encounterAudience(ctx);
      const text =
        event.cause === 'reroll' || event.cause === 'turn_failed' || event.cause === 'attacked'
          ? `${capitalizeFirst(audience.text)} ${stanceAnswer(event.stance, true, audience.plural)}.`
          : stanceSentence(event.stance, audience);
      return { text, category: 'encounter', tone, icon: 'monsters' };
    }
    case 'evasion':
      return event.code === 'encounter.evasion.succeeded'
        ? { text: 'The party slips away.', category: 'encounter', tone: 'good', icon: 'run' }
        : {
            text: pursuitSentence(ctx),
            category: 'encounter',
            tone: 'danger',
            icon: 'run',
          };
    case 'pursuit': {
      switch (event.code) {
        case 'encounter.pursuit.distracted':
          return {
            text: groupSentence(ctx, 'stop for what the party dropped', 'stops for what the party dropped'),
            detail: `Chase round ${event.round}.`,
            category: 'encounter',
            tone: 'good',
            icon: 'run',
            amount: event.round,
          };
        case 'encounter.pursuit.escaped':
          return {
            text: encounterOutcomeSentence('escaped', encounterAudience(ctx)),
            detail: `Chase round ${event.round}.`,
            category: 'encounter',
            tone: 'good',
            icon: 'run',
            amount: event.round,
          };
        case 'encounter.pursuit.blocked':
          return {
            text: 'The door holds, and the party gets away.',
            detail: `Chase round ${event.round}.`,
            category: 'encounter',
            tone: 'good',
            icon: 'run',
            amount: event.round,
          };
        case 'encounter.pursuit.caught':
          return {
            text: groupSentence(ctx, 'catch the party', 'catches the party'),
            detail: `Chase round ${event.round}.`,
            category: 'encounter',
            tone: 'danger',
            icon: 'run',
            amount: event.round,
          };
        case 'encounter.pursuit.round':
          return {
            text: `The chase goes on, with the party ${formatFeet(event.gap_feet)} ahead.`,
            detail: `Chase round ${event.round}.`,
            category: 'encounter',
            tone: 'info',
            icon: 'run',
            amount: event.gap_feet,
          };
        default:
          return unknownCode(event);
      }
    }
    case 'exhaustion':
      return event.code === 'encounter.exhaustion.gained'
        ? {
            text: 'The party is exhausted from running.',
            category: 'encounter',
            tone: 'bad',
            icon: 'run',
          }
        : {
            text: 'The party is no longer exhausted.',
            category: 'encounter',
            tone: 'good',
            icon: 'rest',
          };
    case 'loot_dropped': {
      // The author or the referee put this on the ground, so nobody left it (osrlib 3.0).
      if (event.code === 'exploration.loot.placed')
        return {
          text: `The party finds ${goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx)} on the ground.`,
          category: 'treasure',
          tone: 'good',
          icon: 'chest',
          amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
        };
      // osrlib sends this event only when the fallen dropped something. An event from before osrlib 2.7 counts
      // the coins in whole gold pieces, rounded down, so one with no items and 0 gp is a few coins worth less
      // than 1 gp, never an empty pile. A newer event states the coins exactly.
      // The slain leave it, so the line names their groups. Routed monsters take theirs with them.
      const slain = entry.flatMap((other) =>
        other.event_type === 'monster_defeated' &&
        other.outcome === 'slain' &&
        typeof other.group_id === 'string'
          ? [other.group_id]
          : [],
      );
      const droppers = slain.length > 0 ? groupsAudience(slain, ctx) : { text: 'the monsters', plural: true };
      const leave = `${capitalizeFirst(droppers.text)} ${droppers.plural ? 'leave' : 'leaves'}`;
      const onlySmallCoins =
        event.item_ids.length === 0 && event.coins_gp_value === 0 && exactCoins(event.coins) === undefined;
      return {
        text: onlySmallCoins
          ? `${leave} a few coins behind.`
          : `${leave} behind ${goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx)}.`,
        detail: onlySmallCoins ? 'The coins are worth less than 1 gp.' : undefined,
        category: 'treasure',
        tone: 'good',
        icon: 'chest',
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    }
    case 'encounter_ended': {
      const sentence = encounterOutcomeSentence(event.outcome, encounterAudience(ctx), ctx.command);
      // An encounter that can end with no battle has no summary card, so its line states how it ended.
      const told = OUTCOMES_TOLD.has(event.outcome);
      return {
        text: told ? sentence : 'The encounter ends.',
        detail: told ? undefined : sentence,
        category: 'encounter',
        tone: event.outcome === 'victory' || event.outcome === 'turned' ? 'good' : 'info',
        icon: 'flag',
      };
    }

    // Battle ------------------------------------------------------------------------------------------------------
    case 'battle_started':
      return { text: 'Battle is joined.', category: 'battle', tone: 'danger', icon: 'sword' };
    case 'battle_round':
      return {
        text: `Round ${event.round} begins.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'clock',
        amount: event.round,
      };
    // A tactical battle ---------------------------------------------------------------------------------------
    case 'tactical_round': {
      // The board shows a round's end, and the next round's start marks it (see `SILENT_EVENT_CODES`).
      if (event.code === 'tactical.round.ended') return unknownCode(event);
      const moves = Object.entries(event.moves).map(
        ([id, move]) =>
          ` ${capitalizeFirst(entityName(id, ctx))} declares a ${lowerFirst(battleMoveLabel(move))}.`,
      );
      return {
        text: `Round ${event.round} begins.${moves.join('')}`,
        category: 'battle',
        tone: 'neutral',
        icon: 'clock',
        amount: event.round,
        ids: Object.keys(event.moves),
      };
    }
    case 'combatant_blocked': {
      const who = capitalizeFirst(entityName(event.combatant_id, ctx));
      return {
        text: `${who} ${BLOCKED_MOVES[event.problem] ?? 'is stopped'}.`,
        category: 'movement',
        tone: 'info',
        icon: 'warning',
        ids: [event.combatant_id],
      };
    }
    case 'combatant_left':
      return {
        text: `${capitalizeFirst(entityName(event.combatant_id, ctx))} leaves the battle.`,
        category: 'movement',
        tone: 'info',
        icon: 'run',
        ids: [event.combatant_id],
      };
    case 'battlefield_set': {
      const text = battlefieldSentence(event, ctx, entry);
      return text === null ? unknownCode(event) : { text, category: 'battle', tone: 'info', icon: 'sword' };
    }
    case 'combatant_placed':
    case 'combatant_moved':
    case 'combatant_faced':
    case 'tactical_turn':
      // The board shows these (see `SILENT_EVENT_TYPES`). `describeEvents` never gets here, and a direct call reads as
      // the code's words.
      return unknownCode(event);
    case 'spell_declared':
      return {
        text: `${entityName(event.caster_id, ctx)} begins casting ${spellFormName(event.spell_id, event.reversed, ctx)}.`,
        category: 'magic',
        tone: 'info',
        icon: 'spell',
        ids: [event.caster_id],
      };
    case 'group_moved':
      return {
        text: `${capitalizeFirst(groupName(event.group_id, ctx))} ${groupIsPlural(event.group_id, ctx) ? 'are' : 'is'} ${formatFeet(event.distance_feet)} away.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'arrow',
        ids: [event.group_id],
        amount: event.distance_feet,
      };
    case 'member_moved':
      return {
        text: `${memberName(event.character_id, ctx)} ${battleMoveVerb(event.move)} to ${formatFeet(event.distance_feet)} from ${groupName(event.group_id, ctx)}.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'arrow',
        ids: [event.character_id, event.group_id],
        amount: event.distance_feet,
      };
    case 'fallen_struck': {
      // A blow at a creature that is already down makes no attack roll. The damage event that follows says what it did,
      // and `describeEvents` merges the two into one line, as it does for a hit.
      const who = memberName(event.character_id, ctx);
      const creature = withoutArticle(entityName(event.target_id, ctx));
      const item = event.item_id ? itemName(event.item_id, ctx) : undefined;
      return {
        text:
          event.missile && item !== undefined
            ? `${possessive(who)} ${withoutArticle(item)} strikes the fallen ${creature}.`
            : `${who} strikes the fallen ${creature} with ${item ?? 'bare hands'}.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'sword',
        ids: [event.character_id, event.target_id, event.group_id],
      };
    }
    case 'party_ranks_changed':
    case 'party_line_moved':
      // `describeEvents` never gets here: it skips SILENT_EVENT_TYPES. A direct call reads as the code's words.
      return unknownCode(event);
    case 'member_withdrew': {
      const who = memberName(event.character_id, ctx);
      const other = memberName(event.replacement_id, ctx);
      return {
        text:
          event.code === 'battle.member.retreated'
            ? `${who} turns and retreats, trading places with ${other}.`
            : `${who} falls back, trading places with ${other}.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'run',
        ids: [event.character_id, event.replacement_id],
      };
    }
    case 'hide_attempted': {
      // The players see the member slip away, but not whether the monsters noticed. The roll is the referee's.
      const who = memberName(event.character_id, ctx);
      return {
        text: `${who} tries to hide in shadows.`,
        detail:
          ctx.noReferee === true ? 'The game rolls in secret.' : 'The referee rolls for the hide in secret.',
        category: 'battle',
        tone: 'info',
        icon: 'step',
        ids: [event.character_id],
      };
    }
    case 'monster_fled': {
      // The group hasn't moved: it is still in the battle until it gets far enough away. Monsters who are turned or
      // afraid split off, and their morale never broke. The split names how many of the group's kind they are (osrlib
      // 2.19.0 states the count and the label).
      const split =
        event.source_group_id && event.label && typeof event.count === 'number' && event.count > 0
          ? `${splitSubject(event.label, event.label_plural, event.count)} must flee.`
          : null;
      const name = possessive(groupName(event.group_id, ctx), groupIsPlural(event.group_id, ctx));
      return {
        text: split ?? `${capitalizeFirst(name)} morale breaks.`,
        category: 'battle',
        tone: 'good',
        icon: 'run',
        ids: [event.group_id],
      };
    }
    case 'monster_escaped':
      return {
        text:
          event.label && typeof event.count === 'number' && event.count > 0
            ? `${capitalizeFirst(countedLabel(event.label, event.label_plural ?? undefined, event.count))} ${event.count === 1 ? 'gets' : 'get'} away.`
            : `${capitalizeFirst(groupName(event.group_id, ctx))} ${groupIsPlural(event.group_id, ctx) ? 'escape' : 'escapes'}.`,
        category: 'battle',
        tone: 'info',
        icon: 'run',
        ids: [event.group_id],
      };
    case 'monsters_left_behind': {
      const known = ctx.groups[event.group_id];
      if (known && (isProperLabel(known.label) || isDefiniteLabel(known.label)) && event.count === 1) {
        return {
          text: `${capitalizeFirst(creatureByLabel(known.label))} is left behind, helpless.`,
          category: 'battle',
          tone: 'good',
          icon: 'monsters',
          ids: [event.group_id, event.source_group_id],
          amount: event.count,
        };
      }
      const noun = known
        ? event.count === 1
          ? known.label
          : pluralNoun(known.label, known.labelPlural)
        : event.count === 1
          ? 'monster'
          : 'monsters';
      return {
        text: `${event.count} helpless ${noun} ${event.count === 1 ? 'is' : 'are'} left behind.`,
        category: 'battle',
        tone: 'good',
        icon: 'monsters',
        ids: [event.group_id, event.source_group_id],
        amount: event.count,
      };
    }
    case 'monster_defeated': {
      const name =
        idKind(event.monster_id) === 'monster'
          ? monsterName(event.monster_id, ctx, event.group_id)
          : entityName(event.monster_id, ctx);
      const verb = event.outcome === 'routed' ? 'is routed' : 'is slain';
      return {
        text: `${name} ${verb}.`,
        // A player's copy has no experience value, which would give away the monster's Hit Dice.
        detail:
          event.xp !== undefined && event.xp > 0
            ? `Worth ${count(event.xp, 'experience point')}.`
            : undefined,
        category: 'battle',
        tone: 'good',
        icon: 'skull',
        ids: [event.monster_id],
        ...(event.xp === undefined ? {} : { amount: event.xp }),
      };
    }
    case 'battle_ended':
      switch (event.code) {
        case 'battle.ended.victory':
          return { text: 'The party wins the battle.', category: 'battle', tone: 'good', icon: 'flag' };
        case 'battle.ended.fled':
          return { text: 'The party flees the battle.', category: 'battle', tone: 'info', icon: 'run' };
        case 'battle.ended.defeat':
          return { text: 'The party is defeated.', category: 'battle', tone: 'danger', icon: 'skull' };
        default:
          return unknownCode(event);
      }

    // Treasure and items ---------------------------------------------------------------------------------------
    case 'hoard_generated': {
      const bits: string[] = [];
      const exact = exactCoins(event.coins);
      if (exact !== undefined) bits.push(...exact);
      else if (event.coins_gp_value > 0) bits.push(`${formatGold(event.coins_gp_value)} in coin`);
      if (event.valuable_ids.length > 0) bits.push(count(event.valuable_ids.length, 'valuable'));
      if (event.magic_item_ids.length > 0) bits.push(count(event.magic_item_ids.length, 'magic item'));
      const details = [
        ...(event.treasure_types.length > 0 ? [`Treasure types: ${event.treasure_types.join(', ')}.`] : []),
        // Coins of several kinds, or of a kind other than gold, also read by their worth in gold.
        ...(exact !== undefined &&
        (exact.length > 1 || (event.coins.gp ?? 0) === 0) &&
        event.coins_gp_value > 0
          ? [`The coins are worth ${formatGold(event.coins_gp_value)}.`]
          : []),
      ];
      return {
        text: `${rolledFor(event.cache_ref)}: ${bits.length === 0 ? 'nothing' : joinList(bits)}.`,
        detail: details.length > 0 ? details.join(' ') : undefined,
        category: 'treasure',
        tone: 'info',
        icon: 'chest',
        amount: event.coins_gp_value,
      };
    }
    case 'item_readied': {
      // The event names the readied item and each item put away in `item_names`, which `describeEvents` learns first.
      const putAway = definiteItemList(event.put_away_ids, ctx);
      return {
        text: `${memberName(event.character_id, ctx)} readies ${itemName(event.item_id, ctx)}${putAway.length > 0 ? ` and puts away ${joinList(putAway)}` : ''}.`,
        category: 'item',
        tone: 'neutral',
        icon: 'dagger',
        ids: [event.character_id],
      };
    }
    case 'item_used': {
      const who = memberName(event.character_id, ctx);
      const item = itemName(event.instance_id, ctx);
      const manual = event.manual.length > 0 ? ` ${event.manual.join(' ')}` : '';
      const ids = [event.character_id, event.target_id];
      switch (event.code) {
        case 'items.potion.drunk':
          return {
            text: event.target_id
              ? `${who} gives ${memberName(event.target_id, ctx)} ${item} to drink.${manual}`
              : `${who} drinks ${item}.${manual}`,
            category: 'item',
            tone: 'info',
            icon: 'potion',
            ids,
          };
        case 'items.potion.mixed':
          return {
            text: `${event.target_id ? memberName(event.target_id, ctx) : who} mixes potions, the effects cancel out, and sickness takes hold.${manual}`,
            category: 'item',
            tone: 'bad',
            icon: 'potion',
            ids,
          };
        case 'items.scroll.read':
          return {
            text: `${who} reads ${item}, and the words fade.${manual}`,
            category: 'item',
            tone: 'info',
            icon: 'scroll',
            ids,
          };
        case 'items.scroll.cursed':
          return {
            text: `${who} reads ${item}, and a curse takes hold.${manual}`,
            category: 'item',
            tone: 'bad',
            icon: 'scroll',
            ids,
          };
        case 'items.device.activated':
          return { text: `${who} uses ${item}.${manual}`, category: 'item', tone: 'info', icon: 'wand', ids };
        // An unidentified scroll or device that the member can't use takes the round and tells the players nothing about
        // what it is (osrlib 2.19.0 and 2.20.0).
        case 'items.scroll.unusable':
          return {
            text: `${who} tries to read ${item} but can't use it.${manual}`,
            category: 'item',
            tone: 'neutral',
            icon: 'scroll',
            ids,
          };
        case 'items.scroll.misread':
          return {
            text: `${who} reads ${item} but casts nothing from it.${manual}`,
            category: 'item',
            tone: 'neutral',
            icon: 'scroll',
            ids,
          };
        case 'items.device.unusable':
          return {
            text: `${who} tries ${item}, and nothing happens.${manual}`,
            category: 'item',
            tone: 'neutral',
            icon: 'wand',
            ids,
          };
        case 'items.item.no_effect':
          return {
            text: `${who} tries ${item}, and nothing happens.${manual}`,
            category: 'item',
            tone: 'neutral',
            icon: 'star',
            ids,
          };
        default:
          return unknownCode(event);
      }
    }
    case 'item_identified': {
      const kind = unidentifiedNoun(event.template_id);
      // osrlib 2.8 states the item's display name on the event. An older event reads by its template.
      const name = nonEmpty(event.display_name) ?? templateName(event.template_id, ctx);
      const real = name === undefined ? 'something' : withArticle(name);
      return { text: `The ${kind} turns out to be ${real}.`, category: 'item', tone: 'good', icon: 'star' };
    }
    case 'curse_revealed': {
      const who = memberName(event.character_id, ctx);
      const name = ctx.items[event.instance_id] ?? templateName(event.template_id, ctx);
      const item = name?.replace(/,?\s*cursed\b/i, '').trim();
      return {
        text:
          item === undefined
            ? `Something ${who} carries is cursed and cannot be removed.`
            : `${possessive(who)} ${item} is cursed and cannot be removed.`,
        category: 'item',
        tone: 'bad',
        icon: 'warning',
        ids: [event.character_id],
      };
    }
    case 'npc_party_spawned': {
      const roster = event.npc_ids.map(
        (_id, index) => `${classLabel(event.class_ids[index] ?? '')} ${event.levels[index] ?? 1}`,
      );
      return {
        text: `A party of ${event.alignment} ${NPC_PARTY_LEVELS[event.party_kind] ?? prettifyId(event.party_kind).toLowerCase()} NPC adventurers takes the field: ${joinList(roster)}.`,
        category: 'referee',
        tone: 'info',
        icon: 'monsters',
        ids: event.npc_ids,
        amount: event.npc_ids.length,
      };
    }

    // Town, experience, time, and the session ------------------------------------------------------------------
    case 'adventure_xp_award': {
      // The share is the same for every survivor, but a retainer keeps only part of it, so it reads as the base award.
      const share = `${formatInteger(event.share)} XP`;
      const award =
        event.survivors.length === 1
          ? `The base award is ${share}.`
          : `Each of the ${count(event.survivors.length, 'survivor')} has a base award of ${share}.`;
      return {
        text: `The party earns ${formatInteger(event.monster_xp)} XP from monsters and ${formatInteger(event.treasure_xp)} XP from treasure. ${award}`,
        category: 'xp',
        tone: 'good',
        icon: 'star',
        ids: event.survivors,
        amount: event.share,
      };
    }
    case 'treasure_sold':
      return {
        // An event from before osrlib 2.12 names no piece.
        text: `${memberName(event.character_id, ctx)} sells ${
          Object.keys(event.item_names ?? {}).length > 0
            ? goodsText(event.instance_ids, null, 0, ctx)
            : countA(event.instance_ids.length, 'valuable')
        } for ${formatGold(event.gp_value)}.`,
        category: 'town',
        tone: 'good',
        icon: 'coins',
        ids: [event.character_id],
        amount: event.gp_value,
      };
    case 'coins_exchanged': {
      const who = memberName(event.character_id, ctx);
      const same = coinsPhrase(event.given) === coinsPhrase(event.received);
      return {
        text: same
          ? `${possessive(who)} exchange changes nothing.`
          : `${who} exchanges ${coinsPhrase(event.given)} for ${coinsPhrase(event.received)}.`,
        category: 'town',
        tone: 'info',
        icon: 'coins',
        ids: [event.character_id],
      };
    }
    case 'carrying_treasure_set':
      return {
        text: event.carrying
          ? `${memberName(event.character_id, ctx)} is now carrying a significant amount of treasure.`
          : `${memberName(event.character_id, ctx)} is no longer carrying a significant amount of treasure.`,
        category: 'item',
        tone: 'neutral',
        icon: 'coins',
        ids: [event.character_id],
      };
    case 'healing_purchased': {
      const who = memberName(event.character_id, ctx);
      const service = healingServiceLabel(event.service).toLowerCase();
      return {
        text: `${who} buys ${service} at the temple for ${formatGold(event.cost_gp)}.${paymentText(event, ctx)}`,
        category: 'town',
        tone: 'info',
        icon: 'heart',
        ids: [event.character_id],
        amount: event.cost_gp,
      };
    }
    case 'flag_set': {
      const info = ctx.flags?.[event.key];
      const uses = [
        ...(info && info.setBy.length > 0 ? [`Can be set by ${namedParts(info.setBy)}.`] : []),
        ...(info && info.readBy.length > 0 ? [`Checked by ${namedParts(info.readBy)}.`] : []),
      ];
      return {
        // The event doesn't say whether a trigger or the referee set the flag, so the line names neither.
        text: `The flag ${flagName(event.key)} is now ${flagValueText(event.value)}.`,
        detail: uses.length > 0 ? uses.join(' ') : undefined,
        category: 'referee',
        tone: 'info',
        icon: 'flag',
      };
    }
    case 'monsters_spawned': {
      // bxapi states the template's display names. An event from before osrlib 2.7 has empty names, so it reads by
      // what the context knows of the monsters, or by the template's ID.
      const known = ctx.monsters[event.monster_ids[0] ?? ''];
      const label = nonEmpty(event.display_name) ?? known?.label ?? templateLabel(event.template_id);
      const plural =
        (nonEmpty(event.display_name) !== undefined
          ? nonEmpty(event.display_name_plural)
          : known?.labelPlural) ?? pluralize(label);
      const n = event.monster_ids.length;
      return {
        text: `The referee spawns ${countedLabel(label, plural, n)}.`,
        category: 'referee',
        tone: 'info',
        icon: 'monsters',
        ids: event.monster_ids,
        amount: n,
      };
    }
    case 'xp_awarded': {
      const who = memberName(event.character_id, ctx);
      // `gained` is what the character really gained. An event from before osrlib 2.7 has no `gained`, so it
      // reports the adjusted award.
      const gained = typeof event.gained === 'number' ? event.gained : event.modified_award;
      const clamped = typeof event.gained === 'number' && event.clamped === true;
      const parts = [
        ...(event.award !== event.modified_award
          ? [`Base award ${formatInteger(event.award)}, adjusted to ${formatInteger(event.modified_award)}.`]
          : []),
        ...(clamped ? [LEVEL_LIMIT] : []),
        ...(event.xp_share_pct == null ? [] : [`${who} keeps ${event.xp_share_pct}% of each award.`]),
      ];
      return {
        text: clamped
          ? `${who} gains ${formatInteger(gained)} of the ${formatInteger(event.modified_award)} XP awarded.`
          : `${who} gains ${formatInteger(gained)} XP.`,
        detail: parts.length > 0 ? parts.join(' ') : undefined,
        category: 'xp',
        tone: 'good',
        icon: 'star',
        ids: [event.character_id],
        amount: gained,
      };
    }
    case 'leveled_up': {
      const who = memberName(event.character_id, ctx);
      const title = event.title ? ` ${who} earns the title ${event.title}.` : '';
      const detailParts: string[] = [];
      if (event.hp_roll !== null && event.hp_roll !== undefined)
        detailParts.push(
          `Hit die rolled ${event.hp_roll}${event.con_applied ? ', adjusted for Constitution' : ''}.`,
        );
      else detailParts.push('This level adds a flat number of hit points.');
      return {
        text: `${who} reaches level ${event.level_after} and gains ${count(event.hp_gained, 'hit point')}.${title}`,
        detail: detailParts.join(' '),
        category: 'xp',
        tone: 'good',
        icon: 'level',
        ids: [event.character_id],
        amount: event.level_after,
      };
    }
    case 'time_advanced':
      return {
        text: `The referee moves the clock forward ${durationPhrase(event.n, normalizeUnit(event.unit))}.`,
        detail: clockNowText(event.rounds_total, ctx),
        category: 'time',
        tone: 'info',
        icon: 'clock',
        amount: event.n,
      };
    case 'game_over':
      return {
        text: event.cause === 'party_fallen' ? 'The party has fallen.' : 'The game is over.',
        category: 'system',
        tone: 'danger',
        icon: event.cause === 'party_fallen' ? 'skull' : 'info',
      };
    case 'dice_rolled':
      return {
        text: `The referee rolls ${formatDice(event.expression)} and gets ${event.total}.`,
        detail: formatDiceTotal(event.expression, event.rolls, event.total),
        category: 'referee',
        tone: 'info',
        icon: 'dice',
        amount: event.total,
      };
    case 'trigger_fired':
      return {
        text: spoken(
          `Trigger fired: ${event.name?.trim() || (ctx.triggers?.[event.trigger_id] ?? triggerTitle({ id: event.trigger_id }))}.`,
          event.speaker,
          event.narrative,
        ),
        category: 'referee',
        tone: 'info',
        icon: 'flag',
      };
    case 'journal_entry_added':
      return {
        text: event.speaker?.trim()
          ? spoken('Journal entry:', event.speaker, event.text)
          : `Journal entry: ${event.text}`,
        detail: `Written ${atClockText(event.rounds, ctx)}.`,
        category: 'journal',
        tone: 'info',
        icon: 'journal',
      };
    case 'note_recorded':
      return { text: `Referee note: ${event.text}`, category: 'referee', tone: 'info', icon: 'journal' };
    case 'quest_activated':
      return {
        text: spoken(`New quest: ${event.name}.`, event.speaker, event.narrative),
        category: 'quest',
        tone: 'info',
        icon: 'quest',
      };
    case 'objective_revealed': {
      const quest = event.quest_name || prettifyId(event.quest_id);
      const objective = event.name || prettifyId(event.objective_id);
      return {
        text: spoken(`New objective in ${quest}: ${objective}.`, event.speaker, event.narrative),
        category: 'quest',
        tone: 'info',
        icon: 'quest',
      };
    }
    case 'objective_completed': {
      const quest = event.quest_name || prettifyId(event.quest_id);
      const objective = event.name || prettifyId(event.objective_id);
      return {
        text: spoken(`Objective completed in ${quest}: ${objective}.`, event.speaker, event.narrative),
        category: 'quest',
        tone: 'good',
        icon: 'quest',
      };
    }
    case 'quest_completed':
      return {
        text: spokenBelow(`${event.name} is complete.`, event.speaker, event.narrative),
        category: 'quest',
        tone: 'good',
        icon: 'quest',
      };
    case 'quest_failed':
      return {
        text: spoken(`Quest failed: ${event.name}.`, event.speaker, event.narrative),
        category: 'quest',
        tone: 'danger',
        icon: 'quest',
      };
    case 'adventure_completed':
      // The Victory screen shows the closing words.
      return {
        text: 'The party wins the adventure.',
        category: 'quest',
        tone: 'good',
        icon: 'star',
      };
    // New in osrlib 2.18.0: a mirror image, a parley in a fixed stance, and three referee events.
    case 'mirror_image_destroyed': {
      const target = entityName(event.target_id, ctx);
      return {
        text: event.attacker_id
          ? `${capitalizeFirst(entityName(event.attacker_id, ctx))} strikes one of ${possessive(target)} mirror images, and it vanishes.`
          : `One of ${possessive(target)} mirror images vanishes.`,
        category: 'battle',
        tone: 'info',
        icon: 'spell',
        ids: [event.target_id, event.attacker_id],
      };
    }
    case 'parley_unanswered': {
      // The stance is fixed, so the talk changes nothing. The entry's stance, when it recorded one, says how they stay.
      const audience = encounterAudience(ctx);
      const answer =
        ctx.stance === undefined ? "won't listen" : stanceAnswer(ctx.stance, false, audience.plural);
      return {
        text: `${capitalizeFirst(memberName(event.character_id, ctx))} talks to ${audience.text}, who ${answer}.`,
        category: 'encounter',
        tone: 'neutral',
        icon: 'monsters',
        ids: [event.character_id],
      };
    }
    case 'hit_effect_due': {
      const attack = event.attack_name.trim().toLowerCase();
      const blow = attack === '' || attack === 'weapon' ? 'hit' : attack;
      // The event names no group, so a curse names the monster's kind as a group: "the sprites'" (spec F-38).
      const kind = ctx.monsters[event.monster_id];
      if (attack === 'curse' && kind !== undefined) {
        // A named monster's curse is its own: "Mag Corrie's curse", not "the Mag Corries' curse". A label with its
        // own "the" names one creature too: "the warden's curse".
        const owner =
          isProperLabel(kind.label) || isDefiniteLabel(kind.label)
            ? possessive(creatureByLabel(kind.label))
            : `the ${possessive(kind.labelPlural ?? pluralize(kind.label), true)}`;
        return {
          text: `Ruling due: ${entityName(event.target_id, ctx)} fails to resist ${owner} curse.`,
          category: 'referee',
          tone: 'danger',
          icon: 'dice',
          ids: [event.target_id],
        };
      }
      return {
        text: `Ruling due: ${possessive(entityName(event.monster_id, ctx))} ${blow} on ${entityName(event.target_id, ctx)} carries ${prettifyId(event.effect).toLowerCase()}.`,
        category: 'referee',
        tone: 'danger',
        icon: 'dice',
        ids: [event.target_id],
      };
    }
    case 'area_resolved': {
      const [dungeonId, level, place] = event.area_ref.split(':');
      const name = place === undefined ? undefined : knownAreaName(place, ctx, dungeonId, Number(level));
      return {
        text: `The referee clears ${name === undefined ? 'a room' : refereeAreaInSentence(name)} of its monsters.`,
        category: 'referee',
        tone: 'info',
        icon: 'monsters',
      };
    }
    case 'hidden_state_set': {
      const thing = hiddenThing(event.ref, event.kind, ctx);
      return {
        text: event.found ? `The referee reveals ${thing}.` : `The referee hides ${thing} again.`,
        category: 'referee',
        tone: 'info',
        icon: 'search',
      };
    }
    case 'items_removed': {
      // A payment by value comes back with change (osrlib 2.18.0), and a use's price can have items too (osrlib 2.38.0).
      // Any other removal has no change.
      const change = exactCoins(event.change);
      const price = paysForUse(event, entry);
      const coins = exactCoins(event.coins) !== undefined || event.coins_gp_value > 0;
      const verb = change !== undefined || (price && coins) ? 'pays' : price ? 'gives' : 'loses';
      const back = change === undefined ? '' : ` and gets ${joinList(change)} in change`;
      return {
        text: `${memberName(event.character_id, ctx)} ${verb} ${goodsText(event.item_ids, event.coins, event.coins_gp_value, ctx)}${back}.`,
        category: 'item',
        tone: price ? 'neutral' : 'bad',
        icon: 'chest',
        ids: [event.character_id],
        amount: event.coins_gp_value > 0 ? event.coins_gp_value : undefined,
      };
    }
    // New in osrlib 2.19.0 to 2.21.0: a waking, a disguise ending, sunlight, a joint spell, and two referee events.
    case 'sleeper_woken':
      return {
        text: `${capitalizeFirst(entityName(event.waker_id, ctx))} shakes ${entityName(event.sleeper_id, ctx)} awake.`,
        category: 'battle',
        tone: 'good',
        icon: 'party',
        ids: [event.waker_id, event.sleeper_id],
      };
    case 'monster_revealed': {
      // The events before this one name the creature as it appeared, so the line names it that way first.
      const seen = entityName(event.monster_id, ctx);
      const truly = event.display_name.trim();
      return {
        text:
          truly === ''
            ? `${capitalizeFirst(seen)} reverts to its true form.`
            : `${capitalizeFirst(seen)} reverts to its true form: ${creatureByLabel(truly)}.`,
        category: 'battle',
        tone: 'info',
        icon: 'monsters',
        ids: [event.monster_id, event.group_id],
      };
    }
    case 'monster_disintegrated':
      return {
        text: `${capitalizeFirst(entityName(event.monster_id, ctx))} crumbles to dust in the sunlight.`,
        category: 'battle',
        tone: 'good',
        icon: 'monsters',
        ids: [event.monster_id, event.group_id],
      };
    case 'joint_spell': {
      const n = event.caster_ids.length;
      const of = event.count ?? n;
      const target = entityName(event.target_id, ctx);
      const plural = pluralNoun(event.label, event.label_plural);
      const text =
        event.label === ''
          ? `${n} monsters curse ${target} together.`
          : n >= of
            ? `The ${of} ${plural} curse ${target} together.`
            : `${n} of the ${of} ${plural} curse ${target} together.`;
      return {
        text,
        category: 'battle',
        tone: 'bad',
        icon: 'spell',
        ids: [event.target_id, event.group_id, ...event.caster_ids],
      };
    }
    case 'group_morale_set': {
      const group = possessive(groupName(event.group_id, ctx), isPluralGroup(event.group_id, ctx));
      return {
        text:
          event.score === null
            ? `The referee clears the ruling on ${group} morale.`
            : `The referee sets ${group} morale to ${event.score}.`,
        category: 'referee',
        tone: 'info',
        icon: 'monsters',
        ids: [event.group_id],
      };
    }
    case 'dawn_dusk':
      return {
        text: event.code === 'session.time.dawn' ? 'Dawn breaks.' : 'Dusk falls.',
        detail: `${clockText(event.rounds_total, ctx)}.`,
        category: 'referee',
        tone: 'info',
        icon: 'clock',
      };
    // New in osrlib 2.29.0: a feature the party works, a parley's answer, and a count of turns for the referee.
    case 'feature_used':
      // The entry's heading names the act by its label, so the line is the author's success text alone, and a use
      // without one has no line (`describeEvents` leaves it out).
      return {
        text: nonEmpty(event.narrative) ?? '',
        category: 'exploration',
        tone: 'info',
        icon: 'info',
      };
    case 'parley_answered': {
      const audience = encounterAudience(ctx);
      const tone: EventTone =
        event.stance === 'attacks' || event.stance === 'hostile'
          ? 'danger'
          : event.stance === 'friendly'
            ? 'good'
            : 'info';
      return {
        text: `${capitalizeFirst(memberName(event.character_id, ctx))} talks to ${audience.text}, who ${stanceAnswer(event.stance, event.changed, audience.plural)}.`,
        category: 'encounter',
        tone,
        icon: 'monsters',
        ids: [event.character_id],
      };
    }
    case 'time_elapsed': {
      const n = event.turns * event.occurrence;
      const passed = n === 1 ? '1 turn has passed' : `${formatInteger(n)} turns have passed`;
      const since = event.since_flag == null ? 'play began' : `${flagName(event.since_flag)} was set`;
      const details: string[] = [];
      if (event.missed_for === 'once') details.push('The party missed this one-time event.');
      if (event.missed_for === 'repeating') details.push('The party missed this repeating event.');
      if (event.occurrence > 1) details.push(`The count repeats every ${count(event.turns, 'turn')}.`);
      const entryRounds = ctx.entryRounds;
      if (
        entryRounds != null &&
        event.rounds_total < entryRounds &&
        clockText(event.rounds_total, ctx) !== clockText(entryRounds, ctx)
      )
        details.push(
          `${n === 1 ? '1 turn had passed' : `${formatInteger(n)} turns had passed`} ${atClockText(event.rounds_total, ctx)}.`,
        );
      return {
        text: `${passed} since ${since}.`,
        detail: details.length > 0 ? details.join(' ') : undefined,
        category: 'referee',
        tone: 'info',
        icon: 'clock',
      };
    }
    // Retainers, companions, and normal humans, and anyone who joins or leaves the party ----------------------------
    case 'member_added':
    case 'member_removed':
    case 'applicants_found':
    case 'class_chosen':
    case 'command_held':
    case 'control_changed':
    case 'declaration_dropped':
    case 'hiring_reaction_rolled':
    case 'ill_will_changed':
    case 'loyalty_changed':
    case 'loyalty_checked':
    case 'member_kind_changed':
    case 'offer_answered':
    case 'reputation_changed':
    case 'retainer_hired':
    case 'retainer_paid':
    case 'retainer_set':
    case 'retainers_settled':
    case 'treasure_share_due':
    case 'wage_paid':
      return describePeople(event, entry, ctx);
    // New in osrlib 2.37.0.
    case 'encounter_round_passed':
      // The mood is a badge on the encounter, so the line leaves out the event's `stance`.
      return { text: 'A round passes.', category: 'encounter', tone: 'neutral', icon: 'clock' };
    case 'hazard_applied': {
      // The events after this one say what the hazard did to whom. `describeEvents` skips a hazard whose author wrote
      // nothing, and a direct call reads as the code's words.
      const narrative = nonEmpty(event.narrative);
      if (narrative === undefined) return unknownCode(event);
      return {
        text: narrative,
        category: 'exploration',
        tone: 'danger',
        icon: 'trap',
        ids: event.character_ids,
      };
    }
    case 'lasting_modifier': {
      const who = memberName(event.character_id, ctx);
      const what = capitalizeFirst(nonEmpty(event.label) ?? 'a lasting effect');
      const base = {
        category: 'exploration',
        tone: 'neutral',
        icon: 'spell',
        ids: [event.character_id],
      } as const;
      switch (event.code) {
        case 'party.modifier.laid':
          return { ...base, text: `${what} falls on ${who}.` };
        case 'party.modifier.lifted':
          return { ...base, text: `${what} is lifted from ${who}.` };
        case 'party.modifier.expired':
          return { ...base, text: `${what} on ${who} ends.` };
        default:
          return unknownCode(event);
      }
    }
    case 'recruit_rolled':
      return {
        text: 'The party spends a day finding a new character.',
        detail: Object.entries(event.ability_rolls.scores)
          .map(([ability, score]) => `${abilityLabel(ability, 'short')} ${score}`)
          .join(', '),
        category: 'system',
        tone: 'info',
        icon: 'party',
      };
    case 'rest_ended': {
      const after = event.days === 0 ? '' : ` after ${count(event.days, 'day')}`;
      const until =
        ctx.startHour == null
          ? `for ${count(event.days, 'day')}`
          : `until ${formatGameClock(event.rounds_total, { startHour: ctx.startHour })}`;
      const text = {
        completed: `The party rests ${until}.`,
        interrupted: `The party's rest ends early${after}.`,
        death: `A death ends the party's rest${after}.`,
        changed: `The party's rest ends${after}.`,
        food: `The party's food runs out, and its rest ends${after}.`,
        water: `The party's water runs out, and its rest ends${after}.`,
      }[event.reason];
      return {
        text,
        category: 'exploration',
        tone: event.reason === 'completed' ? 'good' : event.reason === 'changed' ? 'neutral' : 'bad',
        icon: 'rest',
      };
    }
    // New in osrlib 3.0.0 to 4.0.0: travel on a map, adventures that a party leaves and resumes, and approaching groups.
    case 'adventure_left':
      return { text: 'The party leaves the adventure.', category: 'system', tone: 'info', icon: 'step' };
    case 'adventure_resumed': {
      const away = formatElapsed(event.rounds_away);
      return {
        text:
          away === null
            ? 'The party resumes the adventure.'
            : `The party resumes the adventure after ${away}.`,
        category: 'system',
        tone: 'info',
        icon: 'step',
      };
    }
    case 'hex_entered': {
      const name = nonEmpty(ctx.hexTowns?.[event.at])?.trim() ?? nonEmpty(event.name)?.trim();
      return {
        text:
          name === undefined
            ? `The party reaches ${terrainPhrase(event.terrain)}.`
            : `The party reaches ${nameInSentence(name)}.`,
        detail: `Hex ${event.at} on the party's map${name === undefined ? '' : `, ${terrainPhrase(event.terrain)}`}.`,
        category: 'movement',
        tone: 'neutral',
        icon: 'step',
      };
    }
    case 'hex_reached': {
      const lost = event.reckoned != null && event.reckoned !== event.at;
      return {
        text: lost
          ? `The party is in hex ${event.at} but thinks it's in hex ${event.reckoned}.`
          : `The party is in hex ${event.at}.`,
        category: 'referee',
        tone: lost ? 'bad' : 'info',
        icon: 'step',
      };
    }
    case 'march_ended': {
      const marched = formatElapsed(event.rounds);
      const detail = marched === null ? undefined : `The march lasts ${marched}.`;
      const base = { detail, category: 'movement', icon: 'step' } as const;
      switch (event.code) {
        case 'travel.march.arrived':
          return {
            ...base,
            text:
              event.rounds === 0
                ? 'The party crosses into the next hex.'
                : `The party heads ${event.direction}.`,
            tone: 'neutral',
          };
        case 'travel.march.spent':
          return {
            ...base,
            text: `The day's march ${event.direction} ends short of the next hex.`,
            tone: 'neutral',
          };
        case 'travel.march.stopped':
          return {
            ...base,
            text:
              event.rounds === 0
                ? 'The march ends before the party moves.'
                : `The party breaks off its march ${event.direction}.`,
            tone: 'bad',
          };
        default:
          return unknownCode(event);
      }
    }
    case 'bearings_found':
      return {
        text: BEARINGS[event.reason] ?? 'The party finds its bearings.',
        detail:
          event.at === event.reckoned
            ? undefined
            : `Hex ${event.at} replaces hex ${event.reckoned} on the map.`,
        category: 'exploration',
        tone: 'good',
        icon: 'info',
      };
    case 'foraging': {
      const found = event.code === 'travel.foraging.found';
      return {
        text: found ? 'The party finds food.' : 'The party forages but finds no food.',
        detail: `Foraging roll · ${event.roll}`,
        category: 'exploration',
        tone: found ? 'good' : 'neutral',
        icon: 'food',
      };
    }
    case 'rest_owed': {
      const owed = event.code === 'travel.rest.owed';
      return {
        text: owed ? 'The party needs a full day of rest.' : 'The party rests for a full day.',
        category: 'exploration',
        tone: owed ? 'bad' : 'good',
        icon: 'rest',
      };
    }
    case 'flight': {
      const { direction } = event;
      const base = { detail: `Day ${event.day} of the flight.`, category: 'encounter', icon: 'run' } as const;
      switch (event.code) {
        case 'encounter.flight.caught':
          return {
            ...base,
            text:
              direction == null
                ? 'The pursuers catch the party.'
                : `The pursuers catch the party as it flees ${direction}.`,
            tone: 'danger',
          };
        case 'encounter.flight.pursued':
          return {
            ...base,
            text:
              direction == null
                ? 'The pursuit continues.'
                : `The party flees ${direction}, but the pursuit continues.`,
            tone: 'bad',
          };
        case 'encounter.flight.sheltered': {
          const town = shelterTown(event, entry, ctx);
          return {
            ...base,
            text:
              direction == null
                ? `The party escapes pursuit at ${town}.`
                : `The party flees ${direction} and escapes pursuit at ${town}.`,
            tone: 'good',
          };
        }
        default:
          return unknownCode(event);
      }
    }
    case 'group_approached': {
      const who = groupName(event.group_id, ctx);
      return {
        text: `${capitalizeFirst(who)} ${groupIsPlural(event.group_id, ctx) ? 'are' : 'is'} ${formatFeet(event.distance_feet)} from where the party formed up.`,
        category: 'battle',
        tone: 'neutral',
        icon: 'arrow',
        ids: [event.group_id],
        amount: event.distance_feet,
      };
    }
    case 'course_rolled': {
      const base = {
        detail: `Course roll · ${event.roll}. Losing direction · ${event.chance} in 6.`,
        category: 'referee',
        icon: 'dice',
      } as const;
      if (event.code === 'travel.course.kept')
        return { ...base, text: 'The party stays on course.', tone: 'info' };
      const side = event.veer < 0 ? 'left' : 'right';
      return { ...base, text: `The course roll calls for a turn to the ${side}.`, tone: 'bad' };
    }
    case 'encounter_check': {
      const rolled = `${event.roll == null ? 'No roll' : `Encounter roll · ${event.roll}`}. Chance · ${event.chance} in 6.`;
      const absent = nonEmpty(event.absent_row);
      return {
        text: event.encounter
          ? `The party meets a wandering group in hex ${event.at}.`
          : `No wandering group appears in hex ${event.at}.`,
        detail: absent === undefined ? rolled : `${rolled} The condition for “${absent}” fails.`,
        category: 'referee',
        tone: event.encounter ? 'danger' : 'info',
        icon: 'dice',
      };
    }
    case 'evasion_rolled':
      return {
        text: event.escaped ? 'The party evades pursuit.' : 'The party fails to evade pursuit.',
        detail: event.roll == null ? 'No roll.' : `Evasion roll · ${event.roll}`,
        category: 'referee',
        tone: event.escaped ? 'good' : 'danger',
        icon: 'dice',
      };
    case 'flight_rolled':
      return {
        // The party can turn aside from what the die says, so only the `flight` event says which way it went.
        text: `The flight roll points ${HEADINGS[event.heading - 1] ?? 'the way'}.`,
        detail:
          event.catch_up == null
            ? `Direction roll · ${event.heading}`
            : `Direction roll · ${event.heading}. Pursuit roll · ${event.catch_up}.`,
        category: 'referee',
        tone: 'info',
        icon: 'dice',
      };
    default: {
      const unreachable: never = event;
      return { text: fallbackEventText(unreachable), category: 'system', tone: 'neutral', icon: 'info' };
    }
  }
}

/**
 * What a new battlefield means for a fight that is under way, or `null` when it says nothing new. The board shows the
 * battlefield, and a battle that starts on it has its own line. A fight on a hex that began by range moves to it, and a
 * referee can lay it out again before the first round. The event doesn't tell the two apart, and the mode does.
 */
function battlefieldSentence(
  event: Extract<GameEvent, { event_type: 'battlefield_set' }>,
  ctx: TextContext,
  entry: ReadonlyArray<GameEvent | LooseEvent>,
): string | null {
  const { modeChange } = ctx;
  if (entry.some((other) => other.event_type === 'battle_started')) return null;
  if (modeChange?.from === 'battle' && modeChange.to === 'tactical') {
    if (event.code === 'tactical.field.open') return 'The fight continues on open ground.';
    if (event.code === 'tactical.field.supplied') return "The fight continues on the referee's field.";
    return null;
  }
  return modeChange === undefined && event.code === 'tactical.field.supplied'
    ? 'The referee lays out the battlefield again.'
    : null;
}

/** The directions that a flight roll of 1 to 6 points, clockwise from north. */
const HEADINGS = ['north', 'northeast', 'southeast', 'south', 'southwest', 'northwest'] as const;

/** The name of the one town that a feed entry recorded, or `undefined` when it recorded none or several. */
function onlyTown(ctx: TextContext): string | undefined {
  const names = new Set(Object.values(ctx.hexTowns ?? {}));
  return names.size === 1 ? nonEmpty([...names][0])?.trim() : undefined;
}

/**
 * The town that sheltered a party in flight, by the name that the feed entry recorded for the last hex that the party
 * reached before the event. A party that left no hex was in the entry's only town all along.
 */
function shelterTown(
  event: GameEvent,
  entry: ReadonlyArray<GameEvent | LooseEvent>,
  ctx: TextContext,
): string {
  const at = entry.findIndex((other) => other === event);
  const [reached] = (entry.slice(0, Math.max(at, 0)) as readonly GameEvent[])
    .flatMap((other) => (other.event_type === 'hex_entered' ? [other.at] : []))
    .slice(-1);
  const name = reached === undefined ? onlyTown(ctx) : nonEmpty(ctx.hexTowns?.[reached])?.trim();
  return name ?? 'a town';
}

/** The rolls that surprise a side, after its roll: `. Surprise on 1 to 2.` An event that states none adds nothing. */
function surpriseRange(threshold: number | null | undefined): string {
  if (threshold == null || threshold < 1) return '';
  return threshold === 1 ? '. Surprise on 1.' : `. Surprise on 1 to ${threshold}.`;
}

/** How the party divides the coins that it takes. */
const COIN_SHARES = 'The party shares the coins. Any odd coins go to the front of the marching order.';

/** How the party found its bearings, by the reason the game gives. */
const BEARINGS: Record<string, string> = {
  town: 'The party finds its bearings at a town.',
  landmark: 'A landmark gives the party its bearings.',
  guide: 'A guide gives the party its bearings.',
  place: 'The party recognizes the place and finds its bearings.',
  chart: 'The party corrects its map to match the land.',
  arrival: 'The party finds its bearings.',
  fall: 'The map shows where the party fell.',
};

/** How a group's stance reads after "who" or the group's name, plural and singular, by whether it changed. */
const STANCE_ANSWERS: Record<string, { changed: [string, string]; same: [string, string] }> = {
  attacks: { changed: ['attack', 'attacks'], same: ['attack', 'attacks'] },
  hostile: { changed: ['turn hostile', 'turns hostile'], same: ['stay hostile', 'stays hostile'] },
  uncertain: {
    changed: ['now seem uncertain', 'now seems uncertain'],
    same: ['still seem uncertain', 'still seems uncertain'],
  },
  indifferent: {
    changed: ['lose interest in the party', 'loses interest in the party'],
    same: ['still take no interest in the party', 'still takes no interest in the party'],
  },
  friendly: {
    changed: ['warm to the party', 'warms to the party'],
    same: ['stay friendly', 'stays friendly'],
  },
};

/**
 * A group's answer to the party, such as "turn hostile" or "still seems uncertain", from its new stance,
 * whether the stance changed, and whether the group is more than one creature.
 */
function stanceAnswer(stance: string, changed: boolean, plural: boolean): string {
  const answers = Object.hasOwn(STANCE_ANSWERS, stance) ? STANCE_ANSWERS[stance] : undefined;
  if (answers === undefined) return `${plural ? 'seem' : 'seems'} ${prettifyId(stance).toLowerCase()}`;
  const [many, one] = changed ? answers.changed : answers.same;
  return plural ? many : one;
}

/** What stops a move on the grid, by the `problem` of a `combatant_blocked` event, as a verb phrase. */
const BLOCKED_MOVES: Record<string, string> = {
  occupied: 'bumps into something unseen and stops',
  out_of_bounds: "can't go any farther that way and stops",
  blocked: 'runs into solid rock and stops',
  wall: 'walks into a wall and stops',
  cut_corner: 'runs into a corner and stops',
};

const TURNING_OUTCOMES: Record<string, string> = {
  turn: 'turned',
  destroy: 'destroyed',
  fail: 'not turned',
  unaffected: 'not undead',
};

function countA(n: number, noun: string): string {
  return n === 1 ? withArticle(noun) : count(n, noun);
}

/** Some of a group's kind, as the subject of a sentence: "One of the goblins", or "3 of the goblins". */
export function splitSubject(label: string, plural: string | null | undefined, count: number): string {
  return `${count === 1 ? 'One' : count} of the ${pluralNoun(label, plural)}`;
}

/**
 * Whether a group that flees gets away with nothing seen between the two. A group with a morale of 2 never fights and
 * leaves at once. A group whose morale breaks moves before it gets away, but when the party can't see it, the players
 * get no event of the move. So the events don't tell the two causes apart, and a sentence can't name one.
 *
 * @param event - The `monster_fled` event.
 * @param next - The event after it.
 */
export function escapesAtOnce(
  event: GameEvent | LooseEvent,
  next: GameEvent | LooseEvent | undefined,
): boolean {
  return (
    event.event_type === 'monster_fled' &&
    next?.event_type === 'monster_escaped' &&
    next.group_id === event.group_id
  );
}

function groupIsPlural(groupId: string, ctx: TextContext): boolean {
  const known = ctx.groups[groupId];
  return known === undefined || groupNameIsPlural(known);
}

/**
 * Who starts a chase: "The goblins give chase." The event names nobody, and of several groups some can stay behind, so
 * only a company of one group has its name here.
 */
function pursuitSentence(ctx: TextContext): string {
  return groupsInPlay(ctx).length === 1
    ? groupSentence(ctx, 'give chase', 'gives chase')
    : 'The pursuit begins.';
}

/** A sentence about the company the party faces, with the verb phrase that agrees with it: "The goblins give chase." */
function groupSentence(ctx: TextContext, plural: string, singular: string): string {
  return `${capitalizeFirst(audienceClause(ctx, plural, singular))}.`;
}

/**
 * The one creature an encounter starts with, by the name a group takes: "the goblin", "Mag Corrie", or "the warden".
 */
function soleCreature(event: { monster_name: string; group_labels?: readonly string[] }): string {
  const label = event.group_labels?.[0] ?? event.monster_name;
  if (isProperLabel(label) || isDefiniteLabel(label)) return creatureByLabel(label);
  return `the ${label}`;
}

/**
 * Groups as list items, in the order they first appear. Groups of one common label read as one counted phrase, as
 * the party meets "2 giant rats" and not "a giant rat and a giant rat". A proper name is one creature and never
 * merges.
 */
export function countedGroups(
  groups: ReadonlyArray<{ label: string; labelPlural: string | undefined; count: number }>,
): string[] {
  const merged: { label: string; labelPlural: string | undefined; count: number }[] = [];
  for (const group of groups) {
    const same = isProperLabel(group.label) ? undefined : merged.find((item) => item.label === group.label);
    if (same === undefined) merged.push({ ...group });
    else same.count += group.count;
  }
  return merged.map((group) => countedLabel(group.label, group.labelPlural, group.count));
}

/**
 * Who the party meets when an encounter starts: "Mag Corrie and Mag's bodyguard", "2 goblins and a hobgoblin".
 * An event from osrlib 2.7 or later names each group. An older event names only the first group and counts every
 * monster, so the text lists each group the context knows, when their sizes add up to the event's count.
 * Otherwise it reads the event alone, and a proper name with company reads "Mag Corrie and 2 others".
 */
function encounterCompany(
  event: {
    monster_name: string;
    monster_name_plural?: string;
    count: number;
    group_labels?: readonly string[];
    group_labels_plural?: readonly string[];
    group_counts?: readonly number[];
  },
  ctx: TextContext,
): string {
  const labels = event.group_labels ?? [];
  if (labels.length > 0 && labels.length === (event.group_counts ?? []).length) {
    return joinList(
      countedGroups(
        labels.map((label, index) => ({
          label,
          labelPlural: event.group_labels_plural?.[index],
          count: event.group_counts?.[index] ?? 1,
        })),
      ),
    );
  }
  const groups = Object.values(ctx.groups).filter((group) => group.count !== undefined && group.count > 0);
  const total = groups.reduce((sum, group) => sum + (group.count ?? 0), 0);
  if (groups.length > 0 && total === event.count) {
    return joinList(
      countedGroups(
        groups.map((group) => ({
          label: group.label,
          labelPlural: group.labelPlural,
          count: group.count ?? 1,
        })),
      ),
    );
  }
  if (isProperLabel(event.monster_name)) {
    const others = event.count - 1;
    return others <= 0 ? event.monster_name : `${event.monster_name} and ${count(others, 'other')}`;
  }
  return countedLabel(event.monster_name, event.monster_name_plural, event.count);
}

function normalizeUnit(unit: string): 'round' | 'turn' | 'day' {
  return unit === 'turn' || unit === 'day' ? unit : 'round';
}

/** The start of a rolled-treasure line, such as "The referee rolls treasure for the chapel altar". */
function rolledFor(ref: string): string {
  return /^cache-\d+$/.test(ref)
    ? 'The referee rolls treasure'
    : `The referee rolls treasure for the ${prettifyId(ref)}`;
}

/** The name of an item template from the context or the built-in catalog, or undefined when nothing names it. */
function templateName(templateId: string, ctx: TextContext): string | undefined {
  return ctx.items[templateId] ?? magicItemTemplateName(templateId);
}

const UNIDENTIFIED_NOUNS: Record<string, string> = {
  armour: 'suit of armour',
  misc: 'magic item',
  potion: 'potion',
  ring: 'ring',
  rod: 'rod',
  staff: 'staff',
  wand: 'wand',
  scroll: 'scroll',
  sword: 'sword',
  weapon: 'weapon',
};

/** What a party sees before an item is identified: `potion`, `scroll`, `magic item`. */
function unidentifiedNoun(templateId: string): string {
  const category = magicItemCategory(templateId);
  return category ? (UNIDENTIFIED_NOUNS[category] ?? 'magic item') : 'magic item';
}

function templateLabel(templateId: string): string {
  return lowerFirst(prettifyId(templateId));
}

function nonEmpty(text: string | null | undefined): string | undefined {
  return typeof text === 'string' && text.trim() !== '' ? text : undefined;
}

/**
 * How the party reached a level or a dungeon, by the event's `via`, as the start of a sentence that a preposition
 * and the place follow: `The party descends`, `A trap sends the party`. A `via` with no words of its own, such as
 * `entrance`, gives `undefined`, and the caller words a plain entry.
 */
function movedBy(via: string): string | undefined {
  switch (via) {
    case 'stairs_down':
      return 'The party descends';
    case 'stairs_up':
      return 'The party climbs';
    case 'trapdoor':
      return 'The party goes through a trapdoor';
    case 'chute':
      return 'The party slides down a chute';
    case 'passage':
      return 'The party takes a passage';
    case 'trap':
      return 'A trap sends the party';
    case 'placed':
      return 'The party is moved';
    default:
      return undefined;
  }
}

function describeLocation(
  event: Extract<GameEvent, { event_type: 'location_entered' }>,
  ctx: TextContext,
): Parts {
  const level = event.level_number;
  const via = event.via ?? '';
  // Since osrlib 2.12, a level or dungeon entry names the dungeon. An older event, or a dungeon with no name, reads
  // the name the context has.
  const enteredDungeon = nonEmpty(event.display_name)?.trim() ?? dungeonName(event.location_id, ctx);
  switch (event.location_kind) {
    case 'town': {
      // Since osrlib 2.12, the event names the town. An older event reads the name from the player view.
      const town = nonEmpty(event.display_name)?.trim() ?? onlyTown(ctx) ?? ctx.townName ?? 'town';
      return {
        text: withNarrative(`The party arrives in ${town}.`, event.narrative),
        category: 'town',
        tone: 'info',
        icon: 'town',
      };
    }
    case 'wilderness': {
      const land = nonEmpty(event.display_name)?.trim();
      return {
        text:
          land === undefined
            ? 'The party enters the wilderness.'
            : `The party enters ${nameInSentence(land)}.`,
        category: 'movement',
        tone: 'neutral',
        icon: 'step',
      };
    }
    case 'area': {
      // The event names the room since osrlib 2.19.0. The view names only the rooms that the party has entered in the game
      // that it plays now, and a restored save can be from before that.
      const recorded = nonEmpty(event.area_name);
      const name = areaPlace(
        recorded === undefined
          ? areaName(event.location_id, ctx, event.dungeon_id, level)
          : roomName(recorded),
      );
      return {
        text: withNarrative(`The party enters ${name}.`, event.narrative),
        detail: roomLevelDetail(event.dungeon_id, level, ctx),
        category: 'movement',
        tone: 'neutral',
        icon: 'step',
      };
    }
    case 'level': {
      const dungeon = placeInSentence(enteredDungeon);
      const place =
        namedLevelInDungeon(event.location_id, level, enteredDungeon, ctx) ?? `level ${level} of ${dungeon}`;
      return {
        text: withNarrative(`${movedBy(via) ?? 'The party goes'} to ${place}.`, event.narrative),
        category: 'movement',
        tone: 'neutral',
        icon: 'stairs',
      };
    }
    default: {
      const dungeon = placeInSentence(enteredDungeon);
      const levelText = level !== null && level !== undefined ? `, level ${level}` : '';
      const place =
        namedLevelInDungeon(event.location_id, level, enteredDungeon, ctx) ?? `${dungeon}${levelText}`;
      const moved = movedBy(via);
      const how =
        moved === undefined ? 'The party enters' : via === 'placed' ? `${moved} to` : `${moved} into`;
      return {
        text: withNarrative(`${how} ${place}.`, event.narrative),
        category: 'movement',
        tone: 'neutral',
        icon: 'stairs',
      };
    }
  }
}

/**
 * The level a room is on, for the detail of its entry line: `The Pan Halls, a level of the Old Saltworks.` for a
 * level whose entry recorded a name, `Level 2 of the Old Saltworks.` for one with none, and the level alone when
 * the event names no dungeon or the level has its dungeon's name.
 */
function roomLevelDetail(
  dungeonId: string | null | undefined,
  level: number | null | undefined,
  ctx: TextContext,
): string | undefined {
  if (level === null || level === undefined) return undefined;
  const name = recordedLevelName(dungeonId, level, ctx);
  // The detail is a sentence, so it starts with a capital even when the author wrote the name in lower case.
  const label = capitalizeFirst(levelLabel(name, level));
  if (!dungeonId) return `${label}.`;
  const dungeon = dungeonName(dungeonId, ctx);
  if (name === undefined) return `${label} of ${placeInSentence(dungeon)}.`;
  return levelIsDungeon(name, dungeon) ? `${label}.` : `${label}, a level of ${placeInSentence(dungeon)}.`;
}

// Whole outcomes ---------------------------------------------------------------------------------------------

/** The ends of a chase whose lines say that the party got away. */
const ESCAPES: ReadonlySet<string> = new Set(['encounter.pursuit.escaped', 'encounter.pursuit.blocked']);

export interface DescribeEventsOptions {
  /** The return requirement when this command completes the last quest away from home. */
  victoryPending?: PendingVictory;
  /** Join an attack with the damage it dealt. Defaults to true. */
  mergeAttacks?: boolean;
  /**
   * Drop lines that repeat what another line says: a `dead` condition that a death event repeats, a `turned`
   * condition that ends with the monster's defeat, a hit point report that states the same numbers as the
   * last report for that creature, and a change of the monsters' bearing that a later change in the same list
   * replaces, so the list states the bearing the encounter ends up with, an evasion that the encounter's end
   * repeats, and the end of an encounter that an escape from a chase already told. Defaults to true.
   */
  dropRedundant?: boolean;
  /** Collapse a run of wandering-monster checks that found nothing into one line. Defaults to true. */
  collapseChecks?: boolean;
  /**
   * Keep only events with this visibility. Defaults to all events. With `player`, a `hit_points_reported` event has
   * no line either. Since osrlib 2.28.0 the players' copy has one after each change to a member's hit points, and
   * the party's hit points already show beside the text, so the players' lines read as they did before.
   */
  only?: 'player' | 'referee';
  /**
   * bxapi's own messages, one per event of the unfiltered list in order, used as the fallback for event types
   * this module doesn't know. With `only`, each message still goes with its own event.
   */
  messages?: readonly string[];
  /**
   * How many of each group are alive at the first event, from
   * [`entryGroupCounts`][entryGroupCounts]. Each death in the events then takes one off its group, so a line
   * that names a group reads singular or plural for the group as it stood at that event. Without it, every
   * line reads by the context's counts.
   */
  groupCounts?: GroupCounts;
  /**
   * Every event of the same command that the reader sees, for a caller that describes the command a few events at a
   * time, such as one beat of a round. A line then takes a fact from an event outside the list, and an event that
   * another one of the command repeats has no line. Defaults to the list itself.
   */
  entry?: ReadonlyArray<GameEvent | LooseEvent>;
  /**
   * The members whose turns the session played in this command, from the feed entry's `confused_turns`. Each of those
   * turns has a line where it begins: "Wren acts in confusion." or "Wren is confused and does nothing." Without it,
   * no turn has a line.
   */
  confusedTurns?: readonly string[];
  /**
   * For a list that runs over several commands, such as the referee's log, what the table recorded with each event, one
   * per event of the unfiltered list in order. `undefined` is an event that no record is known for. Without the option,
   * the list is one command.
   */
  recorded?: ReadonlyArray<RecordedEvent | undefined>;
}

/** What the table recorded with one event of a list that runs over several commands. */
export interface RecordedEvent {
  /** Tells one command from another: the same for every event of a command. */
  command: number;
  /** The entry's `victory_pending`. */
  victoryPending?: PendingVictory;
  /** The entry's `waits_in_town`. */
  waitsInTown?: boolean;
  /** The entry's `returned_from_kind`. */
  returnedFromKind?: string;
  /** The entry's `names.towns`. */
  hexTowns?: Record<string, string>;
  /** The entry's `names.town`. */
  townName?: string;
  /** The entry's `mode_change`. */
  modeChange?: ModeChangeLike;
}

/**
 * Leave the closing words to the Victory screen. When several quests end together and victory waits for a
 * return, the player view doesn't say which quest ends the adventure. Leave their texts in the journal and
 * give the requirement once, after the last quest.
 */
function questEndings(
  events: ReadonlyArray<GameEvent | LooseEvent>,
  options: DescribeEventsOptions,
): ReadonlyArray<GameEvent | LooseEvent> {
  const { recorded, entry } = options;
  return events.map((event, index) => {
    if (event.event_type !== 'quest_completed') return event;
    const command = recorded?.[index]?.command;
    const inCommand =
      recorded === undefined
        ? (entry ?? events)
        : events.filter((_, other) => command !== undefined && recorded[other]?.command === command);
    const pending = recorded?.[index]?.victoryPending ?? options.victoryPending;
    if (pending) {
      const last = inCommand.findLast((other) => other.event_type === 'quest_completed');
      const narrative =
        last?.event_type === 'quest_completed' && last.quest_id === event.quest_id
          ? victoryRequirement(pending)
          : null;
      return { ...event, speaker: null, narrative };
    }
    if (typeof event.narrative !== 'string') return event;
    const won = inCommand.some(
      (other) =>
        other.event_type === 'adventure_completed' &&
        other.quest_id === event.quest_id &&
        other.narrative === event.narrative,
    );
    return won ? { ...event, narrative: null } : event;
  });
}

/** The line for a turn that the session played for a confused member, before the lines of what they did in it. */
export function confusedTurnLine(turn: ConfusedTurn, ctx: TextContext): EventLine {
  const who = capitalizeFirst(entityName(turn.id, ctx));
  return {
    text: turn.acts ? `${who} acts in confusion.` : `${who} is confused and does nothing.`,
    category: 'battle',
    tone: 'bad',
    icon: 'spell',
    actorIds: [turn.id],
    code: 'bxvtt.confused.turn',
    eventType: 'tactical_turn',
    visibility: 'player',
  };
}

/** What the party learned when bxapi accepted `open_door` but the door stayed shut. */
export function blockedDoorText(events: readonly GameEvent[], ctx: TextContext): string | null {
  const blocked = events.find(
    (event) =>
      isPlayerVisible(event) &&
      event.event_type === 'door' &&
      (event.code === 'exploration.door.stuck' || event.code === 'exploration.door.locked'),
  );
  return blocked ? describeEvent(blocked, ctx).text : null;
}

/** True when an event is visible to players. */
export function isPlayerVisible(event: { visibility?: string }): boolean {
  return event.visibility !== 'referee';
}

type ProvisionsEvent = Extract<GameEvent, { event_type: 'provisions' }>;

const eatsAndDrinks = (plural: boolean) => (plural ? 'eat and drink' : 'eats and drinks');

/** A day's lines, and for a day that reads as one line of members who ate and drank, that line's subject. */
interface DayLines {
  lines: EventLine[];
  ordinary: { who: string; plural: boolean } | null;
}

/**
 * A day's food and water for the party, from one day's provisions events. Every line is true of every member it
 * names, and it accounts for each member's food and water once. Members with the same outcome share a line, in the
 * order of their first event: those who ate and drank share "eat and drink", and a member who went
 * short of a supply has the "has no ... for the day" line and then a line for what they did get. A shared ration
 * counts as a meal, and each companion who shared it gets a line at the end, in marching order (osrlib 2.30.0). A
 * companion who went hungry while others ate their rations "gives" the food rather than "shares" it.
 *
 * @param run - The day's events.
 * @param ctx - The text context.
 * @param daysRested - Whether the day is one of a rest of several. When everyone eats, such a day doesn't say who shared,
 *   because the same member shares on each of them.
 */
function describeDay(run: readonly ProvisionsEvent[], ctx: TextContext, daysRested: boolean): DayLines {
  type Outcome = 'ate' | 'short' | 'none';
  const outcome = (id: string, kind: string): Outcome => {
    const found = run.find((entry) => entry.character_id === id && entry.kind === kind);
    if (found === undefined) return 'none';
    return found.code === 'exploration.provisions.consumed' ? 'ate' : 'short';
  };
  const members = [...new Set(run.map((entry) => entry.character_id))];
  const groups = new Map<string, string[]>();
  for (const id of members) {
    const key = `${outcome(id, 'food')}/${outcome(id, 'water')}`;
    groups.set(key, [...(groups.get(key) ?? []), id]);
  }
  // Everyone who could eat has an event, so a line about all of them is about the party, unless a member is dead or
  // turned to stone. `ctx.members` also holds people who left, so it counts only when no view says who can't eat.
  const known = Object.keys(ctx.members);
  const wholeParty = (ids: readonly string[]) =>
    ids.length === members.length &&
    (ctx.notEating ?? known).every((id) => ids.includes(id)) &&
    known.length > 0;
  const lines: EventLine[] = [];
  let ordinary: DayLines['ordinary'] = null;
  /** A line made from one of the group's events, with the group's names and verb. */
  const push = (ids: readonly string[], kind: string, verb: (plural: boolean) => string) => {
    const source = run.find((entry) => entry.character_id === ids[0] && entry.kind === kind);
    if (source === undefined) return;
    const whole = wholeParty(ids);
    const who = whole ? 'The party' : joinList(ids.map((id) => memberName(id, ctx)));
    const plural = !whole && ids.length > 1;
    const line = describeEvent(source, ctx);
    lines.push({ ...line, text: `${who} ${verb(plural)}.`, actorIds: [...ids] });
    ordinary = { who, plural };
  };
  for (const [key, ids] of groups) {
    const [food, water] = key.split('/') as [Outcome, Outcome];
    if (food === 'short') push(ids, 'food', (plural) => `${plural ? 'have' : 'has'} no food for the day`);
    if (water === 'short') push(ids, 'water', (plural) => `${plural ? 'have' : 'has'} no water for the day`);
    if (food === 'ate' && water === 'ate') push(ids, 'food', eatsAndDrinks);
    else if (food === 'ate') push(ids, 'food', (plural) => (plural ? 'eat' : 'eats'));
    else if (water === 'ate') push(ids, 'water', (plural) => (plural ? 'drink' : 'drinks'));
  }
  // The events come in marching order, so a giver's place is where their own meal is, or failing that, the first
  // ration they shared.
  const place = (id: string) => {
    const own = run.findIndex((entry) => entry.character_id === id);
    return own === -1 ? run.length + run.findIndex((entry) => entry.from_id === id) : own;
  };
  const allAte = groups.size === 1 && groups.has('ate/ate');
  const givers =
    daysRested && allAte
      ? []
      : [...new Set(run.flatMap((entry) => (entry.from_id ? [entry.from_id] : [])))].sort(
          (a, b) => place(a) - place(b),
        );
  // Only a day that reads as one line, in which everyone named ate and drank their own, can join the days around it.
  const plain = allAte && givers.length === 0 && lines.length === 1;
  for (const giver of givers) {
    const shared = run.filter((entry) => entry.from_id === giver);
    const first = shared[0];
    if (first === undefined) continue;
    const fedIds = [...new Set(shared.map((entry) => entry.character_id))];
    const fed = joinList(fedIds.map((id) => memberName(id, ctx)));
    lines.push({
      ...describeEvent(first, ctx),
      text:
        outcome(giver, 'food') === 'short'
          ? `${memberName(giver, ctx)} gives the day's food to ${fed}.`
          : `${memberName(giver, ctx)} shares food with ${fed}.`,
      actorIds: [giver, ...fedIds],
    });
  }
  return { lines, ordinary: plain ? ordinary : null };
}

/** The events whose `narrative` says what an act did. An arrival's shows in its room, and a quest's in the journal. */
const AUTHORED: ReadonlySet<string> = new Set([
  'door',
  'feature_used',
  'hazard_applied',
  'trap',
  'trigger_fired',
]);

/** Whether the adventure's author wrote what a player reads about these events, which can run to several sentences. */
export function hasAuthorsWords(events: ReadonlyArray<GameEvent | LooseEvent>): boolean {
  return events.some(
    (event) =>
      AUTHORED.has(event.event_type) &&
      isPlayerVisible(event) &&
      'narrative' in event &&
      typeof event.narrative === 'string' &&
      event.narrative.trim() !== '',
  );
}

/**
 * The order in which events read: a trap that a search found comes after the search, which says who found it. osrlib
 * sends the trap first.
 *
 * @param events - The events.
 * @param indexes - The places of the events that read, in osrlib's order.
 */
function searchesFirst(events: ReadonlyArray<GameEvent | LooseEvent>, indexes: readonly number[]): number[] {
  const order = [...indexes];
  for (const index of indexes) {
    const trap = events[index];
    if (trap?.event_type !== 'trap' || trap.code !== 'exploration.trap.found') continue;
    const search = indexes.find(
      (later) =>
        later > index &&
        events[later]?.event_type === 'search_completed' &&
        searchNamesTrap(events[later] as SearchEvent, trap as TrapEvent),
    );
    if (search === undefined) continue;
    order.splice(order.indexOf(index), 1);
    // Several traps of one search keep their own order after it.
    let to = order.indexOf(search) + 1;
    while (order[to] !== undefined && (order[to] ?? 0) < search) to += 1;
    order.splice(to, 0, index);
  }
  return order;
}

/**
 * Describe the events of a command outcome as lines of the game log.
 *
 * Before it describes anything, it learns names from the whole list: a monster that is defeated later in the list
 * names that monster's earlier attacks. It then joins each successful attack with the damage that follows it,
 * `Brenna hits a goblin for 5 damage.`, and drops a `dead` condition that a death event repeats.
 */
export function describeEvents(
  told: ReadonlyArray<GameEvent | LooseEvent>,
  ctx: TextContext,
  options: DescribeEventsOptions = {},
): EventLine[] {
  const events = questEndings(told, options);
  const merge = options.mergeAttacks ?? true;
  const dropRedundant = options.dropRedundant ?? true;
  const collapse = options.collapseChecks ?? true;
  // Filter the events and their messages together, so each message stays with its own event.
  const kept = searchesFirst(
    events,
    events.flatMap((event, index) =>
      !options.only ||
      ((options.only === 'player') === isPlayerVisible(event) &&
        !(options.only === 'player' && event.event_type === 'hit_points_reported'))
        ? [index]
        : [],
    ),
  );
  const list = kept.flatMap((index) => (events[index] === undefined ? [] : [events[index]]));
  const messages = kept.map((index) => options.messages?.[index]);
  const entry = options.entry ?? list;
  // Players have only the daylight's dawns, in the open air, and the referee has both kinds.
  const severalDawns = ['session.time.dawn', 'exploration.light.dawn'].some(
    (code) => entry.filter((event) => event.code === code).length > 1,
  );
  // A rest that ends the game has no `rest_ended`, and each day of it has its own `rested`.
  const daysRested =
    entry.some((event) => event.event_type === 'rest_ended') ||
    entry.filter((event) => event.event_type === 'rested').length > 1;
  const escaped = entry.some((event) => event.event_type === 'pursuit' && ESCAPES.has(event.code));
  const messageOption = (index: number): { message?: string } => {
    const message = messages[index];
    return message === undefined ? {} : { message };
  };
  const base = extendContextWithEvents(ctx, list as readonly LearnableEvent[]);
  const counted = groupCountContexts(base, list, options.groupCounts);
  const contextAt = (index: number): TextContext => {
    const record = options.recorded?.[kept[index] ?? -1];
    if (record === undefined) return counted(index);
    const { waitsInTown, returnedFromKind, hexTowns, townName, modeChange } = record;
    return {
      ...counted(index),
      ...(hexTowns === undefined ? {} : { hexTowns }),
      ...(townName === undefined ? {} : { townName }),
      ...(modeChange === undefined ? {} : { modeChange }),
      ...(waitsInTown === undefined ? {} : { waitsInTown }),
      ...(returnedFromKind === undefined ? {} : { returnedFromKind }),
    };
  };
  /** The events of the command that an event belongs to, when the list runs over several. */
  const commandAt = (index: number): ReadonlyArray<GameEvent | LooseEvent> => {
    const { recorded } = options;
    const command = recorded?.[kept[index] ?? -1]?.command;
    return recorded === undefined || command === undefined
      ? entry
      : list.filter((_, other) => recorded[kept[other] ?? -1]?.command === command);
  };
  const lines: EventLine[] = [];
  const confused = confusedTurns(list as readonly LooseEvent[], options.confusedTurns);
  // The last hit point report for each creature, so a report that repeats it can be dropped.
  const lastReport = new Map<string, string>();
  // The provisions events that an earlier day's lines already read.
  const gathered = new Set<number>();
  // The last line of ordinary days, which the next ordinary day with the same subject joins while it is still last.
  let ordinaryDays: { line: EventLine; days: number; who: string; plural: boolean } | null = null;
  // The wage events that an earlier line already read.
  const paidOut = new Set<number>();
  for (let index = 0; index < list.length; index += 1) {
    const event = list[index];
    for (const turn of confused) if (turn.at === index) lines.push(confusedTurnLine(turn, contextAt(index)));
    if (event === undefined) continue;
    if (event.event_type === 'battlefield_set') {
      // In a log of several commands, an event that no record is known for could be either of the two.
      if (options.recorded !== undefined && options.recorded[kept[index] ?? -1] === undefined) continue;
      const context = contextAt(index);
      const command = commandAt(index);
      const set = event as Extract<GameEvent, { event_type: 'battlefield_set' }>;
      if (battlefieldSentence(set, context, command) !== null)
        lines.push(describeEvent(event, context, { entry: command }));
      continue;
    }
    if (isSilentEvent(event) || saidElsewhere(event, commandAt(index))) continue;
    // A roll that nobody could win, with no fixed place to name, has no line.
    if (
      (event.event_type === 'initiative_rolled' || event.event_type === 'tactical_initiative_rolled') &&
      describeEvent(event, contextAt(index)).text === ''
    )
      continue;
    // A feature used with no success text has no line: the entry's heading names the act (osrlib 2.29.0).
    if (
      event.event_type === 'feature_used' &&
      (typeof event.narrative !== 'string' || nonEmpty(event.narrative) === undefined)
    )
      continue;
    // A parley's answer already says the stance it left, so the change of stance it caused has no line.
    if (dropRedundant && event.event_type === 'stance_changed' && event.cause === 'parley') continue;
    // An evasion that ends the encounter reads once, as the encounter's outcome: "The party gets away from the
    // goblins."
    if (
      dropRedundant &&
      event.event_type === 'evasion' &&
      event.code === 'encounter.evasion.succeeded' &&
      list.some((other) => other.event_type === 'encounter_ended' && other.outcome === 'evaded')
    )
      continue;
    // An escape from a chase already says that the encounter is over.
    if (dropRedundant && event.event_type === 'encounter_ended' && event.outcome === 'escaped' && escaped)
      continue;
    const learned = contextAt(index);
    if (event.event_type === 'monster_fled') {
      // The referee's morale check already says that the group's morale breaks.
      const check = (other: (typeof list)[number]) =>
        other.event_type === 'morale_checked' && other.subject === event.group_id && !other.held;
      if (dropRedundant && !event.source_group_id && list.slice(0, index).some(check)) continue;
      if (escapesAtOnce(event, entry[entry.indexOf(event) + 1])) {
        const fled = String(event.group_id);
        lines.push({
          ...describeEvent(event, learned, messageOption(index)),
          text: `${capitalizeFirst(groupName(fled, learned))} ${groupIsPlural(fled, learned) ? 'flee' : 'flees'}.`,
        });
        continue;
      }
    }
    // A condition that ends on a dead creature has no line: the death already said what happened (spec F-25,
    // mmacy/bxvtt#107).
    if (event.event_type === 'condition_removed' && event.target_dead === true) continue;
    if (dropRedundant && event.event_type === 'condition_removed' && event.condition === 'asleep') {
      // A member shaken awake (osrlib 2.19.0): the waking line already says the sleeper is awake (spec F-2).
      const target = event.target_id;
      if (list.some((other) => other.event_type === 'sleeper_woken' && other.sleeper_id === target)) continue;
    }
    if (
      dropRedundant &&
      (event.event_type === 'death' ||
        (event.event_type === 'condition_gained' && event.condition === 'dead'))
    ) {
      // A monster the sunlight turns to dust dies in the same outcome; the dust line says it (spec F-6).
      const target = event.target_id;
      if (list.some((other) => other.event_type === 'monster_disintegrated' && other.monster_id === target))
        continue;
    }
    // Over several days, the days' lines read as one run, and the clock shows the day.
    if (dropRedundant && severalDawns && DUSKS_AND_DAWNS.has(event.code)) continue;
    if (dropRedundant && event.event_type === 'dawn_dusk') {
      // The referee's dawn or dusk reads only when the players' light line for it isn't there (spec F-33, F-34).
      const lightCode =
        event.code === 'session.time.dawn' ? 'exploration.light.dawn' : 'exploration.light.dusk';
      if (list.some((other) => other.event_type === 'light' && other.code === lightCode)) continue;
    }
    if (event.event_type === 'door') {
      const side = doorSide(String(event.direction));
      if (
        dropRedundant &&
        event.code === 'exploration.door.opened' &&
        !event.character_id &&
        list.some((o) => o.event_type === 'pursuit')
      ) {
        // The monsters chasing the party open a door it shut (spec F-22).
        lines.push({
          ...describeEvent(event, learned, messageOption(index)),
          text: groupSentence(learned, `open the door to the ${side}`, `opens the door to the ${side}`),
        });
        continue;
      }
    }
    if (dropRedundant && event.event_type === 'item_consumed' && event.item_id === 'iron_spikes') {
      // An iron spike used to wedge a door reads as one line with the door (spec F-21).
      const next = list[index + 1];
      if (next?.event_type === 'door' && next.code === 'exploration.door.wedged') {
        lines.push({
          ...describeEvent(next, contextAt(index + 1), messageOption(index + 1)),
          text: `${memberName(String(event.character_id), learned)} wedges the door to the ${doorSide(String(next.direction))} shut with an iron spike.`,
        });
        index += 1;
        continue;
      }
    }
    if (
      dropRedundant &&
      daysRested &&
      event.event_type === 'hit_points_reported' &&
      list
        .slice(index + 1)
        .some((other) => other.event_type === 'hit_points_reported' && other.target_id === event.target_id)
    )
      // The referee reads where each member stands after the last day that changed it, beside what the days healed.
      continue;
    if (dropRedundant && event.event_type === 'hit_points_reported') {
      const target = String(event.target_id);
      const numbers = `${String(event.current_hp)}/${String(event.max_hp)}`;
      if (lastReport.get(target) === numbers) continue;
      lastReport.set(target, numbers);
    } else if (!REPORT_KEEPING_EVENTS.has(event.event_type)) {
      // Anything else that happens to a creature, such as healing, can change its hit points.
      for (const id of eventSubjects(event)) lastReport.delete(id);
    }
    if (dropRedundant && event.event_type === 'reaction_rolled') {
      // Each group rolls its own reaction, and osrlib's events don't say which group a roll is for. Rolls in a
      // row with the same result read as one line.
      let end = index + 1;
      while (end < list.length) {
        const next = list[end];
        if (next?.event_type !== 'reaction_rolled' || next.result !== event.result) break;
        end += 1;
      }
      if (end - index > 1) {
        const rolls = list.slice(index, end);
        const line = describeEvent(event, learned, messageOption(index));
        lines.push({
          ...line,
          text: line.text.replace(/^Reaction roll: /, `Reaction rolls for ${end - index} groups: `),
          detail: rolls
            .map((roll) => describeEvent(roll, learned).detail)
            .filter((detail): detail is string => detail !== undefined)
            .join(' '),
        });
        index = end - 1;
        continue;
      }
    }
    if (event.event_type === 'spell_cast' && Array.isArray(event.target_ids) && event.target_ids.length > 0) {
      // A door spell (osrlib 2.18.0) targets the door by a reference, and its `door` event follows, sometimes after
      // other events such as a gate's toll. That line says which door and what happened to it, so the cast line
      // names only the caster (spec 218 D-18). Without that line, the cast line reads the target as "the door".
      const rest = list.slice(index + 1);
      const nextCast = rest.findIndex((later) => later.event_type === 'spell_cast');
      const doorFollows = (nextCast === -1 ? rest : rest.slice(0, nextCast)).some(
        (later) => later.event_type === 'door' && later.character_id === event.caster_id,
      );
      if (doorFollows) {
        const targets = event.target_ids.filter((id) => !id.startsWith('door:'));
        lines.push(describeEvent({ ...event, target_ids: targets }, learned, messageOption(index)));
        continue;
      }
    }
    if (
      dropRedundant &&
      (event.event_type === 'effect_attached' || event.event_type === 'effect_expired') &&
      event.kind === 'splash_douse'
    ) {
      // A thrown flask's liquid (osrlib 2.18.0): the hit already says it lands, so its effect has no line of its own.
      // When it runs out, the second die it deals reads as the flask's, for the referee who sees the effect.
      const next = list[index + 1];
      if (
        event.event_type === 'effect_expired' &&
        next?.event_type === 'damage_dealt' &&
        !next.attacker_id &&
        next.target_id === event.target_ref
      ) {
        const damage = describeEvent(next, contextAt(index + 1), messageOption(index + 1));
        lines.push({
          ...damage,
          text: `${capitalizeFirst(entityName(String(next.target_id), contextAt(index + 1)))} takes ${String(next.amount)} more damage as the flask's liquid drips off.`,
        });
        index += 1;
      }
      continue;
    }
    if (
      dropRedundant &&
      event.event_type === 'stance_changed' &&
      list.slice(index + 1).some((later) => later.event_type === 'stance_changed')
    ) {
      continue;
    }
    if (
      dropRedundant &&
      (event.event_type === 'condition_removed' ||
        event.event_type === 'effect_released' ||
        event.event_type === 'effect_expired')
    ) {
      // A slain creature's effects and conditions end with it: osrlib releases them when the encounter closes.
      // Saying that a slain goblin "wakes up" is wrong, so these lines go.
      const record = event as unknown as Record<string, unknown>;
      const target = record.target_id ?? record.target_ref;
      const slain = list
        .slice(0, index)
        .some(
          (earlier) =>
            (earlier.event_type === 'monster_defeated' && earlier.monster_id === target) ||
            (earlier.event_type === 'death' && earlier.target_id === target) ||
            (earlier.event_type === 'condition_gained' &&
              earlier.condition === 'dead' &&
              earlier.target_id === target),
        );
      if (slain) continue;
    }
    // The lines after it say what happened, so a hazard has a line only when its author wrote one.
    if (
      event.event_type === 'hazard_applied' &&
      nonEmpty((event as Extract<GameEvent, { event_type: 'hazard_applied' }>).narrative) === undefined
    )
      continue;
    if (
      dropRedundant &&
      event.event_type === 'trap' &&
      event.code === 'exploration.trap.found' &&
      nonEmpty((event as TrapEvent).narrative) === undefined &&
      list.some(
        (other) =>
          other.event_type === 'search_completed' &&
          searchNamesTrap(other as SearchEvent, event as TrapEvent),
      )
    ) {
      // The search's line already says the member finds the trap, so the trap's own line would say it twice.
      continue;
    }
    if (dropRedundant && daysRested && event.event_type === 'healing_applied' && event.source === 'natural') {
      // A member heals on each day of a long rest, so one line at the last of them has what the days came to.
      const sameMember = (other: GameEvent | LooseEvent) =>
        other.event_type === 'healing_applied' &&
        other.source === 'natural' &&
        other.target_id === event.target_id &&
        other.code === event.code;
      if (list.slice(index + 1).some(sameMember)) continue;
      const amount = list
        .filter(sameMember)
        .reduce(
          (sum, other) => sum + ('amount' in other && typeof other.amount === 'number' ? other.amount : 0),
          0,
        );
      if (amount > 0 || event.code === 'combat.healing.blocked')
        lines.push(describeEvent({ ...event, amount }, learned));
      continue;
    }
    if (
      dropRedundant &&
      event.event_type === 'healing_applied' &&
      event.code !== 'combat.healing.blocked' &&
      event.amount === 0 &&
      event.source === 'natural'
    ) {
      // Natural healing that heals nothing, such as for an unhurt member after a rest, says nothing.
      continue;
    }
    if (dropRedundant && event.event_type === 'provisions') {
      // A day's food and water read as a few lines, by what happened to each member (`describeDay`). Each day comes
      // on its own: a command that passes several days feeds the party once a day, member by member, so a member's
      // second event of a kind starts the next day. Under the hunger rule, a member's effects and hunger damage come
      // between members' events, and the referee sees effects that a player doesn't, so the day gathers its events
      // past them, and they read after it.
      if (gathered.has(index)) continue;
      const day: number[] = [];
      const run: ProvisionsEvent[] = [];
      const seen = new Set<string>();
      for (let next = index; next < list.length; next += 1) {
        const later = list[next];
        if (later?.event_type !== 'provisions') continue;
        const key = `${String(later.character_id)}/${String(later.kind)}`;
        if (seen.has(key)) break;
        seen.add(key);
        day.push(next);
        run.push(later as ProvisionsEvent);
      }
      if (run.length > 1) {
        for (const at of day) gathered.add(at);
        const described = describeDay(run, learned, daysRested);
        const ordinary = described.ordinary;
        // A line of wages, which joins every day of its run, doesn't come between two days' rations, and neither does
        // a line for a dusk or a dawn, or in a rest of several days the line for what a member healed in all of them.
        let at = lines.length - 1;
        for (let line = lines[at]; line !== undefined; line = lines[at]) {
          const healed =
            daysRested && (line.eventType === 'healing_applied' || line.eventType === 'hit_points_reported');
          if (line.eventType !== 'wage_paid' && !healed && !DUSKS_AND_DAWNS.has(line.code)) break;
          at -= 1;
        }
        const last = lines[at];
        if (
          ordinary !== null &&
          ordinaryDays !== null &&
          last !== undefined &&
          last === ordinaryDays.line &&
          ordinaryDays.who === ordinary.who
        ) {
          // Ordinary days in a row read as one line: "The party eats and drinks for 3 days."
          const days: number = ordinaryDays.days + 1;
          const text = `${ordinary.who} ${eatsAndDrinks(ordinary.plural)} for ${days} days.`;
          const joined: EventLine = { ...last, text };
          lines[at] = joined;
          ordinaryDays = { line: joined, days, who: ordinary.who, plural: ordinary.plural };
          continue;
        }
        lines.push(...described.lines);
        const only = described.lines[0];
        ordinaryDays = ordinary !== null && only !== undefined ? { line: only, days: 1, ...ordinary } : null;
        continue;
      }
    }
    if (dropRedundant && event.event_type === 'wage_paid') {
      // The wages of days that follow each other read as a few lines (`wageGroups`). A week's rest pays each retainer
      // seven times, with only the day's food and events that have no line between two days.
      if (paidOut.has(index)) continue;
      const run: WageEvent[] = [];
      for (let next = index; next < list.length; next += 1) {
        const later = list[next];
        if (later?.event_type === 'wage_paid') {
          paidOut.add(next);
          run.push(later as WageEvent);
        } else if (later !== undefined && !isDailyRoutine(later) && !(daysRested && isDayOfRest(later)))
          break;
      }
      for (const group of wageGroups(run)) {
        const first = group[0];
        if (first !== undefined) lines.push(wageLine(describeEvent(first, learned), group, learned));
      }
      continue;
    }
    if (
      dropRedundant &&
      (event.event_type === 'death' ||
        (event.event_type === 'condition_gained' && event.condition === 'dead'))
    ) {
      const target = event.target_id;
      const drained = list
        .slice(Math.max(0, index - 4), index)
        .some(
          (earlier) =>
            earlier.event_type === 'level_drained' &&
            earlier.code === 'combat.drain.slain' &&
            earlier.target_id === target,
        );
      if (drained) continue;
    }
    if (dropRedundant && event.event_type === 'condition_gained' && event.condition === 'dead') {
      const target = event.target_id;
      const followed = list
        .slice(index + 1, index + 4)
        .some((later) => later.event_type === 'death' && later.target_id === target);
      if (followed) continue;
    }
    if (dropRedundant && event.event_type === 'monster_defeated') {
      // An encounter closes with a defeat for every monster, slain rounds before or routed now. Each one on a
      // line of its own reads as a second death, so the run reads as one line for the slain and one for the routed.
      let end = index;
      while (end + 1 < list.length && list[end + 1]?.event_type === 'monster_defeated') end += 1;
      const run = list.slice(index, end + 1) as Extract<GameEvent, { event_type: 'monster_defeated' }>[];
      lines.push(...defeatLines(run, learned));
      index = end;
      continue;
    }
    if (collapse && isQuietCheck(event)) {
      let end = index;
      while (end + 1 < list.length && isQuietCheck(list[end + 1])) end += 1;
      const checks = end - index + 1;
      const line = describeEvent(event, learned);
      if (checks > 1) {
        line.text = `No wandering monsters come in ${checks} checks.`;
        delete line.detail;
        line.amount = checks;
      }
      lines.push(line);
      index = end;
      continue;
    }
    if (merge && event.event_type === 'fallen_struck') {
      // A blow at a fallen creature has no roll, so its damage joins its line: "Flarg strikes the fallen Goblin 1 with
      // a sword for 5 damage." A blow that did nothing reads "..., but it has no effect."
      const next = list[index + 1];
      const struck = describeEvent(event, learned, messageOption(index));
      if (next?.event_type === 'damage_dealt' && next.target_id === event.target_id) {
        const amount = typeof next.amount === 'number' ? next.amount : 0;
        lines.push({
          ...struck,
          text: `${struck.text.replace(/\.$/, '')} for ${amount} damage.`,
          category: 'damage',
          amount,
        });
        index += 1;
        continue;
      }
      if (next?.event_type === 'damage_absorbed' && next.target_id === event.target_id) {
        lines.push({
          ...struck,
          text: `${struck.text.replace(/\.$/, '')}, but it has no effect.`,
          category: 'damage',
        });
        index += 1;
        continue;
      }
    }
    if (merge && event.event_type === 'attack_rolled' && event.code !== 'combat.attack.missed') {
      const next = list[index + 1];
      if (
        next &&
        next.event_type === 'damage_absorbed' &&
        next.attacker_id === event.attacker_id &&
        next.target_id === event.defender_id
      ) {
        const attack = describeEvent(event, learned, messageOption(index));
        const absorbed = describeEvent(next, learned);
        const merged: EventLine = {
          ...attack,
          text: `${attack.text.replace(/\.$/, '')}, but it has no effect.`,
          category: 'damage',
          tone: attack.tone === 'good' ? 'bad' : 'good',
        };
        const detail = [attack.detail, absorbed.detail].filter(Boolean).join(' ');
        if (detail) merged.detail = detail;
        lines.push(merged);
        index += 1;
        continue;
      }
      if (
        next &&
        next.event_type === 'damage_dealt' &&
        next.attacker_id === event.attacker_id &&
        next.target_id === event.defender_id
      ) {
        const attack = describeEvent(event, learned, messageOption(index));
        const damage = describeEvent(next, learned);
        const amount = typeof next.amount === 'number' ? next.amount : 0;
        const text = `${attack.text.replace(/\.$/, '')} for ${amount} damage.`;
        const detail = [attack.detail, damage.detail].filter(Boolean).join(' ');
        const merged: EventLine = {
          ...damage,
          text,
          category: 'damage',
          tone: attack.tone,
          icon: 'sword',
          actorIds: attack.actorIds,
        };
        if (detail) merged.detail = detail;
        else delete merged.detail;
        lines.push(merged);
        index += 1;
        continue;
      }
    }
    lines.push(describeEvent(event, learned, { ...messageOption(index), entry: commandAt(index) }));
  }
  return lines;
}

/**
 * The context for each event of a list: `base` with each group's living count at that event, or `base` itself
 * without `counts`.
 */
function groupCountContexts(
  base: TextContext,
  list: ReadonlyArray<GameEvent | LooseEvent>,
  counts: GroupCounts | undefined,
): (index: number) => TextContext {
  if (counts === undefined) return () => base;
  const contexts: TextContext[] = [];
  let current = counts;
  let context = withGroupCounts(base, current);
  for (const event of list) {
    contexts.push(context);
    const next = advanceGroupCounts(current, [event]);
    if (next !== current) {
      current = next;
      context = withGroupCounts(base, current);
    }
  }
  return (index) => contexts[index] ?? context;
}

/**
 * One line for the monsters a run of `monster_defeated` events slew, and one for those it routed, by kind and
 * count: "The party defeats 2 goblins, worth 10 experience points."
 */
function defeatLines(
  run: ReadonlyArray<Extract<GameEvent, { event_type: 'monster_defeated' }>>,
  ctx: TextContext,
): EventLine[] {
  const lines: EventLine[] = [];
  for (const routed of [false, true]) {
    const defeats = run.filter((event) => (event.outcome === 'routed') === routed);
    const first = defeats[0];
    if (first === undefined) continue;
    const kinds = new Map<string, { label: string; plural: string | undefined; count: number }>();
    for (const event of defeats) {
      const known = ctx.monsters[event.monster_id];
      // A player's copy has no template, so the player's own names stand in, and then what the event says the
      // players saw: the label of the group it was in (osrlib 2.16.0), or its family. An event from before that has a
      // template, and a built-in one names the kind.
      const group = event.group_id ? ctx.groups[event.group_id] : undefined;
      const family = event.family_id ? monsterTemplateLabels(event.family_id) : undefined;
      const template = event.template_id === undefined ? undefined : monsterTemplateLabels(event.template_id);
      const labels = known ?? group ?? family ?? template;
      const label = labels?.label ?? 'monster';
      const plural = labels?.labelPlural;
      const kind = kinds.get(label) ?? { label, plural, count: 0 };
      kind.count += 1;
      kinds.set(label, kind);
    }
    // A player's copy has no experience value, which would give away the monsters' Hit Dice, so its line ends
    // after the monsters.
    const xp = defeats.every((event) => event.xp !== undefined)
      ? defeats.reduce((sum, event) => sum + (event.xp ?? 0), 0)
      : undefined;
    const who = joinList(
      [...kinds.values()].map((kind) => countedLabel(kind.label, kind.plural, kind.count)),
    );
    const worth = xp !== undefined && xp > 0 ? `, worth ${count(xp, 'experience point')}` : '';
    // The experience is in the sentence, so the line has no detail.
    const { detail: _detail, ...line } = describeEvent(first, ctx);
    lines.push({
      ...line,
      text: `The party ${routed ? 'drives off' : 'defeats'} ${who}${worth}.`,
      actorIds: defeats.map((event) => event.monster_id),
      ...(xp === undefined ? {} : { amount: xp }),
    });
  }
  return lines;
}

/** The parts of a bxvtt game feed entry that its text needs. A protocol `GameEntry` fits it. */
export interface GameEntryLike {
  command_type: string | null;
  /** The party member who acted, such as the speaker of a `parley`. */
  actor_id?: string | null;
  /** The game clock in rounds when the server wrote the entry, after the command. */
  clock_rounds?: number | null;
  events: ReadonlyArray<GameEvent | LooseEvent>;
  messages?: readonly string[];
  names?: Parameters<typeof extendContextWithEntryNames>[1];
  /** The experience each member really gained, by member ID. */
  xp_gained?: Readonly<Record<string, number>>;
  /**
   * The hour of the day at which the game clock read zero when the server wrote the entry, or `null` for a game
   * from before osrlib stated the hour. An entry written before the server recorded it has none, and its clocks read
   * the elapsed time.
   */
  start_hour?: number | null;
  /** The confused members whose turns the session played in the command. */
  confused_turns?: readonly string[];
  /** The game's mode before and after the command, when it changed. */
  mode_change?: ModeChangeLike;
  /** The members who were dead when the command changed the marching order. */
  dead_members?: readonly string[];
  /** What remains for victory when this command completes the last quest. */
  victory_pending?: PendingVictory;
  /** Whether the character whom the party left behind waits in town. */
  waits_in_town?: boolean;
  /** What a character who comes back was when they left. */
  returned_from_kind?: string;
}

/**
 * Describe a game entry of the bxvtt feed: its events, named with the names the entry recorded (see
 * [`extendContextWithEntryNames`][extendContextWithEntryNames]), and told from the command's side where the
 * events leave out who acted. A talk names its speaker: "Osric talks to the goblins, who stay hostile."
 *
 * ```ts
 * const lines = describeGameEntry(entry, ctx, { only: 'player' });
 * ```
 *
 * @param entry - The entry.
 * @param ctx - The context, which isn't changed.
 * @param options - As for [`describeEvents`][describeEvents]. The entry's own `messages` are used.
 */
export function describeGameEntry(
  entry: GameEntryLike,
  ctx: TextContext,
  options: Omit<DescribeEventsOptions, 'messages'> = {},
): EventLine[] {
  const stance = entry.names?.stance;
  const context: TextContext = {
    ...extendContextWithEntryNames(ctx, entry.names),
    startHour: entry.start_hour ?? null,
    ...(entry.names?.petrified === undefined ? {} : { petrified: entry.names.petrified }),
    ...(entry.clock_rounds == null ? {} : { entryRounds: entry.clock_rounds }),
    // An entry names the groups it recorded, and never those of a later encounter the context also knows.
    ...(entry.names === undefined ? {} : { audienceGroups: Object.keys(entry.names.groups ?? {}) }),
    ...(stance === undefined ? {} : { stance }),
    ...(entry.mode_change === undefined ? {} : { modeChange: entry.mode_change }),
    deadMembers: entry.dead_members ?? [],
    ...(entry.waits_in_town === undefined ? {} : { waitsInTown: entry.waits_in_town }),
    ...(entry.returned_from_kind === undefined ? {} : { returnedFromKind: entry.returned_from_kind }),
    command: entry.command_type ?? null,
  };
  const counts = options.groupCounts ?? entryGroupCounts(entry.names);
  const described = describeEvents(entry.events, context, {
    ...options,
    ...(entry.victory_pending === undefined ? {} : { victoryPending: entry.victory_pending }),
    ...(counts === undefined ? {} : { groupCounts: counts }),
    ...(entry.messages === undefined ? {} : { messages: entry.messages }),
    ...(entry.confused_turns === undefined ? {} : { confusedTurns: entry.confused_turns }),
  });
  const told = cappedAwards(described, entry, context);
  // A wait's own line says that the round passed.
  const lines =
    entry.command_type === 'wait' ? told.filter((line) => line.eventType !== 'encounter_round_passed') : told;
  if (lines.length === 0 && entry.command_type === 'wait') return [waitLine(entry)];
  // An expedition that gained nothing ends with no event, and the others still learn that it's over.
  if (lines.length === 0 && entry.command_type === 'end_expedition') return [EXPEDITION_ENDED];
  // Only a fallen party can leave its adventure, and what ends the game is that nobody goes on with the rescue.
  if (entry.command_type === 'leave_adventure')
    return lines.map((line) =>
      line.eventType === 'game_over' ? { ...line, text: 'The party gives up the rescue.' } : line,
    );
  if (entry.command_type !== 'parley' || !entry.actor_id) return lines;
  // An answered parley's line names the speaker and the answer (osrlib 2.29.0), and an unanswered parley's line
  // says who called out, so neither needs a lead.
  if (lines.some((line) => line.eventType === 'parley_unanswered' || line.eventType === 'parley_answered'))
    return lines;
  const speaker = memberName(entry.actor_id, context);
  // A parley from before osrlib 2.29.0 has only the stance line, so a lead names who talked to whom.
  const line: EventLine = {
    text: `${capitalizeFirst(speaker)} talks to ${encounterAudience(context).text}.`,
    category: 'encounter',
    tone: 'info',
    icon: 'monsters',
    actorIds: [entry.actor_id],
    code: 'bxvtt.parley.spoke',
    eventType: 'parley',
    visibility: 'player',
  };
  return [line, ...lines];
}

/** The line for an expedition that ended with nothing to tell of it. */
const EXPEDITION_ENDED: EventLine = {
  text: 'The party ends its expedition.',
  category: 'town',
  tone: 'info',
  icon: 'town',
  actorIds: [],
  code: 'bxvtt.expedition.ended',
  eventType: 'end_expedition',
  visibility: 'player',
};

/** Why a member gained less than the award, as bxapi's `clamped` field defines it. */
const LEVEL_LIMIT = 'One award can raise a character only one level.';

/**
 * Tells what a member kept of an award that osrlib capped: one award raises a character at most one level, and
 * the rest is lost. osrlib's event states the award before the cap, and the entry's `xp_gained` what the member
 * really gained.
 */
function cappedAwards(lines: EventLine[], entry: GameEntryLike, ctx: TextContext): EventLine[] {
  const gained = entry.xp_gained;
  if (gained === undefined) return lines;
  const awards = lines.filter((line) => line.eventType === 'xp_awarded');
  return lines.map((line) => {
    if (line.eventType !== 'xp_awarded') return line;
    const memberId = line.actorIds[0];
    if (memberId === undefined || awards.filter((award) => award.actorIds[0] === memberId).length !== 1)
      return line;
    const kept = gained[memberId];
    if (kept === undefined || line.amount === undefined || kept >= line.amount) return line;
    return {
      ...line,
      text: `${memberName(memberId, ctx)} gains ${formatInteger(kept)} of the ${formatInteger(line.amount)} XP awarded.`,
      detail: line.detail ? `${line.detail} ${LEVEL_LIMIT}` : LEVEL_LIMIT,
      amount: kept,
    };
  });
}

/** The line for a wait that changed nothing the players can see. */
function waitLine(entry: GameEntryLike): EventLine {
  return {
    text: 'The party waits a round.',
    category: 'encounter',
    tone: 'info',
    icon: 'clock',
    actorIds: entry.actor_id ? [entry.actor_id] : [],
    code: 'bxvtt.wait.quiet',
    eventType: 'wait',
    visibility: 'player',
  };
}

/** The codes of a dusk and a dawn: the referee's, and the daylight's in the open air, which everyone reads. */
const DUSKS_AND_DAWNS: ReadonlySet<string> = new Set([
  'session.time.dawn',
  'session.time.dusk',
  'exploration.light.dawn',
  'exploration.light.dusk',
]);

/** Whether an event is part of each day of a rest of several days: the day's rest, or what a member healed in it. */
function isDayOfRest(event: GameEvent | LooseEvent): boolean {
  return (
    event.event_type === 'rested' || (event.event_type === 'healing_applied' && event.source === 'natural')
  );
}

/** Whether an event between two days' wages leaves them one run: a day's food, a dusk or a dawn, or an event that has no line. */
function isDailyRoutine(event: GameEvent | LooseEvent): boolean {
  if (event.event_type === 'provisions' || DUSKS_AND_DAWNS.has(event.code) || isSilentEvent(event))
    return true;
  return event.event_type === 'healing_applied' && event.amount === 0 && event.source === 'natural';
}

function isQuietCheck(event: GameEvent | LooseEvent | undefined): boolean {
  if (!event || event.event_type !== 'wandering_check') return false;
  return !('encounter' in event && event.encounter === true);
}

/** Events that never change a creature's hit points, so a hit point report after them can repeat the last one. */
const REPORT_KEEPING_EVENTS = new Set(['condition_gained', 'condition_removed', 'death', 'monster_defeated']);

/** The IDs an event is about, from its fields that name a creature. */
function eventSubjects(event: GameEvent | LooseEvent): string[] {
  const record = event as unknown as Record<string, unknown>;
  return ['target_id', 'character_id', 'defender_id', 'monster_id'].flatMap((field) => {
    const value = record[field];
    return typeof value === 'string' ? [value] : [];
  });
}
