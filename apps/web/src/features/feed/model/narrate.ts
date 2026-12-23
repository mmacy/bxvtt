/**
 * Turns one game entry into the lines the feed shows: bxapi's events described by the text layer, filtered for
 * the reader, with repeats dropped, each line weighed by how much it matters to the story, and runs of battle
 * movement folded into one expandable line.
 */
import { memberTest, redactForPlayers, type GameEntry } from '@bxvtt/shared/protocol';
import { wholeEntry } from '@/app';
import type { RoomRef } from './arrival';
import {
  describeGameEntry,
  extendContextWithEntryNames,
  facingLabel,
  groupsAudience,
  idKind,
  joinList,
  memberName,
  type EventLine,
  type TextContext,
} from '@bxvtt/shared/text';

/**
 * How much a line matters: a step down a corridor is `minor`, a level gained or a quest completed is a `milestone`,
 * and a party member's death is `critical`.
 */
export type LineWeight = 'minor' | 'normal' | 'major' | 'milestone' | 'critical';

const WEIGHT_ORDER: Record<LineWeight, number> = { minor: 0, normal: 1, major: 2, milestone: 3, critical: 4 };

/** Where a `location_entered` line took the party, from its event. */
export interface LinePlace {
  /** `area`, `level`, `dungeon`, or `town`. */
  kind: string;
  /** The room, on an area line whose event names its dungeon and level. */
  room: RoomRef | null;
}

/** One line of a game entry. */
export interface NarratedLine extends EventLine {
  key: string;
  weight: LineWeight;
  /** Where the line's `location_entered` event took the party. Other lines have none. */
  place?: LinePlace;
  /** The text and the speaker of the line's `journal_entry_added` event. Other lines have none. */
  journal?: { text: string; speaker: string | null };
}

/** A line, or several lines of battle movement folded into one. */
export type NarrationItem =
  | { kind: 'line'; line: NarratedLine }
  | { kind: 'cluster'; key: string; summary: string; lines: NarratedLine[] };

/** What one game entry says. */
export interface Narration {
  items: NarrationItem[];
  /** A heading for the entry from its events, such as "Round 2" for a battle round. */
  headline: string | null;
  /** The weight of the entry's most important line. */
  weight: LineWeight;
  /** Whether every line is hidden from players. */
  refereeOnly: boolean;
  /** Every line's text, for search. */
  text: string;
}

const MINOR_EVENTS = new Set([
  'party_moved',
  'member_moved',
  'group_moved',
  'initiative_rolled',
  'hit_points_reported',
  'time_advanced',
  'targets_selected',
  'spell_declared',
]);

const MAJOR_EVENTS = new Set([
  'quest_activated',
  'quest_failed',
  'objective_completed',
  'objective_revealed',
  'journal_entry_added',
  'encounter_started',
  'adventure_xp_award',
  'hoard_generated',
  'curse_revealed',
  'level_drained',
]);

const CRITICAL_CODES = new Set(['session.game_over', 'battle.ended.defeat']);
const MILESTONE_EVENTS = new Set(['leveled_up', 'quest_completed', 'adventure_completed']);

/**
 * How much a line matters to the story.
 *
 * @param line - The line.
 * @param ctx - The text context, to tell a party member from a monster.
 */
export function lineWeight(line: EventLine, ctx: TextContext): LineWeight {
  if (CRITICAL_CODES.has(line.code)) return 'critical';
  if (line.importance !== undefined) return line.importance;
  if (MILESTONE_EVENTS.has(line.eventType)) return 'milestone';
  if (line.eventType === 'death' || (line.eventType === 'condition_gained' && line.code.includes('dead'))) {
    const target = line.actorIds.find((id) => id in ctx.members);
    return target !== undefined ? 'critical' : 'normal';
  }
  if (line.code === 'battle.ended.victory') return 'major';
  if (line.code === 'exploration.trap.sprung') return 'major';
  if (MAJOR_EVENTS.has(line.eventType)) return 'major';
  if (line.category === 'treasure' && line.tone === 'good') return 'major';
  if (line.eventType === 'battle_round') return 'minor';
  if (MINOR_EVENTS.has(line.eventType)) return 'minor';
  if (line.eventType === 'provisions' && line.tone !== 'bad') return 'minor';
  return 'normal';
}

