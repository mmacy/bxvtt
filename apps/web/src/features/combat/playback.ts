/**
 * Turns a resolved round's events into beats for playback, and the battlefield into a state that each beat
 * changes: who moved where, whose hit points fell, who went down.
 *
 * The numbers come from the events (`damage_dealt.amount`, `member_moved.advance_feet`, and so on). Nothing
 * here computes a rule. When playback ends, the board shows the view bxapi sent after the round.
 */
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import { marchingMembers } from '@bxvtt/shared/protocol';
import {
  advanceGroupCounts,
  conditionLabel,
  describeEvents,
  extendContextWithEvents,
  idKind,
  hasFixedPlace,
  initiativeWinner,
  SILENT_EVENT_TYPES,
  type EventLine,
  type GroupCounts,
  type LooseEvent,
  type TextContext,
} from '@bxvtt/shared/text';

import type { CombatSnapshot } from './memory';
import { isDeserting } from '../../app/deserters';
import { sheetOfCompanion } from './companionSheet';

/** An event as the feed delivers it. Fields are read defensively, because bxapi can add event types. */
export type AnyEvent = LooseEvent;

// The battlefield ----------------------------------------------------------------------------------------------

export interface TrackMember {
  id: string;
  name: string;
  classId: string;
  /** Feet forward of the party line, or `null` for a member with no place, such as the dead. */
  advance: number | null;
  /** Hit points, or `null` for a companion whose sheet this user doesn't see. */
  hp: number | null;
  maxHp: number | null;
  conditions: string[];
  down: boolean;
  /** Whether the referee controls the companion, so the track shows no hit points, for a referee either. */
  companion?: boolean;
  /** Whether the member is a retainer who deserts. */
  deserting?: boolean;
}

export interface TrackGroup {
  id: string;
  label: string;
  labelPlural: string;
  distance: number;
  count: number;
  /** Whether the group got away and left the battle. */
  fled: boolean;
  /** Whether the group broke and is running. A fleeing group stays in the battle until it gets away. */
  fleeing: boolean;
  conditions: Record<string, number>;
  categories: string[];
  /** The members in melee with the group, from the view's `front_rank` or the last event that stated it. */
  frontRank: string[];
  /** The IDs of the group's monsters, the dead included, from the view or the events, or `null` when none said. */
  memberIds: string[] | null;
}

export interface TrackState {
  members: Record<string, TrackMember>;
  memberOrder: string[];
  groups: Record<string, TrackGroup>;
  groupOrder: string[];
  /** The members in the party's first row toward the nearest group, from the view's `front_rank`. */
  partyFrontRank?: string[];
  /**
   * Every row of the party toward the nearest group, nearest first, from the view's `ranks` or the last event that
   * stated them. Empty when nothing stated them, such as a view from an engine before osrlib 2.16.0.
   */
  ranks?: string[][];
  /**
   * Each member's advance when the ranks were last stated. A round recorded before the events stated ranks can move
   * a member away from them, and the track then stops drawing them until the next view.
   */
  rankAdvance?: Record<string, number | null>;
  /**
   * The conditions that a monster is known to have, by its ID, so a monster that dies leaves its group's counts. The
   * view says which monsters are helpless, and the events name each creature that gains or loses a condition.
   */
  afflicted?: Record<string, string[]>;
  /** The labels of the groups that the last `encounter_started` opened, in the view's order, for a battle's start. */
  openingLabels?: Array<{ label: string; labelPlural: string; count: number }>;
}

/** The conditions that `EncounterMemberView.helpless` stands for. */
const HELPLESS = ['asleep', 'paralysed', 'petrified'] as const;

/**
 * Builds the battlefield from the view.
 *
 * @param encounter - The encounter view, or `null`.
 * @param party - The party's sheets.
 * @param rest - The rest of the party from the same view: the companions whom the referee controls, and the marching
 *   order. Pass the referee state only for a referee with the lens on, whose rows then have each companion's hit points.
 */
export function trackFromView(
  encounter: EncounterView | null,
  party: readonly MemberView[],
  rest: Partial<Pick<CombatSnapshot, 'companions' | 'marching_order' | 'referee'>> = {},
): TrackState {
  const members: Record<string, TrackMember> = {};
  const inBattle = encounter?.in_battle ?? false;
  const people = marchingMembers({
    party: [...party],
    companions: [...(rest.companions ?? [])],
    marching_order: [...(rest.marching_order ?? [])],
  });
  for (const { member, companion } of people) {
    const person = member ?? companion;
    const sheet = member ?? (companion ? sheetOfCompanion(companion, rest.referee) : null);
    const down =
      person.conditions.includes('dead') ||
      person.conditions.includes('petrified') ||
      companion?.dead === true ||
      (sheet !== null && sheet.current_hp <= 0);
    const advance = encounter?.advance_feet[person.id];
    members[person.id] = {
      id: person.id,
      name: person.name,
      classId: person.class_id,
      advance: advance ?? (inBattle || down ? null : 0),
      hp: sheet?.current_hp ?? null,
      maxHp: sheet?.max_hp ?? null,
      conditions: [...person.conditions],
      down,
      ...(companion ? { companion: true } : {}),
      ...(member !== null && isDeserting(member, party) ? { deserting: true } : {}),
    };
  }
  const groups: Record<string, TrackGroup> = {};
  const afflicted: Record<string, string[]> = {};
  for (const group of encounter?.groups ?? []) {
    // The view counts each condition and marks each helpless creature. With one kind of helplessness in the group,
    // the two together say who has it.
    const [helplessness, another] = HELPLESS.filter(
      (condition) => (group.condition_counts[condition] ?? 0) > 0,
    );
    if (helplessness !== undefined && another === undefined)
      for (const member of group.members ?? []) if (member.helpless) afflicted[member.id] = [helplessness];
    groups[group.id] = {
      id: group.id,
      label: group.label,
      labelPlural: group.label_plural || group.label,
      // Only a tactical battle has no distance, and the abstract battle's track never shows one.
      distance: group.distance_feet ?? 0,
      count: group.count,
      fled: group.fled,
      fleeing: group.fleeing,
      conditions: { ...group.condition_counts },
      categories: [...group.categories],
      frontRank: [...group.front_rank],
      memberIds: (group.members ?? []).map((m) => m.id),
    };
  }
  return {
    members,
    memberOrder: people.map(({ member, companion }) => (member ?? companion).id),
    groups,
    groupOrder: (encounter?.groups ?? []).map((g) => g.id),
    afflicted,
    partyFrontRank: [...(encounter?.front_rank ?? [])],
    ranks: (encounter?.ranks ?? []).map((row) => [...row]),
    rankAdvance: advancesOf(members),
  };
}