/** The events of an entry that the reader should see. A referee with the lens off sees what players see. */
export function visibleEvents(entry: GameEntry, lens: boolean): GameEntry['events'] {
  if (lens) return entry.events;
  return entry.events.filter((event) => (event as { visibility?: string }).visibility !== 'referee');
}

/**
 * An entry as the reader reads it. A referee with the lens on reads every number. Anyone else reads the numbers
 * behind a roll of a monster, or of a companion whom the referee controlled then, left out, through the redaction the
 * server applies to a player's copy, so a referee with the lens off sees what a player sees. The server already sends a
 * player that copy.
 *
 * @param entry - The game entry.
 * @param lens - Whether the reader is a referee with the lens on.
 * @param ctx - The text context, whose members are the party.
 */
export function readerEntry(entry: GameEntry, lens: boolean, ctx: TextContext): GameEntry {
  if (lens) return entry;
  const members = memberTest([...Object.keys(ctx.members), ...Object.keys(entry.names?.members ?? {})]);
  const companions = new Set(entry.names?.companions);
  return {
    ...entry,
    ...redactForPlayers(entry.events, entry.messages, members, (id) => companions.has(id)),
  };
}

/** A round's opening line: its number, and any declarations the text layer adds after it. */
const ROUND = /^Round (\d+) begins\.\s*(.*)$/;

/**
 * Describes a game entry for the feed.
 *
 * @param entry - The game entry.
 * @param base - The text context from `useTextContext`. The entry's own recorded names are added to it.
 * @param options - `lens` is whether the reader is a referee with the lens on.
 */
export function narrateEntry(entry: GameEntry, base: TextContext, options: { lens: boolean }): Narration {
  // The text layer narrates the whole entry with the names the server recorded and the member who acted. The
  // same names tell a party member from a monster when a line is weighed.
  const ctx = extendContextWithEntryNames(base, entry.names);
  const reader = readerEntry(entry, options.lens, ctx);
  // An entry that the board still plays has only its first events, and what they say can depend on a later one.
  const whole = wholeEntry(entry);
  const described = describeGameEntry(reader, base, {
    ...(options.lens ? {} : { only: 'player' as const }),
    ...(whole === entry ? {} : { entry: visibleEvents(readerEntry(whole, options.lens, ctx), options.lens) }),
  });
  // The text layer writes one line for each place entered among the events it describes, in their order, so the
  // places come from the same events: a referee's event a player doesn't read would shift every later place.
  const places = linePlaces(visibleEvents(reader, options.lens));
  // The same holds for journal entries: the handout shows the event's own text and speaker.
  const journals = lineJournals(visibleEvents(reader, options.lens));
  let headline: string | null = null;
  let lines: NarratedLine[] = [];
  described.forEach((original, index) => {
    let line = original;
    const round = ROUND.exec(line.text);
    if (round && headline === null) {
      headline = `Round ${round[1]}`;
      // A battle on a grid adds each declared move to the line, and those stay in the feed under the heading.
      const remainder = round[2] ?? '';
      if (remainder === '') return;
      line = { ...line, text: remainder };
    }
    // The cell of a step or a door is for a referee with the lens on.
    const { refereeDetail, ...rest } = line;
    const shown = options.lens && refereeDetail !== undefined ? { ...rest, refereeDetail } : rest;
    const place = line.eventType === 'location_entered' ? places.shift() : undefined;
    const journal = line.eventType === 'journal_entry_added' ? journals.shift() : undefined;
    lines.push({
      ...shown,
      key: `${entry.seq}-${index}`,
      weight: lineWeight(line, ctx),
      ...(place === undefined ? {} : { place }),
      ...(journal === undefined ? {} : { journal }),
    });
  });

  const items: NarrationItem[] = [];
  lines = joinMemberLines(lines, ctx);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    if (line.eventType === 'member_moved' || line.eventType === 'group_moved') {
      let end = index;
      while (end + 1 < lines.length) {
        const next = lines[end + 1];
        if (next?.eventType !== 'member_moved' && next?.eventType !== 'group_moved') break;
        end += 1;
      }
      const run = lines.slice(index, end + 1);
      if (run.length >= 3) {
        items.push({
          kind: 'cluster',
          key: `${line.key}-moves`,
          summary: movementSummary(run, ctx),
          lines: run,
        });
        index = end;
        continue;
      }
    }
    items.push({ kind: 'line', line });
  }

  const weight = lines.reduce<LineWeight>(
    (max, line) => (WEIGHT_ORDER[line.weight] > WEIGHT_ORDER[max] ? line.weight : max),
    'minor',
  );
  return {
    items,
    headline,
    weight,
    refereeOnly: lines.length > 0 && lines.every((line) => line.visibility === 'referee'),
    text: [headline ?? '', ...lines.map((line) => line.text)].join(' '),
  };
}