/** The code of the event that says a retainer starts to desert. */
const DESERTING_CODE = 'session.retainer.deserting';

/** Finds the group of a monster, or `null` when the client can't tell. */
export type MonsterGroupLookup = (monsterId: string) => string | null;

function str(event: AnyEvent, key: string): string | null {
  const value = event[key];
  return typeof value === 'string' ? value : null;
}

function num(event: AnyEvent, key: string): number | null {
  const value = event[key];
  return typeof value === 'number' ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** An object field of an event, such as `advance_feet`, or `null` when the event lacks it or it is empty. */
function record(event: AnyEvent, key: string): Record<string, unknown> | null {
  const value = event[key];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = value as Record<string, unknown>;
  return Object.keys(entries).length > 0 ? entries : null;
}

function numbers(entries: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(entries)) if (typeof value === 'number') out[key] = value;
  return out;
}

function advancesOf(members: Record<string, TrackMember>): Record<string, number | null> {
  return Object.fromEntries(Object.values(members).map((m) => [m.id, m.advance]));
}

/** The token a creature ID lands on: the member itself, or a monster's group. */
export function tokenFor(id: string | null, lookup: MonsterGroupLookup): string | null {
  if (id === null) return null;
  if (idKind(id) === 'character') return id;
  if (idKind(id) === 'group') return id;
  return lookup(id);
}

/** The group the battlefield lists a monster in, from the view's members and the events that moved them. */
function listedGroup(state: TrackState, monsterId: string): string | null {
  for (const id of state.groupOrder) if (state.groups[id]?.memberIds?.includes(monsterId)) return id;
  return null;
}

/**
 * The ranks an event states: every row of the party, the party's front rank, and each group's front rank. An
 * event that a session before osrlib 2.16.0 recorded states none, and has no entry in `group_front_ranks`, because
 * a battle always has a group.
 */
function statedRanks(
  event: AnyEvent,
): { ranks: string[][]; frontRank: string[]; groups: Record<string, string[]> } | null {
  const groups = record(event, 'group_front_ranks');
  if (groups === null || !Array.isArray(event.ranks)) return null;
  return {
    ranks: (event.ranks as unknown[]).map(strings),
    frontRank: strings(event.front_rank),
    groups: Object.fromEntries(Object.entries(groups).map(([id, rank]) => [id, strings(rank)])),
  };
}

/**
 * Replaces the ranks with the ones an event states. A member who stood and is in no row has died, so their advance
 * goes.
 */
function withRanks(state: TrackState, stated: NonNullable<ReturnType<typeof statedRanks>>): TrackState {
  const standing = new Set(stated.ranks.flat());
  const members: Record<string, TrackMember> = {};
  for (const [id, member] of Object.entries(state.members))
    members[id] = member.advance !== null && !standing.has(id) ? { ...member, advance: null } : member;
  const groups: Record<string, TrackGroup> = { ...state.groups };
  for (const [id, frontRank] of Object.entries(stated.groups)) {
    const group = groups[id];
    if (group) groups[id] = { ...group, frontRank };
  }
  return {
    ...state,
    members,
    groups,
    ranks: stated.ranks,
    partyFrontRank: stated.frontRank,
    rankAdvance: advancesOf(members),
  };
}

/**
 * Sets the battlefield as a battle's start states it: each member's advance, each group's distance and monsters.
 * A group keeps what the view before said about it, and a group that the same command opened takes its label from
 * the `encounter_started` before it, which lists the groups in the view's order.
 */
function startBattle(state: TrackState, event: AnyEvent): TrackState {
  const distances = record(event, 'group_distance_feet');
  const advances = record(event, 'advance_feet');
  if (distances === null || advances === null) return state;
  const feet = numbers(advances);
  const roster = record(event, 'group_member_ids') ?? {};
  const members: Record<string, TrackMember> = {};
  for (const [id, member] of Object.entries(state.members))
    members[id] = { ...member, advance: feet[id] ?? null };
  const groups: Record<string, TrackGroup> = {};
  const order = Object.keys(numbers(distances));
  order.forEach((id, index) => {
    const before = state.groups[id];
    const opening = state.openingLabels?.[index];
    const distance = numbers(distances)[id] ?? before?.distance ?? 0;
    const memberIds = roster[id] === undefined ? (before?.memberIds ?? null) : strings(roster[id]);
    groups[id] = {
      id,
      label: before?.label ?? opening?.label ?? '',
      labelPlural: before?.labelPlural ?? opening?.labelPlural ?? opening?.label ?? '',
      distance,
      count: before?.count ?? opening?.count ?? memberIds?.length ?? 0,
      fled: before?.fled ?? false,
      fleeing: before?.fleeing ?? false,
      conditions: before?.conditions ?? {},
      categories: before?.categories ?? [],
      frontRank: [],
      memberIds,
    };
  });
  return {
    ...state,
    members,
    groups,
    groupOrder: order,
    ranks: [],
    partyFrontRank: [],
    rankAdvance: advancesOf(members),
  };
}

/**
 * Moves the monsters a split names from their group to a new one, which takes the source group's label. Neither the
 * events nor the view say which monster has which condition, so both groups show none until the next view.
 */
function split(state: TrackState, event: AnyEvent, fleeing: boolean): TrackState | null {
  const groupId = str(event, 'group_id');
  const sourceId = str(event, 'source_group_id');
  const moved = strings(event.monster_ids);
  const source = sourceId !== null ? state.groups[sourceId] : undefined;
  if (groupId === null || source === undefined || moved.length === 0 || groupId === sourceId) return null;
  const leaving = new Set(moved);
  const groups: Record<string, TrackGroup> = {
    ...state.groups,
    [source.id]: {
      ...source,
      count: Math.max(0, source.count - moved.length),
      conditions: {},
      memberIds: source.memberIds?.filter((id) => !leaving.has(id)) ?? null,
    },
    [groupId]: {
      ...source,
      id: groupId,
      distance: num(event, 'distance_feet') ?? source.distance,
      count: moved.length,
      fled: false,
      fleeing,
      conditions: {},
      frontRank: [],
      memberIds: moved,
    },
  };
  const order = state.groupOrder.includes(groupId) ? state.groupOrder : [...state.groupOrder, groupId];
  const cleared = new Set([...moved, ...(source.memberIds ?? [])]);
  const afflicted = Object.fromEntries(
    Object.entries(state.afflicted ?? {}).filter(([id]) => !cleared.has(id)),
  );
  return { ...state, groups, groupOrder: order, afflicted };
}

/**
 * How many of a group are alive after an event that states it (osrlib 2.19.0, mmacy/bxvtt#135), so the token shows
 * the engine's count rather than one counted off deaths.
 */
function statedCount(event: AnyEvent): { count?: number } {
  const count = num(event, 'count');
  return count === null ? {} : { count };
}

/**
 * Applies one event to the battlefield. Returns a new state when anything changed.
 *
 * The battlefield changes only as an event states it (osrlib 2.16.0, mmacy/bxvtt#119): a battle's start sets every
 * advance and distance, `member_moved` a member's advance, `group_moved` a group's distance, `party_line_moved`
 * every advance and distance, a split a new group, and every event that carries `ranks` the party's rows and each
 * group's front rank. Nothing here works out a rank or a distance. A round recorded before the events stated ranks
 * moves the tokens and leaves the ranks as the view had them.
 */
export function applyEvent(state: TrackState, event: AnyEvent, lookup: MonsterGroupLookup): TrackState {
  const member = (id: string | null) => (id !== null ? state.members[id] : undefined);
  const groupOf = (id: string | null) =>
    id !== null && idKind(id) !== 'character' && idKind(id) !== 'group'
      ? (listedGroup(state, id) ?? lookup(id))
      : tokenFor(id, lookup);
  const withMember = (id: string, patch: Partial<TrackMember>): TrackState => {
    const current = state.members[id];
    return current ? { ...state, members: { ...state.members, [id]: { ...current, ...patch } } } : state;
  };
  const withGroup = (id: string | null, patch: (g: TrackGroup) => Partial<TrackGroup>): TrackState => {
    const current = id !== null ? state.groups[id] : undefined;
    return current && id !== null
      ? { ...state, groups: { ...state.groups, [id]: { ...current, ...patch(current) } } }
      : state;
  };
  const ranked = (next: TrackState): TrackState => {
    const stated = statedRanks(event);
    return stated ? withRanks(next, stated) : next;
  };
  switch (event.event_type) {
    case 'encounter_started': {
      const labels = strings(event.group_labels);
      if (labels.length === 0) return state;
      const plurals = strings(event.group_labels_plural);
      const counts = Array.isArray(event.group_counts) ? event.group_counts : [];
      return {
        ...state,
        openingLabels: labels.map((label, i) => ({
          label,
          labelPlural: plurals[i] || label,
          count: typeof counts[i] === 'number' ? counts[i] : 0,
        })),
      };
    }
    case 'encounter_group_joined': {
      const id = str(event, 'group_id');
      if (id === null || state.groups[id]) return state;
      const label = str(event, 'label') ?? '';
      const monsterIds = strings(event.monster_ids);
      const group: TrackGroup = {
        id,
        label,
        labelPlural: str(event, 'label_plural') || label,
        distance: num(event, 'distance_feet') ?? 0,
        count: num(event, 'count') ?? monsterIds.length,
        fled: false,
        fleeing: false,
        conditions: {},
        categories: [],
        frontRank: [],
        memberIds: monsterIds.length > 0 ? monsterIds : null,
      };
      return { ...state, groups: { ...state.groups, [id]: group }, groupOrder: [...state.groupOrder, id] };
    }
    case 'battle_started':
      return startBattle(state, event);
    case 'member_moved': {
      const id = str(event, 'character_id');
      const advance = num(event, 'advance_feet');
      return ranked(id !== null && advance !== null ? withMember(id, { advance }) : state);
    }
    case 'member_withdrew':
    case 'party_ranks_changed':
      return ranked(state);
    case 'group_moved': {
      const distance = num(event, 'distance_feet');
      return ranked(
        distance !== null
          ? withGroup(str(event, 'group_id'), () => ({ distance, ...statedCount(event) }))
          : state,
      );
    }
    case 'party_line_moved': {
      const advances = record(event, 'advance_feet');
      const distances = record(event, 'group_distance_feet');
      let next = state;
      if (advances !== null) {
        const members = { ...next.members };
        for (const [id, feet] of Object.entries(numbers(advances))) {
          const current = members[id];
          if (current) members[id] = { ...current, advance: feet };
        }
        next = { ...next, members, rankAdvance: advancesOf(members) };
      }
      if (distances !== null) {
        const groups = { ...next.groups };
        for (const [id, feet] of Object.entries(numbers(distances))) {
          const current = groups[id];
          if (current) groups[id] = { ...current, distance: feet };
        }
        next = { ...next, groups };
      }
      return next;
    }
    case 'damage_dealt': {
      const target = str(event, 'target_id');
      const amount = num(event, 'amount') ?? 0;
      const m = member(target);
      return m && m.hp !== null ? withMember(m.id, { hp: Math.max(0, m.hp - amount) }) : state;
    }
    case 'healing_applied': {
      if (event.code !== 'combat.healing.applied') return state;
      const m = member(str(event, 'target_id'));
      const amount = num(event, 'amount') ?? 0;
      return m && m.hp !== null && m.maxHp !== null
        ? withMember(m.id, { hp: Math.min(m.maxHp, m.hp + amount) })
        : state;
    }
    case 'hit_points_reported': {
      // A member's hit points after the change before it, which a player's copy has since osrlib 2.28.0.
      const m = member(str(event, 'target_id'));
      const current = num(event, 'current_hp');
      const max = num(event, 'max_hp');
      return m && m.hp !== null && current !== null && max !== null
        ? withMember(m.id, { hp: current, maxHp: max })
        : state;
    }
    case 'death': {
      const target = str(event, 'target_id');
      const m = member(target);
      // The `party_ranks_changed` that follows says how the rows close up.
      if (m)
        return withMember(m.id, { down: true, hp: m.hp === null ? null : Math.min(m.hp, 0), advance: null });
      return withGroup(groupOf(target), (g) => {
        const count = Math.max(0, g.count - 1);
        const conditions = { ...g.conditions };
        for (const condition of state.afflicted?.[target ?? ''] ?? [])
          if (conditions[condition] !== undefined) conditions[condition] -= 1;
        // A condition counts the living, so no count passes the group's size.
        for (const [condition, had] of Object.entries(conditions)) {
          const left = Math.min(had, count);
          if (left <= 0) delete conditions[condition];
          else conditions[condition] = left;
        }
        return { count, conditions };
      });
    }
    case 'control_changed': {
      // A loyalty check that a retainer fails in the fight. The badge on their row waits for this beat.
      const m = member(str(event, 'character_id'));
      return m && event.code === DESERTING_CODE ? withMember(m.id, { deserting: true }) : state;
    }
    case 'retainer_set': {
      // A deserter whose orders the referee already gives has no change of control, and this event alone says it.
      const m = member(str(event, 'character_id'));
      return m && event.deserting === true ? withMember(m.id, { deserting: true }) : state;
    }
    case 'monster_revived':
      return withGroup(groupOf(str(event, 'target_id')), (g) => ({ count: g.count + 1 }));
    case 'condition_gained':
    case 'condition_removed': {
      const target = str(event, 'target_id');
      const condition = str(event, 'condition');
      if (condition === null) return state;
      const gained = event.event_type === 'condition_gained';
      const m = member(target);
      if (m) {
        const conditions = gained
          ? [...new Set([...m.conditions, condition])]
          : m.conditions.filter((c) => c !== condition);
        const falls = gained && (condition === 'dead' || condition === 'petrified');
        return withMember(m.id, { conditions, down: m.down || falls });
      }
      // A group's dead are counted off its size, not listed as a condition. Since osrlib 2.19.0 a condition event
      // about a group that no member sees is the referee's (mmacy/osrlib-python#618). The board starts from the player
      // view, which shows that group no conditions, so a referee's event would add to a count no view states.
      if (condition === 'dead' || event.visibility === 'referee') return state;
      const groupId = groupOf(target);
      const known = state.afflicted?.[target ?? ''] ?? [];
      const at = known.indexOf(condition);
      const now = gained ? [...known, condition] : known.filter((_, index) => index !== at);
      const next = withGroup(groupId, (g) => {
        const count = Math.max(0, (g.conditions[condition] ?? 0) + (gained ? 1 : -1));
        const conditions = { ...g.conditions };
        if (count === 0) delete conditions[condition];
        else conditions[condition] = count;
        return { conditions };
      });
      return target === null ? next : { ...next, afflicted: { ...next.afflicted, [target]: now } };
    }
    case 'monster_fled':
      // Some of a group turned or took fright and split off. Otherwise the whole group breaks and runs, and stays in
      // the battle until a `monster_escaped` takes it off the track.
      return (
        split(state, event, true) ??
        withGroup(str(event, 'group_id'), () => ({ fleeing: true, ...statedCount(event) }))
      );
    case 'monsters_left_behind':
      return split(state, event, false) ?? state;
    case 'monster_escaped':
      return withGroup(str(event, 'group_id'), () => ({ fleeing: true, fled: true, ...statedCount(event) }));
    default:
      return state;
  }
}