/** Words that tell a sentence about one person, which a sentence about several can't keep. */
const SINGULAR =
  /\b(?:he|she|it|him|his|her|hers|its|they|them|their|theirs|who|whose|himself|herself|itself)\b/i;

/**
 * The plural of a verb in the third person singular, such as `lose` for `loses`, or `null` for a word that isn't one.
 */
function pluralVerb(verb: string): string | null {
  const irregular: Record<string, string> = { has: 'have', is: 'are', was: 'were', goes: 'go', does: 'do' };
  const known = irregular[verb];
  if (known !== undefined) return known;
  if (!/^[a-z]{2,}s$/.test(verb) || verb.endsWith('ss')) return null;
  if (/(?:ss|sh|ch|x|zz)es$/.test(verb)) return verb.slice(0, -2);
  if (/[^aeiou]ies$/.test(verb)) return `${verb.slice(0, -3)}y`;
  return verb.slice(0, -1);
}

/**
 * A line of one member as the verb and the rest after the member's name, or `null` for a line that can't join others:
 * one with a detail, a text of its own, or a sentence that would need more than its first verb changed.
 */
function memberSentence(
  line: NarratedLine,
  ctx: TextContext,
): { name: string; verb: string; rest: string } | null {
  const [memberId] = line.actorIds;
  if (line.actorIds.length !== 1 || memberId === undefined || ctx.members[memberId] === undefined)
    return null;
  if (line.weight === 'critical' || line.weight === 'milestone') return null;
  if (line.detail !== undefined || line.refereeDetail !== undefined) return null;
  if (line.place !== undefined || line.journal !== undefined) return null;
  const name = memberName(memberId, ctx);
  const match = line.text.startsWith(`${name} `)
    ? /^(\S+)( .*)?\.$/.exec(line.text.slice(name.length + 1))
    : null;
  if (match === null) return null;
  const rest = match[2] ?? '';
  const verb = pluralVerb(match[1] ?? '');
  // A second clause or sentence can have a verb of its own.
  if (verb === null || /[.,;:]|\band\b/.test(rest) || SINGULAR.test(rest)) return null;
  return { name, verb, rest };
}

/**
 * Joins lines that follow each other and differ only in the member: "Jory Wainwright, Nell Puddlewick, and Brisa
 * Holloway each lose 1 gold piece." The names keep the marching order.
 */
function joinMemberLines(lines: readonly NarratedLine[], ctx: TextContext): NarratedLine[] {
  const order = Object.keys(ctx.members);
  const joined: NarratedLine[] = [];
  let index = 0;
  while (index < lines.length) {
    const first = lines[index];
    if (first === undefined) break;
    index += 1;
    const said = memberSentence(first, ctx);
    if (said === null) {
      joined.push(first);
      continue;
    }
    const run = [{ id: first.actorIds[0] ?? '', name: said.name }];
    for (let next = lines[index]; next !== undefined; next = lines[index]) {
      const other = memberSentence(next, ctx);
      const same =
        other !== null &&
        other.verb === said.verb &&
        other.rest === said.rest &&
        next.code === first.code &&
        next.tone === first.tone &&
        next.visibility === first.visibility &&
        !run.some((member) => member.id === next?.actorIds[0]);
      if (!same) break;
      run.push({ id: next.actorIds[0] ?? '', name: other.name });
      index += 1;
    }
    if (run.length === 1) {
      joined.push(first);
      continue;
    }
    run.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    joined.push({
      ...first,
      text: `${joinList(run.map((member) => member.name))} each ${said.verb}${said.rest}.`,
      actorIds: run.map((member) => member.id),
    });
  }
  return joined;
}

/** The place of each `location_entered` event, in order. */
function linePlaces(events: GameEntry['events']): LinePlace[] {
  const places: LinePlace[] = [];
  for (const raw of events) {
    if (raw.event_type !== 'location_entered') continue;
    const level = raw.level_number;
    const room =
      raw.location_kind === 'area' && raw.dungeon_id && level !== null && level !== undefined
        ? { dungeonId: raw.dungeon_id, level, areaId: raw.location_id }
        : null;
    places.push({ kind: raw.location_kind, room });
  }
  return places;
}