// Beats --------------------------------------------------------------------------------------------------------

/** Something to float over a token for a moment. */
export interface Pop {
  tokenId: string;
  /**
   * `fallen` is the damage of a blow at a creature already down, which no attack roll decided. `crumble` is a
   * monster that sunlight turned to dust, in the death style but fading rather than struck.
   */
  kind: 'damage' | 'heal' | 'miss' | 'death' | 'condition' | 'hide' | 'fallen' | 'crumble';
  text: string;
}

/** One step of a round's playback. */
export interface Beat {
  index: number;
  events: AnyEvent[];
  lines: EventLine[];
  durationMs: number;
  pops: Pop[];
  /** The tokens this beat is about, actor first. */
  focus: string[];
  /** An attack roll to show on a die. */
  roll: { natural: number; modifier: number; total: number; hit: boolean } | null;
  /** Whether every event in the beat is referee-only. */
  referee: boolean;
  /**
   * The events that change the battlefield at this beat, in the round's order: the beat's own events, and the ones
   * that play no beat of their own, such as `party_ranks_changed`, which apply at the beat of the event before them.
   * Without it, the beat's own events.
   */
  applies?: AnyEvent[];
}

/** Bookkeeping events that stay in the feed and out of the playback. */
const QUIET_EVENTS = new Set([
  // The wait's own line, 'The party waits.', says that the round passed.
  'encounter_round_passed',
  'effect_attached',
  'effect_expired',
  'effect_released',
  'effect_ticked',
  'time_advanced',
  'hit_points_reported',
  'targets_selected',
  'light',
  'provisions',
  'flag_set',
  'note_recorded',
  'monsters_spawned',
  'wandering_check',
  'hoard_generated',
  'dice_rolled',
]);

/** Events that follow a spell, a turning, or an item use and belong to its beat. */
const FOLLOW_ON = new Set([
  'saving_throw_rolled',
  'condition_gained',
  'condition_removed',
  'damage_dealt',
  'damage_absorbed',
  'healing_applied',
  'item_identified',
  'item_consumed',
]);

/** Events that start a beat and gather what follows them. */
const LEADERS = new Set(['spell_cast', 'undead_turned', 'item_used', 'magic_dispelled']);

/** Event types that run together into one beat when they come in a row. */
const RUNS = new Set([
  'member_moved',
  'group_moved',
  'monster_defeated',
  'xp_awarded',
  'condition_gained',
  'condition_removed',
  'saving_throw_rolled',
  'member_withdrew',
]);

/**
 * How long a beat stays on screen at normal speed. A beat lasts long enough to read what it says: a moment to
 * find the strip and take in the die, then reading time in proportion to the text, within a floor and a ceiling.
 * A beat that changes the fight holds a little longer, so a death or a spell lands before the next attack.
 */
export const PACE = {
  /** Time to look at the strip and take in the die or the icon, before reading. */
  settleMs: 500,
  /** Reading time for each character of text on the strip: about 40 characters a second. */
  perCharMs: 24,
  /** The shortest and the longest a beat lasts, before any hold. */
  minMs: 1000,
  maxMs: 3500,
  /** The extra time a beat holds after it is read, by what it shows. */
  holdMs: { death: 900, spell: 600, end: 1200 },
  /** A round of a chase after another one: one that says the same thing, and one where only the distance differs. */
  chaseMs: { same: 300, changed: 700 },
} as const;

/** The text that the strip shows for a beat: the first line and its numbers, two more lines, and a count. */
export function beatText(lines: readonly EventLine[]): string {
  const [first, ...rest] = lines;
  if (first === undefined) return '';
  const parts = [first.text, first.detail ?? '', ...rest.slice(0, 2).map((line) => line.text)];
  if (rest.length > 2) parts.push(`And ${rest.length - 2} more.`);
  return parts.filter((part) => part !== '').join(' ');
}

/** The hold a beat earns, from the most important thing in it. */
function holdFor(events: readonly AnyEvent[]): number {
  const types = new Set(events.map((e) => e.event_type));
  if (types.has('battle_ended') || types.has('encounter_ended') || types.has('game_over'))
    return PACE.holdMs.end;
  const fell = events.some(
    (e) => e.event_type === 'condition_gained' && (e.condition === 'petrified' || e.condition === 'dead'),
  );
  if (types.has('death') || fell) return PACE.holdMs.death;
  if (types.has('spell_cast') || types.has('undead_turned') || types.has('magic_dispelled'))
    return PACE.holdMs.spell;
  return 0;
}

/**
 * How long a beat lasts at normal speed, in milliseconds.
 *
 * @param lines - The lines the beat shows.
 * @param events - The events behind them, for the hold.
 */
export function beatDuration(lines: readonly EventLine[], events: readonly AnyEvent[]): number {
  const reading = PACE.settleMs + beatText(lines).length * PACE.perCharMs;
  return Math.min(PACE.maxMs, Math.max(PACE.minMs, reading)) + holdFor(events);
}

function popsFor(events: AnyEvent[], lookup: MonsterGroupLookup): Pop[] {
  const pops: Pop[] = [];
  for (const [index, event] of events.entries()) {
    switch (event.event_type) {
      case 'damage_dealt': {
        // The damage of a blow at a fallen creature lands on the group the blow names, muted, because no roll hit.
        const blow = events[index - 1];
        if (blow?.event_type === 'fallen_struck' && blow.target_id === event.target_id) {
          const token = str(blow, 'group_id') ?? tokenFor(str(event, 'target_id'), lookup);
          if (token) pops.push({ tokenId: token, kind: 'fallen', text: `${num(event, 'amount') ?? 0}` });
          break;
        }
        const token = tokenFor(str(event, 'target_id'), lookup);
        if (token) pops.push({ tokenId: token, kind: 'damage', text: `−${num(event, 'amount') ?? 0}` });
        break;
      }
      case 'healing_applied': {
        const token = tokenFor(str(event, 'target_id'), lookup);
        if (token && event.code === 'combat.healing.applied')
          pops.push({ tokenId: token, kind: 'heal', text: `+${num(event, 'amount') ?? 0}` });
        break;
      }
      case 'attack_rolled': {
        const token = tokenFor(str(event, 'defender_id'), lookup);
        if (token && event.code === 'combat.attack.missed')
          pops.push({ tokenId: token, kind: 'miss', text: 'Miss' });
        break;
      }
      case 'monster_disintegrated': {
        const token = str(event, 'group_id') ?? tokenFor(str(event, 'monster_id'), lookup);
        if (token) pops.push({ tokenId: token, kind: 'crumble', text: 'Slain' });
        break;
      }
      case 'death': {
        const token = tokenFor(str(event, 'target_id'), lookup);
        // The dust's own pop says that sunlight destroyed the monster (spec B-12).
        const dust = events.some(
          (e) => e.event_type === 'monster_disintegrated' && e.monster_id === event.target_id,
        );
        if (token && !dust)
          pops.push({
            tokenId: token,
            kind: 'death',
            text: idKind(token) === 'character' ? 'Dead' : 'Slain',
          });
        break;
      }
      case 'hide_attempted': {
        // The players learn that the member tried to hide, never whether it worked.
        const token = tokenFor(str(event, 'character_id'), lookup);
        if (token) pops.push({ tokenId: token, kind: 'hide', text: 'Hiding' });
        break;
      }
      case 'condition_gained': {
        const condition = str(event, 'condition');
        const token = tokenFor(str(event, 'target_id'), lookup);
        if (token && condition && condition !== 'dead') {
          const text = conditionLabel(condition);
          if (!pops.some((p) => p.tokenId === token && p.text === text))
            pops.push({ tokenId: token, kind: 'condition', text });
        }
        break;
      }
      default:
        break;
    }
  }
  return pops;
}

function focusFor(lines: EventLine[], lookup: MonsterGroupLookup): string[] {
  const focus: string[] = [];
  for (const line of lines) {
    for (const id of line.actorIds) {
      const token = tokenFor(id, lookup);
      if (token && !focus.includes(token)) focus.push(token);
    }
  }
  return focus;
}

function rollFor(events: AnyEvent[]): Beat['roll'] {
  const attack = events.find((e) => e.event_type === 'attack_rolled');
  if (!attack) return null;
  const natural = num(attack, 'roll');
  if (natural === null) return null;
  return {
    natural,
    modifier: num(attack, 'modifier') ?? 0,
    total: num(attack, 'total') ?? natural,
    hit: attack.code !== 'combat.attack.missed',
  };
}

/**
 * Whether an event is the referee's `effect_expired` of a thrown flask's liquid that comes just before the second
 * die of its damage on the same creature. The two read as one line for the referee (spec 218, Q-8), so the effect
 * plays in the damage's beat. Any other `splash_douse` effect has no line and no beat.
 *
 * @param event - The event.
 * @param next - The event after it in the round.
 */
function isFlaskDrip(event: AnyEvent, next: AnyEvent | undefined): boolean {
  return (
    event.event_type === 'effect_expired' &&
    event.kind === 'splash_douse' &&
    next?.event_type === 'damage_dealt' &&
    (next.attacker_id ?? null) === null &&
    next.target_id === event.target_ref
  );
}

/**
 * Whether an event belongs to the beat of a waking or of sunlight before it: the end of the sleeper's `asleep`, or
 * the disintegrated monster's death.
 */
function endsWith(leader: AnyEvent, event: AnyEvent | undefined): boolean {
  if (event === undefined) return false;
  if (leader.event_type === 'sleeper_woken')
    return (
      event.event_type === 'condition_removed' &&
      event.condition === 'asleep' &&
      event.target_id === leader.sleeper_id
    );
  return (
    event.target_id === leader.monster_id &&
    (event.event_type === 'death' || (event.event_type === 'condition_gained' && event.condition === 'dead'))
  );
}