/** The text and the speaker of each `journal_entry_added` event, in order. */
function lineJournals(events: GameEntry['events']): Array<{ text: string; speaker: string | null }> {
  const journals: Array<{ text: string; speaker: string | null }> = [];
  for (const raw of events) {
    if (raw.event_type !== 'journal_entry_added') continue;
    const speaker = raw.speaker?.trim() ?? '';
    journals.push({ text: raw.text, speaker: speaker === '' ? null : speaker });
  }
  return journals;
}

/**
 * The summary of a run of battle moves: "One party member moves, and the goblins move 3 times." It names only the
 * groups that moved.
 */
function movementSummary(run: readonly NarratedLine[], ctx: TextContext): string {
  const party = run.filter((line) => line.eventType === 'member_moved').length;
  const moved = run.filter((line) => line.eventType === 'group_moved');
  const monsters = moved.length;
  const parts: string[] = [];
  if (party > 0) parts.push(party === 1 ? 'one party member moves' : `${party} party members move`);
  if (monsters > 0) {
    const movers = groupsAudience(
      moved.flatMap((line) => line.actorIds.filter((id) => idKind(id) === 'group')),
      ctx,
    );
    const verb = movers.plural ? 'move' : 'moves';
    parts.push(monsters === 1 ? `${movers.text} ${verb}` : `${movers.text} ${verb} ${monsters} times`);
  }
  const text = parts.join(', and ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

// Movement runs -----------------------------------------------------------------------------------------------

/** One step or turn of the party, from a `party_moved` event. */
export interface PartyStep {
  turned: boolean;
  /** The direction the party faces afterward, such as `north`. */
  facing: string;
}

const MOVE_COMMANDS = new Set(['move_party', 'turn_party']);

/**
 * The steps of an entry when it is nothing but party movement, or `null` when it says anything else. A move that
 * enters an area, sets off a trap, or meets monsters tells part of the story, so it isn't plain movement. A quiet
 * wandering monster check, which only a referee sees, still counts as plain movement.
 *
 * @param entry - The game entry.
 * @param lens - Whether the reader is a referee with the lens on.
 */
export function movementSteps(
  entry: GameEntry,
  lens: boolean,
): { steps: PartyStep[]; checks: number } | null {
  if (entry.command_type === null || !MOVE_COMMANDS.has(entry.command_type)) return null;
  const events = visibleEvents(entry, lens);
  const steps: PartyStep[] = [];
  let checks = 0;
  for (const raw of events) {
    const event = raw as {
      event_type: string;
      code: string;
      facing?: unknown;
      narrative?: unknown;
      encounter?: unknown;
    };
    if (event.event_type === 'party_moved') {
      if (typeof event.narrative === 'string' && event.narrative !== '') return null;
      steps.push({
        turned: event.code === 'exploration.party.turned',
        facing: typeof event.facing === 'string' ? event.facing : '',
      });
      continue;
    }
    if (event.event_type === 'wandering_check' && event.encounter !== true) {
      checks += 1;
      continue;
    }
    return null;
  }
  return { steps, checks };
}

/** A sentence for a run of party movement: "The party moves 6 steps and turns once, facing west." */
export function movementRunText(steps: readonly PartyStep[]): string {
  const moves = steps.filter((step) => !step.turned).length;
  const turns = steps.length - moves;
  const last = steps.at(-1);
  // A single step or turn reads the way the text layer says it.
  if (steps.length === 1 && last !== undefined && last.facing !== '') {
    return last.turned ? `The party turns to face ${last.facing}.` : `The party moves ${last.facing}.`;
  }
  // Steps that all go one way read as a direction: "The party moves 3 steps north."
  const facings = new Set(steps.map((step) => step.facing));
  if (turns === 0 && facings.size === 1 && last !== undefined && last.facing !== '') {
    return `The party moves ${moves} steps ${last.facing}.`;
  }
  const parts: string[] = [];
  if (moves > 0) parts.push(moves === 1 ? 'moves one step' : `moves ${moves} steps`);
  if (turns > 0) parts.push(turns === 1 ? 'turns once' : `turns ${turns} times`);
  const action = parts.length > 0 ? parts.join(' and ') : 'stays where it is';
  const facing = last && last.facing !== '' ? `, ${facingLabel(last.facing)}` : '';
  return `The party ${action}${facing}.`;
}