/** Splits events into the slices that make one beat each, by the rules above. */
export function sliceBeats(events: readonly AnyEvent[]): AnyEvent[][] {
  const slices: AnyEvent[][] = [];
  let index = 0;
  while (index < events.length) {
    const event = events[index];
    if (event === undefined) break;
    const slice = [event];
    index += 1;
    if (isFlaskDrip(event, events[index])) {
      const next = events[index];
      if (next) slice.push(next);
      index += 1;
    } else if (event.event_type === 'attack_rolled' || event.event_type === 'fallen_struck') {
      const next = events[index];
      const target = event.event_type === 'attack_rolled' ? event.defender_id : event.target_id;
      if (
        next &&
        (next.event_type === 'damage_dealt' || next.event_type === 'damage_absorbed') &&
        next.target_id === target
      ) {
        slice.push(next);
        index += 1;
      }
    } else if (event.event_type === 'sleeper_woken' || event.event_type === 'monster_disintegrated') {
      // A waking ends the sleeper's sleep, and sunlight's dust is the monster's death: the events that follow for
      // the same creature play in the same beat and add none of their own (spec B-9 and B-12).
      while (index < events.length && endsWith(event, events[index])) {
        const next = events[index];
        if (next) slice.push(next);
        index += 1;
      }
    } else if (LEADERS.has(event.event_type)) {
      while (index < events.length && FOLLOW_ON.has(events[index]?.event_type ?? '')) {
        const next = events[index];
        if (next) slice.push(next);
        index += 1;
      }
    } else if (RUNS.has(event.event_type)) {
      while (index < events.length && events[index]?.event_type === event.event_type) {
        const next = events[index];
        // A group that moves twice has a beat for each move, so no beat states two distances for it.
        if (
          next?.event_type === 'group_moved' &&
          slice.some((moved) => moved.event_type === 'group_moved' && moved.group_id === next.group_id)
        )
          break;
        if (next) slice.push(next);
        index += 1;
      }
    }
    slices.push(slice);
  }
  return slices;
}

/**
 * How many of an entry's events the story has once the board has shown the first `shown` of them: the same number, or
 * fewer where that would split a beat, so a blow never reads without the harm it did.
 *
 * @param events - The events as the viewer has them.
 * @param shown - How many of them the board has shown.
 */
export function wholeBeats(events: readonly AnyEvent[], shown: number): number {
  const placeOf = new Map(events.map((event, index) => [event, index]));
  const kept = events.filter(
    (event) => !QUIET_EVENTS.has(event.event_type) && !SILENT_EVENT_TYPES.has(event.event_type),
  );
  for (const slice of sliceBeats(kept)) {
    const [first] = slice;
    const last = slice.at(-1);
    const from = first === undefined ? shown : (placeOf.get(first) ?? shown);
    if (from < shown && last !== undefined && (placeOf.get(last) ?? 0) >= shown) return from;
  }
  return shown;
}

export interface BeatOptions {
  /** Keep referee-only events. Only for a referee with the lens on. */
  includeReferee: boolean;
  /** bxapi's messages, one for each event, for event types the text layer doesn't know. */
  messages?: readonly string[];
  lookup: MonsterGroupLookup;
  /**
   * How many of each group are alive before the round, from `entryGroupCounts`, so each beat names a group as it
   * stood then. Without it, every beat reads by the context's counts.
   */
  groupCounts?: GroupCounts | undefined;
}

/**
 * Builds the beats of a round.
 *
 * @param events - The events of the feed entry, as the reader received them.
 * @param ctx - The text context.
 * @param options - Whether to keep referee events, the messages, and the monster group lookup.
 */
export function buildBeats(events: readonly AnyEvent[], ctx: TextContext, options: BeatOptions): Beat[] {
  const learned = extendContextWithEvents(ctx, events as never);
  const kept: Array<{ event: AnyEvent; message: string | undefined }> = [];
  events.forEach((event, i) => {
    if (!options.includeReferee && event.visibility === 'referee') return;
    const quiet = QUIET_EVENTS.has(event.event_type) || SILENT_EVENT_TYPES.has(event.event_type);
    if (quiet && !isFlaskDrip(event, events[i + 1])) return;
    kept.push({ event, message: options.messages?.[i] });
  });
  const messageOf = new Map(kept.map((k) => [k.event, k.message]));
  // Two events can say one thing, so what each beat says depends on everything the round says.
  const entry = events.filter((event) => options.includeReferee || event.visibility !== 'referee');
  const beats: Beat[] = [];
  // The beat each event plays in. An event with no beat of its own applies at the beat of the event before it.
  const beatOf = new Map<AnyEvent, number>();
  let counts = options.groupCounts;
  for (const slice of sliceBeats(kept.map((k) => k.event))) {
    const messages = slice.map((e) => messageOf.get(e) ?? '');
    const lines = describeEvents(slice, learned, {
      messages,
      entry,
      collapseChecks: false,
      ...(counts === undefined ? {} : { groupCounts: counts }),
    });
    if (counts !== undefined) counts = advanceGroupCounts(counts, slice);
    if (lines.length === 0) continue;
    // Two slices can say the same thing, such as a member gaining the dead condition and then dying. They play
    // as one beat, so the strip never shows the same sentence twice.
    // Each round of a chase is a beat of its own.
    const previous = beats.at(-1);
    if (previous && slice[0]?.event_type !== 'pursuit' && sameText(previous.lines, lines)) {
      for (const event of slice) beatOf.set(event, beats.length - 1);
      const events = [...previous.events, ...slice];
      beats[beats.length - 1] = {
        ...previous,
        events,
        durationMs: beatDuration(previous.lines, events),
        pops: popsFor(events, options.lookup),
        referee: previous.referee && slice.every((e) => e.visibility === 'referee'),
      };
      continue;
    }
    for (const event of slice) beatOf.set(event, beats.length);
    beats.push({
      index: beats.length,
      events: slice,
      lines,
      durationMs:
        previous !== undefined && runsOn(previous.events) && runsOn(slice)
          ? PACE.chaseMs[sameText(previous.lines, lines) ? 'same' : 'changed']
          : beatDuration(lines, slice),
      pops: popsFor(slice, options.lookup),
      focus: focusFor(lines, options.lookup),
      roll: rollFor(slice),
      referee: slice.every((e) => e.visibility === 'referee'),
    });
  }
  if (beats.length === 0) return beats;
  const applies: AnyEvent[][] = beats.map(() => []);
  let at = 0;
  for (const event of events) {
    at = beatOf.get(event) ?? at;
    if (!options.includeReferee && event.visibility === 'referee') continue;
    // What another beat tells applies at that beat, so the badge never comes before the words.
    applies[beatOf.has(event) ? at : (toldByBeat(event, beats) ?? at)]?.push(event);
  }
  return beats.map((beat, i) => ({ ...beat, applies: applies[i] ?? [] }));
}

/**
 * The first beat that tells what an event with no beat of its own repeats: a desertion, by the change of orders or the
 * deserter's removal, or a member's exhaustion, by the party's.
 */
function toldByBeat(event: AnyEvent, beats: readonly Beat[]): number | null {
  if (event.event_type === 'condition_gained' && event.condition === 'exhausted') {
    const tired = beats.findIndex((beat) => beat.events.some((other) => other.event_type === 'exhaustion'));
    return tired === -1 ? null : tired;
  }
  if (event.event_type !== 'retainer_set' && event.event_type !== 'control_changed') return null;
  const found = beats.findIndex((beat) =>
    beat.events.some(
      (other) =>
        (other.event_type === 'control_changed' || other.event_type === 'member_removed') &&
        other.character_id === event.character_id,
    ),
  );
  return found === -1 ? null : found;
}

/** Whether a beat's events are one round of a chase that goes on. */
function runsOn(events: readonly AnyEvent[]): boolean {
  return events.length === 1 && events[0]?.code === 'encounter.pursuit.round';
}

/**
 * The first beat of the rounds of a chase in a row that say what the beat at `index` says, or `index` itself. The strip
 * reads such rounds out once.
 */
export function firstOfRun(beats: readonly Beat[], index: number): number {
  let first = index;
  for (;;) {
    const [beat, before] = [beats[first], beats[first - 1]];
    if (beat === undefined || before === undefined) return first;
    if (!runsOn(beat.events) || !runsOn(before.events) || !sameText(beat.lines, before.lines)) return first;
    first -= 1;
  }
}

/**
 * How far ahead the party is at a beat of a chase, from the last round played so far, or `null` before the first.
 *
 * @param beats - The entry's beats.
 * @param index - The beat on screen.
 */
export function gapAtBeat(beats: readonly Beat[], index: number): number | null {
  for (const beat of beats.slice(0, index + 1).reverse()) {
    const gap = beat.events.findLast((event) => event.event_type === 'pursuit')?.gap_feet;
    if (typeof gap === 'number') return gap;
  }
  return null;
}

function sameText(a: readonly EventLine[], b: readonly EventLine[]): boolean {
  return a.length === b.length && a.every((line, i) => line.text === b[i]?.text);
}

/** How the view shows a group: its label, its plural, and its categories, from {@link groupLooks}. */
export interface GroupLook {
  label: string;
  labelPlural: string;
  categories: string[];
}

/**
 * How the view after a command shows each of its groups, by group ID, for the beat of a disguise that ends
 * (`monster_revealed`): from that beat the group's token reads as the view after it does.
 *
 * @param encounter - The encounter view after the command, or `null`.
 */
export function groupLooks(encounter: EncounterView | null): Record<string, GroupLook> {
  const looks: Record<string, GroupLook> = {};
  for (const group of encounter?.groups ?? [])
    looks[group.id] = {
      label: group.label,
      labelPlural: group.label_plural || group.label,
      categories: [...group.categories],
    };
  return looks;
}

/**
 * The battlefield after each beat: entry `i` is the state once beat `i` has played.
 *
 * @param start - The battlefield from the view before the command.
 * @param beats - The command's beats.
 * @param lookup - Finds a monster's group.
 * @param sighted - The groups whose sight changed, from {@link sightChanges}.
 * @param looks - How the view after the command shows each group, from {@link groupLooks}. A group takes its look at
 *   the beat in which a disguised monster of it reverts, and not before (spec B-11).
 */
export function trackStates(
  start: TrackState,
  beats: readonly Beat[],
  lookup: MonsterGroupLookup,
  sighted: Readonly<Record<string, Record<string, number>>> = {},
  looks: Readonly<Record<string, GroupLook>> = {},
): TrackState[] {
  const states: TrackState[] = [];
  let state = start;
  beats.forEach((beat, index) => {
    for (const event of beat.applies ?? beat.events) {
      state = applyEvent(state, event, lookup);
      if (event.event_type === 'monster_revealed') state = withLook(state, str(event, 'group_id'), looks);
    }
    // No event says a group came into sight or left it, so such a group's conditions come from the view after the
    // command, at the command's last beat.
    if (index === beats.length - 1) state = withConditions(state, sighted);
    states.push(state);
  });
  return states;
}

function withLook(
  state: TrackState,
  groupId: string | null,
  looks: Readonly<Record<string, GroupLook>>,
): TrackState {
  const look = groupId === null ? undefined : looks[groupId];
  const group = groupId === null ? undefined : state.groups[groupId];
  if (look === undefined || group === undefined || groupId === null) return state;
  return {
    ...state,
    groups: { ...state.groups, [groupId]: { ...group, ...look, categories: [...look.categories] } },
  };
}

function withConditions(
  state: TrackState,
  counts: Readonly<Record<string, Record<string, number>>>,
): TrackState {
  const ids = Object.keys(counts).filter((id) => state.groups[id] !== undefined);
  if (ids.length === 0) return state;
  const groups = { ...state.groups };
  for (const id of ids) {
    const group = groups[id];
    if (group !== undefined) groups[id] = { ...group, conditions: { ...counts[id] } };
  }
  return { ...state, groups };
}

/**
 * The groups that came into the party's sight or went out of it during a command, with their `condition_counts`
 * from the view after it. A group's `seen_by` changing between empty and not empty marks it. Outside a battle
 * `seen_by` is always empty and says nothing.
 *
 * @param before - The encounter view before the command.
 * @param after - The encounter view after the command.
 */
export function sightChanges(
  before: EncounterView | null,
  after: EncounterView | null,
): Record<string, Record<string, number>> {
  if (!before?.in_battle || !after?.in_battle) return {};
  const changes: Record<string, Record<string, number>> = {};
  for (const group of after.groups) {
    const earlier = before.groups.find((g) => g.id === group.id);
    if (earlier === undefined) continue;
    const seenBefore = (earlier.seen_by ?? []).length > 0;
    const seenAfter = (group.seen_by ?? []).length > 0;
    if (seenBefore !== seenAfter) changes[group.id] = { ...group.condition_counts };
  }
  return changes;
}

// The round in a few words -------------------------------------------------------------------------------------

export interface RoundDigest {
  round: number | null;
  /** `party` or `monsters`, whoever won the roll, when initiative was rolled by side. */
  first: 'party' | 'monsters' | null;
  /**
   * Whether a group had a fixed place in the order. Then the side that won the roll might not have acted first, so
   * the digest says it won and leaves out that it acted first.
   */
  fixedPlace: boolean;
  damageDealt: number;
  damageTaken: number;
  healed: number;
  /** Party members who died or turned to stone. */
  fallen: string[];
  /** Monster deaths by group token, or under `null` when the group is unknown. */
  slain: Array<{ groupId: string | null; count: number }>;
  fleeing: string[];
  /** The groups that got away and left the battle this round. */
  escaped: string[];
  /** Conditions gained, by token (a member, or a monster's group, or `null` when unknown). */
  conditions: Array<{ tokenId: string | null; condition: string; count: number }>;
  outcome: 'victory' | 'defeat' | 'fled' | null;
  /** Whether the round is one of a chase: the party tried to run, or a round of running played. */
  chase: boolean;
}

/** Conditions that the round's other chips already cover, or that matter only to the referee. */
const DIGEST_SKIPS = new Set(['dead', 'petrified', 'averted_eyes']);

/**
 * Sums up a round from its events.
 *
 * @param events - The round's events.
 * @param lookup - Finds a monster's group.
 */
export function digestRound(events: readonly AnyEvent[], lookup: MonsterGroupLookup): RoundDigest {
  const digest: RoundDigest = {
    round: null,
    first: null,
    fixedPlace: false,
    damageDealt: 0,
    damageTaken: 0,
    healed: 0,
    fallen: [],
    slain: [],
    fleeing: [],
    escaped: [],
    conditions: [],
    outcome: null,
    chase: false,
  };
  for (const event of events) {
    switch (event.event_type) {
      case 'evasion':
      case 'pursuit':
        digest.chase = true;
        break;
      case 'battle_round':
        digest.round = num(event, 'round');
        break;
      case 'initiative_rolled': {
        // The side that won the roll. Under individual initiative no side goes first.
        if (event.mode !== undefined && event.mode !== 'side') break;
        const first = initiativeWinner(event);
        if (first !== undefined) {
          digest.first = idKind(first) === 'character' ? 'party' : 'monsters';
          digest.fixedPlace = hasFixedPlace(event);
        }
        break;
      }
      case 'damage_dealt': {
        const target = str(event, 'target_id') ?? '';
        const amount = num(event, 'amount') ?? 0;
        if (idKind(target) === 'character') digest.damageTaken += amount;
        else digest.damageDealt += amount;
        break;
      }
      case 'healing_applied':
        if (event.code === 'combat.healing.applied' && idKind(str(event, 'target_id') ?? '') === 'character')
          digest.healed += num(event, 'amount') ?? 0;
        break;
      case 'death': {
        const target = str(event, 'target_id') ?? '';
        if (idKind(target) === 'character') {
          if (!digest.fallen.includes(target)) digest.fallen.push(target);
        } else {
          const groupId = lookup(target);
          const entry = digest.slain.find((s) => s.groupId === groupId);
          if (entry) entry.count += 1;
          else digest.slain.push({ groupId, count: 1 });
        }
        break;
      }
      case 'condition_gained': {
        const condition = str(event, 'condition') ?? '';
        const target = str(event, 'target_id') ?? '';
        if (condition === 'petrified' && idKind(target) === 'character' && !digest.fallen.includes(target))
          digest.fallen.push(target);
        if (DIGEST_SKIPS.has(condition) || condition === '') break;
        // A referee's condition event is about a group nobody sees, which the player view counts nothing for.
        if (event.visibility === 'referee' && idKind(target) !== 'character') break;
        const tokenId = tokenFor(target, lookup);
        const entry = digest.conditions.find((c) => c.tokenId === tokenId && c.condition === condition);
        if (entry) entry.count += 1;
        else digest.conditions.push({ tokenId, condition, count: 1 });
        break;
      }
      case 'monster_fled': {
        const group = str(event, 'group_id');
        if (group && !digest.fleeing.includes(group)) digest.fleeing.push(group);
        break;
      }
      case 'monster_escaped': {
        const group = str(event, 'group_id');
        if (group && !digest.escaped.includes(group)) digest.escaped.push(group);
        digest.fleeing = digest.fleeing.filter((id) => id !== group);
        break;
      }
      case 'battle_ended':
        digest.outcome =
          event.code === 'battle.ended.victory'
            ? 'victory'
            : event.code === 'battle.ended.defeat'
              ? 'defeat'
              : 'fled';
        break;
      default:
        break;
    }
  }
  return digest;
}

/**
 * Pairs each monster with its group, so a player's board can float damage over the right group: from the events
 * that name a monster's group (a battle's start, a blow at a fallen creature, a split), and otherwise from the group a
 * party member declared against, for the round's attacks and spells.
 */
export function monsterGroupsFromRound(
  events: readonly AnyEvent[],
  declarations: Record<string, { target_group_id?: string | null }>,
): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const event of events) {
    if (event.event_type === 'attack_rolled') {
      const attacker = str(event, 'attacker_id');
      const defender = str(event, 'defender_id');
      const group = attacker ? declarations[attacker]?.target_group_id : null;
      if (defender && group && idKind(defender) !== 'character') pairs.push([defender, group]);
    } else if (event.event_type === 'fallen_struck') {
      // The blow names the group of the creature it struck.
      const target = str(event, 'target_id');
      const group = str(event, 'group_id');
      if (target && group) pairs.push([target, group]);
    } else if (event.event_type === 'battle_started') {
      const roster = record(event, 'group_member_ids') ?? {};
      for (const [group, ids] of Object.entries(roster))
        for (const id of strings(ids)) pairs.push([id, group]);
    } else if (event.event_type === 'monster_fled' || event.event_type === 'monsters_left_behind') {
      const group = str(event, 'group_id');
      if (group) for (const id of strings(event.monster_ids)) pairs.push([id, group]);
    } else if (event.event_type === 'spell_cast') {
      const caster = str(event, 'caster_id');
      const group = caster ? declarations[caster]?.target_group_id : null;
      const targets = Array.isArray(event.target_ids) ? event.target_ids : [];
      if (group)
        for (const target of targets)
          if (typeof target === 'string' && idKind(target) !== 'character') pairs.push([target, group]);
    }
  }
  return pairs;
}

/**
 * Each monster's group for a round's playback: where the view before the round lists it, and for a monster it doesn't
 * list, what the round's events and declarations say (`monsterGroupsFromRound`). A blow lights the group that holds
 * the monster it struck, never the group a declaration named, because a blow at a named monster can land on another
 * (spec 218, Q-1).
 *
 * @param groups - The groups of the view before the round.
 * @param events - The round's events.
 * @param declarations - The group each member declared against.
 */
export function roundMonsterGroups(
  groups: ReadonlyArray<{ id: string; members?: ReadonlyArray<{ id: string }> | null }>,
  events: readonly AnyEvent[],
  declarations: Record<string, { target_group_id?: string | null }>,
): Map<string, string> {
  return new Map([
    ...monsterGroupsFromRound(events, declarations),
    ...groups.flatMap((g) => (g.members ?? []).map((m): [string, string] => [m.id, g.id])),
  ]);
}
